/**
 * Agent Runtime 2.0 Feature Flags（独立于 Supervisor / Digital Employees）
 *
 * 判定顺序：
 * 1. AGENT_RUNTIME_V2_ENABLED 未开 → 关
 * 2. ORG Allowlist 非空且未命中 → 关
 * 3. USER Allowlist 非空且未命中 → 关
 * 4. ROLE Allowlist 非空且未命中 → 关
 * 5. 任一 Allowlist 非空且均已命中 → 开
 * 6. 否则关（Phase 1 不做百分比灰度，避免误开）
 */

import { APIUserAbortError } from "openai";

function envBool(v: string | undefined): boolean {
  if (!v) return false;
  const s = v.trim().toLowerCase();
  return s === "1" || s === "true" || s === "on" || s === "yes";
}

function envList(v: string | undefined): string[] {
  if (!v) return [];
  return v.split(",").map((x) => x.trim()).filter(Boolean);
}

function envInt(v: string | undefined, fallback: number): number {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export type RuntimeV2FlagEnv = Record<string, string | undefined>;

export interface RuntimeV2FlagInput {
  userId: string;
  role?: string | null;
  orgId?: string | null;
  orgCode?: string | null;
}

export function isAgentRuntimeV2EnabledWithEnv(
  input: RuntimeV2FlagInput,
  env: RuntimeV2FlagEnv = process.env,
): boolean {
  if (!envBool(env.AGENT_RUNTIME_V2_ENABLED)) return false;

  const orgAllow = envList(env.AGENT_RUNTIME_V2_ORG_ALLOWLIST);
  const orgHit =
    (!!input.orgId && orgAllow.includes(input.orgId)) ||
    (!!input.orgCode && orgAllow.includes(input.orgCode));
  if (orgAllow.length > 0 && !orgHit) return false;

  const userAllow = envList(env.AGENT_RUNTIME_V2_USER_ALLOWLIST);
  if (userAllow.length > 0 && !userAllow.includes(input.userId)) return false;

  const roleAllow = envList(env.AGENT_RUNTIME_V2_ROLE_ALLOWLIST);
  if (roleAllow.length > 0 && !(input.role && roleAllow.includes(input.role))) {
    return false;
  }

  // Phase 1：必须至少命中 org 或 user 白名单之一，禁止裸开总开关
  if (orgAllow.length === 0 && userAllow.length === 0 && roleAllow.length === 0) {
    return false;
  }
  return true;
}

export function isAgentRuntimeV2Enabled(input: RuntimeV2FlagInput): boolean {
  return isAgentRuntimeV2EnabledWithEnv(input, process.env);
}

export function getRuntimeV2Limits(env: RuntimeV2FlagEnv = process.env) {
  return {
    maxSteps: envInt(env.AGENT_RUNTIME_V2_MAX_STEPS, 8),
    maxToolCalls: envInt(env.AGENT_RUNTIME_V2_MAX_TOOL_CALLS, 12),
    maxRepairs: envInt(env.AGENT_RUNTIME_V2_MAX_REPAIRS, 2),
    maxAttemptsPerStep: envInt(env.AGENT_RUNTIME_V2_MAX_ATTEMPTS_PER_STEP, 2),
    timeoutMs: envInt(env.AGENT_RUNTIME_V2_TIMEOUT_MS, 180_000),
    parallelism: envInt(env.AGENT_RUNTIME_V2_PARALLELISM, 1),
  };
}

/* ══════════════ FIX-15：一次调用守住整次调用的截止时间（纯函数，零副作用） ══════════════
 *
 * 时间预算（RuntimeExecutionBudget）由 cron 路由从 HTTP 请求开始算出：deadlineAt = 开始 + 240 秒。
 * 下面的门槛、单次模型请求的超时与「被中止」判定、被截止截断的累计次数只在这一处定，
 * 处理器（认领 / 开轮 / 规划交还）、执行器（批路径让出）、综合汇总、规划、核验、风险分析旧分支都只用它们。
 * 不带时间预算的调用方（脚本、同步入口、审批后的恢复）一律「行为与以前相同」。
 */

/** 本方计时器与整次调用截止之间留的余量：模型请求最晚在「截止 − 15 秒」被中止 */
export const INVOCATION_SAFETY_MARGIN_MS = 15_000;
/** 认领下一个任务前，整次调用至少还要剩这么多（与 FIX-12 窗口开批门槛对齐） */
export const INVOCATION_CLAIM_MIN_MS = 80_000;
/** 开始每一轮之前，整次调用至少还要剩这么多 */
export const INVOCATION_ROUND_MIN_MS = 60_000;
/** 时间预算本身就小于门槛时（测试、脚本），门槛退为这个值，不会永远不认领 / 不发请求 */
export const INVOCATION_DEGRADED_MIN_MS = 10_000;
/** 同一步（同一个任务的规划）被截止中止累计满这么多次之后，再被截止就按既有失败规则计次（G1 = A） */
export const INVOCATION_DEADLINE_CUT_LIMIT = 3;

export type InvocationModelCallKind = "synthesis" | "risk_legacy" | "planner" | "verifier";

/** 四类模型请求的上限（maxMs）与开工门槛（minMs）；G3 = A（协调会话 2026-11-29 按推荐定，Lucas 授权） */
export const INVOCATION_MODEL_CALL_LIMITS: Readonly<
  Record<InvocationModelCallKind, { readonly maxMs: number; readonly minMs: number }>
> = {
  synthesis: { maxMs: 180_000, minMs: 60_000 },
  risk_legacy: { maxMs: 180_000, minMs: 60_000 },
  planner: { maxMs: 90_000, minMs: 40_000 },
  verifier: { maxMs: 60_000, minMs: 20_000 },
};

/** 截止让出的理由与阶段（写进 continuation、步骤 evidenceJson 与 tool.yielded 事件） */
export const INVOCATION_DEADLINE_REASON = "INVOCATION_DEADLINE" as const;
/** 请求因可用时间到点被中止 */
export const INVOCATION_DEADLINE_PHASE_CUT = "deadline_cut";
/** 可用时间不足开工门槛，没有发出请求 */
export const INVOCATION_DEADLINE_PHASE_SKIP = "deadline_skip";
/** 累计满上限后再被截止：按失败计次时的错误信息 */
export const INVOCATION_DEADLINE_REPEATED_ERROR = `INVOCATION_DEADLINE_REPEATED: 这一步已累计 ${INVOCATION_DEADLINE_CUT_LIMIT} 次因单次处理时间不够被中断，按失败计一次尝试`;

type InvocationBudgetLike = { deadlineAt: number; tickBudgetMs: number };

function usableBudget(budget: InvocationBudgetLike | undefined): InvocationBudgetLike | null {
  if (!budget) return null;
  if (!Number.isFinite(budget.deadlineAt) || !Number.isFinite(budget.tickBudgetMs)) return null;
  if (budget.tickBudgetMs <= 0) return null;
  return budget;
}

/** 整次调用剩余时间够不够认领下一个任务（claim）/ 开始下一轮（round）。不带预算 → 恒为 true */
export function hasInvocationTimeFor(
  kind: "claim" | "round",
  budget: InvocationBudgetLike | undefined,
  now: number = Date.now(),
): boolean {
  const b = usableBudget(budget);
  if (!b) return true;
  const gate = kind === "claim" ? INVOCATION_CLAIM_MIN_MS : INVOCATION_ROUND_MIN_MS;
  const min = b.tickBudgetMs < gate ? INVOCATION_DEGRADED_MIN_MS : gate;
  return b.deadlineAt - now >= min;
}

export type InvocationModelCallPlan =
  | { send: false }
  | {
      send: true;
      /** 交给 createCompletion 的 timeoutMs；不带预算时为 undefined（不设计时器，与以前相同） */
      timeoutMs: number | undefined;
      /** 开工时就定下：可用时间小于上限 = 这次超时由整次调用的截止决定（被中止按截断记，不按失败记） */
      deadlineBound: boolean;
    };

/**
 * 这次模型请求发不发、超时多少、截止是否起作用。
 * 可用时间 = 截止 − 15 秒 − 现在；不足开工门槛不发；超时 = min(上限, 可用时间)。
 * 时间预算本身 − 15 秒小于开工门槛时，开工门槛退为 10 秒。
 */
export function planInvocationModelCall(
  kind: InvocationModelCallKind,
  budget: InvocationBudgetLike | undefined,
  now: number = Date.now(),
): InvocationModelCallPlan {
  const b = usableBudget(budget);
  if (!b) return { send: true, timeoutMs: undefined, deadlineBound: false };
  const { maxMs, minMs } = INVOCATION_MODEL_CALL_LIMITS[kind];
  const startMin =
    b.tickBudgetMs - INVOCATION_SAFETY_MARGIN_MS < minMs ? INVOCATION_DEGRADED_MIN_MS : minMs;
  const available = b.deadlineAt - INVOCATION_SAFETY_MARGIN_MS - now;
  if (available < startMin) return { send: false };
  return {
    send: true,
    timeoutMs: Math.min(maxMs, Math.floor(available)),
    deadlineBound: available < maxMs,
  };
}

/**
 * 一次请求是不是被本方计时器中止：只按错误类型判定，不看错误文案。
 * - 发请求 / 等响应头时被中止：SDK 抛 APIUserAbortError（这个类没有设置 name，只能按类判断）；
 * - 已收到响应头、读响应体时被中止：抛名为 AbortError 的 DOMException（测试注入口抛同名错误模拟）。
 * SDK 自己的连接超时（APIConnectionTimeoutError）、429 限流与余额不足、费用预检拒绝都不算。
 */
export function isInvocationAbortError(err: unknown): boolean {
  if (err instanceof APIUserAbortError) return true;
  if (typeof err !== "object" || err === null) return false;
  return (err as { name?: unknown }).name === "AbortError";
}

function nonNegativeInt(v: unknown): number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;
}

/** 从步骤 evidenceJson.continuation.deadlineCuts 读出已有的截断次数（读不到 → 0） */
export function readInvocationDeadlineCuts(evidenceJson: unknown): number {
  if (!evidenceJson || typeof evidenceJson !== "object" || Array.isArray(evidenceJson)) return 0;
  const c = (evidenceJson as { continuation?: unknown }).continuation;
  if (!c || typeof c !== "object" || Array.isArray(c)) return 0;
  return nonNegativeInt((c as { deadlineCuts?: unknown }).deadlineCuts);
}

/**
 * 累计截断次数怎样记（G1 = A）：
 * - 这次是被截止中止（INVOCATION_DEADLINE / deadline_cut）：已有不足 3 次 → +1，照常让出；已有 3 次 → 次数不变、转为失败；
 * - 其它任何情形（没发出 deadline_skip、其它原因的让出、没有让出）：次数原样保留。
 */
export function nextInvocationDeadlineCuts(input: {
  prior: unknown;
  reason?: string;
  phase?: string;
}): { cuts: number; fail: boolean } {
  const prior = nonNegativeInt(input.prior);
  const cut =
    input.reason === INVOCATION_DEADLINE_REASON && input.phase === INVOCATION_DEADLINE_PHASE_CUT;
  if (!cut) return { cuts: prior, fail: false };
  if (prior >= INVOCATION_DEADLINE_CUT_LIMIT) return { cuts: prior, fail: true };
  return { cuts: prior + 1, fail: false };
}

export function describeRuntimeV2Flag(): Record<string, unknown> {
  return {
    enabled: envBool(process.env.AGENT_RUNTIME_V2_ENABLED),
    orgAllowlist: envList(process.env.AGENT_RUNTIME_V2_ORG_ALLOWLIST),
    userAllowlist: envList(process.env.AGENT_RUNTIME_V2_USER_ALLOWLIST),
    roleAllowlist: envList(process.env.AGENT_RUNTIME_V2_ROLE_ALLOWLIST),
    limits: getRuntimeV2Limits(),
  };
}

/** 复杂任务启发式：多步骤 / 跟进处理 / 需要审批写操作 */
export function looksLikeRuntimeV2Goal(goal: string): boolean {
  const t = goal.trim();
  if (t.length < 4) return false;
  const complex =
    /最近的?销售跟进|处理一下|跟进处理|批量|帮我把|整理一下|优先级|高优|需要跟进的客户|pipeline.*跟进|跟进.*pipeline/i.test(
      t,
    );
  const multi =
    (t.includes("并且") || t.includes("然后") || t.includes("同时")) &&
    t.length > 12;
  return complex || multi;
}
