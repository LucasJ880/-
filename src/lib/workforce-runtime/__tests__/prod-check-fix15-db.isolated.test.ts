/**
 * FIX-15 合并后只读核查 docs/acceptance/fix-15/prod-check.sql 的隔离库回归（挑错复核 F1–F3）。
 * 夹具按段放数据，逐段断言列出的行：
 *   A  「12-3」那次（2026-11-22 21:30 UTC 建）：t8 以 SYNTHESIS_MODEL_FAILED: 429 no credits 失败 → 只出错误码与布尔列，不出错误原文
 *   B4 规划阶段只重试过 1 次、因截止交还 1 次的任务：requeues = 1、deadline_requeues = 1（建任务时那条 job.queued 不算）
 *   C2 一次 agent-runs 调用的窗口里落进三种不属于它的认领（不在候选名单里 / 名单末尾因时间不够没认领 / 归给更晚开始的另一次调用）
 *      → 不出行；另一次调用自己候选名单里的任务在 t+170 秒被认领 → 出行
 *   其余各段（B1–B3、C1、C3、C4）照夹具对出应有的行
 * B / C 段每处「-- :since」行里的 now() - INTERVAL '120 days' 换成夹具自己的时间起点（远在以后），只让本夹具的数据进这几段；
 * A 段按文件里的固定日期与项目名，只看本夹具的行。逐段跑（每段一个 BEGIN READ ONLY … ROLLBACK，带列名），
 * 再把整份文件原样跑一遍（ON_ERROR_STOP）。
 * 运行（隔离库执行，否则跳过；要本机有 psql）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/workforce-runtime/__tests__/prod-check-fix15-db.isolated.test.ts
 * 全部数据为 fixture；不调模型、零出站。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 FIX-15 只读核查 SQL 隔离库回归（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
if (spawnSync("psql", ["--version"]).status !== 0) skip("本机没有 psql");
assertSafeTestDatabase({ scriptName: "FIX-15 prod-check SQL DB test" });

let pass = 0;
const failures: string[] = [];
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 1200)}`}`); }
}

const SQL_FILE = path.join(process.cwd(), "docs/acceptance/fix-15/prod-check.sql");
/** 不该出现在任何一段输出里的错误原文片段 */
const RAW_TEXTS = ["no credits remaining", "Request was aborted", "前置步骤没有完成", "此前已至少", "（fixture）"];

type Row = Record<string, string>;

async function main() {
  process.env.TENDER_WORKFORCE_ANALYSIS_ENABLED = "1";
  process.env.AGENT_RUNTIME_V2_MAX_STEPS = "9";
  const { db } = await import("@/lib/db");
  const { seedWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const { createWorkforceJob } = await import("@/lib/workforce-runtime/job");
  const { buildTenderDeterministicPlan } = await import("@/lib/tender-workforce/deterministic-plan");
  const { tenderWorkforceDeterministicTools } = await import("@/lib/tender-workforce/tools");
  const { buildWorkforceTenderIdempotencyKey, TENDER_WORKFORCE_ANALYSIS_VERSION } = await import("@/lib/tender-workforce/analysis-run-service");
  const { buildTenderAnalysisGoal } = await import("@/lib/tender-workforce/trigger-service");
  const F = await import("@/lib/agent-runtime-v2/flags");

  console.log("FIX-15 prod-check.sql — isolated DB");
  const fx = await seedWorkforceFixture("pcf");
  const ORG = fx.orgId;
  const projectIds: string[] = [];
  const jobIds: string[] = [];
  const automationRunIds: string[] = [];

  try {
    async function tenderJob(name: string) {
      const p = await db.project.create({ data: { name, orgId: ORG, ownerId: fx.approverUserId, workDomain: "tender", intakeStatus: "dispatched" }, select: { id: true } });
      projectIds.push(p.id);
      const c = await createWorkforceJob({
        orgId: ORG, userId: fx.ownerUserId, role: "sales", goal: buildTenderAnalysisGoal(name), channel: "workforce", projectId: p.id, source: "tender_ui",
        plan: buildTenderDeterministicPlan({ projectId: p.id, projectName: name }), planTools: tenderWorkforceDeterministicTools(), workDomain: "tender",
        extraMetadata: { trigger: "user", analysisMode: "full", analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION },
      } as Parameters<typeof createWorkforceJob>[0]);
      if (!c.ok) throw new Error(`createWorkforceJob(tender) failed: ${JSON.stringify(c)}`);
      jobIds.push(c.jobId);
      return { jobId: c.jobId, projectId: p.id };
    }
    async function salesJob(label: string) {
      const c = await createWorkforceJob({ workDomain: "sales", orgId: ORG, userId: fx.ownerUserId, role: "sales", goal: `请整理本季度客户回款情况（FIX-15 核查 ${label} ${fx.tag}）` } as Parameters<typeof createWorkforceJob>[0]);
      if (!c.ok) throw new Error(`createWorkforceJob(sales) failed: ${JSON.stringify(c)}`);
      jobIds.push(c.jobId);
      return c.jobId;
    }
    async function ev(runId: string, eventType: string, at: Date, payload: Record<string, unknown>) {
      const max = await db.agentRunEvent.aggregate({ where: { runId }, _max: { sequence: true } });
      await db.agentRunEvent.create({ data: { orgId: ORG, runId, sequence: (max._max.sequence ?? 0) + 1, eventType, title: eventType, payload: payload as object, visibleToUser: false, createdAt: at } });
    }
    async function agentRunsInvocation(startedAt: Date, completedAt: Date, metadataJson: Record<string, unknown>) {
      const a = await db.automationRun.create({ data: { automationKey: "agent-runs", orgId: ORG, trigger: "cron", status: "succeeded", startedAt, completedAt, metadataJson: metadataJson as object } });
      automationRunIds.push(a.id);
    }
    const at = (base: Date, sec: number) => new Date(base.getTime() + sec * 1000);

    /* ── A 段：「12-3」那次 ── */
    const a = await tenderJob(`FIX15PC ${fx.tag} 12-3 Indoor Canadian Flag`);
    const aAt = new Date("2026-11-22T21:30:00Z");
    await db.agentRun.update({ where: { id: a.jobId }, data: { createdAt: aAt, status: "needs_human", errorCode: "blocked_graph", errorMessage: "前置步骤没有完成（fixture）" } });
    await db.agentRunStep.updateMany({ where: { runId: a.jobId, stepKey: "t8_synthesis" }, data: { status: "failed", errorCode: "synthesis_failed", errorMessage: "SYNTHESIS_MODEL_FAILED: 429 no credits remaining（fixture）", attemptCount: 2, startedAt: at(aAt, 480), completedAt: at(aAt, 631) } });
    await db.tenderAnalysisRun.create({ data: { orgId: ORG, projectId: a.projectId, status: "AGENT_FAILED", idempotencyKey: buildWorkforceTenderIdempotencyKey(a.jobId), sourceHashFingerprint: "fixture", createdById: fx.ownerUserId, analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION } });
    await ev(a.jobId, "job.claimed", at(aAt, 300), { attempts: 1 });
    await ev(a.jobId, "tool.started", at(aAt, 480), { stepKey: "t8_synthesis", toolCallId: "t8_synthesis:1" });
    await ev(a.jobId, "tool.failed", at(aAt, 631), { stepKey: "t8_synthesis", attempt: 1, toolCallId: "t8_synthesis:1", errorCode: "synthesis_failed", error: "SYNTHESIS_MODEL_FAILED: 429 no credits remaining（fixture）" });

    /* ── B / C 段：时间起点远在以后（每次不同），只让本夹具的数据进这几段 ── */
    const T = new Date(Date.UTC(2031, 0, 1) + Math.floor(Math.random() * 300) * 86_400_000);
    const sinceSql = `TIMESTAMP '${T.toISOString().slice(0, 19).replace("T", " ")}'`;
    // 招投标任务：t8 截断让出 1 次、失败 2 次（第 2 次是 REPEATED）；t5 连续 3 次没发出
    const b = await tenderJob(`FIX15PC ${fx.tag} recent tender`);
    await ev(b.jobId, "job.claimed", T, { attempts: 1 });
    await ev(b.jobId, "tool.started", at(T, 10), { stepKey: "t8_synthesis" });
    await ev(b.jobId, "tool.yielded", at(T, 185), { stepKey: "t8_synthesis", reason: F.INVOCATION_DEADLINE_REASON, phase: F.INVOCATION_DEADLINE_PHASE_CUT });
    await ev(b.jobId, "tool.started", at(T, 300), { stepKey: "t8_synthesis" });
    await ev(b.jobId, "tool.failed", at(T, 481.2), { stepKey: "t8_synthesis", errorCode: "synthesis_failed", error: "SYNTHESIS_MODEL_FAILED: Request was aborted.（fixture）" });
    await ev(b.jobId, "tool.started", at(T, 600), { stepKey: "t8_synthesis" });
    await ev(b.jobId, "tool.failed", at(T, 700), { stepKey: "t8_synthesis", errorCode: "synthesis_failed", error: F.INVOCATION_DEADLINE_REPEATED_ERROR });
    for (let i = 0; i < 3; i++) {
      await ev(b.jobId, "tool.started", at(T, 800 + i * 100), { stepKey: "t5_risk_analysis" });
      await ev(b.jobId, "tool.yielded", at(T, 801 + i * 100), { stepKey: "t5_risk_analysis", reason: F.INVOCATION_DEADLINE_REASON, phase: F.INVOCATION_DEADLINE_PHASE_SKIP });
    }
    // 规划：建任务（那条 job.queued 挪进时间窗）→ 规划被截止交还 1 次 → 任务级重试 1 次 → 第三次认领后写出计划；
    // 最后满 3 次再被截止，errorMessage 写成 REPEATED（C1 第二支）
    const p = await salesJob("planner");
    await db.agentRunEvent.updateMany({ where: { runId: p, eventType: "job.queued" }, data: { createdAt: at(T, 990) } });
    await ev(p, "job.claimed", at(T, 1000), { attempts: 1 });
    await ev(p, "job.queued", at(T, 1070), { continuation: true, yielded: false, invocationDeadline: true });
    await ev(p, "job.claimed", at(T, 1100), { attempts: 1 });
    await ev(p, "job.queued", at(T, 1170), { retry: true, attempts: 1 });
    await ev(p, "job.claimed", at(T, 1200), { attempts: 2 });
    await ev(p, "plan.created", at(T, 1250), {});
    await db.agentRun.update({ where: { id: p }, data: { errorCode: "model_failed", errorMessage: F.INVOCATION_DEADLINE_REPEATED_PLANNER_ERROR, updatedAt: at(T, 2000) } });
    // C2：三个不该算给 inv1 的认领，一个该算给 inv3 的
    const o = await salesJob("overlap");
    const sk = await salesJob("skipped");
    const v = await salesJob("late");
    await agentRunsInvocation(at(T, 900), at(T, 1150), { trigger: "schedule", depth: 0, workforceRunIds: [b.jobId, o, sk], workforceSkippedForBudget: 1, workforceDeadlineContinuations: 1, workforceYieldedContinuations: 0, continuationScheduled: true });
    await agentRunsInvocation(at(T, 1000), at(T, 1240), { trigger: "schedule", depth: 0, workforceRunIds: [o], workforceSkippedForBudget: 0, workforceDeadlineContinuations: 0, workforceYieldedContinuations: 0, continuationScheduled: false });
    await agentRunsInvocation(at(T, 3000), at(T, 3250), { trigger: "schedule", depth: 0, workforceRunIds: [v], workforceSkippedForBudget: 0, workforceDeadlineContinuations: 0, workforceYieldedContinuations: 0, continuationScheduled: false });
    await ev(sk, "job.claimed", at(T, 1080), { attempts: 1 }); // inv1 名单末尾、因时间不够没认领的那个：t+180 被别处认领
    await ev(o, "job.claimed", at(T, 1090), { attempts: 1 }); // inv1 与 inv2 名单里都有：归给更晚开始的 inv2（inv2 的 t+90）
    await ev(v, "job.claimed", at(T, 3170), { attempts: 1 }); // inv3 自己名单里的：t+170 → 该报
    // P 在 T+1100 的认领（inv1 的 t+200）不在 inv1 名单里：无关认领

    /* ── 跑核查 ── */
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, "");
    const original = readFileSync(SQL_FILE, "utf-8");
    const isSince = (l: string) => /-- :since\s*$/.test(l);
    const sinceLines = original.split("\n").filter(isSince);
    ok(sinceLines.length === 9 && sinceLines.every((l) => l.includes("now() - INTERVAL '120 days'")), "B / C 段共 9 处「-- :since」（B1–B4、C1 两支、C2–C4），每处都是 now() - INTERVAL '120 days'", sinceLines);
    const sql = original.split("\n").map((l) => (isSince(l) ? l.replace("now() - INTERVAL '120 days'", sinceSql) : l)).join("\n");
    ok(!sql.split("\n").some((l) => !l.trimStart().startsWith("--") && l.includes("INTERVAL '120 days'")), "换完时间起点后，语句里不剩 120 天的窗口");

    // 逐段：按「-- ── X.」切开，每段单独包一层只读事务，带列名输出
    const body = sql.slice(sql.indexOf("BEGIN READ ONLY;") + "BEGIN READ ONLY;".length, sql.lastIndexOf("ROLLBACK;"));
    const parts = body.split(/^(?=-- ── [A-C]\d\. )/m).filter((x) => /^-- ── [A-C]\d\. /.test(x));
    const seg: Record<string, Row[]> = {};
    const outputs: string[] = [];
    for (const part of parts) {
      const key = part.match(/^-- ── ([A-C]\d)\. /)![1];
      const run = spawnSync("psql", ["-X", "-q", "-A", "-F", "\t", "-P", "footer=off", "-v", "ON_ERROR_STOP=1", "-f", "-", url], { input: `BEGIN READ ONLY;\n${part}\nROLLBACK;\n`, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
      if (run.status !== 0) { ok(false, `${key} 段跑通`, run.stderr?.slice(0, 600)); seg[key] = []; continue; }
      outputs.push(run.stdout);
      const lines = run.stdout.split("\n").filter((l) => l.length > 0);
      const cols = (lines.shift() ?? "").split("\t");
      seg[key] = lines.map((l) => Object.fromEntries(l.split("\t").map((v, i) => [cols[i], v])));
    }
    ok(JSON.stringify(Object.keys(seg)) === JSON.stringify(["A1", "A2", "A3", "B1", "B2", "B3", "B4", "C1", "C2", "C3", "C4"]), "切出 11 段且都跑通", Object.keys(seg));

    // A1 / A2 / A3：只出错误码与布尔列
    const a1 = seg.A1.filter((r) => r.job_id === a.jobId);
    ok(a1.length === 1 && a1[0].t8_status === "failed" && a1[0].t8_error_code === "synthesis_failed" && a1[0].t8_error_prefix === "SYNTHESIS_MODEL_FAILED"
      && a1[0].t8_synthesis_model_failed === "t" && a1[0].t8_quota_or_rate_limit === "t" && a1[0].t8_aborted_or_timeout === "f" && a1[0].t8_deadline_repeated === "f",
      "A1：t8 以 SYNTHESIS_MODEL_FAILED 失败、像余额不足 / 限流、不是被中止（只出错误码与布尔列）", a1);
    ok(a1.length === 1 && a1[0].job_error_code === "blocked_graph" && a1[0].job_error_prefix === "" && a1[0].job_quota_or_rate_limit === "f" && a1[0].analysis_status === "AGENT_FAILED",
      "A1：Job 的错误信息也只出错误码、开头代码（没有就为空）与布尔列", a1);
    ok(!Object.keys(seg.A1[0] ?? {}).some((c) => /message|error_\d+/.test(c)), "A1 不再有错误原文列（job_error_message / t8_error_message）", Object.keys(seg.A1[0] ?? {}));
    const a2f = seg.A2.filter((r) => r.eventType === "tool.failed");
    ok(seg.A2.some((r) => r.eventType === "job.claimed") && a2f.length === 1 && a2f[0].error_prefix === "SYNTHESIS_MODEL_FAILED" && a2f[0].synthesis_model_failed === "t" && a2f[0].quota_or_rate_limit === "t" && a2f[0].aborted_or_timeout === "f",
      "A2：t8 那次 tool.failed 出错误码与布尔列", seg.A2);
    ok(!Object.keys(seg.A2[0] ?? {}).includes("error_800"), "A2 不再有 error_800", Object.keys(seg.A2[0] ?? {}));
    const a3 = seg.A3.filter((r) => r.runId === a.jobId);
    ok(a3.length === 1 && a3[0].looks_like_quota_or_rate_limit === "t" && a3[0].error_prefix === "SYNTHESIS_MODEL_FAILED", "A3：同一时段这次工具失败像余额不足 / 限流", a3);

    // B1 / B2 / B3 / B4
    const b1 = (kind: string, outcome: string) => seg.B1.find((r) => r.kind === kind && r.outcome === outcome);
    ok(b1("t8_synthesis", "yielded")?.n === "1" && b1("t8_synthesis", "failed")?.n === "2" && b1("t8_synthesis", "failed")?.over_180s === "1" && b1("t8_synthesis", "failed")?.max_s === "181.2" && b1("t5_legacy_or_unknown", "yielded")?.n === "3",
      "B1：t8 让出 1 次、失败 2 次（1 次超过 180 秒，最长 181.2 秒）；t5 旧分支让出 3 次", seg.B1);
    ok(seg.B2.length === 6 && seg.B2[0].secs === "181.2" && seg.B2.every((r) => r.runId === b.jobId), "B2：耗时最长的按秒数倒排（时间窗里 6 次，第一条 181.2 秒）", seg.B2);
    const b3 = seg.B3.find((r) => r.domain === "sales");
    ok(seg.B3.length === 1 && b3?.n === "1" && b3.p50_s === "50.0" && b3.over_40s === "1" && b3.sample_job_ids === `{${p}}`, "B3：规划耗时 50 秒（plan.created 与它之前最近一次认领之差）", seg.B3);
    const b4 = seg.B4.find((r) => r.domain === "sales");
    ok(seg.B4.length === 1 && b4?.jobs === "1" && b4.requeues === "1" && b4.deadline_requeues === "1",
      "B4：只重试过 1 次的任务 requeues = 1，因截止交还单独一列 = 1，建任务时那条 job.queued 不算", seg.B4);

    // C1–C4
    const c1 = seg.C1.map((r) => `${r.runId}|${r.step_key}|${r.source}`).sort();
    ok(JSON.stringify(Object.keys(seg.C1[0] ?? {})) === JSON.stringify(["runId", "step_key", "error_at", "source"]), "C1：4 列 runId, step_key, error_at, source", Object.keys(seg.C1[0] ?? {}));
    ok(JSON.stringify(c1) === JSON.stringify([`${b.jobId}|t8_synthesis|tool.failed`, `${p}||job.errorMessage`].sort()), "C1：步骤那支来自 tool.failed，规划那支来自 AgentRun.errorMessage（标 job.errorMessage）", seg.C1);
    const c1p = seg.C1.find((r) => r.runId === p);
    ok(c1p?.error_at === at(T, 2000).toISOString().slice(0, 19).replace("T", " "), "C1：规划那支的时间取 AgentRun.updatedAt", c1p);
    const startedSql = (d: Date) => d.toISOString().slice(0, 19).replace("T", " "); // 夹具时间都是整秒，psql 不出 .000
    ok(seg.C2.length === 1 && seg.C2[0].started_at === startedSql(at(T, 3000)) && seg.C2[0].late_claims === "1" && seg.C2[0].sample_job_ids === `{${v}}`,
      "C2：只报 inv3 自己名单里 t+170 秒的那次认领；inv1 窗口里不在名单里的 / 名单末尾没认领的 / 归给 inv2 的三次认领都不报", seg.C2);
    ok(seg.C3.length === 1 && seg.C3[0].runId === b.jobId && seg.C3[0].step_key === "t5_risk_analysis" && seg.C3[0].consecutive_deadline_skip === "3", "C3：t5 连续 3 次 deadline_skip", seg.C3);
    ok(seg.C4.length === 1 && seg.C4[0].startedAt === startedSql(at(T, 900)) && seg.C4[0].skipped_for_budget === "1" && seg.C4[0].deadline_continuations === "1" && seg.C4[0].continuation_scheduled === "true",
      "C4：只列留下了工作的那次调用（skipped_for_budget 1、deadline_continuations 1、安排了自触发）", seg.C4);

    // 整份：换过时间起点的与原样的都跑完
    const whole = spawnSync("psql", ["-X", "-A", "-t", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-f", "-", url], { input: sql, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
    ok(whole.status === 0, "整份文件（换过时间起点）跑完、中途不报错（ON_ERROR_STOP）", { status: whole.status, stderr: whole.stderr?.slice(0, 600) });
    const asIs = spawnSync("psql", ["-X", "-A", "-t", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-f", SQL_FILE, url], { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
    ok(asIs.status === 0, "整份文件原样跑完、中途不报错（ON_ERROR_STOP）", { status: asIs.status, stderr: asIs.stderr?.slice(0, 600) });
    outputs.push(whole.stdout ?? "", asIs.stdout ?? "");
    const leaked = RAW_TEXTS.filter((t) => outputs.some((o) => o.includes(t)));
    ok(leaked.length === 0, "所有输出里都没有错误原文", leaked);
  } finally {
    await db.automationRun.deleteMany({ where: { id: { in: automationRunIds } } }).catch(() => undefined);
    await db.tenderAnalysisRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentRunEvent.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
    await db.agentRunStep.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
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

  console.log(`\nFIX-15 prod-check SQL DB: ${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
