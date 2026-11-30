# Design：第 ① 步「找供应商、询价」合成一块（BIDPAGE-2）

## Context

- **新页面第 ① 步现在的样子**（`src/components/bid-page-v2/bid-page-v2.tsx:110-116`，BIDPAGE-1）原样挂三块旧组件：
  - 采购工作台链接卡 `TenderSourcingEntry`；
  - 询价区 `ProjectInquirySection`：带金额，只给能看金额的人，其余人看到一句说明；
  - 关联供应商卡 `ProjectSupplierLinks`：四个英文状态原值直接显示，根节点 `id="project-suppliers"`；工作台 `start-intelligence-panel.tsx:141` 链到这里。
- **BIDPAGE-1 留下的义务**（归档 `2026-11-23-bid-page-v2-shell` design D5）：新表格的报价列只给有成本权限的人；恢复有编辑权、没有财务查看权的人起草询价。
- **既有可用的东西**：
  - 关联卡 `ProjectSupplierLink`：`role` 取值 candidate / shortlisted / selected / rejected，`@@unique([projectId, supplierId])`；
  - 供应商 `Supplier`：`source` 是自由文本，进口线索写 `trade_data`，情报线索建的写 `supplier_intel_signal`；
  - 搜索候选 `SupplierCandidate`：`originSource` 是 MEMORY / HISTORICAL_SUCCESS / SAVED / EXTERNAL_SEARCH / NEW_DISCOVERY；
  - 外部线索 `SupplierDiscoverySignal`：`status` 有 LINKED，带 `linkedSupplierId`、`projectId`；
  - 询价明细 `InquiryItem` 与发询价卡 `PendingAction`（`tender.send_rfq`）；
  - 供应商情报搜索：`POST /api/supplier-intel/runs` + `…/discover`；
  - 寻源建议卡；
  - 询价抽屉；
  - 询价入口：`pendingSends` 带审批信息与邮件正文，不含金额。
- **缺的东西**：
  - 没有「建供应商 + 关联本项目」的单个接口：`POST /api/suppliers` 只要求名称、只要在职组织成员、不写审计；
  - 没有按家的询价状态；
  - 抽屉不能预选某一家；
  - 寻源建议接口不给结构化的家数；
  - `web-entry-pure.ts` 的 `EMAIL_RE` 没有导出。
- **共用代码**：抽屉、询价区、审批面板、询价入口新旧页面共用；附件失败说明网页与 Muse 共用。附录 C 决定 A：共用代码按 `isBidPageV2EnabledForOrg(orgId)` 分流，组件由新页面传标记，服务端文案按组织开关选，开关关着时逐字不变。
- **在途轨道**：
  - CHAIN-2e #556：改汇总接口、`next-step.test.ts`，以及 `resolveQuoteCapabilities` 与 `quoteCellView` 的签名；
  - FIX-26 #588：基于 CHAIN-2e，在 `test-ci-unit.sh` 的 BIDPAGE 注册行后追加；另有全仓审计守卫，传变量的审计槽位要进固定名单；
  - TREE-4 #594：只碰两个注册脚本与 TASKFLOW。
  - 本 change 的源码文件都不在三条分支的改动清单里；共同改动的只有两个注册脚本与 TASKFLOW。

## Goals / Non-Goals

**Goals**：
- 一张表看全本项目的供应商与询价进度；
- 空库下能在本页添加供应商、让系统去找、起草询价、批准自己的卡；
- 有编辑权、没有财务查看权的人能起草询价；
- 两处误导文案按任务书改；
- 开关关着时零变化。

**Non-Goals**：
- 不改出站审批、轮次锁、自动跟进；
- 不改旧接口的原价口径（FIX-26b）；
- 不改汇总接口、`next-step.ts`、招标要求页、审批中心；
- 不把搜到的候选自动加进本项目；
- 零 schema。

## Decisions

### D1：第 ① 步挂一个新组件，询价区按需保留

- `bid-page-v2.tsx` 的 ① 改成：
  ```
  <SourcingStep projectId orgId canManage showAmounts onChanged={refreshSummary} />
  ```
  `SourcingStep` 里含表、表上方按钮、待批卡的审批面板、寻源建议摘要（只在能看金额时）、「进入采购工作台」链接、抽屉实例，以及：
  - 能看金额时：`<ProjectInquirySection … bidPage={{ entry, entryError, reloadToken, onChanged }} />`；
  - 看不到金额时：一句说明 `SOURCING_TEXT.roundsHidden`。
  - 「进入采购工作台」只给能编辑的人（只读的人只看到表与表下方的区块）。
  - 入口（`GET …/tender-rfq/entry`）由 `SourcingStep` 取一次，只在用得上时取（能编辑或能看金额），询价区不再自己取。
- 不再挂 `TenderSourcingEntry`、`ProjectSupplierLinks`；改版前的页面（`bid-tab.tsx`）一字不动。
- **询价区的新页面模式**：加一个可选属性 `bidPage?: { entry, entryError, reloadToken, onChanged }`，给了时：
  - 不放「问供应商要价」按钮、按钮旁的实时说明与它自己的抽屉（说明挪到表上方「起草询价」旁）；
  - 用传进来的入口数据，不再自己取；要刷新入口的地方（自动跟进开关、跟进状态、重试）改调 `onChanged`；
  - `reloadToken` 变化时重新拉轮次（首次渲染不算）；
  - 自己的动作（手工建一轮、批准、驳回、催单、明细里的改动）成功后自己重拉轮次并调 `onChanged`，新页面重新读表、取入口、请求汇总，不再换 `reloadToken`；
  - 没有轮次时那句指向表上的「起草询价」（「问供应商要价」不在询价区里）；
  - 把 `v2Copy` 传给轮次卡里的审批面板（发询价卡与催单卡）。
  - 回调放在 ref 里：新页面每次渲染换了回调的身份，也不重跑取数。
  - 不给时与改动前逐字节相同。
- **表根节点** `id="project-suppliers"`；`entry-mode.ts` 的 `sectionForAnchor` 认它属于 ①。询价区仍带 `id="rfq-section"`。
- **否决 A：把询价区拆开、在表里逐家展开轮次明细**。轮次明细（`InquiryDetail`、比价分析）带供应商原价，属于 FIX-26b 与 CHAIN-2e 正在改的范围（`quote-analysis-panel.tsx`）。本 change 不碰，询价区原样给能看金额的人。
- **否决 B：新旧两份入口各取各的**。起草后一边刷新、另一边不刷新，入口接口每次还会重复跑两遍。

### D2：表的数据，一个新只读接口，按家合并

- `GET /api/projects/{id}/bid-page/suppliers` 的处理顺序：
  1. 项目读守卫；
  2. 开关、组织名单、招投标项目，不满足就 404，在读询价与供应商之前返回。
- **行**：关联卡里的供应商（含「不用了」）∪ 本项目没取消的询价轮次里的供应商。汇总接口数「本项目供应商」时只排除「不用了」的关联卡（询价里的照算），所以 ① 标题的家数与表里在用的行数可能不同，这里照实不改。
- **来源**（纯函数，按先后命中）：
  1. 供应商 `source = "trade_data"` → 进口线索；
  2. `source = "supplier_intel_signal"`，或本项目任一次搜索里这家的候选 `originSource ∈ {EXTERNAL_SEARCH, NEW_DISCOVERY}`，或本项目有一条 LINKED 线索指向这家 → 系统寻到；
  3. 其余 → 自己添加。
  - 内部来源（MEMORY / HISTORICAL_SUCCESS / SAVED）不算：`savedSupplierAdapter` 会把组织全部在用供应商（≤ 100 家）建成候选，按候选认的话，库里几乎每家都是「系统寻到」。
- **状态**：关联卡 `role = rejected` → 不用了，带原因（空就不带）；其余或没有关联卡 → 在用。供应商本身停用（`status ≠ active`）时补「供应商已停用」。
- **询价状态**（纯函数，输入是这家在没取消轮次里的明细，加上这家所在的发询价卡轮次与卡的状态）：
  1. 最近一次发出的明细 = 轮次号最大、状态不是 pending 的那条，与 `countInquiry` 同一取法；
  2. 这家在一张 `status = approved`（已批准、正在发出）的卡里，且那一轮号 ≥ 最近一次发出的号 → 「已批准，正在发出」；
  3. 否则这家在一张 `status = pending` 的卡里，且那一轮号 > 最近一次发出的号或从没发出过 → 「已起草待批」，卡已过期补「已过期」；
  4. 否则看最近一次发出的状态：replied / quoted / declined → 已回，补「已报价」（任何一轮报过价）/「拒绝」/「回了没报价」；sent / no_response → 已发，no_response 补「没回复」；
  5. 都没有 → 未询。
  - pending（不看过期）与 approved 两种都认，与入口的轮次锁同一口径（`tender-rfq/service.ts:393-395`）：表上的状态与「为什么不能再起草」对得上。
  - ① 标题仍按汇总口径（只数没过期的待批卡）。两处不同写进出入与交接。
- **报价**（只在能看金额时出键）：取轮次号最大的已报价明细，写单价、总价、币种，用 `formatMoneyZh`。不用 `quoteCellView`，因为 CHAIN-2e 改了它的签名。
- **排序**：在用在前；同组内有关联卡的按卡的建立时间，没有的按这家最早一条询价明细的建立时间。
- **金额门**：`sourcing/amounts-gate.ts`，与汇总接口同一判定：`resolveFinancePrivilege` + `resolveQuoteCapabilities(access, { financeManage })` + `canViewBidAmounts`。
  - 放进单独的文件，不改汇总接口。main 上直接调 `resolveQuoteCapabilities` 的现在只有汇总接口；CHAIN-2e 合并时要连这个新文件一起改签名，交接与给协调会话的说明里写明。
- **响应白名单**：
  - 顶层：`rows`、`canEdit`、`canViewAmounts`、`supplierSearch`（`{ enabled: true }` 或 `null`）、`sourcingSummary`（`{ poolCount }` 或 `null`，只在能看金额时可能非空）、`workspaceHref`；
  - 每行：`supplierId`、`name`、`source`、`inUse`、`reason`、`supplierInactive`、`inquiry`（状态与明细）、`email` 是否就绪（布尔，不给地址），以及能看金额时的 `quote`。
- **否决 C：读 `GET …/inquiries`**。它对所有项目读者照给原价。
- **否决 D：表里也列出没关联、没询过价的系统候选**。内部池最多 100 家、未筛选，会把表淹掉；它们在摘要入口与采购工作台里。

### D3：在用 / 不用了，新页面自己的写接口

- `PATCH /api/projects/{id}/bid-page/suppliers/{supplierId}`，请求体 `{ inUse: boolean, reason?: string }`。
  - `reason` 去首尾空白后至多 200 字，只在 `inUse = false` 时收；其它键忽略；`inUse` 不是布尔时 400「提交的内容格式不对，请刷新后再试」。
- **守卫**：项目写 → 组织在职成员（超级管理员除外），否则 403「只有本组织在职的项目负责人或项目管理员能改」→ 开关与招投标项目（404）。
  - 供应商要属于本组织、在本项目的行里，否则 404「这家供应商不在本项目里」。
- **写法**：
  - 有关联卡：
    - 设成不用了 → `role = rejected`、`selected = false`、`rejectReason = reason || null`；
    - 改回在用 → `role = candidate`、`rejectReason = null`；
  - 没有关联卡：建一张，`role` 按同一规则；
  - 并发建卡撞上唯一键时，改为更新那张卡；
  - 状态没变时不写库，返回 200。
- **审计**：对象字面量（FIX-26 审计守卫只认字面量）：
  - 改卡：`project_supplier_link_updated`，`before {role, rejectReason}`、`after {role, rejectReason, via: "bid_page"}`；
  - 建卡：`project_supplier_linked`，`after {supplierId, role, rejectReason, via: "bid_page"}`（规格「只记状态与原因」）。
- **并发**：改状态与添加供应商在读关联卡之前，都按（项目 + 供应商）取同一把事务级 advisory lock，并发连点时后到的等前一个提交后再读，不会撞唯一键；改状态另留撞唯一键时重走一遍的兜底。
- **响应**：`{ supplierId, inUse, reason }`。
- **否决 E：直接调关联卡的旧接口**。只在询价里出现的供应商没有关联卡，要先建再改，两步之间失败会留半截；旧接口不认两态，审计也写变量（`afterData: data`）。

### D4：添加供应商，两种方式、一个接口

- `POST /api/projects/{id}/bid-page/suppliers`，守卫同 D3（项目写 → 在职成员 → 开关），请求体二选一：
  - **新建** `{ name, email, contactName?, phone? }`：
    - 名称去首尾空白后 1–200 字；
    - 邮箱用询价「邮箱就绪」的同一个正则：`EMAIL_RE` 没导出，在 `contract.ts` 复写，并加对照测试，逐例与 `orderEntrySuppliers` 的 `ready` 一致；不 trim，首尾带空格算不合格；
    - 联系人、电话各至多 100 字。
    - 不合格 → 400，写哪一项不对：「名称要填，1–200 字」「邮箱格式不对，供应商收不到询价」。
  - **从供应商库选** `{ supplierId }`：要属于本组织、在用，否则 404「供应商库里没有这一家」。
- **新建时去重**：按（组织 + 规整后的邮箱）取事务级 advisory lock，再查组织里同一邮箱（不分大小写）的在用供应商：
  - 有 → 不新建，按「从库里选」处理，`matchedExisting: true`；
  - 没有 → 同一事务里建供应商（`source = "other"`、`sourceDetail = "标书与报价页添加"`、`createdById` = 当前用户）与关联卡（`role = candidate`）。
- **关联**：
  - 这家已经在本项目里且在用 → 不写库，`alreadyLinked: true`；
  - 是「不用了」→ 改回在用；
  - 没有关联卡 → 建。
- **审计**（对象字面量）：
  - 建关联卡：`project_supplier_linked`，`after {supplierId, role, via: "bid_page_add", createdSupplier: 布尔}`；
  - 改回在用：同 D3 的改卡审计。
- **响应**：`{ supplierId, name, createdSupplier, matchedExisting, alreadyLinked }`。页面写法：
  - 新建 →「已添加「名称」」；
  - 匹配已有 →「组织里已有这家供应商「名称」，已关联到本项目」；
  - 已在本项目 →「「名称」已经在本项目的供应商里」。
- **供应商库搜索**：用既有的 `GET /api/suppliers?orgId=&status=active&search=&pageSize=20`（在职组织成员只读），只列在用的，排除已在表里的。
- **浏览器里先校验**：提交前用同一个 `parseAddSupplierRequest` 挡一下（不发请求、写哪一项不对），接口照样再校验一次。
- **否决 F：前端连调 `POST /api/suppliers` 与关联卡接口**。两步不在一个事务里；旧接口不校验邮箱、不写建供应商的审计。
- **否决 G：只要项目写、不要在职成员**。项目写对负责人与 project_admin 不查在职（交接 §0.5k 第 7 条），离开组织的人能往组织库里建供应商。同类的寻源建议接口已加这一条（`tender-intel/sourcing/route.ts:23`）。

### D5：让系统去找、寻源建议摘要

- **让系统去找**：前端照采购工作台的两步调：
  1. `POST /api/supplier-intel/runs?orgId=…`，请求体 `{ projectId, useLlm: false }`；
  2. `POST /api/supplier-intel/runs/{id}/discover`。
  - 两个接口原样，都要项目写。
  - 传 `useLlm: false`：检索简报只用确定性的那份，不调用模型（硬纪律第 7 条「不增加新的 LLM 调用」）。
  - 外部检索仍受既有的外部情报总闸与 key 管。
- **按钮出现的条件**（读接口算）：供应商情报对本组织开通、看的人能编辑项目、而且真的是本组织在职成员（`requireSupplierIntelAccess` 走租户上下文、不给平台旁路，不是成员的超级管理员也会 403，所以超级管理员另查一次成员关系，`isRealActiveOrgMember`）。三条都满足才给 `supplierSearch.enabled`，否则按钮不出现、不报错。
- **页面写法**：
  - 请求中：「正在找…（可能要一两分钟）」，按钮不可点；
  - `runStatus = COMPLETED`：「找到 N 家候选（未筛选）{，另有 M 条外部线索}，去采购工作台查看」：
    - N = `candidatesCreated + candidatesDeduped`；
    - M = `signalsCreated + signalsDeduped`，为 0 时不写那半句；
  - `FAILED`：「这次没找成，请稍后再试」；
  - `RUNNING` / `TERMINAL_RACE` / 409：「这次搜索还在跑，请稍后去采购工作台看」；
  - 建运行失败（如项目还没有可用的招标分析）、403、404、500、断网：「这次没找成：」加接口给的说明，没有说明时写「请稍后再试」。
  - 搜到的候选不自动加进本项目。
- **寻源建议摘要**：读接口带 `sourcingSummary.poolCount`，条件与寻源建议卡一致：
  - 自动建候选池对本组织开通、供应商情报对本组织开通（卡只在它开着时才算家数，`sourcing-suggestions.ts:165`）、在职组织成员或超级管理员；
  - 另加能看金额（卡上有可比授标金额与市场价，按决定 C 归为带金额的区块）。
  - 家数来自 `loadAnalysisAndPool`：只给它加 `export`。
  - 页面写法：poolCount > 0 →「系统找到 N 家可能的供应商，查看」；0 或没有 →「查看系统的寻源建议」。点开在表下方挂原卡片 `<SourcingSuggestionsCard projectId />`。
- **否决 H：解析 `poolNoteZh` 那句话取数**。文案一改就坏。
- **否决 I：按采购工作台原样调（不传 `useLlm`）**。会调一次模型扩写简报，新页面多一个入口就是多一种调用。

### D6：从表上起草询价、待批卡的审批面板

- **抽屉加两个可选属性**，旧页面都不传 = 原样：
  - `initialSupplierIds?: string[]`：给了且非空时，默认勾选为其中在可选名单里、邮箱就绪的，至多 8 家，按给的先后。一家也勾不上时退回原来的分组预选；这种情况只会出现在「起草询价」，「向这家询价」在勾不上时不可点。
  - `v2Copy?: boolean`：给了时：
    - 「回复截止」按 D7 写；
    - 空名单那句改指本页（「组织里还没有供应商。先在上面「添加供应商」」）；
    - 结果页「之后的进度在「供应商询价」的这一轮里看」换成「之后的进度看上面「本项目的供应商」表」；
    - 审批面板传 `v2Copy`；
    - 抽屉标题写「起草询价」（与打开它的按钮同名）。
  - 表上方的提示：审批面板批准 / 驳回后的结果文字放进表上方的提示（面板随后卸载），其中的「「问供应商要价」」写成「「起草询价」」（新页面上没有前者）。共用面板自己的字、服务端的说明不在本 change 改，留给 BIDPAGE-8。
  - 原来那句 `groupPreselection({ groups: entry.supplierGroups, suppliers: entry.suppliers, max: MAX_SUPPLIERS }).selected` 原样保留，`supplier-groups.test.ts:210` 的断言不受影响。
- **两个入口**：
  - 「起草询价」：`initialSupplierIds` = 表里在用、未询、邮箱就绪的供应商，按表的顺序；
  - 「向这家询价」：只给这一家。这家没邮箱、已停用、或不在入口的可选名单里时，按钮不可点，分别写「这家还没有邮箱，先补上邮箱」「这家供应商已停用」「这家现在不能询价」。
- **入口不可发**（`state.enabled = false`）时，两个按钮都不可点，写入口给的那句原因：
  - 出路是 `#rfq-round-…`、看的人又看不到金额（轮次不在页面上）时，不给那个链接；
  - 待批卡的情形由下面的审批面板接住。
- **待批卡的审批面板**：表上方为入口 `pendingSends` 里的每一张卡挂一个 `RfqApprovalPanel`（`v2Copy`）。
  - 审批信息、邮件正文、附件信息都来自入口，不含金额。
  - 谁能批准、驳回由审批中心原有的判定决定（本 change 不改）：没指定审批人时起草人本人或组织管理员可以批。
  - 能看金额的人在询价区的轮次卡里也能看到同一张卡，两处是同一张，批准一次即可。
- **否决 J：「起草询价」只打开抽屉、用原来的分组预选**。表上已经写明哪些供应商在用、没问过，再让人在抽屉里重勾一遍，就白合了。
- **否决 K：待批卡只给审批中心链接**。看不到金额、能编辑的人起草后要在本页批自己的卡，跳出本页就违背「在本页往下走」。

### D7：入口在开关开着时多给两样；「回复截止」

- `GET …/tender-rfq/entry` 在开关开着时，响应多一个键 `bidPage: { hasCloseDate: boolean }`。
  - 可选名单在取数之后、`orderEntrySuppliers` 之前，并进本项目表里在用、状态正常的供应商（含只在询价里出现的），去重、不截断；之后照原规则排序。
  - 只对组织在职成员（或超级管理员）并：入口只要项目读权限，已离开组织、项目成员记录还在的人不该因此多看到排在最近 100 家之外的供应商邮箱（在职成员本来就能经 `/api/suppliers` 看全库）。
  - 这样可发的供应商家数可能变多，入口状态可能从「没有能询价的供应商」变成可发。项目页「下一步」卡（`tender-next-step/service.ts:195`）不传这个参数，两边在这一种情形下口径不同，写进交接。
  - 开关关着时响应与今天逐字相同：没有 `bidPage` 键，名单也不并。
- `loadRfqWebEntry` 加可选参数 `includeProjectSuppliers`，由入口接口按开关传。
- **入口原因「没有能询价的供应商」**：新页面上不用入口给的 `/suppliers` 出路，改成本页「添加供应商」按钮（`SourcingStep` 判 `reason`）。
- **抽屉的「回复截止」**：只在 `v2Copy` 时这样写，不传时仍是原来那句：
  - 有 `replyBy` → 原样；
  - 没有 `replyBy` 且 `bidPage.hasCloseDate === false` →「请尽快（项目没有截标日）」；
  - 没有 `replyBy`、项目有截标日、入口原因是询价单没生成成功的三种（没有已确认的要求 / 含不能发的内容 / 含招标身份信息）→「还算不出来：」加 `entry.state.message`；
  - 其余没有 `replyBy` 的情形（入口可发却算不出日期，如 RFQ-PDF-2 合入后截标就在今天；或因轮次锁、发件授权等别的原因不可发）→「请尽快」，不把别的原因当成回复截止的原因。
  - 新页面上询价单没生成成功时入口一定不可发、抽屉打不开，「还算不出来」那一支实际只在「抽屉开着、入口刷新」的窄路径上出现。用纯函数测。
- 附件超限只有送审时才知道，送审失败的那句原样显示在抽屉里。
- **不确定处 3**：生产上「明明有截标日也出现」的情形用现在的代码复现不出来，留到预发实测，交接写成未核实。
- **否决 L：入口在开关关着时也多给 `hasCloseDate`**。改了旧接口的响应，违反「开关关着时逐字不变」。
- **否决 M：并进的供应商排在原有名单之后、受 100 家上限**。`orderEntrySuppliers` 去重后会整体重排，名单本身没有上限（只有取数时 100 家），这种写法与代码不符。

### D8：「「需求」」写成「「招标要求」」，在出口替换

- **两个文件**：
  - `sourcing/copy.ts`：纯函数 `requirementsTabCopyV2(text)`，只把「「需求」」这四个字符换成「「招标要求」」，前端也能用；
  - `sourcing/copy-server.ts`：`copyForOrg(orgId, text)`，开关开着时调前者，关着时原样返回，只给服务端。
- **出口**（开关开着才替换）：
  - 询价入口：入口接口把 `state.message`、`state.action.label` 过一遍；
  - 送审报错：送审接口把 `rfqErrorToUserMessage` 的 `message` 与 `action.label` 过一遍；
  - 送审附件失败：`prepareRfqRound` 返回的 `message`（`service.ts:236`）过一遍。网页与 Muse `rfq` 都拿这一句；
  - 发信前附件命中身份：`execute.ts:91` 拿到 `rebuildFailureForExec` 的说明后过一遍。网页、审批中心、Muse `approve`（经 `approval/port.ts` 的 `outcome.error`）都拿这一句；
  - 预览 409：`attachment/route.ts:62` 过一遍；
  - 审批面板：前端第 212 行由属性 `v2Copy` 决定。新页面里的表上方、抽屉、询价区传，审批中心不传。
- **不改的两处**：自动起草失败说明与出路（`attachment-view.ts:106`、`auto-draft-pure.ts:210`），显示在招标要求页签，任务书 Out of scope「不动招标要求页」（出入第 1 条）。
- **文案常量所在的三个纯模块一字不改**：开关关着时这些文字逐字不变，既有逐字断言照样通过。新测试钉住三个文件的 sha256。
- **否决 N：在纯函数里加开关参数**。要改十几个调用点与它们的逐字测试，前端读不到开关还得层层传。出口替换只动 6 处，替换的只有一个固定的四字符串。
- **否决 O：直接改常量**。违反决定 A。

### D9：页面

- **表的列**：供应商（名称，纯文字：供应商详情页要供应商库的权限，项目里不少人点进去会被挡，不给链接）| 来源 | 状态 | 询价状态 | 报价（只在能看金额时）| 操作（只在能编辑时）。
- **操作列**：「向这家询价」，以及「不用了」或「改回在用」。设成「不用了」时弹一个可留空的原因框。
- **表上方**（只在能编辑时）：「添加供应商」（展开小表单：新建一家 / 从供应商库选）、「让系统去找」（满足条件时）、「起草询价」。
- **表下方**：
  - 能看金额时：寻源建议摘要入口（满足条件时）与询价区；
  - 看不到金额时：`SOURCING_TEXT.roundsHidden`：「询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。」
- **空表**：「还没有供应商。添加一家，或让系统去找。」，「让系统去找」不可用时只写「还没有供应商。添加一家。」，不能编辑时写「还没有供应商。」。
- **读表出错**（非 404）：「供应商表没加载出来，请刷新页面。」，不清空上一次成功的表。
- 所有中文文案放在 `sourcing/contract.ts` 的常量里，渲染测试逐字断言。
- **否决 P：给只读的人也显示按钮、点了再报 403**。按钮在没用的人面前出现就是误导，与 BIDPAGE-6 主按钮的做法一致：不该有的就不出现。

### D10：开关关着时零变化怎么证明

- **页面**：入口第一次渲染与 `BidTab` 逐字节相同（既有 `bid-page-v2.test.tsx:78`）；`bid-tab.tsx` 不改。浏览器抽检对比分支与 main 的标书页签 HTML 与截图。
- **共用组件**：抽屉、询价区、审批面板不传新属性时的静态渲染，在 main 上录成 sha256 常量，新测试逐个比对；录法与输入写在测试文件头。
- **入口接口**：开关关着时整份 JSON 与「不传新参数、不替换」时逐字节相同。隔离库测试比对；另钉 `web-entry.ts` 在开关关时的调用路径（源码断言）。
- **送审、Muse、执行器、预览**：开关关着时说明逐字等于纯模块原来的常量，隔离库测试与纯逻辑测试各断言一次；Muse 走的 `prepareRfqRound` 返回值单独断言。
- **三个新接口**：开关关、组织不在名单、不是招投标项目 → 守卫之后 404，不读请求体、不碰库。
- **前端代码**：共用的 `contract.ts`、`copy.ts` 只引能进浏览器的模块，源码断言看住（BIDPAGE-5 的构建事故）。
- **页面怎么测**：仓库没有浏览器测试环境（没有 jsdom），页面测试只能做服务端静态渲染。所以：
  - `SourcingStep` 收一个只给测试用的可选属性 `initial`（首屏就带着表与入口；页面不传，首屏是「正在读取」）；
  - 表、表上方、添加面板、待批卡、表下方拆成无状态的小组件，各自按固定输入渲染断言；
  - 读表结果、写后刷新的顺序、起草的门、两次搜索请求、添加与改状态的请求做成纯函数或注入 fetch 的函数；
  - 点击、真实请求与刷新在浏览器里抽检（任务 5）。
- **否决 Q：只靠 `git diff` 证明旧组件没改**。旧组件要加可选属性，diff 不为空，必须用渲染输出证明不传时一样。

## 与在途轨道

- **RFQ-PDF-2（`rfq-sheet-template-v2`，分支 `claude/adoring-feynman-w8btkv`，未开 PR，最后提交 2026-11-23）**：它也改 `rfq-web-entry-drawer.tsx` 的「回复截止」兜底文字（改成「请尽快（项目没有截标日，或离截标不到一天）」），并让 `computeReplyBy` 在截标就在眼前时返回空、入口仍可发；还改 `tender-rfq/service.ts`、`web-entry.ts`。本 change 的处理：
  - 抽屉原来那一行一字不动，新页面的写法另起一行（`replyShown`），文本上不冲突（`git merge-tree` 核对）；
  - 新页面「回复截止」在有截标日、入口可发却没有日期时写「请尽快」，不把可发时的说明当成原因——RFQ-PDF-2 先合后合都对；
  - `service.ts`、`web-entry.ts` 两边改的地方不重叠，能自动合并。合并前问了 Lucas：Lucas 2026-11-30 答复「可以合并」：门禁与 CI 通过后合并 BIDPAGE-2；RFQ-PDF-2 以后合入时重录那 4 个测试基线。
  - **后合的那一方要重录测试基线**（交叉验证把 `merge-tree` 结果放进临时目录跑过）：RFQ-PDF-2 改了 `web-entry-pure.ts`、`attachment-view.ts` 与抽屉兜底文字，`sourcing.test.ts` 钉的两个纯模块 sha256、`sourcing-step.test.tsx` 的 `drawerNoReplyBy` / `drawerEmpty` 两个渲染基线与「改版前的「回复截止」照旧」那条对照会失败，按 `__tests__/sourcing-shared-render.tsx` 文件头重录、把对照改成它的新兜底文字即可，行为不受影响。

- **CHAIN-2e #556**：本 change 不改它在改的文件。新的 `amounts-gate.ts` 调 `resolveQuoteCapabilities`，CHAIN-2e 合并时要改这一处签名（main 上目前只有汇总接口直接调它）；不复用 `quoteCellView`。合并后写进交接，并告知协调会话。
- **FIX-26 #588**：
  - 注册行冲突时两边都留；
  - 新审计一律写对象字面量，不进它的变量名单。
- **FIX-26b**（等 Lucas）：不改旧接口的原价口径；新表的报价列按金额门。
- **TREE-4 #594**：注册脚本、TASKFLOW 冲突时两边都留。

## 八条硬纪律

1. **零 schema**：只用既有表与列；`source = "other"` 是既有的自由文本取值。
2. **出站先审批**：
   - 询价仍是待批卡、人点了才发；
   - 「添加供应商」「在用 / 不用了」不发任何东西；
   - 「让系统去找」是既有的搜索，可能经既有的外部检索通道发查询（受外部情报总闸与 key 管），不对任何人发送内容；
   - 通知条数不变，有测试。
3. **禁止第三套队列**：不涉及。添加供应商与改状态用的 advisory lock 是事务级锁（随事务提交释放），不是租约，也不是队列。
4. **脱敏**：
   - 报价列与寻源建议入口只给能看金额的人，响应里连键都没有；
   - 抽屉、审批面板、入口不含金额；
   - 表不出供应商联系方式与备注；
   - 审计只记 role、原因与供应商 id；
   - 「不用了」的原因所有能看表的人都看得到，规格写明。
5. **不爬登录页**：「让系统去找」只经既有供应商情报的检索通道（公开搜索索引，受外部情报总闸与检索 key 管），不新增来源、不碰登录页。
6. **邮箱分离**：供应商邮箱只写进 `Supplier.contactEmail`，发信仍走既有询价流程。
7. **确定性优先**：表、来源、状态都是纯函数；「让系统去找」传 `useLlm: false`。
8. **测试注册**：
   - 三份新测试注册进 `test-all.sh` + `test-ci-unit.sh`，接在 BIDPAGE-5 的行之后；
   - `check-test-registry.sh` 通过，基线不加行。

## Risks / Trade-offs

- **同一邮箱去重只看在用供应商**：组织里有一家停用的同邮箱供应商时会新建一家。
- **「让系统去找」在分析批准前点过，会让 CHAIN-2 不再自动建池**：手动运行带 `canonicalAnalysisRunId`（`project-run-service.ts:77`），`auto-supplier-run.ts:46-60` 判为已有运行，摘要入口就一直没有家数。写进交接，请 Lucas 知道。
- **「让系统去找」同步执行**，耗时看搜索范围；`discover` 没有声明 `maxDuration`（未查到），平台超时会落到「这次没找成」。
- **出口替换只认「「需求」」这四个字符**：以后新加的说明若不带书名号就不会被替换；BIDPAGE-8 的守卫另管全页文案。
- **审批中心里的审批面板不传 `v2Copy`**：同一张卡在审批中心与新页面上的提前说明，「需求」二字可能不同。
- **① 标题与表的待批口径不同**：标题只数没过期的待批卡，表把过期但还没被清理的卡也写成「已起草待批（已过期）」。
- **「下一步」那句对能编辑的看不到金额的人不准**（出入第 8 条），等 CHAIN-2e 合并后改。
- **CHAIN-2e 合并时要改 `amounts-gate.ts` 一处签名**。

## Migration Plan

- 无数据迁移。合并后开关仍关，生产无变化。
- 回退：回退本 PR，或开关保持关。新页面加的供应商与关联卡是普通记录，旧页面照常显示。

## 验证方式

- **纯逻辑**：`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`
  - 来源先后（含内部来源不算）、在用 / 不用了、询价状态各种组合（多轮、待批、过期、已批准正在发出、拒绝、没回复）；
  - 报价只在能看金额时出键、排序、预先勾选；
  - 邮箱规则与 `orderEntrySuppliers` 的 `ready` 逐例一致；
  - `requirementsTabCopyV2`、「回复截止」几种写法、「让系统去找」结果的写法；
  - 源码断言：三个纯模块的 sha256；出口替换都经开关；`useLlm: false`；新的前端文件不引服务端模块；审计槽位是字面量。
- **渲染**：`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`
  - 表的各种状态、看不到金额 / 没有编辑权时的样子、按钮出现条件与不可点原因、空表、读表出错、摘要入口、待批卡的审批面板；
  - 抽屉 / 询价区 / 审批面板不传新属性时与 main 的 sha256 相同。
- **隔离库**：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`
  - 三个接口的开关、守卫、在职成员、别的项目、跨组织；
  - 行的来源（含「先自己添加、后被内部池列为候选，仍是自己添加」）、询价状态的查询条件（别的项目的候选、过期与已处理的卡）；
  - 报价列的门、字段白名单；
  - 添加供应商的两种方式、去重与并发、在用 / 不用了的建卡与改卡、审计；
  - 入口在开关开 / 关时的整份响应；
  - 送审与 `prepareRfqRound` 在开关开 / 关时的说明；
  - 从表上起草后变成待批；看不到金额的人起草得到一张待批卡；
  - 通知条数与出网计数不变。
- **既有测试照样全过**（改到的写明）：
  - `bid-page-v2.test.tsx`：第 179、198–229 行改认新组件；第 223 行的说明换成新那句，被断言的性质变为「看不到金额时轮次明细不在页面上、表在」；
  - `web-entry-pure.test.ts`、`auto-draft-pure.test.ts`、`attachment.test.ts`、`attachment-db.isolated.test.ts`、`supplier-groups.test.ts`、`sourcing-suggestions.test.ts`、`muse-bridge-pure.test.ts`；
  - 读共用源码的：`web-next-step.test.ts`、`analysis-update-note.test.tsx`、`tracking-notify-wiring.test.ts`（含第 145–148 行 entry 路由与 `web-entry.ts` 的逐字正则）、`decision-gates.test.tsx`、`rfq-timing-settings.test.tsx`、`project-identity-deny.test.ts`、`stage-auto.test.ts`、`quote-actions.test.tsx`、`quote-step.test.tsx`。
