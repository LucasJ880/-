"use client";

/**
 * 投标合规矩阵（矩阵可用性批次重构 → 例外优先视图；FIX-22 起是「招标要求」页签上唯一逐条列出要求的地方）：
 * - 读的是分析面板交给插槽的那一次分析（分析 id、状态与「重新加载」，design D2）；
 * - 分析未完成时顶部写「本次分析未完成，以下可能不全」与按状态的第二句，整张只读（design D3）；
 * - 等待审核时选五态任一项即确认、「这不是要求」即驳回；批准后只填五态（design D4、D6）；
 * - 默认全部组折叠成计数行（用户实测：RFQ 条款基本都是普通合规，不需逐条看）；顶部「例外区」列出真正要拍板的；
 * - 每行有「来源」、能展开看译文全文与原文（design D11）；
 * - 「未标…设为已有」「本组全部已有」「采纳全部历史建议」「把这 N 条一并确认」都先弹确认框（design D9）；合规记忆不再自动带入；
 * - 「批准分析」在顶部，只给有写权限的人（design D10）；
 * - 中文自动补翻进行中时每 15 秒重读，「翻译成中文」只在自动补翻用完后兜底（design D16）。
 * 五态语义不变：已有/可开发/需 Partner/需 RFI/No-Go。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ClipboardCheck, Languages, Loader2 } from "lucide-react";
import { apiFetch, apiJson } from "@/lib/api-fetch";
import {
  BID_FIT_GROUPS,
  bidFitGroupOf,
  type BidFitGroupKey,
} from "@/lib/tender-auto-analysis/bid-fit-groups";
import { approveHintZh, reviewCountsLineZh } from "@/lib/tender-auto-analysis/requirement-batch-confirm";
import {
  BID_FIT_LABELS,
  BID_FIT_MATRIX_ANCHOR,
  BID_FIT_VALUES,
  MATRIX_ERRORS,
  MATRIX_TEXT,
  MATRIX_VERSION,
  NOT_A_REQUIREMENT,
  ZH_POLL_INTERVAL_MS,
  ZH_POLL_START,
  ZH_STALLED_TEXT,
  batchConfirmZh,
  batchHaveLabel,
  firstBatch,
  isBidFitValue,
  markedPendingIds,
  matrixCounts,
  matrixIncompleteLines,
  nextZhPoll,
  rowStatusLabel,
  zhDisplay,
  type MatrixSlotProps,
  type ZhState,
} from "@/lib/tender-auto-analysis/requirement-matrix";
import type { RfqAutoDraftResult } from "@/lib/tender-rfq/auto-draft-pure";
import { SourceSnippetDialog } from "./source-snippet-dialog";

type Source = {
  id: string;
  documentId: string;
  documentTitle?: string | null;
  pageNumber: number | null;
  locationLabel?: string | null;
  sectionLabel: string | null;
  snippet: string;
  methodLabel?: string;
};
type Req = {
  id: string;
  code: string;
  category: string | null;
  textZh: string;
  textOriginal: string;
  mandatory: boolean;
  evidenceRequired: boolean;
  reviewStatus: string;
  source: Source | null;
};
type Mark = {
  fit: string;
  noteZh: string | null;
  provenance?: { via?: string; kind?: string; score?: number; sourceProjectName?: string | null; sourceRequirementCode?: string | null } | null;
};
type Suggestion = {
  requirementId: string;
  kind: "exact" | "fuzzy";
  score: number;
  fit: string;
  noteZh: string | null;
  sourceProjectName: string | null;
  sourceRequirementCode: string | null;
};
type MatrixResponse = {
  runId: string | null;
  run: { id: string; status: string; statusLabel: string; completed: boolean; isLatest: boolean; willAutoRetry: boolean } | null;
  total: number;
  requirements: Req[];
  matrix: Record<string, Mark>;
  suggestions?: Suggestion[];
  zh: Pick<ZhState, "state" | "englishCount" | "attempt" | "kind">;
};

export function BidFitMatrixCard({
  projectId,
  canManage,
  runId,
  status,
  reload,
}: {
  projectId: string;
  canManage: boolean;
} & MatrixSlotProps) {
  const [data, setData] = useState<MatrixResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<BidFitGroupKey, boolean>>(
    () =>
      // 例外优先：默认全部折叠（defaultCollapsed 仅用于「常规条款」标注）
      Object.fromEntries(
        BID_FIT_GROUPS.map((g) => [g.key, true]),
      ) as Record<BidFitGroupKey, boolean>,
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [source, setSource] = useState<Source | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [translateNote, setTranslateNote] = useState<string | null>(null);
  const [rfqAutoDraft, setRfqAutoDraft] = useState<RfqAutoDraftResult | null>(null);
  const [notLatest, setNotLatest] = useState(false);
  const [zhStalled, setZhStalled] = useState(false);
  const pollRef = useRef(ZH_POLL_START);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadedForRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiJson<MatrixResponse>(`/api/projects/${projectId}/bid-fit?runId=${encodeURIComponent(runId)}`);
      setData(res);
      if (pollTimer.current) clearTimeout(pollTimer.current);
      // 这一份已不是该项目最新的一条（面板停着、别人新建了分析）：让面板重新加载一次，不要人自己刷新
      if (res.run && !res.run.isLatest) {
        setNotLatest(true);
        if (reloadedForRef.current !== runId) {
          reloadedForRef.current = runId;
          reload();
        }
        return;
      }
      setNotLatest(false);
      // 补翻进行中：每 15 秒重读，同一次补翻最多 12 次
      const p = nextZhPoll(pollRef.current, res.zh);
      pollRef.current = p.next;
      setZhStalled(p.stalled);
      if (p.poll) pollTimer.current = setTimeout(() => void loadRef.current(), ZH_POLL_INTERVAL_MS);
    } catch {
      /* 读失败时保留上一次读到的内容 */
    }
  }, [projectId, runId, reload]);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  // 换了一次分析：重读计数从头算
  useEffect(() => {
    pollRef.current = ZH_POLL_START;
  }, [runId]);
  // 面板换了一条分析或状态变了（批准、继续跑完）就重读
  useEffect(() => {
    void load();
  }, [load, status]);
  useEffect(
    () => () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
    },
    [],
  );

  const reqs = useMemo(() => data?.requirements ?? [], [data]);
  const matrix = useMemo(() => data?.matrix ?? {}, [data]);
  const suggestions = data?.suggestions ?? [];
  const visible = useMemo(
    () => (showAll ? reqs : reqs.filter((r) => r.mandatory)),
    [reqs, showAll],
  );
  const groups = useMemo(() => {
    const by = new Map<BidFitGroupKey, Req[]>();
    for (const r of visible) {
      const k = bidFitGroupOf(r.category);
      by.set(k, [...(by.get(k) ?? []), r]);
    }
    // 组内：需证据的置顶（其余保持服务端 mandatory/code 序）
    for (const [k, list] of by) {
      by.set(
        k,
        [...list].sort(
          (a, b) => Number(b.evidenceRequired) - Number(a.evidenceRequired),
        ),
      );
    }
    return BID_FIT_GROUPS.map((g) => ({ ...g, items: by.get(g.key) ?? [] })).filter(
      (g) => g.items.length > 0,
    );
  }, [visible]);
  // 例外 = 要拍板的：需证据，或已被人工标为非「已有」（可开发/需 Partner/需 RFI/No-Go）；已驳回的不算
  const exceptions = useMemo(
    () =>
      visible.filter((r) => {
        const m = matrix[r.id];
        return r.reviewStatus !== "REJECTED" && (r.evidenceRequired || (m != null && m.fit !== "HAVE"));
      }),
    [visible, matrix],
  );
  const allCollapsed = BID_FIT_GROUPS.every((g) => collapsed[g.key]);

  if (!data || !data.run) return null;
  const run = data.run;
  const writable = run.completed && run.isLatest && !notLatest;
  const canApprove = canManage && writable && run.status === "REVIEW_REQUIRED";
  const counts = matrixCounts(reqs, matrix);
  const markedPending = markedPendingIds(reqs, matrix);
  const incompleteLines = matrixIncompleteLines({ status: run.status, willAutoRetry: run.willAutoRetry, requirementCount: reqs.length });
  const eligible = (list: Req[]) => list.filter((r) => r.reviewStatus !== "REJECTED" && !isBidFitValue(matrix[r.id]?.fit));
  const unmarkedVisible = eligible(visible);
  const zhView = zhDisplay(data.zh, canManage && writable);
  const exactPending = suggestions.filter((s) => s.kind === "exact").length;
  const fuzzyPending = suggestions.filter((s) => s.kind === "fuzzy").length;

  const confirmThen = (message: string, action: () => Promise<void>) => {
    if (window.confirm(message)) void action();
  };

  /** 所有写入都经这里：带这次分析的 id 与页面版本号；409「已有更新」时让面板重新加载 */
  const postMark = async (body: Record<string, unknown>, busyKey: string) => {
    setBusy(busyKey);
    setNote(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/bid-fit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, runId, matrixVersion: MATRIX_VERSION }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string; applied?: number };
      if (!res.ok) {
        setNote(json.error ?? "标注失败，请稍后重试");
        if (json.code === MATRIX_ERRORS.staleRun.code) reload();
        return;
      }
      if (body.action === "apply-memory") setNote(`已带入历史建议 ${json.applied ?? 0} 条（标注可改）`);
      await load();
    } catch {
      setNote("标注失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const approve = async () => {
    setBusy("__approve__");
    setNote(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/tender-analysis/runs/${runId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmAllRequirements: false }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; rfqAutoDraft?: RfqAutoDraftResult };
      if (!res.ok) {
        setNote(json.error ?? "批准失败，请稍后重试");
        return;
      }
      // RFQ-AUTO-2：批准成功后接口可能带回「是否已自动起草第 1 轮询价」；不必提示的（quiet）不显示
      const auto = json.rfqAutoDraft;
      setRfqAutoDraft(auto && !auto.quiet ? auto : null);
      reload();
    } catch {
      setNote("批准失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const translate = async () => {
    setBusy("__translate__");
    setTranslateNote(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/bid-fit/translate`, {
        method: "POST",
      });
      const json = (await res.json().catch(() => ({}))) as {
        translated?: number;
        failed?: number;
        error?: string;
        byKind?: { requirements: number; facts: number; criticalFacts: number };
      };
      if (res.ok) {
        const by = json.byKind;
        setTranslateNote(
          `已翻译 ${json.translated ?? 0} 条${by ? `（要求 ${by.requirements} / 事实 ${by.facts} / 关键事实 ${by.criticalFacts}）` : ""}${(json.failed ?? 0) > 0 ? `，${json.failed} 条保留原文` : ""}`,
        );
      } else {
        setTranslateNote(json.error ?? "翻译失败，请稍后重试");
      }
      await load();
    } catch {
      setTranslateNote("翻译失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const suggestionFor = (id: string) => suggestions.find((s) => s.requirementId === id) ?? null;

  const fitControl = (r: Req) => {
    const m = matrix[r.id];
    const label = rowStatusLabel({ reviewStatus: r.reviewStatus, fit: m?.fit, runStatus: run.status });
    const editable = canManage && writable && !(run.status === "APPROVED" && r.reviewStatus === "REJECTED");
    if (!editable) return <span className="shrink-0 self-start text-[11px] text-muted">{label}</span>;
    if (busy === r.id) return <Loader2 size={14} className="mt-1 shrink-0 animate-spin text-muted" />;
    const value = r.reviewStatus === "REJECTED" ? NOT_A_REQUIREMENT : isBidFitValue(m?.fit) ? m!.fit : "";
    return (
      <select
        value={value}
        disabled={busy != null}
        onChange={(e) => e.target.value && void postMark({ requirementId: r.id, fit: e.target.value }, r.id)}
        className={`shrink-0 self-start rounded border px-1.5 py-1 text-[11px] ${
          m?.fit === "NO_GO" || value === NOT_A_REQUIREMENT
            ? "border-danger text-danger"
            : m
              ? "border-border text-foreground"
              : "border-dashed border-border text-muted"
        }`}
      >
        <option value="" disabled>
          {r.reviewStatus === "CONFIRMED" ? "已确认（未标）" : "未标"}
        </option>
        {BID_FIT_VALUES.map((v) => (
          <option key={v} value={v}>{BID_FIT_LABELS[v]}</option>
        ))}
        {run.status === "REVIEW_REQUIRED" ? <option value={NOT_A_REQUIREMENT}>这不是要求</option> : null}
      </select>
    );
  };

  const row = (r: Req) => {
    const m = matrix[r.id];
    const label = rowStatusLabel({ reviewStatus: r.reviewStatus, fit: m?.fit, runStatus: run.status });
    const isOpen = !!expanded[r.id];
    const sg = !isBidFitValue(m?.fit) && r.reviewStatus !== "REJECTED" ? suggestionFor(r.id) : null;
    // 可编辑时选择框只显示五态那一项，旁边写清「待确认」「批准前没确认，不进询价单」（只读时整句就在右侧）
    const chip = canManage && writable && label.includes(" · ") ? label.slice(label.indexOf(" · ") + 3) : null;
    return (
      <div
        key={r.id}
        className="flex flex-col gap-2 rounded-lg border border-border/60 px-3 py-2 text-xs sm:flex-row sm:items-start sm:justify-between sm:gap-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-mono text-[10px] text-muted">{r.code}</span>
            {r.mandatory ? (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-1.5 text-[9px] text-amber-700">强制</span>
            ) : null}
            {r.evidenceRequired ? (
              <span className="rounded-full border border-sky-300 bg-sky-50 px-1.5 text-[9px] text-sky-700">需证据</span>
            ) : null}
            {m?.provenance?.via === "memory" ? (
              <span className="rounded-full border border-violet-300 bg-violet-50 px-1.5 text-[9px] text-violet-700" title={`来源：${m.provenance?.sourceProjectName ?? "历史项目"} ${m.provenance?.sourceRequirementCode ?? ""}`}>
                历史确认{m.provenance?.kind === "fuzzy" ? `（相似 ${m.provenance?.score ?? ""}）` : ""}
              </span>
            ) : null}
            {chip ? <span className="rounded-full border border-border px-1.5 text-[9px] text-muted" data-testid="bid-fit-row-status">{chip}</span> : null}
          </div>
          <p className="mt-0.5 break-words leading-5 text-foreground/85 [overflow-wrap:anywhere]">
            {isOpen ? r.textZh : r.textZh.slice(0, 200)}
            {!isOpen && r.textZh.length > 200 ? "…" : ""}
          </p>
          {isOpen ? (
            <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-5 text-muted [overflow-wrap:anywhere]" data-testid="bid-fit-row-original">
              {r.textOriginal}
            </p>
          ) : null}
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px]">
            <button
              type="button"
              className="text-accent underline"
              onClick={() => setExpanded((e) => ({ ...e, [r.id]: !e[r.id] }))}
            >
              {isOpen ? "收起" : "展开原文"}
            </button>
            {r.source ? (
              <button type="button" className="break-all text-left text-accent underline" onClick={() => setSource(r.source)}>
                来源{r.source.locationLabel ? `（${r.source.locationLabel}）` : ""}
              </button>
            ) : (
              <span className="text-muted">{MATRIX_TEXT.sourceMissing}</span>
            )}
          </div>
          {sg ? (
            <p className="mt-0.5 text-[10px] text-violet-700">
              建议：{isBidFitValue(sg.fit) ? BID_FIT_LABELS[sg.fit] : sg.fit}
              （来自 {sg.sourceProjectName ?? "历史项目"}，相似 {sg.score}）
            </p>
          ) : null}
        </div>
        {fitControl(r)}
      </div>
    );
  };

  return (
    <div id={BID_FIT_MATRIX_ANCHOR} className="scroll-mt-20 rounded-xl border border-border bg-card-bg p-4 sm:p-5" data-testid="bid-fit-matrix">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ClipboardCheck size={16} className="text-accent/60" />
          投标合规矩阵
          <span className="text-[10px] font-normal text-muted">
            人工判定为准 · 未标 {unmarkedVisible.length} 条
          </span>
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted">
          {BID_FIT_VALUES.map((v) => (
            <span key={v} className={v === "NO_GO" && counts.fit[v] > 0 ? "text-danger" : ""}>
              {BID_FIT_LABELS[v]} {counts.fit[v]}
            </span>
          ))}
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="text-accent underline"
          >
            {showAll ? "只看强制" : `全部 ${reqs.length} 条`}
          </button>
          <button
            type="button"
            data-testid="bid-fit-toggle-groups"
            onClick={() =>
              setCollapsed(
                Object.fromEntries(
                  BID_FIT_GROUPS.map((g) => [g.key, !allCollapsed]),
                ) as Record<BidFitGroupKey, boolean>,
              )
            }
            className="text-accent underline"
          >
            {allCollapsed ? "展开全部组" : "收起全部组"}
          </button>
        </div>
      </div>

      {incompleteLines.length > 0 ? (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="bid-fit-incomplete" role="status">
          {incompleteLines.map((line, i) => (
            <p key={line} className={i === 0 ? "font-medium" : "mt-0.5"}>{line}</p>
          ))}
        </div>
      ) : null}
      {notLatest ? (
        <p className="mt-2 text-xs text-muted" role="status">{MATRIX_TEXT.notLatest}</p>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" data-testid="bid-fit-review-bar">
        <span data-testid="bid-fit-review-counts">{reviewCountsLineZh(counts.review)}</span>
        {canApprove ? (
          <button
            type="button"
            disabled={busy != null}
            onClick={() => void approve()}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:bg-accent-hover disabled:opacity-50"
            data-testid="bid-fit-approve"
          >
            {busy === "__approve__" ? "正在批准…" : "批准分析"}
          </button>
        ) : null}
        {/* RFQ-AUTO-4：还有待确认的要求时，在批准按钮旁说清后果（不拦、不多一次点击） */}
        {canApprove && approveHintZh(counts.review.pending) ? (
          <p className="basis-full text-amber-800" data-testid="requirement-approve-hint">
            {approveHintZh(counts.review.pending)}
          </p>
        ) : null}
      </div>

      {rfqAutoDraft ? (
        <div
          className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${
            rfqAutoDraft.drafted ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-border bg-card-bg"
          }`}
          role="status"
          data-testid="rfq-auto-draft-result"
        >
          <span>{rfqAutoDraft.messageZh}</span>
          <span className="flex items-center gap-3">
            {rfqAutoDraft.drafted ? (
              <a href={rfqAutoDraft.href} className="text-xs font-medium underline" data-testid="rfq-auto-draft-link">
                去批准
              </a>
            ) : rfqAutoDraft.action ? (
              <a href={rfqAutoDraft.action.href} className="text-xs font-medium underline" data-testid="rfq-auto-draft-link">
                {rfqAutoDraft.action.label}
              </a>
            ) : null}
            <button type="button" className="text-xs text-muted" onClick={() => setRfqAutoDraft(null)}>
              知道了
            </button>
          </span>
        </div>
      ) : null}

      {canManage && writable && run.status === "REVIEW_REQUIRED" && markedPending.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200/70 bg-amber-50/40 px-3 py-2 text-[11px]" data-testid="bid-fit-marked-pending">
          <span>{MATRIX_TEXT.markedPendingLine(markedPending.length)}</span>
          <button
            type="button"
            disabled={busy != null}
            onClick={() =>
              confirmThen(batchConfirmZh({ kind: "confirm_marked", count: markedPending.length, runStatus: run.status }), () =>
                postMark({ action: "confirm-marked" }, "__confirm_marked__"),
              )
            }
            className="rounded border border-amber-300 px-1.5 py-0.5 text-[10px] text-amber-900 hover:bg-amber-100"
            data-testid="bid-fit-confirm-marked"
          >
            {busy === "__confirm_marked__" ? "确认中…" : MATRIX_TEXT.confirmMarkedButton(markedPending.length)}
          </button>
        </div>
      ) : null}

      {suggestions.length > 0 ? (
        <div className="mt-2 rounded-lg border border-violet-200/70 bg-violet-50/40 px-3 py-2 text-[11px]" data-testid="bid-fit-memory">
          合规记忆：{suggestions.length} 条与本组织别的项目里确认过的条款相同或相似（逐字一致 {exactPending}、相似 {fuzzyPending}），带入后显示「历史确认」
          {canManage && writable ? (
            <button
              type="button"
              data-testid="bid-fit-apply-memory"
              disabled={busy != null}
              onClick={() =>
                confirmThen(batchConfirmZh({ kind: "memory", count: suggestions.length, runStatus: run.status }), () =>
                  postMark({ action: "apply-memory", mode: "all" }, "__memory__"),
                )
              }
              className="ml-2 rounded border border-violet-300 px-1.5 py-0.5 text-[10px] text-violet-800 hover:bg-violet-100"
            >
              {busy === "__memory__" ? "带入中…" : `采纳全部历史建议（${suggestions.length}）`}
            </button>
          ) : null}
        </div>
      ) : null}

      {(canManage && writable && unmarkedVisible.length > 0) || zhView.text || zhView.showButton || zhStalled || translateNote ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {canManage && writable && unmarkedVisible.length > 0 ? (
            <button
              type="button"
              data-testid="bid-fit-mark-all-have"
              disabled={busy != null}
              onClick={() =>
                confirmThen(batchConfirmZh({ kind: "all", count: firstBatch(unmarkedVisible).length, runStatus: run.status }), () =>
                  postMark({ requirementIds: firstBatch(unmarkedVisible).map((r) => r.id), fit: "HAVE" }, "__all__"),
                )
              }
              className="rounded border border-border px-2 py-1 text-[11px] text-foreground/80 hover:bg-accent/5"
            >
              {busy === "__all__" ? "标注中…" : batchHaveLabel(unmarkedVisible.length)}
            </button>
          ) : null}
          {zhView.showButton ? (
            <button
              type="button"
              data-testid="bid-fit-translate"
              disabled={busy != null}
              onClick={() => void translate()}
              className="flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-foreground/80 hover:bg-accent/5"
            >
              {busy === "__translate__" ? <Loader2 size={12} className="animate-spin" /> : <Languages size={12} />}
              翻译成中文（{data.zh.englishCount} 条要求还是英文）
            </button>
          ) : null}
          {zhStalled ? (
            <span className="text-[11px] text-muted" data-testid="bid-fit-zh-stalled">{ZH_STALLED_TEXT}</span>
          ) : zhView.text ? (
            <span className="flex items-center gap-1 text-[11px] text-muted" data-testid="bid-fit-zh-state">
              {data.zh.state === "auto" ? <Loader2 size={12} className="animate-spin" /> : null}
              {zhView.text}
            </span>
          ) : null}
          {translateNote ? <span className="text-[10px] text-muted">{translateNote}</span> : null}
        </div>
      ) : null}

      {note ? (
        <p className="mt-2 text-[11px] text-amber-800" role="status" data-testid="bid-fit-note">{note}</p>
      ) : null}

      <div
        data-testid="bid-fit-exceptions"
        className="mt-3 rounded-lg border border-amber-200/70 bg-amber-50/40 px-3 py-2"
      >
        <p className="text-xs font-medium text-foreground/90">
          需要拍板的例外 {exceptions.length} 条
          <span className="ml-2 font-normal text-[10px] text-muted">
            需证据 · 或已标为可开发/需 Partner/需 RFI/No-Go
          </span>
        </p>
        {exceptions.length === 0 ? (
          <p className="mt-1 text-[11px] text-muted">
            暂无例外——其余均为常规合规条款，可用「全部设为已有」一键处理，或展开某组逐条核对。
          </p>
        ) : (
          <div className="mt-2 space-y-1.5">{exceptions.map(row)}</div>
        )}
      </div>

      <div className="mt-3 max-h-[32rem] space-y-2 overflow-auto pr-1">
        {groups.map((g) => {
          const isCollapsed = collapsed[g.key];
          const unmarkedInGroup = eligible(g.items);
          return (
            <div key={g.key} className="rounded-lg border border-border/60">
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((c) => ({ ...c, [g.key]: !c[g.key] }))
                  }
                  className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground/90"
                >
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  {g.labelZh}
                  <span className="font-normal text-[10px] text-muted">
                    {g.items.length} 条{unmarkedInGroup.length > 0 ? ` · 未标 ${unmarkedInGroup.length}` : " · 已全标"}
                    {g.defaultCollapsed ? " · 常规条款" : ""}
                  </span>
                </button>
                {canManage && writable && unmarkedInGroup.length > 0 ? (
                  <button
                    type="button"
                    disabled={busy != null}
                    onClick={() =>
                      confirmThen(batchConfirmZh({ kind: "group", count: firstBatch(unmarkedInGroup).length, runStatus: run.status }), () =>
                        postMark({ requirementIds: firstBatch(unmarkedInGroup).map((r) => r.id), fit: "HAVE" }, `__group_${g.key}__`),
                      )
                    }
                    className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted hover:bg-accent/5"
                  >
                    {busy === `__group_${g.key}__` ? "…" : "本组全部已有"}
                  </button>
                ) : null}
              </div>
              {!isCollapsed ? (
                <div className="space-y-1.5 border-t border-border/40 px-2 py-2">
                  {g.items.map(row)}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <SourceSnippetDialog open={!!source} source={source} onClose={() => setSource(null)} />
    </div>
  );
}
