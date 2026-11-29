# Design：AI 毛利建议先查市场再给数（BIDPAGE-5）

## Context

动机见 proposal「Why」。开工前核对过的现状（行号以 main `96113ce4` 为准）：

- **既有毛利建议**：`src/lib/quote-engine/advisors.ts` 的 `adviseMargin`：
  - 只把报价类型、币种、报价名、成本合计与按类别的成本结构交给模型；
  - 提示词写死 15%–30%，返回值再夹一次；
  - 唯一调用方是专业模式的 `POST /api/projects/[id]/quote-engine/[quoteId]/advise`（`{ kind: "margin" }`），守卫只要编辑权限，不看财务查看权；
  - 专业模式 `pricing-control-center.tsx` 的「采用」只把数填进输入框，保存时不记来自 AI。
- **关税建议** `adviseDutyRate` 用文件里自带的一份 Tavily 调用。`src/lib/tender-intel/tavily-client.ts` 文件头写明它是「全库唯一实现、禁止再出现第四份复制」，advisors 那份是已登记的债。
- **市场依据**：库里已入库、可只读的有三处，都不受财务门约束。
  - 授标记录 `AwardRecord`：组织级，按采购方挂；开关 `isT4AwardSchemaReady()`。
    - 他人授标用 `listOthersAwardsForBuyer`（`src/lib/tender-intel/sourcing-suggestions.ts:103`）；
    - 可比分组用 `deriveAwardIntelligence`，只认已确认的记录；
    - CHAIN-2 的纯函数 `buildAwardColumn` 再按同采购方、非空币种、不少于 3 个样本筛（`sourcing-suggestions-pure.ts:170`）。
  - 调查室 `BidIntelligenceRoom.summaryJson`：
    - `marketPricing`：外部情报的市场价格，来源原文与原币种，由 `buildMarketColumn` 只读整理，最多 5 条；
    - `incumbentLead.priceBandCad` / `vendorPriceBenchmark`：由 `readPricingBenchmark` 合并（`src/lib/tender-pricing/project-context.ts:49`）；
    - `pricingInputs.competitorPriceCad`：报价表助手存的对手价。
  - 库里没有「预计中标价」这个字段。
- **毛利存在哪**：逐行与总价两种报价都把目标毛利率存在 `ProjectQuote.pricingRate`（定价方式 `MARGIN_ON_REVENUE`）。保存用「按读取时的修改时间 `updateMany` → 0 行 → 409」，之后 `snapshotQuote` 重算快照，再写一条 `quote_updated` 审计（`lump-sum/service.ts:221-252`、`quote-line/service.ts:348-370`）。专业模式保存的审计只记 `sellingPrice` 与条数，不记毛利率。
- **模型调用**：
  - 仓库里没有模型调用登记处（任务书附录 E），硬纪律第 7 条只列了 KPI-2 与 TREE-0 两个例外；
  - `createCompletion` 在带 `orgId + userId` 时先做月度 AI 费用预检，超了就抛错。
- **FIX-26**（分支 `claude/zen-turing-azudvx-fix26-impl`，未合并）：审计详情的读取侧裁剪按键名藏成本与毛利，清单里有 `targetMarginPct`、`marginPct`。它另有一条守卫测试扫全仓 `logAudit` 字面量里像钱的键。

## Goals / Non-Goals

**Goals:**
- 新页面 ② 两种编辑器旁边有「AI 建议毛利率」：人点一次，最多 2 次检索 + 1 次模型，返回品类、建议值、区间、把握程度、理由与出处。
- 没有市场依据时，把握程度由代码固定为「低」并写明原因，不靠模型自觉。
- 「采用」写库，带修改时间核对，留一条只用结构化键记毛利率的审计。
- 开关关着时零变化；专业模式的毛利建议在任何情况下都与改动前逐字相同。

**Non-Goals:**
- 不改 `src/app/api/projects/[id]/quote-engine/[quoteId]/advise/route.ts`、`src/components/quote-engine/pricing-control-center.tsx`、`adviseDutyRate`、`advisors.ts` 里那份 Tavily 调用。
- 不改 `src/lib/tender-intel/sourcing-suggestions.ts` / `sourcing-suggestions-pure.ts` / `award-intelligence.ts` / `tender-pricing/project-context.ts`：只 import 它们已导出的函数。
- 不改 `computeQuote`、`QUOTE_ENGINE_CALC_VERSION`、`src/lib/quote-engine/service.ts`。
- 不改 `src/lib/bid-page-v2/next-step.ts`、`bid-page-summary`、BIDPAGE-6 的 `quote-confirm/*`。
- 不改 `openspec/config.yaml`。
- 不加限流；只靠按钮在请求中不可再点，加上既有月度预算预检。

## Decisions

### D1：新页面走自己的两个接口；`adviseMargin` 仍是唯一的毛利建议调用点

- **做法**：
  - 新页面调用新接口 `POST …/bid-page/quotes/{quoteId}/margin-advice`。服务层先收集市场依据（D2、D3）、做检索（D4），再调用 `adviseMargin`，传入新增的可选字段 `market`。
  - `adviseMargin` 多两个可选输入：
    - `market`：关键词、依据列表、检索结果；
    - 第二个参数 `deps`：换掉模型调用，供测试零网络。
  - 不传 `market` 时，提示词、用户输入、`maxTokens`、`temperature`、夹取 15–30、返回对象都与改动前逐字相同。测试把发给模型的两段提示词与冻结的原文逐字比对。
  - 传 `market` 时，换一套提示词，返回模型原样给出的字段，不夹取；整理交给 D5 的纯函数。
  - 源码里 `createCompletion(` 仍只有 2 处，即关税与毛利，有源码断言测试看住。
- **否决 A：给专业模式的 advise 接口按开关分流。** 决定 A 允许按组织开关改共用代码，但：
  - 专业模式 advise 只要编辑权限、不看财务查看权；
  - 它的「采用」不写库、不记审计；
  - 它的界面不会显示把握程度与出处，会出现「建议 8%」却看不到「把握程度低」。
  - 专业模式中文化归 BIDPAGE-8。专业模式维持原样风险最小。
- **否决 B：另写一个函数，自带一次 `createCompletion`。** 等于新增一个模型调用点，与硬纪律第 7 条「不增加新的 LLM 调用」冲突。任务书把这件事定义为「对一个已登记模型调用的改动」。

### D2：市场依据只读已入库的三类，复用 CHAIN-2 的整理函数

- **做法**（`src/lib/bid-page-v2/margin-advice/evidence.ts`）：
  - 读一次项目（`clientOrganization`）和一次调查室 `summaryJson`（核对 `orgId`）。
  - **历史授标价**：
    - `isT4AwardSchemaReady()` 为真且有采购方时，`listOthersAwardsForBuyer` → `deriveAwardIntelligence` → `buildAwardColumn`；
    - 取 `status: "ok"` 的分组，最多 3 组；
    - 每组写「历史授标价（同一采购方、他人中标、N 个样本）：最低 / 中位 / 最高 + 币种」。
  - **市场参考价**：`buildMarketColumn(summaryJson.marketPricing)` 的 `ok` 条目，最多 5 条；每条写「市场参考价（外部情报，来源原文，未换汇）：品名 / 商家 / 价格原文 / 单位」。
  - **对手价与价格带**：
    - `readPricingBenchmark(summaryJson)` 有低 / 中 / 高任一值时 1 条，写明口径：现任价格带或联邦合同对标，CAD，N 个样本；
    - `pricingInputs.competitorPriceCad` 是有限正数时 1 条，写「对手价（报价表助手里人填的，CAD）」。
  - 每类单独 `try/catch`：出错当作没有，不报错。每条依据带 `kind`、中文口径与一句话，最多 10 条。
- **「预计中标价」的对应**：库里没有这个字段，用对手价与价格带代替；口径写在每条里，不合并成一个数（与 `SOURCING_PRICE_NOTE_ZH` 同一原则）。
- **否决：调用 `loadSourcingSuggestions`。** 它还会拉供应商排名与按财务门的落地价，偏重，且落地价是我方成本，不该进市场依据。也不改 `sourcing-suggestions.ts` 去导出它的私有加载函数。
- **否决：取建议时顺手跑一次情报检索。** 任务书写明「只读取已入库的记录，不新发检索」。

### D3：货品关键词

- **做法**：
  - 取这份报价里 `included` 且类别在 `PROCUREMENT_CATEGORIES` 或 `MATERIAL` 的成本行说明（与关税建议同一取法），去掉系统固定说明：
    - 总价报价的货品总数说明；
    - 各大项、共用费用、预置项的中文说明，用 lump-sum / quote-line 映射里导出的常量集合比对。
  - 再去掉看起来像金额的片段：货币符号后跟数字、数字后跟币种代码或「元 / 加元 / 美元」，以及项目采购方名称（不分大小写）。
  - 去重，最多 8 条，每条最多 80 个字。
- **否决：用项目名或一键分析里的产品短语。** 任务书限定「取自成本 / 报价行说明」；项目名常带采购方名称。

### D4：检索

- **做法**：
  - 走 `tavilySearch`（`src/lib/tender-intel/tavily-client.ts`），不加第四份复制，也不用 advisors 自带那份。
  - 只看 `hasWebSearchKey()`，与关税建议相同。
  - 有关键词时固定 2 条查询，两条并发：
    - 「前 3 个关键词 + `wholesale price` + 年份」；
    - 「第 1 个关键词 + `supplier price Canada` + 年份」。
  - 按网址去重，最多 8 条交给模型，每条摘要截到 400 字。
  - 没有关键词、没配置、超时或出错：检索结果为空，`searched` 如实写，不报错。
- **否决：再要求外部情报开关 `TENDER_EXTERNAL_INTEL_ENABLED`。**
  - 任务书写「照 `adviseDutyRate` 的 Tavily 用法」，关税建议只看 key。
  - 检索词只有货品关键词，不涉及项目与采购方，外部情报开关管的是对外部数据源的定时 / 自动拉取。
  - 这条差异写进 proposal「与任务书的出入」第 5 条，可以改。

### D5：模型输出的整理是纯函数

- **做法**（`src/lib/bid-page-v2/margin-advice/contract.ts`）：
  - **品类**：`BULK | STANDARD | SPECIALTY` → 大宗通用 / 常规 / 特殊定制；别的值 → `null`（「没判断出品类」）。
  - **建议值**：不是有限数 → 422 解析错误；否则保留一位小数，夹到 [5, 40]，夹过就带「已按上下限收窄」。
  - **区间**：
    - 低、高缺失或不是数时等于建议值；
    - 低、高颠倒时互换；
    - 再夹到 [5, 40]，低高任一被夹也带收窄说明；
    - 最后低 = min(低, 建议值)，高 = max(高, 建议值)。
  - **出处**：只认模型给的、落在检索结果范围内的序号，按序号取标题与网址。
  - **把握程度**：
    - 用上的依据 = 库里依据条数 + 有效出处条数；
    - 为 0 → 「低」，并带固定一句「没有查到市场价格依据，仅按成本结构估计」，出处为空；
    - 否则取模型给的 `HIGH | MEDIUM | LOW`，别的值 → 「低」。
  - 理由截到 1200 字，考虑因素至多 4 条。
- **否决：让模型自己判断「有没有依据」。** 任务书第 6 条不确定处要求如实。规则放在代码里，测试能逐条打到。

### D6：「采用」直接写库

- **做法**（`POST …/margin-advice/adopt`，body `{ marginPct, baseUpdatedAt }`）：
  - 校验：`marginPct` 是 5–40 的数，保留一位小数；否则 400。
  - 取报价；只收逐行与总价报价（D8）；锁定 → 409，文案用 `frozenZh`。
  - 事务里按读取时的修改时间改：`updateMany({ where: { id, updatedAt: base, status ∉ FROZEN } })` 写 `pricingMethod: MARGIN_ON_REVENUE`、`pricingRate`。0 行 → 409「报价刚被别人改过…」，与两种保存同一句。
  - 事务后 `snapshotQuote` 重算快照，写审计（D7），返回新的修改时间与目标毛利率。前端随后重新读取编辑器视图，在 ② 一级写「已采用 AI 建议 X%」（沿用 BIDPAGE-6 把提示放在 `QuoteStep` 的做法，编辑器随新视图重挂时不丢）。
  - 编辑器有没保存的修改时，「AI 建议毛利率」与「采用」都不可点：建议是按库里的成本算的，采用会让编辑器里的改动作废。
- **否决 A：「采用」只把数填进输入框，等人保存。**
  - 保存时要把「来自 AI」一路带过去才能记审计；
  - 人改了数再保存，审计会写错；
  - 也不符合任务书「人点『采用』才写入报价的毛利率」。
- **否决 B：把建议存起来，「采用」时核对是不是那个数。** 任务书写明「建议本身不存」。代价见 Risks 第 1 条。

### D7：审计键

- **做法**：
  - `action: quote_updated`，`targetType: project_quote`；
  - `beforeData: { sellingPrice, targetMarginPct }`；
  - `afterData: { sellingPrice, targetMarginPct, via: "ai_margin_advice" }`。
  - 毛利率只放在 `targetMarginPct` 这个键里，不写进任何文字；不记理由、出处、依据、成本。
  - `targetMarginPct` 在 FIX-26 读取侧裁剪的清单里：FIX-26 合并后，没有财务查看权的人在审计详情里看到的是 `null`。FIX-26 的全仓审计键守卫测试也认这个键。
- **否决：写一句说明文字「采用 AI 建议 12%」。** 按键名裁剪藏不住文字里的数，会把毛利率漏给没有财务查看权的组织管理员。

### D8：两个接口的守卫与门

- **做法**：与 BIDPAGE-6 的四个接口同一写法：
  - `requireQuoteAccess(request, projectId, "edit")`，紧接着检查（FIX-21 写法）；
  - → `lineModeGate`：开关 / 招投标项目 404，内部成本 ∧ 财务查看权 403；
  - → 读请求体（zod）→ 服务。
- 报价类型的判断：
  - 不是逐行也不是总价时，`quoteType` 为 `CUSTOM` → 409「这份是旧版报价单（外贸标准报价），这里不给 AI 毛利建议」；
  - 其余 → 409「这份报价是在专业模式里做的，AI 毛利建议请在专业模式里用」。
- 取建议的前置：
  - 锁定 → 409；
  - `computeForQuote` 算不出 → 409「报价算不出来，先改好标红的行」；
  - `baseCost ≤ 0` → 422「成本合计为 0，先填成本再请 AI 建议」。
- 模型失败：
  - 抛错 → 502「AI 暂时不可用，请稍后再试；毛利率没有改动」；
  - 解析失败 → 422「AI 返回的内容读不懂，请再点一次；毛利率没有改动」。
- 两个接口都 `runtime = "nodejs"`；取建议的 `maxDuration = 60`，与专业模式 advise 相同。
- **否决：放宽到只要编辑权限（照专业模式 advise）。** 新页面 ② 的所有金额接口都过 `lineModeGate`（决定 C）；毛利按 FIX-25 口径属财务敏感。

### D9：页面

- **做法**：新组件 `src/components/bid-page-v2/margin-advice.tsx`，挂在两种编辑器「目标毛利率」输入框后面。
  - **按钮**：「AI 建议毛利率」。
    - 只在能改时出现；
    - 不可点时旁边写原因（spec「按钮的位置与可点条件」）；
    - 请求中写「正在查市场、算建议…（约半分钟）」，按钮不可再点。
  - **结果面板**：
    - 第一行写品类、建议值、区间、把握程度；
    - 下面依次是理由、考虑因素、出处链接（新窗口打开）、用到的市场依据（每条带口径）；
    - 没有依据时第一行下面写那句固定的话，收窄时写「已按上下限收窄」。
  - **按钮组**：「采用」「不采用」，后者只是关掉面板。
  - 面板以报价 id + 修改时间为 key：报价换了或保存过，旧建议就收起。
- **否决：一打开编辑器就自动取建议。** 任务书「不做自动触发」，每次都是计费调用。

### D10：调用上限怎么看住（任务书附录 E）

- **规格**：写明每次点击最多 2 次检索、1 次模型，只在人点时调用。
- **测试**：
  - 纯逻辑测试：换上假检索与假模型，数次数；数 `advisors.ts` 里 `createCompletion(` 的处数（2）；检查新页面源码里没有别处直接调用 `createCompletion` / `tavilySearch`，只有服务里那一处检索。
  - 渲染测试：挂载、保存、换报价都不请求取建议接口。
- **`openspec/config.yaml` 第 7 条**：要不要补一句「BIDPAGE-5 的毛利建议：人点一次最多 2 次检索 + 1 次模型」，由 Evan 改（附录 E）。报告里列出。
- **否决：自己改 `config.yaml`。** 那是 Evan 的约定文件。

## 与在途轨道

- **CHAIN-2e（#556）、FIX-26（`claude/zen-turing-azudvx-fix26-impl`）、TREE-3（#584）、FIX-24（#580）**：
  - 各分支对 main 的 `git diff --name-only` 都没有本 change 要改的文件：`advisors.ts`、`bid-page-v2/**` 源码、`quote-step.tsx`、`lump-sum-editor.tsx`、`sourcing-suggestions*`、`project-context.ts`；
  - 只有 CHAIN-2e 与 FIX-26 改 `bid-page-v2/__tests__/next-step.test.ts`，本 change 不碰；
  - 共同改动的只有 `scripts/test-all.sh`、`scripts/test-ci-unit.sh` 的追加行，接在 BIDPAGE-6 的行之后。
- **FIX-26**：
  - 本 change 新写的审计键 `targetMarginPct` 在它的裁剪清单里，`sellingPrice` 在它的可见名单里；
  - 合并顺序不影响它的守卫测试；
  - 上线前置条件与 BIDPAGE-6 相同：FIX-26 先合，见交接 §5 第 3a 条。

## 八条硬纪律

1. **零 schema**：不涉及新表 / 新字段。写既有列 `pricingMethod`、`pricingRate`（与两种保存相同）与 `AuditLog`。
2. **出站先审批**：
   - 不发邮件、Muse 消息、改价或锁标，不建 PendingAction；
   - 检索是既有 Tavily 通道上的只读查询，不对任何人发送内容，与关税建议相同；
   - 通知条数不变有测试。
3. **禁止第三套队列**：不涉及；请求时现算，无定时任务、无队列。
4. **脱敏**：
   - Muse 通道不涉及；
   - 检索词不含成本、毛利、金额、项目名、报价名、采购方（D3、D4，有测试）；
   - 接口过金额门；
   - 审计只用结构化键记毛利率（D7）。
5. **不爬登录页**：只调 Tavily 搜索接口，不读任何网页正文。
6. **邮箱分离**：不涉及。
7. **确定性优先；模型调用**：
   - 改的是已有的毛利建议调用，任务书经 Evan 拍板；不新增调用点（D1）；
   - 每次人点最多 2 次检索 + 1 次模型，不自动触发（D10）；
   - 夹取、区间、把握程度兜底、出处筛选都由代码做（D5）；
   - `config.yaml` 第 7 条的补充留给 Evan。
8. **测试注册**：三份新测试都注册：
   - `src/lib/bid-page-v2/__tests__/margin-advice.test.ts` → `test-all.sh` + `test-ci-unit.sh`；
   - `src/components/bid-page-v2/__tests__/margin-advice.test.tsx` → 同上；
   - `src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts` → `test-all.sh`。
   - `check-test-registry.sh` 通过，基线不加行。

## Risks / Trade-offs

- **「采用」的数是浏览器送来的**：建议不存（任务书），服务端核对不了它是不是 AI 给的。有编辑权限与财务查看权的人本来就能在输入框里填任意毛利率再保存，审计里的「来自 AI」只是标记来源，不当作证明；报告写明。
- **检索结果是不可信文本**，可能夹带指令：
  - 模型只能输出 JSON，数由代码夹取；
  - 出处只按序号从真实检索结果里取；
  - 把握程度有代码兜底；
  - 模型不能触发任何动作。
- **费用**：每次点击 2 次检索 + 1 次模型，没有限流；按钮在请求中不可再点，月度 AI 费用预检照常生效。月度额度用完时 `createCompletion` 抛错，页面写的是通用的「AI 暂时不可用」，不单独说额度。
- **慢**：两条检索并发，最长约 25 秒，加上模型；`maxDuration` 60 秒，页面写「约半分钟」。
- **多数项目落到「低」**：Sunny 的项目大多没有授标与对手价（不确定处 6），检索也可能找不到可比价格。这是如实表现，不放宽判定。
- **系统固定说明的排除靠常量集合**：以后有人加新的固定说明而没进集合，它会被当作关键词。纯逻辑测试把集合与映射文件的常量逐个比对，映射里新增固定说明时测试失败。
- **FIX-26 未合并前**：采用审计里的 `targetMarginPct` 对组织管理员可读（与另起新版审计里的 `sourceMargin` 同一问题），所以 FIX-26 先合是上线前置条件。

## Migration Plan

- 无数据迁移。合并后开关仍关，生产无变化。
- 回退：回退本 PR，或开关保持关。已写的「采用」只是普通的毛利率改动与一条审计，旧代码照常读。

## 验证方式

- 纯逻辑与源码断言：`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`
  - 夹取、区间、把握程度、关键词、检索词；
  - 调用次数（假检索 / 假模型）；
  - 专业模式提示词与冻结原文逐字相同；
  - `createCompletion(` 处数；
  - 固定说明常量集合。
- 渲染：`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`
  - 按钮出现与不可点的原因、请求中、结果面板、没有依据、收窄、采用后的提示；
  - 挂载不请求；
  - 渲染里没有成本明细。
- 隔离库端到端：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`
  - 门的场景直接调两个路由处理函数，全局 `fetch` 换成计数器，证明没有检索与模型请求：开关关 404 不读请求体；只读 / 无财务查看权 403；专业模式与旧版报价单 409。
  - 建议与采用的行为调服务函数，注入假检索、假模型和不带 key 的环境变量（生产代码不留测试开关）：
  - 三类依据读到、不足 3 个授标不读、读取不写库；
  - 没配置检索仍 200 且「低」；模型 502 / 422 不写库；
  - 取建议不写库；
  - 采用写毛利、重算税前报价、一条审计键正确；修改时间不对 409；锁定 409。
- 全量门禁：`npm test`、`npm run test:ci`、`npm run lint:baseline`、`npm run typecheck`、`bash scripts/check-test-registry.sh`、`openspec validate quote-margin-advice-market --strict`、`git diff origin/main -- prisma/ vercel.json` 为空。
- 浏览器抽检，本地合成数据（验收 6）：
  - 本地若没有模型与检索的 key，只能看到按钮、不可点原因、请求中与 502 的那句；成功路径由隔离库测试覆盖；报告写明。
  - 开关关时，新旧页签 HTML 与截图对比。
