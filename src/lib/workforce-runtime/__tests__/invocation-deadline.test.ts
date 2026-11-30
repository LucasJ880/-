/**
 * FIX-15 数字员工的一次调用守住整次调用的截止时间——纯函数 / 注入口 / 源码断言（不连库，进 CI 子集）
 *
 * 以第 8 步 t8 综合汇总被截止为主例：
 *   门槛与超时（认领 80 秒、开轮 60 秒、四类模型调用的上限与开工门槛、预算本身很小时退为 10 秒）
 *   「被中止」只按错误类型判定（SDK 中止错误、读响应时的 AbortError），429 余额不足 / 连接超时不算
 *   累计次数（截断 2 次 → 没发出 1 次 → 再截断 = 3，第 4 次截断按失败计次）
 *   综合汇总与规划直接调用（注入口记下超时、按需抛中止错误）
 *   自触发判定的第 1 层（有让出，或有因时间不足留下的工作）
 *   源码断言（门槛位置、预算透传、累计次数跨让出保留、核验回退、路由写元数据）
 *
 * 运行：NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts
 * 不连库、不调模型（综合汇总与规划走 NODE_ENV=test 的注入口）、零出站：main() 开头删掉 OPENAI_API_KEY、
 * 把 OPENAI_BASE_URL 指到本机关着的端口（与隔离库测试同一道防线），万一有一处没走注入口也不出本机。
 * 真实 SDK 链路（不装注入口）见 invocation-deadline-real-sdk.test.ts。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { APIConnectionTimeoutError, APIUserAbortError, RateLimitError, BadRequestError } from "openai";
import * as flagsMod from "@/lib/agent-runtime-v2/flags";
import * as selfTriggerModAll from "@/lib/workforce-runtime/self-trigger";
import * as synthesisMod from "@/lib/workforce-runtime/synthesis";
import * as plannerMod from "@/lib/agent-runtime-v2/planner";
import * as selfTriggerMod from "@/lib/workforce-runtime/self-trigger";
import { WORKFORCE_CONTINUATION_MAX_DEPTH } from "@/lib/workforce-runtime/constants";
import type { UpstreamHandoff } from "@/lib/workforce-runtime/handoff";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail)?.slice(0, 800) : "");
  }
}
function section(title: string) {
  console.log(`\n[${title}]`);
}

// 改动前的代码上这些名字不存在：按「可能不存在」读取，让失败以条目计数，而不是整个文件起不来
type AnyFn = (...args: never[]) => unknown;
const F = flagsMod as unknown as Record<string, unknown>;
const fn = <T extends AnyFn>(name: string): T | null =>
  typeof F[name] === "function" ? (F[name] as T) : null;

type Budget = { deadlineAt: number; tickBudgetMs: number };
type CallPlan = { send: false } | { send: true; timeoutMs: number | undefined; deadlineBound: boolean };
const hasInvocationTimeFor = fn<(kind: "claim" | "round", budget: Budget | undefined, now?: number) => boolean>("hasInvocationTimeFor");
const planInvocationModelCall = fn<(kind: string, budget: Budget | undefined, now?: number) => CallPlan>("planInvocationModelCall");
let isInvocationAbortError = fn<(err: unknown) => boolean>("isInvocationAbortError");
const nextInvocationDeadlineCuts = fn<(input: { prior: unknown; reason?: string; phase?: string }) => { cuts: number; fail: boolean }>("nextInvocationDeadlineCuts");
const readInvocationDeadlineCuts = fn<(evidenceJson: unknown) => number>("readInvocationDeadlineCuts");

const S = 1000;
const NOW = 1_800_000_000_000;
/** 时间预算 tick、整次调用还剩 remaining（秒） */
const budget = (tickS: number, remainingS: number, now = NOW): Budget => ({ deadlineAt: now + remainingS * S, tickBudgetMs: tickS * S });

async function main() {
  // S3：万一有一处没走注入口，请求只会打到本机关着的端口（不出本机、不带 key）
  delete process.env.OPENAI_API_KEY;
  process.env.OPENAI_BASE_URL = "http://127.0.0.1:9/v1";
  const abortMod = (await import("@/lib/ai/abort-error").catch(() => null)) as { isInvocationAbortError?: (e: unknown) => boolean } | null;
  if (typeof abortMod?.isInvocationAbortError === "function") isInvocationAbortError = abortMod.isInvocationAbortError;
  console.log("FIX-15 invocation deadline — pure / seams / source");

  // ═══════════ 门槛与超时 ═══════════
  section("门槛与超时");
  ok(!!hasInvocationTimeFor && !!planInvocationModelCall, "flags.ts 导出门槛与单次模型请求的纯函数");
  if (hasInvocationTimeFor) {
    const claim = (b: Budget | undefined) => hasInvocationTimeFor("claim", b, NOW);
    const round = (b: Budget | undefined) => hasInvocationTimeFor("round", b, NOW);
    ok(!claim(budget(240, 79)), "认领：整次调用只剩 79 秒（已用 161 秒）→ 不认领");
    ok(claim(budget(240, 80)), "认领：剩 80 秒 → 认领");
    ok(claim(budget(240, 240)), "认领：时间充裕（剩 240 秒）→ 照常认领");
    ok(claim(budget(50, 45)), "认领：预算本身只有 50 秒、还剩 45 秒 → 门槛退为 10 秒，照常认领");
    ok(!claim(budget(50, 9)), "认领：预算本身只有 50 秒、只剩 9 秒 → 不认领（退化门槛 10 秒）");
    ok(claim(undefined), "认领：不带时间预算 → 不受门槛影响");
    ok(!round(budget(240, 59)), "开轮：只剩 59 秒 → 不开新一轮");
    ok(round(budget(240, 60)), "开轮：剩 60 秒 → 开");
    ok(round(budget(50, 45)), "开轮：预算本身只有 50 秒、还剩 45 秒 → 门槛退为 10 秒");
    ok(round(undefined), "开轮：不带时间预算 → 不受门槛影响");
    ok(claim({ deadlineAt: Number.NaN, tickBudgetMs: 240 * S }) && round({ deadlineAt: NOW, tickBudgetMs: Number.NaN }), "预算字段不是有限数 → 当作不带预算（行为与以前相同）");
    // Y7：预算本身不是正的有限数（0、负数、±Infinity）同样当作不带预算
    const odd: Budget[] = [
      { deadlineAt: NOW + 5 * S, tickBudgetMs: 0 },
      { deadlineAt: NOW + 5 * S, tickBudgetMs: -1 },
      { deadlineAt: NOW + 5 * S, tickBudgetMs: Number.POSITIVE_INFINITY },
      { deadlineAt: NOW + 5 * S, tickBudgetMs: Number.NEGATIVE_INFINITY },
      { deadlineAt: Number.POSITIVE_INFINITY, tickBudgetMs: 240 * S },
      { deadlineAt: Number.NEGATIVE_INFINITY, tickBudgetMs: 240 * S },
    ];
    ok(odd.every((b) => claim(b) && round(b)), "预算本身为 0 / 负数 / ±Infinity → 认领与开轮都不受门槛影响（当作不带预算）", odd.map((b) => [claim(b), round(b)]));
  }
  if (planInvocationModelCall) {
    const plan = (kind: string, b: Budget | undefined) => planInvocationModelCall(kind, b, NOW);
    const sent = (p: CallPlan, timeoutS: number, bound: boolean) => p.send === true && p.timeoutMs === timeoutS * S && p.deadlineBound === bound;
    // 综合汇总：上限 180 秒、开工门槛 60 秒
    ok(sent(plan("synthesis", budget(240, 230)), 180, false), "综合：剩 230 秒 → 超时 180 秒，截止不起作用（180 秒上限到点按失败计）", plan("synthesis", budget(240, 230)));
    ok(sent(plan("synthesis", budget(240, 100)), 85, true), "综合：剩 100 秒 → 超时 85 秒，截止起作用", plan("synthesis", budget(240, 100)));
    ok(plan("synthesis", budget(240, 70)).send === false, "综合：预算 240 秒、剩 70 秒（可用 55 秒 < 60 秒）→ 不发请求");
    ok(sent(plan("synthesis", budget(50, 40)), 25, true), "综合：预算本身只有 50 秒、剩 40 秒 → 开工门槛退为 10 秒，超时 25 秒", plan("synthesis", budget(50, 40)));
    ok(sent(plan("synthesis", budget(240, 195)), 180, false) && sent(plan("synthesis", budget(240, 194)), 179, true), "综合：剩 195 秒是「截止起作用」的分界（可用 180 秒不算起作用，179 秒起作用）");
    const none = plan("synthesis", undefined);
    ok(none.send === true && none.timeoutMs === undefined && none.deadlineBound === false, "综合：不带时间预算 → 照常发出、不带超时", none);
    // 风险分析旧分支：上限 180 秒、开工门槛 60 秒
    ok(sent(plan("risk_legacy", budget(240, 100)), 85, true), "风险旧分支：剩 100 秒 → 超时 85 秒，截止起作用");
    ok(sent(plan("risk_legacy", budget(50, 40)), 25, true), "风险旧分支：预算本身只有 50 秒、剩 40 秒 → 门槛退为 10 秒，超时 25 秒");
    ok(plan("risk_legacy", budget(240, 70)).send === false, "风险旧分支：预算 240 秒、剩 70 秒 → 不发请求");
    ok(sent(plan("risk_legacy", budget(240, 230)), 180, false), "风险旧分支：剩 230 秒 → 超时 180 秒，截止不起作用");
    // 规划：上限 90 秒、开工门槛 40 秒
    ok(sent(plan("planner", budget(240, 70)), 55, true), "规划：剩 70 秒 → 超时 55 秒，截止起作用");
    ok(plan("planner", budget(240, 50)).send === false, "规划：预算 240 秒、剩 50 秒（可用 35 秒 < 40 秒）→ 不发请求");
    ok(sent(plan("planner", budget(50, 40)), 25, true), "规划：预算本身只有 50 秒、剩 40 秒 → 门槛退为 10 秒，超时 25 秒");
    ok(sent(plan("planner", budget(240, 240)), 90, false), "规划：剩 240 秒 → 超时 90 秒，截止不起作用");
    // 核验的模型复核：上限 60 秒、开工门槛 20 秒
    ok(plan("verifier", budget(240, 30)).send === false, "核验：预算 240 秒、剩 30 秒（可用 15 秒 < 20 秒）→ 不发复核请求");
    ok(sent(plan("verifier", budget(30, 28)), 13, true), "核验：预算本身只有 30 秒、剩 28 秒 → 门槛退为 10 秒，超时 13 秒", plan("verifier", budget(30, 28)));
    ok(sent(plan("verifier", budget(240, 100)), 60, false), "核验：剩 100 秒 → 超时 60 秒，截止不起作用");
    ok(plan("verifier", budget(30, 20)).send === false, "核验：预算本身只有 30 秒、剩 20 秒（可用 5 秒 < 10 秒）→ 不发");
    ok(plan("synthesis", { deadlineAt: Number.NaN, tickBudgetMs: 240 * S }).send === true && (plan("synthesis", { deadlineAt: Number.NaN, tickBudgetMs: 240 * S }) as { timeoutMs?: number }).timeoutMs === undefined, "预算字段不是有限数 → 当作不带预算");
    {
      const odd: Budget[] = [
        { deadlineAt: NOW + 5 * S, tickBudgetMs: 0 },
        { deadlineAt: NOW + 5 * S, tickBudgetMs: -1 },
        { deadlineAt: NOW + 5 * S, tickBudgetMs: Number.POSITIVE_INFINITY },
        { deadlineAt: NOW + 5 * S, tickBudgetMs: Number.NEGATIVE_INFINITY },
        { deadlineAt: Number.POSITIVE_INFINITY, tickBudgetMs: 240 * S },
        { deadlineAt: Number.NEGATIVE_INFINITY, tickBudgetMs: 240 * S },
      ];
      const plans = odd.map((b) => plan("synthesis", b));
      ok(plans.every((p) => p.send === true && p.timeoutMs === undefined && p.deadlineBound === false), "预算本身为 0 / 负数 / ±Infinity → 照常发出、不带超时（当作不带预算）", plans);
    }
  }
  ok(
    F.INVOCATION_SAFETY_MARGIN_MS === 15 * S &&
      F.INVOCATION_CLAIM_MIN_MS === 80 * S &&
      F.INVOCATION_ROUND_MIN_MS === 60 * S &&
      F.INVOCATION_DEGRADED_MIN_MS === 10 * S &&
      F.INVOCATION_DEADLINE_CUT_LIMIT === 3,
    "常量：安全余量 15 秒、认领 80 秒、开轮 60 秒、退化 10 秒、截断上限 3 次",
  );
  const limits = F.INVOCATION_MODEL_CALL_LIMITS as Record<string, { maxMs: number; minMs: number }> | undefined;
  ok(
    !!limits &&
      limits.synthesis?.maxMs === 180 * S && limits.synthesis?.minMs === 60 * S &&
      limits.risk_legacy?.maxMs === 180 * S && limits.risk_legacy?.minMs === 60 * S &&
      limits.planner?.maxMs === 90 * S && limits.planner?.minMs === 40 * S &&
      limits.verifier?.maxMs === 60 * S && limits.verifier?.minMs === 20 * S,
    "四类调用的上限 / 开工门槛：综合 180 / 60、风险旧分支 180 / 60、规划 90 / 40、核验 60 / 20 秒（G3 = A）",
    limits,
  );

  // ═══════════ 被中止 ═══════════
  section("被中止");
  ok(typeof abortMod?.isInvocationAbortError === "function", "「被中止」的判定在 src/lib/ai/abort-error.ts（冻结区外，S2）");
  ok(typeof F.isInvocationAbortError !== "function", "冻结区 flags.ts 不再自己判定「被中止」（不引用 openai 包）");
  if (isInvocationAbortError) {
    const named = (name: string, message: string) => Object.assign(new Error(message), { name });
    ok(isInvocationAbortError(new APIUserAbortError()), "SDK 的 APIUserAbortError 实例（本方计时器到点）→ 被中止");
    ok(isInvocationAbortError(new DOMException("This operation was aborted", "AbortError")), "读响应体时被中止的 DOMException（名为 AbortError）→ 被中止");
    ok(isInvocationAbortError(named("AbortError", "任意文案")), "测试注入口抛的名为 AbortError 的错误 → 被中止");
    ok(!isInvocationAbortError(new APIConnectionTimeoutError()), "SDK 自己的连接超时 → 不算被中止");
    ok(!isInvocationAbortError(new RateLimitError(429, undefined, "429 no credits remaining", new Headers())), "429 余额不足（no credits remaining）→ 不算被中止");
    ok(!isInvocationAbortError(new RateLimitError(429, undefined, "429 Rate limit reached", new Headers())), "429 限流 → 不算被中止");
    ok(!isInvocationAbortError(new BadRequestError(400, undefined, "400 bad request", new Headers())), "400 → 不算被中止");
    ok(!isInvocationAbortError(new Error("Request was aborted.")), "文案像中止、类型不是 → 不算（不看文案）");
    ok(!isInvocationAbortError(new Error("配额限制：月 AI 费用已达 hard limit")), "费用预检拒绝 → 不算被中止");
    ok(!isInvocationAbortError(null) && !isInvocationAbortError(undefined) && !isInvocationAbortError("AbortError"), "null / undefined / 字符串 → 不算");
  }

  // ═══════════ 累计次数 ═══════════
  section("累计次数");
  ok(!!nextInvocationDeadlineCuts && !!readInvocationDeadlineCuts, "flags.ts 导出累计次数的纯函数");
  if (nextInvocationDeadlineCuts && readInvocationDeadlineCuts) {
    const cut = (prior: unknown) => nextInvocationDeadlineCuts({ prior, reason: "INVOCATION_DEADLINE", phase: "deadline_cut" });
    const skip = (prior: unknown) => nextInvocationDeadlineCuts({ prior, reason: "INVOCATION_DEADLINE", phase: "deadline_skip" });
    let n = 0;
    const seq: Array<{ cuts: number; fail: boolean }> = [];
    for (const step of [cut, cut, skip, cut]) {
      const r = step(n);
      seq.push(r);
      n = r.cuts;
    }
    ok(n === 3 && seq.every((r) => !r.fail), "截断 2 次 → 没发出 1 次 → 再截断：累计 3 次，都按让出处理", seq);
    const fourth = cut(n);
    ok(fourth.fail === true && fourth.cuts === 3, "第 4 次截断：转为失败，累计次数保持 3", fourth);
    ok(cut(3).fail && cut(5).fail, "按失败计次之后再被截止仍按失败计次");
    ok(skip(2).cuts === 2 && !skip(2).fail, "没有发出：既不计入也不清零");
    const t3 = nextInvocationDeadlineCuts({ prior: 2, reason: "TIME_BUDGET_YIELD", phase: "call_deadline" });
    ok(t3.cuts === 2 && !t3.fail, "其它原因的让出（t3 的 TIME_BUDGET_YIELD）：次数不变", t3);
    ok(nextInvocationDeadlineCuts({ prior: 1 }).cuts === 1, "没有让出（成功 / 普通失败）：次数不变");
    ok(readInvocationDeadlineCuts({ continuation: { reason: "INVOCATION_DEADLINE", phase: "deadline_cut", ticks: null, deadlineCuts: 3 } }) === 3, "从步骤 evidenceJson.continuation.deadlineCuts 读出已有次数");
    ok(
      [null, undefined, {}, { continuation: null }, { continuation: { deadlineCuts: -1 } }, { continuation: { deadlineCuts: 1.5 } }, { continuation: { deadlineCuts: "3" } }, { toolName: "x", ok: true }].every((v) => readInvocationDeadlineCuts(v) === 0),
      "读不到 / 不是非负整数 → 0",
    );
    ok(cut("x").cuts === 1 && cut(-2).cuts === 1, "已有次数不是非负整数 → 按 0 起算");
  }
  const repeated = F.INVOCATION_DEADLINE_REPEATED_ERROR as string | undefined;
  ok(repeated === "INVOCATION_DEADLINE_REPEATED: 此前已至少 3 次因整次调用剩余时间不够被中断，这次再被中断，按失败计一次尝试", "步骤转为失败时的错误信息（U7 措辞；第 5 次及以后也成立，Y8）", repeated);
  const repeatedPlanner = F.INVOCATION_DEADLINE_REPEATED_PLANNER_ERROR as string | undefined;
  ok(repeatedPlanner === "INVOCATION_DEADLINE_REPEATED: 规划此前已至少 3 次因整次调用剩余时间不够被中断，这次再被中断，按失败走任务级重试", "规划满 3 次后的错误单独一句（说规划、不说「这一步」；「至少」）", repeatedPlanner);

  // ═══════════ 停止原因白话（U8） ═══════════
  section("停止原因白话");
  {
    const { tenderJobStopReason } = await import("@/lib/tender-workforce/job-failure-surfacing");
    const step = (errorMessage: string) => ({ stepKey: "t5_risk_analysis", title: "Canonical 风险投影", status: "failed", errorCode: "tool_failed", errorMessage });
    const reason = (msg: string) => tenderJobStopReason({ steps: [step(msg)], jobStatus: "needs_human", jobErrorCode: "blocked_graph", jobErrorMessage: null })?.reasonZh;
    ok(reason(String(repeated ?? "INVOCATION_DEADLINE_REPEATED: x")) === "单次调用超时", "招投标停止原因：INVOCATION_DEADLINE_REPEATED → 「单次调用超时」（与 SDK 超时同一句）", reason(String(repeated)));
    ok(reason("MODEL_FAILED: 风险分析模型调用失败（ETIMEDOUT）") === "单次调用超时", "既有：ETIMEDOUT 仍是「单次调用超时」");
    // Y6：分析记录的停止原因（项目卡片「AI 分析未完成」那句与失败通知都用它）
    const { tenderJobStopMessageZh } = await import("@/lib/tender-workforce/job-failure-surfacing");
    const sentence = tenderJobStopMessageZh({ steps: [step(String(repeated))], jobStatus: "needs_human", jobErrorCode: "blocked_graph", jobErrorMessage: null });
    ok(sentence.includes("单次调用超时") && !sentence.includes("INVOCATION_DEADLINE_REPEATED"), "停下时写进分析记录的那句（卡片与失败通知用）说「单次调用超时」、不带错误原文", sentence);
    ok(reason("MODEL_FAILED: 风险分析模型调用失败（400 Invalid）") !== "单次调用超时", "不带标记的失败不说成超时");
  }

  // ═══════════ 综合汇总（直接调用 + 注入口） ═══════════
  section("综合汇总");
  const upstream = [
    { stepKey: "t3_analyze_package_v2", payload: { source: { workerKey: "tender_analyst" }, summary: "canonical V2 已落库（fixture）" } },
  ] as unknown as UpstreamHandoff[];
  const synthInput = (b?: Budget) => ({
    orgId: "org_fix15",
    userId: "user_fix15",
    runId: "run_fix15",
    stepKey: "t8_synthesis",
    objective: "汇总前 7 步",
    upstreamHandoffs: upstream,
    ...(b ? { executionBudget: b } : {}),
  });
  const GOOD = JSON.stringify({ summary: "综合结论（fixture）", conclusions: ["要求已逐条提取"] });
  const abortErr = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
  type SynthResult = { ok: boolean; error?: string; continuation?: { reason: string; phase?: string } };
  let calls: Array<{ timeoutMs?: number }> = [];
  let behavior: () => string = () => GOOD;
  synthesisMod.setWorkforceSynthesisModelForTests(async (input) => {
    calls.push({ timeoutMs: (input as { timeoutMs?: number }).timeoutMs });
    return behavior();
  });
  const runSynth = async (b: Budget | undefined, how: () => string): Promise<SynthResult> => {
    calls = [];
    behavior = how;
    return (await synthesisMod.executeWorkforceSynthesisTask(synthInput(b) as Parameters<typeof synthesisMod.executeWorkforceSynthesisTask>[0])) as SynthResult;
  };
  const live = (tickS: number, remainingS: number) => budget(tickS, remainingS, Date.now());
  {
    const r = await runSynth(live(240, 100), () => { throw abortErr(); });
    const t = calls[0]?.timeoutMs ?? 0;
    ok(calls.length === 1 && t > 80 * S && t <= 85 * S, "剩 100 秒时开始综合：请求带超时约 85 秒（可用时间 = 截止 − 15 秒 − 现在）", calls);
    ok(r.ok === true && r.continuation?.reason === "INVOCATION_DEADLINE" && r.continuation?.phase === "deadline_cut" && !r.error, "模型一直不返回、到点被中止 → 返回 continuation（INVOCATION_DEADLINE / deadline_cut），不返回错误", r);
  }
  {
    const r = await runSynth(live(240, 100), () => { throw new DOMException("The operation was aborted.", "AbortError"); });
    ok(r.ok === true && r.continuation?.phase === "deadline_cut", "读响应时被中止（DOMException AbortError）→ 同样按截断处理", r);
  }
  {
    const r = await runSynth(live(240, 70), () => GOOD);
    ok(calls.length === 0 && r.ok === true && r.continuation?.reason === "INVOCATION_DEADLINE" && r.continuation?.phase === "deadline_skip", "预算 240 秒、剩 70 秒：不发请求，返回 continuation（deadline_skip）", { calls, r });
  }
  {
    const r = await runSynth(live(240, 230), () => { throw abortErr(); });
    ok(calls[0]?.timeoutMs === 180 * S, "剩 230 秒时开始综合：超时 180 秒", calls);
    ok(r.ok === false && (r.error ?? "").startsWith("SYNTHESIS_MODEL_FAILED") && !r.continuation, "180 秒上限到点被中止 → 返回错误、不返回 continuation（按既有失败规则计次）", r);
  }
  {
    const r = await runSynth(live(240, 100), () => { throw new RateLimitError(429, undefined, "429 no credits remaining", new Headers()); });
    ok(r.ok === false && (r.error ?? "").startsWith("SYNTHESIS_MODEL_FAILED") && (r.error ?? "").includes("no credits remaining") && !r.continuation, "剩 100 秒时模型账户余额不足（429 no credits remaining）→ 返回错误、不返回 continuation", r);
  }
  {
    const r = await runSynth(live(240, 100), () => { throw new BadRequestError(400, undefined, "400 Invalid parameter", new Headers()); });
    ok(r.ok === false && (r.error ?? "").startsWith("SYNTHESIS_MODEL_FAILED") && !r.continuation, "模型返回 400 → 返回错误（按既有失败规则计次）", r);
  }
  {
    const r = await runSynth(live(240, 100), () => "not json");
    ok(r.ok === false && (r.error ?? "").startsWith("SYNTHESIS_INVALID_OUTPUT") && !r.continuation, "输出不合格 → 照旧 SYNTHESIS_INVALID_OUTPUT", r);
  }
  {
    const r = await runSynth(live(50, 40), () => GOOD);
    const t = calls[0]?.timeoutMs ?? 0;
    ok(calls.length === 1 && t > 20 * S && t <= 25 * S && r.ok === true && !r.continuation, "预算本身只有 50 秒、剩 40 秒：门槛退为 10 秒，请求照常发出，超时约 25 秒", { calls, r });
  }
  {
    const r = await runSynth(undefined, () => GOOD);
    ok(calls.length === 1 && calls[0].timeoutMs === undefined && r.ok === true && !r.continuation, "不带时间预算：请求不带超时，结果与以前相同", { calls, r });
    const aborted = await runSynth(undefined, () => { throw abortErr(); });
    ok(aborted.ok === false && (aborted.error ?? "").startsWith("SYNTHESIS_MODEL_FAILED") && !aborted.continuation, "不带时间预算时被中止 → 照旧按失败（不带预算的调用方行为不变）", aborted);
  }
  synthesisMod.setWorkforceSynthesisModelForTests(null);

  // ═══════════ 规划（直接调用 + 注入口） ═══════════
  section("规划");
  const P = plannerMod as unknown as Record<string, unknown>;
  const setPlanner = typeof P.setRuntimeV2PlannerModelForTests === "function"
    ? (P.setRuntimeV2PlannerModelForTests as (fn: ((input: { systemPrompt: string; userPrompt: string; timeoutMs?: number }) => Promise<string>) | null) => void)
    : null;
  ok(!!setPlanner, "planner.ts 有仅 NODE_ENV=test 生效的注入口");
  if (setPlanner) {
    let pCalls: Array<{ timeoutMs?: number }> = [];
    let pBehavior: () => string = () => "{}";
    setPlanner(async (input) => {
      pCalls.push({ timeoutMs: input.timeoutMs });
      return pBehavior();
    });
    type PlanRes = { ok: boolean; error?: string; invocationDeadline?: string };
    const plan = async (b: Budget | undefined, how: () => string): Promise<PlanRes> => {
      pCalls = [];
      pBehavior = how;
      return (await plannerMod.planAgentRuntimeV2({
        orgId: "org_fix15",
        userId: "user_fix15",
        userRole: "sales",
        channel: "workforce",
        goal: "请整理本季度客户回款情况并写一份简短说明",
        availableTools: [{ name: "sales_get_pipeline", description: "pipeline", readOnly: true, requiresApproval: false }],
        ...(b ? { executionBudget: b } : {}),
      } as Parameters<typeof plannerMod.planAgentRuntimeV2>[0])) as PlanRes;
    };
    const cutRes = await plan(live(240, 70), () => { throw abortErr(); });
    const t = pCalls[0]?.timeoutMs ?? 0;
    ok(pCalls.length === 1 && t > 50 * S && t <= 55 * S, "剩 70 秒时规划：请求带超时约 55 秒", pCalls);
    ok(cutRes.ok === false && cutRes.invocationDeadline === "cut", "到点被中止 → 规划返回带「截止（cut）」标记的失败", cutRes);
    const skipRes = await plan(live(240, 50), () => "{}");
    ok(pCalls.length === 0 && skipRes.ok === false && skipRes.invocationDeadline === "skip", "预算 240 秒、剩 50 秒：不发规划请求，返回带「截止（skip）」标记的失败", { pCalls, skipRes });
    await plan(live(50, 40), () => "{}");
    const t2 = pCalls[0]?.timeoutMs ?? 0;
    ok(pCalls.length === 1 && t2 > 20 * S && t2 <= 25 * S, "预算本身只有 50 秒、剩 40 秒：门槛退为 10 秒，规划请求照常发出，超时约 25 秒", pCalls);
    const capRes = await plan(live(240, 240), () => { throw abortErr(); });
    ok(pCalls[0]?.timeoutMs === 90 * S && capRes.ok === false && !capRes.invocationDeadline, "剩 240 秒：超时 90 秒；90 秒上限到点被中止按普通失败（任务级重试）", { pCalls, capRes });
    const noBudget = await plan(undefined, () => "no json");
    ok(pCalls.length === 1 && pCalls[0].timeoutMs === undefined && noBudget.ok === false && !noBudget.invocationDeadline, "不带时间预算：规划请求不带超时，失败照旧", { pCalls, noBudget });
    setPlanner(null);
  }

  // ═══════════ 自触发 ═══════════
  section("自触发");
  const ENV_OK = { WORKFORCE_CONTINUATION_SELF_TRIGGER_URL: "https://example.test", CRON_SECRET: "s" };
  const shouldFire = selfTriggerMod.shouldFireContinuationTrigger as unknown as (input: Record<string, unknown>) => boolean;
  ok(shouldFire({ yieldedContinuations: 0, deadlineLeftovers: 1, depth: 0, env: ENV_OK }), "第一个任务完成（没有让出）、第二个因时间不足未认领 → 安排一次链式自触发");
  ok(!shouldFire({ yieldedContinuations: 0, deadlineLeftovers: 1, depth: WORKFORCE_CONTINUATION_MAX_DEPTH, env: ENV_OK }), "已在深度上限 → 不安排（留下的任务等下一次定时触发）");
  ok(!shouldFire({ yieldedContinuations: 0, deadlineLeftovers: 0, depth: 0, env: ENV_OK }), "没有让出、也没有留下工作 → 不安排");
  ok(!shouldFire({ yieldedContinuations: 0, deadlineLeftovers: 2, depth: 0, env: { CRON_SECRET: "s" } }), "开关未配置 → 不安排");
  ok(!shouldFire({ yieldedContinuations: 0, deadlineLeftovers: Number.NaN, depth: 0, env: ENV_OK }), "留下工作数不是整数 → 不算");
  ok(shouldFire({ yieldedContinuations: 1, depth: 0, env: ENV_OK }), "既有：有让出 → 安排（不传新输入时行为不变）");
  {
    const T = selfTriggerModAll as unknown as Record<string, unknown>;
    const toInput = typeof T.continuationTriggerInputFrom === "function"
      ? (T.continuationTriggerInputFrom as (w: { yieldedContinuations: number; skippedForBudget: number; deadlineContinuations: number }) => Record<string, unknown>)
      : null;
    ok(!!toInput, "路由算「留下的工作」那一段是纯函数（T6）");
    if (toInput) {
      const onlyDeadline = toInput({ yieldedContinuations: 0, skippedForBudget: 0, deadlineContinuations: 1 });
      const onlySkipped = toInput({ yieldedContinuations: 0, skippedForBudget: 2, deadlineContinuations: 0 });
      ok(onlyDeadline.deadlineLeftovers === 1 && onlyDeadline.yieldedContinuations === 0 && shouldFire({ ...onlyDeadline, depth: 0, env: ENV_OK }), "只有「因截止交还」的时间片（例如时间片 45 秒用满、剩余也不足 60 秒）→ 安排自触发", onlyDeadline);
      ok(onlySkipped.deadlineLeftovers === 2 && shouldFire({ ...onlySkipped, depth: 0, env: ENV_OK }), "只有「因时间不足未认领」→ 安排自触发", onlySkipped);
      ok(!shouldFire({ ...toInput({ yieldedContinuations: 0, skippedForBudget: 0, deadlineContinuations: 0 }), depth: 0, env: ENV_OK }), "什么都没留下 → 不安排");
    }
  }

  // ═══════════ 源码断言 ═══════════
  section("源码断言");
  const root = process.cwd();
  const raw = (f: string) => (existsSync(path.join(root, f)) ? readFileSync(path.join(root, f), "utf8") : "");
  const code = (f: string) => raw(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const between = (s: string, from: string, to: string, fromAt = 0) => {
    const a = s.indexOf(from, fromAt);
    if (a < 0) return "";
    const b = s.indexOf(to, a + from.length);
    return b < 0 ? "" : s.slice(a, b);
  };

  const proc = code("src/lib/workforce-runtime/processor.ts");
  const batchLoop = between(proc, "export async function processQueuedWorkforceJobs(", "\n}\n");
  const sliceAt = batchLoop.indexOf("processWorkforceJobSlice(");
  const claimLoop = sliceAt > 0 ? batchLoop.slice(batchLoop.lastIndexOf("for (", sliceAt), sliceAt) : "";
  ok(/hasInvocationTimeFor\("claim",/.test(claimLoop), "认领门槛在候选循环里、processWorkforceJobSlice 之前（行为见隔离库 [1] [8]）");
  ok(/skippedForBudget/.test(batchLoop) && /deadlineContinuations/.test(batchLoop), "队列处理返回 skippedForBudget 与 deadlineContinuations");
  const roundHead = between(proc, "for (let round = 0; round < maxRounds; round++) {", "renewRunLease(");
  ok(/hasInvocationTimeFor\("round", opts\?\.executionBudget\)/.test(roundHead), "开轮门槛在轮次循环开头、续租之前");
  const plannerCall = between(proc, "await planAgentRuntimeV2({", "});");
  ok(/executionBudget: opts\?\.executionBudget/.test(plannerCall), "处理器把时间预算传给规划");
  const plannerDeadline = between(proc, "planned.invocationDeadline", "if (!planned.ok) {");
  ok(/plannerDeadlineCuts/.test(plannerDeadline) && /nextInvocationDeadlineCuts\(/.test(plannerDeadline) && !/mergeAgentRunMetadata/.test(plannerDeadline), "规划被截止：累计次数由纯函数算，随交还写入（不另调 mergeAgentRunMetadata）");
  const requeue = between(proc, "async function requeueAsContinuation(", "\n  }\n");
  ok(/fencedRunUpdate\(\{/.test(requeue) && /metadata:/.test(requeue) && /invocationDeadline: true/.test(requeue) && /attempts: 0/.test(requeue), "交还队列是同一次带防栅栏的写入（attempts 置 0、可带 metadata），事件标明 invocationDeadline", requeue.slice(0, 200));
  ok((proc.match(/deadlineAt/g) ?? []).length === 1, "处理器里只在即时推进构造预算时出现 deadlineAt（预算不写进事件 / 元数据）", (proc.match(/deadlineAt/g) ?? []).length);

  const pv2 = code("src/lib/agent-runtime-v2/process.ts");
  const verifyCalls = pv2.split("await verifyRuntimeV2Run({").slice(1).map((s) => s.slice(0, s.indexOf("});")));
  ok(verifyCalls.length >= 2 && verifyCalls.slice(0, 2).every((c) => /executionBudget: input\.executionBudget/.test(c)), "process.ts 轮次循环里两处核验调用都传时间预算", verifyCalls.length);

  const exec = code("src/lib/agent-runtime-v2/executor.ts");
  const execRaw = raw("src/lib/agent-runtime-v2/executor.ts");
  const claimedFn = exec.slice(exec.indexOf("async function executeClaimedWorkforceStep("));
  const batchSynth = between(claimedFn, "executeWorkforceSynthesisTask({", "});");
  ok(/executionBudget: input\.executionBudget/.test(batchSynth), "批路径把时间预算传给综合汇总");
  const singleSynth = between(exec, "executeWorkforceSynthesisTask({", "});");
  ok(singleSynth.length > 0 && !/executionBudget/.test(singleSynth), "单步路径（不带预算的旧 runtime_v2）的综合调用不变");
  const yAt = claimedFn.indexOf("if (batchContinuation) {");
  ok(yAt > 0 && /nextInvocationDeadlineCuts\(/.test(claimedFn.slice(0, yAt)) && /readInvocationDeadlineCuts\(row\.evidenceJson\)/.test(claimedFn.slice(0, yAt)), "累计次数在 if (batchContinuation) 之前、从认领后的行读出已有次数");
  const yBlock = between(claimedFn, "if (batchContinuation) {", "tool.yielded");
  ok(/deadlineCuts: deadlineCuts\.cuts/.test(yBlock), "任何一次让出写 evidenceJson.continuation 时都带上累计次数（不清零）");
  ok(/INVOCATION_DEADLINE_REPEATED_ERROR/.test(claimedFn.slice(0, yAt)), "满 3 次后再被截止：转入既有失败分支（错误信息 INVOCATION_DEADLINE_REPEATED）");
  ok(/if \(batchContinuation\)[\s\S]{0,600}completedAt: null/.test(execRaw) && /if \(batchContinuation\)[\s\S]{0,900}attemptCount: Math\.max\(0, row\.attemptCount - 1\)/.test(exec), "让出分支的既有字符窗口不变（600 字符内 completedAt: null；900 字符内回滚尝试次数）");
  ok(!exec.includes("ok: false, continuation"), "执行器里不出现 ok: false, continuation");

  const tools = code("src/lib/tender-workforce/tools.ts");
  const riskFn = between(tools, "async function handleRiskAnalysis(", "async function handleClarificationDraft(");
  const legacyAt = riskFn.indexOf("db.tenderExtractedRequirement.findMany");
  ok(/planInvocationModelCall\("risk_legacy", ctx\.executionBudget\)/.test(riskFn.slice(legacyAt)), "风险分析旧分支用 ctx.executionBudget");
  ok(legacyAt > 0 && !/createCompletion|planInvocationModelCall/.test(riskFn.slice(0, legacyAt)), "风险分析的 canonical 投影分支不调模型（与现在相同）");
  ok(/INVOCATION_DEADLINE_PHASE_SKIP/.test(riskFn) && /INVOCATION_DEADLINE_PHASE_CUT/.test(riskFn) && /call\.deadlineBound && isInvocationAbortError\(err\)/.test(riskFn), "风险旧分支被截止中止或没发出时返回 continuation（行为见隔离库 [7]）");

  const ver = code("src/lib/agent-runtime-v2/verifier.ts");
  const modelVerify = between(ver, "async function modelVerify(", "export async function verifyRuntimeV2Run(");
  ok(/planInvocationModelCall\("verifier", input\.executionBudget\)/.test(modelVerify) && /if \(!call\.send\)\s*\{?\s*return input\.deterministic;/.test(modelVerify), "核验：时间不够不发复核请求，按确定性结论（行为见隔离库 [6]）");
  ok(/catch \{\s*return input\.deterministic;\s*\}/.test(modelVerify), "核验：复核出错（含被中止）仍退回确定性结论");
  ok(/executionBudget: input\.executionBudget/.test(between(ver, "export async function verifyRuntimeV2Run(", "applyDeterministicHardFloor(deterministic")), "verifyRuntimeV2Run 把预算交给模型复核");

  const syn = code("src/lib/workforce-runtime/synthesis.ts");
  ok(/planInvocationModelCall\("synthesis", input\.executionBudget\)/.test(syn), "综合汇总按预算算这次请求发不发、超时多少");
  ok(!/deadlineAt/.test(syn) && !/workflow:/.test(syn), "综合汇总不读 deadlineAt、不加调用日志类别（G4 = C）");
  const plannerCode = code("src/lib/agent-runtime-v2/planner.ts");
  ok(/planInvocationModelCall\("planner", input\.executionBudget\)/.test(plannerCode), "规划按预算算这次请求发不发、超时多少");
  // P1：真实请求那一段（createCompletion({ … })）里把超时带给统一 Model Runtime——不让注入口那一行满足断言。
  // 行为另见 invocation-deadline-real-sdk.test.ts（综合 / 规划）与隔离库 [6] [7]（核验 / 风险旧分支，本机假服务）。
  const realCall = (src: string) => {
    const at = src.indexOf("createCompletion({");
    return at < 0 ? "" : src.slice(at, src.indexOf("});", at));
  };
  for (const [label, src] of [
    ["综合汇总 synthesis.ts", syn],
    ["规划 planner.ts", plannerCode],
    ["核验 verifier.ts", ver],
    ["风险分析旧分支 tools.ts", riskFn],
  ] as const) {
    const call = realCall(src);
    ok(call.length > 0 && /\.\.\.\(call\.timeoutMs !== undefined \? \{ timeoutMs: call\.timeoutMs \} : \{\}\)/.test(call), `${label}：真实请求 createCompletion({…}) 里带 timeoutMs`, call.slice(0, 120));
  }

  const flagsCode = code("src/lib/agent-runtime-v2/flags.ts");
  const flagImports = [...flagsCode.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  ok(flagImports.length === 0, "冻结区 flags.ts 不引用任何模块（「被中止」的判定挪到 src/lib/ai/abort-error.ts，S2）", flagImports);
  const abortCode = code("src/lib/ai/abort-error.ts");
  ok(/from "openai"/.test(abortCode) && /export function isInvocationAbortError\(/.test(abortCode), "src/lib/ai/abort-error.ts 只取 openai 的错误类做判定");
  for (const f of ["src/lib/agent-runtime-v2/planner.ts", "src/lib/workforce-runtime/synthesis.ts", "src/lib/tender-workforce/tools.ts"]) {
    ok(/import \{ isInvocationAbortError \} from "@\/lib\/ai\/abort-error";/.test(code(f)), `${path.basename(f)} 从 src/lib/ai/abort-error 取「被中止」判定`);
  }
  const adapters = code("src/lib/agent-runtime-v2/adapters.ts");
  ok(/reason: "TIME_BUDGET_YIELD" \| "INVOCATION_DEADLINE"/.test(adapters), "continuation 的理由多一个取值 INVOCATION_DEADLINE（TIME_BUDGET_YIELD 保留）");

  const route = code("src/app/api/cron/agent-runs/route.ts");
  ok(/workforceSkippedForBudget: workforce\.skippedForBudget/.test(route) && /workforceDeadlineContinuations: workforce\.deadlineContinuations/.test(route), "路由把两个计数写进自动化运行记录元数据");
  ok(/workforceYieldedContinuations: workforce\.yieldedContinuations/.test(route), "既有 workforceYieldedContinuations 不变（只计让出）");
  ok(/shouldFireContinuationTrigger\(\{\s*\.\.\.continuationTriggerInputFrom\(workforce\),/.test(route), "路由用同一个纯函数算「留下的工作」，交给自触发判定（纯函数行为见「自触发」组）");
  ok(/data: \{ \.\.\.result, workforce \}/.test(route), "响应的 workforce 对象整体带出（含 skippedForBudget / deadlineContinuations）");

  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
