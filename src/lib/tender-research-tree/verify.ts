/**
 * 核对员（TREE-4）的纯函数：八条规则怎么判、状态与原因句。不读库、不联网、不调模型。
 *
 * ① 核对项只取「待核的值 + 网址」（不带子代理的摘录与推理）；② 重读后逐字找值（`verifyEvidence` / `numbersIn`）；
 * ③ 两个不同域名或一个官方来源；④ 公司名三档；⑤ 口径不明；⑥ 矛盾并排、只有已核实进区间；⑦ 换模型（verify-run.ts）；
 * ⑧ 人工剔除（exclusions.ts）。模型的答案只能把结果往下调。设计见 openspec/changes/research-cross-verify/design.md。
 */

import { numbersIn, verifyEvidence } from "@/lib/tender-rfq/inbound-contract";
import { compareCompanyNames } from "@/lib/tender-competition/company-identity";
import { decFromString, parseAmountValue, parseQuantityValue, decToFixed, type Dec } from "./awards";
import { recordsOf } from "./fork-rules";
import { isOfficialUrl, registrableDomainOf } from "./official-sources";
import { RESEARCH_TREE_LIMITS } from "./limits";
import type { ResearchAwardRecordV1, ResearchHandoffV1, ScopeBasisTag } from "./types";

/* ───────────────────────────── 状态 ───────────────────────────── */

export const VERIFY_STATUSES = [
  "excluded",
  "rejected",
  "unverifiable",
  "contradicted",
  "name_pending",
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
  source: "web" | "open_data";
  url: string;
  referenceNumber: string | null;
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

const FIELD_ZH: Record<CheckField, string> = { winner: "中标方", amount: "合同额", quantity: "数量" };

function norm(s: string): string {
  return String(s ?? "").normalize("NFKC").replace(/\p{Cf}/gu, "");
}

/** 数（十进制）在文字的数里（numbersIn；差不超过 1e-9） */
function decInText(d: Dec, text: string): boolean {
  const n = Number(decToFixed(d, Math.min(d.scale, 6)));
  return numbersIn(text).some((m) => Math.abs(m - n) < 1e-9);
}

/** 找到处前后 ≤200 字的原文：先找值的原文，再找数的写法 */
function windowAround(text: string, needles: string[]): string {
  const t = norm(text);
  const lower = t.toLowerCase();
  for (const n of needles) {
    const k = norm(n).trim().toLowerCase();
    if (!k) continue;
    const at = lower.indexOf(k);
    if (at >= 0) {
      const start = Math.max(0, at - 90);
      return t.slice(start, Math.min(t.length, at + k.length + 90)).replace(/\s+/g, " ").trim().slice(0, 200);
    }
  }
  return "";
}

/** 数的几种写法（23万 / 230,000 / 230000 / 230000.00），找上下文用 */
function numberForms(d: Dec): string[] {
  const s = decToFixed(d, 2);
  const [ip] = s.split(".");
  const withCommas = ip!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return [withCommas, ip!, s];
}

/**
 * 网页记录重读后逐字找值（规则 ②，代码判）：合同额与数量——原值逐字在页上，或解析出的数在页上的数里；中标方——
 * 名字逐字在页上（不计空白与大小写）。记录有的任一项找不到 → 被拒，写明哪一项。
 */
export function checkRereadText(item: VerifyItem, pageText: string): RereadCheck {
  const missing: CheckField[] = [];
  const windows: RereadCheck["windows"] = [];
  const text = String(pageText ?? "");
  const check = (field: CheckField) => {
    const value = item.values[field];
    if (!value) return;
    let ok = verifyEvidence(text, value);
    if (!ok && field !== "winner") {
      const d = field === "amount" ? decFromString(item.amount) ?? parseAmountValue(value) : decFromString(item.quantity) ?? parseQuantityValue(value);
      ok = d !== null && decInText(d, text);
    }
    if (!ok) {
      missing.push(field);
      return;
    }
    const d = field === "amount" ? decFromString(item.amount) : field === "quantity" ? decFromString(item.quantity) : null;
    windows.push({ field, value, text: windowAround(text, [value, ...(d ? numberForms(d) : [])]) });
  };
  check("winner");
  check("amount");
  check("quantity");
  if (missing.length > 0) {
    return { recordId: item.recordId, outcome: "rejected", missing, reasonZh: `重读后页面上找不到${missing.map((f) => FIELD_ZH[f]).join("、")}`, windows: [] };
  }
  return { recordId: item.recordId, outcome: "ok", missing: [], reasonZh: null, windows };
}

/** 重读没读到：未能核对 */
export function unverifiable(item: VerifyItem, reasonZh: string): RereadCheck {
  return { recordId: item.recordId, outcome: "unverifiable", missing: [], reasonZh, windows: [] };
}

/** 联邦数据重查的一行（只取比对要用的字段） */
export type OpenDataCheckRow = { vendorName: string; contractValue: number | null; referenceNumber: string | null; contractDate: string | null };

/** 联邦数据记录按合同编号重查：同编号的行中标方相同、合同额差不超过 1 分 → 通过；没有这一行或对不上 → 被拒 */
export function checkOpenDataRows(item: VerifyItem, rows: ReadonlyArray<OpenDataCheckRow>): RereadCheck {
  const ref = (item.referenceNumber ?? "").trim().toLowerCase();
  const row = rows.find((r) => (r.referenceNumber ?? "").trim().toLowerCase() === ref && ref !== "");
  if (!row) return { recordId: item.recordId, outcome: "rejected", missing: [], reasonZh: "重查联邦合同公开数据：没有这个合同编号", windows: [] };
  const missing: CheckField[] = [];
  if (item.values.winner && compareCompanyNames(row.vendorName, item.values.winner).relation !== "SAME_NAME") missing.push("winner");
  const amt = decFromString(item.amount);
  if (amt) {
    const want = Number(decToFixed(amt, 2));
    if (row.contractValue === null || Math.abs(row.contractValue - want) > 0.005) missing.push("amount");
  }
  if (missing.length > 0) {
    return { recordId: item.recordId, outcome: "rejected", missing, reasonZh: `重查联邦合同公开数据：${missing.map((f) => FIELD_ZH[f]).join("、")}对不上`, windows: [] };
  }
  const line = [row.vendorName, row.contractValue !== null ? `${row.contractValue.toFixed(2)} CAD` : "", row.contractDate ?? "", row.referenceNumber ?? ""].filter(Boolean).join(" · ").slice(0, 200);
  const windows: RereadCheck["windows"] = [];
  for (const f of ["winner", "amount"] as const) if (item.values[f]) windows.push({ field: f, value: item.values[f]!, text: line });
  return { recordId: item.recordId, outcome: "ok", missing: [], reasonZh: null, windows };
}

/* ───────────────────────────── 模型的答案（只往下调） ───────────────────────────── */

export type ModelVerdict = "supports" | "not_supported" | "unclear";

/**
 * 模型对每条重读通过的记录的答案：不支持 → 被拒；看不出 → 未能核对；支持 → 不变。没有答案（模型失败、漏了这一条）→
 * 未能核对。代码判的被拒、未能核对一律不改（模型只能往下调）。
 */
export function applyModelVerdicts(checks: ReadonlyArray<RereadCheck>, verdicts: ReadonlyMap<string, ModelVerdict> | null): RereadCheck[] {
  return checks.map((c) => {
    if (c.outcome !== "ok") return c;
    const v = verdicts?.get(c.recordId);
    if (v === "supports") return c;
    if (v === "not_supported") return { ...c, outcome: "rejected", reasonZh: "AI 核对认为读到的文字说的不是这笔授标的这个值", windows: [] };
    if (v === "unclear") return { ...c, outcome: "unverifiable", reasonZh: "AI 核对看不出读到的文字是不是说的这笔授标", windows: [] };
    return { ...c, outcome: "unverifiable", reasonZh: "没有拿到 AI 对这一条的核对结论", windows: [] };
  });
}

/* ───────────────────────────── ③④ 印证 ───────────────────────────── */

function sameAmount(x: string | null, y: string | null): boolean {
  const a = decFromString(x);
  const b = decFromString(y);
  return a !== null && b !== null && Math.abs(Number(decToFixed(a, 2)) - Number(decToFixed(b, 2))) <= 0.005;
}
function sameQuantity(x: string | null, y: string | null): boolean {
  const a = decFromString(x);
  const b = decFromString(y);
  return a !== null && b !== null && decToFixed(a, 3) === decToFixed(b, 3);
}

/** 是不是同一笔授标：采购方三档不是无关（都有时），年份都有时相同，且至少有一项（中标方 / 合同编号 / 金额）对得上 */
function sameAward(a: VerifyItem, b: VerifyItem): boolean {
  if (a.values.buyer && b.values.buyer && compareCompanyNames(a.values.buyer, b.values.buyer).relation === "UNRELATED") return false;
  if (a.year !== null && b.year !== null && a.year !== b.year) return false;
  const refSame = Boolean(a.referenceNumber && b.referenceNumber && a.referenceNumber.trim().toLowerCase() === b.referenceNumber.trim().toLowerCase());
  const winnerRel = a.values.winner && b.values.winner ? compareCompanyNames(a.values.winner, b.values.winner).relation : null;
  return refSame || winnerRel === "SAME_NAME" || winnerRel === "SUGGEST_SAME_ENTITY" || sameAmount(a.amount, b.amount);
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
 * 授标的记录里找到相同的值（中标方三档为同名；只在「建议同一实体」档对上 → 公司名待确认）。
 */
export function corroborationOf(item: VerifyItem, others: ReadonlyArray<VerifyItem>): Corroboration {
  if (item.source === "open_data" || isOfficialUrl(item.url)) return { corroborated: true, uncorroborated: [], namePending: null };
  const domain = registrableDomainOf(item.url);
  const peers = others.filter((o) => o.recordId !== item.recordId && registrableDomainOf(o.url) !== domain && sameAward(item, o));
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
  if (item.amount && !peers.some((o) => sameAmount(item.amount, o.amount))) uncorroborated.push("amount");
  if (item.quantity && !peers.some((o) => sameQuantity(item.quantity, o.quantity))) uncorroborated.push("quantity");
  return { corroborated: uncorroborated.length === 0 && !namePending, uncorroborated, namePending };
}

/* ───────────────────────────── ⑥ 矛盾 ───────────────────────────── */

/** 矛盾（规则 ⑥）：同一笔授标（采购方不是无关、年份相同，且中标方同名或合同编号相同）的两条，合同额或数量不一样 */
export function contradictionsOf(items: ReadonlyArray<VerifyItem>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      if (a.year === null || b.year === null || a.year !== b.year) continue;
      if (a.values.buyer && b.values.buyer && compareCompanyNames(a.values.buyer, b.values.buyer).relation === "UNRELATED") continue;
      const refSame = Boolean(a.referenceNumber && b.referenceNumber && a.referenceNumber.trim().toLowerCase() === b.referenceNumber.trim().toLowerCase());
      const winnerSame = Boolean(a.values.winner && b.values.winner && compareCompanyNames(a.values.winner, b.values.winner).relation === "SAME_NAME");
      if (!refSame && !winnerSame) continue;
      const amountDiff = a.amount !== null && b.amount !== null && !sameAmount(a.amount, b.amount);
      const quantityDiff = a.quantity !== null && b.quantity !== null && !sameQuantity(a.quantity, b.quantity);
      if (!amountDiff && !quantityDiff) continue;
      out.set(a.recordId, [...(out.get(a.recordId) ?? []), b.recordId]);
      out.set(b.recordId, [...(out.get(b.recordId) ?? []), a.recordId]);
    }
  }
  return out;
}

/* ───────────────────────────── 最终状态 ───────────────────────────── */

export type RecordVerdict = { recordId: string; status: VerifyStatus; statusZh: string; reasonsZh: string[]; contradicts: string[] };

/**
 * 每条记录的最终状态（一个）与原因（成立的都列）：人工剔除 > 被拒 > 未能核对 > 矛盾 > 公司名待确认 > 单一来源 >
 * 口径不明 > 已核实。印证与矛盾只在重读通过的记录之间比。
 */
export function finalVerdicts(items: ReadonlyArray<VerifyItem>, checks: ReadonlyArray<RereadCheck>, excluded: ReadonlySet<string>): RecordVerdict[] {
  const byId = new Map(checks.map((c) => [c.recordId, c]));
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
      const cs = contra.get(item.recordId);
      if (cs && cs.length) {
        statuses.push("contradicted");
        reasons.push(`与另外 ${cs.length} 条同一笔授标的金额或数量对不上，并排列出、不取平均`);
      }
      const co = corroborationOf(item, passed);
      if (co.namePending) {
        statuses.push("name_pending");
        reasons.push(`两个来源的中标方写法不同（「${co.namePending[0]}」与「${co.namePending[1]}」），待人确认是不是同一家`);
      }
      if (co.uncorroborated.length) {
        statuses.push("single_source");
        reasons.push(`${co.uncorroborated.map((f) => FIELD_ZH[f]).join("、")}只有一个非官方来源`);
      }
      if (item.basis.length === 0) {
        statuses.push("basis_unclear");
        reasons.push("口径不明（没写是否含安装、运费、多年期或多品项）");
      }
    }
    const status = statuses.length ? statuses.slice().sort((a, b) => statusRank(a) - statusRank(b))[0]! : "verified";
    return { recordId: item.recordId, status, statusZh: VERIFY_STATUS_ZH[status], reasonsZh: reasons, contradicts: contra.get(item.recordId) ?? [] };
  });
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
  if (!fallback) return { model: primary, switched: false, noteZh: "未能换模型：模型策略里主模型与备用模型相同（或没有备用），核对与查找用的是同一个模型" };
  if (used.size === 0) return { model: primary, switched: false, noteZh: "未能换模型：查找各支没有记下用过的模型，核对用主模型" };
  const pick = [primary, fallback].find((m) => !used.has(m));
  if (pick) return { model: pick, switched: true, noteZh: null };
  return { model: primary, switched: false, noteZh: "未能换模型：查找各支主模型与备用模型都用过，核对用主模型" };
}
