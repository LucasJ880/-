/**
 * FIX-18 招标分析只留一个入口 —— 「AI 数字员工 · 投标分析」卡片与分析面板入口的显示纯函数（design D2 / D3 / D10 / D11 / D13）
 *
 * 只依赖数据：不连库、不读环境变量、不引 React，客户端组件直接引用；卡片 agent-card.tsx 与面板 analysis-panel.tsx 都只调用它。
 * FIX-20 加在卡片上的重试句、受阻句、「综合汇总未生成」那句逐字搬到这里：句子都由接口给（sentenceZh / blockedReason），
 * 这里只按状态挑出来，不自己拼原因文字。颜色类不在这里（只回语气），卡片按语气选主题里定义过的颜色。
 *
 * FIX-20b（openspec change tender-job-continue-from-failed，design D5）：接口说可继续时多一个主按钮「从失败的这一步继续」，
 * 「重新分析」降为次按钮（startButton.secondary）；点继续走同一个 reduceCardStart。
 * 「已经通知过结束」的记号由 reduceTerminalNotify 决定：同一张作业回到排队 / 分析中（被继续）就清掉，下次结束照常通知。
 */

import { notYetAnalyzedHint } from "@/lib/tender-auto-analysis/exclusion-text";

/** 卡片接口 GET …/tender-analysis/agent 的 agent（客户端视角） */
export type AgentCardPayload = {
  enabled: boolean;
  job: {
    jobId: string;
    status: "QUEUED" | "WORKING" | "NEEDS_YOU" | "COMPLETED" | "PARTIAL" | "FAILED" | "CANCELLED";
    title?: string;
    progress: {
      totalTasks: number;
      completedTasks: number;
      activeTasks: number;
      blockedTasks: number;
    };
    currentTaskTitle?: string;
    needsYou?: { title?: string; detail?: string };
    finalSummary?: string;
    createdAt: string;
    completedAt?: string;
    /**
     * FIX-20b 第二轮修订 Y1：作业停下（需要人工处理 / 失败，不含等审批）不到 2 分钟——收尾窗口。
     * 服务端按自己的时钟算；旧接口没有时按 false
     */
    wrapUpWindow?: boolean;
    /** FIX-20：有步骤在重试时（整句由服务端拼好） */
    retrying?: { stepIndex: number; stepTitle: string; attempt: number; maxRetries: number; reasonZh: string; running: boolean; sentenceZh: string };
    /** FIX-20：进行中而有失败步骤时的停止原因整句 */
    blockedReason?: string;
    /** FIX-20：综合汇总未生成（整句由服务端拼好） */
    synthesisNotGenerated?: { stepIndex: number; stepTitle: string; reasonZh: string; nextStepZh?: string; sentenceZh: string };
  } | null;
  latestAnalysisRun: {
    id: string;
    status: string;
    summaryText: string | null;
    completedAt: string | null;
    /** CHAIN-0c：分析未完成时的原因 */
    failureReason?: string;
  } | null;
  /** FIX-18：当前用户能不能用卡片发起（旧接口没有时按 false） */
  canStart?: boolean;
  /** FIX-18：本项目正有一单在发起、还没建完 */
  starting?: boolean;
  /** FIX-18：文件提示 */
  packageHint?: null | { kind: "ready" } | { kind: "not_yet_analyzed"; count: number };
  /** FIX-20b：最近一次分析可以从失败的这一步继续（只对能用卡片发起的人为 true；旧接口没有时按 false） */
  continuable?: boolean;
};

/** 收尾窗口（第二轮修订 Y1）：作业停下之后这么久以内，分析记录还在「分析中」才当作收尾还没写完 */
export const TENDER_CARD_WRAP_UP_WINDOW_MS = 2 * 60_000;

/**
 * 作业是不是刚停下、还在收尾窗口里（第二轮修订 Y1，服务端调用）：原始状态是需要人工处理或失败（等审批不算），
 * 停下时刻（作业行最后一次更新）距现在不到 2 分钟。时刻都取服务端的，不看客户端时钟、不靠客户端计次。
 */
export function tenderJobInWrapUpWindow(input: { rawStatus: string; stoppedAt: Date; now: Date }): boolean {
  if (input.rawStatus !== "needs_human" && input.rawStatus !== "failed") return false;
  return input.now.getTime() - input.stoppedAt.getTime() < TENDER_CARD_WRAP_UP_WINDOW_MS;
}

/** 卡片与面板上的固定文案 */
export const AGENT_CARD_TEXT = {
  title: "AI 数字员工 · 投标分析",
  notStarted: "尚未运行 AI 数字员工分析",
  queued: "AI 分析已排队，即将开始",
  completed: "AI 分析完成，结果已生成",
  cancelled: "上次 AI 分析已取消",
  failed: "上次 AI 分析未完成",
  starting: "正在启动…",
  startFailedAfterCancel: "上一次分析已取消，新的分析没能启动",
  accountNotEnabled: "你的账号还没开通 AI 数字员工分析，请用本页下方的分析按钮",
  /** 有一次分析正在排队、分析中、等人处理或正在启动时（这时旧按钮会被挡住） */
  accountNotEnabledWhileBusy: "你的账号还没开通 AI 数字员工分析。这次分析结束或被取消后，可以用本页下方的分析按钮。",
  packageReady: "文件已就绪，点「开始 AI 分析」",
  reviewReady: "分析结果已就绪，请在下方审阅确认",
  organizing: "正在整理分析记录…",
  start: "开始 AI 分析",
  restart: "重新分析",
  /** FIX-20b */
  continueFromFailed: "从失败的这一步继续",
  /** FIX-20b（第一轮修订 A5）：两个按钮同时出现时，按钮下面的浅灰说明 */
  continueHint: "「从失败的这一步继续」保留已做完的步骤，只补做没做完的；「重新分析」从第一步重来，用时更长。",
  cancel: "取消",
} as const;

/** 面板空态说明（design D2 的表） */
export const PANEL_EMPTY_TEXT = {
  /** 没开一键分析、或不能用卡片发起：原句 */
  legacy: "暂无分析记录。可对当前项目已上传的投标 PDF 包发起分析（无需重新上传）。",
  /** 能用卡片发起（不看卡片当前状态：卡片可能已在排队或正在启动） */
  card: "暂无分析记录。分析在上方「AI 数字员工 · 投标分析」卡片上发起，完成后结果显示在这里。",
  /** 还不知道该显示哪个入口 */
  plain: "暂无分析记录。",
} as const;

const ACTIVE_JOB_STATUSES: ReadonlySet<string> = new Set(["QUEUED", "WORKING"]);

export type CardTone = "idle" | "active" | "warn" | "done" | "fail";
export type CardNoteTone = "muted" | "warn";

export type CardNote = {
  key: "retrying" | "blocked" | "needs-you" | "failure-reason" | "final-summary" | "file-hint" | "account";
  text: string;
  tone: CardNoteTone;
  /** 最多两行（完成摘要） */
  clamp?: boolean;
};

export type AgentCardViewInput = {
  data: AgentCardPayload | null;
  /** 客户端：点下去之后、读到新作业之前 */
  clientStarting: boolean;
  /**
   * 最近一次发起失败：接口给的原因，以及失败后重新读取到的作业号（作业换了就不再显示）；
   * jobStatus（FIX-20b A4）：重新读到的作业当时的状态——作业状态变了（比如别人点了继续、作业跑完）也不再显示。没有时只看作业号
   */
  startError: { message: string; jobId: string | null; jobStatus?: string | null } | null;
  /** 其它操作（取消）的错误 */
  actionError?: string | null;
  /** 取消请求进行中 */
  busy?: boolean;
};

export type AgentCardView = {
  /** 组织没开一键分析或还没读到数据时不渲染 */
  render: boolean;
  statusLine: string;
  tone: CardTone;
  notes: CardNote[];
  showCancel: boolean;
  /** null = 不显示发起按钮；secondary = 与「从失败的这一步继续」同时出现时的「重新分析」（次按钮，FIX-20b） */
  startButton: null | { label: string; disabled: boolean; restart: boolean; secondary: boolean };
  /** FIX-20b：「从失败的这一步继续」主按钮；null = 不显示 */
  continueButton: null | { label: string; disabled: boolean };
  /** FIX-20b（A5）：两个按钮同时出现时按钮下面那行说明；null = 不显示 */
  buttonHint: string | null;
  errorLine: string | null;
  footer: { reviewReady: boolean; synthesisNote: string | null; organizing: boolean };
  /** 是否每 8 秒重新读取 */
  poll: boolean;
};

/** 卡片读完接口后回报给面板的「能不能用卡片发起」（接口失败、非 2xx、enabled=false 都是 false） */
export function cardCanStartReport(payload: AgentCardPayload | null | undefined): boolean {
  return Boolean(payload && payload.enabled === true && payload.canStart === true);
}

/**
 * 卡片读取失败（非 2xx、抛异常）时回报什么（挑错复核 F5）：还没读到过任何数据 → false（面板显示旧按钮）；
 * 已经读到过数据 → null，不回报，保留上一次的回报（卡片还显示着上一次的数据和按钮，面板不再多出一套旧按钮）。
 */
export function cardReportOnLoadFailure(hasLoadedData: boolean): false | null {
  return hasLoadedData ? null : false;
}

/** 卡片「正在启动 / 启动失败」这段客户端状态（design D10；挑错复核 F2 / F4 抽成纯函数） */
export type CardStartState = {
  /** 「正在启动…」 */
  starting: boolean;
  /** 发起请求成功时的读取序号：此后开始的任何一次读取成功都结束「正在启动」；null = 请求还没成功 */
  endAfterSeq: number | null;
  /** 最近一次发起失败的原因与当时挂的作业号（jobStatus：重新读到时作业的状态，FIX-20b A4） */
  startError: { message: string; jobId: string | null; jobStatus?: string | null } | null;
};

export const CARD_START_IDLE: CardStartState = { starting: false, endAfterSeq: null, startError: null };

export type CardStartEvent =
  /** 点了「开始 AI 分析 / 重新分析」 */
  | { type: "click" }
  /** 发起请求成功；loadSeq = 此刻最后一次读取的序号（请求成功前已发出的读取不算） */
  | { type: "request_ok"; loadSeq: number }
  /**
   * 序号为 seq 的读取成功；job = 这次读到的作业（第二轮修订 Y3：作业号或状态与被拒时记下的不同就清掉被拒原因）。
   * 不带 job 时不动被拒原因（FIX-18 的用法）
   */
  | { type: "load_ok"; seq: number; job?: { jobId: string; status: string } | null }
  /**
   * 发起请求失败，且失败后的重新读取已经结束：reloaded = 重新读到的数据（读取也失败时为 null），
   * shownJobId = 此刻卡片正在显示的作业号。
   */
  | { type: "request_failed_reloaded"; message: string; reloaded: Pick<AgentCardPayload, "job"> | null; shownJobId: string | null }
  /** 点了「取消」：清掉上一次的启动失败原因 */
  | { type: "clear_error" };

/** 被拒原因还挂在这张作业的这个状态上（作业号相同；记了状态时状态也相同） */
function startErrorStillCurrent(
  err: NonNullable<CardStartState["startError"]>,
  job: { jobId: string; status: string } | null,
): boolean {
  if ((job?.jobId ?? null) !== err.jobId) return false;
  return err.jobStatus === undefined || (job?.status ?? null) === err.jobStatus;
}

/**
 * 状态转移：
 * - 点下去：进入「正在启动」，清掉上一次的失败原因；
 * - 请求成功：记下序号，仍在「正在启动」，等之后开始的一次读取成功再结束（不论读到的作业号）；
 * - 请求失败：一直保持「正在启动」到重新读取结束，再同时写入失败原因、结束「正在启动」（中间不闪回旧状态和可点的按钮）；
 *   失败原因挂在重新读到的作业号上，重新读取也失败时挂在当前正在显示的作业号上（照样显示）。
 */
export function reduceCardStart(state: CardStartState, event: CardStartEvent): CardStartState {
  switch (event.type) {
    case "click":
      return { starting: true, endAfterSeq: null, startError: null };
    case "request_ok":
      return { ...state, endAfterSeq: event.loadSeq };
    case "load_ok": {
      // 第二轮修订 Y3：作业号或状态一变就清掉被拒原因，之后状态绕一圈回到原值也不会再出现
      const next = state.startError && event.job !== undefined && !startErrorStillCurrent(state.startError, event.job) ? { ...state, startError: null } : state;
      if (next.endAfterSeq !== null && event.seq > next.endAfterSeq) return { ...next, starting: false, endAfterSeq: null };
      return next;
    }
    case "request_failed_reloaded":
      return {
        starting: false,
        endAfterSeq: null,
        startError: event.reloaded
          ? { message: event.message, jobId: event.reloaded.job?.jobId ?? null, jobStatus: event.reloaded.job?.status ?? null }
          : { message: event.message, jobId: event.shownJobId },
      };
    case "clear_error":
      return state.startError === null ? state : { ...state, startError: null };
  }
}

/**
 * 卡片「已经通知过结束」的记号（FIX-20b，design D5）。作业到了不再排队 / 分析中的状态，就通知一次「分析结束」（面板随之刷新），
 * 同一张作业只通知一次；同一张作业又回到排队 / 分析中（被「从失败的这一步继续」）时清掉记号，这次分析结束时照常再通知。
 */
export function reduceTerminalNotify(
  mark: string | null,
  job: { jobId: string; status: string } | null | undefined,
): { mark: string | null; notify: boolean; refresh: boolean } {
  if (!job) return { mark, notify: false, refresh: false };
  // 第一轮修订 A12：清掉记号的那一下（作业被继续、回到排队 / 分析中）刷新一次下方面板，面板不再停在「AI 分析未完成」
  if (ACTIVE_JOB_STATUSES.has(job.status)) {
    return mark === job.jobId ? { mark: null, notify: false, refresh: true } : { mark, notify: false, refresh: false };
  }
  if (mark === job.jobId) return { mark, notify: false, refresh: false };
  return { mark: job.jobId, notify: true, refresh: false };
}

/** 卡片上的文件提示句（「还没纳入」与面板是 FIX-13 的同一句、同一个 N） */
export function packageHintText(hint: AgentCardPayload["packageHint"]): string | null {
  if (!hint) return null;
  if (hint.kind === "ready") return AGENT_CARD_TEXT.packageReady;
  if (hint.kind === "not_yet_analyzed") return notYetAnalyzedHint(hint.count, 0);
  return null;
}

function baseStatus(job: NonNullable<AgentCardPayload["job"]> | null): { line: string; tone: CardTone } {
  if (!job) return { line: AGENT_CARD_TEXT.notStarted, tone: "idle" };
  switch (job.status) {
    case "QUEUED":
      return { line: AGENT_CARD_TEXT.queued, tone: "active" };
    case "WORKING":
      return {
        line: `AI 分析中 · ${job.progress.completedTasks}/${job.progress.totalTasks} 个任务完成${job.currentTaskTitle ? ` · 当前：${job.currentTaskTitle}` : ""}`,
        tone: "active",
      };
    case "NEEDS_YOU":
      return { line: `AI 分析需要处理${job.needsYou?.title ? `：${job.needsYou.title}` : ""}`, tone: "warn" };
    case "COMPLETED":
      return { line: AGENT_CARD_TEXT.completed, tone: "done" };
    case "CANCELLED":
      return { line: AGENT_CARD_TEXT.cancelled, tone: "fail" };
    default:
      return { line: AGENT_CARD_TEXT.failed, tone: "fail" };
  }
}

/** 卡片的全部显示（design D3 / D10 / D13，FIX-20 的三句） */
export function buildAgentCardView(input: AgentCardViewInput): AgentCardView {
  const data = input.data;
  const empty: AgentCardView = {
    render: false,
    statusLine: "",
    tone: "idle",
    notes: [],
    showCancel: false,
    startButton: null,
    continueButton: null,
    buttonHint: null,
    errorLine: null,
    footer: { reviewReady: false, synthesisNote: null, organizing: false },
    poll: false,
  };
  if (!data || !data.enabled) return empty;

  const job = data.job;
  const run = data.latestAnalysisRun;
  const canStart = data.canStart === true;
  const starting = input.clientStarting || data.starting === true;
  const isActive = job ? ACTIVE_JOB_STATUSES.has(job.status) : false;
  const hasHistory = Boolean(job || run);
  // 发起失败的那句只对「失败后重新读取到的那张作业」有效；作业换了（别人又点了）就不再显示；
  // FIX-20b（A4）：同一张作业的状态变了（别人点了继续、作业跑完）也不再显示
  const startError =
    input.startError &&
    input.startError.jobId === (job?.jobId ?? null) &&
    (input.startError.jobStatus === undefined || input.startError.jobStatus === (job?.status ?? null))
      ? input.startError.message
      : null;

  let statusLine: string;
  let tone: CardTone;
  if (starting) {
    statusLine = AGENT_CARD_TEXT.starting;
    tone = "active";
  } else if (startError && job?.status === "CANCELLED") {
    statusLine = AGENT_CARD_TEXT.startFailedAfterCancel;
    tone = "fail";
  } else {
    const base = baseStatus(job);
    statusLine = base.line;
    tone = base.tone;
  }

  const notes: CardNote[] = [];
  if (!starting && job) {
    // FIX-20：「AI 分析中」那一行后面写重试句与受阻原因（句子由接口给，这里不拼原因文字）
    if (job.status === "WORKING" && job.retrying) {
      notes.push({ key: "retrying", text: job.retrying.sentenceZh, tone: "muted" });
    }
    if (job.status === "WORKING" && job.blockedReason) {
      notes.push({ key: "blocked", text: job.blockedReason, tone: "warn" });
    }
    if (job.status === "NEEDS_YOU" && job.needsYou?.detail && !run?.failureReason) {
      notes.push({ key: "needs-you", text: job.needsYou.detail, tone: "muted" });
    }
  }
  // CHAIN-0c：分析未完成时写明卡在哪一步、为什么（用户主动取消的接口不给原因）
  if (!starting && run?.status === "AGENT_FAILED" && run.failureReason && job?.status !== "WORKING" && job?.status !== "QUEUED") {
    notes.push({ key: "failure-reason", text: run.failureReason, tone: "muted" });
  }
  if (!starting && job?.status === "COMPLETED" && job.finalSummary) {
    notes.push({ key: "final-summary", text: job.finalSummary, tone: "muted", clamp: true });
  }
  // design D13：文件提示只对能用卡片发起的人、没有一单在跑也不在启动时显示（接口已按这些条件算好）
  const fileHint = canStart && !starting && !isActive ? packageHintText(data.packageHint ?? null) : null;
  if (fileHint) {
    notes.push({ key: "file-hint", text: fileHint, tone: data.packageHint?.kind === "not_yet_analyzed" ? "warn" : "muted" });
  }
  // design D3：过不了用户级开关的人只看状态，不给发起按钮；有一次分析在排队 / 分析中 / 等人处理 / 正在启动时，
  // 旧按钮会被挡住，所以不叫他们现在去点，改说这次分析结束或被取消后再用
  if (!canStart) {
    const busy = starting || isActive || job?.status === "NEEDS_YOU";
    notes.push({
      key: "account",
      text: busy ? AGENT_CARD_TEXT.accountNotEnabledWhileBusy : AGENT_CARD_TEXT.accountNotEnabled,
      tone: "muted",
    });
  }

  // FIX-20b（A6）：作业已停下（需要你处理 / 失败）而分析记录还在「分析中」——收尾窗口，与已完成而记录还在分析中一样写「正在整理分析记录…」
  // 第二轮修订 Y1：只在收尾窗口里（服务端说作业停下不到 2 分钟、不是等审批）才算「收尾还没写完」，过了窗口按普通的停下状态显示、不再轮询
  const stoppedButRecordAnalyzing =
    !starting && run?.status === "AGENT_ANALYZING" && (job?.status === "NEEDS_YOU" || job?.status === "FAILED") && job?.wrapUpWindow === true;
  const organizing = run?.status === "AGENT_ANALYZING" && (job?.status === "COMPLETED" || stoppedButRecordAnalyzing);
  let startButton: AgentCardView["startButton"] = null;
  let continueButton: AgentCardView["continueButton"] = null;
  if (canStart) {
    if (starting) {
      // 正在启动（含点了继续之后）：只剩一个不可点的「正在启动…」
      startButton = { label: AGENT_CARD_TEXT.starting, disabled: true, restart: hasHistory, secondary: false };
    } else if (!isActive) {
      // FIX-20b：可继续时「从失败的这一步继续」为主按钮、「重新分析」为次按钮
      const canContinue = data.continuable === true && Boolean(job);
      startButton = {
        label: hasHistory ? AGENT_CARD_TEXT.restart : AGENT_CARD_TEXT.start,
        disabled: Boolean(input.busy),
        restart: hasHistory,
        secondary: canContinue,
      };
      if (canContinue) continueButton = { label: AGENT_CARD_TEXT.continueFromFailed, disabled: Boolean(input.busy) };
    }
  }

  return {
    render: true,
    statusLine,
    tone,
    notes,
    // 「取消」的显示条件不变（排队 / 分析中）；正在启动时不显示
    showCancel: isActive && !starting,
    startButton,
    continueButton,
    buttonHint: continueButton ? AGENT_CARD_TEXT.continueHint : null,
    errorLine: startError ?? input.actionError ?? null,
    footer: {
      reviewReady: run?.status === "REVIEW_REQUIRED",
      // FIX-20：待审阅时，综合汇总没做出来就在「分析结果已就绪」那一行下方写明（只接「招标分析结果见下方。」）
      synthesisNote: run?.status === "REVIEW_REQUIRED" && job?.synthesisNotGenerated ? job.synthesisNotGenerated.sentenceZh : null,
      organizing: organizing,
    },
    // FIX-20b（A6）：作业已停下、分析记录还在「分析中」（收尾还没写完）时也继续读，读到收尾之后才出现「从失败的这一步继续」
    poll: isActive || starting || stoppedButRecordAnalyzing,
  };
}

/** 面板这一侧（design D2 的表） */
export type PanelEntryInput = {
  /** 面板自己的列表请求：还没回来 / 回来了 / 失败（拿不到开关） */
  listState: "loading" | "loaded" | "failed";
  /** 列表带回的组织开关（只在 loaded 时有意义） */
  agentCardEnabled: boolean | null;
  /** 卡片回报的能不能用卡片发起；null = 还没回报 */
  cardReport: boolean | null;
  /** 面板挂没挂卡片（showRunControls） */
  hasCard: boolean;
};

export type PanelEntryView = {
  /** 「分析投标文件」「重新分析当前投标文件包」两个旧按钮 */
  showLegacyEntry: boolean;
  /** 空态说明 */
  emptyText: string;
  /** 覆盖清单下面「还没纳入」那句（随旧入口一起显示或隐藏） */
  showNotYetHint: boolean;
};

export function buildPanelEntryView(input: PanelEntryInput): PanelEntryView {
  const out = (show: boolean, emptyText: string): PanelEntryView => ({
    showLegacyEntry: show,
    emptyText,
    showNotYetHint: show,
  });
  // 没挂卡片（今天只有「提交」页签，走安静空态、运行头部不渲染）：按今天的条件
  if (!input.hasCard) return out(true, PANEL_EMPTY_TEXT.legacy);
  if (input.listState === "loading") return out(false, PANEL_EMPTY_TEXT.plain);
  if (input.listState === "loaded" && input.agentCardEnabled === false) return out(true, PANEL_EMPTY_TEXT.legacy);
  // 组织开着一键分析，或列表失败拿不到开关：按卡片回报，还没回报时不显示
  if (input.cardReport === null) return out(false, PANEL_EMPTY_TEXT.plain);
  if (input.cardReport) return out(false, PANEL_EMPTY_TEXT.card);
  return out(true, PANEL_EMPTY_TEXT.legacy);
}
