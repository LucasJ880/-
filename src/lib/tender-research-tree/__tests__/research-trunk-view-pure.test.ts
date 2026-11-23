/**
 * TREE-5 树干结论与页面：纯函数（重查树的计划、每支一行的短状态、顶上的一句话、未追线索、用量）。
 * 无 DB、无网络：npx tsx src/lib/tender-research-tree/__tests__/research-trunk-view-pure.test.ts
 */

import { compileServerAuthoredPlan } from "@/lib/workforce-runtime/plan-compile";
import { TENDER_WORKFORCE_TOOL_DESCRIPTORS } from "@/lib/tender-workforce/tools";
import { ALL_RESEARCH_STEP_KEYS, RERUN_STEPS, RESEARCH_PLAN_TOOLS, buildResearchRerunPlan, buildResearchTreePlan, fullTreeUpstreamOf, isRerunBranchKey, rerunStepKeys } from "../graph";
import { encodeBlockedSites, encodeStepMap, inheritFromOf, inheritedBlockedSitesOf, mergeOutputs, onlyDeclaredUpstream, planInheritance, previousFromOf } from "../rerun";
import { decFromString, parseAmountValue, parseQuantityValue, unitPriceOf } from "../awards";
import { BRANCH_DEFS, BRANCH_STEP_IDS, RESEARCH_STEP_IDS, staticHandoff } from "../fork-rules";
import { priceRangesOf } from "../range";
import { branchRowOf, headlineOf, leadLabelZh, rangePhraseZh, usageTotal, type BranchRowView } from "../trunk-view";
import type { ResearchHandoffV1 } from "../types";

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

const TOOLS = TENDER_WORKFORCE_TOOL_DESCRIPTORS.filter((d) => RESEARCH_PLAN_TOOLS.some((t) => t.name === d.name));

/* ── 重查树的计划 ── */
console.log("\n[重查树的计划]");
{
  const shapes: Record<string, string[]> = {
    [RESEARCH_STEP_IDS.clauses]: ["research_clauses", "research_trunk"],
    [RESEARCH_STEP_IDS.priorAwards]: ["research_prior_awards", "research_wave2_full", "research_wave2_relaxed", "research_verify", "research_trunk"],
    [RESEARCH_STEP_IDS.similar]: ["research_similar", "research_wave2_relaxed", "research_verify", "research_trunk"],
    [RESEARCH_STEP_IDS.wave2Full]: ["research_wave2_full", "research_wave2_relaxed", "research_verify", "research_trunk"],
    [RESEARCH_STEP_IDS.wave2Relaxed]: ["research_wave2_relaxed", "research_verify", "research_trunk"],
  };
  for (const key of BRANCH_STEP_IDS) {
    const plan = buildResearchRerunPlan(key);
    const ids = plan.tasks.map((t) => t.id);
    ok(JSON.stringify(ids) === JSON.stringify(shapes[key]), `重查「${BRANCH_DEFS[key].labelZh}」：计划恰为 ${shapes[key]!.length} 步`, ids);
    const inPlan = new Set(ids);
    ok(plan.tasks.every((t) => (t.dependsOn ?? []).every((d) => inPlan.has(d))), `重查「${BRANCH_DEFS[key].labelZh}」：依赖只指向计划里的步骤`);
    const compiled = compileServerAuthoredPlan({ plan, tools: TOOLS, maxSteps: 8 });
    ok(compiled.ok, `重查「${BRANCH_DEFS[key].labelZh}」：过运行时共享的编译校验`, compiled);
    ok(plan.tasks.every((t) => t.requiresApproval === false && t.workerKey === "tender_worker"), "每步不需审批、由招投标数字员工执行");
    ok(!/\d{3,}/.test(JSON.stringify(plan).replace(/research-handoff\/v1|research-verify\/v1|summaryJson/g, "")), "标题与说明里没有金额与项目信息");
  }
  const prior = buildResearchRerunPlan(RESEARCH_STEP_IDS.priorAwards);
  const relaxed = prior.tasks.find((t) => t.id === RESEARCH_STEP_IDS.wave2Relaxed)!;
  ok(JSON.stringify(relaxed.dependsOn) === JSON.stringify(["research_prior_awards", "research_wave2_full"]), "重查往期同标：乙只依赖计划里的往期同标与甲（条款、同类沿用）", relaxed.dependsOn);
  ok(isRerunBranchKey("research_similar") && !isRerunBranchKey("research_verify") && !isRerunBranchKey("research_trunk") && !isRerunBranchKey("x"), "只有五支能重新查");
  ok(Object.keys(RERUN_STEPS).length === 5, "五种重查计划");
  ok(buildResearchTreePlan().tasks.length === 7, "整棵树的计划不变（七步）");
}

/* ── 每支一行 ── */
console.log("\n[每支一行的短状态]");
const handoff = (key: (typeof BRANCH_STEP_IDS)[number], over: Partial<ResearchHandoffV1>) => ({ researchHandoff: { ...staticHandoff(BRANCH_DEFS[key], "unavailable", "x"), ...over } });
{
  const blocked = branchRowOf({
    key: RESEARCH_STEP_IDS.priorAwards,
    jobOpen: false,
    step: { status: "completed", outputJson: handoff(RESEARCH_STEP_IDS.priorAwards, { status: "blocked", notFound: [{ reason: "blocked", messageZh: "被挡：这一支要读的站都被挡了" }], blockedSites: [{ site: "www.example-city.ca", messageZh: "这是登录页，未读取" }], usage: { searches: 3, reads: 2, modelCalls: 4, blockedSites: 1, elapsedMs: 1 } }) },
  });
  ok(blocked.status === "blocked" && blocked.statusZh === "被挡" && blocked.blockedZh[0] === "www.example-city.ca被挡：这是登录页，未读取" && blocked.usage.reads === 2, "被挡的一支：短状态「被挡」，有被挡的站与原因", blocked);
  const pending = branchRowOf({ key: RESEARCH_STEP_IDS.similar, jobOpen: true, step: { status: "running", outputJson: null } });
  ok(pending.status === "pending" && pending.statusZh === "在查" && !pending.rerunnable, "Job 在查、步骤没完成：在查，不能重新查");
  const stopped = branchRowOf({ key: RESEARCH_STEP_IDS.similar, jobOpen: false, step: { status: "pending", outputJson: null } });
  ok(stopped.status === "stopped" && stopped.statusZh === "停下了" && stopped.rerunnable, "Job 停了、步骤没完成：停下了，可以重新查");
  const notNeeded = branchRowOf({ key: RESEARCH_STEP_IDS.wave2Full, jobOpen: false, step: { status: "completed", outputJson: handoff(RESEARCH_STEP_IDS.wave2Full, { status: "not_needed", statusZh: "无需追查", notFound: [], reasonZh: "无需追查：往期同标查到了 2 条" }) } });
  ok(notNeeded.statusZh === "无需追查" && !notNeeded.rerunnable && notNeeded.reasonZh === "无需追查：往期同标查到了 2 条", "无需追查：不能重新查，理由照写");
  const legacy = branchRowOf({ key: RESEARCH_STEP_IDS.verify, jobOpen: false, step: null, absent: true });
  ok(legacy.status === "not_checked" && legacy.statusZh === "未核对", "旧单没有核对一步：未核对");
  const inherited = branchRowOf({ key: RESEARCH_STEP_IDS.clauses, jobOpen: true, inherited: true, step: { status: "completed", outputJson: handoff(RESEARCH_STEP_IDS.clauses, { status: "none", statusZh: "都未写明", notFound: [] }) } });
  ok(inherited.inherited && inherited.statusZh === "都未写明", "重查树里沿用的一支：照它的短状态，标沿用");
  const weird = { researchHandoff: { ...staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.similar], "found", "x"), notFound: [null, { messageZh: 5 }, { messageZh: "没查到 A" }], blockedSites: "oops", records: [null, { recordId: "r1" }] } };
  let weirdRow: BranchRowView | null = null;
  try {
    weirdRow = branchRowOf({ key: RESEARCH_STEP_IDS.similar, jobOpen: false, step: { status: "completed", outputJson: weird } });
  } catch {
    weirdRow = null;
  }
  ok(weirdRow !== null && weirdRow.blockedZh.length === 0 && JSON.stringify(weirdRow.messagesZh) === JSON.stringify(["没查到 A"]) && JSON.stringify(weirdRow.recordIds) === JSON.stringify(["r1"]), "交接单形状不对（不是数组、里面有 null）：不出错，跳过坏的", weirdRow);
  const dup = branchRowOf({ key: RESEARCH_STEP_IDS.verify, jobOpen: false, step: { status: "completed", outputJson: { researchHandoff: { ...staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.verify] ?? BRANCH_DEFS[RESEARCH_STEP_IDS.similar], "none", "没有要核对的"), reasonZh: "各支没有交回授标记录，没有要核对的", notFound: [{ reason: "none", messageZh: "各支没有交回授标记录，没有要核对的" }] } } } });
  ok(dup.messagesZh.length === 0 && dup.reasonZh === "各支没有交回授标记录，没有要核对的", "原因句与理由句相同：只写一遍", dup);
  const rows = [blocked, pending, notNeeded];
  ok(JSON.stringify(usageTotal(rows)) === JSON.stringify({ searches: 3, reads: 2, modelCalls: 4 }), "全树用量合计");
}

/* ── 一句话 ── */
console.log("\n[顶上的一句话（表驱动）]");
{
  const row = (key: string, status: BranchRowView["status"]): BranchRowView => ({ key, labelZh: key, status, statusZh: status, reasonZh: null, messagesZh: [], blockedZh: [], usage: { searches: 0, reads: 0, modelCalls: 0 }, inherited: false, recordIds: [], rerunnable: true });
  const five = (s: BranchRowView["status"]) => BRANCH_STEP_IDS.map((k) => row(k, s));
  // 验收合成数：从原始的合同额与数量算单价（10000 个 / 230000、8000 个 / 200000、12500 个 / 262500 → 23.00 / 25.00 / 21.00），
  // 再进 TREE-4 的区间纯函数——验收 2（单价）与验收 3（区间与一句话）在一条链上
  const raw = [
    ["a", "$230,000", "10,000"],
    ["b", "$200,000", "8,000"],
    ["c", "$262,500", "12,500"],
  ] as const;
  const recs = raw.map(([id, amount, qty]) => ({ recordId: id, verified: true, excluded: false, unitPrice: unitPriceOf(parseAmountValue(amount)!, parseQuantityValue(qty)), currency: "CAD" as const, basis: ["freight" as const] }));
  ok(JSON.stringify(recs.map((r) => r.unitPrice)) === JSON.stringify(["23.00", "25.00", "21.00"]), "原始数算出的单价 23.00 / 25.00 / 21.00", recs.map((r) => r.unitPrice));
  const ranges = priceRangesOf(recs);
  const short = priceRangesOf(recs.map((r, i) => (i === 2 ? { ...r, verified: false } : r)));
  ok(short.length === 0, "其中一条没核实：不足 3 笔，算不出区间");
  void decFromString;
  const cases: Array<[string, Parameters<typeof headlineOf>[0], string]> = [
    ["没有树", { job: null, rows: [], records: null, ranges: [] }, "还没有调研"],
    ["在查", { job: { open: true }, rows: [row(BRANCH_STEP_IDS[0], "found"), row(BRANCH_STEP_IDS[1], "pending"), row(BRANCH_STEP_IDS[2], "found"), row(BRANCH_STEP_IDS[3], "pending"), row(BRANCH_STEP_IDS[4], "pending")], records: null, ranges: [] }, "正在查…（已查完 2 / 5 支）"],
    ["有区间（验收合成数）", { job: { open: false }, rows: five("found"), records: { total: 3, verified: 3, legacy: false }, ranges }, "3 条里 3 条已核实；单价（加元，含运费）21.00–25.00，中位 23.00（3 笔不同的授标）；仅供报价参考，报价由人定"],
    ["不足 3 笔", { job: { open: false }, rows: five("found"), records: { total: 3, verified: 2, legacy: false }, ranges: short }, "3 条里 2 条已核实；已核实且口径、币种一致的不足 3 笔，只列事实，不给区间"],
    ["没有记录（被挡、到上限）", { job: { open: false }, rows: [row(BRANCH_STEP_IDS[0], "found"), row(BRANCH_STEP_IDS[1], "blocked"), row(BRANCH_STEP_IDS[2], "limit"), row(BRANCH_STEP_IDS[3], "not_needed"), row(BRANCH_STEP_IDS[4], "not_needed")], records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "没有查到授标记录：有网站被挡、查询次数用完"],
    ["没有记录（都没查到）", { job: { open: false }, rows: five("none"), records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "没有查到授标记录"],
    ["没有记录（未接通、有的停下了）", { job: { open: false }, rows: [row(BRANCH_STEP_IDS[0], "found"), row(BRANCH_STEP_IDS[1], "unavailable"), row(BRANCH_STEP_IDS[2], "stopped"), row(BRANCH_STEP_IDS[3], "none"), row(BRANCH_STEP_IDS[4], "none")], records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "没有查到授标记录：有的支没接通、有的支中途停下了"],
    ["旧单未核对", { job: { open: false }, rows: five("found"), records: { total: 4, verified: 0, legacy: true }, ranges: [] }, "4 条记录都未核对，不给区间"],
    ["停下了", { job: { open: false }, rows: five("stopped"), records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "调研停下了，没有查完；可以重新查"],
    ["停下了、查到过记录", { job: { open: false, stopped: true }, rows: five("found"), records: { total: 3, verified: 1, legacy: false }, ranges: [] }, "调研停下了，没有查完；3 条里 1 条已核实；已核实且口径、币种一致的不足 3 笔，只列事实，不给区间"],
    ["停下了、没有记录", { job: { open: false, stopped: true }, rows: five("none"), records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "调研停下了，没有查完；可以重新查"],
  ];
  for (const [name, input, want] of cases) {
    const got = headlineOf(input);
    ok(got === want, `一句话：${name}`, { got, want });
  }
  const two = [...ranges, { currency: "USD" as const, basis: ["installation" as const], count: 3, min: "1.00", max: "3.00", median: "2.00", recordIds: [] }];
  ok(/另有 1 组口径或币种不同的区间，列在下面/.test(headlineOf({ job: { open: false }, rows: five("found"), records: { total: 6, verified: 6, legacy: false }, ranges: two })), "多个区间：取笔数最多的一个，后面写另有几组");
  ok(rangePhraseZh({ currency: "USD", basis: ["installation", "multi_year"], count: 4, min: "1.00", max: "9.00", median: "5.00", recordIds: [] }) === "单价（美元，含安装、多年期）1.00–9.00，中位 5.00（4 笔不同的授标）", "区间的说法：口径与币种用中文");
  ok(!/[a-z_]{4,}/.test(cases.map(([, i]) => headlineOf(i)).join("")), "一句话里没有英文代码");
}

/* ── 重查树的沿用表 ── */
console.log("\n[重查树：沿用表、合并、只并声明的上游]");
{
  const full = new Set(ALL_RESEARCH_STEP_KEYS);
  const allDone = new Set(ALL_RESEARCH_STEP_KEYS);
  // 整棵树查完 → 重查同类项目：计划 = 同类、第二波乙、核对、树干；其余三步沿用 K0
  const p1 = planInheritance({ branchKey: RESEARCH_STEP_IDS.similar, baseJobId: "K0", basePlanKeys: full, baseCompleted: allDone, baseInheritFrom: {} });
  ok(JSON.stringify([...p1.steps].sort()) === JSON.stringify([...RERUN_STEPS.research_similar].sort()), "查完的树上重查同类项目：计划只有那四步", [...p1.steps]);
  ok(JSON.stringify(p1.inheritFrom) === JSON.stringify({ research_clauses: "K0", research_prior_awards: "K0", research_wave2_full: "K0" }), "沿用表：条款、往期同标、第二波甲 → K0", p1.inheritFrom);
  ok(p1.previousFrom.research_similar === "K0" && p1.previousFrom.research_verify === "K0", "计划里的步骤记下上一次的来源（停在中途时退回显示）");
  // 连续重查 6 次：沿用表一直指向最早那一棵（不按层数截断）
  let base = { id: "K0", plan: full, done: allDone, inherit: {} as Record<string, string> };
  for (let i = 1; i <= 6; i++) {
    const p = planInheritance({ branchKey: RESEARCH_STEP_IDS.similar, baseJobId: base.id, basePlanKeys: base.plan, baseCompleted: base.done, baseInheritFrom: base.inherit });
    base = { id: `K${i}`, plan: p.steps, done: new Set(p.steps), inherit: p.inheritFrom };
  }
  ok(base.inherit.research_clauses === "K0" && base.inherit.research_prior_awards === "K0" && base.inherit.research_wave2_full === "K0", "连续重查 6 次：没重查过的支仍沿用最早那一棵", base.inherit);
  // 上一棵是重查树、停在中途（往期同标查完、核对没做）→ 再重查条款：核对与它影响的并进新计划，不往更早一棵取
  const k1Plan = new Set(RERUN_STEPS.research_prior_awards);
  const k1Done = new Set([RESEARCH_STEP_IDS.priorAwards]);
  const p2 = planInheritance({ branchKey: RESEARCH_STEP_IDS.clauses, baseJobId: "K1", basePlanKeys: k1Plan, baseCompleted: k1Done, baseInheritFrom: { research_clauses: "K0", research_similar: "K0" } });
  ok(p2.steps.has(RESEARCH_STEP_IDS.verify) && p2.steps.has(RESEARCH_STEP_IDS.wave2Full) && p2.steps.has(RESEARCH_STEP_IDS.wave2Relaxed) && p2.steps.has(RESEARCH_STEP_IDS.clauses), "上一棵停在中途：没做完的步骤并进新计划", [...p2.steps]);
  ok(p2.inheritFrom.research_prior_awards === "K1" && p2.inheritFrom.research_similar === "K0" && !("research_verify" in p2.inheritFrom), "做完的照沿用（往期同标 → K1、同类 → K0），没做完的核对不往更早一棵取", p2.inheritFrom);
  ok(JSON.stringify([...rerunStepKeys(RESEARCH_STEP_IDS.clauses, [])].sort()) === JSON.stringify(["research_clauses", "research_trunk"]), "什么都沿用得到：重查条款只有两步");
  ok(buildResearchRerunPlan(RESEARCH_STEP_IDS.clauses, p2.steps).tasks.every((t) => (t.dependsOn ?? []).every((d) => p2.steps.has(d))), "并进来的计划：依赖只指向计划里的步骤");
  const compiled = compileServerAuthoredPlan({ plan: buildResearchRerunPlan(RESEARCH_STEP_IDS.clauses, p2.steps), tools: TOOLS, maxSteps: 8 });
  ok(compiled.ok, "并进来的计划过运行时共享的编译校验", compiled);
  // 合并：本树优先、先给的层优先、null 跳过
  const merged = mergeOutputs({ a: 1, b: null }, { a: 2, b: 3, c: 4 }, { c: 5, d: 6 });
  ok(merged.a === 1 && merged.b === 3 && merged.c === 4 && merged.d === 6 && Object.keys(merged).length === 4, "合并：本树优先，近的一层优先，null 跳过", merged);
  // 只并声明的上游：第二波乙不拿沿用来的核对；第一波的支什么都不拿
  const up = onlyDeclaredUpstream(RESEARCH_STEP_IDS.wave2Relaxed, { research_similar: 1, research_wave2_full: 2, research_verify: 3, research_clauses: 4 });
  ok(!("research_verify" in up) && up.research_similar === 1 && up.research_clauses === 4 && Object.keys(onlyDeclaredUpstream(RESEARCH_STEP_IDS.similar, { research_clauses: 1, research_verify: 2 })).length === 0, "只并这一步在整棵树里声明的上游（第二波乙不拿核对；第一波什么都不拿）", up);
  ok(fullTreeUpstreamOf(RESEARCH_STEP_IDS.verify).length === 5 && !fullTreeUpstreamOf(RESEARCH_STEP_IDS.verify).includes(RESEARCH_STEP_IDS.trunk), "核对的上游是五支");
  // 元数据读法：形状不对的丢掉，不收树干、不收不认识的键
  const enc = encodeStepMap({ research_clauses: "K0", research_trunk: "K0", evil: "K9", research_similar: "K 1" });
  ok(JSON.stringify(inheritFromOf({ researchInheritFrom: enc })) === JSON.stringify({ research_clauses: "K0" }), "沿用表（元数据里是一串字符）：只收认识的步骤键、不收树干、Job 编号要像编号", enc);
  ok(JSON.stringify(inheritFromOf({ researchInheritFrom: { research_clauses: "K0" } })) === "{}" && JSON.stringify(previousFromOf(null)) === "{}", "形状不对（不是字符串）的当没有");
  const sites = encodeBlockedSites(["merx.com", "merx.com", "bad site", ...Array.from({ length: 60 }, (_, i) => `site${i}.example.ca`)]);
  ok(sites.length <= 500 && inheritedBlockedSitesOf({ researchInheritedBlockedSites: sites })[0] === "merx.com" && !inheritedBlockedSitesOf({ researchInheritedBlockedSites: sites }).includes("bad site"), "被挡的站：去重、不收怪写法、整串不超过 500 字（运行时的元数据上限）", sites.length);
}

/* ── 未追线索 ── */
console.log("\n[未追线索的中文名]");
{
  ok(leadLabelZh("reverse_winner") === "反查中标方" && leadLabelZh("exfiltrate_secrets") === "其它建议", "认识的显示中文名，其余「其它建议」");
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
