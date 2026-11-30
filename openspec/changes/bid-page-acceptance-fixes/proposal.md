# Proposal：bid-page-acceptance-fixes（BIDPAGE-8b，整体交叉验证查出的问题）

TASKFLOW：BIDPAGE-8b（「标书与报价」页改版 BIDPAGE-1 ～ 8 都合并后、交给人验收前的整体交叉验证里查出来的问题）

## Why

八个 PR 合并后的整体交叉验证（任务书「合并授权、交叉验证与交接」最后一段）查出：新页面 ② 的「我方报价」一行与「定为我方报价」确认框会把报价的内部标题原样显示出来，专业模式建的、没起名字的报价写成「PROJECT_SUPPLY_INSTALL v1」这类英文类型码，与验收第 1 条（页面上没有英文界面词）、第 7 条（分区标题显示版本与金额）不符；另外 BIDPAGE-8 归档后，`tender/quote-margin-advice`「专业模式的毛利建议照旧」与 `tender/bid-page-chinese-ui` 对同一处（专业模式建议卡标题与建议接口的报错）的要求互相矛盾。

## What Changes

- 改 `buildOurBidLine`（`src/lib/bid-page-v2/quote-confirm/service.ts`）：「我方报价」一行的名称取库里这份报价自己的名称（`ProjectQuote.name`），交给已有的 `quoteDisplayName`；没起名字时写「{业务类型}报价 · {报价编号}」，与报价列表同一个写法，不再用 `resolveTenderBid` 里「名称没有就用标题」的那个值。确认框里「现在的我方报价是「{名称}」」与改选后「原来的「{名称}」」都取这一行的名称，随之改对。
- 补隔离库测试：专业模式建的、没起名字的供货加安装报价（标题 `PROJECT_SUPPLY_INSTALL v1`）定为我方报价后，列表接口的我方报价一行写「供货加安装报价 · {报价编号}」、不含标题；起了名字的照旧写名字。
- 规格：`tender/quote-one-step-confirm` 加一条「我方报价一行与确认框里的报价名称」；`tender/quote-margin-advice` 改「专业模式的毛利建议照旧」，写明开关开着时建议卡标题与报错按 `tender/bid-page-chinese-ui` 写中文是例外（提示词、输入、范围、返回形状、不检索都不变）。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `tender/quote-one-step-confirm`：加「我方报价一行与确认框里的报价名称」。
- `tender/quote-margin-advice`：改「专业模式的毛利建议照旧」，补开关开着时的中文显示例外。

## Impact

- 代码：`src/lib/bid-page-v2/quote-confirm/service.ts`（`buildOurBidLine` 多查一个 `name` 字段）。
- 测试：`src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts` 加一节（已在 `scripts/test-all.sh` 注册）。
- 规格：上面两份主规格的增量。
- 开关关着：`buildOurBidLine` 只被新页面的列表接口调用，接口在开关后面（开关关返回 404），开关关着时零变化。
- 零 schema；不碰 `computeQuote` / `QUOTE_ENGINE_CALC_VERSION`；不碰 muse-bridge；没有新的模型调用、队列或外发。

## Out of scope

- 交叉验证里列为「可选」或「需要人拍板」的其余各条（金额门 / 中文常量的重复实现、每次进页签先闪旧页面、验收第 5 条的验法与 `TENDER_BID_WORKSPACE_ENABLED`、`openspec/config.yaml` 第 7 条、给客户的英文报价单在没有客户行时用中文标题、工作台「下一步」卡说法等）：写进验收前报告，由 Lucas / Evan 定，本 change 不改。
- `resolveTenderBid` / `summarize` 本身（`src/lib/quote-engine/tender-bid.ts`）：它的 `name` 还给改版前的我方报价卡与专业模式用，不改。
- 报价列表的「报价合计」取快照、「我方报价」一行取实时算的数（交叉验证 1g）：口径不改。
