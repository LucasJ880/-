/**
 * analyzeQuote() · Phase 1 确定性分析（advisory，不改报价）。
 * 接口边界固定（summary/costConcentration/marginRisk/financingRisk/labourRisk/missingCostItems/warnings/recommendations），
 * 未来可换 AI 实现或叠加历史中标/市场数据——本轮禁止伪造市场数据。
 */

import type { QuoteCalcResult } from "./calc";
import type { TierResult, UnitEconomics } from "./standing-offer";
import { calcMessageZh } from "@/lib/bid-page-v2/zh-copy/rewrite";

/** 缺项提醒里的中文类别名（BIDPAGE-8 中文模式） */
const MISSING_LINE_ZH: Record<string, string> = { PERMIT: "许可", INSURANCE: "保险", PROJECT_MANAGEMENT: "项目管理", FREIGHT: "运费" };

export type QuoteAnalysis = {
  version: "quote-analyze/v1-deterministic";
  summary: string[];
  costConcentration: Array<{ category: string; pctOfSelling: number; pctOfCost: number }>;
  marginRisk: { level: "LOW" | "MEDIUM" | "HIGH"; grossMarginPct: number; note: string };
  financingRisk: { cashRequired: number; financingCost: number; pctOfSelling: number; note: string };
  labourRisk: { pctOfSelling: number; note: string } | null;
  missingCostItems: string[];
  warnings: string[];
  recommendations: string[];
  /** 未来情报钩子（本轮恒 null；禁伪造） */
  intelligence: { recommendedBidRange: null; basis: [] };
};

/** `zh`（BIDPAGE-8）：新页面开关开着时专业模式页要中文说明；不传 = 与改动前逐字相同 */
export function analyzeQuote(input: { quoteType: string; calc: QuoteCalcResult; standingOffer?: { unit: UnitEconomics | null; tiers: TierResult[] } | null; thresholds?: { high: number; medium: number }; zh?: boolean }): QuoteAnalysis {
  const c = input.calc;
  const zh = input.zh === true;
  const th = input.thresholds ?? { high: 8, medium: 12 };
  const pct = (cat: string) => c.breakdown.find((b) => b.category === cat)?.pctOfSelling ?? 0;
  const sum = (cats: string[]) => cats.reduce((s, x) => s + pct(x), 0);
  const summary: string[] = [];
  const material = sum(["MATERIAL", "PROCUREMENT"]);
  const labourSite = sum(["LABOUR", "EQUIPMENT", "SITE_GENERAL"]);
  if (material > 0) summary.push(zh ? `材料与货品占售价的 ${material.toFixed(1)}%。` : `Material represents ${material.toFixed(1)}% of final bid.`);
  if (labourSite > 0) summary.push(zh ? `人工与现场占售价的 ${labourSite.toFixed(1)}%。` : `Labour/site operations represent ${labourSite.toFixed(1)}%.`);
  summary.push(zh ? `税前报价 ${c.sellingPrice.toLocaleString("en-CA", { style: "currency", currency: "CAD" })}，毛利率 ${c.grossMarginPct.toFixed(1)}%（加成率 ${c.markupPct.toFixed(1)}%）。` : `Gross margin ${c.grossMarginPct.toFixed(1)}% (markup ${c.markupPct.toFixed(1)}%) on a bid of ${c.sellingPrice.toLocaleString("en-CA", { style: "currency", currency: "CAD" })}.`);
  const marginLevel: QuoteAnalysis["marginRisk"]["level"] = c.grossMarginPct < th.high ? "HIGH" : c.grossMarginPct < th.medium ? "MEDIUM" : "LOW";
  const missing: string[] = [];
  const has = (cat: string) => c.breakdown.some((b) => b.category === cat && b.amount > 0);
  if (!has("CONTINGENCY")) missing.push(zh ? "当前报价没有单列预备金。" : "Current quote has no explicit contingency.");
  if (input.quoteType === "PROJECT_SUPPLY_INSTALL") {
    for (const [cat, label] of [["PERMIT", "permit"], ["INSURANCE", "insurance"], ["PROJECT_MANAGEMENT", "project management"], ["FREIGHT", "freight"]] as const) if (!has(cat)) missing.push(zh ? `没有${MISSING_LINE_ZH[cat]}成本行。` : `No ${label} cost line.`);
  }
  const warnings = c.warnings.map((w) => (zh ? calcMessageZh(w.message) : w.message));
  const recommendations: string[] = [];
  if (pct("COMMISSION") > 0) recommendations.push(zh ? "销售提成会明显压低项目的实际毛利——请确认合同上确实要付。" : "Commission is revenue-based and materially reduces effective project margin — confirm it is contractual.");
  if (c.financingCost > 0 && c.cashRequired > 0) recommendations.push(zh ? `资金占用 ${c.cashRequired.toLocaleString()}，资金使用 ${c.financingCost.toLocaleString()}——看看付款条件或预付款能不能减少占用。` : `Financing cost ${c.financingCost.toLocaleString()} on ${c.cashRequired.toLocaleString()} cash required — check payment terms / deposit to reduce capital deployed.`);
  if (marginLevel === "HIGH") recommendations.push(zh ? `毛利率低于 ${th.high}%——提交前先看一下情景对比。` : `Gross margin below ${th.high}% — review scenarios before submission.`);
  if (input.quoteType === "STANDING_OFFER" && input.standingOffer?.tiers?.length) {
    const t = input.standingOffer.tiers;
    const frac = t.filter((x) => x.containersMath - Math.floor(x.containersMath) > 0.05 && x.containersProcurement > x.containersMath);
    if (frac.length) recommendations.push(zh ? `采购柜数向上取整了（${frac.map((x) => `${x.tierName}：${x.containersMath}→${x.containersProcurement}`).join("；")}）——不满一柜的那部分持有成本没算进每件的到岸成本。` : `Procurement containers are rounded up (${frac.map((x) => `${x.tierName}: ${x.containersMath}→${x.containersProcurement}`).join("; ")}) — carrying cost of the partial container is not in landed cost per piece.`);
  }
  return {
    version: "quote-analyze/v1-deterministic",
    summary,
    costConcentration: c.breakdown.filter((b) => b.category !== "PROFIT").slice(0, 6).map((b) => ({ category: b.category, pctOfSelling: b.pctOfSelling, pctOfCost: b.pctOfCost })),
    marginRisk: { level: marginLevel, grossMarginPct: c.grossMarginPct, note: marginLevel === "LOW" ? (zh ? "毛利率高于设定的门槛" : "margin above configured threshold") : zh ? "毛利率低于设定的门槛" : "margin below configured threshold" },
    financingRisk: { cashRequired: c.cashRequired, financingCost: c.financingCost, pctOfSelling: c.sellingPrice > 0 ? Math.round((c.cashRequired / c.sellingPrice) * 10000) / 100 : 0, note: zh ? "资金占用 = 收款前要先付的货品、物流、报关与关税" : "cash required = procurement + logistics + customs/duty before revenue" },
    labourRisk: labourSite > 0 ? { pctOfSelling: Math.round(labourSite * 100) / 100, note: labourSite > 35 ? (zh ? "人工占比高：工期一拖就直接吃掉毛利" : "labour-heavy: schedule overruns hit margin directly") : zh ? "人工占比适中" : "labour share moderate" } : null,
    missingCostItems: missing,
    warnings,
    recommendations,
    intelligence: { recommendedBidRange: null, basis: [] },
  };
}
