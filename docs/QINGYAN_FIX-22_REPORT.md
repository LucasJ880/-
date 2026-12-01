# FIX-22 报告：「招标要求」页签收口——要求只在投标合规矩阵一处

> **白话说明（合并后谁会发现什么变了）**：
> - 招投标同事打开项目的「招标要求」页签，要求只在「投标合规矩阵」里逐条列出；下面的「招标文件自动分析」只剩进度（一键分析卡片、分析状态、文件纳入情况、增量变更、出错提示），不再有要求列表、勾选批量确认和「批准分析」。风险、澄清问题、中文分析、来源收进矩阵下方默认收起的一行，点开照旧。
> - 矩阵和上面的进度读的是同一次分析（项目最新的那一条）。这次分析还没跑完或失败了，矩阵顶部写「本次分析未完成，以下可能不全」和下一步要做什么，整张只读；以前 12-3 那种「矩阵 73 条、列表 54 条」不会再出现。
> - 等待审核时，在矩阵上给一条要求选「已有 / 可开发 / 需 Partner / 需 RFI / No-Go」任一项，就算确认了这条要求（会进询价单）；新加的「这不是要求」就是驳回。批准以后只能改五态，确认状态不再变。「批准分析」挪到矩阵顶部，只有有项目写权限的人看得到。
> - 「未标 N 条全部设为已有」「本组全部已有」「采纳全部历史建议」点了都先弹确认框；合规记忆不再在打开页面时自动填进去。
> - 每行有「来源」，能展开看译文全文和原文；矩阵列出全部要求（以前只列前 300 条）。
> - 分析完成后还有英文时，有人打开矩阵就自动补翻成中文，不用点；「翻译成中文」按钮只在自动补翻两次都没译完后才出现。
> - 投标文件草稿不再收「这不是要求」的条目。
> - 部署那一刻还开着的旧项目页，标注会被拒绝并提示刷新一次。
> - **没有开关，合并即在生产生效。**

| 项 | 值 |
|---|---|
| change | `tender-requirements-tab-converge`（新能力 `tender/requirements-tab` 22 条、`tender/requirement-zh-backfill` 10 条；改 `tender/requirement-review-batch-confirm` 2 条、删 2 条；改 `tender/rfq-auto-draft` 3 条） |
| TASKFLOW | FIX-22（FIX-20b 那一组后面新增一行，`[~]`）；后续任务四行「待定」 |
| 来源 | Evan 2026-11-22 定方向；起因是 2026-11-22「12-3」项目同一页上矩阵 73 条、分析面板列表 54 条 |
| GATE | design「留给 GATE」G1–G12 全部按推荐定为 A（Lucas 2026-11-22 授权「都按照你的推荐来」）。第 7 条例外（自动补翻）Evan 已同意，按 G8 登记，config 由 Evan 改 |
| 分支 | `claude/zen-turing-azudvx-fix22`，基于 `5e752146`（四件套定稿 `7a8a9ed3` 合入 main `9bed68c7`） |
| 合并顺序 | FIX-17 → FIX-21 → FIX-14 → FIX-20 → FIX-19 → FIX-15 → FIX-18 → FIX-20b（都已合并、已归档）→ 本 change → FIX-16 |
| 提交 | §9 |

## 1. 开工前复核（提交 `cf5fd415`）

四件套写于 2026-11-22，按 main `13c7ed33` 写；之后这一页被 FIX-13 / 14 / 15 / 17 / 18 / 19 / 20 / 20b / 21、TREE-3、BIDPAGE 等改过。按 main `9bed68c7` 逐条核对。**没有发现需要改变范围或对外行为的不符**，所以没有停下；改的都是写法。

**行号与引用**（全部改到 `9bed68c7`）
- 改过的文件：`analysis-panel.tsx`（列表取数 `:272-293` → `:285-313`，要求列表 `:833-954` → `:865-986`，批准与提示 `:537-557` → `:568-588`，自动起草结果 `:620-644` → `:652-676`，覆盖清单 `:487-535` → `:515-566`，四个页签、分析者页签等一并改）、`requirements-tab.tsx`（`:31` → `:32`，`:33-39` → `:37-43`）、`tender-analysis/runs/route.ts`（`:27-31` → `:29-32`，守卫 `:19-21` → `:21-23`）、`runs/[runId]/route.ts`、`tender-workforce/tools.ts`（FIX-15 / 20 / 20b 改过：`:1063-1073` → `:1136-1160`，`:1228` → `:1327`，`:1290` → `:1389`，`:1335` → `:1434`）、`analysis-run-service.ts`、`enqueue-package.ts`、`approve/route.ts`、`display-labels.ts`、`alerts.ts`、`gather.ts`（`:89-92` → `:90-93` 等）、`web-entry.ts`、`import-leads/service.ts`、`reply-resolution.ts`（`:206-222` → `:207-223`）、`api/projects/[id]/route.ts`。
- 指向另一个工作树的 FIX-20b design 路径改为归档 design 与 `trigger-service.ts:512-524`；「FIX-18 D4 … `trigger-service.ts:229`」改为归档 design D4 的原话。
- Context 7「`after()` 只在 cron 用过一次」改为现状：cron、TREE-5 批准后自动起调研树（`approve/route.ts:60-69`，抛错时就地做完）、AI 对话把它包成依赖传下去。本次走依赖写法、交出失败不就地做。

**相邻 change 的现状**（design「相邻 change 与合并顺序」整表重写为已合并，写明 PR 与归档号和交互）
- FIX-18：主规格「能用卡片发起的人只看到卡片上的发起按钮」说的是发起分析的按钮；「批准分析」不是发起按钮，挪到矩阵顶部不冲突。空态那句「完成后结果显示在这里」只在没有分析记录时出现，仍成立。面板里 FIX-18 由源码断言钉住的写法（两处卡片挂载、两个旧按钮的显示条件、列表失败处理）一字不改；D2 在「没有数据」那一支里加插槽，不加第三处卡片挂载。发起锁的不变式 2 本次遵守，写进 D3。
- FIX-20 / 20b：卡片与原因不碰；「AI 分析未完成」可以继续，D3 第二句按它写；继续后面板刷新，矩阵跟着换。主规格「点了继续之后的卡片」仍成立。
- FIX-13：主规格「分析面板显示解析失败原文与下一步」「提醒还没纳入的能读文件」都在面板进度部分，保留，仍成立。
- FIX-19：面板文件列表里「不是上传的招标文件」那两处琥珀色行不碰（`document-source.test.ts` 第 5 组）；夹具写 `source: "upload"`。
- TREE-3：「标书条款（调研树）」卡片今天在矩阵与面板之间。矩阵挪进插槽后，卡片挂在面板之后（收起的分区之后），仍满足主规格「在投标合规矩阵之后」。不放进插槽是因为插槽只在有分析记录时渲染，而调研树可以在没有分析记录时由人发起。这一处是 design 原稿没考虑到的排列，按不改对外行为的写法补进 proposal / design D13 / tasks。
- BIDPAGE：新页面不读矩阵接口、不读 `bidFitMatrix`；询价抽屉经 `tender-rfq/web-entry.ts` 取已确认要求，与页面询价入口同一口径（补进 Context 4）。
- FIX-12：自动补翻调同一个中文化服务，「中文化不越过它的总预算」照样约束。
- FIX-15：自动补翻不走数字员工队列，「整次调用截止」管不到它（写进第 7 条）。

**主规格冲突**：逐个对过 `analysis-single-entry`、`analysis-package-coverage`、`analysis-failure-surfacing`、`analysis-continue-from-failed`、`research-branches`、`web-next-step`、`submission-checklist`、`bid-page*`、`decision-gates`、`analysis-slice-budget`。本次之后不再成立的只有已写的两组：`requirement-review-batch-confirm`（删「勾选后批量确认」「提交与结果」，改「分析不再等待审核时不能批量确认」「计数与批准前的提示」）与 `rfq-auto-draft`（改三条）。这五个 MODIFIED / REMOVED 块与当前主规格逐条比过，底稿就是当前原文（两个主规格自 2026-11-22 起没变），不用重写；差异见 §8。复核时漏看了 `authorization/position-preview`（「预览期间的 GET 请求 SHALL NOT 写业务数据」）：自动补翻挂在读接口上会写库，实施后 CI 子集的 `preview.test.ts` 报出来，按那条主规格补成「岗位预览中不自动补翻」——是遵守既有主规格、不改它，所以不写 MODIFIED，只在新能力 `tender/requirement-zh-backfill`「读到英文就自动补翻」里加这一条件与场景（提交 `597cd724`，§3.5）。

**归档演练**：临时副本里 `openspec archive tender-requirements-tab-converge --yes` 后 `openspec validate --specs --strict` 起初两项警告：两个新能力的 Purpose 是归档写的占位句。给两个新能力的增量补了 `## Purpose`，再演练 184 项全过。

**G8 / 第 7 条**：补翻次数上限（2 次）、预算（≤100 秒，`requirement-translate.ts` 50 条一批、一次最多 400 条、剩余不足 8 秒不发、`deadlineAt` 约束重试）、只对最新一条、读权限触发，与现在的中文化服务代码一致。config 第 7 条现在已有 KPI-2（例外一）与 TREE-0（例外二），G8 那句改为排在例外二之后；本 change 不改 config，tasks 7.1 登记为后续任务，「合并后要人做的事」写明。

**FIX-21 目录守卫**：本次改的四个接口照守卫写法写；D21 的被否决项更正：守卫之前的 `Date.now()` 也会被判失败（原稿说不在禁止之列）。

**TASKFLOW**：加 FIX-22 一行（`[~]`）与四条「待定」（待定条数 86 → 90）。tasks 7.1 的 verify 改为按行首匹配 `^| FIX-22 |`（后续任务行的依赖一列也写 FIX-22）。

## 2. 改了什么

**服务端**
- 新增 `src/lib/tender-auto-analysis/requirement-matrix.ts`（纯函数，客户端可用，不读库）：九种状态的完成判定与矩阵顶部第二句（D3 的表，「分析失败」分还会重试 / 不会重试）、旧管线失败的两句白话、五态推出确认状态（D4 的表，`decideRowWrite` + 已批准时整次拒绝的 `matrixRequestRejection`）、行上显示（D8）、计数口径（D11：审阅三项按全部要求算，五态计数与例外不算已驳回）、批量按钮文字与 300 条、确认框文案（等待审核 / 批准后两种）、补翻记录的读法、「有补翻在进行」（150 秒、没写下结果）、自动次数（最多 2 次，第 2 次要第 1 次至少译成 1 条，中断按没有进展）、中文化状态（D16 的表）、卡片显示与重读何时停（15 秒、同一次最多 12 次、换一次重新计）、补翻预算 `min(100 秒, 请求开始 + 105 秒 − 现在)`、分析者页签按分区过滤与收起时的标题。
- 新增 `requirement-matrix-write.ts`：一个事务里 `SELECT … FOR UPDATE` 锁这次分析的记录行 → 重读状态与摘要 → 校验属于本项目本组织、是最新一条（否则 409「页面上的分析已有更新，已为你重新加载」）、已完成（否则 409「这次分析未完成，完成后才能标注」）、已批准时「这不是要求」与「一并确认」整次拒绝、要求全部属于这次分析（否则 404）→ 按 D4 查表逐行决定 → 只改 `bidFitMatrix` 涉及的键（其余摘要键用锁里重读的原样写回）→ `updateMany` 改审阅状态 → 提交。批量与采纳历史建议在锁里按重读到的标注与审阅状态重新筛行。提交之后，改了审阅状态才写审计 `tender_requirement_matrix_mark`（目标是这次分析；记动作、涉及的要求号 ≤300 个、每个 ≤64 字、实际改了几条；写不进去不影响写入）。合规记忆照旧只记人选的五态（事务外、失败不阻塞；「这不是要求」与采纳历史不记）。不调用自动起草与供应商情报，不申请 FIX-18 的发起锁、不锁 Project 行。测试注入口 `setRequirementMatrixWriteHooksForTests`（只在 `NODE_ENV=test` 下读）。
- 新增 `zh-backfill.ts`：自动与手动补翻共用的 `runZhBackfill`。开始：短事务锁行重读，判进行中与自动次数（自动的还要仍有英文——两个读请求先后交出的两件事里，后一件看到已经译完就不开始、不占次数），只写 `summaryJson.zhBackfill`（开始时间、方式、自动次数、上次译成几条、上次结果；不记谁、哪个进程）。翻译：与改动前的手动补翻同一取法（要求、事实各最多 400 条，加关键事实槽），调既有的 `translateAnalysisZh`。写回：锁行重读，只改被译的关键事实槽（槽里的文字还是翻译前那句才改）、补翻记录与手动的频控戳；要求与事实按行条件更新（译文还等于翻译前读到的那一句），事务 15 秒上限。`scheduleZhBackfillAfterResponse` 生产用 Next.js 的 `after()`，测试经 `setZhBackfillDepsForTests` 换成测试自己收集的执行与假的模型调用（只在 `NODE_ENV=test` 下读）。
- `bid-fit/route.ts`：GET 与面板同一口径（项目 + 组织下最新创建的一条，不分状态；带 `runId` 时取那一条，不属于本项目本组织 404），去掉 300 条上限，返回 `run`（状态、中文标签、是否完成、是否最新、是否还会自动重试）、`total`、`counts`、每条的审阅状态 / 来源（第一条来源记录经 `serializeSourceRef`）/ 译文全文 / 原文、五态、合规记忆候选（只对已完成的分析算，只带来源项目名称与要求号，不再带别的项目的要求原文与记录号）、`zh`（状态、英文条数、第几次、方式）；该补时把 `runZhBackfill` 交给响应发出后执行，交出失败按没有补翻处理。POST 先校验 `matrixVersion: 2`（缺了、或 `apply-memory` 不是 `mode: "all"` 一律 409「页面版本过旧，请刷新页面后再标注」），加 `fit: "NOT_A_REQUIREMENT"`（只能单条）与 `action: "confirm-marked"`，批量仍 ≤300 条，交给写入模块。`maxDuration = 120`。守卫第一步、检查通过后才记请求开始时刻。
- `bid-fit/translate/route.ts`：翻最新一条（不再挑等待审核 / 已批准里最新的）；未完成 409「这次分析未完成，完成后再翻译」；补翻进行中 409「正在自动翻译，请稍候」；写权限、60 秒频控（429）与成功返回字段不变；改走 `runZhBackfill`。
- `tender-bid-draft/gather.ts`：取要求加 `reviewStatus: { not: "REJECTED" }`；`bid-draft/route.ts`：要求条数与已标条数不算已驳回的。
- `serializers.ts`：分析记录序列化多 `willAutoRetry`；`tender-analysis/runs/route.ts` 查询多取 `nextAttemptAt`（只用来现算，不进响应）。

**前端**
- `bid-fit-matrix-card.tsx`：属性改为页签展开的插槽对象（`runId`、`status`、`reload`），带 `runId` 读接口；根元素 `id="bid-fit-matrix"`。未完成时顶部两句（没有要求时第三句）并整张只读；读到不是最新一条时写「这次分析已不是最新的一份，正在重新加载」并调用一次重新加载；写入收到 `stale_run` 的 409 也调用重新加载。每行「来源」（没有时「来源未记录」，不可点）、「展开原文」（收起时译文前 200 字，展开后全文与原文）。选择框多「这不是要求」（只在等待审核时）；行上写「待确认」「批准前没确认，不进询价单」。顶部：三项审阅计数、「批准分析」与提示（只给有写权限的人、只在最新一条等待审核时；请求体仍是 `{ confirmAllRequirements: false }`，成功后显示 `rfqAutoDraft` 的说明原文并让面板重新加载）、「已标的 N 条还没算确认」与「把这 N 条一并确认」、合规记忆一行与「采纳全部历史建议（N）」。四个批量动作都经 `confirmThen(batchConfirmZh(…))` 先弹确认框；未标超过 300 条时按钮写「未标 N 条，先把前 300 条设为已有」。删掉加载后自动调用逐字一致带入的那段。所有写入经同一个 `postMark`，带 `matrixVersion: 2`。中文化：自动 / 手动进行中两种文案，每 15 秒重读、同一次最多 12 次，停下写「自动翻译还没完成，稍后刷新页面查看」；「翻译成中文」只在兜底且有写权限时出现，没有写权限写那句说明。
- `analysis-panel.tsx`：删掉要求列表、勾选批量确认的状态与函数、「批准分析」与提示、自动起草结果；`runs?latest=1` 一返回就记下最新一条、渲染矩阵插槽（交出 id、状态、重新加载；详情加载完后状态改用详情里的）；「没有数据」那一支也渲染插槽，列表已带回最新一条时说明写「正在加载这次分析…」；两支的根元素都是 `section#tender-analysis`、插槽都在第二个位置（详情回来时矩阵卡片不重新挂载）。加 `collapseSections`：招标要求页签上进度部分与收起的分区各一块卡片，收起时只有一行标题。分析者模式的页签按分区过滤（去掉「全部条款」，「关键要求」只在分区里有 requirements 时出现）；「关键要求」不可见时把滚到矩阵的回调交给项目解读。旧管线「分析失败」时分析状态那一栏多一句白话。FIX-18 的写法、覆盖清单、`id="tender-analysis"` 不动。
- `analyst-synthesis-view.tsx`：只加 `onGoToMatrix`；给了它时，原来跳「关键要求」的两个按钮写「去投标合规矩阵逐条看」并调用它。
- `requirements-tab.tsx`：分区 `["risks","clarifications","report","sources"]`、初始 `risks`、`collapseSections`；矩阵经 `renderMatrixSlot={(slot) => <BidFitMatrixCard projectId canManage {...slot} />}` 挂载；「标书条款（调研树）」卡片挂在面板之后。

**测试与注册**
- 新增 `requirements-tab-converge.test.ts`（纯函数与接线，进 CI 子集）与 `requirements-tab-converge-db.isolated.test.ts`（隔离库，CI 里跳过），两处注册。
- 改写读源码的既有断言（意思不变，只改读哪个文件；对照见 §3.3）：`bid-fit-usability.test.ts` 的 BF-09a、BF-14b；`compliance-memory.test.ts` 的 CM-09a、CM-09c；`bid-strategy-memo.test.ts` 的 FIT-01；`requirement-batch-confirm.test.ts`「面板源码」15 条；`tender-detail-ia.test.ts` 的来源与分区两条。

**不动的**（`git diff 9bed68c7 HEAD` 为空）：`prisma/**`、`vercel.json`、`package.json`、`openspec/config.yaml`、`openspec/specs/**`、`requirement-translate.ts`、`requirement-lang.ts`、`v2-resumable.ts`、`review.ts`、`runs/[runId]/**` 下全部接口、`agent-card.tsx`、`agent-card-view.ts`、`research-clauses-card.tsx`、`src/lib/tender-rfq/**`、`src/lib/tender-compliance-memory/**`（除测试）、`src/lib/muse-bridge/**`。

## 3. 怎么验证的

环境：`source /home/user/env.sh`（Node 24、`NODE_ENV=test`、`DATABASE_ENVIRONMENT=isolated`）；隔离库 `qy_iso_fix22`（新建后 `npx prisma migrate deploy`）。

### 3.1 新测试在改动前的代码上（提交 `85d75f73`：只有测试，业务代码还是 `5e752146`）

| 测试 | 改动前 | 改动后 |
|---|---|---|
| `npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge.test.ts` | 退出码 1，8 通过、50 失败：报出「矩阵只取等待审核 / 已批准」「读接口只列 300 条」「面板里还有要求列表」「卡片加载即自动带入」，纯函数模块不存在 | 110 / 0 |
| `NODE_ENV=test npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge-db.isolated.test.ts` | 10 通过、28 失败：12-3 形状（矩阵取的是 73 条那份）、409（分析中的那一份照样写进去）、确认状态、批准后、投标草稿、全部要求与来源（只回 300 条、译文截到 200 字）、不输出的字段各组失败；写入模块、补翻模块不存在，审计 / 并发 / 补翻三组各记一条。通过的 10 条是「批量 301 条被拒」「跨项目 404」「矩阵标注不触发起草」这类改动前就成立的不变式 | 63 / 0 |

### 3.2 既有测试改动前（`5e752146`）/ 改动后

| 测试 | 改动前 | 改动后 | 本次改了什么 |
|---|---|---|---|
| `bid-fit-usability.test.ts` | 19 / 0 | 19 / 0 | BF-09a、BF-14b 改读逻辑实际所在的文件 |
| `requirement-batch-confirm.test.ts` | 54 | 54 | 「面板源码」15 条改为「面板里已没有」 |
| `compliance-memory.test.ts` | 11 / 0 | 11 / 0 | CM-09a 改读位置；CM-09c 改为不自动带入、采纳带确认框 |
| `bid-strategy-memo.test.ts` | 12 / 0 | 12 / 0 | FIT-01 改读位置 |
| `tender-detail-ia.test.ts` | 36 | 36 | 来源与分区两条 |
| `src/lib/preview/__tests__/preview.test.ts` | 128 / 0 | 129 / 0 | 写库 GET 登记表加矩阵读接口、「GET 写库守卫」加一条（§1 之后实施时补，见 §3.5） |
| `requirement-batch-confirm-db.isolated.test.ts` | 17 / 0 | 17 / 0 | 不改 |
| `auto-draft-db.isolated.test.ts` | 75 / 1 | 75 / 1 | 不改；失败的是同一条既有失败（main 上就失败，全量基线之一） |
| `single-entry.test.ts` / `single-entry-db.isolated.test.ts` | 195 / 0、95 / 0 | 195 / 0、95 / 0 | 不改（FIX-18 面板源码断言） |
| `package-coverage.test.ts` / `document-source.test.ts` | 65 / 0、61 / 0 | 65 / 0、61 / 0 | 不改（FIX-13、FIX-19 面板源码断言） |
| `project-routes-guard.test.ts` | 98 / 0 | 98 / 0 | 不改（FIX-21 目录守卫） |
| `auto-draft-pure` / `build` / `web-next-step` / `checklist` / `bid-draft` / `decision-gates` / `decision-gates-db` / `tender-profile` / `v2-slice-deadline` / `job-failure-surfacing` / `continue-eligibility` / `research-clauses-card` | 68、46、141、54、11、27、21、5、46、113、91、25（全过） | 同左 | 不改 |

### 3.3 改写的断言对照（意思不变，只改读哪个文件）

| 断言 | 原来读 | 现在读 |
|---|---|---|
| BF-09a 批量全量归属校验 + 300 上限 | `bid-fit/route.ts` 里的 `owned !== new Set(ids).size`、`ids.length > 300` | 归属校验在 `requirement-matrix-write.ts`（锁行之后），上限 `MATRIX_BATCH_LIMIT = 300` 在纯函数模块、接口按它挡 |
| BF-14b 补翻写回事实与关键事实 | `bid-fit/translate/route.ts` | `zh-backfill.ts`，并断言补翻端点调用 `runZhBackfill(` |
| CM-09a 标注写记忆、带入只填未标、带来源、排除本项目 | `bid-fit/route.ts` | 读接口 + 写入模块（未标的筛选里多了「不是已驳回」，正则放宽为前缀匹配） |
| CM-09c | 「exact 自动带入 + 相似一键采纳」 | 不再自动带入；逐字一致与相似的一起经确认框「采纳全部历史建议」 |
| FIT-01 写权限门 + 五态白名单 + 跨项目写入防护 | `bid-fit/route.ts` | 路由（写权限、`isBidFitValue(fit)`）+ 纯函数模块（五态白名单）+ 写入模块（`analysisRunId: run.id, projectId`） |
| requirement-batch-confirm「面板源码」15 条 | 面板里的勾选、全选、批量提交、批准提示、计数行 | 面板里已没有这些；「没有一键全部确认」「批准前的提示」「计数行」改读矩阵卡片 |
| tender-detail-ia 两条 | 面板 `r.sources[0]`；页签分区含 requirements | 矩阵卡片 `setSource(r.source)`；页签分区为风险 / 澄清问题 / 中文分析 / 来源 |

### 3.4 门禁

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量 | 新建空库 `qy_full_fix22`（DROP / CREATE 后 `npx prisma migrate deploy`），`npm test > /home/user/full-tender-requirements-tab-converge.log`，在 `ac927f44` 上 | **805 / 815 通过、10 失败**，失败清单与本机 main 基线 10 项逐条相同（`diff` 基线文件为空）：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB。两个新测试在全量里 110 / 0、63 / 0，`preview.test.ts` 129 / 0，类型检查通过。跑完库已删。第一次全量（`7774a970`，日志 `full-tender-requirements-tab-converge-run1.log`）是 803 / 815：多出的两项是 `preview.test.ts`（§3.5，已修）与类型检查（跑到那一步时本机截图用的 `.next/types` 还在，`.next` 删掉后单独跑退出码 0） |
| CI 子集 | `env -u DATABASE_ENVIRONMENT DATABASE_URL=…ci… DIRECT_URL=…ci… JWT_SECRET=ci-only-jwt-secret-not-for-production NODE_ENV=test npm run test:ci` | 末行 `CI unit subset PASS`，退出码 0（`requirements-tab-converge.test.ts` 在子集里 110 / 0，隔离库那份跳过；`preview.test.ts` 129 / 0）。首跑（`7774a970`）是 `preview.test.ts` 127 / 1，修法见 §3.5 |
| 类型 | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | 退出码 0 |
| lint 基线 | `npm run lint:baseline` | PASS（errors 38 / 基线 53，没有新增 fingerprint；改动的 12 个文件单独跑 eslint 没有告警） |
| 测试注册 | `bash scripts/check-test-registry.sh` | OK，已注册 771 个，历史欠账 66 条 |
| 运行时架构 | `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS` |
| OpenSpec | `openspec validate tender-requirements-tab-converge --strict` | valid；临时副本归档演练后 `openspec validate --specs --strict` 184 / 184 |
| 不动的路径 | `git diff 9bed68c7 HEAD -- prisma vercel.json package.json package-lock.json openspec/config.yaml openspec/specs requirement-translate.ts requirement-lang.ts v2-resumable.ts review.ts runs/[runId] agent-card.tsx agent-card-view.ts research-clauses-card.tsx src/lib/tender-rfq src/lib/muse-bridge .claude/launch.json` | 空 |

### 3.5 隔离库与本机生产构建上的实测要点

- **12-3 的形状**：较早的待审 73 条 + 较新的「AI 分析未完成」54 条——矩阵接口不带分析 id 时取较新那份、54 条、`completed: false`；分析面板读的列表接口取的是同一条；带较早那份的 id 读照样返回，`isLatest: false`。
- **409**：分析中（已有要求）的那一份写入 409「这次分析未完成，完成后才能标注」，审阅状态、摘要都没变、没有审计；页面停在 A、又新建了 B 时对 A 写入 409「页面上的分析已有更新，已为你重新加载」（`code: stale_run`）；不带 `matrixVersion`、或 `apply-memory` 带 `mode: "exact"`，409「页面版本过旧，请刷新页面后再标注」，什么都没写；只读成员 403。
- **D4 的表**：等待审核时选「已有」→ 已确认，已驳回的改选「可开发」→ 已确认，「需 RFI」改选「这不是要求」→ 已驳回、去掉五态、「需 RFI」计数 1 → 0；批量「这不是要求」400；12 条里 9 未标 / 1 驳回 / 2 已标时批量「设为已有」只改那 9 条（锁里按库里的标注重新筛），一条审计记 `action: HAVE`、9 个要求号、改了 9 条；上线前标了「需 RFI」的 3 条读的时候不改库，「一并确认」后变已确认、五态不变、一条审计；与本组织别的项目里逐字一致的 2 条打开页面时仍是未标 / 待确认，「采纳全部历史建议」后带入候选那项（`provenance.via = memory`）并算作已确认。已批准时：已确认的改五态审阅状态不变，待确认的标五态仍待确认、不写审计，已驳回的 409「批准后已驳回的要求不能再标注」，「这不是要求」与「一并确认」409，批量只填五态。
- **审计**：测试注入口让审计写入抛错，两条仍是已有且已确认、接口 200；注入口里从另一条连接读到的已经是「已确认」——审计在写入提交之后。
- **批准与标注并发**：标注在锁里停 0.5 秒期间发起批准，另一条连接读到分析仍是等待审核（批准在等锁）；标注提交后批准完成，结果是「先标注、后批准」：那条已确认、分析已批准；之后再标按已批准处理。
- **询价单与投标草稿**：产品类三条分别选「已有」「No-Go」「这不是要求」后批准，`loadRfqRequirementInputs` + `buildRfqDocument` 行项是前两条，第三条在排除清单里记 `not_confirmed`；投标草稿与起草元信息不收、不数「这不是要求」与上线前驳回的。
- **条数与来源**：320 条全部返回、500 字译文与 600 字原文都是全文；批量 301 条 400、一条没改；有来源记录的返回 `RFP.pdf · p.12` 与摘录、没有的为 `null`；带别的项目的分析 id 404、响应里没有那份的内容；批量混进别的分析的要求 404、3 条都没变。
- **不触发起草**：自动起草开关开着，最后一条待确认的要求选「已有」，没有询价轮次与审批卡，响应里没有 `rfqAutoDraft`。
- **自动补翻（假的模型调用）**：只读成员打开有 20 条英文的矩阵，接口先返回 `zh.state = auto`，补翻交给测试收集的执行，随后 20 条变中文、原文不变、记录 `autoAttempts 1 / autoLastTranslated 20`，再打开不再补翻；全中文不发起、零调用；带较早那份的 id 读不补；第 1 次全部失败后不发第 2 次、状态 `fallback`；第 1 次开始超过 150 秒没写下结果按中断算、不发第 2 次；第 1 次译成 5 条还剩 3 条英文时发第 2 次，之后不再发、没译成的保留原样；两个请求同时打开（假模型慢 0.3 秒）都回「自动补翻中」、只调一次模型、只计 1 次；补翻途中有人标「已有」，写回后那条仍是已有且已确认、其余是中文；补翻进行中点「翻译成中文」409「正在自动翻译，请稍候」，最新一条「AI 分析未完成」时 409、两份都没被翻译；兜底的手动补翻 200、返回原来的字段、写频控戳、不占自动次数，再点 429；交出失败时次数不变、状态不是「自动补翻中」；补翻前后原文、是否强制、是否需证据、合规判定、审阅状态与五态都相同。
- **不输出**：不会再重试的「分析失败」响应里没有错误码与内部错误文本；正在补翻的分析响应里没有补翻记录原文、模型原文、价格与毛利字段。
- **岗位预览**：CI 子集首跑时 `preview.test.ts` 报「所有会写库的 GET 都已登记预览下的行为」失败（矩阵读接口现在会交出补翻）。主规格 `authorization/position-preview` 要求预览期间的 GET 不写业务数据：读接口在 `isPreviewReadonly` 时不交出补翻，登记为「预览中不自动补翻」，规格与 design 同步补上（提交 `597cd724`）。
- **本机生产构建上的 `after()`**：`next build --webpack` + `next start`，只读成员读一份有 6 条英文、没补过的分析：接口 253 毫秒返回 `zh.state = auto`；响应之后补翻真的跑了（本机没有模型密钥、连接被拒，两批各失败一次），3.3 秒后摘要里是 `autoAttempts 1 / last.translated 0 / failed 6`；再读一次状态是 `fallback`。演示数据拍完已清掉，`.next` 已删。

## 4. 没验证到的

- **附录 SQL 都没跑（未核对）**：本机没有生产只读权限。73 / 54 的原因（较新的那份是「AI 分析未完成」）仍是按代码推断；E（合并后页面会换一份分析的项目）、F（已标未确认的条数）、G、H、I、D 里的 `codes_only` 都没有生产数字。
- **真模型的补翻**：隔离库用假的模型调用；本机生产构建上模型连接被拒，只证明了 `after()` 会在响应后跑、失败按「没有进展」记。真模型下 100 秒能译多少条、两次能否覆盖 400 条，没有实测。
- **Vercel 上的 `after()`**：本机 `next start` 验证了响应之后执行；Vercel 上同样受 `maxDuration = 120` 约束，没有在预览环境上跑过。
- **摘要 JSON 的其它写入方**（`tender-benchmark`、`reply-resolution`）与矩阵写入 / 补翻写回的交错：仍可能整块盖掉（登记为后续任务），没有测。
- 截图只在 Chrome（桌面 1360、手机 390）上拍；没有在 Safari / Firefox 上看。
- 12-3 的真实数据没有在本机复现（用的是同形状的演示数据）。

## 5. 截图（本机生产构建 `next build --webpack` + `next start`，隔离库演示数据）

`docs/acceptance/fix-22/`。桌面 1360 宽（缩放 1），手机 390 宽（缩放 2）。截局部时把吸顶的页头改为不吸顶、底部导航隐藏，免得盖在截图上。演示组织开了 `projects` / `bids` 模块，没开一键分析（所以面板里是旧入口）；服务端只给演示组织开投标包 AI 体验（带「项目解读」那张用）与自动起草。

| 文件 | 内容 |
|---|---|
| `01-incomplete-banner.png` | 12-3 形状：最新一条「AI 分析未完成」。面板进度部分在上；矩阵顶部「本次分析未完成，以下可能不全」「继续或重新分析完成后才能标注」，三项计数，没有选择框、批量按钮与「批准分析」（右侧只读写「未标」）；行上「来源（RFP Indoor Canadian Flags.pdf · p.5）」与「来源未记录」、「展开原文」 |
| `02-matrix-approve.png` | 等待审核：「已确认 3 条 · 待确认 6 条 · 已驳回 1 条」旁「批准分析」，下面那句提示；「未标 6 条全部设为已有」；选择框里有「这不是要求」（M-10 已驳回，红框） |
| `03a-folded-collapsed.png` / `03b-folded-expanded.png` | 矩阵下方收起时只有一行「风险 · 澄清问题 · 中文分析 · 来源」；点开后四个页签，停在风险 |
| `03c-folded-analyst.png` | 带「项目解读」的分析点开后：项目解读 / 风险与缺口 / 澄清 / RFI / 来源，没有「关键要求」「全部条款」；两个按钮写「去投标合规矩阵逐条看」 |
| `04-matrix-auto-draft.png` | 在矩阵顶部点「批准分析」后：顶部显示批准响应里的自动起草结果「发询价的授权邮箱还没连接好，没有自动起草。」与「去连接邮箱」（演示组织没连邮箱；起草成功时是「已为你起草第 1 轮询价……」与「去批准」）；分析已批准，没有「批准分析」了 |
| `05a-zh-auto.png` / `05b-zh-done.png` | 摘要里记着刚开始的第 1 次自动补翻：「正在自动翻译成中文…」，要求还是英文、没有「翻译成中文」按钮；把译文改成中文、写下结果后，卡片 15 秒重读自动换成中文，提示消失 |
| `06-legacy-marks.png` | 上线前的数据（「全部 8 条」、展开全部组）：「已标的 3 条还没算确认」「把这 3 条一并确认」；行上依次能看到「这不是要求」（M-01，旧标注「已有」不显示）、「已确认（未标）」（M-02）、「需 RFI」+「待确认」（M-03）、「未标」（M-08） |
| `07-row-expanded.png` | 已批准：例外区里 M-05 展开后显示译文全文与英文原文；待确认的行写「批准前没确认，不进询价单」；没有「这不是要求」与「一并确认」 |
| `08-mobile-390-matrix.png` | 手机 390：等待审核的矩阵，五态选择框排到文字下面，长文件名的来源可断行 |
| `09-mobile-390-incomplete.png` | 手机 390：12-3 形状的整块——面板进度、矩阵（未完成两句、只读）、收起的那一行 |
| `10-viewer-readonly.png` | 只读成员：同一份等待审核的分析，没有选择框、批量按钮与「批准分析」，右侧写各行状态（含「这不是要求」） |

## 6. 回退办法、没有开关

没有开关，合并部署即在生产生效：两处读同一次分析、标注即确认、自动补翻、投标草稿不收已驳回的要求，都在部署那一刻对所有组织生效。

回退 = 回退本 PR：没有 schema、没有数据迁移。回退后：
- 新写的 `summaryJson.zhBackfill` 键与 `tender_requirement_matrix_mark` 审计行留着无害（没有别的模块读）；
- 矩阵上写过的审阅状态是真实的人工确认，不回退；矩阵上「这不是要求」写下的已驳回同样保留（回退后的旧列表照样显示为已驳回）；
- 回退后旧页面不带 `matrixVersion`，照旧能写；合规记忆的逐字一致自动带入恢复。

## 7. 合并后要人做的事

1. **附录 SQL（未核对）**：design 附录 A–I 都是只读 SQL，本机没有生产只读权限，一条都没跑。请 Lucas 指定一位有生产只读权限的人：合并前全部跑一次作基线（A、B 核对 12-3 的两份分析是不是本报告推断的「较早待审 73 条 + 较新『AI 分析未完成』54 条」；C、D 抽 12-3 两份各跑一次；E 是合并后页面会换一份分析的项目；F 是「已标未确认」按来源与供应商侧拆开的条数；G 是合规记忆带入的条数；H 是已批准分析里待确认的行；I 是超过 300 条的分析；D 里的 `codes_only` 是只有编号、永远判为英文的要求），合并部署后一周内再跑 C、D、F、H，结果贴进本报告。
2. **通知招投标同事**（合并当天，由 Lucas 或他指定的人用既有渠道说一次）：「要求只在投标合规矩阵里确认：选五态就是确认，『这不是要求』就是驳回」；「合规记忆要点一下『采纳全部历史建议』才带入」；「开着的项目页请刷新一次」（没刷新的旧页面标注会被拒绝）。
3. **「把这 N 条一并确认」由谁点**：每个项目由有项目写权限的人（项目负责人、组织管理员或项目管理员）自己点，系统不替人点（G11）。按附录 F 的名单，把有「已标未确认」行的项目逐个告诉它的负责人。
4. **12-3**：按 FIX-19 的恢复步骤继续或重新分析；完成之前矩阵只读（design Risks 第一条）。
5. **请 Evan 改 `openspec/config.yaml` 第 7 条**：在例外二（TREE-0）之后加一句，原文照 design G8 A：「招标分析中文补翻的自动触发：只对项目最新一条分析，每次分析至多 2 次，只用既有补翻调用」（TASKFLOW「待定」第 4 行）。
6. 归档时：`/opsx:archive tender-requirements-tab-converge --yes`（独立小 PR）。`tender/requirement-review-batch-confirm` 的 Purpose 仍写「人在要求列表上勾选……」——增量改不了既有能力的 Purpose（openspec 只在新建能力时读增量里的 Purpose），主规格又不能手写；归档 PR 里请协调会话决定怎么处理（这一句不影响 `--strict`）。

## 8. 新写或重写的 MODIFIED / REMOVED 块与主规格原文的差异

开工复核时把五个块与当前主规格逐条比过：`tender/requirement-review-batch-confirm` 与 `tender/rfq-auto-draft` 两个主规格自 2026-11-22 写稿以来没有变，四件套里的块就是以当前原文为底只改了要改的地方，所以没有重写；下面列出与原文的差异（「→」左边是主规格原文，右边是增量）。两个新能力只补了 `## Purpose`。临时副本归档演练后 `openspec validate --specs --strict` 184 项全过。

**`tender/requirement-review-batch-confirm`**
- REMOVED「勾选后批量确认」：整条移除（要求列表、勾选框、「全选待确认的」「取消全选」「确认选中的 N 条」随列表去掉）。Reason 写明两句 SHALL NOT 是有意一起去掉的：「不提供不经过勾选就确认全部要求的操作」换成带确认框的批量标注（新能力「批量标注先确认」，推翻 RFQ-AUTO-4 D1，原决定人 Lucas 2026-11-11），「不提供批量驳回」在新能力里重写为「不提供批量的『这不是要求』」。
- REMOVED「提交与结果」：整条移除（面板上「确认选中的 N 条」的分批提交与结果消息）。Migration：批量确认接口不变；分批的纯函数保留，测试照跑。
- MODIFIED「分析不再等待审核时不能批量确认」：
  - 主语「面板提交批量确认时 SHALL 要求接口只在这份分析仍是等待审核时确认」→「调用方要求『只在这份分析仍是等待审核时确认』时……批量确认接口 SHALL 拒绝」；去掉「面板 SHALL 显示原因」，改为接口「SHALL 返回原因」；末尾加「『招标要求』页签上不再有调用这个接口的界面（能力 `tender/requirements-tab`）」。
  - 场景「面板开着时别人批准了分析」：「甲的面板停在等待审核的状态……随后甲点『确认选中的 N 条』」→「调用方（本变更之前是分析面板）拿到的分析还在等待审核……随后调用方带『只在等待审核时确认』提交批量确认」；「甲看到『这份分析已经不是等待审核……』」→「响应里是『这份分析已经不是等待审核……』」；测试引用补全为可直接执行的命令。场景「不带这项要求的调用」不变。
- MODIFIED「计数与批准前的提示」：「要求列表上方 SHALL 显示已确认、待确认、已驳回各几条」→「投标合规矩阵顶部 SHALL 显示……，按这次分析的全部要求算」；「『批准分析』按钮旁」→「矩阵上的『批准分析』旁」；其余三句不变。场景 THEN 前加「矩阵上」，测试引用加新测试的矩阵接线。

**`tender/rfq-auto-draft`**
- MODIFIED「只在人的审核动作成功之后判定」：在「这四个动作都要求操作者对项目有写权限。」之后插入一句「投标合规矩阵上的标注即使改了审阅状态，也 SHALL NOT 触发判定：它只在分析等待审核时改审阅状态，这时的判定总是『分析还没批准』。」；其余原文不变；加场景「矩阵标注不触发」（新隔离库测试）。
- MODIFIED「结果写进响应并显示在界面上」：「招标分析面板 SHALL 在审核动作成功后显示 `quiet` 为 false 的结果」→「投标合规矩阵 SHALL 在『批准分析』成功后显示……」；其余原文不变。场景「逐条确认时不反复提示」：「操作者确认了一条要求」→「操作者调用逐条确认接口确认了一条要求」，去掉「，面板不显示」。场景「界面显示」：「在招标分析面板批准分析」→「在投标合规矩阵顶部批准分析」，「面板显示」→「矩阵顶部显示」，截图 `docs/acceptance/rfq-auto-2/panel-result.png` → `docs/acceptance/fix-22/04-matrix-auto-draft.png`（轮次那张不变）。
- MODIFIED「按分组起草时写明分组与依据」：「招标分析面板上的结果」→「投标合规矩阵上的结果」；场景「卡上写明分组」：「面板上的结果」→「矩阵上的结果」，截图 `docs/acceptance/rfq-auto-5/panel-result-group.png` 换成新测试的接线断言（矩阵渲染的是批准响应里 `rfqAutoDraft` 的说明原文）；场景「对上不止一组」不变。

## 9. 提交

| 提交 | 内容 |
|---|---|
| `cf5fd415` | 开工前复核：四件套按 main `9bed68c7` 对齐；两个新能力补 Purpose；TASKFLOW FIX-22 一行与四条待定 |
| `85d75f73` | 1.1 两个新测试与注册（改动前均为红） |
| `d4321438` | 2.1 / 3.1 服务端：纯函数、写入模块、补翻模块、读写接口、翻译接口、投标草稿、序列化；改写 BF-09a、BF-14b、CM-09a、FIT-01 |
| `7dc2bfd4` | 4.1 / 5.1 矩阵卡片、分析面板、项目解读两个按钮、页签；改写批量确认面板源码 15 条、tender-detail-ia 两条、CM-09c |
| `7774a970` | 5.1 补：详情回来时矩阵卡片不重新挂载；行上只补写「待确认 / 批准前没确认」 |
| `597cd724` | 3.1 补：岗位预览中不自动补翻；preview.test 登记；四件套同步 |
| `ac927f44` | 6.1 截图 13 张；矩阵行窄屏竖排 |
| （本报告所在提交） | 报告、全量与 CI 子集结果、tasks 6.1 / 7.1 勾选 |

只在本地提交，没有 push，没有开 PR。

## 10. 与八条硬纪律的关系

1. 零 schema：不加模型、字段、migration；新键 `zhBackfill` 与改动后的 `bidFitMatrix` 都在 `TenderAnalysisRun.summaryJson`；审阅状态用既有列的既有取值；审计进 AuditLog。`git diff 9bed68c7 HEAD -- prisma/` 为空。
2. 出站先审批：不涉及。矩阵上的确认决定询价单收哪些行，但询价仍要建 PendingAction、批准后才发（`src/lib/tender-rfq/**` 没改）；补翻只调既有的模型调用。
3. 禁止第三套队列：自动补翻挂在既有的读接口上，跑在这次请求的「响应发出后执行」里；不建表、不加 cron（`vercel.json` 没改）、不扫别的项目或别的分析；防重只是「最近一次开始补翻的时间 + 次数」，不记持有者、不续期、没有回收器（G9：不算租约）。新文件名不含架构守卫的禁用词（测试断言）；`bash scripts/test-runtime-architecture.sh` 通过（§3）。
4. 脱敏：不碰 Muse 通道；矩阵接口不输出毛利率、项目估值、我方最终报价、模型原文与错误码（隔离库断言）。合规记忆候选不再带别的项目的要求原文。
5. 不爬登录页、6. 邮箱分离：不涉及。
7. 确定性优先：一处登记过的例外（Evan 2026-11-22 同意，G8）：在既有补翻调用上新增一个触发点——同一中文化服务、同一提示词 `tender-requirement-translate` v1、50 条一批、一次最多 400 条、预算不超过 100 秒；每次分析自动最多 2 次，第 2 次要第 1 次至少译成 1 条，之后不再自动重试；只对项目最新一条；读权限即可触发。五态推出确认状态、完成与否、第二句、中文化状态、按钮显示都是查表。停掉合规记忆的自动带入后，系统不再替人写任何标注。config 第 7 条那句由 Evan 加（§7 第 5 条）。
8. 测试注册：两个新测试都注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；`check-test-registry.sh` OK，基线文件没加行。

## 11. 背景与对照（tasks 7.1 要求写进报告的几项）

**73 与 54 为什么不同**（design Context 2，按代码推断；生产核对见附录 A、B，**未核对**）
- 改动前矩阵只取「等待审核 / 已批准」里最新的一条（`bid-fit/route.ts` 原 `:23-29`），分析面板取最新的一条、不分状态（`runs/route.ts:29-32`）。
- 同一次分析里列表条数 ≥ 矩阵条数（矩阵只列前 300 条或只算强制的），54 < 73，所以两处不是同一次分析；54 条那份更新，且不在「等待审核 / 已批准」里；它已经有要求，说明过了落库，所以是「AI 数字员工分析中」或「AI 分析未完成」。一键分析完成后不会把更早的待审结果标为已被替代，所以两份并存。
- 本次之后矩阵与面板读同一条（最新的那份），它未完成时矩阵只读并写明可能不全。

**五态推出确认状态**（design D4；查表，不调模型）

| 分析状态 | 动作 | 作用于哪些行 | 写入后的五态 | 写入后的审阅状态 |
|---|---|---|---|---|
| 等待审核 | 选五态 X | 这一行（不论原来待确认、已确认还是已驳回） | X | 已确认 |
| 等待审核 | 「这不是要求」 | 这一行 | 去掉 | 已驳回 |
| 等待审核 | 「未标…设为已有」「本组全部已有」 | 没有五态、也不是已驳回的行，一次最多 300 条 | 已有 | 已确认 |
| 等待审核 | 「采纳全部历史建议」 | 有候选、没有五态、不是已驳回的行 | 候选那项（带来源） | 已确认 |
| 等待审核 | 「把这 N 条一并确认」 | 有五态而待确认的行 | 不变 | 已确认 |
| 已批准 | 选五态 X | 已确认或待确认的行 | X | 不变 |
| 已批准 | 批量 / 采纳 | 没有五态、也不是已驳回的行 | 已有 / 候选那项 | 不变 |
| 已批准 | 已驳回的行上的写入、「这不是要求」、「一并确认」 | — | 409 | 不变 |
| 未完成，或不是最新一条 | 任何写入 | — | 409 | 不变 |
| 任何 | 缺 `matrixVersion: 2` | — | 409 | 不变 |

**谁读审阅状态与五态**（design Context 4；口径本次不改，G5）：询价单与 Muse `rfq`（只收已确认且面向供应商的，No-Go / 需 RFI 的照收，G10）、页面询价入口与新投标页的询价抽屉（至少一条已确认）、自动起草（待确认条数）、提交清单、网页「下一步」、进口线索（已确认）、供应商搜索 / 采购视图 / 报价表预填（不是已驳回）、投标草稿（五态；本次起不收已驳回）、起草元信息（本次起不数已驳回）。Muse `ask` 兜底与 `next_step`、完成通知、新投标页「下一步」、工作台汇总不读审阅状态与五态。矩阵只在「最新一条且已完成」上写，就是这些读者取的那一条；最新一条未完成时矩阵只读，它们仍读更早完成的那份（登记为后续任务）。

**上线前数据的显示**（D8，不迁移，G11）：已驳回 →「这不是要求」；有五态 → 该项，仍待确认的加「待确认」（已批准的加「批准前没确认，不进询价单」）；已确认没有五态 →「已确认（未标）」；其余 →「未标」。附录 C、F、G 的条数、E（页面会换一份分析的项目）、H（已批准分析里待确认的行）、I（超过 300 条的分析）、D 的 `codes_only`（只有编号、永远判为英文、兜底按钮会一直在的要求）：**未核对**（§7 第 1 条）。

**自动补翻与第 7 条例外**：触发点是矩阵读接口（最新一条、已完成、还有英文、自动还有次数、没有补翻在进行、不在岗位预览中），交给响应发出后执行；每次分析自动最多 2 次，第 2 次要第 1 次至少译成 1 条，中断按没有进展；开始频控 150 秒（不记持有者、不续期，G9 不算租约）；预算 `min(100 秒, 请求开始 + 105 秒 − 现在)`；兜底按钮保留 60 秒频控。G8：config 第 7 条那句由 Evan 加（§7 第 5 条、TASKFLOW 待定第 4 行）。

**GATE 十二条**：全部按推荐定为 A（Lucas 2026-11-22 授权「都按照你的推荐来」）——G1 终态失败的分析只读；G2 三个批量按钮都算确认、先弹确认框，合规记忆不再自动带入，不提供批量「这不是要求」；G3 招标要求页签上不显示「关键要求」，项目解读里两个按钮改为去矩阵；G4 自动补翻最多 2 次；G5 询价等几处取哪一份本次不改（后续任务）；G6 插槽交一个对象；G7 合并顺序（已执行）；G8 第 7 条例外写进 config（由 Evan 改）；G9 开始时间 + 次数不算租约；G10 No-Go 的行照进询价单；G11 上线前数据不迁移、人点「一并确认」；G12 批准后待确认的行仍能标五态、不改确认状态。

## 多维审查

（由协调会话补）
