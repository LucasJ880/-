# TREE-4 报告 — 交叉验证（`research-cross-verify`）

PR：（开 PR 后填）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-4」（Evan 2026-11-22）。四件套：`openspec/changes/research-cross-verify/`（新能力 `tender/research-verify` 13 条 Requirement；改 `tender/research-tree` 5 条、`tender/research-branches` 1 条）。交接：`docs/QINGYAN_TREE_HANDOFF.md`。

## 1. 做了什么

- **第 7 步「核对」**（`research_verify`，在第二波之后、树干之前，依赖五支；树干依赖五支与核对；共 7 步，≤ 8）。仍由 `tender_research_branch` 执行，按步骤键分派到核对员（`verify-run.ts`）；不占「每棵树几支」。在途的 6 步旧 Job 照旧跑完，读取时记录都是「未核对」、不出区间。
- **规则 ①**：核对项只取每条授标记录的记录号、来源、网址、合同编号与中标方 / 合同额 / 数量 / 采购方 / 年份的值（按记录号去重，最多 30 条，能算单价的排前）；子代理的摘录、搜索词、历史、建议与理由都不给。
- **规则 ②**：网页记录按网址去重，另开分支键 `research_verify` 经 TREE-1 读页层重读（每棵树最多 12 次，只放行这些记录的网址，网址里有本项目内部数字不读；跳到别的站不收）；代码判逐字（`verifyEvidence` / `numbersIn`），任一项找不到 → **被拒**（写明哪一项）；读不到 / 被挡 / 到上限 / 换站 → **未能核对**。读到的正文不存，游标只存结果与找到处前后 ≤200 字的原文段。联邦数据记录按合同编号重查（每棵树最多 5 次，过外发闸、先记游标、有超时），同编号中标方同名、合同额差 ≤1 分才通过。
- **规则 ③④**：两个不同可注册域名、同一笔授标的记录互证，或官方来源（联邦数据；固定名单里的联邦 / 省 / 地区政府域名与美国 .gov / .mil，组织设置不能加）；否则 **单一来源**。中标方按 `compareCompanyNames` 三档：同名才算；「建议同一实体」→ **公司名待确认**（写出两个名字）；不做相似度。
- **规则 ⑤⑥**：没有口径标签 → **口径不明**；同一笔授标金额或数量对不上 → 两条都 **矛盾**、互相列出、不取平均。一条记录一个状态（人工剔除 > 被拒 > 未能核对 > 矛盾 > 公司名待确认 > 单一来源 > 口径不明 > 已核实），原因成立的都列。只有已核实进建议区间（`range.ts`：按币种与口径分组、≥3 条、中位数十进制精确到分、不换汇）。
- **核对员的一次模型请求**（config 例外二已登记的那一次）：重读通过的各项（字段 + 值 + 网址 + 原文段，全在不可信块里）一次交给模型，答案只有 支持 / 不支持 / 看不出；不支持 → 被拒，看不出或漏答 → 未能核对；模型不能往上调。请求失败 / 格式不对 → 重读通过的一律未能核对。先记游标后请求、结论记进游标，续跑不再请求；剩余时间不够就先让出。
- **规则 ⑦**：分支与条款员的每次模型请求在游标里记实际用的模型，交接单用量加 `models`。核对员按模型策略在主、备里取第一个查找没用过的（`chooseVerifierModel`），钉住它，失败不换到别的模型；主备相同、两个都用过或查找没记模型 → 用主模型，交单写明「未能换模型」；是否换成看实际用的模型。
- **规则 ⑧**：发起接口加 `exclude_record` / `restore_record`（第一步写权限守卫，开关关 404，Job 必须是本项目的调研 Job、记录号必须在这棵树里，否则 404「没有这条记录」）；每次改变写一行审计 `research.record_excluded` / `research.record_restored`（记录号、清洗过的 ≤200 字原因，记在操作人名下，咨询锁串行），同状态不写。剔除即刻生效：读取接口按审计行重算状态（被剔除的不再给别的记录作印证）与区间，不改步骤结果与情报室。
- **读取接口** `GET` 加 `verify`：在查 / 停下了 / 查完（每条记录的显示字段、状态、原因、是否剔除、矛盾对象，按币种与口径的建议区间、核对用的模型）；来源网址只给 http / https；金额与单价对项目读者可见（与授标历史一致）；不给正文与我方成本。
- **树干摘要**：每支加 `verifiedCount`（核对时已核实的条数），整树加 `verify`（状态、已核实 / 总条数、是否换了模型、用量；全树用量算进去）；仍不放金额、网址与原因句。

## 2. 改了哪些文件

- 新增：`src/lib/tender-research-tree/{official-sources,verify,verify-prompt,verify-run,range,exclusions}.ts`；测试 `src/lib/tender-research-tree/__tests__/{research-verify-pure.test.ts, research-verify-db.isolated.test.ts}`、`src/lib/web-reader/__tests__/tree4-research-verify.test.ts`。
- 修改：`src/lib/tender-research-tree/{types,limits,fork-rules,graph,cursor,deps,results,branch-run,clauses-run,trunk,view}.ts`、`src/app/api/projects/[id]/research-tree/route.ts`（POST 两个动作、GET 加核对视图）、`scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（只新增注册）。
- 修改的 TREE-2 / TREE-3 测试（逐条见 §6）：`research-tree-pure.test.ts`、`research-tree-start-db.isolated.test.ts`、`tree2-research-branch.test.ts`、`tree2-research-tree-job-db.isolated.test.ts`、`tree3-research-branches.test.ts`。
- 没动：`prisma/**`、`vercel.json`、任务运行时源码、模型策略（`src/lib/ai/model-policy/**`，只调用 `resolveTenderModelPolicy` 与 `createTenderCompletion`）、`tender-workforce/tools.ts`、TREE-1 读页层、`openspec/config.yaml`、`company-identity.ts`、`inbound-contract.ts`。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-verify-pure.test.ts` | 官方名单与可注册域名、核对项只取值与网址、逐字（被拒写明哪一项、数的写法）、联邦数据行比对、印证（两个域名 / 官方 / 同域名不算 / 不是同一笔不算）、公司名三档、口径不明、矛盾、状态优先级与原因并列、模型只往下调、区间验收合成数 21 / 23 / 25 与只剩两条、剔除（最新一行、同一时刻按顺序、原因清洗、被剔除的不再印证） | 41 |
| `tree4-research-verify.test.ts` | 一次完整核对（两域名互证、官方一条、数字不在页上被拒、登录页未能核对、联邦数据合同额差 1 000 被拒、每个网址读一次、一次模型请求、提示里没有子代理的摘录历史建议、外来文字只在不可信块里、被拒的不交给模型、游标不存正文、读页审计在 `research_verify` 名下、区间与剔除重算、树干摘要）；模型不支持 / 多答 / 失败 / 格式不对 / 漏答；换模型（主备相同、实际用的是查找用过的、生产调用器选备用 / 主 / 两个都用过、失败不换回）；换站、内部数字、12 次上限、联邦数据出错 / 对得上；续跑（重读中断不再读、请求过不再请求、结论记下后原样交回、时间不够先让出）；没有记录、开关关零动作 | 52 |
| `research-verify-db.isolated.test.ts` | 隔离库：七步计划落库、在查、四条已核实与区间 21–27、读者看得到金额单价可比度、不给我方成本；剔除的守卫（读者 403、非成员、开关关 404 且没有审计行、开关关 + 非成员）、缺记录号 400、动作写错 400、记录号不在树里 404、别的项目 404；剔除一行审计记在操作人名下、原因清洗、同状态不写、整库只多审计、不改步骤结果与情报室、即刻重算区间 21–25；恢复与再恢复；开关关读取 404；旧单「未核对」与旧单剔除 | 30 |

TREE-2 / TREE-3 的测试在 7 步下照旧全过（纯函数 160、分支循环 87、发起接口 DB 25、整棵树 DB 40、TREE-3 纯函数 179、三个子代理 63、TREE-3 DB 15）。

## 4. 门禁

（变基到含 TREE-2、TREE-3 与其归档的 main 之后，在干净 worktree、新建空库上跑；结果补在这里。）

## 5. 多维审查

（八个维度子 agent 的意见与去向补在这里。）

挑错交叉验证：（变基后进行，结果补在这里。）

## 6. 对 TREE-2 / TREE-3 测试的修改（逐条）

- `research-tree-pure.test.ts`：「六步、顺序固定」改成七步（树干前加 `research_verify`）；「分支用分支工具」改成前六步用分支工具、第七步树干；依赖表加一行「核对依赖五支」，树干依赖改成五支 + 核对。
- `research-tree-start-db.isolated.test.ts`：落库的计划从六步改成七步（含 `research_verify`）。
- `tree2-research-tree-job-db.isolated.test.ts`：七步都完成；注入假的核对员模型调用器（测试里不发真实请求）；全树模型用量 9 → 10（多核对一次）；读页审计 3 → 3 + 核对员重读的次数；另加核对一步交单、只请求一次、提示里网页原文只在不可信块里、树干摘要有核对一步。
- `tree2-research-branch.test.ts`、`tree3-research-branches.test.ts`：只新增断言（用量里列出用过的模型、决定行记下模型），原有断言不变。

## 7. 没验证到的地方

- 真实网站、真实模型、真实联邦数据接口都没碰过；核对员重读真实授标页时的命中率（同页多笔授标、表格排版、PDF 授标通知读不了）**未核实**。
- 可注册域名是近似（最后两段，二级政府段取三段）：同一单位的两个主域名会被当成两个来源，托管平台上不同单位的子域会被当成同一来源（少认）。
- 官方名单只有联邦、省与美国联邦政府域名；市政授标要两个域名才算印证，**多数会是「单一来源」**，区间可能常常不出。
- 联邦数据按合同编号全文检索能否精确命中那一行（数据集的检索行为）**未核实**；查不到会记「被拒」（没有这个合同编号）——偏保守。
- 核对员一棵树最多一次模型请求，物理上最多约 4 次网络请求（结构化重试 2 次 × Astra 同模型重试 1 次，不换模型）；与条款员同一口径，待 Evan 确认。
- 剔除后情报室摘要里的「已核实条数」不变（只记核对当时）；以读取接口为准。TREE-5 的页面显示时用读取接口。
- 页面（证据表、「这条不对」按钮）在 TREE-5；本 change 只有接口。

## 8. 回退办法

revert 本 PR（无迁移）。核对一步、读取接口的核对视图与剔除动作一起去掉；在途的 7 步 Job 的核对一步会以「计划里没有这一支」失败——先关开关、等在途的跑完再 revert。剔除的审计行留着无害。
