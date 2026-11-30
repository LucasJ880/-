# Tasks：bid-page-acceptance-fixes（BIDPAGE-8b）

## 1. 测试先行

- [ ] 1.1 `src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts` 加一节：专业模式建一份没起名字的供货加安装报价（`createEngineQuote`，`demo: "A"`，标题 `PROJECT_SUPPLY_INSTALL v1`），批准后成为我方报价，列表接口的我方报价一行名称 = 「供货加安装报价 · {报价编号}」、不含 `PROJECT_SUPPLY_INSTALL`；再建一份起了名字的、选为我方报价，一行写它自己的名字。在改动前的代码上先跑，确认第一条失败。

## 2. 实现

- [ ] 2.1 `buildOurBidLine`：同一个 `projectQuote` 查询多 select `name`，名称改为 `quoteDisplayName({ name: row?.name ?? null, quoteNumber: q.quoteNumber, quoteType: q.quoteType })`。
- [ ] 2.2 `src/components/quote-engine/__tests__/pro-mode-zh.test.tsx` 加断言：`PCC_ZH.marginAdvice(18)` 是「AI 建议毛利率：18%（仅供参考，采用才生效）」，专业模式页源码里建议卡标题在中文分支用它（钉住 `tender/quote-margin-advice` 新场景）。

## 3. 验证

- [ ] 3.1 跑 `quote-confirm-db.isolated.test.ts`、`quote-confirm.test.ts`、`quote-actions.test.tsx`、`pro-mode-zh.test.tsx`、`margin-advice.test.ts`；`openspec validate bid-page-acceptance-fixes --strict`。
- [ ] 3.2 全量门禁（与 main 基线比对失败名单）、`npm run typecheck`、`npm run lint:baseline`、注册校验。

## 4. 文档

- [ ] 4.1 TASKFLOW 登记 BIDPAGE-8b；交接 `docs/QINGYAN_BIDPAGE_HANDOFF.md` 写本 change 与验收前报告。
