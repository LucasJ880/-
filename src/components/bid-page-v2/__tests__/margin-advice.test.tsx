/**
 * BIDPAGE-5「AI 建议毛利率」按钮与结果面板（服务端静态渲染 + 源码断言；无浏览器 / 无 DB / 无网络）
 * （openspec change quote-margin-advice-market，spec tender/quote-margin-advice）
 * 点击后的请求与采用另在浏览器里抽检（docs/acceptance/bidpage-5/）。
 * 运行：npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { MARGIN_ADVICE_TEXT, awardEvidence, marketEvidence, marginAdviceBlockZh, notRunSummary, type MarginAdviceView } from "@/lib/bid-page-v2/margin-advice/contract";
import type { LumpState, LumpView } from "@/lib/bid-page-v2/lump-sum/contract";
import type { LineModeView } from "@/lib/bid-page-v2/quote-line/contract";
import { emptyLumpItem } from "@/lib/bid-page-v2/lump-sum/contract";
import { MarginAdvice, MarginAdvicePanel, type MarginAdviceState } from "../margin-advice";
import { LumpSumEditor } from "../lump-sum-editor";
import { LineQuoteEditor, noticeForQuote } from "../quote-step";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 600)}`}`);
  }
}
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as never;
const render = (el: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={router}>{el}</AppRouterContext.Provider>);
const noop = () => undefined;
const has = (h: string, id: string) => h.includes(`data-testid="${id}"`);
/** 同一个 <button> 标签里既有这个 testid 又有 disabled（属性先后不限） */
const btnDisabled = (h: string, id: string) => (h.match(/<button[^>]*>/g) ?? []).some((t) => t.includes(`data-testid="${id}"`) && t.includes('disabled=""'));
const askDisabled = (h: string) => btnDisabled(h, "margin-advice-ask");

// 渲染期间不许发请求（spec「只在人点的时候调用」）
let fetches = 0;
globalThis.fetch = (async () => {
  fetches += 1;
  throw new Error("渲染时不许请求");
}) as unknown as typeof fetch;

console.log("BIDPAGE-5 AI 建议毛利率——渲染");

const advice = (over: Partial<MarginAdviceView> = {}): MarginAdviceView => ({
  category: "BULK",
  categoryZh: "大宗通用",
  marginPct: 8,
  low: 6,
  high: 10,
  clampedNoteZh: null,
  confidence: "MEDIUM",
  confidenceZh: "中",
  noEvidenceNoteZh: null,
  rationaleZh: "标准化卷帘，价格透明",
  considerations: ["竞争激烈", "纯供货"],
  scrubbedNoteZh: null,
  sources: [{ title: "Roller blinds price list", url: "https://shop.example/blinds", counted: true }, { title: "Blinds guide", url: "https://blog.example/guide", counted: false }],
  evidence: [marketEvidence({ productName: "Roller blind", vendor: "ShopA", priceRaw: "$45", currency: "USD", unit: "m²", url: "https://intel.example/src" }), awardEvidence({ scope: "SUPPLY", currency: "CAD", sampleSize: 3, min: 1, median: 2, max: 3 })],
  countedEvidence: 2,
  search: { status: "OK", noteZh: "查到 3 条结果", ran: 2 },
  ...over,
});
const panel = (state: MarginAdviceState, blockZh: string | null = null, dirty = false, adoptedNoticeZh: string | null = null) => render(<MarginAdvicePanel state={state} blockZh={blockZh} dirty={dirty} adoptedNoticeZh={adoptedNoticeZh} onAsk={noop} onAdopt={noop} onDismiss={noop} />);

// —— 1. 按钮与不可点的原因（spec「按钮的位置与可点条件」）——
{
  const idle = panel({ kind: "idle" });
  ok(has(idle, "margin-advice-ask") && idle.includes(`>${MARGIN_ADVICE_TEXT.button}<`) && !askDisabled(idle) && !has(idle, "margin-advice-block"), "可点：「AI 建议毛利率」，没有原因");
  for (const [name, input, want] of [
    ["有修改还没保存", { dirty: true, computedOk: true, costTotal: 900000 }, "有修改还没保存：先保存或放弃修改，再请 AI 建议"],
    ["引擎算不出", { dirty: false, computedOk: false, costTotal: null }, "还算不出报价：先按「还算不出报价」那条提示改好，再请 AI 建议"],
    ["成本合计为 0", { dirty: false, computedOk: true, costTotal: 0 }, "成本合计为 0，先填成本再请 AI 建议"],
  ] as const) {
    const reason = marginAdviceBlockZh(input);
    const h = panel({ kind: "idle" }, reason);
    ok(reason === want && askDisabled(h) && h.includes(want), `${name}：不可点，写「${want}」`, reason);
  }
  ok(marginAdviceBlockZh({ dirty: false, computedOk: true, costTotal: 900000 }) === null, "成本大于 0、算得出、没改：可点");
  const loading = panel({ kind: "loading" });
  ok(askDisabled(loading) && loading.includes(MARGIN_ADVICE_TEXT.loading) && loading.includes("正在请 AI 建议"), "请求中：按钮不可再点，写「正在请 AI 建议…（一般半分钟左右）」");
  const adopted = panel({ kind: "idle" }, null, false, "已采用 AI 建议 12%");
  ok(has(adopted, "margin-advice-adopted") && adopted.includes("已采用 AI 建议 12%"), "刚采用过：按钮旁边也写「已采用 AI 建议 12%」");
}

// —— 2. 结果面板（spec「返回的内容」「把握程度与没有市场依据」「建议值与区间的范围」）——
{
  const h = panel({ kind: "result", advice: advice(), adopting: false, adoptErrorZh: null });
  ok(has(h, "margin-advice-result") && h.includes("品类：大宗通用 · 建议目标毛利率 8%（区间 6% – 10%） · 把握程度：中"), "第一行：品类、建议目标毛利率、区间、把握程度", h.slice(0, 600));
  const same = panel({ kind: "result", advice: advice({ low: 8, high: 8 }), adopting: false, adoptErrorZh: null });
  ok(same.includes("建议目标毛利率 8% · 把握程度") && !same.includes("区间"), "区间低高相同：不写区间");
  ok(h.includes("标准化卷帘，价格透明") && h.includes("<li>竞争激烈</li>") && h.includes("<li>纯供货</li>"), "理由与考虑因素");
  ok(/<a href="https:\/\/shop\.example\/blinds" target="_blank" rel="noopener noreferrer"[^>]*>Roller blinds price list<\/a>/.test(h), "出处是可点的链接：新窗口打开、rel=noopener noreferrer", h.match(/<a [^>]*>/)?.[0]);
  ok(h.includes("Blinds guide") && h.includes(`（${MARGIN_ADVICE_TEXT.sourceNoPrice}）`) && (h.match(new RegExp(MARGIN_ADVICE_TEXT.sourceNoPrice, "g")) ?? []).length === 1, "没计入的出处照样列出，标「摘要里没有可核对的价格，不计入」");
  ok(/<a href="https:\/\/intel\.example\/src" target="_blank" rel="noopener noreferrer"[^>]*>来源<\/a>/.test(h), "市场参考价带来源链接");
  ok(h.includes("项目里已有的价格信息：") && h.includes("市场参考价：") && h.includes("历史授标价：") && h.includes(`（${MARGIN_ADVICE_TEXT.notCounted}）`) && (h.match(new RegExp(MARGIN_ADVICE_TEXT.notCounted, "g")) ?? []).length === 1, "依据列表「项目里已有的价格信息」：每条带类别与口径；不计入的（授标）标明「只作参考，不计入把握程度」");
  ok(h.includes("网络检索：查到 3 条结果"), "检索情况");
  ok(!has(h, "margin-advice-no-evidence") && !has(h, "margin-advice-clamped"), "有依据、没收窄：不写那两句");
  ok(has(h, "margin-advice-adopt") && h.includes(">采用<") && h.includes(">不采用<") && !btnDisabled(h, "margin-advice-adopt"), "有「采用」「不采用」，采用可点");

  const none = panel({ kind: "result", advice: advice({ confidence: "LOW", confidenceZh: "低", noEvidenceNoteZh: MARGIN_ADVICE_TEXT.noEvidence, sources: [], evidence: [], countedEvidence: 0, search: notRunSummary("no_key") }), adopting: false, adoptErrorZh: null });
  ok(none.includes("把握程度：低") && none.includes("没有查到市场价格依据，仅按成本结构估计") && !has(none, "margin-advice-sources") && none.includes("网络检索：这次没检索（没配置检索服务，需管理员配置）"), "没有依据：「低」、固定句、没有出处，写明这次没检索");
  const scrubbed = panel({ kind: "result", advice: advice({ scrubbedNoteZh: MARGIN_ADVICE_TEXT.scrubbedSome(2) }), adopting: false, adoptErrorZh: null });
  ok(scrubbed.includes("理由里有 2 句没有依据的价格或「查过」的说法，已去掉"), "理由里去掉了没依据的说法：写明去掉了几句");
  const cl = panel({ kind: "result", advice: advice({ marginPct: 40, low: 30, high: 40, clampedNoteZh: MARGIN_ADVICE_TEXT.clamped }), adopting: false, adoptErrorZh: null });
  ok(cl.includes("已按上下限收窄"), "收窄时写「已按上下限收窄」");
  const js = panel({ kind: "result", advice: advice({ sources: [{ title: "坏链接", url: "javascript:alert(1)" }] }), adopting: false, adoptErrorZh: null });
  ok(!js.includes("javascript:") && !js.includes("坏链接"), "不是 http / https 的出处不渲染");
  const dirty = panel({ kind: "result", advice: advice(), adopting: false, adoptErrorZh: null }, MARGIN_ADVICE_TEXT.dirty, true);
  ok(btnDisabled(dirty, "margin-advice-adopt") && dirty.includes(MARGIN_ADVICE_TEXT.adoptDirty) && !has(dirty, "margin-advice-block"), "有修改还没保存：「采用」不可点，写明保存或放弃后建议会收起；按钮旁不再重复同一句");
  const err = panel({ kind: "result", advice: advice(), adopting: false, adoptErrorZh: "这份报价刚被别人改过" });
  ok(has(err, "margin-advice-adopt-error") && err.includes("这份报价刚被别人改过"), "采用失败：照接口的话写");
  const e = panel({ kind: "error", messageZh: MARGIN_ADVICE_TEXT.modelDown });
  ok(has(e, "margin-advice-error") && e.includes("AI 暂时不可用，请稍后再试；毛利率没有改动"), "取建议失败：照接口的话写");
  ok(!/成本结构：|baseCost|PROCUREMENT/.test(h), "面板里没有成本明细");
}

// —— 3. 只在能改、没锁定时出现；接进两种编辑器（spec「按钮的位置与可点条件」）——
const presets = { financing: { ratePct: 8, months: 1, included: true }, admin: { ratePct: 3, included: true }, cashAllowance: { ratePct: 1, included: true }, commission: { ratePct: 30, included: true } };
const lumpState = (): LumpState => ({
  goods: { mode: "total", costLineId: "g1", amount: 800000, currency: "CAD", inquiryItemId: null, evidenceKind: "ESTIMATE", supplierId: null, supplierName: null, notes: null },
  details: [],
  items: [{ ...emptyLumpItem("ocean_freight"), costLineId: "c-ocean", amount: 60000 }, { ...emptyLumpItem("duty"), costLineId: "c-duty", amount: 40000 }],
  tax: { hstPct: 7, gstPct: null, pstPct: null },
  fx: {},
  presets,
  targetMarginPct: 25,
});
const lumpView = (over: Partial<LumpView> = {}, quoteOver: Partial<LumpView["quote"]> = {}): LumpView => ({
  quote: { id: "q1", name: "合成总价报价", quoteNumber: "Q-2026-0009-P1", quoteType: "SUPPLY_ONLY", version: 1, status: "draft", currency: "CAD", updatedAt: "2026-11-23T00:00:00.000Z", frozen: false, pricingMethod: "MARGIN_ON_REVENUE", ...quoteOver },
  capabilities: { canEdit: true, canApprove: true },
  state: lumpState(),
  notices: [],
  others: [],
  computed: { ok: true, totals: { estimatedCost: 900000, sellingPrice: 1200000, salesTax: 84000, totalWithTax: 1284000, grossProfit: 300000, grossMarginPct: 25 }, formula: { baseCost: 900000, marginPct: 25, revenuePct: 0, commission: null, sellingPrice: 1200000, salesTax: 84000, totalWithTax: 1284000 }, amountById: {}, goodsAmount: 800000, warnings: [] },
  inquiryQuotes: [],
  proModeHref: "/projects/p1/quote-engine/q1",
  convertToLine: { available: false, reasonZh: "货品是一个总数，先展开成明细再转成逐行报价" },
  ...over,
});
const lineView = (quoteOver: Partial<LineModeView["quote"]> = {}, caps = { canEdit: true, canApprove: true }): LineModeView => ({
  quote: { id: "q2", name: "合成逐行报价", quoteNumber: "Q-2026-0001-P1", quoteType: "SUPPLY_ONLY", version: 2, status: "draft", currency: "CAD", updatedAt: "2026-11-23T00:00:00.000Z", frozen: false, ...quoteOver },
  capabilities: caps,
  state: {
    rows: [{ costLineId: "c1", description: "合成卷帘 A", quantity: 100, uom: "Each", packCount: null, basis: "PER_TENDER_UOM", unitPrice: 50, currency: "CNY", evidenceKind: "ESTIMATE", inquiryItemId: null, supplierId: null, supplierName: null, rowSource: "schedule" }],
    fx: { CNY: { rate: 0.19, source: "合成汇率" } },
    shared: { oceanFreight: { containers: 1, perContainer: 3000, currency: "CAD" }, customs: { amount: 250, currency: "CAD" }, domesticFreight: { amount: 1500, currency: "CNY" }, dutyPct: 8 },
    presets,
    targetMarginPct: 25,
  },
  notices: [],
  others: [],
  computed: { ok: true, totals: { sellingPrice: 8092.08, estimatedCost: 6675.97, grossProfit: 1416.11, grossMarginPct: 17.5, landedCost: 5792.2 }, allocation: { lines: [], linesTotal: null, diff: null, diffBound: 0 }, warnings: [] },
  inquiryQuotes: [],
  seed: null,
  proModeHref: "/projects/p1/quote-engine/q2",
});
{
  const lump = render(<LumpSumEditor projectId="p1" view={lumpView()} onSaved={noop} onClose={noop} />);
  const iMargin = lump.indexOf('aria-label="目标毛利率"');
  const iAsk = lump.indexOf('data-testid="margin-advice-ask"');
  ok(iMargin > 0 && iAsk > iMargin && iAsk - iMargin < 2000 && !askDisabled(lump), "总价报价草稿：「目标毛利率」旁边有可点的「AI 建议毛利率」", { iMargin, iAsk });
  const line = render(<LineQuoteEditor projectId="p1" view={lineView()} onSaved={noop} onClose={noop} />);
  const jMargin = line.indexOf('aria-label="目标毛利率"');
  const jAsk = line.indexOf('data-testid="margin-advice-ask"');
  ok(jMargin > 0 && jAsk > jMargin && jAsk - jMargin < 2000 && !askDisabled(line), "逐行报价草稿：「目标毛利率」旁边有可点的「AI 建议毛利率」", { jMargin, jAsk });
  const review = render(<LineQuoteEditor projectId="p1" view={lineView({ status: "review" })} onSaved={noop} onClose={noop} />);
  ok(has(review, "margin-advice-ask"), "待批准的报价：也有按钮");
  const ro = render(<LineQuoteEditor projectId="p1" view={lineView({}, { canEdit: false, canApprove: false })} onSaved={noop} onClose={noop} />);
  ok(!has(ro, "margin-advice-ask"), "只读的人：看不到按钮");
  const frozen = render(<LumpSumEditor projectId="p1" view={lumpView({}, { status: "approved", frozen: true })} onSaved={noop} onClose={noop} />);
  ok(!has(frozen, "margin-advice-ask"), "已批准（锁定）：看不到按钮");
  const zv = lumpView();
  if (zv.computed.ok) zv.computed.totals.estimatedCost = 0;
  const zero = render(<LumpSumEditor projectId="p1" view={zv} onSaved={noop} onClose={noop} />);
  ok(askDisabled(zero) && zero.includes(MARGIN_ADVICE_TEXT.zeroCost), "成本合计为 0：按钮不可点，写原因");
  const wrapperOnly = render(<MarginAdvice projectId="p1" quote={{ id: "q1", updatedAt: "x", frozen: false }} canEdit={false} dirty={false} computedOk costTotal={1} onAdopted={noop} />);
  ok(wrapperOnly === "", "没有编辑权限：组件什么都不渲染");
  ok(fetches === 0, "以上渲染都没有发请求（打开编辑器不调用）", fetches);
}

// —— 4. 采用后的提示：只在修改时间没再变时显示（spec「采用」场景「采用后又改了」）——
{
  const n = { quoteId: "q1", text: "已采用 AI 建议 12%", tone: "muted" as const, updatedAt: "2026-11-23T01:00:00.000Z" };
  ok(noticeForQuote(n, { id: "q1", updatedAt: "2026-11-23T01:00:00.000Z" }) === n, "刚采用、重新读取后修改时间相同：显示「已采用 AI 建议 12%」");
  ok(noticeForQuote(n, { id: "q1", updatedAt: "2026-11-23T02:00:00.000Z" }) === null, "之后又保存（修改时间变了）：不再显示");
  ok(noticeForQuote(n, { id: "q9", updatedAt: n.updatedAt }) === null, "换开别的报价：不显示");
  const old = { quoteId: "q1", text: "已定为我方报价", tone: "muted" as const };
  ok(noticeForQuote(old, { id: "q1", updatedAt: "anything" }) === old, "BIDPAGE-6 的提示（不带修改时间）：照旧只按报价显示");
}

// —— 5. 源码断言：只在点的时候请求；接进 QuoteStep ——
{
  const comp = stripComments(read("src/components/bid-page-v2/margin-advice.tsx"));
  ok(!/useEffect|useLayoutEffect/.test(comp) && (comp.match(/postJson\(/g) ?? []).length === 3, "组件里没有 effect；请求只在点「AI 建议毛利率」「采用」时发（定义一处 + 两处调用）");
  ok(/onClick=\{props\.onAsk\}/.test(comp) && /onClick=\{onAdopt\}/.test(comp), "取建议、采用都挂在按钮的点击上");
  const step = stripComments(read("src/components/bid-page-v2/quote-step.tsx"));
  const lumpSrc = stripComments(read("src/components/bid-page-v2/lump-sum-editor.tsx"));
  for (const [name, s] of [["逐行编辑器", step], ["总价编辑器", lumpSrc]] as const) {
    ok(/<MarginAdvice key=\{`\$\{view\.quote\.id\}:\$\{view\.quote\.updatedAt\}`\}/.test(s) && /onAdopted=\{onMarginAdopted\} adoptedNoticeZh=\{marginNotice\}/.test(s), `${name}：以「报价 id + 修改时间」为 key 挂按钮，采用后交给 QuoteStep，提示传回按钮旁`);
  }
  ok(/const stepNotice = open \? noticeForQuote\(actionNotice, open\.view\.quote\) : null;/.test(step) && (step.match(/actionNotice=\{stepNotice\}/g) ?? []).length === 2 && (step.match(/marginNotice=\{stepNotice\?\.updatedAt \? stepNotice\.text : null\}/g) ?? []).length === 2 && /onMarginAdopted=\{\(r\) => onMarginAdopted\(r, "LINE"\)\}/.test(step) && /onMarginAdopted=\{\(r\) => onMarginAdopted\(r, "LUMP_SUM"\)\}/.test(step), "QuoteStep：两种编辑器都按 noticeForQuote 显示提示、采用的那句另在按钮旁显示、接采用回调");
  ok(/setActionNotice\(\{ quoteId: r\.quoteId, text: r\.messageZh, tone: "muted", updatedAt: r\.updatedAt \}\)/.test(step) && /void openQuote\(r\.quoteId, entryMode\)/.test(step), "采用后：记下提示与修改时间，重新读取这份报价");
  ok(!/margin-advice/.test(stripComments(read("src/components/bid-page-v2/quote-actions.tsx"))), "BIDPAGE-6 的主按钮组件没动");
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
