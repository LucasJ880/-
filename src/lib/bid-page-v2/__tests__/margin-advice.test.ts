/**
 * BIDPAGE-5 AI 毛利建议——纯逻辑与源码断言（无 DB / 无网络 / 无模型；检索与模型都换成假的）
 * （openspec change quote-margin-advice-market，spec tender/quote-margin-advice）
 * 运行：npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  MARGIN_ADVICE_SEARCH_TERMS,
  MARGIN_ADVICE_TEXT,
  MarginAdviceUnreadable,
  adoptedZh,
  awardEvidence,
  benchmarkEvidence,
  buildSearchQueries,
  competitorEvidence,
  dropNamedHits,
  goodsKeywords,
  hasPriceFragment,
  marginAdoptRequestSchema,
  marginAdviceRequestSchema,
  marketEvidence,
  mentionsNames,
  normalizeAdvice,
  notRunSummary,
  scrubClaims,
  searchQueryCore,
  sourcePriceMatches,
  stripNamedKeywords,
  summarizeSearch,
  type MarginEvidenceItem,
  type SearchHit,
} from "@/lib/bid-page-v2/margin-advice/contract";
import { guardSearchQueries } from "@/lib/bid-page-v2/margin-advice/outbound";
import { adviseFromLoaded, type LoadedAdviceInput } from "@/lib/bid-page-v2/margin-advice/service";
import { adviseMargin, type MarginMarketRaw } from "@/lib/quote-engine/advisors";
import { QuoteEngineError } from "@/lib/quote-engine/service";
import { defaultLineModeState, emptyRow, stateToWrites } from "@/lib/bid-page-v2/quote-line/mapping";
import { defaultLumpState, lumpStateToWrites } from "@/lib/bid-page-v2/lump-sum/mapping";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 600));
  }
}
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf-8");
const SEARCH_ENV = { TENDER_EXTERNAL_INTEL_ENABLED: "1", TAVILY_API_KEY: "fake-key" } as unknown as NodeJS.ProcessEnv;

type Line = { description: string | null; notes: string | null; included: boolean; metadata: unknown };
const asLines = (ws: Array<{ description: string; notes?: string | null; metadata?: unknown; included?: boolean }>): Line[] => ws.map((w) => ({ description: w.description, notes: w.notes ?? null, included: w.included ?? true, metadata: w.metadata ?? null }));

/* —— 假检索与假模型（数次数、记下发出去的内容） —— */
function fakeSearch(make: (query: string) => { status?: number; results?: Array<{ title: string; url: string; content: string }>; throwAbort?: boolean }) {
  const queries: string[] = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { query: string };
    queries.push(body.query);
    const r = make(body.query);
    if (r.throwAbort) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    const status = r.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => ({ results: r.results ?? [] }) } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fetchImpl, queries };
}
type Opts = { systemPrompt?: string; userPrompt?: string; maxTokens?: number; timeoutMs?: number; reasoningEffort?: string };
function fakeModel(reply: string | (() => never)) {
  const prompts: Opts[] = [];
  const complete = async (opts: Opts) => {
    prompts.push(opts);
    if (typeof reply === "function") return reply();
    return reply;
  };
  return { complete: complete as never, prompts };
}
const modelJson = (o: Partial<Record<keyof MarginMarketRaw, unknown>>) => JSON.stringify({ category: "STANDARD", marginPct: 12, low: 10, high: 15, confidence: "MEDIUM", rationaleZh: "按成本结构估计。", considerations: ["竞争"], sourceIndexes: [], sourcePrices: [], ...o });

const BUYER = "Toronto District School Board";
function loaded(over: Partial<LoadedAdviceInput> = {}): LoadedAdviceInput {
  return {
    orgId: "org_x",
    userId: "u_x",
    currency: "CAD",
    quoteType: "SUPPLY_ONLY",
    entryModeZh: "逐行报价",
    businessTypeZh: "只供货",
    pricingNoteZh: "目标毛利率 20%",
    revenuePct: 0,
    baseCost: 900000,
    breakdown: [
      { category: "货品（供应商货值）", amount: 800000 },
      { category: "运费", amount: 60000 },
      { category: "关税", amount: 40000 },
    ],
    keywords: ["遮光卷帘", "铝合金轨道"],
    evidence: [],
    internalNumbers: [800000, 60000, 40000, 900000, 1200000, 300000, 84000, 1284000],
    names: ["演示学校窗帘标 TDSB", `${BUYER} 卷帘报价`, BUYER],
    ...over,
  };
}
const allow = async () => ({ allowed: true });

async function engineErr(p: Promise<unknown>, status: number): Promise<QuoteEngineError | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof QuoteEngineError && e.status === status ? e : null;
  }
}

(async () => {
  // —— 1. 货品关键词（spec「货品关键词从哪里来」）——
  {
    const row = (d: string) => ({ ...emptyRow("manual"), description: d });
    const w = stateToWrites(defaultLineModeState([row("遮光卷帘"), row("铝合金轨道"), row("遮光卷帘"), row("  ")]), []);
    const lines = asLines(w.creates);
    ok(JSON.stringify(goodsKeywords(lines)) === JSON.stringify(["遮光卷帘", "铝合金轨道"]), "逐行报价：只取货品行的品名，去重、去空，海运等共用费用与预置项不取", goodsKeywords(lines));
    ok(lines.some((l) => !goodsKeywords([l]).length && l.description), "共用费用 / 预置项的说明不当作关键词（造出来的行里确实有它们）", lines.map((l) => l.description));
    const notIncluded = asLines(stateToWrites(defaultLineModeState([row("遮光卷帘")]), []).creates).map((l) => ({ ...l, included: false }));
    ok(goodsKeywords(notIncluded).length === 0, "不计入的货品行不取");
    const many = asLines(stateToWrites(defaultLineModeState(Array.from({ length: 12 }, (_, i) => row(`货品${i}${"长".repeat(90)}`))), []).creates);
    const k = goodsKeywords(many);
    ok(k.length === 8 && k.every((x) => x.length <= 80), "最多 8 条、每条最多 80 个字", k.map((x) => x.length));
    const lump = defaultLumpState();
    const lumpW = lumpStateToWrites({ ...lump, goods: { ...lump.goods, amount: 800000 } }, []).creates;
    const lumpLines = asLines(lumpW);
    ok(lumpLines.length > 0 && goodsKeywords(lumpLines).length === 0, "总价报价只填货品总数、备注没写：没有关键词（大项与预置项不取）", lumpLines.map((l) => l.description));
    const lumpNoted = asLines(lumpStateToWrites({ ...lump, goods: { ...lump.goods, amount: 800000, notes: "遮光卷帘 3m 宽" } }, []).creates);
    ok(JSON.stringify(goodsKeywords(lumpNoted)) === JSON.stringify(["遮光卷帘 3m 宽"]), "总价报价只填货品总数、备注写了：取货品一项的备注", goodsKeywords(lumpNoted));
    ok(JSON.stringify(stripNamedKeywords([`${BUYER} roller blind`, "遮光卷帘"], [BUYER, null])) === JSON.stringify(["遮光卷帘"]) && mentionsNames(`the ${BUYER.toUpperCase()}`, [BUYER]), "含采购方名称的关键词剔掉（不分大小写）");
  }

  // —— 2. 检索词与外发闸（spec「检索词的外发闸」）——
  {
    const qs = buildSearchQueries(["遮光卷帘", "铝合金轨道", "安装支架", "第四个"], 2026);
    ok(qs.length === 2 && qs[0] === `遮光卷帘 铝合金轨道 安装支架 ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} 2026` && qs[1] === `遮光卷帘 ${MARGIN_ADVICE_SEARCH_TERMS.supplierCanada} 2026`, "两条检索词：前 3 个关键词 + wholesale price + 年份；第 1 个 + supplier price Canada + 年份", qs);
    ok(buildSearchQueries([], 2026).length === 0, "没有关键词：一条检索词也没有");
    const g = guardSearchQueries(buildSearchQueries(["卷帘 900000"], 2026), { internalNumbers: [900000], names: [BUYER], year: 2026 });
    ok(g.send.length === 0 && g.blocked.length === 2, "关键词里带成本合计 900000：两条都整条不发", g);
    const g2 = guardSearchQueries(buildSearchQueries([`${BUYER} blind`], 2026), { internalNumbers: [], names: [BUYER], year: 2026 });
    ok(g2.send.length === 0, "关键词里带采购方名称：整条不发", g2);
    const g3 = guardSearchQueries(["roller blind cost 2026", "roller blind margin 2026", "roller blind markup 2026", "roller blind GP 2026", "roller blind gross profit 2026", "卷帘 利润 2026", "roller blind wholesale price 2026"], { internalNumbers: [], names: [], year: 2026 });
    ok(g3.blocked.length === 6 && g3.send.length === 1 && g3.send[0].includes("wholesale price"), "带「cost / margin / markup / GP / gross profit / 利润」的检索词拦下，「price」放行", g3);
    const g4 = guardSearchQueries(buildSearchQueries(["roller blind 266666", "roller blind 147333"], 2026), { internalNumbers: [266666.67, 147333.2], names: [], year: 2026 });
    ok(g4.send.length === 0, "毛利额、税额这类引擎金额也算内部数字，整条不发", g4);
    const g5 = guardSearchQueries(buildSearchQueries(["roller blind"], 2026), { internalNumbers: [900000, 60000], names: ["演示学校窗帘标", BUYER], year: 2026 });
    ok(g5.send.length === 2, "干净的货品词照常发出", g5);
    // 交叉验证建议 2：年份是代码拼上的常量，撞上内部金额（202.5、2026）不误拦；关键词里的内部数字照拦
    ok(searchQueryCore(`遮光卷帘 ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} 2026`, 2026) === "遮光卷帘" && searchQueryCore(`遮光卷帘 ${MARGIN_ADVICE_SEARCH_TERMS.supplierCanada} 2026`, 2026) === "遮光卷帘" && searchQueryCore("roller blind cost 2026", 2026) === "roller blind cost 2026", "外发闸查的部分：去掉代码拼上的固定英文词与年份；别的写法原样查");
    const gy = guardSearchQueries(buildSearchQueries(["roller blind"], 2026), { internalNumbers: [202.5, 2026, 900000], names: [], year: 2026 });
    ok(gy.send.length === 2 && gy.blocked.length === 0, "内部金额里有 202.5、2026：年份不算撞上，两条照常发", gy);
    const gk = guardSearchQueries(buildSearchQueries(["卷帘 743", "卷帘 2026 款"], 2026), { internalNumbers: [743, 2026], names: [], year: 2026 });
    ok(gk.send.length === 0 && gk.blocked.length === 2, "关键词里带单价 743、带 2026（也是内部金额）：照样整条不发", gk);
    const gl = guardSearchQueries([`${"长".repeat(190)} ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} 2026`], { internalNumbers: [], names: [], year: 2026 });
    ok(gl.send.length === 0, "整条检索词超长：不发", gl);
    // 交叉验证复核应改 A：只去掉代码拼上的尾巴；关键词里自己写了固定词、后面再跟内部金额或名称的，照拦
    const gt = guardSearchQueries(buildSearchQueries([`卷帘 ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} 900000`, `卷帘 ${MARGIN_ADVICE_SEARCH_TERMS.supplierCanada} ${BUYER}`], 2026), { internalNumbers: [900000], names: [BUYER], year: 2026 });
    ok(gt.send.length === 0 && gt.blocked.length === 2 && searchQueryCore(`卷帘 ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} 900000 ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} 2026`, 2026) === `卷帘 ${MARGIN_ADVICE_SEARCH_TERMS.wholesale} 900000`, "关键词「卷帘 wholesale price 900000」「卷帘 supplier price Canada + 采购方」：两条都整条不发（不在第一次出现固定词处截断）", gt);
  }

  // —— 3. 检索情况（spec「检索的情况照实写」）——
  {
    ok(notRunSummary("no_key").noteZh === "这次没检索（没配置检索服务，需管理员配置）" && notRunSummary("gate_off").noteZh === "这次没检索（外部情报检索没开，需管理员开启）" && notRunSummary("blocked").noteZh.includes("为保密没发出去"), "没检索的几种原因各写一句，带下一步");
    ok(summarizeSearch([{ status: "SUCCESS", hitCount: 3 }, { status: "EMPTY", hitCount: 0 }], { uniqueHits: 3 }).noteZh === "查到 3 条结果", "有一条有结果 = 查到");
    ok(summarizeSearch([{ status: "SUCCESS", hitCount: 2 }, { status: "SUCCESS", hitCount: 2 }], { uniqueHits: 2 }).noteZh === "查到 2 条结果", "条数按去重后交给 AI 的写");
    ok(summarizeSearch([{ status: "EMPTY", hitCount: 0 }, { status: "EMPTY", hitCount: 0 }], { uniqueHits: 0 }).noteZh === "查了没找到", "都没结果 = 查了没找到");
    const f = summarizeSearch([{ status: "TIMEOUT", hitCount: 0 }, { status: "EMPTY", hitCount: 0 }], { uniqueHits: 0 });
    ok(f.status === "FAILED" && f.noteZh === "检索失败（第 1 条检索超时；第 2 条没找到）", "一条超时、一条没结果 = 检索失败，写明哪条", f);
    const part = summarizeSearch([{ status: "SUCCESS", hitCount: 2 }, { status: "RATE_LIMITED", hitCount: 0 }], { uniqueHits: 2, blockedCount: 1 });
    ok(part.status === "OK" && part.noteZh === "查到 2 条结果（第 2 条检索服务限流，请稍后再试）；另有 1 条检索词因含内部信息没发出", "一条有结果、一条失败：写查到，也写失败那条与被拦下的条数", part);
    ok(summarizeSearch([{ status: "AUTH_ERROR", hitCount: 0 }], { uniqueHits: 0 }).noteZh.includes("密钥无效（请找管理员）"), "密钥无效写明找管理员");
    const named = dropNamedHits([{ title: `${BUYER} awards roller blind contract`, snippet: "x", url: "u1" }, { title: "Blinds", snippet: `supplied to the ${BUYER.toUpperCase()} last year`, url: "u2" }, { title: "Blinds", snippet: "CAD 40", url: "u3" }], [BUYER]);
    ok(named.dropped === 2 && named.kept.length === 1 && named.kept[0].url === "u3", "标题或摘要提到采购方名称的检索结果：不交给 AI", named);
    ok(summarizeSearch([{ status: "SUCCESS", hitCount: 3 }], { uniqueHits: 1, namedHits: 2 }).noteZh === "查到 1 条结果；另有 2 条结果提到了项目、报价或采购方名称，没交给 AI" && summarizeSearch([{ status: "SUCCESS", hitCount: 2 }], { uniqueHits: 0, namedHits: 2 }).noteZh === "查了没找到；另有 2 条结果提到了项目、报价或采购方名称，没交给 AI", "带名称没交给 AI 的结果条数照实写");
  }

  // —— 4. 市场依据的文字与计入（spec「项目里已入库的市场依据」）——
  {
    ok(competitorEvidence(250000, 250000) === null, "对手价等于价格带中位数：不单列");
    const c = competitorEvidence(260000, 250000);
    ok(!!c && c.counted && c.textZh === "报价表助手里填的 260,000.00 加元", "人填的对手价：单列、计入，金额写成「…加元」", c);
    ok(competitorEvidence("x", null) === null && competitorEvidence(0, null) === null, "对手价不是正数：不列");
    const a = awardEvidence({ scope: "Window blinds supply", currency: "CAD", sampleSize: 3, min: 100000, median: 200000, max: 300000 });
    ok(!a.counted && a.textZh === "同一采购方以往别家中标 3 笔（范围：Window blinds supply）：100,000.00 加元 – 300,000.00 加元，中位 200,000.00 加元（合同总额，不一定是同类货品）", "授标分组：只列出、不计入，写笔数、范围与口径", a.textZh);
    ok(!awardEvidence({ scope: null, currency: "USD", sampleSize: 4, min: 1, median: 2, max: 3 }).textZh.includes("范围"), "授标口径被拿掉时不写范围");
    ok(benchmarkEvidence({ vendor: null, low: null, high: null, median: null, sampleSize: null, source: null }) === null, "价格带全空：不列");
    const b = benchmarkEvidence({ vendor: "Acme", low: 100, high: 300, median: 200, sampleSize: 5, source: "federal_contracts" });
    ok(!!b && !b.counted && b.textZh.startsWith("联邦合同对标（Acme，5 笔）") && (b.textZh.match(/：/g) ?? []).length === 0, "价格带：只列出、不计入，一行里不再套冒号", b);
    const m = marketEvidence({ productName: "Roller blind", vendor: "ShopA", priceRaw: "$45.00", currency: "USD", unit: "m²", url: "https://shop.example/a" });
    ok(m.counted && m.textZh.includes("未换汇") && m.textZh.includes("$45.00") && m.url === "https://shop.example/a", "市场参考价：计入，来源原文、不换汇，带来源网址", m);
    ok(marketEvidence({ productName: "x", vendor: null, priceRaw: "$1", currency: null, unit: null, url: "javascript:alert(1)" }).url === null, "来源网址不是 http / https 的不带");
  }

  // —— 5. 「带价格」的判定（spec「把握程度与没有市场依据」）——
  {
    for (const t of ["updated 2026 CAD library for architects", "2026 cad files", "300 cadence", "1 USD = 1.37 CAD", "Model 3 EUR-pallet", "USD 2026 report", "2026元旦促销", "roller blind 2026 guide"]) ok(!hasPriceFragment(t), `不算价格：「${t}」`);
    for (const t of ["from CAD 45", "$12.50 each", "C$45", "45 CAD per m²", "单价 30 元", "USD 1,200"]) ok(hasPriceFragment(t), `算价格：「${t}」`);
    // 交叉验证应改 1：模型抄的原文价格逐字在摘要里，但摘要那里只是年份、汇率或型号写法——走完整的计入路径，都不计入
    const search = summarizeSearch([{ status: "SUCCESS", hitCount: 1 }], { uniqueHits: 1 });
    for (const [snippet, priceRaw] of [
      ["download the updated 2026 CAD library", "26 CAD"],
      ["1 USD = 1.37 CAD", "1.37 CAD"],
      ["Model 3 EUR-pallet", "3 EUR"],
      ["2026元旦促销", "26元"],
      ["Roller blinds 42 per m²", "42"],
      ["Roller blinds CAD 425 per m²", "CAD 42"],
      // 交叉验证复核：汇率的其它写法与型号 / 零件号
      ["1 USD = CAD 1.37", "CAD 1.37"],
      ["USD/CAD 1.37", "CAD 1.37"],
      ["1 US dollar = 1.37 CAD", "1.37 CAD"],
      ["CAD 1.37 per USD", "CAD 1.37"],
      ["1 美元兑 1.37 加元", "1.37 加元"],
      ["SKU USD 45-RB", "USD 45"],
      ["Part no. EUR 2210", "EUR 2210"],
      ["Model CAD300", "CAD300"],
      ["USD 45-RB blind kit", "USD 45"],
      // 第二次复核建议 2：再补几种汇率写法
      ["USD-CAD 1.37", "CAD 1.37"],
      ["1 USD equals 1.37 CAD", "1.37 CAD"],
      ["1 USD → 1.37 CAD", "1.37 CAD"],
      ["加元兑美元汇率 0.73 美元", "0.73 美元"],
      ["Kit $12x pack", "$12"],
    ] as const) {
      const v = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw }] })), { hits: [{ title: "t", url: "https://x.example/a", snippet }], evidence: [], search });
      ok(!sourcePriceMatches(priceRaw, snippet) && v.countedEvidence === 0 && v.confidence === "LOW" && !!v.noEvidenceNoteZh?.startsWith(MARGIN_ADVICE_TEXT.noEvidence) && v.sources.length === 1 && !v.sources[0].counted, `摘要「${snippet}」、模型抄「${priceRaw}」：不计入，「低」+ 固定句`, v);
    }
    ok(sourcePriceMatches("CAD 42", "Roller blinds CAD 42 per m²") && sourcePriceMatches("$1,250.00", "now $1,250.00 each") && sourcePriceMatches("45 CAD", "from 45 CAD / m²"), "摘要里那处就是价格写法：核对得上");
    ok(sourcePriceMatches("CAD 45", "Roller blind, per item CAD 45") && sourcePriceMatches("$45", "bobcat $45 each") && sourcePriceMatches("CAD 45", "Item: blackout blind, CAD 45") && !sourcePriceMatches("CAD 45", "Item no. CAD 45") && !sourcePriceMatches("$300", "Model: $300"), "型号字样按整词、part / item 要跟编号记号：「per item CAD 45」「bobcat $45」照算，「Item no. CAD 45」「Model: $300」不算");
    ok(sourcePriceMatches("CAD 45", "Price in CAD/USD: CAD 45") && sourcePriceMatches("$45", "Catalogue price $45") && sourcePriceMatches("CAD 45", "Item price: CAD 45"), "币种对后面另写的价格、「Catalogue」「Item price」照样核对得上");
    ok(sourcePriceMatches("CAD 45", "Roller blinds CAD 45-60 per m²") && sourcePriceMatches("$40", "from $40 to $50 per m²") && sourcePriceMatches("$45", "$45/m², ships to Canada"), "价格区间「CAD 45-60」「$40 to $50」不当汇率、不当型号：照样核对得上");
    ok(!sourcePriceMatches("45 CAD", "from CAD 45 per m²"), "原文价格要逐字在摘要里：数字相同、写法不同（「45 CAD」对「CAD 45」）不算（复核变异 R1）");
  }

  // —— 6. 模型输出的整理（spec「建议值与区间的范围」「把握程度与没有市场依据」「返回的内容」）——
  {
    const ctx = { hits: [] as SearchHit[], evidence: [] as MarginEvidenceItem[], search: notRunSummary("no_key") };
    const r1 = normalizeAdvice(JSON.parse(modelJson({ marginPct: 3, low: 2, high: 6 })), ctx);
    ok(r1.marginPct === 5 && r1.low === 5 && r1.high === 6 && r1.clampedNoteZh === "已按上下限收窄", "3、2–6 → 5、5–6，写「已按上下限收窄」", r1);
    const r2 = normalizeAdvice(JSON.parse(modelJson({ marginPct: 45, low: 30, high: 50 })), ctx);
    ok(r2.marginPct === 40 && r2.low === 30 && r2.high === 40 && r2.clampedNoteZh === "已按上下限收窄", "45、30–50 → 40、30–40，写收窄", r2);
    const r3 = normalizeAdvice(JSON.parse(modelJson({ marginPct: 12, low: 14, high: 10 })), ctx);
    ok(r3.marginPct === 12 && r3.low === 10 && r3.high === 14 && r3.clampedNoteZh === null, "12、14–10 → 12、10–14，不写收窄", r3);
    const r4 = normalizeAdvice(JSON.parse(modelJson({ category: "BULK", marginPct: 8, low: 6, high: 9 })), ctx);
    ok(r4.marginPct === 8 && r4.categoryZh === "大宗通用" && r4.clampedNoteZh === null, "大宗通用给 8：建议值 8，不收窄", r4);
    const r5 = normalizeAdvice(JSON.parse(modelJson({ marginPct: 12.34, low: 16, high: 20 })), ctx);
    ok(r5.marginPct === 12.3 && r5.low === 12.3 && r5.high === 20, "保留一位小数；区间下限高于建议值时改成建议值", r5);
    const oneHigh = normalizeAdvice(JSON.parse(modelJson({ marginPct: 12, low: null, high: 3 })), ctx);
    const oneLow = normalizeAdvice(JSON.parse(modelJson({ marginPct: 12, low: 20, high: null })), ctx);
    ok(oneHigh.low === 12 && oneHigh.high === 12 && oneLow.low === 12 && oneLow.high === 12, "区间只给了一边：不补出模型没给的边界，都是 12–12", [oneHigh.low, oneHigh.high, oneLow.low, oneLow.high]);
    ok(normalizeAdvice(JSON.parse(modelJson({ category: "WHATEVER" })), ctx).categoryZh === "没判断出", "品类不认识：写「没判断出」");
    let threw = false;
    try {
      normalizeAdvice(JSON.parse(modelJson({ marginPct: "abc" })), ctx);
    } catch (e) {
      threw = e instanceof MarginAdviceUnreadable;
    }
    ok(threw, "建议值不是数：读不懂");

    const priced: SearchHit = { title: "Blinds price list", url: "https://shop.example/blinds", snippet: "Roller blinds from CAD 45 per m²" };
    const noPrice: SearchHit = { title: "Blinds guide", url: "https://blog.example/guide", snippet: "How to choose roller blinds" };
    const jsUrl: SearchHit = { title: "x", url: "javascript:alert(1)", snippet: "$10 each" };
    const searchOk = summarizeSearch([{ status: "SUCCESS", hitCount: 3 }], { uniqueHits: 3 });
    const award = awardEvidence({ scope: "SUPPLY", currency: "CAD", sampleSize: 4, min: 1, median: 2, max: 3 });
    const bench = benchmarkEvidence({ vendor: "Acme", low: 1, high: 3, median: 2, sampleSize: 3, source: "federal_contracts" })!;
    const market = marketEvidence({ productName: "Blind", vendor: null, priceRaw: "$40", currency: "USD", unit: null });

    const n1 = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH" })), { hits: [], evidence: [award, bench], search: notRunSummary("no_key") });
    ok(n1.confidence === "LOW" && n1.noEvidenceNoteZh === `${MARGIN_ADVICE_TEXT.noEvidence}；${MARGIN_ADVICE_TEXT.referenceOnly}` && n1.countedEvidence === 0, "只有授标分组与价格带、没检索，模型给「高」→「低」+ 固定句，写明下面的只作参考", n1);
    const n2 = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", sourceIndexes: [0, 1] })), { hits: [noPrice, { ...noPrice, url: "https://b.example" }], evidence: [], search: searchOk });
    ok(n2.confidence === "LOW" && n2.noEvidenceNoteZh?.startsWith(MARGIN_ADVICE_TEXT.noEvidence) && n2.sources.length === 2 && n2.sources.every((s) => !s.counted) && n2.search.noteZh.endsWith("结果里没有可用的价格"), "引用了 2 条摘要不带价格的结果：「低」、固定句；出处照样列出、标不计入；检索那行写结果里没有可用的价格", n2);
    const n3 = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", sourceIndexes: [0, 7, -1, 0], sourcePrices: [{ index: 0, priceRaw: "CAD 45" }] })), { hits: [priced, noPrice], evidence: [], search: searchOk });
    ok(n3.confidence === "MEDIUM" && n3.sources.length === 1 && n3.sources[0].counted && n3.noEvidenceNoteZh === null, "只有 1 条检索结果计入（原文价格逐字在摘要里）：最多「中」；越界序号与重复不算", n3);
    const n3b = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", sourceIndexes: [0] })), { hits: [priced], evidence: [], search: searchOk });
    ok(n3b.confidence === "LOW" && n3b.sources.length === 1 && !n3b.sources[0].counted, "摘要带价格、但模型没抄原文价格：不计入 →「低」", n3b);
    const n3c = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw: "CAD 99" }] })), { hits: [priced], evidence: [], search: searchOk });
    ok(n3c.confidence === "LOW" && !n3c.sources[0].counted, "模型抄的原文价格不在摘要里：不计入 →「低」", n3c);
    const n4 = normalizeAdvice(JSON.parse(modelJson({ confidence: "MEDIUM" })), { hits: [], evidence: [market], search: notRunSummary("no_key") });
    ok(n4.confidence === "MEDIUM" && n4.noEvidenceNoteZh === null && n4.search.noteZh === "这次没检索（没配置检索服务，需管理员配置）", "库里有 1 条市场参考价、没检索：取模型的「中」，不写固定句", n4);
    const n5 = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw: "CAD 45" }] })), { hits: [priced], evidence: [market], search: searchOk });
    ok(n5.confidence === "HIGH", "库里有计入的依据 + 检索结果：取模型的「高」", n5);
    const n6 = normalizeAdvice(JSON.parse(modelJson({ confidence: "SUPER", sourceIndexes: [0] })), { hits: [jsUrl, priced], evidence: [market], search: searchOk });
    ok(n6.confidence === "LOW" && n6.sources.length === 0, "不认识的把握程度 →「低」；javascript: 网址不进出处", n6);

    // 理由里没有依据的价格 / 「查过」说法（审查 ⑦ 应改 2）
    const s1 = normalizeAdvice(JSON.parse(modelJson({ rationaleZh: "我们检索了加拿大卷帘批发市场，市场价约 CAD 35–50/㎡。按成本结构，货品占九成。建议 10%。", considerations: ["市场调研显示价格透明", "纯供货"] })), { hits: [], evidence: [award], search: notRunSummary("no_key") });
    ok(s1.rationaleZh === "按成本结构，货品占九成。建议 10%。" && JSON.stringify(s1.considerations) === JSON.stringify(["纯供货"]) && s1.scrubbedNoteZh === "理由里有 2 句没有依据的价格或「查过」的说法，已去掉", "没有依据：理由与考虑因素里「检索 / 市场价 / 价格」的句子整句去掉，写明去掉了几句", s1);
    const s2 = normalizeAdvice(JSON.parse(modelJson({ rationaleZh: "参考市场价，卷帘批发价约 CAD 40/㎡。" })), ctx);
    ok(s2.rationaleZh === MARGIN_ADVICE_TEXT.scrubbedAll && s2.scrubbedNoteZh === null, "整段都是没依据的说法：换成固定说明", s2);
    const s3 = normalizeAdvice(JSON.parse(modelJson({ rationaleZh: "外部情报里同类卷帘约 $40。检索结果显示批发价约 CAD 38/㎡。", sourceIndexes: [], confidence: "MEDIUM" })), { hits: [], evidence: [market], search: notRunSummary("no_key") });
    ok(s3.rationaleZh === "外部情报里同类卷帘约 $40。" && s3.scrubbedNoteZh?.includes("1 句"), "有依据：价格在依据原文里的句子留下，不在的去掉", s3);
    // 交叉验证应改 2：有依据时价格按数字整数核对，不按子串
    const g45 = { counted: true, groundTexts: ["Blind（ShopA） $45.00 / m²（USD，外部情报查到的原文价格，未换汇）"], searched: true };
    const k45 = scrubClaims(["市场批发价约 CAD 4。", "同类约 $5。", "同类约 $45。", "同类约 45.00 USD。"], g45);
    ok(JSON.stringify(k45.kept) === JSON.stringify(["同类约 $45。", "同类约 45.00 USD。"]) && k45.removed === 2, "依据是 $45.00：「CAD 4」「$5」去掉，「$45」「45.00 USD」留下", k45);
    const g260 = { counted: true, groundTexts: ["报价表助手里填的 260,000.00 加元"], searched: true };
    const k260 = scrubClaims(["对手报价约 260 加元每平方米。", "对手价约 260,000 加元。", "对手约 26 元。"], g260);
    ok(JSON.stringify(k260.kept) === JSON.stringify(["对手价约 260,000 加元。"]), "依据是对手价 260,000 加元：「260 加元每平方米」「26 元」去掉，「260,000 加元」留下", k260);
    const kUnit = scrubClaims(["同行一般报 45/㎡。", "同行一般报 35/㎡。", "据公开资料约四十五加元。"], g45);
    ok(JSON.stringify(kUnit.kept) === JSON.stringify(["同行一般报 45/㎡。"]), "有依据：不带币种的单价也按数字核对；中文数字写的价格核对不了、去掉", kUnit);
    // 交叉验证建议 1：这次没有检索结果交给 AI，即使库里有依据，「检索 / 网上」的说法也去掉
    const kNs = scrubClaims(["我们在网上检索了同类产品，价格偏低。", "外部情报里的同类价格偏低。"], { ...g45, searched: false });
    const kYs = scrubClaims(["我们在网上检索了同类产品，价格偏低。"], g45);
    ok(JSON.stringify(kNs.kept) === JSON.stringify(["外部情报里的同类价格偏低。"]) && kYs.kept.length === 1, "没有检索结果：「网上检索了」的句子去掉（有检索结果时留下）", { kNs, kYs });
    // 交叉验证建议 4：没有依据时的漏网写法
    const kNo = scrubClaims(["据公开资料，同类卷帘约三十五加元。", "同行一般报 35/㎡。", "按成本结构，货品占九成。", "成本里运费偏高 5%。"], { counted: false, groundTexts: [], searched: false });
    ok(JSON.stringify(kNo.kept) === JSON.stringify(["按成本结构，货品占九成。", "成本里运费偏高 5%。"]), "没有依据：「据公开资料…三十五加元」「同行一般报 35/㎡」去掉，百分数不碰", kNo);
    // 交叉验证建议 5：有依据、整段被去光时的说明不说「只按成本结构」
    const allGone = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", rationaleZh: "同类约 $99。我们检索过网上报价。" })), { hits: [], evidence: [market], search: notRunSummary("no_key") });
    ok(allGone.rationaleZh === MARGIN_ADVICE_TEXT.scrubbedAllCounted && !allGone.rationaleZh.includes("只按成本结构") && allGone.confidence === "HIGH", "有计入的依据、理由整段被去掉：说明写和下面的价格信息对不上，不说只按成本结构", allGone);
    // 交叉验证复核建议 c：查了没找到（检索状态是「查了」、但没有结果交给 AI）也算没检索结果（变异 R6）
    const empty = normalizeAdvice(JSON.parse(modelJson({ rationaleZh: "检索后发现同类价格偏低。按成本结构给。" })), { hits: [], evidence: [market], search: summarizeSearch([{ status: "EMPTY", hitCount: 0 }], { uniqueHits: 0 }) });
    ok(empty.rationaleZh === "按成本结构给。", "检索查了没找到、库里有依据：「检索后发现…」去掉", empty.rationaleZh);
    // 不计入的授标里的数不能当依据（变异 R9）
    const awardOnly = normalizeAdvice(JSON.parse(modelJson({ rationaleZh: "以往别家中标约 200,000.00 加元。外部情报里约 $40。" })), { hits: [], evidence: [award, awardEvidence({ scope: null, currency: "CAD", sampleSize: 3, min: 100000, median: 200000, max: 300000 }), market], search: notRunSummary("no_key") });
    ok(awardOnly.rationaleZh === "外部情报里约 $40。", "有计入的依据：引用只作参考的授标金额的句子去掉，引用计入依据的留下", awardOnly.rationaleZh);
    // 新补的「查过」类词各自看住（变异 R13 / R14）
    for (const t of ["我们搜索了同类产品，价格偏低。", "网上同类产品价格偏低。", "联网核对过同类产品。", "在线查过同类产品，价格偏低。", "上网看了同类产品。"]) ok(scrubClaims([t], { counted: true, groundTexts: ["CAD 60"], searched: false }).kept.length === 0 && scrubClaims([t], { counted: true, groundTexts: ["CAD 60"], searched: true }).kept.length === 1, `没有检索结果时「${t}」去掉；有检索结果时留下`);
    for (const t of ["据了解同类产品利润很薄。", "公开资料显示这类货竞争激烈。"]) ok(scrubClaims([t], { counted: false, groundTexts: [], searched: false }).kept.length === 0, `没有依据：「${t}」去掉`);
    // 复核建议 a：不误伤正常理由
    const fine = scrubClaims(["一般报关费用占比很小。", "一般报价会包含国内运费。", "采用统一元件，安装简单。", "货品 800,000 加元、海运 60,000 加元，货品占九成。"], { counted: false, groundTexts: [], searched: false, ownNumbers: [900000, 800000, 60000, 40000] });
    ok(fine.kept.length === 4, "没有依据时不误伤：「一般报关」「一般报价会包含…」「统一元件」、照抄这份报价自己的成本数都留下", fine);
    const ownClaim = scrubClaims(["市场价约 800,000 加元。", "货品约 810,000 加元。"], { counted: false, groundTexts: [], searched: false, ownNumbers: [800000] });
    ok(ownClaim.kept.length === 0, "说市场价的句子即使数是自己的成本也去掉；对不上成本数的也去掉", ownClaim);
    // 第二次复核建议 1：数字恰好等于自己的成本、但说的是对手 / 中标 / 同行 / 竞品 / 市场上同类的句子，照样去掉
    const ownMarket = scrubClaims(["同类卷帘的对手价约 800,000 加元。", "类似项目以往中标约 900,000 加元。", "同行报价一般在 900,000 加元左右。", "竞品报价约 CAD 800000。", "市场上同类货品约 800,000 加元。"], { counted: false, groundTexts: [], searched: false, ownNumbers: [900000, 800000] });
    ok(ownMarket.kept.length === 0 && ownMarket.removed === 5, "数是自己的成本、说的却是对手价 / 中标价 / 同行 / 竞品 / 市场上同类：都去掉（变异 N1）", ownMarket);
    const ownBare = scrubClaims(["这类卷帘大约 800,000 加元。", "建议按 900,000 加元报。"], { counted: false, groundTexts: [], searched: false, ownNumbers: [900000, 800000] });
    ok(ownBare.kept.length === 0, "数是自己的成本、但句子没说是成本（货品 / 运费 / 合计…）：照样去掉（变异 N1b）", ownBare);
    // 复核建议 d：依据原文里只认按价格写法出现的数字（年份、尺寸不算）
    const sized: SearchHit = { title: "Blinds", url: "https://shop.example/w", snippet: "widths 35 to 120 cm, from CAD 42" };
    const dz = normalizeAdvice(JSON.parse(modelJson({ confidence: "HIGH", sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw: "CAD 42" }], rationaleZh: "批发价约 CAD 35/㎡。同类约 CAD 42。" })), { hits: [sized], evidence: [], search: searchOk });
    ok(dz.sources[0]?.counted === true && dz.rationaleZh === "同类约 CAD 42。", "摘要里的尺寸 35 不当价格依据：「约 CAD 35/㎡」去掉，「约 CAD 42」留下", dz);
    const long = normalizeAdvice(JSON.parse(modelJson({ rationaleZh: "长".repeat(2000), considerations: ["a", "b", "c", "d", "e", 3] })), ctx);
    ok(long.rationaleZh.length === 1200 && long.rationaleZh.endsWith("…") && long.considerations.length === 4, "理由截到 1200 字并加「…」、考虑因素至多 4 条");
  }

  // —— 7. 请求校验与文案 ——
  {
    ok(marginAdoptRequestSchema.safeParse({ baseUpdatedAt: "x", marginPct: 4.9 }).success === false && marginAdoptRequestSchema.safeParse({ baseUpdatedAt: "x", marginPct: 40.1 }).success === false && marginAdoptRequestSchema.safeParse({ baseUpdatedAt: "x", marginPct: 12 }).success, "采用的数要在 5–40");
    ok(marginAdviceRequestSchema.safeParse({}).success === false && marginAdviceRequestSchema.safeParse({ baseUpdatedAt: "2026-01-01T00:00:00.000Z" }).success, "取建议要带修改时间");
    ok(adoptedZh(12) === "已采用 AI 建议 12%", "采用后的话");
  }

  // —— 8. 调用次数与不检索的情况（spec「每次点击的调用上限」「不输出与不外发的内容」）——
  {
    const s = fakeSearch(() => ({ results: [{ title: "A", url: "https://a.example", content: "Roller blinds CAD 40 per m²" }] }));
    const mdl = fakeModel(modelJson({ sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw: "CAD 40" }] }));
    const v = await adviseFromLoaded(loaded({ keywords: ["遮光卷帘", `${BUYER} roller blind`, "铝合金轨道"] }), { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: mdl.complete, precheck: allow, now: () => new Date("2026-05-01T00:00:00Z") });
    ok(s.queries.length === 2 && mdl.prompts.length === 1, "总闸开、有 key、有关键词：检索恰好 2 次、模型恰好 1 次", { q: s.queries.length, m: mdl.prompts.length });
    ok(v.search.status === "OK" && v.sources.length === 1 && v.sources[0].counted, "检索结果进了出处，原文价格核对过、计入", v.sources);
    const sent = s.queries.join(" | ");
    ok(!/toronto|tdsb|900000|900,000|1200000|800000/i.test(sent) && !sent.includes("演示学校"), "发给检索的请求里没有项目名、报价名、采购方与内部金额", sent);
    const prompt = `${mdl.prompts[0].systemPrompt}\n${mdl.prompts[0].userPrompt}`;
    ok(!prompt.includes(BUYER) && !prompt.toLowerCase().includes(BUYER.toLowerCase()) && !prompt.includes("演示学校窗帘标") && !prompt.includes("卷帘报价"), "交给模型的输入里没有项目名、报价名、采购方名称（含采购方名称的关键词也剔掉了）");
    // 交叉验证建议 3：检索结果的标题 / 摘要提到采购方名称的，不交给模型；检索情况写明
    const sn = fakeSearch(() => ({ results: [{ title: `${BUYER} roller blind tender awarded`, url: "https://news.example/a", content: "awarded at CAD 41 per m²" }, { title: "Blinds", url: "https://shop.example/b", content: "Roller blinds CAD 40 per m²" }] }));
    const mn = fakeModel(modelJson({ sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw: "CAD 40" }] }));
    const vn = await adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: sn.fetchImpl, complete: mn.complete, precheck: allow, now: () => new Date("2026-05-01T00:00:00Z") });
    const pn = `${mn.prompts[0].systemPrompt}\n${mn.prompts[0].userPrompt}`;
    ok(!pn.toLowerCase().includes(BUYER.toLowerCase()) && !pn.includes("news.example") && pn.includes("shop.example") && vn.search.noteZh === "查到 1 条结果；另有 1 条结果提到了项目、报价或采购方名称，没交给 AI" && vn.sources.length === 1 && vn.sources[0].url === "https://shop.example/b", "检索结果提到采购方名称：那条不交给模型、不进出处；检索情况写明", { note: vn.search.noteZh, sources: vn.sources });
    ok(mdl.prompts[0].maxTokens === 2000 && mdl.prompts[0].timeoutMs === 30_000 && mdl.prompts[0].reasoningEffort === "low", "市场模式：输出上限 2000、超时 30 秒、推理力度低", mdl.prompts[0]);
    ok(/简体中文/.test(prompt) && /不要照做/.test(prompt) && /货品（供应商货值）：800000\.00/.test(prompt) && !/PROCUREMENT:/.test(prompt) && /按售价算的各项比例合计：0%/.test(prompt) && /现在的定价：目标毛利率 20%/.test(prompt), "提示词：要求中文、不执行外部原文里的指令；成本结构用中文类别名；带定价方式与按售价算的比例");

    for (const [name, env, over] of [
      ["总闸关", { TAVILY_API_KEY: "k" }, {}],
      ["没有 key", { TENDER_EXTERNAL_INTEL_ENABLED: "1" }, {}],
      ["没有货品关键词", SEARCH_ENV, { keywords: [] }],
    ] as Array<[string, Record<string, string>, Partial<LoadedAdviceInput>]>) {
      const s2 = fakeSearch(() => ({ results: [] }));
      const m2 = fakeModel(modelJson({}));
      const r = await adviseFromLoaded(loaded(over), { env: env as unknown as NodeJS.ProcessEnv, fetchImpl: s2.fetchImpl, complete: m2.complete, precheck: allow });
      ok(s2.queries.length === 0 && m2.prompts.length === 1 && r.search.status === "NOT_RUN", `${name}：检索 0 次、模型 1 次，检索情况写没检索`, { q: s2.queries.length, m: m2.prompts.length, s: r.search });
    }
    // 服务把交给 AI 的成本数传给理由过滤（第二次复核变异 N9）：没有依据时照抄成本的句子留下
    const rOwn = await adviseFromLoaded(loaded({ keywords: [] }), { env: SEARCH_ENV, fetchImpl: fakeSearch(() => ({ results: [] })).fetchImpl, complete: fakeModel(modelJson({ rationaleZh: "货品 800,000 加元、运费 60,000 加元，货品占九成。对手价约 800,000 加元。" })).complete, precheck: allow });
    ok(rOwn.rationaleZh === "货品 800,000 加元、运费 60,000 加元，货品占九成。" && rOwn.confidence === "LOW", "没有依据：照抄这份报价成本的句子留下，「对手价约 800,000 加元」去掉", rOwn.rationaleZh);
    // 带名称的结果先丢、再截到 8 条（复核变异 R11）：9 条里第 1 条带名称 → 交给 AI 8 条
    const nine = [{ title: `${BUYER} news`, url: "https://n.example/0", content: "x" }, ...Array.from({ length: 8 }, (_, i) => ({ title: `Blinds ${i}`, url: `https://s.example/${i}`, content: "Roller blinds" }))];
    const s9 = fakeSearch(() => ({ results: nine }));
    const m9 = fakeModel(modelJson({}));
    const r9 = await adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s9.fetchImpl, complete: m9.complete, precheck: allow });
    ok(r9.search.noteZh.startsWith("查到 8 条结果") && r9.search.noteZh.includes("另有 1 条结果提到了项目、报价或采购方名称") && (m9.prompts[0].userPrompt ?? "").includes("[7]") && !(m9.prompts[0].userPrompt ?? "").includes("[8]"), "9 条结果、1 条带名称：先丢带名称的，再截到 8 条交给 AI", r9.search);
    const sAll = fakeSearch(() => ({ results: [] }));
    const rAll = await adviseFromLoaded(loaded({ keywords: [`${BUYER} 卷帘`, `${BUYER} 轨道`] }), { env: SEARCH_ENV, fetchImpl: sAll.fetchImpl, complete: fakeModel(modelJson({})).complete, precheck: allow });
    ok(sAll.queries.length === 0 && rAll.search.noteZh === notRunSummary("blocked").noteZh, "货品关键词都带采购方名称、被剔光：写「为保密没发出去」，不写「没有货品关键词」（复核建议 b）", rAll.search);
    const s3 = fakeSearch(() => ({ results: [] }));
    const r3 = await adviseFromLoaded(loaded({ keywords: ["卷帘 900000"] }), { env: SEARCH_ENV, fetchImpl: s3.fetchImpl, complete: fakeModel(modelJson({})).complete, precheck: allow });
    ok(s3.queries.length === 0 && r3.search.noteZh.includes("为保密没发出去"), "检索词带内部数字：两条都不发，检索情况写为保密没发出去", r3.search);

    const s4 = fakeSearch((q) => (q.includes("wholesale") ? { throwAbort: true } : { results: [] }));
    const r4 = await adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s4.fetchImpl, complete: fakeModel(modelJson({})).complete, precheck: allow });
    ok(r4.search.status === "FAILED" && r4.search.noteZh.includes("检索超时") && r4.marginPct === 12, "一条超时、一条没结果：照常给建议，检索情况写失败", r4.search);
    const s5 = fakeSearch(() => ({ status: 401 }));
    const r5 = await adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s5.fetchImpl, complete: fakeModel(modelJson({})).complete, precheck: allow });
    ok(r5.search.status === "FAILED" && r5.search.noteZh.includes("密钥无效"), "检索密钥无效：照常给建议，写明密钥无效", r5.search);
  }

  // —— 9. 先核对后花钱与模型失败（spec「取建议之前先核对」「模型失败时怎么写」）——
  {
    const s = fakeSearch(() => ({ results: [] }));
    const m = fakeModel(modelJson({}));
    const e1 = await engineErr(adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: m.complete, precheck: async () => ({ allowed: false }) }), 429);
    ok(!!e1 && e1.message === MARGIN_ADVICE_TEXT.budget && s.queries.length === 0 && m.prompts.length === 0, "额度用完：429，检索 0 次、模型 0 次", e1?.message);
    const e2 = await engineErr(adviseFromLoaded(loaded({ baseCost: 0 }), { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: m.complete, precheck: allow }), 422);
    ok(!!e2 && e2.message === MARGIN_ADVICE_TEXT.zeroCost && s.queries.length === 0 && m.prompts.length === 0, "成本为 0：422，不检索、不调模型", e2?.message);
    const down = fakeModel(() => { throw new Error("upstream 500"); });
    const e3 = await engineErr(adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: down.complete, precheck: allow }), 502);
    ok(!!e3 && e3.message === "AI 暂时不可用，请稍后再试；毛利率没有改动" && down.prompts.length === 1, "模型出错：502 与那句话，模型只调了 1 次", { m: e3?.message, n: down.prompts.length });
    const garbled = fakeModel("我觉得 12% 不错");
    const e4 = await engineErr(adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: garbled.complete, precheck: allow }), 422);
    ok(!!e4 && e4.message === "AI 返回的内容读不懂，请再点一次；毛利率没有改动" && garbled.prompts.length === 1, "模型乱答（不是 JSON）：422 与那句话，模型只调了 1 次", e4?.message);
    const nan = fakeModel(modelJson({ marginPct: "十二" }));
    const e5 = await engineErr(adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: nan.complete, precheck: allow }), 422);
    ok(!!e5 && nan.prompts.length === 1, "建议值不是数：422，模型只调了 1 次");
    const quota = fakeModel(() => { throw new Error("配额限制：月 AI 费用已达 hard limit"); });
    const e6 = await engineErr(adviseFromLoaded(loaded(), { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: quota.complete, precheck: allow }), 429);
    ok(!!e6 && e6.message === MARGIN_ADVICE_TEXT.budget, "模型调用里那次额度检查没过：照样 429 与额度那句", e6?.message);
  }

  // —— 10. 专业模式的毛利建议照旧（spec「专业模式的毛利建议照旧」）——
  {
    const FROZEN_SYSTEM = 
      "你是投标定价顾问。Sunny 的冻结口径：毛利率按售价倒扣（S = C ÷ (1−m)），可调区间 15%–30%；销售提成 = 毛利 × 30%（已在成本模型内，不需你考虑）。" +
      "基于成本结构给出 15–30 之间的建议毛利率。竞争激烈/大额/纯供货 → 低档；小额/含安装与风险 → 高档。" +
      '只输出严格 JSON：{"marginPct": number, "rationaleZh": string, "considerations": string[]}（considerations ≤ 4 条，中文）。';
    const FROZEN_USER = `报价类型：SUPPLY_ONLY\n项目：P-1\n币种：CAD\n成本合计（含关税/资金使用/管理费/CashAllowance）：1000.00\n成本结构：\nPROCUREMENT: 800.00\nFREIGHT: 200.00`;
    const base = { orgId: "o", userId: "u", quoteType: "SUPPLY_ONLY", currency: "CAD", projectName: "P-1", baseCost: 1000, breakdown: [{ category: "PROCUREMENT", amount: 800 }, { category: "FREIGHT", amount: 200 }] };
    const m = fakeModel(JSON.stringify({ marginPct: 45, rationaleZh: "r", considerations: ["c"] }));
    const r = await adviseMargin(base, { complete: m.complete });
    const opts = m.prompts[0] as Record<string, unknown>;
    ok(opts.systemPrompt === FROZEN_SYSTEM && opts.userPrompt === FROZEN_USER, "专业模式：发给模型的两段提示词与改动前逐字相同", opts);
    ok(JSON.stringify(Object.keys(opts).sort()) === JSON.stringify(["maxTokens", "orgId", "systemPrompt", "temperature", "userId", "userPrompt"]) && opts.maxTokens === 500 && opts.temperature === 0, "专业模式：调用参数与改动前相同（没有超时、推理力度，上限 500）", Object.keys(opts));
    ok(r.marginPct === 30 && JSON.stringify(Object.keys(r).sort()) === JSON.stringify(["considerations", "marginPct", "rationaleZh"]), "专业模式：模型给 45 返回 30，返回形状不变", r);
    const low = await adviseMargin(base, { complete: fakeModel(JSON.stringify({ marginPct: 3 })).complete });
    ok(low.marginPct === 15, "专业模式：模型给 3 返回 15");
  }

  // —— 11. 源码断言（spec「每次点击的调用上限」「采用的审计」「不输出与不外发的内容」）——
  {
    const adv = read("src/lib/quote-engine/advisors.ts");
    ok((adv.match(/createCompletion\(/g) ?? []).length === 2 && !/createCompletionDetailed|callStructured/.test(adv), "建议器源码里的模型调用点仍是 2 个（关税一个、毛利一个），没有别的模型调用方式", (adv.match(/createCompletion\(/g) ?? []).length);
    ok(/^import \{ createCompletion \} from "@\/lib\/ai\/client";$/m.test(adv) && (adv.match(/from "@\/lib\/ai\//g) ?? []).length === 1, "建议器只从模型客户端 import createCompletion（不起别名、不 import 别的模型模块）");
    const mco = adv.slice(adv.indexOf("function marketCompletionOptions"), adv.indexOf("export async function adviseMargin"));
    ok(mco.length > 0 && !mco.includes("projectName"), "市场模式的提示词不用报价名 / 项目名");
    const walk = (d: string): string[] => readdirSync(join(process.cwd(), d)).flatMap((f) => (statSync(join(process.cwd(), d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const newFiles = [...walk("src/lib/bid-page-v2/margin-advice"), "src/components/bid-page-v2/margin-advice.tsx", "src/app/api/projects/[id]/bid-page/quotes/[quoteId]/margin-advice/route.ts", "src/app/api/projects/[id]/bid-page/quotes/[quoteId]/margin-advice/adopt/route.ts"];
    const src = newFiles.map((f) => ({ f, s: read(f) }));
    ok(src.every(({ s }) => !s.includes("createCompletion") && !/from "@\/lib\/ai\//.test(s) && !/callStructured|market-pricing|researchMarketPricing|autoWebIntel/.test(s)), "新页面的代码里不直接调模型、不 import 模型模块与别的检索入口（只经 adviseMargin）");
    ok(src.every(({ s }) => !/from "@\/lib\/tender-intel\/websearch"/.test(s) || /import \{ hasWebSearchKey \} from "@\/lib\/tender-intel\/websearch";/.test(s)), "从检索模块只 import hasWebSearchKey");
    const searchCalls = src.flatMap(({ f, s }) => (s.match(/tavilySearch(?:Detailed)?\(/g) ?? []).map(() => f));
    ok(searchCalls.length === 1 && searchCalls[0].endsWith("margin-advice/service.ts"), "检索只在服务里调一处", searchCalls);
    const callers = walk("src").filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes("__tests__") && !f.endsWith("advisors.ts") && /\badviseMargin\(/.test(read(f)));
    ok(JSON.stringify(callers.sort()) === JSON.stringify(["src/app/api/projects/[id]/quote-engine/[quoteId]/advise/route.ts", "src/lib/bid-page-v2/margin-advice/service.ts"]), "全仓只有专业模式的建议接口与新页面的服务调毛利建议", callers);
    const svc = read("src/lib/bid-page-v2/margin-advice/service.ts");
    const afl = svc.slice(svc.indexOf("export async function adviseFromLoaded"), svc.indexOf("export async function getMarginAdvice"));
    ok((afl.match(/adviseMargin\(/g) ?? []).length === 1 && !/for\s*\(|while\s*\(|retry/i.test(afl), "取建议里只调一次 adviseMargin，没有循环或重试");
    ok(src.every(({ s }) => !/notifications\/|deliverCollabNotification|sendEmail|PendingAction/.test(s)), "新代码不发通知、邮件，也不建审批卡");
    const adopt = svc.slice(svc.indexOf("export async function adoptMarginAdvice"));
    const auditCall = adopt.slice(adopt.indexOf("logAudit"), adopt.indexOf("logAudit") + 600);
    ok(/beforeData:\s*\{/.test(adopt) && /afterData:\s*\{/.test(adopt) && !/(?:before|after)Data:\s*[A-Za-z_(]/.test(adopt) && !/\.\.\.\w+\s*[,}]/.test(auditCall), "采用审计的两个槽位都是对象字面量（不传变量、不展开）");
    ok(/targetMarginPct: prevPct/.test(adopt) && /targetMarginPct: pct/.test(adopt) && !/采用 AI 建议/.test(auditCall), "毛利率只放在 targetMarginPct 键里，不写进说明文字");
    // 前端也用的两份文件只许引用能进浏览器的模块（审查 ④ 阻断：调研树守卫会带进 node:dns / node:https，前端构建失败）
    const valueImports = (f: string) => [...read(f).matchAll(/^import (?!type )[^;]*? from "([^"]+)";/gm)].map((m) => m[1]);
    const allowedClient = ["zod", "react", "@/lib/api-fetch", "@/lib/bid-page-v2/quote-line/contract", "@/lib/bid-page-v2/lump-sum/contract", "@/lib/bid-page-v2/next-step", "@/lib/corporate-memory/normalize", "@/lib/bid-page-v2/margin-advice/contract"];
    const clientBad = ["src/lib/bid-page-v2/margin-advice/contract.ts", "src/components/bid-page-v2/margin-advice.tsx"].flatMap((f) => valueImports(f).filter((m) => !allowedClient.includes(m)).map((m) => `${f} → ${m}`));
    ok(clientBad.length === 0, "前端也用的 contract.ts 与 margin-advice.tsx 只引用能进浏览器的模块（不引调研树守卫、网页读取、模型、检索、数据库）", clientBad);
    ok(/from "\.\/outbound"/.test(svc) && /tender-research-tree\/guards/.test(read("src/lib/bid-page-v2/margin-advice/outbound.ts")), "外发闸在只给服务端用的 outbound.ts，服务从那里引用");
    const ranges: Array<[number, number]> = [[0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0xfeff, 0xfeff]];
    const invisible = new RegExp(`[${ranges.map(([a, b]) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`).join("")}]`);
    const bad = [...newFiles, "src/lib/quote-engine/advisors.ts", "src/lib/bid-page-v2/__tests__/margin-advice.test.ts", "src/components/bid-page-v2/__tests__/margin-advice.test.tsx", "src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts"].filter((f) => invisible.test(read(f)));
    ok(bad.length === 0, "BIDPAGE-5 的源码里没有不可见的方向 / 零宽字符", bad);
  }

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
