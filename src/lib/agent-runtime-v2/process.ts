import { db } from "@/lib/db";
import { createAgentRun } from "@/lib/agent-runtime/run";
import { LostLeaseError, type RunFence } from "@/lib/agent-runtime/lease";
import type { RuntimeExecutionBudget } from "./adapters";
import { getOrCreateAgentSession } from "@/lib/agent-runtime/session";
import { emitRuntimeV2Event, userFacingRunLabel } from "./events";
import { executeRuntimeV2Round, type StepFailureClassifier } from "./executor";
import {
  isAgentRuntimeV2Enabled,
  looksLikeRuntimeV2Goal,
} from "./flags";
import { planAgentRuntimeV2 } from "./planner";
import { persistPlanAndSteps } from "./persist";
import { verifyRuntimeV2Run } from "./verifier";
import { plannerVisibleRuntimeV2Tools } from "./tool-catalog";
import { WORKFORCE_JOB_RUN_TYPE } from "@/lib/workforce-runtime/constants";
import { readWorkforceTaskSpec } from "@/lib/workforce-runtime/task-contract";
import {
  buildWorkforceHandoffV1,
  extractSynthesisHandoffSummary,
  HANDOFF_TERMINAL_STEP_STATUSES,
  type HandoffTerminalStepStatus,
} from "@/lib/workforce-runtime/handoff";

export type StartRuntimeV2Input = {
  orgId: string;
  userId: string;
  role: string;
  goal: string;
  channel?: string;
  threadId?: string | null;
  userMessageId?: string | null;
  assistantMessageId?: string | null;
};

export type StartRuntimeV2Result =
  | {
      ok: true;
      runId: string;
      status: string;
      userLabel: string;
      clarification?: undefined;
      report?: string;
    }
  | { ok: false; error: string; clarification?: string };

export function shouldRouteToRuntimeV2(input: {
  orgId: string;
  userId: string;
  role: string;
  goal: string;
}): boolean {
  if (
    !isAgentRuntimeV2Enabled({
      orgId: input.orgId,
      userId: input.userId,
      role: input.role,
    })
  ) {
    return false;
  }
  return looksLikeRuntimeV2Goal(input.goal);
}

export async function startAgentRuntimeV2Run(
  input: StartRuntimeV2Input,
): Promise<StartRuntimeV2Result> {
  if (
    !isAgentRuntimeV2Enabled({
      orgId: input.orgId,
      userId: input.userId,
      role: input.role,
    })
  ) {
    return { ok: false, error: "AGENT_RUNTIME_V2_DISABLED" };
  }

  const session = await getOrCreateAgentSession({
    orgId: input.orgId,
    userId: input.userId,
    channel: input.channel ?? "web_assistant",
    channelUserId: input.userId,
    channelConversationId: input.threadId ?? null,
  });

  const created = await createAgentRun({
    orgId: input.orgId,
    sessionId: session.id,
    userMessageId: input.userMessageId ?? undefined,
    runType: "runtime_v2",
    intent: "sales_followup_triage",
    metadata: {
      runtimeVersion: "v2",
      goal: input.goal,
      threadId: input.threadId ?? null,
      initiatedByUserId: input.userId,
      assistantMessageId: input.assistantMessageId ?? null,
      channel: input.channel ?? "web_assistant",
    },
  });
  const runId = created.run.id;

  await db.agentRun.update({
    where: { id: runId },
    data: {
      runtimeVersion: "v2",
      status: "planning",
      startedAt: new Date(),
    },
  });

  await emitRuntimeV2Event({
    orgId: input.orgId,
    runId,
    eventType: "plan.started",
    title: "正在理解目标",
    payload: { goalChars: input.goal.length },
  });

  const planned = await planAgentRuntimeV2({
    orgId: input.orgId,
    userId: input.userId,
    userRole: input.role,
    channel: input.channel ?? "web",
    goal: input.goal,
    // #88：Planner 只能看到有真实执行路径的工具（ghost tool 不可见）
    availableTools: plannerVisibleRuntimeV2Tools(),
    agentRunId: runId,
  });

  if (!planned.ok) {
    await db.agentRun.update({
      where: { id: runId },
      data: {
        status: planned.clarification ? "needs_human" : "failed",
        errorMessage: planned.error,
      },
    });
    return {
      ok: false,
      error: planned.error,
      clarification: planned.clarification,
    };
  }

  await persistPlanAndSteps({
    orgId: input.orgId,
    runId,
    plan: planned.plan,
  });

  // 驱动若干轮直到等待审批或需要验证（Serverless 友好：每轮持久化）
  const processed = await processAgentRuntimeV2Run({
    orgId: input.orgId,
    runId,
    userId: input.userId,
    role: input.role,
    threadId: input.threadId,
    maxRounds: 12,
  });

  return {
    ok: true,
    runId,
    status: processed.status,
    userLabel: userFacingRunLabel(processed.status),
    report: processed.report,
  };
}

/**
 * fence（可选，Phase 2A Final）：workforce_job 由 processor 传入 RunFence，
 * 透传给 executor / verifier；fence 丢失返回 status="lost_lease"，本 worker
 * 不再写任何状态。不传 fence 时（legacy runtime_v2）行为不变。
 */
export async function processAgentRuntimeV2Run(input: {
  orgId: string;
  runId: string;
  userId: string;
  role: string;
  threadId?: string | null;
  maxRounds?: number;
  fence?: RunFence;
  /** T5-P1.1：server-only serverless 执行预算，透传给 executor → AdapterContext */
  executionBudget?: RuntimeExecutionBudget;
  /** FIX-20：步骤失败时的错误码归类（workforce 处理器注入），只透传给 executor */
  classifyStepFailure?: StepFailureClassifier;
}): Promise<{
  status: string;
  report?: string;
  /** T5-P1.1：正常让出时的可观测信息（不参与任何授权/状态判定） */
  yieldedStepKey?: string;
  yieldedPhase?: string;
  yieldedTicks?: number;
}> {
  const maxRounds = input.maxRounds ?? 8;
  try {
    for (let i = 0; i < maxRounds; i++) {
      const run = await db.agentRun.findFirst({
        where: {
          id: input.runId,
          orgId: input.orgId,
          runtimeVersion: "v2",
        },
        select: { status: true },
      });
      if (!run) return { status: "failed", report: "Run not found" };
      if (
        ["completed", "failed", "cancelled", "needs_human", "partially_executed"].includes(
          run.status,
        )
      ) {
        return { status: run.status, report: await buildFinalReport(input.orgId, input.runId) };
      }
      if (run.status === "awaiting_approval") {
        return {
          status: "awaiting_approval",
          report: await buildFinalReport(input.orgId, input.runId),
        };
      }
      if (run.status === "verifying" || run.status === "repairing") {
        await verifyRuntimeV2Run({
          orgId: input.orgId,
          runId: input.runId,
          userId: input.userId,
          fence: input.fence,
          // FIX-15 D5：模型复核不越过整次调用的截止（时间不够就按确定性结论）
          executionBudget: input.executionBudget,
        });
        continue;
      }

      const round = await executeRuntimeV2Round({
        orgId: input.orgId,
        runId: input.runId,
        userId: input.userId,
        role: input.role,
        threadId: input.threadId,
        fence: input.fence,
        executionBudget: input.executionBudget,
        classifyStepFailure: input.classifyStepFailure,
      });

      if (round.status === "lost_lease") {
        return { status: "lost_lease" };
      }
      // T5-P1.1 §20：工具正常让出 —— 立即结束本次 invocation 的 round 循环，
      // 由 Workforce processor 正常回队（不消耗重试预算、不跑 verifier）。
      if (round.status === "yielded") {
        return {
          status: "yielded",
          yieldedStepKey: round.stepKey,
          yieldedPhase: round.phase,
          yieldedTicks: round.ticks,
        };
      }
      if (round.status === "awaiting_approval") {
        return {
          status: "awaiting_approval",
          report: await buildFinalReport(input.orgId, input.runId),
        };
      }
      if (round.status === "ready_for_verification") {
        await verifyRuntimeV2Run({
          orgId: input.orgId,
          runId: input.runId,
          userId: input.userId,
          fence: input.fence,
          // FIX-15 D5：模型复核不越过整次调用的截止（时间不够就按确定性结论）
          executionBudget: input.executionBudget,
        });
        continue;
      }
      if (round.status === "failed" || round.status === "cancelled") {
        return { status: round.status, report: round.status === "failed" ? round.error : undefined };
      }
    }
  } catch (err) {
    // verifier 等 fenced 路径抛出的 LOST_LEASE：立即放弃，禁止任何后续写入
    if (err instanceof LostLeaseError) return { status: "lost_lease" };
    throw err;
  }

  const latest = await db.agentRun.findFirst({
    where: { id: input.runId, orgId: input.orgId },
    select: { status: true },
  });
  return {
    status: latest?.status ?? "executing",
    report: await buildFinalReport(input.orgId, input.runId),
  };
}

/** 审批决策后恢复 V2 Run（执行主体=发起人，非审批人） */
export async function resumeRuntimeV2AfterApproval(input: {
  orgId: string;
  runId: string;
  /** 审批人（仅记录，不作为后续执行主体） */
  approvalActorUserId: string;
}): Promise<{ status: string; report?: string }> {
  const { recordApprovalActor, resolveRuntimeV2Principal } = await import(
    "./principal"
  );
  const {
    reconcilePendingActionsForStep,
    shouldSkipReconcile,
  } = await import("./reconcile-approval");

  // DURABLE_FOLLOWUP_M1（取消安全）：已取消的 Run 不接受任何审批恢复——
  // 下方的 needs_human / executing 写入都是无条件 update，迟到的审批决定
  // 会把已取消任务改回非终态。取消优先级最高（与 resumeWorkforceJob 同一语义）。
  const cancelledRun = await db.agentRun.findFirst({
    where: { id: input.runId, orgId: input.orgId },
    select: { status: true },
  });
  if (cancelledRun?.status === "cancelled") {
    return { status: "cancelled", report: "任务已取消，审批结果不再恢复执行" };
  }

  await recordApprovalActor({
    orgId: input.orgId,
    runId: input.runId,
    approvalActorUserId: input.approvalActorUserId,
  });

  const principal = await resolveRuntimeV2Principal({
    orgId: input.orgId,
    runId: input.runId,
    approvalActorUserId: input.approvalActorUserId,
  });
  if (!principal.ok) {
    await db.agentRun.update({
      where: { id: input.runId },
      data: {
        status: "needs_human",
        errorCode: principal.code,
        errorMessage: principal.error,
      },
    });
    await emitRuntimeV2Event({
      orgId: input.orgId,
      runId: input.runId,
      eventType: "run.needs_human",
      title: "发起人身份失效，需要人工处理",
      payload: {
        code: principal.code,
        approvalActorUserId: input.approvalActorUserId,
      },
    });
    return {
      status: "needs_human",
      report: principal.error,
    };
  }

  const reconcileRun = await db.agentRun.findFirst({
    where: { id: input.runId, orgId: input.orgId },
    select: { runType: true },
  });
  const isWorkforceRun = reconcileRun?.runType === WORKFORCE_JOB_RUN_TYPE;

  const steps = await db.agentRunStep.findMany({
    where: {
      orgId: input.orgId,
      runId: input.runId,
      status: "awaiting_approval",
    },
  });

  let anyNeedsHuman = false;
  let anyPartial = false;
  for (const step of steps) {
    if (shouldSkipReconcile(step.status)) continue;

    const ids =
      (step.evidenceJson as { pendingActionIds?: string[] } | null)
        ?.pendingActionIds ??
      (step.pendingActionId ? [step.pendingActionId] : []);
    const actions = await db.pendingAction.findMany({
      where: { id: { in: ids }, orgId: input.orgId },
      select: { id: true, status: true },
    });
    const decision = reconcilePendingActionsForStep({
      expectedPendingActionIds: ids,
      found: actions,
    });

    if (decision.stepStatus === "awaiting_approval") {
      continue;
    }

    const persistedStatus =
      decision.stepStatus === "needs_human" ? "failed" : decision.stepStatus;
    if (decision.stepStatus === "partially_executed") anyPartial = true;

    // §31/§33：审批 reconcile 使 Step 达到可定义终态时才生成业务 Handoff；
    // completedAt 与 Handoff.createdAt 共用同一 durable 时间，二者在同一
    // update 原子写入（与 Step 结果持久化同边界，§32）
    const reconcileCompletedAt = new Date();
    const mergedOutput: Record<string, unknown> = {
      ...(typeof step.outputJson === "object" && step.outputJson
        ? (step.outputJson as Record<string, unknown>)
        : {}),
      approvalStatuses: actions,
      reconcile: decision,
      approvalActorUserId: input.approvalActorUserId,
      executionPrincipalUserId: principal.userId,
    };
    if (
      isWorkforceRun &&
      (HANDOFF_TERMINAL_STEP_STATUSES as readonly string[]).includes(
        persistedStatus,
      )
    ) {
      const specRead = readWorkforceTaskSpec(step.inputJson);
      if (specRead.kind === "valid") {
        const handoff = buildWorkforceHandoffV1({
          runId: input.runId,
          stepKey: step.stepKey,
          workerKey: specRead.spec.worker.workerKey,
          taskKind: specRead.spec.taskKind,
          stepStatus: persistedStatus as HandoffTerminalStepStatus,
          taskObjective: specRead.spec.objective,
          businessOutput: mergedOutput,
          pendingActionIds: ids,
          completedAt: reconcileCompletedAt,
        });
        if (handoff.ok) {
          mergedOutput.workforceHandoff = handoff.payload;
        } else {
          // fail-closed（§29）：无有效 Handoff 时下游消费门会阻断执行；
          // 这里显式转人工，不静默继续
          anyNeedsHuman = true;
        }
      }
    }

    await db.agentRunStep.update({
      where: { id: step.id },
      data: {
        status: persistedStatus,
        completedAt: reconcileCompletedAt,
        errorCode:
          decision.runHint === "needs_human" ? "approval_reconcile" : null,
        errorMessage:
          decision.runHint === "needs_human" ? decision.reason : null,
        outputJson: JSON.parse(JSON.stringify(mergedOutput)),
      },
    });
    await emitRuntimeV2Event({
      orgId: input.orgId,
      runId: input.runId,
      eventType: "approval.resolved",
      title: step.title,
      payload: {
        stepKey: step.stepKey,
        actions,
        reconcile: decision,
        approvalActorUserId: input.approvalActorUserId,
        executionPrincipalUserId: principal.userId,
      },
    });

    if (decision.runHint === "needs_human") {
      anyNeedsHuman = true;
    }
  }

  if (anyNeedsHuman) {
    await db.agentRun.update({
      where: { id: input.runId },
      data: {
        status: "needs_human",
        errorMessage: "审批结果无法安全 reconcile",
      },
    });
    return {
      status: "needs_human",
      report: await buildFinalReport(input.orgId, input.runId),
    };
  }

  const stillAwaiting = await db.agentRunStep.count({
    where: {
      orgId: input.orgId,
      runId: input.runId,
      status: "awaiting_approval",
    },
  });

  // Phase 2C-1（§17）：workforce_job 的 approval 触发源收敛到单一 resume
  // 入口 resumeWorkforceJob —— 本函数只负责 reconcile（上方 step 终态化），
  // requeue/门禁/幂等全部由 resumeWorkforceJob 承担。不写 executing 等
  // legacy 中间态（durable 队列续跑不需要，且会破坏 resume 的状态断言）。
  if (isWorkforceRun) {
    if (stillAwaiting === 0) {
      const { resumeWorkforceJob } = await import(
        "@/lib/workforce-runtime/resume"
      );
      await resumeWorkforceJob({
        orgId: input.orgId,
        runId: input.runId,
        trigger: "approval_decided",
        humanActorUserId: input.approvalActorUserId,
      });
      // 对外 status 必须与 DB durable state 一致（resume 未放行时不得谎报
      // queued）——直接回读 run 当前状态
      const afterResume = await db.agentRun.findFirst({
        where: { id: input.runId, orgId: input.orgId },
        select: { status: true },
      });
      return {
        status: afterResume?.status ?? "queued",
        report: await buildFinalReport(input.orgId, input.runId),
      };
    }
    return {
      status: "awaiting_approval",
      report: await buildFinalReport(input.orgId, input.runId),
    };
  }

  if (stillAwaiting === 0) {
    await db.agentRun.update({
      where: { id: input.runId },
      data: {
        status: anyPartial ? "partially_executed" : "executing",
      },
    });
  }

  // 部分写操作已执行时仍继续验证剩余步骤，但最终报告会标明部分完成
  if (stillAwaiting === 0 && anyPartial) {
    await db.agentRun.update({
      where: { id: input.runId },
      data: { status: "executing" },
    });
  }

  const runMeta = await db.agentRun.findFirst({
    where: { id: input.runId, orgId: input.orgId },
    select: { metadata: true },
  });
  const metaThreadId =
    runMeta?.metadata &&
    typeof runMeta.metadata === "object" &&
    typeof (runMeta.metadata as Record<string, unknown>).threadId === "string"
      ? ((runMeta.metadata as Record<string, unknown>).threadId as string)
      : null;

  return processAgentRuntimeV2Run({
    orgId: input.orgId,
    runId: input.runId,
    userId: principal.userId,
    role: principal.role,
    threadId: metaThreadId,
    maxRounds: 12,
  });
}

export async function buildFinalReport(
  orgId: string,
  runId: string,
): Promise<string> {
  const run = await db.agentRun.findFirst({
    where: { id: runId, orgId },
    include: {
      steps: true,
      verifications: { orderBy: { attempt: "desc" }, take: 1 },
    },
  });
  if (!run) return "未找到运行记录";

  const plan = run.planJson as { summary?: string; objective?: string } | null;
  // #89：按工具语义定位优先级步骤（模型计划可任意命名 stepKey），
  // 兼容 legacy：无 preferredTool 记录时回退黄金模板字面键
  const prioritize =
    run.steps.find(
      (s) =>
        s.preferredTool === "sales_prioritize_followups" &&
        ["completed", "partially_executed"].includes(s.status),
    ) ?? run.steps.find((s) => s.stepKey === "s5_prioritize");
  const { extractPrioritizedCustomers, topReasons } = await import(
    "@/lib/assistant/runtime-v2-ui"
  );
  const prioritized = extractPrioritizedCustomers(prioritize?.outputJson);

  // 正文只放分析结论；步骤/审批计数/等待提示由 Workbench 卡片承担，避免重复
  const lines: string[] = [];
  lines.push(plan?.summary ?? plan?.objective ?? "销售跟进处理");

  // Phase 2B-1（§28）：workforce run 的显式 Synthesis Task 产出即最终综合
  // 结论——复用现有报告机制，只增一个来源，不重写 Final Report 系统
  if (run.runType === WORKFORCE_JOB_RUN_TYPE) {
    const synthesis = extractSynthesisHandoffSummary(runId, run.steps);
    if (synthesis) {
      lines.push("");
      lines.push(`综合结论（${synthesis.stepKey}）：${synthesis.summary}`);
    }
  }
  if (prioritized.length > 0) {
    lines.push("");
    lines.push("优先客户分析：");
    for (const p of prioritized) {
      lines.push(`- ${p.customerName}（评分 ${p.score}）`);
      for (const reason of topReasons(p.reasons, 3)) {
        lines.push(`  · ${reason}`);
      }
    }
  }
  if (run.verifications[0]) {
    lines.push("");
    lines.push(
      `最终验证：${run.verifications[0].verdict} — ${run.verifications[0].summary}`,
    );
  }
  if (run.status === "needs_human") {
    lines.push("");
    lines.push("需要人工处理未完成项，请查看步骤详情。");
  }
  return lines.join("\n");
}

export async function getRuntimeV2WorkbenchView(orgId: string, runId: string) {
  const run = await db.agentRun.findFirst({
    where: { id: runId, orgId, runtimeVersion: "v2" },
    include: {
      steps: { orderBy: { createdAt: "asc" } },
      verifications: { orderBy: { attempt: "asc" } },
      events: {
        where: { visibleToUser: true },
        orderBy: { sequence: "asc" },
        take: 40,
      },
    },
  });
  if (!run) return null;
  const { extractPrioritizedCustomers } = await import(
    "@/lib/assistant/runtime-v2-ui"
  );
  // #89：按工具语义定位（模型命名计划兼容），legacy 字面键兜底
  const prioritizeStep =
    run.steps.find(
      (s) =>
        s.preferredTool === "sales_prioritize_followups" &&
        ["completed", "partially_executed"].includes(s.status),
    ) ?? run.steps.find((s) => s.stepKey === "s5_prioritize");
  return {
    runId: run.id,
    status: run.status,
    userLabel: userFacingRunLabel(run.status),
    objective:
      (run.planJson as { objective?: string } | null)?.objective ?? null,
    summary: (run.planJson as { summary?: string } | null)?.summary ?? null,
    steps: run.steps.map((s) => ({
      stepKey: s.stepKey,
      title: s.title,
      status: s.status,
      toolName: s.preferredTool,
      preferredTool: s.preferredTool,
      requiresApproval: s.requiresApproval,
      attemptCount: s.attemptCount,
      errorMessage: s.errorMessage,
    })),
    prioritizedCustomers: extractPrioritizedCustomers(
      prioritizeStep?.outputJson,
    ),
    awaitingApprovalStepCount: run.steps.filter(
      (s) => s.status === "awaiting_approval",
    ).length,
    verifications: run.verifications.map((v) => ({
      attempt: v.attempt,
      verdict: v.verdict,
      summary: v.summary,
    })),
    events: run.events.map((e) => ({
      sequence: e.sequence,
      eventType: e.eventType,
      title: e.title,
    })),
    report: await buildFinalReport(orgId, runId),
  };
}
