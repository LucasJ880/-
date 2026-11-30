# Tasks：第 ① 步「找供应商、询价」合成一块（BIDPAGE-2）

- [x] 1. 纯逻辑：`src/lib/bid-page-v2/sourcing/contract.ts`、`copy.ts`。
  - 来源先后、在用 / 不用了、每家询价状态（design D2，含已批准正在发出、过期、拒绝、没回复）；
  - 报价单元格、排序；
  - 「起草询价」的预先勾选，「向这家询价」的不可点原因；
  - 两个写接口的请求校验：邮箱复写 `EMAIL_RE`，加对照测试；
  - 「回复截止」的几种写法、「让系统去找」结果的写法；
  - `requirementsTabCopyV2`；
  - 全部中文文案常量。
  - `src/lib/tender-intel/sourcing-suggestions.ts` 给 `loadAnalysisAndPool` 加 `export`，只加这个词。

  verify：`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts` 全过，覆盖：
  - spec `tender/bid-page-sourcing`「来源」的先后规则、「每家的询价状态」的纯函数部分、「让系统去找」的「不调用模型与搜完的写法」、「开关开着时询价说明里的「招标要求」」的「只换那四个字符」；
  - spec `tender/rfq-web-entry`「新页面里的询价抽屉」的「回复截止的几种写法」；
  - 邮箱规则与 `orderEntrySuppliers` 的 `ready` 逐例一致；
  - 源码断言：
    - `web-entry-pure.ts`、`attachment-view.ts`、`auto-draft-pure.ts` 的 sha256 与 main 相同；
    - `contract.ts`、`copy.ts` 只引能进浏览器的模块；
    - 新审计的两个槽位是对象字面量；
    - 发起搜索带 `useLlm: false`；
  - 注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`，接在 BIDPAGE-5 的行之后。

- [x] 2. 服务与三个接口：
  - `src/lib/bid-page-v2/sourcing/service.ts`、`amounts-gate.ts`、`copy-server.ts`；
  - `src/app/api/projects/[id]/bid-page/suppliers/route.ts`（GET / POST）、`…/suppliers/[supplierId]/route.ts`（PATCH）；
  - 顺序：守卫（项目读 / 写）→ 写接口要求在职成员（403）→ 开关、组织名单、招投标项目（404）→ 校验（400）→ 服务；
  - 读表按 D2，响应按白名单；
  - 添加供应商两种方式、advisory lock 去重、一个事务（D4）；
  - 改状态建卡或改卡、撞唯一键改为更新（D3）；
  - 审计对象字面量。

  verify：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts` 全过，覆盖 spec `tender/bid-page-sourcing` 这些条的接口部分：
  - 「「本项目的供应商」表的行」「来源」（含内部候选不算、别的项目的候选）「在用与不用了」「每家的询价状态」（卡的状态取法）；
  - 「报价列只给能看金额的人」「添加供应商」（三个场景）「改在用与不用了」；
  - 「让系统去找」的按钮条件、「寻源建议摘要入口」的家数；
  - 「三个接口的守卫与门」「不输出与不外发的内容」；
  - 全局出网计数不变、通知条数不变。
  注册进两个脚本。

- [x] 3. 共用的服务端：
  - 询价入口接口与 `loadRfqWebEntry`：开关开着时多给 `bidPage.hasCloseDate`，名单在排序前并进本项目在用、状态正常的供应商（D7）；
  - 出口替换（D8），都经 `copyForOrg`：
    - 入口接口；
    - 送审接口；
    - `service.ts:236` 的附件失败说明；
    - `execute.ts:91` 的发信前说明；
    - `attachment/route.ts:62` 的预览 409；
  - 入口的前端类型加 `bidPage`。
  - 三个文案常量所在的纯模块不改。

  verify（同一份隔离库测试）：
  - 开关关着时：入口整份 JSON、送审失败说明、`prepareRfqRound` 的说明（Muse `rfq` 拿的那一句）、执行器的说明（Muse `approve` 拿的那一句）都与改动前逐字相同；
  - 开关开着时写「「招标要求」」，网页与 Muse 同一句；入口有 `bidPage`，名单含排在 100 家之外的那家；
  - 覆盖 spec `tender/rfq-web-entry`「新页面开着时询价入口多给的内容」、`tender/rfq-supplier-attachment` 三条与 `tender/supplier-identity-guard` 一条的「新页面开关开着」场景、`tender/bid-page-sourcing`「开关开着时询价说明里的「招标要求」」「开关关着时零变化」的入口响应；
  - 照样全过：`web-entry-pure.test.ts`、`auto-draft-pure.test.ts`、`attachment.test.ts`、`attachment-db.isolated.test.ts`、`muse-bridge-pure.test.ts`、`tracking-notify-wiring.test.ts`（第 145–148 行 entry 路由与 `web-entry.ts` 的逐字正则）、`project-identity-deny.test.ts`、`stage-auto.test.ts`。

- [x] 4. 页面：
  - `src/components/bid-page-v2/sourcing-step.tsx`：
    - 表、空表与读表出错；
    - 添加供应商（新建 / 从库选）、让系统去找、寻源建议摘要入口（只在能看金额时，点开挂原卡片）；
    - 「起草询价」与「向这家询价」、待批卡的审批面板、抽屉实例、「进入采购工作台」；
    - 能看金额时挂询价区（新页面模式），看不到时挂那句说明；
    - 写成功后刷新表、询价区与页面汇总。
  - `rfq-web-entry-drawer.tsx`：可选的 `initialSupplierIds`、`v2Copy`。
  - `project-inquiry-section.tsx`：可选的 `bidPage`（D1）。
  - `rfq-approval-panel.tsx`：可选的 `v2Copy`。
  - `bid-page-v2.tsx`：① 改挂 `SourcingStep`，把汇总刷新传下去。
  - `entry-mode.ts`：认 `project-suppliers`。
  - 在 main 上录抽屉 / 询价区 / 审批面板不传新属性时的静态渲染 sha256，写进测试。

  verify：
  - `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx` 全过，覆盖 spec `tender/bid-page-sourcing` 的页面部分：
    - 「读表出错」「空表的写法」「报价列」「让系统去找」的按钮；
    - 「寻源建议摘要入口」的写法与条件、「从表上起草询价」的三个场景；
    - 「待批询价卡的审批面板」「第 ① 步写成功后刷新」；
    - 「看不到金额的人…」「没有编辑权限的人只读」；
    - 「开关关着时零变化」的共用组件；
  - 同一测试覆盖 `tender/rfq-web-entry`「新页面里的询价抽屉」的预先勾选与「改版前的页面照旧」，以及 `tender/bid-page`「新页面上刷新汇总」的「① 里写了以后刷新」；
  - `bid-page-v2.test.tsx`：第 179、198–229 行改认新组件，第 223 行换成新那句；加 `#project-suppliers` 展开 ① 的断言；覆盖 `tender/bid-page` 改的三条；
  - 照样全过：
    - `supplier-groups.test.ts`、`sourcing-suggestions.test.ts`；
    - `web-next-step.test.ts`、`analysis-update-note.test.tsx`、`tracking-notify-wiring.test.ts`；
    - `decision-gates.test.tsx`、`rfq-timing-settings.test.tsx`、`quote-actions.test.tsx`、`quote-step.test.tsx`；
  - 注册进两个脚本。

- [ ] 5. 门禁、开关关对比、浏览器抽检：
  - 全量门禁；
  - 开关关时，分支与 main 的标书页签 HTML 与截图对比；
  - 本地合成数据走一遍第 ① 步：空库新建供应商、从库里选、表的各种状态、看不到金额的人起草并批准自己的卡、待批与锁轮时的按钮、「回复截止」没有截标日的写法、「招标要求」文案。截图放 `docs/acceptance/bidpage-2/`。

  verify：
  - `npm test` 失败项与 main 既有失败逐项相同；
  - `npm run test:ci` PASS；`npm run lint:baseline` PASS；`npm run typecheck` 通过；
  - `bash scripts/check-test-registry.sh` OK，基线不加行；
  - `openspec validate bid-page-sourcing-step --strict` valid；
  - `git diff origin/main` 为空：`prisma/`、`vercel.json`、`src/components/project-detail/tabs/bid-tab.tsx`、三个纯模块、汇总接口、`next-step.ts`；
  - `next build --webpack` 通过；
  - 开关关：分支与 main 的页签 HTML 逐字节相同，截图逐像素一致。

- [ ] 6. 写 `docs/QINGYAN_BIDPAGE-2_REPORT.md` + 更新 TASKFLOW 状态列（BIDPAGE-2 改 `[~]`）+ 更新 `docs/QINGYAN_BIDPAGE_HANDOFF.md`。

  verify：
  - 报告含：
    - 改了什么；
    - 开工前审查、六维审查与交叉验证（意见逐条去向）；
    - 没验证到的：不确定处 3 的生产情形；
    - 要 Lucas / Evan 确认的：出入 1–9、FIX-26b 与新表报价列、「让系统去找」与自动建池的相互影响、CHAIN-2e 合并时要改 `amounts-gate.ts`；
    - 回退。
  - TASKFLOW 的 BIDPAGE-2 行是 `[~]` 并指向报告。

## Workflow follow-up

- 合并后确认生产部署（`release-drift`），归档 `bid-page-sourcing-step`（独立小 PR，至少一个子代理核对主规格与增量一致），TASKFLOW 改 `[x]`。
