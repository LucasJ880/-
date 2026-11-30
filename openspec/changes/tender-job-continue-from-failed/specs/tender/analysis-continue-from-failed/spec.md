# Spec Delta

## Purpose

规定招投标一键分析停下之后，系统怎样确定性地判断能不能「从失败的这一步继续」。还规定继续时只重跑失败的那一步及其后续、复用已完成步骤的产出，继续与其它发起入口怎样互斥，以及入口、权限、项目卡片与失败通知怎样提示。

## ADDED Requirements

### Requirement: 可继续需要 Job 停在关键步骤的执行失败上

关键步骤 SHALL 定义为：招投标确定性计划里，综合汇总以外的每一步。

一个招投标一键分析 Job 要判为「可继续」，SHALL 同时满足以下四条，并满足下一条要求里的四条；任一条不满足 SHALL 判为不可继续：

1. 它是该项目最新创建的招投标分析 Job，并由服务端确定性计划执行。
2. 状态为「需要人工处理」，且停下的错误码是「依赖无法推进」或「结果没有通过校验」。状态为「失败」的 Job SHALL NOT 判为可继续。
3. 至少有一个失败的步骤，而且每一个失败步骤的错误码都属于执行失败：工具执行失败、综合汇总生成失败、AI 账户余额不足、本组织本月 AI 费用已达上限、重试次数用尽、长时间没有进展。
4. 没有执行中或等待审批的步骤。

判定 SHALL NOT 调用模型，SHALL NOT 读取错误原文。

#### Scenario: 第 3 步余额不足
- **WHEN** 第 3 步因 AI 账户余额不足失败，第 4–9 步未开始，Job 为「需要人工处理」，分析记录为「AI 分析未完成」，文件包未变，没继续过
- **THEN** 判为可继续（`npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`）

#### Scenario: 旧 Job 停在综合汇总
- **WHEN** Job 停在第 8 步综合汇总（错误码「综合汇总生成失败」），Job 为「需要人工处理」（依赖无法推进）
- **THEN** 判为可继续（同一测试）

#### Scenario: 失败状态的 Job
- **WHEN** Job 因租约超时且重试耗尽被清扫为「失败」
- **THEN** 判为不可继续（同一测试）

#### Scenario: 契约损坏
- **WHEN** 失败步骤的错误码是「上游交接数据缺失」
- **THEN** 判为不可继续，原因为「这次的执行记录不完整，请重新分析」（同一测试）

#### Scenario: 不是最新的 Job
- **WHEN** 同一项目之后又发起过一次分析
- **THEN** 旧 Job 判为不可继续，原因为「这次分析已不是最新的一次，请在最新那次上操作」（同一测试）

### Requirement: 可继续需要分析记录、文件包与次数都合格

除上一条要求的四条外，「可继续」还 SHALL 同时满足：

1. 对应分析记录为「AI 分析未完成」，且不是用户取消。
2. 项目当前投标文件包的指纹与这次分析开始时记录的相同。
3. 这个 Job 已被继续的次数少于 2 次。
4. 把失败步骤的尝试次数清零后，全 Job 已用的执行次数加上「还没完成的步骤数」，SHALL 小于每个 Job 的执行次数上限。每一轮开头已用次数达到上限，Job 就转为「需要人工处理」；做完最后一步之后还要再开一轮才进入校验，所以要留出这一轮。

#### Scenario: 文件包已变
- **WHEN** 停下之后项目里新上传了一份补遗
- **THEN** 判为不可继续，原因为「投标文件包已变化，请重新分析」（同一测试）

#### Scenario: 执行次数比上限少 1
- **WHEN** 清零后已用执行次数加未完成步骤数比上限少 1
- **THEN** 判为可继续；恰好等于上限就判为不可继续，原因为「这次分析的执行次数已接近上限，请重新分析」（同一测试）

#### Scenario: 执行次数的边界在库里跑一遍
- **WHEN** 两个停在第 5 步的 Job，清零后已用执行次数加未完成步骤数一个比上限少 1、一个恰好等于上限，分别请求继续
- **THEN** 比上限少 1 的继续成功，随后被处理器跑完，Job 为「已完成」、分析记录为「待审阅」；恰好等于上限的返回 409 与那句原因，Job、步骤、分析记录都不变（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`，隔离库）

#### Scenario: 已继续两次
- **WHEN** 这个 Job 已被继续过 2 次，又停在失败的步骤上
- **THEN** 判为不可继续，原因为「这次分析已经继续过 2 次，请重新分析」（`continue-eligibility.test.ts`）

### Requirement: 拒绝原因的写法

不可继续时，系统 SHALL 只给一句原因，按下表从上到下取第一条命中的，句子 SHALL 一字不差：

| 情况 | 原因 |
|---|---|
| 不是本项目最新的一次 | 这次分析已不是最新的一次，请在最新那次上操作 |
| 不是服务端确定性计划 | 这次分析不支持从中途继续，请重新分析 |
| 状态、失败步骤、执行中的步骤或分析记录不符合条件 | 这次分析没有停在失败的步骤上 |
| 失败步骤里有契约或权限类的错误 | 这次的执行记录不完整，请重新分析 |
| 文件包已变化 | 投标文件包已变化，请重新分析 |
| 已继续 2 次 | 这次分析已经继续过 2 次，请重新分析 |
| 执行次数不够 | 这次分析的执行次数已接近上限，请重新分析 |

#### Scenario: 原因只取第一条
- **WHEN** 一个 Job 既不是最新的一次，文件包也已变化
- **THEN** 原因为「这次分析已不是最新的一次，请在最新那次上操作」（`npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`）

### Requirement: 持锁复查与生效时的拒绝原因

继续在持锁复查或生效时被挡住，系统 SHALL 给以下三句之一，一字不差：

| 情况 | 原因 |
|---|---|
| 旧管线有一单在跑 | 这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。 |
| 等发起用的项目锁超过 10 秒 | 这个项目正有一次分析在启动，过几秒再试。 |
| 判定之后状态被别人改了 | 状态已变化，请刷新后再试 |

前两句 SHALL 与 `tender/analysis-single-entry` 里一键分析被旧管线挡住、等锁超时时的两句相同。持锁复查时这个 Job 已不是最新的一次、或已继续满 2 次，SHALL 给上一条要求表里对应的那句。

#### Scenario: 三句的原文
- **WHEN** 读这三句的定义
- **THEN** 前两句与一键分析被旧管线挡住、等锁超时时的两句是同一份文字（`npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`）

### Requirement: 继续只重跑失败的步骤及其后续

用户对可继续的 Job 执行「从失败的这一步继续」时，以下几项 SHALL 要么全部生效、要么都不生效：

- 每个失败步骤改回未执行（显示为「待开始」），尝试次数清零，清掉错误码、错误原文、完成时间、产出与上一次执行留下的执行记录（包括被截止时间截断的次数）；
- Job 改为排队、尝试次数 0、立即可认领，清掉错误码、错误原文与完成时间；
- 分析记录改回「AI 数字员工分析中」，清掉错误码、原因与失败时间，第 3 步的检查点原样保留；
- 本项目旧管线里失败待重试的记录标为已被替代（见「继续时停掉旧管线失败后的自动重试」）；
- 写一条用户可见的恢复事件（触发来源为「从失败的这一步继续」，带重置的步骤键、执行主体与点击的人）；
- 写一条审计 `tender.workforce.continued`（目标为该 Job，记下点击的人）。

判定之后、生效之前任一项的状态已被别人改了，系统 SHALL 一项都不生效，并返回「状态已变化，请刷新后再试」。

继续 SHALL NOT 改动已完成步骤的状态、产出与尝试次数，SHALL NOT 新建 Job 或分析记录。

#### Scenario: 已完成的步骤不再执行
- **WHEN** 第 5 步失败的 Job 被继续，随后被处理器跑完
- **THEN** 第 1–4、6、7 步的执行次数与产出与继续前相同，第 5、8、9 步完成，分析记录为「待审阅」，Job 为「已完成」，分析记录的 id 不变（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`，隔离库）

#### Scenario: 第 3 步从检查点续跑
- **WHEN** 第 3 步失败前已经写过检查点（第一份文件的内容段已做完），Job 被继续，随后被处理器认领
- **THEN** 第 3 步从该检查点往下做：已做完的内容段不再发给模型，检查点的开始时间不变（同一测试）

#### Scenario: 截断次数被清掉
- **WHEN** 失败的步骤上记着被截止时间截断的次数，Job 被继续
- **THEN** 这一步的执行记录里不再有截断次数（同一测试）

#### Scenario: 两次继续并发
- **WHEN** 两个请求同时继续同一个 Job
- **THEN** 只有一个成功；另一个返回「状态已变化，请刷新后再试」，库里没有任何多余改动，审计只有一条（同一测试）

### Requirement: 继续与其它发起入口互斥

同一个项目同一时刻，继续、「开始 AI 分析」「重新分析」与旧管线的发起 SHALL 只有一个生效：继续 SHALL 拿与它们同一把项目级的锁再判定。继续生效之前，系统 SHALL 在持锁状态下按顺序再次确认：旧管线没有一单在跑；这个 Job 仍是本项目最新的一次、继续次数仍少于 2；停掉旧管线失败待重试的记录之后，旧管线仍没有一单在跑。任一条不满足 SHALL 一项都不生效，并返回对应的原因。等锁超过 10 秒时，系统 SHALL 一项都不生效，返回「这个项目正有一次分析在启动，过几秒再试。」。

#### Scenario: 继续与重新分析同时发起
- **WHEN** 一个人点「从失败的这一步继续」，同时另一个人点「重新分析」
- **THEN** 结束后项目里只有一单一键分析在排队或进行，另一单已取消或从未生效（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 旧管线有一单在跑
- **WHEN** 项目里旧管线有一单分析在进行，有人点继续
- **THEN** 返回 409，原因为「这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。」，Job、步骤、分析记录都不变（同一测试）

#### Scenario: 等锁超时
- **WHEN** 另一个事务拿住这个项目发起用的锁 12 秒，期间有人点继续
- **THEN** 约 10 秒时返回 409，原因为「这个项目正有一次分析在启动，过几秒再试。」，Job、步骤、分析记录都不变（同一测试）

### Requirement: 继续时停掉旧管线失败后的自动重试

继续生效时，本项目旧管线里「已失败、尝试次数没到上限、定时任务还会重试」的记录 SHALL 被标为已被替代，与继续同生同灭；尝试次数已到上限的失败记录 SHALL NOT 被改动。口径与 `tender/analysis-single-entry`「一键分析发起时停掉旧管线失败后的自动重试」相同。标记之前那条记录已被定时任务认领时，系统 SHALL 返回 409 与旧管线在跑那句原因，Job、步骤、分析记录与旧管线记录 SHALL 都不变（那条记录照旧由定时任务跑）。

#### Scenario: 失败待重试
- **WHEN** 项目有一条失败、已尝试 2 次的旧管线记录，有人点继续
- **THEN** 继续成功，那条记录变成已被替代（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 重试已用完
- **WHEN** 那条失败记录已尝试 5 次
- **THEN** 继续成功，那条记录仍是失败（同一测试）

#### Scenario: 标记前一刻被定时任务认领
- **WHEN** 项目有一条失败、已尝试 2 次的旧管线记录，有人点继续；继续已经在锁内查过一次旧管线、还没标记时，定时任务认领了那条记录
- **THEN** 返回 409 与旧管线在跑那句原因；Job 仍为「需要人工处理」、分析记录仍为「AI 分析未完成」、没有审计 `tender.workforce.continued`；那条记录照旧由定时任务跑（同一测试，用测试注入口在标记前一刻从另一条连接做与定时任务相同的条件更新）

### Requirement: 入口与权限

「从失败的这一步继续」的入口 SHALL 是 `POST /api/projects/[id]/tender-analysis/agent`，请求体 `{"action":"continue","jobId":"…"}`。调用者 SHALL 有项目写权限，并且 SHALL 能用卡片发起（组织开了一键分析，且过了与新建作业相同的用户级开关，见 `tender/analysis-single-entry`）。能不能用卡片发起 SHALL 在读写任何作业与分析记录之前判定。被拒绝的请求 SHALL NOT 改动任何数据。

#### Scenario: 只读成员
- **WHEN** 只有项目读权限的成员请求继续
- **THEN** 返回 403，Job、步骤、分析记录都不变（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 过不了用户级开关的人
- **WHEN** 有项目写权限、但过不了用户级开关的成员请求继续
- **THEN** 返回 403，码为 `WORKFORCE_DISABLED`，Job、步骤、分析记录都不变（同一测试）

### Requirement: 继续接口的返回

继续接口 SHALL 按下表返回：

| 情况 | 返回 |
|---|---|
| 成功 | 200 `{ "continued": true, "jobId": "…" }` |
| 缺 `jobId` | 400 `{ "error": "缺少 jobId" }` |
| Job 不属于该项目或不存在 | 404 `{ "error": "分析任务不存在或不属于当前项目" }` |
| 旧管线有一单在跑、等锁超过 10 秒 | 409 `{ "error": "<对应的那句原因>", "code": "ACTIVE_JOB_EXISTS" }` |
| 其它不可继续、状态已变化 | 409 `{ "error": "<拒绝原因之一>" }` |

带 `ACTIVE_JOB_EXISTS` 的两种 409 SHALL 与卡片发起此时的返回相同（见 `tender/analysis-single-entry`）。

#### Scenario: 别的项目的 Job
- **WHEN** 请求里的 `jobId` 属于另一个项目
- **THEN** 返回 404（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 缺作业号
- **WHEN** 请求体是 `{"action":"continue"}`
- **THEN** 返回 400「缺少 jobId」（同一测试）

### Requirement: 继续接口被拒绝发起时的返回

调用者不能发起时，继续接口 SHALL 按下表返回，两句 403 SHALL 与「开始 AI 分析」「重新分析」此时的返回相同：

| 情况 | 返回 |
|---|---|
| 无项目写权限 | 403（与「重新分析」相同） |
| 组织没开一键分析 | 403 `{ "error": "投标 AI 分析（数字员工）尚未在当前环境开放", "code": "FEATURE_DISABLED" }` |
| 过不了用户级开关 | 403 `{ "error": "你的账号还没开通 AI 数字员工分析，不能在卡片上发起。", "code": "WORKFORCE_DISABLED" }` |

#### Scenario: 组织没开一键分析
- **WHEN** 组织的一键分析开关关闭时请求继续
- **THEN** 返回 403，码为 `FEATURE_DISABLED`（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

### Requirement: 继续以发起人的身份执行

继续之后，Job SHALL 仍以发起人的身份执行，由处理器按既有规则重新校验发起人；点击的人 SHALL 记在恢复事件与审计上。继续 SHALL NOT 新建 Job。

#### Scenario: 以发起人的身份执行
- **WHEN** 发起人 A 的 Job 被成员 B 继续，随后被处理器认领
- **THEN** 恢复事件里执行主体为 A、点击的人为 B，审计的操作人为 B（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

### Requirement: 项目卡片提示继续

项目卡片接口（`GET /api/projects/:id/tender-analysis/agent`）的 `agent` SHALL 带 `continuable`（布尔）：最近一次分析按前两条要求判为可继续、且当前用户能用卡片发起时为 `true`，否则为 `false`。组织没开一键分析时 SHALL 为 `false`；算不出来时 SHALL 为 `false`，接口其余部分 SHALL 照常返回。

可继续时，项目页「AI 数字员工 · 投标分析」卡片 SHALL 显示主按钮「从失败的这一步继续」，「重新分析」为次按钮。不可继续时 SHALL 只显示既有的按钮。点下「从失败的这一步继续」到新状态出现之间，卡片 SHALL 显示「正在启动…」（见 `tender/analysis-single-entry`「点下去到新任务出现之间显示「正在启动」」）；请求被拒绝时，卡片 SHALL 在重新读取之后把拒绝原因写在当前状态下面，按钮恢复可点。继续成功后，卡片 SHALL 回到「AI 分析中」；这次分析结束时，卡片 SHALL 照常通知下方的审阅面板刷新。

#### Scenario: 卡片按钮
- **WHEN** 最近一次分析停在第 3 步、可继续，当前用户能用卡片发起
- **THEN** 卡片接口 `continuable` 为 true，卡片有「从失败的这一步继续」与「重新分析」两个按钮（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts` 读接口；卡片显示见 `npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` 对卡片显示纯函数的用例）

#### Scenario: 过不了用户级开关的人
- **WHEN** 同上，但当前用户过不了用户级开关
- **THEN** 卡片接口 `continuable` 为 false（`continue-from-failed-db.isolated.test.ts`）

#### Scenario: 继续后跑完，面板刷新
- **WHEN** 卡片上点了继续，这次分析随后完成
- **THEN** 卡片再次调用「分析结束」回调（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts`：同一张作业回到分析中时清掉「已通知结束」的记号，跑完再通知一次）

### Requirement: 失败通知写明可以继续

停下时若判为可继续（按这次收尾之后的状态判定），失败通知的摘要 SHALL 以「可在项目里点「从失败的这一步继续」，或重新发起分析。」结尾；不可继续时保持「可在项目里重新发起分析。」。收尾之后、发通知之前若已有人点了继续，系统 SHALL NOT 再发这条失败通知。

#### Scenario: 可继续时的通知
- **WHEN** Job 第 3 步因 AI 账户余额不足停下、可继续
- **THEN** 两位收件人的通知摘要都以「可在项目里点「从失败的这一步继续」，或重新发起分析。」结尾（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 继续满两次之后的通知
- **WHEN** Job 已被继续 2 次，又停下
- **THEN** 通知摘要以「可在项目里重新发起分析。」结尾（同一测试）

### Requirement: 继续不新增队列与模型调用

继续 SHALL 只把 Job 改回既有的排队状态，由既有的数字员工定时任务认领执行。系统 SHALL NOT 为继续新增队列、调度、租约、定时任务或执行者注册，继续动作本身 SHALL NOT 发起模型调用。执行时的身份与权限 SHALL 照既有规则由处理器与执行器重新校验。

#### Scenario: 由定时任务接手
- **WHEN** Job 被继续
- **THEN** 它的状态为排队、可立即认领；下一次数字员工队列处理把它认领执行，处理时重新校验发起人身份（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

### Requirement: 不外露内部文本

继续接口的响应、409 的原因与卡片接口的 `continuable`，SHALL NOT 含错误原文、内部错误码原文、文件指纹、发起用的锁的键与模型或供应商名称。

#### Scenario: 409 的原因
- **WHEN** 因文件包已变化而拒绝继续
- **THEN** 响应只有中文原因，搜不到指纹值与任何错误码（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）
