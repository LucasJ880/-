/**
 * Phase C — Tender Package Ready Gate（纯函数）
 * 运行：npx tsx src/lib/tender-auto-analysis/__tests__/package-ready.test.ts
 */

import {
  assessPackageReadiness,
  readinessReason,
  type ReadinessRow,
} from "../package-ready";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
}

const pdf = (over: Partial<ReadinessRow>): ReadinessRow => ({
  fileType: "pdf",
  parseStatus: "done",
  contentHash: "h",
  source: "upload",
  blobUrl: "/api/files/projects/p1/1764000000000_RFP.pdf",
  url: "/api/files/projects/p1/1764000000000_RFP.pdf",
  addendumOnly: false,
  ...over,
});

console.log("tender-auto-analysis package-ready");

// 空 / 无 PDF → NO_PACKAGE_DOCUMENTS
{
  const r = assessPackageReadiness([]);
  ok(!r.ready && r.code === "NO_PACKAGE_DOCUMENTS", "空项目 → NO_PACKAGE_DOCUMENTS");
}
{
  const r = assessPackageReadiness([pdf({ fileType: "doc" }), pdf({ fileType: "png" })]);
  ok(!r.ready && r.code === "NO_PACKAGE_DOCUMENTS", "无可分析文件 → NO_PACKAGE_DOCUMENTS");
}
{
  // docx/xlsx 已可切成可引用单元 → 与 PDF 同为候选
  const r = assessPackageReadiness([pdf({ fileType: "docx" }), pdf({ fileType: "xlsx" })]);
  ok(r.ready && r.documentCount === 2, "docx/xlsx 构成可分析包");
}

// 任一文件仍在解析 → DOCUMENT_PROCESSING（关键：不提前分析半包）
{
  const r = assessPackageReadiness([
    pdf({ parseStatus: "done" }),
    pdf({ parseStatus: "parsing" }),
    pdf({ parseStatus: "pending" }),
  ]);
  ok(
    !r.ready && r.code === "DOCUMENT_PROCESSING",
    "存在 parsing/pending → DOCUMENT_PROCESSING",
  );
  ok(!r.ready && r.pendingCount === 2, "pendingCount 统计正确");
}

// CASE 3 语义：10 文件仍在 processing → 不就绪
{
  const rows = Array.from({ length: 10 }, (_, i) =>
    pdf({ parseStatus: i < 3 ? "done" : "pending" }),
  );
  const r = assessPackageReadiness(rows);
  ok(!r.ready && r.code === "DOCUMENT_PROCESSING", "10 文件仍处理中 → 不就绪");
}

// CASE 4 语义：缺 contentHash 且无 blob 可回填 → MISSING_CONTENT_HASH（不静默忽略）
{
  const r = assessPackageReadiness([
    pdf({ contentHash: null, blobUrl: null }),
  ]);
  ok(
    !r.ready && r.code === "MISSING_CONTENT_HASH",
    "缺 hash 且无 blob → MISSING_CONTENT_HASH",
  );
}
{
  // 缺 hash 但有 blob 可回填 → 视为可就绪
  const r = assessPackageReadiness([pdf({ contentHash: "" })]);
  ok(r.ready, "缺 hash 但可回填 → 就绪");
}

// failed 文件不阻塞（跳过），其余就绪 → READY
{
  const r = assessPackageReadiness([
    pdf({ parseStatus: "failed" }),
    pdf({ parseStatus: "done" }),
  ]);
  ok(r.ready && r.documentCount === 1, "failed 文件跳过，其余就绪 → READY");
}

// addendum-only 文档不计入候选
{
  const r = assessPackageReadiness([pdf({ addendumOnly: true })]);
  ok(!r.ready && r.code === "NO_PACKAGE_DOCUMENTS", "仅 addendum-only → 无候选");
}

// CASE 1/2 语义：全部就绪 → READY（数量正确，供单包单 run）
{
  const rows = Array.from({ length: 10 }, () => pdf({}));
  const r = assessPackageReadiness(rows);
  ok(r.ready && r.documentCount === 10, "10 文件全就绪 → READY(count=10)");
}
{
  const r = assessPackageReadiness([pdf({})]);
  ok(r.ready && r.documentCount === 1, "单 PDF 就绪 → READY");
}

// FIX-19：就绪只看招标文件包认的文件（白名单 + 旧数据兜底，src/lib/files/document-source.ts）
{
  // 外部系统建项带来的可分析类型外部链接：没有存储内容、永远待解析
  const externalLink = pdf({ source: "external_link", parseStatus: "pending", contentHash: null, blobUrl: null, url: "https://bidtogo.example/notice.pdf" });
  const r = assessPackageReadiness([pdf({}), externalLink]);
  ok(r.ready && r.documentCount === 1, "FIX-19：待解析的外部链接 PDF 不挡就绪、不计数（上传 1 份 → 已就绪，文件数 1）");
}
{
  const rows = [
    pdf({}),
    pdf({ source: "generated", contentHash: null, blobUrl: "/api/files/projects/p1/generated/analyst_memo-v1-1.pdf" }),
    pdf({ source: "generated_customer_quotation", parseStatus: "pending", contentHash: null, blobUrl: "/api/files/projects/p1/generated/customer-quotation-q-v1-1.pdf" }),
    pdf({ source: "quote_import", fileType: "xlsx", parseStatus: "parsing", blobUrl: "/api/files/projects/p1/quote-imports/q/1_quote.xlsx" }),
    pdf({ source: "ai_checklist", fileType: "json", contentHash: null, blobUrl: null, url: "internal://bid-checklist" }),
  ];
  const r = assessPackageReadiness(rows);
  ok(r.ready && r.documentCount === 1, "FIX-19：生成文件、客户报价、报价导入（含仍在解析的）、投标准备清单不挡就绪、不计数");
}
{
  const r = assessPackageReadiness([
    pdf({ source: "generated", blobUrl: "/api/files/projects/p1/generated/internal_analysis-v1-1.pdf" }),
    pdf({ source: "quote_import", fileType: "xlsx", blobUrl: "/api/files/projects/p1/quote-imports/q/1_quote.xlsx" }),
  ]);
  ok(!r.ready && r.code === "NO_PACKAGE_DOCUMENTS" && r.documentCount === 0, "FIX-19：只有系统文件 → NO_PACKAGE_DOCUMENTS（不是已就绪）");
}
{
  // 代码之外写进来、没写来源的上传会落成 external_link（按代码历史预期没有）：有存储内容、不在系统目录下 → 兜底纳入，照常参与就绪
  const legacy = pdf({ source: "external_link", parseStatus: "pending" });
  const r = assessPackageReadiness([pdf({}), legacy]);
  ok(!r.ready && r.code === "DOCUMENT_PROCESSING" && r.documentCount === 2 && r.pendingCount === 1, "FIX-19 兜底：external_link + 有存储地址 + 不在系统目录 → 计入候选（仍在解析就挡就绪）");
  const legacyHashOnly = pdf({ source: "external_link", blobUrl: null, url: "https://blob.test/p1/rfp.pdf" });
  const r2 = assessPackageReadiness([legacyHashOnly]);
  ok(r2.ready && r2.documentCount === 1, "FIX-19 兜底：external_link + 只有指纹 → 计入候选");
  const legacyGenerated = pdf({ source: "external_link", parseStatus: "pending", contentHash: null, blobUrl: "/api/files/projects/p1/generated/x-v1-1.pdf" });
  const r3 = assessPackageReadiness([pdf({}), legacyGenerated]);
  ok(r3.ready && r3.documentCount === 1, "FIX-19 兜底：external_link 存储在 /generated/ 下 → 不计入、不挡就绪");
}

// reason 映射
{
  ok(readinessReason("NO_PACKAGE_DOCUMENTS") === "no_package_documents", "reason NO_PACKAGE_DOCUMENTS");
  ok(readinessReason("DOCUMENT_PROCESSING") === "document_processing", "reason DOCUMENT_PROCESSING");
  ok(readinessReason("MISSING_CONTENT_HASH") === "missing_content_hash", "reason MISSING_CONTENT_HASH");
}

console.log(`\npackage-ready: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
