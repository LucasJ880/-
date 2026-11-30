/**
 * BIDPAGE-8 专业模式报价页五块的中文模式（openspec change bid-page-zh-copy，spec tender/bid-page-chinese-ui
 * 「专业模式报价页按组织开关写中文」「给客户的报价单保留英文」「旧英文行说明的中文兜底」「开关关着时逐字不变」）
 *
 * 运行：npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx
 *
 * 开关关（不传 zh）怎么证（design D10）：五块都在挂载后才取数，静态渲染只看得到第一屏，所以
 *  1) 源码关投影：把 `zh ? 甲 : 乙` 换成「乙」、去掉中文标记的接线，按 React 语义规整后与 main 源码逐个结构相同
 *     （指纹在 main `9b7ad503` 上用 `zh-scan.ts` 的 offFingerprint 录下）；
 *  2) 第一屏静态渲染与 main 上录下的 sha256 相同；
 *  3) 浏览器对比见报告 §3。
 */
import * as React from "react";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { CostImportPanel } from "../cost-import-panel";
import { CustomerQuoteBuilder } from "../customer-quote-builder";
import { PricingControlCenter } from "../pricing-control-center";
import { APPENDIX_A_LEFT, collectUiStrings, englishLeftover, isZhPlumbing, offFingerprint, parseTsx } from "@/lib/bid-page-v2/__tests__/zh-scan";
import { PCC_ZH } from "@/lib/bid-page-v2/zh-copy/pro-mode";

void React;
let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : ""); }
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const DIR = "src/components/quote-engine";
const read = (f: string) => readFileSync(`${DIR}/${f}`, "utf8");

/** main 上录下的关投影指纹（五个文件改动前；`9b7ad503` 上用现在的 zh-scan.ts 录，be7f6ebb 到 9b7ad503 这几个文件没变。工具收紧过一次（审查 ④：实体、原生标签才规整、接线只认严格写法），带 `&amp;` 的 builder 因此重录） */
const MAIN_OFF: Record<string, string> = {
  "pricing-control-center.tsx": "6b4f7cbfe5c75ea20dfbea1cc937e75ce45338136c538073b083e806d50ffc78",
  "cost-import-panel.tsx": "2133ab89b9bc2d1aaa4f0d14abc1134e76cfbc0314abff61e3b980c708c3b48b",
  "customer-quote-builder.tsx": "8f4c823cdd89f3c8579ac63ff7da925ac39344b6b7b1b409b486d624c44c55f9",
  "tender-our-bid.tsx": "2e550505ef419c7cdbdc73030338f53ecb5c73981ef9234c573bbb9aba9241d4",
  "award-project-panel.tsx": "9b9c9a6585f3c9118bcff971b7dd067d83f84bf4bc2c7efbd5d92db783c53d20",
};
/** 新页面「更多」里的版本历史抽屉（共用组件，改版前的页签也挂）：同样只加了 zh 分支，main 9b7ad503 上录下 */
const MAIN_OFF_SHARED: Record<string, string> = {
  "src/components/project-detail/version-history-drawer.tsx": "e5a86ba2d624ae06a0c90916618c872867cef0276e3a6458338d5c2cb480638e",
};
/** main be7f6ebb 上录下的第一屏静态渲染 sha256 */
const MAIN_RENDER = {
  pcc: "485e2214fb2c7d9734d1d5cac728abf5bcb5089b7ddc07585226c38810e6bde2",
  importEditable: "bf25ca6c77ba5a51a0409105af882aa0da867eee8c619cfe635613f7e6791dcd",
  importReadOnly: "01db101434c9cc03aea3f3c01650efee1574566d42eca17d873171ceb1d95950",
  builder: "da8eb2e342d6cc704d6974e094abd5c1064ee960c56a9e55436fb35a6ad1723e",
};

console.log("━━━ 1. 开关关：源码关投影与 main 相同 ━━━");
for (const [f, main] of Object.entries(MAIN_OFF)) {
  ok(offFingerprint(f, read(f)) === main, `${f}：不传 zh 时与 main 逐个结构相同`);
}
for (const [f, main] of Object.entries(MAIN_OFF_SHARED)) {
  ok(offFingerprint(f, readFileSync(f, "utf8")) === main, `${f}：不传 zh 时与 main 逐个结构相同（改版前的页签照旧）`);
}
{
  const bp = readFileSync("src/components/bid-page-v2/bid-page-v2.tsx", "utf8");
  ok(/<VersionHistoryDrawer projectId=\{projectId\} open=\{versionsOpen\} onClose=\{\(\) => setVersionsOpen\(false\)\} zh \/>/.test(bp) && !/<VersionHistoryDrawer[^>]*zh/.test(readFileSync("src/components/project-detail/tabs/bid-tab.tsx", "utf8")), "新页面「更多」里的版本历史传 zh（生成文件写中文名）；改版前的页签不传");
  const vh = readFileSync("src/components/project-detail/version-history-drawer.tsx", "utf8");
  ok(/\{zh \? docNameZh\(d\) : d\.title\}/.test(vh), "版本历史：中文模式下生成文件写 ③ 同一个中文名（存储的「RFI 问题清单」「Quotation …」不上页面）");
}
{
  // 投影确实敏感：改原文一个字就对不上；只改中文那一边不影响
  const src = read("pricing-control-center.tsx");
  const mutOff = src.replace('"Pricing（定价口径必须显式）"', '"Pricing（定价口径须显式）"');
  const mutOn = src.replace("PCC_ZH.pricingTitle", "PCC_ZH.costBuilderTitle");
  ok(mutOff !== src && offFingerprint("x.tsx", mutOff) !== MAIN_OFF["pricing-control-center.tsx"], "（自检）原文改一个字：指纹变了");
  ok(mutOn !== src && offFingerprint("x.tsx", mutOn) === MAIN_OFF["pricing-control-center.tsx"], "（自检）只改中文那一边：指纹不变");
  const mutAttr = src.replace(' zh={zh} />\n\n          <div className="rounded-xl border border-border bg-card-bg p-4" data-testid="cost-builder">', ' zh />\n\n          <div className="rounded-xl border border-border bg-card-bg p-4" data-testid="cost-builder">');
  ok(mutAttr !== src && offFingerprint("x.tsx", mutAttr) !== MAIN_OFF["pricing-control-center.tsx"], "（自检）往子组件传的不是 zh={zh}（写成 zh 简写 = 恒为真）：关投影对不上");
  const mutTrue = src.replace("<AwardProjectPanel projectId={projectId} quoteId={quoteId} quoteStatus={q.status} zh={zh} />", "<AwardProjectPanel projectId={projectId} quoteId={quoteId} quoteStatus={q.status} zh={true} />");
  ok(mutTrue !== src && offFingerprint("x.tsx", mutTrue) !== MAIN_OFF["pricing-control-center.tsx"], "（自检）写成 zh={true}：关投影对不上");
  const mutNested = src.replace("{calc.breakdown.map((b) => <tr", "{calc.breakdown.map(({ zh = false, ...b }) => <tr");
  ok(mutNested !== src && offFingerprint("x.tsx", mutNested) !== MAIN_OFF["pricing-control-center.tsx"], "（自检）嵌套作用域里另起一个 zh = false：不算接线，关投影对不上");
  const ent = (body: string) => `export function A() { return <p>${body}</p>; }`;
  ok(offFingerprint("e.tsx", ent("A &amp; B")) !== offFingerprint("e.tsx", ent('{zh ? "甲" : "A &amp; B"}')) && offFingerprint("e.tsx", ent("A B")) === offFingerprint("e.tsx", ent('{zh ? "甲" : "A B"}')), "（自检）带实体的 JSX 文字与 {\"…\"} 渲染不同：对不上；不带实体的相同");
  const opt = (body: string) => `export function A() { return <select><option>${body}</option></select>; }`;
  ok(offFingerprint("o.tsx", opt("x{1}")) !== offFingerprint("o.tsx", opt("{zh ? <>甲</> : <>x{1}</>}")), "（自检）option 里的片段不摊平（option 的子节点另有语义）");
  const mutExtra = src.replace("{msg ? <p className=\"text-[11px] text-muted\">{msg}</p> : null}", "{msg ? <p className=\"text-[11px] text-muted\">{msg}</p> : null}{\"多出来的\"}");
  ok(mutExtra !== src && offFingerprint("x.tsx", mutExtra) !== MAIN_OFF["pricing-control-center.tsx"], "（自检）多写一句不在 zh 分支里的字：指纹变了");
}
{
  // 组件里 zh 只出现在四种地方：条件 `zh ? … : …` 的判断、参数 `zh = false`、属性类型 `zh?: boolean`、传给子组件 `zh={zh}`
  for (const f of Object.keys(MAIN_OFF)) {
    const sf = parseTsx(f, read(f));
    const bad: string[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isIdentifier(n) && n.text === "zh") {
        const p = n.parent;
        const okUse =
          (ts.isConditionalExpression(p) && p.condition === n) ||
          (ts.isBindingElement(p) && p.name === n && isZhPlumbing(p)) ||
          (ts.isPropertySignature(p) && p.name === n && isZhPlumbing(p)) ||
          (ts.isJsxAttribute(p) && p.name === n && isZhPlumbing(p)) ||
          (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent) && isZhPlumbing(p.parent));
        if (!okUse) bad.push(`${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    ok(bad.length === 0, `${f}：zh 只用作条件判断、顶层组件第一个参数里默认 false 的解构与可选属性、往下传 zh={zh}`, bad);
  }
}

console.log("\n━━━ 2. 开关关：第一屏静态渲染与 main 相同 ━━━");
{
  const r = {
    pcc: renderToStaticMarkup(<PricingControlCenter projectId="p1" quoteId="q1" />),
    importEditable: renderToStaticMarkup(<CostImportPanel projectId="p1" quoteId="q1" editable currency="CAD" onApplied={() => {}} />),
    importReadOnly: renderToStaticMarkup(<CostImportPanel projectId="p1" quoteId="q1" editable={false} currency="CAD" onApplied={() => {}} />),
    builder: renderToStaticMarkup(<CustomerQuoteBuilder projectId="p1" quoteId="q1" editable currency="CAD" onChanged={() => {}} />),
  };
  for (const k of Object.keys(MAIN_RENDER) as Array<keyof typeof MAIN_RENDER>) ok(sha(r[k]) === MAIN_RENDER[k], `${k}：不传 zh 的第一屏与 main 相同`);
  const zhImport = renderToStaticMarkup(<CostImportPanel projectId="p1" quoteId="q1" editable currency="CAD" onApplied={() => {}} zh />);
  const text = zhImport.replace(/<[^>]+>/g, " ");
  ok(zhImport.includes("导入成本 · 来源文件") && !zhImport.includes("Source Documents") && !zhImport.includes("Upload →") && zhImport.includes("人民币（CNY） · 明确选定"), "传 zh：导入成本的第一屏是中文，币种写「人民币（CNY）」", text.slice(0, 300));
  ok(text.split(/\s{2,}/).every((t) => englishLeftover(t) === null), "传 zh：导入成本第一屏的文字没有英文界面词", text.split(/\s{2,}/).filter((t) => englishLeftover(t) !== null));
}

console.log("\n━━━ 3. 开关开：界面文字里没有英文与附录 A 左列 ━━━");
{
  const scans: Array<[string, Parameters<typeof collectUiStrings>[2]]> = [
    ["pricing-control-center.tsx", { skip: ["CustomerPreviewTable"] }],
    ["cost-import-panel.tsx", {}],
    ["customer-quote-builder.tsx", { skipTestIds: ["customer-preview-totals"] }],
    ["tender-our-bid.tsx", { only: ["TenderBidPanel"] }],
    ["award-project-panel.tsx", {}],
  ];
  for (const [f, o] of scans) {
    const ui = collectUiStrings(f, read(f), o);
    const bad = ui.filter((u) => englishLeftover(u.text, { codeOk: u.codeOk }) !== null || APPENDIX_A_LEFT.some((w) => new RegExp(`\\b${w}\\b`).test(u.text)));
    ok(ui.length > 0 && bad.length === 0, `${f}：开投影的界面文字（${ui.length} 句）没有英文界面词`, bad.map((b) => `${f}:${b.line} [${b.where}] ${b.text}`));
  }
  // 守卫自己会抓：往开投影里写进英文
  const planted = read("award-project-panel.tsx").replace("{zh ? AWARD_ZH.title :", '{zh ? "Pricing Method" :');
  const caught = collectUiStrings("award-project-panel.tsx", planted).filter((u) => englishLeftover(u.text) !== null);
  ok(caught.length === 1 && caught[0].text === "Pricing Method" && caught[0].line > 0, "（自检）在中文那一边写进「Pricing Method」：被抓到并指出行号", caught);
}

console.log("\n━━━ 4. 给客户的报价单保留英文；旧行说明的中文兜底 ━━━");
{
  const pcc = read("pricing-control-center.tsx");
  const tStart = pcc.indexOf("function CustomerPreviewTable");
  const table = pcc.slice(tStart, pcc.indexOf("\n}\n", tStart) + 2);
  ok(!/\bzh\b/.test(table) && ["Item", "Description", "Qty", "Unit", "Unit Price", "Amount", "Subtotal", "Total", "（Optional）", "（Allowance）", ">HST<", ">GST<", ">PST<"].every((w) => table.includes(w)), "客户预览表：没有中文分支，表头、可选 / 暂列标记、小计、税名、合计照旧英文");
  ok(PCC_ZH.customerPreviewTitle === "给客户的报价单预览（只含公开字段；没有成本、销售提成、利润）" && (pcc.match(/\{zh \? PCC_ZH\.customerPreviewTitle : "Customer Quote Preview（仅公开字段；无成本\/佣金\/利润）"\}/g) ?? []).length === 2, "预览外面的标题写中文（两处：整页客户视图与内部的预览切换）");
  const cqb = read("customer-quote-builder.tsx");
  const totals = cqb.slice(cqb.indexOf('data-testid="customer-preview-totals"'), cqb.indexOf("</div>", cqb.indexOf('data-testid="customer-preview-totals"')));
  ok(!/\bzh\b/.test(totals) && ["Subtotal", "Taxable", "Total"].every((w) => totals.includes(w)), "给客户的报价单编辑区下面的合计一行：照旧英文（客户看的）");
  ok(/\{zh \? <span className="shrink-0 text-\[10px\] text-muted" data-testid="cost-line-category-zh">\{COST_CATEGORY_LABELS_ZH\[l\.category\] \?\? l\.category\}<\/span> : null\}/.test(pcc), "中文模式下成本明细每行多一个中文类别名");
  ok(/<input disabled=\{!editable\} value=\{l\.description\} onChange=\{\(e\) => updateLine\(l\.id, \{ description: e\.target\.value \}\)\}/.test(pcc) && !/description: zh/.test(pcc), "行说明照旧是输入框里的原文，不按中文模式改写（保存时不会写回中文）");
  // 写进库的取值在中文模式下照旧（审查 ②③、交叉验证）
  ok(/tierName: `Level \$\{ts\.length \+ 1\}`,/.test(pcc) && !/tierName: zh/.test(pcc), "中文模式新加分级的默认名照旧写 Level n（会进给客户的报价行）");
  ok(/<input value=\{zh \? \(isAutoQuoteTitle\(header\.name, q\.quoteType\) \? "" : header\.name\) : header\.name\}/.test(pcc) && !/quoteTitleZh\(header\.name/.test(pcc), "名称框：中文模式下系统拼的默认标题不显示（空着），不换成中文（编辑后不会把中文写回库）");
  const zhSave = pcc.slice(pcc.indexOf("if (!res.ok) setMsg(zh ?"), pcc.indexOf(": `${json.error ?? \"保存失败\"}"));
  const zhTrans = pcc.slice(pcc.indexOf(": zh ? `${json.error ?? PCC_ZH.failed}"), pcc.indexOf(": `${json.error ?? \"失败\"}"));
  const cqbSrc = read("customer-quote-builder.tsx");
  const zhBuilderSave = cqbSrc.slice(cqbSrc.indexOf("setMsg(zh ? `${json.error === \"输入校验失败\""), cqbSrc.indexOf(": `${json.code ?? \"\"} ${json.error ?? \"保存失败\"}"));
  ok([zhSave, zhTrans, zhBuilderSave].every((t) => t.length > 20 && t.includes("detailsZh(json.details)") && !t.includes("JSON.stringify")), "中文模式下保存 / 改状态 / 保存给客户的报价单的报错不拼 JSON（只过 detailsZh）", [zhSave.length, zhTrans.length, zhBuilderSave.length]);
}

console.log("\n━━━ 5. 专业模式页的判定 ━━━");
{
  const page = readFileSync("src/app/(main)/projects/[id]/quote-engine/[quoteId]/page.tsx", "utf8");
  const server = readFileSync("src/lib/bid-page-v2/zh-copy/server.ts", "utf8");
  const fn = server.slice(server.indexOf("export async function resolveProModeZh("));
  const fnSess = server.slice(server.indexOf("export async function resolveProModeZhForCookies"), server.indexOf("export async function resolveProModeZh("));
  ok(/const zh = await resolveProModeZh\(id\);/.test(page) && fn.indexOf("if (!isBidPageV2EnvOn()) return false;") > 0 && fn.indexOf("if (!isBidPageV2EnvOn()) return false;") < fn.indexOf("cookies()"), "page.tsx 调 resolveProModeZh；开关没设时先返回、不读 cookie 不读库");
  ok(/const access = await requireProjectReadAccess\(/.test(fnSess) && /if \(access instanceof NextResponse\) return false;/.test(fnSess) && /return proModeZhFor\(access\.project\);/.test(fnSess) && !/db\./.test(fnSess), "判定先过项目读权限（与项目接口同一条规则），读不了一律 false；不自己查库");
  const pccSrc = read("pricing-control-center.tsx");
  ok(["CostImportPanel", "CustomerQuoteBuilder", "TenderBidPanel", "AwardProjectPanel"].every((c) => new RegExp(`<${c} [^\\n]*zh=\\{zh\\} />`).test(pccSrc)), "报价测算把中文标记往下传给四个子块");
  // 13 个专业模式接口（[quoteId] 下 12 个 + tender-bid）：QuoteEngineError 的说明都过 quoteEngineErrorForProject
  const routeDir = "src/app/api/projects/[id]/quote-engine";
  const routes = [...(readdirSync(`${routeDir}/[quoteId]`, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts")).map((f) => `${routeDir}/[quoteId]/${f}`), `${routeDir}/tender-bid/route.ts`];
  const unwrapped = routes.filter((f) => { const t = readFileSync(f, "utf8"); return /error: e\.message/.test(t) || !/quoteEngineErrorForProject\((access\.)?project, e\.message\)/.test(t); });
  ok(routes.length === 13 && unwrapped.filter((f) => !f.endsWith("/advise/route.ts")).length === 0, "专业模式接口的报错出口都过中文改写（不原样给 e.message）", unwrapped);
  ok(/quoteEngineErrorForProject\(access\.project, e\.message\)/.test(readFileSync(`${routeDir}/[quoteId]/advise/route.ts`, "utf8")), "AI 建议接口的报错也过中文改写");
  // tender/quote-margin-advice「专业模式的毛利建议照旧」的例外（BIDPAGE-8b）：开关开着只换建议卡标题，原文那一边照旧
  ok(PCC_ZH.marginAdvice(18) === "AI 建议毛利率：18%（仅供参考，采用才生效）" && /\{zh \? <b>\{PCC_ZH\.marginAdvice\(advice\.margin\.marginPct\)\}<\/b> : <b>AI 建议毛利率：\{advice\.margin\.marginPct\}%（advisory，采用才生效）<\/b>\}/.test(pccSrc), "AI 毛利建议卡：中文模式标题写「仅供参考，采用才生效」，原文那一边照旧");
  const adviseSrc = readFileSync(`${routeDir}/[quoteId]/advise/route.ts`, "utf8");
  const marginAt = adviseSrc.indexOf("adviseMargin({");
  const marginCall = marginAt >= 0 ? adviseSrc.slice(marginAt, adviseSrc.indexOf("});", marginAt)) : "";
  const advisorImports = readFileSync("src/lib/quote-engine/advisors.ts", "utf8").split("\n").filter((l) => l.startsWith("import")).join("\n");
  ok(marginCall.length > 0 && !/zh|Zh|BidPageV2|proMode/.test(marginCall) && !/bid-page-v2|flags/.test(advisorImports), "专业模式的毛利建议：建议接口不把开关或中文标记传给 adviseMargin，建议器不引开关与 zh-copy（开关开着时提示词与输入也不变）", marginCall);
  const bid = read("tender-our-bid.tsx");
  const cStart = bid.indexOf("export function TenderOurBidCard");
  const card = bid.slice(cStart, bid.indexOf("\n}\n", cStart) + 2);
  ok(!/\bzh\b/.test(card) && card.includes("Our Bid · 我方报价"), "TenderOurBidCard（改版前页面与工作台用）不改");
}

console.log(`\n${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
