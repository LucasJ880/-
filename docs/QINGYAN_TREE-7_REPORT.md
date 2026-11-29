# TREE-7 报告 — 查不到金额就去申请公开（`research-records-request-draft`）

PR：（开 PR 后填）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-7」与「不确定处」第 9 条。四件套：`openspec/changes/research-records-request-draft/`（新能力 `tender/research-records-request` 5 条 Requirement；不改别的能力）。只在两个开关都开时出现：调研树开关 `TENDER_RESEARCH_TREE_ENABLED` 与采购记录申请的 `PROCUREMENT_RECORDS_SCHEMA_READY`；**任一个关着时情报页签、读取接口的既有字段与今天一样**（读取接口每支多一项 `recordsRequest: null`）。

**协调方看过第一版报告后的决定（2026-11-29）**：往期标名像编号的才进编号、标题写进缺口句（design D2、spec「预填由代码算」已改，加场景「往期标名是标题」）；spec「只建草稿、不提交」改成「只写建草稿服务本身会写的东西（组织里第一次先补默认的申请规则；之后每次三行与一条审计）」，测试照这个口径；第 7 节的偏离都同意；第 8 节两条写成已知限制。

**设计更正（实现中，协调方 2026-11-29 确认）**：原稿写「往期同标与补查两支」，核对代码发现第二波甲 `research_wave2_full` 是「同类项目（补查）」（kind `similar_full`），找的是别家的同类合同，不是往期同标的补查。现在**只看往期同标一支**；接口的 `branchKey` 只收 `research_prior_awards`（其它 400）。四件套已一并改过（design D1 加一条否决，spec「不触发」加「或在补查一支里」），提交 `950a18d5`。

## 1. 做了什么

- **触发**（纯函数，`records-request.ts`，不调模型）：往期同标一支里，没被人工剔除、核对状态不是「被拒」的记录，「有中标方、没有合同额」或「有上一期招标编号 / 合同编号（`priorTender` 字段或联邦数据的 `referenceNumber`）、既没有中标方也没有合同额」，算触发；有任一条，这一支出现「起草资料申请」。核对没跑完（在查）也可以出现；单一来源、矛盾、口径不明都不挡。
- **预填**（纯函数）：采购方先取项目的 `clientOrganization`、没有再取触发记录的采购方；编号先合同编号再上一期招标编号，**只收像编号的**（含数字、不超过 40 字、不含汉字、不是一串英文词——纯字母 4 个字母以上的词最多一个），用采购记录申请自己的 `normalizeInstrumentNumber` 归一去重，最多 5 个；不像编号的（往期标名常常是标题）写进缺口句「往期招标：〈标题〉」；起止日期取触发记录年份的最早一年 1 月 1 日到最晚一年 12 月 31 日，没有年份不填；辖区：有联邦数据记录或 `canada.ca` / `gc.ca` 网址 → 联邦，省政府网址（只指向一个省）→ 那个省，否则按项目所在地的省份写法（全名不分大小写、缩写分大小写、中文名），都认不出 → 「其他」并在缺口里写「没认出采购方所在的辖区，请在申请卡里选」；标题用项目名；用途「核对往期同类合同的中标金额（来自调研树）」；缺口句每条触发记录一句。预填只用项目名、采购方、所在地与记录本身。
- **建草稿接口** `POST /api/projects/<id>/research-tree/records-request`（`{jobId, branchKey}`）：第一步项目写权限（FIX-21 写法）→ 没有组织或调研树开关关 404 → 采购记录申请没启用 409「采购记录申请还没在本环境启用」→ 不是本组织 `org_member` 以上 403（用 PROC-1 的 `requireProcurementOrg`）→ 请求体 400 → `jobId` 不是最新一棵或它沿用的 404 → `branchKey` 不是往期同标 400 → 没有触发 409「这一支没有需要申请公开的记录」→ 调用 PROC-1 既有的 `createRequestDraft`（去重键 `research:<这一支的结果是哪一棵查的>:<支>`，`createdVia: USER`）。已建过 → 200 返回那一张（`created: false`）；新建 → 201。并发两次由 PROC-1 的唯一约束兜底，返回同一张。错误只回固定中文句或 PROC-1 自己的中文句。
- **读取接口**：每支加 `recordsRequest`（往期同标一支、PROC-1 已启用、有触发记录时给 `{eligible, jobId, prefill, existingRequestId, existingUrl}`，否则 null）；PROC-1 没启用时不读它的表；起草信息读不出来时按 null，不连累每支一行与树干结论。
- **卡片**：能改项目的人在往期同标一支展开里看到一句说明与「起草资料申请」；点了先确认（列出采购方、编号、起止日期、辖区，没有的写「申请卡里留空」，并写「只建草稿，不会提交；提交按申请卡上的步骤由人办」），成功后跳到申请卡（只认 `/projects/intelligence/records/<号>`）；已建过的显示「已起草，去看申请卡」链接；只能看的人什么都不显示。

## 2. 改了哪些文件

- 新增：`src/lib/tender-research-tree/records-request.ts`（纯函数）、`src/lib/tender-research-tree/records-request-draft.ts`（读取接口的起草信息与建草稿，读库）、`src/app/api/projects/[id]/research-tree/records-request/route.ts`；测试 `src/lib/tender-research-tree/__tests__/{research-records-request-pure.test.ts, research-records-request-db.isolated.test.ts}`（两个都进 `scripts/test-all.sh`，纯函数另进 `scripts/test-ci-unit.sh`）。
- 修改（只做加法，改动处有「TREE-7」注释，方便与 TREE-6 合并）：`src/lib/tender-research-tree/view.ts`（两行 import、`ResearchBranchView` 类型、`sourceJobOf`、每支一行算完后加 `withRecordsRequests`）、`src/components/tender-intel/research-tree-card.tsx`（单独一份文字 `RECORDS_REQUEST_CARD_TEXT`、确认句与跳转地址两个小函数、`RecordsRequestLine`、`TreeActions.onRecordsRequest`、`BranchRow` 里一段、卡片里的提交函数）及其测试。
- 四件套：`proposal.md`、`design.md`、`specs/tender/research-records-request/spec.md`（设计更正）、`tasks.md`（打勾）。
- 没动：`src/lib/procurement-records/**`、`src/app/api/procurement/**`、`src/components/procurement-records/**`（只调用 `createRequestDraft`、`isProcurementSchemaReady`、`requireProcurementOrg`、`normalizeInstrumentNumber`、`JURISDICTION_LABELS`）、`prisma/**`、`vercel.json`、任务运行时、读网页层、发起接口 `research-tree/route.ts`、`openspec/config.yaml`、`openspec/specs/**`。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-records-request-pure.test.ts` | 两种触发；七种核对状态不挡触发；剔除、被拒、有金额、什么都没有不触发；同类项目初查 / 补查 / 放宽、条款、核对一行不触发；记录 → 候选（外来文字去控制字符、形状不对不出错）；预填（规格两例：编号写法不同只一个、2021-01-01 ～ 2022-12-31、安大略；采购方来源四档（项目与记录都有取项目的）、没有年份不填、编号先后与上限 5、没有我方报价 / 估值 / 毛利、确定性）；像不像编号的表 14 行（编号、带一个词的编号、标题、没数字、汉字、40 / 41 字、空）与标题写进缺口句 6 条；辖区推断表 31 行（联邦、六省九个域名、子域、假域名、两省冲突、所在地缩写 / 全名 / 法文 / 中文、小写 on、两省、空、别的省、美国、网址读不出）；去重键与地址；纯函数模块只引四个模块 | 107 |
| `research-records-request-db.isolated.test.ts` | 在查时就有起草信息、预填内容、同类项目两支有触发样子的记录也没有；采购记录申请没启用 409 且读取接口全为 null、开关关 404、只读 403、项目负责人但 org_viewer / 不在组织 403（都整库不变）；坏请求体、缺 jobId、同类项目 / 补查 400、别的树 404、没有触发 409；错误只有固定中文句；组织里第一张草稿整库只变默认申请规则（条数等于 PROC-1 的默认规则数）与申请、版本、事件、审计各一行，之后那张（并发两次那张）只变四张表各一行，草稿字段、正文里的采购方 / 编号 / 日期 / 项目名、事件一条、审计一条、没有我方报价；再点一次同一张且整库不变；读取接口显示已建；重查树沿用往期同标时用同一张（两个号都行）；整棵重新查后旧号 404；剔除后不再触发；联邦模板缺日期留方括号、往期标名是标题的不进编号也不进正文、写进缺口句；并发两次只一张 | 58 |
| `research-tree-card.test.tsx`（既有，加 12 条） | 给了起草信息且能改项目才有按钮、只在那一支；只读没有；没给（没启用 / 开关关 / 没触发）没有；旧读取结果没有；已建显示链接不再有按钮；接口给的地址不对按号拼、不出现别的协议；忙时不可点；确认句列出预填与「只建草稿」；没有的写留空、辖区请人选；跳转只认本站申请卡；没有内部说法 | 83（原 71） |

既有测试照旧全过（本次跑过）：`research-trunk-view-pure`（70）、`research-trunk-view-db`（69）、`research-verify-db`（33）、`research-branches-pure`（220）、`tree4-research-verify`（68）、`research-clauses-card`（25）、`research-tree-pure`（161）、`project-routes-guard`（98）。`web-reader-pure` 有 1 条失败（「web-reader 目录之外只经入口」点名 `tender-research-tree/start.ts` 与 `research-trunk-view-db.isolated.test.ts`），两个文件都是 TREE-5 分支上的、本次没动——协调方已在 `tree5-fix` 的 `e4b7bc2a` 修了；本次新加的测试与代码都没有直接引 `@/lib/web-reader/` 下的内部模块（逐个 grep 过，根本没引 web-reader）。

变异（改坏 → 变红 → 改回）：见第 4 节的「变异」。

## 4. 门禁

（全量门禁由协调方在新库上跑，结果补在这里。）

本次实现者跑过：`npm run typecheck` 通过；改动文件 `npx eslint` 无错；`bash scripts/check-test-registry.sh` 通过（已注册 732 个）；`bash scripts/test-runtime-architecture.sh` 通过；`openspec validate research-records-request-draft --strict` 通过。没跑 `npm test` 全量。

### 变异

脚本逐条改坏一处、跑对应测试、改回（改回后 `git status` 干净）。23 条里 22 条变红，1 条等价：

| # | 改坏什么 | 结果 |
|---|---|---|
| M1 | 被拒的记录也触发 | 纯函数红 |
| M2 | 剔除的记录也触发 | 纯函数红、DB 红（剔除之后仍有起草信息） |
| M3 | 有合同额也触发 | 纯函数红 |
| M4 | 补查一支也算 | 纯函数红、DB 红 |
| M5 | 编号按原文去重、不归一 | 纯函数红 |
| M6 | 编号上限改 6 | 纯函数红 |
| M7 | 两个省的网址取第一个 | 纯函数红 |
| M8 | 省份缩写不分大小写 | 纯函数红（小写 on） |
| M9 | 采购方先取记录的 | 第一次没红（没有「两边都有」的用例）→ 补一条后红 |
| M10 | 接口不判采购记录申请启用 | DB 红 |
| M11 | 接口不判组织成员 | DB 红（org_viewer 建出了草稿） |
| M12 | 不传去重键 | DB 红 |
| M13 | 读取接口没启用也算 | DB 红 |
| M14 | 沿用的支按本树去重 | DB 红 |
| M15 | 读取接口传剔除标记时一律 false | 没红：等价变异——被剔除的记录核对状态本身就是「人工剔除」，触发判断也看状态；两处都去掉即 M2，红 |
| M16 | 只读的人也有按钮 | 卡片红 |
| M17 | 跳转不校验地址 | 卡片红 |
| M18 | 接口不判支 | DB 红 |
| M19 | 编号不限长度 | 纯函数红（41 字） |
| M20 | 不看是不是一串英文词 | 纯函数红、DB 红（标题进了编号） |
| M21 | 标题不写进缺口句 | 纯函数红、DB 红 |
| M22 | 不要求含数字 | 纯函数红（「Lot A」） |
| M23 | 不排除汉字 | 纯函数红 |

## 5. 多维审查

（开 PR 前由协调方派子 agent，结果补在这里。）

## 6. 对既有测试的修改

- `src/components/tender-intel/__tests__/research-tree-card.test.tsx`：只加不改——加了两个 import（`RECORDS_REQUEST_CARD_TEXT`、`recordsRequestConfirmZh`、`recordsRequestHrefOf` 与一个类型）和「起草资料申请（TREE-7）」一节 12 条；原有 71 条一字未改。
- 其它既有测试没改。

## 7. 偏离或补足 design 的地方（协调方 2026-11-29 都已同意）

1. 多了一个文件 `records-request-draft.ts`（design 的 Impact 只写了 `records-request.ts`）：读库与建草稿放这里，`records-request.ts` 保持纯函数（CI 单元测试不连库）。
2. 去重键里的「调研 Job 号」取**这一支的结果是哪一棵查的**（本树 / 沿用的那一棵 / 停在中途退回的上一次），不取请求里的 `jobId`：重查别的支时沿用的往期同标还是同一张草稿；往期同标重查过才是新的一张。卡片发的是最新一棵的号。
3. 省政府域名在 design 列的之外加了 `gov.on.ca`、`gov.sk.ca`（都在 TREE-4 官方名单里）；没有 PROC-1 模板的省（新不伦瑞克等）的政府网址按认不出处理、再看项目所在地。触发记录指向两个以上的省、或所在地写了两个省 → 「其他」（design 没写，按「认不出不猜」）。
4. 403 不转 PROC-1 的「需要 org_member 及以上组织角色」（带英文代号），改成固定的「只有本组织的成员可以起草资料申请」。建成 201、已有 200。读取接口与载入之间又起了一棵新树 → 409「调研树刚刚更新了，请刷新后再试」（design 没写的并发情形）。
5. 读取接口的起草信息比 design 列的多给 `jobId`、`existingUrl` 与完整预填（标题、用途、缺口句、辖区中文名、是否认出）；辖区中文名用 PROC-1 的 `JURISDICTION_LABELS`（「其他」，spec 写「其它」）。
6. 只能看的人连「已起草，去看申请卡」也不显示（spec 只要求不显示按钮）。
7. 编号与名字先去控制 / 格式字符、空白坍缩，编号最长 100 字、名字 120 字（design 没写）。

## 8. 没验证到的地方 / 没把握的

- 已解决（协调方定）：往期标名是标题时原来会被当成编号写进正文——现在只收像编号的；「像编号」是规则近似，「Tender No. 2021-07」这类带一个英文词的算编号，「ITT 2021/05 Chairs」也会算（只有一个长词），人在申请卡上能看到并改。
- 已解决（协调方定）：PROC-1 在组织里第一次建草稿时先补默认的申请规则——spec 已按这个口径改，DB 测试在没有规则的组织里建第一张。
- **已知限制**：联邦机关的记录若来自非政府网址、项目所在地写了省份，会按那个省推断（design 接受，不改规则）。卡片点之前的确认框列出了推断出的辖区（「辖区：安大略省」，没认出时加「（没认出来，请在申请卡里选）」，卡片测试有断言），人点之前看得到。
- **已知限制**：就绪开关开着但 PROC-1 的表还没建：读取接口的起草信息按 null，点接口会回「这一支没有需要申请公开的记录」（句子不准，不会出错、不建东西；不改）。
- 生产上 `PROCUREMENT_RECORDS_SCHEMA_READY` 的现值**未核实**（实现者不读生产环境变量）；验收 12 要先开它且 PROC-1 迁移已跑。
- 浏览器里点按钮、确认框、跳转没跑过，只做了服务端静态渲染与隔离库接口测试（**未核实**）。
- 只读提示句「只有能改项目的人可以开始、重新查、停止或剔除」没加「起草」，免得与 TREE-6 改同一句冲突。
- 与 TREE-6 合并：`view.ts`、`research-tree-card.tsx` 两处都有改动，改动集中、标了 TREE-7。

## 9. 回退办法

revert 本 PR（无迁移）：接口、读取接口的新字段、卡片按钮一起去掉。已建的申请卡草稿是 PROC-1 自己的数据，留着无害（在 PROC-1 的申请台账里照常可见、可归档）。只想先关掉：关 `PROCUREMENT_RECORDS_SCHEMA_READY`（PROC-1 也一起关）或调研树开关。
