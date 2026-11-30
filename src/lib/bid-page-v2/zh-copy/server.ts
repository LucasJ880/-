/**
 * BIDPAGE-8 中文模式的服务端判定与出口替换（openspec change bid-page-zh-copy，design D1 / D6）
 *
 * 只给服务端：读开关（环境变量）、看的人的会话与项目的组织、工作领域。判定只决定写法，不放宽任何权限（读不了项目的人一律按改版前写）；
 * 开关关着时原样返回（逐字不变，附录 C 决定 A）。
 */
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { requireProjectReadAccess } from "@/lib/projects/access";
import { isBidPageV2EnabledForOrg, isBidPageV2EnvOn } from "../flags";
import { nextStepViewZh, quoteEngineErrorZh } from "./rewrite";

type ProjectLike = { orgId: string | null; workDomain: string | null } | null | undefined;

/** 专业模式写中文吗：新页面开关对项目所属组织开着，且是招投标项目（新页面只在招投标项目上） */
export function proModeZhFor(project: ProjectLike): boolean {
  if (!project) return false;
  return isBidPageV2EnabledForOrg(project.orgId) && project.workDomain === "tender";
}

const SESSION_COOKIE = "qy_session";

/**
 * 给定 cookie 头时的判定：总开关没开直接 false（不读库）；开着时先过项目读权限（与项目接口同一条规则 `requireProjectReadAccess`：
 * 超级管理员；或项目已分派、看的人是负责人 / 在职组织管理员 / 在职项目成员），读不了的一律 false——不让页面语言透露项目在不在、属于哪个组织。
 */
export async function resolveProModeZhForCookies(projectId: string, cookieHeader: string | null | undefined): Promise<boolean> {
  if (!isBidPageV2EnvOn()) return false;
  if (!cookieHeader || !cookieHeader.includes(`${SESSION_COOKIE}=`)) return false;
  try {
    // 整个 cookie 头原样转过去（会话与岗位预览等），与页面里各接口的判定一致
    const access = await requireProjectReadAccess(new NextRequest("http://localhost/", { headers: { cookie: cookieHeader } }), projectId);
    if (access instanceof NextResponse) return false;
    return proModeZhFor(access.project);
  } catch {
    // 判定出错时按改版前写：页面照常渲染，读取失败由页面里的接口自己说明（与改动前一样）
    return false;
  }
}

/** 专业模式页（服务端组件）的判定：总开关没开时直接 false，不读 cookie、不读库；开着时按看的人的 cookie 判 */
export async function resolveProModeZh(projectId: string): Promise<boolean> {
  if (!isBidPageV2EnvOn()) return false;
  const jar = await cookies();
  return resolveProModeZhForCookies(projectId, jar.getAll().map((c) => `${c.name}=${c.value}`).join("; "));
}

/** 专业模式接口的报错：中文模式下换认得的那几句，其余原样；不是中文模式时原样 */
export function quoteEngineErrorForProject(project: ProjectLike, message: string): string {
  return proModeZhFor(project) ? quoteEngineErrorZh(message) : message;
}

/** 项目页「下一步」卡：开关对本组织开着时「问供应商要价」写成「起草询价」、「No-Go」写成不投；关着时返回同一个对象 */
export function nextStepCopyForOrg<T extends Parameters<typeof nextStepViewZh>[0]>(orgId: string | null | undefined, view: T): T {
  return isBidPageV2EnabledForOrg(orgId) ? nextStepViewZh(view) : view;
}
