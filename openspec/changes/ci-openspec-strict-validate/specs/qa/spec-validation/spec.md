## ADDED Requirements

### Requirement: CI 对主规格做严格校验
`.github/workflows/ci.yml` 的 `verify` 任务 SHALL 有一步 `id: openspec_specs`，运行 `npx --yes @fission-ai/openspec@1.15.0 validate --specs --strict --no-interactive`（版本 SHALL 钉死为 1.15.0，与 `CLAUDE.md` 一致）。这一步的结果 SHALL 写进「Publish step outcomes」，并 SHALL 是「Fail job if any required check failed」的必过条件之一：任何一份主规格不过严格校验（例如一条要求正文超过 500 字），CI SHALL 失败。

#### Scenario: 主规格全部合规
- **WHEN** `openspec/specs/**` 每一份主规格都通过严格校验
- **THEN** `npx --yes @fission-ai/openspec@1.15.0 validate --specs --strict --no-interactive` 以退出码 0 结束，`openspec_specs` 这一步成功，不影响其余必过项的判定

#### Scenario: 一条要求超过 500 字
- **WHEN** 某份主规格有一条要求正文超过 500 字
- **THEN** 同一命令以非零退出码结束，`openspec_specs` 这一步失败，「Fail job if any required check failed」以退出码 1 结束

#### Scenario: CI 配置的静态断言
- **WHEN** 运行 `npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts`
- **THEN** 它断言 `ci.yml` 里有这一步、命令与版本逐字相同、结果进了发布与必过条件，全部通过

### Requirement: 规格校验不发使用数据
`openspec_specs` 这一步 SHALL 设环境变量 `OPENSPEC_TELEMETRY: "0"` 与 `DO_NOT_TRACK: "1"`，SHALL NOT 需要数据库、密钥或任何仓库机密；`scripts/test-ci-unit.sh` 与 `scripts/test-all.sh` SHALL 运行上面的静态断言。

#### Scenario: 遥测与版本检查关闭
- **WHEN** 运行 `npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts`
- **THEN** 它断言这一步带着上面两个环境变量、没有引用 `secrets.`，并断言两个测试入口脚本都注册了它
