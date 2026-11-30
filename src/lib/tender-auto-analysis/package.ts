/**
 * Phase 1.1.1 — Tender Package（同 Project 下多文档为一组分析单位）
 * 无新表：复用 TenderAnalysisRun + TenderAnalysisRunDocument（1 Run → N Docs）
 */

import { db } from "@/lib/db";
import { readBlobBuffer } from "@/lib/files/blob-access";
import { isTenderPackageDocument } from "@/lib/files/document-source";
import type { DocumentRole } from "./constants";
import { computePackageFingerprintFromPairs, sha256Content } from "./hash";
import { isAnalyzableFileType } from "./enqueue-helpers";
import { PACKAGE_ANALYSIS_MAX_PDF_PAGES } from "./page-parse";

/** 单文件解析页数上限（page-parse 已强制）+ 包分析单文件上限（选择/worker 强制） */
export { MAX_PDF_PAGES, PACKAGE_ANALYSIS_MAX_PDF_PAGES } from "./page-parse";

/** 整包页数之和上限；超过则拒绝入队，不静默截断 */
/**
 * 整包可引用单元上限（PDF 页 + 非 PDF 单元）。
 * 分片续跑后时间不再是约束，此上限只为兜住 DB/LLM 成本；纳入 docx/xlsx 后同一个
 * 招标包的单元数会显著上升（每文件另有 MAX_UNITS_PER_DOCUMENT=120 的硬上限）。
 */
export const MAX_TENDER_PACKAGE_PAGES = 400;

export type PackageDocument = {
  documentId: string;
  contentHash: string;
  role: DocumentRole;
  filename: string;
  createdAt: Date;
  pageCount: number | null;
  parseStatus: string;
};

const ROLE_PRIORITY: Record<string, number> = {
  PRIMARY: 0,
  PRICING: 1,
  FORM: 2,
  DRAWING: 3,
  SUPPLEMENT: 4,
  ATTACHMENT: 4,
  UNKNOWN: 5,
  ADDENDUM: 9,
};

/**
 * 包内角色启发式（软分类）。
 * Important：不得仅凭文件名判定 ADDENDUM（避免第二份普通 PDF 被当成补遗）。
 */
export function classifyPackageDocumentRole(title: string): DocumentRole {
  const t = (title ?? "").trim();
  if (!t) return "UNKNOWN";
  if (/\b(pricing|price\s*form|bid\s*form|报价|价格表)\b/i.test(t)) {
    return "PRICING";
  }
  if (/\b(form|annex|schedule|表格|附表)\b/i.test(t) && !/\brfp\b/i.test(t)) {
    return "FORM";
  }
  if (/\b(drawing|图纸|图集)\b/i.test(t)) return "DRAWING";
  if (/\b(spec|specification|appendix|附件|technical)\b/i.test(t)) {
    return "SUPPLEMENT";
  }
  if (/\b(rfp|rfq|itt|itb|tender|bid\s*contract|solicitation|招标|投标)\b/i.test(t)) {
    return "PRIMARY";
  }
  // 默认 PRIMARY：允许多 PRIMARY 共存，由 ambiguity warning 提示
  return "PRIMARY";
}

export function computePackageFingerprint(
  docs: ReadonlyArray<{ documentId: string; contentHash: string }>,
): string {
  return computePackageFingerprintFromPairs(docs);
}

export function sortPackageDocuments<T extends PackageDocument>(docs: T[]): T[] {
  return [...docs].sort((a, b) => {
    const pa = ROLE_PRIORITY[a.role] ?? 5;
    const pb = ROLE_PRIORITY[b.role] ?? 5;
    if (pa !== pb) return pa - pb;
    const ta = a.createdAt.getTime();
    const tb = b.createdAt.getTime();
    if (ta !== tb) return ta - tb;
    return a.documentId.localeCompare(b.documentId);
  });
}

/**
 * 是否曾被明确标为 ADDENDUM-only（历史 INCREMENTAL Run 的唯一文档）。
 * 文件名启发式不参与。
 */
async function addendumOnlyDocumentIds(projectId: string): Promise<Set<string>> {
  const incremental = await db.tenderAnalysisRun.findMany({
    where: { projectId, runKind: "INCREMENTAL" },
    select: {
      documents: { select: { documentId: true, role: true } },
    },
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

export type GetTenderPackageDocumentsOptions = {
  /** 强制纳入（例如刚上传、parse 尚未 done） */
  forceIncludeDocumentIds?: string[];
  /**
   * 缺 contentHash（且回填失败）时抛错，禁止静默缩小 package。
   * reanalyze / 强制纳入路径应开启。
   */
  failOnMissingHash?: boolean;
  /**
   * FIX-20b：只读——缺 contentHash 的文件不读存储、不回写指纹，直接按缺指纹处理。
   * 「从失败的这一步继续」判文件包变没变时用（卡片读接口、收尾都会判，不能有副作用）。
   */
  noHashBackfill?: boolean;
};

export class MissingPackageContentHashError extends Error {
  readonly code = "missing_content_hash" as const;
  constructor(readonly documentIds: string[]) {
    super(
      `投标 PDF 缺少内容指纹，无法安全入队：${documentIds.slice(0, 5).join(",")}`,
    );
    this.name = "MissingPackageContentHashError";
  }
}

/**
 * 强制纳入（forceIncludeDocumentIds）指向了不属于招标文件包的文件（FIX-19：系统生成的文件、报价导入、
 * 没有内容的外部链接）。强制纳入只来自上传接口，正常用不到；碰到就明确报出来，不再误报「缺少内容指纹」。
 */
export class ForcedDocumentNotInPackageError extends Error {
  readonly code = "forced_not_tender_package" as const;
  constructor(readonly documentIds: string[]) {
    super(
      `不是上传的招标文件，不能强制纳入招标文件包：${documentIds.slice(0, 5).join(",")}`,
    );
    this.name = "ForcedDocumentNotInPackageError";
  }
}

/**
 * 当前 Project 有效投标文件包。
 * 只从招标文件包认的文件里选（FIX-19，src/lib/files/document-source.ts：上传 + 旧数据兜底）：
 * 系统生成的文件、客户报价、报价导入、投标准备清单、没有内容的外部链接一律跳过，不读存储、不补写指纹，
 * 强制纳入（forceIncludeDocumentIds）也越不过这一条。
 * 默认：parseStatus∈{done,pending,parsing} 的 PDF，有 contentHash，非 ADDENDUM-only。
 * 不用 filename 作为身份；缺 hash 不得生成弱 fingerprint。
 *
 * 有效文件规则（MVP）：同一 Project 下所有满足上述条件的 PDF 均纳入 package
 *（含历史重复上传的不同 contentHash 版本）。尚无「当前有效版本」模型；
 * 若需排除旧版，应先在文件层归档/删除，而非依赖文件名去重。
 */
export async function getTenderPackageDocuments(
  projectId: string,
  opts?: GetTenderPackageDocumentsOptions,
): Promise<PackageDocument[]> {
  const force = new Set(opts?.forceIncludeDocumentIds ?? []);
  const addendumOnly = await addendumOnlyDocumentIds(projectId);

  const rows = await db.projectDocument.findMany({
    where: { projectId },
    select: {
      id: true,
      title: true,
      fileType: true,
      contentHash: true,
      pageCount: true,
      parseStatus: true,
      createdAt: true,
      blobUrl: true,
      url: true,
      source: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const candidates: PackageDocument[] = [];
  const skippedMissingHash: string[] = [];
  const forcedNotInPackage: string[] = [];
  for (const row of rows) {
    // FIX-19：第一步按来源判定，放在读存储补写指纹之前
    if (!isTenderPackageDocument(row)) {
      if (force.has(row.id)) forcedNotInPackage.push(row.id);
      continue;
    }
    if (!isAnalyzableFileType(row.fileType)) continue;
    if (row.parseStatus === "failed") continue;
    // 观察期包4：解析层放行到 400 页后，包分析（legacy 管线）仍守 80 页/文件
    // ——排除原因由 package-coverage 显式呈现，大文件由 Workforce 管线纳入。
    // 手动强制纳入（force）可越过选择层，但 worker 侧 PAGE_LIMIT 守卫会显式拦截。
    if (
      typeof row.pageCount === "number" &&
      row.pageCount > PACKAGE_ANALYSIS_MAX_PDF_PAGES &&
      !force.has(row.id)
    ) {
      continue;
    }
    if (addendumOnly.has(row.id) && !force.has(row.id)) continue;

    const forced = force.has(row.id);
    const parseOk =
      row.parseStatus === "done" ||
      row.parseStatus === "pending" ||
      row.parseStatus === "parsing";
    if (!parseOk && !forced) continue;

    let hash = row.contentHash?.trim() || "";
    if (!hash && row.blobUrl && !opts?.noHashBackfill) {
      // 已有文件手动 package 分析：补写 contentHash，避免必须重传
      try {
        const blob = await readBlobBuffer(row.blobUrl);
        if (blob?.buffer?.length) {
          hash = sha256Content(blob.buffer);
          await db.projectDocument.update({
            where: { id: row.id },
            data: { contentHash: hash },
          });
        }
      } catch {
        hash = "";
      }
    }
    if (!hash) {
      skippedMissingHash.push(row.id);
      continue;
    }

    candidates.push({
      documentId: row.id,
      contentHash: hash,
      role: classifyPackageDocumentRole(row.title),
      filename: row.title,
      createdAt: row.createdAt,
      pageCount: row.pageCount,
      parseStatus: row.parseStatus,
    });
  }

  if (forcedNotInPackage.length > 0) {
    throw new ForcedDocumentNotInPackageError(forcedNotInPackage);
  }

  if (opts?.failOnMissingHash && skippedMissingHash.length > 0) {
    throw new MissingPackageContentHashError(skippedMissingHash);
  }

  // 强制纳入的文档若仍无 hash，同样硬失败（避免 Upload B 静默丢掉 A）
  if (force.size > 0) {
    const have = new Set(candidates.map((d) => d.documentId));
    const missingForced = [...force].filter((id) => !have.has(id));
    if (missingForced.length > 0) {
      throw new MissingPackageContentHashError(missingForced);
    }
  }

  return sortPackageDocuments(candidates);
}

export function packagePageCountTotal(
  docs: ReadonlyArray<{ pageCount: number | null }>,
): number | null {
  let sum = 0;
  let known = 0;
  for (const d of docs) {
    if (typeof d.pageCount === "number" && d.pageCount >= 0) {
      sum += d.pageCount;
      known += 1;
    }
  }
  if (known === 0) return null;
  return sum;
}

export function packageTooLarge(
  docs: ReadonlyArray<{ pageCount: number | null }>,
): boolean {
  const total = packagePageCountTotal(docs);
  return total != null && total > MAX_TENDER_PACKAGE_PAGES;
}

export function detectMultiplePrimaryWarning(
  docs: ReadonlyArray<{ role: string }>,
): string | null {
  const n = docs.filter((d) => d.role === "PRIMARY").length;
  if (n <= 1) return null;
  return `classification_ambiguity: ${n} documents classified as PRIMARY`;
}

export { normalizeRequirementFingerprint } from "./hash";
