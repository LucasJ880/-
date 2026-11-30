# FIX-19 报告：系统生成的文件不进招标文件包

> **白话说明（合并后谁会发现什么变了）**：
> - 「一键生成文档」生成的文件（分析师备忘录、内部项目分析、询价单、任务单、RFI 清单、投标起草，以及以前生成的国内供应商简报）、客户报价 PDF、报价工具导入的供应商报价、投标准备清单，从此都不进招标分析，也不会再被当成「主文件」。
> - 只上传了招标文件的项目，合并后分析、覆盖清单「上传 N · 纳入分析 M」、工作台「项目摘要」与「30 秒看懂项目」都和以前一样。
> - 「分析之后又生成了一份文件」的项目，工作台「项目摘要」不再误报「文件有更新，摘要可能过期」。
> - 外部系统建项带来的 PDF 链接（青砚读不到它的内容）不再让「分析投标文件」「重新分析」整次失败：项目里另有上传的招标文件时照常分析、只读上传的那几份，链接不出现在覆盖清单里；只有外部链接的项目会提示先上传招标文件。链接里的文件要分析，请下载后上传到「项目文件」。
> - 有投标准备清单的项目，agent「标书分析」不再误判「文件包不完整」；外部系统建项的项目照旧提示不完整（链接里的文件确实没读到）。
> - 已经把生成文件纳入进去的旧分析不会自动改写。打开时，分析面板文件清单里那一行标「不是上传的招标文件（重新分析后不再纳入）」（琥珀色）；工作台「项目摘要」可能显示「文件有更新，摘要可能过期」、「30 秒看懂项目」显示「招标文件有更新，建议重新分析」——其实招标文件没变，是旧分析多读了生成文件。按 §9 重新分析后这些提示消失。
>   - 例外：项目里一份能纳入分析的文件都没有（只有生成文件或外部链接）时，旧分析**不显示**过期提示（过期判断在文件包为空时不触发）。这类项目只能靠合并后核对第 3 段的名单与 §9 第 2 步第 3 条找回。
> - 没有开关，合并即在生产生效。

| 项 | 值 |
|---|---|
| change | `tender-package-exclude-generated`（新能力 `tender/analysis-package-inputs`，9 条要求、27 个场景） |
| TASKFLOW | FIX-19（「Phase F（续）— 情报串联」表末尾新增一行，状态 `[x]`（#610 合并、#618 归档后）），另登记 11 条「编号待定」后续任务（多维审查后加了 3 条） |
| 来源 | 2026-11-22 生产实测，项目「12-3」：生成的「China Supplier Sourcing Brief v1」被当成招标文件包的「主文件」纳入分析 |
| GATE | 1（判定口径）= **白名单 + 旧数据兜底**（协调会话 2026-11-29 按推荐定，Lucas 授权「按照你的推荐来做」；取代 2026-11-22 定的纯白名单）；2（生产只读核对）= **不再是合并前提，改为合并后跑一次**（同上）；3 = A 人逐个点「重新分析」；4 = A 报价导入不进包；5 = A 外部链接不进包（3–5 为 Lucas 2026-11-22 授权按推荐定） |
| 分支 | `claude/zen-turing-azudvx-fix19`。四件套在 `58ff6dac`；开工时合入 main `6caa3a99`（合并提交 `83995a83`，没有冲突）；写完后 main 前进到 `a0b13e53`（FIX-20、CHAIN-2e、TREE-4），再合入一次（`c955f9c6`，没有冲突），相关测试与门禁在它上面重跑（§5.5）；多维审查修订前又合入 `75445b29`（FIX-26 主体 #588 与几个归档，`3d2c3449`，没有冲突），修订后的门禁与全量在它上面跑（§5.6）；挑错复核前协调会话又合入 `8566742c`（BIDPAGE-2 归档 #613，`04c5a44b`，复核快照），第二轮修订与门禁在它上面做（§5.7）；合并前协调会话第五次合入 main `5c9fc938`（TREE-5 #615 及其归档 #616，`519e6de5`，没有冲突），门禁与全量在它上面重跑（§5.8） |
| PR | #610（2026-11-30 合并，合并提交 `51da1df7`）；archive `2026-11-30-tender-package-exclude-generated`（归档小 PR #618；归档后主规格 174 / 174） |

## 1. 开工前复核

**合入 main**：`git fetch && git merge origin/main`（`6caa3a99`，落后 546 个提交），没有冲突；写完后再合入 `a0b13e53`，也没有冲突。`openspec/config.yaml`、`openspec/specs/**`、`prisma/`、`package*.json` 都取 main 的，本分支没有改它们。

第二次合入改了四件套引用的 `tender-workforce/tools.ts`（校验输入 `:552-572`、页级解析 `:574-652`）、`trigger-service.ts`（`:134-145`、`:155-172`）、`v1/projects/route.ts`（建项写文件 `:212-222`，写入的字段没变）、`scripts/test-all.sh`（`:637`），四件套与本报告已按 `a0b13e53` 更正。

**四件套的行号按 main 重新核对**（脚本列出四件套里的 120 个 `文件:行号`，逐个看目标行）。对不上的以代码为准改了四件套，主要几处：

| 四件套原写 | main `6caa3a99` 上实际 | 原因 |
|---|---|---|
| `generate-docs.ts:445-530`、`:516-528`、`:470`、`:499`、`:524-525`、8 种标题 `:36-45` | 落库 `:432-481`、写 `ProjectDocument` `:467-479`、存储路径 `:425`、标题 `:389`、来源 `:475-476`、5 种标题 `:27-33` + 询价单标题 `sheet-download.ts:47-49` | RFQ-PDF-1 重写了生成落库，停用了国内供应商简报与技术确认表（`pdf-doc-types.ts:18-25`），新增供应商询价单 |
| `china-supplier-brief-panel.tsx:29,53` | 文件已删 | RFQ-PDF-1 |
| `org-award-intel-slots.tsx:415` | `:421` | |
| `tools.ts:501-521`、`:530-557` | 校验输入 `:552-572`、页级解析 `:574-652` | |
| `process-next/route.ts:105-124`、`:166,206,225`、`:50-58` | `:111-120`、`:172,212,231`、`:51-59` | FIX-17 |
| `store.ts:30`、`workspace-view.ts:78` | `:42`、`:82` | CHAIN-3d |
| `gather.ts:199` | `:201` | |
| `extract.ts:45-62`、`clarifications.ts:37-50` | `:37-60`、`:30-50` | |
| `test-all.sh:620` | `:634` | |
| `project-file-manager.tsx:643`（「外部链接」分组标题） | 分组标题 `:611`，`:643` 是外链判定 | |

其余（`package.ts`、`package-ready.ts`、`package-coverage.ts`、`package-input.ts`、`intelligence-extractor.ts`、`pipeline.ts`、`reply-resolution.ts`、`runs/[runId]/route.ts`、`files/route.ts`、`enqueue-package.ts`、`executive-brief.ts`、`bid-fit/route.ts`、`match.ts`、Muse `router.ts`）与四件套一致。

**开工前基线**（合入后、改代码前）：

| 测试 | 通过 / 失败 |
|---|---|
| `package-ready.test.ts` | 15 / 0 |
| `package-coverage.test.ts` | 62 / 0 |
| `package-fingerprint.test.ts` | 28 / 0 |
| `obs-p4-page-limit.test.ts` | 13 / 0 |
| `input-completeness.test.ts` | 12 / 0 |
| `memo-v2.test.ts` | 16 / 0 |
| `files-route-guard.test.ts`（FIX-17） | 17 / 0 |
| `project-routes-guard.test.ts`（FIX-21） | 98 / 0 |
| `t1b-integration.test.ts`（隔离库 `qy_iso_fix19`） | 40 / 0 |

## 2. 做了什么

| 文件 | 改动 |
|---|---|
| `src/lib/files/document-source.ts`（新） | 纯函数与常量，不连库、不联网：`USER_UPLOAD_SOURCE = "upload"`、`isTenderPackageDocument({ source, blobUrl, url, contentHash })`（规则见 §3）、`isContentlessExternalLink(doc)`（没有存储内容的外部链接，给 agent 技能区分系统文件与外部链接用，多维审查 C1）。旧默认值 `external_link` 与两个系统目录是模块内常量 |
| `src/app/api/projects/[id]/files/route.ts` | 上传写 `source: USER_UPLOAD_SOURCE`（原字面量） |
| `src/lib/tender-auto-analysis/package.ts` | 选包查询多选 `url`、`source`；循环第一步按 `isTenderPackageDocument(row)` 跳过，在类型判断与读存储补写指纹之前；强制纳入指向判定不认的文件时抛 `ForcedDocumentNotInPackageError`（「不是上传的招标文件，不能强制纳入招标文件包」，多维审查 T4） |
| `src/lib/tender-auto-analysis/package-ready.ts` | `ReadinessRow` 的 `hasBlob` 换成 `source` / `blobUrl` / `url`；候选先按判定过滤；取数多选 `url`、`source` |
| `src/lib/tender-auto-analysis/package-coverage.ts` | 「上传 N」改用同一判定（纯函数调用没给来源按上传算）；`CoverageRow` 多可选的 `blobUrl` / `url` / `contentHash`，取数多选 `blobUrl`、`url` |
| `src/lib/tender-understanding/package-input.ts` | 去掉 `SYSTEM_SOURCES`。系统生成的文件排除、原因 `SYSTEM_GENERATED`；没有存储内容的外部链接按「没有正文」走原来的判定（原因照旧是 `NON_TENDER` / `PARSE_PENDING` 等、一定不纳入，多维审查 C1）；完整性判定的相关文档与补遗只去掉 `SYSTEM_GENERATED` 的项；`InventoryDocument` 多可选的 `blobUrl` / `url` |
| `src/lib/tender-understanding/load-package.ts` | agent 技能取数多选 `blobUrl`、`url` |
| `src/lib/files/intelligence-extractor.ts` | 项目情报：先取 `parseStatus = done` 的候选四列、按判定过滤、取前 10 个 id，再按 id 取正文（原来 `source ≠ ai_checklist` + `take: 10`） |
| `src/lib/tender-analyst-memo/v2/pipeline.ts` | 备忘录语料：文件多选四列、按判定过滤后再取页面 |
| `src/lib/tender-auto-analysis/reply-resolution.ts` | `source: USER_UPLOAD_SOURCE`（原字面量，语义不变） |
| `src/lib/tender-auto-analysis/display-labels.ts` | 新增 `NOT_TENDER_PACKAGE_ROLE_LABEL` 与 `packageDocumentRoleLabel(role, origin)`（从分析详情接口挪来的 7 种标签 + 判定不认的文件的新标签） |
| `src/app/api/projects/[id]/tender-analysis/runs/[runId]/route.ts` | 文档查询多选来源四列（只用来判标签）；`roleLabel` 改用共享函数；响应的 `documents` 每项仍只有五个键 |
| `src/components/tender-analysis/analysis-panel.tsx` | 带新标签的那一行改成与「未纳入」行相同的琥珀色（新、旧两种文件列表各一处，多维审查 U14） |
| `src/lib/tender-auto-analysis/enqueue-outcome.ts` | 「重新分析当前投标文件包」遇到空文件包，提示改为「没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。」（常量 `REANALYZE_NO_PACKAGE_MESSAGE`；多维审查 U8，挑错复核 A1 后改成不预设「还没有」） |
| `src/lib/agent/skills/tender-analysis.ts` | 没有可分析文件、判定为完整时的回复改为「未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）」（多维审查 U9，挑错复核 A1 后改成不预设没上传） |
| 测试 | 新增 `document-source.test.ts`（61 项，进 CI 子集）、`package-source-db.isolated.test.ts`（48 项，隔离库 + HTTP，含项目情报 / 备忘录交给模型的内容与 `prod-check.sql` 的输出）；扩 `package-ready`（+6）、`package-coverage`（+3）、`input-completeness`（+6 组）、`enqueue-outcome`（+1）、`t1b-integration`（+3，夹具补 `source: "upload"`、加一份生成简报） |
| 注册 | `scripts/test-all.sh` 两行（FIX-21 之后）；`scripts/test-ci-unit.sh` 一行（`files/__tests__` 那段之后） |
| 文档 | 四件套按 GATE 新口径、多维审查与 main 行号修订；`docs/acceptance/fix-19/prod-check.sql`：不再是合并前提；每行第一列是段号；第 2、3 条与判定函数同口径（空串 / 空白、兜底行算上传），不输出文件标题原文（多维审查 S2 / S3）；TASKFLOW 新增 FIX-19 一行与 11 条后续，「FIX-21 后续 1」的 `intelligence-extractor.ts:346-369` 改为 `:357-380`（本 change 在它前面加了 11 行） |

### 2.1 写入 `ProjectDocument` 的入口：来源值与存储目录核对表

在 main `6caa3a99` 上逐个核对，合入 `a0b13e53` 后再核对一次（`v1/projects/route.ts` 只换了系统用户邮箱的常量，写文件的字段没变）；历史一栏用 `git log --all`（本仓库的其它分支引用带着完整历史，能追到根提交 `dbca99b1`，2026-03-18）。`git log --all -G 'projectDocument\.(create|createMany|upsert)\(' -- src` 碰过写入行的非测试文件恰好就是这 6 个，没有已删除的写入方。版本数按 `git log --all --format=%h -- <文件>` 数（截至合入 `75445b29`，不跟改名；`--follow` 会多出几个，如 `generate-docs.ts` 为 61），逐个版本取出文件内容核对来源值（多维审查 C6 / P8：第一轮写的 generate-docs「59 个版本」是 grep 命中次数，不是版本数，已更正为 56）。

| 入口 | 位置 | `source` | 存储地址 | 内容指纹 | 历史版本 | 判定结果 |
|---|---|---|---|---|---|---|
| 项目文件上传（文件抽屉、建项文件夹导入） | `files/route.ts:164-176` | `"upload"` | `projects/<pid>/<时间>_<文件名>` 的代理地址（`:158`） | 上传后入队时写（`enqueue.ts:49-52`） | 51 个版本全是 `"upload"`（含本分支改为常量的那一个），从建接口的 `839a57e4`（2026-04-01）起 | 进（白名单） |
| 一键生成与其它生成入口 | `generate-docs.ts:467-479` | `"generated"` | `projects/<pid>/generated/…`（`:425`） | 不写 | 56 个版本全是 `"generated"`；每个版本的存储路径都在 `generated/` 下 | 不进 |
| 投标准备清单 | `checklist/route.ts:58-71` | `"ai_checklist"` | 没有；`url` 为 `internal://bid-checklist` | 不写 | 40 个版本里 39 个写 `"ai_checklist"`；最早那个（`432ffb74`，2026-03-28）还不写这张表 | 不进 |
| 客户报价 PDF | `quotation-pdf.ts:84` | `"generated_customer_quotation"` | `projects/<pid>/generated/customer-quotation-…`（`:75`） | 不写 | 37 个版本全是这个值，路径都在 `generated/` 下 | 不进 |
| 报价工具导入 | `import-service.ts:137-140` | `"quote_import"` | `projects/<pid>/quote-imports/<quoteId>/…`（`:137`） | 写 | 41 个版本全是 `"quote_import"`，路径都在 `quote-imports/` 下 | 不进 |
| 外部系统建项（BidToGo） | `v1/projects/route.ts:212-222` | 不写 → 默认 `"external_link"` | 不写 `blobUrl`；`url` 为外部链接 | 不写 | 45 个版本，从 `665bcbec`（2026-03-22）起一直不写来源、存储地址与指纹 | 不进（没有存储内容） |

- `source` 与 `blobUrl` 两列是同一个提交 `839a57e4`（2026-04-01）加进来的，上传接口在同一个提交里就写 `"upload"`；之前只有外部系统建项写这张表，那些行没有存储地址。
- 所以按代码历史，生产上不该有被兜底规则纳入的行（生产只读核对第 2 条预期 0 行）。兜底是给手工修数、脚本这类代码之外写进来的行留的余地。
- 邮件 / 询价回信附件、知识库、Muse 通道、交接都不写这张表；`scripts/` 下的手工 e2e 写，但只连隔离库。

### 2.2 agent「标书分析」技能完整性判定：改前 / 改后

同一组文件：上传 RFP（有正文）+ 被页级解析过的生成简报「China Supplier Sourcing Brief v1」+ 被解析过、正文含单价的报价导入表 + 投标准备清单（`input-completeness.test.ts` 第一组 FIX-19 用例）。

| | 改前 | 改后 |
|---|---|---|
| 结论 | `TENDER_PACKAGE_INCOMPLETE` | `TENDER_PACKAGE_COMPLETE` |
| 总文件 / 相关文档 / 纳入 / 排除 | 4 / 4 / 3 / 1 | 4 / 1 / 1 / 3 |
| 原因 | 「相关文档 4 份中仅 3 份纳入分析」 | 无 |
| 纳入分析的文件 | RFP、生成简报、报价导入表 | RFP |

隔离库第 1 组（真实取数，9 份文件）：改前纳入 3 份、相关文档 4，标 `SYSTEM_GENERATED` 的只有投标准备清单 1 份，结论「不完整」；改后只纳入两份上传，6 份系统文件标 `SYSTEM_GENERATED`，外部链接「Tender Notice.pdf」照旧是 `NON_TENDER`，结论完整、相关文档 2。

外部系统建项的项目（多维审查 C1）：上传 RFP + 两份待解析的外部链接 PDF（「Tender Notice.pdf」「Addendum No. 2.pdf」）改前改后都是「不完整」、补遗覆盖率 0；只有外部链接时也都是「不完整」。第一轮实现把外部链接也标成 `SYSTEM_GENERATED`，这两种项目会被误判「完整」，本轮改回。

## 3. 口径为什么这样定

**规则**（`isTenderPackageDocument`）：
1. 来源恰好是 `"upload"` → 进，不看别的。
2. 来源没有值（`null`）或恰好是 `"external_link"`，有存储内容（`blobUrl` 或 `contentHash` 不为空白），且存储地址（`blobUrl`，没有时取 `url`）里没有 `/generated/`、`/quote-imports/` → 进（旧数据兜底）。
3. 其余一律不进：四种系统来源，以及任何别的来源值（`""`、`"Upload"`、`"EXTERNAL_LINK"` 都算别的）。

**为什么不是纯白名单**：原 GATE 要等生产只读核对第 2 条确认「没有落成 `external_link` 的旧真上传」才合并，查询交出去一周拿不到结果。把第 2 条的条件直接写进判定：
- 旧的真上传若落成了 `external_link`，正是被兜底纳入的那类，不会漏；
- 生成文件、客户报价、报价导入、投标准备清单都有明确的来源值（§2.1），而且前三类都存在系统目录下；真正的外部链接没有存储内容——兜底不会把它们放进来。

**为什么不是纯黑名单**：新入口忘了加黑名单，就会把系统文字当证据，重演 12-3；外部链接也要另想办法。

**新入口的防线**：`document-source.test.ts` 把 6 个写入方写成断言，新增写入方会让 CI 失败，逼它先定来源值；新入口不写来源、又把文件存在系统目录外的，会被兜底纳入——这是兜底的代价，靠这条断言兜住。

**口径在各处是否一致**：

| 位置 | 用的判定 | 说明 |
|---|---|---|
| 选包（含一键分析、分析投标文件、重新分析、自动入队、工作台「项目摘要」与「30 秒看懂项目」判过期用的当前指纹） | `isTenderPackageDocument` | |
| 就绪判断 | 同上 | |
| 覆盖清单「上传 N」 | 同上 | 来源为 upload 与系统来源的计数不变；兜底纳入的旧行从「进包却不计」变为计入，与选包一致 |
| agent 技能清单与完整性、项目情报、备忘录语料 | 同上 | agent 技能里系统文件标 `SYSTEM_GENERATED`、不计入完整性；没有内容的外部链接照旧给原因、照旧计入（外部系统建项的项目仍提示不完整） |
| 调研树条款员取招标页（`tender-research-tree/deps.ts:342-367` → `clauses-run.ts:111,125-146`） | 同上（经 agent 技能的文件包） | 不改代码，跟着变：不再读生成文件、客户报价与报价导入的页面；已归档的 `tender/research-branches` 规格「与一键分析同一口径」由此成立（多维审查 C2 / S4） |
| 旧分析的角色标签 | 同上 | 兜底纳入的旧上传照旧标签 |
| 业主回复匹配 | 只认 `source = "upload"`（常量） | 候选是「提问之后新上传的文件」，兜底针对的是旧行，不需要；语义与改动前相同 |
| 文件抽屉的「上传」分组 | 只认 `source === "upload"`（不改） | 只是显示。按代码历史预期没有兜底行；若有，它在分析面板计入「上传 N」、在抽屉显示在「外部链接」下。按来源重新分组已登记为后续 3 |

## 4. 与四件套不一致的地方（都已同步改了四件套）

- **口径**：四件套原写纯白名单 + 「第 2 条为 0 之前不合并」。按协调会话 2026-11-29 的决定改为白名单 + 旧数据兜底，生产只读核对改为合并后跑。proposal、design（D1、「生产只读核对」「留给 GATE」「Risks」「Migration Plan」）、tasks、规格增量、`prod-check.sql` 注释都改了。
- **判定函数**：原计划 `isUserUploadedSource(source)`；改为 `isTenderPackageDocument({ source, blobUrl, url, contentHash })`，没有再建只看来源的那个（没有调用方需要，见 design D2）。
- **`ReadinessRow`**：原计划加必填 `source`；兜底要存储地址本身，改为把 `hasBlob` 换成 `source` / `blobUrl` / `url`（design D3）。`package-ready.test.ts` 辅助函数跟着改，两处原用例的写法改了、断言不变。
- **`load-package.ts`**：原列为不改；兜底要存储地址与文件链接，多选两列（design D5）。
- **项目情报**：原计划改 `where: { source: "upload" }`；兜底不宜写成 Prisma 条件（可空列 `NOT contains` 的三值逻辑），改为先取候选在代码里过滤、再取前 10 份（design D2、D3）。
- **隔离库测试**：在原计划之外加了旧数据兜底一组、只有系统文件一组、经真实路由处理函数读分析详情、工作台「项目摘要」过期 / 不过期、agent 技能取数、入队后交给分析器的页面不含「我方报价」。
- **`t1b-integration`**：夹具补 `source: "upload"` 的理由从「白名单会排除它们」改为「不补也会被兜底纳入，补上是为了不靠兜底」。
- **相邻 change 的要求**：FIX-18 / FIX-22 / BIDPAGE 夹具写 `source: "upload"` 照旧；理由补一句「没写来源但有存储地址或指纹的仍会被兜底纳入」。
- **本机手工截图**：原 tasks 5.1 要截图；本机没有可登录的前端会话与 PDF 渲染环境，由隔离库第 1 组覆盖（§6）。
- **规格**：9 条要求（原 8 条，「系统生成的文件不进文件包」从第一条拆出来，以免正文超 500 字；加了兜底两个场景、真值表场景、真实路由的场景），多维审查后 25 个场景，每条正文 146–301 字。
- **多维审查后**（§12）：外部链接在 agent 技能里不再标 `SYSTEM_GENERATED`；调研树条款员写进读取方；重新分析与 agent 技能两处提示改白话；分析面板新标签那一行琥珀色；强制纳入非包文件的报错；`prod-check.sql` 第 2、3 条改写；这些都同步改了四件套。

## 5. 验证

### 5.1 新测试改动前 / 改后

改动前 = 测试写好、代码没改（合入 main 后的 `83995a83` + 只有测试改动）；改后 = 本分支最终提交。

| 测试 | 改动前 | 改后 |
|---|---|---|
| `src/lib/files/__tests__/document-source.test.ts` | 模块不存在，退出码 1 | 53 过 0 失败 |
| `package-ready.test.ts` | 16 过 5 失败（4 条 FIX-19 新用例 + 1 条「缺 hash 但可回填 → 就绪」：字段改名 `hasBlob` → `blobUrl`，旧代码读不到 `hasBlob`） | 21 过 0 失败 |
| `package-coverage.test.ts` | 64 过 1 失败（兜底计入「上传」；混合来源一组在旧代码上也过，旧代码本来就不计系统来源） | 65 过 0 失败 |
| `input-completeness.test.ts` | 11 过，第一组 FIX-19 用例失败即停（「不完整，相关文档 4 份中仅 3 份纳入分析」） | 16 过 |
| `package-source-db.isolated.test.ts`（隔离库） | 4 过 22 失败 | 26 过 0 失败 |
| `t1b-integration.test.ts`（隔离库） | 40 过 3 失败（FIX-19 三条：清单 3 份、canonical run 3 份、旧流程入队 3 份） | 43 过 0 失败 |

隔离库测试在改动前失败的 22 项（摘要）：
- 选包把生成简报、内部项目分析、客户报价、报价导入、无指纹的生成文件（被读出、补写了指纹）都纳入；6 份被判为主文件，`classification_ambiguity: 6 documents classified as PRIMARY`；
- 带「缺指纹即失败」时报「投标 PDF 缺少内容指纹，无法安全入队」（外部链接）；旧流程入队因此 `missing_content_hash`；
- 就绪 `DOCUMENT_PROCESSING`（文件数 8）；指纹含系统文件；agent 技能纳入 3 份、相关文档 4，结论「不完整」；
- 兜底组：`/generated/` 下的 `external_link` 被补写指纹；覆盖「上传 0」；就绪 `DOCUMENT_PROCESSING`；
- 只有系统文件时就绪「已就绪」、入队新建了一份分析；
- 旧分析文件列表里生成简报标「主文件」；工作台「项目摘要」不显示过期。

改动前也通过的 4 项：覆盖「上传 2」（旧代码本来不计系统来源）、兜底夹具落库为 `external_link`、两份上传的标签、接口每项五个键。

### 5.2 既有测试（改动后）

| 测试 | 开工前 | 改后 |
|---|---|---|
| `package-fingerprint.test.ts` | 28 / 0 | 28 / 0 |
| `obs-p4-page-limit.test.ts` | 13 / 0 | 13 / 0 |
| `memo-v2.test.ts` | 16 / 0 | 16 / 0 |
| `files-route-guard.test.ts` | 17 / 0 | 17 / 0 |
| `project-routes-guard.test.ts` | 98 / 0 | 98 / 0 |

建 `ProjectDocument` 夹具、可能受影响的其它测试（本分支上跑过，全过）：`intel-bidpackage-access-db.isolated`（148）、`research-branches-db.isolated`（15）、`web-next-step-db.isolated`（103）、`page-parse-nul-db.isolated`（33）、`files-access-db.isolated`（60）、`quote-ops-contract`（75）、`collab-wiring`（97）、`corporate-memory t3-integration`（43）、`review-helpers`（19）。

### 5.3 门禁（第一次合入后的代码，实现提交 `10178ebe`；第二次合入后的重跑见 §5.5）

| 门禁 | 结果 |
|---|---|
| `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` | PASS（current errors=38，基线 53，无新增 fingerprint）；改动的 18 个文件 `npx eslint` 无输出 |
| `bash scripts/check-test-registry.sh` | OK（已注册 735 个；基线剩余 66 条，未改） |
| `bash scripts/test-runtime-architecture.sh` | PASS（9 过） |
| CI 子集 `npm run test:ci`（CI 环境变量，`env -u DATABASE_ENVIRONMENT`，库 `ci`） | 末行 `CI unit subset PASS`，全程 0 个 ✗；`document-source: 53 passed, 0 failed` 在其中 |
| `npx openspec validate tender-package-exclude-generated --strict` | valid |
| `npx openspec validate --specs --strict` | 167 过 0 失败 |
| 归档演练（仓库副本里 `openspec archive tender-package-exclude-generated --yes`） | 建出 `tender/analysis-package-inputs`（+9，带 Purpose），之后 `openspec validate --specs --strict` 168 过 0 失败 |
| `git diff origin/main -- prisma/ package.json package-lock.json vercel.json openspec/config.yaml openspec/specs .claude/launch.json` | 空 |
| `npm test`（全量，新库 `qy_full_fix19`） | 764/774 通过、10 失败，与既有失败清单逐条相同（§5.4） |

### 5.4 全量

`npm test < /dev/null`（`scripts/test-all.sh`，新建并迁移的隔离库 `qy_full_fix19`），只跑了一次：**764/774 通过，10 失败**。失败的 10 项与给定的基线逐条相同，没有新增；偶发的那几项（Supplier Intel S1 T20、网站询盘并发认领、CAL-1 日历观察 DB、FLOW-H1「下一步」DB、sanitize-html）这次都过了。

| 失败项 | 在基线里 |
|---|---|
| 来信观察 DB 端到端（MAIL-2） | 是 |
| Sunny 工艺单 签字→草稿→门禁→确认→导出 DB 端到端 | 是 |
| Phase3A-3 Approvals Smoke | 是 |
| Phase3A-4 Governance Smoke | 是 |
| Phase3A-4 Acceptance | 是 |
| Autopilot A2-P0 Isolated E2E | 是 |
| Phase3A-5 Overview Acceptance | 是 |
| T4 授标情报真实 Postgres 矩阵 | 是 |
| Quote Operations 客户报价 PDF 分页布局（Chromium） | 是 |
| 招标询价 自动起草第 1 轮 DB 端到端（RFQ-AUTO-2） | 是 |

全量里本 change 相关的几项：`document-source` 53 / 0、`FIX-19 package source DB` 26 / 0、`Tender T1B Workforce 集成` 43 / 0、`招标自动分析包就绪门` 21 / 0、`招标 package 覆盖率` 65 / 0、`招标输入完整性门` 16 过。

### 5.5 第二次合入 main（`a0b13e53`）后重跑

全量没有再跑（CPU 紧，按约定只跑一次；§5.4 是在第一次合入后的代码上跑的）。第二次合入带进来的是 FIX-20、CHAIN-2e、TREE-4，其中碰到本 change 相关文件的是 `tender-workforce/tools.ts`、`analysis-run-service.ts`、`trigger-service.ts`（FIX-20）与 `v1/projects/route.ts`（只换常量）。在 `c955f9c6` 上重跑：

| 项 | 结果 |
|---|---|
| `document-source` / `package-ready` / `package-coverage` / `package-fingerprint` / `obs-p4-page-limit` / `input-completeness` / `memo-v2` | 53 / 21 / 65 / 28 / 13 / 16 / 16 过，0 失败 |
| `files-route-guard` / `project-routes-guard` | 17 / 98 过 |
| `package-source-db.isolated`、`t1b-integration`（隔离库） | 26 / 43 过，0 失败 |
| FIX-20 新增的 `synthesis-degrade-db.isolated`、`job-failure-surfacing-db.isolated`、`job-failure-surfacing` | 55 / 21 / 57 过，0 失败 |
| `npm run typecheck` | 退出码 0 |
| `npm run test:ci`（CI 环境变量） | `CI unit subset PASS`，0 个 ✗ |
| `npm run lint:baseline`、`check-test-registry.sh`（已注册 741）、`test-runtime-architecture.sh` | 全 PASS |
| `openspec validate --specs --strict` / change `--strict` | 168 过 / valid |
| 归档演练 | `+ 9`，之后 `validate --specs --strict` 169 过 0 失败 |
| `git diff origin/main -- prisma/ package.json package-lock.json vercel.json openspec/config.yaml openspec/specs .claude/launch.json` | 空 |

### 5.6 多维审查修订（合入 main `75445b29` 后）

**新测试与新用例：改前 / 改后**（改前 = 本轮测试写好、代码没改，`3d2c3449` + 测试改动；改后 = 本轮修订后）

| 测试 | 改前 | 改后 |
|---|---|---|
| `document-source.test.ts` | 前 26 项过，第 1b 节起中断（`isContentlessExternalLink` 还不存在） | 61 / 0 |
| `enqueue-outcome.test.ts` | 43 过 1 失败（重新分析空文件包仍回「需 parse 完成且有内容指纹」） | 44 / 0 |
| `input-completeness.test.ts` | 前 12 项过，外部链接一组失败即停（外部链接被标 `SYSTEM_GENERATED`，不是 `NON_TENDER`） | 18 过 |
| `package-source-db.isolated.test.ts` | 37 过 11 失败 | 48 / 0 |
| `package-ready` / `package-coverage` / `t1b-integration` | 21 / 65 / 43 过（本轮只改注释与夹具字数） | 21 / 65 / 43 过 |

隔离库测试在改前失败的 11 项：强制纳入生成文件误报「缺少内容指纹」（1）；agent 技能把外部链接标 `SYSTEM_GENERATED`（3：第 1 组的系统文件集合多了外部链接、第 1 组外部链接本身、第 2 组外部链接）；重新分析空文件包的提示（1）；只有系统文件时技能回「无需分析」（1）；只有外部链接时技能被误判完整、回「未找到可分析的标书/招标文档，无需分析」（1）；`prod-check.sql` 第 2、3、4 段没有段号、读不出结果（3），输出里有 8 个夹具文件标题（1）。项目情报与备忘录的行为测试在改前也通过——那两处的过滤第一轮就是对的，本轮要证明的是测试能抓住改坏（见下）。

**测试变异复核**（在 `fix19impl-round2/mut/work` 副本里逐个打变异，跑 `document-source`、`package-source-db`、`package-coverage`、`input-completeness`，跑完还原；变异定义取自审查员的 `fix19rv-mut-tools/mutations.mjs`，P06 按本轮的新写法改写为 P06b）

| 变异 | 改了什么 | 抓住它的用例 |
|---|---|---|
| I01 | 项目情报先取 10 份再过滤 | 隔离库「先建 10 份生成文件再建 1 份上传，提示里仍有上传文件」「所有模型请求里都没有生成文件与报价导入的正文」；源码断言 |
| I02 | 算了过滤结果但正文查询不用它 | 同上两条行为用例；源码断言 |
| I04 | 过滤后又把系统文件拼回去 | 同上两条行为用例（源码断言抓不到，行为测试抓到） |
| M01 | 备忘录语料不过滤 | 隔离库「深读提示里没有生成文件、客户报价合计与报价导入」；源码断言 |
| M02 | 页面查询绕开过滤后的文件 | 同上；源码断言 |
| C04 | 覆盖取数丢存储地址 / 链接 | 隔离库「覆盖清单上传 3（/generated/ 下有指纹的旧行不计入）」 |
| A05 | agent 技能取数丢存储地址 / 链接 | 隔离库「agent 技能清单与选包同一口径」；源码断言 |
| P15 | 系统目录去掉两侧斜杠（子串匹配） | 真值表「文件名里带 generated 照常进包」 |
| P06b | `external_link` 比较忽略大小写 | 真值表「`EXTERNAL_LINK` 不进包」 |

**门禁与全量**（`3f89fb67` 之后）

| 门禁 | 结果 |
|---|---|
| 相关测试 | `document-source` 61、`enqueue-outcome` 44、`package-ready` 21、`package-coverage` 65、`package-fingerprint` 28、`obs-p4-page-limit` 13、`input-completeness` 18、`memo-v2` 16、`review-helpers` 19，全 0 失败 |
| 守卫 | FIX-17 `files-route-guard` 17、FIX-21 `project-routes-guard` 98 |
| 隔离库 | `package-source-db` 48、`t1b-integration` 43、FIX-20 `synthesis-degrade-db` 55 / `job-failure-surfacing-db` 21 / `job-failure-surfacing` 57、TREE-3 `research-branches-db` 15、FIX-21 `intel-bidpackage-access-db` 155，全 0 失败 |
| `npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` | PASS（无新增 error fingerprint）；本 change 改的源文件 `npx eslint` 无输出 |
| `check-test-registry.sh` / `test-runtime-architecture.sh` | OK（已注册 744）/ PASS |
| `openspec validate tender-package-exclude-generated --strict` / `--specs --strict` | valid / 171 过 0 失败 |
| 归档演练 | `+ 9`，新主规格带 Purpose，之后 `--specs --strict` 172 过 0 失败 |
| CI 子集（CI 环境变量，`env -u DATABASE_ENVIRONMENT`，库 `ci`） | 末行 `CI unit subset PASS`，全程 0 个 ✗ |
| `npm test`（重建的新库 `qy_full_fix19`，只跑一次） | **773/783 通过、10 失败**，与给定的基线逐条相同，没有新增 |

全量失败的 10 项：来信观察 DB（MAIL-2）、Sunny 工艺单 DB、Phase3A-3 Approvals Smoke、Phase3A-4 Governance Smoke、Phase3A-4 Acceptance、Autopilot A2-P0 Isolated E2E、Phase3A-5 Overview Acceptance、T4 授标情报真实 Postgres 矩阵、客户报价 PDF 分页布局（Chromium）、招标询价自动起草 DB（RFQ-AUTO-2）——都在基线里；偶发的五项（Supplier Intel S1 T20、网站询盘并发认领、CAL-1 日历观察 DB、FLOW-H1「下一步」DB、sanitize-html）这次都过了。全量里本 change 相关的：`document-source` 61 / 0、`FIX-19 package source DB` 48 / 0、`enqueue-outcome` 44 / 0、`招标输入完整性门` 18 过、`Tender T1B Workforce 集成` 43 / 0。总数比第一轮（774）多 9 项，是合入 main 带进来的新测试。

### 5.7 挑错复核第二轮修订（复核快照 `04c5a44b`，含 main `8566742c`）

合入后（复核员在 `04c5a44b` 上跑，`fix19xc-out/`）：`document-source` 61、`enqueue-outcome` 44、`input-completeness` 18、`package-coverage` 65、`package-ready` 21、`package-source-db` 48，全 0 失败；typecheck 通过。

**新用例：改前 / 改后**（改前 = `04c5a44b` + 本轮测试改动）

| 测试 | 改前 | 改后 |
|---|---|---|
| `document-source.test.ts` | 60 过 1 失败（技能回复的新文案） | 61 / 0 |
| `enqueue-outcome.test.ts` | 43 过 1 失败（重新分析提示的新文案） | 44 / 0 |
| `package-source-db.isolated.test.ts` | 46 过 6 失败：只有系统文件时的两句提示（2）、120 页 / 解析失败 / jpg 三个项目的重新分析提示（3）、扫描件的技能回复（1） | 52 / 0 |
| `input-completeness` / `t1b-integration` | 18 / 43（本轮没改） | 18 / 43 |

第 2 组新加的两份夹具（存储地址为空串、指纹只有空格）在快照上不失败——SQL 本来就对；把 `prod-check.sql` 第 2 段的 `NULLIF(btrim(…))` 去掉（SQ1）后，第 6 组「第 2 条恰好列出被兜底纳入的旧行」失败 1 项，原来抓不到（在副本 `fix19impl-round3/mut/work` 里做）。

**两句新提示原文**
- 重新分析空文件包：「没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。」
- agent「标书分析」技能：「未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）」

**门禁与全量**（`9019942d` 之后）

| 门禁 | 结果 |
|---|---|
| 改到的测试 | `document-source` 61、`enqueue-outcome` 44、`input-completeness` 18、`package-source-db` 52、`t1b-integration` 43，全 0 失败 |
| `npm run typecheck` | 退出码 0 |
| `openspec validate tender-package-exclude-generated --strict` / `--specs --strict` | valid / 172 过 0 失败 |
| 归档演练 | `+ 9`，之后 `--specs --strict` 173 过 0 失败 |
| `check-test-registry.sh` / `test-runtime-architecture.sh` / `lint:baseline` | OK（已注册 746）/ PASS / PASS；改到的源文件 `npx eslint` 无输出 |
| CI 子集 | `CI unit subset PASS`，0 个 ✗ |
| `npm test`（重建的 `qy_full_fix19`，只跑一次） | **776/786 通过、10 失败**，与基线逐条相同：来信观察 DB（MAIL-2）、Sunny 工艺单 DB、Phase3A-3 Approvals Smoke、Phase3A-4 Governance Smoke、Phase3A-4 Acceptance、Autopilot A2-P0 Isolated E2E、Phase3A-5 Overview Acceptance、T4 授标情报真实 Postgres 矩阵、客户报价 PDF 分页布局（Chromium）、招标询价自动起草 DB（RFQ-AUTO-2）；偶发的五项都过了。全量里 `document-source` 61、`FIX-19 package source DB` 52、`enqueue-outcome` 44、`招标输入完整性门` 18，全 0 失败（总数比上一轮多 3 项，是合入 main 带进来的新测试） |

本轮提交：`78aabccf`（先补测试）、`0e58ac09`（两句提示与 `prod-check.sql`）、`9019942d`（规格、design、proposal、报告、TASKFLOW），以及填这一节结果的最后一个提交。

### 5.8 第五次合入 main（`5c9fc938`，TREE-5）后重跑（协调会话）

TREE-5（#615）也改了 `src/lib/tender-research-tree/deps.ts`；本 change 没有改这个文件（条款页经 `buildTenderPackage` 自动跟着文件包的判定走），合并后该文件与 main 相同。TREE-5 带进来的非测试代码里，`projectDocument`、`contentText`、`aiSummaryJson`、`DocumentPage`、`buildTenderPackage`、`loadTenderPackageInventory`、`getProjectDeepContext`、`loadTenderPages` 在新增行里出现 0 次——没有新的绕过判定的读取方。

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `openspec validate tender-package-exclude-generated --strict` / `--specs --strict` | valid / 173 过 0 失败 |
| 归档演练（副本） | `+ 9`，之后 174 过 0 失败；新主规格 9 条要求、27 个场景 |
| `check-test-registry.sh` | OK（已注册 748） |
| `package-source-db`（隔离库） | 52 / 0 |
| TREE-5 的调研树隔离库测试 `tree5-research-trunk-view-db` / `research-tree-start-db` | 93 / 0、25 / 0 |
| CI 子集 | `CI unit subset PASS`，0 个 ✗ |
| `npm test`（新建的 `qy_full_fix19m`） | **779/789 通过、10 失败**，与基线逐条相同（同 §5.7 那十项）；总数比 §5.7 多 3，是 TREE-5 带进来的新测试 |

## 6. 没验证到的

- **生产只读核对没有跑**：本会话连不到生产库。四条都改在合并部署后跑（§9）。按代码历史第 2 条预期 0 行，但没在生产上证实。
- **本机手工复现没有截图**：本机没有可登录的前端会话，也没有 PDF 渲染环境。12-3 复现由隔离库测试第 1 组覆盖：同一组选包、入队、指纹、覆盖、agent 技能取数函数，并经真实的分析详情路由处理函数（带会话）读文件列表的标签。分析面板原样显示接口给的标签（`analysis-panel.tsx:501,530`），只给新标签那一行加了琥珀色。
- 第一轮只有源码接线断言的项目情报与备忘录语料过滤，多维审查后改成行为测试（隔离库第 5 组：项目情报打到本机假模型服务、备忘录注入假的模型调用），删掉过滤或绕开过滤的变异都会被抓住（§5.6）。原来的接线断言抓不住「算了过滤结果却不用」一类改法，这个局限已由行为测试替代。
- **一键分析整条管线**只在 `t1b-integration` 里用测试接缝的模型跑；生产模型下的效果没跑。
- **分析师备忘录 v2 的完成稿**：语料里原来含生成文件页面的项目，语料指纹（页数 + 字数，main 上 `pipeline.ts:81`，本分支 `:90`）变了，下次有人点生成备忘录时会重新全文深读（多几次模型调用，人发起的既有调用），不再直接返回旧的完成稿。整篇重读本身没有在隔离库里跑完（假的模型调用在第一块就停）。
- **分析详情接口展开 `document` 一类的改法只有隔离库测试抓得到**（多维审查 T5，不改）：CI 不跑隔离库，这是项目既有设置。
- **生产开关值**（旧流程自动入队开关、是否改派一键分析）仓库里查不到，D6 第 3 条按两种情况写。

## 7. 没有开关，合并即在生产生效；回退办法

- **没有开关**：零 schema、不加开关。部署后，所有分析入口、就绪判断、覆盖计数、agent 技能、项目情报、备忘录语料立刻只认招标文件包的文件；已打开的旧分析的文件列表立刻显示新标签。
- **回退**：只能 revert 这一个 PR。没有写任何数据；回退后生成文件重新进包，旧行为全部恢复。
- **数据**：没有数据迁移；合并部署不改写任何已有分析或文件行。

## 8. 后续任务（已登记进 TASKFLOW，编号「待定」）

1. 只有生成文件时，网页「下一步」仍说「已上传 N 个文件，去分析」，分析入口却说没有可分析的文件；待解析的外部链接让「下一步」一直说「正在解析」。要对 `tender/web-next-step` 写 MODIFIED。
2. 投标工作区按全部文件数判「有招标文件」，只有生成文件也算有。要对 `tender/bid-workspace` 写 MODIFIED。
3. 文件抽屉按来源分组（上传 / 系统生成 / 报价导入 / 外部链接），兜底纳入的旧上传归「上传」。
4. 指纹回到旧值时旧流程自动入队撞唯一键、建不出那一轮（既有缺陷，修 `enqueue-package.ts` 的查重，排在 FIX-18 之后）。
5. 外部链接让文件流水线反复空转，这类项目的自动入队也因此不触发（既有）。
6. 文件流水线第 2 步给有正文的非上传文件做 AI 摘要，摘要会补项目空字段；文档摘要、项目理解两个技能也把报价导入的正文或摘要交给模型。
7. 项目 AI 上下文、开始投标调查、供应链分析技能、agent 查文件工具读不分来源的文件；经 `getProjectDeepContext` 的两个 AI 对话接口、流程执行器、投标准备清单生成同样带着这些内容（多维审查 S5）。
8. 项目结构化摘要卡读 8 份不分来源的文件判项目类型标签。
9. 覆盖清单列出外部链接「未纳入：外部链接，青砚读不到内容」（要改 FIX-13 的规格，多维审查 U1）。
10. agent 技能文件清单里外部链接没有自己的排除原因码（照旧 `NON_TENDER` 等，多维审查 U12）。
11. 「没有可分析的招标文件」几种说法统一成一句（本次只改重新分析与 agent 技能两处，多维审查 U15）。

**使用提示**：生成文件不要再下载下来上传回项目——经上传接口进来的就是「用户上传」，会进招标文件包。报价导入只收供应商报价，不是招标文件的入口；招标文件只从「项目文件」上传。外部链接里的文件青砚读不到，要分析就下载后上传。

## 9. 合并后要人做的事

### 第 1 步：跑只读核对（有生产只读权限的人）

`psql -f docs/acceptance/fix-19/prod-check.sql`（全是 SELECT，包在 `BEGIN READ ONLY; … ROLLBACK;` 里；每行第一列是段号；不输出文件标题、存储地址或链接原文），四段结果原样贴到 PR #610 的评论里，或发给协调会话：
- 第 1 段：来源值分布。有 `upload`、`external_link`、四种系统来源以外的值，就另开任务。
- 第 2 段：被兜底规则纳入的旧行（文件编号、项目编号）。预期 0 行。不为 0 时：
  - 这些行已经照常进招标文件包。交项目负责人逐行核对是不是真上传：打开那个项目，右上角「项目文件」，它们在「外部链接」分组下。
  - 是真上传就不用管；不是的另开任务处理那几行。
  - 同时把后续 3（文件抽屉按来源分组）提前做，免得负责人在「外部链接」里找上传文件。
- 第 3 段：受影响项目名单（最新一份分析纳入了招标文件包以外的文件；列项目名、分析编号、「来源/角色」汇总与文件编号）。兜底纳入的旧行算上传，不会让项目进名单。12-3 应在名单里；不在时说明它最新一份没纳入生成文件，单独查它较早那份待审分析。
- 第 4 段：现在被可分析类型的外部链接挡住分析的项目；上线后这些项目有上传文件就能手动分析。

### 第 2 步：逐个重新分析第 3 段名单上的项目

1. 点之前，在「招标要求」页签记下旧分析上已确认的要求和每条的标注（已有 / 可开发 / 需 Partner / 需 RFI / No-Go），截图或抄下。重新分析之后它们不会带过来，「采纳全部历史建议」也只带入别的项目的立场，要人重标。
2. 按页面上看到的东西点：
   - 页面上有「AI 数字员工 · 投标分析」卡片：点卡片上的「重新分析」。
   - 没有这张卡片（组织没开数字员工分析）：点分析面板的「重新分析当前投标文件包」（同一项目 5 分钟内最多点 3 次）。
   - 不要等系统自己重新分析：自动的那一轮有时建不出来（后续 4），手动点最稳。
3. 名单上的项目里没有一份能纳入分析的招标文件（只有系统生成的文件或外部链接，或者上传的文件超过页数上限、解析失败、格式不支持）。这类项目的旧分析**不显示**过期提示，只能靠第 3 段名单找到。两条路径看到的不一样：
   - 分析面板「重新分析当前投标文件包」：提示「没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。」。
   - 「AI 数字员工 · 投标分析」卡片「重新分析」：第 1 步「校验投标输入」失败，卡片只显示笼统的原因（FIX-20 按错误码查表，如「工具执行失败」），看不出是没有可分析的文件；要打开分析面板或文件清单才知道。这一条是读代码推断的（`src/lib/tender-workforce/job-failure-surfacing.ts:50-71`），没有跑端到端。
   - 两条路径都一样处理：先看文件清单里「未纳入」的原因，把能分析的招标文件上传到「项目文件」再重新分析；拿不到招标文件的，告诉项目负责人这份旧分析不能用。
4. 点的人要能进该项目、有发起分析的权限；每个项目谁点由 Lucas 定。
5. 12-3：先在右上角「项目文件」里对附录 B 点「重新处理」（FIX-13 的修复），处理完再重新分析。
6. 新的一份出来后，在分析面板核对「上传 N · 纳入分析 N」、文件清单里没有生成文件、没有琥珀色的「不是上传的招标文件」那一行；按第 1 条记下的逐条重标。从生成文件抽出的要求新的一份里不再有，不用重标。
7. 之后第一次在这些项目里点分析师备忘录的「更新」，会整篇重读几分钟，属正常（备忘录不再读生成文件，读的内容变了）。

### 第 3 步：转告投标同事

- 受影响的项目会看到「文件有更新，摘要可能过期」或「招标文件有更新，建议重新分析」：按提示重新分析即可，招标文件本身没变。
- 「一键生成文档」生成的文件不要下载后再上传回项目，上传回来就会被当成招标文件。
- 外部链接里的文件青砚读不到；要分析就下载后上传到「项目文件」。项目里有这种链接时，「下一步」可能一直说「招标文件正在解析」（后续 1、5）：不用等，直接去「招标要求」点分析。

### 第 4 步：转告相邻会话

FIX-18、FIX-22 与 BIDPAGE 新写的隔离库夹具，凡建 `ProjectDocument` 的都写 `source: "upload"`。`ReadinessRow` 的 `hasBlob` 已换成 `source` / `blobUrl` / `url`，构造它的代码按新字段写。

## 10. 与八条硬纪律的关系

1. 零 schema：遵守，只用既有的 `source`、`blobUrl`、`url`、`contentHash` 四列；`git diff origin/main -- prisma/` 为空。
2. 出站先审批：不涉及，没有对外发送、没有新出站。
3. 禁止第三套队列：不涉及，入队与取代逻辑不动。
4. 脱敏：更严。内部项目分析、客户报价 PDF 里的我方报价、预估金额、中标价不再经文件包进分析结果、综合解读、备忘录语料、项目情报、agent 技能；分析详情接口不新增来源、存储地址、指纹或正文字段（隔离库与接线断言）。不改 `src/lib/muse-bridge/**`。
5. 不爬登录页：不涉及，外部链接照旧不抓取。
6. 邮箱分离：不涉及。
7. 确定性优先：判定是等值比较加子串判断，不新增模型调用；模型输入只会变少。三种既有、人发起的调用会多跑一次（多维审查 S6）：
   - 语料变了的项目，下次生成分析师备忘录整篇重读；
   - 旧流程（没改派、自动开关开着）给受影响项目自动多建一份分析（design D6 第 3 条），以及人按 §9 点的重新分析；
   - 以前被可分析类型的外部链接挡住的项目，现在点分析能走下去。
   结论：不算新增模型调用。改动后报价导入、生成文件不再让备忘录语料与指纹变化，之后这类重读与过期提示都少了，总数更少。
8. 测试注册：两个新测试都注册了，`check-test-registry.sh` OK，基线未改。

## 11. 提交

- `83995a83`：合入 main `6caa3a99`。
- `6f4052e7`：测试先行（新测试与既有测试的新用例、注册）。
- `10178ebe`：实现（判定模块、选包、就绪、覆盖、agent 技能、项目情报、备忘录、业主回复、分析详情标签）。
- `247c6270`：四件套按新口径与 main 行号修订、本报告、TASKFLOW、`prod-check.sql` 注释。
- `c955f9c6`：合入 main `a0b13e53`。
- `153261e3`：四件套与本报告的行号按 `a0b13e53` 更正，记下第二次合入后的重跑结果（审查快照）。
- `3d2c3449`：合入 main `75445b29`（FIX-26 主体 #588 与几个归档）。
- `9f603423`：多维审查——先补测试。
- `3d44425c`：多维审查修订（agent 技能里的外部链接、两处提示、琥珀色、强制纳入报错、`prod-check.sql`）。
- `3f89fb67`：多维审查——四件套、报告、TASKFLOW。
- `5e1cbe84`：报告 §5.6 填入 CI 子集与全量结果，§12 起草。
- `04c5a44b`：协调会话合入 main `8566742c`（BIDPAGE-2 归档 #613）并推送，挑错复核快照。
- 第二轮修订的提交见 §5.7。只提交到本地分支，没有 push，没有开 PR（由协调会话推）。

## 12. 多维审查

五个维度的审查员（正确性与回归、安全 / 隐私与硬纪律、规格—代码—测试一致性、使用流畅与文案、测试质量与变异）在审查快照 `153261e3` 上各审一遍，**都没有阻断项**。协调会话按条定了处理（修订清单 `scratchpad/reviews/fix19-fixlist.md`），本轮按清单修订；重复的条目按最具体的那条做一次。下面草稿交协调会话核对。

### 12.1 正确性与回归（对照探针 `fix19rv-corr/probe/compare.ts`）

| 条目 | 结论 | 处理 |
|---|---|---|
| C1 没有内容的外部链接在 agent 技能里被标 `SYSTEM_GENERATED`、不再计入相关文档与补遗，外部系统建项的项目从「不完整」变成「完整」 | 属实（探针复现） | 已修：只有系统文件标 `SYSTEM_GENERATED`，外部链接按「没有正文」走原判定、照旧计入；补「上传 RFP + 两份外部链接 → 不完整、补遗覆盖率 0」「只有外部链接 → 不完整」「残留正文也不纳入」三条用例与技能回复的隔离库用例 |
| C2 调研树条款员经 `buildTenderPackage` 取页，没写进四件套 | 属实 | 已修（= S4 / P3）：补进 proposal、design D5 与 Non-Goals、规格 R5 / R8、报告 §3；隔离库加条款员取页断言 |
| C3 prod-check 空串口径与判定不一致 | 属实 | 已修（= S3） |
| C4 写入方扫描漏 `createManyAndReturn`、嵌套写法、`update` 改来源 | 属实（测试缺口，全仓扫过没有漏网的写入方） | 已修：扫描补齐，另加原生 `UPDATE` |
| C5 注释里「2026-08-25 之前查不到」 | 属实 | 已修（= U16） |
| C6 generate-docs「59 个版本」 | 属实（那是 grep 命中次数） | 已修：按 `git log --all` 数为 56（`--follow` 61），其余计数重核 |

### 12.2 安全 / 隐私与硬纪律（探针 `fix19rv-sec-work/probe/`）

| 条目 | 结论 | 处理 |
|---|---|---|
| S1 备忘录语料过滤只有源码断言 | 属实 | 已修（与 T1 合并）：注入假的模型调用截下深读提示做行为断言；源码断言锚定调用 |
| S2 prod-check 第 2、3 条输出文件标题原文 | 属实 | 已修：第 2 条只出文件编号与项目编号，第 3 条出「来源/角色」汇总、计数、文件编号；文件头写明输出列；隔离库断言输出里没有夹具标题、存储地址、链接 |
| S3 prod-check 与判定口径不同（空串、第 3 条把兜底行列进名单） | 属实 | 已修：`NULLIF(btrim(…), '')`，第 2 条照判定条件写全，第 3 条兜底行算上传 |
| S4 调研树条款员 | 属实 | 已修（= C2） |
| S5 后续 6、7 漏列仍把报价导入交给模型的调用方 | 属实 | 已修：proposal Out of scope 与 TASKFLOW 后续 6、7 补齐 |
| S6 「不新增模型调用」要说清三种多跑一次的情况 | 属实 | 已修：报告 §10 第 7 条、design 硬纪律第 7 条 |
| S7 部署时在跑的分析沿用旧清单 | 属实 | 已修：design D6 第 5 条 |
| S8 覆盖纯函数没给来源按上传算 | 属实，影响小 | 不改：写进 design D4 已知限制（唯一取数方一定带来源） |

### 12.3 规格—代码—测试一致性（探针 `fix19rv-spec-mut/fix19rv-probe/probe.ts`）

| 条目 | 结论 | 处理 |
|---|---|---|
| P1 R5 场景 2 引用的测试抓不住删除过滤 | 属实 | 已修（= T1）：场景改指隔离库行为测试；报告 §6 写明原接线断言的局限 |
| P2 R3 场景 5（自动入队只多建一份）没有测试 | 属实 | 已修：隔离库第 7 组；顺带补 R2 场景 3 的一键分析校验输入、R6 场景的技能回复、R3 场景 4 的已批准 |
| P3 条款员 | 属实 | 已修（= C2） |
| P4 注释日期与「新写入方不写 upload 就不进包」 | 属实 | 已修：`document-source.ts` 与两个测试的注释按代码历史与 design D1 改写 |
| P5 交接文档旧说法 | 协调会话已改（#612） | — |
| P6 覆盖取数映射缺夹具 | 属实 | 已修：兜底组加「有指纹、存在 `/generated/` 下」的旧行，C04 变异被抓住 |
| P7 design 把 FIX-20 写成还没合并 | 属实 | 已修 |
| P8 版本数 | 属实 | 已修（= C6） |
| P9 规格「来源为空」不准 | 属实 | 已修：R1 / Purpose 写成「没有值（null）或恰好为外部链接；空串、大小写不同算别的来源值」 |
| P10 备忘录整篇重读的对外后果没写进规格 | 属实 | 已修：R5 场景 2 |

### 12.4 使用流畅与文案（走查 `fix19rv-ux-work/walk.ts`）

| 条目 | 结论 | 处理 |
|---|---|---|
| U1 白话第 7 行没说清外部链接的后果 | 属实 | 已改白话；「覆盖清单列出外部链接」登记后续 9 |
| U2 「执行摘要」不是界面叫法 | 属实 | 已改：工作台「项目摘要」、「30 秒看懂项目」、分析面板文件清单；写明文件没变、重新分析后提示消失 |
| U3 §9 缺「转告投标同事」 | 属实 | 已加 §9 第 3 步 |
| U4 §9 第 2 步按组织类型写、术语不是界面叫法 | 属实 | 已改：按页面上有没有卡片分；五态用界面叫法；代码位置留在 design |
| U5 「重新解析附录 B」 | 属实 | 已改：「在右上角「项目文件」里点「重新处理」」，design D6 同步 |
| U6 名单项目一个上传文件都没有 | 属实 | 已加 §9 第 2 步第 3 条 |
| U7 结果贴到哪、怎么认兜底入列的项目 | 属实 | 已改：贴 PR #610 评论或发协调会话；第 3 段兜底行算上传、不会让项目进名单 |
| U8 重新分析空文件包的报错看不懂 | 属实 | 已修：`enqueue-outcome.ts` 规范化 + 测试 |
| U9 技能回「无需分析」 | 属实 | 已修 + 测试 |
| U10 兜底行在抽屉哪里、后续 3 的优先级 | 属实 | 已改 §9 第 1 步与 TASKFLOW 后续 3 |
| U11 备忘录「更新」会整篇重读 | 属实 | 已加 §9 第 2 步第 7 条 |
| U12 外部链接没有自己的原因码 | 属实，属规格改动 | 登记后续 10 |
| U13 白话补「有投标准备清单的项目不再误判不完整」 | 属实 | 已改 |
| U14 新标签那一行颜色 | 属实 | 已修：琥珀色 + 源码断言 |
| U15 「没有可分析的招标文件」几种说法 | 属实 | 登记后续 11，本次只做 U8 / U9 |
| U16 注释日期 | 属实 | 已修（= C5 / P4） |

### 12.5 测试质量与变异（48 个变异；原型 `fix19rv-mut-tc/…/fix19rv-proto.isolated.test.ts`、`fix19rv-probe-legacy.isolated.test.ts`）

| 条目 | 结论 | 处理 |
|---|---|---|
| T1 项目情报与备忘录过滤没有行为测试（I01 / I02 / I04 / M01 / M02 存活） | 属实 | 已修：并进 `package-source-db` 第 5 组；五个变异都被抓住（§5.6） |
| T2 兜底「只有存储地址、没有指纹」的旧行没测（C04 / A05 存活） | 属实 | 已修：兜底组加 L5（补写指纹、进包、上传 3、技能纳入）；C04、A05 被抓住 |
| T3 真值表缺「文件名带 generated」「EXTERNAL_LINK」（P15 存活、P06 没钉死） | 属实 | 已修：两行真值；P15、P06b 被抓住 |
| T4 强制纳入生成文件误报「缺少内容指纹」 | 属实 | 已修：`ForcedDocumentNotInPackageError` + 测试 |
| T5 L04 只被隔离库抓到 | 属实，项目既有设置 | 不改：写进报告 §6 |
| T6 t1b 夹具 `charCount: 110` 与正文不符 | 属实 | 已修：92 |

### 12.6 本轮没做的

- 后续 9–11 登记进 TASKFLOW（编号待定），不在本 change。
- 全量只在本轮修订后跑了一次（§5.6）。

### 12.7 挑错复核（复核快照 `04c5a44b`；探针 `scratchpad/reviews/fix19xc-probe/`，日志 `fix19xc-out/`）

复核员在 `04c5a44b` 上挑错，**没有阻断项**。协调会话定了第二轮修订清单（`scratchpad/reviews/fix19-fixlist2.md`，X1–X12），本轮按清单修订。

| 条目 | 结论 | 处理 |
|---|---|---|
| A1 重新分析与 agent 技能两句新提示预设了「还没上传」：上传了却全被排除（120 页、解析失败、jpg）或读不出文字（扫描件）的项目也会看到（`u8-probe.ts`、`u9-probe.ts`） | 属实 | 已修（X1）：两句改成不预设没上传；隔离库第 3 组加三个「上传了但被排除」的项目与一个扫描件项目；规格 R2 / R6 正文与场景同步 |
| A2 项目里没有任何文件包认的文件时，旧分析不显示过期（`stale-probe.ts`） | 属实（`executive-brief` 在文件包为空时不做过期判断） | 不改代码（X4）：规格 R3 场景 4 的 WHEN 加「项目里至少有一份文件包认的文件」；design D6 与本报告白话、§9 写明这类项目只能靠第 3 段名单找回 |
| A3 TASKFLOW 状态写的是「待多维审查与 PR」 | 属实 | 已改（X5）：「[~]（PR #610，多维审查与挑错复核已修订，待合并）」 |
| B1 / B2 `prod-check.sql` 文件头说「空串与只有空白的都算没有」，但制表符、换行、不换行空格 `btrim` 不去掉（`sql-check.ts`：19 种夹具 16 种一致） | 属实 | 已改（X3）：文件头写准口径（这类空白判定函数算没有、SQL 不算，实际数据不会出现），选了改说明而不换写法；隔离库第 2 组加存储地址为空串、指纹只有空格的两份外部链接 |
| B3 第 3 段 `COALESCE(d.source,'(空)')` 对空串来源出空串 | 属实 | 已修（X2）：`COALESCE(NULLIF(btrim(d.source),''),'(空)')` |
| B4 重新分析提示（同 A1） | 属实 | 已修（= X1） |
| B5 §9 第 2 步第 3 条只写了分析面板那条路径 | 属实 | 已改（X6）：分两条路径写，卡片路径注明读代码推断 |
| B6 来源是别的值的文件在技能里也标 `SYSTEM_GENERATED`，规格没写 | 属实 | 已改（X7）：规格 R5 与 design D5 补一句，生产上有没有看第 1 段 |
| B7 几个场景没有测试引用 | 属实 | 已改（X8）：R1 场景 3、R2 场景 1 与 2、R3 场景 2 写明隔离库测试与组号；R6 场景 3 的技能回复半条改指隔离库第 3 组 |
| B8 design D5「只有外部链接时，结论照旧为不完整」不准 | 属实（判为 NON_TENDER 的链接不计入） | 已改（X9） |
| B9 行号：报告 §6 的 `analysis-panel.tsx:529`、design D5 的 `package-input.ts` 行号 | 属实（改后是 `:530`；D5 表用的是改前行号） | 已改（X10）：报告写改后行号，design D5 表头注明「改前」、D7 两种都写 |
| B10 报告没记第四次合入 main 与主规格条数 | 属实 | 已改（X11）：表头、§5.7、§11 |

复核员亲手做的变异（`fix19xc-out/mut/`）：

| 变异 | 改了什么 | 结果 |
|---|---|---|
| M1 / M2 / M3 | 项目情报不过滤、先取 10 份再过滤；备忘录不过滤 | 原本就被抓住（隔离库第 5 组 + 源码断言） |
| M4a / M4b / M4c | 条款员取全部清单、技能排除判定回退、只修条款员不修技能 | 原本就被抓住 |
| M5 / M6 / M7 / M8 | C1 回退、补遗或相关文档不过滤、没有内容的外部链接保留残留正文 | 原本就被抓住（都由 `input-completeness` 抓到；M5、M7 隔离库也抓到） |
| M9 | 技能回复改回旧文案 | 原本就被抓住（隔离库按原文断言；本轮文案又改了一次，仍按原文断言） |
| P1 / P2 / P3 | 判定不去首尾空白、没有存储地址时不看链接、`null` 不按旧默认值看待 | 原本就被抓住（真值表） |
| SQ1 | `prod-check.sql` 第 2 段去掉 `NULLIF(btrim(…))` | 原本**没被抓住**；本轮第 2 组补两行夹具后被抓住（本会话在副本 `fix19impl-round3/mut/work` 里重做：1 项失败） |
| SQ2 / SQ3 / SQ4 | 第 3 段只认 upload、第 2 段不排除 `/generated/`、第 3 段输出标题 | 原本就被抓住（隔离库第 6 组） |
