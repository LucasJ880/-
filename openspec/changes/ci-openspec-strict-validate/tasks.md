## 1. CI

- [x] 1.1 `.github/workflows/ci.yml`：在 Typecheck 之后加 `OpenSpec validate (main specs, strict)`（`id: openspec_specs`，`continue-on-error: true`、`timeout-minutes: 5`，两个环境变量、run 块两行与失败提示见规格），结果进「Publish step outcomes」与「Fail job if any required check failed」（含 `OpenSpec gate = …` 一行与成功的最后一句）（verify：本机照这两条命令跑 main 的主规格退出码 0；在副本里把一条要求加长到 500 个字符以上，退出码 1 并输出 `::error::`）
- [x] 1.2 新增 `ci/openspec/package.json`（只依赖 `@fission-ai/openspec` 1.15.0）与 `npm install --package-lock-only --ignore-scripts` 生成的 `package-lock.json`；`.gitignore` 加 `/ci/openspec/node_modules`（verify：`npm ci --prefix ci/openspec --ignore-scripts` 装出 57 个包；`git status` 里没有 `ci/openspec/node_modules`）

## 2. 测试

- [x] 2.1 新增 `src/lib/release/__tests__/ci-openspec-gate.test.ts`，注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（verify：`npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts` 25 条全过、design「验证方式」的变异各自变红；`bash scripts/check-test-registry.sh` OK）

## 3. 门禁与收尾

- [ ] 3.1 门禁（verify：`env -u DATABASE_URL -u DIRECT_URL -u DATABASE_ENVIRONMENT npm run test:ci` PASS；`npm test` 与 main 基线相同；`npm run typecheck`；`npm run lint:baseline` PASS；`openspec validate ci-openspec-strict-validate --strict`；归档演练后 `openspec validate --specs --strict` 全过；`git diff origin/main -- prisma/ package.json package-lock.json` 为空）
- [ ] 3.2 写 `docs/QINGYAN_CHAIN-4d_REPORT.md` + 更新 TASKFLOW（verify：报告含多维审查与门禁结果、留给 GATE 的问题（D3）；TASKFLOW 情报串联表 CHAIN-3c 行之后新增 CHAIN-4d 一行为 `[~]`，另登记一行「待定」：CI 既有各步的加固）
