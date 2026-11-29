# Design：投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史采购

## Context

- 阶段决定（TI-3b，`decideStages`）是纯函数。「历史授标与采购」阶段取决于来源 `OFFICIAL_AWARDS`（公开来源，缺省「仅人工」），手头有 `AWARD_RECORDS`（「历史授标或采购记录」）时决定为「执行」，说明「只处理人工提供的历史授标或采购记录」；没有时为「仅人工」，出现在面板「未接通或仅人工的来源」清单里。
- 投标工作区读取（TI-4a）由 `deriveMaterials` 推导材料；CHAIN-3b 加了 `IMPORT_LEADS`（`src/lib/tender-import-leads/readiness-count.ts` → `WorkspaceContext.hasImportLeads`）。`AWARD_RECORDS` 从没被推导过。
- 授标记录（T4，`AwardRecord` / `AwardRecordSource`，开关 `T4_AWARD_INTELLIGENCE_SCHEMA_READY`）：`status` 为 `ACTIVE` / `NEEDS_REVIEW` / `RETRACTED`；`verificationStatus` 为 `AI_EXTRACTED` / `HUMAN_CONFIRMED` / `SYSTEM_VERIFIED` / `NEEDS_REVIEW`。写入方：本项目「历史授标检索」的人工确认（`HUMAN_CONFIRMED`，带 `projectId` 与填写的采购方）、组织「历史中标」页的确认与 CHAIN-1b 的 Alberta 人工录入（录入时 `NEEDS_REVIEW`，组织管理员确认后 `HUMAN_CONFIRMED`）、项目结果回灌（`own-result:{项目}` 我方中标、`tender-result-winner:{项目}` 我方没中时填的中标方，撤回后重记用后继键 `{原键}:after:{id}`；都带该项目的 `projectId`）。目前没有写入方写 `SYSTEM_VERIFIED`。
- 采购记录（PROC-1，开关 `PROCUREMENT_RECORDS_SCHEMA_READY`）：项目详情的「历史采购与资料申请」卡读 `ProcurementTenderLink`（`projectId`、`instrumentId`、`relation` 为 `CURRENT` / `PREDECESSOR` / `RELATED_HISTORY`），由人在采购情报或申请卡里关联（`linkInstrumentToTender`，组织成员以上）；跟随招标公告时自动建 `CURRENT`。
- 所以「采购记录」有自己的数据来源，就是项目关联的前序 / 相关历史采购；本 change 把它和授标记录一起算进同一份材料。

## Goals / Non-Goals

**Goals**：本项目有可用的历史授标或关联的历史采购时，阶段表如实说「执行（只处理人工提供的历史授标或采购记录）」；两个开关都关、或没有这类记录时与现在逐字节相同。

**Non-Goals**：
- `src/lib/tender-bid-readiness/stage-policy.ts`（策略表、说明文字、来源清单 `src/lib/tender-competition/source-status.ts`）。
- `src/lib/tender-intel/awards.ts`、`own-result-backfill.ts`、`sourcing-suggestions.ts`（授标的写入、确认、撤回、去重与寻源取数）。
- `src/lib/procurement-records/` 既有文件（关联、监控、申请）。
- `src/components/tender/bid-workspace-panel.tsx`（面板已按阶段说明与清单渲染，不用改）。
- `src/lib/tender-next-step/service.ts`、成本核算接口（只是随 `loadWorkspaceContext` 多两次查询，输出不变）。

## Decisions

### D1：授标记录只算「有效 + 已确认」的

条件：`orgId` = 项目组织、`status = "ACTIVE"`、`verificationStatus ∈ { HUMAN_CONFIRMED, SYSTEM_VERIFIED }`。与 CHAIN-3 取历史中标者（`loadProjectWinners` 的 `EVIDENCE_BACKED`）、投标文件草稿取授标（`tender-bid-draft/gather.ts`）同一口径。我方自己的中标与我方别的项目回灌的结果也算（见 D2）。

- 备选 A：凡是没撤回的都算（含待复核、AI 抽取）。否决：CHAIN-1b 录入的 Alberta 授标在组织管理员确认前是「待复核」，疑似重复也是「待复核」；阶段说「执行」等于告诉人「这份材料可以用」，没确认的不该算。
- 备选 B：只算他人的授标（`listOthersAwardsForBuyer`，剔除我方中标与我方结果回灌）。否决：那是 CHAIN-2 / CHAIN-3 找「对手」的口径；这个阶段问的是「这个采购方过去怎么买」，我方上次在这个采购方中标正是最直接的历史（授标情报主规格也把我方中标留在历史授标列表里）。

### D2：采购方相同或挂在本项目上；本项目自己的结果回灌不算

算的范围：采购方规范化后与本项目 `clientOrganization` 相同（`normalizeBuyerName`，与 `listAwardsForBuyer` 同一规范化），或 `projectId` = 本项目。不算：**最早那条来源**的键以 `own-result:{本项目}` 或 `tender-result-winner:{本项目}` 开头的记录（含后继键）——那是本标自己的结果，不是它的历史。

查法（找到就停，不数条数）：
1. 采购方相同、且 `projectId` 为空或不是本项目的，有一条就算（这些不可能是本项目的回灌；Prisma 的 `not` 不含空值，要写成 `OR: [{ projectId: null }, { projectId: { not: 本项目 } }]`）。
2. 否则取 `projectId` = 本项目的有效已确认记录（每个项目最多几条），读它们的来源、按最早来源判定，剩下一条就算。

- 备选 A：只按采购方。否决：没填采购方的项目，在本项目历史授标检索里人工确认的授标就进不来。
- 备选 B：只按 `projectId`。否决：组织「历史中标」页的确认、CHAIN-1b 录入都不挂项目。
- 备选 C：按 `projectId` = 本项目剔除。否决：本项目历史授标检索的人工确认也带本项目的 `projectId`，那是真正的历史。
- 备选 D：剔除所有结果回灌（含我方别的项目）。否决：见 D1 备选 B。

### D3：采购记录 = 本项目关联的「前序」或「相关历史」采购

条件：`ProcurementTenderLink` 的 `orgId` = 项目组织、`projectId` = 本项目、`relation ∈ { PREDECESSOR, RELATED_HISTORY }`。关联是人做的（或跟随公告时自动建的 `CURRENT`），不看采购工具的分拣状态。

- 备选 A：不算采购记录，只算授标。否决：材料名就是「历史授标或采购记录」、阶段名是「历史授标与采购」，项目卡叫「历史采购与资料申请」；人已经关联了上一份合同，阶段还说「没有人工提供的材料」，对不上。
- 备选 B：连 `CURRENT` 也算。否决：`CURRENT` 是这一标自己的公告，不是历史。
- 备选 C：按采购机构名去找没关联的采购工具。否决：各来源的机构名没有统一规范化，PROC-1 明确只靠人关联，不做模糊匹配。

### D4：各开关各管各的；关时不查

授标那一半只在 `isT4AwardSchemaReady()` 为真时查；采购那一半只在 `isProcurementSchemaReady()` 为真时查。两个都关 → 不查、材料里没有、读取结果与现在逐字节相同。不新增开关。

- 备选：再加一个本功能自己的开关。否决：两个来源各自已有开关，阶段表只是如实反映已有数据；投标工作区本身另有开关 `TENDER_BID_WORKSPACE_ENABLED`。

### D5：两个轻量新文件放在各自的模块里，工作区只拿一个布尔

- `src/lib/tender-intel/award-readiness.ts`：`hasAwardRecordsForReadiness({ orgId, projectId, buyer })` → 布尔；只 import `@/lib/db`、`./award-flags`、`@/lib/corporate-memory/normalize`。两个回灌键前缀写成字面量，单测核对它们与 `own-result-backfill.ts` 里的键一致。
- `src/lib/procurement-records/readiness-links.ts`：`hasHistoryProcurementLinkForReadiness({ orgId, projectId })` → 布尔；只 import `@/lib/db` 与 `./flags`。
- `loadWorkspaceContext` 的项目查询多选 `clientOrganization`；采购那一半与其它查询并行，授标那一半要用项目查询拿到的采购方，排在其后（已有历史采购关联时不再查）；结果取「或」放进 `WorkspaceContext.hasAwardRecords`（可选，缺省按没有；在返回对象里排在 `hasImportLeads` 之前，CHAIN-3b 的源码断言要求 `hasImportLeads` 是最后一个字段）；`deriveMaterials` 为真时加 `AWARD_RECORDS`。出错不另外兜底，与 CHAIN-3b 和 `loadWorkspaceContext` 里其它查询一致。

- 备选 A：直接在 `store.ts` 里查两张表。否决：「什么算一条可用的授标 / 历史采购」是 T4 与 PROC-1 的约定，应留在各自目录。
- 备选 B：复用 `listAwardsForBuyer` 或 `listOthersAwardsForBuyer`。否决：前者最多取 200 条、不能「或」上本项目；后者口径不同（D1 备选 B），还会带进组织查询。
- 备选 C：出错时按「没有」处理并 warn。否决：只给这两条兜底会与 CHAIN-3b、其它查询口径不一致；真出错时读取失败更容易被发现（两个开关本身就是「表在不在」的保护）。
- 备选 D：在视图里分别带「有授标」「有采购」两个布尔。否决：阶段只认一份材料，多带一个字段没有用处，还多一处要锁住的输出。

## 与八条硬纪律的关系

1. 零 schema：遵守（只读既有 `AwardRecord`、`AwardRecordSource`、`ProcurementTenderLink`，不改 `prisma/`，不加索引）。
2. 出站先审批：不涉及（只读）。
3. 禁止第三套队列：不涉及。
4. 脱敏：遵守（读取结果只多一个材料键，不带中标方、金额、编号或条数；Muse 通道不涉及）。
5. 不爬登录页：不涉及（不访问任何网站）。
6. 邮箱分离：不涉及。
7. 确定性优先：遵守（几次存在性查询，零模型调用）。
8. 测试注册：新隔离库测试登记进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；`bash scripts/check-test-registry.sh` 通过。

## 验证方式

- 纯函数：`npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts`——`hasAwardRecords` 缺省 / false / true 时的材料与「历史授标与采购」阶段（true → 执行、说明逐字、不在未接通或仅人工清单）；缺省与 false 的读取结果 `JSON.stringify` 相同；既有断言原样不动。
- 隔离库：`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`——
  - 授标：开关关 → false 且不查；采购方相同、`HUMAN_CONFIRMED` + `ACTIVE`、`projectId` 为空 → true；待复核 / AI 抽取 / 已撤回 / 别的组织 / 别的采购方 → false；采购方写法不同但规范化相同 → true；挂在本项目上、项目没有采购方 → true；只有本项目的 `own-result:` / `tender-result-winner:`（含后继键）→ false；我方另一个项目的回灌、同一采购方 → true。
  - 采购：开关关 → false 且不查；`PREDECESSOR`、`RELATED_HISTORY` → true；只有 `CURRENT`、关联在别的项目、别的组织 → false。
  - 经 `GET` 投标工作区读取看到阶段为执行、不在未接通或仅人工清单；除材料与阶段外，写入前后整个读取响应逐字相同（不带中标方、金额、编号）。
- 源码断言（同一隔离库文件或 `workspace-view.test.ts`）：两个新文件只 import 上面列出的模块；两个回灌键前缀与 `own-result-backfill.ts` 一致。
- 既有不改期望：`stage-policy.test.ts`、`workspace-view.test.ts` 既有断言、`bid-workspace-db.isolated.test.ts`、`readiness-submission-db.isolated.test.ts`、`readiness-count-db.isolated.test.ts`。
- 全量：`npm test`、`npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`openspec validate bid-readiness-award-records --strict`。

## Risks / Trade-offs

- 采购方写法不同、规范化后也不同的授标不算（与 CHAIN-2 / CHAIN-3 同一限制）；可以在本项目历史授标检索里确认一条，或把项目采购方改成同一写法。
- 授标记录 `projectId` 没有索引：第 2 步按 `[orgId, verificationStatus, status]` 走索引再过滤，最多扫本组织有效已确认的授标行；第 1 步走 `[orgId, buyerNameNormalized]`；关联表有 `[orgId, projectId]`。两个开关都开时，投标工作区读写、成本核算、「下一步」卡都会多这几次查询。
- 能读投标工作区的人能从阶段变「执行」看出「这个采购方有已确认的授标或本项目关联了历史采购」（看不到内容）。同组织成员本来就能在「历史中标」页与项目卡看到这些记录；影响可忽略。
- 说明里「人工提供」对 `SYSTEM_VERIFIED` 不精确；目前没有写入方写这个状态，等真有系统核实的来源接通时，应由来源状态（`OFFICIAL_AWARDS` 改为已接通）表达，届时阶段说明会变成「已接通」。
- 组织管理员撤回授标后，阶段在下次读取时回到「仅人工」。采购关联目前没有删除入口（只有建与改关系的 upsert），关联错了的只能把关系改成「当前」——这是 PROC-1 既有的限制，不在本 change 范围。
