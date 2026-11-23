/**
 * 批准分析后自动起一次调研树（TREE-5 D10；任务书判断点 2「确认招标要求时自动起一次」）。
 *
 * 批准接口在既有两个钩子之后调它（只在不是重复批准时）。开关关 → 立刻返回、不读库；项目不是招投标项目 → 不起；
 * 请求号由这次分析的编号定（`requirements_confirmed:<runId>`），同一次分析只起一次；已有在查的树时复用。吞掉所有错误
 * （额度不够、运行时没开、读库出错），只记日志，不影响批准的结果与响应。
 */

import { db } from "@/lib/db";
import { isResearchTreeEnabledForOrg } from "./flags";
import { startResearchTree } from "./start";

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
    const r = await startResearchTree({
      orgId: input.orgId,
      projectId: input.projectId,
      userId: input.userId,
      role: input.role ?? null,
      trigger: "requirements_confirmed",
      requestId: `requirements_confirmed:${input.runId}`,
    });
    if (!r.ok) return { started: false, reason: r.code };
    return { started: true, jobId: r.jobId, reused: r.reused };
  } catch (err) {
    console.warn("[research-tree] 批准分析后自动起调研树没有成功（不影响批准）", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { started: false, reason: "error" };
  }
}
