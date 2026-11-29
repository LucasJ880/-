/**
 * BIDPAGE-5 AI 毛利建议 — 契约、中文与确定性整理（openspec change quote-margin-advice-market，design D3 / D5）
 *
 * 全是纯函数：请求校验、界面与接口的中文、货品关键词、检索词与外发闸、市场依据的文字、模型输出的整理
 *（夹取 5–40、区间、出处、计入规则、把握程度兜底）。「有没有市场依据」由这里的规则判，不让模型说了算。
 */
import { z } from "zod";
import { readBidLineMeta } from "@/lib/bid-page-v2/quote-line/contract";
import { normalizeBuyerName } from "@/lib/corporate-memory/normalize";
import { internalNumberTokens, outboundBlockReason } from "@/lib/tender-research-tree/guards";
import type { TavilyCallStatus } from "@/lib/tender-intel/tavily-client";
import type { MarginMarketRaw } from "@/lib/quote-engine/advisors";

/* ---------------------------------- 上限 ---------------------------------- */

export const MARGIN_ADVICE_MIN_PCT = 5;
export const MARGIN_ADVICE_MAX_PCT = 40;
/** 每次点击最多 2 次检索 + 1 次模型（spec「每次点击的调用上限」） */
export const MARGIN_ADVICE_MAX_SEARCHES = 2;
export const MARGIN_ADVICE_MAX_KEYWORDS = 8;
export const MARGIN_ADVICE_KEYWORD_MAX_CHARS = 80;
export const MARGIN_ADVICE_MAX_HITS = 8;
export const MARGIN_ADVICE_SNIPPET_MAX_CHARS = 400;
export const MARGIN_ADVICE_MAX_EVIDENCE = 10;
export const MARGIN_ADVICE_QUERY_MAX_CHARS = 200;

/**
 * 检索词里的英文固定词——发给检索服务的，不是界面文字（BIDPAGE-8 的界面中文守卫不该扫这里）。
 * 只与货品关键词、年份拼在一起（spec「检索词的外发闸」）。
 */
export const MARGIN_ADVICE_SEARCH_TERMS = { wholesale: "wholesale price", supplierCanada: "supplier price Canada" } as const;

/* ---------------------------------- 请求 ---------------------------------- */

const baseUpdatedAt = z.string().min(1).max(64);
export const marginAdviceRequestSchema = z.object({ baseUpdatedAt });
export const marginAdoptRequestSchema = z.object({ baseUpdatedAt, marginPct: z.number().finite().min(MARGIN_ADVICE_MIN_PCT).max(MARGIN_ADVICE_MAX_PCT) });
export type MarginAdviceRequest = z.infer<typeof marginAdviceRequestSchema>;
export type MarginAdoptRequest = z.infer<typeof marginAdoptRequestSchema>;

/* ---------------------------------- 文案 ---------------------------------- */

export const MARGIN_ADVICE_TEXT = {
  button: "AI 建议毛利率",
  loading: "正在查市场、算建议…（约半分钟）",
  dirty: "有没保存的修改，先保存再请 AI 建议",
  notComputed: "报价算不出来，先改好标红的行",
  zeroCost: "成本合计为 0，先填成本再请 AI 建议",
  changed: "报价刚被别人改过，请刷新后再请 AI 建议",
  budget: "本月 AI 费用额度已用完，请找组织管理员；毛利率没有改动",
  modelDown: "AI 暂时不可用，请稍后再试；毛利率没有改动",
  unreadable: "AI 返回的内容读不懂，请再点一次；毛利率没有改动",
  network: "没取到建议（网络问题），请稍后再试；毛利率没有改动",
  proMode: "这份报价是在专业模式里做的，AI 毛利建议请在专业模式里用",
  legacy: "这份是旧版报价单（外贸标准报价），这里不给 AI 毛利建议",
  noEvidence: "没有查到市场价格依据，仅按成本结构估计",
  clamped: "已按上下限收窄",
  noCategory: "没判断出品类",
  noRationale: "（AI 没写理由）",
  notCounted: "只作参考，不算市场依据",
  adopt: "采用",
  dismiss: "不采用",
  adoptDirty: "有没保存的修改，先保存再采用",
  adoptNotComputable: "按这个毛利率算不出报价：按售价算的比例合计到 100% 了",
  adoptOutOfRange: `采用的毛利率要在 ${MARGIN_ADVICE_MIN_PCT}% 到 ${MARGIN_ADVICE_MAX_PCT}% 之间`,
  adoptFailed: "没采用上，请稍后再试；毛利率没有改动",
  invalid: "提交的内容格式不对，请刷新后再试",
  headings: { reason: "理由", considerations: "考虑因素", sources: "出处", evidence: "用到的市场依据", search: "检索" },
} as const;

export const adoptedZh = (pct: number) => `已采用 AI 建议 ${pct}%`;

/** 「AI 建议毛利率」不可点的原因（spec「按钮的位置与可点条件」）；可点时 null。成本按编辑器上显示的引擎成本合计判 */
export function marginAdviceBlockZh(input: { dirty: boolean; computedOk: boolean; costTotal: number | null }): string | null {
  if (input.dirty) return MARGIN_ADVICE_TEXT.dirty;
  if (!input.computedOk) return MARGIN_ADVICE_TEXT.notComputed;
  if (!(input.costTotal != null && input.costTotal > 0)) return MARGIN_ADVICE_TEXT.zeroCost;
  return null;
}

export type MarginCategory = "BULK" | "STANDARD" | "SPECIALTY";
export const MARGIN_CATEGORY_ZH: Record<MarginCategory, string> = { BULK: "大宗通用", STANDARD: "常规", SPECIALTY: "特殊定制" };
export type MarginConfidence = "HIGH" | "MEDIUM" | "LOW";
export const MARGIN_CONFIDENCE_ZH: Record<MarginConfidence, string> = { HIGH: "高", MEDIUM: "中", LOW: "低" };

/* --------------------------------- 关键词 --------------------------------- */

type CostLineLike = { description: string | null; included: boolean; metadata: unknown };

/**
 * 货品关键词：只取计入的货品行（成本行身份 role = goods：逐行报价的品名 / 规格行、总价报价的货品明细行）。
 * 货品总数一项、大项、共用费用、预置项不取（design D3）。去重（不分大小写）、最多 8 条、每条最多 80 个字。
 */
export function goodsKeywords(lines: readonly CostLineLike[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    if (!l.included || readBidLineMeta(l.metadata)?.role !== "goods") continue;
    const text = (l.description ?? "").replace(/\s+/g, " ").trim().slice(0, MARGIN_ADVICE_KEYWORD_MAX_CHARS).trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= MARGIN_ADVICE_MAX_KEYWORDS) break;
  }
  return out;
}

/* ------------------------------ 检索词与外发闸 ------------------------------ */

/** 两条检索词：只由货品关键词、年份与固定英文词组成；没有关键词时一条也没有 */
export function buildSearchQueries(keywords: readonly string[], year: number): string[] {
  if (keywords.length === 0) return [];
  const q1 = `${keywords.slice(0, 3).join(" ")} ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} ${year}`;
  const q2 = `${keywords[0]} ${MARGIN_ADVICE_SEARCH_TERMS.supplierCanada} ${year}`;
  return [...new Set([q1, q2])].slice(0, MARGIN_ADVICE_MAX_SEARCHES);
}

/**
 * 外发闸（design D3）：复用调研树的 `outboundBlockReason`（内部数字、成本 / 毛利一类的词、认不清的数字、超长）
 * 再比对项目名、报价名、采购方名称。命中任一项就整条不发，不做局部删改。
 */
export function guardSearchQueries(
  queries: readonly string[],
  opts: { internalNumbers: ReadonlyArray<number | null | undefined>; names: ReadonlyArray<string | null | undefined> },
): { send: string[]; blocked: string[] } {
  const tokens = internalNumberTokens(opts.internalNumbers);
  const names = opts.names.map((n) => (n ? normalizeBuyerName(n) : "")).filter((n) => n.length >= 2);
  const send: string[] = [];
  const blocked: string[] = [];
  for (const q of queries) {
    const reason = outboundBlockReason(q, { internalNumbers: tokens, maxChars: MARGIN_ADVICE_QUERY_MAX_CHARS });
    const nq = normalizeBuyerName(q);
    const hitsName = names.some((n) => nq.includes(n));
    (reason || hitsName ? blocked : send).push(q);
  }
  return { send, blocked };
}

/* --------------------------------- 检索情况 --------------------------------- */

export type SearchNotRunReason = "gate_off" | "no_key" | "no_keywords" | "blocked";
export const SEARCH_NOT_RUN_ZH: Record<SearchNotRunReason, string> = {
  gate_off: "外部情报检索没开",
  no_key: "没配置检索",
  no_keywords: "没有货品关键词（只填了货品总数，或货品行没写品名）",
  blocked: "检索词被外发闸拦下",
};
const FAILURE_ZH: Partial<Record<TavilyCallStatus, string>> = {
  TIMEOUT: "超时",
  AUTH_ERROR: "检索的 key 无效",
  RATE_LIMITED: "被限流",
  PROVIDER_ERROR: "检索服务出错",
};

export type SearchHit = { title: string; url: string; snippet: string };
export type SearchStatus = "NOT_RUN" | "OK" | "EMPTY" | "FAILED";
export type SearchSummary = { status: SearchStatus; noteZh: string; ran: number };

export const notRunSummary = (reason: SearchNotRunReason): SearchSummary => ({ status: "NOT_RUN", noteZh: `这次没检索：${SEARCH_NOT_RUN_ZH[reason]}`, ran: 0 });

/** 按每条检索的状态汇总（spec「检索的情况照实写」）：有一条有结果 = OK；全是空 = 没找到；否则 = 失败（写明哪条） */
export function summarizeSearch(results: ReadonlyArray<{ status: TavilyCallStatus; hitCount: number }>, blockedCount = 0): SearchSummary {
  const blockedNote = blockedCount ? `；另有 ${blockedCount} 条检索词被外发闸拦下` : "";
  const total = results.reduce((s, r) => s + (r.status === "SUCCESS" ? r.hitCount : 0), 0);
  if (total > 0) return { status: "OK", noteZh: `查到 ${total} 条结果${blockedNote}`, ran: results.length };
  if (results.every((r) => r.status === "SUCCESS" || r.status === "EMPTY")) return { status: "EMPTY", noteZh: `查了没找到${blockedNote}`, ran: results.length };
  const parts = results.map((r, i) => `第 ${i + 1} 条${FAILURE_ZH[r.status] ?? "没找到"}`);
  return { status: "FAILED", noteZh: `检索失败（${parts.join("；")}）${blockedNote}`, ran: results.length };
}

/* --------------------------------- 市场依据 --------------------------------- */

export type MarginEvidenceKind = "award" | "benchmark" | "competitor" | "market";
export const MARGIN_EVIDENCE_KIND_ZH: Record<MarginEvidenceKind, string> = { award: "历史授标价", benchmark: "价格带", competitor: "对手价", market: "市场参考价" };
export type MarginEvidenceItem = { kind: MarginEvidenceKind; kindZh: string; textZh: string; counted: boolean };

const num = (v: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(v);

/** 授标分组与价格带只列出、不计入（不一定是同类货品）；对手价与市场参考价计入（design D2 / D5） */
export function awardEvidence(g: { scope: string; currency: string; sampleSize: number; min: number; median: number; max: number }): MarginEvidenceItem {
  return {
    kind: "award",
    kindZh: MARGIN_EVIDENCE_KIND_ZH.award,
    textZh: `本组织授标记录里同一采购方、他人中标的 ${g.sampleSize} 个样本（${g.scope}，不一定是同类货品）：最低 ${num(g.min)}、中位 ${num(g.median)}、最高 ${num(g.max)} ${g.currency}`,
    counted: false,
  };
}

export function benchmarkEvidence(b: { vendor: string | null; low: number | null; high: number | null; median: number | null; sampleSize: number | null; source: string | null }): MarginEvidenceItem | null {
  if (b.low == null && b.high == null && b.median == null) return null;
  const parts = [b.low != null ? `最低 ${num(b.low)}` : null, b.median != null ? `中位 ${num(b.median)}` : null, b.high != null ? `最高 ${num(b.high)}` : null].filter(Boolean).join("、");
  const basis =
    b.source === "incumbent_lead"
      ? `现任价格带（${b.vendor ?? "现任供应商"}，CAD，不一定是同类货品）`
      : `联邦合同对标（${b.vendor ?? "现任供应商"}${b.sampleSize ? `，${b.sampleSize} 个样本` : ""}，CAD，不一定是同类货品）`;
  return { kind: "benchmark", kindZh: MARGIN_EVIDENCE_KIND_ZH.benchmark, textZh: `${basis}：${parts} CAD`, counted: false };
}

/** 对手价：报价表助手存的；等于价格带中位数时不单列（读取时会把中位数预填成对手价） */
export function competitorEvidence(value: unknown, benchmarkMedian: number | null): MarginEvidenceItem | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  if (benchmarkMedian != null && Math.abs(value - benchmarkMedian) < 0.005) return null;
  return { kind: "competitor", kindZh: MARGIN_EVIDENCE_KIND_ZH.competitor, textZh: `报价表助手里人填的对手价：${num(value)} CAD`, counted: true };
}

export function marketEvidence(m: { productName: string; vendor: string | null; priceRaw: string; currency: string | null; unit: string | null }): MarginEvidenceItem {
  const who = m.vendor ? `（${m.vendor}）` : "";
  const unit = m.unit ? ` / ${m.unit}` : "";
  const ccy = m.currency ? `，${m.currency}` : "";
  return { kind: "market", kindZh: MARGIN_EVIDENCE_KIND_ZH.market, textZh: `${m.productName}${who}：${m.priceRaw}${unit}${ccy}（外部情报为本项目产品查到的，来源原文，未换汇）`, counted: true };
}

/* ------------------------------ 模型输出的整理 ------------------------------ */

const PRICE_RE = /(?:[$€£¥]\s?\d|\b(?:CAD|USD|CNY|RMB|EUR)\s?\$?\d|\d[\d,.]*\s?(?:CAD|USD|CNY|RMB|EUR|元|美元|加元))/i;
/** 摘要里带价格：货币符号或币种代码紧挨数字，或数字紧挨币种（design D5） */
export const hasPriceFragment = (text: string) => PRICE_RE.test(text);

export const isHttpUrl = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

const round1 = (v: number) => Math.round(v * 10) / 10;
const clampPct = (v: number) => Math.min(MARGIN_ADVICE_MAX_PCT, Math.max(MARGIN_ADVICE_MIN_PCT, v));
const finite = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export class MarginAdviceUnreadable extends Error {
  constructor() {
    super(MARGIN_ADVICE_TEXT.unreadable);
    this.name = "MarginAdviceUnreadable";
  }
}

export type MarginAdviceView = {
  category: MarginCategory | null;
  categoryZh: string;
  marginPct: number;
  low: number;
  high: number;
  clampedNoteZh: string | null;
  confidence: MarginConfidence;
  confidenceZh: string;
  noEvidenceNoteZh: string | null;
  rationaleZh: string;
  considerations: string[];
  sources: Array<{ title: string; url: string }>;
  evidence: MarginEvidenceItem[];
  countedEvidence: number;
  search: SearchSummary;
};

const CONF_RANK: Record<MarginConfidence, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

/**
 * 把模型原样给出的字段整理成页面上的建议（spec「建议值与区间的范围」「把握程度与没有市场依据」）：
 * - 建议值不是数 → 读不懂（422）；
 * - 夹到 5–40、保留一位小数，夹过写「已按上下限收窄」；区间颠倒互换、夹取、包含建议值；
 * - 出处只认落在检索结果里的序号、只放 http / https；
 * - 计入的依据 = 库里计入的条数 + 出处里摘要带价格的条数；为 0 → 「低」+ 固定句、出处清空；只有检索结果 → 最多「中」。
 */
export function normalizeAdvice(raw: MarginMarketRaw, ctx: { hits: readonly SearchHit[]; evidence: readonly MarginEvidenceItem[]; search: SearchSummary }): MarginAdviceView {
  const m0 = finite(raw.marginPct);
  if (m0 == null) throw new MarginAdviceUnreadable();
  const m1 = round1(m0);
  const m = clampPct(m1);
  let clamped = m !== m1;
  let low = finite(raw.low) ?? m;
  let high = finite(raw.high) ?? m;
  if (low > high) [low, high] = [high, low];
  low = round1(low);
  high = round1(high);
  const lowC = clampPct(low);
  const highC = clampPct(high);
  if (lowC !== low || highC !== high) clamped = true;
  low = Math.min(lowC, m);
  high = Math.max(highC, m);

  const category = raw.category === "BULK" || raw.category === "STANDARD" || raw.category === "SPECIALTY" ? raw.category : null;
  const idx = Array.isArray(raw.sourceIndexes) ? [...new Set((raw.sourceIndexes as unknown[]).map((i) => Number(i)).filter((i) => Number.isInteger(i) && i >= 0 && i < ctx.hits.length))] : [];
  const cited = idx.map((i) => ctx.hits[i]!).filter((h) => isHttpUrl(h.url));
  const countedStored = ctx.evidence.filter((e) => e.counted).length;
  const countedSearch = cited.filter((h) => hasPriceFragment(h.snippet)).length;
  const countedEvidence = countedStored + countedSearch;

  let confidence: MarginConfidence = raw.confidence === "HIGH" || raw.confidence === "MEDIUM" || raw.confidence === "LOW" ? raw.confidence : "LOW";
  if (countedEvidence === 0) confidence = "LOW";
  else if (countedStored === 0 && CONF_RANK[confidence] > CONF_RANK.MEDIUM) confidence = "MEDIUM";

  const considerations = Array.isArray(raw.considerations)
    ? (raw.considerations as unknown[]).filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 4).map((x) => x.slice(0, 200))
    : [];
  return {
    category,
    categoryZh: category ? MARGIN_CATEGORY_ZH[category] : MARGIN_ADVICE_TEXT.noCategory,
    marginPct: m,
    low,
    high,
    clampedNoteZh: clamped ? MARGIN_ADVICE_TEXT.clamped : null,
    confidence,
    confidenceZh: MARGIN_CONFIDENCE_ZH[confidence],
    noEvidenceNoteZh: countedEvidence === 0 ? MARGIN_ADVICE_TEXT.noEvidence : null,
    rationaleZh: typeof raw.rationaleZh === "string" && raw.rationaleZh.trim() ? raw.rationaleZh.slice(0, 1200) : MARGIN_ADVICE_TEXT.noRationale,
    considerations,
    sources: countedEvidence === 0 ? [] : cited.map((h) => ({ title: h.title, url: h.url })),
    evidence: [...ctx.evidence],
    countedEvidence,
    search: ctx.search,
  };
}

/* ---------------------------------- 结果 ---------------------------------- */

export type MarginAdviceResponse = { advice: MarginAdviceView; quoteUpdatedAt: string };
export type MarginAdoptResult = { quoteId: string; marginPct: number; updatedAt: string; messageZh: string };
