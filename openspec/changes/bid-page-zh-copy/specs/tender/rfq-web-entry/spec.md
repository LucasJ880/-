# Spec Delta：tender/rfq-web-entry

## ADDED Requirements

### Requirement: 新页面上撞锁的出路
新页面开关对本组织开着时，网页生成并送审撞上轮次锁（`ROUND_LOCKED`），看不到询价轮次的人（不能看金额，新页面上没有轮次那一块）得到的出路 SHALL NOT 带指向轮次区的链接，那句说明 SHALL 照写；看得到金额的人照旧带「查看询价轮次」链接。开关关着（含组织不在名单里）时 SHALL 与改动前逐字相同，且 SHALL NOT 为此读库。抽屉组件本身 SHALL NOT 因此改变。

#### Scenario: 撞锁
- **WHEN** 项目最近一轮刚发出；开关关时项目管理员（没有财务查看权）送审；开关开时项目管理员与项目负责人各送审一次
- **THEN** 开关关：带「查看询价轮次」链接；开关开：项目管理员那次说明相同、没有链接，项目负责人那次照旧带链接（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`）
