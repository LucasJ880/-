# Design：「招标要求」页签收口——要求只在投标合规矩阵一处（FIX-22）

## Context

动机见 proposal 的 Why。下面只写决定做法要用到的现状，都对过代码。行号以 main `9bed68c7` 为准（2026-11-30 开工复核时按它重核过一遍；它已含 FIX-12 / 13 / 14 / 15 / 17 / 18 / 19 / 20 / 20b / 21 / 23 / 24 / 25 / 26、CHAIN 全部、TREE-1 到 TREE-8、BIDPAGE-1 到 8b，都已归档）。四件套初稿按 main `13c7ed33` 写，复核时改过的地方列在报告 `docs/QINGYAN_FIX-22_REPORT.md` 第 1 节。

### 1. 两处列表各读哪一次分析

| | 投标合规矩阵 | 分析面板的要求列表 |
|---|---|---|
| 挂载 | `requirements-tab.tsx:32` | `requirements-tab.tsx:37-43`，分区 `["requirements","risks","clarifications","report","sources"]`，初始 `requirements` |
| 取数 | `GET /api/projects/[id]/bid-fit`（`bid-fit-matrix-card.tsx:80-91`） | 先 `GET …/tender-analysis/runs?latest=1`，再 `GET …/runs/[runId]`（`analysis-panel.tsx:285-313`） |
| 选哪次分析 | `latestRun`：`status in (REVIEW_REQUIRED, APPROVED)`，按创建时间取最新（`bid-fit/route.ts:23-29`） | 项目 + 组织下按创建时间取最新，**不看状态**（`tender-analysis/runs/route.ts:29-32`） |
| 列哪些要求 | 这一次的全部要求，最多 300 条，按强制优先、编号排序（`bid-fit/route.ts:42-55`）；译文截到 200 字、不带原文（`:81`）。卡片默认只显示强制的，「全部 N 条」里的 N 是总数（`bid-fit-matrix-card.tsx:96-99`、`:302`）；没有要求时整张卡不显示（`:164`） | 这一次的全部要求，不限条数、不按审阅状态过滤（`runs/[runId]/route.ts:47-50`、`:144-146`）；每行有译文全文与原文（`analysis-panel.tsx:937-940`） |
| 能做什么 | 五态标注、批量设为已有、合规记忆、翻译 | 逐条确认 / 驳回（`analysis-panel.tsx:951-979`）、勾选批量确认（`:873-928`）、「来源」（`:942-950`） |

另外两处也按矩阵的口径取：手动补翻接口（`bid-fit/translate/route.ts:30-34`）与询价单（`tender-rfq/service.ts:422-434`）。

页签上矩阵与面板之间还有 TREE-3 的「标书条款（调研树）」卡片（`requirements-tab.tsx:35`，`research-clauses-card.tsx`）：它只读调研树条款员的结论（等效品、限定品牌、加拿大含量条款与引文），不列分析摘出的要求、没有确认动作；开关关或没有调研树时不渲染。主规格 `tender/research-branches`「招标要求页只读展示条款结果」要求它在投标合规矩阵之后。

### 2. 73 与 54 为什么不同

- **只能是两次不同的分析，不可能是同一次分析的不同过滤。**
  - 同一次分析里，面板列表列全部要求，矩阵的任何计数都是它的子集：总数 ≤ 300，或者只算强制的。所以同一次分析里列表条数 ≥ 矩阵条数。
  - 54 < 73，因此面板那次与矩阵那次不是同一次。
- **54 条那次更新，且不在「等待审核 / 已批准」里**：如果它在，它就同时是两处的最新一条。
- **它有要求，说明已经过了落库那一步。**
  - 落库在一个事务里一次写完全部要求（`v2-persist-core.ts:130-146`）。
  - 一键分析在落库后还要跑后面几步，之后才终态化（`tender-workforce/tools.ts:1389` 的注释：落库后仍是 AGENT_ANALYZING）。
  - 所以它是「AI 数字员工分析中」（落库后、终态化前），或者「AI 分析未完成」（落库后失败）。
- **为什么两次会并存**：一键分析完成后不会把更早的待审结果标为已被替代。只有旧管线的重新分析会这样做（`enqueue-package.ts:536-549`；FIX-18 之后照旧，主规格 `tender/analysis-single-entry`「旧管线重新分析照旧替换未批准的结果」）。
- 生产上怎么核对：附录 A、B。

### 3. 五态存在哪、谁能标；列表上的确认写什么

- **五态的存放**：五态是 `HAVE / BUILD / PARTNER / RFI / NO_GO`（`bid-fit/route.ts:21`）。存在这次分析的 `summaryJson.bidFitMatrix[要求 id] = { fit, noteZh, by, at, provenance? }`（`:140-150`、`:201-207`），先读出摘要、再整块写回（`:170-173`）。
- **谁能标**：写权限（`:95`）。卡片只对 `canManage` 显示选择框（`bid-fit-matrix-card.tsx:253`）。`canManage` 是项目负责人、组织管理员、项目管理员或超级管理员（`api/projects/[id]/route.ts:102-108`），与写权限的判定一致（`projects/access.ts:54-110`）。
- **五态不改审阅状态**：五态标注不碰要求的 `reviewStatus`，两者今天互不相干。标注同时写进组织的合规记忆（`bid-fit/route.ts:152-169`）。合规记忆的候选排除本项目（`:71`、`:197`），所以同一个项目重新分析后，旧标注不会经合规记忆回到新的一份上。
- **合规记忆**：逐字一致的候选在页面打开时自动带入一次（`bid-fit-matrix-card.tsx:155-162`），相似的候选要人点「采纳全部历史建议」（`:327-335`）。带入的标注带 `provenance.via = "memory"`（`bid-fit/route.ts:206`）。
- **列表上的确认 / 驳回**：写的是 `TenderExtractedRequirement.reviewStatus`：`AI_EXTRACTED`（待确认）/ `CONFIRMED` / `REJECTED`（`schema.prisma:2493-2494`）。
  - 单条确认 / 驳回：`review.ts:389-417`，不看分析状态；面板在已批准时不显示按钮（`analysis-panel.tsx:951-952`）。
  - 批量确认：`review.ts:444-491`，带 `onlyWhileInReview`。
  - 批准时 `confirmAllRequirements` 可把待确认全部改为已确认（`review.ts:119-127`），界面一直传 `false`（`analysis-panel.tsx:575`）。

### 4. 谁读审阅状态与五态（本次之后写入方多了矩阵）

下面每一处取的都是「最新一份等待审核或已批准的分析」（或最新一条），口径本次不改（G5 已定 A）。

| 读者 | 读什么 | 本次之后会变什么 |
|---|---|---|
| 询价单 `tender-rfq/service.ts:422-434` → `build.ts:219-232` | 只收已确认且面向供应商的（`build.ts:33-44`），不看五态 | 矩阵上选任一五态（含 No-Go、需 RFI）就进询价单；「这不是要求」就出询价单（G10） |
| 页面询价入口 `tender-rfq/web-entry.ts:195-205`（按询价单的行项数算已确认条数；新投标页 BIDPAGE-2「① 找供应商、询价」的询价抽屉也经它） | 至少一条已确认 | 等待审核时矩阵上标一条，入口就能用 |
| 自动起草 `auto-draft-service.ts:71-80` | 待确认条数，用于「有几条没带上」 | 数随矩阵变 |
| 提交清单 `tender-submission-checklist/contract.ts:183-192` | 已确认 / 待确认 / 非已驳回 | 随矩阵变 |
| 网页「下一步」`tender-next-step/service.ts:106-107` | 待确认、已确认条数 | 随矩阵变 |
| 进口线索 `tender-import-leads/service.ts:145-155` | 已确认且面向供应商的原文 | 随矩阵变 |
| 供应商搜索与采购视图 `supplier-intel/canonical-requirements.ts:239`、`procurement-view.ts:189` | 非已驳回 | 「这不是要求」的行从此不进 |
| 报价表预填 `tender-bid-workspace/schedule-prefill-service.ts:30-45` | 排除已驳回的要求编号 | 同上 |
| 投标草稿 `tender-bid-draft/gather.ts:81-117` | 五态（不看审阅状态，`:90-93` 取前 120 条）；未标落到 `TO_CONFIRM`（`contract.ts:26-38`） | 改动前：「这不是要求」去掉五态后，这一行在草稿合规表里会成 "To confirm"。本次让它不收已驳回的行（D5） |
| 起草元信息 `api/projects/[id]/bid-draft/route.ts:30-49` | 要求总数、`bidFitMatrix` 的键数 | 同上，不数已驳回的 |
| Muse `rfq` | 经 `tender-rfq/service.ts` | 与询价单相同 |
| Muse `ask` 兜底、`next_step`（`muse-bridge/router.ts:389-408`、`:575-588`） | 最新一条的状态与要求原文，不读审阅状态与五态 | 不变 |
| 完成通知 `tender-auto-analysis/alerts.ts:210` | 按分析 id，文字「可以开始确认招标要求」 | 不变 |
| 新投标页「下一步」`bid-page-v2/next-step.ts:222`、工作台汇总 `api/projects/[id]/workbench-summary/route.ts:43-63` | 分析状态；最新一条的要求条数与强制条数，不读审阅状态与五态 | 不变 |

矩阵只在「最新一条且已完成」上写（D3），这一条就是上面各处取的那一条，所以它们读到的永远是矩阵这时显示的那一份；最新一条未完成时矩阵只读，它们仍读更早完成的那份（G5）。

### 5. 「批准分析」现在在哪

- **位置**：在面板运行头部，`data.run.status === "REVIEW_REQUIRED"` 时显示（`analysis-panel.tsx:568-582`）。
  - 面板不知道看的人有没有写权限：没写权限的人也看得到，点了 403。
  - 旁边是 `approveHintZh`「还有 N 条要求没有确认：批准后不能再确认，没确认的不会进询价单。」（`:583-588`；文案 `requirement-batch-confirm.ts:85-88`）。
- **接口**：`POST …/runs/[runId]/approve`，写权限（`approve/route.ts:23`）。
  - 只有等待审核能批准（`status.ts:19` 的状态转换表，`review-pure.ts:9-11`）；先查一次状态，再以等待审核为条件更新（`review.ts:88-101`）。
  - 成功后判定供应商情报与自动起草（`approve/route.ts:56-59`），结果显示在面板（`analysis-panel.tsx:652-676`）；TREE-5 起还在响应发出后自动起一次调研树（`approve/route.ts:60-69`，主规格 `tender/research-tree`「批准分析后自动起一次」）。本次只换调用它的按钮的位置，接口不改。

### 6. 「未完成」能用什么判定

- 状态值与中文标签（`display-labels.ts:15-26`）：PENDING 等待分析、EXTRACTING 正在提取、ANALYZING 正在分析、REVIEW_REQUIRED 等待审核、APPROVED 已批准、FAILED 分析失败、SUPERSEDED 已由新分析替代、AGENT_ANALYZING AI 数字员工分析中、AGENT_FAILED AI 分析未完成。
- 这些状态都不算「已完成」：
  - FAILED 不一定是终态：旧管线失败时没到 5 次就写下次重试时间，到了才把 `nextAttemptAt` 置空（`worker.ts:44`、`:155-185`），cron 会再认领（`constants.ts:35-40`）。
  - AGENT_FAILED 是一键分析的收尾失败（`analysis-run-service.ts:432-499`）。FIX-20b（#638，已归档 #639）之后它也不一定是终态：「从失败的这一步继续」在持发起锁的事务里把同一条记录改回「分析中」（`trigger-service.ts:512-524`；归档 design `openspec/changes/archive/2026-11-30-tender-job-continue-from-failed/design.md:36`；主规格 `tender/analysis-continue-from-failed`），已完成步骤的产出原样复用；第 9 步有 V2 分析的执行证据时只改状态（`tools.ts:1136-1160` → `analysis-run-service.ts:323-345`），否则走 V1 终态化整块换摘要（`tools.ts:1327`）。
  - AGENT_ANALYZING 在落库后、终态化前已经有要求。
- **一键分析一发起就有新记录**：第 1 步就新建一条「AI 数字员工分析中」（`analysis-run-service.ts:190-206`）；旧管线入队、文件处理完后的自动入队（`enqueue-package.ts:615-649`，开关开时）也一样新建。FIX-18（#629）之后，开了一键分析的组织上传后两条流程都不自动发起（原因 `agent_card_manual`，主规格 `tender/analysis-single-entry`「开了一键分析的组织上传后不自动发起」）。
- **分析中的那一次写标注不安全**：
  - 旧管线落库（`report.ts:400`、`v2-persist-core.ts:233-240`）与一键分析的 V1 终态化（`tools.ts:1327` → `analysis-run-service.ts:388-401`）都整块写 `summaryJson`；
  - V2 终态化只改状态（`tools.ts:1157` → `analysis-run-service.ts:323-345`）。
  - 一份分析走哪条路径，矩阵这一侧判断不了。
- 「局限说明」`summaryJson.limitations` 只是给模型的文字，本次不用。

### 7. 中文化

- **落库前的那一次**：
  - 在 PERSIST 段，租约内、事务外（`v2-resumable.ts:350-386`）。预算是 `min(240s, max(10s, 剩余 − 5s))`（`:373`）。
  - 剩余不足 8 秒的批次一条不发、直接记失败（`requirement-translate.ts:98-102`）。
  - 失败或超时的条目保留英文（`:124-145`）；模型返回的仍不是中文的条目也回退（`:134-135`）。
  - 一键分析与旧管线都走这一段（`tender-workforce/tools.ts:1434` → `advanceV2ForWorkforce`）。
- **跳过时什么都不记**：
  - 结果只把调用次数加进 `inference.llmCalls / llmFailures`（`v2-resumable.ts:376-377`）。
  - 所以事后能判断「没翻成」的只有译文字段本身：判定是 CJK 字符占比 < 15%（`requirement-lang.ts:9-14`），矩阵卡片与翻译服务共用。只有编号、标准号的文本（如「ISO 9001:2015」）永远判为英文。
- **既有补翻**：`POST /api/projects/[id]/bid-fit/translate`（`translate/route.ts`）。
  - 写权限、60 秒频控（`:19-20`、`:38-42`），总预算 100 秒（`:69`），`maxDuration` 120（`:17`）。
  - 翻要求、事实与关键事实，调 `translateAnalysisZh`（`requirement-translate.ts:168-210`）：提示词 `tender-requirement-translate` v1，50 条一批，一次最多 400 条（`:26-39`、`:78-82`）。
  - 按钮只要卡片可见的行里有英文就显示（`bid-fit-matrix-card.tsx:120-123`、`:362-377`）。
- **既有补翻会盖掉别人的标注**：
  - 它在 `:38` 读出 `summaryJson`，翻译最长 100 秒，再在 `:76-87` 以 `{...sj, criticalFacts, bidFitTranslateAt}` 整块写回；这期间别人写的 `bidFitMatrix` 会被盖掉。
  - 频控戳也是翻译做完才写（`:76` 在 `:67` 之后），所以 100 秒内连点两次，两次都会翻。
- **`after()`**：Next 16.2 的 `after()` 在响应关闭时执行回调（`node_modules/next/dist/server/after/after-context.js:68-92`，客户端中途断开也算关闭），受路由的 `maxDuration` 约束；在请求作用域外调用直接抛错（`after/after.js`）。既有隔离库测试是直接 import 路由函数调用（`requirement-batch-confirm-db.isolated.test.ts:32`），没有请求作用域。仓库里用 `after()` 的地方：cron 的短自触发请求（`api/cron/agent-runs/route.ts:7`、`:74`）；TREE-5 起批准分析的接口在响应发出后自动起调研树，`after()` 抛错（不在请求里，如脚本、测试）时就地做完（`approve/route.ts:60-69`）；AI 对话消息接口把它包成一个依赖传下去（`api/ai/threads/[threadId]/messages/route.ts:311` 的 `scheduleAfterResponse: (task) => after(task)`）。本次走最后一种写法，但交出失败时不就地做（D14）。
- **FIX-12 已有约束**：中文化不越过它的总预算（`tender-analysis-call-deadline` 的 `analysis-slice-budget`「中文化不越过它的总预算」）。

### 8. 四个页签在哪

- 都在分析面板里，按 `sections` 渲染：「中文分析」`report`（`analysis-panel.tsx:715-863`，含陈述要点的确认 / 驳回 `:827-855`）、「风险」`:988-1027`、「澄清问题」`:1029-1049`、「来源」`:1109-1140`。
- **分析者模式**：分析带「项目解读」且投标包 AI 体验开着时，面板**不看 `sections`**，换成六个页签：项目解读、关键要求、风险与缺口、澄清 / RFI、全部条款、来源（`:63-70`、`:250`）。
  - 首次进入停在项目解读（`:255-261`）。
  - 「全部条款」就是要求列表；「关键要求」是项目解读里 A–G 分组的要点（`analyst-synthesis-view.tsx:598-644`）。
  - 项目解读里有两个按钮跳「关键要求」（`analyst-synthesis-view.tsx:313`、`:488`）。
- 面板只有两处挂载：「招标要求」页签与「提交」页签（`submission-tab.tsx:151-155`，`deliverables / tasks`）。

## Goals / Non-Goals

**Goals**：见 proposal 的 What Changes。

**Non-Goals**（不动的具体到文件）：

- `src/components/tender-analysis/agent-card.tsx` 与 `src/lib/tender-workforce/agent-card-view.ts`（FIX-18 的 `buildPanelEntryView`）：FIX-18、FIX-20、FIX-20b 改它们，本次不碰。
- `src/components/tender-analysis/research-clauses-card.tsx`（TREE-3）：不碰，只在页签里换挂载位置（D13）。
- `src/components/tender-analysis/analysis-progress-banner.tsx`：不碰。
- `src/components/tender-analysis/analyst-synthesis-view.tsx`：按已定的 G3 A 只改两个按钮的文字与去处（`:313`、`:488`），其余不碰。
- 分析面板的覆盖清单那一块（`analysis-panel.tsx:515-566`，含带角色标签的文件列表 `:525-532`、`:555-562`）：文字、接线一个字不改。FIX-13 的接线断言 `package-coverage.test.ts:260-284` 读的就是它；FIX-19 的角色标签与琥珀色行（`:528`、`:558`，`document-source.test.ts` 第 5 组断言两处）显示在这里；FIX-18 的「还没纳入」按 `entry.showNotYetHint` 显示（`:546-550`）。
- 分析面板运行头部的「重新分析当前投标文件包」与空态「分析投标文件」、面板收卡片回报的两处挂载、列表接口失败时的状态处理：FIX-18 管（`single-entry.test.ts` 与 `single-entry-db.isolated.test.ts` 第 12 组按源码断言），本次只去掉同一栏里的「批准分析」与提示，这几处的写法一个字不改。
- 落库前的中文化 `src/lib/tender-auto-analysis/v2-resumable.ts:350-386`：不碰。
- 中文化服务 `src/lib/tender-auto-analysis/requirement-translate.ts` 与判定 `requirement-lang.ts`：不碰，只调用。
- 询价、自动起草与供应商情报：`src/lib/tender-rfq/**` 与 `src/lib/tender-intel/auto-supplier-run.ts` 不碰。
- 投标草稿：`src/lib/tender-bid-draft/gather.ts` 只在取要求的条件里加「不是已驳回」；`contract.ts` 与其余文件不碰。
- 提交清单、网页「下一步」、进口线索、供应商搜索、报价表预填：`src/lib/tender-submission-checklist/**`、`src/lib/tender-next-step/**`、`src/lib/tender-import-leads/**`、`src/lib/supplier-intel/**`、`src/lib/tender-bid-workspace/**` 不碰。
- 审核服务 `src/lib/tender-auto-analysis/review.ts` 与 `src/app/api/projects/[id]/tender-analysis/runs/[runId]/**` 下全部接口：不碰。`runs/route.ts`（列表）只在查询里多取 `nextAttemptAt`。
- 合规记忆的记录与匹配 `src/lib/tender-compliance-memory/**`：不碰。
- `src/lib/tender-auto-analysis/requirement-batch-confirm.ts`：不碰，只引用其中的计数与提示函数。
- `src/lib/muse-bridge/**`、`prisma/**`、`vercel.json`：不碰。

## Decisions

### D1 「本页的这次分析」= 该项目最新创建的一条，不分状态

口径与面板今天一样（`runs/route.ts:29-32`，项目 + 组织，按创建时间倒序取第一条）。

- 「已完成」= `REVIEW_REQUIRED` 或 `APPROVED`。
- 其余七种都是「未完成」，查表判定，不看要求条数、不看摘要字段。

被否决的备选：

- **两处都取「等待审核 / 已批准」里最新的一条**（即矩阵今天的口径）。
  - 面板的进度就看不到正在跑、或刚失败的那一次了，失败原因也没处说。
  - 「以下可能不全」这句话也无从谈起：那一份永远是完成的。
- **混合口径**（最新一条失败了就退回上一份完成的，网页「下一步」对旧管线 FAILED 是这样做的，`tender-next-step/service.ts:97-99`）。
  - 页面上又会出现「进度说的是 B，列表列的是 A」，正是这次要去掉的东西。
  - Evan 要的是口径定死。

### D2 面板一拿到最新一条就交给矩阵；插槽交一个对象

- 面板加一个插槽，位置在进度部分之后、收起的页签之前。
- 面板的 `runs?latest=1` 一返回最新一条，就渲染插槽，交给它一个对象：这次分析的 id、状态与「重新加载」。不等 `runs/[runId]` 详情加载完。
  - 详情加载中或加载失败时，面板照样挂一键分析卡片（FIX-18 的卡片回报照旧）、显示出错提示，矩阵照常显示。
    - 今天详情没加载到时面板走「没有数据」那一支（空态的卡片、标题、说明与「分析投标文件」）。本次在这一支里也渲染插槽；列表已带回最新一条、详情还没回来、也没有出错时，说明那一行写「正在加载这次分析…」，不再写「暂无分析记录…」（那句是给没有分析记录的项目的，FIX-18 主规格 `tender/analysis-single-entry` 只对「项目没有分析记录」规定它）。
    - FIX-18 的源码断言钉着这一支的写法：卡片仍是两处挂载、各收一次回报（`onCanStartChange={setCardCanStart}` 恰好两处），「分析投标文件」与「重新分析当前投标文件包」的显示条件仍只有 `entry.showLegacyEntry`，列表接口失败时的状态处理一字不改（`single-entry.test.ts`「接线」一节、`single-entry-db.isolated.test.ts` 第 12 组）。
  - 详情加载完后，状态改用详情里的那一个。
- 「招标要求」页签把矩阵放进这个插槽，把对象原样展开成矩阵卡片的属性。以后面板多交的字段（FIX-16 的 `incompleteNotes.matrixLine`，G6）不用改页签文件就能到卡片。
- 矩阵带 `runId` 读接口。面板每次重新加载（卡片完成、增量变更接受 / 忽略、陈述要点确认等），矩阵都拿到新的 id 与状态。
- 矩阵批准成功、收到「已有更新」的 409、或读接口说这一份已不是最新一条时，调用「重新加载」，面板与矩阵一起刷新。

被否决的备选：

- **两处各自按同一口径去取**：两次请求之间要是新建了一条分析（上传后自动入队、别人点了一键分析），页面上又是两次分析。
- **把取数提到页签里，再分给面板与矩阵**：面板的重新加载散在七八个动作里（`analysis-panel.tsx:319-339`、`:366-427`），要全部搬出来，改动大，也会碰到 FIX-18 刚接好的卡片回报。
- **等详情加载完再交给矩阵**：首屏变成「列表 → 详情（全量要求与来源）→ 矩阵」三段串行；详情失败时矩阵整张消失。
- **插槽只交三个固定参数**：FIX-16 要多交一句话时，还得改页签文件（G6 的 B）。

### D3 未完成的分析只读；写入接口用 409 拦；第二句按状态写

- 未完成时卡片不渲染任何写控件。顶部第一句是 Evan 原话「本次分析未完成，以下可能不全」，第二句按状态查表：

| 状态 | 第二句 |
|---|---|
| 等待分析、正在提取、正在分析、AI 数字员工分析中 | 分析完成后才能标注 |
| 分析失败，系统还会自动重试（`nextAttemptAt` 不为空） | 分析完成后才能标注 |
| AI 分析未完成 | 继续或重新分析完成后才能标注 |
| 分析失败，不会再自动重试；已由新分析替代 | 重新分析完成后才能标注 |

- 这次分析还没有要求时，矩阵照样显示（今天整张卡不显示，`bid-fit-matrix-card.tsx:164`），两句之后加「这次分析还没有摘出要求」。
- 矩阵读接口返回「是否还会自动重试」，判定是「状态为分析失败且 `nextAttemptAt` 不为空」。
- 写入接口在事务里锁住这次分析的记录行，重读状态；不是该项目最新一条或未完成时，返回 409，不改任何东西、不写审计：
  - 「这次分析未完成，完成后才能标注」；
  - 「页面上的分析已有更新，已为你重新加载」。卡片收到它就调用 D2 的「重新加载」。
- 「是不是最新一条」在锁里查一次。它与新建分析之间不加锁：锁住之后、提交之前有人新建了分析，这次写入仍落在原来那一份上，结果与「先写、后建」相同。
- 读接口返回这一份已不是最新一条时（面板停着、别人新建了分析），卡片同样调用一次「重新加载」，期间写一句「这次分析已不是最新的一份，正在重新加载」。
- 分析中只读是硬的：那时写进去的标注可能被整块覆盖（Context 6）。
- 终态失败（「AI 分析未完成」、不会再重试的「分析失败」）也只读（G1 已定 A）。

被否决的备选：

- **只在界面上藏，接口不拦**：旧页面、停着的标签页照样能写进去。
- **后三种状态都写「重新分析完成后才能标注」**（原稿）：旧管线还会自动重试的失败、FIX-20b 能继续的「AI 分析未完成」都会叫人白白重新分析一遍。
- **写入时拿发起分析的锁来判断最新**：要与发起分析拿同一把项目级的锁（FIX-18 的 `runWithTenderStartLock`，`src/lib/tender-workforce/single-entry.ts:98-116`；旧管线重新分析在它之后还锁 Project 行，`enqueue-package.ts:440-444`），每次标注都去挡发起分析；而且 FIX-18 design D4 不变式 2 规定持有分析记录行锁的事务不再申请这把锁，标注要先锁分析记录行（D4），两者只能二选一。换来的只是上面那个与「先写后建」结果相同的窗口。

与 FIX-18 不变式的关系：矩阵写入与补翻的开始 / 写回只锁这次分析的记录行（再改要求行、事实行），不申请发起锁、不锁 Project 行；拿发起锁的事务（两条流程的发起、FIX-20b 的继续）在锁里改分析记录行时，按锁的先后等矩阵写入提交，等待关系里没有环。批准接口也是先改分析记录行、再碰要求行（`review.ts:88-128`），与矩阵写入同一个顺序。

### D4 五态推出确认状态：写入时一并改审阅状态，审阅状态仍是询价单唯一的依据

确认状态不另存，就是 `reviewStatus`。矩阵写入时在同一个事务里同时改 `bidFitMatrix` 与 `reviewStatus`，对应关系是一张表（批准后各行按已定的 G12 A 写）：

| 分析状态 | 动作 | 作用于哪些行 | 写入后的五态 | 写入后的审阅状态 |
|---|---|---|---|---|
| 等待审核 | 选五态 X | 这一行，不论原来是待确认、已确认还是已驳回 | X | 已确认 |
| 等待审核 | 「这不是要求」 | 这一行 | 去掉 | 已驳回 |
| 等待审核 | 「未标…设为已有」「本组全部已有」 | 没有五态、也不是已驳回的行，一次最多 300 条 | 已有 | 已确认 |
| 等待审核 | 「采纳全部历史建议」 | 有候选、没有五态、不是已驳回的行 | 候选里的那项，带来源 | 已确认 |
| 等待审核 | 「把这 N 条一并确认」 | 有五态而待确认的行 | 不变 | 已确认 |
| 已批准 | 选五态 X | 已确认或待确认的行 | X | 不变 |
| 已批准 | 「未标…设为已有」「本组全部已有」「采纳全部历史建议」 | 没有五态、也不是已驳回的行 | 已有 / 候选那项 | 不变 |
| 已批准 | 已驳回的行上的任何写入、「这不是要求」、「一并确认」 | — | 拒绝 409 | 不变 |
| 未完成，或不是最新一条 | 任何写入 | — | 拒绝 409 | 不变 |
| 任何 | 请求体缺 `matrixVersion: 2` | — | 拒绝 409（D19） | 不变 |

- 写法：锁住这次分析的记录行 → 重读 `summaryJson` 与状态 → 校验（最新、已完成、行的范围）→ 只改 `bidFitMatrix` 里涉及的键 → 写回 → `updateMany` 改这几条要求的 `reviewStatus` → 提交 → 提交之后写审计（D12）。
  - 批量与采纳的「作用于哪些行」在锁里按重读到的标注与审阅状态重新筛：别人刚标成 No-Go 的行，批量「设为已有」不会盖掉。
  - 批准接口的条件更新也要更新这一行（`review.ts:88-101`），所以两者按实际先后串行。锁到时分析已批准，就按已批准几行处理。
- 合规记忆照旧只记五态（`bid-fit/route.ts:152-169`），事务外、失败不阻塞。「这不是要求」不记。
- 询价单、自动起草、提交清单、网页「下一步」、Muse 的 `rfq` 意图一个字不改，它们读的仍是 `reviewStatus`（Context 4）。
- **后果**：五态是「我方能不能做」，确认是「这是不是一条要求」。按 Evan「任一五态即视为确认」，No-Go、需 RFI、需 Partner、可开发的行都成为已确认；属于供应商侧类别的，按询价单既有口径（`build.ts:219-232`，规格 `rfq-requirement-selection`）都进询价单行项。G10 已定 A：询价单规则不改，No-Go 的行照收。

被否决的备选：

- **让询价单改读五态**：改了询价单取要求的口径（Evan：口径不变），五个读者都要跟着改。
- **读的时候由五态现算确认状态，库里不写**：`reviewStatus` 与页面会对不上，Context 4 表里的读者都看不到矩阵上的确认。

### D5 「这不是要求」= 已驳回 + 去掉五态，不是第六种五态；投标草稿不收已驳回的行

- 写法见 D4。
- 投标草稿取要求时加一个条件「审阅状态不是已驳回」（`tender-bid-draft/gather.ts:90-93`）；起草元信息的要求总数与已标条数也不算已驳回的（`bid-draft/route.ts:38-49`）。
  - 改动前：草稿不看审阅状态，选了「这不是要求」的行因为五态被去掉，在草稿合规表里成了 "To confirm"（`contract.ts:26-38` 的默认分支），与人的意思相反。
  - 也影响上线前在面板上驳回过的行：它们从此不在草稿里。这与供应商搜索、采购视图、报价表预填排除已驳回的做法一致（Context 4）。
- 「这不是要求」不撤回之前标注时写进组织合规记忆的立场：那条立场照旧会作为候选推到别的项目。撤回要改 `tender-compliance-memory/**`，登记为后续任务（tasks 7.1）。

被否决的备选：

- **在 `bidFitMatrix` 里存第六种取值**：
  - 投标草稿会把它当成一条有标注的要求（`gather.ts:114-115`，`contract.ts:38` 落到默认分支）；
  - 「已标几条」会把它算进去（`bid-draft/route.ts:49`）；
  - 合规记忆会把它当立场记下来，再推到别的项目；
  - 矩阵的五态计数、例外区也都要跟着改。
- **草稿照旧，只在 Risks 里写**：本次让「这不是要求」成为页面上唯一的驳回入口，草稿里留着 "To confirm" 的就是本次造成的错。

### D6 批准之后冻结确认状态，五态照常能标（G12 已定 A）

依据有两条：既有提示写明「批准后不能再确认」（`requirement-batch-confirm.ts:87`）；自动起草规定「批准招标分析即视为要求审核完成」（`openspec/specs/tender/rfq-auto-draft/spec.md`「起草条件」）。所以批准后：

- 已确认的行仍可在五态之间改，投标草稿批准后仍要读五态（`gather.ts:81-117`）；
- 待确认的行仍可标五态，审阅状态不变，行上写「批准前没确认，不进询价单」；
- 批量与采纳只填五态，确认框写「批准后的标注不改确认状态，没确认的不会进询价单」；
- 已驳回的行只读；不再提供「这不是要求」与「把这 N 条一并确认」。

为什么待确认的行仍可标五态：今天批准之后照样能给任何行标五态，投标草稿合规表靠它；「批准时还有 N 条没确认」是常态（`approveHintZh` 就是为此写的）。不让标，这些行在草稿里永远是 "To confirm"。批准后单条与批量都不改确认状态，所以不会出现「单条算确认、批量不算」的混淆（D9 否决的那种）。

被否决的备选：

- **批准后矩阵整张只读**：批准后改五态今天是可以的，投标草稿要用，去掉就是回退。
- **批准后待确认的行只读**（原稿的做法，即 G12 B）：对这些行就是上一条的回退。
- **批准后照样能确认**：与上面两条既有规格冲突，自动起草的「有几条没带上」也会对不上。

### D7 矩阵上的标注不触发自动起草的判定

- 矩阵只在分析等待审核时改审阅状态，这时的判定一定是 `RUN_NOT_APPROVED`（`auto-draft-pure.ts`，`quiet: true`），调用只是白跑一次查询。
- 批准后矩阵不再改审阅状态（D6）。
- 所以矩阵写入接口不调用 `maybeAutoDraftRfq` / `maybeAutoSupplierRun`，规格里写明（`rfq-auto-draft` MODIFIED）。

被否决：**照逐条确认接口那样每次都调一遍**。没有任何情形会起草，只多两次查询，也让人误以为标注会触发起草。

### D8 上线前的数据：不迁移，按显示规则对上，再给一个人点的「一并确认」（G11 已定 A）

今天两套状态互不相干，所以库里会有四种组合。每一行按下面的先后显示：

1. 已驳回 →「这不是要求」，不管它标过什么；
2. 有五态 → 该项；仍是待确认的，再加「待确认」（已批准的分析加「批准前没确认，不进询价单」）；
3. 已确认而没有五态（在旧列表上确认过）→「已确认（未标）」；
4. 其余 →「未标」。

- 分析等待审核、看页面的人有写权限、且有第 2 种「待确认」的行时，矩阵顶部写「已标的 N 条还没算确认」，并给「把这 N 条一并确认」。点后弹确认框，确认后只改这 N 条的审阅状态，留审计。
- 生产上有多少这样的行、按来源拆开各多少，看附录 C、F。

被否决的备选（都写进 G11）：

- **一次性脚本把「有五态的待确认」全改成已确认**（G11 C）：
  - 这些标注里有合规记忆打开页面时自动带入的（Context 3），从来不是人对这个项目的确认；
  - 人工标的那些，当时标五态也不等于确认，有的是顺手「全部设为已有」。
  - 批量改成已确认，会直接进询价单，正是 RFQ-AUTO-4 否决「一键全部确认」的理由（D9 的出处）。
- **只把人工标的（没有 `provenance.via = "memory"`）改成已确认**（G11 B）：合规记忆那一半的理由没了，人工那一半的理由还在。
- **不给「一并确认」，让人逐行重选**：下拉框选同一项不触发改动，人得先改成别的再改回来，很别扭。

### D9 批量标注与合规记忆（G2 已定做法 A）

「标注即确认」之后，矩阵上原来只填五态的三个批量按钮会变成「批量确认」。这推翻了 RFQ-AUTO-4 的既有决定，出处四处：

- 归档 design `openspec/changes/archive/2026-11-11-requirement-review-batch-confirm/design.md:31-41`（D1 否决「一个『全部确认』按钮」：「一次点击就把模型抽出来的全部要求变成『人确认过』，等于取消了审核」）；
- 主规格 `openspec/specs/tender/requirement-review-batch-confirm/spec.md`「勾选后批量确认」：「系统 SHALL NOT 提供不经过勾选就确认全部要求的操作，SHALL NOT 提供批量驳回」；
- TASKFLOW `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md:258` 的 RFQ-AUTO-4 一行：「没有一键全部确认，没有批量驳回」；
- 拍板人：Lucas 2026-11-11（归档 proposal「其他按照你推荐的做」）。

做法（已定 A）：

- 三个按钮保留，都先弹确认框，写明条数与「这些要求会算作已确认，属于供应商侧的会进询价单」。三个按钮是「未标 N 条全部设为已有」（今天已有确认框，`bid-fit-matrix-card.tsx:349-355`）、「本组全部已有」（今天没有）、「采纳全部历史建议」。逐字一致的合规记忆不再自动带入，与相似的候选一起由人点「采纳全部历史建议（N）」带入。批量「这不是要求」不提供，保留 RFQ-AUTO-4 的「不批量驳回」。
  - 理由：Evan 定的是「标注任一五态即视为确认」，批量标注本来就是人做的标注。
  - 理由：矩阵可用性批次的实测是「条款基本都是普通合规，不需逐条看」（`bid-fit-matrix-card.tsx:5`），批量是这张卡存在的原因。
  - 自动带入是没人操作的写入，标注即确认之后它就成了系统替人确认，必须停。
后果（G2 写全）：

- 矩阵上没有回「待确认」的路。批量误确认只能逐条改成「这不是要求」（意思又变成驳回）或重新分析。
- 「采纳全部历史建议」含相似（fuzzy）候选：凭别的项目里相似条款的立场，一次确认这个项目的若干要求，可直接进询价单。
- 等待审核时确认的行立刻能用于页面上的「问供应商要价」（`web-next-step.ts:216`），不必等批准。
- 主规格那两句 SHALL NOT 随「勾选后批量确认」一起移除；「不提供不经勾选就确认全部」换成「带确认框的批量标注」，「不提供批量驳回」在新能力里重写为「不提供批量『这不是要求』」。

被否决的备选：

- **批量按钮只填五态、不算确认**：等待审核时，同一个五态单条选算确认、批量选不算，人分不清，询价单也说不清为什么少了几条。
- **去掉全局的「未标 N 条全部设为已有」，只留按组的「本组全部已有」与采纳**（G2 的 C）：人至少要按组看一眼，但多点几下；其余后果与 A 相同，换不来更少的误确认。

### D10 「批准分析」移到矩阵顶部

- 位置：矩阵标题行下方、计数行旁边，只在分析等待审核、是最新一条、且 `canManage` 时显示。
- 请求不变：同一个接口、同样的请求体 `{ confirmAllRequirements: false }`。服务端的权限与条件不变（写权限、仅等待审核）。
- 旁边是 `approveHintZh(待确认条数)`；待确认条数按这次分析的全部要求算（D11）。
- 批准响应里的 `rfqAutoDraft` 显示在矩阵顶部，写法与今天面板上的那块相同（`analysis-panel.tsx:652-676` 搬过来）；然后调用 D2 的「重新加载」。
- 唯一可见的变化：没有写权限的人不再看到一个点了会 403 的按钮。

被否决的备选：

- **面板与矩阵两处都放**：两个「批准」入口，Evan 要的是「移到」。
- **照旧对所有人显示**：沿用了一个点了必 403 的按钮，没有好处。

### D11 来源、展开与条数

- 矩阵读接口一并取每条要求的来源记录与这次分析的文件名，序列化沿用 `serializeSourceRef`（`serializers.ts:51-97`）。点「来源」用既有的 `SourceSnippetDialog`，写法与旧列表一致。没有来源记录的写「来源未记录」，不可点。
- 每一行可以展开，展开后显示译文全文与原文。读接口返回两者全文，不再截到 200 字（`bid-fit/route.ts:81`）；行上收起时仍只显示译文前 200 字。
- 去掉读接口的 300 条上限，返回这次分析的全部要求。
  - 改动前：面板列表不限条数（`runs/[runId]/route.ts:47-50`），删掉列表后矩阵是唯一能确认的地方；300 条以后的要求再也确认不了、驳回不了、进不了询价单。
  - 卡片仍按组默认收起（`bid-fit-matrix-card.tsx:66-72`），条数多不会一次铺满。
- 批量写入一次仍最多 300 条（`bid-fit/route.ts:121`，BF-09a 守着）。未标的超过 300 条时，按钮写「未标 N 条，先把前 300 条设为已有」，一次点击只发一次请求；剩下的再点一次。
- 「已确认 · 待确认 · 已驳回」三项计数、`approveHintZh` 的待确认条数、「已标的 N 条还没算确认」都按这次分析的全部要求算；五态计数与「需要拍板的例外」不算已驳回的行（今天按 `bidFitMatrix` 全量数，`bid-fit-matrix-card.tsx:125-132`、`:215-218`）。

被否决的备选：

- **点「来源」时再去取分析详情**：详情接口会把整份分析都带回来（`runs/[runId]/route.ts:39-67`），只为一条来源太重；另开一个只取来源的接口又多一个对外面。
- **保留 300 条上限、写明只列出前 300 条**（原稿）：见上面的改动前。
- **把批量写入上限提到与列表一样大**：BF-09a 守的上限是防一次写太多行；超过 300 条的分析很少（附录 I），多点一次可以接受。
- **批量超过 300 条时前端自动分批**：要做「某一批失败就停、说清已经确认了几条」那一套（RFQ-AUTO-4 D2），一次一请求更简单。

### D12 改了审阅状态的矩阵写入留审计，提交之后写

- 动作名 `tender_requirement_matrix_mark`，目标是这次分析。
- `afterData` 记：动作（五态的哪一项 /「这不是要求」/「一并确认」/「采纳历史」）、要求号（最多 300 个，每个 ≤ 64 字）、实际改了几条。
- 写法照批量确认接口：写入事务提交之后，用吞错的 `logAudit`（`audit/logger.ts:105-112`）写；写不进去不让这次请求报错（`batch-confirm/route.ts:54-72`）。
- 只改五态不改审阅状态时不写（含已批准分析上的全部标注）。

被否决的备选：

- **在写入事务里写审计**（原稿 D4 的写法）：审计插入失败会让 PostgreSQL 事务整笔作废，违反「审计写不进去不影响写入」；若在事务回调里改用全局连接写，又会出现「写入回滚了、审计还在」。
- **不写审计**（五态标注今天就不写）：标注从此决定什么进询价单，与批量确认同等分量。
- **每条要求一条审计**：批量 300 条就是 300 行，批量确认接口也是一请求一条。

### D13 面板只留进度，其余分区收在矩阵下方

- `requirements-tab.tsx` 的分区改为 `["risks","clarifications","report","sources"]`，初始 `risks`。面板加一个「收起其余分区」的属性，默认收起。收起时只有一行标题：「风险 · 澄清问题 · 中文分析 · 来源」，分析者模式下是「项目解读 · 风险与缺口 · 澄清 / RFI · 来源」。
- **分析者模式**：页签不再无视 `sections`，按对应关系过滤：
  - `analyst_overview` ↔ `report`；
  - `analyst_risks` ↔ `risks`；
  - `analyst_clar` ↔ `clarifications`；
  - `sources` ↔ `sources`；
  - 「全部条款」与「关键要求」↔ `requirements`。
  - 分区里没有 `requirements`，这两个页签就不出现（G3 已定 A）。
  - 项目解读里跳「关键要求」的两个按钮（`analyst-synthesis-view.tsx:313`、`:488`），在这个页签不可见时改为滚到矩阵（矩阵根元素加 `id="bid-fit-matrix"`），文字为「去投标合规矩阵逐条看」。
- **旧管线「分析失败」的白话**：最新一条是「分析失败」时，分析状态那一栏多一句固定的话（Evan 需求 1「失败原因」）：
  - 还会自动重试：「这次分析出错了，系统会自动重试。」
  - 不会再重试：「这次分析出错停下了，不会再自动重试，请重新分析。」
  - 判定与矩阵同一个（D3）；面板经分析记录序列化多拿一项「是否还会自动重试」（`serializers.ts:13-49`；列表接口 `runs/route.ts:29-62` 的查询多取 `nextAttemptAt`，详情接口 `runs/[runId]/route.ts:133-136` 已经展开整条记录）。
  - 不显示内部错误文本 `errorMessageSanitized`。
- **从面板删掉的代码**：
  - 要求列表渲染 `analysis-panel.tsx:865-986`；
  - 批量确认的状态与函数 `:266-269`、`:341-364`、`:487-491`；
  - 「批准分析」与提示 `:568-588`；
  - 自动起草结果那一块 `:652-676`，搬到矩阵。
- 面板的 `id="tender-analysis"` 锚点留在进度部分。网页「下一步」与提交清单都指向它（`web-next-step.test.ts:241`、`checklist.test.ts:165`），它就在矩阵正上方。
- **TREE-3 的「标书条款（调研树）」卡片**：今天在矩阵与面板之间（`requirements-tab.tsx:35`）。本次矩阵挪进面板的插槽后，它挂在面板之后（收起的分区之后、正式澄清之前），仍在投标合规矩阵之后（主规格 `tender/research-branches`「招标要求页只读展示条款结果」）。不放进插槽：插槽只在面板拿到分析记录时渲染，而调研树可以由人在没有分析记录时发起，放进去这时就看不到了。卡片组件本身不改。
- 页签从上到下：进度条 → 面板的进度部分 → 投标合规矩阵 → 收起的分区 → 标书条款（调研树）→ 正式澄清（RFI）。

被否决的备选：

- **把面板拆成两个组件分别挂**：两份取数，回到 D2 否决的问题。
- **四个页签默认展开**：Evan 说的是「折叠放在矩阵下方」。
- **旧管线失败显示 `errorMessageSanitized`**：那是 worker 的内部错误文本（`worker.ts:174`），不是给人看的。

### D14 自动补翻的触发点：矩阵读接口，交给「响应发出后执行」

- 触发点在矩阵读接口 `GET …/bid-fit` 里，按以下顺序：
  1. 算出这次分析的中文化状态（D16）。只有这一份是该项目最新的一条时才可能是「该补」。看页面的人处在岗位预览中（只读）时不交出（主规格 `authorization/position-preview`：预览期间的 GET 不写业务数据；`src/lib/preview/__tests__/preview.test.ts` 的写库 GET 登记表要求登记，登记为「预览中不自动补翻」。开工复核时漏了这条主规格，CI 子集跑出来后补上）。
  2. 是「该补」时，把一件事交给「响应发出后执行」：开始频控（D15）→ 翻译 → 合并写回（D17）。
  3. 交出去成功，响应里的中文化状态写「自动补翻中」；交出去失败（抛错），按没有补翻处理，什么都没占用。
- 「响应发出后执行」是读接口的一个依赖：生产上是 Next.js 的 `after()`；隔离库测试换成测试自己收集、自己等待的执行（Context 7：`after()` 在请求作用域外会抛错）。
- 开始频控放在交出去的那件事里做，不在响应之前做：两个读请求都会回「自动补翻中」，交出去的两件事里只有一件能开始，另一件什么都不做；交出去失败也不会白占一次次数。
- 补翻调用与手动接口抽成同一个函数（`zh-backfill.ts`），只是被两个入口调用：取目标 → `translateAnalysisZh(…, { timeoutMs })`（预算见 D18）→ 合并写回。
- 路由文件加 `export const maxDuration = 120`，与手动补翻接口相同。
- 「有没有英文」看这次分析的要求译文、事实中文与关键事实文字，判定函数与卡片、翻译服务同一个（`requirement-lang.ts:9`）。

为什么不算新队列、新调度（硬纪律第 3 条）：

- 不建表、不加模型字段，不加 cron 条目，不扫描别的项目或别的分析。
- 只有有人打开**这个项目**的「招标要求」页签时才可能发生，做的事限定在**这一次分析**（该项目最新的一条）。
- 补翻跑在这次请求自己的生命周期里（`after()` 受同一个 `maxDuration` 约束）。
- 没有 worker 名单、没有持有者、没有续期、没有心跳、没有回收器；函数中途被杀，不会有任何东西去接手。下次有人打开页面时按次数（D15）重新判定，次数用完就停。
- 唯一的状态是这次分析摘要 JSON 里的「最近一次开始补翻的时间」与次数。手动补翻接口今天就把频控戳 `bidFitTranslateAt` 写在同一处，性质相同。G9 已定 A：它不算第 3 条禁止的租约。

被否决的备选：

- **挂进既有的 `/api/cron/tender-auto-analysis`，每个 tick 找还有英文的分析补翻**：
  - 那是一个「找活干」的扫描，就是第 3 条禁止的东西换了个名字；
  - 「CJK 占比 < 15%」写不成 SQL，每个 tick 要把很多分析的全文读出来算；
  - 旧管线 cron 还受它自己的开关约束。
- **加进一键分析的计划（第 9 步之后加一步）或终态化**：
  - 改了 Job 计划与运行时面（runtime-architecture 基线）；
  - 只覆盖一键分析，旧管线还要另挂；
  - 落库前那一次就是在这条链上被截止时间挤掉的。
- **卡片打开时自动调用手动补翻接口**：
  - 只有有写权限的人能触发，只读成员会一直看到英文；
  - 要求标签页开着 100 秒，两个标签页要靠客户端自己防重。
- **把落库前那一次改成可让出、下一切片接着翻**：
  - 为了一个格式转换推迟整份分析的终态化，还要改 FIX-12 刚定的切片逻辑；
  - 对已经落了英文的分析没有任何用。
- **在响应之前先认领、再交出去**（原稿）：交出去失败时次数已经占了却什么都没做；测试里没有请求作用域，认领之后就抛错。
- **对任何带 `runId` 的已完成分析都补**（原稿）：停着的旧标签页、手工带旧 id 的请求能让每一份历史分析各补 2 次。

### D15 防重与次数：开始时间与次数写在这次分析的摘要里，锁行判定

`summaryJson.zhBackfill = { startedAt, startedKind, autoAttempts, autoLastTranslated, last: { at, kind, translated, failed } }`。`startedKind` 与 `last.kind` 取 `auto` / `manual`。不记是谁、不记哪个进程。

- **开始**（自动与手动共用）：在事务里锁住这次分析的记录行，重读摘要，然后判定：
  - 「有补翻在进行」=`startedAt` 不早于 150 秒前，且 `last` 为空或 `last.at` 早于 `startedAt` → 不开始（自动：这次不补；手动：409「正在自动翻译，请稍候」）；
  - 自动开始时，还要满足「还有次数」：`autoAttempts = 0`，或 `autoAttempts = 1` 且 `autoLastTranslated ≥ 1`；并在锁里再确认一次这次分析仍有英文（两个读请求先后交出的两件事里，后一件看到前一件已经译完就不开始、不占次数；实施时补的，与规格「读到英文就自动补翻」的条件一致）；
  - 否则写 `startedAt = now`、`startedKind`；自动的 `autoAttempts + 1`，`autoLastTranslated` 置空；提交。
- **结束**：在写回那个事务里写 `last = { at: now, kind, translated, failed }`；自动的写 `autoLastTranslated = translated`；手动的照旧写 `bidFitTranslateAt`。
- **中断**：`startedAt` 早于 150 秒前、而 `last.at` 早于它（或 `last` 为空）的，是中断的那一次。它已计入次数，`autoLastTranslated` 为空，按「没有进展」算：中断的第 1 次之后不发第 2 次，直接到兜底按钮。
- **150 秒**：大于 `maxDuration` 120 秒。
- **上限 2 次的理由**：每次最多 400 条、预算不超过 100 秒。实测每批 50 条 15–25 秒（`requirement-translate.ts:34-38`），100 秒约译 200–300 条，2 次覆盖 400 条。第 1 次一条也没译成，多半是模型或账户的问题，再试也一样，所以不发第 2 次。G4 已定 A：2 次。

被否决的备选：

- **翻译期间一直持有 PostgreSQL 锁**：把一个连接占 100 秒、跨模型调用，FIX-18 也否决了长时间持锁的做法（归档 design `openspec/changes/archive/2026-11-30-tender-analysis-single-entry/design.md` D4「被否决：一键分析也锁 Project 行」：最长 20 秒的启动事务都不让锁 Project 行）。
- **只用既有的 60 秒频控戳**：戳是翻完才写的（Context 7），挡不住翻译期间的第二次；它也没有次数。
- **记下持有者（`runningBy`）**（原稿）：判定用不到它；有了持有者、到期回收，就是 FIX-18 D4 否决的那种（「新建锁表或租约。违反硬纪律 1、3。」）。
- **中断按「有进展」算、再给一次**：中断多半是平台把函数停了（部署、超时），再来一次多半一样；兜底按钮还在。

### D16 中文化状态与兜底按钮

矩阵读接口返回 `zh: { state, englishCount, attempt }`，`state` 由纯函数查表：

| 条件 | `state` | 卡片 |
|---|---|---|
| 分析未完成，或不是最新一条，或没有英文 | `none` | 什么都不显示 |
| 有英文，补翻正在进行，或这次刚交出去 | `auto` | 自动的写「正在自动翻译成中文…」，手动的写「正在翻译成中文…」；每 15 秒重读 |
| 要求译文里有英文、没有在进行、自动次数用完 | `fallback` | 有写权限：「翻译成中文」按钮；没有：「有 N 条要求还是英文，自动翻译没有译完，请项目负责人点「翻译成中文」」 |
| 只有事实或关键事实还是英文、自动次数用完 | `none` | 什么都不显示（矩阵不显示事实；手动接口仍可调用） |

- `englishCount` 是要求译文里还是英文的条数，由服务端对这次分析的全部要求算，不再只算卡片当前可见的行（今天是 `bid-fit-matrix-card.tsx:120-123`）。触发自动补翻看要求、事实、关键事实三样。
- `attempt` 是这次补翻是第几次自动补翻（手动时为 0）。卡片按它计重读次数：同一个 `attempt` 最多重读 12 次（3 分钟）；`attempt` 变了重新计；12 次用完停下，写「自动翻译还没完成，稍后刷新页面查看」。
- 手动按钮的接口、60 秒频控、返回字段都不变。
- 已知限制：只有编号、标准号的要求（Context 7）永远判为英文，补完两次后兜底按钮会一直在，点了也译不成。报告里列出附录 D 查到的条数。

被否决的备选：

- **一直显示按钮**：Evan 要的是兜底。
- **重读次数一次计满 12 次、不分第几次**（原稿）：第 1 次约 100 秒后再自动发第 2 次，两次合计可超过 3 分钟，卡片会停在「正在自动翻译成中文…」不再刷新。

### D17 补翻写回与标注写入都只改自己的键

两边都在事务里锁这次分析的记录行，重读摘要，只改自己的键：

- 补翻只改 `criticalFacts` 里被译的那几个槽的 `text`、`zhBackfill`、`bidFitTranslateAt`；
- 标注只改 `bidFitMatrix` 里涉及的键。

要求与事实的译文按行更新，条件是这一行的译文还等于翻译前读到的那一句。这一步防的是两次补翻交错，正常情况下 D15 已经挡住了。手法与 FIX-10 / FIX-11 给调查室摘要定的写入入口相同（`src/lib/tender-room/summary-json.ts:1-11`：锁住 → 重读 → 只改自己的键；那里锁的是项目行，这里锁的是分析记录行）。

被否决：**用 `jsonb_set` 按路径原子改**。标注写入要先读出当前标注做校验（D3、D4），校验与写入仍要在同一个锁里，`jsonb_set` 省不掉锁，还多一套原生 SQL 写法。

### D18 时间预算从请求开始算

- 补翻预算 = min(100 秒, 请求开始时刻 + 105 秒 − 现在)。「请求开始时刻」在项目级守卫检查通过之后紧接着记下（守卫必须是第一步，D21），交给补翻；手动接口同样。守卫本身的几十毫秒落在 15 秒余量里。
- 留出的 15 秒给写回：最多 400 条要求、400 条事实的按行条件更新，加一次摘要写回，一个事务。
- 剩余不足 8 秒时中文化服务一批都不发（`requirement-translate.ts:98-102`），所以预算算出来很小时这次补翻译成 0 条，按「没有进展」记。

被否决：**照旧从翻译开始时算 100 秒**（原稿）：读接口在交出去之前要取全部要求、来源、事实与合规记忆，冷启动时再加几秒；100 秒翻译加写回会顶到 120 秒，被平台停掉时整次写回丢失，还白占一次次数。

### D19 旧页面的写入（部署过渡）

- 矩阵写入接口要求请求体带 `matrixVersion: 2`；缺了就返回 409「页面版本过旧，请刷新页面后再标注」，不写任何东西、不写审计。
- `action: "apply-memory"` 不再接受 `mode: "exact"`（旧卡片打开页面时自动带入用的就是它，`bid-fit-matrix-card.tsx:155-162`）。
- 原因：Next.js 客户端导航不换已加载的脚本，部署后没刷新的页面还跑着旧卡片。旧卡片挂载时自动调 `apply-memory`、批量按钮的确认框写着「已标条目不受影响」，新服务端会把这些写入都算成确认，就成了「没人操作时写标注」。

被否决的备选：

- **只拒绝 `mode: "exact"`**：旧卡片的单条与批量标注仍会被算成确认，而它的确认框没告诉人这一点。
- **不处理**：部署那几天会有无人操作的确认进询价单。

### D20 测试分两层

- `src/lib/tender-auto-analysis/__tests__/requirements-tab-converge.test.ts`（纯函数与源码接线，进 CI 子集）：
  - 九种状态的完成判定、D3 的第二句（含「分析失败」会不会重试两种）与旧管线失败的两句白话；
  - D4 的表逐行（含已批准几行）；
  - D8 的四种显示与已批准的后缀；
  - D16 的状态表、按 `attempt` 计的 12 次重读与停下后的那句话；
  - D15 的开始、次数、中断判定（纯函数部分）；
  - 源码断言：面板里没有要求列表、确认 / 驳回 / 批量确认 / 批准的请求；面板拿到列表结果就渲染插槽、页签把插槽对象原样展开给卡片；矩阵的 `runId` 来自面板；卡片收到 409 与「不是最新一条」时调用重新加载；卡片加载后不会自动调用带入；批量按钮都过确认框；写入请求都带 `matrixVersion: 2`；行可展开显示原文；自动补翻与手动补翻调用同一个函数；读接口经可替换的依赖交出补翻；投标草稿取要求的条件里有「不是已驳回」；`vercel.json` 没有新条目；新文件名不含架构守卫的禁用词（`runtime-architecture/guards.ts:83-105`）。
- `src/lib/tender-auto-analysis/__tests__/requirements-tab-converge-db.isolated.test.ts`（隔离库；没有隔离库时跳过）。建 `ProjectDocument` 夹具时一律写 `source: "upload"`（FIX-19）。
  - 12-3 的形状（较早的待审 73 条 + 较新的 AI 分析未完成 54 条）；
  - 未完成、不是最新、缺 `matrixVersion` 的 409；
  - D4 每一行的写入与审计（审计在提交之后、审计失败不影响写入）；
  - 批准与标注并发；
  - 已批准分析上待确认的行标五态后审阅状态不变；
  - 询价单按矩阵确认的结果取行（含 No-Go 的行）；
  - 投标草稿不收已驳回的行，起草元信息不数它们；
  - 读接口不设 300 条上限、批量写入 301 条被拒；
  - 矩阵标注不触发起草；
  - 跨项目 404；
  - 自动补翻（假的模型调用，「响应发出后执行」换成测试收集的执行）：两次读只开始一次；不是最新一条不补；第 1 次零进展不发第 2 次；第 1 次中断不发第 2 次；第 1 次有进展发第 2 次后停；补翻期间写入的标注保留；手动接口在补翻中 409、在最新一条未完成时 409；交出去抛错时次数不变；
  - 响应里没有模型原文与错误码。

被否决：**只写源码断言**。并发、锁、409 不写库测不出来。

### D21 改动的接口照 FIX-21 的守卫写法

本次改的四个接口都在 `src/app/api/projects/[id]/` 下：`bid-fit/route.ts`（GET、POST）、`bid-fit/translate/route.ts`（POST）、`bid-draft/route.ts`（GET）、`tender-analysis/runs/route.ts`（GET）。FIX-21（#554，已归档 #560，主规格 `projects/route-access-guard`）的目录守卫测试 `src/lib/projects/__tests__/project-routes-guard.test.ts` 每次现场枚举这个目录，要求每个处理函数（归档 design `openspec/changes/archive/2026-11-23-project-intel-bidpackage-access/design.md` D9）：

- 第一步、不带条件地调用名单里的项目级守卫（`const x = await requireProjectReadAccess(…)` 这一类，不在 `if`、`try`、三元里）；
- 紧接着的下一条语句就检查结果（`if (x instanceof NextResponse) return x` 或 `isAccessError(x)`）；
- 守卫之前只许取路由参数、读请求体、取文件常量的别名：不读库、不调模型、不写审计，也不能有别的表达式语句、`if`、提前 `return` 或别的调用；
- 守卫的项目参数来自路由参数里的 `id`，守卫之后不再以任何方式用路由参数。

这四个接口今天已经是这个写法（`bid-fit/route.ts:35-37`、`:94-96`，`translate/route.ts:26-28`，`bid-draft/route.ts:26-28`，`runs/route.ts:21-23`）。本次的改动全部放在检查之后：读 `runId`、记请求开始时刻（D18）、校验 `matrixVersion`、交出补翻都在检查之后。

被否决：**在守卫之前记请求开始时刻**。守卫之前的 `const t = Date.now()` 也是一次别的调用，目录守卫会判失败（主规格 `projects/route-access-guard`「项目地址下的每个接口取完参数就先过项目级权限检查」）；守卫的几十毫秒落在 D18 的 15 秒余量里，没有必要为它破例。

## 五态推出确认状态（速查）

- 等待审核时：选五态任一项 → 已确认；「这不是要求」→ 已驳回；没有回「待确认」的路。
- 已批准后：五态照常能标，审阅状态不再变；已驳回的行只读。
- 未完成的分析、不是最新一条的分析一律只读。
- 询价单仍只认「已确认」。

## 与八条硬纪律的关系

1. **零 schema**：遵守。
   - 不加模型、字段、migration。
   - 新键 `zhBackfill` 与改动后的 `bidFitMatrix` 都在 `TenderAnalysisRun.summaryJson`，这是矩阵标注（`bid-fit/route.ts:16-17` 注释「additive JSON，零 schema」）与频控戳已在用的位置。
   - 审阅状态用既有列的既有取值；「是否还会自动重试」由既有列 `nextAttemptAt` 现算；审计进 AuditLog。
2. **出站先审批**：不涉及。
   - 本次没有对外发送。
   - 矩阵上的确认决定询价单收哪些行，但询价仍要建 PendingAction、批准后才发（`tender-rfq/service.ts` 未改）。
   - 补翻只调模型，这是既有调用。
3. **禁止第三套队列**：遵守。
   - 自动补翻挂在既有的读接口上，不新增 scheduler / queue / worker registry，理由见 D14。
   - 防重是「最近一次开始补翻的时间 + 次数」：不记持有者、不续期、没有心跳与回收器，不被任何别的模块读，与既有的 60 秒频控戳同性质。FIX-18 D4 把「租约」列为违反第 1、3 条，本次的写法为此去掉了持有者；G9 已定 A（Lucas 2026-11-22 授权）：不算租约。
   - 不拿 FIX-18 的项目级发起锁，也不在持有分析记录行锁时申请它（FIX-18 不变式 2，见 D3）；锁只在一个短事务里拿，不跨模型调用（D15）。
   - 新文件名 `requirement-matrix.ts`、`requirement-matrix-write.ts`、`zh-backfill.ts` 不含 `guards.ts:83-105` 的禁用词；`src/lib/tender-auto-analysis` 不在冻结区（`manifest.ts:250-260`）。
4. **脱敏**：不涉及 Muse 通道。同方向的一条是矩阵接口不输出毛利率、项目估值、我方最终报价、模型原文与错误码（规格里有 SHALL NOT）。
5. **不爬登录页**：不涉及。
6. **邮箱分离**：不涉及。
7. **确定性优先**：一处登记过的例外，其余遵守。
   - **例外（Evan 2026-11-22 同意）**：在既有补翻调用上新增一个触发点，不新增调用类型。
     - 自动补翻调用的就是「翻译成中文」那个中文化服务，提示词 `tender-requirement-translate` v1 不变，50 条一批，每次最多 400 条，总预算不超过 100 秒，FIX-12 的「中文化不越过它的总预算」照样约束它（`requirement-translate.ts:26-39`、`:96-102`、`:118-119`，开工复核时对过）。
     - 它不走数字员工队列，FIX-15 的「整次调用截止」（`agents/workforce-invocation-budget`）管不到它；时间上限来自 D18 的预算与路由的 `maxDuration`。
     - 次数上限：每次分析自动最多 2 次，第 2 次只在第 1 次至少译成 1 条时发生；之后不再自动重试，没有定时重试。
     - 只对该项目最新的一条分析；读权限即可触发（只读成员也能让英文变中文），花费由次数封顶。
     - 手动兜底按钮保留 60 秒频控。
     - 模型只做格式转换，不碰任何判定字段（规格「补翻只改译文」）。
   - 五态推出确认状态、完成与否、第二句文案、中文化状态、按钮显示都是查表。
   - 停掉合规记忆的自动带入后，系统不再替人写任何标注。
   - G8 已定 A：本例外写进 `openspec/config.yaml` 第 7 条（与 KPI-2 并列）。config 由 Evan 改（CLAUDE.md §3），不在本 change 里改，登记为后续任务（tasks 7.1）。
8. **测试注册**：遵守。两个新测试都注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；`bash scripts/check-test-registry.sh` 通过，`ci/test-registry-baseline.txt` 不加行。

## 相邻 change 与合并顺序

定的顺序（G7 已定 A）：#548 FIX-17 → FIX-21 → FIX-19 → FIX-14 → FIX-20 → FIX-15 → FIX-18 → FIX-20b → FIX-22 → FIX-16。实际合并的先后是 FIX-17 #548 → FIX-21 #554 → FIX-14 #569 → FIX-20 #607 → FIX-19 #610 → FIX-15 #614 → FIX-18 #629 → FIX-20b #638（FIX-14、FIX-20 比定的早，都与本 change 无关），都已合并、已归档；FIX-20b 归档 #639 之后的 main `9bed68c7` 已合入本分支（合并提交 `5e752146`），2026-11-30 开工复核按它逐条核对。FIX-16 仍排在本次之后。

| change | 改到本页的地方 | 与本 change 的交互 | 现状与处理 |
|---|---|---|---|
| FIX-12 `tender-analysis-call-deadline`（#540，归档 #545，主规格 `tender/analysis-slice-budget`） | 落库前的中文化与补翻接口的总预算截止（`requirement-translate.ts:118-119` 的 `deadlineAt`） | 自动补翻调用同一个中文化服务，「中文化不越过它的总预算」照样约束它 | 已合并。本次不改中文化服务；预算按 D18 算好后交给它 |
| FIX-13 `document-parse-nul-and-reason`（#546，归档 #547，主规格 `tender/analysis-package-coverage`） | `analysis-panel.tsx` 覆盖清单（`:515-566`）、给分析者视图传 `currentParseErrors`（`:709-711`）；`analyst-synthesis-view.tsx` 排除列表 | 主规格「分析面板显示解析失败原文与下一步」「分析面板提醒还没纳入的能读文件」都在面板进度部分，本次保留那一块；本次删掉的列表、批准、批量都在它下面 | 已合并。覆盖清单一字不改；`package-coverage.test.ts:260-284` 照旧全过。这两条主规格本次之后仍成立，不写 MODIFIED |
| FIX-17 `project-files-access-guard`（#548，归档 #549） | 项目文件两个接口 | 无共同文件 | 已合并，无交互 |
| FIX-21 `project-intel-bidpackage-access`（#554，归档 #560，主规格 `projects/route-access-guard`） | 目录守卫测试 `src/lib/projects/__tests__/project-routes-guard.test.ts`：`src/app/api/projects/[id]/` 下每个处理函数取完参数就先过项目级守卫、紧接着检查结果 | 守卫测试覆盖本次改的四个接口 | 已合并。本次改的 `bid-fit`（GET / POST）、`bid-fit/translate`、`bid-draft`、`tender-analysis/runs` 照这个写法（D21）；守卫测试照旧通过 |
| FIX-14 `extracted-text-nul-other-paths`（#569，归档 #577） | 其它抽取路径入库前清理 U+0000 | 无共同文件 | 已合并，无交互 |
| FIX-19 `tender-package-exclude-generated`（#610，归档 #618，主规格 `tender/analysis-package-inputs`） | 选包、就绪、覆盖计数；`runs/[runId]/route.ts` 的文件角色标签「不是上传的招标文件（重新分析后不再纳入）」，显示在面板覆盖清单下的文件列表并标琥珀色（`analysis-panel.tsx:528`、`:558`） | 本次保留那份带角色标签的文件列表（规格「要求只在矩阵一处列出」写明面板继续显示文件纳入情况）；`document-source.test.ts` 第 5 组断言面板里那两处琥珀色行 | 已合并。隔离库测试建 `ProjectDocument` 夹具一律写 `source: "upload"`。12-3 按 FIX-19 的步骤重新分析后，条数会与 73 / 54 都不同 |
| FIX-20 `tender-job-synthesis-degrade`（#607，归档 #609） | `agent-card.tsx`、作业详情页；不碰 `analysis-panel.tsx` | 第 8 步失败的一键分析以「等待审核」收尾，矩阵显示「未完成」的情形相应变少 | 已合并。本次的判定不用改；卡片的原因由它与 CHAIN-0c 显示，矩阵不显示 |
| FIX-15 `workforce-invocation-deadline`（#614，归档 #621，主规格 `agents/workforce-invocation-budget`） | workforce 运行时与 `src/lib/tender-workforce/tools.ts` | 只约束数字员工一次调用里的模型请求。自动补翻不走数字员工队列（挂在矩阵读接口上，D14），不受它约束；本文引用的 `tools.ts` 行号按合并后的文件重核过（`:1136-1160`、`:1157`、`:1327`、`:1389`、`:1434`） | 已合并，无交互 |
| FIX-18 `tender-analysis-single-entry`（#629，归档 #631，主规格 `tender/analysis-single-entry`） | `analysis-panel.tsx`：<br>• 运行头部「重新分析当前投标文件包」（`:589-599`）与空态「分析投标文件」（`:463-472`）只按 `entry.showLegacyEntry`（`buildPanelEntryView`，`src/lib/tender-workforce/agent-card-view.ts`）显示；<br>• 空态说明取 `entry.emptyText`；<br>• 「还没纳入」按 `entry.showNotYetHint` 显示（`:546-550`），能用卡片发起的人改在卡片上看到；<br>• 面板两处挂卡片、收卡片的 `canStart` 回报；列表接口带 `agentCardEnabled`。 | **同一个按钮栏**：本次去掉同一栏里的「批准分析」与提示（`:568-588`）。<br>主规格「能用卡片发起的人只看到卡片上的发起按钮」说的是发起分析的按钮；「批准分析」不是发起按钮，挪到矩阵顶部、只给有写权限的人不与它冲突。空态说明「……完成后结果显示在这里」只在项目没有分析记录时出现，这时没有矩阵，仍成立。「请用本页下方的分析按钮」仍成立：旧按钮还在卡片正下方的运行头部。 | 已合并。<br>• 面板里 FIX-18 的写法一字不改，`single-entry.test.ts`「接线」一节与 `single-entry-db.isolated.test.ts` 第 12 组的源码断言照旧通过（两处 `onCanStartChange={setCardCanStart}`、两个旧按钮的显示条件只有 `entry.showLegacyEntry`、列表失败的状态处理）。<br>• D2 在「没有数据」那一支里加插槽，不加第三处卡片挂载。<br>• 发起锁的不变式 2（持有分析记录行锁的事务不再申请发起锁）本次遵守（D3）。<br>• 它的 G1 已定 B：开了一键分析的组织上传后不自动发起，「上传一次、矩阵只读一段」只出现在没开一键分析、又开着自动入队的组织（Risks）。<br>• 这条主规格本次之后仍成立，不写 MODIFIED |
| FIX-20b `tender-job-continue-from-failed`（#638，归档 #639，主规格 `tender/analysis-continue-from-failed`） | `agent-card.tsx` 加「从失败的这一步继续」；把同一条「AI 分析未完成」改回「分析中」（`trigger-service.ts:512-524`）；继续成功后卡片刷新一次下方面板，跑完再调用「分析结束」回调 | 「AI 分析未完成」不一定是终态。D3 第二句「继续或重新分析完成后才能标注」按它写；面板每次重新加载都把新的状态交给矩阵（D2），所以继续时矩阵从「AI 分析未完成」换成「AI 数字员工分析中」，跑完换成等待审核 | 已合并。主规格「点了继续之后的卡片」写的「刷新一次下方的审阅面板」本次之后仍成立（矩阵在面板的插槽里，跟着面板刷新），不写 MODIFIED |
| TREE-3 `research-branches-awards`（#584，归档 #591，主规格 `tender/research-branches`） | `requirements-tab.tsx:35` 在矩阵与面板之间挂「标书条款（调研树）」卡片；主规格要求它在投标合规矩阵之后 | 本次矩阵挪进面板的插槽，卡片改挂在面板之后（收起的分区之后），仍在矩阵之后（D13） | 已合并。卡片组件不改 |
| BIDPAGE-1 到 8b（新投标页，已归档） | 新页面「下一步」只看分析状态（`bid-page-v2/next-step.ts:222`）；「① 找供应商、询价」的询价抽屉经 `tender-rfq/web-entry.ts` 取已确认的要求 | 不读矩阵接口、不读 `bidFitMatrix`；询价抽屉与页面询价入口同一口径（Context 4） | 已合并，无代码交互；矩阵上的确认经同一入口进新页面的询价 |
| CHAIN-2d / 3d / 3e 等 | `tender-bid-draft/gather.ts` 读备忘时先裁剪旧版备忘（CHAIN-2d）；其余不在本页 | 本次只在 `gather.ts` 取要求的条件里加「不是已驳回」，不碰备忘裁剪 | 已合并，无交互 |
| FIX-22（本 change） | 见 proposal Impact | — | — |
| FIX-16 `tender-analysis-incomplete-notes`（未合并，四件套在 `/home/user/wt/fix16/openspec/changes/tender-analysis-incomplete-notes/`，`957c7325`） | 面板进度部分里「分析状态那一栏」正下方加「这次分析有几处没做完」；经矩阵插槽多交一个 `incompleteNotes.matrixLine`，矩阵在分析已完成、有内容段没读完时在顶部显示「以下要求可能不全：……」（FIX-16 design D8、D14）；它的「已完成」用本次 `requirement-matrix.ts` 的判定函数 | 面板进度部分与矩阵卡片顶部 | 放在本次之后，与 FIX-16 自己的 D15 一致。<br>• 本次规格「要求只在矩阵一处列出」是禁止式，不枚举面板能显示什么，FIX-16 不用对本能力写 MODIFIED。<br>• D2 的插槽交一个对象、页签原样展开给卡片，FIX-16 只改面板（多交字段）与卡片（渲染那一句），不改页签文件。<br>• 两句不同时出现：未完成时只有本次的「本次分析未完成，以下可能不全」，已完成时才可能有 FIX-16 那句（FIX-16 D14） |


## 验证方式

- **纯函数与接线**：`npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge.test.ts`。改动前退出码非 0。
- **隔离库**：`NODE_ENV=test npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge-db.isolated.test.ts`。改动前，12-3 形状、确认状态、409、投标草稿、补翻各组都失败。
- **改写后照旧全过的既有测试**（基线：本机 2026-11-22 在 main 上跑的通过数；开工时在 `5e752146`（= main `9bed68c7` 合入后）上重记一次，写进报告）：

| 测试 | 基线 | 本次改哪里 |
|---|---|---|
| `src/lib/tender-auto-analysis/__tests__/bid-fit-usability.test.ts` | 19 | BF-09a、BF-14b 改读逻辑实际所在的文件，意思不变；BF-09b 断言照旧 |
| `src/lib/tender-auto-analysis/__tests__/requirement-batch-confirm.test.ts` | 54 | 「面板源码」一段里读面板的 15 条改为「面板里已没有」；读 `review.ts` 与接口的几条、纯函数部分不动 |
| `src/lib/tender-compliance-memory/__tests__/compliance-memory.test.ts` | 11 | CM-09a 改读实际位置，意思不变；CM-09c 改为「不自动带入、采纳按钮带确认框」 |
| `src/lib/tender-intel/__tests__/bid-strategy-memo.test.ts` | 12 | FIT-01、FIT-02 改读实际位置，意思不变 |
| `src/components/project-detail/__tests__/tender-detail-ia.test.ts` | 36 | 分区字符串与「来源」改到矩阵卡片 |
| `src/lib/preview/__tests__/preview.test.ts` | 128 | 写库 GET 登记表加矩阵读接口「预览中不自动补翻」，「GET 写库守卫」加一条（实施时补，见 D14） |

- **不改、要照旧过**：`requirement-batch-confirm-db.isolated.test.ts`、`src/lib/tender-rfq/__tests__/auto-draft-pure.test.ts`、`auto-draft-db.isolated.test.ts`、`build.test.ts`、`src/lib/tender-next-step/__tests__/web-next-step.test.ts`、`src/lib/tender-submission-checklist/__tests__/checklist.test.ts`、`src/lib/tender-bid-draft/__tests__/bid-draft.test.ts`、`src/lib/tender-decision-gates/__tests__/decision-gates.test.tsx`、`src/lib/tender-profile/__tests__/tender-profile.test.ts`、`src/lib/tender-auto-analysis/__tests__/v2-slice-deadline.test.ts`、`src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts`，以及 FIX-13 的 `package-coverage.test.ts`、FIX-18 的 `single-entry.test.ts` 与 `single-entry-db.isolated.test.ts`（第 12 组读面板源码）、FIX-19 的 `src/lib/files/__tests__/document-source.test.ts`（第 5 组读面板源码）、FIX-20b 的 `continue-eligibility.test.ts`、FIX-21 的 `src/lib/projects/__tests__/project-routes-guard.test.ts`、TREE-3 的 `src/components/tender-analysis/__tests__/research-clauses-card.test.tsx`。`auto-draft-db.isolated.test.ts` 在 main 上就有 1 条既有失败（「关闭之前已批准的那一轮：间隔到了照常自动发第 2 次催单」，本机全量基线 10 项之一「招标询价 自动起草第 1 轮 DB 端到端」），本次之后通过数与失败那一条都不变。
- **门禁**：`npm test`（对照既有失败清单无新增）、`npm run test:ci`、`NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck`、`npm run lint:baseline`、`bash scripts/check-test-registry.sh`、`bash scripts/test-runtime-architecture.sh`、`OPENSPEC_TELEMETRY=0 openspec validate tender-requirements-tab-converge --strict`。
- **截图**：本地夹具组织（本机生产构建 `next build --webpack` + `next start`，隔离库演示数据），存 `docs/acceptance/fix-22/`（实施时按实际拍的文件名更新，内容覆盖原定 7 张，另加手机宽度 390 与只读成员）：
  1. `01-incomplete-banner.png`：最新一条为「AI 分析未完成」，矩阵顶部两句、只读、行上有来源 / 来源未记录；
  2. `02-matrix-approve.png`：等待审核，矩阵顶部有「批准分析」、提示与三项计数；
  3. `03a-folded-collapsed.png`、`03b-folded-expanded.png`、`03c-folded-analyst.png`：收起与展开的其余分区，不带与带「项目解读」两种（后者两个按钮写「去投标合规矩阵逐条看」）；
  4. `04-matrix-auto-draft.png`：批准后矩阵顶部的自动起草结果；
  5. `05a-zh-auto.png`、`05b-zh-done.png`：「正在自动翻译成中文…」与补完后的中文（卡片 15 秒重读后自动换成中文）；
  6. `06-legacy-marks.png`：上线前数据的四种显示与「把这 N 条一并确认」；
  7. `07-row-expanded.png`：一行展开后的译文全文与原文，以及已批准分析上待确认行的「批准前没确认，不进询价单」；
  8. `08-mobile-390-matrix.png`、`09-mobile-390-incomplete.png`：手机宽度 390；
  9. `10-viewer-readonly.png`：只读成员看到的矩阵（没有标注控件与「批准分析」）。
- **生产核对**：附录的只读 SQL，由有生产只读权限的人在合并前后各跑一次，结果写进报告。

## Risks / Trade-offs

- **[合并后 12-3 这类项目上，原来那份待审分析的 73 条在页面上看不到了]**：最新一条是「AI 分析未完成」时，矩阵显示它的 54 条并只读。这正是 Evan 要的「同一个 run」，代价是要继续或重新分析才能再标。报告里列出附录 E 查到的受影响项目。
- **[任何一次新分析在跑，整张矩阵只读]**：一键分析第 1 步就新建记录，旧管线入队、文件处理完的自动入队也一样（Context 6）。从发起到收尾（FIX-12 之后一次可达十几分钟）矩阵显示新的一条（多半是「这次分析还没有摘出要求」），同事正在标的上一份拿到 409 后自动重新加载，也标不了、批不了。询价、草稿这段时间仍用上一份（G5）。FIX-18 的 G1 按推荐定为 B，开了一键分析的组织上传后不再自动发起；没开一键分析、又开着自动入队的组织，每次上传仍有这样一段。
- **[打开旧项目也会触发补翻]**：上线前就有英文、又是该项目最新一条的旧分析，第一次被打开时会自动补翻，最多 2 次。花费有上限，且只在有人打开时发生。
- **[页面加载变重]**：矩阵读接口返回全部要求的译文全文、原文与来源，再加事实译文用于判定英文；要求多的分析（附录 I）一次返回几百条全文。
- **[停掉合规记忆的自动带入]**：习惯了「打开就填好」的人要多点一下「采纳全部历史建议」，换来的是系统不再替人确认。
- **[No-Go 的行也进询价单]**：按 G10 A，选 No-Go 就是确认，供应商侧的会作为行项发出。
- **[只有编号的要求永远算英文]**：兜底按钮可能一直在（D16）。
- **[摘要 JSON 的其它写入方仍会整块写回]**：`tender-benchmark/route.ts:158-170`、`reply-resolution.ts:207-223` 都是先重读、紧接着写，窗口很短，但没有锁。本次之后被盖掉的代价更大：盖掉 `bidFitMatrix` 会让页面显示「已确认（未标）」，盖掉 `zhBackfill` 会多一次自动补翻。不在本次，登记为后续任务（tasks 7.1）。
- **[询价、自动起草、提交清单、投标草稿的口径]**：最新一条未完成时，它们仍用更早完成的那份（G5）。页面上已不能再改那份，它们说的与页面会不一致，直到继续或重新分析完成。

## Migration Plan

不做数据迁移（G11 已定 A）。**没有开关，合并即在生产生效**：两处读同一次分析、标注即确认、自动补翻、投标草稿不收已驳回的要求，都在部署那一刻对所有组织生效。

合并后要人做的事：

1. **附录 SQL**（由 Lucas 指定一位有生产只读权限的人跑，结果贴进报告；没跑的写「未核对」）：
   - 合并前跑全部 A–I，作基线：A、B 核对 12-3 的两份分析；C、D 抽 12-3 两份各跑一次；E 是页面会换一份分析的项目；F 是「已标未确认」按来源与供应商侧拆开的条数；G 是合规记忆带入的条数；H 是已批准分析里待确认的行；I 是超过 300 条的分析。
   - 合并部署后一周内再跑 C、D、F、H：看「一并确认」点了多少、自动补翻后英文还剩多少、已批准分析上补标了多少五态。
2. **通知招投标同事**（合并当天，由 Lucas 或他指定的人发）：
   - 「要求只在投标合规矩阵里确认：选五态就是确认，『这不是要求』就是驳回」；
   - 「合规记忆要点一下『采纳全部历史建议』才带入」；
   - 「开着的项目页请刷新一次」：没刷新的旧页面标注会被拒绝（D19）。
3. **「把这 N 条一并确认」由谁点**：每个项目由有项目写权限的人（项目负责人、组织管理员或项目管理员）自己点，系统不替人点（G11 已定 A）。按附录 F 的名单，把有「已标未确认」行的项目逐个告诉它的负责人。
4. **12-3**：按 FIX-19 的恢复步骤继续或重新分析，完成之前矩阵只读（Risks 第一条）。
5. **第 7 条的例外**：请 Evan 在 `openspec/config.yaml` 第 7 条例外二（TREE-0）之后加一句，原文照 G8 A：「招标分析中文补翻的自动触发：只对项目最新一条分析，每次分析至多 2 次，只用既有补翻调用」（本 change 不改 config）。

回滚就是回滚这次合并。新写的 `zhBackfill` 键与审计行留着无害；矩阵上写过的审阅状态是真实的人工确认，不回退。回滚后旧页面不带 `matrixVersion`，仍能照旧写。

## 留给 GATE

Lucas 2026-11-22（约 23:20 UTC）授权「都按照你的推荐来」：下面十二条全部按推荐定为 A。各条的选项与后果保留作记录；Decision、规格与 tasks 都按 A 写，不再分支。

**G1 终态失败的分析（「AI 分析未完成」、不会再重试的「分析失败」）上能不能标注**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

- A（推荐）：只读，与分析中相同。
  - 后果：12-3 这种情形要先继续（FIX-20b）或重新分析才能标。
  - 理由：这份分析批不了，询价单不读它（Context 4 的读者都取更早完成的那份），页面上的「已确认」会与询价单对不上；写进合规记忆的立场还会被带到别的项目。
- B：允许标五态与「这不是要求」，不允许批准。
  - 后果：FIX-20b 合并后，「AI 分析未完成」能继续跑完，已完成步骤原样复用。第 9 步走 V2 终态化时只改状态（`tools.ts:1136-1160`），标注留在这份分析上，继续完成后不用重标；走 V1 终态化时摘要整块换掉（`tools.ts:1327`），标注丢失。
  - 但继续完成之前，页面上的「已确认」有一部分不进询价单；选「重新分析」而不是「继续」时标注全部作废；D3 与规格的「未完成的分析只读」要改。

**G2 批量标注与合规记忆怎样算确认**（D9）

**已定（按推荐，Lucas 2026-11-22 授权）：A**

- A（推荐）：三个批量按钮都算确认，都先弹确认框；逐字一致的合规记忆不再自动带入，与相似的一起由人点「采纳全部历史建议」带入；不提供批量「这不是要求」。
  - 后果：两次点击就能确认当前可见的全部未标要求（每次最多 300 条）。这推翻了 RFQ-AUTO-4 的「不做一键全部确认」（Lucas 2026-11-11；出处见 D9）。误确认没有回「待确认」的路；相似候选可凭别的项目一次确认若干条；等待审核时确认的行立刻能用于询价。
- C：去掉全局「未标 N 条全部设为已有」，只留按组的「本组全部已有」（带确认框）与采纳。
  - 后果：至少按组看一眼；人多点几下。其余后果与 A 相同。
- 不论 A 还是 C，自动带入都要停：标注即确认之后，它就是系统替人确认。

**G3 分析者模式下「关键要求」页签**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

- A（推荐）：这里不显示（与「全部条款」一起去掉），项目解读里的两个按钮改为「去投标合规矩阵逐条看」并滚到矩阵。
  - 后果：Evan「要求只在矩阵一处」字面成立；A–G 分组的要点只剩项目解读里的前 5 条预览；要改 `analyst-synthesis-view.tsx` 两个按钮。
- B：保留，它是 AI 的解读、不带确认动作。
  - 后果：页面上仍有第二份「要求」清单，条数与矩阵不同（例如 25 对 73），又会被问「为什么不一样」。

**G4 自动补翻的次数上限**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

- A（推荐）：2 次，第 2 次要求第 1 次有进展（中断算没有进展）。
  - 后果：每次分析最多约 200 秒的翻译预算，覆盖要求 + 事实 400 条以内的分析。
- B：1 次。
  - 后果：花费减半；条目多（> 250 条左右）的分析常会落到兜底按钮。
- C：3 次。
  - 后果：多一次兜底前的自动机会，大多数情况用不到。

**G5 最新一条未完成时，询价、自动起草、提交清单、投标草稿取哪一份**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

这几处都取「等待审核 / 已批准」里最新的一条（`tender-rfq/service.ts:422-434`、`auto-draft-service.ts:71-78`、`tender-submission-checklist/service.ts:24`、`:41-42`、`tender-bid-draft/gather.ts:81-85`）。网页「下一步」只在最新一条是旧管线的「分析失败」或「已由新分析替代」时退回更早那份（`tender-next-step/service.ts:97-99`），对「AI 分析未完成」已经用最新一条。

- A（推荐）：本次不改，统一口径登记为后续任务（tasks 7.1）。
  - 后果：在继续或重新分析完成之前，「标书与报价」上的询价仍按更早那份已确认的行出单，页面上已看不到那份。
- B：本次一起改成「最新一条且已完成，否则不出」。
  - 后果：口径全站一致；但询价、自动起草的条件与它们的规格要一起改，tasks 超过 8 条，要拆。

**G6 给 FIX-16 留的位置：矩阵插槽怎么交参数**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

FIX-16（现行四件套 `/home/user/wt/fix16/openspec/changes/tender-analysis-incomplete-notes/`，写稿时 `0390c70d`，开工复核时 `957c7325`）已接下「矩阵顶部可能不全」：分析已完成、但已纳入的文件里有内容段没读完时，矩阵顶部写「以下要求可能不全：已纳入的文件里有 N 段内容 AI 没读完，位置见「这次分析有几处没做完」。」，句子由它的分析详情接口算好，放在 `incompleteNotes.matrixLine`，经面板交给矩阵插槽（FIX-16 design D14、G10）。本次要定的只是插槽怎么交。

- A（推荐）：插槽交一个对象（分析 id、状态、重新加载），页签原样展开成卡片属性。
  - 后果：FIX-16 只改面板（往对象里加 `matrixLine`）与卡片（渲染那一句），不碰页签文件，也不对本能力写 MODIFIED。
- B：插槽只交三个固定参数。
  - 后果：FIX-16 还要改 `requirements-tab.tsx` 才能把那一句交到卡片；它的 Out of scope 把这个文件归给本 change（FIX-16 proposal「不改「招标要求」页签的排列」）。

**G7 合并顺序**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

- A（推荐）：#548 FIX-17 → FIX-21 → FIX-19 → FIX-14 → FIX-20 → FIX-15 → FIX-18 → FIX-20b → FIX-22 → FIX-16（FIX-13 #546 已合并；理由见「相邻 change 与合并顺序」）。
  - 后果：本 change 等 FIX-20b 合并后把 main 合入本分支再开工；D3 第二句的「继续或」成立；FIX-16 在本次之后按它自己的开工前提核对。
  - 执行情况（2026-11-30 开工复核）：本次之前的八个都已合并、归档（实际先后见「相邻 change 与合并顺序」），main `9bed68c7` 已合入本分支。
- B：本 change 先于 FIX-18 / FIX-20b。
  - 后果：FIX-18 的行号与面板源码断言全部作废要重写；D3 第二句要去掉「继续或」，FIX-20b 合并时再改回来。

**G8 第 7 条的例外要不要写进 `openspec/config.yaml`**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

- A（推荐）：要，在第 7 条已有的例外之后加一句（写稿时第 7 条只有 KPI-2 的例外；之后 TREE-0 加了例外二，这句排在例外二之后），写明「招标分析中文补翻的自动触发：只对项目最新一条分析，每次分析至多 2 次，只用既有补翻调用」。
  - 后果：以后的 change 读硬纪律时就能看到这条；改 config 由 Evan 动手（CLAUDE.md §3），本 change 不改 config，登记为后续任务（tasks 7.1）。
- B：只登记在本 change 的四件套与报告里。
  - 后果：例外只在归档的 design 里查得到。

**G9 补翻的「开始时间 + 次数」算不算第 3 条禁止的租约**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

本次的防重是：开始补翻时在这次分析的摘要里写「最近一次开始的时间」与自动次数；150 秒内、且这一次还没写完结果时不开始第二次（D15）。不记持有者、不续期、没有心跳与回收器，不被别的模块读。FIX-18 D4 把「新建锁表或租约」列为违反第 1、3 条。

- A（推荐）：不算，它是「开始频控」，与既有的 60 秒 `bidFitTranslateAt` 同性质。
  - 后果：照 D15 做；本条结论写进报告与 G8 那句例外。
  - 理由：第 3 条禁的是可复用的认领与执行机制；这里没有谁持有它，过期也不交给任何人接手，只决定「这时能不能再开始一次」。
- B：算，不做跨请求的防重。
  - 后果：两个人同时打开页面会各翻一遍（模型花费翻倍，写回靠 D17 的按行条件不互相盖掉）；手动按钮与自动补翻可能同时跑；次数仍要记在摘要里，否则上限无从谈起。
- C：算，但像 PROC-1 那样登记成第 3 条的例外。
  - 后果：照 D15 做，config 第 3 条多一条例外；由 Evan 改 config。

**G10 No-Go、需 RFI 的行算确认后进不进询价单**

**已定（按推荐，Lucas 2026-11-22 授权）：A**

询价单只收已确认且面向供应商的要求，不看五态（`build.ts:219-232`；主规格 `rfq-requirement-selection`「询价单只收已确认的供应商侧要求」）。

- A（推荐）：照收，询价单规则不改。
  - 后果：供应商侧的 No-Go、需 RFI、需 Partner、可开发行都作为行项发给供应商；等待审核时页面上的「问供应商要价」就能用它们。
  - 理由：Evan 定的是「任一五态即确认」与「询价单口径不变」；询价单问的是供应商能不能供、多少钱，No-Go 是我方内部判断，供应商的回答可能改变它；需 RFI、需 Partner 本来就要问供应商。
- B：询价单排除五态为 No-Go 的行。
  - 后果：改 `tender-rfq/build.ts` 与 `rfq-requirement-selection` 规格，排除清单多一种原因；自动起草「有几条没带上」要把 No-Go 分开说。要另开一个 change。
- C：No-Go 不算确认（选 No-Go 只写五态，审阅状态不变）。
  - 后果：偏离 Evan「任一五态」；No-Go 行停在待确认，批准提示一直算它们；询价单自然不收。

**G11 上线前「标了五态、仍待确认」的行怎么处理**（D8）

**已定（按推荐，Lucas 2026-11-22 授权）：A**

只动每个项目当前可用的那一份（最新的等待审核分析）；已批准的分析确认状态已冻结，三种做法都不动。条数看附录 F（按来源拆开）；下面「询价单多几条」只算供应商侧类别的行，数字待生产 SQL。

- A（推荐）：不迁移；页面显示「需 RFI · 待确认」，矩阵顶部给「把这 N 条一并确认」，由人点。
  - 后果：上线那一刻询价单一条不变；人点了才变，变多少就是 N 里供应商侧的那些。
  - 理由：这些标注是在「标五态不等于确认」时做的，其中一部分是合规记忆替人带入的；直接算成确认，就是系统替人决定发什么给供应商。
- B：一次性把人工标的（没有 `provenance.via = "memory"`）改成已确认，合规记忆带入的照 A。
  - 后果：询价单多附录 F 的 `human_marked_pending_supplier` 条；要写一次性脚本、走生产数据变更，留审计。
- C：一次性全部改成已确认。
  - 后果：询价单多附录 F 的 `marked_pending_supplier` 条（含合规记忆带入的 `memory_marked_pending_supplier` 条）；其余同 B。

**G12 已批准分析里待确认的行能不能再标五态**（D6）

**已定（按推荐，Lucas 2026-11-22 授权）：A**

- A（推荐）：能。标五态不改审阅状态，行上写「批准前没确认，不进询价单」；批量与采纳也只填五态。
  - 后果：投标草稿合规表能照常填（今天就能）；询价单、自动起草一条不变。附录 H 列出受影响的行数。
- B：不能，只读。
  - 后果：这些行在投标草稿里永远是 "To confirm"；要标只能重新分析。批准前没确认完是常态，这就是对今天能力的回退。

## 附录：生产核对 SQL（只读）

表名列名照 `prisma/schema.prisma`：没有 `@@map`，一律双引号。`summaryJson` 是 `jsonb`。先用 0 找到项目 id，再把下面的 `'<projectId>'`、`'<runId>'` 换成实际值。供应商侧类别照 `tender-rfq/build.ts:33-52`（含旧式代码 `MANDATORY_TECHNICAL`）。

```sql
-- 0. 找 12-3 项目
SELECT "id", "name", "orgId" FROM "Project" WHERE "name" LIKE '12-3%';

-- A. 这个项目的全部分析：状态、来源、要求条数、强制条数、五态条数、有没有「项目解读」
SELECT r."id", r."status", r."analysisVersion", r."createdAt", r."completedAt", r."failedAt", r."errorCode", r."nextAttemptAt",
       (SELECT count(*) FROM "TenderExtractedRequirement" q WHERE q."analysisRunId" = r."id")                   AS req_total,
       (SELECT count(*) FROM "TenderExtractedRequirement" q WHERE q."analysisRunId" = r."id" AND q."mandatory") AS req_mandatory,
       (SELECT count(*) FROM jsonb_object_keys(
          CASE WHEN jsonb_typeof(r."summaryJson"->'bidFitMatrix') = 'object'
               THEN r."summaryJson"->'bidFitMatrix' ELSE '{}'::jsonb END))                                      AS fit_marked,
       (r."summaryJson"->'analystSynthesis') IS NOT NULL                                                        AS has_analyst
FROM "TenderAnalysisRun" r
WHERE r."projectId" = '<projectId>'
ORDER BY r."createdAt" DESC;

-- B. 两处各按自己的口径取哪一条（预期：panel 是 54 条那份，matrix 是 73 条那份）
(SELECT 'panel' AS reader, r."id", r."status", r."createdAt"
   FROM "TenderAnalysisRun" r JOIN "Project" p ON p."id" = r."projectId"
  WHERE r."projectId" = '<projectId>' AND r."orgId" = p."orgId"
  ORDER BY r."createdAt" DESC LIMIT 1)
UNION ALL
(SELECT 'matrix', r."id", r."status", r."createdAt"
   FROM "TenderAnalysisRun" r
  WHERE r."projectId" = '<projectId>' AND r."status" IN ('REVIEW_REQUIRED', 'APPROVED')
  ORDER BY r."createdAt" DESC LIMIT 1);

-- C. 某一份分析上「审阅状态 × 有没有五态」的组合（D8 的四种显示各几条）
SELECT q."reviewStatus",
       (r."summaryJson"->'bidFitMatrix'->q."id") IS NOT NULL AS has_fit,
       count(*)
FROM "TenderExtractedRequirement" q
JOIN "TenderAnalysisRun" r ON r."id" = q."analysisRunId"
WHERE r."id" = '<runId>'
GROUP BY 1, 2
ORDER BY 1, 2;

-- D. 某一份分析上还是英文的译文（近似：与原文相同，或一个汉字都没有；精确判定是汉字占比 < 15%）
SELECT count(*) FILTER (WHERE q."chineseTranslation" = q."originalRequirement") AS same_as_original,
       count(*) FILTER (WHERE q."chineseTranslation" !~ '[一-鿿]')               AS no_cjk,
       count(*) FILTER (WHERE q."chineseTranslation" !~ '[一-鿿]'
                          AND q."chineseTranslation" !~ '[A-Za-z]{3,}')          AS codes_only,
       count(*)                                                                  AS total
FROM "TenderExtractedRequirement" q
WHERE q."analysisRunId" = '<runId>';

SELECT count(*) FILTER (WHERE f."contentZh" !~ '[一-鿿]') AS fact_no_cjk, count(*) AS fact_total
FROM "TenderAnalysisFact" f
WHERE f."runId" = '<runId>';

-- E. 全库：合并后页面会换一份分析的项目（最新一条未完成；has_older_usable = 今天矩阵读的是更早那份）
WITH latest AS (
  SELECT DISTINCT ON ("projectId") "projectId", "id", "status", "createdAt"
  FROM "TenderAnalysisRun"
  ORDER BY "projectId", "createdAt" DESC
), usable AS (
  SELECT DISTINCT ON ("projectId") "projectId", "id"
  FROM "TenderAnalysisRun"
  WHERE "status" IN ('REVIEW_REQUIRED', 'APPROVED')
  ORDER BY "projectId", "createdAt" DESC
)
SELECT l."projectId", p."name", l."status" AS latest_status, l."createdAt",
       u."id" IS NOT NULL AS has_older_usable
FROM latest l
JOIN "Project" p ON p."id" = l."projectId"
LEFT JOIN usable u ON u."projectId" = l."projectId"
WHERE l."status" NOT IN ('REVIEW_REQUIRED', 'APPROVED')
ORDER BY l."createdAt" DESC;

-- F. 全库：每个项目当前可用的那一份（最新的等待审核 / 已批准）里，四种组合各几条；
--    「已标未确认」按来源与是否供应商侧拆开（G11 B / C 让询价单多几条，只看 status = REVIEW_REQUIRED 的行）
WITH usable AS (
  SELECT DISTINCT ON ("projectId") "projectId", "id", "status", "summaryJson"
  FROM "TenderAnalysisRun"
  WHERE "status" IN ('REVIEW_REQUIRED', 'APPROVED')
  ORDER BY "projectId", "createdAt" DESC
), rows AS (
  SELECT u."projectId", u."status", q."reviewStatus",
         (u."summaryJson"->'bidFitMatrix'->q."id") IS NOT NULL                                  AS has_fit,
         (u."summaryJson"->'bidFitMatrix'->q."id"->'provenance'->>'via') = 'memory'             AS via_memory,
         upper(btrim(q."category")) IN ('PRODUCT','TECHNICAL','PERFORMANCE','DELIVERY','WARRANTY',
                                        'SAMPLES','SAFETY','SHOP_DRAWINGS','INSTALLATION','TRAINING',
                                        'MANDATORY_TECHNICAL')                                  AS supplier_facing
  FROM usable u
  JOIN "TenderExtractedRequirement" q ON q."analysisRunId" = u."id"
)
SELECT "projectId", "status",
       count(*) FILTER (WHERE "reviewStatus" = 'AI_EXTRACTED' AND has_fit)                                              AS marked_pending,
       count(*) FILTER (WHERE "reviewStatus" = 'AI_EXTRACTED' AND has_fit AND supplier_facing)                          AS marked_pending_supplier,
       count(*) FILTER (WHERE "reviewStatus" = 'AI_EXTRACTED' AND has_fit AND supplier_facing AND NOT coalesce(via_memory, false)) AS human_marked_pending_supplier,
       count(*) FILTER (WHERE "reviewStatus" = 'AI_EXTRACTED' AND has_fit AND supplier_facing AND coalesce(via_memory, false))     AS memory_marked_pending_supplier,
       count(*) FILTER (WHERE "reviewStatus" = 'REJECTED' AND has_fit)                                                  AS rejected_with_fit,
       count(*) FILTER (WHERE "reviewStatus" = 'CONFIRMED' AND NOT has_fit)                                             AS confirmed_without_fit
FROM rows
GROUP BY 1, 2
ORDER BY 3 DESC;

-- G. 全库：页面分析上由合规记忆带入的五态条数（停掉自动带入的影响面）
WITH latest AS (
  SELECT DISTINCT ON ("projectId") "projectId", "id", "summaryJson"
  FROM "TenderAnalysisRun"
  ORDER BY "projectId", "createdAt" DESC
)
SELECT l."projectId",
       count(*) FILTER (WHERE m.value->'provenance'->>'via' = 'memory') AS memory_marks,
       count(*) FILTER (WHERE m.value->'provenance'->>'kind' = 'exact') AS exact_marks,
       count(*)                                                         AS all_marks
FROM latest l,
     jsonb_each(CASE WHEN jsonb_typeof(l."summaryJson"->'bidFitMatrix') = 'object'
                     THEN l."summaryJson"->'bidFitMatrix' ELSE '{}'::jsonb END) m
GROUP BY 1
HAVING count(*) FILTER (WHERE m.value->'provenance'->>'via' = 'memory') > 0
ORDER BY 2 DESC;

-- H. 全库：已批准分析里待确认的行（G12：A 让它们能标五态，B 让它们只读）
SELECT r."projectId", r."id",
       count(*) FILTER (WHERE q."reviewStatus" = 'AI_EXTRACTED')                                                     AS pending,
       count(*) FILTER (WHERE q."reviewStatus" = 'AI_EXTRACTED' AND (r."summaryJson"->'bidFitMatrix'->q."id") IS NULL) AS pending_unmarked
FROM "TenderAnalysisRun" r
JOIN "TenderExtractedRequirement" q ON q."analysisRunId" = r."id"
WHERE r."status" = 'APPROVED'
GROUP BY 1, 2
HAVING count(*) FILTER (WHERE q."reviewStatus" = 'AI_EXTRACTED') > 0
ORDER BY 3 DESC;

-- I. 全库：要求超过 300 条的分析（今天矩阵只列前 300 条）
SELECT q."analysisRunId", r."projectId", r."status", count(*) AS req_total
FROM "TenderExtractedRequirement" q
JOIN "TenderAnalysisRun" r ON r."id" = q."analysisRunId"
GROUP BY 1, 2, 3
HAVING count(*) > 300
ORDER BY 4 DESC;
```
