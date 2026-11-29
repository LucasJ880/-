/**
 * TREE-8 直接问采购方：纯函数（触发真值表（只看往期同标一支）、提问截止日与多伦多日期（UTC 零点当作只填了日期）、问题与邮件模板、RFI 问题清单的第三种来源与去重、
 * 翻译只送没有英文的项）。无 DB、无网络、不调真实模型：
 *   npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-pure.test.ts
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUYER_QUESTION_BRANCH_KEYS,
  BUYER_QUESTION_EN,
  BUYER_QUESTION_REASON_ZH,
  BUYER_QUESTION_ZH,
  buyerEmailDraftOf,
  buyerQuestionRfiInputOf,
  buyerQuestionTriggered,
  buyerQuestionViewOf,
  firstYmdIn,
  hasChinese,
  plainLineOf,
  questionDeadlineOf,
  questionDeadlinePassed,
  tenderNumberOf,
  type BuyerQuestionRecordInput,
} from "../buyer-question";
import { RESEARCH_STEP_IDS } from "../fork-rules";
import { RFI_SOURCE_ZH, buildRfiItems, renderRfiHtml, translateRfiToEn } from "@/lib/projects/generate/rfi-export";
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
const rec = (over: Partial<BuyerQuestionRecordInput> = {}): BuyerQuestionRecordInput => ({
  branchKey: PRIOR,
  winner: "Acme Bins Ltd",
  amount: "230000.00",
  excluded: false,
  status: "verified",
  ...over,
});
const row = (key: string, status: string) => ({ key, status });
const trig = (records: BuyerQuestionRecordInput[], priorStatus: string | null = "none") =>
  buyerQuestionTriggered({ prior: priorStatus === null ? null : row(PRIOR, priorStatus), records });

async function main() {
  /* ── 触发真值表（D1） ── */
  console.log("\n[什么时候问]");
  ok(BUYER_QUESTION_BRANCH_KEYS.priorAwards === PRIOR && Object.keys(BUYER_QUESTION_BRANCH_KEYS).length === 1, "只认往期同标一支，步骤号与分支定义一致");
  ok(trig([rec({ amount: null })]) === true, "只有中标方、没有金额：问");
  ok(trig([rec({ winner: null })]) === true, "只有金额、没有中标方：问");
  ok(trig([rec({ winner: null }), rec({ amount: null })]) === true, "一条只有中标方、另一条只有金额（凑不成一笔）：问");
  ok(trig([rec()]) === false, "一条两者都有：不问");
  ok(trig([rec({ excluded: true, status: "excluded" })]) === true, "两者都有但被人工剔除：问");
  ok(trig([rec({ status: "rejected" })]) === true, "两者都有但核对被拒：问");
  ok(trig([rec({ status: "rejected" }), rec({ excluded: true })]) === true, "被拒的与被剔除的都不算");
  for (const s of ["single_source", "contradicted", "name_pending", "basis_unclear", "unverifiable", "not_checked"]) {
    ok(trig([rec({ status: s })]) === false, `两者都有、核对是「${s}」（没被拒）：照样算查到，不问`);
  }
  ok(trig([rec({ amount: null }), rec({ branchKey: FULL })]) === true, "往期同标没有两者都有的、补查一支有一条两者都有：仍然问（补查找的是别家的同类合同）");
  ok(trig([rec({ branchKey: RESEARCH_STEP_IDS.similar }), rec({ branchKey: RESEARCH_STEP_IDS.wave2Relaxed }), rec({ branchKey: FULL })]) === true, "同类项目三支（初查 / 补查 / 放宽）里都有：都不算，问");
  ok(trig([rec({ branchKey: FULL }), rec()]) === false, "往期同标里有一条两者都有：不问（补查有没有都一样）");
  ok(trig([rec({ winner: "   ", amount: "230000.00" })]) === true && trig([rec({ amount: " " })]) === true, "空白的中标方或金额按没有算");
  ok(trig([], "pending") === false, "往期同标还在查：不问");
  ok(trig([], "flag_off") === false, "往期同标未开启：不问");
  ok(trig([], null) === false, "这棵树里没有往期同标一行（还没跑到 / 没有树）：不问");
  for (const s of ["none", "blocked", "limit", "unavailable", "stopped", "found"]) ok(trig([], s) === true, `往期同标「${s}」、没有能用的记录：问`);
  ok(
    buyerQuestionTriggered({ prior: row(PRIOR, "none"), records: [] }) === true && buyerQuestionTriggered({ prior: row(PRIOR, "stopped"), records: [] }) === true,
    "往期同标查完或停下就算不在查（不再等补查查完）",
  );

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
  ok(zhName.body.startsWith("Dear Contracting Authority,\n") && zhName.body.endsWith("\nThank you."), "正文以「Dear Contracting Authority,」开头、「Thank you.」结尾");
  ok(["1. The name of the successful supplier;", "2. The total contract value;", "3. The contract period."].every((q) => zhName.body.includes(`\n${q}\n`) || zhName.body.includes(`\n${q}`)), "正文列出三问", zhName.body);
  const enName = buyerEmailDraftOf({ tenderNumber: "24062-27-057", projectName: "Waste Bins Supply" });
  ok(enName.body.includes("solicitation 24062-27-057 (Waste Bins Supply),"), "项目名是英文：正文带项目名", enName.body);
  const noNum = buyerEmailDraftOf({ tenderNumber: null, projectName: null });
  ok(noNum.subject === "Clarification request" && noNum.body.includes("With reference to this solicitation,"), "没有编号：主题「Clarification request」", noNum);
  ok(buyerEmailDraftOf({ tenderNumber: "  ", projectName: "Waste Bins" }).subject === "Clarification request", "编号是空白：按没有算");
  const dirty = buyerEmailDraftOf({ tenderNumber: "2406\n2-27\u0007-057\u200b", projectName: "Bins\r\nSubject: hacked\u202e" });
  ok(!/[\n\r\u0007\u200b\u202e]/.test(dirty.subject) && dirty.subject === "Clarification request – 2406 2-27 -057", "编号里的换行、控制字符、零宽字符都去掉，主题只有一行", dirty.subject);
  ok(dirty.body.split("\n").length === noNum.body.split("\n").length && dirty.body.includes("(Bins Subject: hacked)"), "项目名里的换行去掉：正文行数不变（不能插出新的一行）", dirty.body);
  const long = buyerEmailDraftOf({ tenderNumber: "N".repeat(300), projectName: "P".repeat(300) });
  ok(long.subject === `Clarification request – ${"N".repeat(200)}` && long.body.includes(`(${"P".repeat(200)})`) && !long.body.includes("P".repeat(201)), "编号与项目名各 ≤200 字");
  ok(plainLineOf("😀".repeat(201))?.length === 400 && plainLineOf(12) === null && plainLineOf("\n\t ") === null, "按字符截（不劈开表情）；不是文字或全是空白 → 没有");
  ok(!/\$|\d{3},\d{3}|margin|estimate|price/i.test(enName.body), "邮件里没有金额、估值、毛利或报价的字样");
  ok(tenderNumberOf("RFT-2026-01", "24062-27-057") === "RFT-2026-01", "招标编号：项目字段优先");
  ok(tenderNumberOf(null, "24062-27-057") === "24062-27-057" && tenderNumberOf("", "HRM-2026-0395") === "HRM-2026-0395", "没填项目字段：用分析出的编号");
  ok(tenderNumberOf(null, "招标编号为 24062-27-057") === null, "分析出的那句话含中文：不用（宁可不写编号）");
  ok(hasChinese("招标") && hasChinese("（。") && !hasChinese("Bins (2026)") && !hasChinese("Café Ünïcode"), "含中文的判断：汉字与中文标点");

  /* ── 读取接口里的那一条 ── */
  console.log("\n[这一条]");
  const v = buyerQuestionViewOf({ triggered: true, deadline: today, now: NOW, tenderNumber: "24062-27-057", projectName: "Waste Bins Supply" });
  ok(
    v !== null &&
      v.questionZh === BUYER_QUESTION_ZH &&
      v.questionEn === BUYER_QUESTION_EN &&
      v.emailSubject === "Clarification request – 24062-27-057" &&
      v.emailBody === enName.body &&
      v.deadline.date === "2026-11-29" &&
      v.deadline.source === "project",
    "触发且没过截止日：问题、英文问题、邮件主题与正文、截止日与来源",
    v,
  );
  ok(buyerQuestionViewOf({ triggered: false, deadline: today, now: NOW, tenderNumber: null, projectName: null }) === null, "不触发：没有");
  ok(buyerQuestionViewOf({ triggered: true, deadline: yesterday, now: NOW, tenderNumber: null, projectName: null }) === null, "过了截止日：没有");
  const vu = buyerQuestionViewOf({ triggered: true, deadline: unknown, now: NOW, tenderNumber: null, projectName: null });
  ok(vu !== null && vu.deadline.date === null && vu.deadline.source === null, "认不出截止日：照常有，截止日为空", vu);
  const a = buyerQuestionViewOf({ triggered: true, deadline: today, now: NOW, tenderNumber: "X-1", projectName: "Bins" });
  const b = buyerQuestionViewOf({ triggered: true, deadline: today, now: NOW, tenderNumber: "X-1", projectName: "Bins" });
  ok(JSON.stringify(a) === JSON.stringify(b), "同样的输入、同一天：算出来一样（现算不存）");
  const rfiIn = buyerQuestionRfiInputOf(v);
  ok(rfiIn?.questionZh === BUYER_QUESTION_ZH && rfiIn.whyZh === BUYER_QUESTION_REASON_ZH && rfiIn.questionEn === BUYER_QUESTION_EN && buyerQuestionRfiInputOf(null) === null, "RFI 清单那一条：中文、理由、模板英文；没有这一条为 null");

  /* ── RFI 问题清单（D4） ── */
  console.log("\n[RFI 问题清单里的那一条]");
  const clars = [
    { questionZh: "提问截止日期是什么？", reasonZh: "文件未给", priority: "MEDIUM" },
    { questionZh: "境外云托管是否可接受？", reasonZh: "PIIDPA", priority: "BLOCKING" },
  ];
  const items = buildRfiItems({ memoRfis: null, synthesisClarifications: clars, researchQuestions: [rfiIn!] });
  const last = items[items.length - 1]!;
  ok(
    items.length === 3 && last.source === "research" && last.n === 3 && last.questionZh === BUYER_QUESTION_ZH && last.questionEn === BUYER_QUESTION_EN && last.whyZh === BUYER_QUESTION_REASON_ZH,
    "第三种来源排在分析之后、连续编号、英文是模板",
    items,
  );
  ok(items.slice(0, 2).every((i) => i.source === "analysis" && i.questionEn === null), "前两种来源的英文照旧是空的（等翻译）");
  const memoFirst = buildRfiItems({ memoRfis: [{ questionZh: "保险要求是否适用？" }], synthesisClarifications: clars, researchQuestions: [rfiIn!] });
  ok(memoFirst.map((i) => i.source).join(",") === "memo,analysis,analysis,research", "备忘录 → 分析 → 调研树", memoFirst.map((i) => i.source));
  const dup = buildRfiItems({ memoRfis: null, synthesisClarifications: [{ questionZh: "上一期同类合同的中标方、合同额与合同期，是否可以提供", priority: "HIGH" }], researchQuestions: [rfiIn!] });
  ok(dup.length === 1 && dup[0]!.source === "analysis", "分析里已经有同一问（标点不同）：不重复，留分析那一条", dup);
  const capped = buildRfiItems({ memoRfis: Array.from({ length: 20 }, (_, i) => ({ questionZh: `问题 ${i}？` })), synthesisClarifications: null, researchQuestions: [rfiIn!] });
  ok(capped.length === 20 && capped.every((i) => i.source === "memo"), "同样受 20 条上限（排在最后的先被截掉）");
  ok(buildRfiItems({ memoRfis: null, synthesisClarifications: clars }).every((i) => i.source === "analysis") && buildRfiItems({ memoRfis: null, synthesisClarifications: clars, researchQuestions: null }).length === 2, "没有调研树那一条：与今天一致");

  console.log("\n[翻译只送没有英文的]");
  const prompts: string[] = [];
  const fake: LlmInvoker = async (req) => {
    prompts.push(req.userPrompt);
    const p = JSON.parse(req.userPrompt) as { items: { i: number; zh: string }[] };
    return { content: JSON.stringify({ items: p.items.map((it) => ({ i: it.i, en: `Please confirm question about ${it.zh.length} characters.` })) }), model: "fake", elapsedMs: 1 };
  };
  const t1 = await translateRfiToEn(items, { invoker: fake });
  const sent = JSON.parse(prompts[0] ?? "{}") as { items?: Array<{ i: number; zh: string }> };
  ok(prompts.length === 1 && sent.items?.length === 2 && sent.items.map((x) => x.zh).join("|") === "境外云托管是否可接受？|提问截止日期是什么？", "翻译请求里只有那两条分析的问题", sent);
  ok(!prompts[0]!.includes(BUYER_QUESTION_ZH), "调研树那一条不送去翻译");
  ok(t1.translated === 2 && t1.failed === 0 && items[0]!.questionEn?.startsWith("Please confirm") === true && items[1]!.questionEn?.startsWith("Please confirm") === true, "译文回写到对的那两条", items.map((i) => i.questionEn));
  ok(items[2]!.questionEn === BUYER_QUESTION_EN, "调研树那一条的英文不被改");
  prompts.length = 0;
  const t2 = await translateRfiToEn(items, { invoker: fake });
  ok(prompts.length === 0 && t2.llmCalls === 0 && t2.translated === 0 && t2.failed === 0, "全都有英文：不请求模型", t2);
  const onlyResearch = buildRfiItems({ memoRfis: null, synthesisClarifications: null, researchQuestions: [rfiIn!] });
  const t3 = await translateRfiToEn(onlyResearch, { invoker: fake });
  ok(prompts.length === 0 && t3.llmCalls === 0 && onlyResearch[0]!.questionEn === BUYER_QUESTION_EN, "清单里只有调研树那一条：不请求模型");
  const bad: LlmInvoker = async () => {
    throw new Error("boom");
  };
  const mixed = buildRfiItems({ memoRfis: null, synthesisClarifications: clars, researchQuestions: [rfiIn!] });
  const t4 = await translateRfiToEn(mixed, { invoker: bad });
  ok(t4.translated === 0 && t4.failed === 2 && mixed[2]!.questionEn === BUYER_QUESTION_EN, "模型坏了：只算送去的两条失败，调研树那一条的英文还在", t4);

  console.log("\n[来源列]");
  const html = renderRfiHtml({ projectName: "Bins", tenderNumber: "X-1", buyer: null, questionDeadline: null, closing: null, submitChannel: null, items: memoFirst.map((i) => ({ ...i })), generatedAt: "2026-11-29 12:00" });
  ok(RFI_SOURCE_ZH.research === "调研树（待确认）" && html.includes('<td class="src">调研树（待确认）</td>'), "调研树那一条的来源写「调研树（待确认）」");
  ok(html.includes('<td class="src">策略备忘录</td>') && (html.match(/<td class="src">文件分析<\/td>/g) ?? []).length === 2, "备忘录与分析的来源写法照旧");
  ok(html.includes(BUYER_QUESTION_EN) && html.includes(`为什么问：${BUYER_QUESTION_REASON_ZH}`), "英文列是模板、中文列写为什么问");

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
  ok(gd.includes("researchQuestions: researchQuestion ? [researchQuestion] : null") && gd.indexOf("researchBuyerQuestionForRfi(") < gd.indexOf("buildRfiItems(") && gd.indexOf("buildRfiItems(") < gd.indexOf("translateRfiToEn("), "导出：先取调研树那一条，再建清单、再翻译");

  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
