"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-fetch";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ChevronDown,
  ChevronUp,
  Send,
  ShoppingCart,
  X,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { InquiryDetail } from "./inquiry-detail";
import { RfqApprovalPanel, type RfqDecisionOutcome } from "./rfq-approval-panel";
import { RfqAutoFollowUpOptIn } from "./rfq-auto-followup-optin";
import { RfqFollowUpStatus } from "./rfq-followup-status";
import { RfqRoundStatusLine } from "./rfq-round-status-line";
import { RfqWebEntryDrawer } from "./rfq-web-entry-drawer";
import type { RfqEntryView, RfqPendingChaseView, RfqPendingSendView } from "./rfq-web-entry-types";
import { CHASE_FAILED_HINT, RFQ_ROUND_ANCHOR_PREFIX, chaseBadge, initialExpandedRound, roundIdFromHash } from "@/lib/tender-rfq/web-entry-pure";
import { SOURCING_TEXT, askButtonCopyV2 } from "@/lib/bid-page-v2/sourcing/contract";

interface InquiryRound {
  id: string;
  roundNumber: number;
  title: string | null;
  status: string;
  dueDate: string | null;
  items: InquiryItemRow[];
}

export interface InquiryItemRow {
  id: string;
  supplierId: string;
  status: string;
  sentVia: string | null;
  sentAt: string | null;
  repliedAt: string | null;
  declinedAt: string | null;
  unitPrice: string | null;
  totalPrice: string | null;
  currency: string;
  deliveryDays: number | null;
  validUntil: string | null;
  quoteNotes: string | null;
  isSelected: boolean;
  contactNotes: string | null;
  supplier: { id: string; name: string };
}

interface Props {
  projectId: string;
  orgId: string | null;
  canManage: boolean;
  /**
   * BIDPAGE-2 新页面模式（openspec change bid-page-sourcing-step，design D1）。旧页面不传 = 原样。给了时：
   * - 用传进来的入口数据（`entry` / `entryError`），自己不再取；要刷新入口时调 `onChanged`（由新页面重取入口、表与汇总）；
   * - 不放「问供应商要价」按钮、按钮旁的说明与自己的抽屉（这些在上面的表那里）；
   * - `reloadToken` 变化时重新拉轮次；自己的动作（手工建一轮、批准、驳回、催单、明细里的改动）成功后调 `onChanged`；
   * - 轮次卡里的审批面板用「招标要求」的写法（`v2Copy`）。
   */
  bidPage?: { entry: RfqEntryView | null; entryError: boolean; reloadToken: number; onChanged: () => void };
}

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  in_progress: "进行中",
  completed: "已完成",
  canceled: "已取消",
};

const ROUND_ANCHOR_PREFIX = RFQ_ROUND_ANCHOR_PREFIX;

export function ProjectInquirySection({ projectId, orgId, canManage, bidPage }: Props) {
  const [rounds, setRounds] = useState<InquiryRound[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [ownEntry, setEntry] = useState<RfqEntryView | null>(null);
  const [ownEntryError, setEntryError] = useState(false);
  // BIDPAGE-2：新页面模式下入口由新页面取、传进来；回调放进 ref，免得它每次渲染换身份时重跑取数
  const v2 = !!bidPage;
  const bidPageRef = useRef(bidPage);
  useEffect(() => {
    bidPageRef.current = bidPage;
  });
  const entry = bidPage ? bidPage.entry : ownEntry;
  const entryError = bidPage ? bidPage.entryError : ownEntryError;
  const [drawerOpen, setDrawerOpen] = useState(false);
  /** 最近一次审批决策的结果：审批面板在刷新后会卸载，结果文字留在该轮卡片上，直到手动关掉 */
  const [lastOutcome, setLastOutcome] = useState<(RfqDecisionOutcome & { inquiryId: string }) | null>(null);
  /** T-1：地址里的 #rfq-round-<id> 只在首次加载列表时读一次；按锚点展开后，待批轮次不再抢展开 */
  const hashHandledRef = useRef(false);
  const anchoredRef = useRef(false);
  /** 入口数据第一次加载成功时的第一张待批发送卡所在轮次（没有为 null；还没加载为 undefined） */
  const initialPendingRef = useRef<string | null | undefined>(undefined);
  const [scrollToRound, setScrollToRound] = useState<string | null>(null);

  // 加载失败时保留上一次成功的入口数据（否则会退回旧界面、待批轮次重新露出「标记发送」）
  const loadEntry = useCallback(() => {
    if (v2) {
      bidPageRef.current?.onChanged();
      return;
    }
    apiFetch(`/api/projects/${projectId}/tender-rfq/entry`)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        return (await r.json()) as RfqEntryView;
      })
      .then((data) => {
        if (initialPendingRef.current === undefined) {
          initialPendingRef.current = data.available ? (data.pendingSends[0]?.inquiryId ?? null) : null;
        }
        setEntry(data);
        setEntryError(false);
      })
      .catch(() => setEntryError(true));
  }, [projectId, v2]);

  const loadRounds = useCallback(() => {
    apiFetch(`/api/projects/${projectId}/inquiries`)
      .then((r) => r.json())
      .then((data) => {
        const list: InquiryRound[] = Array.isArray(data) ? data : [];
        setRounds(list);
        const roundIds = list.map((r) => r.id);
        const latestRoundId = roundIds.length > 0 ? roundIds[roundIds.length - 1] : null;
        let hashRoundId: string | null = null;
        if (!hashHandledRef.current) {
          hashHandledRef.current = true;
          hashRoundId = roundIdFromHash(window.location.hash);
          if (hashRoundId && roundIds.includes(hashRoundId)) {
            anchoredRef.current = true;
            setScrollToRound(hashRoundId);
          }
        }
        setExpandedId((prev) => initialExpandedRound({ hashRoundId, roundIds, currentRoundId: prev, latestRoundId }));
      })
      .finally(() => setLoading(false));
  }, [projectId]);

  const reloadAll = useCallback(() => {
    loadRounds();
    loadEntry();
  }, [loadRounds, loadEntry]);

  const onDecision = useCallback(
    (inquiryId: string, outcome: RfqDecisionOutcome) => {
      setLastOutcome({ ...outcome, inquiryId });
      setExpandedId(inquiryId);
      reloadAll();
    },
    [reloadAll],
  );

  // 新页面模式：入口由新页面取，首次只拉轮次
  useEffect(() => {
    if (v2) loadRounds();
    else reloadAll();
  }, [reloadAll, loadRounds, v2]);

  // 新页面模式：新页面自己的动作（起草、表上方批准 / 驳回等）之后换 reloadToken → 重新拉轮次；首次渲染不算
  const reloadToken = bidPage?.reloadToken;
  const seenTokenRef = useRef(reloadToken);
  useEffect(() => {
    if (reloadToken === undefined || reloadToken === seenTokenRef.current) return;
    seenTokenRef.current = reloadToken;
    loadRounds();
  }, [reloadToken, loadRounds]);

  // 新页面模式：入口第一次传进来时记下第一张待批卡所在轮次（自己取数时在 loadEntry 里记）
  useEffect(() => {
    if (v2 && initialPendingRef.current === undefined && entry) {
      initialPendingRef.current = entry.available ? (entry.pendingSends[0]?.inquiryId ?? null) : null;
    }
  }, [v2, entry]);

  const ready = entry && entry.available ? entry : null;
  /** 入口还没成功加载过：不知道哪些轮次在等批，保守起见草稿轮次先不给手工发送 */
  const entryUnknown = entry === null;
  const entryAction = ready?.state.action ?? null;
  const pendingByInquiry = new Map<string, RfqPendingSendView>((ready?.pendingSends ?? []).map((p) => [p.inquiryId, p]));
  /** T-1：每轮待批的催单 / 追问卡（每张一封，原地审批） */
  const chasesByInquiry = new Map<string, RfqPendingChaseView[]>();
  for (const c of ready?.pendingChases ?? []) chasesByInquiry.set(c.inquiryId, [...(chasesByInquiry.get(c.inquiryId) ?? []), c]);

  // 有待批发送卡时默认展开那一轮（审批面板在里面）；只在「第一张待批卡」变化时跳，不打断用户手动收起
  const firstPendingInquiryId = ready?.pendingSends[0]?.inquiryId ?? null;
  // 从链接直达时（T-1）：首屏就有的那张待批卡不抢锚点那一轮；之后新出现的待批轮次照常展开
  useEffect(() => {
    if (!firstPendingInquiryId) return;
    if (anchoredRef.current && firstPendingInquiryId === initialPendingRef.current) return;
    setExpandedId(firstPendingInquiryId);
  }, [firstPendingInquiryId]);

  // 已在本页时点了同项目另一轮的通知：地址只改 hash、页面不重载 → 展开并滚到那一轮
  useEffect(() => {
    const onHashChange = () => {
      const id = roundIdFromHash(window.location.hash);
      if (!id || !rounds.some((r) => r.id === id)) return;
      setExpandedId(id);
      setScrollToRound(id);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [rounds]);

  // 从链接直达：列表渲染出该轮之后再滚过去（首屏时元素还不在，浏览器自己的锚点滚动落空）
  useEffect(() => {
    if (!scrollToRound || loading) return;
    const target = document.getElementById(`rfq-round-${scrollToRound}`);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    setScrollToRound(null);
  }, [scrollToRound, loading, rounds]);

  /** 入口说明里的页内锚点：#rfq-round-<id> 展开并滚到该轮；#rfq-rounds 滚到列表 */
  const followAnchor = useCallback((href: string) => {
    if (href.startsWith(ROUND_ANCHOR_PREFIX)) setExpandedId(href.slice(ROUND_ANCHOR_PREFIX.length));
    const target = document.getElementById(href.startsWith(ROUND_ANCHOR_PREFIX) ? href.slice(1) : "rfq-rounds");
    window.setTimeout(() => target?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  }, []);

  async function createRound() {
    setCreating(true);
    setCreateError(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/inquiries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "创建失败");
      }
      const inquiry = await res.json();
      setExpandedId(inquiry.id);
      reloadAll();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "创建失败");
    } finally {
      setCreating(false);
    }
  }

  return (
    // FLOW-H1：id 是「下一步」卡片滚动到供应商询价的位置——放在整块的根上，还没有轮次时也在
    <div id="rfq-section" className="scroll-mt-4 rounded-xl border border-border bg-card-bg p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ShoppingCart size={16} className="text-accent/60" />
          供应商询价
          {rounds.length > 0 && (
            <span className="text-xs font-normal text-muted">
              {rounds.length} 轮
            </span>
          )}
        </h3>
        {canManage && (
          <div className="flex items-center gap-3">
            {ready ? (
              <>
                <button
                  type="button"
                  onClick={createRound}
                  disabled={creating}
                  className="text-xs text-muted underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
                  title="建一个空轮次，手工添加供应商并登记（电话 / 微信等线下联系）"
                >
                  {creating ? "正在建…" : "手工建一轮"}
                </button>
                {!v2 && (
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(true)}
                    disabled={!ready.state.enabled}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                    data-testid="rfq-web-entry-open"
                  >
                    <Send size={12} />
                    问供应商要价
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={createRound}
                disabled={creating}
                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:bg-accent-hover disabled:opacity-50"
              >
                {creating ? <Loader2 size={12} className="animate-spin" /> : null}
                新建询价轮次
              </button>
            )}
          </div>
        )}
      </div>

      {/* 按钮旁的实时说明：能发就说会怎么发，不能发就说为什么、去哪解决 */}
      {canManage && ready && !v2 && (
        <div className="mt-2 space-y-1 text-xs" data-testid="rfq-web-entry-hint">
          <p className={ready.state.enabled ? "text-muted" : "text-foreground"}>
            {ready.state.message}
            {entryAction ? (
              <>
                {" "}
                {entryAction.href.startsWith("#") ? (
                  <a
                    href={entryAction.href}
                    onClick={(e) => {
                      e.preventDefault();
                      followAnchor(entryAction.href);
                    }}
                    className="font-medium text-accent underline-offset-4 hover:underline"
                  >
                    {entryAction.label} →
                  </a>
                ) : (
                  <Link href={entryAction.href} className="font-medium text-accent underline-offset-4 hover:underline">
                    {entryAction.label} →
                  </Link>
                )}
              </>
            ) : null}
          </p>
          {ready.state.warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-[#9a6a2f]">
              <AlertTriangle size={12} className="mt-px shrink-0" />
              {w}
            </p>
          ))}
        </div>
      )}
      {ready?.autoDraftFollowUp && (
        <RfqAutoFollowUpOptIn
          projectId={projectId}
          state={ready.autoDraftFollowUp.state}
          available={ready.autoDraftFollowUp.available}
          offer={ready.followUp?.offer ?? null}
          canManage={canManage}
          onChanged={loadEntry}
        />
      )}
      {createError && <p className="mt-2 text-xs text-danger">{createError}</p>}
      {canManage && entryError && !v2 && (
        <p className="mt-2 flex items-center gap-2 text-xs text-[#9a6a2f]">
          <AlertTriangle size={12} className="shrink-0" />
          询价入口没加载出来{ready ? "（下面是上一次的状态）" : "，「问供应商要价」暂时不可用"}。
          <button type="button" onClick={loadEntry} className="font-medium text-accent underline-offset-4 hover:underline">
            重试
          </button>
        </p>
      )}

      {loading ? (
        <div className="flex h-20 items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-accent" />
        </div>
      ) : rounds.length === 0 ? (
        <p className="mt-4 text-center text-sm text-muted">
          {v2 ? (canManage ? SOURCING_TEXT.roundsEmpty : SOURCING_TEXT.roundsEmptyReadOnly) : ready ? "还没有询价轮次。点「问供应商要价」，选几家供应商，系统按已确认的要求生成询价单。" : "暂无询价轮次"}
        </p>
      ) : (
        <div className="mt-4 space-y-3" id="rfq-rounds">
          {rounds.map((r) => {
            const isOpen = expandedId === r.id;
            const pending = pendingByInquiry.get(r.id) ?? null;
            const chases = chasesByInquiry.get(r.id) ?? [];
            const chaseLabel = chaseBadge(chases.length);
            const engine = ready?.engineRounds[r.id] ?? null;
            const followUp = ready?.followUp?.rounds[r.id] ?? null;
            const autoDrafted = ready?.autoDraftedRounds?.[r.id] ?? null;
            return (
              <div
                key={r.id}
                id={`rfq-round-${r.id}`}
                className="scroll-mt-4 rounded-lg border border-border bg-background"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : r.id)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-sm"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium">
                      {r.title || `第 ${r.roundNumber} 轮`}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        pending
                          ? "bg-accent/10 text-accent"
                          : r.status === "in_progress"
                            ? "bg-[rgba(46,122,86,0.08)] text-[#2e7a56]"
                            : r.status === "completed"
                              ? "bg-accent/10 text-accent"
                              : r.status === "canceled"
                                ? "bg-[rgba(166,61,61,0.08)] text-[#a63d3d]"
                                : "bg-[rgba(110,125,118,0.08)] text-[#6e7d76]"
                      }`}
                    >
                      {pending ? "待批准" : STATUS_LABEL[r.status] ?? r.status}
                    </span>
                    {chaseLabel && (
                      <span className="rounded-full bg-[rgba(154,106,47,0.10)] px-2 py-0.5 text-[11px] font-medium text-[#9a6a2f]">
                        {chaseLabel}
                      </span>
                    )}
                    {autoDrafted && (
                      <span
                        className="rounded-full bg-[rgba(110,125,118,0.10)] px-2 py-0.5 text-[11px] font-medium text-[#55635d]"
                        title={autoDrafted.noteZh}
                        data-testid="rfq-auto-draft-badge"
                      >
                        自动起草
                      </span>
                    )}
                    <span className="text-xs text-muted">
                      {r.items.length} 家供应商
                    </span>
                  </div>
                  {isOpen ? (
                    <ChevronUp size={14} className="text-muted" />
                  ) : (
                    <ChevronDown size={14} className="text-muted" />
                  )}
                </button>
                {lastOutcome && lastOutcome.inquiryId === r.id && (
                  <div
                    role="status"
                    className={cn(
                      "mx-4 mb-3 flex items-start gap-1.5 rounded-md px-3 py-2 text-xs",
                      lastOutcome.kind === "error"
                        ? "bg-danger/[0.06] text-danger"
                        : lastOutcome.kind === "partial"
                          ? "bg-[rgba(154,106,47,0.08)] text-[#9a6a2f]"
                          : lastOutcome.kind === "sent"
                            ? "bg-accent/[0.06] text-accent"
                            : "bg-foreground/[0.04] text-muted",
                    )}
                  >
                    {lastOutcome.kind === "sent" ? <CheckCircle2 size={14} className="mt-px shrink-0" /> : lastOutcome.kind === "error" ? <XCircle size={14} className="mt-px shrink-0" /> : lastOutcome.kind === "partial" ? <AlertTriangle size={14} className="mt-px shrink-0" /> : null}
                    <span className="flex-1">
                      {v2 ? askButtonCopyV2(lastOutcome.text) : lastOutcome.text}
                      {lastOutcome.kind === "error" && lastOutcome.source === "chase" ? CHASE_FAILED_HINT : ""}
                      {lastOutcome.kind === "error" && lastOutcome.source !== "chase" && !pending ? (v2 ? askButtonCopyV2(" 这张卡已失效，处理好原因后重新「问供应商要价」。") : " 这张卡已失效，处理好原因后重新「问供应商要价」。") : ""}
                      {lastOutcome.kind === "partial" ? " 没发出的那几家可以下一轮再问，或电话 / 微信联系后在明细里「标记发送」。" : ""}
                    </span>
                    <button type="button" aria-label="关闭这条提示" onClick={() => setLastOutcome(null)} className="shrink-0 opacity-70 hover:opacity-100">
                      <X size={12} />
                    </button>
                  </div>
                )}
                {engine && ready && !pending && (
                  <RfqRoundStatusLine
                    items={r.items}
                    dueDate={r.dueDate}
                    timeZone={ready.timeZone}
                    elapsed={engine.elapsed}
                    autoIngest={ready.autoIngest}
                    analysisUpdateNote={ready.analysisUpdateNotes?.[r.id]?.noteZh ?? null}
                  />
                )}
                {isOpen && (
                  <div className="space-y-3 border-t border-border px-4 py-3">
                    {pending && autoDrafted && (
                      <p className="rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground/85" data-testid="rfq-auto-draft-note">
                        {autoDrafted.noteZh}
                      </p>
                    )}
                    {pending && (
                      <RfqApprovalPanel
                        projectId={projectId}
                        inquiryId={r.id}
                        roundNumber={pending.roundNumber ?? r.roundNumber}
                        approval={pending.approval}
                        emails={pending.emails}
                        followUp={ready?.followUp?.cards[pending.actionId] ?? null}
                        followUpSuspended={ready?.followUp?.suspended === true}
                        onDone={(o) => onDecision(r.id, o)}
                        {...(v2 ? { v2Copy: true } : {})}
                      />
                    )}
                    {followUp && !pending && (
                      <RfqFollowUpStatus projectId={projectId} inquiryId={r.id} view={followUp} canManage={canManage} onChanged={loadEntry} />
                    )}
                    {chases.map((c) => (
                      <RfqApprovalPanel
                        key={c.actionId}
                        variant="chase"
                        chase={{ kind: c.kind, chaseIndex: c.chaseIndex, supplierName: c.supplierName }}
                        projectId={projectId}
                        inquiryId={r.id}
                        roundNumber={c.roundNumber ?? r.roundNumber}
                        approval={c.approval}
                        emails={c.emails}
                        onDone={(o) => onDecision(r.id, o)}
                        {...(v2 ? { v2Copy: true } : {})}
                      />
                    ))}
                    <InquiryDetail
                      projectId={projectId}
                      orgId={orgId}
                      inquiry={r}
                      canManage={canManage}
                      awaitingApproval={!!pending || (entryUnknown && r.status === "draft")}
                      onUpdate={reloadAll}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {ready && !v2 && (
        <RfqWebEntryDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          projectId={projectId}
          entry={ready}
          onChanged={reloadAll}
          onDecision={onDecision}
        />
      )}
    </div>
  );
}
