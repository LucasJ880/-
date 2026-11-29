import { NextRequest } from "next/server";
import { auditLogDetailResponse } from "@/lib/audit/detail-response";

type RouteCtx = { params: Promise<{ id: string }> };

/**
 * GET /api/audit-logs/[id]
 * 审计日志详情（含 beforeData / afterData）
 * 权限收敛：必须验证该日志的 orgId/projectId 归属
 * 实现在 src/lib/audit/detail-response.ts（FIX-26：权限检查之后按财务查看权裁剪成本类的值；授权判定可注入，供测试造错）
 */
export async function GET(request: NextRequest, ctx: RouteCtx) {
  const { id } = await ctx.params;
  return auditLogDetailResponse(request, id);
}
