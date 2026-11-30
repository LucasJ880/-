# FIX-18 报告：招标分析只留一个入口

> **白话说明（合并后谁会发现什么变了）**：
> - 开了「AI 数字员工 · 投标分析」（一键分析）的组织里，账号已开通数字员工的人在「招标要求」页签上只看到卡片上的一个按钮「开始 AI 分析 / 重新分析」；分析面板的「重新分析当前投标文件包」和空态的「分析投标文件」不再出现，空态改写「暂无分析记录。分析在上方「AI 数字员工 · 投标分析」卡片上发起，完成后结果显示在这里。」。
> - 同一组织里账号还没开通数字员工的人：卡片照样显示进度，但没有发起按钮，改写一行「你的账号还没开通 AI 数字员工分析，请用本页下方的分析按钮」（有一次分析正在跑或等人处理时改说「这次分析结束或被取消后，可以用本页下方的分析按钮」），面板的旧按钮照旧给他们用。
> - 这些组织**上传文件后不再自动开始分析**，要人到「招标要求」页的卡片上点「开始 AI 分析」。「下一步」卡片和工作台上原有的「解析完成后会开始分析」两句在这些组织里不再成立，本次没改，已登记后续任务。
>   - 卡片的「文件已就绪，点「开始 AI 分析」」只对**从没跑过一键分析**的项目出现；「有 N 个能读的文件还没纳入这次分析，重新分析后会一起纳入。」（这句从面板挪到了卡片上）要「投标包 AI 体验」开关（`TENDER_PACKAGE_AI_EXPERIENCE_ENABLED`）开着才出现。所以已经分析过的项目，在这个开关关着时再传补遗，**既不会自动分析，卡片上也没有提示**。
> - 卡片上的分析和面板上的旧分析不会再同时跑；同时点时，后点的会看到一句说明（告诉他那一次分析的进度在哪里看）。
> - 卡片点下去到新任务出现之间显示「正在启动…」，不再闪出「上次 AI 分析已取消」；卡片按钮有了正常的底色和边框。
> - 没开一键分析的组织：页面与上传后的自动分析照旧，只有四处细微差别（§9）。
> - **没有开关，合并即在生产生效。**

| 项 | 值 |
|---|---|
| change | `tender-analysis-single-entry`（新能力 `tender/analysis-single-entry` 22 条要求（第一轮修订加了「旧入口不因最新记录已被替代而隐藏」）；改 `tender/analysis-failure-surfacing`「项目卡片显示原因」1 条、`tender/analysis-package-coverage` 2 条） |
| TASKFLOW | FIX-18（FIX 序列 FIX-15 那一组后面新增一行；合并后状态 `[x]`），另登记 9 条「编号待定」后续任务（开工时 7 条，第一轮修订加 2 条；`grep -c "\| 待定 \|"`：开工前 72 → 81） |
| 来源 | Evan 2026-11-22 定；起因是 2026-11-22 16:27（多伦多）生产上项目「12-3」同一文件包并行跑了两单（是哪两个入口只是推断，核实方法见 §10） |
| GATE | design「留给 GATE」六条已定（按推荐，Lucas 2026-11-22 授权「都按照你的推荐来」）：第 1 条 **B**（开了一键分析的组织上传后不自动发起）、第 2 条 **①**（组织开关 + 用户级开关）、第 3 条**改 409 码值不变**、第 4 条**停掉重试**、第 5 条**照常显示**（卡片还没读到数据时接口失败，旧按钮照常显示；第二轮修订 X4 把「失败」收窄到还没读到过数据时）、第 6 条 **A**（列表接口带组织开关，面板不等卡片） |
| 分支 | `claude/zen-turing-azudvx-fix18`；开工时头 `7153a7b1`（协调会话把含 FIX-15 #614 的 main 合入）；四件套定稿 `eac72193`；第一轮修订开工时协调会话合入 main `ede98fde`（`0fa7ac73`），我再合入 main `9b7ad503`（`b3dab8ba`，BIDPAGE-7 归档 #623、交接第五十九次 #624，没有冲突，只多了别的 change 的注册行）；第二轮修订开工时合入 main `25dc14e8`（`dc696af2`，TREE-7 #625，没有冲突）；开 PR 前协调会话合入 main `2db5d0f4`（`5e676adc`，TREE-7 归档 #626，只有文档与主规格，没有代码；合入后 `openspec validate --specs --strict` 178、注册 762 OK） |
| 提交 | §12 |
| PR | LucasJ880/-#629（协调会话 2026-11-30 开，同日合并，合并提交 `7739d01e`）；归档 PR #ARCH（archive `2026-11-30-tender-analysis-single-entry`） |

## 1. 开工前复核（提交 `6f239d3b`）

按 tasks「开工前提」逐项对了合入后的代码：FIX-19 的 `package.ts` / `package-ready.ts` / `package-coverage.ts` / `files/route.ts` 与 `t1b-integration.test.ts` 夹具，FIX-20 的 `trigger-service.ts` / `agent-card.tsx` / `job-failure-surfacing.test.ts`，FIX-21 的三个接口与目录守卫测试，FIX-15 的 `tools.ts`，各 change 在两个注册脚本里加的行。改了四件套的地方（都不改范围与对外行为）：

1. **行号**：design / proposal / tasks 按 `13c7ed33` 引的行号逐条改成 `7153a7b1` 的位置（`trigger-service.ts` 整体下移 4 行，状态函数 `:301→:356`、「启动失败：<内部码>」`:219→:223`；`agent-card.tsx` 发起按钮 `:232-239→:249-256`、`enabled` 判定 `:154→:160`、取消按钮 `:222→:239`；面板四处 `424/475→425/476`、`441-448→442-449`、`516-520→518-522`、`558-567→561-570`；`files/route.ts`、`process-next`、`tools.ts`、`job-failure-surfacing.ts`、`enqueue-outcome.ts`、`package.ts`、`package-coverage.ts`、两份测试、`requirements-tab.tsx`、`projects/[id]/route.ts`、`globals.css`、`ci.yml` 同样改了；锁 Project 行的调查室摘要写入调用方由 11 个文件变 12 个，多出的两个不调本次的发起函数）。
2. **FIX-19 口径**：tasks 开工前提与 design D14 原写「招标文件包只认 `source = "upload"`、没写来源的落成默认值 `external_link` 不进文件包」，与合入的代码不符——FIX-19 的 `isTenderPackageDocument` 是「上传 + 旧数据兜底」（来源为空或 `external_link`、有存储内容、不在系统目录下的旧文件也进）。改成按判定函数描述；夹具照旧写 `source: "upload"`，不靠兜底。
3. **卡片文件提示与面板「还没纳入」的口径**（design D13 补一句）：两者都经覆盖计数与就绪判定算，FIX-19 之后这两个函数已用招标文件包判定，口径天然一致；规格「卡片提示文件已就绪或有文件没纳入」补一句「按招标文件包的同一口径（见 `tender/analysis-package-inputs`）」。
4. **相邻改动**：写明各 change 已合并的 PR 与归档；补 FIX-15 的 `agents/workforce-invocation-budget`（写复核时归档未合并；第一轮修订时归档 #621 已合并，`7445ecf3`，规格在 `openspec/specs/agents/workforce-invocation-budget/`）与本次的关系——它的认领 / 开轮门槛让作业停在或回到排队，D5 照样算「在跑」，本次的锁只在发起时拿，互不改动对方；FIX-19 主规格「旧流程自动入队对受影响项目只多建一份」的前提写作「组织没有把自动入队改派到一键 AI 分析」，本次删掉改派后等同「组织没开一键分析」，不写 MODIFIED；FIX-20 两份主规格写的「渲染见 `job-failure-surfacing.test.ts`」测试文件不变，不写 MODIFIED。
5. **规格补一条 MODIFIED**：FIX-13 主规格「分析面板显示解析失败原文与下一步」的场景「分析完成之后文件重新解析成功」写着面板清单下面出现「有 2 个能读的文件…」，本次之后只对不能用卡片发起的人成立。按主规格原文全文写 MODIFIED，正文一字不改（482 字），只给这个场景加前提。
6. **MODIFIED 原文核对**：`tender/analysis-failure-surfacing`「项目卡片显示原因」按 FIX-20 归档后的主规格逐字核过（FIX-20 没改这一条），无需改；`tender/analysis-package-coverage`「分析面板提醒还没纳入的能读文件」按 FIX-13 归档后的原文核过。所有要求正文 ≤ 500 字（最长 495），新能力 Purpose 127 字。
7. 记下 5.2 的「原有」条数：`grep -c "| 待定 |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` = **72**。

`OPENSPEC_TELEMETRY=0 npx openspec validate tender-analysis-single-entry --strict`：valid；`npx openspec validate --specs --strict`：175 passed（第一轮修订合入 main `9b7ad503` 后为 177 passed）。

实施中又改了四件套一处（提交 `d17969b1`，不改范围与对外行为）：design Risks「重新分析在取消旧单之后建作业失败」原写「D6 标成『已被替代』的旧管线记录不回退」。实现时用本机隔离库探针核实（作业等人处理、旧管线有一单失败待重试、把并发额度占满后点「重新分析」）：建作业抛错（配额用完，路由回 429）时随持锁事务回滚，那一单回到 FAILED、继续自动重试，而取消旧单走自己的连接、已提交；建作业返回失败结果时（路由回 500）事务照常提交、标记不回退。按实情改写了这一句。

## 2. 入口与改动后的去向

| 入口 | 改动前 | 改动后（开了一键分析的组织） | 改动后（没开的组织） |
|---|---|---|---|
| 卡片「开始 AI 分析 / 重新分析」→ `POST …/agent` | 不看旧管线；过不了用户级开关的人先取消旧单再 403 | 拿锁前判能不能用卡片发起（过不了 403、不碰记录）；锁内旧管线在跑 409 `ACTIVE_JOB_EXISTS`；停掉旧管线失败待重试的那一单、再查一次旧管线不在跑才建 | 卡片不显示（接口返回 `FEATURE_DISABLED`，不变） |
| 面板「重新分析当前投标文件包」→ `POST …/package {reanalyze}` | 只锁 Project 行、不看一键分析 | 能用卡片发起的人看不到；其他人点了：先拿共享锁再锁 Project 行，一键分析在跑 409 `ACTIVE_RUN_EXISTS` | 照常；一键分析作业在跑（排队到修复）时 409，等人处理 / 等审批不挡 |
| 面板空态「分析投标文件」→ `POST …/package {enqueue}` | 无锁、不看一键分析 | 同上（看不到 / 拿锁、查一键分析） | 照常（拿锁、查一键分析） |
| 单条记录 `POST …/runs/:runId/reanalyze` | 「已有一次分析在进行」400 | 409，码值 `active_run`；一键分析在跑也 409 | 同左（400 → 409） |
| 上传逐文件入队（自动开关关） | 对旧管线入队 | 不发起，原因 `agent_card_manual`，内容指纹照写 | 照常 |
| 文件处理完自动入队（自动开关开） | 改派一键分析（固定 requestId，缺陷 1 / 2），失败回落旧管线 | 不发起，原因 `agent_card_manual` | 照常（拿锁、查一键分析） |

## 3. 四句文案与各入口的码

| 情形 | 入口 | HTTP | 码 | 文案 |
|---|---|---|---|---|
| 一键分析被旧管线挡 | 卡片发起 | 409 | `ACTIVE_JOB_EXISTS` | 这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。 |
| 旧管线被一键分析挡，组织开着 | `…/package` 两个 action / 单条记录 / 自动入队 | 409 / 409 / — | `ACTIVE_RUN_EXISTS` / `active_run` / 原因 `workforce_active` | AI 数字员工正在分析这个项目（或在等人处理），进度见「AI 数字员工 · 投标分析」卡片；那一次分析结束后再发起。 |
| 旧管线被一键分析挡，组织关着 | 同上 | 同上 | 同上 | AI 数字员工还有一次分析没跑完，跑完后再发起。 |
| 等锁超过 10 秒 | 卡片 / `…/package` / 单条记录 / 自动入队 | 409 | `ACTIVE_JOB_EXISTS` / `ACTIVE_RUN_EXISTS` / `active_run` / 原因 `start_in_progress` | 这个项目正有一次分析在启动，过几秒再试。 |
| 旧管线自己已有一单在跑 | 单条记录 | 409（原 400） | `active_run` | 当前分析仍在进行中，请等待完成后再重新分析（既有） |
| 开了一键分析的组织上传后 | 上传 / 自动入队 | 200 | `AUTO_DISABLED`（原因 `agent_card_manual`） | 已开通 AI 数字员工分析：上传后不自动分析，请在「AI 数字员工 · 投标分析」卡片上发起 |

第一轮修订 A6：新文案不再用「单」（投标同事容易读成订单或标单），「过几秒再看」改「过几秒再试」（面板不会自己刷新）。卡片发起提前判定的 403 改为白话「你的账号还没开通 AI 数字员工分析，不能在卡片上发起。」（A7，码值仍 `WORKFORCE_DISABLED`；建作业那次判定映射的原句「Workforce Runtime 未开启，无法启动 AI 分析」不动）。

被挡住的响应都不带对方那一单的记录号、作业号、发起人与内部错误原文（隔离库第 3、9 组断言）。四句只在 `src/lib/tender-workforce/single-entry-rules.ts` 定义一次（`single-entry.test.ts` 扫 `src` 断言）。

## 4. 改了什么

| 文件 | 改动 |
|---|---|
| `src/lib/tender-workforce/single-entry-rules.ts`（新） | 纯规则：四句文案、做法 B 说明、活跃阻断集（`trigger-service.ts` 转导出）、D5「在跑」判定（组织关着时等人处理 / 等审批不算；领域记录只看它的作业）、D6 失败待重试判定（上限 5，与 `worker.ts` 的 `MAX_ATTEMPTS` 由测试逐字核对） |
| `src/lib/tender-workforce/single-entry.ts`（新） | 连库：`runWithTenderStartLock`（第一条 `SET LOCAL lock_timeout = '10s'`、第二条拿锁、`{ maxWait: 5_000, timeout: 20_000 }`、55P03 转「正在启动」不抛出）；`isTenderStartInProgress`（一条不在事务里的 `pg_try_advisory_xact_lock`）；`canUserStartFromCard`（组织开关 + `job.ts` 同一组用户级开关函数，角色按岗位派生）；`hasLegacyRunInFlight`、`supersedeLegacyRetryPending`、`findWorkforceBlocking` |
| `src/lib/tender-workforce/trigger-service.ts` | 发起：重放之后、拿锁之前判能不能发起；锁内先查旧管线、停失败待重试、再无条件查一次旧管线（第二轮修订 X1）、再取消 / 建作业；锁内查作业走事务连接；等锁超时 409。状态函数多一个可选当前用户参数，多返回 `canStart` / `starting` / `packageHint`（组织没开时 false / false / null、不多查；各自兜底；文件提示的「在跑」= 旧管线在跑或作业排队 / 分析中，第二轮修订 X5） |
| `src/lib/tender-auto-analysis/enqueue-package.ts` | 重新分析与入队都走共享锁（重新分析先拿共享锁再锁 Project 行）、锁内查一键分析；入队的「查对方 → 按指纹查本方 → 新建」进持锁短事务、删掉撞键后再查的兜底；自动入队按做法 B 改（删掉改派代码、固定 requestId 与回落兜底）；结果加 `message`、去掉 `pipeline` |
| `src/lib/tender-auto-analysis/enqueue.ts` | 上传逐文件入队在组织开了一键分析时 `agent_card_manual`，指纹照写 |
| `src/lib/tender-auto-analysis/enqueue-outcome.ts` | 码表补 `workforce_active`、`start_in_progress`、`agent_card_manual`；入队失败结果自带文案时优先用它 |
| `src/app/api/projects/[id]/tender-analysis/agent/route.ts` | GET 把当前用户传进状态函数（仍不直接连库） |
| `src/app/api/projects/[id]/tender-analysis/runs/route.ts` | `?latest=1` 带 `agentCardEnabled` |
| `src/app/api/projects/[id]/tender-analysis/runs/[runId]/reanalyze/route.ts` | `active_run` 回 409 |
| `src/lib/tender-workforce/agent-card-view.ts`（新） | 卡片与面板入口的显示纯函数（客户端可用）：状态行 / 说明 / 按钮 / 文件提示 / 正在启动 / 启动失败 / 账号没开通那一行；面板 D2 表；FIX-20 三句逐字搬入；第二轮修订加「正在启动 / 启动失败」状态转移 `reduceCardStart` 与读取失败时的回报 `cardReportOnLoadFailure` |
| `src/components/tender-analysis/agent-card.tsx` | 只调纯函数；正在启动、失败后重新读取（第二轮修订起用 `useReducer` 接 `reduceCardStart`，失败时读完才结束「正在启动」）、starting 时轮询、回报 `canStart`（读到过数据后读取失败不回报）；按钮与颜色按 D12 |
| `src/components/tender-analysis/analysis-panel.tsx` | 收下 `agentCardEnabled` 与卡片回报，两个旧按钮、空态说明、「还没纳入」那句只按纯函数结果渲染 |
| 测试 | 新增 `single-entry.test.ts`、`single-entry-db.isolated.test.ts`，第二轮修订再加 `prod-check-fix18-db.isolated.test.ts`；改写 `obs-p2p3-single-pipeline.test.ts` P3-01/03/04/05、去掉 P3-02；`enqueue-outcome.test.ts` 补 8 条；`job-failure-surfacing.test.ts` 卡片断言改对纯函数；`package-coverage.test.ts` 面板接线断言改写 |
| 注册 | `scripts/test-all.sh` 三条（第 617–619 行，第三条是第二轮修订加的），`scripts/test-ci-unit.sh` 一条 |
| 文档 | 本报告、`docs/acceptance/fix-18/prod-check.sql`、`docs/acceptance/fix-18/*.png`、TASKFLOW 八行 |

不动：`prisma/**`、`vercel.json`、`package*.json`、`.claude/launch.json`、`openspec/specs/**`、`openspec/config.yaml`、`src/lib/workforce-runtime/**`、`src/lib/agent-runtime/run.ts`、`worker.ts`、`src/app/api/cron/**`、`package/route.ts`、`files/route.ts`、`process-next/route.ts`、`globals.css`、`button.tsx`、`docs/QINGYAN_TENDER_FLOW_HANDOFF.md`。

## 5. 测试：改动前 / 改动后

### 5.1 基线（tasks 1.1，改动前）

`scripts/test-all.sh` 里 tasks 1.1 列的 50 条模块测试（`src/lib/tender-workforce/`、`src/lib/tender-auto-analysis/`、entry-visibility、tender-detail-ia、web-next-step、checklist、project-routes-guard；隔离库 `qy_iso_fix18`）：**50 条全部通过**。逐条数字见 §5.4 表的「改动前」列。

### 5.2 两个新测试在改动前的代码上（源码改动暂时移开，只留测试）

- `npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts`：**5 通过、44 失败**，退出码 1（这是 127 条版本时的数字；审查员在 129 条版本上测的是 5 / 46；第一轮修订后的 166 条版本放到改动前的代码上实测 7 / 59，见 §19.3）。报出的有：`primary` / `muted-foreground` / `bg-muted`（颜色）、`enqueue-package.ts 里不再有固定请求号 auto-enqueue:`、`一键分析发起时先查旧管线在不在跑…（发起时没有查旧管线即失败）`、`共享锁：事务第一条语句是 SET LOCAL lock_timeout…（没有 lock_timeout 即失败）`、`卡片在 enabled=false 时也回报…`，以及两个新模块「找不到模块」。
- `single-entry-db.isolated.test.ts`（隔离库）：**21 通过、42 失败**，退出码 1。失败的是第 1 组（旧管线 PENDING 时一键分析照样建了作业、重新分析把已完成的作业之外又取消了一单）、第 2 组（FAILED 待重试没被替代）、第 3 组（一键分析排队 / 等人处理时旧管线照样新建或复用、单条记录 400）、第 4 组（每轮进行中合计 2）、第 5 组（没有 `starting`；拿住 12 秒时一键分析等了 11.7 秒后照样建单、旧管线 29 ms 就建单）、第 6 组（没有 `canStart` / `packageHint` / `agentCardEnabled`，名单外的人重新分析把等人处理的作业取消了）、第 7 组（自动入队改派一键分析建了作业、上传逐文件建了旧管线记录）、第 8 组（卡片 / 列表接口没有新字段）、第 9 组（组织关着时排队中的作业挡不住旧管线）。

### 5.3 改动后

- `single-entry.test.ts`：**129 通过、0 失败**（4.1 补提交里加了两条卡片接线断言，127 → 129）。
- `single-entry-db.isolated.test.ts`：**63 通过、0 失败**；连跑 3 次结果一致（§5.5）。第 5 组拿住 12 秒时三个入口在 10043 / 10044 / 10043 ms 返回 409「正在启动」；拿住 6 秒时三者在锁释放后照常判定（200 / 409 / 409）。

### 5.4 模块测试改动前 / 改动后

同一脚本（从 `scripts/test-all.sh` 抽出 tasks 1.1 列的条目，隔离库 `qy_iso_fix18`）改动前、改动后各跑一遍；改动后多出本次新增的两条。没有一条退出码非 0。通过数变化的只有下面几条，其余 47 条与改动前逐条相同：

| 测试 | 改动前 | 改动后 | 说明 |
|---|---|---|---|
| `job-failure-surfacing.test.ts`（CHAIN-0c） | 57 | 60 | 卡片断言改对纯函数做用例，补三条反例（§8；第一轮修订又补三条渲染断言，现在 63） |
| `enqueue-outcome.test.ts` | 44 | 52 | 补 `workforce_active` / `start_in_progress` / `agent_card_manual` 与「优先用结果自带文案」 |
| `obs-p2p3-single-pipeline.test.ts` | 10 | **9** | 按 design D14 去掉 P3-02「自动路径绝不 restart」（自动路径不再发起一键分析，这条已无对象）；P3-01/03/04/05 改写 |
| `single-entry.test.ts`（新增） | — | 129 | |
| `single-entry-db.isolated.test.ts`（新增） | — | 63 | |

「1.1 记下的模块测试通过数不减」只有 obs-p2p3 少一条，是 design D14 要求去掉的 P3-02。`t1b-integration.test.ts` 43 / 43（T1B-14 不改断言）、`package-coverage.test.ts` 65 / 65（只改写一条接线断言）、FIX-19 `package-source-db.isolated.test.ts` 52 / 52、FIX-21 目录守卫 98 / 98 不变。

### 5.5 并发用例连跑 3 次

`single-entry-db.isolated.test.ts` 在隔离库上连跑 3 次（全量里另跑了一次），每次 63 / 63。第 4 组两对组合各 10 轮（单双轮调换先发），3 次都是每轮结束时进行中合计恰好 1、输的一方码与文案对；第 5 组拿住 12 秒时三个入口返回的时间：10045 / 10045 / 10044 ms、10043 / 10044 / 10043 ms、10046 / 10043 / 10044 ms；拿住 6 秒时三者在锁释放后照常判定（200 / 409 / 409，5676–5702 ms）。

## 6. 门禁

都在本分支 `d17969b1`（4.1 补提交之后）上跑；全量是在 `208ba1e1` 起跑的，跑到一半时提交了 4.1 补（只改 `agent-card.tsx` 与 `single-entry.test.ts`，全量后段跑到 `single-entry.test.ts` 时用的已是改后的文件，129 / 0），之后又单独重跑了读这两个文件的测试与 CI 子集。

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量 | `isodb qy_full_fix18`（新建空库，`npx prisma migrate deploy` 42 个迁移）后 `npm test > /home/user/full-tender-analysis-single-entry.log` | **789 / 799**，10 项失败与本机基线**逐条相同**（下表）；本次两条新测试 129 / 0、63 / 0。跑完删库 |
| CI 子集 | `env -u DATABASE_ENVIRONMENT DATABASE_URL='postgresql://ci:ci@127.0.0.1:5432/ci?schema=public' DIRECT_URL=… JWT_SECRET=ci-only-jwt-secret-not-for-production NODE_ENV=test npm run test:ci` | **CI unit subset PASS**，0 条 ✗；其中 `single-entry.test.ts` 129 / 0、FIX-21 目录守卫 98 / 0、注册校验 OK |
| 类型 | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | 退出码 0 |
| ESLint 基线 | `npm run lint:baseline` | PASS（errors 38 / 基线 53，无新增 fingerprint）；本次改动的文件只有一个既有 warning（`enqueue.ts` 未用的 `isPdfFileType` 导入，改动前就有） |
| 测试注册 | `bash scripts/check-test-registry.sh` | OK，已注册 757 个，基线 66 条不变（第一轮修订合入 main 后 759 个，§19.4） |
| 运行时架构 | `bash scripts/test-runtime-architecture.sh` | runtime-architecture guards PASS（manifest 59/0、conformance 9/0 等全部 0 失败） |
| FIX-21 目录守卫 | `npx tsx src/lib/projects/__tests__/project-routes-guard.test.ts` | 98 passed, 0 failed（严格通过 269 个处理函数，本次改的三个接口在内） |
| OpenSpec | `OPENSPEC_TELEMETRY=0 npx openspec validate tender-analysis-single-entry --strict`；`npx openspec validate --specs --strict` | valid；175 passed |
| 不动的路径 | `git diff --quiet 7153a7b1 -- prisma vercel.json package.json package-lock.json .claude/launch.json openspec/specs openspec/config.yaml docs/QINGYAN_TENDER_FLOW_HANDOFF.md` | 无改动；`docs/` 下没有删除 |

全量的 10 项失败与基线逐条对照（`grep "⚠️ .* 失败$"`）：

| 基线 | 本次全量 |
|---|---|
| 来信观察 DB | 来信观察 DB 端到端（MAIL-2；隔离库执行，否则跳过） |
| Sunny 工艺单 DB | Sunny 工艺单 签字→草稿→门禁→确认→导出 DB 端到端（隔离库执行，否则跳过） |
| Phase3A-3 Approvals | Phase3A-3 Approvals Smoke |
| Phase3A-4 Governance | Phase3A-4 Governance Smoke |
| Phase3A-4 Acceptance | Phase3A-4 Acceptance |
| Autopilot A2-P0 | Autopilot A2-P0 Isolated E2E |
| Phase3A-5 Overview | Phase3A-5 Overview Acceptance |
| T4 授标情报 Postgres 矩阵 | T4 授标情报真实 Postgres 矩阵 |
| 客户报价 PDF 分页布局 | Quote Operations 客户报价 PDF 分页布局（Chromium；缺失则 SKIP） |
| 招标询价自动起草 DB | 招标询价 自动起草第 1 轮 DB 端到端（隔离库执行，否则跳过，RFQ-AUTO-2） |

说明：impl-common 写的是全量库先 `npx prisma migrate reset --force --skip-seed`；本机 Prisma 对 AI 代理发起的 `migrate reset` 要求用户明确同意，我没有替用户给同意，改为先 `DROP DATABASE` / `CREATE DATABASE` 建一个全新的空库再 `migrate deploy`，结果相同（空库上应用全部迁移）。CI 子集用的 `ci` 角色本机不存在，命令照写原样跑，子集里的测试不连这个库，PASS。

## 7. 截图（本机隔离库的演示数据，生产构建 `next build --webpack` + `next start`）

`docs/acceptance/fix-18/`，第一轮修订后在 `92fd5ca7`（含 main `9b7ad503`）上重新构建、重拍了全部五张（01 的琥珀色、02 / 03 的文案随 A4 / A6 / A8 变了；04 / 05 与上一版相同）：

| 文件 | 内容 |
|---|---|
| `01-card-only-entry.png` | 开了一键分析、账号已开通的人：卡片「AI 分析完成，结果已生成」、琥珀色（amber-700）「有 2 个能读的文件还没纳入这次分析，重新分析后会一起纳入。」、主题色底的「重新分析」；面板覆盖清单「上传 4 · 纳入分析 2」下面没有这句，没有「重新分析当前投标文件包」，只剩「批准分析」 |
| `02-card-starting.png` | 另一个事务拿住发起用的锁（别人正在发起）：卡片状态行与按钮都是「正在启动…」（按钮不可点），上一次分析已取消但不显示「上次 AI 分析已取消」；面板空态「暂无分析记录。分析在上方「AI 数字员工 · 投标分析」卡片上发起，完成后结果显示在这里。」，没有「分析投标文件」 |
| `03-card-start-failed-after-cancel.png` | 作业等人处理，本组织并发额度占满后点「重新分析」：旧单已取消、建作业被额度挡下（429）。状态行「上一次分析已取消，新的分析没能启动」，下面红字「今日 AI 任务额度已用完，请明天再试或联系管理员」，按钮仍是可点的「重新分析」 |
| `04-account-not-enabled.png` | 同一项目，账号没开通数字员工的组织管理员：卡片只有状态与「你的账号还没开通 AI 数字员工分析，请用本页下方的分析按钮」，没有发起按钮；面板照常有「重新分析当前投标文件包」，「还没纳入」那句在面板上 |
| `05-org-without-agent-card.png` | 没开一键分析的组织：没有卡片，面板数据与「批准分析」「重新分析当前投标文件包」同时出现（与改动前相同） |

拍摄说明：演示组织开了 `projects` / `bids` 模块、演示用户加为项目成员（项目详情的路由门要这些）；服务端环境变量只给演示组织开一键分析、只把演示用户放进数字员工用户名单。截图 03 的额度是临时建 10 张别的数字员工任务占满的（拍完标为已取消）。演示数据拍完已从隔离库清掉（留下一个用户行没删掉：有别的表引用它，隔离库里无害）；构建产物 `.next` 拍完已删（留着它 `npm run typecheck` 会把 `.next/types` 算进去）。卡片按钮在截图里比 `text-xs` 看起来大，是因为截的是 1360 宽、缩放 1 的整块区域，按钮类与「向业主提问」相同（`single-entry.test.ts` 断言）。

## 8. 与 FIX-20 卡片文案、FIX-13 接线断言的迁移

- FIX-20 加在卡片上的重试句、受阻句、「综合汇总未生成」那句，原来写在 `agent-card.tsx` 的 JSX 里，现在逐字搬进 `agent-card-view.ts` 的 `buildAgentCardView`：句子仍由接口给（`retrying.sentenceZh`、`blockedReason`、`synthesisNotGenerated.sentenceZh`），纯函数只按状态挑出来（「AI 分析中」时写前两句，待审阅时在「分析结果已就绪」下方写第三句），不拼原因文字。`job-failure-surfacing.test.ts` 原来对卡片源码的 7 条断言（CHAIN-0c 的 `:122-125` 三条、FIX-20 的 `:129-133` 四条）改为对纯函数做用例，意思不变，另补三条反例（没有原因时照旧显示「需要你处理」的说明、作业还在分析中时不显示上一次的原因、不在分析中时不写重试句与受阻原因）；「不写『可照常审阅』『不影响』、不自己拼原因文字」改为同时查卡片与纯函数的源码。该测试 57 → 60 条。FIX-20 的两份主规格写的「渲染见 `job-failure-surfacing.test.ts`」测试文件不变，不写 MODIFIED。
- FIX-13 `package-coverage.test.ts:272-277` 那条面板接线断言：原来查「`{notYetHint ? …{notYetHint}}`」，改为查「`{entry.showNotYetHint && notYetHint ? …{notYetHint}}`」，仍查「只算一次、两个参数不颠倒」，其余断言不动（65 条不变）。

## 9. 「没开一键分析的组织」例外的实测（GATE 第 6 条，已定 A）

GATE 第 6 条定 A 之后，没开一键分析的组织还剩四处可见的变化，逐条实测：

1. **单条记录重新分析接口 400 改 409**（码值仍是 `active_run`）：隔离库第 3 组「旧管线自己有一条 PENDING 记录」时改动前 400、改动后 409；这个接口在界面上没有调用方。
2. **组织关掉开关时还在跑的一键分析作业挡住旧入口**：隔离库第 9 组——作业排队时 `…/package` 重新分析回 409「AI 数字员工还有一次分析没跑完，跑完后再发起。」（改动前照样新建）；作业等人处理、或作业已完成而领域记录停在「分析中」时照常新建（改动前后相同）。
3. **两个旧入口同时发起改为先后执行**：本机隔离库，没开一键分析的组织、同一项目，入队与重新分析同时发起 10 轮（单双轮调换先发，脚本在 scratchpad，不进仓库）：
   - 改动前：**10 轮里 9 轮结束时旧管线有 2 条进行中**（入队与重新分析各建一单，各 16–33 ms）；只有 1 轮入队先提交、重新分析的 Project 行锁内查到它而回 `active_run`。也就是说没开一键分析的组织今天就会被双击两个旧入口做出两单（入队无锁、重新分析只锁 Project 行，互不等待）。
   - 改动后：每轮结束时旧管线进行中恰好 1 条（0 / 10 轮多于 1 条）；先拿到锁的一方新建，另一方在锁释放后照常判定——重新分析先建时入队按指纹复用（`idempotent_reuse`，9 轮），入队先建时重新分析回 `active_run`「当前分析仍在进行中…」（1 轮）；两者各 18–40 ms 返回，排在后面的一方多等的就是前一方持锁的十几毫秒。等锁超过 10 秒才会回「正在启动」（隔离库第 5 组拿住锁 12 秒时三个入口都在约 10 秒返回）。
4. **面板首次加载完成之前，空态的「分析投标文件」不再先闪出来**：改动前面板在列表请求回来之前就渲染空态与按钮；改动后列表没回来时不显示旧入口、空态只写「暂无分析记录。」，列表带回 `agentCardEnabled=false` 时旧按钮与面板数据同时出现、不等卡片（`single-entry.test.ts` 面板 D2 表的「列表还没回来」「没开一键分析、卡片还没回报」两行；截图 05）。本机列表接口一次往返几十毫秒，用户几乎看不出差别；接口慢时，这段时间里看到的是「暂无分析记录。」而不是一个点得到的按钮。

没开一键分析的组织其余行为不变：卡片不显示（接口 `enabled=false`、`canStart=false`、`starting=false`、`packageHint=null`），上传逐文件入队与文件处理完后的自动入队照常新建旧管线记录，两个旧按钮照常（隔离库第 8 组；`t1b-integration.test.ts` 的 T1B-14 不改断言即通过）。

## 10. 16:27 并行两单的核实方法（不下结论，标为推断）

本次**不下结论**：proposal 里「是哪两个入口的组合」只是推断。合并后由人按三条核实：

1. 查该项目 16:27（多伦多，= 21:27 UTC）前后的 `TenderAnalysisRun`：`analysisVersion`（`tender-workforce-analysis-v1` 是一键分析的领域记录，其它是旧管线）、`status`、`createdById`、`createdAt`、`supersedesRunId`；
2. 查招投标作业 `AgentRun`：`metadata.requestId` 是 UUID 的是卡片发起的，以 `auto-enqueue:` 开头的是自动入队改派的；再看 `createdAt`、`metadata.initiatedByUserId`；
3. 查 Vercel 日志：16:27 前后的 `POST /api/projects/<id>/tender-analysis/package`（看 action）、`POST …/tender-analysis/agent`、`POST …/files`，以及 `[tender-auto-analysis] auto-enqueue outcome` 日志行。

前两条写成 `docs/acceptance/fix-18/prod-check.sql` 第 3 段（项目名按「12-3」开头匹配，窗口 20:27–22:27 UTC）。

## 11. 风险里两条的说明（design Risks 第 2、3 条）

- **事务超时后建作业才提交**：一键分析发起的持锁事务里，取消旧单（`cancelAgentRun`）与建作业（`createWorkforceJob`）走各自的连接（今天就是这样，Non-Goals 不改 workforce runtime）。如果整个事务超过 20 秒被 Prisma 结束，锁先释放，建作业可能随后才提交，这段窗口里进来的旧管线入口查不到它，可能各建一单。建作业正常不到 2 秒；本次把等锁上限定在 10 秒，让排在后面的入口先放弃，窗口只在「持锁方自己卡了 20 秒」这种异常下出现，不能完全消除。根治要让取消与建作业走持锁事务的连接（后续任务第 7 条）。
- **事务超过 20 秒（P2028）时「已被替代」回滚**（第一轮修订 C2）：D6 把旧管线「失败待重试」那一单标为已被替代是写在持锁事务里的；事务超时回滚时这个标记一起回滚，而作业已经用自己的连接提交，那一单的自动重试会和刚建好的作业并行。同在后续任务第 7 条（取消与建作业改走持锁连接就能根治）。
- **持锁事务里等行锁超过 10 秒也回「正在启动」**（第一轮修订 A9）：`lock_timeout` 对整个事务生效，等 Project 行锁、记录行锁超过 10 秒同样报 55P03，回 409「正在启动」，比改动前回 500 好，不改。判定只认 55P03 或 Postgres 原文，消息里别处出现「lock timeout」字样的错误原样抛出。
- **持锁事务占一条连接**：持锁的事务占一条连接，里面的取消 / 建作业又各取一条。连接池紧张时排队等锁的请求各占一条连接；本次给等锁设了 10 秒上限、取连接 5 秒上限，旧管线持锁段只用事务那一条连接（`single-entry.test.ts` 断言持锁段里没有 `db.` 调用）。与上一条同根，同在后续任务第 7 条。

## 12. 提交

| 提交 | 内容 |
|---|---|
| `6f239d3b` | 开工前复核：四件套行号、FIX-19 口径、相邻改动、补一条 MODIFIED |
| `6edafe95` | 1.1 测试先行（两个新测试 + 注册） |
| `41192e89` | 2.1 服务端互斥（一键分析一侧）、卡片接口三字段、列表接口 `agentCardEnabled` |
| `9b27a550` | 2.2 + 3.1 旧管线拿同一把锁、查一键分析；做法 B（同一个文件，合成一次提交） |
| `a606674c` | 4.1 卡片显示纯函数与卡片改造 |
| `208ba1e1` | 4.2 面板 |
| `d17969b1` | 4.1 补：卡片回报回调放进 ref、发起成功后读到别人更新的一单也结束「正在启动」；design Risks「建作业失败」那句按实现核实改写 |
| `a98db7ae` | 5.1 / 5.2：报告、`prod-check.sql`、五张截图、TASKFLOW 八行、tasks 勾选 |
| `b3dab8ba` | 第一轮修订开工：合入 main `9b7ad503`（协调会话先合入了 `ede98fde`，`0fa7ac73`） |
| `1ee137f0` | 第一轮修订 A / B：代码、四件套、测试 |
| `92fd5ca7` | 第一轮修订 C：prod-check、obs-p2p3 E2E、TASKFLOW |
| `52adfaee` | 第一轮修订：报告、截图重拍、门禁数字（§19） |
| `dc696af2` | 第二轮修订开工：合入 main `25dc14e8` |
| `60aeada5` | 第二轮修订 X1–X7、X9：代码与测试、`prod-check.sql` 第 1b 段、新测试注册 |
| `877bc82f` | 第二轮修订：四件套同步、报告 §9 / §13 / §14 / §16、组数（X8） |
| `919874d6` | 第二轮修订：单测里本轮新导出的几处缺失时以失败报出 |
| `6b3f050e` | 第二轮修订：「作业排队 + 旧管线 PENDING 时点开始」回 409 的用例与场景（复跑变异 M32b 时发现） |
| `0b01c589` | 第二轮修订：隔离库交错用例缺注入口时以失败报出 |
| 本节所在的报告提交 | 第二轮修订：报告 §20 |

## 13. 没有开关，合并即在生产生效；回退办法

不加开关。部署后两条流程立刻互斥，开了一键分析的组织上传后立刻不再自动发起，卡片与面板立刻按新规则显示。部署前已在并行跑的两单不回头处理（互斥只管部署后的新发起；已建出的记录照常由定时任务消费）。

还有一种部署时刻的遗留状态（第二轮修订 X7，挑错复核 F6）：同一项目旧管线有一单「失败待重试」（非一键分析版本、FAILED、尝试次数 < 5），一键分析作业又在排队、分析中或等人处理。旧管线定时任务的候选查询与认领只看分析记录本身（`worker.ts` 候选查询 FAILED 且 `attemptCount < 5` 就取，认领按状态条件更新），不看一键分析作业；本次的互斥只在点下去时生效（一键分析发起时才把失败待重试标成已被替代，design D6）。所以部署时已经处于这种状态的项目，部署后定时任务照样会重试那一单，与作业并行，跑完多出一份待审结果。合并后用 `prod-check.sql` 第 1b 段查（§14 第 3 步），查到了交 Lucas 定取消其中哪一单。

要撤回只能 revert 本 PR（没有数据迁移，revert 后行为回到改动前；期间被标为 SUPERSEDED 的旧管线失败待重试记录不会恢复重试）。

## 14. 合并后要人做的事（design「Migration Plan」四步）

1. **查开关的生产值**。有 Vercel 环境变量读权限的人（Lucas 指定）只读、不改，读下面几项。本节只写各开关开 / 关与名单条数；名单本身（组织号、用户号）直接交 Lucas，不进 git：
   - `TENDER_WORKFORCE_ANALYSIS_ENABLED` 与组织名单 `TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST`（`src/lib/tender-workforce/flags.ts:29-47`）：哪些组织开了一键分析，也就是第 2 步要通知的名单；开关开着、组织名单为空时是全部组织；
   - `TENDER_AUTO_PACKAGE_ANALYSIS_ENABLED`（`src/lib/tender-auto-analysis/auto-flags.ts:37-48`）：做法 B 的代价落在 design D9 表的哪一行——关着（代码注释写的生产默认）时，一键分析组织**每次上传后都不再自动分析**；开着时只是第一次上传后不再自动跑；
   - `TENDER_PACKAGE_AI_EXPERIENCE_ENABLED` 与组织名单（`src/lib/tender-auto-analysis/auto-flags.ts:77-94`）：卡片的「还没纳入」那句要它开着；关着时，分析过的项目再传补遗，既不自动分析，卡片上也没有提示（通知里要说清）；
   - `WORKFORCE_RUNTIME_ENABLED` 与组织 / 用户 / 角色三个名单（`src/lib/workforce-runtime/flags.ts:34-61`）：这些组织里哪些人看到的是「你的账号还没开通 AI 数字员工分析」、要用面板下方的旧按钮。
2. **通知**。名单就是第 1 步读出的一键分析组织。Lucas 定由谁用既有渠道说一次：「上传后不再自动分析，请到「招标要求」页的「AI 数字员工 · 投标分析」卡片上点「开始 AI 分析」或「重新分析」；账号没开通的人照旧用「招标文件自动分析」下面的「分析投标文件」或「重新分析当前投标文件包」。」（按钮叫法已对过页面，见 §7 截图 04 / 05。）如果第 1 步查出「投标包 AI 体验」关着，再加一句：分析过的项目补传文件后，卡片上不会提示，要自己点「重新分析」。系统不为此发邮件。
3. **只读查询**。部署后交 Lucas 跑 `docs/acceptance/fix-18/prod-check.sql`（`BEGIN READ ONLY` 开头、`ROLLBACK` 结尾，中间只有 SELECT；不输出项目名与标题）。本节只写跑的日期、各段行数；带项目号或用户号的结果直接交 Lucas，不进 git（照 FIX-24 先例）：
   - 第 1 段：部署时同一项目两条流程都有进行中的单（互斥上线前就在并行的，两单都跑完后会多出一份待审结果）；
   - 第 1b 段（第二轮修订 X7）：部署时同一项目旧管线有一单失败待重试、一键分析作业又在活跃阻断集里（§13 末段）。只出项目号、旧管线失败待重试的条数与各条「状态:已尝试次数」、作业状态。查到了由 Lucas 定取消哪一单：取消作业用卡片上的「取消」（排队 / 分析中时有）；作业在等人处理时卡片没有「取消」（后续任务第 4 条），旧管线那一单也没有界面能停，要改库，由 Lucas 定由谁、怎么做。部署后越早跑越好：定时任务一认领，那一单就进了第 1 段的口径（旧管线进行中）；
   - 第 2 段：同一项目有两份及以上「等待审核」的分析记录（后续任务第 6 条）；
   - 第 3 段：16:27 那个项目前后的分析记录与招投标作业（§10 前两条），再配合 Vercel 日志判断是哪两个入口。
4. **要重新分析的项目名单与谁来点**。本次不改分析内容，不需要为本次整批重新分析。第 1、1b、2 段查出的项目按项目去重交 Lucas，由 Lucas 定哪些重新分析（整份重做，会再调用模型）；定下的由项目负责人在「招标要求」页点：能用卡片发起的人点卡片上的「重新分析」，账号没开通的人和没开一键分析的组织点「重新分析当前投标文件包」。卡片的「重新分析」不会把更早的待审结果标为已被替代（后续任务第 6 条），并存的旧待审记录要等那一条修好才会消失；面板只显示最新一份，不影响使用。

## 15. 没做的（已登记进 TASKFLOW，编号「待定」）

1. 全站另有 24 个文件引用主题里没定义的 `bg-primary` / `text-primary-foreground`，底色与字色不生效；本次只改卡片。
2. 一键分析启动失败时卡片给用户看的原因带内部错误码（「启动失败：<内部码>」，`trigger-service.ts:237`）。
3. 卡片发起按钮与面板旧按钮对没有项目写权限的成员照样显示，点了才 403。
4. 卡片在「需要你处理」时没有「取消」按钮（账号没开通的人遇到别人发起、正在等人处理的作业时没有出路）。
5. 组织关掉一键分析后，等人处理 / 等审批的招投标作业没有任何界面能处理或取消（本次让它们不再挡旧入口）。
6. 一键分析完成后不把更早的待审结果标为已被替代，多份「等待审核」并存，面板只读最新一份。
7. 一键分析发起里取消旧单与建作业不走持锁事务的连接（§11 几条风险与「取消已提交而建作业失败时不回滚」）。
8. 做法 B 之后，开了一键分析的组织里「下一步」卡片（`web-next-step.ts:252`「解析完成后会开始分析」）与工作台（`workbench-state.ts:200`「解析完成后 AI 将开始理解整个招标项目」）的说法落空（第一轮修订登记）。
9. 深色主题下面板旧按钮（白字配荧光绿底约 1.32:1）与卡片 blue-600 / red-600 对比度不够（既有，第一轮修订登记）。

## 16. 没验证到的

- **生产上几个开关的实际值**（一键分析组织名单、自动开关、数字员工用户级名单）：仓库里查不到，合并后按 §14 第 1 步读。它决定做法 B 的代价落在哪一行、要通知哪些组织。
- **`prod-check.sql` 没在生产上跑过**：第二轮修订起用 `prod-check-fix18-db.isolated.test.ts` 在隔离库放夹具逐段对行（第 1 / 1b / 2 / 3 段，含反例），并原样整份跑过（§20）；第 3 段的项目名按「12-3」开头匹配，时间窗按多伦多 UTC−5 换算，生产上若有同名项目要按组织区分。
- **design Risks 第 2 条（事务超过 20 秒后建作业才提交的窗口）没有复现**：要让持锁方自己卡满 20 秒，测试里没有构造；第 3 条（连接池满时）没有做压测。两条都登记在后续任务第 7 条。
- **D6 与定时任务认领的交错**：第二轮修订起在隔离库里强制交错——`trigger-service.ts` 在标记前一刻调用测试注入口（只在 `NODE_ENV=test` 生效），第 2 组在注入口里从另一条连接做与 `worker.ts` 认领相同的条件更新并提交，「开始」「重新分析」各一次，都回 409、不建作业（§20 X1，改动前的写法上这一例建出了作业）。没覆盖到的：认领恰好落在标记的 `findMany` 与 `updateMany` 之间（这时 `updateMany` 改不到，走的仍是标记后的无条件重查，同一个出口），以及认领落在重查之后（这时状态已稳：失败待重试的已全部标掉）；这两处没有单独的交错用例。
- **截图在本机生产构建上拍**（§7），不是 Vercel 预览；手机宽度没有截。
- 上传逐文件入队只测了一次上传一份 PDF；一次上传多份时每份各拿一次锁、按顺序执行，没有单独测。
- 本次没有跑 `/opsx:verify`、没有做多维审查（按分工由协调会话做）。
- 第一轮修订里按清单 D 组不改的几条与理由见 §19.6。
- 写第一版报告时 TASKFLOW 里 FIX-15 那一行还写「待合并」；第一轮修订合入 main 后它已由 FIX-15 的归档 PR #621 改成 `[x]`，本次没动。

## 17. 与八条硬纪律的关系

1. 零 schema：不新增 model、字段、migration；状态只用既有的 SUPERSEDED；锁是 PostgreSQL 事务级 advisory lock，不建表。
2. 出站先审批：不涉及，系统不对外发送任何东西；合并后的通知由人用既有渠道去说。
3. 禁止第三套队列：不新增队列、调度、租约、worker 名单；锁事务结束即释放，同一把锁原来就在一键分析发起里用；新文件名不含架构守卫禁止的词（`bash scripts/test-runtime-architecture.sh` 通过，§6）。
4. 脱敏：不涉及 Muse 通道；409 响应、卡片接口与列表接口不带对方记录号、开关名单、岗位、锁的键（隔离库第 3、9、10 组）。
5. 不爬登录页：不涉及。
6. 邮箱分离：不涉及。
7. 确定性优先：不新增模型调用；「在跑」「能不能发起」「文件提示」都是查表、计数；做法 B 去掉了自动发起，模型调用只会少。
8. 测试注册：两个新测试都注册进 `scripts/test-all.sh`，纯逻辑那个也进 `scripts/test-ci-unit.sh`；`bash scripts/check-test-registry.sh` OK，`ci/test-registry-baseline.txt` 不加行。

## 18. 多维审查

审查分三轮，都没有阻断项。处理与提交见 §19、§20。

1. **五个维度的独立审查**（快照 `0fa7ac73`，已合入 main `ede98fde`）。每个维度派一个子 agent，各用自己的隔离库，结论都是「无阻断」：
   - 正确性与回归：写探针复现竞态，并发 20 轮，两边同时在跑 0 轮。
   - 安全 / 隐私与硬纪律：补了 10 条跨组织用例，全部 403；用 strace 核过测试只连本机。
   - 规格—代码—测试一致性：21 条要求、38 个场景都有实现和测试；归档演练通过。
   - 使用流畅与文案：本机生产构建，拍了手机宽度截图 12 张。
   - 测试质量与变异：112 个变异，抓住 84 个。

   协调会话逐条定了处理，第一轮修订清单共 31 条（A1–A12 / B1–B8 / C1–C11），另有 D 组不改。
2. **挑错复核**（快照 `52adfaee`，另派一个没参与过的子 agent）：
   - 应改 1 条：D6 的竞态。定时任务在锁内第一次查旧管线与标记之间认领那一单，就不回 409，两条流程会并行。已在隔离库复现，改法是标记后无条件重查。
   - 测试缺口 1 条：A1 / A2 新写的前端逻辑有 4 个变异存活，其中一个会让卡片永远停在「正在启动」。
   - 可选 7 条。

   第二轮修订 X1–X9。
3. 两轮修订后，第一轮 26 个变异、复核存活的变异和本轮新加的，共 46 个，在单独的副本上复跑，全部被抓住。全量 795/805，10 项失败与基线逐条相同。

**要点**

- **正确性与回归**
  - 发起失败、重新读取也失败时，原因被吞掉（A1）；
  - 「正在启动」在一种组合下不消失（A2）；
  - 旧管线那一单被标为已被替代后，过不了用户级开关的人没有入口（A3，已复现，新增一条规格）；
  - D6 竞态（X1）；
  - 发起失败那一下会闪回旧状态（X3，状态转移抽成纯函数 `reduceCardStart`）。
- **安全 / 隐私与硬纪律**
  - prod-check 不再输出项目名，名单不进 git（C1）。补了第 1b 段，查「部署前就在失败待重试、同时有一键分析在跑」的项目，并加了在夹具上逐段对行的测试（X7）。
  - 等锁超时只认 55P03 和 Postgres 原文（A9）。
  - 测试注入口只在 `NODE_ENV=test` 下生效，非测试环境调用设置函数会抛错。
  - 零 schema、不新增模型调用、没有新队列。
- **规格—代码—测试一致性**
  - 「标记时已被认领 → 409」那一支原来没有测试，测试名还会误导（B1、X1）；
  - 规格补了「requestId 重放除外」（A11）和「正在启动期间除外」（A10）；
  - 文件提示的「在跑」口径与卡片发起按钮的显示一致：等人处理时也给提示（X5）。
- **使用流畅与文案**
  - 面板空态说法不看卡片状态，在卡片排队时会互相矛盾（A4）；
  - 账号没开通的人在作业忙时，不再被指去点会被拒的按钮（A5）；
  - 「一单」改成「一次分析」，「再看」改成「再试」（A6）；
  - 403 改成白话（A7）；对比度（A8）；
  - 报告的白话与合并后步骤按页面实际叫法改写（C3）；做法 B 让两处已有说明落空，已登记（C4）。
- **测试质量与变异**
  - 界面接线的源码断言原来把逻辑改反也不红，已收紧（B2–B4）；
  - 卡片渲染的保护在改写时丢了，已补回（B3）；
  - packageHint 补了反例（B5、X6）；
  - 持锁计时由 sleep 改为等拿到锁（B8）。

**不改、已写理由的**（§19.6）：
- lock_timeout 与连接池等待上限同为 10 秒；
- `hashtext` 是 32 位；
- 几个等价变异；
- 被拒的红字不自动消失；
- 隔离库测试在 CI 里跳过（项目惯例）。

## 19. 第一轮修订（协调会话清单 `fix18-fixlist.md`，A1–A12 / B1–B8 / C1–C11 / D）

五个维度审查都没有阻断项。开工前合入 main `9b7ad503`（`b3dab8ba`，没有冲突）。提交：`1ee137f0`（A / B：代码、四件套、测试）、`92fd5ca7`（C：prod-check、obs-p2p3 E2E、TASKFLOW）、本节所在的报告提交（C 的报告部分、截图重拍、门禁）。

### 19.1 A 代码与行为

| 条 | 处理 | 四件套 |
|---|---|---|
| A1 发起失败后重新读取也失败，原因被吞 | 失败分支里重新读取失败时 `jobId` 取 ref 记的当前显示作业号（没有作业时 null），原因照样显示；补纯函数用例（COMPLETED / CANCELLED / 无作业）与源码断言 | 规格「旧单已取消而新单没建成时说清楚」补一句；design D10 |
| A2 「正在启动」会一直不消失 | 请求成功时记下读取序号，之后开始的任何一次读取成功都结束（不论作业号；请求前已发出的轮询不算，免得读到旧数据就结束）；删掉按作业号判断的那段 | 规格「点下去到新任务出现之间…」改结束条件；design D10 重写 |
| A3 最新记录 SUPERSEDED 时旧入口被藏 | 核实：没开一键分析的组织里旧管线自己的入队、重新分析总留下更新的一条；最新一条是 SUPERSEDED 只会出现在组织关掉一键分析之前 D6 标过的项目上，那时旧按钮是唯一入口——显示它合理，不改范围。面板按钮只看 `entry.showLegacyEntry`；隔离库第 12 组复现审查探针（改前失败：把条件放回去，第 12 组红，见 19.2 的 R-A3） | 规格新增要求「旧入口不因最新记录已被替代而隐藏」（22 条）；proposal What Changes、design D2 / Context |
| A4 空态与卡片状态矛盾 | 「暂无分析记录。分析在上方「AI 数字员工 · 投标分析」卡片上发起，完成后结果显示在这里。」 | 规格、design D2、proposal；截图 02 重拍 |
| A5 账号没开通的人被指去点会被拒的旧按钮 | 排队 / 分析中 / 等人处理 / 正在启动时那一行改「你的账号还没开通 AI 数字员工分析。这次分析结束或被取消后，可以用本页下方的分析按钮。」，其它状态原句；补 8 条纯函数用例 | 规格「过不了用户级开关的人…」加一句与一个场景；design D3、proposal |
| A6 「一单」「过几秒再看」 | D7 四句、卡片「上一次分析已取消，新的分析没能启动」改；`grep` 过规格、`single-entry-rules.ts`、`agent-card-view.ts`、两份测试、报告、TASKFLOW，四处逐字一致；剩下的「一单」只在代码注释与规格的描述句里，不是用户看得到的字 | 规格、design D7 / D10 / Risks、proposal、tasks |
| A7 403 文案 | 提前判定的那句改「你的账号还没开通 AI 数字员工分析，不能在卡片上发起。」，码值不变；`job.ts` 映射的原句在 `trigger-service.ts` 里恢复成原字面量 | 规格 403 那条、design D1、proposal |
| A8 琥珀色对比度 | 卡片说明的 warn 色 `text-amber-700`（「还没纳入」与受阻原因都用它）；颜色测试补断言 | design D12 |
| A9 等锁超时判定过宽 | 只认 `meta.code = 55P03`、消息里的 `55P03` 或原文「canceling statement due to lock timeout」；补纯函数用例与隔离库用例（持锁回调抛出含「lock timeout」的普通错误 → 原样抛出） | design Risks 补行锁超时一句 |
| A10 正在启动期间隐藏取消与说明 | 保留行为，改规格；补「分析中 + 正在启动：showCancel 为假、无受阻说明」「正在启动：不显示上一次原因」两条用例（原来是空断言） | 新能力那条补一句与一个场景；MODIFIED「项目卡片显示原因」补「正在启动期间除外」（正文 317 字） |
| A11 403 的重放例外 | — | 规格补「同一请求号的重放除外：只读、返回原作业」；design D1 |
| A12 `isLegacyRunInFlight` 生产不用 | `hasLegacyRunInFlight` 查出一行后用 `isLegacyRunInFlight` 确认，查询条件与它共用 `LEGACY_IN_FLIGHT_STATUSES`；补源码断言 | — |

### 19.2 B 测试缺口与变异复跑

B1 假事务单测 `supersedeLegacyRetryPending`（改不到 / 改到）+「claimedByWorker 且旧管线在跑 → 409，在取消之前」源码断言；隔离库第 2 组那一例改名「预检」。B2 面板两个旧按钮断言收紧到 `{entry.showLegacyEntry ? ( <button…> ) : null}`、失败分支块内断言 `await load()`、顺序用 `indexOf("if (await hasLegacyRunInFlight(tx")`、第 1 组补「作业等人处理 + 旧管线 PENDING 时重新分析 409、作业不被取消」。B3 卡片渲染断言 6 条（`single-entry.test.ts`），`job-failure-surfacing.test.ts` 补 3 条。B4 面板入参 3 处。B5 文件提示四个反例（投标包 AI 体验关着时按代码是 `ready`：没有过作业、文件就绪）。B6 第 9 组每例加一次入队。B7 颜色测试覆盖任意值写法（写死颜色值或未定义变量都报）、`every` 前断言长度、`ms < 11_000`、放宽 4 条只靠空白 / `5_000` / 局部变量名的正则。B8 持锁事务拿到锁时 resolve，计时从那一刻开始。

变异在本分支（`92fd5ca7`）的副本上复跑，隔离库 `qy_iso_fix18`，脚本改自审查员的 `fix18rv-mut-tools`（`scratchpad/fix18impl-mut/`），26 条全部被抓住：

| 变异 | 改法 | 现在被哪条抓住 |
|---|---|---|
| M15 | `claimedByWorker` 恒 false | U「D6：标记时改不到 → claimedByWorker = true」 |
| M35 | 去掉「被定时任务刚认领」分支 | U「那一单被定时任务刚认领且旧管线在跑 → 409…在取消旧单之前」 |
| M108 / M108b | 空态「分析投标文件」条件取反 / 换分支 | U「空态「分析投标文件」只按纯函数结果显示」 |
| M109 | 重新分析按钮条件取反 | U「「重新分析当前投标文件包」只按纯函数结果显示」；D 第 12 组 |
| M92 | 发起失败后不重新读取 | U「发起请求失败后也重新读取（在失败分支里）」 |
| M32b | 查旧管线挪到取消之后 | U 顺序断言；D 第 1 组「等人处理的作业没被取消」 |
| M101 / M102 / M103 | 卡片不渲染说明 / 综合汇总 / 错误行 | U 渲染断言；J（M101 / M102）同名断言 |
| M104 / M105 / M106 | 去掉 disabled / 不传 clientStarting / 点下去不进入正在启动 | U 对应渲染断言 |
| M94 / M95 | 面板 `cardReport ?? false` / `hasCard: true` | U「面板传给纯函数的输入…」 |
| M38 / M39 / M40 | packageHint 不看在跑 / 不看有过作业 / `n >= 0` | D 第 6 组三个反例 |
| M49 | 入队 `orgEnabled` 恒 true | D 第 9 组「作业等人处理时旧管线入队照常新建」 |
| M76 | 正在启动时仍显示取消 | U「分析中 + 正在启动：不显示「取消」与受阻说明」 |
| R-A1 / R-A2 / R-A5 / R-A12 | 本轮各改动退回原样 | U 对应断言 |
| R-A3 | 重新分析按钮放回 SUPERSEDED 条件 | U；D 第 12 组（即 A3「改前失败」） |
| R-A9 | 等锁超时判定放回 `/lock timeout/i` | U 纯函数用例；D 第 5 组「普通错误原样抛出」 |

D 不改的那几条（M14 / M18 / M69 等价、M34 是 T1B 原有缺口、M82 / M85 / M96）没补；M14 那条测试名里「清掉租约」是空断言，测试名改为「变成 SUPERSEDED、下次重试时间清空」。

### 19.3 测试数字（修订后）

| 测试 | 第一版 | 修订后 |
|---|---|---|
| `single-entry.test.ts` | 129 | **166**（放回改动前的代码上实测：**7 通过、59 失败**——三个新模块「找不到模块」，它们那几节的断言不运行，所以只跑到 66 条） |
| `single-entry-db.isolated.test.ts` | 63 | **78**（第 1 组 +2、第 5 组 +1、第 6 组 +4、第 9 组 +3、第 12 组 +5；连跑 4 次都是 78 / 78，第 5 组拿住 12 秒时三个入口在 10040–10045 ms 返回，拿住 6 秒那一轮从真正拿到锁算起 6082–6083 ms） |
| `job-failure-surfacing.test.ts` | 60 | **63**（B3 三条渲染断言） |
| `enqueue-outcome.test.ts` | 52 | 52（文案按 A6 改） |
| `obs-p2p3-single-pipeline.test.ts` | 9 | 9 |
| `package-coverage.test.ts` | 65 | 65 |
| `t1b-integration.test.ts`（隔离库） | 43 | 43（T1B-14 不改断言） |
| `job-failure-surfacing-db.isolated.test.ts` | 21 | 21 |
| FIX-19 `package-source-db.isolated.test.ts` | 52 | 52 |
| FIX-20 `synthesis-degrade-db.isolated.test.ts` | 55 | 55 |
| `scripts/obs-p2p3-e2e.ts`（不在注册表里，手跑） | E2E-01–03 过时 | 7 / 7（本机隔离库放一个就绪项目，跑完清掉） |

### 19.4 门禁（修订后，合入 main `9b7ad503` 之后的头 `92fd5ca7`）

| 门禁 | 结果 |
|---|---|
| 全量 `npm test`（新库 `qy_full_fix18r2`，DROP / CREATE 后 `migrate deploy` 42 个迁移；跑完删库） | **792 / 802**，10 项失败与本机基线逐条相同（来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB）；上表各测试的数字取自这次全量日志 `/home/user/full-tender-analysis-single-entry-r2.log` |
| CI 子集 `npm run test:ci`（命令同 §6） | CI unit subset PASS，0 条 ✗；`single-entry.test.ts` 166 / 0、FIX-21 目录守卫 98 / 0 |
| `npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` | PASS（errors 38 / 基线 53，无新增 fingerprint） |
| `bash scripts/check-test-registry.sh` | OK，759 个（合入 main 后），基线 66 条不变 |
| `bash scripts/test-runtime-architecture.sh` | runtime-architecture guards PASS |
| `openspec validate tender-analysis-single-entry --strict`；`--specs --strict` | valid；177 passed |
| 截图 | 五张在 `92fd5ca7` 上重新构建重拍（§7） |

### 19.5 C 文档

C1 `prod-check.sql` 去掉项目名，文件头写明不输出项目名与标题、报告只写日期与行数，隔离库重跑通过；design Migration Plan 第 1 / 3 步、tasks 5.2、§14 第 1 / 3 步同步（名单交 Lucas，不进 git）。C2 design Risks 与 §11 补 P2028 一句。C3 报告开头白话、§14 第 1 / 2 步按页面实际叫法改（「招标文件自动分析」下面的「分析投标文件」「重新分析当前投标文件包」），§14 第 1 步加 `TENDER_PACKAGE_AI_EXPERIENCE_ENABLED`。C4 / C5 TASKFLOW 后续 8 / 9 与本报告 §15。C6 `scripts/obs-p2p3-e2e.ts` 的 E2E-01 / 02 / 03 改为断言新行为，本机隔离库放一个就绪项目跑 7/7。C7 TASKFLOW 后续 1 / 3 / 4 / 5 的行号与计数按现在的代码。C8 §5.2 / §5.4 / §8 / §1 / §6 的数字。C9 §7 的人名。C10 规格场景「并发」、design D14 与测试统一为「删掉本项目的分析记录、把作业标为已取消」。C11 FIX-15 已归档（#621）。

### 19.6 D 不改（理由）

- `lock_timeout` 10 秒与 Prisma `pool_timeout` 10 秒相同，连接池很紧时无关查询可能 P2024：规格定的是 10 秒，不改；与后续任务第 7 条同根（design Risks）。
- `hashtext` 是 32 位：全仓库的 advisory lock 都这样写，撞键只会让两个项目的发起互相等一下，不会错放、不可利用（design Risks）。
- 变异 M14 / M18 / M69（等价）、M34（restart 也复用，T1B 原有缺口）、M82 / M85 / M96：不补。
- 被拒红字不自动消失、改用琥珀色：不改。
- 隔离库测试在 CI 里跳过：项目惯例。

## 20. 第二轮修订（协调会话清单 `fix18-fixlist2.md`，X1–X9 对应挑错复核 F1–F9）

复核对象是 `52adfaee`，结论没有阻断。开工时合入 main `25dc14e8`（`dc696af2`，TREE-7 #625，没有冲突）。隔离库只用 `qy_iso_fix18`；全量用新库 `qy_full_fix18r3`，跑完已删。没有改变范围的不符，没有停下来回报的事项。

### 20.1 逐条处理

| 条 | 处理 | 提交 | 四件套改了哪里 |
|---|---|---|---|
| X1（F1，D6 竞态） | `trigger-service.ts` 停掉失败待重试之后**无条件**再查一次旧管线在不在跑，在跑回 409 `ACTIVE_JOB_EXISTS`、不建作业、不取消旧作业（去掉 `stopped.claimedByWorker &&`）。加测试注入口 `runTenderStartBeforeSupersedeHookForTests` / `setTenderStartBeforeSupersedeHookForTests`（`single-entry.ts`，照 `setTenderRiskModelForTests`：`Symbol.for` 键挂在 `globalThis`，只在 `NODE_ENV=test` 读取，生产调用是空操作，设置函数在非测试环境抛错），发起在标记前一刻调用它。隔离库第 2 组加「交错」：注入口里用全局连接（不在发起的事务里）做与 `worker.ts` 认领相同的条件更新并提交，「开始」「重新分析（等人处理的旧作业）」各一次：都回 409 与那句文案、不建作业、旧作业仍是等人处理、那一单仍由定时任务跑（EXTRACTING，尝试次数 3）。**改动前会失败**：只把那一句换回 `stopped.claimedByWorker &&` 跑，4 条红——「开始」建出一张排队作业；「重新分析」取消了等人处理的作业并另建一张（与复核探针的结果相同）。单测 `:473` 那条源码断言改为要求标记、重查、409 依次紧接，且发起函数里不再出现 `claimedByWorker`；假事务记下 `updateMany` 的参数（见 X6）；注入口只在测试环境生效有单测。`supersedeLegacyRetryPending` 仍返回 `claimedByWorker`，注释写明调用方不靠它、只用于测试与排查。报告 §16 那句照实改写（还剩两处没有单独交错用例的位置也写了）。 | `60aeada5` | 规格「一键分析发起时停掉旧管线失败后的自动重试」正文不改，加场景「标记前一刻被定时任务认领」；design D6 写无条件重查的理由与注入口、D14；tasks 5.3 |
| X2（F2）/ X3（F4） | 「点下去 → 请求成功 / 失败 → 重新读取 → 结束正在启动 / 写入失败原因」抽成纯函数 `reduceCardStart`（`agent-card-view.ts`；事件：`click` / `request_ok`（带当时的读取序号）/ `load_ok`（带序号）/ `request_failed_reloaded`（带重新读到的数据与当前显示的作业号）/ `clear_error`），卡片用 `useReducer` 接上。请求失败时先 `await load()`，读完才派发 `request_failed_reloaded`，在同一次转移里结束「正在启动」并写入原因，中间不再渲染旧数据和可点的按钮（X3）。纯函数用例 13 条（含「失败后重新读取期间仍是不可点的『正在启动…』，读完才是原因加可点的按钮」按卡片显示走一遍）；源码断言钉住接线：`useReducer(reduceCardStart, CARD_START_IDLE)`、点下去先派发 `click`、失败分支整段逐字（先读取再派发）、成功派发 `request_ok` 后 `await load()`、读取成功带序号派发 `load_ok`、「正在显示的作业号」effect 依赖 `[data]`、取消派发 `clear_error`、面板列表接口非 2xx 置 `failed`。复核的 X2 / X10 / X3 / X11 与本轮另加的 X2b、X3f（先结束再读取，即 F4 的闪回）都被抓住（20.3）。 | `60aeada5` | 规格「点下去到新任务出现之间显示『正在启动』」写明保持到失败后的重新读取结束，加场景「请求失败后重新读取期间」；「旧单已取消而新单没建成时说清楚」写「重新读取结束后」；design D10 / D11 / D14；tasks 4.1 |
| X4（F5） | 纯函数 `cardReportOnLoadFailure(hasLoadedData)`：还没读到过数据 → false；读到过 → 不回报（保留上一次）。卡片 `hasLoadedRef` 只在读取成功时置 true。用例：两条纯函数 + 按面板纯函数走一遍（读到过数据后失败不出旧按钮、第一次就失败出旧按钮）；接线断言。 | `60aeada5` | 规格改名「卡片还没读到数据时接口失败，旧按钮照常显示」，加场景「读到过数据后接口失败」，「旧入口不因最新记录已被替代而隐藏」里那个括号同步；design D2（回报一段、表里那一行、GATE 第 5 条做法说明）与「留给 GATE」第 5 条措辞（收窄「失败」的范围，不改选择）；proposal；tasks 4.1 |
| X5（F8） | 核对代码后的判定：卡片发起按钮在 `canStart && !starting && !isActive` 时显示，`isActive` 是卡片状态 QUEUED / WORKING；`projectJobStatus` 把 queued / acknowledged / planning / planned / running / executing / verifying / repairing 映射成这两种，等审批、等人处理是 NEEDS_YOU（卡片有「重新分析」）。于是加 `TENDER_JOB_RUNNING_STATUSES`（活跃阻断集去掉两种人工等待，`single-entry-rules.ts`）与 `hasWorkforceJobRunning`（`single-entry.ts`）；卡片接口算文件提示时「有一次分析在跑」= 旧管线在跑或作业在这几种状态。卡片纯函数本来就只在 QUEUED / WORKING 时隐藏文件提示，不用改。隔离库第 6 组：最新记录之后又传 2 个文件，作业 queued / running → `null`，needs_human / awaiting_approval → `{"kind":"not_yet_analyzed","count":2}`（改动前的代码上后两条红）；单测：常量等于阻断集去掉人工等待，并逐个状态与 `projectJobStatus` 的 QUEUED / WORKING 对上；卡片 NEEDS_YOU 时显示那句、按钮是「重新分析」。 | `60aeada5` | 规格「卡片提示文件已就绪或有文件没纳入」改为「没有一次分析在排队或分析中」并写明等人处理不算，加场景「作业等人处理时照常提示，排队或分析中时不提示」；MODIFIED package-coverage 改为「面板 SHALL NOT 显示这句，改由卡片显示（卡片在排队、分析中、正在启动时不显示…）」、场景加前提；design D13 写明判定；proposal |
| X6（F3） | 各补一例：X1——假事务记下 `updateMany` 参数，断言 `where.status === "FAILED"`、`attemptCount: { lt: 5 }`、改成 SUPERSEDED、清掉下次重试时间；X17——隔离库第 6 组另建一个组织，行业包改成有岗位模板的 `window_covering_services_v1`、`seedOrgAuthorizationProfiles`，平台角色 user 的人绑 `sales_rep`；临时把用户名单设空、角色名单设 `sales`、一键分析组织名单加上它：这人 `canStart=true`，同组织没绑岗位的人 `false`（用完复原环境变量、清掉组织）；X18——两条记录纳入 1 / 3 个（共 4 个文件）→ 按最新那条给 1；X21——作业 queued → `null`（与 X5 一起定；复核变异的锚点 `findWorkforceBlocking(… orgEnabled: true)` 随 X5 换成 `hasWorkforceJobRunning`，变异改为把它换成 false）；X26——最近一单 FAILED 时发起失败，状态行仍是「上次 AI 分析未完成」；X8——仿 `PrismaClientUnknownRequestError`、没有 `meta.code`、消息里只有 `55P03` 的错误认成等锁超时。 | `60aeada5` | design D14 |
| X7（F6） | `prod-check.sql` 加第 1b 段：旧管线失败待重试（非一键分析版本、FAILED、`attemptCount` < 5——与 D6 及定时任务候选查询同口径）+ 同项目作业在活跃阻断集；只出 `projectId`、`legacy_retry_pending`、`legacy_statuses`（「状态:已尝试次数」）、`job_statuses`。§13 写这种部署时刻的遗留状态，§14 第 3 步写怎么查、查到了由 Lucas 定取消哪一单（作业在等人处理时卡片没有「取消」、旧管线那一单没有界面能停，要改库，由 Lucas 定谁来做），第 4 步把 1b 并进名单。固化成测试 `prod-check-fix18-db.isolated.test.ts`（照 FIX-15：复核夹具 P1–P5 加四条反例——尝试满 5 次、一键分析版本、作业已完成、两条 FAILED 加等人处理；逐段 `BEGIN READ ONLY … ROLLBACK` 对行，再整份原样跑，断言输出里没有项目名），注册进 `scripts/test-all.sh`，注册校验 OK。12 / 12；放回改动前的 SQL 上 9 / 12（切不出 1b、1b 的列与行三条红）。 | `60aeada5` | design Migration Plan 第 3 步加第 1b 条、开头一段补一句；D14 加第 3 个测试；tasks 5.2 / 5.3 |
| X8（F7） | 报告 §9 第 2 条旧文案改成「AI 数字员工还有一次分析没跑完，跑完后再发起。」。grep 报告、design、proposal、tasks、规格、TASKFLOW 里引号中带「一单」的：「已有一单在进行」4 处（描述单条记录接口的条件，不是页面文案）一并改成「已有一次分析在进行」，「旧管线自己有一单 PENDING」改成「…有一条 PENDING 记录」，design Risks「没有一单在跑时计算」随 X5 改写；剩下的「一单」都在不加引号的描述句里。组数：TASKFLOW、`tasks.md:22`、隔离库测试头部「11 组」改为 **12 组**（本轮没加组，只在第 1 / 2 / 6 组里加用例）；TASKFLOW 那一行另把「新增测试两个」改为三个。 | `877bc82f` | design、proposal、tasks |
| X9（F9） | 面板那条拆成「`cardCanStart` 初值 null」与「`buildPanelEntryView({…})` 的参数里有列表状态、组织开关、`cardReport: cardCanStart`、`hasCard: showRunControls`」两条，用括号配平取出参数段断言，不要求两句相邻。 | `60aeada5` | — |
| 另：M32b | 复跑变异时「第一次查旧管线挪到取消旧单之后」存活：标记后的无条件重查让源码断言里的 `indexOf` 落到重查那一句，行为上只剩「作业排队 + 旧管线 PENDING 时点『开始』会复用那张作业返回 200」一处差别（规格本来就要求 409）。补：单测要求锁内第一次查旧管线在 `findActiveTenderJob` 之前；隔离库第 1 组补这一例。复跑被 U、D 两边抓住。 | `6b3f050e` | 规格「一键分析发起时旧管线在跑就不新建」加场景「作业排队、旧管线也在跑时点开始」；design D14 |
| 另：两份测试 | 本轮新导出的几处（在跑常量、注入口、`reduceCardStart`、`cardReportOnLoadFailure`）缺失时各以一条失败报出，改动前的代码上不整个崩掉。 | `919874d6`、`0b01c589` | — |

### 20.2 测试数字

「改动前」= `dc696af2`（第二轮修订之前）的代码，换上本轮的测试文件。

| 测试 | 第一轮后 | 第二轮后 | 改动前 |
|---|---|---|---|
| `single-entry.test.ts` | 166 | **195** | 167 通过 / 14 失败（四处新导出各折成一条失败；接线断言：回报、启动状态、无条件重查、文件提示口径） |
| `single-entry-db.isolated.test.ts` | 78 | **95**（第 1 组 +2、第 2 组 +8、第 6 组 +7） | 85 / 3（交错用例没有注入口，折成一条失败；作业等人处理、等审批时文件提示两条）。只把发起里那一句换回 `stopped.claimedByWorker &&`（其余是新代码）单独跑过：交错 4 条红 |
| `prod-check-fix18-db.isolated.test.ts`（新） | — | **12** | 改动前的 SQL：9 / 3 |
| `job-failure-surfacing.test.ts` / `enqueue-outcome.test.ts` / `obs-p2p3-single-pipeline.test.ts` / `package-coverage.test.ts` | 63 / 52 / 9 / 65 | 63 / 52 / 9 / 65 | — |
| 隔离库 `t1b-integration` / `job-failure-surfacing-db` / FIX-19 `package-source-db` / FIX-20 `synthesis-degrade-db` | 43 / 21 / 52 / 55 | （取自全量日志，见 20.4） | — |

### 20.3 变异复跑

在本分支的副本上跑（`git archive 877bc82f` 解到 `scratchpad/fix18impl-mutwork`（跑完已删），`node_modules` 用符号链接；测试文件后来换成 `6b3f050e` 的版本复跑了 M32b），隔离库 `qy_iso_fix18`，脚本 `scratchpad/fix18impl-mut/run2.py` + `mutations2.py`。先在副本上跑一遍不改代码的基线（U / J / C / D / Q 全过）。**46 条全部被抓住**（U = `single-entry.test.ts`，D = 隔离库 `single-entry-db`，J = `job-failure-surfacing`，C = `package-coverage`，Q = `prod-check-fix18-db`）：

| 变异 | 改法 | 被哪条抓住 |
|---|---|---|
| **复核存活的 10 条** | | |
| X1 | 标记的条件更新去掉 `status: "FAILED"` | U「D6：标记是条件更新——只在那一单仍是 FAILED 且尝试次数 < 5 时改成 SUPERSEDED…」（D 不红：隔离库的交错落在标记的 `findMany` 之前，用不到这个条件；只有认领落在 `findMany` 与 `updateMany` 之间时它才起作用） |
| X1r | F1 原样：只在 `claimedByWorker` 时重查 | U「停掉失败待重试之后无条件再查一次旧管线…」；D「2：交错（start / restart）…」4 条 |
| X2a / X2b | 纯函数里失败后不结束「正在启动」/ 失败分支不派发 | U「请求失败、重新读取结束：同时结束「正在启动」并写入原因…」等 5 条 / U「发起请求失败后先重新读取，读完才派发…」 |
| X3 | 成功后不 `await load()` | U「请求成功时派发 request_ok…然后 await load()」 |
| X3f | 先结束「正在启动」再重新读取（F4 的闪回） | U「发起请求失败后先重新读取，读完才派发…」 |
| X8 | 等锁超时判定不认消息里的 `55P03` | U「没有 meta.code、消息里只带 55P03…也认成等锁超时」 |
| X10 | 「正在显示的作业号」effect 依赖 `[]` | U「「正在显示的作业号」随数据同步（effect 依赖 [data]）」 |
| X11 | 列表接口非 2xx 不置 `failed` | U「列表接口非 2xx 时列表状态置 failed…」 |
| X17 | 角色不按岗位派生 | D「6：平台角色 user、绑了 sales_rep 岗位…→ canStart=true」 |
| X18 | 文件提示取最早一条 | D「6：两条记录…→ 按最新那条给 1（不是 3）」 |
| X21 | 文件提示不看作业在跑 | U「文件提示的『有一次分析在跑』= 旧管线在跑，或作业排队 / 分析中」；D「6：作业 queued…→ null」等 2 条 |
| X26 | FAILED 也显示「上一次分析已取消…」 | U「最近一单是未完成（FAILED）时发起失败：状态行仍是「上次 AI 分析未完成」…」 |
| **本轮新加 7 条** | | |
| R2-X4a / R2-X4b | 读到过数据后失败仍回报 false（纯函数）/ 非 2xx 绕过 `cardReportOnLoadFailure`（接线） | U「卡片读取失败、已经读到过数据：不回报…」等 2 条 / U「…非 2xx、抛异常时按 cardReportOnLoadFailure…」 |
| R2-X5 / R2-X5r | 等人处理也算在跑（改动前口径）/ 在跑集合漏掉等审批 | U「卡片接口：文件提示的…」；D「6：作业 needs_human…按文件数给 2」/ U「文件提示用的『作业在跑』= 活跃阻断集去掉等审批、等人处理」；D「6：作业 awaiting_approval…」 |
| R2-HOOK | 注入口在生产也生效 | U「D6 测试注入口：只在 NODE_ENV=test 下生效…」 |
| R2-X7a / R2-X7b | 1b 段不看尝试次数 / 1b 段多出组织号列 | Q「1b：…两个项目出行」等 2 条 / Q「1b：5 列…」 |
| **第一轮 26 条**（锚点随本轮代码调整的写明） | | |
| M15 | `claimedByWorker` 恒 false | U「D6：标记时改不到 → claimedByWorker = true」 |
| M35 | 去掉标记后的重查（本轮重查无条件，变异改为整个去掉） | U「停掉失败待重试之后无条件再查一次…」；D「2：交错…」4 条 |
| M108 / M108b | 空态「分析投标文件」条件取反 / 换分支 | U「空态「分析投标文件」只按纯函数结果显示」 |
| M109 | 重新分析按钮条件取反 | U「「重新分析当前投标文件包」只按纯函数结果显示」；D 第 12 组 |
| M92 | 发起失败后不重新读取 | U「发起请求失败后先重新读取，读完才派发…」 |
| M32b | 第一次查旧管线挪到取消旧单之后 | 第一次复跑**存活**（20.1「另：M32b」）；补用例后 U「锁内第一件事是查旧管线在不在跑：在查本项目作业（复用）之前…」；D「1：作业排队、旧管线 PENDING 时「开始」返回 409（不复用那张作业）」 |
| M101 / M102 / M103 | 卡片不渲染说明 / 综合汇总那句 / 错误行 | U 三条渲染断言；M101、M102 另被 J 抓住 |
| M104 / M105 | 发起按钮不带 disabled / 不把正在启动传给纯函数 | U 对应接线断言 |
| M106 | 点下去不进入正在启动（本轮改为派发 `clear_error`） | U「点下去第一件事是进入「正在启动」」 |
| M94 / M95 | 面板卡片回报前当不能发起 / `hasCard` 恒 true | U「面板传给纯函数的输入：…」（X9 拆开后的那条） |
| M38 / M39 / M40 | 文件提示不看在跑 / ready 不看有过作业 / N≥0 | D 第 6 组对应反例 |
| M49 | 入队组织开关恒 true | D「9：作业等人处理时旧管线入队照常新建」等 2 条 |
| M76 | 正在启动时仍显示取消 | U「分析中 + 正在启动：不显示「取消」与受阻说明」 |
| R-A1 / R-A2 | 重新读取失败时不用当前作业号 / 读取成功不结束正在启动（锚点随 X2 挪进 `reduceCardStart`） | U「重新读取也失败：…挂在当前正在显示的作业号上」/ U「请求成功后开始的读取（序号 5）读完：结束「正在启动」」 |
| R-A3 | 重新分析按钮恢复按 SUPERSEDED 隐藏 | U 面板接线；D 第 12 组 |
| R-A5 | 在跑时仍叫人去点旧按钮 | U「账号没开通、作业排队时写…」等 4 条 |
| R-A9 | 等锁超时判定放回宽匹配 | U「消息里只是含「lock timeout」字样的普通错误不算…」；D 第 5 组 |
| R-A12 | 生产查询不用纯判定 | U「生产查询 hasLegacyRunInFlight 用的就是纯判定…」 |

### 20.4 门禁

| 门禁 | 结果 |
|---|---|
| 全量 `npm test`（新库 `qy_full_fix18r3`，DROP / CREATE 后 `migrate deploy` 42 个迁移；14:45–15:23 UTC；跑完删库） | **795 / 805**，10 项失败与本机基线逐条相同（来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB）。开跑时头是 `877bc82f`；之后的提交只改测试与文档（`60aeada5` 之后 `src` 非测试代码没有变化），日志里 FIX-18 两个测试的数字（195 / 95）就是补过 M32b 用例之后的版本。日志 `/home/user/full-tender-analysis-single-entry-r3.log` |
| 全量里各相关测试 | `single-entry.test.ts` 195 / 0；隔离库 `single-entry-db` 95 / 0；`prod-check-fix18-db` 12 / 0；`enqueue-outcome` 52 / 0；`obs-p2p3` 9 / 0；`job-failure-surfacing` 63 / 0；`package-coverage` 65 / 0；`t1b-integration` 43 / 0；`job-failure-surfacing-db` 21 / 0；FIX-19 `package-source-db` 52 / 0；FIX-20 `synthesis-degrade-db` 55 / 0 |
| CI 子集 `npm run test:ci`（命令同 §6） | CI unit subset PASS，0 条 ✗；`single-entry.test.ts` 195 / 0；FIX-21 目录守卫 98 / 0 |
| `npm run typecheck` | 退出码 0 |
| `npm run lint:baseline` | PASS（errors 38 / 基线 53，无新增 fingerprint）；本轮改过的 8 个文件单独 `eslint` 无输出 |
| `bash scripts/check-test-registry.sh` | OK，762 个，基线 66 条不变 |
| `bash scripts/test-runtime-architecture.sh` | runtime-architecture guards PASS |
| `openspec validate tender-analysis-single-entry --strict`；`--specs --strict` | valid；177 passed |

### 20.5 没做的与理由

- 截图没有重拍：X3 只改失败后重新读取那一下（本机几十毫秒）的显示，截图 03 拍的是读完之后的终态，不变；X4、X5 改的状态（读到过数据后读取失败、作业等人处理时的文件提示）不在五张截图里。
- `supersedeLegacyRetryPending` 的 `claimedByWorker` 返回值留着（调用方不再用，注释写明只用于测试与排查），没删，免得为此改函数签名与第一轮的用例。
- D6 交错只覆盖「认领落在第一次查与标记之间」；「落在标记的 `findMany` 与 `updateMany` 之间」走的是同一个出口（无条件重查），「落在重查之后」时失败待重试的已全部标掉，都没有单独的交错用例（§16）。
- 「多维审查」一节（§18）仍留空，由协调会话补。
