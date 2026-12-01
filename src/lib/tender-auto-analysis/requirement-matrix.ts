/**
 * FIX-22「招标要求」页签收口 — 纯函数（客户端可用，不读库、不发请求）
 *
 * 管的是查表判定与文案，界面、读写接口与补翻都从这里取同一份规则：
 * - 哪次分析算完成、未完成时矩阵顶部的两句（design D3）与旧管线失败的白话（D13）；
 * - 五态与确认状态的对应（D4 的表），行上显示什么（D8），计数口径（D11），批量按钮与确认框（D9、G12）；
 * - 中文化状态、补翻的开始与次数、时间预算、重读何时停（D15、D16、D18）；
 * - 分析者模式的页签按分区过滤与收起时的标题（D13、G3）。
 * 五态推出确认状态是查表，不调模型（硬纪律第 7 条）。
 */

/* ══════════ 分析状态 ══════════ */

/** 「已完成」= 等待审核或已批准；其余七种（含不认得的）都是未完成（design D1） */
export const COMPLETED_RUN_STATUSES = ["REVIEW_REQUIRED", "APPROVED"] as const;

export function isRunCompleted(status: string | null | undefined): boolean {
  return status === "REVIEW_REQUIRED" || status === "APPROVED";
}

/** 旧管线「分析失败」后系统还会不会自动重试：状态为分析失败且下次重试时间不为空 */
export function runWillAutoRetry(run: { status: string; nextAttemptAt: Date | string | null | undefined }): boolean {
  return run.status === "FAILED" && run.nextAttemptAt != null;
}

export const MATRIX_TEXT = {
  incompleteHead: "本次分析未完成，以下可能不全",
  afterDone: "分析完成后才能标注",
  afterContinueOrRedo: "继续或重新分析完成后才能标注",
  afterRedo: "重新分析完成后才能标注",
  noRequirements: "这次分析还没有摘出要求",
  notLatest: "这次分析已不是最新的一份，正在重新加载",
  sourceMissing: "来源未记录",
  goMatrix: "去投标合规矩阵逐条看",
  markedPendingLine: (n: number) => `已标的 ${n} 条还没算确认`,
  confirmMarkedButton: (n: number) => `把这 ${n} 条一并确认`,
} as const;

/** 矩阵根元素的锚点：项目解读里原来跳「关键要求」的两个按钮在这里改为滚到矩阵 */
export const BID_FIT_MATRIX_ANCHOR = "bid-fit-matrix";

/** 分析未完成时矩阵顶部的几句；已完成时为空（design D3 的表） */
export function matrixIncompleteLines(input: { status: string; willAutoRetry: boolean; requirementCount: number }): string[] {
  if (isRunCompleted(input.status)) return [];
  let second: string;
  if (input.status === "AGENT_FAILED") second = MATRIX_TEXT.afterContinueOrRedo;
  else if (input.status === "SUPERSEDED" || (input.status === "FAILED" && !input.willAutoRetry)) second = MATRIX_TEXT.afterRedo;
  else second = MATRIX_TEXT.afterDone;
  const out: string[] = [MATRIX_TEXT.incompleteHead, second];
  if (input.requirementCount === 0) out.push(MATRIX_TEXT.noRequirements);
  return out;
}

/** 旧管线「分析失败」时分析状态那一栏的一句固定白话；不收、也不显示内部错误文本 */
export function legacyFailureLine(run: { status: string; willAutoRetry: boolean }): string | null {
  if (run.status !== "FAILED") return null;
  return run.willAutoRetry ? "这次分析出错了，系统会自动重试。" : "这次分析出错停下了，不会再自动重试，请重新分析。";
}

/* ══════════ 五态与确认状态 ══════════ */

export const BID_FIT_VALUES = ["HAVE", "BUILD", "PARTNER", "RFI", "NO_GO"] as const;
export type BidFitValue = (typeof BID_FIT_VALUES)[number];
/** 「这不是要求」：写入时就是审阅状态改为已驳回并去掉五态，不是第六种五态（design D5） */
export const NOT_A_REQUIREMENT = "NOT_A_REQUIREMENT" as const;

export const BID_FIT_LABELS: Record<BidFitValue, string> = {
  HAVE: "已有",
  BUILD: "可开发",
  PARTNER: "需 Partner",
  RFI: "需 RFI",
  NO_GO: "No-Go",
};

export function isBidFitValue(v: unknown): v is BidFitValue {
  return typeof v === "string" && (BID_FIT_VALUES as readonly string[]).includes(v);
}

/** 矩阵写入的请求版本号：旧页面（部署前打开、没刷新）不带它，写入一律拒绝（design D19） */
export const MATRIX_VERSION = 2;
/** 批量写入一次最多几条（与改动前相同） */
export const MATRIX_BATCH_LIMIT = 300;

export const MATRIX_ERRORS = {
  stalePage: { code: "stale_page", zh: "页面版本过旧，请刷新页面后再标注" },
  incomplete: { code: "run_incomplete", zh: "这次分析未完成，完成后才能标注" },
  staleRun: { code: "stale_run", zh: "页面上的分析已有更新，已为你重新加载" },
  approvedRejectedRow: { code: "approved_rejected_row", zh: "批准后已驳回的要求不能再标注" },
  approvedLocked: { code: "approved_locked", zh: "分析已批准，确认状态不能再改" },
} as const;

/** single = 一行选五态或「这不是要求」；batch = 「未标…设为已有」「本组全部已有」；memory = 采纳历史建议；confirm_marked = 一并确认 */
export type MatrixWriteMode = "single" | "batch" | "memory" | "confirm_marked";
export type RowDecision =
  | { kind: "apply"; fit: "keep" | "remove" | BidFitValue; review: "keep" | "CONFIRMED" | "REJECTED" }
  | { kind: "skip" }
  | { kind: "reject" };

/** 整次请求在已批准时就不成立的两种：「这不是要求」与「一并确认」 */
export function matrixRequestRejection(input: { runStatus: string; mode: MatrixWriteMode; target: string | null }): "approved_locked" | null {
  if (input.runStatus !== "APPROVED") return null;
  if (input.mode === "confirm_marked") return "approved_locked";
  if (input.mode === "single" && input.target === NOT_A_REQUIREMENT) return "approved_locked";
  return null;
}

/**
 * 一行要怎么写（design D4 的表）。runStatus 只会是等待审核或已批准（未完成的在这之前就 409 了）。
 * target：single / batch 是五态之一或「这不是要求」，memory 是候选那一项，confirm_marked 为空。
 */
export function decideRowWrite(input: {
  runStatus: string;
  mode: MatrixWriteMode;
  target: string | null;
  row: { reviewStatus: string; hasFit: boolean };
}): RowDecision {
  const approved = input.runStatus === "APPROVED";
  const { reviewStatus, hasFit } = input.row;
  const rejected = reviewStatus === "REJECTED";
  switch (input.mode) {
    case "single": {
      if (input.target === NOT_A_REQUIREMENT) return approved ? { kind: "reject" } : { kind: "apply", fit: "remove", review: "REJECTED" };
      if (!isBidFitValue(input.target)) return { kind: "reject" };
      if (approved) return rejected ? { kind: "reject" } : { kind: "apply", fit: input.target, review: "keep" };
      return { kind: "apply", fit: input.target, review: "CONFIRMED" };
    }
    case "batch":
    case "memory": {
      if (!isBidFitValue(input.target)) return { kind: "skip" };
      if (hasFit || rejected) return { kind: "skip" };
      return { kind: "apply", fit: input.target, review: approved ? "keep" : "CONFIRMED" };
    }
    case "confirm_marked": {
      if (approved) return { kind: "reject" };
      if (hasFit && reviewStatus === "AI_EXTRACTED") return { kind: "apply", fit: "keep", review: "CONFIRMED" };
      return { kind: "skip" };
    }
  }
}

/** 行上显示什么（design D8 的先后） */
export function rowStatusLabel(input: { reviewStatus: string; fit: string | null | undefined; runStatus: string }): string {
  if (input.reviewStatus === "REJECTED") return "这不是要求";
  if (input.fit && isBidFitValue(input.fit)) {
    const label = BID_FIT_LABELS[input.fit];
    if (input.reviewStatus === "AI_EXTRACTED") {
      return input.runStatus === "APPROVED" ? `${label} · 批准前没确认，不进询价单` : `${label} · 待确认`;
    }
    return label;
  }
  if (input.reviewStatus === "CONFIRMED") return "已确认（未标）";
  return "未标";
}

type MarkLike = { fit?: string | null } | null | undefined;
type RowLike = { id: string; reviewStatus: string };

/** 计数口径（design D11）：审阅三项按全部要求算；五态各项与「已标未确认」不算已驳回的行，不在这次分析里的键不算 */
export function matrixCounts(rows: ReadonlyArray<RowLike>, matrix: Readonly<Record<string, MarkLike>>) {
  const review = { confirmed: 0, pending: 0, rejected: 0, total: rows.length };
  const fit = Object.fromEntries(BID_FIT_VALUES.map((v) => [v, 0])) as Record<BidFitValue, number>;
  let markedPending = 0;
  for (const r of rows) {
    if (r.reviewStatus === "CONFIRMED") review.confirmed += 1;
    else if (r.reviewStatus === "AI_EXTRACTED") review.pending += 1;
    else if (r.reviewStatus === "REJECTED") review.rejected += 1;
    if (r.reviewStatus === "REJECTED") continue;
    const f = matrix[r.id]?.fit;
    if (f && isBidFitValue(f)) {
      fit[f] += 1;
      if (r.reviewStatus === "AI_EXTRACTED") markedPending += 1;
    }
  }
  return { review, fit, markedPending };
}

/** 标过五态而仍待确认的行（「已标的 N 条还没算确认」） */
export function markedPendingIds(rows: ReadonlyArray<RowLike>, matrix: Readonly<Record<string, MarkLike>>): string[] {
  return rows.filter((r) => r.reviewStatus === "AI_EXTRACTED" && isBidFitValue(matrix[r.id]?.fit)).map((r) => r.id);
}

/** 批量标注能作用的行：没有五态、也不是已驳回的 */
export function batchEligibleIds(rows: ReadonlyArray<RowLike>, matrix: Readonly<Record<string, MarkLike>>): string[] {
  return rows.filter((r) => r.reviewStatus !== "REJECTED" && !isBidFitValue(matrix[r.id]?.fit)).map((r) => r.id);
}

export function batchHaveLabel(n: number): string {
  return n > MATRIX_BATCH_LIMIT ? `未标 ${n} 条，先把前 ${MATRIX_BATCH_LIMIT} 条设为已有` : `未标 ${n} 条全部设为已有`;
}

/** 一次点击只写前 300 条 */
export function firstBatch<T>(ids: ReadonlyArray<T>): T[] {
  return ids.slice(0, MATRIX_BATCH_LIMIT);
}

/** 批量动作的确认框（design D9：写明条数；等待审核时写明会算作已确认，批准后写明不改确认状态） */
export function batchConfirmZh(input: { kind: "all" | "group" | "memory" | "confirm_marked"; count: number; runStatus: string }): string {
  const n = input.count;
  const head =
    input.kind === "all"
      ? `把当前可见的 ${n} 条未标要求全部标为「已有」？已标的与「这不是要求」的不受影响。`
      : input.kind === "group"
        ? `把本组 ${n} 条未标要求全部标为「已有」？已标的与「这不是要求」的不受影响。`
        : input.kind === "memory"
          ? `采纳 ${n} 条历史建议，按别的项目里相同或相似条款的标注带入？`
          : `把已标五态、还没确认的 ${n} 条一并确认？五态不变。`;
  const tail =
    input.runStatus === "APPROVED"
      ? "批准后的标注不改确认状态，没确认的不会进询价单。"
      : "这些要求会算作已确认，属于供应商侧的会进询价单。";
  return `${head}\n${tail}`;
}

/* ══════════ 中文化（自动补翻） ══════════ */

export const ZH_BACKFILL_MAX_AUTO = 2;
/** 开始后这么久之内、还没写下结果的，算「有补翻在进行」（大于路由的 maxDuration 120 秒） */
export const ZH_BACKFILL_IN_PROGRESS_MS = 150_000;
export const ZH_BACKFILL_CAP_MS = 100_000;
/** 从请求开始算的窗口：给写回留 15 秒（maxDuration 120 秒） */
export const ZH_BACKFILL_WINDOW_MS = 105_000;
export const ZH_POLL_INTERVAL_MS = 15_000;
export const ZH_POLL_MAX_PER_ATTEMPT = 12;
export const ZH_STALLED_TEXT = "自动翻译还没完成，稍后刷新页面查看";
export const ZH_TEXT = {
  autoRunning: "正在自动翻译成中文…",
  manualRunning: "正在翻译成中文…",
  fallbackNoWrite: (n: number) => `有 ${n} 条要求还是英文，自动翻译没有译完，请项目负责人点「翻译成中文」`,
  manualIncomplete: "这次分析未完成，完成后再翻译",
  inProgress: "正在自动翻译，请稍候",
} as const;

export type ZhBackfillKind = "auto" | "manual";
/** 摘要 JSON 里的补翻记录：只有开始时间、方式、自动次数、上次译成几条与上次结果；不记是谁、哪个进程（G9） */
export type ZhBackfillRecord = {
  startedAt: string | null;
  startedKind: ZhBackfillKind | null;
  autoAttempts: number;
  autoLastTranslated: number | null;
  last: { at: string; kind: ZhBackfillKind; translated: number; failed: number } | null;
};

export function zhBackfillOf(summaryJson: unknown): ZhBackfillRecord {
  const sj = summaryJson && typeof summaryJson === "object" ? (summaryJson as Record<string, unknown>) : {};
  const z = sj.zhBackfill && typeof sj.zhBackfill === "object" ? (sj.zhBackfill as Record<string, unknown>) : {};
  const kind = (v: unknown): ZhBackfillKind | null => (v === "auto" || v === "manual" ? v : null);
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const lastRaw = z.last && typeof z.last === "object" ? (z.last as Record<string, unknown>) : null;
  const last =
    lastRaw && typeof lastRaw.at === "string" && kind(lastRaw.kind)
      ? { at: lastRaw.at, kind: kind(lastRaw.kind)!, translated: num(lastRaw.translated) ?? 0, failed: num(lastRaw.failed) ?? 0 }
      : null;
  return {
    startedAt: typeof z.startedAt === "string" ? z.startedAt : null,
    startedKind: kind(z.startedKind),
    autoAttempts: Math.max(0, Math.floor(num(z.autoAttempts) ?? 0)),
    autoLastTranslated: num(z.autoLastTranslated),
    last,
  };
}

/** 「有补翻在进行」= 开始不到 150 秒，且这一次还没写下结果 */
export function zhBackfillInProgress(rec: ZhBackfillRecord, now: number): boolean {
  if (!rec.startedAt) return false;
  const started = Date.parse(rec.startedAt);
  if (!Number.isFinite(started) || now - started >= ZH_BACKFILL_IN_PROGRESS_MS) return false;
  if (!rec.last) return true;
  const lastAt = Date.parse(rec.last.at);
  return !Number.isFinite(lastAt) || lastAt < started;
}

/** 自动补翻还有没有次数：没补过；或补过 1 次且那一次至少译成 1 条（中断的那一次 autoLastTranslated 为空，按没有进展算） */
export function zhAutoAttemptsLeft(rec: ZhBackfillRecord): boolean {
  if (rec.autoAttempts <= 0) return true;
  return rec.autoAttempts < ZH_BACKFILL_MAX_AUTO && (rec.autoLastTranslated ?? 0) >= 1;
}

/** 补翻的开始（自动与手动共用，design D15）：在锁里重读记录后调用 */
export function decideZhBackfillStart(
  rec: ZhBackfillRecord,
  kind: ZhBackfillKind,
  now: number,
): { ok: true; next: ZhBackfillRecord; attempt: number } | { ok: false; reason: "in_progress" | "no_attempts" } {
  if (zhBackfillInProgress(rec, now)) return { ok: false, reason: "in_progress" };
  if (kind === "auto" && !zhAutoAttemptsLeft(rec)) return { ok: false, reason: "no_attempts" };
  const next: ZhBackfillRecord = {
    startedAt: new Date(now).toISOString(),
    startedKind: kind,
    autoAttempts: kind === "auto" ? rec.autoAttempts + 1 : rec.autoAttempts,
    autoLastTranslated: kind === "auto" ? null : rec.autoLastTranslated,
    last: rec.last,
  };
  return { ok: true, next, attempt: kind === "auto" ? next.autoAttempts : 0 };
}

export type ZhState = {
  state: "none" | "auto" | "fallback";
  /** 要求译文里还是英文的条数（按这次分析的全部要求算） */
  englishCount: number;
  /** 这是第几次自动补翻（手动时为 0） */
  attempt: number;
  kind: ZhBackfillKind | null;
  /** 该补：读接口据此把补翻交给「响应发出后执行」 */
  shouldStart: boolean;
};

/** 中文化状态（design D16 的表） */
export function zhStateFor(input: {
  completed: boolean;
  isLatest: boolean;
  englishRequirementCount: number;
  englishOtherCount: number;
  record: ZhBackfillRecord;
  now: number;
}): ZhState {
  const englishCount = input.englishRequirementCount;
  const none: ZhState = { state: "none", englishCount, attempt: 0, kind: null, shouldStart: false };
  if (!input.completed || !input.isLatest) return none;
  const anyEnglish = input.englishRequirementCount > 0 || input.englishOtherCount > 0;
  if (!anyEnglish) return none;
  const rec = input.record;
  if (zhBackfillInProgress(rec, input.now)) {
    const kind = rec.startedKind ?? "auto";
    return { state: "auto", englishCount, attempt: kind === "auto" ? rec.autoAttempts : 0, kind, shouldStart: false };
  }
  if (zhAutoAttemptsLeft(rec)) {
    return { state: "auto", englishCount, attempt: rec.autoAttempts + 1, kind: "auto", shouldStart: true };
  }
  if (input.englishRequirementCount > 0) return { state: "fallback", englishCount, attempt: 0, kind: null, shouldStart: false };
  return none;
}

/** 卡片上怎么显示中文化状态 */
export function zhDisplay(zh: Pick<ZhState, "state" | "englishCount" | "kind">, canManage: boolean): { text: string | null; showButton: boolean } {
  if (zh.state === "auto") return { text: zh.kind === "manual" ? ZH_TEXT.manualRunning : ZH_TEXT.autoRunning, showButton: false };
  if (zh.state === "fallback") return canManage ? { text: null, showButton: true } : { text: ZH_TEXT.fallbackNoWrite(zh.englishCount), showButton: false };
  return { text: null, showButton: false };
}

export type ZhPollState = { attempt: number | null; reads: number };
export const ZH_POLL_START: ZhPollState = { attempt: null, reads: 0 };

/**
 * 每次读完接口后调用：补翻进行中时每 15 秒重读一次，同一次补翻（按 attempt 认）最多重读 12 次；
 * 换了下一次补翻重新计；12 次用完停下（stalled）。
 */
export function nextZhPoll(prev: ZhPollState, zh: Pick<ZhState, "state" | "attempt" | "kind">): { next: ZhPollState; poll: boolean; stalled: boolean } {
  if (zh.state !== "auto") return { next: ZH_POLL_START, poll: false, stalled: false };
  const key = zh.kind === "manual" ? -1 : zh.attempt;
  const reads = prev.attempt === key ? prev.reads : 0;
  if (reads >= ZH_POLL_MAX_PER_ATTEMPT) return { next: { attempt: key, reads }, poll: false, stalled: true };
  return { next: { attempt: key, reads: reads + 1 }, poll: true, stalled: false };
}

/** 补翻预算 = min(100 秒, 请求开始 + 105 秒 − 现在)，不小于 0（design D18） */
export function zhBackfillBudgetMs(requestStartedAt: number, now: number): number {
  return Math.max(0, Math.min(ZH_BACKFILL_CAP_MS, requestStartedAt + ZH_BACKFILL_WINDOW_MS - now));
}

/* ══════════ 分析者模式的页签 ══════════ */

const ANALYST_TAB_SECTION: Record<string, string> = {
  analyst_overview: "report",
  analyst_key: "requirements",
  analyst_risks: "risks",
  analyst_clar: "clarifications",
  requirements: "requirements",
  sources: "sources",
};

/** 分析者模式的页签按分区过滤（design D13）：没传分区时照旧全部显示 */
export function analystTabAllowed(key: string, sections: ReadonlyArray<string> | undefined): boolean {
  if (!sections || sections.length === 0) return true;
  const section = ANALYST_TAB_SECTION[key];
  return section ? sections.includes(section) : false;
}

/** 其余分区收起时的那一行标题 */
export function foldedSectionsTitle(analystMode: boolean): string {
  return analystMode ? "项目解读 · 风险与缺口 · 澄清 / RFI · 来源" : "风险 · 澄清问题 · 中文分析 · 来源";
}

/** 面板交给矩阵插槽的对象（design D2）；页签把它原样展开成矩阵卡片的属性 */
export type MatrixSlotProps = { runId: string; status: string; reload: () => void };
