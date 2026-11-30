# BIDPAGE-8b 报告：整体交叉验证查出的问题（`bid-page-acceptance-fixes`）

| 项 | 值 |
|---|---|
| TASKFLOW | BIDPAGE-8b（BIDPAGE-1 ～ 8 都合并后、交给人验收前的整体交叉验证里查出来的问题） |
| 起因 | 整体交叉验证（任务书「合并授权、交叉验证与交接」里「整体交叉验证」一段；4 个独立子代理从 main `0dcbb457` 出发）里合计 diff 审查代理查出：新页面「我方报价」一行与确认框显示报价的系统标题（`PROJECT_SUPPLY_INSTALL v1`）；主规格 `tender/quote-margin-advice` 与 `tender/bid-page-chinese-ui` 互相矛盾。结论汇总见验收前报告 `docs/QINGYAN_BIDPAGE_PREACCEPTANCE_REPORT.md`（另走文档 PR） |
| OpenSpec change | `openspec/changes/bid-page-acceptance-fixes/`（归档后在 `openspec/changes/archive/2026-11-30-bid-page-acceptance-fixes/`）：`tender/quote-one-step-confirm` 加 1 条，`tender/quote-margin-advice`、`tender/quote-line-mode` 各改 1 条 |
| 开关 | 与 BIDPAGE-1 ～ 8 同一组，默认关；改动只在新页面里起作用 |
| 合并 | PR #635，2026-11-30 20:12 UTC 合并（`8ce5f03e`，合并时 PR 头 `8405b484`，CI 通过）。本 PR 是八个之外的第九个，不在任务书「实现者可以自行合并……授权只覆盖这八个」之内（审查 ⑤ 指出），Lucas 2026-11-30 在会话里答复「你来合并（推荐）」后由实现者合并；部署确认见交接 §1 |

## 1. 改了什么

- `buildOurBidLine`（`src/lib/bid-page-v2/quote-confirm/service.ts`）：一行的名称取库里这份报价自己的名称，不再用 `resolveTenderBid` 里「名称没有就用标题」的值。
- `quoteDisplayName`（`src/lib/bid-page-v2/quote-line/contract.ts`）：名称整串就是本报价业务类型的系统标题（`{quoteType} v{n}`）时按没起名字处理，写「{业务类型}报价 · {报价编号}」。原因：专业模式读接口在名称为空时把标题当名称给页面，专业模式页保存时原样写回，库里的名称就成了标题（审查 ①⑥ 实测；专业模式的报价要填成本就得保存，生产上能批准的这类报价几乎都这样）。列表、一行、确认框、改选后的说明、编辑器标题、提交通知都经这个函数。
- `isAutoQuoteTitle` 从 `zh-copy/rewrite.ts` 挪进 `quote-line/contract.ts`，`rewrite.ts` 改为转出（避免循环引用；专业模式页用法不变）。
- 规格：`tender/quote-one-step-confirm` 加「我方报价一行与确认框里的报价名称」；`tender/quote-line-mode`「报价列表」写明名称是系统标题时也按没有名称显示；`tender/quote-margin-advice`「专业模式的毛利建议照旧」写明开关开着时只有建议卡标题与报错写中文这一处例外。

## 2. 怎么验证的

| 项 | 结果 |
|---|---|
| `quote-confirm-db.isolated.test.ts`（隔离库） | 82 / 0。11c 三条：没起名字的专业模式报价（一行「供货加安装报价 · 编号」，金额 307,388.58 加元 / 币种 / 做法照旧）；经专业模式读、写接口把名称存成标题后（一行与列表都写「供货加安装报价 · 编号」）；起了名字的（写名字）。改动前的代码上第一条失败（81 / 1，一行是 `PROJECT_SUPPLY_INSTALL v1`）；只有一行的改法、没有 `quoteDisplayName` 的改法时第二条失败（81 / 1） |
| `quote-line.test.ts` | 97 / 0（含 `quoteDisplayName` 认系统标题、类型码不同或不是整串的照旧） |
| `pro-mode-zh.test.tsx` | 49 / 0（含建议卡中文标题、建议接口不把开关或中文标记传给 `adviseMargin`、建议器不引开关与 zh-copy；五个组件的关投影指纹不变） |
| `quote-confirm.test.ts` / `quote-actions.test.tsx` / `quote-step.test.tsx` / `margin-advice.test.ts` / `zh-copy.test.ts` / `zh-guard.test.ts` | 66 / 46 / 69 / 159 / 80 / 16，全过 |
| `npm run typecheck`、`openspec validate bid-page-acceptance-fixes --strict` | 通过 |
| 全量门禁（隔离库，单独的工作区） | `1519e128`：801 / 811，10 项失败与 main 基线逐项相同；`test:ci`、`lint:baseline`、注册校验（767）都过。PR 头 `2fa17744` 的 CI 通过 |
| 交叉验证（1 个独立子代理，没参与实现与审查，自己的工作区 `1519e128`） | 自己跑的全量门禁 801 / 811（库 qingyan_test7，10 项与 main 基线相同，`test:ci` / lint / 注册都过）；`pro-mode-zh` 49 / 0、`bid-page-v2` 115 / 0；独立写的验收脚本经真实路由走「专业模式建 → 读 → 原样保存 → 批准」「另起新版」「新页面建供货加安装 / 长期供货协议再到专业模式保存」「起了名字」「开关关 / 不在名单」五组，PR 上 21 / 0，main 上 10 / 11（列表、一行、确认框、改选说明都是 `PROJECT_SUPPLY_INSTALL v1`）；`typecheck`、validate、归档预演（+1、改 2，strict 181 / 181）通过。结论：改掉第 1 条（把本结论写进报告与 PR）后可以合并；合并由 Lucas / Evan 拍板 |

## 3. 多维审查（六个子代理各管一维，不看实现者自述；意见去向逐条）

- ① 需求符合：**应改 1**——专业模式页保存写回标题，原改法只盖住没保存过的报价 → 改（`quoteDisplayName` 认系统标题，补真实路径测试）。可选：四件套函数名与叫法 → 改；`QUOTE_TYPE_ZH` 缺只安装 / 服务 → 不改（只能经接口建出，没有英文，记入验收前报告）；② 分区标题只写金额 → 不改（按 BIDPAGE-6「并入分区标题下的一行」理解，写进验收前报告）。
- ② 计算正确：可以合并。改动前后 9 个场景只有名称不同，金额、CSV、做法逐字相同；可选：测试钉住金额 → 改。
- ③ 权限与脱敏：可以合并。唯一调用链经金额门；查询限定报价与项目；少给了系统标题。可选：再加一条 403 断言 → 不改（既有断言已覆盖）。
- ④ 开关关 = 零变化：可以合并。全部调用方都在开关后面；专业模式、改版前我方报价卡未动。可选：design 函数名 → 改；新场景只有结构证据 → 改（补源码断言）。
- ⑤ 硬纪律：**应改 1**——第九个 PR 不在自行合并授权内 → 采纳（不自行合并，交 Lucas / Evan）；**应改 2**——design 缺验证方式、tasks 缺 verify 与固定的最后一条 → 改（本报告即那一条）。可选：proposal 要点拆分、Impact 漏测试 → 改；注册脚本标题 → 不改（标题描述整个文件；不碰在途 FIX-20b 也要改的注册脚本）。
- ⑥ 中文文案：**应改 1** 同 ①；**应改 2**——场景把专业模式的选定写成「定为我方报价」→ 改。可选：例外那句读着矛盾、缺动词 → 改；报价编号算系统编号、原样显示 → 写进规格。

### 交叉验证意见去向

- 应改1：交叉验证结论没写进报告与 PR（tasks 与报告缺口已由 `2fa17744`、`dbea85b7` 补）→ 改（本节与上表；PR 正文同步）。
- 可选2：`tender/quote-line-mode`「报价列表」没写系统标题规则，归档后单看它会误读；design 说编辑器标题、通知「都显示它」说过头 → 改（加 MODIFIED 与场景；design 改写）。
- 可选3：新页面建的逐行 / 总价报价在专业模式里保存一次后名称成了「逐行报价」「只报总价」，列表从「只供货报价 · Q-…」变成这两个字 → 不改：是中文、不违反验收第 1 条，超出本 change；写进验收前报告。
- 可选4：`isAutoQuoteTitle` 拼正则没转义 `quoteType` → 不改：`quoteType` 都经 `QUOTE_TYPES` 枚举校验（大写字母与下划线），列表还排除了 `CUSTOM`，生产上碰不到；为它再跑一轮门禁不划算，写进验收前报告的可选项。
- 可选5：design D1 没写被否决的备选 → 改。
- 可选6：报告与 TASKFLOW 引用的验收前报告还不存在 → 不改本 PR：验收前报告走单独的文档 PR，先于本 PR 合并（本 PR 由人拍板，合并时引用已存在）。

## 4. 没验证到的

- 预发与生产页面（未核实）；开关是否确实未设（未核实）。
- 生产上已有报价里名称等于系统标题的份数（未核实；只读查询：`SELECT count(*) FROM "ProjectQuote" WHERE name ~ ('^' || "quoteType" || ' v[0-9]+$');`）。

## 5. 回退

`git revert -m 1 <合并提交>`：只回到「一行与列表显示系统标题」的旧样子，不动数据。
