"use client";

/**
 * BIDPAGE-7 新页面第 ③ 步「出文件」（openspec change bid-page-documents-step，design D1–D5）
 *
 * - 三组七行：交给招标方（投标文件起草、澄清问题清单、按招标方价格表导出）/ 发给供应商（供应商询价单）/
 *   内部用（分析师备忘录、内部项目分析、同事任务单）。每行名称、一句话用途、上次生成时间与按钮。
 * - 生成走既有接口，请求与改版前「一键生成文档」菜单相同；一次只生成一份；成功后重新读列表并请求一次页面汇总。
 * - 金额门（汇总接口的「能看金额」）：内部项目分析与给客户的报价单只给看得到金额的人；价格表导出用 ② 报来的同一份可用性。
 *   这只决定新页面显示什么，生成接口与列表接口的口径不变（design D4）。
 * - 改版前的菜单不改、不在这里挂（开关关着时改版前的页面不变）。
 *
 * 页面上的逻辑放在 `@/lib/bid-page-v2/documents/contract` 的纯函数里（测试只能做服务端静态渲染）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, ExternalLink, FileText, Loader2, Lock } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { BidDraftGateNotes, type BidDraftGates } from "@/components/tender/bid-draft-card";
import type { ProjectPdfDocType } from "@/lib/bid-workflow/pdf-doc-types";
import {
  DOCUMENTS_TEXT,
  DOC_GROUPS,
  DOC_GROUP_TITLES_ZH,
  DOC_ROWS,
  bidDraftGatesZh,
  docUrlOf,
  downloadHrefOf,
  downloadNameOf,
  historyLineZh,
  historyTagZh,
  historyTitleZh,
  isRetiredDocType,
  lastGeneratedZh,
  layoutDocuments,
  loadGeneratedDocs,
  priceVersionZh,
  generateThenRefresh,
  type DocRowDef,
  type DocRowKey,
  type GeneratedDoc,
  type PriceExportState,
} from "@/lib/bid-page-v2/documents/contract";
import { cn } from "@/lib/utils";
import { exportHrefOf } from "./quote-step";

type ListState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; docs: GeneratedDoc[] };
type RowMessage = { tone: "error" | "notice"; text: string };

export type DocumentsStepProps = {
  projectId: string;
  /** 汇总接口标明能看金额 */
  canViewAmounts: boolean;
  /** ② 的报价列表报来的价格表导出状态（看不到金额的人不挂 ②，不看这一项） */
  priceExport: PriceExportState;
  /** 生成成功后请求一次页面汇总 */
  onChanged?: () => void;
  /** 只给服务端静态渲染的测试用：首屏就带着这些（页面不传，首屏是「正在读取文件列表…」，挂载后自己取） */
  initial?: {
    docs?: GeneratedDoc[] | "error";
    gates?: BidDraftGates;
    busy?: ProjectPdfDocType;
    progressZh?: string;
    messages?: Partial<Record<DocRowKey, RowMessage>>;
  };
};

export function DocumentsStep({ projectId, canViewAmounts, priceExport, onChanged, initial }: DocumentsStepProps) {
  const [list, setList] = useState<ListState>(() =>
    initial?.docs === "error" ? { kind: "error" } : initial?.docs ? { kind: "ready", docs: initial.docs } : { kind: "loading" },
  );
  const [gates, setGates] = useState<BidDraftGates | undefined>(initial?.gates);
  const [busy, setBusy] = useState<ProjectPdfDocType | null>(initial?.busy ?? null);
  const [progressZh, setProgressZh] = useState<string | null>(initial?.progressZh ?? null);
  const [messages, setMessages] = useState<Partial<Record<DocRowKey, RowMessage>>>(initial?.messages ?? {});
  // 生成要好几分钟（多轮）：结束时用最新的回调，不用点按钮那一刻的
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);

  // 读文件列表，并重读投标文件起草的两条提醒（与改版前菜单一样：挂上时、生成成功后、重试时都读；开关关着时接口不给 gates）
  const reload = useCallback(async () => {
    const [docs] = await Promise.all([
      loadGeneratedDocs(projectId, apiFetch),
      apiFetch(`/api/projects/${encodeURIComponent(projectId)}/bid-draft`)
        .then((r) => (r.ok ? r.json() : null))
        .then((b: { gates?: BidDraftGates } | null) => setGates(b?.gates))
        .catch(() => setGates(undefined)),
    ]);
    setList(docs ? { kind: "ready", docs } : { kind: "error" });
  }, [projectId]);

  // 测试带着首屏数据时不再取数（页面不传 initial）
  const hasInitial = useRef(!!initial?.docs);
  useEffect(() => {
    if (hasInitial.current) return;
    void reload();
  }, [reload]);

  const generate = useCallback(
    async (docType: ProjectPdfDocType) => {
      setBusy(docType);
      setProgressZh(null);
      setMessages({});
      const outcome = await generateThenRefresh({ projectId, docType, fetchImpl: apiFetch, onProgress: setProgressZh, reload, onChanged: () => onChangedRef.current?.() });
      setMessages(outcome.ok ? (outcome.notice ? { [docType]: { tone: "notice", text: outcome.notice } } : {}) : { [docType]: { tone: "error", text: outcome.messageZh } });
      setBusy(null);
      setProgressZh(null);
    },
    [projectId, reload],
  );

  if (list.kind === "loading") return <p className="text-xs text-muted" data-testid="documents-loading">{DOCUMENTS_TEXT.loadingList}</p>;
  if (list.kind === "error") {
    return (
      <p className="flex items-center gap-2 text-xs text-red-600" role="alert" data-testid="documents-list-error">
        {DOCUMENTS_TEXT.listError}
        <button type="button" className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted/20" onClick={() => { setList({ kind: "loading" }); void reload(); }} data-testid="documents-retry">
          {DOCUMENTS_TEXT.retry}
        </button>
      </p>
    );
  }

  const layout = layoutDocuments(list.docs, { canViewAmounts });
  return (
    <div className="space-y-5" data-testid="documents-step">
      {DOC_GROUPS.map((group) => (
        <section key={group} data-testid={`documents-group-${group}`}>
          <h3 className="mb-1 text-xs font-semibold text-muted">{DOC_GROUP_TITLES_ZH[group]}</h3>
          <ul className="divide-y divide-border/60 rounded-xl border border-border/60">
            {DOC_ROWS.filter((r) => r.group === group).map((row) => (
              <DocRow
                key={row.key}
                projectId={projectId}
                row={row}
                latest={row.key === "price_schedule" ? null : (layout.latest[row.key] ?? null)}
                canViewAmounts={canViewAmounts}
                priceExport={priceExport}
                busy={busy}
                progressZh={busy === row.key ? progressZh : null}
                message={messages[row.key] ?? null}
                gates={row.key === "bid_draft" ? bidDraftGatesZh(gates) : undefined}
                onGenerate={generate}
              />
            ))}
          </ul>
        </section>
      ))}
      {layout.history.length > 0 ? <HistoryList docs={layout.history} /> : null}
    </div>
  );
}

const btnPlain = "inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-xs hover:bg-muted/20 disabled:cursor-not-allowed disabled:opacity-60";
const btnMain = "inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-xs text-[color:var(--on-accent)] hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60";

export function DocRow(props: {
  projectId: string;
  row: DocRowDef;
  latest: GeneratedDoc | null;
  canViewAmounts: boolean;
  priceExport: PriceExportState;
  busy: ProjectPdfDocType | null;
  progressZh: string | null;
  message: RowMessage | null;
  gates?: BidDraftGates;
  onGenerate: (docType: ProjectPdfDocType) => void;
}) {
  const { row, latest, canViewAmounts, busy } = props;
  const locked = row.key === "internal_analysis" && !canViewAmounts;
  const isPrice = row.key === "price_schedule";
  // 价格表一行的时间一栏只在能导出时写（看不到金额、未开通、读取中、出错时不写）
  const priceExportable = isPrice && canViewAmounts && props.priceExport.kind === "ready" && props.priceExport.availability.available;
  const time = isPrice ? (priceExportable ? DOCUMENTS_TEXT.priceTime : null) : locked ? null : lastGeneratedZh(latest);
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3" data-testid={`documents-row-${row.key}`}>
      <div className="min-w-[12rem] flex-1">
        <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <FileText size={14} className="shrink-0 text-accent" />
          <span data-testid="documents-row-name">{row.nameZh}</span>
        </div>
        <p className="mt-0.5 text-xs leading-5 text-muted" data-testid="documents-row-purpose">{row.purposeZh}</p>
        {time ? (
          <p className="mt-0.5 text-[11px] text-muted" data-testid="documents-row-time">
            {time}
            {latest?.stale && !isPrice ? <span className="ml-1.5 text-amber-600" data-testid="documents-row-stale">{DOCUMENTS_TEXT.staleLatest}</span> : null}
          </p>
        ) : null}
        {latest?.restricted && !isPrice && !locked ? (
          <p className="mt-1 flex items-start gap-1.5 text-xs leading-5 text-muted" data-testid="documents-row-restricted">
            <Lock size={12} className="mt-1 shrink-0" />
            {DOCUMENTS_TEXT.restrictedRow}
          </p>
        ) : null}
        {props.gates ? <BidDraftGateNotes gates={props.gates} /> : null}
        {props.progressZh ? (
          <p className="mt-1 text-[11px] text-accent" data-testid="documents-row-progress">
            {props.progressZh}
            {DOCUMENTS_TEXT.progressSuffix}
          </p>
        ) : null}
        {props.message ? (
          <p
            role={props.message.tone === "error" ? "alert" : "status"}
            className={cn("mt-1 text-xs leading-relaxed", props.message.tone === "error" ? "text-red-600" : "text-amber-700")}
            data-testid={props.message.tone === "error" ? "documents-row-error" : "documents-row-notice"}
          >
            {props.message.text}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2" data-testid="documents-row-actions">
        {isPrice ? (
          <PriceActions projectId={props.projectId} canViewAmounts={canViewAmounts} state={props.priceExport} />
        ) : locked ? (
          <LockedNote text={DOCUMENTS_TEXT.internalLocked} testId="documents-internal-locked" />
        ) : (
          <FileActions docType={row.key as ProjectPdfDocType} latest={latest} busy={busy} onGenerate={props.onGenerate} />
        )}
      </div>
    </li>
  );
}

function FileActions({ docType, latest, busy, onGenerate }: { docType: ProjectPdfDocType; latest: GeneratedDoc | null; busy: ProjectPdfDocType | null; onGenerate: (t: ProjectPdfDocType) => void }) {
  const url = latest ? docUrlOf(latest) : null;
  const mine = busy === docType;
  return (
    <>
      <button type="button" className={latest ? btnPlain : btnMain} disabled={!!busy} onClick={() => onGenerate(docType)} data-testid="documents-generate">
        {mine ? <Loader2 size={12} className="animate-spin" /> : null}
        {mine ? DOCUMENTS_TEXT.generating : latest ? DOCUMENTS_TEXT.regenerate : DOCUMENTS_TEXT.generate}
      </button>
      {latest && url && !latest.restricted ? <OpenDownload url={url} doc={latest} /> : null}
    </>
  );
}

function OpenDownload({ url, doc }: { url: string; doc: GeneratedDoc }) {
  return (
    <>
      <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-accent hover:underline" data-testid="documents-open">
        <ExternalLink size={12} />
        {DOCUMENTS_TEXT.open}
      </a>
      <a href={downloadHrefOf(url, downloadNameOf(doc))} className="inline-flex items-center gap-1 text-xs text-accent hover:underline" data-testid="documents-download">
        <Download size={12} />
        {DOCUMENTS_TEXT.download}
      </a>
    </>
  );
}

export function PriceActions({ projectId, canViewAmounts, state }: { projectId: string; canViewAmounts: boolean; state: PriceExportState }) {
  if (!canViewAmounts) return <LockedNote text={DOCUMENTS_TEXT.priceHidden} testId="documents-price-hidden" />;
  if (state.kind === "loading") return <span className="text-xs text-muted" data-testid="documents-price-loading">{DOCUMENTS_TEXT.priceLoading}</span>;
  if (state.kind === "disabled") return <span className="text-xs text-muted" data-testid="documents-price-disabled">{DOCUMENTS_TEXT.priceDisabled}</span>;
  if (state.kind === "error") return <span className="text-xs text-muted" data-testid="documents-price-error">{DOCUMENTS_TEXT.priceError}</span>;
  const a = state.availability;
  if (a.available) {
    return (
      <>
        <span className="text-xs text-muted" data-testid="documents-price-version">{priceVersionZh(a.version)}</span>
        <a className={btnMain} href={exportHrefOf(projectId, a.quoteId)} download data-testid="documents-price-export">
          <Download size={12} />
          {DOCUMENTS_TEXT.priceExport}
        </a>
      </>
    );
  }
  return (
    <>
      <span className="max-w-[22rem] text-right text-xs leading-5 text-muted" data-testid="documents-price-reason">
        {a.reasonZh}
        {DOCUMENTS_TEXT.priceWhere}
      </span>
      <button type="button" disabled className={btnPlain} data-testid="documents-price-export-disabled">
        {DOCUMENTS_TEXT.priceExport}
      </button>
    </>
  );
}

/** 看得到金额、但没有项目编辑权限的人：③ 只放价格表导出这一行（文件列表接口要写权限，不读列表；导出接口只看内部成本权限） */
export function PriceExportOnly({ projectId, priceExport }: { projectId: string; priceExport: PriceExportState }) {
  const row = DOC_ROWS.find((r) => r.key === "price_schedule")!;
  return (
    <section data-testid="documents-group-tenderer">
      <h3 className="mb-1 text-xs font-semibold text-muted">{DOC_GROUP_TITLES_ZH.tenderer}</h3>
      <ul className="divide-y divide-border/60 rounded-xl border border-border/60">
        <DocRow projectId={projectId} row={row} latest={null} canViewAmounts priceExport={priceExport} busy={null} progressZh={null} message={null} onGenerate={() => undefined} />
      </ul>
    </section>
  );
}

function LockedNote({ text, testId }: { text: string; testId: string }) {
  return (
    <span className="flex max-w-[22rem] items-start gap-1.5 text-xs leading-5 text-muted" data-testid={testId}>
      <Lock size={12} className="mt-1 shrink-0" />
      {text}
    </span>
  );
}

export function HistoryList({ docs }: { docs: GeneratedDoc[] }) {
  return (
    <details className="rounded-xl border border-border/60" data-testid="documents-history">
      <summary className="cursor-pointer px-4 py-2 text-xs text-muted">{historyTitleZh(docs.length)}</summary>
      <ul className="divide-y divide-border/60 border-t border-border/60">
        {docs.map((d) => {
          const url = docUrlOf(d);
          const tag = historyTagZh(d);
          return (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs" data-testid="documents-history-item">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="min-w-0 truncate" data-testid="documents-history-name">{historyLineZh(d)}</span>
                {tag ? (
                  <span className={cn("shrink-0 text-[10px]", tag === DOCUMENTS_TEXT.stale ? "text-amber-600" : "text-muted")} data-testid={isRetiredDocType(d.docType) ? "documents-history-retired" : "documents-history-tag"}>
                    {tag}
                  </span>
                ) : null}
              </span>
              {url && !d.restricted ? (
                <span className="flex shrink-0 items-center gap-3">
                  <OpenDownload url={url} doc={d} />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
