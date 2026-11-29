# Design：直接问采购方（TREE-8）

## Context

- 往期同标（②）交回往期合同的授标记录（TREE-3；第二波的「同类项目（补查）」「同类项目（放宽条件）」与 ③ 一样找的是同类项目、别家的合同），TREE-4 给每条核对状态，TREE-5 的读取接口（`view.ts`）按支列出记录与剔除、卡片显示每支一行。
- 开工调研（只读子 agent，2026-11-29）查到的澄清问题现状：三处存法——表 `TenderClarificationQuestion`（要 `analysisRunId`，重新分析时按分析整批删了重建）、`TenderAnalysisRun.summaryJson.analystSynthesis.clarifications[]`（重新分析时覆盖）、`ProjectQuestion`（人建的 RFI 邮件；它的发送接口真的发 Gmail）。导出 `projects/generate/rfi-export.ts` 的 `buildRfiItems` 只收备忘录与分析两种来源，`translateRfiToEn` 把全部项一次送去翻译，`renderRfiHtml` 的来源列只认这两种；导出只从 `generate-docs.ts` 的 owner_clarification（「RFI 问题清单（中英）」）调用。提问截止日：项目字段 `Project.questionCloseDate`（可在项目关键日期里改）；分析出的关键事实 `question_deadline` 存的是一句话。多伦多时区的工具在 `src/lib/time/core.ts`。
- `rfi-export.ts` 原先被 CHAIN-2d（#538）改过，已合并进 main；开工前核对过没有别的未合并分支改它。
- 「不确定处」第 10 条的结论：不能在不改结构的前提下往前两处存法里追加（会被重新分析整批重写，表还要分析号）；`ProjectQuestion` 是发送通道，不该由系统建。所以这一条**不存**，在读取与导出时由纯函数现算（同一份调研树结果、同一天，算出来的一定一样）。提问截止日取项目字段，没填时从分析出的那句话里认 `YYYY-MM-DD`。

## Goals / Non-Goals

**Goals**：触发与截止日由纯函数判；RFI 问题清单与卡片上出现同一条问题；英文邮件草稿可复制；过了提问截止日不显示；零出站、零待批卡。

**Non-Goals**：
- 不改 `TenderClarificationQuestion`、`analystSynthesis` 的写入（`tender-auto-analysis/**`、`tender-analyst/**`）、`ProjectQuestion` 与 `src/app/api/projects/[id]/questions/**`（含发送接口）。
- 不改 RFI 对话框（`ProjectQuestionDialog`）与「AI 推荐的澄清问题」的来源。
- 不改 `prisma/**`、`vercel.json`、任务运行时、`openspec/config.yaml`。

## Decisions

### D1 触发条件

往期同标一支不在查（查完或停下），而且它没被人工剔除、核对状态不是「被拒」的记录中，没有一条「既有中标方又有合同额」的 → 触发。往期同标一支是「未开启」（开关关）或这棵树还没跑到它 → 不触发。

- 否决「补查一支也算」：第二波甲是「同类项目（补查）」，找的是别家的同类合同，查到了也回答不了本采购方上一期的中标方与金额（实现时子 agent 指出，原稿把它当成了往期同标的补查）。

- 否决「这一支状态是没查到才触发」：查到了中标方而没有金额、或只查到金额没有中标方，都该问；任务书写「没查到中标方或金额」。
- 否决「矛盾、单一来源的记录也算查到」：那些照样算——只要有一条既有中标方又有金额、没被剔除和拒掉的，就不问（问了也只是确认，留给人）。

### D2 提问截止日

截止日取 `Project.questionCloseDate`；它正好是 UTC 零点（00:00:00.000）时当作只填了日期，直接取它的 UTC 日期（项目编辑与外部导入只给日期时存的就是 UTC 零点，换成多伦多日期会落到前一天、截止当天就不显示了——实现时子 agent 指出）；其余按多伦多换算日期；没填时从分析出的关键事实 `question_deadline` 那句话里找第一个 `YYYY-MM-DD`；都没有 → 「没认出」。判断按多伦多日期：今天（多伦多）晚于截止日（截止日按多伦多换算的日期）→ 过了、不出现；当天仍出现。认不出 → 照常出现，写「没认出提问截止日，请按标书核对」。

- 否决「只看关键事实那句话」：验收 13 是「把项目的提问截止日改到昨天」，那是项目字段；那句话又是自由文字。
- 否决「按 UTC 比」：晚上 8 点以后（多伦多）UTC 已是第二天，会提前一天消失。

### D3 问题与邮件草稿用固定模板

- 中文问题：「上一期同类合同的中标方、合同额与合同期是否可以提供？」；理由：「调研树没查到往期同标的中标方或合同额」。
- 英文问题：「Could you please advise the name of the successful supplier, the total contract value and the contract period of the previous contract for the same or a similar requirement?」
- 邮件草稿：收件人留空；主题「Clarification request – 〈招标编号〉」（没有编号就是「Clarification request」）；正文以「Dear Contracting Authority,」开头，写明招标编号（有项目名且项目名不含中文时带项目名），列出三问，以「Thank you.」结尾。招标编号与项目名只按纯文本拼（去掉换行与控制字符、各 ≤200 字）。
- 不调模型（TREE-2 交接：英文邮件草稿用模板，否则要补登记例外二）。
- 否决「交给 RFI 导出的翻译模型译英文」：那样每次导出都把这一条送去翻译，英文还会变；模板英文固定、可测。

### D4 RFI 问题清单里的那一条

`buildRfiItems` 加第三种来源 `research`（排在备忘录与分析之后、同样去重与编号、同样受 20 条上限），这一条的英文直接填模板；`translateRfiToEn` 改成只把还没有英文的项送去翻译（全都有英文时不请求模型）——原来的两种来源送进去时英文都是空的，行为不变；`renderRfiHtml` 的来源列 `research` 写「调研树（待确认）」。`generate-docs.ts` 的 owner_clarification 在建清单前取这个项目最新一棵调研树（含沿用）的触发结果与截止日：开关对该组织关、没有树、不触发或过了截止日 → 不加，导出与今天一致。

- 否决「写进 `TenderClarificationQuestion`」：要分析号、重新分析时被删；写进去还会出现在分析面板里、被当成分析器的结论。

### D5 读取接口与卡片

读取接口往期同标一支的视图加 `buyerQuestion`：触发且没过截止日时给 `{questionZh, questionEn, emailSubject, emailBody, deadline: {date | null, source: "project" | "analysis" | null}}`，否则为 `null`。卡片在往期同标一支展开后显示「直接问采购方」：中文问题、英文邮件草稿（主题与正文，纯文本）、「复制邮件」按钮（用浏览器剪贴板，失败时提示手动选中复制），以及两句说明：「提问有截止日（〈日期〉），过了就不显示这一条」（认不出截止日时写「没认出提问截止日，请按标书核对」）、「采购方的答复通常会以补遗形式发给所有投标人」。所有人（项目读者）都看得到；不需要写权限（只是复制文字）。

## 八条硬纪律

1. 零 schema：不加表与字段、不写库——这一条现算、不存（D4）。
2. 出站先审批：不涉及对外发送——不建 `ProjectQuestion`、不调发送接口、不发邮件；邮件草稿只给人复制，收件人留空。
3. 禁止第三套队列：不涉及。
4. 脱敏：不涉及 Muse；问题与邮件里只有招标编号与项目名，不含我方报价、估值与毛利。
5. 不爬登录页：不涉及。
6. 邮箱分离：不涉及（不发信）。
7. 确定性优先：触发、截止日、问题与邮件都是纯函数与固定模板；RFI 导出的既有翻译调用不因本 change 增加（这一条不送去翻译）。
8. 测试注册：两个新测试注册进 `scripts/test-all.sh`，纯函数另进 `scripts/test-ci-unit.sh`；`rfi-export` 的既有测试照旧全过。

## Risks / Trade-offs

- 截止日只认项目字段与那句话里的 `YYYY-MM-DD`；分析写成「November 30, 2026」这类写法时认不出 → 照常显示并提示核对（宁可多显示）。
- 现算意味着「这一条」没有自己的状态（已问 / 已答）；人问过以后，它会一直出现到截止日——卡片的说明写明「问过了可以忽略」。

## 验证方式

- `npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-pure.test.ts`：触发真值表（有 / 无中标方、有 / 无金额、剔除、被拒、在查、未开启）、截止日（项目字段、那句话里的日期、都没有、当天、昨天、多伦多晚上）、模板（编号有无、项目名含中文、控制字符）、`buildRfiItems` 第三种来源与去重、`translateRfiToEn` 只送没有英文的项（假调用器数请求）。
- 隔离库 `research-buyer-question-db.isolated.test.ts`：读取接口给出问题；把项目的提问截止日改到昨天后不再给；导出的 RFI 问题清单 HTML 里有「调研树（待确认）」那一行、改到昨天后没有；开关关时导出与没有本功能时一致；整库没有新的 `ProjectQuestion`、待批卡、通知与邮件。
- 卡片：`research-tree-card.test.tsx` 加用例（问题、邮件草稿、复制按钮、两句说明、认不出截止日的写法、外来文字按纯文本）。
- 全量门禁同 TREE-6。
