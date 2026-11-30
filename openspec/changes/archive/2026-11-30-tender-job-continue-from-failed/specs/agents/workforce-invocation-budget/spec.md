# Spec Delta

## MODIFIED Requirements

### Requirement: 被截止中止的累计次数有上限

同一步的模型请求被整次调用的截止中止累计满 3 次之后，再一次被截止中止时，系统 SHALL 按既有失败规则计一次尝试，错误信息 SHALL 以 `INVOCATION_DEADLINE_REPEATED` 开头，并写明此前已至少 3 次因整次调用剩余时间不够被中断、这次再被中断；按失败计次之后累计次数 SHALL 保持，之后再被截止中止 SHALL 仍按失败计次。因可用时间不够而没有发出的请求 SHALL NOT 计入次数；中间任何一次让出（包括没有发出、其它原因的让出）SHALL NOT 清零已有次数；用户「从失败的这一步继续」时，被重置的那一步的累计次数 SHALL 清零（见 `tender/analysis-continue-from-failed`）。同一个任务的规划被截止中止累计满 3 次之后，再一次 SHALL 按既有的任务级重试处理；同一个任务的规划请求 SHALL 最多 8 次（截断 3 次加任务级尝试 5 次）。

#### Scenario: 综合第 4 次被截止中止
- **WHEN** 一个任务的综合汇总已经被截止中止 3 次，这一次又被截止中止
- **THEN** 这一步按既有失败规则计一次尝试，错误信息以 `INVOCATION_DEADLINE_REPEATED` 开头；尝试用尽后这一步以 `synthesis_failed` 失败（在招投标确定性计划里，与其它执行失败一样按既有规则降级为「综合汇总未生成」）
- **AND** 隔离库上 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts` 通过

#### Scenario: 第 5 次及以后被截止中止
- **WHEN** 同一步已按 `INVOCATION_DEADLINE_REPEATED` 失败计过一次、还剩一次尝试，这一次又被截止中止
- **THEN** 仍按失败计次，错误信息与上一次相同（写「此前已至少 3 次」，不写成「此前已 3 次」），累计次数保持 3
- **AND** 测试 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts` 通过（两句错误信息的原文）；隔离库上 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts` 通过

#### Scenario: 任务因此停下时的停止原因
- **WHEN** 招投标一键分析里一步以 `INVOCATION_DEADLINE_REPEATED` 失败、尝试用尽，任务因此停下
- **THEN** 项目卡片「AI 分析未完成」那句与失败通知里的停止原因显示「单次调用超时」，不出错误原文
- **AND** 测试 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts` 通过（停止原因的那句）；隔离库上 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts` 通过（分析记录、项目卡片与失败通知）

#### Scenario: 规划的普通失败与截断交替
- **WHEN** 一个任务的规划先因输出不合格失败 4 次，之后每次都被截止中止
- **THEN** 规划请求最多 8 次，之后任务失败；截断不把已有的任务尝试次数清零
- **AND** 隔离库上 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts` 通过

#### Scenario: 截断 2 次、没发出 1 次、再截断
- **WHEN** 一个任务的综合汇总先被截止中止 2 次，下一次因可用时间不够没有发出，再下一次又被截止中止
- **THEN** 累计次数为 3：没发出的那一次既不计入也不清零，这一次仍按让出处理、这一步回到待执行、尝试次数不变；再下一次被截止中止时按既有失败规则计一次尝试，错误信息以 `INVOCATION_DEADLINE_REPEATED` 开头
- **AND** 测试 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts` 通过；隔离库上 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts` 通过

#### Scenario: 从失败的这一步继续时清零
- **WHEN** 一步上面记着 3 次截断，这一步因执行失败、尝试用尽而停下，用户点了「从失败的这一步继续」
- **THEN** 这一步的累计次数清零，重新开跑后从 0 开始计（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`，隔离库）
