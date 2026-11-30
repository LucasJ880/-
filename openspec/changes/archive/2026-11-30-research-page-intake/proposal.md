# Proposal：一键送页（TREE-6）

TASKFLOW：TREE-6（Phase F（续）— 情报调研树）。任务书 `docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-6」一节与判断点 7「书签小工具加粘贴框；插件以后再说」，「不确定处」第 11 条（书签小工具的做法由实现者选型）。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

登录墙后面的内容、要登录的平台，调研树读不到，也不该替人去读；人自己看到了，却没有办法把那一页交给调研树。本 change 让人把看到的页面（粘贴的文字、截图、PDF，或用书签小工具一键带过来）送进某一支，这一支随即重算，送进来的内容按「人工提供，未复读」核对。

## What Changes

- 新增「我来补一页」：调研树卡片上每一支授标调研的支（往期同标、同类项目、补查、放宽条件）各有一个入口，打开补页框，三种方式任选其一：粘贴网址加页面文字；上传截图并在图旁边抄下要点；上传 PDF（取文字层）。条款一支不收补页（它只读本项目的招标文件），卡片上写明去处。
- 新增书签小工具：卡片上给出一个可以拖进书签栏的链接；在任何网页上点它，打开青砚的补页页面，把当前页的网址、标题与正文（`innerText`）用 `postMessage` 交过去，人选项目与支、看过内容后再提交。正文不进任何网址；小工具不读 cookie、本地存储或表单。
- 新增补页接口（项目写权限、开关关 404）：收下一页 → 正文与文件存进私有文件存储，审计只记提交人、时间、网址、方式、字数与摘要哈希（不记正文）→ 随即为这一支建一棵重查树（TREE-5 的重新查，发起方式 `human_page_intake`；还没有树时建整棵树）；有在查的树时不收（409，补页框里的内容留着）。另有「撤回」一页。
- 改分支：一支开跑时读本项目给这一支的补页（最多 5 页，最新的优先），每一页像刚读到的页一样交给模型提取事实（占这一支的模型次数，不占读页次数、不经读网页层、不进读页缓存）；从补页收下的事实与记录来源记 `manual`，带提交人与时间。补页在没跑的第二波分支上时，这一支照跑。
- 改核对：来源为 `manual` 的记录不重读网址，改在提交的文字里逐字回查；对得上时状态是「人工提供，未复读」（不进区间），网址是官方来源的才可以是「已核实」；补页的记录不给别的记录作印证。截图抄录的记录另标「截图，人工抄录」，证据表里能点开原图。
- 改读取接口与卡片：每支列出它的补页（方式、网址、提交人、时间、字数、是否撤回）；证据表的出处列写「人工提供」与提交人。

## Out of scope

- 浏览器插件（判断点 7：以后再说）；服务端 OCR 与看图模型（截图的数一律由人抄、和原图并排）；PDF 扫描件的文字识别。
- 系统替人登录、保存外站账号或登录状态、读外站 cookie；系统去重读补页的网址。
- 不改读网页层（TREE-1）、不改任务运行时源码、不改一键分析与它的上传入口（`POST /api/projects/[id]/files` 不用）、不建 `ProjectDocument`（免得补页进标书包）。
- 不改数据库结构、不改 `vercel.json`、不加定时任务；不发任何邮件、不建待批卡；不改 `openspec/config.yaml` 的例外二（补页不新增模型请求的口子，分支的 30 次上限照旧）。
- 资料申请草稿（TREE-7）、提问草稿（TREE-8）。

## Capabilities

### New Capabilities

- `tender/research-intake`：人把页面送进调研树——补页框的三种方式、书签小工具与补页页面、补页接口与撤回、存放与审计口径、提交后重算、正文不进网址与日志。

### Modified Capabilities

- `tender/research-tree`：发起调研树的第三条路（补页后重算，发起方式 `human_page_intake`）与发起服务的引用方；有补页的第二波分支照跑；新增「补页在分支里当作刚交来的一页」（来源 `manual`、不占读页、不经读网页层、不进读页缓存）。
- `tender/research-verify`：状态优先级加「人工提供，未复读」；新增「人工提供的记录在提交的文字里核对」（官方网址例外、补页不作印证）。
- `tender/research-view`：新增「我来补一页」与补页框、书签小工具的入口、每支的补页列表与证据表里补页记录的出处。
- `navigation/route-gate`：没有侧栏入口的页面清单加 `/research-intake`（随项目详情放行，当前企业有 active 项目成员关系也放行）。
- 读取接口列出每支的补页写在新能力 `tender/research-intake` 里（`tender/research-branches` 的读取接口条文不变：仍不返回网页正文）。

## Impact

- 新增：`src/lib/tender-research-tree/{intake,intake-store,intake-pure}.ts`（校验与清洗、存放与读取、提交后重算）、`src/app/api/projects/[id]/research-tree/intake/route.ts`（补页与撤回，含上传）、`src/app/(main)/research-intake/page.tsx` 与它的客户端组件（书签小工具打开的补页页面）、`src/components/tender-intel/research-intake-dialog.tsx`（补页框）；测试 `research-intake-pure.test.ts`、`tree6-research-intake-db.isolated.test.ts`、`src/lib/web-reader/__tests__/tree6-research-intake.test.ts`（分支与核对，假依赖）、`research-intake-dialog.test.tsx`，都注册进 `scripts/test-all.sh`（单元测试另进 `scripts/test-ci-unit.sh`）。
- 修改：`src/lib/tender-research-tree/{branch-run,verify,verify-run,verify-prompt,prompt,awards,cursor,fork-rules,types,view,deps,trunk-view,start,flags}.ts`（`prompt.ts` 与 `verify-prompt.ts` 的版本号各加一：不可信块改随机标记、补页的项头注明）、`src/lib/navigation/route-gate-core.ts` 与 `src/lib/navigation/__tests__/route-gate.test.ts`（新页面 `/research-intake` 登记进路由门与页面快照，随项目详情放行）、`src/components/tender-intel/research-tree-card.tsx`、`src/lib/web-reader/types.ts`（只在 `HUMAN_RESEARCH_TRIGGERS` 已有的 `human_page_intake` 上加注释，不改读页逻辑）。
- 改的既有测试：`research-tree-pure.test.ts`（发起服务的引用方加补页文件、补页文件只被补页接口引用、分支提示的块标记带随机串）、`tree2-research-branch.test.ts` 与 `tree3-research-branches.test.ts`（对分支提示不可信块的断言按随机标记写）、`research-tree-card.test.tsx`（「没有内部说法」加「分叉」）、`route-gate.test.ts`（页面快照）。
- 依赖：不加 npm 依赖（PDF 用已有的 unpdf，存放用已有的私有文件存储）。
- 文档：`docs/QINGYAN_TREE-6_REPORT.md`、TASKFLOW TREE-6 → `[~]`、`docs/QINGYAN_TREE_HANDOFF.md`。
- 归档顺序：本 change 的 MODIFIED 针对 TREE-3 / 4 / 5 的规格，**要等 TREE-4（`research-cross-verify`）与 TREE-5（`research-trunk-view`）都归档之后**再归档——`tender/research-verify` 的主规格由 TREE-4 归档产生，现在还不存在（`openspec validate` 的 INFO 就是这一条）。
