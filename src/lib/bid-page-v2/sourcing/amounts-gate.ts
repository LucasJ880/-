/**
 * BIDPAGE-2 — 第 ① 步的金额门与编辑权（只给服务端；openspec change bid-page-sourcing-step，design D2 / D4）
 *
 * 金额门与汇总接口 `bid-page-summary/route.ts` 同一判定：报价内部成本权限（resolveQuoteCapabilities）∧ 财务查看权
 *（resolveFinancePrivilege().canReadAll），与报价引擎开关无关（附录 C 决定 C）。单独放一个文件、不改汇总接口：
 * CHAIN-2e（#556）改 resolveQuoteCapabilities 的签名，合并时连这里一起改（交接写明）。
 *
 * 编辑权：与写接口同一组条件（超级管理员 / 项目负责人 / 组织管理员 / 项目管理员），另要求组织在职成员（超级管理员除外）——
 * 项目写权限对负责人与项目管理员不看在职（交接 §0.5k 第 7 条），已离开组织的人不能经本页往组织库里写东西。
 */
import type { ProjectAccessContext } from "@/lib/projects/access";
import { resolveFinancePrivilege } from "@/lib/project-finance/access";
import { resolveQuoteCapabilities } from "@/lib/quote-engine/access";
import { hasOrgRole, hasProjectRole, isSuperAdmin } from "@/lib/rbac/roles";
import { canViewBidAmounts } from "../next-step";

/** 组织在职成员（或超级管理员）：项目访问上下文里的组织角色只在成员关系是 active 时才有值 */
export const isActiveOrgMemberOrSuper = (access: Pick<ProjectAccessContext, "user" | "orgRole">) => isSuperAdmin(access.user.role) || !!access.orgRole;

/** 项目写权限的那组条件 ∧ 组织在职成员 */
export function canEditSourcing(access: ProjectAccessContext): boolean {
  const { user, project, orgRole, projectRole } = access;
  const writer =
    isSuperAdmin(user.role) ||
    project.ownerId === user.id ||
    (!!orgRole && hasOrgRole(orgRole, "org_admin")) ||
    (!!projectRole && hasProjectRole(projectRole, "project_admin"));
  return writer && isActiveOrgMemberOrSuper(access);
}

export async function canViewSourcingAmounts(access: ProjectAccessContext, orgId: string): Promise<boolean> {
  const finance = await resolveFinancePrivilege(access.user, orgId, access.project.ownerId);
  const caps = resolveQuoteCapabilities(access, { financeManage: finance.privileged });
  return canViewBidAmounts({ canViewInternal: caps.canViewInternal, financeCanReadAll: finance.canReadAll });
}
