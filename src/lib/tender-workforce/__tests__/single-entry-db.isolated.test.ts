/**
 * FIX-18 招标分析只留一个入口 —— 隔离库 DB + HTTP（没有隔离库时跳过）
 *
 * 运行：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *     npx tsx src/lib/tender-workforce/__tests__/single-entry-db.isolated.test.ts
 *
 * openspec change tender-analysis-single-entry，design D14 第 2 层的 12 组用例：直接调路由导出的处理函数
 * （带 createSession 签的会话 cookie），对应 tender/analysis-single-entry 的各条 Scenario。
 * 全部数据为夹具；不调模型（作业只建不跑）、不发邮件。夹具里当招标文件的 ProjectDocument 一律 source: "upload"
 * （FIX-19 之后招标文件包只认招标文件包判定认的文件；不靠旧数据兜底）。
 * 期望的文案在这里照规格逐字写一遍（不引实现模块），改动前的代码上这些用例以失败报出。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 FIX-18 招标分析单一入口 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "FIX-18 tender analysis single entry DB test" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1200) : "");
  }
}

/** 规格里的文案（design D7） */
const TEXT = {
  blockedByLegacy: "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。",
  orgOn: "AI 数字员工正在分析这个项目（或在等人处理），进度见「AI 数字员工 · 投标分析」卡片；那一次分析结束后再发起。",
  orgOff: "AI 数字员工还有一次分析没跑完，跑完后再发起。",
  startInProgress: "这个项目正有一次分析在启动，过几秒再试。",
  legacyOwnActive: "当前分析仍在进行中，请等待完成后再重新分析",
  workforceDisabled: "你的账号还没开通 AI 数字员工分析，不能在卡片上发起。",
};
const LEGACY_VERSION = "tender-auto-analysis-v1";
const WF_VERSION = "tender-workforce-analysis-v1";
const BLOCKING = ["queued", "acknowledged", "planning", "planned", "running", "executing", "verifying", "repairing", "awaiting_approval", "needs_human"];
const LEGACY_IN_FLIGHT = ["PENDING", "EXTRACTING", "ANALYZING"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "fix18-single-entry-test-secret-0123456789";
  const blobDir = fs.mkdtempSync(path.join(os.tmpdir(), "fix18-blobs-"));
  process.env.PRODUCT_CONTENT_LOCAL_STORE = "1";
  process.env.PRODUCT_CONTENT_LOCAL_STORE_DIR = blobDir;
  delete process.env.TENDER_AUTO_PACKAGE_ANALYSIS_ENABLED;
  delete process.env.TENDER_DETERMINISTIC_PLAN_ENABLED;

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedWorkforceFixture, cleanupWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const { createWorkforceJob } = await import("@/lib/workforce-runtime/job");
  const { enqueueTenderPackageIfReady } = await import("@/lib/tender-auto-analysis/enqueue-package");
  const { getPackageCoverage } = await import("@/lib/tender-auto-analysis/package-coverage");
  const agentRoute = await import("@/app/api/projects/[id]/tender-analysis/agent/route");
  const packageRoute = await import("@/app/api/projects/[id]/tender-analysis/package/route");
  const runsRoute = await import("@/app/api/projects/[id]/tender-analysis/runs/route");
  const reanalyzeRoute = await import("@/app/api/projects/[id]/tender-analysis/runs/[runId]/reanalyze/route");
  const filesRoute = await import("@/app/api/projects/[id]/files/route");
  const { buildPanelEntryView } = await import("../agent-card-view");
  const { runWithTenderStartLock, setTenderStartBeforeSupersedeHookForTests } = await import("../single-entry");
  const fsMod = await import("node:fs");

  console.log("FIX-18 招标分析只留一个入口 — 隔离库");
  const fxA = await seedWorkforceFixture("fix18a"); // 开了一键分析的组织
  const fxB = await seedWorkforceFixture("fix18b"); // 没开一键分析的组织
  process.env.TENDER_WORKFORCE_ANALYSIS_ENABLED = "1";
  process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = fxA.orgId;
  process.env.TENDER_PACKAGE_AI_EXPERIENCE_ENABLED = "1";
  process.env.TENDER_PACKAGE_AI_EXPERIENCE_ORG_ALLOWLIST = "";

  type U = { id: string; email: string; role: string };
  const userOf = async (id: string): Promise<U> => {
    const u = await db.user.findUniqueOrThrow({ where: { id }, select: { id: true, email: true, role: true } });
    return { id: u.id, email: u.email ?? "", role: u.role };
  };
  const ownerA = await userOf(fxA.ownerUserId); // 在用户级开关名单里
  const adminA = await userOf(fxA.approverUserId); // 组织管理员，有项目写权限，不在用户级开关名单里
  const ownerB = await userOf(fxB.ownerUserId);

  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(orgId: string, ownerId: string, label: string, docs = 2): Promise<string> {
    seq += 1;
    const p = await db.project.create({
      data: { name: `FIX18 ${label} ${fxA.tag}-${seq}`, orgId, ownerId, workDomain: "tender", intakeStatus: "dispatched" },
      select: { id: true },
    });
    projectIds.push(p.id);
    for (let i = 0; i < docs; i++) await mkDoc(p.id, `RFP part ${i + 1}.pdf`);
    return p.id;
  }
  async function mkDoc(projectId: string, title: string) {
    const url = `/api/files/projects/${projectId}/${randomUUID()}.pdf`;
    return db.projectDocument.create({
      data: {
        projectId,
        title,
        url,
        blobUrl: url,
        fileType: "pdf",
        contentHash: `hash_${randomUUID()}`,
        parseStatus: "done",
        pageCount: 2,
        source: "upload",
      },
      select: { id: true },
    });
  }
  async function mkLegacyRun(orgId: string, projectId: string, status: string, extra: { attemptCount?: number; documentIds?: string[]; analysisVersion?: string; idempotencyKey?: string } = {}) {
    return db.tenderAnalysisRun.create({
      data: {
        orgId,
        projectId,
        status,
        runKind: "FULL",
        analysisVersion: extra.analysisVersion ?? LEGACY_VERSION,
        idempotencyKey: extra.idempotencyKey ?? `fix18_${randomUUID()}`,
        sourceHashFingerprint: `fp_${randomUUID()}`,
        createdById: ownerA.id,
        attemptCount: extra.attemptCount ?? 0,
        nextAttemptAt: status === "FAILED" ? new Date() : null,
        ...(extra.documentIds
          ? { documents: { create: extra.documentIds.map((documentId) => ({ documentId, contentHash: "h", role: "PRIMARY" })) } }
          : {}),
      },
      select: { id: true },
    });
  }
  async function mkJob(orgId: string, userId: string, projectId: string, status: string) {
    const created = await createWorkforceJob({
      orgId,
      userId,
      role: "sales",
      goal: "分析这份招标文件",
      channel: "workforce",
      projectId,
      workDomain: "tender",
    } as Parameters<typeof createWorkforceJob>[0]);
    if (!created.ok) throw new Error(`createWorkforceJob failed: ${JSON.stringify(created)}`);
    if (status !== "queued") await db.agentRun.update({ where: { id: created.jobId }, data: { status } });
    return created.jobId;
  }
  const jobWhere = (orgId: string, projectId: string) => ({
    orgId,
    runType: "workforce_job",
    AND: [
      { metadata: { path: ["projectId"], equals: projectId } },
      { metadata: { path: ["workDomain"], equals: "tender" } },
    ],
  });
  const jobsOf = (orgId: string, projectId: string) => db.agentRun.findMany({ where: jobWhere(orgId, projectId), select: { id: true, status: true } });
  const legacyRunsOf = (projectId: string) =>
    db.tenderAnalysisRun.findMany({ where: { projectId, analysisVersion: { not: WF_VERSION } }, select: { id: true, status: true } });
  async function inFlightTotal(orgId: string, projectId: string) {
    const jobs = (await jobsOf(orgId, projectId)).filter((j) => BLOCKING.includes(j.status)).length;
    const legacy = (await legacyRunsOf(projectId)).filter((r) => LEGACY_IN_FLIGHT.includes(r.status)).length;
    return { jobs, legacy, total: jobs + legacy };
  }
  /**
   * 每轮 / 每组之后清掉本项目的分析记录，作业标为已取消（不删行：并发配额的预留按作业号在作业结束时惰性释放，
   * 删掉作业行会让预留一直占着额度到 5 分钟过期）。已取消的作业不在活跃阻断集里。
   */
  const deleteLegacyRuns = (projectId: string) => db.tenderAnalysisRun.deleteMany({ where: { projectId, analysisVersion: { not: WF_VERSION } } });
  async function resetProject(orgId: string, projectId: string) {
    await db.tenderAnalysisRun.deleteMany({ where: { projectId } });
    await db.agentRun.updateMany({ where: { ...jobWhere(orgId, projectId), status: { notIn: ["completed", "failed", "cancelled"] } }, data: { status: "cancelled" } });
  }

  // ── HTTP ──
  const cookieFor = async (u: U) => `qy_session=${await createSession({ sub: u.id, email: u.email, role: u.role })}`;
  type Res = { status: number; body: Record<string, unknown>; text: string; ms: number };
  async function call(
    handler: (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
    u: U,
    method: string,
    url: string,
    params: Record<string, string>,
    body?: unknown,
  ): Promise<Res> {
    const headers: Record<string, string> = { cookie: await cookieFor(u) };
    if (body !== undefined) headers["content-type"] = "application/json";
    const t0 = Date.now();
    const res = await handler(new NextRequest(`http://localhost${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), {
      params: Promise.resolve(params),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* 非 JSON */
    }
    return { status: res.status, body: parsed, text, ms: Date.now() - t0 };
  }
  type H = Parameters<typeof call>[0];
  const agentGet = (u: U, pid: string) => call(agentRoute.GET as unknown as H, u, "GET", `/api/projects/${pid}/tender-analysis/agent`, { id: pid });
  const agentPost = (u: U, pid: string, body: Record<string, unknown>) =>
    call(agentRoute.POST as unknown as H, u, "POST", `/api/projects/${pid}/tender-analysis/agent`, { id: pid }, body);
  const pkgPost = (u: U, pid: string, action: "enqueue" | "reanalyze") =>
    call(packageRoute.POST as unknown as H, u, "POST", `/api/projects/${pid}/tender-analysis/package`, { id: pid }, { action });
  const runsLatest = (u: U, pid: string) => call(runsRoute.GET as unknown as H, u, "GET", `/api/projects/${pid}/tender-analysis/runs?latest=1`, { id: pid });
  const runReanalyze = (u: U, pid: string, runId: string) =>
    call(reanalyzeRoute.POST as unknown as H, u, "POST", `/api/projects/${pid}/tender-analysis/runs/${runId}/reanalyze`, { id: pid, runId });
  async function upload(u: U, pid: string) {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n", "utf8");
    const form = new FormData();
    form.append("files", new File([pdf], `RFP upload ${randomUUID().slice(0, 6)}.pdf`, { type: "application/pdf" }));
    const res = await filesRoute.POST(
      new NextRequest(`http://localhost/api/projects/${pid}/files`, { method: "POST", headers: { cookie: await cookieFor(u) }, body: form }),
      { params: Promise.resolve({ id: pid }) },
    );
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text) as Record<string, unknown> };
  }
  const agentOf = (r: Res) => (r.body.agent ?? {}) as Record<string, unknown>;
  /** 另开一个事务拿住发起用的锁 ms 毫秒；acquired 在真正拿到锁时 resolve（从这一刻起计时），done 在事务结束时 resolve */
  function holdLock(orgId: string, projectId: string, ms: number): { acquired: Promise<void>; done: Promise<void> } {
    let markAcquired!: () => void;
    const acquired = new Promise<void>((r) => (markAcquired = r));
    const done = db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tender-workforce-start:${orgId}:${projectId}`}))`;
        markAcquired();
        await sleep(ms);
      },
      { maxWait: 5_000, timeout: ms + 15_000 },
    );
    return { acquired, done };
  }

  try {
    /* ══════════ 1. 旧管线 PENDING：一键分析开始与重新分析都 409 ══════════ */
    console.log("\n[1 旧管线排队中，一键分析被挡]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g1");
      const done = await mkJob(fxA.orgId, ownerA.id, p, "completed");
      const legacy = await mkLegacyRun(fxA.orgId, p, "PENDING");
      const s = await agentPost(ownerA, p, { action: "start", requestId: randomUUID() });
      const r = await agentPost(ownerA, p, { action: "restart", requestId: randomUUID() });
      for (const [label, res] of [["开始", s], ["重新分析", r]] as const) {
        ok(res.status === 409 && res.body.code === "ACTIVE_JOB_EXISTS" && res.body.error === TEXT.blockedByLegacy, `1：旧管线 PENDING 时一键分析「${label}」返回 409 / ACTIVE_JOB_EXISTS / 文案`, res.body);
      }
      const jobs = await jobsOf(fxA.orgId, p);
      ok(jobs.length === 1 && jobs[0].id === done && jobs[0].status === "completed", "1：作业数不变，已完成的作业仍是已完成（没被取消）", jobs);
      const lr = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: legacy.id }, select: { status: true } });
      ok(lr.status === "PENDING", "1：旧管线记录仍是 PENDING", lr);
      await resetProject(fxA.orgId, p);

      // 作业等人处理、同时旧管线有一单 PENDING：「重新分析」被挡住，等人处理的作业不被取消
      const pn = await mkProject(fxA.orgId, ownerA.id, "g1b");
      const waiting = await mkJob(fxA.orgId, ownerA.id, pn, "needs_human");
      await mkLegacyRun(fxA.orgId, pn, "PENDING");
      const rn = await agentPost(ownerA, pn, { action: "restart", requestId: randomUUID() });
      ok(rn.status === 409 && rn.body.code === "ACTIVE_JOB_EXISTS" && rn.body.error === TEXT.blockedByLegacy, "1：作业等人处理、旧管线 PENDING 时「重新分析」返回 409", rn.body);
      const wj = await jobsOf(fxA.orgId, pn);
      ok(wj.length === 1 && wj[0].id === waiting && wj[0].status === "needs_human", "1：等人处理的作业没被取消、没有新建作业", wj);
      await resetProject(fxA.orgId, pn);

      // 作业在排队、旧管线也有一单 PENDING（部署前就在并行的那种）：「开始」也 409，不是「复用那张作业」返回 200
      // （锁内第一次查旧管线在查本项目作业之前；第二轮修订复跑变异 M32b 时补）
      const pq = await mkProject(fxA.orgId, ownerA.id, "g1c");
      const queuedJob = await mkJob(fxA.orgId, ownerA.id, pq, "queued");
      await mkLegacyRun(fxA.orgId, pq, "PENDING");
      const sq = await agentPost(ownerA, pq, { action: "start", requestId: randomUUID() });
      ok(sq.status === 409 && sq.body.code === "ACTIVE_JOB_EXISTS" && sq.body.error === TEXT.blockedByLegacy && sq.body.jobId === undefined, "1：作业排队、旧管线 PENDING 时「开始」返回 409（不复用那张作业）", sq.body);
      const qj = await jobsOf(fxA.orgId, pq);
      ok(qj.length === 1 && qj[0].id === queuedJob && qj[0].status === "queued", "1：排队的作业没被取消、没有新建作业", qj);
      await resetProject(fxA.orgId, pq);
    }

    /* ══════════ 2. 旧管线 FAILED 待重试：标为已被替代再发起 ══════════ */
    console.log("\n[2 停掉旧管线失败后的自动重试]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g2");
      const f2 = await mkLegacyRun(fxA.orgId, p, "FAILED", { attemptCount: 2 });
      const f5 = await mkLegacyRun(fxA.orgId, p, "FAILED", { attemptCount: 5 });
      const s = await agentPost(ownerA, p, { action: "start", requestId: randomUUID() });
      ok(s.status === 200 && typeof s.body.jobId === "string", "2：FAILED 尝试 2 次时一键分析发起成功", s.body);
      const r2 = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: f2.id }, select: { status: true, nextAttemptAt: true } });
      const r5 = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: f5.id }, select: { status: true } });
      ok(r2.status === "SUPERSEDED" && r2.nextAttemptAt === null, "2：那一单变成 SUPERSEDED、下次重试时间清空，定时任务不再认领", r2);
      ok(r5.status === "FAILED", "2：尝试 5 次的失败记录不动", r5);
      await resetProject(fxA.orgId, p);

      const p2 = await mkProject(fxA.orgId, ownerA.id, "g2b");
      const f = await mkLegacyRun(fxA.orgId, p2, "FAILED", { attemptCount: 2 });
      // 发起之前定时任务已经认领（EXTRACTING）：被锁内第一步的「旧管线在跑」预检挡住
      await db.tenderAnalysisRun.update({ where: { id: f.id }, data: { status: "EXTRACTING" } });
      const s2 = await agentPost(ownerA, p2, { action: "start", requestId: randomUUID() });
      ok(s2.status === 409 && s2.body.code === "ACTIVE_JOB_EXISTS" && s2.body.error === TEXT.blockedByLegacy, "2：预检——那一单在发起前已被定时任务认领（EXTRACTING）时返回 409", s2.body);
      ok((await jobsOf(fxA.orgId, p2)).length === 0, "2：被挡住时不建作业");
      await resetProject(fxA.orgId, p2);

      // 交错（挑错复核 F1）：定时任务在锁内第一次查之后、标记之前认领了那一单。定时任务认领不拿这把锁，
      // 这里用测试注入口在标记前一刻、从另一条连接（全局 db，不在发起的事务里）做与 worker.ts claimRun 相同的条件更新并提交。
      // 标记时 findMany 已找不到它（claimedByWorker 为 false），只有「标记后无条件重查」才挡得住
      for (const action of typeof setTenderStartBeforeSupersedeHookForTests === "function" ? (["start", "restart"] as const) : []) {
        const p3 = await mkProject(fxA.orgId, ownerA.id, `g2c-${action}`);
        const prior = action === "restart" ? await mkJob(fxA.orgId, ownerA.id, p3, "needs_human") : null;
        const fr = await mkLegacyRun(fxA.orgId, p3, "FAILED", { attemptCount: 2 });
        let claimedCount = -1;
        setTenderStartBeforeSupersedeHookForTests(async () => {
          const now = new Date();
          const claimed = await db.tenderAnalysisRun.updateMany({
            where: { id: fr.id, status: "FAILED", attemptCount: 2, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }, { status: { in: ["PENDING", "FAILED"] } }] },
            data: { status: "EXTRACTING", attemptCount: { increment: 1 }, leaseOwner: "tender-worker:fix18-test", leaseExpiresAt: new Date(now.getTime() + 300_000), nextAttemptAt: null, workerStep: "CLAIMED" },
          });
          claimedCount = claimed.count;
        });
        let s3: Res;
        try {
          s3 = await agentPost(ownerA, p3, { action, requestId: randomUUID() });
        } finally {
          setTenderStartBeforeSupersedeHookForTests(null);
        }
        ok(claimedCount === 1, `2：交错（${action}）——注入口里模拟的定时任务认领已提交`, { claimedCount });
        ok(s3.status === 409 && s3.body.code === "ACTIVE_JOB_EXISTS" && s3.body.error === TEXT.blockedByLegacy, `2：交错（${action}）——标记前一刻被定时任务认领时返回 409 / ACTIVE_JOB_EXISTS / 文案`, s3.body);
        const jr = await jobsOf(fxA.orgId, p3);
        ok(
          prior ? jr.length === 1 && jr[0].id === prior && jr[0].status === "needs_human" : jr.length === 0,
          `2：交错（${action}）——不建作业${prior ? "，等人处理的旧作业不被取消" : ""}`,
          jr,
        );
        const lr3 = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: fr.id }, select: { status: true, attemptCount: true } });
        ok(lr3.status === "EXTRACTING" && lr3.attemptCount === 3, `2：交错（${action}）——旧管线那一单照旧由定时任务跑（EXTRACTING，没被标成已被替代）`, lr3);
        await resetProject(fxA.orgId, p3);
      }
      if (typeof setTenderStartBeforeSupersedeHookForTests !== "function") ok(false, "2：single-entry.ts 导出 D6 测试注入口（改动前没有，交错用例不运行）");
    }

    /* ══════════ 3. 一键分析在跑（组织开着）：旧管线三个入口 409 ══════════ */
    console.log("\n[3 一键分析在跑，旧管线被挡]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g3");
      const review = await mkLegacyRun(fxA.orgId, p, "REVIEW_REQUIRED");
      const job = await mkJob(fxA.orgId, ownerA.id, p, "queued");
      for (const status of ["queued", "needs_human"]) {
        await db.agentRun.update({ where: { id: job }, data: { status } });
        const before = (await legacyRunsOf(p)).length;
        const re = await pkgPost(ownerA, p, "reanalyze");
        const en = await pkgPost(ownerA, p, "enqueue");
        const one = await runReanalyze(ownerA, p, review.id);
        for (const [label, res] of [["…/package reanalyze", re], ["…/package enqueue", en]] as const) {
          ok(res.status === 409 && res.body.code === "ACTIVE_RUN_EXISTS" && res.body.error === TEXT.orgOn, `3：作业${status}时 ${label} 返回 409 / ACTIVE_RUN_EXISTS / 组织开着那句`, res.body);
          ok(res.body.runId === undefined && !res.text.includes(job), `3：作业${status}时 ${label} 的响应里没有作业号与 runId`);
        }
        ok(one.status === 409 && one.body.code === "active_run" && one.body.error === TEXT.orgOn, `3：作业${status}时单条记录重新分析返回 409 / active_run / 组织开着那句`, one.body);
        ok(!one.text.includes(job), `3：作业${status}时单条记录接口的响应里没有作业号`);
        ok((await legacyRunsOf(p)).length === before, `3：作业${status}时不新建旧管线记录`);
      }
      await resetProject(fxA.orgId, p);

      const p2 = await mkProject(fxA.orgId, ownerA.id, "g3b");
      const review2 = await mkLegacyRun(fxA.orgId, p2, "REVIEW_REQUIRED");
      await mkLegacyRun(fxA.orgId, p2, "PENDING");
      const own = await runReanalyze(ownerA, p2, review2.id);
      ok(own.status === 409 && own.body.code === "active_run" && own.body.error === TEXT.legacyOwnActive, "3：旧管线自己有一单 PENDING 时单条记录接口返回 409 / active_run / 既有文案（原 400）", { status: own.status, body: own.body });
      ok((await legacyRunsOf(p2)).length === 2, "3：旧管线记录数不变");
      await resetProject(fxA.orgId, p2);
    }

    /* ══════════ 4. 并发：每轮恰好 1 单 ══════════ */
    console.log("\n[4 两条入口同时发起]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g4");
      const pairs: Array<{ name: string; wf: "start" | "restart"; legacy: "reanalyze" | "enqueue" }> = [
        { name: "一键分析「开始」对旧管线「重新分析」", wf: "start", legacy: "reanalyze" },
        { name: "一键分析「重新分析」对旧管线「入队」", wf: "restart", legacy: "enqueue" },
      ];
      for (const pair of pairs) {
        const bad: unknown[] = [];
        for (let round = 0; round < 10; round++) {
          await resetProject(fxA.orgId, p);
          const fireWf = () => agentPost(ownerA, p, { action: pair.wf, requestId: randomUUID() });
          const fireLegacy = () => pkgPost(ownerA, p, pair.legacy);
          let wf: Res;
          let lg: Res;
          if (round % 2 === 0) {
            const a = fireWf();
            const b = fireLegacy();
            [wf, lg] = await Promise.all([a, b]);
          } else {
            const b = fireLegacy();
            const a = fireWf();
            [lg, wf] = await Promise.all([b, a]);
          }
          const tot = await inFlightTotal(fxA.orgId, p);
          const wfWon = tot.jobs === 1;
          const loserOk = wfWon
            ? lg.status === 409 && lg.body.code === "ACTIVE_RUN_EXISTS" && lg.body.error === TEXT.orgOn && wf.status === 200
            : wf.status === 409 && wf.body.code === "ACTIVE_JOB_EXISTS" && wf.body.error === TEXT.blockedByLegacy && lg.status === 200;
          if (tot.total !== 1 || !loserOk) bad.push({ round, tot, wf: [wf.status, wf.body.code, wf.body.error], lg: [lg.status, lg.body.code, lg.body.error] });
        }
        ok(bad.length === 0, `4：${pair.name}，10 轮（单双轮调换先发）每轮结束时进行中合计恰好 1，输的一方码与文案对`, bad);
      }
      await resetProject(fxA.orgId, p);
    }

    /* ══════════ 5. 持锁 6 秒 / 12 秒；卡片 starting ══════════ */
    console.log("\n[5 等锁]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g5");
      const holder6 = holdLock(fxA.orgId, p, 6_000);
      await holder6.acquired;
      const during = await agentGet(ownerA, p);
      ok(agentOf(during).starting === true, "5：另一个事务拿住发起用的锁时，卡片接口 starting=true", agentOf(during));
      const t0 = Date.now();
      const three6 = await Promise.all([
        agentPost(ownerA, p, { action: "start", requestId: randomUUID() }),
        pkgPost(ownerA, p, "reanalyze"),
        pkgPost(ownerA, p, "enqueue"),
      ]);
      await holder6.done;
      const elapsed6 = Date.now() - t0;
      ok(
        three6.length === 3 && three6.every((r) => r.status === 200 || r.status === 409) && elapsed6 >= 5_000,
        `5：拿住 6 秒时三个入口在锁释放后照常判定，没有 500（${elapsed6} ms；${three6.map((r) => r.status).join("/")}）`,
        three6.map((r) => [r.status, r.body.code, r.body.error]),
      );
      ok((await inFlightTotal(fxA.orgId, p)).total === 1, "5：拿住 6 秒那一轮结束时进行中合计 1");
      const after = await agentGet(ownerA, p);
      ok(agentOf(after).starting === false, "5：那个事务结束后卡片接口 starting 变回 false", agentOf(after));
      await resetProject(fxA.orgId, p);

      const holder12 = holdLock(fxA.orgId, p, 12_000);
      await holder12.acquired;
      const t1 = Date.now();
      const [wf, re, en] = await Promise.all([
        agentPost(ownerA, p, { action: "start", requestId: randomUUID() }),
        pkgPost(ownerA, p, "reanalyze"),
        pkgPost(ownerA, p, "enqueue"),
      ]);
      const elapsed12 = Date.now() - t1;
      await holder12.done;
      ok(wf.status === 409 && wf.body.code === "ACTIVE_JOB_EXISTS" && wf.body.error === TEXT.startInProgress, "5：拿住 12 秒时一键分析开始返回 409 / ACTIVE_JOB_EXISTS / 「正在启动」", wf.body);
      ok(re.status === 409 && re.body.code === "ACTIVE_RUN_EXISTS" && re.body.error === TEXT.startInProgress, "5：拿住 12 秒时旧管线重新分析返回 409 / ACTIVE_RUN_EXISTS / 「正在启动」", re.body);
      ok(en.status === 409 && en.body.code === "ACTIVE_RUN_EXISTS" && en.body.error === TEXT.startInProgress, "5：拿住 12 秒时旧管线入队返回 409 / ACTIVE_RUN_EXISTS / 「正在启动」", en.body);
      ok(
        [wf.ms, re.ms, en.ms].every((ms) => ms >= 9_000 && ms < 11_000),
        `5：三者都在约 10 秒时返回（${[wf.ms, re.ms, en.ms].join(" / ")} ms，总 ${elapsed12} ms）`,
      );
      const tot = await inFlightTotal(fxA.orgId, p);
      ok(tot.total === 0 && (await legacyRunsOf(p)).length === 0, "5：等锁超时没有新建任何记录", tot);
      await resetProject(fxA.orgId, p);

      // 持锁回调里抛出的普通错误，消息里含「lock timeout」字样也原样抛出（不当成等锁超时）
      const plain = new Error("upstream service lock timeout, please retry");
      let thrown: unknown = null;
      try {
        await runWithTenderStartLock(fxA.orgId, p, async () => {
          throw plain;
        });
      } catch (e) {
        thrown = e;
      }
      ok(thrown === plain, "5：持锁回调里消息含「lock timeout」的普通错误原样抛出，不回「正在启动」");
    }

    /* ══════════ 6. canStart / agentCardEnabled / 名单外的人 403 / 文件提示 ══════════ */
    console.log("\n[6 能不能用卡片发起与文件提示]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g6");
      const asOwner = await agentGet(ownerA, p);
      const asAdmin = await agentGet(adminA, p);
      ok(agentOf(asOwner).canStart === true, "6：名单里的用户 canStart=true", agentOf(asOwner));
      ok(agentOf(asAdmin).canStart === false && agentOf(asAdmin).enabled === true, "6：名单外的用户 canStart=false（组织开着，enabled=true）", agentOf(asAdmin));
      ok(JSON.stringify(agentOf(asOwner).packageHint) === JSON.stringify({ kind: "ready" }), "6：没有分析记录与作业、文件都处理完 → packageHint 为 {kind:\"ready\"}", agentOf(asOwner).packageHint);
      ok(agentOf(asAdmin).packageHint === null, "6：名单外的用户不算文件提示（null）", agentOf(asAdmin).packageHint);
      const list = await runsLatest(ownerA, p);
      ok(list.status === 200 && list.body.agentCardEnabled === true && list.body.run === null, "6：列表接口在开了一键分析的组织里 agentCardEnabled=true，run 照旧", list.body);

      const waiting = await mkJob(fxA.orgId, ownerA.id, p, "needs_human");
      const denied = await agentPost(adminA, p, { action: "restart", requestId: randomUUID() });
      ok(denied.status === 403 && denied.body.error === TEXT.workforceDisabled, "6：名单外的人对一张等人处理的作业调「重新分析」返回 403", denied.body);
      const w = await db.agentRun.findUniqueOrThrow({ where: { id: waiting }, select: { status: true } });
      ok(w.status === "needs_human", "6：那张作业仍是等人处理（没被先取消）", w);
      ok((await jobsOf(fxA.orgId, p)).length === 1, "6：没有新建作业");
      await resetProject(fxA.orgId, p);

      // 分析之后又传了 2 个能读的文件
      const p2 = await mkProject(fxA.orgId, ownerA.id, "g6b", 0);
      const d1 = await mkDoc(p2, "RFP main.pdf");
      const d2 = await mkDoc(p2, "Addendum 1.pdf");
      const done = await mkLegacyRun(fxA.orgId, p2, "REVIEW_REQUIRED", { documentIds: [d1.id, d2.id] });
      await mkDoc(p2, "Appendix A.pdf");
      await mkDoc(p2, "Appendix B.pdf");
      const coverage = await getPackageCoverage(p2, done.id);
      const hint = agentOf(await agentGet(ownerA, p2)).packageHint as { kind?: string; count?: number } | null;
      ok(
        hint?.kind === "not_yet_analyzed" && hint.count === 2 && coverage.eligible - coverage.analyzed === 2,
        `6：「还没纳入」的 N 与 FIX-13 覆盖计数一致（N=${hint?.count}，覆盖 ${coverage.eligible}-${coverage.analyzed}）`,
        { hint, coverage: { eligible: coverage.eligible, analyzed: coverage.analyzed } },
      );
      // 投标包 AI 体验关着：「还没纳入」不算；从没有过一键分析作业、文件包已就绪 → 按代码落到 ready
      process.env.TENDER_PACKAGE_AI_EXPERIENCE_ENABLED = "0";
      const hintOff = agentOf(await agentGet(ownerA, p2)).packageHint;
      process.env.TENDER_PACKAGE_AI_EXPERIENCE_ENABLED = "1";
      ok(JSON.stringify(hintOff) === JSON.stringify({ kind: "ready" }), "6：投标包 AI 体验关着时不出「还没纳入」；没有过作业、文件就绪 → ready", hintOff);
      await resetProject(fxA.orgId, p2);

      // 反例：旧管线有一单在跑 → null；有过一张已完成的作业、文件就绪、没有记录 → null；最新记录已纳入全部文件、没有作业 → ready
      const p3 = await mkProject(fxA.orgId, ownerA.id, "g6c");
      await mkLegacyRun(fxA.orgId, p3, "PENDING");
      ok(agentOf(await agentGet(ownerA, p3)).packageHint === null, "6：旧管线有一单在跑时不出文件提示（null）");
      await resetProject(fxA.orgId, p3);
      const p4 = await mkProject(fxA.orgId, ownerA.id, "g6d");
      await mkJob(fxA.orgId, ownerA.id, p4, "completed");
      ok(agentOf(await agentGet(ownerA, p4)).packageHint === null, "6：有过一张已完成的作业、文件就绪时不出「文件已就绪」（null）");
      await resetProject(fxA.orgId, p4);
      const p5 = await mkProject(fxA.orgId, ownerA.id, "g6e", 0);
      const e1 = await mkDoc(p5, "RFP main.pdf");
      const e2 = await mkDoc(p5, "Addendum 1.pdf");
      await mkLegacyRun(fxA.orgId, p5, "REVIEW_REQUIRED", { documentIds: [e1.id, e2.id] });
      ok(JSON.stringify(agentOf(await agentGet(ownerA, p5)).packageHint) === JSON.stringify({ kind: "ready" }), "6：最新记录已纳入全部能读的文件、没有作业 → ready（不出「还没纳入」）");
      await resetProject(fxA.orgId, p5);

      // 挑错复核 F8 / F3（变异 X21）：「有一次分析在跑」与卡片发起按钮的显示条件一致——
      // 作业排队 / 分析中（卡片没有发起按钮）→ null；等人处理 / 等审批（卡片有「重新分析」）→ 照常按文件数算
      for (const [status, expectCount] of [
        ["queued", null],
        ["running", null],
        ["needs_human", 2],
        ["awaiting_approval", 2],
      ] as const) {
        const pj = await mkProject(fxA.orgId, ownerA.id, `g6f-${status}`, 0);
        const j1 = await mkDoc(pj, "RFP main.pdf");
        const j2 = await mkDoc(pj, "Addendum 1.pdf");
        await mkLegacyRun(fxA.orgId, pj, "REVIEW_REQUIRED", { documentIds: [j1.id, j2.id] });
        await mkDoc(pj, "Appendix A.pdf");
        await mkDoc(pj, "Appendix B.pdf");
        await mkJob(fxA.orgId, ownerA.id, pj, status);
        const a = agentOf(await agentGet(ownerA, pj));
        const h = a.packageHint as { kind?: string; count?: number } | null;
        ok(
          expectCount === null ? h === null : h?.kind === "not_yet_analyzed" && h.count === expectCount,
          `6：作业 ${status}、最新记录之后又传了 2 个文件 → packageHint ${expectCount === null ? "为 null（卡片没有发起按钮）" : "按文件数给 2（卡片有「重新分析」）"}`,
          { status, canStart: a.canStart, packageHint: h },
        );
        await resetProject(fxA.orgId, pj);
      }

      // 挑错复核 F3（变异 X18）：文件提示取最新一条记录——两条记录纳入数不同
      const p7 = await mkProject(fxA.orgId, ownerA.id, "g6g", 0);
      const k1 = await mkDoc(p7, "RFP main.pdf");
      const k2 = await mkDoc(p7, "Addendum 1.pdf");
      const k3 = await mkDoc(p7, "Appendix A.pdf");
      await mkDoc(p7, "Appendix B.pdf");
      const older = await mkLegacyRun(fxA.orgId, p7, "REVIEW_REQUIRED", { documentIds: [k1.id] });
      const newer = await mkLegacyRun(fxA.orgId, p7, "REVIEW_REQUIRED", { documentIds: [k1.id, k2.id, k3.id] });
      await db.tenderAnalysisRun.update({ where: { id: older.id }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
      await db.tenderAnalysisRun.update({ where: { id: newer.id }, data: { createdAt: new Date() } });
      const h7 = agentOf(await agentGet(ownerA, p7)).packageHint as { kind?: string; count?: number } | null;
      ok(h7?.kind === "not_yet_analyzed" && h7.count === 1, "6：两条记录（早的纳入 1 个、新的纳入 3 个，共 4 个文件）→ 按最新那条给 1（不是 3）", h7);
      await resetProject(fxA.orgId, p7);

      // 挑错复核 F3（变异 X17）：用户级开关的角色按岗位派生——不在用户名单里，岗位派生出的角色（sales）在角色名单里 → 能用卡片发起
      const fxC = await seedWorkforceFixture("fix18c");
      const prevUserAllow = process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST;
      const prevRoleAllow = process.env.WORKFORCE_RUNTIME_ROLE_ALLOWLIST;
      const extraUsers: string[] = [];
      try {
        const { seedOrgAuthorizationProfiles } = await import("@/lib/authorization/seed-org-profiles");
        await db.organization.update({ where: { id: fxC.orgId }, data: { industryPackId: "window_covering_services_v1" } });
        await seedOrgAuthorizationProfiles(fxC.orgId);
        const mkMember = async (label: string): Promise<U> => {
          const u = await db.user.create({
            data: { email: `fix18_${label}_${fxC.tag}@test.qingyan.local`, name: `FIX18 ${label}`, role: "user", status: "active" },
            select: { id: true, email: true, role: true },
          });
          extraUsers.push(u.id);
          await db.organizationMember.create({ data: { orgId: fxC.orgId, userId: u.id, role: "org_member", status: "active" } });
          return { id: u.id, email: u.email ?? "", role: u.role };
        };
        const rep = await mkMember("rep");
        const plain = await mkMember("plain");
        const salesRep = await db.roleProfile.findUniqueOrThrow({ where: { orgId_key: { orgId: fxC.orgId, key: "sales_rep" } }, select: { id: true } });
        await db.principalRoleBinding.create({ data: { orgId: fxC.orgId, principalType: "HUMAN", principalId: rep.id, roleProfileId: salesRep.id, status: "active" } });
        process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = `${fxA.orgId},${fxC.orgId}`;
        process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = "";
        process.env.WORKFORCE_RUNTIME_ROLE_ALLOWLIST = "sales";
        const pRep = await mkProject(fxC.orgId, rep.id, "g6h-rep");
        const pPlain = await mkProject(fxC.orgId, plain.id, "g6h-plain");
        const gRep = await agentGet(rep, pRep);
        const gPlain = await agentGet(plain, pPlain);
        ok(
          gRep.status === 200 && agentOf(gRep).enabled === true && agentOf(gRep).canStart === true,
          "6：平台角色 user、绑了 sales_rep 岗位（派生为 sales）、不在用户名单里、角色名单只有 sales → canStart=true（角色按岗位派生）",
          { status: gRep.status, agent: agentOf(gRep) },
        );
        ok(
          gPlain.status === 200 && agentOf(gPlain).enabled === true && agentOf(gPlain).canStart === false,
          "6：同一组织里没绑岗位的人（派生为 user）→ canStart=false",
          { status: gPlain.status, agent: agentOf(gPlain) },
        );
        await resetProject(fxC.orgId, pRep);
        await resetProject(fxC.orgId, pPlain);
      } finally {
        process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = fxA.orgId;
        process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = prevUserAllow;
        process.env.WORKFORCE_RUNTIME_ROLE_ALLOWLIST = prevRoleAllow ?? "";
        // 本例的项目、岗位与人在这里清掉（组织要在项目之后删）；删不掉的留作残留，不影响断言
        const fxCProjects = await db.project.findMany({ where: { orgId: fxC.orgId }, select: { id: true } });
        for (const { id: pid } of fxCProjects) {
          await db.tenderAnalysisRun.deleteMany({ where: { projectId: pid } }).catch(() => {});
          await db.projectDocument.deleteMany({ where: { projectId: pid } }).catch(() => {});
          await db.project.delete({ where: { id: pid } }).catch(() => {});
        }
        await db.principalRoleBinding.deleteMany({ where: { orgId: fxC.orgId } }).catch(() => {});
        await db.organizationMember.deleteMany({ where: { orgId: fxC.orgId, userId: { in: extraUsers } } }).catch(() => {});
        await db.roleProfile.deleteMany({ where: { orgId: fxC.orgId } }).catch(() => {});
        await cleanupWorkforceFixture(fxC).catch(() => {});
        await db.user.deleteMany({ where: { id: { in: extraUsers } } }).catch(() => {});
      }
    }

    /* ══════════ 7. 开了一键分析的组织：上传后不自动发起（做法 B） ══════════ */
    console.log("\n[7 开了一键分析的组织不自动发起]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g7");
      const auto = await enqueueTenderPackageIfReady({
        projectId: p,
        userId: ownerA.id,
        orgId: fxA.orgId,
        trigger: "fix18-test",
        env: { ...process.env, TENDER_AUTO_PACKAGE_ANALYSIS_ENABLED: "true" },
      });
      ok(auto.enqueued === false && auto.reason === "agent_card_manual", "7：自动开关开、文件处理完 → 原因 agent_card_manual", auto);
      ok((await jobsOf(fxA.orgId, p)).length === 0 && (await db.tenderAnalysisRun.count({ where: { projectId: p } })) === 0, "7：没有新建作业或旧管线记录");

      const p2 = await mkProject(fxA.orgId, ownerA.id, "g7b", 0);
      const up = await upload(ownerA, p2);
      const ta = up.body.tenderAnalysis as { reason?: string; enqueued?: boolean } | undefined;
      ok(up.status === 201 && ta?.reason === "agent_card_manual" && ta.enqueued === false, "7：自动开关关、上传一份招标 PDF → 上传响应里的原因为 agent_card_manual", up.body);
      const docs = await db.projectDocument.findMany({ where: { projectId: p2 }, select: { contentHash: true } });
      ok(docs.length === 1 && Boolean(docs[0].contentHash), "7：这份文件的内容指纹已写入", docs);
      ok((await jobsOf(fxA.orgId, p2)).length === 0 && (await db.tenderAnalysisRun.count({ where: { projectId: p2 } })) === 0, "7：上传后没有新建任何记录");
      await resetProject(fxA.orgId, p);
      await resetProject(fxA.orgId, p2);
    }

    /* ══════════ 8. 没开一键分析的组织：照常 ══════════ */
    console.log("\n[8 没开一键分析的组织]");
    {
      const p = await mkProject(fxB.orgId, ownerB.id, "g8");
      const auto = await enqueueTenderPackageIfReady({
        projectId: p,
        userId: ownerB.id,
        orgId: fxB.orgId,
        trigger: "fix18-test",
        env: { ...process.env, TENDER_AUTO_PACKAGE_ANALYSIS_ENABLED: "true" },
      });
      ok(auto.enqueued === true && (await legacyRunsOf(p)).length === 1, "8：自动开关开、文件处理完 → 照常新建一条旧管线记录", auto);
      const p2 = await mkProject(fxB.orgId, ownerB.id, "g8b", 0);
      const up = await upload(ownerB, p2);
      const ta = up.body.tenderAnalysis as { enqueued?: boolean } | undefined;
      ok(up.status === 201 && ta?.enqueued === true && (await legacyRunsOf(p2)).length === 1, "8：自动开关关、上传一份招标 PDF → 照常逐文件入队一条旧管线记录", up.body);
      const p3 = await mkProject(fxB.orgId, ownerB.id, "g8c");
      const re = await pkgPost(ownerB, p3, "reanalyze");
      const p4 = await mkProject(fxB.orgId, ownerB.id, "g8d");
      const en = await pkgPost(ownerB, p4, "enqueue");
      ok(re.status === 200 && re.body.ok === true && en.status === 200 && en.body.ok === true, "8：「重新分析当前投标文件包」与「分析投标文件」照常新建", [re.body, en.body]);
      const card = agentOf(await agentGet(ownerB, p));
      ok(card.enabled === false && card.canStart === false && card.starting === false && card.packageHint === null, "8：卡片接口 enabled / canStart / starting / packageHint = false / false / false / null", card);
      const list = await runsLatest(ownerB, p);
      ok(list.body.agentCardEnabled === false && Boolean(list.body.run), "8：列表接口 agentCardEnabled=false，run 照旧", list.body);
      for (const pid of [p, p2, p3, p4]) await resetProject(fxB.orgId, pid);
    }

    /* ══════════ 9. 组织关了开关：等人处理不挡、排队仍挡、停住的分析中不挡 ══════════ */
    console.log("\n[9 组织关了一键分析]");
    {
      const p = await mkProject(fxB.orgId, ownerB.id, "g9");
      await mkJob(fxB.orgId, ownerB.id, p, "needs_human");
      const ae = await pkgPost(ownerB, p, "enqueue");
      ok(ae.status === 200 && ae.body.enqueued === true, "9：作业等人处理时旧管线入队照常新建", ae.body);
      await deleteLegacyRuns(p);
      const a = await pkgPost(ownerB, p, "reanalyze");
      const ar = await legacyRunsOf(p);
      ok(a.status === 200 && ar.length === 1 && ar[0].status === "PENDING", "9：作业等人处理时旧管线重新分析照常新建 PENDING", a.body);
      await resetProject(fxB.orgId, p);

      const p2 = await mkProject(fxB.orgId, ownerB.id, "g9b");
      const queuedJob = await mkJob(fxB.orgId, ownerB.id, p2, "queued");
      const b = await pkgPost(ownerB, p2, "reanalyze");
      const be = await pkgPost(ownerB, p2, "enqueue");
      ok(b.status === 409 && b.body.code === "ACTIVE_RUN_EXISTS" && b.body.error === TEXT.orgOff && !b.text.includes(queuedJob), "9：作业排队时重新分析返回 409 / ACTIVE_RUN_EXISTS / 组织关着那句", b.body);
      ok(be.status === 409 && be.body.code === "ACTIVE_RUN_EXISTS" && be.body.error === TEXT.orgOff && !be.text.includes(queuedJob), "9：作业排队时入队同样 409 / 组织关着那句", be.body);
      ok((await legacyRunsOf(p2)).length === 0, "9：被挡住时不新建");
      await resetProject(fxB.orgId, p2);

      const p3 = await mkProject(fxB.orgId, ownerB.id, "g9c");
      const doneJob = await mkJob(fxB.orgId, ownerB.id, p3, "completed");
      await mkLegacyRun(fxB.orgId, p3, "AGENT_ANALYZING", { analysisVersion: WF_VERSION, idempotencyKey: `tender-workforce:v1:${doneJob}` });
      const ce = await pkgPost(ownerB, p3, "enqueue");
      ok(ce.status === 200 && ce.body.enqueued === true, "9：作业已完成、领域记录停在「分析中」时旧管线入队照常新建", ce.body);
      await deleteLegacyRuns(p3);
      const c = await pkgPost(ownerB, p3, "reanalyze");
      const cr = await legacyRunsOf(p3);
      ok(c.status === 200 && cr.length === 1 && cr[0].status === "PENDING", "9：作业已完成、领域记录停在「分析中」时旧入口照常新建", c.body);
      await resetProject(fxB.orgId, p3);
    }

    /* ══════════ 10. 响应里没有开关名单、岗位、锁的键、别人的请求号 ══════════ */
    console.log("\n[10 不输出开关与身份细节]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g10");
      const secretReq = `req-secret-${randomUUID()}`;
      const started = await agentPost(ownerA, p, { action: "start", requestId: secretReq });
      ok(started.status === 200, "10：名单里的人发起一单（带请求号）", started.body);
      const texts = [(await agentGet(adminA, p)).text, (await agentGet(ownerA, p)).text, (await runsLatest(adminA, p)).text];
      const allow = (process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const leaks = texts.flatMap((t, i) =>
        [...allow, "tender-workforce-start:", "\"role\"", "\"sales\"", "\"admin\"", "positionMode", "permissionKeys"].filter((needle) => t.includes(needle)).map((n) => `${i}:${n}`),
      );
      ok(allow.length > 0 && leaks.length === 0, "10：卡片接口与列表接口的响应里搜不到名单里的任何一项、岗位与派生角色、锁的键前缀", leaks);
      ok(!texts[0].includes(secretReq), "10：别人读卡片接口搜不到发起时带的请求号");
      await resetProject(fxA.orgId, p);
    }

    /* ══════════ 11. 旧管线重新分析照旧替换一键分析产生的待审结果 ══════════ */
    console.log("\n[11 旧管线重新分析替换未批准的结果]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g11");
      const doneJob = await mkJob(fxA.orgId, ownerA.id, p, "completed");
      const wfReview = await mkLegacyRun(fxA.orgId, p, "REVIEW_REQUIRED", { analysisVersion: WF_VERSION, idempotencyKey: `tender-workforce:v1:${doneJob}` });
      const re = await pkgPost(adminA, p, "reanalyze");
      const newRun = typeof re.body.runId === "string" ? await db.tenderAnalysisRun.findUnique({ where: { id: re.body.runId }, select: { status: true } }) : null;
      const old = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: wfReview.id }, select: { status: true } });
      ok(re.status === 200 && newRun?.status === "PENDING" && old.status === "SUPERSEDED", "11：名单外的人点「重新分析当前投标文件包」→ 新建 PENDING，一键分析的待审结果变成 SUPERSEDED", { re: re.body, old });
      await resetProject(fxA.orgId, p);
    }

    /* ══════════ 12. 最新记录已被替代时，账号没开通的人仍有旧入口（修订 A3，复现自审查探针） ══════════ */
    console.log("\n[12 最新记录已被替代时旧入口照常]");
    {
      const p = await mkProject(fxA.orgId, ownerA.id, "g12");
      await mkLegacyRun(fxA.orgId, p, "FAILED", { attemptCount: 1 });
      const started = await agentPost(ownerA, p, { action: "start", requestId: randomUUID() });
      const jobId = typeof started.body.jobId === "string" ? started.body.jobId : "";
      const cancelled = await agentPost(ownerA, p, { action: "cancel", jobId });
      ok(started.status === 200 && cancelled.status === 200, "12：能用卡片发起的人发起（旧管线失败待重试那一单被替代），作业在排队时就被取消", [started.body, cancelled.body]);
      const list = await runsLatest(adminA, p);
      const latestStatus = (list.body.run as { status?: string } | null)?.status;
      ok(latestStatus === "SUPERSEDED" && list.body.agentCardEnabled === true, "12：这时面板读到的最新一条记录是 SUPERSEDED", list.body);
      const adminCard = agentOf(await agentGet(adminA, p));
      const entry = buildPanelEntryView({ listState: "loaded", agentCardEnabled: true, cardReport: adminCard.canStart === true, hasCard: true });
      ok(adminCard.canStart === false && entry.showLegacyEntry === true, "12：账号没开通的人：卡片不能发起，纯函数给出显示旧入口", { canStart: adminCard.canStart, entry });
      const panelSrc = fsMod
        .readFileSync("src/components/tender-analysis/analysis-panel.tsx", "utf8")
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
        .replace(/\s+/g, " ");
      const reanalyzeGuard = /\{([^{}]*)\? \( <button(?:(?!<\/button>)[^])*重新分析当前投标文件包 <\/button> \) : null\}/.exec(panelSrc)?.[1]?.trim();
      ok(reanalyzeGuard === "entry.showLegacyEntry", "12：面板「重新分析当前投标文件包」的显示条件只有纯函数结果（最新记录是 SUPERSEDED 时照常显示）", reanalyzeGuard);
      const re = await pkgPost(adminA, p, "reanalyze");
      const pending = (await legacyRunsOf(p)).filter((r) => r.status === "PENDING");
      ok(re.status === 200 && pending.length === 1, "12：账号没开通的人点它照常新建一条 PENDING", re.body);
      await resetProject(fxA.orgId, p);
    }
  } finally {
    for (const pid of projectIds) {
      await db.tenderAnalysisRun.deleteMany({ where: { projectId: pid } }).catch(() => {});
      await db.notification.deleteMany({ where: { projectId: pid } }).catch(() => {});
      await db.projectDocument.deleteMany({ where: { projectId: pid } }).catch(() => {});
      await db.project.delete({ where: { id: pid } }).catch(() => {});
    }
    await cleanupWorkforceFixture(fxA);
    await cleanupWorkforceFixture(fxB);
    fs.rmSync(blobDir, { recursive: true, force: true });
  }

  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  await db.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
