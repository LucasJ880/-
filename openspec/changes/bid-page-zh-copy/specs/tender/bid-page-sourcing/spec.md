# Spec Delta：tender/bid-page-sourcing

## MODIFIED Requirements

### Requirement: 开关开着时询价说明里的「招标要求」
新页面开关对本组织开着时，询价相关说明里的「「需求」」SHALL 写成「「招标要求」」，覆盖：询价入口的说明与出路；生成并送审失败的说明与出路；送审时询价单附件失败的说明（网页与 Muse 同一句）；批准后发信前附件命中身份的说明（网页、审批中心与 Muse 同一句）；附件预览的拒绝说明；新页面里审批面板的提前说明。招标要求页签上的自动起草失败说明与出路、审批中心里审批面板的提前说明 SHALL NOT 因此改变。开关关着时这些说明 SHALL 与改动前逐字相同。只有带书名号的「「需求」」SHALL 被替换。开关开着时，网页询价入口的提醒里「投标决定是不投（No-Go…）」SHALL 写成「投标决定是不投（…）」、「问供应商要价」SHALL 写成「起草询价」，SHALL NOT 出现「No-Go」；Muse 的提醒 SHALL NOT 因此改变。

#### Scenario: 开与关
- **WHEN** 要求未确认时读询价入口、生成并送审、Muse 发询价遇到询价单超过 5 MB、执行时附件命中身份，各在开关开与关时做一次
- **THEN** 开着时说明与出路写「「招标要求」」，网页与 Muse 同一句；关着时与改动前逐字相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 只换那四个字符
- **WHEN** 说明里有「「需求」」也有不带书名号的「需求」
- **THEN** 只换带书名号的那处（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

#### Scenario: 询价入口的不投提醒
- **WHEN** 情报室决定是不投，开关开与关时分别读网页询价入口
- **THEN** 开着时提醒是「投标决定是不投（2026年11月10日定的）：照常可以询价，请确认是否还要起草询价」，没有「No-Go」；关着时与改动前逐字相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`；改写：`npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts`）
