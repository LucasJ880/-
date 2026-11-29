/**
 * BIDPAGE-5 AI 毛利建议 — 契约、中文与确定性整理（openspec change quote-margin-advice-market，design D3 / D5）
 *
 * 全是纯函数：请求校验、界面与接口的中文、货品关键词、检索词与外发闸、市场依据的文字、模型输出的整理
 *（夹取 5–40、区间、出处与原文价格核对、计入规则、把握程度兜底、理由里没依据的价格说法去掉）。
 * 「有没有市场依据」由这里的规则判，不让模型说了算。
 *
 * 这份文件前端也用（margin-advice.tsx）：只许引用能进浏览器的模块。检索词的外发闸要用调研树的守卫（会带进服务端的
 * 网页读取模块），放在只给服务端用的 outbound.ts（审查 ④ 阻断：前端构建失败）。
 */
import { z } from "zod";
import { readBidLineMeta } from "@/lib/bid-page-v2/quote-line/contract";
import { readLumpMeta } from "@/lib/bid-page-v2/lump-sum/contract";
import { formatMoneyZh } from "@/lib/bid-page-v2/next-step";
import { normalizeBuyerName } from "@/lib/corporate-memory/normalize";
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
export const MARGIN_ADVICE_RATIONALE_MAX_CHARS = 1200;
export const MARGIN_ADVICE_CONSIDERATION_MAX_CHARS = 200;

/**
 * 检索词里的英文固定词——发给检索服务的，不是界面文字（BIDPAGE-8 的界面中文守卫要排除这里）。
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
  loading: "正在请 AI 建议…（一般半分钟左右）",
  dirty: "有修改还没保存：先保存或放弃修改，再请 AI 建议",
  notComputed: "还算不出报价：先按「还算不出报价」那条提示改好，再请 AI 建议",
  zeroCost: "成本合计为 0，先填成本再请 AI 建议",
  changed: "这份报价刚被别人改过（也可能是你在专业模式里改的），请刷新后再请 AI 建议",
  budget: "本月 AI 费用额度已用完，请找组织管理员；毛利率没有改动",
  modelDown: "AI 暂时不可用，请稍后再试；毛利率没有改动",
  unreadable: "AI 返回的内容读不懂，请再点一次；毛利率没有改动",
  network: "没取到建议（网络问题），请稍后再试；毛利率没有改动",
  proMode: "这份报价是在专业模式里做的，AI 毛利建议请在专业模式里用",
  legacy: "这份是旧版报价单（外贸标准报价），这里不给 AI 毛利建议",
  noEvidence: "没有查到市场价格依据，仅按成本结构估计",
  referenceOnly: "下面列的价格信息与链接只作参考，不计入",
  clamped: "已按上下限收窄",
  noCategory: "没判断出",
  noRationale: "（AI 没写理由）",
  scrubbedAll: "AI 的理由里写了没有依据的市场价格或检索结果，已去掉；这条建议只按成本结构估计",
  scrubbedAllCounted: "AI 的理由里写的价格或检索说法和下面列的价格信息对不上，已去掉；请对照下面的价格信息看这条建议",
  scrubbedSome: (n: number) => `理由里有 ${n} 句没有依据的价格或「查过」的说法，已去掉`,
  notCounted: "只作参考，不计入把握程度",
  sourceNoPrice: "摘要里没有可核对的价格，不计入",
  adopt: "采用",
  dismiss: "不采用",
  adoptDirty: "有修改还没保存，不能采用；保存或放弃修改后这条建议会收起，要再请一次 AI 建议",
  adoptChanged: "这份报价刚被别人改过（也可能是你在专业模式里改的），这次没采用：请刷新后再请 AI 建议",
  adoptNotComputable: "按这个毛利率算不出报价：目标毛利率加上按售价算的各项比例，合计到了 100% 或以上；毛利率没有改动",
  adoptOutOfRange: `采用的毛利率要在 ${MARGIN_ADVICE_MIN_PCT}% 到 ${MARGIN_ADVICE_MAX_PCT}% 之间`,
  adoptFailed: "采用没成功，请稍后再试；毛利率没有改动",
  invalid: "提交的内容格式不对，请刷新后再试",
  headings: { reason: "理由", considerations: "考虑因素", sources: "出处", evidence: "项目里已有的价格信息", search: "网络检索" },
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

/** 交给模型的成本结构用中文类别名（附录 A；不是界面文字，界面不显示成本结构） */
export const COST_CATEGORY_ZH: Record<string, string> = {
  MATERIAL: "材料",
  PROCUREMENT: "货品（供应商货值）",
  LOGISTICS: "物流",
  FREIGHT: "运费",
  CUSTOMS: "报关费",
  DUTY: "关税",
  LABOUR: "人工",
  EQUIPMENT: "设备",
  SITE_GENERAL: "场地",
  ENGINEERING: "深化图",
  PERMIT: "许可",
  COMPLIANCE: "检测 / 验收",
  PROJECT_MANAGEMENT: "项目管理",
  INSURANCE: "保险",
  BOND: "保函",
  FINANCING: "资金使用",
  WAREHOUSING: "仓储",
  ADMIN: "管理费",
  COMMISSION: "销售提成",
  CONTINGENCY: "预备金",
  CASH_ALLOWANCE: "现金备用金",
};
export const costCategoryZh = (c: string) => COST_CATEGORY_ZH[c] ?? "其它";

/* --------------------------------- 关键词 --------------------------------- */

type CostLineLike = { description: string | null; notes?: string | null; included: boolean; metadata: unknown };

const cleanKeyword = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, MARGIN_ADVICE_KEYWORD_MAX_CHARS).trim();

/**
 * 货品关键词：只取计入的货品行（成本行身份 role = goods：逐行报价的品名 / 规格行、总价报价的货品明细行）；
 * 总价报价只填了货品总数时，取货品一项的备注（人写的「报价行说明」）。大项、共用费用、预置项不取（design D3）。
 * 去重（不分大小写）、最多 8 条、每条最多 80 个字。
 */
export function goodsKeywords(lines: readonly CostLineLike[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (text: string) => {
    if (!text) return;
    const key = text.toLowerCase();
    if (seen.has(key) || out.length >= MARGIN_ADVICE_MAX_KEYWORDS) return;
    seen.add(key);
    out.push(text);
  };
  for (const l of lines) if (l.included && readBidLineMeta(l.metadata)?.role === "goods") push(cleanKeyword(l.description));
  if (out.length === 0) for (const l of lines) if (l.included && readLumpMeta(l.metadata)?.key === "goods_total") push(cleanKeyword(l.notes));
  return out;
}

const normNames = (names: ReadonlyArray<string | null | undefined>) => names.map((n) => (n ? normalizeBuyerName(n) : "")).filter((n) => n.length >= 3);
/** 含项目名、报价名、采购方名称的文字（规范化后整段出现）——检索与模型都不给（spec「不输出与不外发的内容」） */
export function mentionsNames(text: string, names: ReadonlyArray<string | null | undefined>): boolean {
  const nt = normalizeBuyerName(text);
  return normNames(names).some((n) => nt.includes(n));
}
export function stripNamedKeywords(keywords: readonly string[], names: ReadonlyArray<string | null | undefined>): string[] {
  return keywords.filter((k) => !mentionsNames(k, names));
}

/* ------------------------------ 检索词与外发闸 ------------------------------ */

/** 两条检索词：只由货品关键词、年份与固定英文词组成；没有关键词时一条也没有 */
export function buildSearchQueries(keywords: readonly string[], year: number): string[] {
  if (keywords.length === 0) return [];
  const q1 = `${keywords.slice(0, 3).join(" ")} ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} ${year}`;
  const q2 = `${keywords[0]} ${MARGIN_ADVICE_SEARCH_TERMS.supplierCanada} ${year}`;
  return [...new Set([q1, q2])].slice(0, MARGIN_ADVICE_MAX_SEARCHES);
}

/** 检索词里要过外发闸的部分：去掉代码拼上的固定英文词与年份（它们是常量；年份不该撞上内部金额，交叉验证建议 2） */
export function searchQueryCore(query: string, year: number): string {
  for (const term of Object.values(MARGIN_ADVICE_SEARCH_TERMS)) {
    const tail = ` ${term} ${year}`;
    if (query.endsWith(tail)) return query.slice(0, -tail.length);
  }
  return query;
}

/** 检索结果里提到项目名、报价名或采购方名称的，不交给模型（spec「不输出与不外发的内容」） */
export function dropNamedHits<T extends { title: string; snippet: string }>(hits: readonly T[], names: ReadonlyArray<string | null | undefined>): { kept: T[]; dropped: number } {
  const kept = hits.filter((h) => !mentionsNames(`${h.title} ${h.snippet}`, names));
  return { kept, dropped: hits.length - kept.length };
}

/* --------------------------------- 检索情况 --------------------------------- */

export type SearchNotRunReason = "gate_off" | "no_key" | "no_keywords" | "blocked";
export const SEARCH_NOT_RUN_ZH: Record<SearchNotRunReason, string> = {
  gate_off: "外部情报检索没开，需管理员开启",
  no_key: "没配置检索服务，需管理员配置",
  no_keywords: "没有货品关键词：货品行没写品名，或总价报价只填了货品总数、备注也没写",
  blocked: "检索词里带了内部金额或项目、采购方名称，为保密没发出去",
};
const FAILURE_ZH: Partial<Record<TavilyCallStatus, string>> = {
  TIMEOUT: "检索超时",
  AUTH_ERROR: "检索服务的密钥无效（请找管理员）",
  RATE_LIMITED: "检索服务限流，请稍后再试",
  PROVIDER_ERROR: "检索服务出错",
};

export type SearchHit = { title: string; url: string; snippet: string };
export type SearchStatus = "NOT_RUN" | "OK" | "EMPTY" | "FAILED";
export type SearchSummary = { status: SearchStatus; noteZh: string; ran: number };

export const notRunSummary = (reason: SearchNotRunReason): SearchSummary => ({ status: "NOT_RUN", noteZh: `这次没检索（${SEARCH_NOT_RUN_ZH[reason]}）`, ran: 0 });

/**
 * 按每条检索的状态汇总（spec「检索的情况照实写」）：有一条有结果 = 查到（另一条失败也写出来）；全是空 = 没找到；
 * 否则 = 失败（写明哪条）。条数按去重后交给 AI 的写。
 */
export function summarizeSearch(results: ReadonlyArray<{ status: TavilyCallStatus; hitCount: number }>, opts: { uniqueHits: number; blockedCount?: number; namedHits?: number }): SearchSummary {
  const blockedNote = `${opts.blockedCount ? `；另有 ${opts.blockedCount} 条检索词因含内部信息没发出` : ""}${opts.namedHits ? `；另有 ${opts.namedHits} 条结果提到了项目、报价或采购方名称，没交给 AI` : ""}`;
  const failed = results.map((r, i) => (r.status === "SUCCESS" || r.status === "EMPTY" ? null : `第 ${i + 1} 条${FAILURE_ZH[r.status] ?? "检索失败"}`)).filter(Boolean);
  if (opts.uniqueHits > 0) return { status: "OK", noteZh: `查到 ${opts.uniqueHits} 条结果${failed.length ? `（${failed.join("；")}）` : ""}${blockedNote}`, ran: results.length };
  if (failed.length === 0) return { status: "EMPTY", noteZh: `查了没找到${blockedNote}`, ran: results.length };
  const parts = results.map((r, i) => (r.status === "SUCCESS" || r.status === "EMPTY" ? `第 ${i + 1} 条没找到` : `第 ${i + 1} 条${FAILURE_ZH[r.status] ?? "检索失败"}`));
  return { status: "FAILED", noteZh: `检索失败（${parts.join("；")}）${blockedNote}`, ran: results.length };
}

/* --------------------------------- 市场依据 --------------------------------- */

export type MarginEvidenceKind = "award" | "benchmark" | "competitor" | "market";
export const MARGIN_EVIDENCE_KIND_ZH: Record<MarginEvidenceKind, string> = { award: "历史授标价", benchmark: "价格带", competitor: "对手价", market: "市场参考价" };
export type MarginEvidenceItem = { kind: MarginEvidenceKind; kindZh: string; textZh: string; counted: boolean; url: string | null };

const money = (v: number, currency: string) => formatMoneyZh(v, currency);

/** 授标分组与价格带只列出、不计入（不一定是同类货品）；对手价与市场参考价计入（design D2 / D5） */
export function awardEvidence(g: { scope: string | null; currency: string; sampleSize: number; min: number; median: number; max: number }): MarginEvidenceItem {
  const scope = g.scope ? `（范围：${g.scope}）` : "";
  return {
    kind: "award",
    kindZh: MARGIN_EVIDENCE_KIND_ZH.award,
    textZh: `同一采购方以往别家中标 ${g.sampleSize} 笔${scope}：${money(g.min, g.currency)} – ${money(g.max, g.currency)}，中位 ${money(g.median, g.currency)}（合同总额，不一定是同类货品）`,
    counted: false,
    url: null,
  };
}

export function benchmarkEvidence(b: { vendor: string | null; low: number | null; high: number | null; median: number | null; sampleSize: number | null; source: string | null }): MarginEvidenceItem | null {
  if (b.low == null && b.high == null && b.median == null) return null;
  const range = b.low != null && b.high != null ? `${money(b.low, "CAD")} – ${money(b.high, "CAD")}` : b.low != null ? `最低 ${money(b.low, "CAD")}` : b.high != null ? `最高 ${money(b.high, "CAD")}` : "";
  const median = b.median != null ? `${range ? "，" : ""}中位 ${money(b.median, "CAD")}` : "";
  const who = b.source === "incumbent_lead" ? `现任供应商${b.vendor ? ` ${b.vendor}` : ""}的价格带` : `联邦合同对标${b.vendor ? `（${b.vendor}${b.sampleSize ? `，${b.sampleSize} 笔` : ""}）` : b.sampleSize ? `（${b.sampleSize} 笔）` : ""}`;
  return { kind: "benchmark", kindZh: MARGIN_EVIDENCE_KIND_ZH.benchmark, textZh: `${who} ${range}${median}（不一定是同类货品）`, counted: false, url: null };
}

/** 对手价：报价表助手存的；等于价格带中位数时不单列（读取时会把中位数预填成对手价） */
export function competitorEvidence(value: unknown, benchmarkMedian: number | null): MarginEvidenceItem | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  if (benchmarkMedian != null && Math.abs(value - benchmarkMedian) < 0.005) return null;
  return { kind: "competitor", kindZh: MARGIN_EVIDENCE_KIND_ZH.competitor, textZh: `报价表助手里填的 ${money(value, "CAD")}`, counted: true, url: null };
}

export function marketEvidence(m: { productName: string; vendor: string | null; priceRaw: string; currency: string | null; unit: string | null; url?: string | null }): MarginEvidenceItem {
  const who = m.vendor ? `（${m.vendor}）` : "";
  const unit = m.unit && !m.priceRaw.includes(m.unit) ? ` / ${m.unit}` : "";
  const ccy = m.currency ? `${m.currency}，` : "";
  return { kind: "market", kindZh: MARGIN_EVIDENCE_KIND_ZH.market, textZh: `${m.productName}${who} ${m.priceRaw}${unit}（${ccy}外部情报查到的原文价格，未换汇）`, counted: true, url: m.url && isHttpUrl(m.url) ? m.url : null };
}

/* ------------------------------ 模型输出的整理 ------------------------------ */

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const CODES = "CAD|USD|CNY|RMB|EUR|GBP";
const YEAR = /^(?:19|20)\d{2}$/;
/** 币种的写法（汇率识别用）：代码区分大小写，符号，英文与中文币种名 */
const CUR = `(?:${CODES}|U\\.?S\\.?\\s?[Dd]ollars?|[Cc]anadian\\s[Dd]ollars?|[Dd]ollars?|美元|加元|人民币|欧元|英镑|C\\$|US\\$|\\$|€|£|¥)`;
const NUM = `\\d[\\d.,]*`;
/**
 * 汇率写法（整段去掉，不算价格；交叉验证两轮实测）：
 * - 等式两边都写了币种：「1 USD = 1.37 CAD」「1 USD = CAD 1.37」「1 US dollar = 1.37 CAD」「1 USD equals 1.37 CAD」「1 USD → 1.37 CAD」「1 美元兑 1.37 加元」；
 * - 币种对：「USD/CAD 1.37」「USD-CAD 1.37」「USD to CAD 1.37」「美元兑加元 1.37」「加元兑美元汇率 0.73 美元」；
 * - 「CAD 1.37 per USD」「1.37 CAD per US dollar」。
 * 价格区间「$40 to $50」「CAD 45-60」不算汇率。币种对先去（「加元兑美元汇率 0.73 美元」整段去掉，不让等式那条只吃掉「加元兑美元」）。
 */
const FX_RES = [
  new RegExp(`(?:\\b(?:${CODES})\\s?(?:\\/|-|to|兑)\\s?(?:${CODES})\\b|(?:美元|加元|人民币|欧元|英镑)兑(?:美元|加元|人民币|欧元|英镑))(?:\\s?(?:汇率|rate|exchange rate))?(?:\\s?${NUM}(?:\\s?${CUR})?)?`, "g"),
  new RegExp(`(?:${NUM}\\s?)?${CUR}\\s?(?:${NUM})?\\s?(?:=|＝|兑|→|\\bequals\\b)\\s?(?:${NUM}\\s?)?${CUR}(?:\\s?${NUM})?`, "g"),
  new RegExp(`(?:${CUR}\\s?${NUM}|${NUM}\\s?${CUR})\\s?per\\s(?:1\\s)?(?:${CODES}|U\\.?S\\.?\\s?[Dd]ollars?|[Cc]anadian\\s[Dd]ollars?|美元|加元)(?![A-Za-z])`, "g"),
];
/**
 * 紧跟在型号、零件号字样后面的（「Model CAD300」「Part no. EUR 2210」「SKU USD 45-RB」）不算价格。
 * part / item / ref / cat 后面要跟 no. / number / # / 冒号才算（「per item CAD 45」照算），都按整词认（「bobcat $45」照算）
 */
const PART_BEFORE_RE = /(?:\b(?:model|sku)\b\.?\s*(?:no\.?|number|#)?|\b(?:part|item|ref|cat)\b\.?\s*(?:no\.?|number|#|[:：])|型号|货号|编号|料号|款号)\s*[:#：]?\s*$/i;
/** 数字后面连着字母的（「USD 45-RB」「$12x」）不算价格；「CAD 45-60」这种区间照算 */
const NOT_GLUED = "(?![\\w-]*[A-Za-z])";
const SYMBOL_RE = new RegExp(`(?:C\\$|US\\$|\\$|€|£|¥)\\s?(\\d[\\d,]*(?:\\.\\d+)?)${NOT_GLUED}`, "g");
const CODE_BEFORE_RE = new RegExp(`\\b(?:${CODES})\\s?\\$?\\s?(\\d[\\d,]*(?:\\.\\d+)?)${NOT_GLUED}`, "g");
const CODE_AFTER_RE = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s?(?:${CODES})(?![-\\w])`, "g");
const ZH_AFTER_RE = /(\d[\d,]*(?:\.\d+)?)\s?(?:元|美元|加元|人民币)(?!旦)/g;

/** 文字里的价格（数字部分，去掉千分位）：币种符号或代码（区分大小写）紧挨数字、或数字紧挨币种；年份、汇率、型号 / 零件号写法不算 */
export function priceNumbersIn(text: string): string[] {
  let s = String(text ?? "");
  for (const re of FX_RES) s = s.replace(re, (m) => " ".repeat(m.length));
  const out: string[] = [];
  for (const re of [SYMBOL_RE, CODE_BEFORE_RE, CODE_AFTER_RE, ZH_AFTER_RE]) {
    for (const m of s.matchAll(re)) {
      const n = m[1]!.replace(/,/g, "");
      if (YEAR.test(n)) continue;
      if (PART_BEFORE_RE.test(s.slice(Math.max(0, (m.index ?? 0) - 24), m.index ?? 0))) continue;
      out.push(n);
    }
  }
  return out;
}
/** 带价格（design D5） */
export const hasPriceFragment = (text: string) => priceNumbersIn(text).length > 0;
/** 数字的规范写法：去千分位、去小数末尾的 0（「260,000.00」与「260000」相同，「260」不同） */
const canonNum = (n: string) => {
  const v = Number(String(n).replace(/,/g, ""));
  return Number.isFinite(v) ? String(v) : "";
};
/** 文字里按价格写法出现的数字（规范写法）：依据原文里的年份、尺寸、件数不算（交叉验证复核建议 d） */
const priceSetOf = (texts: readonly string[]) => new Set(texts.flatMap((t) => priceNumbersIn(t).map(canonNum)).filter(Boolean));
/**
 * 模型给的原文价格核对得上（spec「把握程度与没有市场依据」）：逐字出现在摘要里，本身是价格写法，且它的每个价格数字
 * 都是摘要里按价格写法出现的数字——摘要里只是年份、汇率或型号写法时不算（交叉验证应改 1）
 */
export function sourcePriceMatches(priceRaw: string | null | undefined, snippet: string): boolean {
  const pr = squash(String(priceRaw ?? ""));
  if (!pr || !squash(snippet).includes(pr)) return false;
  const own = priceNumbersIn(pr).map(canonNum);
  if (own.length === 0) return false;
  const inSnippet = new Set(priceNumbersIn(snippet).map(canonNum));
  return own.every((n) => inSnippet.has(n));
}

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

export type MarginAdviceSource = { title: string; url: string; counted: boolean };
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
  scrubbedNoteZh: string | null;
  considerations: string[];
  sources: MarginAdviceSource[];
  evidence: MarginEvidenceItem[];
  countedEvidence: number;
  search: SearchSummary;
};

const CONF_RANK: Record<MarginConfidence, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };
/** 说「查过 / 市场价」的话（没有依据时整句去掉） */
const CLAIM_RE = /市场价|市场调研|市场行情|行情|市价|检索|搜索|查到|查了|查询|调研显示|批发价|零售价|网上|电商|公开资料|据了解/;
/** 说「上网查过」的话（这次没有检索结果交给 AI 时，不管有没有依据都整句去掉） */
const SEARCH_CLAIM_RE = /检索|搜索|网上|上网|联网|在线查/;
/** 中文数字写的价格（核对不了原文，一律当没有依据）：带十 / 百 / 千 / 万，或至少两位（「统一元件」的「一元」不算） */
const CN_PRICE_RE = /(?:[零〇一二两三四五六七八九]*[十百千万][零〇一二两三四五六七八九十百千万]*|[零〇一二两三四五六七八九]{2,})\s?(?:元(?![件素旦器])|美元|加元)/;
/** 不带币种的单价写法（「35/㎡」「120 每米」）：数字也当价格核对 */
const UNIT_PRICE_RE = /(\d[\d,]*(?:\.\d+)?)\s?(?:\/|每)\s?(?:㎡|m²|m2|平方米|平米|平方|sq\.?\s?ft|sqft|each|个|件|套|幅|樘|米)/gi;
/** 说的是这份报价自己的成本（照抄成本数时才放行），且没有说市场、对手、同类一类的话（交叉验证第二次复核建议 1） */
const OWN_COST_RE = /成本|货品|货值|运费|海运|关税|报关|合计|费用|管理费|资金|提成|安装/;
const MARKET_TALK_RE = /市场|对手|竞品|同行|中标|授标|同类|类似|行业|别家/;
/** 句子里说的价格数字：价格写法 + 不带币种的单价写法 */
const claimedPriceNumbers = (t: string) => [...priceNumbersIn(t), ...[...t.matchAll(UNIT_PRICE_RE)].map((m) => m[1]!.replace(/,/g, ""))];
const splitSentences = (s: string) => s.split(/(?<=[。！？；;!?\n])/).filter((x) => x.trim());
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * 去掉理由里没有依据的价格说法（design D5，审查 ⑦ 应改 2，交叉验证应改 2 / 建议 1、4）：
 * - 这次没有检索结果交给 AI 时：说「检索 / 搜索 / 网上」的句子整句去掉；
 * - 用中文数字写价格的句子整句去掉（核对不了）；
 * - 没有计入的依据时：提到价格（含不带币种的单价写法）或「市场价 / 查到 / 批发价 / 公开资料…」的句子整句去掉；
 * - 有依据时：带价格的句子，价格的每个数字（规范写法）要与某条计入的依据或摘要原文里按价格写法出现的一个数字相同，否则整句去掉；
 * - 照抄这份报价自己的成本数（成本合计、各类成本）、说的是成本、又不说市场价 / 查过 / 对手 / 同类 / 中标的句子不算没有依据。
 * 只看价格与「查过」类说法，不碰百分数。
 */
export function scrubClaims(
  texts: readonly string[],
  opts: { counted: boolean; groundTexts: readonly string[]; searched: boolean; ownNumbers?: ReadonlyArray<number | null | undefined> },
): { kept: string[]; removed: number } {
  const ground = priceSetOf(opts.groundTexts);
  const own = new Set((opts.ownNumbers ?? []).filter((n): n is number => typeof n === "number" && Number.isFinite(n)).map((n) => canonNum(String(n))));
  let removed = 0;
  const kept: string[] = [];
  for (const t of texts) {
    const claim = CLAIM_RE.test(t);
    // 价格数字有依据：在计入的依据 / 摘要原文里按价格写法出现过；或是这份报价自己的成本数（交给 AI 的成本合计与各类成本），
    // 且这句说的是成本（成本 / 货品 / 运费…），不说市场价、查过、对手、同类、中标一类的话
    const ownCost = !claim && OWN_COST_RE.test(t) && !MARKET_TALK_RE.test(t);
    const supported = (n: string) => (opts.counted && ground.has(canonNum(n))) || (ownCost && own.has(canonNum(n)));
    const bad =
      (!opts.searched && SEARCH_CLAIM_RE.test(t)) ||
      CN_PRICE_RE.test(t) ||
      (!opts.counted && claim) ||
      claimedPriceNumbers(t).some((n) => !supported(n));
    if (bad) removed += 1;
    else kept.push(t);
  }
  return { kept, removed };
}

/**
 * 把模型原样给出的字段整理成页面上的建议（spec「建议值与区间的范围」「把握程度与没有市场依据」）：
 * - 建议值不是数 → 读不懂（422）；
 * - 夹到 5–40、保留一位小数，夹过写「已按上下限收窄」；区间只在低、高都是数时才互换，再夹取、包含建议值；
 * - 出处只认落在检索结果里的序号、只放 http / https；模型另给的原文价格逐字出现在那条摘要里、且是价格，才计入；
 * - 计入的依据 = 库里计入的条数 + 计入的出处条数；为 0 → 「低」+ 固定句；只有检索结果 → 最多「中」；
 * - 理由与考虑因素里没有依据的价格说法整句去掉。
 */
export function normalizeAdvice(
  raw: MarginMarketRaw,
  ctx: { hits: readonly SearchHit[]; evidence: readonly MarginEvidenceItem[]; search: SearchSummary; ownNumbers?: ReadonlyArray<number | null | undefined> },
): MarginAdviceView {
  const m0 = finite(raw.marginPct);
  if (m0 == null) throw new MarginAdviceUnreadable();
  const m1 = round1(m0);
  const m = clampPct(m1);
  let clamped = m !== m1;
  const lo0 = finite(raw.low);
  const hi0 = finite(raw.high);
  let low = lo0 ?? m;
  let high = hi0 ?? m;
  if (lo0 != null && hi0 != null && low > high) [low, high] = [high, low];
  low = round1(low);
  high = round1(high);
  const lowC = clampPct(low);
  const highC = clampPct(high);
  if (lowC !== low || highC !== high) clamped = true;
  low = Math.min(lowC, m);
  high = Math.max(highC, m);

  const category = raw.category === "BULK" || raw.category === "STANDARD" || raw.category === "SPECIALTY" ? raw.category : null;
  const idx = Array.isArray(raw.sourceIndexes) ? [...new Set((raw.sourceIndexes as unknown[]).map((i) => Number(i)).filter((i) => Number.isInteger(i) && i >= 0 && i < ctx.hits.length))] : [];
  const priceByIdx = new Map<number, string>();
  if (Array.isArray(raw.sourcePrices)) {
    for (const p of raw.sourcePrices as unknown[]) {
      if (!p || typeof p !== "object") continue;
      const i = Number((p as { index?: unknown }).index);
      const pr = (p as { priceRaw?: unknown }).priceRaw;
      if (Number.isInteger(i) && typeof pr === "string" && pr.trim()) priceByIdx.set(i, squash(pr));
    }
  }
  const sources: MarginAdviceSource[] = idx
    .map((i) => ({ i, h: ctx.hits[i]! }))
    .filter(({ h }) => isHttpUrl(h.url))
    .map(({ i, h }) => {
      const counted = sourcePriceMatches(priceByIdx.get(i), h.snippet);
      return { title: h.title, url: h.url, counted };
    });
  const countedStored = ctx.evidence.filter((e) => e.counted).length;
  const countedSearch = sources.filter((s) => s.counted).length;
  const countedEvidence = countedStored + countedSearch;

  let confidence: MarginConfidence = raw.confidence === "HIGH" || raw.confidence === "MEDIUM" || raw.confidence === "LOW" ? raw.confidence : "LOW";
  if (countedEvidence === 0) confidence = "LOW";
  else if (countedStored === 0 && CONF_RANK[confidence] > CONF_RANK.MEDIUM) confidence = "MEDIUM";

  // 理由与考虑因素：没有依据的价格 / 「查过」说法整句去掉
  const groundTexts = [...ctx.evidence.filter((e) => e.counted).map((e) => e.textZh), ...sources.filter((s) => s.counted).map((s) => ctx.hits.find((h) => h.url === s.url)?.snippet ?? "")];
  const rationaleRaw = typeof raw.rationaleZh === "string" && raw.rationaleZh.trim() ? raw.rationaleZh : "";
  const scrub = { counted: countedEvidence > 0, groundTexts, searched: ctx.hits.length > 0, ownNumbers: ctx.ownNumbers };
  const r = scrubClaims(splitSentences(rationaleRaw), scrub);
  const considerationsRaw = Array.isArray(raw.considerations) ? (raw.considerations as unknown[]).filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
  const c = scrubClaims(considerationsRaw, scrub);
  const removed = r.removed + c.removed;
  const rationale = r.kept.join("").trim();
  const rationaleZh = rationale ? clip(rationale, MARGIN_ADVICE_RATIONALE_MAX_CHARS) : rationaleRaw && r.removed ? (countedEvidence > 0 ? MARGIN_ADVICE_TEXT.scrubbedAllCounted : MARGIN_ADVICE_TEXT.scrubbedAll) : MARGIN_ADVICE_TEXT.noRationale;

  const hasReference = ctx.evidence.length > 0 || sources.length > 0;
  return {
    category,
    categoryZh: category ? MARGIN_CATEGORY_ZH[category] : MARGIN_ADVICE_TEXT.noCategory,
    marginPct: m,
    low,
    high,
    clampedNoteZh: clamped ? MARGIN_ADVICE_TEXT.clamped : null,
    confidence,
    confidenceZh: MARGIN_CONFIDENCE_ZH[confidence],
    noEvidenceNoteZh: countedEvidence === 0 ? `${MARGIN_ADVICE_TEXT.noEvidence}${hasReference ? `；${MARGIN_ADVICE_TEXT.referenceOnly}` : ""}` : null,
    rationaleZh,
    scrubbedNoteZh: removed > 0 && rationale ? MARGIN_ADVICE_TEXT.scrubbedSome(removed) : null,
    considerations: c.kept.slice(0, 4).map((x) => clip(x, MARGIN_ADVICE_CONSIDERATION_MAX_CHARS)),
    sources,
    evidence: [...ctx.evidence],
    countedEvidence,
    search: ctx.search.status === "OK" && countedSearch === 0 ? { ...ctx.search, noteZh: `${ctx.search.noteZh}，结果里没有可用的价格` } : ctx.search,
  };
}

/* ---------------------------------- 结果 ---------------------------------- */

export type MarginAdviceResponse = { advice: MarginAdviceView; quoteUpdatedAt: string };
export type MarginAdoptResult = { quoteId: string; marginPct: number; updatedAt: string; messageZh: string };
