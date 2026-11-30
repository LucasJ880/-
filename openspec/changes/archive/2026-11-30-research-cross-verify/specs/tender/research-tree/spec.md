# Spec Delta：tender/research-tree

## MODIFIED Requirements

### Requirement: 图由服务端写死

调研 Job 的计划 SHALL 由服务端按固定顺序写出七步：① 条款、② 往期同标、③ 同类项目（初查）、第二波甲「同类项目（补查）」、第二波乙「同类项目（放宽条件）」、核对、树干；核对依赖五支，树干依赖五支与核对；每步 SHALL 显式由招投标数字员工执行、不需要审批、只产生机器分析记录；完成条件 SHALL 只看树干的工具结果。模型 SHALL NOT 参与编图，运行中 SHALL NOT 追加步骤；在途的六步旧 Job 照旧跑完。

#### Scenario: 计划形状
- **WHEN** 发起一棵调研树
- **THEN** 计划恰为上述七步、依赖关系固定、规划模型调用为 0（`src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`；落库后的计划见 `research-tree-start-db.isolated.test.ts`）

### Requirement: 发起接口的错误响应

发起接口 SHALL：请求体不是 JSON 对象时返回 400「无效的请求体」；`action` 给了但不是 `"start"`、`"exclude_record"`、`"restore_record"` 之一时返回 400「不支持的操作」；剔除与恢复缺 `jobId` 或 `recordId` 时返回 400；项目不是招投标项目时返回 409；别的请求正在发起同一项目、等了 2 秒仍没建好时返回 409「正在开始调研，请稍后再看」；任务运行时没开时返回 503；AI 任务额度不够时返回 429；其它失败返回 500「开始调研失败，请稍后重试」。错误响应 SHALL NOT 含原始错误文本。

#### Scenario: 坏请求
- **WHEN** 请求体是 `[1,2]`、坏 JSON，或 `action` 是 `"cancel"` / `1`
- **THEN** 都返回 400，不建 Job（`research-tree-start-db.isolated.test.ts`）

#### Scenario: 不是招投标项目
- **WHEN** 对销售项目发起
- **THEN** 返回 409，不建 Job（同上测试）

### Requirement: 交接单 research-handoff/v1

每一支完成时 SHALL 在步骤业务输出 `researchHandoff` 里交一张 `research-handoff/v1`（另有摘要 `researchSummary`）：`branchKey`、`kind`、`labelZh`、`status`（found / none / blocked / limit / unavailable / not_needed / flag_off）、`statusZh`（短标签：查到 N 条 / 写明了 N 项 / 都未写明 / 没查到 / 被挡 / 到上限 / 未接通 / 无需追查 / 未开启；授标支 N 为记录数）、`reasonZh`、`found[]`、`records[]`、`clauses`（别的支为 null）、`notFound[]`（没有 / 未接通 / 被挡 / 到上限 + 中文句）、`suggestedBranches[]`、`usage`（含用过的模型 `models`）、`blockedSites[]`（站与原因句）、`rejectedFacts`。核对一步的交单见 tender/research-verify。

#### Scenario: 交单字段
- **WHEN** 一支跑完
- **THEN** 业务输出里有字段齐全的交接单，用量里有用过的模型（`tree2-research-branch.test.ts`、`tree3-research-branches.test.ts`、`src/lib/web-reader/__tests__/tree4-research-verify.test.ts`）

#### Scenario: 只有零散事实
- **WHEN** 同类项目一支只收下了采购方名，凑不成记录
- **THEN** 状态「没查到」，原因句写只收下了零散的事实（`tree3-research-branches.test.ts`）

#### Scenario: 旧单
- **WHEN** 读到没有 records / clauses / models 的旧交接单
- **THEN** 缺的按空处理，不报错（没有 records 的见 `research-tree-pure.test.ts`）

### Requirement: 树干汇总只写摘要

树干 SHALL 确定性地汇总（不调模型），写进情报室 `summaryJson.researchTree`：版本、jobId、状态、起止时间、每支的键、类别、中文名、短状态、理由、查到条数、记录数、已核实条数、未查到原因与用量、条款三问的答案、核对一步的状态与已核实 / 总条数与是否换了模型、待反查、未追的线索（只有类别）、全树用量。它 SHALL NOT 含金额、单价、摘录、页码、正文、网址、被挡站或模型写的自由文字；待反查 SHALL NOT 收带数字、货币、@ 或域名的名字。已核实条数 SHALL 是核对当时的（之后的人工剔除以读取接口为准）。没有情报室时 SHALL NOT 新建，树干结果 `researchTrunk` 写明没写入。

#### Scenario: 树干写摘要
- **WHEN** 一棵树跑完
- **THEN** `summaryJson.researchTree` 有每支状态、记录数、已核实条数与核对结果，没有网址、金额、单价、页码与摘录，情报室别的键不变（`tree2-research-tree-job-db.isolated.test.ts`、`tree4-research-verify.test.ts`）

### Requirement: 跨处理切片续跑不多花额度

一支 SHALL 能跨多个处理切片：快到截止时 SHALL 让出（模型交回的搜索或读页来不及做的，记下待下一片先执行，不再为它请求模型）。每一次模型请求、搜索与读页 SHALL 在发出前先记一条审计，续跑时 SHALL 从审计恢复已用次数、可读网址、已读网址与被挡站；写不进去时 SHALL NOT 发出请求。各分支之间同一网址在一棵树内 SHALL 只请求一次；核对一步 SHALL 另开读页分支键重读记录的网址（每棵树最多 12 次，见 tender/research-verify）。已交单的支再执行 SHALL 原样交回、不发请求。

#### Scenario: 让出后接着做
- **WHEN** 一支在第一片里让出
- **THEN** 第二片接着做，全支用量与一片做完相同（`tree2-research-branch.test.ts`）

#### Scenario: 读页途中崩了
- **WHEN** 读完一页、结果还没记上就出错
- **THEN** 续跑时这一页算读过一次、不再请求（同上测试；核对员见 `tree4-research-verify.test.ts`）

### Requirement: 调研游标审计

每一支与核对一步的进度 SHALL 记在审计 `research.branch_step`（targetType `research_job`、targetId 为 jobId、记在发起人名下），每行一种：模型请求、模型决定（含实际用的模型；条款员记整份结论，核对员记答案、用的模型与是否换成）、搜索发出、搜索结果、联邦数据结果（最多 10 行）、读页发出、读页结果、核对重读发出、核对重查发出、核对结果（每条记录的结果与每项 ≤200 字的原文段）、被拦、交单。审计 SHALL NOT 含网页正文、搜索摘要、标书正文、被外发闸拦下的词与网址或不在本支可读网址里的网址（代码拼的联邦数据查询网址除外）；摘录与行 SHALL 不超过 200 字。

#### Scenario: 被拦的不记
- **WHEN** 模型提出的搜索词被外发闸拦下
- **THEN** 那一轮的审计只记「被拦」，没有搜索词（`tree2-research-branch.test.ts`）

#### Scenario: 核对员不存正文
- **WHEN** 核对员重读了几页
- **THEN** 游标里只有结果与 ≤200 字的原文段，没有正文（`tree4-research-verify.test.ts`）

### Requirement: 开关关时零变化

开关对组织关着时：发起、读取、剔除与恢复 SHALL 返回 404（没有权限的人照样得到守卫的结果）；执行到调研工具（含核对）时 SHALL 先判开关，SHALL NOT 发任何搜索、读页、数据接口或模型请求，SHALL NOT 读库、写审计或情报室，只交「未开启」；招标要求页的条款卡片 SHALL NOT 渲染；一键分析的计划、工具面与结果，情报页签，任何定时任务 SHALL 与没有本功能时一致。

#### Scenario: 开关关着执行分支
- **WHEN** 开关关着时执行一支、核对或一整条调研 Job
- **THEN** 搜索、读页、数据接口、模型调用都是 0，整库只有运行时自己的表变化（`tree2-research-branch.test.ts`、`tree2-research-tree-job-db.isolated.test.ts`、`tree4-research-verify.test.ts`）

#### Scenario: 开关关着打开招标要求页
- **WHEN** 开关关着读取接口
- **THEN** 返回 404，卡片什么都不渲染（`research-branches-db.isolated.test.ts`、`src/components/tender-analysis/__tests__/research-clauses-card.test.tsx`）

#### Scenario: 开关关着剔除
- **WHEN** 开关关着请求剔除一条记录
- **THEN** 返回 404，没有审计行（`research-verify-db.isolated.test.ts`）
