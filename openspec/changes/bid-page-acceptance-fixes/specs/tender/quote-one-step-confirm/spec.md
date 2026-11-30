# Spec Delta：tender/quote-one-step-confirm

## ADDED Requirements

### Requirement: 我方报价一行与确认框里的报价名称
「我方报价」一行里的「{名称}」SHALL 与报价列表同一个写法：这份报价起了名字时写名字；没起名字时写「{业务类型}报价 · {报价编号}」（业务类型按只供货 / 供货加安装 / 长期供货协议写中文）。SHALL NOT 显示报价的内部标题（专业模式建的报价没起名字时，内部标题是「PROJECT_SUPPLY_INSTALL v1」这类英文类型码）。「定为我方报价」确认框里「现在的我方报价是「{名称}」」与改选成功后「原来的「{名称}」」SHALL 用同一个名称。

#### Scenario: 专业模式建的、没起名字的报价
- **WHEN** 专业模式建一份没起名字的供货加安装报价（内部标题「PROJECT_SUPPLY_INSTALL v1」，报价编号 Q-…），批准后定为我方报价，读新页面的报价列表接口
- **THEN** 我方报价一行的名称是「供货加安装报价 · {报价编号}」，不含「PROJECT_SUPPLY_INSTALL」；同一项目另一份起了名字的报价定为我方报价后，名称是它自己的名字（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts`）
