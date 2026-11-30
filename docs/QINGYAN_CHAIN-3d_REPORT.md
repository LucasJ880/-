# CHAIN-3d 报告 — 投标准备度「历史授标与采购」阶段读取授标记录与历史合同（`bid-readiness-award-records`）

| 项 | 值 |
|---|---|
| TASKFLOW | CHAIN-3d（Phase F（续）— 情报串联的后续） |
| 起因 | CHAIN-3b（LucasJ880/-#535）Out of scope：「`AWARD_RECORDS` 这份材料同样没有从授标记录推导」；交接文档 §0.5h「第四十五次之后还有什么」第 2 条 |
| 拍板 | Lucas 2026-11-29：本会话做三件没人认领的后续；「全部按照你推荐去的做。你全权接管。做好 hand off 和 PR 提交你得要分多个 agent 多层次去审查」 |
| OpenSpec change | `openspec/changes/bid-readiness-award-records/`（已归档到 `openspec/changes/archive/2026-11-29-bid-readiness-award-records/`；`tender/bid-workspace` 改 1 条、加 3 条；`tender/stage-policy` 改 1 条） |
| PR | LucasJ880/-#596，2026-11-29 合并（`d04af68d`） |
| 基线 | origin/main `8a866cd8`，开 PR 前先后合入 `077b5c17`、`2ece8aac`、`2f0c0053` |
| 开关 | 没有新开关：授标那一半跟随 `T4_AWARD_INTELLIGENCE_SCHEMA_READY`，历史合同那一半跟随 `PROCUREMENT_RECORDS_SCHEMA_READY`；投标工作区本身在 `TENDER_BID_WORKSPACE_ENABLED` 之后（生产未开） |

## 1. 做了什么

| 场景 | 以前 | 现在 |
|---|---|---|
| 组织里已有同一采购方的人工确认 / 系统核实授标，或项目关联了前序 / 相关历史合同 | 「历史授标与采购」照旧「仅人工」：「官方授标与合同披露仅支持人工提供；没有人工提供的材料」 | 多一项材料「历史授标或采购记录」，阶段「执行」，说明：`只用本组织已确认或系统核实、采购方与本项目相同（或挂在本项目上）的历史授标（见「历史中标」页）和本项目关联的历史合同（见「情报」页「历史采购与资料申请」），不是官方来源的全部记录` |
| 没有这类记录 / 开关关 | 同上 | 仍「仅人工」，说明换成写明缺什么：`官方授标与合同披露仅支持人工提供；还没有可用的记录：需要本组织已确认或系统核实、采购方与本项目相同（或挂在本项目上）的历史授标（待人工复核的不算），或本项目关联的前序 / 相关历史合同` |
| 哪些授标不算 | — | 「待人工复核」（含 CHAIN-1b 的 Alberta 人工录入、疑似重复）、「AI 提取·待确认」、已撤回；本项目登记投标结果时自动写进去的（我方中标、我方没中时填的中标方，以最早的来源为准）；招标编号规范化后与本项目相同的（这一标自己的授标） |
| 谁能让授标那一半生效 | — | 平台超级管理员与本组织有效成员；已被移出组织、项目成员关系还在的人读工作区时只看历史合同那一半（防止读出「本组织对这家采购方有已确认授标」这一位跨项目信息） |
| 查询出错 | — | 按没有算，记一行不含名称、id、错误原文的警告，读取照常 200（不再让工作区、成本核算、「下一步」卡、投标页摘要一起 500） |
| 成本核算、「下一步」、投标页摘要 | — | 两类都不查（它们不读材料） |
| 其它阶段（含「进口线索」） | — | 决定与说明逐字不变（交叉验证用 96000 组输入比对新旧 `decideStages`：只有本阶段的两句说明变了） |

读取结果只多一个材料键，不带条数、中标方、金额或编号。**不改面板**（`bid-workspace-panel.tsx` 归 BIDPAGE 会话，「去哪里看」写进阶段说明）。

**与拍板的出入**：没有。

## 2. 改了哪些文件

| 文件 | 内容 |
|---|---|
| `src/lib/tender-intel/award-readiness.ts`（新） | 两步判定：同采购方（按页取、剔除本标编号与本项目回灌）→ 挂在本项目上；以最早的来源为准 |
| `src/lib/procurement-records/readiness-links.ts`（新） | 本项目有没有前序 / 相关历史合同 |
| `src/lib/tender-bid-workspace/store.ts` | `loadWorkspaceContext` 必填 `historySources`（`awards_and_links` / `links_only` / `none`）；出错按没有 |
| `src/lib/tender-bid-workspace/workspace-view.ts` | `deriveMaterials` 多一条 |
| `src/lib/tender-bid-readiness/stage-policy.ts` | `StageDef` 多两个可选说明字段，只设在「历史授标与采购」 |
| `src/app/api/projects/[id]/bid-workspace/route.ts`、`…/cost-sheet/route.ts`、`src/lib/tender-next-step/service.ts` | 各自传 `historySources`（工作区按调用人是不是本组织有效成员；其余 `none`） |
| 测试 | 新增 `src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`（注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`）；`stage-policy.test.ts`、`workspace-view.test.ts` 补用例 |

## 3. 测试（开工前 → 结束）

| 测试 | 开工前 | 结束 |
|---|---|---|
| `tender-intel/__tests__/award-readiness-db.isolated.test.ts`（新） | — | 78（不连库时 15 条源码 / 纯函数断言）：口径（有效 + 人工确认或系统核实；待复核、AI 提取、状态待复核、已撤回不算）；同采购方（写法不同但规范化相同）/ 挂在本项目 / 别的采购方；本项目回灌三种键分别断言、以最早的来源为准（来源类型按键前缀、写入与观察时间反序、同时间按 id）；本标编号剔除（写法不同、挂在本项目、超过一页仍剔除、第二页别的招标照算）；被移出组织的成员只看历史合同、授标查询 0 次；成本核算与「下一步」两类都 0 次；两步各自注入失败都 200 + 仅人工；开关关不查；跨组织的行写着本项目 id 不算；历史合同「当前」不算 |
| `tender-bid-readiness/__tests__/stage-policy.test.ts` | 25 | 31 |
| `tender-bid-workspace/__tests__/workspace-view.test.ts` | 34 | 42 |
| 读到改动文件的既有测试（24 个：bid-workspace-db 49、readiness-count-db 19、web-next-step 141 / -db 103、import-leads 152、bid-page-summary-db 55 等） | — | 数量不变、全过 |

## 4. 门禁

| 项 | 结果 |
|---|---|
| `npm test`（本机，带隔离库） | `757/767 通过, 10 失败`（`5190ac3b`，合入 main `2ece8aac` 后；跑之前删掉了 Mention Gateway M2-A 的残留那一行）；10 项与 main 基线逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB。之后只改了翻页写法（`id > 游标`）、一条用例与一句说明的语序，相关的四个测试另跑全过 |
| `npm run test:ci`（不带数据库） | PASS |
| `npm run typecheck` | 通过 |
| `npm run lint:baseline` | PASS |
| `openspec validate bid-readiness-award-records --strict` | valid（`tender/stage-policy` 那条 441 个字符） |
| 归档演练 | 合入 main 后 `openspec archive --yes`，`openspec validate --specs --strict` 全过 |
| `git diff origin/main -- prisma/ vercel.json` | 空 |

## 5. 多维审查

第一层五个子 agent 各审一个维度（只给代码与规格、不给结论；做变异的从自己导出的副本里改）；第二层一个没参与过的子 agent 挑错交叉验证（真实写入方 + 真实路由 + 五种身份）；第三层对最后一轮修改做轻量复核。逐条核实后处理。

| 维度 | 意见 | 处理 |
|---|---|---|
| 正确性与回归 | 无阻塞。design 说「没有写入方写系统核实」不实：`orchestrate.ts` 自动观察写 ACTIVE + SYSTEM_VERIFIED | **已改**：保留系统核实照算（公开来源最可靠），改正 design / proposal，补场景 |
| | 出错直接抛，工作区 / 成本核算 / 「下一步」/ 投标页摘要一起 500 | **已改**：出错按没有（D6，取代第一版） |
| | 本标的授标若先由别的路径记下，回灌只挂上去时不剔除 | 写进 design 风险（只在截标后发生）；另由「剔除本标编号」覆盖大部分 |
| 安全 / 隐私 / 硬纪律 | 无阻塞。被移出组织、项目成员关系还在的人能从阶段变化读出「本组织对这家采购方有已确认授标」（跨项目） | **已修**：授标那一半只对有效成员查；补用例 |
| | 两条跨组织断言必然为假；新文件没写 orgId 的前提 | **已修** |
| 规格—代码—测试一致性 | **阻塞**：系统核实被算成「人工提供」，与主规格「有人工提供的材料时执行」冲突 | **已修**：本阶段自己的说明（D8），系统核实照算并写明 |
| | 出错行为、「以最早的来源为准」、只开一个开关、撤回后回到原样没有要求或场景；几处措辞与旧文档过时 | **已补 / 已改**；CHAIN-3b 报告末尾补记、TASKFLOW CHAIN-3b 行注「→ CHAIN-3d」 |
| 使用流畅与文案 | 「只处理人工提供的…」与数据来源对不上；仅人工时那句在三种真实情形下和用户看到的相反；执行时不知道去哪看 | **已修**：本阶段两句新说明（含去哪看、缺什么、待复核不算）；面板不改（归 BIDPAGE） |
| | 「含我方过去的中标」与进口线索面板口径不同；用词向界面看齐 | 写进 design 风险；用词已改 |
| 测试质量（变异） | 36 个变异 29 个被杀；7 个存活（待复核 + ACTIVE、采购方规范化、出错按有、store 吞错、后继键前缀、id 平手） | **已补**用例，存活的都转红 |
| 挑错交叉验证（第二层） | 无阻塞（真实写入方 + 五种身份都符合规格；新旧 `decideStages` 96000 组比对只有本阶段两句说明变了） | — |
| | 「不查」没有断言（判断挪到查询之后测不出）；两句说明漏了「采购方相同或挂在本项目上」；成本核算与「下一步」仍查历史合同；本标自己的公开授标被算成历史；来源排序与第 2 步出错没锁住 | **已修**：查询计数断言；说明补条件；`historySources` 三个取值、这两处 `none`；剔除本标编号（`normalizeSolicitationKey`，按页取）；排序与第 2 步出错用例 |
| | 第 2 步用不上 `projectId` 索引；「查不出来」与「真的没有」同一句 | 写进 design 风险（零 schema，不加索引） |
| 轻量复核（第三层） | 见 §5a | |

## 5a. 最后一轮的轻量复核

一个子 agent 只看最后一轮（`9659ac0a..f14e4c69`），从自己导出的副本跑：无阻塞。

- **应修（已改）**：两个新场景结尾留着占位 `{T}`（归档后会原样进主规格、严格校验拦不住）→ 换成测试命令；proposal 与一条用例名还写着「AI 提取·待确认」；「（待人工复核的不算）」放在「历史合同」后面像在说合同 → 挪到「历史授标」后面。
- **小问题（已改）**：翻页用 `cursor + skip:1`，Prisma 生成 `id >= (子查询) OFFSET 1`，两页之间游标那一行状态变了会跳掉下一条 → 改成 `id > 游标`；用例没钉住页边界（`skip:2` 变异照过）→ 别的招标那一条放在第二页第一条（变异实测转红）；design 风险补「同一编号不同年份也剔除」；tasks 1.1 签名补 `solicitationNumber`。
- 核过：项目没填编号或规范化为空时不剔除；三处调用方的取值与上一版一一对应；成本核算与「下一步」传 `none` 输出不变；没有本项目编号时第 1 步与原来的 `findFirst` 等价；两句说明在代码、测试、delta、归档后的主规格里逐字相同；归档演练 163 / 163。

## 6. 留给 GATE 的问题（按推荐定，等 Lucas 确认）

1. **授标只算「有效 + 人工确认或系统核实」**，待人工复核的（含 CHAIN-1b Alberta 人工录入）要等组织管理员确认后才算——推荐是。
2. **我方中标、我方别的项目的结果回灌也算历史**（与 CHAIN-2 / 3 只算对手的口径不同），本项目自己的不算——推荐算。
3. **采购记录（关联的前序 / 相关历史合同）一起算**——推荐算。
4. **系统核实（自动检索观察到的公开授标）也算**，阶段说明写明——推荐算（公开来源最可靠）。
5. **授标那一半只给本组织有效成员**；成本核算、「下一步」两类都不查——推荐如此。
6. **查询出错按没有**（记一行警告），而不是整页 500——推荐如此。

## 7. 已知限制

- 项目没填招标编号、或编号带修订后缀而规范化后仍不同时，这一标自己的公开授标仍会被算成历史。
- 第 2 步（挂在本项目上的授标）用不上 `projectId` 索引，会扫本组织已确认的授标行；零 schema，不加索引。
- 「查不出来」「真的没有」「被移出组织的人看不到」用同一句说明。
- 面板不显示「是授标还是历史合同让它变成执行」（读取结果只带一个材料键）。
- 投标工作区开关 `TENDER_BID_WORKSPACE_ENABLED` 生产未开，这一变化在生产上目前看不到。

## 8. 合并与归档

- LucasJ880/-#596 于 2026-11-29 合并（`d04af68d`）；PR 自己的 GitHub CI `validate-lint-typecheck-test-build` 通过（含 CHAIN-4d 的主规格严格校验）。
- 归档：`openspec/changes/archive/2026-11-29-bid-readiness-award-records/`；主规格 `tender/bid-workspace`（「读取返回算出的结果」改写，新增「历史授标或采购记录这份材料的口径」「授标那一半只给本组织有效成员」「查不出来时按没有」）、`tender/stage-policy`（「未接通的来源不询问、不执行」改写）；归档后 `openspec validate --specs --strict` 166 / 166。
