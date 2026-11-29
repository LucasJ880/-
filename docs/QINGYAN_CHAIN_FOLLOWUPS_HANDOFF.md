# 情报串联后续三件（CHAIN-4d / 3d / 3e）· 交接（HANDOFF）

> 本文件由会话「11-19 tender更新」（`session_01RmngaDKwhtcG46piMxjvPj`，原情报串联线「会话 A」）2026-11-29 写。只记已核对过的事实。主交接文档 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` 由会话「青砚招投标线交接」（`session_01RmngaBMF3eYteS1VhNJuUw`）维护，它的 §0.5k 第 21 条记了这三件（写本文件时那一条还写着「后两件审查中」，**这三件的状态以本文件为准**；已请该会话在第 21 条补上指向本文件的链接）。**招投标线的其它事项以 §0.5k 为准，本文件只管这三件**。

| 项 | 值 |
|---|---|
| 最后更新 | 2026-11-29（三件都已合并并归档，见下表；main = `e9a3f209`） |
| 任务来源 | Lucas 2026-11-29：本会话只做三件**没人认领**的后续（选项「Do unclaimed follow-ups (Recommended)」），随后「全部按照你推荐去的做。你全权接管。做好 hand off 和 PR 提交你得要分多个 agent 多层次去审查」 |
| 本会话的理解（已当场写给 Lucas） | 按推荐定 GATE；多层审查无阻断、CI 绿后由本会话合并并归档这三个 PR；**不接管**「青砚招投标线交接」会话正在做的 FIX-* / CHAIN-2e 等事项（那个会话同时在跑，接管会撞车）。开工前已发消息协调，对方确认三件都没人排、与在途分支不冲突 |
| 不做（边界不变） | 不动生产 / 预发环境变量、不部署、不发对外邮件、不买付费数据、不写生产库 |

## 1. 三件的状态

| TASKFLOW | change | 实现 PR | 归档 PR | 状态 |
|---|---|---|---|---|
| CHAIN-4d | `ci-openspec-strict-validate`：CI 加一步必过项 `OpenSpec validate (main specs, strict)` | LucasJ880/-#590（`5f3570c9`） | LucasJ880/-#592（`2ece8aac`） | `[x]` |
| CHAIN-3d | `bid-readiness-award-records`：投标准备度「历史授标与采购」阶段读取授标记录与历史合同 | LucasJ880/-#596（`d04af68d`） | LucasJ880/-#598（`546603e6`） | `[x]` |
| CHAIN-3e | `import-leads-alias-org-admin`：组织级的「是不是同一家」全部裁决页 | LucasJ880/-#597（`8f4b324e`） | LucasJ880/-#600（`e9a3f209`） | `[x]` |

报告：`docs/QINGYAN_CHAIN-4d_REPORT.md`、`docs/QINGYAN_CHAIN-3d_REPORT.md`、`docs/QINGYAN_CHAIN-3e_REPORT.md`（各自 §5 是多维审查详表，§6 是留给 GATE 的问题）。

## 2. 其它会话 / 新会话要知道的变化

1. **CI 多了一个必过项**（CHAIN-4d）：`.github/workflows/ci.yml` 在 Typecheck 之后跑 `npm ci --prefix ci/openspec --ignore-scripts` 再 `ci/openspec/node_modules/.bin/openspec validate --specs --strict --no-interactive`。任何让主规格不过严格校验的 PR（**包括归档 PR**：例如 delta 没写 `## Purpose` 归档后变 TBD、某条要求正文超过 500 个字符）都会在这一步变红；检查页有一行 `::error::` 写本地复现命令。**拦不住的**：场景里留着没替换的占位（如 `{T}`）严格校验照过，只能靠审查。OpenSpec 1.15.0 与整棵依赖树锁在 `ci/openspec/package-lock.json`。升级 OpenSpec 时：改 `ci/openspec/package.json` 的版本，用 `npm install --package-lock-only --ignore-scripts`（在 `ci/openspec/` 下）重新生成锁文件，改 `CLAUDE.md` 的项目事实与 `src/lib/release/__tests__/ci-openspec-gate.test.ts` 的 `VERSION`（这四处测试会提醒），再跑 `openspec update` 重新生成 `.claude/skills/*/SKILL.md`（里面写着 `generatedBy: "1.15.0"`）并提交——`CLAUDE.md` 要求 `openspec update` 应无 diff。
2. **`loadWorkspaceContext` 多了一个必填参数**（CHAIN-3d）：`historySources: "awards_and_links" | "links_only" | "none"`。投标工作区读写时，平台超级管理员或本组织有效成员传 `awards_and_links`，否则 `links_only`（`src/app/api/projects/[id]/bid-workspace/route.ts`）；成本核算、「下一步」、投标页摘要这类不读材料的传 `"none"`。新调用方照此传。
3. **「历史授标与采购」阶段有自己的说明**（CHAIN-3d）：`src/lib/tender-bid-readiness/stage-policy.ts` 的 `StageDef` 多两个可选字段 `manualRunZh` / `manualMissingZh`，只设在这一阶段；其它阶段（含「进口线索」）逐字不变。
4. **`effectiveDecisions` 一条规则变了**（CHAIN-3e）：撤回行只认与裁决同一审计目标的。只影响代码写不出来的坏数据。项目面板撤回的写入抽成了 `writeAliasRevoke`（项目面板与组织页共用），行为逐字不变。
5. **新页面与接口**（CHAIN-3e）：`/projects/intelligence/import-lead-aliases`；`GET /api/organizations/[orgId]/import-lead-aliases`、`POST …/revoke`。项目进口线索面板两处入口链接带 `?orgId=`。

## 3. 留给 Lucas 的 GATE 问题（都已按推荐实施，答复不同再改）

**CHAIN-4d**

1. 要不要也把进行中的 change 的严格校验（`--changes --strict`）放进 CI 必过项？推荐先不：会挡住「先推四件套给人看」的 PR。
2. OpenSpec 用锁文件而不是 `npx` 现装（安全审查建议）——推荐保持。

**CHAIN-3d**

1. 授标只算「有效 + 人工确认或系统核实」，待人工复核（含 CHAIN-1b Alberta 录入）要等组织管理员确认后才算——推荐是。
2. 我方中标、我方别的项目的结果回灌（项目登记投标结果时系统自动写进授标记录的那几条）也算历史（本项目自己的不算）——推荐算。
3. 关联的前序 / 相关历史合同一起算——推荐算。
4. 系统核实（外部情报自动观察到的公开授标）也算——推荐算。
5. 授标那一半只给本组织有效成员；成本核算、「下一步」不查——推荐如此。
6. 查询出错按没有（记一行警告）而不是整页 500——推荐如此。

**CHAIN-3e**

1. 普通成员不能看组织页——推荐如此。
2. 情报中心导航不加标签，入口只在项目面板里给组织管理员——推荐如此。
3. 显示「在哪个项目里裁决」（只给查看人看得到的项目）——推荐显示。

## 4. 后续（都没开，按需另立 change）

- **CI 既有各步的加固**（TASKFLOW 已登记一行「待定」，CHAIN-4d 审查发现）：`actions/checkout@v4` / `setup-node@v4` 钉提交哈希；checkout 加 `persist-credentials: false`；ESLint baseline 没有 `continue-on-error`，它一红后面各步被跳过；`scripts/check-test-registry.sh` 用 `grep -F`，注释掉的注册也算数；npm 缓存键不含 `ci/openspec/package-lock.json`。另外两条（CHAIN-4d 报告 §7）：锁文件里的传递依赖版本固定在生成时，OpenSpec 的依赖有安全更新时要人重新生成；静态测试按行解析 `ci.yml`（约定每一步以 `- name:` 开头、`run:` 用 `|` 块），做加固时若改了写法会误报红，照现有写法写或同步改测试。
- CHAIN-3d 已知限制：项目没填招标编号、或编号带修订后缀而规范化后仍不同时，这一标自己的公开授标仍会被算成历史；第 2 步用不上 `projectId` 索引（零 schema 不加）；「查不出来」「真的没有」「被移出组织的人看不到」用同一句说明；面板不显示是授标还是历史合同让阶段变「执行」（面板归「标书报价页改版 BIDPAGE」会话，`session_01RmngaCXvkqTgXq8xGa2jdf`）。
- CHAIN-3e 已知限制：撤回后不列出哪些项目会重新出现待确认；组织页的撤回审计不填项目，项目动态里看不到；裁决多到上万对时要改成按页查；共用调色对比度偏低（CHAIN-3c 起的共用配色）。
- 生产上看得到这些变化还要人开开关（本会话不动）：投标工作区 `TENDER_BID_WORKSPACE_ENABLED`、授标情报 `T4_AWARD_INTELLIGENCE_SCHEMA_READY`、采购记录 `PROCUREMENT_RECORDS_SCHEMA_READY`、进口线索 `TENDER_IMPORT_LEADS_ENABLED`（都默认关；两个 `*_SCHEMA_READY` 要先完成对应迁移才能开，见各自 `flags.ts`；各开关另有 `*_ORG_ALLOWLIST`，留空等于全组织生效）。

## 5. 这一轮的审查做法（可复用）

子 agent 审查，只给代码与规格、不给结论，逐条核实后才改。CHAIN-3d、CHAIN-3e 是三层；CHAIN-4d（只改 CI）是两层、第一层四个维度（没有测试质量 / 变异维度，静态测试的变异由第二层做）：

1. **第一层**：每个维度一个子 agent——正确性与回归（CHAIN-3e 叫「正确性与并发」）、安全 / 隐私 / 硬纪律、规格—代码—测试一致性、使用流畅与文案；CHAIN-3d / 3e 另加测试质量 / 变异。做变异的从 `git archive <提交>` 导出的副本里改，不碰工作树。
2. **第二层**：一个没参与过的子 agent「挑错」交叉验证，亲自跑关键验证（真实写入方 + 真实路由 + 多种身份、并发、新旧逐字节比对、自己的变异）。
3. **第三层**：只看最后一轮修改的轻量复核。
4. **归档 PR**：一个子 agent 核对主规格与 delta 逐条一致、TASKFLOW 与合并记录一致。

这一轮多层审查抓到、单层大概率漏掉的：归档后 Purpose 为 TBD 会被新 CI 挡红（CHAIN-4d 规格维度）；Fail job 条件 `||` 改 `&&` 静态测试照过（CHAIN-4d 第二层）；项目名绕过可见性过滤泄露待分派项目（CHAIN-3e 安全维度）；被移出组织的项目成员读出跨项目信息（CHAIN-3d 安全维度）；场景里留着 `{T}` 占位会原样进主规格、严格校验也拦不住（CHAIN-3d 第三层）；翻页 `cursor + skip` 跳行（CHAIN-3d 第三层）。

## 6. 环境做法（本会话容器，换容器要重建）

- Node 24：`/tmp/claude-0/node24/node-v24.22.3-linux-x64/bin`（系统自带 22）；OpenSpec 全局装在 `/opt/node22/bin/openspec`，也可用 `ci/openspec/node_modules/.bin/openspec`（`npm ci --prefix ci/openspec --ignore-scripts`）。
- 隔离库：本机 Postgres 16（`pg_ctlcluster 16 main start`），`qingyan_iso*` 若干（`PGPASSWORD=postgres psql -h localhost -U postgres -d postgres -c "create database …"`，`create extension vector`，`prisma migrate deploy`）。跑全量前删掉 Mention Gateway M2-A 的残留：`delete from "WeChatGateway" where "orgId"='__qingyan_platform__'`。
- 全量 `npm test` 本机单独跑约 26–30 分钟、两个并行时约 70 分钟；本轮基线 10 项既有失败（来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB）。
- 每个 change 一个 worktree（`node_modules` 符号链接到主工作树）；`npm run test:ci` 要在 `env -u DATABASE_URL -u DIRECT_URL -u DATABASE_ENVIRONMENT` 下跑。

## 7. 新会话接手

新会话如果接到「继续」：

1. 这三件已全部收尾（§1 表全是 `[x]`），不用再做什么；只有 §3 的 GATE 答复与推荐不同时才要动。
2. 读 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` §0.5k（招投标线的主线）。
3. 看本文件 §3 的 GATE 问题有没有答复（问的是 Lucas；按 `CLAUDE.md`，合并的拍板人是 Evan，有异议时以他们的答复为准）；答复与推荐不同的，按答复另立小 change。
