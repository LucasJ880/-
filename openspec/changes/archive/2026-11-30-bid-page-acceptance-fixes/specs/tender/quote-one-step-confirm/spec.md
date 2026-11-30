# Spec Delta：tender/quote-one-step-confirm

## ADDED Requirements

### Requirement: 我方报价一行与确认框里的报价名称
「我方报价」一行里的「{名称}」SHALL 与报价列表用同一个写法：报价起了名字时写名字；没起名字、或名称整串就是本报价业务类型的系统标题（「PROJECT_SUPPLY_INSTALL v1」这类英文类型码 + 版本，专业模式页保存时会把它写进名称）时，写「{业务类型}报价 · {报价编号}」（业务类型按只供货 / 供货加安装 / 长期供货协议写中文；报价编号是系统编号，原样显示）。SHALL NOT 显示系统标题。确认框里「现在的我方报价是「{名称}」」与改选成功后「原来的「{名称}」」SHALL 用这一行的名称。

#### Scenario: 没起名字的专业模式报价
- **WHEN** 专业模式建一份没起名字的供货加安装报价（系统标题「PROJECT_SUPPLY_INSTALL v1」），批准后它是唯一一份已批准的报价、自动成为我方报价，读新页面的报价列表接口
- **THEN** 我方报价一行的名称是「供货加安装报价 · {报价编号}」，不含「PROJECT_SUPPLY_INSTALL」；税前报价、币种与做法与改动前相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts`）

#### Scenario: 名称被专业模式页保存成系统标题
- **WHEN** 同样一份报价先经专业模式读接口读出、再按专业模式页的写法原样保存（库里的名称变成「PROJECT_SUPPLY_INSTALL v1」），批准后成为我方报价
- **THEN** 我方报价一行与报价列表都写「供货加安装报价 · {报价编号}」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts`；`npx tsx src/lib/bid-page-v2/__tests__/quote-line.test.ts`）

#### Scenario: 起了名字的报价
- **WHEN** 同一项目另一份名为「合成命名报价」的报价在专业模式里选为我方报价
- **THEN** 我方报价一行的名称是「合成命名报价」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts`）
