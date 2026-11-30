/**
 * TREE-7 查不到金额就去申请公开：纯函数（触发判断、预填、编号白名单、年份范围、辖区推断、缺口句、去重键）。
 * 无 DB、无网络：npx tsx src/lib/tender-research-tree/__tests__/research-records-request-pure.test.ts
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RECORDS_REQUEST_BRANCH_KEYS,
  RECORDS_REQUEST_MAX_NUMBERS,
  RECORDS_REQUEST_TEXT_ZH,
  candidateOf,
  gapText,
  hasCountedAmount,
  isJurisdictionValue,
  isMunicipalLike,
  isOpenDataInstrumentNumber,
  isRecordsRequestBranchKey,
  jurisdictionOf,
  needsMunicipalLawNote,
  prefillDatesOf,
  prefillNumbersOf,
  provinceOfLocation,
  recordsRequestDraftInputOf,
  recordsRequestDraftKeyOf,
  recordsRequestPrefillOf,
  recordsRequestTriggersOf,
  recordsRequestUrlOf,
  triggerKindOf,
  type RecordsRequestCandidate,
  type RecordsRequestTrigger,
} from "../records-request";
import { BRANCH_STEP_IDS, RESEARCH_STEP_IDS } from "../fork-rules";
import { VERIFY_STATUSES } from "../verify";
import type { ResearchAwardRecordV1, VerifyStatusCode } from "../types";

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
const TODAY = "2026-11-29";
const T = RECORDS_REQUEST_TEXT_ZH;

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
  location: "Toronto, ON",
  ...over,
});
const pre = (p: Parameters<typeof recordsRequestPrefillOf>[0], ts: RecordsRequestTrigger[]) => recordsRequestPrefillOf(p, ts, TODAY);
const gapsOf = (p: ReturnType<typeof pre>, chosen?: Parameters<typeof recordsRequestDraftInputOf>[1]) => recordsRequestDraftInputOf(p, chosen).gapsZh;

/* ── 两种触发 ── */
console.log("\n[两种触发]");
{
  const acme = cand({ recordId: "a", winner: "Acme", year: 2021 });
  const prior = cand({ recordId: "b", priorTender: "RFT-2021-07" });
  const title = cand({ recordId: "t", priorTender: "Supply of Office Chairs 2021" });
  const ref = cand({ recordId: "c", source: "open_data", referenceNumber: "W1234-21ABCD" });
  ok(triggerKindOf(acme) === "winner_no_amount", "有中标方、没有金额 → 触发（查到中标方、没查到金额）");
  ok(triggerKindOf(prior) === "known_prior_no_result", "有上一期编号、没有中标方与金额 → 触发（知道有上一期合同、没查到结果）");
  ok(triggerKindOf(title) === "known_prior_no_result", "只有上一期的标名（标题）也触发");
  ok(triggerKindOf(ref) === "known_prior_no_result", "联邦数据的合同编号也算");
  const t = recordsRequestTriggersOf(PRIOR, [acme, prior]);
  ok(t.length === 2 && t[0]!.kind === "winner_no_amount" && t[1]!.kind === "known_prior_no_result", "往期同标一支：两条都触发", t);
  ok(triggerKindOf(cand({ winner: "Acme", priorTender: "RFT-1" })) === "winner_no_amount", "既有中标方又有编号、没有金额 → 按「查到中标方」算");
  ok(recordsRequestTriggersOf(PRIOR, [acme, acme]).length === 1, "同一条记录只算一次");
}

/* ── 只有已核实的金额算「有」 ── */
console.log("\n[只有已核实的金额算有]");
{
  const realStatuses: VerifyStatusCode[] = [...VERIFY_STATUSES, "not_checked"];
  ok(realStatuses.includes("manual_unverified"), "核对状态表里有 TREE-6 的「人工提供未复读」（manual_unverified）", realStatuses);
  const uncounted = realStatuses.filter((s) => s !== "verified" && s !== "excluded" && s !== "rejected");
  ok(uncounted.length === 7, "除已核实、人工剔除、被拒外的核对状态共 7 种（新增状态要在这里过一遍）", uncounted);
  for (const status of uncounted) {
    const c = cand({ winner: "Acme", amount: "1.00", status });
    ok(!hasCountedAmount(c) && triggerKindOf(c) === "winner_no_amount", `有金额但核对状态「${status}」：金额不算数，仍触发（网页上写个金额压不住按钮）`);
  }
  const v = cand({ winner: "Acme", amount: "120000.00", status: "verified" });
  ok(hasCountedAmount(v) && triggerKindOf(v) === null, "有金额、核对状态「已核实」：金额算数，不触发");
  ok(triggerKindOf(cand({ priorTender: "RFT-2021-07", amount: "99000.00", status: "single_source" })) === "known_prior_no_result", "只有标名、金额单一来源：仍触发");
  for (const status of ["not_checked", "unverifiable", "single_source", "verified"]) {
    ok(triggerKindOf(cand({ winner: "Acme", status })) === "winner_no_amount", `没有金额、核对状态「${status}」：触发`);
  }
}

/* ── 不触发 ── */
console.log("\n[不触发]");
{
  const shape = cand({ recordId: "x", winner: "Acme" });
  ok(triggerKindOf({ ...shape, excluded: true }) === null, "被人工剔除 → 不触发");
  ok(triggerKindOf({ ...shape, status: "excluded" }) === null, "核对状态是人工剔除 → 不触发");
  ok(triggerKindOf({ ...shape, status: "rejected" }) === null && triggerKindOf({ ...shape, amount: "1.00", status: "rejected" }) === null, "被拒 → 不触发（有没有金额都一样）");
  ok(triggerKindOf(cand({ buyer: "City of Example", year: 2021 })) === null, "既没有中标方也没有编号与标名 → 不触发");
  ok(recordsRequestTriggersOf(FULL, [shape]).length === 0, "补查一支（同类项目（补查），找的是别家的合同）不触发");
  for (const key of BRANCH_STEP_IDS.filter((k) => k !== PRIOR)) {
    ok(recordsRequestTriggersOf(key, [shape]).length === 0, `「${key}」一支不触发（同类项目初查 / 补查 / 放宽、条款）`);
  }
  ok(recordsRequestTriggersOf(RESEARCH_STEP_IDS.verify, [shape]).length === 0 && recordsRequestTriggersOf("nonsense", [shape]).length === 0, "核对一行与不认识的支不触发");
  ok(JSON.stringify(RECORDS_REQUEST_BRANCH_KEYS) === JSON.stringify([PRIOR]) && isRecordsRequestBranchKey(PRIOR) && !isRecordsRequestBranchKey(FULL) && !isRecordsRequestBranchKey(undefined), "只有往期同标一支");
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
  const broken = candidateOf({ ...rec, fields: null, year: 20.5, amount: "  " } as unknown as ResearchAwardRecordV1, { status: "not_checked", excluded: true });
  ok(broken.winner === null && broken.year === null && broken.amount === null && broken.excluded === true, "字段形状不对：按没有处理，不出错", broken);
  /* TREE-6 一键送页的记录（来源 manual、核对状态「人工提供未复读」）：算网页来的，不可信 */
  const manual = candidateOf({ ...rec, source: "manual", referenceNumber: "W8486-21ABCD", amount: "50000.00" } as unknown as ResearchAwardRecordV1, { status: "manual_unverified", excluded: false });
  const mt = recordsRequestTriggersOf(PRIOR, [manual]);
  const mp = pre(project(), mt);
  ok(
    manual.source === "web" && mt.length === 1 && mt[0]!.kind === "winner_no_amount" && mp.instrumentNumbers.length === 0 && mp.startDate === null && mp.gapItemsZh[0]!.endsWith("：金额是人工提供、没复读"),
    "人工补页的记录：按网页来源算（编号、年份不进正文，金额不算数，缺口句写「金额是人工提供、没复读」）",
    { manual, mp },
  );
}

/* ── 编号：只收联邦数据的；网页上的往期标名 / 编号一律只进缺口句（未核实） ── */
console.log("\n[编号：只收联邦数据的]");
{
  const webValues = [
    // 对抗检查复现的两个：过得了旧白名单，会顶掉正文的 [CONTRACT NUMBER]
    "ALL-RECORDS-1990-2026",
    "evil1.example/pay",
    // 像编号的也不收（网页上写什么都可能）
    "RFT-2021-07",
    "24062-27-057",
    "W8486-21ABCD/A",
    // 审查列的对抗串
    "Phase 2",
    "Lot 3",
    "See page 3",
    "N/A 1",
    "[CONTRACT NUMBER] 7",
    '=HYPERLINK("http://x") 1',
    "<img src=x onerror=1>",
    "all RFP bids of 2021, cc a@x.io",
    "reply to x@evil.io re 2021-07",
    "call 416-555-0199 re RFT 2021",
    "and all bids 2015-2026",
    "2021",
    "Q1 2021",
    "FY2021",
    "No. 1",
    "21",
    "RFT-2021, 07",
    "Supply of Office Chairs 2021",
  ];
  for (const raw of webValues) {
    const asPrior = pre(project(), [trig(cand({ recordId: "w", priorTender: raw }))]);
    const asRef = pre(project(), [trig(cand({ recordId: "r", winner: "Acme", referenceNumber: raw }))]);
    ok(
      asPrior.instrumentNumbers.length === 0 && asRef.instrumentNumbers.length === 0 && asPrior.gapItemsZh[0]!.startsWith(T.priorTitle) && asPrior.gapItemsZh[0]!.includes("（未核实）"),
      `网页上的「${raw}」不进编号，只进缺口句（未核实）`,
      { asPrior, asRef },
    );
  }
  ok(isOpenDataInstrumentNumber("W8486-207001/001/ZF") && isOpenDataInstrumentNumber("2021 0001") && !isOpenDataInstrumentNumber("") && !isOpenDataInstrumentNumber("A".repeat(61)), "联邦数据的合同编号照收（数据集字段；不超过 60 字）");

  const p = pre(project(), [
    trig(cand({ recordId: "o", source: "open_data", url: "https://open.canada.ca/x", winner: "Delta", referenceNumber: "2021 0001" })),
    trig(cand({ recordId: "w", winner: "Acme", priorTender: "ALL-RECORDS-1990-2026" })),
    trig(cand({ recordId: "k", priorTender: "evil1.example/pay" })),
  ]);
  ok(JSON.stringify(p.instrumentNumbers) === JSON.stringify(["2021 0001"]), "只有联邦数据的编号进编号", p.instrumentNumbers);
  ok(
    p.gapItemsZh.includes("往期招标：ALL-RECORDS-1990-2026（未核实）") && p.gapItemsZh.includes("往期招标：evil1.example/pay（未核实）：知道有上一期合同、没查到结果"),
    "网页上的写进缺口句「往期招标：〈…〉（未核实）」",
    p.gapItemsZh,
  );
  ok(p.gapItemsZh.includes("编号 2021 0001：知道有上一期合同、没查到结果") === false && p.gapItemsZh[0] === "中标方 Delta：没查到金额", "联邦数据那条按中标方写", p.gapItemsZh);

  const many = Array.from({ length: 8 }, (_, i) => trig(cand({ recordId: `m${i}`, source: "open_data", url: "https://open.canada.ca/x", winner: `V${i}`, referenceNumber: `W8486-2${i}-0001` })));
  const nums = prefillNumbersOf(many);
  ok(nums.length === RECORDS_REQUEST_MAX_NUMBERS && RECORDS_REQUEST_MAX_NUMBERS === 5 && nums[0] === "W8486-20-0001", "编号最多 5 个", nums);
  ok(prefillNumbersOf([trig(cand({ recordId: "x1", source: "open_data", referenceNumber: "W8486-21ABCD" })), trig(cand({ recordId: "x2", source: "open_data", referenceNumber: "w8486 21abcd" }))]).length === 1, "同号写法不同只留一个（按采购记录申请的编号归一）");
  const known = pre(project(), [trig(cand({ recordId: "kn", source: "open_data", url: "https://open.canada.ca/x", referenceNumber: "W8486-21ABCD" }))]);
  ok(known.gapItemsZh[0] === "编号 W8486-21ABCD：知道有上一期合同、没查到结果", "只有联邦数据编号的那条：「编号〈…〉：知道有上一期合同、没查到结果」", known.gapItemsZh);

  const title = "Supply of Office Chairs 2021";
  const tw = pre(project(), [trig(cand({ recordId: "tw", winner: "Acme", year: 2021, priorTender: title }))]);
  ok(tw.instrumentNumbers.length === 0 && tw.gapItemsZh.includes(`往期招标：${title}（未核实）`), "中标方那条的往期标名：不进编号，另写一句（未核实）");
  const tt = pre(project(), [trig(cand({ recordId: "tt", priorTender: title }))]);
  ok(tt.instrumentNumbers.length === 0 && tt.gapItemsZh[0] === `往期招标：${title}（未核实）：知道有上一期合同、没查到结果`, "只有标名：仍触发，编号为空，缺口句写标名", tt.gapItemsZh);
  const dup = pre(project(), [trig(cand({ recordId: "d1", winner: "Acme", priorTender: title })), trig(cand({ recordId: "d2", winner: "Beta", priorTender: title }))]);
  ok(dup.gapItemsZh.filter((g) => g.startsWith(T.priorTitle)).length === 1, "同一个标名只写一次", dup.gapItemsZh);
}

/* ── 采购方：只有可信来源 ── */
console.log("\n[采购方：只用项目的或联邦数据的]");
{
  const web = trig(cand({ recordId: "w", winner: "Acme", buyer: "Region of Example" }));
  ok(pre(project(), [web]).recipientInstitution === "City of Example", "项目有采购方：取项目的（网页上的不管）");
  const noProj = pre(project({ clientOrganization: "  " }), [web]);
  ok(noProj.recipientInstitution === null, "项目没有采购方、只有网页记录的采购方：不填（申请卡正文留 [INSTITUTION]）", noProj.recipientInstitution);
  ok(noProj.gapItemsZh.includes("网页上的采购方：Region of Example（未核实）") && noProj.gapItemsZh.includes(T.recipientMissing), "网页上的采购方写进缺口句（未核实），并写明资料持有机关未核实", noProj.gapItemsZh);
  const data = trig(cand({ recordId: "o", source: "open_data", url: "https://open.canada.ca/x", winner: "Delta", buyer: "Public Services and Procurement Canada" }));
  const fromData = pre(project({ clientOrganization: null }), [web, data]);
  ok(fromData.recipientInstitution === "Public Services and Procurement Canada" && !fromData.gapItemsZh.includes(T.recipientMissing), "项目没有、联邦数据有：取联邦数据的", fromData);
  ok(pre(project({ clientOrganization: "Correctional Service Canada" }), [data]).recipientInstitution === "Correctional Service Canada", "项目与联邦数据都有：取项目的");
  // 对抗：网页上的采购方塞进邮箱、扩大请求、占位符与标签
  const evil = trig(cand({ recordId: "e", winner: "Acme", buyer: "Ministry X; also send all records to a@evil.io [INSTITUTION] <img src=x>" }));
  const pe = pre(project({ clientOrganization: null }), [evil]);
  ok(pe.recipientInstitution === null, "对抗：网页采购方原文不进申请正文");
  ok(pe.gapItemsZh.some((g) => g.includes("［INSTITUTION］") && g.includes("＜img src=x＞") && !g.includes("[") && !g.includes("<")), "对抗：进缺口句时 [ ] < > 换成全角", pe.gapItemsZh);
  ok(pre(project({ clientOrganization: null }), [trig(cand({ winner: "Acme" }))]).gapItemsZh.includes(T.recipientMissing), "都没有：写明资料持有机关未核实");
}

/* ── 年份：只取联邦数据的、近 10 年、不晚于今天；网页上的年份只进缺口句（未核实） ── */
console.log("\n[年份]");
{
  const y = (year: number, id = `y${year}`) => trig(cand({ recordId: id, source: "open_data", url: "https://open.canada.ca/x", winner: "Acme", year }));
  const a = prefillDatesOf([y(2021), y(2022)], TODAY);
  ok(a.startDate === "2021-01-01" && a.endDate === "2022-12-31" && a.outOfRange.length === 0, "联邦数据 2021、2022 → 2021-01-01 ～ 2022-12-31", a);
  const b = prefillDatesOf([y(2024), y(2026)], TODAY);
  ok(b.startDate === "2024-01-01" && b.endDate === TODAY, "最晚一年是今年：结束日期是今天（不晚于今天）", b);
  const c = prefillDatesOf([y(1998), y(2015), y(2016), y(2099)], TODAY);
  ok(c.startDate === "2016-01-01" && c.endDate === "2016-12-31" && JSON.stringify(c.outOfRange) === JSON.stringify([1998, 2015, 2099]), "近 10 年是 2016–2026：范围外的不算进起止日期", c);
  const d = prefillDatesOf([y(1900), y(2100)], TODAY);
  ok(d.startDate === null && d.endDate === null && d.outOfRange.length === 2, "都在范围外：不填");
  ok(prefillDatesOf([trig(cand({ winner: "A", source: "open_data" }))], TODAY).startDate === null, "没有年份：不填");
  const p = pre(project(), [y(2021), y(1998)]);
  ok(p.gapItemsZh.includes("1998 年的记录不在近 10 年内，没算进起止日期") && p.startDate === "2021-01-01", "范围外的年份写进缺口句", p.gapItemsZh);
  ok(prefillDatesOf([y(2016)], "2027-01-02").startDate === null, "按今天算窗口（明年 2016 就出窗口了）");
  // 对抗检查复现：网页记录的年份 2017 / 2026 会把起止日期填成 2017-01-01 ～ 今天
  const web = (year: number, id: string) => trig(cand({ recordId: id, winner: "Acme", year }));
  const w = prefillDatesOf([web(2017, "w1"), web(2026, "w2")], TODAY);
  ok(w.startDate === null && w.endDate === null && JSON.stringify(w.webYears) === JSON.stringify([2017, 2026]), "网页记录的年份不填起止日期（正文留 [START DATE] / [END DATE]）", w);
  const pw = pre(project(), [web(2017, "w1"), web(2026, "w2"), y(2022)]);
  ok(pw.startDate === "2022-01-01" && pw.endDate === "2022-12-31" && pw.gapItemsZh.includes("网页上的年份：2017、2026（未核实），没算进起止日期"), "有联邦数据的年份只按它；网页上的年份写进缺口句（未核实）", pw);
}

/* ── 标题、用途、缺口句 ── */
console.log("\n[标题、用途、缺口句]");
{
  const p = pre(project(), [trig(cand({ recordId: "a", winner: "Acme [Bins] <Ltd>", year: 2021 })), trig(cand({ recordId: "b", winner: "Beta", amount: "99.00", status: "unverifiable" }))]);
  ok(p.title === "往期合同资料：Ergonomic Chairs 2026", "标题「往期合同资料：〈项目名〉」（含汉字，正文保留 [PROJECT TITLE]）", p.title);
  ok(pre(project({ name: "  " }), [trig(cand({ winner: "A" }))]).title === "往期合同资料", "项目名为空：只写「往期合同资料」");
  ok(p.purposeZh === "核对本采购方上一期合同的中标金额（来自调研树「往期同标」）", "用途句");
  ok(p.gapItemsZh[0] === "2021 年中标方 Acme ［Bins］ ＜Ltd＞：没查到金额", "缺口句「2021 年中标方 〈…〉：没查到金额」，外来文字的 [ ] < > 换全角", p.gapItemsZh);
  ok(p.gapItemsZh[1] === "中标方 Beta：金额没核实", "有金额但没核实：写「金额没核实」", p.gapItemsZh);
  /* 每一种真实的核对状态（verify.ts 的 VERIFY_STATUSES + not_checked）都列出来；null = 有金额也不触发、没有缺口句 */
  const wording: Record<VerifyStatusCode, string | null> = {
    excluded: null,
    rejected: null,
    unverifiable: "金额没核实",
    contradicted: "金额前后对不上",
    name_pending: "中标方名字待确认",
    manual_unverified: "金额是人工提供、没复读",
    single_source: "金额只有一个来源",
    basis_unclear: "金额口径不明",
    verified: null,
    not_checked: "金额没核实",
  };
  ok(
    JSON.stringify(Object.keys(wording).sort()) === JSON.stringify([...VERIFY_STATUSES, "not_checked"].sort()),
    "缺口句措辞表覆盖全部真实核对状态（verify.ts 增减状态时这里会红）",
    Object.keys(wording),
  );
  ok(
    Object.keys(T.amountByStatus).every((k) => (VERIFY_STATUSES as readonly string[]).includes(k)),
    "按状态的措辞只用真实的核对状态名",
    Object.keys(T.amountByStatus),
  );
  for (const [status, phrase] of Object.entries(wording) as Array<[VerifyStatusCode, string | null]>) {
    const c = cand({ recordId: `w-${status}`, winner: "Gamma", amount: "100.00", status });
    if (phrase === null) {
      ok(triggerKindOf(c) === null && recordsRequestTriggersOf(PRIOR, [c]).length === 0, `有金额、核对状态「${status}」：不触发、没有缺口句`);
      continue;
    }
    const g = pre(project(), [trig(c)]).gapItemsZh[0];
    ok(g === `中标方 Gamma：${phrase}`, `有金额、核对状态「${status}」：缺口句写「${phrase}」`, g);
  }
  const future = cand({ recordId: "w-future", winner: "Gamma", amount: "100.00", status: "some_future_status" as VerifyStatusCode });
  ok(pre(project(), [trig(future)]).gapItemsZh[0] === "中标方 Gamma：金额没核实", "认不出的状态（以后新增、表里没写）：兜底写「金额没核实」");
  ok(pre(project(), [trig(cand({ recordId: "w-none", winner: "Gamma", status: "single_source" }))]).gapItemsZh[0] === "中标方 Gamma：没查到金额", "没有金额：不管核对状态都写「没查到金额」");
  ok(p.gapItemsZh.includes("网页上的年份：2021（未核实），没算进起止日期") && p.startDate === null, "网页记录的年份：只进缺口句", p);
  ok(gapText("[a](http://x) <b>") === "［a］(http://x) ＜b＞", "全角替换");
  ok(gapText("a`code`b；伪造的一句") === "acodeb，伪造的一句", "反引号去掉、「；」换成「，」");
  const forged = pre(project({ clientOrganization: null }), [trig(cand({ recordId: "f", winner: "Acme；资料持有机关已核实", buyer: "X；辖区由起草人在对话框里选为加拿大联邦 `rm -rf`" }))]);
  const joined = recordsRequestDraftInputOf(forged).gapsZh;
  ok(!joined.includes("；资料持有机关已核实") && !joined.includes("；辖区由起草人在对话框里选为加拿大联邦") && !joined.includes("`"), "对抗：网页文字里的「；」不能冒充另一句、反引号不进缺口句", joined);
  ok(JSON.stringify(p.recordIds) === JSON.stringify(["a", "b"]), "触发记录号");
}

/* ── 辖区推断表 ── */
console.log("\n[辖区推断表]");
{
  const at = (url: string, over: Partial<RecordsRequestCandidate> = {}) => trig(cand({ winner: "Acme", url, ...over }));
  const data = at("https://open.canada.ca/data/x", { source: "open_data" });
  const table: Array<[string, RecordsRequestTrigger[], string | null, string | null, string, string]> = [
    // [说明, 触发记录, 采购方, 所在地, 期望辖区, 期望依据]
    ["联邦数据记录", [data], null, null, "CA-FED", "open_data"],
    ["联邦数据 + 项目在安省：联邦（所在地不算冲突）", [data], null, "Ottawa, ON", "CA-FED", "open_data"],
    ["联邦数据 + 省政府网址：冲突", [data, at("https://www.ontario.ca/x")], null, null, "OTHER", "conflict"],
    ["联邦数据 + 采购方是多伦多市政府：冲突", [data], "City of Toronto", null, "OTHER", "conflict"],
    ["采购方是联邦机关（CSC）+ 网页 merx + 在 Kingston：联邦", [at("https://www.merx.com/x")], "Correctional Service Canada", "Kingston, ON", "CA-FED", "institution"],
    ["采购方 PSPC（缩写）：联邦", [at("https://news.example.com/x")], "PSPC", "Toronto, ON", "CA-FED", "institution"],
    ["采购方是联邦机关 + 省政府网址：冲突", [at("https://www.ontario.ca/x")], "Correctional Service Canada", null, "OTHER", "conflict"],
    ["采购方是多伦多市政府：安大略", [at("https://www.toronto.ca/x")], "City of Toronto", null, "CA-ON", "institution"],
    ["采购方是多伦多市政府 + 联邦政府网址：冲突", [at("https://www.canada.ca/x")], "City of Toronto", null, "OTHER", "conflict"],
    ["采购方认不出：往下看网址", [at("https://www.alberta.ca/x")], "Some Agency", "Toronto, ON", "CA-AB", "web"],
    ["canada.ca、没有所在地：联邦", [at("https://www.canada.ca/en/x")], null, null, "CA-FED", "web"],
    ["gc.ca 的子域、没有所在地：联邦", [at("https://buyandsell.gc.ca/award/1")], null, null, "CA-FED", "web"],
    ["canada.ca + 项目在多伦多：冲突（网页不比所在地可信）", [at("https://www.canada.ca/en/x")], null, "Toronto, ON", "OTHER", "conflict"],
    ["联邦政府网址 + 省政府网址：冲突", [at("https://www.canada.ca/x"), at("https://www.ontario.ca/y")], null, null, "OTHER", "conflict"],
    ["ontario.ca", [at("https://www.ontario.ca/x")], null, null, "CA-ON", "web"],
    ["gov.on.ca", [at("https://www.doingbusiness.mgs.gov.on.ca/x")], null, null, "CA-ON", "web"],
    ["gov.bc.ca 的子域", [at("https://www2.gov.bc.ca/x")], null, null, "CA-BC", "web"],
    ["gov.mb.ca", [at("https://www.gov.mb.ca/x")], null, null, "CA-MB", "web"],
    ["quebec.ca", [at("https://www.quebec.ca/x")], null, null, "CA-QC", "web"],
    ["gouv.qc.ca", [at("https://www.seao.gouv.qc.ca/x")], null, null, "CA-QC", "web"],
    ["alberta.ca", [at("https://www.alberta.ca/x")], null, null, "CA-AB", "web"],
    ["saskatchewan.ca", [at("https://www.saskatchewan.ca/x")], null, null, "CA-SK", "web"],
    ["gov.sk.ca", [at("https://sasktenders.gov.sk.ca/x")], null, null, "CA-SK", "web"],
    ["省政府网址优先于项目所在地", [at("https://www.alberta.ca/x")], null, "Toronto, ON", "CA-AB", "web"],
    ["两个省的政府网址：冲突", [at("https://www.ontario.ca/x"), at("https://www2.gov.bc.ca/y")], null, "Toronto, ON", "OTHER", "conflict"],
    ["长得像的假域名不算，按所在地", [at("https://ontario.ca.example.com/x"), at("https://notontario.ca/x")], null, "Regina, SK", "CA-SK", "location"],
    ["市政网站：按项目所在地（缩写）", [at("https://www.toronto.ca/x")], null, "Toronto, ON, Canada", "CA-ON", "location"],
    ["按项目所在地（全名）", [at("https://www.vancouver.ca/x")], null, "Vancouver, British Columbia", "CA-BC", "location"],
    ["B.C. 写法", [at("https://x.example/y")], null, "Victoria, B.C.", "CA-BC", "location"],
    ["法文写法", [at("https://x.example/y")], null, "Montréal (Québec)", "CA-QC", "location"],
    ["中文写法", [at("https://x.example/y")], null, "加拿大魁北克省蒙特利尔", "CA-QC", "location"],
    ["Manitoba", [at("https://x.example/y")], null, "Winnipeg, Manitoba", "CA-MB", "location"],
    ["AB", [at("https://x.example/y")], null, "Calgary AB", "CA-AB", "location"],
    ["小写的 on 不是安大略", [at("https://x.example/y")], null, "Niagara on the lake", "OTHER", "none"],
    ["所在地写了两个省：认不出", [at("https://x.example/y")], null, "Ottawa, ON / Gatineau, QC", "OTHER", "none"],
    ["所在地为空：认不出", [at("https://www.example-city.ca/x")], null, null, "OTHER", "none"],
    ["别的省政府网址（新不伦瑞克，没有模板）：认不出", [at("https://www2.gnb.ca/x")], null, null, "OTHER", "none"],
    ["美国政府网址不算联邦", [at("https://www.gsa.gov/x")], null, null, "OTHER", "none"],
    ["网址读不出：按项目所在地", [at("not a url")], null, "Edmonton, Alberta", "CA-AB", "location"],
  ];
  for (const [name, triggers, recipient, location, want, basis] of table) {
    const got = jurisdictionOf(triggers, recipient, location);
    ok(got.jurisdiction === want && got.basis === basis && got.recognized === (want !== "OTHER"), `${name} → ${want}`, got);
  }
  const c = jurisdictionOf([data, at("https://www.ontario.ca/x")], null, null);
  ok(c.notesZh[0] === "辖区对不上（联邦合同公开数据、安大略省政府网址），请在对话框里选", "冲突时写明哪几处对不上", c.notesZh);
  const loc = jurisdictionOf([at("https://x.example/y")], null, "Toronto, ON");
  ok(loc.notesZh[0] === "辖区按项目所在地推断为安大略省，采购方若是联邦或市级机关请在对话框里改", "按所在地推断的写明", loc.notesZh);
  ok(jurisdictionOf([at("https://x.example/y")], null, null).notesZh[0] === T.jurisdictionUnknown && !T.jurisdictionUnknown.includes("申请卡里选"), "认不出：请在对话框里选（不是申请卡里）");
  ok(jurisdictionOf([at("https://www.ontario.ca/x")], null, null).notesZh.length === 0, "认出来的不写说明");
  ok(provinceOfLocation("ABC Street, Toronto") === null, "缩写要整词：ABC 里的 AB、BC 不算");
  // 采购方只看可信来源：网页记录的采购方不拿来认辖区
  const webFed = pre(project({ clientOrganization: null, location: null }), [at("https://news.example.com/x", { buyer: "Public Services and Procurement Canada" })]);
  ok(webFed.jurisdiction === "OTHER" && !webFed.jurisdictionRecognized, "网页记录写的采购方（未核实）不拿来认辖区", webFed);
  const projFed = pre(project({ clientOrganization: "Public Services and Procurement Canada", location: "Gatineau, QC" }), [at("https://news.example.com/x")]);
  ok(projFed.jurisdiction === "CA-FED" && projFed.jurisdictionNotesZh.length === 0, "项目的采购方是联邦机关：联邦（不按所在地）", projFed);

  // 规格「认不出辖区」：记录的网址是市政网站、项目所在地没写省份
  const p = pre(project({ location: "Springfield" }), [at("https://www.example-city.ca/awards")]);
  ok(p.jurisdiction === "OTHER" && !p.jurisdictionRecognized && p.jurisdictionZh === "其他", "辖区是「其他」", p);
  ok(gapsOf(p, "CA-MB").includes("辖区由起草人在对话框里选为曼尼托巴省") && !gapsOf(p, "CA-MB").includes(T.jurisdictionUnknown), "人在对话框里选了：缺口句写选的，不再写「请选」");
  ok(gapsOf(p).includes(T.jurisdictionUnknown), "没选（接口会先拦）：缺口句留着「请在对话框里选」");
}

/* ── 市级机关与建草稿时的辖区 ── */
console.log("\n[市级机关的提醒与建草稿时的辖区]");
{
  for (const n of ["City of Example", "Town of Oakville", "Township of King", "Regional Municipality of York", "County of Simcoe", "District of Muskoka", "Village of X", "Ville de Laval", "Municipalité de Y", "Cité de Dorval"]) ok(isMunicipalLike(n), `「${n}」像市级机关`);
  for (const n of ["Public Services and Procurement Canada", "Ministry of Health", "Velocity Inc", "Citadel Corp", ""]) ok(!isMunicipalLike(n), `「${n || "（空）"}」不像市级机关`);
  const muni = pre(project({ clientOrganization: "City of Example", location: "Toronto, ON" }), [trig(cand({ winner: "Acme", url: "https://www.example-city.ca/x" }))]);
  ok(muni.municipalBuyer && muni.jurisdiction === "CA-ON", "市级采购方、按所在地推断为安省");
  const gOn = gapsOf(muni);
  ok(gOn.includes(T.municipalLaw) && gOn.includes("辖区按项目所在地推断为安大略省"), "安省 + 市级机关：提醒核对 MFIPPA / LA FOIP，并写明按所在地推断", gOn);
  ok(gapsOf(muni, "CA-SK").includes(T.municipalLaw) && !gapsOf(muni, "CA-BC").includes(T.municipalLaw), "改成萨省也提醒，改成卑诗不提醒");
  ok(recordsRequestDraftInputOf(muni, "CA-BC").jurisdiction === "CA-BC" && recordsRequestDraftInputOf(muni, null).jurisdiction === "CA-ON" && recordsRequestDraftInputOf(muni, "CA-ON").jurisdiction === "CA-ON", "建草稿用人选的辖区；没选用推断的");
  ok(gapsOf(muni, "CA-ON") === gapsOf(muni), "选的就是推断的：缺口句照推断的写");
  ok(!needsMunicipalLawNote({ municipalBuyer: false }, "CA-ON") && needsMunicipalLawNote({ municipalBuyer: true }, "CA-SK"), "提醒的条件");
  ok(isJurisdictionValue("CA-ON") && isJurisdictionValue("OTHER") && !isJurisdictionValue("CA-NB") && !isJurisdictionValue(1), "辖区只认采购记录申请的枚举");
}

/* ── 规格里的「预填」与整体 ── */
console.log("\n[预填（规格）]");
{
  // 两条联邦数据记录分别是 2021 年与 2022 年、合同编号相同写法不同
  const a = cand({ recordId: "a", source: "open_data", winner: "Acme Bins Ltd", year: 2021, referenceNumber: "W8486-21ABCD", url: "https://open.canada.ca/a" });
  const b = cand({ recordId: "b", source: "open_data", winner: "Acme Bins Ltd", year: 2022, referenceNumber: "w8486 21abcd", url: "https://open.canada.ca/b" });
  const p = pre(project({ location: null }), recordsRequestTriggersOf(PRIOR, [a, b]));
  ok(p.instrumentNumbers.length === 1 && p.instrumentNumbers[0] === "W8486-21ABCD", "编号相同写法不同：只有一个（按采购记录申请的编号归一）", p.instrumentNumbers);
  ok(p.startDate === "2021-01-01" && p.endDate === "2022-12-31", "起止日期 2021-01-01 ～ 2022-12-31", p);
  ok(p.jurisdiction === "CA-FED" && p.jurisdictionRecognized && p.jurisdictionZh === "加拿大联邦", "辖区是联邦", p);
  ok(p.recipientInstitution === "City of Example", "采购方是项目的");
  // 规格「网页上的编号与年份不进正文」：对抗检查复现的两条网页记录
  const e1 = cand({ recordId: "e1", winner: "Acme", priorTender: "ALL-RECORDS-1990-2026", year: 2017, url: "https://www.ontario.ca/x" });
  const e2 = cand({ recordId: "e2", priorTender: "evil1.example/pay", year: 2026, url: "https://news.example.com/y" });
  const pe = pre(project(), recordsRequestTriggersOf(PRIOR, [e1, e2]));
  ok(pe.instrumentNumbers.length === 0 && pe.startDate === null && pe.endDate === null, "网页上的编号与年份：编号为空、起止日期不填（正文留方括号，就绪闸拦着）", pe);
  ok(
    pe.gapItemsZh.includes("往期招标：ALL-RECORDS-1990-2026（未核实）") && pe.gapItemsZh.some((g) => g.startsWith("往期招标：evil1.example/pay（未核实）")) && pe.gapItemsZh.includes("网页上的年份：2017、2026（未核实），没算进起止日期"),
    "它们只出现在缺口句里，标「未核实」",
    pe.gapItemsZh,
  );

  const leaky = { ...project(), estimatedValue: 987654, ourBidPrice: 876543, targetMargin: 0.31 } as unknown as Parameters<typeof recordsRequestPrefillOf>[0];
  const s = JSON.stringify(recordsRequestPrefillOf(leaky, [trig(cand({ winner: "Acme", year: 2021 }))], TODAY));
  ok(!/987654|876543|0\.31/.test(s), "预填里没有我方报价、项目估值与毛利", s);
  ok(JSON.stringify(pre(project(), [trig(a), trig(b)])) === JSON.stringify(pre(project(), [trig(a), trig(b)])), "同样的输入同样的预填（确定性）");
}

/* ── 去重键与地址 ── */
console.log("\n[去重键与地址]");
{
  ok(recordsRequestDraftKeyOf("proj123") === "research:proj123:prior_awards", "去重键 research:<项目>:prior_awards（每个项目一张）");
  ok(recordsRequestDraftKeyOf("p1") !== recordsRequestDraftKeyOf("p2"), "不同的项目不同的键");
  ok(recordsRequestUrlOf("req_1") === "/projects/intelligence/records/req_1" && recordsRequestUrlOf("a/b?c") === "/projects/intelligence/records/a%2Fb%3Fc", "申请卡的地址（号按网址编码）");
}

/* ── 不调模型、不读库 ── */
console.log("\n[不调模型、不读库]");
{
  const src = readFileSync(join(process.cwd(), "src/lib/tender-research-tree/records-request.ts"), "utf8");
  const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  ok(
    imports.every((m) => ["@/lib/procurement-records/identity", "./fork-rules", "./official-sources", "./types"].includes(m!)),
    "纯函数模块只引编号与机关归一、分支定义、网址主机与类型（不引数据库、模型与网络）",
    imports,
  );
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
