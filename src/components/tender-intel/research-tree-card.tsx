"use client";

/**
 * TREE-5 情报页签「调研树」卡片：每支一行（点开看理由、未查到原因、被挡的站与这一支的记录）、顶上的一句话与建议区间、
 * 证据表（核对结果放在第二列，原文摘录可以点开看）、往期中标方、用量；能改项目的人有「开始调研 / 全部重新查」「重新查」
 * 「停止」「这条不对」「恢复」。
 * 卡片只显示读取接口给的东西，不算任何数（一句话、区间、短状态都由服务端纯函数算，见 trunk-view.ts）。
 * 开关关着时读取接口 404 → 什么都不渲染（情报页签与没有本功能时一样）；第一次读到之前、第一次就读不出来，也不渲染
 * （守卫在开关之前，开关关时 500 / 401 / 403 也到不了开关那一步）。读到过之后再读不出来，保留上一次的内容并写一句。
 * 在查时每 15 秒重读一次，最多 40 次（10 分钟）。外来文字一律按纯文本渲染；出处只有 http / https 才是链接。
 *
 * TREE-6：授标四支各有「我来补一页」（打开补页框，research-intake-dialog.tsx）与这一支的补页列表（撤回先确认）；条款一支没有，
 * 写明去处。证据表里补页来的记录写「人工提供（提交人，日期）」，截图来的另写「截图，人工抄录」并给看原图的链接。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { ResearchClausesPanel, startedAtZh } from "@/components/tender-analysis/research-clauses-card";
import type { ResearchBranchView, ResearchRecordView, ResearchTreeView } from "@/lib/tender-research-tree/view";
import type { ResearchIntakeView } from "@/lib/tender-research-tree/trunk-view";
import type { RecordsRequestPrefill, ResearchRecordsRequestView } from "@/lib/tender-research-tree/records-request";
import { JURISDICTIONS, JURISDICTION_LABELS, type Jurisdiction } from "@/lib/procurement-records/identity";
import type { AwardComparability, ScopeBasisTag } from "@/lib/tender-research-tree/types";
import { INTAKE_LIMITS, INTAKE_TEXT_ZH, intakeDateZh, isIntakeFileUrl } from "@/lib/tender-research-tree/intake-pure";
import { ResearchIntakeDialog } from "./research-intake-dialog";
// TREE-8 直接问采购方：卡片网格下方的通栏一块与往期同标那一行旁的「· 可问采购方」（读取接口给了才显示）
import { BUYER_QUESTION_TEXT, BuyerQuestionBox } from "@/components/tender-intel/research-buyer-question";
import type { ResearchBranchRowView } from "@/lib/tender-research-tree/view";

export const RESEARCH_TREE_TEXT = {
  title: "调研树",
  subtitle: "金额、数量摘自公开网页、联邦合同公开数据与人工补的页，单价由系统换算；核实过的才进区间，报价由人定",
  readError: "调研结果暂时读不出来，请稍后再试",
  none: "还没有调研",
  start: "开始调研",
  restartAll: "全部重新查",
  rerun: "重新查",
  rerunBusyHint: "查完才能重新查",
  stop: "停止",
  exclude: "这条不对",
  restore: "恢复",
  queued: "排队中…",
  waitedOut: "还在查，稍后再看",
  lookAgain: "再看一次",
  startedAt: "发起于",
  lastRun: "上次查询：",
  inherited: "沿用上一次",
  noRecordsInBranch: "这一支没有交回授标记录",
  evidenceTitle: "证据表",
  noEvidence: "还没有授标记录",
  priorWinners: "查到的往期中标方（暂不自动追查）：",
  unchased: "还没追的线索：",
  excerpts: "看原文摘录",
  confirmStop: "停止这次调研？已经查到的会保留，一键分析不受影响。",
  confirmRestartAll: "整棵重新查一遍，会重新用搜索与读页次数。只想重查一支，请展开那一支点「重新查」。确定整棵重新查吗？",
  confirmRestore: "恢复这条记录？恢复后按原来的核对结果算。",
  excluded: "已剔除，区间已重算",
  restored: "已恢复，区间已重算",
  actionFailed: "操作没有成功，请稍后重试",
  readOnlyNote: "只有能改项目的人可以开始、重新查、停止、剔除或补页",
  intake: "我来补一页",
  intakeBusyHint: "查完才能补页",
  intakeClausesNote: "条款这一支只读本项目的招标文件；补遗请上传到项目文件，上传后点「重新查」",
  intakeBlockedHint: "被挡的页面要是你登录后能看到，可以自己打开那一页，再点「我来补一页」送进来",
  intakeWithdrawBusyHint: "查完才能撤回",
  intakeCount: (n: number, max: number) => `已补 ${n} / ${max} 页`,
  intakeHead: "只看前 12 000 字",
  intakeListTitle: "人工补的页：",
  intakeWithdraw: "撤回",
  intakeWithdrawn: "已撤回",
  confirmWithdrawIntake: "撤回这一页？撤回后这一支会重新查，不再用这一页。",
  viewImage: "看原图",
  viewFile: "看原文件",
  manualBy: (by: string | null, day: string) => `人工提供（${by ?? "提交人不明"}，${day || "日期不明"}）`,
  columns: ["查找方向", "核对结果", "采购方", "中标方", "年份", "数量", "合同额", "换算单价", "口径", "可比度", "原文"],
} as const;

/** TREE-7「查不到金额就去申请公开」的文字（单独一份，免得与别的改动挤在一起） */
export const RECORDS_REQUEST_CARD_TEXT = {
  hint: "这一支有查到中标方、上一期的标名或编号，但没有核实过的金额，可以向采购方申请公开往期合同的记录",
  draft: "起草资料申请",
  drafting: "正在起草…",
  drafted: "已起草，去看申请卡",
  canDraftMark: "· 可申请公开",
  /** 有起草信息时的只读提示（没有时用调研树原来那句，与没有本功能时一样） */
  readOnlyNote: "只有能改项目的人可以开始、重新查、停止、剔除、补页或起草资料申请",
  draftedMark: "· 已起草申请",
  dialogTitle: "起草资料申请",
  fieldTitle: "标题",
  fieldRecipient: "采购方",
  fieldNumbers: "编号",
  fieldDates: "起止日期",
  fieldJurisdiction: "辖区",
  fieldAsk: "要问的：",
  pickPlaceholder: "请选择辖区",
  recipientBlank: "没有可信的采购方，申请卡里留空",
  numbersBlank: "没有可信的编号，申请卡里留空",
  datesBlank: "没有近 10 年的年份，申请卡里留空",
  /** 与 records-request.ts 的 RECORDS_REQUEST_TEXT_ZH.municipalLaw 一致（卡片不引服务端模块；测试比对两份） */
  municipalLaw: "市级机关适用 MFIPPA / LA FOIP，请在申请卡里核对适用的法律",
  note: "只建草稿，不会提交；建好后打开申请卡，由你按申请卡上的步骤提交",
  cancel: "取消",
  confirm: "起草",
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

/**
 * 出错时怎么显示：读到过内容之后再读不出来 → 保留上一次的内容，另写一句；还没读到过（第一次就出错）→ 不渲染
 * （开关关着时守卫出错、会话失效、断网，都不能让情报页签多出一张卡）。
 */
export function keepTreeOnError(prev: TreeCardState, next: TreeCardState): { state: TreeCardState; staleError: boolean } {
  if (next.kind !== "error") return { state: next, staleError: false };
  if (prev.kind === "ok") return { state: prev, staleError: true };
  return { state: { kind: "hidden" }, staleError: false };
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

/** 链接上显示的网站（主机名，去掉 www.） */
export function siteLabelOf(url: string | null | undefined): string | null {
  const href = safeHref(url);
  if (!href) return null;
  return new URL(href).hostname.replace(/^www\./, "");
}

/** 可比度：「3 / 4」与四项（格子里直接写，手机上没法悬停） */
export function comparabilityZh(c: AwardComparability | null): { short: string; detail: string } {
  if (!c) return { short: "—", detail: "" };
  const score = typeof c.score === "number" ? c.score : COMPARABILITY_ZH.filter(([k]) => c[k] === "yes").length;
  return { short: `${score} / 4`, detail: COMPARABILITY_ZH.map(([k, zh]) => `${zh}：${TRI_ZH[c[k]] ?? "不明"}`).join("；") };
}

/** 数加千分位：「230000.00」→「230,000.00」（不是这种写法的原样返回） */
export function groupDigits(v: string): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(v);
  if (!m) return v;
  return `${m[1]}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}`;
}

/** 证据表的顺序：已核实在前，其余按离能用的远近（口径不明、单一来源 … 未核对、被拒、人工剔除在最后） */
const DISPLAY_ORDER: readonly string[] = [
  "verified",
  "basis_unclear",
  "single_source",
  "manual_unverified",
  "name_pending",
  "contradicted",
  "unverifiable",
  "not_checked",
  "rejected",
  "excluded",
];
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
  return `${groupDigits(v)} ${currency ? CURRENCY_ZH[currency] : "（币种不明）"}`;
}

/** 卡底的用量句（重查树：沿用的支按它当时的用量算进去） */
export function usageLineZh(u: { searches: number; reads: number; modelCalls: number } | null | undefined, rerun = false): string | null {
  if (!u) return null;
  const body = `${u.searches} 次搜索、${u.reads} 次读页（含核对重读）、${u.modelCalls} 次 AI 请求`;
  return rerun ? `这棵树合计用了 ${body}（含沿用的支当时的用量）` : `这次调研用了 ${body}`;
}

/** 「这条不对」的输入框：写明是哪一条 */
export function excludePromptOf(r: Pick<ResearchRecordView, "winner" | "year" | "amount" | "currency">): string {
  const what = [r.winner ?? "中标方未写明", r.year ? `${r.year} 年` : null, r.amount ? money(r.amount, r.currency) : null].filter(Boolean).join("，");
  return `把这条标成「不对」：${what}。\n哪里不对？（可以不填，点确定就剔除；剔除后不进区间，随时可以恢复）`;
}

/** 对话框里辖区的初始值：认出来了用推断的；冲突或认不出（「其他」）留空，要人选一个才能起草 */
export function initialJurisdictionOf(p: Pick<RecordsRequestPrefill, "jurisdiction" | "jurisdictionRecognized">): Jurisdiction | "" {
  return p.jurisdictionRecognized ? p.jurisdiction : "";
}

/** 市级机关的提醒（辖区选的是安省或萨省、采购方像市级机关）；与服务端 needsMunicipalLawNote 同一条件 */
export function showMunicipalLawNote(p: Pick<RecordsRequestPrefill, "municipalBuyer">, jurisdiction: Jurisdiction | ""): boolean {
  return p.municipalBuyer && (jurisdiction === "CA-ON" || jurisdiction === "CA-SK");
}

/** TREE-7：起草前的小对话框——列出预填的内容与要问的，辖区可以改（冲突或认不出时必须选一个才能点） */
export function RecordsRequestDialog({
  prefill,
  jurisdiction,
  busy = false,
  onJurisdiction,
  onConfirm,
  onCancel,
}: {
  prefill: RecordsRequestPrefill;
  jurisdiction: Jurisdiction | "";
  busy?: boolean;
  onJurisdiction?: (j: Jurisdiction | "") => void;
  onConfirm?: () => void;
  onCancel?: () => void;
}) {
  const t = RECORDS_REQUEST_CARD_TEXT;
  const row = (label: string, value: string) => (
    <p className="text-[11px]">
      <span className="text-muted">{label}：</span>
      <span className="text-foreground">{value}</span>
    </p>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" data-testid="research-records-request-dialog">
      <div role="dialog" aria-modal="true" aria-label={t.dialogTitle} className="max-h-[85vh] w-full max-w-md space-y-2 overflow-y-auto rounded-xl border border-border/70 bg-background p-4">
        <h4 className="text-sm font-medium text-foreground">{t.dialogTitle}</h4>
        {row(t.fieldTitle, prefill.title)}
        {row(t.fieldRecipient, prefill.recipientInstitution ?? t.recipientBlank)}
        {row(t.fieldNumbers, prefill.instrumentNumbers.length ? prefill.instrumentNumbers.join("、") : t.numbersBlank)}
        {row(t.fieldDates, prefill.startDate && prefill.endDate ? `${prefill.startDate} ～ ${prefill.endDate}` : t.datesBlank)}
        <label className="block text-[11px]">
          <span className="text-muted">{t.fieldJurisdiction}：</span>
          <select
            className="ml-1 rounded-md border border-border/80 bg-background px-1 py-0.5 text-[11px] text-foreground"
            value={jurisdiction}
            disabled={busy}
            onChange={(e) => onJurisdiction?.(e.target.value as Jurisdiction | "")}
          >
            {jurisdiction === "" ? (
              <option value="" disabled>
                {t.pickPlaceholder}
              </option>
            ) : null}
            {JURISDICTIONS.map((j) => (
              <option key={j} value={j}>
                {JURISDICTION_LABELS[j]}
              </option>
            ))}
          </select>
        </label>
        {prefill.jurisdictionNotesZh.map((n, i) => (
          <p key={`j${i}`} className="text-[11px] text-amber-700">
            {n}
          </p>
        ))}
        {showMunicipalLawNote(prefill, jurisdiction) ? <p className="text-[11px] text-amber-700">{t.municipalLaw}</p> : null}
        {prefill.gapItemsZh.length > 0 ? (
          <div className="text-[11px]">
            <p className="text-muted">{t.fieldAsk}</p>
            <ul className="list-disc space-y-0.5 pl-4 text-foreground">
              {prefill.gapItemsZh.map((g, i) => (
                <li key={i}>{g}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="text-[11px] text-muted">{t.note}</p>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={BTN} disabled={busy} onClick={() => onCancel?.()}>
            {t.cancel}
          </button>
          <button type="button" className={BTN} disabled={busy || jurisdiction === ""} onClick={() => onConfirm?.()}>
            {busy ? t.drafting : t.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 建好之后跳去的申请卡：只认采购记录申请的申请卡页面（接口给的地址不是这个样子就按号拼） */
export function recordsRequestHrefOf(url: unknown, requestId: unknown): string | null {
  if (typeof url === "string" && /^\/projects\/intelligence\/records\/[A-Za-z0-9_-]+$/.test(url)) return url;
  if (typeof requestId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(requestId)) return `/projects/intelligence/records/${requestId}`;
  return null;
}

export type TreeActions = {
  onStart?: () => void;
  onRerun?: (branchKey: string) => void;
  /** TREE-6：打开这一支的补页框 / 撤回一页补页 */
  onOpenIntake?: (branchKey: string) => void;
  onWithdrawIntake?: (intakeId: string) => void;
  onStop?: () => void;
  onExclude?: (recordId: string) => void;
  onRestore?: (recordId: string) => void;
  onLookAgain?: () => void;
  /** TREE-7：起草资料申请（只有往期同标一支） */
  onRecordsRequest?: (branchKey: string) => void;
};

const BTN =
  "rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50";

const isUsable = (r: ResearchRecordView) => r.status === "verified" && !r.excluded;
const statusTextOf = (r: ResearchRecordView) => (r.excluded ? "人工剔除" : r.statusZh);

function RecordLine({ r }: { r: ResearchRecordView }) {
  const href = safeHref(r.url);
  return (
    <li className="text-[11px] text-muted">
      <span className={isUsable(r) ? "text-emerald-700" : ""}>{statusTextOf(r)}</span>
      {" · "}
      <span className="text-foreground">{r.winner ?? "中标方未写明"}</span>
      {r.amount ? ` · ${money(r.amount, r.currency)}` : ""}
      {r.unitPrice ? ` · 单价 ${money(r.unitPrice, r.currency)}` : ""}
      {href ? (
        <>
          {" · "}
          <a href={href} target="_blank" rel="noopener noreferrer" className="underline">
            {siteLabelOf(r.url)}
          </a>
        </>
      ) : null}
    </li>
  );
}

/** 交给模型时只看前这么多字（与服务端 PAGE_CHARS_FOR_MODEL 一致，卡片不引服务端模块；测试比对） */
export const MODEL_HEAD_CHARS = 12_000;

/** 一页补页（TREE-6）：方式、标题、网址（只有 http / https 是链接）、提交人、时间、字数；撤回的划掉；能改项目的人能撤回 */
function IntakeLine({ it, canManage, disabled, actions }: { it: ResearchIntakeView; canManage: boolean; disabled: boolean; actions: TreeActions }) {
  const href = safeHref(it.url);
  const fileHref = isIntakeFileUrl(it.fileUrl) ? it.fileUrl : null;
  const parts = [
    it.kindZh,
    it.title,
    it.byZh,
    startedAtZh(it.at),
    `${it.chars} 字${it.chars > MODEL_HEAD_CHARS ? `（${RESEARCH_TREE_TEXT.intakeHead}）` : ""}`,
    it.pages ? `${it.pages} 页` : null,
  ].filter((x): x is string => Boolean(x));
  return (
    <li className="break-words text-[11px] text-muted" data-testid="research-intake-item">
      <span className={it.withdrawn ? "line-through" : ""}>{parts.join(" · ")}</span>
      {" · "}
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="underline">
          {siteLabelOf(it.url)}
        </a>
      ) : (
        <span>{INTAKE_TEXT_ZH.noUrl}</span>
      )}
      {fileHref ? (
        <>
          {" · "}
          <a href={fileHref} target="_blank" rel="noopener noreferrer" className="underline">
            {it.kind === "screenshot" ? RESEARCH_TREE_TEXT.viewImage : RESEARCH_TREE_TEXT.viewFile}
          </a>
        </>
      ) : null}
      {it.withdrawn ? <span className="ml-1 text-amber-700">{RESEARCH_TREE_TEXT.intakeWithdrawn}</span> : null}
      {!it.withdrawn && it.unusedZh ? (
        <span className="ml-1 text-amber-700" data-testid="research-intake-unused">
          {it.unusedZh}
        </span>
      ) : null}
      {it.urlCleaned ? <span className="block">{INTAKE_TEXT_ZH.urlCleaned}</span> : null}
      {canManage && !it.withdrawn ? (
        <button
          type="button"
          className={`${BTN} ml-1`}
          disabled={disabled}
          title={disabled ? RESEARCH_TREE_TEXT.intakeWithdrawBusyHint : undefined}
          onClick={() => actions.onWithdrawIntake?.(it.intakeId)}
        >
          {RESEARCH_TREE_TEXT.intakeWithdraw}
        </button>
      ) : null}
    </li>
  );
}

/**
 * TREE-7：往期同标一行上的小字——「· 已起草申请」给能打开申请卡的人（本组织成员，含只读的）；「· 可申请公开」给能改项目、
 * 能起草的人
 */
export function recordsRequestMarkOf(rr: ResearchRecordsRequestView | null | undefined, canManage: boolean): string | null {
  if (!rr) return null;
  if (rr.existingRequestId) return rr.canView ? RECORDS_REQUEST_CARD_TEXT.draftedMark : null;
  return canManage && rr.eligible && rr.canDraft ? RECORDS_REQUEST_CARD_TEXT.canDraftMark : null;
}

/**
 * TREE-7：一支上的「已起草，去看申请卡」（本项目建过就一直在；给能打开申请卡的人，含只读的项目成员）或「起草资料申请」
 * （有触发、能改项目、能起草）
 */
function RecordsRequestLine({ rr, canManage, busy, onDraft }: { rr: ResearchRecordsRequestView; canManage: boolean; busy: boolean; onDraft: () => void }) {
  const href = recordsRequestHrefOf(rr.existingUrl, rr.existingRequestId);
  if (rr.existingRequestId) {
    if (!rr.canView || !href) return null;
    return (
      <div className="space-y-0.5" data-testid="research-records-request">
        <a href={href} className="text-[11px] text-accent underline">
          {RECORDS_REQUEST_CARD_TEXT.drafted}
        </a>
      </div>
    );
  }
  if (!canManage || !rr.eligible || !rr.canDraft) return null;
  return (
    <div className="space-y-0.5" data-testid="research-records-request">
      <p className="text-[11px] text-muted">{RECORDS_REQUEST_CARD_TEXT.hint}</p>
      <button type="button" className={BTN} disabled={busy} onClick={onDraft}>
        {busy ? RECORDS_REQUEST_CARD_TEXT.drafting : RECORDS_REQUEST_CARD_TEXT.draft}
      </button>
    </div>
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
  row: ResearchBranchView;
  records: ResearchRecordView[];
  view: ResearchTreeView;
  canManage: boolean;
  busy: boolean;
  actions: TreeActions;
}) {
  const isClauses = row.key === "research_clauses";
  const isVerify = row.key === "research_verify";
  const showRerun = canManage && row.rerunnable;
  const open = view.job?.open === true;
  // TREE-8：只有往期同标一行带这一条
  const buyerQuestion = (row as ResearchBranchRowView).buyerQuestion ?? null;
  return (
    <li className="rounded-md border border-border/60 bg-background/60" data-testid={`research-branch-${row.key}`}>
      <details>
        <summary className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-xs">
          <span className="text-foreground">{row.labelZh}</span>
          <span className="flex items-center gap-1.5">
            {row.inherited ? <span className="text-[10px] text-muted">{RESEARCH_TREE_TEXT.inherited}</span> : null}
            <span className={row.status === "pending" ? "text-accent" : "text-muted"}>{row.statusZh}</span>
            {/* TREE-7：折叠着也看得到能申请公开 / 已起草 */}
            {recordsRequestMarkOf(row.recordsRequest, canManage) ? <span className="text-[10px] text-accent">{recordsRequestMarkOf(row.recordsRequest, canManage)}</span> : null}
            {/* TREE-8：往期同标一行带这一条时，状态旁提示（问法在卡片下方通栏） */}
            {buyerQuestion ? <span className="text-[10px] text-accent">{BUYER_QUESTION_TEXT.rowTag}</span> : null}
          </span>
        </summary>
        <div className="space-y-1 border-t border-border/50 px-2 py-1.5">
          {/* 条款一支：理由与原因都由条款面板显示（不重复两遍） */}
          {isClauses && view.clauses ? (
            <ResearchClausesPanel clauses={view.clauses} elsewhere />
          ) : (
            <>
              {row.reasonZh ? <p className="text-[11px] text-muted">{row.reasonZh}</p> : null}
              {row.messagesZh.map((m, i) => (
                <p key={`m${i}`} className="text-[11px] text-muted">
                  {m}
                </p>
              ))}
            </>
          )}
          {row.blockedZh.map((b, i) => (
            <p key={`b${i}`} className="text-[11px] text-amber-700">
              {b}
            </p>
          ))}
          {row.blockedZh.length > 0 && row.acceptsIntake && canManage ? <p className="text-[11px] text-muted">{RESEARCH_TREE_TEXT.intakeBlockedHint}</p> : null}
          {isClauses || isVerify ? null : records.length > 0 ? (
            <ul className="space-y-0.5">
              {records.map((r) => (
                <RecordLine key={r.recordId} r={r} />
              ))}
            </ul>
          ) : row.status !== "pending" && row.status !== "not_needed" && row.status !== "flag_off" ? (
            <p className="text-[11px] text-muted">{RESEARCH_TREE_TEXT.noRecordsInBranch}</p>
          ) : null}
          {/* 人工补页（TREE-6）：这一支的补页列表 */}
          {row.acceptsIntake && (row.intakes ?? []).length > 0 ? (
            <div data-testid="research-intake-list">
              <p className="text-[11px] text-muted">{RESEARCH_TREE_TEXT.intakeListTitle}</p>
              <ul className="space-y-0.5">
                {(row.intakes ?? []).map((it) => (
                  <IntakeLine key={it.intakeId} it={it} canManage={canManage} disabled={busy || open} actions={actions} />
                ))}
              </ul>
            </div>
          ) : null}
          {isClauses && canManage ? <p className="text-[11px] text-muted">{RESEARCH_TREE_TEXT.intakeClausesNote}</p> : null}
          {showRerun || (canManage && row.acceptsIntake) ? (
            <div className="flex flex-wrap gap-1.5">
              {showRerun ? (
                <button type="button" className={BTN} disabled={busy || open} title={open ? RESEARCH_TREE_TEXT.rerunBusyHint : undefined} onClick={() => actions.onRerun?.(row.key)}>
                  {RESEARCH_TREE_TEXT.rerun}
                </button>
              ) : null}
              {canManage && row.acceptsIntake ? (
                <>
                  <button
                    type="button"
                    className={BTN}
                    disabled={busy || open}
                    title={open ? RESEARCH_TREE_TEXT.intakeBusyHint : undefined}
                    onClick={() => actions.onOpenIntake?.(row.key)}
                    data-testid="research-intake-open"
                  >
                    {RESEARCH_TREE_TEXT.intake}
                  </button>
                  <span className="self-center text-[10px] text-muted">
                    {RESEARCH_TREE_TEXT.intakeCount((row.intakes ?? []).filter((x) => !x.withdrawn).length, INTAKE_LIMITS.PER_BRANCH)}
                  </span>
                </>
              ) : null}
            </div>
          ) : null}
          {/* TREE-7：查不到金额就去申请公开（按钮只给能改项目、能起草的人；已起草的链接给能打开申请卡的人；采购记录申请没启用、
              没有触发也没建过时读取接口不给） */}
          {row.recordsRequest ? (
            <RecordsRequestLine rr={row.recordsRequest} canManage={canManage} busy={busy} onDraft={() => actions.onRecordsRequest?.(row.key)} />
          ) : null}
        </div>
      </details>
    </li>
  );
}

function EvidenceTable({ records, canManage, busy, actions }: { records: ResearchRecordView[]; canManage: boolean; busy: boolean; actions: TreeActions }) {
  if (records.length === 0) return <p className="text-xs text-muted">{RESEARCH_TREE_TEXT.noEvidence}</p>;
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="min-w-full text-left text-[11px]">
        <thead className="text-muted">
          <tr>
            {RESEARCH_TREE_TEXT.columns.map((c) => (
              <th key={c} className="whitespace-nowrap px-1.5 py-1 font-normal">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sortedRecords(records).map((r) => {
            const href = safeHref(r.url);
            const comp = comparabilityZh(r.comparability);
            const basis = r.basis.length ? r.basis.map((b) => BASIS_ZH[b] ?? "不明").join("、") : "不明";
            const usable = isUsable(r);
            const rejected = r.excluded || r.status === "rejected";
            const numCls = `whitespace-nowrap px-1.5 py-1 ${usable ? "" : "text-muted"} ${rejected ? "line-through" : ""}`;
            return (
              <tr key={r.recordId} className="border-t border-border/50 align-top" data-testid="research-evidence-row">
                <td className="whitespace-nowrap px-1.5 py-1">{r.branchLabelZh}</td>
                <td className="min-w-[9rem] px-1.5 py-1">
                  <span className={usable ? "text-emerald-700" : "text-muted"}>{statusTextOf(r)}</span>
                  {r.reasonsZh.length > 0 ? <span className="block text-muted">{r.reasonsZh.join("；")}</span> : null}
                  {r.exclusion ? (
                    <span className="block text-muted">
                      {[r.exclusion.byZh ? `${r.exclusion.byZh}剔除` : "已剔除", startedAtZh(r.exclusion.at), r.exclusion.reasonZh ? `原因：${r.exclusion.reasonZh}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : null}
                  {canManage ? (
                    r.excluded ? (
                      <button type="button" className={`${BTN} mt-1`} disabled={busy} onClick={() => actions.onRestore?.(r.recordId)}>
                        {RESEARCH_TREE_TEXT.restore}
                      </button>
                    ) : (
                      <button type="button" className={`${BTN} mt-1`} disabled={busy} onClick={() => actions.onExclude?.(r.recordId)}>
                        {RESEARCH_TREE_TEXT.exclude}
                      </button>
                    )
                  ) : null}
                </td>
                <td className="px-1.5 py-1">{r.buyer ?? "—"}</td>
                <td className="px-1.5 py-1">{r.winner ?? "—"}</td>
                <td className="px-1.5 py-1">{r.year ?? "—"}</td>
                <td className={numCls}>{r.quantity ? groupDigits(r.quantity) : "—"}</td>
                <td className={numCls}>{money(r.amount, r.currency)}</td>
                <td className={numCls}>{money(r.unitPrice, r.currency)}</td>
                <td className="px-1.5 py-1">{basis}</td>
                <td className="min-w-[8rem] px-1.5 py-1">
                  {comp.short}
                  {comp.detail ? <span className="block text-muted">{comp.detail}</span> : null}
                </td>
                <td className="min-w-[10rem] break-words px-1.5 py-1">
                  {r.manual ? (
                    <span className="block" data-testid="research-manual-source">
                      {RESEARCH_TREE_TEXT.manualBy(r.manual.byZh, intakeDateZh(r.manual.at))}
                    </span>
                  ) : null}
                  {r.manual?.screenshot ? <span className="block text-muted">{INTAKE_TEXT_ZH.screenshotSource}</span> : null}
                  {r.manual && isIntakeFileUrl(r.manual.fileUrl) ? (
                    <a href={r.manual.fileUrl} target="_blank" rel="noopener noreferrer" className="block underline">
                      {r.manual.screenshot ? RESEARCH_TREE_TEXT.viewImage : RESEARCH_TREE_TEXT.viewFile}
                    </a>
                  ) : null}
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="underline">
                      {siteLabelOf(r.url)}
                    </a>
                  ) : r.referenceNumber ? (
                    `合同编号 ${r.referenceNumber}`
                  ) : r.manual ? null : (
                    "—"
                  )}
                  {r.excerpts.length > 0 ? (
                    <details className="mt-0.5">
                      <summary className="cursor-pointer text-muted">{RESEARCH_TREE_TEXT.excerpts}</summary>
                      <ul className="mt-0.5 space-y-0.5">
                        {r.excerpts.map((e, i) => (
                          <li key={i} className="text-muted" data-testid="research-excerpt">
                            {e.labelZh}：「{e.text}」
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </td>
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
  /** 读不出来 / 操作结果的那一句 */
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
  const usage = usageLineZh(s?.usage, Boolean(job.rerun));
  const rerunLabel = job.rerun ? view.branches.find((b) => b.key === job.rerun!.branchKey)?.labelZh ?? null : null;
  const verifyStopped = view.verify?.state === "stopped" ? view.verify.messageZh : null;
  // TREE-8：往期同标一行带的「直接问采购方」（放在网格下方通栏，与分支列和「重新查」分开）
  const buyerQuestion = view.branches.find((b) => b.key === "research_prior_awards")?.buyerQuestion ?? null;
  return (
    <div className="mt-2 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
        {job.open && job.status === "queued" ? <span className="text-accent">{RESEARCH_TREE_TEXT.queued}</span> : null}
        {job.open && started ? <span>{`${RESEARCH_TREE_TEXT.startedAt} ${started}`}</span> : null}
        {!job.open && finished ? <span>{`${RESEARCH_TREE_TEXT.lastRun}${finished}`}</span> : null}
        {canManage && job.open ? (
          <button type="button" className={BTN} disabled={busy} onClick={() => actions.onStop?.()}>
            {RESEARCH_TREE_TEXT.stop}
          </button>
        ) : null}
        {canManage && !job.open ? (
          <button type="button" className={BTN} disabled={busy} onClick={() => actions.onStart?.()}>
            {RESEARCH_TREE_TEXT.restartAll}
          </button>
        ) : null}
      </div>
      {rerunLabel ? (
        <p className="text-[11px] text-muted">{`这次只重新查了「${rerunLabel}」和受它影响的后面几步；标「${RESEARCH_TREE_TEXT.inherited}」的支用的是上一次的结果`}</p>
      ) : null}
      {waited ? (
        <p className="flex items-center gap-2 text-xs text-muted">
          {RESEARCH_TREE_TEXT.waitedOut}
          <button type="button" className={BTN} onClick={() => actions.onLookAgain?.()}>
            {RESEARCH_TREE_TEXT.lookAgain}
          </button>
        </p>
      ) : null}
      {noticeLine}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <ul className="min-w-0 space-y-1">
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
        <div className="min-w-0 space-y-2">
          {s ? (
            <p className="text-sm font-medium text-foreground" data-testid="research-headline">
              {s.headlineZh}
            </p>
          ) : null}
          {s && s.rangesZh.length > 1 ? (
            <ul className="space-y-0.5">
              {s.rangesZh.map((r, i) => (
                <li key={i} className="text-[11px] text-muted">
                  {r}
                </li>
              ))}
            </ul>
          ) : null}
          {s && s.unchasedLeads.length > 0 ? (
            <p className="text-[11px] text-muted">
              {RESEARCH_TREE_TEXT.unchased}
              {[...new Set(s.unchasedLeads.map((l) => l.labelZh))].join("、")}
            </p>
          ) : null}
          <h4 className="pt-1 text-xs font-medium text-foreground">{RESEARCH_TREE_TEXT.evidenceTitle}</h4>
          {verifyStopped ? <p className="text-[11px] text-muted">{verifyStopped}</p> : null}
          <EvidenceTable records={records} canManage={canManage} busy={busy} actions={actions} />
          {/* 往期中标方：网页来的名字，一个一个放进引号里，不拼成一句话、不放在结论那一行（免得冒充系统结论） */}
          {s && s.pendingReverse.length > 0 ? (
            <div className="text-[11px] text-muted">
              <span>{RESEARCH_TREE_TEXT.priorWinners}</span>
              <span className="mt-0.5 flex flex-wrap gap-1">
                {s.pendingReverse.map((n, i) => (
                  <span key={i} className="rounded border border-border/60 px-1" data-testid="research-prior-winner">
                    「{n}」
                  </span>
                ))}
              </span>
            </div>
          ) : null}
        </div>
      </div>
      {/* TREE-8 直接问采购方：问题、英文问题、邮件草稿、复制按钮与说明（只能看的人也能复制） */}
      {buyerQuestion ? <BuyerQuestionBox question={buyerQuestion} /> : null}
      {usage ? <p className="text-[11px] text-muted">{usage}</p> : null}
      {!canManage ? (
        <p className="text-[11px] text-muted">
          {/* TREE-7：有起草信息时才提到起草资料申请（没有时与没有本功能时一样） */}
          {view.branches.some((b) => b.recordsRequest) ? RECORDS_REQUEST_CARD_TEXT.readOnlyNote : RESEARCH_TREE_TEXT.readOnlyNote}
        </p>
      ) : null}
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
  const [notice, setNotice] = useState<string | null>(null);
  // TREE-6：开着补页框的那一支
  const [intakeFor, setIntakeFor] = useState<string | null>(null);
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
    async (body: Record<string, unknown>, okNotice: string | null = null, target: string = url) => {
      setBusy(true);
      setNotice(null);
      try {
        const res = await apiFetch(target, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!res.ok) {
          const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
          setNotice(typeof j?.error === "string" && j.error ? j.error : RESEARCH_TREE_TEXT.actionFailed);
        } else if (okNotice === null && target !== url) {
          // 补页接口：照它给的那一句
          const j = (await res.json().catch(() => null)) as { messageZh?: unknown } | null;
          setNotice(typeof j?.messageZh === "string" && j.messageZh ? j.messageZh : null);
        } else {
          setNotice(okNotice);
        }
      } catch {
        setNotice(RESEARCH_TREE_TEXT.actionFailed);
      } finally {
        setBusy(false);
        setReads(0);
        setReload((n) => n + 1);
      }
    },
    [url],
  );

  // TREE-7：起草资料申请——先开小对话框（列出预填的内容，辖区可改），点「起草」后显示「正在起草…」，建好直接跳去申请卡；
  // 没成功关掉对话框、写接口给的那句、重读一次
  const [rrDialog, setRrDialog] = useState<{ branchKey: string; prefill: RecordsRequestPrefill; jurisdiction: Jurisdiction | "" } | null>(null);
  const draftRecordsRequest = useCallback(
    async (jobId: string, branchKey: string, jurisdiction: Jurisdiction | "") => {
      setBusy(true);
      setNotice(null);
      let target: string | null = null;
      try {
        const res = await apiFetch(`${url}/records-request`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId, branchKey, ...(jurisdiction ? { jurisdiction } : {}) }),
        });
        const j = (await res.json().catch(() => null)) as { error?: unknown; url?: unknown; requestId?: unknown } | null;
        if (res.ok) target = recordsRequestHrefOf(j?.url, j?.requestId);
        if (!target) setNotice(typeof j?.error === "string" && j.error ? j.error : RESEARCH_TREE_TEXT.actionFailed);
      } catch {
        setNotice(RESEARCH_TREE_TEXT.actionFailed);
      }
      if (target) {
        window.location.assign(target);
        return;
      }
      setBusy(false);
      setRrDialog(null);
      setReload((n) => n + 1);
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
  const recordOf = (id: string) => view?.verify?.records.find((r) => r.recordId === id) ?? null;
  const actions: TreeActions = {
    onStart: () => {
      // 已经有一棵查完的树：整棵重来要先确认（会再用一遍搜索与读页次数）
      if (view?.job && !window.confirm(RESEARCH_TREE_TEXT.confirmRestartAll)) return;
      void post({ action: "start", requestId: intentId("start") });
    },
    onRerun: (branchKey) => jobId && void post({ action: "rerun_branch", jobId, branchKey, requestId: intentId(`rerun:${jobId}:${branchKey}`) }),
    onStop: () => {
      if (!jobId || !window.confirm(RESEARCH_TREE_TEXT.confirmStop)) return;
      void post({ action: "cancel", jobId });
    },
    onExclude: (recordId) => {
      const r = recordOf(recordId);
      if (!jobId || !r) return;
      const reason = window.prompt(excludePromptOf(r), "");
      if (reason === null) return;
      void post({ action: "exclude_record", jobId, recordId, ...(reason.trim() ? { reason: reason.trim().slice(0, 300) } : {}) }, RESEARCH_TREE_TEXT.excluded);
    },
    onRestore: (recordId) => {
      if (!jobId || !window.confirm(RESEARCH_TREE_TEXT.confirmRestore)) return;
      void post({ action: "restore_record", jobId, recordId }, RESEARCH_TREE_TEXT.restored);
    },
    onLookAgain: () => {
      setReads(0);
      setReload((n) => n + 1);
    },
    onOpenIntake: (branchKey) => setIntakeFor(branchKey),
    onWithdrawIntake: (intakeId) => {
      if (!window.confirm(RESEARCH_TREE_TEXT.confirmWithdrawIntake)) return;
      void post({ action: "withdraw", intakeId }, null, `${url}/intake`);
    },
    onRecordsRequest: (branchKey) => {
      const rr = view?.branches.find((b) => b.key === branchKey)?.recordsRequest;
      if (!jobId || !rr?.prefill) return;
      setRrDialog({ branchKey, prefill: rr.prefill, jurisdiction: initialJurisdictionOf(rr.prefill) });
    },
  };
  const intakeRow = intakeFor && view ? view.branches.find((b) => b.key === intakeFor && b.acceptsIntake) ?? null : null;

  // 开关关（404）、第一次读到之前、第一次就读不出来：什么都不渲染
  if (state.kind !== "ok") return null;

  return (
    <section className="min-w-0 rounded-xl border border-border/70 bg-background/40 p-4" data-testid="research-tree-card">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <GitBranch size={14} className="text-accent" />
        {RESEARCH_TREE_TEXT.title}
      </h3>
      <p className="mt-0.5 text-[11px] text-muted">{RESEARCH_TREE_TEXT.subtitle}</p>
      <ResearchTreePanel
        view={state.view}
        canManage={canManage}
        busy={busy}
        waited={waitedOut(state, reads)}
        notice={notice ?? (staleError ? RESEARCH_TREE_TEXT.readError : null)}
        actions={actions}
      />
      {canManage && intakeRow ? (
        <ResearchIntakeDialog
          projectId={projectId}
          branchKey={intakeRow.key}
          branchLabelZh={intakeRow.labelZh}
          onClose={() => setIntakeFor(null)}
          onDone={(messageZh) => {
            // 收下了：关掉框、写那一句、立刻重读卡片
            setIntakeFor(null);
            setNotice(messageZh);
            setReads(0);
            setReload((n) => n + 1);
          }}
        />
      ) : null}
      {rrDialog ? (
        <RecordsRequestDialog
          prefill={rrDialog.prefill}
          jurisdiction={rrDialog.jurisdiction}
          busy={busy}
          onJurisdiction={(j) => setRrDialog((d) => (d ? { ...d, jurisdiction: j } : d))}
          onCancel={() => setRrDialog(null)}
          onConfirm={() => jobId && rrDialog.jurisdiction && void draftRecordsRequest(jobId, rrDialog.branchKey, rrDialog.jurisdiction)}
        />
      ) : null}
    </section>
  );
}
