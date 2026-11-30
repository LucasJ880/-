# Tasks：新页面全中文 + 英文守卫（BIDPAGE-8）

- [x] 1. 中文文案基础：`src/lib/bid-page-v2/zh-copy/`。
  - `labels.ts`：计算方式、定价方式、成本类别、报价状态、业务类型的中文表（design D3）；
  - `templates.ts`：模板行英文原说明 → 中文说明；`src/lib/quote-engine/templates.ts` 三个函数加可选 `{ zh }`（D4）；
  - `rewrite.ts`：No-Go 改写（从 BIDPAGE-7 的 `bidDraftGatesZh` 挪来共用）、「问供应商要价」→「起草询价」、几句已知英文报错 → 中文；
  - `server.ts`：`resolveProModeZh(projectId)`（D1）、出口替换的服务端包装（D6）；
  - `pro-mode.ts`：专业模式五块的中文文案常量（与任务 2 一起填）。

  verify：`npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts` 全过：中文表齐全且无英文界面词、原表与模板默认输出与 main 相同、模板中文版逐项只差说明、改写函数的几种输入；注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。

- [x] 2. 专业模式五块的中文模式（D2）：`pricing-control-center.tsx`、`cost-import-panel.tsx`、`customer-quote-builder.tsx`、`tender-our-bid.tsx` 的 `TenderBidPanel`、`award-project-panel.tsx` 加可选 `zh`；`page.tsx` 判定后传入；成本明细每行的中文类别名（D5）；给客户的报价单预览里客户看的部分照旧英文。

  verify：`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx` 全过：不传 `zh` 时各展示部分的静态渲染与 main 上录下的 sha256 相同；传 `zh` 时没有附录 A 左列的写法、预览表头仍是英文；`page.tsx` 在开关没设时不读库（源码断言）；专业模式组件的既有测试照过。

- [x] 3. 服务端出口（D6）：
  - 新页面新建专业模式报价传 `templateZh`；
  - 专业模式接口的英文报错（标记中标、送审长期供货协议、状态、冻结、导入、AI 建议）在开关开着时写中文；分析与「由内部成本生成草稿」的说明写中文；
  - 项目页「下一步」卡在开关开着时把「问供应商要价」写成「起草询价」；
  - 网页询价入口的「No-Go」在开关开着时改写，Muse 不变。

  verify：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts` 全过：开关开 / 关两种下新建报价的说明、报错、「下一步」卡、询价入口；开关关时与改动前逐字相同；`resolveProModeZh` 的三种判定与开关没设时不读库。注册同上。

- [x] 4. 新页面的两处收尾：
  - 撞锁出路：送审接口的出口在开关开着、看的人不能看金额时去掉指向轮次区的链接（D7；抽屉不改，「（可不填）」留到 RFQ-PDF-2 合并后）；
  - 旧版报价单进「更多」：汇总多给 `viewer.hasLegacyQuotes`（D8）。

  verify：`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`（「更多」里的旧版报价单、② 下面不再挂）、`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`（照过）；撞锁与 `hasLegacyQuotes` 在 `zh-copy-db.isolated.test.ts`。

- [x] 5. 英文守卫（D9）：`src/lib/bid-page-v2/__tests__/zh-guard.test.ts`，白名单表写明来源；收窄 BIDPAGE-6 那句规格（规格增量，测试不变）。

  verify：`npx tsx src/lib/bid-page-v2/__tests__/zh-guard.test.ts` 全过；在临时副本里往新页面一句文案写进「Pricing Method」与「No-Go」各一次，守卫失败并指出文件与那一句。注册同上。

- [x] 6. 门禁与开关关：
  - `npm test`：失败名单与 main 基线逐项相同；
  - `npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`scripts/check-test-registry.sh`；
  - `openspec validate bid-page-zh-copy --strict` 与归档预演；
  - `next build --webpack`；
  - 开关关：main 与分支的专业模式页、改版前标书页签 HTML 与截图逐字节相同（合成数据）。

  verify：命令输出与对比结果写进报告 §3。

- [x] 7. 浏览器抽检（开关开，本机合成数据），截图进 `docs/acceptance/bidpage-8/`：新页面三步、专业模式页（报价测算、导入成本、给客户的报价单、我方报价、中标与建项目预算）、「更多」里的旧版报价单、询价入口的不投提醒；页面文字里找不到附录 A 左列的写法。

  verify：截图在该目录，报告 §3 列出每张对应哪一步。

- [x] 8. 写 `docs/QINGYAN_BIDPAGE-8_REPORT.md` + 更新 TASKFLOW 状态列（BIDPAGE-8 → `[~]`）+ 更新 `docs/QINGYAN_BIDPAGE_HANDOFF.md`（BIDPAGE-7 归档 #623、BIDPAGE-8 进度）。

  verify：`git diff --stat` 含这三个文件；报告写明出入、审查意见去向与没验证到的地方。

## Workflow follow-up

- 多维审查（六个维度 + 交叉验证）→ 开 PR → 合并 → release-drift 确认部署 → `/opsx:archive bid-page-zh-copy --yes`（独立小 PR）→ 整体交叉验证与验收前报告、`docs/QINGYAN_TENDER_FLOW_HANDOFF.md` 索引。
