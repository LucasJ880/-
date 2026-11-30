/**
 * Phase 1.1.1 — 以 Tender Package 为单位入队 FULL Run
 *
 * FIX-18（openspec change tender-analysis-single-entry）：旧管线的两个发起（入队、重新分析）与一键分析拿同一把
 * 项目级事务锁（src/lib/tender-workforce/single-entry.ts），锁内查一键分析在不在跑，在跑就不新建
 * （原因 workforce_active / 码 active_run，带组织开着或关着的那句）；等锁超过 10 秒回「正在启动」。
 * 开了一键分析的组织，上传 / 文件处理完后的自动入队不再发起任何分析（原因 agent_card_manual，做法 B）。
 */

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  ANALYSIS_VERSION,
  PROMPT_VERSION,
  REANALYZE_RATE_MAX,
  REANALYZE_RATE_WINDOW_MS,
  type TenderAnalysisStatus,
} from "./constants";
import { canAutoEnqueueAnalysis } from "./gate";
import { buildIdempotencyKey } from "./idempotency";
import {
  ACTIVE_RUN_STATUSES,
  shouldSupersedeActiveRun,
  SUPERSEDABLE_RUN_STATUSES,
} from "./enqueue-helpers";
import {
  computePackageFingerprint,
  detectMultiplePrimaryWarning,
  getTenderPackageDocuments,
  MAX_TENDER_PACKAGE_PAGES,
  MissingPackageContentHashError,
  packageTooLarge,
  type PackageDocument,
} from "./package";
import { getTenderPackageReadiness, readinessReason } from "./package-ready";
import {
  isTenderAutoPackageAnalysisEnabledWithEnv,
  type TenderAutoFlagEnv,
} from "./auto-flags";
import {
  isTenderWorkforceAnalysisEnabled,
  isTenderWorkforceAnalysisEnabledWithEnv,
} from "@/lib/tender-workforce/flags";
import { findWorkforceBlocking, runWithTenderStartLock } from "@/lib/tender-workforce/single-entry";
import { SINGLE_ENTRY_TEXT } from "@/lib/tender-workforce/single-entry-rules";

type Client = Prisma.TransactionClient | typeof db;

export type EnqueuePackageInput = {
  projectId: string;
  userId: string;
  orgId?: string;
  /** 强制纳入的 documentId（刚上传） */
  forceIncludeDocumentIds?: string[];
  /**
   * reanalyze：即使 fingerprint 与 REVIEW_REQUIRED 相同，也强制新跑
   * （仍遵守 rate limit / 不碰 APPROVED 状态）
   */
  forceNewRun?: boolean;
};

export type EnqueuePackageResult = {
  enqueued: boolean;
  runId?: string;
  status?: TenderAnalysisStatus | string;
  reason?: string;
  /** FIX-18：入队没成时给用户看的那句（一键分析在跑 / 正在启动）；规范化时优先用它 */
  message?: string;
  documentCount?: number;
  packageFingerprint?: string;
  classificationWarning?: string | null;
  supersededRunIds?: string[];
  suggestion?: "mark_as_tender";
};

async function findActiveByFingerprint(client: Client, input: {
  projectId: string;
  fingerprint: string;
  idempotencyKey: string;
}) {
  return client.tenderAnalysisRun.findFirst({
    where: {
      projectId: input.projectId,
      status: { in: [...ACTIVE_RUN_STATUSES] },
      OR: [
        { idempotencyKey: input.idempotencyKey },
        { sourceHashFingerprint: input.fingerprint },
      ],
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      idempotencyKey: true,
      sourceHashFingerprint: true,
    },
  });
}

async function resolveLineageRunId(client: Client, projectId: string): Promise<string | null> {
  const latest = await client.tenderAnalysisRun.findFirst({
    where: {
      projectId,
      status: { in: ["REVIEW_REQUIRED", "APPROVED", "FAILED"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return latest?.id ?? null;
}

/**
 * 仅 SUPERSEDE 比 newRun 更早的飞行中跑，避免并发互相 SUPERSEDE 成零活跃。
 * forceSameFingerprint：reanalyze 同指纹也可抢占。
 */
async function supersedeInFlightRuns(input: {
  projectId: string;
  newFingerprint: string;
  newRunId: string;
  newRunCreatedAt: Date;
  forceSameFingerprint?: boolean;
}): Promise<string[]> {
  const candidates = await db.tenderAnalysisRun.findMany({
    where: {
      projectId: input.projectId,
      status: { in: [...SUPERSEDABLE_RUN_STATUSES] },
      id: { not: input.newRunId },
      createdAt: { lt: input.newRunCreatedAt },
    },
    select: {
      id: true,
      status: true,
      sourceHashFingerprint: true,
    },
  });

  const ids: string[] = [];
  for (const old of candidates) {
    if (
      !shouldSupersedeActiveRun({
        existingFingerprint: old.sourceHashFingerprint,
        newFingerprint: input.newFingerprint,
        existingStatus: old.status,
        forceSameFingerprint: input.forceSameFingerprint,
      })
    ) {
      continue;
    }
    const updated = await db.tenderAnalysisRun.updateMany({
      where: {
        id: old.id,
        status: { in: [...SUPERSEDABLE_RUN_STATUSES] },
      },
      data: {
        status: "SUPERSEDED",
        leaseOwner: null,
        leaseExpiresAt: null,
        nextAttemptAt: null,
      },
    });
    if (updated.count > 0) ids.push(old.id);
  }
  return ids;
}

/**
 * 创建 FULL Run，绑定当前 package 全部有效文档。
 */
export async function enqueueTenderPackageAnalysis(
  input: EnqueuePackageInput,
): Promise<EnqueuePackageResult> {
  const project = await db.project.findUnique({
    where: { id: input.projectId },
    select: {
      id: true,
      orgId: true,
      workDomain: true,
      intelligenceRoom: { select: { id: true } },
    },
  });
  if (!project) {
    return { enqueued: false, reason: "project_not_found" };
  }

  const orgId = (project.orgId ?? input.orgId ?? "").trim();
  if (!orgId) {
    return { enqueued: false, reason: "missing_org" };
  }

  const gate = canAutoEnqueueAnalysis({
    workDomain: project.workDomain,
    hasIntelligenceRoom: Boolean(project.intelligenceRoom),
  });
  if (!gate.ok) {
    return {
      enqueued: false,
      reason: gate.reason,
      suggestion: "mark_as_tender",
    };
  }

  let docs: PackageDocument[];
  try {
    // 缺 hash 一律硬失败：禁止静默缩小 package（含 package API enqueue）
    docs = await getTenderPackageDocuments(input.projectId, {
      forceIncludeDocumentIds: input.forceIncludeDocumentIds,
      failOnMissingHash: true,
    });
  } catch (e) {
    if (e instanceof MissingPackageContentHashError) {
      return {
        enqueued: false,
        reason: e.code,
        documentCount: 0,
      };
    }
    throw e;
  }
  if (docs.length === 0) {
    return { enqueued: false, reason: "no_package_documents" };
  }

  if (packageTooLarge(docs)) {
    return {
      enqueued: false,
      reason: "PACKAGE_TOO_LARGE",
      documentCount: docs.length,
      packageFingerprint: computePackageFingerprint(docs),
    };
  }

  const fingerprint = computePackageFingerprint(docs);
  const idempotencyKey = buildIdempotencyKey({
    projectId: input.projectId,
    fingerprint,
    promptVersion: PROMPT_VERSION,
    analysisVersion: ANALYSIS_VERSION,
  });

  const warning = detectMultiplePrimaryWarning(docs);
  const orgEnabled = isTenderWorkforceAnalysisEnabled({ orgId });

  // FIX-18（design D4）：「查对方 → 按指纹查本方 → 新建」包进持锁的短事务；文件清单、指纹、页数都已在锁外算好。
  // 持锁之后不会再有两个入队并发撞唯一键，原来撞键后再查的兜底删掉（同一事务里撞键后再查会报 25P02）。
  const locked = await runWithTenderStartLock(orgId, input.projectId, async (tx) => {
    const workforce = await findWorkforceBlocking(tx, {
      orgId,
      projectId: input.projectId,
      orgEnabled,
    });
    if (workforce.blocked) {
      return { kind: "workforce_active" as const, message: workforce.message };
    }

    if (!input.forceNewRun) {
      const existing = await findActiveByFingerprint(tx, {
        projectId: input.projectId,
        fingerprint,
        idempotencyKey,
      });
      if (existing) return { kind: "reuse" as const, existing };
    }

    const lineageId = await resolveLineageRunId(tx, input.projectId);
    const created = await tx.tenderAnalysisRun.create({
      data: {
        orgId,
        projectId: input.projectId,
        roomId: project.intelligenceRoom?.id ?? null,
        status: "PENDING",
        runKind: "FULL",
        analysisVersion: ANALYSIS_VERSION,
        promptVersion: PROMPT_VERSION,
        idempotencyKey: input.forceNewRun
          ? buildIdempotencyKey({
              projectId: input.projectId,
              fingerprint: `${fingerprint}:reanalyze:${Date.now()}`,
              promptVersion: PROMPT_VERSION,
              analysisVersion: ANALYSIS_VERSION,
            })
          : idempotencyKey,
        sourceHashFingerprint: fingerprint,
        createdById: input.userId,
        parentRunId: null,
        supersedesRunId: lineageId,
        nextAttemptAt: new Date(),
        summaryJson: warning
          ? { classificationWarning: warning, documentCount: docs.length }
          : { documentCount: docs.length },
        documents: {
          create: docs.map((d: PackageDocument) => ({
            documentId: d.documentId,
            contentHash: d.contentHash,
            role: d.role,
          })),
        },
      },
      select: { id: true, status: true, createdAt: true },
    });
    return { kind: "created" as const, run: created };
  });

  if (!locked.ok) {
    // 等锁超过 10 秒：不新建，回「正在启动」
    return {
      enqueued: false,
      reason: "start_in_progress",
      message: SINGLE_ENTRY_TEXT.startInProgress,
      documentCount: docs.length,
      packageFingerprint: fingerprint,
    };
  }
  const outcome = locked.value;
  if (outcome.kind === "workforce_active") {
    // 一键分析在跑：不新建，不带对方记录的号（design D7）
    return {
      enqueued: false,
      reason: "workforce_active",
      message: outcome.message,
      documentCount: docs.length,
      packageFingerprint: fingerprint,
    };
  }
  if (outcome.kind === "reuse") {
    return {
      enqueued: false,
      runId: outcome.existing.id,
      status: outcome.existing.status,
      reason: "idempotent_reuse",
      documentCount: docs.length,
      packageFingerprint: fingerprint,
      classificationWarning: warning,
    };
  }
  const run = outcome.run;

  const supersededIds = await supersedeInFlightRuns({
    projectId: input.projectId,
    newFingerprint: fingerprint,
    newRunId: run.id,
    newRunCreatedAt: run.createdAt,
    forceSameFingerprint: Boolean(input.forceNewRun),
  });

  if (supersededIds.length > 0) {
    await db.tenderAnalysisRun.update({
      where: { id: run.id },
      data: { supersedesRunId: supersededIds[0] },
    });
  }

  return {
    enqueued: true,
    runId: run.id,
    status: run.status,
    reason: gate.reason,
    documentCount: docs.length,
    packageFingerprint: fingerprint,
    classificationWarning: warning,
    supersededRunIds: supersededIds,
  };
}

export type ReanalyzePackageInput = {
  projectId: string;
  orgId: string;
  actorUserId: string;
};

export type ReanalyzePackageResult =
  | {
      ok: true;
      newRunId: string;
      documentCount: number;
      packageFingerprint: string;
      status: "PENDING";
    }
  | { ok: false; error: string; code: string };

/**
 * 对当前 tender package 重新分析（不要求重传 PDF）。
 * 事务内锁飞行中 Run，避免并发留下多个 active FULL；
 * 仅在新 Run 创建成功后才 SUPERSEDE REVIEW_REQUIRED。
 * FIX-18：事务先拿与一键分析共用的锁（第一把锁），再锁 Project 行；锁内一键分析在跑就回 active_run
 * （组织开着 / 关着各一句），等锁超时回 active_run 与「正在启动」。持锁段全部走事务连接。
 */
export async function reanalyzeTenderPackage(
  input: ReanalyzePackageInput,
): Promise<ReanalyzePackageResult> {
  const recentCount = await db.tenderAnalysisRun.count({
    where: {
      projectId: input.projectId,
      orgId: input.orgId,
      createdAt: { gte: new Date(Date.now() - REANALYZE_RATE_WINDOW_MS) },
    },
  });
  if (recentCount >= REANALYZE_RATE_MAX) {
    return {
      ok: false,
      error: "重新分析过于频繁，请稍后再试",
      code: "rate_limited",
    };
  }

  let docs: PackageDocument[];
  try {
    docs = await getTenderPackageDocuments(input.projectId, {
      failOnMissingHash: true,
    });
  } catch (e) {
    if (e instanceof MissingPackageContentHashError) {
      return {
        ok: false,
        error: e.message,
        code: e.code,
      };
    }
    throw e;
  }
  if (docs.length === 0) {
    return {
      ok: false,
      error: "未找到可分析的投标 PDF（需 parse 完成且有内容指纹）",
      code: "no_package_documents",
    };
  }
  if (packageTooLarge(docs)) {
    return {
      ok: false,
      error: `投标文件包总页数超过上限（>${MAX_TENDER_PACKAGE_PAGES}），请人工选择文件后再分析`,
      code: "PACKAGE_TOO_LARGE",
    };
  }

  const fingerprint = computePackageFingerprint(docs);
  const warning = detectMultiplePrimaryWarning(docs);
  const orgEnabled = isTenderWorkforceAnalysisEnabled({ orgId: input.orgId });

  try {
    const locked = await runWithTenderStartLock(input.orgId, input.projectId, async (tx) => {
      // 锁 Project 行（非空集）：冷启动时飞行中 Run 为 0，FOR UPDATE 空集无法串行化
      await tx.$executeRaw`
        SELECT id FROM "Project" WHERE id = ${input.projectId} FOR UPDATE
      `;

      const otherActive = await tx.tenderAnalysisRun.findFirst({
        where: {
          projectId: input.projectId,
          orgId: input.orgId,
          status: { in: [...SUPERSEDABLE_RUN_STATUSES] },
        },
        select: { id: true },
      });
      if (otherActive) {
        return { blocked: "active_run" as const };
      }

      // FIX-18（design D5）：一键分析在跑就不新建
      const workforce = await findWorkforceBlocking(tx, {
        orgId: input.orgId,
        projectId: input.projectId,
        orgEnabled,
      });
      if (workforce.blocked) {
        return { blocked: "workforce_active" as const, message: workforce.message };
      }

      const project = await tx.project.findUnique({
        where: { id: input.projectId },
        select: {
          orgId: true,
          workDomain: true,
          intelligenceRoom: { select: { id: true } },
        },
      });
      if (!project?.orgId) {
        return { blocked: "missing_org" as const };
      }
      const gate = canAutoEnqueueAnalysis({
        workDomain: project.workDomain,
        hasIntelligenceRoom: Boolean(project.intelligenceRoom),
      });
      if (!gate.ok) {
        return { blocked: gate.reason as string };
      }

      const lineage = await tx.tenderAnalysisRun.findFirst({
        where: {
          projectId: input.projectId,
          status: { in: ["REVIEW_REQUIRED", "APPROVED", "FAILED"] },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });

      const run = await tx.tenderAnalysisRun.create({
        data: {
          orgId: project.orgId,
          projectId: input.projectId,
          roomId: project.intelligenceRoom?.id ?? null,
          status: "PENDING",
          runKind: "FULL",
          analysisVersion: ANALYSIS_VERSION,
          promptVersion: PROMPT_VERSION,
          idempotencyKey: buildIdempotencyKey({
            projectId: input.projectId,
            fingerprint: `${fingerprint}:reanalyze:${Date.now()}`,
            promptVersion: PROMPT_VERSION,
            analysisVersion: ANALYSIS_VERSION,
          }),
          sourceHashFingerprint: fingerprint,
          createdById: input.actorUserId,
          parentRunId: null,
          supersedesRunId: lineage?.id ?? null,
          nextAttemptAt: new Date(),
          summaryJson: warning
            ? { classificationWarning: warning, documentCount: docs.length }
            : { documentCount: docs.length },
          documents: {
            create: docs.map((d) => ({
              documentId: d.documentId,
              contentHash: d.contentHash,
              role: d.role,
            })),
          },
        },
        select: { id: true },
      });

      // 仅在新 Run 创建成功后标记 REVIEW_REQUIRED（保留 APPROVED）
      await tx.tenderAnalysisRun.updateMany({
        where: {
          projectId: input.projectId,
          orgId: input.orgId,
          status: "REVIEW_REQUIRED",
          id: { not: run.id },
        },
        data: {
          status: "SUPERSEDED",
          leaseOwner: null,
          leaseExpiresAt: null,
          nextAttemptAt: null,
        },
      });

      return { blocked: null, runId: run.id };
    });

    if (!locked.ok) {
      return { ok: false, error: SINGLE_ENTRY_TEXT.startInProgress, code: "active_run" };
    }
    const created = locked.value;
    if (created.blocked === "workforce_active") {
      const message = "message" in created ? created.message : undefined;
      return { ok: false, error: message || SINGLE_ENTRY_TEXT.blockedByWorkforceOrgOn, code: "active_run" };
    }
    if (created.blocked === "active_run") {
      return {
        ok: false,
        error: "当前分析仍在进行中，请等待完成后再重新分析",
        code: "active_run",
      };
    }
    if (created.blocked) {
      return {
        ok: false,
        error: created.blocked,
        code: created.blocked,
      };
    }

    return {
      ok: true,
      newRunId: created.runId!,
      documentCount: docs.length,
      packageFingerprint: fingerprint,
      status: "PENDING",
    };
  } catch (e) {
    // 唯一键冲突等：视为并发 reanalyze，提示稍后
    const msg = e instanceof Error ? e.message : String(e);
    if (/unique|idempotency/i.test(msg)) {
      return {
        ok: false,
        error: "当前分析仍在进行中，请等待完成后再重新分析",
        code: "active_run",
      };
    }
    throw e;
  }
}

export type EnqueueIfReadyInput = {
  projectId: string;
  userId: string;
  orgId?: string;
  /** 触发来源标记（诊断用，不影响幂等） */
  trigger?: string;
  env?: TenderAutoFlagEnv;
};

/**
 * Phase D — Package Ready 门控 + 幂等的自动入队入口。
 *
 * 语义：
 *   - flag OFF → 返回 reason:"auto_disabled"（生产默认；不改行为，调用方视为 no-op）；
 *   - FIX-18（做法 B）：组织开了一键分析 → 返回 reason:"agent_card_manual"，不发起任何分析
 *     （两条流程都不发起；由人在「AI 数字员工 · 投标分析」卡片上点）；
 *   - package 未就绪（仍在解析 / 缺 hash / 无文件）→ 返回对应 not-ready reason，不入队；
 *   - 就绪 → 委托 enqueueTenderPackageAnalysis（沿用 fingerprint/idempotencyKey/supersede，
 *     保证"一个包一个活跃 run"；重复触发/刷新/effect 重跑均幂等复用；一键分析在跑由那里的共享判定挡住）。
 *
 * 不做 forceNewRun：同一 fingerprint 已有活跃 run 即复用，不产生 churn。
 */
export async function enqueueTenderPackageIfReady(
  input: EnqueueIfReadyInput,
): Promise<EnqueuePackageResult> {
  if (
    !isTenderAutoPackageAnalysisEnabledWithEnv(
      { orgId: input.orgId ?? null },
      input.env ?? process.env,
    )
  ) {
    return { enqueued: false, reason: "auto_disabled" };
  }

  // FIX-18（design D9 做法 B）：开了一键分析的组织不自动发起
  if (
    input.orgId &&
    isTenderWorkforceAnalysisEnabledWithEnv({ orgId: input.orgId }, input.env ?? process.env)
  ) {
    return { enqueued: false, reason: "agent_card_manual" };
  }

  const readiness = await getTenderPackageReadiness(input.projectId);
  if (!readiness.ready) {
    return {
      enqueued: false,
      reason: readinessReason(readiness.code),
      documentCount: readiness.documentCount,
    };
  }

  return enqueueTenderPackageAnalysis({
    projectId: input.projectId,
    userId: input.userId,
    orgId: input.orgId,
  });
}
