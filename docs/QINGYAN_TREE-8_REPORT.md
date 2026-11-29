# TREE-8 报告 — 直接问采购方（`research-buyer-question`）

PR：（开 PR 后填）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-8」与「不确定处」第 10 条。四件套：`openspec/changes/research-buyer-question/`（新能力 `tender/research-buyer-question` 6 条 Requirement；不改既有能力；788618cf 与多维审查后两次修订）。开关沿用 `TENDER_RESEARCH_TREE_ENABLED`（默认关），**开关关时读取接口 404、RFI 问题清单导出与今天逐字一致**（三种关法都测过）。这一功能**不发任何东西**：不建 RFI 邮件记录（`ProjectQuestion`）、不调发送接口、不建待批卡、通知或邮件；问题与邮件是固定模板，不调模型。

## 1. 做了什么

- **什么时候问**（纯函数 `buyerQuestionTriggered`，design D1）：只看往期同标一支。它交回了结果（查到 / 没查到 / 被挡 / 到上限 / 未接通），而且它「查到了」的记录里没有一条既有中标方又有合同额 → 出现这一条。「查到了」只认核对状态是 已核实 / 单一来源 / 公司名待确认 / 口径不明 / 矛盾 的；未能核对、未核对、被拒、人工剔除都当没查到（宁可多问）。往期同标在查、没交回结果（没跑、没跑完就停下）、未开启、这棵树里没有这一行 → 不出现。同类项目各支（初查、补查、放宽条件）找的是别家的合同，它们的记录不参与判断。
- **提问截止日**（design D2）：取项目的提问截止日——正好是 UTC 零点（时分秒毫秒全为 0）的当作只填了日期、直接取 UTC 日期，其余按多伦多换算成日期；没填时取最新一次待审 / 已批准分析的关键事实「提问截止日」那句话里第一个真实的 `YYYY-MM-DD`；今天（多伦多）晚于截止日才算过（当天仍出现，多伦多晚上 9 点 UTC 已是第二天也仍出现）；认不出照常出现。
- **问题与邮件草稿**（固定模板，design D3）：中文问题「上一期同类合同的中标方、合同额与合同期是否可以提供？」、固定英文问题；英文邮件收件人留空，主题「Clarification request – 〈招标编号〉」（没有像编号的编号就是「Clarification request」），正文 `Dear Contracting Authority,` 开头、「could you please provide the following information regarding the previous contract …」、三问一行一问、`Thank you.` 与 `Kind regards,` 结尾（落款由人补）。招标编号：项目字段优先、其次分析的 `tender_number`，两个来源都只收像编号的短串（≤64 字、含数字、只由字母数字空格与 `.-_/#` 组成；分析那句话里取第一个这样的片段），都不合格就不写编号。项目名只在不含中文时带（汉字、中文标点 U+3000–303F、全角 U+FF00–FFEF 都算中文），去掉换行、控制字符与格式字符，≤200 字；邮件里没有任何金额。
- **RFI 问题清单**（design D4）：`rfi-export.ts` 只多两处——`RfiSource` 加 `"research"`、来源列对它写「调研树（固定模板，请确认要不要问）」；`buildRfiItems` 与 `translateRfiToEn` 与 TREE-5 逐字一致（测试里按源码段落哈希比）。`generate-docs.ts` 的 owner_clarification：先判开关，开着才在 try 里动态引读取模块（出错当没有，warn 只写错误类名）；拿到这一条时 `buildRfiItems({…, max: 19})` → 原样翻译 → 在最后追加这一条（`n = items.length + 1`、英文用模板常量、「为什么问」用中性句「往期同类合同的中标方与合同额没有查到公开记录」），这一条永远不进翻译；没有这一条时三步与原来逐字一致。这一条**不写进任何表**，读取与导出时现算。对任务书 Impact「导出不改」的解释写在 design D4，**待 Evan 确认**。
- **读取接口与卡片**（design D5）：读取接口往期同标一行多一个 `buyerQuestion`（`questionZh / questionEn / emailSubject / emailBody / tenderNumber / deadline {date, source}`，不触发或过了截止日为 `null`，别的行没有这个键）。卡片：往期同标那一行的状态旁写「· 可问采购方」；「直接问采购方（往期同标）」放在卡片网格下方通栏（不在分支列里，与「重新查」分开）：开头句「往期同标还缺能用的中标方或合同额（缺一项、或没过核对的都算）」、中文问题、英文问题与「复制英文问题」（门户提问框用）、英文邮件草稿与「复制邮件」（结果提示在 `role="status"` 里）、「发出前补上落款」、没认出招标编号时「没认出招标编号，发出前请在主题与正文里补上」、收件人没有填按标书规定的提问方式（门户或指定邮箱）发出；说明：提问有截止日（〈日期〉，具体时刻以标书为准），过了就不显示这一条（来源是分析时加「（取自文件分析）」；认不出时「没认出截止日，这一条会一直显示，请按标书核对」）、答复通常以补遗形式发给所有投标人、这一条不在分析的澄清问题与 AI 推荐里（要用系统发可在「正式澄清（RFI）」新建一条贴进去）、导出的 RFI 问题清单里也有这一条，问过了可以忽略。只能看项目的人也能复制。

## 2. 改了哪些文件

- 新增：`src/lib/tender-research-tree/buyer-question.ts`（纯函数：触发、截止日、模板、RFI 那一条）、`src/lib/tender-research-tree/buyer-question-read.ts`（只读取数：读取接口挂的那一条与导出用的那一条）、`src/components/tender-intel/research-buyer-question.tsx`（卡片那一块）；测试 `src/lib/tender-research-tree/__tests__/{research-buyer-question-pure.test.ts, research-buyer-question-db.isolated.test.ts}`（都注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`，隔离库测试没有库时跳过）。
- 修改：`src/lib/projects/generate/rfi-export.ts`（只多来源类型与来源列写法，2 行）、`src/lib/projects/generate/generate-docs.ts`（owner_clarification：开关、留位置、翻译后追加）、`src/lib/tender-research-tree/view.ts`（只做加法：往期同标一行挂 `buyerQuestion`、`loadResearchTreeView` 加可选 `now`、核对读不出来时记一下）、`src/components/tender-intel/research-tree-card.tsx`（只做加法：往期同标一行的「· 可问采购方」与网格下方那一块）、`src/components/tender-intel/__tests__/research-tree-card.test.tsx`（加一节）。改动处都写了「TREE-8」注释，便于与 TREE-6 合并。
- 没动：`prisma/**`、`vercel.json`、任务运行时、读网页层、`TenderClarificationQuestion` / `analystSynthesis` 的写入、`ProjectQuestion` 与 `src/app/api/projects/[id]/questions/**`、RFI 对话框与「AI 推荐的澄清问题」、`openspec/config.yaml`、`openspec/specs/**`。没加依赖。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-buyer-question-pure.test.ts` | 触发真值表（只看往期同标一支：只有中标方 / 只有金额 / 凑不成一笔 / 五种算查到的核对状态不问 / 未能核对、未核对、被拒、剔除、不认识的状态照问 / 剔除不看核对状态 / 补查与同类三支都不算 / 空白 / 往期在查 / 没交回结果 / 未开启 / 无需追查 / 没有这一行 / 五种交回结果的状态）；截止日（今天、昨天、那句话里的日期、那句话已过、认不出、项目字段优先、项目字段不是日期、多伦多晚上 9 点、按多伦多换算、第二天凌晨、UTC 零点的今天与昨天、差 1 毫秒 / 1 秒照旧、不存在的日期、贴着数字）；模板（主题、中文 / 全角项目名不带、英文项目名带、没有编号、控制字符与换行不能插出新行、编号超过 64 字不写、项目名 ≤200 字、按字符截、`provide the following information regarding`、`Kind regards,`、没有金额字样、招标编号的取法与像编号的判断、片段切法）；这一条的形状（含编号）、现算一致、中性的「为什么问」；`rfi-export.ts` 两段源码与 TREE-5 逐字一致（哈希）、建清单行为照旧、max 19 生效；按导出的顺序翻译请求里没有这一条；来源列写法；源码断言（纯函数文件只引日期工具、取数文件只读不发、导出先判开关再在 try 里引模块、取 → 建（max 19）→ 译 → 追加、两处出错那一行只写错误类名） | 104 |
| `research-buyer-question-db.isolated.test.ts` | 没有树（这一份就是「有分析与备忘录、没有那一行」的导出）；在查、停下了没交回结果都不给；验收 13 原样（往期同标只有中标方没有金额、补查有一条两者都有 → 读取给出、导出最后一行是那一条；截止日用 UTC 零点存成昨天 → 读取与导出都没有，且与没有树时逐字一致）；UTC 零点的今天仍给、昨天中午不给；邮件带编号与英文项目名、别的支没有这个键、不含我方估值与报价、读取整库不变；导出只多了生成文件的记录；翻译请求（全局 fetch 换成假的、在进程里挡下）里只有备忘录与分析的问题；三种关法（不设 / "0" / 开着但组织不在名单）读取 404、导出逐字一致；满 20 条（备忘录 8 + 分析 15）那一行仍在、备忘录与分析共 19 条，开关关时照旧 20 条；分析那句话的截止日与编号片段（已过、认不出、编号不合格）；补查那一条过了核对仍不算；两者都有但未核对照样给、过了核对不给、剔除后又给；前后整库没有新的 RFI 邮件记录、待批卡、通知、项目邮件与澄清问题表的行 | 44 |
| `research-tree-card.test.tsx`（TREE-5 的 71 条 + 本次 23 条） | 只显示一处且不在分支列里、放在网格下方通栏、往期同标那一行的「· 可问采购方」（别的行没有）、标题与开头句、英文问题与「复制英文问题」、邮件主题与正文（Kind regards）、「复制邮件」与补落款、两个 `role="status"`、收件人句、「正式澄清（RFI）」那句、截止日三种写法（项目 / 分析 / 认不出）、没认出编号的提示、邮件按纯文本原样显示、外来文字转义、不出链接、只读的人只有两个复制按钮、空的不显示、没有内部说法 | 94 |

TREE-2 ～ TREE-5 的既有测试照旧全过（本机跑过：`research-trunk-view-pure` 70、`research-tree-pure` 161、`research-verify-pure` 102、`research-clauses-card` 25、`research-trunk-view-db` 69、`research-verify-db` 33、`research-branches-db` 15、`research-tree-start-db` 25）；读 `generate-docs.ts` / `rfi-export.ts` 源码的既有测试也照旧全过（`rfi-export` 9、`memo-pricing` 52、`tender-doc-html` 11、`bid-draft` 11、`decision-gates` 27、`memo-v2` 16）。

**变异**（把规则改坏、看测试变红、再改回）：38 条全部变红，见第 4 节「变异」。

## 4. 门禁

（全量门禁由主会话在新库上跑，结果补在这里。）

本机已跑：`npm run typecheck` 通过；改动文件的 `npx eslint` 无输出；`bash scripts/check-test-registry.sh` 通过；`bash scripts/test-runtime-architecture.sh` 通过；`openspec validate research-buyer-question --strict` 通过。

### 变异

38 条（多维审查后整套重跑；纯函数 / 隔离库 / 卡片三处），全部变红；脚本逐条改回原文，跑完工作区只剩要改的内容（脚本在会话临时目录，不进仓库）。M23b 第一次是绿的（补查那一条在库测试里是「未核对」，本来就不算查到），给隔离库测试补上补查那一条过了核对的前提后变红。

| # | 改坏什么 | 哪个测试变红 |
|---|---|---|
| M1 / M2 | 被拒 / 被人工剔除的记录也算「查到」 | 纯函数 |
| M3 | 只有中标方就算查到（不要求金额） | 纯函数 |
| M4 / M5 | 往期同标在查也问 / 未开启也问 | 纯函数 |
| B1 / B1b | 往期同标没交回结果（停下了）也问 | 纯函数、隔离库 |
| B2 / B2b | 未能核对、未核对也算查到 | 纯函数、隔离库 |
| M6 | 截止日当天就算过（`>=`） | 纯函数 |
| M7 / M8 | 今天按 UTC 比 / 项目字段按 UTC 换算 | 纯函数 |
| M24 / M24b | 正好 UTC 零点照旧按多伦多换算 | 纯函数、隔离库 |
| M9 / M13 | 分析那句话优先于项目字段 / 过了截止日照样给 | 纯函数 |
| M10 / M11 | 中文项目名进邮件 / 不去控制字符与换行 | 纯函数 |
| C1 / C1b / C1c | 招标编号不看像不像编号 / 像编号不要求含数字 / 邮件里的编号不过检查 | 纯函数 |
| C2 | 含中文不认全角 | 纯函数 |
| A2 | 不给那一条留位置（去掉 `max: 19`） | 隔离库（满 20 条变 21 条） |
| A2b / A2c | 那一条先追加再翻译 | 纯函数（源码顺序）、隔离库（翻译请求里有了它） |
| A3 / A4 / A5 | 导出不带那一条 / 不先判开关 / 来源列不认 research | 隔离库 / 纯函数 / 纯函数 |
| M19 / M20 | 读取接口不挂这一条 / 判触发时不算剔除 | 隔离库 |
| M23 / M23b | 补查一支的记录也算 | 纯函数、隔离库 |
| M25 / M25b | 读取模块 / 导出出错那一行写错误内容 | 纯函数（源码断言） |
| M21 / M21b / M22 / M22b | 卡片不显示 / 那一行不写「可问采购方」 / 认不出截止日不提示 / 没认出编号不提示 | 卡片测试 |

## 5. 多维审查

（主会话填写。）

## 6. 对既有测试的修改

- `src/components/tender-intel/__tests__/research-tree-card.test.tsx`：只加了引入与末尾一节「直接问采购方（TREE-8）」（23 条）；既有断言一条没改。既有的「只能看的人：没有任何按钮」用的是没有这一条的视图，照旧成立；有这一条时只能看的人有且只有两个复制按钮，另写一条断言。
- `rfi-export.test.ts` 等读 `generate-docs.ts` / `rfi-export.ts` 的既有测试没改，照旧全过（RFI-07 的接线断言仍成立）。

## 7. 偏离 design 与实现者的选择

（以下几条已由主会话同意，2026-11-29。）

- 多了两个新文件：`buyer-question-read.ts`（取数，纯函数文件不引库）与 `research-buyer-question.tsx`（卡片那一块）——为了让 `view.ts` 与 `research-tree-card.tsx` 只做少量加法，便于与同时开发的 TREE-6 合并。
- 核对视图读不出来（读取接口兜底的那一支）时不给这一条：那时记录是空的，会误判成「没查到」。
- 导出取调研树出错时不加这一条、导出照常，不让 RFI 问题清单因为调研树失败；`generate-docs.ts` 与 `buyer-question-read.ts` 里那两行 warn 只有固定文字与错误类名（`e.name`），不含错误内容、项目号或任何正文（纯函数测试里有源码断言）。
- 复制的邮件文字是「Subject: 主题」+ 空行 + 正文；英文问题另有「复制英文问题」。
- 导出里追加的那一条不与前面的问题去重（问法固定，分析与备忘录里不会有同一句；有也只是多一条，人删掉即可），design D4 写明。
- 原先列为待定的几处都已改进四件套并照改：触发只看往期同标一支、要交回结果、只有过了核对的几种才算查到（788618cf 与本次）；截止日正好 UTC 零点当作只填了日期（788618cf）；招标编号只收像编号的短串（本次，取代原先「分析那句话含中文就不用」）；RFI 导出收窄成只在 `generate-docs.ts` 里追加（本次）。

## 8. 没验证到的地方

- 对任务书 Impact「导出不改」的解释（清单的模板结构、状态、导出入口与文件格式不变，`rfi-export.ts` 只多一个来源类型与来源列写法，按 TREE-8 一节多一条内容）**待 Evan 确认**。
- 截止时刻正好是多伦多晚 7 点（夏令时晚 8 点）时存下来就是 UTC 零点，会被当成只填了日期、多显示一天（方向是多显示）。
- 金额按记录解析后的合同额判断：网页上有金额字样但解析不出数的记录算「没有金额」，照样问。未核对、未能核对的记录不算查到：核对没做完或旧单时会多问。
- 验收 13 看 RFI 问题清单 PDF 与调研树卡片；分析面板（澄清问题）与 RFI 对话框的「AI 推荐」里没有这一条（不改那两处的来源）。
- 卡片没在浏览器里跑过（只做了服务端静态渲染）；两个复制按钮的成功与失败没有真点过、读屏念 `role="status"` 没有实测（**未核实**）。
- 导出测试里故意让 PDF 转换不可用、读回落存下的 HTML；真 PDF 里是同一份 HTML，没单独核对 PDF 文字（**未核实**）。导出时既有的翻译请求在测试里被假的 fetch 挡下（翻译照旧失败、英文待补译），真模型的翻译结果不在本 change 的范围里。

## 9. 回退办法

revert 本 PR（无迁移、不写库）：读取接口少了 `buyerQuestion`，卡片不显示那一块与「· 可问采购方」，RFI 问题清单回到两种来源（`rfi-export.ts` 只差两行）。这一条从来没存过，revert 后没有残留数据。若某环境已打开开关，revert 前不必先关开关。
