# Spec Delta：tender/research-branches

## MODIFIED Requirements

### Requirement: 调研树读取接口

`GET /api/projects/<id>/research-tree` 的第一步 SHALL 是不带条件地校验项目读权限，失败原样返回；项目没有组织或开关关着时 SHALL 返回 404。成功时 SHALL 返回本项目最新一棵调研树（重查树时合上它沿用的）：Job 号、状态、发起与结束时间、是不是重查树；每支的视图（短状态、理由、未查到原因、被挡的站、用量、记录）；条款与核对的视图（记录的核对状态、原因、剔除信息、显示字段）；树干结论（一句话、按币种与口径的区间、待反查、未追线索的中文名）与全树用量。金额与单价 SHALL 对项目读者可见；网址 SHALL 只给 http / https 的；SHALL NOT 返回正文与我方成本。核对视图出错 SHALL NOT 连累条款视图；其它失败 SHALL 返回 500。

#### Scenario: 开关关与无权限
- **WHEN** 开关关着读取，或不是项目成员读取（开关开或关）
- **THEN** 分别得到 404 与守卫的 403（`research-branches-db.isolated.test.ts`）

#### Scenario: 读到条款结果
- **WHEN** 一棵调研树的条款一步已完成
- **THEN** 返回里有三问与引文（同上测试）

#### Scenario: 读到核对结果
- **WHEN** 核对一步已完成、人剔除了一条
- **THEN** 返回里每条记录有状态与原因，被剔除的那条是「人工剔除」，区间按剔除后重算（`src/lib/tender-research-tree/__tests__/research-verify-db.isolated.test.ts`）

#### Scenario: 调研停下了
- **WHEN** 调研 Job 被取消、条款一步没有结果
- **THEN** 条款视图是「停下了」，不是「在查」（`research-branches-db.isolated.test.ts`）

#### Scenario: 读到每支与树干结论
- **WHEN** 一棵树跑完（或一棵重查树跑完）
- **THEN** 返回里有五支与核对的短状态、用量与记录，树干结论的一句话与全树用量；重查树里沿用的支标明沿用（`research-trunk-view-db.isolated.test.ts`）
