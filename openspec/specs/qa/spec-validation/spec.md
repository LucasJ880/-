# qa/spec-validation Specification

## Purpose
CI 对 `openspec/specs/**` 的主规格做严格校验，任何一份不合规（例如一条要求正文超过 500 个字符）时 PR 上的 CI 变红；校验用的 OpenSpec 版本与整棵依赖树锁定在仓库里，不跑安装脚本、不外发数据。

## Requirements

### Requirement: CI 对主规格做严格校验
`.github/workflows/ci.yml` 的 `verify` 任务 SHALL 在 Typecheck 之后、Unit tests (CI subset) 之前有一步 `OpenSpec validate (main specs, strict)`（`id: openspec_specs`），依次运行 `npm ci --prefix ci/openspec --ignore-scripts --no-audit --no-fund` 与 `ci/openspec/node_modules/.bin/openspec validate --specs --strict --no-interactive`；前者失败时 SHALL 输出以 `::error::安装 OpenSpec` 开头的一行，后者失败时 SHALL 输出以 `::error::OpenSpec 主规格严格校验没过` 开头、含本地复现命令的一行，两种都 SHALL 以退出码 1 结束这一步。

#### Scenario: 主规格全部合规
- **WHEN** `openspec/specs/**` 每一份主规格都通过严格校验
- **THEN** 这一步的两条命令都以退出码 0 结束，`openspec_specs` 成功

#### Scenario: 一条要求超过 500 个字符
- **WHEN** 某份主规格有一条要求正文超过 500 个字符
- **THEN** `openspec validate --specs --strict --no-interactive` 以非零退出码结束，这一步输出那行 `::error::` 并以 1 结束；其后的 Unit tests 与 build 照跑（`continue-on-error: true`）

### Requirement: 校验工具锁定且不外发数据
`ci/openspec/package.json` SHALL 只依赖 `@fission-ai/openspec` 的精确版本 1.15.0（与 `CLAUDE.md` 一致），同目录的 `package-lock.json` SHALL 锁住整棵依赖树、每个包带完整性哈希且来自 `https://registry.npmjs.org/`；`ci.yml` SHALL NOT 用 `npx` 现装 OpenSpec。`openspec_specs` 这一步 SHALL 只有 `name`、`id`、`continue-on-error`、`timeout-minutes: 5`、`env`、`run` 这些键，`env` SHALL 恰好是 `OPENSPEC_TELEMETRY: "0"` 与 `DO_NOT_TRACK: "1"`，SHALL NOT 引用 `secrets.`、`github.token` 或 `GITHUB_TOKEN`。

#### Scenario: 锁文件与这一步的设置
- **WHEN** 运行 `npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts`
- **THEN** 它断言 `ci/openspec/package.json` 只依赖 1.15.0、锁文件每个包都有 sha512 哈希且下载地址与包名和版本对得上、没有带安装脚本的包、这一步的键与 `env` 恰好是上面这些且不用机密，全部通过

### Requirement: CI 结果的发布与判定
「Publish step outcomes」SHALL 输出 `openspec_specs=<结果>` 一行；「Fail job if any required check failed」（自己 SHALL NOT 带 `continue-on-error`）SHALL 在 `openspec_specs` 不是 success（含 failure / skipped / cancelled）时以非 0 结束，失败时 SHALL 多输出一行以 `OpenSpec gate = openspec validate --specs --strict` 开头、写出步名的说明，全部通过时最后一句 SHALL 是 `All required CI checks passed (eslint baseline + typecheck + openspec specs + test:ci + build).`。静态断言 SHALL 注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。

#### Scenario: 判定与注册的静态断言
- **WHEN** 运行 `npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts`
- **THEN** 它断言 run 块逐行相同（末尾加 `|| true` 即失败）、两句输出逐字相同、两个测试入口脚本都注册了它（注释掉的不算），并把 Fail job 的脚本代入各步结果真跑一遍 bash：全部 success 时退出码 0，`openspec_specs` 为 failure / skipped / cancelled 时非 0，全部通过
