-- FIX-19「系统生成的文件不进招标文件包」生产只读核对
-- 全部是 SELECT，不写任何数据。用生产库的只读连接执行即可（psql -f 本文件，或在控制台逐段执行）。
-- 列名、表名已按仓库 prisma/schema.prisma 核对（ProjectDocument.source 默认值是 'external_link'，所以第 2 条要看）。
-- 不是合并前提（协调会话 2026-11-29 按推荐定，Lucas 授权）：判定已把第 2 条查的那类行写成「旧数据兜底」
-- （来源为空或 external_link、有存储内容、不在生成 / 报价导入目录下 → 照常进招标文件包）。
-- 合并部署后跑一次，把四段结果原样贴回来：第 1、2 条核对来源值与被兜底纳入的旧行（第 2 条交项目负责人逐行核对），
-- 第 3 条是逐个点「重新分析」的名单，第 4 条看被外部链接挡住分析的项目。详见 docs/QINGYAN_FIX-19_REPORT.md。

BEGIN READ ONLY;

-- ── 1. 来源值分布：看有没有 upload / external_link / 四种系统来源以外的值（有就另开任务）──
SELECT source, "fileType", count(*) AS n,
       count(*) FILTER (WHERE "blobUrl" IS NOT NULL)     AS with_blob,
       count(*) FILTER (WHERE "contentHash" IS NOT NULL) AS with_hash,
       min("createdAt") AS first_at, max("createdAt") AS last_at
FROM "ProjectDocument"
GROUP BY source, "fileType"
ORDER BY source, "fileType";

-- ── 2. 被兜底规则纳入的旧行：来源不是 upload、却有存储内容或内容指纹、又不在生成 / 报价导入目录下 ──
--    预期 0 行（按代码历史，上传接口从 2026-04-01 建立起一直写 upload）。
--    其中 source = 'external_link' 的行就是被兜底规则纳入的旧行：已经照常进招标文件包，交项目负责人逐行核对是不是真上传，
--    不是的另开任务处理。source 是别的值的行不进包（系统文件却不在系统目录下，不该出现），出现也另开任务。
SELECT id, "projectId", title, "fileType", source, "createdAt",
       "blobUrl" IS NOT NULL AS has_blob, "contentHash" IS NOT NULL AS has_hash
FROM "ProjectDocument"
WHERE source <> 'upload'
  AND ("blobUrl" IS NOT NULL OR "contentHash" IS NOT NULL)
  AND COALESCE("blobUrl", url) NOT LIKE '%/generated/%'
  AND COALESCE("blobUrl", url) NOT LIKE '%/quote-imports/%'
ORDER BY "createdAt";

-- ── 3. 最新一份分析里纳入了非上传文件的项目（上线后逐个点「重新分析」的名单）──
WITH latest AS (
  SELECT DISTINCT ON ("projectId") id, "projectId", status, "createdAt"
  FROM "TenderAnalysisRun"
  WHERE status <> 'SUPERSEDED'
  ORDER BY "projectId", "createdAt" DESC
)
SELECT p.name, l."projectId", l.id AS run_id, l.status, l."createdAt",
       count(*) AS non_upload_docs,
       string_agg(d.title || ' [' || d.source || ' / ' || rd.role || ']', '; ') AS docs
FROM latest l
JOIN "TenderAnalysisRunDocument" rd ON rd."runId" = l.id
JOIN "ProjectDocument" d ON d.id = rd."documentId"
JOIN "Project" p ON p.id = l."projectId"
WHERE d.source <> 'upload'
GROUP BY p.name, l."projectId", l.id, l.status, l."createdAt"
ORDER BY l."createdAt" DESC;

-- ── 4. 现在被「可分析类型的外部链接」挡住分析的项目 ──────────────────────
--    类型列表与 enqueue-helpers.ts:45-58 一致，并去掉前导的点。上线后这些项目有上传文件就能手动分析。
SELECT d."projectId", p.name, count(*) AS n
FROM "ProjectDocument" d
JOIN "Project" p ON p.id = d."projectId"
WHERE d.source = 'external_link'
  AND lower(ltrim(trim(d."fileType"), '.')) IN (
    'pdf','application/pdf',
    'docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'xls','application/vnd.ms-excel',
    'csv','text/csv','txt','text/plain')
  AND d."contentHash" IS NULL AND d."blobUrl" IS NULL
GROUP BY d."projectId", p.name
ORDER BY n DESC;

ROLLBACK;
