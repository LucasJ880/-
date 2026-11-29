# Tasks：投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史采购（CHAIN-3d）

## 1. 有没有可用的记录

- [x] 1.1 新增 `src/lib/tender-intel/award-readiness.ts`：`hasAwardRecordsForReadiness({ orgId, projectId, buyer })`（开关关 → false 不查；条件与两步查法见 design D1 / D2；只 import `@/lib/db`、`./award-flags`、`@/lib/corporate-memory/normalize`）；新增 `src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts` 并同时登记进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（verify：`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts` 的授标判定用例全过——含 `projectId` 为空的同采购方记录算、本项目回灌含后继键不算、我方另一个项目回灌算；`bash scripts/check-test-registry.sh` 通过）
- [x] 1.2 新增 `src/lib/procurement-records/readiness-links.ts`：`hasHistoryProcurementLinkForReadiness({ orgId, projectId })`（开关关 → false 不查；`PREDECESSOR` / `RELATED_HISTORY`，见 design D3；只 import `@/lib/db` 与 `./flags`）（verify：同一隔离库文件里的采购判定用例全过：两种关系算，`CURRENT`、别的项目、别的组织不算）

## 2. 工作区读取

- [x] 2.1 `workspace-view.ts`：`WorkspaceContext.hasAwardRecords`（可选）；`deriveMaterials` 为 true 时加 `AWARD_RECORDS`（verify：`npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts` 新用例；缺省与 false 的读取结果相同；既有断言不动）
- [x] 2.2 `store.ts`：`loadWorkspaceContext` 的项目查询多选 `clientOrganization`，与其它查询并行调 1.2、项目查询之后调 1.1（已有历史采购关联时不调），结果取「或」（verify：隔离库用例经 `GET` 投标工作区读取看到「历史授标与采购」阶段为执行、不在未接通或仅人工清单；除材料与阶段外写入前后响应逐字相同；两个开关都关时与没有记录时相同）
- [x] 2.3 源码断言：两个新文件只 import design D5 列出的模块；两个回灌键前缀与 `own-result-backfill.ts` 的 `own-result:` / `tender-result-winner:` 一致（verify：隔离库文件里的源码断言通过，不连库时也执行）

## 3. 门禁与报告

- [x] 3.1 既有不改期望（verify：`stage-policy.test.ts`、`workspace-view.test.ts` 既有断言、`bid-workspace-db.isolated.test.ts`、`readiness-submission-db.isolated.test.ts`、`readiness-count-db.isolated.test.ts` 原样通过）
- [ ] 3.2 全量门禁（verify：`npm test` 只有 main 上同样的既有失败；`npm run test:ci` PASS；`npm run typecheck`；`npm run lint:baseline` PASS；`openspec validate bid-readiness-award-records --strict`；`git diff origin/main -- prisma/ vercel.json` 为空）
- [ ] 3.3 写 `docs/QINGYAN_CHAIN-3d_REPORT.md` + 更新 TASKFLOW 状态列（verify：报告含多维审查与门禁结果、留给 GATE 的问题；TASKFLOW 情报串联表 CHAIN-3b / CHAIN-3c 之后新增 CHAIN-3d 一行为 `[~]`）
