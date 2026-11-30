# BIDPAGE「标书与报价」页改版：三步走、报价两种做法、全中文 — 任务书（长任务）

> 入库说明：本文件由实现会话于 2026-11-22 从需求方提供的任务书（项目文档 `claude/QINGYAN_BIDPAGE_BID_QUOTE_REDESIGN_TASKBRIEF.md`）逐字复制入库；正文不改。文末「附录 C · 开工前核对与拍板补充」是入库时追加的，记录实现前对代码的核对结论与 Lucas 2026-11-22 的拍板。

TASKFLOW：在 `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 新增一节「Phase F（续）— 标书与报价页改版」，登记 BIDPAGE-1 ～ BIDPAGE-8 八个 change。一个 change = 一个 PR，全部藏在同一个开关后面（见「上线顺序」），八个都合并、预发验收通过后一次打开。
需求方：Sunny 线（Evan，2026-11-22）。原话：「接下去，我们开始优化 …?tab=bid 这个界面」；「一次性全部改完，我打算从新开一个栏目去更新这个，你出任务书吧，做成长任务」；「招投标报价中的报价，是否也需要更新一下？…我感觉太复杂了」；「最好，不要中英混杂，这个版本主要是给中国人看的，翻译成中文比较好」。
状态：需求方的 9 条答复已拍板（见「拍板结果」）。2026-11-22 18:01 追加：八个 PR 由实现者自行合并，条件是多维审查 + 交叉验证 + 交接（见同名一节）。判断点 1–6 都给了默认做法，未另行拍板前按默认实现，不阻塞开工。
本轨道与分析链（FIX-12 ～ FIX-17、CHAIN-2e）、七个待合 PR（#532 ～ #539）分开推进；撞文件的地方见「与在途工作的关系」。

依据（均在 `github.com/LucasJ880/-` main `2ef4f9c8`（#540 合并后）只读核对；页面现状为 2026-11-22 用需求方账号在生产项目 `cmwp2mj530001k408wbpf9b5q` 的「标书与报价」页实看；未在本地运行应用）：

- **页面是九块东西从上往下堆，没有顺序**：`src/components/project-detail/tabs/bid-tab.tsx`（73 行）依次渲染 版本历史按钮 → `BidWorkspacePanel` → `TenderOurBidCard` → `BidQuoteArea` → `ProjectGenerateMenu` → `TenderSourcingEntry` → `ProjectInquirySection` → `ChinaSupplierBriefPanel` → `ProjectSupplierLinks`。实际做事的顺序是「找供应商 → 询价 → 定报价 → 出文件」，页面顺序正好反过来，而且找供应商分散在三块。
- **报价测算页一次把所有东西摊开**：`src/components/quote-engine/pricing-control-center.tsx`（357 行）同屏有定价方式、成本导入、成本明细、情景、税、客户报价、我方报价来源。新建报价时模板 `src/lib/quote-engine/templates.ts` 直接预置一批空成本行——供货加安装 31 行（`templateSupplyInstallLines`）、只供货 15 行（`templateSupplyOnlyLines`），多数项目用不到其中大半。
- **界面中英混杂**：例如 `pricing-control-center.tsx` 的「Pricing Method」「Target Margin %（on selling price）」「Markup %（on cost）」「Cost Builder（成本行，内部视图）」「advisory，采用才生效」；`tender-our-bid.tsx` 的「Tender Integration · 我方报价来源」「Approved Quote 是 Tender 我方报价的唯一权威来源」「Our Bid」；`bid-quote-area.tsx` 的「外贸标准报价（legacy 报价单，点击展开）」；`project-generate-menu.tsx` 的「国内供应商简报 PDF（China Brief）」；模板行说明「Ocean freight」「Customs brokerage」「Cash allowance」等。
- **逐行成本没有存进系统**：`src/lib/tender-bid-workspace/cost-draft.ts` 文件头写明「成本输入不落库（存储位置待定），界面把草稿存在浏览器本地」（`costDraftStorageKey` → `qy.bidWorkspace.costDraft.<项目id>`）；`src/lib/tender-bid-workspace/contract.ts` 文件头写明工作区存储「只有非财务内容」。换电脑、换人就看不到。投标工作区本身（`TENDER_BID_WORKSPACE_ENABLED`）在生产没有打开。
- **报价引擎的成本是存库的，而且有权限分层**：`ProjectQuote` / `QuoteCostLine` / `QuoteLineItem`（`prisma/schema.prisma`），`ProjectQuote.engineJson` 是受 `engineConfigSchema`（`src/lib/quote-engine/contract.ts`）约束的 JSON 位；权限在 `src/lib/quote-engine/access.ts`（看成本 `project:cost:read`、改 `project:cost:write`、批准 `project:cost:review`）。`src/lib/tender-bid-cost/contract.ts` 文件头写明其成本分项「与报价引擎的成本类别对齐…便于后续把核算结果写回报价引擎」——这条路留好了，还没走。
- **预置比例**：`templates.ts` 的四行——资金使用 年化 8% ÷ 12 × 项目月数（`PCT_ANNUALIZED_ON_COST`）、管理费 自含 3%（`PCT_SELF_INCLUSIVE_ON_COST`）、现金备用金 1%（`PCT_ON_COST_SUBTOTAL`）、销售提成 = 毛利 × 30%（`PCT_OF_GROSS_PROFIT`）。
- **AI 毛利建议已有，但不查市场、且被卡在 15%–30%**：`adviseMargin`（`src/lib/quote-engine/advisors.ts`）只把成本结构喂给模型，提示词写死「可调区间 15%–30%」，返回值再用 `Math.min(30, Math.max(15, …))` 夹一次；入口 `POST /api/projects/[id]/quote-engine/[quoteId]/advise`（`{ kind: "margin" }`）。同文件的 `adviseDutyRate` 已有「先 Tavily 检索、带出处、没依据就拒绝」的做法，可照搬。
- **批准与选定是两步，其中一步多数时候是多余的**：状态机 `QUOTE_TRANSITIONS`（`contract.ts`）是 草稿 → 待批准 → 已批准；`syncTenderBidPointerTx`（`src/lib/quote-engine/tender-bid.ts`）在「项目还没有我方报价、且恰好只有一份已批准报价」时已经会自动选中（`auto_selected`），但界面仍要人再去 `TenderBidPanel` 点一次「选为我方报价」并确认弹窗。
- **询价表单是藏着的抽屉**：`src/components/inquiry/rfq-web-entry-drawer.tsx`。其中「回复截止：请尽快（项目没有截标日）」（第 132 行）在项目明明有截标日时也会出现：`src/lib/tender-rfq/web-entry.ts` 第 191 行 `replyBy = built.ok ? built.doc.replyBy : null`——询价单没生成成功时 `replyBy` 也是空，界面却一律解释成「项目没有截标日」。（推断，实现前复核，见「不确定处」。）
- **其它错字 / 过期说明**：`src/lib/tender-rfq/web-entry-pure.ts` 第 151 行「去「需求」确认要求」、`src/lib/tender-rfq/attachment-view.ts` 第 99 / 106 / 116 行「请到「需求」…」——页签的实际名字是「招标要求」；`src/components/bid-workflow/china-supplier-brief-panel.tsx` 第 90 行「已知限制：中文字体当前为 Helvetica…」，CJK-PDF 包上线后已不成立。
- **供应商关联卡状态过多**：`src/components/bid-workflow/project-supplier-links.tsx`「公共供应商库多对多关联（候选 / 短名单 / 入选 / 未入选）」。Sunny 组织的供应商库目前是空的（生产页面显示「组织里还没有供应商」）。
- **已有、但不在这一页的两张参考卡**：报价表助手 `src/components/tender/pricing-helper-card.tsx`（挂在工作台页签）、寻源建议 `src/components/tender-intel/sourcing-suggestions-card.tsx`（挂在情报页签）；官方价格表导出 `src/lib/tender-price-schedule/official-export.ts`。

Sunny 现在手工怎么算（需求方 2026-11-22 提供的一份真实项目工作簿，电动卷帘、供货加安装；**工作簿本身不进仓库，数字不进测试夹具**，这里只记结构）：

- 表一是工程量：按楼层 × 帘型数数量。
- 表二是「报价分析总表」：一行一个费用大项——货品、安装、深化图、测量、资金使用、各类配件、保函、劳工保险、清洁、管理费、销售佣金、安装差旅、下错单 / 漏单预备金、销售税；并排三列——我方报价、供应商价格、下一年供应商价格。
- 定价公式：建议报价 = （成本合计 − 税）÷（1 − 目标利润率）+ 税。也就是**按售价倒扣**，和引擎 `MARGIN_ON_REVENUE` 的口径一致；税不参与利润。
- 该工作簿里管理费按 8 个点、佣金按 1.5 个点手填，和系统预置（3% / 8% / 毛利的 30%）不同。需求方已明确：预置保留，逐项目可改（拍板结果 3）。

## 一条规则

**一页只做三件事，按做事的顺序排：找供应商询价 → 定报价 → 出文件。能自动带出来的不让人再填，对外发的照旧人批，界面一律中文。**

## Why

- 用户原话是「太复杂了」。复杂不在功能少，而在：九块东西没有先后、同一件事（找供应商）有三个入口、报价页把专业估算师才用得到的东西全摊给了每个人。
- Sunny 的投标有两种交法：有的要逐行填单价（官方价格表），有的只交一个总价、总价由货值 + 海运 + 关税 + 税等拼出来。现在的引擎只适合后者里最复杂的情形，逐行那一套又没存库，两头都不顺。
- 这一版主要给中国同事用，中英混杂直接增加了看错、点错的机会。

## What（八个 change）

所有 change 共同遵守：
- 只在 `isBidPageV2EnabledForOrg(orgId)` 为真时生效；为假时页面与今天逐字节一致（旧组件一个不删，只是不在新页面里挂）。开关写法照 `src/lib/tender-bid-workspace/flags.ts`（`TENDER_BID_PAGE_V2_ENABLED` + `TENDER_BID_PAGE_V2_ORG_ALLOWLIST`，名单为空 = 所有组织）。
- 不改计算口径：`computeQuote` 的结果在同样输入下不变，`QUOTE_ENGINE_CALC_VERSION` 不动。新界面只是换一种录入和展示方式。
- 新文案全部走「中文术语表」（附录 A）；见 BIDPAGE-8。

### BIDPAGE-1 `bid-page-v2-shell`：三步骨架 + 「下一步」提示（排第一）

- 新页面从上到下：顶部一条「下一步」提示 → ① 找供应商、询价 → ② 定报价 → ③ 出文件。每一步是一个可折叠分区，标题右侧一句话状态（例：「2 家已询价，1 家已回」「我方报价 12,345.00 加元，已定」）。默认展开「下一步」指向的那一步，其余收起。
- 「下一步」由确定性规则算出，不调模型。规则按先后命中第一条：招标要求还没批准 → 「先去『招标要求』确认要求」；项目没有关联供应商 → 「添加供应商或起草询价」；有供应商但没发过询价 → 「起草询价」；已发询价、无回复 → 「等供应商回复（已等 N 天）」；有供应商报价、没有报价草稿 → 「开始做报价」；有草稿未定 → 「检查后定为我方报价」；已定 → 「导出价格表 / 生成投标文件」。每条带一个按钮，直接跳到对应分区并展开。
- 版本历史按钮移到页面右上角的「更多」里。管理员才关心的运行信息（引擎版本、计算版本号一类）在新页面不显示。
- 只读接口：新增 `GET /api/projects/[id]/bid-page-summary`（或并入既有只读接口，实现者定），聚合三步的一句话状态与「下一步」；金额字段只对有 `project:cost:read` 的人返回，其余人拿到的是「已定 / 未定」这类不含数字的状态。

### BIDPAGE-2 `bid-page-sourcing-step`：第 ① 步「找供应商、询价」合成一块

- 把 `TenderSourcingEntry`、`ProjectSupplierLinks`、`ProjectInquirySection` 三块的功能合到一个分区，只留一张「本项目的供应商」表：供应商 | 来源（自己添加 / 系统寻到 / 进口线索）| 询价状态（未询 / 已起草待批 / 已发 / 已回）| 报价（有成本权限才显示）| 操作。
- 状态只留用户用得上的：`project-supplier-links.tsx` 的「候选 / 短名单 / 入选 / 未入选」在新页面收成「在用 / 不用了（可填原因）」。存储里的原值不改，只是展示归并（短名单、入选、候选 → 在用；未入选 → 不用了）。
- 供应商库是空的也能往下走：表上方一个「添加供应商」（名称 + 邮箱两项必填，其余可后补，写入既有 `Supplier` 并关联本项目），以及「让系统去找」（触发既有供应商情报运行；未开通时按钮不出现，不显示报错）。情报页签的寻源建议卡（`sourcing-suggestions-card.tsx`）在这里放一个摘要入口：「系统找到 N 家可能的供应商，查看」，点开是原卡片，不复制逻辑。
- 询价仍从既有抽屉 `rfq-web-entry-drawer.tsx` 发起，入口改成表格右上角一个主按钮「起草询价」和每行的「向这家询价」。**出站规则一字不改**：起草后是一张待批卡，人点了才发。
- 修文案：「回复截止」一栏在 `replyBy` 为空时区分两种原因——项目确实没有截标日 → 「请尽快（项目没有截标日）」；询价单没生成成功 → 显示那一次的真实原因（要求未确认、附件超限等），不再说「项目没有截标日」。「去『需求』…」统一改成「去『招标要求』…」（四处，见依据）。
- `ChinaSupplierBriefPanel` 不进新页面（去向以 #544 为准，见「与在途工作的关系」）。

### BIDPAGE-3 `quote-line-mode-persist`：报价做法一「逐行报价」，成本存进系统

适用：招标方给了价格表、要逐行填单价的项目（只供货居多）。

- 新建报价时先问一句「这个标怎么交价？」——**逐行报价**（招标方有价格表，每行填单价）/ **只报总价**（BIDPAGE-4）。再问业务类型：只供货（默认）/ 供货加安装 / 长期供货协议。选择存在 `ProjectQuote.engineJson`（在 `engineConfigSchema` 里加可选字段，如 `entryMode: "LINE" | "LUMP_SUM"`；旧报价没有这个字段 → 按现在的界面打开，归入「专业模式」）。
- 逐行表默认 7 列：品名 | 数量 | 供应商报价（原币）| 到手单位成本（加元）| 我方单价 | 行合计 | 毛利率。行来自招标要求里已确认的价格表（`src/lib/tender-price-schedule/`）；没有价格表时可粘贴或手加行（复用 `src/lib/tender-bid-workspace/paste-import.ts`、`line-entry.ts`）。
- 「供应商报价」优先从第 ① 步已回的询价里选（选哪家的报价由人点），也可手填；手填时必须选证据类别（已签报价 / 平台标价 / 零售价 / 估计，词表在 `tender-bid-cost/contract.ts`）。
- 表下方一小块「共用参数」：汇率、海运费、报关费、关税率、国内运费，以及三项预置（管理费 3%、资金年化 8% × 月数、提成 = 毛利的 30%）和现金备用金 1%——预置值照 `templates.ts`，可逐项目改，旁边一句话说明算法。共用费用按既有分摊规则摊到各行（`tender-bid-cost/line-cost.ts`、`freight.ts`、`pricing.ts`）。
- 顶部四个数：报价合计 | 成本合计 | 利润 | 毛利率。没有成本权限的人只看到报价合计。
- **成本存库**：逐行成本输入与核算结果写入既有 `QuoteCostLine`（成本类别按 `tender-bid-cost/contract.ts` 已对齐的类别）与 `QuoteLineItem`（公开卖价行，`sourceJson` 记溯源），读写一律过 `requireQuoteAccess`。不再写浏览器本地存储；`BidIntelligenceRoom.summaryJson.bidWorkspace` 仍然只放非财务内容，不许把成本写进去。逐行核算与引擎汇总两条算路的合计必须对得上（用 `tender-bid-cost/reconcile.ts` 的做法做一致性校验，对不上就在页面顶部明说差多少、差在哪一项，不静默取其一）。
- 发现浏览器里有旧的本地草稿（`costDraftStorageKey`）时，提示一次「发现这台电脑上有未保存到系统的成本草稿，导入到这份报价？」，由人点了才导入；不自动上传。
- 导出：「按招标方价格表导出」（`official-export.ts`）放在这一步底部，只在报价已定后可用。
- 「专业模式」：原 `PricingControlCenter` 完整保留，从报价右上角「更多 → 专业模式」进入，供供货加安装的大项目和长期供货协议使用；其文案中文化见 BIDPAGE-8。

### BIDPAGE-4 `quote-lump-sum-mode`：报价做法二「只报总价」

适用：招标方只要一个总价，总价由货值、海运、关税、安装、税等拼成（对应 Sunny 的「报价分析总表」）。

- 界面是一张「总价构成表」，一行一个大项：项目 | 金额（或比例）| 备注。开始只有 4 行：货品、海运费、关税、销售税；其余通过「添加一项」从中文清单里选——国内运费、报关费、加拿大境内运费、包装、安装、测量、深化图、设备 / 场地、保函、保险、清洁、差旅、项目管理、售后预留、下错单 / 漏单预备金、其它。**不预置空行。**
- 每一项落到既有 `QuoteCostLine` 的既有类别与计算方式（如 货品 → `PROCUREMENT`，海运 → `FREIGHT`，关税 → `DUTY`，保函 → `BOND`，预备金 → `CONTINGENCY`，清洁 → `OTHER`），不新增类别、不新增计算方式。销售税走既有 `computeTax`（`engineJson` 的税配置），不当作成本行。
- 三项预置 + 现金备用金默认带上、可改、可关（同 BIDPAGE-3 的说明文字）。
- 定价一行：「目标毛利率（按售价）」+ 结果「税前报价 / 销售税 / 含税总价」，下方一句话写出算式：税前报价 = 成本合计 ÷（1 − 毛利率）；含税总价 = 税前报价 + 税。旁边是 BIDPAGE-5 的「AI 建议」。
- 货品一项可以展开成明细（型号 × 数量 × 单价），也可以直接填一个总数；从询价回复里选报价的做法同 BIDPAGE-3。
- 逐行与总价可以互转一次：逐行 → 总价（各行按类别汇总）随时可以；总价 → 逐行只在货品已有明细时允许，否则提示先补明细。

### BIDPAGE-5 `quote-margin-advice-market`：AI 毛利建议改成「先查市场，再给数」

- `adviseMargin` 的输入增加：货品品类与规格关键词（取自成本 / 报价行说明）、项目内已有的市场依据（既有情报：历史授标价、预计中标价、参考价——只读取已入库的记录，不新发检索）、以及一次网络检索（照 `adviseDutyRate` 的 Tavily 用法，最多 2 条查询）。
- 输出增加：品类判断（大宗通用 / 常规 / 特殊定制）、建议值、建议区间（低 – 高）、把握程度（高 / 中 / 低）、理由、出处链接。范围从 15%–30% 放宽到判断点 1 的默认值；大宗通用品类允许给到个位数。
- 没有任何市场依据时不许装作查过：照样给一个只按成本结构的建议，但把握程度固定为「低」，并写明「没有查到市场价格依据，仅按成本结构估计」。未配置检索时同理，不报错。
- 只建议、不落库、不自动采用：人点「采用」才写入报价的毛利率；采用时在既有审计里记一笔「采用 AI 建议 X%」。建议本身不存。
- 这是对一个已登记模型调用的改动（提示词、输入、新增至多 2 次检索），按硬纪律第 7 条在登记处更新，并写明单次点击的调用上限：2 次检索 + 1 次模型。不做自动触发，只在人点「AI 建议毛利率」时调用。

### BIDPAGE-6 `quote-one-step-confirm`：定报价只点一次

- 新页面里，草稿报价只有一个主按钮：
  - 有批准权限（`project:cost:review`）的人看到「定为我方报价」：点一次 = 提交 + 批准，同一事务里沿用 `syncTenderBidPointerTx`；项目里已有另一份我方报价时，同一次操作改选这一份。弹一次确认，写明「报价合计 X，定了以后内容锁定，要改需另起新版」。
  - 没有批准权限的人看到「提交给负责人」：报价进入待批准，负责人收到既有通知，在同一位置看到「批准并定为我方报价 / 退回」。
- 状态机 `QUOTE_TRANSITIONS` 不改，只是把两次迁移放进一次点击；每次迁移照旧各写一条审计。既有独立接口（`status`、`select-bid`）保留。
- `TenderOurBidCard` 的内容并入第 ② 步分区标题下的一行（「我方报价：第 N 版，X 加元，谁、何时定的」+「另起新版」），不再单独占一块。
- 「已中标 / 建项目预算」那一组动作（`award`）不在这一页出现，留在专业模式。

### BIDPAGE-7 `bid-page-documents-step`：第 ③ 步「出文件」

- `ProjectGenerateMenu` 的八种文件按用途分三组显示：**交给招标方**（投标文件起草、澄清问题清单）、**发给供应商**（询价单、技术确认表）、**内部用**（分析师备忘录、内部项目分析、同事任务单）。「国内供应商简报」的去留以 #544 为准。
- 每个文件一行：名称 | 一句话用途 | 上次生成时间 | 生成 / 重新生成 / 下载。交给招标方的文件正文语言不变（英文提交稿照旧）。
- 只换展示与分组，不改生成逻辑、不新增文件类型。

### BIDPAGE-8 `bid-page-zh-copy`：全中文 + 守卫测试（最后做）

- 按附录 A 的术语表，把新页面涉及的全部界面文字改成中文，包括专业模式（`pricing-control-center.tsx`、`cost-import-panel.tsx`、`customer-quote-builder.tsx`、`tender-our-bid.tsx`、`quote-engine-section.tsx`、`quote-budget-card.tsx`）、接口返回给界面的报错文字、`CALCULATION_TYPE_LABELS` / `PRICING_METHOD_LABELS`，以及新建报价时模板行的说明（`templates.ts` 改为中文说明；已存在报价里的旧英文行说明不回填，展示时按「类别 → 中文名」兜底）。
- 可以保留原文的只有：币种代码（CAD、CNY…）、贸易术语（FOB、DAP…）、海关编码、产品型号与品牌、供应商与招标方的名称、招标文件原文引用、交给招标方的英文文件正文。给加拿大客户的报价单（`quotation-html.ts` / `quotation-pdf.ts`）语言不在本任务范围。
- 守卫测试：对新页面的组件源码与文案常量做一次扫描，出现连续 3 个以上英文字母且不在白名单（上一条 + 附录 A 的例外）里的界面字符串即失败。测试在既有注册处登记（硬纪律第 8 条）。
- 旧的「外贸标准报价」：按判断点 4 的默认处理。

## 判断点（都有默认，不阻塞）

| # | 问题 | 默认 |
|---|---|---|
| 1 | AI 毛利建议允许的范围 | 5%–40%；超出夹回并注明「已按上下限收窄」 |
| 2 | 没有批准权限的人能否自己定报价 | 不能，走「提交给负责人」 |
| 3 | 总价表要不要并排多列（如今年价 / 明年价、供应商甲 / 乙） | 本期不做；需要对比时「复制一份报价」，两份并排看合计。后续队列第 1 项 |
| 4 | 旧「外贸标准报价」在新页面怎么放 | 项目没有旧报价单 → 不显示；有 → 收在「更多 → 旧版报价单」，名字去掉 legacy |
| 5 | 下错单 / 漏单预备金要不要默认带上 | 不默认；在「添加一项」里，带出时默认按直接成本的比例计，比例由人填 |
| 6 | 浏览器里的旧本地成本草稿 | 提示一次、人点了才导入；不导入也不删 |

## 拍板结果（Evan，2026-11-22）

1. 一次性全部改完，单独开一条轨道做；八个 PR 都合并后一起打开。
2. 两种业务都有，只供货多 → 默认「只供货」。
3. 管理费 3%、资金年化 8%、提成为毛利的 30% 这三项预置「一般的项目都可行，保留」；逐项目可改。
4. 有的项目只交一个总价，总价由货值、海运费、税等组成 → 增加「只报总价」做法（BIDPAGE-4）。
5. 要 AI 按市场调研给毛利推荐值：大宗商品低一些（举例 8%），特殊品类（如特殊面料）按市场价高一些（BIDPAGE-5）。
6. 成本数据存到系统里，换电脑、换人都能看到（BIDPAGE-3）。
7. 审批要简化（BIDPAGE-6）。
8. 界面不要中英混杂，翻成中文（BIDPAGE-8）。
9. 供应商库基本是空的，还得自己发邮件或去找 → 第 ① 步必须在空库下可用（BIDPAGE-2）。

## Impact

- 新增：`src/lib/bid-page-v2/`（开关、「下一步」规则、汇总视图，均为纯函数 + 一个只读接口）；新页面组件目录（实现者定名）；`engineConfigSchema` 的可选字段。
- 修改：`bid-tab.tsx`（按开关分流到新旧两套）；`advisors.ts` 与 `advise` 接口；`templates.ts`（中文说明、精简的起始行集合——旧模板函数保留给专业模式）；`rfq-web-entry-drawer.tsx` 及 `tender-rfq` 下四处文案；报价引擎各组件的文案。
- 不动：`computeQuote` 口径与 `QUOTE_ENGINE_CALC_VERSION`、`QUOTE_TRANSITIONS`、出站审批、数据库结构、定时任务。
- 开关关着时：零行为变化（每个 PR 的测试里都要有一条「开关关 → 渲染结果与改动前一致」）。

## 八条硬纪律在本任务里的落点

1. **零数据库结构改动**：只用既有表与既有 JSON 位。做不到就停下来报告，不要自己加列。
2. **出站先审批**：询价仍是待批卡；本任务不新增任何自动外发。
3. **不新增队列 / 定时任务**：「下一步」与汇总都是请求时现算。
4. **脱敏**：成本、供应商报价、毛利只经 `requireQuoteAccess` 的接口返回；汇总接口对无成本权限的人不返回任何金额。真实项目工作簿不进仓库、不进测试夹具（用下文「验收」里的合成数字）。
5. **不爬登录页**：BIDPAGE-5 的检索只用既有 Tavily 通道。
6. **邮箱分离**：不涉及，不改。
7. **确定性优先；模型调用需登记**：只有 BIDPAGE-5 动模型调用，按上文登记并写上限。其余全部确定性。
8. **测试注册**：每个 change 的新测试在既有注册处登记；BIDPAGE-8 的守卫测试同样。

## 与在途工作的关系（开工前先 `git fetch` 核对各 PR 是否已合）

- **#544 `supplier-docs-converge`**（供应商文件收敛，含「国内供应商简报」的去留）：BIDPAGE-2 / -7 以它的结论为准；它没合之前，新页面里不放 `ChinaSupplierBriefPanel`，也不删旧组件。
- **#533 `rfq-web-entry-spec-split`** 改 `rfq-web-entry-drawer.tsx`：BIDPAGE-2 等它合并后再动同一文件，或基于它的分支做。
- **#532 `pricing-helper-finance-gate`** 改报价表助手：新页面引用参考价时沿用它的权限门，不另写一套。
- **CHAIN-2e**（自动供应商运行的后续）与本任务的「让系统去找」按钮是同一能力的两个入口，按钮只调用既有接口。
- 「单一分析入口」「招标要求并入合规矩阵」两项改的是招标要求页，不在本任务内；本任务只读取「招标要求是否已批准」这一个状态。

## 上线顺序

1. BIDPAGE-1（骨架，开关关）→ 2. BIDPAGE-3（逐行 + 存库）→ 3. BIDPAGE-4（总价）→ 4. BIDPAGE-6（一次定价）→ 5. BIDPAGE-5（AI 毛利）→ 6. BIDPAGE-2（找供应商）→ 7. BIDPAGE-7（出文件）→ 8. BIDPAGE-8（全中文 + 守卫）。
2. 八个都合并后，先在预发（`qingyan-staging`）设 `TENDER_BID_PAGE_V2_ENABLED=1`、`TENDER_BID_PAGE_V2_ORG_ALLOWLIST=<Sunny 组织 id>`，按「验收」走一遍。
3. 预发通过后由 Evan / Lucas 本人在生产设同样两项并重新部署。**名单必须填 Sunny 的组织 id，不能留空**（留空 = 所有组织）。
4. **合并由实现者自行完成**（Evan 2026-11-22 18:01 授权，条件见「合并授权、交叉验证与交接」）。改预发 / 生产环境变量、打开开关仍由 Evan / Lucas 本人操作，实现者写清楚要设什么。

## 合并授权、交叉验证与交接（Evan 2026-11-22 18:01 追加）

**授权范围**：实现者可以自行合并本任务书的八个 PR（BIDPAGE-1 ～ 8），不必逐个等人点。授权只覆盖这八个；其它轨道的 PR（#532 ～ #539、#543 ～ #546、CHAIN-2e 等）不在内，照原规矩办。改环境变量、打开开关、对外发任何东西，仍然不在授权内。

**为什么敢放手**：仓库合并到 main 会自动部署到生产，所以每一次合并都是一次生产发布。能自行合并的唯一前提是「开关关着 = 零变化」这一条被独立证明了，而不是实现者自己说了算。

**每个 PR 合并前必须全部满足（缺一条就不合，停下来写进交接）**：

1. 四件套齐全，全量门禁全绿（不许跳过、不许改门禁本身来过关）。
2. 多维审查：至少六个子代理，各管一个维度，互相不看对方结论，也**不看实现者的自述**，只看任务书、四件套和 diff——
   ① 需求符合（逐条对任务书的 What 与验收）；② 计算正确（同样输入下 `computeQuote` 结果不变，新界面的数与专业模式一致）；③ 权限与脱敏（无成本权限的账号在页面和接口响应里都拿不到成本、毛利、供应商报价）；④ 开关关 = 零变化（旧页面渲染结果、旧接口响应与改动前一致）；⑤ 硬纪律八条逐条过；⑥ 中文文案与术语表。
   BIDPAGE-5 另加一个维度：模型调用登记、调用上限、无依据时不装作查过。
3. 交叉验证：再起一个没参与实现、没参与上面审查的子代理做「挑错」——任务是找出这个 PR 不该合并的理由，并亲自跑一遍关键验证（至少：全量门禁、开关关的对比测试、本 PR 对应的验收步骤），不采信任何人贴的结果。它的结论和六个维度有冲突时，以更保守的一方为准。
4. 每条审查意见都有去向：改了（指向提交）或不改（写明理由）。没有「稍后处理」。
5. 基于最新 main 重新跑过一次门禁（合并前 `git fetch`；main 动过就先变基再跑）。
6. PR 描述里写清：改了什么、怎么验证的（命令与结果）、哪些没验证到、回退办法。

**合并后**：确认生产部署成功；用只读方式确认开关仍是关的、「标书与报价」页与合并前一致；有异常立刻回退该 PR 并写进交接，不要带着问题接着做下一个。

**必须停下来问人的情况**：需要改数据库结构；需要改 `computeQuote` 口径或 `QUOTE_ENGINE_CALC_VERSION`；需要动其它轨道正在改的文件且对方未合并；审查与交叉验证结论冲突且无法用证据裁决；发现现有生产数据有问题；任务书本身有矛盾。

**整体交叉验证（八个都合并之后、交给人验收之前）**：起一组新的子代理，从 main 的最终状态出发，把「验收」九条逐条核一遍能在本地 / 测试里核的部分，并通读八个 PR 的合计 diff 找跨 PR 的问题（重复实现、文案不一致、漏掉的入口）。结果写成一份验收前报告：每条验收写「已验证（怎么验的）/ 只能在预发验证 / 未通过」。

**交接（hand-off）**：

- 新建并持续维护 `docs/QINGYAN_BIDPAGE_HANDOFF.md`，每合并一个 PR 更新一次，会话结束或上下文快用完之前必须更新。
- 固定内容：当前 main 提交号；八个 change 各自的状态（未开始 / 四件套 / 实现中 / 审查中 / 已合并，附 PR 号与分支名）；正在做的那个做到了哪一步、下一步具体是什么；判断点与不确定处各自的结论；已知问题与没验证到的地方；上线时要设的环境变量；**接手的人从哪一节开始读、第一条命令跑什么**。
- 只写核对过的事实。记不清或没验证的写「未核实」，不要凭印象补。
- 最后一个 PR 合并后，把验收前报告的结论并进交接，并在仓库总交接 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` 加一条指向本文件的索引。

## Out of scope

- 不改计算口径、不调预置比例的默认值、不新增成本类别。
- 不做多币种对比、供应商比价矩阵的自动打分（已有的寻源建议照用）。
- 不做总价表的多列并排（判断点 3）。
- 不动给客户的报价单 PDF、不动零售报价（Sunny 报价工具 QUOTE-1 那条线）。
- 不动招标要求页、情报页、工作台页。
- 不打开 `TENDER_BID_WORKSPACE_ENABLED`；新页面复用它的纯函数，不依赖它的开关与接口。若实现中发现必须依赖其接口，停下来报告。

## 验收

每个 PR：满足「合并授权、交叉验证与交接」里的六项合并前条件；开关关时零变化的测试在。

整体（预发，开关开，用一个测试项目，**不在真实供应商的询价卡上点批准发送**）：

1. 打开「标书与报价」页，只看到「下一步」+ 三个分区；页面上找不到英文界面词（附录 A 例外除外）。
2. 供应商库为空时：能在第 ① 步添加一家供应商（名称 + 邮箱）、起草询价、看到待批卡；不批准。
3. 新建报价 → 选「只报总价」「只供货」→ 只出现 4 行 → 填货品 800,000、海运费 60,000、关税 40,000（合成数字），关掉全部预置项，销售税 7%，目标毛利率 25% → 页面显示：成本合计 900,000.00；税前报价 1,200,000.00；销售税 84,000.00；含税总价 1,284,000.00；利润 300,000.00。
4. 同一份报价打开预置项（管理费 3%、资金 8% × 1 个月、现金备用金 1%、提成 = 毛利 × 30%）→ 四个数与「专业模式」里同一份报价显示的数完全相同（证明没有第二套算法）。
5. 新建报价 → 选「逐行报价」→ 行自动来自已确认的价格表 → 给两行填供应商报价与共用参数 → 四个数出现；换一个浏览器、换一个有成本权限的账号登录 → 看到同样的成本与结果。用没有成本权限的账号登录 → 只看到报价合计，接口响应里没有成本字段。
6. 点「AI 建议毛利率」→ 返回品类判断、建议值、区间、把握程度、理由，有出处时带链接；断开检索配置再点 → 仍有建议，把握程度为「低」并写明没有市场依据；不点「采用」时报价的毛利率不变。
7. 有批准权限的账号点「定为我方报价」一次 → 报价变为已批准、成为我方报价、分区标题显示版本与金额；审计里有提交、批准、选定各一条。没有批准权限的账号只看到「提交给负责人」。
8. 第 ③ 步文件分三组；报价已定后「按招标方价格表导出」可用，导出的金额与逐行表一致。
9. 把开关关掉 → 页面回到改版前的样子，已存的报价数据都还在，从旧界面能打开。

## 不确定处（实现前先核对，结果写进各自的 design.md）

1. 逐行核算（`tender-bid-cost`，定点运算）写回报价引擎（`computeQuote`，浮点 `round2`）后，两边合计可能差到分位。BIDPAGE-3 要先定一边为准（建议以引擎为准、逐行表显示引擎结果），并给出差异上限与处理办法。
2. `engineConfigSchema` 加可选字段是否会让旧版本前端 / 旧快照校验失败，需读 `service.ts` 的读写路径确认。
3. 「回复截止」文案问题的根因是依据里的推断，需用一个有截标日、但要求未确认的项目复现后再改。
4. 逐行模式下预置的四项比例（尤其「提成 = 毛利 × 30%」）怎么摊到各行：已核对 `tender-bid-cost/pricing.ts` 的文件头，它只有「毛利率 / 成本加成」和「预备金」两类，没有管理费、资金使用、提成——这四项只在引擎里有。所以逐行表的行毛利率需要定一个口径（建议：行卖价 − 行到手成本 − 按成本比例分摊的共用费用，并在表头注明），顶部四个数一律取引擎结果。口径写进 design.md 后再动手。
5. 生产上 `TENDER_QUOTE_ENGINE_ENABLED` 已开（页面能看到招投标报价区）；Sunny 现有报价里有没有已批准的，决定 BIDPAGE-6 改选逻辑的回归样本——请用只读查询确认数量，不要改数据。
6. 既有情报里「预计中标价 / 历史授标价」对 Sunny 的项目多数为空（省级 / 市级来源刚接上），BIDPAGE-5 在这些项目上大概率落到「把握程度低」。这是如实表现，不要为了好看放宽判定。
7. 需求方提供的真实工作簿里，管理费（8 个点）与佣金（售价的 1.5 个点）的算法和系统预置不同。需求方已选择保留预置；若 Lucas 之后要「按售价的固定点数」这种提成算法，引擎里对应的是 `PERCENT_OF_REVENUE`，届时只是多一个预置选项，不在本期。

## 附录 A · 中文术语表（界面上只出现右列）

| 现在的写法 | 改成 |
|---|---|
| Pricing Control Center | 报价测算 |
| Cost Builder | 成本明细 |
| Pricing Method | 定价方式 |
| Target Margin %（on selling price）/ MARGIN_ON_REVENUE | 目标毛利率（按售价） |
| Markup %（on cost）/ MARKUP_ON_COST | 成本加成率（按成本） |
| Our Bid / Tender Bid | 我方报价 |
| Approved Quote | 已批准的报价 |
| Tender Integration | （删去，并入「我方报价」一行） |
| draft / review / approved / superseded / awarded / cancelled | 草稿 / 待批准 / 已批准 / 已被新版替代 / 已中标 / 已作废 |
| Project Supply & Install | 供货加安装 |
| Supply Only | 只供货 |
| Standing Offer | 长期供货协议 |
| Procurement / Product | 货品（供应商货值） |
| China domestic freight | 国内运费 |
| Ocean freight | 海运费 |
| Customs brokerage | 报关费 |
| Duty | 关税 |
| Canada inland freight | 加拿大境内运费 |
| Packaging | 包装 |
| Labour / Installation / Measurement | 人工 / 安装 / 测量 |
| Engineer / Shop drawing | 深化图 |
| Permit / Testing / Inspection | 许可 / 检测 / 验收 |
| Project Manager | 项目管理 |
| Insurance / Bond | 保险 / 保函 |
| Travel | 差旅 |
| Warranty / After-sales reserve | 售后预留 |
| Cash allowance | 现金备用金 |
| Contingency | 预备金 |
| Financing / Admin / Commission | 资金使用 / 管理费 / 销售提成 |
| Scenario | 情景对比 |
| Cost Import / Source Documents | 导入成本 / 来源文件 |
| Customer Quote | 给客户的报价单 |
| advisory | 仅供参考 |
| legacy 报价单 | 旧版报价单 |
| China Brief | （随 #544 定） |
| RFQ | 询价 |
| RFI | 澄清问题 |
| 价格表单位 Each / Pack / Box / Roll / Pair / Set / Case / Bag / kg / m / ft / sqft | 保留原文（与招标方价格表一致，导出原样写回），下拉附中文：个 / 包 / 盒 / 卷 / 双 / 套 / 箱 / 袋 / 千克 / 米 / 英尺 / 平方英尺（BIDPAGE-3 补；BIDPAGE-8 守卫列为例外） |
| 加拿大税名 GST / HST / PST | 保留原文（BIDPAGE-3 补） |
| 币种代码 CAD / CNY / USD / EUR / GBP | 加元 / 人民币 / 美元 / 欧元 / 英镑；选币种处写「人民币（CNY）」（BIDPAGE-3 补） |
| Total Bid / Estimated Cost / Gross Profit / Gross Margin / Markup | 税前报价 / 成本合计 / 利润 / 毛利率 / 加成率（与新页面同一叫法；BIDPAGE-8 补） |
| Cash Required / Financing Cost / Quote Version | 资金占用 / 资金使用 / 报价版本（BIDPAGE-8 补） |
| Cost Breakdown / Unit Economics / Quantity Tiers / MOQ / FX | 成本构成 / 单位经济 / 数量分级 / 起订量 / 汇率（BIDPAGE-8 补） |
| Landed / piece · box · container；Cost / Sell per Piece · Box；Containers (L1) | 每件 / 每箱 / 每柜到手成本（与新页面同一叫法）；每件 / 每箱到手成本、售价；柜数（第一级）（BIDPAGE-8 补） |
| Award（标记 awarded）/ Financial Performance / Budget vs Actual / Original Budget | 标记中标 / 项目财务表现 / 预算对比实际 / 原始预算（BIDPAGE-8 补） |
| Upload → Extract → Review → Confirm / Suggested Category | 上传 → 抽取 → 审核 → 确认 / 建议类别（BIDPAGE-8 补） |
| RECONCILIATION_MISMATCH / CURRENCY_CONFIRMATION_REQUIRED / AMBIGUOUS_AMOUNT_COLUMN | 对账不符 / 要确认币种 / 金额列不明（BIDPAGE-8 补） |
| Quote header / Terms & Conditions / exclusions / assumptions | 报价单抬头 / 条款 / 不包含的内容 / 前提假设（BIDPAGE-8 补） |
| 编辑区栏名 Section / Item / Description / Qty / Unit price / Amount / Opt / Allow / Tax | 分组 / 项目 / 说明 / 数量 / 单价 / 金额 / 可选 / 暂列 / 计税；给客户看的预览、合计一行与分组名（Section A — Base Work 等）照旧英文（BIDPAGE-8 补） |
| Margin risk / LOW · MEDIUM · HIGH / SUBCAT | 毛利风险 / 低 · 中 · 高 / 标记组（BIDPAGE-8 补） |
| 模板行 Removal、Caulking、Painting repair、Foreman、Overtime、Lift、Fence / Protection、Garbage bin、Parking / Delivery、Testing / Inspection / ESA | 拆旧、打胶、补漆、工长、加班、升降车、围挡与成品保护、垃圾箱、停车与送货、检测与验收（含电气安全检验）（BIDPAGE-8 补；全表在 `src/lib/bid-page-v2/zh-copy/templates.ts`） |
| 情景 Aggressive / Recommended / Target | 进攻 / 推荐 / 目标（BIDPAGE-8 补） |
| Customs / container（「清关」） | 报关/柜（统一写「报关」；BIDPAGE-8 补） |
| 业务类型 INSTALL_ONLY / SERVICE / CUSTOM | 只安装 / 服务 / 自定义（BIDPAGE-8 补） |
| 关税建议的 confidence | 把握程度（高 / 中 / 低）（BIDPAGE-8 补） |
| 修订版本（Revise） | 另起新版（与新页面同一叫法；BIDPAGE-8 补） |

实现中遇到表里没有的英文界面词：先按最直白的中文翻，记进本表，随 PR 一并提交。

## 附录 B · 后续队列（不属于本任务书的 change）

1. 总价表并排多列对比（今年价 / 明年价、供应商甲 / 乙）。
2. 按售价固定点数计提成的预置选项。
3. 供应商回复邮件自动读出报价、填进「供应商报价」列（依赖邮箱助手 MAIL-1 那条线）。
4. 工程量表（按楼层 × 型号数数量）导入成逐行表的行。

---

## 附录 C · 开工前核对与拍板补充（2026-11-22，入库时追加）

实现会话在 main `13c7ed33`（#546 合并后）上逐条核对了「依据」（引用的文件、行号、行数、模板行数、菜单八种文件均属实），并发现下列问题。A / B / C 三条命中「任务书本身有矛盾 / 要动其它轨道正在改且未合并的文件」，已停下来问；**Lucas 2026-11-22：「A、B、C 都按你推荐」**。D ～ K 有默认做法，按默认执行。

| # | 问题（核对出的事实） | 结论 |
|---|---|---|
| A | 「开关关 = 页面逐字节一致」与几处改动矛盾：BIDPAGE-2 的「去『需求』」四处（`web-entry-pure.ts`、`attachment-view.ts`，后者网页与 Muse 共用）与「回复截止」（询价抽屉新旧页面共用）；BIDPAGE-5 的 `adviseMargin` 与 advise 接口（专业模式在用）；BIDPAGE-8 的专业模式六个组件、`CALCULATION_TYPE_LABELS` / `PRICING_METHOD_LABELS`、接口报错、`templates.ts` 新建报价的行说明——都是新旧共用的代码 | **拍板：以开关为唯一分界。** 共用代码里的新行为一律按 `isBidPageV2EnabledForOrg(orgId)` 分流：组件由新页面传标记（旧页面不传 = 原样），服务端文案与模板按组织开关选。开关关着时旧页面、旧接口、Muse 文案逐字不变。新旧两份文案并存，正式打开后另起小 change 删旧版 |
| B | 新旧页面分流必须改 `bid-tab.tsx`（#544 正在改：删简报面板）或项目页 `src/app/(main)/projects/[id]/page.tsx`（#539 CHAIN-2c 正在改：第 142 / 320 / 343 / 710 行附近）之一 | **拍板：改 `page.tsx`**，只换一个 import 与第 731 行一处，指向新的入口组件（关着时原样渲染旧 `BidTab`）；`bid-tab.tsx` 一个字不动。与 #539 的改动相距十几行，无文本冲突。BIDPAGE-7 要碰 `project-generate-menu.tsx`（#544 在改）——到时 #544 仍未合并就再问 |
| C | 任务书写「金额只给有 `project:cost:read` 的人」，但项目角色 viewer / tester 也有这个权限（`src/lib/rbac/permissions.ts` 第 182、193 行），几乎所有项目成员都能看到成本；与 CHAIN-2e（Evan 2026-11-22：完整成本视图只给有财务查看权的人）冲突 | **拍板：新页面所有金额 = `requireQuoteAccess` 的 `internal_cost` 且 `resolveFinancePrivilege(...).canReadAll`**（与 #532 同一判定，函数已在 main：`src/lib/project-finance/access.ts`）。编辑 / 批准仍走 `requireQuoteAccess`，CHAIN-2e 将来改那里时新页面自动跟上。专业模式与旧接口的口子留给 CHAIN-2e |
| D | BIDPAGE-6「负责人收到既有通知」——没有这个通知（`transitionQuote` 提交待批只写审计与台账，全仓库无消费者） | 默认：只在新页面提交时给项目负责人发一条站内通知（`Notification`，不外发，零 schema） |
| E | BIDPAGE-5「在登记处更新」——仓库里没有模型调用登记处（`openspec/config.yaml` 硬纪律第 7 条只写了 KPI-2 一个例外） | 默认：调用上限（每次点击 2 次检索 + 1 次模型）写进 BIDPAGE-5 规格，并加源码断言测试数调用点；`config.yaml` 第 7 条要不要补一句由 Evan 改 |
| F | 「#533 改 `rfq-web-entry-drawer.tsx`」不对：#533 只改规格 `tender/rfq-web-entry`（拆一条要求并改名） | 默认：BIDPAGE-2 的规格增量若碰 `tender/rfq-web-entry`，在 #533 未合并时避开它正在拆的那两条 |
| G | BIDPAGE-7「发给供应商（询价单、技术确认表）」——#544 会停用技术确认表、把询价 PDF 改为「供应商询价单」 | 默认以 #544 为准：合了就跟它；没合就按现在的菜单分组，不加不减 |
| H | BIDPAGE-3 写 `QuoteLineItem`——这张表归「给客户的报价单」（`customer-quote.ts` 会整组删改非内部行），且 `reviseQuote` 复制时丢 `sourceJson` / `section` / `optional` / `allowance` / `taxable` | 默认：逐行模式的行身份放 `QuoteCostLine.metadata`（另起新版照抄），每行单价读取时由引擎结果现算，不写 `QuoteLineItem` |
| I | 项目页已有「下一步」卡（FLOW-H1，`src/lib/tender-next-step/`，开关 `TENDER_WEB_NEXT_STEP_ENABLED`），任务书未提 | 默认：BIDPAGE-1 复用它的取数，规则按任务书七条单独成表；保留锚点 `bid-quote-area`，旧卡跳转照常 |
| J | 不确定处 5 要只读查生产——实现会话连不上生产库 | 默认：回归样本用合成数据覆盖「0 份 / 1 份 / 已有另一份我方报价」；交接里写一条只读查询给 Lucas / Evan 跑 |
| K | 预发验收、线上页面、Sunny 组织 id——实现会话都访问不到 | 默认：交接写清要设的两项环境变量，组织 id 留空待填。合并后的「生产部署成功」按 Lucas 2026-11-22：看 GitHub 上合并提交的部署状态即可 |

**不确定处 1 / 2 / 4 的核对结论**（BIDPAGE-3 的 design.md 正式写入）：

- 第 2 条：`engineConfigSchema` 是非严格 `z.object`（未知键剥除），`engineOf` 用 `safeParse`；加可选 `entryMode` 不会让旧数据或旧前端校验失败；`updateEngineQuote` 先合并 `engineOf(q)` 再 `parse`，旧前端回写时字段保留。唯一后果：回退 BIDPAGE-3 后旧代码下一次保存引擎配置会丢掉该字段，那份报价改按专业模式打开，数据不丢。
- 第 1 / 4 条：逐行模式只用引擎一套算法。逐行表是引擎成本行的另一种展示（一个价格表行 = 一条货品成本行）；共用费用按 `tender-bid-cost/freight.ts` 的分摊规则摊到各行（只用于显示）；资金使用 / 管理费 / 备用金 / 提成按到手成本比例摊，所以各行毛利率相同。行单价取到分、行合计 = 单价 × 数量；Σ行合计与引擎报价合计可能差几分钱，上限 Σ(数量 × 0.005)。顶部四个数一律取引擎；差额不为 0 时单列说明差多少、为什么差。后果：系统记的我方报价（引擎合计）与导出给招标方的价格表合计可能差几分钱。
