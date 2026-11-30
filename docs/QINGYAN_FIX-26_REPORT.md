# FIX-26 报告 — 旧报价单、Excel、报价 AI 与报价工具里的内部成本和利润率只给有财务查看权的人（`legacy-quote-finance-gate`）

合并当天起，项目负责人、有全企业「查看项目结算」权限的人和平台超级管理员在旧报价单里看到的、能改的都和以前一样；他们导出 Excel 时菜单改叫「导出内部成本表（Excel）」，文件名带「_内部成本表」、两张表第一行写明「不要发给客户」——给客户的只剩客户报价单 PDF。其他能读项目的人打开旧报价单，看得到品名、数量、单价、总额与条款，看不到内部成本、成本价一栏和利润率，顶部有一句为什么、找谁；不是负责人的同事（含项目管理员、operator、组织管理员）不能再新建、修改、确认、删除旧报价单，也不能用 AI 起草，编辑器变成只读。一键投标方案和「投标准备流程」由这些同事执行时，「报价草稿」那一步写「跳过报价草稿：……」并接着往下做，不再停住。报价页（新版报价）建的报价不再出现在旧报价单列表里，从旧链接打开会看到「这份报价是在新版报价里做的，旧报价单打不开它。」和「用专业模式打开」。问青砚的两个报价工具先查项目读权限、对没有财务查看权的人不给利润率；审计日志详情对没有财务查看权的人把成本与毛利那几格藏起来（旁边标「已隐藏」）并写一句为什么，Muse 比价的回复（确实带落地价时）整段换成一句话、用户原话也藏起来；这只管带项目的记录与报价、成本导入、项目财务、Muse 账本这几类，销售报价折扣设置、营销经济模型这类不带项目的设置记录对组织管理员照旧。

**没有开关，合并即在生产生效。**

| 项 | 值 |
|---|---|
| TASKFLOW | FIX-26 主体（原「待定」FIX-21 后续 8 的报价单部分；CHAIN-2e 报告 §5 两行「编号待定」；FIX-25 安全审查 S1 审计日志详情） |
| GATE | 协调会话 2026-11-23 定（Lucas 2026-11-22 授权按推荐；① 例外，移出为 FIX-26b），见 §7 |
| OpenSpec change | `openspec/changes/archive/2026-11-30-legacy-quote-finance-gate/`（归档前在 `openspec/changes/legacy-quote-finance-gate/`；新能力 `projects/legacy-quote-finance-view`，17 条 Requirement、23 个场景） |
| 基线 | 四件套写于 main `9ff1b29e` / 核对 `c376be86`；实现基线 = CHAIN-2e 分支合入 main `c339cb40` 后的 `534049a3` + 四件套 `7445a6f8`；多维审查快照 `97f357aa`；修订前合入 CHAIN-2e 分支最新 `7333e95c`（已含 main `8a866cd8` 的 BIDPAGE-6 #587）；挑错交叉验证对 `4a36d284`（协调会话在 `0c63d847` 之上合入 CHAIN-2e `1b8ea807`，带进 main `5f3570c9`：TREE-3、CHAIN-4d），本轮按 X1–X12 在它之上改 |
| 分支 / PR | `claude/zen-turing-azudvx-fix26-impl`；PR #588（先叠在 CHAIN-2e 上，CHAIN-2e #556 合并后 base 改为 main；2026-11-30 合并，合并提交 `ddedf833`）；archive `2026-11-30-legacy-quote-finance-gate`（归档小 PR 见 TASKFLOW FIX-26 行） |
| 开关 | 没有；合并即生效 |

## 1. 合并后谁会发现什么变了

- **只读成员、operator、不是负责人的项目管理员、没有财务键的组织管理员、`bids` 岗位同事**（今天都能读、能改旧报价单）：
  - 「报价管理」区块不再有「新建报价」，换成一句「你不是本项目负责人，不能新建、修改、确认或删除报价单。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。」（项目负责人还是导入用的系统账号时后半句换成「这个项目还没有指定负责人，请找组织管理员……」）；列表照旧显示标题、模板、行数、总额。
  - 打开旧报价单：顶部两句（看不到成本那句 + 不能编辑那句）；行项表没有「成本价」一栏，合计条只有「报价总额」，顶部摘要不显示利润率，报价检查里没有「利润率 x%」那几条；表单只读，没有「保存草稿」「确认报价」，右侧没有「一键生成完整报价」「AI 草稿生成」「AI 深度审查」，也不再自动请求模板推荐。导出菜单的 PDF 那一项改叫「导出客户报价单（PDF）」（内容是 FIX-26a 起不印利润率的客户报价单），Excel 那一项叫「导出 Excel」，导出的文件没有内部成本、利润率与成本价。
  - 一键投标方案、「投标准备流程」里由他们执行的「报价草稿」一步：写「跳过报价草稿：起草要用的供应商报价和成本价只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。」，不调模型、不写库，后面的邮件草稿等步骤照跑，任务完成后照常发完成通知（以前会一路做下去并让模型起草带成本价的草稿）。一键投标方案的完成通知按实际完成的步骤写，例如「邮件草稿已完成；报价草稿因看不到成本已跳过，可前往 AI 工作台查看」（四步都做了时与以前那句「文档摘要、情报分析、报价草稿和邮件草稿已全部完成……」相同）。投标准备流程里「生成报价草稿」这一步本来要发起人批一张卡，跳过时卡照样建（里面什么都没做），见 §9。
  - 报价审查一步（问青砚、智能体任务、投标准备流程）：照常出规则检查与评分，但不做 AI 审查、不评利润率，摘要末尾写「（没有做 AI 审查和利润率检查：……）」。
- **持组织范围「查看项目结算」、但项目角色是只读成员的会计岗**：看得到全部成本与利润率，能导出内部成本表，编辑器里有「AI 深度审查」可以用；编辑器其余部分只读，不能起草、保存、确认（能不能改与报价引擎同口径：能看，且是负责人 / 持组织范围管理键 / 项目角色能改成本）。经问青砚让报价技能起草可以（草稿只回在对话里，不落进报价单；起草用到的供应商报价与成本价会计岗本来看得到），审查照常调模型、评利润率。项目角色是 operator 或项目管理员的会计岗能看也能改。
- **项目负责人、持组织范围 `project.finance.manage` 的人、平台超级管理员**：编辑器、AI 起草与审查（发给模型的内容逐字不变）、PDF 内容与改动前相同；变的只有 Excel 的菜单名、文件名与两张表的第一行（见上）和已确认报价单顶部那句「可导出客户报价单（PDF）、内部成本表（Excel）」。
- **所有人**：
  - 旧报价单列表（报价管理区块、版本历史抽屉）只列旧报价单；报价引擎 / 逐行报价 / 只报总价建的报价在报价引擎区块与新报价页的列表里照常有。版本历史抽屉的那一节改叫「旧版报价单」，空的时候写「暂无旧版报价单。新版报价在报价区查看。」（BIDPAGE-6 开关打开后另起新版的报价也在报价区看）。
  - 用旧链接打开新版报价：中性底色写「这份报价是在新版报价里做的，旧报价单打不开它。」和「用专业模式打开」。读取失败（无权、不存在）写「打不开这个报价单：」加原因；网络断写「网络连不上，请检查网络后刷新。」；不再留下一张空白表单。
  - 保存、确认、AI 起草 / 审查、新建报价单没成功时写原因（如权限刚被调整的「没有改动：……」），填的内容留在页面上；报价管理区块读不出列表时写「报价单列表没读出来，请刷新。」，不再显示成「暂无报价单」。
  - 保存旧报价单时每一行都存成客户行（请求里标的「内部行」不再采用）。
- **问青砚**：`project_bid_quote` 与 `project_get_project_quotes` 先查项目读权限，不是项目成员的普通组织成员得到「项目不存在或不属于当前组织」（没有组织的老项目：`project_bid_quote` 除平台超级管理员外都是这句——超管的项目读权限直接放行、技能桥接不拦没有组织的项目；`project_get_project_quotes` 本来就只取本组织的项目，对谁都是这句）；`project_get_project_quotes` 对没有财务查看权的人利润率为空，并带一句为什么。报价技能审查不指定报价时只取旧报价单，指定新版报价时回「这份报价是在新版报价里做的，旧报价单打不开它。请在专业模式里打开。」（顺带修好：改动前对有财务查看权的人也是抛「报价审查失败」）。
- **审计日志详情**（组织管理员、项目管理员）：只管两类记录——带项目的记录，和目标类型是报价 / 报价引擎（`project_quote`）、报价引擎成本导入（`quote_cost_import`）、项目财务（`project_budget_version`）、Muse 账本（`muse_bridge_request`）的不带项目的记录（名单写死在 `src/lib/audit/redact-finance.ts`）。**不带项目、又不在名单里的设置类记录对组织管理员照旧**：销售报价折扣设置（`quote_discount_settings`）审计里的 `costRates`、营销经济模型（`marketing_economics_setting`）审计里整行设置（含 `productMarginsJson`）都原样可见——本 change 只管项目报价的成本，不改销售 / 营销的既有可见范围（这两个设置的读接口本来就对本组织成员 / 能进营销工作区的人返回这些数）。在管的记录里，没有财务查看权时，成本、毛利、落地价类的值显示为 `null`、键旁标「（已隐藏）」（整条数据是数组时标在下标旁），详情顶部写「这条记录里的成本和毛利只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。」（不带项目的记录写「……只给有全企业「查看项目结算」权限的人看。」；授权查询出错时写「暂时无法确认……」）；Muse 比价与定价情景的账本行，回复确实带落地价时（附件里有落地价 / 情景）回复正文换成「这条回复里有所选供应商的落地价，已隐藏。」、附件置空、用户原话换成「（已隐藏）」（原话可能带落地价）；报错回复（「没找到这个项目」一类）原样。动作、操作人、时间、版本、原因、卖价照旧。报价另起新版的审计从此不再记原版估算成本与毛利率（原版报价里查得到）。
- **cron 巡检**：以负责人身份做的报价审查，负责人账号已停用的项目从此不调模型审查、不评利润率（停用账号不再驱动模型调用）。

PR 正文请写明：**有财务查看权的人从此没有给客户用的 Excel，给客户的只有客户报价单 PDF**；内部成本表文件名带「_内部成本表」。

## 2. 改了什么

接口与判定（直接调接口时）：新建 / 修改 / 确认 / 删除 / 保存 AI 草稿对不能编辑的人 403「没有改动：……」，AI 起草 403「没有生成：……」，AI 审查对没有财务查看权的人 403「AI 审查用到的成本和利润率只给……」，都不写库、不调模型；列表与详情里内部成本、利润率、内部备注、AI 草稿与审查原文、每行成本价为 `null`，带 `costHidden: true`；新版报价经旧接口一律 409；别的项目的报价（含新版报价）经本项目旧接口 404，不说出它在别处存在。

| 文件 | 改动 |
|---|---|
| `src/lib/quote/finance-view.ts`（新，纯模块） | 列表行与响应（`profitMargin` 置空、`capabilities`、`costHidden`）、详情白名单与裁剪、`isEngineQuote`（所属组织不为空）、报价页地址、读取 / 保存 / 动作失败的说法、全部固定句子（由 CHAIN-2e 的 `financeHiddenHintZh`、`NO_OWNER_NEXT_STEP_ZH`、`UNCONFIRMED_HINT_ZH`、`QUOTE_EDIT_HIDDEN_HINT_ZH` 拼成；技能跳过与审查那半句按 `hintReason` 换）；一键投标方案完成通知的摘要 `bidPackageDoneSummaryZh`（按实际完成的步骤确定性拼接） |
| `src/lib/quote/legacy-access.ts`（新，服务端） | `resolveLegacyQuoteCaps(access)`：`resolveFinanceViewSafe` → `resolveQuoteCapabilities` → 不能编辑时 `resolveFinanceHintReason`；`resolveLegacyQuoteCapsForUser(userId, projectId)` 给技能与工具用（停用账号什么都不能；岗位预览期间平台角色视同普通用户） |
| `src/app/api/projects/[id]/quotes/route.ts` | GET 只取 `orgId: null`、按能力裁剪、带 `capabilities`；POST 要能编辑 |
| `src/app/api/projects/[id]/quotes/[quoteId]/route.ts` | GET / PATCH / DELETE：404（不属于本项目也是 404）→ 引擎报价 409 → 写要能编辑 403；返回走白名单；PATCH 每行 `isInternal: false` |
| `…/quotes/[quoteId]/ai/review/route.ts`、`…/quotes/ai/generate-draft/route.ts`、`…/quotes/save-ai-draft/route.ts` | 审查：引擎报价 409、没有财务查看权 403；起草 / 保存草稿：不能编辑 403（不读请求体）；有资格的人代码路径不变 |
| `src/lib/quote/rules.ts` | `runQuoteChecks` 第 4 个参数 `{ costHidden }`：不出利润率检查项；不传时结果逐字不变 |
| `src/lib/quote/export-excel.ts` | 内容抽成纯函数 `buildQuoteExcelContent`；`costVisible` 必填，分内部成本表（两张表首行提示、文件名后缀）/ 不含成本两种 |
| `src/components/quote/quote-editor.tsx` | 拆成读取（`QuoteEditor`）、按读取状态渲染（`QuoteEditorBody`、纯函数 `quoteEditorLoadState`）、读取失败（`QuoteLoadFailed`，409 中性底色）与展示（`QuoteEditorView`）；保存 / 确认没成功写原因、不清空 |
| `quote-summary-bar.tsx`（导出菜单抽成 `QuoteExportMenu`）、`quote-line-table.tsx`、`quote-top-summary.tsx`、`quote-ai-panel.tsx` | 必填的 `showCost` / `canEdit`；AI 深度审查按 `showCost`、AI 起草与自动流按 `canEdit`；起草 / 审查没成功写原因；导出菜单与顶部摘要的说法；空表与孤立分隔线 |
| `src/components/quote/project-quote-section.tsx` | 拆出 `ProjectQuoteSectionView`；不能编辑（或还不知道能力）时不出「新建报价」、写那句；读取失败与新建失败写原因 |
| `src/components/project-detail/version-history-drawer.tsx` | 只改文字：「旧版报价单」、空的时候写新版报价在报价区查看 |
| `src/lib/agent/skills/quote.ts` | 按 `ctx.userId` 判；review 只取本项目的报价，不指定时只取旧报价单，指定引擎报价回那句、不调模型；看不到时不调模型、带 `costHidden`、摘要补半句；draft 看不到时跳过（`success: true`、`skipped` / `costHidden`） |
| `src/lib/agent-core/tools/project-skills.ts` | 只对 `project_bid_quote` 先 `probeProjectAccess(…, "read")` |
| `src/lib/agent-core/tools/enterprise-readonly.ts` | `project_get_project_quotes` 先 `probeProjectAccess`，没有财务查看权时 `profitMargin: null`、`costHidden: true`、`costHiddenHint` |
| `src/lib/audit/redact-finance.ts`（新，纯模块） | 写死清单 + 键名兜底（cost / margin / markup / profit / landed 子串；gm / gp / expense / spend 整词，编号与时间键除外）；项目财务名单 `AUDIT_FINANCE_TARGET_TYPES` 与 `auditRowInFinanceScope`（带项目，或目标类型在名单里）；Muse 账本行回复确实带落地价时（附件里有 `landedCad` / `landedCostCad` / `scenarios` / `breakEvenPriceCad`）整段替换回复正文、附件与用户原话；按原因换的那句 |
| `src/app/api/audit-logs/[id]/route.ts`、`src/lib/audit/detail-response.ts`（新，服务端） | 路由只转调 `auditLogDetailResponse(request, id, deps)`（原有权限检查原样搬过去；授权判定 `deps.resolveFinance` 可注入，测试造「授权查询出错」）；原有权限检查之后，不在范围里的行原样返回、不查财务查看权；在范围里的行判财务查看权，没有的人先替换 Muse 账本行、再按键名裁剪，有值被置空时带 `costHidden`、`redactedPaths`、`costHiddenHint`；有的人逐字节不变 |
| `src/app/(main)/admin/audit-logs/page.tsx`、`src/components/admin/audit-log-detail-data.tsx`（新） | 详情的变更前后抽成组件；被藏的键旁标「（已隐藏）/（部分已隐藏）」（整条数据是数组时按下标，路径 `afterData[0]…`），顶部写接口给的那句 |
| `src/app/api/projects/[id]/ai-bid-package/run-step/route.ts` | 只改完成通知的摘要：按实际完成的步骤拼（这一步看本次结果，其余看库里的输出；步骤叫法取模板标题），报价那步因看不到成本跳过时不写「已全部完成」 |
| `src/lib/quote-engine/service.ts` | 只改另起新版那条审计（本分支第 375 行，合入 BIDPAGE-6 后偏移）：不再写 `sourceCost` / `sourceMargin`；`transitionQuote`（BIDPAGE-6 的版本）等别的函数一行没动 |
| `docs/acceptance/fix-26/prod-check.sql` | 生产只读影响面查询（不出报价单标题与内容；含没有组织的老项目计数） |
| 测试 | 新增三个（§5），登记进 `scripts/test-all.sh`（三个）与 `scripts/test-ci-unit.sh`（两个不连库的）；改 FIX-21 的隔离库测试（§5） |

零 schema、零依赖、不新增模型调用（被拒的 AI 请求、看不到成本的技能起草与审查、不能编辑的人的模板推荐都不调模型，比改动前少）、没有新增出站。不改 `src/lib/quote/export-pdf.ts`（FIX-26a）、任何询价文件（FIX-26b）、`src/lib/muse-bridge/**`、`src/lib/bid-page-v2/**`（含 `quote-line/api-gate.ts`）、`src/lib/project-finance/access.ts` 与 `view-hint.ts`、`openspec/config.yaml`、`openspec/specs/**`、`prisma/`、`package*.json`、`vercel.json`、`.claude/launch.json`。

**新加的用户可见文字（原文）**

- 写被拒：`没有改动：你不是本项目负责人，不能新建、修改、确认或删除报价单。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。`（没有真人负责人时后半句 `这个项目还没有指定负责人，请找组织管理员在项目成员里把做报价的同事设为主负责人。`；授权查询出错时整句 `没有改动：暂时无法确认你的查看权限，请稍后刷新。`）
- AI 起草被拒：`没有生成：你不是本项目负责人，不能用 AI 起草报价单。要做报价，……`（同样换句）
- AI 审查被拒：`AI 审查用到的成本和利润率只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。`（同样按原因换）
- 新版报价 409：`这份报价是在新版报价里做的，旧报价单打不开它。`（带 `href: /projects/{项目}/quote-engine/{报价}`，界面按钮「用专业模式打开」，与新报价页同一说法）；技能审查遇到新版报价：`……旧报价单打不开它。请在专业模式里打开。`
- 编辑器：`报价单的内部成本和利润率只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。`；不能编辑那句（去掉「没有改动：」）；读取失败 `打不开这个报价单：` + 原因；网络断 `网络连不上，请检查网络后刷新。`；保存被拒且接口没给原因 `没有保存：你现在没有修改这份报价单的权限（权限可能刚被调整，或暂时无法确认）。填的内容还留在页面上，可以先复制下来；刷新页面后再试，或找项目负责人。`（与报价引擎单个报价页同句式）
- 报价管理区块：`报价单列表没读出来，请刷新。`；版本历史抽屉 `旧版报价单` / `暂无旧版报价单。新版报价在报价区查看。`
- 导出：`导出客户报价单（PDF）`、`导出内部成本表（Excel）` / `导出 Excel`；内部成本表两张表首行 `内部成本表（含成本和利润率，不要发给客户）`，文件名后缀 `_内部成本表`；已确认顶部摘要 `可导出客户报价单（PDF）、内部成本表（Excel）` / `可导出客户报价单（PDF）、Excel`
- 技能：`跳过报价草稿：起草要用的供应商报价和成本价只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。`（按原因换）；审查摘要末尾 `（没有做 AI 审查和利润率检查：报价单的内部成本和利润率只给……）`
- 审计详情：`这条记录里的成本和毛利只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。`（不带项目 `这条记录里的成本和毛利只给有全企业「查看项目结算」权限的人看。`）；键旁 `（已隐藏）` / `（部分已隐藏）`；Muse 账本行正文 `这条回复里有所选供应商的落地价，已隐藏。`、用户原话 `（已隐藏）`
- 一键投标方案完成通知的摘要：按实际完成的步骤拼，例如 `邮件草稿已完成；报价草稿因看不到成本已跳过，可前往 AI 工作台查看`；没有跳过的步骤时 `……已全部完成，可前往 AI 工作台查看`（四步齐全时与改动前那句逐字相同）

## 3. 出口清单与去向

本 change 处理（编号同 design「出口清单」；都没有开关、生产在跑）：

| # | 出口 | 改动前给谁 | 改动后 |
|---|---|---|---|
| 1 | `GET …/quotes`（`totalAmount` + `profitMargin`，并列出引擎报价） | 项目读者 | 只列旧报价单；没有财务查看权 `profitMargin: null`、带 `costHidden`；所有人带 `capabilities` |
| 2 | `GET …/quotes/{报价}`（整行，引擎报价还有 `pricingRate`、`summaryJson` 等） | 项目读者 | 白名单；没有财务查看权内部数字 `null`；引擎报价 409；别的项目的 404 |
| 3 | `PATCH …/quotes/{报价}`（只读成员能改价、确认、整组替换行项；`isInternal` 原样存） | 项目读者 | 要能编辑，否则 403 不写库；引擎报价 409；每行存成客户行；返回按 #2 |
| 4 | `POST …/quotes`、`DELETE …/quotes/{报价}`、`POST …/quotes/save-ai-draft` | 项目读者 | 要能编辑；`DELETE` 引擎报价 409 |
| 5 | `POST …/quotes/{报价}/ai/review`（成本价、内部成本、利润率交给模型） | 项目读者 | 没有财务查看权 403、不调模型；引擎报价 409 |
| 6 | `POST …/quotes/ai/generate-draft`（供应商单价交给模型、草稿带成本价） | 项目读者 | 不能编辑 403、不调模型 |
| 7 | 旧报价单编辑器（内部成本、利润率、成本价一栏、利润率检查；读取失败留空白表单） | 项目读者 | 按 `capabilities` 显示；失败都写原因 |
| 8 | Excel（内部成本、利润率、成本价） | 项目读者 | 有财务查看权：内部成本表（标明不要发给客户）；没有：不含这三样 |
| 9 | 智能体报价技能（审查不核对报价属于本项目；成本交给模型；起草返回带成本价的草稿） | 问青砚任一 admin / sales 组织成员、智能体任务执行人、一键投标方案（项目写者）、投标准备流程 | 按执行的人判；审查只认本项目、不指定只取旧报价单；看不到时审查不调模型、不评利润率，起草跳过、后续照跑；问青砚路径先查项目读权限 |
| 10 | 问青砚 `project_get_project_quotes`（`profitMargin`） | 本组织任一 active 成员（含企业微信 @青砚） | 先查项目读权限；没有财务查看权 `profitMargin: null`、带 `costHidden` 与一句为什么 |
| 11 | 审计日志详情 `GET /api/audit-logs/{id}`（`sourceCost` / `sourceMargin`、财务预测剩余成本、Muse 比价 / 定价情景账本行回复里的所选供应商落地价） | 平台超级管理员、组织管理员、该项目 `project_admin` | 只管带项目的行与项目财务名单里的行（不带项目的销售 / 营销设置类审计照旧）；没有财务查看权：成本 / 毛利 / 落地价类的键置 `null`，Muse 账本行回复确实带落地价时回复正文、附件与用户原话整段替换；另起新版的审计不再记这两个数 |

不在本 change（归属已定）：

| # | 出口 | 归属 |
|---|---|---|
| 12 | 报价单 PDF「Profit Margin」 | FIX-26a（#574，`71a86a0a`，已合并） |
| 13–17 | **合并后仍能拿到供应商原价的地方**：询价列表 / 单轮明细 / 旧比价 / 询价写接口的返回 / 录入报价 / 询价明细表的单价、总价、报价备注（`src/lib/inquiry/service.ts`、`src/components/inquiry/inquiry-detail.tsx`）；比价矩阵行里的原价 `quoted` 与 AI 报价分析模型输入里的原价；询价追踪页「报价 CAD x / 件」；供应商履历 `GET /api/suppliers/{供应商}/history` 的跨项目总价；组织项目智能的供应商平均单价——对所有项目读者（或本组织成员）可见；供应商报 DDP 加元时原价就是落地价 | **FIX-26b**（待 Lucas 答 GATE ①；TASKFLOW 已有一行） |
| 18 | Muse `compare` / `price_scenario` 两个意图本身不看发起人的项目读权限与财务查看权（回复里的所选供应商落地价，决定 A） | CHAIN-2e 登记的「编号待定」（审计那部分已由本 change 在读取侧整段替换，TASKFLOW 那一行已注明） |
| 19 | 报价引擎 14 个路由、「报价与成本」卡、单个报价页 | CHAIN-2e |
| 20 | 逐行报价 / 只报总价自己的接口 | BIDPAGE-3 / BIDPAGE-4（金额门）；经旧接口的路本 change 用 409 堵上 |
| 21 | 报价表助手的目标毛利、房间 JSON | CHAIN-2b / FIX-25（已合并） |

所以「项目读者拿不到我方成本」在本 change 与 CHAIN-2e 合并后对报价单这一侧成立；原价 ≈ 成本的那一侧原等 FIX-26b；**Lucas 2026-11-29 答 FIX-26b：保持现状，能读项目的人都看得到询价里的供应商原价**（不做），所以这一侧按决定不收口。

## 4. 与报价能力的口径

| 身份 | `canViewInternal` | `canEdit` |
|---|---|---|
| 只读成员（viewer）、operator、不是负责人的项目管理员、不是成员也没有财务键的组织管理员、`bids` 岗位（`project.finance.read` 只在分配范围） | 否 | 否 |
| 持组织范围 `project.finance.read`、项目角色 viewer（会计岗） | 是 | 否 |
| 持组织范围 `project.finance.read`、项目角色 operator / project_admin（带成本写权限） | 是 | 是 |
| 项目负责人、持组织范围 `project.finance.manage` 的人、平台超级管理员 | 是 | 是 |
| 授权查询出错 | 只剩负责人与平台超级管理员，其余人带 `hintReason: "unconfirmed"` | 同左 |
| 项目没有组织 | 只剩负责人与平台超级管理员（不调授权查询） | 同左 |
| 账号已停用 / 以岗位预览身份执行技能 | 按实际身份判（停用 → 否；预览 → 按预览岗位） | 同左 |

与报价引擎（CHAIN-2e）、成本核算同一判定：`resolveFinanceViewSafe` + `resolveQuoteCapabilities`，本 change 没有写第二份规则。

## 5. 怎么验证的

> 隔离库测试在没有隔离库环境时打印「跳过」并 0 退出（全仓写法）。要真跑，先 `source /home/user/env.sh && isodb <库名>`，确认 `DATABASE_ENVIRONMENT=isolated`、`NODE_ENV=test`。

三个新测试与改过的 FIX-21 测试（隔离库 `qy_iso_fix26`）：

| 测试 | 第一轮改动前（`7445a6f8` 的源文件） | 多维审查修订前（`731bc0c5` 的源文件，当轮最终版测试） | 挑错交叉验证修订前（`4a36d284` 的源文件，本轮最终版测试） | 现在 |
|---|---|---|---|---|
| `npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts`（新，不连库） | 8 过 20 不过（6 组因新模块不存在没跑完，各记 1 条） | 59 过 21 不过（2 组因新函数不存在没跑完） | 107 过 3 不过（1 组因新函数不存在没跑完） | **113 过** |
| `npx tsx src/lib/audit/__tests__/audit-detail-redaction.test.ts`（新，不连库） | 0 过 6 不过 | 21 过 4 不过（1 组没跑完） | 21 过 5 不过（3 组没跑完） | **42 过** |
| `NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`（新，隔离库） | 47 过 114 不过（当时 161 条） | 175 过 19 不过（194 条都跑到） | 192 过 17 不过（209 条都跑到） | **209 过** |
| `NODE_ENV=test npx tsx src/lib/projects/__tests__/intel-bidpackage-access-db.isolated.test.ts`（FIX-21，改了用例） | — | 150 过 3 不过 | 153 过 2 不过 | **155 过** |

挑错交叉验证这一轮新断言在 `4a36d284` 上不过的（每条都确认先不过、后过）：审计详情按项目财务名单判（组织管理员读不带项目的销售报价折扣设置 `costRates`、营销经济模型 `productMarginsJson`、目标类型 `organization` 的记录都原样、不带 `costHidden`；名单与源码常量逐个核对、`auditRowInFinanceScope` 的判法）、审计详情授权判定可注入后「暂时无法确认」在带项目与不带项目（名单里）两种记录上（另有负责人读到原值、不在范围里的行不调判定）、Muse 账本行用户原话换成「（已隐藏）」（项目管理员 / 组织管理员 × 两种意图）、Muse 报错回复与「还没有报价」回复不替换（不连库两种、隔离库一条真 `errResponse`）、审计页整条是数组时按下标标「（部分已隐藏）/（已隐藏）」、一键投标方案完成通知的摘要按实际完成的步骤拼（纯函数四种拼法；隔离库两步流程那条「邮件草稿已完成；报价草稿因看不到成本已跳过……」、四步都做了那条按实际顺序）、路由只转调与接线源码断言。在 `4a36d284` 上**已经通过**、为抓变异加的：会计岗（能看不能编辑）经 `project_bid_quote` 审查调模型一次、有利润率检查、不带 `costHidden`，起草不跳过、调模型一次（审查员 M4、M5 当时没被抓住）。

本轮新断言在修订前代码上不过的（每条都确认先不过、后过）：409 新说法与「用专业模式打开」（含 DB 三份新版报价 × 4 个接口）、技能起草跳过与按原因换句、审查摘要补半句、技能审查遇到新版报价与不指定只取旧报价单、问青砚 `costHiddenHint`、审计那句与不带项目的说法、Muse 两种账本行整段替换（项目管理员、组织管理员各一）、gm / gp / expense / spend 词表、生产只读查询不出标题与没有组织的老项目一段、读取失败网络断 / 409 不重复前缀 / 中性底色、编辑器按读取状态渲染、保存 / AI / 新建失败写原因、能看不能编辑有 AI 深度审查、已确认 + 看不到成本的导出说法、Excel 文件名与第二张表首行、版本历史抽屉文字、一键投标方案两步流程（任务完成、完成通知 1 条、模型 0 次）。在修订前代码上**已经通过**、为抓变异而加的：另起新版审计 `beforeData` 键集合恰好三个（T1）、别的项目的新版报价 404（T2，代码本来先判属于本项目，只缺测试）、会计岗 + operator 能看能改（T4）、停用负责人与岗位预览按实际身份判（T5）、只读成员动新版报价是 409（T7；这条在修订前只因 409 文字变了才不过，状态码本来就对）、PATCH 返回键集合（T10）、能看不能编辑的人在 `project_get_project_quotes` 拿到利润率（T11）、两个 AI 路由的系统提示逐字相同（P9）、没有组织时平台超级管理员能看能改（P10）、不带项目的审计对组织管理员 + accounting 原样（P4）。

隔离库测试覆盖：九种身份 + 不是项目成员的普通组织成员 + 组织管理员 + accounting 岗位 + 负责人是系统账号 / 负责人已停用 / 没有组织的项目；旧报价单（成本价 17.31、内部成本 91,234.56、利润率 23.45、内部备注 / AI 草稿 / 审查原文带少见词）与报价引擎（快照估算成本 87,654.32、毛利率 23.7、定价比例 27.13）、逐行报价、只报总价、别的项目里的一份报价引擎各一份；列表、详情、写（403 / 409 后库逐字段不变）、AI 两个接口（被拒 0 次模型、有资格 1 次且系统提示与用户提示逐字相同）、技能 review / draft / 引擎报价 / 不指定、两个问青砚工具、审计详情（历史行、新写的行、不带项目的行、Muse 两种账本行）、生产只读查询整段执行；没有财务查看权的每个响应（去掉时间戳后）搜不到那几个少见数与词。FIX-21 测试另加：没有财务查看权的项目管理员执行「报价草稿 → 邮件草稿」两步（报价那步跳过、邮件那步照跑、任务完成、完成通知 1 条、模型 0 次），以「只读观察员」岗位预览的平台超级管理员执行报价审查看不到成本、不调模型（不在预览中能看）。

不连库测试覆盖：句子逐字（含按原因换句、与报价引擎 / 新报价页同一句式）；判定矩阵（含会计岗 + operator / project_admin）、授权查询出错兜底（只在被测调用期间静音 console.error）、没有组织（负责人与平台超级管理员都能看能改，不调授权查询）、系统账号负责人；列表行与响应形状、详情白名单；规则检查默认调用与改动前输出的哈希相同；Excel 两种内容、文件名与两张表首行；编辑器各状态（看不到且不能编辑 / 能看不能编辑 / 已确认且看不到 / 能看能编辑 / 没带能力）与读取状态渲染（403 / 409 / 网络断 / 读取中）；展开的导出菜单两种文字；合计条、行项表（含空表两种说法）、顶部摘要（含孤立分隔线）、AI 面板（含展开的「输出版本」）、报价管理区块（含读取失败、新建失败）、审计详情的变更前后与那句话的静态渲染；接线源码断言。审计守卫：清单与按词兜底（不误伤 gmail / expenseId）、递归、Muse 账本行、按原因换句；扫全仓审计写入（含数组、条件表达式里的字面量与别名调用），像钱的键都已分到「藏」或写明理由的「可见」；传变量、嵌套里可能是对象的值、计算键、别名调用列名单核对；13 处直写 `auditLog.create` 的位置核对。

接线源码断言里除「编辑器导出 Excel 时把 `costVisible` 原样传下去」与「审计日志页把接口的 `costHidden` 交给展示组件」两条外，都有隔离库或渲染测试做主证据，源码断言是冗余兜底（T14，按协调会话决定保留）。

**变异复核**（审查员的变异在本轮代码的副本里重做：`/tmp/claude-0/-home-user--/891d033c-12f4-5755-b3e3-16f0d37fd093/scratchpad/fix26impl-mut`；每个变异只放一个，跑指定的测试，再还原）：26 个——审查员点名的 14 个 M 变异（M62 按本轮页面的新写法改写）与 12 个守卫变异 G01–G12。

| 变异 | 结果（抓住它的测试：失败条数） |
|---|---|
| M08 详情先判引擎报价再判属于本项目 | 抓住（D 1：别的项目的新版报价应 404） |
| M09 PATCH 先判编辑权再判 409 | 抓住（D 1：只读成员动新版报价得 403 而不是 409） |
| M27 编辑器导出 Excel 写死 `costVisible: true` | 抓住（V 1） |
| M39 另起新版改名写 `estimatedCost` / `grossMarginPct` | 抓住（D 2：键集合恰好三个；项目管理员读到 `costHidden`） |
| M47 授权查询出错的兜底改成放行 | 抓住（V 1；失败行不再被静音吞掉） |
| M49 能编辑只看特权 | 抓住（V 2、D 8：会计岗 + operator） |
| M52 停用用户照样算 | 抓住（D 1：停用负责人的项目审查调了模型） |
| M57 编辑器 AI 面板 `showCost` 写死 true | 抓住（V 2） |
| M58 编辑器顶部摘要 `showCost` 写死 true | 抓住（V 1：已确认 + 看不到成本的导出说法） |
| M62 审计日志页 `costHidden` 提示恒不出 | 抓住（A 1） |
| M64 AI 面板内部成本表恒显示 | 抓住（V 1：展开的「输出版本」） |
| M65 导出菜单两种 Excel 标签互换 | 抓住（V 1：展开的导出菜单） |
| M66 PATCH 成功返回整行 | 抓住（D 1：返回键集合） |
| M67 `project_get_project_quotes` 按能编辑判利润率 | 抓住（D 1：能看不能编辑的会计岗） |
| G02 / G04 / G06 / G09 / G12 新加像钱、没分类的键（含数组里、条件表达式里、别名调用里、卖价别名 `ourPrice`） | 都抓住（A 1–2） |
| G05 / G07 / G08 嵌套变量、整个是变量、计算键 | 都抓住（A 1：名单变了） |
| G10 新加一处直写 `db.auditLog.create` | 抓住（A 1：直写位置名单） |
| G01 新加的键 `unitCost` 在隐藏清单里 | 没抓住——预期：读取侧会藏，守卫本来就该放行 |
| G03 新加的键 `gmPct` / `spendCad` / `expense` | 没抓住——预期：本轮按词兜底后它们属于「藏」那一边（读取侧会置空；测试另有按词兜底的断言） |
| G11 往既有的传变量调用里多塞一个 `gmPct`（调用次数不变） | 没抓住——静态扫描看不到变量的内容；读取侧按词兜底会把 `gmPct` 藏住 |

M 14 个全部抓住；G 12 个抓住 9 个，没抓住的 3 个是预期行为（见表）。

**挑错交叉验证这一轮的变异**（本轮代码的副本 `/tmp/claude-0/-home-user--/891d033c-12f4-5755-b3e3-16f0d37fd093/scratchpad/fix26impl-mut2`，做法同上）：10 个，全部抓住——

| 变异 | 结果（失败条数） |
|---|---|
| M4 技能起草按能编辑判（审查员的，当时没被抓住） | 抓住（D 1：会计岗起草被跳过、调模型 0 次） |
| M5 技能审查 `costHidden` 按能编辑判（审查员的，当时没被抓住） | 抓住（D 1：会计岗审查没调模型、没有利润率检查） |
| M12 审计那句不认「授权查询出错」（审查员的，当时没被抓住；改到 `detail-response.ts` 上） | 抓住（D 1：不带项目的记录写成了不提项目负责人的那句） |
| 去掉范围判定（不带项目的行一律按组织键判，即第一版） | 抓住（A 1、D 4：销售设置 / 营销经济模型 / organization 三条被裁、判定被调用） |
| 名单里去掉 `project_budget_version` | 抓住（A 1、D 3） |
| 不把注入的授权判定传下去 | 抓住（A 1、D 4） |
| 完成通知摘要写回固定的「已全部完成」 | 抓住（V 1、F 2） |
| Muse 账本行不换用户原话 | 抓住（A 2、D 8：原话里的落地价 12,346 被搜到） |
| Muse 账本行不判回复带不带落地价 | 抓住（A 2、D 1：报错回复被替换、带了 `costHidden`） |
| 审计页数组路径按 `afterData.0` 拼 | 抓住（V 1） |

审查员变异里另一个没被抓住的 M11（项目成员关系不在用时仍按项目角色算，`legacy-access.ts`）不在协调会话的 X 清单里，本轮没补测试，见 §9。

既有测试（第一轮开工前 `534049a3` / 多维审查修订前 `731bc0c5`（合入 BIDPAGE-6 后）/ 多维审查修订后 / 挑错交叉验证修订后 `b67d7a48`）：

| 测试 | 第一轮开工前 | 多维审查修订前 | 多维审查修订后 | 挑错交叉验证修订后 |
|---|---|---|---|---|
| `src/lib/projects/__tests__/project-routes-guard.test.ts` | 98 | 98 | 98 | 98 |
| `src/lib/quote-engine/__tests__/quote-engine-contract.test.ts` | 43 | 43 | 43 | 43 |
| `src/lib/project-finance/__tests__/finance-access.test.ts` | 59 | 59 | 59 | 59 |
| `src/lib/mention-gateway/__tests__/m2c-tool-policy.test.ts` | 105 | 105 | 105 | 105 |
| `src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx` | 101 | 103（BIDPAGE-6 多 2 条） | 103 | 103 |
| `src/lib/quote/__tests__/export-customer-pdf.test.ts`（FIX-26a） | 32 | 32 | 32 | 32 |
| BIDPAGE-6：`quote-confirm.test.ts` / `quote-confirm-db.isolated.test.ts` / `quote-actions.test.tsx` | — | — | 66 / 79 / 45 过 | 66 / 79 / 45 过 |
| 另跑：`quote-step` / `quote-ops-contract` / `m1-tool-policy` / `marketing-tools-org-isolation` | — | — | 64 / 75 / 124 / 36 过 | 全量里通过（没单独跑） |
| 另跑（隔离库）：CHAIN-2e 比价与报价引擎 / BIDPAGE-4 只报总价 / BIDPAGE-3 逐行报价 | — | — | 155 / 72 / 64 过 | 全量里通过（没单独跑） |

安全审查员实测、确实不出成本的出口（S6）：一键投标方案 GET、任务详情 GET、活动流、版本历史、全文搜索、项目详情、`bid-page-summary`。

## 6. 门禁

**合并前最后一轮（2026-11-30，CHAIN-2e #556 已合并，本分支已合入 main，PR base 改为 main）**：

| 项 | 结果 |
|---|---|
| 全量（`0d84683b` = 合入 main `ce5cb3bb`，新建 `qy_full_fix26b`） | `768/779 通过, 11 失败`：10 项与基线逐条相同；第 11 项是本 change 的审计守卫——main 上新合的 TREE-4（#594）在 `src/lib/tender-research-tree/exclusions.ts` 加了一处 `afterData` 展开的审计写入，守卫按设计要求人看过再登记。核对：只展开 `{ reason }`（排除原因，已清洗）另带 `recordId`，没有成本与毛利 → 登记进名单并写明理由，重跑 42 / 0 |
| 再合入 main `a0b13e53`（含 FIX-20 #607）后 | typecheck 0；`legacy-quote-finance-view` 113 / 0、`audit-detail-redaction` 42 / 0、`legacy-quote-finance-db` 209 / 0；FIX-21 `intel-bidpackage-access-db` 155 / 0；FIX-20 `synthesis-degrade-db` 55 / 0、`job-failure-surfacing-db` 21 / 0（FIX-20 改完成通知、本 change 改一键投标方案完成摘要，两处一起跑过）；主规格严格校验 168 / 168；测试注册 742 个、基线 66 条 |


本轮（挑错交叉验证修订后，`b67d7a48` 的源码；全新库 `qy_full_fix26`：`DROP DATABASE` / `CREATE DATABASE` 后 `prisma migrate deploy`）。最终头在 `b67d7a48` 之上只改了本报告与 `tasks.md`（文档），在最终头上又跑了一遍测试注册校验与两种 `openspec validate`，结果相同：

| 命令 | 结果 |
|---|---|
| `npm test`（`< /dev/null`） | **760/770 通过，10 失败，与本机基线 10 项逐条相同**（见下表）；偶发四项（Supplier Intel S1 T20、网站询盘并发认领、CAL-1、FLOW-H1）都没出现；全量里 typecheck 0 错误；本 change 的四个测试 113 / 42 / 209 / 155 全过（总数比上一轮 765 多 5 条，来自合入的 main `5f3570c9`） |
| CI 子集 `npm run test:ci`（CI 同款环境变量，`env -u DATABASE_ENVIRONMENT`、`ci` 库地址） | PASS（含两个新的不连库测试 113 / 42、`check-swc-nullish-logical`、测试注册校验） |
| `npm run typecheck` | 0 错误 |
| `npm run lint:baseline` | PASS（errors 38 / 基线 53，无新增 fingerprint） |
| `npx tsx scripts/check-swc-nullish-logical.test.ts` | PASS |
| `bash scripts/check-test-registry.sh` | OK（已注册 732，基线剩余 66；`ci/test-registry-baseline.txt` 没有改动；比上一轮 728 多的 4 个来自合入的 main，本轮没有新测试文件） |
| `bash scripts/test-runtime-architecture.sh` | PASS（9 通过） |
| `npx openspec validate legacy-quote-finance-gate --strict` | valid |
| `npx openspec validate --specs --strict`（CHAIN-4d 合并后 CI 多的一步） | 164/164 通过 |
| 归档演练（临时副本里 `openspec archive legacy-quote-finance-gate --yes` 后 `openspec validate --specs --strict`） | `projects/legacy-quote-finance-view` + 17 条（23 个场景）；165/165 通过；演练只在副本里做 |
| 模块测试（§5 既有测试表） | project-routes-guard 98、quote-engine-contract 43、finance-access 59、m2c-tool-policy 105、bid-page-v2 103、export-customer-pdf 32、BIDPAGE-6 quote-confirm 66 / quote-confirm-db 79 / quote-actions 45，与上一轮相同 |
| `git diff 1b8ea807 HEAD -- prisma/ vercel.json package.json package-lock.json .claude/launch.json openspec/config.yaml openspec/specs src/lib/quote/export-pdf.ts src/lib/inquiry src/lib/muse-bridge src/lib/bid-page-v2 src/lib/project-finance/access.ts src/lib/project-finance/view-hint.ts src/lib/agent-tasks src/lib/agent-core/skills/flow-runner.ts`（对 PR 的 base：CHAIN-2e 分支） | 空；`docs/` 下没有删文件 |
| `docs/acceptance/fix-26/prod-check.sql` | 隔离库测试整段执行（10 段 SELECT），输出里没有报价单标题、备注原文 |

全量失败清单与基线逐条对照：

| 失败项 | 基线？ |
|---|---|
| 来信观察 DB 端到端（MAIL-2） | 是 |
| Sunny 工艺单 签字→草稿→门禁→确认→导出 DB | 是 |
| Phase3A-3 Approvals Smoke | 是 |
| Phase3A-4 Governance Smoke | 是 |
| Phase3A-4 Acceptance | 是 |
| Autopilot A2-P0 Isolated E2E | 是 |
| Phase3A-5 Overview Acceptance | 是 |
| T4 授标情报真实 Postgres 矩阵 | 是 |
| Quote Operations 客户报价 PDF 分页布局 | 是 |
| 招标询价 自动起草第 1 轮 DB（RFQ-AUTO-2） | 是 |

多维审查修订那轮（`de4d5333` 的源码）：全量 755/765，10 项与基线相同；CI 子集 PASS；注册 728 / 66；归档演练 163/163；其余同上。第一轮（`1d7019ba` 的源码）：全量 751/762，10 项基线 + FIX-21 一键投标方案 DB 测试（D7 的预期变化，改用例后单独重跑 149 过）；CI 子集 PASS；其余门禁同上。

## 7. GATE（已定）

协调会话 2026-11-23 定，Lucas 2026-11-22 授权按推荐（① 例外）：

1. 询价里的供应商原价暂不改，整体移出为 **FIX-26b**；Lucas 2026-11-29 答：保持现状、不做（TASKFLOW FIX-26b 行 `[x] 不做`）。
2. 旧报价单的编辑权与报价引擎同口径（D4）。
3. AI 审查对没有财务查看权的人 403、不调模型（D6）。
4. 不出内部版 PDF；Excel 给有财务查看权的人导「内部成本表」（D5）。
5. 拆分：PDF 为 FIX-26a（已合并），本 change 为旧报价单其余部分，询价为 FIX-26b。
6. 与 BIDPAGE 交叠时本 change 先合；BIDPAGE-8 变基时保留「不能编辑时不出新建报价、写那句话」（`project-quote-section.tsx` 已拆出 `ProjectQuoteSectionView`）。
7. 叠在 CHAIN-2e 分支上做，CHAIN-2e 合并后再合。
8. 不设开关。
9. 顺手的小问题登记「待定」：旧报价单 `PATCH` 接受任意 `status`；AI 面板「输出版本」三个按钮没接线（TASKFLOW 已加两行；「抽屉与报价管理区块把引擎报价链到旧编辑器」随列表过滤消失）。
10. FIX-26a 审查后补：旧报价单的行都存成客户行（D10）、旧报价单列表只列旧报价单（D3）。
11. FIX-25 安全审查 S1 补：审计日志详情读取侧裁剪 + 另起新版的审计不再记成本与毛利（D11）。
12. 多维审查修订清单（协调会话 2026-11-29）：U1–U15、T1–T14、S1–S6、C1–C7、P1–P12 按标注做，见 §8。
13. 挑错交叉验证（对 `4a36d284`）修订清单 X1–X12（协调会话 2026-11-29）：X2 审计详情裁剪范围收回由协调会话按推荐定——只管带项目的行与项目财务名单里的行，不带项目的销售 / 营销设置类审计对组织管理员保持原样；其余按标注做，见 §8。

## 8. 多维审查

（协调会话 2026-11-29 核对过：与五份审查回报、挑错交叉验证回报逐条一致。）五个维度各一个子 agent，在快照 `97f357aa` 上各自做，**都没有阻断项**。协调会话按审查意见定了修订清单（`/tmp/claude-0/-home-user--/891d033c-12f4-5755-b3e3-16f0d37fd093/scratchpad/reviews/fix26-fixlist.md`），本轮逐条处理：

| 维度 | 审查员做了什么 | 主要发现 | 处理 |
|---|---|---|---|
| 文案 / 使用（fix26rv-ux） | 渲染编辑器、区块、抽屉、审计页、一键投标方案面板，逐句读 | U1 一键投标方案 / 投标准备流程被报价那步拦停（红字「请稍后重试」）；U2 保存 / AI / 新建遇 403 静默；U3 技能起草句不按原因换；U4 技能审查与工具没说为什么；U5 409 文案重复「打不开」、说「报价页」「修改」；U6 网络断直出英文；U7 / U8 只读空表与列表读取失败的说法；U9 版本历史抽屉；U10 内部成本表文件名与第二张表；U11 审计页没标被藏的键、组织级记录叫人找项目负责人；U12 技能不指定报价时会取到新版报价；U13 孤立分隔线；U14 一键投标方案草稿从来存不成报价单；U15 报告白话 | U1–U13、U15 已改（U13 只改分隔线，中英混杂登记「待定」）；U14 登记「待定」，§9 改正原来的说法 |
| 测试质量与变异（fix26rv-mut；68 变异 52 杀死） | 在快照副本里跑四个测试的变异 | T1–T13：另起新版审计键集合、跨项目引擎报价 404、Excel 接线断言被别处写法蒙过、会计岗 + operator、预览 / 停用分支、审计守卫看不到数组 / 嵌套变量 / 计算键 / 别名 / 缩写词、只读成员动引擎报价的状态码、「输出版本」与导出菜单没在展开状态下断言、PATCH 返回键集合、工具「能看不能编辑」、弱断言、console.error 吞掉失败行；T14 源码正则冗余 | T1–T13 已改，点名的变异在本轮副本里逐个复核（§5「变异复核」：M 14 个全抓住，G 12 个抓住 9 个、3 个是预期）；T14 不改，§5 写明哪些是冗余兜底 |
| 安全 / 隐私与硬纪律（fix26rv-sec；80 次绕过实验） | 逐身份探测接口、工具、审计、Muse 账本行 | S1 Muse 比价 / 定价情景账本行的回复里落地价拼在句子里，按键名藏不住；S2 生产只读查询输出报价单标题；S3 读取侧只认键名；S4 技能审查指定新版报价会抛错；S5 审查摘要的评分可推利润率区间；S6 「不出」的出口实测确实不出 | S1 改（整段替换，隔离库用真实回复、两种意图验证；按 router 核对只有这两个意图的回复带落地价）；S2 改；S3 写进 design 与测试头注释；S4 改（与 U12 合并）；S5 登记「待定」；S6 写进 §5 |
| 正确性与回归（fix26rv-corr；新旧两棵树同夹具对照 278 条） | 同夹具新旧对照接口、渲染、Excel、一键投标方案两步流程 | C1 一键投标方案两步流程被拦停（任务失败、邮件草稿 pending、通知 0 条）；C2 会计岗 + 只读角色在编辑器里失去 AI 审查（接口却允许）；C3 授权查询出错时句子没换；C4 cron 巡检对负责人停用的项目不再审查；C5 新建旧报价单版本号把引擎报价算进去；C6 生产查询缺没有组织的老项目；C7 BIDPAGE-6 另起新版不进版本历史抽屉 | C1 = U1 已改；C2 已改；C3 = U3 / U11 已改；C4 写进 §1 与 design（接受）；C5 登记「待定」；C6 已改；C7 随 U9 的抽屉文字说明 |
| 规格—代码—测试一致性（fix26rv-spec） | 逐条对规格、design、tasks 与测试，归档演练 | P1 要求条数；P2 TASKFLOW 偏离与 proposal 写法；P3 审计页文字没进规格；P4 审计补用例；P5 编辑器读取失败分支没渲染测试；P6 导出菜单；P7 规格正文补半句；P8 = T1；P9 系统提示逐字比对；P10 没有组织时平台超级管理员；P11 PR 号与「待定」登记；P12 隔离库跳过提醒 | P1–P11 已改（规格 17 条 Requirement、21 个场景；新加「编辑器与报价管理区块遇到失败时写原因」「审计日志页写明为什么看不到」「Muse 账本行的回复对没有财务查看权的人整段替换」三条，每条正文 ≤ 500 字）；P12 不改，§5 写一句提醒 |

### 挑错交叉验证（对 `4a36d284`）

另一个子 agent 在 `4a36d284`（本分支 `0c63d847` + CHAIN-2e `1b8ea807`，带进 main `5f3570c9`）上挑错交叉验证：探针在新旧两棵树上同夹具对照、24 个变异（`/tmp/claude-0/-home-user--/891d033c-12f4-5755-b3e3-16f0d37fd093/scratchpad/reviews/fix26xc-probe/`、`fix26xc-mut/`、`fix26xc-out/`）。结论：**可以合并、没有阻断项**；4 条应改、8 条可选。协调会话定修订清单 X1–X12，本轮逐条处理：

| 条 | 发现 | 处理与证据 |
|---|---|---|
| X1 | 规格第 1 条与 proposal 把「能编辑」写成「能看且（是上述特权之一……）」，「上述」读起来含只持 `project.finance.read` 的人 | 改：规格、proposal、`finance-view.ts` 头注释都写成「平台超级管理员、持组织范围 `project.finance.manage` 的人或项目负责人——不含只持 `project.finance.read` 的人；或项目角色带成本写权限」（代码本来就是这样，`resolveQuoteCapabilities` 用 `privileged`） |
| X2 | 审计详情对不带项目的行一律按组织键判，把销售报价折扣设置的 `costRates`、营销经济模型的 `productMarginsJson` 也对组织管理员藏了——改了销售 / 营销的既有可见范围 | 改（协调会话定范围收回）：`redact-finance.ts` 写死项目财务名单 `AUDIT_FINANCE_TARGET_TYPES`（`project_quote`、`quote_cost_import`、`project_budget_version`、`muse_bridge_request`）与 `auditRowInFinanceScope`；接口只对带项目的行与名单里的行判财务查看权，其余原样、不调判定。守卫测试核对名单与源码常量一字不差；隔离库：组织管理员读 `quote_discount_settings`（带 `costRates`）、`marketing_economics_setting`（带 `productMarginsJson`，按 `src/app/api/marketing/economics/route.ts` 的写法 `afterData` 是整行设置）、`organization` 三条都原样、响应只有 `log`；不带项目的 `project_budget_version` 照旧对组织管理员裁剪、写不提项目负责人的那句。规格、design D11、§1 写明范围与理由 |
| X3 | 会计岗经 `project_bid_quote` 审查 / 起草没有用例（M4、M5 没被抓住）；审计接口「暂时无法确认」没有接口层用例（M12 没被抓住） | 改：隔离库加会计岗审查（调模型一次、有利润率检查、不带 `costHidden`）与起草（不跳过、调模型一次）；审计接口实现搬到 `src/lib/audit/detail-response.ts`（路由只转调，Next 的路由文件不能导出别的名字），`deps.resolveFinance` 可注入，隔离库传一个会抛错的：带项目与不带项目（名单里）两种记录都是「暂时无法确认」，负责人照样读到原值；M4、M5、M12 在本轮副本里都被抓住（§5） |
| X4 | design.md 两条实施记录、tasks 3.1 / 4.1 正文、`quote-editor.tsx` 注释还是第一版说法 | 改：起草「跳过、后续照跑」，AI 深度审查「按财务查看权显示」 |
| X5 | 技能起草按「能看」、接口起草按「能编辑」，没写为什么不同 | 不改代码，design D7 写明：技能的草稿只回在对话 / 任务步骤里，不落进报价单（要落进还得走 `save-ai-draft`，那里要能编辑），起草用到的数会计岗本来看得到；接口起草的结果要存成报价单 |
| X6 | 一键投标方案报价那步跳过时，完成通知还写「……报价草稿和邮件草稿已全部完成」 | 改：`bidPackageDoneSummaryZh` 按实际完成的步骤确定性拼接（叫法取模板步骤标题），跳过的单独说「报价草稿因看不到成本已跳过」；四步都做了时与改动前那句逐字相同。隔离库两步流程的通知摘要是「邮件草稿已完成；报价草稿因看不到成本已跳过，可前往 AI 工作台查看」 |
| X7 | 投标准备流程为跳过的那一步仍建审批卡 | 登记「待定」（TASKFLOW 一行；`flow-runner` 不在本 change 范围，Non-Goals 已写不碰）；§9 写明 |
| X8 | Muse 账本行整段替换时 `beforeData.utterance`（用户原话）原样，原话可能带落地价 | 改：一并换成「（已隐藏）」、路径 `beforeData.utterance` 进 `redactedPaths`；规格同步。隔离库两种意图 × 项目管理员 / 组织管理员都换了、搜不到原话里的 12,346；负责人读到原话 |
| X9 | Muse 账本行不管回复带不带落地价都替换，报错回复也带 `costHidden` | 改：只在附件里有值不为空的 `landedCad` / `landedCostCad` / `scenarios` / `breakEvenPriceCad` 时替换；报错回复（`errResponse` 不带附件）、「还没有报价」的建议回复原样、不带 `costHidden`。隔离库用真 `errResponse(…, "PROJECT_NOT_FOUND", "没找到这个项目，或它不属于你的组织。")` 验证 |
| X10 | 整条 `afterData` / `beforeData` 是数组时（路径 `afterData[0]…`）页面标不上「（部分已隐藏）」 | 改：`auditKeyHiddenState` 多一个 `isArray`，`AuditLogDataList` 按数组下标拼路径；补渲染断言 |
| X11 | 规格与 `prod-check.sql` 第 7 段注释「没有组织的老项目」说法不准 | 改：按代码核对后写——`project_get_project_quotes` 只取本组织的项目（`loadOrgProject`），对所有人（含平台超级管理员）都是「项目不存在或不属于当前组织」；`project_bid_quote` 只有平台超级管理员例外（`assertProjectAccessForActor` 对超管直接放行，`runStaticSkill` 不拦没有组织的项目）。规格、`prod-check.sql`、§1 同步 |
| X12 | 键名之外（字符串值、JSON 字符串、COGS / purchasePrice）藏不住 | 不改：已知局限，design D11、§9 已写 |

## 9. 没验证到的

- 生产影响面：近 90 天由非负责人建的旧报价单、带成本价的行、`orgId` 不为空的报价、审计里带 `sourceCost` 的行、旧报价单里的内部行、没有组织的老项目——要有生产只读权限的人跑 `docs/acceptance/fix-26/prod-check.sql`。旧路由不写审计，「谁改过」查不到，只能按创建人看。
- 浏览器里实际点一遍：界面都是 `renderToStaticMarkup` 静态渲染断言加源码断言，没有起页面截图；保存 / AI / 新建遇到 403 时那句话的显示只测了文案函数与接线，没有点按钮；导出的 Excel 只测了内容（`buildQuoteExcelContent`），没有打开真实 `.xlsx`。
- 保存被拒的触发场景：编辑器只对能编辑的人显示保存按钮，所以保存 403 只在打开页面后权限被调整、或授权查询临时出错（按兜底收紧到只剩负责人与平台超级管理员）时出现；这时页面写接口给的原因（「没有改动：暂时无法确认你的查看权限，请稍后刷新。」一类），填的内容留在页面上。
- 一键投标方案面板「保存为报价单」（`src/components/agent-tasks/ai-bid-package.tsx`）：FIX-21 起不是平台管理员的人看到的步骤 `data` 是空对象，草稿拿不到，按钮恒灰——这个入口对他们从来不能用（既有，不是本 change 引起的；上一版报告写成「403 时静默」，不对，已改正），已登记「待定」。
- 有财务查看权的人在问青砚里拿到的利润率留在他自己的会话与智能体运行记录里，那些记录之后还有谁能读，没核实（design Risks 已列）。另外没核实：企业微信 @青砚 在群 thread 里的回复的可见范围；平台超级管理员诊断运行写进项目会话的回复；数字员工技能（如「投标废标风险检查」）里 `project_get_project_quotes` 的执行身份与输出给谁看；`src/lib/sunny-process/autogen.ts` 直写审计（4 处）里 spec 内容有没有成本类数字。
- 审计读取侧只认键名：自由文本、JSON 字符串值、整条是字符串的 `afterData`、不含词表词的键名（`cogs`、`purchasePrice`、中文键）不裁剪；直写 `auditLog.create` 的 13 处守卫只核对位置、看不到键；嵌套里判不出的标量值（如 `status: input.to`）不进名单；往既有的传变量调用里多塞键（G11）静态扫描看不到。这些靠读取侧按键名兜底、守卫在写入处逼着决定。
- 问青砚 `project_bid_quote` 对没有组织的老项目从此除平台超级管理员外都是「项目不存在或不属于当前组织」（`project_get_project_quotes` 本来就对谁都是这句）；生产里还有多少没有组织的老项目有旧报价单，见 `prod-check.sql` 第 7 段。
- **投标准备流程为跳过的报价那一步仍建审批卡**（挑错交叉验证 X7）：模板 `src/lib/agent/templates/bid-preparation.ts` 的「生成报价草稿」一步 `requiresApproval: true`，`src/lib/agent-core/skills/flow-runner.ts` 不看输出就建卡。合并后没有财务查看权的人跑这个流程，报价那步跳过（什么都没做），任务发起人还会收到一张「步骤「生成报价草稿」需要人工确认」的卡、预览是 `{ skipped: true, costHidden: true }`，批了才往下走——多批一张什么都没做的卡。`flow-runner` 不在本 change 范围，已登记「待定」。
- 审计详情的裁剪范围（X2）：不带项目、又不在项目财务名单里的审计行（销售报价折扣设置、营销经济模型等设置类）对组织管理员照旧原样——这是有意的（本 change 只管项目报价的成本）；以后有别的不带项目、却记项目成本的写入方，要把它的目标类型加进 `AUDIT_FINANCE_TARGET_TYPES`（守卫测试只核对名单里已有的四个与源码常量一致，不会替新写入方自动加）。
- 交叉验证变异 M11（项目成员关系不在用时仍按项目角色算能不能编辑，`src/lib/quote/legacy-access.ts`）没有测试抓住；代码只认 active 的成员关系，不在 X 清单里，本轮没补。

## 10. 回退办法

回退本 change 的合并提交即可（一个 PR，只改代码、测试与文档，不改库、不迁移数据；已存的成本、利润率、审计行都还在库里）。回退后旧报价单的成本与利润率重新对项目读者可见、写权限回到项目读权限、引擎报价重新出现在旧列表、另起新版的审计重新记 `sourceCost` / `sourceMargin`、一键投标方案里看不到成本的人的报价草稿重新调模型。

## 11. 合并后要人做的事

- 有生产只读权限的人整段跑 `docs/acceptance/fix-26/prod-check.sql`（只读事务，最后 `ROLLBACK`；只出计数、组织名、项目名与 id，不出报价单标题与内容），结果贴回本节：第 1 段为 0 说明生产里还没用过报价引擎 / 新报价页；第 2 段的名单是合并当天不能再改旧报价单的人所在的项目；第 5 段不为 0 时由负责人逐份看那几份报价单的内部行；第 6 段的项目先按 `docs/acceptance/chain-2e/prod-check.sql` 补负责人；第 7 段是没有组织的老项目。
- 把下面这段转给投标同事：

  > 今天起，旧报价单（「报价管理」里的报价单）和报价页一样：内部成本、成本价和利润率只给项目负责人和有全企业「查看项目结算」权限的人看；新建、修改、确认、删除报价单和用 AI 起草，只有项目负责人（或有财务权限且项目角色能改成本的人）能做，其他人打开是只读的，顶部会写为什么、找谁。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。一键投标方案里你看不到成本时，「报价草稿」那步会写「跳过」，后面的步骤照常做。新版报价不再出现在旧报价单列表里，到报价区看。导出给客户用「导出客户报价单（PDF）」；有财务权限的人导出的 Excel 是内部成本表，不要发给客户。

- ~~CHAIN-2e 合并后：本分支变基 / 合入 main，重跑 §5、§6。~~ 已做（CHAIN-2e #556 2026-11-30 合并后合入 main、base 改为 main，门禁见 §6「合并前最后一轮」）。
- 通知 BIDPAGE 会话（已于 2026-11-30 合并后发出）：BIDPAGE-8 改 `src/components/quote/project-quote-section.tsx` 时保留 `ProjectQuoteSectionView` 里「不能编辑（或还不知道能力）时不出新建报价、写那句话、读取失败写原因」的判断；本 change 在 `src/lib/quote-engine/service.ts` 只动了 `reviseQuote` 末尾那条审计（与一行注释），已合入 BIDPAGE-6 的 `transitionQuote`。
- FIX-26b：Lucas 2026-11-29 答 GATE ①「保持现状」——不做（TASKFLOW FIX-26b 行 `[x] 不做`）。

## 12. 与四件套的出入

（四件套已同步改，design 末尾两节「实施记录」逐条写明。）

- 新增服务端文件 `src/lib/quote/legacy-access.ts`（proposal Impact 已补）：`finance-view.ts` 要保持纯模块（D9），判定入口只好另放；规则仍只有 CHAIN-2e 一份。
- 审计详情只在真有值被置空时带 `costHidden` / `redactedPaths` / `costHiddenHint`（规格已改写）：没有命中的记录对没有财务查看权的人形状不变。
- 审计场景里「持组织范围 `project.finance.read` 的成员」改为「持组织范围 `project.finance.read` 的组织管理员」并加平台超级管理员（规格已改）：审计详情原有权限只放行组织管理员与该项目 `project_admin`。
- 守卫测试「像钱的键」按拆词判（design 已写）；本轮按审查递归进数组与条件表达式、把嵌套里可能是对象的变量 / 调用、计算键、别名调用计入名单，词表扩 gm / gp / expense / spend，读取侧同步（编号与时间键除外）。
- 问青砚 `project_bid_quote` 对没有组织的老项目从此拒绝；`project_get_project_quotes` 照旧列出报价引擎的报价、只置空利润率（D7 没要求过滤）；两条都写进了规格正文。
- 多维审查后改了三处既定说法：技能起草由「失败」改「跳过、后续照跑」（D7、规格）；409 文案与按钮改与新报价页一致（D3、规格）；编辑器「AI 深度审查」由按能编辑改按财务查看权（D8、规格）。规格从 14 条要求 / 17 个场景变成 17 条 / 21 个。
- 编辑器对不能编辑的人多收的几处（不自动请求模板推荐、模板与检查项按钮不可点、空报价单与空表不提示 AI 生成 / 手动添加）、Excel 文件名与第二张表、版本历史抽屉文字，都已写进 design 与规格。
- TASKFLOW：main 上已有独立的 `| FIX-26 |` 一行，所以「FIX-21 后续 8」那一行的 ID 改成「并入 FIX-26」（tasks 6.1 原写改成 FIX-26，会出两行 FIX-26），`| FIX-26 |` 行更新状态（PR #588，Draft，base 为 CHAIN-2e 分支）；按审查另登记四行「待定」；Muse compare / price_scenario 那一行的审计部分注明已由本 change 处理（design 实施记录已写）。
- 改了 FIX-21 的隔离库测试 `src/lib/projects/__tests__/intel-bidpackage-access-db.isolated.test.ts`（proposal Impact「测试」一行已补）：报价草稿那条改由项目负责人执行、另加没有财务查看权的人执行两步流程与岗位预览执行报价审查两条。
- 行号：`src/lib/quote-engine/service.ts` 另起新版那条审计在本分支是第 375 行（合入 BIDPAGE-6 后偏移，上面一行注释），四件套写的是核对时的第 351 行。
- 挑错交叉验证这一轮（四件套已同步改）：审计详情的裁剪范围从「一律」收回到带项目的行与项目财务名单里的行（规格、design D11、proposal 写明；规格加两个场景「不带项目的审计按名单判」「授权查询出错」，从 21 个场景变成 23 个，17 条要求不变）；审计接口的实现搬到新文件 `src/lib/audit/detail-response.ts`（路由只转调，授权判定可注入）；一键投标方案 `run-step` 路由多改一处完成通知的摘要（proposal Impact 已补）；Muse 账本行多换用户原话、只在回复带落地价时替换（规格、design 同步）；X1 / X11 两处说法按代码写准；X4 旧说法跟上修订。
- 改动前失败条数的做法：新测试先在改动前的源文件上跑（不连库的两个测试按组动态 import 被测模块，缺的模块只让那一组记一条失败）；第一轮在 `7445a6f8` 上跑，多维审查那轮在 `731bc0c5` 的源文件上用当轮最终版测试再跑一遍，挑错交叉验证这轮在 `4a36d284` 的源文件上用本轮最终版测试再跑一遍（都是 `git archive` 出副本、只放进新测试；隔离库测试里新模块 `detail-response.ts` 也按需动态 import，缺了只记一条失败），得到 §5 的数字。
