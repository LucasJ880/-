/**
 * Tender T1B — 一键 AI 分析触发服务（任务书 §8/§10/§11/§29）
 *
 * start：幂等启动（advisory-lock 串行化 check-then-create；同项目
 *   at-most-one active tender 分析 Job；requestId 命中直接复用——HTTP
 *   重试/双击安全）。restart：先取消既有活跃 Job 再启动新 Job。
 *   FIX-18：拿锁之前先判当前用户能不能用卡片发起（过不了 403、不碰任何记录）；锁与旧的自动分析共用
 *   （single-entry.ts），锁内先查旧管线在不在跑（在跑 409 ACTIVE_JOB_EXISTS），再停掉旧管线失败待重试的那一单。
 * cancel：项目上下文校验（org + project + workDomain=tender + runType）
 *   后复用既有 cancelAgentRun 原语（绝不只拿 runId 就 cancel），并
 *   同步终态化域侧 AGENT_ANALYZING run。
 * status：项目上下文的安全投影（复用 read-model getWorkforceJobView）。
 *
 * Workforce Job 创建唯一入口 = createWorkforceJob（含 WORKFORCE_RUNTIME
 * flag/allowlist 与 org 配额治理）；本服务不直写 AgentRun。
 */

import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { createWorkforceJob } from "@/lib/workforce-runtime/job";
import { cancelAgentRun } from "@/lib/agent-runtime/run";
import { getWorkforceJobView } from "@/lib/workforce-runtime/read-model/service";
import type { WorkforceJobViewModel } from "@/lib/workforce-runtime/read-model/types";
import {
  retrySentenceZh,
  synthesisNotGeneratedSentenceZh,
} from "@/lib/workforce-runtime/read-model/stop-reason";
import { isTenderPackageAiExperienceEnabled } from "@/lib/tender-auto-analysis/auto-flags";
import { getPackageCoverage } from "@/lib/tender-auto-analysis/package-coverage";
import { getTenderPackageReadiness } from "@/lib/tender-auto-analysis/package-ready";
import {
  isTenderWorkforceAnalysisEnabled,
  isTenderDeterministicPlanEnabled,
} from "./flags";
import { buildTenderDeterministicPlan } from "./deterministic-plan";
import { tenderWorkforceDeterministicTools } from "./tools";
import {
  failWorkforceTenderAnalysisRun,
  TENDER_AGENT_RUN_STATUS,
  TENDER_WORKFORCE_ANALYSIS_VERSION,
} from "./analysis-run-service";
import {
  SINGLE_ENTRY_TEXT,
  TENDER_JOB_BLOCKING_STATUSES,
  WORKFORCE_DISABLED_MESSAGE,
} from "./single-entry-rules";
import {
  canUserStartFromCard,
  hasLegacyRunInFlight,
  hasWorkforceJobRunning,
  isTenderStartInProgress,
  runTenderStartBeforeSupersedeHookForTests,
  runWithTenderStartLock,
  supersedeLegacyRetryPending,
  tenderJobWhere,
} from "./single-entry";

/**
 * "同类活跃分析 Job"判定集（§10）：定义挪到 single-entry-rules.ts（FIX-18：旧管线发起时按同一集合判一键分析在跑），
 * 这里转导出，既有引用不变。
 */
export { TENDER_JOB_BLOCKING_STATUSES };

export type StartTenderAnalysisResult =
  | { ok: true; jobId: string; reused: boolean; restarted: boolean }
  | {
      ok: false;
      code:
        | "FEATURE_DISABLED"
        | "WORKFORCE_DISABLED"
        | "ACTIVE_JOB_EXISTS"
        | "CREATE_FAILED";
      error: string;
      jobId?: string;
    };

async function findActiveTenderJob(
  client: Prisma.TransactionClient | typeof db,
  orgId: string,
  projectId: string,
) {
  return client.agentRun.findFirst({
    where: {
      ...tenderJobWhere(orgId, projectId),
      status: { in: [...TENDER_JOB_BLOCKING_STATUSES] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true },
  });
}

/** goal 同时是 Job Center 标题来源与 planner 输入（§15：结构化上下文进 goal） */
export function buildTenderAnalysisGoal(projectName: string): string {
  return [
    `对投标项目「${projectName.slice(0, 80)}」执行一键 AI 投标分析。`,
    // Segment 3 §5：本 goal 只服务 **flag OFF 的 LLM 兼容路径**（旧 T1B 语义）。
    // 刻意不要求"生成交付物"——grounded 交付物严格投影 canonical
    // summaryJson.submissionChecklist，而兼容路径的 legacy 抽取根本不产出该字段，
    // 写进 goal 只会诱导 planner 去调一个在这条路径上必然 fail-closed 的工具。
    // flag ON 时 planner 不读 goal，goal 仅作 Job Center 标题。
    "流程：校验输入并建立分析清单 → 解析投标文件 → 提取要求与报告章节 → 证据与合规覆盖分析 → 风险分析 → 澄清问题草稿 → 综合汇总（synthesis）→ 写回最终分析结果。",
    "约束：总计不超过 8 个任务；每个任务在 dependsOn 中声明其真实消费的上游；全部步骤 executionMode=analysis 且 requiresApproval=false——这些工具只产生机器分析记录，不属于需要人工审批的业务写操作（不发邮件、不建日历、不改客户数据），任何步骤都不要标记 requiresApproval=true 或 executionMode=write；每个分析任务除声明直接上游外，还应把第一步（分析清单）列入 dependsOn；综合任务 taskKind=synthesis、不设 preferredTool、依赖全部分析任务；最后一个任务用 tender_finalize_analysis 并依赖综合任务。",
  ].join("");
}

export async function startTenderWorkforceAnalysis(input: {
  orgId: string;
  projectId: string;
  projectName: string;
  userId: string;
  /** 平台角色（透传 workforce flag role allowlist） */
  role?: string | null;
  requestId?: string | null;
  /** true = 「重新分析」：取消既有活跃 Job 后启动新 Job */
  restart?: boolean;
}): Promise<StartTenderAnalysisResult> {
  if (!isTenderWorkforceAnalysisEnabled({ orgId: input.orgId })) {
    return {
      ok: false,
      code: "FEATURE_DISABLED",
      error: "投标 AI 分析（数字员工）尚未在当前环境开放",
    };
  }

  const requestId = (input.requestId ?? "").trim() || null;

  // requestId 幂等（§10/§36）：同一请求身份重放（双击/HTTP retry）直接
  // 返回已创建的 Job，不产生第二个 Job / 第二次 token 消耗
  if (requestId) {
    const replayed = await db.agentRun.findFirst({
      where: {
        ...tenderJobWhere(input.orgId, input.projectId),
        metadata: { path: ["requestId"], equals: requestId },
      },
      select: { id: true },
    });
    if (replayed) {
      return { ok: true, jobId: replayed.id, reused: true, restarted: false };
    }
  }

  // FIX-18（design D1）：先判当前用户能不能用卡片发起，过不了直接 403，不取消、不改任何记录
  // （建作业里的那次判定原样保留）
  const allowed = await canUserStartFromCard({
    orgId: input.orgId,
    userId: input.userId,
    role: input.role,
  });
  if (!allowed) {
    return { ok: false, code: "WORKFORCE_DISABLED", error: WORKFORCE_DISABLED_MESSAGE };
  }

  // 同项目启动临界区串行化（§36：并发双触发收敛为 at-most-one）；FIX-18：与旧的自动分析共用这把锁（design D4）
  const locked = await runWithTenderStartLock(
    input.orgId,
    input.projectId,
    async (tx): Promise<StartTenderAnalysisResult> => {
      // FIX-18（design D5）：旧管线有一单在跑就不新建、不取消
      if (await hasLegacyRunInFlight(tx, input.orgId, input.projectId)) {
        return { ok: false, code: "ACTIVE_JOB_EXISTS", error: SINGLE_ENTRY_TEXT.blockedByLegacy };
      }

      const active = await findActiveTenderJob(tx, input.orgId, input.projectId);
      if (active && !input.restart) {
        return {
          ok: true as const,
          jobId: active.id,
          reused: true,
          restarted: false,
        };
      }

      // FIX-18（design D6）：停掉旧管线失败后的自动重试，然后无条件再查一次旧管线在不在跑。
      // 定时任务认领不拿这把锁：它可能恰在上面第一次查之后、标记之前认领了那一单（标记时 findMany 已找不到它，
      // claimedByWorker 也就是 false），所以不能只在 claimedByWorker 时才重查（挑错复核 F1）。
      await runTenderStartBeforeSupersedeHookForTests();
      await supersedeLegacyRetryPending(tx, input.orgId, input.projectId);
      if (await hasLegacyRunInFlight(tx, input.orgId, input.projectId)) {
        return { ok: false, code: "ACTIVE_JOB_EXISTS", error: SINGLE_ENTRY_TEXT.blockedByLegacy };
      }

      if (active && input.restart) {
        await cancelAgentRun(input.orgId, active.id);
        await failWorkforceTenderAnalysisRun({
          orgId: input.orgId,
          jobId: active.id,
          errorCode: "cancelled",
          errorMessage: "用户重新发起分析，旧的分析已取消",
        });
      }

      // T5-P1 §19：**同一入口、同一 runtime、同一 UI、同一产物**——
      // flag 只切换"计划从哪来"，不新建按钮也不新建 API。
      const deterministic = isTenderDeterministicPlanEnabled({
        orgId: input.orgId,
      });
      const serverPlan = deterministic
        ? buildTenderDeterministicPlan({
            projectId: input.projectId,
            projectName: input.projectName,
          })
        : undefined;

      const created = await createWorkforceJob({
        orgId: input.orgId,
        userId: input.userId,
        role: input.role,
        // goal 仍然保留：它同时是 Job Center 标题来源（flag ON 时 planner 不会读它）
        goal: buildTenderAnalysisGoal(input.projectName),
        channel: "workforce",
        projectId: input.projectId,
        source: "tender_ui",
        ...(serverPlan
          ? {
              plan: serverPlan,
              // Segment 3 §3：确定性计划用**确定性工具白名单**（含 canonical V2
              // 工具、不含 legacy extract）。绝不为了让确定性计划编译通过
              // 而把 canonical V2 工具塞进 LLM planner 可见面。
              planTools: tenderWorkforceDeterministicTools(),
            }
          : {}),
        // T5-P0C-C：workDomain 走具名 server 参数（不再经 generic metadata 通道）
        workDomain: "tender",
        extraMetadata: {
          trigger: "user",
          analysisMode: "full",
          analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION,
          ...(requestId ? { requestId } : {}),
        },
      });
      if (!created.ok) {
        return {
          ok: false as const,
          code:
            created.error === "WORKFORCE_RUNTIME_DISABLED"
              ? ("WORKFORCE_DISABLED" as const)
              : ("CREATE_FAILED" as const),
          error:
            created.error === "WORKFORCE_RUNTIME_DISABLED"
              ? "Workforce Runtime 未开启，无法启动 AI 分析"
              : `启动失败：${created.error}`,
        };
      }
      return {
        ok: true as const,
        jobId: created.jobId,
        reused: created.reused,
        restarted: Boolean(active && input.restart),
      };
    },
  );
  if (!locked.ok) {
    // 等锁超过 10 秒（design D4 不变式 4）：回「正在启动」，不报 500
    return { ok: false, code: "ACTIVE_JOB_EXISTS", error: SINGLE_ENTRY_TEXT.startInProgress };
  }
  return locked.value;
}

export type CancelTenderAnalysisResult =
  | { ok: true; jobId: string }
  | { ok: false; code: "NOT_FOUND" | "NOT_CANCELLABLE"; error: string };

export async function cancelTenderWorkforceAnalysis(input: {
  orgId: string;
  projectId: string;
  jobId: string;
}): Promise<CancelTenderAnalysisResult> {
  // §29：org + project + workDomain + runType 全量归属校验，
  // 绝不允许"只拿 runId 就 cancel"
  const job = await db.agentRun.findFirst({
    where: { ...tenderJobWhere(input.orgId, input.projectId), id: input.jobId },
    select: { id: true, status: true },
  });
  if (!job) {
    return {
      ok: false,
      code: "NOT_FOUND",
      error: "分析任务不存在或不属于当前项目",
    };
  }
  if (["completed", "failed", "cancelled"].includes(job.status)) {
    return {
      ok: false,
      code: "NOT_CANCELLABLE",
      error: "分析任务已结束，无需取消",
    };
  }
  await cancelAgentRun(input.orgId, job.id);
  await failWorkforceTenderAnalysisRun({
    orgId: input.orgId,
    jobId: job.id,
    errorCode: "cancelled",
    errorMessage: "用户已取消本次 AI 分析",
  });
  return { ok: true, jobId: job.id };
}

/* ══════════════════ 状态投影（卡片 VM；§26/§33 人话映射在 UI 层） ══════════════════ */

export type TenderAnalysisAgentStatus = {
  enabled: boolean;
  job: {
    jobId: string;
    status: WorkforceJobViewModel["status"];
    title?: string;
    progress: WorkforceJobViewModel["progress"];
    currentTaskTitle?: string;
    needsYou?: { title?: string; detail?: string };
    finalSummary?: string;
    createdAt: string;
    completedAt?: string;
    /**
     * FIX-20：有步骤在重试时（取计划顺序第一个）——步骤序号、步骤名、第几次、最多几次、
     * 原因白话与整句。只由步骤状态 / 尝试次数 / 错误码查表得出，不含错误原文与错误码。
     */
    retrying?: {
      stepIndex: number;
      stepTitle: string;
      attempt: number;
      maxRetries: number;
      reasonZh: string;
      /** true = 执行中（「正在」）；false = 待开始（「等待」） */
      running: boolean;
      sentenceZh: string;
    };
    /** FIX-20：作业视图带停止原因时的整句（「卡在第 N 步〈…〉：…」）；卡片在「AI 分析中」时写出 */
    blockedReason?: string;
    /**
     * FIX-20：招投标确定性计划里综合汇总已跳过（执行失败被降级）——卡片在分析待审阅时写出
     * 「本次 AI 数字员工的综合汇总未生成：〈原因〉。招标分析结果见下方。」
     */
    synthesisNotGenerated?: {
      stepIndex: number;
      stepTitle: string;
      reasonZh: string;
      nextStepZh?: string;
      sentenceZh: string;
    };
  } | null;
  latestAnalysisRun: {
    id: string;
    status: string;
    summaryText: string | null;
    completedAt: string | null;
    /** CHAIN-0c：分析未完成时写下的原因（「卡在第 N 步〈…〉：…」，确定性中文）；用户主动取消的不给 */
    failureReason?: string;
  } | null;
  /** FIX-18（design D1）：当前用户能不能用卡片发起（组织开关 + 用户级开关）；没传当前用户或算不出来时 false */
  canStart: boolean;
  /** FIX-18（design D10）：本项目正有一单在发起、还没建完（试拿发起用的锁拿不到）；算不出来时 false */
  starting: boolean;
  /** FIX-18（design D13）：卡片上的文件提示；只对能用卡片发起的人、本项目没有一单在跑也不在启动时计算 */
  packageHint: TenderAnalysisPackageHint;
};

export type TenderAnalysisPackageHint =
  | null
  | { kind: "ready" }
  | { kind: "not_yet_analyzed"; count: number };

/**
 * FIX-20：从已拿到的作业视图转出卡片的三句说明（句子都在服务端拼好，卡片组件只渲染，
 * 不自己拼原因文字）。只用视图里的固定中文、步骤名与序号。
 */
export function projectAgentCardNotes(
  v: Pick<WorkforceJobViewModel, "tasks" | "stopReason" | "synthesisNotGenerated">,
): Pick<NonNullable<TenderAnalysisAgentStatus["job"]>, "retrying" | "blockedReason" | "synthesisNotGenerated"> {
  const out: Pick<NonNullable<TenderAnalysisAgentStatus["job"]>, "retrying" | "blockedReason" | "synthesisNotGenerated"> = {};
  const at = v.tasks.findIndex((t) => t.retry);
  const retry = at >= 0 ? v.tasks[at].retry : undefined;
  if (retry) {
    const info = { stepIndex: at + 1, stepTitle: v.tasks[at].title, ...retry };
    out.retrying = { ...info, sentenceZh: retrySentenceZh(info) };
  }
  if (v.stopReason) out.blockedReason = v.stopReason.sentenceZh;
  if (v.synthesisNotGenerated) {
    out.synthesisNotGenerated = {
      ...v.synthesisNotGenerated,
      sentenceZh: `本次 ${synthesisNotGeneratedSentenceZh(v.synthesisNotGenerated)}招标分析结果见下方。`,
    };
  }
  return out;
}

/**
 * FIX-18（design D13）：卡片的文件提示。与面板同一份记录、同一个计数：
 * - 面板显示的那份分析记录（最新一条，不分来源），能读的比纳入的多 N 个、投标包 AI 体验开着 → not_yet_analyzed；
 * - 否则本项目从来没有一键分析作业、文件包已就绪 → ready；
 * - 其余 null。只查库（覆盖计数与就绪判定），不读存储、不回写指纹。
 */
async function computePackageHint(input: {
  orgId: string;
  projectId: string;
  hasAnyJob: boolean;
}): Promise<TenderAnalysisPackageHint> {
  const latest = await db.tenderAnalysisRun.findFirst({
    where: { projectId: input.projectId, orgId: input.orgId },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (latest && isTenderPackageAiExperienceEnabled({ orgId: input.orgId })) {
    const coverage = await getPackageCoverage(input.projectId, latest.id);
    const n = coverage.eligible - coverage.analyzed;
    if (Number.isFinite(n) && n > 0) return { kind: "not_yet_analyzed", count: n };
  }
  if (!input.hasAnyJob) {
    const readiness = await getTenderPackageReadiness(input.projectId);
    if (readiness.ready) return { kind: "ready" };
  }
  return null;
}

export async function getTenderWorkforceAnalysisStatus(input: {
  orgId: string;
  projectId: string;
  /** FIX-18：当前用户（卡片读接口传入）；不传时 canStart=false、packageHint=null */
  viewer?: { userId: string; role?: string | null } | null;
}): Promise<TenderAnalysisAgentStatus> {
  const enabled = isTenderWorkforceAnalysisEnabled({ orgId: input.orgId });

  const latestJob = await db.agentRun.findFirst({
    where: tenderJobWhere(input.orgId, input.projectId),
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });

  let job: TenderAnalysisAgentStatus["job"] = null;
  if (latestJob) {
    const view = await getWorkforceJobView({
      orgId: input.orgId,
      jobId: latestJob.id,
    });
    if (view.ok) {
      const v = view.view;
      job = {
        jobId: v.jobId,
        status: v.status,
        title: v.title,
        progress: v.progress,
        currentTaskTitle: v.currentTasks[0]?.title,
        needsYou: v.needsYou
          ? { title: v.needsYou.title, detail: v.needsYou.detail }
          : undefined,
        finalSummary: v.finalSummary,
        createdAt: v.createdAt,
        completedAt: v.completedAt,
        ...projectAgentCardNotes(v),
      };
    }
  }

  const latestRun = await db.tenderAnalysisRun.findFirst({
    where: {
      orgId: input.orgId,
      projectId: input.projectId,
      analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION,
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      summaryText: true,
      completedAt: true,
      errorCode: true,
      errorMessageSanitized: true,
    },
  });
  const failureReason =
    latestRun?.status === TENDER_AGENT_RUN_STATUS.failed && latestRun.errorCode !== "cancelled" && latestRun.errorMessageSanitized?.trim()
      ? latestRun.errorMessageSanitized.trim()
      : null;

  // FIX-18：三个新字段。组织没开一键分析时直接 false / false / null，不多查任何东西；三项各自兜底
  let canStart = false;
  let starting = false;
  let packageHint: TenderAnalysisPackageHint = null;
  if (enabled) {
    if (input.viewer) {
      try {
        canStart = await canUserStartFromCard({
          orgId: input.orgId,
          userId: input.viewer.userId,
          role: input.viewer.role,
        });
      } catch {
        canStart = false;
      }
    }
    try {
      starting = await isTenderStartInProgress(input.orgId, input.projectId);
    } catch {
      starting = false;
    }
    if (canStart && !starting) {
      try {
        // 「有一次分析在跑」与卡片发起按钮的显示条件一致：旧管线在跑，或作业排队 / 分析中；
        // 作业等人处理、等审批时卡片有「重新分析」，文件提示照常算（挑错复核 F8）
        const running =
          (await hasLegacyRunInFlight(db, input.orgId, input.projectId)) ||
          (await hasWorkforceJobRunning(db, input.orgId, input.projectId));
        packageHint = running
          ? null
          : await computePackageHint({ orgId: input.orgId, projectId: input.projectId, hasAnyJob: Boolean(latestJob) });
      } catch {
        packageHint = null;
      }
    }
  }

  return {
    enabled,
    job,
    latestAnalysisRun: latestRun
      ? {
          id: latestRun.id,
          status: latestRun.status,
          summaryText: latestRun.summaryText,
          completedAt: latestRun.completedAt?.toISOString() ?? null,
          ...(failureReason ? { failureReason } : {}),
        }
      : null,
    canStart,
    starting,
    packageHint,
  };
}

export { TENDER_AGENT_RUN_STATUS };
