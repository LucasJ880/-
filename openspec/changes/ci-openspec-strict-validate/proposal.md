# Proposal：CI 加跑 OpenSpec 主规格严格校验（CHAIN-4d）

TASKFLOW：CHAIN-4d（新增一行；Phase F（续）— 情报串联的后续；CHAIN-4c 报告 `docs/QINGYAN_CHAIN-4c_REPORT.md` §5 列的后续，交接文档第四十六次 §0.5h「第四十五次之后还有什么」第 2 条；Lucas 2026-11-29 让本会话做）。不触碰 muse-bridge，无受影响的 Muse 意图。

## Why

CHAIN-4a 归档（LucasJ880/-#527）把一条主规格要求撑到 522 字，`openspec validate --specs --strict` 因此不过，过了两周、靠 CHAIN-4c 手工发现才修好——CI 从来不跑这条校验。把它放进 CI 的必过项，主规格一不合规就在 PR 上变红。

## What Changes

- 在 `.github/workflows/ci.yml` 的 `verify` 任务里加一步「OpenSpec 主规格严格校验」（`id: openspec_specs`），运行 `npx --yes @fission-ai/openspec@1.15.0 validate --specs --strict --no-interactive`；版本钉死为 1.15.0（与 `CLAUDE.md` 的项目事实一致）。
- 这一步设 `OPENSPEC_TELEMETRY: "0"` 与 `DO_NOT_TRACK: "1"`，不向 OpenSpec 发送使用数据、不做版本检查。
- 把这一步的结果写进「Publish step outcomes」，并加进「Fail job if any required check failed」的必过条件：校验失败时整个 CI 失败。
- 新增静态测试 `src/lib/release/__tests__/ci-openspec-gate.test.ts`（读 `ci.yml` 断言上面三条），注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。

## Out of scope

- 不校验进行中的 change（`--changes`）：PR 里可能带着还在写的四件套；要不要也进 CI 留给 GATE（design D3）。
- 不把 OpenSpec 加进 `package.json` 依赖（会改 `package-lock.json`，见 design D2）。
- 不改任何主规格、业务代码与界面；不改 `CLAUDE.md` 与 `openspec/config.yaml`。
- 不加本地 npm 脚本：本地照旧用全局装的 `openspec validate --specs --strict`。

## Capabilities

### New Capabilities

- `qa/spec-validation`：CI 对主规格做严格校验，失败即 CI 失败；校验不发使用数据。

### Modified Capabilities

无。

## Impact

- `.github/workflows/ci.yml`（加一步、两处条件）；`src/lib/release/__tests__/ci-openspec-gate.test.ts`（新）；`scripts/test-all.sh`、`scripts/test-ci-unit.sh`（各加一行）。
- CI 每次多下载一次 `@fission-ai/openspec@1.15.0`（约几秒到十几秒）。
- 零 schema；没有开关；合并即对之后的每个 PR 生效。
