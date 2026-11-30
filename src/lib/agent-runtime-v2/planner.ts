import { createCompletion } from "@/lib/ai/client";
import { asLegacyReasoningEffort, resolveModelPolicy } from "@/lib/ai/model-policy";
import { isInvocationAbortError } from "@/lib/ai/abort-error";
import { getRuntimeV2Limits, planInvocationModelCall } from "./flags";
import type { RuntimeExecutionBudget } from "./adapters";
import {
  PlannerOutputSchema,
  type PlannerOutput,
  type ToolDescriptor,
} from "./schemas";
import { plannerVisibleRuntimeV2Tools } from "./tool-catalog";

export type PlannerInput = {
  orgId: string;
  userId: string;
  userRole: string;
  channel: string;
  goal: string;
  conversationContext?: unknown;
  currentCustomerId?: string;
  currentQuoteId?: string;
  currentProjectId?: string;
  availableTools?: ToolDescriptor[];
  /**
   * Phase 2B-1（workforce_job 专用）：server-owned Worker 名单。传入时
   * planner 才被允许（且仅被允许）从名单中提议 step.workerKey/taskKind；
   * 名单外的 workerKey 在服务端 applyWorkforceTaskSpecs fail-closed。
   * legacy runtime_v2 不传，行为不变。
   */
  workerRoster?: Array<{
    workerKey: string;
    role: string;
    description?: string;
    taskKinds: string[];
  }>;
  agentRunId?: string;
  /**
   * FIX-15 D3（workforce_job 专用，server-only）：本次 serverless 调用的时间预算。
   * 传入时规划的模型请求带超时（min(90 秒, 截止 − 15 秒 − 现在)），可用时间不足 40 秒不发。
   * 不传 = 不带超时，与以前相同。
   */
  executionBudget?: RuntimeExecutionBudget;
};

export type PlannerResult =
  | { ok: true; plan: PlannerOutput; source: "template" | "model" }
  | {
      ok: false;
      error: string;
      clarification?: string;
      /**
       * FIX-15：规划因整次调用的截止没有完成——"cut" = 请求被截止中止，"skip" = 可用时间不够没有发出。
       * 调用方（workforce 处理器）据此交还队列、不按失败计次。
       */
      invocationDeadline?: "cut" | "skip";
    };

type PlannerModelInvoke = (input: {
  systemPrompt: string;
  userPrompt: string;
  timeoutMs?: number;
}) => Promise<string>;

/**
 * 测试接缝（FIX-15）：仅 NODE_ENV=test 可注入规划模型替身（记下超时、按需抛中止错误）。
 * 存在 globalThis（Symbol key）：tsx 下动态 import 与静态 import 可能得到两个模块实例，
 * module-level 变量会互不可见（与 tender-workforce 风险分析接缝同一做法）。生产路径恒走统一 Model Runtime。
 */
const PLANNER_STUB_KEY = Symbol.for("qingyan.agentRuntimeV2.plannerModelStub");

function plannerModelOverrideForTests(): PlannerModelInvoke | null {
  if (process.env.NODE_ENV !== "test") return null;
  const fn = (globalThis as Record<symbol, unknown>)[PLANNER_STUB_KEY];
  return typeof fn === "function" ? (fn as PlannerModelInvoke) : null;
}

export function setRuntimeV2PlannerModelForTests(fn: PlannerModelInvoke | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setRuntimeV2PlannerModelForTests 仅允许在 NODE_ENV=test 下调用");
  }
  (globalThis as Record<symbol, unknown>)[PLANNER_STUB_KEY] = fn ?? undefined;
}

function allowedToolSet(tools: ToolDescriptor[]): Set<string> {
  return new Set(tools.map((t) => t.name));
}

/** 裁剪并校验：非法 tool 清除 preferredTool；超步数截断 */
export function sanitizePlannerOutput(
  raw: unknown,
  tools: ToolDescriptor[],
  maxSteps: number,
): PlannerResult {
  const parsed = PlannerOutputSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: `Invalid planner output: ${parsed.error.message}` };
  }
  const allow = allowedToolSet(tools);
  let steps = parsed.data.steps.map((s) => {
    if (s.preferredTool && !allow.has(s.preferredTool)) {
      return { ...s, preferredTool: undefined };
    }
    return s;
  });
  if (steps.length > maxSteps) {
    steps = steps.slice(0, maxSteps);
  }
  if (steps.length === 0) {
    return { ok: false, error: "Planner produced zero steps" };
  }
  // reject if any preferredTool still invalid (shouldn't)
  for (const s of steps) {
    if (s.preferredTool && !allow.has(s.preferredTool)) {
      return { ok: false, error: `Illegal tool in plan: ${s.preferredTool}` };
    }
  }
  const plan: PlannerOutput = { ...parsed.data, steps };
  if (plan.needsClarification && plan.clarificationQuestion) {
    return {
      ok: false,
      error: "clarification_required",
      clarification: plan.clarificationQuestion,
    };
  }
  return { ok: true, plan, source: "template" };
}

/** 黄金场景确定性计划（仍经 Zod + sanitize，不直写业务） */
export function buildSalesFollowupGoldenPlan(): PlannerOutput {
  return {
    objective: "梳理最近销售跟进并准备最多 3 个高优先级客户的可审批动作",
    summary:
      "查询 Pipeline 与客户/报价证据，运行跟进与报价风险分析，选出最多 3 个客户，准备任务、跟进日期与 Gmail 草稿，全部经 PendingAction 审批。",
    assumptions: [
      "当前组织为用户 activeOrg",
      "写操作必须经 PendingAction",
      "Gmail 仅创建草稿",
    ],
    missingInformation: [],
    needsClarification: false,
    completionCriteria: [
      {
        id: "c1",
        description: "已读取 Pipeline 与近期商机证据",
        verificationType: "tool_result",
      },
      {
        id: "c2",
        description: "已运行跟进/报价分析并选出 ≤3 个优先客户",
        verificationType: "tool_result",
      },
      {
        id: "c3",
        description: "写操作均已通过 PendingAction 审批并真实落库/建草稿",
        verificationType: "database_state",
      },
      {
        id: "c4",
        description: "最终报告明确完成项与未完成项",
        verificationType: "model_judgement",
      },
    ],
    steps: [
      {
        id: "s1_pipeline",
        title: "查询销售 Pipeline",
        description: "读取当前组织 Pipeline 概览",
        dependsOn: [],
        preferredTool: "sales_get_pipeline",
        executionMode: "read",
        riskLevel: "LOW",
        requiresApproval: false,
        expectedOutput: "pipeline 阶段统计",
      },
      {
        id: "s2_opportunities",
        title: "列出近期商机",
        description: "拉取活跃商机列表",
        dependsOn: ["s1_pipeline"],
        preferredTool: "sales_list_opportunities",
        executionMode: "read",
        riskLevel: "LOW",
        requiresApproval: false,
        expectedOutput: "商机列表",
      },
      {
        id: "s3_followup_analysis",
        title: "跟进优先级分析",
        description: "运行 CustomerFollowupGrader",
        dependsOn: ["s2_opportunities"],
        preferredTool: "sales_customer_followup_analysis",
        executionMode: "analysis",
        riskLevel: "LOW",
        requiresApproval: false,
        expectedOutput: "跟进优先级结果",
      },
      {
        id: "s4_quote_risk",
        title: "报价风险分析",
        description: "运行 QuoteRiskGrader",
        dependsOn: ["s2_opportunities"],
        preferredTool: "sales_quote_risk_analysis",
        executionMode: "analysis",
        riskLevel: "LOW",
        requiresApproval: false,
        expectedOutput: "报价风险结果",
      },
      {
        id: "s5_prioritize",
        title: "选出最多 3 个优先客户",
        description: "合并分析证据并排序",
        // #89：依赖声明是证据消费的唯一权威——本步骤实际消费商机列表
        // （排序基座）与两类分析证据，三个上游必须全部显式声明
        dependsOn: ["s2_opportunities", "s3_followup_analysis", "s4_quote_risk"],
        preferredTool: "sales_prioritize_followups",
        executionMode: "analysis",
        riskLevel: "LOW",
        requiresApproval: false,
        expectedOutput: "≤3 个客户及策略",
      },
      {
        id: "s6_followup_tasks",
        title: "准备跟进任务",
        description: "为优先客户创建 CRM 跟进任务草稿",
        dependsOn: ["s5_prioritize"],
        preferredTool: "grader_create_followup_task",
        executionMode: "write",
        riskLevel: "HIGH",
        requiresApproval: true,
        expectedOutput: "PendingAction 任务草稿",
      },
      {
        id: "s7_followup_dates",
        title: "准备跟进日期调整",
        description: "为需要改期的商机生成跟进日期 PendingAction",
        dependsOn: ["s5_prioritize"],
        preferredTool: "sales_update_followup",
        executionMode: "write",
        riskLevel: "HIGH",
        requiresApproval: true,
        expectedOutput: "PendingAction 日期调整",
      },
      {
        id: "s8_gmail_drafts",
        title: "准备 Gmail 草稿",
        description: "为优先客户创建邮件草稿 PendingAction",
        dependsOn: ["s5_prioritize"],
        preferredTool: "gmail_create_draft",
        executionMode: "write",
        riskLevel: "HIGH",
        requiresApproval: true,
        expectedOutput: "PendingAction Gmail 草稿",
      },
    ],
  };
}

function isSalesFollowupGoal(goal: string): boolean {
  return /销售跟进|跟进处理|最近的?销售|pipeline.*跟进|跟进.*客户/i.test(goal);
}

/**
 * Planner：阶段禁止执行工具。黄金场景用模板；其它目标走模型结构化输出。
 */
export async function planAgentRuntimeV2(
  input: PlannerInput,
): Promise<PlannerResult> {
  // #88：默认工具集 = planner 可见投影（目录 ∩ 可执行），fail-closed
  const tools = input.availableTools?.length
    ? input.availableTools
    : plannerVisibleRuntimeV2Tools();
  const { maxSteps } = getRuntimeV2Limits();

  if (isSalesFollowupGoal(input.goal)) {
    const result = sanitizePlannerOutput(
      buildSalesFollowupGoldenPlan(),
      tools,
      maxSteps,
    );
    if (result.ok) return { ...result, source: "template" };
    return result;
  }

  // 简单目标：拒绝过度规划
  if (input.goal.trim().length < 8 && !/[?？]/.test(input.goal)) {
    return {
      ok: false,
      error: "clarification_required",
      clarification: "请描述需要完成的具体目标（例如：处理最近的销售跟进）。",
    };
  }

  const toolLines = tools
    .map(
      (t) =>
        `- ${t.name}: ${t.description} (readOnly=${t.readOnly}, approval=${t.requiresApproval})`,
    )
    .join("\n");

  const workerLines = input.workerRoster?.length
    ? input.workerRoster
        .map(
          (w) =>
            `- ${w.workerKey}（role=${w.role}，taskKinds=${w.taskKinds.join("/")}）：${w.description ?? ""}`,
        )
        .join("\n")
    : null;

  const system = `你是青砚 Agent Runtime Planner。只输出 JSON，不要执行工具。
规则：
- steps 最多 ${maxSteps} 个
- preferredTool 必须来自可用工具列表，否则省略该字段
- 能通过工具查到的信息不要询问用户
- 只有真正阻断执行的缺失信息才设 needsClarification=true
- 写操作 must requiresApproval=true
- 简单查询不要拆超过 3 步${
    workerLines
      ? `
- 每个 step 可指定 workerKey（必须严格来自下方 Worker 名单，禁止编造新 worker/role/权限）与 taskKind（"work" 或 "synthesis"）
- 需要合并多个上游 step 结果的汇总步骤应设 taskKind="synthesis"，并指派支持 synthesis 的 worker
- taskKind="synthesis" 的步骤由 Runtime 原生执行综合（不要设 preferredTool、requiresApproval 必须为 false），且必须在 dependsOn 中声明全部需要综合的上游 step
- 任何 step 需要消费上游结果时，必须把对应上游 step 列入 dependsOn（未声明的上游结果不可见）
- Worker 名单：
${workerLines}`
      : ""
  }`;

  const user = JSON.stringify({
    goal: input.goal,
    orgId: input.orgId,
    userRole: input.userRole,
    channel: input.channel,
    currentCustomerId: input.currentCustomerId,
    availableTools: toolLines,
    schemaHint: {
      objective: "string",
      summary: "string",
      assumptions: ["string"],
      missingInformation: ["string"],
      needsClarification: false,
      completionCriteria: [
        { id: "c1", description: "...", verificationType: "tool_result" },
      ],
      steps: [
        {
          id: "s1",
          title: "...",
          description: "...",
          dependsOn: [],
          preferredTool: "sales_get_pipeline",
          executionMode: "read",
          riskLevel: "LOW",
          requiresApproval: false,
          expectedOutput: "...",
          ...(input.workerRoster?.length
            ? { workerKey: input.workerRoster[0]?.workerKey, taskKind: "work" }
            : {}),
        },
      ],
    },
  });

  // FIX-15 D3：开工时就定下发不发、超时多少、截止是否起作用
  const call = planInvocationModelCall("planner", input.executionBudget);
  if (!call.send) {
    return {
      ok: false,
      error: "INVOCATION_DEADLINE: 整次调用剩余时间不够发起规划请求",
      invocationDeadline: "skip",
    };
  }

  try {
    const policy = resolveModelPolicy({
      role: "planner",
      orgId: input.orgId,
      userId: input.userId,
    });
    const stub = plannerModelOverrideForTests();
    const text = stub
      ? await stub({ systemPrompt: system, userPrompt: user, timeoutMs: call.timeoutMs })
      : await createCompletion({
          systemPrompt: system,
          userPrompt: user,
          temperature: 0.1,
          maxTokens: 2500,
          orgId: input.orgId,
          userId: input.userId,
          agentRunId: input.agentRunId,
          workflow: "planner",
          ...(call.timeoutMs !== undefined ? { timeoutMs: call.timeoutMs } : {}),
          ...(policy.upgraded
            ? {
                model: policy.model,
                reasoningEffort: asLegacyReasoningEffort(policy.reasoningEffort),
              }
            : {}),
        });
    const jsonMatch = text.trim().match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { ok: false, error: "Planner model returned no JSON" };
    }
    const result = sanitizePlannerOutput(
      JSON.parse(jsonMatch[0]),
      tools,
      maxSteps,
    );
    if (result.ok) return { ...result, source: "model" };
    return result;
  } catch (err) {
    // 被整次调用的截止中止（只按错误类型判定）→ 交还队列；90 秒上限到点与其它错误照旧失败
    if (call.deadlineBound && isInvocationAbortError(err)) {
      return {
        ok: false,
        error: "INVOCATION_DEADLINE: 规划请求被整次调用的截止中止",
        invocationDeadline: "cut",
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
