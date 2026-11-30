/**
 * BIDPAGE-8 中文文案基础（openspec change bid-page-zh-copy，spec tender/bid-page-chinese-ui「中文标签表」「新页面新建专业模式报价的模板说明」
 * 「专业模式页的报错写中文」「项目页「下一步」卡指向新页面上的按钮名」「开关关着时逐字不变」；tender/bid-page-sourcing「询价入口的不投提醒」）
 *
 * 运行：npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts
 * 纯函数与常量；「改动前」的指纹在 main be7f6ebb 上用同一算法录下（原标签表、三个模板函数不传参数的输出、两份合成算例的英文分析）。
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { CALCULATION_TYPES, CALCULATION_TYPE_LABELS, COST_CATEGORIES, DEFAULT_SCENARIOS, PRICING_METHODS, PRICING_METHOD_LABELS, QUOTE_STATUSES, QUOTE_TYPES } from "@/lib/quote-engine/contract";
import { computeQuote } from "@/lib/quote-engine/calc";
import { analyzeQuote } from "@/lib/quote-engine/analyze";
import { demoStandingOffer, demoSupplyInstall, templateStandingOfferLines, templateSupplyInstallLines, templateSupplyOnlyLines } from "@/lib/quote-engine/templates";
import { noGoRfqReminderZh } from "@/lib/tender-decision-gates/gates";
import { ProjectNotAwardedError } from "@/lib/project-finance/types";
import { CALC_BASE_LABELS_ZH, CALCULATION_TYPE_LABELS_ZH, COST_CATEGORY_LABELS_ZH, IMPORT_STATUS_LABELS_ZH, LEVEL_LABELS_ZH, PRICING_METHOD_LABELS_ZH, QUOTE_STATUS_LABELS_ZH, QUOTE_TYPE_LABELS_ZH, SUBCATEGORY_LABELS_ZH, currencyLabelZh, subcategoryZh } from "../zh-copy/labels";
import { TEMPLATE_DESCRIPTION_ZH, templateDescriptionZh } from "../zh-copy/templates";
import { approvedQuoteZh, budgetErrorZh, budgetNoteZh, calcMessageZh, detailsZh, draftRfqZh, importNoteZh, isAutoQuoteTitle, nextStepTextZh, nextStepViewZh, noGoZh, quoteEngineErrorZh, quoteTitleZh, scenarioLabelZh } from "../zh-copy/rewrite";
import { nextStepCopyForOrg, proModeZhFor, quoteEngineErrorForProject } from "../zh-copy/server";
import { englishLeftover } from "./zh-scan";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : ""); }
}
const h = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** main be7f6ebb 上录下的指纹（录法：同一个 h()，见本文件头） */
const MAIN = {
  templates: "e194f854d41bee7eb5f8fbac9c681651486d46e8a6371f6518a4eced75fe0d04",
  labels: "788ebc15f2a4228c7ca9be82572dea9bffdd8eb2b30db1ea18b18851cb4b0286",
  analyzeA: "8aee1e972482d810addd8a117ca89890be4f5840ca03e61631b78469240863ab",
  analyzeB: "bb25e4de5263089b6719ac95b499d45eb8b92fa5c167a9382afc7e119cd946d8",
};

console.log("━━━ 1. 中文标签表 ━━━");
{
  const tables: Array<[string, Readonly<Record<string, string>>, readonly string[]]> = [
    ["计算方式", CALCULATION_TYPE_LABELS_ZH, CALCULATION_TYPES],
    ["定价方式", PRICING_METHOD_LABELS_ZH, PRICING_METHODS],
    ["成本类别", COST_CATEGORY_LABELS_ZH, COST_CATEGORIES],
    ["报价状态", QUOTE_STATUS_LABELS_ZH, QUOTE_STATUSES],
    ["业务类型", QUOTE_TYPE_LABELS_ZH, QUOTE_TYPES],
  ];
  for (const [name, t, keys] of tables) {
    ok(keys.every((k) => typeof t[k] === "string" && t[k].length > 0) && Object.keys(t).length === keys.length, `${name}：每个取值都有中文标签，没有多余的键`, Object.keys(t));
    ok(Object.values(t).every((v) => englishLeftover(v) === null), `${name}：没有英文界面词`, Object.values(t));
  }
  ok(PRICING_METHOD_LABELS_ZH.MARGIN_ON_REVENUE === "目标毛利率（按售价）" && PRICING_METHOD_LABELS_ZH.MARKUP_ON_COST === "成本加成率（按成本）", "定价方式按附录 A");
  ok(["draft", "review", "approved", "superseded", "awarded", "cancelled"].map((s) => QUOTE_STATUS_LABELS_ZH[s]).join("/") === "草稿/待批准/已批准/已被新版替代/已中标/已作废", "报价状态按附录 A");
  ok(QUOTE_TYPE_LABELS_ZH.PROJECT_SUPPLY_INSTALL === "供货加安装" && QUOTE_TYPE_LABELS_ZH.SUPPLY_ONLY === "只供货" && QUOTE_TYPE_LABELS_ZH.STANDING_OFFER === "长期供货协议", "业务类型按附录 A");
  ok(COST_CATEGORY_LABELS_ZH.PROCUREMENT === "货品" && COST_CATEGORY_LABELS_ZH.CONTINGENCY === "预备金" && COST_CATEGORY_LABELS_ZH.FINANCING === "资金使用" && COST_CATEGORY_LABELS_ZH.COMMISSION === "销售提成", "成本类别按附录 A（货品、预备金、资金使用、销售提成）");
  for (const [name, t] of [["分节", SUBCATEGORY_LABELS_ZH], ["计算基数", CALC_BASE_LABELS_ZH], ["导入状态", IMPORT_STATUS_LABELS_ZH], ["高中低", LEVEL_LABELS_ZH]] as const) {
    ok(Object.values(t).every((v) => englishLeftover(v) === null), `${name}：没有英文界面词`);
  }
  ok(subcategoryZh("Logistics") === "物流" && subcategoryZh("自定义组") === "自定义组" && subcategoryZh(null) === null, "分节名：认得的换中文、人自己填的原样");
  ok(currencyLabelZh("CNY") === "人民币（CNY）" && currencyLabelZh("XYZ") === "XYZ", "币种写法「人民币（CNY）」（附录 A）");
  ok(h([CALCULATION_TYPE_LABELS, PRICING_METHOD_LABELS]) === MAIN.labels, "原标签表与 main 逐字相同（没被改）");
}

console.log("\n━━━ 2. 模板 ━━━");
{
  const def = [templateSupplyInstallLines(), templateSupplyOnlyLines(), templateStandingOfferLines()];
  ok(h(def) === MAIN.templates, "三个模板函数不传参数：输出与 main 逐项相同");
  ok(h([templateSupplyInstallLines({}), templateSupplyOnlyLines({ zh: false }), templateStandingOfferLines(undefined)]) === MAIN.templates, "传 {} / { zh: false } 也与 main 相同");
  const zh = [templateSupplyInstallLines({ zh: true }), templateSupplyOnlyLines({ zh: true }), templateStandingOfferLines({ zh: true })];
  ok(zh.every((lines, i) => lines.length === def[i].length && lines.every((l, j) => JSON.stringify({ ...l, description: "" }) === JSON.stringify({ ...def[i][j], description: "" }))), "中文版逐项只差说明（类别、计算方式、取值、顺序都相同）");
  ok(zh.flat().every((l) => englishLeftover(l.description) === null), "中文版的每行说明都没有英文界面词（DAP 是贸易术语、可以保留）", zh.flat().map((l) => l.description).filter((d) => englishLeftover(d) !== null));
  const allDescs = new Set(def.flat().map((l) => l.description));
  ok([...allDescs].every((d) => TEMPLATE_DESCRIPTION_ZH[d] !== undefined || englishLeftover(d) === null), "模板里每句英文原说明都在中文表里（本来就是中文的几行原样）", [...allDescs].filter((d) => TEMPLATE_DESCRIPTION_ZH[d] === undefined && englishLeftover(d) !== null));
  ok(Object.keys(TEMPLATE_DESCRIPTION_ZH).every((k) => allDescs.has(k)), "中文表里没有模板里不存在的键（表与模板对得上）", Object.keys(TEMPLATE_DESCRIPTION_ZH).filter((k) => !allDescs.has(k)));
  ok(templateDescriptionZh("Ocean freight") === "海运费" && templateDescriptionZh("Customs brokerage") === "报关费" && templateDescriptionZh("China domestic freight") === "国内运费" && templateDescriptionZh("Canada inland freight") === "加拿大境内运费" && templateDescriptionZh("Cash allowance（(直接成本+关税) × 1%）").startsWith("现金备用金") && templateDescriptionZh("人自己写的") === "人自己写的", "说明按附录 A（海运费、报关费、国内运费、加拿大境内运费、现金备用金）；认不出的原样");
  const svc = readFileSync("src/lib/quote-engine/service.ts", "utf8");
  ok(/const tpl = input\.templateZh \? \{ zh: true \} : undefined;/.test(svc) && /templateStandingOfferLines\(tpl\)/.test(svc) && /templateSupplyInstallLines\(tpl\)/.test(svc) && /templateSupplyOnlyLines\(tpl\)/.test(svc), "createEngineQuote：只有传 templateZh 才写中文；不传时模板函数拿到 undefined（与改动前相同）");
  const ql = readFileSync("src/lib/bid-page-v2/quote-line/service.ts", "utf8");
  ok((ql.match(/templateZh: true/g) ?? []).length === 1 && (svc.match(/templateZh/g) ?? []).length >= 2 && !/templateZh/.test(readFileSync("src/app/api/projects/[id]/quote-engine/route.ts", "utf8")), "只有新页面的新建（quote-line/service.ts）传 templateZh；改版前的新建接口不传");
}

console.log("\n━━━ 3. 改写 ━━━");
{
  const d = new Date("2026-11-19T17:00:00Z");
  const en = noGoRfqReminderZh(d, "America/Toronto");
  ok(en.includes("（No-Go，") && en.includes("问供应商要价"), "（对照）共用的提醒照旧写 No-Go（gates.ts 不改，Muse 用的也是它）", en);
  ok(noGoZh(en) === "投标决定是不投（2026年11月19日定的）：照常可以询价，请确认是否还要问供应商要价", "不投提醒：去掉「No-Go，」、日期保留", noGoZh(en));
  ok(noGoZh(noGoRfqReminderZh(null, "UTC")) === "投标决定是不投：照常可以询价，请确认是否还要问供应商要价", "没有日期：整个「（No-Go）」去掉");
  ok(noGoZh("这个标定的是 No-Go") === "这个标定的是 不投" && noGoZh("没有这个词") === "没有这个词", "别处单独的 No-Go 写成不投；没有就原样");
  ok(draftRfqZh("点「问供应商要价」：按已确认的要求起草") === "点「起草询价」：按已确认的要求起草" && draftRfqZh("已确认的 2 条已经可以用来问供应商要价") === "已确认的 2 条已经可以用来起草询价", "「问供应商要价」→「起草询价」（带书名号与不带的都换）");
  ok(nextStepTextZh(en) === "投标决定是不投（2026年11月19日定的）：照常可以询价，请确认是否还要起草询价", "「下一步」卡上一句：两条改写都过");
  const view = { rule: "no_rfq", headlineZh: "还没问过供应商", reasonsZh: [en, "点「问供应商要价」：按已确认的要求起草，发出前要你批准"], action: { labelZh: "去供应商询价", target: { kind: "tab" } }, urgencyZh: null, also: [{ textZh: "已确认的要求可以先拿去问供应商要价", target: { kind: "tab" } }], closesAt: null };
  const v = nextStepViewZh(view);
  ok(!JSON.stringify(v).includes("问供应商要价") && !JSON.stringify(v).includes("No-Go") && v.rule === "no_rfq" && v.action.target === view.action.target && v.closesAt === null && v.urgencyZh === null, "整张卡过一遍：文字换了，规则、位置等字段原样", v);
  const errs: Array<[string, string]> = [
    ["状态 approved 的报价内容已冻结，请创建修订版本", "这份报价已是「已批准」，内容不能再改；要改请先另起新版"],
    ["状态 awarded 的报价已冻结（含客户报价行/抬头/条款），请创建修订版本", "这份报价已是「已中标」，给客户的报价单（行、抬头、条款）不能再改；要改请先另起新版"],
    ["状态 cancelled 的报价已冻结，不能导入成本；请先创建修订版本", "这份报价已是「已作废」，不能再导入成本；要改请先另起新版"],
    ["已应用的导入不能取消（请在成本行中删除对应行）", "已写入成本的导入不能取消（请在成本明细里删掉对应的行）"],
    ["未配置 Web 检索（TAVILY_API_KEY），拒绝凭空猜税率", "没有配置网络检索，不凭空猜税率；请人工查关税"],
    ["检索无结果，无法给出有依据的税率建议（请人工查 CBSA 关税表）", "检索没有结果，给不出有依据的税率；请人工查加拿大边境服务局的关税表"],
    ["模型未输出 JSON", "AI 返回的内容读不懂，请再点一次"],
    ["模型 JSON 解析失败", "AI 返回的内容读不懂，请再点一次"],
    ["BUDGET_NOT_CREATED：TENDER_FINANCIAL_CONTROL_ENABLED 未开启，无法建立项目预算；报价保持 approved（如需不建预算直接 award，请显式使用 without_budget）", "财务控制没有打开，建不了项目预算；报价仍是「已批准」（不建预算请点「只标记中标」）"],
    ["预算创建失败，award 已回滚：timeout", "预算没建成，标记中标没有生效：timeout"],
    ["不允许 draft → awarded", "不能从「草稿」改成「已中标」"],
    ["Standing Offer 分级/单位经济存在错误", "长期供货协议的分级或单位经济有错，请先改正"],
    ["只有 approved 报价可以 award", "只有已批准的报价才能标记中标"],
    ["只有 approved/awarded 的报价可以成为我方报价（当前 review）", "只有已批准或已中标的报价才能选为我方报价（现在是「待批准」）"],
    ["award 已回滚：我方报价同步失败（timeout）", "标记中标没有生效：我方报价同步失败（timeout）"],
    ["状态 APPLIED 的导入不可编辑", "这次导入已是「已写入」，不能再改"],
    ["状态 CANCELLED 不能确认（需 REVIEW_REQUIRED）", "这次导入已是「已取消」，只有待审核的导入才能确认"],
    ["状态 UPLOADED 不能应用（需先确认）", "这次导入已是「已上传」，要先确认才能写入成本"],
    ["同一文件已导入（APPLIED）；如需再次导入请显式选择「重新导入为新版本」", "这个文件已经导入过（已写入）；要再导一次请点「重新导入为新版本」"],
    ["PDF 渲染失败（客户文档不回落 HTML）：boom", "PDF 没能生成（给客户的文件不改用网页版）：boom"],
  ];
  for (const [from, to] of errs) ok(quoteEngineErrorZh(from) === to, `报错：${from.slice(0, 24)}… → 中文`, quoteEngineErrorZh(from));
  ok(errs.every(([, to]) => englishLeftover(to.replace(/（timeout）|：timeout|：boom/g, "")) === null), "这些中文写法没有英文界面词（括号里照抄的原因除外）");
  ok(quoteEngineErrorZh("报价不存在") === "报价不存在" && quoteEngineErrorZh("action 必须是 draft") === "action 必须是 draft" && quoteEngineErrorZh("不允许 draft → awarded（多了字）") === "不允许 draft → awarded（多了字）", "认不出的、只给程序看的参数错误：原样（整句精确匹配）");
  ok(calcMessageZh("Margin ≥ 100%") === "目标毛利率不能达到或超过 100%" && calcMessageZh("当前报价没有显式 contingency") === "当前报价没有单列预备金" && calcMessageZh("Standing Offer 单位经济输入缺失") === "长期供货协议的单位经济没填全", "试算的三句英文提示写中文");
  ok(calcMessageZh("缺 rate") === "缺百分比" && calcMessageZh("「Bond」未定价（缺 rate），当前按 0 计") === "「Bond」未定价（缺百分比），当前按 0 计" && calcMessageZh("毛利为负") === "毛利为负", "「缺 rate」写成「缺百分比」（句子里的也换）；其余原样（行说明是用户数据，不动）");
  ok(importNoteZh("RECONCILIATION_MISMATCH：Sheet「Q1」抽取合计 10 与工作簿参考总计 12（第 9 行）相差 2（容差 0.50）——请逐行核对金额") === "对账不符：工作表「Q1」抽取合计 10 与工作簿参考总计 12（第 9 行）相差 2（容差 0.50）——请逐行核对金额" && importNoteZh("3 页无可抽取文本（扫描件需 OCR，本版本不支持）") === "3 页无可抽取文本（扫描件要先做文字识别，这一版不支持）", "导入说明：对账不符、工作表、扫描件三处写中文");
  ok(budgetNoteZh("Quote Q-2026-0001-AB12 v2 award") === "报价 Q-2026-0001-AB12 v2 中标" && budgetNoteZh("手动新建") === "手动新建", "预算版本备注：标记中标时写的那句换中文；人写的原样");
  ok(approvedQuoteZh("已跟随修订版本 Approved Quote V3") === "已跟随修订版本 已批准的报价 V3" && approvedQuoteZh("所选报价已取消，请重新选择") === "所选报价已作废，请重新选择", "我方报价的说明：Approved Quote → 已批准的报价；「已取消」→「已作废」（与状态名一致）");
  ok(["rate 非法", "rate 不得为负", "SUBCAT 基数需要标签", "PERCENT_OF_COST 不能以 REVENUE 为基数（请用 PERCENT_OF_REVENUE）", "TIER_BASED 由 Standing Offer 分级承载，不作为成本行", "Phase 1 不开放自定义公式（禁 eval）"].every((m) => calcMessageZh(m) !== m && englishLeftover(calcMessageZh(m)) === null), "试算的其余几句英文提示也写中文（比例、标记组、成本百分比的基数、分级、自定义公式）");
  ok(importNoteZh("Sheet「A」未识别表头，且数值列结构不一致（候选列：C、D）——金额无法判定，相关行标 AMBIGUOUS_AMOUNT_COLUMN，需人工填写金额") === "工作表「A」未识别表头，且数值列结构不一致（候选列：C、D）——金额无法判定，相关行标成「金额列不明」，要人工填写金额", "导入说明「相关行标 …」那种写法也换");
  ok(detailsZh([{ code: "RATE_NEGATIVE", message: "rate 不得为负", lineId: "x" }, { code: "SO_X", message: "供应商单件成本无效" }]) === "：比例不能是负数；供应商单件成本无效" && detailsZh([{ code: "too_small", path: ["description"], message: "Too small" }]) === "" && detailsZh(null) === "" && detailsZh("x") === "", "报错明细：试算 / 长期供货协议的说明过中文写法连起来；输入校验的原始明细不写（不再拼 JSON）");
  ok(budgetErrorZh("AWARD_BASELINE 版本不可再改为 ACTIVE；如需新预算请创建新版本") === "中标基线不能再改成当前预算；要新预算请新建一个版本" && budgetErrorZh("项目尚无预算，无法冻结 baseline") === "项目还没有预算，不能冻结中标基线" && budgetErrorZh(new ProjectNotAwardedError().message) === "项目还没标记中标或确认合同，不能冻结中标基线" && budgetErrorZh("别的") === "别的", "项目预算接口的英文报错写中文（含冻结中标基线时项目还没中标那句）");
  ok(quoteTitleZh("PROJECT_SUPPLY_INSTALL v1") === "供货加安装 v1" && quoteTitleZh("STANDING_OFFER v3") === "长期供货协议 v3" && quoteTitleZh("我们的报价") === "我们的报价" && quoteTitleZh("FOO v1") === "FOO v1" && isAutoQuoteTitle("SUPPLY_ONLY v2", "SUPPLY_ONLY") && !isAutoQuoteTitle("SUPPLY_ONLY v2", "STANDING_OFFER") && !isAutoQuoteTitle("合成报价", "SUPPLY_ONLY"), "系统拼的默认标题只在显示时换中文；人起的名字原样");
  ok(draftRfqZh("到供应商询价：能直接发就点「问供应商要价」；不能发时那里会写明原因") === "到供应商询价：能发就点「起草询价」（批准后才发出）；不能发时那里会写明原因", "「能直接发就点…」那句写成「能发就点「起草询价」（批准后才发出）」");
  const museFiles = ["src/lib/tender-decision-gates/gates.ts", ...readdirSync("src/lib/muse-bridge", { recursive: true }).map(String).filter((f) => f.endsWith(".ts")).map((f) => `src/lib/muse-bridge/${f}`)];
  ok(museFiles.length > 5 && museFiles.every((f) => !/zh-copy/.test(readFileSync(f, "utf8"))), "Muse 与投标决定共用模块不引 zh-copy：开关开着时 Muse 的说法也不变");
  ok(DEFAULT_SCENARIOS.map((x) => scenarioLabelZh(x.labelZh)).join("/") === "进攻/推荐/目标" && scenarioLabelZh("我们自己定的情景") === "我们自己定的情景", "情景对比：默认三个情景名换中文（与 contract.ts 的默认表对得上）；自定义的原样");
}

console.log("\n━━━ 4. 服务端判定（开关关时原样） ━━━");
{
  const KEYS = ["TENDER_BID_PAGE_V2_ENABLED", "TENDER_BID_PAGE_V2_ORG_ALLOWLIST"];
  const saved = KEYS.map((k) => process.env[k]);
  for (const k of KEYS) delete process.env[k];
  const tender = { orgId: "org1", workDomain: "tender" };
  const msg = "只有 approved 报价可以 award";
  const card = { rule: "no_rfq", headlineZh: "x", reasonsZh: ["点「问供应商要价」"], action: null, urgencyZh: null, also: [] };
  ok(proModeZhFor(tender) === false && quoteEngineErrorForProject(tender, msg) === msg && nextStepCopyForOrg("org1", card) === card, "开关没设：不是中文模式；报错原样；「下一步」卡返回同一个对象");
  process.env.TENDER_BID_PAGE_V2_ENABLED = "1";
  process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST = "org2";
  ok(proModeZhFor(tender) === false && quoteEngineErrorForProject(tender, msg) === msg && nextStepCopyForOrg("org1", card) === card, "开关开、组织不在名单里：同上");
  process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST = "org1";
  ok(proModeZhFor(tender) === true && quoteEngineErrorForProject(tender, msg) === "只有已批准的报价才能标记中标" && nextStepCopyForOrg("org1", card).reasonsZh[0] === "点「起草询价」", "开关开、组织在名单里：中文");
  ok(proModeZhFor({ orgId: "org1", workDomain: "sales" }) === false && proModeZhFor({ orgId: null, workDomain: "tender" }) === false && proModeZhFor(null) === false && quoteEngineErrorForProject({ orgId: "org1", workDomain: "sales" }, msg) === msg, "不是招投标项目 / 没有组织 / 没有项目：不是中文模式（报错原样）");
  KEYS.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i])));
}

console.log("\n━━━ 5. 确定性分析 ━━━");
{
  const d = demoSupplyInstall();
  const calc = computeQuote({ quoteCurrency: "CAD", lines: d.lines.map((l, i) => ({ ...l, id: `l${i}` })) as never, pricing: d.pricing, engine: d.engine });
  const s = demoStandingOffer();
  const calcB = computeQuote({ quoteCurrency: "CAD", lines: s.lines.map((l, i) => ({ ...l, id: `s${i}` })) as never, pricing: s.pricing, engine: s.engine });
  if (!calc.ok || !calcB.ok) throw new Error("合成算例算不出来");
  ok(h(analyzeQuote({ quoteType: "PROJECT_SUPPLY_INSTALL", calc })) === MAIN.analyzeA && h(analyzeQuote({ quoteType: "STANDING_OFFER", calc: calcB, standingOffer: null })) === MAIN.analyzeB, "不传 zh：两份合成算例的分析与 main 逐字相同");
  const en = analyzeQuote({ quoteType: "PROJECT_SUPPLY_INSTALL", calc, thresholds: { high: 50, medium: 60 } });
  const zh = analyzeQuote({ quoteType: "PROJECT_SUPPLY_INSTALL", calc, thresholds: { high: 50, medium: 60 }, zh: true });
  const texts = [...zh.summary, ...zh.missingCostItems, ...zh.recommendations, ...zh.warnings, zh.marginRisk.note, zh.financingRisk.note, zh.labourRisk?.note ?? ""];
  ok(texts.every((t) => englishLeftover(t) === null), "zh：每一句都没有英文界面词", texts.filter((t) => englishLeftover(t) !== null));
  ok(zh.summary.length === en.summary.length && zh.recommendations.length === en.recommendations.length && zh.missingCostItems.length === en.missingCostItems.length && zh.marginRisk.level === en.marginRisk.level && JSON.stringify(zh.costConcentration) === JSON.stringify(en.costConcentration) && zh.version === en.version, "zh 与英文只差写法：条数、等级、集中度、版本相同");
  ok(en.recommendations.some((r) => r.startsWith("Gross margin below 50%")) && zh.recommendations.some((r) => r === "毛利率低于 50%——提交前先看一下情景对比。"), "毛利偏低的建议（门槛 50%）两种写法都出");
}

console.log(`\n${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
