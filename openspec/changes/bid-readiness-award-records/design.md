# Design：投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史合同

## Context

- 阶段决定（TI-3b，`decideStages`）是纯函数。「历史授标与采购」阶段取决于来源 `OFFICIAL_AWARDS`。它在缺省来源清单里是公开来源，解析为「仅人工」。手头有 `AWARD_RECORDS`（「历史授标或采购记录」）时决定为「执行」，没有时为「仅人工」，出现在面板「未接通或仅人工的来源」清单里。
- 投标工作区读取（TI-4a）由 `deriveMaterials` 推导材料。CHAIN-3b 加了 `IMPORT_LEADS`（`src/lib/tender-import-leads/readiness-count.ts` → `WorkspaceContext.hasImportLeads`）。`AWARD_RECORDS` 从没被推导过。
- 授标记录（T4，`AwardRecord` / `AwardRecordSource`，开关 `T4_AWARD_INTELLIGENCE_SCHEMA_READY`）：
  - `status` 为 `ACTIVE` / `NEEDS_REVIEW` / `RETRACTED`；`verificationStatus` 为 `AI_EXTRACTED`（界面「AI 提取·待确认」）/ `HUMAN_CONFIRMED` / `SYSTEM_VERIFIED` / `NEEDS_REVIEW`（界面「待人工复核」）。
  - 写入方之一：本项目「历史授标检索」的人工确认（`HUMAN_CONFIRMED`，带 `projectId` 与填写的采购方；来源键 `canadabuys:…` / `web:…` / `manual:{项目}:winner:{中标方}`）。
  - 写入方之二：外部情报编排自动观察到的公开授标（`src/lib/tender-intel/orchestrate.ts`，`ACTIVE` + `SYSTEM_VERIFIED`，采购方取自检索结果，不挂项目，招标编号是 CanadaBuys 的参考号）。它也可能观察到这一标自己的授标。
  - 项目自己的招标编号存在 `Project.solicitationNumber`；授标的招标编号用 `normalizeSolicitationKey`（大写、去掉标点与空白）比较，与 `awards.ts` 判断「是不是另一次招标」同一规则。
  - 写入方之三：组织「历史中标」页的确认与 CHAIN-1b 的 Alberta 人工录入（录入时「待人工复核」，组织管理员确认后 `HUMAN_CONFIRMED`）。
  - 写入方之四：本项目登记投标结果时的自动写入（`own-result-backfill.ts`）。我方中标写 `own-result:{项目}`，我方没中时填的中标方写 `tender-result-winner:{项目}`；撤回后重记用后继键 `{基础键}:after:{id}`。这些都带该项目的 `projectId`。
- 采购记录（PROC-1，开关 `PROCUREMENT_RECORDS_SCHEMA_READY`）：项目详情「情报」页签的「历史采购与资料申请」卡读 `ProcurementTenderLink`（`relation` 为 `CURRENT` / `PREDECESSOR` / `RELATED_HISTORY`）。关联由人在采购情报或申请卡里做（`linkInstrumentToTender`），跟随招标公告时自动建 `CURRENT`。所以「采购记录」有自己的数据来源，就是项目关联的历史合同（前序 / 相关历史）。
- 能读投标工作区的人：项目负责人、本组织组织管理员、项目成员。已被移出组织、但项目成员关系还在的人也能读（`src/lib/projects/access.ts` 既有行为）；授标记录是本组织跨项目的信息，不该借阶段表漏给他们。

## Goals / Non-Goals

**Goals**：本项目有可用的历史授标或关联的历史合同时，阶段表如实说「执行」并写明用了什么、去哪里看；没有时写明还缺什么；两个开关都关、或没有这类记录时，材料与阶段决定与现在相同。

**Non-Goals**：
- 不改阶段策略表的分类、决定规则与来源清单（`src/lib/tender-bid-readiness/stage-policy.ts` 只多两个可选说明字段；`src/lib/tender-competition/source-status.ts` 不动）。
- 不改授标的写入、确认、撤回、去重与寻源取数（`src/lib/tender-intel/awards.ts`、`own-result-backfill.ts`、`orchestrate.ts`、`sourcing-suggestions.ts`）。
- 不改采购记录既有文件（`src/lib/procurement-records/` 里的关联、监控、申请）。
- 不改投标工作区面板（`src/components/tender/bid-workspace-panel.tsx`，归 BIDPAGE 会话，别的分支也在改）；面板已按阶段说明与清单渲染。
- 不改「下一步」卡与投标页摘要的判定（`src/lib/tender-next-step/`、`src/lib/bid-page-v2/`），它们只多传一个 `historySources: "none"`，输出不变。
- 不改「进口线索」阶段的说明与 CHAIN-3b 的断言。

## Decisions

### D1：授标记录只算「有效 + 人工确认或系统核实」的

条件：`orgId` = 项目组织、`status = "ACTIVE"`、`verificationStatus ∈ { HUMAN_CONFIRMED, SYSTEM_VERIFIED }`。这与 CHAIN-3 取历史中标者（`loadProjectWinners` 的 `EVIDENCE_BACKED`）、投标文件草稿取授标（`tender-bid-draft/gather.ts`）同一口径。系统核实的就是 `orchestrate.ts` 自动观察到的公开授标（CanadaBuys 开放数据，同一采购方），也算。我方自己的中标与我方别的项目登记的结果也算（见 D2）。

- 备选 A：凡是没撤回的都算（含「待人工复核」「AI 提取·待确认」）。否决：CHAIN-1b 录入的 Alberta 授标在组织管理员确认前是「待人工复核」，疑似重复也是；阶段说「执行」等于告诉人「这份材料可以用」，没确认的不该算。
- 备选 B：只算他人的授标（`listOthersAwardsForBuyer`，剔除我方中标与我方登记的结果）。否决：那是 CHAIN-2 / CHAIN-3 找「对手」的口径。这个阶段问的是「这个采购方过去怎么买」，我方上次在这个采购方中标正是最直接的历史；授标情报主规格也把我方中标留在历史授标列表里。
- 备选 C：不算系统核实的。否决：它们是自动检索到的公开授标，与人工确认同等可用，CHAIN-3 也算。

### D2：采购方相同或挂在本项目上；本项目自己登记的结果不算（以最早的来源为准）

算的范围：采购方规范化后与本项目 `clientOrganization` 相同（`normalizeBuyerName`，与 `listAwardsForBuyer` 同一规范化），或 `projectId` = 本项目。

不算的：
- **最早那条来源**的键等于 `own-result:{本项目}` 或 `tender-result-winner:{本项目}`，或是这两个基础键后接 `:after:` 的后继键。那是本标自己的结果，不是它的历史。只比基础键与 `{基础键}:after:` 开头，所以 id 以本项目 id 开头的别的项目不会被误认。「最早」按来源的写入时间（`createdAt`），同一时间按来源 id。
- 招标编号与本项目 `solicitationNumber` 规范化后相同的。那是这一标自己的授标：外部情报一旦自动观察到它，阶段就会从「仅人工」跳到「执行」。项目没填招标编号时不做这一项。

查法（找到就停，不数条数）：
1. 查采购方相同、且 `projectId` 为空或不是本项目的，按页取（每页 50 条，按 id），一页里有一条不是本标自己的招标编号就算；整页都是本标自己的才翻下一页。这些不可能是本项目登记的结果；Prisma 的 `not` 不含空值，要写成 `OR: [{ projectId: null }, { projectId: { not: 本项目 } }]`。招标编号只能在取回来以后按规范化比（库里存的是原文）。
2. 否则取 `projectId` = 本项目的有效已确认记录（每个项目只有几条），剔除本标自己的招标编号，读剩下的来源，按最早来源判定，剩下一条就算。

- 备选 A：只按采购方。否决：没填采购方的项目，在本项目历史授标检索里人工确认的授标就进不来。
- 备选 B：只按 `projectId`。否决：组织「历史中标」页的确认、CHAIN-1b 录入、系统核实的公开授标都不挂项目。
- 备选 C：按 `projectId` = 本项目剔除。否决：本项目历史授标检索的人工确认也带本项目的 `projectId`，那是真正的历史。
- 备选 D：剔除所有登记结果时写入的记录（含我方别的项目）。否决：见 D1 备选 B。
- 备选 E：只要任一来源是本项目的结果就剔除。否决：一条公开授标先被人工确认、后来本项目登记结果时又挂上，它首先是公开的历史；以最早的来源为准，与 `listOthersAwardsForBuyer` 判定「谁创建的」同一规则。
- 备选 F：不剔除本标自己的招标编号。否决：外部情报自动观察到这一标的公开授标后，阶段就从「仅人工」跳到「执行」，把这一标自己的结果当成了它的历史。
- 备选 G：在库里按招标编号原文排除。否决：同一编号的写法不一（大小写、空格、连字符），只能按规范化比。

### D3：采购记录 = 本项目关联的历史合同（前序 / 相关历史）

条件：`ProcurementTenderLink` 的 `orgId` = 项目组织、`projectId` = 本项目、`relation ∈ { PREDECESSOR, RELATED_HISTORY }`。不看采购工具的分拣状态。

- 备选 A：不算采购记录，只算授标。否决：材料名就是「历史授标或采购记录」、阶段名是「历史授标与采购」；人已经关联了上一份合同，阶段还说「没有人工提供的材料」，对不上。
- 备选 B：连 `CURRENT` 也算。否决：`CURRENT` 是这一标自己的公告，不是历史。
- 备选 C：按采购机构名去找没关联的采购工具。否决：各来源的机构名没有统一规范化，PROC-1 明确只靠人关联，不做模糊匹配。

### D4：各开关各管各的；关时不查

授标那一半只在 `isT4AwardSchemaReady()` 为真时查；历史合同那一半只在 `isProcurementSchemaReady()` 为真时查。两个都关 → 不查、材料里没有。不新增开关。

- 备选：再加一个本功能自己的开关。否决：两个来源各自已有开关，阶段表只是如实反映已有数据；投标工作区本身另有开关 `TENDER_BID_WORKSPACE_ENABLED`。

### D5：两个轻量新文件放在各自的模块里，工作区只拿一个布尔

- `src/lib/tender-intel/award-readiness.ts`：`hasAwardRecordsForReadiness({ orgId, projectId, buyer, solicitationNumber })` → 布尔。只 import `@/lib/db`、`./award-flags`、`./awards`（只用 `normalizeSolicitationKey`；`awards.ts` 本身也只依赖这几样，测试锁住）、`@/lib/corporate-memory/normalize`。两个回灌键前缀写成字面量，测试核对它们与 `own-result-backfill.ts` 里的键一致。
- `src/lib/procurement-records/readiness-links.ts`：`hasHistoryProcurementLinkForReadiness({ orgId, projectId })` → 布尔。只 import `@/lib/db` 与 `./flags`。
- `loadWorkspaceContext` 的项目查询多选 `clientOrganization` 与 `solicitationNumber`。历史合同那一半与其它查询并行。授标那一半要用项目查询拿到的采购方，排在其后；已有历史合同关联时不再查。
- 结果取「或」，放进 `WorkspaceContext.hasAwardRecords`（可选，缺省按没有）。它在返回对象里排在 `hasImportLeads` 之前，因为 CHAIN-3b 的源码断言要求 `hasImportLeads` 是最后一个字段。`deriveMaterials` 为真时加 `AWARD_RECORDS`。

- 备选 A：直接在 `store.ts` 里查两张表。否决：「什么算一条可用的授标 / 历史合同」是 T4 与 PROC-1 的约定，应留在各自目录。
- 备选 B：复用 `listAwardsForBuyer` 或 `listOthersAwardsForBuyer`。否决：前者最多取 200 条、不能「或」上本项目；后者口径不同（D1 备选 B），还会带进组织查询。
- 备选 C：在视图里分别带「有授标」「有历史合同」两个布尔。否决：阶段只认一份材料，多带一个字段没有用处，还多一处要锁住的输出。

### D6：查询出错按没有（取代第一版「不兜底」）

两个判定各自 `try / catch`：出错时 `console.warn` 一行固定文字（不带名称、id 与错误原文），返回 false。

- 备选：不兜底，抛错让读取失败（第一版的选择，与 CHAIN-3b 一致）。否决：这只是阶段表的一个辅助提示，却会让五处一起 500——投标工作区读取、保存后的返回、成本核算、「下一步」卡、投标页摘要（BIDPAGE-1 `bid-page-summary`）。按没有是安全的方向：阶段照旧「仅人工」，不会多说「有材料」。
- 备选：在每个调用方各自兜底。否决：五处重复，漏一处就又会 500。

### D7：查哪些来源由调用方明确给出（三个取值，必填）

`loadWorkspaceContext` 多一个必填选项 `{ historySources }`：
- `awards_and_links`：授标记录 + 本项目关联的历史合同。投标工作区读与写，调用人是平台超级管理员或本组织有效成员（`isSuperAdmin(user.role) || access.orgRole !== null`；`access.orgRole` 只在本组织成员关系有效时才有值）。
- `links_only`：只查历史合同。投标工作区读与写，其他能读项目的人（已被移出组织、但项目成员关系还在的人）。授标记录是本组织跨项目的信息；历史合同是本项目的数据，他本来就能在项目卡上看到。
- `none`：两类都不查。成本核算、「下一步」（含经它取数的投标页摘要）。它们只用价格表与可投标判定，不读材料与阶段表。

- 备选 A：不区分调用人。否决：已被移出组织、项目成员关系还在的人能从「执行」看出「本组织有这个采购方的已确认授标」。
- 备选 B：一个布尔「看不看授标」，历史合同总是查。否决：成本核算与「下一步」读不到材料，查历史合同纯属多余。
- 备选 C：两个布尔（授标、历史合同各一个）。否决：「只查授标、不查历史合同」这个组合没有调用方要，两个布尔也更容易传反。
- 备选 D：可选参数、缺省为两类都查。否决：新调用方一不留神就会漏给不该看的人；必填才逼每个调用方想清楚。

### D8：「历史授标与采购」有自己的说明；其它阶段不变

`StageDef` 多两个可选字段 `manualRunZh`、`manualMissingZh`，只设在「历史授标与采购」上。两句都写明「采购方与本项目相同（或挂在本项目上）」：组织里有很多别的采购方的已确认授标、或项目没填采购方时，「历史中标」页上有记录，阶段却说缺——不写这个条件两处就对不上。
- 靠人工材料执行：`只用本组织已确认或系统核实、采购方与本项目相同（或挂在本项目上）的历史授标（见「历史中标」页）和本项目关联的历史合同（见「情报」页「历史采购与资料申请」），不是官方来源的全部记录`
- 仅人工、没有材料：`官方授标与合同披露仅支持人工提供；还没有可用的记录：需要本组织已确认或系统核实、采购方与本项目相同（或挂在本项目上）的历史授标（待人工复核的不算），或本项目关联的前序 / 相关历史合同`。前半句沿用通用写法，所以照样写明是哪个来源。

「未接通」分支不改：缺省来源清单里 `OFFICIAL_AWARDS` 是公开来源，解析为「仅人工」。只有显式配置成未接通时才走到这一支，那时「官方授标与合同披露未接通；这不表示没有记录，而是没有查」照样准确，与进口线索一致。「已接通」分支（`{来源}已接通`）也不改。

- 备选 A：沿用通用的「只处理人工提供的历史授标或采购记录」。否决：系统核实的不是人工提供的；人也不知道这份材料从哪来、去哪里看、为什么没有。
- 备选 D：去掉前半句「官方授标与合同披露仅支持人工提供；」。否决：主规格要求仅人工时写明是哪个来源；保留后仍在 500 字之内。
- 备选 B：在面板上加链接或说明。否决：面板归 BIDPAGE 会话，别的分支也在改；写进阶段说明，面板原样显示。
- 备选 C：把「进口线索」也换成新写法。否决：CHAIN-3b 的规格与断言锁着那两句，不在本 change 范围。

## 与八条硬纪律的关系

1. 零 schema：遵守（只读既有 `AwardRecord`、`AwardRecordSource`、`ProcurementTenderLink`，不改 `prisma/`，不加索引）。
2. 出站先审批：不涉及（只读）。
3. 禁止第三套队列：不涉及。
4. 脱敏：遵守（读取结果只多一个材料键与一句固定说明，不带中标方、金额、编号或条数；警告日志不带名称与 id；Muse 通道不涉及）。
5. 不爬登录页：不涉及（不访问任何网站）。
6. 邮箱分离：不涉及。
7. 确定性优先：遵守（几次存在性查询，零模型调用）。
8. 测试注册：新隔离库测试登记进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；`bash scripts/check-test-registry.sh` 通过。

## 验证方式

- 纯函数：
  - `npx tsx src/lib/tender-bid-readiness/__tests__/stage-policy.test.ts`：「历史授标与采购」两句说明逐字；进口线索两句不变；配置成未接通 / 已接通时用通用说明；只有这一个阶段带自己的说明。
  - `npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts`：`hasAwardRecords` 缺省 / false / true 时的材料与阶段；缺省与 false 的读取结果 `JSON.stringify` 相同。
- 隔离库：`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`。
  - 不连库也跑：两个新文件的 import（认多行写法）；三个回灌键写法逐条与 `own-result-backfill.ts` 一致；`isOwnResultKeyOfProject` 的基础键、后继键、以本项目 id 开头的别的项目；`loadWorkspaceContext` 只有三处调用、各自的 `historySources`。
  - 授标：
    - 不算：「待人工复核」（两种状态组合）、「AI 提取·待确认」、已撤回、别的采购方、别的组织（挂着本项目 id）、本项目登记的结果（基础键、后继键、后来被公开数据观察到）。
    - 算：采购方写法不同（授标一侧、项目一侧 `"The City of  Fixture,"`）、系统核实、我方另一个项目登记的结果、挂在本项目上且最早来源是人工确认、没填采购方的项目；撤回后回到原样。
  - 历史合同：「当前」不算、前序与相关历史算、别的项目与别的组织（挂着本项目 id）不算。
  - 被移出组织的项目成员读 → 仅人工、授标两张表 0 次查询、历史合同 1 次；同一时刻组织管理员读 → 执行；历史合同照常算。成本核算与「下一步」：授标与历史合同都是 0 次（对照：组织管理员读工作区时都查）。
  - 本标自己的招标编号（规范化后相同、超过一页、挂在本项目上）不算；没有招标编号的同采购方项目算；第二页里有别的招标时算。
  - 以最早的来源为准：来源类型与键前缀一致；写入时间与观察时间故意相反；写入时间相同时按来源 id。
  - 开关：只开一个开关；两个都关时读取结果与什么都没有的项目相同；关时两张表的查询被换成假的 `Promise.reject` 也没被调到（对照：开着时会调到、出错按没有）。
  - 查询出错（第 1 步、第 2 步取记录、第 2 步取来源、历史合同，各注入一次 `Promise.reject`）：读取 200，阶段按没有，各记一行不带名称、id 与错误原文的 warn。
  - 经 `GET` 投标工作区读取：除材料与阶段外，写入前后整个响应逐字相同（不带中标方、金额、编号）。
- 既有不改期望：`stage-policy.test.ts` 与 `workspace-view.test.ts` 的既有断言、`bid-workspace-db.isolated.test.ts`、`readiness-submission-db.isolated.test.ts`、`readiness-count-db.isolated.test.ts`、`import-leads.test.ts`、`web-next-step(-db)`、BIDPAGE-1 `bid-page-summary` 的测试。
- 全量：`npm test`、`npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`openspec validate bid-readiness-award-records --strict`。

## Risks / Trade-offs

- 采购方写法不同、规范化后也不同的授标不算（与 CHAIN-2 / CHAIN-3 同一限制）。可以在本项目历史授标检索里确认一条，或把项目采购方改成同一写法。
- 本标的授标若先被别的路径记下（历史授标检索的人工确认、组织页的人工录入、重复建的项目），之后登记投标结果时又挂到这条记录上，它的最早来源不是本项目的结果，不会被剔除。这只发生在截标之后，那时这一阶段已经用不上。
- 这里的「有」包括我方过去的中标，所以和进口线索面板「本项目采购方的历史中标者（来自授标记录，不含我方结果）」的口径不同：阶段可能「执行」，而进口线索面板说「本项目采购方还没有他人中标的记录（不含我方结果），没法比对。」
- 第 2 步用不上 `projectId` 索引：`AwardRecord` 没有这个索引，为了零 schema 不加。它按 `[orgId, verificationStatus, status]` 走索引再过滤，最多扫本组织有效已确认的授标行。第 1 步走 `[orgId, buyerNameNormalized]`；关联表有 `[orgId, projectId]`。只在投标工作区读与写时查（成本核算、「下一步」、投标页摘要两类都不查）。
- 项目没填招标编号时，外部情报自动观察到的这一标自己的授标会被算成历史（阶段从「仅人工」变「执行」）。招标编号写法规范化后仍不同（例如带修订后缀）时同样。
- 同一采购方、同一招标编号但不同年份的授标也会被剔除：与 `awards.ts` 的 `isDistinctSolicitation` 用同一规范化（`normalizeSolicitationKey`），方向偏「按没有」。
- 能读投标工作区的本组织成员能从「执行」看出「这个采购方有已确认的授标，或本项目关联了历史合同」（看不到内容）。同组织成员本来就能在「历史中标」页与项目卡看到这些记录；不是本组织有效成员的人看不到授标那一半（D7）。
- 「查不出来」与「真的没有」是同一句「还没有可用的记录」，只在日志里有一行警告（D6）；不是本组织有效成员的人看到的也是这一句（D7）——这一点是有意的，不让他看出差别。
- 组织管理员撤回授标后，阶段在下次读取时回到「仅人工」。历史合同关联目前没有删除入口（只有建与改关系的 upsert），关联错了只能把关系改成「当前」——这是 PROC-1 既有的限制，不在本 change 范围。
