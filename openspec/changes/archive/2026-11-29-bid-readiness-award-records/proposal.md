# Proposal：投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史合同（CHAIN-3d）

TASKFLOW：CHAIN-3d（新增一行；Phase F（续）— 情报串联的后续）。来由：CHAIN-3b 的 Out of scope「不改「历史授标与采购」阶段（`AWARD_RECORDS` 这份材料同样没有从授标记录推导；要不要做另立 change）」；交接文档 §0.5h 第四十五次「之后还有什么」第 2 条「「历史授标与采购」从授标记录推导 `AWARD_RECORDS`（#535）」；Lucas 2026-11-29 在「这个会话做什么」里选了「Do unclaimed follow-ups (Recommended)」（三件没人认领的后续，各自一个 change、一个 PR，第 2 件就是本 change），随后授权「全部按照你推荐去的做。你全权接管」（按推荐定、多层审查无阻断后由本会话合并）。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

投标工作区的「历史授标与采购」阶段要「历史授标或采购记录」这份材料，但服务端从来没推导过它：组织里已有确认过的授标、项目上已关联的前序合同，阶段表照旧说「官方授标与合同披露仅支持人工提供；没有人工提供的材料」。

## What Changes

- 修改投标工作区读取的「手头材料」推导：满足下面任一条时多一项「历史授标或采购记录」——
  - 授标情报开关（`T4_AWARD_INTELLIGENCE_SCHEMA_READY`）开着，本组织有一条有效的授标，经人工确认或系统核实（系统核实的是自动检索观察到的公开授标），采购方与本项目的采购方规范化后相同、或记录本身挂在本项目上；本项目登记投标结果时自动写进去的那几条（我方中标、我方没中时填的中标方）不算；招标编号与本项目相同的（这一标自己的授标）也不算。
  - 采购记录开关（`PROCUREMENT_RECORDS_SCHEMA_READY`）开着，本项目在「历史采购与资料申请」里关联了一份历史合同（前序 / 相关历史）。
- 让授标那一半只对平台超级管理员与本组织有效成员查；已被移出组织、但项目成员关系还在的人读工作区时只看历史合同那一半；成本核算、「下一步」与投标页摘要两类都不查。
- 让任一半查询出错时按没有算、记一行不含名称与 id 的警告，读取照常返回。
- 让「历史授标与采购」阶段有自己的说明：执行时写明只用了哪两类记录、去哪里看、不是官方来源的全部记录；仅人工时写明还缺什么、「待人工复核」的授标不算（「AI 提取·待确认」本来就不算）。「进口线索」等其它阶段的说明不变。
- 保持两个开关都关、或项目没有这类记录时，读取结果的材料与阶段决定与现在相同（只有「历史授标与采购」仅人工时的说明换成新写法）。
- 保持读取结果不带授标记录或历史合同的条数、中标方、金额或编号。

## Out of scope

- 不改阶段策略表的分类与决定规则（`src/lib/tender-bid-readiness/stage-policy.ts` 只多两个可选的说明字段，只有「历史授标与采购」用）。
- 不改授标记录的写入、确认、撤回与去重（`src/lib/tender-intel/awards.ts`、`own-result-backfill.ts`、`orchestrate.ts`），不改采购记录的关联与监控（`src/lib/procurement-records/` 既有文件）。
- 不把「待人工复核」（含 CHAIN-1b 人工录入的 Alberta 授标、疑似重复）或「AI 提取·待确认」的授标算作材料；组织管理员确认后才算。
- 不在阶段说明里显示条数；不改投标工作区面板（`src/components/tender/bid-workspace-panel.tsx` 归 BIDPAGE 会话，别的分支也在改；「去哪里看」写进阶段说明）。
- 不新增开关、不加索引。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `tender/bid-workspace`：修改「读取返回算出的结果」——「手头材料」的推导多一条历史授标或采购记录，读取结果也不含这些记录的条数或内容；新增「历史授标或采购记录这份材料的口径」「授标那一半只给本组织有效成员」「查不出来时按没有」。
- `tender/stage-policy`：修改「未接通的来源不询问、不执行」——「历史授标与采购」执行与仅人工时的说明。

## Impact

- 新增：`src/lib/tender-intel/award-readiness.ts`（只读，只依赖 `@/lib/db`、`./award-flags`、`./awards`（招标编号规范化）、`@/lib/corporate-memory/normalize`）、`src/lib/procurement-records/readiness-links.ts`（只读，只依赖 `@/lib/db` 与 `./flags`）。
- 修改：
  - `src/lib/tender-bid-workspace/store.ts`：`loadWorkspaceContext` 多读项目采购方与招标编号，多一个必填选项 `historySources`（`awards_and_links` / `links_only` / `none`）。历史合同那一半 1 次查询，与其它查询并行。授标那一半在项目查询之后，通常 3 次以内：采购方相同的 1 次（一整页都是本标自己的招标编号时才翻页）；没找到时，挂在本项目上的记录 1 次、它们的来源 1 次。已有历史合同关联、或不是 `awards_and_links` 时不查授标；`none` 时历史合同也不查。
  - `src/lib/tender-bid-workspace/workspace-view.ts`：`deriveMaterials` 多一条、上下文多一个可选字段。
  - `src/lib/tender-bid-readiness/stage-policy.ts`：两个可选说明字段，只设在「历史授标与采购」上。
  - 调用方：`src/app/api/projects/[id]/bid-workspace/route.ts`（读与写按调用人算 `historySources`）；`src/app/api/projects/[id]/bid-workspace/cost-sheet/route.ts` 与 `src/lib/tender-next-step/service.ts`（不读材料，传 `none`；`src/lib/bid-page-v2/service.ts` 经「下一步」的取数间接调用，随之不查）。
- 测试：
  - `stage-policy.test.ts`、`workspace-view.test.ts` 加用例。
  - 新增隔离库测试 `src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`（源码断言与纯函数用例不连库也跑），登记进 `scripts/test-all.sh`、`scripts/test-ci-unit.sh`。
- 零 schema、零依赖、零新增模型调用、零外部请求。
