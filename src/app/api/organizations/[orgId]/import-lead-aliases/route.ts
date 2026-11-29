/**
 * GET /api/organizations/[orgId]/import-lead-aliases（CHAIN-3e）
 *
 * 本组织现在有效的全部「是不是同一家」裁决（确认与否决；被撤回的不列），只限组织管理员。
 * 参数：page（从 1 起）、decision（ALL / CONFIRMED / REJECTED）、q（名称关键字，规整后包含）。
 * 返回这一页、筛选后的总数、确认与否决各几对、页码、每页条数、是否还有下一页与组织名称。
 * 只读审计行，不读任何项目的进口记录；「在哪个项目里裁决」按查看人的项目可见性过滤。不发网络请求、不调模型。响应不缓存；读不出 500。
 */

import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, requireImportLeadsOrgAdmin } from "@/lib/tender-import-leads/api-access";
import { listOrgImportLeadAliases } from "@/lib/tender-import-leads/service";
import { ORG_ALIAS_KEYWORD_MAX, ORG_ALIAS_TEXT, orgAliasPageOf } from "@/lib/tender-import-leads/aggregate-pure";

type Params = { params: Promise<{ orgId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  // 权限判定也在 try 里：任何意外都回 500、不缓存、写固定那句
  try {
    const { orgId } = await params;
    const gate = await requireImportLeadsOrgAdmin(request, orgId);
    if (gate instanceof NextResponse) return gate;
    const sp = request.nextUrl.searchParams;
    const d = sp.get("decision");
    const page = await listOrgImportLeadAliases({
      orgId: gate.orgId,
      viewer: gate.user,
      page: orgAliasPageOf(sp.get("page")),
      decision: d === "CONFIRMED" || d === "REJECTED" ? d : "ALL",
      keyword: (sp.get("q") ?? "").slice(0, ORG_ALIAS_KEYWORD_MAX),
    });
    return NextResponse.json(page, { headers: NO_STORE });
  } catch (err) {
    console.warn("[import-lead-aliases] list failed:", err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200));
    return NextResponse.json({ error: ORG_ALIAS_TEXT.unreadable }, { status: 500, headers: NO_STORE });
  }
}
