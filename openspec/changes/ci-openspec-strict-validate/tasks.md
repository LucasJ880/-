## 1. CI

- [x] 1.1 `.github/workflows/ci.yml`：在 Typecheck 之后加「OpenSpec 主规格严格校验」（`id: openspec_specs`，`continue-on-error: true`，命令与两个环境变量见规格），结果进「Publish step outcomes」与「Fail job if any required check failed」（verify：本机用同一命令跑 main 的主规格退出码 0；在临时副本里把一条要求加长到 500 字以上，退出码非 0）

## 2. 测试

- [x] 2.1 新增 `src/lib/release/__tests__/ci-openspec-gate.test.ts`，注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（verify：`npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts` 全过；`bash scripts/check-test-registry.sh` OK）

## 3. 门禁与收尾

- [ ] 3.1 门禁（verify：`env -u DATABASE_URL -u DIRECT_URL npm run test:ci` PASS；`npm run typecheck`；`npm run lint:baseline` PASS；`openspec validate ci-openspec-strict-validate --strict`；`git diff origin/main -- prisma/ package.json package-lock.json` 为空）
- [ ] 3.2 写 `docs/QINGYAN_CHAIN-4d_REPORT.md` + 更新 TASKFLOW（verify：报告含多维审查与门禁结果、留给 GATE 的问题（D3）；TASKFLOW 情报串联表 CHAIN-4c 行后新增 CHAIN-4d 一行为 `[~]`）
