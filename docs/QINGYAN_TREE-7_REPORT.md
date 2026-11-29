# TREE-7 报告 — 查不到金额就去申请公开（`research-records-request-draft`）

PR：（开 PR 后填）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-7」与「不确定处」第 9 条。四件套：`openspec/changes/research-records-request-draft/`（新能力 `tender/research-records-request` 10 条 Requirement；不改别的能力）。只在两个开关都开时出现：调研树开关 `TENDER_RESEARCH_TREE_ENABLED` 与采购记录申请的 `PROCUREMENT_RECORDS_SCHEMA_READY`；**任一个关着时情报页签、读取接口的既有字段与今天一样**（读取接口每支多一项 `recordsRequest: null`；PROC-1 关时对它的表零查询）。

经过三轮修改：
1. **设计更正**（`950a18d5`）：原稿写「往期同标与补查两支」，第二波甲 `research_wave2_full` 其实是「同类项目（补查）」，找的是别家的合同——只看往期同标一支，接口只收 `research_prior_awards`。
2. **协调方看过第一版报告后的决定**（`b3b2aa05`）：往期标名是标题的不进编号；spec「只建草稿」按 PROC-1 第一次补默认规则的实情改写。
3. **七个维度审查之后**（`01d8255b`）：定了总原则「**只有可信来源能替换 PROC-1 正文里的方括号**」（④ 阻断项），并按 ①②③⑤⑥⑦ 的意见改辖区、触发、去重、接口与卡片。下面写的都是改完之后的样子。

## 1. 做了什么

- **触发**（纯函数 `records-request.ts`，不调模型）：只看往期同标一支。没被人工剔除、核对状态不是「被拒」的记录，「有中标方、没有**算数的**合同额」或「有上一期招标的编号或标名、或合同编号，既没有中标方也没有算数的合同额」，算触发。核对状态是 被拒 / 未能核对 / 未核对 / 人工剔除 的合同额不算数（网页上写个假金额压不住按钮）。核对没跑完（在查）也可以出现。
- **预填只用可信来源**（项目自己的字段与联邦合同公开数据）：
  - 采购方只取项目的 `clientOrganization`，没有再取联邦数据记录的；网页上的采购方不进正文（PROC-1 正文保留 `[INSTITUTION]`），只进缺口句「网页上的采购方：〈…〉（未核实）」，另补「资料持有机关未核实（请在申请卡里填上持有往期合同记录的机关）」。
  - 编号：联邦数据的合同编号照收；网页上的往期标名只收严格白名单（`^[A-Za-z0-9][A-Za-z0-9._/#-]{3,39}$`、含数字、含字母或分隔符，排除 Lot / Phase / Q1–Q4 / FY / N/A / No 开头），按 PROC-1 的 `normalizeInstrumentNumber` 归一去重、最多 5 个；不收的写进缺口句「往期招标：〈…〉」。
  - 起止日期只看「今年（多伦多）往前 10 年到今年」，结束日期不晚于今天；范围外的年份写进缺口句。
  - 标题「往期合同资料：〈项目名〉」（含汉字，PROC-1 正文保留 `[PROJECT TITLE]`，就绪闸拦着人补上一期的标名）；用途「核对本采购方上一期合同的中标金额（来自调研树「往期同标」）」；缺口句「2021 年中标方 Acme：没查到金额 / 金额没核实」「编号〈…〉：知道有上一期合同、没查到结果」。外来文字里的 `[ ] < >` 一律换成全角。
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
  - 往期同标一行折叠着也写「· 可申请公开」/「· 已起草申请」；建过的始终显示「已起草，去看申请卡」。
  - 「起草资料申请」只给能改项目、能起草的人，组织观察者和只读的人看不到。
  - 点了开小对话框：列出标题、采购方、编号、起止日期，「要问的：」逐条列缺口句；辖区是下拉，认不出时没有默认值、不选不能点；需要时出市级机关提醒；写明「只建草稿，不会提交；建好后打开申请卡，由你按申请卡上的步骤提交」。
  - 点了显示「正在起草…」，成功后直接跳到申请卡（只认本站申请卡地址）。
  - 只读提示句补了「起草资料申请」。

## 2. 改了哪些文件

- **新增**：
  - `src/lib/tender-research-tree/records-request.ts`（纯函数）、`src/lib/tender-research-tree/records-request-draft.ts`（读起草信息与建草稿，读库）、`src/app/api/projects/[id]/research-tree/records-request/route.ts`；
  - 测试 `src/lib/tender-research-tree/__tests__/{research-records-request-pure.test.ts, research-records-request-db.isolated.test.ts}`，两个都进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`，DB 测试无隔离库时自动跳过。
- **修改**（只做加法，改动处标了「TREE-7」）：
  - `src/lib/tender-research-tree/view.ts`：`loadResearchTreeView` 多一个可选参数 `{orgRole, strict}`，strict 时核对视图与每支一行读不出来原样抛出；每支一行算完之后加 `withRecordsRequests`。
  - `src/app/api/projects/[id]/research-tree/route.ts`：GET 传 `access.orgRole`，一行；POST 与动作清单不动。
  - `src/components/tender-intel/research-tree-card.tsx`：文字单独一份 `RECORDS_REQUEST_CARD_TEXT`；新增 `RecordsRequestDialog`、`RecordsRequestLine`、一行上的小字、`TreeActions.onRecordsRequest`、卡片里的对话框状态与提交；只读提示句加「起草资料申请」。
  - 卡片测试。
- **四件套**：`proposal.md`、`design.md`（Context、D1–D4、Risks 改写成实情）、`specs/tender/research-records-request/spec.md`（10 条 Requirement）、`tasks.md`（1–4、7 打勾）。
- **没动**：`src/lib/procurement-records/**`、`src/app/api/procurement/**`、`src/components/procurement-records/**`（只调用 `createRequestDraft`、`buildRequestContext`（测试里）、`isProcurementSchemaReady`、`requireProcurementOrg`、`normalizeInstrumentNumber`、`normalizeInstitutionKey`、`institutionDisplayName`、`JURISDICTIONS` / `JURISDICTION_LABELS`）；也没动 `prisma/**`、`vercel.json`、任务运行时、读网页层、`openspec/config.yaml`、`openspec/specs/**`。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-records-request-pure.test.ts` | 两种触发（含只有标名）；没核实的金额不算有（未核对 / 未能核对仍触发，五种核对过的不触发）；剔除、被拒、什么都没有不触发；同类项目三支、条款、核对不触发；记录 → 候选；编号白名单表（协调方列的 17 个对抗串与另 9 个都不收，5 个收；联邦数据照收）；不收的进缺口句；编号上限与先后；只有标题仍触发；采购方只用项目或联邦数据、两个都有取项目的（对抗：邮箱、扩大请求、`[INSTITUTION]`、`<img>` 都不进正文、换全角）；年份窗口（近 10 年、今年夹到今天、范围外写缺口、按今天算）；标题、用途、缺口句全角；辖区推断表 39 行（联邦数据、机关、网页联邦域名、六省九个域名、各种冲突、所在地写法、认不出）与说明句；网页采购方不拿来认辖区；市级机关表（10 个像、5 个不像）与提醒；建草稿时用人选的辖区；规格「预填」一例；没有我方报价；确定性；去重键；纯函数只引四个模块 | 173 |
| `research-records-request-db.isolated.test.ts` | 在查时的起草信息（三条触发、没核实的金额、标题、市级机关）与 `canDraft`；PROC-1 没就绪 409、读取全为 null、建草稿函数自己也拒绝；调研树开关关 / 不设 / 名单外 404；只读 403；组织观察者 `canDraft` 为假、403 换句子；不在组织 403 原样转（都整库不变）；坏请求体、缺 jobId、同类项目 / 补查、辖区不是枚举 400；别的树 404；核对过的金额 409、被拒 409、未能核对仍触发；错误只有固定中文句；组织里第一张草稿：整库只多默认规则（条数等于 PROC-1 默认规则数）与三行一条审计，草稿字段（标题「往期合同资料」、去重键按项目、用途与缺口句、市级机关提醒），正文保留 `[PROJECT TITLE]`、就绪闸有 `BODY_PLACEHOLDER`；事件一条、审计一条；每个项目一张：再点、重查树、重查往期同标停在中途、整棵重查之后都是同一张，旧树 404，新树没触发也显示已建；剔除后 409；网页采购方 + 「Phase 2」+ 认不出辖区：没选 400，选了安省 201，正文保留 `[INSTITUTION]` / `[CONTRACT NUMBER]`、网页原文一个字没进正文，缺口句全角，就绪闸有 `RECIPIENT_MISSING`；联邦模板：标题与日期留方括号、往期标名是标题仍触发、并发两次一张、之后的草稿只多三行一条审计、就绪闸 `DATE_RANGE_MISSING`；读起草信息出错时读取按 null、strict 抛出 | 79 |
| `research-tree-card.test.tsx`（既有，TREE-7 加 30 条） | 按钮只在往期同标、能改项目且能起草；一行上的「· 可申请公开」「· 已起草申请」；只读、观察者、没给、旧结果没有按钮；建过的链接始终在（没触发也在）；地址不对按号拼；忙时「正在起草…」；对话框列出标题、采购方、编号、起止日期、要问的，说明句，外来文字纯文本，辖区下拉默认推断值，认不出时不选不能点、明确选「其他」可以点，统一「其他」，市级机关提醒的条件与文字与服务端一致，点了以后不能改辖区，没有的写「留空」；跳转只认本站；只读提示；没有内部说法 | 101（原 71） |

既有测试照旧全过（本轮跑过）：
- `research-trunk-view-pure` 70、`research-trunk-view-db` 69、`research-verify-db` 33；
- `research-branches-pure` 220、`research-branches-db` 15、`research-tree-start-db` 25、`research-tree-pure` 161；
- `tree4-research-verify` 68、`research-clauses-card` 25、`project-routes-guard` 98。

`web-reader-pure` 有 1 条失败，点名的是 TREE-5 的 `start.ts` 与 `research-trunk-view-db.isolated.test.ts`，本次都没动。协调方已在 `tree5-fix` 的 `e4b7bc2a` 修了。本次新加的文件都没引 web-reader。

## 4. 门禁

（全量门禁由协调方在新库上跑，结果补在这里。）

本次实现者跑过：
- `npm run typecheck` 通过（flock 里）；
- 改动文件 `npx eslint` 无错；
- `bash scripts/check-test-registry.sh` 通过（732）；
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

## 5. 多维审查

（由协调方填。）

## 6. 对既有测试的修改

- `src/components/tender-intel/__tests__/research-tree-card.test.tsx`：只加不改。加了 import 和「起草资料申请（TREE-7）」一节 30 条，原有 71 条一字未改。原有的「只能看的人：写明谁可以操作」用的是常量，只读提示句改了以后照样过。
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

- **已知限制**：辖区仍可能选错（design Risks 已改写）。项目所在地只是推断，PROC-1 别名表只认得几个机关。安省、萨省的市级机关有提醒，但 PROC-1 按辖区套模板时可能套成省级法，要人在申请卡里核对。对话框在点之前列出推断的辖区和依据。
- **已知限制**：就绪开关开着但 PROC-1 的表还没建时，读取接口的起草信息按 null（不出错），起草接口回 500「起草没有成功，请稍后再试」。
- 严格白名单会漏掉写法特别的真编号（例如带空格的）；它们进缺口句，人在申请卡里补。
- 「像市级机关」是英法文关键词近似；城市名本身（如「Toronto Transit Commission」）认不出。
- 生产上 `PROCUREMENT_RECORDS_SCHEMA_READY` 的现值**未核实**；验收 12 要先开它，且 PROC-1 迁移已跑。
- 浏览器里点按钮、对话框、下拉、跳转都没跑过，只做了服务端静态渲染与隔离库接口测试（**未核实**）。
- 读起草信息出错时接口回 500，这条只在函数层验证了（`withRecordsRequests` 的 strict）；接口层没法在隔离库里造出读错。
- 与 TREE-6 合并：`view.ts`、`research-tree-card.tsx`、读取路由三处有改动，都集中、标了 TREE-7。

## 9. 回退办法

revert 本 PR（无迁移）：接口、读取接口的新字段、卡片按钮与对话框一起去掉。已建的申请卡草稿是 PROC-1 自己的数据，留着无害，在 PROC-1 的申请台账里照常可见、可归档。只想先关掉：关 `PROCUREMENT_RECORDS_SCHEMA_READY`（PROC-1 也一起关）或调研树开关。
