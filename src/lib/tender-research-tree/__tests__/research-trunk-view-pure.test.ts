/**
 * TREE-5 树干结论与页面：纯函数（重查树的计划、每支一行的短状态、顶上的一句话、未追线索、用量）。
 * 无 DB、无网络：npx tsx src/lib/tender-research-tree/__tests__/research-trunk-view-pure.test.ts
 */

import { compileServerAuthoredPlan } from "@/lib/workforce-runtime/plan-compile";
import { TENDER_WORKFORCE_TOOL_DESCRIPTORS } from "@/lib/tender-workforce/tools";
import { RERUN_STEPS, RESEARCH_PLAN_TOOLS, buildResearchRerunPlan, buildResearchTreePlan, isRerunBranchKey } from "../graph";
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
  const rows = [blocked, pending, notNeeded];
  ok(JSON.stringify(usageTotal(rows)) === JSON.stringify({ searches: 3, reads: 2, modelCalls: 4 }), "全树用量合计");
}

/* ── 一句话 ── */
console.log("\n[顶上的一句话（表驱动）]");
{
  const row = (key: string, status: BranchRowView["status"]): BranchRowView => ({ key, labelZh: key, status, statusZh: status, reasonZh: null, messagesZh: [], blockedZh: [], usage: { searches: 0, reads: 0, modelCalls: 0 }, inherited: false, recordIds: [], rerunnable: true });
  const five = (s: BranchRowView["status"]) => BRANCH_STEP_IDS.map((k) => row(k, s));
  // 验收合成数：10000 个 / 230000、8000 个 / 200000、12500 个 / 262500 → 23.00 / 25.00 / 21.00
  const ranges = priceRangesOf([
    { recordId: "a", verified: true, excluded: false, unitPrice: "23.00", currency: "CAD", basis: ["freight"] },
    { recordId: "b", verified: true, excluded: false, unitPrice: "25.00", currency: "CAD", basis: ["freight"] },
    { recordId: "c", verified: true, excluded: false, unitPrice: "21.00", currency: "CAD", basis: ["freight"] },
  ]);
  const cases: Array<[string, Parameters<typeof headlineOf>[0], string]> = [
    ["没有树", { job: null, rows: [], records: null, ranges: [] }, "还没有调研"],
    ["在查", { job: { open: true }, rows: [row(BRANCH_STEP_IDS[0], "found"), row(BRANCH_STEP_IDS[1], "pending"), row(BRANCH_STEP_IDS[2], "found"), row(BRANCH_STEP_IDS[3], "pending"), row(BRANCH_STEP_IDS[4], "pending")], records: null, ranges: [] }, "正在查…（已查完 2 / 5 支）"],
    ["有区间（验收合成数）", { job: { open: false }, rows: five("found"), records: { total: 3, verified: 3, legacy: false }, ranges }, "3 条里 3 条已核实；含运费的加元单价 21.00–25.00，中位 23.00（3 笔不同的授标）"],
    ["不足 3 笔", { job: { open: false }, rows: five("found"), records: { total: 3, verified: 2, legacy: false }, ranges: [] }, "3 条里 2 条已核实；已核实且口径一致的不足 3 笔，只列事实，不给区间"],
    ["没有记录（被挡、到上限）", { job: { open: false }, rows: [row(BRANCH_STEP_IDS[0], "found"), row(BRANCH_STEP_IDS[1], "blocked"), row(BRANCH_STEP_IDS[2], "limit"), row(BRANCH_STEP_IDS[3], "not_needed"), row(BRANCH_STEP_IDS[4], "not_needed")], records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "没有查到授标记录：被挡、到上限"],
    ["没有记录（都没查到）", { job: { open: false }, rows: five("none"), records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "没有查到授标记录：没查到"],
    ["旧单未核对", { job: { open: false }, rows: five("found"), records: { total: 4, verified: 0, legacy: true }, ranges: [] }, "4 条记录都未核对，不给区间"],
    ["停下了", { job: { open: false }, rows: five("stopped"), records: { total: 0, verified: 0, legacy: false }, ranges: [] }, "调研停下了，没有查完；可以重新查"],
  ];
  for (const [name, input, want] of cases) {
    const got = headlineOf(input);
    ok(got === want, `一句话：${name}`, { got, want });
  }
  const two = [...ranges, { currency: "USD" as const, basis: ["installation" as const], count: 3, min: "1.00", max: "3.00", median: "2.00", recordIds: [] }];
  ok(/另有 1 组口径或币种不同的区间/.test(headlineOf({ job: { open: false }, rows: five("found"), records: { total: 6, verified: 6, legacy: false }, ranges: two })), "多个区间：取笔数最多的一个，后面写另有几组");
  ok(rangePhraseZh({ currency: "USD", basis: ["installation", "multi_year"], count: 4, min: "1.00", max: "9.00", median: "5.00", recordIds: [] }) === "含安装、多年期的美元单价 1.00–9.00，中位 5.00（4 笔不同的授标）", "区间的说法：口径与币种用中文");
  ok(!/[a-z_]{4,}/.test(cases.map(([, i]) => headlineOf(i)).join("")), "一句话里没有英文代码");
}

/* ── 未追线索 ── */
console.log("\n[未追线索的中文名]");
{
  ok(leadLabelZh("reverse_winner") === "反查中标方" && leadLabelZh("exfiltrate_secrets") === "其它建议", "认识的显示中文名，其余「其它建议」");
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
