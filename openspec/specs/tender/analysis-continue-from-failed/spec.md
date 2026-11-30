# tender/analysis-continue-from-failed Specification

## Purpose
规定招投标一键分析停下之后，系统怎样确定性地判断能不能「从失败的这一步继续」。还规定继续时只重跑失败的那一步及其后续、复用已完成步骤的产出，继续与其它发起入口怎样互斥，以及入口、权限、项目卡片与失败通知怎样提示。

## Requirements

### Requirement: 可继续需要 Job 停在执行失败的步骤上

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
2. 文件包没变：这次分析记录里记下的文件都还在、内容指纹没变，且分析开始之后没有新进来的、按来源属于招标文件包的可分析文件。判断 SHALL NOT 看文件的页数与解析状态。
3. 这个 Job 已被继续的次数少于 2 次。
4. 把失败步骤的尝试次数清零后，全 Job 已用的执行次数加上「还没完成的步骤数」，SHALL 小于每个 Job 的执行次数上限。每一轮开头已用次数达到上限，Job 就转为「需要人工处理」；做完最后一步之后还要再开一轮才进入校验，所以要留出这一轮。

#### Scenario: 文件包已变
- **WHEN** 停下之后项目里新上传了一份补遗，或删掉 / 替换了一份记下的文件
- **THEN** 判为不可继续，原因为「投标文件包已变化，请重新分析」（同一测试；隔离库 `NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 第 2 步写回页数或解析失败之后
- **WHEN** 发起时页数为空的文件被第 2 步写成 120 页，或两份文件里一份被第 2 步记为解析失败
- **THEN** 仍判为可继续，继续成功（隔离库同一测试）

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

不可继续时，系统 SHALL 只给一句原因：按下表的顺序逐条判定，取第一条不满足的那一行的原因，句子 SHALL 一字不差。

| 顺序 | 判定 | 不满足时的原因 |
|---|---|---|
| 1 | 是本项目最新的一次 | 这次分析已不是最新的一次，请在最新那次上操作 |
| 2 | 是服务端确定性计划 | 这次分析不支持从中途继续，请重新分析 |
| 3 | 没有被人继续过、正在排队或执行 | 这次分析已经有人继续了，进度见上面。 |
| 4 | 状态与错误码合格，至少有一个失败步骤 | 这次分析没有停在失败的步骤上 |
| 5 | 每个失败步骤都是执行失败 | 这次的执行记录不完整，请重新分析 |
| 6 | 没有执行中、等待审批的步骤；分析记录合格 | 这次分析没有停在失败的步骤上 |
| 7 | 文件包没变 | 投标文件包已变化，请重新分析 |
| 8 | 继续不到 2 次 | 这次分析已经继续过 2 次，请重新分析 |
| 9 | 执行次数够用 | 这次分析的执行次数已接近上限，请重新分析 |

#### Scenario: 原因只取第一条
- **WHEN** 一个 Job 既不是最新的一次，文件包也已变化；另一个失败步骤里有契约码，同时有执行中的步骤
- **THEN** 前者原因为「这次分析已不是最新的一次，请在最新那次上操作」，后者为「这次的执行记录不完整，请重新分析」（`npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`）

#### Scenario: 已经有人继续了
- **WHEN** 卡片上还显示着继续按钮，别人已经点过继续、作业在排队
- **THEN** 原因为「这次分析已经有人继续了，进度见上面。」（同一测试；隔离库 `continue-from-failed-db.isolated.test.ts`）

### Requirement: 持锁复查与生效时的拒绝原因

继续在持锁复查或生效时被挡住，系统 SHALL 给以下三句之一，一字不差：

| 情况 | 原因 |
|---|---|
| 旧管线有一单在跑 | 这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。 |
| 等发起用的项目锁超过 10 秒 | 这个项目正有一次分析在启动，过几秒再试。 |
| 判定之后状态被别人改了 | 这次分析的状态刚刚有变化，请按卡片上的最新状态操作。 |

前两句 SHALL 与 `tender/analysis-single-entry` 里一键分析被旧管线挡住、等锁超时时的两句相同。持锁复查时这个 Job 已不是最新的一次、或已继续满 2 次，SHALL 给上一条要求表里对应的那句。

#### Scenario: 三句的原文
- **WHEN** 读这三句的定义
- **THEN** 前两句与一键分析被旧管线挡住、等锁超时时的两句是同一份文字（`npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`）

### Requirement: 继续只重跑失败的步骤及其后续

用户对可继续的 Job「从失败的这一步继续」时，以下几项 SHALL 全部生效或都不生效：

- 每个失败步骤改回「待开始」，尝试次数清零，清掉错误码、错误原文、完成时间、产出与上次的执行记录（含截断次数）；
- Job 改为排队、尝试次数 0、立即可认领，清掉错误码、错误原文与完成时间；
- 分析记录改回「AI 数字员工分析中」，清掉错误码、原因与失败时间，第 3 步的检查点原样保留；
- 本项目旧管线里失败待重试的记录标为已被替代（见「继续时停掉旧管线失败后的自动重试」）；
- 写一条用户可见的恢复事件（触发来源为「从失败的这一步继续」，带重置的步骤键、执行主体与点击的人）；
- 写一条审计 `tender.workforce.continued`（目标为该 Job，记下点击的人）。

判定之后、生效之前状态被别人改了，系统 SHALL 一项都不生效，返回「这次分析的状态刚刚有变化，请按卡片上的最新状态操作。」。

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
- **WHEN** 两个请求同时继续同一个 Job，两个都在对方生效之前判定过可继续
- **THEN** 只有一个成功；另一个返回「这次分析的状态刚刚有变化，请按卡片上的最新状态操作。」，库里没有任何多余改动，审计只有一条（同一测试）。另一个请求若在对方生效之后才判定，原因为「这次分析已经有人继续了，进度见上面。」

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

「从失败的这一步继续」的入口 SHALL 是 `POST /api/projects/[id]/tender-analysis/agent`，请求体 `{"action":"continue","jobId":"…"}`。调用者 SHALL 有项目写权限，SHALL 是项目所属组织的有效成员，并且 SHALL 能用卡片发起（组织开了一键分析，且过了与新建作业相同的用户级开关，见 `tender/analysis-single-entry`）。后两条 SHALL 在读写任何作业与分析记录之前判定。被拒绝的请求 SHALL NOT 改动任何数据。

#### Scenario: 只读成员
- **WHEN** 只有项目读权限的成员请求继续
- **THEN** 返回 403，Job、步骤、分析记录都不变（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 过不了用户级开关的人
- **WHEN** 有项目写权限、但过不了用户级开关的成员请求继续
- **THEN** 返回 403，码为 `WORKFORCE_DISABLED`，Job、步骤、分析记录都不变（同一测试）

#### Scenario: 被移出组织的人
- **WHEN** 已被移出组织、但仍是项目负责人或项目管理员成员的人请求继续
- **THEN** 返回 403「无权修改该项目」，Job、步骤、分析记录与审计都不变；卡片接口对他 `continuable` 为 false（同一测试）

### Requirement: 继续接口的返回

继续接口 SHALL 按下表返回：

| 情况 | 返回 |
|---|---|
| 成功 | 200 `{ "continued": true, "jobId": "…" }` |
| Job 不属于该项目或不存在 | 404 `{ "error": "分析任务不存在或不属于当前项目" }` |
| 旧管线有一单在跑、等锁超过 10 秒 | 409 `{ "error": "<对应的那句原因>", "code": "ACTIVE_JOB_EXISTS" }` |
| 其它不可继续、状态已变化 | 409 `{ "error": "<拒绝原因之一>" }` |

带 `ACTIVE_JOB_EXISTS` 的两种 409 SHALL 与卡片发起此时的返回相同（见 `tender/analysis-single-entry`）。

#### Scenario: 别的项目的 Job
- **WHEN** 请求里的 `jobId` 属于另一个项目
- **THEN** 返回 404（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

### Requirement: 继续接口对畸形请求与意外出错的返回

继续接口 SHALL 按下表返回，SHALL NOT 因请求体形状不对抛出 500。`cancel` 对 `jobId` 的判断 SHALL 与继续相同。

| 情况 | 返回 |
|---|---|
| 缺 `jobId` | 400 `{ "error": "缺少 jobId" }` |
| `jobId` 不是字符串 | 400 `{ "error": "jobId 无效" }` |
| 请求体不是对象 | 400 `{ "error": "无效的请求体" }` |
| 意外出错 | 500 `{ "error": "继续失败，请稍后重试" }` |

#### Scenario: 缺作业号
- **WHEN** 请求体是 `{"action":"continue"}`
- **THEN** 返回 400「缺少 jobId」（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 畸形的作业号
- **WHEN** `jobId` 是数字、对象或数组（`cancel` 也一样），或请求体是 `null`
- **THEN** 返回 400「jobId 无效」或「无效的请求体」，不是 500（同一测试）

### Requirement: 继续接口被拒绝发起时的返回

调用者不能发起时，继续接口 SHALL 按下表返回，两句 403 SHALL 与「开始 AI 分析」「重新分析」此时的返回相同：

| 情况 | 返回 |
|---|---|
| 无项目写权限 | 403（与「重新分析」相同） |
| 已不是项目所属组织的有效成员 | 403 `{ "error": "无权修改该项目" }`（与项目写权限被拒同一句） |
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

项目卡片接口（`GET /api/projects/:id/tender-analysis/agent`）的 `agent` SHALL 带 `continuable`（布尔）：最近一次分析判为可继续、且当前用户能用卡片发起、是组织有效成员时为 `true`，否则为 `false`。组织没开一键分析、或算不出来时 SHALL 为 `false`，接口其余部分照常返回。

可继续时，卡片 SHALL 显示主按钮「从失败的这一步继续」与次按钮「重新分析」，按钮下面 SHALL 有一行浅灰字「「从失败的这一步继续」保留已做完的步骤，只补做没做完的；「重新分析」从第一步重来，用时更长。」；不可继续时只显示既有的按钮。

#### Scenario: 卡片按钮
- **WHEN** 最近一次分析停在第 3 步、可继续，当前用户能用卡片发起
- **THEN** 卡片接口 `continuable` 为 true，卡片有「从失败的这一步继续」与「重新分析」两个按钮和那行说明（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts` 读接口；卡片显示见 `npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` 对卡片显示纯函数的用例）

#### Scenario: 过不了用户级开关的人
- **WHEN** 同上，但当前用户过不了用户级开关
- **THEN** 卡片接口 `continuable` 为 false（`continue-from-failed-db.isolated.test.ts`）

### Requirement: 收尾窗口里卡片继续读取

作业停下（需要人工处理或失败，不含等审批）不到 2 分钟、分析记录还在「分析中」时，卡片 SHALL 显示「正在整理分析记录…」并每 8 秒重新读取。停下时刻 SHALL 按服务端的时钟算：卡片接口的作业 SHALL 带 `wrapUpWindow`（布尔），说明是否还在这 2 分钟里。超过 2 分钟、或作业在等审批时，卡片 SHALL 按普通的停下状态显示，SHALL NOT 定时读取，SHALL NOT 显示「正在整理分析记录…」；`continuable` 照常由服务端判。

#### Scenario: 收尾还没写完
- **WHEN** 作业刚停下（不到 2 分钟），卡片读到作业已「需要你处理」，分析记录还在「分析中」
- **THEN** 卡片接口 `wrapUpWindow` 为 true，卡片显示「正在整理分析记录…」并继续每 8 秒读取，读到收尾之后才出现「从失败的这一步继续」（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts`；接口见 `NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 收尾一直没写完
- **WHEN** 作业 3 分钟前停下，分析记录一直停在「分析中」（历史上卡住的记录，或收尾出错）
- **THEN** 卡片接口 `wrapUpWindow` 为 false，卡片不再定时读取、不显示「正在整理分析记录…」，照常显示「重新分析」（同上两个测试）

#### Scenario: 等审批
- **WHEN** 作业在等审批（卡片同样显示「需要你处理」）
- **THEN** 卡片接口 `wrapUpWindow` 为 false（`continue-from-failed-db.isolated.test.ts`）

### Requirement: 点了继续之后的卡片

点下「从失败的这一步继续」到新状态出现之间，卡片 SHALL 显示「正在启动…」（见 `tender/analysis-single-entry`）。请求被拒绝时，卡片 SHALL 在重新读取之后把原因写在当前状态下面，按钮恢复可点；同一张作业的状态之后变了（别人点了继续、作业跑完），这句原因 SHALL NOT 再显示，状态之后再回到原来的值也一样。继续成功后，卡片 SHALL 回到「AI 分析中」，并刷新一次下方的审阅面板；这次分析结束时，卡片 SHALL 照常通知面板刷新。

#### Scenario: 继续后跑完，面板刷新
- **WHEN** 卡片上点了继续，这次分析随后完成
- **THEN** 回到分析中时刷新一次面板，跑完再调用一次「分析结束」回调（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts`）

#### Scenario: 被拒的原因不一直留着
- **WHEN** 继续被拒、原因写在卡片上之后，别人点了继续或作业跑完；之后作业又停回原来的状态
- **THEN** 那句原因不再显示，作业停回原来的状态时也不再出现（同一测试）

### Requirement: 失败通知写明可以继续

停下时若判为可继续（按这次收尾之后的状态），而且这位收件人能用卡片发起、是组织有效成员，他那条失败通知的摘要 SHALL 以「可在项目里点「从失败的这一步继续」，或重新发起分析。」结尾；原因是 AI 账户余额不足时改为「充值后可在项目里点…」，本组织费用上限时改为「调高本组织本月 AI 费用上限后可在项目里点…」。其余收件人与不可继续时 SHALL 保持「可在项目里重新发起分析。」，继续满 2 次后 SHALL 为「已继续过 2 次，可在项目里重新发起分析。」。继续之后再次停下的那几轮，正文 SHALL 在「已停止」后写「（继续后再次停止）」。收尾之后、发通知之前若已有人点了继续，系统 SHALL NOT 再发这条失败通知。

#### Scenario: 可继续时的通知
- **WHEN** Job 第 3 步因 AI 账户余额不足停下、可继续；发起人能用卡片发起，项目负责人的账号没开通
- **THEN** 发起人那条以「充值后可在项目里点「从失败的这一步继续」，或重新发起分析。」结尾，项目负责人那条以「可在项目里重新发起分析。」结尾（`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`）

#### Scenario: 继续之后再次停下的通知
- **WHEN** Job 被继续一次后又停下；之后又继续一次、再停下
- **THEN** 两轮的正文都写「已停止（继续后再次停止）」；第 2 次停下那条以「已继续过 2 次，可在项目里重新发起分析。」结尾（同一测试）

#### Scenario: 收尾后、发通知前已有人继续
- **WHEN** 分析记录已回到「分析中」时才发这条失败通知
- **THEN** 不发（同一测试）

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
