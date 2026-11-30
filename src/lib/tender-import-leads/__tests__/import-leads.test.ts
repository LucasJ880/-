/**
 * CHAIN-3 进口线索 — 开关 / 解析与逐条校验 / 比对三档 / 汇总 / 视图文案 / 接线（纯函数 + 源码断言）
 * 运行：npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { isImportLeadsEnabledForOrgWithEnv } from "../flags";
import { BATCH_TEXT, IMPORT_COLUMNS_HINT_ZH, IMPORT_HEADER_NAMES_ZH, groupProblems, importDedupeKey, isHttpUrl, parseDelimited, parseImportText, parseShipmentDate } from "../parse";
import { MANUAL_SOURCE_NOTE_ZH, importLeadSourceNotesZh, manualPasteProvider } from "../provider";
import { candidatePairKeys, createCandidatePairFinder, createImporterMatcher, matchImporter, preparedPairKey, prepareName, relatePrepared, uniqueWinnerNames } from "../match-pure";
import { IMPORT_LEAD_ALIAS_AUDIT_ACTION, IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION, aliasTargetsFromRows, effectiveDecisions } from "../alias-decisions";
import { IMPORT_LEADS_TEXT, IMPORT_LEAD_REVOKE_REASON_MAX, normalizeRevokeReason, rejectedPairsSummaryZh, decidedCountsZh, countRecordsTouchingRejected, createLatestOnly, ORG_ALIAS_KEYWORD_MAX, ORG_ALIAS_PAGE_PATH, ORG_ALIAS_PAGE_SIZE, ORG_ALIAS_TEXT, decidedOnOf, orgAliasKeywordOf, orgAliasPageHref, orgAliasPageOf, orgDecisionLineZh, orgDecisionTotalsZh, orgPairPhraseZh, pageOrgDecisions, type OrgDecidedPairView, aggregateByExporter, importResultZh, keywordsOf, sharedKeywords, slotSummaryZh, winnersStateMessage, type ImportLeadsView } from "../aggregate-pure";
import { aliasPairKey, compareCompanyNames, decideAlias } from "@/lib/tender-competition/company-identity";
import { createImportLead } from "@/lib/tender-competition/import-leads";
import { platformDisplay, sourceOriginDisplay } from "@/lib/supplier-intel/workspace-labels";
import { prioritizeSignal } from "@/lib/supplier-intel/discovery-priority-service";
import { SIGNAL_PLATFORMS } from "@/lib/supplier-intel/constants";
import { SUPPLIER_SOURCE_LABELS } from "@/lib/inquiry/types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 900)); }
}
const NOW = new Date("2026-11-20T12:00:00Z");

console.log("import leads");

// ── 开关 ──
{
  const on = (v: string | undefined, list: string | undefined, org = "org_1") =>
    isImportLeadsEnabledForOrgWithEnv(org, { TENDER_IMPORT_LEADS_ENABLED: v, TENDER_IMPORT_LEADS_ORG_ALLOWLIST: list } as NodeJS.ProcessEnv);
  ok(!on(undefined, undefined) && !on("0", undefined), "开关未设 / 0 → 关");
  ok(on("1", undefined) && on(" TRUE ", "") && on("on", "org_1, org_2") && on("yes", undefined), "开关为 1 / true / on / yes 且白名单为空或含本组织 → 开");
  ok(!on("1", "org_2") && !on("1", undefined, ""), "白名单只含别的组织 / 没有组织 → 关");
}

// ── 格式 ──
const parse = (text: string, o: { sourceLabel?: string | null; dateOrder?: "YMD" | "MDY" | "DMY" | null } = {}) => parseImportText(text, { now: NOW, ...o });
{
  const csv = 'Importer,Exporter,Date,Goods,Quantity,URL\n"Northfield Pest Supply, Inc.","Ningbo Bedding Co., Ltd.",2026-03-05,"Mattress encasement, zippered",1200 PCS,https://example.test/bol/1\n';
  const tsv = "Importer\tExporter\tDate\tGoods\tQuantity\tURL\nNorthfield Pest Supply, Inc.\tNingbo Bedding Co., Ltd.\t2026-03-05\tMattress encasement, zippered\t1200 PCS\thttps://example.test/bol/1\n";
  const a = parse(csv);
  const b = parse(tsv);
  ok(a.ok && b.ok && a.records.length === 1 && b.records.length === 1 && JSON.stringify(a.records[0]) === JSON.stringify(b.records[0]), "逗号分隔（带引号、内有逗号）与制表符分隔解析一致", { a, b });
  const r = a.ok ? a.records[0] : null;
  ok(!!r && r.importer === "Northfield Pest Supply, Inc." && r.exporter === "Ningbo Bedding Co., Ltd." && r.shipmentDate === "2026-03-05" && r.goods === "Mattress encasement, zippered" && r.quantityRaw === "1200 PCS" && r.sourceUrlLink === "https://example.test/bol/1" && r.recordNo === 1, "各列取值正确", r);
  const zh = parse("进口商,出口商,日期,品名,数量,来源网址\n甲公司,乙工厂,2026-1-5,睡袋,10,https://x.test\n");
  ok(zh.ok && zh.records[0].shipmentDate === "2026-01-05", "中文表头；月日一位补零", zh);
  const dup = parse("Shipper,Exporter,Importer\nA,B,C\n");
  ok(!dup.ok && dup.code === "DUPLICATE_COLUMN" && dup.messageZh === "表头里有两列都是「出口商」：Shipper、Exporter。请删掉一列再贴。", "同一种列认出两列：整批不导入", dup);
  const prefix = parse("Importer,Shipper Address,URL\nA,B,https://x.test\n");
  ok(!prefix.ok && prefix.code === "MISSING_COLUMNS" && prefix.messageZh === `缺少必需的列：出口商。${IMPORT_HEADER_NAMES_ZH}你贴的表头是：Importer、Shipper Address、URL。`, "表头整格匹配：Shipper Address 不算出口商列；说明表头能写成什么、你贴的是什么", prefix);
  const named = parse("Consignee Name,Shipper Name,Arrival Date,Product Description,Qty,Link\nA Co,B Co,2026-01-02,Tents,5,https://x.test\n");
  ok(named.ok && named.records[0].importer === "A Co" && named.records[0].exporter === "B Co" && named.records[0].goods === "Tents", "常见导出表头：Consignee Name / Shipper Name / Product Description", named);
  const tsvQuoted = parse('Importer\tExporter\tGoods\tURL\nA Co\tB Co\t"Widget\nBlue"\thttps://x.test/1\nC Co\tD Co\tTents\thttps://x.test/2\n');
  ok(tsvQuoted.ok && tsvQuoted.totalRecords === 2 && tsvQuoted.records[0].goods === "Widget\nBlue" && tsvQuoted.records[1].recordNo === 2 && tsvQuoted.problems.length === 0, "从表格粘贴：单元格里有换行（带引号）也按一条记录", tsvQuoted);
  const blanks = parse("Importer,Exporter,URL\n  ,  ,\nA Co,B Co,https://x.test\n");
  ok(blanks.ok && blanks.totalRecords === 1 && blanks.records[0].recordNo === 1, "整行都是空白的不算记录（逗号分隔也一样）", blanks);
  ok(parseDelimited('a,"b ""q"" c",d\r\ne,f,g', ",").map((r) => r.join("|")).join("/") === 'a|b "q" c|d/e|f|g', "RFC 4180：转义引号、CRLF");
  const unclosed = parse('Importer,Exporter,Goods,URL\nA Co,B Co,"6 inch pipe,https://x.test/1\nC Co,D Co,Tents,https://x.test/2\nE Co,F Co,Bags,https://x.test/3\n');
  ok(!unclosed.ok && unclosed.code === "UNCLOSED_QUOTE" && unclosed.messageZh.startsWith("第 1 条记录里有引号没有配对"), "以引号开头的格子没有配对：整批不导入并写明第几条（不把后面的记录吞进去）", unclosed);
  const crOnly = parse("Importer,Exporter,Goods,URL\rA Co,B Co,Tent\tpoles,https://x.test/1\rC Co,D Co,Bags,https://x.test/2\r");
  ok(crOnly.ok && crOnly.records.length === 2, "只用 CR 换行（Mac 版 Excel）：判分隔符与拆行一致", crOnly);
  const wrongOrder = parse("Importer,Exporter,Date,URL\nA Co,B Co,03/04/2025,https://x.test/1\nA Co,C Co,03/25/2025,https://x.test/2\n", { dateOrder: "DMY" });
  ok(!wrongOrder.ok && wrongOrder.code === "DATE_ORDER_MISMATCH" && wrongOrder.messageZh === "有 1 条日期按「日/月/年」读不通（如「03/25/2025」），可能选错了日期写法；这一批一条都没有导入，请改选后重新导入。", "选了日期写法但有日期按它读不通、按另一种读得通：整批不导入（免得日 ≤ 12 的按错的月日进库）", wrongOrder);
  ok(parseShipmentDate("2026-01-05T00:00:00Z", "YMD") === "2026-01-05" && parseShipmentDate("2026-01-05T00:00:00.000Z", "YMD") === "2026-01-05" && parseShipmentDate("2026-01-05 08:00:00+08:00", "YMD") === "2026-01-05", "带时区的 ISO 时间：取日期部分");
}

// ── 整批不导入 ──
{
  const m = (t: string) => { const r = parse(t); return r.ok ? "" : r.messageZh; };
  ok(m("") === "没有可导入的内容。" && m("Importer,Exporter\n") === "没有可导入的内容。", "空内容 / 只有表头");
  ok(m("Importer,Goods\nA,B\n").startsWith("缺少必需的列：出口商。表头可写（不分大小写）：") && m("Goods\nB\n").startsWith("缺少必需的列：进口商、出口商。") && m("Goods\nB\n").endsWith("你贴的表头是：Goods。"), "缺列");
  ok(m("Importer,Exporter,URL\n" + Array.from({ length: 501 }, (_, i) => `A${i},B,https://x.test/${i}`).join("\n")) === "一次最多导入 500 条记录，这次有 501 条。", "超过 500 条");
  ok(m("Importer,Exporter\n" + "x".repeat(210 * 1024)) === "内容太长（超过 200 KB），请分批导入。" && BATCH_TEXT.tooLarge === "内容太长（超过 200 KB），请分批导入。", "超过 200 KB");
}

// ── 逐条校验 ──
{
  const text = [
    "Importer,Exporter,Date,URL",
    "Alpha Co,,2026-01-02,https://x.test/1",
    "Alpha Co,Exp B,03/04/2025,https://x.test/2",
    "Alpha Co,Exp C,2027-01-01,https://x.test/3",
    "Alpha Co,Exp D,2026-01-02,",
    "",
    "Alpha Co,Exp E,2026/01/02,https://x.test/5",
  ].join("\n");
  const r = parse(text);
  const groups = r.ok ? groupProblems(r.problems) : [];
  ok(r.ok && r.records.length === 1 && r.records[0].exporter === "Exp E" && r.records[0].recordNo === 5 && r.records[0].shipmentDate === "2026-01-02", "只导入完整的那条；空行不算记录（完整那条是第 5 条）", r);
  ok(groups.map((g) => g.messageZh).join(" | ") === "缺少出口商：第 1 条记录 | 日期「03/04/2025」认不出（请写成年在前，或为这一批选日期写法）：第 2 条记录 | 日期在未来（可能选错了日期写法）：第 3 条记录 | 缺少来源网址，也没有填来源说明：第 4 条记录", "问题按原因归并，写明第几条记录", groups);
  const near = parse("Importer,Exporter,Date,URL\nA,B,2026-11-21,https://x.test/1\nA,C,2026-11-22,https://x.test/2\n");
  ok(near.ok && near.records.length === 1 && near.records[0].exporter === "B" && near.problems[0]?.code === "DATE_FUTURE", "「在未来」按 UTC 今天再加一天：明天的不算（时差），后天的算", near);
  ok(parseShipmentDate("11/5/2026 0:00", "MDY") === "2026-11-05" && parseShipmentDate("2026-11-05 13:45:00", "YMD") === "2026-11-05" && parseShipmentDate("11/5/26", "MDY") === null, "表格导出带的时间去掉；两位年份不认");
  const mdy = parse(text, { dateOrder: "MDY" });
  const dmy = parse(text, { dateOrder: "DMY" });
  ok(mdy.ok && dmy.ok && parseShipmentDate("03/04/2025", "MDY") === "2025-03-04" && parseShipmentDate("03/04/2025", "DMY") === "2025-04-03" && parseShipmentDate("03/04/2025", "YMD") === null && parseShipmentDate("2025-02-30", "YMD") === null, "选了「月/日/年」「日/月/年」才按所选读；不存在的日期认不出");
  ok(mdy.ok && mdy.records.some((x) => x.exporter === "Exp B" && x.shipmentDate === "2025-03-04"), "按「月/日/年」导入：03/04/2025 读作 2025-03-04", mdy);
  const labelled = parse("Importer,Exporter\nAlpha Co,Exp F\n", { sourceLabel: "ImportYeti 查询" });
  ok(labelled.ok && labelled.records[0].evidenceRef === "ImportYeti 查询 · 第 1 条记录" && labelled.records[0].sourceUrlRaw === null, "没有来源网址但填了来源说明：用来源说明作出处", labelled);
  const many = groupProblems([{ recordNo: 2, code: "DATE_INVALID", value: "1/2/2025" }, { recordNo: 3, code: "DATE_INVALID", value: "x" }]);
  ok(many[0].messageZh === "日期「1/2/2025」等认不出（请写成年在前，或为这一批选日期写法）：第 2、3 条记录", "同一原因多条：写第一个例子加「等」", many);
  const long = parse(`Importer,Exporter,Goods,URL\n${"A".repeat(301)},B,x,https://x.test\nA,B,${"g".repeat(1001)},https://x.test\n`);
  ok(long.ok && groupProblems(long.problems).map((g) => g.code).join() === "NAME_TOO_LONG,GOODS_TOO_LONG", "名称超过 300 字、品名超过 1000 字", long);
  ok(isHttpUrl("https://a.test/x") && !isHttpUrl("javascript:alert(1)") && !isHttpUrl("ftp://a.test") && !isHttpUrl(`https://a.test/${"x".repeat(2050)}`), "只有 http(s) 网址才当链接");
  const js = parse("Importer,Exporter,URL\nA,B,javascript:alert(1)\n");
  ok(js.ok && js.records[0].sourceUrlLink === null && js.records[0].sourceUrlRaw === "javascript:alert(1)", "不是 http(s) 的来源网址只留原文、不给链接", js);
  const longUrl = `https://a.test/${"x".repeat(3000)}`;
  const lu = parse(`Importer,Exporter,URL\nA,B,${longUrl}\n`);
  ok(lu.ok && lu.records[0].sourceUrlLink === null && lu.records[0].sourceUrlRaw?.length === 2048, "超过 2048 字的来源网址：只存前 2048 字，不当链接", lu.ok ? lu.records[0].sourceUrlRaw?.length : lu);
}

// ── 重复 ──
{
  const r = parse("Importer,Exporter,Date,Goods,URL\nAlpha Co.,Exp B,2026-01-02,Tents,https://x.test/1\nALPHA CO,exp b,2026-01-02,tents,https://x.test/1\nAlpha Co,Exp B,2026-01-02,Tents,https://x.test/2\n");
  ok(r.ok && r.records.length === 2 && r.duplicatesInBatch === 1, "同批规整后六项都相同的只导入一条；来源网址不同算两票", r);
  ok(importDedupeKey({ importer: "A", exporter: "B", shipmentDate: null, goods: null, quantityRaw: "10", sourceUrlRaw: null }) !== importDedupeKey({ importer: "A", exporter: "B", shipmentDate: null, goods: null, quantityRaw: "20", sourceUrlRaw: null }), "数量不同不算重复");
}

// ── 比对三档 ──
{
  const winners = uniqueWinnerNames(["Northfield Pest Supply Inc.", "NORTHFIELD PEST SUPPLY INC", "Boreal Outfitters Ltd."]);
  ok(winners.join("|") === "Northfield Pest Supply Inc.|Boreal Outfitters Ltd.", "中标者按规整后去重", winners);
  const a = matchImporter("NORTHFIELD PEST SUPPLY, INC.", winners, []);
  const b = matchImporter("Northfield Pest Supply", winners, []);
  const c = matchImporter("Northfield Pet Supply", winners, []);
  ok(a.status === "MATCHED" && a.winners.join() === "Northfield Pest Supply Inc.", "规整后同名：挂上", a);
  ok(b.status === "SUGGESTED" && b.suggestions[0].basisZh === "只差公司后缀" && b.suggestions[0].winnerName === "Northfield Pest Supply Inc.", "只差公司后缀：疑似同一家", b);
  ok(c.status === "UNRELATED", "名称相近但不是同一家：无关", c);
  const pk = aliasPairKey("Northfield Pest Supply", "Northfield Pest Supply Inc.");
  const confirmed = decideAlias({ pairKey: pk, nameA: "Northfield Pest Supply", nameB: "Northfield Pest Supply Inc." }, { decision: "CONFIRMED", decidedBy: "u1", decidedAt: NOW.toISOString() });
  const rejected = decideAlias({ pairKey: pk, nameA: "Northfield Pest Supply", nameB: "Northfield Pest Supply Inc." }, { decision: "REJECTED", decidedBy: "u1", decidedAt: NOW.toISOString() });
  ok(confirmed.ok && matchImporter("Northfield Pest Supply", winners, [confirmed.decision]).status === "MATCHED", "人工确认后：挂上");
  ok(rejected.ok && matchImporter("Northfield Pest Supply", winners, [rejected.decision]).status === "UNRELATED", "否决后：按无关处理，不再建议");
  const both = matchImporter("Boreal Outfitters", ["Boreal Outfitters Ltd.", "Boreal Outfitters Inc."], []);
  ok(both.status === "SUGGESTED" && both.suggestions.length === 2, "与两个中标者都疑似：各列一对", both);
  const mixed = matchImporter("Boreal Outfitters Ltd.", ["Boreal Outfitters Ltd.", "Boreal Outfitters"], []);
  ok(mixed.status === "MATCHED" && mixed.winners.join() === "Boreal Outfitters Ltd.", "既同名又疑似：以同名为准", mixed);
  ok(candidatePairKeys(["Northfield Pest Supply", "Other"], winners).join() === pk, "候选对只含疑似同一家的那几对");
  // 比对器与 TI-3a 的 compareCompanyNames / aliasPairKey 逐对一致
  const names = ["Northfield Pest Supply Inc.", "NORTHFIELD PEST SUPPLY, INC", "Northfield Pest Supply", "Northfield Pet Supply", "P&G Trading Ltd", "P and G Trading", "A.B.C.", "ＡＢＣ Trading", "ABC Trading Co", "Boreal Outfitters", "Boreal Outfitters Ltd.", "Boreal", "The Boreal Outfitters Co. Ltd.", "", "宁波 床品 有限公司", "宁波 床品"];
  let same = true;
  for (const a of names) for (const b of names) {
    const want = compareCompanyNames(a, b);
    const got = relatePrepared(prepareName(a), prepareName(b));
    if (want.relation !== got.relation || ("basis" in want ? want.basis : "") !== ("basis" in got ? got.basis : "") || (want.relation !== "UNRELATED" && aliasPairKey(a, b) !== preparedPairKey(prepareName(a), prepareName(b)))) { same = false; console.error("diff", a, b, want, got); }
  }
  ok(same, "比对器与 TI-3a 的名称比对规则逐对一致（同名、只差后缀、整词包含、无关；配对键）");
  const bigWinners = Array.from({ length: 200 }, (_, i) => `Winner Company Number ${i} ${"x".repeat(200)} Inc.`);
  const bigImporters = Array.from({ length: 2000 }, (_, i) => `Winner Company Number ${i % 200} ${"x".repeat(200)} Branch ${i}`);
  const t0 = Date.now();
  candidatePairKeys(bigImporters, bigWinners);
  const matcher = createImporterMatcher(bigWinners, []);
  for (const imp of bigImporters) matcher(imp);
  const ms = Date.now() - t0;
  ok(ms < 5000, `2000 条长名称 × 200 个中标者：比对在 5 秒内（实测 ${ms} ms）`, ms);
  ok(winnersStateMessage("not_connected") === "授标记录还没有接通，没法比对历史中标者（请联系管理员开启）。" && winnersStateMessage("no_buyer") === "项目没有采购方名称，没法找历史中标者。" && winnersStateMessage("none") === "本项目采购方还没有他人中标的记录（不含我方结果），没法比对。", "没有可比对的中标者：三种原因");
}

// ── 线索只是线索 ──
{
  const lead = createImportLead({ importerName: "A", exporterName: "B", sourceKind: manualPasteProvider.sourceKind, capturedAt: NOW.toISOString(), shipmentDate: "2024-06-15", evidenceRef: "https://x.test" }, NOW);
  ok(lead.ok && lead.lead.statusZh === "线索，未证实当前供货" && lead.lead.isHistorical === true && IMPORT_LEADS_TEXT.leadStatus === "线索，未证实当前供货", "2024-06-15 的记录：线索、未证实当前供货，标为历史", lead);
  ok(IMPORT_LEADS_TEXT.caveat === "历史进口关联只是寻源线索：不代表独家、不代表当前供货，也不代表对方的投标价。", "线索说明原文");
  const notes = importLeadSourceNotesZh();
  ok(notes.join("|") === "授权贸易 / 提单数据：未接通。这不表示没有记录，而是没有查。|" + MANUAL_SOURCE_NOTE_ZH && MANUAL_SOURCE_NOTE_ZH === "人工导入：把你在别处查到的进口记录贴进来；系统不接入、也不访问任何提单库或网站。", "来源情况两句", notes);
  const view: ImportLeadsView = {
    caveatZh: IMPORT_LEADS_TEXT.caveat, leadStatusZh: IMPORT_LEADS_TEXT.leadStatus, sourceNotesZh: notes, winners: { status: "ok", names: ["W"] },
    suggestions: [{ pairKey: "k", importerName: "I", winnerName: "W", basisZh: "只差公司后缀", recordCount: 1 }],
    exporters: aggregateByExporter([{ exporterName: "E", shipmentDate: "2026-01-01", goods: "tent", winners: ["W"], linkedSupplier: { id: "s", name: "E", hasEmail: false, active: true } }], { now: NOW, requirementTexts: ["Tents"] }),
    leadCount: 1, storedLeadCount: 2, pendingLeadCount: 1, canDecideAliases: false, decidedPairs: [], rejectedPairRecordCount: 0, canEdit: true,
  };
  const keys = new Set<string>();
  const walk = (v: unknown) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); } };
  walk(view);
  ok(![...keys].some((k) => /recommend|price|cost|margin|bid|score|rank/i.test(k)), "视图各层的键里没有推荐、价格、成本、毛利、投标价", [...keys]);
}

// ── 汇总 ──
{
  const L = (exporterName: string, shipmentDate: string | null, goods: string | null = null, winners = ["W1"]) => ({ exporterName, shipmentDate, goods, winners, linkedSupplier: null });
  const rows = [
    L("甲 Co", "2026-09-01"), L("甲 Co", "2026-10-01"),
    L("乙 Co", "2024-01-01"), L("乙 Co", "2024-02-01"), L("乙 Co", "2024-03-01"), L("乙 Co", "2024-04-01"), L("乙 Co", "2024-05-01"),
    L("丙 Co", "2026-08-01"), L("丙 Co", "2026-07-01"), L("丙 Co", "2024-01-01"), L("丙 CO.", null, null, ["W2"]),
  ];
  const s = aggregateByExporter(rows, { now: NOW, requirementTexts: [] });
  ok(s.map((x) => x.exporterName).join() === "丙 Co,甲 Co,乙 Co", "排序：近 12 个月票数、票数、最近一票，再按名称", s.map((x) => [x.exporterName, x.last12Months, x.shipments]));
  const c = s[0], y = s[2];
  ok(c.shipments === 4 && c.last12Months === 2 && c.latestDate === "2026-08-01" && c.historical === false && c.winnerNames.join() === "W1,W2", "丙：4 票、近 12 个月 2 票、对应两个中标者", c);
  ok(y.historical === true && y.last12Months === 0 && y.latestDate === "2024-05-01", "乙：已超过 12 个月", y);
  const tomorrow = aggregateByExporter([L("戊", "2026-11-21")], { now: NOW, requirementTexts: [] });
  ok(tomorrow[0].last12Months === 1 && tomorrow[0].latestDate === "2026-11-21", "UTC 明天的日期（时差）：算进近 12 个月，与解析的界线一致", tomorrow);
  ok(IMPORT_LEADS_TEXT.leadCap(5000, 5000) === "这个项目已有 5000 条进口记录（含在供应链页标为不采用的），最多 5000 条，这一批放不下了。", "上限那一句写明含标为不采用的");
  const unknown = aggregateByExporter([L("丁", null)], { now: NOW, requirementTexts: [] });
  ok(unknown[0].historical === null && unknown[0].latestDate === null && IMPORT_LEADS_TEXT.dateUnknown === "日期未知", "都没有日期：日期未知");
  ok([...keywordsOf("Sleeping bags, rated -20C; the bags shall include compression sacks")].sort().join() === "bag,compression,rated,sack,sleeping", "关键词：英文词、去虚词、去词尾 s");
  ok(sharedKeywords(["Sleeping Bags 3-season", "Tent poles"], ["Sleeping bag rated to -20C", "Tents shall be 4-person"]).join() === "bags,sleeping,tent", "品名与要求共有的词：按去词尾 s 比，显示品名里的原词，按字母序");
  ok(sharedKeywords(["Lithium batteries"], ["Battery pack"]).join() === "batteries" || sharedKeywords(["Lithium batteries"], ["Batteries pack"]).join() === "batteries", "不显示截出来的「batterie」");
  const okW = { status: "ok" as const, names: ["W1"] };
  ok(slotSummaryZh({ exporters: s, leadCount: 11, storedLeadCount: 11, winners: okW, pendingLeadCount: 0 }) === "3 家出口商（11 条线索）" && slotSummaryZh({ exporters: [], leadCount: 0, storedLeadCount: 0, winners: okW, pendingLeadCount: 0 }) === "还没有导入进口记录。", "槽里的摘要：有线索 / 一条都没有");
  ok(slotSummaryZh({ exporters: [], leadCount: 0, storedLeadCount: 3, winners: okW, pendingLeadCount: 3 }) === "已导入 3 条进口记录，都在等组织管理员确认是不是同一家（打开进口线索查看）。" && slotSummaryZh({ exporters: [], leadCount: 0, storedLeadCount: 3, winners: { status: "unavailable", messageZh: "x" }, pendingLeadCount: 0 }) === "已导入 3 条进口记录；历史中标者现在读不出来，先不显示。" && slotSummaryZh({ exporters: [], leadCount: 0, storedLeadCount: 3, winners: okW, pendingLeadCount: 0 }) === "已导入 3 条进口记录，但都对不上本采购方现在的历史中标者（或已标为不是同一家），不显示。", "存着线索但在等确认 / 中标者读不出来 / 都对不上：照实说，不说成没导入");
  ok(slotSummaryZh({ exporters: [], leadCount: 0, storedLeadCount: 0, winners: { status: "no_buyer", messageZh: "项目没有采购方名称，没法找历史中标者。" }, pendingLeadCount: 0 }) === "暂时不能导入：项目没有采购方名称，没法找历史中标者。", "第一次来、没有可比对的中标者：槽里直接说为什么不能导入");
  {
    // 交叉验证 F1：3 条记录，其中 1 条涉及两对且两对都已标为不是同一家，另 2 条涉及的一对还在待确认——摘要按实际待确认的条数说，与「另有 N 对」「已标为不是同一家」两行不矛盾
    const combo = { exporters: [], leadCount: 0, storedLeadCount: 3, pendingLeadCount: 2, winners: okW };
    const rejectedLine = rejectedPairsSummaryZh({ decidedPairs: [{ decision: "REJECTED" }, { decision: "REJECTED" }], rejectedPairRecordCount: 1 });
    ok(slotSummaryZh(combo) === "已导入 3 条进口记录，其中 2 条在等组织管理员确认是不是同一家（打开进口线索查看）。" && rejectedLine === "已标为不是同一家 2 对（涉及 1 条进口记录）" && !slotSummaryZh(combo).includes("都在等"), "槽里：只有一部分在等确认时写「其中 K 条在等」，不说「都在等」");
    ok(slotSummaryZh({ ...combo, pendingLeadCount: 3 }) === "已导入 3 条进口记录，都在等组织管理员确认是不是同一家（打开进口线索查看）。" && slotSummaryZh({ ...combo, pendingLeadCount: 0 }) === "已导入 3 条进口记录，但都对不上本采购方现在的历史中标者（或已标为不是同一家），不显示。", "槽里：全部在等写「都在等」；没有待确认的写「都对不上」");
    ok(IMPORT_LEADS_TEXT.storedPartlyPending(5, 1) === "已导入 5 条进口记录，其中 1 条在等组织管理员确认是不是同一家（打开进口线索查看）。", "「其中 K 条在等」那一句逐字");
    const svcSrc = readFileSync(path.join(process.cwd(), "src/lib/tender-import-leads/service.ts"), "utf8");
    ok(/else if \(m\.status === "SUGGESTED"\) \{\n      pendingRecordCount \+= 1;/.test(svcSrc) && svcSrc.includes("pendingLeadCount: state.classified.pendingRecordCount,"), "待确认条数按记录数（每条记录只加一次），不按各对条数相加");
  }
  const linkable = aggregateByExporter([
    { exporterName: "E", shipmentDate: null, goods: null, winners: ["W"], linkedSupplier: { id: "s", name: "E", hasEmail: true, active: true } },
    { exporterName: "E", shipmentDate: null, goods: null, winners: ["W"], linkedSupplier: null, linkable: true },
  ], { now: NOW, requirementTexts: [] });
  ok(linkable[0].supplier?.id === "s" && linkable[0].unlinkedLeads === 1, "已在供应商库、又新导入了一条：还有 1 条没关联", linkable);
  ok(importResultZh({ totalRecords: 20, imported: 5, matched: 3, suggested: 2, duplicates: 1, unrelated: 4, unrelatedImporters: ["甲", "乙"], problemRecords: 10 }) === "共 20 条：导入 5 条（3 条已对应中标者，2 条要等组织管理员确认是不是同一家）；重复跳过 1 条；4 条的进口商不是这个采购方的中标者，没有保存（甲、乙）；10 条有问题没有导入，见下。", "导入结果那一句");
  ok(importResultZh({ totalRecords: 4, imported: 0, matched: 0, suggested: 0, duplicates: 4, unrelated: 0, unrelatedImporters: [], problemRecords: 0 }) === "共 4 条：没有新导入；重复跳过 4 条。" && importResultZh({ totalRecords: 2, imported: 2, matched: 2, suggested: 0, duplicates: 0, unrelated: 0, unrelatedImporters: [], problemRecords: 0 }) === "共 2 条：导入 2 条（2 条已对应中标者）。", "为 0 的那半句不写");
}

// ── 在其它页面上的显示 ──
{
  ok((SIGNAL_PLATFORMS as readonly string[]).includes("TRADE_DATA") && platformDisplay("TRADE_DATA").label === "进口记录（人工导入）" && sourceOriginDisplay("MANUAL_ENTRY").label === "人工录入", "信号列表：平台「进口记录（人工导入）」、来源「人工录入」");
  const brief = { productNames: ["sleeping bag"] } as unknown as Parameters<typeof prioritizeSignal>[0];
  ok(prioritizeSignal(brief, { platform: "TRADE_DATA", title: "sleeping bag" } as Parameters<typeof prioritizeSignal>[1]) === null && prioritizeSignal(brief, { platform: "MANUAL", title: "sleeping bag" } as Parameters<typeof prioritizeSignal>[1]) !== null, "进口记录不带找厂优先级（别的平台照旧）");
  ok((SUPPLIER_SOURCE_LABELS as Record<string, string>).trade_data === "进口线索", "供应商来源 trade_data 显示为「进口线索」");
  for (const f of ["src/app/(main)/suppliers/supplier-table.tsx", "src/app/(main)/suppliers/[id]/page.tsx", "src/app/(main)/suppliers/page.tsx", "src/app/(main)/suppliers/supplier-filters.tsx"]) {
    ok(/trade_data: "进口线索"/.test(readFileSync(path.join(process.cwd(), f), "utf8")), `${f}：来源名称表有「进口线索」`);
  }
}

// ── 源码断言 ──
{
  const root = process.cwd();
  const read = (f: string) => readFileSync(path.join(root, f), "utf8");
  const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const dir = "src/lib/tender-import-leads";
  const files = readdirSync(path.join(root, dir)).filter((f) => f.endsWith(".ts")).map((f) => `${dir}/${f}`);
  const routes = ["src/app/api/projects/[id]/tender-intel/import-leads/route.ts", "src/app/api/projects/[id]/tender-intel/import-leads/aliases/route.ts", "src/app/api/projects/[id]/tender-intel/import-leads/aliases/revoke/route.ts", "src/app/api/projects/[id]/tender-intel/import-leads/suppliers/route.ts"];
  for (const f of [...files, ...routes, "src/components/tender-intel/import-leads-panel.tsx"]) {
    let code = "";
    try { code = strip(read(f)); } catch { ok(false, `${f} 存在`); continue; }
    ok(!/\bfetch\(|axios|node:https?|from ["']https?["']|undici|got\(|from ["'][^"']*(openai|anthropic|@ai-sdk|\/llm|\/ai\/)[^"']*["']|callStructured\(|generateText\(/.test(code.replace(/apiFetch\(/g, "")), `${f}：没有网络请求、没有模型调用`);
  }
  ok(readdirSync(path.join(root, "src/lib/tender-competition")).filter((f) => f.endsWith(".ts")).length === 5, "tender-competition/ 仍是 5 个文件（线索层不碰库的守卫不动）");
  const access = read("src/lib/tender-import-leads/api-access.ts");
  ok(/access\.status === 401 \? access : notFound\(\)/.test(access) && /!isSuperAdmin\(access\.user\.role\) && !access\.orgRole/.test(access) && access.indexOf("isImportLeadsEnabledForOrg(orgId)") > access.indexOf("access.orgRole") && /status: 403/.test(access), "接口判定顺序：401 → 不能读或非有效成员 404 → 开关 404 → 写不了 403");
  for (const r of routes) ok(/requireImportLeads(Read|Write|AliasDecide)\(request, projectId\)/.test(read(r)), `${r}：走统一的权限判定`);
  // CHAIN-3c：裁决与撤回只限组织管理员
  for (const r of ["src/app/api/projects/[id]/tender-intel/import-leads/aliases/route.ts", "src/app/api/projects/[id]/tender-intel/import-leads/aliases/revoke/route.ts"]) ok(/requireImportLeadsAliasDecide\(request, projectId\)/.test(read(r)) && !/requireImportLeadsWrite\(/.test(read(r)), `${r}：裁决与撤回走组织管理员判定`);
  ok(/isSuperAdmin\(access\.user\.role\) \|\| \(!!access\.orgRole && hasOrgRole\(access\.orgRole, "org_admin"\)\)/.test(access) && /IMPORT_LEADS_TEXT\.notOrgAdmin, code: "NOT_ORG_ADMIN" \}, \{ status: 403/.test(access), "组织管理员 = 平台超级管理员或组织角色不低于 org_admin 的有效成员；其他人 403");
  const svc = read("src/lib/tender-import-leads/service.ts");
  ok(/linkSignalToSupplier\(/.test(svc) && /sourceOrigin: "MANUAL_ENTRY"/.test(svc) && /pg_advisory_xact_lock/.test(svc) && !/supplierDiscoverySignal\.update(Many)?\(/.test(svc), "服务：线索走既有关联流程、不直接改信号；来源人工录入；写操作加锁");
  ok(/export const MAX_PROJECT_LEADS = 5000;/.test(svc) && /stored \+ fresh\.length > MAX_PROJECT_LEADS/.test(svc) && /= ANY\(\$\{keys\}::text\[\]\)/.test(svc), "每个项目最多 5000 条，到了上限拒绝；查重在库里按这一批的去重键查（不受读视图条数限制）");
  ok(/tx\.supplier\.findMany\(\{ where: \{ orgId: input\.orgId \}, orderBy: \{ updatedAt: "desc" \}/.test(svc) && !/take: 200/.test(svc), "同名供应商在本组织里全量比（不按前缀筛、不截 200 条）");
  ok(/content-length/.test(access) && access.indexOf("content-length") < access.indexOf("getReader()") && /total > maxBytes/.test(access) && !/request\.text\(\)/.test(access), "请求体先看声明的长度，超了不读；没声明的边读边数，超了就停");
  const slots = read("src/components/tender-intel/org-award-intel-slots.tsx");
  ok(/importLeads\.state\.kind === "hidden" \|\| importLeads\.state\.kind === "loading" \? \(\s*empty\("规划中：M3 海关数据源（Trade 域证据只读引用）接入后启用"\)/.test(slots) && /<ImportLeadsPanel /.test(slots), "供应链槽：读取中与接口 404 时仍是原来的规划占位句与徽标；开着时是摘要，面板在网格下方");
  const supplierPage = read("src/app/(main)/suppliers/[id]/page.tsx");
  ok(/>补邮箱</.test(supplierPage) && /saveContact\(\{ status: "active" \}\)/.test(supplierPage) && /method: "PATCH"/.test(supplierPage) && ["邮箱格式不对，请检查。", "还没有联系邮箱（没有邮箱不能发询价）", "这家供应商已停用，不能发询价。", "已启用。", "已保存。在项目里点「问供应商要价」就能勾选这家。", "没有保存成功，请稍后再试。"].every((t) => supplierPage.includes(t)), "供应商页：能直接补邮箱、启用，各种结果都有一句");
  ok(/status=\{importLeads\.state\.kind === "hidden" \|\| importLeads\.state\.kind === "loading" \? \(intel\?\.supplyChain\.status \?\? null\) : null\}/.test(slots), "开关开时槽不显示状态徽标");
  const panel = read("src/components/tender-intel/import-leads-panel.tsx");
  ok(IMPORT_LEADS_TEXT.aliasConfirmed === "已确认是同一家，相关记录已加入出口商汇总。" && IMPORT_LEADS_TEXT.aliasRejected === "已标为不是同一家，这些记录不再显示。" && /IMPORT_LEADS_TEXT\.aliasConfirmed : IMPORT_LEADS_TEXT\.aliasRejected/.test(panel), "裁决后写明结果");
  ok(/可能是同一家（\{s\.basisZh\}），涉及 \{s\.recordCount\} 条记录。/.test(panel) && /IMPORT_LEADS_UI\.supplierNotAdded/.test(panel) && /join\(" · "\)/.test(panel) && /IMPORT_HEADER_NAMES_ZH/.test(panel), "面板：疑似同一家那一句；供应商库状态一行写完；导入框下列出表头可写的名字");
  ok(["进口线索（人工导入）", "收起进口线索", "进口记录（连同表头）", "来源说明", "本项目采购方的历史中标者（来自授标记录，不含我方结果）：", "要确认是不是同一家", "出口商汇总", "操作没有成功，请稍后再试。", "网络出错，请稍后再试。", "正在加入…", "正在导入…", "未加入供应商库", "缺联系邮箱，去补邮箱", "对不上中标者的记录不用改，重新导入也会跳过。"].every((t) => panel.includes(t)) && /等 \$\{n\} 家/.test(panel), "面板的固定说法");
  ok(/供货给：/.test(panel) && /共 \{e\.shipments\} 票，近 12 个月 \{e\.last12Months\} 票/.test(panel) && /最近一票 /.test(panel) && /和本标要求重合的词：/.test(panel) && /IMPORT_LEADS_UI\.linkNew\(e\.unlinkedLeads\)/.test(panel), "出口商汇总的说法与「关联新导入的 N 条」");
  ok(/view\.caveatZh/.test(panel) && /view\.sourceNotesZh/.test(panel) && /需要的列：进口商、出口商；可选：日期、品名、数量、来源网址。/.test(panel) && /window\.confirm\(IMPORT_LEADS_UI\.confirmReject\)/.test(panel) && /window\.confirm\(IMPORT_LEADS_UI\.confirmSame\)/.test(panel) && /本组织所有项目/.test(panel) && /view\.canEdit \?/.test(panel) && /IMPORT_LEADS_UI\.readOnly/.test(panel) && /进口线索暂时读不出来，请稍后刷新。/.test(panel) && /导入 \/ 查看进口线索/.test(panel) && /aria-live="polite"/.test(panel) && /if \(r\.problems\.length === 0 && r\.unrelated === 0\) setText\(""\)/.test(panel), "面板：线索说明、来源情况、需要的列；两种裁决都先确认并说明对全组织生效；只读的人有说明；出错一句话；有没导入的记录时保留原文");
  ok(IMPORT_COLUMNS_HINT_ZH === "把表格里的记录连同表头一起粘贴进来（逗号或制表符分隔）。需要的列：进口商、出口商；可选：日期、品名、数量、来源网址。", "导入框说明需要的列");
}

{
  // CHAIN-3b：投标准备度只问「有没有导入的进口记录」，口径与 service.ts 一致，且不把 service.ts 的整串依赖带进投标工作区读取
  const root = process.cwd();
  const rc = readFileSync(path.join(root, "src/lib/tender-import-leads/readiness-count.ts"), "utf8");
  const svcSrc = readFileSync(path.join(root, "src/lib/tender-import-leads/service.ts"), "utf8");
  const lit = (src: string, name: string) => src.match(new RegExp(`export const ${name} = "([^"]+)";`))?.[1];
  ok(!!lit(rc, "READINESS_IMPORT_LEAD_PLATFORM") && lit(rc, "READINESS_IMPORT_LEAD_PLATFORM") === lit(svcSrc, "IMPORT_LEAD_PLATFORM") && !!lit(rc, "READINESS_IMPORT_LEAD_KIND") && lit(rc, "READINESS_IMPORT_LEAD_KIND") === lit(svcSrc, "IMPORT_LEAD_KIND"), "投标准备度：平台与 kind 与 service.ts 的常量相同");
  const imports = [...rc.matchAll(/^import [^;]*? from "([^"]+)";/gm)].map((m) => m[1]);
  ok(JSON.stringify(imports.sort()) === JSON.stringify(["./flags", "@/lib/db"]), "投标准备度：readiness-count.ts 只 import @/lib/db 与 ./flags", imports);
  ok(/status: \{ not: "REJECTED" \}/.test(rc) && /findFirst\(/.test(rc) && !/\.count\(/.test(rc) && /if \(!isImportLeadsEnabledForOrg\(input\.orgId\)\) return false;/.test(rc) && rc.indexOf("isImportLeadsEnabledForOrg(input.orgId)") < rc.indexOf("findFirst("), "投标准备度：开关关时不查库；不采用的不算；只判有没有（findFirst）");
  ok(/status !== "REJECTED"/.test(svcSrc) && /storedLeadCount: state\.signals\.filter\(\(s\) => s\.status !== "REJECTED"\)\.length/.test(svcSrc), "投标准备度与读视图的「已导入 N 条」同一口径（不采用的不算）");
  ok(/orgId: input\.orgId,/.test(rc) && /projectId: input\.projectId,/.test(rc) && /platform: READINESS_IMPORT_LEAD_PLATFORM,/.test(rc) && /rawMetadataJson: \{ path: \["kind"\], equals: READINESS_IMPORT_LEAD_KIND \}/.test(rc), "投标准备度：按组织、项目、平台、kind 过滤");
  ok(!/^export [^;]* from /m.test(rc) && !/\bimport\(/.test(rc) && !/\brequire\(/.test(rc), "投标准备度：没有 export…from、动态 import、require");
  const store = readFileSync(path.join(root, "src/lib/tender-bid-workspace/store.ts"), "utf8");
  ok(store.includes('from "@/lib/tender-import-leads/readiness-count"') && !store.includes("tender-import-leads/service") && store.includes("hasImportLeadsForReadiness({ orgId, projectId }),") && /\n    hasImportLeads,\n  \};/.test(store), "投标工作区读取：接上 hasImportLeadsForReadiness、返回 hasImportLeads，不 import service.ts");
}

{
  // CHAIN-3c：有效裁决由撤回行指向决定，不靠时间先后
  const tgt = new Map([["t1", "p1"], ["t2", "p2"]]);
  const dec = (id: string, targetId: string, pairKey: string, decision: string, at: number) => ({ id, action: IMPORT_LEAD_ALIAS_AUDIT_ACTION, targetId, createdAt: new Date(at), afterData: JSON.stringify({ pairKey, nameA: "A", nameB: "B", decision, decidedBy: "u", decidedAt: new Date(at).toISOString() }) });
  const rev = (id: string, targetId: string, revokedAuditId: string, at: number) => ({ id, action: IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION, targetId, createdAt: new Date(at), afterData: JSON.stringify({ pairKey: "p1", revokedAuditId, revokedBy: "u", revokedAt: "x" }) });
  ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000)], tgt)[0]?.auditId === "a1", "只有一条裁决：有效，带审计行 id");
  ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), rev("r1", "t1", "a1", 500)], tgt).length === 0, "撤回行时间比裁决早（时钟偏差）：照样撤回");
  const again = effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), rev("r1", "t1", "a1", 2000), dec("a2", "t1", "p1", "REJECTED", 1500)], tgt);
  ok(again.length === 1 && again[0].auditId === "a2" && again[0].decision === "REJECTED", "撤回后重新裁决（新裁决的时间甚至早于撤回行）：新裁决有效");
  ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), rev("r1", "t1", "other", 2000)], tgt)[0]?.auditId === "a1", "撤回行指向别的裁决：这条仍有效");
  ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), { ...rev("r1", "t1", "a1", 2000), afterData: "not json" }], tgt).length === 1, "形状不对的撤回行不算");
  ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), dec("a2", "t2", "p2", "REJECTED", 1000), rev("r1", "t1", "a1", 2000)], tgt).map((d) => d.pairKey).join() === "p2", "撤回只影响它指向的那一对");
  const two = effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), dec("a2", "t1", "p1", "REJECTED", 2000)], tgt);
  ok(two.length === 1 && two[0].auditId === "a2" && two[0].recordedAt === new Date(2000).toISOString(), "两条都没撤回（只可能来自手工改库）：取最新的一条，带写入时间");
  ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), { ...dec("a2", "t1", "p1", "REJECTED", 2000), afterData: "{}" }], tgt)[0]?.auditId === "a1", "最新一行形状不对：退回更早的有效裁决");
  {
    // 交叉验证的对抗用例（纯函数）：重复撤回、指向不存在或撤回行、多轮乱序、同一毫秒、坏形状
    const revU = (id: string, targetId: string, revokedAuditId: unknown, at: number) => ({ id, action: IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION, targetId, createdAt: new Date(at), afterData: JSON.stringify({ pairKey: "p1", revokedAuditId, revokedBy: "u", revokedAt: "x" }) });
    ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), rev("r1", "t1", "a1", 2000), rev("r2", "t1", "a1", 3000)], tgt).length === 0, "重复撤回同一条：仍无效、不报错");
    ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), rev("r1", "t1", "nope", 2000)], tgt)[0]?.auditId === "a1", "撤回指向不存在的标识：原裁决仍有效");
    ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), rev("r1", "t1", "r0", 2000), rev("r0", "t1", "zz", 1500)], tgt)[0]?.auditId === "a1", "撤回指向另一条撤回行：没有作用（不会「撤回撤回」）");
    const chain = effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 5000), rev("r1", "t1", "a1", 1000), dec("a2", "t1", "p1", "REJECTED", 2000), rev("r2", "t1", "a2", 1500), dec("a3", "t1", "p1", "CONFIRMED", 100)], tgt);
    ok(chain.length === 1 && chain[0].auditId === "a3", "三轮裁决 / 撤回、时间全部乱序：只认没有被指向的那条", chain);
    const tie = effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), dec("a2", "t1", "p1", "REJECTED", 1000)], tgt);
    const tie2 = effectiveDecisions([dec("a2", "t1", "p1", "REJECTED", 1000), dec("a1", "t1", "p1", "CONFIRMED", 1000)], tgt);
    ok(tie[0]?.auditId === tie2[0]?.auditId && tie[0]?.auditId === "a2", "同一毫秒两条没撤回的裁决：结果与输入顺序无关", [tie[0]?.auditId, tie2[0]?.auditId]);
    ok(effectiveDecisions([dec("a1", "t1", "p1", "CONFIRMED", 1000), revU("r1", "t1", 123, 2000)], tgt).length === 1, "撤回行的被撤回标识不是字符串：不算");
    ok(effectiveDecisions([dec("a1", "t1", "pX", "CONFIRMED", 1000)], tgt).length === 0, "裁决行的 pairKey 与目标对不上：不算");
  }
  {
    const r = (v: unknown) => normalizeRevokeReason(v);
    const a = r("  判断   错了\n"), b = r("   "), c = r(undefined), d = r("x".repeat(201)), e = r("x".repeat(200));
    ok(a.ok && a.reason === "判断 错了" && !b.ok && b.code === "REASON_REQUIRED" && b.messageZh === "请填写撤回原因。" && !c.ok && !d.ok && d.code === "REASON_TOO_LONG" && d.messageZh === "撤回原因最多 200 字，请删减后再提交。" && e.ok && IMPORT_LEAD_REVOKE_REASON_MAX === 200, "撤回原因：空白折叠、去首尾空白、必填、最多 200 字（与授标记录撤回同一口径）");
    const route = readFileSync(path.join(process.cwd(), "src/app/api/projects/[id]/tender-intel/import-leads/aliases/revoke/route.ts"), "utf8");
    ok(route.indexOf("normalizeRevokeReason(") > route.indexOf('"请求不完整"') && route.indexOf("normalizeRevokeReason(") < route.indexOf("revokeImportLeadAlias({") && route.includes("reason: reason.reason"), "撤回接口：先查请求完整、再查原因、再调服务");
  }
  {
    // CHAIN-3c（Lucas 2026-11-20「需要单独计数」）：已标为不是同一家的对单独计数
    const pairs = [{ decision: "CONFIRMED" as const }, { decision: "REJECTED" as const }, { decision: "REJECTED" as const }];
    ok(rejectedPairsSummaryZh({ decidedPairs: pairs, rejectedPairRecordCount: 5 }) === "已标为不是同一家 2 对（涉及 5 条进口记录）" && rejectedPairsSummaryZh({ decidedPairs: [{ decision: "CONFIRMED" }], rejectedPairRecordCount: 0 }) === null && rejectedPairsSummaryZh({ decidedPairs: [], rejectedPairRecordCount: 0 }) === null, "已标为不是同一家：对数与涉及的记录条数（不说「不显示」），没有就不写");
    const rej = new Set(["r1", "r2"]);
    ok(countRecordsTouchingRejected([["r1", "r2"], ["r1", "c1"], ["c1"], [], ["p1"]], rej) === 2 && countRecordsTouchingRejected([], rej) === 0, "涉及的记录条数去重：一条记录涉及两对否决只算一次；同时涉及确认的也算；不涉及否决的不算");
    ok(decidedCountsZh(pairs) === "本项目涉及：已确认是同一家 1 对，已标为不是同一家 2 对" && decidedCountsZh([{ decision: "REJECTED" }]) === "本项目涉及：已标为不是同一家 1 对" && decidedCountsZh([]) === "", "已裁决的一节标题后面：本项目涉及的两种结论各几对，为 0 的不写");
    const panelSrc = readFileSync(path.join(process.cwd(), "src/components/tender-intel/import-leads-panel.tsx"), "utf8");
    ok(panelSrc.includes("const rejectedLine = rejectedPairsSummaryZh(v);") && panelSrc.includes("{rejectedLine ? <p>{rejectedLine}</p> : null}") && /\{IMPORT_LEADS_UI\.decidedTitle\}\s*<span[^>]*>\{decidedCountsZh\(view\.decidedPairs\)\}<\/span>/.test(panelSrc), "槽里写单独计数一行；已裁决的一节标题后面紧跟两种结论各几对");
  }
  ok(IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION === "tender.import_lead_alias_revoked" && IMPORT_LEAD_ALIAS_AUDIT_ACTION === "tender.import_lead_alias_decided", "两种审计 action");
  const finder = createCandidatePairFinder(["Northfield Pest Supply Inc.", "Boreal Outfitters"]);
  const pairs = finder("NORTHFIELD PEST SUPPLY");
  ok(pairs.length === 1 && pairs[0].winnerName === "Northfield Pest Supply Inc." && pairs[0].pairKey === candidatePairKeys(["NORTHFIELD PEST SUPPLY"], ["Northfield Pest Supply Inc.", "Boreal Outfitters"])[0] && finder("Northfield Pest Supply Inc.").length === 0 && finder("").length === 0, "候选的对：只列疑似同一家（同名不算），与 candidatePairKeys 同一把键");
  ok(IMPORT_LEADS_TEXT.notOrgAdmin === "只有组织管理员能确认、否决或撤回「是不是同一家」（对本组织所有项目生效）。" && IMPORT_LEADS_TEXT.revokeConflict === "同事已经撤回或改过这一对的裁决，页面已更新；请看清现在的结论再操作。" && IMPORT_LEADS_TEXT.pairNotInProject === "本项目已没有涉及这一对的记录（可能刚在供应链页标为不采用，或历史中标者有变），页面已更新。" && IMPORT_LEADS_TEXT.formerMember === "本组织以外的人" && IMPORT_LEADS_TEXT.unnamedMember === "本组织成员（未填姓名）" && IMPORT_LEADS_TEXT.revokedNotPendingHere === "本项目里这家进口商已和别的中标者对上，这一对不会显示为待确认。", "撤回与权限的固定说法");
  ok(IMPORT_LEADS_TEXT.revokedConfirmed("A", "B") === "已撤回「A」和「B」的确认，这一对回到待确认；靠它对上的记录已移出出口商汇总（已加入供应商库的不受影响）。" && IMPORT_LEADS_TEXT.revokedRejected("A", "B") === "已撤回「A」和「B」的否决，这一对回到待确认。否决期间导入时被当作「不是这个采购方的中标者」跳过的记录没有保存，需要的话请重新导入原表（已导入的不会重复）。", "撤回后按结论写出结果");
  const panel = readFileSync(path.join(process.cwd(), "src/components/tender-intel/import-leads-panel.tsx"), "utf8");
  ok(["只有组织管理员能确认或否决（对本组织所有项目生效）；在那之前，这些记录不进出口商汇总，也不能加入供应商库。请组织管理员打开本项目的进口线索处理。", "哪一对判断错了，请组织管理员在这里撤回。", "已裁决的（对本组织所有项目生效）", "已确认是同一家", "已标为不是同一家", "裁决人：", "正在撤回…", "确定是同一家吗？确认后本组织所有项目都会把这两个名称当成同一家；组织管理员可以撤回。", "确定不是同一家吗？否决后本组织所有项目都不再把这两个名称当成同一家，也不再提示；之后各项目再导入这家进口商的记录会被跳过、不保存（撤回后也要重新导入）。组织管理员可以撤回。", "你只有查看权限；导入和加入供应商库需要能修改本项目。"].every((t) => panel.includes(t)) && !panel.includes("不能撤回"), "面板：撤回与权限的固定说法；不再写「不能撤回」");
  ok(panel.includes("撤回「${importer}」和中标者「${winner}」是同一家的确认？撤回后这一对回到「要确认是不是同一家」，本组织所有项目里靠它对上的进口记录会移出出口商汇总，等重新确认；已加入供应商库的供应商和关联不变。") && panel.includes("撤回「${importer}」和中标者「${winner}」不是同一家的否决？撤回后这一对回到「要确认是不是同一家」，本组织所有项目里否决前存着的记录会重新显示为待确认；否决期间导入时被跳过的记录不会自动回来，要重新导入。"), "撤回前按结论分别确认、写出两个名称");
  ok(/canDecide=\{view\.canDecideAliases\}/.test(panel) && /\{view\.canDecideAliases \? null : <p className="mt-1 text-muted">\{IMPORT_LEADS_UI\.notAdminNote\}<\/p>\}/.test(panel) && /\{view\.canDecideAliases \? null : <p className="mt-1 text-muted">\{IMPORT_LEADS_UI\.notAdminDecidedNote\}<\/p>\}/.test(panel) && panel.includes("onClick={() => revoke(d, revokeReason)}") && panel.includes("disabled={busy !== null || !revokeReason.trim()}") && panel.includes("{ pairKey: d.pairKey, decisionId: d.decisionId, reason }") && panel.includes("{IMPORT_LEADS_UI.revokeReasonLabel}") && /\{view\.canDecideAliases && revokingDecision === d\.decisionId \? \(/.test(panel) && panel.includes('revokeReasonLabel: `撤回原因（必填，最多 ${IMPORT_LEAD_REVOKE_REASON_MAX} 字，会记入审计日志；请不要写联系方式）`') && panel.includes('revokeSubmit: "确认撤回"') && panel.includes('revokeCancel: "取消"') && panel.includes("disabled={busy !== null || openRevoke !== null}") && panel.includes("autoFocus") && (() => { const f = panel.slice(panel.indexOf('data-testid="il-revoke-form"')); return f.indexOf("IMPORT_LEADS_UI.confirmRevokeConfirmed(d.importerName, d.winnerName)") > 0 && f.indexOf("IMPORT_LEADS_UI.confirmRevokeConfirmed(d.importerName, d.winnerName)") < f.indexOf("<textarea"); })(), "面板：裁决与撤回按钮只给组织管理员；撤回先写明后果、填原因（没填不能点）、带裁决标识");
  {
    // 交叉验证 F3：撤回失败（409 / 404）后，那条裁决已不在视图里——收起表单、清掉原因，别的「撤回」恢复可点，原因写在状态区；裁决还在（如网络出错）时表单留着
    const fn = panel.slice(panel.indexOf("const revoke = (d: DecidedPairView"), panel.indexOf("const addSupplier ="));
    const failure = fn.slice(fn.indexOf("if (!out.ok) {"), fn.indexOf("const next = out.json.view"));
    ok(failure.includes("setError(out.error);") && failure.includes("const fresh = await refresh();") && /if \(fresh && !fresh\.decidedPairs\.some\(\(x\) => x\.decisionId === d\.decisionId\)\) \{\s*(\/\/[^\n]*\n\s*)?setRevokingDecision\(null\);\s*setRevokeReason\(""\);\s*setRevokeError\(null\);\s*\} else \{\s*(\/\/[^\n]*\n\s*)?setRevokeError\(out\.error\);\s*\}/.test(failure) && failure.indexOf("const fresh = await refresh();") < failure.indexOf("setRevokingDecision(null);"), "撤回失败：先刷新，裁决已不在时收起表单并清掉原因（错误写在状态区），还在时表单里写明错误", failure);
    ok(panel.includes("const refresh = async (): Promise<ImportLeadsView | null> => {") && panel.includes("return fresh;") && panel.includes("const openRevoke = revokingDecision !== null && view.decidedPairs.some((x) => x.decisionId === revokingDecision) ? revokingDecision : null;") && !panel.includes("revokingDecision !== null}"), "别的「撤回」只在那条裁决还在视图里、表单开着时才灰（不会一直灰着）");
  }
  ok(panel.includes("另有 {v.suggestions.length} 对等组织管理员确认是不是同一家") && !panel.includes("对要确认是不是同一家"), "槽里：另有 N 对等组织管理员确认是不是同一家");
  ok(/\{view\.canDecideAliases && revokingDecision !== d\.decisionId \? \(\s*<button/.test(panel) && /\{canDecide \? \(\s*<span className="flex gap-1">\s*<button/.test(panel.slice(panel.indexOf("function SuggestionRow"))), "面板：撤回按钮与两个裁决按钮都包在组织管理员判断里");
  ok(/「\{d\.importerName\}」和中标者「\{d\.winnerName\}」：\{d\.decision === "CONFIRMED" \? IMPORT_LEADS_UI\.decidedConfirmed : IMPORT_LEADS_UI\.decidedRejected\}（\{IMPORT_LEADS_UI\.decidedBy\}\{d\.deciderName\}，\{d\.decidedOn\}），涉及 \{d\.recordCount\} 条记录。/.test(panel) && /next\.suggestions\.some\(\(x\) => x\.pairKey === d\.pairKey\) \? base0 : `\$\{base0\}\$\{IMPORT_LEADS_TEXT\.revokedNotPendingHere\}`/.test(panel), "面板：已裁决的每一对那一句；撤回后这一对不会待确认时另说明");

}

// ── CHAIN-3e 组织级的全部裁决 ──
{
  const tid = (k: string) => `t:${k}`;
  const dec = (id: string, pairKey: string, extra: Record<string, unknown> = {}, at = "2026-11-01T00:00:00Z", targetId = tid(pairKey)) => ({ id, action: IMPORT_LEAD_ALIAS_AUDIT_ACTION, targetId, createdAt: new Date(at), afterData: JSON.stringify({ pairKey, nameA: "Imp", nameB: "Win", decision: "CONFIRMED", decidedBy: "u1", decidedAt: at, ...extra }) });
  const revRow = (id: string, targetId: string, revokedAuditId: string) => ({ id, action: IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION, targetId, createdAt: new Date("2026-11-03T00:00:00Z"), afterData: JSON.stringify({ revokedAuditId }) });
  const rows = [
    dec("d1", "a ⇄ b"),
    dec("d2", "c ⇄ d", { decision: "REJECTED" }),
    dec("d3", "e ⇄ f", {}, "2026-11-01T00:00:00Z", "t:something-else"),
    { id: "d4", action: IMPORT_LEAD_ALIAS_AUDIT_ACTION, targetId: tid("g ⇄ h"), createdAt: new Date("2026-11-02T00:00:00Z"), afterData: "{not json" },
    dec("d5", "i ⇄ j"),
    revRow("r5", tid("i ⇄ j"), "d5"),
    revRow("r9", tid("k ⇄ l"), "nope"),
  ];
  const targets = aliasTargetsFromRows(rows, tid);
  const eff = effectiveDecisions(rows, targets);
  ok(targets.size === 3 && targets.get(tid("a ⇄ b")) === "a ⇄ b" && !targets.has("t:something-else") && !targets.has(tid("g ⇄ h")) && !targets.has(tid("k ⇄ l")), "组织级认对：只认键与审计目标对得上的裁决行；坏行、对不上的行、撤回行都不用来认对", [...targets.entries()]);
  ok(eff.map((d) => d.auditId).sort().join() === "d1,d2", "组织级有效裁决：被撤回的与认不出的都不算", eff.map((d) => d.auditId));
  // 指向别的对的坏撤回行（审计目标不同）不算：与项目面板按对读的结果一致
  const corrupt = effectiveDecisions([...rows, revRow("rx", tid("c ⇄ d"), "d1"), revRow("ry", "", "d2")], targets);
  ok(corrupt.map((d) => d.auditId).sort().join() === "d1,d2" && effectiveDecisions([dec("d1", "a ⇄ b"), revRow("rz", tid("a ⇄ b"), "d1")], targets).length === 0, "撤回行只认同一审计目标：别的对的坏撤回行、没有目标的撤回行都不撤；同一对的照样撤", corrupt.map((d) => d.auditId));

  const mk = (i: number, day: number, decision: "CONFIRMED" | "REJECTED", importerName = `Importer ${i}`, winnerName = `Winner ${i} Inc.`): OrgDecidedPairView & { recordedAt: string } => ({
    pairKey: `p${i}`, decisionId: `id${String(i).padStart(3, "0")}`, importerName, winnerName, decision, deciderName: "N", decidedOn: `2026-10-${String(day).padStart(2, "0")}`, decidedInProject: null, recordedAt: `2026-10-${String(day).padStart(2, "0")}T0${i % 10}:00:00.000Z`,
  });
  const items = Array.from({ length: 120 }, (_, i) => mk(i, (i % 28) + 1, i % 3 === 0 ? "REJECTED" : "CONFIRMED"));
  const p1 = pageOrgDecisions(items, { page: 1 }), p2 = pageOrgDecisions(items, { page: 2 }), p3 = pageOrgDecisions(items, { page: 3 }), p4 = pageOrgDecisions(items, { page: 4 });
  const all = [...p1.decisions, ...p2.decisions, ...p3.decisions];
  const sortedOk = all.every((d, i) => i === 0 || all[i - 1].decidedOn >= d.decidedOn);
  ok(ORG_ALIAS_PAGE_SIZE === 50 && p1.decisions.length === 50 && p2.decisions.length === 50 && p3.decisions.length === 20 && p4.decisions.length === 0 && new Set(all.map((d) => d.decisionId)).size === 120 && sortedOk && p1.hasMore && p2.hasMore && !p3.hasMore && p1.total === 120 && p3.page === 3 && p3.pageSize === 50, "组织页分页：每页 50、120 对分三页不重不漏、按日期从新到旧、第 4 页为空", { lens: [p1.decisions.length, p2.decisions.length, p3.decisions.length, p4.decisions.length], sortedOk });
  const at100 = Array.from({ length: 100 }, (_, i) => mk(i, 1, "CONFIRMED")), at101 = Array.from({ length: 101 }, (_, i) => mk(i, 1, "CONFIRMED"));
  ok(pageOrgDecisions(at100, { page: 1 }).hasMore && !pageOrgDecisions(at100, { page: 2 }).hasMore && pageOrgDecisions(at101, { page: 2 }).hasMore && !pageOrgDecisions(at101, { page: 3 }).hasMore && pageOrgDecisions(at101, { page: 3 }).decisions.length === 1, "是否还有下一页：恰好 100 对时第 2 页没有，101 对时第 2 页还有");
  ok(!("recordedAt" in p1.decisions[0]) && p1.confirmedCount === 80 && p1.rejectedCount === 40, "组织页：不带写入时间；确认 80 对、否决 40 对", { c: p1.confirmedCount, r: p1.rejectedCount });
  const sameDay = pageOrgDecisions([mk(1, 5, "CONFIRMED"), { ...mk(2, 5, "CONFIRMED"), recordedAt: "2026-10-05T09:00:00.000Z" }, { ...mk(3, 5, "CONFIRMED"), recordedAt: "2026-10-05T09:00:00.000Z" }]);
  ok(sameDay.decisions.map((d) => d.decisionId).join() === "id003,id002,id001", "同日按写入时间从新到旧，再按审计行 id", sameDay.decisions.map((d) => d.decisionId));
  const rej = pageOrgDecisions(items, { decision: "REJECTED" });
  ok(rej.total === 40 && rej.decisions.every((d) => d.decision === "REJECTED") && rej.confirmedCount === 80 && rej.rejectedCount === 40, "按结论筛选：只剩否决，总数 40；合计不受筛选影响");
  const kw = pageOrgDecisions([mk(1, 1, "CONFIRMED", "Ningbo Linen Co., Ltd.", "Acme"), mk(2, 2, "REJECTED", "Other", "NINGBO LINEN wholesale"), mk(3, 3, "CONFIRMED", "Nothing", "Here")], { keyword: "  ningbo   LINEN " });
  ok(kw.total === 2 && kw.decisions.map((d) => d.decisionId).sort().join() === "id001,id002" && pageOrgDecisions(items, { keyword: "   " }).total === 120 && pageOrgDecisions(items, { keyword: "（。、!!）" }).total === 120 && orgAliasKeywordOf("（。、!!）") === "" && orgAliasKeywordOf(" Glacier ") === "glacier", "按名称关键字筛选：两个名称都比、规整后包含（大小写、空白不论）；空白或只有标点的关键字不筛", kw.decisions.map((d) => d.decisionId));
  const longName = "a".repeat(100);
  const k150 = `${longName}${"z".repeat(50)}`;
  ok(pageOrgDecisions([mk(1, 1, "CONFIRMED", `${longName} trading`, "Acme")], { keyword: k150 }).total === 1 && ORG_ALIAS_KEYWORD_MAX === 100, "关键字只取前 100 字：150 字的关键字按前 100 字比");
  ok(orgAliasPageOf("3") === 3 && orgAliasPageOf("0") === 1 && orgAliasPageOf("-2") === 1 && orgAliasPageOf("abc") === 1 && orgAliasPageOf(null) === 1 && orgAliasPageOf("2.7") === 2, "页码：正整数，读不出按第 1 页");
  ok(decidedOnOf({ decidedAt: "2026-11-05T10:00:00Z", recordedAt: "2026-11-06T00:00:00Z" }) === "2026-11-05" && decidedOnOf({ decidedAt: "", recordedAt: "2026-11-06T00:00:00Z" }) === "2026-11-06", "裁决日期：读不出时用写入日期");
  ok(orgDecisionTotalsZh({ confirmedCount: 2, rejectedCount: 1 }) === "本组织：已确认是同一家 2 对，已标为不是同一家 1 对" && orgDecisionTotalsZh({ confirmedCount: 0, rejectedCount: 3 }) === "本组织：已标为不是同一家 3 对" && orgDecisionTotalsZh({ confirmedCount: 4, rejectedCount: 0 }) === "本组织：已确认是同一家 4 对" && orgDecisionTotalsZh({ confirmedCount: 0, rejectedCount: 0 }) === "", "组织页合计：为 0 的不写");
  ok(orgDecisionLineZh({ pairKey: "k", importerName: "Glacier Linen Supply", winnerName: "Glacier Linen Supply Inc.", decision: "CONFIRMED", deciderName: "王某", decidedOn: "2026-11-05" }) === "进口商「Glacier Linen Supply」和中标者「Glacier Linen Supply Inc.」：已确认是同一家（裁决人：王某，2026-11-05）" && orgDecisionLineZh({ pairKey: "glacier linen ⇄ glacier linen inc", importerName: "glacier linen ⇄ glacier linen inc", winnerName: "", decision: "REJECTED", deciderName: "本组织以外的人", decidedOn: "2026-11-05" }) === "「glacier linen」和「glacier linen inc」（规整后的名称）：已标为不是同一家（裁决人：本组织以外的人，2026-11-05）", "组织页的一对那一句；没有名称时拆开规整后的两个名称（不写「⇄」）");
  ok(orgAliasPageHref("org 1") === "/projects/intelligence/import-lead-aliases?orgId=org%201" && orgAliasPageHref(null) === ORG_ALIAS_PAGE_PATH && ORG_ALIAS_PAGE_PATH === "/projects/intelligence/import-lead-aliases", "组织页地址带上组织");
  ok(ORG_ALIAS_TEXT.shellTitle === "进口线索：是不是同一家（组织全部裁决）" && ORG_ALIAS_TEXT.heading("Sunny") === "Sunny：进口线索的「是不是同一家」裁决" && ORG_ALIAS_TEXT.intro === "这里列出本组织现在有效的全部「是不是同一家」裁决（确认和否决都在内，对本组织所有项目生效）。撤回后，各项目里有这两个名称的记录时会重新提示组织管理员确认。" && ORG_ALIAS_TEXT.empty === "本组织还没有「是不是同一家」的裁决。组织管理员在项目「情报」页的进口线索里确认或否决一对后，会出现在这里。" && ORG_ALIAS_TEXT.emptyFiltered === "没有符合筛选条件的裁决。可以换个名称，或点「清除筛选」看全部。" && ORG_ALIAS_TEXT.filteredCount(3) === "筛选出 3 对" && ORG_ALIAS_TEXT.notEnabled === "本组织没有开启进口线索。" && ORG_ALIAS_TEXT.notEnabledHint === "如需使用，请联系平台管理员开启。" && ORG_ALIAS_TEXT.notOrgAdmin === "只有组织管理员能查看和撤回本组织的全部「是不是同一家」裁决。" && ORG_ALIAS_TEXT.notOrgAdminHint === "要撤回某一对，请联系组织管理员。" && ORG_ALIAS_TEXT.unreadable === "裁决暂时读不出来，请稍后刷新。" && ORG_ALIAS_TEXT.retry === "重试" && ORG_ALIAS_TEXT.reading === "正在读取…" && ORG_ALIAS_TEXT.orgNotFound === "没有找到这个组织，或你不是它的成员。" && ORG_ALIAS_TEXT.ambiguousOrg === "你属于多个组织，请先在组织切换器中选择当前组织。" && ORG_ALIAS_TEXT.noOrg === "没有找到你所在的组织。" && ORG_ALIAS_TEXT.clearFilter === "清除筛选" && ORG_ALIAS_TEXT.panelLink === "本组织全部「是不是同一家」裁决 →" && ORG_ALIAS_TEXT.decidedIn("甲") === "在项目「甲」里裁决（去「情报」页看进口线索）" && ORG_ALIAS_TEXT.revokeRejectedPlaceholder === "如：核对后发现其实是同一家（英文名写法不同）" && ORG_ALIAS_TEXT.revokeFailed === "撤回没有成功，请稍后再试。", "组织页文字逐字");
  const pairZh = orgPairPhraseZh({ pairKey: "k", importerName: "A", winnerName: "B" });
  ok(pairZh === "进口商「A」和中标者「B」" && ORG_ALIAS_TEXT.confirmRevokeConfirmed(pairZh) === "撤回进口商「A」和中标者「B」是同一家的确认？撤回后这一对从本页移除，回到待确认，靠它对上的进口记录会移出出口商汇总（已加入供应商库的供应商和关联不变）：请到相关项目的「情报」页，点「导入 / 查看进口线索」，在「要确认是不是同一家」里重新判断（这家进口商在那个项目里已和别的中标者对上的，不会再提示）。" && ORG_ALIAS_TEXT.confirmRevokeRejected(pairZh) === "撤回进口商「A」和中标者「B」不是同一家的否决？撤回后这一对从本页移除，回到待确认：请到相关项目的「情报」页，点「导入 / 查看进口线索」，在「要确认是不是同一家」里重新判断（这家进口商在那个项目里已和别的中标者对上的，不会再提示）。撤回否决时，否决期间被跳过的记录要在原项目里重新导入原表。" && ORG_ALIAS_TEXT.revokedConfirmed(pairZh) === "已撤回进口商「A」和中标者「B」的确认，这一对已从本页移除、回到待确认；靠它对上的记录已移出出口商汇总（已加入供应商库的不受影响）。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」。" && ORG_ALIAS_TEXT.revokedRejected(pairZh) === "已撤回进口商「A」和中标者「B」的否决，这一对已从本页移除、回到待确认。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」；否决期间被跳过的记录要在原项目里重新导入原表（已导入的不会重复）。", "组织页撤回的后果与结果：写明去哪里重新判断");

  const root = process.cwd();
  const comp = readFileSync(path.join(root, "src/components/tender-intel/org-import-lead-aliases.tsx"), "utf8");
  const page = readFileSync(path.join(root, "src/app/(main)/projects/intelligence/import-lead-aliases/page.tsx"), "utf8");
  const shell = readFileSync(path.join(root, "src/components/bid-workflow/intel-hub-shell.tsx"), "utf8");
  const panelSrc = readFileSync(path.join(root, "src/components/tender-intel/import-leads-panel.tsx"), "utf8");
  const slots = readFileSync(path.join(root, "src/components/tender-intel/org-award-intel-slots.tsx"), "utf8");
  const listRoute = readFileSync(path.join(root, "src/app/api/organizations/[orgId]/import-lead-aliases/route.ts"), "utf8");
  const revokeRoute = readFileSync(path.join(root, "src/app/api/organizations/[orgId]/import-lead-aliases/revoke/route.ts"), "utf8");
  const form = comp.slice(comp.indexOf('data-testid="org-revoke-form"'));
  ok(page.includes("<IntelHubShell title={ORG_ALIAS_TEXT.shellTitle}>") && comp.includes("const orgId = orgIdFromQuery || current.orgId;") && !shell.includes("import-lead-aliases"), "组织页在情报中心，组件先认地址里的组织；情报中心导航不加标签（页面把哪个组织传下去见下面的异步用例）");
  ok(["ORG_ALIAS_TEXT.heading(d0.orgName", "ORG_ALIAS_TEXT.intro", "ORG_ALIAS_TEXT.empty", "ORG_ALIAS_TEXT.emptyFiltered", "ORG_ALIAS_TEXT.filteredCount(d0.total)", "ORG_ALIAS_TEXT.notEnabledHint", "ORG_ALIAS_TEXT.notOrgAdminHint", "ORG_ALIAS_TEXT.unreadable", "ORG_ALIAS_TEXT.retry", "ORG_ALIAS_TEXT.reading", "ORG_ALIAS_TEXT.ambiguousOrg", "ORG_ALIAS_TEXT.noOrg", "ORG_ALIAS_TEXT.clearFilter", "orgDecisionTotalsZh(d0)", "orgDecisionLineZh(d)", "ORG_ALIAS_TEXT.decidedIn(d.decidedInProject.name)", "?tab=intel", 'className="ml-auto flex shrink-0 gap-2"', "tabIndex={-1}", "noticeRef.current?.focus()"].every((t) => comp.includes(t)) && !comp.includes("您"), "组织页组件用上述文字；「在项目…里裁决」去情报页；提示可聚焦；不用「您」");
  ok(form.indexOf("ORG_ALIAS_TEXT.confirmRevokeConfirmed(pair)") > 0 && form.indexOf("ORG_ALIAS_TEXT.confirmRevokeConfirmed(pair)") < form.indexOf("<textarea") && ["{IMPORT_LEADS_UI.revokeReasonLabel}", "maxLength={IMPORT_LEAD_REVOKE_REASON_MAX}", "aria-describedby={counterId}", "<p id={counterId}", "{revokeReason.length}/{IMPORT_LEAD_REVOKE_REASON_MAX}", "disabled={locked || !revokeReason.trim()}", "bg-danger", "autoFocus", 'e.key === "Escape"', "ORG_ALIAS_TEXT.revokeRejectedPlaceholder", "IMPORT_LEADS_UI.revokeSubmit", "IMPORT_LEADS_UI.revokeCancel"].every((t) => form.includes(t)) && comp.includes("ORG_ALIAS_TEXT.revokedRejected(pair) : ORG_ALIAS_TEXT.revokedConfirmed(pair)") && comp.includes("{ pairKey: d.pairKey, decisionId: d.decisionId, reason: revokeReason }") && comp.includes("disabled={locked || openRevoke !== null}"), "组织页撤回：先写后果再要原因、没填不能点、Esc 取消、计数与输入框关联、带裁决标识，结果写明去哪里重新判断");
  ok(comp.includes("const [latestOnly] = useState(createLatestOnly);") && /const next = await latestOnly\(fetchState, \(s\) => \{\s*setState\(s\);\s*setReading\(false\);\s*\}\);/.test(comp) && !/setState\(next\)/.test(comp) && comp.includes("sameQuery(state.query, query) && state.data.decisions.length === 0 && query.page > 1") && /onChange=\{\(e\) => changeQuery\(\{ page: 1, decision: e\.target\.value as Decision, keyword: keywordInput \}\)\}/.test(comp) && comp.includes("orgAliasKeywordOf(query.keyword) !== \"\"") && /<button type="submit" className=\{btn\} disabled=\{locked\}>/.test(comp), "组织页读取：请求带序号（后发先到的丢掉）；退回上一页只在这一页的结果回来后；换结论也带上输入的关键字；只有标点不算筛选；读取或撤回中「筛选」不可点");
  const linkSrc = /\{view\.canDecideAliases \? \(\s*<Link href=\{orgAliasPageHref\(orgId\)\}[^>]*>\s*\{ORG_ALIAS_TEXT\.panelLink\}\s*<\/Link>\s*\) : null\}/;
  const headerRow = panelSrc.slice(panelSrc.indexOf("{IMPORT_LEADS_UI.panelTitle}"), panelSrc.indexOf("{IMPORT_LEADS_UI.close}"));
  const decidedHead = panelSrc.slice(panelSrc.indexOf("{IMPORT_LEADS_UI.decidedTitle}"), panelSrc.indexOf("</p>", panelSrc.indexOf("{IMPORT_LEADS_UI.decidedTitle}")));
  const decidedBlock = panelSrc.slice(panelSrc.lastIndexOf("{view.decidedPairs.length ? (", panelSrc.indexOf("{IMPORT_LEADS_UI.decidedTitle}")), panelSrc.indexOf("{IMPORT_LEADS_UI.decidedTitle}"));
  ok(linkSrc.test(headerRow) && linkSrc.test(decidedHead) && decidedBlock.startsWith("{view.decidedPairs.length ? (") && slots.includes("<ImportLeadsPanel projectId={projectId} orgId={orgId}"), "项目面板：标题行与「已裁决的」标题行（有已裁决的对时）各一个「本组织全部裁决」链接，只给组织管理员，带上项目所属组织");
  const jsonCalls = (src: string) => (src.match(/NextResponse\.json\(/g) ?? []).length;
  const noStoreCalls = (src: string) => (src.match(/NextResponse\.json\([^;]*headers: NO_STORE[^;]*\)/g) ?? []).length;
  ok([listRoute, revokeRoute].every((r) => jsonCalls(r) > 0 && jsonCalls(r) === noStoreCalls(r) && r.includes("const gate = await requireImportLeadsOrgAdmin(request, orgId);") && !r.includes("fetch(") && !/openai|anthropic|callModel|generateText/i.test(r)) && revokeRoute.indexOf("requireImportLeadsOrgAdmin(") < revokeRoute.indexOf("readJsonBody(") && revokeRoute.indexOf('"请求不完整"') < revokeRoute.indexOf("normalizeRevokeReason(") && revokeRoute.indexOf("normalizeRevokeReason(") < revokeRoute.indexOf("revokeOrgImportLeadAlias({") && listRoute.includes("viewer: gate.user"), "组织页两个接口：先走组织管理员判定，每个响应都不缓存，不出站、不调模型；撤回先查请求完整、再查原因、再调服务；读按查看人的项目可见性", { jl: jsonCalls(listRoute), nl: noStoreCalls(listRoute), jr: jsonCalls(revokeRoute), nr: noStoreCalls(revokeRoute) });
}

// ── CHAIN-3e 异步用例：只认最后一次请求的结果；组织页把哪个组织传给组件 ──
(async () => {
  {
    const run = createLatestOnly();
    const applied: string[] = [];
    let releaseSlow: (v: string) => void = () => {};
    const slow = run(() => new Promise<string>((r) => { releaseSlow = r; }), (v) => applied.push(v));
    const fast = await run(async () => "第二次", (v) => applied.push(v));
    releaseSlow("第一次");
    const slowResult = await slow;
    ok(fast === "第二次" && slowResult === null && applied.join() === "第二次", "只认最后一次请求：后发的先回来就采用，先发的后回来丢掉、不调 apply", { applied, slowResult });
    const third = await run(async () => "第三次", (v) => applied.push(v));
    ok(third === "第三次" && applied.join() === "第二次,第三次", "之后的请求照常采用");
  }
  {
    const { default: Page } = await import("@/app/(main)/projects/intelligence/import-lead-aliases/page");
    const passed = async (orgId: unknown) => {
      const el = (await Page({ searchParams: Promise.resolve({ orgId } as { orgId?: string | string[] }) })) as unknown as { props: { title: string; children: { props: { orgIdFromQuery: string | null } } } };
      return { title: el.props.title, org: el.props.children.props.orgIdFromQuery };
    };
    const a = await passed("org_1"), b = await passed(["org_1", "org_2"]), c = await passed(undefined), d = await passed("  "), e = await passed(" org_9 ");
    ok(a.org === "org_1" && b.org === "org_1" && c.org === null && d.org === null && e.org === "org_9" && a.title === ORG_ALIAS_TEXT.shellTitle, "组织页把地址里的 orgId 传给组件：重复写时取第一个、没有或只有空白时为空（组件再用当前组织）", [a, b, c, d, e]);
  }
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  if (fail > 0) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
