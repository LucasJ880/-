"use client";

/**
 * Tender T1B — 一键 AI 分析卡片（任务书 §8/§26/§27/§33）
 *
 * 可复用自包含组件：自取数、自轮询，不依赖父级布局（T1A 未合并期间
 * 挂在 TenderAnalysisPanel 顶部；T1A 合并后随 panel 进入新 5-Tab 布局）。
 * feature flag 关闭（GET 返回 enabled=false）时渲染 null——现有用户
 * 行为原样保持（§37）。
 *
 * 用户永远不需要理解 AgentRun/Task/Handoff：状态用人话，
 * 「查看执行详情」链接到既有 Workforce Job Center（§25/§26）。
 *
 * FIX-18（openspec change tender-analysis-single-entry）：显示全部由纯函数 buildAgentCardView 算
 * （src/lib/tender-workforce/agent-card-view.ts）；点下去到读到新作业之间显示「正在启动…」，状态转移在纯函数 reduceCardStart；
 * 发起失败后也重新读取，读完才写入失败原因、结束「正在启动」；每次读完把「能不能用卡片发起」回报给面板（enabled=false 回报 false；
 * 还没读到过数据时接口失败、非 2xx 回报 false，已经读到过数据时保留上一次的回报）；按钮用主题里定义过的颜色。
 *
 * FIX-20b（openspec change tender-job-continue-from-failed）：可继续时主按钮「从失败的这一步继续」、「重新分析」为次按钮；
 * 点继续走同一个发起流程（reduceCardStart，请求期间「正在启动…」）；「已通知结束」的记号由 reduceTerminalNotify 决定，
 * 同一张作业被继续后回到分析中就清掉，这次分析结束时照常通知面板刷新。
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { useNavigationAccess } from "@/lib/navigation/use-navigation-access";
import {
  AGENT_CARD_TEXT,
  CARD_START_IDLE,
  buildAgentCardView,
  cardCanStartReport,
  cardReportOnLoadFailure,
  reduceCardStart,
  reduceTerminalNotify,
  type AgentCardPayload,
  type CardNoteTone,
  type CardTone,
} from "@/lib/tender-workforce/agent-card-view";

function newRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** 发起按钮：与「招标要求」页签「向业主提问」同一组颜色与形状（design D12） */
const START_BUTTON_CLASS =
  "rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:bg-accent-hover disabled:opacity-50";
/** 次按钮（「取消」，以及可继续时的「重新分析」）：有边框，悬停底色与通用 Button 的 ghost 变体一样 */
const SECONDARY_BUTTON_CLASS =
  "rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-foreground/[0.04] disabled:opacity-50";

const TONE_CLASS: Record<CardTone, string> = {
  active: "text-blue-600",
  warn: "text-amber-600",
  done: "text-emerald-600",
  fail: "text-muted",
  idle: "text-muted",
};

const NOTE_TONE_CLASS: Record<CardNoteTone, string> = {
  muted: "text-muted",
  // 白底上 amber-600 对比度约 3:1，小字看不清；用 amber-700
  warn: "text-amber-700",
};

/** 与既有测试锚点保持一致的 data-testid */
const NOTE_TEST_ID: Partial<Record<string, string>> = {
  retrying: "tender-analysis-retrying",
  blocked: "tender-analysis-blocked-reason",
  "failure-reason": "tender-analysis-failure-reason",
  "file-hint": "tender-analysis-package-hint",
  account: "tender-analysis-account-not-enabled",
};

type Props = {
  projectId: string;
  /** Job 到达终态时通知父级刷新分析结果（可选） */
  onAnalysisFinished?: () => void;
  /** FIX-18：每次读完接口，回报当前用户能不能用卡片发起（面板据此决定旧按钮，design D2） */
  onCanStartChange?: (canStart: boolean) => void;
};

export function TenderAnalysisAgentCard({ projectId, onAnalysisFinished, onCanStartChange }: Props) {
  // VIS-1b：作业固定是投标域——「查看执行详情」只给作业详情与招投标中心都放行的人（design D12）
  const { canOpen } = useNavigationAccess();
  const [data, setData] = useState<AgentCardPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // FIX-18：「正在启动 / 启动失败」的状态转移在纯函数 reduceCardStart 里（design D10）：点下去之后、请求成功后
  // 第一次读到卡片数据之前显示「正在启动…」（建单还没完成的情形由接口的 starting 覆盖）；请求失败时保持到重新读取结束
  const [startState, dispatchStart] = useReducer(reduceCardStart, CARD_START_IDLE);
  const clientStarting = startState.starting;
  const startError = startState.startError;
  // 每次读取的序号：请求成功时记下当时的序号，之后开始的读取成功才结束「正在启动」（请求成功前就已发出的轮询读取不算）
  const loadSeqRef = useRef(0);
  // 读到过数据没有：读取失败时只有还没读到过数据才回报 false（cardReportOnLoadFailure）
  const hasLoadedRef = useRef(false);
  // 当前正在显示的作业号：发起失败后重新读取也失败时，失败原因挂在它上面（照样显示）
  const shownJobIdRef = useRef<string | null>(null);
  // 同一次"启动意图"内保持稳定（双击共享同一 requestId → 服务端幂等）；
  // 到达终态后重置，允许下一次「重新分析」
  const requestIdRef = useRef<string>(newRequestId());
  const lastTerminalNotifiedRef = useRef<string | null>(null);

  // 回报给面板的回调放进 ref：父组件传内联函数时 load 也不会每次渲染都变（不会反复读取）
  const reportRef = useRef(onCanStartChange);
  useEffect(() => {
    reportRef.current = onCanStartChange;
  }, [onCanStartChange]);
  const reportCanStart = useCallback((canStart: boolean) => reportRef.current?.(canStart), []);

  const load = useCallback(async (): Promise<AgentCardPayload | null> => {
    const seq = ++loadSeqRef.current;
    try {
      const res = await apiFetch(`/api/projects/${projectId}/tender-analysis/agent`);
      if (!res.ok) {
        const report = cardReportOnLoadFailure(hasLoadedRef.current);
        if (report !== null) reportCanStart(report);
        return null;
      }
      const body = (await res.json()) as { agent: AgentCardPayload };
      // 回报在任何提前返回之前（enabled=false 时回报 false）
      reportCanStart(cardCanStartReport(body.agent));
      hasLoadedRef.current = true;
      setData(body.agent);
      dispatchStart({ type: "load_ok", seq, job: body.agent.job });
      return body.agent;
    } catch {
      const report = cardReportOnLoadFailure(hasLoadedRef.current);
      if (report !== null) reportCanStart(report);
      /* 静默：状态轮询失败不打扰用户 */
      return null;
    }
  }, [projectId, reportCanStart]);

  useEffect(() => {
    void load();
  }, [load]);

  const view = buildAgentCardView({ data, clientStarting, startError, actionError, busy });

  // 排队 / 分析中 / 正在启动时每 8 秒轮询
  useEffect(() => {
    if (!view.poll) return;
    const timer = setInterval(() => void load(), 8000);
    return () => clearInterval(timer);
  }, [view.poll, load]);

  useEffect(() => {
    shownJobIdRef.current = data?.job?.jobId ?? null;
  }, [data]);

  // 终态通知父级刷新结果 + 重置 requestId；同一张作业被继续、回到分析中时清掉记号并刷新一次面板（FIX-20b，A12）
  useEffect(() => {
    const next = reduceTerminalNotify(lastTerminalNotifiedRef.current, data?.job ?? null);
    lastTerminalNotifiedRef.current = next.mark;
    if (next.refresh) {
      onAnalysisFinished?.();
      return;
    }
    if (!next.notify) return;
    requestIdRef.current = newRequestId();
    onAnalysisFinished?.();
  }, [data, onAnalysisFinished]);

  // continueJobId（FIX-20b）：点的是「从失败的这一步继续」——请求体换成 continue + jobId，其余流程与开始 / 重新分析相同
  const start = async (restart: boolean, continueJobId?: string | null) => {
    dispatchStart({ type: "click" });
    setActionError(null);
    let failure: string | null = null;
    try {
      const res = await apiFetch(`/api/projects/${projectId}/tender-analysis/agent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          continueJobId ? { action: "continue", jobId: continueJobId } : { action: restart ? "restart" : "start", requestId: requestIdRef.current },
        ),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; jobId?: string };
      if (!res.ok) {
        failure = body.error ?? "操作失败，请稍后重试";
      } else {
        // 请求成功：之后开始的任何一次读取成功都结束「正在启动」（不论读到的作业号是不是这次返回的那个）
        dispatchStart({ type: "request_ok", loadSeq: loadSeqRef.current });
      }
    } catch {
      failure = "操作失败，请稍后重试";
    }
    if (failure !== null) {
      // 发起失败后也重新读取（上一次分析可能已被取消，design D10）；读完才同时写入失败原因、结束「正在启动」
      const latest = await load();
      dispatchStart({ type: "request_failed_reloaded", message: failure, reloaded: latest, shownJobId: shownJobIdRef.current });
      return;
    }
    // 读失败时保持「正在启动」并按 8 秒轮询，下一次读取成功就结束
    await load();
  };

  const cancel = async () => {
    if (!data?.job) return;
    setBusy(true);
    setActionError(null);
    dispatchStart({ type: "clear_error" });
    try {
      const res = await apiFetch(`/api/projects/${projectId}/tender-analysis/agent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", jobId: data.job.jobId }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setActionError(body.error ?? "操作失败，请稍后重试");
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  // flag 关闭 / 尚未加载：不渲染任何新 UI（legacy 行为原样）
  if (!view.render || !data) return null;
  const job = data.job;
  const startButton = view.startButton;

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-3" data-testid="tender-analysis-agent-card">
      {/* FIX-20b（A3）：窄屏两个按钮放不下时整块换行，左栏至少 15rem，不被挤成一条 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <div className="text-sm font-medium">{AGENT_CARD_TEXT.title}</div>
          <div className={`mt-1 text-sm ${TONE_CLASS[view.tone]}`} data-testid="tender-analysis-agent-status">
            {view.statusLine}
          </div>
          {view.notes.map((note) => (
            <div
              key={note.key}
              className={`mt-1 text-xs ${NOTE_TONE_CLASS[note.tone]}${note.clamp ? " line-clamp-2" : ""}`}
              data-testid={NOTE_TEST_ID[note.key]}
            >
              {note.text}
            </div>
          ))}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {view.showCancel ? (
            <button type="button" onClick={() => void cancel()} disabled={busy} className={SECONDARY_BUTTON_CLASS}>
              {AGENT_CARD_TEXT.cancel}
            </button>
          ) : null}
          {startButton ? (
            <button
              type="button"
              onClick={() => void start(startButton.restart)}
              disabled={startButton.disabled}
              className={startButton.secondary ? SECONDARY_BUTTON_CLASS : START_BUTTON_CLASS}
              data-testid="tender-analysis-start"
            >
              {startButton.label}
            </button>
          ) : null}
          {view.continueButton && job ? (
            <button
              type="button"
              onClick={() => void start(false, job.jobId)}
              disabled={view.continueButton.disabled}
              className={START_BUTTON_CLASS}
              data-testid="tender-analysis-continue"
            >
              {view.continueButton.label}
            </button>
          ) : null}
        </div>
      </div>
      {view.buttonHint ? (
        <div className="text-xs text-muted" data-testid="tender-analysis-continue-hint">
          {view.buttonHint}
        </div>
      ) : null}
      {view.errorLine ? <div className="text-xs text-red-600">{view.errorLine}</div> : null}
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        {job && canOpen(`/workforce/${job.jobId}`) && canOpen("/bids") ? (
          <a href={`/workforce/${job.jobId}`} className="underline-offset-2 hover:underline">
            查看执行详情
          </a>
        ) : null}
        {view.footer.reviewReady ? <span>{AGENT_CARD_TEXT.reviewReady}</span> : null}
        {view.footer.synthesisNote ? (
          <span className="basis-full" data-testid="tender-analysis-synthesis-not-generated">
            {view.footer.synthesisNote}
          </span>
        ) : null}
        {view.footer.organizing ? <span>{AGENT_CARD_TEXT.organizing}</span> : null}
      </div>
    </div>
  );
}
