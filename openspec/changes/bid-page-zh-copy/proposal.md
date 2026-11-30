# Proposal：新页面全中文 + 英文守卫（BIDPAGE-8）

TASKFLOW：BIDPAGE-8（Phase F（续）：标书与报价页改版，最后一个；任务书 `docs/QINGYAN_BIDPAGE_BID_QUOTE_REDESIGN_TASKBRIEF.md`「BIDPAGE-8」、附录 A 术语表、附录 C 决定 A、判断点 4、验收第 1 条；另收 BIDPAGE-2 / 5 / 6 / 7 交接里留给 BIDPAGE-8 的几处）。

不改 muse-bridge 的代码，不影响任何 Muse 意图：本 change 新加的替换只在网页出口（Muse 的提醒与说明在开关开着、关着时都不因本 change 改变）。

## Why

新页面本身已基本是中文，但从它点进去的专业模式报价页、新建报价带出的模板行说明、几处服务端说明仍是中英混杂，验收第 1 条要求页面上找不到英文界面词。没有守卫测试，后来的改动会再把英文带回来。

## What Changes

- **让专业模式报价页在开关开着时写中文**：
  - 页面按组织开关与看的人对项目的读权限决定（读不了项目的人按改版前写，页面语言不透露项目在不在）；开关没设时不读 cookie、不读库，直接是改版前的样子；
  - 这一页上出现的五个组件（报价测算、导入成本、给客户的报价单、我方报价、中标与建项目预算）的界面文字按附录 A 写中文；
  - 「给客户的报价单」预览里客户看的那部分（行表头、合计、税名）照旧英文：它就是给加拿大客户的报价单的样子（任务书不在范围）。
- **加中文的标签表**：计算方式、定价方式、成本类别、报价状态、业务类型；原来的标签表一字不改。
- **新页面新建专业模式报价时，模板行说明写中文**（标题与新加分级的默认名照旧：它们会进给客户的英文报价单）：只换新页面那一条新建路径；改版前的新建、已存在报价里的旧英文说明都不改，中文模式下看行时以中文类别名兜底。
- **把专业模式页会显示的英文报错在开关开着时写中文**：只换写给人看的那几句（状态码、错误码不变），开关关着时逐字不变。
- **专业模式页的分析与提示写中文**：确定性分析由服务端按开关写中文；试算的英文提示、导入记录里的英文说明、预算备注、我方报价说明里的「Approved Quote」在显示时换中文，存储不改。
- **把新页面上残留的英文与旧说法改掉**（开关开着时、只在出口替换）：
  - 网页询价入口提醒里的「No-Go」写成「不投」、「问供应商要价」写成「起草询价」（Muse 不变）；
  - 项目页「下一步」卡里指向「问供应商要价」的写成「起草询价」（新页面上没有那个按钮）；
  - 送审撞上轮次锁时，看不到轮次的人不再得到指向页面上没有的位置的链接（在送审接口的出口去掉，抽屉不改）。
- **把旧版报价单收进「更多」**（判断点 4）：项目有旧报价单时（汇总接口多给 `viewer.hasLegacyQuotes`），「更多」里多一项「旧版报价单」；没有时不出现；② 下面不再折叠挂着。
- **加英文守卫测试**：扫新页面的组件与文案常量、专业模式的中文文案；出现连续 3 个以上英文字母、且不在白名单（币种代码、贸易术语、海关编码、价格表单位、税名、品牌与型号、检索用的英文词、文件名与表头、给客户的报价单）里的界面字符串就失败；「No-Go」这类短词另列。
- **收窄 BIDPAGE-6 留下的一句规格**：「按招标方价格表导出」里「原因里 SHALL NOT 再写『在专业模式里做』」只管没定与新版没定两句（与专业模式报价那句原因不再字面冲突）。

### 与任务书的出入

1. **「我方报价」卡、旧报价区、工作台的报价卡不中文化**：任务书列了 `tender-our-bid.tsx`、`quote-engine-section.tsx`、`quote-budget-card.tsx`，但开关开着时它们只出现在改版前的页面（看不到）与工作台（任务书 Out of scope「不动工作台页」）。`tender-our-bid.tsx` 里专业模式页用到的那一块（选为我方报价）照样中文化。
2. **任务书没列的 `award-project-panel.tsx` 也中文化**：它在专业模式页上（「已中标 / 建项目预算」留在专业模式）。
3. **给客户的报价单预览保留英文**：见上。
4. **已存在报价里的旧英文行说明不翻译**：行说明是用户数据；中文模式下以中文类别名兜底（任务书原话）。
5. **询价抽屉不改**：抽屉 `rfq-web-entry-drawer.tsx` 也被还没合并的 RFQ-PDF-2（分支 `claude/adoring-feynman-w8btkv`）改着。交接里留给本 change 的两处：撞锁出路改在送审接口的出口做（效果相同）；「目的地（可空）」与新页面「（可不填）」两种写法都是中文、不影响验收第 1 条，留到 RFQ-PDF-2 合并后的小改动。抽屉里的「如 Edmonton, AB」是地名示例，不改。
6. **共用服务端说明里的「问供应商要价」不换**：询价单附件失败、执行失败等说明网页与 Muse 共用同一句（BIDPAGE-2 定的），换了 Muse 也会变；新页面上的共用面板已在前端换成「起草询价」（BIDPAGE-2）。本 change 只换项目页「下一步」卡（只在网页）。
7. **确定性分析的中文写法改在 `analyze.ts`**：任务书没列；分析是专业模式页上的一块，英文句子由服务端拼，只能在服务端按开关写中文（与报错同一做法；不传时逐字不变）。
8. **工作台页签上的「下一步」卡文字会变**：任务书 Out of scope「不动工作台页」；但「下一步」卡就渲染在工作台页签上，开关开着时它写「起草询价」「不投」（组件一字不改，只在接口出口按开关换，附录 C 决定 A）。从工作台点进专业模式页，开关开着时也是中文。这是对「不动工作台页」的一处明示例外。

## Capabilities

### New Capabilities

- `tender/bid-page-chinese-ui`：新页面与专业模式报价页在开关开着时写中文——专业模式页怎样判定、中文标签表、新页面新建报价的模板说明、服务端说明的中文写法、旧说法的出口替换、英文守卫与白名单，以及开关关着时逐字不变。

### Modified Capabilities

- `tender/bid-page`：「更多」里的版本历史（多一项「旧版报价单」，汇总接口多给 `viewer.hasLegacyQuotes`；「新页面不给看不到金额的人显示带金额的旧组件」原文不变，旧版报价单仍只给看得到金额的人）。
- `tender/quote-line-mode`：按招标方价格表导出（收窄那句 SHALL NOT）。
- `tender/rfq-web-entry`：新增「新页面上撞锁的出路」（送审接口的出口；抽屉不改）。
- `tender/bid-page-sourcing`：开关开着时询价说明里的「招标要求」（网页询价入口的不投提醒不写「No-Go」；Muse 不变）。

## Impact

- **新增**：`src/lib/bid-page-v2/zh-copy/`（中文标签表、模板说明表、专业模式文案、出口改写的纯函数、服务端判定）；英文守卫测试与几份渲染 / 隔离库测试（测试工具 `__tests__/zh-scan.ts`：源码开 / 关投影与界面文字收集）。
- **修改**：
  - `src/app/(main)/projects/[id]/quote-engine/[quoteId]/page.tsx`：判定后给组件传中文标记；
  - `src/components/quote-engine/` 下 `pricing-control-center.tsx`、`cost-import-panel.tsx`、`customer-quote-builder.tsx`、`tender-our-bid.tsx`（只动 `TenderBidPanel`）、`award-project-panel.tsx`：可选的中文标记，不传时逐字不变；
  - `src/lib/quote-engine/templates.ts`：三个模板函数可选中文说明（默认不变）；`service.ts`：`createEngineQuote` 可选 `templateZh`（不传不变）；`analyze.ts`：可选 `zh`（不传不变）；`contract.ts` 不动；
  - 新页面新建报价的服务（BIDPAGE-3）传 `templateZh`；专业模式的 12 个接口出口（`quote-engine/[quoteId]/*`、`tender-bid`）报错过 `quoteEngineErrorForProject`，分析接口按开关传 `zh`；
  - 项目页「下一步」卡接口、网页询价入口接口（已有的开关开分支里）、送审接口（撞锁出路）：开关开着时换写法；
  - `src/lib/bid-page-v2/service.ts`：汇总多给 `viewer.hasLegacyQuotes`；`flags.ts`：只看总开关的判定；`documents/contract.ts`：No-Go 改写改用共用的那一条；
  - `src/components/bid-page-v2/bid-page-v2.tsx`：旧版报价单进「更多」。
- **不改**：`computeQuote` 与 `QUOTE_ENGINE_CALC_VERSION`（`calc.ts` 一字不动）；报价的状态机、接口形状（汇总接口只多一个可选键）；给客户的报价单 PDF 与 HTML（`quotation-*.ts`）；Muse 的任何文案；`tender-decision-gates/gates.ts`、`web-entry-pure.ts`、`rfq-web-entry-drawer.tsx`、`sourcing/copy-server.ts`；工作台页的组件（「下一步」卡的文字按出入 8 变）、招标要求页、情报页；改版前的页面与组件在开关关着时的输出。
- 零 schema；不新增接口、队列、定时任务、模型调用、外发。

## Out of scope

- 不中文化改版前的页面、工作台、招标要求页、情报页与 Muse；不中文化给客户的报价单与交给招标方的英文文件正文。
- 不回填、不改写已存在报价里的行说明与任何存储内容。
- 不删旧版文案（正式打开后另起小 change 删，附录 C 决定 A）。
- 不改「投标决定」共用模块 `tender-decision-gates/gates.ts` 本身（只在新页面的出口替换）。
