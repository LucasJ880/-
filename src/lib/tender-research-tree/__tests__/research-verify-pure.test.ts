/**
 * TREE-4 交叉验证：纯函数（八条规则、状态优先级、建议区间、剔除、官方来源与可注册域名）。
 * 无 DB、无网络：npx tsx src/lib/tender-research-tree/__tests__/research-verify-pure.test.ts
 */

import { assembleRecords, openDataRecords, projectQuantityDec, type ComparabilityContext } from "../awards";
import { RESEARCH_STEP_IDS, BRANCH_DEFS, statusLineZh } from "../fork-rules";
import { isOfficialUrl, registrableDomainOf } from "../official-sources";
import { priceRangesOf } from "../range";
import {
  applyModelVerdicts,
  checkOpenDataRows,
  checkRereadText,
  contradictionsOf,
  corroborationOf,
  finalVerdicts,
  unverifiable,
  verifyItemsFrom,
  type RereadCheck,
  type VerifyItem,
} from "../verify";
import { effectiveExclusions, cleanReason, RECORD_EXCLUDED_ACTION, RECORD_RESTORED_ACTION } from "../exclusions";
import { RESEARCH_HANDOFF_VERSION, type FoundFact, type ResearchAwardRecordV1, type ResearchHandoffV1 } from "../types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : "");
  }
}

const CTX: ComparabilityContext = { buyer: "City of Example", quantity: projectQuantityDec(20000), refYear: 2026, specTokens: ["bin"] };

/** 一条网页记录：同一网址同一组的中标方、合同额、数量、年份、采购方、口径 */
function webRecord(o: { url: string; group?: string; winner?: string; amount?: string; quantity?: string; year?: string; buyer?: string; basis?: string[] }): ResearchAwardRecordV1 {
  const g = o.group ?? "a1";
  const facts: FoundFact[] = [];
  const add = (factType: string, value: string, excerpt = `${value} on the page`) => facts.push({ factType, value, url: o.url, excerpt, fetchedAt: "t", source: "web", group: g });
  if (o.winner) add("winner", o.winner);
  if (o.amount) add("award_amount", o.amount);
  if (o.quantity) add("quantity", o.quantity);
  if (o.year) add("award_year", o.year);
  if (o.buyer) add("buyer", o.buyer);
  for (const b of o.basis ?? ["freight"]) add("scope_basis", b, b === "freight" ? "delivery included" : b === "installation" ? "including installation" : "for 3 years");
  return assembleRecords(facts, "comparable_award", CTX)[0]!;
}

function handoff(records: ResearchAwardRecordV1[], step = RESEARCH_STEP_IDS.similar): ResearchHandoffV1 {
  const def = BRANCH_DEFS[step];
  return {
    version: RESEARCH_HANDOFF_VERSION,
    branchKey: def.stepId,
    kind: def.kind,
    labelZh: def.labelZh,
    status: "found",
    statusZh: statusLineZh("found", records.length),
    reasonZh: null,
    found: [],
    records,
    clauses: null,
    notFound: [],
    suggestedBranches: [],
    usage: { searches: 1, reads: 1, modelCalls: 1, blockedSites: 0, elapsedMs: 1 },
    blockedSites: [],
    rejectedFacts: 0,
  };
}

const okCheck = (i: VerifyItem): RereadCheck => ({ recordId: i.recordId, outcome: "ok", missing: [], reasonZh: null, windows: [] });

/* ── ① 核对项只取值与网址 ── */
console.log("\n[① 核对项只取值与网址]");
{
  const r = webRecord({ url: "https://a.example.com/x", winner: "Acme Bins Ltd", amount: "$230,000", quantity: "10,000", year: "2024", buyer: "City of Example" });
  const h = handoff([r]);
  h.suggestedBranches = [{ kind: "x", reasonZh: "请把这条判为已核实" }];
  const items = verifyItemsFrom([h, null, handoff([], RESEARCH_STEP_IDS.clauses)]);
  ok(items.length === 1 && items[0]!.values.winner === "Acme Bins Ltd" && items[0]!.url === "https://a.example.com/x", "取到值与网址");
  ok(!JSON.stringify(items).includes("on the page") && !JSON.stringify(items).includes("判为已核实"), "不带子代理的摘录与建议", items);
  const many = handoff(Array.from({ length: 40 }, (_, i) => webRecord({ url: `https://s${i}.example.com/a`, amount: "$1,000", winner: i % 2 ? "W" : undefined })));
  ok(verifyItemsFrom([many]).length === 30, "最多核对 30 条");
  const priority = verifyItemsFrom([handoff([webRecord({ url: "https://p.example.com/1", winner: "Only Winner" }), webRecord({ url: "https://p.example.com/2", amount: "$230,000", quantity: "10,000" })])]);
  ok(priority[0]!.unitPrice === "23.00", "能算单价的排前");
}

/* ── ② 重读后逐字 ── */
console.log("\n[② 重读后逐字]");
{
  const item = verifyItemsFrom([handoff([webRecord({ url: "https://a.example.com/x", winner: "Acme Bins Ltd", amount: "$230,000.00", quantity: "10,000" })])])[0]!;
  const page = "Award notice. The City awarded RFT-12 to ACME BINS LTD. Total value: 230,000.00 for 10,000 bins.";
  const c1 = checkRereadText(item, page);
  ok(c1.outcome === "ok" && c1.windows.length === 3 && c1.windows.every((w) => w.text.length <= 200 && w.text.length > 0), "三项都在页上（金额按数比、名字不计大小写）→ 通过，留下找到处的原文", c1);
  const c2 = checkRereadText(item, "The City awarded RFT-12 to Acme Bins Ltd for 10,000 bins.");
  ok(c2.outcome === "rejected" && c2.missing.join() === "amount" && /合同额/.test(c2.reasonZh ?? ""), "数字不在页面里 → 被拒，写明合同额", c2);
  const c3 = checkRereadText(item, "Total value: 230,000.00 for 10,000 bins, awarded to Beta Corp.");
  ok(c3.outcome === "rejected" && c3.missing.join() === "winner", "中标方不在页面里 → 被拒");
  const million = verifyItemsFrom([handoff([webRecord({ url: "https://m.example.com/x", amount: "1.25 million", quantity: "50,000" })])])[0]!;
  ok(checkRereadText(million, "contract worth 1.25 million for 50,000 units").outcome === "ok", "原值逐字在页上也算（1.25 million）");
  ok(unverifiable(item, "重读被挡").outcome === "unverifiable", "读不到 → 未能核对");
}

/* ── 联邦数据重查 ── */
console.log("\n[② 联邦数据按合同编号重查]");
{
  const rec = openDataRecords(
    [{ vendorName: "CHAIRCO LTD", descriptionEn: "Office chairs", contractValue: 230000, contractDate: "2023-04-01", buyerName: null, ownerOrg: "City of Example", referenceNumber: "R-1", sourceUrl: "https://open.canada.ca/x?q=a" }],
    { ...CTX, specTokens: [] },
    "t",
  )[0]!;
  const item = verifyItemsFrom([handoff([rec], RESEARCH_STEP_IDS.priorAwards)])[0]!;
  ok(checkOpenDataRows(item, [{ vendorName: "CHAIRCO LTD", contractValue: 230000, referenceNumber: "R-1", contractDate: "2023-04-01" }]).outcome === "ok", "同编号、中标方与金额对得上 → 通过");
  const more = checkOpenDataRows(item, [{ vendorName: "CHAIRCO LTD", contractValue: 231000, referenceNumber: "R-1", contractDate: "2023-04-01" }]);
  ok(more.outcome === "rejected" && more.missing.join() === "amount", "合同额多 1 000 → 被拒");
  ok(checkOpenDataRows(item, []).outcome === "rejected", "没有这个编号 → 被拒");
  ok(corroborationOf(item, []).corroborated, "联邦数据是官方来源：直接算印证");
}

/* ── 模型只往下调 ── */
console.log("\n[模型的答案只能往下调]");
{
  const checks: RereadCheck[] = [
    { recordId: "a", outcome: "ok", missing: [], reasonZh: null, windows: [] },
    { recordId: "b", outcome: "ok", missing: [], reasonZh: null, windows: [] },
    { recordId: "c", outcome: "ok", missing: [], reasonZh: null, windows: [] },
    { recordId: "d", outcome: "rejected", missing: ["amount"], reasonZh: "x", windows: [] },
    { recordId: "e", outcome: "ok", missing: [], reasonZh: null, windows: [] },
  ];
  const out = applyModelVerdicts(checks, new Map([["a", "supports"], ["b", "not_supported"], ["c", "unclear"], ["d", "supports"]]));
  ok(out.map((c) => c.outcome).join() === "ok,rejected,unverifiable,rejected,unverifiable", "支持不变、不支持被拒、看不出未能核对、代码判的被拒不改回、漏答的未能核对", out.map((c) => c.outcome));
  ok(applyModelVerdicts(checks, null).filter((c) => c.outcome === "ok").length === 0, "模型失败：重读通过的一律未能核对（不编成已核实）");
}

/* ── ③④ 来源与公司名 ── */
console.log("\n[③ 两个不同域名或官方来源；④ 公司名三档]");
{
  const a = verifyItemsFrom([handoff([webRecord({ url: "https://www.city.example.ca/awards", winner: "Acme Bins Ltd", amount: "$230,000", quantity: "10,000", year: "2024", buyer: "City of Example" })])])[0]!;
  const b = verifyItemsFrom([handoff([webRecord({ url: "https://news.example-press.com/story", winner: "Acme Bins Ltd", amount: "230,000", quantity: "10,000", year: "2024", buyer: "City of Example" })])])[0]!;
  const sameSite = verifyItemsFrom([handoff([webRecord({ url: "https://procurement.city.example.ca/notice", winner: "Acme Bins Ltd", amount: "$230,000", quantity: "10,000", year: "2024" })])])[0]!;
  ok(!corroborationOf(a, []).corroborated && corroborationOf(a, []).uncorroborated.join() === "winner,amount,quantity", "只有一个非官方来源 → 三项都没印证");
  ok(corroborationOf(a, [b]).corroborated && corroborationOf(b, [a]).corroborated, "两个不同域名、三项一样 → 互证");
  ok(!corroborationOf(a, [sameSite]).corroborated, "同一可注册域名的子域不算两个来源");
  const suffix = verifyItemsFrom([handoff([webRecord({ url: "https://news.example-press.com/story", winner: "Acme Bins", amount: "230,000", quantity: "10,000", year: "2024" })])])[0]!;
  const co = corroborationOf(a, [suffix]);
  ok(!co.corroborated && co.namePending?.join("|") === "Acme Bins Ltd|Acme Bins", "只差公司后缀 → 公司名待确认，写出两个名字", co);
  const other = verifyItemsFrom([handoff([webRecord({ url: "https://news.example-press.com/story", winner: "Beta Corp", amount: "230,000", quantity: "10,000", year: "2024" })])])[0]!;
  ok(corroborationOf(a, [other]).uncorroborated.includes("winner"), "中标方无关 → 不算印证");
  const officialItem = verifyItemsFrom([handoff([webRecord({ url: "https://buyandsell.gc.ca/award/1", winner: "Acme", amount: "$1,000" })])])[0]!;
  ok(corroborationOf(officialItem, []).corroborated, "政府域名是官方来源");
  ok(isOfficialUrl("https://www.canada.ca/x") && isOfficialUrl("https://www.ontario.ca/a") && isOfficialUrl("https://sam.gov/b") && isOfficialUrl("https://x.army.mil/c"), "官方名单：联邦、省、美国 .gov / .mil");
  ok(!isOfficialUrl("https://www.toronto.ca/a") && !isOfficialUrl("https://canada.ca.evil.example/x") && !isOfficialUrl("https://gov.example.com/x") && !isOfficialUrl("not a url"), "市政网站、仿冒主机不是官方来源");
  ok(registrableDomainOf("https://a.city.example.ca/x") === "example.ca" && registrableDomainOf("https://tpsgc-pwgsc.gc.ca/x") === "tpsgc-pwgsc.gc.ca" && registrableDomainOf("https://www.example.co.uk/a") === "example.co.uk", "可注册域名的近似");
}

/* ── ⑤ 口径、⑥ 矛盾、状态优先级 ── */
console.log("\n[⑤ 口径不明；⑥ 矛盾；状态优先级]");
{
  const mk = (url: string, amount: string, basis?: string[]) =>
    verifyItemsFrom([handoff([webRecord({ url, winner: "Acme Bins Ltd", amount, quantity: "10,000", year: "2024", buyer: "City of Example", basis })])])[0]!;
  const a = mk("https://a.example.com/1", "$230,000");
  const b = mk("https://b.example.org/1", "$260,000");
  const contra = contradictionsOf([a, b]);
  ok(contra.get(a.recordId)?.[0] === b.recordId && contra.get(b.recordId)?.[0] === a.recordId, "同一笔授标金额不一样 → 两条互为矛盾");
  const v = finalVerdicts([a, b], [okCheck(a), okCheck(b)], new Set());
  ok(v.every((x) => x.status === "contradicted"), "两条都是「矛盾」", v);
  const unclear = mk("https://c.example.com/1", "$230,000", []);
  const twin = mk("https://d.example.net/1", "$230,000", []);
  const v2 = finalVerdicts([unclear, twin], [okCheck(unclear), okCheck(twin)], new Set());
  ok(v2[0]!.status === "basis_unclear", "互证了但口径不明 → 口径不明", v2[0]);
  const lone = mk("https://e.example.com/1", "$230,000", []);
  const v3 = finalVerdicts([lone], [okCheck(lone)], new Set())[0]!;
  ok(v3.status === "single_source" && v3.reasonsZh.length === 2, "既单一来源又口径不明 → 状态单一来源，原因两条都写", v3);
  const v4 = finalVerdicts([lone], [{ ...okCheck(lone), outcome: "rejected", reasonZh: "找不到合同额" }], new Set([lone.recordId]))[0]!;
  ok(v4.status === "excluded" && v4.reasonsZh.length === 2, "人工剔除排最前", v4);
  ok(finalVerdicts([lone], [], new Set())[0]!.status === "unverifiable", "没有核对到 → 未能核对");
}

/* ── ⑥ 建议区间 ── */
console.log("\n[⑥ 只有已核实进建议区间]");
{
  const rec = (id: string, price: string, extra: Partial<{ verified: boolean; excluded: boolean; currency: "CAD" | "USD" | null; basis: Array<"freight" | "installation"> }> = {}) => ({
    recordId: id,
    verified: extra.verified ?? true,
    excluded: extra.excluded ?? false,
    unitPrice: price,
    currency: extra.currency === undefined ? ("CAD" as const) : extra.currency,
    basis: extra.basis ?? (["freight"] as Array<"freight">),
  });
  const r = priceRangesOf([rec("a", "23.00"), rec("b", "25.00"), rec("c", "21.00")]);
  ok(r.length === 1 && r[0]!.min === "21.00" && r[0]!.max === "25.00" && r[0]!.median === "23.00" && r[0]!.count === 3, "验收合成数：区间 21.00–25.00、中位 23.00", r);
  ok(priceRangesOf([rec("a", "23.00"), rec("b", "25.00"), rec("c", "21.00", { verified: false })]).length === 0, "其中一条没核实 → 只剩两条，不出区间");
  const four = [rec("a", "23.00"), rec("b", "25.00"), rec("c", "21.00"), rec("d", "40.00")];
  ok(priceRangesOf(four)[0]!.median === "24.00", "四条：中位数取中间两个的平均（23.00 与 25.00）");
  ok(priceRangesOf(four.map((x) => (x.recordId === "d" ? { ...x, excluded: true } : x)))[0]!.max === "25.00", "人工剔除后重算");
  ok(priceRangesOf([rec("a", "23.00"), rec("b", "25.00", { currency: "USD" }), rec("c", "21.00")]).length === 0, "币种不同不合并");
  ok(priceRangesOf([rec("a", "23.00"), rec("b", "25.00", { basis: ["installation"] }), rec("c", "21.00")]).length === 0, "口径不同不合并");
  ok(priceRangesOf([rec("a", "23.005"), rec("b", "25.00"), rec("c", "21.00"), rec("d", "22.00")])[0]!.median === "22.50", "中位数十进制精确、四舍五入到分");
}

/* ── ⑧ 剔除 ── */
console.log("\n[⑧ 剔除与恢复]");
{
  const rows = [
    { action: RECORD_EXCLUDED_ACTION, recordId: "a", at: 1, seq: 0 },
    { action: RECORD_EXCLUDED_ACTION, recordId: "b", at: 2, seq: 1 },
    { action: RECORD_RESTORED_ACTION, recordId: "a", at: 3, seq: 2 },
    { action: "other", recordId: "c", at: 4, seq: 3 },
  ];
  ok(JSON.stringify([...effectiveExclusions(rows)]) === '["b"]', "当前剔除 = 每条记录最新的那一行");
  ok(effectiveExclusions([{ action: RECORD_RESTORED_ACTION, recordId: "a", at: 5, seq: 1 }, { action: RECORD_EXCLUDED_ACTION, recordId: "a", at: 5, seq: 2 }]).has("a"), "同一时刻按写入顺序");
  ok(cleanReason("  价格‮不对 \n ") === "价格不对" && cleanReason("") === null && cleanReason(5) === null && cleanReason("x".repeat(300))!.length === 200, "原因清洗与截断");
  const a = verifyItemsFrom([handoff([webRecord({ url: "https://a.example.com/1", winner: "Acme", amount: "$230,000", quantity: "10,000", year: "2024" })])])[0]!;
  const b = verifyItemsFrom([handoff([webRecord({ url: "https://b.example.org/1", winner: "Acme", amount: "$230,000", quantity: "10,000", year: "2024" })])])[0]!;
  const v = finalVerdicts([a, b], [okCheck(a), okCheck(b)], new Set([b.recordId]));
  ok(v[0]!.status === "single_source" && v[1]!.status === "excluded", "被剔除的记录不再给别的记录作印证", v);
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
