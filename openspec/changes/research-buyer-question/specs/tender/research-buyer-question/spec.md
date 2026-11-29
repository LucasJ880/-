# Spec Delta：tender/research-buyer-question

## Purpose

调研树查不到往期同标的中标方或金额时，往 RFI 问题清单里加一条待确认的问题，并给一段可以复制的英文邮件草稿；过了提问截止日不显示；系统不发送任何东西。

## ADDED Requirements

### Requirement: 什么时候问

往期同标一支不在查，而且它没被人工剔除、核对状态不是「被拒」的记录中没有一条既有中标方又有合同额的，SHALL 触发这一条问题；同类项目各支（初查、补查、放宽条件）的记录 SHALL NOT 参与判断；往期同标一支未开启或还没跑到 SHALL NOT 触发。判断 SHALL 是确定性的纯函数，SHALL NOT 调模型。

#### Scenario: 触发真值表
- **WHEN** 分别给出：只有中标方没有金额、只有金额没有中标方、一条两者都有、两者都有但被剔除、两者都有但被拒、往期同标还在查、往期同标没有而补查一支有一条两者都有
- **THEN** 只有往期同标里「两者都有」且没被剔除与拒掉的不触发、在查的不触发，其余（含补查那一条的情形）触发（`src/lib/tender-research-tree/__tests__/research-buyer-question-pure.test.ts`）

### Requirement: 过了提问截止日不显示

提问截止日 SHALL 取项目的提问截止日（正好是 UTC 零点的当作只填了日期、取它的 UTC 日期）；没填时 SHALL 从分析出的提问截止日那句话里取第一个 `YYYY-MM-DD`。按多伦多日期，今天晚于截止日 SHALL 不显示这一条；当天 SHALL 仍显示；认不出截止日 SHALL 照常显示，并写「没认出提问截止日，请按标书核对」。

#### Scenario: 截止日
- **WHEN** 项目的提问截止日是今天、是昨天、没填而那句话里有日期、都没有，多伦多晚上 9 点（UTC 已是第二天）截止日是今天，以及截止日存成今天的 UTC 零点
- **THEN** 今天显示、昨天不显示、那句话的日期照用、都没有时显示并提示核对、晚上 9 点仍显示、UTC 零点的今天仍显示（`research-buyer-question-pure.test.ts`）

### Requirement: 问题与邮件草稿用固定模板

中文问题 SHALL 是「上一期同类合同的中标方、合同额与合同期是否可以提供？」，英文问题与邮件草稿 SHALL 由固定模板拼：收件人留空，主题带招标编号，正文带招标编号、项目名（只在不含中文时带）与三问；招标编号与项目名 SHALL 去掉换行与控制字符。SHALL NOT 调模型。邮件草稿 SHALL NOT 含我方报价、项目估值或毛利。

#### Scenario: 模板
- **WHEN** 招标编号是 `24062-27-057`、项目名含中文；以及没有编号
- **THEN** 主题是「Clarification request – 24062-27-057」，正文没有中文项目名；没有编号时主题是「Clarification request」（`research-buyer-question-pure.test.ts`）

### Requirement: RFI 问题清单里的那一条

触发且没过截止日时，项目的「RFI 问题清单（中英）」导出 SHALL 多一条来源为「调研树（待确认）」的问题（排在备忘录与分析的问题之后、同样去重与编号、同样受条数上限），英文 SHALL 用模板、SHALL NOT 送去翻译；导出翻译 SHALL 只送还没有英文的项，全都有英文时 SHALL NOT 请求模型。开关关、没有调研树、不触发或过了截止日时，导出 SHALL 与没有本功能时一致。这一条 SHALL NOT 写进任何表（现算）。

#### Scenario: 清单里多一条，改到昨天就没了
- **WHEN** 触发时导出 RFI 问题清单，再把项目的提问截止日改到昨天后再导出
- **THEN** 第一次有「调研树（待确认）」那一行，第二次没有（`src/lib/tender-research-tree/__tests__/research-buyer-question-db.isolated.test.ts`）

#### Scenario: 翻译只送没有英文的
- **WHEN** 清单里有两条分析的问题与调研树的那一条
- **THEN** 翻译请求里只有那两条（`research-buyer-question-pure.test.ts`）

### Requirement: 卡片上的显示

调研树读取接口 SHALL 在往期同标一支的视图里给出这一条（问题、英文问题、邮件主题与正文、截止日与来源），不触发或过了截止日时为空。卡片 SHALL 在往期同标一支里显示「直接问采购方」：中文问题、英文邮件草稿（纯文本）、「复制邮件」按钮，并写明「提问有截止日（〈日期〉），过了就不显示这一条」与「采购方的答复通常会以补遗形式发给所有投标人」。

#### Scenario: 卡片
- **WHEN** 读取接口给了这一条
- **THEN** 卡片有问题、邮件草稿、复制按钮与两句说明；认不出截止日时写提示核对（`src/components/tender-intel/__tests__/research-tree-card.test.tsx`）

### Requirement: 不产生任何出站

这一功能 SHALL NOT 建 RFI 邮件记录、SHALL NOT 调用任何发送接口、SHALL NOT 建待批卡、通知或邮件。

#### Scenario: 整库不变
- **WHEN** 触发、读取、导出前后对比整库
- **THEN** 没有新的 RFI 邮件记录、待批卡、通知与邮件（`research-buyer-question-db.isolated.test.ts`）
