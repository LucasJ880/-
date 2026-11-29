# Tasks：旧报价单、Excel、报价 AI 与报价工具里的内部成本和利润率只给有财务查看权的人（FIX-26）

**开工前提**：GATE 已定（design「GATE」一节）。实现分支从 CHAIN-2e 分支 `claude/inspiring-johnson-o54xbt-chain-2e`（`35e9ae91`）切出，把本分支的四件套带过去；确认那里有 `resolveFinanceViewSafe`、`resolveFinanceHintReason`、`src/lib/project-finance/view-hint.ts`、`src/lib/quote-engine/finance-hint.ts` 与 `resolveQuoteCapabilities(access, { finance })`（design D1）。CHAIN-2e 合并后变基到 main 再合；CHAIN-2e 长期不合时停下回报协调会话。开工前先跑一遍将要触碰模块已注册的测试（`project-routes-guard.test.ts`、`quote-engine-contract.test.ts`、`finance-access.test.ts`、`m2c-tool-policy.test.ts`、`bid-page-v2.test.tsx`），记下通过数写进报告。不改 `src/lib/quote/export-pdf.ts`（FIX-26a）与任何询价文件（FIX-26b）。

## 1. 纯函数与句子

- [x] 1.1 新增 `src/lib/quote/finance-view.ts`（列表行裁剪、详情白名单与裁剪、是否报价引擎的报价、409 / 403 句子与按 `hintReason` 换句，句子由 `financeHiddenHintZh` 与 CHAIN-2e 的常量拼成）；`src/lib/quote/rules.ts` 的规则检查加「看不到成本」选项（不出利润率检查项，不传时结果不变）；`src/lib/quote/export-excel.ts` 把两张表的内容抽成同文件纯函数、按能不能看成本分两种。新增 `src/lib/quote/__tests__/legacy-quote-finance-view.test.ts` 并注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（verify：`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts` 退出码 0——有财务查看权时列表行与详情视图与输入逐字段相同；没有时置空项逐个为 `null`、带 `costHidden`；详情白名单不含任何报价引擎字段与 `sourceJson`；兜底两条（出错、没有组织）；规则检查默认调用与改动前 `JSON.stringify` 相同、「看不到成本」时没有 `low_margin` / `margin_warning` / `high_margin`；两种 Excel 内容只差内部成本、利润率、成本价与首行；`bash scripts/check-test-registry.sh` 通过）
  - 结果：`legacy-quote-finance-view.test.ts` 改动前 8 过 20 不过（6 组因新模块不存在没跑完），改动后 78 过；`check-test-registry.sh` OK（726 / 66）。判定入口另放 `src/lib/quote/legacy-access.ts`（`finance-view.ts` 保持纯模块，见 design「实施记录」）。
  - 多维审查后（2026-11-29）：修订前 59 过 21 不过，现在 107 过；新加跳过 / 409 / 失败说法等句子与按原因换句、读取状态渲染、导出菜单、AI 面板展开「输出版本」等（见报告 §5）。
  - 挑错交叉验证后（对 `4a36d284`）：修订前 107 过 3 不过，现在 113 过（一键投标方案完成通知按实际完成的步骤拼、审计页整条是数组时按下标标「已隐藏」、接线断言）。

## 2. 旧报价单接口与报价 AI

- [x] 2.1 新增隔离库 + HTTP 测试 `src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`（规格的八种身份 + 不是项目成员的普通组织成员；旧报价单与报价引擎的报价各一份，用少见的数；本机假模型服务记请求）并注册进 `scripts/test-all.sh`；先在改动前的代码上跑，记下失败条数。再改 `src/app/api/projects/[id]/quotes/route.ts`（GET、POST）、`…/quotes/[quoteId]/route.ts`（GET、PATCH、DELETE）、`…/quotes/save-ai-draft/route.ts`、`…/quotes/[quoteId]/ai/review/route.ts`、`…/quotes/ai/generate-draft/route.ts`：第一步仍是项目读权限并紧接着检查结果，之后按 design D1–D4、D6、D10 判定、409 / 403、裁剪；列表查询加 `orgId: null`；PATCH 写行项时每行 `isInternal: false`（verify：`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts` 的列表（只有旧报价单）、详情、写、409、AI 两个接口、少见数字搜索、请求里标内部行（库里与返回都是否）用例全部通过，被拒请求假模型服务 0 次、有资格的人 1 次且请求正文与改动前相同、被拒后库不变；`npx tsx src/lib/projects/__tests__/project-routes-guard.test.ts` 全过）
  - 结果：`legacy-quote-finance-db.isolated.test.ts` 改动前 47 过 114 不过，改动后 161 过（含 2.2、3.1 的用例）；`project-routes-guard.test.ts` 98 过（开工前 98）。
  - 多维审查后：修订前 175 过 19 不过，现在 194 过（九种身份、别的项目的新版报价 404、只读成员动新版报价 409、PATCH 返回键集合、系统提示逐字比对、Muse 账本行、生产只读查询整段执行等）；`project-routes-guard.test.ts` 98 过。
  - 挑错交叉验证后：修订前 192 过 17 不过，现在 209 过（审计详情按项目财务名单判：销售报价折扣设置 / 营销经济模型 / organization 原样；授权判定可注入后「暂时无法确认」两种记录；Muse 用户原话、报错回复不替换；会计岗经 `project_bid_quote` 审查与起草）。

- [x] 2.2 审计日志详情：新增 `src/lib/audit/redact-finance.ts`（写死清单 + 键名兜底规则，递归对象与数组，返回被置空的键路径）与守卫测试 `src/lib/audit/__tests__/audit-detail-redaction.test.ts`（纯函数用例 + 用语法树扫全仓 `logAudit(` / `writeAuditLog(` 调用的 `beforeData` / `afterData` 字面量键，像金额的键须在「藏」或写明理由的「可见」名单里；传变量的调用列名单并核对），注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；`src/app/api/audit-logs/[id]/route.ts` 在原有权限检查之后按 design D11 判财务查看权并裁剪；`src/lib/quote-engine/service.ts:351` 另起新版的审计不再写 `sourceCost` / `sourceMargin`；`src/app/(main)/admin/audit-logs/page.tsx` 详情在 `costHidden` 时写「这条记录里的成本和毛利只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。」（verify：`npx tsx src/lib/audit/__tests__/audit-detail-redaction.test.ts` 退出码 0；隔离库测试里另起新版后项目管理员与组织管理员读审计详情 `sourceCost` / `sourceMargin` 为 `null`、负责人与持组织范围财务键的人读到原值、只读成员 403、新写的那条没有这两个键；先在改动前的代码上跑一次记下失败条数）
  - 结果：`audit-detail-redaction.test.ts` 改动前 0 过 6 不过（3 组因新模块不存在没跑完），改动后 20 过；隔离库测试里审计详情与另起新版的用例都过。审计详情只在真有值被置空时带 `costHidden` / `redactedPaths`；场景里持财务键的人用组织管理员 + accounting 岗位（规格已改，见 design「实施记录」）。
  - 多维审查后：修订前 21 过 4 不过，现在 28 过（Muse 账本行整段替换、按原因换句、gm / gp / expense / spend 词表、守卫递归与名单、13 处直写位置）。
  - 挑错交叉验证后：裁剪范围收回到带项目的行与项目财务名单（`AUDIT_FINANCE_TARGET_TYPES`）里的行；接口实现搬到 `src/lib/audit/detail-response.ts`（授权判定可注入）；修订前 21 过 5 不过，现在 42 过（名单与源码常量核对、范围判法、Muse 用户原话与只在带落地价时替换）。

## 3. 智能体报价技能与问青砚工具

- [x] 3.1 `src/lib/agent/skills/quote.ts`：按 `ctx.userId` 判财务查看权；review 的 `quoteId` 必须属于本项目；看不到时 review 不调模型、规则检查用「看不到成本」选项、带 `costHidden`，draft 跳过（不调模型、不写库，成功并带 `skipped` / `costHidden`，摘要「跳过报价草稿：……」），一键投标方案与投标准备流程的后续步骤照跑。`src/lib/agent-core/tools/project-skills.ts` 只对 `project_bid_quote`、`src/lib/agent-core/tools/enterprise-readonly.ts` 的 `project_get_project_quotes` 先用 `probeProjectAccess` 判项目读权限；后者按 design D7 裁剪 `profitMargin`（verify：同一隔离库测试的技能与工具用例通过——跨项目 `quoteId` 得「报价单不存在」，普通组织成员得「项目不存在或不属于当前组织」，只读成员三次请求假模型服务 0 次；`npx tsx src/lib/mention-gateway/__tests__/m2c-tool-policy.test.ts` 原样通过）
  - 结果：隔离库测试里技能与工具的用例都过；`m2c-tool-policy.test.ts` 105 过（开工前 105）。
  - 多维审查后：起草改为跳过、后续照跑；审查不指定只取旧报价单、指定新版报价回那句；FIX-21 测试修订前 150 过 3 不过，现在 153 过（两步流程、岗位预览）；`m2c-tool-policy.test.ts` 105 过。
  - 挑错交叉验证后：一键投标方案完成通知的摘要按实际完成的步骤拼（`run-step` 路由），FIX-21 测试修订前 153 过 2 不过，现在 155 过；技能起草按能看、接口起草按能编辑的理由写进 design D7。

## 4. 界面

- [x] 4.1 `src/components/quote/quote-editor.tsx`、`quote-summary-bar.tsx`、`quote-top-summary.tsx`、`quote-line-table.tsx`、`quote-ai-panel.tsx`、`project-quote-section.tsx` 按 `capabilities` / `costHidden` / `hintReason` 显示（design D8：两句话、没有成本价一栏 / 内部成本 / 利润率、不能编辑时只读、不出保存 / 确认 / AI 起草 / AI 自动流 / 新建报价，AI 深度审查按财务查看权显示（能看就出）、看不到成本时不出内部成本表；读取失败与 409 写原因和链接）；Excel 按能不能看成本选内容，菜单写「导出内部成本表（Excel）」或「导出 Excel」，PDF 项写「导出客户报价单（PDF）」（verify：`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts` 的编辑器四种状态、合计条、行项表、AI 面板、报价管理区块的渲染与源码断言通过；`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx` 与 `npx tsx src/lib/quote/__tests__/export-customer-pdf.test.ts`（FIX-26a 合并后）原样通过）
  - 结果：不连库测试的编辑器四种状态、合计条、行项表、顶部摘要、AI 面板、报价管理区块渲染与源码断言都过；`bid-page-v2.test.tsx` 101 过、`export-customer-pdf.test.ts` 32 过（开工前相同）。
  - 多维审查后：AI 深度审查按财务查看权出、失败写原因、409 中性底色与「用专业模式打开」、版本历史抽屉文字、Excel 文件名与第二张表；`bid-page-v2.test.tsx` 103 过（合入 BIDPAGE-6 后的数）、`export-customer-pdf.test.ts` 32 过、BIDPAGE-6 `quote-confirm` 66 / `quote-confirm-db` 79 / `quote-actions` 45 过。
  - 挑错交叉验证后：审计页 `AuditLogDataList` 整条是数组时按下标拼路径（`afterData[0]…`）。

## 5. 门禁

- [x] 5.1 全量门禁与既有不改期望（verify：开工前记下的模块测试通过数不减；`npm test` 失败清单与 CHAIN-2e 分支基线逐条相同；`npm run test:ci` PASS；`npm run typecheck` 退出码 0；`npm run lint:baseline` PASS；`bash scripts/check-test-registry.sh` 通过且 `ci/test-registry-baseline.txt` 没有新增行；`bash scripts/test-runtime-architecture.sh` 通过；`npx openspec validate legacy-quote-finance-gate --strict` valid；对 CHAIN-2e 分支 `git diff -- prisma/ vercel.json package.json package-lock.json` 为空）
  - 结果：开工前记下的模块测试通过数不减（98 / 43 / 59 / 105 / 101 / 32）；`npm test` 751/762，10 项与本机基线逐条相同，另 1 项 FIX-21 一键投标方案 DB 测试是本 change 的预期变化（用例已改，单独重跑 149 过，见报告 §5、§6）；`npm run test:ci` PASS；typecheck 0 错误；lint:baseline PASS（errors 38 / 基线 53）；测试注册 OK（726 / 66，基线文件没有新增行）；runtime-architecture PASS；`openspec validate --strict` valid；对 CHAIN-2e（`534049a3`）`git diff -- prisma/ vercel.json package.json package-lock.json` 为空。
  - 多维审查后：模块测试 98 / 43 / 59 / 105 / 103（合入 BIDPAGE-6 后）/ 32 不减；`npm test` 755/765，10 项与本机基线逐条相同；`npm run test:ci` PASS；typecheck 0；lint:baseline PASS；测试注册 OK（728 / 66）；runtime-architecture PASS；`openspec validate --strict` valid；归档演练 + 17、`--specs --strict` 163/163；prisma / vercel.json / package*.json 无差异。
  - 挑错交叉验证后（`b67d7a48`，全新库 `qy_full_fix26`）：模块测试 98 / 43 / 59 / 105 / 103 / 32 与 BIDPAGE-6 66 / 79 / 45 不减；`npm test` 760/770，10 项与本机基线逐条相同；`npm run test:ci` PASS；typecheck 0；lint:baseline PASS（38 / 53）；注册 732 / 66；runtime-architecture 9 过；`openspec validate legacy-quote-finance-gate --strict` valid、`openspec validate --specs --strict` 164/164；归档演练 165/165。

## 6. 报告与 TASKFLOW

- [x] 6.1 写 `docs/QINGYAN_FIX-26_REPORT.md` + 更新 TASKFLOW 状态列：把 `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 里「FIX-21 后续 8」那一行（核对时第 308 行）的 ID 由「待定」改成 FIX-26、写明本 change 与状态 `[~]`，描述里询价部分改指 FIX-26b；新增 FIX-26b 一行（状态 `[ ]`，待 Lucas 答 GATE ①，出口 #13–#17）；小问题各登记一行「待定」（GATE ⑨；「留给 GATE」③ 选 A 时只登记「PATCH 接受任意 status」与「AI 面板三个按钮没接线」两条）；CHAIN-2e 带进来的「legacy 报价接口收口」与「问青砚 `project_get_project_quotes`」两行「编号待定」状态写「并入 FIX-26」。报告含：出口表与每条的处理、GATE 结论、改动前失败条数与改后数字、门禁结果、合并后仍能拿到供应商原价的地方、**没有开关、合并即生效**、回退办法、「多维审查」一节留空；另写只读查询 `docs/acceptance/fix-26/prod-check.sql`（`orgId` 不为空的报价份数、近 90 天由非负责人建 / 改的旧报价单、带成本价的行数、审计里带 `sourceCost` 的行数 `SELECT count(*) FROM "AuditLog" WHERE "beforeData" LIKE '%"sourceCost"%';`、旧报价单里 `isInternal = true` 的行数：`SELECT count(*) FROM "QuoteLineItem" li JOIN "ProjectQuote" q ON q.id = li."quoteId" WHERE li."isInternal" AND q."orgId" IS NULL;`）（verify：`grep -n "^| FIX-26 |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 有且只有一行、状态列为 `[~]`；`grep -n "^| FIX-26b |" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 有一行、状态 `[ ]`；`grep -n "^| 待定 |.*FIX-21 后续 8" docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 无输出；`ls docs/QINGYAN_FIX-26_REPORT.md docs/acceptance/fix-26/prod-check.sql` 两个文件都在）
  - 结果：报告 `docs/QINGYAN_FIX-26_REPORT.md` 与 `docs/acceptance/fix-26/prod-check.sql` 已写；`^| FIX-26 |` 一行、状态 `[~]`；`^| FIX-26b |` 一行、状态 `[ ]`；`^| 待定 |.*FIX-21 后续 8` 无输出（那一行在 main 上已有独立的 `| FIX-26 |` 行，ID 改为「并入 FIX-26」而不是 FIX-26，见报告 §12）；CHAIN-2e 的两行「编号待定」写「并入 FIX-26」；两个小问题各一行「待定」。
