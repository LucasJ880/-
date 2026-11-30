-- FIX-18「招标分析只留一个入口」生产只读核对（openspec change tender-analysis-single-entry，design「Migration Plan」第 3 步）
-- 全部是 SELECT，不写任何数据。用生产库的只读连接执行（psql -f 本文件，或在控制台逐段执行）。
-- 部署后交 Lucas（或他指定的、有生产只读权限的人）跑一次。报告（docs/QINGYAN_FIX-18_REPORT.md「合并后要人做的事」）只写
-- 跑的日期与各段行数；带项目号或用户号的结果直接交 Lucas，不进 git（照 FIX-24 先例）。
-- 表名、列名按仓库 prisma/schema.prisma 核对：TenderAnalysisRun / AgentRun / Project 都没有 @@map；
-- AgentRun 没有 projectId 列，招投标作业按 metadata->>'projectId' 与 metadata->>'workDomain' = 'tender' 认项目
-- （src/lib/tender-workforce/single-entry.ts tenderJobWhere）；一键分析的分析记录 analysisVersion = 'tender-workforce-analysis-v1'。
-- 时间列是不带时区的 TIMESTAMP(3)，存 UTC。多伦多 11 月为 UTC−5：2026-11-22 16:27（多伦多）= 21:27 UTC。
--
-- 输出哪些列（第一列 check_no 是段号）：
--   1：组织编号、项目编号、旧管线进行中的条数与最早 / 最晚建立时间、进行中的招投标作业条数与状态
--   1b：项目编号、旧管线失败待重试的条数与各条的「状态:已尝试次数」、进行中的招投标作业状态（只出项目号与状态）
--   2：组织编号、项目编号、待审结果条数、各条的「版本:编号:建立时间」、最早 / 最晚建立时间
--   3：项目「12-3」在 16:27（多伦多）前后各 60 分钟内的分析记录与招投标作业：类型、项目编号、记录编号、版本 / 请求号、
--      状态、发起人编号、建立时间（UTC）、被替代的上一条
-- 不输出项目名、文件标题、正文、分析摘要或错误原文（项目名只在第 3 段的筛选条件里用，不出现在结果里）。
-- 第 3 段请求号的读法（tasks 5.2 核实方法）：UUID 是卡片发起的；以 auto-enqueue: 开头的是自动入队改派的一键分析（本次已删）；
-- 旧管线记录没有请求号，看 createdById 与 createdAt，再配合 Vercel 日志里 16:27 前后的
-- POST /api/projects/<id>/tender-analysis/package（看 action）、POST …/tender-analysis/agent、POST …/files 与
-- [tender-auto-analysis] auto-enqueue outcome 日志行判断是哪两个入口。本次不下结论。

BEGIN READ ONLY;

-- ── 1. 部署时同一项目两条流程都有进行中的单（互斥上线前就在并行的；两单都跑完后会多出一份待审结果）──────────
WITH legacy AS (
  SELECT r."orgId", r."projectId",
         count(*) AS legacy_in_flight,
         min(r."createdAt") AS legacy_first_at,
         max(r."createdAt") AS legacy_last_at
  FROM "TenderAnalysisRun" r
  WHERE r."analysisVersion" <> 'tender-workforce-analysis-v1'
    AND r.status IN ('PENDING', 'EXTRACTING', 'ANALYZING')
  GROUP BY r."orgId", r."projectId"
), jobs AS (
  SELECT a."orgId", a.metadata->>'projectId' AS "projectId",
         count(*) AS jobs_active,
         string_agg(DISTINCT a.status, ',') AS job_statuses
  FROM "AgentRun" a
  WHERE a."runType" = 'workforce_job'
    AND a.metadata->>'workDomain' = 'tender'
    AND a.status IN ('queued', 'acknowledged', 'planning', 'planned', 'running', 'executing',
                     'verifying', 'repairing', 'awaiting_approval', 'needs_human')
  GROUP BY a."orgId", a.metadata->>'projectId'
)
SELECT '1' AS check_no, l."orgId", l."projectId",
       l.legacy_in_flight, l.legacy_first_at, l.legacy_last_at,
       j.jobs_active, j.job_statuses
FROM legacy l
JOIN jobs j ON j."orgId" = l."orgId" AND j."projectId" = l."projectId"
ORDER BY l.legacy_last_at DESC;

-- ── 1b. 部署时同一项目旧管线有一单失败待重试、一键分析作业又在进行（挑错复核 F6）──────────────────────
--    旧管线定时任务的候选查询与认领只看分析记录本身（FAILED、尝试次数 < 5 就重试，不看一键分析作业）；
--    这次的互斥只在「点下去」时生效（一键分析发起时把失败待重试标成已被替代，design D6），
--    部署时已经处于这种状态的项目，部署后定时任务照样会重试那一单，与作业并行。查到了交 Lucas 定取消哪一单。
--    「失败待重试」的口径与 D6 相同：非一键分析版本、FAILED、attemptCount < 5（worker.ts MAX_ATTEMPTS）。
WITH retry AS (
  SELECT r."orgId", r."projectId",
         count(*) AS legacy_retry_pending,
         string_agg(r.status || ':' || r."attemptCount", ',' ORDER BY r."createdAt") AS legacy_statuses
  FROM "TenderAnalysisRun" r
  WHERE r."analysisVersion" <> 'tender-workforce-analysis-v1'
    AND r.status = 'FAILED'
    AND r."attemptCount" < 5
  GROUP BY r."orgId", r."projectId"
), jobs AS (
  SELECT a."orgId", a.metadata->>'projectId' AS "projectId",
         string_agg(DISTINCT a.status, ',') AS job_statuses
  FROM "AgentRun" a
  WHERE a."runType" = 'workforce_job'
    AND a.metadata->>'workDomain' = 'tender'
    AND a.status IN ('queued', 'acknowledged', 'planning', 'planned', 'running', 'executing',
                     'verifying', 'repairing', 'awaiting_approval', 'needs_human')
  GROUP BY a."orgId", a.metadata->>'projectId'
)
SELECT '1b' AS check_no, t."projectId", t.legacy_retry_pending, t.legacy_statuses, j.job_statuses
FROM retry t
JOIN jobs j ON j."orgId" = t."orgId" AND j."projectId" = t."projectId"
ORDER BY t."projectId";

-- ── 2. 同一项目有两份及以上「等待审核」的分析记录（多份待审并存，后续任务第 6 条）──────────────────────
SELECT '2' AS check_no, r."orgId", r."projectId",
       count(*) AS review_required,
       string_agg(r."analysisVersion" || ':' || r.id || ':' || to_char(r."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS'),
                  ' | ' ORDER BY r."createdAt") AS runs,
       min(r."createdAt") AS first_at,
       max(r."createdAt") AS last_at
FROM "TenderAnalysisRun" r
WHERE r.status = 'REVIEW_REQUIRED'
GROUP BY r."orgId", r."projectId"
HAVING count(*) >= 2
ORDER BY max(r."createdAt") DESC;

-- ── 3. 2026-11-22 16:27（多伦多）并行两单那个项目（「12-3」）前后的分析记录与招投标作业 ──────────────────
--    窗口：20:27–22:27 UTC（16:27 前后各 60 分钟）。项目名按 FIX-13 / 交接文档记的「12-3」开头匹配；
--    查出多个同名项目时按组织与项目编号区分。
WITH proj AS (
  SELECT p.id, p."orgId" FROM "Project" p WHERE p.name LIKE '12-3%'
)
SELECT '3' AS check_no, 'TenderAnalysisRun' AS kind, r."projectId",
       r.id, r."analysisVersion" AS version_or_request, r.status, r."createdById" AS initiated_by,
       r."createdAt", r."supersedesRunId"
FROM "TenderAnalysisRun" r
JOIN proj ON proj.id = r."projectId"
WHERE r."createdAt" BETWEEN TIMESTAMP '2026-11-22 20:27:00' AND TIMESTAMP '2026-11-22 22:27:00'
UNION ALL
SELECT '3', 'AgentRun', a.metadata->>'projectId',
       a.id, a.metadata->>'requestId', a.status, a.metadata->>'initiatedByUserId',
       a."createdAt", NULL
FROM "AgentRun" a
JOIN proj ON proj.id = a.metadata->>'projectId' AND proj."orgId" = a."orgId"
WHERE a."runType" = 'workforce_job'
  AND a.metadata->>'workDomain' = 'tender'
  AND a."createdAt" BETWEEN TIMESTAMP '2026-11-22 20:27:00' AND TIMESTAMP '2026-11-22 22:27:00'
ORDER BY 8;

ROLLBACK;
