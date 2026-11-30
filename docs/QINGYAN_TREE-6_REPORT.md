# TREE-6 报告 — 一键送页（`research-page-intake`）

PR：[LucasJ880/-#617](https://github.com/LucasJ880/-/pull/617)，2026-11-30 合并（合并提交 `385da89c`，PR 头 `b14bf736`）；四件套已归档到 `openspec/changes/archive/2026-11-30-research-page-intake/`，规格进 `openspec/specs/tender/research-intake/spec.md`（新）与 `research-tree`、`research-verify`、`research-view`、`navigation/route-gate`。任务书：`docs/QINGYAN_TREE_RESEARCH_TREE_TASKBRIEF.md`「TREE-6」、判断点 7（书签小工具加粘贴框，插件以后再说）、「不确定处」第 11 条与验收第 11 条。四件套：`openspec/changes/research-page-intake/`（新能力 `tender/research-intake` 15 条 Requirement；`tender/research-tree` 改 2 条、加 1 条；`tender/research-verify` 改 1 条、加 2 条；`tender/research-view` 加 3 条；`navigation/route-gate` 加 1 条）。开关 `TENDER_RESEARCH_TREE_ENABLED` 默认关，**开关关时卡片不出现、补页接口 404、补页页面找不到**。

## 1. 做了什么

- **补页接口**（`src/app/api/projects/[id]/research-tree/intake/route.ts`）：第一步不带条件地校验项目写权限（FIX-21 写法），项目没有组织或开关关 → 404，不是招投标项目 → 409，条款一支与不认识的支 → 400「这一支不收补页」。请求体两种且只收这两种（别的 415）：`application/json`（粘贴 / 书签小工具带来的：网址必填、标题可空、正文 20 ～ 50 000 字）与 `multipart/form-data`（截图：按文件头只收 PNG / JPG / WebP、≤4 MB、抄录 20 ～ 5 000 字；PDF：按文件头、≤4 MB，用既有 unpdf 的 `getDocumentProxy` 一页一页只取前 50 页文字层，按「〔第 N 页〕」分页拼成正文，扫描件 400「这份 PDF 没有文字层，请改用截图并抄下要点」）。同源检查主路径看浏览器给的 `Sec-Fetch-Site`（只放行 same-origin 与 none，same-site、cross-site 403）；没有这个头时才比 `Origin` 与请求主机（`x-forwarded-host` 优先，再看 `host`），对不上 403；都没有时放行。没配文件存储 503、有在查的树 409、超上限 400 在读文件与解析 PDF 之前判。截图不识别、不交给任何模型，抄录就是正文。同一接口收 `{action: "withdraw", intakeId}`。出错只回固定的中文句（不带原始错误文本），文件不打印任何东西。
- **网址清洗**（D9）：只收 http / https、≤2 048 字、不带用户名密码；去掉 `#` 之后的部分、名字像登录凭证的查询参数（token、session、sid、auth、key、sig、signature、password、pwd、code、jwt、ticket、state 等，大小写、下划线不论，另认 access_token、PHPSESSID、x-amz-signature 这类带着这些字的名字）与路径里的 `;jsessionid=`；账号一类（login、user、username、email、account）与组合凭证名（authorization、auth_code、access_code、otp_code、sso_ticket、hmac、_csrf、xsrf、bearer、saml…，不加 code 片段）也去掉；路径先解码再去掉 `;jsessionid=`（`%3Bjsessionid%3D` 也认）与 ASP.NET 的 `/(S(…))/`；公告号常用的 `?id=`、`keyword` 留着。去掉过像凭证的部分记「网址里像登录凭证的部分已去掉」。系统不因补页去请求这个网址（不进本支可读名单、核对员不重读）；别的支经搜索独立找到同一网址时照读网页层的规则。
- **存放与审计**（D1，`intake-store.ts`）：正文写成一个 JSON，放私有文件存储 `research-intake-text/<项目>/<补页号>/`（`/api/files` 不认这个开头）；原文件另存在 `projects/<项目>/research-intake/<补页号>/`（「看原图」/「看原文件」经 `/api/files`，项目读权限）；审计一行 `research.page_intake`（提交人名下、targetType `research_project`、targetId 项目号、**不填项目号列**），只有版本、补页号、支、方式、网址、网址清洗过没有、标题、字数、正文 sha256、文件路径、清洗过的原文件名、页数；撤回一行 `research.page_intake_withdraw`，并删掉这一页的正文与原文件。读补页按项目取这两种行再读正文 JSON，读出来的哈希或字数对不上就当不存在。没配私有文件存储 → 503。
- **提交后重算**（D4，`intake.ts`）：先查有没有在查的树（有 → 409「调研树还在查，等这一棵查完再补」，什么都不存）→ 写文件 → 事务里拿**与发起服务同一把项目级咨询锁**（`pg_try_advisory_xact_lock`，键由 `start.ts` 的 `researchStartLockKey` 给），再查一次在查的树与上限、写审计行；锁拿不到（别人正在发起）→ 409「正在开始调研，请稍后再补」，查到在查的树 → 409，超上限 → 400，三种都删掉刚写的文件、不写审计。存好之后在锁外以提交人的身份调发起服务：有树 → 在最新一棵上重新查这一支，没有树 → 建整棵树，发起方式都记 `human_page_intake`（`start.ts` 的 `rerun` 给了这个发起方式就记它，否则照旧 `human_rerun`）；请求号 `page_intake:<补页号>`。锁外这一小段若别人建出一棵树、发起服务复用了它，看那一棵的计划：这一支在计划里、还没查完 →「这一页已收下；调研树已经在查，会用上这一页」；否则 →「这一页已收下，但调研树正在查别的支，这次没用上；查完后点「重新查」」。存好了而发起失败（运行时不让建、额度不够）→ `saved: true, started: false` 与「这一页已收下，但重算没开始：〈原因〉；可以点「重新查」」；正好有人在发起（BUSY）→「这一页已收下，但正好有人在开始调研，这次没排上；查完后点「重新查」」。撤回同样的锁与顺序、删掉这一页的文件；项目已有调研树才为那一支重算，没有树只记审计（回「已撤回这一页」）。
- **上限**（D11）：每支 5 页有效补页、每个项目 20 页（撤回的不算）。
- **补页在分支里**（D3，`branch-run.ts`）：授标四支开跑时（含续跑）读本项目给这一支的有效补页，最多 5 页、最新的优先；在查联邦数据与第一次模型请求之前一页一页当成刚读到的页交给模型（`latest.kind = "page"`，网址是补页的网址，没有网址写「人工上传的文件」，正文照样截到 12 000 字、放在不可信块里）。每页占这一支一次模型请求（30 次上限不变），**不占读页次数、不建读页会话、不经读网页层、不进读页缓存**。游标先记一行 `intake_page`（补页号与字数），那一轮的模型请求与决定行带补页号；续跑时有成功决定行的补页不再交，没有的再读文件交一次。补页那一轮只提取事实（模型给的下一步不执行、不记搜索词与网址），之后照常查联邦数据（补页那几轮不算「请求过模型」）与搜索。收下的事实来源 `manual`、带补页号、方式、提交人与提交时间；记录按补页号 + 组成条（不按网址），记录号与同网址的网页记录不同。第二波的一支有有效补页时本来不跑也照跑，理由句「有人工补的页（N 页），这一支照跑（本来不用查：…）」；页数按审计索引里的有效页数（不看正文读不读得出：续跑时某页偶尔读不出来，跑不跑不变）。续跑恢复时补页那一轮的决定行不清掉之前留下的待执行决定。分支提示的不可信块标记带每次请求的随机串（`research-branch/v3`）。人工补页的网址不算这棵树「读过」。
- **核对**（D5，`verify.ts` / `verify-run.ts`）：来源 `manual` 的记录不重读网址，在那一页补页的正文里用 TREE-4 同一套逐字找值函数回查中标方、合同额、数量（完整的数、名字有边界）；找不到 → 被拒「补页的正文里找不到〈哪一项〉」；撤回了 → 未能核对「这一页补页已经撤回，没法核对」；读不出来 → 未能核对。对得上的与网页记录一样交给核对员那一次模型请求（原文段取自补页正文、放在它自己的不可信块里，项头注明「人工补页的原文，系统没有重读」，有补页的项时用 `research-verify-prompt/v3`、没有的仍是 v2；只能往下调）。之后**截图来的一律**「人工提供，未复读」（`manual_unverified`，不看网址，原因「截图，人工抄录，需对照原图确认」）；别的方式网址不是官方来源（含没有网址）→「人工提供，未复读」（原因「系统没有重读这个网址，不进建议区间」，提交人与日期只在证据表原文一格）；是官方来源 → 照常走其余规则，可以已核实、进区间。优先级：人工剔除 > 被拒 > 未能核对 > 矛盾 > 公司名待确认 > **人工提供，未复读** > 单一来源 > 口径不明 > 已核实。补页的记录不给别的记录作印证，矛盾照常比。
- **读取接口与卡片**（`view.ts` / `trunk-view.ts` / `research-tree-card.tsx`）：每支一行加 `acceptsIntake` 与 `intakes`（补页号、方式、网址只给 http / https、标题、提交人名字、时间、字数、页数、是否撤回、网址清洗过没有、截图与 PDF 的 `/api/files/...` 原文件地址；不含正文）；证据表每条记录加 `manual`（提交人、时间、方式、是否截图、原文件地址）。能改项目的人在授标四支各看到「我来补一页」与「已补 N / 5 页」（在查时不可点）与每页的「撤回」（先确认，在查时不可点并写「查完才能撤回」）；被挡那一句下面提示可以自己打开那一页再补；超过 12 000 字的写「只看前 12 000 字」；条款一支写去处（「…补遗请上传到项目文件，上传后点「重新查」」）；卡片副标题与只读提示写到补页；撤回的划掉写「已撤回」；证据表补页记录的原文一格写「人工提供（提交人，日期）」，截图来的另写「截图，人工抄录」与「看原图」。只能看的人看得到列表，没有按钮。
- **补页框**（`research-intake-dialog.tsx`）：粘贴 / 截图 / PDF 三个页签（Esc 关掉）；截图选了文件就显示（不看浏览器给的类型），左边原图（本地预览、点图在新窗口看大图、图区能滚动、截图页签框放宽）、右边「抄下图里的要点」并排，抄录不够 20 字「提交」不可点；粘贴框写「超过 12 000 字时只看前 12 000 字」；写明「补进来的内容记为人工提供，系统不会去重读这个网址；不是官方网址的不进建议区间」；书签小工具一个可拖的链接与用法（按住拖、要在电脑浏览器上用、Ctrl+Shift+B、不读你在那个网站的登录信息；在青砚里点它提示「不要点它，按住拖到书签栏」）。收下 → 关框、卡片写接口给的那一句并立刻重读；没收下 → 框里写原因、内容留着。
- **书签小工具**（D8，`intake-pure.ts` 的 `bookmarkletCode`）：一个 `javascript:` 链接，代码由纯函数按青砚的地址生成；点它 `window.open(<青砚>/research-intake)`（网址不带任何参数），等那个窗口发来「准备好了」、且消息来自它打开的那个窗口与青砚的地址，才用指定了青砚地址的 `postMessage` 交过去 `{type, url, title, text}`（`innerText` 截到 5 万字），交完立刻摘掉监听（只交一次）。只读 `location.href`、`document.title`、`document.body.innerText`，不读 cookie、存储与表单，不发请求；弹窗被拦时提示一句；10 分钟后不再等。React 19 不渲染 `javascript:` 链接，链接地址在补页框挂载后用 `setAttribute` 设上。
- **补页页面**（`src/app/(main)/research-intake/page.tsx` + `src/components/tender-intel/research-intake-page.tsx`）：判定在 `intake-store` 的 `decideIntakePage`（先判总开关，关着不读用户与成员；再读用户；当前组织没开 → `notFound()`），服务端只给项目列表（本组织已分发的招投标项目里自己能改的，最近 50 个，编号与名字）。客户端先显示「接收书签小工具带来的内容」按钮，人点了才向打开它的窗口发不带数据的「准备好了」、才听消息；只收那个窗口发来的第一条，用 `acceptIntakeMessage(origin, data)` 校验（类型、长度；**网址只认浏览器给的来源**：`origin` 是 "null" 或消息里网址的来源与它不一样 → 丢掉网址、保留正文，提示「网址与这一页的来源对不上，请自己填」）；「收到了」那句写来源主机。人自己按名字筛、选项目与支，点「提交」才调用补页接口；收下后按钮变「已提交」不可点、成功句绿色、给去情报页签（`?tab=intel`）的链接与「可以关掉这个窗口了」。opener 为空与点了 10 秒没收到同一句「没收到书签小工具带来的内容（有的网站不让带）。可以回到那一页再点一次「送页到青砚」，或复制正文粘贴到下面」。页面不读网址参数。
- **路由门**：新页面登记进门表 `/research-intake=`，规则与项目详情相同（`route-project-detail` + 项目成员也放行）；能补哪些项目由页面与接口按项目写权限判。

## 2. 改了哪些文件

- 新增：`src/lib/tender-research-tree/{intake-pure,intake-store,intake}.ts`、`src/app/api/projects/[id]/research-tree/intake/route.ts`、`src/app/(main)/research-intake/page.tsx`、`src/components/tender-intel/{research-intake-dialog,research-intake-page}.tsx`；测试 `src/lib/tender-research-tree/__tests__/research-intake-pure.test.ts`、`src/lib/web-reader/__tests__/{tree6-research-intake.test.ts, tree6-research-intake-db.isolated.test.ts}`、`src/components/tender-intel/__tests__/research-intake-dialog.test.tsx`（四个都注册进 `scripts/test-all.sh`，前三个单元测试另进 `scripts/test-ci-unit.sh`）。
- 修改：`src/lib/tender-research-tree/{types,verify,verify-run,verify-prompt,prompt,fork-rules,awards,cursor,branch-run,deps,view,trunk-view,start,flags}.ts`（`prompt.ts` 分支提示 v3、`verify-prompt.ts` 核对员提示 v3、`flags.ts` 加 `isResearchTreeSwitchOn`）、`src/components/tender-intel/research-tree-card.tsx`、`src/lib/navigation/route-gate-core.ts`（门表一条）、`src/lib/web-reader/types.ts`（只在 `HUMAN_RESEARCH_TRIGGERS` 上加注释，不改读页逻辑）。
- 没动：`prisma/**`、`vercel.json`、任务运行时源码、`src/lib/web-reader/**` 的读页逻辑与缓存、`src/app/api/projects/[id]/files/**`、`ProjectDocument`、`tender-understanding/**`、看图调用、`openspec/config.yaml`、`openspec/specs/**`；没加 npm 依赖。

## 3. 测试

| 文件 | 内容 | 条数 |
|---|---|---|
| `research-intake-pure.test.ts` | 四支与中文名与分支定义一致；网址清洗（spec 的会话号例子、`;jsessionid=`、大小写、`#access_token`、普通参数留着、用户名密码与别的协议不收、长度）；三种方式的长度与类型、文件头（HTML / SVG 认不出）、大小；PDF 分页、扫描件、前 50 页、5 万字；补页页面收到的消息与 10 秒等待；书签小工具在 vm 里跑一遍（只读三样、打开的网址没有正文与参数、来源与窗口不对不交、交给指定的青砚地址、没带 cookie / 存储 / HTML、弹窗被拦、5 万字）；「人工提供，未复读」的状态、原因、优先级、官方网址例外、没有网址、被拒写明哪一项、完整的数、补页不作印证（含政府网址的补页）、矛盾照常比；分叉规则有补页照跑；记录按补页号成页、去重键、游标恢复补页那一轮；原文件链接只认文件代理地址；源码扫描（七个文件没有 `console.`、模板里不拼正文与错误、不带原始错误文本、不读网址参数）。审查后加：ASP.NET 会话号、解码后的 jsessionid、账号参数、组合凭证名；`acceptIntakeMessage`（来源一致留网址、对不上与 "null" 丢网址留正文、差 www. 也算对不上、形状不对整条不收）；补页页面先点接收；书签小工具交完摘监听、点两次各交各的；截图配政府网址仍未复读、原因句不带提交人；核对员项头注明补页；补页那一轮不清待执行决定；同源检查与请求体类型；「只看前 12 000 字」与上限一致；同源检查五种情形（有头 same-origin 放行且不看代理头 / none 放行 / same-site 挡 / cross-site 挡 / 没头按 Origin 与 x-forwarded-host 优先 / 都没有放行）；空正文写「请粘贴页面文字」、没选文件按页签写、项目上限与找不到的句子 ；变基到 TREE-5 定稿后加：补页记录的剔除指纹（同一规则、写法不同也相同、与同网址同内容的网页记录相同、截图没网址照算、核对项与记录同一键、跨树剔除、研究库的剔除判定、没有金额数量中标方的照记录号）、补页触发的重查树停在中途整组退回；补页列表的「还没用上」（停下 / 没赶上 / 开始前存的 / 开始后存却读到了 / 在查与撤回不标 / 没有显示的结果）；挑错交叉验证后加：撤回了的补页读取时记未能核对、移出区间（核对完成的与没核对到的两路）、同一页连点两次书签交第二次的内容（上一次的 10 分钟不摘这一次的）、核对员系统提示只在有补页的项时多那一句（没有的 v2、有的 v3）、正文路径不在文件代理认的前缀里、截图与 PDF 都最多 4 MB 与写明怎么办 | 170 |
| `tree6-research-intake.test.ts` | 补页是第一轮模型请求看到的页（不可信块里）、事实与记录来源 manual 带提交人、读页 0 次且没建读页会话没发请求、占一次模型请求、那一轮的下一步不执行、往期同标照样查联邦数据且在补页之后、「补页」游标行只有补页号与字数、游标与交接单没有正文；续跑不再交、中断在请求途中的再交一次、请求失败再交一次；别的支读同一网址走读网页层真读到公开页（拿不到补页正文）；第二波甲有补页照跑；组织调低模型次数时到上限；条款不读补页；开关关零动作；核对员不重读补页网址、「人工提供，未复读」、原文段进不可信块、游标不存正文、读取视图不进区间；政府网址已核实；撤回 / 读不出来未能核对；正文改了被拒。审查后加：续跑时正文读不出来照跑（按有效页数）、事实不丢；截图配政府网址「人工提供，未复读」；挑错交叉验证后加：上游只有来自撤回了的补页的记录时第二波照跑 | 40 |
| `tree6-research-intake-db.isolated.test.ts` | 只读 403、开关关 404、条款 400、非招投标 409、太短与坏网址 400，都不存；粘贴 → 整棵树（human_page_intake、请求号）、审计行（不填项目号列、字数、哈希、清洗过的网址、只有约定的几项、没有正文里的任何一句）、正文只进私有文件存储；有在查的树提交与撤回都 409 且不存；跑完后读取接口列出补页、记录「人工提供，未复读」、只读的人也看得到列表；截图（抄录太短 400、改了类型的 SVG 400、收下后建重查树 human_page_intake 不是 human_rerun、原图存进去、审计没有抄录、列表有原文件地址、记录标截图）；正文被改过当不存在、按别的项目读不到；扫描件 PDF 400、两页 PDF 分页、审计有页数；第 6 页 400；撤回（不存在 404、别的项目 404、只读 403、撤回审计、重查树、新树不再读撤回的那一页、列表标已撤回、再撤回不再写）；锁被拿着 409 不留东西；发起失败写原因；存文件出错固定句不带正文与原始错误；没配文件存储 503；补页页面的项目列表；整库没有项目文件、通知、待批卡，以项目为目标的审计只有两种；所有响应里都没有正文与抄录。审查后加：开关三种关法下粘贴 / 截图 / PDF / 撤回都 404 不建 Job；415 与同源 403；有在查的树时上传 PDF 先 409 不解析；树干结论（情报室）随补页与撤回变化；PDF →（政府网址）已核实端到端；PDF 只取前 50 页；撤回删正文、撤回的截图不给原图；没有树时撤回不建树；复用查别的支的树时照实说没用上；补页页面判定三种关法 not_found 且没查项目（前两种没读用户）；整库快照只多审计行与运行时 Job 表（AgentRun*、AgentSession、CapabilityQuotaReservation） ；变基到 TREE-5 定稿后加：补页后的重查树停在中途（整组退回时这一支照列补页、证据表显示上一次的补页记录与原图地址）、停下后剔除页面上那条补页记录（记下指纹）、再重查后另一页补页抄来的同样内容按指纹跨树剔除、研究库的剔除判定也认；「还没用上」：停在中途时刚补那页标、上一次用上的与撤回的不标、再重查跑完不标、复用了查别的支的树查完后标「点重新查」；挑错交叉验证后加：三页政府网址补页（区间 21.00–25.00）撤回一页后重算被停 / 后台跑不了 Job 没发起成，那一页的记录未能核对、不出区间、研究库撤回名单有它；分块上传（没有 content-length）超上限 413 读到上限就停、不存，JSON 同样，声明超长不读；开关关三种关法分块上传的请求体一块都没拉；正文路径与经 /api/files 取正文 404；复核后加：注入补页审计索引读取失败——有补页记录的项目核对视图整个兜底、不出区间，补页列表为空、每支一行照样显示，没有补页记录的项目不受连累 | 118 |
| `research-intake-dialog.test.tsx` | 四支有「我来补一页」、条款写去处、核对没有、在查时不可点、只读没有入口与撤回、开关关卡片不渲染；补页列表（截图看原图与「人工上传的文件」、网址清洗过、撤回的划掉、PDF 页数、每页撤回）；标题里的 `<img onerror>` 与 `javascript:` 网址；证据表的「人工提供（提交人，日期）」「截图，人工抄录」与看原图、坏的原文件地址不当链接；补页框三种方式、截图与抄录并排、抄录为空不能提交、类型不对、PDF 页签、书签小工具与用法、服务端渲染里没有 `javascript:`、没收下的原因、没有内部说法；补页页面 10 秒没收到的提示、在等、收到后的预览与转义、选项目之前不能提交、只能选四支。审查后加：已补 N / 5 页、条款去处补「上传后点「重新查」」、被挡提示、副标题与只读提示、只看前 12 000 字、在查时撤回写「查完才能撤回」、折行、没给类型也显示抄录框、点图看大图、书签用法与「不要点它」、先点接收、opener 为空同一句、来源主机与对不上、收下后「已提交」与情报页签链接、没有「分叉」；没填网址 / 正文空着 / 太短 / 没选截图或 PDF 各写各的、「提交人不明」、下拉「请选项目」、「本组织里没有你能改的招投标项目」 ；变基后加：补页列表的「还没用上」小标（用上的、撤回的不标） ；挑错交叉验证后加：截图与 PDF 写明最多 4 MB、超了不能提交并写明怎么办 | 67 |

变基到 main（`41eaebc7`，TREE-5 合入后）重跑：`test:ci`（PASS，不带库）、`research-intake-pure`（170）、`tree6-research-intake`（40）、`tree6-research-intake-db`（118，新建的隔离库，gate 锁里跑）、`research-intake-dialog`（67）、`tree5-research-trunk-view-db`（93）、`research-verify-db`（33）、`research-tree-card`（71）、`research-tree-pure`（164）、`audit-detail-redaction`（42）、`route-gate`（145，页面 169）、`web-reader-pure`（168），全过；typecheck（tc 锁里）0、lint:baseline PASS、注册 749 / 66、`openspec validate --strict` 通过。变基没有冲突；适配只有两处测试名单（§6）。

挑错交叉验证（`dd97e67b`）之后重跑：`research-intake-pure`（170）、`tree6-research-intake`（40）、`tree6-research-intake-db`（114，新建的隔离库，gate 锁里跑）、`research-intake-dialog`（67）、`tree5-research-trunk-view-db`（93）、`research-verify-db`（33）、`research-trunk-view-pure`（86）、`research-verify-pure`（102）、`research-tree-card`（71）、`research-tree-pure`（164）、`web-reader-pure`（168）、`route-gate`（145）、`tree2-research-branch`（87）、`tree3-research-branches`（63）、`tree4-research-verify`（68），全过；`npm run typecheck`（tc 锁里一次，通过）、`npm run lint:baseline`（PASS，没有新增 error）、改动文件 eslint（无报错）、`check-test-registry`（通过）、`openspec validate research-page-intake --strict`（通过，INFO 同下）。

变基到 TREE-5 定稿（`3d6cb1fb`）后重跑：`research-intake-pure`（156）、`tree6-research-intake`（39）、`tree6-research-intake-db`（99，隔离库）、`research-intake-dialog`（66）、`research-trunk-view-pure`（86）、`tree5-research-trunk-view-db`（93，隔离库）、`research-verify-pure`（102）、`research-verify-db`（33，隔离库）、`research-tree-card`（71）、`research-tree-pure`（164）、`web-reader-pure`（168）、`route-gate`（145）、`tree2-research-branch`（87）、`tree3-research-branches`（63）、`tree4-research-verify`（68），全过；`npm run typecheck`（flock 里一次，通过）、改动文件 eslint（无报错）、`check-test-registry`（通过）、`test-runtime-architecture`（通过）、`openspec validate research-page-intake --strict`（通过，INFO 同下）。

变基之前的一轮：既有测试照旧全过：`research-tree-pure`（164）、`research-branches-pure`（220）、`research-verify-pure`（102）、`research-trunk-view-pure`（70）、`research-tree-card.test.tsx`（71）、`research-clauses-card.test.tsx`（25）、`tree2-research-branch`（87）、`tree3-research-branches`（63）、`tree4-research-verify`（68）、隔离库 `research-tree-start-db`（25）、`research-branches-db`（15）、`research-verify-db`（33）、`research-trunk-view-db`（69）、`tree2-research-tree-job-db`（40）、`route-gate`（145）、`project-routes-guard`（98）。另跑过：`npm run typecheck`（审查后再跑一次，包在 flock 里，通过）、改动文件的 `npx eslint`（无报错）、`bash scripts/check-test-registry.sh`（通过）、`bash scripts/test-runtime-architecture.sh`（通过）、`openspec validate research-page-intake --strict`（通过；INFO 提示 `tender/research-verify` 的 MODIFIED 要等 TREE-4 归档后才能归档，proposal 已写归档顺序）。

变异测试（改坏 → 测试变红 → 改回）：网址不去凭证参数、书签小工具不核对来源、人工提供不记未复读、补页给别的记录作印证、补页事实记成 web、补页那几轮算「请求过模型」（联邦数据不查了）、续跑不认补页决定行、第二波有补页不照跑、核对员不在补页正文里核对、补页那一轮执行模型的下一步、有在查的树也收（去掉两处检查）、事务里不认锁、审计行填项目号列、补页后重算记 human_rerun、撤回的照读、每支不设上限、哈希不核对、条款一支也有入口、接口出错把原始错误带出去——19 处都变红。其中「哈希不核对」第一次没红，补了「正文被改过当不存在」的用例后变红；「事务里不认锁」与「把原始错误带出去」是变异前先补了用例（锁被拿着 409）与扫描规则（`String(e)`、`e.message`）。

审查后的新规则另做 22 处变异，全部变红：消息网址不比来源、书签小工具交完不摘监听、截图配官方网址可已核实、原因句重复提交人、复用时不看计划、没有树撤回也建树、撤回不删文件、分叉按读得出的页数、恢复时补页决定行清待执行、不去 ASP.NET 会话号、不去账号参数、不解码路径、PDF 不限 50 页、先解析再查在查的树、不看请求体类型、不做同源检查、分支提示块标记固定、核对员项头不注明补页、补页页面不等人点接收（纯函数测试红；补页框测试按给定的阶段渲染，不判阶段）、补页页面不先判总开关、撤回的截图照给原图、不写已补几页。

## 4. 门禁

在干净 worktree、新建空库上跑（`prisma migrate deploy` → `npm test` → 去掉库变量的 `npm run test:ci` → typecheck → `lint:baseline` → 测试注册 → 运行时架构 → openspec 两项）。比法按交接 D-27。

| 一遍 | 提交 | 基于 main | `npm test` | 失败项 | 其余各项 |
|---|---|---|---|---|---|
| 全量 | `473ebe41` | `5c9fc938`（TREE-5 归档 #616） | 781/791 | 10（与 TREE-5 合并前最后一遍全量 `9326cd25` 的 10 项逐条相同） | `test:ci`、typecheck、`lint:baseline`、测试注册、运行时架构、openspec 与主规格严格全过 |
| 快门禁（D-29） | `5f9df3d1` | `51da1df7`（FIX-19 #610：只在测试注册脚本上与本 change 重叠，另改了 `tender-workforce` 下一个测试） | — | — | `test:ci`、typecheck、`lint:baseline`、测试注册（751 / 66）、运行时架构、openspec 与主规格严格全过；调研树全部测试与 FIX-19 新增 / 改过的 7 个测试共 32 个全过；本 change 的改动与变基前逐行相同；对 main 归档演练 174/174 |

之后 main 到 `25b98d7d`（FIX-19 归档 #618，只动文档与规格）→ 变基，按交接 D-26 跑快检查：代码与快门禁过的 `5f9df3d1` 逐字相同；openspec 本 change 与主规格严格 174/174、对 main 归档演练 175/175、测试注册 751 / 66、运行时架构、typecheck 全过；本 change 四个测试 170 / 40 / 67 / 118 全过。

「同一 main」：把这 10 项在 main `5c9fc938` 上逐个单独跑一遍：9 项单独跑也失败；Autopilot A2-P0 单独跑能过、只在整遍里失败（与先后顺序有关，main `a0b13e53` 与 TREE-5 分支上单独跑也是这样，见 TREE-5 报告 §4）。10 项都是 main 上原有的（Autopilot A2-P0、Phase3A-3、Phase3A-4 ×2、Phase3A-5、报价 PDF 分页、Sunny 工艺单 DB、T4 授标矩阵、RFQ-AUTO-2、MAIL-2），与本 change 无关。

## 5. 多维审查

（开 PR 前由主会话派子 agent 审查，结果补在这里。）

### 挑错交叉验证（对象 `dd97e67b`，基线 `3d6cb1fb`）

结论「改完再合」：门禁 762/772、失败 10 条与基线逐字相同；test:ci、typecheck、lint、注册、架构、specs 都过；开关关三种关法 × 4 种动作 12 次都 404，请求体没读、库不变、存储与外部请求 0 次。验收 11 的 23 条过 21 条，没过的 2 条就是第 1 条意见。七条去向与做法：

1. **撤回后重算停下或没发起成，那一页的记录仍「已核实」进区间**（必改）。改在读取时，与剔除一样：`view.ts` 的读取接口本来就读了补页索引，现在把撤回了的补页号一并交给核对视图（`ExclusionLookup.withdrawnIntakes`）；核对完成的结果里来自这几页的记录读取时改成「未能核对」（「这一页补页已经撤回，没法核对」，与核对时撤回了的说法相同），不进区间、不给别的记录比矛盾；没核对到的（核对没做完、停下了、旧单）同样记「未能核对」。撤回名单读不出来、而显示的结果里有补页记录 → 整个核对视图兜底，不冒充核实过。第二波分叉也不把来自撤回了的补页的上游记录算成查到了（`deps.ts` 研究库加 `loadWithdrawnIntakeIds`，`branch-run.ts` 与剔除的判定合在一起）。`intake.ts` 的撤回流程没改（撤回照旧删文件、发起重算，回的句子照实说没开始）。隔离库补了两种复现（三页政府网址、区间 21.00–25.00；撤回单价 23.00 的那页后重算被停 / 后台跑不了 Job），都变成未能核对、不出区间。
2. **书签小工具同一文档连点两次交旧内容**：监听挂在原页面 `window.__qingyanIntakeListener` 上，挂新的之前先摘掉上一次没交出去的；每次的 10 分钟只摘它自己的那一个。vm 里模拟同一文档连点两次，补页页面收到的是第二次的内容。
3. **核对员系统提示那一句只在有补页的项时才加**：`buildVerifySystemPrompt({ manual })`；没有补页项的请求与 TREE-4 一字不差（与 `3d6cb1fb` 的函数逐字比对过），版本号仍是 `research-verify-prompt/v2`，有补页项的才是 `v3`（`verifyPromptVersionOf`）。分支提示的版本号与不可信块的随机串标记是 D3 有意的，保留，写进 §8。
4. **补页正文 content.json 在 `/api/files` 认的 `projects/<项目>/` 下，只读成员能直接取**：正文挪到 `research-intake-text/<项目>/<补页号>/content.json`（`/api/files` 对不认识的第一段一律「未知前缀」404，读过路由确认：`default: return "unknown"`，不走权限、不读存储）；截图与 PDF 的原文件留在项目目录下（证据表的「看原图」/「看原文件」要用，截图来的记录要人对照原图确认），design D1 写明。撤回照样删两处。测试：路径断言、文件代理的前缀里没有它、只读成员与能改的人经 `/api/files` 取正文都 404（对照：项目目录下的路径要过项目权限，403）。
5. **`/research-intake` 开关关时与 main 不同**：写进 §8。
6. **截图 / PDF 上限降到 4 MB，请求体按上限读、不靠 content-length**：两个上限都改 4 MB，太大的句子写明怎么办；接口里另写 `readCappedBody`（仓库已有的两处同样做法的函数只解析 JSON，且各在自己的模块里），声明超长不读，没声明的一块一块读、超了立刻取消读取回 413，读够了再按原来的请求体类型解析。测试：分块上传 6 MB 表单与 2 MB JSON 都 413、读到上限就停、没存；开关关时分块上传的流一块都没被拉。
7. **流程**：proposal 写明归档要等 TREE-4、TREE-5 都归档（`tender/research-verify` 的主规格由 TREE-4 归档产生）；tasks 7 / 8 与交接在开 PR 时补。

新规则做了 9 处变异（在工作区的一份拷贝里改坏 → 跑 → 还原），全部变红：读取时不认撤回（核对完成的 / 没核对到的两路）、同一页再点不摘上一次、到点摘掉别人的、系统提示总带补页那句、版本号不分、正文放回项目目录、上限还是 6 MB、第二波不认撤回。「请求体按上限读」只有隔离库测试走得到，没做变异（测试断言了流没被读完）。

### 挑错交叉验证复核（对象 `f9204707`）

结论「可以合」。复核的数：test:ci PASS、typecheck 0、lint PASS、注册 733 / 66、openspec valid；intake-pure 170、tree6 40、补页框 67、tree6 DB 114、tree5 DB 93、verify-db 33。验收 11 的脚本 25 / 25，原来没过的两条都过了：撤回后把重算停下 →「未能核对」、剩 2 条已核实、不出区间；重算发不起来时撤回 → 同样。书签小工具在 vm 里同一文档连点两次 → 只交 VIEW-2（第二次的内容）。没有补页项的核对员请求是 v2，与 `3d6cb1fb` 一字不差。新的正文路径经 `/api/files` 取是 404。不带 content-length、分块上传 5 MB → 读到 4,718,592 字节后 413，写文件 0 次、审计 0 行。开关关 12 次都 404：请求体一次都没被拉，库的 md5 不变，存储 0、外部请求 0，读取、发起与卡片都与基线相同。变异：每处代码改动改坏都变红，只有「撤回名单读不出来时整个核对视图兜底」那一行改坏仍全绿（没有测试走到）——已补隔离库用例（注入补页审计索引读取失败：有补页记录的项目核对视图整个兜底、不出区间，没有补页记录的项目不受连累），去掉那一行后这条用例变红（核对视图变回 done、3 条、区间 21.00–25.00，正是撤回了那条被当成已核实的样子）。补了用例后 tree6 DB 118 条全过（新建的隔离库，gate 锁里跑）；typecheck（tc 锁里）0、注册 733 / 66。

主会话定的两点（§7 同步写明已定）：情报室里树干写下的结论，撤回后要等下一次树干跑完才变（与剔除同一口径）；PDF 原文件仍给项目读权限的人看（证据表的「看原文件」，与项目文件同一权限）。

**规格对齐（TREE-5 归档后）**：变基到 main `5c9fc938`（TREE-5 归档 #616）后，按块三方合并核对本 change 的 4 块 MODIFIED（基础 = 写 TREE-6 时 `3d6cb1fb` 上的那份、我方 = 归档后的主规格、对方 = 本 change 的 delta）：4 块 main 在那之后都没改过，原样。归档演练发现 `navigation/route-gate` 的「其余无侧栏入口的页面随相关入口放行」加上 `/research-intake` 一条后正文 583 字，严格校验超 500 报错——改成新加一条「调研树的补页页面随项目详情放行」，原来那条不改。对 main 归档演练：`openspec validate --specs --strict` 174/174。

## 6. 对既有测试的修改（逐条）

- `src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`：「发起服务只被……引用」的写死名单加 `src/lib/tender-research-tree/intake.ts`（补页后重算也是人发起，spec `tender/research-tree`「发起服务的引用方」）；另加一条「补页的文件只被补页接口引用」（按导出名 `submitResearchIntake` / `withdrawResearchIntake` 与导入路径认）。
- `src/lib/navigation/__tests__/route-gate.test.ts`：页面快照加一行 `["/research-intake", "/research-intake= route-project-detail +项目成员"]`，(main) 页面数比 main 多一个：变基到 main（`41eaebc7`，main 上已有 `/projects/intelligence/import-lead-aliases`，168）后是 168 → 169。
- `src/lib/audit/__tests__/audit-detail-redaction.test.ts`（变基到 main 后，FIX-26 的审计写入守卫）：传变量的审计写入名单加一条 `src/lib/tender-research-tree/intake-store.ts afterData 变量: 1`（`research.page_intake` 的 afterData 是 `IntakeAuditData`：版本、补页号、支、方式、网址、标题、字数、正文 sha256、文件路径、原文件名、页数；逐个键核对过，没有像金额 / 成本 / 毛利的键）；撤回那一行是字面量（版本、补页号、支），守卫自己看得到键，不用进名单。
- `src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`（审查 ④2）：「外来文字冒充的块边界被替换（块数不变）」原来数 `<untrusted>` / `</untrusted>` 各 2 个，分支提示的块标记改成每次请求的随机串后，改数整行的 `<untrusted 12 位十六进制>` / `</untrusted 同一串>` 各 2 个且同一串、全文没有不带串的块标记；另加两条：猜中了随机串也关不掉块、每次请求的随机串不一样。
- `src/lib/web-reader/__tests__/tree2-research-branch.test.ts`（审查 ④2）：「页面正文放在不可信块里交给模型」的正则从 `<untrusted>…</untrusted>` 改成整行的 `<untrusted 随机串>` … `</untrusted 同一串>`；「已收下的事实、搜索词、网址都在不可信块里」去掉块内文字的正则同样改（断言不变）。
- `src/lib/web-reader/__tests__/tree3-research-branches.test.ts`（审查 ④2）：「全部行作为不可信资料交给模型」的正则同上改（断言不变）。条款员的提示没改，`tree3` 里条款段落那一条不动。
- `src/components/tender-intel/__tests__/research-tree-card.test.tsx`（审查 ⑦5）：「不出现英文代码、字段名或内部说法」的禁词加「分叉」。

### 变基到 TREE-5 定稿（`3d6cb1fb`）

- 冲突三处：`deps.ts`（类型导入合成 `IntakeKind, ResearchAwardRecordV1, ResearchTreeSummaryV1`；研究库接口留 TREE-5 的 `loadExclusionCheck`，去掉旧的 `loadExcludedRecordIds`，后面接补页的 `loadBranchIntakes` / `loadIntakeTexts`）、`view.ts`（先读补页列表 `loadIntakeLookup`，再走 TREE-5 的整组退回与按指纹剔除；注释两边合一）、`branch-run.ts`（类型导入合成；第二波照 TREE-5 用剔除判定 `excluded`，外面包补页的 `withIntakePages(…, intakeValidCount)`）；TASKFLOW 状态列 TREE-5、TREE-6 都留 `[~]`。注册脚本自动合上：TREE-5 那行是新路径，TREE-6 的几行在它后面。
- 补页记录的剔除不用另改代码：`recordKeyOf` / `verifyItemKeyOf` 按网址、合同额、数量、中标方算指纹，不看来源，补页记录照同一规则（截图没有网址，网址一项为空；三样都没有的指纹为 null，照记录号认）。补了纯函数与隔离库的用例（§3），并在 spec 加两个场景：`tender/research-verify`「补页记录被剔除」、`tender/research-view`「补页后的重查树停在中途」。
- `web-reader-pure` 的入口守卫报 TREE-6 的隔离库测试（它用读页层的测试接缝；这一条在变基前就会报，之前漏跑了）：照 TREE-5 的做法挪到 `src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts`，相对导入改成 `@/lib/tender-research-tree/…`，注册脚本、design、spec、tasks、本报告里的路径同步。
- 主会话定了两点之后的补改：剔除「按同一笔授标的内容生效」写进 design D5 与 spec 场景；补页列表加「还没用上」小标（view.ts 按每支显示的结果那一步的开始时间与其中补页记录的补页号判，只在有补页时多查一次步骤行，读不出来不标），卡片显示，spec 加场景「补页没赶上查完的树」、requirement 加一句。

## 7. 偏离与需要定的地方

第一轮报告里列的几处（路由门、条款去处那一句、影响清单、审计多一项 `urlCleaned`、补页那一轮不执行下一步、核对三项、再撤回 200）已由主会话在 `321921f2` 写进四件套；审查后的修订在 `8b2dcac6`。还剩：

- **每个项目 20 页**：四支 × 5 页正好 20，项目上限那句眼下不会出现（design D11 已写「留作兜底」）。
- **读取视图的 `manual`** 写成可选（旧的调用方与测试没有这一项）。
- **整库快照允许变的表**：除审计行外是运行时建 Job、跑 Job 时自己写的 AgentRun*（Job、步骤、事件、核验）、AgentSession、CapabilityQuotaReservation；补页的代码一张都不碰。spec 的「只多审计行与 Job」按这个口径理解。
- **同源检查**不靠代理头：有 `Sec-Fetch-Site` 时只看它（same-origin、none 放行），没有才比 `Origin` 与 `x-forwarded-host` / `host`。
- **⑦9「句子一组」**：按审查员原文改了——「找不到这一页补页」「提交人不明」「请粘贴页面文字（至少 20 字）」（正文空着时；有字而不够才说「太短」）「请选一张截图」/「请选一份 PDF」「这个项目最多补 20 页，请先撤回一页」「本组织里没有你能改的招投标项目」、项目下拉「请选项目」。发起被锁（BUSY）时不再拼「重算没开始：正在开始调研」：先按实际结果再查一次在查的树（有 → 按它的计划说会不会用上），还没建出来才说「这一页已收下；调研树正在开始，稍后会用上这一页」（撤回对应「已撤回这一页；调研树正在开始，不会再用这一页」）。
- **核对员提示版本号**也加了一（`research-verify-prompt/v3`，项头与系统提示多一句；挑错交叉验证 3 之后只在有补页的项时用 v3，没有的仍是 v2）；整库快照允许 AgentSession / CapabilityQuotaReservation 变——两条主会话已同意。

- **补页记录的剔除指纹（变基后，已定）**：照 TREE-5 同一规则算，「这条不对」按同一笔授标的内容生效——同一网址、同样内容的网页记录与补页记录剔一条两条都剔，没有网址、内容相同的两页截图也连在一起剔；不另加补页号进指纹（主会话定，design D5、spec `tender/research-verify`「补页记录被剔除」写明）。
- **还没用上的补页（变基后，已定、已做）**：补页列表照审计索引列出，可能比这一支显示的结果新（重查树停在中途整组退回、没开始重算、复用的树查的是别的支）。比显示的结果那一步开始跑的时间新、显示的结果里也没有它的记录的补页（没撤回、树不在查）标「还没用上（这一次没查完，点「重新查」）」；主会话给的是这一句，我另加了树查完了而这一页没赶上时的「还没用上（点「重新查」）」（那时说「这一次没查完」不对）。纯函数 `intakeUnusedZh`，读取接口给 `unusedZh`，卡片显示；design D4、spec `tender/research-view` 两个场景。

- **撤回在读取时生效的范围（挑错交叉验证 1，已定）**：只改读取接口与第二波分叉；情报室里树干写下的那份结论（`bidIntelligenceRoom.summaryJson.researchTree`）要等下一次树干跑完才变——与剔除同一口径（剔除也不改步骤结果与情报室）。原因句用了核对时撤回了的那一句「这一页补页已经撤回，没法核对」（主会话给的是「这一页补页已经撤回」，含在里面）。
- **PDF 原文件仍可经文件代理取（挑错交叉验证 4，已定）**：正文 JSON 挪走了；PDF 原文件留在项目目录下给证据表的「看原文件」，项目读权限的人能打开（与项目文件同一权限，主会话定）。截图同理（「看原图」）。

## 8. 没验证到的地方

- 浏览器里的行为都没跑过（只做了服务端静态渲染、vm 里跑书签小工具代码、隔离库接口测试）：真实浏览器里拖进书签栏、在外站点它、`window.open` 与 `postMessage`、登录跳转之后再发「准备好了」、截图本地预览、补页框的上传（**未核实**）。对方页面设了 `Cross-Origin-Opener-Policy` 或严格 CSP 时用不了，D8 已写退路（复制粘贴）。
- Vercel 上函数请求体的平台上限（约 4.5 MB）：截图与 PDF 已降到 4 MB、表单整体上限 4 MB + 256 KB，预发**未实测**（挑错交叉验证 6）。
- **与 main 的已知差异**：① `/research-intake` 开关关时，有项目详情权限的人看到的是 404 页面；main 上这个路径没登记，路由门给 302 回落地页（新地址原先不存在，挑错交叉验证 5）。② 开关开时提示词变了：分支提示的版本号加一、不可信块的标记改成每次请求的随机串（D3，有意的）；核对员提示只在有补页的项时才变（v3），没有的与 TREE-4 一字不差（v2）。
- 预发与生产是否都配了 `BLOB_PRIVATE_READ_WRITE_TOKEN`（没配 → 503）（**未核实**）。原图经 `/api/files/projects/<项目>/…` 读走既有的项目读权限规则，测试只核对了地址的形状，没经代理真读一次。
- 构造的 PDF 让解析很慢、很占内存的风险与招标文件上传相同（D7）。
- 补页页面的判定（`decideIntakePage`）在隔离库测试里测了三种关法与登录；`page.tsx` 本身（`notFound()` / `redirect()` 的调用）与路由门没经 Next 与代理端到端跑。
- 补页页面「先点接收」之后 opener 的消息、COOP 下 opener 为空的那一路，只用纯函数与静态渲染测过，真实浏览器里**未核实**。
- 「补页后重算算人发起」是 config 例外二里写明的「实现者解释，待 Evan 确认」那一条。
- 预发与生产在代理之后 `host` / `x-forwarded-host` 的实际值**未核实**；现代浏览器都带 `Sec-Fetch-Site`，同源检查的主路径不靠它们，只有不带这个头的老浏览器才退回比 `Origin` 与主机（对不上会误挡，报 403「这个请求不是从青砚的页面发来的」）。

## 9. 回退办法

revert 本 PR（无迁移）：接口、页面、卡片入口、分支读补页、核对的新状态一起去掉；已写的审计行与私有文件存储里的补页文件留着无害（没有代码再读它们），需要时按 `research-intake-text/<项目>/`（正文）与 `projects/<项目>/research-intake/`（截图与 PDF 原文件）两个前缀删。若某环境已打开开关，先关开关再 revert。
