/**
 * TREE-7 查不到金额就去申请公开：纯函数（触发判断、预填、辖区推断、去重键）。
 * 无 DB、无网络：npx tsx src/lib/tender-research-tree/__tests__/research-records-request-pure.test.ts
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RECORDS_REQUEST_BRANCH_KEYS,
  RECORDS_REQUEST_MAX_NUMBERS,
  RECORDS_REQUEST_MAX_NUMBER_CHARS,
  RECORDS_REQUEST_TEXT_ZH,
  candidateOf,
  isRecordsRequestBranchKey,
  jurisdictionOf,
  looksLikeInstrumentNumber,
  prefillDatesOf,
  prefillNumbersOf,
  provinceOfLocation,
  recordsRequestDraftKeyOf,
  recordsRequestPrefillOf,
  recordsRequestTriggersOf,
  recordsRequestUrlOf,
  triggerKindOf,
  type RecordsRequestCandidate,
  type RecordsRequestTrigger,
} from "../records-request";
import { BRANCH_STEP_IDS, RESEARCH_STEP_IDS } from "../fork-rules";
import type { ResearchAwardRecordV1 } from "../types";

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

const PRIOR = RESEARCH_STEP_IDS.priorAwards;
const FULL = RESEARCH_STEP_IDS.wave2Full;

const cand = (over: Partial<RecordsRequestCandidate>): RecordsRequestCandidate => ({
  recordId: "r0",
  source: "web",
  url: "https://www.example-city.ca/awards",
  referenceNumber: null,
  priorTender: null,
  winner: null,
  buyer: null,
  amount: null,
  year: null,
  status: "not_checked",
  excluded: false,
  ...over,
});
const trig = (c: RecordsRequestCandidate): RecordsRequestTrigger => ({ candidate: c, kind: triggerKindOf(c)! });
const project = (over: Partial<{ name: string | null; clientOrganization: string | null; location: string | null }> = {}) => ({
  name: "Ergonomic Chairs 2026",
  clientOrganization: "City of Example",
  location: null,
  ...over,
});

/* ── 两种触发 ── */
console.log("\n[两种触发]");
{
  const acme = cand({ recordId: "a", winner: "Acme", year: 2021 });
  const prior = cand({ recordId: "b", priorTender: "RFT-2021-07" });
  const ref = cand({ recordId: "c", source: "open_data", referenceNumber: "W1234-21ABCD" });
  ok(triggerKindOf(acme) === "winner_no_amount", "有中标方、没有金额 → 触发（查到中标方、没查到金额）");
  ok(triggerKindOf(prior) === "known_prior_no_result", "有上一期编号、没有中标方与金额 → 触发（知道有上一期合同、没查到结果）");
  ok(triggerKindOf(ref) === "known_prior_no_result", "联邦数据的合同编号也算编号");
  const t = recordsRequestTriggersOf(PRIOR, [acme, prior]);
  ok(t.length === 2 && t[0]!.kind === "winner_no_amount" && t[1]!.kind === "known_prior_no_result", "往期同标一支：两条都触发", t);
  ok(triggerKindOf(cand({ winner: "Acme", priorTender: "RFT-1" })) === "winner_no_amount", "既有中标方又有编号、没有金额 → 按「查到中标方」算");
  for (const status of ["not_checked", "single_source", "contradicted", "unverifiable", "name_pending", "basis_unclear", "verified"]) {
    ok(triggerKindOf(cand({ winner: "Acme", status })) === "winner_no_amount", `核对状态「${status}」不挡触发（只排除剔除与被拒）`);
  }
  ok(recordsRequestTriggersOf(PRIOR, [acme, acme]).length === 1, "同一条记录只算一次");
}

/* ── 不触发 ── */
console.log("\n[不触发]");
{
  const shape = cand({ recordId: "x", winner: "Acme" });
  ok(triggerKindOf({ ...shape, excluded: true }) === null, "被人工剔除 → 不触发");
  ok(triggerKindOf({ ...shape, status: "excluded" }) === null, "核对状态是人工剔除 → 不触发");
  ok(triggerKindOf({ ...shape, status: "rejected" }) === null, "被拒 → 不触发");
  ok(triggerKindOf({ ...shape, amount: "230000.00" }) === null, "有合同额 → 不触发");
  ok(triggerKindOf(cand({ priorTender: "RFT-1", amount: "1000.00" })) === null, "有编号也有合同额 → 不触发");
  ok(triggerKindOf(cand({ buyer: "City of Example", year: 2021 })) === null, "既没有中标方也没有编号 → 不触发");
  ok(recordsRequestTriggersOf(FULL, [shape]).length === 0, "补查一支（同类项目（补查），找的是别家的合同）不触发");
  for (const key of BRANCH_STEP_IDS.filter((k) => k !== PRIOR)) {
    ok(recordsRequestTriggersOf(key, [shape]).length === 0, `「${key}」一支不触发（同类项目初查 / 补查 / 放宽、条款）`);
  }
  ok(recordsRequestTriggersOf(RESEARCH_STEP_IDS.verify, [shape]).length === 0 && recordsRequestTriggersOf("nonsense", [shape]).length === 0, "核对一行与不认识的支不触发");
  ok(JSON.stringify(RECORDS_REQUEST_BRANCH_KEYS) === JSON.stringify([PRIOR]) && isRecordsRequestBranchKey(PRIOR) && !isRecordsRequestBranchKey(FULL) && !isRecordsRequestBranchKey(RESEARCH_STEP_IDS.similar) && !isRecordsRequestBranchKey(undefined), "只有往期同标一支");
}

/* ── 记录 → 候选 ── */
console.log("\n[记录 → 候选]");
{
  const rec = {
    recordId: "r1",
    kind: "prior_award",
    source: "web",
    url: "https://www.ontario.ca/awards",
    fetchedAt: "2026-11-23T00:00:00.000Z",
    referenceNumber: null,
    fields: { winner: { value: "  Acme​  Bins\u0007 Ltd ", excerpt: "x" }, priorTender: { value: "RFT-2021-07", excerpt: "x" }, buyer: { value: "Ministry of X", excerpt: "x" } },
    basisEvidence: [],
    amount: null,
    quantity: null,
    year: 2021,
    currency: null,
    currencyBasis: "unknown",
    basis: [],
    unitPrice: null,
    comparability: { sameBuyer: "unknown", sameSpec: "unknown", quantityInRange: "unknown", recent: "unknown", score: 0 },
  } as unknown as ResearchAwardRecordV1;
  const c = candidateOf(rec, { status: "single_source", excluded: false });
  ok(c.winner === "Acme Bins Ltd" && c.priorTender === "RFT-2021-07" && c.buyer === "Ministry of X" && c.year === 2021 && c.amount === null && c.status === "single_source", "取中标方、往期标名、采购方、年份、合同额与核对状态（外来文字去掉控制字符）", c);
  const broken = candidateOf({ ...rec, fields: null, year: 3000, amount: "  " } as unknown as ResearchAwardRecordV1, { status: "not_checked", excluded: true });
  ok(broken.winner === null && broken.year === null && broken.amount === null && broken.excluded === true, "字段形状不对、年份不像年份：按没有处理，不出错", broken);
}

/* ── 预填 ── */
console.log("\n[预填]");
{
  // 规格「预填」：两条触发记录分别是 2021 与 2022 年、编号相同写法不同，网址一个是 ontario.ca
  const a = cand({ recordId: "a", winner: "Acme Bins Ltd", year: 2021, priorTender: "RFT-2021-07", url: "https://www.ontario.ca/page/awards-2021" });
  const b = cand({ recordId: "b", year: 2022, priorTender: "rft 2021 07", url: "https://news.example.com/b" });
  const p = recordsRequestPrefillOf(project({ location: null }), recordsRequestTriggersOf(PRIOR, [a, b]));
  ok(p.instrumentNumbers.length === 1 && p.instrumentNumbers[0] === "RFT-2021-07", "编号相同写法不同：只有一个（按采购记录申请的编号归一）", p.instrumentNumbers);
  ok(p.startDate === "2021-01-01" && p.endDate === "2022-12-31", "起止日期 2021-01-01 ～ 2022-12-31", p);
  ok(p.jurisdiction === "CA-ON" && p.jurisdictionRecognized && p.jurisdictionZh === "安大略省", "辖区是安大略", p);
  ok(p.recipientInstitution === "City of Example", "采购方先取项目的采购方");
  ok(p.title === "Ergonomic Chairs 2026" && p.purposeZh === "核对往期同类合同的中标金额（来自调研树）", "标题用项目名；用途句固定");
  ok(p.gapsZh === "Acme Bins Ltd 2021 年：查到中标方、没查到金额；编号 rft 2021 07：知道有上一期合同、没查到结果", "缺口句列出每条触发记录", p.gapsZh);
  ok(JSON.stringify(p.recordIds) === JSON.stringify(["a", "b"]), "触发记录号");

  const both = recordsRequestPrefillOf(project({ clientOrganization: "City of Example" }), [trig(cand({ winner: "Acme", buyer: "Region of Example" }))]);
  ok(both.recipientInstitution === "City of Example", "项目与记录都有采购方：取项目的", both.recipientInstitution);
  const fromRecord = recordsRequestPrefillOf(project({ clientOrganization: "  " }), [trig(cand({ winner: "Acme", buyer: "Region of Example" }))]);
  ok(fromRecord.recipientInstitution === "Region of Example", "项目没有采购方：取触发记录的采购方");
  const none = recordsRequestPrefillOf(project({ clientOrganization: null }), [trig(cand({ winner: "Acme" }))]);
  ok(none.recipientInstitution === null, "都没有：不填（申请卡正文留方括号）");
  ok(none.startDate === null && none.endDate === null, "没有年份：起止日期都不填");
  ok(recordsRequestPrefillOf(project({ name: "   " }), [trig(cand({ winner: "Acme" }))]).title === null, "项目名是空的：标题不填（采购记录申请自己起名）");

  const many = Array.from({ length: 8 }, (_, i) => trig(cand({ recordId: `m${i}`, source: "open_data", referenceNumber: `W8486-2${i}-0001`, priorTender: i === 0 ? "W8486-20-0001" : null })));
  const nums = prefillNumbersOf(many);
  ok(nums.length === RECORDS_REQUEST_MAX_NUMBERS && RECORDS_REQUEST_MAX_NUMBERS === 5, "编号最多 5 个", nums);
  ok(nums[0] === "W8486-20-0001" && nums[1] === "W8486-21-0001", "先合同编号、再上一期招标编号，同号只留一个", nums);
  ok(prefillNumbersOf([trig(cand({ winner: "Acme", priorTender: "  " }))]).length === 0, "没有编号：空（申请卡正文留方括号）");
  ok(prefillDatesOf([trig(cand({ winner: "A", year: 2023 })), trig(cand({ winner: "B" })), trig(cand({ winner: "C", year: 2019 }))]).startDate === "2019-01-01" && prefillDatesOf([trig(cand({ winner: "A", year: 2023 })), trig(cand({ winner: "C", year: 2019 }))]).endDate === "2023-12-31", "有的有年份、有的没有：只看有年份的，最早一年到最晚一年");

  // 预填只用项目名、采购方、所在地：给了别的字段也不出现
  const leaky = { ...project(), estimatedValue: 987654, ourBidPrice: 876543, targetMargin: 0.31 } as unknown as Parameters<typeof recordsRequestPrefillOf>[0];
  const s = JSON.stringify(recordsRequestPrefillOf(leaky, [trig(cand({ winner: "Acme", year: 2021 }))]));
  ok(!/987654|876543|0\.31/.test(s), "预填里没有我方报价、项目估值与毛利", s);
  const twice = recordsRequestPrefillOf(project({ location: "Ottawa, ON" }), recordsRequestTriggersOf(PRIOR, [a, b]));
  ok(JSON.stringify(twice) === JSON.stringify(recordsRequestPrefillOf(project({ location: "Ottawa, ON" }), recordsRequestTriggersOf(PRIOR, [a, b]))), "同样的输入同样的预填（确定性）");
}

/* ── 像编号的才进编号；往期标名是标题的写进缺口句 ── */
console.log("\n[像编号的才进编号]");
{
  const table: Array<[string, boolean]> = [
    ["RFT-2021-07", true],
    ["rft 2021 07", true],
    ["W8486-207001/001/ZF", true],
    ["Tender No. 2021-07", true],
    ["PW-21-00912345", true],
    ["2021", true],
    ["Supply of Office Chairs 2021", false],
    ["Supply and Delivery of Ergonomic Chairs", false],
    ["Office Chairs", false],
    ["Lot A", false],
    ["办公椅 2021", false],
    ["A".repeat(RECORDS_REQUEST_MAX_NUMBER_CHARS - 1) + "1", true],
    ["A".repeat(RECORDS_REQUEST_MAX_NUMBER_CHARS) + "1", false],
    ["", false],
  ];
  for (const [raw, want] of table) ok(looksLikeInstrumentNumber(raw) === want, `「${raw.length > 30 ? `${raw.slice(0, 12)}…（${raw.length} 字）` : raw}」${want ? "像" : "不像"}编号`);
  ok(RECORDS_REQUEST_MAX_NUMBER_CHARS === 40, "编号最长 40 字");

  const title = "Supply of Office Chairs 2021";
  const pj = project({ location: "Toronto, ON" }); // 认得出辖区，缺口里不多那一句
  const w = trig(cand({ recordId: "w", winner: "Acme", year: 2021, priorTender: title }));
  const pw = recordsRequestPrefillOf(pj, [w]);
  ok(pw.instrumentNumbers.length === 0, "中标方那条的往期标名是标题：不进编号", pw.instrumentNumbers);
  ok(pw.gapsZh === `Acme 2021 年：查到中标方、没查到金额；往期招标：${title}`, "标题另起一句「往期招标：〈标题〉」", pw.gapsZh);
  const t = trig(cand({ recordId: "t", priorTender: title }));
  ok(t.kind === "known_prior_no_result", "只有往期标名（标题）也算「知道有上一期合同」");
  const pt = recordsRequestPrefillOf(pj, [t]);
  ok(pt.instrumentNumbers.length === 0 && pt.gapsZh === `往期招标：${title}（知道有上一期合同、没查到结果）`, "只有标题：编号为空，缺口句写标题", pt);
  const mixed = recordsRequestPrefillOf(pj, [trig(cand({ recordId: "m", source: "open_data", referenceNumber: "W8486-207001/001/ZF", priorTender: title })), t]);
  ok(
    JSON.stringify(mixed.instrumentNumbers) === JSON.stringify(["W8486-207001/001/ZF"]) &&
      mixed.gapsZh === `编号 W8486-207001/001/ZF：知道有上一期合同、没查到结果；往期招标：${title}；往期招标：${title}（知道有上一期合同、没查到结果）`,
    "合同编号进编号、标题写进缺口句",
    mixed,
  );
  const long = "A".repeat(RECORDS_REQUEST_MAX_NUMBER_CHARS) + "1";
  const pl = recordsRequestPrefillOf(pj, [trig(cand({ recordId: "l", priorTender: long }))]);
  ok(pl.instrumentNumbers.length === 0 && pl.gapsZh.includes(`往期招标：${long}`), "超过 40 字：不进编号，写进缺口句");
  const dup = recordsRequestPrefillOf(pj, [trig(cand({ recordId: "d1", winner: "Acme", priorTender: title })), trig(cand({ recordId: "d2", winner: "Beta", priorTender: title }))]);
  ok((dup.gapsZh.match(/往期招标：/g) ?? []).length === 1, "同一个标题只写一次", dup.gapsZh);
}

/* ── 辖区推断表 ── */
console.log("\n[辖区推断表]");
{
  const at = (url: string, over: Partial<RecordsRequestCandidate> = {}) => trig(cand({ winner: "Acme", url, ...over }));
  const table: Array<[string, RecordsRequestTrigger[], string | null, string]> = [
    ["联邦数据记录", [at("https://open.canada.ca/data/x", { source: "open_data" })], null, "CA-FED"],
    ["canada.ca", [at("https://www.canada.ca/en/x")], "Toronto, ON", "CA-FED"],
    ["gc.ca 的子域", [at("https://buyandsell.gc.ca/award/1")], null, "CA-FED"],
    ["联邦数据与省政府网址都有：联邦优先", [at("https://www.ontario.ca/x"), at("https://x.example/y", { source: "open_data" })], null, "CA-FED"],
    ["ontario.ca", [at("https://www.ontario.ca/x")], null, "CA-ON"],
    ["gov.on.ca", [at("https://www.doingbusiness.mgs.gov.on.ca/x")], null, "CA-ON"],
    ["gov.bc.ca 的子域", [at("https://www2.gov.bc.ca/x")], null, "CA-BC"],
    ["gov.mb.ca", [at("https://www.gov.mb.ca/x")], null, "CA-MB"],
    ["quebec.ca", [at("https://www.quebec.ca/x")], null, "CA-QC"],
    ["gouv.qc.ca", [at("https://www.seao.gouv.qc.ca/x")], null, "CA-QC"],
    ["alberta.ca", [at("https://www.alberta.ca/x")], null, "CA-AB"],
    ["saskatchewan.ca", [at("https://www.saskatchewan.ca/x")], null, "CA-SK"],
    ["gov.sk.ca", [at("https://sasktenders.gov.sk.ca/x")], null, "CA-SK"],
    ["省政府网址优先于项目所在地", [at("https://www.alberta.ca/x")], "Toronto, ON", "CA-AB"],
    ["两个省的政府网址：认不出（不猜）", [at("https://www.ontario.ca/x"), at("https://www2.gov.bc.ca/y")], "Toronto, ON", "OTHER"],
    ["长得像的假域名不算", [at("https://ontario.ca.example.com/x"), at("https://notontario.ca/x")], null, "OTHER"],
    ["市政网站：按项目所在地（缩写）", [at("https://www.toronto.ca/x")], "Toronto, ON, Canada", "CA-ON"],
    ["市政网站：按项目所在地（全名）", [at("https://www.vancouver.ca/x")], "Vancouver, British Columbia", "CA-BC"],
    ["B.C. 写法", [at("https://x.example/y")], "Victoria, B.C.", "CA-BC"],
    ["法文写法", [at("https://x.example/y")], "Montréal (Québec)", "CA-QC"],
    ["中文写法", [at("https://x.example/y")], "加拿大魁北克省蒙特利尔", "CA-QC"],
    ["Manitoba", [at("https://x.example/y")], "Winnipeg, Manitoba", "CA-MB"],
    ["AB", [at("https://x.example/y")], "Calgary AB", "CA-AB"],
    ["SK", [at("https://x.example/y")], "Regina, SK", "CA-SK"],
    ["小写的 on 不是安大略", [at("https://x.example/y")], "Niagara on the lake", "OTHER"],
    ["所在地写了两个省：认不出", [at("https://x.example/y")], "Ottawa, ON / Gatineau, QC", "OTHER"],
    ["所在地没写省份：认不出", [at("https://www.example-city.ca/x")], "Springfield", "OTHER"],
    ["所在地为空：认不出", [at("https://www.example-city.ca/x")], null, "OTHER"],
    ["别的省政府网址（新不伦瑞克，没有模板）：按认不出处理", [at("https://www2.gnb.ca/x")], null, "OTHER"],
    ["美国政府网址不算联邦", [at("https://www.gsa.gov/x")], null, "OTHER"],
    ["网址读不出：按项目所在地", [at("not a url")], "Edmonton, Alberta", "CA-AB"],
  ];
  for (const [name, triggers, location, want] of table) {
    const got = jurisdictionOf(triggers, location);
    ok(got.jurisdiction === want && got.recognized === (want !== "OTHER"), `${name} → ${want}`, got);
  }
  ok(provinceOfLocation("ABC Street, Toronto") === null, "缩写要整词：ABC 里的 AB、BC 不算");

  // 规格「认不出辖区」：记录的网址是市政网站、项目所在地没写省份
  const p = recordsRequestPrefillOf(project({ location: "Springfield" }), [at("https://www.example-city.ca/awards")]);
  ok(p.jurisdiction === "OTHER" && !p.jurisdictionRecognized && p.jurisdictionZh === "其他", "辖区是「其他」", p);
  ok(p.gapsZh.endsWith(RECORDS_REQUEST_TEXT_ZH.jurisdictionUnknown) && p.gapsZh.includes("请在申请卡里选"), "缺口里写明请在申请卡里选", p.gapsZh);
  const known = recordsRequestPrefillOf(project({ location: "Toronto, ON" }), [at("https://www.example-city.ca/awards")]);
  ok(!known.gapsZh.includes(RECORDS_REQUEST_TEXT_ZH.jurisdictionUnknown), "认出来了不写这句");
}

/* ── 去重键与地址 ── */
console.log("\n[去重键与地址]");
{
  ok(recordsRequestDraftKeyOf("job123", PRIOR) === "research:job123:research_prior_awards", "去重键 research:<调研 Job 号>:<支>");
  ok(recordsRequestDraftKeyOf("job123", PRIOR) !== recordsRequestDraftKeyOf("job124", PRIOR), "不同的树不同的键");
  ok(recordsRequestUrlOf("req_1") === "/projects/intelligence/records/req_1" && recordsRequestUrlOf("a/b?c") === "/projects/intelligence/records/a%2Fb%3Fc", "申请卡的地址（号按网址编码）");
}

/* ── 不调模型、不读库 ── */
console.log("\n[不调模型、不读库]");
{
  const src = readFileSync(join(process.cwd(), "src/lib/tender-research-tree/records-request.ts"), "utf8");
  const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  ok(
    imports.every((m) => ["@/lib/procurement-records/identity", "./fork-rules", "./official-sources", "./types"].includes(m!)),
    "纯函数模块只引编号归一、分支定义、网址主机与类型（不引数据库、模型与网络）",
    imports,
  );
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
