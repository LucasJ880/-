/**
 * PATCH /api/projects/[id]/bid-page/suppliers/[supplierId]（BIDPAGE-2，openspec change bid-page-sourcing-step）
 *
 * 改在用 / 不用了：项目写权限 → 组织在职成员（超级管理员除外，否则 403）→ 新页面开关 / 组织名单 / 招投标项目
 *（否则 404，在读请求体之前）→ 校验（400）→ 有卡改卡、没卡建卡；供应商不属于本组织或不在本项目的行里 → 404。
 * 状态没变不写库。审计只记状态与原因。不发通知。
 */
import { NextResponse, type NextRequest } from "next/server";
import { isBidPageV2EnabledForOrg } from "@/lib/bid-page-v2/flags";
import { isActiveOrgMemberOrSuper } from "@/lib/bid-page-v2/sourcing/amounts-gate";
import { SOURCING_TEXT, parsePatchSupplierRequest } from "@/lib/bid-page-v2/sourcing/contract";
import { SourcingError, setSupplierInUse } from "@/lib/bid-page-v2/sourcing/service";
import { requireProjectWriteAccess } from "@/lib/projects/access";

type Ctx = { params: Promise<{ id: string; supplierId: string }> };

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id: projectId, supplierId } = await params;
  const access = await requireProjectWriteAccess(request, projectId);
  if (access instanceof NextResponse) return access;
  if (!isActiveOrgMemberOrSuper(access)) return NextResponse.json({ error: SOURCING_TEXT.errors.notMember }, { status: 403 });
  const orgId = access.project.orgId;
  if (!orgId || access.project.workDomain !== "tender" || !isBidPageV2EnabledForOrg(orgId)) {
    return NextResponse.json({ error: SOURCING_TEXT.errors.notEnabled }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: SOURCING_TEXT.errors.invalid }, { status: 400 });
  }
  const parsed = parsePatchSupplierRequest(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const r = await setSupplierInUse({ orgId, projectId, userId: access.user.id, supplierId, inUse: parsed.value.inUse, reason: parsed.value.reason });
    return NextResponse.json({ supplierId: r.supplierId, inUse: r.inUse, reason: r.reason }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof SourcingError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[bid-page/suppliers] set in-use failed:", e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200));
    return NextResponse.json({ error: SOURCING_TEXT.errors.saveFailed }, { status: 500 });
  }
}
