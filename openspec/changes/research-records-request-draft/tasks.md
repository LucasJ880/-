# Tasks：查不到金额就去申请公开（TREE-7）

- [x] 1. 纯函数 `records-request.ts`：触发判断（D1）、预填（D2：采购方、编号归一去重与上限、年份范围、辖区推断表、缺口句、`autoDraftKey`）。verify：`npx tsx src/lib/tender-research-tree/__tests__/research-records-request-pure.test.ts` 全过。
- [x] 2. 接口 `src/app/api/projects/[id]/research-tree/records-request/route.ts`：第一步项目写权限守卫（FIX-21 写法）→ 开关 404 → PROC-1 就绪 409 → 组织成员 403 → 树与支的校验 → 调用 `createRequestDraft`（`autoDraftKey` 去重）；错误只回固定中文句或 PROC-1 的中文句。verify：`research-records-request-db.isolated.test.ts` 全过；`npx tsx src/lib/projects/__tests__/project-routes-guard.test.ts` 过。
- [x] 3. 读取接口 `view.ts` 加每支的起草信息（预填与已建草稿号）；卡片 `research-tree-card.tsx` 加按钮、确认框、跳转与已建链接。verify：`npx tsx src/components/tender-intel/__tests__/research-tree-card.test.tsx` 全过（含新用例）；`research-trunk-view-db.isolated.test.ts` 照旧全过。
- [x] 4. 测试注册：两个新测试进 `scripts/test-all.sh`，纯函数另进 `scripts/test-ci-unit.sh`。verify：`bash scripts/check-test-registry.sh` 通过。
- [x] 7. 多维审查后修改（七个维度，逐条去向见报告 §5）：只有可信来源替换 PROC-1 正文的方括号（采购方、编号白名单、近 10 年、标题「往期合同资料」、缺口句全角）；辖区按联邦数据 → 机关 → 网址 → 所在地、冲突与认不出由人在对话框里选、市级机关提醒；没核实的金额不算有；每个项目一张；接口不吞读取错误、组织校验原样转、canDraft、建草稿函数自己过闸、文案；卡片一行上的小字、对话框、正在起草、只读提示；测试补开关不设 / 名单外、被拒、停在中途的重查树、DB 测试进 test-ci-unit。verify：纯函数、DB、卡片三个测试全过；`openspec validate research-records-request-draft --strict` 过。
- [ ] 5. 全量门禁（新库）：`npm test`、`npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`bash scripts/test-runtime-architecture.sh`、`openspec validate research-records-request-draft --strict`、`openspec validate --specs --strict`。verify：失败项逐条在 main 新库基线的失败项里，新增测试全过。
- [ ] 6. 写 `docs/QINGYAN_TREE-7_REPORT.md` + TASKFLOW 状态列（TREE-7 → `[~]`）+ 更新 `docs/QINGYAN_TREE_HANDOFF.md`。verify：`git diff --stat` 里有这三份文档。
