/**
 * Phase C — Tender Package Ready Gate
 *
 * "Upload Complete != Package Ready"。自动分析必须等到整个 package 稳定可枚举，
 * 而不是浏览器最后一个 upload 成功就立即触发。最低就绪条件（任务书 §二）：
 *   - 本项目存在有效招标 PDF（Document record 已建）
 *   - 没有文件仍处于 parsing/pending（预处理未完成 → DOCUMENT_PROCESSING）
 *   - 有效文件 contentHash 已就绪（或可从 blob 回填）
 *   - package 可稳定枚举（非空）
 *
 * 纯函数 assessPackageReadiness 便于单测；getTenderPackageReadiness 负责取数。
 * 注意：本 gate 只做"是否就绪"判定，不改变 getTenderPackageDocuments 的既有纳入口径
 * （后者在 worker 侧仍可自愈解析）。就绪门用于"自动触发时机"，避免分析半包。
 */

import { db } from "@/lib/db";
import { isTenderPackageDocument } from "@/lib/files/document-source";
import { isAnalyzableFileType } from "./enqueue-helpers";

export type PackageReadinessCode =
  | "NO_PACKAGE_DOCUMENTS"
  | "DOCUMENT_PROCESSING"
  | "MISSING_CONTENT_HASH";

export type PackageReadiness =
  | { ready: true; documentCount: number }
  | {
      ready: false;
      code: PackageReadinessCode;
      documentCount: number;
      pendingCount?: number;
    };

/** 就绪判定所需的最小行形状（便于纯函数测试）。 */
export type ReadinessRow = {
  fileType: string | null | undefined;
  parseStatus: string;
  contentHash: string | null | undefined;
  /** 文件来源（FIX-19：只有招标文件包认的文件参与就绪判定，见 src/lib/files/document-source.ts） */
  source: string | null | undefined;
  /** 存储地址：存在 → contentHash 可按需回填，不算缺失；也用于旧数据兜底判目录 */
  blobUrl: string | null | undefined;
  /** 文件链接（没有存储地址时，旧数据兜底按它判目录） */
  url: string | null | undefined;
  /** 历史 INCREMENTAL 唯一 ADDENDUM 文档：不计入常规 package 候选 */
  addendumOnly: boolean;
};

/** reason 字符串（供 enqueue 结果规范化复用）。 */
export function readinessReason(code: PackageReadinessCode): string {
  switch (code) {
    case "NO_PACKAGE_DOCUMENTS":
      return "no_package_documents";
    case "DOCUMENT_PROCESSING":
      return "document_processing";
    case "MISSING_CONTENT_HASH":
      return "missing_content_hash";
  }
}

/**
 * 纯函数：给定项目内文档行，判定 package 是否就绪。
 * 候选 = 招标文件包认的（FIX-19）可解析文件（PDF / docx / xlsx / csv / txt；非 failed、非 addendum-only）。
 * 系统生成的文件、报价导入、没有内容的外部链接不论处在哪种解析状态都不挡就绪、不计数。
 */
export function assessPackageReadiness(
  rows: ReadonlyArray<ReadinessRow>,
): PackageReadiness {
  const candidates = rows.filter(
    (r) =>
      isTenderPackageDocument(r) &&
      isAnalyzableFileType(r.fileType ?? "") &&
      r.parseStatus !== "failed" &&
      !r.addendumOnly,
  );

  if (candidates.length === 0) {
    return { ready: false, code: "NO_PACKAGE_DOCUMENTS", documentCount: 0 };
  }

  // 任一候选仍在解析/待解析 → 预处理未完成，尚不能安全分析半包。
  const stillProcessing = candidates.filter(
    (r) => r.parseStatus === "pending" || r.parseStatus === "parsing",
  );
  if (stillProcessing.length > 0) {
    return {
      ready: false,
      code: "DOCUMENT_PROCESSING",
      documentCount: candidates.length,
      pendingCount: stillProcessing.length,
    };
  }

  // 全部解析完成后，contentHash 必须就绪（或可回填）；不得静默丢文件。
  const missingHash = candidates.filter(
    (r) => !(r.contentHash ?? "").trim() && !r.blobUrl,
  );
  if (missingHash.length > 0) {
    return {
      ready: false,
      code: "MISSING_CONTENT_HASH",
      documentCount: candidates.length,
    };
  }

  return { ready: true, documentCount: candidates.length };
}

/** 历史 INCREMENTAL 唯一 ADDENDUM 文档集合（与 package.ts 口径一致）。 */
async function addendumOnlyDocumentIds(
  projectId: string,
): Promise<Set<string>> {
  const incremental = await db.tenderAnalysisRun.findMany({
    where: { projectId, runKind: "INCREMENTAL" },
    select: { documents: { select: { documentId: true, role: true } } },
    take: 50,
    orderBy: { createdAt: "desc" },
  });
  const out = new Set<string>();
  for (const run of incremental) {
    if (run.documents.length === 1 && run.documents[0]!.role === "ADDENDUM") {
      out.add(run.documents[0]!.documentId);
    }
  }
  return out;
}

/** 取数并判定当前项目 tender package 是否就绪。 */
export async function getTenderPackageReadiness(
  projectId: string,
): Promise<PackageReadiness> {
  const [rows, addendumOnly] = await Promise.all([
    db.projectDocument.findMany({
      where: { projectId },
      select: {
        id: true,
        fileType: true,
        parseStatus: true,
        contentHash: true,
        blobUrl: true,
        url: true,
        source: true,
      },
    }),
    addendumOnlyDocumentIds(projectId),
  ]);

  return assessPackageReadiness(
    rows.map((r) => ({
      fileType: r.fileType,
      parseStatus: r.parseStatus,
      contentHash: r.contentHash,
      source: r.source,
      blobUrl: r.blobUrl,
      url: r.url,
      addendumOnly: addendumOnly.has(r.id),
    })),
  );
}
