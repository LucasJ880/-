# Tasks：数字员工的一次调用守住整次调用的截止时间（FIX-15）

## 0. 合并顺序与开工（不是任务，不打勾）

- 合并顺序 FIX-17 → FIX-21 → FIX-19 → …，FIX-15 的**合并**排在 FIX-19 之后；**实现**不等 FIX-19（协调会话 2026-11-29，Lucas「按照你的推荐来做」），已在合入 main `ddedf833`（含 FIX-12、FIX-20）之后做完，design 引用的行号已按新的 main 重新核对（只改行号，结论不变）。FIX-19 已合并（#610 `51da1df7`，归档 #618）；本分支之后又合入 main 三次（`00bb313d` 带进 TREE-5、`f90bea6c` 带进 FIX-19、`fbb3aa1e` 带进 FIX-19 的归档）。
- 开工时 `grep -c "| 待定 |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` = 46（M），3.2 的 verify 要用。
- `docs/acceptance/fix-15/prod-check.sql` 不再是合并前提（G3 = A，不等生产耗时分布）：合并部署后跑一次 A、B、C 三段，一周后把时间窗换成部署时刻之后再跑 B、C 段，见 3.2「合并后要人做的事」与 design Migration Plan「合并后」。
- 多维审查（五路，审查快照 `bc71287f`，Draft PR #614）后按协调会话的修订清单做了一轮：先补测试、确认该红的红，再改代码与文档；各 task 下「修订」一行是这一轮的结果，逐条处理见报告 §13 草稿。
- 挑错复核（快照 `00bb313d`，没有阻断项）后按第二轮清单（Y1–Y13）再做一小轮：同样先补测试、确认该红的红，再改代码、SQL 与文档；各 task 下「修订（挑错复核）」一行是这一轮的结果，逐条见报告 §13.6。

## 1. 测试先行

- [x] 1.1 新增两个测试并在同一步注册（注册行都带 `NODE_ENV=test` 前缀）：
  - `src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts`：不连库，以 t8 综合被截止为主例。包括：
    - 纯函数：门槛与退化；四类调用的发不发 / 超时 / 截止是否起作用；「被中止」的两种形态为真，连接超时、429 限流与余额不足为假；累计次数「截断 2 次 → 没发出 1 次 → 再截断」得 3。
    - 直接调用综合：含注入口抛 429 余额不足时综合返回错误、不返回 continuation。
    - 源码断言。
    - 注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。
  - `src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts`：隔离库，包括认领与开轮门槛、t8 截止交还与接续、累计次数跨让出保留与上限、规划截止；只注册进 `scripts/test-all.sh`。

  verify：`bash scripts/check-test-registry.sh` 输出 OK；改动前的代码上运行 `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts` 失败（纯函数不存在、综合请求不带超时），输出贴进报告。
  - 结果：注册校验 OK（第一轮已注册 744 个）；改动前（`91a4358a`）CI 单测 20 过 35 不过、隔离库 10 过 37 不过（报告 §4 有摘录）；隔离库测试另加了核验一组与 FIX-20 协调一条。
  - 修订：新增第三个测试 `invocation-deadline-real-sdk.test.ts`（本机假模型服务，不连库，注册进两份脚本、带 `NODE_ENV=test`）与测试辅助 `__tests__/fake-model-server.ts`；CI 单测与隔离库测试按清单补了用例。合入 main `8566742c` 后注册校验 OK、已注册 747 个（审查员在 `bc71287f` 测得 746，加上新测试 1 个）。补完测试后在第一轮的代码上：CI 单测 113 过 11 不过、真实 SDK 12 项 11 过 1 不过、隔离库 63 过 13 不过——不过的都是本轮要改的（S1 / C4 / C2 / C3 / S2 / U7 / U8 / U11 / T6），其余新用例（风险旧分支、时间流逝、防栅栏、两处核验、真实路径）本来就过，用来抓存活的变异。
  - 修订（挑错复核）：CI 单测补 `tickBudgetMs` 为 0 / 负数 / ±Infinity（Y7）、两句错误信息改成「此前已至少 3 次」的原文（Y8）、停止原因那句不带错误码（Y6）；隔离库补「有过任务级重试时规划被截止交还 → 进行中」（Y4）、「写了计划、第 0 轮之前只剩 59 秒 → 尝试次数 0」（Y5，抓 M28）、风险旧分支满 3 次再被截止后卡片与通知的停止原因（Y6）；新增第四个测试 `prod-check-fix15-db.isolated.test.ts`（`prod-check.sql` 放夹具逐段对行，只注册进 `scripts/test-all.sh`、带 `NODE_ENV=test`；Y1–Y3）。在合入 `25b98d7d` 后的 `fbb3aa1e` 上：CI 单测 128 过 2 不过（Y8 两句）、隔离库 81 过 2 不过（Y8）、`prod-check.sql` 回归换回改前的 SQL 时 11 过 11 不过（B4 得 3、C2 误报 3 次 / 1 次、A 段出原文、C1 列名）；Y4 / Y5 / Y6 / Y7 的用例在改前的代码上本来就过（行为本来就对，补的是抓变异的用例）。

## 2. 实现

- [x] 2.1 在 `src/lib/agent-runtime-v2/flags.ts` 加门槛常量与四个纯函数：剩余时间够不够；单次模型请求发不发、超时多少、截止是否起作用（含开工门槛退为 10 秒）；一次请求是不是被中止（SDK 中止错误的实例、名为 `AbortError` 的错误都算，不看文案）；累计截断次数写回多少、要不要转为失败。四类调用的上限按 180 / 180 / 90 / 60 秒写（G3 = A，不等生产数据）。verify：CI 单测「门槛与超时」「被中止」「累计次数」三组通过；`npm run typecheck` 退出码 0。
  - 结果：三组全过；typecheck 退出码 0。累计次数拆成读 / 算两个函数（`readInvocationDeadlineCuts`、`nextInvocationDeadlineCuts`），共五个纯函数。
  - 修订（S2 / U7）：「被中止」的判定挪到冻结区外的 `src/lib/ai/abort-error.ts`，`flags.ts` 不再引用任何模块，运行时架构清单前后逐项相同；满 3 次后的错误信息改成「此前已 3 次因整次调用剩余时间不够被中断，这次再被中断」，规划另有一句。
  - 修订（挑错复核 Y8 / Y7）：两句都改成「此前已至少 3 次…」（第 5 次及以后仍是同一句）；`tickBudgetMs ≤ 0` 与 ±Infinity 本来就按不带预算处理，只补单测。
- [x] 2.2 t8 综合（首要）：
  - `synthesis.ts`：接收预算、带超时、被截止中止或没发出时返回 continuation（`ok` 为 true）；结果类型加 continuation；注入口参数加 `timeoutMs`。
  - `adapters.ts`：理由加 `INVOCATION_DEADLINE`。
  - `executor.ts`：批路径把预算传给综合；在 `if (batchContinuation)` 之前用累计函数算次数，满 3 次转入既有失败分支（G1 已定 A）；让出分支写 `evidenceJson.continuation` 时一律带上 `deadlineCuts`。

  verify：CI 单测「综合」组与隔离库「t8」「累计次数」组通过；`t5-p11-resumability.test.ts`、隔离库上的 `p0-execution-alignment.test.ts` 与 `phase2b2-final-gate.test.ts` 通过数不变。
  - 结果：都过；`t5-p11-resumability` 44 → 44、`p0-execution-alignment` 58 → 58、`phase2b2-final-gate` 32 → 32；FIX-20 的 `step-failure-visibility` 132 → 132（让出分支三条断言不变）。
- [x] 2.3 规划、风险旧分支、核验：
  - `processor.ts`：把预算传给规划；规划被截止中止或没发出时跳过轮次循环、走既有交还队列，事件 payload 加 `invocationDeadline: true`，`metadata.plannerDeadlineCuts` 写进同一次带防栅栏的交还写入。
  - `planner.ts`：带超时，加仅测试用的注入口。
  - `tools.ts`：风险旧分支用 `ctx.executionBudget`，被截止中止或没发出时返回 continuation。
  - `verifier.ts` 与 `process.ts`：两处核验调用传预算，复核带超时、时间不够不发、出错仍退回确定性结论；加仅测试用的注入口。
  - 不给三处 `createCompletion` 加 `workflow` 值（G4 已定 C，另开小 change，见 3.2 登记第 11 条）。

  verify：CI 单测「规划 / 风险 / 核验」组与隔离库「规划」组通过；隔离库上的 `t1b-integration.test.ts` 通过数不变；`npm run typecheck` 退出码 0。
  - 结果：都过（隔离库另有「核验」一组也过）；`t1b-integration` 40 → 40；typecheck 退出码 0。交还队列收成时间片内的局部函数，两处共用（design D3）。
  - 修订（S1 / C4 / C3 / U8 / U11）：规划被截止或没发出的交还把任务尝试次数回到认领前（规划请求最多 8 次）；交还时在防栅栏写入里重读 metadata 合并 `plannerDeadlineCuts`；招投标停止原因认 `INVOCATION_DEADLINE_REPEATED`（「单次调用超时」）；截止交还的内部事件标题改成看得出原因。
  - 修订（挑错复核 Y4 / Y6）：不改代码；规格要求 3 写明「此前没有任务级重试时显示为排队中、有过的照既有投影显示为进行中」，要求 6 加「任务因此停下时的停止原因」场景（项目卡片与失败通知说「单次调用超时」）。
- [x] 2.4 `processor.ts`：
  - 认领前的 80 秒门槛（不足就停止循环，计 `skippedForBudget`，不写状态与事件）。
  - 每轮前的 60 秒门槛（结束时间片，走既有交还队列，事件 payload 加 `invocationDeadline: true`）。
  - 返回 `skippedForBudget` 与 `deadlineContinuations`。

  verify：隔离库「认领 / 开轮」组通过；隔离库上 `phase2a-*.test.ts` 通过数不变；`obs-p1-latency-self-trigger.test.ts` 通过数不变。
  - 结果：都过；`phase2a-*` 七个通过数不变（26 / 16 / 7 / 13 / 31 / 10 / 16）；`obs-p1-latency-self-trigger` 27 → 27。开轮门槛在 FIX-20 的降级调用与续租之前。
  - 修订（C2 / C4）：开轮门槛排到时间片 45 秒判断之前；第 0 轮之前就被挡下、也没写计划时，任务尝试次数回到认领前。
  - 修订（挑错复核 Y5）：不改代码；规格要求 8 第二句改成「既没写计划、也一轮都没开始时回到认领前」，加「写了计划后第 0 轮之前只剩 59 秒」场景。
- [x] 2.5 路由与自触发（G2 已定 A）：
  - `api/cron/agent-runs/route.ts`：两个计数进元数据，交给自触发判定。
  - `self-trigger.ts`：判定多一个可选输入，改写注释里第 1 层的含义。

  verify：CI 单测「自触发」组通过；`obs-p1-latency-self-trigger.test.ts` 通过数不变。
  - 结果：都过（新输入名 `deadlineLeftovers`）；`obs-p1-latency-self-trigger` 27 → 27。
  - 修订（T6）：路由算「留下的工作」那一段抽成 `self-trigger.ts` 的纯函数 `continuationTriggerInputFrom`，单测与隔离库都对它断言；OBS-P1 报告 §「防风暴五层」第 ① 条后补一句（P9）。

## 3. 验收

- [x] 3.1 全部门禁（G3 = A：不等生产数据，`prod-check.sql` 改为合并后跑一次核对，不是合并前提）。
  - 门禁 verify：
    - `npm test` 与既有失败清单对照，无新增失败；
    - CI 环境变量下 `bash scripts/test-ci-unit.sh` 末行 `CI unit subset PASS`；
    - `npm run lint:baseline` PASS；`bash scripts/test-runtime-architecture.sh` PASS（不新增冻结区文件、不新增被禁止方向的引用）；
    - `openspec validate workforce-invocation-deadline --strict` valid；归档演练后 `openspec validate --specs --strict` 全过；
    - `git diff origin/main -- prisma/ vercel.json` 为空。
  - 结果：`npm test` 773 / 783，10 项失败与既有失败清单逐条相同（报告 §5）；CI 环境变量下 `npm run test:ci` 末行 `CI unit subset PASS`、退出码 0；`npm run lint:baseline` PASS；`bash scripts/test-runtime-architecture.sh` PASS；`npm run typecheck` 退出码 0；`openspec validate workforce-invocation-deadline --strict` valid；`openspec validate --specs --strict` 170 / 170，归档演练后 171 / 171；`git diff origin/main...HEAD -- prisma/ vercel.json` 为空。
  - 修订后（`b213fc47`，main 合到 `8566742c`）：`npm test` 777 / 787，10 项失败与既有失败清单逐条相同；CI 环境变量下 `npm run test:ci` 末行 `CI unit subset PASS`、退出码 0；`npm run typecheck` 退出码 0；`npm run lint:baseline` PASS；`bash scripts/test-runtime-architecture.sh` PASS（架构清单修订前后逐项相同）；`openspec validate workforce-invocation-deadline --strict` valid；`openspec validate --specs --strict` 172 / 172，归档演练后 173 / 173；变异复核 24 个全部被抓住（报告 §4.3）。
  - 挑错复核修订后（`b173e016` 之上的工作区，main 合到 `25b98d7d`）：`npm test` 783 / 793（新建专用库 `qy_full_fix15r3`，跑完已删），10 项失败与既有失败清单逐条相同；CI 环境变量下 `npm run test:ci` 末行 `CI unit subset PASS`、退出码 0；`npm run typecheck` 退出码 0；`npm run lint:baseline` PASS；`bash scripts/test-runtime-architecture.sh` PASS；测试注册校验 OK（752 个）；`openspec validate workforce-invocation-deadline --strict` valid；`openspec validate --specs --strict` 174 / 174，归档演练后 175 / 175；四个 FIX-15 测试 130 / 0、12 / 0、83 / 0、22 / 0；M28 重做被抓住（报告 §4.4、§5）。
  - 合并后（不是合并前提）：把 `docs/acceptance/fix-15/prod-check.sql` 交给有生产库只读权限的人跑，结果原样补进报告 §1；规则见 design Migration Plan「合并后」。第一版这里写的「B1 成功那一行 `p95_s` 超过 180 秒就调值」在部署后不可能成立（多维审查 U1），现行规则：一周内 `over_180s > 0` 或 `INVOCATION_DEADLINE_REPEATED` 次数 > 0 就考虑调值，新值取部署前 120 天历史里成功耗时的 `p99_s` 向上取整到 10 秒（挑错复核后交接核对 Y13）。
- [x] 3.2 写 `docs/QINGYAN_FIX-15_REPORT.md`，并更新 TASKFLOW 状态列。
  - 报告写：
    - 改前 / 改后测试输出；
    - 四类调用上限与开工门槛的依据：G3 = A 不等数据的理由，`prod-check.sql` 合并后跑、一周后按「被 180 秒上限截掉的次数 / `INVOCATION_DEADLINE_REPEATED` 次数」核对（结果待补进 §1；第一版的 p95 规则在部署后不可能成立，多维审查 U1 改掉）；
    - `prod-check.sql` A 段：「12-3」那次 t8 的失败原因（预期是 OpenAI 429 模型账户余额不足，Vercel 日志 2026-11-22 16:40:31 多伦多起，归 FIX-20，本 change 不修它）——合并后跑，结果待补；
    - 与今天比多调、少调、由成功变失败的三种情形；
    - G1–G4 的拍板结果：G1 A、G2 A、G3 A（协调会话 2026-11-29 按推荐定，不等数据）、G4 C；
    - 没有开关，合并即在生产生效；
    - 上线后两个项目可以同时发起，实际仍按先后一个一个跑（替代 FIX-12 报告 §6 的「一个一个地重新分析」）；
    - 合并后要人做的事：只读查询（合并后一次 A、B 两段 + 上线一周后一次 B 段）；要重新分析的项目名单从哪来（A1 的「12-3」，加 B1 / B2 里第 8 步没有结束事件的 `runId` 所属、当前分析仍失败的项目；由 `runId` 查项目名的只读 SELECT 原文附在报告里；「12-3」先确认 OpenAI 账户余额已补上）；谁来点（Lucas 在项目页「AI 数字员工 · 投标分析」卡片上点「重新分析」）；
    - 上线后观察什么；「多维审查」一节留空，开 PR 前填。
  - TASKFLOW：在「Phase F（续）— 情报串联」表新增 FIX-15 一行，状态 `[~]`，接在表里已有的最后一行之后（开工时表里有 FIX-17、FIX-21，FIX-19 还在审查、不在表里）。同时登记 12 条后续任务，各一行，编号写「待定」，状态 `[ ]`：
    1. PERSIST 切片可能越过 300 秒：中文化的超时只比剩余时间少 5 秒（`src/lib/tender-auto-analysis/v2-resumable.ts` 的 `translateAnalysisZh` 调用），其后落库事务最长 10 + 120 秒（`src/lib/tender-workforce/v2-persist-workforce.ts` 的 `WORKFORCE_V2_TX_OPTIONS`）。
    2. 写检查点的事务可能越过 300 秒：`saveWorkforceV2Cursor`（`v2-persist-workforce.ts`）同样用 10 + 120 秒的事务参数，不看整次调用的截止。
    3. OpenAI SDK 按 `retry-after` 等待时没有上限、不看中止信号（`src/lib/ai/client.ts` 这一层）；与第 4 条并到同一个 change。
    4. 费用预检（`src/lib/ai/client.ts:173–186`）在本方计时器（`:191`）之前，它的耗时不算进超时；与第 3 条并到同一个 change。
    5. 旧自动分析管线的 FINALIZE 没有时限（`src/lib/tender-auto-analysis/worker.ts`）；与第 6 条并到同一个 change，FIX-18 若下线旧管线入口就不再需要。
    6. 旧自动分析管线认领下一个分析的门槛还是 45 秒（`MIN_RUN_SLICE_MS`，`worker.ts:51`、`:1019`），没与窗口开批的 80 秒对齐；与第 5 条并到同一个 change。
    7. 即时推进 `kickQueuedWorkforceJobSlice`（`src/lib/workforce-runtime/processor.ts`）的预算从被调用时刻起算，不是从请求开始。
    8. 定时触发先跑的 `processQueuedAgentRuns`（`src/lib/agent-runtime/queue.ts`，`src/app/api/cron/agent-runs/route.ts` 调用）自身没有上限，实测约 48 秒。
    9. 收尾步骤 t9 的外部情报（`src/lib/tender-intel/orchestrate.ts` 的 `runExternalIntelForProject`）内部多次 60–150 秒的固定超时调用，没有总时限，60 秒开轮门槛挡不住。
    10. t2 第一次解析大文件（`src/lib/tender-workforce/tools.ts` 里调用的 `parseDocumentPagesAndStore`）没有时限，60 秒开轮门槛挡不住。
    11. 调用日志里给综合、核验、风险旧分支的 `createCompletion` 标类别（G4 已定 C），与 FIX-12 报告 §7「另记」的 `ai.call` `retryCount` 口径一起做。
    12. 四类调用上限的上线后复核：FIX-15 合并后跑一次 `docs/acceptance/fix-15/prod-check.sql`，上线一周后把时间窗换成部署时刻之后再跑 B、C 段，被 180 秒上限截掉的次数或 `INVOCATION_DEADLINE_REPEATED` 次数大于 0 就由协调会话开小 change（G3）。
    13. （多维审查 U9）规划反复被截止、最终按任务级重试失败的任务，停止原因显示「系统未记录原因」。
    14. （多维审查 U10）等待中的招标作业卡片「AI 分析中 · 0/9」没有排队说明。
    15. （挑错复核 F8）同一次「被截止中止满 3 次后按失败计」在停止原因、重试句、降级说明句里说法不一。
  - 已有归属、不另登记（报告里列出）：「12-3」那次余额不足的失败降级与失败通知写那一步自己的原因、t8 失败后的受阻显示 → FIX-20；「从失败的这一步继续」→ FIX-20b；降级结果怎样告诉用户 → FIX-16。
  - 某条在开工时 TASKFLOW 已有一行的（别的 change 先登记了），不重复登记，报告写明是哪一行。

  verify：报告存在；`grep -n "^| FIX-15 |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 恰好一行；`grep -c "| 待定 |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 不少于 M + 12（M 见「0.」；不重复登记的条数从 12 里减掉）。
  - 结果：报告 `docs/QINGYAN_FIX-15_REPORT.md` 已写；`^| FIX-15 |` 恰好一行（状态 `[~]`）；`| 待定 |` 46 → 58（12 条都是新登记，开工时表里没有）。
  - 修订：报告按清单改（§0 白话与术语、§1 / §11 的 A 段预期与谁来跑、§10 核对规则、§13 多维审查草稿）；TASKFLOW 的 FIX-15 一行改为 Draft PR #614 与新的测试数，后续 10、12 改写，加 13、14 两条（`| 待定 |` 58 → 60）。
  - 修订（挑错复核）：`prod-check.sql` 按 Y1–Y3 改（A 段只出错误码与布尔列、B4 只数重试与截止交还、C1 文件头写准、C2 认领归到这一次调用），在隔离库放夹具真跑、结果写进报告 §5；报告表头、§1、§5、§8、§10、§11、§12、§13.6 按 Y9–Y13 改；TASKFLOW 的 FIX-15 一行写合并记录与新状态，后续 12 的调值规则改写（Y13），加后续 15（`| 待定 |` 60 → 61）。

## Workflow follow-up

- 开 PR 前按 `openspec/config.yaml`「多维审查」并行派子 agent，各审一个维度：正确性与回归、安全 / 隐私与硬纪律、规格—代码—测试一致性、使用流畅与文案，另加时序、运行时架构守卫。逐条核实后再修，重跑测试；PR 正文写「多维审查」一节（报告 §13 同步）。
- 合并后 `/opsx:archive workforce-invocation-deadline --yes`（独立小 PR）。
