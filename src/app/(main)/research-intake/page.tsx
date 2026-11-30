/**
 * TREE-6 补页页面（`/research-intake`）：书签小工具打开的那一页（design D8）。要求登录（没登录由代理先跳登录，登录完回到这里）；
 * 开关关（先判总开关，不读用户与成员）或对当前组织关着 → 找不到页面。只给项目列表（本组织自己能改的招投标项目，最近 50 个：
 * 编号与名字）；判定在 intake-store 的 decideIntakePage（隔离库测试）。收消息、选项目与支、提交都在客户端部分。页面不读任何
 * 网址参数；正文只经 postMessage 交过来、只在请求体里提交。
 */

import { notFound, redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-next";
import { readSessionUserId } from "@/lib/navigation/page-context-server";
import { decideIntakePage } from "@/lib/tender-research-tree/intake-store";
import { INTAKE_PAGE_PATH } from "@/lib/tender-research-tree/intake-pure";
import { ResearchIntakePageClient } from "@/components/tender-intel/research-intake-page";

export const dynamic = "force-dynamic";

export default async function ResearchIntakePage() {
  const decision = await decideIntakePage(await readSessionUserId());
  if (decision.kind === "not_found") notFound();
  if (decision.kind === "login") redirect(loginRedirectPath(INTAKE_PAGE_PATH, ""));
  return <ResearchIntakePageClient projects={decision.projects} />;
}
