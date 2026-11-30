# Design：第 ③ 步「出文件」按用途分组（BIDPAGE-7）

## Context

- **新页面 ③ 现在的样子**（`src/components/bid-page-v2/bid-page-v2.tsx`，BIDPAGE-1）：
  - 有编辑权限时原样挂改版前的 `ProjectGenerateMenu`（`src/components/project-generate/project-generate-menu.tsx`）；
  - 没有时写 `DOCUMENTS_NO_EDIT_ZH`。
  - 菜单是一个「选择生成」下拉浮层，六项：分析师备忘录、供应商询价单、内部项目分析、同事任务单、RFI 问题清单、投标文件起草。
  - 下方一张「最近 8 份」生成记录，带「已停用 / 可能过期」，每份有「打开」「下载」。
- **#544 RFQ-PDF-1 已合并**：
  - `tech_confirm`、`china_supplier_brief` 停止生成，列在 `RETIRED_PROJECT_PDF_DOC_TYPES`（`src/lib/bid-workflow/pdf-doc-types.ts`）；
  - 生成接口对这两类回 400 `DOC_TYPE_RETIRED`；
  - 仍在生成的是 `PROJECT_PDF_DOC_TYPES` 六类。
- **既有接口**：
  - `GET /api/projects/{id}/generate-pdf`：项目写权限；最近 30 份、去掉乱码时代的文件；每份带 `docType`、`version`、`stale`、`createdAt`、`fileUrl`、`blobUrl`、`title`、`metaJson`。
  - `POST` 同一地址：请求体 `{ docType }`。分析师备忘录多轮，回 `{ inProgress, statusZh }`；成功回 `{ document }`。各种失败回 `{ error, errorCode? }` 与 400 / 403 / 422 / 503 / 500。
  - `GET /api/projects/{id}/bid-draft`：项目读权限；开关开着时带 `gates`（No-Go 提醒、分析没批准）。
  - 列表里还会出现报价引擎生成的给客户报价单（`customer_quotation`，`src/lib/quote-engine/quotation-pdf.ts`），它的 `metaJson` 带合计。
- **哪些文件会写出金额**：
  - **内部项目分析**：没有分析综合时走旧的文字版，把 `ourBidPrice`、`winningBidPrice` 与价差写进文件（`generate-docs.ts`、`price-gap.ts`；BIDPAGE-1 design D5 已记下，交给本 change）。
  - **给客户的报价单**：本身就是售价。
  - **分析师备忘录**：CHAIN-2d 起只取对手价，不读我方成本与我方报价。
  - **投标文件起草**：把报价表助手里的 `pricingInputs.ourPriceCad` 交给模型，提示词第 2 条禁止写任何价格（`src/lib/tender-bid-draft/synthesize.ts`）。
  - **供应商询价单**：生成前查内部财务信息。
  - **同事任务单、澄清问题清单**：没有金额。
- **价格表导出**：
  - 在 ② 底部（`ExportBar`，`id="bid-page-export"`）；
  - 可用性 `ExportAvailability` 由 `GET /api/projects/{id}/bid-page/quotes` 给，只有看得到金额的人才会挂 `QuoteStep`；
  - 导出地址 `/api/projects/{id}/bid-page/quotes/{quoteId}/export`。
- **「下一步」那句**：`next-step.ts` 的 `RULES_NEEDING_AMOUNTS` 对看不到金额的人在五步上顺带 `NEEDS_FINANCE_ALSO_ZH`。
  - BIDPAGE-2 之后，起草询价与批准自己起草的卡改看 ① 的编辑权：`canEditSourcing`，即项目写权限 ∧ 组织在职成员，`src/lib/bid-page-v2/sourcing/amounts-gate.ts`。
  - 所以那两步的说法不再成立（BIDPAGE-2 proposal 出入 8，交接 §5 3c「打开开关前必须修」）。
- **在途轨道**：
  - RFQ-PDF-2（分支 `claude/adoring-feynman-w8btkv`，未开 PR）改 `project-generate-menu.tsx`、`generate-pdf/route.ts`、`generate-docs.ts`：生成供应商询价单成功时带回 `notices`。
  - FIX-19（#610）改了 `ProjectDocument` 的来源判定，本 change 不建 `ProjectDocument`。
  - FIX-15（#614）不碰报价与本页。

## Goals / Non-Goals

**Goals:**
- ③ 是一张按用途分三组的文件表，生成、打开、下载都在这一页。
- 生成走的请求与改版前菜单完全相同；开关关着时改版前的页面与接口不变。
- 会写出我方报价的内部项目分析与给客户的报价单，新页面只给看得到金额的人。
- 看得到金额的人在 ③ 也能按招标方价格表导出（验收 8）。
- 「下一步」顺带的那句对每个人都说对。

**Non-Goals:**
- `project-generate-menu.tsx`、`bid-tab.tsx`、`generate-pdf/route.ts`、`src/lib/projects/generate/**`、`pdf-doc-types.ts`、`bid-draft-card.tsx`、`bid-draft/route.ts`、`quotation-pdf.ts`、导出接口：一字不改。
- 生成文件的标题、文件名、正文与语言：不改。改版前菜单的英文留给 BIDPAGE-8。
- `next-step.ts` 里「已定」的结论文字、去处与其余规则：不改。
- 汇总接口的响应字段：不加，「能不能起草询价」只用来算顺带那句。

## Decisions

### D1：③ 用新页面自己的组件，不改改版前的菜单
- **做法**：
  - 新组件 `src/components/bid-page-v2/documents-step.tsx`，只在新页面 ③ 挂。
  - 纯函数与文案放 `src/lib/bid-page-v2/documents/contract.ts`（前端可用，不 import 服务端模块）。
  - 调的仍是 `GET / POST /api/projects/{id}/generate-pdf` 与 `GET /api/projects/{id}/bid-draft`。
- **否决：给 `ProjectGenerateMenu` 加「分组」属性**。
  - 菜单是浮层下拉，改成按组的行几乎重写，开关关着时的「逐字节相同」要靠属性分支守；
  - RFQ-PDF-2 正在改这个文件，按任务书要停下来问人。
- **否决：新开一个 ③ 专用接口代为生成**。
  - 要复制生成接口的停用类型、错误码映射、多轮与地址转换；
  - RFQ-PDF-2 的 `notices` 会与之分叉。

### D2：每行取哪一份、以前生成的文件放哪
- **七行**的定义（类型、组、名称、用途）写成一张常量表。
- **每行取最新一份**：同一 `docType` 里 `createdAt` 最新的一份；时间相同时取 `version` 大的。
- **以前生成的文件**：列表里不是任何一行的「最新一份」的记录，按 `createdAt` 从新到旧。
  - 名称按类型映射成中文：六类同行名；`tech_confirm`「供应商技术确认表」、`china_supplier_brief`「国内供应商简报」、`customer_quotation`「给客户的报价单」；认不出的用标题。
  - 停用的两类标「已停用」，其余 `stale` 标「可能过期」。
- **时间**：浏览器本地时间 `YYYY-MM-DD HH:mm`。组件第一次渲染是「正在读取文件列表…」，所以不会有服务端与浏览器不一致的问题。
- **下载地址**与改版前菜单同一写法：加 `download=1`，按存储地址的实际后缀给 `filename`（`.html` 或 `.pdf`），相对地址只留路径与查询。
  - 这段约 15 行在新模块里另写一份。不 export 菜单里的私有函数，因为那要改 RFQ-PDF-2 在改的文件。
  - 测试用与菜单相同的输入核对输出。
- **否决：每行展开看自己的历史版本**：七个折叠块太碎，一个总的「以前生成的文件」够用，也装得下停用的两类与给客户的报价单。
- **否决：列表没读出来时照样显示七行**：会把生成过的写成「还没生成」，点了就多一版。

### D3：生成的流程与出错说明
- **流程**与改版前菜单相同：
  - `POST { docType }`，回 `inProgress` 就再发，最多 12 次；
  - 一次只生成一份（`busy` 期间所有生成按钮不可点）；
  - 成功后重新读列表，另外调 `onChanged`，让页签刷新汇总（③ 标题那句「已生成 N 种文件」）。
  - 流程写成注入 `fetch` 的纯异步函数，测试走真实请求序列。
- **出错说明**按顺序判：
  1. 403 → `DOCUMENTS_NO_EDIT_ZH`；
  2. 说明以「先完成标书分析」开头 → 固定的「先在「招标要求」完成招标分析…」；
  3. 说明里没有 3 个以上连续英文字母（「PDF」除外）→ 原样；
  4. 其余 → 固定的兜底句。
- 门槛与 BIDPAGE-8 的英文守卫一致（连续 3 个以上英文字母）。「5 MB」「PDF」这类不算。
- **成功时的 `notices`**（RFQ-PDF-2 会加）：是一组字符串就在那一行写出，不是就不写。它先合后合，③ 都对。
- **否决：一律原样显示接口的 `error`**（改版前菜单的做法）：会把「docType 无效」、英文异常、`REVIEW_REQUIRED/APPROVED` 写到页面上。

### D4：带金额的两类文件只在新页面上按金额门显示
- **做法**：
  - `view.viewer.canViewAmounts` 为假时，「内部项目分析」一行不给按钮与时间，只写一句说明；
  - 「以前生成的文件」滤掉 `internal_analysis` 与 `customer_quotation`。
  - 门的判定就是汇总接口那一个（报价内部成本 ∧ 财务查看权，附录 C 决定 C）。
- **否决：开关开着时在生成接口与列表接口加金额门**：
  - 我方报价已经由 `GET /api/projects/{id}`（整行项目）给到每个项目读者，单封一个生成接口挡不住，反而给人「已保护」的错觉；
  - 生成接口改版前的页面、工作台与情报页签都在用；
  - RFQ-PDF-2 在改这个文件。
  - 与 BIDPAGE-1 D5 同一口径：新页面的门只决定挂不挂，旧接口的口径留给后续（交接 §4「旧接口仍给金额」）。
- **否决：给看不到金额的人生成一份去掉价差的内部项目分析**：改了生成逻辑，任务书明确不改。
- **投标文件起草不按金额门**：提示词禁止写价格，稿里的报价一节只写结构。是否要封，列给 Lucas（proposal 出入 5）。

### D5：③ 里的价格表导出用 ② 的同一份可用性
- **做法**：
  - `QuoteStep` 加可选回调 `onExportChange(state)`，列表状态变化时报给页面：读取中 / 未开通 / 出错 / 可用性；
  - `bid-page-v2.tsx` 存着，交给 ③；
  - 导出地址由 `quote-step.tsx` 导出的一个小函数拼，② 底部与 ③ 同用。
  - 看不到金额的人不挂 `QuoteStep`，③ 只写一句说明。
- **否决：③ 自己再请求一次报价列表**：同一接口多打一次；② 里定 / 退回之后两处还会不同步。
- **否决：在 ③ 再渲染一次 `ExportBar`**：页面上会有两个 `id="bid-page-export"`。

### D6：「下一步」顺带的那句按要做的事分
- **做法**：
  - `BidPageFacts` 加 `canDraftRfq`，汇总接口用 ① 的同一个判定 `canEditSourcing(access)` 算出；
  - `no_rfq_sent`、`rfq_pending_approval` 两步在 `!canDraftRfq` 时顺带 `NEEDS_EDIT_ALSO_ZH`（「这一步要有项目编辑权限的同事来做」）；
  - `replies_to_record`、`start_quote`、`quote_draft` 三步照旧在 `!canViewAmounts` 时顺带 `NEEDS_FINANCE_ALSO_ZH`。
  - 「询价等批准」对能编辑的人不顺带：谁能批由审批中心判定，面板上自己会写。
- **否决：用 `documents.canGenerate` 当「能起草」**（交接里提过）：它不看在职，已离开组织、仍是负责人的人会被当成能起草，① 却不给他按钮。
- **否决：两步干脆都不顺带**：只读成员看到「起草询价」却不知道要找谁。

### D7：开关关着时零变化怎么证
- 本 change 不改任何共用文件；
  - 共用的只有 `QuoteStep` 的可选回调，只在新页面传；
  - 汇总接口的改动在开关检查之后。
- 测试在 main 上录下改版前菜单（有编辑权限）的静态渲染 sha256，分支上比对；
- 源码断言：改版前的页签、菜单、生成接口不引用 `documents-step` / `documents/contract`；新页面不再引用 `ProjectGenerateMenu`。

### D8：文案
- **组名**：交给招标方 / 发给供应商 / 内部用。
- **七行**：

  | 名称 | 用途 |
  |---|---|
  | 投标文件起草 | 英文提交稿，附中文审阅注；交出去之前逐段核对 |
  | 澄清问题清单 | 中英对照的澄清问题，可以直接提交给招标方 |
  | 按招标方价格表导出 | 逐行报价的单价与合计，按招标方价格表的行导出 |
  | 供应商询价单 | 发给供应商的询价单，与起草询价时附上的是同一份 |
  | 分析师备忘录 | 招标事实、评标标准、市场基准与投不投的结论 |
  | 内部项目分析 | 内部看的投标分析：风险、相似项目与已确认的要点；有我方报价与中标价时写出价差 |
  | 同事任务单 | 项目里还没做完的任务：谁负责、什么时候到期 |

- **附录 A 的对照**：
  - RFI → 澄清问题（名称不再写「RFI」）；
  - Customer Quote → 给客户的报价单；
  - RFQ → 询价。
- 不再写「PDF」：文件也可能存成网页文件。
- 其余句子见规格。

## 与八条硬纪律的关系

1. **零 schema**：不涉及。只读既有表，不写新字段。
2. **出站先审批**：不涉及。生成文件不外发；供应商询价单只生成文件，发询价仍是 ① 的待批卡。
3. **不新增队列 / 定时任务**：不涉及。分析师备忘录的多轮是改版前就有的前端续点，不是新队列。
4. **脱敏**：触碰。
   - ③ 页面上不写任何金额（规格「③ 不在页面上写金额」）；
   - 内部项目分析与给客户的报价单按金额门显示（D4，只管新页面）；
   - 不经 Muse 通道。
5. **不爬登录页**：不涉及。
6. **邮箱分离**：不涉及。
7. **确定性优先**：触碰。「下一步」的改动仍是查表（D6）；不新增模型调用。分析师备忘录、投标文件起草的模型调用是既有生成逻辑，未改。
8. **测试注册**：
   - 新增 `src/lib/bid-page-v2/__tests__/documents.test.ts`、`src/components/bid-page-v2/__tests__/documents-step.test.tsx`；
   - 两份都在 `scripts/test-all.sh`、`scripts/test-ci-unit.sh` 的 BIDPAGE 那几行后面注册；
   - `scripts/check-test-registry.sh` 校验。

## 验证方式

- 纯逻辑：`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`。
- 渲染与开关关：`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`。
- 「下一步」：`npx tsx src/lib/bid-page-v2/__tests__/next-step.test.ts`。
- 汇总接口（隔离库）：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/bid-page-summary-db.isolated.test.ts`。
- 新页面挂载：`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`。
- ② 的回调：`npx tsx src/components/bid-page-v2/__tests__/quote-step.test.tsx`。
- 全量与其它：`npm test`（与 main 基线逐项比对）、`npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`scripts/check-test-registry.sh`、`openspec validate bid-page-documents-step --strict`、`next build --webpack`。
- 浏览器抽检：开关开，本机合成数据，截图进 `docs/acceptance/bidpage-7/`。
  - 三组七行；
  - 生成一份同事任务单后出现时间、版本与打开 / 下载；
  - 看不到金额的项目管理员看到内部项目分析那句；
  - 能看金额的人在 ③ 导出价格表。

## Risks / Trade-offs

- [下载地址的写法有两份] → 测试用同一组输入核对新函数与改版前菜单的输出相同；下一个改菜单的 change 可以把菜单改成用这一份。
- [金额门只在新页面上] → 写进规格（「这一门只决定新页面显示什么」）与交接；旧接口的口径与 BIDPAGE-1 D5 一样留给后续。
- [投标文件起草仍会把我方报价交给模型] → 提示词禁止写价格；列给 Lucas。
- [列表只取最近 30 份] → 与改版前一致（菜单只显示 8 份），更早的不在页面上。
- [两个标签页同时生成同一类] → 与改版前相同，服务端各记一版；页面以重新读出的列表为准。
- [③ 的价格表导出要等 ② 读完报价列表] → 读取中写「正在读取…」；② 出错时 ③ 让人去 ② 看，不另请求。

## Migration Plan

- 开关默认关：合并后页面无变化。
- 打开开关后：③ 立刻是新表，生成记录不迁移，旧的都能在「以前生成的文件」里打开。
- 回退：关开关，或 `git revert -m 1 <合并提交>`。零 schema，没有新数据要清。
