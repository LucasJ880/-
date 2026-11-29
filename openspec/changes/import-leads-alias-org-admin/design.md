# Design：组织级的「是不是同一家」全部裁决页（CHAIN-3e）

## Context

- **裁决与撤回存在 `AuditLog`**（CHAIN-3 / 3c）：
  - 裁决行：`action = tender.import_lead_alias_decided`、`targetType = import_lead_alias`、`targetId = "alias:" + sha256(pairKey)[0:32]`（`service.ts` `aliasTargetId`）。`afterData` 是 `AliasDecision`：`{ pairKey, nameA, nameB, decision, decidedBy, decidedAt }`。其中 `nameA` 是进口商、`nameB` 是中标者，都是裁决那个项目里的写法（`decideImportLeadAlias` 写的是 `pending.importerName` / `pending.winnerName`，CHAIN-3 起就是这样）。`projectId` 是裁决时所在的项目。
  - 撤回行：`action = tender.import_lead_alias_revoked`。`beforeData` 是原裁决；`afterData = { pairKey, revokedAuditId, revokedBy, revokedAt, reason }`；`projectId` 是撤回时所在的项目。
  - 有效裁决由 `alias-decisions.ts` 的 `effectiveDecisions(rows, pairKeyOfTarget)` 从这些行算出：排除被撤回指向的，每对取最新。
- **读裁决的现有路径都是按对查**：`loadDecisions(client, orgId, pairKeys)` 先由本项目的记录与中标者算出候选对，再按 `targetId in (...)` 查。所以项目面板只看得到「本项目现有记录涉及的对」，这正是 CHAIN-3c 报告 §7 第 1 条说的限制。也正因为按对查，项目面板只读得到同一对的撤回行。
- **锁**：裁决与撤回都在 `pg_advisory_xact_lock(hashtext('import-lead-alias:' || orgId || ':' || targetId))` 下锁内重读再写。锁键用的是这一对的 `targetId`，不是中标者名称。
- **项目可见性**：`src/lib/projects/visibility.ts` 规定所有项目查询都要经过它的函数之一；待分派（`intakeStatus = "pending_dispatch"`）的项目只有平台超级管理员看得到。
- **组织级页面的现有做法**：
  - 情报中心各页（`src/app/(main)/projects/intelligence/*`）用 `IntelHubShell` 与 `useCurrentOrgId()` 取当前组织。
  - 组织级写接口在 `src/app/api/organizations/[orgId]/…`，例如授标复核 `tender-awards/[awardId]/review` 用 `requireOrgRole(request, orgId, "org_admin")`。
  - 侧栏高亮按地址前缀：`nav-project-intel` 的 `href` 是 `/projects/intelligence`，它下面的新页面不用登记就会高亮（`src/lib/navigation/active.ts` 的 `pathPrefixMatch`）。路由门表里 `/projects/intelligence` 那一条也覆盖新页面（与「周期采购」页同一做法）。
- **`AuditLog` 的索引**有 `[orgId]`、`[action]`、`[targetType, targetId]`。本组织的裁决与撤回行是人一条条点出来的，数量有限。

## Goals / Non-Goals

**Goals**：
- 组织管理员能在一个地方看到本组织现在有效的全部裁决，并撤回任何一条。
- 撤回与项目面板写同样的审计、用同一把锁。
- 页面不依赖任何项目的进口记录。

**Non-Goals**（这些文件不改）：
- `src/lib/tender-import-leads/match-pure.ts`、`parse.ts`、`provider.ts`、`flags.ts`、`readiness-count.ts`：比对、解析、来源、开关、准备度计数不变。
- `src/lib/tender-competition/company-identity.ts`：TI-3a 契约不变（只在测试里用 `aliasPairKey` 造数据）。
- `src/app/api/projects/[id]/tender-intel/import-leads/**` 四个项目接口：判定顺序、请求与响应不变。
- `src/components/bid-workflow/intel-hub-shell.tsx`（不加导航标签）、`src/lib/navigation/registry.ts`、`src/lib/navigation/route-gate-core.ts`（不加条目）。
- `prisma/`、`scripts/test-all.sh`、`scripts/test-ci-unit.sh`。
- 行为上不做：在组织页上新裁决；算「涉及几条记录」或列出撤回会影响哪些项目；列已撤回的历史；改项目面板的裁决、撤回与计数（只加链接）。

## Decisions

### D1：页面放在情报中心的新页，入口在项目面板里给组织管理员，链接带上组织

做法：
- 新页 `/projects/intelligence/import-lead-aliases`，外框用 `IntelHubShell`，标题 `进口线索：是不是同一家（组织全部裁决）`；页面第一行写带组织名的 `{组织名}：进口线索的「是不是同一家」裁决`。组织名由读接口的 `orgName` 给（平台超级管理员不一定是成员，客户端的组织列表里不一定有名字）。
- 组织先认地址里的 `?orgId=`，没有才用 `useCurrentOrgId()`。接口仍按地址里的组织核对成员身份。这样一人管理两个组织时，从 B 组织的项目点进来不会看成、撤成 A 组织的裁决。
- 项目进口线索面板对组织管理员（`canDecideAliases`）在标题行显示链接 `本组织全部「是不是同一家」裁决 →`，地址带上项目所属组织；「已裁决的」一节有对时，它的标题行也放同一个链接。只放在「已裁决的」一节不够：本项目可能一对裁决都没有，限制正发生在这时。项目所属组织由 `org-award-intel-slots.tsx` 传给面板（它本来就拿着 `project.orgId`）。
- 情报中心导航不加标签；路由门表、侧栏登记都不改：`/projects/intelligence` 那一条和 `href` 前缀已经覆盖新页面。只在 `route-gate.test.ts` 的页面快照里加一行（167 → 168），那是测试本身的登记要求。
- GATE（按推荐定，待 Lucas 确认）：情报中心导航不加标签。

被否决的备选：
- 备选 A：放进「历史中标」页的一节。否决：那一页讲的是授标记录，已经很长；它的复核权限 `canReview` 是授标的口径。把进口线索的裁决放进去，会把两套东西混在一起。
- 备选 B：在 `IntelHubShell` 加一个导航标签。否决：标签对所有人都显示，非管理员点进去只看到 403 那句。另外多数组织没开进口线索，标签在这些组织里也是死路。
- 备选 C：放在「设置」下。否决：「设置」是个人与账户设置，没有招投标相关的组织管理页。
- 备选 D：链接不带组织，页面只认当前组织。否决：管理两个组织的人会看错组织（审查发现）。

### D2：名称与这一对的键只从审计行本身取

做法：
- 读本组织 `targetType = import_lead_alias`、两种 action 的全部行（`id, action, targetId, afterData, projectId, createdAt`）。
- 由裁决行的 `afterData.pairKey` 建 `targetId → pairKey` 的对照，但只认 `aliasTargetId(pairKey) === targetId` 的行。对不上（被改过、坏行）的跳过。
- 再调用 `effectiveDecisions`（见 D9）。
- 名称用 `nameA` / `nameB`，也就是裁决时那个项目里的写法。为空时，接口里 `importerName` 写这一对的键、`winnerName` 留空；页面把键拆成规整后的两个名称，写 `「{甲}」和「{乙}」（规整后的名称）`，不显示「⇄」，也不说谁是进口商（键里两个名称排过序，看不出来）。
- 对照的构建写成 `alias-decisions.ts` 里的纯函数 `aliasTargetsFromRows(rows, targetIdOf)`；`targetIdOf` 由服务传入 `aliasTargetId`，这样纯函数不依赖 `node:crypto`。

被否决的备选：
- 备选 A：名称从项目记录现取。否决：要解决的正是「记录已经不在」的情形。
- 备选 B：只显示规整后的键（`a ⇄ b`）。否决：读起来费劲，「⇄」也不是给人看的写法（文案审查）。

### D3：全部读出、在内存里算有效裁决，再筛选、排序、分页

做法：
- 不做 SQL 分页，不 `take` 前 N 条（交接文档的教训：判重 / 查找别靠「读最早 N 条」）。
- 筛选与分页是纯函数 `pageOrgDecisions(items, { decision, keyword, page })`：
  - 每页 50；
  - 按日期从新到旧，同日按写入时间从新到旧，再按审计行 id 排；
  - 关键字先截到 100 字，再与两个名称都按 `normalizeCompanyName` 规整后比「包含」；规整后为空（只有空白或标点）就不筛（`orgAliasKeywordOf`）；
  - 返回这一页、筛选后的总数、确认与否决各几对（不受筛选影响）、页码、每页条数、是否还有下一页。
- 接口参数：`page`（`orgAliasPageOf`：读不出或小于 1 按第 1 页）、`decision`（`CONFIRMED` / `REJECTED`，其余按全部）、`q`（截到 100 字）。响应另带 `orgName`。

被否决的备选：
- 备选 A：SQL 分页。否决：一页里要排除被撤回的裁决，撤回行与裁决行又分开存，分页会错页。
- 备选 B：只读最近 N 行并提示「太多」。否决：可能悄悄漏掉要撤回的那一对。

### D4：只有组织管理员能看能撤回；判定顺序与项目接口一致

判定顺序：
1. 未登录 401；
2. 不是本组织有效成员 404 `没有找到这个组织，或你不是它的成员。`，平台超级管理员例外；已停用的成员也算不是（不暴露组织存在）；
   平台超级管理员不看成员身份，但组织不存在时同样 404（先查组织在不在，不回空列表）；
3. 开关（`isImportLeadsEnabledForOrg`）关闭 404 `本组织没有开启进口线索。`，带 `code: NOT_ENABLED`（只有成员走得到这一步，页面据此写那一句；成员身份先于开关判，非成员在开关关时也只看到上一句）；
4. 不是组织管理员 403 `只有组织管理员能查看和撤回本组织的全部「是不是同一家」裁决。`，带 `code: NOT_ORG_ADMIN`。

「组织管理员」的口径同 CHAIN-3c 的 `isOrgAdminFor`（主规格「疑似同一家由人裁决」）：平台超级管理员；或本组织有效成员且组织角色 ≥ `org_admin`。实现为 `api-access.ts` 里的 `requireImportLeadsOrgAdmin(request, orgId)`，返回 `{ user, userId, orgId, isSuperAdmin }`（`user` 给读接口做项目可见性）。两个接口的每个响应都带 `Cache-Control: private, no-store`。两个处理函数整个包在 try/catch 里（含权限判定）：读接口出错 500 `裁决暂时读不出来，请稍后刷新。`，撤回接口出错 500 `撤回没有成功，请稍后再试。`（撤回在一个事务里，出错不会写一半）。没登录的 401 由全站的 `requireAuth` 给，这两个接口在返回前给它补上 `no-store`（不改 `requireAuth` 本身）。

被否决的备选：
- 备选 A：本组织全体成员只读。否决：这一页的用途是纠正。成员在项目面板里已经看得到本项目涉及的裁决，组织页多带出的只是别的项目的名称与裁决人。（GATE：按推荐定为只给组织管理员，待 Lucas 确认。）
- 备选 B：直接用 `requireOrgRole(…, "org_admin")`。否决：它对非成员与非管理员都回 403，文字里还有英文角色名；与项目接口「非成员 404」的口径不一致。

### D5：组织页撤回与项目面板撤回共用一段写入；没有项目上下文，所以只有 400 与 409

做法：
- 把 `revokeImportLeadAlias` 里「拿锁 → 锁内重读 → 比对标识 → 写撤回审计」这一段提成 `service.ts` 里的私有函数 `writeAliasRevoke({ orgId, projectId, userId, pairKey, decisionId, reason, now })`。它自己开事务（不接 `tx`），返回被撤回的原裁决或 `null`。两条路径都调用它；项目面板只传本项目的 `projectId`，行为不变。
- 组织页撤回 `revokeOrgImportLeadAlias({ orgId, userId, pairKey, decisionId, reason })` 的步骤：
  1. 规整原因（同 `normalizeRevokeReason`），没填或太长 400；
  2. 锁外 `loadDecisions(db, orgId, [pairKey])` 查这一对的有效裁决，没有或标识不同 409（同 `revokeConflict` 那句，`code: NOTHING_TO_REVOKE`）；
  3. `writeAliasRevoke` 锁内再查一次，仍不同 409；
  4. 写撤回审计，`projectId` 不填。
- 没有 422 与 404，因为组织页不需要中标者，也不看哪个项目有记录。
- 成功返回 `{ revokedDecision, importerName, winnerName }`（名称规则同 D2），页面据此写结果并重新读当前页。

被否决的备选：
- 备选 A：撤回审计填原裁决的 `projectId`。否决：会把撤回记成发生在那个项目里。
- 备选 B：在撤回审计的 `afterData` 里加一个来源字段。否决：要改「审计」要求里的形状，还会让两条路径写的行不同。代价见 Risks：靠 `projectId` 为空分不清「在组织页撤回」与「项目已删除」。
- 备选 C：组织页另写一套撤回。否决：两套锁内逻辑容易走偏，CHAIN-3c 的对抗用例只盯着一套。

### D6：撤回后不列出受影响的项目

做法：
- 撤回的后果与结果写明「这一对从本页移除、回到待确认」，并告诉人去哪里重新判断：到相关项目的「情报」页，点「导入 / 查看进口线索」（逐字见 D8）。
- 页面开头那句写明「各项目里有这两个名称的记录时会重新提示组织管理员确认」。

被否决的备选：扫描本组织全部项目，找出有这两个名称记录的项目。否决：要读全组织的进口记录、再给每个采购方取历史中标者，量大；而且算出来的结果与各项目读时的判定不是同一个口径，容易说错。

### D7：裁决人与「在哪个项目里裁决」

做法：
- 裁决人用 `loadDeciderNames`（本组织现有成员的名字；没填写 `本组织成员（未填姓名）`；否则 `本组织以外的人`）。
- 项目：取裁决行的 `projectId`，用 `buildProjectVisibilityWhere(查看人)` 与 `{ orgId, id: { in } }` 一起查回项目名称。待分派的项目只有平台超级管理员看得到，别的组织的项目谁都看不到。看得到就写 `在项目「{名称}」里裁决（去「情报」页看进口线索）`，链接到 `/projects/{id}?tab=intel`；看不到（含已删除）就不写。

被否决的备选：
- 备选 A：不显示项目。否决：组织管理员判断要不要撤回时，需要知道这一对是在哪里定的，好去那个项目看记录。（GATE：按推荐定为显示，待 Lucas 确认。）
- 备选 B：直接 `db.project.findMany({ orgId, id })`。否决：绕过 `visibility.ts`，平台超级管理员在待分派项目里做的裁决会把项目名称与 id 带给组织管理员（安全审查发现）。

### D8：文字

全部写在 `aggregate-pure.ts` 的 `ORG_ALIAS_TEXT`，组件只引用常量（规格逐字要求的那几句与这里同步）：
- 外框标题：`进口线索：是不是同一家（组织全部裁决）`；第一行：`{组织名}：进口线索的「是不是同一家」裁决`（读接口没给名称时写「本组织」）。
- 页面开头：`这里列出本组织现在有效的全部「是不是同一家」裁决（确认和否决都在内，对本组织所有项目生效）。撤回后，各项目里有这两个名称的记录时会重新提示组织管理员确认。`
- 合计：`本组织：已确认是同一家 a 对，已标为不是同一家 b 对`（为 0 的不写）。筛选时：`筛选出 N 对`。
- 每一对：`进口商「{进口商}」和中标者「{中标者}」：{已确认是同一家 / 已标为不是同一家}（裁决人：{名字}，{日期}）`；下面跟 `在项目「{名称}」里裁决（去「情报」页看进口线索）`（有时）。
- 空：`本组织还没有「是不是同一家」的裁决。组织管理员在项目「情报」页的进口线索里确认或否决一对后，会出现在这里。`；筛选后为空：`没有符合筛选条件的裁决。可以换个名称，或点「清除筛选」看全部。`
- 开关关闭：`本组织没有开启进口线索。` + `如需使用，请联系平台管理员开启。`；不是组织管理员：接口 403 那句 + `要撤回某一对，请联系组织管理员。`；不是成员：接口 404 那句；读不出：`裁决暂时读不出来，请稍后刷新。` + 「重试」；读取中：`正在读取…`；多个组织没选：`你属于多个组织，请先在组织切换器中选择当前组织。`；一个组织都没有：`没有找到你所在的组织。`。全页用「你」。
- 撤回：
  - 后果（确认）：`撤回{一对}是同一家的确认？撤回后这一对从本页移除，回到待确认，靠它对上的进口记录会移出出口商汇总（已加入供应商库的供应商和关联不变）：请到相关项目的「情报」页，点「导入 / 查看进口线索」，在「要确认是不是同一家」里重新判断（这家进口商在那个项目里已和别的中标者对上的，不会再提示）。`
  - 后果（否决）：`撤回{一对}不是同一家的否决？撤回后这一对从本页移除，回到待确认：请到相关项目的「情报」页，点「导入 / 查看进口线索」，在「要确认是不是同一家」里重新判断（这家进口商在那个项目里已和别的中标者对上的，不会再提示）。撤回否决时，否决期间被跳过的记录要在原项目里重新导入原表。`
  - 结果（确认）：`已撤回{一对}的确认，这一对已从本页移除、回到待确认；靠它对上的记录已移出出口商汇总（已加入供应商库的不受影响）。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」。`
  - 结果（否决）：`已撤回{一对}的否决，这一对已从本页移除、回到待确认。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」；否决期间被跳过的记录要在原项目里重新导入原表（已导入的不会重复）。`
  - `{一对}` 是 `进口商「X」和中标者「Y」`（没有名称时见 D2）。原因标签、`n/200`、红色「确认撤回」与「取消」沿用项目面板的 `IMPORT_LEADS_UI`；撤回确认的占位提示沿用项目面板，撤回否决的占位提示写 `如：核对后发现其实是同一家（英文名写法不同）`。
- 项目面板的链接：`本组织全部「是不是同一家」裁决 →`。

被否决的备选：撤回的后果与结果直接沿用项目面板的两组句子（`confirmRevokeConfirmed` / `revokedConfirmed` 等）。否决：那几句写的是「本项目里……」「这一对回到待确认」，在组织页上不说这一对会从本页消失、也不说该去哪个项目重新判断，人撤回后找不到下一步（文案审查）。

### D9：撤回行只认与裁决同一审计目标的（审查补）

`effectiveDecisions` 收集撤回行时以 `(targetId, revokedAuditId)` 为键，判断裁决行是否被撤回时也按 `(裁决行的 targetId, 裁决行 id)` 查；没有 `targetId` 的撤回行不算。

原因：组织页一次读全组织，若不加这条，一条审计目标是别的对、却指向这条裁决的坏撤回行会在组织页上把它藏掉。

对 CHAIN-3c 的影响（照实说）：项目面板也不是只读一对——`loadProjectState` 调 `loadDecisions` 时一次读本项目全部候选对。所以以前一条审计目标是 D 对、却指向 E 对裁决的坏撤回行（D、E 都是本项目的候选对），会让 E 在项目面板上回到待确认；加了这条以后不会。代码写的撤回行一定与被撤回的裁决同一审计目标（`writeAliasRevoke`），这种行只可能来自人工改库或数据损坏，所以 CHAIN-3c 的行为只在这种代码写不出来的坏数据上改变；改变后项目面板与组织页对同一份数据的说法一致。导入那条路径（导入时比对已有裁决，同样经 `loadDecisions` 一次读本项目全部候选对）受同一规则影响，结果同上。

被否决的备选：组织页读出后先按 `targetId` 分组、每组各调一次 `effectiveDecisions`。否决：效果一样，但规则散在调用方，项目面板将来一次读多对时又会踩同一个坑；放进 `effectiveDecisions` 本身，两边同一条规则。

### D10：页面的读取与交互（审查补）

- 读取经 `aggregate-pure.ts` 的 `createLatestOnly()`：每次读取取一个新号，结果回来时号不是最新的就丢掉、不更新页面（后发先到不会把旧结果盖上来）。这段逻辑写成纯函数，便于单测。
- 页面把地址里的 `orgId` 传给组件：重复写（`?orgId=a&orgId=b`）时取第一个，没有或只有空白时为空（组件再用当前组织）。
- 读取中写 `正在读取…`，「筛选」「清除筛选」「撤回」「上一页 / 下一页」不可点；撤回中「筛选」也不可点。
- 换页、换筛选：清掉提示与错误、收起撤回表单；换页后滚回页顶。
- 撤回了一页的最后一对：等这一页（同一页码、同一筛选）的结果真的回来、确认为空后，才退回上一页，只退一页。
- 换结论时同时用上输入框里的关键字；「清除筛选」把结论与关键字都清掉；只有空白或标点的关键字不算筛选，页面也不写「筛选出」。
- 结果提示 `tabIndex=-1`，出现时滚到看得见的地方并取得焦点；撤回表单里 Esc 取消，计数用 `aria-describedby` 与输入框关联；每一行文字单独一块，按钮放在 `ml-auto flex shrink-0 gap-2`。
- 颜色对比度沿用 CHAIN-3c 的共用调色（不在本 change 改）。

## 与八条硬纪律的关系

1. 零 schema：只读写既有 `AuditLog` 行，不加表、不加字段、不写 migration。
2. 出站先审批：没有任何对外发送。
3. 第三套队列：没有新队列、调度或 worker。
4. 脱敏：不涉及金额、毛利、估值与报价。
5. 不爬登录页：不访问任何外部网站。
6. 邮箱分离：不涉及邮箱设置；响应里不带邮箱。
7. 确定性优先：没有模型调用。读取、筛选、排序、分页都是查表与纯函数。
8. 测试注册：只扩充已注册的 `import-leads.test.ts` 与 `alias-decisions-db.isolated.test.ts`，不新增测试文件；`route-gate.test.ts` 只改页面快照。

## 验证方式

- 纯函数与源码断言：`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`。覆盖：
  - `aliasTargetsFromRows` 跳过对不上的行；`effectiveDecisions` 不认别的对的坏撤回行；
  - `pageOrgDecisions` 的排序、分页（含恰好 100 / 101 对）、筛选、关键字截断与只有标点、合计；
  - 文字逐字（含撤回的后果与结果）；组织页组件的交互写法（`createLatestOnly`、只退一页、Esc、计数关联、提示聚焦、不用「您」）；面板两处链接与组织参数；
  - 两个新路由：每个 `NextResponse.json` 都带 `NO_STORE`、先走组织管理员判定、不出站、不调模型。
- 隔离库：`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`（第 15 节单独包一层，前面出错也照跑）。覆盖：
  - 权限矩阵（未登录、别的组织成员、已停用的 org_admin、项目编辑者、组织管理员、所有者、平台超级管理员）、开关关与白名单（含项目编辑者读）、带 `code`；
  - 列表：不依赖项目记录、项目名称、待分派项目与别的组织的项目不写、没有名称写键、坏撤回行不算、参数（结论 / 关键字 / 坏页码 / 超长关键字）、读不出 500；
  - 撤回：原因 400、别的组织标识 409、请求不完整 400、旧标识 409、都不缓存；直接调服务的原因规整；锁内重读（测试先拿住锁、同事撤回又重新裁决）；组织页 6 + 项目面板 1 并发；审计形状同项目撤回、项目为空；供应商关联不变；
  - 响应里没有邮箱、用户标识、别的组织与记录内容。
- 项目面板撤回的既有用例原样通过，证明 D5 抽出共用写入后行为不变。
- 导航：`route-gate.test.ts`（快照 168）、`entry-visibility.test.ts`、`entry-naming.test.ts`、`nav-active-matcher.test.ts` 通过。
- 门禁：`npm run typecheck`、`npm run lint:baseline`、`env -u DATABASE_URL -u DIRECT_URL -u DATABASE_ENVIRONMENT npm run test:ci` 通过；`openspec validate import-leads-alias-org-admin --strict` 通过；全量 `npm test` 由协调会话跑。

## Risks / Trade-offs

- **一页要读全部裁决行**：一个组织若有上万条裁决与撤回，每次读组织页都要读全部。按人工裁决的速度这很远。真到那时再改成按 `createdAt` 分段读，不改接口。
- **名称是裁决时的写法**：同一对在不同项目里写法可能不同，组织页只显示裁决那次的写法。
- **撤回后哪些项目会重新出现待确认，页面不列出**（D6）：管理员要去各项目看。
- **组织页撤回在项目动态里看不到**：项目动态（`src/lib/activity/query.ts` 的 `listProjectActivity`）按 `projectId` 查审计，项目面板的撤回会出现在那个项目的动态里，组织页的撤回不会。
- **「项目为空」分不清两种来历**：删除项目时会把它的审计行 `projectId` 清空（`src/app/api/projects/[id]/route.ts` 删除前的 `auditLog.updateMany`），所以撤回行 `projectId` 为空可能是在组织页撤回，也可能是在项目面板撤回后那个项目被删了。要分清只能看撤回人与时间。
- **跨站请求**沿用仓库现有做法（会话 cookie `SameSite=Lax`），本 change 不另加防护。
