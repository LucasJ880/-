/**
 * 调研树的读取（TREE-3：条款结果；TREE-4：核对结果与建议区间；TREE-5 在同一个读取上加整棵树）。只读：不写任何数据。
 *
 * 取本项目最新一棵调研树（按建立时间）的 Job 状态、「① 条款」与「核对」两步的结果。不读情报室（每一步完成就能看到，
 * 不等树干）。条款结果只有标书文件名、页码、标书摘录与答案枚举；核对结果有每条授标记录的显示字段（金额与单价照
 * 授标历史的口径对项目读者可见）、核对状态与原因，来源网址只给 http / https 的；不给网页正文与我方成本。
 * 人工剔除即刻生效：按审计行重算每条的状态与建议区间（exclusions.ts），不改步骤结果。
 * TREE-6：每支列出本项目给这一支的人工补页（不含正文与抄录）；补页来的记录带「人工提供（提交人，日期）」的出处，截图来的另标
 * 「截图，人工抄录」并给经 /api/files 读的原图地址。
 */

import { db } from "@/lib/db";
import {
  BRANCH_DEFS,
  BRANCH_STEP_IDS,
  RESEARCH_STEP_IDS,
  TEXT_ZH,
  handoffFromOutput,
  isSafeSummaryName,
  recordsOf,
  statusLineZh,
  unchasedLeadsOf,
} from "./fork-rules";
import { BRANCH_ROW_KEYS, branchRowOf, headlineOf as treeHeadlineOf, leadLabelZh, rangePhraseZh, usageTotal, type BranchRowView, type ResearchIntakeView } from "./trunk-view";
import { toProxyUrl } from "@/lib/files/blob-url";
import { INTAKE_BRANCH_KEYS, INTAKE_KIND_ZH, intakeUnusedZh } from "./intake-pure";
import { loadIntakeUserNames, loadProjectIntakeIndex, type IntakeIndexEntry } from "./intake-store";
import { baseJobIdOf, inheritFromOf, previousFromOf, rerunBranchOf } from "./rerun";
import { loadInheritedOutputsFromDb } from "./deps";
import { RESEARCH_TREE_LIMITS } from "./limits";
import { OPEN_RESEARCH_STATUSES, researchJobWhere } from "./start";
import { exclusionInfoOf, loadProjectExclusionRows, recordKeyOf, verifyItemKeyOf, type ExclusionInfo, type ExclusionKey } from "./exclusions";
import { priceRangesOf, type PriceRange } from "./range";
import { MANUAL_VERIFY_ZH, VERIFY_STATUS_ZH, awardKeysOf, finalVerdicts, verifySummaryZh, type RereadCheck, type VerifyItem, type VerifyStatus } from "./verify";
import type { AwardComparability, BranchStatus, ClauseFindingsV1, IntakeKind, RecordFieldKey, ResearchAwardRecordV1, ResearchHandoffV1, ScopeBasisTag } from "./types";
import { SCOPE_BASIS_ZH } from "./awards";
// TREE-7：往期同标一支的「起草资料申请」（只加不改：有起草信息的那一行多一项 recordsRequest）
import { withRecordsRequests } from "./records-request-draft";
import type { ResearchRecordsRequestView } from "./records-request";
// TREE-8 直接问采购方：往期同标一支挂的那一条（触发、截止日与模板在 buyer-question.ts，取数在 buyer-question-read.ts）
import { loadBuyerQuestionView } from "./buyer-question-read";
import type { ResearchBuyerQuestionView } from "./buyer-question";

export type ResearchClausesView =
  | { state: "pending" }
  /** 调研已经停下（完成、失败、取消、需要人工处理）而条款一步没有结果，或结果读不出来 */
  | { state: "stopped"; messageZh: string }
  | {
      state: "done";
      status: BranchStatus;
      statusZh: string;
      reasonZh: string | null;
      /** 没查到 / 未接通 / 到上限的原因句 */
      messagesZh: string[];
      findings: ClauseFindingsV1 | null;
    };

/** 一条授标记录在读取接口里的样子（显示字段 + 核对状态） */
export type ResearchRecordView = {
  recordId: string;
  branchKey: string;
  branchLabelZh: string;
  source: "web" | "open_data" | "manual";
  /** 只给 http / https 的来源网址；别的为 null */
  url: string | null;
  referenceNumber: string | null;
  buyer: string | null;
  winner: string | null;
  year: number | null;
  quantity: string | null;
  amount: string | null;
  currency: "CAD" | "USD" | null;
  unitPrice: string | null;
  basis: ScopeBasisTag[];
  comparability: AwardComparability | null;
  status: VerifyStatus;
  statusZh: string;
  reasonsZh: string[];
  /** 与这条矛盾的记录号 */
  contradicts: string[];
  excluded: boolean;
  /** 被剔除时：谁、什么时候、为什么（没被剔除为 null） */
  exclusion: { byZh: string | null; at: string; reasonZh: string | null } | null;
  /** 出处的原文摘录（网页上逐字的那一段 / 联邦数据按原始字段拼的一行；每段 ≤200 字，最多 6 段；纯文本） */
  excerpts: Array<{ labelZh: string; text: string }>;
  /**
   * 人工补页来的记录（TREE-6）：提交人、提交时间、方式；截图来的 screenshot 为 true（「截图，人工抄录」）；原文件地址由读取
   * 接口按补页填（经 /api/files，要项目读权限；读不到为 null）。别的记录为 null（旧的调用方没有这一项，按 null 处理）
   */
  manual?: { intakeId: string; byZh: string | null; at: string; kind: IntakeKind; kindZh: string; screenshot: boolean; fileUrl: string | null } | null;
};

const FIELD_LABEL_ZH: Readonly<Record<RecordFieldKey, string>> = Object.freeze({
  priorTender: "往期标名",
  winner: "中标方",
  buyer: "采购方",
  item: "品项",
  amount: "合同额",
  quantity: "数量",
  year: "年份",
  currency: "币种",
});
const EXCERPT_ORDER: readonly RecordFieldKey[] = ["winner", "amount", "quantity", "buyer", "year", "priorTender", "item", "currency"];

/** 记录的原文摘录：同一段只列一次（几个字段常常摘的是同一句），口径的摘录放最后 */
export function recordExcerptsOf(rec: ResearchAwardRecordV1 | null): ResearchRecordView["excerpts"] {
  if (!rec) return [];
  const out: ResearchRecordView["excerpts"] = [];
  const seen = new Map<string, number>();
  const add = (labelZh: string, raw: unknown) => {
    if (typeof raw !== "string") return;
    const text = raw.replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!text) return;
    const at = seen.get(text);
    if (at !== undefined) {
      if (!out[at]!.labelZh.includes(labelZh)) out[at] = { labelZh: `${out[at]!.labelZh}、${labelZh}`, text };
      return;
    }
    if (out.length >= 6) return;
    seen.set(text, out.length);
    out.push({ labelZh, text });
  };
  const fields = rec.fields && typeof rec.fields === "object" ? rec.fields : {};
  for (const k of EXCERPT_ORDER) add(FIELD_LABEL_ZH[k], (fields as Record<string, { excerpt?: unknown } | undefined>)[k]?.excerpt);
  for (const b of Array.isArray(rec.basisEvidence) ? rec.basisEvidence : []) if (b) add(`口径（${SCOPE_BASIS_ZH[b.tag] ?? "不明"}）`, b.excerpt);
  return out;
}

/** 核对视图（三种状态都列出各支的记录：没核对完的记「未核对」） */
export type ResearchVerifyView =
  | { state: "pending"; records: ResearchRecordView[] }
  | { state: "stopped"; messageZh: string; records: ResearchRecordView[] }
  | {
      state: "done";
      status: BranchStatus;
      statusZh: string;
      reasonZh: string | null;
      /** 没有核对一步的旧单：记录都是「未核对」 */
      legacy: boolean;
      verifier: { model: string | null; switched: boolean; noteZh: string | null } | null;
      verifiedCount: number;
      total: number;
      records: ResearchRecordView[];
      ranges: PriceRange[];
    };

/** TREE-5：树干结论（一句话、区间、待反查、未追线索）与全树用量 */
export type ResearchTrunkSummaryView = {
  headlineZh: string;
  ranges: PriceRange[];
  /** 每个区间的中文说法（与 ranges 一一对应；卡片只显示） */
  rangesZh: string[];
  verifiedCount: number;
  total: number;
  pendingReverse: string[];
  unchasedLeads: Array<{ kind: string; labelZh: string }>;
  usage: { searches: number; reads: number; modelCalls: number };
};

/** 每支一行；TREE-7 加起草资料申请的信息（往期同标一支、采购记录申请已启用、有触发记录或本项目已建过一张时才有，否则不带这个键） */
export type ResearchBranchView = BranchRowView & { recordsRequest?: ResearchRecordsRequestView };
/** TREE-8：往期同标一支多一个「直接问采购方」（只在有这一条时带这个键；不触发、过了截止日、别的支都没有这个键） */
export type ResearchBranchRowView = ResearchBranchView & { buyerQuestion?: ResearchBuyerQuestionView };

export type ResearchTreeView = {
  job: {
    id: string;
    status: string;
    createdAt: string;
    /** 结束时间（还在查为 null） */
    finishedAt: string | null;
    /** 在查（排队或运行中） */
    open: boolean;
    /** 重查树：沿用的那一棵与重查的那一支；整棵树为 null */
    rerun: { baseJobId: string; branchKey: string } | null;
  } | null;
  clauses: ResearchClausesView | null;
  verify: ResearchVerifyView | null;
  /** TREE-5：五支与核对一行一行（没有树为 []）；TREE-7：有起草信息的那一行加 recordsRequest（没有就不带这个键）；TREE-8：往期同标一行带 buyerQuestion */
  branches: ResearchBranchRowView[];
  summary: ResearchTrunkSummaryView | null;
};

/** 条款一步的业务输出 → 视图（形状不对的：结果读不出来） */
export function clausesViewOf(outputJson: unknown): ResearchClausesView {
  const h = handoffFromOutput(outputJson);
  if (!h || h.kind !== "clauses") return { state: "stopped", messageZh: TEXT_ZH.clausesUnreadable };
  return {
    state: "done",
    status: h.status,
    statusZh: h.statusZh,
    reasonZh: typeof h.reasonZh === "string" ? h.reasonZh : null,
    messagesZh: h.notFound.filter((n) => typeof n.messageZh === "string").map((n) => n.messageZh),
    findings: h.clauses ?? null,
  };
}

/** 步骤停下、不会再跑的状态 */
const STOPPED_STEP_STATUSES: ReadonlySet<string> = new Set(["failed", "skipped", "cancelled", "blocked"]);

/**
 * Job 与条款一步的状态 → 条款视图：步骤完成 → 读结果；Job 还在排队或运行中、步骤也没停 → 在查；
 * 其余（Job 完成 / 失败 / 取消 / 需要人工处理、步骤失败或跳过）→ 停下了（不会自己再跑，不能一直说「在查」）
 */
export function clausesViewFor(jobStatus: string, step: { status: string; outputJson: unknown } | null): ResearchClausesView {
  if (step && step.status === "completed") return clausesViewOf(step.outputJson);
  const jobOpen = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(jobStatus);
  if (jobOpen && !(step && STOPPED_STEP_STATUSES.has(step.status))) return { state: "pending" };
  return { state: "stopped", messageZh: TEXT_ZH.clausesStopped };
}

/* ───────────────────────────── 核对（TREE-4） ───────────────────────────── */

const VERIFY_STOPPED_ZH = "核对停下了，没有结果";
const VERIFY_UNREADABLE_ZH = "核对结果读不出来";
const NOT_CHECKED_ZH = Object.freeze({
  legacy: "这棵树是旧版，没有核对一步",
  notDone: "核对还没做完",
  overLimit: `超出每棵树核对 ${RESEARCH_TREE_LIMITS.VERIFY_MAX_RECORDS} 条的上限，没有核对`,
  newAfterRerun: "重新查以后新查到的，核对还没做完",
});

/**
 * 读取时按审计行即刻生效的人工操作：剔除（记录号 → 剔除人与原因）；撤回了的人工补页（补页号，TREE-6：来自这一页的记录读取时
 * 记「未能核对」、不进区间——重算停下或没发起成也一样）
 */
export type ExclusionLookup = { info: ReadonlyMap<string, ExclusionInfo>; userNames?: ReadonlyMap<string, string>; withdrawnIntakes?: ReadonlySet<string> };

/** 这一项来自一页已经撤回的人工补页（TREE-6） */
function fromWithdrawnIntake(item: Pick<VerifyItem, "source" | "intake">, ex: ExclusionLookup): boolean {
  return item.source === "manual" && Boolean(item.intake?.intakeId) && ex.withdrawnIntakes?.has(item.intake!.intakeId) === true;
}

const NO_EXCLUSIONS: ExclusionLookup = { info: new Map() };

function httpUrlOrNull(u: string): string | null {
  try {
    const p = new URL(u).protocol;
    return p === "http:" || p === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** 上游各支的记录（按记录号；同一条在两支都有时取先出现的） */
export function branchRecordsOf(branchOutputs: Readonly<Record<string, unknown>>): Map<string, { record: ResearchAwardRecordV1; branchKey: string }> {
  const out = new Map<string, { record: ResearchAwardRecordV1; branchKey: string }>();
  for (const key of BRANCH_STEP_IDS) {
    const h = handoffFromOutput(branchOutputs[key]);
    if (!h || h.kind === "clauses") continue;
    for (const r of recordsOf(h)) if (!out.has(r.recordId)) out.set(r.recordId, { record: r, branchKey: h.branchKey });
  }
  return out;
}

function exclusionOf(id: string, ex: ExclusionLookup): ResearchRecordView["exclusion"] {
  const e = ex.info.get(id);
  if (!e) return null;
  return { byZh: e.userId ? ex.userNames?.get(e.userId) ?? null : null, at: e.at, reasonZh: e.reasonZh };
}

function recordView(
  item: VerifyItem,
  rec: ResearchAwardRecordV1 | null,
  verdict: { status: VerifyStatus; statusZh: string; reasonsZh: string[]; contradicts: string[] },
  ex: ExclusionLookup,
): ResearchRecordView {
  const label = (BRANCH_DEFS as Record<string, { labelZh: string }>)[item.branchKey]?.labelZh ?? item.branchKey;
  const exclusion = exclusionOf(item.recordId, ex);
  return {
    recordId: item.recordId,
    branchKey: item.branchKey,
    branchLabelZh: label,
    source: item.source,
    url: httpUrlOrNull(item.url),
    referenceNumber: item.referenceNumber,
    buyer: item.values.buyer ?? null,
    winner: item.values.winner ?? null,
    year: item.year,
    quantity: item.quantity,
    amount: item.amount,
    currency: item.currency,
    unitPrice: item.unitPrice,
    basis: [...item.basis],
    comparability: rec?.comparability ?? null,
    status: verdict.status,
    statusZh: verdict.statusZh,
    reasonsZh: verdict.reasonsZh,
    contradicts: verdict.contradicts,
    excluded: exclusion !== null,
    exclusion,
    excerpts: recordExcerptsOf(rec),
    manual: manualViewOf(item),
  };
}

/** 人工补页来的记录的出处（文件地址由 loadResearchTreeView 按补页填） */
function manualViewOf(item: VerifyItem): NonNullable<ResearchRecordView["manual"]> | null {
  if (item.source !== "manual" || !item.intake) return null;
  const kind = item.intake.kind;
  return {
    intakeId: item.intake.intakeId,
    byZh: item.intake.byName && item.intake.byName.trim() ? item.intake.byName.trim().slice(0, 80) : null,
    at: item.intake.at,
    kind,
    kindZh: INTAKE_KIND_ZH[kind] ?? "人工提供",
    screenshot: kind === "screenshot",
    fileUrl: null,
  };
}

/** 记录 → 核对项（没进核对的记录用来列「未核对」） */
function itemOfRecord(r: ResearchAwardRecordV1, branchKey: string): VerifyItem {
  const v: VerifyItem["values"] = {};
  if (r.fields.winner?.value) v.winner = r.fields.winner.value;
  if (r.fields.amount?.value) v.amount = r.fields.amount.value;
  if (r.fields.quantity?.value) v.quantity = r.fields.quantity.value;
  if (r.fields.buyer?.value) v.buyer = r.fields.buyer.value;
  return {
    recordId: r.recordId,
    branchKey,
    source: r.source,
    url: r.url,
    referenceNumber: r.referenceNumber,
    ...(r.source === "manual" && r.intake ? { intake: { ...r.intake } } : {}),
    values: v,
    amount: r.amount,
    quantity: r.quantity,
    year: r.year,
    basis: [...r.basis],
    unitPrice: r.unitPrice,
    currency: r.currency,
  };
}

/** 没核对到的记录：被剔除的记「人工剔除」，其余记「未核对」并写明为什么 */
function notCheckedView(record: ResearchAwardRecordV1, branchKey: string, reasonZh: string, ex: ExclusionLookup): ResearchRecordView {
  const item = itemOfRecord(record, branchKey);
  const excluded = ex.info.has(record.recordId);
  // 来自撤回了的补页（TREE-6）：未能核对，写明撤回了
  const withdrawn = fromWithdrawnIntake(item, ex);
  const status: VerifyStatus = excluded ? "excluded" : withdrawn ? "unverifiable" : "not_checked";
  const reasons = [...(excluded ? ["人工标成「不对」，已剔除"] : []), ...(withdrawn ? [MANUAL_VERIFY_ZH.withdrawn] : [reasonZh])];
  return recordView(item, record, { status, statusZh: VERIFY_STATUS_ZH[status], reasonsZh: reasons, contradicts: [] }, ex);
}

/** 各支的记录都列成「未核对」（核对没做完、停下了、旧单） */
function allNotChecked(branchOutputs: Readonly<Record<string, unknown>>, reasonZh: string, ex: ExclusionLookup): ResearchRecordView[] {
  return [...branchRecordsOf(branchOutputs).values()].map(({ record, branchKey }) => notCheckedView(record, branchKey, reasonZh, ex));
}

/** 建议区间：只用已核实、没被剔除的；同一笔授标的几个来源只算一笔（awardKeysOf） */
function rangesOf(records: ReadonlyArray<ResearchRecordView>, items: ReadonlyArray<VerifyItem>): PriceRange[] {
  const verified = new Set(records.filter((r) => r.status === "verified" && !r.excluded).map((r) => r.recordId));
  const keys = awardKeysOf(items, verified);
  return priceRangesOf(
    records.map((r) => ({
      recordId: r.recordId,
      verified: r.status === "verified",
      excluded: r.excluded,
      unitPrice: r.unitPrice,
      currency: r.currency,
      basis: r.basis,
      awardKey: keys.get(r.recordId),
    })),
  );
}

/** 状态行：按重算后的结果（剔除即刻生效） */
function headlineOf(verifiedCount: number, total: number): { status: BranchStatus; statusZh: string } {
  if (total === 0) return { status: "none", statusZh: "没有要核对的" };
  return verifiedCount > 0 ? { status: "found", statusZh: statusLineZh("found", verifiedCount, "verify") } : { status: "none", statusZh: statusLineZh("none", 0, "verify") };
}

/**
 * 核对一步完成的结果 + 剔除 → 视图：按剔除重算每条的状态（被剔除的不再给别的记录作印证）、状态行、理由句与建议区间；
 * 没进核对的记录（超出 30 条上限）照列、记「未核对」；核对一步没交回核对结果（出错停下）→ 各支的记录都列成「未核对」。
 */
export function verifyViewOf(
  outputJson: unknown,
  branchOutputs: Readonly<Record<string, unknown>>,
  ex: ExclusionLookup = NO_EXCLUSIONS,
  notInItemsZh: string = NOT_CHECKED_ZH.overLimit,
): ResearchVerifyView {
  const h: ResearchHandoffV1 | null = handoffFromOutput(outputJson);
  if (!h || h.kind !== "verify") return { state: "stopped", messageZh: VERIFY_UNREADABLE_ZH, records: allNotChecked(branchOutputs, VERIFY_UNREADABLE_ZH, ex) };
  const v = h.verify;
  const recs = branchRecordsOf(branchOutputs);
  if (!v || !Array.isArray(v.items) || !Array.isArray(v.checks)) {
    const why = h.notFound.find((n) => typeof n.messageZh === "string")?.messageZh ?? VERIFY_STOPPED_ZH;
    const records = allNotChecked(branchOutputs, `核对没有做成：${why}`, ex);
    return { state: "done", status: h.status, statusZh: h.statusZh, reasonZh: why, legacy: false, verifier: null, verifiedCount: 0, total: records.length, records, ranges: [] };
  }
  const items = v.items as VerifyItem[];
  // 来自撤回了的补页的记录（TREE-6）：读取时改成未能核对（核对时还在、之后撤回，重算又停下或没发起成）——不给别的记录比矛盾
  const withdrawnIds = new Set(items.filter((it) => fromWithdrawnIntake(it, ex)).map((it) => it.recordId));
  const checks: RereadCheck[] = v.checks.map((c) =>
    withdrawnIds.has(c.recordId)
      ? { recordId: c.recordId, outcome: "unverifiable", missing: [], reasonZh: MANUAL_VERIFY_ZH.withdrawn, windows: [] }
      : { recordId: c.recordId, outcome: c.outcome, missing: [...c.missing], reasonZh: c.reasonZh, windows: [] },
  );
  for (const id of withdrawnIds) if (!checks.some((c) => c.recordId === id)) checks.push({ recordId: id, outcome: "unverifiable", missing: [], reasonZh: MANUAL_VERIFY_ZH.withdrawn, windows: [] });
  const excludedIds = new Set(ex.info.keys());
  const final = finalVerdicts(items, checks, excludedIds);
  const verdicts = new Map(final.map((x) => [x.recordId, x]));
  const records = items.map((it) => recordView(it, recs.get(it.recordId)?.record ?? null, verdicts.get(it.recordId)!, ex));
  const inItems = new Set(items.map((it) => it.recordId));
  for (const [id, { record, branchKey }] of recs) if (!inItems.has(id)) records.push(notCheckedView(record, branchKey, notInItemsZh, ex));
  const verifiedCount = records.filter((r) => r.status === "verified").length;
  const head = headlineOf(verifiedCount, items.length);
  return {
    state: "done",
    status: head.status,
    statusZh: head.statusZh,
    reasonZh: verifySummaryZh(final, items.length),
    legacy: false,
    verifier: v.verifier ?? null,
    verifiedCount,
    total: records.length,
    records,
    ranges: rangesOf(records, items),
  };
}

/** 没有核对一步的旧单（6 步）：各支的记录都是「未核对」，不出区间；剔除照样显示 */
export function legacyVerifyViewOf(branchOutputs: Readonly<Record<string, unknown>>, ex: ExclusionLookup = NO_EXCLUSIONS): ResearchVerifyView {
  const records = allNotChecked(branchOutputs, NOT_CHECKED_ZH.legacy, ex);
  return {
    state: "done",
    status: "none",
    statusZh: VERIFY_STATUS_ZH.not_checked,
    reasonZh: `${NOT_CHECKED_ZH.legacy}，记录都是「未核对」`,
    legacy: true,
    verifier: null,
    verifiedCount: 0,
    total: records.length,
    records,
    ranges: [],
  };
}

/**
 * Job 与核对一步的状态 → 核对视图：步骤完成 → 读结果；计划里有分支、没有核对一步（6 步旧单）→ 旧单视图（在跑也是，它
 * 不会核对）；Job 还在跑（含还没排出计划）、步骤也没停 → 在查；其余 → 停下了。在查与停下了也列出各支已交的记录（未核对）。
 * 步骤行在排计划时一次建齐，所以「有分支行、没有核对行」就是旧单。
 */
export function verifyViewFor(
  jobStatus: string,
  step: { status: string; outputJson: unknown } | null,
  branchOutputs: Readonly<Record<string, unknown>>,
  ex: ExclusionLookup,
  plan: "none" | "legacy" | "current",
  notInItemsZh?: string,
): ResearchVerifyView {
  if (step && step.status === "completed") return verifyViewOf(step.outputJson, branchOutputs, ex, notInItemsZh);
  if (plan === "legacy") return legacyVerifyViewOf(branchOutputs, ex);
  const jobOpen = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(jobStatus);
  if (jobOpen && !(step && STOPPED_STEP_STATUSES.has(step.status))) return { state: "pending", records: allNotChecked(branchOutputs, NOT_CHECKED_ZH.notDone, ex) };
  return { state: "stopped", messageZh: VERIFY_STOPPED_ZH, records: allNotChecked(branchOutputs, VERIFY_STOPPED_ZH, ex) };
}

/** 这一棵、它沿用的与它上一次的那几棵（按沿用表与 researchPreviousFrom；剔除 / 恢复的记录号校验用） */
export function treeJobIdsOf(jobId: string, metadata: unknown): string[] {
  return [...new Set([jobId, ...Object.values(inheritFromOf(metadata)), ...Object.values(previousFromOf(metadata))])];
}

type OwnStepRow = { stepKey: string; status: string; outputJson: unknown };
export type ShownStep = { status: string; outputJson: unknown };
export type ShownSteps = {
  /** 重查树停下了、计划里有一步没做完：计划里的所有步骤一起退回上一次的结果 */
  fellBack: boolean;
  /** 页面上这一步显示的结果（没做完的给步骤状态；计划里没有、也不沿用的 → null） */
  stepFor: (key: string) => ShownStep | null;
  /** 显示的是更早一棵的结果（计划之外沿用的，或整组退回上一次的） */
  isInherited: (key: string) => boolean;
  /** 显示的结果来自哪一棵（没有结果 → null） */
  sourceOf: (key: string) => string | null;
  /** 有计划（有步骤行或沿用表；用来认没有核对一步的旧单） */
  planned: boolean;
};

/** 整组退回时这一次做完、上一次却没有结果的那一步：不显示这一次的（免得新旧混在一起），显示停下了 */
const SUPERSEDED_STEP: ShownStep = Object.freeze({ status: "cancelled", outputJson: null });

/** 重查树停下了（不在查）而计划里有一步没做完（停下 / 失败 / 取消 / 还没排出来） */
export function rerunStoppedMidway(input: { rerun: boolean; open: boolean; own: ReadonlyArray<{ status: string }> }): boolean {
  return input.rerun && !input.open && (input.own.length === 0 || input.own.some((s) => s.status !== "completed"));
}

/**
 * 页面上每一步显示哪一次的结果（纯函数；读取接口与剔除的记录号校验共用，D4）：
 * - 本树做完的用本树的；计划之外的按沿用表（inherited）；
 * - 重查树停下了、计划里只要有一步没做完（停下 / 失败 / 取消）→ 计划里的所有步骤（重查的支、第二波、核对、树干）一起退回
 *   上一次的结果（previous，按 researchPreviousFrom），不把这一次已做完的几步与上一次的混在一起；上一次也没有结果的那一步
 *   显示停下了。
 */
export function shownStepsOf(input: {
  jobId: string;
  open: boolean;
  rerun: boolean;
  own: ReadonlyArray<OwnStepRow>;
  inherited: Readonly<Record<string, unknown>>;
  inheritFrom: Readonly<Record<string, string>>;
  previous: Readonly<Record<string, unknown>>;
  previousFrom: Readonly<Record<string, string>>;
}): ShownSteps {
  const own = new Map(input.own.map((s) => [s.stepKey, s]));
  const fellBack = rerunStoppedMidway(input);
  const inPlan = (key: string) => own.has(key) || (fellBack && key in input.previousFrom);
  const stepFor = (key: string): ShownStep | null => {
    const s = own.get(key);
    if (fellBack && inPlan(key)) {
      if (key in input.previous) return { status: "completed", outputJson: input.previous[key] };
      return s && s.status !== "completed" ? s : SUPERSEDED_STEP;
    }
    if (s) return s;
    return key in input.inherited ? { status: "completed", outputJson: input.inherited[key] } : null;
  };
  const sourceOf = (key: string): string | null => {
    if (fellBack && inPlan(key)) return key in input.previous ? input.previousFrom[key] ?? null : null;
    const s = own.get(key);
    if (s) return s.status === "completed" ? input.jobId : null;
    return key in input.inherited ? input.inheritFrom[key] ?? null : null;
  };
  const isInherited = (key: string) => {
    const src = sourceOf(key);
    return src !== null && src !== input.jobId;
  };
  return { fellBack, stepFor, isInherited, sourceOf, planned: input.own.length > 0 || Object.keys(input.inherited).length > 0 };
}

const SHOWN_STEP_KEYS: readonly string[] = Object.freeze([...BRANCH_STEP_IDS, RESEARCH_STEP_IDS.verify, RESEARCH_STEP_IDS.trunk]);

/** 读库：这棵树的步骤行、沿用的结果，与（停在中途的重查树）上一次的结果 → 页面上每一步显示哪一次的 */
export async function loadShownSteps(orgId: string, projectId: string, job: { id: string; status: string; metadata: unknown }): Promise<ShownSteps> {
  const open = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(job.status);
  const rerun = baseJobIdOf(job.metadata) !== null;
  const own = await db.agentRunStep.findMany({
    where: { orgId, runId: job.id, stepKey: { in: [...SHOWN_STEP_KEYS] } },
    select: { stepKey: true, status: true, outputJson: true },
  });
  const inheritFrom = inheritFromOf(job.metadata);
  const previousFrom = previousFromOf(job.metadata);
  // 重查树：计划之外的支按沿用表读（读不出来 → 整个读取出错，不假装没有沿用：否则沿用的支与剔除会悄悄消失）
  const inherited = await loadInheritedOutputsFromDb(orgId, projectId, inheritFrom);
  // 重查树停在中途：计划里的步骤整组退回显示上一次的结果（标「沿用上一次」）；只在这时才读
  const previous = rerunStoppedMidway({ rerun, open, own }) ? await loadInheritedOutputsFromDb(orgId, projectId, previousFrom) : {};
  return shownStepsOf({ jobId: job.id, open, rerun, own, inherited, inheritFrom, previous, previousFrom });
}

/** 交接单里的记录与核对项 → 记录号 → 剔除判定的键（先给的优先：同一记录号只取第一份） */
export function recordKeysOf(outputs: ReadonlyArray<unknown>, into: Map<string, ExclusionKey> = new Map()): Map<string, ExclusionKey> {
  for (const o of outputs) {
    const h = handoffFromOutput(o);
    if (!h) continue;
    for (const it of Array.isArray(h.verify?.items) ? h.verify!.items : []) {
      if (it && typeof it.recordId === "string" && !into.has(it.recordId)) into.set(it.recordId, verifyItemKeyOf(it as VerifyItem));
    }
    for (const r of recordsOf(h)) if (r && typeof r.recordId === "string" && !into.has(r.recordId)) into.set(r.recordId, recordKeyOf(r));
  }
  return into;
}

/**
 * 剔除 / 恢复认的记录（记录号 → 剔除判定的键）：页面上这棵树显示的那几条优先（指纹按显示的那一份算），再加这一棵、它沿用的与
 * 它上一次的几棵里的其余记录（页面刚变、人点在变之前看到的那一条也认）。
 */
export async function loadTreeRecordKeys(orgId: string, projectId: string, job: { id: string; status: string; metadata: unknown }): Promise<Map<string, ExclusionKey>> {
  const shown = await loadShownSteps(orgId, projectId, job);
  const shownOutputs: unknown[] = [];
  for (const key of [RESEARCH_STEP_IDS.verify, ...BRANCH_STEP_IDS]) {
    const s = shown.stepFor(key);
    if (s && s.status === "completed") shownOutputs.push(s.outputJson);
  }
  const keys = recordKeysOf(shownOutputs);
  const steps = await db.agentRunStep.findMany({
    where: { orgId, runId: { in: treeJobIdsOf(job.id, job.metadata) }, stepKey: { in: [RESEARCH_STEP_IDS.verify, ...BRANCH_STEP_IDS] } },
    select: { outputJson: true },
  });
  return recordKeysOf(steps.map((s) => s.outputJson), keys);
}

/** 剔除人的显示名（只给名字；没填名字的不显示，不拿邮箱充数） */
async function loadUserNames(ids: ReadonlyArray<string>): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(users.filter((u) => u.name && u.name.trim()).map((u) => [u.id, u.name!.trim()]));
}

const TREE_STOPPED_STATUSES: ReadonlySet<string> = new Set(["cancelled", "failed", "needs_human", "awaiting_approval"]);

/**
 * 本项目的人工补页 → 每支的列表（TREE-6）：有效的与撤回的，最新的在前；不含正文与抄录；网址只给 http / https 的；截图与
 * PDF 给经 /api/files 读的原文件地址（撤回的已经删了，不给）。
 */
export function intakeViewsOf(entries: ReadonlyArray<IntakeIndexEntry>, userNames: ReadonlyMap<string, string>): Map<string, ResearchIntakeView[]> {
  const out = new Map<string, ResearchIntakeView[]>();
  const sorted = entries.slice().sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  for (const e of sorted) {
    const v: ResearchIntakeView = {
      intakeId: e.intakeId,
      kind: e.kind,
      kindZh: INTAKE_KIND_ZH[e.kind] ?? "人工提供",
      url: e.url ? httpUrlOrNull(e.url) : null,
      title: e.title ? e.title.slice(0, 200) : null,
      byZh: e.userId ? userNames.get(e.userId) ?? null : null,
      at: e.at,
      chars: e.chars,
      pages: e.pages,
      withdrawn: e.withdrawn,
      withdrawnAt: e.withdrawnAt,
      urlCleaned: e.urlCleaned,
      // 撤回时原文件已经删了：不给地址
      fileUrl: e.filePath && !e.withdrawn ? toProxyUrl(e.filePath) : null,
    };
    out.set(e.branchKey, [...(out.get(e.branchKey) ?? []), v]);
  }
  return out;
}

/** 补页列表与原文件地址（读不出来 → 空，不连累调研结果的其余部分） */
type IntakeLookup = { ok: boolean; views: Map<string, ResearchIntakeView[]>; fileUrlOf: Map<string, string>; withdrawn: Set<string> };

/** 补页列表、原文件地址与撤回了的补页号（读不出来 → 空且 ok 为 false：列表不连累调研结果的其余部分，核对视图另行兜底） */
async function loadIntakeLookup(orgId: string, projectId: string): Promise<IntakeLookup> {
  try {
    const entries = await loadProjectIntakeIndex(orgId, projectId);
    const names = await loadIntakeUserNames(entries.map((e) => e.userId));
    const fileUrlOf = new Map<string, string>();
    for (const e of entries) if (e.filePath && !e.withdrawn) fileUrlOf.set(e.intakeId, toProxyUrl(e.filePath));
    return { ok: true, views: intakeViewsOf(entries, names), fileUrlOf, withdrawn: new Set(entries.filter((e) => e.withdrawn).map((e) => e.intakeId)) };
  } catch {
    return { ok: false, views: new Map(), fileUrlOf: new Map(), withdrawn: new Set() };
  }
}

/**
 * 补页列表的「还没用上」（TREE-6）：每支显示的结果那一步开始跑的时间与它里面来自补页的记录的补页号。读不出来 → 不标（不连累
 * 别的部分）。
 */
async function loadIntakeUsage(
  orgId: string,
  shown: ShownSteps,
  branchOutputs: Readonly<Record<string, unknown>>,
  keys: ReadonlyArray<string>,
): Promise<Map<string, { shownFrom: string | null; usedIds: Set<string> }>> {
  const out = new Map<string, { shownFrom: string | null; usedIds: Set<string> }>();
  const pairs = keys.map((k) => ({ stepKey: k, runId: shown.sourceOf(k) })).filter((x): x is { stepKey: string; runId: string } => Boolean(x.runId));
  const steps = pairs.length
    ? await db.agentRunStep.findMany({ where: { orgId, OR: pairs }, select: { runId: true, stepKey: true, startedAt: true, createdAt: true } })
    : [];
  for (const k of keys) {
    const src = shown.sourceOf(k);
    const st = src ? steps.find((s) => s.runId === src && s.stepKey === k) : undefined;
    const usedIds = new Set<string>();
    for (const r of recordsOf(handoffFromOutput(branchOutputs[k]))) if (r && r.source === "manual" && r.intake?.intakeId) usedIds.add(r.intake.intakeId);
    out.set(k, { shownFrom: st ? (st.startedAt ?? st.createdAt).toISOString() : null, usedIds });
  }
  return out;
}

/** 证据表里补页来的记录：填上原文件地址（截图与 PDF） */
function withIntakeFiles(records: ResearchRecordView[], fileUrlOf: ReadonlyMap<string, string>): ResearchRecordView[] {
  return records.map((r) => (r.manual ? { ...r, manual: { ...r.manual, fileUrl: fileUrlOf.get(r.manual.intakeId) ?? null } } : r));
}

/**
 * TREE-7 加的选项（不给时与原来一样）：`orgRole` 是看的人在本组织的角色（起草信息里的 canDraft）；`strict` 给建草稿接口用——
 * 核对视图、每支一行与起草信息读不出来时原样抛出，不当成「没有记录」。
 */
export type ResearchTreeViewOptions = {
  orgRole?: string | null;
  strict?: boolean;
  /** TREE-8：只用于判提问截止日过没过（默认现在） */
  now?: Date;
};

export async function loadResearchTreeView(orgId: string, projectId: string, opts: ResearchTreeViewOptions = {}): Promise<ResearchTreeView> {
  const now = opts.now ?? new Date(); // TREE-8
  const job = await db.agentRun.findFirst({
    where: researchJobWhere(orgId, projectId),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, createdAt: true, completedAt: true, metadata: true },
  });
  if (!job) return { job: null, clauses: null, verify: null, branches: [], summary: null };
  const open = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(job.status);
  const baseJobId = baseJobIdOf(job.metadata);
  const rerunBranch = rerunBranchOf(job.metadata);
  const shown = await loadShownSteps(orgId, projectId, job);
  const { stepFor, isInherited, planned } = shown;

  const clauses = clausesViewFor(job.status, stepFor(RESEARCH_STEP_IDS.clauses));
  const branchOutputs: Record<string, unknown> = {};
  for (const key of BRANCH_STEP_IDS) {
    const s = stepFor(key);
    if (s && s.status === "completed") branchOutputs[key] = s.outputJson;
  }
  // 人工补页（TREE-6）：每支的列表与证据表里的原文件地址
  const intakes = await loadIntakeLookup(orgId, projectId);
  // 核对视图单独兜底：它出错不连累条款卡片。剔除按本项目所有调研树读（D11），按内容指纹认显示的这几条
  let verify: ResearchVerifyView;
  /** TREE-8：核对视图读出来了（出错时记录是空的，不能据此判「没查到」） */
  let verifyRead = true;
  try {
    const verifyStep = stepFor(RESEARCH_STEP_IDS.verify);
    // 撤回了哪几页补页读不出来、而显示的结果里有人工补页的记录：不冒充核实过（与剔除读不出来一样，整个核对视图兜底）
    if (!intakes.ok && [...branchRecordsOf(branchOutputs).values()].some(({ record }) => record.source === "manual")) throw new Error("intake index unavailable");
    const keys = recordKeysOf([verifyStep && verifyStep.status === "completed" ? verifyStep.outputJson : null, ...BRANCH_STEP_IDS.map((k) => branchOutputs[k])]);
    const info = exclusionInfoOf(await loadProjectExclusionRows(orgId, projectId), keys.values());
    const userNames = await loadUserNames([...info.values()].map((e) => e.userId).filter((x): x is string => Boolean(x)));
    // 核对的结果比显示的这棵树早（沿用来的）：没进核对的记录是重新查以后新查到的
    const verifySource = shown.sourceOf(RESEARCH_STEP_IDS.verify);
    const verifyFromEarlier = verifySource !== null && verifySource !== (shown.fellBack ? baseJobId : job.id);
    verify = verifyViewFor(job.status, verifyStep, branchOutputs, { info, userNames, withdrawnIntakes: intakes.withdrawn }, verifyStep ? "current" : planned ? "legacy" : "none", verifyFromEarlier ? NOT_CHECKED_ZH.newAfterRerun : undefined);
    verify = { ...verify, records: withIntakeFiles(verify.records, intakes.fileUrlOf) };
  } catch (e) {
    if (opts.strict) throw e; // TREE-7：建草稿接口要知道是读不出来，不是没有记录
    verify = { state: "stopped", messageZh: "核对结果暂时读不出来，请稍后再试", records: [] };
    verifyRead = false; // TREE-8
  }

  // 每支一行与树干结论：交接单形状不对时不连累条款与核对视图
  let branches: ResearchBranchView[] = [];
  let summary: ResearchTrunkSummaryView | null = null;
  const treeStopped = shown.fellBack || (!open && TREE_STOPPED_STATUSES.has(job.status));
  const usage =
    intakes.views.size > 0
      ? await loadIntakeUsage(orgId, shown, branchOutputs, [...INTAKE_BRANCH_KEYS]).catch(() => new Map<string, { shownFrom: string | null; usedIds: Set<string> }>())
      : new Map<string, { shownFrom: string | null; usedIds: Set<string> }>();
  try {
    const done = verify.state === "done" ? verify : null;
    branches = BRANCH_ROW_KEYS.map((key) => {
      const row = branchRowOf({
        key,
        jobOpen: open,
        step: stepFor(key),
        inherited: isInherited(key),
        absent: key === RESEARCH_STEP_IDS.verify && planned && !stepFor(key),
      });
      // 核对一行的条数按剔除重算（与顶上一句话一致）；授标四支挂上本项目给它的人工补页（比显示的结果新的标「还没用上」）
      const use = usage.get(key);
      const withIntakes = row.acceptsIntake
        ? {
            ...row,
            intakes: (intakes.views.get(key) ?? []).map((v) => ({
              ...v,
              unusedZh: use ? intakeUnusedZh({ intakeId: v.intakeId, at: v.at, withdrawn: v.withdrawn, treeOpen: open, treeStopped, shownFrom: use.shownFrom, usedIds: use.usedIds }) : null,
            })),
          }
        : row;
      return key === RESEARCH_STEP_IDS.verify && done && !done.legacy ? { ...withIntakes, status: done.status, statusZh: done.statusZh } : withIntakes;
    });
    const handoffs = BRANCH_STEP_IDS.map((k) => handoffFromOutput(branchOutputs[k]));
    summary = {
      headlineZh: treeHeadlineOf({
        job: { open, stopped: !open && TREE_STOPPED_STATUSES.has(job.status) },
        rows: branches,
        records: done ? { total: done.total, verified: done.verifiedCount, legacy: done.legacy } : verify.records.length ? { total: verify.records.length, verified: 0, legacy: true } : { total: 0, verified: 0, legacy: false },
        ranges: done ? done.ranges : [],
      }),
      ranges: done ? done.ranges : [],
      rangesZh: (done ? done.ranges : []).map(rangePhraseZh),
      verifiedCount: done ? done.verifiedCount : 0,
      total: done ? done.total : verify.records.length,
      pendingReverse: priorWinnersOf(verify.records),
      unchasedLeads: unchasedLeadsOf(handoffs).map((l) => ({ kind: l.kind, labelZh: leadLabelZh(l.kind) })),
      usage: usageTotal(branches),
    };
  } catch (e) {
    if (opts.strict) throw e; // TREE-7：同上
    branches = [];
    summary = null;
  }
  // TREE-7：往期同标一支的起草资料申请（采购记录申请没启用时不读它的表；读不出来起草信息都按 null，strict 时抛出）
  branches = await withRecordsRequests(
    branches,
    { orgId, projectId, branchOutputs, verdicts: new Map(verify.records.map((r) => [r.recordId, { status: r.status, excluded: r.excluded }])), orgRole: opts.orgRole },
    { strict: opts.strict },
  );
  // TREE-8 直接问采购方：有这一条时往期同标一行才加 buyerQuestion 键（不触发 / 过了提问截止日不加，读取与没有本功能时逐字
  // 一致）。核对读不出来时不给（记录是空的，会误判成「没查到」）；核对在查时不给；取数出错也只是这一条不显示
  if (verifyRead && branches.length > 0) {
    let buyerQuestion: ResearchBuyerQuestionView | null = null;
    try {
      buyerQuestion = await loadBuyerQuestionView({ orgId, projectId, rows: branches, records: verify.records, verifyInProgress: verify.state === "pending", now });
    } catch {
      buyerQuestion = null;
    }
    if (buyerQuestion) branches = branches.map((r) => (r.key === RESEARCH_STEP_IDS.priorAwards ? { ...r, buyerQuestion } : r));
  }
  return {
    job: {
      id: job.id,
      status: job.status,
      createdAt: job.createdAt.toISOString(),
      finishedAt: job.completedAt ? job.completedAt.toISOString() : null,
      open,
      rerun: baseJobId && rerunBranch ? { baseJobId, branchKey: rerunBranch } : null,
    },
    clauses,
    verify,
    branches,
    summary,
  };
}

/**
 * 往期同标查到的中标方（暂不自动追查）：只取往期同标记录里的中标方，被剔除、被拒的不算；不收没成记录的零散事实
 * （它们没过核对，网页上的一句话可能冒充结论）。卡片把每个名字单独放进引号里显示，不拼成一句话。
 */
export function priorWinnersOf(records: ReadonlyArray<ResearchRecordView>): string[] {
  const out: string[] = [];
  for (const r of records) {
    if (r.branchKey !== RESEARCH_STEP_IDS.priorAwards || r.excluded || r.status === "rejected" || !r.winner) continue;
    const name = r.winner.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!isSafeSummaryName(name)) continue;
    if (!out.some((x) => x.toLowerCase() === name.toLowerCase())) out.push(name);
    if (out.length >= RESEARCH_TREE_LIMITS.MAX_PENDING_REVERSE) break;
  }
  return out;
}
