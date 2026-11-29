/**
 * BIDPAGE-5 采用 AI 毛利建议（spec「采用」「采用的审计」）（openspec change quote-margin-advice-market）
 *
 * POST /api/projects/{id}/bid-page/quotes/{quoteId}/margin-advice/adopt —— 编辑权限 + 财务查看权：{ marginPct, baseUpdatedAt }
 *   → 200 { quoteId, marginPct, updatedAt, messageZh }：写目标毛利率（按售价倒扣）、重算快照、一条报价更新审计。
 *
 * 守卫级别固定、不看请求体（spec「两个接口的守卫与门」）；第一步就是报价权限守卫并紧接着检查（FIX-21）。
 * 守卫之后：开关关 / 不是招投标项目 → 404（守卫之后不读请求体、不再查库）；没有内部成本权限或财务查看权 → 403；
 * 请求体不对或毛利率不在 5–40 → 400；修改时间不对、已锁定、按这个毛利率算不出 → 409，什么都不写。
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireQuoteAccess } from "@/lib/quote-engine/access";
import { lineModeErrorResponse, lineModeGate } from "@/lib/bid-page-v2/quote-line/api-gate";
import { MARGIN_ADVICE_MAX_PCT, MARGIN_ADVICE_MIN_PCT, MARGIN_ADVICE_TEXT, marginAdoptRequestSchema } from "@/lib/bid-page-v2/margin-advice/contract";
import { adoptMarginAdvice } from "@/lib/bid-page-v2/margin-advice/service";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string; quoteId: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id: projectId, quoteId } = await params;
  const access = await requireQuoteAccess(request, projectId, "edit");
  if (access instanceof NextResponse) return access;
  const gate = await lineModeGate(access);
  if (gate instanceof NextResponse) return gate;
  const body = await request.json().catch(() => null);
  const parsed = marginAdoptRequestSchema.safeParse(body);
  if (!parsed.success) {
    const pct = body && typeof body === "object" ? (body as { marginPct?: unknown }).marginPct : undefined;
    const outOfRange = typeof pct === "number" && Number.isFinite(pct) && (pct < MARGIN_ADVICE_MIN_PCT || pct > MARGIN_ADVICE_MAX_PCT);
    return NextResponse.json({ error: outOfRange ? MARGIN_ADVICE_TEXT.adoptOutOfRange : MARGIN_ADVICE_TEXT.invalid, code: "VALIDATION" }, { status: 400 });
  }
  try {
    return NextResponse.json(await adoptMarginAdvice({ projectId, orgId: access.orgId, userId: access.user.id, quoteId, request: parsed.data }));
  } catch (e) {
    const res = lineModeErrorResponse(e);
    if (res) return res;
    throw e;
  }
}
