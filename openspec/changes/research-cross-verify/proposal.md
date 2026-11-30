# Proposal：交叉验证（TREE-4）

TASKFLOW：TREE-4（Phase F（续）— 情报调研树）。任务书 `docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-4」一节（Evan 2026-11-22 拍板第 4 项「必须有交叉验证，没过核对的不进建议」）。不触碰 muse-bridge，无受影响的 Muse 意图（只复用 `muse-bridge/contract.ts` 的出站敏感词判断函数，不改它）。

## Why

TREE-3 交回的授标记录只核对了「逐字在子代理读到的那一页上」，网页自己写的一句话、模型挑错了的数都可能进来。本 change 加一个与查找分开的核对步骤，按任务书八条规则给每条记录一个核对状态，只有「已核实」的才能进 TREE-5 的建议区间。

## What Changes

- 新增第 7 步「核对」（`research_verify`）：在第二波之后、树干之前，依赖五支，由同一个调研工具执行；树干依赖它。
- 新增核对员：输入只有每条记录的「待核的值 + 网址」，不带子代理的推理与交接单的其它文字（规则 ①）。
- 新增重读：网页记录用 TREE-1 读页层另开一个分支键重读（不受「同一网址一棵树只请求一次」的拒读），金额、数量、公司名照 `tender-rfq/inbound-contract.ts` 的 `verifyEvidence` / `numbersIn` 那一套在读到的文字里逐字找（更严：数要是页上完整的一个数，名字前后不挨字母数字），找不到 → 被拒；联邦数据记录按合同编号重新查数据接口，由代码按字段比对（规则 ②）。读不到（被挡、打不开、额度用完）→ 未能核对。
- 新增来源规则：中标方、合同额、数量要两个不同域名的来源互相印证，或一个官方来源（固定的政府域名单与联邦合同公开数据）；否则单一来源（规则 ③）。
- 新增公司名三档：同名自动认；「建议同一实体」进待确认；不做相似度（规则 ④）。
- 新增口径规则：口径不明 → 口径不明（规则 ⑤）。
- 新增矛盾：同一笔授标（同一年、合同编号相同或中标方同名）的记录金额或数量互相对不上 → 并排标「矛盾」，都不进区间、不取平均（规则 ⑥）。
- 新增核对员的一次模型请求（每棵树一次，config 例外二已登记）：只对重读通过的网页记录判断「读到的文字是否支持这个值」（每项单独的不可信块、随机项号），只能把结果往下调（支持以外一律不算已核实），不能把代码判的被拒改回来；联邦数据记录由代码比对，不交给模型。
- 新增换模型：查找各支用了哪个模型记进游标；核对员用另一个（查找用主模型 → 核对用备用模型，反之亦然）；两者相同或换不了时在结果里写明「未能换模型」（规则 ⑦）。
- 新增人工剔除：`POST /api/projects/[id]/research-tree` 加 `action: "exclude_record"` / `"restore_record"`（第一步项目写权限守卫，记审计 `research.record_excluded` / `research.record_restored`）；剔除即刻生效、读取时重算（规则 ⑧）。
- 新增建议区间纯函数：只用「已核实、没被剔除、口径一致、同币种」的记录算单价的最小、最大与中位数；同一笔授标的几个来源只算一笔，不足 3 笔不出区间（TREE-5 显示）。
- 改读取接口：返回每条记录的核对状态与原因、剔除标记、按币种的建议区间。
- 改树干摘要：每支「N 条里 M 条已核实」，核对一步的状态与是否换了模型（不放金额与网址）。

## Out of scope

- 证据表、建议区间的页面、调研树卡片、「重新查」与「这条不对」的按钮（TREE-5；本 change 只给接口）；补页（TREE-6）；资料申请、澄清问题（TREE-7、TREE-8）。
- 不改 TREE-1 的读页层与守卫测试；不改 `tender-rfq/inbound-contract.ts`、`company-identity.ts`、`canadabuys.ts`、模型策略（`ai/model-policy/**`）。
- 不做公司名相似度；不自动合并别名；不写别名决定（`tender-import-leads` 的别名表不动）。
- 不换汇；不把出厂价与中标价混算；模型不写结论里的数字。
- 不改数据库结构、不改任务运行时源码、不改 `vercel.json`、不改一键分析的 9 节点图。
- 不发任何对外邮件、不建待批卡、不改报价、不写供应商库、不写授标权威记录。

## Capabilities

### New Capabilities

- `tender/research-verify`：调研树的核对步骤——八条规则各怎么判、状态有哪些、重读与重查、换模型、人工剔除与重算、建议区间。

### Modified Capabilities

- `tender/research-tree`：图由六步变七步；交接单记查找用的模型；树干摘要加核对结果；发起接口加剔除与恢复两个动作；「同一网址一棵树只请求一次」只管分支之间（核对一步另开分支键重读）；调研游标审计加核对的三种行。
- `tender/research-branches`：读取接口加核对视图（每条记录的核对状态、原因、剔除信息与建议区间）。

## Impact

- 新增：`src/lib/tender-research-tree/{verify.ts, verify-prompt.ts, verify-run.ts, official-sources.ts, range.ts, exclusions.ts}`（八条规则纯函数、核对员的提示词与答案、核对一步的执行、官方来源名单、建议区间、剔除的审计与生效）；测试 `src/lib/tender-research-tree/__tests__/research-verify-pure.test.ts`、`src/lib/web-reader/__tests__/tree4-research-verify.test.ts`、`src/lib/tender-research-tree/__tests__/research-verify-db.isolated.test.ts`，都注册进 `scripts/test-all.sh`（单元测试另进 `scripts/test-ci-unit.sh`）。
- 修改：`src/lib/tender-research-tree/{graph.ts, fork-rules.ts, types.ts, limits.ts, cursor.ts, deps.ts, branch-run.ts, clauses-run.ts, trunk.ts, view.ts}`、`src/app/api/projects/[id]/research-tree/route.ts`；TREE-2 / TREE-3 测试里写死「六步」的断言。
- 文档：`docs/QINGYAN_TREE-4_REPORT.md`、`docs/QINGYAN_TREE_HANDOFF.md`、`docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 状态列。
- 零 schema、零依赖、零出站发送；新增模型调用只有核对员每棵树一次（config 第 7 条例外二已登记）；新增外部请求只有核对的重读与联邦数据重查（计入核对一步自己的额度）。
