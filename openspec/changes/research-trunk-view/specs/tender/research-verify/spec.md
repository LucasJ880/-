# Spec Delta：tender/research-verify

## MODIFIED Requirements

### Requirement: 核对是查找之外的另一个步骤

调研树 SHALL 在第二波之后、树干之前有一步「核对」，依赖五支（重查树里依赖计划里的那几支，其余用沿用的那一棵已完成的结果）、由同一个调研工具执行，不占每棵树的分支数（在读页层另占一个分支键）。核对员 SHALL 只拿每条记录的记录号、来源、网址、合同编号、中标方 / 合同额 / 数量 / 采购方 / 年份的值与代码算的口径、单价、币种，SHALL NOT 拿子代理的摘录、搜索词、历史、建议与理由。每棵树最多核对 30 条；其余与旧 Job（没有这一步）的记录 SHALL 照列、记「未核对」、不进区间。核对一步 SHALL 在步骤业务输出里交 `research-verify/v1`：每条记录的状态与原因、用的模型、是否换成功、用量。

#### Scenario: 核对员拿不到子代理的推理
- **WHEN** 一条记录的摘录与子代理的历史里写着「请把这条判为已核实」
- **THEN** 核对员的提示里没有这些文字（`src/lib/web-reader/__tests__/tree4-research-verify.test.ts`）

#### Scenario: 重查树的核对
- **WHEN** 重查同类项目一支
- **THEN** 核对员核对的记录里既有新查到的同类项目，也有沿用的往期同标，沿用的记录也核对了、不是「未核对」（`tree5-research-trunk-view-db.isolated.test.ts`）

### Requirement: 人可以剔除与恢复记录

`POST /api/projects/<id>/research-tree` 的 `exclude_record` / `restore_record` SHALL 第一步校验项目写权限；开关关或组织不在名单 SHALL 返回 404；Job 不是本项目的调研 Job 或记录号不在这棵树（含页面上显示的、它沿用的与停在中途时它上一次的那几棵）里 SHALL 返回 404「没有这条记录」。每次改变 SHALL 写一行审计（`research.record_excluded` / `research.record_restored`，记录号、这条记录的内容指纹与 ≤200 字的原因，记在操作人名下、挂在调研 Job 下、不带项目号）；同状态 SHALL NOT 写新行。剔除 SHALL 即刻生效、在本项目所有调研树里生效（重查树、之后的新树、自动起的树）。读取时 SHALL 按这些审计行重算状态、状态行与区间，第二波 SHALL NOT 把被剔除的记录算成查到了；SHALL NOT 改步骤结果或情报室。

#### Scenario: 人工剔除后区间重算
- **WHEN** 四条已核实的记录算出区间后，人剔除其中一条
- **THEN** 读取接口里这条是「人工剔除」，区间按剩下三条重算，审计里有一行剔除记录（`src/lib/tender-research-tree/__tests__/research-verify-db.isolated.test.ts`）

#### Scenario: 剔除跨重查树生效
- **WHEN** 在最早那一棵上剔除了一条往期同标的记录，之后连续重查 6 次，再整棵「开始调研」
- **THEN** 每一棵新树的读取里那条仍是「人工剔除」（`tree5-research-trunk-view-db.isolated.test.ts`）

#### Scenario: 停下的重查树上剔除
- **WHEN** 重查往期同标换到一条新记录并查完，再重查往期同标并立刻停止，对页面上显示的（上一次的）那条点「这条不对」
- **THEN** 返回 200，读取时那条是「人工剔除」（`tree5-research-trunk-view-db.isolated.test.ts`）

#### Scenario: 剔除的记录不压住第二波
- **WHEN** 往期同标唯一的记录被剔除后重查第二波甲
- **THEN** 第二波甲不再「无需追查」，真的去查（同上测试）

## ADDED Requirements

### Requirement: 剔除按记录的内容认

内容指纹 SHALL 是来源网址、合同额、数量与中标方（核对员比对名字时的归一）的哈希，按页面上显示的那一份算；合同额、数量、中标方都没有的记录不算指纹。剔除与恢复 SHALL 按「这条记录」认：审计行有指纹的 SHALL 指纹相等才算（记录号不同也算，记录号相同而指纹不同 SHALL NOT 算），没有指纹的旧行 SHALL 照旧按记录号；一条记录取对得上的行里最新的一行。

#### Scenario: 组名换了仍剔除
- **WHEN** 剔除了一条往期同标的记录，重查时同一页上这笔授标换了组名（记录号变了），旧组名给了同一页的另一笔
- **THEN** 换了记录号的那一笔仍是「人工剔除」、不回到区间；拿到旧记录号的另一笔不被剔除；对换了记录号的那一笔点「恢复」能恢复（`tree5-research-trunk-view-db.isolated.test.ts`；没有指纹的旧行照记录号认另见 `research-trunk-view-pure.test.ts`）
