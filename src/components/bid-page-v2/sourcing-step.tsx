"use client";

/**
 * BIDPAGE-2 新页面第 ① 步「找供应商、询价」（openspec change bid-page-sourcing-step，design D1–D6）
 *
 * - 「本项目的供应商」表（`#project-suppliers`）：来源、在用与否、询价状态、报价（只在能看金额时）、操作（只在能编辑时）。
 * - 表上方：添加供应商（新建 / 从供应商库选）、让系统去找（不调用模型）、起草询价；待批询价卡的审批面板。
 * - 表下方：寻源建议入口（只在能看金额时）、进入采购工作台；能看金额时挂询价区（新页面模式），看不到时一句说明。
 * - 写成功后重新读表、刷新询价区的入口与轮次，并请求一次页面汇总。
 * - 询价仍是待批卡：起草只建卡，人点了批准才发。本组件不发通知、不建别的卡。
 *
 * 页面上的逻辑尽量放在纯函数与无状态的小组件里（测试只能做服务端静态渲染）。
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, Lock, Plus, Search, Send, Sparkles, Users, X } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { ProjectInquirySection } from "@/components/inquiry/project-inquiry-section";
import { RfqApprovalPanel, type RfqDecisionOutcome } from "@/components/inquiry/rfq-approval-panel";
import { RfqWebEntryDrawer } from "@/components/inquiry/rfq-web-entry-drawer";
import type { RfqEntryView } from "@/components/inquiry/rfq-web-entry-types";
import { SourcingSuggestionsCard } from "@/components/tender-intel/sourcing-suggestions-card";
import {
  ASK_BLOCKED_ZH,
  SOURCE_ZH,
  SOURCING_TEXT,
  addedZh,
  alreadyLinkedZh,
  askButtonCopyV2,
  askThisBlockedReason,
  classifySupplierSearch,
  draftPreselection,
  emptyTableZh,
  entryActionVisible,
  inquiryStatusZh,
  matchedExistingZh,
  parseAddSupplierRequest,
  quoteCellZh,
  sourcingSummaryZh,
  supplierSearchZh,
  supplierStatusZh,
  type SourcingRow,
  type SourcingView,
  type SupplierSearchOutcome,
} from "@/lib/bid-page-v2/sourcing/contract";
import { cn } from "@/lib/utils";

type Entry = Extract<RfqEntryView, { available: true }>;

export type SourcingStepProps = {
  projectId: string;
  orgId: string | null;
  /** 项目写权限（给询价区，与改版前相同） */
  canManage: boolean;
  /** 汇总接口标明能看金额（询价区与寻源建议只给这些人） */
  showAmounts: boolean;
  /** 第 ① 步写成功后请求一次页面汇总 */
  onChanged?: () => void;
  /** 只给服务端静态渲染的测试用：首屏就带着这份表与入口（页面不传，首屏是「正在读取」，挂载后自己取） */
  initial?: { table?: TableState; entry?: RfqEntryView | null };
};

/* ------------------------------- 纯函数：读表 ------------------------------- */

export type TableState = { view: SourcingView | null; error: boolean };
export type TableOutcome = { kind: "ok"; view: SourcingView } | { kind: "not_found" } | { kind: "error" };

function isSourcingView(v: unknown): v is SourcingView {
  if (!v || typeof v !== "object") return false;
  const x = v as Partial<SourcingView>;
  return Array.isArray(x.rows) && typeof x.canEdit === "boolean" && typeof x.canViewAmounts === "boolean" && typeof x.workspaceHref === "string";
}

/** 读表接口的响应 → 结果：200 且形状对得上才算读到；404 = 新页面未启用；其余都是出错 */
export function classifyTableResponse(status: number, body: unknown): TableOutcome {
  if (status === 200 && isSourcingView(body)) return { kind: "ok", view: body };
  return status === 404 ? { kind: "not_found" } : { kind: "error" };
}

/** 读表之后的状态（spec「「本项目的供应商」表的行」）：出错（不是 404）时保留上一次成功的表并写那句；404 时不报错（页面随下一次汇总回到改版前） */
export function tableAfterLoad(prev: TableState, o: TableOutcome): TableState {
  if (o.kind === "ok") return { view: o.view, error: false };
  if (o.kind === "not_found") return prev;
  return { view: prev.view, error: true };
}

/* ------------------------------ 纯函数：写后刷新 ------------------------------ */

export type RefreshDeps = { loadTable: () => void; loadEntry: () => void; reloadRounds: () => void; requestSummary: () => void };

/**
 * 写成功后刷新（spec「第 ① 步写成功后刷新」）：重新读表、重取询价入口、请求一次页面汇总；
 * 本组件自己的写（添加、改状态、起草、表上方批准 / 驳回）还要让询价区重拉轮次；询价区自己的动作它已自己重拉。
 */
export function refreshAfterWrite(origin: "own" | "section", d: RefreshDeps): void {
  d.loadTable();
  d.loadEntry();
  if (origin === "own") d.reloadRounds();
  d.requestSummary();
}

/* ---------------------------- 纯函数：起草询价的门 ---------------------------- */

export type DraftGate = {
  enabled: boolean;
  /** 入口取到过、这次重取失败：照上一次的状态，另写一句并给「重试」 */
  stale?: boolean;
  message: string | null;
  action: { kind: "add" } | { kind: "link"; label: string; href: string } | null;
  warnings: readonly string[];
};

/**
 * 「起草询价」「向这家询价」能不能点、旁边写什么（spec「从表上起草询价」）：
 * 入口不可发 → 都不可点，写入口的原因；出路指向页面上看不到的轮次时不给链接；没有能询价的供应商时出路是本页的「添加供应商」
 */
export function draftGateOf(entry: RfqEntryView | null, entryError: boolean, showRounds: boolean): DraftGate {
  if (!entry) return { enabled: false, message: entryError ? SOURCING_TEXT.entryLoadError : null, action: null, warnings: [] };
  if (!entry.available) return { enabled: false, message: null, action: null, warnings: [] };
  const s = entry.state;
  const stale = entryError ? { stale: true } : {};
  if (s.enabled) return { enabled: true, message: s.message, action: null, warnings: s.warnings, ...stale };
  if (s.reason === "no_ready_suppliers") return { enabled: false, message: s.message, action: { kind: "add" }, warnings: s.warnings, ...stale };
  const action = s.action && entryActionVisible(s.action, showRounds) ? { kind: "link" as const, label: s.action.label, href: s.action.href } : null;
  return { enabled: false, message: s.message, action, warnings: s.warnings, ...stale };
}

/* -------------------------- 纯函数（注入 fetch）：两个请求 -------------------------- */

type FetchLike = (input: string, init?: RequestInit) => Promise<{ status: number; ok: boolean; json: () => Promise<unknown> }>;

/**
 * 让系统去找（design D5）：照采购工作台的两步调既有接口——建一次搜索（`useLlm: false`，不调用模型）→ 执行；
 * 任何一步出错都归成一句人话，不抛
 */
export async function runSupplierSearch(orgId: string, projectId: string, fetchImpl: FetchLike): Promise<SupplierSearchOutcome> {
  const q = `orgId=${encodeURIComponent(orgId)}`;
  try {
    const created = await fetchImpl(`/api/supplier-intel/runs?${q}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId, useLlm: false }),
    });
    const createdBody = (await created.json().catch(() => null)) as { run?: { id?: unknown } } | null;
    const runId = createdBody?.run && typeof createdBody.run.id === "string" ? createdBody.run.id : null;
    if (!created.ok || !runId) return classifySupplierSearch(created.ok ? 500 : created.status, createdBody, "create");
    const res = await fetchImpl(`/api/supplier-intel/runs/${encodeURIComponent(runId)}/discover?${q}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return classifySupplierSearch(res.status, await res.json().catch(() => null));
  } catch {
    return { kind: "error", message: null };
  }
}

export type AddSupplierResponse = { supplierId: string; name: string; createdSupplier: boolean; matchedExisting: boolean; alreadyLinked: boolean };
export type WriteResult<T> = { ok: true; value: T } | { ok: false; error: string };

async function sendJson<T>(fetchImpl: FetchLike, url: string, method: "POST" | "PATCH", body: unknown): Promise<WriteResult<T>> {
  try {
    const res = await fetchImpl(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null;
    if (!res.ok || !data) return { ok: false, error: typeof data?.error === "string" && data.error.trim() ? data.error : SOURCING_TEXT.errors.saveFailed };
    return { ok: true, value: data };
  } catch {
    return { ok: false, error: SOURCING_TEXT.errors.saveFailed };
  }
}

/** 添加供应商（新建 / 从库里选），先在浏览器里用同一份校验挡一下，再交给接口 */
export async function postAddSupplier(projectId: string, body: Record<string, unknown>, fetchImpl: FetchLike): Promise<WriteResult<AddSupplierResponse>> {
  const parsed = parseAddSupplierRequest(body);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return sendJson<AddSupplierResponse>(fetchImpl, `/api/projects/${encodeURIComponent(projectId)}/bid-page/suppliers`, "POST", body);
}

export async function patchInUse(projectId: string, supplierId: string, inUse: boolean, reason: string | null, fetchImpl: FetchLike): Promise<WriteResult<{ supplierId: string; inUse: boolean; reason: string | null }>> {
  return sendJson(fetchImpl, `/api/projects/${encodeURIComponent(projectId)}/bid-page/suppliers/${encodeURIComponent(supplierId)}`, "PATCH", inUse ? { inUse } : { inUse, reason });
}

/** 添加成功后那一句 */
export function addResultZh(r: AddSupplierResponse): string {
  if (r.alreadyLinked) return alreadyLinkedZh(r.name);
  if (r.matchedExisting) return matchedExistingZh(r.name);
  return addedZh(r.name);
}

/* ---------------------------------- 组件 ---------------------------------- */

type Notice = { tone: "ok" | "warn" | "err" | "muted"; text: string };

/** 审批面板的结果文字放到表上方的提示里（面板随后会卸载）；按钮名换成新页面上的「起草询价」 */
export const noticeOfDecision = (o: RfqDecisionOutcome): Notice => ({
  tone: o.kind === "sent" ? "ok" : o.kind === "partial" ? "warn" : o.kind === "error" ? "err" : "muted",
  text: askButtonCopyV2(o.text),
});

const btnPrimary =
  "inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50";
const btnSecondary =
  "inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50";
const linkBtn = "text-xs font-medium text-accent underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline";
const inputCls = "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-accent/60";

export function SourcingStep({ projectId, orgId, canManage, showAmounts, onChanged, initial }: SourcingStepProps) {
  const [table, setTable] = useState<TableState>(initial?.table ?? { view: null, error: false });
  const [entry, setEntry] = useState<RfqEntryView | null>(initial?.entry ?? null);
  const [entryError, setEntryError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [drawer, setDrawer] = useState<{ open: boolean; ids?: string[] }>({ open: false });
  const [addOpen, setAddOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  });
  // 先发的请求晚回来时不覆盖后发的结果
  const tableSeq = useRef(0);
  const entrySeq = useRef(0);

  const loadTable = useCallback(() => {
    const seq = ++tableSeq.current;
    apiFetch(`/api/projects/${encodeURIComponent(projectId)}/bid-page/suppliers`)
      .then(async (r) => classifyTableResponse(r.status, await r.json().catch(() => null)))
      .catch((): TableOutcome => ({ kind: "error" }))
      .then((o) => {
        if (seq === tableSeq.current) setTable((prev) => tableAfterLoad(prev, o));
      });
  }, [projectId]);

  // 入口加载失败时保留上一次成功的（与询价区原来的做法相同）
  const loadEntry = useCallback(() => {
    const seq = ++entrySeq.current;
    apiFetch(`/api/projects/${encodeURIComponent(projectId)}/tender-rfq/entry`)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        return (await r.json()) as RfqEntryView;
      })
      .then((data) => {
        if (seq !== entrySeq.current) return;
        setEntry(data);
        setEntryError(false);
      })
      .catch(() => {
        if (seq === entrySeq.current) setEntryError(true);
      });
  }, [projectId]);

  const deps: RefreshDeps = {
    loadTable,
    loadEntry,
    reloadRounds: () => setReloadToken((t) => t + 1),
    requestSummary: () => onChangedRef.current?.(),
  };
  const refreshOwn = () => refreshAfterWrite("own", deps);
  const refreshFromSection = useCallback(() => refreshAfterWrite("section", { loadTable, loadEntry, reloadRounds: () => undefined, requestSummary: () => onChangedRef.current?.() }), [loadTable, loadEntry]);

  useEffect(() => {
    loadTable();
  }, [loadTable]);

  // 入口只在用得上时取：能编辑（起草、待批卡）或能看金额（询价区）
  const view = table.view;
  const needEntry = showAmounts || !!view?.canEdit;
  useEffect(() => {
    if (needEntry) loadEntry();
  }, [needEntry, loadEntry]);

  const ready: Entry | null = entry && entry.available ? entry : null;
  const canEdit = !!view?.canEdit;
  const gate = draftGateOf(entry, entryError, showAmounts);
  const searchEnabled = canEdit && !!view?.supplierSearch?.enabled && !!orgId;
  const summary = showAmounts && view?.canViewAmounts ? view.sourcingSummary : null;

  const onSearch = async () => {
    if (!orgId || searching) return;
    setSearching(true);
    setNotice(null);
    const outcome = await runSupplierSearch(orgId, projectId, apiFetch);
    setSearching(false);
    setNotice({ tone: outcome.kind === "completed" ? "ok" : outcome.kind === "running" ? "muted" : "err", text: supplierSearchZh(outcome) });
    // 搜到的候选不进本项目；本项目的外部结果可能让已有行的来源变成「系统寻到」
    loadTable();
  };

  const onAdded = (r: AddSupplierResponse) => {
    setNotice({ tone: r.alreadyLinked ? "muted" : "ok", text: addResultZh(r) });
    if (!r.alreadyLinked) {
      setAddOpen(false);
      refreshOwn();
    }
  };

  const onSetInUse = async (row: SourcingRow, inUse: boolean, reason: string | null): Promise<string | null> => {
    const r = await patchInUse(projectId, row.supplierId, inUse, reason, apiFetch);
    if (!r.ok) return r.error;
    refreshOwn();
    return null;
  };

  const onDecision = (o: RfqDecisionOutcome) => {
    setNotice(noticeOfDecision(o));
    refreshOwn();
  };

  return (
    <div className="space-y-4" data-testid="bid-page-sourcing-step">
      <section id="project-suppliers" className="scroll-mt-4 rounded-xl border border-border bg-card-bg p-5" data-testid="sourcing-table-card">
        <SourcingToolbar
          canEdit={canEdit}
          gate={gate}
          searchEnabled={searchEnabled}
          searching={searching}
          onAdd={() => setAddOpen(true)}
          onSearch={() => void onSearch()}
          onDraft={() => setDrawer({ open: true, ids: view && ready ? draftPreselection(view.rows, ready.suppliers) : undefined })}
          onRetryEntry={loadEntry}
        />
        {notice ? <NoticeLine notice={notice} onClose={() => setNotice(null)} /> : null}
        {addOpen && canEdit ? (
          <AddSupplierPanel projectId={projectId} orgId={orgId} existingIds={(view?.rows ?? []).map((r) => r.supplierId)} onAdded={onAdded} onCancel={() => setAddOpen(false)} />
        ) : null}
        {canEdit && ready ? <PendingCards projectId={projectId} entry={ready} onDone={onDecision} /> : null}
        <SourcingTable
          view={view}
          error={table.error}
          entrySuppliers={ready?.suppliers ?? null}
          draftEnabled={gate.enabled}
          canSearch={searchEnabled}
          onAsk={(row) => setDrawer({ open: true, ids: [row.supplierId] })}
          onSetInUse={onSetInUse}
        />
      </section>

      <BelowTable
        projectId={projectId}
        canEdit={canEdit}
        summary={summary}
        suggestionsOpen={suggestionsOpen}
        onToggleSuggestions={() => setSuggestionsOpen((v) => !v)}
        workspaceHref={view?.workspaceHref ?? null}
      />

      {showAmounts ? (
        <ProjectInquirySection projectId={projectId} orgId={orgId} canManage={canManage} bidPage={{ entry, entryError, reloadToken, onChanged: refreshFromSection }} />
      ) : (
        <RoundsHiddenNote />
      )}

      {canEdit && ready ? (
        <RfqWebEntryDrawer
          open={drawer.open}
          onClose={() => setDrawer({ open: false })}
          projectId={projectId}
          entry={ready}
          onChanged={refreshOwn}
          onDecision={(_id, o) => onDecision(o)}
          initialSupplierIds={drawer.ids}
          v2Copy
        />
      ) : null}
    </div>
  );
}

/* ------------------------------ 无状态的小组件 ------------------------------ */

export function SourcingToolbar(props: {
  canEdit: boolean;
  gate: DraftGate;
  searchEnabled: boolean;
  searching: boolean;
  onAdd: () => void;
  onSearch: () => void;
  onDraft: () => void;
  onRetryEntry: () => void;
}) {
  const { canEdit, gate, searchEnabled, searching } = props;
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Users size={16} className="text-accent/60" />
          {SOURCING_TEXT.title}
        </h3>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={props.onAdd} className={btnSecondary} data-testid="sourcing-add">
              <Plus size={12} />
              {SOURCING_TEXT.addSupplier}
            </button>
            {searchEnabled ? (
              <button type="button" onClick={props.onSearch} disabled={searching} className={btnSecondary} data-testid="sourcing-find">
                {searching ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                {searching ? SOURCING_TEXT.finding : SOURCING_TEXT.findBySystem}
              </button>
            ) : null}
            <button type="button" onClick={props.onDraft} disabled={!gate.enabled} className={btnPrimary} data-testid="sourcing-draft">
              <Send size={12} />
              {SOURCING_TEXT.draft}
            </button>
          </div>
        ) : null}
      </div>
      {canEdit && (gate.message || gate.warnings.length > 0 || gate.stale) ? (
        <div className="mt-2 space-y-1 text-xs" data-testid="sourcing-entry-hint">
          {gate.stale ? (
            <p className="flex items-center gap-1.5 text-[#9a6a2f]" data-testid="sourcing-entry-stale">
              <AlertTriangle size={12} className="shrink-0" />
              {SOURCING_TEXT.entryStale}{" "}
              <button type="button" onClick={props.onRetryEntry} className={linkBtn}>
                {SOURCING_TEXT.retry}
              </button>
            </p>
          ) : null}
          {gate.message ? (
            <p className={gate.enabled ? "text-muted" : "text-foreground"}>
              {gate.message}
              {gate.action?.kind === "add" ? (
                <>
                  {" "}
                  <button type="button" onClick={props.onAdd} className={linkBtn} data-testid="sourcing-entry-add">
                    {SOURCING_TEXT.addSupplierAction} →
                  </button>
                </>
              ) : gate.action?.kind === "link" ? (
                <>
                  {" "}
                  <EntryActionLink label={gate.action.label} href={gate.action.href} />
                </>
              ) : null}
              {!gate.enabled && gate.message === SOURCING_TEXT.entryLoadError ? (
                <>
                  {" "}
                  <button type="button" onClick={props.onRetryEntry} className={linkBtn}>
                    {SOURCING_TEXT.retry}
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
          {gate.warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-[#9a6a2f]">
              <AlertTriangle size={12} className="mt-px shrink-0" />
              {w}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 入口的出路：页内位置（询价区的轮次）用锚点，询价区自己会展开那一轮；别的用站内链接 */
function EntryActionLink({ label, href }: { label: string; href: string }) {
  if (href.startsWith("#")) {
    return (
      <a
        href={href}
        onClick={(e) => {
          // 地址里已经是这个位置时浏览器不会再发 hashchange：自己滚过去
          if (window.location.hash === href) {
            e.preventDefault();
            document.getElementById(href.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        }}
        className={linkBtn}
        data-testid="sourcing-entry-action"
      >
        {label} →
      </a>
    );
  }
  return (
    <Link href={href} className={linkBtn} data-testid="sourcing-entry-action">
      {label} →
    </Link>
  );
}

function NoticeLine({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return (
    <div
      role="status"
      className={cn(
        "mt-3 flex items-start gap-1.5 rounded-md px-3 py-2 text-xs",
        notice.tone === "err" ? "bg-danger/[0.06] text-danger" : notice.tone === "warn" ? "bg-[rgba(154,106,47,0.08)] text-[#9a6a2f]" : notice.tone === "ok" ? "bg-accent/[0.06] text-accent" : "bg-foreground/[0.04] text-muted",
      )}
      data-testid="sourcing-notice"
    >
      {notice.tone === "ok" ? <CheckCircle2 size={14} className="mt-px shrink-0" /> : notice.tone === "err" || notice.tone === "warn" ? <AlertTriangle size={14} className="mt-px shrink-0" /> : null}
      <span className="flex-1">{notice.text}</span>
      <button type="button" aria-label="关闭这条提示" onClick={onClose} className="shrink-0 opacity-70 hover:opacity-100">
        <X size={12} />
      </button>
    </div>
  );
}

/** 表上方：本项目每一张待批的发询价卡的审批面板（与询价区轮次卡里的同一张，批一次即可；不含报价） */
export function PendingCards({ projectId, entry, onDone }: { projectId: string; entry: Entry; onDone: (o: RfqDecisionOutcome) => void }) {
  if (entry.pendingSends.length === 0) return null;
  return (
    <div className="mt-4 space-y-3" data-testid="sourcing-pending-cards">
      <p className="text-xs font-medium text-foreground">{SOURCING_TEXT.pendingCardsTitle}</p>
      {entry.pendingSends.map((p) => (
        <RfqApprovalPanel
          key={p.actionId}
          projectId={projectId}
          inquiryId={p.inquiryId}
          roundNumber={p.roundNumber}
          approval={p.approval}
          emails={p.emails}
          followUp={entry.followUp?.cards[p.actionId] ?? null}
          followUpSuspended={entry.followUp?.suspended === true}
          onDone={onDone}
          v2Copy
        />
      ))}
    </div>
  );
}

export function SourcingTable(props: {
  view: SourcingView | null;
  error: boolean;
  /** 询价入口的可选名单（判断「向这家询价」能不能点）；还没取到为 null */
  entrySuppliers: Entry["suppliers"] | null;
  /** 入口可发（不可发时「向这家询价」一律不可点，原因写在表上方） */
  draftEnabled: boolean;
  canSearch: boolean;
  onAsk: (row: SourcingRow) => void;
  onSetInUse: (row: SourcingRow, inUse: boolean, reason: string | null) => Promise<string | null>;
}) {
  const { view, error } = props;
  if (!view) {
    return error ? (
      <p className="mt-4 text-xs text-danger" role="alert" data-testid="sourcing-load-error">
        {SOURCING_TEXT.loadError}
      </p>
    ) : (
      <div className="mt-4 flex h-16 items-center justify-center" data-testid="sourcing-loading">
        <Loader2 className="h-5 w-5 animate-spin text-accent" />
      </div>
    );
  }
  const showQuote = view.canViewAmounts;
  const showActions = view.canEdit;
  return (
    <div className="mt-4">
      {error ? (
        <p className="mb-2 text-xs text-danger" role="alert" data-testid="sourcing-load-error">
          {SOURCING_TEXT.loadError}
        </p>
      ) : null}
      {view.rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted" data-testid="sourcing-empty">
          {emptyTableZh({ canEdit: view.canEdit, canSearch: props.canSearch })}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-xs" data-testid="sourcing-table">
            <thead>
              <tr className="border-b border-border text-muted">
                <th className="py-2 pr-3 font-medium">{SOURCING_TEXT.columns.supplier}</th>
                <th className="py-2 pr-3 font-medium">{SOURCING_TEXT.columns.source}</th>
                <th className="py-2 pr-3 font-medium">{SOURCING_TEXT.columns.status}</th>
                <th className="py-2 pr-3 font-medium">{SOURCING_TEXT.columns.inquiry}</th>
                {showQuote ? (
                  <th className="py-2 pr-3 font-medium" data-testid="sourcing-quote-col">
                    {SOURCING_TEXT.columns.quote}
                  </th>
                ) : null}
                {showActions ? (
                  <th className="py-2 font-medium" data-testid="sourcing-actions-col">
                    {SOURCING_TEXT.columns.actions}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <SourcingTableRow
                  key={row.supplierId}
                  row={row}
                  showQuote={showQuote}
                  showActions={showActions}
                  entrySuppliers={props.entrySuppliers}
                  draftEnabled={props.draftEnabled}
                  onAsk={props.onAsk}
                  onSetInUse={props.onSetInUse}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SourcingTableRow({
  row,
  showQuote,
  showActions,
  entrySuppliers,
  draftEnabled,
  onAsk,
  onSetInUse,
}: {
  row: SourcingRow;
  showQuote: boolean;
  showActions: boolean;
  entrySuppliers: Entry["suppliers"] | null;
  draftEnabled: boolean;
  onAsk: (row: SourcingRow) => void;
  onSetInUse: (row: SourcingRow, inUse: boolean, reason: string | null) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const blocked = entrySuppliers ? askThisBlockedReason(row, entrySuppliers) : null;
  const askDisabled = !draftEnabled || !entrySuppliers || blocked !== null;

  const submit = async (inUse: boolean, r: string | null) => {
    setBusy(true);
    setErr(null);
    const e = await onSetInUse(row, inUse, r);
    setBusy(false);
    if (e) setErr(e);
    else {
      setEditing(false);
      setReason("");
    }
  };

  return (
    <tr className={cn("border-b border-border/60 align-middle", !row.inUse && "text-muted")} data-testid="sourcing-row" data-supplier-id={row.supplierId}>
      <td className="py-2 pr-3 font-medium text-foreground">{row.name}</td>
      <td className="py-2 pr-3">{SOURCE_ZH[row.source]}</td>
      <td className="py-2 pr-3">{supplierStatusZh(row)}</td>
      <td className="py-2 pr-3">{inquiryStatusZh(row.inquiry)}</td>
      {showQuote ? <td className="py-2 pr-3 tabular-nums">{quoteCellZh(row.quote)}</td> : null}
      {showActions ? (
        <td className="py-2">
          {row.inUse ? (
            editing ? (
              <div className="flex min-w-[12rem] flex-col gap-1.5">
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder={SOURCING_TEXT.reasonPlaceholder} className={inputCls} aria-label={SOURCING_TEXT.reasonPlaceholder} />
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => void submit(false, reason.trim() || null)} disabled={busy} className={linkBtn}>
                    {SOURCING_TEXT.confirm}
                  </button>
                  <button type="button" onClick={() => setEditing(false)} disabled={busy} className="text-xs text-muted hover:text-foreground">
                    {SOURCING_TEXT.cancel}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" onClick={() => onAsk(row)} disabled={askDisabled} className={linkBtn} data-testid={`sourcing-ask-${row.supplierId}`}>
                  {SOURCING_TEXT.askThis}
                </button>
                <button type="button" onClick={() => setEditing(true)} disabled={busy} className="text-xs text-muted hover:text-foreground" data-testid={`sourcing-drop-${row.supplierId}`}>
                  {SOURCING_TEXT.markNotInUse}
                </button>
                {blocked ? (
                  <span className="w-full text-[11px] text-muted" data-testid={`sourcing-ask-blocked-${row.supplierId}`}>
                    {ASK_BLOCKED_ZH[blocked]}
                  </span>
                ) : null}
              </div>
            )
          ) : (
            <button type="button" onClick={() => void submit(true, null)} disabled={busy} className={linkBtn} data-testid={`sourcing-restore-${row.supplierId}`}>
              {SOURCING_TEXT.markInUse}
            </button>
          )}
          {err ? <p className="mt-1 text-[11px] text-danger">{err}</p> : null}
        </td>
      ) : null}
    </tr>
  );
}

type LibrarySupplier = { id: string; name: string; status?: string };

/** 添加供应商：新建一家 / 从供应商库选一家在用的（已在表里的不再列出） */
export function AddSupplierPanel({
  projectId,
  orgId,
  existingIds,
  onAdded,
  onCancel,
  initialMode = "new",
}: {
  projectId: string;
  orgId: string | null;
  existingIds: readonly string[];
  onAdded: (r: AddSupplierResponse) => void;
  onCancel: () => void;
  initialMode?: "new" | "existing";
}) {
  const [mode, setMode] = useState<"new" | "existing">(orgId ? initialMode : "new");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [query, setQuery] = useState("");
  const [library, setLibrary] = useState<LibrarySupplier[] | null>(null);
  const [libraryError, setLibraryError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const searchSeq = useRef(0);

  // 从库里选：按名称搜在用的供应商（既有接口，组织成员只读）
  useEffect(() => {
    if (mode !== "existing" || !orgId) return;
    const seq = ++searchSeq.current;
    const t = window.setTimeout(() => {
      const qs = new URLSearchParams({ orgId, status: "active", pageSize: "50" });
      if (query.trim()) qs.set("search", query.trim());
      apiFetch(`/api/suppliers?${qs.toString()}`)
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          return (await r.json()) as { data?: LibrarySupplier[] };
        })
        .then((d) => {
          if (seq !== searchSeq.current) return;
          setLibrary(Array.isArray(d.data) ? d.data.map((s) => ({ id: s.id, name: s.name })) : []);
          setLibraryError(false);
        })
        .catch(() => {
          if (seq === searchSeq.current) setLibraryError(true);
        });
    }, 250);
    return () => window.clearTimeout(t);
  }, [mode, orgId, query]);

  const submit = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    const r = await postAddSupplier(projectId, body, apiFetch);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setName("");
    setEmail("");
    setContactName("");
    setPhone("");
    onAdded(r.value);
  };

  const existing = new Set(existingIds);
  const choices = (library ?? []).filter((s) => !existing.has(s.id));

  return (
    <div className="mt-4 space-y-3 rounded-lg border border-border bg-background p-4" data-testid="sourcing-add-panel">
      <div className="flex items-center gap-4 text-xs">
        <button type="button" onClick={() => setMode("new")} className={cn("font-medium", mode === "new" ? "text-foreground" : "text-muted hover:text-foreground")} aria-pressed={mode === "new"}>
          {SOURCING_TEXT.addNew}
        </button>
        {orgId ? (
          <button type="button" onClick={() => setMode("existing")} className={cn("font-medium", mode === "existing" ? "text-foreground" : "text-muted hover:text-foreground")} aria-pressed={mode === "existing"} data-testid="sourcing-add-library">
            {SOURCING_TEXT.addFromLibrary}
          </button>
        ) : null}
      </div>
      {mode === "new" ? (
        <form
          // 校验交给同一份 parseAddSupplierRequest（中文说明）；不让浏览器先弹它自己的提示
          noValidate
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit({ name, email, contactName: contactName.trim() || null, phone: phone.trim() || null });
          }}
        >
          <label className="space-y-1 text-xs text-muted">
            <span>{SOURCING_TEXT.fieldName}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} className={inputCls} required />
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>{SOURCING_TEXT.fieldEmail}</span>
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" maxLength={320} className={inputCls} required />
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>{SOURCING_TEXT.fieldContact}</span>
            <input value={contactName} onChange={(e) => setContactName(e.target.value)} maxLength={100} className={inputCls} />
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>{SOURCING_TEXT.fieldPhone}</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={100} className={inputCls} />
          </label>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button type="submit" disabled={busy} className={btnPrimary} data-testid="sourcing-add-submit">
              {busy ? <Loader2 size={12} className="animate-spin" /> : null}
              {SOURCING_TEXT.save}
            </button>
            <button type="button" onClick={onCancel} disabled={busy} className="text-xs text-muted hover:text-foreground">
              {SOURCING_TEXT.cancel}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={SOURCING_TEXT.librarySearch} aria-label={SOURCING_TEXT.librarySearch} className={inputCls} />
          {libraryError ? (
            <p className="text-xs text-danger">{SOURCING_TEXT.libraryError}</p>
          ) : library === null ? (
            <p className="text-xs text-muted">{SOURCING_TEXT.loading}</p>
          ) : choices.length === 0 ? (
            <p className="text-xs text-muted">{query.trim() ? SOURCING_TEXT.libraryNoMatch : library.length > 0 ? SOURCING_TEXT.libraryAllLinked : SOURCING_TEXT.libraryEmpty}</p>
          ) : (
            <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
              {choices.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <span className="text-foreground">{s.name}</span>
                  <button type="button" onClick={() => void submit({ supplierId: s.id })} disabled={busy} className={linkBtn}>
                    {SOURCING_TEXT.save}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" onClick={onCancel} disabled={busy} className="text-xs text-muted hover:text-foreground">
            {SOURCING_TEXT.cancel}
          </button>
        </div>
      )}
      {err ? (
        <p className="text-xs text-danger" role="alert" data-testid="sourcing-add-error">
          {err}
        </p>
      ) : null}
    </div>
  );
}

/** 表下方：寻源建议入口（只在能看金额等条件都满足时；点开挂情报页签那张卡）、进入采购工作台（能编辑时） */
export function BelowTable(props: {
  projectId: string;
  canEdit: boolean;
  summary: SourcingView["sourcingSummary"];
  suggestionsOpen: boolean;
  onToggleSuggestions: () => void;
  workspaceHref: string | null;
}) {
  const { summary, canEdit, workspaceHref } = props;
  if (!summary && !(canEdit && workspaceHref)) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
        {summary ? (
          <button type="button" onClick={props.onToggleSuggestions} aria-expanded={props.suggestionsOpen} className={cn(linkBtn, "inline-flex items-center gap-1")} data-testid="sourcing-summary-entry">
            <Sparkles size={12} />
            {sourcingSummaryZh(summary.poolCount)}
          </button>
        ) : null}
        {canEdit && workspaceHref ? (
          <Link href={workspaceHref} className={cn(linkBtn, "inline-flex items-center gap-1")} data-testid="sourcing-workspace">
            {SOURCING_TEXT.workspace}
            <ArrowRight size={12} />
          </Link>
        ) : null}
      </div>
      {summary && props.suggestionsOpen ? <SourcingSuggestionsCard projectId={props.projectId} /> : null}
    </div>
  );
}

/** 看不到金额的人在表下方看到的说明 */
export function RoundsHiddenNote() {
  return (
    <p className="flex items-start gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs leading-5 text-muted" data-testid="bid-page-sourcing-hidden">
      <Lock size={12} className="mt-0.5 shrink-0" />
      {SOURCING_TEXT.roundsHidden}
    </p>
  );
}
