# Design：招标一键分析失败后，从失败的这一步继续（FIX-20b）

## Context

动机见 proposal。来源与 FIX-20 相同，即 Evan 2026-11-22 对「12-3 Indoor Canadian Flag」的生产实测。需求原话是：「关键步骤最终失败时，提供『从失败的这一步继续』，复用已完成步骤的产出，不从头重跑」。以下逐条读代码核对。初稿基于 main `2ef4f9c8`；2026-11-30 开工复核时按 main `6696e21b`（已含 FIX-20 #607、FIX-15 #614、FIX-19 #610、FIX-18 #629 及各自的归档）重核了全部引用，FIX-18 的部分改按它合并后的代码与主规格 `tender/analysis-single-entry` 写，改了哪些见文末「开工复核」。五个维度审查之后的第一轮修订（同日，main 已到 `989b703c`，含 BIDPAGE-8）改了哪些见文末「第一轮修订」；正文已按修订后的写法更新，行号仍以 `6696e21b` 为准。

**「重新分析」是从头来**
- 它先取消旧 Job（`cancelAgentRun`），再新建 Job（`src/lib/tender-workforce/trigger-service.ts:182-230`）。
- 分析记录的幂等键按 Job 生成（`analysis-run-service.ts:57-59`），新 Job 必然新建分析记录（`:181-188`）。
- 第 3 步的检查点存在分析记录的 `workerCursor` 上，只对同一条记录、同一文件指纹有效（`tender-workforce/v2-resumable-workforce.ts:74-86`）。所以重新分析时第 3 步从第一个内容段重来；生产上第 3 步一次要 13 分钟。

**步骤行本身就是检查点**
- 每一轮按步骤状态全量重算哪些可以开跑（`agent-runtime-v2/persist.ts:133-164`）。
- 下游只读已完成上游的 `outputJson` 与交接数据（`agent-runtime-v2/executor.ts:97-114`、`workforce-runtime/handoff.ts:583-680`）。
- 恢复路径的注释也写明「steps 即 checkpoint」（`workforce-runtime/resume.ts:374-375`）。
- 所以只要把失败那一步改回未执行、Job 改回排队，已完成步骤不会再执行。

**现有的恢复与修复都用不上**
- `resumeWorkforceJob` 拒绝终态 `failed`（`resume.ts:112-127`）。对「需要人工处理」，手动恢复只放行身份失效类错误码（`:55-59`、`:165-176`），这条规则有冻结测试（`workforce-runtime/__tests__/phase2c1-pause-resume.test.ts:199-216`）。
- 验证器的修复只把失败步骤改回「待开始」，不清尝试次数（`agent-runtime-v2/verifier.ts:438-482`）。下一轮预检会直接判为耗尽（`executor.ts:1139-1148`）；认领条件本身也要求尝试次数小于上限（`:1285-1305`）。

**「失败」状态的 Job 是怎么来的**
- 处理器重试耗尽写 `model_failed`（`workforce-runtime/processor.ts:125`）：时间片里抛了异常，常常没有任何失败步骤。
- 租约超时且尝试耗尽的清扫写 `external_timeout`（`processor.ts:937-977`）：只改 Job，不碰步骤。被平台强制结束的那一步仍是「执行中」。
- 处理器回收遗留「执行中」步骤只在成功认领之后做，注释写明这是唯一回收边界（`processor.ts:310-368`）。清扫成失败的 Job 不会再被认领，所以那一步一直停在「执行中」。
- 被强制结束两次的常见情形，其实走的是另一条路：下一次认领把这一步记为 `stale_running_exhausted` 并终止，下一轮执行器把 Job 写成 `needs_human` / `blocked_graph`（`processor.ts:354-367`、`executor.ts:284-315`）。

**执行次数上限**
- 每一轮开头，所有步骤的尝试次数之和达到 `maxToolCalls`（默认 12，`agent-runtime-v2/flags.ts:72`），Job 就转为需要人工处理（`executor.ts:270-279`）。这个判断在「有没有可开跑的步骤」之前（`:281`），所以做完最后一步的那一轮返回 `continued`（`:1509`）之后，还要再开一轮，在那一轮开头判到「没有可开跑、也没有待开始的步骤」才转去校验（`:316-322`；`agent-runtime-v2/process.ts:263-273`）。
- 让出会退回尝试次数（`executor.ts:1668`），所以正常跑完的步骤大多只记 1 次。

**分析记录的状态门**
- CHAIN-0c 收尾后，分析记录是「AI 分析未完成」（`AGENT_FAILED`）。
- 第 3 步的落库与检查点都要求记录为「分析中」（`v2-persist-workforce.ts:79-96`）。
- 第 9 步终态化也要求「分析中」（`analysis-run-service.ts:330-345`）。
- 所以继续时必须把分析记录改回「分析中」。CHAIN-0c design 的 Risks 已经点出：手动恢复后第 9 步写不进去。

**失败通知按分析记录只发一次**
- 去重键是 `tender-run-failed:{runId}:{userId}`（`tender-auto-analysis/alerts.ts:52-54`、`:115`）。
- 通知模块按 `sourceKey` 全局唯一去重（`notifications/create.ts:43-44`）。
- 所以继续之后再次停下，按现在的键不会再收到通知。
- 失败通知只在分析记录为 `FAILED` / `AGENT_FAILED` 时发（`alerts.ts:88`）。

**入口、权限与身份**
- 卡片接口 `POST` 现在只接受 `start / restart / cancel`（`src/app/api/projects/[id]/tender-analysis/agent/route.ts:65-88`）。
- 写操作的权限是 `requireTenderAnalysisWrite`，即 `requireProjectWriteAccess`（`tender-auto-analysis/api-access.ts:27-32`）。
- 「开始 / 重新分析」实际还会检查：招投标数字员工的组织开关（`trigger-service.ts:117-123`）、建作业时的用户级开关（按岗位派生角色，`workforce-runtime/job.ts:149-158`）、组织的 AI 任务额度（`route.ts:119-125`）。FIX-18 把前两样合成 `canUserStartFromCard`（`tender-workforce/single-entry.ts:133-141`，即卡片接口的 `canStart`），在拿锁、动任何记录之前判，过不了回 403 `WORKFORCE_DISABLED`「你的账号还没开通 AI 数字员工分析，不能在卡片上发起。」（`trigger-service.ts:142-151`、`single-entry-rules.ts:74`）。
- 处理器每次认领都按 `metadata.initiatedByUserId` 重新解析执行主体（`processor.ts:375`、`agent-runtime-v2/principal.ts:55-107`），所以继续以后仍以发起人的身份执行；模型费用的月度预检也按发起人算（`ai/client.ts:173-185`）。
- 作业接口只读（`app/api/workforce/jobs/[id]/route.ts:13-18`）。

**项目级互斥（FIX-18 已合并）**
- 两条流程（一键分析与旧管线）的每一个发起都经 `runWithTenderStartLock`（`single-entry.ts:98-116`）拿同一把事务级 advisory lock，键 `tenderStartLockKey` = `tender-workforce-start:<项目的组织号>:<项目号>`（`:62-64`）。锁的不变式写在 `single-entry.ts:7-14`：事务第一条语句 `SET LOCAL lock_timeout = '10s'`、第二条拿锁；事务参数 `{ maxWait: 5_000, timeout: 20_000 }`（`:59`）；等锁超过 10 秒数据库报 55P03，转成 `{ ok: false, reason: "lock_timeout" }`（`:84-90`、`:112-115`），调用方回 409「这个项目正有一次分析在启动，过几秒再试。」（`trigger-service.ts:252-255`）；持锁段里的读写都走事务连接。注释里已写明「FIX-20b 的「继续」同样遵守」。
- 「开始 / 重新分析」在锁内：先查旧管线在不在跑（`hasLegacyRunInFlight`，`single-entry.ts:144-156`），在跑回 409 `ACTIVE_JOB_EXISTS`；再停掉旧管线「失败、还会重试」的那一单（`supersedeLegacyRetryPending`，`:165-192`，前面有测试注入口 `runTenderStartBeforeSupersedeHookForTests`，`:45-49`）；然后无条件再查一次旧管线（`trigger-service.ts:158-180`）。
- 「在跑」的口径（FIX-18 design D5）：活跃阻断集 `TENDER_JOB_BLOCKING_STATUSES`（`single-entry-rules.ts:18-29`）含「需要人工处理」；`TENDER_JOB_RUNNING_STATUSES`（`:39-41`）是阻断集去掉等审批、等人处理，卡片接口算文件提示时用它；组织关了一键分析时等审批、等人处理不挡旧管线（`:84-88`）。「失败」不在阻断集里；`cancelAgentRun` 对失败的 Job 什么都不做（`agent-runtime/run.ts:549-558`）。
- 卡片接口试拿同一把锁判「正在启动」（`isTenderStartInProgress`，`single-entry.ts:123-127`）。

**运行时架构门禁**（`scripts/test-runtime-architecture.sh`）
- 新的 AgentRun 状态写入方报 `NEW_RUN_STATUS_WRITER_FORBIDDEN`，新的步骤写入方报 `NEW_STEP_MODEL_WRITER_FORBIDDEN`（`runtime-architecture/guards.ts:75-77`、`:384-401`；负例 `guards-negative.test.ts:81,84`）。
- `src/lib/tender-workforce/` 今天没有任何一处直接写 AgentRun 或步骤。`workforce-runtime/resume.ts` 已在两份基线名单里（`runtime-architecture-baseline.json:140`、`:151`）。
- 审计可以在事务里写（`audit/logger.ts:50` 的 `writeAuditLog` 接受事务客户端，失败即抛）；事件也可以在事务里写（`agent-runtime/run.ts:707` 的 `appendAgentRunEventInTx`，先锁 AgentRun 行）。

**卡片（FIX-18 已合并）**
- 卡片的显示全部由纯函数 `buildAgentCardView` 算（`tender-workforce/agent-card-view.ts:220-325`），发起按钮在 `:295-306`，只有一个（`startButton`）；点下去到读到新作业之间的「正在启动 / 启动失败」状态转移是纯函数 `reduceCardStart`（`:170-188`）；按钮颜色在 `components/tender-analysis/agent-card.tsx:43-48`（发起按钮与「向业主提问」同一组类，「取消」是有边框的次按钮）。
- 卡片按 jobId 记住「已经通知过结束」（`agent-card.tsx:101`、`:151-160`），审阅面板靠这个回调重新加载（`analysis-panel.tsx:446`、`:501`）。继续沿用同一个 jobId，第一次停下时已经记过，继续之后跑完不会再通知，面板停在旧状态。

**与 FIX-15 的交叉（已合并，主规格 `agents/workforce-invocation-budget`）**
- 步骤级的截止截断次数记在步骤的 `evidenceJson.continuation.deadlineCuts`（读：`agent-runtime-v2/flags.ts:183-189`；累计规则 `:191-205`；执行器 `executor.ts:1645-1652` 读出并判断，让出时写回 `:1671-1679`）。满 3 次再被截止就按失败计一次尝试。最终失败的写入不动 `evidenceJson`（`executor.ts:1713-1724`），所以失败步骤上留着这个次数；继续时不清它，第 8 步或风险分析旧分支再被截止一次就直接失败。
- 任务级的 `AgentRun.metadata.plannerDeadlineCuts` 只在规划时写（`processor.ts:472-489`），规划只在还没有计划时做（`processor.ts:419`）；服务端确定性计划在建作业时就带计划，从不规划，所以可继续的 Job 上没有这个键，继续不碰它。
- 认领门槛（剩余不足 80 秒不认领）、开轮门槛（不足 60 秒不开新一轮）只看整次调用的剩余时间，继续只把 Job 放回排队，由下一次调用照常按门槛认领，两者不冲突。

## Goals / Non-Goals

**Goals**
- 关键步骤失败停下后，能用卡片发起的人在项目卡片上点一下，就从失败的那一步往下跑：已完成步骤不重跑，第 3 步从检查点续跑，同一条分析记录最后进入待审阅。
- 继续与其它发起入口互斥，同一个项目同一时刻只有一单在跑。
- 判定全部确定性；零 schema、零新队列、零模型调用；运行时架构基线不改。

**Non-Goals（具体到文件）**
- `src/lib/workforce-runtime/resume.ts`：`resumeWorkforceJob` 的状态规则与冻结测试不改；只新增一个独立导出函数（D2）。
- `src/lib/agent-runtime-v2/**`：执行器、验证器、依赖推进都不改。
- `src/lib/workforce-runtime/processor.ts`：不改；继续后的 Job 由它照常认领。
- `src/lib/tender-workforce/deterministic-plan.ts`：不改。
- `src/lib/tender-workforce/single-entry.ts`、`single-entry-rules.ts`：只引用（锁、`canUserStartFromCard`、`hasLegacyRunInFlight`、`supersedeLegacyRetryPending`、测试注入口、文案），不改。
- `src/lib/tender-auto-analysis/package.ts`：不改。实施时曾加一个只读选项 `noHashBackfill`，第一轮修订改为对照记录里的文件集合（D1 第 6 条）后去掉，文件与 main 相同。
- `src/app/api/workforce/jobs/**` 与 `src/app/(main)/workforce/**`：作业页不加按钮。
- `src/lib/tender-auto-analysis/alerts.ts` 的完成通知（`:130-254`，归 FIX-16）。
- `src/lib/runtime-architecture/runtime-architecture-baseline.json`：不改。
- `src/lib/muse-bridge/**`、`prisma/**`、`vercel.json`。

## Decisions

### D1 关键步骤与可继续的条件（全部确定性）

**关键步骤**（只在本文里用来说明动机，规格不定义它）= 招投标确定性计划里综合汇总以外的每一步。FIX-20 之后，综合汇总因执行失败会被降级、不再让 Job 停下；剩下的步骤一旦失败，第 9 步就到不了。可继续判定本身不区分哪一步失败：FIX-20 之前就停在综合汇总上的旧 Job 也可继续（第 3 条）。第一轮修订（C2）删掉了规格里「关键步骤 SHALL 定义为…」那一句，它与「旧 Job 停在综合汇总可继续」的场景对不上。

**可继续**需要同时满足下面八条。判定写成纯函数，放在新文件 `src/lib/tender-workforce/continue-eligibility.ts`（不连数据库，CI 单测可以直接引用），由 `trigger-service.ts` 读出数据后调用；不读错误原文。

1. **最新的确定性 Job。** 按项目取最新的招投标 Job（与 `getTenderWorkforceAnalysisStatus` 同一查询，`trigger-service.ts:421-425`）就是它，且 `metadata.planSource = "SERVER_AUTHORED"`（`job.ts:247`）。
2. **停在需要人工处理。** Job 状态为 `needs_human`，错误码为 `blocked_graph`（执行器，`executor.ts:309`）或 `verification_failed`（验证器，`verifier.ts:493`）。
3. **失败步骤都属于执行失败。** 至少一个步骤 `failed`，且每个失败步骤的错误码都在执行失败集合里：`tool_failed`、`synthesis_failed`、`model_quota_exhausted`、`org_ai_budget_exhausted`、`step_attempts_exhausted`、`stale_running_exhausted`。集合取 FIX-20 的综合汇总降级集合 `SYNTHESIS_EXECUTION_FAILURE_CODES`（`workforce-runtime/synthesis-degrade.ts:35-41`，注释写明「FIX-20b 也从这里取」），只多一个 `STEP_ERROR_TOOL_FAILED`（`workforce-runtime/constants.ts:62`）。
   - `synthesis_failed` 留在集合里，是为了 FIX-20 之前就停在综合汇总上的旧 Job，比如这次的「12-3」。
   - FIX-15 的 `INVOCATION_DEADLINE_REPEATED` 失败按笼统码写成 `tool_failed` / `synthesis_failed`（`constants.ts:99-106`），在集合里。
   - 契约类与权限类的码（`workforce_task_invalid`、`HANDOFF_*`、`handoff_build_failed`、`no_tool`、执行策略类、鉴权拒绝类）不可继续：这说明持久状态坏了，或权限变了，重跑那一步也没用。
4. **没有执行中或等待审批的步骤。**
5. **分析记录。** 按幂等键找到的分析记录为 `AGENT_FAILED`，且错误码不是 `cancelled`。
6. **文件包没变（第一轮修订 A1 改写）。** 对照**这次分析记录里记下的文件集合**判两件事，不看页数与解析状态：
   - 记下的文件都还在、内容指纹没变。记下的集合是 `TenderAnalysisRunDocument`（文件号 + 当时的内容指纹），一键分析建记录时由 `tenderAnalysisRun.create` 的嵌套 `documents.create` 与 `sourceHashFingerprint` 一起写入，用的是同一组文件（`analysis-run-service.ts` 建记录那一段，`computePackageFingerprint(docs)` 与 `documents: { create: docs.map(…) }`），开工时核实过齐全，所以没有停下回报。文件被删时这一行随之级联删掉（`schema.prisma` 的 `onDelete: Cascade`），所以先拿记下的集合按发起时同一算法重算指纹（`computePackageFingerprintFromPairs`），与记录上的 `sourceHashFingerprint` 对照，删了一份就对不上；再逐份对照项目文件现在的 `contentHash`，替换了内容就对不上。记下的集合为空、记录上没有指纹，都判为变了。
   - 分析开始之后（项目文件 `createdAt` 晚于分析记录的 `createdAt`）没有新进来的、按来源属于招标文件包（FIX-19 的 `isTenderPackageDocument`）的可分析文件（`isAnalyzableFileType`）。分析开始前就在、当时没被选进来的文件（比如超过 80 页被选包规则跳过的）不算。
   - 原来的写法是按选包规则（`getTenderPackageDocuments`）重算整包指纹。选包规则跳过解析失败的文件（main 上 `package.ts:190`）和 80 页以上的文件（`:194-199`），而分析自己的第 2 步就会写入页数与解析失败（`tools.ts:609-617`、`page-parse.ts:308`）：含一份 80 页以上的文件、或第 2 步有一份解析失败的分析，用户什么都没改也永远判为「文件包已变化」（正确性审查 C1，已复现）。
   - 判定纯函数是 `workforcePackageUnchanged`（`continue-eligibility.ts`），读数据在 `trigger-service.ts` 的 `readWorkforcePackageUnchanged`：只读分析记录、记录文件与项目文件三张表，不读存储、不回写指纹（FIX-18 对卡片接口的同一要求）。
7. **继续次数没到上限。** 这个 Job 已有的审计 `tender.workforce.continued` 少于 2 条（D7）。
8. **执行次数够用（开工复核时改为严格小于）。** 失败步骤清零后，全 Job 的尝试次数之和，加上还没完成的步骤数（状态不是 `completed` / `skipped` / `partially_executed` 的，与依赖推进认的「已完成」同一口径，`persist.ts:139-145`），**小于** `maxToolCalls`。执行器每一轮开头先判 `toolCalls >= maxToolCalls`（`executor.ts:270-279`），做完最后一步之后还要再开一轮才转去校验（见 Context「执行次数上限」），所以必须给这一轮留出余量：恰好等于上限时，第 9 步会把分析记录改成待审阅，但下一轮开头撞上上限，Job 停在「需要人工处理」。初稿写的是「不超过」，开工复核时发现差一，协调会话定 A（2026-11-30，Lucas 授权「按推荐」）。

**拒绝原因**（中文，只取第一条命中；共十一句。前八句在锁外按下面的顺序判定，后三句在持锁时判定）。判定顺序就是 `evaluateTenderJobContinue` 的代码顺序：第 3 条里的契约码在第 4、5 条之前判（第一轮修订 C1 把规格的表改成与代码一致，代码不动）。
- 第 1 条不满足（不是最新）：「这次分析已不是最新的一次，请在最新那次上操作」
- 第 1 条不满足（不是确定性计划）：「这次分析不支持从中途继续，请重新分析」
- Job 已在排队或执行中、而且已被继续过（多半是别人刚点了继续，第一轮修订 A4 新加）：「这次分析已经有人继续了，进度见上面。」
- 第 2 条不满足，或第 3 条里没有失败步骤：「这次分析没有停在失败的步骤上」
- 第 3 条里有契约或权限类的码：「这次的执行记录不完整，请重新分析」
- 第 4、5 条不满足：「这次分析没有停在失败的步骤上」
- 第 6 条：「投标文件包已变化，请重新分析」
- 第 7 条：「这次分析已经继续过 2 次，请重新分析」
- 第 8 条：「这次分析的执行次数已接近上限，请重新分析」
- 持锁复查发现旧管线有一单在跑（D2）：沿用 FIX-18 的 `SINGLE_ENTRY_TEXT.blockedByLegacy`「这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。」（`single-entry-rules.ts:55-56`），码 `ACTIVE_JOB_EXISTS`
- 等锁超过 10 秒（D2）：沿用 `SINGLE_ENTRY_TEXT.startInProgress`「这个项目正有一次分析在启动，过几秒再试。」（`:63`），码 `ACTIVE_JOB_EXISTS`
- 事务里任何一处条件更新没命中：「这次分析的状态刚刚有变化，请按卡片上的最新状态操作。」（第一轮修订 A4：原来的「状态已变化，请刷新后再试」叫人刷新，但卡片本来就在定时读取，刷新不是用户该做的事）

持锁复查时这个 Job 已不是最新、或已继续满 2 次，用前面对应的那句。两个请求同时继续同一个 Job 时，后进锁的那个若在对方生效之前就判定过，得到「状态刚刚有变化」那句；若在对方生效之后才判定，锁外就得到「已经有人继续了」那句（C6）。

被否决的备选：
- **任何失败都可继续。** 契约损坏时，重跑那一步还是同样的错误；权限变化应走既有的身份恢复。
- **「失败」状态的 Job 也可继续（`model_failed` / `external_timeout`）。** 见 Context：这两种 Job 往往没有失败步骤，或者留着一个「执行中」的步骤，第 3、4 条本来就过不了；要放行，就得在继续时把终态 Job 里的「执行中」步骤也处理掉，等于在处理器认领之外再开一个回收边界（`processor.ts:310-368` 的注释写明那是唯一回收边界）。G1 推荐只放行需要人工处理。
- **不查文件指纹。** 新上传的补遗不会进这次分析，第 1 步的清单是旧的，用户却以为分析已包含它。
- **按选包规则重算整包指纹（初稿与实施时）。** 见第 6 条：第 2 步写回的页数与解析状态会改变选包结果，用户没改文件也判为变了（第一轮修订 A1）。
- **所有尝试次数一起清零，绕开上限。** 上限就失去意义了；每一次继续只清失败的那几步，再用第 7 条封顶。
- **第 8 条用「不超过」（初稿）。** 边界上的 Job 继续后跑完却停在「需要人工处理」，与「Job 为已完成」的场景矛盾。

### D2 继续动作：持锁事务由招投标侧开，写入放进已登记的写入方

`workforce-runtime/resume.ts` 新增一个独立导出函数 `continueFailedWorkforceStepsInTx`，只做通用部分，在**调用方给的事务**里执行，并在同一事务里调用调用方给的一段域回调。`resumeWorkforceJob` 一行不改。

事务由 `trigger-service.ts` 经 FIX-18 的 `runWithTenderStartLock(orgId, projectId, fn)` 开（初稿写的是 `resume.ts` 自己开事务、第一段域回调拿锁；FIX-18 合并后锁的不变式要求锁是事务里的第一条语句之后的第一把锁、带 `lock_timeout`，只能由 `single-entry.ts` 开事务，所以改成这样，行为不变）。持锁段里依次做：

1. **查旧管线在不在跑**：`hasLegacyRunInFlight(tx, …)`，在跑回 409 旧管线那句（码 `ACTIVE_JOB_EXISTS`）。
2. **复查**：这个 Job 仍是本项目最新的招投标 Job；已继续次数仍少于 2。
3. **停掉旧管线失败待重试的那一单**（开工复核时协调会话加，2026-11-30，Lucas 授权「按推荐」，选 B）：与「开始 / 重新分析」同一写法——先调测试注入口 `runTenderStartBeforeSupersedeHookForTests()`，再 `supersedeLegacyRetryPending(tx, …)`，然后**无条件再查一次** `hasLegacyRunInFlight`，在跑回 409，不改 Job。理由：FIX-18 刚把「两条流程不并行」立成规矩，挑错复核也是在这里找到的竞态（定时任务在第一次查之后、标记之前认领）；继续本质上也是一次一键分析发起，口径应当一致，复用的是已经测过的函数。
4. **Job 与失败步骤**（`resume.ts` 的新函数）：
   - `agentRun.updateMany`，条件是 id、组织、`runType`、`status = needs_human`、错误码在 D1 第 2 条的集合里。改为 `queued`，`attempts = 0`，`nextAttemptAt = now`，`leaseExpiresAt = null`，清掉 `errorCode` / `errorMessage` / `completedAt`。命中必须为 1 行。写法与审批恢复相同（`resume.ts:379-392`）。
   - `agentRunStep.updateMany`，条件是 id 在判定时取到的失败步骤集合里、且仍为 `failed`。改为 `pending`，`attemptCount = 0`，清掉 `errorCode` / `errorMessage` / `completedAt` / `outputJson` / `evidenceJson`。命中行数必须等于集合大小。
     - 清 `evidenceJson` 同时清掉 FIX-15 记的步骤级截断次数 `continuation.deadlineCuts`；第 3 步的检查点在分析记录的 `workerCursor` 上，不受影响。
     - 改回 `pending` 而不是 `ready`：下一轮开头的依赖推进照依赖重新提升（`persist.ts:133-164`），用户看到的都是「待开始」（`src/app/(main)/workforce/presentation.ts:69`）。
     - `idempotencyKey` 不动：它是每一步固定的 `ar2:{runId}:{stepKey}:{toolName}:step`，不含尝试次数（`agent-runtime-v2/idempotency.ts:16-22`）。认领时写回同一行的同一个值，与普通重试完全相同，不会撞唯一约束 `@@unique([orgId, idempotencyKey])`（`prisma/schema.prisma:5550`）。
   - 调用域回调（下一步）。
   - `appendAgentRunEventInTx` 写 `job.resumed`（既有类型，用户可见，时间线显示「已恢复执行」，`presentation.ts:201`），payload `{ trigger: "continue_from_failed_step", stepKeys, principalUserId, humanActorUserId, continueRound }`。`principalUserId` 取 `metadata.initiatedByUserId`（只记录；执行主体照旧由处理器认领时重新解析）。
   - 加固（第一轮修订 A8）：调用方给的 `eventPayload` 先展开，`trigger`、`stepKeys`、`principalUserId`、`humanActorUserId` 写在后面，不能被覆盖；调用方给的 `fromErrorCodes` 在运行时侧与 `["blocked_graph", "verification_failed"]` 取交集，不能放宽；JSDoc 写明调用方必须持有业务域的发起锁；源码断言钉住全仓只有 `trigger-service.ts` 调它。
5. **域回调（招投标，分析记录与审计）**：
   - `tenderAnalysisRun.updateMany`，条件是幂等键、`AGENT_FAILED`、错误码不是 `cancelled`。改为 `AGENT_ANALYZING`，清掉 `errorCode` / `errorMessageSanitized` / `failedAt`。`workerCursor` 不动，第 3 步就靠它续跑。命中必须为 1 行。
   - 用 `writeAuditLog(tx, …)` 写审计 `tender.workforce.continued`（`targetType = workforce_job`，`targetId = jobId`，`userId` = 点击的人，`afterData` 带重置的步骤键与这是第几次继续）。审计与重置同生同灭，D6、D7 数轮次才可靠。

任何一步被挡住或条件更新没命中，都在事务里抛出一个专用的拒绝错误，整个事务回滚（包括第 3 步已经标掉的旧管线记录），`runWithTenderStartLock` 原样抛出，`trigger-service.ts` 在外面接住转成 409。这与「开始 / 重新分析」不同：它们在标记之后再查到旧管线在跑时直接返回（标记已提交）；继续要求「被拒绝的请求不改任何数据」，所以用回滚。等锁超时（55P03）时 `runWithTenderStartLock` 返回 `lock_timeout`，回 409「正在启动」。

锁的顺序：项目锁 → 旧管线记录行（标记） → AgentRun 行 → 步骤行 → 分析记录 → 审计 → 事件（事件写入再锁一次 AgentRun 行，同一事务里是空操作，`run.ts:707-724` 的注释）。发起、重新分析、旧管线发起也是先拿项目锁，所以与继续整个串行，没有交叉等待。

不立即推进时间片，等下一次定时触发，与「开始 AI 分析」一致（`route.ts` 的 start 不调推进函数；即时推进 `kickQueuedWorkforceJobSlice` 只有审批与跟进两个调用方，`api/ai/pending-actions/[id]/route.ts:39`、`assistant/followup-task.ts:657`）。

被否决的备选：
- **在 `trigger-service.ts` 里直接写 Job 与步骤。** 它会成为运行时基线之外的新写入方，门禁报 `NEW_RUN_STATUS_WRITER_FORBIDDEN` / `NEW_STEP_MODEL_WRITER_FORBIDDEN`；把 Job 改回排队的写法也会散到业务域。
- **扩展 `resumeWorkforceJob`，加一个新触发源。** 要放开「failed 是终态」与「手动只放行身份失效」两条冻结规则，2C-1 的恢复语义会跟着变。处理器认领时本来就会重新校验发起人身份（`processor.ts:370-405`），执行器也会逐步重新校验执行策略与工具权限（`executor.ts:1154-1276`）。
- **分析记录也由 `resume.ts` 直接写。** 运行时模块会认识招投标的表，破坏「Workforce owns orchestration，Tender owns domain logic」（`deterministic-plan.ts:8`）。
- **`resume.ts` 自己开事务、域回调里拿锁（初稿）。** 违反 FIX-18 锁的不变式 1（锁要紧跟 `SET LOCAL lock_timeout` 拿）与不变式 4（55P03 只在 `single-entry.ts` 一处转换）。
- **继续不停掉旧管线失败待重试（初稿）。** 留一个窄窗口：作业等人处理期间组织关过一键分析、有人发起了旧管线且失败待重试，组织开回来后点继续，定时任务之后会把那一单重跑，与继续后的作业并行。
- **新建一个「续跑」任务，在后台把失败步骤挑出来跑。** 那是一条新队列，违反硬纪律第 3 条。
- **继续后立即推进一个时间片。** 第 3 步没有执行预算就拒绝开跑（`tender-workforce/tools.ts:1422-1432`），推进函数虽能给出预算，但那是多出来的一处推进点，而且要多一处触发点。

### D3 为什么这不算新增队列

继续只改既有 `AgentRun` 行的 `status / attempts / nextAttemptAt / leaseExpiresAt`，写在运行时基线已登记的写入方 `resume.ts` 里，与审批恢复的写法相同（`resume.ts:379-392`），也与新建 Job 入队相同（`job.ts:303-311`）。认领者是既有的 `processQueuedWorkforceJobs`（`processor.ts:904`，候选查询 `:979-997`），由既有的 `/api/cron/agent-runs` 每 2 分钟一次触发（`vercel.json:67-69`）。

整个过程没有新表、新状态值、新租约、新定时任务、新执行者注册，也不扫描「失败的 Job」：只在用户点按钮时，对这一个 Job 做一次条件更新。项目锁是 FIX-18 既有的事务级锁，事务结束即释放，不是租约；停掉旧管线失败待重试复用 FIX-18 既有的函数。

被否决的备选：**另立一个「继续」专用的写入模块，并把它登记进运行时基线。** 门禁能过，但基线是只减不增的收敛清单，为一个按钮多一个写入方，违背收敛方向；`resume.ts` 本来就是「把停下的 Job 放回排队」的地方。

### D4 入口、权限与身份

`POST /api/projects/[id]/tender-analysis/agent` 加 `action: "continue"`，请求体必须有 `jobId`。

- 判定顺序（都在读写任何作业与分析记录之前，除最后两步）：
  1. 路由开头的 `requireTenderAnalysisWrite`（`route.ts:50`），与「开始 / 重新分析」同一个判定；
  2. 缺 `jobId` 回 400「缺少 jobId」（与 `cancel` 相同）；
  3. 组织开关没开回 403 `FEATURE_DISABLED`「投标 AI 分析（数字员工）尚未在当前环境开放」（`trigger-service.ts:117-123`）；
  4. 点击的人不是项目所属组织的有效成员（`getOrgMembership` 的 `status = "active"`）回 403「无权修改该项目」（第一轮修订 A2，与项目写权限被拒同一句，返回里不带码）。项目写权限只看项目负责人与项目成员角色，被移出组织、但仍是项目负责人或项目管理员成员的人还能过 `requireProjectWriteAccess`（这是 TASKFLOW「FIX-21 后续 4」，本次不改它）；不加这一条，他能继续别人的 Job，并以在职发起人的身份跑完（安全审查 S1，已实测）。卡片接口的 `continuable` 用同一判定。`single-entry.ts` 不改；
  5. 当前用户过不了用户级开关回 403 `WORKFORCE_DISABLED`「你的账号还没开通 AI 数字员工分析，不能在卡片上发起。」：即 FIX-18 的 `canUserStartFromCard`，组织开关加用户级开关，角色按岗位派生，与建作业时同一算法（`job.ts:149-158`）。第 3、5 两句都与「开始 AI 分析」现在的返回相同（`trigger-service.ts:117-123`、`:142-151`，路由映射 `route.ts:101-106`）。
  6. Job 归属校验：沿用 `tenderJobWhere`（组织 + 项目 + `workDomain` + `runType`，`single-entry.ts:67-76`），与 `cancel` 相同（`trigger-service.ts:270-273`），不属于回 404；
  7. 锁外判定 D1，不可继续回 409；之后进 D2 的持锁事务。
- 请求体不是对象回 400「无效的请求体」；`jobId` 不是字符串（数字、对象、数组）回 400「jobId 无效」，同文件的 `cancel` 同样判（第一轮修订 A9：原来会在 `.trim()` 上抛错、回 500）。意外出错回 500「继续失败，请稍后重试」。
- 身份：继续以后仍以发起人的身份执行，处理器每次认领都重新校验发起人是否在职、是否仍是成员（`principal.ts:55-107`）；不复查发起人的用户级开关（见 Risks「不复查发起人的用户级开关」）。点击的人记在恢复事件的 `humanActorUserId` 与审计的 `userId` 上。模型费用的月度预检按发起人算（`ai/client.ts:173-185`）。继续不新建 Job，不占组织的 AI 任务额度（那是新建 Job 时的检查，`route.ts:119-125`）。见 G5。
- 返回码见规格。409 的原因用 D1 的中文句子；旧管线在跑、等锁超时两种带码 `ACTIVE_JOB_EXISTS`，与卡片发起此时的返回相同（`tender/analysis-single-entry`「一键分析发起时旧管线在跑就不新建」「等锁超时时返回「正在启动」」），其余 409 只有 `error`。

被否决的备选：
- **只要项目写权限。** 没开通用户级开关的人，点不了「重新分析」，却能继续别人的 Job，花的是发起人的额度，等于绕过开关。
- **在作业页加按钮、走作业接口。** 作业接口明文只读，可见性按作业范围判定，另有一套口径（`api/workforce/jobs/[id]/route.ts:16-18`），要另立写接口与权限设计。项目卡片已有「重新分析」，权限口径一致。

### D5 项目卡片

- `getTenderWorkforceAnalysisStatus`（`trigger-service.ts:413-526`）多返回 `continuable: boolean` = D1 判定成立、当前用户 `canStart`，且是组织有效成员（A2），只读。组织没开一键分析时直接 `false`、不多查；`canStart` 为 `false` 时不算判定；判定抛错时取 `false`，接口其余部分照常返回（与 FIX-18 三个字段同一兜底写法，`:473-508`）。文件包只在 D1 第 1、2、5 条成立时才读（D1 第 6 条），其余情况不读；只读三张表，不读存储、不回写指纹，也不调 `getTenderPackageDocuments`（FIX-18 对卡片接口的同一要求，`single-entry.test.ts`「卡片接口的文件提示不调 getTenderPackageDocuments」）。
- 卡片显示由 FIX-18 的纯函数 `buildAgentCardView` 决定（`agent-card-view.ts:220-325`，FIX-18 design D11）：
  - `AgentCardPayload` 加可选 `continuable`；`AgentCardView` 加 `continueButton: null | { label: "从失败的这一步继续"; disabled }`，`startButton` 加 `secondary: boolean`。
  - 能用卡片发起、不在启动中、作业不是排队 / 分析中，且 `continuable` 为 true 时：`continueButton` 为主按钮，`startButton` 仍是「重新分析」、`secondary = true`；否则 `continueButton = null`，`startButton` 与今天相同（`secondary = false`）。
  - 正在启动时（自己点的或接口 `starting`）：`continueButton = null`，`startButton` 为不可点的「正在启动…」，与今天相同。
  - 卡片组件：「从失败的这一步继续」用发起按钮那一组类（`agent-card.tsx:44-45`），`secondary` 的「重新分析」用「取消」那一组类（`:47-48`），不新增颜色。
  - 两个按钮同时出现时，`AgentCardView.buttonHint` 给按钮下面一行浅灰小字「「从失败的这一步继续」保留已做完的步骤，只补做没做完的；「重新分析」从第一步重来，用时更长。」（第一轮修订 A5），只有一个按钮时为 `null`。
  - 窄屏（第一轮修订 A3）：外层 `flex flex-wrap`，左栏 `min-w-0 flex-1 basis-60`，按钮区 `flex shrink-0 flex-wrap`。390 宽时两个按钮换到左栏下面，不再把左栏挤到 32px；宽屏时按钮位置不变。
- 点「从失败的这一步继续」走与「开始 / 重新分析」同一个发起流程：`reduceCardStart` 的 `click` → 请求成功 `request_ok` → 下一次读取成功 `load_ok` 结束「正在启动」；请求失败时先重新读取、读完才 `request_failed_reloaded` 写入原因（FIX-18 design D10）。请求体 `{ action: "continue", jobId }`，不带 `requestId`（继续靠 Job 与步骤的条件更新防重，不靠请求号）。
- 被拒的原因（第一轮修订 A4）：`reduceCardStart` 写原因时同时记下重新读到的作业号与作业状态（`startError.jobStatus`）；`buildAgentCardView` 只在作业号相同、且状态也相同时显示这句。别人点了继续、作业跑完，状态一变，红字就不再显示。FIX-18 原有的「开始 / 重新分析」被拒没有作业时 `jobStatus` 为 `null`，行为不变。第二轮修订 Y3：只在显示时比对还不够——状态绕一圈回到原值（停着时被拒 → 别人继续、回到分析中 → 又停下）红字会重新出现。所以 `load_ok` 事件带上这次读到的作业（`{ jobId, status }`），`reduceCardStart` 发现作业号或状态与被拒时记下的不同就把 `startError` 清掉，之后再回到原值也不会出现；不带作业的 `load_ok`（FIX-18 的用法）不动它。卡片 `load()` 派发 `load_ok` 时带上 `body.agent.job`，FIX-18 那条接线断言随之放宽为允许带这个字段（`single-entry.test.ts`，只改正则，原意不变）。
- 收尾窗口（第一轮修订 A6，第二轮修订 Y1 加上限）：作业刚停下、分析记录还在「AI 数字员工分析中」时（收尾还没写完），卡片显示「正在整理分析记录…」并继续每 8 秒读取。原来这时 `continuable` 为 false 且不再轮询，卡片可能永远不出现继续按钮。
  - 只在停下之后 2 分钟以内算（`TENDER_CARD_WRAP_UP_WINDOW_MS`）。三种情况会让记录一直停在「分析中」：CHAIN-0c 之前停下、不回补的历史记录；收尾钩子出错（只记日志、不重试）；等审批（读模型同样投影成「需要你处理」）。不设上限，卡片就永远轮询、永远「正在整理…」。
  - 停下时刻由服务端给：卡片接口的作业多一个只读字段 `wrapUpWindow`，由 `tenderJobInWrapUpWindow` 按作业的原始状态（`needs_human` / `failed`，等审批不算）与作业行最后一次更新的时间（`AgentRun.updatedAt`：停下时处理器释放租约那次写入；之后收尾只改分析记录、写事件不改作业行）算，用服务端自己的时钟，不看客户端时钟、不靠客户端计次。每次读取都重新算，过了 2 分钟就是 false。
  - 过了窗口按普通的停下状态显示：不轮询、不写「正在整理…」，照常有「重新分析」；`continuable` 照常由服务端判（记录不是「AI 分析未完成」时不可继续）。正在启动时也不算收尾窗口（「正在启动…」优先）。
  - 被否决：用卡片已有的 `createdAt` / `completedAt`——前者是建作业的时间，后者在「需要人工处理」时为空；在客户端数轮询次数——刷新页面就重来，也不是停下的时刻。
- 继续之后，卡片清掉「已经通知过结束」的记号（`agent-card.tsx:101`），这次分析再次结束时照常调用 `onAnalysisFinished`，下方审阅面板随之刷新。记号的变化写成纯函数 `reduceTerminalNotify`：同一张作业又回到排队 / 分析中就清掉（自己点继续成功后的那次读取就是这样；别人点的继续，卡片在轮询里读到分析中也一样）。不在请求成功的分支里直接清：FIX-18 的接线断言钉住了那一段只派发 `request_ok`。
- 清掉记号的那一刻（第一轮修订 A12），`reduceTerminalNotify` 返回 `refresh: true`，卡片调一次 `onAnalysisFinished` 让下方面板刷新：面板上停着的「AI 分析未完成」随之变成分析中，不必等到这次分析结束。
- 继续时拿项目锁的那一下，FIX-18 的卡片接口试拿锁会报「正在启动」（FIX-18 design D10），这是实情，不另处理。
- 继续之后 Job 从「需要人工处理」回到排队：仍在 FIX-18 的活跃阻断集里（旧管线照旧被挡，组织开着时文案仍是「AI 数字员工正在分析这个项目（或在等人处理）…」）；进入 `TENDER_JOB_RUNNING_STATUSES`，卡片接口的 `packageHint` 随之为 `null`、卡片不再显示发起按钮、显示「取消」，与任何排队中的作业相同。继续要求组织开着一键分析，所以 D5「组织关了时等人处理不算在跑」那一支不受影响。
- 规格：主规格「项目卡片显示原因」（FIX-18 改过）与 `tender/analysis-single-entry` 的三条（只看到卡片上的发起按钮、正在启动、卡片按钮）以主规格当前原文为底，各只改本次要改的几处（MODIFIED）。

被否决的备选：
- **每次都显示按钮，点了再报不可继续。** 用户会先点一次、看到拒绝。判定只读、很便宜，没有理由让人先试。
- **卡片按 jobId + 状态记「已通知」，不在继续时清。** 两次停下的状态可能相同（都是需要人工处理），仍会漏掉。
- **点继续时不显示「正在启动…」、按钮只置灰。** 卡片上会出现第二套「点下去之后」的显示规则；FIX-18 已经把这段状态转移收在 `reduceCardStart`，继续照用。

### D6 按轮收尾与通知

- 轮次 n = 这个 Job 的审计 `tender.workforce.continued` 条数（查 `AuditLog` 的 `targetType + targetId`，有索引，`schema.prisma:1328`）。第 0 轮是发起之后、还没继续过。
- 收尾（`job-failure-surfacing.ts:84-128`）算出 n，通过 `failWorkforceTenderAnalysisRun` 传给 `notifyTenderRunFailed`。
- 失败通知的去重键：第 0 轮保持 `tender-run-failed:{runId}:{userId}`，旧数据完全不变；第 n 轮为 `tender-run-failed:{runId}:r{n}:{userId}`。
- 审计 `tender.workforce.failed_surfaced` 每轮一条：每轮的分析记录状态 CAS 会重新成立一次，审计跟着它写。
- 收尾时再判一次 D1，结果传给通知；可继续、而且这位收件人能在卡片上点继续时，把末句改为「可在项目里点「从失败的这一步继续」，或重新发起分析。」（现在的末句在 `alerts.ts:49`）。
  - 判定在调用 `failWorkforceTenderAnalysisRun` 之前做，第 5 条按「这条记录即将收尾为未完成、不是取消」代入，不等记录真的改完。否则记录还在「分析中」，第 5 条永远不成立。
  - 末句按收件人分别选（第一轮修订 A10）：收件人是组织有效成员、且过得了 `canUserStartFromCard`（按他本人的岗位派生角色）时用「点继续」那句，否则用普通末句「可在项目里重新发起分析。」。原来这里只看 D1 八条，没开通账号的收件人也被叫去点一个他卡片上没有的按钮。判定出错按过不了。
  - 文案细分（第一轮修订 A11）：可继续且原因是 AI 账户余额不足（`model_quota_exhausted`）时末句为「充值后可在项目里点「从失败的这一步继续」，或重新发起分析。」；本组织本月 AI 费用已达上限（`org_ai_budget_exhausted`）时为「调高本组织本月 AI 费用上限后可在项目里点「从失败的这一步继续」，或重新发起分析。」（修订清单写的是「充值后」，费用上限不是充值能解的，按原因写，报告里说明）；继续满 2 次之后那一轮为「已继续过 2 次，可在项目里重新发起分析。」；第 1 轮起正文在「已停止」后加「（继续后再次停止）」。从未继续过的 Job，去重键与正文与改动前一致，只有可继续时的末句变了。
  - 收尾改完记录、发通知之前，若有人已经点了继续，通知读到记录回到「分析中」就不发（`alerts.ts:88`），人已经在处理，不再打扰。
  - 判定抛错时按不可继续写末句，收尾照常。
- 迟到的收尾（第一轮修订 A7；第二轮修订 Y2 补真实入口上的测试）：收尾的分析记录条件更新原来只看记录状态。上一轮的收尾若在有人点了继续、记录回到分析中之后才执行，会把新一轮的记录改成未完成。现在 `failWorkforceTenderAnalysisRun` 接一个可选的同事务条件 `guard`，收尾传 `tenderSurfaceStillCurrent`：在同一事务里先 `SELECT … FROM "AgentRun" … FOR UPDATE` 锁住 Job 行，确认它仍是「失败」/「需要人工处理」，再重数一次审计 `tender.workforce.continued`，与开头算出的轮次相同才改记录；任一条不成立就放弃，不改记录、不写审计、不发通知。锁的顺序是 AgentRun 行 → 分析记录，与继续（D2：AgentRun 行 → 步骤 → 分析记录）同向，不会交叉等待。旧管线的失败不传 `guard`，行为不变。
  - 第二轮修订 Y2：第一轮的用例直接调 `failWorkforceTenderAnalysisRun`，删掉收尾传的 `guard`、去掉 `FOR UPDATE`，测试照样全过。现在收尾模块在「算完轮次、开事务之前」与「事务里确认 Job 仍停着之后、改记录之前」各调一次测试注入口（`surface-test-hook.ts`，与 FIX-18 的发起注入口同一写法：生产不设即空操作，只在 `NODE_ENV=test` 下读取，非测试环境设置时抛错；单独成文件，因为收尾模块本身不读环境变量是 CHAIN-0c 的源码断言）。隔离库第 14b 组经 `surfaceTenderJobStopped` 在这两个时刻插入继续（照复核探针 P1），另一条用例让 Job 在开事务前被别的路径放回排队、轮次不变（要看 Job 状态，不只看轮次）；源码断言钉住 guard 交给了 `failWorkforceTenderAnalysisRun`、用的是开头算出的 round、锁 Job 行用 `FOR UPDATE`。

被否决的备选：
- **用分析记录的 `attemptCount` 记轮次。** 那一列在旧管线里表示重试次数，通知会据此写出「（已尝试 N 次）」（`alerts.ts:46-48`），语义混了。
- **用失败时间做去重键。** 旧管线的失败记录也走这个函数，它们的去重行为会跟着变。
- **按 `job.resumed` 事件的条数数轮次。** 审批恢复也写这个事件，要再按 payload 过滤；审计本来就要写，直接数它更直接。

### D7 继续次数上限 2，次数从审计数出

- 每个 Job 最多继续 2 次。第 3 次请求返回 409「这次分析已经继续过 2 次，请重新分析」。
- 次数 = 审计 `tender.workforce.continued` 的条数，与 D6 的轮次是同一个数，审计在重置的同一事务里写（D2 第 5 步），不会少数。
- 理由：每次继续都把失败步骤的尝试次数清零，全 Job 的尝试次数之和不会因为反复继续而累积，D1 第 8 条封不住；第 3 步一次 13 分钟，不封顶就能无限重跑。

被否决的备选：
- **在 Job 元数据里记继续次数。** `AgentRun.metadata` 不在硬纪律第 1 条列出的扩展位里（Organization.settingsJson / User settings、Notification、AuditLog），审计在列。
- **不设上限。** 后果见上；「重新分析」虽然也不设上限，但它每次都新建 Job，受组织 AI 任务额度约束（`route.ts:119-125`），继续不受。
- **上限 1。** 余额不足这一类，充值前点一次、充值后再点一次是正常用法，1 次不够。

## 与八条硬纪律的关系

1. **零 schema**：遵守。只写既有列（`AgentRun.status / attempts / nextAttemptAt / leaseExpiresAt / errorCode / errorMessage / completedAt`，`AgentRunStep` 的状态、计数、错误、产出与执行记录列，`TenderAnalysisRun.status / errorCode / errorMessageSanitized / failedAt`，旧管线记录经 FIX-18 既有函数改的 `status / leaseOwner / leaseExpiresAt / nextAttemptAt`），以及既有事件、审计、通知表。继续次数从 AuditLog 数出，不写 `AgentRun.metadata`（D7）。
2. **出站先审批**：不涉及。站内通知不算出站；继续后第 9 步照既有规则发 Muse `analysis.ready`。
3. **禁止第三套队列**：遵守，见 D3。写入放在运行时基线已登记的 `resume.ts`，项目锁是 FIX-18 既有的事务级锁，运行时架构基线不改。
4. **脱敏**：遵守。接口与通知只有固定中文与步骤名；规格里写了 SHALL NOT。
5. **不爬登录页**：不涉及。
6. **邮箱分离**：不涉及。
7. **确定性优先**：遵守。判定是查表与比较，继续动作零模型调用。继续不新增调用点；失败步骤在既有调用点上重跑，次数有上限，比重新分析少（第一轮修订 C10）。
8. **测试注册**：遵守。`continue-eligibility.test.ts` 进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；`continue-from-failed-db.isolated.test.ts` 进 `scripts/test-all.sh`。

## 验证方式

- `npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts`（纯函数）：
  - D1 八条逐条正反例；
  - 拒绝原因只取第一条，十一句原因逐字（旧管线在跑、等锁超时两句与 `SINGLE_ENTRY_TEXT` 是同一份文字）；
  - 文件包判定 `workforcePackageUnchanged`：页数与解析状态不参与；删一份、换内容、分析开始后新进一份招标文件判为变了；分析开始前就在的文件、系统生成的文件、不可分析的格式不算新文件；
  - 旧 Job 停在综合汇总（`synthesis_failed`）可继续；「失败」状态的 Job 不可继续；
  - 契约 / 权限码不可继续；
  - 继续次数 0 / 1 可、2 不可；
  - 执行次数边界（比上限少 1 可、恰好等于上限不可）；
  - 执行失败码集合取自 `synthesis-degrade.ts` 与 `constants.ts`；
  - 源码断言：`trigger-service.ts` 不调 `getTenderPackageDocuments`、`package.ts` 与 main 相同；全仓只有 `trigger-service.ts` 调 `continueFailedWorkforceStepsInTx`（A8）；`continue-eligibility.ts` 不引用 `@/lib/db`；`trigger-service.ts` 不出现 `.agentRun.update` / `.agentRunStep.update`，继续经 `runWithTenderStartLock`，锁内先 `hasLegacyRunInFlight`、再测试注入口与 `supersedeLegacyRetryPending`、再无条件 `hasLegacyRunInFlight`。
- 隔离库 `NODE_ENV=test npx tsx src/lib/tender-workforce/__tests__/continue-from-failed-db.isolated.test.ts`：
  - 预置第 3 步失败（带检查点）与第 5 步失败的确定性计划 Job，先用真处理器跑到「需要人工处理」、分析记录收尾为「AI 分析未完成」；
  - 走路由：只读成员 403、过不了用户级开关 403、组织没开 403、别的项目 404、缺 `jobId` 400；
  - 第 3 步检查点：继续后用真处理器跑一个时间片（模型指向本机假模型服务，一律回 400），已做完的内容段没有再发给模型，检查点的开始时间不变；
  - 跑完：第 5 步失败的 Job 继续后由真处理器跑完，已完成步骤次数与产出不变、同一条分析记录进入待审阅、Job 完成；
  - 执行次数边界：比上限少 1 的继续后跑完为已完成 / 待审阅；恰好等于上限的 409；另把恰好等于上限的 Job 绕过判定直接放回排队跑完，停在「需要人工处理」（说明为什么是严格小于）；
  - 并发：两次继续只成功一次；继续与重新分析同时发起，最后项目里只有一单在跑；旧管线有一单在跑时 409；等锁 12 秒时 409「正在启动」；
  - 旧管线失败待重试：尝试 2 次的被标为已被替代、尝试 5 次的不动；用 `setTenderStartBeforeSupersedeHookForTests` 在标记前一刻从另一条连接认领那一单，继续返回 409，Job、步骤、分析记录、审计都不变，那一单仍是 EXTRACTING；
  - 再造一次失败，验证第二轮收尾与新通知；第三次继续被拒；
  - 失败步骤上预置 `evidenceJson.continuation.deadlineCuts`，继续后被清掉；
  - 身份：发起人 A、点击的人 B，恢复事件与审计各自记对；由 `processQueuedWorkforceJobs` 认领；
  - 卡片接口 `continuable`；响应里搜不到错误码、指纹与锁的键。
  - 第二轮修订补的：迟到的收尾经 `surfaceTenderJobStopped` 在两个时刻插入继续（第 14b 组，Y2）；Job 被别的路径放回排队、轮次没变时收尾不改记录（X4）；被移出组织的发起人收普通末句（X3）；卡片接口 `wrapUpWindow` 刚停下为 true、3 分钟前停下为 false、等审批为 false（第 15 组，Y1）。纯函数补收尾窗口三种情况、正在启动时不算窗口（X6）、被拒原因绕回原值不再出现（Y3），源码断言补 guard / round / `FOR UPDATE` 与 `load_ok` 带作业。
  - 第一轮修订补的：发起时页数为空、第 2 步写成 120 页后仍可继续；两份文件里一份第 2 步解析失败仍可继续；删一份 / 换内容 / 新传一份招标文件不可继续（A1，改动前的代码上前两条失败）；新判定不读存储、不回写指纹（B4，用 `PRODUCT_CONTENT_LOCAL_STORE` 与 `putPrivateBlob` 放真文件）；被移出组织的项目负责人 / 项目管理员 403、卡片 `continuable` 为 false（A2）；畸形 `jobId` 400（A9）；迟到的上一轮收尾不改新一轮的记录（A7）；按收件人选末句、第 1 / 2 轮的正文与末句（A10 / A11）；持锁时才发现不是最新 / 继续满 2 次、组织关了一键分析时卡片 `continuable` 为 false、`resume.ts` 条件更新没命中时整个事务回滚、继续动作不调模型（B8）；项目里另有更早的 Job 时继续最新那张（B1）；被拒时另一条失败待重试记录仍为失败（B2）；失败步骤的半截产出被清掉（B3）；继续与重新分析同时发起时至少一个 200、剩下在跑的那一单不是需要人工处理（B7）。
  - 改动前的代码上，这些用例应失败：`continue` 返回 400「未知的 action」，卡片接口没有 `continuable`。
- 扩展的测试：`job-failure-surfacing-db.isolated.test.ts`（同一轮重放仍一条）、`job-failure-surfacing.test.ts`（卡片：两个按钮、次按钮的类、点继续时「正在启动…」合成一个按钮、过不了用户级开关不显示继续、继续后清「已通知」记号；失败通知末句；第一轮修订补：窄屏换行的类、两个按钮下的说明、被拒原因随作业状态消失、收尾窗口继续轮询、清记号时刷新面板、各种末句）。
- 回归：
  - `t1b-integration.test.ts`、`phase2c1-pause-resume.test.ts`、`t5-p11-resumability.test.ts`、`alerts.test.ts`、`single-entry.test.ts`、`single-entry-db.isolated.test.ts` 通过数不变；
  - `bash scripts/test-runtime-architecture.sh` 末行 `runtime-architecture guards PASS`；
  - `npm run typecheck`、`npm run lint:baseline`、CI 子集、`npm test`；
  - `git diff origin/main -- prisma/ vercel.json src/lib/runtime-architecture/runtime-architecture-baseline.json src/lib/agent-runtime-v2/ src/lib/workforce-runtime/processor.ts src/lib/tender-workforce/single-entry.ts src/lib/tender-workforce/single-entry-rules.ts` 为空；`resumeWorkforceJob` 函数体不变（`phase2c1-pause-resume.test.ts` 全过）。

## Risks / Trade-offs

- **余额还没充值就点了继续。** 失败的那一步会再失败一次（2 次尝试），Job 又停下，通知写明余额不足。每次继续只清失败的那几步，最多继续 2 次，所以不会无限重试。
- **之前走过验证的 Job（`verification_failed`）继续后，修复轮次已用完。** 验证次数按已有记录累加（`verifier.ts:384-387`），再要修复就直接转人工。只有验证通过才会完成；报告里写明。
- **文件包在锁外判定。** 判定之后、提交之前上传的补遗不会让这次继续被拒。上传不拿项目锁，锁内再判也关不上这个窗口；窗口里上传的文件与正常分析中途上传一样处理（第 3 步按记录上的文件快照分析，`v2-resumable-workforce.ts:68-86`），下一次重新分析会纳入。
- **文件包判定只对照记下的集合（第一轮修订 A1）。** 分析开始前就在、当时被选包规则跳过的文件（比如 80 页以上），继续时不算「新进来的」，继续后的分析照旧不含它，与这次分析开始时一致；之后点「重新分析」会按选包规则重新选（80 页以上那份仍会被跳过，这是选包规则的问题，已登记 TASKFLOW 待定）。判「新进来的」用文件的 `createdAt` 晚于分析记录的 `createdAt`。两者都是 Prisma `@default(now())` 在写入那一刻由应用进程的时钟生成的，不是数据库时间（第二轮修订 Y4 改正：初稿写成了「数据库写入时间」）；替换内容按内容指纹比，不看时间。
- **「分析开始时间」的两个窄窗口（第二轮修订 Y4，复核探针 P3；本次不改判定、不加 schema）。** ① 选包到建分析记录之间进来的文件：一键分析先选包、再建记录，两步之间（同一个函数里几次查询，毫秒级）上传的文件 `createdAt` 早于记录、又不在记下的集合里，继续时不算「新进来的」；② 实例时钟差：上传与建记录可能在不同的实例上，上传那台的时钟慢 Δ 时，记录建好之后 Δ 以内上传的文件同样被算成「之前就在」。两个窗口都只有毫秒级（实例时钟由平台同步），影响也一样：这份文件不在这次分析里，继续之后也不在，与这次分析开始时一致；卡片与面板上的「还没纳入」提示照样会数到它，之后点「重新分析」会纳入。
- **FIX-19 改了文件包认哪些文件。** 第一轮修订之后，文件包判定对照的是记录里记下的集合，系统生成的文件只要还在、内容没变，就不会让 FIX-19 之前发起的旧 Job 判为变了；分析开始后才进来的系统生成文件按 FIX-19 的来源口径不算新文件。「12-3」能否继续仍以上线后卡片为准（报告里写明待生产实测）。
- **继续之后以发起人的身份花钱。** 见 D4 与 G5。
- **不复查发起人的用户级开关（第一轮修订 C9，本次不改代码）。** 继续时查的是点击的人；发起人的用户级开关在建作业时查过一次，之后处理器每次认领只校验发起人在职、仍是成员（`principal.ts:55-107`），不查开关，审批恢复也是这样。影响面：发起人的数字员工开关在作业停下之后被关掉，另一位开通了的同事点继续，作业仍以发起人的身份跑完，费用记在发起人名下、按发起人做月度预检。最多 2 次，每次只重跑失败的步骤。要堵上得改运行时的身份规则（处理器认领时加查开关），与审批恢复一起改，不在本次。
- **组织关了一键分析，通知仍说可以继续（第一轮修订 C11）。** 收尾时判 D1 不看组织开关，按收件人选末句时看 `canUserStartFromCard`（含组织开关），所以作业停下前组织已经关了一键分析时，A10 之后末句已是普通的「可在项目里重新发起分析。」。剩下的窗口只有：通知发出之后组织才关，通知里写着点继续，卡片上却没有按钮（卡片接口组织关了就 `continuable = false`）。这个窗口很窄，不另处理。
- **迟到的收尾（第一轮修订 A7）。** 收尾在同一事务里先锁 Job 行再改记录，与继续的锁顺序同向。收尾的 `guard` 重数轮次要多一次 `AuditLog` 计数（有索引）。收尾模块多了两处测试注入口调用，生产不设时只是一次 `NODE_ENV` 判断（第二轮修订 Y2）。
- **继续时不清 `leaseExpiresAt` 的变异判为等价（第二轮修订 Y5，X11）。** 继续照写 `leaseExpiresAt = null`，但即使不清也不影响：处理器把 Job 停成「需要人工处理」时都在同一次防栅栏写入里清掉租约（`processor.ts` 的 parked 分支）；万一租约没清（停下之后进程死了），排队状态的认领条件不看 `leaseExpiresAt`、认领时直接写新的（`agent-runtime/lease.ts` 的 `claimRunLease`），过期租约的清扫只扫执行中的状态，且继续把尝试次数清零，扫不到它。
- **继续被拒时回滚旧管线标记，「开始 / 重新分析」不回滚。** 两边在「标记后再查到旧管线在跑」这一处的落库不同；继续这样做是为了「被拒绝的请求不改任何数据」。被回滚的那几条失败待重试记录照旧可被定时任务重试，与继续之前相同。

## Migration Plan

无数据迁移、无开关。合并部署即生效；回滚 = 回退本 PR。旧 Job 只要满足 D1，就同样可以继续，比如 2026-11-22「12-3」（按日志推断它停在需要人工处理 / `blocked_graph`，待 FIX-20 附录 SQL 核实）。

## 留给 GATE

**G1 「失败」状态的 Job 能不能继续**
- A 能，只限 `model_failed` / `external_timeout`。后果：这两种 Job 往往没有失败步骤，或者留着一个「执行中」的步骤（清扫只改 Job），要放行就得在继续时把终态 Job 里的「执行中」步骤也回收，等于在处理器认领之外再开一个回收边界；还要处理「失败」不在活跃集里带来的互斥问题。
- B（推荐）只允许「需要人工处理」。后果：被平台反复强制结束、最后被清扫成失败的 Job 只能重新分析；但常见的「被强制结束两次」会被下一次认领记为 `stale_running_exhausted`，Job 停在需要人工处理，照样可继续。
- 推荐 B：A 的收益只覆盖少见情形，代价是一个新的回收边界。

**G2 文件包变了之后**
- A（推荐）不可继续，提示重新分析。
- B 照样继续，用旧清单。后果：新补遗不在分析里，用户看不出来。
- 推荐 A。

**G3 继续之后要不要立刻推进一个时间片**
- A（推荐）不推进，等定时触发（≤ 2 分钟），与「开始 AI 分析」一致。
- B 在响应之后推进一次。后果：多一处推进点；第 3 步需要的执行预算要在这里另算。
- 推荐 A。

**G4 每个 Job 最多继续几次**
- A（推荐）2 次，次数从审计数出（D7）。后果：充值前后各点一次够用；第 3 次只能重新分析。
- B 不设上限。后果：第 3 步每次 13 分钟、2 次尝试，可以无限重跑，且不受组织 AI 任务额度约束。
- C 1 次。后果：余额不足时，充值前误点一次就用完了。
- 推荐 A。

**G5 继续以谁的身份执行**
- A（推荐）发起人。与审批恢复相同；处理器每次认领都重新校验发起人；点击的人记在事件与审计上；费用按发起人预检。后果：发起人离职后继续会转为需要人工处理（身份失效），只能重新分析。
- B 改成点击的人。后果：要改 `metadata.initiatedByUserId`，那是防伪造的保留键（`job.ts:88-107`），处理器的身份恢复语义跟着变。
- 推荐 A：不动运行时的身份规则；点击的人本来就要过 `canStart`，第一轮修订还要求他是组织有效成员（A2）。发起人的用户级开关继续时不复查，见 Risks（C9）。

**G6 合并顺序**
- 推荐 FIX-20 → FIX-18 → 本 change。本 change 依赖 FIX-20 的错误码、原因规则与执行失败码集合，依赖 FIX-18 的 `canStart`、锁与卡片纯函数，并改同一张卡片的按钮与同一个 POST 接口。（2026-11-30：FIX-20、FIX-18 都已合并。）

## GATE 结论

Evan 2026-11-22 看过修订版：「GATE 按你的推荐来」——上面「留给 GATE」各条都按推荐（A / B 以各条写的推荐为准）。其中 G1（FIX-20）「GATE 前由有权限的人跑附录 SQL」：容器里没有生产连接，SQL 结果到之前，识别字面量先按 SDK 报错格式推出的「insufficient_quota / exceeded your current quota」实现，结果到后在实现 PR 里核对改正并补进报告 §1。

## 开工复核（2026-11-30，main `6696e21b`）

四件套写于 FIX-18、FIX-15 合并之前。开工前按现在的 main 逐条核对，只把写法对上代码，范围与对外行为不变的直接改；两处会改变对外行为的不符由协调会话定（Lucas 授权「按推荐」）。

**写法对齐（不改范围）**
- 全部文件行号改成 main `6696e21b` 上的位置。
- 执行失败码集合的位置：初稿写「放在 `constants.ts`」，实际 FIX-20 放在 `synthesis-degrade.ts` 的 `SYNTHESIS_EXECUTION_FAILURE_CODES`，`tool_failed` 取 `constants.ts` 的 `STEP_ERROR_TOOL_FAILED`（D1 第 3 条）。
- 锁：改用 FIX-18 的 `runWithTenderStartLock` / `tenderStartLockKey`，参数与 55P03 转 409「正在启动」一并沿用；持锁事务由招投标侧开，`resume.ts` 的新函数在调用方给的事务里执行（D2）。
- 拒绝原因从九句变十句：多了等锁超时那句；旧管线在跑那句改成 FIX-18 合并后的原文（「一次…那一次分析结束后再点」，初稿抄的是 FIX-18 四件套里的「一单」）。这两种 409 照 FIX-18 卡片发起的写法带码 `ACTIVE_JOB_EXISTS`。
- 403 `WORKFORCE_DISABLED` 的文案改成 FIX-18 合并后「开始 / 重新分析」实际返回的「你的账号还没开通 AI 数字员工分析，不能在卡片上发起。」（初稿要求「与开始 AI 分析相同」，抄的是建作业里那句旧文案）。
- 卡片：按钮写进 `agent-card-view.ts` 的 `buildAgentCardView`；点继续走 `reduceCardStart`，请求期间显示「正在启动…」（D5）。由此 `tender/analysis-single-entry` 的三条要求不再成立或不完整，补三个 MODIFIED，以主规格原文为底。
- `tender/analysis-failure-surfacing` 两个 MODIFIED 以 FIX-18 归档后的主规格原文为底重写（保留「卡片「正在启动…」期间除外」与「当前用户能用卡片发起」）。
- FIX-15：「截断次数被清」写清是步骤级 `evidenceJson.continuation.deadlineCuts`；任务级 `metadata.plannerDeadlineCuts` 在确定性计划 Job 上不存在、不碰；与认领 / 开轮门槛、「同一步满 3 次按失败计」不冲突（Context）。
- 实施时对齐（不改范围）：重算文件包指纹改为只读（`package.ts` 加 `noHashBackfill`；第一轮修订 A1 改了判法后已去掉，见文末），因为 FIX-18 已要求卡片接口不读存储、不回写指纹；卡片「已通知结束」的记号写成纯函数 `reduceTerminalNotify`，同一张作业回到分析中就清（D5）。
- 隔离库「跑完」用例改用第 5 步失败的 Job（第 5 步在 canonical V2 模式下只做投影、不调模型，处理器能在库里真跑完）；第 3 步检查点单独一组，用本机假模型服务验证已做完的内容段不再发给模型。规格场景随之改写。

**协调会话定的两处（会改变对外行为）**
- D1 第 8 条由「不超过上限」改为「小于上限」（A）。
- 继续在锁内照 FIX-18「开始 / 重新分析」停掉旧管线失败待重试的那一单（B），新增规格要求「继续时停掉旧管线失败后的自动重试」。FIX-18 主规格「一键分析发起时停掉旧管线失败后的自动重试」写的是发起后「再新建作业」，与它同组的「一键分析发起时旧管线在跑就不新建」把发起限定为开始或重新分析，所以那条仍成立，不写 MODIFIED，在新能力里引用它的口径。

## 第一轮修订（2026-11-30，main `989b703c`）

五个维度（正确性、安全、规格一致性、使用流畅、测试变异）审查了头 `a3b83a47`，协调会话定了修订清单。只有 A1 是合并前必须修的。改了对外行为或文案的条目，四件套、代码、测试、报告一起改；逐条的处理与提交号见报告「第一轮修订」一节。

**改了对外行为或文案**
- A1：文件包判定改为对照记录里记下的文件集合，不看页数与解析状态（D1 第 6 条）；去掉 `noHashBackfill`，`package.ts` 回到 main。
- A2：继续要求点击的人是项目所属组织的有效成员，否则 403「无权修改该项目」；卡片 `continuable` 同一判定（D4、D5）。
- A3 / A5 / A6 / A4 卡片部分 / A12：卡片窄屏换行、两个按钮下的说明、收尾窗口继续轮询、被拒原因随作业状态消失、清记号时刷新面板（D5）。
- A4：新增「这次分析已经有人继续了，进度见上面。」，「状态已变化」那句改成不叫人刷新，原因从十句变十一句（D1）。
- A7：迟到的上一轮收尾不改新一轮的记录（D6）。
- A9：畸形 `jobId`、请求体不是对象回 400（D4）。
- A10 / A11：失败通知按收件人选末句；余额不足 / 本组织费用上限 / 继续满 2 次各有末句；第 1 轮起写「（继续后再次停止）」（D6）。

**不改对外行为**
- A8：`resume.ts` 新函数的加固（D2）。
- C1–C6：规格表的顺序与代码一致；删掉「关键步骤」的定义；返回表补 500 与两种 400；FIX-15 主规格「被截止中止的累计次数有上限」写 MODIFIED（继续时清零）；FIX-15 收尾那条 RENAMED 为「…每个 Job 每一轮只收尾一次」再 MODIFIED（openspec 1.15 下 RENAMED 加 MODIFIED 归档演练通过）；并发场景写明判定时机。
- C9–C11：Risks 补「不复查发起人的用户级开关」「组织关了一键分析，通知仍说可以继续」；硬纪律第 7 条改写。

## 第二轮修订（2026-11-30，挑错复核后，main `2cf42e17`）

复核头 `eaf2b3bc`（协调会话已合入 main `2cf42e17`，BIDPAGE-8b 及其归档，与本 change 没有重叠的代码文件），没有阻断；Y1–Y3 合并前改，Y4–Y6 一并做。逐条的处理与提交号见报告「第二轮修订」一节。

**改了对外行为**
- Y1：收尾窗口的轮询只在作业停下 2 分钟以内（等审批不算）；卡片接口作业多一个只读字段 `wrapUpWindow`（D5）。规格新增一条「收尾窗口里卡片继续读取」，「项目卡片提示继续」去掉原来那句。
- Y3：被拒原因在作业状态变过一次之后就清掉，绕一圈回到原值也不再出现（D5）；规格「点了继续之后的卡片」补这一句。

**不改对外行为**
- Y2：迟到收尾的真实入口测试与注入口（D6）；规格场景「迟到的上一轮收尾」的测试引用照实写。
- Y4：改正 `createdAt` 的来源，Risks 补两个窄窗口。
- Y5：补 X3、X4、X6 的用例；X11 判为等价（Risks）。
- Y6：`test-all.sh` 标签改为十一句；本文 `package.ts` 行号改成 main 上的位置；规格「继续只重跑失败的步骤及其后续」按 openspec 的计数精简到 468 字。
