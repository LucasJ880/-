# Proposal：树干结论与页面（TREE-5）

TASKFLOW：TREE-5（Phase F（续）— 情报调研树）。任务书 `docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-5」一节，另含判断点 2「确认招标要求时自动起一次」（TREE-2 交接挪到本批）。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

调研树跑完以后，人在页面上看不到它查到了什么、核对成了什么样，也不能发起、重新查一支或剔除一条。本 change 在情报页签加一张「调研树」卡片，给出证据表与由规则拼出来的建议，并补上发起、重新查、剔除与自动起一次的入口。

## What Changes

- 新增情报页签的「调研树」卡片（不新开页签）：左边一支一行（在查 / 查到 N 条 / 没查到 / 被挡 / 到上限 / 无需追查 / 未接通 / 未开启 / 停下了），右边树干结论；点一支看它的交接单（理由、未查到原因、被挡的站）与它的每条记录；卡底显示这棵树用了多少次搜索与读页；等待时显示「正在查…」与上次查询时间；开关关（读取接口 404）时卡片不出现。
- 新增证据表：来源、采购方、年份、数量、合同额、换算单价、口径、可比度、核对状态与原因、出处（只把 http / https 渲染成链接）；每条有「这条不对」（剔除）与「恢复」，调用 TREE-4 的剔除接口；只有能改项目的人看得到按钮。
- 新增建议的纯函数（不调模型）：顶上一句话由规则拼，写「N 条里 M 条已核实」；已核实且口径一致的不少于 3 笔不同的授标时给区间与中位数（用 TREE-4 的区间），不足 3 笔只列事实、不出区间。
- 新增「重新查」：每支一个按钮，建一棵**重查树**（另一条调研 Job，计划只有这一支、受它影响的第二波分支、核对与树干），没重查的支沿用上一棵树的结果；读取接口与卡片把两棵树合起来显示。
- 新增「开始调研」与「停止」：没有树时显示「开始调研」；在查的树可以停止（取消这条调研 Job，不影响一键分析）。
- 新增自动起一次：每个项目第一次批准分析（招标要求已确认）成功后，若开关对该组织开着、项目是招投标项目，自动起一棵调研树（发起方式 `requirements_confirmed`；之后只由人点）；出错不影响批准。
- 改读取接口：加每支的视图（状态、理由、未查到原因、被挡的站、用量、这一支的记录）、树干结论（一句话、区间、未追线索的中文名、待反查的名字）、全树用量、Job 的发起与结束时间、这棵树是不是重查树及它沿用了哪一棵。
- 改调研工具：重查树的分支、核对与树干按 Job 元数据里的「沿用的树」读上一棵树已完成的步骤结果（同组织、同项目），剔除按记录号跨这几棵树生效。

## Out of scope

- 补页（TREE-6）、资料申请草稿（TREE-7）、提问草稿（TREE-8）。
- 不改任务运行时源码（重查树用既有的建 Job 入口与既有的取消函数）、不改一键分析的 9 节点图与其卡片。
- 不改授标权威记录、供应商库、询价、报价；不发任何邮件、不建待批卡。
- 不改数据库结构、不改 `vercel.json`、不加定时任务。
- 不做公司名别名表、不换汇、不跨口径合并；建议不调模型。
- 不改条款员、往期同标员、同类项目员与核对员的判断规则（TREE-3 / TREE-4 的规格不变）。

## Capabilities

### New Capabilities

- `tender/research-view`：调研树在情报页签上的样子——卡片、每支一行、证据表、树干结论的一句话与区间、用量、重新查 / 开始 / 停止 / 剔除的入口、开关关时不出现。

### Modified Capabilities

- `tender/research-tree`：发起接口加「重新查一支」「停止」两个动作与「沿用上一棵树」的重查树计划；批准分析后自动起一次（`requirements_confirmed`）；重查树的分支、核对与树干读上一棵树的结果。
- `tender/research-branches`：读取接口加每支的视图、树干结论、全树用量与重查树的合并显示。
- `tender/research-verify`：剔除按记录号跨重查树与它沿用的树生效；核对一步在重查树里合并上一棵树的记录。

## Impact

- 新增：`src/lib/tender-research-tree/{trunk-view,rerun,auto-start,job-query}.ts`（一句话与卡片状态的纯函数、重查树的沿用表与合并、批准后自动起一次、调研 Job 的查询条件）、`src/components/tender-intel/research-tree-card.tsx`（卡片）、测试 `src/lib/tender-research-tree/__tests__/research-trunk-view-pure.test.ts`、`src/components/tender-intel/__tests__/research-tree-card.test.tsx`、`src/lib/tender-research-tree/__tests__/research-trunk-view-db.isolated.test.ts`，都注册进 `scripts/test-all.sh`（单元测试另进 `scripts/test-ci-unit.sh`）。
- 修改：`src/lib/tender-research-tree/{graph,start,branch-run,verify-run,trunk,view,deps,exclusions,fork-rules}.ts`、`src/components/tender-analysis/research-clauses-card.tsx`（放在情报页签时草稿的去处写「招标要求」页签）、`src/app/api/projects/[id]/research-tree/route.ts`、`src/app/api/projects/[id]/tender-analysis/runs/[runId]/approve/route.ts`（批准成功后自动起一次）、`src/components/project-detail/tabs/intel-tab.tsx`（挂卡片）；守卫测试 `research-tree-pure.test.ts` 里「只有发起接口与发起服务引用 `startResearchTree`」改为也认自动起一次的那个文件，并加「自动起一次只被批准接口引用」；`research-tree-start-db.isolated.test.ts` 里「不认识的 action」从 `cancel`（现在是真的动作）换成 `explode`。
- 文档：`docs/QINGYAN_TREE-5_REPORT.md`、TASKFLOW TREE-5 → `[~]`、`docs/QINGYAN_TREE_HANDOFF.md`。
- 归档顺序：本 change 的 MODIFIED 针对 `tender/research-tree`、`tender/research-branches`、`tender/research-verify`，等 TREE-3、TREE-4 归档后再归档。
