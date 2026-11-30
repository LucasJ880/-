# FIX-15 报告：数字员工的一次调用守住整次调用的截止时间

| 项 | 值 |
|---|---|
| change | `workforce-invocation-deadline`（新能力 `agents/workforce-invocation-budget`，11 条要求、35 个场景；每条要求正文 ≤ 500 字，最长 373 字；Purpose 288 字） |
| TASKFLOW | FIX-15（Phase F（续）— 情报串联表，接在表尾；2026-11-22 立项；状态 `[x]`（#614 合并、归档 PR ARCHIVE_PR 后））；同时登记 15 条后续（`待定`，见 §12） |
| 来源 | FIX-12 报告 §7 第 1 条（其「另记」把不带超时的调用更正为四处）、#540 合并前的第二轮独立审计、Evan 2026-11-22「t8 的模型调用纳入 FIX-15 的整次调用截止时间（synthesis.ts 现在不带超时）」 |
| 拍板 | G1 A、G2 A、G4 C（Lucas 2026-11-22）；**G3 A：协调会话 2026-11-29 按推荐定，Lucas「按照你的推荐来做」授权——不等生产耗时分布**，`docs/acceptance/fix-15/prod-check.sql` 改为合并后跑（§1、§10） |
| 分支 | `claude/zen-turing-azudvx-fix15`（已推送）：四件套 `45ea769f` → 合入 main `ddedf833`（合并提交 `91a4358a`，含 FIX-12、FIX-20 等 644 个提交，无冲突）→ 实现 `9a178473` → 报告 `ab0655ad` → 协调会话合入 main `400c7187`（`bc71287f`，审查快照）并推送 → 合入 main `8566742c`（`c3e7c257`，含 BIDPAGE-2 #608 及其归档 #613，无冲突）→ 多维审查修订（§13）→ 协调会话合入 main `5c9fc938`（`00bb313d`，带进 TREE-5 #615 / 归档 #616；挑错复核快照）→ 协调会话合入 main `51da1df7`（`f90bea6c`，带进 FIX-19 #610；TASKFLOW 冲突按「FIX-19 一组在前、FIX-15 一组在后」两份都留）→ 合入 main `25b98d7d`（`fbb3aa1e`，FIX-19 归档 #618，无冲突）→ 挑错复核修订（§13.6）→ 协调会话合入 main `cb5f912b`（`e494749d`，带进 TREE-6 #617 及其归档 #620、交接第五十八次 #619，无冲突；§5.x） |
| PR | **#614**（2026-11-30 合并，合并提交 `a4844014`）；archive `2026-11-30-workforce-invocation-deadline`（归档小 PR ARCHIVE_PR；归档后主规格 176 / 176）。FIX-19 已合并（#610 `51da1df7`，归档 #618），见 §8 |
| 性质 | 改冻结区 `agent-runtime-v2` 里已有的 6 个文件（不新增冻结区文件、不新增被禁止方向的引用，冻结区不引用 openai 包）、新增 `src/lib/ai/abort-error.ts`（冻结区外）、`workforce-runtime` 的处理器 / 综合汇总 / 自触发、`tender-workforce/tools.ts` 的风险分析旧分支与 `job-failure-surfacing.ts` 的一条已知标记、cron 路由。零 schema、零新模型调用点、没有新出站、没有新事件类型、运行时架构基线一行不改（`computeBaseline` 清单修订前后逐项相同）。**没有开关——合并即在生产生效** |

## 0. 一句话

**白话**：平时看不出变化。一键分析的第 8 步「综合汇总」偶尔会晚 15 秒到 2 分钟才做完（这一次的时间不够，交给下一次接着做，不再被平台强制结束、不算失败）。同一步被这样打断第 4 次起，卡片上会出现「正在第 N 次重试」那句；最坏的情况是综合汇总被跳过、卡片写「AI 没有返回可用的结果」，但招标分析结果照常出来。同时点几个项目时，后点的那几个卡片会一直显示「AI 分析中 · 0/9 个任务完成」、没有「当前」——那是在排队，不是卡住，前面的跑完会自动开始。

以前：一次 `/api/cron/agent-runs` 调用（预算 240 秒，平台 300 秒强制结束）里，认领下一个任务、开始下一轮，以及第 8 步综合汇总、规划、风险分析旧分支、核验四处模型请求都不看整次调用的截止时间；综合汇总的请求连超时都没有，晚开工就会被平台强制结束，被强制结束两次这一步就失败。现在：四类请求都带上不越过「截止 − 15 秒」的超时，可用时间不够就不发；综合汇总与风险旧分支被截止中止（或没发出）时这一步回到待执行、不消耗尝试次数、任务交还队列，下一次调用接着做；同一步被截断累计满 3 次后再被截断才按失败计次；规划被截止时交还队列、不清零任务尝试次数（同一个任务的规划请求最多 8 次）；剩余不足 80 秒不再认领、不足 60 秒不开新一轮；cron 响应与自动化运行记录报告留下的工作，并沿用链式自触发接着跑。

2026-11-22「12-3 Indoor Canadian Flag」那次第 8 步失败**不是**这个原因（OpenAI 429「no credits remaining」，模型账户余额不足），归 FIX-20，本 change 不修它；之后同类失败的结果不变（隔离库与单测都有用例）。

术语：「整次调用」= 一次 `/api/cron/agent-runs` 请求，时间预算 240 秒（平台 300 秒强制结束）；「截止」= 这次调用开始后 240 秒；「截断 / 被截止中止」= 模型请求因「截止 − 15 秒」到点被本方中止；「没发出」= 剩余时间不够开工门槛、这次不发请求；「让出」= 这一步回到待执行、不算失败、任务交还队列等下一次调用；「时间片」= 处理器认领一个任务后推进的一段（最多 6 轮、45 秒）；「一轮」= 处理器驱动执行器推进一次；「隔离库」= 本机专门跑测试的数据库，和生产无关；「本机假模型服务」= 测试里只监听 127.0.0.1 的假 OpenAI 服务。

## 1. 生产事实（**合并后跑，结果补进本节**）

本会话没有生产库权限。G3 按协调会话 2026-11-29 的决定不等数据（理由见 §10）。`docs/acceptance/fix-15/prod-check.sql`（全文在 `BEGIN READ ONLY; … ROLLBACK;` 里，只有 SELECT；文件头列了每段的输出列）由有生产只读权限的人（Lucas 或 Evan）在合并部署后跑，结果贴回协调会话，由协调会话补进本节：

- **A 段**（A1–A3）：确认「12-3」那次第 8 步的失败原因。那条记录写于 2026-11-22（FIX-20 还没合并），预期整行：`job_status = needs_human`、`job_error_code = blocked_graph`、`t8_error_code = synthesis_failed`、`t8_error_prefix = SYNTHESIS_MODEL_FAILED`、`t8_synthesis_model_failed` 与 `t8_quota_or_rate_limit` 为真（`t`）、`t8_aborted_or_timeout` 与 `t8_deadline_repeated` 为假（`f`）、`t9_status` 待开始（`pending`）、`analysis_status = AGENT_FAILED`；A2 里那次 `tool.failed` 同样 `synthesis_model_failed`、`quota_or_rate_limit` 为真。A 段三处都只出错误码、开头的大写代码与布尔列，全文件不出错误原文（挑错复核 F3）。若 t8 的错误码是 `stale_running_exhausted`（两次被 300 秒强制结束），照实更正原因：那正是本 change 要防的情形。FIX-20 报告 §11 也看这一次 A 段，同一次跑完即可。
- **B 段**：合并后第一次照原样跑（部署前 120 天；部署后才跑的，按 §10 第 2 条在 B 段四处「-- :since」那一行后面加上限、只看部署之前），看改动前的历史分布（B1 第 8 步与第 5 步只读投影 / 旧分支调模型每次尝试的耗时分布；B2 最长的 20 次；B3 规划，带出耗时最长的几个 Job ID；B4 规划阶段任务级重试的 Job 数与次数、因截止交还的次数）。这一次的成功耗时 `p99_s` 是调值时新值的来源（§10 第 2 条），结果要留进本节。一周后那一次把时间窗换成部署时刻之后，只用来判断要不要调。
- **C 段**（新增，§11 写了怎么看）：C1 错误以 `INVOCATION_DEADLINE_REPEATED` 开头的失败；C2 一次调用自己候选名单里的任务在 t+160 秒之后被认领（应为 0 行）；C3 同一步连续 `deadline_skip` 超过 2 次的；C4 自动化运行记录元数据里的两个新计数。

（待补：A、B、C 段结果、按规则得出的结论。）

## 2. 做了什么

1. **判定放在一处**（D1）：`src/lib/agent-runtime-v2/flags.ts` 加常量（安全余量 15 秒、认领门槛 80 秒、开轮门槛 60 秒、退化门槛 10 秒、截断上限 3 次、四类调用的上限 / 开工门槛、两句满次数后的错误信息）和四个纯函数，不引用任何模块；第五个纯函数在冻结区外的 `src/lib/ai/abort-error.ts`：
   - `hasInvocationTimeFor("claim" | "round", 预算)`：剩余时间够不够；预算本身小于门槛时门槛退为 10 秒；不带预算恒为真。
   - `planInvocationModelCall(类别, 预算)`：这次请求发不发、超时多少（min(上限, 截止 − 15 秒 − 现在)）、截止是否起作用（开工时就定下）；预算 − 15 秒小于开工门槛时开工门槛退为 10 秒。
   - `readInvocationDeadlineCuts` / `nextInvocationDeadlineCuts`：从步骤 `evidenceJson.continuation.deadlineCuts` 读已有次数；这次是截断就 +1，已满 3 次再截断转为失败；其它情形次数原样保留。
   - `isInvocationAbortError(err)`（`src/lib/ai/abort-error.ts`）：SDK 的 `APIUserAbortError` 实例，或名为 `AbortError` 的错误（读响应体时被中止的 DOMException、测试注入口）；不看文案。SDK 自己的连接超时、429 限流 / 余额不足、费用预检拒绝都不算。
2. **第 8 步综合汇总（首要）**（D2）：批路径把预算交给综合汇总；可用时间不足 60 秒不发，返回 continuation（`INVOCATION_DEADLINE` / `deadline_skip`）；请求以「被中止」结束且开工时截止在起作用，返回 continuation（`deadline_cut`，`ok` 为 true，与 t3 让出同形）；180 秒上限到点、429、400、输出不合格照旧返回错误。
3. **累计次数**（D6）：执行器在让出分支之前用纯函数算次数；满 3 次再被截止就把这次结果换成 `{ ok: false, error: "INVOCATION_DEADLINE_REPEATED: 此前已至少 3 次因整次调用剩余时间不够被中断，这次再被中断，按失败计一次尝试" }`，走既有失败分支（错误码由 FIX-20 的归类回调给出，第 8 步为 `synthesis_failed`）；任何让出写 `evidenceJson.continuation` 时都带上 `deadlineCuts`，不清零。
4. **规划**（D3）：处理器把预算交给规划（上限 90 秒、开工门槛 40 秒）；被截止中止或没发出时，规划返回带 `invocationDeadline: "cut" | "skip"` 的失败，处理器不写计划、不跑轮次，走既有的交还队列，任务尝试次数**回到认领前**（不清零、不累计）；截断次数 `metadata.plannerDeadlineCuts` 在同一次带防栅栏的交还写入里重读 metadata 后合并写入；满 3 次后再被截止就抛 `INVOCATION_DEADLINE_REPEATED: 规划此前已至少 3 次…按失败走任务级重试`，走既有任务级重试。同一个任务的规划请求最多 8 次（截断 3 次 + 任务级尝试 5 次）。
5. **风险分析旧分支**（D4）：用工具上下文里的 `ctx.executionBudget`，规则同综合汇总（180 / 60 秒）；投影分支不调模型，不变。
6. **核验**（D5）：`process.ts` 两处核验调用传预算；需要模型复核时上限 60 秒、可用时间不足 20 秒不发，没发出或被中止都按确定性结论（与复核出错时的既有处理相同）。
7. **认领与开轮门槛**（D7）：认领前剩余不足 80 秒就停止认领（这个与其后的候选原样留在队列里，不写任何状态或事件，计 `skippedForBudget`）；每轮开头（排在时间片 45 秒判断、续租与 FIX-20 的降级调用之前）剩余不足 60 秒就结束时间片，走既有交还队列，交还事件 payload 带 `invocationDeadline: true`、内部事件标题写「整次调用剩余时间不够，交还队列继续」，时间片结果标 `deadlineRequeued`；这一时间片有进展（写过计划或开始过一轮）时任务尝试次数置 0，既没写计划、也一轮都没开始时回到认领前。
8. **报告与接续**（D8）：`processQueuedWorkforceJobs` 多返回 `skippedForBudget`、`deadlineContinuations`；路由响应的 `workforce` 对象整体带出，自动化运行记录元数据加 `workforceSkippedForBudget`、`workforceDeadlineContinuations`；「留下的工作」由 `self-trigger.ts` 的纯函数 `continuationTriggerInputFrom` 算（未认领 + 因截止交还），`shouldFireContinuationTrigger` 多一个可选输入 `deadlineLeftovers`，与「有让出」任一大于 0 即满足第 1 层，其余四层不变（G2 = A）。
9. **停止原因白话**：招投标停止原因的已知标记认 `INVOCATION_DEADLINE_REPEATED`，写「单次调用超时」（与 SDK 超时同一句，`job-failure-surfacing.ts`）。第 8 步满次数后被 FIX-20 降级时，降级说明按错误码 `synthesis_failed` 仍写「AI 没有返回可用的结果」——改它会牵动 FIX-20 的规格，本 change 不动（三处说法不一，后续 15）。
10. **测试注入口**：规划、核验各加一个仅 `NODE_ENV=test` 生效的注入口（存在 `globalThis` 的 Symbol 键上，非测试环境调用即抛错）；综合汇总与风险分析的既有注入口多收一个 `timeoutMs` 参数。

## 3. 改了哪些文件

| 文件 | 改动 |
|---|---|
| `src/lib/agent-runtime-v2/flags.ts` | 常量与四个纯函数，不引用任何模块 |
| `src/lib/ai/abort-error.ts`（新，冻结区外） | 「被中止」的判定，只取 `openai` 包的错误类 |
| `src/lib/agent-runtime-v2/adapters.ts` | `ToolContinuation.reason` 多一个取值 `INVOCATION_DEADLINE`（`TIME_BUDGET_YIELD` 保留） |
| `src/lib/agent-runtime-v2/executor.ts` | 批路径：综合汇总传预算；让出分支之前算累计次数、满 3 次转失败；让出写 `deadlineCuts`。单步路径不改 |
| `src/lib/agent-runtime-v2/planner.ts` | 接收预算、带超时、截止标记；测试注入口 |
| `src/lib/agent-runtime-v2/verifier.ts` | 模型复核接收预算、带超时、时间不够不发；测试注入口 |
| `src/lib/agent-runtime-v2/process.ts` | 两处 `verifyRuntimeV2Run` 传预算 |
| `src/lib/workforce-runtime/synthesis.ts` | 接收预算、带超时、截止 continuation；结果类型加 continuation；注入口多收 `timeoutMs` |
| `src/lib/workforce-runtime/processor.ts` | 认领门槛、开轮门槛（排在 45 秒判断之前）、规划传预算与截止交还；交还队列收成时间片内的局部函数（两处共用；没有进展的交还不清零尝试次数；规划截断次数在 `fence.guard` 里重读 metadata 合并）；两个计数 |
| `src/lib/workforce-runtime/self-trigger.ts` | 纯函数 `continuationTriggerInputFrom`；判定多一个可选输入 `deadlineLeftovers`，头注释第 1 层改写 |
| `src/lib/tender-workforce/tools.ts` | 风险分析旧分支用 `ctx.executionBudget`；注入口多收 `timeoutMs` |
| `src/lib/tender-workforce/job-failure-surfacing.ts` | 已知标记加 `INVOCATION_DEADLINE_REPEATED` →「单次调用超时」 |
| `src/app/api/cron/agent-runs/route.ts` | 两个计数进元数据；用 `continuationTriggerInputFrom` 交给自触发判定 |
| `src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts`（新） | 纯函数 / 注入口 / 源码断言，130 项；注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（都带 `NODE_ENV=test`） |
| `src/lib/workforce-runtime/__tests__/invocation-deadline-real-sdk.test.ts`（新） | 本机假模型服务上的真实 SDK 链路，12 项，约 15 秒；注册进两份脚本（都带 `NODE_ENV=test`） |
| `src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts`（新） | 隔离库端到端，83 项，约 60 秒；只注册进 `scripts/test-all.sh` |
| `src/lib/workforce-runtime/__tests__/prod-check-fix15-db.isolated.test.ts`（新，挑错复核） | `prod-check.sql` 的隔离库回归：放夹具、B / C 段时间起点换成夹具自己的，逐段对行、再原样整份跑，22 项；要本机有 psql，没有就跳过；只注册进 `scripts/test-all.sh`（带 `NODE_ENV=test`） |
| `src/lib/workforce-runtime/__tests__/fake-model-server.ts`（新，测试辅助） | 只监听 127.0.0.1 的假模型服务 |
| `docs/acceptance/fix-15/prod-check.sql` | 文件头写明输出列与时间窗替换；A3 只看数字员工任务、不出错误原文；B3 带出 Job ID；加 C 段。挑错复核后：A 段只出错误码、开头的大写代码与布尔列，全文件不出错误原文；B4 只数任务级重试、截止交还单独一列；C1 写准来源；C2 的认领归到这一次调用 |
| `docs/QINGYAN_TENDER_OBS_P1_LATENCY_REPORT.md` | 「防风暴五层」第 ① 条原句后补一句 FIX-15 的条件（原句不改） |
| `openspec/changes/workforce-invocation-deadline/*` | 见 §7 |
| `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` | FIX-15 一行（`[~]`，PR #614 待合并）与 15 条后续 |

不改：`prisma/**`、`vercel.json`、`openspec/config.yaml`、`openspec/specs/**`、`.claude/launch.json`、`package*.json`、`src/lib/ai/client.ts`、`src/lib/runtime-architecture/runtime-architecture-baseline.json`、`docs/QINGYAN_TENDER_FLOW_HANDOFF.md`。

## 4. 测试：改动前 / 改动后

### 4.1 第一轮（实现）

两个新测试先写好，在改动前的代码（合入 main 后的 `91a4358a`）上跑：

- `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts`：**20 通过，35 失败**（纯函数不存在时，依赖它们的整组用例不执行，所以改动前只跑到 55 项）。摘录：
  ```
  ✗ flags.ts 导出门槛与单次模型请求的纯函数
  ✗ 剩 100 秒时开始综合：请求带超时约 85 秒（可用时间 = 截止 − 15 秒 − 现在） [{}]
  ✗ 模型一直不返回、到点被中止 → 返回 continuation（INVOCATION_DEADLINE / deadline_cut），不返回错误 {"ok":false,"error":"SYNTHESIS_MODEL_FAILED: This operation was aborted"}
  ✓ 剩 100 秒时模型账户余额不足（429 no credits remaining）→ 返回错误、不返回 continuation
  结果: 20 通过, 35 失败
  ```
- `NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-db.isolated.test.ts`（隔离库 `qy_iso_fix15`）：**10 通过，37 失败**，复现了要修的现象（只剩 79 秒仍认领；只剩 59 秒仍开轮；第 8 步不带超时、同一次调用里被中止两次就用尽尝试、被 FIX-20 降级）。
  说明：那一次改动前运行里规划与核验没有测试注入口，走了真 `createCompletion`（测试已删掉 `OPENAI_API_KEY`），10 次请求都以 `Connection error.` 失败、没有成功出站。之后测试把模型服务指到本机（现在是本机假模型服务），改动后的运行没有任何请求绕过注入口（隔离库测试最后有断言）。

第一轮改动后：CI 单测 110 / 0、隔离库 47 / 0。

### 4.2 第二轮（多维审查修订）

先按清单补测试，在第一轮的代码（合入 main `8566742c` 之后的 `c3e7c257`）上跑，确认该红的红：

| 测试 | 修订前的代码 | 修订后 | 修订前不过的是 |
|---|---|---|---|
| `invocation-deadline.test.ts`（CI） | 113 过 / 11 不过 | 127 / 0 | S2（判定的位置、冻结区不引 openai）、U7（两句错误信息）、U8（停止原因「单次调用超时」）、T6（「留下的工作」纯函数） |
| `invocation-deadline-real-sdk.test.ts`（新，CI） | 11 过 / 1 不过 | 12 / 0 | S2（判定的位置）；两种中止形态、综合 / 规划的真实路径本来就对 |
| `invocation-deadline-db.isolated.test.ts`（隔离库） | 63 过 / 13 不过 | 76 / 0 | S1 / C4（三种没有进展的交还把尝试次数清零；规划普通失败与截断交替 20 次还没停；截断与没发出交替时尝试次数回跳到 0）、C3（规划期间别处写入的 metadata 键被盖掉）、C2（时间片 45 秒用满时剩余也不足、却不计「因截止交还」）、U7、U11（事件标题）、T6 |

本来就过的新用例（风险分析旧分支一组、时间流逝 G1 / G2、租约被接管时规划交还不落库、两处核验、核验与风险旧分支的真实路径、`APIUserAbortError` 形态、开工时定下「截止是否起作用」、「排队中」投影）是为了抓审查时存活的变异，见 4.3。

第二轮补测试时发现一处测试自己的坑：隔离库测试里用 `await import("openai")` 动态取 `APIUserAbortError`，在 tsx 下拿到的是另一份模块实例，`instanceof` 不成立；改成文件头静态引入（与 `client.ts`、`abort-error.ts` 同一份）。生产代码里三处都是静态引入，不受影响；真实 SDK 测试也证实 `client.ts` 抛出的错误能被认出。

### 4.3 变异复核

工具：审查员的变异定义（`scratchpad/reviews/fix15rv-mut-tools/`、`fix15rv-spec-logs/mut/`）按修订后的代码改写成同样的变异（定义与日志在 `scratchpad/fix15impl-mut/`，不动审查员的目录），每个变异跑三个测试：CI 单测（U）、真实 SDK（R）、隔离库（D）。不变异时三个都全过（127 / 12 / 76）。

结果：**24 个变异全部被抓住**（清单点名的 16 个 + 规格维度 M5–M10 + 审查时已被抓住的 M78 + 本轮修订的 4 个反向变异）。审查快照上存活的变异都已被行为测试抓住，没有只靠源码断言才抓住的。

| 变异 | 改了什么 | 审查快照上 | 修订后被哪个测试抓住（首条失败的断言） |
|---|---|---|---|
| M15（= 规格 M9） | `deadlineContinuations` 不累计 | 存活 | 隔离库 [8] G1「规划截止交还计入 deadlineContinuations，不计入 yieldedContinuations」 |
| M51 | 综合的真实请求不带 `timeoutMs`（注入口仍带） | 存活 | 真实 SDK ②「综合汇总：约 12 秒时被本方中止 → deadline_cut」（拿到的是假服务 16 秒后的 400）；CI 源码断言（锚定 `createCompletion({…})`） |
| M54 | 规划的真实请求不带 `timeoutMs` | 存活 | 真实 SDK ②「规划：约 12 秒时被本方中止 → invocationDeadline: "cut"」；CI 源码断言 |
| M61 | 规划交还的 metadata 改用不带防栅栏的 `db.agentRun.update` 另写 | 存活 | 隔离库 [5]「规划期间别处写入的键保留」与 [9]「租约被接管：plannerDeadlineCuts 不落库」 |
| M64 | 核验的真实请求不带 `timeoutMs` | 存活 | 隔离库 [6]「核验真实路径：由本方在约 12 秒时中止」（假服务看到的是自己 16 秒收场）；CI 源码断言 |
| M65 | `process.ts` 第二处核验（`ready_for_verification`）不传预算 | 存活 | 隔离库 [6]「剩 30 秒、最后一步刚做完：同样不发复核请求」 |
| M66 | 风险旧分支没发出改成失败 | 存活 | 隔离库 [7]「剩 70 秒：不发、阶段 deadline_skip」；CI 源码断言 |
| M67（= 规格 M7） | 风险旧分支被截止中止改成失败 | 存活 | 隔离库 [7]「剩 100 秒：回到待执行、deadline_cut」等 6 条 |
| M68 | 风险旧分支的真实请求不带 `timeoutMs` | 存活 | 隔离库 [7]「风险旧分支真实路径：由本方在约 12 秒时中止」；CI 源码断言。注入口那条「超时不超过剩余 − 15 秒」抓不住它（注入口照样收到超时），只有真实路径抓得住 |
| M69（= 规格 M5） | 风险旧分支去掉 `deadlineBound` | 存活 | 隔离库 [7]「剩 230 秒：180 秒上限到点按失败计一次尝试」 |
| M72 | 「留下的工作」恒 0（审查时改在路由里；T6 抽成纯函数后改在 `continuationTriggerInputFrom` 里） | 存活 | CI「只有因截止交还的时间片 → 安排自触发」；隔离库 [8] G1 同一个判定 |
| M73 | `createCompletion` 不把 `signal` 传给 SDK | 存活 | 真实 SDK ①「hang：约 400 毫秒后抛 APIUserAbortError」（挂住）；隔离库 [6] [7] 真实路径 |
| M74 | `createCompletion` 计时器到点不 abort | 存活 | 同 M73 |
| M75 | 认领门槛只在第一个候选前看一次 | 存活 | 隔离库 [8] G1「第一个任务被截止交还后只剩 70 秒：其后的候选都不认领」 |
| M76 | 开轮门槛只在第 0 轮看 | 存活 | 隔离库 [8] G2「第 1 轮因只剩 59 秒不开」与 45 秒用满那条 |
| M77 | 综合在中止时重新量剩余（< 195 秒算截止） | 只被源码断言抓住（「综合汇总不读 deadlineAt」） | 隔离库 [4b]「剩 230 秒开工、中止时只剩 100 秒：仍按失败」（行为）；CI 源码断言仍在 |
| M78 | 让出写 `evidenceJson` 时次数清零 | 被抓住 | 隔离库 [3] [4] 9 条 |
| 规格 M6 | 风险旧分支不看开工门槛（时间不够也发） | 存活 | 隔离库 [7]「剩 70 秒：不发风险分析请求」 |
| 规格 M8 | 风险旧分支没发出时阶段写成 `deadline_cut` | 存活 | 隔离库 [7] 同上；CI 源码断言 |
| 规格 M10 | 因截止交还混进 `yieldedContinuations` | 存活 | 隔离库 [8] G1（`yieldedContinuations === 0`） |
| N1（本轮） | 没有进展的交还仍清零尝试次数（撤回 S1 / C4） | — | 隔离库 [2]「认领前 2 次：第 0 轮就被挡下后仍为 2」、[5]、[5b] |
| N2（本轮） | 开轮门槛排回 45 秒判断之后（撤回 C2） | — | 隔离库 [8]「时间片预算用满、整次调用只剩 50 秒：标因截止交还」 |
| N3（本轮） | 规划交还拿认领时的 metadata 整份盖回（撤回 C3） | — | 隔离库 [5]「规划期间别处写入的键保留」 |
| N4（本轮） | 步骤满 3 次后的错误信息改回旧措辞（撤回 U7） | — | CI「步骤转为失败时的错误信息」；隔离库 [4] 两条 |

规格维度的 M5 与 M69、M7 与 M67、M9 与 M15 是同一处同样的改法，各算一次。等价重构 R01（认领门槛先取局部变量）、R02（核验 `if` 加花括号）、R03（风险旧分支 continuation 先建常量）在放宽后的源码断言下不再误报（T7）。

### 4.4 第三轮（挑错复核修订）

先补测试，在合入 `25b98d7d` 后的 `fbb3aa1e`（第二轮的代码与 SQL）上跑，确认该红的红：

| 测试 | 修订前 | 修订后 | 修订前不过的是 |
|---|---|---|---|
| `invocation-deadline.test.ts`（CI） | 128 过 / 2 不过 | 130 / 0 | Y8：两句错误信息的原文（「此前已至少 3 次」） |
| `invocation-deadline-real-sdk.test.ts`（CI） | 12 / 0 | 12 / 0 | 没有改 |
| `invocation-deadline-db.isolated.test.ts`（隔离库） | 81 过 / 2 不过 | 83 / 0 | Y8：[4] 第 4、5 次截断的错误信息原文 |
| `prod-check-fix15-db.isolated.test.ts`（新，隔离库） | 换回第二轮的 SQL：11 过 / 11 不过 | 22 / 0 | A1 / A2 有错误原文列（`job_error_message`、`t8_error_message`、`error_800`）、没有布尔列；A3 没有开头代码列；B4 只重试过 1 次的任务 `requeues` 得 3；C1 第 4 列叫 `eventType`；C2 报了 inv1 3 次、inv2 1 次（都不属于它们）；输出里有错误原文 |

补的用例里有几条在修订前的代码上本来就过，行为本来就对，补它们是为了把对外行为钉进规格、抓存活的变异：

- Y4：[5] 此前有过任务级重试（尝试次数 2、错误码 `model_failed`）时，规划被截止交还后 `projectJobStatus` 为 `WORKING`（「进行中」）。
- Y5：[8] 规划（确定性模板，不调模型）写了计划、第 0 轮之前只剩 59 秒 → 尝试次数 0。
- Y6：[7] 风险旧分支累计截断 3 次后再被截止、尝试用尽 → 任务停下；分析记录 `errorMessageSanitized`、项目卡片（`getTenderWorkforceAnalysisStatus` 的 `latestAnalysisRun.failureReason`）、失败通知 `summary` 都说「单次调用超时」、不带错误码；CI 单测另断言停止原因那一句。
- Y7：CI 单测补 `tickBudgetMs` 为 0、−1、+Infinity、−Infinity（还有 `deadlineAt` 为 ±Infinity）时，认领 / 开轮恒为真、模型请求照常发、不带超时（代码本来就按不带预算处理）。

变异重做（在新代码的副本上，复核员的变异定义 `fix15xc-work/specs/`，不动其目录）：

- **M28**（删掉写计划之后的 `progressed = true`）：隔离库 **82 过 1 不过**——「这一时间片写过计划（有进展）：任务尝试次数置 0（不是回到认领前的 2）」拿到 2。被抓住。
- **M21**（删掉交还事务里的状态检查）：隔离库 83 / 0、CI 130 / 0，仍存活。不改：`fence.guard` 本身在同一事务里断言租约未变、状态不是 `cancelled`，别的写入方把状态改离进行中时都会清掉或换掉租约，这一行是冗余的一层，保留作纵深防御（design Risks、§12）。

已知限制（挑错复核 F9 / F10，不改；design Risks 同步）：

- 时间预算本身在 [60, 80) 秒时，认领门槛已退为 10 秒、开轮门槛还是 60 秒：剩 10–60 秒的认领会成功、随即被开轮门槛挡下交还（没有进展，尝试次数回到认领前）。生产两处入口都是 240 秒，碰不到。
- `deadlineRequeued` 不看交还写入是否成功：租约被接管、写不进去时照样标（同时标 `lostLease`），计入 `deadlineContinuations`，最多多安排一次链式自触发。与既有 `yielded` 同一做法。
- M21 见上。

### 4.5 触碰模块的已注册测试

（隔离库 `qy_iso_fix15`，命令见 `scripts/test-all.sh`；第二轮修订后重跑，通过数与开工前逐项相同。）

| 测试 | 开工前 | 修订后 |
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

### 5.1 第三轮（挑错复核修订后；最后一次合入 main `25b98d7d` 之后）

（在 `b173e016` 之上、本轮全部改动的工作区里跑；之后的提交只把这些改动连同本报告提交，没有别的改动。）

| 项 | 结果 |
|---|---|
| `npm test < /dev/null`（全量；新建专用隔离库 `qy_full_fix15r3`、`prisma migrate deploy` 后跑，跑完已删库） | **`783/793 通过, 10 失败`**，10 项与既有失败清单逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB；偶发清单（Supplier Intel S1 T20、网站询盘并发认领、CAL-1、FLOW-H1、sanitize-html）这次都过。`run_test` 793 个（第二轮 787 个：合入 TREE-5 与 FIX-19 多了 5 个，加本轮新测试 1 个）。四个 FIX-15 测试在全量里 130 / 0、12 / 0、83 / 0、22 / 0；全量里的测试注册校验（已注册 752 个）与 TypeScript 类型检查都过 |
| CI 环境变量下 `npm run test:ci`（`DATABASE_URL` 指向不存在的 CI 库、`NODE_ENV=test`、不设 `DATABASE_ENVIRONMENT`） | 末行 `CI unit subset PASS`，退出码 0（`invocation-deadline.test.ts` 130 / 0、`invocation-deadline-real-sdk.test.ts` 12 / 0；其中的运行时架构守卫与测试注册校验也过） |
| `npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` | PASS（无新增 error 指纹；相对基线少 15 处 error；「PR 改动文件」附加检查照旧因浅克隆跳过）；另对本轮改动的 5 个源码 / 测试文件直接跑 `npx eslint`：0 条 |
| `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS`（repo conformance 9 / 0）；冻结区这一轮只改了 `flags.ts` 两句错误信息的文字，引用不变 |
| `bash scripts/check-test-registry.sh` | OK（已注册 752 个；历史欠账 66 条） |
| `openspec validate workforce-invocation-deadline --strict` | valid |
| `openspec validate --specs --strict` | 174 / 174（合入 FIX-19 的归档后 main 有 174 个） |
| 归档演练（把 `openspec/` 复制到 scratchpad → `openspec archive workforce-invocation-deadline --yes` → `openspec validate --specs --strict`，演练副本已删） | 新建 `agents/workforce-invocation-budget`（+11）；归档后 175 / 175；主规格 11 条要求、35 个场景 |
| 三个 FIX-15 测试单跑（隔离库 `qy_iso_fix15`） | `invocation-deadline.test.ts` 130 / 0；`invocation-deadline-real-sdk.test.ts` 12 / 0；`invocation-deadline-db.isolated.test.ts` 83 / 0；另 `prod-check-fix15-db.isolated.test.ts` 22 / 0 |
| 变异 M28 重做 | 被抓住（隔离库 82 过 1 不过，§4.4） |
| `git diff origin/main...HEAD -- prisma/ vercel.json src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/ai/client.ts openspec/config.yaml openspec/specs docs/QINGYAN_TENDER_FLOW_HANDOFF.md .claude/launch.json package.json package-lock.json` | 空 |

触碰模块的已注册测试在这次全量里都过：`t5-p11-resumability` 44、`obs-p1-latency-self-trigger` 27、`step-failure-visibility` 132、`job-failure-surfacing` / `-db` 57 / 21、`synthesis-degrade-db` 55、`t1b-integration` 43（FIX-19 加了 3 条，原来 40）、`phase2a-*` 七个 26 / 16 / 7 / 13 / 31 / 10 / 16、`p0-execution-alignment` 58、`phase2b2-*` 三个 32 / 36 / 24、`phase2c1-pause-resume` 26、`t5-plan-seam` 37。

### 5.2 `prod-check.sql` 放夹具真跑（隔离库 `qy_iso_fix15`）

`prod-check-fix15-db.isolated.test.ts` 的夹具（复核员 `fix15xc-tools/prodcheck-fixture.ts` 的做法，并进了测试）：「12-3」那次（2026-11-22 21:30 UTC 建，t8 以 `SYNTHESIS_MODEL_FAILED: 429 no credits remaining` 失败）；一个近期招投标任务 B（t8 截断让出 1 次、失败 2 次，第 2 次是 REPEATED；t5 连续 3 次没发出）；一个规划任务 P（建任务 → 规划被截止交还 1 次 → 任务级重试 1 次 → 写出计划；最后 `errorMessage` 写成规划的 REPEATED）；三次 agent-runs 调用 inv1（名单 B、O、S，S 因时间不够没认领）/ inv2（名单 O，比 inv1 晚开始）/ inv3（名单 V），认领 S、O、P 落在 inv1 的 t+160 秒之后，V 落在 inv3 的 t+170 秒。B / C 段的时间起点换成夹具自己的（远在以后），A 段照文件。逐段跑的实际输出（任务 ID 换成夹具里的代号）：

```
A1  job_id | job_status | job_error_code | job_error_prefix | job_quota_or_rate_limit | job_aborted_or_timeout | job_attempts | … | t8_status | attemptCount | maxAttempts | t8_error_code | t8_error_prefix | t8_synthesis_model_failed | t8_quota_or_rate_limit | t8_aborted_or_timeout | t8_deadline_repeated | startedAt | completedAt | t9_status | t9_error_code | analysis_status | analysis_error_code
    A | needs_human | blocked_graph |  | f | f | 0 | … | failed | 2 | 2 | synthesis_failed | SYNTHESIS_MODEL_FAILED | t | t | f | f | 2026-11-22 21:38:00 | 2026-11-22 21:40:31 | pending |  | AGENT_FAILED |
A2  sequence | createdAt | eventType | step_key | attempt | tool_call_id | error_code | error_prefix | synthesis_model_failed | quota_or_rate_limit | aborted_or_timeout
    4 | （建任务，当天）| job.queued |  |  |  |  |  |  |  |
    5 | 2026-11-22 21:35:00 | job.claimed |  |  |  |  |  |  |  |
    6 | 2026-11-22 21:38:00 | tool.started | t8_synthesis |  | t8_synthesis:1 |  |  |  |  |
    7 | 2026-11-22 21:40:31 | tool.failed | t8_synthesis | 1 | t8_synthesis:1 | synthesis_failed | SYNTHESIS_MODEL_FAILED | t | t | f
A3  2026-11-22 21:40:31 | A | t8_synthesis | synthesis_failed | SYNTHESIS_MODEL_FAILED | t | f
B1  t5_legacy_or_unknown | yielded | 3 | 1.0 | 1.0 | 1.0 | 1.0 | 1.0 | 1.0 | 0 | 0 | 0 | 0
    t8_synthesis | failed | 2 | 100.0 | 140.6 | 173.1 | 177.1 | 180.4 | 181.2 | 2 | 1 | 1 | 0
    t8_synthesis | yielded | 1 | 175.0 | 175.0 | 175.0 | 175.0 | 175.0 | 175.0 | 1 | 1 | 0 | 0
B2  6 行，第一条 B | t8_synthesis | … | tool.failed | 181.2
B3  sales | 1 | 50.0 | 50.0 | 50.0 | 50.0 | 1 | 0 | {P}
B4  domain | jobs | requeues | deadline_requeues
    sales | 1 | 1 | 1
C1  runId | step_key | error_at | source
    B | t8_synthesis | （T + 700 秒） | tool.failed
    P |  | （T + 2000 秒，任务 updatedAt） | job.errorMessage
C2  started_at | late_claims | sample_job_ids
    （inv3 开始时刻） | 1 | {V}
C3  B | t5_risk_analysis | 3
C4  （inv1 开始时刻） | schedule | 0 | 1 | 1 | 0 | true
```

- B4：只重试过 1 次的 P 得 `requeues = 1`、`deadline_requeues = 1`；同一夹具在第二轮的 SQL 上得 `requeues = 3`（复核员实测也是 3）。
- C2：只报 inv3；第二轮的 SQL 在同一夹具上报了 inv1 3 次（S、O、P 三次都不属于它）、inv2 1 次（P）。
- 全部 11 段与整份文件（换过时间起点的、原样的两遍，都带 `ON_ERROR_STOP`）都跑完；所有输出里搜不到 `no credits remaining`、`Request was aborted`、`前置步骤没有完成`、`此前已至少`、`（fixture）` 这几段错误原文。

### 5.3 第二轮（多维审查修订后，留作对照）

（在提交 `b213fc47` 上跑；main 合到 `8566742c`。之后的提交只改本报告与 `tasks.md`。）

| 项 | 结果 |
|---|---|
| `npm test < /dev/null`（全量；新建专用隔离库 `qy_full_fix15r2`、`prisma migrate deploy` 后跑） | **`777/787 通过, 10 失败`**，10 项与既有失败清单逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB；偶发清单（Supplier Intel S1 T20、网站询盘并发认领、CAL-1、FLOW-H1、sanitize-html）这次都过。`run_test` 787 个（第一轮 783 个：合入 main 多了 BIDPAGE-2 的，加本轮新测试 1 个）。三个新测试在全量里 127 / 0、12 / 0、76 / 0；全量里的 TypeScript 类型检查通过 |
| CI 环境变量下 `npm run test:ci`（`DATABASE_URL` 指向不存在的 CI 库、`NODE_ENV=test`、不设 `DATABASE_ENVIRONMENT`） | 末行 `CI unit subset PASS`，退出码 0（`invocation-deadline.test.ts` 127 / 0、`invocation-deadline-real-sdk.test.ts` 12 / 0；其中的运行时架构守卫与测试注册校验也过） |
| `npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` | PASS（无新增 error 指纹；相对基线少 15 处 error；本地浅克隆列不出相对 `sourceCommit` 的变更文件，「PR 改动文件」附加检查跳过）；另对本轮改动的 13 个文件直接跑 `npx eslint`：一处 `prefer-const`（隔离库测试里的 `riskBehavior`）已改，之后 0 条 |
| `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS`（基线未改；冻结区没有新文件；`agent-runtime-v2 → workforce-runtime` 的引用没有增加）；另用 `computeBaseline` 对修订前后两棵树各算一遍架构清单，逐项相同 |
| `bash scripts/check-test-registry.sh` | OK（已注册 747 个；历史欠账 66 条） |
| `npx openspec validate workforce-invocation-deadline --strict` | valid |
| `npx openspec validate --specs --strict` | 172 / 172 |
| 归档演练（把 `openspec/` 复制到 scratchpad → `openspec archive workforce-invocation-deadline --yes` → `openspec validate --specs --strict`） | 新建 `agents/workforce-invocation-budget`（+11）；归档后 173 / 173；要求正文最长 342 字 |
| `git diff origin/main...HEAD -- prisma/ vercel.json src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/ai/client.ts openspec/config.yaml openspec/specs docs/QINGYAN_TENDER_FLOW_HANDOFF.md` | 空 |
| `docs/acceptance/fix-15/prod-check.sql` 在隔离库上整份跑一遍（`psql -v ON_ERROR_STOP=1`） | 语法与列名都对（各段 0 行；生产才有数据） |

### 5.x 最后一次合入 main（`cb5f912b`：TREE-6 #617 及其归档 #620、交接第五十八次 #619）后重跑（协调会话，合并提交 `e494749d`）

| 门禁 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` / `bash scripts/test-runtime-architecture.sh` | PASS / PASS |
| `bash scripts/check-test-registry.sh` | OK（已注册 755） |
| `openspec validate workforce-invocation-deadline --strict` / `--specs --strict` | valid / 175 过 0 失败 |
| 归档演练（副本） | 新建 `agents/workforce-invocation-budget`（11 条要求、35 个场景），归档后 176 过 0 失败 |
| 调研树的 6 个隔离库测试（调研树作业也是数字员工作业，见 §8） | 15 / 25 / 33 / 40 / 93 / 118，全 0 失败 |
| CI 子集 | `CI unit subset PASS`，0 个 ✗ |
| `npm test`（新建的 `qy_full_fix15f`，跑完已删） | **787/797 通过、10 失败**，与基线逐条相同（来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB）；总数比 §5 多 4，是 TREE-6 带进来的新测试 |

## 6. 截图

不涉及界面（没有页面与组件改动）。

## 7. 与四件套的出入

第一轮：

1. **G3 前提取消**（协调会话 2026-11-29）：proposal、design、tasks 里「合并前跑 `prod-check.sql` B 段、按写死规则确认再合并」的说法都改成合并后跑。第一轮写的核对规则是「t8 或风险旧分支的 p95 超过 180 秒」，多维审查（U1）指出部署后超过 180 秒的请求一律被中止、按失败记，「成功耗时 p95 > 180 秒」按设计不可能成立，第二轮改成 §10 第 2 条的规则。
2. **行号**：design 引用的 `processor.ts`、`executor.ts`、`process.ts`、`tools.ts` 行号按合入 `ddedf833` 后、改动前的代码重核并改正；`projection.ts` 的「排队中」投影改为 `:107–111`。
3. **design 补了与 FIX-20 合并后代码的交互**一段，D6 补了 FIX-20 的三条让出分支断言与「转为失败」的写法。
4. **D3 的实现方式**：交还队列收成时间片内的局部函数 `requeueAsContinuation`，两处共用同一段带防栅栏的写入。
5. **规划没发出时不写 metadata**。
6. **注入口**用 `globalThis` 的 Symbol 键（design D9 原写「仿 `synthesis.ts`」的模块级变量）。
7. **自触发判定的新输入**名为 `deadlineLeftovers`。
8. **测试比四件套多的部分**：核验一组、FIX-20 协调一条；规格 6 个场景补了测试命令。
9. design Migration Plan 删掉一句与 `prod-check.sql` 现状不符的话（B2 的配对）。

第二轮（多维审查修订，逐条见 §13）：

10. **纯函数是五个**（P8）：design D1、proposal Impact、tasks 2.1 原写「四个」；第五个「被中止」挪到 `src/lib/ai/abort-error.ts`（S2），D1 标题与正文同步改。
11. **规划与开轮门槛的交还不再一律清零尝试次数**（S1 / C4）：规格要求 3、8 与场景改写，design D3 / D7 写明规划最坏 3 + 5 = 8 次，proposal What 同步。
12. **开轮门槛排在 45 秒判断之前**（C2）：规格要求 8 补「包括时间片本身的用时已到上限时」与一个场景，design D7 同步。
13. **规划截断次数在防栅栏写入里重读 metadata 合并**（C3）：design D3。
14. **两句错误信息**（U7）：规格要求 6 改成「此前已 3 次因整次调用剩余时间不够被中断、这次再被中断」（第三轮再改成「此前已至少 3 次」，见第 19 条）；规划单独一句写进 design D3（P11：任务错误码 `model_failed`、只在内部可见，规格不加）。清单 P11 写「沿用『这一步已累计 3 次…』」，与 U7「规划单独一句，不说『这一步』」冲突，按更具体的 U7 做。
15. **规格其它**：要求 3「首个时间片」改「还没有计划的时间片」（P7）；要求 11「审批后的恢复」改「旧 runtime_v2 审批后的同步续跑」（P6）；Purpose 补全不在保证之内的几项（P12）；要求 4 加「剩余时间不够」「180 秒上限到点」两个场景并改指隔离库（P2）；要求 9 加「规划被截止交还、第二个任务没认领」场景（P3）；要求 10 的场景改指隔离库行为测试（T3）。场景 25 → 32，要求正文最长 342 字。
16. **design 新增**：D1 键名保留的理由；D3 规划的两条否决；D6 降级后 `evidenceJson` 残留的处理（S6 / C5，保留）与停止原因白话；D9 真实 SDK 测试、注入口保留与被否决的「全部走假服务」（S5）；Risks 加 SDK `retry-after` 一条（C1）；Migration Plan「合并后」重写（U1 / U2 / U12 / S4）。
17. **prod-check.sql 改了**：第一轮说「不改它」；第二轮按 U1 / U12 / S4 改（时间窗可替换、A3 不出原文、B3 带 Job ID、加 C 段）。
18. **OBS-P1 报告补一句**（P9）：清单写「`yieldedContinuations > 0` 或 `deadlineContinuations > 0`」；实际条件还包括 `skippedForBudget`，照代码写成「`yieldedContinuations > 0`，或 `skippedForBudget + deadlineContinuations > 0`」。

第三轮（挑错复核修订，逐条见 §13.6）：

19. **规格**：要求 3 的「排队中」限定为此前没有任务级重试的，有过的照既有投影显示为「进行中」（F4）；要求 8 第二句改成「既没写计划、也一轮都没开始时回到认领前」，加「写了计划后第 0 轮之前只剩 59 秒」场景（F5）；要求 6 的错误信息改「此前已至少 3 次」，加「第 5 次及以后被截止中止」与「任务因此停下时的停止原因」两个场景（F9 / F6）。场景 32 → 35，要求正文最长 342 → 373 字（要求 3）。
20. **design**：D3「后果」分两种投影；D6 写「至少」的理由；D7 写明 `progressed` 置真的两处与 M28 的用例；D9 补本轮用例与 `prod-check.sql` 回归；Risks 加三条已知限制（F9 / F10）；Migration Plan 改合并记录（F7）与调值规则（Y13）。
21. **`prod-check.sql` 又改了**（F1–F3）：第二轮写「在隔离库上整份跑过，语法与列名都对」只证明能跑、不证明各段算得对；这一轮按复核夹具放数据逐段对行（§5），B4、C2 都改了算法，A 段去掉错误原文。
22. **调值规则改了**（交接核对 Y13）：第二轮写「新值取部署后成功耗时的 p99」——部署后超过 180 秒的请求一律被中止，部署后成功耗时最多 180 秒，用它永远调不高上限。改成新值取部署前 120 天历史的 p99，部署后的数据只判断要不要调（§10 第 2 条、design Migration Plan、TASKFLOW 后续 12）。

## 8. 合并顺序与协调

- **FIX-19**（#610，`tender-package-exclude-generated`）：**已合并**（`51da1df7`，归档 #618 `25b98d7d`）。按 Lucas 的顺序 FIX-15 的合并排在它之后，实现先做完。两边没有同一个源文件；合入时：
  - 协调会话在 `f90bea6c` 把 `51da1df7` 合入本分支：`docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 两边都在「情报串联」表尾追加行、文本冲突，按「FIX-19 一组在前、FIX-15 一组在后」两份都留；`scripts/test-all.sh`、`scripts/test-ci-unit.sh` 没有冲突。
  - 归档 #618（`25b98d7d`）由本分支 `fbb3aa1e` 合入，无冲突。
  - FIX-19 给 `src/lib/tender-workforce/__tests__/t1b-integration.test.ts` 加了用例；本 change 只把它当回归跑，以合入后的全量为准（§5）。
  - 每次合入后重跑三个 FIX-15 测试与 `t5-p11-resumability`、`step-failure-visibility`、`obs-p1-latency-self-trigger`、隔离库上的 `t1b-integration`；门禁数字以最后一次合入（`fbb3aa1e`）之后为准（§5）。
- **TREE-5**（#615，归档 #616）：协调会话在 `00bb313d` 合入（挑错复核快照），没有相邻的文件。
- **FIX-20**（#607，已合并）：
  - 处理器轮次循环：FIX-20 的降级调用（续租事件之后、调用执行器之前）与 `classifyStepFailure` 透传原样保留；开轮门槛加在每轮开头、45 秒判断与续租之前。
  - 批路径让出分支：`yieldErrorCode` 仍在块外算、块内写 `errorCode: yieldErrorCode`；`if (batchContinuation)` 到 `completedAt: null` 仍是 560 字符；`deadlineCuts` 加在 `ticks` 之后。
  - 被截断满 3 次的第 8 步以 `INVOCATION_DEADLINE_REPEATED` 失败时，归类回调给 `synthesis_failed`，FIX-20 照样降级（说明写「AI 没有返回可用的结果」）——隔离库 [4] 实测；降级不动 `evidenceJson`，最后一次让出的记录（累计 3 次）留着，读模型不读这一列（[4] 有断言）。
  - 执行器从 `workforce-runtime/constants` 仍只取 `WORKFORCE_JOB_RUN_TYPE`。
- **FIX-20b**（`tender-job-continue-from-failed`，四件套在 main，未实施）：它的 design 写「继续时清掉失败步骤的 `evidenceJson`，同时清掉 FIX-15 记的截断次数」，与本 change 的落点一致。
- **FIX-12**（已合并）：t3 的切片让出理由仍是 `TIME_BUDGET_YIELD`，不计入截断次数；剩 60–80 秒时开的 t3 轮会以 `TIME_BUDGET_YIELD` 让出、不发请求（design D7）。
- **BIDPAGE-2**（#608，本轮合入的 main 里）：没有相邻的文件。
- **TREE-6**（#617，归档 #620）与交接第五十八次（#619）：协调会话在 `e494749d` 把 main `cb5f912b`（含 TREE-6 归档 #620）合入，无冲突。**调研树（TREE-2…6）的作业也是数字员工作业**（`src/lib/tender-research-tree/job-query.ts` 按 `WORKFORCE_JOB_RUN_TYPE` 查），认领与开轮门槛、因截止交还与链式自触发对它们同样适用；四类请求的超时只加在综合、规划、核验、风险旧分支四处，调研树各支自己的模型请求不在本 change 范围。合入后在隔离库上重跑调研树的 6 个测试：`research-branches-db` 15、`research-tree-start-db` 25、`research-verify-db` 33、`tree2-research-tree-job-db` 40、`tree5-research-trunk-view-db` 93、`tree6-research-intake-db` 118，全 0 失败；全量见 §5 末尾。

## 9. 行为变化（评审要知道的）

- **没有开关，合并即在生产生效**；回滚 = 回退本 PR。不带时间预算的调用方（脚本、同步入口、旧 runtime_v2 审批后的同步续跑、旧 `runtime_v2` 单步路径）行为不变；数字员工任务审批后经 `resumeWorkforceJob` 交还队列、由时间片接着跑，带 240 秒预算。
- **第 8 步综合汇总在一次调用后半段开工时，不再被平台强制结束**：剩 75–195 秒开工的请求按「截止 − 15 秒」中止、这一步回到待执行，下一次调用重做（链式自触发开着时由它接着跑，CHAIN-0 的目标是让出到再认领 15 秒内；否则等下一次定时触发，最多 2 分钟）；剩不到 75 秒不发。
- **由成功变失败**（G3 接受的代价）：开工时剩余 195 秒以上、耗时 180 到约 285 秒的综合与风险旧分支请求，以前能在 300 秒内成功，现在按失败计次（两次就失败）；开工时剩余 105 秒以上、耗时 90 秒以上的规划改走任务级重试。一周后用 `prod-check.sql` 的 `over_180s` 核对有多少（§10）。
- **调用次数**：少调——开工门槛让注定被中止的请求不发、核验被截止时不重发；多调——被截止中止的请求在下一次调用里重发（已产生的输出照常计费）；同一步最多被截断 3 次，之后约 2 次尝试内以失败结束（最多 5 次请求）；同一个任务的规划请求最多 8 次。
- **任务尝试次数**：规划被截止、规划没发出、第 0 轮之前就被开轮门槛挡下且这一时间片没写计划——这三种「没有进展」的交还不清零也不多算任务尝试次数（第一轮会清零，普通失败与截断交替时任务级重试的上限会被绕过）；有进展的时间片结尾交还照旧清零。
- **认领与开轮**：一次调用里 t+160 秒之后不再认领，t+180 秒之后不再开新一轮；时间片 45 秒用满的那一刻整次调用也不足 60 秒时，按「因截止交还」计、安排链式自触发。留下的任务原样在队列里，等链式自触发或下一次定时触发。
- **两个项目可以同时发起，实际仍按先后一个一个跑**（替代 FIX-12 报告 §6 的「两个项目一个一个地重新分析」）：候选按创建时间排序，较老的任务每次都用满 160 秒以上时，第二个最坏要等第一个整个跑完；等待中的卡片显示「AI 分析中 · 0/9 个任务完成」、没有「当前」（后续 14 加说明）。
- **核验**：LLM 规划的任务最后一步结束时剩余不足 35 秒，这一次不做模型复核，按确定性结论完成。现行一键分析不调模型复核，不受影响。
- **新增的可观察输出**：`tool.yielded` 事件理由 `INVOCATION_DEADLINE`、阶段 `deadline_cut` / `deadline_skip`；`job.queued` 事件 payload `invocationDeadline: true`、标题「整次调用剩余时间不够，交还队列继续」（内部事件）；cron 响应 `workforce.skippedForBudget` / `workforce.deadlineContinuations`；自动化运行记录元数据 `workforceSkippedForBudget` / `workforceDeadlineContinuations`；步骤错误信息与任务错误信息（规划满 3 次后）以 `INVOCATION_DEADLINE_REPEATED:` 开头；招投标停止原因认这个前缀写「单次调用超时」。时间预算本身（截止时刻、预算毫秒数）不写进任何事件、元数据或步骤（测试断言）。
- **工具调用预算不受让出影响**：让出把步骤尝试次数退回认领前，`AGENT_RUNTIME_V2_MAX_TOOL_CALLS`（按尝试次数之和算）不因截断增加。

## 10. 留给 GATE / 待生产核对

1. **G3 为什么不等数据**（协调会话 2026-11-29，Lucas「按照你的推荐来做」）：生产只读查询（`prod-check.sql`）一直拿不到结果；等数据期间第 8 步的模型请求继续不带超时留在生产上；180 秒约为唯一实测（T1B 综合 19.7 秒）的 9 倍，超过多半是挂住；由成功变失败只发生在开工时剩余 195 秒以上的那一次。
2. **合并后核对规则**（多维审查 U1 / U2 改写；交接核对 Y13 改定新值的来源）：
   - 合并后第一次（部署前 120 天的历史）：B 段照原样跑，看改动前的成功耗时分布（`completed` 行的 `p95_s`、`p99_s`、`max_s`）。这一次的 `p99_s` 是下面调值时新值的来源，结果留进 §1。部署后才跑的，在 B 段四处「-- :since」那一行后面各加一句 `AND e."createdAt" < TIMESTAMP '<部署时刻 UTC>'`，只看部署之前。
   - 一周后那一次（只判断要不要调）：把 B、C 段的时间窗从 `now() - INTERVAL '120 days'` 换成部署时刻（UTC）之后（文件里每处都标了「-- :since」，共 9 处），看：B1 里 `t8_synthesis | failed` 与 `t5_legacy_or_unknown | failed` 两行的 `over_180s`（被 180 秒上限截掉、按失败计的次数）；B1 里两类 `yielded` 行的 `n`（被整次调用截止打断的次数，只作观察）；C1 的行（错误以 `INVOCATION_DEADLINE_REPEATED` 开头；`source = tool.failed` 是步骤，按 `step_key` 分第 8 步与第 5 步，`job.errorMessage` 是规划）。
   - 触发条件：一周内 `over_180s > 0`，或 `INVOCATION_DEADLINE_REPEATED` 次数 > 0，就考虑调值。第 8 步看 `t8_synthesis` 的这两项；风险旧分支看 `t5_legacy_or_unknown` 的同两项（B1 `failed` 行的 `over_180s`、C1 里 `step_key = t5_risk_analysis` 的行）。
   - 新值：取部署前那一次 B1 里对应类别（`t8_synthesis` 或 `t5_legacy_or_unknown`）`completed` 行的 `p99_s`，向上取整到 10 秒；上限约 220 秒（240 − 15 再减认领、事件等开销）——超过它说明一次调用装不下这次请求，要换做法另议，不再调这个数。由协调会话开小 change（只改 `flags.ts` 常量与一条测试，同步改规格里写这个数的要求与场景）。
   - 部署后的数据只用来判断要不要调、不用来定新值：部署后超过 180 秒的请求一律被中止、记 `tool.failed`，部署后的成功耗时最多 180 秒，拿它的 p99 永远调不高上限（第二轮写的「新值取部署后成功耗时 p99」错在这里）；同理「成功耗时 p95 > 180 秒」也不能当触发条件（多维审查 U1）。
   - 规划：B3 某个域 `p90_s` 超过 90 秒时，先用 B3 带出的 Job ID 另看 `job.claimed` → `plan.created`，确认是一次规划的耗时再定；B4 看规划阶段的任务级重试与截止交还各有多少（建任务时那条 `job.queued` 两边都不算）。
3. A 段结果与「12-3」失败原因的核对（§1）。
4. 「生产开着确定性计划」仍是推断（design Context），开关的生产值没有核对；它决定现行一键分析是不是只有第 8 步调模型。
5. SDK 按 `retry-after` 睡眠时不理会中止信号（design Risks，多维审查 C1）：`retry-after` 超过约 70 秒就可能被平台 300 秒强制结束；不改 `client.ts`，并入后续 3。观察：Vercel 日志里 300 秒的 504、C2 / C3。

## 11. 合并后要人做的事

- **只读查询**：由有生产只读权限的人（Lucas 或 Evan）在合并部署后跑一次 `docs/acceptance/fix-15/prod-check.sql`（A、B、C 三段），结果原样贴回协调会话，由协调会话补进本报告 §1；上线一周后按 §10 第 2 条把时间窗换成部署时刻之后再跑一次 B、C 段。怎么看：
  - A1 一行：预期见 §1（`needs_human` / `blocked_graph` / `synthesis_failed` / `t8_error_prefix = SYNTHESIS_MODEL_FAILED`、`t8_synthesis_model_failed` 与 `t8_quota_or_rate_limit` 为真 / t9 待开始 / `AGENT_FAILED`）；A2 里那次 `tool.failed` 的 `quota_or_rate_limit` 为真；A3 的 `looks_like_quota_or_rate_limit` 在 16:40 前后为真。若 t8 的错误码是 `stale_running_exhausted`、或 `t8_aborted_or_timeout` 为真，照实更正原因。A 段全部只出错误码与布尔列，结果可以原样贴回。FIX-20 报告 §11 用同一次结果。
  - C1（4 列 `runId, step_key, error_at, source`）：有行就是「同一步被截断满 3 次后又被截止、按失败计」。`source = tool.failed` 是步骤（时间取事件），`job.errorMessage` 是规划（`step_key` 为空，时间取任务的 `updatedAt`）。对应 §10 第 2 条的触发条件。
  - C2（`started_at, late_claims, sample_job_ids`）：应为 0 行。只数这一次调用自己候选名单里的任务（自动化运行记录元数据 `workforceRunIds`，去掉名单末尾因时间不够没认领的 `workforceSkippedForBudget` 个），且没有更晚开始的另一次调用也把它列为候选，所以下一次定时触发重叠、无关任务的认领落进窗口都不再误报（挑错复核 F2；隔离库回归有这几种夹具）。还会误报的一种：即时推进（新建任务或审批通过后在响应里推一个时间片，不写自动化运行记录）恰好在窗口里认领了名单里的任务——按 `sample_job_ids` 用该段注释里那条查询看这个任务那一刻前后有没有新建 / 恢复事件，有就排除。排除之后仍有行，说明认领门槛没起作用，报协调会话。
  - C3：同一步连续 `deadline_skip` 超过 2 次的才算异常（design Risks「没发出的请求不计次数」），有行就看那个任务是不是每次都在剩 75 秒以内被认领。
  - C4：每次调用留下了多少工作（`skipped_for_budget`、`deadline_continuations`）、有没有安排自触发（`continuation_scheduled`）。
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
- **谁来点**：Lucas 在项目页「AI 数字员工 · 投标分析」卡片上点「重新分析」；几个项目可以同时点，实际仍按先后一个一个跑。后点的那几个卡片会一直显示「AI 分析中 · 0/9 个任务完成」、没有「当前」——在排队，不是卡住，前面的跑完会自动开始。
- **上线后观察**：`/api/cron/agent-runs` 不再出现 300 秒的 504；C2 为 0 行；第 8 步被截止时有理由为 `INVOCATION_DEADLINE` 的 `tool.yielded`，下一次调用接着做完；C3 为 0 行。

## 12. 已知限制 / 后续

已在 TASKFLOW「情报串联」表登记 15 条（编号「待定」，状态 `[ ]`，依赖 FIX-15）：

1. PERSIST 切片可能越过 300 秒（中文化只留 5 秒余量，其后落库事务 10 + 120 秒）。
2. 写检查点的事务（`saveWorkforceV2Cursor`）同样 10 + 120 秒，不看整次调用的截止。
3. OpenAI SDK 按 `retry-after` 等待时没有上限、不看中止信号（`client.ts` 这一层；与 4 并做；多维审查 C1 实测会越过「截止 − 15 秒」）。
4. 费用预检在本方计时器之前，耗时不算进超时（与 3 并做）。
5. 旧自动分析管线 FINALIZE 没有时限（与 6 并做；FIX-18 下线旧入口就不需要）。
6. 旧管线认领门槛仍是 45 秒，没与 80 秒对齐（与 5 并做）。
7. `kickQueuedWorkforceJobSlice` 的预算从被调用时刻起算。
8. `processQueuedAgentRuns` 自身没有上限（实测约 48 秒）。
9. t9 外部情报内部多次 60–150 秒的固定超时调用，没有总时限。
10. t2 第一次解析大文件（`handleParseDocuments` 里的 `parseDocumentPagesAndStore`）没有时限。
11. 调用日志给综合、核验、风险旧分支标类别（G4 = C），与 FIX-12 §7「另记」的 `retryCount` 口径一起做。
12. 四类调用上限的上线后复核（§10 第 2 条）。
13. 规划反复被截止、最终按任务级重试失败的任务，停止原因显示「系统未记录原因」（多维审查 U9；没有步骤时走既有兜底）。
14. 等待中的招标作业卡片「AI 分析中 · 0/9」没有排队说明（多维审查 U10）。
15. 同一次「被截止中止满 3 次后按失败计」在三处说法不一（挑错复核 F8）：任务因此停下时，项目卡片与失败通知的停止原因说「单次调用超时」；这一步还剩一次尝试、等待重试时，作业页的重试句按错误码说「上一次没成功：综合汇总生成失败」（第 8 步）或「上一次没成功：工具执行失败」（风险分析）；第 8 步被 FIX-20 降级后，说明句按错误码说「综合汇总未生成：AI 没有返回可用的结果」。重试句与降级句是 FIX-20 的规格（`src/lib/workforce-runtime/read-model/stop-reason.ts`），本 change 不动；另开小 change 让这两句认 `INVOCATION_DEADLINE_REPEATED` 前缀。

第一轮开工时 TASKFLOW 里没有 1–12 中的任何一条（按文件名、函数名与常量名逐条搜过）；`| 待定 |` 行数 46 → 58 → 60；挑错复核后 FIX-15 名下 14 → 15 条（全表 71 → 72，中间合入的 FIX-19 带进 11 条）。第 15 条考虑过并进 FIX-20 的「提示样式与链接整理」那一行，但那一行只改界面呈现、不改读模型，这一条要改读模型里的句子，所以另开一行。

已有归属、不另登记：「12-3」那次余额不足的失败降级、失败通知写那一步自己的原因、第 8 步失败后的受阻显示 → FIX-20（已合并）；「从失败的这一步继续」→ FIX-20b；降级结果怎样告诉用户 → FIX-16。

其它限制：

- 排队头阻塞（§9）不在本 change 里解决。
- 核验在晚到时跳过模型复核（§9）。
- 生产「确定性计划开关开着」没有核对（§10 第 4 条）。
- 隔离库测试只能用专用、干净的库跑：[1] [8] 调 `processQueuedWorkforceJobs(5)`，会顺带清扫库里尝试次数用尽、租约过期的任务（测试文件头写明）。
- 时间预算本身在 [60, 80) 秒时认领与开轮门槛不对称、`deadlineRequeued` 不看交还写入是否成功、交还事务里的状态检查是冗余的一层（M21 存活）：都不改，见 §4.4 与 design Risks（挑错复核 F9 / F10）。

## 13. 多维审查与挑错复核（交协调会话核对）

五个维度的审查员（使用流畅与文案、安全 / 隐私与硬纪律与运行时架构、正确性与回归、测试质量与变异、规格—代码—测试一致性）在审查快照 `bc71287f` 上各审一遍，**都没有阻断项**。协调会话按条定了处理（修订清单 `scratchpad/reviews/fix15-fixlist.md`，59 行）；本节记每条的结论与处理，「= 某条」的重复项按最具体的那条做一次。13.1–13.5 是这一轮；之后的挑错复核（快照 `00bb313d`，也没有阻断项）与第二轮清单的处理见 13.6。

### 13.1 使用流畅与文案（走查 `fix15rv-ux-work/walk*.ts`）

| 条目 | 结论 | 处理 |
|---|---|---|
| U1 合并后「成功耗时 p95 > 180 秒」按设计不可能成立 | 属实 | 已改：一周后时间窗换成部署时刻之后，看 `over_180s` 与 `INVOCATION_DEADLINE_REPEATED` 次数（`prod-check.sql` 时间窗标 `-- :since`、加 C1）；报告 §10.2、§11，design Migration Plan「合并后」，TASKFLOW 后续 12 同步 |
| U2 阈值触发后怎么做 | 属实 | 已改：协调会话开小 change，新值取部署后成功耗时 p99 向上取整到 10 秒，上限约 220 秒，超过换做法另议（报告 §10.2、design Migration Plan） |
| U3 报告缺白话与术语 | 属实 | 已加 §0 白话段与术语表；§11「谁来点」写明排队不是卡住 |
| U4 A 段预期写成 FIX-20 合并后的码 | 属实 | 已改 §1、§11：整行预期 `needs_human` / `blocked_graph` / `synthesis_failed` / `SYNTHESIS_MODEL_FAILED`…429…no credits / t9 待开始 / `AGENT_FAILED`；注明 FIX-20 报告 §11 用同一次结果 |
| U5 头部「未推送、未开 PR」 | 属实 | 已改：已推送、PR #614（Draft），分支行记下每次合入 main |
| U6 谁来跑、结果交给谁 | 属实 | 已改 §1、§11、`prod-check.sql` 文件头：Lucas 或 Evan 跑，贴回协调会话，协调会话补进 §1 |
| U7 满 3 次后的错误原文 | 属实 | 已改：步骤「此前已 3 次因整次调用剩余时间不够被中断，这次再被中断，按失败计一次尝试」，规划单独一句；规格要求 6、CI 单测与隔离库断言原文（挑错复核后改成「此前已至少 3 次」，见 13.6 F9） |
| U8 停止原因白话 | 属实 | 已改：`job-failure-surfacing.ts` 已知标记加 `INVOCATION_DEADLINE_REPEATED` →「单次调用超时」，CI 单测三条；第 8 步满次数后被 FIX-20 降级时卡片说明按 `synthesis_failed` 仍是「AI 没有返回可用的结果」——改它牵动 FIX-20 规格，不动，写进 §2 第 9 条与 design D6 |
| U9 规划反复被截止最终显示「系统未记录原因」 | 属实 | 登记 TASKFLOW 后续 13 |
| U10 等待中的卡片没有排队说明 | 属实 | 登记 TASKFLOW 后续 14；§0、§9、§11 写明排队不是卡住 |
| U11 内部事件标题看不出原因 | 属实 | 已改：因截止交还的 `job.queued` 标题「整次调用剩余时间不够，交还队列继续」（不对用户显示，对外文字不变），隔离库两条断言 |
| U12 合并后观察缺现成查询 | 属实 | 已加 `prod-check.sql` C 段（C1–C4）与 B3 的 Job ID，§11 写了怎么看；在隔离库上整份跑过，语法与列名都对 |

### 13.2 安全 / 隐私与硬纪律、运行时架构（实验 `fix15rv-sec-work/keep/`）

| 条目 | 结论 | 处理 |
|---|---|---|
| S1 规划被截止交还把任务尝试次数清零，普通失败与截断交替时任务级重试上限失效 | 属实（`planner-mixed.ts` 复现；补的隔离库用例在修订前的代码上 20 次规划请求还没停） | 已修：没有进展的交还回到认领前（`Math.max(0, run.attempts − 1)`），有进展的时间片结尾照旧清零（原路径是 2A BLOCKER 2 的「有效进展」语义，有意为之）；规格要求 3 改写；design 写明最坏 3 + 5 = 8；隔离库 [5] [5b] 三条（全截断 = 8 次、交替 ≤ 8 次、截断与没发出交替尝试次数不回跳） |
| S2 冻结区 `flags.ts` 引 `openai` | 属实 | 已修：判定挪到 `src/lib/ai/abort-error.ts`，冻结区只引用它；运行时架构守卫 PASS，`computeBaseline` 清单修订前后逐项相同；`INVOCATION_MODEL_CALL_LIMITS` 键名保留，理由写进 design D1 |
| S3 CI 单测没有「不出本机」的防线 | 属实 | 已修：`main()` 开头删 `OPENAI_API_KEY`、`OPENAI_BASE_URL` 指本机关着的端口 |
| S4 `prod-check.sql` A3 出错误原文、不限任务类型 | 属实 | 已修：限定 `runType = 'workforce_job'`，只出错误码与 `~* '429|no credits|quota'` 布尔列；文件头写明每段输出列 |
| S5 规划 / 核验的测试注入口 | 不改（审查员实测生产构建里是死代码） | 写进 design D9：保留理由，被否决的「全部走本机假服务」及理由 |
| S6 降级后第 8 步 `evidenceJson` 残留截断记录 | 核对后保留 | 写进 design D6：记下这一步为什么失败过；读模型、作业页、卡片都不读 `evidenceJson`（全仓检索过）；FIX-20b 继续时清掉；隔离库 [4] 断言它留着 |

### 13.3 正确性与回归（实验 `fix15rv-corr/exp/`）

| 条目 | 结论 | 处理 |
|---|---|---|
| C1 SDK 按 `retry-after` 睡眠时不理会中止信号，会越过「截止 − 15 秒」 | 属实（审查员实测） | 不改 `client.ts`（Non-Goal）；design Risks 加一条：`retry-after` 超过约 70 秒可能被平台硬杀、概率与观察方法（C2 / C3、Vercel 504）；后续 3 已登记 |
| C2 45 秒判断排在开轮门槛前，45 秒用满时留下的工作不接着跑 | 属实（补的隔离库用例在修订前的代码上不过） | 已修：开轮门槛排到 45 秒判断之前；规格要求 8 补一句与一个场景；隔离库 [8]（2 秒时间片预算模拟）+ 同一个自触发判定 |
| C3 规划交还拿认领时的 metadata 整份盖回 | 属实（补的用例在修订前的代码上不过） | 已修：`fence.guard` 事务里重读 metadata 只合并 `plannerDeadlineCuts`；隔离库 [5]「别处写入的键保留」；租约被接管时整笔不写（[9]） |
| C4 三种没有进展的交还都清零尝试次数 | 属实（= S1 扩展） | 已修（与 S1 同一处）：规划没发出、规划被截止、第 0 轮就被挡下各一条隔离库用例（认领前 2 次 → 仍 2 次），有进展那条（[8] G2）照旧清零 |
| C5 降级后 `evidenceJson` 残留 | = S6 | 同 S6 |

### 13.4 测试质量与变异（工具 `fix15rv-mut-tools/`；审查时 78 个变异杀 63、存活 15）

| 条目 | 结论 | 处理 |
|---|---|---|
| T1 风险分析旧分支只有源码断言（M66–M69 存活） | 属实 | 已加隔离库 [7]：t3 不带 canonical 标记、预置一条已提取要求，剩 100 秒被中止 → 让出、剩 70 秒不发、剩 230 秒 180 秒上限到点按失败、注入口收到的超时不超过「剩余 − 15 秒」；另用本机假服务走一次真实路径（M68 只有真实路径抓得住，注入口那条抓不住） |
| T2 真实模型请求链路没有测试（M51 / M54 / M64 / M68 / M73 / M74 存活） | 属实 | 已加 `invocation-deadline-real-sdk.test.ts`（不连库，进 CI 子集，约 15 秒）：两种中止形态、综合与规划的真实路径；核验与风险旧分支的真实路径要连库，放进隔离库 [6] [7]；宽松的 `/timeoutMs: call\.timeoutMs/` 源码断言删掉，改成锚定 `createCompletion({…})` 那一段（= P1） |
| T3 时间流逝场景（M75 / M76 / M15 存活） | 属实 | 已加隔离库 [8] G1 / G2（注入口里改同一个预算对象的 `deadlineAt`）；规格要求 10 的场景改指它 |
| T4 规划交还带防栅栏（M61 存活） | 属实 | 已加隔离库 [9]（注入口里改 `leaseExpiresAt` 模拟接管）；C3 改完后重跑过 |
| T5 `ready_for_verification` 那一处核验（M65 存活） | 属实 | 已加隔离库 [6] 一条（运行处在执行中、没有待做的步骤） |
| T6 路由自触发计入 `deadlineContinuations`（M72 存活） | 属实 | 已改：抽成 `self-trigger.ts` 的纯函数 `continuationTriggerInputFrom`，CI 单测与隔离库 [8] 都对它断言 |
| T7 源码断言误报等价重构（R01 / R02 各 1 条） | 属实 | 已放宽：认领门槛只认 `hasInvocationTimeFor("claim",` 在循环里；核验的 `if` 允许花括号；风险旧分支不再要求对象字面量（R03）。只有源码断言、CI 又不跑隔离库的，改成锚定具体调用；没有成批删 |
| T8 夹具只有名为 AbortError 的错误；没有「中止时再量剩余」的用例（M77） | 属实 | 已加：隔离库 [3] 用 `new APIUserAbortError()`；[4b] 剩 230 秒开工、注入口里把预算推到剩 100 秒再中止 → 仍按失败 |
| T9 注册数写 744 | 属实 | 已改为 747（合入 main 后审查员测得 746，加本轮新测试 1 个） |
| T10 [1] 的条件断言被前一条蕴含 | 属实（= P13） | 已删；[1] 的断言改成要求本夹具两个任务都在候选里 |

存活变异的复核见 §4.3。

### 13.5 规格—代码—测试一致性（日志 `fix15rv-spec-logs/`）

| 条目 | 结论 | 处理 |
|---|---|---|
| P1 超时透传只有会被注入口那一行满足的宽松正则；`verifier.ts` 没有断言 | 属实（= T2） | 已改：四个文件各一条，截取 `createCompletion({` 到 `});` 断言里面有 `timeoutMs` 透传；行为由真实 SDK 测试与隔离库真实路径覆盖 |
| P2 风险旧分支场景指向 CI 单测 | 属实（= T1） | 已改：要求 4 加两个场景、场景改指隔离库；[7] 有「剩 230 秒 180 秒上限到点按失败」（抓 M5） |
| P3 `deadlineContinuations` 与 `yieldedContinuations` 不混（M9 / M10） | 属实（= T3） | 已改：[8] G1 断言 `yieldedContinuations === 0`；要求 9 加一个场景 |
| P4 合入最新 main 后重跑全量、更新 §5 | 属实 | 已做（§5）；头部与 TASKFLOW 改为 Draft PR #614 |
| P5 要求 3「显示为排队中」没有测试 | 属实 | 已加：[5] `projectJobStatus(...) === "QUEUED"` |
| P6 「审批后的恢复」不准 | 属实 | 已改要求 11、proposal、§9：旧 runtime_v2 审批后的同步续跑；数字员工任务审批后经 `resumeWorkforceJob` 走时间片、带 240 秒预算 |
| P7 「任务首个时间片」不准 | 属实 | 已改要求 3：还没有计划的时间片 |
| P8 「四个纯函数」 | 属实 | 已改 design D1、proposal Impact、tasks 2.1；§7 第 10 条 |
| P9 OBS-P1 报告的说明没同步 | 属实 | 已在原句后补一句（照代码写全条件，见 §7 第 18 条） |
| P10 `tools.ts:608` 会随合并移动 | 属实 | 已改为函数名定位（proposal、TASKFLOW 后续 10、§12） |
| P11 规划满 3 次后的错误写进 design | 属实 | 已写 design D3（任务错误码 `model_failed`、只在内部可见、不在规格保证内）；措辞按 U7 单独一句（§7 第 14 条写了与清单的出入） |
| P12 规格 Purpose「不在保证之内」不全 | 属实 | 已补全（写检查点事务、t2 首次解析、即时推进的预算起点、旧队列、旧管线），末尾「见 change 的 Out of scope」；Purpose 288 字 |
| P13 [1] 的条件断言；清扫整个隔离库 | 属实（= T10） | 已删；测试文件头写明只能用专用干净的库跑 |

### 13.6 挑错复核（快照 `00bb313d`；日志 `fix15xc-logs/`，夹具与探针 `fix15xc-tools/`）

复核员在合入 TREE-5 之后的快照上把修订后的分支挑错一遍，**没有阻断项**。协调会话按条定了处理（第二轮清单 `scratchpad/reviews/fix15-fixlist2.md`，Y1–Y13）；复核员的夹具与探针只参考、并进了测试，没有改它们的目录。

| 条目 | 结论 | 处理 |
|---|---|---|
| F1 `prod-check.sql` B4 把建任务时那条 `job.queued` 与截止交还都算成重试（复核夹具：只重试过 1 次的任务 `requeues` 得 3） | 属实 | 已改（Y1）：只数 `payload.retry = true`，截止交还单独一列 `deadline_requeues`；隔离库回归断言 `requeues = 1`、`deadline_requeues = 1` |
| F2 C2「应为 0 行」会误报：窗口里任何数字员工任务的认领都算进这一次调用 | 属实（复核夹具里无关任务的认领被报出） | 已改（Y2）：元数据里有这一次调用的候选名单 `workforceRunIds`（`route.ts` 写入，按认领顺序）；只数名单里、去掉末尾因时间不够没认领的、且没有更晚开始的另一次调用也列了它的认领。还会误报的即时推进写进文件头、该段与 §11，并给出排除查法。隔离库回归：不在名单里的、名单末尾没认领的、归给更晚那一次的三种认领都不报，另一次调用自己名单里 t+170 秒的认领报 |
| F3 C1 文件头写的列与来源不准；A1 / A2 出错误原文 | 属实 | 已改（Y3）：C1 写准（4 列、第二支是 `AgentRun.errorMessage`、时间取 `updatedAt`、`source = job.errorMessage`）；A1 / A2 换成错误码、开头的大写代码与布尔列，全文件不出错误原文；文件头列出每段输出列；§1、§11 的 A 段预期改成布尔列口径；隔离库回归断言所有输出里没有错误原文 |
| F4 规格要求 3「规划被截止 → 显示为排队中」对有过任务级重试的任务不成立 | 属实（有过重试的照既有投影是「进行中」） | 已改（Y4）：规格写成两种；隔离库 [5] 补尝试次数 2 + 错误码 → `WORKING` |
| F5 规格要求 8 第二句与代码、design D7 不一致（写过计划也算有进展）；删掉写计划后的 `progressed = true`（M28）没被抓住 | 属实 | 已改（Y5）：第二句改成「既没写计划、也一轮都没开始时回到认领前」，加场景；隔离库 [8] 补「写了计划、第 0 轮之前只剩 59 秒 → 尝试次数 0」，M28 重做被抓住（§4.4） |
| F6 U8 的对外行为（任务停下时说「单次调用超时」）不在规格里 | 属实 | 已改（Y6）：要求 6 加场景，引用 CI 单测（停止原因那一句）与隔离库 [7]（分析记录、项目卡片、失败通知三处） |
| F7 报告表头、§5、§8 与 TASKFLOW 没记合入，FIX-19 还写「审查中」 | 属实 | 已改（Y11）：表头、§5、§8、TASKFLOW、proposal / tasks / design 写三次合入（`00bb313d`、`f90bea6c`、`fbb3aa1e`）与 FIX-19 已合并（#610 `51da1df7`，归档 #618）；门禁在最后一次合入之后重跑（§5） |
| F8 FIX-20 的重试句 / 降级句与停止原因说法不一 | 属实 | 不改代码（Y9）：写进 §12 第 15 条，登记 TASKFLOW 后续 15 |
| F9 `tickBudgetMs ≤ 0` / ±Infinity 只测了 NaN；第 5 次及以后的错误信息仍说「此前已 3 次」；预算在 [60, 80) 秒时认领与开轮门槛不对称 | 属实 | 前两项已改（Y7 / Y8）：单测补这几个值（代码本来就按不带预算处理）；两句错误信息改「此前已至少 3 次」，规格、design、测试同步。第三项不改（Y10）：生产两处入口都是 240 秒，写进 design Risks、§4.4 与 §12 |
| F10 `deadlineRequeued` 不看交还写入是否成功；M21（删交还事务里的状态检查）存活 | 属实 | 不改（Y10）：前者与既有 `yielded` 同一做法，最多多安排一次自触发；后者由 `fence.guard`（同一事务里断言租约未变、状态不是 `cancelled`）兜住，保留作纵深防御。写进 design Risks、§4.4 与 §12 |

变异（复核员 19 个：17 个被抓住，M21、M28 存活）：

| 变异 | 改了什么 | 复核时首条失败的断言 | 本轮 |
|---|---|---|---|
| M1 | 综合的真实请求不带 `timeoutMs` | 真实 SDK「综合汇总：真实请求约 12 秒时被本方中止」；CI 源码断言 | — |
| M2 | 认领门槛只在第一个候选前看 | 隔离库 [8] G1「其后的候选都不认领」 | — |
| M3 | 开轮门槛只在第 0 轮看 | 隔离库 [8] G2「第 1 轮因只剩 59 秒不开」 | — |
| M4 | `deadlineContinuations` 不累计 | 隔离库 [8] G1 | — |
| M5 | 没有进展的交还仍清零尝试次数 | 隔离库 [2]「第 0 轮就被挡下交还后仍为 2」 | — |
| M6 | 规划交还不经 `fence.guard`（裸事务） | 隔离库 [9]「租约被接管：plannerDeadlineCuts 不落库」 | — |
| M7 | 开轮门槛排回 45 秒判断之后 | 隔离库 [8]「时间片预算用满、整次调用也只剩 50 秒」 | — |
| M8 | 让出写 `deadlineCuts` 时 `deadline_skip` 清零 | 隔离库 [4]「截断 2 次 → 没发出 1 次 → 再截断：累计 3」；CI 源码断言 | — |
| M9 | 「被中止」不认 `APIUserAbortError` | 真实 SDK「hang：被认作被中止」；CI | — |
| M10 | 综合不看 `deadlineBound` | CI「180 秒上限到点被中止 → 返回错误」 | — |
| M11 | 风险旧分支的真实请求不带 `timeoutMs` | 隔离库 [7] 真实路径；CI 源码断言 | — |
| M12 | 核验的真实请求不带 `timeoutMs` | 隔离库 [6] 真实路径；CI 源码断言 | — |
| M13 | 满 3 次不转失败 | 隔离库 [4]「第 4 次截断：按既有失败规则计一次尝试」；CI 源码断言 | — |
| M14 | 规划交还拿认领时的 metadata 合并 | 隔离库 [5]「规划期间别处写入的键保留」 | — |
| M15 | `progressed = true` 挪到轮次循环之前 | 隔离库 [2] | — |
| M17 | 规划不看 `deadlineBound` | CI「剩 240 秒：90 秒上限到点按普通失败」 | — |
| M20 | 规划截断次数不写 | 隔离库 [5]「plannerDeadlineCuts 随这次交还写入」 | — |
| **M28** | 删掉写计划之后的 `progressed = true` | **存活** | 补隔离库 [8]「写了计划、第 0 轮之前只剩 59 秒 → 尝试次数 0」；重做 **被抓住**（82 过 1 不过） |
| **M21** | 删掉交还事务里的状态检查 | **存活** | 不改：`fence.guard` 已断言租约未变、状态不是 `cancelled`，别的写入方把状态改离进行中时都会清掉或换掉租约；要抓它得造一个「租约不变而状态改变」的夹具，生产里没有这样的写入方。重做仍存活（隔离库 83 / 0、CI 130 / 0） |

本轮代码只改了 `flags.ts` 两句错误信息的文字，测试只加不删，M1–M20 的那 17 个没有重跑；抓住它们的断言都还在。

复核员核实属实的要点：

- **尝试次数上限**：同一步被截断 3 次后约 2 次尝试内以失败结束、同一个任务的规划请求最多 8 次（截断 3 次 + 任务级尝试 5 次），复核员独立复现，属实。
- **C3**：规划交还在 `fence.guard` 事务里重读 metadata、只合并 `plannerDeadlineCuts`，规划期间别处写入的键保留，属实。
- **边界值**（`fix15xc-tools/boundaries.ts`）：认领 80 秒 / 79.999 秒、开轮 60 秒 / 59.999 秒、四类调用开工门槛与上限的两侧、预算本身小于门槛时退为 10 秒、累计次数对非法旧值的处理，都与规格一致。
- **零出站**（`fix15xc-logs/strace-*.txt`）：三个测试在 strace 下只连本机（127.0.0.1 假模型服务与本机数据库）与本地管道，没有别的出站。
- **openai 只有一份**：按生产构建（esbuild 打包）推断，`openai` 包只有一个模块实例，`abort-error.ts` 的 `instanceof APIUserAbortError` 在生产成立；测试里动态 `import("openai")` 拿到第二份是 tsx 下的现象（§4.2），测试已改成静态引入。
