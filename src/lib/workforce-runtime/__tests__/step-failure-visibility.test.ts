/**
 * FIX-20 — 步骤失败怎样归类、综合汇总怎样降级、重试与受阻怎样显示（纯函数 + 投影 + 源码断言，不用库）
 *
 * 覆盖 change tender-job-synthesis-degrade design「验证方式」第一组：
 *   归类规则 / 降级判定 / 交接数据的话 / 重试投影（含重试中让出后）/
 *   停止原因新规则与计算时机 / synthesisNotGenerated 投影 / 源码断言。
 *
 * 运行：npx tsx src/lib/workforce-runtime/__tests__/step-failure-visibility.test.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import * as constants from "../constants";
import * as degradeMod from "../synthesis-degrade";
import * as stopReason from "../read-model/stop-reason";
import { buildWorkforceJobViewModel } from "../read-model/projection";
import type { WorkforceRunSnapshot, WorkforceStepSnapshot } from "../read-model/types";
import { buildWorkforceHandoffV1 } from "../handoff";
import { PLAN_SOURCE } from "../server-plan";
import { WORKFORCE_TASK_CONTRACT_WRITE_VERSION } from "../task-contract";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail === undefined ? "" : JSON.stringify(detail)); }
}
/** 一组断言出异常（改动前的代码缺函数）也只记一条失败，接着跑下一组 */
function section(name: string, fn: () => void) {
  console.log(`\n[${name}]`);
  try { fn(); } catch (err) { fail++; console.error(`  ✗ ${name}：异常 ${err instanceof Error ? err.message : String(err)}`); }
}
// 通过命名空间取，改动前缺的导出是 undefined（不在 import 阶段就整体崩掉）
const C = constants as unknown as Record<string, unknown> & typeof constants;
const SR = stopReason as unknown as Record<string, unknown> & typeof stopReason;
const D = degradeMod as unknown as Record<string, unknown>;
type Fn = (...args: never[]) => unknown;
const fn = <T extends Fn>(mod: Record<string, unknown>, name: string): T => {
  const f = mod[name];
  if (typeof f !== "function") throw new Error(`缺少导出 ${name}`);
  return f as T;
};

const QUOTA_TEXT = "SYNTHESIS_MODEL_FAILED: 429 You exceeded your current quota, please check your plan and billing details";
const QUOTA_ZH = "AI 账户余额不足，请联系平台管理员充值";
const T0 = new Date("2026-11-22T21:27:00Z");

const spec = (taskKind: "work" | "synthesis") => ({
  workforceTask: {
    contractVersion: WORKFORCE_TASK_CONTRACT_WRITE_VERSION,
    worker: taskKind === "synthesis" ? { workerKey: "synthesis_worker", role: "synthesis" } : { workerKey: "tender_worker", role: "tender" },
    taskKind,
    objective: taskKind === "synthesis" ? "合并各上游任务的结构化 Handoff" : "投标分析任务",
  },
});
const TITLES = ["校验输入", "解析投标文件", "Canonical V2 包级分析", "证据与合规覆盖", "风险分析", "澄清问题草稿", "Grounded 交付物物化", "Workforce 执行汇总", "Canonical V2 状态终态化"];
type StepOverride = Partial<WorkforceStepSnapshot> & { attemptCount?: number; maxAttempts?: number };
function nineSteps(overrides: Record<number, StepOverride> = {}): WorkforceStepSnapshot[] {
  return TITLES.map((title, i) => ({
    id: `s${i + 1}`,
    stepKey: `t${i + 1}`,
    title,
    status: "completed",
    errorCode: null,
    inputJson: spec(i === 7 ? "synthesis" : "work"),
    startedAt: null,
    completedAt: null,
    createdAt: new Date(T0.getTime() + i * 1000),
    attemptCount: 1,
    maxAttempts: 2,
    ...overrides[i + 1],
  }) as WorkforceStepSnapshot);
}
const run = (o: Partial<WorkforceRunSnapshot>): WorkforceRunSnapshot => ({
  id: "job1", orgId: "org1", runType: "workforce_job", status: "executing", attempts: 1, errorCode: null, errorMessage: null,
  planJson: null, metadata: { workDomain: "tender", planSource: "SERVER_AUTHORED" }, startedAt: T0, completedAt: null, cancelledAt: null, createdAt: T0, updatedAt: T0,
  ...o,
} as WorkforceRunSnapshot);
const view = (r: Partial<WorkforceRunSnapshot>, steps: WorkforceStepSnapshot[]) =>
  buildWorkforceJobViewModel({ run: run(r), steps, events: [], pendingActions: [] }) as ReturnType<typeof buildWorkforceJobViewModel> & Record<string, unknown>;

console.log("FIX-20 step-failure-visibility");

section("归类规则（写入时）", () => {
  const classify = fn<(i: { errorText: string | null | undefined; isSynthesis: boolean }) => string>(C, "classifyStepFailureErrorCode");
  ok(classify({ errorText: QUOTA_TEXT, isSynthesis: true }) === "model_quota_exhausted", "OpenAI 余额不足原文 → model_quota_exhausted");
  ok(classify({ errorText: "Error: 429 insufficient_quota", isSynthesis: false }) === "model_quota_exhausted", "工具步骤里带 insufficient_quota → model_quota_exhausted");
  ok(classify({ errorText: "YOU EXCEEDED YOUR CURRENT QUOTA", isSynthesis: true }) === "model_quota_exhausted", "不分大小写");
  // 2026-11-22 生产 Vercel 日志里 OpenAI 429 的原话（16:40:31 多伦多时间起）
  ok(classify({ errorText: "SYNTHESIS_MODEL_FAILED: 429 no credits remaining", isSynthesis: true }) === "model_quota_exhausted", "生产原话「429 no credits remaining」→ model_quota_exhausted");
  ok(classify({ errorText: "TOOL_FAILED: 429 No Credits Remaining", isSynthesis: false }) === "model_quota_exhausted", "「No Credits Remaining」不分大小写，工具步骤同样认出");
  ok(classify({ errorText: "SYNTHESIS_MODEL_FAILED: 配额限制：月 AI 费用已达 hard limit", isSynthesis: true }) === "org_ai_budget_exhausted", "本组织月度费用预检 → org_ai_budget_exhausted");
  ok(classify({ errorText: "400 Invalid request", isSynthesis: true }) === "synthesis_failed", "「400 Invalid request」综合汇总 → synthesis_failed");
  ok(classify({ errorText: "429 Rate limit reached for requests", isSynthesis: true }) === "synthesis_failed", "「429 Rate limit reached」不误认为余额不足（综合汇总）");
  ok(classify({ errorText: "429 Rate limit reached for requests", isSynthesis: false }) === "tool_failed", "「429 Rate limit reached」工具步骤 → tool_failed");
  ok(classify({ errorText: "400 Invalid request", isSynthesis: false }) === "tool_failed", "普通错误工具步骤 → tool_failed");
  ok(classify({ errorText: null, isSynthesis: true }) === "synthesis_failed" && classify({ errorText: "", isSynthesis: false }) === "tool_failed", "没有错误文本 → 笼统码");
  ok(C.STEP_ERROR_STALE_RUNNING_RECOVERED === "stale_running_recovered", "中断回收的错误码常量");
});

section("降级判定（D3；多维审查后移到 workforce-runtime/synthesis-degrade.ts）", () => {
  const should = fn<(i: { workDomain: unknown; planSource: unknown; isNativeSynthesis: boolean; errorCode: string | null; canonicalV2Upstream: boolean }) => boolean>(D, "shouldDegradeFailedSynthesisStep");
  const base = { workDomain: "tender", planSource: "SERVER_AUTHORED", isNativeSynthesis: true, canonicalV2Upstream: true };
  for (const code of ["synthesis_failed", "model_quota_exhausted", "org_ai_budget_exhausted", "step_attempts_exhausted", "stale_running_exhausted"]) {
    ok(should({ ...base, errorCode: code }), `执行失败码 ${code} → 降级`);
  }
  for (const code of ["workforce_task_invalid", "workforce_worker_invalid", "HANDOFF_MISSING", "HANDOFF_MALFORMED", "HANDOFF_VERSION_UNSUPPORTED", "HANDOFF_SOURCE_MISMATCH", "handoff_build_failed", "workforce_step_exception", "tool_failed"]) {
    ok(!should({ ...base, errorCode: code }), `契约类 / 非综合汇总的码 ${code} → 不降级`);
  }
  ok(!should({ ...base, errorCode: null }), "没有错误码 → 不降级");
  ok(!should({ ...base, workDomain: "sales", errorCode: "synthesis_failed" }), "销售域 → 不降级");
  ok(!should({ ...base, workDomain: undefined, errorCode: "synthesis_failed" }), "没有业务域 → 不降级");
  ok(!should({ ...base, planSource: "LLM_PLANNER", errorCode: "synthesis_failed" }), "模型规划的招投标 Job → 不降级");
  ok(!should({ ...base, isNativeSynthesis: false, errorCode: "synthesis_failed" }), "不是原生综合汇总 → 不降级");
  ok(!should({ ...base, canonicalV2Upstream: false, errorCode: "model_quota_exhausted" }), "V1 兼容模式（上游没有 canonical V2 标记）→ 不降级");
  const isTsa = fn<(d: unknown, p: unknown) => boolean>(D, "isTenderServerAuthoredPlan");
  ok(isTsa("tender", PLAN_SOURCE.SERVER_AUTHORED) && !isTsa("tender", PLAN_SOURCE.LLM_PLANNER) && !isTsa("sales", PLAN_SOURCE.SERVER_AUTHORED), "招投标 + 服务端计划的判定用 PLAN_SOURCE.SERVER_AUTHORED");
  const codes = D.SYNTHESIS_EXECUTION_FAILURE_CODES as readonly string[] | undefined;
  ok(Array.isArray(codes) && codes.length === 5, "执行失败码集合导出供 FIX-20b 复用", codes);
  for (const name of ["shouldDegradeFailedSynthesisStep", "isTenderServerAuthoredPlan", "SYNTHESIS_EXECUTION_FAILURE_CODES", "SERVER_AUTHORED_PLAN_SOURCE"]) {
    ok(!(name in C), `constants.ts 不再有业务域判断 ${name}（文件仍是零依赖常量）`);
  }
});

section("降级清单（planSynthesisDegrade：四个条件 + 上游 canonical V2 + 交接数据收得齐）", () => {
  const plan = fn<(i: { runId: string; runMetadata: Record<string, unknown>; steps: unknown[]; hasCanonicalV2Evidence: (ev: Record<string, unknown>) => boolean; completedAt: Date }) => Array<{ stepId: string; stepKey: string; reasonCode: string | null; outputJson: Record<string, unknown> }>>(D, "planSynthesisDegrade");
  const meta = { workDomain: "tender", planSource: "SERVER_AUTHORED" };
  const WORK_KEYS = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
  const handoffOut = (stepKey: string, extra: Record<string, unknown> = {}) => {
    const h = buildWorkforceHandoffV1({ runId: "job1", stepKey, workerKey: "tender_worker", taskKind: "work", stepStatus: "completed", taskObjective: "投标分析任务", businessOutput: { summary: `${stepKey} 完成`, ...extra }, completedAt: T0 });
    if (!h.ok) throw new Error(h.error);
    return { summary: `${stepKey} 完成`, ...extra, workforceHandoff: h.payload };
  };
  const mk = (o: { t3Canonical?: boolean; t8?: Record<string, unknown>; t3?: Record<string, unknown>; corruptT5?: boolean } = {}) => [
    ...WORK_KEYS.map((k) => {
      let out = handoffOut(k, k === "t3" && o.t3Canonical !== false ? { marker: "CANON" } : {});
      if (k === "t5" && o.corruptT5) out = { ...out, workforceHandoff: { ...(out.workforceHandoff as object), contractVersion: "x" } } as typeof out;
      return { id: `s_${k}`, stepKey: k, title: k, status: "completed", errorCode: null, preferredTool: "tool", inputJson: spec("work"), outputJson: out, dependsOnJson: [], ...(k === "t3" ? o.t3 : {}) };
    }),
    { id: "s_t8", stepKey: "t8", title: "Workforce 执行汇总", status: "failed", errorCode: "model_quota_exhausted", preferredTool: null, inputJson: spec("synthesis"), outputJson: null, dependsOnJson: ["t2", "t3", "t4", "t5", "t6", "t7"], ...o.t8 },
    { id: "s_t9", stepKey: "t9", title: "终态化", status: "pending", errorCode: null, preferredTool: "tender_finalize_analysis", inputJson: spec("work"), outputJson: null, dependsOnJson: ["t1", "t3", "t8"] },
  ];
  const canon = (ev: Record<string, unknown>) => Object.values(ev).some((v) => (v as { marker?: string } | null)?.marker === "CANON");
  const go = (steps: unknown[], m: Record<string, unknown> = meta) => plan({ runId: "job1", runMetadata: m, steps, hasCanonicalV2Evidence: canon, completedAt: T0 });
  const ok1 = go(mk());
  const h8 = (ok1[0]?.outputJson.workforceHandoff ?? {}) as { summary?: string; source?: { stepKey?: string } };
  ok(ok1.length === 1 && ok1[0].stepId === "s_t8" && ok1[0].reasonCode === "model_quota_exhausted" && ok1[0].outputJson.synthesisNotGenerated === true && h8.summary === "综合汇总未生成" && h8.source?.stepKey === "t8", "第 8 步余额不足、上游齐全且有 canonical V2 → 一条降级（产出带标记、原因码与交接数据）", ok1);
  ok(ok1[0] !== undefined && !("degraded" in ok1[0].outputJson), "降级产出不带 degraded");
  ok(go(mk({ t3Canonical: false })).length === 0, "上游没有 canonical V2 标记（V1 兼容模式）→ 不降级，第 8 步保持失败");
  ok(go(mk({ corruptT5: true })).length === 0, "上游第 5 步交接数据损坏 → 收不齐，不降级");
  ok(go(mk({ t3: { status: "failed", errorCode: "model_quota_exhausted", outputJson: null }, t8: { status: "pending", errorCode: null } })).length === 0, "第 3 步余额不足失败（不是综合汇总）→ 不降级");
  ok(go(mk({ t8: { errorCode: "HANDOFF_VERSION_UNSUPPORTED" } })).length === 0, "第 8 步契约类失败 → 不降级");
  ok(go(mk({ t8: { status: "skipped" } })).length === 0, "第 8 步不是失败（已跳过）→ 不再降级");
  ok(go(mk(), { workDomain: "sales", planSource: "SERVER_AUTHORED" }).length === 0, "销售域 → 不降级");
  ok(go(mk({ t8: { preferredTool: "some_tool" } })).length === 0, "带 preferredTool 的综合任务不是原生综合汇总 → 不降级");
});

section("交接数据的话（跳过的综合汇总）", () => {
  const h = buildWorkforceHandoffV1({
    runId: "job1", stepKey: "t8_synthesis", workerKey: "synthesis_worker", taskKind: "synthesis", stepStatus: "skipped",
    taskObjective: "合并各上游任务的结构化 Handoff", businessOutput: { synthesisNotGenerated: true, reasonCode: "model_quota_exhausted" },
    completedAt: T0, upstreamHandoffs: [],
  });
  ok(h.ok && h.payload.summary === "综合汇总未生成", "摘要为「综合汇总未生成」", h.ok ? h.payload.summary : h);
  ok(h.ok && (h.payload.warnings ?? []).includes(`综合汇总未生成：${QUOTA_ZH}`), "警告写明原因白话", h.ok ? h.payload.warnings : h);
  ok(h.ok && !(h.payload.warnings ?? []).some((w) => w.includes("审批拒绝或无可写对象")), "没有「该任务未产生业务写入（审批拒绝或无可写对象）」");
  ok(h.ok && !JSON.stringify(h.payload).includes("degraded"), "交接数据不带降级证据标记");
  const unknown = buildWorkforceHandoffV1({
    runId: "job1", stepKey: "t8_synthesis", workerKey: "synthesis_worker", taskKind: "synthesis", stepStatus: "skipped",
    taskObjective: "x", businessOutput: { synthesisNotGenerated: true, reasonCode: "weird" }, completedAt: T0, upstreamHandoffs: [],
  });
  ok(unknown.ok && (unknown.payload.warnings ?? []).includes("综合汇总未生成：执行出错"), "原因码认不出 → 执行出错");
  const generic = buildWorkforceHandoffV1({
    runId: "job1", stepKey: "t8_synthesis", workerKey: "synthesis_worker", taskKind: "synthesis", stepStatus: "skipped",
    taskObjective: "x", businessOutput: { synthesisNotGenerated: true, reasonCode: "synthesis_failed" }, completedAt: T0, upstreamHandoffs: [],
  });
  ok(generic.ok && (generic.payload.warnings ?? []).includes("综合汇总未生成：AI 没有返回可用的结果") && !JSON.stringify(generic.payload).includes("综合汇总生成失败"), "笼统码 synthesis_failed → 「AI 没有返回可用的结果」（不写「综合汇总未生成：综合汇总生成失败」）");
  const approvalSkip = buildWorkforceHandoffV1({
    runId: "job1", stepKey: "s9", workerKey: "synthesis_worker", taskKind: "synthesis", stepStatus: "skipped",
    taskObjective: "汇总", businessOutput: { skipped: true }, completedAt: T0, upstreamHandoffs: [],
  });
  ok(approvalSkip.ok && approvalSkip.payload.summary === "任务未执行（skipped）：汇总" && (approvalSkip.payload.warnings ?? []).includes("该任务未产生业务写入（审批拒绝或无可写对象）"), "别的跳过（审批被拒）保持原话");
});

section("重试投影（D8；多维审查后：等待 / 正在，已停下的作业不显示）", () => {
  type Retry = { attempt: number; maxRetries: number; reasonZh: string; running: boolean };
  const retryOf = (v: ReturnType<typeof view>, i: number) => (v.tasks[i] as { retry?: Retry }).retry;
  const waiting = view({ status: "queued" }, nineSteps({ 8: { status: "ready", attemptCount: 1, errorCode: "model_quota_exhausted" }, 9: { status: "pending", attemptCount: 0 } }));
  const t8 = retryOf(waiting, 7);
  ok(t8?.attempt === 1 && t8.maxRetries === 1 && t8.reasonZh === QUOTA_ZH && t8.running === false, "待开始、尝试 1 次、有错误码 → 等待第 1 次重试、最多 1 次、原因白话", t8);
  const sentence = fn<(i: { stepIndex: number; stepTitle: string } & Retry) => string>(SR, "retrySentenceZh");
  ok(sentence({ stepIndex: 8, stepTitle: "Workforce 执行汇总", ...t8! }) === `第 8 步〈Workforce 执行汇总〉等待第 1 次重试（最多重试 1 次）。上一次没成功：${QUOTA_ZH}`, "待开始写「等待第 N 次重试」");
  const running = view({}, nineSteps({ 3: { status: "running", attemptCount: 2, errorCode: "tool_failed" } }));
  const t3 = retryOf(running, 2);
  ok(t3?.attempt === 1 && t3.running === true, "执行中、尝试 2 次、有错误码 → 正在第 1 次重试（尝试次数减 1）", t3);
  ok(sentence({ stepIndex: 3, stepTitle: "Canonical V2 包级分析", ...t3! }) === "第 3 步〈Canonical V2 包级分析〉正在第 1 次重试（最多重试 1 次）。上一次没成功：工具执行失败", "执行中写「正在第 N 次重试」");
  ok(retryOf(view({}, nineSteps({ 3: { status: "running", attemptCount: 1, errorCode: null } })), 2) === undefined, "第一次执行（尝试 1 次、没有错误码）→ 没有重试信息");
  ok(retryOf(view({}, nineSteps({ 3: { status: "running", attemptCount: 1, errorCode: "tool_failed" } })), 2) === undefined, "执行中、尝试 1 次（第一次执行）即使留着错误码 → 没有重试信息");
  ok(retryOf(view({ status: "queued" }, nineSteps({ 3: { status: "ready", attemptCount: 0, errorCode: null } })), 2) === undefined, "第一次执行中途让出（尝试次数退回 0、错误码清掉）→ 没有重试信息");
  ok(retryOf(view({ status: "queued" }, nineSteps({ 3: { status: "ready", attemptCount: 0, errorCode: "tool_failed" } })), 2) === undefined, "待开始、尝试 0 次即使有错误码 → 没有重试信息");
  ok(retryOf(view({ status: "queued" }, nineSteps({ 8: { status: "ready", attemptCount: 1, errorCode: null } })), 7) === undefined, "待开始、尝试 1 次、错误码为空（上线时还在跑的旧 Job）→ 没有重试信息");
  const yieldedRetry = retryOf(view({ status: "queued" }, nineSteps({ 3: { status: "ready", attemptCount: 1, errorCode: "tool_failed" } })), 2);
  ok(yieldedRetry?.attempt === 1 && yieldedRetry.reasonZh === "工具执行失败", "重试中途让出（尝试次数退回 1、错误码保留）→ 仍是第 1 次重试", yieldedRetry);
  const pendingRetry = retryOf(view({ status: "queued" }, nineSteps({ 8: { status: "pending", attemptCount: 1, errorCode: "synthesis_failed" } })), 7);
  ok(pendingRetry?.attempt === 1 && pendingRetry.running === false, "内部状态 pending（界面同为待开始）、尝试 1 次、有错误码 → 等待第 1 次重试", pendingRetry);
  ok(retryOf(view({ status: "queued" }, nineSteps({ 9: { status: "pending", attemptCount: 0, errorCode: null } })), 8) === undefined, "没失败过（待开始、尝试 0 次）→ 没有重试信息");
  ok(retryOf(view({ status: "queued" }, nineSteps({ 8: { status: "ready", attemptCount: 1, errorCode: "stale_running_recovered" } })), 7)?.reasonZh === "执行时间过长被中断", "中断回收后 → 原因「执行时间过长被中断」");
  ok(retryOf(view({ status: "completed" }, nineSteps({ 9: { status: "completed", attemptCount: 2, errorCode: "model_quota_exhausted" } })), 8) === undefined, "已完成的步骤上留着旧错误码 → 没有重试信息");
  for (const status of ["cancelled", "failed", "needs_human", "awaiting_approval"]) {
    const stopped = view({ status }, nineSteps({ 8: { status: "ready", attemptCount: 1, errorCode: "model_quota_exhausted" }, 9: { status: "pending", attemptCount: 0 } }));
    ok(retryOf(stopped, 7) === undefined && stopped.currentTasks.every((t) => (t as { retry?: unknown }).retry === undefined), `Job ${status}（已停下 / 等人）→ 不显示重试`);
  }
  ok(!JSON.stringify(waiting).includes("model_quota_exhausted") && !JSON.stringify(waiting).includes("quota"), "视图里没有错误码原文");
});

section("停止原因新规则（D9）", () => {
  const fromCodes = fn<(i: { stepFailed: boolean; stepErrorCode: string | null; jobErrorCode: string | null; jobStatus: string }) => string>(SR, "stopReasonFromCodes");
  ok(fromCodes({ stepFailed: true, stepErrorCode: "synthesis_failed", jobErrorCode: "blocked_graph", jobStatus: "needs_human" }) === "综合汇总生成失败", "失败步骤 synthesis_failed → 综合汇总生成失败（不回落 Job 的 blocked_graph）");
  ok(fromCodes({ stepFailed: true, stepErrorCode: "model_quota_exhausted", jobErrorCode: "blocked_graph", jobStatus: "needs_human" }) === QUOTA_ZH, "失败步骤 model_quota_exhausted → 余额不足");
  ok(fromCodes({ stepFailed: true, stepErrorCode: "org_ai_budget_exhausted", jobErrorCode: null, jobStatus: "failed" }) === "本组织本月 AI 费用已达上限，请组织管理员调高月度上限", "失败步骤 org_ai_budget_exhausted → 本组织本月 AI 费用已达上限");
  // 多维审查（正确性 2）：失败步骤的码认不出时退回 Job 的码，但 Job 的码是 blocked_graph 时不用
  ok(fromCodes({ stepFailed: true, stepErrorCode: null, jobErrorCode: "model_failed", jobStatus: "failed" }) === "重试次数用尽", "失败步骤没有错误码 → 退回 Job 的码（重试次数用尽）");
  ok(fromCodes({ stepFailed: true, stepErrorCode: "approval_reconcile", jobErrorCode: "external_timeout", jobStatus: "failed" }) === "长时间没有进展", "失败步骤的码不在表里 → 退回 Job 的码");
  ok(fromCodes({ stepFailed: true, stepErrorCode: "approval_reconcile", jobErrorCode: "blocked_graph", jobStatus: "needs_human" }) === "执行出错", "失败步骤的码不在表里、Job 的码是 blocked_graph → 执行出错（不写「前置步骤没有完成」）");
  ok(fromCodes({ stepFailed: true, stepErrorCode: null, jobErrorCode: "blocked_graph", jobStatus: "needs_human" }) !== "前置步骤没有完成", "失败的那一步永远不写「前置步骤没有完成」");
  ok(fromCodes({ stepFailed: true, stepErrorCode: "workforce_task_invalid", jobErrorCode: "workforce_task_invalid", jobStatus: "needs_human" }) === "执行出错", "契约损坏（两边的码都不在表里）→ 执行出错（不再是「需要人工处理」）");
  for (const code of ["module_disabled", "org_role_denied", "permission_denied", "org_forbidden"]) {
    ok(fromCodes({ stepFailed: true, stepErrorCode: code, jobErrorCode: code, jobStatus: "needs_human" }) === "权限或功能设置有变化，需要管理员处理", `权限 / 模块类 ${code} → 权限或功能设置有变化，需要管理员处理`);
  }
  ok(fromCodes({ stepFailed: false, stepErrorCode: "model_quota_exhausted", jobErrorCode: "verification_failed", jobStatus: "needs_human" }) === "结果没有通过校验", "不是失败步骤 → 只用 Job 的码，不读步骤上留下的码");
  ok(fromCodes({ stepFailed: false, stepErrorCode: "stale_running_recovered", jobErrorCode: "USER_INACTIVE", jobStatus: "needs_human" }) === "需要人工处理", "待开始步骤留着回收码、Job 码不在表里 → 需要人工处理（不是「上一次执行时间过长被中断」）");
  const allDone = view({ status: "needs_human", errorCode: "verification_failed" }, nineSteps({ 9: { status: "completed", attemptCount: 2, errorCode: "model_quota_exhausted" } }));
  ok(allDone.stopReason?.stepIndex === 9 && allDone.stopReason.reasonZh === "结果没有通过校验", "每一步都完成、第 9 步留着旧码 → 卡在第 9 步：结果没有通过校验", allDone.stopReason);
  const t8failed = view({ status: "needs_human", errorCode: "blocked_graph" }, nineSteps({ 8: { status: "failed", attemptCount: 2, errorCode: "model_quota_exhausted" }, 9: { status: "pending", attemptCount: 0 } }));
  ok(t8failed.stopReason?.sentenceZh === `卡在第 8 步〈Workforce 执行汇总〉：${QUOTA_ZH}`, "第 8 步余额不足 → 不写「前置步骤没有完成」", t8failed.stopReason);
});

section("停止原因的计算时机（D10）", () => {
  const steps = () => nineSteps({ 3: { status: "failed", attemptCount: 2, errorCode: "model_quota_exhausted" }, 4: { status: "pending" }, 5: { status: "pending" }, 6: { status: "pending" }, 7: { status: "pending" }, 8: { status: "pending" }, 9: { status: "pending" } });
  const working = view({ status: "executing" }, steps());
  ok(working.status === "WORKING" && working.stopReason?.sentenceZh === `卡在第 3 步〈Canonical V2 包级分析〉：${QUOTA_ZH}`, "进行中有失败步骤 → 带停止原因", working.stopReason);
  const between = view({ status: "queued" }, steps());
  ok(between.status === "WORKING" && between.stopReason?.stepIndex === 3, "两轮之间回到排队 → 也带停止原因", between.stopReason);
  for (const status of ["awaiting_approval", "completed", "partially_executed", "cancelled"]) {
    ok(view({ status }, steps()).stopReason === undefined, `${status} → 不带停止原因`);
  }
  ok(view({ status: "executing" }, nineSteps({ 9: { status: "running" } })).stopReason === undefined, "进行中、没有失败步骤 → 不带停止原因");
});

section("synthesisNotGenerated 投影（D11）", () => {
  const skipped = nineSteps({ 8: { status: "skipped", attemptCount: 2, errorCode: "model_quota_exhausted" } });
  const v = view({ status: "completed" }, skipped);
  const s = v.synthesisNotGenerated as { stepIndex: number; stepTitle: string; reasonZh: string; nextStepZh?: string } | undefined;
  const QUOTA_NEXT = "充值后不必为此重新分析，下次分析会照常生成综合汇总。";
  ok(s?.stepIndex === 8 && s.stepTitle === "Workforce 执行汇总" && s.reasonZh === QUOTA_ZH && s.nextStepZh === QUOTA_NEXT, "招投标服务端计划、综合汇总已跳过 → 带说明与下一步", s);
  const sentence = fn<(i: { reasonZh: string; nextStepZh?: string }) => string>(SR, "synthesisNotGeneratedSentenceZh");
  ok(sentence({ reasonZh: QUOTA_ZH, nextStepZh: QUOTA_NEXT }) === `AI 数字员工的综合汇总未生成：${QUOTA_ZH}。${QUOTA_NEXT}`, "说明句的写法（含下一步）");
  ok(sentence({ reasonZh: "执行出错" }) === "AI 数字员工的综合汇总未生成：执行出错。", "没有下一步时只写原因");
  ok(!sentence({ reasonZh: QUOTA_ZH, nextStepZh: QUOTA_NEXT }).includes("解读"), "说明句不用「解读」二字");
  const budget = view({ status: "completed" }, nineSteps({ 8: { status: "skipped", errorCode: "org_ai_budget_exhausted" } })).synthesisNotGenerated as { reasonZh?: string; nextStepZh?: string } | undefined;
  ok(budget?.reasonZh === "本组织本月 AI 费用已达上限，请组织管理员调高月度上限" && budget.nextStepZh === "调高上限后不必为此重新分析，下次分析会照常生成综合汇总。", "本组织费用上限 → 原因与「调高上限后……」下一步", budget);
  const genericSkip = view({ status: "completed" }, nineSteps({ 8: { status: "skipped", errorCode: "synthesis_failed" } })).synthesisNotGenerated as { reasonZh?: string; nextStepZh?: string } | undefined;
  ok(genericSkip?.reasonZh === "AI 没有返回可用的结果" && genericSkip.nextStepZh === undefined, "笼统码 synthesis_failed → 「AI 没有返回可用的结果」、没有下一步", genericSkip);
  const noCode = view({ status: "completed" }, nineSteps({ 8: { status: "skipped", errorCode: null } }));
  ok((noCode.synthesisNotGenerated as { reasonZh?: string } | undefined)?.reasonZh === "执行出错", "跳过的综合汇总没有错误码 → 原因「执行出错」");
  const sales = view({ status: "completed", metadata: { workDomain: "sales", planSource: "LLM_PLANNER" } }, skipped);
  ok(sales.synthesisNotGenerated === undefined, "销售域里审批被拒而跳过的综合汇总 → 不带说明");
  const llm = view({ status: "completed", metadata: { workDomain: "tender", planSource: "LLM_PLANNER" } }, skipped);
  ok(llm.synthesisNotGenerated === undefined, "模型规划的招投标 Job → 不带说明");
  ok(view({ status: "completed" }, nineSteps()).synthesisNotGenerated === undefined, "综合汇总已完成 → 不带说明");
  ok(!JSON.stringify(v).includes("quota") && !JSON.stringify(v).includes("model_quota_exhausted"), "视图里没有错误码原文");
});

section("源码断言", () => {
  const root = process.cwd();
  const read = (f: string) => readFileSync(path.join(root, f), "utf8");
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const consts = read("src/lib/workforce-runtime/constants.ts");
  ok(!/^\s*import\s/m.test(consts) && !/\brequire\(/.test(consts), "constants.ts 没有任何 import（仍是零依赖）");
  const MODEL_ENTRIES = /createCompletion|executeWorkforceSynthesisTask|executeRuntimeV2Tool|@\/lib\/ai\//;
  const exec = read("src/lib/agent-runtime-v2/executor.ts");
  // 多维审查（安全）：冻结区执行器里不出现业务域判断；从 workforce-runtime/constants 只取改动前那 1 个名字
  const constImport = exec.match(/import\s*\{([^}]*)\}\s*from\s*"@\/lib\/workforce-runtime\/constants";/);
  ok(!!constImport && constImport[1].split(",").map((x) => x.trim()).filter(Boolean).join(",") === "WORKFORCE_JOB_RUN_TYPE", "执行器从 workforce-runtime/constants 只取 WORKFORCE_JOB_RUN_TYPE（回到改动前的 1 个）", constImport?.[1]);
  ok(!/degradeFailedNativeSynthesisSteps|shouldDegradeFailedSynthesisStep|isTenderServerAuthoredPlan|classifyStepFailureErrorCode|"tender"/.test(strip(exec)), "执行器里没有降级、招投标判断与归类规则");
  const proc0 = read("src/lib/workforce-runtime/processor.ts");
  const degradeAt = proc0.indexOf("export async function degradeFailedSynthesisSteps(");
  const degradeEnd = proc0.indexOf("\n}\n", degradeAt);
  const degradeBody = degradeAt >= 0 ? proc0.slice(degradeAt, degradeEnd) : "";
  ok(degradeBody.length > 0 && !MODEL_ENTRIES.test(degradeBody), "处理器的降级函数不引用任何模型调用入口");
  ok(/planSynthesisDegrade\(/.test(degradeBody) && /where: \{ id: u\.stepId, status: "failed" \}/.test(degradeBody) && /updateMany\(/.test(degradeBody) && /written\.count !== 1/.test(degradeBody), "降级是条件更新（只在仍为失败时改、命中一行才写事件），清单由 synthesis-degrade 算");
  ok(/fenceGuardedWrite\(input\.fence,/.test(degradeBody), "降级写入经 Run 租约 fence");
  const loop = proc0.slice(proc0.indexOf("for (let round = 0; round < maxRounds; round++) {"), proc0.indexOf("const result = await processAgentRuntimeV2Run({"));
  ok(/if \(isWorkforceProcessingEnabled\(\)\) \{\s*await degradeFailedSynthesisSteps\(\{/.test(loop), "每轮驱动执行器之前做降级（总开关关闭时不做）");
  const deg = read("src/lib/workforce-runtime/synthesis-degrade.ts");
  ok(!MODEL_ENTRIES.test(strip(deg)) && !/@\/lib\/db|agentRunStep/.test(strip(deg)), "synthesis-degrade.ts 是纯函数：不连库、不调模型");
  // 执行器只通过注入的回调归类（不带回调时照旧笼统码），process.ts 只透传
  const procV2 = read("src/lib/agent-runtime-v2/process.ts");
  ok(/classifyStepFailure: input\.classifyStepFailure/.test(procV2), "process.ts 把归类回调透传给执行器");
  ok(/classifyStepFailure: classifyStepFailureErrorCode/.test(proc0), "处理器把 constants 里的归类规则作为回调传入");
  for (const f of ["src/lib/workforce-runtime/read-model/stop-reason.ts", "src/lib/workforce-runtime/read-model/projection.ts", "src/lib/workforce-runtime/handoff.ts"]) {
    ok(!MODEL_ENTRIES.test(strip(read(f))), `${path.basename(f)}（说明拼装）不引用模型调用入口`);
  }
  for (const f of ["src/lib/workforce-runtime/read-model/stop-reason.ts", "src/lib/workforce-runtime/read-model/projection.ts"]) {
    ok(!/errorMessage/.test(strip(read(f))), `${path.basename(f)}（去掉注释）不引用 errorMessage`);
  }
  const svc = read("src/lib/workforce-runtime/read-model/service.ts");
  const at = svc.indexOf("db.agentRunStep.findMany({");
  const stepSelect = strip(svc.slice(at, svc.indexOf("db.agentRunEvent.findMany", at)));
  ok(/attemptCount: true/.test(stepSelect) && /maxAttempts: true/.test(stepSelect) && !/errorMessage/.test(stepSelect), "详情查询多取 attemptCount、maxAttempts，不取 errorMessage");
  // 让出分支：重试那次认领保留错误码、第一次执行清掉；字符窗口不变
  const yAt = exec.indexOf("if (batchContinuation) {");
  const yieldBlock = exec.slice(yAt, exec.indexOf("tool.yielded", yAt));
  ok(/row\.attemptCount >= 2 \? row\.errorCode : null/.test(exec.slice(exec.indexOf("async function executeClaimedWorkforceStep("), yAt)), "让出前算好：认领后尝试次数 ≥ 2 才保留错误码");
  ok(!/errorCode: null/.test(yieldBlock) && /errorCode: yieldErrorCode/.test(yieldBlock), "批量路径让出分支写算好的错误码（不再一律清空）");
  ok(/if \(batchContinuation\)[\s\S]{0,600}completedAt: null/.test(exec), "让出分支字符窗口：600 字符内仍有 completedAt: null");
  // 失败分支：还会重试与最终失败都写归类后的码，事件同码
  const failAt = exec.indexOf("if (!result.ok) {", yAt);
  const failBlock = exec.slice(failAt, exec.indexOf("return { kind: \"continued\" };", failAt));
  ok(/input\.classifyStepFailure\?\.\(\{[\s\S]*isSynthesis: isNativeSynthesis[\s\S]*\?\? \(isNativeSynthesis \? "synthesis_failed" : "tool_failed"\)/.test(failBlock), "失败分支用注入的回调归类错误码，没有回调时照旧笼统码");
  ok(/\{ status: "ready", errorCode: failureErrorCode, errorMessage: result\.error \}/.test(failBlock), "还会重试：回到待开始，也写错误码");
  ok(/status: "failed",[\s\S]{0,200}errorCode: failureErrorCode/.test(failBlock) && /errorCode: failureErrorCode,\s*\},\s*\}\);/.test(failBlock), "最终失败与 tool.failed 事件用同一个码");
  const proc = read("src/lib/workforce-runtime/processor.ts");
  const recAt = proc.indexOf("const staleRunning = await db.agentRunStep.findMany(");
  const recBlock = proc.slice(recAt, proc.indexOf("resolveRuntimeV2Principal", recAt));
  ok(/data: \{ status: "ready", errorCode: STEP_ERROR_STALE_RUNNING_RECOVERED \}/.test(recBlock), "处理器回收：写 stale_running_recovered，尝试次数不动");
  ok(/eventType: "step\.ready"[\s\S]{0,300}recoveredFrom: "stale_running"[\s\S]{0,200}visibleToUser: false/.test(recBlock), "处理器回收：写一条不对用户显示的 step.ready 事件");
  ok(/errorCode: "stale_running_exhausted"/.test(recBlock), "次数用尽的照旧记 stale_running_exhausted");
});

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
