# Proposal：查不到金额就去申请公开（TREE-7）

TASKFLOW：TREE-7（Phase F（续）— 情报调研树）。任务书 `docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-7」一节，「不确定处」第 9 条（PROC-1 是否就绪、从项目带参数建草稿有没有现成入口）。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

往期同标常常只查得到中标方、查不到金额，或者确知有上一期合同却查不到结果；这时最可靠的路是向采购方申请公开记录，而现有的申请流程（PROC-1）要人从头填。本 change 在这一支上给一个「起草资料申请」，带着已知的采购方、编号与年份建一张申请卡草稿，提交仍由人按 PROC-1 的规矩办。

## What Changes

- 新增触发判断（纯函数）：往期同标与补查两支里，没被剔除、没被拒的记录中有「有中标方、没有合同额」的，或「有上一期招标 / 合同编号、既没有中标方也没有合同额」的，这一支出现「起草资料申请」。
- 新增预填（纯函数）：采购方取本项目的采购方（没有再取记录里的），编号取触发记录的合同编号与上一期招标编号（去重、最多 5 个），起止日期取触发记录的年份范围（`YYYY-01-01` ～ `YYYY-12-31`；没有年份就不填，留给 PROC-1 的方括号），辖区按记录来源与网址推断（联邦数据与联邦政府网址 → 联邦；省政府网址 → 那个省；其余按项目所在地的省份；认不出 → 「其它」并在缺口里写明），标题用项目名，用途句写「核对往期同类合同的中标金额（来自调研树）」。
- 新增接口 `POST /api/projects/<id>/research-tree/records-request`：项目写权限、开关、PROC-1 的就绪开关与组织成员身份都过了，才用 PROC-1 既有的建草稿服务建一张草稿（同一棵树同一支只建一张，重复点返回已建的那张），返回草稿号与申请卡的地址；卡片随即跳过去。
- 改读取接口与卡片：触发时这一支的视图带上预填内容与「起草资料申请」；PROC-1 没就绪、开关关或只能看的人不出现按钮；已建过的显示「已起草，去看申请卡」。

## Out of scope

- 不改 PROC-1 的模板、状态、就绪闸、提交与交接流程（`src/lib/procurement-records/**` 一行不改），不代交、不代付、不发邮件。
- 不新建 PROC-1 的合同（`ProcurementInstrument`）、不把调研树的记录写进授标权威记录。
- 不改数据库结构、不改 `vercel.json`、不加定时任务；不新增模型调用。
- 补页（TREE-6）、提问草稿（TREE-8）。

## Capabilities

### New Capabilities

- `tender/research-records-request`：调研树查不到金额时起草资料申请——触发条件、预填规则、建草稿的动作与它的守卫、只建一张、卡片上的入口与去处。

### Modified Capabilities

- 无（新接口与读取接口的新字段写在新能力里；发起接口的动作清单不变，`tender/research-tree` 与 `tender/research-branches` 已有条文不变）。

## Impact

- 新增：`src/lib/tender-research-tree/records-request.ts`（触发、预填、建草稿的调用）与测试 `research-records-request-pure.test.ts`、`research-records-request-db.isolated.test.ts`，注册进 `scripts/test-all.sh`（纯函数另进 `scripts/test-ci-unit.sh`）。
- 新增接口：`src/app/api/projects/[id]/research-tree/records-request/route.ts`。
- 修改：`src/lib/tender-research-tree/view.ts`（每支的预填与是否已建）、`src/components/tender-intel/research-tree-card.tsx`（按钮与跳转）及其测试。
- 只调用、不改：`src/lib/procurement-records/requests.ts` 的 `createRequestDraft`、`flags.ts` 的就绪判断、`access.ts` 的组织角色判断。
- 文档：`docs/QINGYAN_TREE-7_REPORT.md`、TASKFLOW TREE-7 → `[~]`、`docs/QINGYAN_TREE_HANDOFF.md`。
- 归档顺序：新能力，不依赖别的 change 的归档；排在 TREE-5 之后合并。
