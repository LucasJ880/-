# Spec Delta：tender/research-intake

## Purpose

人把自己看到的页面送进调研树的某一支：补页框的三种方式（粘贴网址加文字、截图加抄录、PDF）、书签小工具与它打开的补页页面、补页接口与撤回、存放与审计的口径、提交后这一支重算；正文不进网址与日志。

## ADDED Requirements

### Requirement: 补页接口

`POST /api/projects/<id>/research-tree/intake` 的第一步 SHALL 是不带条件地校验项目写权限，失败原样返回；项目没有组织或开关对该组织关着时 SHALL 返回 404，不存任何东西。请求体 SHALL 是 JSON（粘贴：`branchKey`、`url`、`title`、`text`）或表单上传（截图或 PDF：`branchKey`、`kind`、`file`、`url` 可空、截图另有 `transcription`）。`branchKey` SHALL 是往期同标、同类项目、补查、放宽条件之一，否则 400「这一支不收补页」。项目不是招投标项目时 SHALL 返回 409。错误响应 SHALL NOT 含原始错误文本。

#### Scenario: 条款一支
- **WHEN** 给条款一支提交补页
- **THEN** 返回 400「这一支不收补页」，不存（`src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts`）

#### Scenario: 守卫与开关
- **WHEN** 只有读权限的成员提交，或开关关着时有写权限的人提交
- **THEN** 前者得到守卫的 403，后者得到 404（开关不设、设成 0、组织不在名单三种关法，粘贴、截图、PDF、撤回都是），都不存任何东西、不建 Job（同上测试；守卫位置另由 `src/lib/projects/__tests__/project-routes-guard.test.ts` 核对）

### Requirement: 补页接口只收本站页面发来的请求

补页接口的请求体类型 SHALL 只收 `application/json`（粘贴、撤回）与 `multipart/form-data`（截图、PDF），别的 SHALL 返回 415。浏览器给了 `Sec-Fetch-Site` 时 SHALL 只放行 `same-origin` 与 `none`，别的（`same-site`、`cross-site`）SHALL 返回 403 且不存；没有这个头时 SHALL 退回比 `Origin` 的主机与请求的主机（`x-forwarded-host` 优先，再看 `host`），对不上（含 `"null"`）SHALL 返回 403；`Origin` 也没有时放行（照样要会话与写权限）。

#### Scenario: 不是本站页面发来的
- **WHEN** 请求体是 `text/plain`；或 `Sec-Fetch-Site` 是 `same-site` / `cross-site`（即使 `Origin` 对得上）；或没有这个头而 `Origin` 是别的站
- **THEN** 前者 415，后几种 403，都不存；`Sec-Fetch-Site` 是 `same-origin` 时不看代理后的 `host`，两个头都没有时放行（`tree6-research-intake-db.isolated.test.ts`、`research-intake-pure.test.ts`）

### Requirement: 收之前先查的几项

私有文件存储没有配置时补页接口 SHALL 返回 503「这个环境没有配置文件存储，暂时不能补页」。没配文件存储、有在查的树与超上限 SHALL 在读文件与解析 PDF 之前判，注定被拒的请求 SHALL NOT 解析 PDF。

#### Scenario: 没配文件存储
- **WHEN** 这个环境没有配置私有文件存储时提交
- **THEN** 返回 503「这个环境没有配置文件存储，暂时不能补页」（`tree6-research-intake-db.isolated.test.ts`）

### Requirement: 提交后这一支重算

同项目有在查的调研树（排队或运行中）时补页接口 SHALL 返回 409「调研树还在查，等这一棵查完再补」且不存任何东西。存审计行时 SHALL 拿与发起服务同一把项目级咨询锁、在锁里再查一次在查的树与上限；锁被别的请求拿着（正在发起这个项目的调研树）时 SHALL 返回 409「正在开始调研，请稍后再补」，审计与文件都不留下。存好之后 SHALL 以提交人的身份为这一支发起重算：有树时在最新一棵上重新查这一支，没有树时建整棵树，发起方式都记 `human_page_intake`；成功 SHALL 返回 `{intakeId, saved: true, started, jobId, messageZh}`；存好了而发起失败时 SHALL 返回 `saved: true`、`started: false` 与原因句。发起服务复用了一棵在查的树时，那一棵的计划里有这一支、且这一支还没查完，SHALL 说「会用上这一页」；否则 SHALL 说「这一页已收下，但调研树正在查别的支，这次没用上；查完后点「重新查」」。

#### Scenario: 粘贴一页
- **WHEN** 有写权限的人给「往期同标」粘贴网址与一段含金额的文字
- **THEN** 返回 `saved: true`、`started: true`，库里多一条审计与一棵发起方式为 `human_page_intake` 的重查树（同上测试）

#### Scenario: 有在查的树
- **WHEN** 同项目的调研树还在运行时提交补页
- **THEN** 返回 409，库里没有新的审计行、没有新文件、没有新 Job（同上测试）

#### Scenario: 锁被拿着
- **WHEN** 别的请求正拿着发起服务的项目级咨询锁时提交补页
- **THEN** 返回 409「正在开始调研，请稍后再补」，审计与文件都没留下（同上测试）

#### Scenario: 复用了查别的支的树
- **WHEN** 补页存好、发起之前，别人为另一支建了一棵在查的重查树
- **THEN** 返回「这一页已收下，但调研树正在查别的支，这次没用上；查完后点「重新查」」（同上测试）

### Requirement: 三种方式的校验

粘贴 SHALL 要求网址与 20 ～ 50 000 字的正文。截图 SHALL 只收 png / jpg / webp（按文件头校验）、不超过 4 MB，并要求 20 ～ 5 000 字的抄录；系统 SHALL NOT 识别图里的字，也 SHALL NOT 把图交给任何模型，抄录就是这一页的正文。PDF SHALL 只收按文件头校验过的 PDF、不超过 4 MB，一页一页只取前 50 页的文字层（不先把整份都取一遍）、按「〔第 N 页〕」分页拼成正文（最多 50 000 字）；一页文字都没有时 SHALL 返回 400「这份 PDF 没有文字层，请改用截图并抄下要点」且不存。截图与 PDF 的网址 SHALL 可以不填。不合格的 SHALL 返回 400 与写明哪一项的中文句。

#### Scenario: 截图没有抄录
- **WHEN** 上传了截图但抄录不到 20 字
- **THEN** 返回 400，写明要抄下图里的要点，不存（`tree6-research-intake-db.isolated.test.ts`）

#### Scenario: 扫描件 PDF
- **WHEN** 上传一份没有文字层的 PDF
- **THEN** 返回 400「这份 PDF 没有文字层，请改用截图并抄下要点」，不存（同上测试）

#### Scenario: 有文字的 PDF
- **WHEN** 上传一份两页都有文字的 PDF
- **THEN** 存下的正文按「〔第 1 页〕」「〔第 2 页〕」分页（同上测试）

#### Scenario: 超过 50 页的 PDF
- **WHEN** PDF 有 55 页
- **THEN** 只取了前 50 页的文字（同上测试）

#### Scenario: 文件太大
- **WHEN** 截图或 PDF 超过 4 MB
- **THEN** 返回 400「截图太大（最多 4 MB），请只截有用的那一块，或者存成 JPG 再传」/「PDF 太大（最多 4 MB），请只留有用的几页，或者把文字粘贴进来」，不存（`research-intake-pure.test.ts`）

### Requirement: 请求体按上限读

补页接口 SHALL 按上限一块一块读请求体（表单 4 MB 多一点，JSON 够 5 万字），不靠请求头里声明的长度：声明的长度超了 SHALL NOT 读；没声明或声明得不对的，读到上限 SHALL 立刻停下，返回 413 与写明怎么办的中文句，不解析、不存。开关关着与守卫不过时 SHALL NOT 读请求体。

#### Scenario: 分块上传超过上限
- **WHEN** 一个不带 `content-length` 的表单请求体实际有 6 MB
- **THEN** 读到上限就停（没读完），返回 413「上传的内容太大（截图与 PDF 最多 4 MB），请只留有用的部分，或者把文字粘贴进来」，没存文件、没写审计、没建 Job；JSON 同样 413（`src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts`）

#### Scenario: 开关关时不读请求体
- **WHEN** 开关关着，提交一个分块上传的请求体
- **THEN** 返回 404，请求体一块都没被读（同上测试）

### Requirement: 网址的清洗

补页的网址 SHALL 只收 http / https、不超过 2 048 字、不带用户名密码；存之前 SHALL 去掉 `#` 之后的部分、名字像登录凭证或账号的查询参数（token、session、sid、auth、key、sig、signature、password、pwd、code、jwt、ticket、state、login、user、username、email、account 等，以及名字里带着 authorization、authcode、accesscode、otp、ticket、hmac、csrf、xsrf、bearer、saml 等片段的，大小写不论）、路径里（先解码再判）的 `;jsessionid=` 与 ASP.NET 的 `/(S(…))/` 一段，并记下「去掉过」。系统 SHALL NOT 因补页去请求这个网址（不进本支可读名单、核对员不重读）；别的支经搜索独立找到同一网址时，照读网页层的规则去读。

#### Scenario: 带会话号的网址
- **WHEN** 粘贴的网址是 `https://portal.example.ca/award?id=77&sessionid=abc#top`
- **THEN** 存下的是 `https://portal.example.ca/award?id=77`，补页列表写明去掉过（`src/lib/tender-research-tree/__tests__/research-intake-pure.test.ts`）

#### Scenario: 账号与路径会话号
- **WHEN** 网址带 `login=`、`email=`、`auth_code=`，或路径里有 `/(S(abc))/`、`%3Bjsessionid%3D`
- **THEN** 这几部分都去掉，`?id=` 留着（同上测试）

### Requirement: 撤回一页

同一接口 SHALL 收 `{action: "withdraw", intakeId}`：守卫与开关同提交；补页不是本项目的或不存在 SHALL 返回 404；有在查的树时 SHALL 返回 409 且不撤；撤回 SHALL 记一行审计、删掉这一页的正文与原文件，之后的分支 SHALL NOT 再读这一页；项目已有调研树时 SHALL 为这一支发起重算（同提交，复用在查的树时同样看计划），还没有树时 SHALL 只记审计、不发起；已撤回的再撤回 SHALL 返回 200、不再写审计、不发起重算。

#### Scenario: 撤回后重算
- **WHEN** 撤回往期同标的一页补页
- **THEN** 多一行撤回审计与一棵重查树，这一页的正文删掉了，新树里这一支不再读这一页，树干结论跟着变（`tree6-research-intake-db.isolated.test.ts`）

#### Scenario: 撤回后重算停下或没发起成
- **WHEN** 三页政府网址的补页都已核实、建议区间 21.00–25.00；撤回其中一页后，重算的那棵树被停了，或后台跑不了 Job、重算没发起成
- **THEN** 读取接口里撤回那一页的记录是「未能核对」（「这一页补页已经撤回，没法核对」），不进建议区间（只剩 2 条，不出区间）（`src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts`、`research-intake-pure.test.ts`）

#### Scenario: 没有树时撤回
- **WHEN** 项目还没有调研树时撤回一页
- **THEN** 回「已撤回这一页」，不建树（同上测试）

### Requirement: 上限

每一支 SHALL 最多 5 页有效补页、每个项目最多 20 页（撤回的不算）；超了 SHALL 返回 400「这一支最多补 5 页，请先撤回一页」或「这个项目最多补 20 页，请先撤回一页」且不存。

#### Scenario: 第 6 页
- **WHEN** 一支已有 5 页有效补页时再提交一页
- **THEN** 返回 400，不存（`tree6-research-intake-db.isolated.test.ts`）

### Requirement: 存放与审计不含正文

补页的正文 SHALL 存在私有文件存储里文件代理（`/api/files`）不认的开头下（浏览器取不到，只有服务端读）；截图与 PDF 的原文件 SHALL 存在本项目目录下（经文件代理、要项目读权限，给「看原图」/「看原文件」）；审计 SHALL 记一行 `research.page_intake`（记在提交人名下，不填项目号列），只含补页号、支、方式、网址、标题（≤200 字）、字数、正文的哈希、文件路径、清洗过的原文件名、页数与网址是否清洗过。审计、调研游标、接口响应与错误 SHALL NOT 含补页的正文或抄录。系统 SHALL NOT 保存任何外站的账号、cookie 或登录状态。

#### Scenario: 经文件代理取正文
- **WHEN** 项目成员（只读的、能改的）经 `/api/files` 去取一页补页的正文 JSON
- **THEN** 都是 404（未知前缀），响应里没有正文（`src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts`、`research-intake-pure.test.ts`）

#### Scenario: 审计行没有正文
- **WHEN** 粘贴一页之后查审计
- **THEN** 审计行有字数与哈希，整行里找不到正文里的任何一句（`tree6-research-intake-db.isolated.test.ts`）

### Requirement: 正文不进网址与日志

补页的正文与抄录 SHALL 只在请求体里传；补页接口与补页页面的网址 SHALL NOT 带正文；补页的代码 SHALL NOT 把正文写进控制台、日志或错误信息。

#### Scenario: 源码里没有打印
- **WHEN** 扫描补页的模块、接口与页面的源码
- **THEN** 没有 `console.` 调用，错误信息里不拼正文（`research-intake-pure.test.ts`）

#### Scenario: 出错时的响应
- **WHEN** 存文件出错
- **THEN** 接口返回固定的中文句，响应里没有正文（`tree6-research-intake-db.isolated.test.ts`）

### Requirement: 书签小工具

卡片的补页框里 SHALL 给出一个可以拖进书签栏的书签小工具。点它 SHALL 打开青砚的补页页面，并在补页页面发来「准备好了」之后、确认消息来自它打开的那个窗口与青砚的地址，才用指定了青砚地址的 `postMessage` 交过去当前页的网址、标题与正文（`innerText`，最多 50 000 字），交完 SHALL 立刻摘掉监听（只交一次）；同一个文档里再点一次 SHALL 先摘掉上一次还没交出去的监听。小工具 SHALL NOT 读 cookie、本地存储、会话存储或表单，SHALL NOT 把正文放进任何网址。

#### Scenario: 小工具只读三样
- **WHEN** 检查书签小工具的代码
- **THEN** 只读 `location.href`、`document.title`、`document.body.innerText`，没有 `cookie`、`localStorage`、`sessionStorage`、`fetch`、`XMLHttpRequest`，打开的网址里没有正文（`research-intake-pure.test.ts`）

#### Scenario: 点两次书签
- **WHEN** 交完一次之后那个窗口又发来「准备好了」，或人在另一页上再点一次书签
- **THEN** 前者不再交；后者交的是第二次那一页的内容（同上测试）

#### Scenario: 同一页里连点两次
- **WHEN** 单页应用里（文档没换）点了一次书签、补页页面还没回「准备好了」，页面内容变了又点一次
- **THEN** 上一次的监听先被摘掉，补页页面收到的是第二次点时的内容（同上测试）

### Requirement: 补页页面

`/research-intake` SHALL 要求登录；开关关着（先判总开关，关着 SHALL NOT 读用户、成员与项目）或对当前组织关着时 SHALL 显示找不到页面。页面显示网址、标题与正文预览；人 SHALL 自己选项目（本组织自己能改的招投标项目，最近 50 个，可按名字筛）与支，点「提交」才调用补页接口；收下后提交按钮 SHALL 变「已提交」不可点，并给去项目情报页签的链接。页面网址 SHALL NOT 带参数。

#### Scenario: 补页页面的开关
- **WHEN** 开关不设、设成 0，或组织不在名单
- **THEN** 判定是找不到页面、没有查项目（前两种也没读用户）（`tree6-research-intake-db.isolated.test.ts`）

#### Scenario: 收下以后
- **WHEN** 补页页面提交成功
- **THEN** 按钮变「已提交」不可点，有去情报页签的链接（`research-intake-dialog.test.tsx`）

### Requirement: 补页页面收消息

补页页面 SHALL 先显示「接收书签小工具带来的内容」按钮，人点了才向打开它的窗口发「准备好了」（不带数据）、才开始收消息；SHALL 只收打开它的那个窗口发来的第一条，把它当不可信资料校验（类型、长度、网址只收 http / https）。消息的来源（`MessageEvent.origin`）是 `"null"`、或消息里网址的来源与它不一样时 SHALL 丢掉网址、保留正文，并提示「网址与这一页的来源对不上，请自己填」；「收到了」那句 SHALL 写出来源主机。打开它的窗口为空或点了 10 秒没收到内容 SHALL 提示「没收到书签小工具带来的内容（有的网站不让带）。可以回到那一页再点一次「送页到青砚」，或复制正文粘贴到下面」。

#### Scenario: 收到不合格的消息
- **WHEN** 补页页面收到类型不对、网址不是 http / https 或正文超长的消息
- **THEN** 不显示、不提交（`research-intake-pure.test.ts`）

#### Scenario: 网址与来源对不上
- **WHEN** 从 `https://evil.example` 发来的消息里写着 `https://buyandsell.gc.ca/award/77`，或来源是 `"null"`
- **THEN** 网址丢掉、正文留着，提示请自己填（`research-intake-pure.test.ts`、`research-intake-dialog.test.tsx`）

#### Scenario: 先点接收
- **WHEN** 书签小工具打开补页页面
- **THEN** 先显示「接收书签小工具带来的内容」按钮，点之前不发「准备好了」、不收消息（同上测试）

#### Scenario: 没收到内容
- **WHEN** 点了接收 10 秒没有收到消息，或打开它的窗口为空
- **THEN** 显示「没收到书签小工具带来的内容（有的网站不让带）。可以回到那一页再点一次「送页到青砚」，或复制正文粘贴到下面」（`src/components/tender-intel/__tests__/research-intake-dialog.test.tsx`）

### Requirement: 读取接口列出补页

调研树读取接口 SHALL 在每支的视图里列出本项目给这一支的补页（有效的与撤回的）：补页号、方式、网址（只给 http / https）、标题、提交人姓名、提交时间、字数、是否撤回、网址是否清洗过，截图与 PDF 另给经项目权限读的原文件地址。读取接口 SHALL NOT 返回补页的正文或抄录。

#### Scenario: 读到补页列表
- **WHEN** 补了一页粘贴、一页截图之后读取
- **THEN** 往期同标一支的视图里有两页补页、截图那页有原文件地址，整个响应里没有正文（`tree6-research-intake-db.isolated.test.ts`）
