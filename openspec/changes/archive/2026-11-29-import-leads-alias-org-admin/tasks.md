# Tasks：组织级的「是不是同一家」全部裁决页（CHAIN-3e）

## 1. 纯函数

- [x] 1.1 `alias-decisions.ts`：
  - 新增 `aliasTargetsFromRows(rows, targetIdOf)`：从裁决行的 `afterData.pairKey` 建对照，只认 `targetIdOf(pairKey) === targetId` 的行；
  - `effectiveDecisions` 的撤回行只认与裁决同一审计目标的（design D9）。
  
  `aggregate-pure.ts`：
  - 新增类型 `OrgDecidedPairView` / `OrgDecisionsResponse`；
  - 新增函数 `pageOrgDecisions`（每页 50；按日期新到旧，同日按写入时间再按 id；结论与关键字筛选；合计不受筛选影响）、`orgAliasKeywordOf`（截 100 字、只有标点为空）、`orgAliasPageOf`、`orgAliasPageHref`、`orgPairPhraseZh`、`orgDecisionLineZh`、`orgDecisionTotalsZh`、`createLatestOnly`（只认最后一次请求的结果）；
  - 新增 design D8 的全部文字 `ORG_ALIAS_TEXT`。
  
  （verify：`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts` 新用例——坏行与对不上的行被跳过、别的对的坏撤回行不撤、120 对分三页不重不漏、恰好 100 / 101 对的下一页、筛选与关键字截断、只有标点不筛、合计、文字逐字）

## 2. 服务与接口

- [x] 2.1 `service.ts`：
  - 抽出私有 `writeAliasRevoke({ orgId, projectId, userId, pairKey, decisionId, reason, now })`（自己开事务：拿锁、锁内重读、比对标识、写撤回审计），`revokeImportLeadAlias` 改为调用它，行为不变；
  - 新增 `listOrgImportLeadAliases({ orgId, viewer, decision, keyword, page })`：
    - 读本组织两种 action 的全部行，经 `aliasTargetsFromRows` 与 `effectiveDecisions` 算出有效裁决；
    - 取裁决人（`loadDeciderNames`），项目名称按 `buildProjectVisibilityWhere(viewer)` 过滤，带上组织名称；
    - 再交给 `pageOrgDecisions`；
  - 新增 `revokeOrgImportLeadAlias({ orgId, userId, pairKey, decisionId, reason })`：原因 400 → 锁外 409 → 锁内 409，审计不填项目。
  
  （verify：`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts` 的「不依赖项目记录」「项目可见性」「组织页撤回后项目随之改变」「组织页撤回的请求与冲突」「锁内重读与并发」；`import-leads-db.isolated.test.ts` 与 `alias-decisions-db.isolated.test.ts` 里项目面板撤回的既有用例原样通过）
- [x] 2.2 `api-access.ts` 新增 `requireImportLeadsOrgAdmin(request, orgId)`：
  - 判定顺序：401 → 非成员 404（平台超级管理员读不存在的组织也 404）→ 开关关 404（`NOT_ENABLED`）→ 非组织管理员 403（`NOT_ORG_ADMIN`）；
  - 返回 `{ user, userId, orgId, isSuperAdmin }`。
  
  新增两个路由，处理函数整个包在 try/catch 里，每个响应（含 500）都带 `private, no-store`：
  - `src/app/api/organizations/[orgId]/import-lead-aliases/route.ts`（GET：参数 `page` / `decision` / `q`，读不出 500）；
  - `…/revoke/route.ts`（POST：先「请求不完整」、再原因）。
  
  （verify：隔离库「权限矩阵」「参数与读不出」「响应里没有邮箱、用户标识与记录内容」；`import-leads.test.ts` 源码断言新路由走这个判定、每个响应都带 `NO_STORE`、没有 `fetch(` 与模型调用）

## 3. 界面

- [x] 3.1 新增页面 `src/app/(main)/projects/intelligence/import-lead-aliases/page.tsx`（`IntelHubShell`，把地址里的 `orgId` 传给组件）与组件 `src/components/tender-intel/org-import-lead-aliases.tsx`。组件要做：
  - 组织：先取地址里的 `orgId`，再用 `useCurrentOrgId`；
  - 列表、合计、筛选与「清除筛选」、「筛选出 N 对」、翻页；
  - 撤回：先后果再原因、按裁决标识开、红色确认、`n/200`、Esc 取消、409 后重新读；
  - 读取经 `createLatestOnly`（后发先到的丢掉）、只退一页、提示聚焦；页面把地址里的 `orgId` 传下去，重复时取第一个（design D10）；
  - 项目面板：`import-leads-panel.tsx` 接收 `orgId`，标题行与「已裁决的」标题行只对 `canDecideAliases` 显示链接 `本组织全部「是不是同一家」裁决 →`（带 `?orgId=`）；`org-award-intel-slots.tsx` 把项目所属组织传给面板；
  - 不改：`IntelHubShell`、导航登记；`route-gate.test.ts` 的页面快照加一行（167 → 168）。
  
  （verify：`import-leads.test.ts` 源码断言——文字逐字、交互写法、链接包在 `canDecideAliases` 判断里并带组织、`intel-hub-shell.tsx` 不含新路径；`route-gate.test.ts`、`entry-visibility.test.ts`、`entry-naming.test.ts`、`nav-active-matcher.test.ts` 通过）

## 4. 测试与门禁

- [x] 4.1 `alias-decisions-db.isolated.test.ts` 第 15 节（单独包一层，前面出错也照跑）补齐规格里的隔离库用例：
  - 权限：七个身份的矩阵（含已停用的 org_admin）、开关关与白名单（含项目编辑者读）；
  - 列表：不依赖项目记录、项目名称、待分派项目与别的组织的项目、没有名称、坏撤回行、参数、读不出 500；
  - 撤回：原因 / 冲突 / 请求不完整都带 `code`、都不缓存；直接调服务的原因规整；锁内重读；6 + 1 并发；审计形状；供应商关联不变；
  - 遍历响应字段。
  
  `import-leads.test.ts` 补纯函数与源码断言。两份都是已注册的文件，测试注册脚本不改（verify：两份单跑通过；`bash scripts/check-test-registry.sh` 通过）
- [x] 4.2 全量门禁（verify：`npm test` 只有 main 上同样的既有失败；`env -u DATABASE_URL -u DIRECT_URL -u DATABASE_ENVIRONMENT npm run test:ci` PASS；`npm run typecheck`；`npm run lint:baseline` PASS；`openspec validate import-leads-alias-org-admin --strict`；`git diff origin/main -- prisma/ vercel.json` 为空）
- [x] 4.3 写 `docs/QINGYAN_CHAIN-3e_REPORT.md` 并在 TASKFLOW 情报串联表 CHAIN-3c 一行之后加 CHAIN-3e 一行，状态 `[~]`（verify：报告含多维审查（至少四个维度，每个子 agent 一个维度）与门禁结果、留给 GATE 的问题；TASKFLOW 新行存在）
