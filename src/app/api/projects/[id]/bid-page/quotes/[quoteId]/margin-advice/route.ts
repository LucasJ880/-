/**
 * BIDPAGE-5 取 AI 毛利建议（spec「取建议之前先核对」「每次点击的调用上限」）（openspec change quote-margin-advice-market）
 *
 * POST /api/projects/{id}/bid-page/quotes/{quoteId}/margin-advice —— 编辑权限 + 财务查看权：{ baseUpdatedAt }
 *   → 200 { advice, quoteUpdatedAt }；不写库。每次最多 2 次检索 + 1 次模型。
 *
 * 守卫级别固定、不看请求体（spec「两个接口的守卫与门」）；第一步就是报价权限守卫并紧接着检查（FIX-21）。
 * 守卫之后：开关关 / 不是招投标项目 → 404（守卫之后不读请求体、不检索、不调模型、不再查库）；
 * 没有内部成本权限或财务查看权 → 403；请求体不对 → 400；报价不属于这个项目 → 404。
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireQuoteAccess } from "@/lib/quote-engine/access";
import { lineModeErrorResponse, lineModeGate } from "@/lib/bid-page-v2/quote-line/api-gate";
import { MARGIN_ADVICE_TEXT, marginAdviceRequestSchema } from "@/lib/bid-page-v2/margin-advice/contract";
import { getMarginAdvice } from "@/lib/bid-page-v2/margin-advice/service";

export const runtime = "nodejs";
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string; quoteId: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id: projectId, quoteId } = await params;
  const access = await requireQuoteAccess(request, projectId, "edit");
  if (access instanceof NextResponse) return access;
  const gate = await lineModeGate(access);
  if (gate instanceof NextResponse) return gate;
  const parsed = marginAdviceRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: MARGIN_ADVICE_TEXT.invalid, code: "VALIDATION" }, { status: 400 });
  try {
    return NextResponse.json(await getMarginAdvice({ projectId, orgId: access.orgId, userId: access.user.id, quoteId, request: parsed.data }));
  } catch (e) {
    const res = lineModeErrorResponse(e);
    if (res) return res;
    throw e;
  }
}
