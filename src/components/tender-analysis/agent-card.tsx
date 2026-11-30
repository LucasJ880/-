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
 * （src/lib/tender-workforce/agent-card-view.ts）；点下去到读到新作业之间显示「正在启动…」；发起失败后也重新读取；
 * 每次读完把「能不能用卡片发起」回报给面板（接口失败、非 2xx、enabled=false 都回报 false）；按钮用主题里定义过的颜色。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { useNavigationAccess } from "@/lib/navigation/use-navigation-access";
import {
  AGENT_CARD_TEXT,
  buildAgentCardView,
  cardCanStartReport,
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
/** 「取消」：有边框的次按钮，悬停底色与通用 Button 的 ghost 变体一样 */
const CANCEL_BUTTON_CLASS =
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
  warn: "text-amber-600",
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
  // FIX-18：点下去之后、读到请求返回的那张作业之前，卡片显示「正在启动…」
  const [clientStarting, setClientStarting] = useState(false);
  const [expectedJobId, setExpectedJobId] = useState<string | null>(null);
  const [startError, setStartError] = useState<{ message: string; jobId: string | null } | null>(null);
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
    try {
      const res = await apiFetch(`/api/projects/${projectId}/tender-analysis/agent`);
      if (!res.ok) {
        reportCanStart(false);
        return null;
      }
      const body = (await res.json()) as { agent: AgentCardPayload };
      // 回报在任何提前返回之前（enabled=false 时回报 false）
      reportCanStart(cardCanStartReport(body.agent));
      setData(body.agent);
      return body.agent;
    } catch {
      reportCanStart(false);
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

  // 读到请求返回的那张作业，「正在启动」结束
  useEffect(() => {
    if (clientStarting && expectedJobId && data?.job?.jobId === expectedJobId) {
      setClientStarting(false);
      setExpectedJobId(null);
    }
  }, [clientStarting, expectedJobId, data]);

  // 终态通知父级刷新结果 + 重置 requestId
  useEffect(() => {
    const job = data?.job;
    if (!job) return;
    if (job.status === "QUEUED" || job.status === "WORKING") return;
    if (lastTerminalNotifiedRef.current === job.jobId) return;
    lastTerminalNotifiedRef.current = job.jobId;
    requestIdRef.current = newRequestId();
    onAnalysisFinished?.();
  }, [data, onAnalysisFinished]);

  const start = async (restart: boolean) => {
    setClientStarting(true);
    setExpectedJobId(null);
    setStartError(null);
    setActionError(null);
    let failure: string | null = null;
    let createdJobId: string | null = null;
    try {
      const res = await apiFetch(`/api/projects/${projectId}/tender-analysis/agent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: restart ? "restart" : "start", requestId: requestIdRef.current }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; jobId?: string };
      if (!res.ok) {
        failure = body.error ?? "操作失败，请稍后重试";
      } else if (body.jobId) {
        createdJobId = body.jobId;
        setExpectedJobId(body.jobId);
      } else {
        setClientStarting(false);
      }
    } catch {
      failure = "操作失败，请稍后重试";
    }
    if (failure !== null) {
      // 发起失败后也重新读取：旧单可能已被取消（design D10）
      setClientStarting(false);
      const latest = await load();
      setStartError({ message: failure, jobId: latest?.job?.jobId ?? null });
      return;
    }
    const latest = await load();
    // 读到的已是别人更新的一单（不是这次请求返回的作业）时也结束「正在启动」，免得一直停在这里；
    // 读失败时保持「正在启动」并按 8 秒轮询
    if (createdJobId && latest?.job && latest.job.jobId !== createdJobId) {
      setClientStarting(false);
      setExpectedJobId(null);
    }
  };

  const cancel = async () => {
    if (!data?.job) return;
    setBusy(true);
    setActionError(null);
    setStartError(null);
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
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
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
        <div className="flex shrink-0 items-center gap-2">
          {view.showCancel ? (
            <button type="button" onClick={() => void cancel()} disabled={busy} className={CANCEL_BUTTON_CLASS}>
              {AGENT_CARD_TEXT.cancel}
            </button>
          ) : null}
          {startButton ? (
            <button
              type="button"
              onClick={() => void start(startButton.restart)}
              disabled={startButton.disabled}
              className={START_BUTTON_CLASS}
              data-testid="tender-analysis-start"
            >
              {startButton.label}
            </button>
          ) : null}
        </div>
      </div>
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
