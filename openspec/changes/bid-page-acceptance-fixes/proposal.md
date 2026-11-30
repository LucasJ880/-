# Proposal：bid-page-acceptance-fixes（BIDPAGE-8b，整体交叉验证查出的问题）

TASKFLOW：BIDPAGE-8b（「标书与报价」页改版 BIDPAGE-1 ～ 8 都合并后、交给人验收前的整体交叉验证里查出来的问题）

## Why

八个 PR 合并后的整体交叉验证（任务书「合并授权、交叉验证与交接」里「整体交叉验证」一段）查出：新页面上报价没起名字、或名称被专业模式页保存成了系统拼的标题时，「我方报价」一行、确认框、改选后的说明与报价列表会显示「PROJECT_SUPPLY_INSTALL v1」这类英文类型码，与验收第 1 条（页面上没有英文界面词）不符；另外 BIDPAGE-8 归档后，`tender/quote-margin-advice`「专业模式的毛利建议照旧」与 `tender/bid-page-chinese-ui` 对专业模式建议卡标题与报错的要求互相矛盾。

## What Changes

- 改 `buildOurBidLine`（`src/lib/bid-page-v2/quote-confirm/service.ts`）：「我方报价」一行的名称取库里这份报价自己的名称（`ProjectQuote.name`），不再用 `resolveTenderBid` 里「名称没有就用标题」的那个值。
- 改 `quoteDisplayName`（`src/lib/bid-page-v2/quote-line/contract.ts`）：名称整串就是本报价业务类型的系统标题（`{quoteType} v{n}`）时按没起名字处理，写「{业务类型}报价 · {报价编号}」。专业模式读接口在名称为空时把标题当名称给页面、专业模式页保存时原样写回，所以库里的名称也会是这个标题；列表、一行、确认框、改选后的说明、编辑器标题与提交通知都经这个函数，一起改对。
- 把 `isAutoQuoteTitle` 挪进 `quote-line/contract.ts`，`zh-copy/rewrite.ts` 改为转出它（避免 `quote-line/contract` → `zh-copy/rewrite` → `zh-copy/labels` → `quote-line/contract` 的循环引用），专业模式页的用法不变。
- 加 `tender/quote-one-step-confirm` 一条要求「我方报价一行与确认框里的报价名称」。
- 改 `tender/quote-line-mode`「报价列表」：名称整串就是系统标题时也按没有名称显示。
- 改 `tender/quote-margin-advice`「专业模式的毛利建议照旧」，写明开关开着时建议卡标题与报错按 `tender/bid-page-chinese-ui` 写中文是唯一例外。
- 补测试：隔离库 `quote-confirm-db.isolated.test.ts` 三条（没起名字的、经专业模式读写接口把名称存成标题的、起了名字的）；`quote-line.test.ts` 一条单元断言；`pro-mode-zh.test.tsx` 两条（建议卡中文标题；建议接口不把开关传给模型调用）。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `tender/quote-one-step-confirm`：加「我方报价一行与确认框里的报价名称」。
- `tender/quote-margin-advice`：改「专业模式的毛利建议照旧」，补开关开着时的中文显示例外。
- `tender/quote-line-mode`：改「报价列表」，写明名称是系统标题时也按没有名称显示。

## Impact

- 代码：`src/lib/bid-page-v2/quote-confirm/service.ts`（`buildOurBidLine` 多 select 一个 `name`）、`src/lib/bid-page-v2/quote-line/contract.ts`（`isAutoQuoteTitle`、`quoteDisplayName`）、`src/lib/bid-page-v2/zh-copy/rewrite.ts`（改为转出）。
- 测试（都已在 `scripts/test-all.sh` 注册）：`src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts`、`src/lib/bid-page-v2/__tests__/quote-line.test.ts`、`src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`。
- 规格：上面三份主规格的增量。
- 开关关着：`buildOurBidLine` 与 `quoteDisplayName` 只在新页面里用（列表 / 提交接口在开关后面，开关关返回 404；页面组件只挂在开关开着才渲染的新页面里）；`isAutoQuoteTitle` 搬家不改它的结果。开关关着时零变化。
- 零 schema；不碰 `computeQuote` / `QUOTE_ENGINE_CALC_VERSION`；不碰 muse-bridge；没有新的模型调用、队列或外发。
- 合并：本 PR 是 BIDPAGE-1 ～ 8 之外的第九个 PR，不在任务书「实现者可以自行合并……授权只覆盖这八个」之内，由 Lucas / Evan 拍板合并。

## Out of scope

- 交叉验证里列为「可选」或「需要人拍板」的其余各条（金额门 / 中文常量的重复实现、每次进页签先闪旧页面、验收第 5 条的验法与 `TENDER_BID_WORKSPACE_ENABLED`、`openspec/config.yaml` 第 7 条、给客户的英文报价单在没有客户行时用中文标题、工作台「下一步」卡说法、`QUOTE_TYPE_ZH` 缺只安装 / 服务两种等）：写进验收前报告，由 Lucas / Evan 定。
- `resolveTenderBid` / `summarize`（`src/lib/quote-engine/tender-bid.ts`）与专业模式读接口的 `name: q.name ?? q.title`：改版前的我方报价卡、专业模式都用它们，改了会动开关关着的输出，不改。
- 专业模式页保存时把标题写回名称（存储照旧；只在新页面显示时认出来）。
- 报价列表的「报价合计」取快照、「我方报价」一行取实时算的数（交叉验证 1g）：口径不改。
