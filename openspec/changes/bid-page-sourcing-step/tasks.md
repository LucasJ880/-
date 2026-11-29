# Tasks：第 ① 步「找供应商、询价」合成一块（BIDPAGE-2）

- [ ] 1. 纯逻辑：`src/lib/bid-page-v2/sourcing/contract.ts`、`copy.ts`。
  - 来源、在用 / 不用了、每家询价状态（design D2）、报价单元格的写法；
  - 「起草询价」的预先勾选（在用、未询、邮箱就绪，至多 8 家）；
  - 添加供应商与改状态的请求校验：邮箱沿用 `web-entry-pure.ts` 的 `EMAIL_RE`，不另写；
  - `requirementsTabCopyV2`；
  - 全部中文文案常量（design D9）。
  - `src/lib/tender-intel/sourcing-suggestions.ts` 给 `loadAnalysisAndPool` 加 `export`，只加这个词。

  verify：`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts` 全过，覆盖：
  - spec「来源」「每家的询价状态」「让系统去找」的「不调用模型」源码断言；
  - 「开关开着时询价说明里的「招标要求」」的「只换那四个字符」；
  - 源码断言：`contract.ts`、`copy.ts` 只引能进浏览器的模块；`web-entry-pure.ts`、`attachment-view.ts`、`auto-draft-pure.ts` 与 main 逐字相同；
  - 测试注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`，接在 BIDPAGE-5 的行之后。

- [ ] 2. 服务与三个接口：`src/lib/bid-page-v2/sourcing/service.ts`、`amounts-gate.ts`；`src/app/api/projects/[id]/bid-page/suppliers/route.ts`（GET / POST）、`…/suppliers/[supplierId]/route.ts`（PATCH）。
  - 顺序：守卫（项目读 / 写）→ 开关、组织名单、招投标项目（404）→ 校验 → 服务。
  - 读表按 D2 合并行，报价只在金额门通过时出键。
  - 添加供应商一个事务（D4）；改状态建卡或改卡（D3）；审计只记状态与原因。

  verify：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts` 全过，覆盖：
  - spec「「本项目的供应商」表的行」「在用与不用了」「报价列只给能看金额的人」「添加供应商」「改在用与不用了」「三个接口的守卫与门」「不输出与不外发的内容」「没有编辑权限的人只读」的接口部分，以及「寻源建议摘要入口」的家数；
  - 全局出网计数不变、通知条数不变；
  - 测试注册进两个脚本。

- [ ] 3. 共用的服务端：
  - 询价入口接口与 `loadRfqWebEntry`：开关开着时多给 `bidPage.hasCloseDate`，名单并进本项目在用、状态正常的供应商（D7）；
  - 出口替换（D8）：入口接口、送审接口、`prepareRfqRound` 返回的附件失败说明、`attachment-service.ts` 的执行器与预览说明，都经 `copyForOrg`。
  - 三个文案常量所在的纯模块不改。

  verify（同一份隔离库测试）：
  - 开关关着时，入口整份响应、送审失败说明、`prepareRfqRound` 的说明（Muse 拿的那一句）与 main 逐字相同；
  - 开关开着时写「「招标要求」」，Muse 与网页同一句；
  - 入口在开关开着时有 `bidPage`、名单含排在 100 家之外的那家关联供应商；
  - 照样全过：`web-entry-pure.test.ts`、`auto-draft-pure.test.ts`、`attachment.test.ts`、`attachment-db.isolated.test.ts`、`muse-bridge-pure.test.ts`。

- [ ] 4. 页面：
  - `src/components/bid-page-v2/sourcing-step.tsx`：表、添加供应商表单、让系统去找、寻源建议摘要入口（点开挂原卡片）、「起草询价」与「向这家询价」、抽屉实例、「进入采购工作台」链接；
  - `rfq-web-entry-drawer.tsx`：可选的 `initialSupplierIds`、`v2Copy`；
  - `project-inquiry-section.tsx`：可选的 `webEntryHidden`；
  - `rfq-approval-panel.tsx`：可选的 `v2Copy`；
  - `bid-page-v2.tsx`：① 改挂 `SourcingStep`，询价区只给能看金额的人并传 `webEntryHidden`，看不到金额时的说明改成新的那句，不再挂采购工作台链接卡与关联供应商卡。

  verify：
  - `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx` 全过，覆盖：
    - spec「空表」「让系统去找」的按钮与写法、「寻源建议摘要入口」的写法、「从表上起草询价」的预先勾选与不可点；
    - 「看不到金额的人在第 ① 步能做的事」「没有编辑权限的人只读」的页面部分；
    - `tender/rfq-web-entry`「新页面里的询价抽屉」；
    - 「开关关着时零变化」的共用组件不传新属性时逐字节相同；
  - `bid-page-v2.test.tsx` 改认新组件后全过：被断言的性质不变，看不到金额时没有询价轮次明细，① 那句说明与规格逐字相同；
  - 照样全过：`supplier-groups.test.ts`、`sourcing-suggestions.test.ts`、读 `project-inquiry-section.tsx` 源码的三个测试；
  - 测试注册进两个脚本。

- [ ] 5. 门禁、开关关对比、浏览器抽检：
  - 全量门禁；
  - 开关关时，分支与 main 的标书页签 HTML 与截图对比；
  - 本地合成数据走一遍第 ① 步：空库添加供应商、表的各种状态、看不到金额的人起草询价、待批卡、「回复截止」两种写法、「招标要求」文案。截图放 `docs/acceptance/bidpage-2/`。

  verify：
  - `npm test` 失败项与 main 既有失败逐项相同；`npm run test:ci` PASS；`npm run lint:baseline` PASS；`npm run typecheck` 通过；
  - `bash scripts/check-test-registry.sh` OK，基线不加行；
  - `openspec validate bid-page-sourcing-step --strict` valid；
  - `git diff origin/main -- prisma/ vercel.json src/components/project-detail/tabs/bid-tab.tsx` 为空；
  - `git diff origin/main -- src/lib/tender-rfq/web-entry-pure.ts src/lib/tender-rfq/attachment-view.ts src/lib/tender-rfq/auto-draft-pure.ts` 为空；
  - `next build --webpack` 通过；
  - 开关关：分支与 main 的页签 HTML 逐字节相同，截图逐像素一致。

- [ ] 6. 写 `docs/QINGYAN_BIDPAGE-2_REPORT.md` + 更新 TASKFLOW 状态列（BIDPAGE-2 改 `[~]`）+ 更新 `docs/QINGYAN_BIDPAGE_HANDOFF.md`。

  verify：
  - 报告含：
    - 改了什么；
    - 开工前审查、六维审查与交叉验证（意见逐条去向）；
    - 没验证到的（不确定处 3 的生产情形）；
    - 要 Lucas / Evan 确认的（出入 1–7、FIX-26b 与新表报价列的关系、CHAIN-2e 合并时要改 `amounts-gate.ts`）；
    - 回退。
  - TASKFLOW 的 BIDPAGE-2 行是 `[~]` 并指向报告。

## Workflow follow-up

- 合并后确认生产部署（`release-drift`），归档 `bid-page-sourcing-step`（独立小 PR，至少一个子代理核对主规格与增量一致），TASKFLOW 改 `[x]`。
