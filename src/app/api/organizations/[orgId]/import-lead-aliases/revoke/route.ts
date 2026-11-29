/**
 * POST /api/organizations/[orgId]/import-lead-aliases/revoke（CHAIN-3e）
 *
 * 在组织页撤回一对「是不是同一家」的当前裁决：{ pairKey, decisionId, reason }（reason 必填、最多 200 字，与项目面板的撤回同一规则）。
 * 只限组织管理员。原因 400 → 没有这条有效裁决 409（锁外、锁内各比对一次）；意外 500 `撤回没有成功，请稍后再试。`。与项目面板的撤回写同一种审计、同一把锁；审计不填项目。
 */

import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, readJsonBody, requireImportLeadsOrgAdmin } from "@/lib/tender-import-leads/api-access";
import { revokeOrgImportLeadAlias } from "@/lib/tender-import-leads/service";
import { ORG_ALIAS_TEXT, normalizeRevokeReason } from "@/lib/tender-import-leads/aggregate-pure";

type Params = { params: Promise<{ orgId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  // 任何意外都回 500、不缓存、写固定那句（撤回在一个事务里，出错时不会写一半）
  try {
    const { orgId } = await params;
    const gate = await requireImportLeadsOrgAdmin(request, orgId);
    if (gate instanceof NextResponse) return gate;
    const body = await readJsonBody(request, 16 * 1024);
    const pairKey = body && body !== "TOO_LARGE" && typeof body.pairKey === "string" ? body.pairKey : "";
    const decisionId = body && body !== "TOO_LARGE" && typeof body.decisionId === "string" ? body.decisionId : "";
    if (!pairKey || !decisionId) return NextResponse.json({ error: "请求不完整", code: "INVALID_INPUT" }, { status: 400, headers: NO_STORE });
    const reason = normalizeRevokeReason(body && body !== "TOO_LARGE" ? body.reason : undefined);
    if (!reason.ok) return NextResponse.json({ error: reason.messageZh, code: reason.code }, { status: 400, headers: NO_STORE });
    const out = await revokeOrgImportLeadAlias({ orgId: gate.orgId, userId: gate.userId, pairKey, decisionId, reason: reason.reason });
    if (!out.ok) return NextResponse.json({ error: out.messageZh, code: out.code }, { status: out.status, headers: NO_STORE });
    return NextResponse.json({ revokedDecision: out.revokedDecision, importerName: out.importerName, winnerName: out.winnerName }, { headers: NO_STORE });
  } catch (err) {
    console.warn("[import-lead-aliases] revoke failed:", err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200));
    return NextResponse.json({ error: ORG_ALIAS_TEXT.revokeFailed }, { status: 500, headers: NO_STORE });
  }
}
