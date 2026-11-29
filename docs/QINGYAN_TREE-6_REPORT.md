# TREE-6 报告 — 一键送页（`research-page-intake`）

PR：（开 PR 后填）。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-6」、判断点 7（书签小工具加粘贴框，插件以后再说）、「不确定处」第 11 条与验收第 11 条。四件套：`openspec/changes/research-page-intake/`（新能力 `tender/research-intake` 11 条 Requirement；改 `tender/research-tree`、`tender/research-verify`，加 `tender/research-view` 两条）。开关 `TENDER_RESEARCH_TREE_ENABLED` 默认关，**开关关时卡片不出现、补页接口 404、补页页面找不到**。

## 1. 做了什么

- **补页接口**（`src/app/api/projects/[id]/research-tree/intake/route.ts`）：第一步不带条件地校验项目写权限（FIX-21 写法），项目没有组织或开关关 → 404，不是招投标项目 → 409，条款一支与不认识的支 → 400「这一支不收补页」。请求体两种：JSON（粘贴 / 书签小工具带来的：网址必填、标题可空、正文 20 ～ 50 000 字）与表单上传（截图：按文件头只收 PNG / JPG / WebP、≤6 MB、抄录 20 ～ 5 000 字；PDF：按文件头、≤10 MB，用一键分析同一个 unpdf 函数取前 50 页文字层，按「〔第 N 页〕」分页拼成正文，扫描件 400「这份 PDF 没有文字层，请改用截图并抄下要点」）。截图不识别、不交给任何模型，抄录就是正文。同一接口收 `{action: "withdraw", intakeId}`。出错只回固定的中文句（不带原始错误文本），文件不打印任何东西。
- **网址清洗**（D9）：只收 http / https、≤2 048 字、不带用户名密码；去掉 `#` 之后的部分、名字像登录凭证的查询参数（token、session、sid、auth、key、sig、signature、password、pwd、code、jwt、ticket、state 等，大小写、下划线不论，另认 access_token、PHPSESSID、x-amz-signature 这类带着这些字的名字）与路径里的 `;jsessionid=`；公告号常用的 `?id=`、`keyword` 留着。去掉过像凭证的部分记「网址里像登录凭证的部分已去掉」。系统不请求补页的网址。
- **存放与审计**（D1，`intake-store.ts`）：正文写成一个 JSON、原文件另存，都放私有文件存储 `projects/<项目>/research-intake/<补页号>/`；审计一行 `research.page_intake`（提交人名下、targetType `research_project`、targetId 项目号、**不填项目号列**），只有版本、补页号、支、方式、网址、网址清洗过没有、标题、字数、正文 sha256、文件路径、清洗过的原文件名、页数；撤回一行 `research.page_intake_withdraw`。读补页按项目取这两种行再读正文 JSON，读出来的哈希或字数对不上就当不存在。没配私有文件存储 → 503。
- **提交后重算**（D4，`intake.ts`）：先查有没有在查的树（有 → 409「调研树还在查，等这一棵查完再补」，什么都不存）→ 写文件 → 事务里拿**与发起服务同一把项目级咨询锁**（`pg_try_advisory_xact_lock`，键由 `start.ts` 的 `researchStartLockKey` 给），再查一次在查的树与上限、写审计行；锁拿不到（别人正在发起）→ 409「正在开始调研，请稍后再补」，查到在查的树 → 409，超上限 → 400，三种都删掉刚写的文件、不写审计。存好之后在锁外以提交人的身份调发起服务：有树 → 在最新一棵上重新查这一支，没有树 → 建整棵树，发起方式都记 `human_page_intake`（`start.ts` 的 `rerun` 给了这个发起方式就记它，否则照旧 `human_rerun`）；请求号 `page_intake:<补页号>`。锁外这一小段若别人建出一棵树，它是在审计行写好之后建的，它的这一支开跑时会读到这一页（发起服务复用它，返回「已经在查，会用上这一页」）。存好了而发起失败（运行时不让建、额度不够）→ `saved: true, started: false` 与「这一页已收下，但重算没开始：〈原因〉；可以点「重新查」」。撤回同样的锁与顺序，撤回后为那一支重算；文件留着。
- **上限**（D11）：每支 5 页有效补页、每个项目 20 页（撤回的不算）。
- **补页在分支里**（D3，`branch-run.ts`）：授标四支开跑时（含续跑）读本项目给这一支的有效补页，最多 5 页、最新的优先；在查联邦数据与第一次模型请求之前一页一页当成刚读到的页交给模型（`latest.kind = "page"`，网址是补页的网址，没有网址写「人工上传的文件」，正文照样截到 12 000 字、放在不可信块里）。每页占这一支一次模型请求（30 次上限不变），**不占读页次数、不建读页会话、不经读网页层、不进读页缓存**。游标先记一行 `intake_page`（补页号与字数），那一轮的模型请求与决定行带补页号；续跑时有成功决定行的补页不再交，没有的再读文件交一次。补页那一轮只提取事实（模型给的下一步不执行、不记搜索词与网址），之后照常查联邦数据（补页那几轮不算「请求过模型」）与搜索。收下的事实来源 `manual`、带补页号、方式、提交人与提交时间；记录按补页号 + 组成条（不按网址），记录号与同网址的网页记录不同。第二波的一支有有效补页时分叉规则本来不跑也照跑，理由句写「有人工补的页（N 页），这一支照跑；分叉规则本来不跑（…）」。人工补页的网址不算这棵树「读过」。
- **核对**（D5，`verify.ts` / `verify-run.ts`）：来源 `manual` 的记录不重读网址，在那一页补页的正文里用 TREE-4 同一套逐字找值函数回查中标方、合同额、数量（完整的数、名字有边界）；找不到 → 被拒「补页的正文里找不到〈哪一项〉」；撤回了 → 未能核对「这一页补页已经撤回，没法核对」；读不出来 → 未能核对。对得上的与网页记录一样交给核对员那一次模型请求（原文段取自补页正文、放在它自己的不可信块里，只能往下调）。之后网址不是官方来源（含没有网址）→ 新状态「人工提供，未复读」（`manual_unverified`，原因「人工提供（〈提交人〉，〈日期〉），系统没有重读这个网址」）；是官方来源 → 照常走其余规则，可以已核实、进区间。优先级：人工剔除 > 被拒 > 未能核对 > 矛盾 > 公司名待确认 > **人工提供，未复读** > 单一来源 > 口径不明 > 已核实。补页的记录不给别的记录作印证，矛盾照常比。
- **读取接口与卡片**（`view.ts` / `trunk-view.ts` / `research-tree-card.tsx`）：每支一行加 `acceptsIntake` 与 `intakes`（补页号、方式、网址只给 http / https、标题、提交人名字、时间、字数、页数、是否撤回、网址清洗过没有、截图与 PDF 的 `/api/files/...` 原文件地址；不含正文）；证据表每条记录加 `manual`（提交人、时间、方式、是否截图、原文件地址）。能改项目的人在授标四支各看到「我来补一页」（在查时不可点）与每页的「撤回」（先确认）；条款一支写去处；撤回的划掉写「已撤回」；证据表补页记录的原文一格写「人工提供（提交人，日期）」，截图来的另写「截图，人工抄录」与「看原图」。只能看的人看得到列表，没有按钮。
- **补页框**（`research-intake-dialog.tsx`）：粘贴 / 截图 / PDF 三个页签；截图选好后左边原图（浏览器本地预览地址）、右边「抄下图里的要点」并排，抄录不够 20 字「提交」不可点；写明「补进来的内容记为人工提供，系统不会去重读这个网址；不是官方网址的不进建议区间」；书签小工具一个可拖的链接加一句用法。收下 → 关框、卡片写接口给的那一句并立刻重读；没收下 → 框里写原因、内容留着。
- **书签小工具**（D8，`intake-pure.ts` 的 `bookmarkletCode`）：一个 `javascript:` 链接，代码由纯函数按青砚的地址生成；点它 `window.open(<青砚>/research-intake)`（网址不带任何参数），等那个窗口发来「准备好了」、且消息来自它打开的那个窗口与青砚的地址，才用指定了青砚地址的 `postMessage` 交过去 `{type, url, title, text}`（`innerText` 截到 5 万字）。只读 `location.href`、`document.title`、`document.body.innerText`，不读 cookie、存储与表单，不发请求；弹窗被拦时提示一句；10 分钟后不再等。React 19 不渲染 `javascript:` 链接，链接地址在补页框挂载后用 `setAttribute` 设上。
- **补页页面**（`src/app/(main)/research-intake/page.tsx` + `src/components/tender-intel/research-intake-page.tsx`）：要登录；开关对当前组织关着 → `notFound()`；服务端只给项目列表（本组织已分发的招投标项目里自己能改的，最近 50 个，编号与名字）。客户端加载后向打开它的窗口发不带数据的「准备好了」，只收那个窗口发来的第一条形状对的消息（类型、长度、网址只收 http / https 且清洗过），显示网址、标题与正文（可改）；人自己按名字筛、选项目与支，点「提交」才调用补页接口；10 秒没收到 → 「这个网站不让书签小工具带内容过来，请复制正文粘贴」，下面的框照样能手填。页面不读网址参数。
- **路由门**：新页面登记进门表 `/research-intake=`，规则与项目详情相同（`route-project-detail` + 项目成员也放行）；能补哪些项目由页面与接口按项目写权限判。

## 2. 改了哪些文件

- 新增：`src/lib/tender-research-tree/{intake-pure,intake-store,intake}.ts`、`src/app/api/projects/[id]/research-tree/intake/route.ts`、`src/app/(main)/research-intake/page.tsx`、`src/components/tender-intel/{research-intake-dialog,research-intake-page}.tsx`；测试 `src/lib/tender-research-tree/__tests__/{research-intake-pure.test.ts, research-intake-db.isolated.test.ts}`、`src/lib/web-reader/__tests__/tree6-research-intake.test.ts`、`src/components/tender-intel/__tests__/research-intake-dialog.test.tsx`（四个都注册进 `scripts/test-all.sh`，前三个单元测试另进 `scripts/test-ci-unit.sh`）。
- 修改：`src/lib/tender-research-tree/{types,verify,verify-run,verify-prompt,fork-rules,awards,cursor,branch-run,deps,view,trunk-view,start}.ts`、`src/components/tender-intel/research-tree-card.tsx`、`src/lib/navigation/route-gate-core.ts`（门表一条）、`src/lib/web-reader/types.ts`（只在 `HUMAN_RESEARCH_TRIGGERS` 上加注释，不改读页逻辑）。
- 没动：`prisma/**`、`vercel.json`、任务运行时源码、`src/lib/web-reader/**` 的读页逻辑与缓存、`src/app/api/projects/[id]/files/**`、`ProjectDocument`、`tender-understanding/**`、看图调用、`openspec/config.yaml`、`openspec/specs/**`；没加 npm 依赖。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-intake-pure.test.ts` | 四支与中文名与分支定义一致；网址清洗（spec 的会话号例子、`;jsessionid=`、大小写、`#access_token`、普通参数留着、用户名密码与别的协议不收、长度）；三种方式的长度与类型、文件头（HTML / SVG 认不出）、大小；PDF 分页、扫描件、前 50 页、5 万字；补页页面收到的消息与 10 秒等待；书签小工具在 vm 里跑一遍（只读三样、打开的网址没有正文与参数、来源与窗口不对不交、交给指定的青砚地址、没带 cookie / 存储 / HTML、弹窗被拦、5 万字）；「人工提供，未复读」的状态、原因、优先级、官方网址例外、没有网址、被拒写明哪一项、完整的数、补页不作印证（含政府网址的补页）、矛盾照常比；分叉规则有补页照跑；记录按补页号成页、去重键、游标恢复补页那一轮；原文件链接只认文件代理地址；源码扫描（七个文件没有 `console.`、模板里不拼正文与错误、不带原始错误文本、不读网址参数） | 110 |
| `tree6-research-intake.test.ts` | 补页是第一轮模型请求看到的页（不可信块里）、事实与记录来源 manual 带提交人、读页 0 次且没建读页会话没发请求、占一次模型请求、那一轮的下一步不执行、往期同标照样查联邦数据且在补页之后、「补页」游标行只有补页号与字数、游标与交接单没有正文；续跑不再交、中断在请求途中的再交一次、请求失败再交一次；别的支读同一网址走读网页层真读到公开页（拿不到补页正文）；第二波甲有补页照跑；组织调低模型次数时到上限；条款不读补页；开关关零动作；核对员不重读补页网址、「人工提供，未复读」、原文段进不可信块、游标不存正文、读取视图不进区间；政府网址已核实；撤回 / 读不出来未能核对；正文改了被拒 | 37 |
| `research-intake-db.isolated.test.ts` | 只读 403、开关关 404、条款 400、非招投标 409、太短与坏网址 400，都不存；粘贴 → 整棵树（human_page_intake、请求号）、审计行（不填项目号列、字数、哈希、清洗过的网址、只有约定的几项、没有正文里的任何一句）、正文只进私有文件存储；有在查的树提交与撤回都 409 且不存；跑完后读取接口列出补页、记录「人工提供，未复读」、只读的人也看得到列表；截图（抄录太短 400、改了类型的 SVG 400、收下后建重查树 human_page_intake 不是 human_rerun、原图存进去、审计没有抄录、列表有原文件地址、记录标截图）；正文被改过当不存在、按别的项目读不到；扫描件 PDF 400、两页 PDF 分页、审计有页数；第 6 页 400；撤回（不存在 404、别的项目 404、只读 403、撤回审计、重查树、新树不再读撤回的那一页、列表标已撤回、再撤回不再写）；锁被拿着 409 不留东西；发起失败写原因；存文件出错固定句不带正文与原始错误；没配文件存储 503；补页页面的项目列表；整库没有项目文件、通知、待批卡，以项目为目标的审计只有两种；所有响应里都没有正文与抄录 | 62 |
| `research-intake-dialog.test.tsx` | 四支有「我来补一页」、条款写去处、核对没有、在查时不可点、只读没有入口与撤回、开关关卡片不渲染；补页列表（截图看原图与「人工上传的文件」、网址清洗过、撤回的划掉、PDF 页数、每页撤回）；标题里的 `<img onerror>` 与 `javascript:` 网址；证据表的「人工提供（提交人，日期）」「截图，人工抄录」与看原图、坏的原文件地址不当链接；补页框三种方式、截图与抄录并排、抄录为空不能提交、类型不对、PDF 页签、书签小工具与用法、服务端渲染里没有 `javascript:`、没收下的原因、没有内部说法；补页页面 10 秒没收到的提示、在等、收到后的预览与转义、选项目之前不能提交、只能选四支 | 46 |

既有测试照旧全过：`research-tree-pure`（162）、`research-branches-pure`（220）、`research-verify-pure`（102）、`research-trunk-view-pure`（70）、`research-tree-card.test.tsx`（71）、`research-clauses-card.test.tsx`（25）、`tree2-research-branch`（87）、`tree3-research-branches`（63）、`tree4-research-verify`（68）、隔离库 `research-tree-start-db`（25）、`research-branches-db`（15）、`research-verify-db`（33）、`research-trunk-view-db`（69）、`tree2-research-tree-job-db`（40）、`route-gate`（145）、`project-routes-guard`（98）。另跑过：`npm run typecheck`（一次，通过）、改动文件的 `npx eslint`（无报错）、`bash scripts/check-test-registry.sh`（通过）、`bash scripts/test-runtime-architecture.sh`（通过）、`openspec validate research-page-intake --strict`（通过；INFO 提示 `tender/research-verify` 的 MODIFIED 要等 TREE-4 归档后才能归档，proposal 已写归档顺序）。

变异测试（改坏 → 测试变红 → 改回）：网址不去凭证参数、书签小工具不核对来源、人工提供不记未复读、补页给别的记录作印证、补页事实记成 web、补页那几轮算「请求过模型」（联邦数据不查了）、续跑不认补页决定行、第二波有补页不照跑、核对员不在补页正文里核对、补页那一轮执行模型的下一步、有在查的树也收（去掉两处检查）、事务里不认锁、审计行填项目号列、补页后重算记 human_rerun、撤回的照读、每支不设上限、哈希不核对、条款一支也有入口、接口出错把原始错误带出去——19 处都变红。其中「哈希不核对」第一次没红，补了「正文被改过当不存在」的用例后变红；「事务里不认锁」与「把原始错误带出去」是变异前先补了用例（锁被拿着 409）与扫描规则（`String(e)`、`e.message`）。

## 4. 门禁

（全量门禁由主会话在新库上跑，结果补在这里。）

## 5. 多维审查

（开 PR 前由主会话派子 agent 审查，结果补在这里。）

## 6. 对既有测试的修改（逐条）

- `src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`：「发起服务只被……引用」的写死名单加 `src/lib/tender-research-tree/intake.ts`（补页后重算也是人发起，spec `tender/research-tree`「发起服务的引用方」）；另加一条「补页的文件只被补页接口引用」（按导出名 `submitResearchIntake` / `withdrawResearchIntake` 与导入路径认）。
- `src/lib/navigation/__tests__/route-gate.test.ts`：页面快照加一行 `["/research-intake", "/research-intake= route-project-detail +项目成员"]`，(main) 页面数 167 → 168。

## 7. 偏离与需要定的地方

- **路由门**：design 没写新页面要进路由门的门表（门表之外 fail-closed，不登记就打不开）。实现者按「随项目详情放行」登记（与 `/projects/*` 同一条规则），改了 `route-gate-core.ts` 与它的快照测试。`openspec/specs/navigation/route-gate` 的「其余无侧栏入口的页面随相关入口放行」没有跟着改，**需要在本 change 加一份 `navigation/route-gate` 的 MODIFIED delta**（实现者没写，留给审核定）。
- **条款一支的去处那一句**：spec 写「条款员只读本项目的招标文件；补遗请上传到项目文件」，但 TREE-5 的卡片测试「没有内部说法」禁止界面出现「条款员」，实现写成「条款这一支只读本项目的招标文件；补遗请上传到项目文件」。**spec delta 的引文要跟着改**（实现者没改四件套）。
- **proposal 的影响清单之外动了的文件**：`cursor.ts`（游标恢复补页那一轮与 manual 事实、新游标类型 `intake_page`）、`verify-prompt.ts`（补页的记录也交给核对员那一次请求）、`route-gate-core.ts`（见上）。
- **审计行多两项**：`v`（版本，D1 有）与 `urlCleaned`（布尔，补页列表要写「网址里像登录凭证的部分已去掉」）；都不是正文。
- **补页那一轮模型给的下一步不执行**：D3 没写；这样补页一律排在联邦数据与第一次正常的模型请求之前，续跑也简单。代价：那一轮模型想要的搜索要等下一轮再提。
- **核对的字段**：spec 写中标方、合同额、数量（D5 正文多列了采购方、年份）；按 spec 与 TREE-4 同一个函数，只核这三项。「人工提供，未复读」的原因里不再另写「只在一个非官方网站上读到」。
- **每个项目 20 页**：四支 × 5 页正好 20，项目上限永远先撞上每支上限，「这个项目最多补 20 页」实际不会出现（保留检查）。
- 撤回过的再撤回一次：返回 200、`changed: false`、不再写、不重算（spec 没写）。撤回时文件留着。
- 读取视图的 `manual` 写成可选（旧的调用方与测试没有这一项）。

## 8. 没验证到的地方

- 浏览器里的行为都没跑过（只做了服务端静态渲染、vm 里跑书签小工具代码、隔离库接口测试）：真实浏览器里拖进书签栏、在外站点它、`window.open` 与 `postMessage`、登录跳转之后再发「准备好了」、截图本地预览、补页框的上传（**未核实**）。对方页面设了 `Cross-Origin-Opener-Policy` 或严格 CSP 时用不了，D8 已写退路（复制粘贴）。
- Vercel 上函数请求体的平台上限（约 4.5 MB）可能在到达接口之前就拒掉较大的截图（≤6 MB）与 PDF（≤10 MB），与既有的项目文件上传同一处境（**未核实**）。
- 预发与生产是否都配了 `BLOB_PRIVATE_READ_WRITE_TOKEN`（没配 → 503）（**未核实**）。原图经 `/api/files/projects/<项目>/…` 读走既有的项目读权限规则，测试只核对了地址的形状，没经代理真读一次。
- 构造的 PDF 让解析很慢、很占内存的风险与招标文件上传相同（D7）。
- 补页页面（服务端组件）的登录跳转与开关关 `notFound()` 没有自动化测试；项目列表与当前组织的两个函数在隔离库测试里测了。路由门只有快照测试，没经代理端到端跑。
- 「补页后重算算人发起」是 config 例外二里写明的「实现者解释，待 Evan 确认」那一条。

## 9. 回退办法

revert 本 PR（无迁移）：接口、页面、卡片入口、分支读补页、核对的新状态一起去掉；已写的审计行与私有文件存储里的补页文件留着无害（没有代码再读它们），需要时按 `projects/<项目>/research-intake/` 前缀删。若某环境已打开开关，先关开关再 revert。
