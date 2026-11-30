/**
 * /api/projects/[id]/bid-page/suppliers（BIDPAGE-2，openspec change bid-page-sourcing-step）
 *
 * GET  读「本项目的供应商」表：项目读权限 → 新页面开关 / 组织名单 / 招投标项目（否则 404）→ 读表。
 *      报价只在金额门（内部成本权限 ∧ 财务查看权）通过时出键。
 * POST 添加供应商（新建 / 从库里选）：项目写权限 → 组织在职成员（超级管理员除外，否则 403）→ 开关（404，在读请求体之前）
 *      → 校验（400）→ 一个事务里建卡与审计。
 * 第一步不带条件地做权限检查并紧接着检查结果（FIX-21 写法）。不发通知、不建审批卡。
 */
import { NextResponse, type NextRequest } from "next/server";
import { isBidPageV2EnabledForOrg } from "@/lib/bid-page-v2/flags";
import { canEditSourcing, canViewSourcingAmounts, isActiveOrgMemberOrSuper, isRealActiveOrgMember } from "@/lib/bid-page-v2/sourcing/amounts-gate";
import { SOURCING_TEXT, parseAddSupplierRequest } from "@/lib/bid-page-v2/sourcing/contract";
import { SourcingError, addSupplierToProject, loadSourcingView } from "@/lib/bid-page-v2/sourcing/service";
import { requireProjectReadAccess, requireProjectWriteAccess } from "@/lib/projects/access";

type Ctx = { params: Promise<{ id: string }> };

const notEnabled = () => NextResponse.json({ error: SOURCING_TEXT.errors.notEnabled }, { status: 404 });
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: Ctx) {
  const { id: projectId } = await params;
  const access = await requireProjectReadAccess(request, projectId);
  if (access instanceof NextResponse) return access;
  const orgId = access.project.orgId;
  if (!orgId || access.project.workDomain !== "tender" || !isBidPageV2EnabledForOrg(orgId)) return notEnabled();
  const [canViewAmounts, realMember] = await Promise.all([canViewSourcingAmounts(access, orgId), isRealActiveOrgMember(access, orgId)]);
  const view = await loadSourcingView({ orgId, projectId, canEdit: canEditSourcing(access), canViewAmounts, activeMember: isActiveOrgMemberOrSuper(access), realMember });
  return NextResponse.json(view, { headers: noStore });
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id: projectId } = await params;
  const access = await requireProjectWriteAccess(request, projectId);
  if (access instanceof NextResponse) return access;
  if (!isActiveOrgMemberOrSuper(access)) return NextResponse.json({ error: SOURCING_TEXT.errors.notMember }, { status: 403 });
  const orgId = access.project.orgId;
  if (!orgId || access.project.workDomain !== "tender" || !isBidPageV2EnabledForOrg(orgId)) return notEnabled();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: SOURCING_TEXT.errors.invalid }, { status: 400 });
  }
  const parsed = parseAddSupplierRequest(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const result = await addSupplierToProject({ orgId, projectId, userId: access.user.id, request: parsed.value });
    return NextResponse.json(result, { headers: noStore });
  } catch (e) {
    if (e instanceof SourcingError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[bid-page/suppliers] add failed:", e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200));
    return NextResponse.json({ error: SOURCING_TEXT.errors.saveFailed }, { status: 500 });
  }
}
