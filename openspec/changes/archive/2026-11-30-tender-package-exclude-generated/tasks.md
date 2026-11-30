# Tasks：系统生成的文件不进招标文件包（FIX-19）

开工前提（缺一不开工）：
- 把 main 合入本分支再开工（2026-11-30 合入 main `6caa3a99`，没有冲突；含 FIX-13 #546、FIX-17、FIX-21 及之后的合并），对合入后的代码核对四件套引用的每个行号，对不上的以代码为准改四件套。写完后 main 又前进到 `a0b13e53`（FIX-20、CHAIN-2e、TREE-4），再合入一次（没有冲突），行号按它更正，相关测试与门禁重跑（报告 §5.5）。
- 开工前先跑一遍将要触碰模块的已注册测试，记下基线通过数：`package-ready` 15、`package-coverage` 62、`package-fingerprint` 28、`obs-p4-page-limit` 13、`input-completeness` 12、`memo-v2` 16、`files-route-guard` 17、`project-routes-guard` 98、`t1b-integration`（隔离库）40，全部 0 失败。

合并前提：
- 生产只读核对（`docs/acceptance/fix-19/prod-check.sql`）**不是合并前提**（协调会话 2026-11-29 按推荐定，Lucas 授权）：判定已把第 2 条查的那类行写成旧数据兜底（design D1）。四条都在合并部署后跑一次（design「生产只读核对」）。

## 1. 测试先行

- [x] 1.1 先写测试，再改代码。
  - 新建 `src/lib/files/__tests__/document-source.test.ts`：内容为 design D8 的真值表（含旧数据兜底）、标签、写入端与读取端接线断言。同一步注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。
  - 新建 `src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts`，四组夹具按 D8 的表（12-3 复现、旧数据兜底、只有系统文件、旧分析的标签与过期）。注册进 `scripts/test-all.sh`，写法同 `requirement-batch-confirm-db.isolated.test.ts`，没有隔离库时跳过。本地存储目录指到本测试独有的临时目录，结束时删掉。
  - `package-ready.test.ts`、`package-coverage.test.ts`、`input-completeness.test.ts` 补 D8 列的用例（含旧数据兜底）。
  - `t1b-integration.test.ts` 的改动见 5.1（同一步写好）。
  - verify（在只有这些测试、没有改动的代码上运行，输出存进报告 §3）：
    - `document-source.test.ts`：模块不存在，退出码 1。
    - `package-ready.test.ts`：16 过 5 失败（4 条 FIX-19 新用例；另 1 条「缺 hash 但可回填 → 就绪」是字段改名 `hasBlob` → `blobUrl` 引起，旧代码读不到 `hasBlob`）。
    - `package-coverage.test.ts`：64 过 1 失败（兜底计入「上传」；混合来源一组在旧代码上也过，因为旧代码本来就不计系统来源）。
    - `input-completeness.test.ts`：前 11 项过，第一组 FIX-19 用例（「同在时判完整」）失败即停：实测「不完整，相关文档 4 份中仅 3 份纳入分析」。
    - 隔离库测试：4 过 22 失败，包括生成文件与报价导入进了包、6 份被判为主文件的歧义提示、无指纹的生成文件被补写了指纹、带「缺指纹即失败」时外部链接抛「缺少内容指纹」、就绪为 `DOCUMENT_PROCESSING`、旧分析里生成简报标「主文件」、执行摘要不显示过期。
    - `t1b-integration.test.ts`：40 过 3 失败（三条 FIX-19 断言：清单 3 份、canonical run 3 份、旧流程入队 3 份）。
  - verify：`bash scripts/check-test-registry.sh` 输出 `OK 测试注册校验通过`。

## 2. 共享判定与选包

- [x] 2.1 新建 `src/lib/files/document-source.ts`，导出 `USER_UPLOAD_SOURCE` 与 `isTenderPackageDocument`（D1、D2）。
  - `src/app/api/projects/[id]/files/route.ts:172` 改写常量。
  - `src/lib/tender-auto-analysis/package.ts` 的查询多选 `source`、`url`，循环里第一步按判定 `continue`，放在补写指纹之前（D3）。
  - `src/lib/tender-auto-analysis/package-ready.ts`：`ReadinessRow` 的 `hasBlob` 换成必填的 `source`、`blobUrl`、`url`，取数时带上，候选先按判定过滤。
  - verify：`package-ready.test.ts` 21 过 0 失败；`package-fingerprint.test.ts` 28 过；`obs-p4-page-limit.test.ts` 13 过（源码探针照旧匹配）。
  - verify：`npx tsx src/lib/files/__tests__/document-source.test.ts` 在 4.1 做完后 53 过 0 失败。

## 3. 统一其它读取处

- [x] 3.1 改读取处（D4、D5）：
  - `package-coverage.ts:76-77`：改为 `isTenderPackageDocument({ source: r.source ?? USER_UPLOAD_SOURCE, … })`，取数多选 `blobUrl`、`url`。
  - `src/lib/tender-understanding/package-input.ts`：
    - 去掉 `SYSTEM_SOURCES`（`:276`），判定不认的一律排除，原因沿用 `SYSTEM_GENERATED`（`:530-532`）。
    - 完整性判定的相关文档（`:650`）与补遗（`:654-659`）都去掉排除原因为 `SYSTEM_GENERATED` 的项；总文件数与排除数不变。
  - `src/lib/tender-understanding/load-package.ts`：多选 `blobUrl`、`url`，带进清单行。
  - `src/lib/files/intelligence-extractor.ts:171-180`：先取候选按判定过滤、再取前 10 份。
  - `src/lib/tender-analyst-memo/v2/pipeline.ts:37`：多选四列，按判定过滤后再取页面。
  - `src/lib/tender-auto-analysis/reply-resolution.ts:97`：改用常量。
  - verify：`package-coverage.test.ts` 65 过 0 失败（含 FIX-13 的全部用例）；`input-completeness.test.ts` 16 过；`memo-v2.test.ts` 16 过；`document-source.test.ts` 的读取端接线断言全过。

## 4. 旧分析的标签

- [x] 4.1 `route.ts:122-140` 的角色标签挪进 `src/lib/tender-auto-analysis/display-labels.ts`，成为入参为（角色、来源四列）的纯函数 `packageDocumentRoleLabel`，文案常量 `NOT_TENDER_PACKAGE_ROLE_LABEL`（D7）。
  - `src/app/api/projects/[id]/tender-analysis/runs/[runId]/route.ts`：文档查询（`:57-63`）多选 `document` 的来源四列，响应的 `documents`（`:182-188`）只换标签值，不加键。
  - verify：`document-source.test.ts` 53 过；隔离库测试第 4 组经真实路由处理函数断言新标签、角色值不变、每项恰好五个键。
  - verify：`NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` 退出码 0。
  - verify：FIX-17 `files-route-guard.test.ts` 17 过、FIX-21 `project-routes-guard.test.ts` 98 过。

## 5. 隔离库端到端

- [x] 5.1 改 `src/lib/tender-workforce/__tests__/t1b-integration.test.ts`：
  - 夹具 `:97-120` 的两份文件补 `source: "upload"`（不补也会被兜底纳入，补上是为了不靠兜底）。
  - 在同一个建项辅助函数里再加一份 `source: "generated"`、有指纹、有页面、存储在 `generated/` 下的「China Supplier Sourcing Brief v1」。
  - 断言：workforce 校验输入这一步的清单 `documents.length` 为 2、清单里没有它；canonical run 的文件 2 份；T1B-14 旧流程新项目入队结果文件数为 2、没有它。
  - 不加分类歧义的断言（D8）。
  - verify：隔离库上 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-workforce/__tests__/t1b-integration.test.ts` 43 过 0 失败。
  - verify：`package-source-db.isolated.test.ts` 26 过 0 失败。
  - verify：12-3 复现由隔离库测试第 1 组覆盖（同一组选包、入队、指纹、覆盖函数，经真实路由读分析详情）；本机没有可登录的前端会话与 PDF 渲染环境，没有截图（报告「没做的」）。

## 6. 验收

- [x] 6.1 全部门禁。verify：
  - `npm test` 764/774 通过、10 失败，与既有失败清单逐条相同，无新增（报告 §5.4）。
  - CI 环境变量下 `npm run test:ci` 末行 `CI unit subset PASS`。
  - `npm run lint:baseline` PASS（无新增 error fingerprint）；改动的 18 个文件 `npx eslint` 无输出。
  - `bash scripts/test-runtime-architecture.sh` PASS（9 过）。
  - `bash scripts/check-test-registry.sh` OK。
  - `npx openspec validate tender-package-exclude-generated --strict` valid；`npx openspec validate --specs --strict` 168 过（合入 `a0b13e53` 后）。
  - 归档演练：仓库副本里 `openspec archive tender-package-exclude-generated --yes` 建出 `tender/analysis-package-inputs`（9 条，带 Purpose），之后 `openspec validate --specs --strict` 169 过 0 失败（合入 `a0b13e53` 后）。
  - 合入 `a0b13e53` 后重跑相关测试、typecheck、CI 子集与门禁，全过（报告 §5.5）。
  - 多维审查修订（合入 `75445b29` 后，报告 §5.6 与 §12）：新测试与新用例先在改前代码上确认会失败；I01 / I02 / I04 / M01 / M02 / C04 / A05 / P15 / P06b 九个变异在副本里都被抓住；相关测试、FIX-17 / FIX-21 守卫、FIX-20 隔离库测试、`research-branches-db`、typecheck、`lint:baseline`、测试注册、runtime-architecture、`validate --strict`、归档演练、CI 子集（`CI unit subset PASS`）与全量（重建的新库 `qy_full_fix19`：773/783 通过，10 项失败与基线逐条相同）重跑。
  - `git diff origin/main -- prisma/ package.json package-lock.json vercel.json openspec/config.yaml openspec/specs .claude/launch.json` 为空（`origin/main` = `a0b13e53`）。
  - 挑错复核第二轮修订（协调会话合入 main `8566742c` 后的快照 `04c5a44b`，报告 §5.7、§12.7）：新用例先在快照上确认会失败；SQ1 变异被新夹具抓住；`typecheck`、`validate --strict` / `--specs --strict`（172）、归档演练（173）、测试注册、相关测试、CI 子集与全量重跑。

## 7. 报告与 TASKFLOW

- [x] 7.1 写 `docs/QINGYAN_FIX-19_REPORT.md`，内容包括：
  - 起因与选包链路（文件:行号）
  - 六个写入入口的来源值、存储目录与历史核对表
  - 口径（白名单 + 旧数据兜底）为什么这样定
  - 改前与改后的测试输出，包括 agent 技能完整性判定前后对照
  - 「没有开关，合并即在生产生效」：零 schema、不加开关，部署后所有入口立刻只认招标文件包的文件；要撤回只能 revert。
  - 「合并后要人做的事」：
    - 部署后跑 `docs/acceptance/fix-19/prod-check.sql` 四条（只读）。跑的人要有生产只读权限。第 1、2 条核对来源值与被兜底纳入的旧行，第 2 条不为 0 交项目负责人逐行核对；第 3 条拿受影响项目名单，12-3 应在名单里，不在时按 design D6 恢复步骤第 1 条单独查它较早那份待审分析。
    - 点之前，先在「招标要求」页签记下旧分析上已确认的要求和已标的五态（截图或抄下）：重新分析之后它们要人重做，合规记忆的候选排除本项目（`bid-fit/route.ts:71`、`:197`），带不回来（D6 恢复步骤第 4 条）。
    - 按 D6 逐个点「重新分析」：一键分析组织点「AI 数字员工 · 投标分析」卡片上的「重新分析」；旧流程组织点分析面板的「重新分析当前投标文件包」；不等自动入队（会撞唯一键，见后续 4）。点的人要能进该项目、有发起分析的权限，每个项目谁点由 Lucas 定。
    - 12-3 先在「项目文件」抽屉重新解析附录 B（FIX-13），再重新分析。
    - 点完在分析面板核对「上传 N · 纳入分析 N」、文件列表里没有生成文件。新的一份出来后，按记下的逐条重标要求确认与矩阵五态；从生成文件抽出的要求新的一份里不再有，不用重标。
  - 「没做的」：下面登记的 8 条后续任务，各一句
  - 「生成文件不要再上传」的使用提示
  - 多维审查结论（留空，开 PR 前由多维审查填）

  同时更新 TASKFLOW 状态列：在 `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md`「Phase F（续）— 情报串联」表末尾新增 FIX-19 一行，状态 `[~]`。同时登记 8 条后续任务，各一行，编号写「待定」，状态 `[ ]`：
    1. 只有生成文件时，网页「下一步」与分析入口说法互相矛盾（`src/lib/tender-next-step/service.ts:78-79`、`web-next-step.ts:248-263`）；改用共享判定，要对 `tender/web-next-step` 写 MODIFIED。
    2. 投标工作区按项目全部文件数判「有招标文件」（`src/lib/tender-bid-workspace/store.ts:42`、`workspace-view.ts:82`）；改用共享判定，要对 `tender/bid-workspace` 写 MODIFIED。
    3. 文件抽屉按来源分组（`src/components/project-files/project-file-manager.tsx:374-377,611,643,663`），兜底纳入的旧上传归「上传」。
    4. 指纹回到旧值时旧流程自动入队撞唯一键、建不出那一轮（`enqueue-package.ts:62-84`、`prisma/schema.prisma:2328`、`:285-303`、`process-next/route.ts:51-59`），排在 FIX-18 之后。
    5. 外部链接让文件流水线反复空转（`process-next/route.ts:111-120`、`parse-content.ts:98`、`project-file-manager.tsx:169`）。
    6. 文件流水线第 2 步给有正文的非上传文件做 AI 摘要，`apply-document-metadata.ts` 拿这些摘要补项目空字段。
    7. 项目 AI 上下文与同类读取（`project-ai-context.ts:60-76,158-175`、`ai/context.ts:268`、`start-intelligence.ts:82-86`、`supply-chain-analysis.ts:88-92`、`enterprise-readonly.ts:400,458,676`）读不分来源的文件。
    8. 项目结构化摘要卡读 8 份不分来源的文件（`structured-summary.ts:38-50`，由 `intelligence-extractor.ts` 调用）。
  - 同时把「FIX-21 后续 1」一行引用的 `intelligence-extractor.ts:346-369` 改为本 change 之后的 `:357-380`。
  - verify：报告存在，含「没有开关，合并即在生产生效」与「合并后要人做的事」两节。
  - verify：`grep -n "^| FIX-19 |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 有一行（合入 `75445b29` 后在 `:369`）。
  - verify：`grep -c "| 待定 |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 为 57（main `75445b29` 上为 46，本 change 登记 11 条：上面 8 条 + 多维审查后的 9–11）。
  - 多维审查后补登记 3 条（后续 9–11）：覆盖清单列出外部链接；agent 技能清单里外部链接的原因码；「没有可分析的招标文件」几种说法统一。后续 3 写明「合并后核对第 2 条不为 0 时提前做」，后续 6、7 补上仍把报价导入交给模型的调用方。

## Workflow follow-up

- 开 PR 前按 `openspec/config.yaml`「多维审查」并行派子 agent，每个只管一个维度：
  - 正确性与回归
  - 安全 / 隐私与硬纪律（尤其规格里「我方报价与估值」那条敏感项）
  - 规格—代码—测试一致性
  - 使用流畅与文案
  - 数据迁移与历史数据（来源值、兜底规则、受影响的旧分析）
- 每条意见逐条核实后修，重跑测试；PR 正文写「多维审查」一节。
- PR 合并后 `/opsx:archive tender-package-exclude-generated --yes`，走独立小 PR，至少派一个子 agent 核对主规格与 delta、TASKFLOW 状态。
