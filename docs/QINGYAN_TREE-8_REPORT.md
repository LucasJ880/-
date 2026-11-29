# TREE-8 报告 — 直接问采购方（`research-buyer-question`）

PR：（开 PR 后填）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-8」与「不确定处」第 10 条。四件套：`openspec/changes/research-buyer-question/`（新能力 `tender/research-buyer-question` 6 条 Requirement；不改既有能力）。开关沿用 `TENDER_RESEARCH_TREE_ENABLED`（默认关），**开关关时读取接口 404、RFI 问题清单导出与今天逐字一致**。这一功能**不发任何东西**：不建 RFI 邮件记录（`ProjectQuestion`）、不调发送接口、不建待批卡、通知或邮件；问题与邮件是固定模板，不调模型。

## 1. 做了什么

- **什么时候问**（纯函数 `buyerQuestionTriggered`，design D1，788618cf 修订后）：只看往期同标一支——它不在查（查完或停下），而且它没被人工剔除、核对不是「被拒」的记录中没有一条既有中标方又有合同额 → 出现这一条。往期同标在查、未开启、这棵树里没有这一行 → 不出现。只有中标方、只有金额、被挡、到上限、没查到、停下了都问。同类项目各支（初查、补查、放宽条件）找的是别家的合同，它们的记录不参与判断（补查里有一条两者都有的同类授标，照样问）。
- **提问截止日**（design D2，788618cf 修订后）：取项目的提问截止日——正好是 UTC 零点（时分秒毫秒全为 0）的当作只填了日期、直接取 UTC 日期（PATCH 与外部导入只给日期时存的就是这样，按多伦多换算会落到前一天），其余按多伦多换算成日期；没填时取最新一次待审 / 已批准分析的关键事实「提问截止日」那句话里第一个真实的 `YYYY-MM-DD`；今天（多伦多）晚于截止日才算过（当天仍出现，多伦多晚上 9 点 UTC 已是第二天也仍出现）；认不出照常出现，卡片写「没认出提问截止日，请按标书核对」。
- **问题与邮件草稿**（固定模板，design D3）：中文「上一期同类合同的中标方、合同额与合同期是否可以提供？」、理由「调研树没查到往期同标的中标方或合同额」、固定英文问题；英文邮件收件人留空，主题「Clarification request – 〈招标编号〉」（没有编号就是「Clarification request」），正文 `Dear Contracting Authority,` 开头、写明编号（项目名不含中文时带项目名）、三问一行一问、`Thank you.` 结尾。招标编号与项目名去掉换行、控制字符与格式字符（零宽、方向控制），各 ≤200 字；邮件里没有任何金额。
- **RFI 问题清单**（design D4）：`buildRfiItems` 加第三种来源 `research`，排在备忘录与分析之后，同样去重、编号、受 20 条上限，英文直接是模板；`translateRfiToEn` 只把还没有英文的项送去翻译（全都有英文时不请求模型；原来两种来源送进来时英文都是空的，行为不变）；来源列写「调研树（待确认）」。`generate-docs.ts` 的 owner_clarification 在建清单前取这一条：开关对该组织关、没有调研树、不触发或过了截止日 → 不加。这一条**不写进任何表**，读取与导出时现算（同一份调研结果、同一天，算出来一样）。
- **读取接口与卡片**（design D5）：读取接口往期同标一行多一个 `buyerQuestion`（`questionZh / questionEn / emailSubject / emailBody / deadline {date, source}`，不触发或过了截止日为 `null`，别的行没有这个键）。卡片在往期同标一支展开后显示「直接问采购方」：中文问题、英文邮件草稿（纯文本，换行保留）、「复制邮件」按钮（浏览器剪贴板，失败时提示手动选中复制；只能看项目的人也能复制），以及说明：提问有截止日（〈日期〉），过了就不显示这一条；采购方的答复通常会以补遗形式发给所有投标人；收件人留空、按标书规定的提问方式发出；导出的 RFI 问题清单里也有这一条，问过了可以忽略。

## 2. 改了哪些文件

- 新增：`src/lib/tender-research-tree/buyer-question.ts`（纯函数：触发、截止日、模板、RFI 那一条）、`src/lib/tender-research-tree/buyer-question-read.ts`（只读取数：读取接口挂的那一条与导出用的那一条）、`src/components/tender-intel/research-buyer-question.tsx`（卡片里的那一块）；测试 `src/lib/tender-research-tree/__tests__/{research-buyer-question-pure.test.ts, research-buyer-question-db.isolated.test.ts}`（都注册进 `scripts/test-all.sh`，纯函数另进 `scripts/test-ci-unit.sh`）。
- 修改：`src/lib/projects/generate/rfi-export.ts`（来源 `research`、翻译只送没有英文的、来源列写法）、`src/lib/projects/generate/generate-docs.ts`（owner_clarification 取调研树那一条，5 行）、`src/lib/tender-research-tree/view.ts`（只做加法：往期同标一行挂 `buyerQuestion`、`loadResearchTreeView` 加可选 `now`、核对读不出来时记一下）、`src/components/tender-intel/research-tree-card.tsx`（只做加法：往期同标一行显示那一块）、`src/components/tender-intel/__tests__/research-tree-card.test.tsx`（加一节）。改动处都写了「TREE-8」注释，便于与 TREE-6 合并。
- 没动：`prisma/**`、`vercel.json`、任务运行时、读网页层、`TenderClarificationQuestion` / `analystSynthesis` 的写入、`ProjectQuestion` 与 `src/app/api/projects/[id]/questions/**`、RFI 对话框与「AI 推荐的澄清问题」、`openspec/config.yaml`、`openspec/specs/**`。没加依赖。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-buyer-question-pure.test.ts` | 触发真值表（只看往期同标一支：只有中标方 / 只有金额 / 凑不成一笔 / 两者都有 / 剔除 / 被拒 / 核对的六种别的状态 / 往期没有而补查有一条两者都有仍问 / 同类三支都有仍问 / 往期有就不问 / 空白 / 往期在查 / 未开启 / 没有这一行 / 六种收尾状态 / 查完或停下就算不在查）；截止日（今天、昨天、那句话里的日期、那句话已过、认不出、项目字段优先、项目字段不是日期、多伦多晚上 9 点、按多伦多换算、第二天凌晨、存成今天的 UTC 零点仍显示（含多伦多晚上）、存成昨天的 UTC 零点不显示、差 1 毫秒 / 1 秒照旧按多伦多、不存在的日期、贴着数字）；模板（主题、中文项目名不带、英文项目名带、没有编号、控制字符与换行不能插出新行、≤200 字、按字符截、没有金额字样、招标编号的取法）；这一条的形状、现算一致；RFI 清单的第三种来源（排序、去重、上限、没有时与今天一致）；翻译只送没有英文的（假调用器数请求与看请求内容、全都有英文不请求、模型坏了只算送去的）；来源列写法；源码断言（纯函数文件只引日期工具、取数文件只读不发、导出先看开关、出错那一行只写固定文字与错误类名、先取再建再译） | 92 |
| `research-buyer-question-db.isolated.test.ts` | 见 design「验证方式」：没有树、在查、往期没查到而补查有一条两者都有的同类授标时读取接口照样给出、截止日取项目字段、别的支没有这个键、不含我方估值与报价、读取整库不变；导出 HTML 有「调研树（待确认）」那一行且不用等翻译、导出只多了生成文件的记录；改到昨天读取与导出都没有；截止日存成今天的 UTC 零点仍给、存成昨天的不给；开关关 404 且导出逐字一致；分析那句话的日期（已过、认不出）；两者都有不给、剔除后又给；前后整库没有新的 RFI 邮件记录、待批卡、通知、项目邮件与澄清问题表的行 | 31 |
| `research-tree-card.test.tsx`（TREE-5 的 71 条 + 本次 15 条） | 只在往期同标一支、问题、邮件主题与正文、收件人留空、复制按钮、两句说明带日期、问过了可以忽略、邮件按纯文本原样显示、认不出截止日提示核对、外来文字转义、不出链接、只读的人只有复制按钮、空的不显示、没有内部说法 | 86 |

TREE-2 ～ TREE-5 的既有测试照旧全过（本机跑过：`research-trunk-view-pure` 70、`research-tree-pure` 161、`research-verify-pure` 102、`research-clauses-card` 25、`research-trunk-view-db` 69、`research-verify-db` 33、`research-branches-db` 15、`research-tree-start-db` 25）；读 `generate-docs.ts` 源码的既有测试也照旧全过（`rfi-export` 9、`memo-pricing` 52、`tender-doc-html` 11、`bid-draft` 11、`decision-gates` 27、`memo-v2` 16）。

**变异**（把规则改坏、看测试变红、再改回）：27 条全部变红，见第 4 节「变异」。

## 4. 门禁

（全量门禁由主会话在新库上跑，结果补在这里。）

本机已跑：`npm run typecheck` 通过；改动文件的 `npx eslint` 无输出；`bash scripts/check-test-registry.sh` 通过；`bash scripts/test-runtime-architecture.sh` 通过；`openspec validate research-buyer-question --strict` 通过。

### 变异

27 条（788618cf 修订后整套重跑），全部变红；脚本逐条改回原文，跑完工作区只剩要改的内容（脚本在会话临时目录，不进仓库）。

| # | 改坏什么 | 哪个测试变红 |
|---|---|---|
| M1 / M2 | 被拒 / 被人工剔除的记录也算「查到」 | 纯函数（两者都有但被拒 / 被剔除：问） |
| M3 | 只有中标方就算查到（不要求金额） | 纯函数（只有中标方、凑不成一笔） |
| M4 / M5 | 往期同标在查也问 / 往期同标未开启也问 | 纯函数 |
| M23 / M23b | 补查一支的记录也算「查到」 | 纯函数（往期没有、补查有仍问；同类三支都不算）与隔离库（补查有一条两者都有时读取接口仍给） |
| M24 / M24b | 正好 UTC 零点照旧按多伦多换算 | 纯函数（存成今天的 UTC 零点仍显示，含多伦多晚上）与隔离库 |
| M25 | 导出出错那一行写错误内容（`e.message`） | 纯函数（源码断言） |
| M6 | 截止日当天就算过（`>=`） | 纯函数（今天、多伦多晚上 9 点） |
| M7 / M8 | 今天按 UTC 比 / 项目字段按 UTC 换算 | 纯函数（多伦多晚上 9 点、按多伦多换算） |
| M9 | 分析那句话优先于项目字段 | 纯函数 |
| M10 / M11 / M12 | 中文项目名进邮件 / 不去控制字符与换行 / 分析出的中文编号也用 | 纯函数 |
| M13 | 过了截止日照样给 | 纯函数 |
| M14 / M15 / M16 | 翻译照旧整份送 / 调研树那一条不进清单 / 来源列只认两种 | 纯函数 |
| M17 / M18 | 导出不带那一条 / 导出不看开关 | 隔离库（导出 HTML、开关关逐字一致） |
| M19 / M20 | 读取接口不挂这一条 / 判触发时不算剔除 | 隔离库（读取接口、剔除后又给） |
| M21 / M22 | 卡片不显示 / 认不出截止日不提示核对 | 卡片测试 |

## 5. 多维审查

（开 PR 前由主会话派子 agent 审查，结果补在这里。）

## 6. 对既有测试的修改

- `src/components/tender-intel/__tests__/research-tree-card.test.tsx`：只加了两行引入与末尾一节「直接问采购方（TREE-8）」（15 条）；既有断言一条没改。既有的「只能看的人：没有任何按钮」用的是没有这一条的视图，照旧成立；有这一条时只能看的人有且只有「复制邮件」一个按钮，另写一条断言。
- `rfi-export.test.ts` 等读 `generate-docs.ts` / `rfi-export.ts` 的既有测试没改，照旧全过。

## 7. 偏离 design 与实现者的选择

- 多了两个新文件：`buyer-question-read.ts`（取数，纯函数文件不引库）与 `research-buyer-question.tsx`（卡片那一块）——为了让 `view.ts` 与 `research-tree-card.tsx` 只做少量加法，便于与同时开发的 TREE-6 合并。
- 招标编号取法（design 没写来源）：项目的招标编号优先；没填时用分析出的招标编号，但那句话含中文就不用（分析的关键事实常是一句中文，放进英文主题不像样，宁可只写「Clarification request」）。
- 核对视图读不出来（读取接口兜底的那一支）时不给这一条：那时记录是空的，会误判成「没查到」。
- 导出取调研树出错时不加这一条、导出照常，不让 RFI 问题清单因为调研树失败；打的那一行 warn 只有固定文字与错误类名（`e.name`），不含错误内容、项目号或任何正文（纯函数测试里有源码断言）。
- 卡片多写了两句：「收件人：留空，请按标书规定的提问方式发出」与「导出的「RFI 问题清单」里也有这一条；问过了可以忽略」（后一句来自 design Risks）；认不出截止日时写「提问有截止日，过了就不显示这一条；没认出提问截止日，请按标书核对」（两点都保留）。复制的文字是「Subject: 主题」+ 空行 + 正文。
- 测试注册：DB 测试只进 `test-all.sh`，纯函数测试另进 `test-ci-unit.sh`（照本次说明；TREE-5 把 DB 测试也放进了 ci-unit）。
- 以上几条已由主会话同意（2026-11-29）。原先列在这里待定的两处——补查一支的记录算不算、截止日存成 UTC 零点——已改进四件套（788618cf）并照改：触发只看往期同标一支；正好 UTC 零点的当作只填了日期。

## 8. 没验证到的地方

- 截止日「正好 UTC 零点当作只填了日期」：真有人把截止时间定在 UTC 零点（多伦多前一天晚上 7 / 8 点）时，会按那个 UTC 日期算、多显示一天（宁可多显示）。
- 金额按记录解析后的合同额判断：网页上有金额字样但解析不出数的记录算「没有金额」，照样问。
- 卡片没在浏览器里跑过（只做了服务端静态渲染）；剪贴板的成功与失败两条路没有真点过（**未核实**）。
- 导出测试里故意让 PDF 转换不可用、读回落存下的 HTML；真 PDF 里是同一份 HTML，没单独核对 PDF 文字（**未核实**）。

## 9. 回退办法

revert 本 PR（无迁移、不写库）：读取接口少了 `buyerQuestion`，卡片不显示那一块，RFI 问题清单回到两种来源、翻译回到整份送。这一条从来没存过，revert 后没有残留数据。若某环境已打开开关，revert 前不必先关开关。
