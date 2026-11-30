# FIX-20b 报告：招标一键分析失败后，从失败的这一步继续

> **白话说明（合并后谁会发现什么变了）**：
> - 一键分析（「AI 数字员工 · 投标分析」卡片）中途有一步因为余额不足、调用失败之类的执行问题停下后，能用卡片发起的人会在卡片上看到主按钮「从失败的这一步继续」，「重新分析」变成旁边的次按钮。点继续只重跑失败的那一步及其后面的步骤，已经跑完的步骤（包括 13 分钟的第 3 步已做完的部分）不再重跑，同一条分析记录最后进入「待审阅」。
> - 这种停下发出的「招标分析未能完成」通知，末句改成「可在项目里点「从失败的这一步继续」，或重新发起分析。」；继续之后又停下，会再收到一条新的通知（以前同一条分析记录只通知一次）。
> - 文件包变了、继续过 2 次、执行次数快用完、步骤记录损坏这几种情况不给继续，点了会看到一句中文原因，只能「重新分析」。
> - **没有开关，合并即在生产生效。**

| 项 | 值 |
|---|---|
| change | `tender-job-continue-from-failed`（新能力 `tender/analysis-continue-from-failed` 15 条要求；改 `tender/analysis-failure-surfacing` 2 条、`tender/analysis-single-entry` 3 条） |
| TASKFLOW | FIX-20b（FIX-20 那一组后面新增一行，`[~]`）；没有登记新的「待定」后续任务 |
| 来源 | Evan 2026-11-22 对「12-3 Indoor Canadian Flag」的生产实测（与 FIX-20 同源），FIX-20 拆出的后半 |
| GATE | design「留给 GATE」G1–G6 按推荐（Evan 2026-11-22）；开工复核时协调会话另定两条（2026-11-30，Lucas 授权「按推荐」）：执行次数条件严格小于上限（A）、继续时停掉旧管线失败待重试（B），见 §1 |
| 分支 | `claude/zen-turing-azudvx-fix20b`，基于 main `6696e21b`（含 FIX-20 #607、FIX-15 #614、FIX-19 #610、FIX-18 #629 及各自的归档、TREE-7、TREE-8）；只在本地提交，没有推送 |
| 合并顺序 | FIX-20 → FIX-18 → 本 change（前两个都已合并） |
| 提交 | §9 |

## 1. 开工前复核（提交 `c760f5fd`）

四件套写于 FIX-18、FIX-15 合并之前。按 main `6696e21b` 逐条核对，design 末尾新增「开工复核」一节列明。

**只改写法（不改范围与对外行为）**
1. proposal / design / tasks 里全部文件行号改成现在的位置（例：重新分析从头来 `trigger-service.ts:160-168` → `:182-230`；执行器开轮判上限 `executor.ts:252-260` → `:270-279`；处理器回收边界 `processor.ts:233-277` → `:310-368`；卡片的「已通知结束」`agent-card.tsx:79` → `:101`；卡片按钮从 `agent-card.tsx` 挪到了 FIX-18 的 `agent-card-view.ts:295-306`）。
2. 执行失败码集合：初稿写「放在 `constants.ts`」，实际 FIX-20 放在 `workforce-runtime/synthesis-degrade.ts` 的 `SYNTHESIS_EXECUTION_FAILURE_CODES`（注释写明 FIX-20b 也从这里取），`tool_failed` 取 `constants.ts` 的 `STEP_ERROR_TOOL_FAILED`。
3. 锁：改用 FIX-18 的 `runWithTenderStartLock` / `tenderStartLockKey`，`lock_timeout 10s`、事务 `{maxWait 5s, timeout 20s}`、55P03 转 409「正在启动」一并沿用；锁内先 `hasLegacyRunInFlight`。持锁事务由招投标侧经 `runWithTenderStartLock` 开，`resume.ts` 的新函数在调用方给的事务里执行（初稿是 `resume.ts` 自己开事务、域回调里拿锁，违反 FIX-18 锁的不变式 1 与 4）。
4. 拒绝原因从九句变十句：多了等锁超时那句；旧管线在跑那句改成 FIX-18 合并后的原文（初稿抄的是 FIX-18 四件套里的「一单…那一单」，实际是「一次…那一次分析」）。这两种 409 照 FIX-18 卡片发起的写法带码 `ACTIVE_JOB_EXISTS`。
5. 403 `WORKFORCE_DISABLED` 的文案改成「开始 / 重新分析」现在实际返回的「你的账号还没开通 AI 数字员工分析，不能在卡片上发起。」（初稿要求「与开始 AI 分析相同」，但抄成了建作业里那句旧文案「Workforce Runtime 未开启，无法启动 AI 分析」）。能不能用卡片发起在读写任何作业与分析记录之前判（FIX-18 的要求）。
6. 卡片：按钮写进 FIX-18 的 `buildAgentCardView`（新增 `continueButton`、`startButton.secondary`），点继续走 `reduceCardStart`，请求期间显示「正在启动…」。
7. `tender/analysis-failure-surfacing` 两个 MODIFIED 以 FIX-18 归档后的主规格原文为底重写，保留「卡片「正在启动…」期间除外」与场景「卡片上的原因」里的「当前用户能用卡片发起」（差异见 §8）。
8. 新增三个 `tender/analysis-single-entry` 的 MODIFIED（FIX-18 的三条要求会因本次不再成立或不完整，差异见 §8）。
9. FIX-15：「截断次数被清」写清是步骤级 `evidenceJson.continuation.deadlineCuts`（失败写入不动 `evidenceJson`，`executor.ts:1713-1724`，所以失败步骤上留着它）；任务级 `metadata.plannerDeadlineCuts` 只在规划时写，确定性计划从不规划，可继续的 Job 上没有它，不碰。与认领 / 开轮门槛、「同一步满 3 次按失败计」不冲突。
10. FIX-20：失败原因、去重键以 `job-failure-surfacing.ts`、`alerts.ts` 现状为准（第 0 轮去重键 `tender-run-failed:{runId}:{userId}` 不变）。
11. 隔离库「跑完」用例改用第 5 步失败的 Job（canonical V2 下第 5 步只做投影、不调模型，处理器能在库里真跑完）；第 3 步检查点单独一组，用本机假模型服务验证。规格场景随之改写。
12. TASKFLOW 加 FIX-20b 一行（`[~]`）。tasks 里没有列「编号待定」的后续任务，所以没有加待定行。

**会改变对外行为、由协调会话定的两处**（我先停下回报，协调会话 2026-11-30 定，Lucas 授权「按推荐」）
- **A：执行次数严格小于上限。** 初稿第 8 条是「清零后已用 + 未完成步骤数不超过上限」，场景写「恰好等于上限可继续」。执行器每一轮开头先判 `toolCalls >= maxToolCalls`（`executor.ts:270-279`），做完第 9 步那一轮返回 `continued`（`:1509`），下一轮开头撞上上限，走不到校验。恰好等于上限的 Job 继续后，第 9 步会把分析记录改成待审阅，但 Job 停在「需要人工处理」（`超过最大工具调用次数`）。改为严格小于；隔离库两边实测见 §4.3。
- **B：继续时停掉旧管线失败待重试。** 锁内照「开始 / 重新分析」同一写法：先查旧管线 → 复查 → 测试注入口 + `supersedeLegacyRetryPending` → 无条件再查。新增规格要求「继续时停掉旧管线失败后的自动重试」。FIX-18 主规格那条「一键分析发起时停掉旧管线失败后的自动重试」写的是标记后「再新建作业」，同组「一键分析发起时旧管线在跑就不新建」把发起限定为开始或重新分析，所以那条仍成立，没写 MODIFIED，在新能力里引用它的口径。与「开始 / 重新分析」的一处不同：继续被拒时整个事务回滚（包括已标掉的旧管线记录），因为规格要求「被拒绝的请求不改任何数据」。

**实施时又对齐的两处（不改范围，提交 `71bd38a6`）**
- 重算文件包指纹改为只读：`getTenderPackageDocuments` 原本遇到缺内容指纹、有存储地址的文件会读存储补写，FIX-18 的 `single-entry.test.ts` 钉着「卡片接口的文件提示不调 getTenderPackageDocuments（不读存储、不回写指纹）」。给 `tender-auto-analysis/package.ts` 加了默认关的只读选项 `noHashBackfill`，新函数 `computeCurrentWorkforcePackageFingerprint`（`analysis-run-service.ts`）带上它；缺指纹按缺指纹算、判为文件包已变化。原有调用方行为不变。
- 卡片「已通知结束」的记号写成纯函数 `reduceTerminalNotify`：同一张作业又回到排队 / 分析中就清掉。没有按初稿「请求成功的分支里直接清」，因为 FIX-18 的接线断言钉住了那一段只派发 `request_ok`；效果相同，别人点的继续卡片在轮询里读到分析中也会清。

## 2. 可继续判定的八条与十句原因

判定在 `src/lib/tender-workforce/continue-eligibility.ts`（纯函数，不连库、不读错误原文），按顺序命中第一条不满足就给那一句：

| # | 条件 | 不满足时的原因 |
|---|---|---|
| 1 | 本项目最新创建的招投标 Job | 这次分析已不是最新的一次，请在最新那次上操作 |
| 1 | 服务端确定性计划（`planSource = SERVER_AUTHORED`） | 这次分析不支持从中途继续，请重新分析 |
| 2 | 状态 `needs_human`，错误码 `blocked_graph` 或 `verification_failed`（「失败」状态不可继续） | 这次分析没有停在失败的步骤上 |
| 3 | 至少一个失败步骤（没有 → 上一句）；每个失败步骤的码都在 `tool_failed` / `synthesis_failed` / `model_quota_exhausted` / `org_ai_budget_exhausted` / `step_attempts_exhausted` / `stale_running_exhausted` 里 | 这次的执行记录不完整，请重新分析 |
| 4 | 没有执行中或等待审批的步骤 | 这次分析没有停在失败的步骤上 |
| 5 | 分析记录为「AI 分析未完成」，不是用户取消 | 这次分析没有停在失败的步骤上 |
| 6 | 文件包指纹与开始时相同（只读重算，缺指纹算变了） | 投标文件包已变化，请重新分析 |
| 7 | 继续次数（审计 `tender.workforce.continued` 条数）< 2 | 这次分析已经继续过 2 次，请重新分析 |
| 8 | 失败步骤清零后，已用执行次数 + 未完成步骤数 **<** 上限 | 这次分析的执行次数已接近上限，请重新分析 |
| 锁内 | 旧管线有一单在跑（标记失败待重试之前、之后各查一次） | 这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。（码 `ACTIVE_JOB_EXISTS`） |
| 锁 | 等发起用的项目锁超过 10 秒 | 这个项目正有一次分析在启动，过几秒再试。（码 `ACTIVE_JOB_EXISTS`） |
| 事务 | 判定之后状态被别人改了（任一条件更新没命中） | 状态已变化，请刷新后再试 |

## 3. 改了什么

| 文件 | 改动 |
|---|---|
| `src/lib/tender-workforce/continue-eligibility.ts`（新） | 判定纯函数、十句原因（旧管线 / 正在启动两句引 `SINGLE_ENTRY_TEXT`）、审计动作名、上限 2 |
| `src/lib/workforce-runtime/resume.ts` | 新增 `continueFailedWorkforceStepsInTx`（在调用方事务里：Job `needs_human` → `queued`、尝试 0、立即可认领、清错误；失败步骤 → `pending`、尝试 0、清错误 / 完成时间 / 产出 / 执行记录；调域回调；写用户可见的 `job.resumed`）与 `WorkforceContinueConflictError`；`resumeWorkforceJob` 一行不改（diff 只有 import 行）。运行时基线不改 |
| `src/lib/tender-workforce/trigger-service.ts` | `readTenderJobContinueEligibility`（读数据 + 判定）、`countTenderJobContinued`、`continueTenderWorkforceAnalysis`（组织开关 → `canUserStartFromCard` → 归属 → 锁外判定 → 持锁：查旧管线 → 复查最新与次数 → 注入口 + 停掉失败待重试 → 再查 → 重置；域回调把分析记录改回「分析中」（`workerCursor` 不动）、事务内写审计；任何拒绝都抛出让事务回滚）；卡片接口加 `continuable` |
| `src/app/api/projects/[id]/tender-analysis/agent/route.ts` | POST `action: "continue"`（缺 jobId 400；403 两种；404；409 两种带码、其余只有 error） |
| `src/lib/tender-workforce/agent-card-view.ts` / `src/components/tender-analysis/agent-card.tsx` | `continueButton`、`startButton.secondary`；可继续时主按钮「从失败的这一步继续」（发起按钮那组类）、「重新分析」用「取消」那组类；点继续走同一个 `start`（请求体 `{action:"continue", jobId}`）与 `reduceCardStart`；`reduceTerminalNotify` |
| `src/lib/tender-workforce/job-failure-surfacing.ts` | 收尾先数轮次、按「即将收尾」判可继续，再改记录；把轮次与可继续交给通知；审计 `failed_surfaced` 的 afterData 多记 round / continuable |
| `src/lib/tender-workforce/analysis-run-service.ts` | `failWorkforceTenderAnalysisRun` 加可选 `notification`；新增只读的 `computeCurrentWorkforcePackageFingerprint` |
| `src/lib/tender-auto-analysis/alerts.ts` | 失败通知末句按可继续换句；`tenderFailureSourceKey(runId, round)` 第 n 轮带 `r{n}`；只动失败通知那几个函数 |
| `src/lib/tender-auto-analysis/package.ts` | `getTenderPackageDocuments` 加默认关的 `noHashBackfill` |
| 测试 | 新增 `continue-eligibility.test.ts`（71 项，进 CI 子集）、`continue-from-failed-db.isolated.test.ts`（90 项）；`job-failure-surfacing.test.ts` 加 24 项（卡片按钮 / 正在启动 / 记号 / 末句 / 去重键）；`job-failure-surfacing-db.isolated.test.ts` 加 1 项（第 0 轮去重键不变） |

没动：`prisma/**`、`vercel.json`、运行时架构基线、`src/lib/agent-runtime-v2/**`、`processor.ts`、`single-entry.ts`、`single-entry-rules.ts`、`src/lib/muse-bridge/**`、`openspec/specs/**`、`openspec/config.yaml`、`package.json`（`git diff 6696e21b HEAD -- …` 为空）。

## 4. 怎么验证的

环境：`source /home/user/env.sh`；隔离库 `qy_iso_fix20b`（新建后 `prisma migrate deploy`）。

### 4.1 新测试在改动前的代码上（源码换回 `6696e21b`、判定文件移开，只留测试）

| 测试 | 改动前 | 改动后 |
|---|---|---|
| `npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts` | 0 通过 1 失败（判定模块不存在） | 71 / 0 |
| `NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts` | 29 通过 61 失败（`continue` 返回 400「未知的 action」、卡片接口没有 `continuable`；通过的 29 项是「被拒绝不改数据」「已完成步骤没动」一类不变式） | 90 / 0 |
| `npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` | 跑到 FIX-20b 那一组时崩（`reduceTerminalNotify is not a function`） | 87 / 0 |
| `NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing-db.isolated.test.ts` | 22 / 0（新加的是不变式：第 0 轮去重键不变） | 22 / 0 |

### 4.2 模块测试改动前 / 改动后（隔离库）

| 测试 | 改动前 | 改动后 |
|---|---|---|
| `job-failure-surfacing.test.ts` | 63 / 0 | 87 / 0 |
| `single-entry.test.ts` | 195 / 0 | 195 / 0 |
| `alerts.test.ts` | 30 / 0 | 30 / 0 |
| `t5-p11-resumability.test.ts` | 44 / 0 | 44 / 0 |
| `job-failure-surfacing-db.isolated.test.ts` | 21 / 0 | 22 / 0 |
| `t1b-integration.test.ts` | 43 / 0 | 43 / 0 |
| `phase2c1-pause-resume.test.ts` | 26 / 0 | 26 / 0 |
| `synthesis-degrade-db.isolated.test.ts` | 55 / 0 | 55 / 0 |
| `single-entry-db.isolated.test.ts` | 95 / 0 | 95 / 0 |
| `prod-check-fix18-db.isolated.test.ts` | — | 12 / 0 |
| `t1b-pure.test.ts` / `stop-reason.test.ts` | — | 36 / 0、37 / 0 |

### 4.3 隔离库实测要点（`continue-from-failed-db.isolated.test.ts`）

- **执行次数边界（上限设 12）**：比上限少 1（清零后已用 8 + 未完成 3 = 11）的 Job 继续成功，处理器跑完后 Job「已完成」、分析记录「待审阅」，全 Job 已用执行次数 11；恰好等于上限（9 + 3 = 12）的 Job 请求继续回 409「这次分析的执行次数已接近上限，请重新分析」，Job、步骤、分析记录都不变，卡片接口 `continuable` 为 false。对照：把恰好等于上限的同样一单绕过判定直接放回排队（只在测试里写库），第 9 步完成、全 Job 已用 12 次，Job 停在 `needs_human`「超过最大工具调用次数」，分析记录 `REVIEW_REQUIRED`——这就是选 A 的原因。
- **第 3 步从检查点续跑**：两份文件各一个内容段，检查点里第一份已做完；继续后处理器跑一个时间片，模型请求指向本机假模型服务（只连 127.0.0.1，一律回 400）：第二份文件的内容段发给了模型，第一份的没有再发；检查点的开始时间不变、推进次数从 3 往上数；第一份的结果仍在、没有它的失败记录。
- **跑完**：第 5 步余额不足停下的 Job 继续后由 `processQueuedWorkforceJobs` 认领，跑完：第 1–4、6、7 步的执行次数与产出与继续前逐字节相同，第 5、8、9 步完成，同一条分析记录（id 不变）进入「待审阅」，项目里仍只有一张作业、一条分析记录。失败步骤上预置的 `deadlineCuts: 3` 继续后清掉。
- **两轮收尾**：继续一次后又停下，`failed_surfaced` 审计两条、发起人两条通知，第 1 轮去重键带 `r1`、末句仍提示继续；第二次继续后再停下，三条审计、六条通知、去重键带 `r2`、末句回到「可在项目里重新发起分析。」；第三次继续 409「这次分析已经继续过 2 次」；同一轮重放收尾不多写。
- **并发**：两次继续用测试注入口让第一个请求在锁内多停 1.5 秒，第二个请求在锁外判定通过、进锁后条件更新没命中：一个 200、一个 409「状态已变化，请刷新后再试」，审计与恢复事件各一条。继续与重新分析两种先后顺序各一轮，结束后项目里在跑的一键分析作业都只有一张。
- **旧管线**：旧管线 PENDING 时 409 旧管线那句（码 `ACTIVE_JOB_EXISTS`），不改数据；失败已尝试 2 次的变成已被替代、5 次的不动；用 `setTenderStartBeforeSupersedeHookForTests` 在标记前一刻从另一条连接认领那一单：409，Job 仍需要人工处理、分析记录仍未完成、没有审计，那一单仍是 EXTRACTING、尝试 3 次。
- **等锁超时**：另一个事务拿住锁 12 秒，约 10 秒时 409「这个项目正有一次分析在启动，过几秒再试。」，不改数据。
- **入口与权限**：只读成员 403；有写权限但不在用户级开关名单里的组织管理员 403 `WORKFORCE_DISABLED` 与「开始」同一句；组织没开 403 `FEATURE_DISABLED`；缺 jobId 400；别的项目的 Job 404；不是最新 409；新上传补遗 409「投标文件包已变化」（响应只有 `error` 一个字段，搜不到指纹）；文件包里有缺内容指纹的文件时不可继续，卡片读接口与继续都没有补写指纹。
- **身份**：发起人 A 的 Job 由 B 继续，恢复事件 `principalUserId` = A、`humanActorUserId` = B，审计操作人 B；继续后把 A 的组织成员身份停用，处理器认领时按 A 重新校验，Job 转为需要人工处理（`MEMBERSHIP_INACTIVE`），不以 B 的身份执行。
- **不外露**：继续接口全部响应里搜不到 `model_quota_exhausted`、`blocked_graph`、`tool_failed`、`quota`、`no credits`、`TOOL_FAILED`、锁的键。

### 4.4 门禁

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量 | 新建空库 `qy_full_fix20b`（DROP / CREATE 后 `npx prisma migrate deploy`），`npm test > /home/user/full-tender-job-continue-from-failed.log` | **799 / 809 通过、10 失败**，失败清单与 main 基线 10 项逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB。两个新测试在全量里 71 / 0、90 / 0。跑完库已删 |
| CI 子集 | `env -u DATABASE_ENVIRONMENT DATABASE_URL=…ci… JWT_SECRET=ci-only… NODE_ENV=test npm run test:ci` | 末行 `CI unit subset PASS`，退出码 0（`continue-eligibility.test.ts` 在子集里 71 / 0） |
| 类型 | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | 退出码 0 |
| lint 基线 | `npm run lint:baseline` | PASS（errors 38 / 基线 53，无新增 fingerprint） |
| 测试注册 | `bash scripts/check-test-registry.sh` | OK，已注册 766 个，历史欠账 66 条 |
| 运行时架构 | `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS` |
| OpenSpec | `openspec validate tender-job-continue-from-failed --strict` | valid |
| 不动的路径 | `git diff 6696e21b HEAD -- prisma/ vercel.json src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/agent-runtime-v2/ src/lib/workforce-runtime/processor.ts src/lib/tender-workforce/single-entry.ts src/lib/tender-workforce/single-entry-rules.ts` | 空 |

## 5. 没验证到的

- 生产上的「12-3」：按日志推断它停在需要人工处理 / `blocked_graph`、第 8 步 `synthesis_failed` 或余额不足；FIX-19 之前发起的 Job，若项目里有系统生成的文件，当时的指纹含它们、现在不含，会判为文件包已变化。上线后点继续的结果待生产实测补。
- 隔离库里第 3 步没有跑完（模型请求回 400）；第 3 步完整跑完再接到第 9 步，靠「第 5 步继续后跑完」那一组与 FIX-20 / T5 的既有测试间接覆盖。
- 只读重算指纹的隔离库用例里，缺指纹的那份文件在本机存储里没有原文件，所以「改动前会读存储补写」这一边没有在库里复现，靠源码断言（`continue-eligibility.test.ts`）钉住。
- 卡片的显示只测了纯函数与源码接线；浏览器截图见 §6。

## 6. 截图（本机隔离库的演示数据，生产构建 `next build --webpack` + `next start`）

`docs/acceptance/fix-20b/`，三张在同一个演示项目上依次拍：

| 文件 | 内容 |
|---|---|
| `01-card-continuable.png` | 第 5 步余额不足停下：卡片「AI 分析需要处理：需要人工处理」、原因「卡在第 5 步〈Canonical 风险投影〉：AI 账户余额不足，请联系平台管理员充值」，右边次按钮「重新分析」（有边框）与主按钮「从失败的这一步继续」（主题色底）；下方面板「AI 分析未完成 · 完整分析」 |
| `02-card-after-continue.png` | 在同一个页面里点「从失败的这一步继续」之后：卡片回到「AI 分析中 · 6/9 个任务完成」，只剩「取消」；面板仍是上一次的「AI 分析未完成」 |
| `03-card-done-panel-refreshed.png` | 同一个页面不刷新，另起进程用真处理器跑完（综合汇总走测试注入口）：卡片轮询读到「AI 分析完成，结果已生成」「分析结果已就绪，请在下方审阅确认」，并调用「分析结束」回调，下方面板自动变成「等待审核 · 完整分析」与「批准分析」——这是继续沿用同一个作业号时面板仍会刷新的证据。「重新分析」显得颜色深，是鼠标还停在刚点过的位置（悬停色） |

拍摄说明：演示组织开了 `projects` / `bids` 模块，演示用户是组织 owner、项目管理员；服务端环境变量只给演示组织开一键分析、只把演示用户放进数字员工用户名单。演示数据拍完已从隔离库清掉，构建产物 `.next` 已删。手机宽度没有拍。

## 7. 回退办法、没有开关

没有开关，合并部署即在生产生效。回退 = 回退本 PR：没有 schema、没有数据迁移；回退后已被继续过的 Job 照常由处理器跑完或停下，审计 `tender.workforce.continued` 与第 n 轮的通知留在库里无害（第 0 轮的去重键与改动前相同）。

## 8. 新加或改写的 MODIFIED 块与主规格原文的差异

**`tender/analysis-failure-surfacing`**
- 「只对招投标 Job、每个 Job 只收尾一次」：正文「同一个 Job 无论被处理器重复判为失败多少次」→「同一个 Job 的同一轮无论…」，其后加一轮的定义、继续之后再收尾一次、从未继续过的去重不变三句；场景「重放收尾」的 WHEN 加「、同一轮里」；末尾加场景「继续之后再次停下」。其余逐字不变（标题也不变）。
- 「项目卡片显示原因」：正文里「对能用卡片发起的人（…），按钮 SHALL 仍为「重新分析」（既有的重新发起），对过不了用户级开关的人 SHALL NOT 显示发起按钮」改成「…，这次分析可继续时 SHALL 显示主按钮「从失败的这一步继续」与次按钮「重新分析」（见 `tender/analysis-continue-from-failed`），不可继续时按钮 SHALL 仍为「重新分析」（既有的重新发起），对过不了用户级开关的人 SHALL NOT 显示发起按钮，也 SHALL NOT 显示「从失败的这一步继续」」；「卡片「正在启动…」期间除外」原样保留。场景「卡片上的原因」WHEN 末尾加「，这次分析不可继续」（「当前用户能用卡片发起」保留）；场景「过不了用户级开关的人…」THEN 加「也不显示「从失败的这一步继续」」与一处测试引用；末尾加场景「可继续时两个按钮」。

**`tender/analysis-single-entry`**（以主规格原文为底，只改下面几处）
- 「能用卡片发起的人只看到卡片上的发起按钮」：「发起分析的按钮 SHALL 只有卡片上的「开始 AI 分析」或「重新分析」」后加「（这次分析可继续时另有「从失败的这一步继续」，见 `tender/analysis-continue-from-failed`）」。场景不变。
- 「点下去到新任务出现之间显示「正在启动」」：触发加「或「从失败的这一步继续」」；「发起按钮 SHALL 为不可点的「正在启动…」」→「发起按钮 SHALL 只有一个不可点的「正在启动…」（可继续时的两个按钮合成这一个）」。原有四个场景不变，加场景「点的是继续」。
- 「卡片按钮是正常按钮」：主按钮列表里「重新分析」后加「（与「从失败的这一步继续」同时出现时除外）」并加「从失败的这一步继续」；次按钮从「「取消」」改为「「取消」，以及与「从失败的这一步继续」同时出现时的「重新分析」…（两者颜色与形状相同）」。原场景不变，加场景「可继续时「重新分析」是次按钮」。

## 9. 提交

| 提交 | 内容 |
|---|---|
| `c760f5fd` | 开工复核：四件套对齐、协调会话定的 A / B、TASKFLOW 一行 |
| `80e757fd` | 1.1 两个新测试与注册 |
| `d07fac07` | 2.1 / 2.2 判定与继续动作（含只读重算指纹） |
| `e699a93c` | 2.3 接口与卡片 |
| `ecaed84a` | 2.4 按轮收尾与通知（含卡片 / 通知纯函数用例） |
| `71bd38a6` | 四件套随实施对齐（只读指纹、记号纯函数） |
| 本表所在提交 | 3.1 / 3.2：报告、三张截图、TASKFLOW 产物列、tasks 勾选 |

## 10. 合并后要人做的事

1. 有生产只读权限的人确认「12-3」这张 Job 的状态与第 8 步错误码（FIX-20 design 附录 SQL），上线后看卡片上有没有「从失败的这一步继续」；有就先确认 AI 账户已充值再点，结果补进本报告 §5。
2. 合并后 `/opsx:archive tender-job-continue-from-failed --yes`（独立小 PR），TASKFLOW FIX-20b 改 `[x]`。

## 11. 与八条硬纪律的关系

零 schema（只写既有列与审计 / 事件 / 通知表，继续次数从审计数出）；不涉及出站；不新增队列 / 租约 / 定时任务 / 执行者注册（写入在运行时基线已登记的 `resume.ts`，锁是 FIX-18 既有的事务级锁，`runtime-architecture guards PASS`）；接口与通知只有固定中文；不爬登录页、不涉及邮箱；判定是查表，继续动作零模型调用；两个新测试都已注册。

## 12. 多维审查

（留空，由协调会话补）
