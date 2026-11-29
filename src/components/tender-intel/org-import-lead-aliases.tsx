"use client";

/**
 * CHAIN-3e 组织级的「是不是同一家」全部裁决（只限组织管理员）。
 * 组织先认地址里的 `?orgId=`（项目面板的链接带上项目所属组织），没有才用当前组织。
 * 列出本组织现在有效的全部裁决（确认与否决），可按结论与名称筛选、翻页；撤回先写后果再要原因（必填最多 200 字），
 * 按裁决标识开表单，409 后重新读。读取经 `createLatestOnly`：后发先到的旧响应丢掉。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-fetch";
import { useCurrentOrgId } from "@/lib/hooks/use-current-org-id";
import {
  IMPORT_LEAD_REVOKE_REASON_MAX,
  ORG_ALIAS_KEYWORD_MAX,
  ORG_ALIAS_TEXT,
  createLatestOnly,
  orgAliasKeywordOf,
  orgDecisionLineZh,
  orgDecisionTotalsZh,
  orgPairPhraseZh,
  type OrgDecidedPairView,
  type OrgDecisionsResponse,
} from "@/lib/tender-import-leads/aggregate-pure";
import { IMPORT_LEADS_UI } from "@/components/tender-intel/import-leads-panel";

type Decision = "ALL" | "CONFIRMED" | "REJECTED";
type Query = { page: number; decision: Decision; keyword: string };
type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; data: OrgDecisionsResponse; query: Query }
  | { kind: "blocked"; messageZh: string; hintZh: string | null }
  | { kind: "error" };

const btn = "rounded border border-border px-2.5 py-1 text-xs hover:bg-muted/30 disabled:opacity-50";
const sameQuery = (a: Query, b: Query) => a.page === b.page && a.decision === b.decision && a.keyword === b.keyword;

export function OrgImportLeadAliases({ orgIdFromQuery = null }: { orgIdFromQuery?: string | null }) {
  const current = useCurrentOrgId();
  const orgId = orgIdFromQuery || current.orgId;
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [query, setQuery] = useState<Query>({ page: 1, decision: "ALL", keyword: "" });
  const [keywordInput, setKeywordInput] = useState("");
  const [reading, setReading] = useState(false);
  const [revokingDecision, setRevokingDecision] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 后发先到的旧响应丢掉（createLatestOnly：只认最后一次请求的结果）
  const [latestOnly] = useState(createLatestOnly);
  const topRef = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement | null>(null);

  const load = useCallback(
    async (q: Query): Promise<OrgDecisionsResponse | null> => {
      if (!orgId) return null;
      setReading(true);
      const qs = new URLSearchParams({ page: String(q.page), decision: q.decision });
      if (q.keyword.trim()) qs.set("q", q.keyword.trim());
      const fetchState = async (): Promise<LoadState> => {
        let next: LoadState;
        try {
          const res = await apiFetch(`/api/organizations/${encodeURIComponent(orgId)}/import-lead-aliases?${qs.toString()}`);
          const json = (await res.json().catch(() => ({}))) as Partial<OrgDecisionsResponse> & { error?: string; code?: string };
          if (res.status === 403 || res.status === 404) {
            next =
              json.code === "NOT_ENABLED"
                ? { kind: "blocked", messageZh: ORG_ALIAS_TEXT.notEnabled, hintZh: ORG_ALIAS_TEXT.notEnabledHint }
                : json.code === "NOT_ORG_ADMIN"
                  ? { kind: "blocked", messageZh: ORG_ALIAS_TEXT.notOrgAdmin, hintZh: ORG_ALIAS_TEXT.notOrgAdminHint }
                  : { kind: "blocked", messageZh: json.error || ORG_ALIAS_TEXT.orgNotFound, hintZh: null };
          } else if (!res.ok || !Array.isArray(json.decisions)) {
            next = { kind: "error" };
          } else {
            next = { kind: "ok", data: json as OrgDecisionsResponse, query: q };
          }
        } catch {
          next = { kind: "error" };
        }
        return next;
      };
      const next = await latestOnly(fetchState, (s) => {
        setState(s);
        setReading(false);
      });
      return next?.kind === "ok" ? next.data : null;
    },
    [orgId, latestOnly],
  );

  useEffect(() => {
    void load(query);
  }, [load, query]);

  // 撤回了这一页最后一对：等这一页的结果真的回来了，再回到上一页（只退一页）
  useEffect(() => {
    if (state.kind === "ok" && sameQuery(state.query, query) && state.data.decisions.length === 0 && query.page > 1) {
      setQuery((q) => (q.page === query.page ? { ...q, page: q.page - 1 } : q));
    }
  }, [state, query]);

  // 提示出现时滚到它、把焦点放上去（读屏也能读到）
  useEffect(() => {
    if (!notice) return;
    noticeRef.current?.scrollIntoView({ block: "nearest" });
    noticeRef.current?.focus();
  }, [notice]);

  // 换页、换筛选：清掉提示、收起撤回表单
  const changeQuery = (next: Query, scrollTop = false) => {
    setNotice(null);
    setError(null);
    setRevokingDecision(null);
    setRevokeReason("");
    setRevokeError(null);
    setQuery(next);
    if (scrollTop) topRef.current?.scrollIntoView({ block: "start" });
  };

  const data = state.kind === "ok" ? state.data : null;
  // 撤回表单只在那条裁决还在这一页时算开着（否则别的「撤回」一直灰着）
  const openRevoke = revokingDecision !== null && !!data?.decisions.some((x) => x.decisionId === revokingDecision) ? revokingDecision : null;
  const locked = busy || reading;

  const cancelRevoke = (id: string) => {
    setRevokingDecision(null);
    setRevokeError(null);
    // 收起后把焦点放回这一对的「撤回」
    setTimeout(() => document.getElementById(`org-revoke-${id}`)?.focus(), 0);
  };

  const revoke = async (d: OrgDecidedPairView) => {
    if (!orgId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let out: { ok: boolean; json: Record<string, unknown> };
      try {
        const res = await apiFetch(`/api/organizations/${encodeURIComponent(orgId)}/import-lead-aliases/revoke`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ pairKey: d.pairKey, decisionId: d.decisionId, reason: revokeReason }),
        });
        out = { ok: res.ok, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
      } catch {
        out = { ok: false, json: { error: "网络出错，请稍后再试。" } };
      }
      if (!out.ok) {
        const message = typeof out.json.error === "string" ? out.json.error : "操作没有成功，请稍后再试。";
        const fresh = await load(query);
        if (fresh && !fresh.decisions.some((x) => x.decisionId === d.decisionId)) {
          // 409：这条裁决已被同事撤回或改过——收起表单、清掉原因，别的「撤回」恢复可点；错误写在上方状态区
          setRevokingDecision(null);
          setRevokeReason("");
          setRevokeError(null);
          setError(message);
        } else {
          // 这条裁决还在（如原因不合格、网络出错）：表单留着、原因不丢
          setRevokeError(message);
        }
        return;
      }
      setRevokingDecision(null);
      setRevokeReason("");
      setRevokeError(null);
      const pair = orgPairPhraseZh({
        pairKey: d.pairKey,
        importerName: typeof out.json.importerName === "string" ? out.json.importerName : d.importerName,
        winnerName: typeof out.json.winnerName === "string" ? out.json.winnerName : d.winnerName,
      });
      await load(query);
      setNotice(out.json.revokedDecision === "REJECTED" ? ORG_ALIAS_TEXT.revokedRejected(pair) : ORG_ALIAS_TEXT.revokedConfirmed(pair));
    } finally {
      setBusy(false);
    }
  };

  if (!orgId) {
    if (current.loading) return <p className="text-sm text-[var(--muted)]">{ORG_ALIAS_TEXT.reading}</p>;
    return <p className="text-sm text-[var(--muted)]">{current.ambiguous ? ORG_ALIAS_TEXT.ambiguousOrg : ORG_ALIAS_TEXT.noOrg}</p>;
  }
  if (state.kind === "loading") return <p className="text-sm text-[var(--muted)]">{ORG_ALIAS_TEXT.reading}</p>;
  if (state.kind === "blocked") {
    return (
      <div className="space-y-1 text-sm text-[var(--muted)]" data-testid="org-aliases-blocked">
        <p>{state.messageZh}</p>
        {state.hintZh ? <p>{state.hintZh}</p> : null}
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="space-y-2 text-sm text-[var(--muted)]">
        <p>{ORG_ALIAS_TEXT.unreadable}</p>
        <button type="button" className={btn} disabled={reading} onClick={() => void load(query)}>
          {ORG_ALIAS_TEXT.retry}
        </button>
      </div>
    );
  }
  const d0 = state.data;
  const totals = orgDecisionTotalsZh(d0);
  // 只有标点或空白的关键字不算筛选（接口也不筛）
  const filtering = query.decision !== "ALL" || orgAliasKeywordOf(query.keyword) !== "";
  const lastPage = Math.max(1, Math.ceil(d0.total / d0.pageSize));

  return (
    <section ref={topRef} className="space-y-3 text-sm" data-testid="org-import-lead-aliases">
      <h2 className="text-base font-medium">{ORG_ALIAS_TEXT.heading(d0.orgName || "本组织")}</h2>
      <p className="text-[var(--muted)]">{ORG_ALIAS_TEXT.intro}</p>
      {totals ? <p className="font-medium">{totals}</p> : null}

      <form
        className="flex flex-wrap items-end gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          changeQuery({ page: 1, decision: query.decision, keyword: keywordInput });
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-[var(--muted)]">结论</span>
          <select
            className="rounded border border-border bg-transparent px-2 py-1"
            value={query.decision}
            disabled={locked}
            onChange={(e) => changeQuery({ page: 1, decision: e.target.value as Decision, keyword: keywordInput })}
          >
            <option value="ALL">全部</option>
            <option value="CONFIRMED">{IMPORT_LEADS_UI.decidedConfirmed}</option>
            <option value="REJECTED">{IMPORT_LEADS_UI.decidedRejected}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[var(--muted)]">名称包含</span>
          <input className="rounded border border-border bg-transparent px-2 py-1" maxLength={ORG_ALIAS_KEYWORD_MAX} value={keywordInput} onChange={(e) => setKeywordInput(e.target.value)} placeholder="进口商或中标者的名称" />
        </label>
        <button type="submit" className={btn} disabled={locked}>
          筛选
        </button>
        {filtering || keywordInput ? (
          <button
            type="button"
            className={btn}
            disabled={locked}
            onClick={() => {
              setKeywordInput("");
              changeQuery({ page: 1, decision: "ALL", keyword: "" });
            }}
          >
            {ORG_ALIAS_TEXT.clearFilter}
          </button>
        ) : null}
      </form>

      {reading ? <p className="text-xs text-[var(--muted)]" role="status">{ORG_ALIAS_TEXT.reading}</p> : null}
      {filtering ? <p className="text-xs text-[var(--muted)]">{ORG_ALIAS_TEXT.filteredCount(d0.total)}</p> : null}
      {notice ? (
        <p ref={noticeRef} tabIndex={-1} className="rounded-md border border-border px-3 py-2" role="status">
          {notice}
        </p>
      ) : null}
      {error ? <p className="text-danger" role="alert">{error}</p> : null}

      {d0.decisions.length === 0 ? (
        <p className="text-[var(--muted)]">{filtering ? ORG_ALIAS_TEXT.emptyFiltered : ORG_ALIAS_TEXT.empty}</p>
      ) : (
        <ul className="divide-y divide-border/50 text-xs">
          {d0.decisions.map((d) => {
            const pair = orgPairPhraseZh(d);
            const counterId = `org-revoke-count-${d.decisionId}`;
            return (
              <li key={d.decisionId} className="flex flex-wrap items-start gap-2 py-2">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p>{orgDecisionLineZh(d)}</p>
                  {d.decidedInProject ? (
                    <Link href={`/projects/${encodeURIComponent(d.decidedInProject.id)}?tab=intel`} className="text-accent underline-offset-2 hover:underline">
                      {ORG_ALIAS_TEXT.decidedIn(d.decidedInProject.name)}
                    </Link>
                  ) : null}
                </div>
                {revokingDecision !== d.decisionId ? (
                  <div className="ml-auto flex shrink-0 gap-2">
                    <button
                      type="button"
                      id={`org-revoke-${d.decisionId}`}
                      disabled={locked || openRevoke !== null}
                      onClick={() => {
                        setRevokingDecision(d.decisionId);
                        setRevokeReason("");
                        setRevokeError(null);
                      }}
                      className={btn}
                      aria-label={`撤回${pair}${d.decision === "CONFIRMED" ? "是同一家的确认" : "不是同一家的否决"}`}
                    >
                      {IMPORT_LEADS_UI.revokeButton}
                    </button>
                  </div>
                ) : (
                  <div
                    className="w-full space-y-1 rounded-lg border border-border p-2"
                    data-testid="org-revoke-form"
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && !busy) cancelRevoke(d.decisionId);
                    }}
                  >
                    <p>{d.decision === "CONFIRMED" ? ORG_ALIAS_TEXT.confirmRevokeConfirmed(pair) : ORG_ALIAS_TEXT.confirmRevokeRejected(pair)}</p>
                    <label className="block">
                      <span className="text-[var(--muted)]">{IMPORT_LEADS_UI.revokeReasonLabel}</span>
                      <textarea
                        autoFocus
                        className="mt-1 w-full rounded border border-border bg-transparent px-2 py-1"
                        rows={2}
                        maxLength={IMPORT_LEAD_REVOKE_REASON_MAX}
                        aria-describedby={counterId}
                        placeholder={d.decision === "CONFIRMED" ? IMPORT_LEADS_UI.revokeReasonPlaceholder : ORG_ALIAS_TEXT.revokeRejectedPlaceholder}
                        value={revokeReason}
                        onChange={(e) => {
                          setRevokeReason(e.target.value);
                          setRevokeError(null);
                        }}
                      />
                    </label>
                    <p id={counterId} className="text-[var(--muted)]">
                      {revokeReason.length}/{IMPORT_LEAD_REVOKE_REASON_MAX}
                    </p>
                    {revokeError ? <p className="text-danger" role="alert">{revokeError}</p> : null}
                    <div className="flex gap-2">
                      <button type="button" disabled={locked || !revokeReason.trim()} onClick={() => revoke(d)} className="rounded-md bg-danger px-2 py-1 text-white disabled:opacity-50">
                        {busy ? IMPORT_LEADS_UI.revoking : IMPORT_LEADS_UI.revokeSubmit}
                      </button>
                      <button type="button" disabled={busy} onClick={() => cancelRevoke(d.decisionId)} className={btn}>
                        {IMPORT_LEADS_UI.revokeCancel}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {d0.total > d0.pageSize ? (
        <div className="flex items-center gap-3 text-xs">
          <button type="button" className={btn} disabled={locked || query.page <= 1} onClick={() => changeQuery({ ...query, page: Math.max(1, query.page - 1) }, true)}>
            上一页
          </button>
          <span className="text-[var(--muted)]">
            第 {d0.page} / {lastPage} 页（共 {d0.total} 对）
          </span>
          <button type="button" className={btn} disabled={locked || !d0.hasMore} onClick={() => changeQuery({ ...query, page: query.page + 1 }, true)}>
            下一页
          </button>
        </div>
      ) : null}
    </section>
  );
}
