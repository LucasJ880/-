# Design：第 ① 步「找供应商、询价」合成一块（BIDPAGE-2）

## Context

- **新页面第 ① 步现在的样子**（`src/components/bid-page-v2/bid-page-v2.tsx:110-116`，BIDPAGE-1）原样挂三块旧组件：
  - 采购工作台链接卡 `TenderSourcingEntry`；
  - 询价区 `ProjectInquirySection`，带金额，只给能看金额的人，其余人看到一句说明；
  - 关联供应商卡 `ProjectSupplierLinks`，四个英文状态原值直接显示。
- **BIDPAGE-1 留下的义务**（归档 `2026-11-23-bid-page-v2-shell` design D5）：
  - 新表格的报价列只给有成本权限的人；
  - 恢复有编辑权、没有财务查看权的人起草询价。
- **既有的能用的东西**：
  - 关联卡 `ProjectSupplierLink`：`role` 是 candidate / shortlisted / selected / rejected；
  - 供应商 `Supplier`：`source` 自由文本，进口线索写 `trade_data`；
  - 询价明细 `InquiryItem`：pending / sent / replied / quoted / declined / no_response；
  - 发询价卡 `PendingAction`：`tender.send_rfq`，载荷带 `inquiryId`；
  - 供应商情报搜索：`POST /api/supplier-intel/runs` + `…/discover`，开关 `SUPPLIER_INTEL_ENABLED`；
  - 寻源建议卡 `sourcing-suggestions-card.tsx`：开关 `TENDER_AUTO_SUPPLIER_RUN_ENABLED`；
  - 询价抽屉 `rfq-web-entry-drawer.tsx`；
  - 询价入口 `GET …/tender-rfq/entry`。
- **缺的东西**：
  - 没有「建供应商 + 关联本项目」的单个接口：`POST /api/suppliers` 只要求名称、只要组织成员、不写审计；
  - 没有按家的询价状态：`countInquiry` 只出合计；关联卡的 `inquiryStatus` 只有手工改，实际一直是 `not_started`；
  - 抽屉不能预选某一家；
  - 寻源建议接口不给结构化的「找到 N 家」，只有一句话。
- **共用代码**：
  - 抽屉、询价区、审批面板、询价入口新旧页面都用；
  - 附件失败说明网页和 Muse 共用（规格 `tender/rfq-supplier-attachment`「说明同网页送审」）。
  - 附录 C 决定 A：共用代码按 `isBidPageV2EnabledForOrg(orgId)` 分流，组件由新页面传标记，服务端文案按组织开关选，开关关着时逐字不变。
- **在途轨道**：
  - CHAIN-2e #556 改汇总接口 `bid-page-summary/route.ts`、`next-step.test.ts`，以及 `resolveQuoteCapabilities` 与 `quoteCellView` 的签名；
  - FIX-26 #588 基于 CHAIN-2e，在 `test-ci-unit.sh` 的 BIDPAGE 注册行后追加；
  - TREE-4 #594 只碰两个注册脚本与 TASKFLOW。
  - 本 change 要改的文件都不在三条分支的改动清单里，调研时逐个比对过。

## Goals / Non-Goals

**Goals**：
- 一张表看全本项目的供应商与询价进度；
- 空库下能在本页添加供应商、让系统去找、起草询价；
- 有编辑权、没有财务查看权的人能起草询价；
- 两处误导文案按任务书改；
- 开关关着时零变化。

**Non-Goals**：
- 不改出站审批、轮次锁、自动跟进；
- 不改旧接口的供应商原价口径（FIX-26b）；
- 不改汇总接口与 `next-step.ts`；
- 不改招标要求页；
- 不把系统搜到的候选自动加进本项目；
- 零 schema。

## Decisions

### D1：新页面第 ① 步挂一个新组件，旧组件按需保留

- `bid-page-v2.tsx` 的 ① 改成：
  ```
  <SourcingStep projectId orgId canManage={…} showAmounts={…} />
  {showAmounts ? <ProjectInquirySection … webEntryHidden /> : <AmountsHiddenNote textZh={SOURCING_ROUNDS_HIDDEN_ZH} />}
  ```
  不再挂 `TenderSourcingEntry`、`ProjectSupplierLinks`；改版前的页面（`bid-tab.tsx`）一字不动。
- `SourcingStep`（`src/components/bid-page-v2/sourcing-step.tsx`）的内容：
  - 「本项目的供应商」表；
  - 表上方的「添加供应商」「让系统去找」「起草询价」；
  - 寻源建议摘要入口；
  - 一个「进入采购工作台」链接，地址与旧链接卡相同；
  - 一个询价抽屉实例。
- 「下一步」的跳转位置不变：
  - 询价区仍带 `id="rfq-section"`（能看金额时在页面上）；
  - 看不到金额时按 `tender/bid-page`「页内位置照常可达」展开分区、滚到标题。
  - 表的根节点另起 `id="bid-sourcing"`。
- **否决 A：把询价区拆开、在表里逐家展开轮次明细**。轮次明细（`InquiryDetail`、比价分析）带供应商原价，归 FIX-26b 与 CHAIN-2e 在改的范围（`quote-analysis-panel.tsx`）。本 change 不碰，询价区原样挂给能看金额的人。

### D2：表的数据——一个新只读接口，按家合并

- `GET /api/projects/{id}/bid-page/suppliers` 的处理顺序：
  1. 项目读守卫；
  2. 开关、组织名单、招投标项目，否则 404，在读询价与供应商之前返回。
- **行**：关联卡里的供应商（含「不用了」）∪ 本项目没取消的询价轮次里的供应商。与汇总接口数「本项目供应商」同一取法，汇总接口另把「不用了」排除在计数外。
  - 不含「系统寻到 / 进口线索」但还没关联、也没询过价的供应商：既有流程不自动关联它们，它们在摘要入口与采购工作台里（出入第 5 条）。
- **来源**（纯函数 `supplierSourceOf`，按先后命中）：
  1. 供应商 `source = "trade_data"` → 进口线索；
  2. 这家出现在本项目任一次供应商搜索的候选里（`SupplierCandidate.searchRun.projectId = 本项目`）→ 系统寻到；
  3. 其余 → 自己添加。
- **在用 / 不用了**：关联卡 `role = rejected` → 不用了（带 `rejectReason`）；其余或没有关联卡 → 在用。
- **询价状态**（纯函数 `supplierInquiryStatus`）：
  - 输入：这家在没取消轮次里的全部明细（状态、轮次号、发出时间），加上待批、没过期的发询价卡里的这家明细的轮次号；
  - 最近一次发出的明细取轮次号最大、状态不是 pending 的那条，与 `countInquiry` 同一取法；
  - 待批卡里这家所在轮次的号，比最近一次发出的号大，或这家从没发出过 → 已起草待批；
  - 否则看最近一次发出的状态：
    - replied / quoted / declined → 已回，明细写「已报价」「拒绝」「回了没报价」；任何一轮报过价都算已报价，与 `countInquiry` 一致；
    - sent / no_response → 已发；no_response 明细写「没回复」；
  - 都没有 → 未询。
  - 「已起草待批」只认 `status = pending` 且没过期的卡，与汇总接口 `service.ts:44` 同一口径，① 的标题与表对得上。
- **报价**（只在能看金额时出键）：取轮次号最大的已报价明细，写单价、总价、币种（`formatMoneyZh`）。
  - 不用 `quoteCellView`：CHAIN-2e 改了它的签名。
  - 看不到金额的人的响应里，连这个键都没有。
- **金额门**：`src/lib/bid-page-v2/sourcing/amounts-gate.ts`，与汇总接口同一判定：
  - `resolveFinancePrivilege` + `resolveQuoteCapabilities(access, { financeManage })` + `canViewBidAmounts`；
  - 放进单独的文件，不改汇总接口本身。CHAIN-2e 合并时改这一处签名，与它已在改的 BIDPAGE-1 / 3 调用同一类改动，交接里写明。
- **响应另带**：
  - `canEdit`：与汇总接口同一组条件；
  - `canViewAmounts`；
  - `supplierSearch`：供应商情报对本组织开通且 `canEdit` 时为 `{ enabled: true }`，否则为 `null`；
  - `sourcingSummary`：自动建候选池对本组织开通时为 `{ poolCount }`，否则为 `null`；
  - `workspaceHref`。
- **否决 B：读 `GET …/inquiries`**。它对所有项目读者照给原价，表的报价列要按金额门裁，只能另写接口。

### D3：在用 / 不用了——新页面自己的写接口

- `PATCH /api/projects/{id}/bid-page/suppliers/{supplierId}`，请求体 `{ inUse: boolean, reason?: string（≤ 200） }`。
  - 守卫：项目写，之后过开关与招投标项目。
  - 供应商要属于本组织，而且在本项目的行里（有关联卡或在询价里），否则 404。
- **写法**：
  - 有关联卡：
    - 设成不用了 → `role = rejected`、`selected = false`、`rejectReason = reason || "不用了"`；
    - 改回在用 → `role = candidate`、`rejectReason = null`；
  - 没有关联卡（只在询价里出现）：建一张，`role` 按上面的规则；
  - 状态没变时不写库，返回 200。
- **审计**：沿用关联卡的动作名，有卡写 `project_supplier_link_updated`、建卡写 `project_supplier_linked`，带 `via: "bid_page"`，审计里只有 role 与原因。
- **否决 C：直接调关联卡的旧接口**。只在询价里出现的供应商没有关联卡，要先建卡再改，两步之间失败会留下半截；旧接口也不认「不用了」这种两态。

### D4：添加供应商——一次事务

- `POST /api/projects/{id}/bid-page/suppliers`，请求体 `{ name, email, contactName?, phone? }`。
  - 守卫：项目写，之后过开关与招投标项目。
  - 名称去首尾空白后 1–200 字。
  - 邮箱用询价「邮箱就绪」的同一个正则 `EMAIL_RE`（`web-entry-pure.ts:410`，不 trim）：加进来的供应商马上能询价，不会出现「加了却不能询价」。
- **组织里已有同一邮箱（不分大小写）的在用供应商**：
  - 不新建，只关联那一家（已关联且是「不用了」时改回在用）；
  - 返回 `matchedExisting: true` 与那一家的名称，页面写「组织里已有这家供应商「X」，已关联到本项目」。
- **否则**：同一事务里建供应商与关联卡。
  - 供应商：`source = "other"`、`sourceDetail = "标书与报价页添加"`、`createdById = 当前用户`；
  - 关联卡：`role = candidate`；
  - 再写审计 `project_supplier_linked`，带 `via: "bid_page_add"`、`created: true`。
- **为什么要项目写权限**：`POST /api/suppliers` 只要组织成员，但这里同时关联本项目，关联卡的旧接口就要项目写，取两者中严的。
- **否决 D：前端连调 `POST /api/suppliers` 与关联卡接口**。两步不在一个事务里，中间失败会在组织里留一家没关联的供应商；旧接口不校验邮箱，也不写建供应商的审计。

### D5：让系统去找、寻源建议摘要

- **让系统去找**：前端照采购工作台的两步调：
  1. `POST /api/supplier-intel/runs?orgId=…`，请求体 `{ projectId, useLlm: false }`；
  2. `POST /api/supplier-intel/runs/{id}/discover`。
  - 两个接口的守卫与开关原样，都要项目写。
  - 传 `useLlm: false`：检索简报只用确定性的那份，不调用模型。硬纪律第 7 条「不增加新的 LLM 调用」：采购工作台的调法会调一次模型扩写简报，新页面多一个入口就等于多一种调用，所以不调。
  - 外部检索仍受既有的外部情报总闸与 key 管，本 change 不改。
  - 按钮只在读接口回 `supplierSearch.enabled` 时出现，所以供应商情报没开通时不出现、不报错。
  - 搜完写「找到 N 家候选（另有 M 条外部线索），去采购工作台查看」，带工作台链接：
    - N = discover 返回的 `candidatesCreated + candidatesDeduped`；
    - M = `signalsCreated + signalsDeduped`，为 0 时不写括号；
    - `runStatus = FAILED` 时写「这次没找成，请稍后再试」。
  - 请求中按钮不可点；接口回 409 时写「这次搜索还在跑，请稍后再看」。
- **寻源建议摘要**：读接口带 `sourcingSummary.poolCount`。
  - 来源：在 `src/lib/tender-intel/sourcing-suggestions.ts` 给 `loadAnalysisAndPool` 加 `export`，只加这个词，与寻源建议卡里那句话同一个数。
  - 页面写法：
    - poolCount > 0 →「系统找到 N 家可能的供应商，查看」；
    - 0 或没有 →「查看系统的寻源建议」。
  - 点开在表下方挂 `<SourcingSuggestionsCard projectId />`，就是情报页签那张原卡片，它自己处理 404 与金额裁剪。
  - 自动建候选池对本组织没开通时，`sourcingSummary` 为 `null`，入口不出现。
- **否决 E：解析 `poolNoteZh` 那句话取数**。文案一改就坏。

### D6：从表上起草询价；抽屉的预先勾选

- 抽屉加三个可选属性，旧页面都不传 = 原样：
  - `initialSupplierIds?: string[]`：给了且非空时，默认勾选为其中在可选名单里、邮箱就绪的，最多 8 家；
  - `v2Copy?: boolean`：见 D7；
  - `onOpenSettled?`：不加，用既有的 `onChanged`。
- 给了 `initialSupplierIds` 但一家也勾不上（比如都还没邮箱）时，退回原来的分组预选。
- 原来那句 `groupPreselection({ groups: entry.supplierGroups, suppliers: entry.suppliers, max: MAX_SUPPLIERS }).selected` 原样保留，`supplier-groups.test.ts:210` 的断言不受影响。
- **两个入口**：
  - 「起草询价」：`initialSupplierIds` = 在用、未询、邮箱就绪的本项目供应商；
  - 「向这家询价」：只给这一家。
  - 入口 `state.enabled = false`（待批卡、这一轮没结束、要求未确认…）时，两个按钮都不可点，写入口给的那句原因。
- **询价区** `ProjectInquirySection` 加可选属性 `webEntryHidden?: boolean`：
  - 新页面传 true：询价区不放「问供应商要价」按钮与它自己的抽屉，入口说明照旧，「手工建一轮」照旧（出入第 7 条）；
  - 旧页面不传 = 原样。
- **否决 F：「起草询价」只打开抽屉、用原来的分组预选**。表上已经写明哪些供应商在用、没问过，再让人在抽屉里重勾一遍，就白合了。

### D7：入口在开关开着时多给两样；「回复截止」

- `GET …/tender-rfq/entry` 在开关开着（`isBidPageV2EnabledForOrg(orgId)`）时，响应多一个键 `bidPage: { hasCloseDate: boolean }`。
  - 可选名单另并进本项目关联卡里在用、状态正常（`status = active`）的供应商，排在原有顺序之后、去重，仍受 `MAX` 上限：「向这家询价」勾得上排在组织前 100 家之外的那家。
  - 开关关着时，响应与今天逐字相同，不出现这个键，名单也不并。
- `loadRfqWebEntry` 加可选参数 `includeProjectSuppliers`，由入口接口按开关传。
- **抽屉的「回复截止」**：只在 `v2Copy` 时按下面写；不传时仍是原来那句。
  - 有 `replyBy` → 原样「MM-DD（截标日前留出余量）」；
  - 没有 `replyBy`，且 `bidPage.hasCloseDate === false` →「请尽快（项目没有截标日）」；
  - 没有 `replyBy`，但项目有截标日 →「还算不出来：」加 `entry.state.message`。询价单没生成成功时入口一定不可发，`state.message` 就是那次的真实原因：要求未确认 / 含内部敏感内容 / 含招标身份信息。
- **附件超限**只有送审时才知道，送审失败的那句原样显示在抽屉里，不写进「回复截止」。
- **不确定处 3**：任务书依据里生产上「明明有截标日也出现」的情形，用现在的代码复现不出来（生成失败时按钮是灰的）。这里只把两种原因分开写，生产情形留到预发用一个有截标日、要求未确认的项目实测，交接写成未核实（出入第 2 条）。

### D8：「「需求」」写成「「招标要求」」——在出口替换

- **纯函数**：`src/lib/bid-page-v2/sourcing/copy.ts` 的 `requirementsTabCopyV2(text: string): string`，只把「「需求」」这四个字符换成「「招标要求」」，其余不动。
  - 服务端另有 `copyForOrg(orgId, text)`：开关开着时替换，关着时原样返回。
- **出口**（开关开着才替换）：
  - **询价入口**：入口接口把 `state.message`、`state.action.label` 过一遍；
  - **送审报错**：送审接口把 `rfqErrorToUserMessage` 的 `message` 与 `action.label` 过一遍（含附件超限、要求未确认、敏感、身份）；
  - **送审附件失败**：`prepareRfqRound` 返回的 `message`（`service.ts:236`）过一遍。网页与 Muse 都拿这一句，所以开关开着时两边同时变，仍是同一句，规格「说明同网页送审」照样成立；
  - **发信前与预览时的附件说明**：`attachment-service.ts:170`（执行器）与 `:177`（预览 409、卡上提前说）过一遍；
  - **审批面板**：前端第 212 行由属性 `v2Copy` 决定是否替换。新页面里的抽屉与询价区传，审批中心不传，照旧。
- **不改的两处**：招标要求页签上的自动起草失败说明与出路（`attachment-view.ts:106`、`auto-draft-pure.ts:210`），在招标要求页签显示，任务书 Out of scope「不动招标要求页」（出入第 1 条）。
- **文案常量所在的纯模块**（`web-entry-pure.ts`、`attachment-view.ts`、`auto-draft-pure.ts`）一字不改：开关关着时这些文字逐字不变，既有的逐字断言照样通过。
- **否决 G：在纯函数里加开关参数**。要改十几个调用点与它们的逐字测试；前端读不到开关，还得层层传。出口替换只动 5 处，替换的东西只有一个固定的四字符串。
- **否决 H：直接改常量（不分流）**。违反附录 C 决定 A：开关关着时文案要逐字不变。

### D9：页面

- **表的列**：供应商（名称，链到 `/suppliers/{id}`）| 来源 | 状态（在用 / 不用了，「不用了」带原因）| 询价状态（加明细）| 报价（只在能看金额时有这一列）| 操作。
- **操作列**（能编辑项目的人才有）：「向这家询价」「不用了 / 改回在用」。设成「不用了」时弹一个可留空的原因框。
- **排序**：在用在前，同组内按关联卡建的时间，没有关联卡的按第一次询价的时间。
- **表上方**（能编辑项目的人才有）：「添加供应商」「让系统去找」（开通才有）「起草询价」。
  - 「添加供应商」展开一个小表单：名称、邮箱必填，联系人、电话可填，不跳出本页。
- **没有供应商时**：表写「还没有供应商。添加一家，或让系统去找。」，后半句只在「让系统去找」可用时写。
- **看不到金额的人**：表没有报价列；表下方是 `SOURCING_ROUNDS_HIDDEN_ZH`：「询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。」
- **没有编辑权限的人**：表只读，不显示上方三个按钮与操作列。
- 所有中文文案放在 `sourcing/contract.ts` 的常量里，渲染测试逐字断言。

### D10：开关关着时零变化怎么证明

- **页面**：入口第一次渲染与 `BidTab` 逐字节相同（既有测试 `bid-page-v2.test.tsx:78`）；`bid-tab.tsx` 与旧组件的默认行为不变。浏览器抽检对比分支与 main 的标书页签 HTML 与截图。
- **共用组件**：抽屉、询价区、审批面板不传新属性时的渲染输出与改动前逐字节相同，渲染测试拿改动前的输出比对。
- **入口接口**：开关关着时响应与 main 逐字节相同：没有 `bidPage` 键，名单不并，文案不替换。隔离库测试比对整份 JSON。
- **送审、Muse、执行器、预览**：开关关着时返回的说明与改动前逐字相同。纯逻辑测试与隔离库测试各断言一次，含 Muse 走的 `prepareRfqRound` 返回值。
- **三个新接口**：开关关、组织不在名单、不是招投标项目 → 守卫之后 404，不读请求体、不碰库。

## 与在途轨道

- **CHAIN-2e #556**：本 change 不改它在改的文件。新的 `amounts-gate.ts` 调 `resolveQuoteCapabilities`，CHAIN-2e 合并时要像改 BIDPAGE-1 / 3 的调用那样改这一处，交接里写明；本 change 不复用 `quoteCellView`。
- **FIX-26 #588**：它在 `test-ci-unit.sh` 的 BIDPAGE 注册行后追加。合并有冲突时两边的行都留，照 BIDPAGE-4 与 FIX-26a 的做法。
- **FIX-26b**（等 Lucas）：本 change 不改旧接口的原价口径；新表的报价列按金额门（决定 C）。
- **TREE-4 #594**：只在注册脚本与 TASKFLOW 上可能冲突，两边都留。

## 八条硬纪律

1. **零 schema**：只用既有表与列（`Supplier`、`ProjectSupplierLink`、`AuditLog`）；`source = "other"` 是既有的自由文本取值。
2. **出站先审批**：
   - 询价仍是待批卡、人点了才发；
   - 「添加供应商」「在用 / 不用了」不发任何东西；
   - 「让系统去找」是既有的只读搜索，受既有开关管；
   - 通知条数不变，有测试。
3. **禁止第三套队列**：不涉及。「让系统去找」用既有的搜索运行，不加队列、定时任务。
4. **脱敏**：
   - 报价列只给能看金额的人，响应里连键都没有；
   - 抽屉、审批面板、入口本来就不含金额（规格「预览不含敏感商务数字」）；
   - 审计只记 role 与原因、供应商 id；
   - Muse 只多一处替换，不带新数据。
5. **不爬登录页**：不涉及。
6. **邮箱分离**：供应商邮箱只写进 `Supplier.contactEmail`，不当发信地址用。发信仍走既有询价流程。
7. **确定性优先**：
   - 表、来源、状态都是纯函数；
   - 「让系统去找」传 `useLlm: false`，不新增模型调用。
8. **测试注册**：
   - 三份新测试注册进 `test-all.sh` + `test-ci-unit.sh`，接在 BIDPAGE-5 的行之后；
   - `check-test-registry.sh` 通过，基线不加行。

## Risks / Trade-offs

- **同一邮箱去重只看在用供应商**：组织里有一家停用的同邮箱供应商时，会新建一家。不改停用的那家（不在本页的职责内）。
- **「来源」可能与人的记忆不同**：一家先自己添加、后来又出现在搜索候选里，会写成「系统寻到」。按「来源」查的是「系统找到过它」，规格写明先后。
- **「让系统去找」同步执行**，耗时看搜索范围，`discover` 路由没有声明 `maxDuration`（未查到）。页面在请求中显示「正在找…」，失败写「这次没找成，请稍后再试」。
- **出口替换只认「「需求」」这四个字符**：以后新加的说明若写成别的样子（不带书名号），不会被替换。BIDPAGE-8 的英文与术语守卫另管全页文案。
- **审批中心里的审批面板不传 `v2Copy`**：同一张卡在审批中心与新页面上的提前说明，「需求」二字可能不同。审批中心不是标书与报价页。
- **CHAIN-2e 合并时要改 `amounts-gate.ts` 一处签名**：交接写明。

## Migration Plan

- 无数据迁移。合并后开关仍关，生产无变化。
- 回退：回退本 PR，或开关保持关。新页面加的供应商与关联卡是普通的记录，旧页面照常显示。

## 验证方式

- **纯逻辑**：`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`
  - 来源先后、在用 / 不用了、询价状态各种组合（含多轮、待批卡、过期卡、拒绝、没回复）、报价列只在能看金额时出键；
  - 「起草询价」的预先勾选、邮箱规则与 `EMAIL_RE` 是同一个；
  - `requirementsTabCopyV2` 只替换那四个字符；
  - 源码断言：三个纯模块的文案常量没改；出口替换都经开关；`useLlm: false`；新组件不引服务端模块。
- **渲染**：`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`
  - 表的各种状态、看不到金额时没有报价列与那句说明、没有编辑权限时只读、按钮出现条件、空表那句、摘要入口；
  - 抽屉 / 询价区 / 审批面板不传新属性时与改动前逐字节相同。
- **隔离库**：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`
  - 三个接口的开关、守卫、别的项目、跨组织；
  - 读表的行与状态、报价列的门；
  - 添加供应商：校验、去重、事务、审计；
  - 在用 / 不用了：建卡、改卡、审计；
  - 入口在开关开 / 关时的整份响应；
  - 送审与 `prepareRfqRound`（Muse 走的那一路）在开关开 / 关时的说明；
  - 通知条数不变。
- **既有测试照样全过**：
  - `bid-page-v2.test.tsx`（挂载断言改认新组件）；
  - `web-entry-pure.test.ts`、`auto-draft-pure.test.ts`、`attachment.test.ts`、`supplier-groups.test.ts`、`sourcing-suggestions.test.ts`；
  - 读 `project-inquiry-section.tsx` 源码的三个测试；
  - `muse-bridge-pure.test.ts`。
