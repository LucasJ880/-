/**
 * FIX-20b 招标一键分析失败后从失败的这一步继续 —— 可继续判定（纯函数）
 *
 * openspec change tender-job-continue-from-failed，design D1 / D7。
 * 不连库、不读环境变量、不调模型、不读错误原文：调用方（trigger-service.ts）读出数据后传进来，
 * 这里只按 design D1 的条目顺序判定，命中第一条不满足就给那一句原因。
 *
 * 执行失败码集合取 FIX-20 的综合汇总降级集合（synthesis-degrade.ts，注释写明 FIX-20b 也从这里取），
 * 只多一个工具步骤的笼统失败码 tool_failed（constants.ts）。
 *
 * 文件包没变（第 6 条，第一轮修订 A1）：对照这次分析记录里记下的文件集合（TenderAnalysisRunDocument），
 * 不再按选包规则重算——第 2 步会把页数、解析失败写回文件，选包规则据此会把那份文件排除，指纹就永远对不上。
 */

import { isTenderPackageDocument, type DocumentOriginFields } from "@/lib/files/document-source";
import { isAnalyzableFileType } from "@/lib/tender-auto-analysis/enqueue-helpers";
import { computePackageFingerprintFromPairs } from "@/lib/tender-auto-analysis/hash";
import { STEP_ERROR_TOOL_FAILED } from "@/lib/workforce-runtime/constants";
import { PLAN_SOURCE } from "@/lib/workforce-runtime/server-plan";
import { SYNTHESIS_EXECUTION_FAILURE_CODES } from "@/lib/workforce-runtime/synthesis-degrade";
import { SINGLE_ENTRY_TEXT } from "./single-entry-rules";

/** 审计动作：每继续一次写一条（继续次数与收尾轮次都数它，design D6 / D7） */
export const TENDER_JOB_CONTINUED_AUDIT_ACTION = "tender.workforce.continued" as const;

/** 每个 Job 最多继续几次（GATE G4 = A） */
export const TENDER_JOB_CONTINUE_MAX = 2;

/** 恢复事件里的触发来源 */
export const TENDER_JOB_CONTINUE_TRIGGER = "continue_from_failed_step" as const;

/** 可继续的「需要人工处理」错误码：执行器的依赖无法推进、验证器的结果没有通过校验（D1 第 2 条） */
export const CONTINUE_STOP_ERROR_CODES: readonly string[] = ["blocked_graph", "verification_failed"];

/** 失败步骤允许的错误码：执行失败（D1 第 3 条） */
export const CONTINUE_EXECUTION_FAILURE_CODES: readonly string[] = [
  ...SYNTHESIS_EXECUTION_FAILURE_CODES,
  STEP_ERROR_TOOL_FAILED,
];

/** 依赖推进认的「已完成」（agent-runtime-v2/persist.ts refreshReadySteps 同一口径） */
export const CONTINUE_DONE_STEP_STATUSES: readonly string[] = ["completed", "skipped", "partially_executed"];

/** Job 在排队或执行中（被继续之后就是这样；第一轮修订 A4 给这种情形单独一句） */
export const CONTINUE_ACTIVE_JOB_STATUSES: readonly string[] = [
  "queued",
  "acknowledged",
  "planning",
  "planned",
  "running",
  "executing",
  "verifying",
  "repairing",
];

/** 一键分析领域记录的「AI 分析未完成」（analysis-run-service.ts TENDER_AGENT_RUN_STATUS.failed；那个文件连库，这里不引它） */
const ANALYSIS_RUN_FAILED = "AGENT_FAILED";

/** 十一句拒绝原因（design D1）。旧管线在跑、等锁超时两句引 FIX-18 的同一份文字 */
export const CONTINUE_REJECT_TEXT = {
  notLatest: "这次分析已不是最新的一次，请在最新那次上操作",
  notDeterministic: "这次分析不支持从中途继续，请重新分析",
  alreadyContinued: "这次分析已经有人继续了，进度见上面。",
  notStoppedOnFailure: "这次分析没有停在失败的步骤上",
  recordIncomplete: "这次的执行记录不完整，请重新分析",
  packageChanged: "投标文件包已变化，请重新分析",
  continuedTooOften: "这次分析已经继续过 2 次，请重新分析",
  attemptBudget: "这次分析的执行次数已接近上限，请重新分析",
  blockedByLegacy: SINGLE_ENTRY_TEXT.blockedByLegacy,
  startInProgress: SINGLE_ENTRY_TEXT.startInProgress,
  stateChanged: "这次分析的状态刚刚有变化，请按卡片上的最新状态操作。",
} as const;

export type ContinueRejectKey = keyof typeof CONTINUE_REJECT_TEXT;

export type ContinueEligibilityStep = {
  id: string;
  stepKey: string;
  status: string;
  errorCode: string | null;
  attemptCount: number;
};

export type ContinueEligibilityInput = {
  /** 这个 Job 是不是本项目最新创建的招投标 Job */
  isLatest: boolean;
  /** Job metadata.planSource（服务端保留键） */
  planSource: unknown;
  job: { status: string; errorCode: string | null };
  steps: readonly ContinueEligibilityStep[];
  /** 按幂等键找到的分析记录；找不到为 null */
  analysisRun: { status: string; errorCode: string | null } | null;
  /**
   * 收尾时（design D6）：分析记录即将收尾为「AI 分析未完成」、不是取消，第 5 条按成立代入
   * （记录还在「分析中」，等它真的改完再判就永远不成立）。
   */
  assumeRunStoppedNotCancelled?: boolean;
  /** 第 6 条：文件包没变（workforcePackageUnchanged 的结论）；没有判时为 false */
  packageUnchanged: boolean;
  /** 这个 Job 已有的审计 tender.workforce.continued 条数 */
  continuedCount: number;
  /** 每个 Job 的执行次数上限（agent-runtime-v2 getRuntimeV2Limits().maxToolCalls） */
  maxToolCalls: number;
};

export type ContinueEligibilityResult =
  | { ok: true; failedSteps: Array<{ id: string; stepKey: string }> }
  | { ok: false; key: ContinueRejectKey; reason: string };

function reject(key: ContinueRejectKey): ContinueEligibilityResult {
  return { ok: false, key, reason: CONTINUE_REJECT_TEXT[key] };
}

/**
 * 第 1、2、5 条成立（不看第 3、4 条）：调用方据此决定要不要读文件包判第 6 条，
 * 免得对明显不可继续的 Job 也去读文件。
 */
export function continuePrerequisitesHold(
  input: Pick<ContinueEligibilityInput, "isLatest" | "planSource" | "job" | "analysisRun" | "assumeRunStoppedNotCancelled">,
): boolean {
  return (
    input.isLatest &&
    input.planSource === PLAN_SOURCE.SERVER_AUTHORED &&
    input.job.status === "needs_human" &&
    CONTINUE_STOP_ERROR_CODES.includes(input.job.errorCode ?? "") &&
    analysisRunHolds(input.analysisRun, input.assumeRunStoppedNotCancelled === true)
  );
}

function analysisRunHolds(run: ContinueEligibilityInput["analysisRun"], assumeStopped: boolean): boolean {
  if (!run) return false;
  if (assumeStopped) return true;
  return run.status === ANALYSIS_RUN_FAILED && run.errorCode !== "cancelled";
}

/** 判第 6 条读到的项目文件（ProjectDocument 的子集） */
export type PackageCheckDocument = DocumentOriginFields & {
  id: string;
  contentHash: string | null;
  fileType: string;
  createdAt: Date;
};

function sameHash(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim().toLowerCase();
  const y = (b ?? "").trim().toLowerCase();
  return x.length > 0 && x === y;
}

/**
 * 第 6 条「文件包没变」（第一轮修订 A1）：对照这次分析记录里记下的文件集合，不看页数与解析状态。
 * 1. 记下的文件都还在、内容指纹没变：文件被删时记录文件那一行会随之级联删掉，所以先拿记下的集合重算指纹、
 *    对照发起时记在分析记录上的指纹（两者同一算法、同一组文件号与内容指纹），再逐份对照项目文件现在的内容指纹；
 * 2. 分析开始之后没有新进来的、按来源属于招标文件包的可分析文件（FIX-19 的来源口径；分析开始前就在、当时没被选进来的文件不算）。
 */
export function workforcePackageUnchanged(input: {
  /** 分析记录上记的发起时文件包指纹（TenderAnalysisRun.sourceHashFingerprint） */
  recordFingerprint: string | null;
  /** 分析记录建立的时间（这次分析选包的时刻） */
  recordCreatedAt: Date;
  /** 分析记录里记下的文件（TenderAnalysisRunDocument：文件号与当时的内容指纹） */
  recorded: ReadonlyArray<{ documentId: string; contentHash: string }>;
  /** 项目现在的全部文件 */
  projectDocuments: ReadonlyArray<PackageCheckDocument>;
}): boolean {
  if (!input.recordFingerprint || input.recorded.length === 0) return false;
  if (computePackageFingerprintFromPairs(input.recorded) !== input.recordFingerprint) return false;
  const byId = new Map(input.projectDocuments.map((d) => [d.id, d]));
  if (input.recorded.some((r) => !sameHash(byId.get(r.documentId)?.contentHash, r.contentHash))) return false;
  const recordedIds = new Set(input.recorded.map((r) => r.documentId));
  return !input.projectDocuments.some(
    (d) =>
      !recordedIds.has(d.id) &&
      d.createdAt.getTime() > input.recordCreatedAt.getTime() &&
      isTenderPackageDocument(d) &&
      isAnalyzableFileType(d.fileType),
  );
}

/** 可继续判定：design D1 的条目按顺序，命中第一条不满足就给那一句原因 */
export function evaluateTenderJobContinue(input: ContinueEligibilityInput): ContinueEligibilityResult {
  // 1. 最新的、服务端确定性计划的 Job
  if (!input.isLatest) return reject("notLatest");
  if (input.planSource !== PLAN_SOURCE.SERVER_AUTHORED) return reject("notDeterministic");
  // 2. 停在需要人工处理，错误码是依赖无法推进或结果没有通过校验（「失败」状态不可继续）；
  //    已在排队 / 执行中、而且继续过：多半是别人刚点了继续（A4）
  if (CONTINUE_ACTIVE_JOB_STATUSES.includes(input.job.status) && input.continuedCount > 0) return reject("alreadyContinued");
  if (input.job.status !== "needs_human" || !CONTINUE_STOP_ERROR_CODES.includes(input.job.errorCode ?? "")) {
    return reject("notStoppedOnFailure");
  }
  // 3. 至少一个失败步骤，且每个失败步骤的错误码都属于执行失败
  const failed = input.steps.filter((s) => s.status === "failed");
  if (failed.length === 0) return reject("notStoppedOnFailure");
  if (failed.some((s) => !CONTINUE_EXECUTION_FAILURE_CODES.includes(s.errorCode ?? ""))) return reject("recordIncomplete");
  // 4. 没有执行中或等待审批的步骤
  if (input.steps.some((s) => s.status === "running" || s.status === "awaiting_approval")) return reject("notStoppedOnFailure");
  // 5. 分析记录为「AI 分析未完成」，且不是用户取消
  if (!analysisRunHolds(input.analysisRun, input.assumeRunStoppedNotCancelled === true)) return reject("notStoppedOnFailure");
  // 6. 文件包没变（对照记录里记下的文件集合）
  if (!input.packageUnchanged) return reject("packageChanged");
  // 7. 继续次数没到上限
  if (input.continuedCount >= TENDER_JOB_CONTINUE_MAX) return reject("continuedTooOften");
  // 8. 失败步骤清零后，已用执行次数 + 还没完成的步骤数 < 上限：执行器每一轮开头先判 toolCalls >= maxToolCalls，
  //    做完最后一步之后还要再开一轮才转去校验，必须给这一轮留出余量（开工复核 A）
  const usedAfterReset = input.steps.reduce((n, s) => n + (s.status === "failed" ? 0 : Math.max(0, s.attemptCount)), 0);
  const remaining = input.steps.filter((s) => !CONTINUE_DONE_STEP_STATUSES.includes(s.status)).length;
  if (usedAfterReset + remaining >= input.maxToolCalls) return reject("attemptBudget");
  return { ok: true, failedSteps: failed.map((s) => ({ id: s.id, stepKey: s.stepKey })) };
}
