# Spec Delta：tender/research-tree

## MODIFIED Requirements

### Requirement: 只由人发起调研树

系统 SHALL 只经两条路发起调研树：`POST /api/projects/<id>/research-tree`（`action` 省略即 `start`；另有 `rerun_branch`），与批准分析成功之后的自动起一次。发起接口的第一步 SHALL 是不带条件地校验项目写权限，失败原样返回守卫结果；项目没有组织或开关对该组织关着时 SHALL 返回 404 且不建 Job、不发任何外部请求；成功时 SHALL 返回 `{jobId, reused, status}`。任何定时任务 SHALL NOT 发起调研树；发起服务 SHALL 只被发起接口与自动起一次的那个文件引用。

#### Scenario: 开关关着点开始调研
- **WHEN** 有写权限的人在开关关着时 POST 发起接口
- **THEN** 返回 404，库里没有新的调研 Job（`src/lib/tender-research-tree/__tests__/research-tree-start-db.isolated.test.ts`）

#### Scenario: 没有写权限
- **WHEN** 只有读权限的成员 POST 发起接口
- **THEN** 返回守卫给出的 403，不建 Job（同上测试；守卫位置另由 `src/lib/projects/__tests__/project-routes-guard.test.ts` 核对）

#### Scenario: 发起服务的引用方
- **WHEN** 扫描源码里引用发起服务的文件
- **THEN** 只有发起接口、发起服务本身与自动起一次的文件（`src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`）

### Requirement: 发起接口的错误响应

发起接口 SHALL：请求体不是 JSON 对象时返回 400「无效的请求体」；`action` 给了但不是 `"start"`、`"rerun_branch"`、`"cancel"`、`"exclude_record"`、`"restore_record"` 之一时返回 400「不支持的操作」；重新查缺 `jobId` 或给了不认识的支、剔除与恢复缺 `jobId` 或 `recordId`、停止缺 `jobId` 时返回 400；`jobId` 不是本项目的调研 Job 时返回 404；项目不是招投标项目时返回 409；别的请求正在发起同一项目、等了 2 秒仍没建好时返回 409；任务运行时没开时返回 503；AI 任务额度不够时返回 429；其它失败返回 500。错误响应 SHALL NOT 含原始错误文本。

#### Scenario: 坏请求
- **WHEN** 请求体是 `[1,2]`、坏 JSON，或 `action` 是 `"stop"` / `1`，或重新查给了不认识的支
- **THEN** 都返回 400，不建 Job（`research-tree-start-db.isolated.test.ts`、`research-trunk-view-db.isolated.test.ts`）

#### Scenario: 不是招投标项目
- **WHEN** 对销售项目发起
- **THEN** 返回 409，不建 Job（`research-tree-start-db.isolated.test.ts`）

### Requirement: 同一项目同时只有一棵在查的树

同一项目已有在查（排队中或运行中）的调研 Job（含重查树）时，再次发起或重新查 SHALL 返回那条 Job、`reused: true` 与它的状态，SHALL NOT 另建；两次并发发起 SHALL 只建出一条；同一个 `requestId` 重放 SHALL 返回同一条 Job。上一条调研 Job 已完成、失败、取消或停在「需要人工处理」时，再发起或重新查 SHALL 建新的一条。

#### Scenario: 并发双击
- **WHEN** 同一项目同时发起两次
- **THEN** 只有一条调研 Job，两次返回同一个 jobId（`research-tree-start-db.isolated.test.ts`）

#### Scenario: 上一棵停在需要人工处理
- **WHEN** 项目的上一条调研 Job 停在「需要人工处理」后再发起
- **THEN** 建出新的一条，`reused: false`（同上测试）

#### Scenario: 在查时重新查
- **WHEN** 项目有一棵在查的树时对某一支点重新查
- **THEN** 返回在查的那棵、`reused: true`，不建重查树（`research-trunk-view-db.isolated.test.ts`）

### Requirement: 图由服务端写死

整棵树的计划 SHALL 由服务端按固定顺序写出七步：① 条款、② 往期同标、③ 同类项目（初查）、第二波甲、第二波乙、核对、树干；核对依赖五支，树干依赖五支与核对。重查树的计划 SHALL 也由服务端写出：被重查的那一支、依赖它的第二波分支、核对（重查条款一支时没有）与树干，依赖只指向计划里的步骤。每步 SHALL 显式由招投标数字员工执行、不需要审批；完成条件 SHALL 只看树干的工具结果；模型 SHALL NOT 参与编图，运行中 SHALL NOT 追加步骤。

#### Scenario: 计划形状
- **WHEN** 发起一棵调研树，或重查往期同标一支
- **THEN** 整棵树恰为七步；重查往期同标为「往期同标、第二波甲、第二波乙、核对、树干」五步；规划模型调用为 0（`research-tree-pure.test.ts`、`research-trunk-view-pure.test.ts`）

### Requirement: 树干汇总只写摘要

树干 SHALL 确定性地汇总（不调模型），写进情报室 `summaryJson.researchTree`：版本、jobId、状态、起止时间、每支的键、类别、中文名、短状态、理由、查到条数、记录数、已核实条数、未查到原因与用量、条款三问的答案、核对一步的状态与已核实 / 总条数与是否换了模型、待反查、未追的线索（只有类别）、全树用量；重查树的树干 SHALL 把沿用的那几支一起汇总。它 SHALL NOT 含金额、单价、摘录、页码、正文、网址、被挡站或模型写的自由文字；待反查 SHALL NOT 收带数字、货币、@ 或域名的名字。已核实条数 SHALL 是核对当时的。没有情报室时 SHALL NOT 新建。

#### Scenario: 树干写摘要
- **WHEN** 一棵树跑完
- **THEN** `summaryJson.researchTree` 有每支状态、记录数、已核实条数与核对结果，没有网址、金额、单价、页码与摘录（`tree2-research-tree-job-db.isolated.test.ts`、`tree4-research-verify.test.ts`）

#### Scenario: 重查树的树干
- **WHEN** 重查往期同标一支的树跑完
- **THEN** 摘要里五支都在：往期同标与第二波是新的，条款与同类项目沿用上一棵（`research-trunk-view-db.isolated.test.ts`）

## ADDED Requirements

### Requirement: 重查树沿用上一棵树的结果

重新查 SHALL 建一条新的调研 Job（发起方式 `human_rerun`），元数据记沿用的那一棵（必须是本项目、本组织的调研 Job）与被重查的支。重查树里，计划之外的支 SHALL 用沿用的那一棵（及它沿用的，最多 5 层）已完成的结果：第二波的分叉、核对员的记录、树干都按「本树有的用本树的，没有的用沿用的」。沿用的结果 SHALL 只读、SHALL NOT 被改。

#### Scenario: 重查往期同标
- **WHEN** 对一棵跑完的树重查往期同标
- **THEN** 新树只跑往期同标与受它影响的第二波、核对与树干；条款与同类项目的结果沿用、没有新的请求（`research-trunk-view-db.isolated.test.ts`）

### Requirement: 停止一棵在查的树

发起接口的 `cancel` 动作 SHALL 第一步校验项目写权限，开关关 SHALL 返回 404；`jobId` SHALL 是本项目在查的调研 Job，否则 404「没有这棵在查的调研」；停止 SHALL 用运行时既有的取消函数（Job 记为已取消、在跑的那一片之后写不进），SHALL NOT 碰一键分析的 Job、分析记录或项目状态。

#### Scenario: 停止
- **WHEN** 有写权限的人停止一棵在查的树
- **THEN** 这条调研 Job 是已取消，一键分析的 Job 与分析记录不变，项目可以再发起（`research-trunk-view-db.isolated.test.ts`）

### Requirement: 批准分析后自动起一次

批准分析成功（不是重复批准）之后，若开关对该组织开着、项目是招投标项目，系统 SHALL 自动起一棵调研树（发起方式 `requirements_confirmed`，请求号由这次分析的编号定，同一次分析 SHALL 只起一次；已有在查的树时复用）。自动起出错（额度不够、运行时没开、读库出错）SHALL NOT 影响批准的结果与响应；开关关时 SHALL NOT 读库、SHALL NOT 建 Job。

#### Scenario: 批准两次
- **WHEN** 同一次分析批准成功、再重复批准一次
- **THEN** 只有一条 `requirements_confirmed` 的调研 Job，批准的响应与没有本功能时相同（`research-trunk-view-db.isolated.test.ts`）

#### Scenario: 开关关
- **WHEN** 开关关着批准分析
- **THEN** 没有调研 Job（同上测试）
