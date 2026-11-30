/**
 * FIX-18 招标分析只留一个入口 —— 纯规则（不连库、不读环境变量，客户端也能引用）
 *
 * openspec change tender-analysis-single-entry（design D5 / D6 / D7）：
 * - 两条分析流程被对方挡住、等锁超时时回给用户的四句文案，只在这里定义一次；
 * - 一键分析（数字员工作业）与旧的自动分析（TenderAnalysisRun 旧版本）「在跑」的判定；
 * - 一键分析的活跃阻断集（由 trigger-service.ts 转导出，t1b-pure.test.ts 的引用不变）。
 * 连库的部分（拿锁、试拿锁、查两边、能不能用卡片发起）在 single-entry.ts。
 */

import { SUPERSEDABLE_RUN_STATUSES } from "@/lib/tender-auto-analysis/enqueue-helpers";

/**
 * 「同类活跃分析 Job」判定集（T1B §10）：queued / acknowledged / planning / planned / running /
 * executing / verifying / repairing / awaiting_approval / needs_human 都视为活跃
 * （needs_human 需用户显式「重新分析」= restart 才会替换）。
 */
export const TENDER_JOB_BLOCKING_STATUSES = [
  "queued",
  "acknowledged",
  "planning",
  "planned",
  "running",
  "executing",
  "verifying",
  "repairing",
  "awaiting_approval",
  "needs_human",
] as const;

/** 只能由人恢复的两种等待（design D5：组织关了一键分析时不算在跑） */
export const TENDER_JOB_HUMAN_WAIT_STATUSES = ["awaiting_approval", "needs_human"] as const;

/**
 * 作业「正在排队或分析中」（卡片显示「AI 分析已排队 / 分析中」、没有发起按钮）：活跃阻断集去掉等审批、等人处理。
 * 卡片接口算文件提示时用它判断「有一次分析在跑」，与卡片发起按钮的显示条件一致（挑错复核 F8）：
 * 等人处理 / 等审批时卡片有「重新分析」按钮，文件提示照常算。
 */
export const TENDER_JOB_RUNNING_STATUSES = TENDER_JOB_BLOCKING_STATUSES.filter(
  (s) => !(TENDER_JOB_HUMAN_WAIT_STATUSES as readonly string[]).includes(s),
);

/** 旧管线「在跑」的状态（与 enqueue-helpers 的可抢占集合相同：PENDING / EXTRACTING / ANALYZING） */
export const LEGACY_IN_FLIGHT_STATUSES = SUPERSEDABLE_RUN_STATUSES;

/**
 * 旧管线失败后定时任务还会再认领的尝试次数上限：与 src/lib/tender-auto-analysis/worker.ts 的 MAX_ATTEMPTS 相同
 * （worker.ts 引用了模型与解析模块，这里不引它；single-entry.test.ts 逐字核对两处的值）。
 */
export const LEGACY_RETRY_MAX_ATTEMPTS = 5;

/** 四句文案（design D7）。只在这里定义；enqueue-outcome.ts、trigger-service.ts、enqueue-package.ts 引用 */
export const SINGLE_ENTRY_TEXT = {
  /** 一键分析被旧管线挡住（卡片发起，409 ACTIVE_JOB_EXISTS） */
  blockedByLegacy:
    "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。",
  /** 旧管线被一键分析挡住，组织开着一键分析 */
  blockedByWorkforceOrgOn:
    "AI 数字员工正在分析这个项目（或在等人处理），进度见「AI 数字员工 · 投标分析」卡片；那一次分析结束后再发起。",
  /** 旧管线被一键分析挡住，组织关了一键分析（卡片不显示，不能指向卡片） */
  blockedByWorkforceOrgOff: "AI 数字员工还有一次分析没跑完，跑完后再发起。",
  /** 等锁超过 10 秒 */
  startInProgress: "这个项目正有一次分析在启动，过几秒再试。",
} as const;

/** 开了一键分析的组织上传后不自动发起（做法 B）时给的说明（原因码 agent_card_manual） */
export const AGENT_CARD_MANUAL_MESSAGE =
  "已开通 AI 数字员工分析：上传后不自动分析，请在「AI 数字员工 · 投标分析」卡片上发起";

/**
 * 过不了用户级开关时一键分析发起的 403 文案（FIX-18 新加的提前判定用；码值仍是 WORKFORCE_DISABLED）。
 * 建作业里那次判定（src/lib/workforce-runtime/job.ts）原有的「Workforce Runtime 未开启，无法启动 AI 分析」不动。
 */
export const WORKFORCE_DISABLED_MESSAGE = "你的账号还没开通 AI 数字员工分析，不能在卡片上发起。";

function includes(list: readonly string[], v: string | null | undefined): boolean {
  return typeof v === "string" && list.includes(v);
}

/**
 * 一张招投标作业算不算「一键分析在跑」（design D5）：在活跃阻断集里；
 * 组织关了一键分析时，等审批与等人处理不算（卡片不显示、作业中心只读，没人能处理或取消它）。
 */
export function isWorkforceJobBlocking(status: string | null | undefined, orgEnabled: boolean): boolean {
  if (!includes(TENDER_JOB_BLOCKING_STATUSES, status)) return false;
  if (!orgEnabled && includes(TENDER_JOB_HUMAN_WAIT_STATUSES, status)) return false;
  return true;
}

export type WorkforceBlockingInput = {
  /** 本项目的招投标作业状态（已按项目查出） */
  jobStatuses: ReadonlyArray<string | null | undefined>;
  /**
   * 本项目停在「AI 数字员工分析中」的领域记录，各带它对应作业（按幂等键 tender-workforce:v1:<jobId> 找到）的状态；
   * 找不到作业时为 null。领域记录本身不单独算，只看它的作业（design D5）。
   */
  analyzingRunJobStatuses?: ReadonlyArray<string | null | undefined>;
  orgEnabled: boolean;
};

export type WorkforceBlockingDecision =
  | { blocked: false }
  | { blocked: true; message: string };

/** 旧管线发起时：一键分析在不在跑；在跑时给出组织开着 / 关着的那句 */
export function decideWorkforceBlocking(input: WorkforceBlockingInput): WorkforceBlockingDecision {
  const statuses = [...input.jobStatuses, ...(input.analyzingRunJobStatuses ?? [])];
  const blocked = statuses.some((s) => isWorkforceJobBlocking(s, input.orgEnabled));
  if (!blocked) return { blocked: false };
  return {
    blocked: true,
    message: input.orgEnabled ? SINGLE_ENTRY_TEXT.blockedByWorkforceOrgOn : SINGLE_ENTRY_TEXT.blockedByWorkforceOrgOff,
  };
}

export type LegacyRunRow = {
  status: string;
  analysisVersion: string | null | undefined;
  attemptCount?: number | null;
};

/** 旧管线「在跑」（design D5）：非一键分析版本、状态是 PENDING / EXTRACTING / ANALYZING */
export function isLegacyRunInFlight(run: LegacyRunRow, workforceAnalysisVersion: string): boolean {
  return run.analysisVersion !== workforceAnalysisVersion && includes(LEGACY_IN_FLIGHT_STATUSES, run.status);
}

/** 旧管线「已失败、定时任务还会重试」（design D6）：非一键分析版本、FAILED、尝试次数没到上限 */
export function isLegacyRunRetryPending(run: LegacyRunRow, workforceAnalysisVersion: string): boolean {
  return (
    run.analysisVersion !== workforceAnalysisVersion &&
    run.status === "FAILED" &&
    (run.attemptCount ?? 0) < LEGACY_RETRY_MAX_ATTEMPTS
  );
}

/** 一键分析领域记录的幂等键（analysis-run-service.ts buildWorkforceTenderIdempotencyKey）里取出作业号 */
export function jobIdFromWorkforceIdempotencyKey(key: string | null | undefined): string | null {
  const m = /^tender-workforce:v1:(.+)$/.exec(key ?? "");
  return m ? m[1] : null;
}
