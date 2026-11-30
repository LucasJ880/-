# Spec Delta：tender/quote-line-mode

## MODIFIED Requirements

### Requirement: 报价列表
报价列表（`GET /api/projects/{id}/bid-page/quotes`）SHALL 返回每份报价的名称、编号、版本、状态、做法（逐行、只报总价或专业模式）、币种、报价合计、是否我方报价、专业模式地址，以及能否编辑、可用价格表行数、能否导出（不能时的原因）；金额 SHALL 按每份报价自己的币种写。逐行报价与总价报价 SHALL 能在 ② 里直接打开。报价没有名称、或名称整串就是本报价业务类型的系统标题（「PROJECT_SUPPLY_INSTALL v1」这类，专业模式页保存时会写进名称）时 SHALL 显示业务类型加报价编号，SHALL NOT 显示系统标题。

#### Scenario: 列表内容
- **WHEN** 渲染一份逐行报价、一份总价报价与一份美元的供货加安装报价
- **THEN** 三份都列出做法（逐行报价 / 只报总价 / 专业模式）、版本、状态、报价合计（美元那份写美元）与我方报价标记；点开总价报价显示总价构成表（`npx tsx src/components/bid-page-v2/__tests__/quote-step.test.tsx`）

#### Scenario: 报价显示名
- **WHEN** 一份报价没有名称、编号 Q-1、是供货加安装
- **THEN** 显示「供货加安装报价 · Q-1」；有名称的显示名称（`npx tsx src/lib/bid-page-v2/__tests__/quote-line.test.ts`）

#### Scenario: 名称是系统标题
- **WHEN** 一份供货加安装报价的名称是「PROJECT_SUPPLY_INSTALL v1」（专业模式页保存时写进去的），编号 Q-1；另一份的名称是「PROJECT_SUPPLY_INSTALL v1 合成」
- **THEN** 前者显示「供货加安装报价 · Q-1」，后者原样显示名称（`npx tsx src/lib/bid-page-v2/__tests__/quote-line.test.ts`；`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts`）
