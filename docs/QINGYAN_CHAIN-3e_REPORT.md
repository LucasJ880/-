# CHAIN-3e 报告 — 组织级的「是不是同一家」全部裁决页（`import-leads-alias-org-admin`）

| 项 | 值 |
|---|---|
| TASKFLOW | CHAIN-3e（Phase F（续）— 情报串联的后续） |
| 起因 | CHAIN-3c（LucasJ880/-#534）已知限制：没有组织级的「全部别名裁决」管理页，只能在有相关记录的项目面板里看到与撤回（`docs/QINGYAN_CHAIN-3c_REPORT.md` §7 第 1 条；交接文档 §0.5h「第四十五次之后还有什么」第 2 条） |
| 拍板 | Lucas 2026-11-29：本会话做三件没人认领的后续；「全部按照你推荐去的做。你全权接管。做好 hand off 和 PR 提交你得要分多个 agent 多层次去审查」 |
| OpenSpec change | `openspec/changes/import-leads-alias-org-admin/`（已归档到 `openspec/changes/archive/2026-11-29-import-leads-alias-org-admin/`；`tender/import-leads` 新增 12 条，既有要求一条不改） |
| PR | LucasJ880/-#597，2026-11-29 合并（`8f4b324e`） |
| 基线 | origin/main `8a866cd8`，开 PR 前先后合入 `2f515081`、`0a851330`、`2f0c0053`，开 PR 后为带上 CHAIN-3d 再合入 `d04af68d` |
| 开关 | 没有新开关：跟随 `TENDER_IMPORT_LEADS_ENABLED` 与 `TENDER_IMPORT_LEADS_ORG_ALLOWLIST`（生产未开） |

## 1. 做了什么

| 场景 | 以前（CHAIN-3c） | 现在 |
|---|---|---|
| 组织管理员想看本组织做过的全部「是不是同一家」裁决 | 只能在有相关进口记录的项目面板里看到本项目涉及的那几对 | 情报中心新页 `/projects/intelligence/import-lead-aliases`：第一行「{组织名}：进口线索的「是不是同一家」裁决」，列出本组织现在有效的全部裁决（确认、否决都列），每一对写 `进口商「X」和中标者「Y」`、结论、裁决人、日期、「在项目「X」里裁决（去「情报」页看进口线索）」；按日期从新到旧，每页 50 对，可按结论筛选、按名称搜索、「清除筛选」，写本组织确认 / 否决各几对 |
| 一对只在别的项目里有记录、或否决期间记录没保存 | 看不到、撤不了 | 在组织页上撤回：先写后果（这一对从本页移除、回到待确认、去哪里重新判断；撤回否决时提醒要在原项目里重新导入原表），再填原因（必填、最多 200 字）；同一种审计、同一把锁，与项目面板的裁决 / 撤回串行；供应商关联不变 |
| 入口 | — | 组织管理员在项目进口线索面板的标题行、「已裁决的」一节标题行看到「本组织全部「是不是同一家」裁决 →」，链接带 `?orgId=`（同时管多个组织的人不会进错组织）；导航不加标签 |
| 谁能看能撤 | — | 只有组织管理员（含所有者）与平台超级管理员；判定顺序：未登录 401 → 不是本组织有效成员 404 → 开关关 404（`NOT_ENABLED`）→ 不是组织管理员 403；不存在的组织（含超级管理员）404；出错 500；每个响应都不缓存 |
| 不带出的 | — | 邮箱、用户 id、进口记录内容、别的组织的数据；查看人按项目可见性看不到的项目（例如待分派项目）不写项目名 |

项目面板的裁决、撤回、计数与文字不变（只多两处链接）。项目面板撤回里「拿锁 → 锁内重读 → 写审计」抽成共用的 `writeAliasRevoke`：交叉验证用同一组数据、固定时钟比对抽取前后，20123 字节的审计行与视图逐字相同。

**与拍板的出入**：没有。一处行为变化只影响代码写不出来的坏数据（design D9）：一条撤回行的审计目标是另一对时，以前会让它指着的裁决回到待确认，现在只认与裁决同一审计目标的撤回行。

## 2. 改了哪些文件

| 文件 | 内容 |
|---|---|
| `src/app/(main)/projects/intelligence/import-lead-aliases/page.tsx`（新） | 页面外框；组织先认地址里的 `orgId`（重复时取第一个） |
| `src/components/tender-intel/org-import-lead-aliases.tsx`（新） | 列表、筛选、分页、撤回表单；`createLatestOnly` 丢掉后发先到的旧响应 |
| `src/app/api/organizations/[orgId]/import-lead-aliases/route.ts`、`…/revoke/route.ts`（新） | 读与撤回接口；整个处理函数包在 try/catch 里 |
| `src/lib/tender-import-leads/service.ts` | 组织级读取与撤回；`writeAliasRevoke` 共用写入；项目名按 `buildProjectVisibilityWhere` |
| `src/lib/tender-import-leads/alias-decisions.ts` | 撤回行按「审计目标 + 被撤回的裁决」配对；从审计行取名称与这一对的键 |
| `src/lib/tender-import-leads/aggregate-pure.ts` | 组织页的视图、筛选、排序、分页、全部文字 |
| `src/lib/tender-import-leads/api-access.ts` | `requireImportLeadsOrgAdmin`（判定顺序、不缓存、组织存在） |
| `src/components/tender-intel/import-leads-panel.tsx`、`org-award-intel-slots.tsx` | 两处入口链接（只对组织管理员） |
| `src/lib/navigation/__tests__/route-gate.test.ts` | 页面快照多一行 |
| 测试 | 只扩充已注册的 `import-leads.test.ts`、`alias-decisions-db.isolated.test.ts`（测试注册脚本不改） |

## 3. 测试（开工前 → 结束）

| 测试 | 开工前 | 结束 |
|---|---|---|
| `tender-import-leads/__tests__/import-leads.test.ts` | 152 | 178（新：组织页视图、筛选、排序、分页边界（100 / 101 对）、关键字截 100 字与只有标点不算筛选、全部文字逐字、`createLatestOnly`、页面取组织（一个 / 两个 / 没有 / 空白）、每个响应带 `NO_STORE`） |
| `tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts` | 39 | 72（新：读 / 撤回的权限矩阵——未登录、所有者、管理员、成员、已停用管理员、离开组织的项目成员、别的组织、超级管理员、不存在的组织、开关关时的非成员；锁被占着时排队、锁内同事撤回再裁决后 409、旧标识立即 409；撤回审计 `projectId` 为空、`beforeData` 等于原裁决、原因规整；名称为空时写这一对的键；待分派项目的项目名只给超级管理员；指向别的组织项目的不写；坏撤回行；读 / 撤回出错 500 + 不缓存 + 不写库；撤回不解除供应商关联） |
| `tender-import-leads/__tests__/import-leads-db.isolated.test.ts` | 69 | 69（原样通过——项目面板行为不变） |
| 导航四个（route-gate / entry-visibility / entry-naming / nav-active-matcher） | 144 / 92 / 31 / 21 | 145 / 92 / 31 / 21（页面快照多一页） |

## 4. 门禁

| 项 | 结果 |
|---|---|
| `npm test`（本机，带隔离库 `qingyan_iso_gate`） | 两次：`cea78e72`（第一轮审查修订后）`755/765 通过, 10 失败`；`f111d631`（挑错交叉验证修订后、合入 main `0a851330`）`758/768 通过, 10 失败`。两次的 10 项都与 main 基线逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB（跑之前都删掉了 Mention Gateway M2-A 的残留那一行）。之后只改了注释、文档与一条断言，三个测试另跑全过 |
| `npm run test:ci`（不带数据库） | PASS |
| `npm run typecheck` | 通过 |
| `npm run lint:baseline` | PASS |
| `openspec validate import-leads-alias-org-admin --strict` | valid（最长一条 464 个字符） |
| 归档演练 | 合入 main 后 `openspec archive --yes`，`openspec validate --specs --strict` 全过 |
| `git diff origin/main -- prisma/` | 空 |
| 截图（真实应用，`next dev --webpack`） | 组织页与面板两处链接（截图在会话的临时目录，未入库） |

## 5. 多维审查

第一层五个子 agent 各审一个维度（只给代码与规格、不给结论；做变异的从自己导出的副本里改）；第二层一个没参与过的子 agent 挑错交叉验证（真实接口、11 种身份、15 轮并发、新旧比对）；第三层对最后一轮修改做轻量复核。逐条核实后处理。

| 维度 | 意见 | 处理 |
|---|---|---|
| 正确性与并发 | 无阻塞。翻页时「回到上一页」连退、没有过期响应保护；面板链接不带组织、页面用当前组织——同时管两个组织的人会看到另一个组织的裁决 | **已修**：读取序号（后抽成 `createLatestOnly`）；链接带 `?orgId=`，页面先认它，第一行写组织名 |
| | 撤回行不限同一审计目标；只有标点的关键字等于不筛但界面说筛过；没有组织时一直「正在读取」 | **已修** |
| 安全 / 隐私 / 硬纪律 | 无阻塞。项目名查询绕过可见性过滤：超级管理员在待分派项目里的裁决会把项目名发给组织管理员（探针实测） | **已修**：`buildProjectVisibilityWhere`；补用例 |
| | 权限测试缺「已停用管理员」「离开组织的项目成员」；超级管理员读不存在的组织得 200 | **已补 / 已改为 404** |
| | CSRF 沿用仓库既有做法（`SameSite=Lax`，与项目面板撤回相同）；没带 cookie 的 401 由 `proxy.ts` 返回、不带 `no-store`（全站） | 不改：写进 design 风险 |
| 规格—代码—测试一致性 | **阻塞**：页面文字、404 / 500 文字、撤回返回体、分页字段、查询参数没有要求覆盖 | **已补**：拆成 12 条要求（最长 464 个字符） |
| | 场景与测试数据对不上；撤回不解除供应商关联没断言；D8 没有备选；风险一节两处不实（项目动态、删除项目清空 `projectId`）；Non-Goals 不具体；导航高亮那一行多余 | **已改**；`registry.ts` 那一行撤掉 |
| | 合并后 CHAIN-3c 报告 §7 第 1 条过时 | CHAIN-3c 报告末尾补记（正文不改） |
| 使用流畅与文案 | 「在项目…里裁决」链到工作台页；撤回后果说法不准、不说下一步；提示在屏幕外；下拉不带已输入的名称；入口文字不清、藏得深；空状态、开关关、非管理员、读失败没说下一步；「您 / 你」混用；行布局；撤回否决的占位提示方向反了 | **已修**（链到 `?tab=intel`；后果与结果说清去哪重新判断；提示聚焦滚动；「清除筛选」「筛选出 N 对」；入口文字与第二处链接；读取中禁用按钮；统一「你」；`ml-auto`；Esc 取消；`aria-describedby`） |
| | 共用调色对比度偏低 | 不改：CHAIN-3c 起的共用调色，另做 |
| 测试质量（变异） | 44 个变异，13 个真实漏洞存活（同一把锁、开关 / 成员顺序、停用成员、400 / 409 不缓存、服务层不查原因、名称回退、项目名、项目 orgId、hasMore 边界、关键字截断、读失败 500） | **已补**用例，逐个转红 |
| 挑错交叉验证（第二层） | 无阻塞（11 种身份、15 轮并发不变式、新旧 20123 字节一致、归档后严格校验全过） | — |
| | 5 个变异存活：丢掉 `?orgId=`、裁决人名不按组织过滤、组织页锁外比对、请求序号判断后移、开关挪到成员判定前 | **已补**用例，都转红 |
| | 注释「项目面板本来只读同一对的撤回行」不实；重复 `orgId` 页面崩；500 不带 `no-store`；超级管理员读不存在的组织；`pg_locks` 不限库 | **已修**；design D9 照实写 |
| 轻量复核（第三层） | 见 §5a | |

## 5a. 最后一轮的轻量复核

一个子 agent 只看最后一轮（`cea78e72..c882296d`），从自己导出的副本跑：无阻塞、无应修。核过：try/catch 不吞 4xx（400/401/403/404/409 都是返回的响应、不靠抛错）；`createLatestOnly` 在翻页、筛选、重试、撤回后重读都走同一个读取，撤回中其它操作锁住，不会丢掉正当响应；超级管理员读不存在的组织 404 与规格一致、普通管理员不受影响；规格里所有带中文的逐字文字与代码、测试断言逐字一致；归档后主规格没有未替换的占位。三个测试 178 / 72 / 69 全过。

小问题（已改）：proposal 与 `api-access.ts` 的判定顺序说明补上「不存在的组织 404」「撤回出错 500」；「不存在的组织」那条用例补响应体与不缓存的断言；design D9 补上导入那条路径同样受坏撤回行规则影响；组件注释与测试标题的「请求序号」改为 `createLatestOnly`。超级管理员每次请求按主键查两次组织——可以接受，不改。

## 6. 留给 GATE 的问题（按推荐定，等 Lucas 确认）

1. **普通成员不能看这一页**——推荐如此：这一页是纠错用的，成员在项目面板里已经看得到本项目涉及的裁决。
2. **情报中心导航不加标签**，入口只在项目面板里给组织管理员——推荐如此：非管理员点进去只会看到 403，多数组织也没开进口线索。
3. **显示「在哪个项目里裁决」**（只给查看人看得到的项目）——推荐显示：管理员判断要不要撤回时要知道去哪个项目看记录。

## 7. 已知限制

- 撤回后不列出哪些项目会重新出现待确认（不扫描全组织的进口记录）；页面写明去相关项目的「情报」页重新判断。
- 组织页的撤回审计不填项目：项目动态（`src/lib/activity/query.ts`）里看得到项目面板的撤回，看不到组织页的撤回。
- 组织页一次读入本组织全部裁决与撤回审计行后在内存里算；裁决多到上万对时再改成按页查。
- 共用调色的对比度沿用 CHAIN-3c（浅色模式下 12px 灰字约 3.8:1）。
- 生产开关默认关，这一页在生产上目前看不到。

## 8. 合并与归档

- LucasJ880/-#597 于 2026-11-29 合并（`8f4b324e`）；PR 自己的 GitHub CI `validate-lint-typecheck-test-build` 在 head `1366ca6f`（合入 main `d04af68d` 后）通过（含 CHAIN-4d 的主规格严格校验）。
- 归档：`openspec/changes/archive/2026-11-29-import-leads-alias-org-admin/`；主规格 `tender/import-leads` 新增 12 条，既有要求一条不改；归档后 `openspec validate --specs --strict` 全过。
