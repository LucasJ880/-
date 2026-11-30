/**
 * 发起一棵情报调研树（只由人发起：项目页「开始调研」「重新查」，批准分析后自动起一次，补页（或撤回一页）后重算那一支，TREE-6）。
 * 重新查一支 = 建一棵重查树（另一条调研 Job，计划只有这一支与受它影响的步骤，其余沿用上一棵的结果，TREE-5 D4）。
 *
 * 调研 Job 是工作域为 tender 的独立 Job：不设 metadata.projectId（一键分析按它认分析 Job，调研 Job 不能被它认出来），
 * 项目放在 researchProjectId；调研标记（researchTree / researchTreeVersion / researchTrigger）**只在这里写**
 * （守卫测试）。同一项目同时只有一棵在查的树（排队中或运行中）：事务里加不阻塞的项目级咨询锁，已有就复用。
 */

import { db } from "@/lib/db";
import { createWorkforceJob } from "@/lib/workforce-runtime/job";
import { WORKFORCE_ACTIVE_STATUSES } from "@/lib/workforce-runtime/constants";
import { researchJobWhere } from "./job-query";
import { HUMAN_RESEARCH_TRIGGERS } from "@/lib/web-reader";
import type { Prisma } from "@prisma/client";
import { isResearchTreeEnabledForOrg } from "./flags";
import { MAX_INHERITED_BLOCKED_SITES, encodeBlockedSites, encodeStepMap, inheritFromOf, inheritedBlockedSitesOf, planInheritance } from "./rerun";
import { loadInheritedOutputsFromDb } from "./deps";
import { handoffFromOutput } from "./fork-rules";
import {
  RESEARCH_PLAN_TOOLS,
  RESEARCH_RERUN_GOAL,
  RESEARCH_TREE_GOAL,
  buildResearchRerunPlan,
  buildResearchTreePlan,
  type RerunBranchKey,
} from "./graph";

export type ResearchTrigger = (typeof HUMAN_RESEARCH_TRIGGERS)[number];

export type StartResearchTreeResult =
  | { ok: true; jobId: string; reused: boolean; status: string }
  | { ok: false; code: "FEATURE_DISABLED" | "INVALID_TRIGGER" | "WORKFORCE_DISABLED" | "BUSY" | "CREATE_FAILED" | "BASE_NOT_FOUND" | "STALE_BASE"; error: string };

/**
 * 「在查」的调研 Job：排队中或运行中（运行时的活跃状态）。停在「需要人工处理」的不算——它不会自己再跑，
 * 不能挡住同一项目再发起一棵新的树。
 */
export const OPEN_RESEARCH_STATUSES: readonly string[] = Object.freeze(["queued", "acknowledged", ...WORKFORCE_ACTIVE_STATUSES]);

export { researchJobWhere } from "./job-query";

/** 同一项目在查的调研 Job（排队中或运行中） */
export async function findOpenResearchJob(orgId: string, projectId: string): Promise<{ id: string; status: string } | null> {
  return db.agentRun.findFirst({
    where: { ...researchJobWhere(orgId, projectId), status: { in: [...OPEN_RESEARCH_STATUSES] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true },
  });
}

/**
 * 重查树的计划与沿用表（D4）：按上一棵已完成的步骤与它自己的沿用表定；上一次被挡过的站一并带上（重查树里不再读）。
 */
async function rerunPlanOf(
  orgId: string,
  projectId: string,
  base: { id: string; metadata: unknown },
  branchKey: RerunBranchKey,
): Promise<{ steps: Set<string>; metadata: Record<string, unknown> }> {
  const steps = await db.agentRunStep.findMany({ where: { orgId, runId: base.id }, select: { stepKey: true, status: true, outputJson: true } });
  const baseInheritFrom = inheritFromOf(base.metadata);
  const plan = planInheritance({
    branchKey,
    baseJobId: base.id,
    basePlanKeys: new Set(steps.map((s) => s.stepKey)),
    baseCompleted: new Set(steps.filter((s) => s.status === "completed").map((s) => s.stepKey)),
    baseInheritFrom,
  });
  const blocked = new Set<string>(inheritedBlockedSitesOf(base.metadata));
  const outputs: unknown[] = steps.filter((s) => s.status === "completed").map((s) => s.outputJson);
  outputs.push(...Object.values(await loadInheritedOutputsFromDb(orgId, projectId, baseInheritFrom)));
  for (const o of outputs) for (const b of handoffFromOutput(o)?.blockedSites ?? []) if (b && typeof b.site === "string" && b.site) blocked.add(b.site);
  return {
    steps: plan.steps,
    metadata: {
      researchInheritFrom: encodeStepMap(plan.inheritFrom),
      researchPreviousFrom: encodeStepMap(plan.previousFrom),
      researchInheritedBlockedSites: encodeBlockedSites([...blocked].slice(0, MAX_INHERITED_BLOCKED_SITES)),
    },
  };
}

/**
 * 同一项目发起调研树的项目级咨询锁的键（事务里 pg_try_advisory_xact_lock）。补页（TREE-6）存审计行时也拿这把锁：查「有没有
 * 在查的树」与存之间不会有别的请求建出一棵树。
 */
export function researchStartLockKey(orgId: string, projectId: string): string {
  return `tender-research-start:${orgId}:${projectId}`;
}

/** 别的请求正在发起同一项目时，等它建好（每 300 毫秒看一次，最多 2 秒） */
async function waitForOpenJob(orgId: string, projectId: string): Promise<{ id: string; status: string } | null> {
  for (let i = 0; i < 7; i++) {
    await new Promise((r) => setTimeout(r, 300));
    const open = await findOpenResearchJob(orgId, projectId);
    if (open) return open;
  }
  return null;
}

export async function startResearchTree(input: {
  orgId: string;
  projectId: string;
  userId: string;
  role?: string | null;
  trigger: ResearchTrigger;
  requestId?: string | null;
  /**
   * 重新查一支（TREE-5）：沿用 baseJobId 那一棵的其余结果；发起方式记 human_rerun——补页后重算（TREE-6）给了
   * human_page_intake 就记它
   */
  rerun?: { baseJobId: string; branchKey: RerunBranchKey } | null;
}): Promise<StartResearchTreeResult> {
  if (!isResearchTreeEnabledForOrg(input.orgId)) {
    return { ok: false, code: "FEATURE_DISABLED", error: "情报调研树尚未对当前组织开放" };
  }
  if (!(HUMAN_RESEARCH_TRIGGERS as readonly string[]).includes(input.trigger)) {
    return { ok: false, code: "INVALID_TRIGGER", error: "调研树只能由人发起" };
  }
  const requestId = (input.requestId ?? "").trim().slice(0, 200) || null;
  const rerun = input.rerun ?? null;
  const trigger: ResearchTrigger = rerun ? (input.trigger === "human_page_intake" ? "human_page_intake" : "human_rerun") : input.trigger;
  let rerunPlan: { steps: Set<string>; metadata: Record<string, unknown> } | null = null;
  if (rerun) {
    // 沿用的那一棵必须是本组织、本项目的调研 Job（不收别的项目、别的组织的 jobId）
    const where = researchJobWhere(input.orgId, input.projectId);
    const base = await db.agentRun.findFirst({ where: { id: rerun.baseJobId, ...where }, select: { id: true, metadata: true } });
    if (!base) return { ok: false, code: "BASE_NOT_FOUND", error: "没有这棵调研树" };
    // 只能在最新的一棵上重新查（旧页签、两人同时点时，不绕过更新的那一棵与挂在它名下的剔除）；有在查的树时下面照样复用
    const latest = await db.agentRun.findFirst({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true, status: true } });
    if (latest && latest.id !== base.id && !OPEN_RESEARCH_STATUSES.includes(latest.status)) {
      return { ok: false, code: "STALE_BASE", error: "调研树已经更新，请刷新页面后再点「重新查」" };
    }
    rerunPlan = await rerunPlanOf(input.orgId, input.projectId, base, rerun.branchKey);
  }

  // requestId 重放（双击 / 重试）：直接返回已建的那条
  if (requestId) {
    const base = researchJobWhere(input.orgId, input.projectId);
    const replayed = await db.agentRun.findFirst({
      where: {
        ...base,
        AND: [...(base.AND as Prisma.AgentRunWhereInput[]), { metadata: { path: ["requestId"], equals: requestId } }],
      },
      select: { id: true, status: true },
    });
    if (replayed) return { ok: true, jobId: replayed.id, reused: true, status: replayed.status };
  }

  const lockKey = researchStartLockKey(input.orgId, input.projectId);
  const result = await db.$transaction(
    async (tx) => {
      // 同项目发起串行化：并发双击收敛为一条。用不阻塞的锁：拿不到就放掉连接、在事务外等对方建好
      // （阻塞等锁会占着一条连接，连接池小的时候两个请求互相卡住）
      const got = await tx.$queryRaw<Array<{ got: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext(${lockKey})) AS got`;
      if (!got[0]?.got) return { busy: true as const };
      const open = await findOpenResearchJob(input.orgId, input.projectId);
      if (open) return { ok: true as const, jobId: open.id, reused: true, status: open.status };

      const created = await createWorkforceJob({
        orgId: input.orgId,
        userId: input.userId,
        role: input.role,
        goal: rerun ? RESEARCH_RERUN_GOAL : RESEARCH_TREE_GOAL,
        channel: "workforce",
        projectId: null,
        source: "tender_research_tree",
        plan: rerun ? buildResearchRerunPlan(rerun.branchKey, rerunPlan?.steps) : buildResearchTreePlan(),
        planTools: [...RESEARCH_PLAN_TOOLS],
        workDomain: "tender",
        extraMetadata: {
          researchTree: true,
          researchTreeVersion: 1,
          researchTrigger: trigger,
          researchProjectId: input.projectId,
          researchStartedAt: new Date().toISOString(),
          ...(requestId ? { requestId } : {}),
          ...(rerun ? { researchBaseJobId: rerun.baseJobId, researchRerunBranch: rerun.branchKey, ...(rerunPlan?.metadata ?? {}) } : {}),
        },
      });
      if (!created.ok) {
        return created.error === "WORKFORCE_RUNTIME_DISABLED"
          ? { ok: false as const, code: "WORKFORCE_DISABLED" as const, error: "任务运行时未开启，无法开始调研" }
          : { ok: false as const, code: "CREATE_FAILED" as const, error: `开始调研失败：${created.error.slice(0, 200)}` };
      }
      return { ok: true as const, jobId: created.jobId, reused: false, status: "queued" };
    },
    { timeout: 20_000 },
  );
  if ("busy" in result) {
    const open = await waitForOpenJob(input.orgId, input.projectId);
    if (open) return { ok: true, jobId: open.id, reused: true, status: open.status };
    return { ok: false, code: "BUSY", error: "正在开始调研，请稍后再看" };
  }
  return result;
}
