# Design：新页面全中文 + 英文守卫（BIDPAGE-8）

## Context

- 新页面本身（`src/components/bid-page-v2/*`、`src/lib/bid-page-v2/*`）在 BIDPAGE-1 ～ 7 里已按中文写；原型扫描只剩允许的写法（HST / GST / PST、Excel、检索用的英文词与正则）。
- 新页面上的专业模式报价从 ② 的「在专业模式里打开」链到 `/projects/{id}/quote-engine/{quoteId}`（`page.tsx` 是服务端组件，只渲染 `PricingControlCenter`）。这一页实际出现的是 `pricing-control-center.tsx` 与它挂的 `cost-import-panel.tsx`、`customer-quote-builder.tsx`、`tender-our-bid.tsx` 的 `TenderBidPanel`、`award-project-panel.tsx`。原型扫描：五个文件约 200 处英文或中英混写。
- `tender-our-bid.tsx` 的 `TenderOurBidCard`、`quote-engine-section.tsx`、`quote-budget-card.tsx` 只挂在改版前的页签（`bid-tab.tsx`、`bid-quote-area.tsx`）与工作台（`workbench-tab.tsx`）。
- 标签表在 `src/lib/quote-engine/contract.ts`（`CALCULATION_TYPE_LABELS`、`PRICING_METHOD_LABELS`，以及组件里各自写的类别、状态名）；模板在 `templates.ts`（69 行说明，`createEngineQuote` 用）。新页面新建专业模式报价走 `src/lib/bid-page-v2/quote-line/service.ts` 里的 `createEngineQuote`。
- 带英文的接口报错：`service.ts` 的「Standing Offer 分级/单位经济存在错误」「只有 approved 报价可以 award」等；其余多是给程序看的参数错误（「action 必须是 draft」）。
- 遗留（交接 §4）：
  - 询价入口的「No-Go」来自 `tender-decision-gates/gates.ts` 的 `noGoRfqReminderZh`，网页与 Muse 共用；
  - 项目页「下一步」卡（`src/lib/tender-next-step/web-next-step.ts`）写「问供应商要价」；
  - 抽屉「目的地（可空）」与新页面「（可不填）」两种写法；
  - 撞锁出路 `RFQ_ROUNDS_ANCHOR`（`web-entry-pure.ts`，sha256 钉在 BIDPAGE-2 测试里，不能改）；
  - BIDPAGE-6 的「原因里 SHALL NOT 再写『在专业模式里做』」与专业模式报价那句原因字面冲突；
  - 判断点 4：旧版报价单现在在 ② 下面折叠着。
- 附录 C 决定 A：共用代码按 `isBidPageV2EnabledForOrg(orgId)` 分流——组件由新页面传标记（不传 = 原样），服务端文案与模板按组织开关选；开关关着时逐字不变；新旧两份文案并存。

## Goals / Non-Goals

**Goals:**
- 开关开着时，新页面与从它进入的专业模式页上找不到附录 A 左列的英文界面词（验收 1）。
- 开关关着时，所有被碰的组件、接口、模板、标签表逐字节不变，并有测试证明。
- 有守卫测试，后来的改动带回英文会失败。

**Non-Goals:**
- `TenderOurBidCard`、`quote-engine-section.tsx`、`quote-budget-card.tsx`、工作台、招标要求页、情报页：不改（proposal 出入 1）。
- 给客户的报价单（`quotation-html.ts`、`quotation-pdf.ts` 与预览里客户看的部分）、交给招标方的英文文件正文：不改。
- Muse 的文案、`tender-decision-gates/gates.ts`、`web-entry-pure.ts`、`attachment-view.ts`、`auto-draft-pure.ts`：不改。
- 存储里的任何内容（行说明、报价名）：不回填、不改写。
- `computeQuote`、`QUOTE_ENGINE_CALC_VERSION`、状态机、接口形状：不改。

## Decisions

### D1：专业模式页在服务端判定中文模式
- **做法**：`page.tsx` 调 `resolveProModeZh(projectId)`（`src/lib/bid-page-v2/zh-copy/server.ts`）：环境变量 `TENDER_BID_PAGE_V2_ENABLED` 没开 → 直接 `false`，不读 cookie、不读库；开着 → 用看的人的会话过 `requireProjectReadAccess`（与项目接口同一条规则：超级管理员；或已分派、负责人 / 在职组织管理员 / 在职项目成员），读不了一律 `false`；读得了再看 `isBidPageV2EnabledForOrg(orgId)` 且是招投标项目才 `true`。（审查 ③：只按 projectId 判会让页面语言对别的组织的人透露项目在不在、属于哪个组织、是不是招投标。）结果作为 `zh` 传给 `PricingControlCenter`，再往下传给四个子组件。判定只决定写法，不放宽任何权限（页面里的数据照旧由各接口按权限给）。
- **否决：新页面的链接带 `?zh=1`**：收藏的链接、通知里的链接、工作台的链接不带，同一份报价时中时英。
- **否决：客户端再请求一次汇总接口**：多一次请求，首屏先英后中闪一下。

### D2：组件里的写法：`zh ? 中文 : 原文`
- **做法**：中文文案集中在 `src/lib/bid-page-v2/zh-copy/pro-mode.ts`（常量对象，守卫测试扫它的值）；组件里每处界面文字写成 `{zh ? PCC_ZH.xxx : "原文"}`，原文一字不动留在原处。组件的 `zh` 属性可选、默认 `false`。
- **约束（测试钉住）**：`zh` 只出现在四种地方——`zh ? … : …` 的判断、默认 `false` 的参数、可选属性类型、往下传 `zh={zh}`；不新增语句（不写 `const x = zh ? …`），整句、整个元素做三目；中文模式要用的东西都从 `zh-copy` 引（币种写法也从那里转出）。这样「去掉中文分支」就能机械地还原出 main 的源码（D10）。
- **否决：把原文也搬进一个英文常量对象**：原文换了位置，逐字节相同只能靠测试证明，读 diff 的人看不出来；改动面也更大。
- **否决：引入 i18n 库**：项目没有，只为一个开关引一个库不值得。

### D3：中文标签表另起一份
- **做法**：`src/lib/bid-page-v2/zh-copy/labels.ts` 导出计算方式、定价方式、成本类别、报价状态、业务类型的中文表；`contract.ts` 原表不动。中文模式的组件用中文表。
- **否决：直接改 `CALCULATION_TYPE_LABELS` / `PRICING_METHOD_LABELS`**：改版前页面、工作台、旧接口都在用，开关关着时会变。

### D4：模板说明按调用方选
- **做法**：`templates.ts` 的三个模板函数加可选参数 `{ zh?: boolean }`，默认原样；`zh` 时只换 `description`（中文说明表在 `zh-copy/templates.ts`，键是模板行的英文原说明），类别、计算方式、取值不变（测试逐项对照）。`createEngineQuote` 加可选 `templateZh`，只有新页面的新建（`quote-line/service.ts`）传 `true`（新页面接口本来只在开关开着时可用）。标题与中文模式下新加分级的默认名照旧（`PROJECT_SUPPLY_INSTALL v1`、`Level n`）：没有客户行时标题会进给客户的英文报价单（客户视图的兜底行、PDF 的 Project 栏），分级名会进客户报价行（审查 ② ③）。
- **否决：按组织开关在 `createEngineQuote` 里自己判**：改版前页面（开关开着时看不到，但工作台等处可能新建）也会变，范围不清楚。

### D5：旧英文行说明以中文类别名兜底
- **做法**：中文模式下成本明细每行多显示中文类别名（类别本来就存在每行上）；行说明照旧是输入框里的原文。
- **否决：把认得的英文原说明映射成中文显示**：输入框显示的与存储里的不一致，保存时会把中文写回去。

### D6：服务端说明在出口按开关换
- **做法**：`zh-copy/server.ts` 提供 `quoteEngineErrorForProject(project, message)`：中文模式（与 D1 同一判定 `proModeZhFor`）时按 `rewrite.ts` 的表把认得的几句换成中文（整句正则，括号里照抄的原因保留），其余原样；开关没开时不读库、原样。专业模式页会调的 13 个接口出口（`quote-engine/[quoteId]/*` 12 个含 AI 建议，与 `tender-bid`）都过它（测试逐个核）；改版前的新建接口不过。
- 确定性分析：`analyzeQuote` 加可选 `zh`（D2 同一写法，不传逐字不变），分析接口按 `proModeZhFor(access.project)` 传。
- 只在显示时换的几句（组件中文分支里调 `rewrite.ts`）：试算的英文提示（「缺 rate」、比例、标记组、成本百分比的基数等；`computeQuote` 不改）、报错明细（`detailsZh`：试算类明细写成中文、输入校验的原始明细不写，不再拼 JSON）、导入记录里的英文说明、预算备注与预算接口的报错、我方报价说明里的「Approved Quote」、默认情景名（`DEFAULT_SCENARIOS` 的三个）、系统拼的默认标题（`PROJECT_SUPPLY_INSTALL v1` → 供货加安装 v1；名称输入框里不显示它）、版本历史与客户 PDF 列表里的生成文件标题（③ 同一个中文名）。存储都不改。
- 「由内部成本生成草稿」的说明与 AI 建议接口的报错：服务端按 `proModeZhFor` 写中文（审查 ①⑥）。
- 叫法与新页面对齐（审查 ⑥）：税前报价 / 成本合计 / 利润 / 到手成本 / 资金使用 / 另起新版 / 操作记录。
- **否决：改 `QuoteEngineError` 的原文**：开关关着时会变；Muse 与别处也读这些错误。
- 项目页「下一步」卡：`tender-next-step/service.ts` 组装好卡以后，开关开着时把「问供应商要价」替换成「起草询价」（只在网页卡上，纯函数 `nextStepCopyForOrg`）。
- 网页询价入口：`tender-rfq/entry` 接口已有的开关开分支里，把提醒（`state.warnings` 与 `decisionNoGoZh`）里的「No-Go」改写、「问供应商要价」写成「起草询价」（这个接口只给网页）（与 BIDPAGE-7 的 `bidDraftGatesZh` 同一规则，挪到 `zh-copy/rewrite.ts` 共用）；Muse 不走这条路。
- 不换的：网页与 Muse 共用的服务端说明里的「问供应商要价」（`copyForOrg`）——换了 Muse 也变（proposal 出入 6）。

### D7：撞锁出路在送审接口的出口去链接；抽屉不改
- **做法**：送审接口（`tender-rfq/rounds` POST）拿到 `ROUND_LOCKED` 的说明后，开关对本组织开着、出路指向 `RFQ_ROUNDS_ANCHOR`、且看的人不能看金额（`canViewSourcingAmounts`，与新页面藏轮次区同一判定）时把出路置空，那句话照写。判断顺序是先看开关：关着时不读库、原样。
- **否决：在抽屉里加 `roundsVisible` 属性**：抽屉也被还没合并的 RFQ-PDF-2 改着（硬约束：动其它在途轨道的文件要先问），出口做效果相同。「（可空）」→「（可不填）」两种写法都是中文，留到 RFQ-PDF-2 合并后（proposal 出入 5）。
- **否决：改 `web-entry-pure.ts` 的出路**：网页与 Muse 共用、sha256 钉着。

### D8：旧版报价单进「更多」
- **做法**：汇总接口（`loadBidPageView`）对看得到金额的人多数一次改版前报价单（`orgId` 为空，与旧报价单列表接口同一条件），有就在 `viewer` 里带 `hasLegacyQuotes: true`（没有时不带这个键，形状与改动前相同）。新页面据此在「更多」里多一项「旧版报价单」，点了打开抽屉，里面是同一个 `ProjectQuoteSection`（打开时才挂）；② 下面不再挂。
- **否决：新页面自己读 `GET /api/projects/{id}/quotes`**：BIDPAGE-1 定了「新页面本身不发请求、进页签只多一次汇总请求」（测试钉着）。
- **否决：一直显示这一项**：任务书判断点 4 默认「没有旧报价单不显示」。

### D9：英文守卫
- **做法**：`src/lib/bid-page-v2/__tests__/zh-guard.test.ts` 用 TypeScript 语法树扫（工具在 `__tests__/zh-scan.ts`）：
  - 新页面组件（`src/components/bid-page-v2/*.tsx`）里的 JSX 文字、面向人的属性（`title`、`placeholder`、`aria-label`、`alt`）、JSX 里直接写的字符串、`setMsg` / `confirm` / `prompt` 的文字、`[...].map(...)` 里直接写的标签；
  - 新页面文案常量（`src/lib/bid-page-v2/**` 里名字以 `_TEXT` / `_ZH` 结尾的常量、以 `Zh` 结尾的函数）与 `zh-copy/*` 的全部字符串（对象的键、比较值、日期格式参数、`*_EN` 常量——改写时被替换掉的英文原文——不算）；
  - 专业模式五块按「开投影」（`zh ? 甲 : 乙` 取甲）收集界面文字，在 `pro-mode-zh.test.tsx` 里扫；
  - 命中连续 3 个以上英文字母、去掉白名单后仍有的就失败，报文件与那一句。
  - 白名单写成一张表（币种代码与 ISO、贸易术语、海关编码 HS、价格表单位、加拿大税名、Excel / CSV / PDF、品牌与产品名 Gmail / Muse / AI、给客户的报价单里的分组名），每项写来源；只在这一处加。
  - 另禁「No-Go」「Go/No-Go」「RFQ」「RFI」这类白名单之外的短写法。
  - 正则字面量、`import`、`className` 等不扫。
- 共用组件（询价抽屉、询价区、审批面板、版本历史、旧报价单区）不扫：归别的轨道，它们在新页面上的写法由各自的测试管（BIDPAGE-2）；现扫一遍只有抽屉里的地名示例。
- **否决：只靠渲染后的文字扫**：专业模式组件取数在挂载后，静态渲染只看得到「加载中」。
- **否决：扫全部字符串字面量**：大量取值是代码（`"LINE"`、`"draft"`），会全是误报。

### D10：开关关着时零变化怎么证
- 源码关投影（主证据）：五个组件都在挂载后取数，静态渲染只看得到第一屏。所以把分支源码里的 `zh ? 甲 : 乙` 换成「乙」、去掉中文标记的接线（D2 的四种位置与 zh-copy 的引用），再按 React 的语义规整（JSX 文字与 `{"字符串"}`、`{<元素/>}` 与元素、属性 `title={"x"}` 与 `title="x"`；只在原生标签（不含 option / select / textarea / title）里做片段摊平、去掉 `{null}` 子节点与投影成 `undefined` 的属性；带 `&amp;` 这类实体的文字另记，因为 JSX 文字会解码、`{"…"}` 不会）后结构序列化，指纹与 main 源码的相同 ⇒ 不传 `zh` 时渲染出的元素树与 main 逐个相同。接线只认严格写法（顶层组件第一个参数里的 `zh = false` 与 `zh?: boolean`、往下传的 `zh={zh}`），`zh={true}`、简写 `zh`、嵌套作用域里的同名绑定都不当接线，指纹会变（审查 ④ 找到的洞，已补自检）。指纹在 main `9b7ad503` 上录下；测试另做自检（原文改一个字、多写一句会对不上；只改中文那边不影响）。
- 静态渲染：报价测算、导入成本（可编辑 / 只读）、给客户的报价单的第一屏，不传 `zh` 时的 sha256 在 main 上录下、分支比对；`page.tsx` 在开关没设时不读库（源码断言 + 隔离库：开关没设时一个本来符合条件的项目也判 `false`）。
- 浏览器：main 与分支、开关没设时，专业模式页与改版前标书页签的 HTML 与截图逐字节相同（合成数据）。
- 接口：开关关着时，标记中标等报错、分析、「下一步」卡、询价入口、撞锁出路逐字相同（隔离库；「下一步」卡与询价入口和直接调服务组装的结果逐字比对）。
- 原标签表、模板函数不传参数时的输出、两份合成算例的英文分析与 main 相同（纯测试，指纹在 main 上录下）。

## 与八条硬纪律的关系

1. **零 schema**：不涉及。
2. **出站先审批**：触碰。送审接口（建询价审批卡的那个）只改撞锁报错里的出路链接；撞锁检查在建卡之前，建卡、批准、执行器都不变。
3. **不新增队列 / 定时任务**：不涉及。
4. **脱敏**：触碰。只换写法，不改任何接口给谁什么；判定中文模式不放宽权限（D1）；给客户的报价单照旧只有公开字段。
5. **不爬登录页**：不涉及。
6. **邮箱分离**：不涉及。
7. **确定性优先**：触碰。「下一步」卡只换写法，规则仍是查表（隔离库测试断言开与关时规则相同）；确定性分析只换句子，版本串、数字、等级、条数不变；不新增模型调用，检索用的英文词不变。
8. **测试注册**：新增 `zh-copy.test.ts`、`zh-guard.test.ts`、`zh-copy-db.isolated.test.ts`、`pro-mode-zh.test.tsx`，在 `scripts/test-all.sh`、`scripts/test-ci-unit.sh` 的 BIDPAGE 那几行后面注册。

## 验证方式

- `npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts`、`zh-guard.test.ts`；`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`；`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`。
- 改过的既有测试：`bid-page-v2.test.tsx`（旧版报价单进「更多」）、`documents.test.ts`（③ 的 contract 多引一个 zh-copy 模块）；照过不改：`sourcing-step.test.tsx`、`quote-line.test.ts`、`web-next-step.test.ts`、`quote-ops-contract.test.ts` 等。
- 全量门禁、`npm run test:ci`、`typecheck`、`lint:baseline`、注册校验、`openspec validate bid-page-zh-copy --strict`、`next build --webpack`。
- 浏览器：开关开时专业模式页与新页面中文截图；开关关时 main 与分支逐字节对比。

## Risks / Trade-offs

- [专业模式五块改动面大，原文可能被误改] → 原文留在原处（D2），开关关着时的渲染与浏览器对比都和 main 比；审查 ④ 逐处核。
- [中文模式下仍可能漏几处英文] → 守卫扫 JSX 文字；漏掉的多半是动态拼的字符串，浏览器抽检逐页看。
- [开关开着、组织在名单里时，专业模式页对所有能打开它的人都是中文（包括从工作台点进去的）] → 与「服务端按组织开关选」一致；工作台本身不变。
- [新旧两份文案并存，维护成本] → 正式打开后另起小 change 删旧版（决定 A）。

## Migration Plan

- 开关默认关：合并后无变化。
- 回退：关开关，或 `git revert -m 1 <合并提交>`。零 schema，不写数据（新建报价的中文说明只出现在开关开着时新建的报价里，回退后照常显示）。
