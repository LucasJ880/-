# BIDPAGE-8 报告：新页面全中文 + 英文守卫（`bid-page-zh-copy`）

| 项 | 值 |
|---|---|
| TASKFLOW | BIDPAGE-8（Phase F（续）：标书与报价页改版，八个里的最后一个） |
| 任务书 | `docs/QINGYAN_BIDPAGE_BID_QUOTE_REDESIGN_TASKBRIEF.md` 的「BIDPAGE-8」、判断点 4、验收 1、附录 A（本 PR 在表尾补 11 行）、附录 C 决定 A；另收 BIDPAGE-2 / 5 / 6 / 7 交接里留给 BIDPAGE-8 的几处 |
| OpenSpec change | `openspec/changes/bid-page-zh-copy/`：新能力 `tender/bid-page-chinese-ui`（10 条）；改 `tender/bid-page`（「更多」里的版本历史）、`tender/bid-page-sourcing`（询价说明里的「招标要求」，加不投提醒）、`tender/quote-line-mode`（按招标方价格表导出，收窄 BIDPAGE-6 那句）；`tender/rfq-web-entry` 新增 1 条（新页面上撞锁的出路） |
| 合并 | 未合并（待填） |
| 基线 | 开工时 origin/main 是 `be7f6ebb`（#623，BIDPAGE-7 归档合并后）。之后合入 main 一次：`787c8c3a` 合入 `9b7ad503`（#624 交接第五十九次，只有 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md`），没有冲突 |
| 开关 | `TENDER_BID_PAGE_V2_ENABLED` + `TENDER_BID_PAGE_V2_ORG_ALLOWLIST`，默认关，与 BIDPAGE-1 ～ 7 同一组 |

## 1. 做了什么

| 地方 | 开关开着（组织在名单里、招投标项目） | 开关关着 |
|---|---|---|
| 专业模式报价页 `/projects/{id}/quote-engine/{quoteId}` | 服务端判定后整页中文：报价测算（顶部、指标卡、定价、成本明细、长期供货协议、成本构成、情景对比、分析）、导入成本、给客户的报价单（编辑区）、我方报价（「选为我方报价」那一块；Tender Integration 并入「我方报价」）、中标与项目预算。术语按附录 A；状态、业务类型、计算方式、定价方式、成本类别、高 / 中 / 低都换中文；成本明细每行多一个中文类别名；币种选择写「人民币（CNY）」 | 与 main 逐字节相同；总开关没设时判定不读库 |
| 给客户的报价单 | 预览表（Item / Description / Qty / Unit / Unit Price / Amount、Optional / Allowance、Subtotal / 税名 / Total）与编辑区下面的合计一行照旧英文；写进行里的分组名照旧；预览标题与编辑区栏名写中文 | — |
| 新页面新建供货加安装 / 长期供货协议 | 模板行说明写中文（海运费、报关费、国内运费、加拿大境内运费……），没填名称时标题「供货加安装 v1」；类别、计算方式、取值、顺序与改版前模板逐项相同 | 改版前入口的新建照旧（新页面接口本来 404） |
| 已存在报价里的英文行说明 | 原样显示与保存，旁边是中文类别名 | — |
| 专业模式接口的报错（12 个路由） | 认得的几句写中文（只有已批准的报价才能标记中标、不能从「草稿」改成「已批准」、报价已冻结、长期供货协议分级有错、导入状态不对……），状态码与错误码不变；参数错误不变 | 逐字不变 |
| 确定性分析 | 服务端写中文，条数、等级、数字与英文版相同 | 逐字不变 |
| 试算提示、导入说明、预算备注、我方报价说明、默认情景名 | 显示时换中文（「目标毛利率不能达到或超过 100%」「缺百分比」「对账不符」「报价 … 中标」「已批准的报价 V1」「进攻 / 推荐 / 目标」），存储不改 | — |
| 项目页「下一步」卡 | 「问供应商要价」写成「起草询价」，「No-Go」写成不投；规则与位置不变 | 逐字不变 |
| 网页询价入口 | 不投提醒写「投标决定是不投（2026年11月19日定的）：…」；Muse 不变 | 逐字不变 |
| 送审撞上轮次锁 | 看不到金额（新页面上没有轮次那一块）的人：那句照写、不带「查看询价轮次」链接；看得到的人照旧 | 逐字不变，不读库 |
| 旧版报价单 | 不再折叠挂在 ② 下面；项目有旧报价单时「更多」里多一项「旧版报价单」，打开是同一个报价单区块（抽屉里）；汇总接口对看得到金额的人多给 `viewer.hasLegacyQuotes` | — |
| 英文守卫 | 新页面组件、文案常量、zh-copy、专业模式五块中文那一边：连续 3 个以上英文字母且不在白名单里就失败，指出文件与行 | — |

## 2. 与任务书的出入

见 proposal「与任务书的出入」七条，要点：

1. `TenderOurBidCard`、`quote-engine-section.tsx`、`quote-budget-card.tsx` 不中文化：开关开着时它们只在改版前的页面（看不到）与工作台（任务书不动工作台）。
2. 任务书没列的 `award-project-panel.tsx` 也中文化（它在专业模式页上）。
3. 给客户的报价单预览保留英文。
4. 已存在报价里的英文行说明不翻译（用户数据；中文类别名兜底）。
5. 询价抽屉不改：未合并的 RFQ-PDF-2 也改它。撞锁出路改在送审接口出口做；「（可空）」与「（可不填）」两种写法都是中文，留到 RFQ-PDF-2 合并后。
6. 网页与 Muse 共用的服务端说明里的「问供应商要价」不换（换了 Muse 也变）；只换项目页「下一步」卡。
7. 确定性分析的中文写法改在 `analyze.ts`（英文句子由服务端拼）。

## 3. 怎么验证的

| 项 | 结果 |
|---|---|
| 纯 `src/lib/bid-page-v2/__tests__/zh-copy.test.ts`（标签表、模板与分析与 main 录下的指纹、改写、服务端判定） | 66 / 0 |
| 纯 `src/lib/bid-page-v2/__tests__/zh-guard.test.ts`（英文守卫；内存里写进「Pricing Method」「No-Go」「Draft RFQ」「Cost Builder」都被抓到并指出文件与行） | 15 / 0 |
| 纯 `src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`（五个组件的源码关投影指纹与 main `be7f6ebb` 相同；投影自检：原文改一个字、多写一句会对不上，只改中文那边不影响；`zh` 只出现在四种位置；第一屏静态渲染 4 组与 main 相同；开投影没有英文；客户预览照旧英文） | 34 / 0 |
| 隔离库 `src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`（经真实路由：判定、模板说明与标题、报错、分析、「下一步」卡与询价入口——开关关时与直接调服务组装的结果逐字相同、撞锁出路、`hasLegacyQuotes`） | 32 / 0 |
| 改过的既有测试：`bid-page-v2.test.tsx`（旧版报价单进「更多」）、`documents.test.ts`（③ 的 contract 多引 zh-copy） | 115 / 0、93 / 0 |
| 其余读到改动文件的既有测试（next-step、sourcing、sourcing-step、documents-step、quote-line、lump-sum、margin-advice、quote-engine 的 calc / contract / ops / import / customer、web-next-step、web-progress、web-entry-pure、tracking-notify-wiring、route-gate、project-routes-guard、audit-detail-redaction、performance） | 全过 |
| 全量门禁 `npm test`（隔离库，单独的工作区） | 待填 |
| `npm run typecheck`、ESLint（改动与新增的文件）、`openspec validate bid-page-zh-copy --strict`、注册校验 | 通过（注册 760） |
| `next build --webpack` | 待填 |
| 开关关：main `9b7ad503` 与分支 `9e841d77`，同一份合成数据 | 专业模式页三份报价（新页面新建且已批准、改版前模板且已中标、长期供货协议草稿）、改版前的标书页签、工作台「下一步」卡：HTML 与截图都逐字节相同 |
| 开关开：本机合成数据浏览器抽检（截图 `docs/acceptance/bidpage-8/`） | 待填 |

## 4. 审查与交叉验证

待填。

## 5. 没验证到的

- 预发与生产页面：实现会话访问不到（未核实）。开关是否确实未设：未核实。
- 仓库没有 jsdom：专业模式五块挂载后取数的状态只能靠源码投影与浏览器抽检证；没有逐个状态的渲染测试。

## 6. 要 Lucas / Evan 确认的

待填。

## 7. 回退

- 开关默认关：不设 `TENDER_BID_PAGE_V2_ENABLED` 就与改版前相同，不用回退代码。
- 开关开着出问题：关掉开关（或把组织移出名单），专业模式页、报错、「下一步」卡、询价入口回到改版前的写法。
- 回退代码：`git revert -m 1 <合并提交>`。零 schema；开关开着时新页面新建的报价，模板说明与标题是中文写进库的，回退后照常显示（就是中文说明）。
