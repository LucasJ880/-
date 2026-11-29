# Tasks：组织级的「是不是同一家」全部裁决页（CHAIN-3e）

## 1. 纯函数

- [x] 1.1 `alias-decisions.ts` 的 `aliasTargetsFromRows(rows, targetIdOf)`：从裁决行的 `afterData.pairKey` 建对照，只认 `targetIdOf(pairKey) === targetId` 的行。`aggregate-pure.ts` 新增 `OrgDecidedPairView` 类型、`pageOrgDecisions`（每页 50；按日期新到旧，同日按写入时间再按 id；结论与关键字筛选；合计不受筛选影响）以及 D8 的全部文字（verify：`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts` 新用例——坏行与对不上的行被跳过、120 对分三页不重不漏、筛选总数、合计、文字逐字）

## 2. 服务与接口

- [x] 2.1 `service.ts`：
  - 抽出私有 `writeAliasRevoke(tx, …)`（拿锁、锁内重读、比对标识、写撤回审计），`revokeImportLeadAlias` 改为调用它，行为不变；
  - 新增 `listOrgImportLeadAliases({ orgId, decision, keyword, page })`：读本组织两种 action 的全部行，经 `aliasTargetsFromRows` 与 `effectiveDecisions` 算出有效裁决，取裁决人（`loadDeciderNames`）与本组织现有项目名称，再交给 `pageOrgDecisions`；
  - 新增 `revokeOrgImportLeadAlias({ orgId, userId, pairKey, decisionId, reason })`：原因 400 → 锁外 409 → 锁内 409，审计不填项目。
  
  （verify：`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts` 的「不依赖项目记录」「组织页撤回后项目随之改变」「组织页撤回的冲突与并发」；`import-leads-db.isolated.test.ts` 与 `alias-decisions-db.isolated.test.ts` 里项目面板撤回的既有用例原样通过）
- [x] 2.2 `api-access.ts` 新增 `requireImportLeadsOrgAdmin(request, orgId)`（401 → 非成员 404 → 开关关 404 → 非组织管理员 403），再新增 `src/app/api/organizations/[orgId]/import-lead-aliases/route.ts`（GET）与 `…/revoke/route.ts`（POST：先「请求不完整」、再原因），都带 `private, no-store`（verify：隔离库「权限矩阵」与「响应里没有邮箱、用户标识与记录内容」；`import-leads.test.ts` 源码断言新路由走这个判定、没有 `fetch(` 与模型调用）

## 3. 界面

- [x] 3.1 新增页面 `src/app/(main)/projects/intelligence/import-lead-aliases/page.tsx`（`IntelHubShell`，取 `useCurrentOrgId`，没选组织时沿用「历史中标」页的提示）与组件 `src/components/tender-intel/org-import-lead-aliases.tsx`：
  - 列表、合计、筛选、翻页、撤回（先后果再原因、按裁决标识开、红色确认、`n/200`、409 后重新读）；
  - `import-leads-panel.tsx` 的标题行只对 `canDecideAliases` 显示链接「本组织全部裁决」；`IntelHubShell` 不改；
  - 新页登记进 `registry.ts` 的 `nav-project-intel.matchPaths` 与 `route-gate.test.ts` 的页面快照（167 → 168）。
  
  （verify：`import-leads.test.ts` 源码断言——文字逐字、撤回用项目面板同一组文字、链接包在 `canDecideAliases` 判断里、`intel-hub-shell.tsx` 不含新路径；`route-gate.test.ts`、`entry-visibility.test.ts`、`entry-naming.test.ts`、`nav-active-matcher.test.ts` 通过）

## 4. 测试与门禁

- [x] 4.1 `alias-decisions-db.isolated.test.ts` 补齐规格里的隔离库用例：
  - 六个身份的权限矩阵与开关关；
  - 只在别的项目有记录、否决后没有记录、已删除项目；
  - 组织页撤回后项目乙回到待确认，审计形状与项目撤回相同；
  - 400、409、旧标识 409；
  - 6 + 1 并发；
  - 遍历响应字段。
  
  `import-leads.test.ts` 补纯函数与源码断言。两份都是已注册的文件，测试注册脚本不改（verify：两份单跑通过；`bash scripts/check-test-registry.sh` 通过）
- [ ] 4.2 全量门禁（verify：`npm test` 只有 main 上同样的既有失败；`env -u DATABASE_URL -u DIRECT_URL npm run test:ci` PASS；`npm run typecheck`；`npm run lint:baseline` PASS；`openspec validate import-leads-alias-org-admin --strict`；`git diff origin/main -- prisma/ vercel.json` 为空）
- [ ] 4.3 写 `docs/QINGYAN_CHAIN-3e_REPORT.md` 并在 TASKFLOW 情报串联表 CHAIN-3c 一行之后加 CHAIN-3e 一行，状态 `[~]`（verify：报告含多维审查（至少四个维度，每个子 agent 一个维度）与门禁结果、留给 GATE 的问题；TASKFLOW 新行存在）
