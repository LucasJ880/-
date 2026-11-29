# Design：CI 加跑 OpenSpec 主规格严格校验（CHAIN-4d）

## Context

- `openspec validate --specs --strict` 是 CLAUDE.md 里 GATE 的一项，但 CI（`.github/workflows/ci.yml`）只跑 Prisma 校验、ESLint 基线、类型检查、`test:ci` 与构建。CHAIN-4a 归档把一条要求撑到 522 字后，靠 CHAIN-4c 手工发现才修好（`docs/QINGYAN_CHAIN-4c_REPORT.md` §5 把「CI 加跑」列为后续）。
- 2026-11-29 main `8a866cd8` 上本机实跑：`openspec validate --specs --strict` 162 / 162 通过——加进必过项不会让现有 PR 变红。
- OpenSpec 1.15.0 自带匿名遥测与版本检查（`dist/telemetry/`，发往 `edge.openspec.dev`）；在 CI 环境里默认不发，`OPENSPEC_TELEMETRY` 不是 on 值或 `DO_NOT_TRACK` 已设也不发（`dist/telemetry/opt-out.js`）。包没有 install / postinstall 脚本。

## Goals / Non-Goals

- 目标：主规格不合规时 PR 上 CI 变红；与本地命令同一版本、同一参数。
- 不做：校验进行中的 change；把 OpenSpec 加进项目依赖；改 `test:ci` 本身。

## Decisions

### D1：单独一步，进必过条件

在「Typecheck」之后、「Unit tests (CI subset)」之前加一步，`continue-on-error: true`（与既有各步同一写法，好让后面各步照跑、一次收齐结果），结果写进「Publish step outcomes」，并加进最后一步的必过条件。

- 备选 A：塞进 `scripts/test-ci-unit.sh`。否决：那个脚本本地也跑，本地没有网络或没装 OpenSpec 时会失败；而且它的失败混在几百个测试里不好认。
- 备选 B：单独一个 job。否决：要再装一次依赖（`npm ci` 约一分钟），而这一步不需要依赖。

### D2：用 `npx` 钉死版本，不加进 `package.json`

`npx --yes @fission-ai/openspec@1.15.0 …`：版本写死，与 `CLAUDE.md`「`@fission-ai/openspec@1.15.0`」一致；升级时两处一起改（静态断言会提醒）。

- 备选：加成 devDependency。否决：改 `package-lock.json`（与并行的分支冲突面大），`npm ci` 也会变慢；OpenSpec 只在这一步用。
- 备选：`npx openspec`（不写版本）。否决：会拿到最新版，校验规则可能变，同一份规格本地过、CI 不过。

### D3：只校验主规格，不校验进行中的 change（留给 GATE）

本次只跑 `--specs`。进行中的 change 也有 GATE 要求（`openspec validate <change>`），但 PR 里可能带着还没写完的四件套，`--changes` 进必过项会挡住「先推四件套给人看」的做法。推荐：先只校验主规格；要不要也加 `--changes --strict`，由 GATE 定。

### D4：遥测与版本检查显式关闭

CI 环境里 OpenSpec 本来就不发，仍显式设 `OPENSPEC_TELEMETRY: "0"`、`DO_NOT_TRACK: "1"`：不依赖它对「是不是 CI」的判断，也让读 workflow 的人一眼看出这一步不往外发数据。

### D5：静态断言

`src/lib/release/__tests__/ci-openspec-gate.test.ts` 只读文件、不连库、不联网：断言 `ci.yml` 里有 `id: openspec_specs` 这一步、命令逐字、两个环境变量、没有 `secrets.`、结果进了发布与必过条件；并断言两个测试入口脚本都注册了它自己。放在 `src/lib/release/__tests__/` 是为了受第 8 条测试注册约束。

## 与八条硬纪律的关系

1. 零 schema：不改 `prisma/`。
2. 出站先审批：不涉及业务出站；CI 多下载一个 npm 包，遥测与版本检查显式关闭（D4）。
3. 禁止第三套队列：不涉及。
4. 脱敏：不涉及。
5. 不爬登录页：不访问任何网站。
6. 邮箱分离：不涉及。
7. 确定性优先：不调用模型。
8. 测试注册：新测试注册进 `scripts/test-all.sh`，也进 `scripts/test-ci-unit.sh`。

## Risks / Trade-offs

- npm 源不可用时这一步失败、CI 变红：与 `npm ci` 同一风险，重跑即可。
- 有人在主规格里留下超长要求（例如归档时）后，之后每个 PR 都会红，直到修好——这正是要的效果；归档 PR 本身先红。

## Migration Plan

合并即生效；之后每个 PR 与 push 到 main 都跑这一步。回滚：删掉这一步与两处条件。
