# Design：查不到金额就去申请公开（TREE-7）

## Context

- 往期同标（②）交回同一采购方上一期的授标记录（TREE-3 `awards.ts`：字段 `priorTender` / `winner` / `buyer` / `amount` / `quantity` / `year`，联邦数据记录另有 `referenceNumber`），TREE-4 给每条一个核对状态，TREE-5 的读取接口（`view.ts`）按支列出记录与剔除。第二波甲 `research_wave2_full` 是「同类项目（补查）」（`fork-rules.ts` 的 kind `similar_full`），找的是别家的同类合同，不是往期同标的补查（原稿误作「补查」一支，实现时核对代码更正）。
- PROC-1（开工调研，只读子 agent 2026-11-29）：建草稿是 `procurement-records/requests.ts` 的 `createRequestDraft(input)`——采购方 `recipientInstitution`、自由填写的编号 `instrumentNumbers`（都当合同编号）、`startDate` / `endDate`（`YYYY-MM-DD`）、辖区 `jurisdiction`（`CA-FED` / `CA-ON` / `CA-BC` / `CA-MB` / `CA-QC` / `CA-AB` / `CA-SK` / `OTHER`，不给默认 `CA-FED`）、`title`、`purposeZh`、`gapsZh`、`projectId`、`autoDraftKey`（组织内唯一）、`createdVia`。建草稿只写申请、版本、事件三行与一条审计（组织里第一次建草稿时它先补默认的申请规则 `RecordsRuleProfile`），不发任何东西、不建任务与通知；缺的字段在正文里留方括号，就绪闸 `evaluateReady` 只在「标为就绪 / 交接」时拦。`PROCUREMENT_RECORDS_SCHEMA_READY`（`flags.ts` 的 `isProcurementSchemaReady`）关时 `/api/procurement/**` 写 503；PROC-1 报告写各环境都未设（**未核实**现值）。现在没有「从项目带参数建草稿」的入口；`POST /api/procurement/requests` 要 `org_member` 以上。申请卡页面 `/projects/intelligence/records/<id>`。
- 「不确定处」第 9 条的结论：PROC-1 在生产上是否就绪**未核实**（实现者不读生产环境变量）；从项目带参数建草稿没有现成入口——本 change 新开一个接口，调用既有的建草稿服务，不改 PROC-1。

## Goals / Non-Goals

**Goals**：触发条件与预填由纯函数算；一键建一张预填好的申请卡草稿并跳过去；同一棵树同一支只建一张；PROC-1 没就绪时入口不出现。

**Non-Goals**：
- `src/lib/procurement-records/**`、`src/app/api/procurement/**`、`src/components/procurement-records/**` 一行不改。
- 不建 `ProcurementInstrument`，不调 `linkInstrumentToTender`，不改授标权威记录（`tender-intel` 的授标矩阵）。
- 不改发起接口 `src/app/api/projects/[id]/research-tree/route.ts` 的动作清单；不改任务运行时、`prisma/**`、`vercel.json`、`openspec/config.yaml`。

## Decisions

### D1 触发条件

只看往期同标一支（同类项目找的是别家的合同，申请公开对象不明）。一条记录触发，当且仅当它没被人工剔除、核对状态不是「被拒」，并且：
- (a) 有中标方、没有合同额（`amount` 为空）；或
- (b) 有上一期招标编号或合同编号（`priorTender` 字段或 `referenceNumber`），既没有中标方也没有合同额。
有任一触发记录，这一支出现「起草资料申请」。核对还没跑完（在查）时也可以出现（触发只看记录本身）。

- 否决「这一支状态是没查到就触发」：没查到时连编号都没有，草稿全是方括号；任务书给的两种情形都要求已经知道点什么。
- 否决「矛盾、单一来源的记录不触发」：正是因为金额不确定才要申请；只排除人工剔除与被拒（值对不上原文的）。
- 否决「补查一支也算」：它是同类项目（补查），找的是别家的合同，申请公开的对象不对（实现时核对代码发现原稿写错）。

### D2 预填

- 采购方：项目的采购方（`Project.clientOrganization`）；没有时取触发记录的采购方字段；都没有就不填。
- 编号：触发记录的 `referenceNumber` 与 `priorTender` 字段值里像编号的（含数字、不超过 40 字、不含汉字、不是一串英文词——纯字母 4 个字母以上的词最多一个），按 PROC-1 的编号归一去重，最多 5 个；不像编号的写进缺口句「往期招标：〈标题〉」。往期标名在分支提示里是「上一期那次采购的标题或编号」，PROC-1 会把编号当合同编号写进正文，标题不能进（实现后协调方 2026-11-29 定）。
- 起止日期：触发记录里有年份的，取最早年份的 1 月 1 日到最晚年份的 12 月 31 日；都没有就不填（PROC-1 正文留方括号，就绪闸会拦）。
- 辖区：触发记录里有联邦数据记录或联邦政府网址（TREE-4 官方名单里的联邦域名）→ `CA-FED`；省政府网址 → 对应的省（`ontario.ca` → `CA-ON`、`gov.bc.ca` → `CA-BC`、`gov.mb.ca` → `CA-MB`、`quebec.ca` / `gouv.qc.ca` → `CA-QC`、`alberta.ca` → `CA-AB`、`saskatchewan.ca` → `CA-SK`）；否则按项目所在地（`Project.location`）里的省份写法（ON / Ontario、BC / British Columbia……）；都认不出 → `OTHER`，缺口里写「没认出采购方所在的辖区，请在申请卡里选」。
- 标题：项目名；用途：「核对往期同类合同的中标金额（来自调研树）」；缺口句列出触发记录（「〈中标方〉〈年份〉：查到中标方、没查到金额」/「编号〈…〉：知道有上一期合同、没查到结果」；往期标名不像编号的另写「往期招标：〈标题〉」，只有标题时写「往期招标：〈标题〉（知道有上一期合同、没查到结果）」）。
- `autoDraftKey` = `research:<调研 Job 号>:<支>`；`createdVia` = `USER`；`projectId` = 本项目。
- 否决「把预填交给前端、前端调 `POST /api/procurement/requests`」：预填可以被改、重复点会建多张；服务端算、用 `autoDraftKey` 去重。
- 否决「每条触发记录建一张」：同一采购方的往期合同一张申请就能问全；PROC-1 也有「范围重叠」的提示。

### D3 接口与守卫

`POST /api/projects/<id>/research-tree/records-request`，请求体 `{jobId, branchKey}`：
1. 第一步项目写权限守卫（FIX-21 写法），失败原样返回；
2. 项目没有组织或调研树开关关 → 404；
3. PROC-1 没就绪 → 409「采购记录申请还没在本环境启用」；
4. 当前用户在本组织不是 `org_member` 以上 → 403（与 PROC-1 建草稿同一门槛，用它的 `requireProcurementOrg`）；
5. `jobId` 不是本项目最新一棵树（含它沿用的树）里的、`branchKey` 不是往期同标（`research_prior_awards`）→ 404 / 400；这一支没有触发记录 → 409「这一支没有需要申请公开的记录」；
6. 调用 `createRequestDraft`；已有同一 `autoDraftKey` 的 → 返回那一张（`created: false`）；PROC-1 返回错误 → 原样转它的中文句与状态码。
成功返回 `{requestId, created, url: "/projects/intelligence/records/<requestId>"}`。错误响应不含原始错误文本。

- 否决「在发起接口上加一个 action」：发起接口的动作清单写在 `tender/research-tree` 的规格里（400「不支持的操作」），加动作要改那条；新接口与 TREE-6 的补页接口同一写法。

### D4 读取接口与卡片

读取接口每支的视图加 `recordsRequest`：只有往期同标一支、PROC-1 就绪且有触发记录时给 `{eligible: true, prefill: {采购方、编号、起止日期、辖区、触发记录号}, existingRequestId}`（按 `autoDraftKey` 查已建的那张），其余各支与不满足时为 `null`。卡片：能改项目的人看到「起草资料申请」（已建过的写「已起草，去看申请卡」并链到申请卡）；点了先确认（框里列出预填的内容与一句「只建草稿，不会提交；提交按申请卡上的步骤由人办」），成功后跳到申请卡。

## 八条硬纪律

1. 零 schema：不加表与字段；只经 PROC-1 既有的建草稿服务写它既有的表（PROC-1 的例外表，本 change 不新增表）。
2. 出站先审批：不涉及对外发送——只建草稿，提交、交接仍走 PROC-1 由人办，系统不代交、不发邮件。
3. 禁止第三套队列：不涉及。
4. 脱敏：不涉及 Muse；草稿里只有采购方、编号、年份与项目名，不含我方报价、估值与毛利。
5. 不爬登录页：不涉及（不读任何网页）。
6. 邮箱分离：不涉及。
7. 确定性优先：触发、预填、辖区推断都是纯函数；不调模型。
8. 测试注册：两个新测试注册进 `scripts/test-all.sh`，纯函数另进 `scripts/test-ci-unit.sh`。

## Risks / Trade-offs

- 辖区推断错（市政采购方的网址认不出、项目所在地没写省）→ `OTHER`，PROC-1 正文为空，人要在申请卡里选；不会选错法律（认不出时不猜）。
- PROC-1 在预发 / 生产未就绪时这个功能看不到（**未核实**现值；验收 12 要先开 `PROCUREMENT_RECORDS_SCHEMA_READY` 且 PROC-1 的迁移已跑）。

## 验证方式

- `npx tsx src/lib/tender-research-tree/__tests__/research-records-request-pure.test.ts`：两种触发、剔除与被拒不触发、同类项目不触发、预填（采购方来源、编号去重与上限、年份范围、没有年份不填）、辖区推断表。
- 隔离库 `research-records-request-db.isolated.test.ts`：建草稿（申请、版本、事件三行，正文里预填的采购方与编号、没有的留方括号）、重复点返回同一张、PROC-1 没就绪 409、开关关 404、只读 403、不是成员 403、不是最新的树 404、没有触发 409；组织里第一张整库只多 PROC-1 默认的申请规则、三行与一条审计，之后每张只多三行与一条审计，都没有通知 / 任务 / 待批卡 / 邮件；往期标名是标题的不进编号。
- 卡片：`research-tree-card.test.tsx` 加用例（按钮出现条件、已建的链接、只能看的人没有按钮）。
- 全量门禁同 TREE-6。
