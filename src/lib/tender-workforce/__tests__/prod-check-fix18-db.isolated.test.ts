/**
 * FIX-18 合并后只读核对 docs/acceptance/fix-18/prod-check.sql 的隔离库回归（挑错复核 F6）。
 * 夹具按段放数据（照复核的 prodcheck-fixtures 夹具，另加几条反例），逐段断言列出的行：
 *   1   旧管线进行中 + 一键分析作业进行中 → 出行；只有旧管线的不出
 *   1b  旧管线失败待重试（FAILED、尝试次数 < 5、非一键分析版本）+ 一键分析作业进行中 → 出行，只出项目号与状态；
 *       尝试满 5 次的、一键分析版本的、作业已完成的不出
 *   2   同一项目两份待审 → 出行
 *   3   「12-3」开头的项目在 2026-11-22 20:27–22:27 UTC 窗口里的分析记录与作业 → 窗口内的出行，窗口外的不出
 * 段 1 / 1b / 2 是全库查询，只看本夹具的项目；段 3 只看本夹具「12-3」项目的行。
 * 逐段跑（每段一个 BEGIN READ ONLY … ROLLBACK，带列名），再把整份文件原样跑一遍（ON_ERROR_STOP）；
 * 断言所有输出里都没有项目名。
 * 运行（隔离库执行，否则跳过；要本机有 psql）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-workforce/__tests__/prod-check-fix18-db.isolated.test.ts
 * 全部数据为夹具；不调模型（作业只建不跑）、零出站。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 FIX-18 只读核对 SQL 隔离库回归（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
if (spawnSync("psql", ["--version"]).status !== 0) skip("本机没有 psql");
assertSafeTestDatabase({ scriptName: "FIX-18 prod-check SQL DB test" });

let pass = 0;
const failures: string[] = [];
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 1200)}`}`);
  }
}

const SQL_FILE = path.join(process.cwd(), "docs/acceptance/fix-18/prod-check.sql");
const LEGACY_VERSION = "tender-auto-analysis-v1";
const WF_VERSION = "tender-workforce-analysis-v1";

type Row = Record<string, string>;

async function main() {
  const { db } = await import("@/lib/db");
  const { seedWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const { createWorkforceJob } = await import("@/lib/workforce-runtime/job");

  console.log("FIX-18 prod-check.sql — 隔离库");
  const fx = await seedWorkforceFixture("pc18");
  const ORG = fx.orgId;
  const owner = fx.ownerUserId;
  const projectIds: string[] = [];
  const names: string[] = [];

  try {
    const mk = async (name: string) => {
      const p = await db.project.create({ data: { name, orgId: ORG, ownerId: owner, workDomain: "tender", intakeStatus: "dispatched" }, select: { id: true } });
      projectIds.push(p.id);
      names.push(name);
      return p.id;
    };
    const run = (projectId: string, status: string, extra: Record<string, unknown> = {}) =>
      db.tenderAnalysisRun.create({
        data: {
          orgId: ORG,
          projectId,
          status,
          runKind: "FULL",
          analysisVersion: LEGACY_VERSION,
          idempotencyKey: `pc18_${randomUUID()}`,
          sourceHashFingerprint: "fp",
          createdById: owner,
          ...extra,
        },
        select: { id: true },
      });
    const job = async (projectId: string, status = "queued", createdAt?: Date) => {
      const c = await createWorkforceJob({
        orgId: ORG,
        userId: owner,
        role: "sales",
        goal: "分析这份招标文件",
        channel: "workforce",
        projectId,
        workDomain: "tender",
        extraMetadata: { requestId: randomUUID() },
      } as Parameters<typeof createWorkforceJob>[0]);
      if (!c.ok) throw new Error(`createWorkforceJob failed: ${JSON.stringify(c)}`);
      await db.agentRun.update({ where: { id: c.jobId }, data: { status, ...(createdAt ? { createdAt } : {}) } });
      return c.jobId;
    };

    /* ── 夹具 ── */
    const P1 = await mk(`PC18 并行 ${fx.tag}`);
    await run(P1, "PENDING");
    await job(P1);
    const P2 = await mk(`PC18 失败待重试加作业 ${fx.tag}`);
    await run(P2, "FAILED", { attemptCount: 2, nextAttemptAt: new Date() });
    await job(P2);
    const P2w = await mk(`PC18 失败待重试加等人处理 ${fx.tag}`);
    await run(P2w, "FAILED", { attemptCount: 1, nextAttemptAt: null });
    await run(P2w, "FAILED", { attemptCount: 3, nextAttemptAt: new Date() });
    await job(P2w, "needs_human");
    const P2x = await mk(`PC18 尝试满5次加作业 ${fx.tag}`);
    await run(P2x, "FAILED", { attemptCount: 5 });
    await job(P2x);
    const P2v = await mk(`PC18 一键分析版本失败加作业 ${fx.tag}`);
    await run(P2v, "FAILED", { attemptCount: 2, analysisVersion: WF_VERSION });
    await job(P2v);
    const P2c = await mk(`PC18 失败待重试作业已完成 ${fx.tag}`);
    await run(P2c, "FAILED", { attemptCount: 2 });
    await job(P2c, "completed");
    const P3 = await mk(`PC18 只有旧管线 ${fx.tag}`);
    await run(P3, "PENDING");
    const P4 = await mk(`PC18 两份待审 ${fx.tag}`);
    await run(P4, "REVIEW_REQUIRED");
    await run(P4, "REVIEW_REQUIRED", { analysisVersion: WF_VERSION });
    const P5 = await mk(`12-3 夹具项目 ${fx.tag}`);
    const r5a = await run(P5, "SUPERSEDED", { createdAt: new Date("2026-11-22T21:20:00Z") });
    const r5b = await run(P5, "REVIEW_REQUIRED", { createdAt: new Date("2026-11-22T21:27:30Z") });
    await run(P5, "APPROVED", { createdAt: new Date("2026-11-22T19:00:00Z") }); // 窗口外
    const j5 = await job(P5, "completed", new Date("2026-11-22T21:27:10Z"));
    await job(P5, "completed", new Date("2026-11-23T01:00:00Z")); // 窗口外

    /* ── 逐段跑 ── */
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, "");
    const sql = readFileSync(SQL_FILE, "utf-8");
    ok(sql.includes("BEGIN READ ONLY;") && sql.trimEnd().endsWith("ROLLBACK;"), "整份文件包在 BEGIN READ ONLY … ROLLBACK 里");
    ok(!/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE)\b/i.test(sql.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n")), "语句里没有写操作");
    const body = sql.slice(sql.indexOf("BEGIN READ ONLY;") + "BEGIN READ ONLY;".length, sql.lastIndexOf("ROLLBACK;"));
    const parts = body.split(/^(?=-- ── \d+b?\. )/m).filter((x) => /^-- ── \d+b?\. /.test(x));
    const seg: Record<string, Row[]> = {};
    const order: string[] = []; // 段号按文件里的顺序（对象的数字键会被排到前面，不能用 Object.keys）
    const outputs: string[] = [];
    for (const part of parts) {
      const key = part.match(/^-- ── (\d+b?)\. /)![1];
      order.push(key);
      const r = spawnSync("psql", ["-X", "-q", "-A", "-F", "\t", "-P", "footer=off", "-v", "ON_ERROR_STOP=1", "-f", "-", url], {
        input: `BEGIN READ ONLY;\n${part}\nROLLBACK;\n`,
        encoding: "utf-8",
        maxBuffer: 64 * 1024 * 1024,
        timeout: 120_000,
      });
      if (r.status !== 0) {
        ok(false, `${key} 段跑通`, r.stderr?.slice(0, 600));
        seg[key] = [];
        continue;
      }
      outputs.push(r.stdout);
      const lines = r.stdout.split("\n").filter((l) => l.length > 0);
      const cols = (lines.shift() ?? "").split("\t");
      seg[key] = lines.map((l) => Object.fromEntries(l.split("\t").map((v, i) => [cols[i], v])));
    }
    ok(JSON.stringify(order) === JSON.stringify(["1", "1b", "2", "3"]) && order.every((k) => !failures.includes(`${k} 段跑通`)), "按顺序切出 1 / 1b / 2 / 3 四段且都跑通", order);

    const mine = (rows: Row[] | undefined) => (rows ?? []).filter((r) => projectIds.includes(r.projectId));

    // 1：旧管线进行中 + 作业进行中
    const s1 = mine(seg["1"]);
    ok(
      s1.length === 1 && s1[0].projectId === P1 && s1[0].legacy_in_flight === "1" && s1[0].jobs_active === "1" && s1[0].job_statuses === "queued",
      "1：只有「旧管线 PENDING + 作业排队」的项目出行（只有旧管线的、失败待重试的不出）",
      s1,
    );

    // 1b：旧管线失败待重试 + 作业进行中
    ok(
      JSON.stringify(Object.keys(seg["1b"]?.[0] ?? {})) === JSON.stringify(["check_no", "projectId", "legacy_retry_pending", "legacy_statuses", "job_statuses"]),
      "1b：5 列 check_no, projectId, legacy_retry_pending, legacy_statuses, job_statuses（只出项目号与状态，没有组织号、项目名）",
      Object.keys(seg["1b"]?.[0] ?? {}),
    );
    const s1b = mine(seg["1b"]).sort((a, b) => a.projectId.localeCompare(b.projectId));
    const expect1b = [
      { projectId: P2, legacy_retry_pending: "1", legacy_statuses: "FAILED:2", job_statuses: "queued" },
      { projectId: P2w, legacy_retry_pending: "2", legacy_statuses: "FAILED:1,FAILED:3", job_statuses: "needs_human" },
    ].sort((a, b) => a.projectId.localeCompare(b.projectId));
    ok(
      s1b.length === 2 &&
        s1b.every((r, i) => r.check_no === "1b" && r.projectId === expect1b[i].projectId && r.legacy_retry_pending === expect1b[i].legacy_retry_pending && r.legacy_statuses === expect1b[i].legacy_statuses && r.job_statuses === expect1b[i].job_statuses),
      "1b：「FAILED 尝试 2 次 + 作业排队」与「两条 FAILED（1 次、3 次，下次重试时间有空有值）+ 作业等人处理」两个项目出行",
      s1b,
    );
    ok(![P2x, P2v, P2c, P1, P3].some((p) => s1b.some((r) => r.projectId === p)), "1b：尝试满 5 次的、一键分析版本的、作业已完成的、旧管线 PENDING 的、只有旧管线的都不出");

    // 2：两份待审
    const s2 = mine(seg["2"]);
    ok(s2.length === 1 && s2[0].projectId === P4 && s2[0].review_required === "2" && s2[0].runs.split(" | ").length === 2, "2：两份待审的项目出行", s2);

    // 3：「12-3」项目窗口内的记录与作业
    const s3 = mine(seg["3"]);
    const s3Ids = s3.map((r) => `${r.kind}:${r.id}:${r.status}`);
    ok(
      JSON.stringify(s3Ids) === JSON.stringify([`TenderAnalysisRun:${r5a.id}:SUPERSEDED`, `AgentRun:${j5}:completed`, `TenderAnalysisRun:${r5b.id}:REVIEW_REQUIRED`]),
      "3：窗口内两条分析记录与一张作业按建立时间排好（窗口外的 19:00 记录与次日 01:00 作业不出）",
      s3,
    );
    ok(s3.length === 3 && s3.every((r) => r.projectId === P5), "3：只列「12-3」开头那个项目的行", s3.map((r) => r.projectId));

    // 整份原样
    const asIs = spawnSync("psql", ["-X", "-A", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-f", SQL_FILE, url], { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
    ok(asIs.status === 0, "整份文件原样跑完、中途不报错（ON_ERROR_STOP）", { status: asIs.status, stderr: asIs.stderr?.slice(0, 600) });
    outputs.push(asIs.stdout ?? "");
    const leaked = names.filter((n) => outputs.some((o) => o.includes(n) || o.includes(fx.tag)));
    ok(leaked.length === 0, "所有输出里都没有项目名", leaked);
  } finally {
    await db.tenderAnalysisRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.capabilityQuotaReservation.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentSession.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.notification.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => undefined);
    await db.organizationMember.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.organization.deleteMany({ where: { id: ORG } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: [fx.ownerUserId, fx.approverUserId] } } }).catch(() => undefined);
    await db.$disconnect();
  }

  console.log(`\nFIX-18 prod-check SQL DB: ${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
