# Tasks：第 ③ 步「出文件」按用途分组（BIDPAGE-7）

- [x] 1. 纯逻辑与文案：`src/lib/bid-page-v2/documents/contract.ts`、`amount-risk.ts`。
  - 七行常量表（类型、组、名称、用途）与组的先后（design D2、D8）；
  - 每行取最新一份、「以前生成的文件」的分拣与中文名称、金额门的过滤（D4）；
  - 时间写法、下载地址（与改版前菜单同一写法，D2）；
  - 出错说明的判定（D3：放行的错误码、几句已知说明的固定句）、`notices` 与网页回落的提醒、起草提醒的改写；
  - 以前做法生成、可能带金额的判定（D10）；
  - 生成流程：注入 `fetch` 的异步函数，最多 12 次（D3）。

  verify：`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 全过，覆盖 spec `tender/bid-page-documents`：
  - 「每一行写名称、用途与上次生成时间」的挑最新与时间写法；
  - 「每一行的按钮」的下载地址（与菜单同一组输入同一输出）；
  - 「生成照旧走既有接口」的两个场景（请求序列、请求体只有 `docType`、发满 12 次）；
  - 「没生成成功时说明原因」「生成成功时带回的提醒」；
  - 「以前生成的文件」的分拣与标记、「以前的做法生成、可能带金额的文件」的判定与截止时间；
  - 换一个时区写本地时间；
  - 源码断言：`contract.ts` 只引能进浏览器的模块。

  注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`，接在 BIDPAGE-2 的行之后。

- [x] 2. 组件与 ③ 的列表接口：`src/components/bid-page-v2/documents-step.tsx`；`src/lib/bid-page-v2/documents/service.ts` + `src/app/api/projects/[id]/bid-page/documents/route.ts`（D9、D10）。
  - 三组七行；每行名称、用途、时间、按钮；
  - 投标文件起草挂 `BidDraftGateNotes`；
  - 内部项目分析与价格表导出两行的金额门、以前做法的那一版只能重新生成；
  - 看得到金额、不能编辑的人只有价格表导出那一行（`PriceExportOnly`）；
  - 「以前生成的文件」折叠块；
  - 读取中、出错与重试；
  - 生成中的不可点与那一行的说明。
  - 测试用的 `initial` 属性：首屏带文件列表、起草提醒、正在生成的类型与那一行的说明。

  verify：`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx` 全过，覆盖 spec `tender/bid-page-documents` 各条的渲染场景，以及「③ 不在页面上写金额」「开关关着时改版前的页面不变」：
  - 改版前菜单的静态渲染 sha256 是在 main 上录下的；
  - 源码断言改版前的页签、菜单、生成接口不引新模块。

  `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts` 全过，覆盖「③ 的文件列表接口」「带金额的文件只给看得到金额的人」「以前的做法生成、可能带金额的文件」的接口部分。

  注册同上。

- [x] 3. 挂到新页面：
  - `bid-page-v2.tsx` 的 ③ 改挂 `DocumentsStep`，去掉 `ProjectGenerateMenu` 的引用；
  - ③ 生成成功后刷新汇总，算自己开合过；没有编辑权限、看得到金额时挂 `PriceExportOnly`；
  - `quote-step.tsx` 加可选 `onExportChange` 与导出地址函数，② 底部改用它（D5）；
  - 页面把 ② 报来的可用性交给 ③。

  verify：
  - `npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`：spec `tender/bid-page-documents`「第 ③ 步按用途分三组」的源码断言，原有 ③ 那几条照过；
  - `npx tsx src/components/bid-page-v2/__tests__/quote-step.test.tsx`：② 把可用性交给 ③、② 底部的导出地址不变。

- [x] 4. 「下一步」顺带那句（D6）：
  - `next-step.ts` 拆成三种顺带（编辑、审批人、财务），`BidPageFacts` 加 `canDraftRfq`；
  - 汇总里「已生成 N 种文件」看不到金额时不计两类；
  - `service.ts` 的 `BidPageAccess` 加同名项；
  - `bid-page-summary/route.ts` 用 `canEditSourcing(access)` 算；
  - 改 `next-step.test.ts`、`quote-line.test.ts`、`bid-page-v2.test.tsx` 里构造事实的地方。

  verify：
  - `npx tsx src/lib/bid-page-v2/__tests__/next-step.test.ts`：spec `tender/bid-page`「「下一步」是确定性的查表」的「看不到金额的人要做的事」「不能在 ① 编辑的人要做的事」；
  - `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/bid-page-summary-db.isolated.test.ts`：「没有财务查看权的项目管理员起草询价」三种身份，spec `tender/bid-page-documents`「③ 标题那句只数看得到的种类」。

- [x] 5. 门禁与开关关：
  - `npm test`：失败名单与 main 基线逐项相同；
  - `npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`scripts/check-test-registry.sh`；
  - `openspec validate bid-page-documents-step --strict`，并预演归档：主规格 strict 全过；
  - `next build --webpack`；
  - 开关关：分支与 main 的「标书与报价」页签 HTML、截图逐字节相同（合成项目）。

  verify：上面的命令输出与截图对比结果写进报告 §3。

- [x] 6. 浏览器抽检（开关开，本机合成数据，不点「批准并发送」），截图进 `docs/acceptance/bidpage-7/`：
  - 三组七行；
  - 生成一份同事任务单后有时间、版本、打开 / 下载，「以前生成的文件」出现上一版；
  - 没有财务查看权的项目管理员：内部项目分析那句、价格表那句、「下一步」起草询价没有顺带那句；
  - 能看金额的负责人：在 ③ 导出价格表。

  verify：截图文件在该目录，报告 §3 列出每张对应哪一步。

- [x] 7. 写 `docs/QINGYAN_BIDPAGE-7_REPORT.md` + 更新 TASKFLOW 状态列（BIDPAGE-7 → `[~]`）+ 更新 `docs/QINGYAN_BIDPAGE_HANDOFF.md`（BIDPAGE-2 归档 #613、BIDPAGE-7 进度、出入 5 列给 Lucas）。

  verify：`git diff --stat` 含这三个文件；报告写明出入、审查意见去向与没验证到的地方。

## Workflow follow-up

- 多维审查（六个维度 + 交叉验证）→ 开 PR → 合并 → release-drift 确认部署 → `/opsx:archive bid-page-documents-step --yes`（独立小 PR）。
