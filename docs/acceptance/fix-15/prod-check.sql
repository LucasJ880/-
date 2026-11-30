-- FIX-15「一次调用的截止时间」生产只读核对
-- 全部是 SELECT，不写任何数据。时间列是不带时区的 TIMESTAMP(3)，存的是 UTC（多伦多 = UTC − 5）。
-- 由有生产只读权限的人（Lucas 或 Evan）跑，各段结果原样贴回协调会话，由协调会话补进 docs/QINGYAN_FIX-15_REPORT.md §1。
--   全文件不出错误原文：错误信息只出错误码、开头的大写代码（error_prefix，形如 SYNTHESIS_MODEL_FAILED）与几个布尔列：
--     *_synthesis_model_failed = 以 SYNTHESIS_MODEL_FAILED 开头；*_quota_or_rate_limit = 含 429 / no credits / quota / rate limit；
--     *_aborted_or_timeout = 含 abort / timeout / timed out；*_deadline_repeated = 以 INVOCATION_DEADLINE_REPEATED 开头。
--   A 段 → 确认 2026-11-22「12-3」的 t8 失败原因（FIX-20 报告 §11 也看这一段，同一次跑完）
--          A1 输出：job_id, job_status, job_error_code, job_error_prefix, job_quota_or_rate_limit, job_aborted_or_timeout,
--               job_attempts, updatedAt, t8_status, attemptCount, maxAttempts, t8_error_code, t8_error_prefix,
--               t8_synthesis_model_failed, t8_quota_or_rate_limit, t8_aborted_or_timeout, t8_deadline_repeated,
--               startedAt, completedAt, t9_status, t9_error_code, analysis_status, analysis_error_code
--          A2 输出：sequence, createdAt, eventType, step_key, attempt, tool_call_id, error_code, error_prefix,
--               synthesis_model_failed, quota_or_rate_limit, aborted_or_timeout
--          A3 输出：createdAt, runId, step_key, error_code, error_prefix, looks_like_quota_or_rate_limit, aborted_or_timeout
--   B 段 → t8、风险分析旧分支、规划三类模型调用的耗时分布
--          B1 输出：kind, outcome, n, min_s, p50_s, p90_s, p95_s, p99_s, max_s, over_60s, over_120s, over_180s, over_240s
--          B2 输出：runId, step_key, started_at, end_type, secs
--          B3 输出：domain, n, p50_s, p90_s, p99_s, max_s, over_40s, over_90s, sample_job_ids
--          B4 输出：domain, jobs, requeues, deadline_requeues（规划阶段：任务级重试的 Job 数与次数 / 因截止交还的次数）
--   C 段 → 合并部署后的观察（FIX-15 报告 §11）
--          C1 输出：runId, step_key, error_at, source（4 列）。两支：tool.failed 事件的 payload.error 以 INVOCATION_DEADLINE_REPEATED
--               开头（source = tool.failed，时间取事件 createdAt）；AgentRun.errorMessage 以它开头（规划满 3 次后走任务级重试时写入，
--               source = job.errorMessage，step_key 为空，时间取 AgentRun.updatedAt）
--          C2 输出：started_at, late_claims, sample_job_ids（一次 agent-runs 调用自己候选名单里的任务在 t+160 秒之后被认领的个数，应为 0 行；
--               认领怎么归到这一次调用、还剩哪种会误报，见该段注释）
--          C3 输出：runId, step_key, consecutive_deadline_skip（同一步连续 deadline_skip 超过 2 次的）
--          C4 输出：startedAt, trigger, depth, skipped_for_budget, deadline_continuations, yielded_continuations, continuation_scheduled
--
-- 时间窗：B1–B4、C1–C4 都用「:since」那一行。合并前（看历史分布）保持 now() - INTERVAL '120 days'；
--         一周后那一次（FIX-15 报告 §10 第 2 条）把每段里的 now() - INTERVAL '120 days' 换成部署时刻（UTC），
--         例如 TIMESTAMP '2026-12-01 18:00:00'。每一处都在行尾标了「-- :since」。

BEGIN READ ONLY;

-- ── A1. 「12-3」那次一键分析：Job、t8、t9、分析记录 ──────────────────────
--    16:27 多伦多 = 21:27 UTC 创建。AgentRun 没有 projectId 列，靠 metadata->>'projectId' 关联。
WITH job AS (
  SELECT r."id", r."status", r."errorCode", r."errorMessage", r."attempts", r."createdAt", r."updatedAt"
  FROM "AgentRun" r
  JOIN "Project" p ON p."id" = r."metadata"->>'projectId' AND p."orgId" = r."orgId"
  WHERE r."runType" = 'workforce_job'
    AND r."metadata"->>'workDomain' = 'tender'
    AND p."name" ILIKE '%12-3 Indoor Canadian Flag%'
    AND r."createdAt" >= TIMESTAMP '2026-11-22 21:20:00'
    AND r."createdAt" <  TIMESTAMP '2026-11-22 21:45:00'
)
SELECT j."id" AS job_id, j."status" AS job_status, j."errorCode" AS job_error_code,
       substring(j."errorMessage" from '^([A-Z][A-Z0-9_]{2,63}):') AS job_error_prefix,
       j."errorMessage" ~* '429|no credits|quota|rate.?limit' AS job_quota_or_rate_limit,
       j."errorMessage" ~* 'abort|timeout|timed out' AS job_aborted_or_timeout,
       j."attempts" AS job_attempts, j."updatedAt",
       s."status" AS t8_status, s."attemptCount", s."maxAttempts", s."errorCode" AS t8_error_code,
       substring(s."errorMessage" from '^([A-Z][A-Z0-9_]{2,63}):') AS t8_error_prefix,
       s."errorMessage" LIKE 'SYNTHESIS_MODEL_FAILED%' AS t8_synthesis_model_failed,
       s."errorMessage" ~* '429|no credits|quota|rate.?limit' AS t8_quota_or_rate_limit,
       s."errorMessage" ~* 'abort|timeout|timed out' AS t8_aborted_or_timeout,
       s."errorMessage" LIKE 'INVOCATION_DEADLINE_REPEATED%' AS t8_deadline_repeated,
       s."startedAt", s."completedAt",
       t9."status" AS t9_status, t9."errorCode" AS t9_error_code,
       tar."status" AS analysis_status, tar."errorCode" AS analysis_error_code
FROM job j
LEFT JOIN "AgentRunStep" s  ON s."runId" = j."id" AND s."stepKey" = 't8_synthesis'
LEFT JOIN "AgentRunStep" t9 ON t9."runId" = j."id" AND t9."stepKey" = 't9_finalize_analysis'
LEFT JOIN "TenderAnalysisRun" tar ON tar."idempotencyKey" = 'tender-workforce:v1:' || j."id"
ORDER BY j."createdAt";

-- ── A2. 同一个 Job 里 t8 的每次尝试（开始、结束、错误码与布尔列），按时间排 ──────────
--    每次失败的 tool.failed 都带 error；看第几次、几点、是不是 SYNTHESIS_MODEL_FAILED、像不像 429 / no credits、是不是被中止 / 超时。
WITH job AS (
  SELECT r."id" FROM "AgentRun" r
  JOIN "Project" p ON p."id" = r."metadata"->>'projectId' AND p."orgId" = r."orgId"
  WHERE r."runType" = 'workforce_job' AND r."metadata"->>'workDomain' = 'tender'
    AND p."name" ILIKE '%12-3 Indoor Canadian Flag%'
    AND r."createdAt" >= TIMESTAMP '2026-11-22 21:20:00' AND r."createdAt" < TIMESTAMP '2026-11-22 21:45:00'
)
SELECT e."sequence", e."createdAt", e."eventType",
       e."payload"->>'stepKey' AS step_key, e."payload"->>'attempt' AS attempt,
       e."payload"->>'toolCallId' AS tool_call_id, e."payload"->>'errorCode' AS error_code,
       substring(e."payload"->>'error' from '^([A-Z][A-Z0-9_]{2,63}):') AS error_prefix,
       (e."payload"->>'error') LIKE 'SYNTHESIS_MODEL_FAILED%' AS synthesis_model_failed,
       (e."payload"->>'error') ~* '429|no credits|quota|rate.?limit' AS quota_or_rate_limit,
       (e."payload"->>'error') ~* 'abort|timeout|timed out' AS aborted_or_timeout
FROM job j JOIN "AgentRunEvent" e ON e."runId" = j."id"
WHERE (e."payload"->>'stepKey' = 't8_synthesis')
   OR e."eventType" IN ('job.claimed','job.queued','job.failed','job.waiting_human','run.needs_human','job.completed')
ORDER BY e."sequence";

-- ── A3. 同一时段数字员工任务的工具失败里，有没有 429 / no credits / quota（看 16:40:31 多伦多 = 21:40:31 UTC 前后）──
--    只看 workforce_job；不出错误原文，只出错误码、开头的大写代码与「像不像余额不足 / 限流」「是不是被中止 / 超时」两个布尔列。
SELECT e."createdAt", e."runId", e."payload"->>'stepKey' AS step_key, e."payload"->>'errorCode' AS error_code,
       substring(e."payload"->>'error' from '^([A-Z][A-Z0-9_]{2,63}):') AS error_prefix,
       (e."payload"->>'error') ~* '429|no credits|quota|rate.?limit' AS looks_like_quota_or_rate_limit,
       (e."payload"->>'error') ~* 'abort|timeout|timed out' AS aborted_or_timeout
FROM "AgentRunEvent" e
JOIN "AgentRun" r ON r."id" = e."runId"
WHERE e."eventType" = 'tool.failed'
  AND r."runType" = 'workforce_job'
  AND e."createdAt" >= TIMESTAMP '2026-11-22 21:00:00'
  AND e."createdAt" <  TIMESTAMP '2026-11-23 00:00:00'
ORDER BY e."createdAt";

-- ── B1. t8 综合、t5 风险分析（区分「只读投影」与「旧分支调模型」）每次尝试的耗时分布 ──
--    配对：每条 tool.started 找同一 run、同一 stepKey、sequence 更大的第一条结束事件
--    （tool.completed / tool.failed / tool.yielded；yielded 不带 toolCallId，所以按 stepKey + 顺序配）。
--    没有结束事件的（被 300 秒强制结束、进程被杀）单独记一行 outcome = 'no_end_event'。
--    时间窗默认最近 120 天，按需改。
WITH started AS (
  SELECT e."runId", e."sequence", e."createdAt" AS started_at, e."payload"->>'stepKey' AS step_key
  FROM "AgentRunEvent" e
  JOIN "AgentRun" r ON r."id" = e."runId"
  WHERE e."eventType" = 'tool.started'
    AND e."payload"->>'stepKey' IN ('t8_synthesis', 't5_risk_analysis')
    AND r."runType" = 'workforce_job'
    AND e."createdAt" >= now() - INTERVAL '120 days' -- :since
),
paired AS (
  SELECT s.*, x."eventType" AS end_type, x."createdAt" AS ended_at
  FROM started s
  LEFT JOIN LATERAL (
    SELECT e2."eventType", e2."createdAt"
    FROM "AgentRunEvent" e2
    WHERE e2."runId" = s."runId"
      AND e2."sequence" > s."sequence"
      AND e2."payload"->>'stepKey' = s.step_key
      AND e2."eventType" IN ('tool.completed','tool.failed','tool.yielded','tool.started')
    ORDER BY e2."sequence"
    LIMIT 1
  ) x ON true
),
labelled AS (
  SELECT p.*,
         CASE WHEN p.step_key = 't5_risk_analysis' THEN
                CASE WHEN jsonb_path_exists(st."outputJson"::jsonb, '$.**.canonicalProjection ? (@ == true)')
                     THEN 't5_projection(no model)' ELSE 't5_legacy_or_unknown' END
              ELSE 't8_synthesis' END AS kind,
         CASE WHEN p.end_type IS NULL OR p.end_type = 'tool.started' THEN 'no_end_event'
              ELSE replace(p.end_type, 'tool.', '') END AS outcome,
         EXTRACT(EPOCH FROM (p.ended_at - p.started_at)) AS secs
  FROM paired p
  LEFT JOIN "AgentRunStep" st ON st."runId" = p."runId" AND st."stepKey" = p.step_key
)
SELECT kind, outcome, count(*) AS n,
       round(min(secs)::numeric, 1) AS min_s,
       round((percentile_cont(0.5)  WITHIN GROUP (ORDER BY secs))::numeric, 1) AS p50_s,
       round((percentile_cont(0.9)  WITHIN GROUP (ORDER BY secs))::numeric, 1) AS p90_s,
       round((percentile_cont(0.95) WITHIN GROUP (ORDER BY secs))::numeric, 1) AS p95_s,
       round((percentile_cont(0.99) WITHIN GROUP (ORDER BY secs))::numeric, 1) AS p99_s,
       round(max(secs)::numeric, 1) AS max_s,
       count(*) FILTER (WHERE secs > 60)  AS over_60s,
       count(*) FILTER (WHERE secs > 120) AS over_120s,
       count(*) FILTER (WHERE secs > 180) AS over_180s,
       count(*) FILTER (WHERE secs > 240) AS over_240s
FROM labelled
GROUP BY kind, outcome
ORDER BY kind, outcome;

-- ── B2. B1 里耗时最长的 20 次（看是不是集中在某几天 / 某几个 Job）──
WITH started AS (
  SELECT e."runId", e."sequence", e."createdAt" AS started_at, e."payload"->>'stepKey' AS step_key
  FROM "AgentRunEvent" e
  JOIN "AgentRun" r ON r."id" = e."runId"
  WHERE e."eventType" = 'tool.started'
    AND e."payload"->>'stepKey' IN ('t8_synthesis', 't5_risk_analysis')
    AND r."runType" = 'workforce_job'
    AND e."createdAt" >= now() - INTERVAL '120 days' -- :since
)
SELECT s."runId", s.step_key, s.started_at, x."eventType" AS end_type,
       round(EXTRACT(EPOCH FROM (x."createdAt" - s.started_at))::numeric, 1) AS secs
FROM started s
LEFT JOIN LATERAL (
  SELECT e2."eventType", e2."createdAt" FROM "AgentRunEvent" e2
  WHERE e2."runId" = s."runId" AND e2."sequence" > s."sequence"
    AND e2."payload"->>'stepKey' = s.step_key
    AND e2."eventType" IN ('tool.completed','tool.failed','tool.yielded','tool.started')
  ORDER BY e2."sequence" LIMIT 1
) x ON true
-- end_type = 'tool.started' 表示这一次没有结束事件（被 300 秒强制结束或进程被杀），secs 是到下一次尝试开始的间隔
ORDER BY secs DESC NULLS FIRST
LIMIT 20;

-- ── B3. 规划耗时：每条 plan.created 与它之前最近一次 job.claimed 的时间差（同一个 Job）──
--    规划在 processor.ts 首个时间片、轮次循环之前；计划写入时发 plan.created（agent-runtime-v2/persist.ts:113）。
--    差值还包含认领后到规划开始前的几次查询（通常不到 1 秒），略偏大。
WITH planned AS (
  SELECT e."runId", e."sequence", e."createdAt" AS planned_at, r."metadata"->>'workDomain' AS domain
  FROM "AgentRunEvent" e
  JOIN "AgentRun" r ON r."id" = e."runId"
  WHERE e."eventType" = 'plan.created' AND r."runType" = 'workforce_job'
    AND e."createdAt" >= now() - INTERVAL '120 days' -- :since
),
d AS (
  SELECT p.domain, p."runId" AS run_id, EXTRACT(EPOCH FROM (p.planned_at - c.claimed_at)) AS secs
  FROM planned p
  JOIN LATERAL (
    SELECT e2."createdAt" AS claimed_at FROM "AgentRunEvent" e2
    WHERE e2."runId" = p."runId" AND e2."sequence" < p."sequence" AND e2."eventType" = 'job.claimed'
    ORDER BY e2."sequence" DESC LIMIT 1
  ) c ON true
)
SELECT coalesce(domain, '(none)') AS domain, count(*) AS n,
       round((percentile_cont(0.5)  WITHIN GROUP (ORDER BY secs))::numeric, 1) AS p50_s,
       round((percentile_cont(0.9)  WITHIN GROUP (ORDER BY secs))::numeric, 1) AS p90_s,
       round((percentile_cont(0.99) WITHIN GROUP (ORDER BY secs))::numeric, 1) AS p99_s,
       round(max(secs)::numeric, 1) AS max_s,
       count(*) FILTER (WHERE secs > 40) AS over_40s,
       count(*) FILTER (WHERE secs > 90) AS over_90s,
       (array_agg(run_id ORDER BY secs DESC))[1:5] AS sample_job_ids
FROM d
GROUP BY domain
ORDER BY n DESC;

-- ── B4. 规划阶段（还没有步骤）的交还：任务级重试的 Job 数与次数、因整次调用截止交还的次数 ──
--    用来看 90 秒上限会多造成多少次重试。只数两种 job.queued：payload.retry = true（任务级重试，processor.ts 失败重试排队）
--    与 payload.invocationDeadline = true（因截止交还，FIX-15）；建任务时那条 job.queued（只带 correlation）两边都不算。
SELECT r."metadata"->>'workDomain' AS domain,
       count(DISTINCT e."runId") FILTER (WHERE e."payload"->>'retry' = 'true') AS jobs,
       count(*) FILTER (WHERE e."payload"->>'retry' = 'true') AS requeues,
       count(*) FILTER (WHERE e."payload"->>'invocationDeadline' = 'true') AS deadline_requeues
FROM "AgentRunEvent" e
JOIN "AgentRun" r ON r."id" = e."runId"
WHERE e."eventType" = 'job.queued' AND r."runType" = 'workforce_job'
  AND (e."payload"->>'retry' = 'true' OR e."payload"->>'invocationDeadline' = 'true')
  AND e."createdAt" >= now() - INTERVAL '120 days' -- :since
  AND NOT EXISTS (SELECT 1 FROM "AgentRunStep" s WHERE s."runId" = e."runId" AND s."createdAt" <= e."createdAt")
GROUP BY 1
ORDER BY 3 DESC, 4 DESC;

-- ── C1. 被截断满 3 次后再被截止、按失败计的 ──
--    步骤：tool.failed 事件的 payload.error 以 INVOCATION_DEADLINE_REPEATED 开头（时间取事件 createdAt）；
--    规划：AgentRun.errorMessage 以它开头（任务级重试 / 重试用尽时写入；时间取 AgentRun.updatedAt，标 job.errorMessage）。
SELECT e."runId", e."payload"->>'stepKey' AS step_key, e."createdAt" AS error_at, e."eventType" AS source
FROM "AgentRunEvent" e
JOIN "AgentRun" r ON r."id" = e."runId"
WHERE r."runType" = 'workforce_job'
  AND e."eventType" = 'tool.failed'
  AND e."payload"->>'error' LIKE 'INVOCATION_DEADLINE_REPEATED%'
  AND e."createdAt" >= now() - INTERVAL '120 days' -- :since
UNION ALL
SELECT r."id", NULL, r."updatedAt", 'job.errorMessage'
FROM "AgentRun" r
WHERE r."runType" = 'workforce_job'
  AND r."errorMessage" LIKE 'INVOCATION_DEADLINE_REPEATED%'
  AND r."updatedAt" >= now() - INTERVAL '120 days' -- :since
ORDER BY 3;

-- ── C2. 一次 agent-runs 调用里 t+160 秒之后还有没有它自己的认领（应为 0 行）──
--    以 AutomationRun 的开始时间为调用起点，数 job.claimed 落在 [startedAt + 160s, completedAt] 的个数，只数归到这一次调用的：
--    ① 任务在这一次的候选名单里（元数据 workforceRunIds，route.ts 写入，按认领顺序），且不是名单末尾因时间不够没认领的
--       workforceSkippedForBudget 个；② 没有更晚开始、也把它当候选的另一次 agent-runs 调用（下一次 cron 与本次重叠时归给那一次）。
--    元数据里没有 workforceRunIds 的老记录不出行。还会误报的一种：即时推进（新建任务或审批通过后响应里推一个时间片，
--    不写 AutomationRun）恰好在窗口里认领了本次名单里的任务。判读时按 sample_job_ids 看该任务那一刻前后有没有新建 / 恢复事件，
--    有就排除，例如：
--      SELECT "sequence", "createdAt", "eventType" FROM "AgentRunEvent"
--      WHERE "runId" = '<sample_job_id>' AND "eventType" IN ('job.queued','job.resumed','job.claimed') ORDER BY "sequence";
WITH inv AS (
  SELECT a."id", a."startedAt", a."completedAt", a."metadataJson" AS m
  FROM "AutomationRun" a
  WHERE a."automationKey" = 'agent-runs'
    AND a."startedAt" >= now() - INTERVAL '120 days' -- :since
    AND jsonb_typeof(a."metadataJson"->'workforceRunIds') = 'array'
),
attempted AS (
  SELECT i."id" AS inv_id, i."startedAt", x.run_id
  FROM inv i
  CROSS JOIN LATERAL jsonb_array_elements_text(i.m->'workforceRunIds') WITH ORDINALITY AS x(run_id, ord)
  WHERE x.ord <= jsonb_array_length(i.m->'workforceRunIds') - coalesce((i.m->>'workforceSkippedForBudget')::int, 0)
)
SELECT i."startedAt" AS started_at, count(e."id") AS late_claims,
       (array_agg(e."runId" ORDER BY e."createdAt"))[1:5] AS sample_job_ids
FROM inv i
JOIN attempted t ON t.inv_id = i."id"
JOIN "AgentRunEvent" e ON e."runId" = t.run_id AND e."eventType" = 'job.claimed'
  AND e."createdAt" >= i."startedAt" + INTERVAL '160 seconds'
  AND e."createdAt" <= coalesce(i."completedAt", i."startedAt" + INTERVAL '300 seconds')
WHERE NOT EXISTS (
  SELECT 1 FROM attempted t2
  WHERE t2.run_id = e."runId" AND t2.inv_id <> i."id"
    AND t2."startedAt" > i."startedAt" AND t2."startedAt" <= e."createdAt"
)
GROUP BY i."id", i."startedAt"
ORDER BY i."startedAt";

-- ── C3. 同一步连续 deadline_skip 超过 2 次的（design Risks「没发出的请求不计次数」：超过 2 次才算异常）──
--    只看每次执行的结果事件（completed / failed / yielded）；两次 deadline_skip 之间没有别的结果就算连续。
WITH outcome AS (
  SELECT e."runId", e."payload"->>'stepKey' AS step_key, e."sequence",
         (e."eventType" = 'tool.yielded' AND e."payload"->>'phase' = 'deadline_skip') AS is_skip
  FROM "AgentRunEvent" e
  JOIN "AgentRun" r ON r."id" = e."runId" AND r."runType" = 'workforce_job'
  WHERE e."eventType" IN ('tool.completed', 'tool.failed', 'tool.yielded')
    AND e."createdAt" >= now() - INTERVAL '120 days' -- :since
),
grouped AS (
  SELECT o.*, sum(CASE WHEN o.is_skip THEN 0 ELSE 1 END) OVER (PARTITION BY o."runId", o.step_key ORDER BY o."sequence") AS grp
  FROM outcome o
)
SELECT "runId", step_key, count(*) AS consecutive_deadline_skip
FROM grouped
WHERE is_skip
GROUP BY "runId", step_key, grp
HAVING count(*) > 2
ORDER BY 3 DESC;

-- ── C4. 两个新计数（自动化运行记录元数据，FIX-15 D8）：每次调用留下了多少工作、有没有安排自触发 ──
SELECT a."startedAt", a."metadataJson"->>'trigger' AS trigger, a."metadataJson"->>'depth' AS depth,
       a."metadataJson"->>'workforceSkippedForBudget' AS skipped_for_budget,
       a."metadataJson"->>'workforceDeadlineContinuations' AS deadline_continuations,
       a."metadataJson"->>'workforceYieldedContinuations' AS yielded_continuations,
       a."metadataJson"->>'continuationScheduled' AS continuation_scheduled
FROM "AutomationRun" a
WHERE a."automationKey" = 'agent-runs'
  AND a."startedAt" >= now() - INTERVAL '120 days' -- :since
  AND (coalesce((a."metadataJson"->>'workforceSkippedForBudget')::int, 0) > 0
       OR coalesce((a."metadataJson"->>'workforceDeadlineContinuations')::int, 0) > 0)
ORDER BY a."startedAt" DESC
LIMIT 200;

ROLLBACK;
