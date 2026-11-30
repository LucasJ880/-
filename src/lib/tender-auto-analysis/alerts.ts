/**
 * Tender 分析失败告警
 *
 * 2026-08-15 教训：run 在 13:18 就 FAILED，直到晚上用户主动问才被发现——
 * 中间十个小时没有任何人被通知。分片续跑消除了"跑不完"这一类失败，但仍会有
 * 别的终态失败（解析失败、包过大、模型空壳…）。终态一旦出现必须有人知道。
 *
 * 纪律：
 * - 只在**终态**告警（重试中不打扰）；
 * - sourceKey 幂等，同一 run 只提醒一次；
 * - 告警失败绝不反过来影响 worker（best-effort，吞异常）；
 * - 文案面向业务用户，不泄露内部 errorCode 原文以外的实现细节。
 */

import { db } from "@/lib/db";
import { createNotification } from "@/lib/notifications/create";

/** 终态失败原因 → 用户能看懂的一句话（未知 code 用兜底文案，绝不显示原始英文枚举） */
const REASON_TEXT: Record<string, string> = {
  lease_exhausted: "分析多次尝试后仍未完成",
  stale_run: "分析长时间没有进展",
  worker_failed: "分析过程中出错",
  empty_analysis: "模型调用全部失败，未产出有效分析",
  // CHAIN-0c：AI 数字员工（workforce）Job 停下时带过来的错误码
  model_failed: "分析多次尝试后仍未完成",
  step_attempts_exhausted: "分析多次尝试后仍未完成",
  external_timeout: "分析长时间没有进展",
  stale_running_exhausted: "分析长时间没有进展",
  tool_failed: "分析过程中出错",
  needs_human: "分析卡住，需要处理",
  workforce_failed: "分析过程中出错",
};

/** 失败通知的末句（FIX-20b：停下时可以「从失败的这一步继续」就换句；第一轮修订 A11 按原因与轮次再细分） */
export const TENDER_FAILURE_NEXT_STEP = "可在项目里重新发起分析。";
export const TENDER_FAILURE_NEXT_STEP_CONTINUABLE = "可在项目里点「从失败的这一步继续」，或重新发起分析。";
export const TENDER_FAILURE_NEXT_STEP_CONTINUABLE_QUOTA = "充值后可在项目里点「从失败的这一步继续」，或重新发起分析。";
export const TENDER_FAILURE_NEXT_STEP_CONTINUABLE_ORG_BUDGET =
  "调高本组织本月 AI 费用上限后可在项目里点「从失败的这一步继续」，或重新发起分析。";
export const TENDER_FAILURE_NEXT_STEP_CONTINUED_MAX = "已继续过 2 次，可在项目里重新发起分析。";
/** 继续之后再次停下的那几轮，正文在「已停止」后面加这一句 */
export const TENDER_FAILURE_AFTER_CONTINUE = "（继续后再次停止）";

/**
 * 失败通知的末句（FIX-20b）。可继续（且这位收件人能在卡片上点继续）时提示继续，余额不足 / 本组织费用上限先说怎么解；
 * 继续满 2 次之后写明；其余照旧。
 */
export function tenderFailureNextStep(input: { continuable?: boolean; round?: number; errorCode?: string | null }): string {
  if (input.continuable) {
    if (input.errorCode === "model_quota_exhausted") return TENDER_FAILURE_NEXT_STEP_CONTINUABLE_QUOTA;
    if (input.errorCode === "org_ai_budget_exhausted") return TENDER_FAILURE_NEXT_STEP_CONTINUABLE_ORG_BUDGET;
    return TENDER_FAILURE_NEXT_STEP_CONTINUABLE;
  }
  if ((input.round ?? 0) >= 2) return TENDER_FAILURE_NEXT_STEP_CONTINUED_MAX;
  return TENDER_FAILURE_NEXT_STEP;
}

export function tenderFailureSummary(input: {
  projectName: string | null;
  errorCode: string | null;
  attemptCount: number;
  /** CHAIN-0c：分析记录上写的「卡在第 N 步〈…〉：…」（确定性中文）；有就用它，替代按错误码查的那句 */
  stopReason?: string | null;
  /** FIX-20b：停下时可继续（一键分析的收尾按 design D1 判定、再按收件人判后传入）；不传按不可继续 */
  continuable?: boolean;
  /** FIX-20b：一键分析的第几轮（0 = 从未继续过；第 1 轮起正文写明「继续后再次停止」） */
  round?: number;
}): string {
  const reason =
    (input.stopReason && input.stopReason.startsWith("卡在第") ? input.stopReason : null) ||
    (input.errorCode && REASON_TEXT[input.errorCode]) ||
    "分析未能完成";
  const proj = input.projectName ? `「${input.projectName}」` : "该招标项目";
  // 包2：workforce 域 run 的 attemptCount 恒 0（重试在 Job 层）——不显示误导性次数
  const attempts =
    input.attemptCount > 0 ? `（已尝试 ${input.attemptCount} 次）` : "";
  const nextStep = tenderFailureNextStep({ continuable: input.continuable, round: input.round, errorCode: input.errorCode });
  const again = (input.round ?? 0) > 0 ? TENDER_FAILURE_AFTER_CONTINUE : "";
  return `${proj}的 AI 分析已停止${again}：${reason}${attempts}。${nextStep}`;
}

/**
 * 去重键前缀。FIX-20b：一键分析每「从失败的这一步继续」一次就是新的一轮，第 n 轮（n ≥ 1）带 `r{n}`；
 * 第 0 轮（从未继续过，以及旧管线）与改动前相同。
 */
export function tenderFailureSourceKey(runId: string, round = 0): string {
  return round > 0 ? `tender-run-failed:${runId}:r${round}` : `tender-run-failed:${runId}`;
}

/** 收件人：项目负责人 + 发起人（去重、去空）。 */
export function resolveFailureRecipients(input: {
  ownerId: string | null | undefined;
  createdById: string | null | undefined;
}): string[] {
  return Array.from(
    new Set([input.ownerId, input.createdById].filter((x): x is string => Boolean(x))),
  );
}

/**
 * 对进入终态 FAILED 的 run 发一次站内通知（幂等、best-effort）。
 * 调用方不需要 await 结果正确性——本函数自行吞掉所有异常。
 * FIX-20b：opts.round = 一键分析的第几轮（去重键带上它、正文写明继续后再次停止），opts.continuable = 停下时可继续，
 * opts.recipientCanContinue = 这位收件人能不能在卡片上点继续（过不了的用普通末句，第一轮修订 A10）。
 */
export async function notifyTenderRunFailed(
  runId: string,
  opts?: { round?: number; continuable?: boolean; recipientCanContinue?: (userId: string) => Promise<boolean> },
): Promise<void> {
  const round = opts?.round && opts.round > 0 ? Math.floor(opts.round) : 0;
  try {
    const run = await db.tenderAnalysisRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        orgId: true,
        projectId: true,
        status: true,
        errorCode: true,
        errorMessageSanitized: true,
        attemptCount: true,
        createdById: true,
        project: { select: { name: true, ownerId: true } },
      },
    });
    // 包2：workforce 域失败终态是 AGENT_FAILED（刻意区别于 legacy FAILED，
    // 防 legacy 候选查询复活）——两种失败终态都应通知
    if (!run || (run.status !== "FAILED" && run.status !== "AGENT_FAILED")) return;

    const recipients = resolveFailureRecipients({
      ownerId: run.project?.ownerId,
      createdById: run.createdById,
    });
    if (recipients.length === 0) return;

    for (const userId of recipients) {
      let continuable = opts?.continuable === true;
      if (continuable && opts?.recipientCanContinue) {
        continuable = await opts.recipientCanContinue(userId).catch(() => false);
      }
      const summary = tenderFailureSummary({
        projectName: run.project?.name ?? null,
        errorCode: run.errorCode,
        attemptCount: run.attemptCount,
        stopReason: run.errorMessageSanitized,
        continuable,
        round,
      });
      await createNotification({
        userId,
        orgId: run.orgId,
        projectId: run.projectId,
        type: "runtime_failed",
        category: "tender_analysis",
        priority: "high",
        title: "招标分析未能完成",
        summary,
        entityType: "tender_analysis_run",
        entityId: run.id,
        sourceKey: `${tenderFailureSourceKey(run.id, round)}:${userId}`,
        metadata: { errorCode: run.errorCode, attemptCount: run.attemptCount, ...(round > 0 ? { round } : {}) },
      });
    }
    console.log(
      `[tender-alert] run=${run.id} notified=${recipients.length} code=${run.errorCode ?? "-"}`,
    );
  } catch (e) {
    console.error(
      "[tender-alert] 通知失败（不影响 worker）:",
      e instanceof Error ? e.message : "unknown",
    );
  }
}

/* ------------------------------ 分析完成通知 ------------------------------ */

export type TenderSuccessFacts = {
  projectName: string | null;
  /** 纳入分析 / 用户上传的文件数（覆盖率，禁止只报好消息） */
  analyzedFiles: number | null;
  uploadedFiles: number | null;
  keyRequirements: number | null;
  risks: number | null;
  clarifications: number | null;
  /** Analyst QA 判定需要人工复核（通常有未解决冲突） */
  needsHumanReview: boolean;
};

/**
 * 完成通知文案：只陈述可核对的事实 + 一个明确的下一步。
 * 纪律：有排除文件就明说（覆盖率不许只报分子）；需人工复核就点出来。
 */
export function tenderSuccessSummary(f: TenderSuccessFacts): string {
  const parts: string[] = [];
  if (f.analyzedFiles != null && f.uploadedFiles != null) {
    parts.push(
      f.analyzedFiles < f.uploadedFiles
        ? `已分析 ${f.analyzedFiles}/${f.uploadedFiles} 个文件（其余格式不支持逐条溯源）`
        : `已分析全部 ${f.analyzedFiles} 个文件`,
    );
  }
  const counts: string[] = [];
  if (f.keyRequirements != null) counts.push(`关键要求 ${f.keyRequirements} 条`);
  if (f.risks != null) counts.push(`风险 ${f.risks} 项`);
  if (f.clarifications != null) counts.push(`待澄清 ${f.clarifications} 条`);
  if (counts.length > 0) parts.push(counts.join("、"));
  parts.push(
    f.needsHumanReview
      ? "AI 审校标记了需要人工复核的地方，请优先查看"
      : "可以开始确认招标要求",
  );
  const proj = f.projectName ? `「${f.projectName}」` : "招标项目";
  return `${proj}：${parts.join("；")}。`;
}

export function tenderSuccessSourceKey(runId: string): string {
  return `tender-run-succeeded:${runId}`;
}

/**
 * 分析进入待审核（REVIEW_REQUIRED）时通知负责人与发起人。
 * 与失败告警同一套纪律：幂等、best-effort、异常全吞。
 */
export async function notifyTenderRunSucceeded(
  runId: string,
  // FIX-20（G7 复议为 B）：AI 数字员工的综合汇总没做出来时，正文末尾接上这一句（固定中文）
  opts?: { synthesisNoteZh?: string },
): Promise<void> {
  try {
    const run = await db.tenderAnalysisRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        orgId: true,
        projectId: true,
        status: true,
        createdById: true,
        summaryJson: true,
        project: { select: { name: true, ownerId: true } },
      },
    });
    if (!run || run.status !== "REVIEW_REQUIRED") return;

    const recipients = resolveFailureRecipients({
      ownerId: run.project?.ownerId,
      createdById: run.createdById,
    });
    if (recipients.length === 0) return;

    const sj = (run.summaryJson ?? {}) as Record<string, unknown>;
    const syn = sj.analystSynthesis as
      | {
          coverage?: { analyzed?: number; uploaded?: number };
          keyRequirements?: unknown[];
          risksAndGaps?: unknown[];
          clarifications?: unknown[];
          qa?: { needsHumanReview?: boolean };
        }
      | undefined;

    const summary =
      tenderSuccessSummary({
        projectName: run.project?.name ?? null,
        analyzedFiles: syn?.coverage?.analyzed ?? null,
        uploadedFiles: syn?.coverage?.uploaded ?? null,
        keyRequirements: syn?.keyRequirements?.length ?? null,
        risks: syn?.risksAndGaps?.length ?? null,
        clarifications: syn?.clarifications?.length ?? null,
        needsHumanReview: syn?.qa?.needsHumanReview === true,
      }) + (opts?.synthesisNoteZh ?? "");

    for (const userId of recipients) {
      await createNotification({
        userId,
        orgId: run.orgId,
        projectId: run.projectId,
        type: "project_update",
        category: "tender_analysis",
        priority: syn?.qa?.needsHumanReview === true ? "high" : "medium",
        title: "招标分析已完成，待确认",
        summary,
        entityType: "tender_analysis_run",
        entityId: run.id,
        sourceKey: `${tenderSuccessSourceKey(run.id)}:${userId}`,
        metadata: {
          analyzed: syn?.coverage?.analyzed ?? null,
          uploaded: syn?.coverage?.uploaded ?? null,
          needsHumanReview: syn?.qa?.needsHumanReview === true,
        },
      });
    }
    console.log(`[tender-alert] run=${run.id} success_notified=${recipients.length}`);
  } catch (e) {
    console.error(
      "[tender-alert] 完成通知失败（不影响 worker）:",
      e instanceof Error ? e.message : "unknown",
    );
  }
}
