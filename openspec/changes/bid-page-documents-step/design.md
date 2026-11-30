# Design：第 ③ 步「出文件」按用途分组（BIDPAGE-7）

## Context

- **新页面 ③ 现在的样子**（`src/components/bid-page-v2/bid-page-v2.tsx`，BIDPAGE-1）：
  - 有编辑权限时原样挂改版前的 `ProjectGenerateMenu`（`src/components/project-generate/project-generate-menu.tsx`）；没有时写 `DOCUMENTS_NO_EDIT_ZH`。
  - 菜单是一个「选择生成」下拉浮层，六项：分析师备忘录、供应商询价单、内部项目分析、同事任务单、RFI 问题清单、投标文件起草。下方一张「最近 8 份」生成记录，带「已停用 / 可能过期」，每份有「打开」「下载」。
- **#544 RFQ-PDF-1 已合并**：`tech_confirm`、`china_supplier_brief` 停止生成（`RETIRED_PROJECT_PDF_DOC_TYPES`，`src/lib/bid-workflow/pdf-doc-types.ts`），生成接口对这两类回 400 `DOC_TYPE_RETIRED`；仍在生成的是 `PROJECT_PDF_DOC_TYPES` 六类。
- **既有接口**：
  - `GET /api/projects/{id}/generate-pdf`：项目写权限；最近 30 份、去掉乱码时代的文件（`legacy-doc-filter.ts`：没有渲染方式的 `.pdf` 与网页回落件）；每份整行返回，含 `metaJson`。
  - `POST` 同一地址：请求体 `{ docType }`。分析师备忘录多轮，回 `{ inProgress, statusZh }`；成功回 `{ document }`；各种失败回 `{ error, errorCode? }` 与 400 / 403 / 422 / 503 / 500。
  - `GET /api/projects/{id}/bid-draft`：项目读权限；开关开着时带 `gates`（投标决定是不投、分析没批准）。
  - 列表里还会出现报价引擎生成的给客户报价单（`customer_quotation`，`src/lib/quote-engine/quotation-pdf.ts`），它的 `metaJson` 带合计。
  - 标了过期（`stale`）的来源有两个：同一类生成新版时旧版都被标过期；项目里传了新文件时全部标过期（`markGeneratedDocsStale`）。
- **哪些文件会写出金额**（审查 ①④ ③ 逐类读了代码）：
  - **内部项目分析**：有分析综合时是「内部投标决策备忘录」，不写价格；没有时走旧文字版，写 `ourBidPrice`、`winningBidPrice` 与价差，项目上下文摘录里也可能有我方报价（`generate-docs.ts`、`price-gap.ts`、`project-ai-context.ts`）。
  - **给客户的报价单**：本身就是售价。
  - **分析师备忘录（v2）**：只读招标文件包与公开检索，写检索来的市场价（品名、厂商、价格），不读我方成本与我方报价。
  - **投标文件起草**：把报价表助手里的 `pricingInputs.ourPriceCad`、我方历史中标金额交给模型；提示词第 2 条禁止写任何价格，但没有价格方面的后处理检查（`src/lib/tender-bid-draft/`）。
  - **供应商询价单（RFQ-PDF-1 起）**：不读项目上下文，生成前查内部财务信息。
  - **同事任务单、澄清问题清单（CHAIN-2d 起）**：没有金额。
  - **以前的做法生成的旧文件**（审查 ③1）：分析师备忘录 v1 有「我方报价引擎快照：售价、全成本、利润」；CHAIN-4b（#522）之前的询价单文字版与技术确认表拼了项目上下文摘录（开头就是预估金额、我方报价、中标价）；CHAIN-2d（#538）之前的澄清问题清单与投标文件起草用过带我方成本、目标毛利的旧版策略备忘。
- **价格表导出**：在 ② 底部（`ExportBar`，`id="bid-page-export"`）；可用性 `ExportAvailability` 由 `GET /api/projects/{id}/bid-page/quotes` 给，只有看得到金额的人才会挂 `QuoteStep`；导出接口 `/api/projects/{id}/bid-page/quotes/{quoteId}/export` 的门是内部成本权限 ∧ 财务查看权，不要求项目写权限。
- **「下一步」那句**：`next-step.ts` 的 `RULES_NEEDING_AMOUNTS` 对看不到金额的人在五步上顺带 `NEEDS_FINANCE_ALSO_ZH`。BIDPAGE-2 之后，添加供应商、起草询价、批准自己起草的卡改看 ① 的编辑权（`canEditSourcing`：项目写权限 ∧ 组织在职成员，`src/lib/bid-page-v2/sourcing/amounts-gate.ts`），所以那几步的说法不再成立（BIDPAGE-2 proposal 出入 8，交接 §5 3c「打开开关前必须修」）。
- **在途轨道**：
  - RFQ-PDF-2（分支 `claude/adoring-feynman-w8btkv`，未开 PR）改 `project-generate-menu.tsx`、`generate-pdf/route.ts`、`generate-docs.ts`：生成供应商询价单成功时在响应顶层带回 `notices: string[]`。
  - FIX-19（#610）改了 `ProjectDocument` 的来源判定，本 change 不建 `ProjectDocument`。
  - TREE-6（#617）、FIX-15（#614）不碰报价与本页。

## Goals / Non-Goals

**Goals:**
- ③ 是一张按用途分三组的文件表，生成、打开、下载都在这一页；生成走的请求与改版前菜单完全相同。
- ③ 自己读的列表不漏掉任何一类的最新一份，也不把带金额的文件给看不到金额的人。
- 看得到金额的人在 ③ 也能按招标方价格表导出（验收 8），不论能不能编辑。
- 「下一步」在添加供应商、起草询价、询价等批准三步上顺带的那句对每类人都说对（BIDPAGE-2 出入 8）。
- 开关关着时改版前的页面与接口不变。

**Non-Goals:**
- `project-generate-menu.tsx`、`bid-tab.tsx`、`generate-pdf/route.ts`、`src/lib/projects/generate/**`、`pdf-doc-types.ts`、`bid-draft-card.tsx`、`bid-draft/route.ts`、`tender-decision-gates/gates.ts`、`quotation-pdf.ts`、导出接口：一字不改。
- 生成文件的标题、正文与语言：不改。生成文件里的英文栏目名留给 BIDPAGE-8。
- `next-step.ts` 里「已定」的结论文字、去处与其余规则；录报价、做报价三步只看金额的口径：不改。
- 汇总接口的响应字段：不加，「能不能在 ① 编辑」只用来算顺带那句。

## Decisions

### D1：③ 用新页面自己的组件，不改改版前的菜单
- **做法**：新组件 `src/components/bid-page-v2/documents-step.tsx`，只在新页面 ③ 挂；纯函数与文案放 `src/lib/bid-page-v2/documents/contract.ts`（前端可用，只引两个没有引用的纯模块与一个类型）。生成仍调 `POST /api/projects/{id}/generate-pdf`，起草提醒读 `GET /api/projects/{id}/bid-draft`。
- **否决：给 `ProjectGenerateMenu` 加「分组」属性**：菜单是浮层下拉，改成按组的行几乎重写，开关关着时的「逐字节相同」要靠属性分支守；RFQ-PDF-2 正在改这个文件，按任务书要停下来问人。
- **否决：新开一个 ③ 专用接口代为生成**：要复制生成接口的停用类型、错误码映射、多轮与地址转换；RFQ-PDF-2 的 `notices` 会与之分叉。

### D2：每行取哪一份、以前生成的文件放哪
- **七行**的定义（类型、组、名称、用途）写成一张常量表。
- **每行取最新一份**：③ 的文件列表（D9）里同一 `docType` 的 `createdAt` 最新的一份；时间相同时取 `version` 大的。
- **以前生成的文件**：列表里不是任何一行的「最新一份」的记录，按 `createdAt` 从新到旧。
  - 名称按类型映射成中文：六类同行名；`tech_confirm`「供应商技术确认表」、`china_supplier_brief`「国内供应商简报」、`customer_quotation`「给客户的报价单」（序号写「第 N 份」：它是本项目第几份报价单文件，不是报价的版本）；认不出的用标题。
  - 标记：以前做法、看的人打不开的「只给负责人和财务查看」（D10）；停用两类「已停用」；六类的旧版本「旧版」（生成新版时旧版都会被标过期，写「可能过期」会误导）；其余标了过期的「可能过期」。
- **最新一份过期**：写「可能过期（之后项目里传过新文件）」。
- **时间**：浏览器本地时间 `YYYY-MM-DD HH:mm`。组件第一次渲染是「正在读取文件列表…」，不会有服务端与浏览器不一致的问题。
- **下载地址**与改版前菜单同一写法（加 `download=1`，按存储地址的实际后缀给 `filename`，相对地址只留路径与查询）；这段约 15 行在新模块里另写一份（不 export 菜单里的私有函数：那要改 RFQ-PDF-2 在改的文件），测试从菜单源码里取出原函数，用同一组输入核对输出。文件名改用中文名加第几版，与那一行对得上（标题里有「RFI」「Quotation」）。
- **否决：每行展开看自己的历史版本**：七个折叠块太碎，一个总的「以前生成的文件」够用，也装得下停用的两类与给客户的报价单。
- **否决：列表没读出来时照样显示七行**：会把生成过的写成「还没生成」，点了就多一版。

### D3：生成的流程与出错说明
- **流程**与改版前菜单相同：`POST { docType }`，回 `inProgress` 就再发，最多 12 次；一次只生成一份（`busy` 期间所有生成按钮不可点）；成功后重读列表与起草提醒（与菜单一样），另外调 `onChanged` 让页签刷新汇总。流程写成注入 `fetch` 的纯异步函数，测试走真实请求序列。
- **出错说明**按顺序判：
  1. 403 → `DOCUMENTS_TEXT.noPermission`；
  2. 错误码在放行名单里（询价单不生成的四种、`IDENTITY_LEAK`、`DOC_TYPE_RETIRED`）→ 原样（招标身份命中的位置可能带「要求 GEN-003」这类编号，按英文判会被误换成兜底句，审查 ②2 / ⑥5）；
  3. 几句已知的说明 → 固定句：「先完成标书分析…」「…没有已解析的页级文本…」「尚无已完成的分析…」指去「招标要求」，「服务器内部错误」写兜底句；
  4. 没有 3 个以上连续英文字母（「PDF」除外）→ 原样；
  5. 其余 → 兜底句。
  - 门槛与 BIDPAGE-8 的英文守卫一致；「5 MB」「PDF」不算。
- **成功时的提醒**：那份文件会被列表滤掉（网页回落）时写一句说明（否则那一行仍是「还没生成」，人不知道为什么）；响应顶层的 `notices`（RFQ-PDF-2 会加）是一组字符串就接着写，不是就不写，它先合后合 ③ 都对。
- **起草提醒的「No-Go」**：在 ③ 里用纯函数改写成「投标决定是不投（日期 定的）」，共用的 `gates.ts` 不改（改它会动改版前页面与工作台的写法）。
- **否决：一律原样显示接口的 `error`**（改版前菜单的做法）：会把「docType 无效」、英文异常、`REVIEW_REQUIRED/APPROVED` 写到页面上。
- **否决：只按英文判定、不看错误码**：见第 2 条。

### D4：带金额的文件只在新页面上按金额门处理
- **做法**：看不到金额（汇总接口的 `viewer.canViewAmounts`；③ 的列表接口用同一判定 `canViewSourcingAmounts`）的人：
  - ③ 的列表接口不给内部项目分析与给客户的报价单（D9）；页面上「内部项目分析」一行不给按钮与时间，只写一句说明（「可能写出」：有分析综合的那一版不写价格）；
  - 以前做法生成的文件只给类型、版本、时间（D10）。
- **这一门只管新页面**，同一批人经下列旧通道仍拿得到同样的东西（审查 ③2 实测）：
  - `GET /api/projects/{id}/generate-pdf`（项目写权限）：整行记录，含给客户的报价单 `metaJson` 里的合计；
  - `POST` 同一地址：能生成内部项目分析并拿到地址；
  - `GET /api/projects/{id}/files`（项目读权限）：生成时建的 `ProjectDocument` 镜像，经 `/api/files/projects/…` 代理能读到正文；
  - `GET /api/projects/{id}`：整行项目，含 `ourBidPrice`、`winningBidPrice`；
  - `GET /api/projects/{id}/bid-draft`：模型写的内部注（模型看过我方报价）。
- **否决：开关开着时在生成接口加金额门**：上面五处只封一处挡不住，反而给人「已保护」的错觉；要封得五处一起封，会碰 RFQ-PDF-2 在改的生成接口与改版前页面在用的共用接口，归后续轨道（交接 §4 列为打开开关前要人明确接受的一条）。
- **否决：给看不到金额的人生成一份去掉价差的内部项目分析**：改了生成逻辑，任务书明确不改。
- **投标文件起草、分析师备忘录不按金额门**：前者提示词禁止写价格；后者只写公开市场价、不读我方成本与报价。是否要封，列给 Lucas（proposal 出入 5、6）。

### D5：③ 里的价格表导出用 ② 的同一份可用性
- **做法**：
  - `QuoteStep` 加可选回调 `onExportChange(state)`，报价列表的状态一变就报给页面：读取中 / 未开通 / 出错 / 可用性；`bid-page-v2.tsx` 存着，交给 ③；
  - 导出地址由 `quote-step.tsx` 导出的 `exportHrefOf` 拼，② 底部与 ③ 同用；
  - 看得到金额、没有编辑权限的人：③ 写那句说明，另挂只有价格表导出这一行的 `PriceExportOnly`（「下一步」「已定」会把他们带到 ③；导出接口不要求写权限；③ 的文件列表要写权限，不读）；
  - 看不到金额的人不挂 `QuoteStep`，③ 只写一句说明。
- **否决：③ 自己再请求一次报价列表**：同一接口多打一次；② 里定 / 退回之后两处还会不同步。
- **否决：在 ③ 再渲染一次 `ExportBar`**：页面上会有两个 `id="bid-page-export"`。
- **否决：没有编辑权限的人 ③ 只写那句说明**（第一版的做法）：「下一步」把看得到金额的只读成员送到 ③，他在那里什么都做不了（审查 ①1）。

### D6：「下一步」顺带的那句按要做的事分
- **做法**：
  - `BidPageFacts` 加 `canDraftRfq`，汇总接口用 ① 的同一个判定 `canEditSourcing(access)` 算出；
  - `no_suppliers`、`no_rfq_sent` 在 `!canDraftRfq` 时顺带 `NEEDS_EDIT_ALSO_ZH`（「这一步要本组织在职的项目负责人或项目管理员来做」，与 ① 写接口被拒时的说法一致）；
  - `rfq_pending_approval` 在 `!canDraftRfq` 时顺带 `NEEDS_APPROVER_ALSO_ZH`（「批准要由审批中心里的审批人来做」：谁能批由审批中心判定，指定审批人、起草人、组织管理员都可能，不一定是项目编辑者）；能在 ① 编辑的人在表上方看得到审批面板，面板自己写能不能批，不顺带；
  - `replies_to_record`、`start_quote`、`quote_draft` 三步照旧在 `!canViewAmounts` 时顺带 `NEEDS_FINANCE_ALSO_ZH`。
- **否决：用 `documents.canGenerate` 当「能编辑 ①」**（交接里提过）：它不看在职，已离开组织、仍是负责人的人会被当成能起草，① 却不给他按钮（隔离库实测两者不同）。
- **否决：几步干脆都不顺带**：只读成员看到「起草询价」却不知道要找谁。
- **否决：「等批准」也写「要本组织在职的项目负责人或项目管理员」**：批准不看项目编辑权（审查 ③4）。
- **留下的缺口**：录报价、做报价三步只看金额，看得到金额、却不能录报价或编辑报价的人（如企业范围持财务查看权的只读成员）在这三步不顺带（BIDPAGE-1 既有，记进交接）。

### D7：开关关着时零变化怎么证
- 本 change 不改改版前页面用的组件与接口；共用的只有 `QuoteStep` 的可选回调，只在新页面传；汇总接口的改动在开关检查之后；新接口开关关着时 404，在读任何记录之前。`next-step.ts` 会被改版前的页面间接加载（询价区 → `sourcing/contract` → `formatMoneyZh`；询价入口接口 → `amounts-gate` → `canViewBidAmounts`），但改动只在规则集合与 `decideBidPageNextStep` 里，它只经汇总接口在开关检查之后调用（审查 ④ 核过反向依赖）。
- 生成接口、改版前的列表接口、起草接口逐字节不变，靠的是这些文件 `git diff` 为空；审查 ④ 另在 main 与分支上实测 19 个请求 × 3 种开关关法，响应体、状态码、头逐字节相同。
- 测试在 main 上录下改版前菜单（有 / 没有编辑权限）的静态渲染 sha256，分支上比对（RFQ-PDF-2 分支上的菜单首屏也是同一个 sha256，它后合不必重录）；源码断言：改版前的页签、菜单、生成接口不引用 `documents-step` / `documents/*`；新页面不再引用 `ProjectGenerateMenu`。
- **否决：只用源码断言、不录渲染 sha256**：源码断言证不了渲染出来的东西逐字节没变。
- **否决：录整个改版前页签的渲染**：页签里十几个组件归别的轨道在改，基线会频繁失效；它的逐字节对比放在门禁里的浏览器对比（main 与分支同一份合成数据）。

### D8：文案
- **组名**：交给招标方 / 发给供应商 / 内部用。
- **七行**（用途按审查 ⑥ 读过的生成器内容写）：

  | 名称 | 用途 |
  |---|---|
  | 投标文件起草 | 英文投标稿（草稿），附中文审阅注；逐段核对、删掉审阅注再交 |
  | 澄清问题清单 | 中英对照的澄清问题：英文那列核对后逐条交给招标方，中文和「为什么问」只给内部看 |
  | 按招标方价格表导出 | 逐行报价每一行的单价与合计；行取自逐行表，交出去之前与招标方的价格表核对 |
  | 供应商询价单 | 按已确认的要求生成的询价单，格式与起草询价时附的相同（不含起草时另填的数量、目的地与补充问题） |
  | 分析师备忘录 | 通读招标文件写的投标备忘录：采购要点、技术规格与引用的标准、商务条款、风险、市场价参考与投不投的判断 |
  | 内部项目分析 | 内部讨论投不投用：建议结论、废标风险、要求与风险、澄清问题、下一步；还没有招标分析结果时改写相似项目与已确认的要点，有我方报价与中标价时写出价差 |
  | 同事任务单 | 项目里还没做完的任务（最多 20 条）：谁负责、优先级、什么时候到期 |

- **附录 A 的对照**：RFI → 澄清问题（名称不再写「RFI」）；Customer Quote → 给客户的报价单；RFQ → 询价。
- **与 ① ② 一致**：「项目负责人和有财务查看权的同事」「没加载出来」「正在读取…」「我方报价第 N 版」；「招标要求」页上的分析状态叫「等待审核」。
- **否决：沿用改版前菜单的名称**（「RFI 问题清单 PDF」「…PDF」）：含英文、与附录 A 不符，文件也可能存成网页文件。
- 其余句子见规格。

### D9：③ 读自己的只读文件列表接口
- **做法**：`GET /api/projects/{id}/bid-page/documents`（`src/app/api/projects/[id]/bid-page/documents/route.ts` + `src/lib/bid-page-v2/documents/service.ts`）：
  - 守卫与改版前的列表接口相同（项目写权限），之后开关 / 组织名单 / 招投标项目，否则 404，在读记录之前；
  - 读本项目的全部生成记录（至多 500 份），照旧滤掉乱码时代的文件，私有存储直链转代理地址（同一写法）；
  - 只回类型、版本、标题、是否过期、生成时间、文件地址；不回 `metaJson`；
  - 看不到金额的人：滤掉两类（D4），以前做法的文件去掉标题与地址（D10）。
- **为什么**：改版前的列表只给最近 30 份，某一类最近一份落在 30 份之外时那一行会写成「还没生成」，点了就多一版（审查 ①3、②1 都复现了）；另外新页面不必多拿 `metaJson`。
- **不是数据保护**：D4 列的旧通道照旧，这个接口只决定新页面拿到什么（审查 ③ 的看法相同，它因此不主张为保护而开接口；本 change 开它首先是为了第一条）。
- **否决：汇总接口顺带每类最新一份**：汇总接口只读、各分区一句话，加一组记录会让它的响应与金额门变复杂，也要改 BIDPAGE-1 的规格「汇总接口」。
- **否决：列表接近 30 份时改写「最近 30 份里没有这一类」**：说不准，人还是不知道生成过没有。
- **否决：改改版前的列表接口（去掉 30 份上限）**：改版前页面在用，RFQ-PDF-2 在改这个文件。

### D10：以前做法生成、可能带金额的文件
- **判定**（纯函数 `src/lib/bid-page-v2/documents/amount-risk.ts`）：
  - 分析师备忘录：`metaJson.conclusionVersion` 是 `tender-analyst-memo/v1`；
  - 供应商询价单与技术确认表：生成于 CHAIN-4b 部署前（#522 合并 2026-11-19 18:26:27 UTC，加 6 小时：合并到生产部署之间还是旧代码在跑，宁可多挡），且不是分析综合那一版（`conclusionVersion` 不是 `analyst_synthesis_v1`）；
  - 澄清问题清单与投标文件起草：生成于 CHAIN-2d 部署前（#538 合并 2026-11-23 10:48:31 UTC，加 6 小时）。
- **给看不到金额的人**：只有类型、版本、是否过期、时间；那一行写说明、只能「重新生成」（新做法的一版不带这些）；「以前生成的文件」里标「只给负责人和财务查看」，没有打开、下载。
- **否决：整类挡住这几类**：现在的做法生成的不带金额，整类挡会让看不到金额的投标同事连自己刚生成的澄清问题清单都打不开。
- **否决：不管旧文件**：新页面金额门自己的漏洞（v1 备忘录写的就是成本与利润本身，审查 ③1）。
- **生产上有多少这类文件：未核实**（会话连不上生产库）；只读查询写进交接，给 Lucas / Evan 跑。

## 与八条硬纪律的关系

1. **零 schema**：不涉及。只读既有表，不写新字段。
2. **出站先审批**：不涉及。生成文件不外发；供应商询价单只生成文件，发询价仍是 ① 的待批卡。
3. **不新增队列 / 定时任务**：不涉及。分析师备忘录的多轮是改版前就有的前端续点，不是新队列；新接口是请求时只读。
4. **脱敏**：触碰。
   - ③ 页面上不写任何金额（规格「③ 不在页面上写金额」）；新接口不回 `metaJson`；
   - 内部项目分析、给客户的报价单与以前做法的文件按金额门给（D4、D10，只管新页面）；
   - 不经 Muse 通道。
5. **不爬登录页**：不涉及。
6. **邮箱分离**：不涉及。
7. **确定性优先**：触碰。「下一步」的改动仍是查表（D6）；不新增模型调用。分析师备忘录、投标文件起草的模型调用是既有生成逻辑，未改。
8. **测试注册**：新增 `src/lib/bid-page-v2/__tests__/documents.test.ts`、`documents-db.isolated.test.ts`、`src/components/bid-page-v2/__tests__/documents-step.test.tsx`，都在 `scripts/test-all.sh`、`scripts/test-ci-unit.sh` 的 BIDPAGE 那几行后面注册；`scripts/check-test-registry.sh` 校验。

## 验证方式

- 纯逻辑：`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`。
- 渲染与开关关：`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`。
- 新接口（隔离库）：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts`。
- 「下一步」：`npx tsx src/lib/bid-page-v2/__tests__/next-step.test.ts`。
- 汇总接口（隔离库）：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/bid-page-summary-db.isolated.test.ts`。
- 新页面挂载：`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`。
- ② 的回调：`npx tsx src/components/bid-page-v2/__tests__/quote-step.test.tsx`。
- 全量与其它：`npm test`（与 main 基线逐项比对）、`npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`scripts/check-test-registry.sh`、`openspec validate bid-page-documents-step --strict`、`next build --webpack`。
- 浏览器抽检：开关开，本机合成数据，截图进 `docs/acceptance/bidpage-7/`（三组七行；生成同事任务单两次；以前生成的文件；在 ③ 导出价格表；看不到金额的项目管理员；「下一步」起草询价那句）。

## Risks / Trade-offs

- [下载地址的写法有两份] → 测试从菜单源码里取出原函数，用同一组输入核对新函数输出相同。
- [金额门只在新页面上] → 写进规格（「生成接口与改版前的列表接口、项目文件列表的口径不在本能力内」）与交接 §4（打开开关前要人明确接受）。
- [以前做法的判定按生成时间] → 截止时间加了 6 小时余量，宁可多挡；被挡的人重新生成即可。生产上的数量未核实，查询在交接里。
- [投标文件起草、分析师备忘录仍会写出 / 交给模型金额] → 列给 Lucas（出入 5、6）。
- [新接口最多给 500 份] → 远多于改版前的 30 份；超过 500 份的项目最早的那些不在页面上（不影响每类最新一份，除非一类的最新一份比最近 500 份都早）。
- [两个标签页同时生成同一类] → 与改版前相同，服务端各记一版；页面以重新读出的列表为准。
- [③ 的价格表导出要等 ② 读完报价列表] → 读取中写「正在读取…」；② 出错时 ③ 写没加载出来，不另请求。
- [新页面的种数与改版前不同] → 看不到金额的人不计两类，只在新页面上。

## Migration Plan

- 开关默认关：合并后页面无变化；新接口 404。
- 打开开关后：③ 立刻是新表，生成记录不迁移，旧的都能在「以前生成的文件」里看到。
- 回退：关开关，或 `git revert -m 1 <合并提交>`。零 schema，没有新数据要清。
