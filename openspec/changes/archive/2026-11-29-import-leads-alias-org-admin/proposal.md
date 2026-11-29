# Proposal：组织级的「是不是同一家」全部裁决页（CHAIN-3e）

TASKFLOW：CHAIN-3e（新增一行，排在情报串联表 CHAIN-3c 之后）。来源：CHAIN-3c（#534）的已知限制（`docs/QINGYAN_CHAIN-3c_REPORT.md` §7 第 1 条，交接文档 §0.5h 第四十五次「之后还有什么」第 2 条）。Lucas 2026-11-29 让会话「11-19 tender更新」做没人认领的这一项。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

CHAIN-3c 的裁决对本组织所有项目生效，但只能在「本项目现有记录涉及这一对」的项目面板里看到和撤回。只在别的项目里有记录的、被否决期间记录都没保存下来的、或者采购方的中标者名单已经变了的，组织管理员就找不到这一对，也撤回不了。

## What Changes

- 新增组织级页面 `/projects/intelligence/import-lead-aliases`（情报中心里，外框标题「进口线索：是不是同一家（组织全部裁决）」，第一行带组织名），只有组织管理员能看。组织先认地址里的 `?orgId=`，没有才用当前组织。它列出本组织**现在有效**的全部裁决（确认、否决都列），每一对写：
  - `进口商「X」和中标者「Y」`（按裁决时的写法；没有名称时写规整后的两个名称）；
  - 结论；
  - 裁决人（同 CHAIN-3c 的规则）；
  - 日期；
  - 在哪个项目里裁决的（只给查看人按项目可见性看得到的本组织项目，链接到它的「情报」页）。
  - 列表按日期从新到旧，每页 50 对；可以按结论筛选，也可以按名称关键字搜索（只有标点不算筛选），有「清除筛选」；写本组织确认 / 否决各几对。
- 新增组织级撤回：在这个页面上点「撤回」，先写后果（这一对会从本页移除、回到待确认、去哪个页面重新判断），再填原因（与项目面板同一规则，必填、最多 200 字）。撤回写同一种审计 `tender.import_lead_alias_revoked`，用同一把锁，所以和项目面板里的裁决、撤回是串行的。撤回后这一对对本组织所有项目都不再有裁决；供应商关联不变。
- 新增两个接口：`GET /api/organizations/{组织}/import-lead-aliases`（参数 `page` / `decision` / `q`；返回这一页、合计、分页信息与组织名称）与 `POST …/import-lead-aliases/revoke`（成功返回 `{ revokedDecision, importerName, winnerName }`）。
  - 判定顺序：未登录 401 → 不是本组织有效成员（平台超级管理员除外；组织不存在时超级管理员也 404）404 → 开关关 404（`NOT_ENABLED`）→ 不是组织管理员 403（`NOT_ORG_ADMIN`）；读不出、撤回出错 500。
  - 每个响应都不缓存。
- 新增入口：组织管理员打开项目的进口线索面板时，在标题行看到「本组织全部「是不是同一家」裁决 →」，「已裁决的」一节有对时标题行也有；链接带上项目所属组织。情报中心的导航不加标签。
- 读这些裁决只用审计行本身（裁决行里已经存了两个名称与这一对的键），不依赖任何项目的进口记录；撤回行只认与裁决同一审计目标的（`effectiveDecisions` 的规则同时对项目面板生效：正常写入的撤回行目标总是一致，结果不变；只有代码写不出来的坏数据——一条撤回行的目标是另一对——以前会让被它指着的裁决回到待确认，现在不会，见 design D9）。

## Out of scope

- 不在组织页上做新的裁决（裁决仍只在有待确认记录的项目面板里做）。
- 不列出撤回后哪些项目会重新出现待确认（不扫描全组织的进口记录）；也不显示「涉及几条记录」。
- 不列已经撤回的历史裁决（审计里都在，本页只列现在有效的）。
- 不改项目面板里的裁决、撤回、计数与文字（只多两处链接）；不改 CHAIN-3c 的接口。
- 不新增权限键，不改开关；不改共用调色（对比度沿用 CHAIN-3c）。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `tender/import-leads`：新增 12 条——「组织级的全部裁决」「组织级裁决页的「在哪个项目里裁决」」「组织级裁决页的筛选与合计」「组织级裁决页的接口」「组织级裁决页的权限与判定顺序」「在组织级页面撤回」「组织级撤回的审计与串行」「组织级裁决页的文字」「组织级裁决页的提示与组织」「组织级撤回的文字与交互」「组织级裁决页的入口」「组织级裁决页不带出的内容」。既有要求不改。

## Impact

- 修改：
  - `src/lib/tender-import-leads/alias-decisions.ts`：从审计行认出每一对；撤回行只认同一审计目标。纯函数。
  - `src/lib/tender-import-leads/aggregate-pure.ts`：组织页的类型、筛选、分页、地址与文字，纯函数。
  - `src/lib/tender-import-leads/service.ts`：组织级的读（项目按可见性过滤、带组织名称）与撤回。撤回的写入和项目面板共用一段代码，项目面板的行为不变。
  - `src/lib/tender-import-leads/api-access.ts`：组织级的权限判定。
  - `src/components/tender-intel/import-leads-panel.tsx`：加两处链接（接收项目所属组织）。
  - `src/components/tender-intel/org-award-intel-slots.tsx`：把项目所属组织传给面板。
  - `src/lib/navigation/__tests__/route-gate.test.ts`：页面快照加一行，167 → 168。
- 新增：
  - `src/app/api/organizations/[orgId]/import-lead-aliases/route.ts`；
  - `src/app/api/organizations/[orgId]/import-lead-aliases/revoke/route.ts`；
  - `src/app/(main)/projects/intelligence/import-lead-aliases/page.tsx`；
  - `src/components/tender-intel/org-import-lead-aliases.tsx`。
- 测试：扩充已注册的 `import-leads.test.ts` 与 `alias-decisions-db.isolated.test.ts`，不新增测试文件，不改测试注册脚本。
- 不改 `prisma/`，不新增模型调用，不发任何网络请求。开关沿用 `TENDER_IMPORT_LEADS_ENABLED` 与它的组织白名单（默认关）。
