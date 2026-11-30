# Tasks：投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史合同（CHAIN-3d）

## 1. 有没有可用的记录、阶段说明

- [x] 1.1 新增 `src/lib/tender-intel/award-readiness.ts`：`hasAwardRecordsForReadiness({ orgId, projectId, buyer, solicitationNumber })`（开关关 → false 不查；条件、两步查法、「以最早的来源为准」与剔除本标自己的招标编号见 design D1 / D2；出错 warn 一行、按没有，见 D6；只 import `@/lib/db`、`./award-flags`、`./awards`、`@/lib/corporate-memory/normalize`）；新增 `src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts` 并同时登记进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（verify：`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts` 的授标用例全过；不连库时源码断言与 `isOwnResultKeyOfProject` 用例照跑；`bash scripts/check-test-registry.sh` 通过）
- [x] 1.2 新增 `src/lib/procurement-records/readiness-links.ts`：`hasHistoryProcurementLinkForReadiness({ orgId, projectId })`（开关关 → false 不查；`PREDECESSOR` / `RELATED_HISTORY`，见 design D3；出错按没有；只 import `@/lib/db` 与 `./flags`）（verify：同一隔离库文件里的历史合同用例全过：两种关系算，「当前」、别的项目、别的组织挂着本项目 id 都不算）
- [x] 1.3 `stage-policy.ts`：`StageDef` 加可选的 `manualRunZh` / `manualMissingZh`，只设在「历史授标与采购」上（design D8）（verify：`npx tsx src/lib/tender-bid-readiness/__tests__/stage-policy.test.ts` 新用例：两句逐字、进口线索不变、未接通 / 已接通用通用说明、只有这一个阶段带自己的说明；既有断言不动）

## 2. 工作区读取

- [x] 2.1 `workspace-view.ts`：`WorkspaceContext.hasAwardRecords`（可选）；`deriveMaterials` 为 true 时加 `AWARD_RECORDS`（verify：`npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts` 新用例；缺省与 false 的读取结果相同；既有断言不动）
- [x] 2.2 `store.ts`：`loadWorkspaceContext` 的项目查询多选 `clientOrganization`，多选 `solicitationNumber`，加必填选项 `{ historySources }`（`awards_and_links` / `links_only` / `none`，design D7）。1.2 与其它查询并行（`none` 时不调）；项目查询之后调 1.1（已有历史合同关联、或不是 `awards_and_links` 时不调）；结果取「或」。调用方：投标工作区读与写按调用人算（平台超级管理员或本组织有效成员 → 两类，否则只查历史合同），成本核算与「下一步」传 `none`（verify：隔离库用例经 `GET` 看到阶段执行、不在未接通或仅人工清单，除材料与阶段外写入前后响应逐字相同；被移出组织的项目成员读为仅人工且授标 0 次查询；成本核算与「下一步」两类都是 0 次；查询出错时 200；源码断言 `loadWorkspaceContext` 只有这三处调用、各自的取值）

## 3. 门禁与报告

- [x] 3.1 既有不改期望（verify：`stage-policy.test.ts` 与 `workspace-view.test.ts` 的既有断言、`bid-workspace-db.isolated.test.ts`、`readiness-submission-db.isolated.test.ts`、`readiness-count-db.isolated.test.ts`、`import-leads.test.ts`、`web-next-step.test.ts`、`web-next-step-db.isolated.test.ts`、BIDPAGE-1 `bid-page-summary` 的测试原样通过）
- [x] 3.2 全量门禁（verify：`npm test` 只有 main 上同样的既有失败；`npm run test:ci` PASS；`npm run typecheck`；`npm run lint:baseline` PASS；`openspec validate bid-readiness-award-records --strict`；`git diff origin/main -- prisma/ vercel.json` 为空）
- [x] 3.3 写 `docs/QINGYAN_CHAIN-3d_REPORT.md` + 更新 TASKFLOW 状态列（verify：报告含多维审查与门禁结果、留给 GATE 的问题（按推荐定，待 Lucas 确认）；TASKFLOW 情报串联表 CHAIN-3b / CHAIN-3c 之后新增 CHAIN-3d 一行为 `[~]`）
