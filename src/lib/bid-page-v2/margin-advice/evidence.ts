/**
 * BIDPAGE-5 AI 毛利建议 — 项目里已入库的市场依据（openspec change quote-margin-advice-market，design D2）
 *
 * 只读、不新发检索、不写任何表：
 *   - 历史授标价：本组织授标记录里同一采购方、他人中标、同口径同币种、不少于 3 个样本（CHAIN-2 的判定，授标记录没接通时不读）；
 *   - 价格带：现任价格带或联邦合同对标（调查室 summaryJson）；
 *   - 对手价：报价表助手存的（等于价格带中位数时不单列）；
 *   - 市场参考价：外部情报存的（来源原文与原币种，不换汇）。
 * 每类单独兜底：读取出错当作这一类没有，不报错。文字里提到项目名、报价名或采购方名称的条目不列（这些文字会交给模型）。
 */
import { db } from "@/lib/db";
import { isT4AwardSchemaReady } from "@/lib/tender-intel/award-flags";
import { listOthersAwardsForBuyer } from "@/lib/tender-intel/sourcing-suggestions";
import { buildAwardColumn, buildMarketColumn } from "@/lib/tender-intel/sourcing-suggestions-pure";
import { PRICING_INPUTS_KEY, readPricingBenchmark } from "@/lib/tender-pricing/project-context";
import { MARGIN_ADVICE_MAX_EVIDENCE, awardEvidence, benchmarkEvidence, competitorEvidence, marketEvidence, mentionsNames, type MarginEvidenceItem } from "./contract";

type Names = ReadonlyArray<string | null | undefined>;

const MAX_AWARD_GROUPS = 3;

function warn(what: string, err: unknown) {
  console.warn(`[bid-page-v2/margin-advice] 读${what}出错，当作没有`, err instanceof Error ? err.message : err);
}

async function awardItems(orgId: string, buyer: string | null, awardsReady: boolean, names: Names): Promise<MarginEvidenceItem[]> {
  if (!awardsReady || !buyer?.trim()) return [];
  try {
    const [{ rows, orgName }, { deriveAwardIntelligence }] = await Promise.all([listOthersAwardsForBuyer(orgId, buyer), import("@/lib/tender-intel/award-intelligence")]);
    const groups = deriveAwardIntelligence(rows, { ownWinnerNames: [orgName] }).comparablePricing.groups;
    const col = buildAwardColumn({ schemaReady: true, projectBuyer: buyer, groups });
    // 口径是授标原文的范围，可能带采购方 / 项目名称：带了就不写口径（这些文字会交给模型）
    return col.status === "ok" ? col.groups.slice(0, MAX_AWARD_GROUPS).map((g) => awardEvidence({ ...g, scope: g.scope && !mentionsNames(g.scope, names) ? g.scope : null })) : [];
  } catch (err) {
    warn("授标记录", err);
    return [];
  }
}

async function roomSummary(orgId: string, projectId: string): Promise<Record<string, unknown> | null> {
  try {
    const room = await db.bidIntelligenceRoom.findUnique({ where: { projectId }, select: { orgId: true, summaryJson: true } });
    return room && room.orgId === orgId && room.summaryJson && typeof room.summaryJson === "object" && !Array.isArray(room.summaryJson) ? (room.summaryJson as Record<string, unknown>) : null;
  } catch (err) {
    warn("调查室", err);
    return null;
  }
}

/** 市场参考价的来源网址：按原始记录（品名 + 价格原文）找到它的 sourceIndex，再取 sources[i].url */
function marketSourceUrl(marketPricing: unknown, item: { productName: string; priceRaw: string }): string | null {
  const m = marketPricing as { benchmarks?: unknown; sources?: unknown } | null;
  const list = Array.isArray(m?.benchmarks) ? (m!.benchmarks as Array<Record<string, unknown>>) : [];
  const raw = list.find((b) => b && typeof b === "object" && String(b.productName ?? "").trim() === item.productName && String(b.priceRaw ?? "").trim() === item.priceRaw);
  const idx = raw ? Number(raw.sourceIndex) : NaN;
  const sources = Array.isArray(m?.sources) ? (m!.sources as Array<Record<string, unknown>>) : [];
  const url = Number.isInteger(idx) && idx >= 0 && idx < sources.length ? sources[idx]?.url : null;
  return typeof url === "string" ? url : null;
}

function summaryItems(sj: Record<string, unknown> | null): MarginEvidenceItem[] {
  if (!sj) return [];
  const out: MarginEvidenceItem[] = [];
  let median: number | null = null;
  try {
    const b = readPricingBenchmark(sj);
    median = b.median;
    const item = benchmarkEvidence(b);
    if (item) out.push(item);
  } catch (err) {
    warn("价格带", err);
  }
  try {
    const inputs = sj[PRICING_INPUTS_KEY];
    const competitor = inputs && typeof inputs === "object" ? (inputs as Record<string, unknown>).competitorPriceCad : null;
    const item = competitorEvidence(competitor, median);
    if (item) out.push(item);
  } catch (err) {
    warn("对手价", err);
  }
  try {
    const col = buildMarketColumn(sj.marketPricing);
    if (col.status === "ok") out.push(...col.items.map((item) => marketEvidence({ ...item, url: marketSourceUrl(sj.marketPricing, item) })));
  } catch (err) {
    warn("市场参考价", err);
  }
  return out;
}

export async function loadMarketEvidence(input: { orgId: string; projectId: string; buyer: string | null; names?: Names; awardsReady?: boolean }): Promise<MarginEvidenceItem[]> {
  const [awards, sj] = await Promise.all([awardItems(input.orgId, input.buyer, input.awardsReady ?? isT4AwardSchemaReady(), input.names ?? []), roomSummary(input.orgId, input.projectId)]);
  // 文字里提到项目名、报价名或采购方名称的（市场参考价的品名 / 商家、价格带的供应商等）不列、不交给模型（spec「不输出与不外发的内容」）
  return [...awards, ...summaryItems(sj)].filter((item) => !mentionsNames(item.textZh, input.names ?? [])).slice(0, MARGIN_ADVICE_MAX_EVIDENCE);
}
