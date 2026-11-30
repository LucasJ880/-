## MODIFIED Requirements

### Requirement: 起草条件
系统 SHALL 在以下条件全部满足时自动起草，否则不起草并给出第一条不满足的原因：
开关为开；这次动作所属的招标分析是该项目当前有效的一份且状态为已批准；项目还没有任何询价轮次（包括已取消的）；既有入口对这个操作者显示为可以发询价（有已确认的要求、询价单不含不能发给供应商的内容、授权邮箱已连接并有发信权限）；操作者的名单里有至少一家在用且有联系邮箱的供应商（名单是常用供应商；他有生效的供应商分组时改按「有供应商分组时只认分组」）。
批准招标分析即视为要求审核完成：批准时还没有确认也没有驳回的要求 SHALL NOT 阻止起草，SHALL NOT 进入询价单；系统 SHALL 在结果与审批卡的摘要里写明询价单带了几条已确认的要求、有几条没有确认的没带上。
有已确认的供应商侧要求、但询价内容命中内部敏感词或招标身份信息时，原因 SHALL 分别是 `SENSITIVE_LEAK` 与 `IDENTITY_LEAK`，`quiet` 为 false，SHALL NOT 是 `NO_CONFIRMED_REQUIREMENTS`；`IDENTITY_LEAK` 的说明 SHALL 与询价入口的说明相同，`SENSITIVE_LEAK` 的说明 SHALL 为「要求里含有不能发给供应商的内容（如我方价格或内部备注），没有自动起草。」。
判定 SHALL 是确定性的，SHALL NOT 调用模型。

#### Scenario: 全部满足
- **WHEN** 一个项目的招标分析等待审核、有 2 条要求已确认、还没有询价轮次、操作者有 3 家就绪的常用供应商，操作者批准招标分析
- **THEN** 生成第 1 轮询价与一张待批的发询价审批卡，收件人是这 3 家（`auto-draft-db.isolated.test.ts`）

#### Scenario: 批准时还有没确认的要求
- **WHEN** 批准招标分析时，2 条要求已确认、1 条已驳回、1 条还没有确认也没有驳回
- **THEN** 照样起草；询价单正文只有已确认的 2 条；结果与卡的摘要写明「带了 2 条已确认的要求，另有 1 条没有确认的没带上」（`auto-draft-db.isolated.test.ts`）

#### Scenario: 逐条不满足
- **WHEN** 分别构造：分析未批准、分析已被新的一份取代、项目已有轮次、没有已确认的要求、询价单含不能外发的内容、授权邮箱未连接、授权邮箱缺发信权限、没有就绪的常用供应商、有分组但项目名称对不上任何一组、有分组但对上不止一组、对上的那一组里没有就绪的供应商
- **THEN** 每一种都不起草，并给出对应的原因（`npx tsx src/lib/tender-rfq/__tests__/auto-draft-pure.test.ts` 逐条覆盖）

#### Scenario: 批准之前逐条确认不起草
- **WHEN** 招标分析还在等待审核，操作者确认或驳回了一条要求
- **THEN** 不起草；之后操作者批准分析的那一次动作才起草（`auto-draft-db.isolated.test.ts`）

#### Scenario: 真实项目的询价内容命中
- **WHEN** 开关为开，招标分析已批准、还没有询价轮次、操作者有就绪的常用供应商；分别对已确认要求含采购方名称的项目与已确认要求含内部敏感词的项目判定自动起草
- **THEN** 前者 `reason` 为 `IDENTITY_LEAK`、`quiet` 为 false、`messageZh` 与这个项目询价入口的 `message` 相同、出路指向这个项目的「需求」tab；后者 `reason` 为 `SENSITIVE_LEAK`、`quiet` 为 false、`messageZh` 为「要求里含有不能发给供应商的内容（如我方价格或内部备注），没有自动起草。」、出路指向这个项目的「需求」tab；两个项目都没有新的轮次与审批卡（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-rfq/__tests__/web-entry-leak-db.isolated.test.ts`）
