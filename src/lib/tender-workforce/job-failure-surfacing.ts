/**
 * CHAIN-0c — 招投标 AI 分析 Job 失败 / 卡住时立刻告诉人
 *
 * 2026-11-19「12-01 21C31-254242」：第 3 步失败后项目页 1 小时 40 分钟仍显示「分析中」、
 * 没有任何通知——项目上的分析记录只在第 9 步终态化或人手动重新发起 / 取消时才改状态。
 *
 * 处理器把 Job 写成 failed / needs_human 且写入成功之后（经 workforce-runtime/domain-hooks.ts），
 * 本模块把对应分析记录收尾为「AI 分析未完成」（既有 failWorkforceTenderAnalysisRun，它顺带
 * 触发既有失败通知），并写一条审计。幂等闸就是那次状态 CAS：已收尾的再调一次什么都不做。
 *
 * 纪律：原因只用确定性的中文（步骤名 + 查表），不复述原始错误文本；不读开关；不发出站；
 * 收尾失败只记日志，绝不影响 Job（调用方 try/catch）。
 *
 * FIX-20b（design D6）：按轮收尾。一轮从发起、或从一次「从失败的这一步继续」开始，到停下为止；
 * 轮次 = 审计 tender.workforce.continued 的条数。每一轮分析记录的状态 CAS 会重新成立一次，审计跟着写一条；
 * 失败通知第 n 轮的去重键带 r{n}。改记录之前先判这次停下可不可以继续（第 5 条按即将收尾代入），结果交给通知换末句。
 */

import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit/logger";
import {
  findStoppedStepOrLast,
  STOP_REASON_BY_ERROR_CODE,
  STOP_REASON_SPECIFIC_ERROR_CODES,
  stopReasonFromCodes,
  stopReasonSentenceZh,
  type StopReasonStep,
  type WorkforceStopReason,
} from "@/lib/workforce-runtime/read-model/stop-reason";
import { isModelQuotaExhaustedText, STEP_ERROR_MODEL_QUOTA_EXHAUSTED } from "@/lib/workforce-runtime/constants";
import { buildWorkforceTenderIdempotencyKey, failWorkforceTenderAnalysisRun, TENDER_WORKFORCE_ANALYSIS_VERSION } from "./analysis-run-service";
import type { Prisma } from "@prisma/client";
import { canUserStartFromCard } from "./single-entry";
import { countTenderJobContinued, isActiveOrgMember, readTenderJobContinueEligibility } from "./trigger-service";
import { runTenderSurfaceHookForTests } from "./surface-test-hook";

export const TENDER_JOB_FAILED_SURFACED_AUDIT_ACTION = "tender.workforce.failed_surfaced" as const;

/** 招投标工具在错误文本里会写的已知标记 → 固定中文（只输出固定文字，不复述原文） */
// 只认停住那一步自己的错误文本；模式收紧，避免「第 429 页」「Transaction timeout」这类误认。
// FIX-20：余额不足排第一（它的报错也带 429，必须先于限流认出），识别规则与执行器写入时同一份（constants.ts）
const KNOWN_TENDER_MARKERS: ReadonlyArray<[(text: string) => boolean, string]> = [
  [isModelQuotaExhaustedText, STOP_REASON_BY_ERROR_CODE[STEP_ERROR_MODEL_QUOTA_EXHAUSTED]],
  [(t) => /\bANALYSIS_EMPTY\b/.test(t), "模型调用全部失败，未产出有效分析"],
  [(t) => /(?:HTTP|status|code)[\s:=]*429\b|\b429 Too Many Requests|\brate[\s_-]?limit(?:ed|_exceeded)?\b/i.test(t), "模型调用被限流"],
  [(t) => /\bETIMEDOUT\b|\b(?:request|call|model|LLM) timed out\b/i.test(t), "单次调用超时"],
  // FIX-15（U8）：同一步此前已至少 3 次因整次调用剩余时间不够被中断、这次再被中断而按失败计的
  [(t) => /\bINVOCATION_DEADLINE_REPEATED\b/.test(t), "单次调用超时"],
];

export type TenderStopStep = StopReasonStep & { errorMessage: string | null };

/**
 * 招投标的停止原因（FIX-20 D9 的顺序）。所取的是失败步骤时：
 *   1. 具体原因码（余额不足 / 本组织费用上限 / 重试次数用尽 / 长时间没有进展）→ 表中文字；
 *   2. 否则在该步自己的错误里认已知标记（余额不足排第一）；
 *   3. 否则按该步的笼统码查表（工具执行失败 / 综合汇总生成失败…）；
 *   4. 都不认识写「执行出错」。
 * 所取的不是失败步骤时只按 Job 的错误码（与读模型同一张表、同一条规则）。
 */
export function tenderJobStopReason(input: {
  steps: readonly TenderStopStep[];
  jobStatus: string;
  jobErrorCode: string | null;
  jobErrorMessage: string | null;
}): WorkforceStopReason | null {
  const found = findStoppedStepOrLast(input.steps);
  if (!found) return null;
  const [stepIndex, step] = found;
  const stepFailed = step.status === "failed";
  const fromCodes = () => stopReasonFromCodes({ stepFailed, stepErrorCode: step.errorCode, jobErrorCode: input.jobErrorCode, jobStatus: input.jobStatus });
  let reasonZh: string;
  if (!stepFailed || (step.errorCode && STOP_REASON_SPECIFIC_ERROR_CODES.has(step.errorCode))) {
    reasonZh = fromCodes();
  } else {
    const text = step.errorMessage ?? "";
    const marker = KNOWN_TENDER_MARKERS.find(([matches]) => matches(text));
    reasonZh = marker ? marker[1] : fromCodes();
  }
  return { stepIndex, stepTitle: step.title, reasonZh };
}

export function tenderJobStopMessageZh(input: Parameters<typeof tenderJobStopReason>[0]): string {
  return stopReasonSentenceZh(tenderJobStopReason(input));
}

const SURFACED_STATUSES: ReadonlySet<string> = new Set(["failed", "needs_human"]);

export type SurfaceResult = { surfaced: boolean; reason?: "not_found" | "not_tender" | "not_stopped" | "already_terminal" };

/**
 * 收尾改记录前在同一个事务里再确认一次（第一轮修订 A7）：先锁住 Job 那一行，它仍停在失败 / 需要人工处理，
 * 而且继续次数（= 轮次）与开头算的相同。不成立就不改：迟到的上一轮收尾不会把新一轮（已被继续、记录回到分析中）改成未完成。
 * 继续那边也先锁 Job 行再改分析记录，两边同一顺序。
 */
export async function tenderSurfaceStillCurrent(
  tx: Prisma.TransactionClient,
  input: { orgId: string; jobId: string; round: number },
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`SELECT status FROM "AgentRun" WHERE id = ${input.jobId} FOR UPDATE`;
  if (!rows[0] || !SURFACED_STATUSES.has(rows[0].status)) return false;
  return (await countTenderJobContinued(tx, input.orgId, input.jobId)) === input.round;
}

/** 失败通知的这位收件人能不能在卡片上点继续（第一轮修订 A10）：组织有效成员，且过了用户级开关（与卡片同一判定） */
async function recipientCanContinue(orgId: string, userId: string): Promise<boolean> {
  if (!(await isActiveOrgMember(orgId, userId))) return false;
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user) return false;
  return canUserStartFromCard({ orgId, userId, role: user.role });
}

/** Job 停下后的收尾（由 workforce-runtime/domain-hooks 调用；调用方 try/catch） */
export async function surfaceTenderJobStopped(runId: string): Promise<SurfaceResult> {
  const job = await db.agentRun.findUnique({
    where: { id: runId },
    select: { id: true, orgId: true, status: true, errorCode: true, errorMessage: true, metadata: true },
  });
  if (!job) return { surfaced: false, reason: "not_found" };
  const meta = (job.metadata && typeof job.metadata === "object" ? job.metadata : {}) as Record<string, unknown>;
  if (meta.workDomain !== "tender") return { surfaced: false, reason: "not_tender" };
  if (!SURFACED_STATUSES.has(job.status)) return { surfaced: false, reason: "not_stopped" };

  const steps = await db.agentRunStep.findMany({
    where: { orgId: job.orgId, runId: job.id },
    // 按创建顺序 = 计划顺序（与读模型的查询同一排序）
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, title: true, status: true, errorCode: true, errorMessage: true },
  });
  const message = tenderJobStopMessageZh({ steps, jobStatus: job.status, jobErrorCode: job.errorCode, jobErrorMessage: job.errorMessage });
  // FIX-20：错误码取第一个失败步骤自己的；没有失败步骤或那一步没有码时才取 Job 的
  // （[tender-alert] 日志的 code= 与失败通知元数据里的 errorCode 随之是那一步自己的）
  const failedStepCode = steps.find((s) => s.status === "failed")?.errorCode;
  const errorCode = failedStepCode || job.errorCode || (job.status === "needs_human" ? "needs_human" : "workforce_failed");

  // FIX-20b：轮次与「停下时可继续」在改记录之前算；出错不挡收尾（数轮次出错按第 0 轮，判定出错按不可继续写末句）
  let round = 0;
  let continuable = false;
  try {
    round = await countTenderJobContinued(db, job.orgId, job.id);
    if (typeof meta.projectId === "string") {
      const r = await readTenderJobContinueEligibility({ orgId: job.orgId, projectId: meta.projectId, jobId: job.id, assumeRunStoppedNotCancelled: true });
      continuable = r?.ok === true;
    }
  } catch (err) {
    console.warn("[tender-job-surfacing] 判定能否继续失败，按不可继续写通知：", err instanceof Error ? err.name : "unknown");
    continuable = false;
  }

  // 只改仍在「分析中」的那条（既有 CAS），且在同一个事务里确认 Job 仍停着、轮次没变（A7）；改了才会发既有失败通知
  const orgId = job.orgId;
  await runTenderSurfaceHookForTests("before_record_update", job.id);
  const { updated } = await failWorkforceTenderAnalysisRun({
    orgId,
    jobId: job.id,
    errorCode,
    errorMessage: message,
    // round 是开头算出的那个（不在这里重数）：Job 已被继续过，审计条数就对不上
    guard: async (tx) => {
      const current = await tenderSurfaceStillCurrent(tx, { orgId, jobId: job.id, round });
      await runTenderSurfaceHookForTests("in_guard", job.id);
      return current;
    },
    notification: { round, continuable, recipientCanContinue: (userId) => recipientCanContinue(orgId, userId) },
  });
  if (!updated) return { surfaced: false, reason: "already_terminal" };

  const run = await db.tenderAnalysisRun.findFirst({
    where: { orgId: job.orgId, analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION, idempotencyKey: buildWorkforceTenderIdempotencyKey(job.id) },
    select: { id: true, projectId: true, createdById: true, project: { select: { ownerId: true } } },
  });
  // 审计主体：发起人；为空时用项目负责人（系统收尾，afterData.actor 写明 system）
  const auditUserId = run?.createdById ?? run?.project?.ownerId ?? null;
  if (run && auditUserId) {
    await logAudit({
      userId: auditUserId,
      orgId: job.orgId,
      projectId: run.projectId,
      action: TENDER_JOB_FAILED_SURFACED_AUDIT_ACTION,
      targetType: "workforce_job",
      targetId: job.id,
      afterData: { analysisRunId: run.id, jobStatus: job.status, errorCode, message, actor: "system", round, continuable },
    });
  }
  return { surfaced: true };
}
