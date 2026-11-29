# Design：CI 加跑 OpenSpec 主规格严格校验（CHAIN-4d）

## Context

- `openspec validate --specs --strict` 是 `CLAUDE.md` 里 GATE 的一项，但 CI（`.github/workflows/ci.yml`）只跑 Prisma 校验、ESLint 基线、类型检查、`test:ci` 与构建。CHAIN-4a 归档（#527，2026-11-19）把一条要求撑到 522 个字符后，三天后才靠 CHAIN-4c 手工发现（`docs/QINGYAN_CHAIN-4c_REPORT.md` §5 把「CI 加跑」列为后续）。
- 本机实跑：main `8a866cd8` 上 162 / 162 通过，`96113ce4` 上 163 / 163 通过——加进必过项不会让现有 PR 变红。
- OpenSpec 1.15.0：严格模式下 WARNING 也算失败（一条要求正文超过 500 个字符就是 WARNING），批量校验有失败时退出码 1；一份主规格都没有时打印 `No items found to validate.` 并以 0 退出。自带匿名遥测（发往 `edge.openspec.dev`）与版本检查；`CI` 已设、`OPENSPEC_TELEMETRY` 不是 on 值或 `DO_NOT_TRACK` 已设时都不发；版本检查只在 `--version --check` 与 `update` 时跑。包本身没有安装脚本，但 12 个直接依赖里 11 个是 `^` 区间（`cross-spawn` 是精确版本）、包里没有 shrinkwrap。

## Goals / Non-Goals

- 目标：主规格不合规时 PR 上 CI 变红；CI 与本地用同一版本、同一棵依赖树；失败时一眼看出去哪里看、本地怎么复现。
- 不改：根目录 `package.json` / `package-lock.json`；`scripts/test-ci-unit.sh` 的已有内容（只在 `drift.test.ts` 后加一行）；`CLAUDE.md`；`openspec/config.yaml`；CI 里既有各步（Checkout、Setup Node.js、Install dependencies、Guard、Prisma、Lint、ESLint baseline、Typecheck、Unit tests、build）的写法。

## Decisions

### D1：单独一步，进必过条件

在 Typecheck 之后、Unit tests (CI subset) 之前加一步，`continue-on-error: true`（与 Typecheck / Unit tests / build 同一写法，好让后面各步照跑、一次收齐结果），`timeout-minutes: 5`（npm 卡住时不用等 job 级的 45 分钟），结果写进「Publish step outcomes」，并加进最后一步的必过条件。

- 备选 A：塞进 `scripts/test-ci-unit.sh`。否决：那个脚本本地也跑，本地没装 OpenSpec 时会失败；失败也混在几百个测试里不好认。
- 备选 B：单独一个 job。否决：要再 checkout、再装 Node，而这一步只需要 57 个小包。

### D2：OpenSpec 与整棵依赖树锁在 `ci/openspec/`，`npm ci --ignore-scripts`

`ci/openspec/package.json` 只依赖 `@fission-ai/openspec` 1.15.0；同目录的 `package-lock.json`（lockfileVersion 3）锁住 57 个包与各自的完整性哈希。CI 用 `npm ci --prefix ci/openspec --ignore-scripts --no-audit --no-fund` 装：版本与哈希对不上就失败，任何包的安装脚本都不跑。升级时四处一起改：`ci/openspec/package.json`、重新生成的 `package-lock.json`、`CLAUDE.md`、静态测试里的 `VERSION`（测试会提醒）。

- 备选 A：`npx --yes @fission-ai/openspec@1.15.0`（初稿用的）。否决（安全维度审查）：只钉住顶层版本，传递依赖每次按 `^` 区间现解析、没有哈希；`npx` 默认跑安装脚本——某个传递依赖被投毒时会在 runner 上执行。本地与 CI 的传递依赖版本也可能不同。
- 备选 B：加成根目录 devDependency。否决：改根目录 `package-lock.json`（与并行的分支冲突面大），每次 `npm ci` 都多装，而 OpenSpec 只在这一步用。
- 备选 C：`npx openspec`（不写版本）。否决：拿到最新版，校验规则可能变。

### D3：只校验主规格；要不要也校验进行中的 change 列为 GATE 待决问题

本次只跑 `--specs`。进行中的 change 的 GATE 要求（`openspec validate <change> --strict`）照旧由各 change 自己的流程保证；`--changes --strict` 进必过项会挡住「先推四件套给人看」的 PR，所以不在本次做。

- 备选：`--all --strict`。否决：理由同上。

### D4：遥测与版本检查显式关闭

CI 环境里 OpenSpec 本来就不发，仍在这一步显式设 `OPENSPEC_TELEMETRY: "0"`、`DO_NOT_TRACK: "1"`。

- 备选：只靠 OpenSpec 自己认出 CI（`CI=true`）。否决：那是它的内部判断，换版本可能变；显式写出也让读 workflow 的人一眼看出这一步不往外发数据。

### D5：静态断言逐行比对

`src/lib/release/__tests__/ci-openspec-gate.test.ts` 只读文件、不连库、不联网，逐行比对（不是子串）：步名与 `id`、run 块的两行（末尾加 `|| true` 或 `; exit 0` 即失败）、这一步的键白名单与 `env` 恰好两项（加 `shell:`、`NODE_OPTIONS` 即失败）、不用机密与令牌、位置、发布那一行、两句输出；必过条件不只看「有那一行」，而是把 Fail job 的 run 块抽出来、代入各步结果用 bash 真跑（`||` 改 `&&`、插 `exit 0`、Fail job 加 `continue-on-error` 都会被抓到）；`ci/openspec` 的版本与锁文件（每个包有哈希、来自官方源、没有安装脚本）、`CLAUDE.md` 版本、`.gitignore`、主规格份数大于 0（只数 OpenSpec 真会校验的位置，防 `No items found` 时以 0 放行）、两个入口脚本的注册（注释掉的不算）。放在 `src/lib/release/__tests__/` 下，落在 `scripts/check-test-registry.sh` 的扫描范围内。

- 备选：不写断言。否决：这一步被删掉、改成永远成功或移出必过条件时没人知道——正是 CHAIN-4a 那次的样子。
- 备选：在 `scripts/` 下写一个 bash 检查。否决：不受第 8 条测试注册约束，也难逐行比对。
- 限制：按行解析，约定每一步以 `- name:` 开头、`run:` 用 `|` 块写；等价改写会误报红（测试文件头写明）。

### D6：失败时说清楚看哪里、怎么复现

OpenSpec 失败输出的原因夹在一百多行 ✓ 中间，标的是 WARNING（`requirements[N]` 从 0 数），末尾那行 `Details: openspec validate <spec> --type spec` 漏了 `--strict`，照抄本地会显示通过。所以：这一步上面的注释写明这几点与本地复现命令；安装与校验失败时各输出一行 `::error::`（PR 检查页直接可见），校验那一行带本地复现命令；Fail job 的说明加一行 `OpenSpec gate = …`。

- 备选：只靠 OpenSpec 自己的输出。否决：上面三处都容易看错（使用流畅维度审查实测）。

## 与八条硬纪律的关系

1. 零 schema：不改 `prisma/`。
2. 出站先审批：不涉及业务出站。CI 只从 npm 官方源下载锁文件里的 57 个包；遥测与版本检查显式关闭（D4）。
3. 禁止第三套队列：不涉及。
4. 脱敏：不涉及数据。
5. 不爬登录页：只从 npm 官方源下载包，不访问任何需要登录的站点。
6. 邮箱分离：不涉及。
7. 确定性优先：不调用模型。
8. 测试注册：新测试在 `src/lib/release/__tests__/`，注册进 `scripts/test-all.sh`，也进 `scripts/test-ci-unit.sh`。

## 验证方式

- `npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts`：25 条全过；变异（run 行末加 `|| true`、注释掉必过条件、注释掉注册、去掉 `--ignore-scripts` / `--strict`、`!=` 改 `=`、去掉时限；交叉验证找出的必过条件 `||` 改 `&&`、`&& false`、Fail job 加 `continue-on-error`、插 `exit 0`、env 加 `NODE_OPTIONS`、加 `shell:`）各自变红。
- `bash scripts/check-test-registry.sh`：OK。
- 本机照 CI 的两条命令跑：main 上退出码 0；在副本里把一条要求加长到 500 个字符以上，退出码 1 并输出那行 `::error::`。
- 归档演练：副本里 `openspec archive ci-openspec-strict-validate --yes` 后 `openspec validate --specs --strict` 全过（新主规格带 Purpose，不是 TBD）。
- 本 PR 自己的 GitHub CI 里这一步成功。

## Risks / Trade-offs

- npm 源不可用时这一步失败、CI 变红：与 `npm ci` 同一风险，重跑即可。`setup-node` 的 `cache: npm` 只按根目录锁文件做键，这 57 个包每次从 npm 源下载（冷缓存实测约 2 秒）；不改既有的 Setup Node.js 步骤（Non-Goals）。
- 锁文件里的传递依赖版本固定在生成时：OpenSpec 的依赖有安全更新时要人重新生成锁文件（升级 OpenSpec 时一并做）。
- 有人在主规格里留下超长要求（例如归档时）后，之后每个 PR 都会红，直到修好——这正是要的效果；归档 PR 本身先红。

## Migration Plan

合并即生效。回滚：删掉这一步、三处判定与输出、`ci/openspec/` 与 `.gitignore` 那一行。
