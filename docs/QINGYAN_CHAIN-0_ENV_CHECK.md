# CHAIN-0 开关核查与提速 — 核查表（待填）

任务书：`docs/QINGYAN_CHAIN_TENDER_INTEL_CHAIN_TASKBRIEF.md`「CHAIN-0」。TASKFLOW：Phase F（续）— 情报串联 · CHAIN-0。
本表由有 Vercel 生产权限的人填写；不写代码。骨架 2026-11-19 入库（main `15bb79c`），「代码里怎么读」一列已逐条在代码里核对，**「原值 / 新值 / 日期」三列等人填**；第 1 项 2026-11-19 已按生产运行日志核对（修订版任务书）。

## 填写顺序

先 1–6，验证通过后，等 CHAIN-4b 合并且 FIX-14 部署之后、第 7 行「建议值」里的五条前提都满足，才动第 7 项：① CHAIN-4b（`rfq-supplier-identity-guard`）staging 真实标包实测已做（TASKFLOW CHAIN-4b 行）；② FIX-14（PR #569，`extracted-text-nul-other-paths`：询价回信等入口写库前清理 U+0000 / 落单代理字符）已合并、且那次生产部署成功（在 Vercel → Deployments 按合并提交核对）；③ `docs/QINGYAN_FIX-14_REPORT.md` §9 第 1–4 步已做；④ FIX-24（供应商附件文件名不能伪造报价备注字段）已合并部署；⑤ FIX-24 部署之后，有生产只读权限的人跑了 `docs/acceptance/fix-24/prod-check.sql`：A 段为 0 行；不为 0 时按 TASKFLOW「FIX-24 后续 4」另开 change 删掉伪造行、重跑核查；剩下的每一行写明为什么是真实行，经 Owner Gate 逐行确认；E 段（强制项一栏里同一编号出现两次以上）每一行也经 Owner Gate 对照原回信逐行核对，不是原件写的并入「FIX-24 后续 4」，记在核查表验证表第 7 项（见 `docs/QINGYAN_FIX-24_REPORT.md`「合并后要人做的事」）。三个白名单都填 Sunny 的组织 id，不能留空（为空 = 所有组织）。第 7 项的日期必须晚于 FIX-14 与 FIX-24 的部署日期，也晚于 FIX-24 只读核查（或修复后重跑）的日期，这几个日期填在下面「验证」表第 7 项一行。改完任何一项都要重新部署生产才生效。

| # | 环境变量 | 代码里怎么读（已核对） | 建议值 | 原值 | 新值 | 日期 |
|---|---|---|---|---|---|---|
| 1 | `WORKFORCE_CONTINUATION_SELF_TRIGGER_URL` | 去首尾空白后须以 `http://` 或 `https://` 开头，否则视为未配置（关）；末尾 `/` 被去掉（`workforce-runtime/self-trigger.ts:40-47`）。**另外要求 `CRON_SECRET` 非空**，否则同样不触发（`self-trigger.ts:61`） | `https://qingyan.ca`（生产主域；不能是 `.vercel.app`，后者会被 SSO 302，见 `docs/QINGYAN_TENDER_OBS_P1_LATENCY_REPORT.md` §2 / §5 第 1 条） | 已配置（值未抄录） | 不改 | 2026-11-19 核对：生产运行日志 10:32 `continuation trigger … outcome: 'accepted', httpStatus: 200` |
| 1a | `CRON_SECRET` | 第 1 项的前提，只确认存在，不改 | 保持现值 | （只记「存在 / 不存在」） | — | |
| 2 | `WORKFORCE_JOB_MAX_PARALLEL_TASKS` | 空 / 非数字 → 1；取整后夹在 1–4（`workforce-runtime/parallel.ts:37-48`） | 先 `2`，观察一单再定是否到 `3` | | | |
| 3 | `TENDER_EXTERNAL_INTEL_ENABLED` | 去首尾空白后**必须恰好等于 `1`**；`true` / `on` / `yes` 都算关（`tender-intel/canadabuys.ts:20-22`）。注意：本仓库其它开关多数认 `1/true/on/yes`，唯独这一项只认 `1` | `1` | | | |
| 4 | `T4_AWARD_INTELLIGENCE_SCHEMA_READY` | 认 `1 / true / on / yes`（不分大小写）（`tender-intel/award-flags.ts:26-40`）。前提：生产库已应用迁移 `20260814150000_add_tender_t4_award_record_foundation`（`award-flags.ts:10`、`docs/QINGYAN_TENDER_T4_INTELLIGENCE_P1_REPORT.md`） | 迁移核对后设 `1` | 据 `docs/QINGYAN_TENDER_INTEL_SLOTS_P1P2_REPORT.md:47`（2026-11-15 进入 main）「生产已配」，当时用一条真实授标记录验证过槽位亮起；**未直接核实**（2026-11-29 协调会话看不到生产环境变量；要亲眼确认：Vercel → 项目 → Settings → Environment Variables（Production）搜这个名字） | | |
| 5 | `TAVILY_API_KEY` | 与第 3 项同为外部检索的两道门；缺任一项，供应商发现只走内部来源（`supplier-intel/discovery-service.ts:237-243`） | 确认存在（只记「存在 / 不存在」，不抄值） | | — | |
| 6 | `SUPPLIER_INTEL_ENABLED` + `SUPPLIER_INTEL_ORG_ALLOWLIST` | 主开关认 `1 / true / on / yes`；白名单逗号分隔组织 id，**为空 = 对所有组织生效**（`supplier-intel/flags.ts:19-38`） | 主开关 `1`；白名单填 Sunny 的组织 id（不能留空，否则全组织生效） | | | |
| 7 | `TENDER_RFQ_AUTO_DRAFT_ENABLED`、`TENDER_RFQ_SUPPLIER_GROUPS_ENABLED`、`TENDER_RFQ_FOLLOWUP_PREAPPROVAL_ENABLED`（各自 `*_ORG_ALLOWLIST`） | 均认 `1 / true / on / yes`；白名单为空 = 所有组织（`tender-rfq/auto-draft-flags.ts`、`supplier-groups-flags.ts`、`followup-flags.ts`） | **以下都满足才开（CHAIN-4b 合并且 FIX-14 部署之后）**：① CHAIN-4b staging 真实标包实测已做（TASKFLOW CHAIN-4b 行）；② FIX-14（PR #569）已合并、且那次生产部署成功（在 Vercel Deployments 页按合并提交核对）；③ FIX-14 报告 §9 第 1–4 步已做；④ FIX-24 已合并部署；⑤ FIX-24 只读核查（`docs/acceptance/fix-24/prod-check.sql`）：A 段为 0 行；不为 0 时按 TASKFLOW「FIX-24 后续 4」另开 change 删掉伪造行、重跑核查；剩下的每一行写明为什么是真实行，经 Owner Gate 逐行确认；E 段（强制项一栏里同一编号出现两次以上）每一行也经 Owner Gate 对照原回信逐行核对，不是原件写的并入「FIX-24 后续 4」，记在核查表验证表第 7 项。三个白名单都填 Sunny 的组织 id，不能留空（为空 = 所有组织） | | | |

## 验证（每项写下证据：项目 / 时间 / 看到的值）

| 项 | 怎么看 | 目标 | 实测 |
|---|---|---|---|
| 第 1 项 | Vercel → Logs → Runtime Logs 搜 `continuation trigger`：`outcome: 'accepted'` 即生效；`not accepted` + `3xx` = 网址会跳转，`401` = `CRON_SECRET` 不一致 | accepted | 2026-11-19 10:32 已见 `accepted` / 200（项目「12-01 21C31-254242」） |
| 第 1–2 项 | 一份 150 页以上标包从上传到分析完成的总耗时 | ≤ 20 分钟（OBS-P1 首单 163 页 35.6 分钟） | |
| 第 3–5 项 | 用 TBS 24062-27-057 跑一次：项目情报室 `summaryJson.externalIntelStatus.status` 与 `awardCandidates` 计数 | `status = "ran"`，`awardCandidates` 有计数 | |
| 第 6 项 | Sunny 的项目上能从界面发起供应商情报 run；其它组织看不到入口 | 只对 Sunny 生效 | |
| 第 7 项（开之前） | ① TASKFLOW CHAIN-4b 行写明 staging 实测已做；② Vercel → Deployments 找到 FIX-14（PR #569）合并提交那次生产部署、状态 Ready，记下日期；③ FIX-14 报告 §9 第 1–4 步各自的结果（名单交给了谁）；④ 同样找到 FIX-24 那次生产部署；⑤ FIX-24 只读核查 `docs/acceptance/fix-24/prod-check.sql` 跑的日期与各段行数；A 段不为 0 时写修复后重跑的日期，以及留下的每一行为什么是真实行、Owner Gate 谁在哪天确认；E 段每一行 Owner Gate 谁在哪天对照原回信核对过（不是原件写的并入「FIX-24 后续 4」）；三个 `*_ORG_ALLOWLIST` 的值 | 五条都满足；第 7 项日期晚于两个部署日期与只读核查（或重跑）的日期；三个白名单都只有 Sunny 的组织 id；第 7 项日期晚于两个部署日期 | FIX-14 部署日期（UTC）：＿＿＿＿；FIX-24 部署日期（UTC）：＿＿＿＿；FIX-24 只读核查日期 / A–D 各段行数：＿＿＿＿ |

## 不在本表处理

- 续跑只覆盖一键 AI 分析（`/api/cron/agent-runs`）；上传后自动分析的 legacy 队列 `/api/cron/tender-auto-analysis` 没有续跑，见任务书后续队列 CHAIN-0b。

- 扫描版 PDF 的 `OCR_REQUIRED` 页读不出文字（影响读全，不影响速度）：见任务书后续队列 CHAIN-6。
