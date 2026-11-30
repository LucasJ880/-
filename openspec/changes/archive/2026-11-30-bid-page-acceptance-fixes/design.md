# Design：bid-page-acceptance-fixes（BIDPAGE-8b）

## Context

八个 PR 都合并后，整体交叉验证（任务书「合并授权、交叉验证与交接」里「整体交叉验证」一段，4 个独立子代理，从 main `0dcbb457` 出发）查出一条用户看得见的错误与一处规格矛盾，其余各条列为可选或需要人拍板，写进验收前报告。本 change 的六维审查又把第一条的范围找全了（审查 ①⑥）。

1. **新页面显示报价的系统标题**。专业模式建的报价、以及新页面选「供货加安装 / 长期供货协议」新建的报价（经 `createEngineQuote`），没起名字时 `name` 为空、`title` 是 `` `${quoteType} v1` ``（`src/lib/quote-engine/service.ts:161`）。两条路会把这个标题带上新页面：
   - `resolveTenderBid` 的 `summarize`（`src/lib/quote-engine/tender-bid.ts:83`）给出 `name: q.name ?? q.title`，`buildOurBidLine`（`src/lib/bid-page-v2/quote-confirm/service.ts`）把它交给 `quoteDisplayName`，后者只要名称不空就原样返回 → 「我方报价」一行写「我方报价：「PROJECT_SUPPLY_INSTALL v1」第 1 版…」。
   - 专业模式读接口（`src/app/api/projects/[id]/quote-engine/[quoteId]/route.ts:14`）同样给 `name: q.name ?? q.title`，专业模式页把它放进名称框的状态（`pricing-control-center.tsx:81`），保存时原样发回（`:96`），服务端写进 `ProjectQuote.name`（`service.ts:197`）；另起新版时名称照抄（`service.ts:350`）。专业模式的报价要填成本就得保存，所以生产上能批准的这类报价库里的名称几乎都是标题 → 报价列表（`quote-step.tsx:115`）、一行、确认框（`confirmPromptZh`，经 `otherOurBidOf`）、改选后的说明（`confirmedNoteZh`）都显示它。编辑器标题与提交通知也经 `quoteDisplayName`，但只处理新页面的逐行 / 总价报价（默认标题是中文「逐行报价」「只报总价」），只有名称恰好是系统标题时才受影响。
2. **规格矛盾**。`tender/quote-margin-advice`「专业模式的毛利建议照旧」写「开关开着也 SHALL 不变」；BIDPAGE-8 在开关开着时把专业模式建议卡标题换成中文、建议接口的报错过中文改写（`tender/bid-page-chinese-ui`），但 BIDPAGE-8 的增量没有改 `tender/quote-margin-advice`。

## Goals / Non-Goals

**Goals**：新页面上凡显示报价名称的地方都不出现系统标题，写法与报价列表一致；两份主规格不再矛盾。

**Non-Goals**：不改 `summarize` / `resolveTenderBid` 与专业模式读接口的 `name: q.name ?? q.title`（改版前的我方报价卡、专业模式页都用它们，改了会动开关关着的输出）；不改专业模式页保存写回名称的行为（存储照旧）；不处理交叉验证里其余可选项（见 proposal Out of scope）。

## Decisions

### D1 一行取库里的原始名称

`buildOurBidLine` 已经为同一份报价查了一行 `projectQuote`（取批准人、做法），在同一个 `select` 里多取 `name`，交给 `quoteDisplayName({ name: row?.name ?? null, quoteNumber, quoteType })`。查不到这一行时（理论上不会：`resolveTenderBid` 刚读到它）按没起名字写，不退回标题。

备选：给 `TenderBidQuoteSummary` 另加一个原始名称字段、由 `summarize` 一并给出——要改报价引擎的公共类型与改版前我方报价卡共用的取数，牵动面大于多 select 一个字段，不采用。

### D2 显示时认出系统标题

`quoteDisplayName` 把「名称整串就是本报价业务类型的系统标题」（`^${quoteType} v\d+$`）当没起名字。只认与本报价业务类型相同的类型码，人起的名字里含类型码但不整串相同的照旧显示。这样已经被写脏的旧数据与以后保存的都盖住，列表、一行、确认框、改选后的说明、编辑器标题、提交通知一起对齐。

判断函数 `isAutoQuoteTitle` 原在 `zh-copy/rewrite.ts`，专业模式页的名称框已经在用；`quote-line/contract.ts` 直接引它会形成 `contract` → `rewrite` → `labels`（`labels.ts` 从 `quote-line/contract` 转出 `currencyLabelZh`）→ `contract` 的循环引用，所以挪进 `quote-line/contract.ts`，`rewrite.ts` 改为转出，结果不变。

备选：在 `summarize` 或专业模式读接口里改 `name`——会改变开关关着时改版前我方报价卡与专业模式的显示，违反「开关关 = 零变化」，不采用；改专业模式页保存时不写回标题——只能管以后，库里已有的脏数据照旧出错，且动专业模式写库行为，不采用。

### D3 规格：加一条、改两条

- `tender/quote-one-step-confirm` 加「我方报价一行与确认框里的报价名称」，不改原来那条「我方报价一行」（正文已接近 500 字上限，单列一条更清楚）。场景用「自动成为我方报价」「在专业模式里选为我方报价」，与主规格里「定为我方报价」专指新页面一次定价的用法区分开。
- `tender/quote-line-mode` 改「报价列表」：把「名称是系统标题时也按没有名称显示」写进列表那条，加一个场景，原来两个场景逐字保留——否则归档后单看 `tender/quote-line-mode` 会以为名称是系统标题时原样显示（交叉验证指出）。
- `tender/quote-margin-advice` 改「专业模式的毛利建议照旧」：写明开关开着、招投标项目时建议卡标题与报错写中文是唯一例外，提示词、输入、范围、返回形状与不检索仍不变；加一个场景，并用源码断言钉住「建议接口不把开关或中文标记传给 `adviseMargin`、建议器不引开关与中文文案」。

## 验证方式

- `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts`：11c 三条（没起名字 / 经专业模式读写接口存成标题 / 起了名字）；在改动前的代码上，第一条（只有 D1 时）与第二条（只有 D1、没有 D2 时）各自失败过。
- `npx tsx src/lib/bid-page-v2/__tests__/quote-line.test.ts`：`quoteDisplayName` 的单元断言（系统标题当没起名字；类型码不同或不是整串的照旧）。
- `npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`：建议卡中文标题、建议接口与建议器不带开关；五个组件的「关投影」指纹不变。
- `npx tsx src/lib/bid-page-v2/__tests__/quote-confirm.test.ts`、`npx tsx src/components/bid-page-v2/__tests__/quote-actions.test.tsx`、`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`、`zh-copy.test.ts`、`zh-guard.test.ts`：既有断言照过。
- `openspec validate bid-page-acceptance-fixes --strict`；全量门禁（失败名单与 main 基线逐项相同）、`npm run typecheck`、`npm run lint:baseline`、`bash scripts/check-test-registry.sh`。

## 八条硬纪律

1. 零 schema：只多 select 一个已有字段。2. 出站先审批：不涉及（没有外发）。3. 不建第三套队列：不涉及。4. 脱敏：名称本来就在这一行与列表里，只给过金额门的人；本改动少给了系统标题，不多给任何字段。5. 不爬登录页：不涉及。6. 邮箱分离：不涉及。7. 确定性优先：没有模型调用。8. 测试注册：只往已注册的测试文件里加断言。

## 开关关 = 零变化

`buildOurBidLine` 只被 `listLineQuotes`（新页面报价列表接口 `GET /api/projects/{id}/bid-page/quotes`）调用；`quoteDisplayName` 只被新页面的组件（`quote-step.tsx`、`lump-sum-editor.tsx`，只挂在开关开着才渲染的新页面里）、`buildOurBidLine` 与提交接口的通知（`submitForReview`，接口经 `lineModeGate`）调用；这两个接口在开关关着时返回 404。专业模式页经 `zh-copy/rewrite` 引的 `isAutoQuoteTitle` 搬家后函数体相同，且只在中文模式分支用。改版前的页面、专业模式、工作台、Muse 不受影响。

## Risks / Trade-offs

- 已经存在、名称为空或名称就是系统标题的报价，在新页面上的叫法变成「{业务类型}报价 · {编号}」——这正是要的效果，与列表一致。
- 有人恰好把名称起成与系统标题一模一样（例如「SUPPLY_ONLY v2」），新页面上会按没起名字显示——这本身就是系统标题的写法，可以接受。
- 新页面建的、没起名字的逐行 / 总价报价，一行从「逐行报价」「只报总价」（标题）变成「只供货报价 · Q-…」（与列表一致）。

## Migration Plan

无数据迁移。合并即在开关开着的组织生效（生产开关没开，生产页面无变化）；回退：`git revert -m 1 <合并提交>`。本 PR 不在八个 PR 的自行合并授权内，由 Lucas / Evan 拍板合并。
