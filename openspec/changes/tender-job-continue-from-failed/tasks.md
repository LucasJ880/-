# Tasks：招标一键分析失败后，从失败的这一步继续（FIX-20b）

前置：FIX-20 `tender-job-synthesis-degrade`（#607）与 FIX-18 `tender-analysis-single-entry`（#629）已合并（design G6）；2026-11-30 已按 main `6696e21b` 做完开工复核（design「开工复核」）。

## 1. 测试先行

- [x] 1.1 新建两个测试，并在同一步注册。
  - 纯函数测试 `src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`：design D1 八条逐条正反例、拒绝原因取第一条且十一句逐字（第一轮修订 A4 起）、旧 Job 停在综合汇总、「失败」状态不可继续、继续次数与执行次数的边界（比上限少 1 可、恰好等于上限不可）、源码断言（判定文件不连库，`trigger-service.ts` 不直接写 Job 与步骤，继续经 FIX-18 的锁、锁内顺序为查旧管线 → 停掉失败待重试 → 再查）。注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。
  - 隔离库测试 `src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`：预置第 3 步失败（带检查点）与第 5 步失败的确定性计划 Job，用真处理器跑到「需要人工处理」、分析记录收尾为「AI 分析未完成」；覆盖路由 400 / 403（只读、组织开关、用户级开关）/ 404 / 409、两次继续并发、继续与重新分析并发、旧管线在跑、等锁超时、旧管线失败待重试（尝试 2 次被标为已被替代、5 次不动、标记前一刻被认领的交错用 `setTenderStartBeforeSupersedeHookForTests`）、第 3 步从检查点续跑、真处理器跑完、执行次数边界两边、第二轮收尾与通知、第三次被拒、截断次数被清、身份、卡片接口。注册进 `scripts/test-all.sh`。
  - verify：在改动前的代码上运行失败（`continue` 返回 400「未知的 action」，卡片接口没有 `continuable`），输出贴进报告；`bash scripts/check-test-registry.sh` 输出 OK。

## 2. 实现

- [x] 2.1 可继续判定（design D1、D7）。
  - 新文件 `src/lib/tender-workforce/continue-eligibility.ts`：纯函数，执行失败码集合取自 `src/lib/workforce-runtime/synthesis-degrade.ts` 的 `SYNTHESIS_EXECUTION_FAILURE_CODES` 加 `constants.ts` 的 `STEP_ERROR_TOOL_FAILED`；十一句原因（两句引 `single-entry-rules.ts` 的 `SINGLE_ENTRY_TEXT`）；文件包判定对照记录里记下的文件集合（第一轮修订 A1）。
  - `trigger-service.ts`：读出判定所需的数据（含记录里记下的文件与项目文件、审计条数），状态投影加 `continuable`（判定成立、当前用户 `canStart` 且是组织有效成员）。
  - verify：`npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts` 全过；隔离库测试的卡片接口用例通过；`t1b-integration.test.ts` 通过数不变。
- [x] 2.2 继续动作（design D2、D3）。
  - `src/lib/workforce-runtime/resume.ts` 新增独立导出函数：在调用方给的事务里做 Job 与失败步骤的条件重置、写恢复事件，并调用一段域回调；`resumeWorkforceJob` 不改。
  - `trigger-service.ts`：经 `runWithTenderStartLock` 开持锁事务；锁内查旧管线 → 复查最新与次数 → 测试注入口 + `supersedeLegacyRetryPending` → 再查旧管线；域回调把分析记录改回分析中、事务内写审计 `tender.workforce.continued`；任何拒绝都回滚整个事务；等锁超时回 409「正在启动」。
  - verify：隔离库测试的这几组用例通过：已完成步骤不再执行、第 3 步从检查点续跑、两次继续并发只成功一次、继续与重新分析并发后只有一单在跑、旧管线失败待重试三种情形、同一条分析记录进入待审阅；`phase2c1-pause-resume.test.ts`、`t5-p11-resumability.test.ts`、`single-entry-db.isolated.test.ts` 通过数不变；`bash scripts/test-runtime-architecture.sh` 末行 `runtime-architecture guards PASS`。
- [x] 2.3 入口与卡片（design D4、D5）。
  - `src/app/api/projects/[id]/tender-analysis/agent/route.ts`：新 action `continue`，先过 `canStart`，返回码按规格。
  - 卡片：可继续时显示主按钮「从失败的这一步继续」，「重新分析」降为次按钮（写在 FIX-18 的 `agent-card-view.ts`）；点继续走 `reduceCardStart`；继续成功后清掉 `agent-card.tsx` 的「已通知结束」记号。
  - verify：隔离库测试的 400 / 403 / 404 / 409 用例通过；`job-failure-surfacing.test.ts` 卡片用例（两个按钮、次按钮的类、点继续时「正在启动…」、过不了用户级开关不显示继续、继续后清记号、既有断言不改）与 `single-entry.test.ts` 通过；`NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` 退出码 0；本地截图（可继续的卡片、继续后回到「AI 分析中」、跑完后面板已刷新）贴进报告。
- [x] 2.4 按轮收尾与通知（design D6）。
  - `job-failure-surfacing.ts` 按审计条数算轮次，在改记录之前判可继续，经 `analysis-run-service.ts` 传给 `alerts.ts` 的失败通知。
  - 第 n 轮的去重键带 `r{n}`；可继续时改末句。
  - verify：`NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing-db.isolated.test.ts`（同一轮重放仍一条）与 `continue-from-failed-db.isolated.test.ts`（继续后再停下，共两条审计、两条通知；末句）全过；`alerts.test.ts` 通过数不变。

## 3. 验收

- [x] 3.1 全部门禁。verify：
  - `npm test` 与既有失败清单对照，无新增失败；
  - CI 环境变量下 `bash scripts/test-ci-unit.sh` 末行 `CI unit subset PASS`；
  - `npm run lint:baseline` PASS；`bash scripts/test-runtime-architecture.sh` PASS；
  - `openspec validate tender-job-continue-from-failed --strict` valid；
  - `git diff origin/main -- prisma/ vercel.json src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/agent-runtime-v2/ src/lib/workforce-runtime/processor.ts src/lib/tender-workforce/single-entry.ts src/lib/tender-workforce/single-entry-rules.ts` 为空。
- [x] 3.2 写 `docs/QINGYAN_FIX-20b_REPORT.md`，并更新 TASKFLOW 状态列（新增 FIX-20b 一行，`[~]`）。报告写：可继续判定的八条与拒绝原因（第一轮修订后十一句）、开工复核改了什么、改前 / 改后测试输出、执行次数边界两边的实测数字、与 FIX-20 和 FIX-18 的合并顺序、「12-3」上线后点继续的结果（待生产实测补）、多维审查结论（留空，由协调会话补）。verify：报告存在；`grep -n "FIX-20b" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 有一行。

## 4. 第一轮修订（2026-11-30，修订清单 A1–A12、B1–B9、C1–C12）

- [x] 4.1 先合入 main `989b703c`（协调会话已合，合并提交 `a3b83a47`），`git fetch origin main` 核对没有更新的提交；核实一键分析的记录文件集合（`TenderAnalysisRunDocument`）齐全（design D1 第 6 条）。
- [x] 4.2 代码与行为 A1–A12（design「第一轮修订」）。verify：改动前的代码上，A1 页数 / 解析失败两条、A2、A7、A9、A10、A11 的新用例失败；改动后两个新测试、`job-failure-surfacing` 及其 `-db` 全过；`package.ts` 与 main 相同。
- [x] 4.3 测试缺口 B1–B9。verify：每条补完都对相应变异复跑一次，确认被抓住；再挑几条 A 组改动做变异；「变异 → 现在被谁抓住」表写进报告。
- [x] 4.4 四件套与文档 C1–C12：规格（含 FIX-15 两条主规格的 RENAMED / MODIFIED）、design、proposal、报告、TASKFLOW 五条待定。verify：`openspec validate tender-job-continue-from-failed --strict` valid；归档演练后 `openspec validate --specs --strict` 全过。
- [x] 4.5 收尾：门禁全跑一遍（全量 `npm test` 用新库，失败与基线逐条相同）；重拍可继续时的卡片（含两个按钮下的说明）与 390 宽的一张；报告新增「第一轮修订」一节，「多维审查」一节仍留空；只在本地提交。

## 5. 第二轮修订（2026-11-30，挑错复核后，修订清单 Y1–Y6）

- [x] 5.1 `git fetch origin main`：main 仍是 `2cf42e17`（协调会话已合入，合并提交 `eaf2b3bc`）。
- [x] 5.2 Y1 收尾窗口有上限、Y2 迟到收尾走真实入口的测试、Y3 被拒原因绕回原值不再出现（design「第二轮修订」）。verify：两个新测试、`job-failure-surfacing` 全过；`single-entry.test.ts` 只放宽一条接线正则后全过。
- [x] 5.3 Y4 文字改正与 Risks、Y5 测试缺口（X3 / X4 / X6，X11 判等价）、Y6 文字与余量。verify：X1、X2、X3、X4、X6 与 Y1、Y3 的变异都被抓住，表写进报告；`openspec validate tender-job-continue-from-failed --strict` valid，规格最长一条 ≤ 480 字。
- [x] 5.4 收尾：门禁全跑一遍（全量用新库，失败与基线逐条相同）；报告新增「第二轮修订」一节，「多维审查」一节仍留空；只在本地提交。

## Workflow follow-up

- 开 PR 前按 `openspec/config.yaml`「多维审查」并行派子 agent，维度：正确性与回归、安全 / 隐私与八条硬纪律、规格—代码—测试一致性、使用流畅与文案，外加「权限」（继续与重新分析同口径、`canStart`、跨项目 Job、以谁的身份执行）与「并发」（两个继续、继续与重新分析、继续与定时认领、继续与旧管线、继续与旧管线失败待重试被认领）。逐条核实后修，重跑测试；PR 正文写「多维审查」一节。
- 合并后 `/opsx:archive tender-job-continue-from-failed --yes`（独立小 PR）。
