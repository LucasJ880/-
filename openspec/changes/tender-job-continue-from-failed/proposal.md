# Proposal：招标一键分析失败后，从失败的这一步继续（FIX-20b）

TASKFLOW：FIX-20b（FIX-20 拆出的后半，2026-11-22）。依赖 FIX-20 `tender-job-synthesis-degrade`（#607 已合并）：「关键步骤」的定义要排除已经会降级的综合汇总，执行失败码集合与失败原因也取自 FIX-20。依赖 FIX-18 `tender-analysis-single-entry`（#629 已合并，主规格 `tender/analysis-single-entry`）：发起权限判定（`canStart`）、项目级互斥锁、停掉旧管线失败待重试、卡片显示纯函数都沿用它的。本 change 排在 FIX-20、FIX-18 之后合并；2026-11-30 开工复核时按 main `6696e21b` 改过写法，见 design「开工复核」。

受影响的 Muse 意图：无。不改 `src/lib/muse-bridge/**`；继续后第 9 步终态化成功时，照既有规则发 `analysis.ready`，内容不变。

## Why

一键分析的关键步骤失败后，现在只能点「重新分析」：新建 Job 和新的分析记录，从第 1 步重跑（`src/lib/tender-workforce/trigger-service.ts:182-230`、`analysis-run-service.ts:57-59,181-188`），已经跑完的第 3 步（生产实测 13 分钟）连同它的检查点一起作废。手动恢复的唯一入口也不接受这种停下：Job 失败算终态，需要人工处理也只放行身份失效类（`src/lib/workforce-runtime/resume.ts:112-127,165-176`）。

## What Changes

- 新增「可继续」的确定性判定，八条同时满足才可继续：
  - 是本项目最新一个、由服务端确定性计划执行的招投标 Job；
  - 状态为「需要人工处理」，停下的错误码是依赖无法推进或结果没有通过校验；
  - 至少有一个失败步骤，而且每个失败步骤的错误码都属于执行失败；
  - 没有执行中或等待审批的步骤；
  - 分析记录为「AI 分析未完成」，且不是用户取消；
  - 文件包没变：这次分析记录里记下的文件都还在、内容指纹没变，分析开始后没有新进来的招标文件（不看页数与解析状态，第一轮修订 A1）；
  - 这个 Job 已继续的次数少于 2 次（按审计记录的条数数出）；
  - 失败步骤清零后，已用的执行次数加上未完成的步骤数仍小于上限（做完最后一步还要再开一轮才进入校验）。
- 新增「从失败的这一步继续」动作：失败步骤改回未执行、尝试次数清零；Job 改回排队；分析记录改回「AI 数字员工分析中」；写一条用户可见的恢复事件与一条审计 `tender.workforce.continued`。几项要么全部生效，要么都不生效，已完成步骤的产出与第 3 步的检查点原样复用。
- 让继续与「开始 / 重新分析」、旧管线发起互斥：拿 FIX-18 的同一把项目锁（等锁 10 秒，超时回 409「正在启动」），锁内先查旧管线在不在跑，再确认它仍是最新一次、继续次数没满，然后照「开始 / 重新分析」停掉旧管线失败待重试的那一单，并无条件再查一次旧管线。
- 新增接口 action `continue`（`POST /api/projects/[id]/tender-analysis/agent`，带 `jobId`）：要求项目写权限、是项目所属组织的有效成员（第一轮修订 A2），并且当前用户能用卡片发起（组织开关与用户级开关都过，同 FIX-18 的 `canStart`）；后两条在读写任何作业之前判。`jobId` 不是字符串、请求体不是对象时回 400（A9，`cancel` 同样）。
- 给不可继续的请求返回 409 和十一句固定中文原因之一（其中旧管线在跑、等锁超时两句与 FIX-18 相同，带码 `ACTIVE_JOB_EXISTS`；「这次分析已经有人继续了，进度见上面。」与「这次分析的状态刚刚有变化，请按卡片上的最新状态操作。」是第一轮修订 A4 改的）；一键分析开关或用户级开关没过时返回 403，原因与「开始 AI 分析」相同；已不是组织有效成员时 403「无权修改该项目」。
- 在项目卡片接口 `GET` 返回 `continuable`，只对能用卡片发起、是组织有效成员的人为 true。
- 在项目卡片上可继续时显示主按钮「从失败的这一步继续」，「重新分析」降为次按钮，按钮下面一行浅灰说明两者的区别（A5）；窄屏时整块换行（A3）；点继续之后到读到新状态之间显示「正在启动…」（走 FIX-18 的 `reduceCardStart`）；被拒的原因在作业状态变了之后不再显示，状态绕回原值也不再出现（A4、第二轮修订 Y3）；作业停下 2 分钟以内（不含等审批）、分析记录还在「分析中」时继续读取（A6、第二轮修订 Y1：卡片接口的作业多一个只读字段 `wrapUpWindow`，由服务端按停下时刻算）。
- 让继续之后回到分析中时刷新一次下方面板（A12），跑完时再触发卡片的「分析结束」回调。
- 把收尾与失败通知改为每一轮只做一次：一轮从发起、或从一次继续开始，到停下为止；第 n 轮通知的去重键带上轮次；迟到的上一轮收尾不改新一轮的记录（A7）。
- 在停下时可继续的失败通知里，对能在卡片上继续的收件人写「可在项目里点「从失败的这一步继续」，或重新发起分析。」（余额不足 / 本组织费用上限时先说充值 / 调高上限），其余收件人用普通末句（A10）；第 1 轮起正文写「（继续后再次停止）」，继续满 2 次写明「已继续过 2 次」（A11）。
- 新增纯函数测试 `src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`，注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。
- 新增隔离库测试 `src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`，注册进 `scripts/test-all.sh`。

## Capabilities

### New Capabilities

- `tender/analysis-continue-from-failed`：招投标一键分析失败后什么时候可以继续、继续做什么、与其它发起入口怎样互斥、入口与权限、卡片与通知怎样提示。

### Modified Capabilities

- `tender/analysis-failure-surfacing`：「只对招投标 Job、每个 Job 只收尾一次」改名为「…每个 Job 每一轮只收尾一次」（RENAMED）并改为每一轮只收尾一次；「项目卡片显示原因」加上可继续时的主按钮（以 FIX-18 归档后的主规格原文为底）。
- `tender/analysis-single-entry`：「能用卡片发起的人只看到卡片上的发起按钮」加上可继续时的第三个按钮；「点下去到新任务出现之间显示「正在启动」」加上点继续；「卡片按钮是正常按钮」改为可继续时「重新分析」是次按钮（都以主规格原文为底，只改这几处）。
- `agents/workforce-invocation-budget`：「被截止中止的累计次数有上限」加一句「从失败的这一步继续时，被重置那一步的累计次数清零」（第一轮修订 C4，以主规格原文为底）。

## Impact

- 代码：
  - `src/lib/workforce-runtime/resume.ts`：新增一个独立导出函数，在调用方给的事务里做 Job 与失败步骤的条件重置、写恢复事件，并在同一事务里调用调用方给的域回调；调用方给的事件字段不能覆盖固定字段、停下的错误码在运行时侧限定（第一轮修订 A8）；`resumeWorkforceJob` 的状态规则与冻结测试不动。这个文件已是运行时基线登记的 Job / 步骤写入方，不改基线，见 design D2、D3。
  - 新增 `src/lib/tender-workforce/continue-eligibility.ts`：可继续判定的纯函数。
  - `src/lib/tender-workforce/trigger-service.ts`：读取判定所需的数据、经 FIX-18 的 `runWithTenderStartLock` 拿锁与锁内复查（`hasLegacyRunInFlight`、`supersedeLegacyRetryPending`）、分析记录改回分析中与审计（经域回调）、状态投影加 `continuable`。`src/lib/tender-workforce/single-entry.ts` 只被引用，不改。
  - `src/app/api/projects/[id]/tender-analysis/agent/route.ts`：新 action；`continue` 与 `cancel` 的 `jobId` 先判是不是字符串（第一轮修订 A9）。
  - 项目卡片：`src/components/tender-analysis/agent-card.tsx` 与 FIX-18 抽出的 `src/lib/tender-workforce/agent-card-view.ts`。
  - `src/lib/tender-workforce/job-failure-surfacing.ts`、`analysis-run-service.ts`：按轮收尾，把轮次、可继续与按收件人的判定传给通知；`failWorkforceTenderAnalysisRun` 加一个可选的同事务条件（收尾用它确认 Job 仍停着、轮次没变）。
  - `src/lib/tender-auto-analysis/alerts.ts`：只改失败通知那几个函数（`:34-128`），不碰完成通知。
- 测试：新增上面两个文件；扩 `job-failure-surfacing-db.isolated.test.ts`（每轮一次）、`job-failure-surfacing.test.ts`（卡片断言，FIX-18 之后对它的纯函数做用例）。
- 合并顺序：FIX-20 → FIX-18 → 本 change。
- 无 schema、无开关、无新队列、无新模型调用；不改运行时架构基线。合并即生效。

## Out of scope

- 作业页（`/workforce/[id]`）上的「继续」按钮：作业接口是只读的（`src/app/api/workforce/jobs/[id]/route.ts:13-18`），本次只在项目卡片提供入口。
- 「失败」状态的 Job（处理器重试耗尽、租约超时清扫）不提供继续，理由见 design D1 与 G1。
- 由模型规划出计划的招投标 Job（旧的兼容路径）、非招投标 Job：不提供继续。
- 契约损坏类的失败（交接数据缺失或损坏、任务说明损坏、执行策略缺失、权限被拒）：不提供继续，只能「重新分析」或走既有的身份恢复。
- 继续时换用新上传的文件：文件包变了就不可继续，只能重新分析。
- 改 `resumeWorkforceJob`（审批恢复与身份恢复的单一入口）的状态规则：不改。
- 继续后立即推进一个时间片：不做，等下一次定时触发（≤ 2 分钟），与「开始 AI 分析」相同。
- 不另写补救脚本处理 2026-11-22「12-3」这个 Job。它停在第 8 步综合汇总、Job 为需要人工处理，FIX-20 与本 change 都上线后、文件包没变时，卡片上会出现「从失败的这一步继续」：先充值再点，第 8 步就会重跑；没充值也会按 FIX-20 降级。
