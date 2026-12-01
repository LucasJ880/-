import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireProjectWriteAccess } from "@/lib/projects/access";
import { ZH_TEXT, isRunCompleted } from "@/lib/tender-auto-analysis/requirement-matrix";
import { ZH_MANUAL_RATE_KEY, runZhBackfill } from "@/lib/tender-auto-analysis/zh-backfill";

/**
 * 「翻译成中文」兜底按钮（FIX-22 之后自动补翻用完才出现）：
 * 要求 chineseTranslation + 事实 contentZh + run.summaryJson.criticalFacts[*].text。
 * - 写权限门 + 60s 频控（防连点重复模型花费）
 * - 翻矩阵这时显示的那次分析（该项目最新的一条）；它未完成时 409，不改去翻更早的一份
 * - 与自动补翻走同一个函数（zh-backfill.ts）：同一个中文化服务、同一个预算算法、补翻进行中时 409（按进行中的那一次是自动还是手动选文案）、写回只改自己的键
 * - 只更新翻译成功的条目；originalRequirement / contentOriginal 不动；纯格式转换：不触碰 mandatory/complianceStatus/status 等语义字段
 */

export const maxDuration = 120;

const RATE_WINDOW_MS = 60_000;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: projectId } = await params;
  const access = await requireProjectWriteAccess(request, projectId);
  if (access instanceof NextResponse) return access;
  const requestStartedAt = Date.now();

  const orgId = access.project.orgId;
  const run = orgId
    ? await db.tenderAnalysisRun.findFirst({
        where: { projectId, orgId },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, summaryJson: true },
      })
    : null;
  if (!run) {
    return NextResponse.json({ error: "该项目尚无已完成的分析" }, { status: 404 });
  }
  if (!isRunCompleted(run.status)) {
    return NextResponse.json({ error: ZH_TEXT.manualIncomplete }, { status: 409 });
  }
  const sj = ((run.summaryJson as Record<string, unknown>) ?? {}) as Record<string, unknown>;
  const lastAt = Date.parse(String(sj[ZH_MANUAL_RATE_KEY] ?? "")) || 0;
  if (Date.now() - lastAt < RATE_WINDOW_MS) {
    return NextResponse.json({ error: "翻译刚执行过，请稍候再试" }, { status: 429 });
  }

  const result = await runZhBackfill({ runId: run.id, kind: "manual", requestStartedAt });
  if (!result.started) {
    if (result.reason === "in_progress") {
      return NextResponse.json({ error: result.startedKind === "manual" ? ZH_TEXT.manualRunning : ZH_TEXT.inProgress }, { status: 409 });
    }
    if (result.reason === "not_latest") return NextResponse.json({ error: ZH_TEXT.notLatest }, { status: 409 });
    if (result.reason === "not_completed") return NextResponse.json({ error: ZH_TEXT.manualIncomplete }, { status: 409 });
    return NextResponse.json({ error: "该项目尚无已完成的分析" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, ...result.outcome });
}
