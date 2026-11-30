# TREE-8 报告 — 直接问采购方（`research-buyer-question`）

PR：[LucasJ880/-#628](https://github.com/LucasJ880/-/pull/628)，2026-11-30 合并（合并提交 `e3070641`，PR 头 `5fe25d61`）；四件套已归档到 `openspec/changes/archive/2026-11-30-research-buyer-question/`，规格进 `openspec/specs/tender/research-buyer-question/spec.md`（新，6 条）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-8」与「不确定处」第 10 条。四件套（归档前的位置）：`openspec/changes/research-buyer-question/`（新能力 `tender/research-buyer-question` 6 条 Requirement；不改既有能力；788618cf 与多维审查后两次修订）。开关沿用 `TENDER_RESEARCH_TREE_ENABLED`（默认关），**开关关时读取接口 404、RFI 问题清单导出与今天逐字一致**（三种关法都测过）。这一功能**不发任何东西**：不建 RFI 邮件记录（`ProjectQuestion`）、不调发送接口、不建待批卡、通知或邮件；问题与邮件是固定模板，不调模型。

## 1. 做了什么

- **什么时候问**（纯函数 `buyerQuestionTriggered`，design D1）：只看往期同标一支。它交回了结果（查到 / 没查到 / 被挡 / 到上限 / 未接通）、核对视图不在查，而且**这一支自己交回的记录**（按往期同标那一行的 `recordIds` 认，不按核对项的 `branchKey`）里「查到了」的没有一条既有中标方又有合同额 → 出现这一条。「查到了」只认核对状态是 已核实 / 单一来源 / 公司名待确认 / 口径不明 的；矛盾、未能核对、未核对、被拒、人工剔除都当没查到（宁可多问；矛盾与口径不明两处待 Evan 确认）。往期同标在查、没交回结果（没跑、没跑完就停下）、未开启、这棵树里没有这一行、核对还在查 → 不出现。同类项目各支（初查、补查、放宽条件）找的是别家的合同，它们的记录不参与判断。
- **提问截止日**（design D2）：取项目的提问截止日——正好是 UTC 零点（时分秒毫秒全为 0）的当作只填了日期、直接取 UTC 日期，其余按多伦多换算成日期；没填时取最新一次待审 / 已批准分析的关键事实「提问截止日」那句话里第一个真实的 `YYYY-MM-DD`；今天（多伦多）晚于截止日才算过（当天仍出现，多伦多晚上 9 点 UTC 已是第二天也仍出现）；认不出照常出现。
- **问题与邮件草稿**（固定模板，design D3）：中文问题「上一期同类合同的中标方、合同额与合同期是否可以提供？」、固定英文问题；英文邮件收件人留空，主题「Clarification request – 〈招标编号〉」（没有像编号的编号就是「Clarification request」），正文 `Dear Contracting Authority,` 开头、「could you please provide the following information regarding the previous contract …」、三问一行一问、`Thank you.` 与 `Kind regards,` 结尾（落款由人补）。招标编号：项目字段优先、其次分析的 `tender_number`，两个来源都只收像编号的短串（≤64 字、含数字、只由字母数字空格与 `.-_/#` 组成）；分析那句话里的片段从严，还须 ≥4 字、含字母或 `-/.`、不是日期写法、不以批次 / 阶段 / 章节 / 页码 / 序号 / 季度 / 财年的标签开头、不是只有数字和点的章节号（取第一个合格的；「No. 3」「第 2 期」「Issued 2026-11-20」「RFP No.3」「Lot-2」「p.12」「Phase-2」「Section 3.2.1」都不取）；都不合格就不写编号，卡片提示补上。项目名只在不含中文时带（汉字、中文标点 U+3000–303F、全角 U+FF00–FFEF 都算中文），去掉换行、控制字符与格式字符，≤200 字；邮件里没有任何金额。
- **RFI 问题清单**（design D4）：`rfi-export.ts` 只多两处——`RfiSource` 加 `"research"`、来源列对它写「调研树（固定模板，请确认要不要问）」；`buildRfiItems` 与 `translateRfiToEn` 与 TREE-5 逐字一致（测试里按源码段落哈希比）。`generate-docs.ts` 的 owner_clarification：先判开关，开着才在 try 里动态引读取模块（出错当没有，warn 只写错误类名）；拿到这一条时 `buildRfiItems({…, max: 19})` → 原样翻译 → 在最后追加这一条（`n = items.length + 1`、英文用模板常量、「为什么问」用中性句「往期同类合同的中标方与合同额没有查到公开记录」），这一条永远不进翻译；没有这一条时三步与原来逐字一致。这一条**不写进任何表**，读取与导出时现算。对任务书 Impact「导出不改」的解释写在 design D4，**待 Evan 确认**。
- **读取接口与卡片**（design D5）：读取接口往期同标一行多一个 `buyerQuestion`（`questionZh / questionEn / emailSubject / emailBody / tenderNumber / deadline {date, source}`）；不触发、过了截止日或核对读不出来时**不带这个键**（读取与没有本功能时逐字一致），别的行也没有这个键。卡片：往期同标那一行的状态旁写「· 可问采购方」；「直接问采购方（往期同标）」放在卡片网格下方通栏（不在分支列里，与「重新查」分开）：开头句「往期同标还缺能用的中标方或合同额（缺一项、或没过核对的都算）」、中文问题、英文问题与「复制英文问题」（门户提问框用）、英文邮件草稿与「复制邮件」（结果提示在 `role="status"` 里）、「发出前补上落款」、没认出招标编号时「没认出招标编号，发出前请在主题与正文里补上」、收件人没有填按标书规定的提问方式（门户或指定邮箱）发出；说明：提问有截止日（〈日期〉，具体时刻以标书为准），过了就不显示这一条（来源是分析时加「（取自文件分析）」；认不出时「没认出截止日，这一条会一直显示，请按标书核对」）、答复通常以补遗形式发给所有投标人、这一条不在分析的澄清问题与 AI 推荐里（要用系统发可在「正式澄清（RFI）」新建一条贴进去）、导出的 RFI 问题清单里也有这一条，问过了可以忽略。只能看项目的人也能复制。

## 2. 改了哪些文件

- 新增：`src/lib/tender-research-tree/buyer-question.ts`（纯函数：触发、截止日、模板、RFI 那一条）、`src/lib/tender-research-tree/buyer-question-read.ts`（只读取数：读取接口挂的那一条与导出用的那一条）、`src/components/tender-intel/research-buyer-question.tsx`（卡片那一块）；测试 `src/lib/tender-research-tree/__tests__/{research-buyer-question-pure.test.ts, research-buyer-question-db.isolated.test.ts}`（都注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`，隔离库测试没有库时跳过）。
- 修改：`src/lib/projects/generate/rfi-export.ts`（只多来源类型与来源列写法，2 行）、`src/lib/projects/generate/generate-docs.ts`（owner_clarification：开关、留位置、翻译后追加）、`src/lib/tender-research-tree/view.ts`（只做加法：往期同标一行挂 `buyerQuestion`、`loadResearchTreeView` 加可选 `now`、核对读不出来时记一下）、`src/components/tender-intel/research-tree-card.tsx`（只做加法：往期同标一行的「· 可问采购方」与网格下方那一块）、`src/components/tender-intel/__tests__/research-tree-card.test.tsx`（加一节）。改动处都写了「TREE-8」注释，便于与 TREE-6 合并。
- 没动：`prisma/**`、`vercel.json`、任务运行时、读网页层、`TenderClarificationQuestion` / `analystSynthesis` 的写入、`ProjectQuestion` 与 `src/app/api/projects/[id]/questions/**`、RFI 对话框与「AI 推荐的澄清问题」、`openspec/config.yaml`、`openspec/specs/**`。没加依赖。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-buyer-question-pure.test.ts` | 触发真值表（只看往期同标一支：只有中标方 / 只有金额 / 凑不成一笔 / 五种算查到的核对状态不问 / 未能核对、未核对、被拒、剔除、不认识的状态照问 / 剔除不看核对状态 / 补查与同类三支都不算 / 空白 / 往期在查 / 没交回结果 / 未开启 / 无需追查 / 没有这一行 / 五种交回结果的状态）；截止日（今天、昨天、那句话里的日期、那句话已过、认不出、项目字段优先、项目字段不是日期、多伦多晚上 9 点、按多伦多换算、第二天凌晨、UTC 零点的今天与昨天、差 1 毫秒 / 1 秒照旧、不存在的日期、贴着数字）；模板（主题、中文 / 全角项目名不带、英文项目名带、没有编号、控制字符与换行不能插出新行、编号超过 64 字不写、项目名 ≤200 字、按字符截、`provide the following information regarding`、`Kind regards,`、没有金额字样、招标编号的取法与像编号的判断、片段切法）；这一条的形状（含编号）、现算一致、中性的「为什么问」；`rfi-export.ts` 两段源码与 TREE-5 逐字一致（哈希）、建清单行为照旧、max 19 生效；按导出的顺序翻译请求里没有这一条；来源列写法；源码断言（纯函数文件只引日期工具、取数文件只读不发、导出先判开关再在 try 里引模块、取 → 建（max 19）→ 译 → 追加、两处出错那一行只写错误类名） ；挑错后补：按往期同标那一行的记录号认（重查同类支后核对项归到同类支、那一行没交回的不算、没给记录号）、核对在查不问、矛盾当没查到、分析片段从严（单个数字 / 期数 / 日期 / 只有数字不取、跳过日期取后面的、项目字段不加严）；复核后补：标签开头（lot / phase / part / section / sec / page / p / pp / no / q1–q4 / fy，不分大小写、带不带分隔符）与只有数字和点的章节号不取、真正的编号照收、跳过标签取后面的；变基到 TREE-7 后补：「人工提供，未复读」（TREE-6）当没查到、verify.ts 的每种核对状态逐个过只有四种算查到 | 125 |
| `research-buyer-question-db.isolated.test.ts` | 没有树（这一份就是「有分析与备忘录、没有那一行」的导出）；在查、停下了没交回结果都不给；验收 13 原样（往期同标只有中标方没有金额、补查有一条两者都有 → 读取给出、导出最后一行是那一条；截止日用 UTC 零点存成昨天 → 读取与导出都没有，且与没有树时逐字一致）；UTC 零点的今天仍给、昨天中午不给；邮件带编号与英文项目名、别的支没有这个键、不含我方估值与报价、读取整库不变；导出只多了生成文件的记录；翻译请求（全局 fetch 换成假的、在进程里挡下）里只有备忘录与分析的问题；三种关法（不设 / "0" / 开着但组织不在名单）读取 404、导出逐字一致；满 20 条（备忘录 8 + 分析 15）那一行仍在、备忘录与分析共 19 条，开关关时照旧 20 条；分析那句话的截止日与编号片段（已过、认不出、编号不合格）；补查那一条过了核对仍不算；两者都有但未核对照样给、过了核对不给、剔除后又给；前后整库没有新的 RFI 邮件记录、待批卡、通知、项目邮件与澄清问题表的行；挑错后补：不触发时往期同标那一行没有这个键、回应里也没有，核对在查（树在跑、核对一步没做）不给，核对结果形状坏了走兜底时不给，真建一棵重查树（重查同类支、同一条记录核对项归到同类支）仍按往期同标那一行的记录号认、不给，分析那句话「No. 3」不当编号 | 52 |
| `research-tree-card.test.tsx`（变基到 TREE-7 后共 132 条，其中本 change 25 条） | 只显示一处且不在分支列里、放在网格下方通栏、往期同标那一行的「· 可问采购方」（别的行没有）、标题与开头句、英文问题与「复制英文问题」、邮件主题与正文（Kind regards）、「复制邮件」与补落款、两个 `role="status"`、收件人句、「正式澄清（RFI）」那句、截止日三种写法（项目 / 分析 / 认不出）、没认出编号的提示、邮件按纯文本原样显示、外来文字转义、不出链接、只读的人只有两个复制按钮、没有这个键时不显示且与没有本功能时逐字一致、没有内部说法 | 132 |

TREE-2 ～ TREE-5 的既有测试照旧全过（变基到 TREE-5 最终 3d6cb1fb 后、挑错改完再跑：`research-trunk-view-pure` 86、`tree5-research-trunk-view-db` 93、`research-verify-db` 33、`research-branches-db` 15、`research-tree-start-db` 25、`web-reader-pure` 168；此前一轮：`research-tree-pure` 161、`research-verify-pure` 102、`research-clauses-card` 25）；读 `generate-docs.ts` / `rfi-export.ts` 源码的既有测试也照旧全过（`rfi-export` 9、`memo-pricing` 52、`tender-doc-html` 11、`bid-draft` 11、`decision-gates` 27、`memo-v2` 16）。

**变异**（把规则改坏、看测试变红、再改回）：38 条全部变红，见第 4 节「变异」。

## 4. 门禁

在干净 worktree、新建空库上跑；比法按交接 D-27。

| 一遍 | 提交 | 基于 main | `npm test` | 失败项 | 其余各项 |
|---|---|---|---|---|---|
| 全量 | `3886c765` | `cb5f912b` + TREE-7 分支 `fcd16b80`（叠在 TREE-7 上） | 787/797 | 10（与 main 原有的 10 项逐条相同） | `test:ci`、typecheck、`lint:baseline`、测试注册、运行时架构、openspec 与主规格严格全过 |
| 全量 | `f9751541` | `25dc14e8`（TREE-7 #625 合并后；其前 FIX-15 动过任务运行时、`tender-workforce`） | 794/804 | 10（同上） | 全过；主规格严格 177/177 |
| 快检查（D-26） | `7d02fac2` | `2db5d0f4`（TREE-7 归档 #626，只动文档与规格） | — | — | 代码与 `f9751541` 逐字相同；openspec 本 change 与主规格严格 178/178、对 main 归档演练 179/179、测试注册 761 / 66、运行时架构、typecheck 全过；纯函数 125、卡片 132 |

「同一 main」：这 10 项在 main 上逐个单独跑（`9b7ad503` 与 `2db5d0f4` 两次），9 项也失败，Autopilot A2-P0 单独跑能过、只在整遍里失败（与之前几次一样）。10 项都是 main 上原有的（Autopilot A2-P0、Phase3A-3、Phase3A-4 ×2、Phase3A-5、报价 PDF 分页、Sunny 工艺单 DB、T4 授标矩阵、RFQ-AUTO-2、MAIL-2），与本 change 无关。

本机已跑（挑错改完后）：`npm run typecheck` 通过；`npm run lint:baseline` 通过（没有新增 error）；改动文件的 `npx eslint` 无输出；隔离库测试在新建的库上、`gate.lock` 里跑；`bash scripts/check-test-registry.sh` 通过；`bash scripts/test-runtime-architecture.sh` 通过；`openspec validate research-buyer-question --strict` 通过。

### 变异

**挑错后（本次）**：10 个，全部变红（隔离库的几个在 gate.lock 里跑；F1b 第一次因重查树夹具没把树干一步标完成、读取接口退回显示上一棵而无效，补上后重跑变红）。

| # | 改坏什么 | 哪个测试变红 |
|---|---|---|
| F1 / F1b | 触发按核对项的 `branchKey` 认（不按往期同标那一行的记录号） | 纯函数（重查同类支后）、隔离库（真建的重查树） |
| F2 / F2b / F2c | 分析片段不要求含字母或分隔符 / 不排除日期 / 不要求 ≥4 字 | 纯函数 |
| F3 / F3b | 核对在查也触发 | 纯函数、隔离库 |
| F4 | 不触发时也加 `buyerQuestion` 键（`null`） | 隔离库（回应里没有这个键） |
| F5 | 去掉 `verifyRead` 防护 | 隔离库（核对读不出来时不给） |
| F6 | 矛盾也算查到 | 纯函数 |

**多维审查后（上一轮）**：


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

（多维审查各维度由主会话填写。）

**挑错交叉验证**（对象 475b155a，基线 TREE-5 最终 3d6cb1fb）：结论「改完再合」。它报的数：`npm test` 760 / 770，失败 10 条与基线相同；`test:ci`、typecheck、lint、测试注册、架构门禁、openspec 都过；开关关 21 组逐字节相同；PDF 8 份文字相同；翻译请求 0 次带上这一条；待批卡 / 邮件 / 通知 0；验收 13 走真实日期接口通过；变异 15 个抓住 14 个。逐条去向（本次提交）：

1. 触发按往期同标那一行的记录号认（重查同类支后同一条记录的核对项归到同类支 → 误触发）：已改（`buyer-question.ts` 的 `buyerQuestionTriggered` 与记录输入加 `recordId`；`buyer-question-read.ts` 把每支一行原样带进去），补纯函数与隔离库里真建一棵重查树的用例，变异变红。
2. 分析里取招标编号从严：已改（`isTenderNumberFragment`：≥4 字、含字母或 `-/.`、排除日期写法；规则写在本 change 里，不引 TREE-7），补用例。
3. 核对视图在查时不触发：已改（`verifyInProgress`，读取接口传 `verify.state === "pending"`），补纯函数与隔离库用例，变异变红。
4. 不触发时不加 `buyerQuestion` 键：已改（`view.ts` 只在有这一条时才加；类型改成可选、不再有 `null`），隔离库断言回应里没有这个键、卡片断言没有键时与没有本功能时逐字一致，变异变红。
5. `verifyRead` 防护没有用例：补隔离库用例（核对结果形状坏了 → 读取接口走兜底、记录为空 → 不给），去掉防护后变红。
6. 「矛盾」算没查到、「口径不明」仍算查到：已改，design D1 写明两处待 Evan 确认，补用例，变异变红。
7. 导出表头「提问截止」取分析里那句、这一条按项目字段判：不改表头（导出不改），写进 design Risks 与本报告 §8。
8. 与 TREE-7 合并时 `loadResearchTreeView` 第三个参数并进选项对象：主会话变基时处理，本次不动。
9. tasks 6 / 7 与交接：开 PR 时由主会话补。

**复核**（对象 ddc5c5f1）：结论「代码可以合」。它报的数：`test:ci` PASS、typecheck 0、lint PASS、测试注册 732、架构门禁 9 / 0、openspec valid、specs 162 / 162；纯函数 114、隔离库 52、卡片 96、TREE-5 DB 93、`rfi-export` 9。`dup.ts` 两个方向都对；隔离库 s9 真建的重查树 → 不给，读取接口与基线一致；核对在查（s8）→ 没有这个键，读取、卡片与导出都与基线一致；开关开着不触发的 6 种情形逐字节一致（读取接口、卡片两种渲染、导出 HTML），触发的 3 种情形除 `buyerQuestion` 键外一致；开关关 9 × 3 = 27 组逐字节一致；Chrome 渲染的 PDF 12 份（11 份文字一致，预期会触发的 1 份不同）；翻译请求带上这一条 0 次；RFI 邮件记录 / 待批卡 / 通知 / 项目邮件 / 澄清问题表前后都是 0；验收 13 走真实日期接口（明天 / 今天 → 有，导出 1 行；昨天 → 没有，0 行；清空 → 有，截止日「认不出」）；变异 8 个全部变红。另提一条：`isTenderNumberFragment` 仍收「RFP No.3」→ `No.3`、「Lot-2」「p.12」「Phase-2」「Section 3.2.1」→ `3.2.1`。已改：标签开头（lot / phase / part / section / sec / page / p / pp / no / fy 直接或隔一个分隔符跟数字，或 q1–q4 开头，不分大小写）与只有数字和点的章节号都不取，「24062-27-057」「W8486-21ABCD/001」「RFP-2024-117」这类照收；纯函数补用例（114 → 123），三个变异（去掉标签规则、去掉章节号规则、季度不认）都变红。

**变基到 TREE-7**（`git rebase --onto fcd16b80 3d6cb1fb tree8-wip`；main cb5f912b 已有 TREE-4 ～ TREE-6，TREE-7 在 tree7-wip）：十个提交都过了，冲突与解法：
- `view.ts`：TREE-7 把 `loadResearchTreeView` 的第三个参数改成选项对象 `{orgRole, strict}`——`now` 并进去（`ResearchTreeViewOptions.now`，函数里 `const now = opts.now ?? new Date()`），唯一的调用方 `buyer-question-read.ts` 改成传 `{ now }`；TREE-7 的 `ResearchBranchView`（带 `recordsRequest`）保留，`ResearchBranchRowView` 改成在它上面再加可选的 `buyerQuestion`；`withRecordsRequests` 照旧先挂，TREE-8 的那一条在它之后挂（两者都只在有内容时加键）。
- `research-tree-card.tsx`：TREE-6 的补页列表与按钮、TREE-7 的「· 可申请公开」与起草那一行原样保留；TREE-8 的「· 可问采购方」排在 TREE-7 的标记之后，「直接问采购方」通栏仍在卡片网格下方、用量之前。中间那个把框放在分支里的提交，框放在「没有交回授标记录」之后、TREE-6 补页列表之前（下一个提交整块移走）。
- `scripts/test-all.sh`、`scripts/test-ci-unit.sh`：TREE-6、TREE-7、TREE-8 的注册都保留。
- `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md`：TREE-1 ～ TREE-7 用基线的行，TREE-8 用本分支的行（`[~]`）。
- 规格增量与四件套没有冲突。
- TREE-6 加的核对状态 `manual_unverified`（人工提供，未复读）：算「没查到」、仍问采购方（与「矛盾」一致；`COUNTED_VERIFY_STATUSES` 是白名单，原来就不收），design D1 写明，纯函数补用例（按 `verify.ts` 的 `VERIFY_STATUSES` 逐个过）。
- FIX-26 审计守卫（`audit-detail-redaction`）42 条全过：TREE-8 不写审计，不用加白名单。
- `git diff fcd16b80 tree8-wip -- src` 与变基前的 `git diff 3d6cb1fb 1a6edc75 -- src` 逐行比，只差上面 `view.ts` 的选项对象与类型那几行、`buyer-question-read.ts` 的 `{ now }`，以及这次补的 `manual_unverified` 用例与注释。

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

- 已知局限：RFI 问题清单表头的「提问截止」取分析出的那句话（`generate-docs.ts` 既有写法），这一条按项目的提问截止日判；项目页改了日期以后，表头可能仍显示分析里的日期。按任务书「导出不改」，不改表头。
- 「矛盾」当没查到、「口径不明」当查到了：**待 Evan 确认**（design D1）。
- 核对视图在查时不给：一棵树核对没做完的那段时间里卡片与导出都没有这一条。

- 对任务书 Impact「导出不改」的解释（清单的模板结构、状态、导出入口与文件格式不变，`rfi-export.ts` 只多一个来源类型与来源列写法，按 TREE-8 一节多一条内容）**待 Evan 确认**。
- 截止时刻正好是多伦多晚 7 点（夏令时晚 8 点）时存下来就是 UTC 零点，会被当成只填了日期、多显示一天（方向是多显示）。
- 金额按记录解析后的合同额判断：网页上有金额字样但解析不出数的记录算「没有金额」，照样问。未核对、未能核对的记录不算查到：核对没做完或旧单时会多问。
- 验收 13 看 RFI 问题清单 PDF 与调研树卡片；分析面板（澄清问题）与 RFI 对话框的「AI 推荐」里没有这一条（不改那两处的来源）。
- 卡片没在浏览器里跑过（只做了服务端静态渲染）；两个复制按钮的成功与失败没有真点过、读屏念 `role="status"` 没有实测（**未核实**）。
- 导出测试里故意让 PDF 转换不可用、读回落存下的 HTML；真 PDF 里是同一份 HTML，没单独核对 PDF 文字（**未核实**）。导出时既有的翻译请求在测试里被假的 fetch 挡下（翻译照旧失败、英文待补译），真模型的翻译结果不在本 change 的范围里。

## 9. 回退办法

revert 本 PR（无迁移、不写库）：读取接口少了 `buyerQuestion`，卡片不显示那一块与「· 可问采购方」，RFI 问题清单回到两种来源（`rfi-export.ts` 只差两行）。这一条从来没存过，revert 后没有残留数据。若某环境已打开开关，revert 前不必先关开关。
