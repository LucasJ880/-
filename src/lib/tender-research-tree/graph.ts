/**
 * 情报调研树的计划（服务端写死，模型不参与编图；纯函数）。
 *
 * 六步：第一波 ① 条款、② 往期同标、③ 同类项目（限量）；第二波甲（全量）、乙（放宽）由各自的工具按分叉规则
 * 决定跑不跑（运行时不能中途加步骤，所以预先声明）；最后是树干汇总。每步显式 workerKey，都不需要审批。
 * 标题与说明写死成通用句：作业中心按工作域可读、不看项目权限，所以这里不放项目名、采购方与金额。
 */

import {
  WORKFORCE_PLAN_CONTRACT_VERSION,
  type ServerAuthoredPlanV1,
  type ServerAuthoredTaskV1,
} from "@/lib/workforce-runtime/server-plan";
import { BRANCH_DEFS, BRANCH_STEP_IDS, RESEARCH_STEP_IDS } from "./fork-rules";
import { RESEARCH_TREE_LIMITS } from "./limits";

export const RESEARCH_BRANCH_TOOL = "tender_research_branch" as const;
export const RESEARCH_TRUNK_TOOL = "tender_research_trunk" as const;
export const RESEARCH_PLAN_TOOLS: ReadonlyArray<{ name: string }> = Object.freeze([
  { name: RESEARCH_BRANCH_TOOL },
  { name: RESEARCH_TRUNK_TOOL },
]);

/** 作业中心里看到的标题（不含项目名） */
export const RESEARCH_TREE_GOAL = "情报调研：查往期同标与同类项目的公开授标（只读公开网页，不对外发送）";

const WORKER = "tender_worker";

function task(input: {
  id: string;
  title: string;
  description: string;
  dependsOn: string[];
  preferredTool: string;
  expectedOutput: string;
}): ServerAuthoredTaskV1 {
  return {
    ...input,
    workerKey: WORKER,
    taskKind: "work",
    executionMode: "analysis",
    riskLevel: "MEDIUM",
    requiresApproval: false,
  };
}

const WAVE1 = [RESEARCH_STEP_IDS.clauses, RESEARCH_STEP_IDS.priorAwards, RESEARCH_STEP_IDS.similar];

function allTasks(): ServerAuthoredTaskV1[] {
  const branchCount = BRANCH_STEP_IDS.length;
  const maxDepth = Math.max(...BRANCH_STEP_IDS.map((id) => BRANCH_DEFS[id].depth));
  if (branchCount > RESEARCH_TREE_LIMITS.MAX_BRANCHES_PER_TREE) throw new Error("调研树分支数超过上限");
  if (maxDepth > RESEARCH_TREE_LIMITS.MAX_DEPTH) throw new Error("调研树深度超过上限");

  const handoffNote = "交一张 research-handoff/v1 交接单（查到的事实带网址与原文摘录；没查到的写原因）。";
  const tasks: ServerAuthoredTaskV1[] = [
    task({
      id: RESEARCH_STEP_IDS.clauses,
      title: "调研分支：条款",
      description: "第一波。在本项目已解析的标书里查本地 / 加拿大含量、限定品牌与等效品条款，并带页码（不联网）。",
      dependsOn: [],
      preferredTool: RESEARCH_BRANCH_TOOL,
      expectedOutput: handoffNote,
    }),
    task({
      id: RESEARCH_STEP_IDS.priorAwards,
      title: "调研分支：往期同标",
      description: "第一波。在额度内搜索与读公开网页，找同一采购方的往期同类采购与中标情况。",
      dependsOn: [],
      preferredTool: RESEARCH_BRANCH_TOOL,
      expectedOutput: handoffNote,
    }),
    task({
      id: RESEARCH_STEP_IDS.similar,
      title: "调研分支：同类项目（初查）",
      description: "第一波。在一半额度内找数量与要求相近的同类采购授标。",
      dependsOn: [],
      preferredTool: RESEARCH_BRANCH_TOOL,
      expectedOutput: handoffNote,
    }),
    task({
      id: RESEARCH_STEP_IDS.wave2Full,
      title: "调研分支：同类项目（补查）",
      description: "第二波。往期同标没查到时，用全额额度继续找同类项目；否则交「无需追查」。",
      dependsOn: [...WAVE1],
      preferredTool: RESEARCH_BRANCH_TOOL,
      expectedOutput: handoffNote,
    }),
    task({
      id: RESEARCH_STEP_IDS.wave2Relaxed,
      title: "调研分支：同类项目（放宽条件）",
      description: "第二波。同类授标不足 3 条时放宽到数量不限、近 6 年、加上美国；否则交「无需追查」。",
      dependsOn: [...WAVE1, RESEARCH_STEP_IDS.wave2Full],
      preferredTool: RESEARCH_BRANCH_TOOL,
      expectedOutput: handoffNote,
    }),
    task({
      id: RESEARCH_STEP_IDS.verify,
      title: "调研核对",
      description: "核对五个分支交回的授标记录：另读一遍网址逐字找值，看来源、公司名、口径与矛盾（只拿值与网址，不带分支的推理）。",
      dependsOn: [...BRANCH_STEP_IDS],
      preferredTool: RESEARCH_BRANCH_TOOL,
      expectedOutput: "交一张 research-handoff/v1 交接单，附 research-verify/v1：每条记录的核对状态与原因。",
    }),
    task({
      id: RESEARCH_STEP_IDS.trunk,
      title: "调研树干：汇总",
      description: "确定性汇总五个分支与核对的交接单（不调模型），把每支状态、条数、已核实条数、未查到原因与用量写进情报室摘要。",
      dependsOn: [...BRANCH_STEP_IDS, RESEARCH_STEP_IDS.verify],
      preferredTool: RESEARCH_TRUNK_TOOL,
      expectedOutput: "情报室 summaryJson.researchTree：每支状态与用量、待反查、未追的线索（不含金额与摘录）。",
    }),
  ];
  return tasks;
}

const COMMON_ASSUMPTIONS = [
  "图与分叉由服务端规则决定，模型只在分支内决定下一步搜索、读页或结束。",
  "全部步骤只产生机器分析记录与线索，不发邮件、不建待批卡、不写报价与供应商库。",
];

function trunkCriterion() {
  return [
    {
      id: "c1_trunk_summarized",
      evidenceStepIds: [RESEARCH_STEP_IDS.trunk],
      description: "tender_research_trunk 返回树干已汇总（每支都有交接单）。",
      verificationType: "tool_result" as const,
    },
  ];
}

export function buildResearchTreePlan(): ServerAuthoredPlanV1 {
  const tasks = allTasks();
  return {
    contractVersion: WORKFORCE_PLAN_CONTRACT_VERSION,
    objective: RESEARCH_TREE_GOAL,
    summary: "服务端固定七步：三个第一波分支 → 两个按分叉规则决定的第二波分支 → 核对 → 确定性树干汇总。",
    assumptions: [...COMMON_ASSUMPTIONS],
    completionCriteria: trunkCriterion(),
    tasks,
  };
}

/* ───────────────────────────── 重查树（TREE-5） ───────────────────────────── */

/** 可以重新查的支（核对与树干不单独重查） */
export type RerunBranchKey = (typeof BRANCH_STEP_IDS)[number];

/**
 * 重查一支时计划里的步骤：被重查的那一支、依赖它的第二波分支、核对（重查条款一支时没有）、树干。计划之外的支由调研
 * 工具读沿用的那一棵树的结果（design D4）。
 */
export const RERUN_STEPS: Readonly<Record<RerunBranchKey, readonly string[]>> = Object.freeze({
  [RESEARCH_STEP_IDS.clauses]: [RESEARCH_STEP_IDS.clauses, RESEARCH_STEP_IDS.trunk],
  [RESEARCH_STEP_IDS.priorAwards]: [RESEARCH_STEP_IDS.priorAwards, RESEARCH_STEP_IDS.wave2Full, RESEARCH_STEP_IDS.wave2Relaxed, RESEARCH_STEP_IDS.verify, RESEARCH_STEP_IDS.trunk],
  [RESEARCH_STEP_IDS.similar]: [RESEARCH_STEP_IDS.similar, RESEARCH_STEP_IDS.wave2Relaxed, RESEARCH_STEP_IDS.verify, RESEARCH_STEP_IDS.trunk],
  [RESEARCH_STEP_IDS.wave2Full]: [RESEARCH_STEP_IDS.wave2Full, RESEARCH_STEP_IDS.wave2Relaxed, RESEARCH_STEP_IDS.verify, RESEARCH_STEP_IDS.trunk],
  [RESEARCH_STEP_IDS.wave2Relaxed]: [RESEARCH_STEP_IDS.wave2Relaxed, RESEARCH_STEP_IDS.verify, RESEARCH_STEP_IDS.trunk],
});

export function isRerunBranchKey(v: unknown): v is RerunBranchKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(RERUN_STEPS, v);
}

/** 整棵树计划里这一步声明的上游（重查树沿用结果时只并这些，与运行时「只看声明的上游」一致） */
export function fullTreeUpstreamOf(stepKey: string): readonly string[] {
  return allTasks().find((t) => t.id === stepKey)?.dependsOn ?? [];
}

/** 整棵树的全部步骤键（含核对与树干） */
export const ALL_RESEARCH_STEP_KEYS: readonly string[] = Object.freeze(allTasks().map((t) => t.id));

/**
 * 重查树计划里的步骤：重查的那一支要跑的（RERUN_STEPS），加上「沿用不到」的步骤（上一棵停在中途、没完成的）及受它们
 * 影响的步骤。这样新树里每一步要么本树跑，要么有确定的、已完成的来源，不会把更早一棵的旧结果和新结果混在一起。
 */
export function rerunStepKeys(branchKey: RerunBranchKey, missing: Iterable<string>): Set<string> {
  const keep = new Set<string>(RERUN_STEPS[branchKey]);
  for (const k of missing) {
    if (isRerunBranchKey(k)) for (const x of RERUN_STEPS[k]) keep.add(x);
    else if (k === RESEARCH_STEP_IDS.verify) keep.add(k);
  }
  keep.add(RESEARCH_STEP_IDS.trunk);
  return keep;
}

/** 重查树的计划：整棵树的步骤里取 RERUN_STEPS 那几步，依赖只留计划里的 */
export function buildResearchRerunPlan(branchKey: RerunBranchKey, steps?: ReadonlySet<string>): ServerAuthoredPlanV1 {
  const keep = new Set(steps ?? RERUN_STEPS[branchKey]);
  const tasks = allTasks()
    .filter((t) => keep.has(t.id))
    .map((t) => ({ ...t, dependsOn: (t.dependsOn ?? []).filter((d) => keep.has(d)) }));
  const label = BRANCH_DEFS[branchKey].labelZh;
  return {
    contractVersion: WORKFORCE_PLAN_CONTRACT_VERSION,
    objective: RESEARCH_RERUN_GOAL,
    summary: `重新查「${label}」：只跑这一支与受它影响的步骤，其余沿用上一次调研的结果。`,
    assumptions: [...COMMON_ASSUMPTIONS, "计划之外的支沿用上一棵调研树已完成的结果，只读、不改。"],
    completionCriteria: trunkCriterion(),
    tasks,
  };
}

/** 作业中心里重查树的标题（不含项目名） */
export const RESEARCH_RERUN_GOAL = "情报调研：重新查其中一支（只读公开网页，不对外发送）";
