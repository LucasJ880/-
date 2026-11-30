import { NextRequest, NextResponse, after } from "next/server";
import {
  isAccessError,
  missingOrgResponse,
  orgIdOf,
  requireTenderAnalysisWrite,
} from "@/lib/tender-auto-analysis/api-access";
import { approveAnalysisRun } from "@/lib/tender-auto-analysis/review";
import { maybeAutoDraftRfq } from "@/lib/tender-rfq/auto-draft-service";
import { maybeAutoSupplierRun } from "@/lib/tender-intel/auto-supplier-run";
import { maybeAutoStartResearchTree } from "@/lib/tender-research-tree/auto-start";

/**
 * POST — REVIEW_REQUIRED → APPROVED（需项目写权限）
 * body: { confirmAllRequirements?: boolean } 默认 false
 * NEVER 设置 GO 决策
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; runId: string }> },
) {
  const { id: projectId, runId } = await params;
  const access = await requireTenderAnalysisWrite(request, projectId);
  if (isAccessError(access)) return access;
  const orgId = orgIdOf(access);
  if (!orgId) return missingOrgResponse();

  let confirmAllRequirements = false;
  try {
    const body = await request.json();
    confirmAllRequirements = Boolean(body?.confirmAllRequirements);
  } catch {
    // 空 body 合法
  }

  const result = await approveAnalysisRun({
    runId,
    projectId,
    orgId,
    actorUserId: access.user.id,
    confirmAllRequirements,
  });

  if (!result.ok) {
    const status =
      result.code === "not_found"
        ? 404
        : result.code === "invalid_status"
          ? 422
          : 400;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }

  // RFQ-AUTO-2：要求都审完了就替人起草第 1 轮询价的待批卡（开关关闭 → null，响应里不带这个字段；重复批准不触发）
  // CHAIN-2：先建供应商候选池（开关关闭 → 立即返回；出错只记日志，不影响批准与后面的自动起草；重复批准不触发）
  if (!result.idempotent) await maybeAutoSupplierRun({ orgId, projectId, runId: result.runId, userId: access.user.id });
  const rfqAutoDraft = result.idempotent
    ? null
    : await maybeAutoDraftRfq({ orgId, projectId, runId: result.runId, userId: access.user.id, trigger: "approve_run" });
  // TREE-5：招标要求已确认 → 每个项目自动起一次情报调研树（响应发出以后再做，批准不等它；开关关立刻返回；出错只记日志；
  // 重复批准不触发）。不在请求里调用时（脚本、测试）就地做完
  if (!result.idempotent) {
    const autoStart = { orgId, projectId, runId: result.runId, userId: access.user.id, role: access.user.role };
    try {
      after(() => maybeAutoStartResearchTree(autoStart).then(() => undefined));
    } catch {
      await maybeAutoStartResearchTree(autoStart);
    }
  }

  return NextResponse.json({
    ok: true,
    runId: result.runId,
    status: result.status,
    statusLabel: "已批准",
    confirmedRequirementCount: result.confirmedRequirementCount,
    leftAiExtractedCount: result.leftAiExtractedCount,
    goDecisionUntouched: true,
    ...(rfqAutoDraft ? { rfqAutoDraft } : {}),
  });
}
