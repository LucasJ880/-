"use client";

/**
 * TREE-5 情报页签「调研树」卡片：每支一行（点开看理由、未查到原因、被挡的站与这一支的记录）、顶上的一句话与建议区间、
 * 证据表、用量；能改项目的人有「开始调研」「重新查」「停止」「这条不对」「恢复」。
 * 卡片只显示读取接口给的东西，不算任何数（一句话、区间、短状态都由服务端纯函数算，见 trunk-view.ts）。
 * 开关关着时读取接口 404 → 什么都不渲染（情报页签与没有本功能时一样）；第一次读到之前也不渲染（不闪一下）。
 * 在查时每 15 秒重读一次，最多 40 次（10 分钟）。外来文字一律按纯文本渲染；出处只有 http / https 才是链接。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { ResearchClausesPanel, startedAtZh } from "@/components/tender-analysis/research-clauses-card";
import type { ResearchRecordView, ResearchTreeView } from "@/lib/tender-research-tree/view";
import type { BranchRowView } from "@/lib/tender-research-tree/trunk-view";
import type { AwardComparability, ScopeBasisTag } from "@/lib/tender-research-tree/types";

export const RESEARCH_TREE_TEXT = {
  title: "调研树",
  subtitle: "公开网页与联邦合同公开数据里的往期同标、同类授标与标书条款；数字都由系统从原文算出，未核实的不进区间",
  readError: "调研结果暂时读不出来，请稍后再试",
  none: "还没有调研",
  start: "开始调研",
  rerun: "重新查",
  stop: "停止",
  exclude: "这条不对",
  restore: "恢复",
  running: "正在查…",
  waitedOut: "还在查，稍后刷新看看",
  startedAt: "发起于",
  lastRun: "上次查询：",
  inherited: "沿用上一次",
  rerunTree: "这是重新查的一棵，没重查的支沿用上一次的结果",
  noRecordsInBranch: "这一支没有交回授标记录",
  evidenceTitle: "证据表",
  noEvidence: "还没有授标记录",
  pendingReverse: "待反查的名字（第三批再反查）：",
  unchased: "还没追的线索：",
  confirmStop: "停止这次调研？已经查到的会保留，一键分析不受影响。",
  promptExclude: "这条记录哪里不对？（可以不填，点确定就剔除；剔除后不进区间，随时可以恢复）",
  confirmRestore: "恢复这条记录？恢复后按原来的核对结果算。",
  actionFailed: "操作没有成功，请稍后重试",
  readOnlyNote: "只有能改项目的人可以开始、重新查、停止或剔除",
  columns: ["来源", "采购方", "中标方", "年份", "数量", "合同额", "换算单价", "口径", "可比度", "核对", "出处"],
} as const;

/** 在查时重读的间隔与次数（15 秒一次，最多 40 次 ≈ 10 分钟） */
export const TREE_POLL_MS = 15_000;
export const TREE_POLL_MAX = 40;

const CURRENCY_ZH: Record<"CAD" | "USD", string> = { CAD: "加元", USD: "美元" };
/** 与 awards.ts 的 SCOPE_BASIS_ZH 一致（卡片不引服务端模块；测试比对两份） */
export const BASIS_ZH: Readonly<Record<ScopeBasisTag, string>> = { installation: "含安装", freight: "含运费", multi_year: "多年期", multi_item: "多品项" };
const COMPARABILITY_ZH: ReadonlyArray<[keyof Omit<AwardComparability, "score">, string]> = [
  ["sameBuyer", "同采购方"],
  ["sameSpec", "同规格"],
  ["quantityInRange", "数量相近"],
  ["recent", "近三年"],
];
const TRI_ZH: Record<string, string> = { yes: "是", no: "否", unknown: "不明" };

export type TreeCardState = { kind: "loading" } | { kind: "hidden" } | { kind: "error" } | { kind: "ok"; view: ResearchTreeView };

/** 接口的回应 → 卡片状态（404 = 开关关或项目没有组织 → 不渲染） */
export function treeCardStateOf(status: number, view: ResearchTreeView | null): TreeCardState {
  if (status === 404) return { kind: "hidden" };
  if (status < 200 || status >= 300 || !view) return { kind: "error" };
  return { kind: "ok", view };
}

/** 重读时出错：保留上一次读到的，另写一句读不出来 */
export function keepTreeOnError(prev: TreeCardState, next: TreeCardState): { state: TreeCardState; staleError: boolean } {
  if (next.kind === "error" && prev.kind === "ok") return { state: prev, staleError: true };
  return { state: next, staleError: false };
}

/** 还要不要再读一次：读到了、树还在查、没读满 40 次 */
export function shouldPollTree(state: TreeCardState, reads: number): boolean {
  return state.kind === "ok" && state.view.job?.open === true && reads < TREE_POLL_MAX;
}

/** 等满 10 分钟还在查 */
export function waitedOut(state: TreeCardState, reads: number): boolean {
  return state.kind === "ok" && state.view.job?.open === true && reads >= TREE_POLL_MAX;
}

/** 出处的链接：只给 http / https（别的协议一律当文字） */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** 可比度：「3 / 4」与悬停的四项 */
export function comparabilityZh(c: AwardComparability | null): { short: string; detail: string } {
  if (!c) return { short: "—", detail: "" };
  const score = typeof c.score === "number" ? c.score : COMPARABILITY_ZH.filter(([k]) => c[k] === "yes").length;
  return { short: `${score} / 4`, detail: COMPARABILITY_ZH.map(([k, zh]) => `${zh}：${TRI_ZH[c[k]] ?? "不明"}`).join("；") };
}

/** 证据表的顺序：已核实在前，其余按离能用的远近（口径不明、单一来源 … 未核对、被拒、人工剔除在最后） */
const DISPLAY_ORDER: readonly string[] = ["verified", "basis_unclear", "single_source", "name_pending", "contradicted", "unverifiable", "not_checked", "rejected", "excluded"];
export function sortedRecords(records: ReadonlyArray<ResearchRecordView>): ResearchRecordView[] {
  const rank = (r: ResearchRecordView) => {
    const i = DISPLAY_ORDER.indexOf(r.excluded ? "excluded" : r.status);
    return i < 0 ? DISPLAY_ORDER.length : i;
  };
  return records
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map((x) => x.r);
}

function money(v: string | null, currency: "CAD" | "USD" | null): string {
  if (!v) return "—";
  return `${v} ${currency ? CURRENCY_ZH[currency] : "（币种不明）"}`;
}

/** 卡底的用量句 */
export function usageLineZh(u: { searches: number; reads: number; modelCalls: number } | null | undefined): string | null {
  if (!u) return null;
  return `这次调研用了 ${u.searches} 次搜索、${u.reads} 次读页（含核对重读）、${u.modelCalls} 次 AI 请求`;
}

export type TreeActions = {
  onStart?: () => void;
  onRerun?: (branchKey: string) => void;
  onStop?: () => void;
  onExclude?: (recordId: string) => void;
  onRestore?: (recordId: string) => void;
};

const BTN =
  "rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50";

function RecordLine({ r }: { r: ResearchRecordView }) {
  const href = safeHref(r.url);
  return (
    <li className="text-[11px] text-muted">
      <span className="text-foreground">{r.winner ?? "中标方未写明"}</span>
      {r.amount ? ` · ${money(r.amount, r.currency)}` : ""}
      {r.unitPrice ? ` · 单价 ${money(r.unitPrice, r.currency)}` : ""}
      {` · ${r.excluded ? "人工剔除" : r.statusZh}`}
      {href ? (
        <>
          {" · "}
          <a href={href} target="_blank" rel="noopener noreferrer" className="underline">
            出处
          </a>
        </>
      ) : null}
    </li>
  );
}

function BranchRow({
  row,
  records,
  view,
  canManage,
  busy,
  actions,
}: {
  row: BranchRowView;
  records: ResearchRecordView[];
  view: ResearchTreeView;
  canManage: boolean;
  busy: boolean;
  actions: TreeActions;
}) {
  const isClauses = row.key === "research_clauses";
  const showRerun = canManage && row.rerunnable;
  return (
    <li className="rounded-md border border-border/60 bg-background/60" data-testid={`research-branch-${row.key}`}>
      <details>
        <summary className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-xs">
          <span className="text-foreground">{row.labelZh}</span>
          <span className="flex items-center gap-1.5">
            {row.inherited ? <span className="text-[10px] text-muted">{RESEARCH_TREE_TEXT.inherited}</span> : null}
            <span className={row.status === "pending" ? "text-accent" : "text-muted"}>{row.statusZh}</span>
          </span>
        </summary>
        <div className="space-y-1 border-t border-border/50 px-2 py-1.5">
          {row.reasonZh ? <p className="text-[11px] text-muted">{row.reasonZh}</p> : null}
          {row.messagesZh.map((m, i) => (
            <p key={`m${i}`} className="text-[11px] text-muted">
              {m}
            </p>
          ))}
          {row.blockedZh.map((b, i) => (
            <p key={`b${i}`} className="text-[11px] text-amber-700">
              {b}
            </p>
          ))}
          {isClauses && view.clauses ? (
            <ResearchClausesPanel clauses={view.clauses} />
          ) : row.key === "research_verify" ? null : records.length > 0 ? (
            <ul className="space-y-0.5">
              {records.map((r) => (
                <RecordLine key={r.recordId} r={r} />
              ))}
            </ul>
          ) : row.status !== "pending" ? (
            <p className="text-[11px] text-muted">{RESEARCH_TREE_TEXT.noRecordsInBranch}</p>
          ) : null}
          {showRerun ? (
            <button type="button" className={BTN} disabled={busy || view.job?.open === true} onClick={() => actions.onRerun?.(row.key)}>
              {RESEARCH_TREE_TEXT.rerun}
            </button>
          ) : null}
        </div>
      </details>
    </li>
  );
}

function EvidenceTable({ records, canManage, busy, actions }: { records: ResearchRecordView[]; canManage: boolean; busy: boolean; actions: TreeActions }) {
  if (records.length === 0) return <p className="text-xs text-muted">{RESEARCH_TREE_TEXT.noEvidence}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-left text-[11px]">
        <thead className="text-muted">
          <tr>
            {RESEARCH_TREE_TEXT.columns.map((c) => (
              <th key={c} className="whitespace-nowrap px-1.5 py-1 font-normal">
                {c}
              </th>
            ))}
            {canManage ? <th className="px-1.5 py-1" /> : null}
          </tr>
        </thead>
        <tbody>
          {sortedRecords(records).map((r) => {
            const href = safeHref(r.url);
            const comp = comparabilityZh(r.comparability);
            const basis = r.basis.length ? r.basis.map((b) => BASIS_ZH[b] ?? "不明").join("、") : "不明";
            return (
              <tr key={r.recordId} className="border-t border-border/50 align-top" data-testid="research-evidence-row">
                <td className="whitespace-nowrap px-1.5 py-1">{r.branchLabelZh}</td>
                <td className="px-1.5 py-1">{r.buyer ?? "—"}</td>
                <td className="px-1.5 py-1">{r.winner ?? "—"}</td>
                <td className="px-1.5 py-1">{r.year ?? "—"}</td>
                <td className="px-1.5 py-1">{r.quantity ?? "—"}</td>
                <td className="whitespace-nowrap px-1.5 py-1">{money(r.amount, r.currency)}</td>
                <td className="whitespace-nowrap px-1.5 py-1">{money(r.unitPrice, r.currency)}</td>
                <td className="px-1.5 py-1">{basis}</td>
                <td className="px-1.5 py-1" title={comp.detail}>
                  {comp.short}
                </td>
                <td className="px-1.5 py-1">
                  <span className={r.status === "verified" && !r.excluded ? "text-emerald-700" : "text-muted"}>{r.excluded ? "人工剔除" : r.statusZh}</span>
                  {r.reasonsZh.length > 0 ? <span className="block text-muted">{r.reasonsZh.join("；")}</span> : null}
                  {r.exclusion ? (
                    <span className="block text-muted">
                      {[r.exclusion.byZh ? `${r.exclusion.byZh}剔除` : "已剔除", startedAtZh(r.exclusion.at), r.exclusion.reasonZh ? `原因：${r.exclusion.reasonZh}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : null}
                </td>
                <td className="px-1.5 py-1">
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="underline">
                      {r.source === "open_data" ? "联邦合同公开数据" : "网页"}
                    </a>
                  ) : r.referenceNumber ? (
                    `合同编号 ${r.referenceNumber}`
                  ) : (
                    "—"
                  )}
                </td>
                {canManage ? (
                  <td className="px-1.5 py-1">
                    {r.excluded ? (
                      <button type="button" className={BTN} disabled={busy} onClick={() => actions.onRestore?.(r.recordId)}>
                        {RESEARCH_TREE_TEXT.restore}
                      </button>
                    ) : (
                      <button type="button" className={BTN} disabled={busy} onClick={() => actions.onExclude?.(r.recordId)}>
                        {RESEARCH_TREE_TEXT.exclude}
                      </button>
                    )}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 展示部分（不取数，测试直接渲染） */
export function ResearchTreePanel({
  view,
  canManage,
  busy = false,
  waited = false,
  notice = null,
  actions = {},
}: {
  view: ResearchTreeView;
  canManage: boolean;
  busy?: boolean;
  waited?: boolean;
  /** 读不出来 / 操作出错的那一句 */
  notice?: string | null;
  actions?: TreeActions;
}) {
  const job = view.job;
  const noticeLine = notice ? <p className="text-xs text-amber-700">{notice}</p> : null;
  if (!job) {
    return (
      <div className="mt-2 space-y-2">
        <p className="text-xs text-muted">{RESEARCH_TREE_TEXT.none}</p>
        {noticeLine}
        {canManage ? (
          <button type="button" className={BTN} disabled={busy} onClick={() => actions.onStart?.()}>
            {RESEARCH_TREE_TEXT.start}
          </button>
        ) : null}
      </div>
    );
  }
  const records = view.verify?.records ?? [];
  const byId = new Map(records.map((r) => [r.recordId, r]));
  const started = startedAtZh(job.createdAt);
  const finished = startedAtZh(job.finishedAt);
  const s = view.summary;
  const usage = usageLineZh(s?.usage);
  return (
    <div className="mt-2 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
        {job.open ? <span className="text-accent">{RESEARCH_TREE_TEXT.running}</span> : null}
        {job.open && started ? <span>{`${RESEARCH_TREE_TEXT.startedAt} ${started}`}</span> : null}
        {!job.open && finished ? <span>{`${RESEARCH_TREE_TEXT.lastRun}${finished}`}</span> : null}
        {job.rerun ? <span>{RESEARCH_TREE_TEXT.rerunTree}</span> : null}
        {canManage && job.open ? (
          <button type="button" className={BTN} disabled={busy} onClick={() => actions.onStop?.()}>
            {RESEARCH_TREE_TEXT.stop}
          </button>
        ) : null}
        {canManage && !job.open ? (
          <button type="button" className={BTN} disabled={busy} onClick={() => actions.onStart?.()}>
            {RESEARCH_TREE_TEXT.start}
          </button>
        ) : null}
      </div>
      {waited ? <p className="text-xs text-muted">{RESEARCH_TREE_TEXT.waitedOut}</p> : null}
      {noticeLine}
      <div className="grid gap-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <ul className="space-y-1">
          {view.branches.map((row) => (
            <BranchRow
              key={row.key}
              row={row}
              records={row.recordIds.map((id) => byId.get(id)).filter((r): r is ResearchRecordView => Boolean(r))}
              view={view}
              canManage={canManage}
              busy={busy}
              actions={actions}
            />
          ))}
        </ul>
        <div className="space-y-2">
          {s ? <p className="text-sm font-medium text-foreground" data-testid="research-headline">{s.headlineZh}</p> : null}
          {s && s.rangesZh.length > 1 ? (
            <ul className="space-y-0.5">
              {s.rangesZh.map((r, i) => (
                <li key={i} className="text-[11px] text-muted">
                  {r}
                </li>
              ))}
            </ul>
          ) : null}
          {s && s.pendingReverse.length > 0 ? (
            <p className="text-[11px] text-muted">
              {RESEARCH_TREE_TEXT.pendingReverse}
              {s.pendingReverse.join("、")}
            </p>
          ) : null}
          {s && s.unchasedLeads.length > 0 ? (
            <p className="text-[11px] text-muted">
              {RESEARCH_TREE_TEXT.unchased}
              {[...new Set(s.unchasedLeads.map((l) => l.labelZh))].join("、")}
            </p>
          ) : null}
          <h4 className="pt-1 text-xs font-medium text-foreground">{RESEARCH_TREE_TEXT.evidenceTitle}</h4>
          <EvidenceTable records={records} canManage={canManage} busy={busy} actions={actions} />
        </div>
      </div>
      {usage ? <p className="text-[11px] text-muted">{usage}</p> : null}
      {!canManage ? <p className="text-[11px] text-muted">{RESEARCH_TREE_TEXT.readOnlyNote}</p> : null}
    </div>
  );
}

function newRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function ResearchTreeCard({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const [read, setRead] = useState<{ card: TreeCardState; staleError: boolean }>({ card: { kind: "loading" }, staleError: false });
  const state = read.card;
  const staleError = read.staleError;
  const [reads, setReads] = useState(0);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // 同一次意图（开始 / 重新查某一支）内请求号不变：双击只算一次；Job 到终态后换新的
  const requestIds = useRef<Map<string, string>>(new Map());
  const lastJob = useRef<{ id: string; open: boolean } | null>(null);

  const url = `/api/projects/${encodeURIComponent(projectId)}/research-tree`;

  useEffect(() => {
    let cancelled = false;
    const apply = (next: TreeCardState) =>
      setRead((prev) => {
        const r = keepTreeOnError(prev.card, next);
        return { card: r.state, staleError: r.staleError };
      });
    apiFetch(url)
      .then(async (res) => {
        if (cancelled) return;
        const view = res.ok ? ((await res.json()) as ResearchTreeView) : null;
        if (!cancelled) apply(treeCardStateOf(res.status, view));
      })
      .catch(() => {
        if (!cancelled) apply({ kind: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [url, reads, reload]);

  // 树还在查：隔一会儿再读一次（最多 10 分钟）
  useEffect(() => {
    if (!shouldPollTree(state, reads)) return;
    const t = setTimeout(() => setReads((n) => n + 1), TREE_POLL_MS);
    return () => clearTimeout(t);
  }, [state, reads]);

  // 树到终态：请求号换新的（下一次开始 / 重新查是新的意图）
  useEffect(() => {
    if (state.kind !== "ok") return;
    const j = state.view.job;
    const prev = lastJob.current;
    if (j && !j.open && (!prev || prev.id !== j.id || prev.open)) requestIds.current.clear();
    lastJob.current = j ? { id: j.id, open: j.open } : null;
  }, [state]);

  const post = useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      setActionError(null);
      try {
        const res = await apiFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!res.ok) {
          const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
          setActionError(typeof j?.error === "string" && j.error ? j.error : RESEARCH_TREE_TEXT.actionFailed);
        }
      } catch {
        setActionError(RESEARCH_TREE_TEXT.actionFailed);
      } finally {
        setBusy(false);
        setReads(0);
        setReload((n) => n + 1);
      }
    },
    [url],
  );

  const intentId = (key: string) => {
    let id = requestIds.current.get(key);
    if (!id) {
      id = newRequestId();
      requestIds.current.set(key, id);
    }
    return id;
  };

  const view = state.kind === "ok" ? state.view : null;
  const jobId = view?.job?.id ?? null;
  const actions: TreeActions = {
    onStart: () => void post({ action: "start", requestId: intentId("start") }),
    onRerun: (branchKey) => jobId && void post({ action: "rerun_branch", jobId, branchKey, requestId: intentId(`rerun:${jobId}:${branchKey}`) }),
    onStop: () => {
      if (!jobId || !window.confirm(RESEARCH_TREE_TEXT.confirmStop)) return;
      void post({ action: "cancel", jobId });
    },
    onExclude: (recordId) => {
      if (!jobId) return;
      const reason = window.prompt(RESEARCH_TREE_TEXT.promptExclude, "");
      if (reason === null) return;
      void post({ action: "exclude_record", jobId, recordId, ...(reason.trim() ? { reason: reason.trim().slice(0, 300) } : {}) });
    },
    onRestore: (recordId) => {
      if (!jobId || !window.confirm(RESEARCH_TREE_TEXT.confirmRestore)) return;
      void post({ action: "restore_record", jobId, recordId });
    },
  };

  // 开关关（404）：什么都不渲染；第一次还没读到时也不渲染（免得开关关着时卡片闪一下再消失）
  if (state.kind === "hidden" || state.kind === "loading") return null;

  return (
    <section className="rounded-xl border border-border/70 bg-background/40 p-4" data-testid="research-tree-card">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <GitBranch size={14} className="text-accent" />
        {RESEARCH_TREE_TEXT.title}
      </h3>
      <p className="mt-0.5 text-[11px] text-muted">{RESEARCH_TREE_TEXT.subtitle}</p>
      {state.kind === "error" ? <p className="mt-2 text-xs text-amber-700">{RESEARCH_TREE_TEXT.readError}</p> : null}
      {view ? (
        <ResearchTreePanel
          view={view}
          canManage={canManage}
          busy={busy}
          waited={waitedOut(state, reads)}
          notice={actionError ?? (staleError ? RESEARCH_TREE_TEXT.readError : null)}
          actions={actions}
        />
      ) : null}
    </section>
  );
}
