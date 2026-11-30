/**
 * BIDPAGE-8 中文模式的服务端判定与出口替换（openspec change bid-page-zh-copy，design D1 / D6）
 *
 * 只给服务端：读开关（环境变量）与项目的组织、工作领域。判定只决定写法，不放宽任何权限；开关关着时原样返回（逐字不变，附录 C 决定 A）。
 */
import { db } from "@/lib/db";
import { isBidPageV2EnabledForOrg, isBidPageV2EnvOn } from "../flags";
import { nextStepViewZh, quoteEngineErrorZh } from "./rewrite";

type ProjectLike = { orgId: string | null; workDomain: string | null } | null | undefined;

/** 专业模式写中文吗：新页面开关对项目所属组织开着，且是招投标项目（新页面只在招投标项目上） */
export function proModeZhFor(project: ProjectLike): boolean {
  if (!project) return false;
  return isBidPageV2EnabledForOrg(project.orgId) && project.workDomain === "tender";
}

/** 专业模式页（服务端组件）的判定：总开关没开时直接 false，不读库 */
export async function resolveProModeZh(projectId: string): Promise<boolean> {
  if (!isBidPageV2EnvOn()) return false;
  const project = await db.project.findUnique({ where: { id: projectId }, select: { orgId: true, workDomain: true } });
  return proModeZhFor(project);
}

/** 专业模式接口的报错：中文模式下换认得的那几句，其余原样；不是中文模式时原样 */
export function quoteEngineErrorForProject(project: ProjectLike, message: string): string {
  return proModeZhFor(project) ? quoteEngineErrorZh(message) : message;
}

/** 项目页「下一步」卡：开关对本组织开着时「问供应商要价」写成「起草询价」、「No-Go」写成不投；关着时返回同一个对象 */
export function nextStepCopyForOrg<T extends Parameters<typeof nextStepViewZh>[0]>(orgId: string | null | undefined, view: T): T {
  return isBidPageV2EnabledForOrg(orgId) ? nextStepViewZh(view) : view;
}
