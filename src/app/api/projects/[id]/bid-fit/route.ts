import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  listCompliancePositions,
  matchRequirementsToMemory,
} from "@/lib/tender-compliance-memory";
import {
  requireProjectReadAccess,
  requireProjectWriteAccess,
} from "@/lib/projects/access";
import { isPreviewReadonly } from "@/lib/preview/server";
import { serializeSourceRef } from "@/lib/tender-auto-analysis/serializers";
import { runStatusLabel } from "@/lib/tender-auto-analysis/display-labels";
import { needsChineseTranslation } from "@/lib/tender-auto-analysis/requirement-lang";
import {
  MATRIX_BATCH_LIMIT,
  MATRIX_ERRORS,
  MATRIX_VERSION,
  NOT_A_REQUIREMENT,
  isBidFitValue,
  isRunCompleted,
  matrixCounts,
  publicMatrix,
  runWillAutoRetry,
  zhAfterHandoffFailure,
  zhBackfillOf,
  zhStateFor,
} from "@/lib/tender-auto-analysis/requirement-matrix";
import {
  writeRequirementMatrix,
  type MatrixWriteRequest,
} from "@/lib/tender-auto-analysis/requirement-matrix-write";
import { runZhBackfill, scheduleZhBackfillAfterResponse } from "@/lib/tender-auto-analysis/zh-backfill";

/**
 * 批次一 · 投标合规矩阵（对标 2026-08-20 人工分析样本的收尾建议）：
 * 把每条要求标注为 已有/可开发/需 Partner/需 RFI/No-Go，
 * 一眼看清「我们到底缺什么」。标注存 run.summaryJson.bidFitMatrix
 * （additive JSON，零 schema），人工判定为准——AI 不代填。
 *
 * FIX-22（「招标要求」页签收口）：
 * - 读：与分析面板同一口径，取该项目最新创建的一条分析（不分状态），或带 runId 的那一条（必须属于本项目本组织）；
 *   返回这次分析的全部要求（不设条数上限）、每条的审阅状态、来源、译文全文与原文、是否完成 / 是否最新 / 是否还会自动重试、
 *   中文化状态；该补时把自动补翻交给「响应发出后执行」（design D14），交不出去时转为兜底。
 *   标注里的来源按白名单输出（publicMatrix：不带别的项目的记忆记录号）。
 * - 写：五态标注即确认、「这不是要求」即驳回、批准后只填五态（requirement-matrix-write.ts）；请求体必须带 matrixVersion: 2。
 */

// 自动补翻跑在这次请求的「响应发出后执行」里，受同一个时长上限约束（与手动补翻接口相同）
export const maxDuration = 120;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: projectId } = await params;
  const access = await requireProjectReadAccess(request, projectId);
  if (access instanceof NextResponse) return access;
  const requestStartedAt = Date.now();

  const orgId = access.project.orgId;
  const runIdParam = request.nextUrl.searchParams.get("runId")?.trim() || null;
  const empty = { runId: null, run: null, total: 0, requirements: [], matrix: {}, suggestions: [], zh: { state: "none", englishCount: 0, attempt: 0, kind: null } };
  if (!orgId) {
    return runIdParam ? NextResponse.json({ error: "分析记录不存在" }, { status: 404 }) : NextResponse.json(empty);
  }

  // 与分析面板同一口径：项目 + 组织下按创建时间取最新的一条，不分状态（design D1）
  const latest = await db.tenderAnalysisRun.findFirst({
    where: { projectId, orgId },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  const targetId = runIdParam ?? latest?.id ?? null;
  const run = targetId
    ? await db.tenderAnalysisRun.findFirst({
        where: { id: targetId, projectId, orgId },
        select: {
          id: true,
          status: true,
          nextAttemptAt: true,
          summaryJson: true,
          documents: { select: { documentId: true, document: { select: { title: true } } } },
        },
      })
    : null;
  if (!run) {
    return runIdParam ? NextResponse.json({ error: "分析记录不存在" }, { status: 404 }) : NextResponse.json(empty);
  }

  const completed = isRunCompleted(run.status);
  const isLatest = latest?.id === run.id;
  const requirements = await db.tenderExtractedRequirement.findMany({
    where: { analysisRunId: run.id, projectId },
    orderBy: [{ mandatory: "desc" }, { requirementCode: "asc" }],
    select: {
      id: true,
      requirementCode: true,
      category: true,
      chineseTranslation: true,
      originalRequirement: true,
      mandatory: true,
      evidenceRequired: true,
      reviewStatus: true,
      sourceRefs: { orderBy: { createdAt: "asc" }, take: 1 },
    },
  });
  const sj = (run.summaryJson && typeof run.summaryJson === "object" ? run.summaryJson : {}) as Record<string, unknown>;
  const matrix = (sj.bidFitMatrix && typeof sj.bidFitMatrix === "object" ? sj.bidFitMatrix : {}) as Record<string, { fit?: string } | undefined>;

  // 合规记忆（B）：组织历史人工确认 → 对未标、不是已驳回的要求给出 exact/fuzzy 建议（零模型花费；只给建议，不写）
  let suggestions: Array<Record<string, unknown>> = [];
  if (completed) {
    const positions = await listCompliancePositions({ orgId, userId: access.user.id });
    if (positions.length > 0) {
      const unmarked = requirements.filter((r) => !isBidFitValue(matrix[r.id]?.fit) && r.reviewStatus !== "REJECTED");
      suggestions = matchRequirementsToMemory(
        unmarked.map((r) => ({ id: r.id, text: r.originalRequirement || r.chineseTranslation, category: r.category })),
        positions,
        { excludeProjectId: projectId },
      ).map((s) => ({
        // 只带来源项目名称与要求号，不带别的项目的要求原文与记录号
        requirementId: s.requirementId,
        kind: s.kind,
        score: s.score,
        fit: s.fit,
        noteZh: s.noteZh,
        sourceProjectName: s.sourceProjectName,
        sourceRequirementCode: s.sourceRequirementCode,
      }));
    }
  }

  // 中文化状态（design D16）：要求按全部算；只有最新一条且已完成时才看事实与关键事实
  const englishRequirementCount = requirements.filter((r) => needsChineseTranslation(r.chineseTranslation)).length;
  let englishOtherCount = 0;
  if (completed && isLatest) {
    const facts = await db.tenderAnalysisFact.findMany({ where: { runId: run.id }, select: { contentZh: true } });
    englishOtherCount += facts.filter((f) => needsChineseTranslation(f.contentZh ?? "")).length;
    const cf = (sj.criticalFacts && typeof sj.criticalFacts === "object" ? sj.criticalFacts : {}) as Record<string, { status?: string; text?: string | null } | null>;
    englishOtherCount += Object.values(cf).filter((s) => s && s.status === "KNOWN" && typeof s.text === "string" && needsChineseTranslation(s.text)).length;
  }
  let zh = zhStateFor({ completed, isLatest, englishRequirementCount, englishOtherCount, record: zhBackfillOf(sj), now: Date.now() });
  if (zh.shouldStart) {
    let handedOff = false;
    // 岗位预览中（只读）GET 不写业务数据（主规格 authorization/position-preview）：不交出补翻
    if (!(await isPreviewReadonly(access.user.id))) {
      try {
        // 交给「响应发出后执行」（生产是 Next.js 的 after()）；开始频控在交出去的那件事里做（design D14、D15）
        scheduleZhBackfillAfterResponse(() => runZhBackfill({ runId: run.id, kind: "auto", requestStartedAt }));
        handedOff = true;
      } catch {
        // 交出去失败：什么都没占用；要求有英文时转为兜底，让有写权限的人能点「翻译成中文」
        zh = zhAfterHandoffFailure(zh);
      }
    }
    // 预览中：不交出，也不说「自动补翻中」
    if (!handedOff && zh.state === "auto") zh = { ...zh, state: "none", attempt: 0, kind: null };
  }

  const documentTitleById = new Map(run.documents.map((d) => [d.documentId, d.document.title] as const));
  const counts = matrixCounts(requirements, matrix);
  return NextResponse.json({
    runId: run.id,
    run: {
      id: run.id,
      status: run.status,
      statusLabel: runStatusLabel(run.status),
      completed,
      isLatest,
      willAutoRetry: runWillAutoRetry(run),
    },
    total: requirements.length,
    counts: counts.review,
    requirements: requirements.map((r) => ({
      id: r.id,
      code: r.requirementCode,
      category: r.category,
      textZh: r.chineseTranslation,
      textOriginal: r.originalRequirement,
      mandatory: r.mandatory,
      evidenceRequired: r.evidenceRequired,
      reviewStatus: r.reviewStatus,
      source: r.sourceRefs[0] ? serializeSourceRef(r.sourceRefs[0], { documentTitleById }) : null,
    })),
    matrix: publicMatrix(matrix),
    suggestions,
    zh: { state: zh.state, englishCount: zh.englishCount, attempt: zh.attempt, kind: zh.kind },
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: projectId } = await params;
  const access = await requireProjectWriteAccess(request, projectId);
  if (access instanceof NextResponse) return access;

  const body = (await request.json().catch(() => ({}))) as {
    runId?: string;
    requirementId?: string;
    /** 批量标注（「未标…设为已有」「本组全部已有」）：与 requirementId 二选一，≤300 条 */
    requirementIds?: string[];
    fit?: string;
    noteZh?: string | null;
    /** apply-memory = 采纳全部历史建议（只接受 mode: "all"）；confirm-marked = 把标过五态、仍待确认的一并确认 */
    action?: "apply-memory" | "confirm-marked";
    mode?: string;
    /** FIX-22：页面版本号；部署前打开、没刷新的旧页面不带它（design D19） */
    matrixVersion?: number;
  };
  // 旧页面的写入（含打开页面时自动带入用的 mode: "exact"）一律拒绝，什么都不写
  if (body.matrixVersion !== MATRIX_VERSION || (body.action === "apply-memory" && body.mode !== "all")) {
    return NextResponse.json({ error: MATRIX_ERRORS.stalePage.zh, code: MATRIX_ERRORS.stalePage.code }, { status: 409 });
  }
  if (typeof body.runId !== "string" || !body.runId) {
    return NextResponse.json({ error: "runId 必填" }, { status: 400 });
  }

  let writeRequest: MatrixWriteRequest;
  if (body.action === "apply-memory") {
    writeRequest = { mode: "memory" };
  } else if (body.action === "confirm-marked") {
    writeRequest = { mode: "confirm_marked" };
  } else {
    const fit = (body.fit ?? "").toUpperCase();
    const noteZh = (body.noteZh ?? "").slice(0, 300) || null;
    const isBatch = Array.isArray(body.requirementIds);
    const ids = isBatch
      ? [...new Set(body.requirementIds!.filter((v): v is string => typeof v === "string" && v.length > 0))]
      : typeof body.requirementId === "string" && body.requirementId
        ? [body.requirementId]
        : [];
    // 没有批量的「这不是要求」（保留 RFQ-AUTO-4 的「不批量驳回」）
    if (ids.length === 0 || ids.length > MATRIX_BATCH_LIMIT || !(isBidFitValue(fit) || (!isBatch && fit === NOT_A_REQUIREMENT))) {
      return NextResponse.json(
        { error: "requirementId(s)/fit 必填且合法（批量 ≤300 条，没有批量的「这不是要求」）" },
        { status: 400 },
      );
    }
    writeRequest = isBatch && isBidFitValue(fit)
      ? { mode: "batch", requirementIds: ids, target: fit, noteZh }
      : { mode: "single", requirementId: ids[0], target: isBidFitValue(fit) ? fit : NOT_A_REQUIREMENT, noteZh };
  }

  const orgId = access.project.orgId;
  if (!orgId) return NextResponse.json({ error: "要求不属于该项目的该次分析" }, { status: 404 });
  const result = await writeRequirementMatrix({
    projectId,
    orgId,
    runId: body.runId,
    userId: access.user.id,
    request: writeRequest,
    httpRequest: request,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
  }
  return NextResponse.json({ ok: true, matrix: publicMatrix(result.matrix), counts: result.counts, applied: result.applied });
}
