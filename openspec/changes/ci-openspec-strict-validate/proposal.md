# Proposal：CI 加跑 OpenSpec 主规格严格校验（CHAIN-4d）

TASKFLOW：CHAIN-4d（新增一行；Phase F（续）— 情报串联的后续）。不触碰 muse-bridge，无受影响的 Muse 意图。

来源：

- `docs/QINGYAN_CHAIN-4c_REPORT.md` §5 列的后续「CI 加跑 `openspec validate --specs --strict`」；
- `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` §0.5h「第四十五次之后还有什么」第 2 条；
- Lucas 2026-11-29 指派本会话做（并授权按推荐定、审查无阻断后合并）。

## Why

CHAIN-4a 归档（LucasJ880/-#527，2026-11-19）把一条主规格要求撑到 522 个字符，`openspec validate --specs --strict` 因此不过，三天后才靠 CHAIN-4c 手工发现——CI 从来不跑这条校验。把它放进 CI 的必过项，主规格一不合规就在 PR 上变红。

## What Changes

- 在 `.github/workflows/ci.yml` 的 `verify` 任务里、Typecheck 之后加一步 `OpenSpec validate (main specs, strict)`（`id: openspec_specs`）：先 `npm ci --prefix ci/openspec --ignore-scripts --no-audit --no-fund`，再运行 `ci/openspec/node_modules/.bin/openspec validate --specs --strict --no-interactive`；安装或校验失败时各打一行 `::error::`（校验那一行写明看哪里、本地怎么复现）并以 1 退出。
- 给这一步设 `OPENSPEC_TELEMETRY: "0"`、`DO_NOT_TRACK: "1"`、`timeout-minutes: 5`、`continue-on-error: true`。
- 新增 `ci/openspec/package.json`（只依赖 `@fission-ai/openspec` 1.15.0，与 `CLAUDE.md` 一致）与它的 `package-lock.json`（整棵依赖树 57 个包，每个带完整性哈希）；`.gitignore` 加 `/ci/openspec/node_modules`。
- 把这一步的结果写进「Publish step outcomes」，加进「Fail job if any required check failed」的必过条件，失败说明加一行 `OpenSpec gate = …`，成功的最后一句加上 `openspec specs`。
- 新增静态测试 `src/lib/release/__tests__/ci-openspec-gate.test.ts`（逐行断言上面各条、这一步的键白名单、锁文件与测试注册，并把 Fail job 的脚本代入各步结果用 bash 真跑），注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。

## Out of scope

- 不校验进行中的 change（`--changes`）：见 design D3，列为 GATE 待决问题。
- 不把 OpenSpec 加进根目录 `package.json`（见 design D2）。
- 不改任何主规格、业务代码与界面；不改 `CLAUDE.md`、`openspec/config.yaml`。
- 不改 CI 里既有各步：`actions/checkout@v4` / `setup-node@v4` 钉到提交哈希、checkout 加 `persist-credentials: false`、ESLint baseline 失败时后面各步被跳过、`scripts/check-test-registry.sh` 把注释掉的注册也算数——都是既有问题，在 TASKFLOW 登记一行「待定」另做。

## Capabilities

### New Capabilities

- `qa/spec-validation`：CI 对主规格做严格校验，失败即 CI 失败；校验工具的版本与整棵依赖树锁定，不跑安装脚本、不外发数据。

### Modified Capabilities

无。

## Impact

- `.github/workflows/ci.yml`（加一步、三处判定与输出）；`ci/openspec/package.json`、`ci/openspec/package-lock.json`（新）；`.gitignore`（一行）；`src/lib/release/__tests__/ci-openspec-gate.test.ts`（新）；`scripts/test-all.sh`、`scripts/test-ci-unit.sh`（各一行）。
- CI 每次多装 57 个小包（本机约 1–2 秒，校验约 3 秒）。
- 零 schema；没有开关；合并即对之后的每个 PR 与 push 到 main 生效。
