/**
 * BIDPAGE-1「标书与报价」页改版：开关关 = 零变化、入口分流、新页面的分区与「下一步」（服务端静态渲染 + 源码断言；无浏览器 / 无 DB）
 * （openspec change bid-page-v2-shell，spec tender/bid-page「开关关着时页面与改版前一致」「三步分区」「更多里的版本历史」
 *   「页内位置照常可达」「下一步的按钮只导航」）
 * 运行：npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { BidTab } from "@/components/project-detail/tabs/bid-tab";
import { ProjectInquirySection } from "@/components/inquiry/project-inquiry-section";
import { BidQuoteArea } from "@/components/quote-engine/bid-quote-area";
import { TenderOurBidCard } from "@/components/quote-engine/tender-our-bid";
import { ProjectSupplierLinks } from "@/components/bid-workflow/project-supplier-links";
import { TenderSourcingEntry } from "@/components/supplier-intel/tender-sourcing-entry";
import { decideBidPageNextStep, type BidPageFacts, type BidPageView } from "@/lib/bid-page-v2/next-step";
import { BidTabEntry } from "../bid-tab-entry";
import { BidPageV2, DOCUMENTS_NO_EDIT_ZH, MoreMenu, NextStepBanner, QUOTE_AMOUNTS_HIDDEN_ZH, StepSection, initialOpenSection, tabHref } from "../bid-page-v2";
import { SOURCING_TEXT } from "@/lib/bid-page-v2/sourcing/contract";

/** BIDPAGE-2：① 看不到金额的人在供应商表下方看到的那句（spec tender/bid-page「新页面不给看不到金额的人显示带金额的旧组件」） */
const SOURCING_AMOUNTS_HIDDEN_ZH = SOURCING_TEXT.roundsHidden;
import { classifySummaryResponse, fetchSummary, nextView, parseSummaryResponse, sectionForAnchor } from "../entry-mode";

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
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

// 既有组件里有 useRouter / usePathname / useSearchParams：给它们一个最小的路由上下文（不会被调用）
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as never;
function render(el: React.ReactElement): string {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value="/projects/p1">
        <SearchParamsContext.Provider value={new URLSearchParams("tab=bid") as never}>{el}</SearchParamsContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>,
  );
}

const NOW = new Date("2026-11-22T12:00:00Z");
function facts(o: Partial<BidPageFacts> = {}): BidPageFacts {
  return {
    now: NOW,
    analysisStatus: "APPROVED",
    supplierCount: 3,
    pendingRfqApprovals: 0,
    inquiry: { askedCount: 2, respondedCount: 1, quotedCount: 1, repliedNoQuoteCount: 0, waitingCount: 0, waitingSince: null },
    quote: { available: true, bid: { status: "NONE", version: null, amount: null }, openDraft: null, approvedUnselected: 0 },
    documents: { canGenerate: true, generatedKinds: 0 },
    canViewAmounts: false,
    canDraftRfq: true,
    ...o,
  };
}

console.log("BIDPAGE-1 新页面与入口");

// —— 1. 开关关 = 零变化（规格场景「开关关」） ——
{
  const combos: Array<{ projectId: string; orgId: string | null; canManage: boolean }> = [
    { projectId: "p1", orgId: "o1", canManage: true },
    { projectId: "p2", orgId: "o1", canManage: false },
    { projectId: "p3", orgId: null, canManage: true },
  ];
  for (const c of combos) {
    const legacy = render(<BidTab {...c} />);
    const entry = render(<BidTabEntry {...c} />);
    ok(legacy === entry && legacy.length > 1000, `开关关（没有记过已开启）：入口的渲染与改版前页面逐字节相同（${JSON.stringify(c)}）`, { legacy: legacy.length, entry: entry.length });
  }
  const legacy = render(<BidTab projectId="p1" orgId="o1" canManage />);
  ok(legacy.includes("data-testid=\"open-version-history\"") && !legacy.includes("bid-page-v2"), "（对照）改版前页面有顶部的版本历史按钮，没有新页面的标记");

  const entrySrc = stripComments(read("src/components/bid-page-v2/bid-tab-entry.tsx"));
  ok(/\n  return <BidTab \{\.\.\.props\} \/>;\n\}/.test(entrySrc) && (entrySrc.match(/<BidTab\b/g) ?? []).length === 1, "入口的改版前分支原样渲染 <BidTab {...props} />：同一组件、同样的属性、不加包裹元素、不加 key（停在旧页面时不会重新挂载）");
  ok((entrySrc.match(/<BidPageV2\b/g) ?? []).length === 1 && /if \(view\) return <BidPageV2 \{\.\.\.props\} view=\{view\} onRefresh=\{\(\) => void load\(\)\} \/>;/.test(entrySrc), "只有拿到「已开启」的 view 才渲染新页面（BIDPAGE-6：带上刷新汇总的回调）");
  ok(/useState<BidPageView \| null>\(null\)/.test(entrySrc) && /setView\(\(prev\) => nextView\(prev, outcome\)\)/.test(entrySrc), "第一次渲染没有 view（= 改版前页面）；之后按 nextView 决定（见下一节）");
  const effectBody = entrySrc.slice(entrySrc.indexOf("const onV2 = view !== null;"), entrySrc.indexOf("if (view) return"));
  ok(/useEffect\(\(\) => \{\s*if \(!onV2\) return;\s*const onFocus/.test(effectBody), "改版前的页面上不挂「回到标签页刷新」的监听（只在新页面上挂）", effectBody);
  const loadBody = entrySrc.slice(entrySrc.indexOf("const load = useCallback("), entrySrc.indexOf("}, [projectId]);"));
  ok(loadBody.length > 50 && !/console\.|toast|location|router|history|localStorage|sessionStorage|document\.cookie/.test(loadBody), "入口取数这一段没有打日志、提示、跳转、改地址、写存储", loadBody);
  // 整个入口文件与取数函数所在文件：都没有日志、提示、跳转、改地址、写存储（另起 effect 打日志、401 跳登录这类坏改动也抓得到）
  const sideEffects = /console\.|toast|window\.location|location\.(assign|replace|href)|router\.|useRouter|history\.|localStorage|sessionStorage|document\.cookie|alert\(/;
  ok(!sideEffects.test(entrySrc), "入口组件文件里没有日志、提示、跳转、改地址、写存储", entrySrc.match(sideEffects));
  ok(!sideEffects.test(stripComments(read("src/components/bid-page-v2/entry-mode.ts"))), "取数函数文件（entry-mode.ts）里没有日志、提示、跳转、改地址、写存储");
  ok((entrySrc.match(/useEffect\(/g) ?? []).length === 2, "入口只有两个 effect：挂载时取一次、新页面上挂焦点监听（没有另起的 effect）", (entrySrc.match(/useEffect\(/g) ?? []).length);
  ok(!/sessionStorage|localStorage/.test(entrySrc) && !/sessionStorage|localStorage/.test(stripComments(read("src/components/bid-page-v2/entry-mode.ts"))), "入口不在浏览器里记「开过」（开过再关时第一次渲染仍是改版前页面）");
  ok(!/apiJson|apiFetch/.test(entrySrc), "入口不用 apiJson（401 时不跳登录、没有副作用）");
  const modeSrc = stripComments(read("src/components/bid-page-v2/entry-mode.ts"));
  ok(/fetchSummary\(projectId, \(input, init\) => fetch\(input, init\)\)/.test(entrySrc) && (entrySrc.match(/fetch\(/g) ?? []).length === 1 && /fetchImpl\(`\/api\/projects\/\$\{encodeURIComponent\(projectId\)\}\/bid-page-summary`, \{ credentials: "include", cache: "no-store" \}\)/.test(modeSrc) && !/method:/.test(modeSrc + entrySrc), "入口只发一个 GET 汇总请求（网址与参数在 fetchSummary 里）");

  const page = stripComments(read("src/app/(main)/projects/[id]/page.tsx"));
  ok(page.includes('import { BidTabEntry } from "@/components/bid-page-v2/bid-tab-entry";') && !/import \{ BidTab \}/.test(page), "项目页引入入口组件、不再直接引入 BidTab");
  ok((page.match(/<BidTabEntry projectId=\{id\} orgId=\{project\.orgId\} canManage=\{canManage\} \/>/g) ?? []).length === 1 && !/<BidTab\b/.test(page), "项目页「标书与报价」页签渲染入口组件，属性与原来给 BidTab 的相同");
  ok(/activeTab === "bid" && \(\s*<BidTabEntry /.test(page), "入口组件挂在 activeTab === \"bid\" 的位置");
}

// —— 2. 入口分流判定（规格场景「汇总接口说没开、报错或请求失败」「开关开着」） ——
{
  const good = { enabled: true, view: decideBidPageNextStep(facts()) };
  ok(parseSummaryResponse(200, good).ok, "200 + enabled === true + 形状对 → 新页面");
  const bad: Array<[string, number, unknown]> = [
    ["404", 404, { error: "新版标书与报价页未启用" }],
    ["500", 500, { error: "x" }],
    ["401", 401, { error: "未登录" }],
    ["200 但 enabled 是 false", 200, { ...good, enabled: false }],
    ["200 但 enabled 是字符串", 200, { ...good, enabled: "true" }],
    ["200 但没有 view", 200, { enabled: true }],
    ["200 但 view 缺分区", 200, { enabled: true, view: { ...good.view, sections: { sourcing: { statusZh: "x" } } } }],
    ["200 但 expanded 不认识", 200, { enabled: true, view: { ...good.view, expanded: "x" } }],
    ["200 但不是 JSON 对象", 200, null],
    ["200 但是字符串", 200, "enabled"],
  ];
  for (const [name, status, body] of bad) ok(!parseSummaryResponse(status, body).ok, `${name} → 改版前页面`);

  ok(!parseSummaryResponse(200, { enabled: true, view: { ...good.view, viewer: undefined } }).ok, "200 但 view 缺 viewer → 改版前页面");
  ok(!parseSummaryResponse(404, good).ok && !parseSummaryResponse(500, good).ok, "状态码不是 200、哪怕内容是合法的「已开启」→ 改版前页面（单独守住状态码判断）");
  // 结果分类：已开启 / 明确未启用（404）/ 出错
  ok(classifySummaryResponse(200, good).kind === "enabled" && classifySummaryResponse(404, { error: "x" }).kind === "disabled" && classifySummaryResponse(404, good).kind === "disabled", "分类：200+已开启 → enabled；404（不管内容）→ disabled");
  ok([[500, good], [401, null], [200, { enabled: false }], [200, null], [302, good]].every(([st, b]) => classifySummaryResponse(st as number, b).kind === "error"), "分类：500 / 401 / 200 但没开 / 不是 JSON / 其它状态 → error");
}

// —— 2b. 入口真实的取数流程（注入假的 fetch） ——
async function entryFlow() {
  const view = decideBidPageNextStep(facts());
  const good = { enabled: true, view };
  const res = (status: number, body: unknown, jsonThrows = false) => async () => ({ status, json: async () => { if (jsonThrows) throw new Error("not json"); return body; } });
  const calls: string[] = [];
  const spy = (status: number, body: unknown) => async (input: string, init?: { credentials?: string; cache?: string }) => { calls.push(`${input}|${init?.credentials}|${init?.cache}`); return { status, json: async () => body }; };
  const runs: Array<[string, Parameters<typeof fetchSummary>[1], string]> = [
    ["200 + 合法的已开启", res(200, good), "enabled"],
    ["404 + 合法的已开启内容", res(404, good), "disabled"],
    ["404 + 报错内容", res(404, { error: "新版标书与报价页未启用" }), "disabled"],
    ["500 + 合法的已开启内容", res(500, good), "error"],
    ["401", res(401, { error: "未登录" }), "error"],
    ["200 但不是 JSON", res(200, null, true), "error"],
    ["200 但 enabled 是字符串", res(200, { ...good, enabled: "true" }), "error"],
    ["请求本身失败", async () => { throw new TypeError("Failed to fetch"); }, "error"],
  ];
  for (const [name, impl, kind] of runs) {
    const out = await fetchSummary("p 1", impl);
    ok(out.kind === kind, `取数：${name} → ${kind}`, out);
  }
  await fetchSummary("p 1/x", spy(404, null));
  ok(calls[0] === "/api/projects/p%201%2Fx/bid-page-summary|include|no-store", "只发一个 GET：项目 id 编码进路径，带 cookie、不缓存", calls);
  // 拿到结果后用哪份汇总
  const other = decideBidPageNextStep(facts({ supplierCount: 9 }));
  ok(nextView(null, { kind: "enabled", view }) === view && nextView(null, { kind: "disabled" }) === null && nextView(null, { kind: "error" }) === null, "还没进新页面：只有已开启才换新页面；404 / 出错 → 仍是改版前页面");
  ok(nextView(view, { kind: "enabled", view: other }) === other, "已在新页面：刷新拿到新的汇总 → 换成新的");
  ok(nextView(view, { kind: "error" }) === view, "已在新页面：刷新出错（500 / 401 / 断网 / 形状不对）→ 保留当前这份，不退回旧页面");
  ok(nextView(view, { kind: "disabled" }) === null, "已在新页面：明确 404（开关关了 / 不在名单）→ 回到改版前页面");
}

// —— 3. 新页面：分区、状态、只展开一个（规格场景「分区与状态」） ——
{
  const view: BidPageView = decideBidPageNextStep(facts({ canViewAmounts: true }));
  ok(view.rule === "start_quote" && view.expanded === "quote", "（夹具）下一步指向 ②", view);
  const html = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={view} />);
  const iS = html.indexOf("① 找供应商、询价"), iQ = html.indexOf("② 定报价"), iD = html.indexOf("③ 出文件"), iN = html.indexOf("data-testid=\"bid-page-next-step\"");
  ok(iN >= 0 && iN < iS && iS < iQ && iQ < iD, "从上到下：下一步 → ① → ② → ③", { iN, iS, iQ, iD });
  ok(html.includes(">2 家已询价，1 家已回<"), "① 的状态是「2 家已询价，1 家已回」");
  const openOf = (h: string, sec: string) => new RegExp(`data-testid="bid-page-section-${sec}" data-open="1"`).test(h);
  ok(openOf(html, "quote") && !openOf(html, "sourcing") && !openOf(html, "documents"), "只有 ② 展开");
  const bodyHidden = (id: string) => new RegExp(`<div id="${id}-body" hidden=""`).test(html);
  ok(!bodyHidden("bid-page-quote") && bodyHidden("bid-page-sourcing") && bodyHidden("bid-page-documents"), "收起的分区内容仍在页面上、只加 hidden");
  ok(html.includes("开始做报价") && html.includes("去「定报价」") && html.includes("已有 1 家报价"), "下一步横条：结论、按钮、原因");
  ok(!html.includes("国内供应商简报"), "新页面不显示国内供应商简报面板");
  const pageSrc = stripComments(read("src/components/bid-page-v2/bid-page-v2.tsx"));
  ok(!/china-supplier-brief|ChinaSupplierBriefPanel/.test(pageSrc), "新页面不引入国内供应商简报面板");
  ok(["SourcingStep", "QuoteStep", "ProjectQuoteSection", "DocumentsStep", "VersionHistoryDrawer"].every((c) => new RegExp(`<${c}\\b`).test(pageSrc)), "三个分区挂的组件（① 是 BIDPAGE-2 的供应商表，② 是 BIDPAGE-3 的报价区，③ 是 BIDPAGE-7 的文件表），版本历史用同一个抽屉");
  // BIDPAGE-7：③ 不再挂改版前的「一键生成文档」菜单（改版前的页面照挂）；生成成功后刷新汇总，价格表导出用 ② 报来的状态
  ok(!/ProjectGenerateMenu|project-generate-menu/.test(pageSrc) && /<ProjectGenerateMenu\b/.test(stripComments(read("src/components/project-detail/tabs/bid-tab.tsx"))), "新页面不再引用改版前的菜单；改版前的页签照挂");
  ok(/documents: view\.viewer\.canGenerate \? \(\s*<DocumentsStep projectId=\{projectId\} canViewAmounts=\{showAmounts\} priceExport=\{priceExport\} onChanged=\{onDocumentsChanged\} \/>/.test(pageSrc), "③ 有编辑权限才挂文件表，金额门与 ② 的导出状态由页面传");
  ok(/\) : \(\s*<div className="space-y-4">\s*<AmountsHiddenNote textZh=\{DOCUMENTS_NO_EDIT_ZH\} testId="bid-page-documents-no-edit" \/>\s*\{showAmounts \? <PriceExportOnly projectId=\{projectId\} priceExport=\{priceExport\} \/> : null\}/.test(pageSrc), "③ 没有编辑权限：那句说明；看得到金额的人另有价格表导出那一行（「下一步」「已定」会带他们来）");
  ok(/const onDocumentsChanged = useCallback\(\(\) => \{\s*userTouched\.current = true;\s*onRefresh\?\.\(\);\s*\}, \[onRefresh\]\);/.test(pageSrc), "③ 生成成功后刷新汇总，算自己开合过（不把 ③ 收起）");
  ok(/<QuoteStep projectId=\{projectId\} onBidChanged=\{onBidChanged\} onExportChange=\{setPriceExport\} \/>/.test(pageSrc) && /useState<PriceExportState>\(\{ kind: "loading" \}\)/.test(pageSrc), "② 把价格表导出的状态报给页面，起初是「正在读取」");
  // BIDPAGE-2：① 不再挂采购工作台链接卡与关联供应商卡（改版前的页面照挂）；询价区挂在 ① 的新组件里
  const stepSrc = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  const legacyTabSrc = stripComments(read("src/components/project-detail/tabs/bid-tab.tsx"));
  ok(!/TenderSourcingEntry|ProjectSupplierLinks|ProjectInquirySection/.test(pageSrc) && !/TenderSourcingEntry|ProjectSupplierLinks/.test(stepSrc) && /<ProjectInquirySection\b/.test(stepSrc) && /<TenderSourcingEntry\b/.test(legacyTabSrc) && /<ProjectSupplierLinks\b/.test(legacyTabSrc), "新页面不挂采购工作台链接卡与关联供应商卡，询价区在 ① 的新组件里；改版前的页面照挂那两张卡");
  // BIDPAGE-6：改版前的我方报价卡并入 ② 最上面的「我方报价」一行（在 QuoteStep 里）；改版前的页面与工作台照旧挂卡
  ok(!/TenderOurBidCard/.test(pageSrc) && /<OurBidLineView\b/.test(stripComments(read("src/components/bid-page-v2/quote-step.tsx"))) && /<TenderOurBidCard\b/.test(stripComments(read("src/components/project-detail/tabs/bid-tab.tsx"))) && /<TenderOurBidCard\b/.test(stripComments(read("src/components/project-detail/tabs/workbench-tab.tsx"))), "新页面不挂改版前的我方报价卡，改成 ② 最上面的「我方报价」一行；改版前的页面与工作台照旧挂卡");
  ok(!/BidWorkspacePanel|BidQuoteArea|bid-workspace-panel|bid-quote-area"/.test(pageSrc.replace(/id="bid-quote-area"/g, "")), "新页面不挂投标工作区面板与改版前的报价区（BIDPAGE-3 design D10；旧页面照挂）");

  const toReq = decideBidPageNextStep(facts({ analysisStatus: "REVIEW_REQUIRED", inquiry: { askedCount: 0, respondedCount: 0, quotedCount: 0, repliedNoQuoteCount: 0, waitingCount: 0, waitingSince: null } }));
  const reqHtml = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={toReq} />);
  ok(toReq.rule === "requirements_unapproved" && openOf(reqHtml, "sourcing") && reqHtml.includes("去「招标要求」"), "下一步指向招标要求时展开 ①", toReq.rule);
  const also = decideBidPageNextStep(facts({ analysisStatus: "REVIEW_REQUIRED" }));
  ok(render(<BidPageV2 projectId="p1" orgId="o1" canManage view={also} />).includes("另外：招标分析还没批准"), "已经往下走了、招标分析还没批准：横条顺带一句");
  const entryProps = stripComments(read("src/components/bid-page-v2/bid-page-v2.tsx"));
  ok(/\{ view: BidPageView; onRefresh\?: \(\) => void \};/.test(entryProps), "新页面一定带着汇总结果渲染（没有「读取中」的新页面）；刷新回调可选");
}

// —— 3b. 带金额的既有组件只给看得到金额的人挂（规格场景「看不到金额的人在新页面上看不到带金额的旧组件」） ——
{
  // 我方报价卡与投标工作区第一次渲染是空的（等接口回来才有内容），只能用源码断言（见本节最后）
  ok(render(<TenderOurBidCard projectId="p1" />) === "", "（对照）我方报价卡第一次渲染是空的");
  const legacyPieces: Array<[string, string]> = [
    ["询价区", render(<ProjectInquirySection projectId="p1" orgId="o1" canManage />)],
    ["报价区", render(<BidQuoteArea projectId="p1" />)],
  ];
  ok(legacyPieces.every(([, h]) => h.length > 40), "（对照）询价区、报价区各自渲染出内容", legacyPieces.map(([n, h]) => [n, h.length]));
  const shown = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={decideBidPageNextStep(facts({ canViewAmounts: true }))} />);
  const hidden = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={decideBidPageNextStep(facts({ canViewAmounts: false }))} />);
  for (const [name, h] of legacyPieces) {
    if (name === "报价区") {
      // BIDPAGE-8：旧版报价单（报价区第一次渲染就是它）不再挂在 ② 下面，挪进「更多」的抽屉、打开时才挂
      const shownLegacy = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={{ ...decideBidPageNextStep(facts({ canViewAmounts: true })), viewer: { canViewAmounts: true, quoteAvailable: true, canGenerate: true, hasLegacyQuotes: true } }} />);
      ok(!shown.includes(h) && !hidden.includes(h) && !shownLegacy.includes(h), "旧版报价单不再直接挂在新页面上（有旧报价单时也只在「更多」里打开）");
      continue;
    }
    ok(shown.includes(h), `看得到金额：新页面挂着${name}`);
    ok(!hidden.includes(h), `看不到金额：新页面不挂${name}`);
  }
  ok(hidden.includes(SOURCING_AMOUNTS_HIDDEN_ZH) && hidden.includes(QUOTE_AMOUNTS_HIDDEN_ZH) && !shown.includes(SOURCING_AMOUNTS_HIDDEN_ZH) && !shown.includes(QUOTE_AMOUNTS_HIDDEN_ZH), "看不到金额：① ② 各一句说明（为什么看不到、找谁）；看得到金额时没有这两句");
  ok(hidden.includes("id=\"bid-quote-area\"") && shown.includes("id=\"bid-quote-area\""), "两种人都有投标价区块的位置（项目页「下一步」卡跳得过来）");
  const sup = render(<ProjectSupplierLinks projectId="p1" orgId="o1" />);
  const src = render(<TenderSourcingEntry projectId="p1" />);
  ok(!hidden.includes(sup) && !hidden.includes(src) && !shown.includes(sup) && !shown.includes(src), "BIDPAGE-2：两种人都不再看到采购工作台链接卡与关联供应商卡");
  ok(hidden.includes("id=\"project-suppliers\"") && shown.includes("id=\"project-suppliers\""), "两种人都有「本项目的供应商」表的位置（#project-suppliers）");
  const pageSrc = stripComments(read("src/components/bid-page-v2/bid-page-v2.tsx"));
  const stepSrc = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  ok(/showAmounts \? \(\s*<ProjectInquirySection /.test(stepSrc) && /<SourcingStep [^>]*showAmounts=\{showAmounts\}/.test(pageSrc) && /quote: showAmounts \? \(/.test(pageSrc) && /const showAmounts = view\.viewer\.canViewAmounts;/.test(pageSrc), "挂不挂只看汇总接口给的 viewer.canViewAmounts（① 由页面传给新组件）");
  const qStart = pageSrc.indexOf("quote: showAmounts ? (");
  const qElse = pageSrc.indexOf(") : (", qStart);
  const qEnd = pageSrc.indexOf("documents:", qElse);
  const yes = pageSrc.slice(qStart, qElse), no = pageSrc.slice(qElse, qEnd);
  ok(/<QuoteStep projectId=\{projectId\} onBidChanged=\{onBidChanged\} onExportChange=\{setPriceExport\} \/>/.test(yes) && !/<ProjectQuoteSection\b|bid-page-legacy-quote/.test(yes), "② 看得到金额的一支：报价区（含我方报价一行，定了以后刷新汇总）；旧版报价单不再挂在 ② 下面（BIDPAGE-8 挪进「更多」）");
  // BIDPAGE-8：旧版报价单在「更多」里，只给看得到金额的人、只在项目有旧报价单时挂
  ok(/const hasLegacyQuotes = showAmounts && view\.viewer\.hasLegacyQuotes === true;/.test(pageSrc) && /\{hasLegacyQuotes \? <LegacyQuotesDrawer projectId=\{projectId\}/.test(pageSrc) && /function LegacyQuotesDrawer[\s\S]*\{open \? <ProjectQuoteSection projectId=\{projectId\} \/> : null\}/.test(pageSrc), "旧版报价单的抽屉：看得到金额且汇总说有旧报价单时才挂，打开时才挂同一个 ProjectQuoteSection");
  ok(/onOpenLegacyQuotes=\{hasLegacyQuotes \? \(\) => setLegacyOpen\(true\) : undefined\}/.test(pageSrc), "没有旧报价单时「更多」不给这一项");
  ok(!/<TenderOurBidCard\b|<QuoteStep\b|<ProjectQuoteSection\b/.test(no) && /QUOTE_AMOUNTS_HIDDEN_ZH/.test(no) && /id="bid-quote-area"/.test(no), "② 看不到金额的一支：只有说明和位置，没有这些组件", no);
  ok((pageSrc.match(/<QuoteStep\b/g) ?? []).length === 1 && (pageSrc.match(/<ProjectQuoteSection\b/g) ?? []).length === 1 && (pageSrc.match(/<SourcingStep\b/g) ?? []).length === 1 && (stepSrc.match(/<ProjectInquirySection\b/g) ?? []).length === 1 && (stepSrc.match(/<SourcingSuggestionsCard\b/g) ?? []).length === 1, "这几个组件在新页面里各只出现一次（没有别处绕过金额门）");
  ok(QUOTE_AMOUNTS_HIDDEN_ZH.length < 80 && /找/.test(QUOTE_AMOUNTS_HIDDEN_ZH) && !/[A-Za-z]{3,}/.test(QUOTE_AMOUNTS_HIDDEN_ZH + SOURCING_AMOUNTS_HIDDEN_ZH), "说明是中文；② 写了找谁");
  ok(SOURCING_AMOUNTS_HIDDEN_ZH === "询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。" && QUOTE_AMOUNTS_HIDDEN_ZH === "报价的金额与成本只给项目负责人和有财务查看权的同事看。要做报价或查看金额，请找他们。", "两句说明与规格逐字一致");
  // 「更多」里的版本历史会经旧接口带出金额：只给看得到金额的人
  ok(shown.includes("data-testid=\"bid-page-more\"") && !hidden.includes("data-testid=\"bid-page-more\""), "看得到金额：右上角有「更多」；看不到：没有「更多」（里面的版本历史会带出金额）");
  ok(/\{showAmounts \? <VersionHistoryDrawer /.test(pageSrc) && (pageSrc.match(/<VersionHistoryDrawer\b/g) ?? []).length === 1, "版本历史抽屉只给看得到金额的人挂");
  // 报价功能没开不影响挂不挂询价区（询价与报价引擎无关）
  const engineOff = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={decideBidPageNextStep(facts({ canViewAmounts: true, quote: { available: false, bid: { status: "NONE", version: null, amount: null }, openDraft: null, approvedUnselected: 0 } }))} />);
  ok(engineOff.includes(legacyPieces[0]![1]) && !engineOff.includes(SOURCING_AMOUNTS_HIDDEN_ZH), "报价功能没开、看得到金额的人：照样挂询价区，没有说明");
}

// —— 4. 「更多」里的版本历史（规格场景「版本历史在更多里」） ——
{
  const html = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={decideBidPageNextStep(facts({ canViewAmounts: true }))} />);
  ok(html.includes("data-testid=\"bid-page-more\"") && html.includes(">更多<"), "右上角有「更多」");
  ok(!html.includes("data-testid=\"open-version-history\""), "顶部没有单独的「版本历史」按钮（菜单收起时也不在页面上）");
  const menu = renderToStaticMarkup(<MoreMenu onOpenVersions={() => undefined} initialOpen />);
  ok(menu.includes("role=\"menu\"") && menu.includes("data-testid=\"open-version-history\"") && menu.includes("版本历史"), "「更多」打开后有「版本历史」");
  ok(!menu.includes("open-legacy-quotes") && !menu.includes("旧版报价单"), "没有旧报价单（不给 onOpenLegacyQuotes）时「更多」里没有「旧版报价单」");
  const menuLegacy = renderToStaticMarkup(<MoreMenu onOpenVersions={() => undefined} onOpenLegacyQuotes={() => undefined} initialOpen />);
  ok(menuLegacy.includes("data-testid=\"open-legacy-quotes\"") && menuLegacy.includes(">旧版报价单<") && menuLegacy.indexOf("版本历史") < menuLegacy.indexOf("旧版报价单"), "有旧报价单时「更多」里多一项「旧版报价单」（在版本历史下面）");
}

// —— 5. 页内位置照常可达（规格场景「从项目页下一步卡跳到投标价」） ——
{
  ok(sectionForAnchor("#bid-quote-area") === "quote" && sectionForAnchor("#bid-workspace") === "quote", "#bid-quote-area / #bid-workspace → ②");
  ok(sectionForAnchor("#rfq-section") === "sourcing" && sectionForAnchor("#rfq-round-abc123") === "sourcing", "#rfq-section / #rfq-round-… → ①");
  ok(sectionForAnchor("#bid-page-documents") === "documents" && sectionForAnchor("#bid-page-quote") === "quote", "分区自己的位置");
  ok(sectionForAnchor("") === null && sectionForAnchor(null) === null && sectionForAnchor("#project-discussion") === null && sectionForAnchor("#%E0%A4%A") === null, "空的、不认识的、写坏了的 #位置 → 不展开");
  ok(sectionForAnchor("#rfq-round-%E4%B8%80") === "sourcing", "编码过的 #位置照样认");
  ok(sectionForAnchor("#project-suppliers") === "sourcing", "#project-suppliers（本项目的供应商表）→ ①（BIDPAGE-2）");
  const html = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={decideBidPageNextStep(facts({ analysisStatus: null }))} />);
  ok(html.includes("id=\"bid-quote-area\""), "投标价区块的位置在页面上（② 收起时也在）");
  const pageSrc = stripComments(read("src/components/bid-page-v2/bid-page-v2.tsx"));
  ok(/window\.addEventListener\("hashchange", expandForHash\)/.test(pageSrc) && /sectionForAnchor\(hash\)/.test(pageSrc), "挂载时与 hashchange 时按 #位置 展开分区");
  ok(/scrollIntoView\(\{ behavior: "auto", block: "start" \}\)/.test(pageSrc.slice(pageSrc.indexOf("const expandForHash"), pageSrc.indexOf("expandForHash();"))), "按 #位置 展开后自己滚过去一次（不只靠项目页 1.6 秒的重滚）");
  const toSourcing = decideBidPageNextStep(facts({ supplierCount: 0, inquiry: { askedCount: 0, respondedCount: 0, quotedCount: 0, repliedNoQuoteCount: 0, waitingCount: 0, waitingSince: null } }));
  ok(toSourcing.expanded === "sourcing" && initialOpenSection("#bid-quote-area", toSourcing) === "quote", "#位置 优先：下一步指向 ①、地址带 #bid-quote-area → 展开 ②");
  ok(initialOpenSection("", toSourcing) === "sourcing" && initialOpenSection("#project-discussion", toSourcing) === "sourcing", "没有 #位置（或不认识）→ 展开下一步指向的那个");
  ok(initialOpenSection("#bid-quote-q1", toSourcing) === "quote", "从「报价等你批准」通知点进来（#bid-quote-{报价 id}）：展开 ②（BIDPAGE-6）");
  {
    // spec tender/bid-page「页内位置照常可达」场景「从工作台跳到本项目供应商」：下一步指向 ②、地址带 #project-suppliers → ① 展开，表在页面上
    const toQuote = decideBidPageNextStep(facts({ canViewAmounts: false }));
    const html = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={toQuote} />);
    ok(toQuote.expanded === "quote" && initialOpenSection("#project-suppliers", toQuote) === "sourcing" && html.includes("id=\"project-suppliers\""), "#project-suppliers 优先：下一步指向 ② 时展开 ①，带 project-suppliers 的表在页面上", toQuote.expanded);
  }
  ok(/useEffect\(\(\) => \{\s*if \(userTouched\.current \|\| sectionForAnchor\(window\.location\.hash\)\) return;/.test(pageSrc), "汇总刷新后跟着「下一步」展开：人自己开合过、或地址里有 #位置 时不动");
}

// —— 6. 「下一步」的按钮只导航（规格场景「点按钮」） ——
{
  const pageSrc = stripComments(read("src/components/bid-page-v2/bid-page-v2.tsx"));
  const goBody = pageSrc.slice(pageSrc.indexOf("const go = useCallback("), pageSrc.indexOf("[router],", pageSrc.indexOf("const go = useCallback(")));
  ok(goBody.length > 50 && /setOpen\(/.test(goBody) && /scrollIntoView/.test(goBody) && /router\.replace\(tabHref\(window\.location\.href, target\.tab\), \{ scroll: false \}\)/.test(goBody), "按钮处理：展开分区 + 滚动，或用 router.replace 换地址里的 ?tab=（与项目页切页签同一做法）", goBody.slice(0, 400));
  ok(!/history\.(replaceState|pushState)/.test(goBody), "不用原生 history 切页签（这个版本的 Next 不同步 useSearchParams，浏览器实测）");
  ok(!/fetch\(|apiJson|apiFetch|method:|POST|approve|send|save|router\.push/i.test(goBody), "按钮处理里没有任何请求、批准、发送、保存，也不 push 新的历史记录", goBody);
  ok(!/fetch\(|apiJson|apiFetch/.test(pageSrc), "新页面本身不发任何请求（取数只在入口的 GET 与既有组件里）");
  ok(tabHref("https://x.test/projects/p1?tab=bid&from=list&activity=a1#bid-quote-area", "requirements") === "/projects/p1?tab=requirements&from=list", "切到「招标要求」：换掉 tab、保留其它参数、去掉动态深链与 #位置");

  let clicked: unknown = null;
  const banner = renderToStaticMarkup(<NextStepBanner view={decideBidPageNextStep(facts())} onGo={(t) => (clicked = t)} />);
  ok(banner.includes("data-testid=\"bid-page-next-step-action\"") && clicked === null, "横条渲染时不触发导航");
}

// —— 7. 分区组件 ——
{
  const html = renderToStaticMarkup(<StepSection section="documents" statusZh="已生成 2 种文件" open={false} onToggle={() => undefined}><p>内容</p></StepSection>);
  ok(html.includes("③ 出文件") && html.includes("已生成 2 种文件") && html.includes("aria-expanded=\"false\"") && /hidden=""/.test(html) && html.includes("<p>内容</p>"), "收起：标题 + 状态，aria-expanded=false，内容在但 hidden");
  const opened = renderToStaticMarkup(<StepSection section="documents" statusZh={null} open onToggle={() => undefined}><p>内容</p></StepSection>);
  ok(opened.includes("aria-expanded=\"true\"") && !/hidden=""/.test(opened) && opened.includes("正在读取…"), "展开：没有 hidden；没状态时写「正在读取…」");
}

// —— 8. ③ 对没有编辑权限的人 ——
{
  const noEdit = render(<BidPageV2 projectId="p1" orgId="o1" canManage={false} view={decideBidPageNextStep(facts({ documents: { canGenerate: false, generatedKinds: 0 } }))} />);
  ok(noEdit.includes(DOCUMENTS_NO_EDIT_ZH) && DOCUMENTS_NO_EDIT_ZH === "生成文件需要项目编辑权限，请找项目负责人。", "没有编辑权限：③ 里有「生成文件需要项目编辑权限，请找项目负责人。」（不是一片空白）");
  const canEdit = render(<BidPageV2 projectId="p1" orgId="o1" canManage view={decideBidPageNextStep(facts())} />);
  ok(!canEdit.includes(DOCUMENTS_NO_EDIT_ZH), "有编辑权限：没有这句");
}

entryFlow()
  .then(() => {
    console.log(`\n${pass} 通过，${fail} 失败`);
    if (fail > 0) process.exit(1);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
