-- FIX-19「系统生成的文件不进招标文件包」生产只读核对
-- 全部是 SELECT，不写任何数据。用生产库的只读连接执行即可（psql -f 本文件，或在控制台逐段执行）。
-- 列名、表名已按仓库 prisma/schema.prisma 核对（ProjectDocument.source 默认值是 'external_link'，所以第 2 条要看）。
-- 不是合并前提（协调会话 2026-11-29 按推荐定，Lucas 授权）：判定已把第 2 条查的那类行写成「旧数据兜底」
-- （来源为空或 external_link、有存储内容、不在生成 / 报价导入目录下 → 照常进招标文件包）。
-- 合并部署后跑一次，把四段结果原样贴到 PR #610 的评论里或发给协调会话。详见 docs/QINGYAN_FIX-19_REPORT.md §9。
--
-- 输出哪些列（第一列 check_no 是段号）：
--   1：来源值、文件类型、行数、有存储地址 / 有指纹的行数、最早 / 最晚建立时间
--   2：文件编号、项目编号、文件类型、来源、建立时间、有没有存储地址、有没有指纹
--   3：项目名、项目编号、分析编号、分析状态、建立时间、不该在里面的文件数、「来源/角色」汇总、文件编号
--   4：项目编号、项目名、文件数
-- 不输出任何文件标题、正文、存储地址或链接原文（标题里可能有客户与报价信息；参照 FIX-26 去掉报价单标题的做法）。
-- 「有存储地址 / 有指纹」与判定函数（src/lib/files/document-source.ts）基本同口径：空串与只有空格的都算没有；
-- 制表符、换行、不换行空格这类空白判定函数也算没有，这里的 btrim 不算（实际数据不会出现：写入方只写代理地址、
-- sha256 指纹或不写；挑错复核的 19 种夹具里 16 种两边一致，不一致的 3 种都是这类空白）。

BEGIN READ ONLY;

-- ── 1. 来源值分布：看有没有 upload / external_link / 四种系统来源以外的值（有就另开任务）──
SELECT '1' AS check_no, source, "fileType", count(*) AS n,
       count(*) FILTER (WHERE NULLIF(btrim("blobUrl"), '') IS NOT NULL)     AS with_blob,
       count(*) FILTER (WHERE NULLIF(btrim("contentHash"), '') IS NOT NULL) AS with_hash,
       min("createdAt") AS first_at, max("createdAt") AS last_at
FROM "ProjectDocument"
GROUP BY source, "fileType"
ORDER BY source, "fileType";

-- ── 2. 被兜底规则纳入的旧行（与判定函数的兜底条件逐条相同）──────────────────────
--    来源为空或 external_link，有存储地址或指纹，存储地址（没有时取链接）不在生成 / 报价导入目录下。
--    预期 0 行（按代码历史，上传接口从 2026-04-01 建立起一直写 upload）。
--    不为 0：这些行已经照常进招标文件包，交项目负责人逐行核对是不是真上传（在文件抽屉的「外部链接」分组下）；
--    不是的另开任务处理。
SELECT '2' AS check_no, id, "projectId", "fileType", source, "createdAt",
       NULLIF(btrim("blobUrl"), '') IS NOT NULL     AS has_blob,
       NULLIF(btrim("contentHash"), '') IS NOT NULL AS has_hash
FROM "ProjectDocument"
WHERE (source IS NULL OR source = 'external_link')
  AND (NULLIF(btrim("blobUrl"), '') IS NOT NULL OR NULLIF(btrim("contentHash"), '') IS NOT NULL)
  AND COALESCE(NULLIF(btrim("blobUrl"), ''), url, '') NOT LIKE '%/generated/%'
  AND COALESCE(NULLIF(btrim("blobUrl"), ''), url, '') NOT LIKE '%/quote-imports/%'
ORDER BY "createdAt";

-- ── 3. 最新一份分析纳入了招标文件包以外的文件的项目（上线后逐个点「重新分析」的名单）──
--    「招标文件包的文件」= 来源为 upload，或第 2 条那类被兜底纳入的旧行；兜底纳入的旧行算上传，不进名单。
WITH latest AS (
  SELECT DISTINCT ON ("projectId") id, "projectId", status, "createdAt"
  FROM "TenderAnalysisRun"
  WHERE status <> 'SUPERSEDED'
  ORDER BY "projectId", "createdAt" DESC
),
pkg AS (
  SELECT d.id,
         COALESCE(
           d.source = 'upload'
           OR ((d.source IS NULL OR d.source = 'external_link')
               AND (NULLIF(btrim(d."blobUrl"), '') IS NOT NULL OR NULLIF(btrim(d."contentHash"), '') IS NOT NULL)
               AND COALESCE(NULLIF(btrim(d."blobUrl"), ''), d.url, '') NOT LIKE '%/generated/%'
               AND COALESCE(NULLIF(btrim(d."blobUrl"), ''), d.url, '') NOT LIKE '%/quote-imports/%'),
           false) AS in_package
  FROM "ProjectDocument" d
)
SELECT '3' AS check_no, p.name, l."projectId", l.id AS run_id, l.status, l."createdAt",
       count(*) AS not_in_package_docs,
       string_agg(DISTINCT COALESCE(NULLIF(btrim(d.source), ''), '(空)') || '/' || rd.role, ', ') AS source_roles,
       string_agg(d.id, ',' ORDER BY d.id) AS document_ids
FROM latest l
JOIN "TenderAnalysisRunDocument" rd ON rd."runId" = l.id
JOIN "ProjectDocument" d ON d.id = rd."documentId"
JOIN pkg ON pkg.id = d.id
JOIN "Project" p ON p.id = l."projectId"
WHERE NOT pkg.in_package
GROUP BY p.name, l."projectId", l.id, l.status, l."createdAt"
ORDER BY l."createdAt" DESC;

-- ── 4. 现在被「可分析类型的外部链接」挡住分析的项目 ──────────────────────
--    类型列表与 enqueue-helpers.ts:45-58 一致，并去掉前导的点。上线后这些项目有上传文件就能手动分析。
SELECT '4' AS check_no, d."projectId", p.name, count(*) AS n
FROM "ProjectDocument" d
JOIN "Project" p ON p.id = d."projectId"
WHERE d.source = 'external_link'
  AND lower(ltrim(trim(d."fileType"), '.')) IN (
    'pdf','application/pdf',
    'docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'xls','application/vnd.ms-excel',
    'csv','text/csv','txt','text/plain')
  AND NULLIF(btrim(d."contentHash"), '') IS NULL AND NULLIF(btrim(d."blobUrl"), '') IS NULL
GROUP BY d."projectId", p.name
ORDER BY n DESC;

ROLLBACK;
