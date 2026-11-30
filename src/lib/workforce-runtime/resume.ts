/**
 * Phase 2C-1 — Unified Human Pause/Resume Contract（设计 §17）
 *
 * resumeWorkforceJob()：Workforce Job 从等待态（awaiting_approval / needs_human）
 * 恢复的**单一入口**。approval 触发源收敛到这里（resumeRuntimeV2AfterApproval
 * 对 workforce_job 只做 reconcile，requeue 统一经本函数），消除
 * assistant-reconcile / supervisor / V2 三线顺序竞态。
 *
 * 关键性质（设计 §17）：
 * - 步骤 1–10 幂等可重入：重复触发在状态断言处短路，或在 CAS requeue 处落败；
 * - duplicate resume 由 requeue CAS + 下游 claimRunLease 天然去重；
 * - cancelled 断言优先级最高（防 resume-after-cancel）；
 * - metadata 只取身份锚点（initiatedByUserId），一切权限现查
 *   （resolveRuntimeV2Principal：user.active + membership.active）；
 * - attempts 不惩罚（恢复是有效进展，2A BLOCKER 2 语义）。
 *
 * 2C-2 挂载点（本片不实现）：resource freshness（§9）/ scope 重查（§17.7）/
 * approval freshness（§10）三道门在步骤 5 与 10 之间插入。
 *
 * 过期审批 reconcile（设计 §8E）：expireOverdueApprovals 标记过期后调用
 * reconcileWorkforceRunsAfterApprovalExpiry —— 过期 ≠ 拒绝 ≠ 自动重新申请，
 * run 从 awaiting_approval 转 needs_human 交人决定，不再永久卡死。
 *
 * FIX-20b（continueFailedWorkforceStepsInTx，文件末尾）：「从失败的这一步继续」的通用部分——
 * 在调用方给的事务里把停在需要人工处理的 Job 放回排队、失败步骤改回待开始；与 resumeWorkforceJob 互不相干，
 * resumeWorkforceJob 的状态规则一行不改。
 */

import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { appendAgentRunEvent, appendAgentRunEventInTx } from "@/lib/agent-runtime/run";
import { checkResumeFreshness } from "./resume-freshness";
import {
  runtimeFromRunMetadata,
  runtimeContextToTelemetry,
} from "@/lib/ai/runtime-context";
import {
  WORKFORCE_JOB_RUN_TYPE,
  WORKFORCE_ACTIVE_STATUSES,
} from "./constants";

export type WorkforceResumeTrigger =
  | "approval_decided"
  | "clarification_answered"
  | "auth_completed"
  | "manual"
  | "scheduled";

/** 允许 resume 的等待态（设计 §4：等待 ≠ 失败） */
export const WORKFORCE_RESUMABLE_STATUSES = [
  "awaiting_approval",
  "needs_human",
] as const;

/**
 * manual resume 白名单（Final Review FIX 2）：仅 PERMISSION_CHANGED 类
 * 等待原因允许 manual 恢复（且必须经步骤 4 principal 现查确认已恢复）。
 * 对应 resolveRuntimeV2Principal 的失效码。
 */
export const MANUAL_RESUMABLE_PERMISSION_CODES = [
  "USER_INACTIVE",
  "NO_MEMBERSHIP",
  "MEMBERSHIP_INACTIVE",
] as const;

export type WorkforceResumeResult =
  /** CAS requeue 成功，job.resumed 已写入 */
  | { ok: true; status: "requeued" }
  /** 幂等短路：已在队列/执行中（含并发触发时 CAS 落败） */
  | { ok: true; status: "already_active" }
  /** 人工要求未满足（如仍有 pending PendingAction）——保持等待，无副作用 */
  | { ok: false; status: "waiting_human"; reason: string }
  /** 终态/取消/非 workforce_job——拒绝恢复 */
  | { ok: false; status: "not_resumable"; reason: string }
  /** 门禁拦截（principal 失效等）——已 park 并写 job.resume_blocked */
  | {
      ok: false;
      status: "blocked";
      /** T5-P0C：三道 freshness 门各自独立标识，绝不与 principal 混同 */
      blockedBy: "principal" | "actor_stale" | "scope_stale" | "policy_stale";
      reason: string;
    };

function stepActionIds(step: {
  pendingActionId: string | null;
  evidenceJson: unknown;
}): string[] {
  const fromEvidence = (
    step.evidenceJson as { pendingActionIds?: string[] } | null
  )?.pendingActionIds;
  if (Array.isArray(fromEvidence) && fromEvidence.length > 0) {
    return fromEvidence.filter((x): x is string => typeof x === "string");
  }
  return step.pendingActionId ? [step.pendingActionId] : [];
}

export async function resumeWorkforceJob(input: {
  orgId: string;
  runId: string;
  trigger: WorkforceResumeTrigger;
  /** 触发恢复的人（审批人/回答人）——仅记录，绝不成为执行身份 */
  humanActorUserId?: string | null;
}): Promise<WorkforceResumeResult> {
  const { orgId, runId, trigger } = input;

  // 1. load Job + runType 断言
  const run = await db.agentRun.findFirst({
    where: { id: runId, orgId },
  });
  if (!run) {
    return { ok: false, status: "not_resumable", reason: "RUN_NOT_FOUND" };
  }
  if (run.runType !== WORKFORCE_JOB_RUN_TYPE) {
    return { ok: false, status: "not_resumable", reason: "NOT_WORKFORCE_JOB" };
  }

  // 2. resumable state 断言——cancelled 优先级最高（防 resume-after-cancel）
  if (run.status === "cancelled" || run.status === "failed" || run.status === "completed") {
    await appendAgentRunEvent({
      orgId,
      runId,
      eventType: "job.resume_blocked",
      title: "恢复被拒绝：Job 已处于终态",
      payload: { blockedBy: "state", detail: run.status, trigger },
      visibleToUser: false,
    });
    return {
      ok: false,
      status: "not_resumable",
      reason: `TERMINAL_STATE:${run.status}`,
    };
  }
  if (
    run.status === "queued" ||
    (WORKFORCE_ACTIVE_STATUSES as readonly string[]).includes(run.status)
  ) {
    // 幂等：已恢复/执行中，重复触发无害且不写事件
    return { ok: true, status: "already_active" };
  }
  if (
    !(WORKFORCE_RESUMABLE_STATUSES as readonly string[]).includes(run.status)
  ) {
    return {
      ok: false,
      status: "not_resumable",
      reason: `NOT_RESUMABLE_STATE:${run.status}`,
    };
  }

  // 2b. trigger fail-closed（2C-1 边界）：clarification 回答持久化 /
  //     auth challenge 解决 / scheduled 重查的 requirement-resolved 证据
  //     链均归 2C-3/2C-4——不能仅凭 trigger 字符串就视为已解决并 requeue。
  if (
    trigger === "clarification_answered" ||
    trigger === "auth_completed" ||
    trigger === "scheduled"
  ) {
    return {
      ok: false,
      status: "waiting_human",
      reason: `NOT_IMPLEMENTED_FOR_2C1:${trigger}`,
    };
  }
  // 2c. manual fail-closed（Final Review FIX 2）：manual 不是万能恢复按钮。
  //     基于持久化等待原因（run.errorCode）白名单：2C-1 只允许
  //     PERMISSION_CHANGED 类（principal 失效码——后续步骤 4 会现查确认
  //     身份已恢复）。approval_expired / approval_rejected /
  //     clarification_required / conflict / auth 等一律 fail-closed，
  //     真正的 replan / clarification answer / human edit 归 2C-3。
  if (trigger === "manual" && run.status === "needs_human") {
    const code = run.errorCode ?? "";
    if (
      !(MANUAL_RESUMABLE_PERMISSION_CODES as readonly string[]).includes(code)
    ) {
      return {
        ok: false,
        status: "waiting_human",
        reason: `REQUIRES_REPLAN_OR_RESOLUTION:${code || "unknown"}`,
      };
    }
  }

  // 3. restore runtime identity（19 字段；只取身份/correlation，不取权限）
  const runtime = runtimeFromRunMetadata(run);
  const correlation = runtimeContextToTelemetry(runtime);

  // 4. resolve current principal（user.active + membership 现查，非快照）
  const { resolveRuntimeV2Principal } = await import(
    "@/lib/agent-runtime-v2/principal"
  );
  const principal = await resolveRuntimeV2Principal({
    orgId,
    runId,
    approvalActorUserId: input.humanActorUserId ?? null,
  });
  if (!principal.ok) {
    // park needs_human(PERMISSION_CHANGED)：等待态无租约，用状态 CAS 保原子
    const parked = await db.agentRun.updateMany({
      where: {
        id: runId,
        orgId,
        runType: WORKFORCE_JOB_RUN_TYPE,
        status: { in: [...WORKFORCE_RESUMABLE_STATUSES] },
      },
      data: {
        status: "needs_human",
        errorCode: principal.code,
        errorMessage: principal.error,
        leaseExpiresAt: null,
        nextAttemptAt: null,
        attempts: 0,
      },
    });
    if (parked.count > 0) {
      await appendAgentRunEvent({
        orgId,
        runId,
        eventType: "job.resume_blocked",
        title: "恢复被拦截：执行主体身份失效",
        payload: {
          blockedBy: "principal",
          detail: principal.code,
          trigger,
          correlation,
        },
        visibleToUser: false,
      });
      await appendAgentRunEvent({
        orgId,
        runId,
        eventType: "job.waiting_human",
        title: "执行主体身份失效，需要人工处理",
        payload: {
          humanRequirement: { type: "PERMISSION_CHANGED", detail: principal.code },
          correlation,
        },
        visibleToUser: true,
      });
    }
    return {
      ok: false,
      status: "blocked",
      blockedBy: "principal",
      reason: principal.code,
    };
  }

  // 5. human requirement resolved 检查（approval 分支）：
  //    关联 PendingAction 必须全部离开 pending，且 awaiting 步骤已被 reconcile
  //    为终态（reconcile 由 resumeRuntimeV2AfterApproval / 过期 reconcile 先行）。
  //    未满足 → 保持等待（幂等，重复触发无害，不写事件）。
  const pendingActions = await db.pendingAction.count({
    where: { agentRunId: runId, orgId, status: "pending" },
  });
  if (pendingActions > 0) {
    return {
      ok: false,
      status: "waiting_human",
      reason: `PENDING_ACTIONS:${pendingActions}`,
    };
  }

  // 5b. reject fail-closed（Final Review FIX 1）：存在 rejected 的关联
  //     PendingAction（含 executed+rejected 混合——已有部分副作用时更须
  //     交人）→ Job 必须 needs_human(approval_rejected)，不得自动继续。
  //     Step 保持 reconcile 出的真实业务结果（skipped/partially_executed）
  //     不改写。reject 后的重规划/继续归 2C-3。
  const rejectedActions = await db.pendingAction.findMany({
    where: { agentRunId: runId, orgId, status: "rejected" },
    select: { id: true },
  });
  if (rejectedActions.length > 0) {
    const parked = await db.agentRun.updateMany({
      where: {
        id: runId,
        orgId,
        runType: WORKFORCE_JOB_RUN_TYPE,
        status: { in: [...WORKFORCE_RESUMABLE_STATUSES] },
        // 幂等：已 park 为 approval_rejected 时不重复写（errorCode 不同才转）
        NOT: { status: "needs_human", errorCode: "approval_rejected" },
      },
      data: {
        status: "needs_human",
        errorCode: "approval_rejected",
        errorMessage: "审批被拒绝，需要人工决定后续（重新规划或放弃）",
        leaseExpiresAt: null,
        nextAttemptAt: null,
        attempts: 0,
      },
    });
    if (parked.count > 0) {
      await appendAgentRunEvent({
        orgId,
        runId,
        eventType: "job.waiting_human",
        title: "审批被拒绝，需要人工处理",
        payload: {
          humanRequirement: {
            type: "APPROVAL_REJECTED",
            refs: { pendingActionIds: rejectedActions.map((a) => a.id) },
          },
          trigger,
          correlation,
        },
        visibleToUser: true,
      });
    }
    return {
      ok: false,
      status: "waiting_human",
      reason: "APPROVAL_REJECTED",
    };
  }

  const awaitingSteps = await db.agentRunStep.count({
    where: { runId, orgId, status: "awaiting_approval" },
  });
  if (awaitingSteps > 0) {
    return {
      ok: false,
      status: "waiting_human",
      reason: `UNRECONCILED_AWAITING_STEPS:${awaitingSteps}`,
    };
  }

  // 6–8. T5-P0C §11/§12：三道 freshness 门（TOCTOU 防护）。
  //      批准时允许 ≠ 恢复执行时仍允许——必须在真正恢复前重查，
  //      而不是只在 Approve API 查一次。任一门失败即 park，不推进执行。
  const freshness = await checkResumeFreshness({
    orgId,
    runId,
    userId: principal.userId,
    role: principal.role,
    runMetadata: run.metadata as Record<string, unknown> | null,
  });
  if (!freshness.ok) {
    const blockedBy =
      freshness.code === "ACTOR_STALE"
        ? ("actor_stale" as const)
        : freshness.code === "SCOPE_STALE"
          ? ("scope_stale" as const)
          : ("policy_stale" as const);
    // 复用既有 park 形状：CAS 置 needs_human + 双事件（与 principal 门同构）
    await db.agentRun
      .updateMany({
        where: { id: runId, orgId, runType: WORKFORCE_JOB_RUN_TYPE },
        data: {
          status: "needs_human",
          errorCode: freshness.code.toLowerCase(),
          errorMessage: `恢复前校验未通过：${freshness.code}（${freshness.reason}）`,
        },
      })
      .catch(() => {});
    await appendAgentRunEvent({
      orgId,
      runId,
      eventType: "job.resume_blocked",
      title: "恢复被拦截：执行前校验未通过",
      payload: { blockedBy, code: freshness.code, reason: freshness.reason },
      visibleToUser: true,
    }).catch(() => {});
    await appendAgentRunEvent({
      orgId,
      runId,
      eventType: "job.waiting_human",
      title: "需要人工处理",
      payload: {
        humanRequirement: { type: "PERMISSION_CHANGED", detail: freshness.code },
      },
      visibleToUser: true,
    }).catch(() => {});
    return {
      ok: false,
      status: "blocked",
      blockedBy,
      reason: `${freshness.code}:${freshness.reason}`,
    };
  }
  // 9. Task checkpoint 无需动作：steps 即 checkpoint，claim 后
  //    refreshReadySteps 从 step statuses 全量重算 ready 集合。

  // 10. CAS requeue：attempts 不惩罚（恢复是有效进展，2A 语义）。
  //     count=0 = 并发触发已处理 → 幂等 already_active。
  const requeued = await db.agentRun.updateMany({
    where: {
      id: runId,
      orgId,
      runType: WORKFORCE_JOB_RUN_TYPE,
      status: { in: [...WORKFORCE_RESUMABLE_STATUSES] },
    },
    data: {
      status: "queued",
      nextAttemptAt: new Date(),
      leaseExpiresAt: null,
      attempts: 0,
    },
  });
  if (requeued.count === 0) {
    return { ok: true, status: "already_active" };
  }

  await appendAgentRunEvent({
    orgId,
    runId,
    eventType: "job.resumed",
    title: "Workforce Job 已恢复",
    payload: {
      // §18 统一结构
      trigger,
      principalUserId: principal.userId,
      humanActorUserId: input.humanActorUserId ?? null,
      // 兼容别名（2A job.resumed 既有字段名，消费方/测试不破）
      executionPrincipalUserId: principal.userId,
      approvalActorUserId: input.humanActorUserId ?? null,
      correlation,
    },
    visibleToUser: true,
  });

  // 11–12. durable processor claim + continue：由下一个 cron slice 的
  //        claimRunLease（原子 CAS）完成——多触发源并发最多一个 claim 成功。
  return { ok: true, status: "requeued" };
}

/**
 * §8E — 过期 PendingAction 的 run/step reconcile（纯增量）。
 *
 * expireOverdueApprovals 把过期草稿标 failed 之后调用本函数：
 * - 仅处理 runType=workforce_job 且仍卡在 awaiting_approval 的 run
 *   （legacy runtime_v2 / assistant 行为不变）；
 * - awaiting 步骤：关联 action 全部离开 pending → step failed
 *   (errorCode=approval_expired)，审批状态快照并入 outputJson；
 * - run 的关联 pending action 清零后 → CAS 转 needs_human +
 *   job.waiting_human(humanRequirement: APPROVAL_REQUIRED/expired)。
 *   过期 ≠ 拒绝 ≠ 自动重新申请——由人决定重发起或放弃（§13 loop guard）。
 * - 幂等：重复调用时 run 已离开 awaiting_approval，直接跳过。
 */
export async function reconcileWorkforceRunsAfterApprovalExpiry(
  expiredActions: {
    id: string;
    orgId: string | null;
    agentRunId: string | null;
  }[],
): Promise<{ reconciledRuns: number }> {
  const byRun = new Map<string, { orgId: string; actionIds: string[] }>();
  for (const a of expiredActions) {
    if (!a.agentRunId || !a.orgId) continue;
    const entry = byRun.get(a.agentRunId) ?? { orgId: a.orgId, actionIds: [] };
    entry.actionIds.push(a.id);
    byRun.set(a.agentRunId, entry);
  }

  // 自愈兜底：某轮 reconcile 异常后，过期 action 已离开 pending、不会再
  // 进入本轮集合——额外扫描仍卡 awaiting_approval 的 workforce run 中
  // 已有过期失败记录的关联 action，保证跨 cron 轮次收敛（幂等）。
  // （PendingAction.agentRunId 为普通列，无 relation——分两步查。）
  const stuckWorkforceRuns = await db.agentRun.findMany({
    where: { runType: WORKFORCE_JOB_RUN_TYPE, status: "awaiting_approval" },
    select: { id: true, orgId: true },
    take: 100,
  });
  if (stuckWorkforceRuns.length > 0) {
    const stuckCandidates = await db.pendingAction.findMany({
      where: {
        status: "failed",
        failureReason: "已过期",
        agentRunId: { in: stuckWorkforceRuns.map((r) => r.id) },
      },
      select: { id: true, orgId: true, agentRunId: true },
      take: 200,
    });
    for (const a of stuckCandidates) {
      if (!a.agentRunId || !a.orgId) continue;
      const entry = byRun.get(a.agentRunId) ?? {
        orgId: a.orgId,
        actionIds: [],
      };
      if (!entry.actionIds.includes(a.id)) entry.actionIds.push(a.id);
      byRun.set(a.agentRunId, entry);
    }
  }

  if (byRun.size === 0) return { reconciledRuns: 0 };

  const { reconcilePendingActionsForStep, shouldSkipReconcile } = await import(
    "@/lib/agent-runtime-v2/reconcile-approval"
  );

  let reconciledRuns = 0;
  for (const [runId, { orgId, actionIds }] of byRun) {
    const run = await db.agentRun.findFirst({
      where: {
        id: runId,
        orgId,
        runType: WORKFORCE_JOB_RUN_TYPE,
        status: "awaiting_approval",
      },
    });
    if (!run) continue; // 非 workforce / 已离开等待态（幂等）

    const steps = await db.agentRunStep.findMany({
      where: { runId, orgId, status: "awaiting_approval" },
    });
    for (const step of steps) {
      if (shouldSkipReconcile(step.status)) continue;
      const ids = stepActionIds(step);
      // 该 step 必须关联本轮/历史真实 expired winner，否则不属于 expiry
      // reconcile 的管辖（防止 stale snapshot 误伤无关步骤）
      const stepExpiredIds = actionIds.filter((id) => ids.includes(id));
      if (stepExpiredIds.length === 0) continue;

      const actions = await db.pendingAction.findMany({
        where: { id: { in: ids }, orgId },
        select: { id: true, status: true },
      });
      const decision = reconcilePendingActionsForStep({
        expectedPendingActionIds: ids,
        found: actions,
      });
      // 仍有 pending/approved 未决 action → 该步骤继续等待
      if (decision.stepStatus === "awaiting_approval") continue;
      // 只把"失败类"判定标为 approval_expired；completed/skipped/
      // partially_executed（如 stale snapshot 中 action 实际已 executed）
      // 属审批 resume 线的收敛职责——expiry 不得把这类步骤降级为 failed
      if (
        decision.stepStatus !== "failed" &&
        decision.stepStatus !== "needs_human"
      ) {
        continue;
      }

      await db.agentRunStep.update({
        where: { id: step.id },
        data: {
          status: "failed",
          errorCode: "approval_expired",
          errorMessage: "审批已过期，动作未执行",
          completedAt: new Date(),
          outputJson: JSON.parse(
            JSON.stringify({
              ...(typeof step.outputJson === "object" && step.outputJson
                ? step.outputJson
                : {}),
              approvalStatuses: actions,
              reconcile: decision,
              expiredActionIds: stepExpiredIds,
            }),
          ),
        },
      });
    }

    // run 级门槛（fail-closed）：
    // 1) pending / approved 均属 unresolved（approved 尚待执行）——存在则继续等；
    // 2) 仍有 awaiting_approval 的 Step（如非失败类 decision 留给审批线收敛）
    //    ——存在则不转 needs_human，保持 awaiting 等审批线 resume。
    const stillUnresolved = await db.pendingAction.count({
      where: {
        agentRunId: runId,
        orgId,
        status: { in: ["pending", "approved"] },
      },
    });
    if (stillUnresolved > 0) continue;
    const stillAwaitingSteps = await db.agentRunStep.count({
      where: { runId, orgId, status: "awaiting_approval" },
    });
    if (stillAwaitingSteps > 0) continue;

    const runtime = runtimeFromRunMetadata(run);
    const parked = await db.agentRun.updateMany({
      where: { id: runId, orgId, status: "awaiting_approval" },
      data: {
        status: "needs_human",
        errorCode: "approval_expired",
        errorMessage: "审批已过期，需要人工决定重新发起或放弃",
        leaseExpiresAt: null,
        nextAttemptAt: null,
        attempts: 0,
      },
    });
    if (parked.count === 0) continue;

    await appendAgentRunEvent({
      orgId,
      runId,
      eventType: "job.waiting_human",
      title: "审批已过期，需要人工处理",
      payload: {
        humanRequirement: {
          type: "APPROVAL_REQUIRED",
          detail: "expired",
          refs: { pendingActionIds: actionIds },
        },
        correlation: runtimeContextToTelemetry(runtime),
      },
      visibleToUser: true,
    });
    reconciledRuns += 1;
  }
  return { reconciledRuns };
}

/* ══════════════ FIX-20b：从失败的这一步继续（通用部分，在调用方的事务里） ══════════════ */

/**
 * 继续的条件更新没有命中（判定之后状态被别人改了）。抛出它让调用方的整个事务回滚——
 * Job、步骤与域回调里的写入要么全部生效、要么都不生效。
 */
export class WorkforceContinueConflictError extends Error {
  constructor(readonly part: "run" | "steps" | "domain") {
    super(`WORKFORCE_CONTINUE_CONFLICT:${part}`);
    this.name = "WorkforceContinueConflictError";
  }
}

/**
 * 运行时一侧允许「从失败的这一步继续」的 needs_human 错误码（第一轮修订 A8）：调用方传入的集合只能是它的子集——
 * 执行器的依赖无法推进、验证器的结果没有通过校验。身份失效、审批被拒 / 过期、澄清等等待原因一律不在其中
 * （那些由 resumeWorkforceJob 按 2C-1 规则处理）。
 */
export const CONTINUE_ALLOWED_FROM_ERROR_CODES: readonly string[] = ["blocked_graph", "verification_failed"];

export type ContinueFailedWorkforceStepsInput = {
  orgId: string;
  runId: string;
  /** 允许继续的「需要人工处理」错误码（由业务域给，运行时不认业务语义） */
  fromErrorCodes: readonly string[];
  /** 判定时取到的失败步骤（id）；重置时仍须为 failed，命中数必须等于它的大小 */
  failedStepIds: readonly string[];
  /** 点继续的人：只记录在恢复事件里，绝不成为执行身份（执行身份照旧由处理器按 metadata.initiatedByUserId 现查） */
  humanActorUserId: string;
  /** 恢复事件 payload.trigger */
  trigger: string;
  /** 恢复事件里额外带的字段（如第几次继续） */
  eventPayload?: Record<string, unknown>;
  /** 恢复事件标题 */
  eventTitle: string;
  /**
   * 同一事务里的域写入（如招投标把分析记录改回分析中、写审计）。
   * 返回 false = 域状态已被别人改了，整个事务回滚。
   */
  onReset: (tx: Prisma.TransactionClient, ctx: { stepKeys: string[] }) => Promise<boolean>;
};

/**
 * 在调用方给的事务里：Job 从 needs_human 放回排队（与审批恢复第 10 步同一写法），失败步骤改回 pending、
 * 尝试次数清零，清掉错误码 / 错误原文 / 完成时间 / 产出 / 执行记录（执行记录里有被截止截断的次数），
 * 已完成步骤一律不动；随后调用域回调，最后写一条用户可见的 job.resumed。
 * 任一条件更新没命中就抛 WorkforceContinueConflictError（调用方的事务随之回滚）。
 * 不推进时间片：由下一次定时触发的既有队列处理认领。
 *
 * **调用方须持有业务域的发起锁**（招投标：FIX-18 的 runWithTenderStartLock，tx 就是持锁事务），
 * 并且已经在锁内复查过业务条件；本函数不拿锁、不判业务。全仓只有 tender-workforce/trigger-service.ts 调用它
 * （continue-eligibility.test.ts 源码断言）。
 */
export async function continueFailedWorkforceStepsInTx(
  tx: Prisma.TransactionClient,
  input: ContinueFailedWorkforceStepsInput,
): Promise<{ stepKeys: string[]; principalUserId: string | null }> {
  if (input.failedStepIds.length === 0) throw new WorkforceContinueConflictError("steps");
  // 只认运行时允许的那两种错误码（A8）：调用方多传的一律去掉，一个都不剩就不放行
  const fromErrorCodes = input.fromErrorCodes.filter((c) => CONTINUE_ALLOWED_FROM_ERROR_CODES.includes(c));
  if (fromErrorCodes.length === 0) throw new WorkforceContinueConflictError("run");
  const run = await tx.agentRun.findFirst({
    where: { id: input.runId, orgId: input.orgId, runType: WORKFORCE_JOB_RUN_TYPE },
    select: { metadata: true },
  });
  if (!run) throw new WorkforceContinueConflictError("run");

  const requeued = await tx.agentRun.updateMany({
    where: {
      id: input.runId,
      orgId: input.orgId,
      runType: WORKFORCE_JOB_RUN_TYPE,
      status: "needs_human",
      errorCode: { in: fromErrorCodes },
    },
    data: {
      status: "queued",
      attempts: 0,
      nextAttemptAt: new Date(),
      leaseExpiresAt: null,
      errorCode: null,
      errorMessage: null,
      completedAt: null,
    },
  });
  if (requeued.count !== 1) throw new WorkforceContinueConflictError("run");

  const steps = await tx.agentRunStep.findMany({
    where: { id: { in: [...input.failedStepIds] }, runId: input.runId, orgId: input.orgId, status: "failed" },
    select: { id: true, stepKey: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (steps.length !== input.failedStepIds.length) throw new WorkforceContinueConflictError("steps");
  const reset = await tx.agentRunStep.updateMany({
    where: { id: { in: steps.map((s) => s.id) }, runId: input.runId, orgId: input.orgId, status: "failed" },
    data: {
      status: "pending",
      attemptCount: 0,
      errorCode: null,
      errorMessage: null,
      completedAt: null,
      outputJson: Prisma.DbNull,
      evidenceJson: Prisma.DbNull,
    },
  });
  if (reset.count !== steps.length) throw new WorkforceContinueConflictError("steps");
  const stepKeys = steps.map((s) => s.stepKey);

  if (!(await input.onReset(tx, { stepKeys }))) throw new WorkforceContinueConflictError("domain");

  const meta = (run.metadata && typeof run.metadata === "object" && !Array.isArray(run.metadata) ? run.metadata : {}) as Record<string, unknown>;
  const principalUserId = typeof meta.initiatedByUserId === "string" ? meta.initiatedByUserId : null;
  await appendAgentRunEventInTx(tx, {
    orgId: input.orgId,
    runId: input.runId,
    eventType: "job.resumed",
    title: input.eventTitle,
    // 调用方给的字段先展开，固定字段写在后面，不会被覆盖（A8）
    payload: {
      ...(input.eventPayload ?? {}),
      trigger: input.trigger,
      stepKeys,
      principalUserId,
      humanActorUserId: input.humanActorUserId,
    },
    visibleToUser: true,
  });
  return { stepKeys, principalUserId };
}
