"use client";

/**
 * BIDPAGE-5「AI 建议毛利率」（openspec change quote-margin-advice-market，design D6 / D9）
 *
 * 挂在逐行 / 总价编辑器「目标毛利率」输入框后面：人点了才请求（不自动触发）；结果面板写品类、建议值、区间、把握程度、
 * 理由、考虑因素、出处链接、用到的市场依据与检索情况；「采用」写进报价的目标毛利率（服务端按修改时间核对）。
 * - MarginAdvicePanel：纯展示，按状态出画面（渲染测试逐个状态渲染）；
 * - MarginAdvice：管状态与请求。只在能改、报价没锁定时出现；编辑器以「报价 id + 修改时间」为 key，保存或换报价后旧建议收起。
 * 这里不算数：建议值、区间、把握程度都是服务端整理好的。
 */
import { useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { MARGIN_ADVICE_TEXT, isHttpUrl, marginAdviceBlockZh, type MarginAdoptResult, type MarginAdviceResponse, type MarginAdviceView } from "@/lib/bid-page-v2/margin-advice/contract";

export type MarginAdviceState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; messageZh: string }
  | { kind: "result"; advice: MarginAdviceView; adopting: boolean; adoptErrorZh: string | null };

const btnCls = "rounded border border-border px-2 py-0.5 text-xs disabled:opacity-40";

export function MarginAdvicePanel(props: { state: MarginAdviceState; blockZh: string | null; dirty: boolean; adoptedNoticeZh?: string | null; onAsk: () => void; onAdopt: () => void; onDismiss: () => void }) {
  const { state, blockZh } = props;
  const loading = state.kind === "loading";
  return (
    <>
      <button type="button" className={btnCls} data-testid="margin-advice-ask" disabled={!!blockZh || loading} onClick={props.onAsk}>
        {MARGIN_ADVICE_TEXT.button}
      </button>
      {loading ? (
        <span className="text-xs text-muted" data-testid="margin-advice-loading">
          {MARGIN_ADVICE_TEXT.loading}
        </span>
      ) : blockZh && state.kind !== "result" ? (
        <span className="text-xs text-muted" data-testid="margin-advice-block">
          {blockZh}
        </span>
      ) : null}
      {props.adoptedNoticeZh && state.kind === "idle" ? (
        <span className="text-xs text-emerald-700" data-testid="margin-advice-adopted">
          {props.adoptedNoticeZh}
        </span>
      ) : null}
      {state.kind === "error" ? (
        <div className="basis-full text-xs text-red-700" data-testid="margin-advice-error">
          {state.messageZh}
        </div>
      ) : null}
      {state.kind === "result" ? <AdviceResult advice={state.advice} adopting={state.adopting} adoptErrorZh={state.adoptErrorZh} dirty={props.dirty} onAdopt={props.onAdopt} onDismiss={props.onDismiss} /> : null}
    </>
  );
}

function AdviceResult({ advice: a, adopting, adoptErrorZh, dirty, onAdopt, onDismiss }: { advice: MarginAdviceView; adopting: boolean; adoptErrorZh: string | null; dirty: boolean; onAdopt: () => void; onDismiss: () => void }) {
  const H = MARGIN_ADVICE_TEXT.headings;
  const sources = a.sources.filter((s) => isHttpUrl(s.url));
  return (
    <div className="basis-full space-y-1 rounded border border-border/60 bg-card-bg px-3 py-2 text-xs" data-testid="margin-advice-result">
      <div className="text-sm" data-testid="margin-advice-headline">
        品类：{a.categoryZh} · 建议目标毛利率 {a.marginPct}%{a.low < a.high ? `（区间 ${a.low}% – ${a.high}%）` : ""} · 把握程度：{a.confidenceZh}
      </div>
      {a.noEvidenceNoteZh ? (
        <div className="text-amber-700" data-testid="margin-advice-no-evidence">
          {a.noEvidenceNoteZh}
        </div>
      ) : null}
      {a.clampedNoteZh ? <div className="text-muted" data-testid="margin-advice-clamped">{a.clampedNoteZh}</div> : null}
      {a.scrubbedNoteZh ? <div className="text-muted" data-testid="margin-advice-scrubbed">{a.scrubbedNoteZh}</div> : null}
      <div data-testid="margin-advice-rationale">
        <span className="text-muted">{H.reason}：</span>
        {a.rationaleZh}
      </div>
      {a.considerations.length ? (
        <div data-testid="margin-advice-considerations">
          <span className="text-muted">{H.considerations}：</span>
          <ul className="list-disc pl-5">
            {a.considerations.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {sources.length ? (
        <div data-testid="margin-advice-sources">
          <span className="text-muted">{H.sources}：</span>
          <ul className="list-disc pl-5">
            {sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline">
                  {s.title || s.url}
                </a>
                {s.counted ? null : <span className="text-muted">（{MARGIN_ADVICE_TEXT.sourceNoPrice}）</span>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {a.evidence.length ? (
        <div data-testid="margin-advice-evidence">
          <span className="text-muted">{H.evidence}：</span>
          <ul className="list-disc pl-5">
            {a.evidence.map((e, i) => (
              <li key={i}>
                {e.kindZh}：{e.textZh}
                {e.url && isHttpUrl(e.url) ? (
                  <>
                    {" "}
                    <a href={e.url} target="_blank" rel="noopener noreferrer" className="underline">
                      来源
                    </a>
                  </>
                ) : null}
                {e.counted ? null : <span className="text-muted">（{MARGIN_ADVICE_TEXT.notCounted}）</span>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="text-muted" data-testid="margin-advice-search">
        {H.search}：{a.search.noteZh}
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" className={btnCls} data-testid="margin-advice-adopt" disabled={dirty || adopting} onClick={onAdopt}>
          {MARGIN_ADVICE_TEXT.adopt}
        </button>
        <button type="button" className={btnCls} data-testid="margin-advice-dismiss" disabled={adopting} onClick={onDismiss}>
          {MARGIN_ADVICE_TEXT.dismiss}
        </button>
        {dirty ? <span className="text-muted">{MARGIN_ADVICE_TEXT.adoptDirty}</span> : null}
        {adoptErrorZh ? (
          <span className="text-red-700" data-testid="margin-advice-adopt-error">
            {adoptErrorZh}
          </span>
        ) : null}
      </div>
    </div>
  );
}

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await apiFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

export type MarginAdviceProps = {
  /** 刚采用过时 QuoteStep 传下来的「已采用 AI 建议 X%」（只在修改时间没再变时有） */
  adoptedNoticeZh?: string | null;
  projectId: string;
  quote: { id: string; updatedAt: string; frozen: boolean };
  canEdit: boolean;
  dirty: boolean;
  computedOk: boolean;
  /** 编辑器上显示的引擎成本合计 */
  costTotal: number | null;
  onAdopted: (r: MarginAdoptResult) => void;
};

export function MarginAdvice(props: MarginAdviceProps) {
  const [state, setState] = useState<MarginAdviceState>({ kind: "idle" });
  if (!props.canEdit || props.quote.frozen) return null;
  const base = `/api/projects/${encodeURIComponent(props.projectId)}/bid-page/quotes/${encodeURIComponent(props.quote.id)}/margin-advice`;
  const blockZh = marginAdviceBlockZh({ dirty: props.dirty, computedOk: props.computedOk, costTotal: props.costTotal });

  const ask = async () => {
    setState({ kind: "loading" });
    try {
      const { ok, data } = await postJson(base, { baseUpdatedAt: props.quote.updatedAt });
      if (!ok) return setState({ kind: "error", messageZh: typeof data.error === "string" ? data.error : MARGIN_ADVICE_TEXT.modelDown });
      setState({ kind: "result", advice: (data as unknown as MarginAdviceResponse).advice, adopting: false, adoptErrorZh: null });
    } catch {
      setState({ kind: "error", messageZh: MARGIN_ADVICE_TEXT.network });
    }
  };
  const adopt = async () => {
    if (state.kind !== "result") return;
    const cur = state;
    setState({ ...cur, adopting: true, adoptErrorZh: null });
    try {
      const { ok, data } = await postJson(`${base}/adopt`, { baseUpdatedAt: props.quote.updatedAt, marginPct: cur.advice.marginPct });
      if (!ok) return setState({ ...cur, adopting: false, adoptErrorZh: typeof data.error === "string" ? data.error : MARGIN_ADVICE_TEXT.adoptFailed });
      props.onAdopted(data as unknown as MarginAdoptResult);
    } catch {
      setState({ ...cur, adopting: false, adoptErrorZh: MARGIN_ADVICE_TEXT.adoptFailed });
    }
  };
  return <MarginAdvicePanel state={state} blockZh={blockZh} dirty={props.dirty} adoptedNoticeZh={props.adoptedNoticeZh ?? null} onAsk={() => void ask()} onAdopt={() => void adopt()} onDismiss={() => setState({ kind: "idle" })} />;
}
