# FIX-20b 报告：招标一键分析失败后，从失败的这一步继续

> **白话说明（合并后谁会发现什么变了）**：
> - 一键分析（「AI 数字员工 · 投标分析」卡片）中途有一步因为余额不足、调用失败之类的执行问题停下后，账号已开通数字员工的人会在卡片上看到主按钮「从失败的这一步继续」，「重新分析」变成旁边的次按钮，按钮下面一行小字说明两者的区别。点继续只重跑失败的那一步及其后面的步骤，已经跑完的步骤（包括 13 分钟的第 3 步已做完的部分）不再重跑，同一条分析记录最后进入「待审阅」。
> - 账号没开通数字员工的人看不到「从失败的这一步继续」。
> - 同一次分析最多继续 2 次，之后只能「重新分析」。
> - 因为 AI 账户余额不足停下的，要先充值再点继续；没充值就点，那一步会再失败一次、又停下。
> - 这种停下发出的「招标分析未能完成」通知，对能点继续的人末句改成「可在项目里点「从失败的这一步继续」，或重新发起分析。」（余额不足时是「充值后可在项目里点…」）；继续之后又停下，会再收到一条新的通知，正文写明「（继续后再次停止）」（以前同一条分析记录只通知一次）。
> - 文件包变了（删了、换了或新传了招标文件）、继续过 2 次、执行次数快用完、步骤记录损坏这几种情况不给继续：卡片上只有「重新分析」，不写原因。
> - **没有开关，合并即在生产生效。**

| 项 | 值 |
|---|---|
| change | `tender-job-continue-from-failed`（新能力 `tender/analysis-continue-from-failed` 18 条要求；改 `tender/analysis-failure-surfacing` 2 条（其一 RENAMED 后 MODIFIED）、`tender/analysis-single-entry` 3 条、`agents/workforce-invocation-budget` 1 条） |
| TASKFLOW | FIX-20b（FIX-20 那一组后面新增一行，`[~]`）；第一轮修订登记了五条「待定」（§12.6） |
| 来源 | Evan 2026-11-22 对「12-3 Indoor Canadian Flag」的生产实测（与 FIX-20 同源），FIX-20 拆出的后半 |
| GATE | design「留给 GATE」G1–G6 按推荐（Evan 2026-11-22）；开工复核时协调会话另定两条（2026-11-30，Lucas 授权「按推荐」）：执行次数条件严格小于上限（A）、继续时停掉旧管线失败待重试（B），见 §1；五个维度审查后协调会话定了第一轮修订清单，见 §12；挑错复核后定了第二轮修订清单，见 §14 |
| 分支 | `claude/zen-turing-azudvx-fix20b`。实施基于 main `6696e21b`（含 FIX-20 #607、FIX-15 #614、FIX-19 #610、FIX-18 #629 及各自的归档、TREE-7、TREE-8）；协调会话随后把 main `989b703c`（BIDPAGE-8 及其归档 #634）合入本分支（合并提交 `a3b83a47`，已由协调会话推送）。第一轮修订基于 `a3b83a47`，开工时 `git fetch origin main` 核对 main 仍是 `989b703c`。协调会话之后又把 main `2cf42e17`（BIDPAGE-8b 及其归档 #636，与本 change 没有重叠的代码文件）合入（合并提交 `eaf2b3bc`，已推送）；第二轮修订基于 `eaf2b3bc`，开工时 main 仍是 `2cf42e17`；两轮修订提交都由协调会话推送 |
| PR | LucasJ880/-#638（协调会话 2026-11-30 开，同日合并，合并提交 `59fad0e6`）；归档 PR #ARCH（archive `2026-11-30-tender-job-continue-from-failed`） |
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
- 重算文件包指纹改为只读：`getTenderPackageDocuments` 原本遇到缺内容指纹、有存储地址的文件会读存储补写，FIX-18 的 `single-entry.test.ts` 钉着「卡片接口的文件提示不调 getTenderPackageDocuments（不读存储、不回写指纹）」。给 `tender-auto-analysis/package.ts` 加了默认关的只读选项 `noHashBackfill`，新函数 `computeCurrentWorkforcePackageFingerprint`（`analysis-run-service.ts`）带上它；缺指纹按缺指纹算、判为文件包已变化。原有调用方行为不变。**第一轮修订 A1 把第 6 条改为对照记录里记下的文件集合，这个选项与新函数都已去掉，`package.ts` 回到 main（§12）。**
- 卡片「已通知结束」的记号写成纯函数 `reduceTerminalNotify`：同一张作业又回到排队 / 分析中就清掉。没有按初稿「请求成功的分支里直接清」，因为 FIX-18 的接线断言钉住了那一段只派发 `request_ok`；效果相同，别人点的继续卡片在轮询里读到分析中也会清。

## 2. 可继续判定的八条与十一句原因（第一轮修订后）

判定在 `src/lib/tender-workforce/continue-eligibility.ts`（纯函数，不连库、不读错误原文），按下表的顺序命中第一条不满足就给那一句（与代码顺序一致：第 3 条的契约码在第 4、5 条之前判）：

| # | 条件 | 不满足时的原因 |
|---|---|---|
| 1 | 本项目最新创建的招投标 Job | 这次分析已不是最新的一次，请在最新那次上操作 |
| 1 | 服务端确定性计划（`planSource = SERVER_AUTHORED`） | 这次分析不支持从中途继续，请重新分析 |
| — | Job 已在排队 / 执行中、而且已被继续过（多半是别人刚点了继续，第一轮修订 A4 新加） | 这次分析已经有人继续了，进度见上面。 |
| 2 | 状态 `needs_human`，错误码 `blocked_graph` 或 `verification_failed`（「失败」状态不可继续）；至少一个失败步骤 | 这次分析没有停在失败的步骤上 |
| 3 | 每个失败步骤的码都在 `tool_failed` / `synthesis_failed` / `model_quota_exhausted` / `org_ai_budget_exhausted` / `step_attempts_exhausted` / `stale_running_exhausted` 里 | 这次的执行记录不完整，请重新分析 |
| 4 | 没有执行中或等待审批的步骤 | 这次分析没有停在失败的步骤上 |
| 5 | 分析记录为「AI 分析未完成」，不是用户取消 | 这次分析没有停在失败的步骤上 |
| 6 | 文件包没变：记录里记下的文件（`TenderAnalysisRunDocument`）都还在、内容指纹没变；分析开始后没有新进来的、按来源属于招标文件包的可分析文件。不看页数与解析状态（第一轮修订 A1） | 投标文件包已变化，请重新分析 |
| 7 | 继续次数（审计 `tender.workforce.continued` 条数）< 2 | 这次分析已经继续过 2 次，请重新分析 |
| 8 | 失败步骤清零后，已用执行次数 + 未完成步骤数 **<** 上限 | 这次分析的执行次数已接近上限，请重新分析 |
| 锁内 | 旧管线有一单在跑（标记失败待重试之前、之后各查一次） | 这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。（码 `ACTIVE_JOB_EXISTS`） |
| 锁 | 等发起用的项目锁超过 10 秒 | 这个项目正有一次分析在启动，过几秒再试。（码 `ACTIVE_JOB_EXISTS`） |
| 事务 | 判定之后状态被别人改了（任一条件更新没命中） | 这次分析的状态刚刚有变化，请按卡片上的最新状态操作。（第一轮修订 A4；原来是「状态已变化，请刷新后再试」） |

## 3. 改了什么

| 文件 | 改动 |
|---|---|
| `src/lib/tender-workforce/continue-eligibility.ts`（新） | 判定纯函数、十一句原因（旧管线 / 正在启动两句引 `SINGLE_ENTRY_TEXT`）、文件包判定 `workforcePackageUnchanged`、审计动作名、上限 2 |
| `src/lib/workforce-runtime/resume.ts` | 新增 `continueFailedWorkforceStepsInTx`（在调用方事务里：Job `needs_human` → `queued`、尝试 0、立即可认领、清错误；失败步骤 → `pending`、尝试 0、清错误 / 完成时间 / 产出 / 执行记录；调域回调；写用户可见的 `job.resumed`，固定字段写在调用方 payload 之后；停下的错误码在运行时侧限定为 `blocked_graph` / `verification_failed`）与 `WorkforceContinueConflictError`；`resumeWorkforceJob` 一行不改（diff 只有 import 行）。运行时基线不改 |
| `src/lib/tender-workforce/trigger-service.ts` | 卡片接口的作业多一个只读字段 `wrapUpWindow`（第二轮修订 Y1）；`readTenderJobContinueEligibility`（读数据 + 判定；文件包只读分析记录、记录文件、项目文件三张表）、`countTenderJobContinued`、`isActiveOrgMember`、`continueTenderWorkforceAnalysis`（组织开关 → 组织有效成员 → `canUserStartFromCard` → 归属 → 锁外判定 → 持锁：查旧管线 → 复查最新与次数 → 注入口 + 停掉失败待重试 → 再查 → 重置；域回调把分析记录改回「分析中」（`workerCursor` 不动）、事务内写审计；任何拒绝都抛出让事务回滚）；卡片接口加 `continuable`（判定成立、`canStart`、组织有效成员） |
| `src/app/api/projects/[id]/tender-analysis/agent/route.ts` | POST `action: "continue"`（缺 jobId、`jobId` 不是字符串、请求体不是对象 400，`cancel` 同样判；403 三种；404；409 两种带码、其余只有 error；意外出错 500） |
| `src/lib/tender-workforce/agent-card-view.ts` / `src/components/tender-analysis/agent-card.tsx` | `continueButton`、`startButton.secondary`；可继续时主按钮「从失败的这一步继续」（发起按钮那组类）、「重新分析」用「取消」那组类；点继续走同一个 `start`（请求体 `{action:"continue", jobId}`）与 `reduceCardStart`；两个按钮下的说明 `buttonHint`；窄屏换行；被拒原因挂作业号与作业状态，`load_ok` 带上读到的作业、作业一变就清掉（第二轮修订 Y3）；收尾窗口（停下 2 分钟以内，`tenderJobInWrapUpWindow`）继续轮询；`reduceTerminalNotify`（清记号时刷新面板） |
| `src/lib/tender-workforce/job-failure-surfacing.ts` | 收尾先数轮次、按「即将收尾」判可继续，再改记录（同一事务里先锁 Job 行、确认仍停着且轮次没变）；把轮次、可继续与按收件人的判定交给通知；审计 `failed_surfaced` 的 afterData 多记 round / continuable；两处测试注入口调用（第二轮修订 Y2，注入口本身在新文件 `surface-test-hook.ts`，生产不设即空操作） |
| `src/lib/tender-workforce/analysis-run-service.ts` | `failWorkforceTenderAnalysisRun` 加可选 `notification` 与同事务条件 `guard` |
| `src/lib/tender-auto-analysis/alerts.ts` | 失败通知末句按可继续、收件人、原因与轮次换句，第 1 轮起正文写「（继续后再次停止）」；`tenderFailureSourceKey(runId, round)` 第 n 轮带 `r{n}`；只动失败通知那几个函数 |
| 测试 | 新增 `continue-eligibility.test.ts`（初版 71 项、第一轮修订后 91 项，进 CI 子集）、`continue-from-failed-db.isolated.test.ts`（90 → 123 项）；`job-failure-surfacing.test.ts` 加 24 项、第一轮修订再加 16 项（63 → 87 → 103）；`job-failure-surfacing-db.isolated.test.ts` 加 1 项（第 0 轮去重键不变） |

第二轮修订另放宽了 FIX-18 `single-entry.test.ts` 的一条接线正则（`load_ok` 允许带上 `job: body.agent.job`），其余断言不动。

没动：`prisma/**`、`vercel.json`、运行时架构基线、`src/lib/agent-runtime-v2/**`、`processor.ts`、`single-entry.ts`、`single-entry-rules.ts`、`src/lib/tender-auto-analysis/package.ts`（第一轮修订后回到 main）、`src/lib/muse-bridge/**`、`openspec/specs/**`、`openspec/config.yaml`、`package.json`（第二轮修订后以合入的 main `2cf42e17` 为底：`git diff 2cf42e17 HEAD -- …` 为空）。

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

### 4.3 隔离库实测要点（`continue-from-failed-db.isolated.test.ts`，初版；第一轮修订补的用例见 §12）

- **执行次数边界（上限设 12）**：比上限少 1（清零后已用 8 + 未完成 3 = 11）的 Job 继续成功，处理器跑完后 Job「已完成」、分析记录「待审阅」，全 Job 已用执行次数 11；恰好等于上限（9 + 3 = 12）的 Job 请求继续回 409「这次分析的执行次数已接近上限，请重新分析」，Job、步骤、分析记录都不变，卡片接口 `continuable` 为 false。对照：把恰好等于上限的同样一单绕过判定直接放回排队（只在测试里写库），第 9 步完成、全 Job 已用 12 次，Job 停在 `needs_human`「超过最大工具调用次数」，分析记录 `REVIEW_REQUIRED`——这就是选 A 的原因。
- **第 3 步从检查点续跑**：两份文件各一个内容段，检查点里第一份已做完；继续后处理器跑一个时间片，模型请求指向本机假模型服务（只连 127.0.0.1，一律回 400）：第二份文件的内容段发给了模型，第一份的没有再发；检查点的开始时间不变、推进次数从 3 往上数；第一份的结果仍在、没有它的失败记录。
- **跑完**：第 5 步余额不足停下的 Job 继续后由 `processQueuedWorkforceJobs` 认领，跑完：第 1–4、6、7 步的执行次数与产出与继续前逐字节相同，第 5、8、9 步完成，同一条分析记录（id 不变）进入「待审阅」，项目里仍只有一张作业、一条分析记录。失败步骤上预置的 `deadlineCuts: 3` 继续后清掉。
- **两轮收尾**：继续一次后又停下，`failed_surfaced` 审计两条、发起人两条通知，第 1 轮去重键带 `r1`、末句仍提示继续；第二次继续后再停下，三条审计、六条通知、去重键带 `r2`、末句回到「可在项目里重新发起分析。」；第三次继续 409「这次分析已经继续过 2 次」；同一轮重放收尾不多写。
- **并发**：两次继续用测试注入口让第一个请求在锁内多停 1.5 秒，第二个请求在锁外判定通过、进锁后条件更新没命中：一个 200、一个 409「状态已变化，请刷新后再试」（第一轮修订 A4 后这句改为「这次分析的状态刚刚有变化，请按卡片上的最新状态操作。」），审计与恢复事件各一条。继续与重新分析两种先后顺序各一轮，结束后项目里在跑的一键分析作业都只有一张。
- **旧管线**：旧管线 PENDING 时 409 旧管线那句（码 `ACTIVE_JOB_EXISTS`），不改数据；失败已尝试 2 次的变成已被替代、5 次的不动；用 `setTenderStartBeforeSupersedeHookForTests` 在标记前一刻从另一条连接认领那一单：409，Job 仍需要人工处理、分析记录仍未完成、没有审计，那一单仍是 EXTRACTING、尝试 3 次。
- **等锁超时**：另一个事务拿住锁 12 秒，约 10 秒时 409「这个项目正有一次分析在启动，过几秒再试。」，不改数据。
- **入口与权限**：只读成员 403；有写权限但不在用户级开关名单里的组织管理员 403 `WORKFORCE_DISABLED` 与「开始」同一句；组织没开 403 `FEATURE_DISABLED`；缺 jobId 400；别的项目的 Job 404；不是最新 409；新上传补遗 409「投标文件包已变化」（响应只有 `error` 一个字段，搜不到指纹）；文件包里有缺内容指纹的文件时不可继续，卡片读接口与继续都没有补写指纹。
- **身份**：发起人 A 的 Job 由 B 继续，恢复事件 `principalUserId` = A、`humanActorUserId` = B，审计操作人 B；继续后把 A 的组织成员身份停用，处理器认领时按 A 重新校验，Job 转为需要人工处理（`MEMBERSHIP_INACTIVE`），不以 B 的身份执行。
- **不外露**：继续接口全部响应里搜不到 `model_quota_exhausted`、`blocked_graph`、`tool_failed`、`quota`、`no credits`、`TOOL_FAILED`、锁的键。

### 4.4 门禁（初版，基于 main `6696e21b`；合入 `989b703c` 与第一轮修订之后的数字见 §12.5）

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

- 生产上的「12-3」：按日志推断它停在需要人工处理 / `blocked_graph`、第 8 步 `synthesis_failed` 或余额不足。第一轮修订之后文件包判定对照记录里记下的文件，FIX-19 之前发起、当时含系统生成文件的 Job 不会再因此判为变了。上线后点继续的结果待生产实测补。
- 隔离库里第 3 步没有跑完（模型请求回 400）；第 3 步完整跑完再接到第 9 步，靠「第 5 步继续后跑完」那一组与 FIX-20 / T5 的既有测试间接覆盖。
- （初版的这一条已由第一轮修订 B4 补上：隔离库用 `PRODUCT_CONTENT_LOCAL_STORE` 与 `putPrivateBlob` 放真文件，断言卡片读接口与继续都不读存储、不回写指纹；把第 6 条换回按选包规则重算的变异会被它抓住，§12.4。）
- 「卡片 `continuable` 在算不出来时为 false」没有专门的用例（要在判定里注入异常）；收尾窗口的 2 分钟边界在纯函数里测（119.999 秒算、120 秒不算），隔离库只测刚停下与 3 分钟前停下两点；组织没开一键分析时为 false 有用例（B8）。
- 卡片的显示只测了纯函数与源码接线；浏览器截图见 §6。

## 6. 截图（本机隔离库的演示数据，生产构建 `next build --webpack` + `next start`）

`docs/acceptance/fix-20b/`。01–03 是初版在同一个演示项目上依次拍的；第一轮修订后重拍了可继续的卡片（04，含两个按钮下那行说明）与手机宽度 390 的一张（05）：

| 文件 | 内容 |
|---|---|
| `01-card-continuable.png` | （初版）第 5 步余额不足停下：卡片「AI 分析需要处理：需要人工处理」、原因「卡在第 5 步〈Canonical 风险投影〉：AI 账户余额不足，请联系平台管理员充值」，右边次按钮「重新分析」（有边框）与主按钮「从失败的这一步继续」（主题色底）；下方面板「AI 分析未完成 · 完整分析」。第一轮修订之后按钮下多一行说明，见 04 |
| `02-card-after-continue.png` | 在同一个页面里点「从失败的这一步继续」之后：卡片回到「AI 分析中 · 6/9 个任务完成」，只剩「取消」；面板仍是上一次的「AI 分析未完成」（第一轮修订 A12 之后，这一刻会刷新一次面板） |
| `03-card-done-panel-refreshed.png` | 同一个页面不刷新，另起进程用真处理器跑完（综合汇总走测试注入口）：卡片轮询读到「AI 分析完成，结果已生成」「分析结果已就绪，请在下方审阅确认」，并调用「分析结束」回调，下方面板自动变成「等待审核 · 完整分析」与「批准分析」——这是继续沿用同一个作业号时面板仍会刷新的证据。「重新分析」显得颜色深，是鼠标还停在刚点过的位置（悬停色） |
| `04-card-continuable-hint.png` | （第一轮修订）1360 宽、同样停在第 5 步余额不足的卡片：次按钮「重新分析」、主按钮「从失败的这一步继续」，按钮下面一行浅灰字「「从失败的这一步继续」保留已做完的步骤，只补做没做完的；「重新分析」从第一步重来，用时更长。」（A5）。左栏宽 723px，按钮仍在右侧同一行 |
| `05-card-continuable-390.png` | （第一轮修订）390 宽（手机）同一张卡片：两个按钮换到左栏下面一行，说明在按钮下面；左栏宽 247px（审查时是 32px，A3） |

拍摄说明：演示组织开了 `projects` / `bids` 模块，演示用户是组织 owner、项目管理员；服务端环境变量只给演示组织开一键分析、只把演示用户放进数字员工用户名单。演示数据拍完已从隔离库清掉，构建产物 `.next` 已删。

## 7. 回退办法、没有开关

没有开关，合并部署即在生产生效。回退 = 回退本 PR：没有 schema、没有数据迁移；回退后已被继续过的 Job 照常由处理器跑完或停下，审计 `tender.workforce.continued` 与第 n 轮的通知留在库里无害（第 0 轮的去重键与改动前相同）。

## 8. 新加或改写的 MODIFIED 块与主规格原文的差异

**`tender/analysis-failure-surfacing`**
- 「只对招投标 Job、每个 Job 只收尾一次」：第一轮修订（C5）先 RENAMED 为「只对招投标 Job、每个 Job 每一轮只收尾一次」，再以新名字 MODIFIED（openspec 1.15 先应用 RENAMED 再应用 MODIFIED，归档演练通过，§12.5）。正文「同一个 Job 无论被处理器重复判为失败多少次」→「同一个 Job 的同一轮无论…」，其后加一轮的定义、继续之后再收尾一次、从未继续过的去重不变三句，第一轮修订再加「上一轮迟到的收尾 SHALL NOT 改动已被继续的新一轮的分析记录」（A7）；场景「重放收尾」的 WHEN 加「、同一轮里」；末尾加场景「继续之后再次停下」「迟到的上一轮收尾」。其余逐字不变。
- 「项目卡片显示原因」：正文里「对能用卡片发起的人（…），按钮 SHALL 仍为「重新分析」（既有的重新发起），对过不了用户级开关的人 SHALL NOT 显示发起按钮」改成「…，这次分析可继续时 SHALL 显示主按钮「从失败的这一步继续」与次按钮「重新分析」（见 `tender/analysis-continue-from-failed`），不可继续时按钮 SHALL 仍为「重新分析」（既有的重新发起），对过不了用户级开关的人 SHALL NOT 显示发起按钮，也 SHALL NOT 显示「从失败的这一步继续」」；「卡片「正在启动…」期间除外」原样保留。场景「卡片上的原因」WHEN 末尾加「，这次分析不可继续」（「当前用户能用卡片发起」保留）；场景「过不了用户级开关的人…」THEN 加「也不显示「从失败的这一步继续」」与一处测试引用；末尾加场景「可继续时两个按钮」。

**`agents/workforce-invocation-budget`**（第一轮修订 C4 新加，以 FIX-15 主规格原文为底）
- 「被截止中止的累计次数有上限」：正文「中间任何一次让出（…）SHALL NOT 清零已有次数」之后加「；用户「从失败的这一步继续」时，被重置的那一步的累计次数 SHALL 清零（见 `tender/analysis-continue-from-failed`）」，其余逐字不变；原有五个场景不变，末尾加场景「从失败的这一步继续时清零」。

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
| `5521db59` | 3.1 / 3.2：报告、三张截图、TASKFLOW 产物列、tasks 勾选 |
| `a3b83a47` | （协调会话）合入 main `989b703c` |
| `bbcf06f7` | 第一轮修订：代码与测试（A1–A12、B1–B9） |
| `1afdf2a0` | 第一轮修订：四件套（C1–C6、C9–C11 与随 A 组改的规格 / design / proposal / tasks）、报告（C7、C8、§12）、TASKFLOW（C12）、两张新截图 |
| `eaf2b3bc` | （协调会话）合入 main `2cf42e17` |
| `2c0f399a` | 第二轮修订：代码与测试（Y1、Y2、Y3、Y5，`test-all.sh` 标签） |
| 本表所在提交 | 第二轮修订：四件套（Y1 / Y3 规格、Y2 场景引用、Y4 / Y6 design 与规格精简）、报告 §14、TASKFLOW 一行 |

## 10. 合并后要人做的事

1. 「12-3 Indoor Canadian Flag」上线后试一次「从失败的这一步继续」，结果补进本报告 §5：
   1. **先确认这张作业的状态**：有生产只读权限的人跑 FIX-20 design 附录 SQL，看「12-3」最新一张一键分析作业是不是「需要人工处理」（`blocked_graph`），以及第 8 步的错误码。
   2. **在哪里**：打开「12-3 Indoor Canadian Flag」项目页，看「AI 数字员工 · 投标分析」卡片。
   3. **谁来点**：账号已开通数字员工、有这个项目写权限、仍在组织里的人（比如项目负责人或这次分析的发起人）。没开通的人卡片上看不到这个按钮。
   4. **先充值**：卡片上的原因写「AI 账户余额不足」时，先请平台管理员给 AI 账户充值，再点。
   5. **点完会看到什么**：按钮先变成灰的「正在启动…」，几秒后卡片回到「AI 分析中 · N/9 个任务完成」，只剩「取消」，下方面板跟着变成分析中。约 2 分钟内定时任务接手往下跑；跑完后卡片显示「AI 分析完成，结果已生成」，下方面板变成「等待审核」，点「批准分析」照常审阅。
   6. **卡片上没有这个按钮怎么办**：只有「重新分析」时，说明这次不可继续（文件包变了、已继续过 2 次、执行次数快用完、步骤记录不完整，或作业停下的方式不对）；卡片不写是哪一种（TASKFLOW 已登记待定），点「重新分析」从第一步重来。按钮在、点了却在卡片上出现一句红字原因时，按那句做。
   7. **又失败了怎么办**：会再收到一条「招标分析未能完成」通知，正文写「（继续后再次停止）」。卡片上还有「从失败的这一步继续」就可以再点一次（同一次分析最多继续 2 次）；第 2 次继续后又停下，通知末句写「已继续过 2 次」，只能「重新分析」。
2. 合并后 `/opsx:archive tender-job-continue-from-failed --yes`（独立小 PR），TASKFLOW FIX-20b 改 `[x]`。

## 11. 与八条硬纪律的关系

零 schema（只写既有列与审计 / 事件 / 通知表，继续次数从审计数出）；不涉及出站；不新增队列 / 租约 / 定时任务 / 执行者注册（写入在运行时基线已登记的 `resume.ts`，锁是 FIX-18 既有的事务级锁，`runtime-architecture guards PASS`）；接口与通知只有固定中文；不爬登录页、不涉及邮箱；判定是查表，继续动作零模型调用；两个新测试都已注册。

## 12. 第一轮修订（2026-11-30）

五个维度（正确性 corr、安全 sec、规格一致性 spec、使用流畅 ux、测试变异 mut）审查了头 `a3b83a47`，协调会话定了修订清单：A1–A12、B1–B9、C1–C12 要改，D 组不改，E 组收尾。只有 A1 是合并前必须修的。

### 12.1 合入 main 与核对

- 协调会话已把 main `989b703c`（BIDPAGE-8 及其归档 #634）合入本分支，合并提交 `a3b83a47`。协调会话报的合入后数字：注册 769，CI 子集 PASS，typecheck 0，`openspec validate --specs --strict` 181。
- 开工时 `git fetch origin main`：main 仍是 `989b703c`，没有新提交要合。
- A1 的前提：一键分析的记录文件集合 `TenderAnalysisRunDocument` 由 `tenderAnalysisRun.create` 的嵌套 `documents.create` 与 `sourceHashFingerprint` 一起写入，用的是同一组文件（`analysis-run-service.ts` 建记录那一段），从一键分析上线起就这样写，齐全；不用停下回报。文件被删时这一行级联删掉，所以「删了一份」靠拿记下的集合重算指纹、对照记录上的指纹来发现。

### 12.2 逐条处理

| 条目 | 处理 | 提交 |
|---|---|---|
| A1 文件包误判 | 第 6 条改为对照记录里记下的文件集合：记下的文件都在、内容指纹没变（先用记下的集合按同一算法重算、对照记录上的指纹，发现删了一份；再逐份比内容指纹，发现换了内容）；分析开始后没有新进来的、按 FIX-19 来源口径属于招标文件包的可分析文件。不看页数与解析状态。`noHashBackfill` 与只读重算函数去掉，`package.ts` 回到 main。补隔离库：120 页、一份解析失败仍可继续；删一份、换内容、新传一份招标文件不可继续 | `bbcf06f7`；四件套本表所在提交 |
| A2 被移出组织的人 | 继续在组织开关之后、用户级开关之前查点击人是不是组织有效成员，不是回 403「无权修改该项目」（与项目写权限被拒同一句，返回里不带码）；卡片 `continuable` 同一判定。`single-entry.ts` 不改；`requireProjectWriteAccess` 的缺口见 TASKFLOW「FIX-21 后续 4」。补隔离库：被移出组织的项目负责人、项目管理员成员各一 | 同上 |
| A3 窄屏 | 外层 `flex-wrap`，左栏 `min-w-0 flex-1 basis-60`，按钮区 `flex-wrap`；源码断言；05 号截图 | 同上 |
| A4 红字一直留着 | 被拒原因同时记作业号与当时的作业状态，状态变了不再显示（纯函数用例）；新原因「这次分析已经有人继续了，进度见上面。」（锁外判定时作业已在排队 / 执行中、且继续过）；状态变化那句改为「这次分析的状态刚刚有变化，请按卡片上的最新状态操作。」；原因从十句变十一句，规格、代码、测试逐字同步 | 同上 |
| A5 两个按钮的说明 | 按钮下一行浅灰字「「从失败的这一步继续」保留已做完的步骤，只补做没做完的；「重新分析」从第一步重来，用时更长。」，规格逐字、测试钉住；04 号截图 | 同上 |
| A6 收尾窗口 | 作业「需要你处理」/「失败」、记录仍「分析中」时继续每 8 秒读取，显示「正在整理分析记录…」；纯函数用例 | 同上 |
| A7 迟到的收尾 | `failWorkforceTenderAnalysisRun` 加可选同事务条件；收尾在同一事务里先 `FOR UPDATE` 锁 Job 行，确认仍停着、再重数轮次，与开头一致才改记录。隔离库：把第 0 轮收尾停在改记录之前，期间继续成功，收尾放弃、记录仍分析中、不写审计、不发通知 | 同上 |
| A8 `resume.ts` 加固 | 固定字段写在调用方 payload 之后；停下的错误码在运行时侧与允许集合取交集；JSDoc 写明须持有业务域发起锁；源码断言全仓只有 `trigger-service.ts` 引用 | 同上 |
| A9 畸形 `jobId` | `continue` 与 `cancel` 都先判 `typeof === "string"`，否则 400「jobId 无效」；请求体不是对象 400「无效的请求体」。补用例（数字、对象、数组、`null` 请求体） | 同上 |
| A10 按收件人选末句 | 收件人是组织有效成员且过得了 `canUserStartFromCard` 才用「点继续」那句；隔离库：发起人开通、项目负责人没开通，两条末句不同 | 同上 |
| A11 通知文案 | 第 1 轮起正文「已停止（继续后再次停止）」；余额不足末句「充值后可在项目里点…」；本组织费用上限末句「调高本组织本月 AI 费用上限后可在项目里点…」（清单写「充值后」，费用上限不是充值能解的，改按原因写——这一处与清单字面不同，请审）；继续满 2 次末句「已继续过 2 次，可在项目里重新发起分析。」。从未继续过的 Job 去重键与正文和改动前一致，只有可继续时的末句按原因变了 | 同上 |
| A12 刷新面板 | `reduceTerminalNotify` 清记号时返回 `refresh: true`，卡片调一次 `onAnalysisFinished`；纯函数用例与接线断言 | 同上 |
| B1 | 第 7 组加「项目里另有一张更早的作业」：最新那张 `continuable` 为 true、继续 200 | `bbcf06f7` |
| B2 | 5c 加一条失败待重试的旧管线记录：409 后仍是 `FAILED` | 同上 |
| B3 | 失败步骤预置半截 `outputJson`，继续后被清掉 | 同上 |
| B4 | A1 去掉了 `noHashBackfill`，改为：`PRODUCT_CONTENT_LOCAL_STORE` + `putPrivateBlob` 放真文件，分析开始后进来一份缺内容指纹的招标文件，卡片读接口与继续都判「文件包已变化」，且没有读存储补写指纹 | 同上 |
| B5 | 纯函数补 E03（错误码可继续但状态是失败 / 已取消）、E25（部分执行算已完成）、E30（第 1 条两半的先后）、V04（取消请求进行中继续按钮不可点）、E17（记录没记指纹、记录里没有文件判为变了）。E17 这条变异在 A1 改写后等价（§12.4） | 同上 |
| B6 | 只读成员放进用户级开关名单，断言 `error === "无权修改该项目"`、不是 `WORKFORCE_DISABLED` | 同上 |
| B7 | 继续与重新分析同时发起：至少一个 200，剩下在跑的那一单不是需要人工处理 | 同上 |
| B8 | 补了：收尾后、发通知前已有人继续不发通知；`resume.ts` 域回调返回 false 时整个事务回滚；持锁时才发现不是最新 / 继续满 2 次（FIX-18 注入口在锁内改状态）；组织没开一键分析时卡片 `continuable` 为 false；继续动作本身不调模型（假模型服务请求数不变）。没补：`continuable` 在判定抛错时为 false（要往判定里注入异常，没有现成的注入口），列在 §5 | 同上 |
| B9 | 放宽：F03（JSX 属性换序）、F04（`as const`）的断言改成不依赖写法；F01、F02 钉的是 `noHashBackfill` 的写法，随 A1 删掉。收紧：W01 的锁内顺序断言改为取继续函数去掉注释后的代码，要求「查旧管线 → 注入口 → 停掉失败待重试 → 无条件再查」逐句连着出现（中间插条件就对不上）；`:162` 那条（「AI 分析未完成」与 `AGENT_FAILED` 相同）改读去掉注释的源码 | 同上 |
| C1 | 规格「拒绝原因的写法」的表改成与代码同一顺序（契约码在第 4、5 条之前），代码不动；design D1 同步 | 本表所在提交 |
| C2 | 删掉规格里「关键步骤 SHALL 定义为综合汇总以外的每一步」；design 里「关键步骤」只作动机说明 | 同上 |
| C3 | 返回表补 500「继续失败，请稍后重试」与两种 400；因字数上限拆成单独一条要求「继续接口对畸形请求与意外出错的返回」 | 同上 |
| C4 | 新增 `agents/workforce-invocation-budget` 的 MODIFIED「被截止中止的累计次数有上限」（以主规格原文为底，加「从失败的这一步继续时清零」与一个场景） | 同上 |
| C5 | 用 RENAMED 把 FIX-15 收尾那条改名为「…每个 Job 每一轮只收尾一次」，再以新名字 MODIFIED；临时副本里归档演练通过 | 同上 |
| C6 | 场景「两次继续并发」写明两个请求都在对方生效之前判定过；另一请求在对方生效之后才判定时原因为「已经有人继续了」 | 同上 |
| C7 | 本报告表头、§3「没动」改用 `989b703c` 作对比底；注册数、test-all 数按本轮实际值写在 §12.5；写明合入后重跑过的门禁 | 同上 |
| C8 | 报告开头白话改写（卡片上只有「重新分析」不写原因；没开通的人看不到继续；最多 2 次；先充值再点；「账号已开通数字员工的人」）；§10 第 1 条按页面写步骤 | 同上 |
| C9 | design Risks 与 G5 写明继续时不复查发起人的用户级开关及影响面；不改代码 | 同上 |
| C10 | design 硬纪律第 7 条改为「不新增调用点；失败步骤在既有调用点上重跑，次数有上限，比重新分析少」 | 同上 |
| C11 | design Risks 记一笔；A10 之后，作业停下前组织已关一键分析时末句已是普通句，只剩「通知发出之后组织才关」这个窄窗口 | 同上 |
| C12 | TASKFLOW 登记五条「待定」（§12.6） | 同上 |

### 12.3 D 组（不改）与理由

- spec S11：通知 metadata 的 `round`、审计的 `continuable`、恢复事件的 `continueRound` 是内部字段，用户看不到，规格不写；它们只为排查与数轮次服务，改名或去掉不影响对外行为。
- mut 判为等价或冗余的变异（E34、T21、T10、T11、T13、T14、R01、R02、R11、R12）不补专门用例：等价的变异改了写法不改行为；冗余的已被别的用例抓住。其中 T10、T11、R11 这三条，B8 顺带补的用例已经能抓（§12.4）。J01、X08 这类异常分支，B8 能顺带补的补了（`resume.ts` 回滚分支）；「判定抛错时 `continuable` 为 false」没有补，原因见 B8。
- ux F7（不可继续时卡片写原因）只登记 TASKFLOW，不在本次做：要改规格「不可继续时只显示既有的按钮」，并且要决定十一句里哪几句适合放在卡片上。

### 12.4 变异 → 现在被谁抓住

在本分支副本里逐条改源码、跑对应测试，再复原（脚本在本机暂存目录，不入库）。「抓住」= 对应测试退出码非 0。

测试简称：CE = `continue-eligibility.test.ts`，JFS = `job-failure-surfacing.test.ts`，CFF = `continue-from-failed-db.isolated.test.ts`（隔离库）。29 条全部符合预期：27 条应被抓住的都被抓住，2 条等价变异（B9 放宽）都存活。

| 变异 | 改了什么 | 条目 | 现在被谁抓住 |
|---|---|---|---|
| B1-T16 | 判定里取「最新」时取了最早一张 | B1 | CFF「项目里还有一张更早的作业：最新那张 `continuable` 为 true / 继续成功」（121 / 2） |
| B2-T07 | 标记后查到旧管线时拒绝但不回滚 | B2 | CFF「被拒后另一条失败待重试的记录仍为 FAILED」（122 / 1） |
| B3-R10 | 失败步骤的 `outputJson` 不清 | B3 | CFF「失败的第 5 步…产出（预置的半截产出）清掉」（122 / 1） |
| A1/B4-old | 第 6 条换回按选包规则重算整包指纹（会读存储、回写指纹） | A1、B4 | CFF 4 条：B4「缺内容指纹的新文件…没有读存储补写指纹」；A1「120 页之后卡片 `continuable` 为 true」「…继续成功」「一份解析失败仍可继续」（119 / 4） |
| B5-E03 | 第 2 条不查 Job 状态 | B5 | CE「错误码可继续、但状态是失败或已取消：不可继续」（90 / 1） |
| B5-E25 | 「已完成」口径漏 `partially_executed` | B5 | CE「部分执行的步骤算已完成：3 + 6 = 9，上限 10 可、9 不可」（90 / 1） |
| B5-E30 | 第 1 条两半对调 | B5 | CE「不是最新又不是确定性计划：先报不是最新」（90 / 1） |
| B5-V04 | 继续按钮在请求进行中不禁用 | B5 | JFS「取消请求进行中：两个按钮都不可点」（102 / 1） |
| B6-M1 | POST 改用项目读权限 | B6 | CFF「只读成员…403「无权修改该项目」，不是 WORKFORCE_DISABLED」等 6 条（117 / 6） |
| B7-T01 | 继续不拿锁、自己开事务 | B7 | CFF「另一个事务拿住锁 12 秒：约 10 秒时 409「正在启动」」「等锁超时：不改数据」，之后测试中止 |
| B8-notify | 失败通知不看记录状态 | B8 | CFF「收尾之后、发通知之前已有人继续：不再发」（122 / 1） |
| B8-R11 | `resume.ts` 域回调返回 false 时不抛 | B8 | CFF「域回调返回 false：整个事务回滚」「运行时只认 blocked_graph / verification_failed」（121 / 2） |
| B8-T10 | 锁内不复查「最新」 | B8 | CFF「持锁时才发现已不是最新的一次：409」（122 / 1） |
| B8-T11 | 锁内不复查继续次数 | B8 | CFF「持锁时才发现已继续满 2 次：409」（122 / 1） |
| B9-F03 | （等价）继续按钮的 JSX 属性换序 | B9 | 存活（JFS 103 / 0），符合预期：断言不再依赖属性顺序 |
| B9-F04 | （等价）`ANALYSIS_RUN_FAILED` 加 `as const` | B9 | 存活（CE 91 / 0），符合预期 |
| B9-W01 | 停掉失败待重试那一句文字留着、永不执行 | B9 | CE 锁内顺序断言（90 / 1）；CFF「失败、已尝试 2 次的那条变成已被替代」（122 / 1） |
| A2 | 继续不查点击人是不是组织有效成员 | A2 | CFF「被移出组织、但仍是项目负责人的人点继续：403」「被拒后不改数据」，之后测试中止 |
| A4 | 不给「已经有人继续了」那句 | A4 | CE「已经有人继续了…」（90 / 1）；CFF「已被继续、在排队的 Job 再点继续：409「这次分析已经有人继续了…」」（122 / 1） |
| A4-card | 被拒红字不看作业状态 | A4 | JFS「继续被拒的红字：作业回到分析中、或跑完之后不再显示」（102 / 1） |
| A5 | 两个按钮时不给说明 | A5 | JFS「可继续时按钮下面那行说明逐字」（102 / 1） |
| A6 | 收尾窗口不轮询 | A6 | JFS「作业已停下 / 失败、分析记录还在分析中：继续读」2 条（101 / 2） |
| A7 | 迟到收尾不确认 Job 仍停着 | A7 | CFF「迟到的第 0 轮收尾不改新一轮的分析记录」「Job 仍停着、轮次一致才放行」（121 / 2） |
| A8-payload | 恢复事件里固定字段写在调用方 payload 前面（会被覆盖） | A8 | CE「调用方的字段先展开，固定字段写在后面」（90 / 1） |
| A9 | `jobId` 不判是不是字符串 | A9 | CFF 畸形 `jobId` 那一条：路由抛 `TypeError: raw.trim is not a function`，测试中止 |
| A10 | 通知不按收件人判能不能继续 | A10 | CFF「没开通的项目负责人用普通末句」等 3 条（120 / 3） |
| A11 | 第 n 轮正文不写「（继续后再次停止）」 | A11 | JFS（102 / 1）；CFF「第 1 轮起正文写明…」「继续满两次之后…」（121 / 2） |
| A12 | 清掉记号时不刷新面板 | A12 | JFS「被继续、回到分析中：清掉记号，并刷新一次下方面板」（102 / 1） |

清单里另外几条的情况：
- B5 的 E17（第 6 条的空值保护）：A1 改写后，去掉「记录没记指纹、记录里没有文件就判变了」这句保护，后面的指纹对照同样判为变了（记下的集合为空时重算出的指纹与记录上的对不上），变异等价；用例照补（CE「分析记录没记指纹、或记录里一份文件都没有：变了」），单独跑这条变异 CE 91 / 0 存活。
- B9 的 F01、F02 钉的是 `noHashBackfill` 的写法，A1 去掉了它，那两条断言随之删掉。
- D 组里的 T10、T11、R11 就是上表的 B8-T10、B8-T11、B8-R11，B8 补的用例已能抓住。

### 12.5 隔离库与门禁数字

**改动前 / 改动后（隔离库 `qy_iso_fix20b`）**：「改动前」是 `a3b83a47` 的源码配本轮的测试。

| 测试 | 改动前 | 改动后 |
|---|---|---|
| `npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts` | 44 通过 21 失败后崩（`workforcePackageUnchanged is not a function`；失败的是十一句原因、A4 两条，以及判定入参从指纹改成 `packageUnchanged` 后旧判定一律判「文件包已变化」的那些） | 91 / 0 |
| `npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` | 83 / 20（A3–A6、A10–A12 的卡片与通知用例） | 103 / 0 |
| `NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts` | 11 通过 2 失败后崩：两条失败是 A10 / A11 的末句；第 13 项畸形 `jobId` 在路由里抛 `TypeError: (body.jobId ?? "").trim is not a function`（A9 改前就是 500） | 123 / 0 |

A1 的两条在改动前的判法下会失败：因为上面那次跑在 A9 处崩了，没走到 A1 那几组，所以另用变异 `A1/B4-old`（把第 6 条换回按选包规则重算整包指纹，即初版的判法、不带只读选项）跑了一遍完整的隔离库测试：CFF 119 / 4，失败的 4 条正是 A1 的「120 页之后卡片 `continuable` 为 true」「120 页之后继续成功」「两份文件里一份解析失败仍可继续」与 B4 那条；「删一份 / 换内容 / 新传一份不可继续」三条在旧判法下也成立（旧判法本来就会判变了），所以不失败。

**回归（隔离库，改动后）**：`job-failure-surfacing-db` 22 / 0、`synthesis-degrade-db` 55 / 0、`invocation-deadline-db` 83 / 0、`package-source-db` 52 / 0、`single-entry-db` 95 / 0、`single-entry` 195 / 0、`t1b-pure` 36 / 0、`stop-reason` 37 / 0、`t1b-integration` 43 / 0、`phase2c1-pause-resume` 26 / 0、`t5-p11-resumability` 44 / 0、`alerts` 30 / 0、`prod-check-fix18-db` 12 / 0。

**门禁（合入 `989b703c` 与第一轮修订之后全部重跑；代码在 `bbcf06f7`，之后的提交只改四件套、报告、TASKFLOW 与截图）**

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量 | 新建空库 `qy_full_fix20b`（DROP / CREATE 后 `npx prisma migrate deploy`），`npm test > /home/user/full-tender-job-continue-from-failed.log` | **803 / 813 通过、10 失败**，失败清单与初版全量（799 / 809）的 10 项逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB。总数多出的 4 项来自合入的 main `989b703c`（注册数 766 → 769 也是），本轮没有新增测试文件。两个新测试在全量里 91 / 0、123 / 0。跑完库已删 |
| CI 子集 | `env -u DATABASE_ENVIRONMENT DATABASE_URL=postgresql://ci:ci@127.0.0.1:5432/ci?schema=public DIRECT_URL=… JWT_SECRET=ci-only-jwt-secret-not-for-production NODE_ENV=test npm run test:ci` | 末行 `CI unit subset PASS`，退出码 0（`continue-eligibility.test.ts` 在子集里 91 / 0） |
| 类型 | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | 退出码 0 |
| lint 基线 | `npm run lint:baseline` | PASS（errors 38 / 基线 53，无新增 fingerprint） |
| 测试注册 | `bash scripts/check-test-registry.sh` | OK，已注册 769 个，历史欠账 66 条 |
| 运行时架构 | `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS` |
| OpenSpec | `openspec validate tender-job-continue-from-failed --strict`；`openspec validate --specs --strict`；在临时副本里 `openspec archive tender-job-continue-from-failed --yes` 后再 `--specs --strict` | valid；181 / 181；归档演练 `+ 17, ~ 6, - 0, → 1`，之后 182 / 182 |
| 不动的路径 | `git diff 989b703c HEAD -- prisma/ vercel.json package.json package-lock.json .claude/launch.json openspec/specs/ openspec/config.yaml src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/agent-runtime-v2/ src/lib/workforce-runtime/processor.ts src/lib/tender-workforce/single-entry.ts src/lib/tender-workforce/single-entry-rules.ts src/lib/tender-auto-analysis/package.ts src/lib/muse-bridge/` | 空；`docs/` 下没有删除 |

### 12.6 登记的「待定」（TASKFLOW，C12）

1. 第 2 步把一份文件的页数写成 80 以上之后，点「重新分析」时新作业的文件包会漏掉这份文件（`package.ts:194-199` 对一键分析同样生效；corr C1 顺带发现，归选包规则）。
2. 被移出组织的人仍收到失败通知（`resolveFailureRecipients`，sec S5）。
3. 不可继续时卡片不写原因（ux F7）。
4. 状态行「AI 分析需要处理：需要人工处理」重复，步骤名里有英文「Canonical」（ux F10）。
5. 发起人被移出组织后，那一轮的原因写成「卡在第 5 步…需要人工处理」，真正原因是执行身份失效（sec 顺带发现）。

## 14. 第二轮修订（2026-11-30，挑错复核后）

挑错复核的对象是 `eaf2b3bc`（协调会话已把 main `2cf42e17` 合入），没有阻断。修订清单 Y1–Y6：Y1–Y3 合并前改，Y4–Y6 一并做。开工时 `git fetch origin main`，main 仍是 `2cf42e17`，不用再合。

### 14.1 逐条处理

| 条目 | 处理 | 提交 |
|---|---|---|
| Y1 收尾窗口的轮询没有上限 | 只在作业停下 2 分钟以内算收尾窗口，等审批不算。停下时刻由服务端给：卡片接口的作业多一个只读字段 `wrapUpWindow`，由纯函数 `tenderJobInWrapUpWindow` 按作业原始状态（`needs_human` / `failed`）与作业行最后一次更新的时间（`AgentRun.updatedAt`，停下时处理器释放租约那次写入），用服务端时钟算，每次读取重算。卡片只在 `wrapUpWindow` 为 true、分析记录还在「分析中」时轮询并写「正在整理分析记录…」；过了窗口按普通的停下状态显示，`continuable` 照常由服务端判。纯函数补窗口内、窗口外（历史卡死）、等审批、还在跑、旧接口没有这个字段；隔离库第 15 组补接口的三种情况。规格新增一条「收尾窗口里卡片继续读取」（「项目卡片提示继续」去掉原来那句），design D5 同步 | `2c0f399a`；四件套本表所在提交 |
| Y2 A7 在真实调用路径上没有测试 | 收尾模块在「算完轮次、开事务之前」与「事务里确认 Job 仍停着之后、改记录之前」各调一次测试注入口。注入口在新文件 `src/lib/tender-workforce/surface-test-hook.ts`，与 FIX-18 发起注入口同一写法：生产不设即空操作，只在 `NODE_ENV=test` 下读取，非测试环境设置时抛错。单独成文件，是因为 CHAIN-0c 有一条源码断言要求收尾模块不读环境变量。隔离库第 14b 组经 `surfaceTenderJobStopped` 照复核探针 P1 在这两个时刻插入继续：前一个时刻收尾放弃；后一个时刻继续等收尾提交后才生效（这一条要靠 `FOR UPDATE`）。源码断言钉住三点：guard 交给了 `failWorkforceTenderAnalysisRun`；guard 用的是开头算出的 round；锁 Job 行用 `FOR UPDATE` 并看 Job 状态。规格场景「迟到的上一轮收尾」的测试引用照实写 | 同上 |
| Y3 被拒原因绕回原值又出现 | `load_ok` 事件带上这次读到的作业（`{ jobId, status }`），`reduceCardStart` 发现作业号或状态与被拒时记下的不同就清掉 `startError`；不带作业的 `load_ok`（FIX-18 的用法）不动它。卡片 `load()` 派发时带上 `body.agent.job`。纯函数照复核日志的三步补用例，另补读到别的作业 / 没有作业、不带作业两条；接线源码断言确认 `load_ok` 带上作业。FIX-18 `single-entry.test.ts` 那条接线正则随之放宽为允许带这个字段（只改正则，原意不变，195 / 0）。规格「点了继续之后的卡片」补「状态之后再回到原来的值也一样」 | 同上 |
| Y4 「分析开始时间」 | design 改正：`TenderAnalysisRun.createdAt` 与 `ProjectDocument.createdAt` 都由 Prisma `@default(now())` 在写入时用应用进程的时钟生成，不是数据库时间。Risks 补两个窄窗口（探针 P3），本次不改判定、不加 schema：① 选包到建记录之间进来的文件；② 上传与建记录在不同实例上的时钟差。两个窗口都只有毫秒级，影响相同：这份文件不在这次分析里，继续之后也不在，与这次分析开始时一致；「还没纳入」提示照样会数到它，之后点「重新分析」会纳入 | 本表所在提交 |
| Y5 测试缺口 | X3：第 12 组补「被移出组织、但仍在用户级名单里的发起人，失败通知用普通末句；能在卡片上继续的项目负责人仍提示继续」。X4：第 14b 组补「Job 被别的恢复路径放回排队、轮次没变，收尾不改记录」——P1 那两条抓不住它（第一条轮次已变，第二条 guard 时 Job 仍停着），所以单补。X6：纯函数补「正在启动时即使在收尾窗口里也不写「正在整理…」」。X11：判为等价，理由见 14.3 | `2c0f399a` |
| Y6 文字与余量 | `scripts/test-all.sh` 标签改为「十一句」（`2c0f399a`）。design 的 `package.ts` 行号改成 main 上的 `:190`、`:194-199`。规格「继续只重跑失败的步骤及其后续」精简到 468 字（用 openspec 自己的计数函数量），意思不变。上一轮回报里说它「刚好 500 字」，是我自己数的；按 openspec 的计数当时是 497 字。报告正文里没有写过这个数 | 本表所在提交 |

### 14.2 变异 → 现在被谁抓住

在本分支副本里逐条改源码、跑对应测试，再用 `git checkout` 复原（脚本在本机暂存目录，不入库）。测试简称同 §12.4，JFSDB = `job-failure-surfacing-db.isolated.test.ts`。11 条全部符合预期：10 条被抓住，X11 判为等价、存活。

| 变异 | 改了什么 | 现在被谁抓住 |
|---|---|---|
| X1 | 收尾不把 guard 交给 `failWorkforceTenderAnalysisRun` | CFF 第 14b 组三条（127 / 3）；JFS guard 源码断言（112 / 1）。JFSDB 仍 22 / 0（它不测迟到的收尾） |
| X2 | 确认 Job 仍停着时不加 `FOR UPDATE` | CFF「迟到的收尾已确认 Job 停着、还没改记录时有人点继续…」（129 / 1）；JFS `FOR UPDATE` 源码断言（112 / 1） |
| X3 | 按收件人选末句时不查组织有效成员 | CFF「被移出组织、但仍在用户级开关名单里的发起人：失败通知用普通末句…」（129 / 1） |
| X4 | guard 不看 Job 状态、只看轮次 | CFF「Job 已被别的恢复路径放回排队、轮次没变：收尾不把记录改成未完成」（129 / 1）；JFS 源码断言（112 / 1） |
| X6 | 正在启动时也算收尾窗口 | JFS「正在启动时：即使在收尾窗口里也不写「正在整理分析记录…」」（112 / 1） |
| X11 | 继续时不清 `leaseExpiresAt` | 存活（CFF 130 / 0），判为等价，见 14.3 |
| Y1-view | 卡片不看 `wrapUpWindow`（回到第一轮：停下且记录在分析中就一直轮询） | JFS「过了收尾窗口…不轮询」「旧接口没有 wrapUpWindow」（111 / 2）；CFF 第 15 组「3 分钟前停下…卡片不再轮询」（129 / 1） |
| Y1-server | 收尾窗口不看停下时刻、不排除等审批 | JFS 收尾窗口纯函数（112 / 1）；CFF 第 15 组「3 分钟前停下」「等审批」（128 / 2） |
| Y3 | `load_ok` 不清被拒原因 | JFS「作业状态变过一次就清掉…」「读到别的作业、或没有作业…」（111 / 2） |
| Y3-wiring | 卡片派发 `load_ok` 时不带作业 | JFS 接线断言（112 / 1） |
| Y2-round | guard 里重数轮次（不用开头算出的 round） | JFS guard 源码断言（112 / 1）。CFF 130 / 0：在这几种交错里，Job 状态那一关已经挡住，重数轮次在行为上看不出差别，只有源码断言能抓 |

### 14.3 X11 为什么等价

继续照写 `leaseExpiresAt = null`。即使不清，结果也一样，原因有两层：

1. 处理器把 Job 停成「需要人工处理」时，都在同一次防栅栏写入里清掉租约（`processor.ts` 的 parked 分支：`leaseExpiresAt: null, nextAttemptAt: null, attempts: 0`）。
2. 万一租约没清（停下之后进程死了），排队状态的认领条件只看 `nextAttemptAt`、不看 `leaseExpiresAt`，认领时直接写新的租约（`agent-runtime/lease.ts` 的 `claimRunLease`）。过期租约的清扫只扫执行中的状态（`WORKFORCE_ACTIVE_STATUSES` 不含 `queued`），并且继续把尝试次数清零，清扫的「尝试已耗尽」条件也匹配不到。卡片和接口都不读 `leaseExpiresAt`。

### 14.4 隔离库与门禁数字

| 测试 | 第二轮修订前（`eaf2b3bc`） | 第二轮修订后 |
|---|---|---|
| `continue-eligibility.test.ts` | 91 / 0 | 91 / 0 |
| `job-failure-surfacing.test.ts` | 103 / 0 | 113 / 0 |
| `continue-from-failed-db.isolated.test.ts` | 123 / 0 | 130 / 0 |

多出的用例：CFF 加 X3 一条、第 14b 组三条、第 15 组三条；JFS 加 10 条。Y2、X3、X4、X6 补的是测试缺口，代码没变，这些用例在改动前的代码上同样通过，有效与否靠变异证明（14.2 的 X1–X6）。Y1、Y3 改了代码，第 15 组与 JFS 里收尾窗口、被拒原因、`load_ok` 接线的用例在改动前的代码上会失败——变异 Y1-view、Y1-server、Y3、Y3-wiring 就是把代码改回改动前的写法。

**回归（隔离库，改动后）**：`job-failure-surfacing-db` 22 / 0、`single-entry-db` 95 / 0、`synthesis-degrade-db` 55 / 0、`invocation-deadline-db` 83 / 0、`package-source-db` 52 / 0、`prod-check-fix18-db` 12 / 0、`t1b-integration` 43 / 0、`phase2c1-pause-resume` 26 / 0、`t5-p11-resumability` 44 / 0、`alerts` 30 / 0、`t1b-pure` 36 / 0、`stop-reason` 37 / 0、`single-entry` 195 / 0。

**门禁（第二轮修订后全部重跑；代码在 `2c0f399a`，之后的提交只改四件套、报告与 TASKFLOW）**

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量 | 新建空库 `qy_full_fix20b`（DROP / CREATE 后 `npx prisma migrate deploy`），`npm test > /home/user/full-tender-job-continue-from-failed.log` | **803 / 813 通过、10 失败**，失败清单与前两次全量的 10 项逐条相同（来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB）。合入的 `2cf42e17` 没有新增测试项。两个新测试在全量里 91 / 0、130 / 0，`job-failure-surfacing` 113 / 0。跑完库已删 |
| CI 子集 | 同 §12.5 | 末行 `CI unit subset PASS`，退出码 0（`continue-eligibility.test.ts` 91 / 0） |
| 类型 | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | 退出码 0 |
| lint 基线 | `npm run lint:baseline` | PASS（errors 38 / 基线 53，无新增 fingerprint） |
| 测试注册 | `bash scripts/check-test-registry.sh` | OK，已注册 769 个，历史欠账 66 条（本轮没有新增测试文件；新加的 `surface-test-hook.ts` 不是测试文件） |
| 运行时架构 | `bash scripts/test-runtime-architecture.sh` | `runtime-architecture guards PASS` |
| OpenSpec | 本 change `--strict`；`--specs --strict`；临时副本里归档演练后再 `--specs --strict` | valid；181 / 181；`+ 18, ~ 6, - 0, → 1`，之后 182 / 182；规格最长一条按 openspec 计数 468 字 |
| 不动的路径 | `git diff 2cf42e17 HEAD -- prisma/ vercel.json package.json package-lock.json .claude/launch.json openspec/specs/ openspec/config.yaml src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/agent-runtime-v2/ src/lib/workforce-runtime/processor.ts src/lib/tender-workforce/single-entry.ts src/lib/tender-workforce/single-entry-rules.ts src/lib/tender-auto-analysis/package.ts src/lib/muse-bridge/` | 空；`docs/` 下没有删除 |

## 15. 多维审查

审查分三轮。第一轮有一条阻断项（A1），已修，后两轮没有阻断项。处理与提交见 §1（开工复核）、§12（第一轮修订）、§14（第二轮修订）。（本报告没有 §13，是编号时跳过了，不缺内容。）

**开工复核时协调会话定了两处**
- 执行次数改为「已用次数 + 未完成步骤数 < 上限」才可继续。原写法下，恰好等于上限的分析继续后，Job 会停在「需要人工处理」，在隔离库里实测过。
- 继续时照 FIX-18 的写法：锁内查旧管线 → 停掉失败待重试的那一单 → 再查一次。

另外，MODIFIED 块按 FIX-18 合并后的主规格原文重写。归档核对子 agent 发现原 delta 是按 FIX-18 之前的版本写的，不改的话，归档时会把 FIX-18 加的那句覆盖掉。

**第一轮：五个维度的独立审查**（快照 `a3b83a47`，已合入 main `989b703c`）

五个维度各派一个子 agent，各用自己的隔离库：
- 正确性与回归：写探针验证各种并发——两次继续同时点、继续与重新分析、继续与取消、继续与定时任务认领。
- 安全 / 隐私与硬纪律：补 X1–X9 跨组织与越权用例；用 strace 核实测试只连本机。
- 规格—代码—测试一致性：逐个场景核对，并做归档演练。
- 使用流畅与文案：起本机页面，拍 390、768、1024、1360 四种宽度。
- 测试质量与变异：116 个变异。

正确性审查员找到一条阻断项 A1，已用探针复现：判断「文件包有没有变」时按选包规则重算指纹，而第 2 步会写入页数、标记解析失败。结果是含单份 80 页以上文件、或有一份解析失败的分析永远不能继续，恰好是本 change 要救的大文件包。

协调会话逐条定了处理，第一轮修订清单 33 条（A1–A12 / B1–B9 / C1–C12）。

**第二轮：挑错复核**（快照 `eaf2b3bc`，另派一个没参与过的子 agent）
- 没有阻断项，应改 3 条：
  - 收尾窗口的轮询没有上限；
  - A7 的防护在真实入口上没有测试——去掉 guard 或 `FOR UPDATE`，测试照样全过；探针证明这把锁是必需的；
  - 被拒原因在作业状态绕一圈回到原值后又出现。
- 可选若干。
- 第二轮修订 Y1–Y6。

**要点**
- **正确性与回归**
  - A1：改为对照分析记录里记下的文件集合，不看页数和解析状态；`package.ts` 回到 main 的样子。
  - A7：迟到的上一轮收尾在同一事务里 `FOR UPDATE` 锁住 Job 行，确认它仍停着、轮次没变，才改记录。锁顺序与继续、处理器防栅栏同向，实测并发没有死锁。
  - Y1：收尾窗口只算停下后 2 分钟内，由服务端判断；等审批不算。
- **安全 / 隐私与硬纪律**
  - A2：被移出组织、但仍挂着项目负责人或项目成员的人，原来能替别人继续，并以在职发起人的身份跑完（X8 / X9 实测）；现在点击人必须是组织有效成员。
  - A8：`resume.ts` 新函数加固——固定字段不能被调用方覆盖；错误码在运行时侧再过滤一遍；全仓只有 `trigger-service.ts` 引用它。
  - A9：畸形的 jobId 回 400。
  - 八条硬纪律逐条守住；冻结区、`prisma/`、运行时基线都没有改动。
- **规格—代码—测试一致性**
  - 拒绝原因表的顺序改成与代码一致；删掉不起作用的「关键步骤」定义；返回表补上 500 和 400。
  - 给 FIX-15 主规格写 MODIFIED：继续时截断次数清零。
  - 收尾那条要求 RENAMED 为「每一轮只收尾一次」后再 MODIFIED。
- **使用流畅与文案**
  - 手机宽度下两个按钮把左栏挤成 32px（A3，已修）。
  - 被拒后的红字作业跑完了还留着，原因句也对不上（A4 / Y3）。
  - 两个按钮下加一行说明（A5）。
  - 失败通知按收件人选末句，能继续的人才写「点继续」（A10）；第 1 轮起正文写「继续后再次停止」，余额不足时写「充值后…」（A11）。
  - 报告的白话与合并后步骤按页面上实际看到的写。
- **测试质量与变异**
  - 补了这些测试缺口：项目里有更早的 Job 时最新那次能继续；被拒时整个事务回滚；产出被清掉；只读判定不回写指纹；纯函数四个边界；A7 在真实入口上的交错。
  - 两轮修订后复跑变异 29 + 11 条，都符合预期：X11 与两条等价改写存活，理由已写明。

**不改、已写理由的**：通知与事件里的内部字段（`round` 等）；判为等价或冗余的变异；不可继续时卡片不写原因（已登记为后续）；A1 判定在「选包到建记录之间」和「实例时钟差」两个毫秒级窗口（写进了 Risks）。
