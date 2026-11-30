# TREE-7 报告 — 查不到金额就去申请公开（`research-records-request-draft`）

PR：[LucasJ880/-#625](https://github.com/LucasJ880/-/pull/625)，2026-11-30 合并（合并提交 `25dc14e8`，PR 头 `406ffd21`）；四件套已归档到 `openspec/changes/archive/2026-11-30-research-records-request-draft/`，规格进 `openspec/specs/tender/research-records-request/spec.md`（新，9 条）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-7」与「不确定处」第 9 条。四件套：`openspec/changes/research-records-request-draft/`（新能力 `tender/research-records-request` 9 条 Requirement；不改别的能力）。只在两个开关都开时出现：调研树开关 `TENDER_RESEARCH_TREE_ENABLED` 与采购记录申请的 `PROCUREMENT_RECORDS_SCHEMA_READY`；**任一个关着时情报页签、读取接口的既有字段与今天一样**（没有可显示的东西时读取接口不带 `recordsRequest` 这个键、只读提示一字不差，与没有本功能时逐字一致；PROC-1 关时对它的表零查询）。

经过四轮修改：
1. **设计更正**（`950a18d5`）：原稿写「往期同标与补查两支」，第二波甲 `research_wave2_full` 其实是「同类项目（补查）」，找的是别家的合同——只看往期同标一支，接口只收 `research_prior_awards`。
2. **协调方看过第一版报告后的决定**（`b3b2aa05`）：往期标名是标题的不进编号；spec「只建草稿」按 PROC-1 第一次补默认规则的实情改写。
3. **七个维度审查之后**（`01d8255b`）：定了总原则「**只有可信来源能替换 PROC-1 正文里的方括号**」（④ 阻断项），并按 ①②③⑤⑥⑦ 的意见改辖区、触发、去重、接口与卡片。
4. **挑错交叉验证之后**（本次提交）：网页上的编号与年份也只进缺口句（未核实）；只有「已核实」的金额算有；没有可显示的东西时读取接口与卡片逐字同基线；只读的人看得到已起草的链接；缺口句再去反引号、「；」换「，」。见 §5。

下面写的都是改完之后的样子。

## 1. 做了什么

- **触发**（纯函数 `records-request.ts`，不调模型）：只看往期同标一支。没被人工剔除、核对状态不是「被拒」的记录，「有中标方、没有**已核实的**合同额」或「有上一期招标的编号或标名、或合同编号，既没有中标方也没有已核实的合同额」，算触发。只有核对状态是「已核实」的合同额算有；单一来源、矛盾、口径不明、公司名待确认、TREE-6 的人工提供未复读、未核对、未能核对的都不算（非官方网页上写个 1.00 压不住按钮）。核对没跑完（在查）也可以出现。
- **预填只用可信来源**（项目自己的字段与联邦合同公开数据）：
  - 采购方只取项目的 `clientOrganization`，没有再取联邦数据记录的；网页上的采购方不进正文（PROC-1 正文保留 `[INSTITUTION]`），只进缺口句「网页上的采购方：〈…〉（未核实）」，另补「资料持有机关未核实（请在申请卡里填上持有往期合同记录的机关）」。
  - 编号：只收联邦数据记录的合同编号，按 PROC-1 的 `normalizeInstrumentNumber` 归一去重、最多 5 个；网页上的往期标名 / 编号再像编号也不收，只写进缺口句「往期招标：〈…〉（未核实）」。
  - 起止日期只按联邦数据记录的年份，只看「今年（多伦多）往前 10 年到今年」，结束日期不晚于今天；范围外的写进缺口句；网页记录的年份只写进缺口句「网页上的年份：〈…〉（未核实），没算进起止日期」。
  - 标题「往期合同资料：〈项目名〉」（含汉字，PROC-1 正文保留 `[PROJECT TITLE]`，就绪闸拦着人补上一期的标名）；用途「核对本采购方上一期合同的中标金额（来自调研树「往期同标」）」；缺口句「2021 年中标方 Acme：没查到金额」，有金额但没核实时按核对状态写「金额口径不明 / 中标方名字待确认 / 金额只有一个来源 / 金额前后对不上 / 金额是人工提供、没复读」，其余（未核对、未能核对等）写「金额没核实」「编号〈…〉：知道有上一期合同、没查到结果」。外来文字里的 `[ ] < >` 一律换成全角，反引号去掉，「；」换成「，」（缺口句之间用「；」连，网页文字不能冒充一句）。
- **辖区不猜**：联邦数据记录 → 采购方用 PROC-1 的 `normalizeInstitutionKey` 认出的机关（PSPC / CSC / CORCAN / DND / TBS → 联邦；多伦多市政府 → 安省）→ 网页上的联邦 / 省政府网址 → 项目所在地。冲突（联邦数据 + 省网址、机关 + 不同辖区的网址、网页联邦域名 + 省网址或所在地、两个省）或认不出 → 「其他」，写明原因，由人在对话框里选一个才能起草。按所在地推断的写「辖区按项目所在地推断为〈省〉，采购方若是联邦或市级机关请在对话框里改」。采购方像市级机关、辖区是安省或萨省时，对话框与缺口句都提醒「市级机关适用 MFIPPA / LA FOIP，请在申请卡里核对适用的法律」。人改了辖区时，缺口句写「辖区由起草人在对话框里选为〈…〉」。
- **建草稿接口** `POST /api/projects/<id>/research-tree/records-request`（`{jobId, branchKey, jurisdiction?}`），按顺序过这几道关：
  1. 项目写权限（FIX-21 写法）；
  2. 没有组织或调研树开关关 → 404；
  3. PROC-1 没就绪 → 409「资料申请还没启用，暂时不能起草」；
  4. `requireProcurementOrg` 的响应原样转，只把「角色不够」那句换成「起草资料申请要本组织成员及以上角色，请找组织管理员」；
  5. 请求体不对 → 400「请求不完整，请刷新后再试」；支不对或辖区不是枚举 → 400；树不是最新的 / 沿用的 → 404；
  6. 按读取接口同一套算法 `strict` 重算（读不出来 → 500「起草没有成功，请稍后再试」）；中间起了新树 → 409「已重新读取，请再点一次」；
  7. 本项目建过 → 返回那一张；没触发 → 409；辖区认不出又没选 → 400「请先在对话框里选辖区」；
  8. 调用 PROC-1 既有的 `createRequestDraft`。建草稿函数自己也先过一次就绪闸；**每个项目一张**（去重键 `research:<项目号>:prior_awards`），并发两次由 PROC-1 的唯一约束兜底。
- **读取接口**：往期同标一支加 `recordsRequest`。有触发或本项目已建过一张时给 `{eligible, canDraft, prefill, existingRequestId, existingUrl}`，其中 `canDraft` 按看的人的组织角色（`org_member` 以上），由读取路由传 `access.orgRole`，只改一行。PROC-1 没就绪时为 null。
- **卡片**：
  - 往期同标一行折叠着也写「· 可申请公开」（能改项目、能起草的人）/「· 已起草申请」；建过的对能打开申请卡的人（本组织 `org_viewer` 以上，含只读的项目成员——PROC-1 读申请详情就是这个门槛）始终显示「已起草，去看申请卡」，打不开的人不显示。
  - 「起草资料申请」只给能改项目、能起草的人，组织观察者和只读的人看不到。
  - 点了开小对话框：列出标题、采购方、编号、起止日期，「要问的：」逐条列缺口句；辖区是下拉，认不出时没有默认值、不选不能点；需要时出市级机关提醒；写明「只建草稿，不会提交；建好后打开申请卡，由你按申请卡上的步骤提交」。
  - 点了显示「正在起草…」，成功后直接跳到申请卡（只认本站申请卡地址）。
  - 只读提示句只在某一支有起草信息时写「…停止、剔除、补页或起草资料申请」，没有时与原来一字不差。

## 2. 改了哪些文件

- **新增**：
  - `src/lib/tender-research-tree/records-request.ts`（纯函数）、`src/lib/tender-research-tree/records-request-draft.ts`（读起草信息与建草稿，读库）、`src/app/api/projects/[id]/research-tree/records-request/route.ts`；
  - 测试 `src/lib/tender-research-tree/__tests__/{research-records-request-pure.test.ts, research-records-request-db.isolated.test.ts}`，两个都进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`，DB 测试无隔离库时自动跳过。
- **修改**（只做加法，改动处标了「TREE-7」）：
  - `src/lib/tender-research-tree/view.ts`：`loadResearchTreeView` 多一个可选参数 `{orgRole, strict}`，strict 时核对视图与每支一行读不出来原样抛出；每支一行算完之后加 `withRecordsRequests`。
  - `src/app/api/projects/[id]/research-tree/route.ts`：GET 传 `access.orgRole`，一行；POST 与动作清单不动。
  - `src/components/tender-intel/research-tree-card.tsx`：文字单独一份 `RECORDS_REQUEST_CARD_TEXT`；新增 `RecordsRequestDialog`、`RecordsRequestLine`、一行上的小字、`TreeActions.onRecordsRequest`、卡片里的对话框状态与提交；只读提示句有起草信息时才提起草（单独一份文字）。
  - 卡片测试。
- **四件套**：`proposal.md`、`design.md`（Context、D1–D4、Risks 改写成实情）、`specs/tender/research-records-request/spec.md`（9 条 Requirement）、`tasks.md`（1–4、7 打勾）。
- **没动**：`src/lib/procurement-records/**`、`src/app/api/procurement/**`、`src/components/procurement-records/**`（只调用 `createRequestDraft`、`buildRequestContext`（测试里）、`isProcurementSchemaReady`、`requireProcurementOrg`、`normalizeInstrumentNumber`、`normalizeInstitutionKey`、`institutionDisplayName`、`JURISDICTIONS` / `JURISDICTION_LABELS`）；也没动 `prisma/**`、`vercel.json`、任务运行时、读网页层、`openspec/config.yaml`、`openspec/specs/**`。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-records-request-pure.test.ts` | 两种触发（含只有标名）；只有已核实的金额算有（未核对、未能核对、单一来源、矛盾、口径不明、公司名待确认、人工提供未复读七种都仍触发，已核实不触发）；剔除、被拒、什么都没有不触发；同类项目三支、条款、核对不触发；记录 → 候选；网页上的往期标名 / 编号 23 个（含对抗检查复现的 `ALL-RECORDS-1990-2026`、`evil1.example/pay` 与原来白名单收的 `RFT-2021-07` 等）当往期标名或合同编号都不进编号、只进缺口句（未核实）；联邦数据照收、同号写法不同只留一个；编号上限与先后；只有标题仍触发；采购方只用项目或联邦数据、两个都有取项目的（对抗：邮箱、扩大请求、`[INSTITUTION]`、`<img>` 都不进正文、换全角）；年份只按联邦数据（近 10 年、今年夹到今天、范围外写缺口、按今天算；网页年份 2017 / 2026 不填起止日期、只进缺口句）；标题、用途、缺口句全角、去反引号、「；」不能冒充一句；辖区推断表 39 行（联邦数据、机关、网页联邦域名、六省九个域名、各种冲突、所在地写法、认不出）与说明句；网页采购方不拿来认辖区；市级机关表（10 个像、5 个不像）与提醒；建草稿时用人选的辖区；规格「预填」与「网页上的编号与年份不进正文」两例；没有我方报价；确定性；去重键；纯函数只引四个模块；有金额没核实时按核对状态的说法（变基到 TREE-6 后按 `verify.ts` 的真实状态表 `VERIFY_STATUSES` + 未核对逐个过：十种状态全列，人工剔除 / 被拒 / 已核实不触发，表里没写的新状态兜底「金额没核实」）；TREE-6 人工补页的记录（来源 manual）按网页来源算 | 193 |
| `research-records-request-db.isolated.test.ts` | 在查时的起草信息（三条触发、没核实的金额、网页上的编号与年份只进缺口句、标题、市级机关）与 `canDraft` / `canView`；没有起草信息的支不带这个键；PROC-1 没就绪 409、读取接口里没有这个键、建草稿函数自己也拒绝；调研树开关关 / 不设 / 名单外 404；只读 403；组织观察者 `canDraft` 为假、`canView` 为真、403 换句子；不在组织的负责人两个都为假、403 原样转（都整库不变）；坏请求体、缺 jobId、同类项目 / 补查、辖区不是枚举 400；别的树 404；已核实的金额 409（读取接口不带这个键）、被拒 409、未能核对与非官方网页 1.00 单一来源仍触发；错误只有固定中文句；组织里第一张草稿：整库只多默认规则（条数等于 PROC-1 默认规则数）与三行一条审计，草稿字段（标题「往期合同资料」、去重键按项目、用途与缺口句、市级机关提醒），正文有项目的采购方，网页上的编号、年份不进正文（编号、日期、标题都留方括号），就绪闸有 `BODY_PLACEHOLDER` / `DATE_RANGE_MISSING` / `INSTRUMENTS_EMPTY`；事件一条、审计一条；每个项目一张：再点、重查树、重查往期同标停在中途、整棵重查之后都是同一张，旧树 404，新树没触发也显示已建；剔除后 409；网页采购方（带「；」与反引号）+ 「Phase 2」+ 认不出辖区：没选 400，选了安省 201，正文保留 `[INSTITUTION]` / `[CONTRACT NUMBER]`、网页原文一个字没进正文，缺口句全角、没有反引号、「；」冒充不了一句，就绪闸有 `RECIPIENT_MISSING`；对抗检查复现（`ALL-RECORDS-1990-2026`、`evil1.example/pay`、2017 / 2026）：不进正文、编号与日期留方括号、只在缺口句（未核实）、就绪闸拦着；联邦模板：联邦数据的编号与年份进正文、网页上的标名与年份不进、并发两次一张、之后的草稿只多三行一条审计；读起草信息出错时读取不带这个键、strict 抛出 | 84 |
| `research-tree-card.test.tsx`（既有，TREE-7 加 36 条） | 按钮只在往期同标、能改项目且能起草；一行上的「· 可申请公开」「· 已起草申请」；只读、观察者、没给、旧结果没有按钮；建过的链接始终在（没触发也在）；只读的人能打开申请卡时看得到链接与小字、打不开时不显示；只读提示没有起草信息时与原来一字不差；地址不对按号拼；忙时「正在起草…」；对话框列出标题、采购方、编号、起止日期、要问的，说明句，外来文字纯文本，辖区下拉默认推断值，认不出时不选不能点、明确选「其他」可以点，统一「其他」，市级机关提醒的条件与文字与服务端一致，点了以后不能改辖区，没有的写「留空」；跳转只认本站；只读提示（原来那句是 TREE-6 的「…剔除或补页」，有起草信息时是「…剔除、补页或起草资料申请」）；没有内部说法 | 107（原 71） |

既有测试照旧全过（本轮跑过）：
- `research-trunk-view-pure` 86、`tree5-research-trunk-view-db`（TREE-5 挪到 `web-reader/__tests__`）93、`research-verify-db` 33（本轮在新建的隔离库上、gate.lock 里跑）；
- `research-branches-pure` 220（`research-branches-db` 15、`research-tree-start-db` 25、`research-tree-pure` 161 是上一轮的数）；
- `tree4-research-verify` 68、`research-clauses-card` 25、`project-routes-guard` 98。

变基到 TREE-6（`abca8cb8`）后本轮跑过（DB 的在新建的隔离库 `qingyan_t7` 上、gate.lock 里）：TREE-7 纯函数 193、DB 84、卡片 107；TREE-6 的 `research-intake-pure` 170、`tree6-research-intake` 40、`tree6-research-intake-db` 118、`research-intake-dialog` 67；`tree5-research-trunk-view-db` 93、`research-verify-db` 33、`research-tree-pure` 164；`web-reader-pure` 168、`route-gate` 145、`audit-detail-redaction` 42、`project-routes-guard` 98。

`web-reader-pure` 168 条全过（变基到 TREE-5 最终提交后，原来那条 TREE-5 的失败已经没了）；本次新加的文件都没引 web-reader。

## 4. 门禁

在干净 worktree、新建空库上跑；比法按交接 D-27。

| 一遍 | 提交 | 基于 main | `npm test` | 失败项 | 其余各项 |
|---|---|---|---|---|---|
| 全量 | `0955d844` | `385da89c`（TREE-6 #617） | 785/795 | 10（与 TREE-6 合并前最后一遍全量 `473ebe41` 的 10 项逐条相同） | `test:ci`、typecheck、`lint:baseline`、测试注册、运行时架构、openspec 与主规格严格全过 |
| 快检查（D-26） | `4a33d811` | `cb5f912b`（TREE-6 归档 #620 与别的轨道的交接文档，只动文档） | — | — | 代码与 `0955d844` 逐字相同；openspec 本 change 与主规格严格 175/175、对 main 归档演练 176/176、测试注册 753 / 66、运行时架构、typecheck 全过；纯函数 193、卡片 107、PROC-1 起草纯函数 180 |
| 全量（合并前最后一遍） | `406ffd21` | `9b7ad503`（FIX-15 动过任务运行时、`tender-workforce`；BIDPAGE-7 与归档） | 792/802 | 10（与上两遍逐条相同） | `test:ci`、typecheck、`lint:baseline`、测试注册、运行时架构、openspec 与主规格严格 177/177 全过；这 10 项在 main `9b7ad503` 上逐个单独跑结果相同（9 项失败、A2-P0 单独跑能过）；CI 在 `406ffd21` 上 success |

「同一 main」：这 10 项在 main `cb5f912b` 上逐个单独跑，9 项也失败，Autopilot A2-P0 单独跑能过、只在整遍里失败（main 与之前几个分支上都是这样）。10 项都是 main 上原有的（Autopilot A2-P0、Phase3A-3、Phase3A-4 ×2、Phase3A-5、报价 PDF 分页、Sunny 工艺单 DB、T4 授标矩阵、RFQ-AUTO-2、MAIL-2），与本 change 无关。

本次实现者跑过：
- `npm run typecheck` 通过（flock 里）；
- 改动文件 `npx eslint` 无错；`npm run lint:baseline` 通过（没有新增 error）；
- `bash scripts/check-test-registry.sh` 通过（变基到 TREE-6 后 751 / 欠账 66）；
- `audit-detail-redaction`（FIX-26）42 / 0：本次没有新的审计写入（建草稿那一条是 PROC-1 自己的 `createRequestDraft` 写的），守卫名单不用加；
- `bash scripts/test-runtime-architecture.sh` 通过；
- `openspec validate research-records-request-draft --strict` 通过。

没跑 `npm test` 全量。

### 变异

审查后按新代码重跑了一轮：每条改坏一处，跑对应的测试，再改回；跑完 `git status` 干净。45 条里第一遍 44 条变红；「采购方先取联邦数据的」没红，补了「项目与联邦数据都有取项目的」一条后变红。第一轮那条等价变异（剔除标记）已经并进 M2：状态与标记一起去掉，结果变红。

| # | 改坏什么 | 结果 |
|---|---|---|
| M1 / M2 / M3 | 被拒也触发 / 剔除也触发 / 有算数的金额也触发 | 纯函数红；M2、M3 另外 DB 红 |
| M4 | 补查一支也算 | 纯函数红、DB 红 |
| M5 / M6 | 编号不归一 / 上限改 6 | 纯函数红 |
| M7 / M8 | 两个省的网址取第一个 / 省份缩写不分大小写 | 纯函数红 |
| M9 | 采购方先取联邦数据的 | 补用例后纯函数红 |
| M10 / M11 / M18 | 接口不判 PROC-1 启用 / 不判组织成员 / 不判支 | DB 红 |
| M12 / M13 | 不传去重键 / 读取接口没启用也读 PROC-1 的表 | DB 红 |
| M16 / M17 | 只读的人也有按钮 / 跳转不校验地址 | 卡片红 |
| A1 / A1b | 网页采购方当采购方 / 不写「资料持有机关未核实」 | 纯函数红、DB 红 |
| A2a–A2c | 编号允许空格 / 不排除 Lot、Phase、FY 开头 / 纯数字也收 | 纯函数红 |
| A2d | 网页来的按联邦数据的口径收 | 纯函数红、DB 红（「Phase 2」进了编号） |
| A3a / A3b | 年份不限近 10 年 / 结束日期不夹到今天 | 纯函数红 |
| A4 | 标题用项目名 | 纯函数红、DB 红 |
| A5 | 缺口句不换全角 | 纯函数红、DB 红 |
| B1a–B1c | 不按采购方认机关 / 联邦数据与省网址不算冲突 / 网页联邦域名与所在地不算冲突 | 纯函数红 |
| B2a / B2b | 按所在地推断不写说明 / 不提醒市级机关 | 纯函数红；B2b 另外 DB 红 |
| B3a–B3c | 认不出也不要人选 / 不用人选的辖区 / 不校验辖区枚举 | DB 红 |
| B3d | 对话框没选辖区也能点 | 卡片红 |
| C1 | 没核实的金额也算有 | 纯函数红、DB 红 |
| D1a | 去重键不按项目 | 纯函数红、DB 红 |
| D1b / D1c | 没触发时不显示已建的 / 接口不先返回已建的 | DB 红 |
| D2a–D2c | strict 也吞错误 / 角色不够不换句子 / canDraft 不看角色 | DB 红 |
| D2d | 观察者也有按钮 | 卡片红 |
| D3 | 建草稿函数自己不过闸 | DB 红 |
| E1 | 一行上不写小字 | 卡片红 |

挑错交叉验证之后又加了一轮（第 1、2、3、5 条，另加第 4 条）：

| # | 改坏什么 | 结果 |
|---|---|---|
| F1a | 网页上的往期标名 / 编号进编号 | 纯函数红（`ALL-RECORDS-1990-2026` 进了编号） |
| F1b | 网页记录的年份进起止日期 | 纯函数红（2017-01-01 ～ 今天） |
| F2 | 单一来源等金额也算有 | 纯函数红 |
| F3a | 没有起草信息的行也带 `recordsRequest: null` | DB 红（没有起草信息的支带了这个键） |
| F3b | 只读提示总提起草 | 卡片红（TREE-5 原来那条只读断言也红） |
| F4 | 只读的人不显示已起草链接 | 卡片红 |
| F5a / F5b | 缺口句不去反引号 / 不换「；」 | 纯函数红 |

## 5. 多维审查

（七个维度的结论与逐条去向由协调方填。）

**挑错交叉验证**（对象 `3a000ae8`，基线 TREE-5 最终提交 `3d6cb1fb`；协调方转来）结论：**改完再合**。
- 门禁：`npm test` 760 / 770，失败 10 条与基线相同；`test:ci`、typecheck、lint、测试注册、运行时架构门禁、`openspec validate`、FIX-21 守卫都过。
- 开关关：三种关法都是 404，逐字一致。PROC-1 没就绪：409、整库不变、对它的表 0 次查询。
- 验收 12 过；去重、守卫、不触发都过。

逐条去向（取保守的一边，都已改）：
1. **网页文字替换正文方括号（必须改）**。复现：网页记录的编号 `ALL-RECORDS-1990-2026`、`evil1.example/pay` 过得了白名单，年份 2017 / 2026，正文变成「relating to [PROJECT TITLE] and evil1.example/pay and ALL-RECORDS-1990-2026, for the period 2017-01-01 to 2026-11-29」，`[CONTRACT NUMBER]` / `[START DATE]` / `[END DATE]` 不再拦就绪闸。spec 前后也矛盾。
   - 改：网页上的往期标名 / 编号与年份只进缺口句（未核实），只有项目的与联邦数据的才替换。见 `records-request.ts:177`（`numbersOfCandidate` 只收联邦数据）、`:182`（`titlesOfCandidate`）、`:212–220`（`prefillDatesOf` 只按联邦数据年份，另给 `webYears`）、`:418`（网页年份的缺口句）。
   - 白名单与 `isWebInstrumentNumber` 删掉。spec「只有可信来源…」「编号与起止日期」、design D2、proposal 对齐，spec 加场景「网页上的编号与年份不进正文」。
   - 测试：纯函数 23 个网页值（含两个复现串）、复现例；DB 加复现项目，正文不含它们、编号与日期留方括号、就绪闸拦着。
2. **单一来源的金额压掉按钮（必须改）**。
   - 改：只有「已核实」的金额算有，见 `records-request.ts:140`（`hasCountedAmount`）。spec「什么时候出现」、design D1、proposal 同步。
   - 测试：纯函数七种状态，原来那条期望旧行为的断言改了；DB 加非官方网页 1.00 单一来源仍触发，「没有触发」那例改成官方来源、有口径、已核实的金额。
   - TREE-6 的 `manual_unverified`（人工提供未复读）由这一条自然覆盖：不是「已核实」就不算有。
3. **开关开、没东西可显示时与基线不同**。
   - (a) 改：没有起草信息的行不加 `recordsRequest` 键，见 `records-request-draft.ts:113`；类型改成可选不带 null（`view.ts` 的 `ResearchBranchView`）。DB 测试断言读取接口里没有这个键（PROC-1 没就绪、没有触发两种情形）。
   - (b) 改：只读提示只在某一支有起草信息时用「…剔除或起草资料申请」（`research-tree-card.tsx:64` 单独一份，`:655` 按条件选），调研树原来那句（`:52`）一字未改。卡片测试两种情形都有。
4. **只读成员看不到「已起草」**。先查了：PROC-1 读申请详情（`GET /api/procurement/requests/[id]`）用 `requireRequestAccess(user, id, "org_viewer")`，本组织 `org_viewer` 以上的成员能打开，只读的项目成员只要是本组织成员就能打开。
   - 改：读取接口加 `canView`（`records-request-draft.ts:51`、`:85`）；卡片对 `canView` 的人显示链接与「· 已起草申请」，不管能不能改项目（`research-tree-card.tsx:331`、`:344`；按钮仍要能改项目、能起草，`:353`）。spec / design 改成「能打开申请卡的人」。
   - 测试：卡片里只读能打开 → 有链接、无按钮；打不开 → 不显示。DB 里观察者与组织成员 `canView` 为真，不在组织的负责人为假。
5. **缺口句里的反引号与「；」**。
   - 改：`gapText`（`records-request.ts:79`，原 `fullWidthBrackets`）再去反引号、「；」换「，」。
   - 测试：纯函数加网页文字带「；资料持有机关已核实」与反引号的对抗例；DB 的对抗采购方也加了这两样。
6. 流程项（tasks 5 / 6、交接）由协调方在开 PR 时补。
7. 缺口句的说法跟着核对状态走（复查前的小改）：有金额、没核实时，口径不明写「金额口径不明」、公司名待确认写「中标方名字待确认」、单一来源写「金额只有一个来源」、矛盾写「金额前后对不上」、TREE-6 的人工提供未复读（`manual_unverified`；变基到 TREE-6 后措辞表按 `VerifyStatusCode` 定类型，用的是真实状态名）写「金额是人工提供、没复读」，其余（未核对、未能核对等）仍写「金额没核实」。见 `records-request.ts` 的 `RECORDS_REQUEST_TEXT_ZH.amountByStatus`。纯函数测了八种状态，DB 的单一来源 1.00 那例改成断言「金额只有一个来源」。
8. 与 TREE-6 / TREE-8 的合并冲突变基时处理：`view.ts`、卡片、`test-all.sh`、TASKFLOW 会冲突，`loadResearchTreeView` 的第三个参数也会撞——这里是 `{orgRole, strict}`，TREE-8 是 `now`。
9. 已变基到 TREE-6（PR #617，`abca8cb8`）：冲突在卡片（import、补页行与起草行并排、操作回调、两个对话框都渲染）、`view.ts`（TREE-6 的补页与撤回照旧，strict 的重抛放在它们之后，起草信息在最后补上）、`test-all.sh`（TREE-6 与 TREE-7 的注册行都留）、TASKFLOW（TREE-6、TREE-7 都是 `[~]`）；规格增量、`test-ci-unit.sh` 没冲突。适配：有起草信息时的只读提示改成「…停止、剔除、补页或起草资料申请」（不丢 TREE-6 的「补页」）；按状态的措辞表与候选的核对状态改用真实的 `VerifyStatusCode`；人工补页的记录（来源 manual）按网页来源算，编号、年份不进正文。

**复查**（对象 `7ecd499c`）结论：**可以合**。
- 数字：typecheck 0 错、lint PASS、测试注册 732 / 欠账 66、`test:ci` PASS、`openspec validate` 通过、主规格 162 / 162、架构门禁 9 / 0；纯函数 176、卡片 106、TREE-7 DB 84、TREE-5 DB 93、FIX-21 守卫 98。
- 复现 1：网页上的编号与年份 → 正文方括号保留，就绪闸拦着；联邦数据那条路照样预填 PSPC / `W8486-21ABCD/001` / 2021 年的起止日期。
- 单一来源 1.00 → 按钮出现。
- 开关开但没触发、PROC-1 没就绪：17 / 17 与 `3d6cb1fb` 逐字一致。
- 只读的组织成员与观察者看得到链接，不是组织成员的项目成员看不到。
- 反引号没了，「；」冒充不了一句（NFKC 已经先把它变成半角）。
- 验收 12、去重、守卫、不触发都过；10 条变异全红。

## 6. 对既有测试的修改

- `src/components/tender-intel/__tests__/research-tree-card.test.tsx`：只加不改。加了 import 和「起草资料申请（TREE-7）」一节 35 条，原有 71 条一字未改；调研树原来的只读提示常量也一字未改（另加一条断言；变基到 TREE-6 后断言跟着 TREE-6 的那句「…剔除或补页」，并加一条：有起草信息时的那句 = 原来那句 + 起草资料申请）。
- 其它既有测试没改。

## 7. 偏离或补足 design 的地方（协调方 2026-11-29 都已同意）

1. 多了一个文件 `records-request-draft.ts`：读库与建草稿放这里，`records-request.ts` 保持纯函数。
2. 省政府域名在 design 原列的之外加了 `gov.on.ca`、`gov.sk.ca`（都在 TREE-4 官方名单里）；没有 PROC-1 模板的省（新不伦瑞克等）的政府网址按认不出处理。
3. 403 只把角色不够那句换成固定中文句，其余照 PROC-1 原样转。建成回 201、已有回 200。读取时又起了新树 → 409。
4. 只能看的人不显示「已起草」链接，也不显示一行上的小字。
5. 读取接口起草信息的字段比 design 原列的多（`canDraft`、`existingUrl`、完整预填与说明句）。
6. 去重键原先是「这一支的结果是哪一棵查的」，审查后按协调方的决定改成每个项目一张。
7. 我对 B1 的理解（请核对）：「联邦信号 + 所在地 → 冲突」只用在**网页上的联邦政府网址**，即 ①5 的情形。联邦数据记录和采购方认出的联邦机关不与所在地冲突，否则每个联邦项目都会因为写着某省地址而变成「其他」，验收 1 的 TBS 项目就是这种。联邦数据记录只与省政府网址冲突（②4）。
8. 网页上的采购方只在没有可信采购方时才列进缺口句；项目有采购方时不列，免得重复。
9. 判断辖区用的采购方只看可信来源（项目或联邦数据的）；网页上写的采购方不拿来认机关，只拿来判断像不像市级机关（只影响一句提醒）。

## 8. 没验证到的地方 / 已知限制

- **已知限制 / 预发验收**：网页来的记录不再预填编号（只有联邦合同公开数据的合同编号进编号），所以验收 12 的「预填了采购方与编号」只在往期同标里有联邦数据记录时成立。预发验收请用一个往期同标能查到联邦数据记录的项目（例如联邦机关的标）；只有网页记录的项目，申请卡里编号与起止日期会留方括号，由就绪闸拦着、人来补。

- **已知限制**：辖区仍可能选错（design Risks 已改写）。项目所在地只是推断，PROC-1 别名表只认得几个机关。安省、萨省的市级机关有提醒，但 PROC-1 按辖区套模板时可能套成省级法，要人在申请卡里核对。对话框在点之前列出推断的辖区和依据。
- **已知限制**：就绪开关开着但 PROC-1 的表还没建时，读取接口的起草信息按 null（不出错），起草接口回 500「起草没有成功，请稍后再试」。
- 网页上的真编号与真年份也进不了正文（只有联邦数据的能进），它们在缺口句里（未核实），人在申请卡里核对后自己补。
- 「像市级机关」是英法文关键词近似；城市名本身（如「Toronto Transit Commission」）认不出。
- 生产上 `PROCUREMENT_RECORDS_SCHEMA_READY` 的现值**未核实**；验收 12 要先开它，且 PROC-1 迁移已跑。
- 浏览器里点按钮、对话框、下拉、跳转都没跑过，只做了服务端静态渲染与隔离库接口测试（**未核实**）。
- 读起草信息出错时接口回 500，这条只在函数层验证了（`withRecordsRequests` 的 strict）；接口层没法在隔离库里造出读错。
- 与 TREE-6 合并：已变基到 TREE-6 合并后的 main（先在 TREE-6 的 PR 头 `abca8cb8` 上解了冲突，TREE-6 合并后只重放本 change 的提交）；`view.ts`、`research-tree-card.tsx`、读取路由三处有改动，都集中、标了 TREE-7。

## 9. 回退办法

revert 本 PR（无迁移）：接口、读取接口的新字段、卡片按钮与对话框一起去掉。已建的申请卡草稿是 PROC-1 自己的数据，留着无害，在 PROC-1 的申请台账里照常可见、可归档。只想先关掉：关 `PROCUREMENT_RECORDS_SCHEMA_READY`（PROC-1 也一起关）或调研树开关。
