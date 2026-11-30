/**
 * 核对员（TREE-4）的纯函数：八条规则怎么判、状态与原因句。不读库、不联网、不调模型。
 *
 * ① 核对项只取「待核的值 + 网址」（不带子代理的摘录与推理）；② 重读后逐字找值（照 `verifyEvidence` / `numbersIn`，更严：完整的数、名字前后有边界）；
 * ③ 两个不同域名或一个官方来源；④ 公司名三档；⑤ 口径不明；⑥ 矛盾并排、只有已核实进区间；⑦ 换模型（verify-run.ts）；
 * ⑧ 人工剔除（exclusions.ts）。模型的答案只能把结果往下调。设计见 openspec/changes/research-cross-verify/design.md。
 *
 * TREE-6：来源为 manual（人工补页）的记录不重读网址，在补页的正文里用同一套规则逐字回查（checkManualText）；对得上而网址
 * 不是官方来源 → 「人工提供，未复读」；补页的记录不给别的记录作印证。设计见 openspec/changes/research-page-intake/design.md D5。
 */

import { verifyEvidence } from "@/lib/tender-rfq/inbound-contract";
import { compareCompanyNames } from "@/lib/tender-competition/company-identity";
import { decCents, decEq, decFromString, normalizedForNumbers, pageNumberTokens, parseAmountValue, parseQuantityValue } from "./awards";
import { recordsOf } from "./fork-rules";
import { hostOf, isOfficialUrl, registrableDomainOf } from "./official-sources";
import { RESEARCH_TREE_LIMITS } from "./limits";
import type { IntakeRef, ResearchAwardRecordV1, ResearchHandoffV1, ScopeBasisTag } from "./types";

/* ───────────────────────────── 状态 ───────────────────────────── */

export const VERIFY_STATUSES = [
  "excluded",
  "rejected",
  "unverifiable",
  "contradicted",
  "name_pending",
  "manual_unverified",
  "single_source",
  "basis_unclear",
  "verified",
] as const;
export type VerifyStatus = (typeof VERIFY_STATUSES)[number] | "not_checked";

export const VERIFY_STATUS_ZH: Record<VerifyStatus, string> = {
  excluded: "人工剔除",
  rejected: "被拒",
  unverifiable: "未能核对",
  contradicted: "矛盾",
  name_pending: "公司名待确认",
  manual_unverified: "人工提供，未复读",
  single_source: "单一来源",
  basis_unclear: "口径不明",
  verified: "已核实",
  not_checked: "未核对",
};

/** 状态优先级：数越小越优先（人工剔除最先，已核实最后） */
export function statusRank(s: VerifyStatus): number {
  const i = (VERIFY_STATUSES as readonly string[]).indexOf(s);
  return i < 0 ? VERIFY_STATUSES.length : i;
}

/* ───────────────────────────── ① 核对项 ───────────────────────────── */

export type CheckField = "winner" | "amount" | "quantity";

/** 核对项：只有值与网址（规则 ①） */
export type VerifyItem = {
  recordId: string;
  branchKey: string;
  source: "web" | "open_data" | "manual";
  url: string;
  referenceNumber: string | null;
  /** 来源 manual 时：哪一页补页（TREE-6） */
  intake?: IntakeRef;
  values: Partial<Record<CheckField | "buyer" | "year", string>>;
  /** 解析后的合同额 / 数量（十进制写法；能存进游标与交接单） */
  amount: string | null;
  quantity: string | null;
  year: number | null;
  basis: ScopeBasisTag[];
  unitPrice: string | null;
  currency: "CAD" | "USD" | null;
};

function itemOf(r: ResearchAwardRecordV1, branchKey: string): VerifyItem {
  const v: VerifyItem["values"] = {};
  if (r.fields.winner?.value) v.winner = r.fields.winner.value;
  if (r.fields.amount?.value) v.amount = r.fields.amount.value;
  if (r.fields.quantity?.value) v.quantity = r.fields.quantity.value;
  if (r.fields.buyer?.value) v.buyer = r.fields.buyer.value;
  if (r.year !== null) v.year = String(r.year);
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

/**
 * 从上游各授标支的交接单取核对项：按记录号去重，最多 30 条；能算单价的排前，再是有中标方的，再按支的先后。
 * 只取值与网址，不取摘录、搜索词、历史与建议（规则 ①）。
 */
export function verifyItemsFrom(handoffs: ReadonlyArray<ResearchHandoffV1 | null>): VerifyItem[] {
  const seen = new Set<string>();
  const all: Array<{ item: VerifyItem; order: number }> = [];
  let order = 0;
  for (const h of handoffs) {
    if (!h || h.kind === "clauses") continue;
    for (const r of recordsOf(h)) {
      if (seen.has(r.recordId)) continue;
      seen.add(r.recordId);
      all.push({ item: itemOf(r, h.branchKey), order: order++ });
    }
  }
  const rank = (i: VerifyItem) => (i.unitPrice ? 0 : i.values.winner ? 1 : 2);
  return all
    .sort((a, b) => rank(a.item) - rank(b.item) || a.order - b.order)
    .slice(0, RESEARCH_TREE_LIMITS.VERIFY_MAX_RECORDS)
    .map((x) => x.item);
}

/* ───────────────────────────── ② 重读后逐字 ───────────────────────────── */

export type RereadOutcome = "ok" | "rejected" | "unverifiable";

/** 一条记录重读 / 重查的结果；windows 是找到处前后 ≤200 字的原文（给模型看；不存正文） */
export type RereadCheck = {
  recordId: string;
  outcome: RereadOutcome;
  missing: CheckField[];
  reasonZh: string | null;
  windows: Array<{ field: CheckField; value: string; text: string }>;
};

export const FIELD_ZH: Record<CheckField, string> = { winner: "中标方", amount: "合同额", quantity: "数量" };

const WINDOW_BEFORE = 90;
const WINDOW_MAX = 200;

/** 名字比对的归一：NFKC、去格式字符、小写、空白压成一个空格（剔除的内容指纹也用它，exclusions.ts） */
export function normName(s: string): string {
  return String(s ?? "").normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** 原文里 needle 的位置：前后都不能紧挨字母或数字（「Acme」不算在「Acmeco」里）；没有 → -1 */
function boundedIndexOf(hay: string, needle: string): number {
  if (!needle) return -1;
  const edge = /[\p{L}\p{N}]/u;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const before = at > 0 ? hay[at - 1]! : "";
    const after = hay[at + needle.length] ?? "";
    if (!edge.test(before) && !edge.test(after)) return at;
  }
  return -1;
}

/** 从 at 起截一段 ≤200 字的原文（找到处前 90 字起） */
function windowAt(text: string, at: number, len: number): string {
  const start = Math.max(0, at - WINDOW_BEFORE);
  return text.slice(start, Math.min(text.length, at + len + WINDOW_MAX)).replace(/\s+/g, " ").trim().slice(0, WINDOW_MAX);
}

/**
 * 网页记录重读后逐字找值（规则 ②，代码判；照 `verifyEvidence` / `numbersIn` 那一套，但更严）：
 * - 合同额与数量：解析出的数要等于页上某一个**完整的数**（`pageNumberTokens`：前后不挨数字，后面跟倍数词的按倍数算）——
 *   「30,000」不算在「230,000」里，「10」不算在「10,000」里，「500」不算在电话号码「613-555-1500」里；
 * - 中标方：名字逐字在页上（不计空白与大小写），且前后不挨字母或数字。
 * 记录有的任一项找不到 → 被拒，写明哪一项。
 */
export function checkRereadText(item: VerifyItem, pageText: string): RereadCheck {
  const missing: CheckField[] = [];
  const windows: RereadCheck["windows"] = [];
  const raw = String(pageText ?? "");
  const numText = normalizedForNumbers(raw);
  const nameText = normName(raw);
  if (item.values.winner) {
    const v = item.values.winner;
    const at = verifyEvidence(raw, v) ? boundedIndexOf(nameText, normName(v)) : -1;
    if (at < 0) missing.push("winner");
    else windows.push({ field: "winner", value: v, text: windowAt(nameText, at, normName(v).length) });
  }
  for (const field of ["amount", "quantity"] as const) {
    const v = item.values[field];
    if (!v) continue;
    const d = field === "amount" ? decFromString(item.amount) ?? parseAmountValue(v) : decFromString(item.quantity) ?? parseQuantityValue(v);
    const tok = d ? pageNumberTokens(raw, field).find((t) => decEq(t.dec, d)) : undefined;
    if (!tok) missing.push(field);
    else windows.push({ field, value: v, text: windowAt(numText, tok.start, tok.end - tok.start) });
  }
  if (missing.length > 0) {
    return { recordId: item.recordId, outcome: "rejected", missing, reasonZh: `重读后页面上找不到${missing.map((f) => FIELD_ZH[f]).join("、")}`, windows: [] };
  }
  return { recordId: item.recordId, outcome: "ok", missing: [], reasonZh: null, windows };
}

/** 重读没读到：未能核对 */
export function unverifiable(item: VerifyItem, reasonZh: string): RereadCheck {
  return { recordId: item.recordId, outcome: "unverifiable", missing: [], reasonZh, windows: [] };
}

/* ───────────────────────────── 人工补页（TREE-6） ───────────────────────────── */

export const MANUAL_VERIFY_ZH = Object.freeze({
  withdrawn: "这一页补页已经撤回，没法核对",
  unreadable: "这一页补页的正文读不出来，没法核对",
  noIntake: "这条人工提供的记录找不到是哪一页补页，没法核对",
});

/**
 * 人工补页的记录在补页的正文里逐字回查（D5）：与重读网页同一套规则（checkRereadText：完整的数、名字前后有边界、认不清的
 * 写法不认），不重读网址；找不到 → 被拒，写明哪一项。
 */
export function checkManualText(item: VerifyItem, intakeText: string): RereadCheck {
  const c = checkRereadText(item, intakeText);
  if (c.outcome !== "rejected") return c;
  return { ...c, reasonZh: `补页的正文里找不到${c.missing.map((f) => FIELD_ZH[f]).join("、")}` };
}

export const MANUAL_REASON_ZH = Object.freeze({
  /** 截图来的（不看网址）：数是人照着图抄的 */
  screenshot: "截图，人工抄录，需对照原图确认",
  notReread: "系统没有重读这个网址，不进建议区间",
  noUrl: "没有网址，系统没法重读，不进建议区间",
});

/**
 * 「人工提供，未复读」的原因句（提交人与日期只在证据表的原文一格写，这里不重复）：截图来的写「截图，人工抄录，需对照原图
 * 确认」；别的写「系统没有重读这个网址，不进建议区间」（没有网址另一句）
 */
export function manualReasonZh(item: Pick<VerifyItem, "url" | "intake">): string {
  if (item.intake?.kind === "screenshot") return MANUAL_REASON_ZH.screenshot;
  return item.url ? MANUAL_REASON_ZH.notReread : MANUAL_REASON_ZH.noUrl;
}

/**
 * 这条只能是「人工提供，未复读」（或更差）：人工补页的、截图来的（不看网址：截图里读出的数不自动采信），或网址不是官方
 * 来源的。官方网址的粘贴 / PDF / 书签小工具带来的照常走其余规则。
 */
export function isManualUnverifiable(item: Pick<VerifyItem, "source" | "url" | "intake">): boolean {
  if (item.source !== "manual") return false;
  return item.intake?.kind === "screenshot" || !isOfficialUrl(item.url);
}

/** 联邦数据重查的一行（只取比对要用的字段） */
export type OpenDataCheckRow = { vendorName: string; contractValue: number | null; referenceNumber: string | null; contractDate: string | null };

function centsOfNumber(v: number | null): bigint | null {
  return v === null || !Number.isFinite(v) ? null : BigInt(Math.round(v * 100));
}

/** 两笔合同额相差不超过 1 分（十进制精确） */
export function amountsMatch(x: string | null, y: string | null): boolean {
  const a = decFromString(x);
  const b = decFromString(y);
  if (!a || !b) return false;
  const d = decCents(a) - decCents(b);
  return d <= BigInt(1) && d >= BigInt(-1);
}

function quantitiesMatch(x: string | null, y: string | null): boolean {
  const a = decFromString(x);
  const b = decFromString(y);
  return a !== null && b !== null && decEq(a, b);
}

/**
 * 联邦数据记录按合同编号重查（规则 ②）：同编号的行里有一行中标方同名、合同额相差不超过 1 分 → 通过；有同编号的行但
 * 都对不上 → 被拒（写明哪一项）；查回来的行里没有这个编号（检索没命中也可能）→ 未能核对。
 */
export function checkOpenDataRows(item: VerifyItem, rows: ReadonlyArray<OpenDataCheckRow>): RereadCheck {
  const ref = (item.referenceNumber ?? "").trim().toLowerCase();
  const same = ref ? rows.filter((r) => (r.referenceNumber ?? "").trim().toLowerCase() === ref) : [];
  if (same.length === 0) return unverifiable(item, "重查联邦合同公开数据：查回来的行里没有这个合同编号");
  const amt = decFromString(item.amount);
  const mismatch = (row: OpenDataCheckRow): CheckField[] => {
    const m: CheckField[] = [];
    if (item.values.winner && compareCompanyNames(row.vendorName, item.values.winner).relation !== "SAME_NAME") m.push("winner");
    if (amt) {
      const c = centsOfNumber(row.contractValue);
      const d = c === null ? null : c - decCents(amt);
      if (d === null || d > BigInt(1) || d < BigInt(-1)) m.push("amount");
    }
    return m;
  };
  const hit = same.find((r) => mismatch(r).length === 0);
  if (!hit) {
    const missing = mismatch(same[0]!);
    return { recordId: item.recordId, outcome: "rejected", missing, reasonZh: `重查联邦合同公开数据：同编号那一行的${missing.map((f) => FIELD_ZH[f]).join("、")}对不上`, windows: [] };
  }
  const line = [hit.vendorName, hit.contractValue !== null ? `${hit.contractValue.toFixed(2)} CAD` : "", hit.contractDate ?? "", hit.referenceNumber ?? ""]
    .filter(Boolean)
    .join(" · ")
    .replace(/\s+/g, " ")
    .slice(0, WINDOW_MAX);
  const windows: RereadCheck["windows"] = [];
  for (const f of ["winner", "amount"] as const) if (item.values[f]) windows.push({ field: f, value: item.values[f]!, text: line });
  return { recordId: item.recordId, outcome: "ok", missing: [], reasonZh: null, windows };
}

/* ───────────────────────────── 模型的答案（只往下调） ───────────────────────────── */

export type ModelVerdict = "supports" | "not_supported" | "unclear";

/** 一条记录的模型结论：不支持 / 看不出的是哪几项（支持时为空） */
export type ModelAnswer = { verdict: ModelVerdict; fields: CheckField[] };

/**
 * 模型对交给它的记录的答案（`sentToModel` 里的记录号）：不支持 → 被拒；看不出 → 未能核对；支持 → 不变；没有答案（模型
 * 失败、漏答）→ 未能核对。没交给模型的记录（联邦数据：代码已按结构化字段比对完）不改。代码判的被拒、未能核对一律
 * 不改（模型只能往下调）。
 */
export function applyModelVerdicts(
  checks: ReadonlyArray<RereadCheck>,
  verdicts: ReadonlyMap<string, ModelAnswer> | null,
  sentToModel: ReadonlySet<string>,
): RereadCheck[] {
  return checks.map((c) => {
    if (c.outcome !== "ok" || !sentToModel.has(c.recordId)) return c;
    const v = verdicts?.get(c.recordId);
    const which = v && v.fields.length ? v.fields.map((f) => FIELD_ZH[f]).join("、") : "这个值";
    if (v?.verdict === "supports") return c;
    if (v?.verdict === "not_supported") return { ...c, outcome: "rejected", reasonZh: `AI 核对认为读到的文字说的不是这笔授标的${which}`, windows: [] };
    if (v?.verdict === "unclear") return { ...c, outcome: "unverifiable", reasonZh: `AI 核对看不出读到的文字是不是说的这笔授标的${which}`, windows: [] };
    return { ...c, outcome: "unverifiable", reasonZh: "没有拿到 AI 对这一条的核对结论", windows: [] };
  });
}

/* ───────────────────────────── ③④ 印证 ───────────────────────────── */

/** 合同编号归一：只留字母与数字（「RFT-2024-11」与「RFT 2024 11」是同一个编号） */
function refOf(i: VerifyItem): string {
  return (i.referenceNumber ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * 是不是同一笔授标：两边都有合同编号而不同 → 不是；两边都有中标方而三档是无关 → 不是；采购方都有而无关 → 不是；年份都有
 * 而不同 → 不是。其余要至少一项对得上：合同编号相同、中标方同名或建议同一实体、或合同额相差不超过 1 分。
 */
export function sameAward(a: VerifyItem, b: VerifyItem): boolean {
  const ra = refOf(a);
  const rb = refOf(b);
  if (ra && rb && ra !== rb) return false;
  const winnerRel = a.values.winner && b.values.winner ? compareCompanyNames(a.values.winner, b.values.winner).relation : null;
  if (winnerRel === "UNRELATED") return false;
  if (a.values.buyer && b.values.buyer && compareCompanyNames(a.values.buyer, b.values.buyer).relation === "UNRELATED") return false;
  if (a.year !== null && b.year !== null && a.year !== b.year) return false;
  return Boolean(ra && rb && ra === rb) || winnerRel === "SAME_NAME" || winnerRel === "SUGGEST_SAME_ENTITY" || amountsMatch(a.amount, b.amount);
}

export type Corroboration = {
  /** 每一项都印证了（或官方来源） */
  corroborated: boolean;
  /** 没印证的项 */
  uncorroborated: CheckField[];
  /** 中标方只在「建议同一实体」档对上：待确认的两个名字 */
  namePending: [string, string] | null;
};

/**
 * 印证（规则 ③④）：官方来源 → 直接算；否则中标方、合同额、数量每一项都要在另一条重读通过、可注册域名不同、且是同一笔
 * 授标（sameAward）的记录里找到相同的值（中标方三档为同名；只在「建议同一实体」档对上 → 公司名待确认）。
 */
export function corroborationOf(item: VerifyItem, others: ReadonlyArray<VerifyItem>): Corroboration {
  if (item.source === "open_data" || isOfficialUrl(item.url)) return { corroborated: true, uncorroborated: [], namePending: null };
  const domain = registrableDomainOf(item.url);
  // 人工补页的记录不给别的记录作印证（不算一个域名、不算官方来源；TREE-6 D5）
  const peers = others.filter((o) => o.source !== "manual" && o.recordId !== item.recordId && registrableDomainOf(o.url) !== domain && sameAward(item, o));
  const uncorroborated: CheckField[] = [];
  let namePending: [string, string] | null = null;
  if (item.values.winner) {
    const rels = peers.filter((o) => o.values.winner).map((o) => ({ o, rel: compareCompanyNames(item.values.winner!, o.values.winner!).relation }));
    if (!rels.some((x) => x.rel === "SAME_NAME")) {
      const sug = rels.find((x) => x.rel === "SUGGEST_SAME_ENTITY");
      if (sug) namePending = [item.values.winner, sug.o.values.winner!];
      else uncorroborated.push("winner");
    }
  }
  if (item.amount && !peers.some((o) => amountsMatch(item.amount, o.amount))) uncorroborated.push("amount");
  if (item.quantity && !peers.some((o) => quantitiesMatch(item.quantity, o.quantity))) uncorroborated.push("quantity");
  return { corroborated: uncorroborated.length === 0 && !namePending, uncorroborated, namePending };
}

/* ───────────────────────────── ⑥ 矛盾 ───────────────────────────── */

/** 一处矛盾：对方记录号与对不上的项 */
export type Contradiction = { with: string; fields: Array<"amount" | "quantity"> };

/**
 * 矛盾（规则 ⑥）：同一笔授标（合同编号都有时相同、中标方都有时不是无关、采购方不是无关、年份都有时相同，并且合同编号
 * 相同或中标方同名 / 建议同一实体）的两条，合同额（差超过 1 分）或数量不一样。认定「同一笔」的口径不比 sameAward 窄
 * （挑错复核：缺年份、公司名只差后缀的两条原来会被 sameAward 认成同一笔、却不算矛盾，互相矛盾的两条一起进了区间）。
 */
export function contradictionsOf(items: ReadonlyArray<VerifyItem>): Map<string, Contradiction[]> {
  const out = new Map<string, Contradiction[]>();
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      if (a.year !== null && b.year !== null && a.year !== b.year) continue;
      const ra = refOf(a);
      const rb = refOf(b);
      if (ra && rb && ra !== rb) continue;
      if (a.values.buyer && b.values.buyer && compareCompanyNames(a.values.buyer, b.values.buyer).relation === "UNRELATED") continue;
      const winnerRel = a.values.winner && b.values.winner ? compareCompanyNames(a.values.winner, b.values.winner).relation : null;
      if (winnerRel === "UNRELATED") continue;
      const winnerSame = winnerRel === "SAME_NAME" || winnerRel === "SUGGEST_SAME_ENTITY";
      if (!(ra && rb && ra === rb) && !winnerSame) continue;
      const fields: Array<"amount" | "quantity"> = [];
      if (a.amount !== null && b.amount !== null && !amountsMatch(a.amount, b.amount)) fields.push("amount");
      if (a.quantity !== null && b.quantity !== null && !quantitiesMatch(a.quantity, b.quantity)) fields.push("quantity");
      if (fields.length === 0) continue;
      out.set(a.recordId, [...(out.get(a.recordId) ?? []), { with: b.recordId, fields }]);
      out.set(b.recordId, [...(out.get(b.recordId) ?? []), { with: a.recordId, fields }]);
    }
  }
  return out;
}

/* ───────────────────────────── 最终状态 ───────────────────────────── */

export type RecordVerdict = { recordId: string; status: VerifyStatus; statusZh: string; reasonsZh: string[]; contradicts: string[] };

/** 230000.00 → 230,000.00（给人看的原因句） */
function money(s: string | null): string {
  if (!s) return "";
  const [ip, fp] = s.split(".");
  return `${ip!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fp ? `.${fp}` : ""}`;
}

/**
 * 每条记录的最终状态（一个）与原因（成立的都列）：人工剔除 > 被拒 > 未能核对 > 矛盾 > 公司名待确认 > 人工提供，未复读 >
 * 单一来源 > 口径不明 > 已核实。印证与矛盾只在重读通过、没被剔除的记录之间比。人工补页的记录（TREE-6）：截图来的、或网址
 * 不是官方来源 → 「人工提供，未复读」（不再看印证）；官方网址的别的方式 → 照常走其余规则；矛盾照常比。
 */
export function finalVerdicts(items: ReadonlyArray<VerifyItem>, checks: ReadonlyArray<RereadCheck>, excluded: ReadonlySet<string>): RecordVerdict[] {
  const byId = new Map(checks.map((c) => [c.recordId, c]));
  const itemById = new Map(items.map((i) => [i.recordId, i]));
  // 被人剔除的记录不再给别的记录作印证、也不再算矛盾（「这条不对」）
  const passed = items.filter((i) => byId.get(i.recordId)?.outcome === "ok" && !excluded.has(i.recordId));
  const contra = contradictionsOf(passed);
  return items.map((item) => {
    const reasons: string[] = [];
    const statuses: VerifyStatus[] = [];
    const c = byId.get(item.recordId);
    if (excluded.has(item.recordId)) {
      statuses.push("excluded");
      reasons.push("人工标成「不对」，已剔除");
    }
    if (!c) {
      statuses.push("unverifiable");
      reasons.push("没有核对到这一条");
    } else if (c.outcome !== "ok") {
      statuses.push(c.outcome === "rejected" ? "rejected" : "unverifiable");
      if (c.reasonZh) reasons.push(c.reasonZh);
    } else if (!excluded.has(item.recordId)) {
      for (const k of contra.get(item.recordId) ?? []) {
        const o = itemById.get(k.with);
        const parts = k.fields.map((f) =>
          f === "amount" ? `合同额（这条 ${money(item.amount)}，另一条 ${money(o?.amount ?? null)}）` : `数量（这条 ${item.quantity}，另一条 ${o?.quantity ?? ""}）`,
        );
        if (!statuses.includes("contradicted")) statuses.push("contradicted");
        reasons.push(`与同一笔授标的另一条记录${parts.join("、")}对不上，并排列出、不取平均`);
      }
      if (isManualUnverifiable(item)) {
        statuses.push("manual_unverified");
        reasons.push(manualReasonZh(item));
      } else {
        const co = corroborationOf(item, passed);
        if (co.namePending) {
          statuses.push("name_pending");
          reasons.push(`两个来源的中标方写法不同（「${co.namePending[0]}」与「${co.namePending[1]}」），待人确认是不是同一家`);
        }
        if (co.uncorroborated.length) {
          statuses.push("single_source");
          reasons.push(`${co.uncorroborated.map((f) => FIELD_ZH[f]).join("、")}只在一个非官方网站（${hostOf(item.url) || "来源网址"}）上读到`);
        }
      }
      if (item.basis.length === 0) {
        statuses.push("basis_unclear");
        reasons.push("口径不明（没写是否含安装、运费、多年期或多品项）");
      }
    }
    const status = statuses.length ? statuses.slice().sort((a, b) => statusRank(a) - statusRank(b))[0]! : "verified";
    return { recordId: item.recordId, status, statusZh: VERIFY_STATUS_ZH[status], reasonsZh: reasons, contradicts: (contra.get(item.recordId) ?? []).map((k) => k.with) };
  });
}

/**
 * 互证的已核实记录归成一笔授标（建议区间按「不同的授标」计数，同一笔授标的两个来源只算一个数据点）：已核实记录之间
 * 两两 sameAward 的连成一组；返回 记录号 → 组键（组里最小的记录号）
 */
export function awardKeysOf(items: ReadonlyArray<VerifyItem>, verifiedIds: ReadonlySet<string>): Map<string, string> {
  const vs = items.filter((i) => verifiedIds.has(i.recordId));
  const parent = new Map(vs.map((i) => [i.recordId, i.recordId]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  for (let i = 0; i < vs.length; i++) {
    for (let j = i + 1; j < vs.length; j++) {
      if (!sameAward(vs[i]!, vs[j]!)) continue;
      const a = find(vs[i]!.recordId);
      const b = find(vs[j]!.recordId);
      if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
    }
  }
  return new Map(vs.map((i) => [i.recordId, find(i.recordId)]));
}

/** 理由句：核对了几条，各状态几条（只列有的）；读取接口按剔除重算后也用它 */
export function verifySummaryZh(final: ReadonlyArray<{ statusZh: string }>, total: number): string {
  if (total === 0) return "没有要核对的记录";
  const counts = new Map<string, number>();
  for (const v of final) counts.set(v.statusZh, (counts.get(v.statusZh) ?? 0) + 1);
  return `核对 ${total} 条：${[...counts].map(([k, n]) => `${k} ${n} 条`).join("、")}`;
}

/* ───────────────────────────── ⑦ 换模型 ───────────────────────────── */

export type VerifierModelChoice = { model: string; switched: boolean; noteZh: string | null };

/**
 * 核对用哪个模型（规则 ⑦，D9）：在模型策略的主模型、备用模型里按这个先后取第一个查找各支没用过的——只用了主模型 →
 * 备用模型；只用了备用 → 主模型。两者都用过、主备相同或没有备用、查找没有记下用的模型 → 主模型，写明「未能换模型」。
 */
export function chooseVerifierModel(policy: { primary: string; fallback: string | null }, finderModels: ReadonlyArray<string>): VerifierModelChoice {
  const used = new Set(finderModels.filter(Boolean));
  const primary = policy.primary;
  const fallback = policy.fallback && policy.fallback !== primary ? policy.fallback : null;
  if (!fallback) return { model: primary, switched: false, noteZh: "未能换模型：主模型与备用模型是同一个（或没有备用模型），核对与查找用的是同一个模型" };
  if (used.size === 0) return { model: primary, switched: false, noteZh: "未能换模型：查找时没有记下用的是哪个模型，核对用主模型" };
  const pick = [primary, fallback].find((m) => !used.has(m));
  if (pick) return { model: pick, switched: true, noteZh: null };
  return { model: primary, switched: false, noteZh: "未能换模型：查找时主模型与备用模型都用过，核对用主模型" };
}
