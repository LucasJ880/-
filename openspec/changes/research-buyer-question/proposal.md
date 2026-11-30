# Proposal：直接问采购方（TREE-8）

TASKFLOW：TREE-8（Phase F（续）— 情报调研树）。任务书 `docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-8」一节，「不确定处」第 10 条（澄清问题清单怎么存、能不能由系统追加一条；提问截止日取哪个字段）。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

往期同标查不到中标方或金额时，最直接的办法是在提问期里问采购方；现在人得自己想到、自己写。本 change 在这种情况下往现有的 RFI 问题清单里加一条待确认的问题，并给一段可以复制的英文邮件草稿，发不发、怎么发由人按标书规定的提问方式办。

## What Changes

- 新增触发判断（纯函数）：往期同标一支交回了结果、核对不在查，而且这一支自己交回的记录（按记录号认）里「查到了」的（核对是已核实 / 单一来源 / 公司名待确认 / 口径不明；矛盾、未能核对、未核对、被拒、剔除的都当没查到）没有一条「既有中标方又有合同额」的 → 出现这一条问题（第二波的补查与放宽条件找的是同类项目、别家的合同，不算；往期同标没交回结果不问）。
- 新增提问截止日的判断（纯函数，多伦多日期）：项目的提问截止日（项目字段；只填了日期、存成 UTC 零点的按那个日期算；没填时取分析出的提问截止日里能认出的 `YYYY-MM-DD`）已过（今天晚于那一天）→ 这一条不出现；认不出截止日 → 照常出现并写「没认出截止日，这一条会一直显示，请按标书核对」。
- 新增问题与邮件草稿（固定模板，不调模型）：中文问题「上一期同类合同的中标方、合同额与合同期是否可以提供？」与英文问题；英文邮件草稿（主题与正文，带像编号的招标编号；项目名不含中文时带项目名；以「Thank you.」「Kind regards,」结尾），收件人留空。
- RFI 问题清单导出（`generate-docs.ts` 的 owner_clarification；`rfi-export.ts` 只多一个来源类型与来源列写法，建清单与翻译不改）：开关开着且触发、没过截止日时，备忘录与分析最多 19 条，翻译之后在最后追加这一条（来源写「调研树（固定模板，请确认要不要问）」，英文用模板、不送去翻译）；开关关或不触发时导出与今天逐字一致。对任务书 Impact「导出不改」的解释见 design D4（待 Evan 确认）。
- 改读取接口与卡片：往期同标一支的视图带上这条问题、邮件草稿、招标编号与截止日；往期同标那一行旁写「· 可问采购方」，卡片网格下方通栏显示「直接问采购方（往期同标）」：问题、英文问题与「复制英文问题」、英文邮件草稿与「复制邮件」，并写明——提问有截止日，过了就不显示这一条；采购方的答复通常以补遗形式发给所有投标人；这一条不在分析的澄清问题与 AI 推荐里。

## Out of scope

- 不发送任何东西：不建 `ProjectQuestion`、不调它的发送接口、不建待批卡、不发邮件；不新增对外发送的通道。
- 不写 `TenderClarificationQuestion` 表、不改分析结果里的澄清问题（这两处重新分析时会整批重写）；不改 RFI 对话框「AI 推荐的澄清问题」的来源。
- 不改数据库结构、不改 `vercel.json`、不加定时任务；问题与邮件不调模型。
- 补页（TREE-6）、资料申请草稿（TREE-7）。

## Capabilities

### New Capabilities

- `tender/research-buyer-question`：调研树查不到往期中标方或金额时直接问采购方——触发条件、提问截止日、问题与英文邮件草稿的模板、RFI 问题清单里的那一条、卡片上的显示与复制；不产生任何出站。

### Modified Capabilities

- 无（RFI 问题清单此前没有规格；读取接口的新字段写在新能力里）。

## Impact

- 新增：`src/lib/tender-research-tree/buyer-question.ts`（触发、截止日、模板）、`buyer-question-read.ts`（只读取数）、`src/components/tender-intel/research-buyer-question.tsx`（卡片那一块）与测试 `research-buyer-question-pure.test.ts`、`research-buyer-question-db.isolated.test.ts`，注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。
- 修改：`src/lib/projects/generate/rfi-export.ts`（只多来源类型 `research` 与来源列写法）、`src/lib/projects/generate/generate-docs.ts`（owner_clarification 取调研树的那一条）、`src/lib/tender-research-tree/view.ts`、`src/components/tender-intel/research-tree-card.tsx` 及其测试。
- 文档：`docs/QINGYAN_TREE-8_REPORT.md`、TASKFLOW TREE-8 → `[~]`、`docs/QINGYAN_TREE_HANDOFF.md`。
- 归档顺序：新能力，不依赖别的 change 的归档；排在 TREE-5 之后合并。
