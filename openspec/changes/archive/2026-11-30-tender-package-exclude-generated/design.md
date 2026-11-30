# Design：系统生成的文件不进招标文件包

## Context

本文行号以 main `75445b29` 为准（开工时合入 main `6caa3a99`，写完后合入 `a0b13e53`，多维审查修订前合入 `75445b29`，含 FIX-26 主体 #588；挑错复核前协调会话又合入 `8566742c`（BIDPAGE-2 归档 #613，只有文档与主规格，本文引用的行号都不变）；四次都没有冲突）。开工时合入 main `6caa3a99`（含 FIX-13 / 17 / 21 及之后的 FIX-14 / 23 / 24 / 25 / 26a、CHAIN-2b–4d、BIDPAGE-1–6、TREE-1–3、RFQ-PDF-1），写完后又合入 `a0b13e53`（FIX-20、CHAIN-2e、TREE-4；改了 `tender-workforce/tools.ts`、`trigger-service.ts`、`v1/projects/route.ts` 等，相关行号已按它更正）。描述「改成什么样」时给的是本分支改动后的位置。

**生成的文件怎么进了文件包**
- 「一键生成文档」卡片（`src/components/project-generate/project-generate-menu.tsx:10-17` 六个选项，`:94` 发请求）调用 `POST /api/projects/:id/generate-pdf`。另外 3 个入口调用同一个接口：
  - `src/components/tender/bid-draft-card.tsx:72`
  - `src/components/project-detail/analyst-memo-card.tsx:45`
  - `src/components/tender-intel/org-award-intel-slots.tsx:421`
- RFQ-PDF-1 之后能生成的是 6 种：投标分析师备忘录、供应商询价单、内部项目分析、同事执行任务单、RFI 问题清单、投标文件起草。「国内供应商简报」「供应商技术确认表」已停用，旧文件照常保留在项目里（`src/lib/bid-workflow/pdf-doc-types.ts:18-25`）。12-3 的那份就是停用前生成的国内供应商简报。
- 落库函数在 `src/lib/projects/generate/generate-docs.ts:432-481`。除了写 `ProjectGeneratedDocument`，它还写一行 `ProjectDocument`（`:467-479`），字段如下：
  - `title`：内部文件为「<标题> v<n>」（`:389`，5 种标题见 `:27-33`），供应商询价单为「询价单-<编号> v<n>」（`src/lib/tender-rfq/sheet-download.ts:47-49`）
  - `url` / `blobUrl` 为存储路径 `projects/<pid>/generated/<docType>-v<n>-<ts>.<pdf|html>`（`:425`）的代理地址 `/api/files/projects/<pid>/generated/…`
  - `fileType` 为 `"pdf"`，内部文件 PDF 渲染失败时回落为 `"html"`（`:381`）
  - `parseStatus` 为 `"done"`，`source` 为 `"generated"`（`:475-476`）
  - `uploadedById` 为当前用户
  - 不写 `contentHash`
- 选包只有一个函数，`src/lib/tender-auto-analysis/package.ts:138-230`。
  - 查询条件只有 `where: { projectId }`（`:146`），过滤只看类型、解析状态、页数、只作补遗的文件（`:162-182`）。
  - 缺内容指纹但有存储地址时，它会读出内容补写指纹（`:184-199`）。
  - 生成的 PDF 因此进包，还被补上指纹。
- 角色只看标题（`:49-67`），什么关键词都不命中时默认 PRIMARY（`:66`）。
  - 不按文件名判补遗（注释 `:45-48`），所以「Addendum 1.pdf」也判 PRIMARY。
  - 我用 tsx 实际跑过：6 种现有生成标题、已停用的「China Supplier Sourcing Brief v1」「供应商技术确认表 v1」、客户报价标题「Quotation Q-0001 R0 · PDF #1」、报价导入「供应商报价表.xlsx」、「投标准备清单」，全部判为 PRIMARY（「询价单-RFQ-… v1」靠 `rfq` 命中，其余走默认）。
  - 分析详情接口把 PRIMARY 显示成「主文件」（`src/app/api/projects/[id]/tender-analysis/runs/[runId]/route.ts:122-140`，默认分支在 `:138`），显示位置是分析面板覆盖清单下的文件列表（`src/components/tender-analysis/analysis-panel.tsx:487-535`，标签在 `:501`、`:529`）。

**两条流程共用这一个函数**
- 旧流程：
  - `enqueue-package.ts:191`（入队）
  - `:374`（重新分析）
  - `enqueue.ts:100`（上传后按文件入队）
- 一键 AI 分析：`src/lib/tender-workforce/tools.ts:552-572`（校验输入这一步）→ `analysis-run-service.ts:133`。LLM 计划与确定性计划都从这一步开始（`deterministic-plan.ts:59`）。
- 执行摘要算当前指纹：`executive-brief.ts:368-375`。
- 后面的步骤都按记下的清单走：
  - 页级解析：`worker.ts:360-379`、`tools.ts:574-652`
  - 抽取与澄清：`extract.ts:37-60`、`clarifications.ts:30-50`
  - V2 分析器输入：`v2-persist.ts:60-124`
- 建分析记录的只有三处（`enqueue-package.ts:250`、`:452`、`analysis-run-service.ts:191`），全都先经选包函数。单条记录的重新分析接口也转到 `reanalyzeTenderPackage`（`review.ts:216-255`）。

**写入 `ProjectDocument` 的入口一共 6 个（实施前在 main 上逐个核对）**

依据：
- `src` 下非测试代码只有 5 处 `create`、1 处 `createMany`，没有嵌套写入，也没有原生 SQL。新测试 `document-source.test.ts` 把这 6 个文件写成断言，新增写入方会让它失败。
- 历史：本仓库的其它分支引用带着完整历史，能追到根提交 `dbca99b1`（2026-03-18）。`git log --all -G 'projectDocument\.(create|createMany|upsert)\(' -- src` 碰过写入行的非测试文件，恰好就是下表这 6 个，没有已删除的写入方。
- 每个文件的全部历史版本里写的来源值见表最后一列。版本数按 `git log --all --format=%h -- <文件>` 数（截至合入 `75445b29`，不跟改名；`--follow` 会多出几个，如 `generate-docs.ts` 为 61），逐个版本取出文件内容核对来源值。

| 入口 | 位置 | `source` | 存储地址 | 内容指纹 | 历史版本里写的来源 |
|---|---|---|---|---|---|
| 项目文件上传（文件抽屉、新建项目的文件夹导入 `project-import-banner.tsx:34`） | `src/app/api/projects/[id]/files/route.ts:164-176` | `"upload"`（`:172`） | `projects/<pid>/<时间>_<文件名>`（`:158`）的代理地址，不在系统目录下 | 上传后入队时写（`enqueue.ts:49-52`） | 51 个版本全是 `"upload"`（含本分支改为常量的那一个），从建接口的 `839a57e4`（2026-04-01）起 |
| 一键生成与其它生成入口 | `generate-docs.ts:467-479` | `"generated"` | `projects/<pid>/generated/…`（`:425`） | 不写 | 56 个版本全是 `"generated"`，存储路径一直在 `generated/` 下 |
| 投标准备清单 | `src/app/api/projects/[id]/checklist/route.ts:58-71` | `"ai_checklist"`（常量 `:17`） | 没有；`url` 为 `internal://bid-checklist`（`:18`），`fileType "json"` | 不写 | 40 个版本里 39 个写 `"ai_checklist"`；最早那个（`432ffb74`，2026-03-28）还不写这张表 |
| 客户报价 PDF | `src/lib/quote-engine/quotation-pdf.ts:84` | `"generated_customer_quotation"` | `projects/<pid>/generated/customer-quotation-…`（`:75`） | 不写 | 37 个版本全是这个值 |
| 报价工具导入供应商报价 | `src/lib/quote-engine/import/import-service.ts:137-140` | `"quote_import"` | `projects/<pid>/quote-imports/<quoteId>/…`（`:137`） | 写（`:139`），随后做页级解析（`:166`） | 41 个版本全是 `"quote_import"` |
| 外部系统建项（BidToGo，`POST /api/v1/projects`） | `src/app/api/v1/projects/route.ts:212-222` | 不写 → 库默认 `"external_link"`（`prisma/schema.prisma:1847`） | 不写 `blobUrl`；`url` 为外部链接 | 不写 | 45 个版本，从 `665bcbec`（2026-03-22）起一直不写来源、存储地址与指纹 |

- `source` 与 `blobUrl` 两列是同一个提交 `839a57e4`（2026-04-01）加进来的，上传接口在同一个提交里就写 `"upload"`。在那之前只有外部系统建项写这张表，那些行是 `external_link`、没有存储地址。
- 所以按代码历史，生产上不该有「来源为 `external_link`、却有存储内容、又不在系统目录下」的行；生产只读核对第 2 条预期为 0。兜底规则是给代码之外写进来的行（手工修数、脚本）留的余地，见 D1。
- 其它看起来像入口的地方都不写 `ProjectDocument`：
  - 邮件与询价回信的附件、知识库（`KnowledgeDocument`）、Muse 通道（`src/lib/muse-bridge/**` 不碰这张表）。
  - 交接（`handoff/execute.ts:130` 只读）。
  - `scripts/` 下的手工 e2e 脚本会建这张表的行，只连隔离库，不在本表。

**现有的三处来源判定，口径各不相同**
- `package-coverage.ts:76-77`：白名单 `source == null || source === "upload"`。只影响「上传 N」的计数，不影响选包。
- `src/lib/tender-understanding/package-input.ts:276,530-532`：黑名单 `{"ai_checklist"}`，用于 agent「标书分析」技能。
- `src/lib/files/intelligence-extractor.ts:174`：`source: { not: "ai_checklist" }`。
- 另有两处：
  - `reply-resolution.ts:94-99` 用字面量 `source: "upload"` 白名单；
  - 分析师备忘录 v2 的语料（`src/lib/tender-analyst-memo/v2/pipeline.ts:37-41`）读项目全部文件的页面，不看来源。
- 文件抽屉也已经只把 `source === "upload"` 归为「上传」（`project-file-manager.tsx:374`）。

**agent「标书分析」技能的完整性判定**
- 技能读项目全部文件（`load-package.ts:87-124`），逐份判纳入与排除，再算完整性（`package-input.ts:644-723`）。
- 「相关文档」只排除角色为 NON_TENDER 的文件（`:650`），被排除原因为 `SYSTEM_GENERATED` 的文件仍算相关文档。补遗数也一样（`:654-659`）。
- 相关文档里有没纳入的，结论就是「不完整」，局限说明里加「相关文档 N 份中仅 M 份纳入分析」。技能的提示词要求模型开篇写明不完整（`src/lib/agent/skills/tender-analysis.ts:124-156`）。
- 实测（新测试 `input-completeness.test.ts` 的「FIX-19：上传 RFP + 被解析过的生成简报 + 报价导入表 + 投标准备清单」一组，在改动前的代码上）：相关文档 4、纳入 3，结论「不完整」，原因「相关文档 4 份中仅 3 份纳入分析」。投标准备清单的标题带「投标」，角色判为 OTHER_TENDER_EVIDENCE，所以今天任何有这份清单的项目，技能都判「不完整」；生成简报与报价导入表被当证据纳入。

## Goals / Non-Goals

**Goals**
- 招标文件包只纳入用户上传的文件（含旧数据兜底），两条流程、所有入口同一个判定。
- 以下几处用同一口径：
  - 就绪判断、内容指纹、覆盖计数
  - agent 技能的清单与完整性判定
  - 项目情报的模型输入
  - 备忘录语料
  - 旧分析文件列表的角色标签
- 已经误纳入的旧分析能看出问题、能恢复。

**Non-Goals**（具体到文件）
- `src/lib/tender-auto-analysis/enqueue-package.ts`、`enqueue.ts`、`enqueue-helpers.ts`、`idempotency.ts`、`src/lib/tender-workforce/trigger-service.ts`：入队、幂等、取代、workforce 改派都不动。这几个文件由 FIX-18 改；幂等键的既有缺陷见 D6。
- 以下写入方的来源值与存储路径不动，照旧写进 `ProjectDocument`：
  - `src/lib/projects/generate/generate-docs.ts`
  - `src/lib/quote-engine/quotation-pdf.ts`
  - `src/lib/quote-engine/import/import-service.ts`
  - `src/app/api/projects/[id]/checklist/route.ts`
  - `src/app/api/v1/projects/route.ts`
- 文件流水线不动，理由见 proposal「Out of scope」：
  - `src/app/api/projects/[id]/files/process-next/route.ts`
  - `src/lib/files/ai-summary.ts`
  - `src/lib/files/parse-content.ts`
  - `src/lib/projects/apply-document-metadata.ts`
- `src/components/project-files/project-file-manager.tsx`：文件抽屉的分组与图标不动，它的「上传」仍只认 `source === "upload"`（见 D4 的取舍）。
- 项目 AI 上下文与同类读取不动（另开任务，proposal「Out of scope」）：
  - `src/lib/projects/project-ai-context.ts`
  - `src/lib/ai/context.ts`、`src/lib/ai/prompts/common.ts`（经 `getProjectDeepContext` 的两个 AI 对话接口）
  - `src/lib/agent/skills/document-summary.ts`、`src/lib/agent/skills/project-understanding.ts`、`src/lib/agent-core/skills/flow-runner.ts`
  - `src/app/api/projects/[id]/checklist/route.ts` 生成清单时读的项目上下文
  - `src/lib/bid-workflow/start-intelligence.ts`
  - `src/lib/agent/skills/supply-chain-analysis.ts`
  - `src/lib/agent-core/tools/enterprise-readonly.ts`
- `src/lib/projects/structured-summary.ts`：项目类型标签不动。
- 「有没有招标文件」的计数不动：
  - `src/lib/tender-next-step/service.ts`
  - `src/lib/tender-next-step/web-next-step.ts`
  - `src/lib/tender-bid-workspace/store.ts`
  - `src/lib/tender-bid-workspace/workspace-view.ts`
- `src/lib/tender-auto-analysis/executive-brief.ts`：不改代码，它经选包函数自动跟上。
- 以下文件不动，它们按清单走：
  - `src/lib/tender-auto-analysis/page-parse.ts`
  - `worker.ts`
  - `v2-persist.ts`
  - `src/lib/tender-workforce/tools.ts`
- `src/lib/agent/skills/tender-analysis.ts`：只改「没有可分析文件、判定为完整」时的那句回复（D9）；文件清单与完整性改在它调用的 `package-input.ts` 与 `load-package.ts`。
- `src/components/tender-analysis/analysis-panel.tsx`：只给新标签那一行加琥珀色（D7），覆盖清单的文字与结构不动。
- `src/lib/tender-research-tree/deps.ts`、`clauses-run.ts`：不改。条款员取页经 `buildTenderPackage` 的纳入文件（`deps.ts:342-367` → `clauses-run.ts:111,125-146`），自动跟上 D5。
- `src/lib/tender-auto-analysis/enqueue-package.ts`（FIX-18 要改）：重新分析空文件包的提示只在 `enqueue-outcome.ts` 的规范化里换（D9），不改它返回的原文。
- `prisma/**`：零 schema。

## Decisions

### D1 判定依据：白名单 + 旧数据兜底

**规则**（`src/lib/files/document-source.ts` 的 `isTenderPackageDocument`，入参为来源、存储地址、文件链接、内容指纹）
1. 来源恰好是 `"upload"` → 是招标文件包的文件，不看别的。
2. 来源没有值（`null` / 没给）或恰好为库里的默认值 `"external_link"`（空串、大小写不同都算别的来源值，走第 3 条），且：
   - 有存储内容：`blobUrl` 或 `contentHash` 去掉首尾空白后不为空；
   - 存储地址（`blobUrl`，没有时取 `url`，即 SQL 的 `COALESCE(blobUrl, url)`）里没有 `/generated/`、`/quote-imports/`
   → 是（旧数据兜底）。
3. 其余一律不是：`generated`、`generated_customer_quotation`、`ai_checklist`、`quote_import`，以及任何别的来源值（大小写不同、空串都算别的）。

**逐类比较**（以各来源在现状下的行为为依据）

| 来源 | 是不是招标文件 | 现在进包时怎样 | 本规则 |
|---|---|---|---|
| `upload` | 是。用户在文件抽屉或建项时传的招标文件 | 正常 | 进 |
| `generated`（一键生成与其它生成入口，含已停用的旧类型） | 不是，是我方根据分析写的文字 | 进包、判成主文件。其中「内部项目分析」把价差（我方报价对中标价，`generate-docs.ts:250`）与项目 AI 上下文（`:127`、`:256`）拼进正文，上下文里有预估金额、我方报价、中标价（`project-ai-context.ts:138-146`） | 不进 |
| `generated_customer_quotation` | 不是，是我方给客户的报价 | PDF、已解析，进包，正文是我方报价合计 | 不进 |
| `ai_checklist` | 不是 | `fileType "json"` 不在可分析类型里，现在本来就进不了包 | 不进 |
| `quote_import` | 不是。是供应商发给我方的报价，进报价引擎做成本（`import-service.ts:137-146` → `QuoteCostImport.sourceDocumentId`） | xlsx / csv / pdf 都可分析，已解析，有指纹，**现在会进包** | 不进 |
| `external_link`，没有存储内容（BidToGo 建项带的链接） | 指向采购方的招标文件，但青砚**没有它的内容** | 见表下说明 | 不进。项目里有上传文件就能照常分析 |
| `external_link` 或空，有存储内容、不在系统目录下 | 按代码历史不该存在（见 Context）；若有，最可能是代码之外写进来的真上传 | 正常进包 | 进（兜底） |
| `external_link` 或空，存储在 `/generated/`、`/quote-imports/` 下 | 系统文件（来源被改过或写错） | 进包 | 不进 |
| 今后新增的写入入口 | 未知 | 不写 `source` 时用默认值 `external_link` | 写 `upload` 才进；不写来源又不存内容的不进；不写来源却存在系统目录外的会被兜底纳入（`document-source.test.ts` 的写入方清单会先失败，逼新入口先定来源值） |

外部链接现在进包时的情况：
- `fileType` 取外部传来的 `file_type`，缺省为 `"link"`（`v1/projects/route.ts:218`）。`"link"` 不可分析，被静默跳过。
- 若外部给的是 `"pdf"` 等可分析类型，parseStatus 停在默认的 pending（`schema.prisma:1843`）。没有存储地址时解析函数直接返回、不改状态（`parse-content.ts:98`）。选包时它既没有指纹，也读不出内容，于是：
  - 一键分析、分析投标文件、重新分析、上传后与就绪后的自动入队，都要求不缺指纹，一律以「缺少内容指纹」失败（`package.ts:200-203,216-218`；`enqueue-package.ts:191-203`；`analysis-run-service.ts:133-145`）；
  - 就绪判断永远是「仍在处理」（`package-ready.ts:75-85`）。
- 本规则下它不进包，不再挡住手动发起的分析。自动入队对这类项目仍不触发：文件流水线每次先挑中这份待解析的外部链接（`process-next/route.ts:111-120`），解析函数直接返回，流水线一直报「解析」这一步、`done` 为 false，走不到自动入队（`:172,212,231`）。这个空转是既有问题，不在本次。

**为什么这样定**（协调会话 2026-11-29 按推荐定，Lucas 授权「按照你的推荐来做」）
- 原 GATE 第 2 条要等生产只读核对第 2 条的结果；查询交出去一周拿不到结果。
- 第 2 条查的正是「来源不是 upload、却有存储内容、又不在生成 / 报价导入目录下」的行。把这个条件直接写进判定：
  - 不会漏掉旧的真上传：它们若落成了 `external_link`，正是被兜底纳入的那类；
  - 不会把生成文件放进来：系统写入方都有明确的来源值（上表），且都存在系统目录下；真正的外部链接没有存储内容。
- 代价：按存储路径判来源，规则比纯白名单多一层；兜底纳入的行在文件抽屉里仍显示在「外部链接」下（D4）。

**否决：纯白名单（只认 `upload`）**
- 理由：没有生产数据，可能漏掉旧上传。2026-04-01 之前的数据、代码之外写进来的数据，生产上有没有查不到；若有，它们会悄悄不进分析。

**否决：纯黑名单（排除 generated / generated_customer_quotation / ai_checklist / quote_import）**
- 理由：新入口忘了加黑名单，就会把系统文字当证据，重演 12-3。
- 外部链接也要另想办法，否则照旧挡住分析。

### D2 判定放在一个不依赖库的小模块里，上传接口改写它的常量

- 新建 `src/lib/files/document-source.ts`，导出两样，没有任何数据库或网络依赖，前端组件也能引用：
  - `USER_UPLOAD_SOURCE = "upload"`
  - `isTenderPackageDocument(doc: { source; blobUrl?; url?; contentHash? }): boolean`（D1 的规则）
  - `isContentlessExternalLink(doc)`：来源没有值或为 `external_link`、存储地址与指纹都为空——外部系统建项带来、青砚没有内容的外部链接。只给 agent 技能区分「系统文件」与「外部链接」用（D5）。
  - 旧默认值 `external_link` 与两个系统目录是模块内常量，不导出。
- 原计划的 `isUserUploadedSource`（只看来源）不再需要，没有建（导出的是上面三样）：
  - 选包、就绪、覆盖、agent 技能、项目情报、备忘录、旧分析标签都用 `isTenderPackageDocument`；
  - 业主回复匹配与上传接口只需要常量；
  - 文件抽屉不改（D4）。
- 写入端：上传接口 `files/route.ts:172` 改写常量，写入方与读取方用同一个值。
- 否决：
  - 放进 `src/lib/tender-auto-analysis/enqueue-helpers.ts`：项目情报（`src/lib/files/`）与 agent 技能（`src/lib/tender-understanding/`）不属于招标自动分析模块，反向依赖它不合适。
  - 在各处 Prisma 查询里写等价的 `where`：兜底规则要写成「`blobUrl` 为空时看 `url`」的嵌套条件，而 Prisma 对可空列的 `NOT contains` 在值为空时会把行排除（SQL 三值逻辑），容易写错；散在七处也没有一个地方能被测试守住。一律取出四列在代码里用同一个函数判。

### D3 选包与就绪：在代码里过滤，放在补写指纹之前

**选包**（`package.ts`）
- 查询多选 `source`、`url`（`blobUrl`、`contentHash` 本来就选），循环里第一件事就判来源，不认就 `continue`。这样被过滤的文件不读存储、不补写指纹，满足规格「SHALL NOT 读取 / 补写」。
- 强制纳入（`forceIncludeDocumentIds`）也不能越过来源判定。它只来自上传接口（`enqueue.ts:100-105`），来的总是上传文件。万一指向判定不认的文件，抛 `ForcedDocumentNotInPackageError`（「不是上传的招标文件，不能强制纳入招标文件包：<编号>」），不再落到「强制纳入的文档仍无指纹」那条、误报「缺少内容指纹」。
  - 否决：静默跳过：调用方以为强制纳入成功，其实没进包；明确抛错能在日志里看出是哪份。
- 兜底纳入的旧行与上传文件走完全相同的后续规则（类型、解析状态、页数、补遗、指纹回填）。

**就绪**（`package-ready.ts`）
- `ReadinessRow` 的 `hasBlob: boolean` 换成 `source`、`blobUrl`、`url` 三个必填字段：判定要存储地址本身（判目录），「能否回填指纹」改为看 `blobUrl` 是否为空，语义不变。
- `assessPackageReadiness` 的候选先按判定过滤，`getTenderPackageReadiness` 多选 `url`、`source`。
- `package-ready.test.ts` 的辅助函数随之把 `hasBlob` 换成这三个字段（两处 `hasBlob` 用例改写成 `blobUrl: null` / 默认值，断言不变）。
- 否决：保留 `hasBlob` 再加 `blobUrl`：两个字段说同一件事，纯函数调用里可能互相矛盾。

**否决：改成 Prisma `where`**：理由同 D2。

**项目情报**（`intelligence-extractor.ts`）带 `take: 10`，不能先取 10 条再过滤（会少拿上传文件）：先取 `parseStatus = done` 的候选的 id 与四列，按判定过滤后取前 10 个 id，再按 id 取正文。

### D4 覆盖计数用同一判定；文件抽屉不改

- `summarizePackageCoverage` 的过滤（`package-coverage.ts:76-77`）改为 `isTenderPackageDocument({ source: r.source ?? USER_UPLOAD_SOURCE, blobUrl, url, contentHash })`。`CoverageRow` 多三个可选字段 `blobUrl`、`url`、`contentHash`，`getPackageCoverage` 取数时多选 `blobUrl`、`url`。
- `CoverageRow.source` 是可选字段，覆盖测试都不传它，靠「缺省即计入」。数据库这一列非空，取数时一定带上，缺省只出现在纯函数调用里。所以：
  - 来源为 upload 的行、系统来源的行，计数与改动前相同；
  - 兜底纳入的旧行（`external_link` + 有存储内容 + 不在系统目录）从「进包却不计」变为计入，「上传 N」与新分析的文件列表一致；
  - 既有测试不用改。
- 否决：把 `source` 改成必填。要改 FIX-13 刚加的约 200 行测试的构造方式，零收益。
- 已知限制（多维审查 S8，不改）：纯函数调用没给来源时按上传算，只影响计数；唯一的取数方 `getPackageCoverage` 一定带来源。
- **文件抽屉不跟着改**（`project-file-manager.tsx:374-377`）：
  - 它的「上传」分组与「外部链接」分组只是显示，不决定分析读什么；
  - 按代码历史，兜底纳入的行预期为 0（Context）；就算有，它们显示在「外部链接」下也不影响分析；
  - 抽屉按来源重新分组本来就要另开任务（proposal「Out of scope」），届时一并决定兜底行的显示。
  - 结果：同一份兜底纳入的旧上传，在分析面板计入「上传 N」，在文件抽屉显示在「外部链接」下。写进报告。

### D5 另外几处读取改用同一判定，agent 技能的完整性判定不计系统生成的文件

| 位置（「现在」一栏的行号是改前的 main `75445b29`） | 现在 | 改成 | 行为变化 |
|---|---|---|---|
| `src/lib/tender-understanding/package-input.ts:276,530-532`（agent「标书分析」技能的清单） | `SYSTEM_SOURCES = {"ai_checklist"}` | 判定不认、又不是没有内容的外部链接 → 排除，原因 `SYSTEM_GENERATED`；没有内容的外部链接 → 按「没有正文」走原来的判定（`NON_TENDER` / `PARSE_PENDING` / `PARSE_FAILED` / `UNSUPPORTED_FILE_TYPE` / `EMPTY_TEXT`），一定不纳入 | 生成文件、客户报价、报价导入也被排除；外部链接的原因码与改动前相同（多维审查 C1） |
| `src/lib/tender-understanding/load-package.ts:36-60,104-122`（技能取数） | 不选存储地址与文件链接 | 多选 `blobUrl`、`url`，带进清单行 | 兜底规则能用；`InventoryDocument` 多两个可选字段 |
| 同文件 `package-input.ts:644-723`（完整性判定） | 相关文档 = 角色不是 NON_TENDER（`:650`）；补遗 = 补遗状态为补遗 / 修订 / 疑似补遗（`:654-659`） | 两者都先去掉排除原因为 `SYSTEM_GENERATED` 的项 | 系统生成的文件不再让结论变「不完整」，也不出现在原因里；总文件数、排除数照实计入，清单里照旧列出并标排除。没有内容的外部链接照旧计入相关文档与补遗：外部系统建项的项目仍提示「不完整 / 缺补遗」，与改动前相同 |
| `src/lib/tender-research-tree/deps.ts:342-367`（调研树条款员取招标页，`clauses-run.ts:111,125-146`） | 取 `buildTenderPackage` 的纳入文件（改动前会纳入有正文的生成文件与报价导入） | 不改代码，跟着上一行 | 条款员不再读生成文件、客户报价与报价导入的页面；已归档的 `tender/research-branches` 规格写的「与一键分析同一口径」由此成立（多维审查 C2 / S4） |
| `src/lib/files/intelligence-extractor.ts:171-180`（项目情报，所有项目） | `parseStatus "done"` 且 `source ≠ ai_checklist`，`take: 10` | 先取候选按判定过滤、再取前 10 份（D3） | 不再读已被解析过的生成文件与报价导入。没有正文的生成文件原来也可能占掉 10 个名额中的一个；现在 10 个名额只给招标文件 |
| `src/lib/tender-analyst-memo/v2/pipeline.ts:37` | 读项目全部文件的页面 | 多选四列，按判定过滤后再取页面 | 备忘录语料不再含已被解析过的生成文件（包括上一版备忘录）与报价导入的页面。语料指纹（页数 + 字数，`pipeline.ts:81`）因此变了的项目，下次有人点生成备忘录时重新全文深读，不再直接返回旧的完成稿（人发起的既有调用） |
| `src/lib/tender-auto-analysis/reply-resolution.ts:97` | 字面量 `"upload"` | 常量 `USER_UPLOAD_SOURCE` | 无。业主回复是「提问之后新上传的文件」，兜底规则针对的是旧行，这里不需要 |

- 排除原因码沿用 `SYSTEM_GENERATED`，只给系统生成的文件。这个码只出现在 agent 技能写给模型的文件清单文本里（`package-input.ts:761-778`），没有界面显示它；改动前没有测试断言它，本次的新用例断言它。
- 外部链接为什么不标 `SYSTEM_GENERATED`（多维审查 C1）：它们不是系统写的文字，而是采购方的文件、只是青砚没有内容。标成系统文件会让完整性判定不计它们，外部系统建项的项目就从「不完整 / 缺补遗」变成「完整」，这是新的误报。它们仍不进文件包（GATE 5 不变）：按「没有正文」走原来的判定，即使库里残留了正文也不交给模型。外部链接的原因码本来就不准（`NON_TENDER` 等），另起一个原因码要改类型联合与规格，登记为后续任务。
- 完整性判定这样改之后：
  - 只有上传文件时，结果与改动前相同；
  - 只有系统文件时，相关文档数为 0，结论为完整，技能回答「未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）」（`tender-analysis.ts:88-92`，D9）；
  - 只有外部链接时，结论与改动前相同：按标题判为招标相关的链接计入相关文档（如「RFP Office Chairs.pdf」「Addendum No. 2.pdf」，结论为不完整、技能回复「不完整」那一条），判为 NON_TENDER 的不计（如「Tender Notice.pdf」）。
- 来源是别的值（空串、大小写不同、未知值）的文件，判定不认、又不是没有内容的外部链接，所以在技能里同样标 `SYSTEM_GENERATED`、不计入完整性（多维审查挑错复核 B6）。按代码历史没有这种来源值；生产上有没有看生产只读核对第 1 段。
- 否决：
  - 新增 `NOT_USER_UPLOAD` 码：要改类型联合与清单文本，读者只有模型，收益为零。
  - 把外部链接也标 `SYSTEM_GENERATED`（四件套原写法）：外部系统建项的项目被误判「完整」（见上）。
  - 这四处保持不变、只改选包：今后生成文件虽然不进分析，却仍会进 agent 技能与备忘录语料，「系统文字当招标证据」的问题只修了一半。
  - 只改清单的排除、不改完整性判定：有正文的生成文件与报价导入从「被当证据纳入」变成「被排除却算相关文档」，技能对这些项目从判「完整」变成判「不完整」，这是新的退化；投标准备清单造成的误判也留着。
  - 把判定不认的文件的角色直接改判为 NON_TENDER，让完整性判定自动不计：角色会写进给模型的清单（`role=…`），一份报价导入表被写成「不是招标文件」的角色，与它「是报价表、但不是采购方给的」的事实不符；两种排除原因也混在一起。

### D6 已有分析：不迁移、不自动重跑，靠标签与过期提示让人重新分析

**这次合并之后会变的**

1. **执行摘要过期**：
   - 执行摘要取的是项目最新的一份分析，不分状态（`executive-brief.ts:349-359`）。
   - 这份分析处在等待审核或已批准、它的文件清单里有判定不认的文件时，当前文件包的指纹（只算招标文件包的文件）与它记下的指纹不同，执行摘要标为过期（`:222-225`）。隔离库测试第 4 组实测。
   - 显示为工作台「文件有更新，摘要可能过期」（`workbench-command-deck.tsx:196-199`）与情报页「招标文件有更新，建议重新分析」（`project-intel-sections.tsx:372-373`）。这是我们要的恢复提示。
   - 最新一份是失败或未完成的，摘要走失败的分支，不显示过期。FIX-22 四件套记下的 12-3 就是这种情况：最新一份是「AI 分析未完成」，较早的一份待审。这一点我没在生产核实。12-3 的恢复不靠这条提示，见下面的恢复步骤。
   - 反过来，现在「分析之后又生成了文件」的项目被误标过期的情况，从此消失：当前指纹不再算生成文件（隔离库测试第 1 组实测）。
   - **项目里没有任何文件包认的文件时，旧分析不显示过期提示**（挑错复核 A2）：执行摘要只在当前文件包不为空时才算当前指纹（`executive-brief.ts:368-375`），为空时不做过期判断；`executive-brief.ts` 在 Non-Goals 里，不改。这类项目（只有生成文件或外部链接、旧分析纳入过生成文件）只能靠生产只读核对第 3 段的名单与报告 §9 第 2 步第 3 条找回。
2. **旧分析的文件列表**：那份生成文件改标「不是上传的招标文件（重新分析后不再纳入）」（D7）。
3. **旧流程自动入队可能多起一轮分析**。条件：组织没把自动入队改派到一键分析，且旧流程自动入队开关（`TENDER_AUTO_PACKAGE_ANALYSIS_ENABLED`）开着。
   - 下一次文件流水线跑到「全部处理完」时会走自动入队（`process-next/route.ts:172,212,231`）。
   - 新指纹找不到活跃的同指纹分析（`enqueue-package.ts:226-243`；活跃集合不含 APPROVED，见 `enqueue-helpers.ts:8-13`），于是新建一份 PENDING 的完整分析（`:250-284`）。这份就是我们要的恢复，每个受影响的项目只多一轮：它还在进行或等待审核时，之后同指纹的调用都复用它。不受影响的项目指纹不变，不会多起。
   - **限定条件：项目此前没有任何一份分析的指纹等于当前只含招标文件包文件的指纹**。
     - 背景：旧流程不强制新建时，幂等键只由「项目 + 指纹 + 两个版本号」算出（`idempotency.ts:10-23`），而这一列在库里唯一（`schema.prisma:2328`）。
     - 常见的时间线：先只用上传文件分析过一次（R1），之后生成简报、再重新分析（R2）。FIX-19 之后，当前指纹回到 R1 的值。
     - 查重只看进行中的状态（`enqueue-package.ts:62-84`），查不到已被替代或已批准的 R1。于是新建时撞唯一键，并发兜底同样只查进行中状态，原样抛错（`:285-303`）。
     - 文件流水线把这个错误吞掉，只记下错误类型（`process-next/route.ts:51-59`），这一轮建不出来。
     - 重新分析的键里带时间戳（`enqueue-package.ts:461-466`），一键分析的键按作业算（`analysis-run-service.ts:162`），两者都不受影响。
     - 这是既有缺陷，同一项目的指纹回到旧值时都会发生。本次不修（`enqueue-package.ts` 由 FIX-18 改），写进报告「没做的」，另开任务。
   - 改派到一键分析的组织：
     - FIX-18 合并前，自动路径用固定的 `requestId`（`enqueue-package.ts:611`）重放已有任务（`trigger-service.ts:134-145`），不会自动重跑。
     - FIX-18 按它推荐的做法 B 合并后，这类组织上传后、处理完后都不再自动发起分析。
     - 两种情况都要人点卡片的「重新分析」。
   - 生产上两个开关的实际值，仓库里查不到（`docs/QINGYAN_TENDER_FLOW_BASELINE.md:172`）。
4. 已经被页级解析过的生成文件，页面行与正文都保留。但选包、agent 技能、调研树条款员、项目情报、备忘录都不再读它们（D3、D5）。
5. **部署时还在跑的分析与数字员工任务沿用旧文件清单**（多维审查 S7）：页级解析、抽取、V2 分析器输入都按分析记录里记下的文件清单走（`worker.ts:360-379`、`extract.ts:37-60`、`v2-persist.ts:60-124` 按 `run.documents` 读），所以部署前建好清单、部署时还没跑完的那几份，会继续把清单里的生成文件交给模型。它们跑完后同样出现在第 3 条名单里，按恢复步骤重新分析。

**恢复步骤**（写进报告）
1. FIX-19 部署之后，跑 `docs/acceptance/fix-19/prod-check.sql` 的第 3 条（只读），列出受影响的项目。
   - 12-3 应在名单里。
   - 不在时，说明它最新的一份分析没有纳入生成文件，再单独查它较早那份待审分析的文件清单。
2. 逐个打开项目页，按组织走的流程点「重新分析」：
   - 点之前，先按第 4 条记下旧分析上的要求确认与矩阵标注：重新分析之后它们要人重做，合规记忆带不回来。
   - 一键分析组织：点「AI 数字员工 · 投标分析」卡片上的「重新分析」。这一步取消旧任务，按新清单再建（`trigger-service.ts:155-172`）。FIX-18 合并后，这是页面上唯一的发起按钮。
   - 旧流程组织：点分析面板的「重新分析当前投标文件包」。键里带时间戳，不会撞上面的唯一键（`enqueue-package.ts:461-466`）。同一项目 5 分钟内最多 3 次（`constants.ts:17-18`）。
   - 不要等自动入队：它按指纹建键，会撞上面的唯一键。空态的「分析投标文件」也按指纹建键，但它只在项目还没有分析时出现，受影响的项目用不到。
3. 新的分析清单只含招标文件包的文件。在分析面板核对「上传 N · 纳入分析 N」，文件列表里不再有「China Supplier Sourcing Brief」。
4. 提醒做恢复的人：
   - 旧分析上的要求确认、矩阵五态标注不会出现在新分析上，**经合规记忆也带不回来**。合规记忆的候选排除本项目：`bid-fit/route.ts:71`（打开矩阵时的建议）与 `:197`（「采纳全部历史建议」）都传 `excludeProjectId`，`src/lib/tender-compliance-memory/match.ts:79` 跳过来源是本项目的记录。所以「采纳全部历史建议」只带入别的项目的立场。
   - 后果：受影响项目里已经做过的要求确认与矩阵标注，重新分析之后都要人重做。矩阵只显示最新的一份分析（`bid-fit/route.ts:23-29`），新的一份出来后旧标注在矩阵里看不到。所以第 2 步点之前，先在「招标要求」页签把旧分析上已确认的要求和已标的五态记下来（截图或抄下），新的一份出来后逐条重标。旧分析里从生成文件抽出的要求，新的一份里不再有，不用重标。
   - 12-3 与 FIX-13 的修复一起做：先在右上角「项目文件」里对附录 B 点「重新处理」，再重新分析。

**否决**
- 写一次性脚本，把旧分析清单里的非上传文件删掉或改角色：分析结果（事实、要求、章节、引用）已经引用了这些文件的页面，只删清单会让结果与清单对不上；改写记录还会破坏审计。
- 合并后自动对所有受影响项目重跑：会新增模型调用与费用，也和「不补救」的既定做法（FIX-12 / FIX-13 都是人来重新分析）不一致。

### D7 旧分析的标签在展示层改，不改记录

- 分析详情接口在 `route.ts:57-63` 的文档查询里多选 `document` 的 `source`、`blobUrl`、`url`、`contentHash`，只用来判标签。
- 角色标签函数从 `route.ts:122-140` 挪到 `src/lib/tender-auto-analysis/display-labels.ts`，导出成纯函数 `packageDocumentRoleLabel(role, origin)`，并导出标签文案常量 `NOT_TENDER_PACKAGE_ROLE_LABEL`：
  - 判定不认 → 「不是上传的招标文件（重新分析后不再纳入）」
  - 判定认（上传或兜底纳入）→ 照旧的 7 种标签，未知角色仍是「主文件」
- 响应里的 `documents`（`route.ts:182-188`）只改标签的值，不加来源、存储地址、指纹或正文字段（规格的敏感项要求）。
- 面板原样显示接口给的标签（改前 `analysis-panel.tsx:501,529`，改后 `:501,530`）；带这个标签的那一行改成与「未纳入」行相同的琥珀色（`text-amber-700`），按标签文案常量 `NOT_TENDER_PACKAGE_ROLE_LABEL` 判断（多维审查 U14）。
  - 否决：接口多返回一个「不属于文件包」的布尔字段给前端判断：规格要求接口字段不变；标签文案本身就是这个信息。
- 否决：
  - 不改标签，只靠过期提示：12-3 的人在面板上仍看到「China Supplier Sourcing Brief v1 · 主文件」，看不出问题在哪；而且最新一份失败时根本没有过期提示（D6 第 1 条）。
  - 前端按标题猜：标题不可靠，「主文件」本身就是按标题猜错的。
  - 标签函数只看来源：兜底纳入的旧上传会被标成「不是上传的招标文件」，与选包不一致。

### D8 测试：纯函数与接线进 CI，选包用隔离库端到端，先在旧代码上证明会失败

**新增 `src/lib/files/__tests__/document-source.test.ts`**（不用库，进 `scripts/test-ci-unit.sh`）
- 判定的真值表：上传（不看存储内容与目录）；四种系统来源；未知来源（空串、`Upload`、`UPLOAD`、` upload` 等）；旧数据兜底的各种组合（有存储地址 / 只有指纹 / 来源为空 / 没有存储内容 / 只有空白 / 在 `/generated/` 或 `/quote-imports/` 下 / 旧 public store 完整地址 / 没有存储地址时按 `url` 判 / 有存储地址时不看 `url`）。
- 角色标签函数：判定不认的文件给新标签；上传文件 7 种角色的标签与改动前相同；兜底纳入的旧上传照旧标签。
- 写入端源码断言：
  - `src` 非测试代码里新建 `ProjectDocument` 的恰好是 6 个文件；没有原生 SQL 写这张表。
  - 上传接口写常量，存储路径不在系统目录下。
  - 四个系统写入方的来源值与存储目录分别是 `generated` + `generated/`、`generated_customer_quotation` + `generated/`、`ai_checklist`（无存储地址、无指纹）、`quote_import` + `quote-imports/`。
  - 外部 API 的 `createMany` 不写来源、存储地址与指纹。
  - `src` 非测试代码里不再有 `source: "upload"` 字面量。
- 读取端接线断言：
  - 选包查询选了四列，来源判定出现在 `readBlobBuffer(` 与类型判断之前；页数上限的写法不变（`obs-p4-page-limit` 的源码探针仍匹配）。
  - 就绪的候选按判定过滤、取数映射带三列。
  - 覆盖、agent 技能（含取数）、项目情报（先过滤再取 10 份）、备忘录、业主回复都引用共享判定或常量。
  - `package-input.ts` 里不再有 `SYSTEM_SOURCES`，`intelligence-extractor.ts` 里不再有 `not: "ai_checklist"`。
  - 分析详情接口引用标签函数，响应的 `documents` 映射里只有五个键。

**扩既有测试**
- `package-ready.test.ts`：辅助函数默认 `source: "upload"` 与上传形状的存储地址；加用例「待解析的外部链接、生成文件、客户报价、报价导入、投标准备清单不挡就绪、不计数」「只有系统文件 → 没有文件包」「兜底：旧上传计入候选；存在 `/generated/` 下的不计」。
- `package-coverage.test.ts`：加混合来源的用例「上传 2 · 纳入分析 2」、兜底计入、纯函数调用不给来源时按上传算。
- `input-completeness.test.ts`：辅助函数 `inv` 已默认 `source: "upload"`（`:29-48`）。新增四组用例：
  - 上传 RFP（有正文）+ 被解析过的生成简报 + 被解析过、正文含单价的报价导入表 + 投标准备清单 → 结论为完整，相关文档数 1，纳入数 1，原因里没有「相关文档 N 份中仅 M 份纳入分析」。改动前这一组失败。
  - 生成文件、报价导入、投标准备清单、没有内容的外部链接标 `SYSTEM_GENERATED`，上传照旧。
  - 兜底：旧上传照上传纳入；`/generated/` 下的排除。
  - 正文含「Addendum No. 1」的生成文件 + 上传 RFP → 补遗覆盖率 1、原因里没有补遗；只有系统文件 → 结论为完整、纳入数 0。

**新增 `src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts`**（隔离库，没有隔离库时跳过）

| 组 | 夹具 | 断言 |
|---|---|---|
| 1. 12-3 复现 | 上传「RFP Window Coverings.pdf」「Pricing Form.pdf」（已解析、有指纹、有页面）；有指纹的生成简报；正文含「我方报价：」「中标价：」的内部项目分析；客户报价 PDF；报价导入 xlsx；待解析、无指纹、无存储地址的外部链接 PDF；投标准备清单；无指纹、存储里真有文件的生成文件（本地存储） | 选包恰好两份上传；主文件只有 RFP、没有分类歧义提示；无指纹的生成文件选包后指纹仍为空；带「缺指纹即失败」的选包不抛错；就绪为已就绪、文件数 2；指纹只由两份上传算出；覆盖「上传 2」、排除明细为空；agent 技能清单只纳入两份、其余 7 份 `SYSTEM_GENERATED`、完整；旧流程入队只含两份、无歧义提示；按清单交给分析器的页面里没有「我方报价」「中标价」与简报；分析完成后再生成一份文件，执行摘要不显示过期 |
| 2. 旧数据兜底 | 不写来源（落库 `external_link`）的四份：有指纹 + 上传形状存储地址；`/generated/` 下、无指纹、存储里真有文件；待解析、无存储内容；只有指纹 + 外部链接 | 带「缺指纹即失败」的选包恰好是第一、四份；`/generated/` 下那份不被读、不补写指纹；就绪已就绪、文件数 2；覆盖「上传 2」；agent 技能同一口径 |
| 3. 只有系统文件 | 生成简报 + 投标准备清单 | 文件包为空、就绪「没有文件包」；旧流程入队原因 `no_package_documents`，不建分析记录 |
| 4. 旧分析 | 两份上传 + 生成简报；一份等待审核的旧分析，清单含三份（简报记为 PRIMARY），指纹含简报 | 经真实路由处理函数（带会话）`GET …/runs/:runId`：简报标「不是上传的招标文件（重新分析后不再纳入）」、角色值仍是 PRIMARY；两份上传标「主文件」「报价」；每项恰好五个键；执行摘要显示过期 |

- 上传的第二份用「Pricing Form.pdf」不用「Addendum 1.pdf」：选包的角色判定不按文件名判补遗（`package.ts:45-48`），「RFP」加「Addendum 1」两份上传文件本身就会出「2 份被判为主文件」的歧义提示。换成「Pricing Form.pdf」（判为报价）之后，改动后没有歧义提示，改动前生成文件、报价导入等也判为主文件，一定有歧义提示。
- 本地存储目录用 `PRODUCT_CONTENT_LOCAL_STORE_DIR` 指到系统临时目录下本测试独有的子目录，结束时删掉。不设的话，默认写到当前目录下的 `.data/product-content-blobs`（`blob-access.ts:42-47`）。无指纹、有存储地址的夹具都在本地存储里真放了文件，改动前的代码读它时不会落到远端存储。
- 在只有测试、没有改动的代码上运行，必须有用例失败（实测 22 项失败，输出贴进报告）。

**扩 `src/lib/tender-workforce/__tests__/t1b-integration.test.ts`**
- 夹具 `:97-120` 的两份文件补 `source: "upload"`。它们现在没写来源（落成 `external_link`），但有指纹、存储地址不在系统目录下，兜底规则也会纳入；补上是为了不靠兜底。
- 在同一个建项辅助函数里再加一份 `source: "generated"`、有指纹、有页面、存储在 `generated/` 下的「China Supplier Sourcing Brief v1」。断言：
  - workforce 校验输入这一步的清单 `documents.length` 为 2、清单里没有它；canonical run 的文件清单也是 2 份；
  - 旧流程用例（T1B-14，`:830-842`）新项目入队结果的文件数为 2、清单里没有它。
- 这个测试不断言分类歧义，「RFP」加「Addendum 1」的夹具标题不用改。

**多维审查后补的测试**（每条先在改动前的代码上确认会失败，见报告 §5.6）
- `document-source.test.ts`：真值表加「文件名里带 generated（不是目录）→ 进包」「`EXTERNAL_LINK` → 不进包」与 `isContentlessExternalLink` 的真值；写入方扫描补 `createManyAndReturn`、嵌套 `documents: { create … }`、`update` / `updateMany` / `updateManyAndReturn` / `upsert` 改写来源 / 存储地址 / 链接、原生 `UPDATE`；项目情报与备忘录的源码断言改成锚定调用；分析面板琥珀色与技能回复的源码断言。
- `input-completeness.test.ts`：外部链接的原因不是 `SYSTEM_GENERATED`；上传 RFP + 两份待解析外部链接（Tender Notice / Addendum No. 2）→ 不完整、补遗覆盖率 0；只有外部链接 → 不完整；残留正文的外部链接不纳入。
- `enqueue-outcome.test.ts`：重新分析空文件包的提示。
- `package-source-db.isolated.test.ts` 加：强制纳入生成文件的报错；调研树条款员取页；兜底组加「只有存储地址、没有指纹」的旧行（补写指纹、进包、上传 3）与「有指纹、存在 `/generated/` 下」的旧行（不计、不进）；只有系统文件时一键分析校验输入、重新分析的提示、agent 技能的回复；只有外部链接时技能照旧判不完整；已批准的旧分析也显示过期；项目情报（本机假模型服务，先建 10 份生成文件再建 1 份上传）与备忘录 v2（注入假的模型调用）交给模型的内容；跑 `prod-check.sql` 核对四段的口径与输出里没有文件标题；旧流程自动入队只多建一份、再触发复用。
- 挑错复核后（第二轮修订）：`package-source-db` 第 3 组加「上传了但全被排除」（120 页 / 解析失败 / jpg）三个项目的重新分析提示与「上传的扫描件读不出文字」的技能回复；第 2 组加存储地址为空串、指纹只有空格的两份外部链接，`prod-check.sql` 第 2 段去掉 `NULLIF(btrim(…))` 的变异（SQ1）因此被抓住。
- 测试变异复核：I01 / I02 / I04（项目情报先取 10 份再过滤、正文查询不用过滤结果、把系统文件拼回去）、M01 / M02（备忘录不过滤、页面查询绕开过滤结果）、C04（覆盖取数丢存储地址）、A05（技能取数丢存储地址）、P15（系统目录去掉斜杠）与按新写法改写的 P06（`external_link` 比较忽略大小写）都被抓住。
- 已知限制（多维审查 T5，不改）：分析详情接口展开 `document`（L04 变异）只有隔离库测试抓得到，CI 不跑隔离库，这是项目既有设置。

**否决：只做纯函数测试**
- 选包、就绪、指纹都是带库的取数函数，生产问题恰好出在取数那一步。
- 只有隔离库端到端能证明真实的行进不进包。

**不用改的既有夹具**（逐个核对过，并在本分支上跑过）
- `page-parse-nul-db.isolated.test.ts`（FIX-13）与 `src/lib/projects/__tests__/files-access-db.isolated.test.ts`（FIX-17）都写了 `source: "upload"`。
- `intel-bidpackage-access-db.isolated.test.ts`（FIX-21）、`research-branches-db.isolated.test.ts`（TREE-3）、`web-next-step-db.isolated.test.ts`、`corporate-memory/__tests__/t3-integration.test.ts`、`collab-wiring.test.ts` 建的文件有的没写来源，但它们不断言选包、就绪、覆盖、agent 技能的结果；本分支上全过。
- `scripts/` 下的手工 e2e 不在门禁里；其中会走选包的几个都写了 `upload` 或经上传接口建文件。

### D9 两处「没有可分析的招标文件」的说法（多维审查 U8 / U9）

- 「重新分析当前投标文件包」遇到空文件包：后端 `reanalyzeTenderPackage` 回的原文是「未找到可分析的投标 PDF（需 parse 完成且有内容指纹）」，本 change 之后只有系统文件或外部链接的项目都会碰到它，看不出该做什么。改在 `enqueue-outcome.ts` 的 `normalizeReanalyzeResult`：码为 `no_package_documents` 时换成「没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。」（常量 `REANALYZE_NO_PACKAGE_MESSAGE`），其它码照旧优先透传后端原文。
  - 空文件包不一定是没上传：上传的文件超过包分析的单文件页数上限、解析失败、格式不支持（如 jpg）时也是空的，所以这句不说「还没有」，先叫人看分析面板文件清单里「未纳入」的原因（挑错复核 A1 / B4；隔离库第 3 组用 120 页、解析失败、jpg 三个项目断言）。
- agent「标书分析」技能没有可分析文件、判定为完整时：「未找到可分析的标书/招标文档，无需分析」改为「未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）」。上传了却读不出文字的扫描件、不像招标文件的文件也会落到这条，所以不预设没上传（隔离库第 3 组用扫描件断言）。判定为不完整的那条回复不变。
- 否决：第一轮的「这个项目还没有可以分析的招标文件：请先…上传」与「…：请先在「项目文件」上传招标文件」：对已上传、却全被排除或读不出文字的项目说错了（挑错复核 A1）。
- 否决：改 `enqueue-package.ts` 里的原文：FIX-18 要改这个文件。
- 否决：顺手统一「分析投标文件」「一键分析」的说法：码表那句（「暂无有效的招标 PDF 文件，请先上传投标文件」）招标 / 投标混用、docx / xlsx 也能分析，改它会动到 FIX-18 的提示与各入口的测试；登记为后续任务。

## 相邻改动与合并顺序

- 已合并、本 change 合入后核对过的：FIX-13（#546）、FIX-17（#548）、FIX-21，以及之后的 FIX-14 / 23 / 24 / 25 / 26a、CHAIN-2b–4d、BIDPAGE-1–6、TREE-1–3、RFQ-PDF-1。它们都不改本 change 改的判定位置；RFQ-PDF-1 改了生成入口的种类（Context）。
- FIX-20（#607，`tender-job-synthesis-degrade`）已在本 change 之前合并，本分支合入后它的 `synthesis-degrade-db.isolated`、`job-failure-surfacing-db.isolated`、`job-failure-surfacing` 都跑过、全过；FIX-26 主体（#588）也已合并。
- 还没合并、文件可能相邻的：FIX-18、FIX-22、FIX-16、FIX-15、FIX-20b。文本冲突只可能在 `scripts/test-all.sh` / `scripts/test-ci-unit.sh` 的注册行附近。FIX-15 的 verify 写「`t1b-integration.test.ts` 通过数不变」，本 change 先改了这个测试（40 → 43 项），它的基线以合入 FIX-19 之后的 main 为准。
- FIX-19 合并之后，FIX-18、FIX-22 与并行会话 BIDPAGE 的隔离库夹具，凡建 `ProjectDocument`，都要写 `source: "upload"`。没写的落成 `external_link`：有存储地址或指纹、存储地址不在系统目录下的仍被兜底纳入；两样都没有的不进文件包、覆盖清单也不计。由协调人转告。

**FIX-18**（`tender-analysis-single-entry`）
- 改的文件：`enqueue-package.ts`、`enqueue.ts`、`enqueue-outcome.ts`、`trigger-service.ts`、新增 `single-entry.ts` 与 `agent-card-view.ts`、`agent-card.tsx`、`analysis-panel.tsx`、两个接口。本 change 一个都不碰。
- 它对本 change 的影响：
  - 它推荐的做法 B 删掉「自动入队改派一键分析」与固定 `requestId`（`enqueue-package.ts:587-621`）。合并后 D6 第 3 条里「改派组织」那一条随之改变：这类组织不再自动发起。D6 已按两种情况写。
  - 它让旧流程的发起在一键分析有一单在跑（包括等人处理）时返回 409。一键分析组织的恢复本来就走卡片，不受影响。
  - 它的卡片多返回 `packageHint`，用到就绪判断与覆盖计数。FIX-19 先合并后，这两样都只算招标文件包的文件，提示句不用改；生成文件不会再让卡片说「文件已就绪」或「还有 N 个没纳入」。
  - `ReadinessRow` 的 `hasBlob` 换成了 `source` / `blobUrl` / `url`（D3）；FIX-18 若构造这个类型，要按新字段写。
- 本 change 对它的要求：FIX-18 新写的 `single-entry-db.isolated.test.ts` 建的每一份 `ProjectDocument` 夹具都写 `source: "upload"`。
- 选包函数仍是 FIX-18 两条入口共用的那一个，选包规则自动适用于它留下的入口。

**FIX-22**（`tender-requirements-tab-converge`）
- 改的文件：`bid-fit/route.ts`、`bid-fit/translate/route.ts`、新增 `requirement-matrix.ts` / `requirement-matrix-write.ts` / `zh-backfill.ts`、`bid-fit-matrix-card.tsx`、`analysis-panel.tsx`、`requirements-tab.tsx`。本 change 一个都不碰。
- 它对本 change 的影响：
  - 它写明分析面板的覆盖清单那一块「一字不改」。D7 的新标签就显示在这一块的文件列表里（`analysis-panel.tsx:501,529`）。FIX-22 合并后，这份带角色标签的文件列表必须仍在，否则旧分析的问题又看不出来。
  - 它让矩阵读最新一份分析。受影响项目重新分析之后，矩阵显示新的一份，旧分析上的标注不带过去；合规记忆的候选排除本项目，也带不回来，要人重标（D6 恢复步骤第 4 条）。
  - 它不改分析详情接口 `runs/[runId]/route.ts`，与 D7 不冲突。
- 本 change 对它的要求：`requirements-tab-converge-db.isolated.test.ts` 若建 `ProjectDocument` 夹具，写 `source: "upload"`。

**FIX-16**（`tender-analysis-incomplete-notes`）
- 也改 `runs/[runId]/route.ts`，响应多一个 `incompleteNotes`。本 change 改同一文件的文档查询（`:57-63`）与标签函数（`:122-140`，挪走后改为引用），段落不同。FIX-16 排在后面，由它手工合并。
- FIX-16 的四件套指出 agent「标书分析」技能会当场重算完整性喂给模型。本 change 改的正是这个判定的相关文档口径（D5），两者的改动点不重叠。

**FIX-21**（已合并）
- 它新增的目录守卫测试 `src/lib/projects/__tests__/project-routes-guard.test.ts` 覆盖整个 `src/app/api/projects/[id]/`，本 change 改的 `files/route.ts` 与 `tender-analysis/runs/[runId]/route.ts` 都在里面。本 change 只在守卫之后改常量、查询字段和标签，不动守卫；本分支上 98 项全过。
- TASKFLOW「FIX-21 后续 1」引用的 `intelligence-extractor.ts:346-369`，本 change 在它前面加了 11 行，改为 `:357-380`（tasks 7.1）。

## 与八条硬纪律的关系

1. **零 schema**：遵守。不加字段、不加表、不写迁移，判定只用既有的 `ProjectDocument.source`、`blobUrl`、`url`、`contentHash`。
2. **出站先审批**：不涉及，没有对外发送。
3. **禁止第三套队列**：不涉及。不新增队列、调度或 worker；入队与取代逻辑不动。
4. **脱敏**：遵守，而且更严。
   - 内部生成文件与客户报价 PDF 里有我方报价、预估金额、中标价。它们不再经文件包进入以下几处（规格「系统生成文件里的我方报价与估值」一条）：
     - 分析结果
     - 综合解读（它会进投标草稿的模型提示，`src/lib/tender-bid-draft/gather.ts:201` → `synthesize.ts:73`）
     - 备忘录语料
     - 项目情报
     - agent 技能交给模型的文件
   - 分析详情接口只改标签的值，不新增来源、存储地址或正文字段。
   - 不改 `src/lib/muse-bridge/**`。
5. **不爬登录页**：不涉及。外部链接照旧不抓取。
6. **邮箱分离**：不涉及。
7. **确定性优先**：遵守。
   - 来源判定是等值比较加子串判断，完整性判定的改动是查表式的过滤，不新增模型调用。
   - 项目情报、备忘录、agent 技能的模型输入只会变少。
   - 不新增模型调用。三种既有调用会多跑一次（多维审查 S6）：受影响项目的重新分析（人发起；D6 第 3 条的情况——没改派、旧流程自动开关开着——会自动多起一轮，走既有的自动路径）；语料变了的项目下次生成备忘录整篇重读（人发起）；以前被可分析类型的外部链接挡住的项目，现在点分析能走下去（人发起）。反过来，报价导入、生成文件不再让备忘录语料与指纹变化，之后这类重读与过期提示都少了，总数更少。
8. **测试注册**：
   - `document-source.test.ts` 注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。
   - `package-source-db.isolated.test.ts` 注册进 `scripts/test-all.sh`，写法同 `requirement-batch-confirm-db.isolated.test.ts`（`test-all.sh:637`）。
   - `bash scripts/check-test-registry.sh` 通过，不动 `ci/test-registry-baseline.txt`。

## 验证方式

- `npx tsx src/lib/files/__tests__/document-source.test.ts`：真值表、标签、写入端与读取端的接线断言全过。
- 以下测试全过：
  - `npx tsx src/lib/tender-auto-analysis/__tests__/package-ready.test.ts`
  - `package-coverage.test.ts`
  - `package-fingerprint.test.ts`
  - `obs-p4-page-limit.test.ts`（它的源码探针 `:101-110` 仍要匹配 `package.ts`）
  - `npx tsx src/lib/tender-understanding/__tests__/input-completeness.test.ts`（含 D8 的新用例）
  - `npx tsx src/lib/tender-auto-analysis/__tests__/enqueue-outcome.test.ts`
  - `npx tsx src/lib/tender-analyst-memo/v2/__tests__/memo-v2.test.ts`
  - FIX-17 `files-route-guard.test.ts`、FIX-21 `project-routes-guard.test.ts`
- 隔离库：
  - `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 全过；在只有测试的代码上失败，输出贴进报告。
  - `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-workforce/__tests__/t1b-integration.test.ts` 全过。
  - FIX-20 的 `synthesis-degrade-db.isolated`、`job-failure-surfacing-db.isolated`，TREE-3 的 `research-branches-db.isolated` 全过（条款员取页跟着 D5 变）。
  - 测试变异复核（D8）：在副本里逐个打 I01 / I02 / I04 / M01 / M02 / C04 / A05 / P15 / P06b，跑 `document-source`、`package-source-db`、`package-coverage`、`input-completeness`，每个都有用例失败。
- 门禁：
  - `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck`
  - `npm run lint:baseline`
  - `bash scripts/check-test-registry.sh`
  - CI 环境变量下 `npm run test:ci`
  - `bash scripts/test-runtime-architecture.sh`
  - `npm test`，与既有失败清单对照无新增
  - `npx openspec validate tender-package-exclude-generated --strict`、`npx openspec validate --specs --strict`
  - 归档演练：在仓库副本里 `openspec archive tender-package-exclude-generated --yes` 后 `openspec validate --specs --strict` 全过（新主规格带 Purpose）
  - `git diff origin/main -- prisma/ package.json package-lock.json vercel.json openspec/config.yaml openspec/specs .claude/launch.json` 为空
- 本机手工复现（上传两份 PDF → 一键生成 → 发起分析）由隔离库测试第 1 组覆盖：它走的是同一个选包、入队、指纹与覆盖函数，并经真实路由处理函数读分析详情。本机没有可登录的前端会话与 PDF 渲染环境，不另截图（报告「没做的」）。

## 生产只读核对（由有生产只读权限的人执行；只有 SELECT）

可直接执行的版本：`docs/acceptance/fix-19/prod-check.sql`，四条包在 `BEGIN READ ONLY; … ROLLBACK;` 里，`psql -f` 即可，每行第一列是段号。2026-11-22 23:30 UTC 交给 Lucas 的是旧版，一直没有结果；多维审查后改了第 2、3 条（下面），没有再交。

**不再是合并前提**（协调会话 2026-11-29 按推荐定，Lucas 授权）：判定已经把第 2 条查的那类行写成兜底规则（D1），结果是什么都不影响合并。四条都在**合并部署后跑一次**，结果贴到 PR #610 的评论里或发给协调会话：
- 第 1 条（来源值分布，含有存储地址 / 有指纹的行数）：看有没有 `upload`、`external_link` 与四种系统来源以外的值。有就说明还有判定不认的写入方（仓库历史里没有），另开任务。
- 第 2 条：**被兜底规则纳入的旧行**，条件与判定函数的兜底逐条相同（来源为空或 `external_link`；`NULLIF(btrim(…), '')` 处理空串与只有空白；存储地址没有时取链接）。预期为 0（Context 的历史核对）。不为 0 时交项目负责人逐行核对（这些行在文件抽屉的「外部链接」分组下）：是真上传就不用管（已经照常进包）；不是就另开任务处理那几行，并把「文件抽屉按来源分组」的后续任务提前。
- 第 3 条：最新一份分析纳入了招标文件包以外的文件的项目，按 D6 恢复步骤逐个重新分析。「招标文件包以外」用同一判定写：兜底纳入的旧行算上传，不进名单。
- 第 4 条：现在被可分析类型的外部链接挡住分析的项目，上线后这些项目有上传文件就能手动分析。
- 输出里**没有文件标题、正文、存储地址或链接原文**（多维审查 S2；参照 FIX-26 去掉报价单标题的做法）：第 2 条只出文件编号与项目编号，第 3 条出「来源/角色」汇总、计数与文件编号。项目名仍出，用来找项目。
- 隔离库测试 `package-source-db.isolated.test.ts` 第 6 组在本机跑这个文件，断言四段的口径与「输出里没有任何夹具文件的标题、存储地址或链接」。

SQL 原文以 `docs/acceptance/fix-19/prod-check.sql` 为准（不在这里复制一份，免得两处不一致）。

- 否决：第 2 条保留「来源不是 upload」的写法（把系统来源也列进来）：那样列出的不全是兜底纳入的行，负责人要再按来源筛；系统来源里的异常值第 1 条的分布就能看到。
- 否决：第 3 条保留文件标题：标题可能带客户名、报价单号；有文件编号就能在项目里找到那份文件。

## Risks / Trade-offs

- **代码之外写进来的、来源不是 upload 的真上传**（手工修数、脚本）→ 若来源为 `external_link` 且有存储内容、不在系统目录下，已被兜底纳入；若是别的来源值，不进包。合并后跑第 1、2 条核对，按「生产只读核对」一节处理。
- **兜底按存储路径判，路径约定一变就会误判** → 系统写入方的存储目录写进了 `document-source.test.ts` 的断言，改目录会先让测试失败；它们的来源值本来就不是 `external_link`，兜底只影响来源为空或 `external_link` 的行。
- **兜底纳入的旧上传在文件抽屉里仍显示在「外部链接」下**，而分析面板把它计入「上传 N」（D4）→ 只是显示，另开任务按来源分组时一并处理。按代码历史预期没有这种行。
- **报价导入的文件不进分析后，有人习惯把招标文件经报价工具导入** → 报价导入只收供应商报价（xlsx / xls / csv / pdf），产物进报价引擎的成本行，不是招标文件的入口；招标文件只能从项目文件上传。报告里写明。
- **用户把下载下来的生成 PDF 再上传回项目** → 它的来源是 `upload`，会进文件包。按来源判定挡不住这种情况。报告里写明「生成文件不要再上传」。
- **受影响的旧分析显示过期**（最新一份处在等待审核或已批准时）→ 这正是要的提示；数量由第 3 条 SQL 给出。
- **旧流程自动开关开着、没改派的组织，受影响项目各多一轮分析** → 有界（每个项目一轮），而且是需要的恢复；生产开关的值留给人确认。
- **受影响项目重新分析后，旧分析上的要求确认与矩阵标注要人重做** → 合规记忆的候选排除本项目（`bid-fit/route.ts:71`、`:197`），带不回来。点「重新分析」之前先记下（D6 恢复步骤第 2、4 条）；工作量由第 3 条 SQL 名单上的项目数决定。
- **同一类项目的自动入队会撞唯一键、建不出那一轮**（D6 第 3 条的限定条件）→ 不出错页，只在日志里留错误类型；恢复按 D6 的步骤点「重新分析」。既有缺陷另开任务。
- **外部链接让文件流水线反复空转的既有问题仍在**（`parse-content.ts:98` 没有存储地址就直接返回，`project-file-manager.tsx:169` 的循环不结束）。自动入队对这类项目也因此不触发。→ 不在本次，另开任务；第 4 条 SQL 能看出生产上有没有这种行。
- **网页「下一步」与投标工作区仍按全部文件判「有招标文件」**（proposal「Out of scope」）→ 只影响提示文字，另开任务。

## 留给 GATE

1. **判定口径**
   - **已定（协调会话 2026-11-29 按推荐定，Lucas 授权「按照你的推荐来做」）：白名单 + 旧数据兜底**，规则见 D1。取代 2026-11-22 定的「A 白名单 `upload`」。
   - 被否决的备选：纯白名单（没有生产数据，可能漏旧上传）；纯黑名单（新入口忘了加黑名单会把系统文字当证据）。
2. **生产只读核对的位置**
   - **已定（协调会话 2026-11-29 按推荐定，Lucas 授权）：第 1、2 条不再是合并前提，改为合并后跑一次核对**。第 2 条列出的就是被兜底规则纳入的旧行，交负责人核对（「生产只读核对」一节）。取代 2026-11-22 定的「A 先停：第 2 条为 0 之前不合并」。
   - 被否决的备选：继续等结果再合并（查询交出去一周拿不到结果，12-3 一类问题在生产上继续发生）；照纯白名单上线、让人重新上传第 2 条列出的文件（补之前这些文件不进分析）。
3. **受影响旧分析的恢复**
   - **已定（按推荐，Lucas 2026-11-22 授权）：A 人逐个点「重新分析」。** 名单来自部署后跑的第 3 条；D6 恢复步骤照此写。
   - A 人逐个点「重新分析」，名单来自第 3 条 SQL（推荐）：
     - 一键分析组织点卡片的「重新分析」；
     - 旧流程组织点面板的「重新分析当前投标文件包」；
     - 不等自动入队，因为它可能撞幂等键（D6 第 3 条）。
     - 代价：受影响项目已做的要求确认与矩阵标注要人重做，合规记忆带不回来（D6 恢复步骤第 4 条）。B 同样建新的一份，代价相同。
   - B 写一次性脚本自动重跑：新增模型费用，也与 FIX-12 / FIX-13「不补救、人来重跑」的做法不一致。
   - C 不处理，只靠标签和过期提示：旧分析里的生成文件内容仍留在事实与要求里，直到有人重跑；最新一份失败的项目（如 12-3）连过期提示都没有。
   - 同时接受 D6 第 3 条：没改派、旧流程自动开关开着的组织，受影响项目可能自动多起一轮。另一个选项是在入队里压住这一轮，但那要改 `enqueue-package.ts`，与 FIX-18 冲突，而且这一轮本来就是需要的恢复。
4. **报价导入的供应商报价不进招标文件包**
   - **已定（按推荐，Lucas 2026-11-22 授权）：A 排除。**
   - A 排除（推荐）：它是供应商对我方的报价，不是采购方的招标要求；纳入会把供应商价格当成招标事实抽取。
   - B 纳入：要在判定里加 `quote_import`。
5. **外部链接（BidToGo 建项带的链接）不进招标文件包**
   - **已定（按推荐，Lucas 2026-11-22 授权）：A 排除。** 兜底规则下，没有存储内容的外部链接照样不进。
   - A 排除（推荐）：青砚没有它的内容，本来就分析不了；现在可分析类型的外部链接会让整个项目的分析失败。
   - B 保留现状：要在判定里加例外，项目继续被挡住。
   - BidToGo 现在还推不推标，仓库里查不到（`docs/QINGYAN_TENDER_FLOW_BASELINE.md:174`）。

## Migration Plan

- 没有开关，合并即在生产生效；也没有数据迁移。
- 合并部署后：跑 `docs/acceptance/fix-19/prod-check.sql` 的四条（只读）：
  - 第 1、2 条核对来源值与被兜底纳入的旧行，第 2 条不为 0 时交项目负责人逐行核对；
  - 第 3 条拿到受影响项目名单，按 D6 的恢复步骤逐个点「重新分析」：一键分析组织点卡片「重新分析」，旧流程组织点面板「重新分析当前投标文件包」；
  - 第 4 条看被外部链接挡住分析的项目。
- 回退：revert 本 PR 即可。没有写任何数据；回退后生成文件重新进包，旧行为全部恢复。
