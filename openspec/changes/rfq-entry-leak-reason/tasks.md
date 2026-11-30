# Tasks：询价入口如实给出 identity_leak / sensitive_leak（FIX-27）

## 1. 先让真实入口的测试变红

- [ ] 1.1 新增隔离库测试 `src/lib/tender-rfq/__tests__/web-entry-leak-db.isolated.test.ts`：经真实入口路由（`GET …/tender-rfq/entry`）、网页送审路由（选一家在用且有邮箱的供应商、不填补充栏目）、下一步路由（`GET …/next-step`）与自动起草服务读真实项目——要求含采购方名称、含内部敏感词、两者都含、我方抬头含 `Budget`、只有投保 / 提交类要求（其中一条含采购方名称）、要求都没确认、干净项目、授权邮箱未连接时的先后；断言入口 `state` 不含命中的原文、采购方名称那个项目的整个入口响应不含它、调用前后轮次与审批卡数不变、入口与网页送审的原因码与说明一致、下一步卡片的原因引用入口那句；自动起草对命中的项目给 `IDENTITY_LEAK`（说明与入口相同）/ `SENSITIVE_LEAK`（它原有的那句）、`quiet` 为 false、不建轮次与卡。同时注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；verify：在改动之前的代码上本地隔离库运行，`identity_leak`、`sensitive_leak` 与自动起草的断言失败、其余通过（输出记进报告）；`bash scripts/check-test-registry.sh` 输出 OK

## 2. 修

- [ ] 2.1 `src/lib/tender-rfq/build.ts`：导出「把要求分成行项与排除项」的纯函数，`buildRfqDocument` 改为调用它；`src/lib/tender-rfq/__tests__/build.test.ts` 补对照（成功时行项与排除项与 `doc.lineItems` / `doc.excluded` 逐项相同；命中敏感词、命中身份信息时行项数大于 0；只有非供应商侧或未确认的要求时为 0）；verify：`npx tsx src/lib/tender-rfq/__tests__/build.test.ts` 全部通过
- [ ] 2.2 `src/lib/tender-rfq/web-entry.ts`：传给入口判定的已确认要求数改用 2.1 的函数，`preview` 取值不变；verify：1.1 的测试全部通过；`web-entry-pure.test.ts`、`auto-draft-pure.test.ts`、`supplier-identity-guard-db.isolated.test.ts`、`auto-draft-db.isolated.test.ts`、`supplier-groups-db.isolated.test.ts`、`analysis-update-note-db.isolated.test.ts`、`rfq-timing-settings-db.isolated.test.ts`、`decision-gates-db.isolated.test.ts`、`import-leads-db.isolated.test.ts`、`web-next-step.test.ts`、`web-next-step-db.isolated.test.ts` 全部通过；`git diff --quiet origin/main -- src/lib/tender-rfq/web-entry-pure.ts src/lib/tender-rfq/auto-draft-pure.ts src/lib/tender-rfq/attachment-view.ts` 退出码 0；`npm run typecheck` 退出码 0

## 3. 核对

- [ ] 3.1 变异核对：逐个引入坏改动（加载器改回 `built.ok ? … : 0`；共用函数不再排除非供应商侧类别；共用函数不再排除未确认的要求；入口改把命中原文写进说明），每个都要有测试变红；verify：报告里逐条写明哪个测试、哪条断言变红
- [ ] 3.2 与 BIDPAGE-2 的合并核对：在临时 worktree 里把本分支与 `origin/claude/laughing-curie-2b9s1v` 合并；verify：合并无冲突；那边的 `src/lib/bid-page-v2/__tests__/sourcing.test.ts` 与 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts` 全部通过；临时脚本确认新页面开关开着时入口对含采购方名称的项目给 `identity_leak`、出路「去「招标要求」检查」（结果记进报告，临时文件不提交）
- [ ] 3.3 多维审查（正确性与回归、安全 / 隐私与八条硬纪律、规格—代码—测试一致性、使用流畅与文案、测试有效性，各一个子 agent）并逐条核实处理；verify：报告「多维审查」一节列出每个维度的结论与每条意见的处理；修复后重跑 2.2 的测试
- [ ] 3.4 门禁：verify：`npm run lint:baseline` PASS；`bash scripts/test-runtime-architecture.sh` PASS；`npm run test:ci` 输出 `CI unit subset PASS`；`npm test` 全量的失败名单与同一时刻 `origin/main` 的基线相同；`openspec validate rfq-entry-leak-reason --strict` valid

## 4. 交接

- [ ] 4.1 写 `docs/QINGYAN_FIX-27_REPORT.md` + 在 `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md`「Phase F（续）— 情报串联」新增 FIX-27 一行并更新状态列；verify：TASKFLOW 里有 FIX-27 一行，状态 `[G]`；报告写明复现、修法、测试输出、变异核对、BIDPAGE-2 合并核对、多维审查与门禁结果

## Workflow follow-up

- 开 PR（一个 change = 一个 PR；正文含「多维审查」一节）——等用户明确要求再开。
- PR 合并后 `/opsx:archive rfq-entry-leak-reason --yes`（独立小 PR）：增量合入 `openspec/specs/tender/rfq-web-entry` 与 `openspec/specs/tender/rfq-auto-draft`，TASKFLOW 的 FIX-27 改为 `[x]`。
- 告知 BIDPAGE-2：合并后它的 `sourcing-db.isolated.test.ts` 可以把「新页面开关开着、命中招标身份」改回经入口断言，proposal 出入第 10 条可以删。
- 报告与 TASKFLOW 登记三条后续（proposal Out of scope）：命中不在要求里时入口与送审的说法与出路；只有不面向供应商的已确认要求时的说法与下一步卡片的计数；自动起草与入口的出路名称不同。
