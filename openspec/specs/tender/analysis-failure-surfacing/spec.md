# tender/analysis-failure-surfacing Specification

## Purpose
规定招投标 AI 分析 Job 失败或卡住时，系统怎样及时告诉人：项目上的分析记录收尾为「AI 分析未完成」并写明卡在哪一步、为什么，发一次失败通知，AI 任务详情与项目卡片显示同样的原因；不影响 Job 本身的状态与正常完成路径。

## Requirements

### Requirement: 失败或卡住时收尾分析记录
以下两个时点写完之后，只要该 Job 在库里的状态是「失败」或「需要人工处理」，系统 SHALL 收尾。不论这个状态是处理器、执行器还是验证器写的，都要收尾。

- 处理器每认领处理完一次招投标域（`workDomain = tender`）的 AI 分析 Job；
- 租约超时且重试耗尽的清扫。

收尾是把该 Job 对应、仍在「AI 数字员工分析中」的分析记录改为「AI 分析未完成」，记下错误码与原因：

- 有失败的步骤时，错误码 SHALL 取第一个失败步骤自己的错误码；
- 没有失败的步骤，或那一步没有错误码时，才取 Job 的错误码；
- 都没有时取「需要人工处理」或「失败」的固定码。

以下情况 SHALL NOT 改动分析记录：分析记录已不在「分析中」，即已完成、已失败、已被取消或被新的一次取代。Job 在库里仍是活跃状态时 SHALL NOT 收尾，例如别的 worker 已接手。

#### Scenario: 第 3 步失败
- **WHEN** 招投标 Job 的第 3 步「Canonical V2 包级分析」失败、重试耗尽，Job 在库里为失败
- **THEN** 对应分析记录为「AI 分析未完成」，原因以「卡在第 3 步〈Canonical V2 包级分析〉：」开头（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing-db.isolated.test.ts`）

#### Scenario: 停在需要人工处理
- **WHEN** 招投标 Job 被处理器写成「需要人工处理」
- **THEN** 对应分析记录同样为「AI 分析未完成」，原因写明停在哪一步（同一测试）

#### Scenario: 错误码取失败那一步的
- **WHEN** 第 3 步因 AI 账户余额不足失败（步骤错误码 `model_quota_exhausted`），下游步骤无法推进，Job 被写成「需要人工处理」（Job 错误码 `blocked_graph`）
- **THEN** 分析记录的错误码为 `model_quota_exhausted`，失败通知元数据里的错误码相同，`[tender-alert]` 日志写 `code=model_quota_exhausted`（同一测试）

#### Scenario: 已完成的分析不被改
- **WHEN** 分析记录已是「待审阅」，之后同一 Job 再被写成失败
- **THEN** 分析记录仍是「待审阅」，不发失败通知（同一测试）

### Requirement: 只对招投标 Job、每个 Job 每一轮只收尾一次
系统 SHALL 只对招投标域的 Job 收尾；其它域的 Job 失败时 SHALL NOT 读写任何招投标分析记录、SHALL NOT 发招投标失败通知。同一个 Job 的同一轮无论被处理器重复判为失败多少次，系统 SHALL 只改一次分析记录、只写一条审计 `tender.workforce.failed_surfaced`（目标为该 Job）、每位收件人只收到一条失败通知。一轮指从发起、或从一次「从失败的这一步继续」开始，到停下为止（见 `tender/analysis-continue-from-failed`）；继续之后再次停下属于新的一轮，系统 SHALL 再收尾一次、再写一条该审计，每位收件人再收到一条失败通知。从未继续过的 Job，失败通知的去重方式 SHALL 与改动前相同。上一轮迟到的收尾 SHALL NOT 改动已被继续的新一轮的分析记录。

#### Scenario: 重放收尾
- **WHEN** 对同一个已收尾的招投标 Job、同一轮里再调用一次收尾
- **THEN** 审计仍只有一条，发起人的失败通知仍只有一条（`job-failure-surfacing-db.isolated.test.ts`）

#### Scenario: 非招投标 Job
- **WHEN** 一个没有 `workDomain` 的 Job 失败
- **THEN** 没有招投标分析记录被改，没有招投标失败通知，没有该审计（同一测试）

#### Scenario: 继续之后再次停下
- **WHEN** Job 被继续一次后又停下
- **THEN** 审计 `tender.workforce.failed_surfaced` 共两条，发起人共收到两条失败通知（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 迟到的上一轮收尾
- **WHEN** 第 0 轮的收尾（经收尾的真实入口）算完轮次之后才有人点了继续，或者收尾已在事务里确认 Job 停着、还没改分析记录时有人点了继续
- **THEN** 前一种收尾不改这条记录；后一种继续等收尾提交之后才生效。两种情况最后记录都是「AI 数字员工分析中」、Job 在排队，不多写收尾审计（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts` 第 14b 组，用收尾的测试注入口在这两个时刻插入继续）

### Requirement: 收尾不影响 Job
收尾过程中的任何错误 SHALL NOT 改变处理器已经写好的 Job 状态与返回结果，SHALL NOT 触发重试、排队或新的定时任务；错误只记日志。

#### Scenario: 收尾抛错
- **WHEN** 收尾时读取分析记录出错
- **THEN** 处理器的返回结果与不收尾时相同（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` 源码断言：调用处包在 try/catch 内且不改变返回值）

### Requirement: 原因的写法
原因 SHALL 写成「卡在第 N 步〈步骤名〉：〈原因〉」，其中 N 是该步在计划里的顺序（从 1 起）。取哪一步：

- 第一个失败的步骤；
- 没有失败的步骤时，取第一个还没完成的步骤；
- 每一步都已完成时，取最后一步。

〈原因〉SHALL 由确定性的查表得出，取法见「失败步骤与非失败步骤怎样取原因」。一个步骤都没有时，原因 SHALL 为「系统未记录原因」。原因 SHALL NOT 含原始错误文本、英文堆栈与内部错误码原文。长度 SHALL NOT 超过 300 字。

#### Scenario: 已知标记
- **WHEN** 第 3 步〈Canonical V2 包级分析〉失败，步骤错误里含 `ANALYSIS_EMPTY`
- **THEN** 原因为「卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析」（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts`）

#### Scenario: 不认识的错误
- **WHEN** 第 2 步失败，错误码与错误文本都不认识，错误文本是一段英文堆栈，Job 也没有认得出的错误码
- **THEN** 原因为「卡在第 2 步〈…〉：执行出错」，不含堆栈里的任何一行（同一测试）

#### Scenario: 没有步骤
- **WHEN** Job 在规划阶段就失败，还没有任何步骤
- **THEN** 原因为「系统未记录原因」（同一测试）

### Requirement: 失败通知带上停在哪一步
收尾后发出的既有失败通知 SHALL 在摘要里写明原因「卡在第 N 步〈步骤名〉：〈原因〉」，并提示可在项目里重新发起分析。这是站内通知，收件人为项目负责人与发起人，去重。原因与写进分析记录的那一句 SHALL 一字不差。通知 SHALL NOT 含原始错误文本，SHALL NOT 在有失败步骤时写「前置步骤没有完成」。

#### Scenario: 发起人收到通知
- **WHEN** 发起人不是项目负责人，Job 第 3 步失败
- **THEN** 两人各收到一条「招标分析未能完成」，摘要含「卡在第 3 步」与「重新发起分析」（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing-db.isolated.test.ts`）

#### Scenario: 通知写那一步自己的原因
- **WHEN** Job 第 3 步因 AI 账户余额不足失败、Job 被写成「需要人工处理」（`blocked_graph`）
- **THEN** 通知摘要含「卡在第 3 步〈Canonical V2 包级分析〉：AI 账户余额不足，请联系平台管理员充值」，不含「前置步骤没有完成」，不含 `quota`（同一测试）

### Requirement: AI 任务详情显示原因
AI 任务详情页在以下三种情况下 SHALL 写明「卡在第 N 步〈步骤名〉：〈原因〉」：

- Job「需要你处理」、等待类型为「需要人工处理」或「未知」、且没有结构化说明时，写在「需要你处理」框里。澄清、权限、审批等类型的标题本身已说明，不在此列。
- Job 失败时，显示一张「任务未能完成」卡，写这句原因。
- Job 本身还在进行中（含两轮之间回到排队）而有失败的步骤时，写在「进度」一节「N 项受阻」后面（「N 项受阻 · 卡在第 N 步〈…〉：…」）。

Job 已完成、部分完成、已取消或等待审批时 SHALL NOT 显示这句原因。前三种情况下都算不出原因时 SHALL 写「系统未记录原因」，SHALL NOT 留空白，SHALL NOT 只显示「N 项受阻」。原因只由步骤的标题、顺序与错误码确定性得出，SHALL NOT 读取或显示运行记录与步骤上的原始错误文本。

#### Scenario: 失败的 Job
- **WHEN** 读一个第 3 步失败（错误码为工具执行失败）的 Job 详情
- **THEN** 视图里的停止原因为第 3 步、该步标题、「工具执行失败」（`npx tsx src/lib/workforce-runtime/read-model/__tests__/stop-reason.test.ts`）

#### Scenario: 需要你处理但没有说明
- **WHEN** Job 为「需要人工处理」，等待事件没有说明，第 3 步失败
- **THEN** 「需要你处理」框的说明为「卡在第 3 步〈…〉：工具执行失败」（同一测试）

#### Scenario: 进行中的 Job 有失败步骤
- **WHEN** Job 为「进行中」，第 3 步已失败（错误码 `model_quota_exhausted`）
- **THEN** 视图带停止原因「卡在第 3 步〈…〉：AI 账户余额不足，请联系平台管理员充值」（同一测试），作业页进度一节写「1 项受阻 · 卡在第 3 步〈…〉：…」（`npx tsx "src/app/(main)/workforce/__tests__/operator-ux.test.ts"` 源码断言）

#### Scenario: 等待审批不算停下
- **WHEN** Job 等待审批，步骤里有一个失败的
- **THEN** 视图不带停止原因（同一测试）

#### Scenario: 读模型不读原始错误文本
- **WHEN** 读读模型的源码
- **THEN** 停止原因的计算不引用步骤或运行记录的 `errorMessage`（同一测试源码断言）

### Requirement: 项目卡片显示原因
项目页「AI 数字员工 · 投标分析」卡片在最近一次分析为「AI 分析未完成」且记有原因时 SHALL 显示该原因（用户主动取消的不显示；卡片「正在启动…」期间除外，见 `tender/analysis-single-entry`），此时 SHALL NOT 再另外显示「需要你处理」的说明；对能用卡片发起的人（组织开了一键分析且过了用户级开关），这次分析可继续时 SHALL 显示主按钮「从失败的这一步继续」与次按钮「重新分析」（见 `tender/analysis-continue-from-failed`），不可继续时按钮 SHALL 仍为「重新分析」（既有的重新发起），对过不了用户级开关的人 SHALL NOT 显示发起按钮，也 SHALL NOT 显示「从失败的这一步继续」（见 `tender/analysis-single-entry`）。项目卡片接口的最近分析 SHALL 带这个原因字段，且 SHALL NOT 带原始错误文本以外的内部字段。

#### Scenario: 卡片上的原因
- **WHEN** 最近一次分析为「AI 分析未完成」，原因为「卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析」，当前用户能用卡片发起，这次分析不可继续
- **THEN** 项目卡片接口的最近分析带这句原因，卡片显示它与「重新分析」按钮（`job-failure-surfacing-db.isolated.test.ts` 读接口；卡片显示见 `npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` 对卡片显示纯函数的用例）

#### Scenario: 过不了用户级开关的人看到原因但没有按钮
- **WHEN** 同上，但当前用户过不了用户级开关
- **THEN** 卡片显示这句原因，不显示「重新分析」，也不显示「从失败的这一步继续」（`npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts` 纯函数；这次分析可继续时也不显示「从失败的这一步继续」，见 `job-failure-surfacing.test.ts` 对卡片显示纯函数的用例）

#### Scenario: 可继续时两个按钮
- **WHEN** 最近一次分析为「AI 分析未完成」、记有原因，这次分析可继续，当前用户能用卡片发起
- **THEN** 卡片显示这句原因，主按钮为「从失败的这一步继续」，次按钮为「重新分析」（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` 对卡片显示纯函数的用例）

### Requirement: 没有开关
本收尾 SHALL 对所有组织生效，SHALL NOT 受任何功能开关控制。

#### Scenario: 不读开关
- **WHEN** 读收尾模块与处理器调用处的源码
- **THEN** 没有读取任何功能开关的环境变量（`job-failure-surfacing.test.ts` 源码断言）

### Requirement: 三处说同一句
同一个停下的招投标 Job，有三处写停止原因：AI 任务详情页、项目卡片（分析为「AI 分析未完成」时）、失败通知。失败那一步的错误码是具体原因码（AI 账户余额不足、本组织本月 AI 费用已达上限、重试次数用尽、长时间没有进展）时，这三处的「卡在第 N 步〈步骤名〉：〈原因〉」SHALL 一字不差。失败那一步的错误码是笼统码时，项目卡片与失败通知 SHALL 用同一句（含已知标记识别出的原因），作业页 SHALL 用该笼统码的白话；三处的步骤序号与步骤名 SHALL 相同。

#### Scenario: 余额不足三处一致
- **WHEN** 第 3 步因 AI 账户余额不足失败、Job 停下并收尾
- **THEN** 作业详情视图的停止原因整句、项目卡片接口的原因、失败通知摘要里的原因三者相同（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing-db.isolated.test.ts`）

#### Scenario: 笼统码那一支
- **WHEN** 第 3 步失败，步骤错误码为笼统的 `tool_failed`，错误文本含 `ANALYSIS_EMPTY`
- **THEN** 项目卡片与失败通知写「卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析」，作业页写「卡在第 3 步〈Canonical V2 包级分析〉：工具执行失败」，步骤序号与步骤名相同（同一测试）

### Requirement: 失败步骤与非失败步骤怎样取原因
所取的是失败步骤时，〈原因〉SHALL 按以下顺序取第一个认得出的：

1. 该步错误码若是具体原因码（AI 账户余额不足、本组织本月 AI 费用已达上限、重试次数用尽、长时间没有进展），取表中文字；
2. 项目卡片与失败通知这条路：在该步自己的错误里认招投标工具的已知标记（余额不足排第一，其次模型调用全部失败、限流、单次调用超时）；
3. 该步错误码的白话（如「工具执行失败」「综合汇总生成失败」，权限 / 模块类写「权限或功能设置有变化，需要管理员处理」）；
4. Job 错误码的白话，但 Job 的码是 `blocked_graph` 时不用；
5. 「执行出错」。

失败的那一步 SHALL NOT 被写成「前置步骤没有完成」。所取的不是失败步骤时，〈原因〉SHALL 只按 Job 的错误码查表，SHALL NOT 用该步骤上留下的码；查不到时，需要人工处理写「需要人工处理」，否则写「执行出错」。

#### Scenario: 余额不足
- **WHEN** 第 8 步〈Workforce 执行汇总〉失败，步骤错误码为 `model_quota_exhausted`，Job 错误码为 `blocked_graph`
- **THEN** 原因为「卡在第 8 步〈Workforce 执行汇总〉：AI 账户余额不足，请联系平台管理员充值」，不含「前置步骤没有完成」（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts`）

#### Scenario: 余额不足的文本带 429
- **WHEN** 失败步骤的错误码是笼统的 `tool_failed`，错误文本是「HTTP 429 insufficient_quota」或生产原话「429 no credits remaining」
- **THEN** 原因为「AI 账户余额不足，请联系平台管理员充值」，不是「模型调用被限流」（同一测试）

#### Scenario: 笼统错误码不回落到 Job 的错误码
- **WHEN** 第 8 步失败，步骤错误码为 `synthesis_failed`，错误文本不含任何已知标记，Job 错误码为 `blocked_graph`
- **THEN** 原因为「卡在第 8 步〈…〉：综合汇总生成失败」（同一测试）

#### Scenario: 步骤的码认不出时退回 Job 的码
- **WHEN** 失败步骤的错误码不在表里（或为空），Job 错误码为 `model_failed`
- **THEN** 原因为「重试次数用尽」（同一测试与 `npx tsx src/lib/workforce-runtime/read-model/__tests__/stop-reason.test.ts`）

#### Scenario: Job 的码是 blocked_graph 时不退回
- **WHEN** 失败步骤的错误码不在表里（或为空），Job 错误码为 `blocked_graph`
- **THEN** 原因为「执行出错」，不写「前置步骤没有完成」（同上两个测试）

#### Scenario: 权限或功能设置变化
- **WHEN** 失败步骤的错误码为 `permission_denied`、`module_disabled`、`org_role_denied` 或 `org_forbidden`
- **THEN** 原因为「权限或功能设置有变化，需要管理员处理」（四个码逐一：`npx tsx src/lib/workforce-runtime/__tests__/step-failure-visibility.test.ts`；收尾这条路：`job-failure-surfacing.test.ts`）

#### Scenario: 已完成步骤上的旧错误码不算数
- **WHEN** 每一步都已完成，第 9 步在一次重试前留下了错误码 `model_quota_exhausted`，验证器把 Job 判为「需要人工处理」（`verification_failed`）
- **THEN** 原因为「卡在第 9 步〈…〉：结果没有通过校验」（`stop-reason.test.ts` 与 `job-failure-surfacing.test.ts`）
