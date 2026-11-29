# Tasks：直接问采购方（TREE-8）

- [x] 1. 纯函数 `buyer-question.ts`：触发（D1）、提问截止日（D2，多伦多日期，用 `src/lib/time/core.ts` 的工具）、问题与邮件模板（D3）。verify：`npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-pure.test.ts` 全过。
- [x] 2. RFI 导出：`rfi-export.ts` 只加来源 `research` 与来源列写法（建清单与翻译与 TREE-5 逐字一致）；`generate-docs.ts` 的 owner_clarification 先判开关、开着才在 try 里取最新一棵调研树（含沿用）的那一条，有这一条时备忘录与分析 max 19 → 原样翻译 → 追加这一条（开关关 / 不触发 / 过截止日与原来逐字一致）。verify：纯函数测试里源码段落与 TREE-5 一致、翻译请求里没有这一条；`grep -rn "rfi-export" scripts/test-all.sh` 里既有的测试照旧全过。
- [x] 3. 读取接口 `view.ts` 往期同标一支加 `buyerQuestion`；卡片 `research-tree-card.tsx` 往期同标那一行旁写「· 可问采购方」，网格下方通栏「直接问采购方（往期同标）」（问题、英文问题、邮件草稿、两个复制按钮、说明）。verify：`npx tsx src/components/tender-intel/__tests__/research-tree-card.test.tsx` 全过（含新用例）。
- [x] 4. 隔离库测试 `research-buyer-question-db.isolated.test.ts`（读取、验收 13 原样、改截止日、导出 HTML、三种关法逐字一致、满 20 条留位置、翻译请求里没有这一条、整库无出站）。verify：用隔离库跑通过。
- [x] 5. 测试注册：两个新测试进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（隔离库测试没有库时跳过）。verify：`bash scripts/check-test-registry.sh` 通过。
- [ ] 6. 全量门禁（新库）：`npm test`、`npm run test:ci`、`npm run typecheck`、`npm run lint:baseline`、`bash scripts/test-runtime-architecture.sh`、`openspec validate research-buyer-question --strict`、`openspec validate --specs --strict`。verify：失败项逐条在 main 新库基线的失败项里，新增测试全过。
- [ ] 7. 写 `docs/QINGYAN_TREE-8_REPORT.md` + TASKFLOW 状态列（TREE-8 → `[~]`）+ 更新 `docs/QINGYAN_TREE_HANDOFF.md`。verify：`git diff --stat` 里有这三份文档。
