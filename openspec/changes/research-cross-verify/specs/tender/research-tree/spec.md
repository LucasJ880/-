# Spec Delta：tender/research-tree

## MODIFIED Requirements

### Requirement: 图由服务端写死

调研 Job 的计划 SHALL 由服务端按固定顺序写出七步：① 条款、② 往期同标、③ 同类项目（初查）、第二波甲「同类项目（补查）」、第二波乙「同类项目（放宽条件）」、核对、树干；核对依赖五支，树干依赖五支与核对；每步 SHALL 显式由招投标数字员工执行、不需要审批、只产生机器分析记录；完成条件 SHALL 只看树干的工具结果。模型 SHALL NOT 参与编图，运行中 SHALL NOT 追加步骤；在途的六步旧 Job 照旧跑完。

#### Scenario: 计划形状
- **WHEN** 发起一棵调研树
- **THEN** 计划恰为上述七步、依赖关系固定、规划模型调用为 0（`src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`；落库后的计划见 `research-tree-start-db.isolated.test.ts`）

### Requirement: 发起接口的错误响应

发起接口 SHALL：请求体不是 JSON 对象时返回 400「无效的请求体」；`action` 给了但不是 `"start"`、`"exclude_record"`、`"restore_record"` 之一时返回 400「不支持的操作」；剔除与恢复缺 `jobId` 或 `recordId` 时返回 400；项目不是招投标项目时返回 409；别的请求正在发起同一项目、等了 2 秒仍没建好时返回 409「正在开始调研，请稍后再看」；任务运行时没开时返回 503；AI 任务额度不够时返回 429；其它失败返回 500。错误响应 SHALL NOT 含原始错误文本。

#### Scenario: 坏请求
- **WHEN** 请求体是 `[1,2]`、坏 JSON，或 `action` 是 `"cancel"` / `1`
- **THEN** 都返回 400，不建 Job（`research-tree-start-db.isolated.test.ts`）

#### Scenario: 不是招投标项目
- **WHEN** 对销售项目发起
- **THEN** 返回 409，不建 Job（同上测试）

### Requirement: 交接单 research-handoff/v1

每一支完成时 SHALL 在步骤业务输出 `researchHandoff` 里交一张 `research-handoff/v1`（另有摘要 `researchSummary`）：`branchKey`、`kind`、`labelZh`、`status`（found / none / blocked / limit / unavailable / not_needed / flag_off）、`statusZh`、`reasonZh`、`found[]`、`records[]`、`clauses`（别的支为 null）、`notFound[]`（没有 / 未接通 / 被挡 / 到上限 + 中文句）、`suggestedBranches[]`、`usage`（含用过的模型 `models`）、`blockedSites[]`、`rejectedFacts`。核对一步 SHALL 交 `research-verify/v1`：每条记录的状态与原因、用的模型、是否换成功、用量。没有 records / clauses / models 的旧单按空处理。

#### Scenario: 交单字段
- **WHEN** 一支跑完
- **THEN** 业务输出里有字段齐全的交接单，用量里有用过的模型（`tree2-research-branch.test.ts`、`tree3-research-branches.test.ts`、`src/lib/web-reader/__tests__/tree4-research-verify.test.ts`）

### Requirement: 树干汇总只写摘要

树干 SHALL 确定性地汇总（不调模型），写进情报室 `summaryJson.researchTree`：版本、jobId、状态、起止时间、每支的键、类别、中文名、短状态、理由、查到条数、记录数、已核实条数、未查到原因与用量、条款三问的答案、核对一步的状态与已核实 / 总条数与是否换了模型、待反查、未追的线索（只有类别）、全树用量。它 SHALL NOT 含金额、单价、摘录、页码、正文、网址、被挡站或模型写的自由文字；待反查 SHALL NOT 收带数字、货币、@ 或域名的名字。没有情报室时 SHALL NOT 新建。

#### Scenario: 树干写摘要
- **WHEN** 一棵树跑完
- **THEN** `summaryJson.researchTree` 有每支状态、记录数、已核实条数与核对结果，没有网址、金额、单价、页码与摘录（`tree2-research-tree-job-db.isolated.test.ts`、`tree4-research-verify.test.ts`）

### Requirement: 开关关时零变化

开关对组织关着时：发起、读取、剔除与恢复 SHALL 返回 404（没有权限的人照样得到守卫的结果）；执行到调研工具（含核对）时 SHALL 先判开关，SHALL NOT 发任何搜索、读页、数据接口或模型请求，SHALL NOT 读库、写审计或情报室，只交「未开启」；招标要求页的条款卡片 SHALL NOT 渲染；一键分析的计划、工具面与结果，情报页签，任何定时任务 SHALL 与没有本功能时一致。

#### Scenario: 开关关着执行分支
- **WHEN** 开关关着时执行一支、核对或一整条调研 Job
- **THEN** 搜索、读页、数据接口、模型调用都是 0，整库只有运行时自己的表变化（`tree2-research-tree-job-db.isolated.test.ts`、`tree4-research-verify.test.ts`）

#### Scenario: 开关关着剔除
- **WHEN** 开关关着请求剔除一条记录
- **THEN** 返回 404，没有审计行（`research-verify-db.isolated.test.ts`）
