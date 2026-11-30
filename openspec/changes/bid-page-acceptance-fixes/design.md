# Design：bid-page-acceptance-fixes（BIDPAGE-8b）

## Context

八个 PR 都合并后，整体交叉验证（任务书「合并授权、交叉验证与交接」最后一段，4 个独立子代理，从 main `0dcbb457` 出发）查出一条用户看得见的错误与一处规格矛盾，其余各条列为可选或需要人拍板，写进验收前报告。

1. **「我方报价」一行显示内部标题**。`resolveTenderBid` 的 `summarize`（`src/lib/quote-engine/tender-bid.ts:83`）给出的 `name` 是 `q.name ?? q.title`；`buildOurBidLine`（`src/lib/bid-page-v2/quote-confirm/service.ts:359`）把它交给 `quoteDisplayName`，后者只要名称不空就原样返回。专业模式建的报价、以及新页面选「供货加安装 / 长期供货协议」新建的报价（经 `createEngineQuote`，名称为空）标题是 `` `${quoteType} v1` ``，于是一行写成「我方报价：「PROJECT_SUPPLY_INSTALL v1」第 1 版…」。确认框（`otherOurBidOf` → `confirmDialogLines`）与改选后的说明都取这一行的名称，跟着错。报价列表本身用 `quoteDisplayName({ name: q.name, … })`（库里的原始名称），写「供货加安装报价 · Q-…」，所以同一份报价两处叫法不同。
2. **规格矛盾**。`tender/quote-margin-advice`「专业模式的毛利建议照旧」写「开关开着也 SHALL 不变」；BIDPAGE-8 在开关开着时把专业模式建议卡标题换成中文、建议接口的报错过中文改写（`tender/bid-page-chinese-ui`「专业模式报价页按组织开关写中文」「专业模式页的报错写中文」），但 BIDPAGE-8 的增量没有改 `tender/quote-margin-advice`。

## Goals / Non-Goals

**Goals**：一行与确认框的名称与报价列表同一个写法、不显示内部标题；两份主规格不再矛盾。

**Non-Goals**：不改 `summarize` / `resolveTenderBid`（改版前的我方报价卡、专业模式、`candidates` 都用它的 `name`，改了会动开关关着的输出）；不处理交叉验证里其余可选项（见 proposal Out of scope）。

## Decisions

### D1 在 `buildOurBidLine` 里取库里的原始名称

`buildOurBidLine` 已经为同一份报价查了一行 `projectQuote`（取批准人、做法），在同一个 `select` 里多取 `name`，交给 `quoteDisplayName({ name: row?.name ?? null, quoteNumber, quoteType })`。查不到这一行时（理论上不会：`resolveTenderBid` 刚读到它）按没起名字写，不退回内部标题。

备选：在 `summarize` 里把 `name` 改成只取 `q.name`——会改变开关关着时改版前我方报价卡与专业模式的显示，违反「开关关 = 零变化」，不采用。

### D2 规格：加一条、改一条

- `tender/quote-one-step-confirm` 加「我方报价一行与确认框里的报价名称」，不改原来那条「我方报价一行」（正文已接近 500 字上限，单列一条更清楚）。
- `tender/quote-margin-advice` 改「专业模式的毛利建议照旧」：写明开关开着、招投标项目时建议卡标题与报错按 `tender/bid-page-chinese-ui` 写中文是唯一例外，提示词、输入、范围、返回形状与不检索仍不变；加一个场景，引用已有的测试并补一条断言（见 tasks 2.2）。

## 八条硬纪律

1. 零 schema：只多 select 一个已有字段。2. 出站先审批：不涉及（没有外发）。3. 不建第三套队列：不涉及。4. 脱敏：名称本来就在这一行里，只给过金额门的人；本改动不多给任何字段。5. 不爬登录页：不涉及。6. 邮箱分离：不涉及。7. 确定性优先：没有模型调用。8. 测试注册：只往已注册的 `quote-confirm-db.isolated.test.ts`、`pro-mode-zh.test.tsx` 里加断言。

## 开关关 = 零变化

`buildOurBidLine` 只被 `listLineModeQuotes`（新页面报价列表接口 `GET /api/projects/{id}/bid-page/quotes`）调用；该接口经 `lineModeGate`，开关关着时返回 404。改版前的页面、专业模式、工作台不调它。规格改动只是把已有行为写准。

## Risks / Trade-offs

- 已经存在、名称为空的我方报价，在新页面上的叫法从内部标题变成「{业务类型}报价 · {编号}」——这正是要的效果，与列表一致。
- 只读一份报价的名称，不多一次查询。

## Migration Plan

无数据迁移。合并即在开关开着的组织生效（生产开关没开，生产页面无变化）；回退：`git revert -m 1 <合并提交>`。
