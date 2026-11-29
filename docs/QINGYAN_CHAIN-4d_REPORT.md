# CHAIN-4d 报告 — CI 加跑 OpenSpec 主规格严格校验（`ci-openspec-strict-validate`）

| 项 | 值 |
|---|---|
| TASKFLOW | CHAIN-4d（Phase F（续）— 情报串联的后续） |
| 起因 | CHAIN-4c 报告 `docs/QINGYAN_CHAIN-4c_REPORT.md` §5 列的后续；交接文档 §0.5h「第四十五次之后还有什么」第 2 条 |
| 拍板 | Lucas 2026-11-29：本会话做三件没人认领的后续小 change；「全部按照你推荐去的做。你全权接管。做好 hand off 和 PR 提交你得要分多个 agent 多层次去审查」 |
| OpenSpec change | `openspec/changes/ci-openspec-strict-validate/`（已归档到 `openspec/changes/archive/2026-11-29-ci-openspec-strict-validate/`；新能力 `qa/spec-validation`，3 条要求） |
| PR | LucasJ880/-#590，2026-11-29 合并（`5f3570c9`） |
| 基线 | origin/main `8a866cd8`，开 PR 前合入 `96113ce4` |
| 开关 | 没有；合并即对之后每个 PR 与 push 到 main 生效 |

## 1. 做了什么

| 场景 | 以前 | 现在 |
|---|---|---|
| 主规格有一条要求超过 500 个字符（或别的严格校验不过） | CI 不查；CHAIN-4a 归档后三天才靠手工发现 | CI 的 `OpenSpec validate (main specs, strict)` 这一步失败，PR 检查页出一行 `::error::OpenSpec 主规格严格校验没过：看本步日志里的 ✗ 行。本地复现：…`，整个 CI 红 |
| 用哪个 OpenSpec | 各人本地全局装的 | 锁在 `ci/openspec/package.json`（`@fission-ai/openspec` 1.15.0，与 `CLAUDE.md` 一致）与它的 `package-lock.json`（57 个包，每个带 sha512 哈希、下载地址与包名版本对得上）；CI 用 `npm ci --ignore-scripts` 装，不跑任何安装脚本 |
| 遥测 / 版本检查 | — | 这一步显式设 `OPENSPEC_TELEMETRY=0`、`DO_NOT_TRACK=1`（CI 里 OpenSpec 本来也不发） |
| 失败时怎么查 | — | 步骤上方注释写明：严格模式下 WARNING 也算失败、原因在日志中段的 ✗ 行（`requirements[N]` 从 0 数）、OpenSpec 末尾那行 `Details` 漏了 `--strict` 别照抄、本地复现命令；Fail job 的说明多一行 `OpenSpec gate = …`；安装失败另有一行 `::error::安装 OpenSpec…` |

**与拍板的出入**：没有。初稿用 `npx --yes @fission-ai/openspec@1.15.0`，安全维度审查指出只钉住了顶层版本（传递依赖按 `^` 区间每次现解析、没有哈希，`npx` 默认跑安装脚本），按推荐改成锁文件 + `npm ci --ignore-scripts`（design D2）。

## 2. 改了哪些文件

| 文件 | 内容 |
|---|---|
| `.github/workflows/ci.yml` | Typecheck 之后加一步（`id: openspec_specs`，`continue-on-error: true`、`timeout-minutes: 5`）；「Publish step outcomes」加一行；Fail job 的必过条件加一项、失败说明加一行、成功的最后一句加 `openspec specs` |
| `ci/openspec/package.json`、`ci/openspec/package-lock.json`（新） | 只依赖 `@fission-ai/openspec` 1.15.0；锁文件用 `npm install --package-lock-only --ignore-scripts` 生成 |
| `.gitignore` | `/ci/openspec/node_modules` |
| `src/lib/release/__tests__/ci-openspec-gate.test.ts`（新） | 25 条静态断言（见 §3） |
| `scripts/test-all.sh`、`scripts/test-ci-unit.sh` | 各加一行注册 |

## 3. 测试

| 测试 | 结果 |
|---|---|
| `src/lib/release/__tests__/ci-openspec-gate.test.ts`（新） | 25 / 25：步名与 `id`；run 块逐行相同；键白名单与 `env` 恰好两项；不用机密与令牌；`continue-on-error` 与时限；不再用 `npx` 现装；位置；发布那一行；必过条件（注释掉的不算）；把 Fail job 的脚本代入各步结果用 bash 真跑（全 success → 0，`openspec_specs` 为 failure / skipped / cancelled → 非 0）；Fail job 自己没有 `continue-on-error`；两句输出逐字；`ci/openspec` 的版本、锁文件（sha512、地址对得上、无安装脚本）；`CLAUDE.md` 版本；`.gitignore`；主规格份数大于 0（防 `No items found` 时以 0 放行）；两个入口脚本的注册（注释掉的不算） |
| 变异（各自在导出的副本里做，都变红） | run 行末加 `|| true`；注释掉必过条件；注释掉注册；去掉 `--ignore-scripts`、`--strict`；`!=` 改 `=`；去掉时限；必过条件 `||` 改 `&&`、加 `&& false`；Fail job 加 `continue-on-error`；Fail job 插 `exit 0`；env 加 `NODE_OPTIONS`；加 `shell:` |
| 照 CI 的两条命令本机实跑 | main 上 `163 passed, 0 failed`、退出码 0；副本里把 `qa/test-registry` 一条要求加长到 500 个字符以上：`161 passed, 1 failed`、输出 `::error::`、退出码 1；冷缓存 `npm ci --prefix ci/openspec --ignore-scripts` 约 2 秒装出 57 个包 |
| 归档演练（副本里） | `openspec archive ci-openspec-strict-validate --yes` 后新主规格带 Purpose（不是 TBD），`openspec validate --specs --strict` 164 / 164 |

## 4. 门禁

| 项 | 结果 |
|---|---|
| `npm test`（本机，带隔离库 `qingyan_iso_gate`） | `752/762 通过, 10 失败`（`af42e391`，合入 main `96113ce4` 后；跑之前删掉了 Mention Gateway M2-A 的残留那一行）；10 项与 main 基线逐条相同：来信观察 DB、Sunny 工艺单 DB、Phase3A-3 Approvals、Phase3A-4 Governance、Phase3A-4 Acceptance、Autopilot A2-P0、Phase3A-5 Overview、T4 授标情报 Postgres 矩阵、客户报价 PDF 分页布局、招标询价自动起草 DB。之后只改了静态测试、`ci.yml` 与文档，静态测试 25 / 25、`test:ci` 另跑通过 |
| `npm run test:ci`（不带数据库，与 CI 相同） | PASS（注册校验：已注册 725 个，历史欠账 66 条） |
| `npm run typecheck` | 通过 |
| `npm run lint:baseline` | PASS（无新增指纹） |
| `openspec validate ci-openspec-strict-validate --strict` | valid（三条要求 441 / 431 / 471 个字符） |
| `git diff origin/main -- prisma/ package.json package-lock.json` | 空 |
| 本 PR 自己的 GitHub CI | LucasJ880/-#590 的 `validate-lint-typecheck-test-build` 通过（head `9bce1469`，合入 main `077b5c17` 后）：日志里五项必过条件都是 success，最后一句是 `All required CI checks passed (eslint baseline + typecheck + openspec specs + test:ci + build).` |

## 5. 多维审查

第一层：四个子 agent，各审一个维度，只给代码与规格、不给结论；第二层：一个没参与过的子 agent 做「挑错」交叉验证、亲自跑关键验证。每条意见逐条核实后处理。

| 维度 | 意见 | 处理 |
|---|---|---|
| 正确性与回归 | 无阻塞。静态断言用子串匹配：run 行末加 `|| true`、把必过条件改成注释、把注册注释掉，测试都还绿 | **已修**：逐行比对、去掉注释行后再断言 |
| | 版本「只出现一处」会在以后加 `--changes` 步骤时误报；`stepBlock` 依赖写法；这一步没有时限；npx 只钉顶层 | **已修**（改成锁文件后不再出现版本号；时限 5 分钟；写法限制写进测试文件头） |
| 安全 / 隐私 / 硬纪律 | 无阻塞。传递依赖每次按 `^` 现解析、没有哈希，`npx` 默认跑安装脚本 | **已修**：锁文件 + `npm ci --ignore-scripts`（design D2） |
| | Risks 没写供应链风险；「不访问任何网站」与「下载 npm 包」矛盾；本地与 CI 传递依赖可能不同 | **已改** design |
| | 一份主规格都没有时 OpenSpec 以 0 退出；测试只拦 `secrets.` | **已补**：主规格份数断言；也拦 `github.token` / `GITHUB_TOKEN` |
| | Actions 没钉哈希、checkout 默认 `persist-credentials: true` | 不在本次：TASKFLOW 登记一行「待定」 |
| 规格—代码—测试一致性 | **阻塞**：delta 没有 `## Purpose`，归档后主规格 Purpose 是 TBD，严格校验 162 过 1 不过——归档 PR 会被本 change 自己挡红 | **已修**：加 Purpose；归档演练 164 / 164 |
| | 步名、发布那一行、成功消息没有要求覆盖；proposal / tasks 的步名与代码不一致；「两周」不实（实际三天）；design 缺「验证方式」、D4 / D5 没有备选；D3 有软话 | **已改**：新增要求「CI 结果的发布与判定」，其余照改 |
| 使用流畅与文案 | 失败原因夹在一百多行 ✓ 中间、标的是 WARNING、`Details` 那行漏了 `--strict` 照抄会显示通过；Fail job 说明没提这一步 | **已修**（design D6）：注释写明这几点与本地复现，失败输出 `::error::`，Fail job 加一行 |
| | 「500 字」应为「500 个字符」；步名与 `Prisma validate` 写法统一；用词统一；proposal 来源嵌套括号 | **已改** |
| 挑错交叉验证（第二层） | 无阻塞。Fail job 的必过条件只查「有那一行」：`||` 改 `&&`、加 `&& false`、Fail job 加 `continue-on-error`、插 `exit 0` 都放过；这一步的其它键不受约束：加 `shell: … exit 0` 或 env 加改退出码的 `NODE_OPTIONS` 都放过（实测坏规格下退出码 0） | **已修**：测试把 Fail job 脚本代入各步结果用 bash 真跑；这一步的键与 `env` 做白名单；六种变异都变红 |
| | 失败说明那句只查开头；份数会数到点目录与软链；`resolved` 不与包名版本对应；design「12 个直接依赖都是 ^」不准（`cross-spawn` 是精确版本）；`npm ci` 失败没有 `::error::` | **已修** |
| | `cache: npm` 只按根锁文件做键，这 57 个包每次现下 | 不改既有的 Setup Node.js 步骤：冷缓存约 2 秒，写进 design Risks 与 TASKFLOW「待定」 |
| | 报告与 TASKFLOW 还没写、tasks 3.1 / 3.2 没勾 | 本报告与 TASKFLOW 行 |

## 6. 留给 GATE 的问题（按推荐定，等 Lucas 确认）

1. **要不要也校验进行中的 change**（`--changes --strict` 进必过项）？推荐**先不**：会挡住「先推四件套给人看」的 PR；进行中的 change 照旧由各自流程跑 `openspec validate <change> --strict`（design D3）。
2. **OpenSpec 用锁文件而不是 `npx` 现装**（本会话按安全审查定）：代价是升级 OpenSpec 时要改四处（`ci/openspec/package.json` 与锁文件、`CLAUDE.md`、测试里的 `VERSION`），测试会提醒。

## 7. 已知限制 / 后续

- 锁文件里的传递依赖版本固定在生成时：OpenSpec 的依赖有安全更新时要人重新生成（升级 OpenSpec 时一并做）。
- CI 既有各步的加固（Actions 钉哈希、`persist-credentials: false`、ESLint baseline 一红后面各步被跳过、`check-test-registry.sh` 把注释掉的注册也算数、npm 缓存键不含 `ci/openspec`）不在本次，TASKFLOW 登记了一行「待定」。
- 静态断言按行解析 `ci.yml`，约定每一步以 `- name:` 开头、`run:` 用 `|` 块；等价改写会误报红（测试文件头写明，照现有写法改回即可）。

## 8. 合并与归档

- LucasJ880/-#590 于 2026-11-29 合并（`5f3570c9`）。
- 归档：`openspec/changes/archive/2026-11-29-ci-openspec-strict-validate/`，新主规格 `openspec/specs/qa/spec-validation/spec.md`（3 条要求，带 Purpose）；归档后 `openspec validate --specs --strict` 165 / 165。
