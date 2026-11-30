/**
 * GET /api/projects/[id]/bid-page/documents（BIDPAGE-7，openspec change bid-page-documents-step）
 *
 * 新页面第 ③ 步的文件列表：项目写权限（与改版前的生成文件列表同一个守卫）→ 新页面开关 / 组织名单 / 招投标项目（否则 404，
 * 在读任何记录之前）→ 读本项目的生成记录。看不到金额的人拿不到内部项目分析与给客户的报价单；不回 metaJson。
 * 第一步不带条件地做权限检查并紧接着检查结果（FIX-21 写法）。只读。生成仍走既有的 POST /api/projects/{id}/generate-pdf。
 */
import { NextResponse, type NextRequest } from "next/server";
import { isBidPageV2EnabledForOrg } from "@/lib/bid-page-v2/flags";
import { loadDocumentsList } from "@/lib/bid-page-v2/documents/service";
import { canViewSourcingAmounts } from "@/lib/bid-page-v2/sourcing/amounts-gate";
import { requireProjectWriteAccess } from "@/lib/projects/access";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const { id: projectId } = await params;
  const access = await requireProjectWriteAccess(request, projectId);
  if (access instanceof NextResponse) return access;
  const orgId = access.project.orgId;
  if (!orgId || access.project.workDomain !== "tender" || !isBidPageV2EnabledForOrg(orgId)) {
    return NextResponse.json({ error: "新版标书与报价页未启用" }, { status: 404 });
  }
  const canViewAmounts = await canViewSourcingAmounts(access, orgId);
  return NextResponse.json(await loadDocumentsList({ projectId, canViewAmounts }), { headers: { "Cache-Control": "private, no-store" } });
}
