# Proposal：投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史采购（CHAIN-3d）

TASKFLOW：CHAIN-3d（新增一行；Phase F（续）— 情报串联的后续；CHAIN-3b 的 Out of scope「`AWARD_RECORDS` 同样没有从授标记录推导」、交接文档 §0.5h 第四十五次「之后还有什么」第 2 条；Lucas 2026-11-29 让本会话做没人认领的后续）。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

投标工作区的「历史授标与采购」阶段要「历史授标或采购记录」这份材料，但服务端从来没推导过它：组织里已有人确认的授标记录、项目上已关联的前序合同，阶段表照旧说「官方授标与合同披露仅支持人工提供；没有人工提供的材料」。

## What Changes

- 修改投标工作区读取的「手头材料」推导：满足下面任一条时多一项「历史授标或采购记录」——
  - 授标情报开关（`T4_AWARD_INTELLIGENCE_SCHEMA_READY`）开着，本组织有一条有效、已确认（人工确认或系统核实）的授标记录，采购方与本项目的采购方规范化后相同、或记录本身挂在本项目上；本项目自己的结果回灌写进去的那几条不算。
  - 采购记录开关（`PROCUREMENT_RECORDS_SCHEMA_READY`）开着，本项目在「历史采购与资料申请」里关联了一份「前序」或「相关历史」采购。
- 让「历史授标与采购」阶段如实变为「执行」，说明沿用「只处理人工提供的历史授标或采购记录」，并从「未接通或仅人工的来源」清单里消失。
- 保持两个开关都关、或项目没有这类记录时，读取结果与现在逐字节相同。
- 保持读取结果不带授标记录或采购记录的条数、中标方、金额或编号。

## Out of scope

- 不改阶段策略表（`src/lib/tender-bid-readiness/stage-policy.ts`：十三个阶段的分类、决定规则与说明文字）。
- 不改授标记录的写入、确认、撤回与去重（`src/lib/tender-intel/awards.ts`、`own-result-backfill.ts`），不改采购记录的关联与监控（`src/lib/procurement-records/` 既有文件）。
- 不把「待复核」（`NEEDS_REVIEW`，含 CHAIN-1b 人工录入的 Alberta 授标、疑似重复）或 AI 抽取未确认的授标算作材料；组织管理员确认后才算。
- 不在阶段说明里显示条数，不改投标工作区面板（`src/components/tender/bid-workspace-panel.tsx`）。
- 不新增开关、不加索引。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `tender/bid-workspace`：修改「读取返回算出的结果」——「手头材料」的推导多一条历史授标或采购记录，读取结果也不含这些记录的条数或内容；新增「历史授标或采购记录这份材料的口径」。

## Impact

- 新增：`src/lib/tender-intel/award-readiness.ts`（只读，只依赖 `@/lib/db`、`./award-flags`、`@/lib/corporate-memory/normalize`）、`src/lib/procurement-records/readiness-links.ts`（只读，只依赖 `@/lib/db` 与 `./flags`）。
- 修改：`src/lib/tender-bid-workspace/store.ts`（`loadWorkspaceContext` 多读项目采购方、多两次「有没有」查询：采购那次与其它查询并行，授标那次在项目查询之后）、`src/lib/tender-bid-workspace/workspace-view.ts`（`deriveMaterials` 多一条、上下文多一个可选字段）。
- `loadWorkspaceContext` 的其它调用方随之多这两次查询：成本核算接口（不用材料，输出不变）、项目页「下一步」卡（`src/lib/tender-next-step/service.ts`，只用价格表与可投标判定，输出不变）、投标工作区保存（返回的 `view` 里材料与阶段随之变化）。
- 测试：`workspace-view.test.ts` 加用例；新增隔离库测试 `src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`（登记进 `scripts/test-all.sh`、`scripts/test-ci-unit.sh`）。
- 零 schema、零依赖、零新增模型调用、零外部请求。
