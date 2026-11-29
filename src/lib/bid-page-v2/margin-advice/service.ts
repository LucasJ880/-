/**
 * BIDPAGE-5 AI 毛利建议 — 服务（openspec change quote-margin-advice-market，design D4 / D6 / D7 / D8）
 *
 * 取建议：先核对后花钱（修改时间 → 锁定 → 引擎算得出 → 成本 > 0 → 月度 AI 费用预检），
 *   再读已入库的市场依据、做至多 2 条检索（外部情报总闸 + key + 关键词 + 外发闸），调一次 `adviseMargin`，最后确定性整理。
 *   取建议不写库。
 * 采用：5–40、引擎按新毛利率算得出、按读取时的修改时间写 `pricingRate`，再重算快照，写一条只用结构化键的审计。
 *
 * `adviseFromLoaded` 不碰库，测试用假检索（fetchImpl）、假模型（complete）与环境变量数调用次数；生产代码不留测试开关。
 */
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit/logger";
import { precheckMonthlyAiCost } from "@/lib/capabilities/governance/precheck";
import { AdvisorError, adviseMargin, type MarginAdviseDeps, type MarginMarketRaw } from "@/lib/quote-engine/advisors";
import { FROZEN_STATUSES } from "@/lib/quote-engine/contract";
import { QUOTE_AUDIT_ACTIONS, QUOTE_AUDIT_TARGET, QuoteEngineError, computeForQuote, getQuote, snapshotQuote, type QuoteRecord } from "@/lib/quote-engine/service";
import { isExternalIntelEnabled } from "@/lib/tender-intel/canadabuys";
import { tavilySearchDetailed } from "@/lib/tender-intel/tavily-client";
import { hasWebSearchKey } from "@/lib/tender-intel/websearch";
import { isLineModeQuote } from "../quote-line/contract";
import { D, QUOTE_CHANGED_ZH, frozenZh } from "../quote-line/service";
import { isLumpSumQuote } from "../lump-sum/contract";
import {
  MARGIN_ADVICE_MAX_HITS,
  MARGIN_ADVICE_SNIPPET_MAX_CHARS,
  MARGIN_ADVICE_TEXT,
  MarginAdviceUnreadable,
  adoptedZh,
  buildSearchQueries,
  goodsKeywords,
  guardSearchQueries,
  normalizeAdvice,
  notRunSummary,
  summarizeSearch,
  type MarginAdoptRequest,
  type MarginAdoptResult,
  type MarginAdviceRequest,
  type MarginAdviceResponse,
  type MarginAdviceView,
  type MarginEvidenceItem,
  type SearchHit,
  type SearchSummary,
} from "./contract";
import { loadMarketEvidence } from "./evidence";

export const AI_MARGIN_ADVICE_VIA = "ai_margin_advice";

export type MarginAdviceDeps = {
  env?: NodeJS.ProcessEnv;
  /** 换检索的网络请求（测试用假的，零网络） */
  fetchImpl?: typeof fetch;
  /** 换模型调用 */
  complete?: MarginAdviseDeps["complete"];
  /** 换月度 AI 费用预检 */
  precheck?: (o: { orgId: string; userId: string }) => Promise<{ allowed: boolean }>;
  now?: () => Date;
};

const isFrozen = (status: string) => (FROZEN_STATUSES as readonly string[]).includes(status);
const round1 = (v: number) => Math.round(v * 10) / 10;
const BUSINESS_TYPE_ZH: Record<string, string> = { SUPPLY_ONLY: "只供货", PROJECT_SUPPLY_INSTALL: "供货并安装" };

/** 只收新页面的逐行与总价报价；报价不属于这个项目（或组织）→ 404 */
async function loadAdviceQuote(quoteId: string, projectId: string, orgId: string): Promise<QuoteRecord> {
  const q = await getQuote(quoteId, projectId);
  if (q.orgId !== orgId) throw new QuoteEngineError("QUOTE_NOT_FOUND", "报价不存在", 404);
  if (q.quoteType === "CUSTOM") throw new QuoteEngineError("NOT_BID_QUOTE", MARGIN_ADVICE_TEXT.legacy, 409);
  if (!isLineModeQuote(q) && !isLumpSumQuote(q)) throw new QuoteEngineError("PRO_MODE_QUOTE", MARGIN_ADVICE_TEXT.proMode, 409);
  return q;
}

const currentMarginOf = (q: Pick<QuoteRecord, "pricingMethod" | "pricingRate">): number | null =>
  q.pricingMethod === "MARGIN_ON_REVENUE" && q.pricingRate != null ? Number(q.pricingRate) : null;

/* --------------------------------- 取建议 --------------------------------- */

export type LoadedAdviceInput = {
  orgId: string;
  userId: string;
  currency: string;
  quoteType: string;
  entryModeZh: string;
  businessTypeZh: string | null;
  currentMarginPct: number | null;
  baseCost: number;
  breakdown: Array<{ category: string; amount: number }>;
  keywords: string[];
  evidence: MarginEvidenceItem[];
  /** 外发闸用：成本行金额、成本合计、税前报价、项目估值、我方报价、中标价 */
  internalNumbers: Array<number | null | undefined>;
  /** 外发闸用：项目名、报价名、采购方 */
  names: Array<string | null | undefined>;
};

async function runSearch(input: LoadedAdviceInput, deps: MarginAdviceDeps): Promise<{ hits: SearchHit[]; summary: SearchSummary }> {
  const env = deps.env ?? process.env;
  if (!isExternalIntelEnabled(env)) return { hits: [], summary: notRunSummary("gate_off") };
  if (!hasWebSearchKey(env)) return { hits: [], summary: notRunSummary("no_key") };
  const queries = buildSearchQueries(input.keywords, (deps.now?.() ?? new Date()).getFullYear());
  if (queries.length === 0) return { hits: [], summary: notRunSummary("no_keywords") };
  const { send, blocked } = guardSearchQueries(queries, { internalNumbers: input.internalNumbers, names: input.names });
  if (send.length === 0) return { hits: [], summary: notRunSummary("blocked") };
  const results = await Promise.all(send.map((q) => tavilySearchDetailed(q, { env, fetchImpl: deps.fetchImpl, snippetMaxChars: MARGIN_ADVICE_SNIPPET_MAX_CHARS })));
  const byUrl = new Map<string, SearchHit>();
  for (const r of results) for (const h of r.hits) if (!byUrl.has(h.url)) byUrl.set(h.url, { title: h.title, url: h.url, snippet: h.snippet });
  return { hits: [...byUrl.values()].slice(0, MARGIN_ADVICE_MAX_HITS), summary: summarizeSearch(results.map((r) => ({ status: r.status, hitCount: r.hits.length })), blocked.length) };
}

/** 不碰库的一段：预检 → 检索 → 一次模型 → 整理（spec「每次点击的调用上限」） */
export async function adviseFromLoaded(input: LoadedAdviceInput, deps: MarginAdviceDeps = {}): Promise<MarginAdviceView> {
  if (!(input.baseCost > 0)) throw new QuoteEngineError("ZERO_COST", MARGIN_ADVICE_TEXT.zeroCost, 422);
  const budget = await (deps.precheck ?? precheckMonthlyAiCost)({ orgId: input.orgId, userId: input.userId });
  if (!budget.allowed) throw new QuoteEngineError("AI_BUDGET_EXCEEDED", MARGIN_ADVICE_TEXT.budget, 429);

  const { hits, summary } = await runSearch(input, deps);
  let raw: MarginMarketRaw;
  try {
    raw = await adviseMargin(
      {
        orgId: input.orgId,
        userId: input.userId,
        quoteType: input.quoteType,
        currency: input.currency,
        projectName: null,
        baseCost: input.baseCost,
        breakdown: input.breakdown,
        market: {
          entryModeZh: input.entryModeZh,
          businessTypeZh: input.businessTypeZh,
          currentMarginPct: input.currentMarginPct,
          keywords: input.keywords,
          evidence: input.evidence.map((e) => ({ kindZh: e.kindZh, textZh: e.textZh, counted: e.counted })),
          search: { hits, noteZh: hits.length ? null : summary.noteZh },
        },
      },
      { complete: deps.complete },
    );
  } catch (e) {
    if (e instanceof AdvisorError && e.code === "ADVISOR_PARSE_ERROR") throw new QuoteEngineError("AI_UNREADABLE", MARGIN_ADVICE_TEXT.unreadable, 422);
    if (e instanceof AdvisorError && e.code === "ADVISOR_INPUT_INVALID") throw new QuoteEngineError("ZERO_COST", MARGIN_ADVICE_TEXT.zeroCost, 422);
    throw new QuoteEngineError("AI_UNAVAILABLE", MARGIN_ADVICE_TEXT.modelDown, 502);
  }
  try {
    return normalizeAdvice(raw, { hits, evidence: input.evidence, search: summary });
  } catch (e) {
    if (e instanceof MarginAdviceUnreadable) throw new QuoteEngineError("AI_UNREADABLE", MARGIN_ADVICE_TEXT.unreadable, 422);
    throw e;
  }
}

/** 取建议（spec「取建议之前先核对」）：核对都在检索与调模型之前；不写库 */
export async function getMarginAdvice(input: { projectId: string; orgId: string; userId: string; quoteId: string; request: MarginAdviceRequest; deps?: MarginAdviceDeps }): Promise<MarginAdviceResponse> {
  const q = await loadAdviceQuote(input.quoteId, input.projectId, input.orgId);
  if (q.updatedAt.toISOString() !== input.request.baseUpdatedAt) throw new QuoteEngineError("QUOTE_CHANGED", MARGIN_ADVICE_TEXT.changed, 409);
  if (isFrozen(q.status)) throw new QuoteEngineError("QUOTE_FROZEN", frozenZh(q.status), 409);
  const computed = computeForQuote(q);
  if (!computed.calc.ok) throw new QuoteEngineError("NOT_COMPUTED", MARGIN_ADVICE_TEXT.notComputed, 409);
  const calc = computed.calc;
  if (!(calc.baseCost > 0)) throw new QuoteEngineError("ZERO_COST", MARGIN_ADVICE_TEXT.zeroCost, 422);

  const project = await db.project.findFirst({
    where: { id: input.projectId, orgId: input.orgId },
    select: { name: true, clientOrganization: true, estimatedValue: true, ourBidPrice: true, winningBidPrice: true },
  });
  const evidence = await loadMarketEvidence({ orgId: input.orgId, projectId: input.projectId, buyer: project?.clientOrganization ?? null });
  const advice = await adviseFromLoaded(
    {
      orgId: input.orgId,
      userId: input.userId,
      currency: q.currency,
      quoteType: q.quoteType,
      entryModeZh: isLineModeQuote(q) ? "逐行报价" : "总价报价",
      businessTypeZh: BUSINESS_TYPE_ZH[q.quoteType] ?? null,
      currentMarginPct: currentMarginOf(q),
      baseCost: calc.baseCost,
      breakdown: calc.breakdown.filter((b) => b.category !== "PROFIT").map((b) => ({ category: b.category, amount: b.amount })),
      keywords: goodsKeywords(q.costLines),
      evidence,
      internalNumbers: [
        ...calc.lines.map((l) => l.amount),
        ...q.costLines.map((l) => (l.unitCost == null ? null : Number(l.unitCost))),
        calc.baseCost,
        calc.estimatedCost,
        calc.sellingPrice,
        project?.estimatedValue ?? null,
        project?.ourBidPrice ?? null,
        project?.winningBidPrice ?? null,
      ],
      names: [project?.name, q.name, project?.clientOrganization],
    },
    input.deps,
  );
  return { advice, quoteUpdatedAt: q.updatedAt.toISOString() };
}

/* ---------------------------------- 采用 ---------------------------------- */

/** 采用（spec「采用」「采用的审计」）：两个审计槽位都写对象字面量（FIX-26 的全仓审计键守卫，design D7） */
export async function adoptMarginAdvice(input: { projectId: string; orgId: string; userId: string; quoteId: string; request: MarginAdoptRequest }): Promise<MarginAdoptResult> {
  const q = await loadAdviceQuote(input.quoteId, input.projectId, input.orgId);
  if (isFrozen(q.status)) throw new QuoteEngineError("QUOTE_FROZEN", frozenZh(q.status), 409);
  if (q.updatedAt.toISOString() !== input.request.baseUpdatedAt) throw new QuoteEngineError("QUOTE_CHANGED", QUOTE_CHANGED_ZH, 409);
  const pct = round1(input.request.marginPct);
  const before = computeForQuote(q).calc;
  const sim = computeForQuote({ ...q, pricingMethod: "MARGIN_ON_REVENUE", pricingRate: D(pct) } as QuoteRecord).calc;
  if (!sim.ok) {
    const tooHigh = sim.errors.some((e) => e.code === "REVENUE_PCT_TOTAL_TOO_HIGH");
    throw new QuoteEngineError("NOT_COMPUTABLE", tooHigh ? MARGIN_ADVICE_TEXT.adoptNotComputable : MARGIN_ADVICE_TEXT.notComputed, 409);
  }
  const prevPct = currentMarginOf(q);
  const cas = await db.projectQuote.updateMany({
    where: { id: q.id, updatedAt: q.updatedAt, status: { notIn: [...FROZEN_STATUSES] } },
    data: { pricingMethod: "MARGIN_ON_REVENUE", pricingRate: D(pct) },
  });
  if (cas.count !== 1) throw new QuoteEngineError("QUOTE_CHANGED", QUOTE_CHANGED_ZH, 409);
  const after = await snapshotQuote(q.id, input.projectId);
  await logAudit({
    userId: input.userId,
    orgId: q.orgId,
    projectId: input.projectId,
    action: QUOTE_AUDIT_ACTIONS.QUOTE_UPDATED,
    targetType: QUOTE_AUDIT_TARGET,
    targetId: q.id,
    beforeData: { sellingPrice: before.ok ? before.sellingPrice : null, targetMarginPct: prevPct },
    afterData: { sellingPrice: after.calc.ok ? after.calc.sellingPrice : null, targetMarginPct: pct, via: AI_MARGIN_ADVICE_VIA },
  }).catch(() => undefined);
  const fresh = await db.projectQuote.findUniqueOrThrow({ where: { id: q.id }, select: { updatedAt: true } });
  return { quoteId: q.id, marginPct: pct, updatedAt: fresh.updatedAt.toISOString(), messageZh: adoptedZh(pct) };
}
