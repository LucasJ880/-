# Tasks：bid-page-acceptance-fixes（BIDPAGE-8b）

## 1. 测试先行

- [x] 1.1 `quote-confirm-db.isolated.test.ts` 加 11c：专业模式建一份没起名字的供货加安装报价（`createEngineQuote`，`demo: "A"`），批准后自动成为我方报价，列表接口的我方报价一行名称 = 「供货加安装报价 · {报价编号}」、不含 `PROJECT_SUPPLY_INSTALL`，金额 / 币种 / 做法照旧；再在专业模式里把一份起了名字的选为我方报价，一行写它自己的名字。verify：改动前的代码上第一条失败，改后通过。
- [x] 1.2 11c 补一条：经专业模式读接口读出、按专业模式页写法原样保存（库里名称 = 系统标题）后批准，一行与列表（`quoteDisplayName`）都写「供货加安装报价 · {报价编号}」；`quote-line.test.ts` 补 `quoteDisplayName` 单元断言。verify：没有 2.2 时这一条失败，加上后通过。

## 2. 实现

- [x] 2.1 `buildOurBidLine`：同一个 `projectQuote` 查询多 select `name`，名称改为 `quoteDisplayName({ name: row?.name ?? null, … })`。verify：1.1 第一条从红转绿。
- [x] 2.2 `quoteDisplayName` 把整串等于本报价业务类型系统标题的名称当没起名字；`isAutoQuoteTitle` 挪进 `quote-line/contract.ts`，`zh-copy/rewrite.ts` 改为转出。verify：1.2 从红转绿；`pro-mode-zh.test.tsx` 关投影指纹不变。
- [x] 2.3 `pro-mode-zh.test.tsx` 加断言：建议卡中文标题；建议接口不把开关或中文标记传给 `adviseMargin`、建议器不引开关与 zh-copy。verify：`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx` 全过。

## 3. 验证

- [x] 3.1 跑 design「验证方式」列的测试与 `openspec validate bid-page-acceptance-fixes --strict`。verify：全过。
- [x] 3.2 全量门禁、`npm run typecheck`、`npm run lint:baseline`、`bash scripts/check-test-registry.sh`。verify：失败名单与 main 基线逐项相同，其余全过。

## 4. 收尾

- [x] 4.1 写 `docs/QINGYAN_BIDPAGE-8b_REPORT.md` + 更新 TASKFLOW 状态列（BIDPAGE-8b）。verify：报告写清改了什么、怎么验证、多维审查意见去向、合并由谁拍板；TASKFLOW 引用的文件都存在。
