/**
 * FIX-15 数字员工的一次调用守住整次调用的截止时间——真实 DB（隔离库）端到端
 *
 * 用 `executionBudget.deadlineAt = Date.now() + N` 造出「临近截止」，用真处理器驱动：
 *   [1 认领门槛]   只剩 79 秒：一个都不认领，状态、尝试次数、事件都不变，计 skippedForBudget
 *   [2 开轮门槛]   只剩 59 秒：不开这一轮，交还队列（尝试次数 0），交还事件标明 invocationDeadline
 *   [3 t8 截止]    剩 100 秒时综合汇总被中止 → 这一步回到待执行、尝试次数不变、任务交还队列；
 *                  下一次调用（剩 240 秒）接着做完
 *   [4 累计次数]   截断 2 次 → 没发出 1 次 → 再截断 = 3（仍让出）；第 4、5 次按失败计次
 *                  （INVOCATION_DEADLINE_REPEATED → synthesis_failed），之后 FIX-20 照样降级为「已跳过」
 *   [5 规划截止]   剩 70 秒时规划被中止 → 交还队列、没有计划与步骤、plannerDeadlineCuts 随交还写入；
 *                  剩 50 秒不发；满 3 次后再被截止走任务级重试
 *   [6 核验]       剩 30 秒需要模型复核 → 不发复核请求，按确定性结论完成
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不调模型（综合汇总 / 规划 / 核验走 NODE_ENV=test 的注入口）、零出站。
 */
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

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
/** 整次调用还剩 remainingS 秒（预算本身 240 秒，与生产相同） */
const budgetLeft = (remainingS: number) => ({ deadlineAt: Date.now() + remainingS * S, tickBudgetMs: TICK });
const abortErr = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
const GOOD_SYNTHESIS = JSON.stringify({ summary: "本项目为室内旗帜采购：要求已逐条提取（fixture）。", conclusions: ["强制要求已识别"], evidenceRefs: ["t3_analyze_package_v2"] });

async function main() {
  // 零外部依赖：不调真模型、不跑外部情报、不推 Muse
  delete process.env.OPENAI_API_KEY;
  // 万一有一处没走注入口：请求只会打到本机关着的端口，不出本机
  process.env.OPENAI_BASE_URL = "http://127.0.0.1:9/v1";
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
  // 必须走 alias 路径：执行器以 "@/lib/workforce-runtime/synthesis" 加载，相对路径会得到第二个模块实例
  const { setWorkforceSynthesisModelForTests } = await import("@/lib/workforce-runtime/synthesis");
  const plannerMod = (await import("@/lib/agent-runtime-v2/planner")) as unknown as Record<string, unknown>;
  const verifierMod = (await import("@/lib/agent-runtime-v2/verifier")) as unknown as Record<string, unknown>;
  const { processAgentRuntimeV2Run } = await import("@/lib/agent-runtime-v2/process");
  const { buildTenderDeterministicPlan } = await import("@/lib/tender-workforce/deterministic-plan");
  const { tenderWorkforceDeterministicTools, TENDER_CANONICAL_V2_MARKER, TENDER_SEMANTIC_ENGINE_V2 } = await import("@/lib/tender-workforce/tools");
  const { buildWorkforceTenderIdempotencyKey, TENDER_WORKFORCE_ANALYSIS_VERSION } = await import("@/lib/tender-workforce/analysis-run-service");
  const { buildTenderAnalysisGoal } = await import("@/lib/tender-workforce/trigger-service");

  type ModelSeam = ((input: { systemPrompt: string; userPrompt: string; timeoutMs?: number }) => Promise<string>) | null;
  const setPlanner = typeof plannerMod.setRuntimeV2PlannerModelForTests === "function" ? (plannerMod.setRuntimeV2PlannerModelForTests as (fn: ModelSeam) => void) : null;
  const setVerifier = typeof verifierMod.setRuntimeV2VerifierModelForTests === "function" ? (verifierMod.setRuntimeV2VerifierModelForTests as (fn: ModelSeam) => void) : null;

  console.log("FIX-15 invocation deadline — isolated DB");
  const fx = await seedWorkforceFixture("idl");
  const ORG = fx.orgId;
  const OWNER = fx.ownerUserId;
  const LEAD = fx.approverUserId;
  const projectIds: string[] = [];
  const jobIds: string[] = [];
  let seq = 0;

  /** 预置一个招投标确定性计划 Job：t1–t7 已完成（交接数据齐全）、t8 / t9 待开始 */
  async function seedTenderJob() {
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
      if (["t8_synthesis", "t9_finalize_analysis"].includes(s.stepKey)) continue;
      const business: Record<string, unknown> = { ...manifest, summary: `${s.title}（fixture）已完成` };
      if (s.stepKey === "t3_analyze_package_v2") Object.assign(business, { [TENDER_CANONICAL_V2_MARKER]: true, semanticEngine: TENDER_SEMANTIC_ENGINE_V2, canonicalPersisted: true });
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

  /** 需要模型规划的销售 Job（没有计划） */
  async function seedPlannerJob(label: string) {
    seq += 1;
    const created = await createWorkforceJob({
      workDomain: "sales", orgId: ORG, userId: OWNER, role: "sales",
      goal: `请整理本季度客户回款情况并写一份简短说明（FIX-15 ${label} ${seq}）`,
    } as Parameters<typeof createWorkforceJob>[0]);
    if (!created.ok) throw new Error(`createWorkforceJob(sales) failed: ${JSON.stringify(created)}`);
    jobIds.push(created.jobId);
    return created.jobId;
  }

  const stepOf = (jobId: string, stepKey: string) => db.agentRunStep.findFirstOrThrow({ where: { runId: jobId, stepKey } });
  const jobOf = (jobId: string) => db.agentRun.findUniqueOrThrow({ where: { id: jobId }, select: { status: true, attempts: true, errorCode: true, errorMessage: true, planJson: true, metadata: true, nextAttemptAt: true } });
  const eventsOf = (jobId: string, eventType: string, stepKey?: string) =>
    db.agentRunEvent.findMany({ where: { runId: jobId, eventType, ...(stepKey ? { payload: { path: ["stepKey"], equals: stepKey } } : {}) }, orderBy: { sequence: "asc" } });
  const cont = (evidenceJson: unknown) => ((evidenceJson ?? {}) as { continuation?: { reason?: string; phase?: string; deadlineCuts?: number } }).continuation;
  async function slice(jobId: string, remainingS: number, maxRounds = 6) {
    await db.agentRun.updateMany({ where: { id: jobId, status: "queued" }, data: { nextAttemptAt: null } });
    return processWorkforceJobSlice(jobId, { maxRounds, executionBudget: budgetLeft(remainingS) }) as Promise<Record<string, unknown>>;
  }

  let synthCalls: Array<{ timeoutMs?: number }> = [];
  let synthBehavior: () => string = () => { throw abortErr(); };
  setWorkforceSynthesisModelForTests(async (input) => {
    synthCalls.push({ timeoutMs: (input as { timeoutMs?: number }).timeoutMs });
    return synthBehavior();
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
    ok(sweep.processed === 0 && sweep.skippedForBudget === sweep.runIds.length && (sweep.skippedForBudget as number) >= ours, "只剩 79 秒：候选一个都不认领，skippedForBudget 等于本次候选数", sweep);
    if (ours === 2) ok((sweep.skippedForBudget as number) >= 2, "本夹具两个任务都在候选里：「因时间不足未认领」至少为 2", { ours, skipped: sweep.skippedForBudget });
    ok(sweep.deadlineContinuations === 0 && sweep.yieldedContinuations === 0, "没有认领就没有交还", sweep);
    const afterClaim = await Promise.all([c1, c2].map(jobOf));
    ok(afterClaim.every((j, i) => j.status === "queued" && j.attempts === beforeClaim[i].attempts && j.attempts === 0), "两个任务状态（queued）与尝试次数（0）都不变", afterClaim.map((j) => ({ status: j.status, attempts: j.attempts })));
    const claimEvents = await db.agentRunEvent.count({ where: { runId: { in: [c1, c2] }, eventType: "job.claimed" } });
    ok(claimEvents === 0, "没有认领事件", claimEvents);
    await db.agentRunEvent.deleteMany({ where: { runId: { in: [c1, c2] } } });
    await db.agentRun.deleteMany({ where: { id: { in: [c1, c2] } } });

    // —— 2. 开轮门槛 ——
    console.log("\n[2 开轮门槛]");
    const r2 = await seedTenderJob();
    synthCalls = [];
    const res2 = await slice(r2.jobId, 59);
    const j2 = await jobOf(r2.jobId);
    ok(res2.status === "queued" && res2.deadlineRequeued === true && !res2.yielded, "只剩 59 秒：不开这一轮，时间片标「因截止交还」", res2);
    ok(j2.status === "queued" && j2.attempts === 0 && !j2.errorCode, "任务回到队列，任务尝试次数为 0，没有错误码", j2);
    const q2 = await eventsOf(r2.jobId, "job.queued");
    const p2 = (q2.at(-1)?.payload ?? {}) as Record<string, unknown>;
    ok(p2.continuation === true && p2.invocationDeadline === true && p2.yielded === false, "交还事件标明是因整次调用的截止（invocationDeadline: true）", p2);
    ok(!JSON.stringify(p2).includes("deadlineAt") && !JSON.stringify(p2).includes("tickBudgetMs"), "交还事件不写时间预算本身");
    ok((await eventsOf(r2.jobId, "job.lease_renewed")).length === 0 && synthCalls.length === 0, "第 0 轮没有开始（没有续租事件，没有调综合）");
    const t8r2 = await stepOf(r2.jobId, "t8_synthesis");
    ok(t8r2.attemptCount === 0 && t8r2.status !== "running" && (await eventsOf(r2.jobId, "job.failed")).length === 0 && (await eventsOf(r2.jobId, "tool.failed")).length === 0, "第 8 步没被认领，没有失败事件", { status: t8r2.status, attemptCount: t8r2.attemptCount });

    // —— 3. t8 被截止中止，下一次调用接着做完 ——
    console.log("\n[3 t8 截止与接续]");
    const r3 = await seedTenderJob();
    synthCalls = [];
    synthBehavior = () => { throw abortErr(); };
    const res3 = await slice(r3.jobId, 100);
    const t8a = await stepOf(r3.jobId, "t8_synthesis");
    const timeout3 = synthCalls[0]?.timeoutMs ?? 0;
    ok(synthCalls.length === 1 && timeout3 > 75 * S && timeout3 <= 85 * S, "剩 100 秒时开始综合：请求超时约 85 秒（只发一次，同一次调用里不重跑）", synthCalls);
    ok(t8a.status === "ready" && t8a.attemptCount === 0 && !t8a.errorCode && !t8a.errorMessage && t8a.completedAt === null, "被截止中止：这一步回到待执行，尝试次数不变（0），不记错误", { status: t8a.status, attemptCount: t8a.attemptCount, errorCode: t8a.errorCode });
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
    ok(f1.status === "ready" && f1.attemptCount === 1 && f1.errorCode === "synthesis_failed" && (f1.errorMessage ?? "").startsWith("INVOCATION_DEADLINE_REPEATED") && (f1.errorMessage ?? "").includes("这一步已累计 3 次因单次处理时间不够被中断"), "第 4 次截断：按既有失败规则计一次尝试（还剩一次，回到待开始），错误以 INVOCATION_DEADLINE_REPEATED 开头", { status: f1.status, attemptCount: f1.attemptCount, errorCode: f1.errorCode, errorMessage: f1.errorMessage });
    ok(cont(f1.evidenceJson)?.deadlineCuts === 3, "按失败计次之后累计次数保持 3", cont(f1.evidenceJson));
    const failedEv = await eventsOf(r4.jobId, "tool.failed", "t8_synthesis");
    ok(failedEv.length === 1 && (failedEv[0].payload as { errorCode?: string }).errorCode === "synthesis_failed", "写一条 tool.failed（错误码 synthesis_failed）", failedEv.map((e) => e.payload));
    await slice(r4.jobId, 100, 1);
    const f2 = await stepOf(r4.jobId, "t8_synthesis");
    ok(f2.status === "failed" && f2.attemptCount === 2 && f2.errorCode === "synthesis_failed" && (f2.errorMessage ?? "").startsWith("INVOCATION_DEADLINE_REPEATED"), "第 5 次截断仍按失败计次：尝试用尽，这一步失败", { status: f2.status, attemptCount: f2.attemptCount, errorCode: f2.errorCode });
    synthBehavior = () => GOOD_SYNTHESIS;
    await slice(r4.jobId, 240);
    const f3 = await stepOf(r4.jobId, "t8_synthesis");
    const f3out = (f3.outputJson ?? {}) as Record<string, unknown>;
    ok(f3.status === "skipped" && f3out.synthesisNotGenerated === true && f3.errorCode === "synthesis_failed", "FIX-20 协调：以 INVOCATION_DEADLINE_REPEATED 失败的第 8 步归为 synthesis_failed，照样降级为「已跳过」", { status: f3.status, errorCode: f3.errorCode, out: f3out });

    // —— 5. 规划被截止中止 ——
    console.log("\n[5 规划截止]");
    ok(!!setPlanner, "planner.ts 有仅测试用的注入口");
    const r5 = await seedPlannerJob("planner");
    let planCalls: Array<{ timeoutMs?: number }> = [];
    setPlanner?.(async (input) => {
      planCalls.push({ timeoutMs: input.timeoutMs });
      throw abortErr();
    });
    const res5 = await slice(r5, 70);
    const j5 = await jobOf(r5);
    const t5 = planCalls[0]?.timeoutMs ?? 0;
    ok(planCalls.length === 1 && t5 > 45 * S && t5 <= 55 * S, "剩 70 秒时规划：请求超时约 55 秒", planCalls);
    ok(res5.status === "queued" && res5.deadlineRequeued === true, "时间片标「因截止交还」", res5);
    ok(j5.status === "queued" && j5.attempts === 0 && j5.planJson === null && !j5.errorCode, "任务回到队列、任务尝试次数为 0、没有计划、不记失败", { status: j5.status, attempts: j5.attempts, planJson: j5.planJson, errorCode: j5.errorCode });
    ok((await db.agentRunStep.count({ where: { runId: r5 } })) === 0, "没有写入步骤");
    ok(((j5.metadata ?? {}) as Record<string, unknown>).plannerDeadlineCuts === 1, "metadata.plannerDeadlineCuts 随这次交还写入：1", j5.metadata);
    const q5 = (await eventsOf(r5, "job.queued")).at(-1)?.payload as Record<string, unknown> | undefined;
    ok(q5?.invocationDeadline === true && q5?.continuation === true, "交还事件标明是因整次调用的截止", q5);
    ok((await eventsOf(r5, "job.failed")).length === 0, "没有任务失败事件");
    const goalKept = ((j5.metadata ?? {}) as Record<string, unknown>).goal;
    ok(typeof goalKept === "string" && goalKept.includes("FIX-15 planner"), "交还写入以认领后读到的 metadata 为底（既有键保留）", goalKept);
    planCalls = [];
    await slice(r5, 50);
    const j5b = await jobOf(r5);
    ok(planCalls.length === 0 && j5b.status === "queued" && j5b.attempts === 0 && ((j5b.metadata ?? {}) as Record<string, unknown>).plannerDeadlineCuts === 1, "剩 50 秒：不发规划请求，任务交还队列、尝试次数 0；没发出不计次数", { planCalls, status: j5b.status, attempts: j5b.attempts, meta: j5b.metadata });
    await slice(r5, 70);
    await slice(r5, 70);
    const j5c = await jobOf(r5);
    ok(((j5c.metadata ?? {}) as Record<string, unknown>).plannerDeadlineCuts === 3 && j5c.status === "queued" && j5c.attempts === 0, "累计 3 次被截止：仍按交还队列处理", { meta: j5c.metadata, status: j5c.status, attempts: j5c.attempts });
    const before4 = Date.now();
    await slice(r5, 70);
    const j5d = await jobOf(r5);
    ok(j5d.status === "queued" && j5d.attempts === 1 && j5d.errorCode === "model_failed" && (j5d.errorMessage ?? "").startsWith("INVOCATION_DEADLINE_REPEATED") && !!j5d.nextAttemptAt && j5d.nextAttemptAt.getTime() >= before4 + 10 * S, "满 3 次后再被截止：走既有任务级重试（尝试次数累计、退避）", { status: j5d.status, attempts: j5d.attempts, errorCode: j5d.errorCode, errorMessage: j5d.errorMessage, nextAttemptAt: j5d.nextAttemptAt });
    setPlanner?.(null);

    // —— 6. 核验：时间不够不发复核请求 ——
    console.log("\n[6 核验]");
    ok(!!setVerifier, "verifier.ts 有仅测试用的注入口");
    let verifyCalls: Array<{ timeoutMs?: number }> = [];
    setVerifier?.(async (input) => {
      verifyCalls.push({ timeoutMs: input.timeoutMs });
      return JSON.stringify({ verdict: "PASS", summary: "模型复核通过（fixture）", satisfiedCriteria: ["c1"], unsatisfiedCriteria: [], evidenceReferences: [], repairInstructions: [] });
    });
    const judgementPlan = {
      objective: "核验需要模型判断的完成标准（fixture）",
      summary: "fixture",
      assumptions: [],
      missingInformation: [],
      needsClarification: false,
      completionCriteria: [{ id: "c1", description: "最终报告明确完成项与未完成项", verificationType: "model_judgement" }],
      steps: [],
    };
    async function seedVerifying(label: string) {
      const id = await seedPlannerJob(label);
      await db.agentRun.update({ where: { id }, data: { planJson: judgementPlan as object, status: "verifying" } });
      return id;
    }
    const v1 = await seedVerifying("verify-30s");
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v1, userId: OWNER, role: "sales", maxRounds: 1, executionBudget: budgetLeft(30) } as Parameters<typeof processAgentRuntimeV2Run>[0]);
    const v1run = await jobOf(v1);
    const v1ver = await db.agentRunVerification.findMany({ where: { runId: v1 } });
    ok(verifyCalls.length === 0, "剩 30 秒时需要模型复核：不发复核请求", verifyCalls);
    ok(v1run.status === "completed" && v1ver.length === 1 && v1ver[0].verdict === "PASS" && (v1ver[0].summary ?? "").startsWith("确定性检查通过"), "按确定性核验的结论收尾（不交还队列、不重新核验、不记失败）", { status: v1run.status, ver: v1ver.map((v) => ({ verdict: v.verdict, summary: v.summary })) });
    const v2 = await seedVerifying("verify-240s");
    verifyCalls = [];
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v2, userId: OWNER, role: "sales", maxRounds: 1, executionBudget: budgetLeft(240) } as Parameters<typeof processAgentRuntimeV2Run>[0]);
    ok(verifyCalls.length === 1 && verifyCalls[0].timeoutMs === 60 * S, "剩 240 秒：照常发复核请求，超时 60 秒", verifyCalls);
    const v3 = await seedVerifying("verify-nobudget");
    verifyCalls = [];
    await processAgentRuntimeV2Run({ orgId: ORG, runId: v3, userId: OWNER, role: "sales", maxRounds: 1 });
    ok(verifyCalls.length === 1 && verifyCalls[0].timeoutMs === undefined, "不带时间预算：复核请求不带超时（与以前相同）", verifyCalls);
    setVerifier?.(null);
  } finally {
    setWorkforceSynthesisModelForTests(null);
    setPlanner?.(null);
    setVerifier?.(null);
    await db.notification.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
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
  }
  console.log(`\nFIX-15 invocation deadline DB: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
