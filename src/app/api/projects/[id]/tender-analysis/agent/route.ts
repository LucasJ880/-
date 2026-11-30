import { NextRequest, NextResponse } from "next/server";
import {
  isAccessError,
  missingOrgResponse,
  orgIdOf,
  requireTenderAnalysisRead,
  requireTenderAnalysisWrite,
} from "@/lib/tender-auto-analysis/api-access";
import {
  cancelTenderWorkforceAnalysis,
  continueTenderWorkforceAnalysis,
  getTenderWorkforceAnalysisStatus,
  startTenderWorkforceAnalysis,
} from "@/lib/tender-workforce/trigger-service";

/**
 * Tender T1B — 一键 AI 分析（Workforce 路径）
 *
 * GET  /api/projects/[id]/tender-analysis/agent    → 状态投影（Project Read）
 * POST /api/projects/[id]/tender-analysis/agent    → start / restart / cancel / continue
 *      （Project Write/Manage —— 启动会产生 AI 成本并写分析结果，§9）
 *      continue（FIX-20b）：从失败的这一步继续，带 jobId；先过 canStart（FIX-18），返回码见
 *      openspec 规格 tender/analysis-continue-from-failed「继续接口的返回」。
 *
 * 授权复用 #95 同源 tender-analysis 门（requireTenderAnalysisRead/Write
 * → requireProjectReadAccess/WriteAccess），org 恒取自已授权项目。
 */

/** jobId 取值（A9）：没给 → ""；给了但不是字符串 → null；字符串去掉首尾空白 */
function readJobId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return "";
  return typeof raw === "string" ? raw.trim() : null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: projectId } = await params;
  const access = await requireTenderAnalysisRead(request, projectId);
  if (isAccessError(access)) return access;
  const orgId = orgIdOf(access);
  if (!orgId) return missingOrgResponse();

  // FIX-18：把当前用户传进状态函数，算 canStart / packageHint（design D1 / D13）
  const status = await getTenderWorkforceAnalysisStatus({
    orgId,
    projectId,
    viewer: { userId: access.user.id, role: access.user.role },
  });
  return NextResponse.json({ agent: status });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: projectId } = await params;
  const access = await requireTenderAnalysisWrite(request, projectId);
  if (isAccessError(access)) return access;
  const orgId = orgIdOf(access);
  if (!orgId) return missingOrgResponse();

  let body: {
    action?: string;
    requestId?: string;
    jobId?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "无效的请求体" }, { status: 400 });
  }
  // FIX-20b（第一轮修订 A9）：请求体不是对象（null、数组、数字）时也回 400，不抛 500
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "无效的请求体" }, { status: 400 });
  }
  const action = body.action ?? "start";

  if (action === "cancel") {
    const jobId = readJobId(body.jobId);
    if (jobId === null) {
      return NextResponse.json({ error: "jobId 无效" }, { status: 400 });
    }
    if (!jobId) {
      return NextResponse.json({ error: "缺少 jobId" }, { status: 400 });
    }
    const cancelled = await cancelTenderWorkforceAnalysis({
      orgId,
      projectId,
      jobId,
    });
    if (!cancelled.ok) {
      return NextResponse.json(
        { error: cancelled.error },
        { status: cancelled.code === "NOT_FOUND" ? 404 : 409 },
      );
    }
    return NextResponse.json({ cancelled: true, jobId: cancelled.jobId });
  }

  if (action === "continue") {
    const jobId = readJobId(body.jobId);
    if (jobId === null) {
      return NextResponse.json({ error: "jobId 无效" }, { status: 400 });
    }
    if (!jobId) {
      return NextResponse.json({ error: "缺少 jobId" }, { status: 400 });
    }
    try {
      const continued = await continueTenderWorkforceAnalysis({
        orgId,
        projectId,
        jobId,
        userId: access.user.id,
        role: access.user.role,
      });
      if (!continued.ok) {
        switch (continued.code) {
          case "FEATURE_DISABLED":
          case "WORKFORCE_DISABLED":
            return NextResponse.json({ error: continued.error, code: continued.code }, { status: 403 });
          case "NOT_ORG_MEMBER":
            // 已不是项目所属组织的有效成员（A2）：与项目写权限被拒同一句、同样不带码
            return NextResponse.json({ error: continued.error }, { status: 403 });
          case "NOT_FOUND":
            return NextResponse.json({ error: continued.error }, { status: 404 });
          case "ACTIVE_JOB_EXISTS":
            // 旧管线在跑 / 等锁超时：与卡片发起此时的返回相同（FIX-18）
            return NextResponse.json({ error: continued.error, code: continued.code }, { status: 409 });
          default:
            return NextResponse.json({ error: continued.error }, { status: 409 });
        }
      }
      return NextResponse.json({ continued: true, jobId: continued.jobId });
    } catch {
      return NextResponse.json({ error: "继续失败，请稍后重试" }, { status: 500 });
    }
  }

  if (action !== "start" && action !== "restart") {
    return NextResponse.json({ error: "未知的 action" }, { status: 400 });
  }

  try {
    const started = await startTenderWorkforceAnalysis({
      orgId,
      projectId,
      projectName: access.project.name,
      userId: access.user.id,
      role: access.user.role,
      requestId: body.requestId ?? null,
      restart: action === "restart",
    });
    if (!started.ok) {
      const status =
        started.code === "FEATURE_DISABLED" || started.code === "WORKFORCE_DISABLED"
          ? 403
          : started.code === "ACTIVE_JOB_EXISTS"
            ? 409
            : 500;
      return NextResponse.json(
        { error: started.error, code: started.code },
        { status },
      );
    }
    return NextResponse.json({
      jobId: started.jobId,
      reused: started.reused,
      restarted: started.restarted,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // org 级 AI 配额（createAgentRun 治理）等运营性拒绝 → 429 人话
    if (message.includes("配额")) {
      return NextResponse.json(
        { error: "今日 AI 任务额度已用完，请明天再试或联系管理员" },
        { status: 429 },
      );
    }
    return NextResponse.json(
      { error: "启动 AI 分析失败，请稍后重试" },
      { status: 500 },
    );
  }
}
