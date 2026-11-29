# Tasks：直接问采购方（TREE-8）

- [x] 1. 纯函数 `buyer-question.ts`：触发（D1）、提问截止日（D2，多伦多日期，用 `src/lib/time/core.ts` 的工具）、问题与邮件模板（D3）。verify：`npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-pure.test.ts` 全过。
- [x] 2. RFI 导出：`rfi-export.ts` 加来源 `research`、翻译只送没有英文的项、来源列写法；`generate-docs.ts` 的 owner_clarification 取最新一棵调研树（含沿用）的那一条（开关关 / 不触发 / 过截止日不加）。verify：纯函数测试里 `buildRfiItems` 与翻译请求的用例过；`grep -rn "rfi-export" scripts/test-all.sh` 里既有的测试照旧全过。
- [x] 3. 读取接口 `view.ts` 往期同标一支加 `buyerQuestion`；卡片 `research-tree-card.tsx` 加「直接问采购方」（问题、邮件草稿、复制按钮、两句说明）。verify：`npx tsx src/components/tender-intel/__tests__/research-tree-card.test.tsx` 全过（含新用例）。
- [x] 4. 隔离库测试 `research-buyer-question-db.isolated.test.ts`（读取、改截止日、导出 HTML、开关关、整库无出站）。verify：用隔离库跑通过。
- [x] 5. 测试注册：两个新测试进 `scripts/test-all.sh`，纯函数另进 `scripts/test-ci-unit.sh`。verify：`bash scripts/check-test-registry.sh` 通过。
- [ ] 6. 全量门禁（新库）：`npm test`、`npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`bash scripts/test-runtime-architecture.sh`、`openspec validate research-buyer-question --strict`、`openspec validate --specs --strict`。verify：失败项逐条在 main 新库基线的失败项里，新增测试全过。
- [ ] 7. 写 `docs/QINGYAN_TREE-8_REPORT.md` + TASKFLOW 状态列（TREE-8 → `[~]`）+ 更新 `docs/QINGYAN_TREE_HANDOFF.md`。verify：`git diff --stat` 里有这三份文档。
