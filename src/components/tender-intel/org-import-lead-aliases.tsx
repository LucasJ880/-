"use client";

/**
 * CHAIN-3e 组织级的「是不是同一家」全部裁决（只限组织管理员）。
 * 列出本组织现在有效的全部裁决（确认与否决），可按结论与名称筛选、翻页；撤回与项目面板同一组文字、同一规则
 * （先写后果再要原因、必填最多 200 字、按裁决标识开表单、409 后重新读）。
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-fetch";
import { useCurrentOrgId } from "@/lib/hooks/use-current-org-id";
import {
  IMPORT_LEAD_REVOKE_REASON_MAX,
  IMPORT_LEADS_TEXT,
  ORG_ALIAS_KEYWORD_MAX,
  ORG_ALIAS_TEXT,
  orgDecisionLineZh,
  orgDecisionTotalsZh,
  type OrgDecidedPairView,
  type OrgDecisionsPage,
} from "@/lib/tender-import-leads/aggregate-pure";
import { IMPORT_LEADS_UI } from "@/components/tender-intel/import-leads-panel";

type Decision = "ALL" | "CONFIRMED" | "REJECTED";
type LoadState = { kind: "loading" } | { kind: "ok"; data: OrgDecisionsPage } | { kind: "blocked"; messageZh: string } | { kind: "error" };

const btn = "rounded border border-border px-2.5 py-1 text-xs hover:bg-muted/30 disabled:opacity-50";
const AMBIGUOUS_ORG = "您属于多个组织，请先在组织切换器中选择当前组织。";

export function OrgImportLeadAliases() {
  const { orgId, ambiguous } = useCurrentOrgId();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [decision, setDecision] = useState<Decision>("ALL");
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [revokingDecision, setRevokingDecision] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<OrgDecisionsPage | null> => {
    if (!orgId) return null;
    const qs = new URLSearchParams({ page: String(page), decision });
    if (keyword.trim()) qs.set("q", keyword.trim());
    try {
      const res = await apiFetch(`/api/organizations/${encodeURIComponent(orgId)}/import-lead-aliases?${qs.toString()}`);
      const json = (await res.json().catch(() => ({}))) as Partial<OrgDecisionsPage> & { error?: string; code?: string };
      if (res.status === 403 || res.status === 404) {
        setState({ kind: "blocked", messageZh: json.code === "NOT_ENABLED" ? ORG_ALIAS_TEXT.notEnabled : json.code === "NOT_ORG_ADMIN" ? ORG_ALIAS_TEXT.notOrgAdmin : json.error || ORG_ALIAS_TEXT.orgNotFound });
        return null;
      }
      if (!res.ok || !Array.isArray(json.decisions)) {
        setState({ kind: "error" });
        return null;
      }
      const data = json as OrgDecisionsPage;
      setState({ kind: "ok", data });
      return data;
    } catch {
      setState({ kind: "error" });
      return null;
    }
  }, [orgId, page, decision, keyword]);

  useEffect(() => {
    void load();
  }, [load]);
  // 撤回了这一页最后一对：回到上一页
  useEffect(() => {
    if (state.kind === "ok" && state.data.decisions.length === 0 && page > 1) setPage((p) => Math.max(1, p - 1));
  }, [state, page]);

  const data = state.kind === "ok" ? state.data : null;
  // 撤回表单只在那条裁决还在这一页时算开着（否则别的「撤回」一直灰着）
  const openRevoke = revokingDecision !== null && !!data?.decisions.some((x) => x.decisionId === revokingDecision) ? revokingDecision : null;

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
        const fresh = await load();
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
      const importer = typeof out.json.importerName === "string" ? out.json.importerName : d.importerName;
      const winner = typeof out.json.winnerName === "string" ? out.json.winnerName : d.winnerName;
      setNotice(out.json.revokedDecision === "REJECTED" ? IMPORT_LEADS_TEXT.revokedRejected(importer, winner) : IMPORT_LEADS_TEXT.revokedConfirmed(importer, winner));
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (ambiguous) return <p className="text-sm text-[var(--muted)]">{AMBIGUOUS_ORG}</p>;
  if (state.kind === "loading") return <p className="text-sm text-[var(--muted)]">正在读取…</p>;
  if (state.kind === "blocked") return <p className="text-sm text-[var(--muted)]" data-testid="org-aliases-blocked">{state.messageZh}</p>;
  if (state.kind === "error") return <p className="text-sm text-[var(--muted)]">{ORG_ALIAS_TEXT.unreadable}</p>;
  const d0 = state.data;
  const totals = orgDecisionTotalsZh(d0);
  const filtered = decision !== "ALL" || keyword.trim() !== "";
  const lastPage = Math.max(1, Math.ceil(d0.total / d0.pageSize));

  return (
    <section className="space-y-3 text-sm" data-testid="org-import-lead-aliases">
      <p className="text-[var(--muted)]">{ORG_ALIAS_TEXT.intro}</p>
      {totals ? <p className="font-medium">{totals}</p> : null}

      <form
        className="flex flex-wrap items-end gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setKeyword(keywordInput);
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-[var(--muted)]">结论</span>
          <select
            className="rounded border border-border bg-transparent px-2 py-1"
            value={decision}
            onChange={(e) => {
              setPage(1);
              setDecision(e.target.value as Decision);
            }}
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
        <button type="submit" className={btn}>
          筛选
        </button>
      </form>

      {notice ? <p className="rounded-md border border-border px-3 py-2" role="status">{notice}</p> : null}
      {error ? <p className="text-danger" role="alert">{error}</p> : null}

      {d0.decisions.length === 0 ? (
        <p className="text-[var(--muted)]">{filtered ? ORG_ALIAS_TEXT.emptyFiltered : ORG_ALIAS_TEXT.empty}</p>
      ) : (
        <ul className="divide-y divide-border/50 text-xs">
          {d0.decisions.map((d) => (
            <li key={d.decisionId} className="flex flex-wrap items-center gap-2 py-2">
              <span>{orgDecisionLineZh(d)}</span>
              {d.decidedInProject ? (
                <Link href={`/projects/${encodeURIComponent(d.decidedInProject.id)}`} className="text-accent underline-offset-2 hover:underline">
                  {ORG_ALIAS_TEXT.decidedIn(d.decidedInProject.name)}
                </Link>
              ) : null}
              {revokingDecision !== d.decisionId ? (
                <button
                  type="button"
                  id={`org-revoke-${d.decisionId}`}
                  disabled={busy || openRevoke !== null}
                  onClick={() => {
                    setRevokingDecision(d.decisionId);
                    setRevokeReason("");
                    setRevokeError(null);
                  }}
                  className={btn}
                  aria-label={`撤回「${d.importerName}」和「${d.winnerName}」${d.decision === "CONFIRMED" ? "是同一家的确认" : "不是同一家的否决"}`}
                >
                  {IMPORT_LEADS_UI.revokeButton}
                </button>
              ) : (
                <div className="w-full space-y-1 rounded-lg border border-border p-2" data-testid="org-revoke-form">
                  <p>{d.decision === "CONFIRMED" ? IMPORT_LEADS_UI.confirmRevokeConfirmed(d.importerName, d.winnerName) : IMPORT_LEADS_UI.confirmRevokeRejected(d.importerName, d.winnerName)}</p>
                  <label className="block">
                    <span className="text-[var(--muted)]">{IMPORT_LEADS_UI.revokeReasonLabel}</span>
                    <textarea
                      autoFocus
                      className="mt-1 w-full rounded border border-border bg-transparent px-2 py-1"
                      rows={2}
                      maxLength={IMPORT_LEAD_REVOKE_REASON_MAX}
                      placeholder={IMPORT_LEADS_UI.revokeReasonPlaceholder}
                      value={revokeReason}
                      onChange={(e) => {
                        setRevokeReason(e.target.value);
                        setRevokeError(null);
                      }}
                    />
                  </label>
                  <p className="text-[var(--muted)]">{revokeReason.length}/{IMPORT_LEAD_REVOKE_REASON_MAX}</p>
                  {revokeError ? <p className="text-danger" role="alert">{revokeError}</p> : null}
                  <div className="flex gap-2">
                    <button type="button" disabled={busy || !revokeReason.trim()} onClick={() => revoke(d)} className="rounded-md bg-danger px-2 py-1 text-white disabled:opacity-50">
                      {busy ? IMPORT_LEADS_UI.revoking : IMPORT_LEADS_UI.revokeSubmit}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const id = d.decisionId;
                        setRevokingDecision(null);
                        setRevokeError(null);
                        // 收起后把焦点放回这一对的「撤回」
                        setTimeout(() => document.getElementById(`org-revoke-${id}`)?.focus(), 0);
                      }}
                      className={btn}
                    >
                      {IMPORT_LEADS_UI.revokeCancel}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {d0.total > d0.pageSize ? (
        <div className="flex items-center gap-3 text-xs">
          <button type="button" className={btn} disabled={busy || d0.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            上一页
          </button>
          <span className="text-[var(--muted)]">
            第 {d0.page} / {lastPage} 页（共 {d0.total} 对）
          </span>
          <button type="button" className={btn} disabled={busy || !d0.hasMore} onClick={() => setPage((p) => p + 1)}>
            下一页
          </button>
        </div>
      ) : null}
    </section>
  );
}
