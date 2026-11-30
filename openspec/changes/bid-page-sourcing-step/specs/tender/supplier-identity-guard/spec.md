## MODIFIED Requirements

### Requirement: 询价入口、送审与自动起草的说明
询价内容命中时：
- 询价入口 SHALL 给出不可发原因 `identity_leak`，说明为「询价内容含招标身份信息（命中：{类别}·{位置}），本轮整单不发。」，出路为「去「需求」检查」。
- 网页送审 SHALL 返回 422、`errorCode: "IDENTITY_LEAK"`；命中在发起人填写的栏目时说明以「你填的{栏目}里含招标身份信息」开头、没有出路链接，其余同入口的说明与出路。
- 自动起草 SHALL 不起草，原因码 `IDENTITY_LEAK`，`quiet` 为 false，说明与出路同入口。
- Muse `rfq` 意图 SHALL 返回 `VALIDATION_FAILED`，说明同入口。
说明 SHALL NOT 含错误码与命中的原文。新页面开关对本组织开着时，入口与网页送审的出路 SHALL 写「去「招标要求」检查」；自动起草的出路照旧。

#### Scenario: 入口与自动起草的文案
- **WHEN** 一条已确认要求 `R-07` 含采购方名称，分别读询价入口状态、判定自动起草
- **THEN** 入口 `reason` 为 `identity_leak`，说明为「询价内容含招标身份信息（命中：采购方名称·要求 R-07），本轮整单不发。」；自动起草 `reason` 为 `IDENTITY_LEAK`、`quiet` 为 false、说明相同（`npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts`；`npx tsx src/lib/tender-rfq/__tests__/auto-draft-pure.test.ts`）

#### Scenario: 新页面开关开着
- **WHEN** 新页面开关对本组织开着，同一条含采购方名称的要求，网页「生成并送审」
- **THEN** 返回 422、`errorCode: "IDENTITY_LEAK"`，说明与开关关着时相同，出路为「去「招标要求」检查」；开关关着时出路仍是「去「需求」检查」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）
