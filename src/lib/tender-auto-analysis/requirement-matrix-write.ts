/**
 * FIX-22 投标合规矩阵的写入（design D4、D12、D17、D19）。
 *
 * 写法：在一个事务里锁住这次分析的记录行 → 重读摘要与状态 → 校验（属于本项目、是该项目最新的一条、已完成、行的范围）
 * → 只改 bidFitMatrix 里涉及的键 → 改这几条要求的审阅状态 → 提交 → 提交之后用吞错的写法写审计。
 * - 五态推出确认状态按 requirement-matrix.ts 的 decideRowWrite 查表，不调模型；
 * - 批量与采纳历史建议在锁里按重读到的标注与审阅状态重新筛行（别人刚标的不会被盖掉）；
 * - 不申请 FIX-18 的项目级发起锁、不锁 Project 行（FIX-18 不变式 2）；批准接口也是先改分析记录行再碰要求行，两者按锁的先后串行；
 * - 不调用自动起草与供应商情报（design D7）；合规记忆照旧只记人选的五态，事务外、失败不阻塞（「这不是要求」不记）。
 */

import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit/logger";
import {
  listCompliancePositions,
  matchRequirementsToMemory,
  recordCompliancePosition,
  type CompliancePosition,
  type MemorySuggestion,
} from "@/lib/tender-compliance-memory";
import {
  MATRIX_ERRORS,
  NOT_A_REQUIREMENT,
  decideRowWrite,
  isBidFitValue,
  isRunCompleted,
  matrixRequestRejection,
  type BidFitValue,
  type MatrixWriteMode,
} from "./requirement-matrix";

export const REQUIREMENT_MATRIX_AUDIT_ACTION = "tender_requirement_matrix_mark";

export type MatrixWriteRequest =
  | { mode: "single"; requirementId: string; target: BidFitValue | typeof NOT_A_REQUIREMENT; noteZh: string | null }
  | { mode: "batch"; requirementIds: string[]; target: BidFitValue; noteZh: string | null }
  | { mode: "memory" }
  | { mode: "confirm_marked" };

export type MatrixReviewCounts = { confirmed: number; pending: number; rejected: number };
export type MatrixWriteResult =
  | { ok: true; matrix: Record<string, unknown>; counts: MatrixReviewCounts; applied: number; reviewChanged: number }
  | { ok: false; status: 404 | 409; error: string; code: string };

/* ── 测试注入口：只在 NODE_ENV=test 下读取；生产不设，调用即空操作；非测试环境设置时抛错 ── */
type MatrixWriteHooks = { inLock?: () => Promise<void>; audit?: () => Promise<void> };
const HOOKS_KEY = Symbol.for("qingyan.tenderRequirementMatrix.writeHooks");
function hooksForTests(): MatrixWriteHooks {
  if (process.env.NODE_ENV !== "test") return {};
  const h = (globalThis as Record<symbol, unknown>)[HOOKS_KEY];
  return h && typeof h === "object" ? (h as MatrixWriteHooks) : {};
}
export function setRequirementMatrixWriteHooksForTests(hooks: MatrixWriteHooks | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setRequirementMatrixWriteHooksForTests 仅允许在 NODE_ENV=test 下调用");
  }
  (globalThis as Record<symbol, unknown>)[HOOKS_KEY] = hooks ?? undefined;
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const toJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

type TxOutcome =
  | { kind: "error"; status: 404 | 409; error: string; code: string }
  | {
      kind: "ok";
      matrix: Record<string, unknown>;
      counts: MatrixReviewCounts;
      appliedIds: string[];
      reviewChanged: number;
      memoryRows: Array<{ requirementCode: string; category: string; originalRequirement: string; chineseTranslation: string }>;
    };

const NOT_FOUND = { kind: "error" as const, status: 404 as const, error: "要求不属于该项目的该次分析", code: "not_found" };
const conflict = (e: { code: string; zh: string }) => ({ kind: "error" as const, status: 409 as const, error: e.zh, code: e.code });

export async function writeRequirementMatrix(input: {
  projectId: string;
  orgId: string;
  runId: string;
  userId: string;
  request: MatrixWriteRequest;
  httpRequest?: NextRequest;
}): Promise<MatrixWriteResult> {
  const { projectId, orgId, runId, userId, request } = input;
  const mode: MatrixWriteMode = request.mode;
  // 合规记忆的立场在锁外先取（只读本组织别的项目的人工确认）；锁里再按重读到的标注筛
  const positions: CompliancePosition[] = mode === "memory" ? await listCompliancePositions({ orgId, userId }) : [];

  const outcome: TxOutcome = await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string; status: string; summaryJson: unknown; projectId: string; orgId: string }>>`
      SELECT "id", "status", "summaryJson", "projectId", "orgId" FROM "TenderAnalysisRun" WHERE "id" = ${runId} FOR UPDATE
    `;
    const run = locked[0];
    if (!run || run.projectId !== projectId || run.orgId !== orgId) return NOT_FOUND;
    await hooksForTests().inLock?.();

    // 是不是该项目最新的一条：在锁里查一次（与新建分析之间不加锁，结果与「先写、后建」相同，design D3）
    const latest = await tx.tenderAnalysisRun.findFirst({ where: { projectId, orgId }, orderBy: { createdAt: "desc" }, select: { id: true } });
    if (latest?.id !== run.id) return conflict(MATRIX_ERRORS.staleRun);
    if (!isRunCompleted(run.status)) return conflict(MATRIX_ERRORS.incomplete);
    const target = request.mode === "single" || request.mode === "batch" ? request.target : null;
    if (matrixRequestRejection({ runStatus: run.status, mode, target })) return conflict(MATRIX_ERRORS.approvedLocked);

    const ids = request.mode === "single" ? [request.requirementId] : request.mode === "batch" ? request.requirementIds : null;
    const rows = await tx.tenderExtractedRequirement.findMany({
      where: { analysisRunId: run.id, projectId, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, reviewStatus: true, requirementCode: true, category: true, originalRequirement: true, chineseTranslation: true },
    });
    // 全部要求必须属于这次分析（防跨项目写入）；任一无效 → 整体拒绝，不做半成功
    if (ids) {
      const owned = rows.length;
      if (owned !== new Set(ids).size) return NOT_FOUND;
    }

    const sj = asRecord(run.summaryJson);
    const matrix: Record<string, unknown> = { ...asRecord(sj.bidFitMatrix) };
    const at = new Date().toISOString();
    const noteZh = request.mode === "single" || request.mode === "batch" ? request.noteZh : null;

    // 采纳历史建议：只填未标、不是已驳回的；带 provenance（via=memory），不回写记忆（防回声）
    const suggestions = new Map<string, MemorySuggestion>();
    if (mode === "memory" && positions.length > 0) {
      const unmarked = rows.filter((r) => !matrix[r.id] && r.reviewStatus !== "REJECTED");
      for (const s of matchRequirementsToMemory(
        unmarked.map((r) => ({ id: r.id, text: r.originalRequirement || r.chineseTranslation, category: r.category })),
        positions,
        { excludeProjectId: projectId },
      )) {
        suggestions.set(s.requirementId, s);
      }
    }

    const toConfirm: string[] = [];
    const toReject: string[] = [];
    const appliedIds: string[] = [];
    for (const r of rows) {
      const hasFit = isBidFitValue(asRecord(matrix[r.id]).fit);
      const sg = suggestions.get(r.id);
      if (mode === "memory" && !sg) continue;
      const rowTarget = mode === "memory" ? sg!.fit : target;
      const d = decideRowWrite({ runStatus: run.status, mode, target: rowTarget, row: { reviewStatus: r.reviewStatus, hasFit } });
      if (d.kind === "reject") return conflict(MATRIX_ERRORS.approvedRejectedRow);
      if (d.kind === "skip") continue;
      if (d.fit === "remove") delete matrix[r.id];
      else if (d.fit !== "keep") {
        matrix[r.id] =
          mode === "memory" && sg
            ? // 来源只记项目名称与要求号等，不记别的项目的记忆记录号（读写接口另按白名单输出，旧数据也滤掉）
              { fit: d.fit, noteZh: sg.noteZh, by: userId, at, provenance: { via: "memory", kind: sg.kind, score: sg.score, sourceProjectName: sg.sourceProjectName, sourceRequirementCode: sg.sourceRequirementCode } }
            : { fit: d.fit, noteZh, by: userId, at };
      }
      if (d.review === "CONFIRMED" && r.reviewStatus !== "CONFIRMED") toConfirm.push(r.id);
      if (d.review === "REJECTED" && r.reviewStatus !== "REJECTED") toReject.push(r.id);
      appliedIds.push(r.id);
    }

    if (appliedIds.length > 0) {
      // 只改 bidFitMatrix：其余摘要键用锁里重读到的原样写回
      await tx.tenderAnalysisRun.update({ where: { id: run.id }, data: { summaryJson: toJson({ ...sj, bidFitMatrix: matrix }) } });
    }
    let reviewChanged = 0;
    if (toConfirm.length > 0) {
      reviewChanged += (await tx.tenderExtractedRequirement.updateMany({ where: { id: { in: toConfirm }, analysisRunId: run.id }, data: { reviewStatus: "CONFIRMED" } })).count;
    }
    if (toReject.length > 0) {
      reviewChanged += (await tx.tenderExtractedRequirement.updateMany({ where: { id: { in: toReject }, analysisRunId: run.id }, data: { reviewStatus: "REJECTED" } })).count;
    }
    const grouped = await tx.tenderExtractedRequirement.groupBy({ by: ["reviewStatus"], where: { analysisRunId: run.id }, _count: { _all: true } });
    const countOf = (s: string) => grouped.find((g) => g.reviewStatus === s)?._count._all ?? 0;
    const appliedSet = new Set(appliedIds);
    return {
      kind: "ok",
      matrix,
      counts: { confirmed: countOf("CONFIRMED"), pending: countOf("AI_EXTRACTED"), rejected: countOf("REJECTED") },
      appliedIds,
      reviewChanged,
      memoryRows: rows.filter((r) => appliedSet.has(r.id)),
    };
  });

  if (outcome.kind === "error") return { ok: false, status: outcome.status, error: outcome.error, code: outcome.code };

  // 审计：只在改了审阅状态时写；写入事务已经提交，写不进去不让这次请求失败（design D12）
  if (outcome.reviewChanged > 0) {
    try {
      await hooksForTests().audit?.();
      await logAudit({
        userId,
        orgId,
        projectId,
        action: REQUIREMENT_MATRIX_AUDIT_ACTION,
        targetType: "tender_analysis_run",
        targetId: runId,
        afterData: {
          action: request.mode === "memory" ? "apply-memory" : request.mode === "confirm_marked" ? "confirm-marked" : request.target,
          requirementIds: outcome.appliedIds.filter((id) => id.length > 0 && id.length <= 64).slice(0, 300),
          changedCount: outcome.reviewChanged,
        },
        request: input.httpRequest,
      });
    } catch {
      /* 审计写不进去不影响已经提交的写入 */
    }
  }

  // 合规记忆（B）：人工选的五态 → 组织级立场（T3 claim，actor=user；事务外、失败不阻塞标注）
  if ((request.mode === "single" || request.mode === "batch") && isBidFitValue(request.target) && outcome.memoryRows.length > 0) {
    const fit = request.target;
    const noteZh = request.noteZh;
    void (async () => {
      const project = await db.project.findUnique({ where: { id: projectId }, select: { orgId: true, name: true } });
      if (!project?.orgId) return;
      for (const r of outcome.memoryRows) {
        await recordCompliancePosition({
          orgId: project.orgId,
          userId,
          requirement: { text: r.originalRequirement || r.chineseTranslation, code: r.requirementCode, category: r.category },
          fit,
          noteZh,
          project: { id: projectId, name: project.name },
        });
      }
    })().catch(() => undefined);
  }

  return { ok: true, matrix: outcome.matrix, counts: outcome.counts, applied: outcome.appliedIds.length, reviewChanged: outcome.reviewChanged };
}
