/**
 * 批准分析后自动起一次调研树（TREE-5 D10；任务书判断点 2「确认招标要求时自动起一次；之后只由人点」）。
 *
 * 批准接口在既有两个钩子之后、响应发出以后（`after()`）调它，只在不是重复批准时。开关关 → 立刻返回、不读库、不加载
 * 发起服务；核对这次分析确实已批准、批准人就是传进来的人；项目不是招投标项目 → 不起；**每个项目只自动起一次**——项目
 * 已有任何一棵调研树（人点的或自动起的）就不起（之后只由人点「开始调研 / 重新查」）。请求号由这次分析的编号定
 * （`requirements_confirmed:<runId>`），并发重复触发收敛成一棵。吞掉所有错误（额度不够、运行时没开、读库出错），只记日志，
 * 不影响批准的结果与响应。
 */

import { db } from "@/lib/db";
import { isResearchTreeEnabledForOrg } from "./flags";
import { researchJobWhere } from "./job-query";

export type AutoStartResult = { started: boolean; jobId?: string; reused?: boolean; reason?: string };

export async function maybeAutoStartResearchTree(input: {
  orgId: string;
  projectId: string;
  runId: string;
  userId: string;
  role?: string | null;
}): Promise<AutoStartResult> {
  if (!isResearchTreeEnabledForOrg(input.orgId)) return { started: false, reason: "flag_off" };
  try {
    const project = await db.project.findUnique({ where: { id: input.projectId }, select: { orgId: true, workDomain: true } });
    if (!project || project.orgId !== input.orgId || project.workDomain !== "tender") return { started: false, reason: "not_tender" };
    const run = await db.tenderAnalysisRun.findFirst({
      where: { id: input.runId, projectId: input.projectId, orgId: input.orgId, status: "APPROVED", approvedById: input.userId },
      select: { id: true },
    });
    if (!run) return { started: false, reason: "not_approved" };
    const requestId = `requirements_confirmed:${input.runId}`;
    const existing = await db.agentRun.findFirst({ where: researchJobWhere(input.orgId, input.projectId), orderBy: { createdAt: "asc" }, select: { id: true, metadata: true } });
    if (existing && (existing.metadata as Record<string, unknown> | null)?.requestId !== requestId) return { started: false, reason: "already_has_tree" };
    // 开关开、确实要起时才加载发起服务（开关关时批准接口不多加载运行时与读页的模块）
    const { startResearchTree } = await import("./start");
    const r = await startResearchTree({
      orgId: input.orgId,
      projectId: input.projectId,
      userId: input.userId,
      role: input.role ?? null,
      trigger: "requirements_confirmed",
      requestId,
    });
    if (!r.ok) return { started: false, reason: r.code };
    return { started: true, jobId: r.jobId, reused: r.reused };
  } catch (err) {
    console.warn("[research-tree] 批准分析后自动起调研树没有成功（不影响批准）", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { started: false, reason: "error" };
  }
}
