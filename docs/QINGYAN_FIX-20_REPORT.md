# FIX-20 报告：综合汇总没做出来不再扣住招标分析结果，受阻时说清原因与重试

| 项 | 值 |
|---|---|
| change | `tender-job-synthesis-degrade`（新能力 `tender/analysis-synthesis-degrade` 7 条要求、`agents/workforce-step-retry-visibility` 8 条要求；改 `tender/analysis-failure-surfacing` 4 条、加 2 条「三处说同一句」「失败步骤与非失败步骤怎样取原因」） |
| TASKFLOW | FIX-20（Phase F（续）— 情报串联表，FIX-13 之后；生产实测修复，2026-11-22） |
| 来源 | Evan 2026-11-22 生产实测「12-3 Indoor Canadian Flag」一键分析：第 8 步综合汇总因 AI 账户余额不足失败，第 9 步没开始，分析停在「分析中」，16:44:29 `[tender-alert] … code=blocked_graph`，通知写「前置步骤没有完成」；Lucas 提供的同日 Vercel 生产日志：OpenAI 429「no credits remaining」（多伦多时间 16:40:31 起） |
| 拍板 | Evan 2026-11-22：「GATE 按你的推荐来」——design「留给 GATE」G1–G8 都按推荐；G7 于 2026-11-23 多维审查后由协调会话复议为 B（完成通知也写明，见 design G7）。G1 的生产 SQL 还没跑（见 §1） |
| 分支 | `claude/zen-turing-azudvx-fix20`（协调会话先合入 main `07c02358`：含 FIX-12 / FIX-13 / FIX-17、CHAIN-4c；交叉验证后又合入最新 main `595fb896`（#551、FIX-17 归档、CHAIN-2b / CHAIN-3b、RFQ-PDF 等），合并提交 `d9233e41`）；Lucas 2026-11-29 同意推送，已推到远端（头 `ab7ac48b`）；之后再合入 main `6caa3a99`（FIX-14 / FIX-21 / FIX-23 / FIX-24 / FIX-25 / FIX-26a、CHAIN-3d / 3e / 4d、BIDPAGE-1 / 3–6、TREE-1–3 等），合并提交 `909e9e55`，核对见 §14；同一工作树里的 FIX-20b `tender-job-continue-from-failed` **本次没有实施** |
| PR | #607（2026-11-30 合并，合并提交 `a0b13e53`）；archive `2026-11-30-tender-job-synthesis-degrade`（归档小 PR #609）；合并前又合入 main `ce5cb3bb`（CHAIN-2e，合并提交 `5077a165`）后 typecheck 0、主规格 168 / 168、测试注册 739，归档后 170 / 170 |
| 性质 | 改处理器、执行器（只剩错误码回调与让出分支）、读模型、收尾、完成通知一句与两处界面。零 schema、零新模型调用入口、没有新出站、运行时架构基线一行不改，执行器从 workforce-runtime 取的名字没有增加。**没有开关——合并即生效** |

## 0. 一句话

以前：一键分析的第 8 步「综合汇总」（只给整个 AI 任务写一段汇总，不产出任何招标分析内容，任何页面也不显示它）一失败，第 9 步就不开始，招标分析结果被扣在「分析中」，通知还写成「前置步骤没有完成」。现在：第 8 步不管因为什么执行失败，下一轮就把它记为「已跳过」，第 9 步照常把分析改为待审阅；作业页、项目卡片和完成通知写明「AI 数字员工的综合汇总未生成：AI 账户余额不足，请联系平台管理员充值。充值后不必为此重新分析，下次分析会照常生成综合汇总。」。进行中的作业重试期间写「等待 / 正在第 N 次重试」，停下时写失败那一步自己的原因。

已经停在「需要人工处理」的旧 Job（包括 11-22「12-3」那一个）不会被救回：上线后在项目里点「重新分析」，或等 FIX-20b 合并后点「从失败的这一步继续」。

术语：「降级」= 把失败的综合汇总改成「已跳过」并补上交接数据，让第 9 步照常开工；「交接数据」= 每一步完成时写给下游的结构化摘要（`workforceHandoff`）；「一轮」= 处理器驱动执行器推进一次（每次定时任务里最多 6 轮）；「隔离库」= 本机专门跑测试的数据库，和生产无关。

## 1. 生产事实（**生产 SQL 待跑，结果补进本节**）

已知：

- 来源一：Evan 2026-11-22 实测与 `[tender-alert]` 日志——16:27 创建 Job；t3 16:28–16:41；t4–t7 16:42 完成；第 8 步 `t8_synthesis` 失败（Evan 说是 AI 账户余额不足）；第 9 步没开始；16:44:29 `[tender-alert] … code=blocked_graph`（收尾把分析记录改成「AI 分析未完成」、发失败通知之后才会打这条日志，`analysis-run-service.ts:455-476`）。
- 来源二：Lucas 提供的同日 Vercel 生产日志，OpenAI 429 的原文是「no credits remaining」（多伦多时间 16:40:31 起）。本次把这句加进了余额不足的识别字面量（§2 第 1 条）。**这句原文以生产 prod-check A 段（`docs/acceptance/fix-15/prod-check.sql`，在 FIX-15 分支）的结果为准，结果回来若原文不同再补**（只改 `src/lib/workforce-runtime/constants.ts` 的 `MODEL_QUOTA_EXHAUSTED_LITERALS` 一处，加一条测试）。
- 改动前的代码在隔离库上复现了同一现象（§4）：第 9 步待开始、Job `needs_human` / `blocked_graph`、分析记录「AI 分析未完成」、原因「卡在第 8 步〈Workforce 执行汇总〉：前置步骤没有完成」、日志 `[tender-alert] … code=blocked_graph`。

待跑：design 附录的两条只读 SQL（G1；容器里没有生产连接）。原文照抄如下，跑完把结果贴在下面「结果」处：

时间列是不带时区的 `TIMESTAMP(3)`，存 UTC（迁移 `00000000000000_greenfield_baseline_pre_phase4/migration.sql:2872-2873`）。AgentRun 没有 projectId 列，靠 `metadata->>'projectId'` 关联项目（`trigger-service.ts:70-84`）；分析记录用 `idempotencyKey = 'tender-workforce:v1:' || jobId` 关联（`analysis-run-service.ts:57-59`）。多伦多 11 月为 UTC−5，16:27 即 21:27 UTC。

```sql
-- ① Job 状态 + t8 步骤 + t9 状态 + 分析记录
WITH job AS (
  SELECT r."id", r."orgId", r."status", r."errorCode", r."errorMessage", r."attempts",
         r."leaseExpiresAt", r."nextAttemptAt", r."createdAt", r."updatedAt"
  FROM "AgentRun" r
  JOIN "Project" p ON p."id" = r."metadata"->>'projectId' AND p."orgId" = r."orgId"
  WHERE r."runType" = 'workforce_job'
    AND r."metadata"->>'workDomain' = 'tender'
    AND p."name" ILIKE '%12-3 Indoor Canadian Flag%'
    AND r."createdAt" >= TIMESTAMP '2026-11-22 21:20:00'
    AND r."createdAt" <  TIMESTAMP '2026-11-22 21:45:00'
)
SELECT j."id" AS job_id, j."status" AS job_status, j."errorCode" AS job_error_code,
       LEFT(j."errorMessage", 300) AS job_error_message, j."attempts" AS job_attempts,
       j."leaseExpiresAt", j."nextAttemptAt", j."updatedAt" AS job_updated_at,
       s."status" AS t8_status, s."attemptCount", s."maxAttempts", s."errorCode" AS t8_error_code,
       LEFT(s."errorMessage", 500) AS t8_error_message, s."startedAt", s."completedAt",
       t9."status" AS t9_status,
       tar."id" AS analysis_run_id, tar."status" AS analysis_status, tar."errorCode" AS analysis_error_code
FROM job j
LEFT JOIN "AgentRunStep" s  ON s."runId" = j."id" AND s."stepKey" = 't8_synthesis'
LEFT JOIN "AgentRunStep" t9 ON t9."runId" = j."id" AND t9."stepKey" = 't9_finalize_analysis'
LEFT JOIN "TenderAnalysisRun" tar ON tar."idempotencyKey" = 'tender-workforce:v1:' || j."id"
ORDER BY j."createdAt";

-- ② 同一 run 里与 t8 相关的事件 + 21:41 UTC 之后的 Job 级事件
WITH job AS (
  SELECT r."id" FROM "AgentRun" r
  JOIN "Project" p ON p."id" = r."metadata"->>'projectId' AND p."orgId" = r."orgId"
  WHERE r."runType" = 'workforce_job' AND r."metadata"->>'workDomain' = 'tender'
    AND p."name" ILIKE '%12-3 Indoor Canadian Flag%'
    AND r."createdAt" >= TIMESTAMP '2026-11-22 21:20:00' AND r."createdAt" < TIMESTAMP '2026-11-22 21:45:00'
)
SELECT e."sequence", e."createdAt", e."eventType", e."title", e."visibleToUser",
       e."payload"->>'stepKey' AS step_key, e."payload"->>'attempt' AS attempt,
       e."payload"->>'errorCode' AS error_code, LEFT(e."payload"->>'error', 500) AS error_500,
       LEFT(e."payload"->>'report', 200) AS report
FROM job j JOIN "AgentRunEvent" e ON e."runId" = j."id"
WHERE (e."payload"->>'stepKey' = 't8_synthesis'
       AND e."eventType" IN ('task.claimed','step.started','tool.started','tool.failed','tool.completed','step.completed'))
   OR (e."createdAt" >= TIMESTAMP '2026-11-22 21:41:00'
       AND e."eventType" IN ('job.claimed','job.queued','job.failed','job.waiting_human','run.needs_human','job.completed'))
ORDER BY e."sequence";
```

结果：**待跑**（第 8 步的 `errorCode` / `errorMessage`、尝试次数、第 9 步状态、分析记录状态、`job.failed` 的确切时刻）。

按 design「四种结果」，结果回来后这样定：

1. 第 8 步 `errorCode = stale_running_exhausted`（两次被 300 秒强制结束）：代码不改，降级照样发生，原因会写成「长时间没有进展」；本报告的根因描述改为「被强制结束两次」，根治归 FIX-15。
2. `errorCode = synthesis_failed`：
   - `errorMessage` 是 `SYNTHESIS_MODEL_FAILED:` 加一段含 `insufficient_quota` / `exceeded your current quota` / `no credits remaining` 的英文：代码不改，已命中；
   - 别的写法（代理商中文「余额不足」、`billing_hard_limit_reached` 之类）：只在 `constants.ts` 里补字面量；
   - 是「配额限制：月 AI 费用已达 hard limit」：代码不改，命中 `org_ai_budget_exhausted`；本报告把「AI 账户余额不足」更正为「本组织本月 AI 费用已达上限」；
   - 是 `SYNTHESIS_INVALID_OUTPUT` / `SYNTHESIS_NO_UPSTREAM`：降级与显示照做，本报告写明这次不是余额问题。
3. Job 仍是 queued / running / executing：与 16:44:29 的收尾日志矛盾，另开任务查认领；本设计不变。
4. Job 是 `needs_human` / `blocked_graph`，但分析记录仍是 `AGENT_ANALYZING`：与日志矛盾，另查「[workforce] job stopped hook failed」日志；本设计不变。

按日志推断的实际结果是：Job `needs_human` / `blocked_graph`、分析记录 `AGENT_FAILED` / `blocked_graph`——正是 §4 改动前在隔离库上复现的样子。

## 2. 做了什么

1. **写入时归类错误码**（design D5、D6）：`src/lib/workforce-runtime/constants.ts`（零依赖）里放识别字面量与归类函数——错误里含 `insufficient_quota` / `exceeded your current quota` / `no credits remaining`（不分大小写）→ `model_quota_exhausted`；含「月 AI 费用已达 hard limit」→ `org_ai_budget_exhausted`；其余综合汇总 `synthesis_failed`、工具步骤 `tool_failed`。**执行器不直接引用它**：处理器调用 `processAgentRuntimeV2Run` 时把归类函数作为可选回调传入，`process.ts` 只透传，执行器批量路径的失败分支在「还会重试」与「最终失败」两种情况都用这个回调写码、`tool.failed` 事件同码；没有回调时照旧写笼统码。重试次数不变（D7：余额不足照样试满 2 次）。
2. **中断回收留痕**（D8）：处理器回收前一个执行者遗留的「执行中」步骤（次数未尽）时，写 `stale_running_recovered`（白话「执行时间过长被中断」），并写一条不对用户显示的 `step.ready` 事件（`recoveredFrom: "stale_running"`）；次数用尽的照旧 `stale_running_exhausted`。
3. **重试那次让出保留错误码**（D8）：批量路径让出分支在认领后 `attemptCount ≥ 2` 时保留错误码，第一次执行照旧清掉。值在 `if (batchContinuation)` 之前算好，块内只写短变量名、并把这一行挪到 `completedAt: null` 之后——两者之间的字符数从 587 减到 560，`t5-p11-resumability.test.ts` 的 600 字符窗口断言不改期望。
4. **综合汇总降级在处理器一侧**（D1–D3、D6，多维审查后挪位置）：处理器每轮驱动执行器之前（总开关关闭时不做），只对招投标域 + 服务端确定性计划的 Job，用纯函数 `src/lib/workforce-runtime/synthesis-degrade.ts` 算出该降级的步骤——原生综合汇总、执行失败码、**声明上游里有 canonical V2 证据**（与第 9 步同一个 `findCanonicalV2Evidence`，由处理器注入；旧的兼容模式不降级）、执行者有效且上游交接数据收得齐——再在 Run 租约 fence 下做条件更新（仍为失败才改），产出 `{ synthesisNotGenerated: true, reasonCode, workforceHandoff }`，命中一行才写一条用户可见的 `step.completed`（标题「Workforce 执行汇总（综合汇总未生成，已跳过）」）。原错误码与错误原文保留；产出不带 `degraded`。契约类失败码（`workforce_task_invalid`、`HANDOFF_*`、`handoff_build_failed` 等）不降级。**执行器里没有降级、没有业务域判断，从 `workforce-runtime/constants` 只取 `WORKFORCE_JOB_RUN_TYPE` 一个名字（回到改动前的 1 个）**。
5. **交接数据的话**：跳过的综合汇总摘要「综合汇总未生成」、警告「综合汇总未生成：〈原因白话〉」（笼统码写「AI 没有返回可用的结果」）；别的跳过（审批被拒）保持原话。
6. **第 9 步**（D4）：先判 canonical V2，再查综合结果；canonical V2 模式下依赖里带「未生成」标记就照常终态化（只改状态，`summaryJson` / `summaryText` 逐字节不变），返回值不带 `jobSummary`、带 `synthesisNotGenerated: true`、摘要末尾加「；综合汇总未生成」。V1 兼容模式、以及依赖里两样都没有时照旧「INPUT_MISSING: 未在声明依赖中找到综合汇总结果…」。终态化之后的 Muse `analysis.ready`、外部情报照既有规则执行（G6 按推荐 A）。
7. **完成通知写明**（G7 复议为 B）：第 9 步只在综合汇总未生成时，按第 8 步的原错误码拼「本次 AI 数字员工的综合汇总未生成：〈原因〉。〈下一步〉」，经 `finalizeWorkforceTenderCanonicalV2Run` 交给 `notifyTenderRunSucceeded`，接在完成通知正文末尾；`alerts.ts` 只加这一句。
8. **停止原因规则**（D9）：失败步骤先用它自己的错误码；认不出（或没有）时退回 Job 的错误码，**但 Job 的码是 `blocked_graph` 时不用**；都不行写「执行出错」。不是失败步骤只用 Job 的码，不读该步骤上留下的码。白话表加：`synthesis_failed`「综合汇总生成失败」、`model_quota_exhausted`「AI 账户余额不足，请联系平台管理员充值」、`org_ai_budget_exhausted`「本组织本月 AI 费用已达上限，请组织管理员调高月度上限」、`stale_running_recovered`「执行时间过长被中断」、权限 / 模块类（`canInvokeTool` 的拒绝码与 `org_forbidden`）「权限或功能设置有变化，需要管理员处理」。
9. **什么时候算停止原因**（D10）：Job 失败 / 需要人工处理，或者还在进行中（含两轮之间回到排队）而有失败步骤；已完成、部分完成、已取消、等待审批照旧不算。
10. **读模型**（D8、D11）：详情查询只多取 `attemptCount`、`maxAttempts`；任务视图多 `retry: { attempt, maxRetries, reasonZh, running }`，**只对进行中（含排队）的作业**给出；作业视图多 `synthesisNotGenerated: { stepIndex, stepTitle, reasonZh, nextStepZh? }`（只对招投标服务端计划）；**作业列表**的步骤查询多取 `errorCode`，列表与详情的「需要你处理」说明同一句。读模型、停止原因模块不读 `errorMessage`（源码断言）。
11. **收尾与通知**（D9）：原因顺序 具体原因码 → 招投标已知标记（余额不足排第一，识别规则取自 `constants.ts` 同一份）→ 该步错误码的白话 → Job 错误码的白话（不是 `blocked_graph` 时）→ 「执行出错」。写进分析记录的错误码取第一个失败步骤自己的，`[tender-alert]` 的 `code=` 与失败通知元数据随之改变。
12. **界面**（D11）：
    - 作业页：进度一节写「N 项受阻 · 卡在第 N 步〈…〉：…」与重试句（重试句只在进行中写）；任务行下面写重试句（同样只在进行中）；「最终结果」写「AI 数字员工的综合汇总未生成：〈原因〉。〈下一步〉招标分析结果请到项目里审阅。」，不再只显示「尚未生成最终结果」。待开始写「等待第 N 次重试」，执行中写「正在第 N 次重试」。
    - 项目卡片接口加 `retrying`（计划顺序第一个在重试的步骤：序号、步骤名、第几次、最多几次、原因白话、是否执行中、整句）、`blockedReason`（停止原因整句，视图带停止原因就返回）、`synthesisNotGenerated`（含卡片整句）；句子在服务端拼好，卡片组件只渲染。
    - 项目卡片（FIX-18 未合并，写在 `agent-card.tsx`）：「AI 分析中 · x/y 个任务完成」那一行后面写重试句与受阻原因；待审阅时「分析结果已就绪，请在下方审阅确认」下方写「本次 AI 数字员工的综合汇总未生成：〈原因〉。〈下一步〉招标分析结果见下方。」不写「不影响」「可照常审阅」，不用「解读」二字。
    - 〈下一步〉只在余额不足（「充值后不必为此重新分析，下次分析会照常生成综合汇总。」）与本组织费用上限（「调高上限后……」）时出现。

## 3. 改了哪些文件

| 文件 | 改动 |
|---|---|
| `src/lib/workforce-runtime/constants.ts` | 错误码常量、识别字面量、归类函数（零依赖，不含业务域判断） |
| `src/lib/workforce-runtime/synthesis-degrade.ts`（新） | 降级判定与降级清单（纯函数）、执行失败码集合（供 FIX-20b 复用）、`isTenderServerAuthoredPlan` |
| `src/lib/workforce-runtime/processor.ts` | 回收段写 `stale_running_recovered` 与 `step.ready`；每轮驱动执行器之前的条件降级 `degradeFailedSynthesisSteps`；把归类规则作为回调传入 |
| `src/lib/agent-runtime-v2/executor.ts` | 批量路径失败分支用注入的归类回调写码；让出分支保留重试的码。没有降级、没有业务域判断，从 `workforce-runtime/constants` 只取 1 个名字 |
| `src/lib/agent-runtime-v2/process.ts` | 只透传归类回调（4 行） |
| `src/lib/workforce-runtime/handoff.ts` | 跳过的综合汇总的摘要与警告 |
| `src/lib/tender-workforce/tools.ts` | 第 9 步：canonical V2 模式下综合结果可选；完成通知那一句 |
| `src/lib/tender-workforce/analysis-run-service.ts` / `src/lib/tender-auto-analysis/alerts.ts` | 完成通知末尾那一句的透传与拼接（`alerts.ts` 只加这一句） |
| `src/lib/workforce-runtime/read-model/stop-reason.ts` | 新码、取码与退回规则、具体原因码集合、重试判定与重试句、「综合汇总未生成」的原因 / 下一步 / 说明句 |
| `src/lib/workforce-runtime/read-model/projection.ts` / `types.ts` / `service.ts` / `list-service.ts` | 停止原因计算时机、任务视图 `retry`（只对进行中）、作业视图 `synthesisNotGenerated`；详情查询多取两列，列表查询多取 `errorCode` |
| `src/lib/tender-workforce/job-failure-surfacing.ts` | 原因顺序、余额不足标记、分析记录错误码取失败步骤的 |
| `src/lib/tender-workforce/trigger-service.ts` | 卡片接口三项说明（`projectAgentCardNotes`） |
| `src/app/(main)/workforce/[id]/page.tsx` | 进度一节、任务行、最终结果 |
| `src/components/tender-analysis/agent-card.tsx` | 「AI 分析中」那一行与待审阅那一行 |
| `scripts/test-all.sh` / `scripts/test-ci-unit.sh` | 注册两个新测试（加在 FIX-13 的注册行之后） |
| 测试 | 新增 `step-failure-visibility.test.ts`、`synthesis-degrade-db.isolated.test.ts`；扩 `stop-reason.test.ts`、`job-failure-surfacing.test.ts`、`job-failure-surfacing-db.isolated.test.ts`、`operator-ux.test.ts`、`list-service.test.ts`；`obs-p2p3-single-pipeline.test.ts` 的 P2-01 接线断言允许第二个参数 |
| `openspec/changes/tender-job-synthesis-degrade/` | tasks 打勾；规格、design、proposal 按实施与多维审查同步（§7） |
| `docs/acceptance/fix-20/` | 四张本地截图（§6，拍于修订之前） |

## 4. 测试：改动前 / 改动后

改动前（main `13c7ed33` 的代码 + 先写好的两个新测试，初版）：

- `npx tsx src/lib/workforce-runtime/__tests__/step-failure-visibility.test.ts`：**18 通过，29 失败**（缺归类 / 降级 / 重试 / 说明句函数；第 8 步余额不足时视图原因是「前置步骤没有完成」；进行中有失败步骤不带停止原因；源码断言全不成立）。摘录：
  ```
  ✗ 第 8 步余额不足 → 不写「前置步骤没有完成」 {"stepIndex":8,"stepTitle":"Workforce 执行汇总","reasonZh":"前置步骤没有完成",…}
  ✗ 进行中有失败步骤 → 带停止原因
  ✗ 处理器回收：写 stale_running_recovered，尝试次数不动
  结果: 18 通过, 29 失败
  ```
- `NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/synthesis-degrade-db.isolated.test.ts`（隔离库）：**12 通过，27 失败**，复现生产现象。摘录：
  ```
  ✗ 第一次失败、还剩一次：回到待开始，尝试 1 次，错误码 model_quota_exhausted {"status":"ready","attemptCount":1,"errorCode":null}
  [tender-alert] run=… notified=2 code=blocked_graph
  ✗ 第 8 步改为已跳过，原错误码与错误原文保留 {"status":"failed","errorCode":"synthesis_failed"}
  ✗ 分析记录为待审阅 {"status":"AGENT_FAILED","errorCode":"blocked_graph","reason":"卡在第 8 步〈Workforce 执行汇总〉：前置步骤没有完成"}
  ✗ Job 已完成 {"status":"needs_human","errorCode":"blocked_graph","t9":"pending"}
  FIX-20 synthesis degrade DB: 12 passed, 27 failed
  ```
  通过的 12 条是「不该变」的部分：第 3 步失败照旧停下、契约损坏照旧停下、第 9 步输入缺失照旧报错等。

多维审查修订这一轮，每组先改测试、在修订前的代码上跑（新断言失败），再改代码：第二组（规则与说法）修订前 纯函数 111/132、stop-reason 34/37、job-failure-surfacing 51/55、operator-ux 98/105、list-service 37/38；第三组（完成通知）修订前 job-failure-surfacing 55/57、隔离库 47/49；第一组（挪位置）修订前纯函数测试因缺 `synthesis-degrade.ts` 直接报错。

触碰模块的已注册测试（开工前 / 结束）：

| 测试 | 开工前 | 结束 |
|---|---|---|
| `step-failure-visibility.test.ts`（新，纯函数，进 CI 子集） | — | 132 |
| `synthesis-degrade-db.isolated.test.ts`（新，隔离库） | — | 55（交叉验证后补「综合汇总正常完成时完成通知不含那一句」「第 5 步失败不降级」两组） |
| `read-model/__tests__/stop-reason.test.ts` | 22 | 37（既有四条 `stopReasonFromCodes` 用例补了 `stepFailed` 参数；「失败步骤没有码」那条按退回规则改为期望 Job 的码，见 §7 第 2 条） |
| `tender-workforce/__tests__/job-failure-surfacing.test.ts` | 27 | 57 |
| `job-failure-surfacing-db.isolated.test.ts` | 15 | 21 |
| `workforce/__tests__/operator-ux.test.ts` | 95 | 105 |
| `read-model/__tests__/list-service.test.ts` | 36 | 38 |
| `tender-auto-analysis/__tests__/obs-p2p3-single-pipeline.test.ts` / `alerts.test.ts` | 10 / 30 | 不变（前者改了一条断言的写法，见 §3） |
| `t5-p11-resumability` / `t5-seg3-v2-convergence` / `t5-seg2-v2-spine` / `t1b-pure` / `phase2b1-contracts` / `p0-alignment-pure` / `t5-plan-seam` / `obs-p1-latency-self-trigger` | 44 / 40 / 44 / 36 / 60 / 28 / 37 / 27 | 不变 |
| `projection-golden` / `service-read-only` | 74 / 40 | 不变 |
| 隔离库：`phase2b2-final-gate` / `phase2a-stale-worker` / `p0-execution-alignment` / `phase2b1-task-handoff` / `phase2b1-approval-handoff` / `phase2b2-parallel-claims` / `phase2b2-parallel-execution` / `phase2a-normal-slices` / `phase2a-lease` / `phase2a-timeout` / `phase2c1-pause-resume` / `t1b-integration` | 32 / 31 / 58 / 42 / 19 / 24 / 36 / 10 / 16 / 7 / 26 / 40 | 不变 |

（结束一列是多维审查修订之后、在隔离库 `qy_iso_d` 上的数字；开工前一列在 `qy_iso_f` 上跑。）

## 5. 门禁

| 项 | 结果 |
|---|---|
| `npm test`（全量，合入 main `6caa3a99` 之后；`qy_full_fix20` 删掉重建、`prisma migrate deploy` 后跑，`< /dev/null`） | **合入 main `6caa3a99` 之后（代码为合并提交 `909e9e55`）：`764/774 通过, 10 失败`**，10 项与下面的既有失败清单逐条相同；偶发的 Supplier Intel S1 T20、网站询盘并发认领、CAL-1、FLOW-H1、sanitize-html 这次都通过；本 change 的新测试与扩展测试都通过（`step-failure-visibility` 132、`synthesis-degrade-db` 55、`job-failure-surfacing-db` 21）。总数比上一次多 50 条，是 main 期间新注册的测试。上一次（合入 main `595fb896` 之后）：`714/724 通过, 10 失败`；10 项与既有失败清单（`docs/QINGYAN_FIX-13_REPORT.md` §4 第三轮）**逐条相同**：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB；本 change 的新测试与扩展测试都通过（`step-failure-visibility` 132、`synthesis-degrade-db` 55、`job-failure-surfacing-db` 21）。代码为 `8713ef76`（合入 main `595fb896` 之后）。上一次全量（合 main 之前，`3809c7ad`）为 709/719，同样 10 项 |
| CI 环境变量下 `npm run test:ci`（`DATABASE_URL` 指向不存在的 CI 库、`NODE_ENV=test`、不设 `DATABASE_ENVIRONMENT`，与 `.github/workflows/ci.yml` 一致） | 末行 `CI unit subset PASS`，退出码 0（合入 main `6caa3a99` 之后重跑；含 `step-failure-visibility.test.ts` 132 项与扩展后的 `job-failure-surfacing.test.ts` 57 项） |
| `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | 通过（退出码 0；合入 main `6caa3a99` 之后） |
| `npm run lint:baseline` | PASS（无新增 error 指纹；相对基线少 15 处 error；合入 main `6caa3a99` 之后。本地是浅克隆，「PR 改动文件」附加检查列不出相对 `sourceCommit` 的变更而跳过；它只给新指纹加标注，没有新指纹时不影响结论） |
| `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS`（合入 main `6caa3a99` 之后；基线未改；执行器 → `workforce-runtime/constants` 只取 `WORKFORCE_JOB_RUN_TYPE`，源码断言守住） |
| `bash scripts/check-test-registry.sh` | OK（合入 main `6caa3a99` 后已注册 735 个；历史欠账 66 条） |
| `openspec validate tender-job-synthesis-degrade --strict` | valid（另 `openspec validate tender-job-continue-from-failed --strict` 也 valid） |
| `openspec validate --specs --strict`（CHAIN-4d 起 CI 必过） | 合入 main `6caa3a99` 后 167 / 167 通过 |
| 归档演练（把合并后的 `openspec/` 复制到临时目录 → `openspec archive tender-job-synthesis-degrade --yes` → `openspec validate --specs --strict`） | 合入 main `6caa3a99` 后：归档前 167 / 167；归档后 169 / 169（多两条新能力：新建 8 + 7 条要求，`tender/analysis-failure-surfacing` 加 2 改 4），没有新增失败；`tender/analysis-failure-surfacing` 归档后最长一条要求 407 字。上一次（main `595fb896`）149 → 151 |
| `git diff origin/main...HEAD -- prisma/ vercel.json src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/workforce-runtime/synthesis.ts src/components/tender-analysis/analysis-panel.tsx` | 空（合入 main `6caa3a99` 之后） |
| `git diff origin/main...HEAD --stat -- src/lib/agent-runtime-v2/` | `executor.ts` 与 `process.ts`（后者只透传回调） |
| 本 change 的测试与被合并影响的相邻测试（合入 main `6caa3a99` 之后，隔离库 `qy_iso_fix20` 新建、`prisma migrate deploy`） | 40 个全过，通过数：`step-failure-visibility` 132、`synthesis-degrade-db` 55、`job-failure-surfacing` 57、`job-failure-surfacing-db` 21、`stop-reason` 37、`operator-ux` 105、`list-service` 38、`projection-golden` 74、`service-read-only` 40、`obs-p2p3-single-pipeline` 10、`alerts` 30、`t5-p11-resumability` 44、`t5-seg3-v2-convergence` 40、`t5-seg2-v2-spine` 45（main 的 TREE-2 加了 V2-SPINE-14d）、`t1b-pure` 36、`t1b-integration` 40、`phase2b1-contracts` 60、`p0-alignment-pure` 28、`t5-plan-seam` 37、`obs-p1-latency-self-trigger` 27、`t5-execution-policy` 41、`phase2b2-final-gate` 32、`phase2a-stale-worker` 31、`p0-execution-alignment` 58、`phase2b1-task-handoff` 42、`phase2b1-approval-handoff` 19、`phase2b2-parallel-claims` 24、`phase2b2-parallel-execution` 36、`phase2a-normal-slices` 10、`phase2a-lease` 16、`phase2a-timeout` 7、`phase2c1-pause-resume` 26；TREE-2 / TREE-3 的调研树测试：`research-tree-pure` 160、`research-branches-pure` 220、`research-tree-start-db` 25、`research-branches-db` 15、`tree2-research-branch` 85、`tree2-research-tree-job-db` 36、`tree3-research-branches` 62、`research-clauses-card` 25 |

## 6. 截图（本机隔离库的演示数据，生产构建 `next build --webpack` + `next start`）

`docs/acceptance/fix-20/`：

| 文件 | 内容 |
|---|---|
| `01-job-retrying.png` | 作业页：进度一节「第 8 步〈Workforce 执行汇总〉正在第 1 次重试（最多重试 1 次）。上一次没成功：AI 账户余额不足，请联系平台管理员充值」，第 8 步那一行下面同一句 |
| `02-job-final-result.png` | 作业页：9 / 9 完成，第 8 步「已跳过」，时间线「Workforce 执行汇总（综合汇总未生成，已跳过）」，最终结果「AI 数字员工的综合汇总未生成：AI 账户余额不足，请联系平台管理员充值。招标分析结果请到项目里审阅。」 |
| `03-project-card-review.png` | 项目「招标要求」页签的卡片：「分析结果已就绪，请在下方审阅确认」下方「本次 AI 数字员工的综合汇总未生成：AI 账户余额不足，请联系平台管理员充值。招标分析结果见下方。」 |
| `04-project-card-retrying.png` | 项目卡片「AI 分析中 · 7/9 个任务完成」那一行后面的重试句 |

**注意：截图拍于多维审查修订之前**，两处文字现在已改：01 / 04 的「正在第 1 次重试」现在写「等待第 1 次重试」（那一步是待开始）；02 / 03 的说明句现在在原因后面多一句「充值后不必为此重新分析，下次分析会照常生成综合汇总。」，02 的进度一节受阻原因写成「N 项受阻 · 卡在第 N 步…」。现在的文字以 §2 与规格为准。

拍摄说明：演示用户临时设为本组织 `org_owner`、项目成员，组织开了 `bids` 等模块（作业页对招投标作业的可读判定要这些）；演示数据拍完已从隔离库清掉。开发模式（`next dev`）在本机拍不出来：Turbopack 不接受指向工作树外的 `node_modules` 软链，webpack 开发模式的页面不水合，所以改用生产构建。拍完删掉了构建产物 `.next`：tsconfig 把 `.next/types` 算进类型检查，留着它 `npm run typecheck` 会报既有路由 `api/projects/[id]/tender-rfq/attachment/route.ts` 多导出一个常量的类型错误（与本次改动无关；删掉后 typecheck 退出码 0）。

## 7. 与四件套的出入

初版实施时：

1. **余额不足字面量补了「no credits remaining」**（协调方转 Lucas 的生产日志）：`constants.ts` 加一条（注释写出处）；规格增量 `agents/workforce-step-retry-visibility` 判定第 1 条与 design D5 同步。
2. **`stopReasonFromCodes` 加了必填参数 `stepFailed`**：D9 改了取码规则，函数必须知道所取的是不是失败步骤。`stop-reason.test.ts` 既有四条用例补上这个参数；多维审查后「失败步骤没有码」那条按退回规则改为期望 Job 的码（「重试次数用尽」），同时加了「Job 的码是 `blocked_graph` 时不退回、不写『前置步骤没有完成』」的保护。
3. **「具体原因码」集合**按规格的四种原因取码：`model_quota_exhausted`、`org_ai_budget_exhausted`、`step_attempts_exhausted` / `model_failed`、`stale_running_exhausted` / `external_timeout`。
4. **卡片接口各项多一个 `sentenceZh`**（服务端拼好的整句），卡片组件不自己拼原因文字；规格已写进。
5. **重试判定的「待开始」包括 `ready` 与 `pending` 两种内部状态**（界面上两者都显示「待开始」）。
6. 隔离库测试「依赖里什么都没有」一组直接调用第 9 步工具（给定声明依赖的产出），不经处理器。

多维审查修订（2026-11-23，按协调会话的修订清单；四件套已逐条同步，`openspec validate --strict` 通过）：

7. **降级挪出冻结区执行器**（清单 1）：降级改在处理器每轮驱动执行器之前做，判定与清单在新文件 `workforce-runtime/synthesis-degrade.ts`；错误码归类改为处理器经 `process.ts` 注入执行器的回调。执行器从 `workforce-runtime/constants` 取的名字回到改动前的 1 个（`WORKFORCE_JOB_RUN_TYPE`），执行器里不再有业务域判断。代价：`agent-runtime-v2/` 的 diff 从只有 `executor.ts` 变成 `executor.ts` + `process.ts`（后者只透传，4 行）；tasks 3.1 的口径与 design 非目标已改。
8. **V1 兼容模式不降级**（清单 4）：多一个条件——第 8 步的声明上游里有 canonical V2 证据（与第 9 步同一个判定）。
9. **停止原因的退回规则**（清单 3）：失败步骤的码认不出时退回 Job 的码（`blocked_graph` 除外）；白话表加权限 / 模块类。清单列了 `module_disabled`、`org_role_denied`、`permission_denied`、`org_forbidden` 四个，我按代码里 `canInvokeTool` 的拒绝码（`tool-auth.ts:21-31`）把同类的 `permission_required`、`tool_disabled`、`workspace_denied`、`workspace_role_denied`、`viewer_write_denied`、`no_membership` 一并加了（同一个调用点会写出这些码，只认四个会让其余几个写成「执行出错」）；`risk_too_high` 不算权限类，没加。规格「原因的写法」拆成两条（清单 11）。
10. **重试显示**（清单 2、8、9）：只对进行中的作业；「等待 / 正在」；「执行时间过长被中断」。
11. **说明句**（清单 6、7）：笼统码写「AI 没有返回可用的结果」；余额不足 / 费用上限带下一步。
12. **完成通知**（清单 10，G7 复议为 B）：清单原文是「本次综合汇总未生成：<原因>。」，我写成「本次 AI 数字员工的综合汇总未生成：〈原因〉。〈下一步〉」——与卡片同一句（G4 已定的叫法「AI 数字员工的综合汇总」），清单也说「原因同卡片那句」。如要一字照清单，只改 `tools.ts` 的 `synthesisNotGeneratedNoteZh` 一处与两条测试。
13. **作业列表查询多取 `errorCode`**（清单 5）：design 非目标里「`list-service.ts` 不改」改为「只多取 `errorCode`」。
14. **作业页「N 项受阻 · 卡在…」**（清单 C 文案 8 的可选项，做了）。
15. 规格标注改正、补句子（清单 13、14、15）：四个场景的测试标注改指 `operator-ux.test.ts`，`tool.failed` 事件码改指隔离库测试；补「执行时间过长被中断」、费用上限整句、作业页「招标分析结果请到项目里审阅。」、卡片 `sentenceZh` / `blockedReason` 非进行中也返回、`INPUT_MISSING:` 报错原话。
16. tasks.md 的「前置」改成事实（G1 未跑，按 GATE 结论先实施）；design「GATE 结论」字面量补「no credits remaining」（清单 12）。

交叉验证后（2026-11-23，协调会话转来）：

17. 补断言与规格场景「综合汇总正常完成时完成通知不含『综合汇总未生成』」——审查员的变异 M7（第 9 步每次都把那一句交给完成通知）原先没有测试抓住；现在隔离库「4d」组抓住（本地做过该变异，4 条断言里 1 条失败）。
18. 补端到端用例「第 5 步余额不足失败、上游有 canonical V2」：第 3 组被 V1 条件先挡住，抓不住「把任何失败步骤都当综合汇总降级」的变异；新加的「3c」组抓住（本地做过该变异，3 条断言失败）。规格补对应场景。
19. tasks.md 2.1 / 2.2 与 `tools.ts` 的注释改成挪位置之后的事实（降级在 `processor.ts`、判定在 `synthesis-degrade.ts`）。

## 8. 合并顺序与协调

- **FIX-15** `workforce-invocation-deadline`：
  - 两边都改批量路径的让出分支。本 change 只改块内 `errorCode` 那一个值（挪到 `completedAt: null` 之后、值在块外算好），不碰 `evidenceJson`；`if (batchContinuation)` 与 `completedAt: null` 之间的字符数从 587 减到 560，没有加。后合并的一方变基后重跑 `t5-p11-resumability.test.ts` 与 `step-failure-visibility.test.ts` 的源码断言（后者有 3 条断言看让出分支：块外 `row.attemptCount >= 2 ? row.errorCode : null`、块内 `errorCode: yieldErrorCode` 且不再有 `errorCode: null`、600 字符窗口）。
  - 多维审查后两边还都改 `processor.ts` 的轮次循环：本 change 在续租事件之后、调用执行器之前加了降级调用，并给 `processAgentRuntimeV2Run` 加了 `classifyStepFailure` 参数；FIX-15 改同一循环的预算透传。后合并的一方注意这两处。
  - FIX-15 先合并时，被截止时间截断满 3 次的第 8 步以 `INVOCATION_DEADLINE_REPEATED` 失败，本 change 归为 `synthesis_failed`，照样降级（说明写「AI 没有返回可用的结果」）。
- **FIX-18**（招标分析只留一个入口）：还没合并，所以卡片的两句写在 `agent-card.tsx`。FIX-18 后合并时，它抽 `agent-card-view.ts` 要把这两句（WORKING 时的 `retrying.sentenceZh` / `blockedReason`，待审阅时的 `synthesisNotGenerated.sentenceZh`）一并搬过去，`job-failure-surfacing.test.ts` 里本次加的 4 条卡片源码断言（WORKING 重试句、WORKING 受阻句、待审阅说明、不写「可照常审阅」也不拼原因文字）改为对纯函数做用例；接口那条（`...projectAgentCardNotes(v)`）与 `projectAgentCardNotes` 的 7 个纯函数用例不受影响。这是语义迁移，不只是文本冲突。
- **FIX-16**：本 change 在 `alerts.ts` 的完成通知只加了末尾一句（`notifyTenderRunSucceeded` 多一个可选参数 `synthesisNoteZh`）；FIX-16 改同一文件的完成通知文案，它排在最后，手工合并时保住这一句与参数。卡片那句只说「招标分析结果见下方」，与 FIX-16 的「项目解读」未完成说明不冲突。
- **FIX-20b** `tender-job-continue-from-failed`：依赖本 change；执行失败码集合现在从 `workforce-runtime/synthesis-degrade.ts` 取（`SYNTHESIS_EXECUTION_FAILURE_CODES`），FIX-20b 的四件套若写的是「从 `constants.ts` 取」要改。排在 FIX-18 之后。
- **FIX-13 / FIX-17**（已合并）：注册行加在 FIX-13 之后；TASKFLOW 的 FIX-20 行在 FIX-17 行之后。

## 9. 行为变化（评审要知道的）

- **第 8 步执行失败不再扣住结果**：招投标确定性计划里第 8 步执行失败（余额不足、费用上限、输出不合格、次数用尽、被强制结束且次数用尽），下一轮就改为「已跳过」，第 9 步照常终态化、Job 完成、发完成通知（多一句说明）、不发失败通知。旧的兼容模式（上游没有 canonical V2 证据）与契约损坏照旧停下。
- **降级的位置**：在处理器每轮驱动执行器之前，不在执行器里。只走执行器、不经 workforce 处理器的旧 `runtime_v2` 路径不受影响：不降级，步骤失败照旧写笼统码（没有注入归类回调）。
- **契约损坏时原因从「需要人工处理」变成「执行出错」**（两边的码都认不出时）。隔离库测试「契约损坏」一组断言了这一点。
- **失败步骤的码认不出时退回 Job 的码**：例如审批 reconcile（`approval_reconcile`）、空码的失败步骤，现在写 Job 上的原因（如「重试次数用尽」「长时间没有进展」）；Job 的码是 `blocked_graph` 时不退回，写「执行出错」——失败的那一步永远不写「前置步骤没有完成」。权限 / 模块类的码写「权限或功能设置有变化，需要管理员处理」（以前是「执行出错」或回落）。
- **分析记录的 `errorCode` 现在是失败步骤自己的码**（如 `model_quota_exhausted`、`tool_failed`、`HANDOFF_VERSION_UNSUPPORTED`），不再多是 `blocked_graph`；`[tender-alert]` 日志与失败通知元数据随之改变。失败通知摘要用的是那句「卡在第 N 步…」。
- **进行中而有失败步骤的作业（任何业务域）**作业页现在也写停止原因（D10），项目卡片「AI 分析中」那一行也写；第 8 步最终失败到下一轮降级之间（通常同一次定时任务内）会短暂写「卡在第 8 步〈Workforce 执行汇总〉：AI 账户余额不足…」。
- **作业列表的「需要你处理」说明**可能变：以前列表不取步骤错误码，兜底说明常是「需要人工处理」或「执行出错」；现在与详情页同一句（如余额不足）。
- **重试句只在进行中的作业上显示**；已取消、失败、需要人工处理、等待审批的作业上，留着错误码的待开始步骤不再显示「重试」。
- **完成通知**：降级完成时正文末尾多一句「本次 AI 数字员工的综合汇总未生成：〈原因〉。〈下一步〉」；正常完成的通知不变。
- 进度仍显示「9 / 9 项任务完成」（跳过计入完成，G5 按推荐 A），靠「最终结果」、卡片与通知那句补上。

## 10. 留给 GATE / 待生产核对

1. **G1 生产 SQL 待跑**（§1），结果按「四种结果」定根因描述与是否补字面量。
2. **「no credits remaining」的确切原文**以 FIX-15 分支 `docs/acceptance/fix-15/prod-check.sql` A 段结果为准；不同就在 `constants.ts` 补一条。
3. 生产的 `OPENAI_BASE_URL` 是否是 OpenAI 直连（代理商的余额不足原话可能不同），待核对。
4. 生产的 `AGENT_RUNTIME_V2_MAX_TOOL_CALLS` 配置值待核对（见 §12）。

## 11. 合并后要人做的事

- 跑 design 附录的两条只读 SQL、FIX-15 分支 `prod-check.sql` 的 A 段，确认生产上第 8 步的原文含三个字面量之一（`insufficient_quota` / `exceeded your current quota` / `no credits remaining`）；不含就补一条字面量（只改 `constants.ts` 与一条测试），结果补进 §1。
- 不需要为本次修复重新分析任何项目。（11-22「12-3」那个已停在「需要人工处理」的 Job 不会被自动救回；要不要重跑由业务决定，或等 FIX-20b「从失败的这一步继续」。）

## 12. 已知限制 / 后续

- **步骤标题与叫法**（多维审查·文案 6）：第 8 步标题「Workforce 执行汇总」里的英文、同一步「执行汇总」「综合汇总」两种叫法，本 PR 不改（G4 已定），TASKFLOW 登记为「编号待定」后续任务。
- **作业页与卡片的提示样式与链接**（文案 7、9、11、12、13：重复显示、颜色、链接位置、卡片上「下方」出现两次、配额提示位置）：TASKFLOW 登记为一条「编号待定」后续任务「作业页与卡片的提示样式与链接整理」。
- **失败通知「一行两个冒号」**（文案 8）：`alerts.ts` 失败通知的结尾建议归 FIX-16；作业页那一处已改成「N 项受阻 · 卡在…」。
- **交接数据里的中文白话**（安全 2）：跳过的综合汇总交接数据里写的是读模型白话表的中文，已写进库的旧记录保留当时的说法（例如「上一次执行时间过长被中断」）；交接数据只给下游任务看、不进界面。写进 design Risks，不改。
- **工具调用预算**（正确性 6）：`AGENT_RUNTIME_V2_MAX_TOOL_CALLS` 默认 12，九步计划加上重试次数之和接近上限时 Job 会以「超过最大工具调用次数」停下；不是本 change 引入的回归，生产配置值待核对。
- 截图拍于多维审查修订之前（§6），现在的文字以 §2 与规格为准。
- 测试缺口（多维审查·测试质量，清单 21 可选）：降级的条件更新与「命中一行才写事件」有行为测试（隔离库「降级只做一次」）；「重试那次中途让出保留错误码」只有源码断言与投影用例，没有行为测试——要构造一次真实的让出得真跑可续跑的第 3 步，本轮没做。
- 其余没做的：FIX-20b「从失败的这一步继续」（另一个 change）；识别到余额不足时跳过重试（G2 按推荐 A：不跳过）；作业列表卡片的「N 项受阻」不加原因（G7 的 C）；Muse `analysis.ready` 文案不改；作业页对「模型调用被限流 / 单次调用超时 / 模型调用全部失败」三种已知标记仍按笼统码显示「工具执行失败」（CHAIN-0c 既有取舍）；`handoff_build_failed` 不降级（D3）；用户时间线的重试条目不新增；不补救 11-22「12-3」那个 Job。

## 13. 多维审查

（协调会话 2026-11-30 写；修订清单与逐条处理见 §7「多维审查后」第 1–16 条与「交叉验证后」第 17–19 条。）

**六路审查**（2026-11-23，在 `ec625198` 的干净快照上，每路一个子 agent，互相不看结论）：正确性、安全与硬纪律、规格—代码—测试一致性、使用流畅与文案、测试质量（48 个变异），另附权限 / 冻结区核对。

| 维度 | 主要发现 | 处理 |
|---|---|---|
| 安全与硬纪律 | **应修**：冻结区执行器 `agent-runtime-v2/executor.ts` 新从 `workforce-runtime` 多取了 3 个名字、写死 `workDomain === "tender"` | 已修：招投标判断挪出执行器，降级在 `processor.ts`、判定在 `workforce-runtime/synthesis-degrade.ts`；运行时架构基线一行不改 |
| 规格一致性 | **阻断**：归档后 `tender/analysis-failure-surfacing`「原因的写法」超过 500 字；四个场景标错测试文件 | 已修：拆成 MODIFIED + ADDED 两条，标注改正，补句子 |
| 正确性 | 已停下的作业仍显示「正在第 N 次重试」；不认识的码一律写「执行出错」；V1 兼容模式也被降级；作业列表少取 `errorCode` | 已修（清单 2–5） |
| 使用流畅与文案 | 「综合汇总未生成：综合汇总生成失败」同义反复；缺「充值后不必重新分析」的下一步；等待 / 正在重试不分；完成通知没提综合汇总未生成 | 已修；G7 复议为 B（完成通知写明） |
| 测试质量（48 个变异） | 「降级只对 t8」、重试判定空码、两个步骤同时重试、生产原话等缺口 | 已补测试（清单 17–21） |

不改、登记后续的：步骤标题英文与两种叫法、作业页提示样式与链接整理、`handoff.ts` 旧记录保留旧话、工具调用预算可能耗尽（见 §12）。

**交叉验证**（2026-11-23，另起一个没参与过的子 agent）：可以合并；两个存活变异（M7「第 9 步每次都把那一句交给完成通知」、「把任何失败步骤都当综合汇总降级」）没有测试抓住 → 补「4d」「3c」两组隔离库用例后都被抓住（§7 第 17–18 条）。

**合入 main 后的核对**（2026-11-29 / 30）：见 §14——没有代码冲突，与 TREE-2 调研 Job、CHAIN-3d、FIX-14、BIDPAGE-1/3–6、FIX-21/23 没有行为冲突，全量 764/774 与基线相同。

## 14. 合入 main（2026-11-29）后的核对

Lucas 2026-11-29 同意推送后，分支已推到远端（头 `ab7ac48b`）。之后把最新 main `6caa3a99` 合进来（合并提交 `909e9e55`），重新核对行号、与 main 新改动的交互，并重跑门禁（数字见 §5）。

**合并**：上一次合并基 `595fb896` 到 `6caa3a99` 之间 main 有 52 个合并：FIX-14 / FIX-21 / FIX-23 / FIX-24 / FIX-25 / FIX-26a、CHAIN-1b / 2c / 2d / 3c / 3d / 3e / 4d、BIDPAGE-1 / 3 / 4 / 5 / 6、TREE-1 / 2 / 3，以及它们的归档与交接文档。

- 冲突有两处，都是两边的行都保留：
  - `scripts/test-all.sh`：在 FIX-13 注册行之后，main 加了 FIX-14 两行，本分支加了 FIX-20 两行。先接 main 的，再接本分支的。
  - TASKFLOW：在 FIX-17 行之后，先接本分支的 FIX-20 行与两条「编号待定」行，再接 main 的 FIX-21 起各行。main 上没有 FIX-20 行，所以不存在同一个 ID 的两个版本。
- 自动合并的有两个文件：
  - `src/lib/tender-workforce/tools.ts`：main 的 TREE-2 加了两个调研工具，改动是导入 6 行、工具名 3 行、描述 3 行、处理函数 2 行，都不在第 9 步里。
  - `scripts/test-ci-unit.sh`。
- 范围核对：合并后的 `git diff origin/main...HEAD --stat` 与合并前的 `git diff 595fb896 ab7ac48b --stat` 逐行相同，都是 47 个文件，+3774 / −67。两边的增删行也逐行相同。
- main 新改动与本分支改过的文件，交集只有上面四个。下面这些 main 都没改：
  - `src/lib/workforce-runtime/**`（只改了测试 `t5-execution-policy.test.ts`）、`src/lib/agent-runtime-v2/**`、`src/lib/ai/**`；
  - 收尾与通知：`alerts.ts`、`analysis-run-service.ts`、`job-failure-surfacing.ts`；
  - 界面与接口：`trigger-service.ts`、`agent-card.tsx`、作业页、卡片接口与作业中心接口；
  - `prisma/` 与运行时架构基线；
  - 主规格 `tender/analysis-failure-surfacing`。它没变，所以本 change 的 MODIFIED 归档时不会盖掉 main 的新内容。

**与 main 新改动的交互（没有行为冲突）**

1. **TREE-2 调研 Job**（`src/lib/tender-research-tree/`）。它的业务域是 tender，计划由服务端写死（`createWorkforceJob` 带编好的计划，就写 `planSource = SERVER_AUTHORED`，`job.ts:247`），所以 `isTenderServerAuthoredPlan` 对它成立。逐项看：
   - **降级**：六步都是 `taskKind = work`，并且带 `preferredTool`（`graph.ts:29-45`），没有原生综合汇总。所以 `planSynthesisDegrade` 永远不会把它的步骤放进降级清单，`projectSynthesisNotGenerated` 也永远不出。处理器每轮会多一次只读的步骤查询，与一键分析 Job 一样。
   - **收尾**：调研 Job 没有分析记录，`failWorkforceTenderAnalysisRun` 改不到行，返回 `already_terminal`，不发失败通知。main 的 `tree2-research-tree-job-db.isolated.test.ts` 正好断言这一点，合并后 36 / 36 通过。
   - **写入时归类**（D5）：调研工具失败时返回的是固定内部码（`RESEARCH_*`），模型失败只记进决策、不让步骤失败。所以调研步骤失败照旧记 `tool_failed`，不会被误归为余额不足。
   - **重试与停止原因的显示**（D8 / D10）：调研 Job 的步骤重试、中断回收，以及进行中有失败步骤时，作业页同样写重试句和「卡在第 N 步…」。本 change 的规格本来就不分业务域。调研分支可续跑，重试那次让出后错误码保留，与第 3 步同一条规则。调研页签的视图（`view.ts:47-58`）只看步骤状态、不看错误码，不受影响。
2. **TREE-2 改的测试断言**：工具数从 9 改为 9 + 2，另加了 V2-SPINE-14d（多 1 项）。合并后的通过数：`t5-p11-resumability` 44、`t5-seg3-v2-convergence` 40、`t5-seg2-v2-spine` 45（合并前 44）、`t5-execution-policy` 41、`t1b-pure` 36。`t5-p11` 的 600 字符窗口断言没变，让出分支的距离仍是 560。
3. **CHAIN-3d**：它给 `loadWorkspaceContext` 加了必填参数 `historySources`。本分支改过的文件都不调用这个函数，typecheck 退出码 0。
4. **FIX-14**（写库前清理 U+0000）：改的是询价回信、采购附件、AI 对话、产品资料、成本表导入这几个文字抽取入口，不经过步骤错误原文的写入。本 change 的归类只是对错误文本做字面量匹配，不受影响。
5. **BIDPAGE-1 / 3 / 4 / 5 / 6**：新的「标书与报价」页不挂项目卡片，`TenderAnalysisAgentCard` 仍只在 `analysis-panel.tsx:424`、`:475`。`notifications/href.ts` 新增的 `bid_quote` 与完成通知无关。
6. **FIX-21 / FIX-23**（访问控制）：没有改卡片接口 `…/tender-analysis/agent`，也没有改作业中心接口。
7. **还没合并的相邻 change**：FIX-15、FIX-16、FIX-18、FIX-19、FIX-20b（main 的 TASKFLOW 里没有它们的行），§8 的协调不变。
   - FIX-15、FIX-18 的分支只有四件套，合并基都是 `2ef4f9c8`。
   - 它们写到的相邻改动指向的文件，main 都没动：FIX-15 是执行器让出分支（`executor.ts:1639-1683`）与处理器轮次循环（降级调用在 `processor.ts:576-581`、`classifyStepFailure` 在 `:595`）；FIX-18 是抽出 `agent-card-view.ts`、把卡片的三句（`agent-card.tsx:210-220`、`:272-277`）搬过去。
   - FIX-18 design 写的合并顺序是「… FIX-19 → FIX-14 → FIX-20 → FIX-15 → FIX-18 …」，其中 FIX-19 还没合并。

**行号核对**：四件套与本报告里的 `文件:行号`，逐条按合并后的代码（`909e9e55`）核对过。

- 初稿的行号是 main `2ef4f9c8` 上的。到合并后，凡是落在本 change 自己改过的文件里、或落在 main 改过的 `tools.ts` / `t5-seg3` 里的行号，大多数都移了位置。
- 改动如下：
  - design：标题写明了基准，改了 80 处括注。只是位置移动的，换成新行号；本 change 自己改写过的段落（「现状」里描述改动前写法的那些），写成「改动前 `:旧`，现 `:新`」。
  - proposal 改了 6 处，tasks 改了 5 处，本报告 §1 改了 2 处。
- 初稿就有一处错：proposal 写的 `projection.ts:441`，在 `2ef4f9c8` 上其实是 440（`"job.retrying"`），现在是 459。
- 规格增量里没有行号。
- 没动的行号：`deterministic-plan.ts`、`verifier.ts`、`persist.ts`、`synthesis.ts`、`ai/client.ts`、`runtime-architecture/**`、`tool-auth.ts`、迁移文件，以及 `t5-p11` 的 86-113。这些文件两边都没改，原行号仍然对。
- FIX-20b `tender-job-continue-from-failed` 的四件套这次没改。它是另一个 change，排在 FIX-18 之后实施，开工前要按那时的 main 再核一遍（按同样的方法统计，约 41 处行号移了位置）。其中「执行失败码集合取自 `constants.ts`」要改为 `synthesis-degrade.ts`，§8 已写明。
