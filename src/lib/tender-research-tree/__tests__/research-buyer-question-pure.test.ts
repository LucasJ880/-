/**
 * TREE-8 直接问采购方：纯函数（触发真值表（只看往期同标一支、要有交回的结果、只有过了核对的几种才算查到）、提问截止日与多伦多日期
 * （UTC 零点当作只填了日期）、问题与邮件模板（编号只收像编号的短串、含中文含全角）、RFI 导出的函数与 TREE-5 逐字一致、来源列写法）。
 * 无 DB、无网络、不调真实模型：
 *   npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-pure.test.ts
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUYER_QUESTION_BRANCH_KEYS,
  BUYER_QUESTION_EN,
  BUYER_QUESTION_RFI_WHY_ZH,
  BUYER_QUESTION_ZH,
  COUNTED_VERIFY_STATUSES,
  PRIOR_ANSWERED_ROW_STATUSES,
  buyerEmailDraftOf,
  buyerQuestionRfiInputOf,
  buyerQuestionTriggered,
  buyerQuestionViewOf,
  firstIdFragmentIn,
  firstYmdIn,
  hasChinese,
  idLikeOf,
  isTenderNumberFragment,
  plainLineOf,
  questionDeadlineOf,
  questionDeadlinePassed,
  tenderNumberOf,
  type BuyerQuestionRecordInput,
} from "../buyer-question";
import { RESEARCH_STEP_IDS } from "../fork-rules";
import { VERIFY_STATUSES } from "../verify";
import { buildRfiItems, renderRfiHtml, translateRfiToEn } from "@/lib/projects/generate/rfi-export";
import type { LlmInvoker } from "@/lib/tender-understanding/llm";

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
let recSeq = 0;
const rec = (over: Partial<BuyerQuestionRecordInput> = {}): BuyerQuestionRecordInput => ({
  recordId: `r${++recSeq}`,
  branchKey: PRIOR,
  winner: "Acme Bins Ltd",
  amount: "230000.00",
  excluded: false,
  status: "verified",
  ...over,
});
const row = (key: string, status: string, recordIds: string[] = []) => ({ key, status, recordIds });
/** 往期同标那一行交回的记录号默认就是 branchKey 写往期同标的那几条（与读取接口的正常情形一样） */
const trig = (records: BuyerQuestionRecordInput[], priorStatus: string | null = "none", priorIds?: string[]) =>
  buyerQuestionTriggered({ prior: priorStatus === null ? null : row(PRIOR, priorStatus, priorIds ?? records.filter((r) => r.branchKey === PRIOR).map((r) => r.recordId)), records });

async function main() {
  /* ── 触发真值表（D1） ── */
  console.log("\n[什么时候问]");
  ok(BUYER_QUESTION_BRANCH_KEYS.priorAwards === PRIOR && Object.keys(BUYER_QUESTION_BRANCH_KEYS).length === 1, "只认往期同标一支，步骤号与分支定义一致");
  ok(trig([rec({ amount: null })]) === true, "只有中标方、没有金额：问");
  ok(trig([rec({ winner: null })]) === true, "只有金额、没有中标方：问");
  ok(trig([rec({ winner: null }), rec({ amount: null })]) === true, "一条只有中标方、另一条只有金额（凑不成一笔）：问");
  ok(trig([rec()]) === false, "一条两者都有：不问");
  ok(trig([rec({ excluded: true, status: "excluded" })]) === true && trig([rec({ excluded: true, status: "verified" })]) === true, "两者都有但被人工剔除（核对状态写的什么都一样）：问");
  ok(trig([rec({ status: "rejected" })]) === true, "两者都有但核对被拒：问");
  ok(trig([rec({ status: "rejected" }), rec({ excluded: true })]) === true, "被拒的与被剔除的都不算");
  for (const s of ["verified", "single_source", "name_pending", "basis_unclear"]) {
    ok(trig([rec({ status: s })]) === false, `两者都有、核对是「${s}」：算查到了，不问`);
  }
  ok(trig([rec({ status: "contradicted" })]) === true, "两者都有但核对是「矛盾」（合同额两处对不上）：当没查到，问（待 Evan 确认）");
  ok(trig([rec({ status: "manual_unverified" })]) === true, "两者都有但核对是「人工提供，未复读」（TREE-6 补页）：当没查到，问");
  {
    const counted = VERIFY_STATUSES.filter((st) => trig([rec({ status: st })]) === false);
    ok(JSON.stringify([...counted].sort()) === JSON.stringify(["basis_unclear", "name_pending", "single_source", "verified"]), `verify.ts 的 ${VERIFY_STATUSES.length} 种核对状态逐个过：只有四种算查到`, counted);
  }
  for (const s of ["unverifiable", "not_checked", "rejected", "excluded", "weird_status"]) {
    ok(trig([rec({ status: s })]) === true, `两者都有、核对是「${s}」：没过核对，当没查到，问（宁可多问）`);
  }
  ok(
    JSON.stringify([...COUNTED_VERIFY_STATUSES].sort()) === JSON.stringify(["basis_unclear", "name_pending", "single_source", "verified"]),
    "算查到了的核对状态只有这四种（口径不明算，矛盾不算）",
  );
  // 重新查同类支以后：同一条记录两支都交回，核对项按先到先得归到同类支（branchKey 写的是同类支）
  {
    const shared = rec({ recordId: "shared-1", branchKey: RESEARCH_STEP_IDS.similar });
    ok(trig([shared], "found", ["shared-1"]) === false, "重查同类支后：往期同标交回的那条两者都有、核对项却归到同类支 → 按往期同标那一行的记录号认，不问");
    ok(trig([rec({ recordId: "not-prior" })], "found", []) === true, "核对项写往期同标、但往期同标那一行没交回这条：不算，问");
    ok(buyerQuestionTriggered({ prior: { key: PRIOR, status: "found" }, records: [shared] }) === true, "那一行没给记录号：当它什么都没交回，问");
  }
  ok(trig([], "none") === true && buyerQuestionTriggered({ prior: row(PRIOR, "none"), records: [], verifyInProgress: true }) === false, "核对还在查（记录都是未核对）：不问");
  ok(buyerQuestionTriggered({ prior: row(PRIOR, "none"), records: [], verifyInProgress: false }) === true, "核对不在查：照常判");
  ok(trig([rec({ status: "not_checked" }), rec({ status: "single_source", amount: null })]) === true, "一条没过核对（两者都有）、一条过了但没有金额：问");
  ok(trig([rec({ amount: null }), rec({ branchKey: FULL })]) === true, "往期同标没有两者都有的、补查一支有一条两者都有：仍然问（补查找的是别家的同类合同）");
  ok(trig([rec({ branchKey: RESEARCH_STEP_IDS.similar }), rec({ branchKey: RESEARCH_STEP_IDS.wave2Relaxed }), rec({ branchKey: FULL })]) === true, "同类项目三支（初查 / 补查 / 放宽）里都有：都不算，问");
  ok(trig([rec({ branchKey: FULL }), rec()]) === false, "往期同标里有一条两者都有：不问（补查有没有都一样）");
  ok(trig([rec({ winner: "   ", amount: "230000.00" })]) === true && trig([rec({ amount: " " })]) === true, "空白的中标方或金额按没有算");
  ok(trig([], "pending") === false, "往期同标还在查：不问");
  ok(trig([], "stopped") === false, "往期同标没有交回结果（没跑、没跑完就停下）：不问");
  ok(trig([], "flag_off") === false && trig([], "not_needed") === false, "往期同标未开启 / 无需追查：不问");
  ok(trig([], null) === false, "这棵树里没有往期同标一行（还没跑到 / 没有树）：不问");
  for (const s of ["none", "blocked", "limit", "unavailable", "found"]) ok(trig([], s) === true, `往期同标交回了「${s}」、没有能用的记录：问`);
  ok(JSON.stringify([...PRIOR_ANSWERED_ROW_STATUSES].sort()) === JSON.stringify(["blocked", "found", "limit", "none", "unavailable"]), "「交回了结果」只认有交接单的五种状态");

  /* ── 提问截止日（D2） ── */
  console.log("\n[提问截止日]");
  const NOW = new Date("2026-11-29T17:00:00Z"); // 多伦多 11-29 12:00
  const today = questionDeadlineOf({ projectQuestionCloseDate: new Date("2026-11-29T17:00:00Z"), analysisQuestionDeadline: null });
  ok(today.date === "2026-11-29" && today.source === "project" && !questionDeadlinePassed(today, NOW), "项目的提问截止日是今天：照常显示", today);
  const yesterday = questionDeadlineOf({ projectQuestionCloseDate: "2026-11-28T17:00:00.000Z", analysisQuestionDeadline: null });
  ok(yesterday.date === "2026-11-28" && questionDeadlinePassed(yesterday, NOW), "项目的提问截止日是昨天：过了，不显示", yesterday);
  const fromText = questionDeadlineOf({ projectQuestionCloseDate: null, analysisQuestionDeadline: "Questions must be submitted by 2026-12-05 14:00 ET via the portal." });
  ok(fromText.date === "2026-12-05" && fromText.source === "analysis" && !questionDeadlinePassed(fromText, NOW), "没填项目字段：取分析那句话里的日期", fromText);
  const fromTextPast = questionDeadlineOf({ projectQuestionCloseDate: null, analysisQuestionDeadline: "提问截止 2026-11-20 下午 2 点" });
  ok(fromTextPast.date === "2026-11-20" && questionDeadlinePassed(fromTextPast, NOW), "那句话里的日期已过：不显示", fromTextPast);
  const unknown = questionDeadlineOf({ projectQuestionCloseDate: null, analysisQuestionDeadline: "November 30, 2026 at 2:00 PM" });
  ok(unknown.date === null && unknown.source === null && !questionDeadlinePassed(unknown, NOW), "都认不出：照常显示（宁可多显示）", unknown);
  ok(questionDeadlineOf({ projectQuestionCloseDate: undefined, analysisQuestionDeadline: undefined }).date === null, "都没有：认不出");
  const projectWins = questionDeadlineOf({ projectQuestionCloseDate: new Date("2026-11-28T17:00:00Z"), analysisQuestionDeadline: "2026-12-30" });
  ok(projectWins.source === "project" && questionDeadlinePassed(projectWins, NOW), "项目字段与那句话都有：用项目字段（项目页可以改）", projectWins);
  ok(questionDeadlineOf({ projectQuestionCloseDate: "not-a-date", analysisQuestionDeadline: "due 2026-12-01" }).source === "analysis", "项目字段不是日期：退回那句话");
  // 多伦多晚上 9 点（UTC 已是第二天）截止日是今天：仍显示
  const evening = new Date("2026-11-30T02:00:00Z"); // 多伦多 11-29 21:00
  ok(!questionDeadlinePassed(today, evening), "多伦多晚上 9 点、UTC 已是第二天：截止日是今天仍显示");
  ok(evening.toISOString().slice(0, 10) > today.date!, "（对照：按 UTC 比会提前一天消失）");
  // 项目字段按多伦多换算成日期：UTC 11-30 03:00 是多伦多 11-29 晚上
  ok(questionDeadlineOf({ projectQuestionCloseDate: new Date("2026-11-30T03:00:00Z"), analysisQuestionDeadline: null }).date === "2026-11-29", "项目字段按多伦多日期换算");
  ok(questionDeadlinePassed(today, new Date("2026-11-30T05:30:00Z")), "多伦多第二天凌晨：过了");
  // 项目字段正好是 UTC 零点：当作只填了日期，取它的 UTC 日期（按多伦多换算会落到前一天）
  const utcToday = questionDeadlineOf({ projectQuestionCloseDate: new Date("2026-11-29T00:00:00.000Z"), analysisQuestionDeadline: null });
  ok(utcToday.date === "2026-11-29" && utcToday.source === "project" && !questionDeadlinePassed(utcToday, NOW), "截止日存成今天的 UTC 零点：今天仍显示", utcToday);
  ok(!questionDeadlinePassed(utcToday, evening), "存成今天的 UTC 零点、多伦多晚上 9 点：仍显示");
  const utcYesterday = questionDeadlineOf({ projectQuestionCloseDate: "2026-11-28T00:00:00.000Z", analysisQuestionDeadline: null });
  ok(utcYesterday.date === "2026-11-28" && questionDeadlinePassed(utcYesterday, NOW), "截止日存成昨天的 UTC 零点：不显示", utcYesterday);
  ok(
    questionDeadlineOf({ projectQuestionCloseDate: new Date("2026-11-29T00:00:00.001Z"), analysisQuestionDeadline: null }).date === "2026-11-28" &&
      questionDeadlineOf({ projectQuestionCloseDate: new Date("2026-11-29T00:00:01.000Z"), analysisQuestionDeadline: null }).date === "2026-11-28",
    "差 1 毫秒 / 1 秒不算零点：照旧按多伦多换算",
  );
  ok(firstYmdIn("截止 2026-02-30，改为 2026-03-01") === "2026-03-01", "不存在的日期跳过，取下一个真实日期");
  ok(firstYmdIn("编号 12026-11-30 与 2026-11-301") === null && firstYmdIn("ref 2026-11-30T14:00") === "2026-11-30", "前后贴着数字的不算；后面接时间的算");
  ok(firstYmdIn(null) === null && firstYmdIn("") === null, "空的那句话：认不出");

  /* ── 问题与邮件模板（D3） ── */
  console.log("\n[问题与邮件模板]");
  ok(BUYER_QUESTION_ZH === "上一期同类合同的中标方、合同额与合同期是否可以提供？", "中文问题是固定的那一句");
  ok(BUYER_QUESTION_EN.startsWith("Could you please advise") && !hasChinese(BUYER_QUESTION_EN), "英文问题是固定模板、不含中文");
  const zhName = buyerEmailDraftOf({ tenderNumber: "24062-27-057", projectName: "垃圾桶采购 Waste Bins 2026" });
  ok(zhName.subject === "Clarification request – 24062-27-057", "主题带招标编号", zhName.subject);
  ok(!hasChinese(zhName.body) && !zhName.body.includes("Waste Bins") && zhName.body.includes("solicitation 24062-27-057,"), "项目名含中文：正文不带项目名，只带编号", zhName.body);
  ok(zhName.body.startsWith("Dear Contracting Authority,\n") && zhName.body.endsWith("\nThank you.\n\nKind regards,"), "正文以「Dear Contracting Authority,」开头、「Thank you.」与「Kind regards,」结尾（落款由人补）");
  ok(zhName.body.includes("could you please provide the following information regarding the previous contract for the same or a similar requirement:"), "正文写「provide the following information regarding」", zhName.body);
  ok(["1. The name of the successful supplier;", "2. The total contract value;", "3. The contract period."].every((q) => zhName.body.includes(`\n${q}\n`) || zhName.body.includes(`\n${q}`)), "正文列出三问", zhName.body);
  const enName = buyerEmailDraftOf({ tenderNumber: "24062-27-057", projectName: "Waste Bins Supply" });
  ok(enName.body.includes("solicitation 24062-27-057 (Waste Bins Supply),"), "项目名是英文：正文带项目名", enName.body);
  const noNum = buyerEmailDraftOf({ tenderNumber: null, projectName: null });
  ok(noNum.subject === "Clarification request" && noNum.body.includes("With reference to this solicitation,"), "没有编号：主题「Clarification request」", noNum);
  ok(buyerEmailDraftOf({ tenderNumber: "  ", projectName: "Waste Bins" }).subject === "Clarification request", "编号是空白：按没有算");
  const dirty = buyerEmailDraftOf({ tenderNumber: "2406\n2-27\u0007-057\u200b", projectName: "Bins\r\nSubject: hacked\u202e" });
  ok(!/[\n\r\u0007\u200b\u202e]/.test(dirty.subject) && dirty.subject === "Clarification request – 2406 2-27 -057", "编号里的换行、控制字符、零宽字符都去掉，主题只有一行（去掉后仍像编号）", dirty.subject);
  ok(dirty.body.split("\n").length === noNum.body.split("\n").length && dirty.body.includes("(Bins Subject: hacked)"), "项目名里的换行去掉：正文行数不变（不能插出新的一行）", dirty.body);
  const long = buyerEmailDraftOf({ tenderNumber: "N1".repeat(40), projectName: "P".repeat(300) });
  ok(long.subject === "Clarification request" && long.body.includes(`(${"P".repeat(200)})`) && !long.body.includes("P".repeat(201)), "编号超过 64 字：不写编号；项目名 ≤200 字", long.subject);
  ok(plainLineOf("😀".repeat(201))?.length === 400 && plainLineOf(12) === null && plainLineOf("\n\t ") === null, "按字符截（不劈开表情）；不是文字或全是空白 → 没有");
  ok(!/\$|\d{3},\d{3}|margin|estimate|price/i.test(enName.body), "邮件里没有金额、估值、毛利或报价的字样");
  ok(tenderNumberOf("RFT-2026-01", "24062-27-057") === "RFT-2026-01", "招标编号：项目字段优先");
  ok(tenderNumberOf(null, "24062-27-057") === "24062-27-057" && tenderNumberOf("", "HRM-2026-0395") === "HRM-2026-0395", "没填项目字段：用分析出的编号");
  ok(tenderNumberOf(null, "招标编号为 24062-27-057") === "24062-27-057", "分析那句话是中文：取里面第一个像编号的片段");
  ok(tenderNumberOf(null, "RFQ Number: HRM-2026-0395.") === "HRM-2026-0395" && tenderNumberOf(null, "The solicitation number is 24062-27-057.") === "24062-27-057", "英文的那句话：取第一个像编号的片段（句号不算）");
  ok(tenderNumberOf("Bins（第二批）", "No. 2026/04#7") === "2026/04#7", "项目字段不像编号（含全角括号、没有数字）：退到分析那句话");
  ok(tenderNumberOf("见标书封面", "编号见附件") === null && tenderNumberOf(null, null) === null, "两个来源都不合格：不写编号");
  ok(idLikeOf("RFT 2026 01") === "RFT 2026 01" && idLikeOf("24062-27-057") === "24062-27-057" && idLikeOf("A.B_C/D#1-2") === "A.B_C/D#1-2", "像编号：字母数字空格与 .-_/#，含数字");
  ok(idLikeOf("RFT-ABC") === null && idLikeOf("24062:27") === null && idLikeOf("２４０６２") === null && idLikeOf("2".repeat(65)) === null && idLikeOf("2".repeat(64)) === "2".repeat(64), "不像编号：没有数字、有别的符号、全角数字、超过 64 字");
  ok(firstIdFragmentIn("ref: (RFT-2026)") === "RFT-2026" && firstIdFragmentIn("没有编号") === null && firstIdFragmentIn(null) === null, "片段按别的符号切开");
  ok(
    firstIdFragmentIn("No. 3") === null && firstIdFragmentIn("第 2 期") === null && firstIdFragmentIn("Issued 2026-11-20") === null && firstIdFragmentIn("Ref 24062") === null,
    "分析那句话从严：单个数字、期数、日期、只有数字的都不当编号",
  );
  ok(firstIdFragmentIn("Issued 2026-11-20, RFQ 24062-27-057") === "24062-27-057" && firstIdFragmentIn("Closing 20.11.2026; ref AB12") === "AB12", "跳过日期，取后面第一个像编号的");
  ok(
    !isTenderNumberFragment("2026/11/20") && !isTenderNumberFragment("20-11-2026") && !isTenderNumberFragment("2026-11") && !isTenderNumberFragment("A1") && !isTenderNumberFragment("ABCD") && isTenderNumberFragment("2026-0395") && isTenderNumberFragment("HRM-2026-0395") && isTenderNumberFragment("RFT2026"),
    "片段规则：≥4 字、含字母或 - / .、不是日期写法、要有数字",
  );
  ok(tenderNumberOf(null, "第 2 期") === null && tenderNumberOf(null, "Issued 2026-11-20") === null, "分析那句话不合格、项目字段没填：不写编号（卡片写「没认出招标编号」）");
  // 标签开头（批次 / 阶段 / 部分 / 章节 / 页码 / 序号 / 季度 / 财年）与只有数字和点的章节号：不当编号
  for (const [text, label] of [
    ["RFP No.3", "RFP No.3"],
    ["Lot-2", "Lot-2"],
    ["see p.12", "p.12"],
    ["Phase-2", "Phase-2"],
    ["Section 3.2.1", "Section 3.2.1"],
  ] as const) {
    ok(firstIdFragmentIn(text) === null, `「${label}」不当招标编号`, firstIdFragmentIn(text));
  }
  const labelled = ["Lot2", "LOT_12", "lot.3", "Phase2", "PART-4", "part12", "Section-5", "sec.4", "SEC12", "page-12", "pages12", "p12", "P.12", "pp.34", "PP34", "No.3", "no-12", "NO12", "Q1", "q3-2026", "Q4FY26", "q2.2026", "FY2026", "fy-26", "Fy.2026"];
  const wronglyKept = labelled.filter((f) => isTenderNumberFragment(f));
  ok(wronglyKept.length === 0, "lot / phase / part / section / sec / page / p / pp / no / q1–q4 / fy 开头（不分大小写，带不带分隔符）都不当编号", wronglyKept);
  const dotted = ["3.2.1", "12.4", "2024.117", "1.2.3.4"];
  ok(dotted.every((f) => !isTenderNumberFragment(f)), "只有数字和点的章节号不当编号", dotted.filter((f) => isTenderNumberFragment(f)));
  const kept = ["24062-27-057", "W8486-21ABCD/001", "RFP-2024-117", "HRM-2026-0395", "RFT2026", "PO-2024-117", "NOV-2026-01", "Pro-2026-01", "Secure-2026", "2026-0395"];
  ok(kept.every((f) => isTenderNumberFragment(f)), "真正的编号照收（24062-27-057、W8486-21ABCD/001、RFP-2024-117 这类；PO / NOV / Pro / Secure 开头不算标签）", kept.filter((f) => !isTenderNumberFragment(f)));
  ok(
    firstIdFragmentIn("Lot-2 of RFP-2024-117") === "RFP-2024-117" && firstIdFragmentIn("Section 3.2.1 of solicitation W8486-21ABCD/001") === "W8486-21ABCD/001" && firstIdFragmentIn("RFP No.3, ref 24062-27-057") === "24062-27-057",
    "跳过标签与章节号，取后面真正的编号",
  );
  ok(tenderNumberOf("24062", "Issued 2026-11-20") === "24062", "从严只对分析那句话：项目字段整串像编号就用（人填的）");
  ok(buyerEmailDraftOf({ tenderNumber: "Solicitation <24062>", projectName: null }).subject === "Clarification request", "编号里有别的符号：邮件里不写编号");
  ok(hasChinese("招标") && hasChinese("（。") && hasChinese("Bins（2026）") && hasChinese("ＲＦＴ") && !hasChinese("Bins (2026)") && !hasChinese("Café Ünïcode"), "含中文的判断：汉字、中文标点与全角字符");
  ok(!buyerEmailDraftOf({ tenderNumber: "X-1", projectName: "Bins（2026）" }).body.includes("Bins"), "项目名含全角括号：正文不带项目名");

  /* ── 读取接口里的那一条 ── */
  console.log("\n[这一条]");
  const v = buyerQuestionViewOf({ triggered: true, deadline: today, now: NOW, tenderNumber: "24062-27-057", projectName: "Waste Bins Supply" });
  ok(
    v !== null &&
      v.questionZh === BUYER_QUESTION_ZH &&
      v.questionEn === BUYER_QUESTION_EN &&
      v.emailSubject === "Clarification request – 24062-27-057" &&
      v.emailBody === enName.body &&
      v.tenderNumber === "24062-27-057" &&
      v.deadline.date === "2026-11-29" &&
      v.deadline.source === "project",
    "触发且没过截止日：问题、英文问题、邮件主题与正文、截止日与来源",
    v,
  );
  ok(buyerQuestionViewOf({ triggered: false, deadline: today, now: NOW, tenderNumber: null, projectName: null }) === null, "不触发：没有");
  ok(buyerQuestionViewOf({ triggered: true, deadline: yesterday, now: NOW, tenderNumber: null, projectName: null }) === null, "过了截止日：没有");
  const vu = buyerQuestionViewOf({ triggered: true, deadline: unknown, now: NOW, tenderNumber: null, projectName: null });
  ok(vu !== null && vu.deadline.date === null && vu.deadline.source === null && vu.tenderNumber === null && vu.emailSubject === "Clarification request", "认不出截止日与编号：照常有，截止日与编号为空", vu);
  const a = buyerQuestionViewOf({ triggered: true, deadline: today, now: NOW, tenderNumber: "X-1", projectName: "Bins" });
  const b = buyerQuestionViewOf({ triggered: true, deadline: today, now: NOW, tenderNumber: "X-1", projectName: "Bins" });
  ok(JSON.stringify(a) === JSON.stringify(b), "同样的输入、同一天：算出来一样（现算不存）");
  const rfiIn = buyerQuestionRfiInputOf(v);
  ok(rfiIn?.questionZh === BUYER_QUESTION_ZH && rfiIn.whyZh === BUYER_QUESTION_RFI_WHY_ZH && rfiIn.questionEn === BUYER_QUESTION_EN && buyerQuestionRfiInputOf(null) === null, "RFI 清单那一条：中文、中性的为什么问、模板英文；没有这一条为 null");
  ok(BUYER_QUESTION_RFI_WHY_ZH === "往期同类合同的中标方与合同额没有查到公开记录" && !BUYER_QUESTION_RFI_WHY_ZH.includes("调研树"), "「为什么问」是中性句，不提调研树");

  /* ── RFI 问题清单（D4）：建清单与翻译与 TREE-5 逐字一致，这一条在翻译之后追加 ── */
  console.log("\n[RFI 导出的函数与 TREE-5 一致]");
  const rfiSrc = readFileSync(join(process.cwd(), "src/lib/projects/generate/rfi-export.ts"), "utf8");
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  // tree5-fix 上 rfi-export.ts 的两段（顶部说明与引用；RfiItem 到翻译函数结束）的 sha256：逐字恢复成原样
  ok(sha(rfiSrc.slice(0, rfiSrc.indexOf("export type RfiSource"))) === "1690ca5091a97cda7bafe7ddaaf625893dd5dcb482a7faef232ec1b8deebf857", "顶部说明与引用与 TREE-5 逐字一致");
  ok(sha(rfiSrc.slice(rfiSrc.indexOf("export type RfiItem"), rfiSrc.indexOf("const esc ="))) === "01a01bb61746d2f237a05646544303c835eb59e741a226e35063b3ac8d760b5f", "buildRfiItems 与 translateRfiToEn（含去重、提示词、英文校验）与 TREE-5 逐字一致");
  ok(/export type RfiSource = "memo" \| "analysis" \| "research";/.test(rfiSrc) && !rfiSrc.includes("researchQuestions"), "只多一个来源类型；建清单不收调研树那一条");
  const clars = [
    { questionZh: "提问截止日期是什么？", reasonZh: "文件未给", priority: "MEDIUM" },
    { questionZh: "境外云托管是否可接受？", reasonZh: "PIIDPA", priority: "BLOCKING" },
  ];
  const items = buildRfiItems({ memoRfis: [{ questionZh: "保险要求是否适用？" }], synthesisClarifications: clars });
  ok(items.map((i) => `${i.n}:${i.source}:${i.questionZh}`).join("|") === "1:memo:保险要求是否适用？|2:analysis:境外云托管是否可接受？|3:analysis:提问截止日期是什么？", "建清单的行为照旧（备忘录 → 分析按优先级）", items);
  ok(buildRfiItems({ memoRfis: Array.from({ length: 25 }, (_, i) => ({ questionZh: `问题 ${i}？` })), synthesisClarifications: null, max: 19 }).length === 19, "max: 19 照旧生效（导出给调研树那一条留一个位置）");

  console.log("\n[翻译请求里没有调研树那一条]");
  // 照 generate-docs 的顺序：建清单（留一个位置）→ 翻译 → 再追加那一条
  const prompts: string[] = [];
  const fake: LlmInvoker = async (req) => {
    prompts.push(req.userPrompt);
    const p = JSON.parse(req.userPrompt) as { items: { i: number; zh: string }[] };
    return { content: JSON.stringify({ items: p.items.map((it) => ({ i: it.i, en: `Please confirm question about ${it.zh.length} characters.` })) }), model: "fake", elapsedMs: 1 };
  };
  const list = buildRfiItems({ memoRfis: null, synthesisClarifications: clars, max: 19 });
  const t1 = await translateRfiToEn(list, { invoker: fake });
  list.push({ n: list.length + 1, questionZh: rfiIn!.questionZh, whyZh: rfiIn!.whyZh, source: "research", questionEn: rfiIn!.questionEn });
  const sent = JSON.parse(prompts[0] ?? "{}") as { items?: Array<{ i: number; zh: string }> };
  ok(prompts.length === 1 && sent.items?.length === 2 && !prompts[0]!.includes(BUYER_QUESTION_ZH) && !prompts[0]!.includes(BUYER_QUESTION_EN), "翻译请求里只有分析的两条，没有调研树那一条", sent);
  ok(t1.translated === 2 && list[2]!.n === 3 && list[2]!.source === "research" && list[2]!.questionEn === BUYER_QUESTION_EN, "那一条追加在最后、连续编号、英文是模板", list);

  console.log("\n[来源列]");
  const html = renderRfiHtml({ projectName: "Bins", tenderNumber: "X-1", buyer: null, questionDeadline: null, closing: null, submitChannel: null, items: [...items, { n: 4, questionZh: BUYER_QUESTION_ZH, whyZh: BUYER_QUESTION_RFI_WHY_ZH, source: "research", questionEn: BUYER_QUESTION_EN }], generatedAt: "2026-11-29 12:00" });
  ok(html.includes('<td class="src">调研树（固定模板，请确认要不要问）</td>'), "调研树那一条的来源写「调研树（固定模板，请确认要不要问）」");
  ok(html.includes('<td class="src">策略备忘录</td>') && (html.match(/<td class="src">文件分析<\/td>/g) ?? []).length === 2, "备忘录与分析的来源写法照旧");
  ok(html.includes(BUYER_QUESTION_EN) && html.includes(`为什么问：${BUYER_QUESTION_RFI_WHY_ZH}`), "英文列是模板、「为什么问」是中性句");

  /* ── 不调模型、不发东西（源码断言） ── */
  console.log("\n[不调模型、不发东西]");
  const code = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const pure = code("src/lib/tender-research-tree/buyer-question.ts");
  const imports = [...pure.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  ok(JSON.stringify(imports) === JSON.stringify(["@/lib/time/core"]), "纯函数文件只引多伦多日期工具（不引库、模型与网络）", imports);
  const read = code("src/lib/tender-research-tree/buyer-question-read.ts");
  ok(
    !/\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw|callStructured|createUnifiedRuntimeInvoker|fetch\(|db\.(projectQuestion|pendingAction|notification|projectEmail)\b|sendMail|gmail/i.test(read),
    "取数文件只读：不写库、不调模型、不碰 RFI 邮件记录、待批卡、通知与发信",
  );
  ok(read.includes("isResearchTreeEnabledForOrg(orgId)") && /if \(!orgId \|\| !isResearchTreeEnabledForOrg\(orgId\)\) return null;/.test(read), "导出取这一条先看开关（关 → 不加）");
  const warns = [...read.matchAll(/console\.(?:warn|error|log|info)\(([\s\S]*?)\);/g)].map((m) => m[1]!);
  ok(
    warns.length === 1 && !/\.message|\.stack|projectId|orgId|String\(e\)|JSON\.stringify/.test(warns[0]!) && warns[0]!.includes("e.name"),
    "导出出错的那一行只写固定文字与错误类名（不写错误内容、项目号或任何资料）",
    warns,
  );
  const gd = code("src/lib/projects/generate/generate-docs.ts");
  ok(
    /if \(input\.orgId && isResearchTreeEnabledForOrg\(input\.orgId\)\) \{\s*try \{\s*const \{ researchBuyerQuestionForRfi \} = await import\("@\/lib\/tender-research-tree\/buyer-question-read"\);/.test(gd),
    "导出：先判开关，开着才在 try 里动态引读取模块",
  );
  const iRead = gd.indexOf("researchBuyerQuestionForRfi(input.orgId");
  const iBuild = gd.indexOf("buildRfiItems(");
  const iTr = gd.indexOf("translateRfiToEn(items");
  const iPush = gd.indexOf('items.push({ n: items.length + 1, questionZh: researchQuestion.questionZh, whyZh: researchQuestion.whyZh, source: "research", questionEn: researchQuestion.questionEn })');
  ok(iRead > 0 && iRead < iBuild && iBuild < iTr && iTr < iPush && gd.includes("...(researchQuestion ? { max: 19 } : {}),"), "导出：取那一条 → 建清单（有那一条时 max 19）→ 翻译 → 追加那一条（永远不进翻译）");
  const gdWarn = /\[generate-docs\] 读调研树没有成功[^`]*`/.exec(gd)?.[0] ?? "";
  ok(gdWarn.includes("e.name") && !/\.message|\.stack|project\.|orgId/.test(gdWarn), "导出出错那一行只写错误类名", gdWarn);

  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
