## MODIFIED Requirements

### Requirement: 发起前的入口状态
`GET /api/projects/{id}/tender-rfq/entry` SHALL 在不创建任何询价轮次、询价项或审批卡的前提下返回 `state: { enabled, reason, message, action?, warnings }`，并按以下优先级给出第一个命中的不可发原因：`pending_approval`（已有待批的询价发送卡）、`recently_sent`（轮次锁期内已发出）、`no_confirmed_requirements`、`sensitive_leak`、`identity_leak`（询价内容含招标身份信息，见 `tender/supplier-identity-guard`）、`sender_not_connected`（授权邮箱未连接 Gmail）、`sender_no_compose_scope`、`no_ready_suppliers`（没有一家在用且有联系邮箱的供应商）。
`no_confirmed_requirements` SHALL 只在项目当前可用的分析里没有一条已确认且面向供应商的要求（与询价单收入行项的规则相同）时给出。有这样的要求时，询价内容命中内部敏感词 SHALL 给出 `sensitive_leak`，命中招标身份信息 SHALL 给出 `identity_leak`，SHALL NOT 说成没有已确认的要求。可发时说明里的已确认要求条数 SHALL 等于询价单的行项数。给出 `sensitive_leak` 或 `identity_leak` 时，`state`（说明、出路与提醒）SHALL NOT 含命中的原文。

#### Scenario: 不可发原因按优先级判定
- **WHEN** 项目同时存在待批发送卡且授权邮箱未连接
- **THEN** `state.enabled` 为 false、`reason` 为 `pending_approval`；`npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts` 覆盖八种原因的优先级与可发态

#### Scenario: 身份信息排在内部敏感词之后
- **WHEN** 询价内容同时含内部敏感词与采购方名称，且授权邮箱未连接
- **THEN** `reason` 为 `sensitive_leak`；去掉内部敏感词后 `reason` 为 `identity_leak`（同一测试）

#### Scenario: 查询不产生副作用
- **WHEN** 连续调用两次 entry
- **THEN** 项目的询价轮次数与审批卡数不变（实现只做读与内存中的 RFQ 预构建）

#### Scenario: 真实项目的要求含采购方名称
- **WHEN** 项目采购方为 `City of Ottawa`，当前可用分析里两条已确认的供应商侧要求，其中 `R-002` 原文为 `Deliver to the City of Ottawa warehouse.`，经入口路由读这个项目
- **THEN** `state.enabled` 为 false、`reason` 为 `identity_leak`，`message` 为「询价内容含招标身份信息（命中：采购方名称·要求 R-002），本轮整单不发。」，出路为「去「需求」检查」并指向这个项目的「需求」tab；整个响应不含 `City of Ottawa`；调用前后轮次数与审批卡数不变；选一家在用且有邮箱的供应商、不填补充栏目网页送审，返回 422、`errorCode` 为 `IDENTITY_LEAK`，说明与出路与入口相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-rfq/__tests__/web-entry-leak-db.isolated.test.ts`）

#### Scenario: 真实项目的要求含内部敏感词
- **WHEN** 一条已确认的供应商侧要求原文含「底价」，经入口路由读这个项目
- **THEN** `reason` 为 `sensitive_leak`，`message` 为「要求里含有不能发给供应商的内容（如我方价格或内部备注），本轮整单不发。」，出路为「去「需求」检查」；同一条要求再含采购方名称时 `reason` 仍为 `sensitive_leak`（同一测试）

#### Scenario: 我方抬头含内部敏感词
- **WHEN** 组织的发件抬头含内部敏感词（如 `Budget`），项目有已确认的供应商侧要求且都没有命中，经入口路由读这个项目
- **THEN** `reason` 为 `sensitive_leak`；选一家在用且有邮箱的供应商网页送审，返回 422、`errorCode` 为 `SENSITIVE_LEAK`（同一测试）

#### Scenario: 命中排在授权邮箱之前
- **WHEN** 授权邮箱改成一个没有连接 Gmail 的地址，分别读要求含采购方名称的项目与没有命中的项目
- **THEN** 前者 `reason` 仍为 `identity_leak`，后者为 `sender_not_connected`（同一测试）

#### Scenario: 已确认的要求都不面向供应商
- **WHEN** 项目只有已确认的投保类与提交类要求（其中一条写着采购方名称），或要求都还没有确认，经入口路由读这个项目
- **THEN** `reason` 为 `no_confirmed_requirements`，说明为「还没有已确认的要求，询价单会是空的。」，出路为「去「需求」确认要求」（同一测试）

#### Scenario: 没有命中的项目照常可发
- **WHEN** 两条已确认的供应商侧要求、一条已确认的投保类要求都没有命中，授权邮箱已连接，有在用且有邮箱的供应商
- **THEN** `state.enabled` 为 true，`message` 写「已确认要求 2 条」；`preview.confirmedRequirementCount` 为 2、`preview.excludedCount` 为 1（同一测试）
