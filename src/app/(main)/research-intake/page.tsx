/**
 * TREE-6 补页页面（`/research-intake`）：书签小工具打开的那一页（design D8）。要求登录（没登录由代理先跳登录，登录完回到这里）；
 * 开关对当前组织关着 → 找不到页面。只给项目列表（本组织自己能改的招投标项目，最近 50 个：编号与名字）；收消息、选项目与支、
 * 提交都在客户端部分。页面不读任何网址参数；正文只经 postMessage 交过来、只在请求体里提交。
 */

import { notFound, redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-next";
import { readSessionUserId } from "@/lib/navigation/page-context-server";
import { ROUTE_GATE_LOADER } from "@/lib/navigation/context-server";
import { isResearchTreeEnabledForOrg } from "@/lib/tender-research-tree/flags";
import { listIntakeProjects, resolveIntakeOrgId } from "@/lib/tender-research-tree/intake-store";
import { INTAKE_PAGE_PATH } from "@/lib/tender-research-tree/intake-pure";
import { ResearchIntakePageClient } from "@/components/tender-intel/research-intake-page";

export const dynamic = "force-dynamic";

export default async function ResearchIntakePage() {
  const userId = await readSessionUserId();
  if (!userId) redirect(loginRedirectPath(INTAKE_PAGE_PATH, ""));
  const user = await ROUTE_GATE_LOADER.loadUser(userId);
  if (!user || user.status !== "active") redirect(loginRedirectPath(INTAKE_PAGE_PATH, ""));
  const orgId = await resolveIntakeOrgId({ id: user.id, role: user.role, activeOrgId: user.activeOrgId });
  if (!orgId || !isResearchTreeEnabledForOrg(orgId)) notFound();
  const projects = await listIntakeProjects({ id: user.id, role: user.role }, orgId);
  return <ResearchIntakePageClient projects={projects} />;
}
