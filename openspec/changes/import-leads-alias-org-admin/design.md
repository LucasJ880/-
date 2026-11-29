# Design：组织级的「是不是同一家」全部裁决页（CHAIN-3e）

## Context

- **裁决与撤回存在 `AuditLog`**（CHAIN-3 / 3c）：
  - 裁决行：`action = tender.import_lead_alias_decided`、`targetType = import_lead_alias`、`targetId = "alias:" + sha256(pairKey)[0:32]`（`service.ts` `aliasTargetId`）。`afterData` 是 `AliasDecision`：`{ pairKey, nameA, nameB, decision, decidedBy, decidedAt }`。其中 `nameA` 是进口商、`nameB` 是中标者，都是裁决那个项目里的写法（`decideImportLeadAlias` 写的是 `pending.importerName` / `pending.winnerName`，CHAIN-3 起就是这样）。`projectId` 是裁决时所在的项目。
  - 撤回行：`action = tender.import_lead_alias_revoked`。`beforeData` 是原裁决；`afterData = { pairKey, revokedAuditId, revokedBy, revokedAt, reason }`；`projectId` 是撤回时所在的项目。
  - 有效裁决由 `alias-decisions.ts` 的 `effectiveDecisions(rows, pairKeyOfTarget)` 从这些行算出：排除被撤回指向的，每对取最新。
- **读裁决的现有路径都是按对查**：`loadDecisions(client, orgId, pairKeys)` 先由本项目的记录与中标者算出候选对，再按 `targetId in (...)` 查。所以项目面板只看得到「本项目现有记录涉及的对」。这正是 CHAIN-3c 报告 §7 第 1 条说的限制。
- **锁**：裁决与撤回都在 `pg_advisory_xact_lock(hashtext('import-lead-alias:' || orgId || ':' || targetId))` 下锁内重读再写。锁键用的是这一对的 `targetId`，不是中标者名称。
- **组织级页面的现有做法**：
  - 情报中心各页（`src/app/(main)/projects/intelligence/*`）用 `IntelHubShell` 与 `useCurrentOrgId()` 取当前组织。
  - 组织级写接口在 `src/app/api/organizations/[orgId]/…`，例如授标复核 `tender-awards/[awardId]/review` 用 `requireOrgRole(request, orgId, "org_admin")`。
  - 组织管理员能读本组织所有项目（`src/lib/projects/access.ts`）。
- **`AuditLog` 的索引**有 `[orgId]`、`[action]`、`[targetType, targetId]`。本组织的裁决与撤回行是人一条条点出来的，数量有限。

## Goals / Non-Goals

**Goals**：
- 组织管理员能在一个地方看到本组织现在有效的全部裁决，并撤回任何一条。
- 撤回与项目面板写同样的审计、用同一把锁。
- 页面不依赖任何项目的进口记录。

**Non-Goals**：
- 不在组织页上新裁决。
- 不算「涉及几条记录」，也不列出撤回会影响哪些项目。
- 不列已撤回的历史。
- 不改项目面板的裁决、撤回与计数（只加链接）。
- 不改 `match-pure.ts`、`company-identity.ts`、导入与加入供应商库。

## Decisions

### D1：页面放在情报中心的新页，入口只在项目面板里给组织管理员

做法：
- 新页 `/projects/intelligence/import-lead-aliases`，用 `IntelHubShell`（标题「进口线索：是不是同一家（本组织全部裁决）」）。
- `IntelHubShell` 的导航标签不变。
- 项目进口线索面板对组织管理员（`canDecideAliases`）显示链接「本组织全部裁决」，放在面板标题行。链接不放进「已裁决的」一节里，因为本项目可能一对裁决都没有，限制正发生在这时。
- 新页在路由门里落在 `/projects/intelligence` 那一条（`nav-project-intel`，与「周期采购」页同一做法），不新增门表条目。要做的登记有两处：`src/lib/navigation/registry.ts` 的 `nav-project-intel.matchPaths` 加上这一页（侧栏高亮），`src/lib/navigation/__tests__/route-gate.test.ts` 的页面快照加一行（167 → 168 个页面）。（实施时补：四件套原稿漏了这两处。）
- GATE（按推荐定，待 Lucas 确认）：情报中心导航不加标签。

被否决的备选：
- 备选 A：放进「历史中标」页的一节。否决：那一页讲的是授标记录，已经很长；它的复核权限 `canReview` 是授标的口径。把进口线索的裁决放进去，会把两套东西混在一起。
- 备选 B：在 `IntelHubShell` 加一个导航标签。否决：标签对所有人都显示，非管理员点进去只看到 403 那句。另外多数组织没开进口线索，标签在这些组织里也是死路。
- 备选 C：放在「设置」下。否决：「设置」是个人与账户设置，没有招投标相关的组织管理页。

### D2：名称与这一对的键只从审计行本身取

做法：
- 读本组织 `targetType = import_lead_alias`、两种 action 的全部行（`id, action, targetId, afterData, projectId, createdAt`）。
- 由裁决行的 `afterData.pairKey` 建 `targetId → pairKey` 的对照，但只认 `aliasTargetId(pairKey) === targetId` 的行。对不上（被改过、坏行）的跳过。
- 再调用既有的 `effectiveDecisions`。
- 名称用 `nameA` / `nameB`，也就是裁决时那个项目里的写法。为空时写这一对的键（规整名，`a ⇄ b`）。
- 对照的构建写成 `alias-decisions.ts` 里的纯函数 `aliasTargetsFromRows(rows, targetIdOf)`；`targetIdOf` 由服务传入 `aliasTargetId`，这样纯函数不依赖 `node:crypto`。

被否决的备选：
- 备选 A：名称从项目记录现取。否决：要解决的正是「记录已经不在」的情形。
- 备选 B：只显示规整后的键。否决：规整名是小写、去了标点，读起来费劲；而且键里两个名称是排过序的，看不出谁是进口商。

### D3：全部读出、在内存里算有效裁决，再筛选、排序、分页

做法：
- 不做 SQL 分页，不 `take` 前 N 条（交接文档的教训：判重 / 查找别靠「读最早 N 条」）。
- 筛选与分页是纯函数 `pageOrgDecisions(items, { decision, keyword, page })`：
  - 每页 50；
  - 按日期从新到旧，同日按写入时间从新到旧，再按审计行 id 排；
  - 关键字与两个名称都按 `normalizeCompanyName` 规整后比「包含」；
  - 返回这一页、筛选后的总数、确认与否决各几对（不受筛选影响）、是否还有下一页。

被否决的备选：
- 备选 A：SQL 分页。否决：一页里要排除被撤回的裁决，撤回行与裁决行又分开存，分页会错页。
- 备选 B：只读最近 N 行并提示「太多」。否决：可能悄悄漏掉要撤回的那一对。

### D4：只有组织管理员能看能撤回；判定顺序与项目接口一致

判定顺序：
1. 未登录 401；
2. 不是本组织有效成员 404，平台超级管理员例外（不暴露组织存在）；
3. 开关（`isImportLeadsEnabledForOrg`）关闭 404；
4. 不是组织管理员 403，写 `只有组织管理员能查看和撤回本组织的全部「是不是同一家」裁决。`。

「组织管理员」的口径同 CHAIN-3c 的 `isOrgAdminFor`：平台超级管理员；或本组织有效成员且组织角色 ≥ `org_admin`。实现为 `api-access.ts` 里的 `requireImportLeadsOrgAdmin(request, orgId)`。两个接口都带 `Cache-Control: private, no-store`（401 也补上）。

两种 404 的写法不同（实施时补）：
- 不是本组织成员：`没有找到这个组织，或你不是它的成员。`；
- 开关关闭（只有成员走得到这一步）：`本组织没有开启进口线索。`，带 `code: NOT_ENABLED`，页面据此写那一句。

被否决的备选：
- 备选 A：本组织全体成员只读。否决：这一页的用途是纠正。成员在项目面板里已经看得到本项目涉及的裁决，组织页多带出的只是别的项目的名称与裁决人。（GATE：按推荐定为只给组织管理员，待 Lucas 确认。）
- 备选 B：直接用 `requireOrgRole(…, "org_admin")`。否决：它对非成员与非管理员都回 403，文字里还有英文角色名；与项目接口「非成员 404」的口径不一致。

### D5：组织页撤回与项目面板撤回共用一段写入；没有项目上下文，所以只有 400 与 409

做法：
- 把 `revokeImportLeadAlias` 里「拿锁 → 锁内重读 → 比对标识 → 写撤回审计」这一段提成 `service.ts` 里的私有函数 `writeAliasRevoke(tx, { orgId, projectId, userId, pairKey, decisionId, reason, now })`，两条路径都调用它。项目面板只传本项目的 `projectId`，行为不变。
- 组织页撤回 `revokeOrgImportLeadAlias({ orgId, userId, pairKey, decisionId, reason })` 的步骤：
  1. 规整原因（同 `normalizeRevokeReason`），没填或太长 400；
  2. 锁外 `loadDecisions(db, orgId, [pairKey])` 查这一对的有效裁决，没有或标识不同 409（同 `revokeConflict` 那句）；
  3. 锁内再查一次，仍不同 409；
  4. 写撤回审计，`projectId` 不填。
- 没有 422 与 404，因为组织页不需要中标者，也不看哪个项目有记录。
- 返回被撤回的结论与两个名称，页面据此写结果并重新读当前页。

被否决的备选：
- 备选 A：撤回审计填原裁决的 `projectId`。否决：会把撤回记成发生在那个项目里。`projectId` 为空已经足够区分「在组织页撤回」。
- 备选 B：在撤回审计的 `afterData` 里加一个来源字段。否决：要改「审计」要求里的形状，还会让两条路径写的行不同。
- 备选 C：组织页另写一套撤回。否决：两套锁内逻辑容易走偏，CHAIN-3c 的对抗用例只盯着一套。

### D6：撤回后不列出受影响的项目

做法：
- 撤回结果用项目面板的两句（`revokedConfirmed` / `revokedRejected`），它们本来就写明「回到待确认」，撤回否决时还提示要重新导入。
- 页面开头那句写明「各项目里有这两个名称的记录时会重新提示组织管理员确认」。

被否决的备选：扫描本组织全部项目，找出有这两个名称记录的项目。否决：要读全组织的进口记录、再给每个采购方取历史中标者，量大；而且算出来的结果与各项目读时的判定不是同一个口径，容易说错。

### D7：裁决人与「在哪个项目里裁决」

做法：
- 裁决人用 `loadDeciderNames`（本组织现有成员的名字；没填写 `本组织成员（未填姓名）`；否则 `本组织以外的人`）。
- 项目：取裁决行的 `projectId`，用 `db.project.findMany({ where: { id: { in }, orgId } })` 查回本组织现有项目的名称，写 `在项目「{名称}」里裁决`，可点开 `/projects/{id}`。项目不在本组织（已删除）就不写。

被否决的备选：不显示项目。否决：组织管理员判断要不要撤回时，需要知道这一对是在哪里定的，好去那个项目看记录。（GATE：按推荐定为显示，待 Lucas 确认。）

### D8：文字

- 页面开头：`这里列出本组织现在有效的全部「是不是同一家」裁决（确认和否决都在内，对本组织所有项目生效）。撤回后，各项目里有这两个名称的记录时会重新提示组织管理员确认。`
- 合计：`本组织：已确认是同一家 a 对，已标为不是同一家 b 对`（为 0 的不写）。
- 每一对：`「{进口商}」和中标者「{中标者}」：{已确认是同一家 / 已标为不是同一家}（裁决人：{名字}，{日期}）`，后面跟 `在项目「{名称}」里裁决`（有时）。
- 空：`本组织还没有「是不是同一家」的裁决。`；筛选后为空：`没有符合筛选条件的裁决。`
- 开关关闭：`本组织没有开启进口线索。`；不是组织管理员：接口 403 那句；读不出：`裁决暂时读不出来，请稍后刷新。`；多个组织没选：沿用「历史中标」页的提示。
- 撤回：
  - 与项目面板同一组文字：`confirmRevokeConfirmed` / `confirmRevokeRejected`、原因标签与占位、`确认撤回`（红色）/ `取消`、`n/200`；
  - 结果用 `revokedConfirmed` / `revokedRejected`；409 写 `revokeConflict` 并重新读；表单行为同 CHAIN-3c（按裁决标识开，开着时别的「撤回」不可点，自动聚焦）。
- 项目面板的链接：`本组织全部裁决`。

## 与八条硬纪律的关系

1. 零 schema：只读写既有 `AuditLog` 行，不加表、不加字段、不写 migration。
2. 出站先审批：没有任何对外发送。
3. 第三套队列：没有新队列、调度或 worker。
4. 脱敏：不涉及金额、毛利、估值与报价。
5. 不爬登录页：不访问任何外部网站。
6. 邮箱分离：不涉及邮箱设置；响应里不带邮箱。
7. 确定性优先：没有模型调用。读取、筛选、排序、分页都是查表与纯函数。
8. 测试注册：只扩充已注册的 `import-leads.test.ts` 与 `alias-decisions-db.isolated.test.ts`，不新增测试文件。

## 验证方式

- 纯函数：`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`。覆盖：
  - `aliasTargetsFromRows` 对不上的行跳过；
  - `pageOrgDecisions` 的排序、分页、筛选、合计；
  - 文字逐字，组织页组件与面板链接的源码断言；
  - 新路由走统一权限判定、不出站。
- 隔离库：`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`。覆盖：
  - 权限矩阵（未登录、别的组织成员、项目编辑者、组织管理员、所有者、平台超级管理员）与开关关；
  - 只在别的项目有记录、否决后没有记录的对都列出；
  - 组织页撤回后项目随之改变，审计形状同项目撤回、项目为空；
  - 原因 400、别的组织标识 409、旧标识 409；
  - 组织页 6 个并发加项目面板 1 个并发只成功 1 个；
  - 响应里没有邮箱、用户标识、别的组织与记录内容。
- 项目面板撤回的既有用例原样通过，证明 D5 抽出共用写入后行为不变。
- 全量：`npm test` 只有 main 上同样的既有失败；`npm run test:ci`（不带库）、`npm run typecheck`、`npm run lint:baseline` 通过；`openspec validate import-leads-alias-org-admin --strict` 通过。

## Risks / Trade-offs

- **一页要读全部裁决行**：一个组织若有上万条裁决与撤回，每次读组织页都要读全部。按人工裁决的速度这很远。真到那时再改成按 `createdAt` 分段读，不改接口。
- **名称是裁决时的写法**：同一对在不同项目里写法可能不同，组织页只显示裁决那次的写法。
- **撤回后哪些项目会重新出现待确认，页面不列出**（D6）：管理员要去各项目看。
- **组织页撤回的审计 `projectId` 为空**：按项目查审计的地方看不到这类撤回。目前没有按项目展示这类审计的界面。
