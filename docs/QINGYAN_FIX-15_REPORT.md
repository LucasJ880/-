# FIX-15 报告：数字员工的一次调用守住整次调用的截止时间

| 项 | 值 |
|---|---|
| change | `workforce-invocation-deadline`（新能力 `agents/workforce-invocation-budget`，11 条要求、25 个场景；每条要求正文 ≤ 500 字，最长 342 字） |
| TASKFLOW | FIX-15（Phase F（续）— 情报串联表，接在表尾；2026-11-22 立项）；同时登记 12 条后续（`待定`，见 §12） |
| 来源 | FIX-12 报告 §7 第 1 条（其「另记」把不带超时的调用更正为四处）、#540 合并前的第二轮独立审计、Evan 2026-11-22「t8 的模型调用纳入 FIX-15 的整次调用截止时间（synthesis.ts 现在不带超时）」 |
| 拍板 | G1 A、G2 A、G4 C（Lucas 2026-11-22）；**G3 A：协调会话 2026-11-29 按推荐定，Lucas「按照你的推荐来做」授权——不等生产耗时分布**，`docs/acceptance/fix-15/prod-check.sql` 改为合并后跑一次核对（§1、§10） |
| 分支 | `claude/zen-turing-azudvx-fix15`：四件套 `45ea769f` 之上合入 main `ddedf833`（含 FIX-12、FIX-20、FIX-26 等 644 个提交，合并提交 `91a4358a`，无冲突）；实现提交 `9a178473`；**只在本地提交，未推送、未开 PR** |
| PR | 未开。合并排在 FIX-19（#610，审查中）之后，见 §8 |
| 性质 | 改冻结区 `agent-runtime-v2` 里已有的 6 个文件（不新增文件、不新增被禁止方向的引用，只新增一处对 `openai` 包错误类的引用）、`workforce-runtime` 的处理器 / 综合汇总 / 自触发、`tender-workforce/tools.ts` 的风险分析旧分支、cron 路由。零 schema、零新模型调用点、没有新出站、没有新事件类型、运行时架构基线一行不改。**没有开关——合并即在生产生效** |

## 0. 一句话

以前：一次 `/api/cron/agent-runs` 调用（预算 240 秒，平台 300 秒强制结束）里，认领下一个任务、开始下一轮，以及第 8 步综合汇总、规划、风险分析旧分支、核验四处模型请求都不看整次调用的截止时间；综合汇总的请求连超时都没有，晚开工就会被平台强制结束，被强制结束两次这一步就失败。现在：四类请求都带上不越过「截止 − 15 秒」的超时，可用时间不够就不发；综合汇总与风险旧分支被截止中止（或没发出）时这一步回到待执行、不消耗尝试次数、任务交还队列，下一次调用接着做；同一步被截断累计满 3 次后再被截断才按失败计次；剩余不足 80 秒不再认领、不足 60 秒不开新一轮；cron 响应与自动化运行记录报告留下的工作，并沿用链式自触发接着跑。

2026-11-22「12-3 Indoor Canadian Flag」那次第 8 步失败**不是**这个原因（OpenAI 429「no credits remaining」，模型账户余额不足），归 FIX-20，本 change 不修它；之后同类失败的结果不变（隔离库与单测都有用例）。

## 1. 生产事实（**合并后跑，结果补进本节**）

本会话没有生产库权限。G3 按协调会话 2026-11-29 的决定不等数据（理由见 §10），`docs/acceptance/fix-15/prod-check.sql`（全文在 `BEGIN READ ONLY; … ROLLBACK;` 里，只有 SELECT，本次没改）改为**合并部署后由有生产库只读权限的人跑一次**，A、B 两段结果原样贴进本节：

- A 段（A1–A3）：确认「12-3」那次第 8 步的失败原因。预期：`t8_error_message` 以 `SYNTHESIS_MODEL_FAILED` 开头、文字里有 429 / no credits（FIX-20 合并后错误码是 `model_quota_exhausted`）。若显示 `stale_running_exhausted`（两次被 300 秒强制结束），照实更正原因：那正是本 change 要防的情形。
- B 段：B1 第 8 步与第 5 步（只读投影 / 旧分支调模型）每次尝试的耗时分布；B2 最长的 20 次；B3 规划；B4 规划失败后走任务级重试的 Job 数。核对规则见 §10。

（待补：A 段结果、B 段结果、按规则得出的结论。）

## 2. 做了什么

1. **判定放在一处**（D1）：`src/lib/agent-runtime-v2/flags.ts` 加常量（安全余量 15 秒、认领门槛 80 秒、开轮门槛 60 秒、退化门槛 10 秒、截断上限 3 次、四类调用的上限 / 开工门槛）和五个纯函数：
   - `hasInvocationTimeFor("claim" | "round", 预算)`：剩余时间够不够；预算本身小于门槛时门槛退为 10 秒；不带预算恒为真。
   - `planInvocationModelCall(类别, 预算)`：这次请求发不发、超时多少（min(上限, 截止 − 15 秒 − 现在)）、截止是否起作用（开工时就定下）；预算 − 15 秒小于开工门槛时开工门槛退为 10 秒。
   - `isInvocationAbortError(err)`：SDK 的 `APIUserAbortError` 实例，或名为 `AbortError` 的错误（读响应体时被中止的 DOMException、测试注入口）；不看文案。SDK 自己的连接超时、429 限流 / 余额不足、费用预检拒绝都不算。
   - `readInvocationDeadlineCuts` / `nextInvocationDeadlineCuts`：从步骤 `evidenceJson.continuation.deadlineCuts` 读已有次数；这次是截断就 +1，已满 3 次再截断转为失败；其它情形次数原样保留。
2. **第 8 步综合汇总（首要）**（D2）：批路径把预算交给综合汇总；可用时间不足 60 秒不发，返回 continuation（`INVOCATION_DEADLINE` / `deadline_skip`）；请求以「被中止」结束且开工时截止在起作用，返回 continuation（`deadline_cut`，`ok` 为 true，与 t3 让出同形）；180 秒上限到点、429、400、输出不合格照旧返回错误。
3. **累计次数**（D6）：执行器在让出分支之前用纯函数算次数；满 3 次再被截止就把这次结果换成 `{ ok: false, error: "INVOCATION_DEADLINE_REPEATED: …" }`，走既有失败分支（错误码由 FIX-20 的归类回调给出，第 8 步为 `synthesis_failed`）；任何让出写 `evidenceJson.continuation` 时都带上 `deadlineCuts`，不清零。
4. **规划**（D3）：处理器把预算交给规划（上限 90 秒、开工门槛 40 秒）；被截止中止或没发出时，规划返回带 `invocationDeadline: "cut" | "skip"` 的失败，处理器不写计划、不跑轮次，走既有的交还队列（任务尝试次数置 0），截断次数 `metadata.plannerDeadlineCuts` 随这同一次带防栅栏的交还写入；满 3 次后再被截止就抛错，走既有任务级重试。
5. **风险分析旧分支**（D4）：用工具上下文里的 `ctx.executionBudget`，规则同综合汇总（180 / 60 秒）；投影分支不调模型，不变。
6. **核验**（D5）：`process.ts` 两处核验调用传预算；需要模型复核时上限 60 秒、可用时间不足 20 秒不发，没发出或被中止都按确定性结论（与复核出错时的既有处理相同）。
7. **认领与开轮门槛**（D7）：认领前剩余不足 80 秒就停止认领（这个与其后的候选原样留在队列里，不写任何状态或事件，计 `skippedForBudget`）；每轮开头（续租与 FIX-20 的降级调用之前）剩余不足 60 秒就结束时间片，走既有交还队列，交还事件 payload 带 `invocationDeadline: true`，时间片结果标 `deadlineRequeued`。
8. **报告与接续**（D8）：`processQueuedWorkforceJobs` 多返回 `skippedForBudget`、`deadlineContinuations`；路由响应的 `workforce` 对象整体带出，自动化运行记录元数据加 `workforceSkippedForBudget`、`workforceDeadlineContinuations`；`shouldFireContinuationTrigger` 多一个可选输入 `deadlineLeftovers`（两类之和），与「有让出」任一大于 0 即满足第 1 层，其余四层不变（G2 = A）。
9. **测试注入口**：规划、核验各加一个仅 `NODE_ENV=test` 生效的注入口（存在 `globalThis` 的 Symbol 键上，非测试环境调用即抛错）；综合汇总与风险分析的既有注入口多收一个 `timeoutMs` 参数。

## 3. 改了哪些文件

| 文件 | 改动 |
|---|---|
| `src/lib/agent-runtime-v2/flags.ts` | 常量与五个纯函数；`import { APIUserAbortError } from "openai"`（只取错误类） |
| `src/lib/agent-runtime-v2/adapters.ts` | `ToolContinuation.reason` 多一个取值 `INVOCATION_DEADLINE`（`TIME_BUDGET_YIELD` 保留） |
| `src/lib/agent-runtime-v2/executor.ts` | 批路径：综合汇总传预算；让出分支之前算累计次数、满 3 次转失败；让出写 `deadlineCuts`。单步路径不改 |
| `src/lib/agent-runtime-v2/planner.ts` | 接收预算、带超时、截止标记；测试注入口 |
| `src/lib/agent-runtime-v2/verifier.ts` | 模型复核接收预算、带超时、时间不够不发；测试注入口 |
| `src/lib/agent-runtime-v2/process.ts` | 两处 `verifyRuntimeV2Run` 传预算 |
| `src/lib/workforce-runtime/synthesis.ts` | 接收预算、带超时、截止 continuation；结果类型加 continuation；注入口多收 `timeoutMs` |
| `src/lib/workforce-runtime/processor.ts` | 认领门槛、开轮门槛、规划传预算与截止交还；交还队列收成时间片内的局部函数（两处共用同一段写入）；两个计数 |
| `src/lib/workforce-runtime/self-trigger.ts` | 判定多一个可选输入 `deadlineLeftovers`，头注释第 1 层改写 |
| `src/lib/tender-workforce/tools.ts` | 风险分析旧分支用 `ctx.executionBudget`；注入口多收 `timeoutMs` |
| `src/app/api/cron/agent-runs/route.ts` | 两个计数进元数据、交给自触发判定 |
| `src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts`（新） | 纯函数 / 注入口 / 源码断言，110 项；注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（都带 `NODE_ENV=test`） |
| `src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts`（新） | 隔离库端到端，47 项；只注册进 `scripts/test-all.sh` |
| `openspec/changes/workforce-invocation-deadline/*` | 行号按合入 `ddedf833` 后的代码重核；G3 改为不等数据；规格 6 个场景补测试命令（见 §7） |
| `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` | FIX-15 一行（`[~]`）与 12 条后续 |

不改：`prisma/**`、`vercel.json`、`openspec/config.yaml`、`openspec/specs/**`、`.claude/launch.json`、`package*.json`、`src/lib/ai/client.ts`、`src/lib/runtime-architecture/runtime-architecture-baseline.json`、`docs/acceptance/fix-15/prod-check.sql`。

## 4. 测试：改动前 / 改动后

两个新测试先写好，在改动前的代码（合入 main 后的 `91a4358a`）上跑：

- `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts`：**20 通过，35 失败**（纯函数不存在时，依赖它们的整组用例不执行，所以改动前只跑到 55 项）。摘录：
  ```
  ✗ flags.ts 导出门槛与单次模型请求的纯函数
  ✗ 剩 100 秒时开始综合：请求带超时约 85 秒（可用时间 = 截止 − 15 秒 − 现在） [{}]
  ✗ 模型一直不返回、到点被中止 → 返回 continuation（INVOCATION_DEADLINE / deadline_cut），不返回错误 {"ok":false,"error":"SYNTHESIS_MODEL_FAILED: This operation was aborted"}
  ✗ 预算 240 秒、剩 70 秒：不发请求，返回 continuation（deadline_skip） {"calls":[{}],…}
  ✓ 剩 100 秒时模型账户余额不足（429 no credits remaining）→ 返回错误、不返回 continuation
  ✗ planner.ts 有仅 NODE_ENV=test 生效的注入口
  结果: 20 通过, 35 失败
  ```
  通过的 20 条是「不该变」的部分：429 / 400 / 输出不合格照旧报错、不带预算时行为不变、自触发既有判定、执行器既有字符窗口等。
- `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts`（隔离库 `qy_iso_fix15`）：**10 通过，37 失败**，复现了要修的现象：
  ```
  [1 认领门槛]   ✗ 只剩 79 秒：候选一个都不认领 {"processed":2,…}        ← 改动前照样认领
  [2 开轮门槛]   ✗ 只剩 59 秒：不开这一轮 {"status":"completed",…}        ← 改动前照样开轮、跑完
  [3 t8 截止]    ✗ 剩 100 秒时开始综合：请求超时约 85 秒 [{},{}]           ← 不带超时；同一次调用里被中止两次
                 ✗ 被截止中止：这一步回到待执行，尝试次数不变 {"status":"skipped","attemptCount":2,"errorCode":"synthesis_failed"}
                                                                             ← 两次中止就用尽尝试，被 FIX-20 降级
  [5 规划截止]   ✗ 任务回到队列、尝试次数为 0 {"status":"queued","attempts":1,…,"errorCode":"model_failed"}
  FIX-15 invocation deadline DB: 10 passed, 37 failed
  ```
  说明：改动前规划与核验没有测试注入口，这一次的改动前运行里它们走了真 `createCompletion`（测试已删掉 `OPENAI_API_KEY`），10 次请求都以 `Connection error.` 失败、没有成功出站。之后给这个测试加了 `OPENAI_BASE_URL=http://127.0.0.1:9/v1`，万一有一处没走注入口，请求也只打到本机关着的端口；改动后的运行没有任何 `ai.call` 记录。

改动后：`invocation-deadline.test.ts` **110 通过，0 失败**；`invocation-deadline-db.isolated.test.ts` **47 通过，0 失败**。

真 SDK 的中止形态（本机探针，不进仓库、不出本机）：起一个只监听 `127.0.0.1` 的假服务，`OPENAI_BASE_URL` 指过去，用真 `createCompletion({ timeoutMs: 800 })`（openai 6.32.0）各跑一次：
- 假服务不回响应头：约 810 毫秒后抛 `APIUserAbortError`（`name` 为 `Error`），`isInvocationAbortError` 为真；
- 假服务先回响应头、正文卡住：约 817 毫秒后抛 `DOMException`（`name` 为 `AbortError`），`isInvocationAbortError` 为真。

与 design Context 第 8 条描述的两种形态一致，说明单测里用构造出来的错误对象判类是对的。

触碰模块的已注册测试（开工前 / 改动后，隔离库 `qy_iso_fix15`，命令见 `scripts/test-all.sh`）：

| 测试 | 开工前 | 改动后 |
|---|---|---|
| `t5-p11-resumability`（让出分支 600 / 900 字符窗口、`reason: "TIME_BUDGET_YIELD"`） | 44 | 44 |
| `obs-p1-latency-self-trigger`（`sawYield`、交还队列那段 data） | 27 | 27 |
| FIX-20 `step-failure-visibility`（让出分支三条、降级在每轮驱动执行器之前） | 132 | 132 |
| FIX-20 `job-failure-surfacing` / `job-failure-surfacing-db` | 57 / 21 | 57 / 21 |
| FIX-20 `synthesis-degrade-db` | 55 | 55 |
| `phase2a-job-identity` / `-lease` / `-timeout` / `-approval-resume` / `-stale-worker` / `-normal-slices` / `-kill-switch` | 26 / 16 / 7 / 13 / 31 / 10 / 16 | 不变 |
| `p0-execution-alignment` / `phase2b2-final-gate` / `phase2b2-parallel-execution` / `phase2b2-parallel-claims` | 58 / 32 / 36 / 24 | 不变 |
| `t1b-integration` / `phase2c1-pause-resume` / `t5-plan-seam` | 40 / 26 / 37 | 不变 |

## 5. 门禁

（在实现提交 `9a178473` 上跑；之后只改 `docs/` 与 `openspec/changes/workforce-invocation-deadline/tasks.md`。）

| 项 | 结果 |
|---|---|
| `npm test < /dev/null`（全量；`qy_full_fix15` 新建、`prisma migrate deploy` 后跑） | **`773/783 通过, 10 失败`**，10 项与既有失败清单逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB；偶发清单（Supplier Intel S1 T20、网站询盘并发认领、CAL-1、FLOW-H1、sanitize-html）这次都过。两个新测试在全量里 110 / 0、47 / 0；全量里的 TypeScript 类型检查通过 |
| CI 环境变量下 `npm run test:ci`（`DATABASE_URL` 指向不存在的 CI 库、`NODE_ENV=test`、不设 `DATABASE_ENVIRONMENT`） | 末行 `CI unit subset PASS`，退出码 0（`invocation-deadline.test.ts` 110 / 0；其中的运行时架构守卫与测试注册校验也过） |
| `npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` | PASS（无新增 error 指纹；相对基线少 15 处 error；本地浅克隆列不出相对 `sourceCommit` 的变更文件，「PR 改动文件」附加检查跳过）；另对改动的 11 个源文件直接跑 `npx eslint`（改动前后都是 0 条），两个新测试文件也是 0 条 |
| `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS`（基线未改；冻结区没有新文件；`agent-runtime-v2 → workforce-runtime` 的引用没有增加） |
| `bash scripts/check-test-registry.sh` | OK（已注册 744 个；历史欠账 66 条） |
| `npx openspec validate workforce-invocation-deadline --strict` | valid |
| `npx openspec validate --specs --strict` | 170 / 170 |
| 归档演练（把 `openspec/` 复制到 scratchpad → `openspec archive workforce-invocation-deadline --yes` → `openspec validate --specs --strict`） | 新建 `agents/workforce-invocation-budget`（+11）；归档后 171 / 171；要求正文最长 342 字 |
| `git diff origin/main...HEAD -- prisma/ vercel.json src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/ai/client.ts` | 空 |

## 6. 截图

不涉及界面（没有页面与组件改动）。

## 7. 与四件套的出入

1. **G3 前提取消**（协调会话 2026-11-29）：proposal、design（Context 第 10 条、D2–D4、Risks、Migration Plan、GATE G3）、tasks（0、2.1、3.1、3.2）里「合并前跑 `prod-check.sql` B 段、按写死规则确认再合并」的说法都改成「合并后跑一次核对；t8 或风险旧分支的 p95 超过 180 秒另开小 change 调值（只改常量与一条测试）」。原规则看的是 `max_s`（已成功的最长一次 ≤ 150 秒），新规则看 `p95_s`（协调会话的口径）。规划不在这条规则里，B3 照写进报告（B3 是上界、没有 p95 列）。
2. **行号**：design 引用的 `processor.ts`、`executor.ts`、`process.ts`、`tools.ts` 行号按合入 `ddedf833` 后、改动前的代码重核并改正（这四个文件 FIX-20 等改过；其余引用的文件自 `2ef4f9c8` 起没变，行号原样有效）；`projection.ts` 的「排队中」投影改为 `:107–111`（FIX-20 起按尝试次数与错误码区分重试回队与首次排队；规划被截止交还时尝试次数 0、没有计划与步骤，仍投影为「排队中」）。proposal 里 t2 解析的 `tools.ts:557` 改为 `:608`。
3. **design 补了与 FIX-20 合并后代码的交互**一段（Context「合并顺序与开工」之后），D6 补了 FIX-20 的三条让出分支断言与「转为失败」的写法。
4. **D3 的实现方式**：「跳过轮次循环、改走既有交还队列」用的是把那段交还队列收成时间片内的局部函数 `requeueAsContinuation`，时间片结尾与规划被截止两处调用同一段带防栅栏的写入；OBS-P1 断言的 `status: "queued" … attempts: 0` 与 `yielded: sawYield` 原样在。design D3 已写进。
5. **规划没发出时不写 metadata**：没发出不计次数，`plannerDeadlineCuts` 只在截断时随交还写入（D6「没发出不计」的直接写法）。
6. **注入口**：D9 原写「仿 `synthesis.ts:170–181`」（模块级变量），实现改用与风险分析注入口同一做法（`globalThis` 的 Symbol 键），tsx 下动态 / 静态 import 得到两个模块实例时也看得见。design D9 已改。
7. **自触发判定的新输入**名为 `deadlineLeftovers`（design 只写「多一个可选输入」）。
8. **测试比四件套多的部分**：隔离库加了核验一组（剩 30 秒不发复核、剩 240 秒超时 60 秒、不带预算不带超时，经 `processAgentRuntimeV2Run` 走 `process.ts` 的核验调用）与 FIX-20 协调一条（第 5 次截断后第 8 步失败 → 下一轮降级为「已跳过」、错误码 `synthesis_failed`）；规格里 6 个原来没写测试命令的场景补了命令，「综合第 4 次被截止中止」的 THEN 补了尝试用尽后的结果。要求正文没改。
9. **design Migration Plan 删掉一句过时的话**：「B2 的配对不把下一次 `tool.started` 当作结束」与 `prod-check.sql` 现状不符（`45ea769f` 已把下一次 `tool.started` 当边界），改为「B2 只用来看最长的 20 次落在哪些 Job、哪几天」。
10. **风险分析旧分支没有隔离库用例**（与 design D9 的预期一致）：它与第 8 步共用批路径的让出分支（隔离库里由第 8 步覆盖），自己那一段由 CI 单测的纯函数数值与源码断言覆盖。

## 8. 合并顺序与协调

- **FIX-19**（#610，`tender-package-exclude-generated`，审查中，分支头 `153261e3`）：按 Lucas 的顺序 FIX-15 的**合并**排在 FIX-19 之后，**实现**已先做完。两边没有同一个源文件；相邻处：
  - `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md`：两边都在「情报串联」表尾（「报价引擎里『写台账』…」那一行之后）追加行，**会文本冲突**，两边的行都保留（FIX-19 的行在前、FIX-15 的行在后，或按合并先后）。
  - `scripts/test-all.sh`：FIX-19 加在 FIX-21 两行之后，本 change 加在 FIX-20 两行之后，不同位置。
  - `scripts/test-ci-unit.sh`：FIX-19 加在 `extracted-text-other-paths` 之后，本 change 加在 `step-failure-visibility` 之后，中间隔两行，预计不冲突。
  - FIX-19 给 `src/lib/tender-workforce/__tests__/t1b-integration.test.ts` 加了用例；本 change 只把它当回归跑（40 项不变）。FIX-19 合并后通过数会变，以那时为准。
  - FIX-19 合并后由协调会话再把 main 合入本分支一次，重跑两个新测试与 `t5-p11-resumability`、`step-failure-visibility`、`obs-p1-latency-self-trigger`、隔离库上的 `t1b-integration`。
- **FIX-20**（#607，已合并，`tender-job-synthesis-degrade`）：
  - 处理器轮次循环：FIX-20 的降级调用（续租事件之后、调用执行器之前）与 `classifyStepFailure` 透传原样保留；本 change 的开轮门槛加在每轮开头、续租之前。`step-failure-visibility` 的「每轮驱动执行器之前做降级」断言照过。
  - 批路径让出分支：`yieldErrorCode` 仍在块外算、块内写 `errorCode: yieldErrorCode`；`if (batchContinuation)` 到 `completedAt: null` 仍是 560 字符；`deadlineCuts` 加在 `ticks` 之后。累计次数也在块外算。
  - 被截断满 3 次的第 8 步以 `INVOCATION_DEADLINE_REPEATED` 失败时，归类回调给 `synthesis_failed`，FIX-20 照样降级（说明写「AI 没有返回可用的结果」）——FIX-20 报告 §8 写的协调，隔离库 [4] 实测。
  - 执行器从 `workforce-runtime/constants` 仍只取 `WORKFORCE_JOB_RUN_TYPE`（FIX-20 的源码断言照过）。
- **FIX-20b**（`tender-job-continue-from-failed`，四件套在 main，未实施）：它的 design 已写「继续时清掉失败步骤的 `evidenceJson`，同时清掉 FIX-15 记的截断次数」，与本 change 的落点（`evidenceJson.continuation.deadlineCuts`）一致。
- **FIX-12**（已合并）：t3 的切片让出理由仍是 `TIME_BUDGET_YIELD`，不计入截断次数；开轮门槛 60 秒低于 t3 的窗口开批 80 秒，剩 60–80 秒时开的 t3 轮会以 `TIME_BUDGET_YIELD` 让出、不发请求（design D7）。

## 9. 行为变化（评审要知道的）

- **没有开关，合并即在生产生效**；回滚 = 回退本 PR。不带时间预算的调用方（脚本、同步入口、审批后的恢复、旧 `runtime_v2` 单步路径）行为不变。
- **第 8 步综合汇总在一次调用后半段开工时，不再被平台强制结束**：剩 75–195 秒开工的请求按「截止 − 15 秒」中止、这一步回到待执行，下一次调用重做（链式自触发开着时由它接着跑，CHAIN-0 的目标是让出到再认领 15 秒内；否则等下一次定时触发，最多 2 分钟）；剩不到 75 秒不发。
- **由成功变失败**（G3 接受的代价）：开工时剩余 195 秒以上、耗时 180 到约 285 秒的综合与风险旧分支请求，以前能在 300 秒内成功，现在按失败计次（两次就失败）；开工时剩余 105 秒以上、耗时 90 秒以上的规划改走任务级重试。合并后用 `prod-check.sql` B 段核对这部分有多少。
- **调用次数**：少调——开工门槛让注定被中止的请求不发、核验被截止时不重发；多调——被截止中止的请求在下一次调用里重发（已产生的输出照常计费）；同一步最多被截断 3 次，之后约 2 次尝试内以失败结束（最多 5 次请求）。
- **认领与开轮**：一次调用里 t+160 秒之后不再认领，t+180 秒之后不再开新一轮；留下的任务原样在队列里，等链式自触发或下一次定时触发。
- **两个项目可以同时发起，实际仍按先后一个一个跑**（替代 FIX-12 报告 §6 的「两个项目一个一个地重新分析」）：候选按创建时间排序，较老的任务每次都用满 160 秒以上时，第二个最坏要等第一个整个跑完。
- **核验**：LLM 规划的任务最后一步结束时剩余不足 35 秒，这一次不做模型复核，按确定性结论完成（要模型判断的完成标准这一次没人看过）。现行一键分析不调模型复核，不受影响。
- **新增的可观察输出**：`tool.yielded` 事件理由 `INVOCATION_DEADLINE`、阶段 `deadline_cut` / `deadline_skip`；`job.queued` 事件 payload `invocationDeadline: true`；cron 响应 `workforce.skippedForBudget` / `workforce.deadlineContinuations`；自动化运行记录元数据 `workforceSkippedForBudget` / `workforceDeadlineContinuations`；步骤错误信息 `INVOCATION_DEADLINE_REPEATED: …`、任务错误信息（规划满 3 次后）同前缀。时间预算本身（截止时刻、预算毫秒数）不写进任何事件、元数据或步骤（测试断言）。
- **工具调用预算不受让出影响**：让出把步骤尝试次数退回认领前，`AGENT_RUNTIME_V2_MAX_TOOL_CALLS`（按尝试次数之和算）不因截断增加。

## 10. 留给 GATE / 待生产核对

1. **G3 为什么不等数据**（协调会话 2026-11-29，Lucas「按照你的推荐来做」）：生产只读查询（`prod-check.sql`）一直拿不到结果；等数据期间第 8 步的模型请求继续不带超时留在生产上；180 秒约为唯一实测（T1B 综合 19.7 秒）的 9 倍，超过多半是挂住；由成功变失败只发生在开工时剩余 195 秒以上的那一次。
2. **合并后核对规则**：B1 里 `kind = t8_synthesis` 或 `kind = t5_legacy_or_unknown`、`outcome = completed` 那一行的 `p95_s` 超过 180 秒 → 另开小 change 调值（只改 `flags.ts` 常量与一条测试，同步改规格里写这个数的要求与场景）；没有 `t5_legacy_or_unknown` 成功行时写明「生产上没有风险旧分支的成功记录」。规划：B3 某个域 `p90_s` 超过 90 秒时，先另写一条只读 SELECT 看那个 Job 的 `job.claimed` → `plan.created`，确认是一次规划的耗时再决定。
3. A 段结果与「12-3」失败原因的核对（§1）。
4. 「生产开着确定性计划」仍是推断（design Context），开关的生产值没有核对；它决定现行一键分析是不是只有第 8 步调模型。

## 11. 合并后要人做的事

- **只读查询**（有生产库只读权限的人）：合并部署后跑一次 `docs/acceptance/fix-15/prod-check.sql`（A、B 两段），结果原样贴进本报告 §1，按 §10 第 2 条核对；上线一周后再跑一次 B 段复核。
- **要重新分析的项目名单从哪来**：本 change 不重跑已经失败的分析。名单是 A1 里的「12-3」，加上 B1 里 `t8_synthesis` 有 `no_end_event` 时、B2 里 `step_key = t8_synthesis` 且 `end_type` 为 `tool.started` 或为空的 `runId` 所属、当前分析仍是失败的项目。由 `runId` 查项目名（只读）：
  ```sql
  BEGIN READ ONLY;
  SELECT r."id" AS run_id, p."name" AS project_name, tar."status" AS analysis_status, r."status" AS job_status
  FROM "AgentRun" r
  JOIN "Project" p ON p."id" = r."metadata"->>'projectId' AND p."orgId" = r."orgId"
  LEFT JOIN "TenderAnalysisRun" tar ON tar."idempotencyKey" = 'tender-workforce:v1:' || r."id"
  WHERE r."id" IN ('<B2 里的 runId>', '…')
  ORDER BY r."createdAt";
  ROLLBACK;
  ```
  「12-3」要先确认 OpenAI 账户余额已补上，否则重新分析会以同样的原因失败（FIX-20 合并后第 8 步会被降级、分析照常进入待审阅，但综合汇总仍不会生成）。
- **谁来点**：Lucas 在项目页「AI 数字员工 · 投标分析」卡片上点「重新分析」；几个项目可以同时点，实际仍按先后一个一个跑。
- **上线后观察**：`/api/cron/agent-runs` 不再出现 300 秒的 504；一次调用里 t+160 秒之后没有新的 `job.claimed`、t+180 秒之后没有新的 `job.lease_renewed`；第 8 步被截止时有理由为 `INVOCATION_DEADLINE` 的 `tool.yielded`，下一次调用接着做完；同一步连续 `deadline_skip` 超过 2 次才算异常（design Risks「没发出的请求不计次数」）。

## 12. 已知限制 / 后续

已在 TASKFLOW「情报串联」表登记 12 条（编号「待定」，状态 `[ ]`，依赖 FIX-15）：

1. PERSIST 切片可能越过 300 秒（中文化只留 5 秒余量，其后落库事务 10 + 120 秒）。
2. 写检查点的事务（`saveWorkforceV2Cursor`）同样 10 + 120 秒，不看整次调用的截止。
3. OpenAI SDK 按 `retry-after` 等待时没有上限、不看中止信号（`client.ts` 这一层；与 4 并做）。
4. 费用预检在本方计时器之前，耗时不算进超时（与 3 并做）。
5. 旧自动分析管线 FINALIZE 没有时限（与 6 并做；FIX-18 下线旧入口就不需要）。
6. 旧管线认领门槛仍是 45 秒，没与 80 秒对齐（与 5 并做）。
7. `kickQueuedWorkforceJobSlice` 的预算从被调用时刻起算。
8. `processQueuedAgentRuns` 自身没有上限（实测约 48 秒）。
9. t9 外部情报内部多次 60–150 秒的固定超时调用，没有总时限。
10. t2 第一次解析大文件没有时限。
11. 调用日志给综合、核验、风险旧分支标类别（G4 = C），与 FIX-12 §7「另记」的 `retryCount` 口径一起做。
12. 四类调用上限的上线后复核（合并后一次 + 上线一周后一次 `prod-check.sql` B 段）。

开工时 TASKFLOW 里没有这 12 条中的任何一条（按文件名、函数名与常量名逐条搜过），全部新登记；`| 待定 |` 行数 46 → 58。

已有归属、不另登记：「12-3」那次余额不足的失败降级、失败通知写那一步自己的原因、第 8 步失败后的受阻显示 → FIX-20（已合并）；「从失败的这一步继续」→ FIX-20b；降级结果怎样告诉用户 → FIX-16。

其它限制：

- 排队头阻塞（§9）不在本 change 里解决。
- 核验在晚到时跳过模型复核（§9）。
- 生产「确定性计划开关开着」没有核对（§10 第 4 条）。

## 13. 多维审查

（留空，开 PR 前按 `openspec/config.yaml`「多维审查」派子 agent 后填写。）
