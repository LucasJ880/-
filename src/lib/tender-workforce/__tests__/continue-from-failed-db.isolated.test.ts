/**
 * FIX-20b 招标一键分析失败后从失败的这一步继续 —— 隔离库 DB + HTTP（没有隔离库时跳过）
 *
 * 运行：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *     npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts
 *
 * openspec change tender-job-continue-from-failed，规格 tender/analysis-continue-from-failed 与两个 MODIFIED 能力的场景。
 * 预置招投标确定性计划 Job（第 5 步或第 3 步失败），先用真处理器跑到「需要人工处理」、分析记录收尾为「AI 分析未完成」，
 * 再直接调路由导出的处理函数（带 createSession 签的会话 cookie）。
 * 全部数据为夹具；不调真模型：综合汇总走测试注入口，第 3 步的模型请求指向本机假模型服务（一律回 400，只连 127.0.0.1）；
 * 不发邮件、零外部情报出站。夹具里当招标文件的 ProjectDocument 一律 source: "upload"。
 * 期望的文案在这里照规格逐字写一遍（不引实现模块）；改动前的代码上 continue 返回 400「未知的 action」，这些用例以失败报出。
 */
import { randomUUID } from "node:crypto";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 FIX-20b 从失败的这一步继续 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "FIX-20b continue from failed DB test" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : "");
  }
}

/** 规格里的文案（逐字） */
const TEXT = {
  notLatest: "这次分析已不是最新的一次，请在最新那次上操作",
  notStoppedOnFailure: "这次分析没有停在失败的步骤上",
  packageChanged: "投标文件包已变化，请重新分析",
  continuedTooOften: "这次分析已经继续过 2 次，请重新分析",
  attemptBudget: "这次分析的执行次数已接近上限，请重新分析",
  blockedByLegacy: "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。",
  startInProgress: "这个项目正有一次分析在启动，过几秒再试。",
  stateChanged: "这次分析的状态刚刚有变化，请按卡片上的最新状态操作。",
  alreadyContinued: "这次分析已经有人继续了，进度见上面。",
  notMember: "无权修改该项目",
  featureDisabled: "投标 AI 分析（数字员工）尚未在当前环境开放",
  workforceDisabled: "你的账号还没开通 AI 数字员工分析，不能在卡片上发起。",
  missingJobId: "缺少 jobId",
  notFound: "分析任务不存在或不属于当前项目",
  tailContinue: "可在项目里点「从失败的这一步继续」，或重新发起分析。",
  tailContinueQuota: "充值后可在项目里点「从失败的这一步继续」，或重新发起分析。",
  tailPlain: "可在项目里重新发起分析。",
  tailContinuedMax: "已继续过 2 次，可在项目里重新发起分析。",
  againMark: "（继续后再次停止）",
};
const LEGACY_VERSION = "tender-auto-analysis-v1";
const BLOCKING = ["queued", "acknowledged", "planning", "planned", "running", "executing", "verifying", "repairing", "awaiting_approval", "needs_human"];
const NO_CREDITS_ERROR = "429 no credits remaining";
const GOOD_SYNTHESIS = JSON.stringify({ summary: "本项目为室内旗帜采购：要求已逐条提取（fixture）。", conclusions: ["强制要求已识别"], recommendations: ["先发澄清问题"], evidenceRefs: ["t3_analyze_package_v2"] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 零外部依赖：不调真模型、不跑外部情报、不推 Muse；第 3 步的模型请求只到本机假模型服务
  delete process.env.OPENAI_API_KEY;
  delete process.env.EXTERNAL_INTEL_ENABLED;
  delete process.env.MUSE_BRIDGE_ENABLED;
  delete process.env.WORKFORCE_JOB_MAX_PARALLEL_TASKS;
  delete process.env.TENDER_DETERMINISTIC_PLAN_ENABLED;
  process.env.JWT_SECRET = process.env.JWT_SECRET || "fix20b-continue-test-secret-0123456789abcdef";
  process.env.TENDER_WORKFORCE_ANALYSIS_ENABLED = "1";
  // 确定性计划 9 个任务（默认上限 8）；执行次数上限默认放宽，边界组临时设成 12
  process.env.AGENT_RUNTIME_V2_MAX_STEPS = "9";
  process.env.AGENT_RUNTIME_V2_MAX_TOOL_CALLS = "40";
  // B4：本机存储放真文件，验证判「文件包没变」时不读存储、不回写指纹
  const blobDir = (await import("node:fs")).mkdtempSync((await import("node:path")).join((await import("node:os")).tmpdir(), "fx20b-blobs-"));
  process.env.PRODUCT_CONTENT_LOCAL_STORE = "1";
  process.env.PRODUCT_CONTENT_LOCAL_STORE_DIR = blobDir;
  const { startFakeModelServer } = await import("@/lib/workforce-runtime/__tests__/fake-model-server");
  const fake = await startFakeModelServer({ fallbackAfterMs: 5_000 });
  process.env.OPENAI_BASE_URL = fake.baseURL;

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const { createWorkforceJob } = await import("@/lib/workforce-runtime/job");
  const { processWorkforceJobSlice, processQueuedWorkforceJobs } = await import("@/lib/workforce-runtime/processor");
  const { buildWorkforceHandoffV1 } = await import("@/lib/workforce-runtime/handoff");
  const { readWorkforceTaskSpec } = await import("@/lib/workforce-runtime/task-contract");
  const { setWorkforceSynthesisModelForTests } = await import("@/lib/workforce-runtime/synthesis");
  const { buildTenderDeterministicPlan } = await import("@/lib/tender-workforce/deterministic-plan");
  const { tenderWorkforceDeterministicTools, TENDER_CANONICAL_V2_MARKER, TENDER_SEMANTIC_ENGINE_V2 } = await import("@/lib/tender-workforce/tools");
  const { buildWorkforceTenderIdempotencyKey, TENDER_WORKFORCE_ANALYSIS_VERSION } = await import("@/lib/tender-workforce/analysis-run-service");
  const { buildTenderAnalysisGoal } = await import("@/lib/tender-workforce/trigger-service");
  const { surfaceTenderJobStopped } = await import("@/lib/tender-workforce/job-failure-surfacing");
  const { setTenderSurfaceHookForTests } = await import("@/lib/tender-workforce/surface-test-hook");
  const { setTenderStartBeforeSupersedeHookForTests } = await import("@/lib/tender-workforce/single-entry");
  const { computePackageFingerprint, getTenderPackageDocuments } = await import("@/lib/tender-auto-analysis/package");
  const { buildAnalyzerInputForRun } = await import("@/lib/tender-auto-analysis/v2-persist");
  const { fingerprintAnalyzerInput } = await import("@/lib/tender-auto-analysis/v2-resumable");
  const { createV2Cursor } = await import("@/lib/tender-auto-analysis/v2-cursor");
  const { buildAllWindows } = await import("@/lib/tender-understanding/manifest");
  const agentRoute = await import("@/app/api/projects/[id]/tender-analysis/agent/route");
  const { putPrivateBlob } = await import("@/lib/files/blob-access");
  const { continueFailedWorkforceStepsInTx, WorkforceContinueConflictError } = await import("@/lib/workforce-runtime/resume");
  const { tenderSurfaceStillCurrent } = await import("@/lib/tender-workforce/job-failure-surfacing");
  const { failWorkforceTenderAnalysisRun } = await import("@/lib/tender-workforce/analysis-run-service");

  console.log("FIX-20b 从失败的这一步继续 — 隔离库");
  const fx = await seedWorkforceFixture("fx20b");
  const ORG = fx.orgId;
  const OWNER = fx.ownerUserId; // 发起人（在用户级开关名单里）
  const LEAD = fx.approverUserId; // 项目负责人、组织管理员（有写权限，不在用户级开关名单里）
  process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = ORG;
  const extraUsers: string[] = [];
  async function mkUser(label: string, inAllowlist: boolean) {
    const u = await db.user.create({ data: { email: `fx20b_${label}_${fx.tag}@test.qingyan.local`, name: `FX20b ${label}`, role: "sales", status: "active" } });
    await db.organizationMember.create({ data: { orgId: ORG, userId: u.id, role: "org_member", status: "active" } });
    if (inAllowlist) process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = `${process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST ?? ""},${u.id}`;
    extraUsers.push(u.id);
    return u.id;
  }
  const CLICKER = await mkUser("clicker", true); // 点继续的人：项目管理员成员、在名单里
  const READER = await mkUser("reader", true); // 只读成员（B6：也在用户级开关名单里，403 只能来自项目写权限）
  const OWNER2 = await mkUser("owner2", true); // 另一位发起人（身份重新校验那一组）

  type U = { id: string; email: string; role: string };
  const userOf = async (id: string): Promise<U> => {
    const u = await db.user.findUniqueOrThrow({ where: { id }, select: { id: true, email: true, role: true } });
    return { id: u.id, email: u.email ?? "", role: u.role };
  };
  const uClicker = await userOf(CLICKER);
  const uReader = await userOf(READER);
  const uLead = await userOf(LEAD);

  const projectIds: string[] = [];
  const jobIds: string[] = [];
  let seq = 0;

  type StepPatch = { status: string; errorCode?: string | null; errorMessage?: string | null; attemptCount?: number; evidenceJson?: unknown };
  type SeedOpts = {
    label: string;
    initiator?: string;
    /** 项目负责人（默认 LEAD） */
    owner?: string;
    /** 额外的项目成员 */
    members?: Array<{ userId: string; role: string }>;
    /** 失败在哪一步：第 5 步（默认，canonical V2 下只做投影、不调模型）或第 3 步（带检查点） */
    failAt?: "t5" | "t3";
    /** 已完成步骤的尝试次数（默认 1） */
    attempts?: Partial<Record<string, number>>;
    /** 失败步骤的额外字段 */
    failedPatch?: Partial<StepPatch>;
    /** 每份文件的页面文本（第 3 步那一组要真页面） */
    docs?: Array<{ title: string; pages: string[]; pageCount?: number | null }>;
    /** 预置 canonical 风险章节（第 5 步继续后能真跑完） */
    risks?: boolean;
  };
  const T5_DOWNSTREAM = ["t8_synthesis", "t9_finalize_analysis"];
  const T3_DOWNSTREAM = ["t4_evidence_compliance", "t5_risk_analysis", "t6_clarification_draft", "t7_build_deliverables", "t8_synthesis", "t9_finalize_analysis"];

  async function mkDoc(projectId: string, title: string, pages: string[], pageCount?: number | null) {
    const url = `/api/files/projects/${projectId}/${randomUUID()}.pdf`;
    const d = await db.projectDocument.create({
      data: { projectId, title, url, blobUrl: url, fileType: "pdf", contentHash: `hash_${randomUUID()}`, parseStatus: "done", pageCount: pageCount === undefined ? Math.max(1, pages.length) : pageCount, source: "upload" },
      select: { id: true, contentHash: true, title: true },
    });
    for (const [i, text] of pages.entries()) {
      await db.projectDocumentPage.create({ data: { documentId: d.id, pageNumber: i + 1, contentText: text, charCount: text.length, parseStatus: "done" } });
    }
    return d;
  }

  /**
   * 本组织的并发作业额度（MAX_CONCURRENT_RUNS，硬上限 10）按预留算，预留在作业结束时惰性释放、最长占 5 分钟。
   * 本测试一口气建十几张作业：每次建作业前把已有预留标为已过期（相当于时间过去了），并发数只按真在排队 / 执行的作业算。
   */
  const expireConcurrencyReservations = () =>
    db.capabilityQuotaReservation.updateMany({ where: { orgId: ORG, metric: "MAX_CONCURRENT_RUNS", status: "RESERVED" }, data: { expiresAt: new Date(Date.now() - 1_000) } });

  /** 预置一个确定性计划 Job 并用真处理器跑到「需要人工处理」（分析记录随之收尾为「AI 分析未完成」） */
  async function seedStoppedJob(o: SeedOpts) {
    seq += 1;
    await expireConcurrencyReservations();
    const projectName = `FIX-20b ${o.label} ${fx.tag}-${seq}`;
    const project = await db.project.create({ data: { name: projectName, orgId: ORG, ownerId: o.owner ?? LEAD, workDomain: "tender", intakeStatus: "dispatched" }, select: { id: true } });
    projectIds.push(project.id);
    await db.projectMember.createMany({ data: [{ projectId: project.id, userId: CLICKER, role: "project_admin" }, { projectId: project.id, userId: READER, role: "operator" }, ...(o.members ?? []).map((m) => ({ projectId: project.id, ...m }))] });
    const docs = [];
    for (const d of o.docs ?? [{ title: "RFP main.pdf", pages: [] }]) docs.push(await mkDoc(project.id, d.title, d.pages, d.pageCount));
    const fingerprint = computePackageFingerprint(await getTenderPackageDocuments(project.id, { failOnMissingHash: true }));
    const created = await createWorkforceJob({
      orgId: ORG, userId: o.initiator ?? OWNER, role: "sales", goal: buildTenderAnalysisGoal(projectName), channel: "workforce", projectId: project.id, source: "tender_ui",
      plan: buildTenderDeterministicPlan({ projectId: project.id, projectName }),
      planTools: tenderWorkforceDeterministicTools(),
      workDomain: "tender",
      extraMetadata: { trigger: "user", analysisMode: "full", analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION },
    } as Parameters<typeof createWorkforceJob>[0]);
    if (!created.ok) throw new Error(`createWorkforceJob failed: ${JSON.stringify(created)}`);
    const jobId = created.jobId;
    jobIds.push(jobId);
    const analysis = await db.tenderAnalysisRun.create({
      data: {
        orgId: ORG, projectId: project.id, status: "AGENT_ANALYZING", idempotencyKey: buildWorkforceTenderIdempotencyKey(jobId), sourceHashFingerprint: fingerprint,
        createdById: o.initiator ?? OWNER, analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION,
        summaryJson: { submissionChecklist: [{ item: "Bid bond 10%", requirementCode: "M1" }], analystSynthesis: { headline: "canonical V2 结论（fixture）" } },
        summaryText: "canonical V2 摘要（fixture）",
        documents: { create: docs.map((d) => ({ documentId: d.id, contentHash: d.contentHash ?? "h", role: "PRIMARY" })) },
      },
      select: { id: true },
    });
    if (o.risks) {
      await db.tenderAnalysisSection.create({
        data: { runId: analysis.id, sectionKey: "RISKS", contentZh: "风险（fixture）", structuredJson: { risks: [{ severity: "HIGH", riskType: "DEADLINE", description: "交货期紧（fixture）" }], conflicts: [] }, confidence: "MEDIUM" },
      });
    }
    const manifest = {
      analysisRunId: analysis.id, projectId: project.id, fingerprint, mode: "full",
      documents: docs.map((d) => ({ documentId: d.id, filename: d.title, role: "PRIMARY", contentHash: d.contentHash, pageCount: 1 })),
      addendumCount: 0,
    };
    const failAt = o.failAt === "t3" ? "t3_analyze_package_v2" : "t5_risk_analysis";
    const pending = o.failAt === "t3" ? T3_DOWNSTREAM : T5_DOWNSTREAM;
    const steps = await db.agentRunStep.findMany({ where: { runId: jobId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const at = new Date(Date.now() - 60_000);
    for (const s of steps) {
      if (pending.includes(s.stepKey)) continue;
      if (s.stepKey === failAt) {
        await db.agentRunStep.update({
          where: { id: s.id },
          data: {
            status: "failed", attemptCount: 2, errorCode: "model_quota_exhausted", errorMessage: `TOOL_FAILED: ${NO_CREDITS_ERROR}`, startedAt: at, completedAt: at,
            ...(o.failedPatch?.evidenceJson !== undefined ? { evidenceJson: o.failedPatch.evidenceJson as object } : {}),
            ...(o.failedPatch?.errorCode !== undefined ? { errorCode: o.failedPatch.errorCode } : {}),
          },
        });
        continue;
      }
      const business: Record<string, unknown> = { ...manifest, summary: `${s.title}（fixture）已完成` };
      if (s.stepKey === "t3_analyze_package_v2") Object.assign(business, { [TENDER_CANONICAL_V2_MARKER]: true, semanticEngine: TENDER_SEMANTIC_ENGINE_V2, canonicalPersisted: true });
      const spec = readWorkforceTaskSpec(s.inputJson);
      if (spec.kind !== "valid") throw new Error(`fixture step ${s.stepKey} spec ${spec.kind}`);
      const h = buildWorkforceHandoffV1({ runId: jobId, stepKey: s.stepKey, workerKey: spec.spec.worker.workerKey, taskKind: spec.spec.taskKind, stepStatus: "completed", taskObjective: spec.spec.objective, businessOutput: business, completedAt: at });
      if (!h.ok) throw new Error(`fixture handoff ${s.stepKey}: ${h.error}`);
      await db.agentRunStep.update({
        where: { id: s.id },
        data: { status: "completed", attemptCount: o.attempts?.[s.stepKey] ?? 1, outputJson: { ...business, workforceHandoff: h.payload } as object, startedAt: at, completedAt: at },
      });
    }
    const status = await driveToTerminal(jobId);
    return { jobId, projectId: project.id, analysisRunId: analysis.id, fingerprint, docIds: docs.map((d) => d.id), stoppedAs: status };
  }

  const budget = () => ({ deadlineAt: Date.now() + 240_000, tickBudgetMs: 240_000 });
  async function slice(jobId: string, maxRounds: number) {
    await db.agentRun.updateMany({ where: { id: jobId, status: "queued" }, data: { nextAttemptAt: null } });
    return processWorkforceJobSlice(jobId, { maxRounds, executionBudget: budget() });
  }
  const jobOf = (jobId: string) => db.agentRun.findUniqueOrThrow({ where: { id: jobId }, select: { status: true, errorCode: true, errorMessage: true, attempts: true, nextAttemptAt: true, leaseExpiresAt: true, completedAt: true } });
  async function driveToTerminal(jobId: string, maxSlices = 12) {
    for (let i = 0; i < maxSlices; i++) {
      await slice(jobId, 6);
      const j = await jobOf(jobId);
      if (["completed", "failed", "cancelled", "needs_human", "partially_executed"].includes(j.status)) return j.status;
    }
    return (await jobOf(jobId)).status;
  }
  const stepsOf = (jobId: string) =>
    db.agentRunStep.findMany({ where: { runId: jobId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { stepKey: true, status: true, attemptCount: true, errorCode: true, errorMessage: true, outputJson: true, evidenceJson: true, completedAt: true } });
  const recordOf = (id: string) => db.tenderAnalysisRun.findUniqueOrThrow({ where: { id }, select: { id: true, status: true, errorCode: true, errorMessageSanitized: true, failedAt: true, workerCursor: true } });
  const continuedAudits = (jobId: string) => db.auditLog.findMany({ where: { action: "tender.workforce.continued", targetType: "workforce_job", targetId: jobId }, orderBy: { createdAt: "asc" } });
  const surfacedAudits = (jobId: string) => db.auditLog.count({ where: { action: "tender.workforce.failed_surfaced", targetType: "workforce_job", targetId: jobId } });
  const failureNotes = (runId: string) => db.notification.findMany({ where: { orgId: ORG, type: "runtime_failed", entityType: "tender_analysis_run", entityId: runId }, orderBy: { createdAt: "asc" }, select: { userId: true, summary: true, sourceKey: true } });
  async function snapshot(jobId: string, analysisRunId: string) {
    const j = await jobOf(jobId);
    const s = await stepsOf(jobId);
    const r = await recordOf(analysisRunId);
    return JSON.stringify({
      job: [j.status, j.errorCode, j.attempts],
      steps: s.map((x) => [x.stepKey, x.status, x.attemptCount, x.errorCode]),
      record: [r.status, r.errorCode],
      audits: (await continuedAudits(jobId)).length,
    });
  }

  // ── HTTP ──
  const cookieFor = async (u: U) => `qy_session=${await createSession({ sub: u.id, email: u.email, role: u.role })}`;
  type Res = { status: number; body: Record<string, unknown>; text: string; ms: number };
  type H = (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
  async function call(handler: H, u: U, method: string, pid: string, body?: unknown): Promise<Res> {
    const headers: Record<string, string> = { cookie: await cookieFor(u) };
    if (body !== undefined) headers["content-type"] = "application/json";
    const t0 = Date.now();
    const res = await handler(new NextRequest(`http://localhost/api/projects/${pid}/tender-analysis/agent`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve({ id: pid }) });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* 非 JSON */
    }
    return { status: res.status, body: parsed, text, ms: Date.now() - t0 };
  }
  const agentGet = async (u: U, pid: string) => ((await call(agentRoute.GET as unknown as H, u, "GET", pid)).body.agent ?? {}) as Record<string, unknown>;
  const agentPost = (u: U, pid: string, body: Record<string, unknown>) => call(agentRoute.POST as unknown as H, u, "POST", pid, body);
  const cont = (u: U, pid: string, jobId: string) => agentPost(u, pid, { action: "continue", jobId });
  const postBodies: string[] = [];
  const track = (r: Res) => {
    postBodies.push(r.text);
    return r;
  };

  function holdLock(projectId: string, ms: number): { acquired: Promise<void>; done: Promise<void> } {
    let markAcquired!: () => void;
    const acquired = new Promise<void>((r) => (markAcquired = r));
    const done = db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tender-workforce-start:${ORG}:${projectId}`}))`;
        markAcquired();
        await sleep(ms);
      },
      { maxWait: 5_000, timeout: ms + 15_000 },
    );
    return { acquired, done };
  }
  async function mkLegacyRun(projectId: string, status: string, attemptCount = 0) {
    return db.tenderAnalysisRun.create({
      data: { orgId: ORG, projectId, status, runKind: "FULL", analysisVersion: LEGACY_VERSION, idempotencyKey: `fx20b_${randomUUID()}`, sourceHashFingerprint: `fp_${randomUUID()}`, createdById: OWNER, attemptCount, nextAttemptAt: status === "FAILED" ? new Date() : null },
      select: { id: true },
    });
  }
  const blockingJobs = async (projectId: string) =>
    (await db.agentRun.findMany({ where: { orgId: ORG, runType: "workforce_job", AND: [{ metadata: { path: ["projectId"], equals: projectId } }, { metadata: { path: ["workDomain"], equals: "tender" } }] }, select: { id: true, status: true } })).filter((j) => BLOCKING.includes(j.status));

  try {
    setWorkforceSynthesisModelForTests(async () => GOOD_SYNTHESIS);

    /* ══════════ 1. 第 5 步余额不足停下：卡片、通知、拒绝的请求、继续、跑完 ══════════ */
    console.log("\n[1 第 5 步停下 → 继续 → 跑完]");
    const a = await seedStoppedJob({ label: "g1", risks: true, failedPatch: { evidenceJson: { continuation: { reason: "INVOCATION_DEADLINE", phase: "deadline_cut", ticks: null, deadlineCuts: 3 } } } });
    const aRec0 = await recordOf(a.analysisRunId);
    ok(a.stoppedAs === "needs_human" && (await jobOf(a.jobId)).errorCode === "blocked_graph" && aRec0.status === "AGENT_FAILED", "预置：Job 为需要人工处理（blocked_graph），分析记录为「AI 分析未完成」", { stoppedAs: a.stoppedAs, record: aRec0.status });
    const aNotes0 = await failureNotes(a.analysisRunId);
    const aOwnerNote = aNotes0.find((n) => n.userId === OWNER);
    const aLeadNote = aNotes0.find((n) => n.userId === LEAD);
    ok(aNotes0.length === 2 && (aOwnerNote?.summary ?? "").endsWith(`。${TEXT.tailContinueQuota}`), "可继续时的通知：能在卡片上继续的发起人，摘要以「充值后可在项目里点「从失败的这一步继续」，或重新发起分析。」结尾（余额不足，A11）", aOwnerNote?.summary);
    ok((aLeadNote?.summary ?? "").endsWith(`。${TEXT.tailPlain}`) && !(aLeadNote?.summary ?? "").includes("从失败的这一步继续"), "可继续时的通知：账号没开通数字员工的项目负责人用普通末句（A10）", aLeadNote?.summary);
    ok(aNotes0.every((n) => !(n.summary ?? "").includes(TEXT.againMark)), "第 0 轮的正文不写「继续后再次停止」");
    ok(aNotes0.every((n) => n.sourceKey === `tender-run-failed:${a.analysisRunId}:${n.userId}`), "从未继续过的 Job：失败通知的去重键与改动前相同", aNotes0.map((n) => n.sourceKey));

    const cardA = await agentGet(uClicker, a.projectId);
    ok(cardA.continuable === true && cardA.canStart === true, "卡片接口：能用卡片发起的人 continuable 为 true", { continuable: cardA.continuable, canStart: cardA.canStart });
    const cardALead = await agentGet(uLead, a.projectId);
    ok(cardALead.continuable === false && cardALead.canStart === false, "卡片接口：过不了用户级开关的人 continuable 为 false", { continuable: cardALead.continuable });
    const readerCard = await agentGet(uReader, a.projectId);
    ok(readerCard.canStart === true && readerCard.continuable === true, "卡片接口：只读成员在用户级开关名单里时，continuable 与 canStart 同口径（都不看项目写权限，FIX-18 后续 3 已登记），点了才 403", { canStart: readerCard.canStart, continuable: readerCard.continuable });
    const getText = JSON.stringify(cardA) + JSON.stringify(cardALead);
    ok(!getText.includes(a.fingerprint) && !getText.includes("tender-workforce-start:"), "卡片接口里搜不到文件指纹与发起用的锁的键");

    // 被拒绝的请求不改任何数据
    const before = await snapshot(a.jobId, a.analysisRunId);
    const rReader = track(await cont(uReader, a.projectId, a.jobId));
    ok(rReader.status === 403 && rReader.body.error === "无权修改该项目" && rReader.body.code === undefined, "只读成员（也在用户级开关名单里）请求继续：403「无权修改该项目」，来自项目写权限、不是 WORKFORCE_DISABLED（B6）", rReader.body);
    const rLead = track(await cont(uLead, a.projectId, a.jobId));
    ok(rLead.status === 403 && rLead.body.code === "WORKFORCE_DISABLED" && rLead.body.error === TEXT.workforceDisabled, "有写权限但过不了用户级开关：403 WORKFORCE_DISABLED 与「开始 AI 分析」同一句", rLead.body);
    process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = "org_not_this_one";
    const rOff = track(await cont(uClicker, a.projectId, a.jobId));
    process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = ORG;
    ok(rOff.status === 403 && rOff.body.code === "FEATURE_DISABLED" && rOff.body.error === TEXT.featureDisabled, "组织没开一键分析：403 FEATURE_DISABLED", rOff.body);
    const rNoJob = track(await agentPost(uClicker, a.projectId, { action: "continue" }));
    ok(rNoJob.status === 400 && rNoJob.body.error === TEXT.missingJobId, "缺 jobId：400「缺少 jobId」", rNoJob.body);
    // A9：畸形 jobId（数字、对象、数组）与非对象请求体回 400，不抛 500；cancel 同样
    for (const bad of [123, { id: a.jobId }, [a.jobId]] as unknown[]) {
      for (const action of ["continue", "cancel"]) {
        const r = track(await agentPost(uClicker, a.projectId, { action, jobId: bad } as Record<string, unknown>));
        ok(r.status === 400 && r.body.error === "jobId 无效", `畸形 jobId（${JSON.stringify(bad)}，${action}）：400「jobId 无效」`, r.body);
      }
    }
    const rNull = await call(agentRoute.POST as unknown as H, uClicker, "POST", a.projectId, null);
    ok(rNull.status === 400 && rNull.body.error === "无效的请求体", "请求体是 null：400「无效的请求体」", rNull.body);
    ok((await snapshot(a.jobId, a.analysisRunId)) === before, "被拒绝的请求：Job、步骤、分析记录、审计都不变");

    // 成功继续（点击的人 B = CLICKER，发起人 A = OWNER）
    // B3：失败步骤上留着半截产出，继续后要清掉
    await db.agentRunStep.updateMany({ where: { runId: a.jobId, stepKey: "t5_risk_analysis" }, data: { outputJson: { partial: "fixture" } } });
    const aStepsBefore = await stepsOf(a.jobId);
    const modelCallsBefore = fake.requests.length;
    const rA = track(await cont(uClicker, a.projectId, a.jobId));
    ok(fake.requests.length === modelCallsBefore, "继续动作本身不调模型（假模型服务收到的请求数不变，B8）", { before: modelCallsBefore, after: fake.requests.length });
    ok(rA.status === 200 && rA.body.continued === true && rA.body.jobId === a.jobId, "继续成功：200 { continued: true, jobId }", rA.body);
    const aJob1 = await jobOf(a.jobId);
    ok(aJob1.status === "queued" && aJob1.attempts === 0 && aJob1.errorCode === null && aJob1.errorMessage === null && aJob1.leaseExpiresAt === null && aJob1.completedAt === null && aJob1.nextAttemptAt !== null && aJob1.nextAttemptAt.getTime() <= Date.now(), "Job 改为排队、尝试 0、立即可认领，错误码与原文清掉", aJob1);
    const aSteps1 = await stepsOf(a.jobId);
    const t5a = aSteps1.find((s) => s.stepKey === "t5_risk_analysis")!;
    ok(t5a.status === "pending" && t5a.attemptCount === 0 && t5a.errorCode === null && t5a.errorMessage === null && t5a.completedAt === null && t5a.outputJson === null, "失败的第 5 步改回待开始、尝试清零，错误码 / 原文 / 完成时间 / 产出（预置的半截产出，B3）清掉", t5a);
    ok(t5a.evidenceJson === null, "截断次数被清掉：第 5 步的执行记录里不再有截断次数（evidenceJson.continuation.deadlineCuts）", t5a.evidenceJson);
    const untouched = (xs: typeof aSteps1) => xs.filter((s) => !["t5_risk_analysis", "t8_synthesis", "t9_finalize_analysis"].includes(s.stepKey)).map((s) => [s.stepKey, s.status, s.attemptCount, JSON.stringify(s.outputJson)]);
    ok(JSON.stringify(untouched(aSteps1)) === JSON.stringify(untouched(aStepsBefore)), "已完成步骤的状态、尝试次数与产出都没动");
    const aRec1 = await recordOf(a.analysisRunId);
    ok(aRec1.id === a.analysisRunId && aRec1.status === "AGENT_ANALYZING" && aRec1.errorCode === null && aRec1.errorMessageSanitized === null && aRec1.failedAt === null, "同一条分析记录改回「AI 数字员工分析中」，错误码 / 原因 / 失败时间清掉", aRec1);
    const aAudits = await continuedAudits(a.jobId);
    const rawAfter = aAudits[0]?.afterData;
    // 审计的 afterData 落库时是 JSON 字符串（writeAuditLog）
    const aAuditAfter = (typeof rawAfter === "string" ? JSON.parse(rawAfter) : rawAfter ?? {}) as Record<string, unknown>;
    ok(aAudits.length === 1 && aAudits[0].userId === CLICKER && JSON.stringify(aAuditAfter.stepKeys) === JSON.stringify(["t5_risk_analysis"]) && aAuditAfter.continueRound === 1, "审计 tender.workforce.continued 一条：操作人为点击的人，记重置的步骤键与第几次", { userId: aAudits[0]?.userId, aAuditAfter });
    const resumed = await db.agentRunEvent.findMany({ where: { runId: a.jobId, eventType: "job.resumed" } });
    const rp = (resumed[0]?.payload ?? {}) as Record<string, unknown>;
    ok(resumed.length === 1 && resumed[0].visibleToUser === true && rp.trigger === "continue_from_failed_step" && JSON.stringify(rp.stepKeys) === JSON.stringify(["t5_risk_analysis"]) && rp.principalUserId === OWNER && rp.humanActorUserId === CLICKER, "恢复事件（用户可见）：触发来源为从失败的这一步继续，执行主体为发起人 A、点击的人为 B", { visible: resumed[0]?.visibleToUser, rp });
    const cardA2 = await agentGet(uClicker, a.projectId);
    ok((cardA2.job as { status?: string } | null)?.status === "WORKING" && cardA2.continuable === false, "继续后卡片接口：作业回到「AI 分析中」，continuable 为 false", { job: (cardA2.job as { status?: string } | null)?.status, continuable: cardA2.continuable });
    const rA2 = track(await cont(uClicker, a.projectId, a.jobId));
    ok(rA2.status === 409 && rA2.body.error === TEXT.alreadyContinued && rA2.body.code === undefined && (await continuedAudits(a.jobId)).length === 1, "已被继续、在排队的 Job 再点继续：409「这次分析已经有人继续了，进度见上面。」，不多写审计（A4）", rA2.body);
    // B8：收尾之后、发通知之前已有人继续——记录回到「分析中」，失败通知不发
    const { notifyTenderRunFailed } = await import("@/lib/tender-auto-analysis/alerts");
    const notesBeforeLate = (await failureNotes(a.analysisRunId)).length;
    await notifyTenderRunFailed(a.analysisRunId, { round: 1, continuable: true });
    ok((await failureNotes(a.analysisRunId)).length === notesBeforeLate, "收尾之后、发通知之前已有人继续（记录回到分析中）：不再发这条失败通知（B8）");

    // 由定时任务接手：既有的队列处理认领它（处理时按发起人重新解析执行主体）
    const q = await processQueuedWorkforceJobs(5, { executionBudget: budget() });
    ok(q.runIds.includes(a.jobId), "由定时任务接手：下一次数字员工队列处理认领了它", q.runIds);
    const finalA = await driveToTerminal(a.jobId);
    const aSteps2 = await stepsOf(a.jobId);
    ok(finalA === "completed" && ["t5_risk_analysis", "t8_synthesis", "t9_finalize_analysis"].every((k) => aSteps2.find((s) => s.stepKey === k)?.status === "completed"), "第 5、8、9 步完成，Job 为「已完成」", { finalA, steps: aSteps2.map((s) => [s.stepKey, s.status]) });
    ok(JSON.stringify(untouched(aSteps2)) === JSON.stringify(untouched(aStepsBefore)), "已完成的步骤不再执行：第 1–4、6、7 步的执行次数与产出与继续前相同");
    const aRec2 = await recordOf(a.analysisRunId);
    ok(aRec2.id === a.analysisRunId && aRec2.status === "REVIEW_REQUIRED", "同一条分析记录进入「待审阅」（id 不变）", aRec2.status);
    ok((await db.tenderAnalysisRun.count({ where: { projectId: a.projectId } })) === 1 && (await db.agentRun.count({ where: { orgId: ORG, runType: "workforce_job", metadata: { path: ["projectId"], equals: a.projectId } } })) === 1, "继续不新建 Job 或分析记录");

    /* ══════════ 2. 两轮收尾、通知与第三次被拒 ══════════ */
    console.log("\n[2 继续之后再次停下：按轮收尾，第三次被拒]");
    const b = await seedStoppedJob({ label: "g2" }); // 没有风险章节：第 5 步继续后仍失败（CANONICAL_MISSING → tool_failed）
    ok(b.stoppedAs === "needs_human", "预置：第 5 步停下", b.stoppedAs);
    ok((await cont(uClicker, b.projectId, b.jobId)).status === 200, "第一次继续成功");
    ok((await driveToTerminal(b.jobId)) === "needs_human", "继续后第 5 步再失败两次，Job 又停在需要人工处理");
    const bSteps = await stepsOf(b.jobId);
    ok(bSteps.find((s) => s.stepKey === "t5_risk_analysis")?.errorCode === "tool_failed", "第二轮停下：第 5 步的错误码为 tool_failed", bSteps.find((s) => s.stepKey === "t5_risk_analysis"));
    ok((await surfacedAudits(b.jobId)) === 2, "继续之后再次停下：审计 tender.workforce.failed_surfaced 共两条", await surfacedAudits(b.jobId));
    const bNotes1 = await failureNotes(b.analysisRunId);
    const ownerNotes1 = bNotes1.filter((n) => n.userId === OWNER);
    ok(ownerNotes1.length === 2 && bNotes1.length === 4, "发起人共收到两条失败通知（两位收件人共四条）", bNotes1.map((n) => n.sourceKey));
    ok(bNotes1.filter((n) => (n.sourceKey ?? "").includes(`:${b.analysisRunId}:r1:`)).length === 2, "第 1 轮的去重键带 r1", bNotes1.map((n) => n.sourceKey));
    const r1Notes = bNotes1.filter((n) => (n.sourceKey ?? "").includes(":r1:"));
    const r1Owner = r1Notes.find((n) => n.userId === OWNER);
    const r1Lead = r1Notes.find((n) => n.userId === LEAD);
    ok(bNotes1.length === 4 && (r1Owner?.summary ?? "").endsWith(`。${TEXT.tailContinue}`) && (r1Lead?.summary ?? "").endsWith(`。${TEXT.tailPlain}`), "继续过 1 次又停下、仍可继续：发起人的末句提示「从失败的这一步继续」，没开通的项目负责人用普通末句", r1Notes.map((n) => [n.userId === OWNER ? "owner" : "lead", n.summary]));
    ok(r1Notes.length === 2 && r1Notes.every((n) => (n.summary ?? "").includes(`的 AI 分析已停止${TEXT.againMark}：`)), "第 1 轮起正文写明「（继续后再次停止）」（A11）", r1Notes.map((n) => n.summary));
    const replay = await surfaceTenderJobStopped(b.jobId);
    ok(!replay.surfaced && (await surfacedAudits(b.jobId)) === 2 && (await failureNotes(b.analysisRunId)).length === 4, "同一轮重放收尾：审计仍两条、通知不多发", replay);
    ok((await cont(uClicker, b.projectId, b.jobId)).status === 200, "第二次继续成功");
    ok((await driveToTerminal(b.jobId)) === "needs_human", "又停下");
    const bNotes2 = await failureNotes(b.analysisRunId);
    ok((await surfacedAudits(b.jobId)) === 3 && bNotes2.length === 6 && bNotes2.filter((n) => (n.sourceKey ?? "").includes(":r2:")).length === 2, "第 2 轮：审计三条、通知六条，去重键带 r2", bNotes2.map((n) => n.sourceKey));
    const r2Notes = bNotes2.filter((n) => (n.sourceKey ?? "").includes(":r2:"));
    ok(r2Notes.length === 2 && r2Notes.every((n) => (n.summary ?? "").endsWith(`。${TEXT.tailContinuedMax}`) && !(n.summary ?? "").includes("从失败的这一步继续") && (n.summary ?? "").includes(TEXT.againMark)), "继续满两次之后的通知：写明「已继续过 2 次，可在项目里重新发起分析。」（A11）", r2Notes.map((n) => n.summary));
    const bBefore3 = await snapshot(b.jobId, b.analysisRunId);
    const r3 = track(await cont(uClicker, b.projectId, b.jobId));
    ok(r3.status === 409 && r3.body.error === TEXT.continuedTooOften, "第三次继续：409「这次分析已经继续过 2 次，请重新分析」", r3.body);
    ok((await snapshot(b.jobId, b.analysisRunId)) === bBefore3 && (await continuedAudits(b.jobId)).length === 2, "第三次被拒不改任何数据，审计仍两条");
    ok((await agentGet(uClicker, b.projectId)).continuable === false, "继续满两次后卡片接口 continuable 为 false");

    /* ══════════ 3. 两次继续并发 ══════════ */
    console.log("\n[3 两次继续并发]");
    const c = await seedStoppedJob({ label: "g3" });
    let hookCalls = 0;
    setTenderStartBeforeSupersedeHookForTests(async () => {
      hookCalls += 1;
      // 第一个请求在锁内多停一会儿：第二个请求在这段时间里做完锁外判定、在锁上等着
      if (hookCalls === 1) await sleep(1_500);
    });
    let pair: Res[];
    try {
      const first = cont(uClicker, c.projectId, c.jobId);
      await sleep(300);
      const second = cont(uClicker, c.projectId, c.jobId);
      pair = await Promise.all([first, second]);
    } finally {
      setTenderStartBeforeSupersedeHookForTests(null);
    }
    pair.forEach(track);
    const oks = pair.filter((r) => r.status === 200);
    const conflicts = pair.filter((r) => r.status === 409);
    ok(oks.length === 1 && conflicts.length === 1 && conflicts[0].body.error === TEXT.stateChanged, "两个请求同时继续（都在对方生效前判定过）：只有一个成功，另一个 409「这次分析的状态刚刚有变化…」", pair.map((r) => r.body));
    ok(hookCalls === 2, "第二个请求确实进了锁、做到了条件更新那一步（不是在锁外就被挡掉）", { hookCalls });
    const cSteps = await stepsOf(c.jobId);
    ok((await continuedAudits(c.jobId)).length === 1 && (await jobOf(c.jobId)).status === "queued" && cSteps.find((s) => s.stepKey === "t5_risk_analysis")?.status === "pending", "库里没有多余改动：审计只有一条，Job 排队，第 5 步待开始");
    ok((await db.agentRunEvent.count({ where: { runId: c.jobId, eventType: "job.resumed" } })) === 1, "恢复事件只有一条");

    /* ══════════ 4. 继续与重新分析同时发起 ══════════ */
    console.log("\n[4 继续与重新分析同时发起]");
    for (const order of ["continue_first", "restart_first"] as const) {
      const d = await seedStoppedJob({ label: `g4-${order}` });
      const fire = (k: "c" | "r") => (k === "c" ? cont(uClicker, d.projectId, d.jobId) : agentPost(uClicker, d.projectId, { action: "restart", requestId: randomUUID() }));
      const [x, y] = order === "continue_first" ? ["c", "r"] as const : ["r", "c"] as const;
      await expireConcurrencyReservations();
      const px = fire(x);
      await sleep(30);
      const res = await Promise.all([px, fire(y)]);
      const blocking = await blockingJobs(d.projectId);
      ok(blocking.length === 1, `4（${order}）：结束后项目里只有一单一键分析在排队或进行`, { blocking, res: res.map((r) => [r.status, r.body.error ?? r.body.jobId]) });
      ok(res.some((r) => r.status === 200) && blocking.every((j) => j.status !== "needs_human"), `4（${order}）：至少一个请求成功，剩下在跑的那一单不是停着的旧单（B7）`, { blocking, res: res.map((r) => r.status) });
      for (const j of (await db.agentRun.findMany({ where: { orgId: ORG, runType: "workforce_job", metadata: { path: ["projectId"], equals: d.projectId } }, select: { id: true } }))) if (!jobIds.includes(j.id)) jobIds.push(j.id);
    }

    /* ══════════ 5. 旧管线 ══════════ */
    console.log("\n[5 旧管线在跑 / 失败待重试]");
    {
      const e = await seedStoppedJob({ label: "g5a" });
      const legacy = await mkLegacyRun(e.projectId, "PENDING");
      const before5 = await snapshot(e.jobId, e.analysisRunId);
      const r = track(await cont(uClicker, e.projectId, e.jobId));
      ok(r.status === 409 && r.body.error === TEXT.blockedByLegacy && r.body.code === "ACTIVE_JOB_EXISTS", "旧管线有一单在跑：409、旧管线在跑那句、码 ACTIVE_JOB_EXISTS", r.body);
      ok((await snapshot(e.jobId, e.analysisRunId)) === before5 && (await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: legacy.id } })).status === "PENDING", "Job、步骤、分析记录都不变，旧管线那一单照旧");
    }
    {
      const e = await seedStoppedJob({ label: "g5b" });
      const f2 = await mkLegacyRun(e.projectId, "FAILED", 2);
      const f5 = await mkLegacyRun(e.projectId, "FAILED", 5);
      const r = await cont(uClicker, e.projectId, e.jobId);
      ok(r.status === 200, "旧管线有失败待重试的记录：继续成功", r.body);
      const s2 = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: f2.id }, select: { status: true } });
      const s5 = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: f5.id }, select: { status: true } });
      ok(s2.status === "SUPERSEDED", "失败、已尝试 2 次的那条变成已被替代", s2);
      ok(s5.status === "FAILED", "已尝试 5 次的失败记录不动", s5);
    }
    {
      const e = await seedStoppedJob({ label: "g5c" });
      const fr = await mkLegacyRun(e.projectId, "FAILED", 2);
      const fr2 = await mkLegacyRun(e.projectId, "FAILED", 1);
      let claimedCount = -1;
      setTenderStartBeforeSupersedeHookForTests(async () => {
        const now = new Date();
        const claimed = await db.tenderAnalysisRun.updateMany({
          where: { id: fr.id, status: "FAILED", attemptCount: 2, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }, { status: { in: ["PENDING", "FAILED"] } }] },
          data: { status: "EXTRACTING", attemptCount: { increment: 1 }, leaseOwner: "tender-worker:fx20b-test", leaseExpiresAt: new Date(now.getTime() + 300_000), nextAttemptAt: null, workerStep: "CLAIMED" },
        });
        claimedCount = claimed.count;
      });
      let r: Res;
      try {
        r = track(await cont(uClicker, e.projectId, e.jobId));
      } finally {
        setTenderStartBeforeSupersedeHookForTests(null);
      }
      ok(claimedCount === 1, "交错：注入口里模拟的定时任务认领已提交", { claimedCount });
      ok(r.status === 409 && r.body.error === TEXT.blockedByLegacy && r.body.code === "ACTIVE_JOB_EXISTS", "标记前一刻被定时任务认领：409 与旧管线在跑那句", r.body);
      const ej = await jobOf(e.jobId);
      const er = await recordOf(e.analysisRunId);
      ok(ej.status === "needs_human" && er.status === "AGENT_FAILED" && (await continuedAudits(e.jobId)).length === 0, "Job 仍为需要人工处理、分析记录仍为「AI 分析未完成」、没有审计", { job: ej.status, record: er.status });
      const lr = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: fr.id }, select: { status: true, attemptCount: true } });
      ok(lr.status === "EXTRACTING" && lr.attemptCount === 3, "那条记录照旧由定时任务跑（EXTRACTING，没被标成已被替代）", lr);
      const lr2 = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: fr2.id }, select: { status: true } });
      ok(lr2.status === "FAILED", "被拒后整个事务回滚：另一条失败待重试的记录仍为 FAILED（已标的已被替代被撤销，B2）", lr2);
    }

    /* ══════════ 6. 等锁超时 ══════════ */
    console.log("\n[6 等锁超时]");
    {
      const g = await seedStoppedJob({ label: "g6" });
      const before6 = await snapshot(g.jobId, g.analysisRunId);
      const held = holdLock(g.projectId, 12_000);
      await held.acquired;
      const r = track(await cont(uClicker, g.projectId, g.jobId));
      await held.done;
      ok(r.status === 409 && r.body.error === TEXT.startInProgress && r.body.code === "ACTIVE_JOB_EXISTS" && r.ms >= 9_000 && r.ms < 12_000, "另一个事务拿住锁 12 秒：约 10 秒时 409「这个项目正有一次分析在启动，过几秒再试。」", { status: r.status, body: r.body, ms: r.ms });
      ok((await snapshot(g.jobId, g.analysisRunId)) === before6, "等锁超时：Job、步骤、分析记录都不变");
    }

    /* ══════════ 7. 不是最新的一次 / 文件包已变 / 别的项目的 Job ══════════ */
    console.log("\n[7 不是最新 / 文件包已变 / 404]");
    {
      const h = await seedStoppedJob({ label: "g7a" });
      await expireConcurrencyReservations();
      const newer = await createWorkforceJob({ orgId: ORG, userId: OWNER, role: "sales", goal: "分析这份招标文件", channel: "workforce", projectId: h.projectId, workDomain: "tender" } as Parameters<typeof createWorkforceJob>[0]);
      if (newer.ok) {
        jobIds.push(newer.jobId);
        await db.agentRun.update({ where: { id: newer.jobId }, data: { status: "cancelled" } });
      }
      const r = track(await cont(uClicker, h.projectId, h.jobId));
      ok(r.status === 409 && r.body.error === TEXT.notLatest, "同一项目之后又发起过一次：409「这次分析已不是最新的一次」", r.body);
      ok((await agentGet(uClicker, h.projectId)).continuable === false, "卡片接口：最新那次不可继续时 continuable 为 false");

      const i = await seedStoppedJob({ label: "g7b" });
      await mkDoc(i.projectId, "Addendum 1.pdf", []);
      const before7 = await snapshot(i.jobId, i.analysisRunId);
      const r2 = track(await cont(uClicker, i.projectId, i.jobId));
      ok(r2.status === 409 && r2.body.error === TEXT.packageChanged, "停下之后新上传了一份补遗：409「投标文件包已变化，请重新分析」", r2.body);
      ok(Object.keys(r2.body).join(",") === "error" && !r2.text.includes(i.fingerprint) && !/[a-z]+_[a-z_]+/.test(String(r2.body.error)), "409 的原因：响应只有中文原因，搜不到指纹值与任何错误码", r2.body);
      ok((await snapshot(i.jobId, i.analysisRunId)) === before7, "文件包已变化被拒：不改任何数据");

      // B4：分析开始后进来一份缺内容指纹、存储里有真文件的招标文件——算新文件（不可继续）；判的时候不读存储、不回写指纹
      const nh = await seedStoppedJob({ label: "g7c" });
      const noHashUrl = (await putPrivateBlob({ pathname: `projects/${nh.projectId}/${randomUUID()}.pdf`, body: Buffer.from("%PDF-1.4\nlate addendum\n%%EOF"), contentType: "application/pdf" })).proxyUrl;
      const noHash = await db.projectDocument.create({ data: { projectId: nh.projectId, title: "RFP late.pdf", url: noHashUrl, blobUrl: noHashUrl, fileType: "pdf", contentHash: null, parseStatus: "done", pageCount: 1, source: "upload" }, select: { id: true } });
      const nhCard = await agentGet(uClicker, nh.projectId);
      const rNh = track(await cont(uClicker, nh.projectId, nh.jobId));
      const nhAfter = await db.projectDocument.findUniqueOrThrow({ where: { id: noHash.id }, select: { contentHash: true } });
      ok(nhCard.continuable === false && rNh.status === 409 && rNh.body.error === TEXT.packageChanged && nhAfter.contentHash === null, "分析开始后进来一份缺内容指纹的招标文件（存储里有真文件）：不可继续；卡片读接口与继续都没有读存储补写指纹（B4）", { continuable: nhCard.continuable, body: rNh.body, hash: nhAfter.contentHash });

      // A1：第 2 步把页数写成 120（发起时页数为空）之后，仍可继续——不按选包规则重算
      const big = await seedStoppedJob({ label: "g7e", docs: [{ title: "RFP huge.pdf", pages: [], pageCount: null }] });
      await db.projectDocument.updateMany({ where: { id: big.docIds[0] }, data: { pageCount: 120 } });
      ok((await agentGet(uClicker, big.projectId)).continuable === true, "A1：发起时页数为空、第 2 步写成 120 页之后：卡片接口 continuable 为 true");
      const rBig = track(await cont(uClicker, big.projectId, big.jobId));
      ok(rBig.status === 200, "A1：发起时页数为空、第 2 步写成 120 页之后：继续成功（以前判「投标文件包已变化」）", rBig.body);
      // A1：两份文件里一份第 2 步解析失败，仍可继续
      const pf = await seedStoppedJob({ label: "g7f", docs: [{ title: "RFP a.pdf", pages: [] }, { title: "RFP b.pdf", pages: [] }] });
      await db.projectDocument.updateMany({ where: { id: pf.docIds[1] }, data: { parseStatus: "failed" } });
      const rPf = track(await cont(uClicker, pf.projectId, pf.jobId));
      ok(rPf.status === 200, "A1：两份文件里一份第 2 步解析失败：仍可继续", rPf.body);
      // A1：删掉一份文件 / 替换一份文件的内容，不可继续
      const del = await seedStoppedJob({ label: "g7g", docs: [{ title: "RFP a.pdf", pages: [] }, { title: "RFP b.pdf", pages: [] }] });
      await db.projectDocument.delete({ where: { id: del.docIds[1] } });
      const beforeDel = await snapshot(del.jobId, del.analysisRunId);
      const rDel = track(await cont(uClicker, del.projectId, del.jobId));
      ok(rDel.status === 409 && rDel.body.error === TEXT.packageChanged && (await snapshot(del.jobId, del.analysisRunId)) === beforeDel, "A1：删掉一份文件（记录文件那一行随之级联删掉）：409「投标文件包已变化」，不改数据", rDel.body);
      const repl = await seedStoppedJob({ label: "g7h" });
      await db.projectDocument.updateMany({ where: { id: repl.docIds[0] }, data: { contentHash: `hash_${randomUUID()}` } });
      const rRepl = track(await cont(uClicker, repl.projectId, repl.jobId));
      ok(rRepl.status === 409 && rRepl.body.error === TEXT.packageChanged, "A1：替换一份文件的内容（内容指纹变了）：409「投标文件包已变化」", rRepl.body);

      // B1：项目里另有一张更早的作业，最新那张照样能继续
      const m7 = await seedStoppedJob({ label: "g7d" });
      await expireConcurrencyReservations();
      const older = await createWorkforceJob({ orgId: ORG, userId: OWNER, role: "sales", goal: "更早的一次", channel: "workforce", projectId: m7.projectId, workDomain: "tender" } as Parameters<typeof createWorkforceJob>[0]);
      if (older.ok) {
        jobIds.push(older.jobId);
        await db.agentRun.update({ where: { id: older.jobId }, data: { status: "cancelled", createdAt: new Date(Date.now() - 86_400_000) } });
      }
      const m7Card = await agentGet(uClicker, m7.projectId);
      ok(older.ok && m7Card.continuable === true, "B1：项目里还有一张更早的作业：最新那张卡片 continuable 为 true", { older: older.ok, continuable: m7Card.continuable });
      const rM7 = track(await cont(uClicker, m7.projectId, m7.jobId));
      ok(rM7.status === 200, "B1：项目里还有一张更早的作业：继续最新那张成功", rM7.body);

      const r3 = track(await cont(uClicker, i.projectId, h.jobId));
      ok(r3.status === 404 && r3.body.error === TEXT.notFound, "请求里的 jobId 属于另一个项目：404", r3.body);
    }

    /* ══════════ 8. 执行次数的边界（上限 12） ══════════ */
    console.log("\n[8 执行次数的边界]");
    process.env.AGENT_RUNTIME_V2_MAX_TOOL_CALLS = "12";
    try {
      // 比上限少 1：已完成 t1 1 + t2 1 + t3 2 + t4 1 + t6 2 + t7 1 = 8，未完成 t5 t8 t9 = 3 → 11
      const lo = await seedStoppedJob({ label: "g8-lo", risks: true, attempts: { t3_analyze_package_v2: 2, t6_clarification_draft: 2 } });
      ok(lo.stoppedAs === "needs_human" && (await jobOf(lo.jobId)).errorCode === "blocked_graph", "预置（8 + 3 = 11）：停在需要人工处理", lo.stoppedAs);
      const rLo = track(await cont(uClicker, lo.projectId, lo.jobId));
      ok(rLo.status === 200, "比上限少 1：继续成功", rLo.body);
      const finalLo = await driveToTerminal(lo.jobId);
      const loRec = await recordOf(lo.analysisRunId);
      const loUsed = (await stepsOf(lo.jobId)).reduce((n, s) => n + s.attemptCount, 0);
      ok(finalLo === "completed" && loRec.status === "REVIEW_REQUIRED", "比上限少 1：继续后 Job 为「已完成」、分析记录为「待审阅」", { finalLo, record: loRec.status, used: loUsed });
      console.log(`    （实测：比上限少 1 那单跑完时全 Job 已用执行次数 ${loUsed}，上限 12）`);

      // 恰好等于上限：已完成 9（t4 再多 1 次），未完成 3 → 12
      const eq = await seedStoppedJob({ label: "g8-eq", risks: true, attempts: { t3_analyze_package_v2: 2, t4_evidence_compliance: 2, t6_clarification_draft: 2 } });
      ok(eq.stoppedAs === "needs_human", "预置（9 + 3 = 12）：停在需要人工处理", eq.stoppedAs);
      const beforeEq = await snapshot(eq.jobId, eq.analysisRunId);
      const rEq = track(await cont(uClicker, eq.projectId, eq.jobId));
      ok(rEq.status === 409 && rEq.body.error === TEXT.attemptBudget, "恰好等于上限：409「这次分析的执行次数已接近上限，请重新分析」", rEq.body);
      ok((await snapshot(eq.jobId, eq.analysisRunId)) === beforeEq, "恰好等于上限被拒：Job、步骤、分析记录都不变");
      ok((await agentGet(uClicker, eq.projectId)).continuable === false, "恰好等于上限：卡片接口 continuable 为 false");

      // 说明为什么是严格小于：把同样的 Job 绕过判定直接放回排队（只在测试里直接写库），跑完停在「需要人工处理」
      const eq2 = await seedStoppedJob({ label: "g8-eq-forced", risks: true, attempts: { t3_analyze_package_v2: 2, t4_evidence_compliance: 2, t6_clarification_draft: 2 } });
      await db.agentRunStep.updateMany({ where: { runId: eq2.jobId, stepKey: "t5_risk_analysis" }, data: { status: "pending", attemptCount: 0, errorCode: null, errorMessage: null, completedAt: null } });
      await db.tenderAnalysisRun.update({ where: { id: eq2.analysisRunId }, data: { status: "AGENT_ANALYZING", errorCode: null, errorMessageSanitized: null, failedAt: null } });
      await db.agentRun.update({ where: { id: eq2.jobId }, data: { status: "queued", attempts: 0, nextAttemptAt: new Date(), leaseExpiresAt: null, errorCode: null, errorMessage: null, completedAt: null } });
      const finalEq2 = await driveToTerminal(eq2.jobId);
      const eq2Job = await jobOf(eq2.jobId);
      const eq2Steps = await stepsOf(eq2.jobId);
      const eq2Used = eq2Steps.reduce((n, s) => n + s.attemptCount, 0);
      ok(finalEq2 === "needs_human" && eq2Job.errorMessage === "超过最大工具调用次数" && eq2Steps.find((s) => s.stepKey === "t9_finalize_analysis")?.status === "completed", "（对照）恰好等于上限的 Job 若被放回排队：第 9 步做完，下一轮开头撞上上限，停在「需要人工处理」", { finalEq2, msg: eq2Job.errorMessage, used: eq2Used });
      console.log(`    （实测：恰好等于上限那单被强行放回排队后，第 9 步完成、全 Job 已用 ${eq2Used} 次，Job 停在 ${finalEq2}「${eq2Job.errorMessage}」，分析记录 ${(await recordOf(eq2.analysisRunId)).status}）`);
    } finally {
      process.env.AGENT_RUNTIME_V2_MAX_TOOL_CALLS = "40";
    }

    /* ══════════ 9. 第 3 步从检查点续跑 ══════════ */
    console.log("\n[9 第 3 步从检查点续跑]");
    {
      const docs = [
        { title: "Part A.pdf", pages: ["SECTION 1 GENERAL. The supplier shall deliver indoor flags. MARKER-ALPHA requirement text for part A."] },
        { title: "Part B.pdf", pages: ["SECTION 2 DELIVERY. Delivery within 30 days of award. MARKER-BRAVO requirement text for part B."] },
      ];
      const j = await seedStoppedJob({ label: "g9", failAt: "t3", docs });
      ok(j.stoppedAs === "needs_human", "预置：第 3 步余额不足失败，Job 停在需要人工处理", j.stoppedAs);
      const jNotes = await failureNotes(j.analysisRunId);
      const jOwner = jNotes.find((n) => n.userId === OWNER);
      const jLead = jNotes.find((n) => n.userId === LEAD);
      ok(jNotes.length === 2 && jNotes.every((n) => (n.summary ?? "").includes("卡在第 3 步")) && (jOwner?.summary ?? "").endsWith(`。${TEXT.tailContinueQuota}`) && (jLead?.summary ?? "").endsWith(`。${TEXT.tailPlain}`), "第 3 步因余额不足停下、可继续：能继续的发起人摘要以「充值后可在项目里点「从失败的这一步继续」…」结尾，没开通的项目负责人用普通末句", jNotes.map((n) => n.summary));
      // 写检查点：第一份文件的内容段已做完（与第 3 步失败前写下的检查点形状相同）
      const analyzerInput = await buildAnalyzerInputForRun(j.analysisRunId);
      if (!analyzerInput) throw new Error("fixture analyzer input missing");
      const windows = buildAllWindows(analyzerInput);
      const wA = windows.find((w) => w.documentId === j.docIds[0])!;
      const wB = windows.find((w) => w.documentId === j.docIds[1])!;
      const startedAtIso = new Date(Date.now() - 3_600_000).toISOString();
      const cursor = createV2Cursor({ fingerprint: fingerprintAnalyzerInput(analyzerInput), analysisDate: startedAtIso.slice(0, 10), now: new Date(startedAtIso) });
      cursor.ticks = 3;
      cursor.windows.outputs[wA.windowId] = { facts: [], requirements: [], potentialRisks: [], ambiguities: [] };
      await db.tenderAnalysisRun.update({ where: { id: j.analysisRunId }, data: { workerCursor: cursor as unknown as object } });
      ok(windows.length === 2 && Boolean(wA) && Boolean(wB), "两份文件各一个内容段", windows.map((w) => w.windowId));

      const r = track(await cont(uClicker, j.projectId, j.jobId));
      ok(r.status === 200, "第 3 步停下的 Job：继续成功", r.body);
      const jStepsAfter = await stepsOf(j.jobId);
      ok(["t1_validate_input", "t2_parse_documents"].every((k) => jStepsAfter.find((s) => s.stepKey === k)?.status === "completed") && jStepsAfter.find((s) => s.stepKey === "t3_analyze_package_v2")?.status === "pending", "第 1、2 步仍为已完成，第 3 步改回待开始");
      const kept = (await recordOf(j.analysisRunId)).workerCursor as { startedAt?: string } | null;
      ok(kept?.startedAt === startedAtIso, "继续不动检查点（workerCursor 原样保留）");

      const reqBefore = fake.requests.length;
      await slice(j.jobId, 1);
      const sent = fake.requests.slice(reqBefore).map((x) => x.body);
      const after = (await recordOf(j.analysisRunId)).workerCursor as { startedAt?: string; ticks?: number; windows?: { outputs?: Record<string, unknown>; failures?: Record<string, unknown> } } | null;
      const t3After = (await stepsOf(j.jobId)).find((s) => s.stepKey === "t3_analyze_package_v2");
      ok((t3After?.attemptCount ?? 0) >= 1, "处理器认领后第 3 步真的又执行了", t3After && { status: t3After.status, attemptCount: t3After.attemptCount });
      ok(sent.some((b) => b.includes("MARKER-BRAVO")), "还没做完的第二份文件的内容段发给了模型", sent.length);
      ok(!sent.some((b) => b.includes("MARKER-ALPHA") && !b.includes("MARKER-BRAVO")), "已做完的第一份文件的内容段没有再发给模型（不从第一个内容段重来）", sent.filter((b) => b.includes("MARKER-ALPHA")).length);
      ok(after?.startedAt === startedAtIso && (after?.ticks ?? 0) > 3, "第 3 步从该检查点往下做：检查点的开始时间不变、推进次数接着往上数", { startedAt: after?.startedAt, ticks: after?.ticks });
      ok(Boolean(after?.windows?.outputs?.[wA.windowId]) && !(after?.windows?.failures ?? {})[wA.windowId] && Boolean((after?.windows?.failures ?? {})[wB.windowId]), "检查点里第一份文件的结果仍在、没有它的失败记录；第二份文件记了失败（假模型服务回 400）", after?.windows);
    }

    /* ══════════ 10. 以发起人的身份执行：处理时重新校验发起人 ══════════ */
    console.log("\n[10 以发起人的身份执行]");
    {
      const k = await seedStoppedJob({ label: "g10", initiator: OWNER2 });
      const r = await cont(uClicker, k.projectId, k.jobId);
      ok(r.status === 200, "发起人 A 的 Job 被成员 B 继续：成功", r.body);
      await db.organizationMember.updateMany({ where: { orgId: ORG, userId: OWNER2 }, data: { status: "inactive" } });
      await slice(k.jobId, 1);
      const kj = await jobOf(k.jobId);
      ok(kj.status === "needs_human" && ["MEMBERSHIP_INACTIVE", "NO_MEMBERSHIP"].includes(kj.errorCode ?? ""), "处理器认领时按发起人重新校验：发起人已不是有效成员，Job 转为需要人工处理（不以点击的人身份执行）", kj);
      const ev = (await db.agentRunEvent.findFirst({ where: { runId: k.jobId, eventType: "job.resumed" } }))?.payload as Record<string, unknown> | undefined;
      ok(ev?.principalUserId === OWNER2 && ev?.humanActorUserId === CLICKER && (await continuedAudits(k.jobId))[0]?.userId === CLICKER, "恢复事件里执行主体为 A、点击的人为 B，审计的操作人为 B", ev);
    }

    /* ══════════ 12. 被移出组织的人（A2） ══════════ */
    console.log("\n[12 被移出组织、项目权限还在的人不能继续]");
    {
      const EXOWNER = await mkUser("exowner", true);
      const x = await seedStoppedJob({ label: "g12a", owner: EXOWNER, risks: true });
      await db.organizationMember.updateMany({ where: { orgId: ORG, userId: EXOWNER }, data: { status: "inactive" } });
      const uEx = await userOf(EXOWNER);
      const xCard = await agentGet(uEx, x.projectId);
      ok(xCard.continuable === false, "被移出组织、但仍是项目负责人的人：卡片接口 continuable 为 false", { canStart: xCard.canStart, continuable: xCard.continuable });
      const beforeX = await snapshot(x.jobId, x.analysisRunId);
      const rx = track(await cont(uEx, x.projectId, x.jobId));
      ok(rx.status === 403 && rx.body.error === TEXT.notMember && rx.body.code === undefined, "被移出组织、但仍是项目负责人的人点继续：403「无权修改该项目」（A2，照审查 X8）", rx.body);
      ok((await snapshot(x.jobId, x.analysisRunId)) === beforeX, "被拒后 Job、步骤、分析记录、审计都不变");

      const EXPA = await mkUser("expa", true);
      const y = await seedStoppedJob({ label: "g12b", members: [{ userId: EXPA, role: "project_admin" }] });
      await db.organizationMember.updateMany({ where: { orgId: ORG, userId: EXPA }, data: { status: "inactive" } });
      const ry = track(await cont(await userOf(EXPA), y.projectId, y.jobId));
      ok(ry.status === 403 && ry.body.error === TEXT.notMember && (await continuedAudits(y.jobId)).length === 0, "被移出组织、项目成员行仍是 project_admin 的人点继续：403，不写审计（A2，照审查 X9）", ry.body);

      // 第二轮修订 Y5（X3）：被移出组织、但仍在用户级开关名单里的发起人，失败通知用普通末句；能在卡片上继续的项目负责人仍提示继续
      const EXINIT = await mkUser("exinit", true);
      const z = await seedStoppedJob({ label: "g12c", initiator: EXINIT, owner: CLICKER });
      // 模拟这一轮的收尾还没走：记录回到分析中、清掉第一次收尾发的通知，发起人被移出组织后才收尾
      await db.tenderAnalysisRun.update({ where: { id: z.analysisRunId }, data: { status: "AGENT_ANALYZING", errorCode: null, errorMessageSanitized: null, failedAt: null } });
      await db.notification.deleteMany({ where: { orgId: ORG, entityId: z.analysisRunId } });
      await db.organizationMember.updateMany({ where: { orgId: ORG, userId: EXINIT }, data: { status: "inactive" } });
      const zs = await surfaceTenderJobStopped(z.jobId);
      const zNotes = await failureNotes(z.analysisRunId);
      const zInit = zNotes.find((n) => n.userId === EXINIT)?.summary ?? "";
      const zOwner = zNotes.find((n) => n.userId === CLICKER)?.summary ?? "";
      ok(
        zs.surfaced && zInit.endsWith(TEXT.tailPlain) && !zInit.includes("从失败的这一步继续") && zOwner.endsWith(TEXT.tailContinueQuota),
        "被移出组织、但仍在用户级开关名单里的发起人：失败通知用普通末句；项目负责人（能在卡片上继续）仍提示继续（第二轮修订 X3）",
        zNotes.map((n) => [n.userId === EXINIT ? "exinit" : n.userId === CLICKER ? "owner" : "other", n.summary]),
      );
    }

    /* ══════════ 13. 持锁时才发现的变化、组织关了开关、域回调回滚（B8） ══════════ */
    console.log("\n[13 持锁时才发现不是最新 / 已继续满 2 次；组织没开；域回调回滚]");
    {
      const n1 = await seedStoppedJob({ label: "g13a" });
      const held = holdLock(n1.projectId, 2_500);
      await held.acquired;
      const pending = cont(uClicker, n1.projectId, n1.jobId);
      await sleep(800); // 锁外判定已经过了，请求在锁上等着
      await expireConcurrencyReservations();
      const newer = await createWorkforceJob({ orgId: ORG, userId: OWNER, role: "sales", goal: "持锁期间又发起了一次", channel: "workforce", projectId: n1.projectId, workDomain: "tender" } as Parameters<typeof createWorkforceJob>[0]);
      if (newer.ok) jobIds.push(newer.jobId);
      await held.done;
      const r1 = track(await pending);
      ok(newer.ok && r1.status === 409 && r1.body.error === TEXT.notLatest && (await jobOf(n1.jobId)).status === "needs_human", "持锁时才发现已不是最新的一次：409「这次分析已不是最新的一次」，Job 不变（B8）", r1.body);
      if (newer.ok) await db.agentRun.update({ where: { id: newer.jobId }, data: { status: "cancelled" } });

      const n2 = await seedStoppedJob({ label: "g13b" });
      const held2 = holdLock(n2.projectId, 2_500);
      await held2.acquired;
      const pending2 = cont(uClicker, n2.projectId, n2.jobId);
      await sleep(800);
      for (let k = 0; k < 2; k++) {
        await db.auditLog.create({ data: { userId: CLICKER, orgId: ORG, projectId: n2.projectId, action: "tender.workforce.continued", targetType: "workforce_job", targetId: n2.jobId, afterData: JSON.stringify({ fixture: true }) } });
      }
      await held2.done;
      const r2 = track(await pending2);
      ok(r2.status === 409 && r2.body.error === TEXT.continuedTooOften && (await jobOf(n2.jobId)).status === "needs_human", "持锁时才发现已继续满 2 次：409「这次分析已经继续过 2 次」，Job 不变（B8）", r2.body);

      const n3 = await seedStoppedJob({ label: "g13c" });
      process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = "org_not_this_one";
      const offCard = await agentGet(uClicker, n3.projectId);
      process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST = ORG;
      ok(offCard.enabled === false && offCard.continuable === false, "组织没开一键分析：卡片接口 continuable 为 false（B8）", { enabled: offCard.enabled, continuable: offCard.continuable });

      // 域回调说「状态已变」时整个事务回滚：Job 与失败步骤的改动一并撤销（resume.ts 的回滚分支，B8）
      const failedStep = (await db.agentRunStep.findFirstOrThrow({ where: { runId: n3.jobId, stepKey: "t5_risk_analysis" }, select: { id: true } })).id;
      let threw: unknown = null;
      try {
        await db.$transaction(async (tx) => {
          await continueFailedWorkforceStepsInTx(tx, {
            orgId: ORG, runId: n3.jobId, fromErrorCodes: ["blocked_graph", "verification_failed"], failedStepIds: [failedStep],
            humanActorUserId: CLICKER, trigger: "continue_from_failed_step", eventTitle: "从失败的这一步继续", onReset: async () => false,
          });
        });
      } catch (e) {
        threw = e;
      }
      const n3Job = await jobOf(n3.jobId);
      const n3Step = await db.agentRunStep.findUniqueOrThrow({ where: { id: failedStep }, select: { status: true, attemptCount: true } });
      ok(threw instanceof WorkforceContinueConflictError && n3Job.status === "needs_human" && n3Step.status === "failed" && n3Step.attemptCount === 2 && (await db.agentRunEvent.count({ where: { runId: n3.jobId, eventType: "job.resumed" } })) === 0, "域回调返回 false：抛出冲突、整个事务回滚，Job 仍需要人工处理、失败步骤原样、没有恢复事件", { threw: threw instanceof Error ? threw.message : threw, job: n3Job.status, step: n3Step });
      // A8：调用方传进来的错误码不在运行时允许的集合里，一律不放行
      let threw2: unknown = null;
      try {
        await db.$transaction((tx) => continueFailedWorkforceStepsInTx(tx, { orgId: ORG, runId: n3.jobId, fromErrorCodes: ["USER_INACTIVE"], failedStepIds: [failedStep], humanActorUserId: CLICKER, trigger: "x", eventTitle: "x", onReset: async () => true }));
      } catch (e) {
        threw2 = e;
      }
      ok(threw2 instanceof WorkforceContinueConflictError && (await jobOf(n3.jobId)).status === "needs_human", "运行时只认 blocked_graph / verification_failed：传别的错误码不放行（A8）", threw2 instanceof Error ? threw2.message : threw2);
    }

    /* ══════════ 14. 迟到的上一轮收尾不改新一轮的记录（A7） ══════════ */
    console.log("\n[14 迟到的收尾]");
    {
      // c（第 3 组）已被继续一次：Job 在排队、记录回到分析中、继续次数 1。模拟第 0 轮的收尾这时才走到改记录那一步
      const still0 = await db.$transaction((tx) => tenderSurfaceStillCurrent(tx, { orgId: ORG, jobId: c.jobId, round: 0 }));
      const late = await failWorkforceTenderAnalysisRun({ orgId: ORG, jobId: c.jobId, errorCode: "model_quota_exhausted", errorMessage: "迟到的收尾", guard: (tx) => tenderSurfaceStillCurrent(tx, { orgId: ORG, jobId: c.jobId, round: 0 }) });
      ok(still0 === false && late.updated === false && (await recordOf(c.analysisRunId)).status === "AGENT_ANALYZING", "Job 已被继续（在排队）：迟到的第 0 轮收尾不改新一轮的分析记录（A7）", { still0, late, record: (await recordOf(c.analysisRunId)).status });
      const s14 = await seedStoppedJob({ label: "g14" });
      const ok0 = await db.$transaction((tx) => tenderSurfaceStillCurrent(tx, { orgId: ORG, jobId: s14.jobId, round: 0 }));
      const bad1 = await db.$transaction((tx) => tenderSurfaceStillCurrent(tx, { orgId: ORG, jobId: s14.jobId, round: 1 }));
      ok(ok0 === true && bad1 === false, "Job 仍停着、轮次一致才放行；轮次对不上就不改", { ok0, bad1 });
    }

    /* ══════════ 14b. 迟到的收尾走真实入口 surfaceTenderJobStopped（第二轮修订 Y2，照复核探针 P1） ══════════ */
    console.log("\n[14b 迟到的收尾：真实入口]");
    try {
      // (1) 迟到的那次收尾算完轮次（第 0 轮）之后、开事务之前，有人点了继续：收尾不改新一轮的记录
      const p1 = await seedStoppedJob({ label: "g14b1" });
      const notes1 = (await failureNotes(p1.analysisRunId)).length;
      let r1: Res | null = null;
      setTenderSurfaceHookForTests(async (phase, jobId) => {
        if (phase === "before_record_update" && jobId === p1.jobId && !r1) r1 = track(await cont(uClicker, p1.projectId, p1.jobId));
      });
      const late1 = await surfaceTenderJobStopped(p1.jobId);
      setTenderSurfaceHookForTests(null);
      const rec1 = await recordOf(p1.analysisRunId);
      ok(
        (r1 as Res | null)?.status === 200 && !late1.surfaced && rec1.status === "AGENT_ANALYZING" && (await jobOf(p1.jobId)).status === "queued" && (await surfacedAudits(p1.jobId)) === 1 && (await failureNotes(p1.analysisRunId)).length === notes1,
        "迟到的第 0 轮收尾（真实入口）开事务前已有人继续：记录仍是分析中、Job 在排队，不多写收尾审计、不多发通知（Y2，X1）",
        { cont: (r1 as Res | null)?.status, late1, record: rec1.status, surfaced: await surfacedAudits(p1.jobId) },
      );
      // 本组织的并发作业额度有硬上限：断言完就把排队的作业标成已取消
      await db.agentRun.update({ where: { id: p1.jobId }, data: { status: "cancelled" } });

      // (2) 迟到的那次收尾在事务里确认 Job 仍停着之后、改记录之前停住，这时有人点继续：
      //     收尾锁着 Job 行（FOR UPDATE），继续等它提交后才改 Job 与记录；最后记录是分析中、继续成功
      const p2 = await seedStoppedJob({ label: "g14b2" });
      let contP: Promise<Res> | null = null;
      let inGuard = 0;
      setTenderSurfaceHookForTests(async (phase, jobId) => {
        if (phase !== "in_guard" || jobId !== p2.jobId || contP) return;
        inGuard += 1;
        contP = cont(uClicker, p2.projectId, p2.jobId);
        // 继续若不必等这把锁就会在这段时间里先提交（去掉 FOR UPDATE 时就是这样）；等着锁就一直到 3 秒
        await Promise.race([contP, sleep(3_000)]);
      });
      const late2 = await surfaceTenderJobStopped(p2.jobId);
      setTenderSurfaceHookForTests(null);
      const r2 = contP ? track(await (contP as Promise<Res>)) : null;
      const rec2 = await recordOf(p2.analysisRunId);
      ok(
        inGuard === 1 && r2?.status === 200 && !late2.surfaced && rec2.status === "AGENT_ANALYZING" && (await jobOf(p2.jobId)).status === "queued" && (await continuedAudits(p2.jobId)).length === 1,
        "迟到的收尾已确认 Job 停着、还没改记录时有人点继续：继续等收尾提交后才生效，记录最后是分析中（Y2，X2：Job 行的 FOR UPDATE 是必需的）",
        { inGuard, cont: r2?.status, body: r2?.body, late2, record: rec2.status },
      );
      await db.agentRun.update({ where: { id: p2.jobId }, data: { status: "cancelled" } });

      // (3) Job 已被别的恢复路径放回排队（不写继续审计，轮次没变），这一轮的收尾才走到改记录：不改记录（Y5，X4：要看 Job 状态，不只看轮次）
      const p3 = await seedStoppedJob({ label: "g14b3" });
      await db.tenderAnalysisRun.update({ where: { id: p3.analysisRunId }, data: { status: "AGENT_ANALYZING", errorCode: null, errorMessageSanitized: null, failedAt: null } });
      setTenderSurfaceHookForTests(async (phase, jobId) => {
        if (phase === "before_record_update" && jobId === p3.jobId) {
          await db.agentRun.update({ where: { id: p3.jobId }, data: { status: "queued", errorCode: null, errorMessage: null, nextAttemptAt: new Date() } });
        }
      });
      const late3 = await surfaceTenderJobStopped(p3.jobId);
      setTenderSurfaceHookForTests(null);
      const rec3 = await recordOf(p3.analysisRunId);
      ok(
        !late3.surfaced && rec3.status === "AGENT_ANALYZING" && (await continuedAudits(p3.jobId)).length === 0,
        "Job 已被别的恢复路径放回排队、轮次没变：收尾不把记录改成未完成（Y5，X4）",
        { late3, record: rec3.status },
      );
      await db.agentRun.update({ where: { id: p3.jobId }, data: { status: "cancelled" } });
    } finally {
      setTenderSurfaceHookForTests(null);
    }

    /* ══════════ 15. 收尾窗口由服务端按停下时刻算（第二轮修订 Y1，照复核探针 P2） ══════════ */
    console.log("\n[15 收尾窗口]");
    {
      const { buildAgentCardView } = await import("@/lib/tender-workforce/agent-card-view");
      const w = await seedStoppedJob({ label: "g15" });
      const cardJob = async () => ((await agentGet(uClicker, w.projectId)).job ?? {}) as { status?: string; wrapUpWindow?: boolean };
      const justStopped = await cardJob();
      ok(justStopped.status === "NEEDS_YOU" && justStopped.wrapUpWindow === true, "卡片接口：作业刚停下（不到 2 分钟）时 job.wrapUpWindow 为 true（Y1）", justStopped);
      // 历史卡死的记录：作业 3 分钟前停下，分析记录一直停在「分析中」
      await db.tenderAnalysisRun.update({ where: { id: w.analysisRunId }, data: { status: "AGENT_ANALYZING", errorCode: null, errorMessageSanitized: null, failedAt: null } });
      await db.$executeRaw`UPDATE "AgentRun" SET "updatedAt" = now() - interval '3 minutes' WHERE id = ${w.jobId}`;
      const stuckCard = await agentGet(uClicker, w.projectId);
      const stuckView = buildAgentCardView({ data: stuckCard as never, clientStarting: false, startError: null });
      ok((stuckCard.job as { wrapUpWindow?: boolean }).wrapUpWindow === false && stuckView.poll === false && stuckView.footer.organizing === false, "作业 3 分钟前停下、分析记录一直在「分析中」：wrapUpWindow 为 false，卡片不再轮询、不写「正在整理…」（Y1）", { wrapUpWindow: (stuckCard.job as { wrapUpWindow?: boolean }).wrapUpWindow, poll: stuckView.poll, organizing: stuckView.footer.organizing });
      // 等审批：读模型同样投影成「需要你处理」，但不算收尾窗口
      await db.$executeRaw`UPDATE "AgentRun" SET status = 'awaiting_approval', "updatedAt" = now() WHERE id = ${w.jobId}`;
      const approval = await cardJob();
      ok(approval.status === "NEEDS_YOU" && approval.wrapUpWindow === false, "等审批（刚改的状态）：同样是「需要你处理」，wrapUpWindow 为 false（Y1）", approval);
      await db.agentRun.update({ where: { id: w.jobId }, data: { status: "cancelled" } });
    }

    /* ══════════ 11. 不外露内部文本 ══════════ */
    console.log("\n[11 不外露内部文本]");
    const all = postBodies.join("\n");
    const markers = ["model_quota_exhausted", "blocked_graph", "tool_failed", "quota", "no credits", "tender-workforce-start:", "TOOL_FAILED"];
    ok(markers.every((m) => !all.includes(m)), "继续接口的全部响应里搜不到错误原文、内部错误码与锁的键", markers.filter((m) => all.includes(m)));
  } finally {
    setWorkforceSynthesisModelForTests(null);
    setTenderStartBeforeSupersedeHookForTests(null);
    setTenderSurfaceHookForTests(null);
    await fake.close().catch(() => undefined);
    await db.notification.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.tenderAnalysisRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentRunEvent.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
    await db.agentRunVerification.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
    await db.agentRunStep.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
    await db.capabilityQuotaReservation.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentSession.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.projectDocumentPage.deleteMany({ where: { document: { projectId: { in: projectIds } } } }).catch(() => undefined);
    await db.projectDocument.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => undefined);
    await db.organizationMember.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.organization.deleteMany({ where: { id: ORG } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: [OWNER, LEAD, ...extraUsers] } } }).catch(() => undefined);
    await db.$disconnect();
  }
  console.log(`\nFIX-20b continue from failed DB: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
