# BIDPAGE 交接（「标书与报价」页改版，BIDPAGE-1 ～ 8）

> 只写核对过的事实；没核对的写「未核实」。每合并一个 PR 更新一次。

## 0. 接手的人从这里开始

1. 先读本文件 §1 ～ §3，再读任务书 `docs/QINGYAN_BIDPAGE_BID_QUOTE_REDESIGN_TASKBRIEF.md`（尤其「合并授权、交叉验证与交接」与附录 C）。
2. 第一条命令：`git fetch origin && git log --oneline -5 origin/main && openspec list`（看 main 走到哪、有没有进行中的 change）。
3. 正在做的那个 change 用 `/opsx:continue <change>` 或 `/opsx:apply <change>` 接着做，不要重开。

## 1. 当前状态（2026-11-30）

| 项 | 值 |
|---|---|
| 当前 main | `2cf42e17`（#636 BIDPAGE-8b 归档合并后） |
| 工作分支 | `claude/laughing-curie-2b9s1v`（每个 PR 合并后从最新 main 重开同名分支做下一个） |
| BIDPAGE-1 | **已合并**（#557，`d1b0d3e2`，2026-11-23）；开关默认关，合并后页面无变化；生产部署：**已部署**——2026-11-23 04:41 UTC `release-drift`（workflow_dispatch，run 45113342662）读到线上 `deployedCommit = f9c73ba`，即 main 当时的最新提交，`d1b0d3e` 是它的祖先（中间只多了 FIX-21 的归档 #560）。合并后约 1.5 分钟那次查时线上还是 `212613e`（太早）。开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-23-bid-page-v2-shell`（主规格 `tender/bid-page` 13 条），归档 PR 见下表 |
| BIDPAGE-3 | **已合并**（#564，`c376be86`，2026-11-23 09:31）；开关默认关；生产部署：**已部署**——2026-11-23 09:47 UTC `release-drift`（workflow_dispatch，run 45150109772）读到线上 `deployedCommit = c376be8`，与 main 一致；合并后约 1 分钟那次（run 45147965079）线上还是 `2a0eb96`（太早）。开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-23-quote-line-mode-persist`（主规格 `tender/quote-line-mode` 15 条、`tender/bid-page` 改 3 条），归档 PR 见下表 |
| BIDPAGE-4 | **已合并**（#581，`4b6c3dd4`，2026-11-23）；开关默认关；生产部署：**已部署**——2026-11-23 13:50 UTC `release-drift`（workflow_dispatch，run 45187960729）读到线上 `deployedCommit = 4b6c3dd`，与 main 一致。开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-23-quote-lump-sum-mode`（主规格新增 `tender/quote-lump-sum-mode` 19 条、`tender/quote-line-mode` 改 6 条；1 个子代理逐字核对主规格与增量一致），归档 PR 见下表 |
| BIDPAGE-6 | **已合并**（#587，`8a866cd8`，2026-11-23 17:34 UTC）；开关默认关；生产部署：**已部署**——2026-11-23 17:48 UTC `release-drift`（workflow_dispatch，run 45231665741）读到线上 `deployedCommit = 8a866cd`，与 main 一致；合并后约 3 分钟那次（run 45229549529）线上还是 `5eade65`（太早）；开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-23-quote-one-step-confirm`（主规格新增 `tender/quote-one-step-confirm` 23 条、`tender/quote-line-mode` 改 2 条、`tender/bid-page` 改 3 条、`notifications/click-targets` 加 1 条；归档前在增量里补了新能力的 Purpose、把「按招标方价格表导出」正文缩到 500 字以内，主规格只由归档生成；1 个子代理逐字核对主规格与增量一致），归档 PR 见下表；报告 `docs/QINGYAN_BIDPAGE-6_REPORT.md` |
| BIDPAGE-5 | **已合并**（#601，`d3d962eb`，2026-11-29 20:52 UTC）；开关默认关；生产部署：**已部署**——2026-11-29 21:10 UTC `release-drift`（workflow_dispatch，run 46310599800）读到线上 `deployedCommit = d3d962e`，即 #601 的合并提交；工作流报失败是因为 main 已前进到 `e87dc3c`（#603，只有交接文档）。合并后约 7 分钟那次（run 46309570869）线上还是 `79f1b1c`（太早）。开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-29-quote-margin-advice-market`（主规格新增 `tender/quote-margin-advice` 20 条；归档前增量已有 Purpose、每条正文都在 500 字以内，没再改；1 个子代理逐字核对主规格与增量），归档 PR 见下表；报告 `docs/QINGYAN_BIDPAGE-5_REPORT.md` |
| BIDPAGE-2 | **已合并**（#608，`959a6352`，2026-11-30 02:45 UTC）；开关默认关；生产部署：**已部署**——2026-11-30 03:04 UTC `release-drift`（workflow_dispatch，run 46344748972）读到线上 `deployedCommit = 400c718`，与 main 一致，`959a635` 是它的祖先（之后只多了 #612 交接文档）；合并后约 1 分钟那次（run 46342896758）线上还是 `75445b2`（太早）。开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-30-bid-page-sourcing-step`（主规格新增 `tender/bid-page-sourcing` 22 条、`tender/bid-page` 改 3 条、`tender/rfq-supplier-attachment` 改 3 条、`tender/supplier-identity-guard` 改 1 条、`tender/rfq-web-entry` 加 2 条；1 个子代理按要求切块重放增量、与主规格逐字节比对，五个文件全部一致，未提到的要求逐字节未变，strict 172/172），归档 PR 见下表；报告 `docs/QINGYAN_BIDPAGE-2_REPORT.md` |
| BIDPAGE-7 | **已合并**（#622，`ede98fde`，2026-11-30 10:56 UTC）；开关默认关；生产部署：**已部署**——2026-11-30 11:10 UTC `release-drift`（workflow_dispatch，run 46406793893）读到线上 `deployedCommit = ede98fd`，即 #622 的合并提交；合并后约 1 分钟那次（run 46404717225）线上还是 `7445ecf`（太早）。开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-30-bid-page-documents-step`（主规格新增 `tender/bid-page-documents` 17 条、`tender/bid-page` 改 3 条），归档 PR 见下表；报告 `docs/QINGYAN_BIDPAGE-7_REPORT.md` |
| BIDPAGE-8 | **已合并**（#627，`0dcbb457`，2026-11-30 17:04 UTC）；开关默认关；生产部署：**已部署**——2026-11-30 17:19 UTC `release-drift`（workflow_dispatch，run 46471994270）读到线上 `deployedCommit = 0dcbb45`，即 #627 的合并提交，与 main 一致；合并后约 11 分钟那次（run 46471250383）线上还是 `6f4d383`（太早，Vercel 17:18 才建这次的生产部署）。开关没设，页面与改版前相同（开关是否确实未设：未核实，会话看不到生产环境变量）；归档 `2026-11-30-bid-page-zh-copy`（主规格新增 `tender/bid-page-chinese-ui` 10 条，`tender/bid-page`、`tender/bid-page-sourcing`、`tender/quote-line-mode` 各改 1 条，`tender/rfq-web-entry` 加 1 条；主规格 strict 181 / 181；1 个子代理以 `0dcbb457` 为基准逐块比对：10 + 1 条新增与 3 条改动逐字节同增量、改动的在原位，增量没提到的 63 条逐字节未变，4 个已有文件按增量重建与归档结果逐字节相等，归档目录 9 个文件都是不改内容的改名），归档 PR 见下表；报告 `docs/QINGYAN_BIDPAGE-8_REPORT.md` |
| BIDPAGE-8b | **已合并**（#635，`8ce5f03e`，2026-11-30 20:12 UTC；Lucas 2026-11-30 授权「你来合并」——第九个 PR，不在八个 PR 的自行合并授权内）；修整体交叉验证查出的「新页面显示报价的系统标题 `PROJECT_SUPPLY_INSTALL v1`」与 `tender/quote-margin-advice` / `tender/bid-page-chinese-ui` 规格矛盾；开关后面，开关关零变化；生产部署：**已部署**——2026-11-30 20:24 UTC `release-drift`（workflow_dispatch，run 46505753262）读到线上 `deployedCommit = 8ce5f03`，即 #635 的合并提交，与 main 一致；归档 `2026-11-30-bid-page-acceptance-fixes`（主规格 `tender/quote-one-step-confirm` 加 1 条、`tender/quote-margin-advice`、`tender/quote-line-mode` 各改 1 条；strict 181 / 181；1 个子代理以 `8ce5f03e` 为基准逐块比对：1 条新增与 2 条改动逐字节同增量、改动的在原位，增量没提到的 56 条逐字节未变，归档目录 7 个文件都是不改内容的改名），归档 PR 见下表；报告 `docs/QINGYAN_BIDPAGE-8b_REPORT.md`；本 PR 也带进了验收前报告、本交接与总交接索引 |
| 正在做 | 八个 change + BIDPAGE-8b 都已合并、部署、归档；新 change `bid-page-first-render`（BIDPAGE-1b，首屏不先渲染旧页面）**只出了四件套**，等 Lucas 看 |
| 下一步 | ① Lucas 审 `openspec/changes/bid-page-first-render/` 四件套（判断点见 design：项目接口带一位 vs 其它做法、10 秒退路）；同意后 `/opsx:apply bid-page-first-render` → 门禁 → 六维审查 + 交叉验证 → PR，合并由 Lucas 拍板；② 验收前报告 §6 其余几条（验收 5 的价格表验法与口径、验收 7 的标题理解、config.yaml 第 7 条）仍等 Lucas / Evan；③ 打开开关前过 §5 前置条件；预发验收与设开关由 Evan / Lucas 做 |

| change | ID | 状态 | PR | 分支 |
|---|---|---|---|---|
| `bid-page-v2-shell` | BIDPAGE-1 | 已合并、已归档 | #557（合并 `d1b0d3e2`）；归档 #561（合并 `b717427f`） | `claude/laughing-curie-2b9s1v` |
| `quote-line-mode-persist` | BIDPAGE-3 | 已合并、已归档 | #564（合并 `c376be86`）；归档 #572（合并 `325cbdc0`） | `claude/laughing-curie-2b9s1v` |
| `quote-lump-sum-mode` | BIDPAGE-4 | 已合并、已归档 | #581（合并 `4b6c3dd4`）；归档 #582（合并 `9ff1b29e`） | `claude/laughing-curie-2b9s1v` |
| `quote-one-step-confirm` | BIDPAGE-6 | 已合并、已归档 | #587（合并 `8a866cd8`）；归档 #589（合并 `96113ce4`） | `claude/laughing-curie-2b9s1v` |
| `quote-margin-advice-market` | BIDPAGE-5 | 已合并、已归档 | #601（合并 `d3d962eb`）；归档 #604（合并 `6caa3a99`） | `claude/laughing-curie-2b9s1v` |
| `bid-page-sourcing-step` | BIDPAGE-2 | 已合并、已归档 | #608（合并 `959a6352`）；归档 #613（合并 `8566742c`） | `claude/laughing-curie-2b9s1v` |
| `bid-page-documents-step` | BIDPAGE-7 | 已合并、已归档 | #622（合并 `ede98fde`）；归档 #623（合并 `be7f6ebb`） | `claude/laughing-curie-2b9s1v` |
| `bid-page-zh-copy` | BIDPAGE-8 | 已合并、已归档 | #627（合并 `0dcbb457`）；归档 #634 | `claude/laughing-curie-2b9s1v` |
| `bid-page-acceptance-fixes` | BIDPAGE-8b | 已合并、已归档 | #635（合并 `8ce5f03e`）；归档 #636（合并 `2cf42e17`） | `claude/laughing-curie-2b9s1v` |
| `bid-page-first-render` | BIDPAGE-1b | 四件套，待 Lucas 审 | 草稿 PR（见下方提交） | `claude/laughing-curie-2b9s1v` |

上线顺序：1 → 3 → 4 → 6 → 5 → 2 → 7 → 8。

## 1a. 验收前报告的结论（2026-11-30，详见 `docs/QINGYAN_BIDPAGE_PREACCEPTANCE_REPORT.md`）

- 验收九条：2、3、4、6（本地部分）、7、8、9 已验证；1、5 各有一处未通过，都因为**开关开着时每次进页签先渲染几秒改版前的旧页面**（英文界面词；看不到金额的人的浏览器收到旧接口的 `sellingPrice` 与供应商报价）——§5 第 4 条早已列为打开开关前要人定的事，报告建议另起 change 修掉再开。
- 跨 PR 查出 1 条应改 + 1 处规格矛盾 → BIDPAGE-8b（#635）已修，待合并。其余可选项（重复实现、文案统一、死代码等）列在报告 §2。
- 要人定的六条在报告 §6。

## 2. 授权与拍板（原话与日期）

- Evan 2026-11-22 18:01：八个 PR 由实现者自行合并，条件见任务书「合并授权、交叉验证与交接」六条；改环境变量、打开开关、对外发东西不在授权内。
- Lucas 2026-11-22：合并后「GitHub 上合并提交的部署状态，确认是部署了就行」。
- Lucas 2026-11-22：附录 C 的 A、B、C「都按你推荐」。
- Lucas 2026-11-30（会话里答复两问）：BIDPAGE-8b PR #635「你来合并（推荐）」；首屏先渲染旧页面「另起 change 修掉（推荐）」——选项里写明「也在八个 PR 授权之外，我先出四件套给你看，不先动代码」。
- Lucas 2026-11-22：「现在起，这个项目交给你全权负责，都按照你的推荐来，合并也交给你做，PR 的审查需要用子agent多方面交叉审查，记得做好hand off」。据此：每个 change 的归档小 PR 也由实现者合并。

## 3. 判断点与不确定处的结论

| 项 | 结论 | 落在哪 |
|---|---|---|
| 判断点 1 ～ 6 | 按任务书默认 | 各 change 的 design |
| 附录 C 的 A / B / C | 拍板按推荐（共用代码按开关分流 / 入口改 `page.tsx` / 金额门 = 内部成本 ∧ 财务查看权） | 任务书附录 C |
| 附录 C 的 D ～ K | 按默认 | 任务书附录 C |
| 不确定处 2 | `engineConfigSchema` 非严格、`engineOf` 用 `safeParse`，加可选字段不会让旧数据失败；不认识的做法值只丢自己（`.catch`）；专业模式保存的表头不收做法字段 | 任务书附录 C；BIDPAGE-3 design D1 |
| 不确定处 1 / 4 | 逐行只用引擎一套算法，四个数取引擎；Σ行合计与引擎合计差 ≤ Σ(数量 × 0.005)（数量带小数的行再各加 0.005），数量大时可达上百加元；行毛利率接近整体但不总相同 | 任务书附录 C；BIDPAGE-3 design D4；报告 §6 第 4 条请 Evan 确认 |
| BIDPAGE-3 出入 | 七条（proposal）：没有财务查看权的人看不到报价合计；不恢复编辑；逐行只配只供货；提交批准仍在专业模式；行实际从招标分析带入；差额上限；类别与说明细节 | `openspec/changes/archive/2026-11-23-quote-line-mode-persist/proposal.md`；报告 §6 |
| 不确定处 3 | 用现在的代码复现不出来：有截标日时 `replyBy` 为空只会是询价单没生成成功，而这时入口不可发、抽屉打不开（审查 ① 核过 `build.ts`、`web-entry.ts`）。新页面把几种原因分开写（没有截标日 / 有截标日、入口可发 → 「请尽快」/ 有截标日、入口不可发 → 「还算不出来：原因」）；生产上的情形：**未核实**，留到预发 | BIDPAGE-2 design D7；proposal 出入 2 |
| 不确定处 5 | 实现会话连不上生产库，未核实；BIDPAGE-6 用合成数据回归（0 份 / 1 份 / 已有另一份 / 两份已批准没选 / 另一份已中标）；只读查询在 `docs/acceptance/bidpage-6/prod-check.sql`，留给 Lucas / Evan 跑 | BIDPAGE-6 design「Migration Plan」 |
| BIDPAGE-1「下一步」规则 | 「已定」「有未定的报价」挪到找供应商之前；招标分析那条只在没往下走时命中；新增「看供应商回复，把报价录入」；询价按每家供应商最近一次算（共 8 条出入） | `openspec/changes/archive/2026-11-23-bid-page-v2-shell/design.md` D3；主规格 `tender/bid-page` |
| BIDPAGE-1 金额门 | 内部成本权限（`resolveQuoteCapabilities`）∧ 财务查看权（`canReadAll`），与报价引擎开关无关；只决定新页面挂不挂带金额的旧组件，不是数据保护 | design D4 / D5 |
| BIDPAGE-1 临时出入 | 看不到金额的人在新页面 ① ② 暂时不能起草询价、编辑报价。起草询价已由 BIDPAGE-2 恢复（能编辑项目 = 项目管理员 / 负责人 / 组织管理员；operator 本来就没有项目写权限）；编辑报价**不恢复**——Evan 2026-11-22 对 CHAIN-2e 的答复 ①（`docs/QINGYAN_CHAIN-2b_REPORT.md` §6 第 4 条）：不是项目负责人的投标同事不新建、编辑、批准报价，谁做报价谁就是负责人（负责人有财务特权）；逐行表本身就是成本，编辑必须看见成本 | BIDPAGE-1 design D5；BIDPAGE-3 design D7 |

## 4. 已知问题与没验证到的地方

- 预发验收、生产页面、Sunny 组织 id：实现会话访问不到（未核实）。
- **旧接口仍给金额**（`/quote-engine*`、`/inquiries`、`/quotes`、`GET /api/projects/{id}` 的 `ourBidPrice` / `winningBidPrice`）：附录 C 决定 C 留给 CHAIN-2e。开关开着时，入口第一次渲染与汇总接口第一次出错时仍是旧页面，期间看不到金额的人照今天的口径拿到金额（不新增暴露）。见 §5 上线前置条件。
- ③ 的「内部项目分析 PDF」在项目同时有我方报价与中标价时会写出两者，有编辑权、没有财务查看权的人能生成：由 BIDPAGE-7 按金额门处理。
- 全量门禁的「Mention Gateway M2-A Identity DB」在同一个库上第二次跑会因残留的平台组织 wecom 网关行撞唯一约束（与本任务无关）；跑全量前先删：`DELETE FROM "WeChatGateway" WHERE "orgId"='__qingyan_platform__' AND channel='wecom' AND "corpId" LIKE 'corp_shared_%';`。
- 本地起过 `next dev` 后，`.next/dev/types/routes.d.ts` 可能被写坏，导致 `npm run typecheck` 报一串 `.next/dev/types` 语法错：删掉 `.next/dev` 再跑。
- 跑 `npm run test:ci` 要用 CI 同款环境变量（`DATABASE_URL=postgresql://ci:ci@127.0.0.1:5432/ci?schema=public`、`NODE_ENV=test`、**不设** `DATABASE_ENVIRONMENT`）：带着隔离库的变量跑，会把子集里的隔离库端到端测试也跑起来，停在 main 上既有失败的 RFQ-AUTO-2（2026-11-23 踩过）。
- 合并后怎么看生产部署：工具里查不到单个提交的部署状态，容器也连不上生产（出站代理拒绝）。用仓库自带的 `release-drift` 工作流（`workflow_dispatch`）：它读 `https://qingyan.ca/api/health` 的 `checks.deployedCommit` 与 main 比对，日志里有「生产与 main 一致（<短 sha>）」或「生产部署落后于 main」。部署要几分钟，合并后过一会儿再触发。
- main 动得很勤（别的轨道的归档 / 交接文档 PR）：合并前每次 `git fetch` 发现 main 动了都要变基、重跑门禁（全量约 35 分钟 + CI 约 15 分钟）。
- **CHAIN-2e（#556）合并后**：报价的内部成本权限改成等于财务查看权，BIDPAGE-1 汇总接口与 BIDPAGE-3 逐行接口的金额门随之实际等于财务查看权（持组织范围财务查看权、不是项目成员的组织管理员 / 企业负责人会新看到金额；已回复 CHAIN-2e 按新口径走）。合并后：变基、重跑 `bid-page-summary-db.isolated.test.ts` 与 `quote-line-db.isolated.test.ts`，核对两份规格里的身份表；CHAIN-2e 改了 `resolveQuoteCapabilities` 的签名（`{ finance }`），BIDPAGE-1 的汇总接口在它的改动清单里，由 CHAIN-2e 改。
- BIDPAGE-3 留给后续的：
  - BIDPAGE-6：我方报价卡（`TenderOurBidCard`）里的英文、`quote-engine/access.ts` 的两句报错（「报价引擎未启用」「无权执行该报价操作」）在 CHAIN-2e 改动中；没有财务查看权的人要不要看报价合计（报告 §6 第 1 条）。
  - BIDPAGE-7：我方报价不是逐行报价时「已定」标题仍写「导出价格表 / 生成投标文件」，③ 里没有价格表导出；供货加安装 / 长期供货协议的我方报价要不要按价格表导出（报告 §6 第 3 条）。
  - BIDPAGE-8：价格表单位（Each、Box、sqft…）、GST / HST / PST、币种代码、导出文件名 `price-schedule-…csv` 与 CSV 英文列名要列为英文守卫的例外（附录 A 已补）；判断点 4「旧版报价单收进『更多』」——现在在 ② 报价区下面折叠着；`paste-import.ts` 的「缺少说明」在逐行报价里已换成「缺少品名」显示，共用文件没改。
  - 共用的 `official-export.ts` 没有防公式：逐行报价的导出在调用前自己加了前缀（`csvSafeText`），其它调用方以后各自处理。
  - 专业模式保存与逐行保存之间有一个很窄的丢更新窗口（BIDPAGE-3 design Risks），要改专业模式的服务才能堵上。
  - 报价建好后才存的价格表没有带入入口（`seed` 只在表空时给）；生产上新页面开着时本来就存不了价格表。
- **main 动得很勤时怎么合**（BIDPAGE-3 #564 的做法，2026-11-23）：开 PR 后 main 约每 10–30 分钟动一次（06:41 开 PR 到 09:31 合并之间动了 8 次）。碰到代码的就把 main 合进分支（用合并，不变基、不强推），重跑全量门禁；只进文档 / 规格的（各轨道的归档、交接）合并后核对与上一次跑门禁的提交比 `git diff <gated> HEAD -- . ':(exclude)docs' ':(exclude)openspec'` 为空，补跑 `openspec validate --specs --strict` 与注册校验；最后一次只进文档时可以在本地合并核对（不推送），直接以 PR 头合并，免得再等一轮 CI。挂一个每 2 分钟 `git ls-remote origin refs/heads/main` 的监视器，main 一动就停掉作废的门禁、马上重来。
- **BIDPAGE-4 的做法**（已定，细节见 `openspec/changes/quote-lump-sum-mode/design.md`，归档后在 `openspec/changes/archive/` 下）：
  - 总价表的项用自己的行身份 `metadata.bidLine = { role: "lump", key }`，**不借用 BIDPAGE-3 的「共用参数」身份**，也不加进 BIDPAGE-3 的行身份联合类型：逐行表读到它当作其它成本行、照样计入、逐行保存不碰。货品明细沿用 BIDPAGE-3 的货品行身份，预置沿用预置行身份。
  - 销售税存 `engineJson.tax` 的 HST / GST / PST 三项（不是成本行）；总价表保存时只换配置里的税。我方报价照旧是税前报价。
  - 范围与库里能存的一致（金额 4 位小数、关税 / 售后预留 / 预备金比例 0–100、保函 < 100、备注 ≤ 2000），转换与专业模式写进来的数能原样保存。
  - 互转写库前用 `computeQuote` 对「转换前」与「按库里位数模拟的转换后」各算一次，四个数不同就 409 不转；同一项两条、共用参数算法在专业模式里改过、货品是总数 / 总数和明细都计入、供货加安装转逐行都 409。
- **引擎读成本行只按 `sortOrder` 排，同序行的先后不固定**（`getQuote`，原有特性；BIDPAGE-4 交叉验证实测）：按直接成本比例算的项会因先后差一分。BIDPAGE-4 的互转写库前按 `sortOrder`、id 模拟，写库后在事务里按真实读出再核对，转换本身不会把差写进库；转换之后的读出仍可能差一分（专业模式同样会）。要根治得在引擎读法里加固定的第二排序键（不在 BIDPAGE 范围；专业模式「复制」用 sortOrder + 1、新加行用 (n + 1) × 10，容易与明细行同序）。
- **注册脚本的同位置追加**：BIDPAGE-4 与 FIX-26a（#574）都在 `scripts/test-ci-unit.sh` BIDPAGE-3 那几行后面追加，合 main 时冲突过一次，两边的注册行都保留。以后别的轨道也在同一处追加时照此处理。
- **其它轨道的协调说明**（「青砚招投标线交接」会话 2026-11-23 10:21 发来，只是告知）：
  - FIX-26（`quote-inquiry-cost-finance-gate`，分支 `claude/zen-turing-azudvx-fix26`）会改 `src/components/quote/project-quote-section.tsx` 与旧报价单的接口、编辑器、Excel 导出；`orgId` 不为空的报价引擎报价（含逐行 / 总价报价）经旧接口读详情、修改、删除、AI 审查返回 409。它叠在 CHAIN-2e 之上、CHAIN-2e 合并后才合。**BIDPAGE-8 若要动 `project-quote-section.tsx`，等 FIX-26 合并后变基、保留它的判断。**
  - FIX-26a（报价 PDF 不再印「Profit Margin」）先单独合，只改 `src/lib/quote/export-pdf.ts`。
  - FIX-26b（询价明细里的供应商原价给谁看）等 Lucas 拍板；**BIDPAGE-2 重做询价表时先按现状来。**
  - FIX-14（#569）只改 `import-service.ts`、`inbound-apply.ts` 内部；FIX-24 之后改 `inbound-apply.ts`、`inbound-parse.ts`、`notes-parse.ts`，都不动导出。FIX-25（`target-margin-finance-gate`）让没有财务查看权的人拿不到目标毛利、项目列表与调查室读取接口去掉 `pricingInputs`，不碰 `bid-page-summary`。完整顺序见 `docs/QINGYAN_TENDER_FLOW_HANDOFF.md` §0.5k。
- 本地隔离库：容器里 Postgres 16 已起、`vector` 扩展可用（`postgresql-16-pgvector` 装不上但扩展已在），库 `qingyan_test` 已 `prisma migrate deploy`。**容器会重启**（2026-11-23 07:17、10:05 左右各重启过一次，Postgres 随之停了；07:17 那次紧接着跑的全量门禁 161 项连库失败、作废）：跑门禁前先 `service postgresql status`，停了就 `service postgresql start`；`uptime -s` 能看出什么时候重启的。

- **BIDPAGE-6 的做法与留下的事**（细节见 `openspec/changes/quote-one-step-confirm/design.md`，归档后在 `openspec/changes/archive/` 下）：
  - 一次定价（提交 + 批准 + 选定）在一个事务里，迁移与台账用 `transitionQuote` 抽出的同一段代码（`applyQuoteTransitionTx`）；锁的顺序是**报价行 → 马上项目行**（台账写入对项目行取共享锁、同步取排他锁，两份报价同时定时若先各拿共享锁会互锁——开工前审查指出、实测复现）。
  - **专业模式状态接口的并发缺口（原有）**：`transitionQuote` 在事务外读状态、更新不带状态条件。新页面一次定价与专业模式「送审 / 退回」同时发时，状态会被专业模式改回，项目的我方报价指针与金额还写着已定（审查 ② 与交叉验证实测）。修法：`applyQuoteTransitionTx` 的更新加 `where status = from`、0 行 → 409；会改专业模式的库写语句，BIDPAGE-6 不做，报告 §6 第 4 条列给 Evan。
  - 与修订 / 中标交错时数据库偶尔判互锁（40P01）：一次定价返回 409「同一时间有别的操作…请再点一次」，整笔没写。
  - 编辑权限的人可以「新页面提交 → 专业模式退回（编辑级）→ 再提交」反复给负责人发高优先级通知（只是站内打扰；审查 ③ 实测）。没有加时间窗口。
  - 「提交给负责人」的通知用既有类型 `project_update`、对象类型 `bid_quote`；开关关掉以后点这类通知落到项目的标书页签（旧页面没有 `#bid-quote-{id}` 锚点，不报错）。
  - 报价列表接口多返回 `ourBid`（② 最上面那一行）；金额取 `resolveTenderBid` 现算的税前报价。
  - 新页面不再挂 `TenderOurBidCard`；改版前的页面与工作台照旧挂（它的中文化归 BIDPAGE-8）。
  - ② 标题右边那句状态没带版本（不改 `next-step.ts`，避开 CHAIN-2e 在改的 `next-step.test.ts`）；CHAIN-2e 合并后可以补。
- **BIDPAGE-6 归档核对**（子代理逐字比对，结论一致）记下两条，都不阻塞：
  - 「按招标方价格表导出」正文为过 500 字警告缩短后，「没有批准权限的点『提交给负责人』」只剩在代码文案里；按钮按权限的分法由 `tender/quote-one-step-confirm`「主按钮按状态与权限」约束。不改。
  - 同一条「原因里 SHALL NOT 再写『在专业模式里做』」字面上与专业模式报价那句原因（「我方报价是在专业模式里做的，这里只能导出逐行报价…」）冲突；本意只管「没定 / 新版没定」两句（测试也只断言这两句）。#587 合并时就有，归档没改。**BIDPAGE-8 改中文文案时把这条措辞收窄**（例如「没定与新版没定的原因里 SHALL NOT …」）。
  - 主规格只由归档生成：归档前在增量里补 Purpose、缩短正文；直接改 `openspec/specs/**` 会被权限检查拦下（BIDPAGE-6 归档时试过一次，已撤回重做）。
- **BIDPAGE-5 的做法与留下的事**（细节见 `openspec/changes/archive/2026-11-29-quote-margin-advice-market/design.md`；报告 `docs/QINGYAN_BIDPAGE-5_REPORT.md`）：
  - 专业模式的毛利建议一律不改：advise 接口、按钮、`adviseMargin` 不传市场输入时的提示词与 15–30 夹取都照旧。新页面走自己的两个接口，`adviseMargin` 仍是唯一的毛利建议调用点（`advisors.ts` 里 `createCompletion(` 2 处，源码断言看住）。开关开着时，同一份报价在两个入口得到两套范围；要不要让专业模式也走新逻辑，列给 Lucas（报告 §6 第 3 条）。
  - 每次点击：核对修改时间 → 冻结 / 算不出 / 成本为 0 → 月度 AI 费用预检（429）→ 读库里四类价格信息 → 最多 2 条 Tavily 检索 → 1 次模型（输出上限 2000、超时 30 秒、推理力度 low、温度 0）。SDK 在同一次调用里的自动重试不另算，最坏 3 个模型请求；回 429 带 `retry-after` 时会超过 30 秒，可能被 60 秒的 `maxDuration` 切断（审查 ⑦ 实测 45 秒）。
  - **检索要两样都在**：`TENDER_EXTERNAL_INTEL_ENABLED` 开着 + `TAVILY_API_KEY`（与外部情报、供应商情报、调研树一致）。缺一样时页面写「这次没检索（…）」，只用库里的价格信息。
  - **验收 6 怎么走**：
    - 要用逐行报价，或货品有明细 / 备注的总价报价；只填货品总数、没写备注时没有关键词，不检索；
    - 第二步「断开检索 → 把握程度低」要用库里没有市场参考价、也没有人填对手价的项目（库里有计入的依据时，断开检索不一定是「低」）。
  - 计入规则：只有市场参考价、人填的对手价（等于价格带中位数时不算）、模型引用的检索结果计入，且检索结果要满足：模型逐字抄出的原文价格在摘要里、它的每个价格数字都是摘要里按价格写法出现的数字（`sourcePriceMatches`；只做子串时「1 USD = 1.37 CAD」配「1.37 CAD」会被计入，交叉验证经真实路由复现过）。「价格写法」（`priceNumbersIn`）排除年份、几种汇率写法（等式两边都写了币种、币种对、per USD）、型号 / 零件号字样后面的、数字后面连着字母的；没列到的汇率写法仍可能漏（design 风险）。授标与价格带只列出。计入为 0 → 「低」+ 固定句；只有检索计入 → 最多「中」。
  - 理由过滤（`scrubClaims`）：没检索结果时去掉「检索 / 网上」说法；中文数字价格去掉；没依据时价格与「查过」类说法去掉；有依据时价格数字按规范写法整数核对。
  - 交给模型的内容里不出现项目名、报价名、采购方名称（整段出现时）：关键词、授标口径、库里价格信息条目、检索结果都过滤；只含名称一部分的拦不住（已知局限）。
  - 外发闸只查检索词的关键词部分（`searchQueryCore` 去掉代码拼上的「固定英文词 + 年份」），年份撞上内部金额不误拦。
  - 检索词外发闸在 `src/lib/bid-page-v2/margin-advice/outbound.ts`（**只给服务端用**：调研树的 `guards.ts` 会带进 `node:` 模块；TREE-3 合并后它还 import `./awards`（`node:crypto`）。前端引用的 `contract.ts`、`margin-advice.tsx` 不许引它，源码断言看住；审查 ④ 时因为这个生产构建失败过）。
  - 「采用」直接写库：CAS 修改时间 → 按新毛利率模拟算一次（按售价的比例合计到 100% 时 409）→ 快照 → 审计 `QUOTE_UPDATED`，`beforeData {sellingPrice, targetMarginPct}`、`afterData {sellingPrice, targetMarginPct, via: "ai_margin_advice"}`，对象字面量（FIX-26 的守卫按槽位数）。
  - **采用审计在 FIX-26 合并前可推算成本**：`sellingPrice ×（1 − targetMarginPct%）` = 成本（审查 ③ 实测 1,066,666.67 ×（1 − 25%）= 800,000）；没有财务查看权的组织管理员、项目管理员能在审计详情里读到。与 BIDPAGE-6 的 `sourceMargin` 同一前置条件（§5 第 3a 条）。**FIX-26 的审计裁剪要把这两个键与 `via: "ai_margin_advice"` 的行也覆盖到**（建议 FIX-26 补一个采用审计的场景）。
  - **BIDPAGE-8 要做的**：英文界面词守卫排除 `MARGIN_ADVICE_SEARCH_TERMS`（检索用的英文词，不上页面）；BIDPAGE-6 归档时记下的「原因里 SHALL NOT 再写『在专业模式里做』」措辞收窄（见上一条）。
  - 已知局限（报告 §7）：外发闸漏拼写出来的数 / 不到 3 位的单价 / 采购方缩写；模型引用无关商品的价格仍会计入；对手价的旧预填值（未核实）。
  - 「采用」的数是浏览器送来的，没有服务端签名（建议不存库）；审计里的「来自 AI」只标来源。
  - **留给后续**（交叉验证最后一次核对的建议，本 PR 不改，见报告 §5.3）：
    - 理由过滤里「照抄自己成本数」的豁免改成只认「本报价 / 成本结构」一类正面说法（现在的「市场说法」词表漏「其他供应商 / 以往项目 / 业内 / 竞争者」）；
    - 补两句测试：豁免里「不说查过」的条件（有计入依据、有检索结果时「检索显示货品约 800,000 加元」要去掉）、词表里「中标 / 授标」单独一句；
    - 下一个改 `src/lib/bid-page-v2/margin-advice/contract.ts` 的 change 顺手做。
  - 浏览器抽检用本机假模型（`$S/browser/fake-openai.js`，端口 3999）与夹具 `bp5-fixture.ts`（`bpshot_proj5a` 有依据、`bpshot_proj5b` 没有），都在会话草稿区，不入库。
- **BIDPAGE-2 的做法与留下的事**（细节见 `openspec/changes/bid-page-sourcing-step/design.md`，归档后在 `openspec/changes/archive/` 下；报告 `docs/QINGYAN_BIDPAGE-2_REPORT.md`）：
  - 新页面 ① 是一张「本项目的供应商」表（`src/components/bid-page-v2/sourcing-step.tsx`，位置 `#project-suppliers`）+ 三个新接口（`/api/projects/{id}/bid-page/suppliers` GET / POST、`…/{supplierId}` PATCH）+ 服务 `src/lib/bid-page-v2/sourcing/`。采购工作台链接卡、关联供应商卡不进新页面；询价区只给能看金额的人、挂在表下方（新页面模式 `bidPage`）。
  - 共用组件加了只给新页面的可选属性：询价抽屉 `initialSupplierIds` / `v2Copy`、审批面板 `v2Copy`、询价区 `bidPage`。不传时的输出与 main 相同（`sourcing-step.test.tsx` 第 12 节钉了 7 个静态渲染 sha256；审查 ④ 在浏览器里挂载点击 56 组、接口 93 项与 main 0 差异）。**以后有意改这三个组件的旧页面路径时，按 `__tests__/sourcing-shared-render.tsx` 文件头的录法重录基线。**
  - 开关开着时「「需求」」→「「招标要求」」只在出口替换（`sourcing/copy-server.ts` 的 `copyForOrg` / `userMessageForOrg`：入口、送审、`tender-rfq/service.ts` 附件失败、`execute.ts` 发信前、附件预览 409）；三个文案纯模块（`web-entry-pure.ts`、`attachment-view.ts`、`auto-draft-pure.ts`）一字不改，`sourcing.test.ts` 钉了它们的 sha256（以后有意改时更新哈希）。招标要求页签上的自动起草两处不改（proposal 出入 1，**请 Lucas 确认**）。
  - 询价入口在开关开着、看的人是组织在职成员（或超级管理员）时，可选名单并进本项目表里在用、状态正常的供应商（不并「不用了」的），多给 `bidPage.hasCloseDate`。
  - **跨轨道（合并前必须看）**：
    - **RFQ-PDF-2**（`rfq-sheet-template-v2`，分支 `claude/adoring-feynman-w8btkv`，未开 PR，最后提交 2026-11-23）也改 `rfq-web-entry-drawer.tsx` 的「回复截止」兜底文字、`tender-rfq/service.ts`、`web-entry.ts`。本 change 让抽屉原来的 `title` / `replyText` 两行一字不动（`git merge-tree` 与该分支无冲突；它与 main 在 `generate-docs.ts` 上另有冲突，与本 change 无关），新页面「回复截止」在有截标日、入口可发却没有日期时写「请尽快」——它先合后合都对。合并前问了 Lucas：Lucas 2026-11-30 答复「可以合并」：门禁与 CI 通过后合并 BIDPAGE-2；RFQ-PDF-2 以后合入时重录那 4 个测试基线。
    - **CHAIN-2e（#556）**：已在 BIDPAGE-2 之前合并（main `ce5cb3bb`）；BIDPAGE-2 合入 main 时把 `src/lib/bid-page-v2/sourcing/amounts-gate.ts` 改成 `resolveQuoteCapabilities(access, { finance })`，与汇总接口同一写法（审查 ③ 在改签名前比过 8 种身份两边一致）。2026-11-30 已告知协调会话（「青砚招投标线交接」，session_01RmngaBMF3eYteS1VhNJuUw）：谁后合谁改；该会话同日告知 CHAIN-2e 即将合并、改了 BIDPAGE-5 隔离库测试里「没有财务查看权的项目操作员」一条断言（第一步就 403「无权执行该报价操作」）。
  - **打开开关前必须修**：「下一步」对看不到金额的人在「起草询价 / 询价待批」两步写「另外：这一步要项目负责人或有财务查看权的同事来做」（`next-step.ts` 的 `RULES_NEEDING_AMOUNTS`），BIDPAGE-2 之后对能编辑的人不再成立（proposal 出入 8）。CHAIN-2e 已合并、`next-step.test.ts` 不再被占，**放到 BIDPAGE-7 一并改**（汇总接口已有 `documents.canGenerate` 可作「能编辑」的判断；要改主规格 `tender/bid-page`「看不到金额的人要做的事」那个场景）。
  - **RFQ-PDF-2 后合时要重录的测试基线**（交叉验证跑过合并结果）：`sourcing.test.ts` 钉的 `web-entry-pure.ts`、`attachment-view.ts` sha256，`sourcing-step.test.tsx` 的 `drawerNoReplyBy`、`drawerEmpty` 两个渲染基线，以及「改版前的「回复截止」照旧」那条对照（它的兜底文字改成「请尽快（项目没有截标日，或离截标不到一天）」）。按 `__tests__/sourcing-shared-render.tsx` 文件头重录即可，行为不受影响。
  - 询价区新页面模式没有轮次时那句按项目写权限（`canManage`）分：已离开组织、能看金额的负责人会看到「在上面的表里点「起草询价」」而表上没有按钮（边角，交叉验证 O3，不改）。
- **BIDPAGE-7 的做法与留下的事**（细节见 `openspec/changes/archive/2026-11-30-bid-page-documents-step/design.md`；报告 `docs/QINGYAN_BIDPAGE-7_REPORT.md`）：
  - 新页面 ③ 是 `src/components/bid-page-v2/documents-step.tsx`（三组七行、以前生成的文件、`PriceExportOnly`），纯逻辑 `src/lib/bid-page-v2/documents/contract.ts`、以前做法的判定 `amount-risk.ts`、列表 `service.ts` + 新接口 `GET /api/projects/{id}/bid-page/documents`（项目写权限 + 开关，全部记录至多 500 份、不回 `metaJson`、金额门）。生成仍走既有 `POST /generate-pdf`，改版前的菜单、生成接口、列表接口一字没改。
  - 改版前菜单的首屏渲染 sha256 钉在 `documents-step.test.tsx`（录法 `__tests__/documents-shared-render.tsx`）；RFQ-PDF-2 分支上的菜单首屏也是同一个值，它后合不必重录（它只在生成成功后多显示一行提醒）。
  - 下载地址的写法（`downloadHrefOf`）是改版前菜单私有函数的另一份：测试从菜单源码里取出原函数逐例对照。以后改菜单的人可以把菜单改成用这一份。
  - **RFQ-PDF-2 的 `notices`**：③ 读生成成功响应**顶层**的 `notices: string[]`（`noticesOf`）。RFQ-PDF-2 若改名或挪进 `document`，要同步改 `noticesOf`（没有测试把两边绑在一起）。
  - 「下一步」顺带那句现在分三种（`next-step.ts`：`NEEDS_EDIT_ALSO_ZH`、`NEEDS_APPROVER_ALSO_ZH`、`NEEDS_FINANCE_ALSO_ZH`），「能不能在 ① 编辑」用 ① 的同一个判定 `canEditSourcing`。**留下的缺口**：录报价、做报价、定报价三步只看金额，看得到金额、却不能录报价或编辑报价的人（如企业范围持财务查看权的只读成员）在这三步不顺带任何话（BIDPAGE-1 既有）。
  - 文案里的「No-Go」只在 ③ 改写（`bidDraftGatesZh`），共用的 `tender-decision-gates/gates.ts` 仍写「No-Go」：**BIDPAGE-8 的英文守卫按「连续 3 个字母」抓不到它**，要单独处理；生成文件里的英文栏目名（同事任务单等）、生成记录的标题（「RFI 问题清单」「Quotation …」）不上 ③ 的页面，但打开文件看得到。
  - 列给 Lucas 的（报告 §6）：投标文件起草、分析师备忘录要不要按金额门；供货加安装 / 长期供货协议要不要按价格表导出；新页面金额门只管新页面（§5 3e）。
  - **main 既有问题（另开任务，已建任务建议）**：询价入口给不出 `identity_leak` / `sensitive_leak`——`web-entry.ts` 预构建失败时把已确认要求数记成 0，纯函数先判「0 条」；要求含招标身份信息时入口写「还没有已确认的要求」。主规格 `tender/supplier-identity-guard` 写的是入口给 `identity_leak`。开关关着时不能改，BIDPAGE-2 不修（proposal 出入 10）。
  - 其它 main 既有、不在本 change 范围的（审查发现）：入口对任何项目读者（包括已离开组织的）给最近 100 家供应商的邮箱；`GET /inquiries` 对项目读者给完整报价（CHAIN-2e）；回到浏览器标签页只刷新汇总、不刷新 ① 的表与询价区（BIDPAGE-1 的做法）；`src/lib/trade/website-inquiry.ts:721`、`src/lib/revenue-spine/factory-knowledge.ts:164` 用不分大小写 `equals` 比邮箱，`_` `%` 会被当通配符（BIDPAGE-2 自己的已修）。
  - **留给 BIDPAGE-8**：抽屉送审撞上轮次锁时的出路「查看询价轮次」指向 `#rfq-rounds`，看不到金额的人页面上没有这一块（点了没反应）；抽屉「（可空）」与新页面「（可不填）」两种写法；服务端说明里的「问供应商要价」（执行器、附件预览 409，开关开着时只换了「需求」，新页面上的共用面板已换成「起草询价」）；投标决定「不投（No-Go…）」提醒、审批面板的「PDF」、抽屉里「如 Edmonton, AB」这几处英文。
  - 已知小毛病（不改）：添加供应商后表先于入口回来时，新那一行会短暂写「这家现在不能询价」，入口回来即消失。
  - 「让系统去找」照采购工作台两步调既有接口，带 `useLlm: false`（不调用模型）；按钮要供应商情报开通、能编辑、真的是本组织在职成员（超级管理员也要是成员：供应商情报接口不给平台旁路）。
  - 寻源建议入口要自动建池与供应商情报都开通、在职成员（或超级管理员）、能看金额（卡上有可比授标金额与市场价）；家数与寻源建议卡同一个 `loadAnalysisAndPool`。
  - 本地浏览器抽检的坑（演示数据在会话草稿区，不入库）：`qingyan_dev` 的演示组织要配 `modulesJson`（`{ enabled: ["bids","projects","supply_chain"] }`）——有成员身份时路由门要求模块已配置，空配置一律把普通成员送去 `/tasks`（上面「本地浏览器抽检的演示账号」那条的原因就是这个）；「能编辑、看不到金额」的人要是项目管理员（operator 没有项目写权限）、岗位不能带 `project.finance.read`（系统的「招投标」岗位带 assigned 范围的财务查看权）；开发服务器要 `QINGYAN_ALLOWED_DB_ENDPOINT_PREFIXES=localhost` 才能建审批卡（不设时本机写入被运行隔离拦下，送审回 500「生成审批卡没有成功」），要 `CHROME_EXECUTABLE_PATH=/opt/pw-browsers/chromium` 才能生成询价单 PDF；真实发信另有 `QINGYAN_ALLOW_REAL_EMAIL_NON_PROD`，不设，抽检也不点「批准并发送」。
- **BIDPAGE-8 的做法与留下的事**（细节见 `openspec/changes/archive/2026-11-30-bid-page-zh-copy/design.md`；主规格 `tender/bid-page-chinese-ui`；报告 `docs/QINGYAN_BIDPAGE-8_REPORT.md`）：
  - 中文文案全在 `src/lib/bid-page-v2/zh-copy/`（labels / templates / pro-mode / rewrite / server）。专业模式五个组件只用 `zh ? 中文 : 原文`（原文不动；`zh` 只出现在条件判断、默认 false 的参数、可选属性、往下传四处），page.tsx 用 `resolveProModeZh` 判定（总开关没设不读库）。
  - 开关关 = main 的证明：`src/lib/bid-page-v2/__tests__/zh-scan.ts` 的「关投影」指纹钉在 `pro-mode-zh.test.tsx`（main `9b7ad503` 上录；版本历史抽屉也在内）。**以后有人改这五个组件的原文（不在 zh 分支里），指纹会变、测试会失败**：确认是有意改的，就在 main 上用 `offFingerprint` 重录（录法见该测试文件头）。
  - 询价抽屉 `rfq-web-entry-drawer.tsx` 没改（未合并的 RFQ-PDF-2 也改它）：撞锁出路在送审接口出口去链接；「目的地（可空）」与新页面「（可不填）」两种写法**留到 RFQ-PDF-2 合并后**的小改动。
  - 网页与 Muse 共用的服务端说明里的「问供应商要价」（附件失败、执行失败等）没换：换了 Muse 也变；新页面上的共用面板 BIDPAGE-2 已在前端换。
  - 与在途轨道：合并前合入过 main 四次（最后一次 `85e535aa` 合入 FIX-18 #629 与 TREE-8 归档 #630，只共用两个测试注册脚本与 TASKFLOW，自动合并无冲突，合入后全量 801 / 811 与基线相同）；RFQ-PDF-2 到 BIDPAGE-8 合并时仍未合并，与本 change 无共同文件（它与 main 在 `generate-docs.ts` 上另有冲突）；FIX-26 已在 main。
  - 合并后 main 上的 BIDPAGE-8 测试：`zh-copy.test.ts`、`zh-guard.test.ts`、`pro-mode-zh.test.tsx`（进 CI 子集）与隔离库 `zh-copy-db.isolated.test.ts` 都已注册；守卫扫的是新页面组件、新页面文案常量与 zh-copy，**以后往新页面加界面文字要写中文，否则守卫失败并指出文件与行**（白名单与来源见 `zh-guard.test.ts` 文件头）。
- **写文件时 `\u` 转义会被解码成真字符**（BIDPAGE-6 踩过两次）：经工具参数写进文件的 `\u200B`、`\u202E` 之类会变成不可见的方向 / 零宽字符，GitHub 会弹双向文字警告。要写转义就用脚本写 `\\u…`；`quote-confirm.test.ts` 第 10 节扫 BIDPAGE-6 的源码与测试。
- **只杀自己的进程**：停门禁时别用 `pkill -f "npx tsx"`（BIDPAGE-6 误杀过同时在跑的审查子代理的测试）；按 cwd 或 PID 杀。
- **本地浏览器抽检的演示账号**：`qingyan_dev` 的演示组织 `bpshot_org` 没有行业包；纯会计岗位的人会被路由门送到 `/accounting`，挂上「招投标」岗位以后项目页仍被路由门挡住——原因（BIDPAGE-2 核实）：组织的 `modulesJson` 是空的，有成员身份时路由门对空模块配置一律不放行（`navigation/filter.ts` `modulesOk`），见 BIDPAGE-2 那条。BIDPAGE-6 的「只有编辑权限」那一步改用他本人的会话直接调接口。夹具在会话草稿区，不入库。

## 5. 上线时要设的环境变量（八个都合并、预发验收通过后，由 Evan / Lucas 设）

| 变量 | 值 | 说明 |
|---|---|---|
| `TENDER_BID_PAGE_V2_ENABLED` | `1` | 新页面总开关 |
| `TENDER_BID_PAGE_V2_ORG_ALLOWLIST` | `<Sunny 组织 id>`（未核实，待填） | **必须填，不能留空**（留空 = 所有组织） |
| `TENDER_EXTERNAL_INTEL_ENABLED` + `TAVILY_API_KEY` | 已有的外部情报总闸与检索 key（生产上开没开：未核实） | BIDPAGE-5 的 AI 毛利建议要两样都在才检索；不在时只用库里的价格信息，页面写明「这次没检索」 |

**上线前置条件（打开开关之前）**：

1. 八个 change 都已合并，预发验收按任务书「验收」九条走过。
2. 旧接口的金额口径：CHAIN-2e 已合并；或由 Lucas / Evan 明确接受「开关开着时旧接口照今天的口径给金额」（BIDPAGE-1 design D1 / D5）。**BIDPAGE-4 起这也包括总价报价的备注**：专业模式读接口（`GET /api/projects/{id}/quote-engine/{quoteId}`，`read` 级、`canViewInternal` 即给内部视图）在 CHAIN-2e 合并前会把总价报价各项的备注与金额给有编辑权、没有财务查看权的人（BIDPAGE-4 审查 ③ 实测；那个文件归 CHAIN-2e，BIDPAGE-4 不改）。
3. `TENDER_QUOTE_ENGINE_ENABLED` 在生产已开（未核实，任务书说已开）。
3a. **FIX-26 的审计裁剪先合**（BIDPAGE-6）：新页面「另起新版」沿用既有修订审计，`beforeData` 里有原版的估算成本与毛利率（`sourceCost` / `sourceMargin`），没有财务查看权的组织管理员、项目管理员能在审计详情里读到（审查 ③ 实测）。FIX-26 计划写入侧去掉、读取侧裁剪。**BIDPAGE-5 起还包括「采用 AI 建议」的审计**：`QUOTE_UPDATED` 的 `beforeData` / `afterData` 里有 `sellingPrice` 与 `targetMarginPct`（`afterData.via = "ai_margin_advice"`），两数相乘就是成本（审查 ③ 实测）。
3b. 生产上已有的待批准、已批准报价与负责人在职情况：跑 `docs/acceptance/bidpage-6/prod-check.sql`（只读）。负责人不是在职成员的项目，「提交给负责人」没人收到。
3c. ~~「下一步」那句「这一步要项目负责人或有财务查看权的同事来做」改掉~~：BIDPAGE-7 已改（#622 合并）——添加供应商、起草询价只对不能在 ① 编辑的人写「这一步要本组织在职的项目负责人或项目管理员来做」，等批准写「批准要由审批中心里的审批人来做」，录报价 / 做报价 / 定报价三步照旧看金额。
3e. **BIDPAGE-7 的金额门只管新页面**（design D4）：同一批人经 `GET/POST /api/projects/{id}/generate-pdf`（项目写权限；整行记录含给客户的报价单 `metaJson` 合计；能生成内部项目分析）、`GET /api/projects/{id}/files` 里生成时建的 `ProjectDocument` 镜像与 `/api/files/projects/…` 文件代理（项目读权限，能读到内部项目分析正文里的我方报价）、`GET /api/projects/{id}`（`ourBidPrice` / `winningBidPrice`）、`GET /api/projects/{id}/bid-draft`（模型写的内部注，模型看过我方报价；③ 自己为起草提醒也读这个接口，页面只用 `gates`，但浏览器网络面板里看得到整份响应）仍拿得到同样的东西。打开开关前由 Lucas / Evan 明确接受，或另起一个 change 五处一起封（BIDPAGE-7 审查 ③ 实测）。
3f. **以前做法生成、可能带金额的文件**（BIDPAGE-7 审查 ③1）：新页面已对看不到金额的人挡住；生产上有多少请跑（只读）：
    ```sql
    SELECT "docType", count(*) FROM "ProjectGeneratedDocument"
    WHERE ("docType"='analyst_memo' AND "metaJson" LIKE '%"conclusionVersion":"tender-analyst-memo/v1"%')
       OR ("docType" IN ('supplier_rfq','tech_confirm') AND "createdAt" < '2026-11-20 00:26:27'
           AND ("metaJson" IS NULL OR "metaJson" NOT LIKE '%"conclusionVersion":"analyst_synthesis_v1"%'))
       OR ("docType" IN ('owner_clarification','bid_draft') AND "createdAt" < '2026-11-23 16:48:31')
    GROUP BY 1;
    ```
    （截止时间 = #522 / #538 合并时间再加 6 小时，与 `src/lib/bid-page-v2/documents/amount-risk.ts` 相同。）
3d. Lucas 对 BIDPAGE-2 报告 §6 的确认项（招标要求页签上的两处「需求」、寻源建议入口只给能看金额的人、「让系统去找」与自动建池的关系）。FIX-26b Lucas 2026-11-29 已答复「保持现状」。
4. **开关开着时每次进页签都会先闪一下整个旧页面**（入口第一次渲染必须是旧 `BidTab` 才能保证「开关关 = 零变化」；旧组件的取数先于入口执行，所以必定先闪）。这与验收第 1 条「只看到下一步 + 三个分区」不符，CHAIN-2e 合并后也不会消失。打开开关前要么由 Lucas / Evan 明确接受，要么另起一个 change 解决（例如服务端渲染时就知道开关结果——要改项目页取数，届时再评估）。（BIDPAGE-1 交叉验证 2026-11-23 指出）

## 6. 本地跑测试

```bash
service postgresql start
export PATH=/opt/node24/bin:$PATH
export DATABASE_URL="postgresql://postgres:postgres@localhost:5432/qingyan_test" DIRECT_URL="$DATABASE_URL"
export NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET="<任意 32 位以上的本地测试串>"
npm test   # 全量；与 main 基线比对失败名单
```
