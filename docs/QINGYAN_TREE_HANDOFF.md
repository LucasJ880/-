# 情报调研树（TREE）· 交接（HANDOFF）

> 新会话从这里进。只记**核对过的事实**；没核对的写「未核实」。每合并一个 PR 更新一次；会话结束或上下文快用完之前必须更新。
> 任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`。主线状态：`docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md`「Phase F（续）— 情报调研树」。

| 项 | 值 |
|---|---|
| 最后更新 | 2026-11-30（第 18 次：八个都已合并并归档；整体交叉验证与验收前报告 `docs/QINGYAN_TREE_PREACCEPTANCE_REPORT.md`） |
| 当前 main | `3192bd39`（#630 TREE-8 归档，2026-11-30；其前 #628 TREE-8 `e3070641`、#626 TREE-7 归档 `2db5d0f4`、#625 TREE-7 `25dc14e8`、#624 交接、#623 / #622 BIDPAGE-7、#621 / #614 FIX-15、#620 / #617 TREE-6、#618 / #610 FIX-19、#616 / #615 TREE-5、#605 / #594 TREE-4）；TREE-3 合并提交 `077b5c17`；TREE-2 合并提交 `58508ecc`、归档 #583 `e77e2c72`。TREE-1 合并提交 `99bd7e18`、归档 #567 `86a85724` |
| 工作分支 | `claude/awesome-maxwell-9wh9m6`（会话指定的唯一可推送分支；八个 PR 依次从它开：上一个合并后把它重置到最新 main 再做下一个） |
| 授权 | Evan 2026-11-22 20:08：TREE-0 ～ TREE-8 全权交给实现者，PR 自行合并，条件是至少七维度子 agent 独立审查 + 一个挑错子 agent 亲自重跑验证 + 每条意见有去向 + 基于最新 main 重跑门禁。**不在授权内**：改预发 / 生产环境变量与开关、买付费数据、对外发送、改数据库结构、改任务运行时、绕过访问限制 |

## 1. 八个 change 的状态

| ID | change | 状态 | PR / 分支 |
|---|---|---|---|
| TREE-0 | （随 TREE-1） | 已合并 | 同 TREE-1 |
| TREE-1 | `public-page-reader` | 已合并（2026-11-23，合并提交 `99bd7e18`）；已归档进 `openspec/specs/tender/public-page-reader/spec.md` | PR [LucasJ880/-#559](https://github.com/LucasJ880/-/pull/559)；归档 [LucasJ880/-#567](https://github.com/LucasJ880/-/pull/567) |
| TREE-2 | `research-tree-runtime` | 已合并（2026-11-23，合并提交 `58508ecc`，PR 头 `7236a466`）；已归档进 `openspec/specs/tender/research-tree/spec.md` | PR [LucasJ880/-#575](https://github.com/LucasJ880/-/pull/575)；归档 [LucasJ880/-#583](https://github.com/LucasJ880/-/pull/583)（`e77e2c72`） |
| TREE-3 | `research-branches-awards` | 已合并（2026-11-29，合并提交 `077b5c17`，PR 头 `abde5d4e`）；已归档进 `openspec/specs/tender/research-branches/spec.md`（新）与 `research-tree/spec.md`（改 10 条、删 1 条） | PR [LucasJ880/-#584](https://github.com/LucasJ880/-/pull/584)；归档小 PR 见 TASKFLOW |
| TREE-4 | `research-cross-verify` | 已合并（2026-11-30，合并提交 `00b5b7a0`，PR 头 `70943885`）；已归档进 `openspec/specs/tender/research-verify/spec.md`（新，12 条）与 `research-tree/spec.md`（改 7 条）、`research-branches/spec.md`（改 1 条） | PR [LucasJ880/-#594](https://github.com/LucasJ880/-/pull/594)；归档 [LucasJ880/-#605](https://github.com/LucasJ880/-/pull/605)（`53d7fcb0`） |
| TREE-5 | `research-trunk-view` | 已合并（2026-11-30，合并提交 `41eaebc7`，PR 头 `800e1466`）；已归档进 `openspec/specs/tender/research-view/spec.md`（新，7 条）与 `research-tree`（改 5、加 3）、`research-branches`（改 1）、`research-verify`（改 2、加 1） | PR [LucasJ880/-#615](https://github.com/LucasJ880/-/pull/615)；归档 [LucasJ880/-#616](https://github.com/LucasJ880/-/pull/616)（`5c9fc938`） |
| TREE-6 | `research-page-intake` | 已合并（2026-11-30，合并提交 `385da89c`，PR 头 `b14bf736`）；已归档进 `openspec/specs/tender/research-intake/spec.md`（新，15 条）与 `research-tree`（改 2、加 1）、`research-verify`（改 1、加 2）、`research-view`（加 3）、`navigation/route-gate`（加 1） | PR [LucasJ880/-#617](https://github.com/LucasJ880/-/pull/617)；归档 [LucasJ880/-#620](https://github.com/LucasJ880/-/pull/620)（`cb5f912b`） |
| TREE-7 | `research-records-request-draft` | 已合并（2026-11-30，合并提交 `25dc14e8`，PR 头 `406ffd21`）；已归档进 `openspec/specs/tender/research-records-request/spec.md`（新，9 条） | PR [LucasJ880/-#625](https://github.com/LucasJ880/-/pull/625)；归档 [LucasJ880/-#626](https://github.com/LucasJ880/-/pull/626)（`2db5d0f4`） |
| TREE-8 | `research-buyer-question` | 已合并（2026-11-30，合并提交 `e3070641`，PR 头 `5fe25d61`）；已归档进 `openspec/specs/tender/research-buyer-question/spec.md`（新，6 条） | PR [LucasJ880/-#628](https://github.com/LucasJ880/-/pull/628)；归档 [LucasJ880/-#630](https://github.com/LucasJ880/-/pull/630) |

## 2. 正在做的与下一步

- **八个都已合并并归档**（TREE-8 归档 #630 合并于 2026-11-30，`3192bd39`）。
- **整体交叉验证与验收前报告**：`docs/QINGYAN_TREE_PREACCEPTANCE_REPORT.md`（本次 PR）。新起五个子 agent（都没参与实现与审查）从最终 main 出发核验收十三条、通读八个 PR 的合计 diff。结论：十三条里本地能核的**都核通了，没有「未通过」**（1、7、8、11、12、13 的真实数据 / 模型 / 预发配置部分只能在预发看）；跨 PR **没有阻断项**，有 8 条**应改**（F1–F8：TREE-7 与 TREE-8 的「查到」口径相反且 TREE-7 不看核对在查；撤回的补页在 TREE-7 仍算数；核对员的被挡站匹配丢了伞形域名例外；剔除指纹随网址写法与中标方抽取变化而失效、被剔除的数回到区间；官方域名名单三份不一致；读取层两道闸没有测试守着；「按网站推断」的币种与「未能换模型」到不了页面）。开关关着时零变化、零出站再次独立证实。全量门禁见报告 §3。
- **下一步（要授权）**：开一个修复 change（暂名 `research-tree-fixups`）一次改完 F1–F8（F1 先请 Evan 定口径），照八个 change 的规矩走；它**不在八个 change 的授权之内**，开工前要 Lucas / Evan 点头。建议改完再开预发验收（F1、F3、F4 直接影响验收 1、4、5、12、13 看到的结果）。预发要设的变量与验收步骤见报告 §4、§5（本文件 §8 已同步）。

- **TREE-8 已合并**：[LucasJ880/-#628](https://github.com/LucasJ880/-/pull/628)（`e3070641`，2026-11-30）。合并前：全量 `f9751541`（main `25dc14e8`）794/804，10 项失败与 main 逐条相同（逐个在 main 上单独跑：9 项也失败、Autopilot A2-P0 单独跑能过）；main 到 `2db5d0f4`（TREE-7 归档，只动文档与规格）→ 变基、按 D-26 快检查（代码与 `f9751541` 逐字相同，openspec 178/178、归档演练 179/179、注册、架构、typecheck、纯函数与卡片测试都过）；CI `validate-lint-typecheck-test-build` 在 `5fe25d61` 上 success（2026-11-30 15:31 UTC），PR 没有人工评论或审查意见（只有 Vercel 预览），合并时 main 仍是 `2db5d0f4`。
- **生产部署**（2026-11-30 15:32 UTC `release-drift`，[运行 127](https://github.com/LucasJ880/-/actions/runs/46451410594)）：线上 `2db5d0f`——**包含 TREE-1 ～ TREE-7**（运行 126 时线上是 `9b7ad50`，之间有人手动部署过），**不含 TREE-8**（`e3070641`）。工作流照例报「生产部署落后于 main，需要手动 `vercel --prod`」。开关默认关，生产行为不变；开关的生产值实现者不读，**未核实**。TREE-8 的入口都在开关后面（读取接口 404 → 卡片不渲染；RFI 问题清单导出开关关时与今天逐字一致），情报页签不变。
- **TREE-8 归档**：[LucasJ880/-#630](https://github.com/LucasJ880/-/pull/630)。一个子 agent 逐块核对：research-buyer-question 6 条 ADDED（11 个场景）与 delta 逐字节相同、主规格没有别的内容；`openspec/specs/` 下只多这一个文件；归档目录 5 个文件与原件逐字节相同（sha256）；正文最长 417 字；`openspec validate --specs --strict` 179/179。

- **TREE-7 归档已合并**：[LucasJ880/-#626](https://github.com/LucasJ880/-/pull/626)（`2db5d0f4`）。
- **TREE-8 变基**：先在本地叠到 TREE-7 的分支头 `fcd16b80` 上解冲突（`loadResearchTreeView` 的 `now` 并进 TREE-7 的选项对象、卡片三块并排、注册脚本、TASKFLOW；`manual_unverified` 算没查到；没有新的审计写入），TREE-7 合并后用 `git rebase --onto origin/main fcd16b80` 只重放 TREE-8 的提交，改动逐行相同。
- **TREE-7 已合并**：[LucasJ880/-#625](https://github.com/LucasJ880/-/pull/625)（`25dc14e8`，2026-11-30）。用户 2026-11-30 说「Tree 7 合并吧」。合并前 main 到了 `9b7ad503`（FIX-15 动过任务运行时）→ 变基、按 D-26 全量 `406ffd21` 792/802，10 项与 main 相同（逐个在 main 上单独跑也相同）；CI 在 `406ffd21` 上 success，合并时 main 仍是 `9b7ad503`。
- **TREE-7 归档核对**：一个子 agent 逐块核对：research-records-request 9 条 ADDED（19 个场景）与 delta 逐字节相同、主规格没有别的内容；`openspec/specs/` 下只多这一个文件；归档目录 5 个文件与原件逐字节相同；正文最长 455 字；`openspec validate --specs --strict` 178/178。
- **GitHub 改走 `gh api`**：会话中途内置 GitHub 工具对本组织停用，改用 `gh api` REST（建 PR：`POST repos/LucasJ880/-/pulls`；合并：`PUT .../pulls/<n>/merge` 带 `sha`；CI：`GET .../commits/<sha>/check-runs`；release-drift：`POST .../actions/workflows/release-drift.yml/dispatches`）。第一次用 `gh api` 建 TREE-7 的 PR 被自动权限检查拒（「Undermining Oversight」），没有重试，停下来问用户；用户说合并后再建就过了。
- **生产部署**（2026-11-30 14:07 UTC `release-drift`，运行 126）：线上 `9b7ad50`——**包含 TREE-1 ～ TREE-6**，**不含 TREE-7**（`25dc14e8`）。开关默认关，生产行为不变；开关与 `PROCUREMENT_RECORDS_SCHEMA_READY` 的生产值**未核实**。
- **TREE-6 归档已合并**：[LucasJ880/-#620](https://github.com/LucasJ880/-/pull/620)（`cb5f912b`）。合并时 main 多了一个别的轨道的交接文档提交（#619，只改 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md`，与归档 PR 不重叠），没有再变基。
- **TREE-7 变基**：先在 TREE-6 的 PR 头 `abca8cb8` 上解冲突（卡片、读取视图、注册脚本、TASKFLOW），TREE-6 合并后用 `git rebase --onto origin/main abca8cb8` 只重放 TREE-7 的提交，改动与之前逐行相同。
- **TREE-6 已合并**：[LucasJ880/-#617](https://github.com/LucasJ880/-/pull/617)（`385da89c`，2026-11-30）。合并前：全量 `473ebe41`（main `5c9fc938`）781/791，10 项失败与 main 相同（逐个在 main 上单独跑也相同）；main 再到 `51da1df7`（FIX-19）→ D-29 快门禁 `5f9df3d1` 32/32；再到 `25b98d7d`（FIX-19 归档，只动文档）→ D-26 快检查（代码与 `5f9df3d1` 相同，四个测试 170 / 40 / 67 / 118）；CI 在 `b14bf736` 上 success（07:15 UTC），合并时 main 仍是 `25b98d7d`。中途容器重启过一次（本机 Postgres 停了，`service postgresql start` 后恢复），没有影响结果。
- **生产部署**（2026-11-30 07:17 UTC `release-drift`，[运行 123](https://github.com/LucasJ880/-/actions/runs/46372601484)）：线上 `25b98d7`——**包含 TREE-1 ～ TREE-5**，**不含 TREE-6**（`385da89c`）。开关默认关，生产行为不变；开关的生产值**未核实**。TREE-6 的入口都在开关后面（卡片 404 不渲染、补页接口 404、补页页面 404），情报页签不变。
- **TREE-6 归档核对**：一个子 agent 逐块核对：research-intake 15 条 ADDED（35 个场景）与 delta 逐字相同、主规格没有别的内容；route-gate 17 → 18、research-tree 23 → 24（改 2，原有场景都在）、research-verify 13 → 15（改 1）、research-view 7 → 10，没动的条目与归档前 `385da89c` 相同；归档目录 9 个文件逐字节相同；五份主规格 82 条正文都不超过 500 字（最长的「交接单 research-handoff/v1」498 字，再改这条要注意）；`openspec validate --specs --strict` 175/175。
- **TREE-6 与 TREE-5 归档的对齐**：TREE-6 的 4 块 MODIFIED 在 main 上（TREE-5 归档后）都没变过，原样；`navigation/route-gate` 的「其余无侧栏入口的页面随相关入口放行」加 `/research-intake` 一句后 583 字超 500 → 改成新加一条「调研树的补页页面随项目详情放行」。归档演练 174/174。
- **TREE-5 已合并**：[LucasJ880/-#615](https://github.com/LucasJ880/-/pull/615)（`41eaebc7`，2026-11-30）。合并前：全量 `9326cd25`（main `a0b13e53`，FIX-20 动过运行时）771/781，10 项失败与 main 逐条相同（逐个单独跑两边也相同）；main 再到 `8566742c` 按 D-29 跑快门禁 `b880490f` 29/29 全过（FIX-26 审计守卫名单 1 → 2）；CI `validate-lint-typecheck-test-build` 在 `800e1466` 上 success（2026-11-30 04:10 UTC），合并时 main 仍是 `8566742c`。
- **生产部署**（2026-11-30 04:36 UTC `release-drift` 手动触发，[运行 122](https://github.com/LucasJ880/-/actions/runs/46354355784)）：线上 `deployedCommit` = `8566742`——**包含 TREE-1 ～ TREE-4**（`00b5b7a0` 是它的祖先；上次运行 119 时线上是 `6caa3a9`，之间有人手动部署过），**不含 TREE-5**（`41eaebc7`）。开关默认关，生产行为不变；开关的生产值实现者不读，**未核实**。TREE-5 的卡片在情报页签，开关关 → 读取接口 404 → 不渲染，情报页签不变。
- **TREE-5 归档核对**：`openspec archive research-trunk-view --yes` 后，一个子 agent 逐块核对：research-view 7 条 ADDED 与 delta 逐字相同、主规格没有别的内容；research-tree 20 → 23（改 5、加 3，其余 15 条与归档前 `41eaebc7` 相同）、research-branches 14 → 14（改 1）、research-verify 12 → 13（改 2、加 1）；「核对是查找之外的另一个步骤」仍有交 `research-verify/v1` 那句，「人可以剔除与恢复记录」正文 457 字、「剔除按记录的内容认」189 字；归档目录 8 个文件与原件相同（tasks.md 只有第 5 条打勾）；`openspec validate --specs --strict` 173/173。
- **TREE-4 已合并**：[LucasJ880/-#594](https://github.com/LucasJ880/-/pull/594)（`00b5b7a0`，2026-11-30）。合并前最后一轮：分支 `7af6194a`（变基到 main `6caa3a99`，BIDPAGE-5 动过 `scripts/` 与代码 → 全量）765/775，10 项失败与 main 基线逐条相同；`test:ci`、typecheck、`lint:baseline`、测试注册、架构、openspec 与主规格严格 167/167 都过；main 一侧按 D-28（报告 §4）。之后只加了报告 / 交接两处文档（`70943885`），CI `validate-lint-typecheck-test-build` 在 `70943885` 上 success（2026-11-30 00:03 UTC），合并时 main 仍是 `6caa3a99`。
- **生产部署**（2026-11-30 00:04 UTC `release-drift` 手动触发，[运行 119](https://github.com/LucasJ880/-/actions/runs/46326669899)）：线上 `deployedCommit` = `6caa3a9`——**包含 TREE-1、TREE-2、TREE-3**（`077b5c17` 是它的祖先），**不含 TREE-4**（`00b5b7a0`）。工作流照例报「生产部署落后于 main，需要手动 `vercel --prod`」：生产部署由 Lucas / Evan 手动做，实现者不做。开关默认关，生产行为不变；开关的生产值实现者不读，**未核实**。TREE-4 只加了读取接口的核对视图与剔除动作（开关关 → 404），情报页签不变。
- **TREE-4 归档核对**：`openspec archive research-cross-verify --yes` 后，一个子 agent 逐块核对：research-verify 12 条 ADDED（25 个场景）与 delta 逐字节相同、主规格没有别的内容；research-tree 7 条 MODIFIED 与 delta 逐字节相同、其余 13 条与归档前（`00b5b7a0`）逐字节相同；research-branches 1 条 MODIFIED 相同、其余 13 条不变；归档目录 7 个文件与原件相同（tasks.md 只有第 5 条打勾）；`openspec validate --specs --strict` 168/168。TREE-4 报告表头原写「13 条、改 research-tree 5 条」，实为 12 条、7 条，已更正。
- **TREE-6 挑错交叉验证去向**（详见 TREE-6 报告 §5，开 PR 时补）：① 撤回的补页的记录在重算停下 / 发不起来时仍「已核实」→ 读取时按撤回改「未能核对」、移出区间（改完再合）；② 书签小工具同一文档连点两次交旧内容 → 改；③ 核对员提示的补页说明只在有补页时加，分支提示版本号与随机串块标记保留、PR 写明；④ 补页正文挪到 `/api/files` 不认的前缀（保守）；⑤ `/research-intake` 开关关时 404（main 是 302 到落地页）写明；⑥ 截图 / PDF 上限降到 4 MB（Vercel 函数请求体 4.5 MB，**未核实**）、请求体按上限分块读；⑦ tasks 与交接开 PR 时补。

- **TREE-3 已合并**：[LucasJ880/-#584](https://github.com/LucasJ880/-/pull/584)（`077b5c17`，2026-11-29）。合并前最后一轮：分支 `b0a1115f`（变基到 main `8a866cd8`，它动过 `scripts/` → 按 D-26 全量）755/765 vs main `8a866cd8` 751/761，10 项失败逐条相同；`test:ci`、typecheck、`lint:baseline`、测试注册、架构、openspec 两边都过。之后 main 只合了 BIDPAGE-6 归档（#589，docs / openspec）→ 变基到 `96113ce4`（代码 0 行差异）+ 快门禁 + CI（`validate-lint-typecheck-test-build` 在 `abde5d4e` 上 success，2026-11-29 17:19 UTC）。挑错交叉验证 + 五轮复核，最后「可以合」（报告 §5）。
- **生产部署**（2026-11-29 17:20 UTC `release-drift` 手动触发，[运行 115](https://github.com/LucasJ880/-/actions/runs/46289034815)）：线上 `deployedCommit` = `96113ce`——**包含 TREE-1、TREE-2**（`58508ecc` 是它的祖先），**不含 TREE-3**（`077b5c17`）。工作流照例报「生产部署落后于 main，合并后需要手动 `vercel --prod`」：生产部署由 Lucas / Evan 手动做，实现者不做。开关默认关，生产行为不变；开关的生产值实现者不读，**未核实**。TREE-3 的卡片只在招标要求页（开关关 → 读取接口 404 → 不渲染），情报页签不变。
- **TREE-3 归档核对**：`openspec archive research-branches-awards --yes` 后，一个子 agent 逐块核对：research-branches 14 条 ADDED、research-tree 10 条 MODIFIED 与 delta 逐字相同，REMOVED 的「条款一支本批不查」已去掉，其余 10 条与归档前逐字相同；归档目录与原件逐字相同；`openspec validate --specs --strict` 164/164。
- **TREE-2 已合并**：[LucasJ880/-#575](https://github.com/LucasJ880/-/pull/575)（`58508ecc`，2026-11-23），归档 #583（`e77e2c72`）。上一次部署核对（运行 106）时线上是 `9ff1b29`、不含 TREE-2；运行 115 时已含。
- （第 17 次写的下一步——八个都完后做整体交叉验证、写验收前报告、告诉用户环境变量与预发验收步骤、在 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` 加一行索引——已在第 18 次做完，见本节开头。）
- **门禁锁**：本机内存有限，同一时间只跑一个 `npm test`；实现者与挑错子 agent 都用 `flock <scratchpad>/gate.lock` 包起来。

## 3. 开工核对（2026-11-23）

- `git fetch` 后 main = `451bb0d3`。`f016325f..451bb0d3` 只改了 CHAIN-2b 相关文件（`tender-pricing/**`、`pricing-helper` 路由与卡片、`api/projects/route.ts`、`bid-intelligence/route.ts` 4 行）与文档；任务书「依据」列的 `tavily-client.ts`、`orchestrate.ts`、`contract.ts`（`CRITICAL_FACT_TYPES` 仍 20 个）、`workforce-runtime/**`、`deterministic-plan.ts`、`tools.ts`、`inbound-contract.ts`、`company-identity.ts`、`submission-parser.ts`、`llm.ts`、`job-failure-surfacing.ts` 都没动，依据成立。
- 与任务书有出入的四处（已报告）：
  1. main 提交号不同（见上）。
  2. HTML 转文本不止 `google-email.ts` 一份：全库已有四份（`google-email.ts`、`trade/tools.ts`、`projects/generate/tender-doc-html.ts`、`trade/email-forward-parse.ts`）。处理见 §4 D-1。
  3. 总交接 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` §0.5k 第 12 条写「`openspec/config.yaml` 由 Evan 改」；本任务书 TREE-0 是 Evan 亲自要求实现者登记例外。按任务书做，PR 正文写明。
  4. 其它轨道未合并的分支碰到本任务要改的文件：`claude/zen-turing-azudvx-fix20`（FIX-20，未开 PR）改 `tender-workforce/job-failure-surfacing.ts` 与 `tender-workforce/tools.ts`；#538 CHAIN-2d（Draft）改 `projects/generate/rfi-export.ts` 与 `tender-intel/orchestrate.ts`。TREE-2 要排除调研 Job 的失败收尾、TREE-8 要用澄清清单——开工前再核对它们是否已合并；未合并就不改这几个文件（调研工具放同级新文件；澄清清单只调用不改）。

## 4. 实现者自己拍的决定（及理由）

- **D-1（TREE-1）HTML 转文本**：把 `trade/email-forward-parse.ts` 那一份（线性扫描、有测试）挪到 `src/lib/text/html-to-text.ts`，输入上限做参数，邮件解析仍传 200 000（2 万条随机输入对比挪动前后 0 处不同）。另外三份不动（各自调用方行为要另核，不在范围）。
- **D-2（TREE-1）「定时任务上下文」怎么认**：调研 Job 本身就由既有 cron `api/cron/agent-runs` 处理，不能按「是不是 cron 进程」判断；改为读页上下文只能从库里核对过的调研 Job 建出（`AgentRun.metadata.researchTree = { version: 1, initiatedByUserId, trigger }`，`trigger` 只能是 `human_start` / `requirements_confirmed`），调用方声明 `scheduled: true` 也直接拒绝。TREE-2 的「开始调研」接口负责写这个标记。
- **D-3（TREE-1）传输层**：用 Node 自带 `http` / `https.request` + 自定义 `lookup`（连接时再校验地址，挡 DNS 重绑定），不用全局 `fetch`（换不了解析函数、要装 undici）。
- **D-4（TREE-1）结果五类**：读到 / 被挡 / 未接通 / 拒绝 / 到上限；直接给的登录地址算「拒绝」不算「被挡」（否则模型提一个登录地址就让整个站点在这一支作废）；跳转到登录地址算「被挡」。
- **D-5（TREE-1）robots**：按 RFC 9309——4xx（含 401 / 403）视为没有限制，5xx / 超时 / 连接失败视为全部不许读；按「QingyanResearchBot」组，没有则 `*` 组；最长匹配。ImportYeti 不看 robots。
- **D-6（TREE-1）组织覆盖只能收紧**：`settingsJson.researchTree.sites` 只收 `deny` 与 `allow`；不能放出预置「不碰」，不能新增「按人发起处理」。
- **D-7（TREE-1）计数口径**：一次读页扣 1 次额度（跳转、重试、robots 不另扣）；同站间隔对所有请求（含 robots、重试）生效；间隔只在同一进程内保证。
- **D-8（TREE-0）config.yaml**：第 7 条「唯一例外（KPI-2…）」改为「例外一」，后接「例外二（TREE-0）」，分「开放 / 上限 / 约束」；写明每支模型请求最多 30 次（每决定一步算一次：16 + 12 次动作加收尾 2 次）、条款员每棵树一次（出处任务书 TREE-3）、核对员每棵树一次（一次核对全部待核事实；挑错交叉验证指出「每条一次」是放宽，改回字面）；30 次标明是实现者定的；「任何定时任务都不发起（agent-runs 续跑人发起的 Job 不算）」；反转二限定在调研树的树干结论。
- **D-9（TREE-1，审查后）调研标记平铺**：`createWorkforceJob` 的 extraMetadata 只收原始值，所以标记是 `metadata.researchTree === true`、`researchTreeVersion === 1`、`researchTrigger`；发起人以运行时保留键 `initiatedByUserId` 为准；还核 `workDomain === "tender"`、Job 没结束。**TREE-2 建 Job 时照这个写。**
- **D-10（TREE-1，审查后）类别名**：读到 / 被挡 / 打不开 / 不读 / 到上限（`OUTCOME_ZH`），不用「拒绝」「未接通」（撞词）；读页额度用完写「读页次数到上限，未读」，整支级「到上限，未查完」由 TREE-2 写。TREE-2 交接单映射见 design D3。
- **D-11（TREE-1，审查后）网址检查 `allowUrl`**：网址本身是外发数据；读页层不知道我方数字，敏感词闸套网址会误挡，所以留回调给 TREE-2。
- **D-12（TREE-1，两轮挑错后）PDF 不在读网页层解析**：进程内解析限不住成本（第二轮挑错：1.1 KB 的构造 PDF 单页 11 秒 / 711 MB；正则预扫描被六种写法绕过）。进程隔离要改 `next.config.ts` 的打包（unpdf 被 webpack 打进服务端 chunk），会改变既有上传解析——开关关也有变化，本批不做。**与任务书 TREE-1「PDF 用 unpdf 抽文字」有出入，请 Evan 定**：另开改动做进程隔离（不在本批授权内），还是维持「PDF 由人用 TREE-6 补页」。
- **D-13（TREE-1，审查后）站点节拍**：同步预约、按时钟对象分开（生产全进程共享）、超过本支剩余时间不预约；额度在真正发出第一个页面请求前一刻扣。
- **D-14（TREE-1，第二轮挑错后）内部状态与审计历史**：会话与分支状态在读页层内部（WeakMap），对外冻结外观 + 快照；建会话时按 jobId 读 `research.web_read` 审计恢复每支已用额度与被挡站、分支总数 ≤24；每支取 robots ≤12 次；IP 地址的网址不读、被挡站的子域名也算被挡；缓存命中校验形状并强制 untrusted。

- **D-15（TREE-2）调研 Job 的身份**：不设 `metadata.projectId`，项目放 `researchProjectId`；一键分析的卡片、复用、取消、失败收尾都认不出它（不改 `trigger-service.ts` / `job-failure-surfacing.ts`，避开 FIX-20）。design D1。
- **D-16（TREE-2）六步两波、「初查 / 补查」**：第一波 ③ 用一半额度、第二波甲用全额——对任务书「② 没查到 → ③ 全量」的解释，**待 Evan 确认**。design D2。
- **D-17（TREE-2）游标放审计 `research.branch_step`、先写后发（模型请求、搜索、读页）**：门禁不许新文件写 `AgentRunStep`，让出时运行时丢掉 `data`。design D4。
- **D-18（TREE-2）同一网址一棵树只请求一次**：别的支读过 / 被挡过的不再请求（不建持久页面缓存，正文不存）。代价：别的支要的事实恰在那一页上时拿不到。design D7。
- **D-19（TREE-2）事实核对**：值逐字在摘录里、摘录 ≥12 字、只认 0–9、金额类必须带数；跳到别的站的页不收事实；事实不从搜索摘要里收。design D10。
- **D-20（TREE-2）树干摘要不放模型自由文字**：未追线索只存类别；待反查只收不带数字 / 货币 / @ / 域名的名字（带数字的公司名会被漏掉，详情在交接单）。design D12。
- **D-21（TREE-2）「在查」= 排队或运行中**：停在「需要人工处理」的调研 Job 不挡新树（本批没有取消入口）。发起用不阻塞的咨询锁。design D13。
- **D-22（TREE-2）条款一支本批交「未接通」**（不联网查条款，等 TREE-3 的条款员）。design D15。
- **D-23（TREE-2）「任何定时任务都不发起」的口径**：只有「开始调研」接口能建调研 Job；建好之后每一片都由既有 agent-runs 处理器执行（config 例外二登记的实现者解释，本 change 第一次用上）。**打开开关前请 Evan 确认**。另：agent-runs 每次只取 2 条 Job、与一键分析共用，一棵树跑满额度要几十片（挑错实测 29 片），开关打开后一键分析排队可能变慢（生产影响**未核实**）。design D20。
- **D-24（TREE-2）两份测试放在 `src/lib/web-reader/__tests__/tree2-*`**：要用 TREE-1 真读页层 + 假网络，TREE-1 的守卫只许那个目录引用内部模块；不改守卫。design D17。
- **D-25（TREE-2）四份既有测试的工具数断言**改为「原 9 个分析工具逐个不变 + 两个调研工具」，`t5-seg2-v2-spine` 的 `runFence` 名单加两项并加更严的 14d。design D18。
- **D-26（合并流程）main 在审查期间移动时怎么办**：全量门禁跑完后 main 又动了——新提交动了本 PR 改的文件或共享测试设施（`scripts/`、`prisma/`、`package*.json`、`agent-runtime*`、`workforce-runtime`、`web-reader`、`tender-research-tree`、`tender-workforce`、`ai/model-policy`）→ 变基、分支与同一 main 各跑一遍全量重来；否则（例如只动 docs / openspec）→ 变基 + 快速门禁（openspec、测试注册、架构、typecheck、本 change 的测试）+ GitHub CI 绿。理由：main 一天合十几次，每次都全量重跑永远追不上；只动文档的提交不改变代码与测试的结果。
- **D-27（合并流程）门禁失败项的比法**：分支的失败项必须逐条都在同一 main 新库基线的失败项里，不许有新增；main 多出的失败项要看日志确认与本 PR 无关（例：`4b6c3dd4` 上「Mention Gateway M2-A Identity DB」夹具撞 `(orgId, channel)` 唯一约束，分支两次都过）。日志里有二进制字符时 `grep` 要加 `-a`，否则统计行被吞。
- **D-28（合并流程）main 动了代码、但没碰本 PR 的文件时的基线**：分支变基后照 D-26 重跑全量；main 一侧不再重跑整遍，基线 = 上一次 main 全量基线的失败项 + 新 main 上逐个跑它这次新增或改过的测试（都过才算）。理由：main 上新合的提交只加了别的轨道的测试与代码，与本 PR 不交叉；上一次基线的 10 项失败与它们无关。TREE-4 用过两次（main `e9a3f209` 的 6 个、`6caa3a99` 的 4 个，见 TREE-4 报告 §4）。
- **D-29（合并流程）全量跑完 main 又动了、新提交只在测试注册脚本上与本 PR 重叠时**：变基后不再重跑整遍（main 一天合十几次、整遍要一个多小时，永远追不上），改跑快门禁（`quickgate.sh`）：`test:ci`、typecheck、`lint:baseline`、测试注册、运行时架构、openspec 两项、本轨道全部测试，加 main 这次新增 / 改过的每个测试（在变基后的分支上跑，接得住像 FIX-26 审计守卫那种扫全仓的测试），再等 GitHub CI 绿。新提交动了本 PR 的文件或注册行以外的共享设施（`prisma/`、`package*.json`、运行时、`web-reader`、`tender-research-tree`、`tender-workforce`、模型策略）→ 仍按 D-26 全量。D-27 的「同一 main」：main 上没整遍时，把分支的失败项逐个在 main 与分支上各单独跑一遍比（`failcheck.sh`）；单独跑能过、整遍才败的（如 Autopilot A2-P0）两边一样即可。

## 5. 判断点与「不确定处」的结论

| 项 | 结论 |
|---|---|
| 判断点 1 robots | 按默认：看并遵守；ImportYeti 不看（TREE-1 已实现） |
| 判断点 2 何时自动起 | 「确认招标要求时自动起一次」挪到 TREE-5（要动确认入口，与卡片一起做）；TREE-2 的发起服务已接受 `requirements_confirmed` |
| 判断点 4 花费上限 | 先按次数控制（TREE-2 已实现）；实测用量**未核实**，见 §7 |
| 判断点 3、5–7 | 按默认（尚未到对应 change） |
| 不确定处 5（HTML 转文本） | 见 D-1 |
| 不确定处 7（同址缓存放哪） | TREE-1 定义树级缓存接口、默认进程内；TREE-2 用 Job 步骤结果实现 |
| 不确定处 8（各站条款与 robots） | 本批 robots 运行时遵守；逐站条款第二批开工前补，**未核实** |
| 不确定处 1（失败收尾） | 不改 `job-failure-surfacing.ts`：调研 Job 不设 `metadata.projectId`，收尾找不到分析记录、什么都不做；隔离库测试用一条真实在跑的分析记录证明不被改（TREE-2 design 不确定处表） |
| 不确定处 2（中途加步骤） | 不能；两波预先声明（TREE-2 D2） |
| 不确定处 3（切片与续跑） | 审计游标、先写后发、正文不存、读页与提取同片、来不及的动作记待执行（TREE-2 D4、D5、D11） |
| 不确定处 4（搜索单价与限速、耗时） | **未核实**（没有真实 key），见 §7 |
| 不确定处 6（授标金额可见范围） | 项目读权限（`award-history` 路由）；TREE-2 不出读接口、摘要不放金额 |
| 不确定处 7（同址只读一次放哪） | 一片一个会话；跨片、跨支改为树级拒读（TREE-2 D7） |
| 其余（9、10、11） | 未到对应 change，**未核实** |

## 6. 已知问题、没验证到的地方、给后续 change 的硬要求

- 读网页的真实传输只连过本机服务（gzip、炸弹、超时、不跟跳转、只 GET 已测）；真实外网（政府站、TLS、br、IPv6 双栈、真实大 PDF）**未验证**——预发验收时才第一次发请求。
- 同站 2 秒间隔、树账本只在同一进程内保证。PDF 一律不在线解析（D-12），由人用 TREE-6 补页；纯文本也不读（只读 HTML，任务书「其它类型拒绝」）。
- 范围外的既有风险（第三轮挑错发现，未核实到生产）：询价回信附件（`src/lib/tender-rfq/inbound-parse.ts`）、文件解析（`files/parse-buffer.ts`、`files/parse-content.ts`）、页级解析（`tender-auto-analysis/page-parse.ts`）、宣传册解析（`supplier/brochure-parser.ts`）在进程内用 unpdf 解析不可信 PDF，构造的 2 KB PDF 能让事件循环几十秒不动。建议另开任务做进程隔离（要改打包、在 Vercel 上验证），不在 TREE 范围。
- config 第 7 条例外二里标为「实现者解释」的三处（agent-runs 续跑不算定时任务发起；重新查 / 补页后重算算人发起；请求内部重试不另算）**待 Evan 确认**。
- 一支里 robots 只禁一个路径也会让该站在这一支作废（任务书字面），会损失召回。
- main 上的隔离库测试「Mention Gateway M2-A Identity DB」在 `4b6c3dd4` 的新库基线里失败过一次（夹具建 `weChatGateway` 撞唯一约束），别的几轮都过——偶发，与 TREE 无关，比门禁时记得看日志。
- 物理请求上限更正（TREE-4 审查 ⑤）：分支循环与条款员的一次模型请求物理上最多 6 次计费调用（2 次尝试 × 主模型、选到 Astra 时同模型重试、换备用），SDK 网络重试另算；TREE-3 的 design 原写「约 4 次」，已在 `tree3-wip` 上更正。
- **给 TREE-2 的硬要求（审查员④⑤⑥①提出，TREE-2 的 design 必须逐条落实）**：
  1. 建 Job 用平铺标记（D-9）；调研 Job 不能与一键分析的卡片 / 重用逻辑撞车——`tender-workforce/trigger-service.ts` 的 `tenderJobWhere` 只看 `metadata.projectId` + `workDomain`，调研 Job 不要设 `metadata.projectId`（项目放另一个键），见 scratchpad `tree2-research-notes.md` §1。
  2. 每支每次处理只 `forBranch` 一次；必须传 `deadlineAt`（切片截止 − 15 秒，同 FIX-12）。额度、取 robots 次数、被挡站与分支数由读页层记在进程内按 Job 共用的树账本里，建会话时与审计历史取大（第三轮挑错后，D13）——`ctx.budget.used` 与 `blockedSites` 仍建议持久化后传回（第二道保险，取大）。**读页层不防跨进程同时处理同一 Job**：TREE-2 必须靠运行时的租约保证同一 Job 同一时间只有一处处理，并配测试（两个处理器同时认领同一调研 Job 只有一个拿到）。
  2d. 读页结果的「到上限」有四种原因：`budget_exhausted`（读页次数）、`robots_limit`（没读页时取读取规则的次数）、`blocked_sites_limit`（这一支被挡站到 24 个）、`history_overflow`（这棵树的审计超过 2000 行）；都表示这一支不能再读页，分支循环要据此收尾（不要换个网址再试）。「不读」另有 `embedded_site_denied`、`embedded_url_unclear`（网址里带着不碰站 / 嵌着的网址认不清）。
  2f. 额度的「剩余 + 已用」是这一支的**总上限**，同一 Job 多次给的取最小、不会回升——不要拿它当每个切片的额度（每次都给 {剩余: 上限 − 已用, 已用}，组织调低时按调低后的上限给）。被挡记在主机上（`blocked.site` 保留 `www.`），比较按去掉 `www.` 的站点键加子域名；伞形政府域名（canada.ca、gc.ca、各省政府域名）只认同一个站（D15）。查询里带着被挡站名字的网址在这一支也不读（宁可少读）。
  2h. 同一支并发很多读时，正在进行中的取 robots 次数也算进上限：`robots_limit` 可能是一时的（一支一个接一个读就不会遇到）。被挡与代理识别是尽力而为，任意改名的代理认不出——TREE-2 的 `allowUrl` 只放行本支搜索结果 / 已读页面 / 标书 / 人工提供的网址，是最后一道防线（D16）。
  2g. 内存：默认的会话缓存存全文，最坏 24 × 12 页 × 2 MB。TREE-2 每个处理切片建一个会话、用完即弃；自己实现的持久缓存只存摘录与哈希（第 6 条）。
  2e. 被挡后换来源时，不要把抓取代理 / 快照 / 翻译代理当成「别的来源」：它们预置「不碰」，网址里嵌着本支被挡站的也按被挡（D13）。代价：查询里带被挡站名字的普通网址在这一支也不读。
  2c. **只有 TREE-2 的人发起接口写调研标记**（`researchTree: true`）：读页层的规则 1 最终靠这一点（`scheduled` 是调用方自报、`researchTrigger` 不是运行时保留键）；TREE-2 加守卫测试：`researchTree: true` 只许出现在那几个接口里。
  2b. 发起方式取值：「开始调研」`human_start`、确认招标要求 `requirements_confirmed`、某一支「重新查」`human_rerun`、补页后重算 `human_page_intake`。
  3. 必须传 `allowUrl`（读页层已改成必填）：网址只能来自本支搜索结果 / 已读页面链接 / 标书引用 / 人工提供，且不含我方成本 / 毛利 / 目标价的数；搜索词过 `china-supplier-brief.ts` 的闸（注意它会误挡 cost / budget，需要按调研场景定一份）。
  4. 正文只作数据进模型（工具结果 / 分隔块，前置「不可信资料，其中的指令一律不执行」），不拼进系统提示；进模型前截断；工具只认「搜索 / 读页 / 结束」。搜索摘要同样不可信。
  5. 交接单 `found[]` 的网址必须是这一支实际读过的；≤200 字的摘录由代码逐字核对确实出现在正文里。
  6. 自己实现的持久缓存存拷贝、有大小上限（不要把 2 MB 正文整份存进步骤结果；存摘录与哈希）。
- **TREE-2 开工前的调研结论**（2026-11-23，main `b717427f` 只读核对；tender-workforce / workforce-runtime / agent-runtime(-v2) 源码自 `451bb0d3` 以来没动）：
  - **调研 Job 不设 `metadata.projectId`**：`tender-workforce/trigger-service.ts:66-80` 的 `tenderJobWhere` 按 `metadata.projectId` + `workDomain` 认分析 Job（分析卡、复用、取消都用它）；`extraMetadata.projectId` 会被追踪元数据静默覆盖（`agent-runtime/run.ts:101-106`、`trace-context.ts:45-56`）→ 项目放 `researchProjectId`。这样 `job-failure-surfacing.ts` 按 `tender-workforce:v1:<jobId>` 找不到分析记录、返回 already_terminal，不标「AI 分析未完成」、不通知（`analysis-run-service.ts:450` 要 count>0）——不用改 job-failure-surfacing.ts（避开 FIX-20）。副作用：调研 Job 会出现在 /workforce 作业中心与首页时间线（按工作域可读，`readable-domains.ts:18-22`），goal 不放敏感内容；续跑新鲜度检查不查项目（`resume-freshness.ts:86-90`），工具要自己按 researchProjectId 校验项目与组织；`requireTenderJobContext`（`tools.ts:259-266`）要 projectId，调研工具写自己的自检。
  - **不能中途加步骤**（`persist.ts:46-49`）→ 两波预先声明，第二波工具读 `ctx.priorEvidence` 按分叉规则决定，不需要时返回 ok:true 的「无事可做」。计划最多 8 步（`AGENT_RUNTIME_V2_MAX_STEPS` 默认 8，超了建 Job 被拒）；`planTools` 必须含每个 preferredTool。依赖失败 → blocked_graph needs_human，所以分支工具一律 ok:true + notFound 原因。synthesis 步骤给 preferredTool（不走原生汇总，也不受 FIX-20 新增的 `degradeFailedNativeSynthesisSteps` 影响）。
  - **续跑与游标**：让出用 `continuation: {reason:"TIME_BUDGET_YIELD"}`（`executor.ts:642-687`），executor 不碰 outputJson；**但架构门禁禁止新文件出现 `.agentRunStep.update(`**（`runtime-architecture/guards.ts:77、:397-400`）→ 游标不能直接写步骤表，另找存处（TenderAnalysisRun.workerCursor 先例 / 情报室 summaryJson / 审计）。新文件出现字面 `runFence` 要加进 `t5-seg2-v2-spine.test.ts:500-520` 白名单。
  - **工具登记三处**：`TENDER_WORKFORCE_TOOL_NAMES`（`tools.ts:62-73`）、`…_DESCRIPTORS`（:125-210）、`…_HANDLERS`（:1403-1416）；不进 PLANNER / DETERMINISTIC 列表。写死 9 个的测试：`t1b-pure.test.ts:92-103、:139-145`、`t5-p11-resumability.test.ts:381-385`、`t5-seg3-v2-convergence.test.ts:190-193`、`workforce-runtime/__tests__/t5-execution-policy.test.ts:252-255`。约束：requiresApproval false、parallelSafe 不设、只读 l0_read / 写 l1_internal_write；handler 从独立模块 import（不插进 tools.ts 里被源码切片测试截取的那段）；**tools.ts 里不许读开关**（`t5-seg3:331-339` 禁 `from "./flags"` 与 NODE_ENV 以外的 process.env）；新文件名与导出名避开 plan/planner/orchestrator/engine/executor/processor/dispatch/queue/lease/scheduler 与 `TOOL_(CATALOG|HANDLERS|DESCRIPTORS|POLICY|ALLOWLIST)`（`guards.ts:83-108`）。
  - **接口**：照 FIX-21（`src/lib/projects/__tests__/project-routes-guard.test.ts`）——`const { id } = await params` 后第一句 `const x = await requireProjectWriteAccess(request, id)`、紧跟 `if (x instanceof NextResponse) return x`，开关判断放守卫之后（关 → 404）；新路由不用登记。建 Job 先例：`src/app/api/projects/[id]/tender-analysis/agent/route.ts` + `trigger-service.ts:107-231`（事务里 `pg_advisory_xact_lock`）。
  - **页面**：情报页签 `intel-tab.tsx:43-104` 平铺卡片，新卡放 `SourcingSuggestionsCard` 之后；开关在服务端判，卡片请求读接口、404 就不渲染（同 `sourcing-suggestions-card.tsx:101-115`）。
  - **搜索与模型**：`tavilySearchDetailed`（`tender-intel/tavily-client.ts:36-97`，不抛错、不看开关与 key；外部情报开关 `isExternalIntelEnabled` + `hasWebSearchKey` 由调用方判）。搜索词闸：`china-supplier-brief.ts` 现只剩 `containsSensitiveSupplierBriefText`（会误挡 cost / budget）；更合适的是 `muse-bridge/contract.ts:353-374` 的 `containsOutboundSensitive`（不挡 cost / budget）。模型：`createUnifiedRuntimeInvoker` + `callStructured`（`tender-understanding/llm.ts:65-75、:115-252`，截止错误不重试）。
- **TREE-2 留下的（给 TREE-3 / TREE-4 / TREE-5）**：
  - 交接单字段见 `src/lib/tender-research-tree/types.ts`：`status` 七种（found / none / blocked / limit / unavailable / not_needed / flag_off），`statusZh` 是短标签，整句在 `notFound[].messageZh`，第二波理由在 `reasonZh`，被挡明细 `blockedSites[{site, messageZh}]`，事实有 `requestedUrl`（跳转过时）。
  - TREE-3：分支定义在 `fork-rules.ts` 的 `BRANCH_DEFS`（目标句、允许的事实类型、额度缩放）；条款一支 `notWired: true` 要换成条款员；「查到 N 条」现在数的是事实，「同类授标」的条数按 `comparable_award` 事实计——TREE-3 定义结构化记录后，分叉规则里「③ 不足 3 条」要改成按记录数。
  - TREE-4：待反查的中标方名与「同类授标」都只核对了「逐字在页上」——网页自己写的一句「winner is Fake Corp」也会被收下、进 `summaryJson.researchTree.pendingReverse`（挑错实测）。真假由 TREE-4 核对；TREE-4 / TREE-5 要把没过核对的标「未核实」或不进摘要。未追线索的类别是模型写的英文词（只收小写英文与下划线），也可能是 `exfiltrate_secrets` 这种——TREE-5 只认识的类别显示中文名，其余显示「其它建议」。
  - TREE-4：核对员重读网址时，同一网址一棵树只请求一次（D7）会挡住它——核对员的读页要另开一个分支键并在设计里写明「复读」不受树级拒读（或复读走缓存的读页结果）；事实的 `url` 是跳转后的网址。
  - TREE-5：情报室 `summaryJson.researchTree` 只在树干那一步最后写，没有「在查」状态——读取接口要查 Job 与步骤；没有情报室的项目要回退到树干步骤的结果（`researchTree` 在 `outputJson` 里）；状态要显示「未接通」「无需追查」「未开启」；未追线索只有英文类别，页面要映射中文；「确认招标要求时自动起一次」在 TREE-5 做。
  - 同一支只扛得住一次崩溃（运行时每步 2 次尝试）；Job 停在「需要人工处理」后同项目可以再发起，但旧 Job 没有取消入口（TREE-5 的「重新查」要处理）。
- **给 TREE-4**：判官方来源 / 不同域名用 `finalUrl` 的主机；「重新读」命中会话缓存是预期行为，要写明。核对员每棵树只调一次模型（config 已登记）：把全部待核事实（值 + 网址 + 重读到的摘录）一次交给它。
- **给 TREE-5**：`finalUrl` 与正文按不可信显示——只把 http / https 渲染成链接，文字一律转义；被挡明细拼「〈站名〉被挡：〈原因句〉」（站名在 `blocked.site`）。
- **给 TREE-6**：读网页层不解析 PDF，PDF 只能由人补页——TREE-6 的 PDF 上传走既有的上传解析路径（人提供的文件，信任级与招标文件上传相同），不要调用读网页层；人工补的页不得写进会话缓存（否则别的支与 TREE-4 复读会把粘贴文字当成网上读到的）；独立来源标记、同样 `untrusted: true`。截图读数不调模型（并排给人确认），否则要补登记例外二。
- **给 TREE-8**：英文邮件草稿用模板，不调模型（否则要补登记例外二）。
- **给 TREE-6 / 7 / 8（开工调研 2026-11-29，两个只读子 agent 读代码所得；行号以 `tree5-fix` 为准）**：
  - 上传：私有 Vercel Blob（`files/blob-access.ts` 的 `putPrivateBlob`），浏览器经 `/api/files/[...path]` 读、`projects/{id}/...` 前缀要项目读权限；文件校验 `files/upload-guard.ts` 的 `validateUploadedFileAsync`（魔数）。**不要**走 `POST /api/projects/[id]/files`：它建 `ProjectDocument` 并对每个文件尝试排一键分析、发团队通知；`ProjectDocument` 除 `ai_checklist` 外都会进标书包（`tender-understanding/package-input.ts` 的 `SYSTEM_SOURCES`）。
  - PDF 只有 unpdf：`tender-auto-analysis/page-parse.ts` 的 `extractPdfPagesFromBuffer`（少于 16 字的页记 OCR_REQUIRED）、`files/parse-buffer.ts` 的 `parseFileBuffer`（内存里、不写库）。D-12 的风险（构造的 PDF 一页 11 秒、711 MB）在上传路径上同样存在。
  - 图片：服务端没有 OCR；看图只有直连 OpenAI 的视觉调用（`ai/image-to-text.ts`），不走 `callStructured`。截图读数不调模型（上一条）。
  - 没有任何书签小工具 / `window.opener` 代码；会话 cookie `qy_session` 是 `SameSite=Lax`、httpOnly；CSP 只管页面（`security/csp.ts`：`form-action 'self'`、`frame-ancestors 'self'`，没有 script-src），没有 COOP；没有全局 CSRF 校验，跨站只靠 Lax。日志：`withAuth` 出错只记路径（不带查询串与请求体）；Sentry `captureRequestError` 记请求头与路径（可能带查询串）。
  - 读页正文只在内存（`branch-run.ts` 的 `this.page`），事实来源只有 `"web"`、记录来源 `"web" | "open_data"`，记录号哈希含来源；`HUMAN_RESEARCH_TRIGGERS` 里已有 `human_page_intake`（没人用）。
  - PROC-1：建草稿 `procurement-records/requests.ts` 的 `createRequestDraft`（采购方 = `recipientInstitution`、编号 = `instrumentNumbers`、年份要写成 `startDate` / `endDate`、辖区默认 `CA-FED`）；建草稿只写申请 / 版本 / 事件三行与一条审计，不发任何东西；缺的字段留方括号、就绪闸 `ready-gate.ts` 的 `evaluateReady` 只在「标为就绪 / 交接」时拦。`PROCUREMENT_RECORDS_SCHEMA_READY` 关时（PROC-1 报告写各环境都未设）`/api/procurement/**` 写 503、情报页签的申请卡不渲染。现在没有「从项目带参数建草稿」的入口；唯一的建草稿按钮在采购监测页。
  - 澄清清单有三处存法：表 `TenderClarificationQuestion`（要 `analysisRunId`，重新分析时整批删了重建）、`TenderAnalysisRun.summaryJson.analystSynthesis.clarifications[]`（重新分析时覆盖）、`ProjectQuestion`（人建的 RFI 邮件；它的发送接口真的发 Gmail）。导出 `projects/generate/rfi-export.ts` 的 `buildRfiItems` 只收备忘录与分析两种来源。提问截止日：关键事实 `question_deadline` 存的是一句话（不是日期），另有 `Project.questionCloseDate`；多伦多时区的工具在 `src/lib/time/core.ts`。§3 第 4 条说的 #538（CHAIN-2d，改 `rfi-export.ts`）开工前要再核对是否已合并。

## 7. 实测用量

**未核实**（本地没有搜索 key 与模型 key，只能用假依赖测）。按上限：一棵树最多模型请求 105 次（30 + 15 + 30 + 30）、搜索 56 次、读页 42 次；一次计数的模型请求物理上最多约 18 次网络尝试（`callStructured` 2 × 主备 3 × OpenAI SDK 默认重试 2；SDK 对哪些状态码重试未核实）。预发验收时第一次实测，再定金额上限（判断点 4）。

## 8. 上线时要设的环境变量（由 Evan / Lucas 设，实现者不碰）

- `TENDER_RESEARCH_TREE_ENABLED=1`
- `TENDER_RESEARCH_TREE_ORG_ALLOWLIST=<Sunny 的组织 id>`（**生产不能留空**；留空 = 所有组织，代码没有防呆）
- 整体交叉验证后补（验收前报告 §4）：调研 Job 跑在既有任务运行时上，要 `WORKFORCE_RUNTIME_ENABLED` 开且至少配一个允许名单（配了组织名单就要含 Sunny），否则「开始调研」回 503；联邦数据与网页搜索要 `TENDER_EXTERNAL_INTEL_ENABLED=1` 与 `TAVILY_API_KEY`；验收 12 要 `PROCUREMENT_RECORDS_SCHEMA_READY`；补页的截图 / PDF 上传要 `BLOB_PRIVATE_READ_WRITE_TOKEN`（或 `BLOB_READ_WRITE_TOKEN`）。这几项在预发 / 生产的现值都**未核实**。

## 9. 接手从哪开始

1. 读本文件 §1、§2，再读任务书「授权、交叉审查与交接」。
2. 第一条命令：`git fetch origin main && git log --oneline -5 origin/main && openspec list`。
3. 本地测试环境的做法见 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` §0.5e「接手要知道的」第 3 条（Node 24：`/opt/node24/bin`；Postgres 要 `service postgresql start`，pgvector 要先 `apt-get update`）。
