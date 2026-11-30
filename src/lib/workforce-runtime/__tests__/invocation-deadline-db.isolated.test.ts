/**
 * FIX-15 数字员工的一次调用守住整次调用的截止时间——真实 DB（隔离库）端到端
 *
 * 用 `executionBudget.deadlineAt = Date.now() + N` 造出「临近截止」；要模拟「这一步用掉了时间」时，
 * 在注入口里改测试手里同一个预算对象的 `deadlineAt`（不睡眠、不注入时钟）。用真处理器驱动：
 *   [1 认领门槛]     只剩 79 秒：一个都不认领，状态、尝试次数、事件都不变，计 skippedForBudget
 *   [2 开轮门槛]     第 0 轮就只剩 59 秒：不开这一轮、交还队列；一轮都没开始 → 任务尝试次数回到认领前
 *   [3 t8 截止]      剩 100 秒时综合汇总被中止 → 这一步回到待执行、尝试次数不变、任务交还队列；
 *                    下一次调用（剩 240 秒）接着做完
 *   [4 累计次数]     截断 2 次 → 没发出 1 次 → 再截断 = 3（仍让出）；第 4、5 次按失败计次
 *                    （INVOCATION_DEADLINE_REPEATED → synthesis_failed），之后 FIX-20 照样降级为「已跳过」
 *   [4b 开工时定下]  剩 230 秒开工、中途时间被用掉再被中止 → 仍按 180 秒上限的失败计（不在中止时再量剩余）
 *   [5 规划截止]     剩 70 秒时规划被中止 → 交还队列、没有计划与步骤、尝试次数回到认领前、plannerDeadlineCuts
 *                    随交还写入（在防栅栏写入里重读 metadata 合并）；剩 50 秒不发；满 3 次后再被截止走任务级重试；
 *                    此前没有任务级重试时任务列表显示「排队中」，有过（尝试次数 2、带错误码）照既有投影显示「进行中」
 *   [5b 规划次数上限] 全截断 / 普通失败与截断交替 → 最多 8 次规划请求；截断与没发出交替 → 尝试次数不回跳
 *   [6 核验]         剩 30 秒需要模型复核 → 不发复核请求（两处核验调用各一条）；真实路径的请求被本方按时中止
 *   [7 风险旧分支]   剩 100 秒被中止 → 让出；剩 70 秒不发；剩 230 秒被中止按失败计；真实路径的请求被本方按时中止；
 *                    累计满 3 次后再被截止、尝试用尽 → 任务停下，分析记录、项目卡片与失败通知的停止原因说「单次调用超时」
 *   [8 时间流逝]     批内第一个任务用掉时间后第二个不认领；第 1 轮只剩 59 秒不开；规划写了计划、第 0 轮只剩 59 秒不开
 *                    → 有进展，尝试次数置 0；时间片 45 秒用满且剩余不足时也按截止交还
 *   [9 防栅栏]       规划被截止中止期间租约被别的 worker 接管 → 交还写不进去，plannerDeadlineCuts 不落库
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts
 * 只能用专用、干净的隔离库跑：[1] [8] 调 `processQueuedWorkforceJobs(5)`，它会顺带清扫整个库里尝试次数用尽、
 * 租约过期的任务（写成 failed），也会认领库里别的可认领任务。
 * 无隔离库时自动跳过。全部数据为 fixture；不调真模型：综合汇总 / 规划 / 核验 / 风险分析走 NODE_ENV=test 的注入口，
 * [6] [7] 的真实路径打到本机假模型服务（127.0.0.1，见 fake-model-server.ts）；零出站。
 */
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";
// 静态引入：与 src/lib/ai/abort-error.ts、client.ts 同一个 openai 模块实例（动态 import 在 tsx 下可能拿到另一份，instanceof 不成立）
import { APIUserAbortError } from "openai";

function skip(reason: string): never {
  console.log(`⏭  跳过 FIX-15 整次调用截止 DB 端到端（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "FIX-15 invocation deadline DB test" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail)?.slice(0, 1500) : ""); }
}

const S = 1000;
const TICK = 240 * S;
type Budget = { deadlineAt: number; tickBudgetMs: number };
/** 整次调用还剩 remainingS 秒（预算本身 240 秒，与生产相同） */
const budgetLeft = (remainingS: number): Budget => ({ deadlineAt: Date.now() + remainingS * S, tickBudgetMs: TICK });
/** 真实路径用：预算本身 30 秒、还剩 27 秒 → 开工门槛退为 10 秒，超时约 12 秒 */
const realPathBudget = (): Budget => ({ deadlineAt: Date.now() + 27 * S, tickBudgetMs: 30 * S });
const abortErr = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
const GOOD_SYNTHESIS = JSON.stringify({ summary: "本项目为室内旗帜采购：要求已逐条提取（fixture）。", conclusions: ["强制要求已识别"], evidenceRefs: ["t3_analyze_package_v2"] });
const STEP_REPEATED = "INVOCATION_DEADLINE_REPEATED: 此前已至少 3 次因整次调用剩余时间不够被中断，这次再被中断，按失败计一次尝试";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  // 零外部依赖：不调真模型、不跑外部情报、不推 Muse。模型服务换成本机假服务（默认立刻回 400 并记下），
  // 万一有一处没走注入口也只打到本机；只有 [6] [7] 的真实路径会切到「不回应」。
  const { startFakeModelServer } = await import("./fake-model-server");
  const fake = await startFakeModelServer({ fallbackAfterMs: 16 * S });
  delete process.env.OPENAI_API_KEY;
  process.env.OPENAI_BASE_URL = fake.baseURL;
  delete process.env.EXTERNAL_INTEL_ENABLED;
  delete process.env.MUSE_BRIDGE_ENABLED;
  delete process.env.WORKFORCE_JOB_MAX_PARALLEL_TASKS;
  delete process.env.WORKFORCE_CONTINUATION_SELF_TRIGGER_URL;
  process.env.TENDER_WORKFORCE_ANALYSIS_ENABLED = "1";
  // 确定性计划 9 个任务（默认上限 8）；工具调用预算放宽，免得预置的尝试次数先撞上上限
  process.env.AGENT_RUNTIME_V2_MAX_STEPS = "9";
  process.env.AGENT_RUNTIME_V2_MAX_TOOL_CALLS = "40";

  const { db } = await import("@/lib/db");
  const { seedWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const { createWorkforceJob } = await import("@/lib/workforce-runtime/job");
  const { processWorkforceJobSlice, processQueuedWorkforceJobs } = await import("@/lib/workforce-runtime/processor");
  const { buildWorkforceHandoffV1 } = await import("@/lib/workforce-runtime/handoff");
  const { readWorkforceTaskSpec } = await import("@/lib/workforce-runtime/task-contract");
  const { projectJobStatus } = await import("@/lib/workforce-runtime/read-model/projection");
  const selfTrigger = (await import("@/lib/workforce-runtime/self-trigger")) as unknown as Record<string, unknown>;
  // 必须走 alias 路径：执行器以 "@/lib/workforce-runtime/synthesis" 加载，相对路径会得到第二个模块实例
  const { setWorkforceSynthesisModelForTests } = await import("@/lib/workforce-runtime/synthesis");
  const plannerMod = (await import("@/lib/agent-runtime-v2/planner")) as unknown as Record<string, unknown>;
  const verifierMod = (await import("@/lib/agent-runtime-v2/verifier")) as unknown as Record<string, unknown>;
  const { processAgentRuntimeV2Run } = await import("@/lib/agent-runtime-v2/process");
  const { buildTenderDeterministicPlan } = await import("@/lib/tender-workforce/deterministic-plan");
  const { tenderWorkforceDeterministicTools, setTenderRiskModelForTests, TENDER_CANONICAL_V2_MARKER, TENDER_SEMANTIC_ENGINE_V2 } = await import("@/lib/tender-workforce/tools");
  const { buildWorkforceTenderIdempotencyKey, TENDER_WORKFORCE_ANALYSIS_VERSION } = await import("@/lib/tender-workforce/analysis-run-service");
  const { buildTenderAnalysisGoal, getTenderWorkforceAnalysisStatus } = await import("@/lib/tender-workforce/trigger-service");
  const { GOLDEN_GOAL } = await import("@/lib/workforce-runtime/__tests__/helpers");

  type ModelSeam = ((input: { systemPrompt: string; userPrompt: string; timeoutMs?: number }) => Promise<string>) | null;
  const setPlanner = typeof plannerMod.setRuntimeV2PlannerModelForTests === "function" ? (plannerMod.setRuntimeV2PlannerModelForTests as (fn: ModelSeam) => void) : null;
  const setVerifier = typeof verifierMod.setRuntimeV2VerifierModelForTests === "function" ? (verifierMod.setRuntimeV2VerifierModelForTests as (fn: ModelSeam) => void) : null;
  const shouldFire = selfTrigger.shouldFireContinuationTrigger as (input: Record<string, unknown>) => boolean;
  const toTriggerInput = typeof selfTrigger.continuationTriggerInputFrom === "function"
    ? (selfTrigger.continuationTriggerInputFrom as (w: { yieldedContinuations: number; skippedForBudget: number; deadlineContinuations: number }) => Record<string, unknown>)
    : null;
  const TRIGGER_ENV = { WORKFORCE_CONTINUATION_SELF_TRIGGER_URL: "https://example.test", CRON_SECRET: "s" };

  console.log("FIX-15 invocation deadline — isolated DB");
  const fx = await seedWorkforceFixture("idl");
  const ORG = fx.orgId;
  const OWNER = fx.ownerUserId;
  const LEAD = fx.approverUserId;
  const projectIds: string[] = [];
  const jobIds: string[] = [];
  let seq = 0;

  /**
   * 预置一个招投标确定性计划 Job：默认 t1–t7 已完成（交接数据齐全）、t8 / t9 待开始。
   * leave：留着不动（待开始）的步骤；canonical=false：t3 不带 canonical V2 标记（风险分析走旧分支）。
   */
  async function seedTenderJob(opts: { leave?: string[]; canonical?: boolean } = {}) {
    const leave = opts.leave ?? ["t8_synthesis", "t9_finalize_analysis"];
    seq += 1;
    const projectName = `FIX-15 Fixture ${fx.tag}-${seq}`;
    const project = await db.project.create({ data: { name: projectName, orgId: ORG, ownerId: LEAD, workDomain: "tender", intakeStatus: "dispatched" }, select: { id: true } });
    projectIds.push(project.id);
    const created = await createWorkforceJob({
      orgId: ORG, userId: OWNER, role: "sales", goal: buildTenderAnalysisGoal(projectName), channel: "workforce", projectId: project.id, source: "tender_ui",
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
        orgId: ORG, projectId: project.id, status: "AGENT_ANALYZING", idempotencyKey: buildWorkforceTenderIdempotencyKey(jobId), sourceHashFingerprint: "fixture",
        createdById: OWNER, analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION,
        summaryJson: { analystSynthesis: { headline: "canonical V2 结论（fixture）" } },
        summaryText: "canonical V2 摘要（fixture）",
      },
      select: { id: true },
    });
    const manifest = { analysisRunId: analysis.id, projectId: project.id, fingerprint: "fixture", mode: "full", documents: [], addendumCount: 0 };
    const steps = await db.agentRunStep.findMany({ where: { runId: jobId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const at = new Date(Date.now() - 60_000);
    for (const s of steps) {
      if (leave.includes(s.stepKey)) continue;
      const business: Record<string, unknown> = { ...manifest, summary: `${s.title}（fixture）已完成` };
      if (s.stepKey === "t3_analyze_package_v2" && opts.canonical !== false) Object.assign(business, { [TENDER_CANONICAL_V2_MARKER]: true, semanticEngine: TENDER_SEMANTIC_ENGINE_V2, canonicalPersisted: true });
      const spec = readWorkforceTaskSpec(s.inputJson);
      if (spec.kind !== "valid") throw new Error(`fixture step ${s.stepKey} spec ${spec.kind}`);
      const h = buildWorkforceHandoffV1({ runId: jobId, stepKey: s.stepKey, workerKey: spec.spec.worker.workerKey, taskKind: spec.spec.taskKind, stepStatus: "completed", taskObjective: spec.spec.objective, businessOutput: business, completedAt: at });
      if (!h.ok) throw new Error(`fixture handoff ${s.stepKey}: ${h.error}`);
      await db.agentRunStep.update({
        where: { id: s.id },
        data: { status: "completed", attemptCount: 1, outputJson: { ...business, workforceHandoff: h.payload } as object, startedAt: at, completedAt: at },
      });
    }
    return { jobId, projectId: project.id, analysisRunId: analysis.id };
  }

  /** 风险分析旧分支要的夹具：t3 不带 canonical 标记，t5 待开始，预置一条已提取的投标要求 */
  async function seedRiskLegacyJob() {
    const r = await seedTenderJob({ canonical: false, leave: ["t5_risk_analysis", "t8_synthesis", "t9_finalize_analysis"] });
    await db.tenderExtractedRequirement.create({
      data: { projectId: r.projectId, analysisRunId: r.analysisRunId, requirementCode: "M1", category: "commercial", originalRequirement: "Bid bond 10%（fixture）", chineseTranslation: "投标保证金 10%（fixture）", mandatory: true },
    });
    return r;
  }

  /** 需要模型规划的销售 Job（没有计划）；goal 传 GOLDEN_GOAL 时走确定性模板规划、不调模型 */
  async function seedPlannerJob(label: string, goal = "请整理本季度客户回款情况并写一份简短说明") {
    seq += 1;
    const created = await createWorkforceJob({
      workDomain: "sales", orgId: ORG, userId: OWNER, role: "sales",
      goal: `${goal}（FIX-15 ${label} ${seq}）`,
    } as Parameters<typeof createWorkforceJob>[0]);
    if (!created.ok) throw new Error(`createWorkforceJob(sales) failed: ${JSON.stringify(created)}`);
    jobIds.push(created.jobId);
    return created.jobId;
  }

  const stepOf = (jobId: string, stepKey: string) => db.agentRunStep.findFirstOrThrow({ where: { runId: jobId, stepKey } });
  const jobOf = (jobId: string) => db.agentRun.findUniqueOrThrow({ where: { id: jobId }, select: { status: true, attempts: true, errorCode: true, errorMessage: true, planJson: true, metadata: true, nextAttemptAt: true, completedAt: true, cancelledAt: true } });
  const metaOf = (j: { metadata: unknown }) => (j.metadata ?? {}) as Record<string, unknown>;
  const eventsOf = (jobId: string, eventType: string, stepKey?: string) =>
    db.agentRunEvent.findMany({ where: { runId: jobId, eventType, ...(stepKey ? { payload: { path: ["stepKey"], equals: stepKey } } : {}) }, orderBy: { sequence: "asc" } });
  const cont = (evidenceJson: unknown) => ((evidenceJson ?? {}) as { continuation?: { reason?: string; phase?: string; deadlineCuts?: number } }).continuation;
  const readyForClaim = (jobId: string) => db.agentRun.updateMany({ where: { id: jobId, status: "queued" }, data: { nextAttemptAt: null } });
  async function slice(jobId: string, remainingS: number, maxRounds = 6) {
    await readyForClaim(jobId);
    return processWorkforceJobSlice(jobId, { maxRounds, executionBudget: budgetLeft(remainingS) }) as Promise<Record<string, unknown>>;
  }
  async function sliceWith(jobId: string, budget: Budget, opts: { maxRounds?: number; sliceBudgetMs?: number } = {}) {
    await readyForClaim(jobId);
    return processWorkforceJobSlice(jobId, { maxRounds: opts.maxRounds ?? 6, sliceBudgetMs: opts.sliceBudgetMs, executionBudget: budget }) as Promise<Record<string, unknown>>;
  }
  /**
   * 把本夹具里除 keep 之外还没结束的任务都取消掉：让 processQueuedWorkforceJobs 的候选只剩本段要的，
   * 也让本组织「同时进行中的任务」不撞平台默认上限（10 个；排队中的也算）。
   */
  const parkOthers = (keep: string[] = []) =>
    db.agentRun.updateMany({ where: { orgId: ORG, id: { notIn: keep }, status: { notIn: ["completed", "failed", "cancelled"] } }, data: { status: "cancelled", leaseExpiresAt: null, nextAttemptAt: null, cancelledAt: new Date() } });

  let synthCalls: Array<{ timeoutMs?: number }> = [];
  let synthBehavior: () => string | Promise<string> = () => { throw abortErr(); };
  setWorkforceSynthesisModelForTests(async (input) => {
    synthCalls.push({ timeoutMs: (input as { timeoutMs?: number }).timeoutMs });
    return synthBehavior();
  });
  let planCalls: Array<{ timeoutMs?: number }> = [];
  let planBehavior: () => string | Promise<string> = () => { throw abortErr(); };
  setPlanner?.(async (input) => {
    planCalls.push({ timeoutMs: input.timeoutMs });
    return planBehavior();
  });

  try {
    // —— 1. 认领门槛 ——
    console.log("\n[1 认领门槛]");
    const c1 = await seedPlannerJob("claim-a");
    const c2 = await seedPlannerJob("claim-b");
    const beforeClaim = await Promise.all([c1, c2].map(jobOf));
    const sweep = (await processQueuedWorkforceJobs(5, { executionBudget: budgetLeft(79) })) as Record<string, unknown> & { runIds: string[]; processed: number };
    const ours = [c1, c2].filter((id) => sweep.runIds.includes(id)).length;
    console.log(`  （本次候选 ${sweep.runIds.length} 个，其中本夹具 ${ours} 个）`);
    ok(sweep.processed === 0 && ours === 2 && sweep.skippedForBudget === sweep.runIds.length, "只剩 79 秒：候选（含本夹具两个）一个都不认领，skippedForBudget 等于本次候选数", sweep);
    ok(sweep.deadlineContinuations === 0 && sweep.yieldedContinuations === 0, "没有认领就没有交还", sweep);
    const afterClaim = await Promise.all([c1, c2].map(jobOf));
    ok(afterClaim.every((j, i) => j.status === "queued" && j.attempts === beforeClaim[i].attempts && j.attempts === 0), "两个任务状态（queued）与尝试次数（0）都不变", afterClaim.map((j) => ({ status: j.status, attempts: j.attempts })));
    const claimEvents = await db.agentRunEvent.count({ where: { runId: { in: [c1, c2] }, eventType: "job.claimed" } });
    ok(claimEvents === 0, "没有认领事件", claimEvents);
    await db.agentRunEvent.deleteMany({ where: { runId: { in: [c1, c2] } } });
    await db.agentRun.deleteMany({ where: { id: { in: [c1, c2] } } });

    // —— 2. 开轮门槛（第 0 轮就挡下：没有进展） ——
    console.log("\n[2 开轮门槛]");
    const r2 = await seedTenderJob();
    synthCalls = [];
    const res2 = await slice(r2.jobId, 59);
    const j2 = await jobOf(r2.jobId);
    ok(res2.status === "queued" && res2.deadlineRequeued === true && !res2.yielded, "只剩 59 秒：不开这一轮，时间片标「因截止交还」", res2);
    ok(j2.status === "queued" && j2.attempts === 0 && !j2.errorCode, "任务回到队列，任务尝试次数回到认领前（0），没有错误码", j2);
    const q2 = await eventsOf(r2.jobId, "job.queued");
    const p2 = (q2.at(-1)?.payload ?? {}) as Record<string, unknown>;
    ok(p2.continuation === true && p2.invocationDeadline === true && p2.yielded === false, "交还事件标明是因整次调用的截止（invocationDeadline: true）", p2);
    ok(q2.at(-1)?.title === "整次调用剩余时间不够，交还队列继续", "交还事件标题看得出原因（内部事件，不对用户显示）", q2.at(-1)?.title);
    ok(!JSON.stringify(p2).includes("deadlineAt") && !JSON.stringify(p2).includes("tickBudgetMs"), "交还事件不写时间预算本身");
    ok((await eventsOf(r2.jobId, "job.lease_renewed")).length === 0 && synthCalls.length === 0, "第 0 轮没有开始（没有续租事件，没有调综合）");
    const t8r2 = await stepOf(r2.jobId, "t8_synthesis");
    ok(t8r2.attemptCount === 0 && t8r2.status !== "running" && (await eventsOf(r2.jobId, "job.failed")).length === 0 && (await eventsOf(r2.jobId, "tool.failed")).length === 0, "第 8 步没被认领，没有失败事件", { status: t8r2.status, attemptCount: t8r2.attemptCount });
    // 认领前已有 2 次任务级尝试（例如前面重试过）：一轮都没开始就交还，不清零、也不多算
    await db.agentRun.update({ where: { id: r2.jobId }, data: { attempts: 2 } });
    await slice(r2.jobId, 59);
    ok((await jobOf(r2.jobId)).attempts === 2, "认领前尝试次数为 2：第 0 轮就被挡下交还后仍为 2（没有进展的交还不清零）", (await jobOf(r2.jobId)).attempts);

    // —— 3. t8 被截止中止，下一次调用接着做完 ——
    console.log("\n[3 t8 截止与接续]");
    await parkOthers();
    const r3 = await seedTenderJob();
    synthCalls = [];
    // 发请求 / 等响应头时被中止的形态（SDK 的 APIUserAbortError）
    synthBehavior = () => { throw new APIUserAbortError(); };
    const res3 = await slice(r3.jobId, 100);
    const t8a = await stepOf(r3.jobId, "t8_synthesis");
    const timeout3 = synthCalls[0]?.timeoutMs ?? 0;
    ok(synthCalls.length === 1 && timeout3 > 75 * S && timeout3 <= 85 * S, "剩 100 秒时开始综合：请求超时约 85 秒（只发一次，同一次调用里不重跑）", synthCalls);
    ok(t8a.status === "ready" && t8a.attemptCount === 0 && !t8a.errorCode && !t8a.errorMessage && t8a.completedAt === null, "被截止中止（APIUserAbortError）：这一步回到待执行，尝试次数不变（0），不记错误", { status: t8a.status, attemptCount: t8a.attemptCount, errorCode: t8a.errorCode });
    const c3 = cont(t8a.evidenceJson);
    ok(c3?.reason === "INVOCATION_DEADLINE" && c3?.phase === "deadline_cut" && c3?.deadlineCuts === 1, "步骤 evidenceJson.continuation：INVOCATION_DEADLINE / deadline_cut / 累计 1 次", c3);
    const j3 = await jobOf(r3.jobId);
    ok(res3.yielded === true && j3.status === "queued" && j3.attempts === 0, "任务交还队列，任务尝试次数为 0（走既有的「有让出」交还）", { res3, status: j3.status, attempts: j3.attempts });
    const y3 = await eventsOf(r3.jobId, "tool.yielded", "t8_synthesis");
    const y3p = (y3.at(-1)?.payload ?? {}) as Record<string, unknown>;
    ok(y3.length === 1 && y3p.reason === "INVOCATION_DEADLINE" && y3p.phase === "deadline_cut", "有一条理由为 INVOCATION_DEADLINE、阶段为 deadline_cut 的工具让出事件", y3.map((e) => e.payload));
    ok((await eventsOf(r3.jobId, "tool.failed", "t8_synthesis")).length === 0 && (await eventsOf(r3.jobId, "job.failed")).length === 0, "没有工具失败或任务失败事件");
    synthCalls = [];
    synthBehavior = () => GOOD_SYNTHESIS;
    await slice(r3.jobId, 240);
    const t8b = await stepOf(r3.jobId, "t8_synthesis");
    ok(synthCalls[0]?.timeoutMs === 180 * S, "下一次调用认领时还剩 240 秒：重新发请求，超时 180 秒", synthCalls);
    ok(t8b.status === "completed" && t8b.attemptCount === 1 && (await eventsOf(r3.jobId, "tool.completed", "t8_synthesis")).length === 1, "综合从这一步重新发出请求并完成", { status: t8b.status, attemptCount: t8b.attemptCount });
    ok(cont(t8b.evidenceJson) === undefined, "完成后 evidenceJson 照常改写为完成证据（累计次数随之清掉）", t8b.evidenceJson);
    ok(!["failed", "needs_human"].includes((await jobOf(r3.jobId)).status), "任务继续后面的步骤（没有失败）", (await jobOf(r3.jobId)).status);

    // —— 4. 累计次数跨让出保留、上限 3 次 ——
    console.log("\n[4 累计次数与上限]");
    await parkOthers();
    const r4 = await seedTenderJob();
    synthBehavior = () => { throw abortErr(); };
    const seen: Array<{ phase?: string; cuts?: number; status: string; attemptCount: number }> = [];
    for (const remaining of [100, 100, 70, 100]) {
      synthCalls = [];
      await slice(r4.jobId, remaining);
      const s = await stepOf(r4.jobId, "t8_synthesis");
      const c = cont(s.evidenceJson);
      seen.push({ phase: c?.phase, cuts: c?.deadlineCuts, status: s.status, attemptCount: s.attemptCount });
      if (remaining === 70) ok(synthCalls.length === 0, "剩 70 秒（可用 55 秒）：不发请求");
    }
    ok(
      JSON.stringify(seen.map((x) => [x.phase, x.cuts])) === JSON.stringify([["deadline_cut", 1], ["deadline_cut", 2], ["deadline_skip", 2], ["deadline_cut", 3]]),
      "截断 2 次 → 没发出 1 次（既不计入也不清零）→ 再截断：累计 3",
      seen,
    );
    ok(seen.every((x) => x.status === "ready" && x.attemptCount === 0), "这 4 次都按让出处理：这一步回到待执行、尝试次数不变", seen);
    ok((await eventsOf(r4.jobId, "tool.yielded", "t8_synthesis")).length === 4 && (await eventsOf(r4.jobId, "tool.failed", "t8_synthesis")).length === 0, "4 条工具让出事件、0 条失败事件");
    synthCalls = [];
    await slice(r4.jobId, 100, 1);
    const f1 = await stepOf(r4.jobId, "t8_synthesis");
    ok(f1.status === "ready" && f1.attemptCount === 1 && f1.errorCode === "synthesis_failed" && f1.errorMessage === STEP_REPEATED, "第 4 次截断：按既有失败规则计一次尝试（还剩一次，回到待开始），错误信息写明此前已至少 3 次被中断", { status: f1.status, attemptCount: f1.attemptCount, errorCode: f1.errorCode, errorMessage: f1.errorMessage });
    ok(cont(f1.evidenceJson)?.deadlineCuts === 3, "按失败计次之后累计次数保持 3", cont(f1.evidenceJson));
    const failedEv = await eventsOf(r4.jobId, "tool.failed", "t8_synthesis");
    ok(failedEv.length === 1 && (failedEv[0].payload as { errorCode?: string }).errorCode === "synthesis_failed", "写一条 tool.failed（错误码 synthesis_failed）", failedEv.map((e) => e.payload));
    await slice(r4.jobId, 100, 1);
    const f2 = await stepOf(r4.jobId, "t8_synthesis");
    ok(f2.status === "failed" && f2.attemptCount === 2 && f2.errorCode === "synthesis_failed" && f2.errorMessage === STEP_REPEATED, "第 5 次截断仍按失败计次：尝试用尽，这一步失败", { status: f2.status, attemptCount: f2.attemptCount, errorCode: f2.errorCode });
    synthBehavior = () => GOOD_SYNTHESIS;
    await slice(r4.jobId, 240);
    const f3 = await stepOf(r4.jobId, "t8_synthesis");
    const f3out = (f3.outputJson ?? {}) as Record<string, unknown>;
    ok(f3.status === "skipped" && f3out.synthesisNotGenerated === true && f3.errorCode === "synthesis_failed", "FIX-20 协调：以 INVOCATION_DEADLINE_REPEATED 失败的第 8 步归为 synthesis_failed，照样降级为「已跳过」", { status: f3.status, errorCode: f3.errorCode, out: f3out });
    ok(cont(f3.evidenceJson)?.deadlineCuts === 3, "降级不动 evidenceJson：留着最后一次让出的记录（累计 3 次），读模型不读这一列", cont(f3.evidenceJson));

    // —— 4b. 截止是否起作用在开工时就定下 ——
    console.log("\n[4b 开工时定下]");
    await parkOthers();
    const r4b = await seedTenderJob();
    const B4b = budgetLeft(230);
    synthBehavior = () => {
      B4b.deadlineAt = Date.now() + 100 * S; // 模拟这次请求已经用掉 130 秒
      throw abortErr();
    };
    await sliceWith(r4b.jobId, B4b, { maxRounds: 1 });
    const t8c = await stepOf(r4b.jobId, "t8_synthesis");
    ok(t8c.status === "ready" && t8c.attemptCount === 1 && t8c.errorCode === "synthesis_failed" && (t8c.errorMessage ?? "").startsWith("SYNTHESIS_MODEL_FAILED") && (await eventsOf(r4b.jobId, "tool.yielded", "t8_synthesis")).length === 0, "剩 230 秒开工（180 秒上限起作用）、中止时只剩 100 秒：仍按失败计一次尝试，不按截断记", { status: t8c.status, attemptCount: t8c.attemptCount, errorCode: t8c.errorCode, errorMessage: t8c.errorMessage });

    // —— 5. 规划被截止中止 ——
    console.log("\n[5 规划截止]");
    await parkOthers();
    ok(!!setPlanner, "planner.ts 有仅测试用的注入口");
    const r5 = await seedPlannerJob("planner");
    planCalls = [];
    planBehavior = async () => {
      // 规划进行中，别处往 metadata 里写了一个键：交还时要合并，不能拿认领时的读数整份盖掉
      const cur = await db.agentRun.findUniqueOrThrow({ where: { id: r5 }, select: { metadata: true } });
      await db.agentRun.update({ where: { id: r5 }, data: { metadata: { ...((cur.metadata ?? {}) as Record<string, unknown>), fix15OtherWriter: "kept" } } });
      throw abortErr();
    };
    const res5 = await slice(r5, 70);
    const j5 = await jobOf(r5);
    const t5 = planCalls[0]?.timeoutMs ?? 0;
    ok(planCalls.length === 1 && t5 > 45 * S && t5 <= 55 * S, "剩 70 秒时规划：请求超时约 55 秒", planCalls);
    ok(res5.status === "queued" && res5.deadlineRequeued === true, "时间片标「因截止交还」", res5);
    ok(j5.status === "queued" && j5.attempts === 0 && j5.planJson === null && !j5.errorCode, "任务回到队列、尝试次数回到认领前（0）、没有计划、不记失败", { status: j5.status, attempts: j5.attempts, planJson: j5.planJson, errorCode: j5.errorCode });
    ok(projectJobStatus({ ...j5, planJson: j5.planJson as never }, []) === "QUEUED", "任务列表把它投影为「排队中」（与尚未开始的任务相同）");
    ok((await db.agentRunStep.count({ where: { runId: r5 } })) === 0, "没有写入步骤");
    ok(metaOf(j5).plannerDeadlineCuts === 1, "metadata.plannerDeadlineCuts 随这次交还写入：1", j5.metadata);
    ok(metaOf(j5).fix15OtherWriter === "kept", "交还时在防栅栏写入里重读 metadata 合并：规划期间别处写入的键保留", j5.metadata);
    const q5 = (await eventsOf(r5, "job.queued")).at(-1);
    const q5p = q5?.payload as Record<string, unknown> | undefined;
    ok(q5p?.invocationDeadline === true && q5p?.continuation === true && q5?.title === "整次调用剩余时间不够，交还队列继续", "交还事件标明是因整次调用的截止", q5);
    ok((await eventsOf(r5, "job.failed")).length === 0, "没有任务失败事件");
    const goalKept = metaOf(j5).goal;
    ok(typeof goalKept === "string" && goalKept.includes("FIX-15 planner"), "既有键保留", goalKept);
    planBehavior = () => { throw abortErr(); };
    planCalls = [];
    await slice(r5, 50);
    const j5b = await jobOf(r5);
    ok(planCalls.length === 0 && j5b.status === "queued" && j5b.attempts === 0 && metaOf(j5b).plannerDeadlineCuts === 1, "剩 50 秒：不发规划请求，任务交还队列、尝试次数回到认领前；没发出不计次数", { planCalls, status: j5b.status, attempts: j5b.attempts, meta: j5b.metadata });
    await slice(r5, 70);
    await slice(r5, 70);
    const j5c = await jobOf(r5);
    ok(metaOf(j5c).plannerDeadlineCuts === 3 && j5c.status === "queued" && j5c.attempts === 0, "累计 3 次被截止：仍按交还队列处理", { meta: j5c.metadata, status: j5c.status, attempts: j5c.attempts });
    const before4 = Date.now();
    await slice(r5, 70);
    const j5d = await jobOf(r5);
    ok(j5d.status === "queued" && j5d.attempts === 1 && j5d.errorCode === "model_failed" && (j5d.errorMessage ?? "").startsWith("INVOCATION_DEADLINE_REPEATED: 规划") && !!j5d.nextAttemptAt && j5d.nextAttemptAt.getTime() >= before4 + 10 * S, "满 3 次后再被截止：走既有任务级重试（尝试次数累计、退避；错误信息说规划）", { status: j5d.status, attempts: j5d.attempts, errorCode: j5d.errorCode, errorMessage: j5d.errorMessage, nextAttemptAt: j5d.nextAttemptAt });
    // 认领前已有 2 次任务级尝试：被截止 / 没发出交还都不清零
    await parkOthers();
    const r5e = await seedPlannerJob("planner-prior");
    // 前面重试过：任务级尝试 2 次、留着 model_failed
    await db.agentRun.update({ where: { id: r5e }, data: { attempts: 2, errorCode: "model_failed", errorMessage: "Planner model returned no JSON" } });
    await slice(r5e, 70);
    const j5e1 = await jobOf(r5e);
    const a1 = j5e1.attempts;
    await slice(r5e, 50);
    const a2 = (await jobOf(r5e)).attempts;
    ok(a1 === 2 && a2 === 2, "认领前尝试次数为 2：被截止中止、没发出两种交还后都仍为 2（不清零、不多算）", { a1, a2 });
    ok(j5e1.errorCode === "model_failed" && projectJobStatus({ ...j5e1, planJson: j5e1.planJson as never }, []) === "WORKING", "此前有过任务级重试（尝试次数 2、带错误码）：规划被截止交还后照既有投影显示为「进行中」", { errorCode: j5e1.errorCode, attempts: j5e1.attempts });

    // —— 5b. 规划的请求次数有上限 ——
    console.log("\n[5b 规划次数上限]");
    await parkOthers();
    async function driveUntilFailed(jobId: string, next: (attempts: number, i: number) => { remaining: number; behavior: () => string | Promise<string> }, limit = 40) {
      const trace: string[] = [];
      let lowest = Number.POSITIVE_INFINITY;
      for (let i = 0; i < limit; i++) {
        const before = (await jobOf(jobId)).attempts;
        const step = next(before, i);
        planBehavior = step.behavior;
        await slice(jobId, step.remaining);
        const after = await jobOf(jobId);
        lowest = Math.min(lowest, after.attempts);
        trace.push(`${step.remaining}s→${after.attempts}`);
        if (after.status === "failed") return { status: after.status, trace, lowest };
      }
      return { status: (await jobOf(jobId)).status, trace, lowest };
    }
    await parkOthers();
    const cutAll = await seedPlannerJob("cut-all");
    planCalls = [];
    const rAll = await driveUntilFailed(cutAll, () => ({ remaining: 70, behavior: () => { throw abortErr(); } }));
    ok(rAll.status === "failed" && planCalls.length === 8, "规划每次都被截止中止：截断 3 次 + 任务级重试 5 次 = 8 次规划请求后失败", { calls: planCalls.length, ...rAll });
    await parkOthers();
    const mixed = await seedPlannerJob("mixed");
    planCalls = [];
    // 普通失败（输出不合格）直到任务尝试次数到 4，再换成被截止中止（参照安全审查的 planner-mixed 实验）
    const rMixed = await driveUntilFailed(mixed, (attempts) => (attempts >= 4 ? { remaining: 70, behavior: () => { throw abortErr(); } } : { remaining: 240, behavior: () => "no json here" }));
    ok(rMixed.status === "failed" && planCalls.length <= 8, "普通失败与截断交替：规划请求最多 8 次就失败（截断不把尝试次数清零）", { calls: planCalls.length, ...rMixed });
    await parkOthers();
    const alt = await seedPlannerJob("skip-cut");
    await db.agentRun.update({ where: { id: alt }, data: { attempts: 3 } });
    planCalls = [];
    const rAlt = await driveUntilFailed(alt, (_a, i) => (i % 2 === 0 ? { remaining: 50, behavior: () => { throw abortErr(); } } : { remaining: 70, behavior: () => { throw abortErr(); } }));
    ok(rAlt.status === "failed" && rAlt.lowest >= 3 && planCalls.length <= 5, "认领前已有 3 次尝试、截断与没发出交替：尝试次数从不回跳到 3 以下，规划请求最多 3 + 2 = 5 次", { calls: planCalls.length, ...rAlt });
    planBehavior = () => { throw abortErr(); };

    // —— 6. 核验：时间不够不发复核请求 ——
    console.log("\n[6 核验]");
    await parkOthers();
    ok(!!setVerifier, "verifier.ts 有仅测试用的注入口");
    let verifyCalls: Array<{ timeoutMs?: number }> = [];
    const verifierStub: ModelSeam = async (input) => {
      verifyCalls.push({ timeoutMs: input.timeoutMs });
      return JSON.stringify({ verdict: "PASS", summary: "模型复核通过（fixture）", satisfiedCriteria: ["c1"], unsatisfiedCriteria: [], evidenceReferences: [], repairInstructions: [] });
    };
    setVerifier?.(verifierStub);
    const judgementPlan = {
      objective: "核验需要模型判断的完成标准（fixture）",
      summary: "fixture",
      assumptions: [],
      missingInformation: [],
      needsClarification: false,
      completionCriteria: [{ id: "c1", description: "最终报告明确完成项与未完成项", verificationType: "model_judgement" }],
      steps: [],
    };
    async function seedVerifying(label: string, status: "verifying" | "executing" = "verifying") {
      const id = await seedPlannerJob(label);
      await db.agentRun.update({ where: { id }, data: { planJson: judgementPlan as object, status } });
      return id;
    }
    const v1 = await seedVerifying("verify-30s");
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v1, userId: OWNER, role: "sales", maxRounds: 1, executionBudget: budgetLeft(30) } as Parameters<typeof processAgentRuntimeV2Run>[0]);
    const v1run = await jobOf(v1);
    const v1ver = await db.agentRunVerification.findMany({ where: { runId: v1 } });
    ok(verifyCalls.length === 0, "剩 30 秒时需要模型复核（运行处在「核验中」）：不发复核请求", verifyCalls);
    ok(v1run.status === "completed" && v1ver.length === 1 && v1ver[0].verdict === "PASS" && (v1ver[0].summary ?? "").startsWith("确定性检查通过"), "按确定性核验的结论收尾（不交还队列、不重新核验、不记失败）", { status: v1run.status, ver: v1ver.map((v) => ({ verdict: v.verdict, summary: v.summary })) });
    const v1b = await seedVerifying("verify-30s-ready", "executing");
    verifyCalls = [];
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v1b, userId: OWNER, role: "sales", maxRounds: 1, executionBudget: budgetLeft(30) } as Parameters<typeof processAgentRuntimeV2Run>[0]);
    ok(verifyCalls.length === 0 && (await jobOf(v1b)).status === "completed", "剩 30 秒、最后一步刚做完（ready_for_verification 那一处核验）：同样不发复核请求，按确定性结论完成", { verifyCalls, status: (await jobOf(v1b)).status });
    const v2 = await seedVerifying("verify-240s");
    verifyCalls = [];
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v2, userId: OWNER, role: "sales", maxRounds: 1, executionBudget: budgetLeft(240) } as Parameters<typeof processAgentRuntimeV2Run>[0]);
    ok(verifyCalls.length === 1 && verifyCalls[0].timeoutMs === 60 * S, "剩 240 秒：照常发复核请求，超时 60 秒", verifyCalls);
    const v3 = await seedVerifying("verify-nobudget");
    verifyCalls = [];
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v3, userId: OWNER, role: "sales", maxRounds: 1 });
    ok(verifyCalls.length === 1 && verifyCalls[0].timeoutMs === undefined, "不带时间预算：复核请求不带超时（与以前相同）", verifyCalls);
    // 真实路径（不装注入口）：模型服务一直不回 → 本方约 12 秒时中止 → 按确定性结论
    setVerifier?.(null);
    const v4 = await seedVerifying("verify-real");
    fake.setMode("hang");
    const v4start = Date.now();
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v4, userId: OWNER, role: "sales", maxRounds: 1, executionBudget: realPathBudget() } as Parameters<typeof processAgentRuntimeV2Run>[0]);
    fake.setMode("reject");
    await sleep(300);
    const v4req = fake.requests.find((r) => r.receivedAt >= v4start && r.body.includes("Agent Runtime Verifier"));
    const v4held = v4req && v4req.clientClosedAt !== null ? v4req.clientClosedAt - v4req.receivedAt : null;
    ok(!!v4req && v4req.serverEndedAt === null && v4held !== null && v4held > 9 * S && v4held < 13.5 * S, "核验真实路径：复核请求发到了模型服务，由本方在约 12 秒时中止", v4req && { held: v4held, serverEndedAt: v4req.serverEndedAt });
    ok((await jobOf(v4)).status === "completed", "被中止后按确定性结论完成", (await jobOf(v4)).status);
    setVerifier?.(verifierStub);

    // —— 7. 风险分析旧分支 ——
    console.log("\n[7 风险旧分支]");
    await parkOthers();
    let riskCalls: Array<{ timeoutMs?: number }> = [];
    const riskBehavior: () => string | Promise<string> = () => { throw abortErr(); };
    setTenderRiskModelForTests(async (input) => {
      riskCalls.push({ timeoutMs: (input as { timeoutMs?: number }).timeoutMs });
      return riskBehavior();
    });
    const r7 = await seedRiskLegacyJob();
    riskCalls = [];
    const res7 = await slice(r7.jobId, 100);
    const t5a = await stepOf(r7.jobId, "t5_risk_analysis");
    const rt = riskCalls[0]?.timeoutMs ?? 0;
    ok(riskCalls.length === 1 && rt > 75 * S && rt <= 85 * S, "剩 100 秒时做风险旧分支：请求超时约 85 秒，不超过「剩余 − 15 秒」", riskCalls);
    ok(t5a.status === "ready" && t5a.attemptCount === 0 && !t5a.errorCode && cont(t5a.evidenceJson)?.reason === "INVOCATION_DEADLINE" && cont(t5a.evidenceJson)?.phase === "deadline_cut", "被截止中止：这一步回到待执行、尝试次数不变，记 INVOCATION_DEADLINE / deadline_cut", { status: t5a.status, attemptCount: t5a.attemptCount, errorCode: t5a.errorCode, cont: cont(t5a.evidenceJson) });
    const y7 = await eventsOf(r7.jobId, "tool.yielded", "t5_risk_analysis");
    ok(res7.yielded === true && y7.length === 1 && (y7[0].payload as Record<string, unknown>).phase === "deadline_cut" && (await jobOf(r7.jobId)).attempts === 0, "有一条 deadline_cut 的工具让出事件，任务交还队列", { res7, ev: y7.map((e) => e.payload) });
    riskCalls = [];
    await slice(r7.jobId, 70);
    const t5b = await stepOf(r7.jobId, "t5_risk_analysis");
    ok(riskCalls.length === 0 && t5b.status === "ready" && t5b.attemptCount === 0 && cont(t5b.evidenceJson)?.phase === "deadline_skip" && cont(t5b.evidenceJson)?.deadlineCuts === 1, "剩 70 秒：不发风险分析请求，阶段 deadline_skip，累计次数不变", { riskCalls, cont: cont(t5b.evidenceJson) });
    riskCalls = [];
    await slice(r7.jobId, 230, 1);
    const t5c = await stepOf(r7.jobId, "t5_risk_analysis");
    ok(riskCalls[0]?.timeoutMs === 180 * S && t5c.status === "ready" && t5c.attemptCount === 1 && t5c.errorCode === "tool_failed" && (t5c.errorMessage ?? "").startsWith("MODEL_FAILED"), "剩 230 秒：超时 180 秒，180 秒上限到点被中止按失败计一次尝试", { riskCalls, status: t5c.status, attemptCount: t5c.attemptCount, errorCode: t5c.errorCode, errorMessage: t5c.errorMessage });
    // 真实路径（不装注入口）
    setTenderRiskModelForTests(null);
    await parkOthers();
    const r7r = await seedRiskLegacyJob();
    fake.setMode("hang");
    const r7start = Date.now();
    await sliceWith(r7r.jobId, realPathBudget());
    fake.setMode("reject");
    await sleep(300);
    const t5r = await stepOf(r7r.jobId, "t5_risk_analysis");
    const r7req = fake.requests.find((r) => r.receivedAt >= r7start && r.body.includes("投标风险分析执行器"));
    const r7held = r7req && r7req.clientClosedAt !== null ? r7req.clientClosedAt - r7req.receivedAt : null;
    ok(!!r7req && r7req.serverEndedAt === null && r7held !== null && r7held > 8 * S && r7held < 13.5 * S, "风险旧分支真实路径：请求发到了模型服务，由本方在约 12 秒时中止", r7req && { held: r7held, serverEndedAt: r7req.serverEndedAt });
    ok(t5r.status === "ready" && t5r.attemptCount === 0 && cont(t5r.evidenceJson)?.phase === "deadline_cut", "被中止后按截断让出（不按失败计）", { status: t5r.status, attemptCount: t5r.attemptCount, cont: cont(t5r.evidenceJson), errorMessage: t5r.errorMessage });

    // 停下时的说法（Y6）：同一步累计截断 3 次后再被截止、尝试用尽 → 任务停下，
    // 分析记录写的停止原因（项目卡片「AI 分析未完成」那句、失败通知都用它）说「单次调用超时」
    await parkOthers();
    setTenderRiskModelForTests(async () => { throw abortErr(); });
    const r7s = await seedRiskLegacyJob();
    await db.agentRunStep.updateMany({
      where: { runId: r7s.jobId, stepKey: "t5_risk_analysis" },
      data: { status: "ready", attemptCount: 1, errorCode: "tool_failed", errorMessage: "MODEL_FAILED: 风险分析模型调用失败（fixture）", evidenceJson: { continuation: { reason: "INVOCATION_DEADLINE", phase: "deadline_cut", ticks: null, deadlineCuts: 3 } } },
    });
    for (let i = 0; i < 3 && !["needs_human", "failed"].includes((await jobOf(r7s.jobId)).status); i++) await slice(r7s.jobId, 100);
    const t5s = await stepOf(r7s.jobId, "t5_risk_analysis");
    const j7s = await jobOf(r7s.jobId);
    const run7s = await db.tenderAnalysisRun.findUniqueOrThrow({ where: { id: r7s.analysisRunId }, select: { status: true, errorMessageSanitized: true } });
    const card7s = await getTenderWorkforceAnalysisStatus({ orgId: ORG, projectId: r7s.projectId });
    const notes7s = await db.notification.findMany({ where: { orgId: ORG, entityId: r7s.analysisRunId }, select: { summary: true } });
    ok(t5s.status === "failed" && (t5s.errorMessage ?? "").startsWith("INVOCATION_DEADLINE_REPEATED") && ["needs_human", "failed"].includes(j7s.status), "第 5 步累计截断 3 次后又被截止、尝试用尽：这一步失败，任务停下", { step: t5s.status, msg: t5s.errorMessage, job: j7s.status });
    ok((run7s.errorMessageSanitized ?? "").includes("单次调用超时") && !(run7s.errorMessageSanitized ?? "").includes("INVOCATION_DEADLINE"), "分析记录的停止原因说「单次调用超时」、不带错误原文", run7s);
    ok((card7s.latestAnalysisRun as { failureReason?: string } | null)?.failureReason?.includes("单次调用超时") === true, "项目卡片「AI 分析未完成」那句说「单次调用超时」", card7s.latestAnalysisRun);
    ok(notes7s.length > 0 && notes7s.every((n) => (n.summary ?? "").includes("单次调用超时")), "失败通知说「单次调用超时」", notes7s);
    setTenderRiskModelForTests(null);

    // —— 8. 时间流逝 ——
    console.log("\n[8 时间流逝]");
    // G1：批内第一个任务用掉时间后第二个不认领；第一个的规划截止交还计入「因截止交还」，不混入让出
    const g1a = await seedPlannerJob("g1a");
    const g1b = await seedPlannerJob("g1b");
    await parkOthers([g1a, g1b]);
    const B1 = budgetLeft(100);
    planCalls = [];
    planBehavior = () => {
      B1.deadlineAt = Date.now() + 70 * S; // 模拟这次规划用掉了 30 秒
      throw abortErr();
    };
    const g1 = (await processQueuedWorkforceJobs(5, { executionBudget: B1 })) as Record<string, unknown> & { runIds: string[]; processed: number };
    ok(g1.runIds[0] === g1a && g1.processed === 1 && planCalls.length === 1 && g1.skippedForBudget === g1.runIds.length - 1 && (g1.skippedForBudget as number) >= 1, "第一个任务认领、规划被截止交还后只剩 70 秒：其后的候选都不认领", { g1, calls: planCalls.length });
    ok(g1.deadlineContinuations === 1 && g1.yieldedContinuations === 0, "规划截止交还计入 deadlineContinuations，不计入 yieldedContinuations", g1);
    ok((await jobOf(g1b)).attempts === 0 && (await db.agentRunEvent.count({ where: { runId: g1b, eventType: "job.claimed" } })) === 0, "第二个任务原样留在队列里", (await jobOf(g1b)));
    ok(!!toTriggerInput && shouldFire({ ...(toTriggerInput?.(g1 as never) ?? {}), depth: 0, env: TRIGGER_ENV }), "这一批（没有让出、留下了工作）按路由同一个判定安排链式自触发");
    await parkOthers();
    // G2：第 0 轮做完综合后只剩 59 秒 → 第 1 轮不开；这一时间片有进展，任务尝试次数照旧置 0
    const g2 = await seedTenderJob();
    await db.agentRun.update({ where: { id: g2.jobId }, data: { attempts: 2 } });
    const B2 = budgetLeft(240);
    synthBehavior = () => {
      B2.deadlineAt = Date.now() + 59 * S; // 模拟综合用掉了 181 秒
      return GOOD_SYNTHESIS;
    };
    const g2r = await sliceWith(g2.jobId, B2);
    const g2t8 = await stepOf(g2.jobId, "t8_synthesis");
    const g2t9 = await stepOf(g2.jobId, "t9_finalize_analysis");
    ok(g2t8.status === "completed" && g2r.deadlineRequeued === true && !["completed", "running"].includes(g2t9.status), "第 0 轮综合完成，第 1 轮因只剩 59 秒不开（t9 没跑），时间片标因截止交还", { g2r, t8: g2t8.status, t9: g2t9.status });
    ok((await jobOf(g2.jobId)).attempts === 0, "这一时间片跑过一轮（有进展）：任务尝试次数照旧置 0", (await jobOf(g2.jobId)).attempts);
    // 规划成功写了计划、第 0 轮之前只剩 59 秒（Y5，抓 M28）：写过计划就算有进展，任务尝试次数置 0
    await parkOthers();
    const g4 = await seedPlannerJob("golden-plan", GOLDEN_GOAL);
    await db.agentRun.update({ where: { id: g4 }, data: { attempts: 2 } });
    const g4r = await slice(g4, 59);
    const j4 = await jobOf(g4);
    ok(j4.planJson !== null && g4r.deadlineRequeued === true && (await eventsOf(g4, "job.lease_renewed")).length === 0, "规划（确定性模板，不调模型）写了计划，第 0 轮因只剩 59 秒不开", { g4r, hasPlan: j4.planJson !== null });
    ok(j4.attempts === 0, "这一时间片写过计划（有进展）：任务尝试次数置 0（不是回到认领前的 2）", j4.attempts);
    // 时间片 45 秒用满（这里用 2 秒的时间片预算模拟）时剩余也不足 60 秒：仍按「因截止交还」计，留下的工作接着跑
    await parkOthers();
    const g3 = await seedTenderJob();
    const B3 = budgetLeft(240);
    synthBehavior = async () => {
      await sleep(2_100);
      B3.deadlineAt = Date.now() + 50 * S;
      return GOOD_SYNTHESIS;
    };
    const g3r = await sliceWith(g3.jobId, B3, { sliceBudgetMs: 2_000 });
    ok((await stepOf(g3.jobId, "t8_synthesis")).status === "completed" && g3r.deadlineRequeued === true, "第 0 轮综合在时间片预算用满时返回、整次调用也只剩 50 秒：时间片标因截止交还", g3r);
    ok(!!toTriggerInput && shouldFire({ ...(toTriggerInput?.({ yieldedContinuations: 0, skippedForBudget: 0, deadlineContinuations: g3r.deadlineRequeued === true ? 1 : 0 }) ?? {}), depth: 0, env: TRIGGER_ENV }), "队列只剩这一个任务时，自触发判定为需要（不等下一次定时触发）");

    // —— 9. 规划交还带防栅栏 ——
    console.log("\n[9 防栅栏]");
    await parkOthers();
    const p9 = await seedPlannerJob("fence");
    planBehavior = async () => {
      await db.agentRun.update({ where: { id: p9 }, data: { leaseExpiresAt: new Date(Date.now() + 999_000) } }); // 别的 worker 接管
      throw abortErr();
    };
    const r9 = await slice(p9, 70);
    const j9 = await jobOf(p9);
    ok(r9.lostLease === true && metaOf(j9).plannerDeadlineCuts === undefined, "租约被接管：交还写不进去，plannerDeadlineCuts 不落库", { r9, meta: j9.metadata });
    planBehavior = () => { throw abortErr(); };

    // —— 收尾：没有任何一处绕过注入口 ——
    const unexpected = fake.requests.filter((r) => r.mode === "reject");
    ok(unexpected.length === 0, "除 [6] [7] 两次真实路径外，没有任何模型请求绕过注入口（假服务没收到别的请求）", unexpected.map((r) => r.body.slice(0, 80)));
  } finally {
    setWorkforceSynthesisModelForTests(null);
    setPlanner?.(null);
    setVerifier?.(null);
    setTenderRiskModelForTests(null);
    await db.notification.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.tenderExtractedRequirement.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.tenderAnalysisRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentRunEvent.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
    await db.agentRunVerification.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
    await db.agentRunStep.deleteMany({ where: { runId: { in: jobIds } } }).catch(() => undefined);
    await db.capabilityQuotaReservation.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.agentSession.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => undefined);
    await db.organizationMember.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.organization.deleteMany({ where: { id: ORG } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: [OWNER, LEAD] } } }).catch(() => undefined);
    await db.$disconnect();
    await fake.close();
  }
  console.log(`\nFIX-15 invocation deadline DB: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
