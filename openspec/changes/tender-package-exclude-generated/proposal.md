# Proposal：系统生成的文件不进招标文件包（FIX-19）

TASKFLOW：FIX-19（`docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md`「Phase F（续）— 情报串联」表；2026-11-22 生产实测修复）

> 开工前提：
> - 开工时把 main `6caa3a99` 合入本分支（含 FIX-13 #546、FIX-17、FIX-21，以及之后合并的 FIX-14 / 23 / 24 / 25 / 26a、CHAIN-2b–4d、BIDPAGE-1–6、TREE-1–3、RFQ-PDF-1 等），写完后又合入 `a0b13e53`（FIX-20、CHAIN-2e、TREE-4）。本 change 的行号都按 `a0b13e53` 写。
>
> 生产只读核对（`docs/acceptance/fix-19/prod-check.sql`）**不再是合并前提**：
> - 2026-11-22 23:30 UTC 交给 Lucas 的只读查询一直拿不到结果。协调会话 2026-11-29 按推荐定（Lucas 授权「按照你的推荐来做」）：把第 2 条查的那类行直接写进判定（白名单 + 旧数据兜底，见 design D1），不再等数据。
> - 第 1、2 条改为**合并后跑一次核对**：第 2 条列出的来源为 `external_link` 的行就是被兜底规则纳入的旧行（预期为 0；有的话预期都是真上传），交负责人核对。第 3、4 条照旧，第 3 条是部署后重新分析的名单。

## Why

生产实测（2026-11-22，项目「12-3」）：「一键生成文档」生成的「China Supplier Sourcing Brief v1」被当成招标文件包的「主文件」纳入分析。原因是选包只看文件类型和解析状态，不看文件从哪来：生成文件、客户报价 PDF、报价导入的供应商报价只要是可分析的类型就会进包，标题不像招标文件的一律默认判成主文件。

## What Changes

- 新增一个文件来源判定（纯函数 + 常量）。招标文件包只认两类文件：
  - 来源为「用户上传」（`source = "upload"`，只有项目文件上传接口写它）；
  - 旧数据兜底：来源没有值（null）或恰好为库里的默认值 `external_link`（空串、大小写不同都算别的来源值）、有存储内容（存储地址或内容指纹去掉首尾空白后不为空）、存储地址（没有时取文件链接）不在 `/generated/`、`/quote-imports/` 下的旧文件。
  - 系统生成的四类来源（`generated`、`generated_customer_quotation`、`ai_checklist`、`quote_import`）与任何别的来源值一律不是招标文件。
  - 上传接口改为写判定模块里的常量。
- 改选包：两条分析入口共用的选包逻辑第一步按这个判定过滤。被过滤掉的文件不进候选，不读它的存储内容，也不补写内容指纹。以下几处都经这一处：
  - 一键 AI 分析（workforce）
  - 分析面板的「分析投标文件」与「重新分析当前投标文件包」
  - 上传后自动入队
  - 执行摘要算当前指纹
- 改就绪判断：自动入队的「文件包已就绪」只看招标文件包认的文件。可分析类型（如 pdf）的外部链接没有可读内容，会永远停在待解析。从此它不再让就绪判断卡在「仍在处理」，也不再因为缺内容指纹让一键分析、分析投标文件、重新分析整次失败。
  - 自动入队对这类项目仍然不会触发，原因在文件流水线。流水线每次先挑中这份待解析的外部链接（`process-next/route.ts:111-120`），解析函数见它没有存储地址就直接返回（`parse-content.ts:98`），于是每次都返回「解析」这一步、`done` 为 false，走不到自动入队。这个既有问题不在本次（见 Out of scope）。
- 改覆盖清单「上传 N」的计数：改用同一判定。来源为 upload 的行与系统来源的行计数不变；兜底纳入的旧行从「进包却不计」变为计入，与选包一致。
- 改 agent「标书分析」技能：
  - 文件清单里，系统生成的文件（四种系统来源，或存在系统目录下的）一律标为排除（原因 `SYSTEM_GENERATED`）。原来只排除投标准备清单。
  - 完整性判定（相关文档数、补遗数、覆盖率、「不完整」的结论与原因）不再计入这些系统文件。原来被排除的投标准备清单仍算在「相关文档」里，有这份清单的项目一律被判「不完整」。
  - 没有存储内容的外部链接（外部系统建项带来的）不进文件包，但在技能里照旧按角色与解析状态给排除原因、照旧计入相关文档与补遗：外部系统建项的项目仍提示「不完整 / 缺补遗」，与改动前相同。
  - 技能取数多带存储地址与文件链接（兜底规则要用）。
  - 调研树条款员经这个技能的文件包取招标页（`src/lib/tender-research-tree/deps.ts:342-367` → `clauses-run.ts:111`），从此也不读生成文件、客户报价与报价导入的页面。已归档的 `tender/research-branches` 规格写的「与一键分析同一口径」由此成立。
  - 没有可分析的文件、判定为完整时，回复由「未找到可分析的标书/招标文档，无需分析」改为「未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）」（不预设没上传：扫描件读不出文字也会落到这条）。
- 改项目情报交给模型的文件：只取判定认的文件，先过滤再取前 10 份。原来只排除投标准备清单。
- 改分析师备忘录 v2 的全文语料：只读判定认的文件的页面。原来读项目全部文件。语料指纹因此变了的项目，下次生成备忘录时整篇重新深读。
- 改业主回复匹配：字面量 `"upload"` 换成共享常量，语义不变（仍只认来源为 upload 的新上传）。
- 改分析详情接口：旧分析的文件列表里，判定不认的文件不再标「主文件」，改标「不是上传的招标文件（重新分析后不再纳入）」。上传文件的标签不变。分析面板把这一行显示成与「未纳入」行相同的琥珀色。
- 改「重新分析当前投标文件包」遇到空文件包时的提示：由后端原文「未找到可分析的投标 PDF（需 parse 完成且有内容指纹）」改为「没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。」（空文件包也可能是上传了但全被排除，所以不说「还没有」）（只改 `enqueue-outcome.ts` 的规范化，不碰 FIX-18 要改的 `enqueue-package.ts`）。
- 选包的强制纳入指向判定不认的文件时，明确报「不是上传的招标文件，不能强制纳入」，不再误报「缺少内容指纹」（强制纳入只来自上传接口，正常用不到）。
- 新增测试：
  - 纯函数与写入 / 读取接线断言新开一个测试文件，进 CI 子集。
  - 就绪、覆盖、输入完整性三个既有测试补用例（含旧数据兜底）。
  - 隔离库端到端新开一个文件（含分析详情接口、执行摘要、旧流程自动入队、一键分析校验输入、agent 技能回复、调研树条款员取页、项目情报与备忘录交给模型的内容、生产只读核对 SQL 的输出），在只有测试、没有改动的代码上必须失败。
  - `enqueue-outcome.test.ts` 补重新分析空文件包的提示。
  - `t1b-integration.test.ts` 给夹具补上 `source: "upload"`，并加一份生成文件，断言 workforce 清单与旧流程入队都不含它。

## Capabilities

### New Capabilities

- `tender/analysis-package-inputs`：规定招标文件包由哪些文件组成，即只纳入用户上传的文件（含旧数据兜底）。同时规定：
  - 就绪判断与内容指纹只算这些文件；
  - 读招标全文的其它地方用同一口径：项目情报、分析师备忘录、agent 标书分析技能（包括它的完整性判定）、经这个技能取页的调研树条款员；
  - 旧分析里不该纳入的文件怎样标明。

### Modified Capabilities

无。理由：
- 已归档的主规格里没有招标文件包组成的要求。
- FIX-13 新增的 `tender/analysis-package-coverage` 规定覆盖清单的排除明细，本次不改它的要求；「上传 N」只计招标文件包认的文件，写在新能力里。
- `tender/web-next-step`、`tender/bid-workspace` 里「有没有招标文件」的口径本次不改（见 Out of scope）。

## Impact

- 代码：
  - 新增 `src/lib/files/document-source.ts`。
  - `src/app/api/projects/[id]/files/route.ts`：写入来源改用常量。
  - `src/lib/tender-auto-analysis/package.ts`：选包按来源过滤，放在补写指纹之前；查询多选来源与文件链接。
  - `src/lib/tender-auto-analysis/package-ready.ts`：就绪行带来源、存储地址、文件链接（替换原来的 `hasBlob`）。
  - `src/lib/tender-auto-analysis/package-coverage.ts`：计数改用共享判定，取数多带存储地址与文件链接。
  - `src/lib/tender-understanding/package-input.ts`：清单的排除判定，以及完整性判定的相关文档数与补遗数（`:644-723`）。
  - `src/lib/tender-understanding/load-package.ts`：多选存储地址与文件链接。
  - `src/lib/files/intelligence-extractor.ts`。
  - `src/lib/tender-analyst-memo/v2/pipeline.ts`。
  - `src/lib/tender-auto-analysis/reply-resolution.ts`：常量替换字面量。
  - `src/lib/tender-auto-analysis/display-labels.ts` 与 `src/app/api/projects/[id]/tender-analysis/runs/[runId]/route.ts`：旧分析的角色标签。
  - `src/components/tender-analysis/analysis-panel.tsx`：新标签那一行标琥珀色。
  - `src/lib/tender-auto-analysis/enqueue-outcome.ts`：重新分析空文件包的提示。
  - `src/lib/agent/skills/tender-analysis.ts`：没有可分析文件时的回复。
  - 不改、但跟着变：`src/lib/tender-research-tree/deps.ts`（条款员取页经 `buildTenderPackage`）。
- 测试：
  - 新增 `src/lib/files/__tests__/document-source.test.ts`，注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。
  - 新增 `src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts`，注册进 `scripts/test-all.sh`，没有隔离库时跳过。
  - 扩以下五个既有测试：
    - `package-ready.test.ts`
    - `package-coverage.test.ts`
    - `src/lib/tender-understanding/__tests__/input-completeness.test.ts`
    - `src/lib/tender-workforce/__tests__/t1b-integration.test.ts`
    - `src/lib/tender-auto-analysis/__tests__/enqueue-outcome.test.ts`
- 零 schema；无新开关、无新队列、无新模型调用、无新出站。**没有开关，合并即在生产生效**。
  - 已经纳入生成文件的旧分析不会自动改写，要人重新分析：部署后跑 `docs/acceptance/fix-19/prod-check.sql` 第 3 条拿名单，旧流程组织点面板「重新分析当前投标文件包」，一键分析组织点卡片的「重新分析」（见 design D6）。
  - 同一文件第 1、2 条合并后跑一次，第 2 条的名单交负责人核对（见 design「生产只读核对」）。
- 相邻 change：FIX-18、FIX-22 与并行会话 BIDPAGE 新写的隔离库夹具，凡建 `ProjectDocument` 的都写 `source: "upload"`（见 design「相邻改动与合并顺序」）。兜底规则下，没写来源、但有存储地址或内容指纹、存储地址不在系统目录下的夹具仍会进包；既没有存储地址也没有内容指纹的就不进。

## 受影响的 Muse 意图

不改 `src/lib/muse-bridge/**`。以下意图读的是最新分析，受影响的项目重新分析之后跟着变；重新分析之前，旧分析里从生成文件抽出的内容仍在：
- `ask`：读最新可用分析的摘要与要求（`router.ts:367`，`chat-context.ts:144-217`）。
- `rfq`：经 `src/lib/tender-rfq/service.ts` 取最新可用分析里已确认的要求（`router.ts:417`）。
- `next_step`：读最新分析（`router.ts:580`）。

`status` 只读最新分析的状态值（`router.ts:267`）。`compare`、`chase`、`price_scenario` 不读文件包。

## Out of scope

下面写「另开」的各条，在 tasks 7.1 逐条登记成 TASKFLOW 的后续任务（编号待定）。

- 不删、不改任何已有的 `ProjectDocument` 行：生成文件照旧出现在项目文件列表和「一键生成文档」卡片里。已经被页级解析过的生成文件，页面行和 `contentText` 保留。
- 不改文件抽屉的分组：它只把 `source === "upload"` 归为「上传」，生成文件与兜底纳入的旧上传都归在「外部链接」下、带外链图标（`src/components/project-files/project-file-manager.tsx:374-377,611,643,663`）。
  - 理由：只是显示问题，不影响分析。
  - 另开小改动，按来源分「上传 / 系统生成 / 报价导入 / 外部链接」，届时一并决定兜底纳入的旧上传怎么显示。
- 不改文件处理流水线（`src/app/api/projects/[id]/files/process-next/route.ts`）。它的第 2 步会给有正文的非上传文件做 AI 摘要；`src/lib/projects/apply-document-metadata.ts` 会读这些摘要补项目字段，只补空的。
  - 理由：本次之后，新生成的文件不会再进分析、不会被页级解析，也就没有正文，第 2 步碰不到它们。受影响的只剩已被解析过的少数旧行（如 12-3），而且项目情报已经不读它们。
  - 另开任务时一并处理报价导入文件被摘要的问题。
- 不改项目 AI 上下文（`src/lib/projects/project-ai-context.ts:60-76,158-175`、`src/lib/ai/context.ts:268`）。它把全部文件列在「【已上传文件】」下；经 `getProjectDeepContext` 的两个 AI 对话接口（`src/lib/ai/prompts/common.ts:119`）也带着它。
  - 理由：这是所有项目对话共用的上下文，不是招标证据，改它影响面大。
  - 同一类的还有三处，读的都是不分来源的文件标题、摘要或正文：
    - `src/lib/bid-workflow/start-intelligence.ts:82-86`（开始投标调查）
    - `src/lib/agent/skills/supply-chain-analysis.ts:88-92`（供应链分析技能）
    - `src/lib/agent-core/tools/enterprise-readonly.ts:400,458,676`（agent 查项目文件的只读工具）
  - 另外还会把报价导入的正文或摘要交给模型的调用方：`src/lib/agent/skills/document-summary.ts`、`src/lib/agent/skills/project-understanding.ts`、`src/lib/agent-core/skills/flow-runner.ts:89`、`src/app/api/projects/[id]/checklist/route.ts:112`（投标准备清单经 `getProjectDeepContext` 生成）。
  - 一并另开任务。
- 不改项目结构化摘要卡（`src/lib/projects/structured-summary.ts:38-50`）。项目情报生成之后会调它（`intelligence-extractor.ts:381-385`），它读 8 份不分来源的文件，按关键词判项目类型标签。
  - 理由：它不调模型，也不是招标证据。改它会改变所有项目的类型标签。另开任务。
- 不改网页「下一步」与投标工作区判断「有没有招标文件 / 文件是否正在解析」的计数：
  - 网页「下一步」按项目全部文件计数（`src/lib/tender-next-step/service.ts:78-79`），由 `src/lib/tender-next-step/web-next-step.ts:248-263` 给出「还没上传招标文件」「招标文件正在解析」「已上传 N 个文件，还没有发起分析」。
  - 投标工作区按全部文件数判「有招标文件」（`src/lib/tender-bid-workspace/store.ts:42`、`workspace-view.ts:82`）。
  - 本次之后这两处仍会出现的现象：
    - 只有生成文件的项目，「下一步」照旧说「已上传 N 个文件，去分析」，分析入口却返回「没有可分析的投标文件」；
    - 项目里有一份待解析的外部链接 PDF 时，「下一步」一直说「招标文件正在解析」。
  - 理由：两处各有自己的主规格，口径都写成「项目有文件 → 有招标文件」（`openspec/specs/tender/web-next-step/spec.md:38`、`openspec/specs/tender/bid-workspace/spec.md:72`）。改它们要对两个能力写 MODIFIED、改各自的隔离库测试，而且只影响提示文字，不影响分析读什么。
  - 另开任务，改用本次的共享判定。
- 不改外部 API 建项（`src/app/api/v1/projects/route.ts:212-222`）写入的外部链接行。不修外部链接让文件流水线反复空转的既有问题：可分析类型的外部链接停在待解析，`parse-content.ts:98` 没有存储地址就直接返回，`project-file-manager.tsx:169` 的循环就一直不结束。另开任务。
- 不改 `enqueue-package.ts`、`enqueue.ts`、`trigger-service.ts`：入队、幂等、取代的逻辑都不动，这三个文件由 FIX-18 改。
  - 不修旧流程幂等键的既有缺陷。之前有同指纹的分析时，不强制新建的入队会撞唯一键，详见 design D6。写进报告「没做的」，另开任务。
- 不补救已有分析：不自动改写旧分析的文档清单与结果，不自动重跑。上线后由人在受影响的项目里重新分析（design D6）。
  - 旧分析上的要求确认与矩阵标注要人重做：合规记忆的候选排除本项目（`bid-fit/route.ts:71`、`:197`），经「采纳全部历史建议」带不回来。点「重新分析」之前先记下（design D6 恢复步骤第 2、4 条）。
- 不改 agent 技能交给模型的文件清单里外部链接的原因码：它们照旧是 `NON_TENDER` / `PARSE_PENDING` 等（改动前也是），没有一个专门的「外部链接，青砚读不到内容」原因码；另起原因码要改类型联合与规格，另开任务。
- 不改覆盖清单：外部链接不出现在「上传 N · 纳入分析 M」与排除明细里（改动前也不出现）；要列「未纳入：外部链接，青砚读不到内容」要改 FIX-13 的 `tender/analysis-package-coverage` 规格，另开任务。
- 不统一「没有可分析的招标文件」的几种说法：「分析投标文件」（`enqueue-outcome.ts` 码表「暂无有效的招标 PDF 文件，请先上传投标文件」，招标 / 投标混用、docx / xlsx 也能分析）、一键分析、重新分析、agent 技能各说各的；本次只改后两处，统一另开任务。
- 不处理兜底规则之外的历史来源值：生产上若有既不是 upload、也不是 `external_link` 的真上传（仓库可见历史里没有这种写入），它们不进包。合并后跑的第 1 条核对能看出有没有这种来源值；有就另开任务。
