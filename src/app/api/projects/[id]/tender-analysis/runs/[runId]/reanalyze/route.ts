import { NextRequest, NextResponse } from "next/server";
import {
  isAccessError,
  missingOrgResponse,
  orgIdOf,
  requireTenderAnalysisWrite,
} from "@/lib/tender-auto-analysis/api-access";
import { reanalyzeRun } from "@/lib/tender-auto-analysis/review";

/** POST — 创建新 PENDING run，克隆来源；非 APPROVED 旧跑标 SUPERSEDED */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; runId: string }> },
) {
  const { id: projectId, runId } = await params;
  const access = await requireTenderAnalysisWrite(request, projectId);
  if (isAccessError(access)) return access;
  const orgId = orgIdOf(access);
  if (!orgId) return missingOrgResponse();

  const result = await reanalyzeRun({
    runId,
    projectId,
    orgId,
    actorUserId: access.user.id,
  });

  if (!result.ok) {
    // FIX-18（GATE 第 3 条）：已有一单在进行（旧管线自己、一键分析在跑、等锁超时）回 409，码值仍是 active_run
    const status =
      result.code === "not_found"
        ? 404
        : result.code === "invalid_status"
          ? 422
          : result.code === "active_run"
            ? 409
            : 400;
    return NextResponse.json({ error: result.error, code: result.code }, { status });
  }

  return NextResponse.json({
    ok: true,
    runId: result.newRunId,
    status: result.status,
    statusLabel: "等待分析",
    supersededRunId: result.supersededRunId,
  });
}
