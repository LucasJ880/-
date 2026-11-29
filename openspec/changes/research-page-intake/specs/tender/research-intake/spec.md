# Spec Delta：tender/research-intake

## Purpose

人把自己看到的页面送进调研树的某一支：补页框的三种方式（粘贴网址加文字、截图加抄录、PDF）、书签小工具与它打开的补页页面、补页接口与撤回、存放与审计的口径、提交后这一支重算；正文不进网址与日志。

## ADDED Requirements

### Requirement: 补页接口

`POST /api/projects/<id>/research-tree/intake` 的第一步 SHALL 是不带条件地校验项目写权限，失败原样返回；项目没有组织或开关对该组织关着时 SHALL 返回 404，不存任何东西。请求体 SHALL 是 JSON（粘贴：`branchKey`、`url`、`title`、`text`）或表单上传（截图或 PDF：`branchKey`、`kind`、`file`、`url` 可空、截图另有 `transcription`）。`branchKey` SHALL 是往期同标、同类项目、补查、放宽条件之一，否则 400「这一支不收补页」。项目不是招投标项目时 SHALL 返回 409。错误响应 SHALL NOT 含原始错误文本。

#### Scenario: 条款一支
- **WHEN** 给条款一支提交补页
- **THEN** 返回 400「这一支不收补页」，不存（`src/lib/tender-research-tree/__tests__/research-intake-db.isolated.test.ts`）

#### Scenario: 守卫与开关
- **WHEN** 只有读权限的成员提交，或开关关着时有写权限的人提交
- **THEN** 前者得到守卫的 403，后者得到 404，都不存任何东西（同上测试；守卫位置另由 `src/lib/projects/__tests__/project-routes-guard.test.ts` 核对）

### Requirement: 提交后这一支重算

同项目有在查的调研树（排队或运行中）时补页接口 SHALL 返回 409「调研树还在查，等这一棵查完再补」且不存任何东西。存好之后 SHALL 以提交人的身份为这一支发起重算：有树时在最新一棵上重新查这一支，没有树时建整棵树，发起方式都记 `human_page_intake`；成功 SHALL 返回 `{intakeId, saved: true, started, jobId, messageZh}`；存好了而发起失败时 SHALL 返回 `saved: true`、`started: false` 与原因句。

#### Scenario: 粘贴一页
- **WHEN** 有写权限的人给「往期同标」粘贴网址与一段含金额的文字
- **THEN** 返回 `saved: true`、`started: true`，库里多一条审计与一棵发起方式为 `human_page_intake` 的重查树（同上测试）

#### Scenario: 有在查的树
- **WHEN** 同项目的调研树还在运行时提交补页
- **THEN** 返回 409，库里没有新的审计行、没有新文件、没有新 Job（同上测试）

### Requirement: 三种方式的校验

粘贴 SHALL 要求网址与 20 ～ 50 000 字的正文。截图 SHALL 只收 png / jpg / webp（按文件头校验）、不超过 6 MB，并要求 20 ～ 5 000 字的抄录；系统 SHALL NOT 识别图里的字，也 SHALL NOT 把图交给任何模型，抄录就是这一页的正文。PDF SHALL 只收按文件头校验过的 PDF、不超过 10 MB，取前 50 页的文字层、按「〔第 N 页〕」分页拼成正文（最多 50 000 字）；一页文字都没有时 SHALL 返回 400「这份 PDF 没有文字层，请改用截图并抄下要点」且不存。截图与 PDF 的网址 SHALL 可以不填。不合格的 SHALL 返回 400 与写明哪一项的中文句。

#### Scenario: 截图没有抄录
- **WHEN** 上传了截图但抄录不到 20 字
- **THEN** 返回 400，写明要抄下图里的要点，不存（`research-intake-db.isolated.test.ts`）

#### Scenario: 扫描件 PDF
- **WHEN** 上传一份没有文字层的 PDF
- **THEN** 返回 400「这份 PDF 没有文字层，请改用截图并抄下要点」，不存（同上测试）

#### Scenario: 有文字的 PDF
- **WHEN** 上传一份两页都有文字的 PDF
- **THEN** 存下的正文按「〔第 1 页〕」「〔第 2 页〕」分页（同上测试）

### Requirement: 网址的清洗

补页的网址 SHALL 只收 http / https、不超过 2 048 字、不带用户名密码；存之前 SHALL 去掉 `#` 之后的部分、名字像登录凭证的查询参数（token、session、sid、auth、key、sig、signature、password、pwd、code、jwt、ticket、state 等，大小写不论）与路径里的 `;jsessionid=`，并记下「去掉过」。系统 SHALL NOT 请求补页的网址。

#### Scenario: 带会话号的网址
- **WHEN** 粘贴的网址是 `https://portal.example.ca/award?id=77&sessionid=abc#top`
- **THEN** 存下的是 `https://portal.example.ca/award?id=77`，补页列表写明去掉过（`src/lib/tender-research-tree/__tests__/research-intake-pure.test.ts`）

### Requirement: 撤回一页

同一接口 SHALL 收 `{action: "withdraw", intakeId}`：守卫与开关同提交；补页不是本项目的或不存在 SHALL 返回 404；有在查的树时 SHALL 返回 409 且不撤；撤回 SHALL 记一行审计、之后的分支 SHALL NOT 再读这一页，并为这一支发起重算（同提交）；已撤回的再撤回 SHALL 返回 200、不再写审计、不发起重算。

#### Scenario: 撤回后重算
- **WHEN** 撤回往期同标的一页补页
- **THEN** 多一行撤回审计与一棵重查树，新树里这一支不再读这一页（`research-intake-db.isolated.test.ts`）

### Requirement: 上限

每一支 SHALL 最多 5 页有效补页、每个项目最多 20 页（撤回的不算）；超了 SHALL 返回 400「这一支最多补 5 页，请先撤回一页」或「这个项目最多补 20 页」且不存。

#### Scenario: 第 6 页
- **WHEN** 一支已有 5 页有效补页时再提交一页
- **THEN** 返回 400，不存（`research-intake-db.isolated.test.ts`）

### Requirement: 存放与审计不含正文

补页的正文与原文件 SHALL 存在私有文件存储的本项目目录下；审计 SHALL 记一行 `research.page_intake`（记在提交人名下，不填项目号列），只含补页号、支、方式、网址、标题（≤200 字）、字数、正文的哈希、文件路径、清洗过的原文件名、页数与网址是否清洗过。审计、调研游标、接口响应与错误 SHALL NOT 含补页的正文或抄录。系统 SHALL NOT 保存任何外站的账号、cookie 或登录状态。

#### Scenario: 审计行没有正文
- **WHEN** 粘贴一页之后查审计
- **THEN** 审计行有字数与哈希，整行里找不到正文里的任何一句（`research-intake-db.isolated.test.ts`）

### Requirement: 正文不进网址与日志

补页的正文与抄录 SHALL 只在请求体里传；补页接口与补页页面的网址 SHALL NOT 带正文；补页的代码 SHALL NOT 把正文写进控制台、日志或错误信息。

#### Scenario: 源码里没有打印
- **WHEN** 扫描补页的模块、接口与页面的源码
- **THEN** 没有 `console.` 调用，错误信息里不拼正文（`research-intake-pure.test.ts`）

#### Scenario: 出错时的响应
- **WHEN** 存文件出错
- **THEN** 接口返回固定的中文句，响应里没有正文（`research-intake-db.isolated.test.ts`）

### Requirement: 书签小工具

卡片的补页框里 SHALL 给出一个可以拖进书签栏的书签小工具。点它 SHALL 打开青砚的补页页面，并在补页页面发来「准备好了」之后、确认消息来自它打开的那个窗口与青砚的地址，才用指定了青砚地址的 `postMessage` 交过去当前页的网址、标题与正文（`innerText`，最多 50 000 字）。小工具 SHALL NOT 读 cookie、本地存储、会话存储或表单，SHALL NOT 把正文放进任何网址。

#### Scenario: 小工具只读三样
- **WHEN** 检查书签小工具的代码
- **THEN** 只读 `location.href`、`document.title`、`document.body.innerText`，没有 `cookie`、`localStorage`、`sessionStorage`、`fetch`、`XMLHttpRequest`，打开的网址里没有正文（`research-intake-pure.test.ts`）

### Requirement: 补页页面

`/research-intake` SHALL 要求登录；开关对当前组织关着时 SHALL 显示找不到页面。页面 SHALL 在加载后向打开它的窗口发「准备好了」（不带数据），把收到的消息当不可信资料校验（类型、长度、网址只收 http / https），显示网址、标题与正文预览；人 SHALL 自己选项目（本组织自己能改的招投标项目，最近 50 个，可按名字筛）与支，点「提交」才调用补页接口。10 秒没收到内容 SHALL 提示「这个网站不让书签小工具带内容过来，请复制正文粘贴」。页面网址 SHALL NOT 带参数。

#### Scenario: 收到不合格的消息
- **WHEN** 补页页面收到类型不对、网址不是 http / https 或正文超长的消息
- **THEN** 不显示、不提交（`research-intake-pure.test.ts`）

#### Scenario: 没收到内容
- **WHEN** 打开补页页面 10 秒没有收到消息
- **THEN** 显示请复制正文粘贴的提示（`src/components/tender-intel/__tests__/research-intake-dialog.test.tsx`）

### Requirement: 读取接口列出补页

调研树读取接口 SHALL 在每支的视图里列出本项目给这一支的补页（有效的与撤回的）：补页号、方式、网址（只给 http / https）、标题、提交人姓名、提交时间、字数、是否撤回、网址是否清洗过，截图与 PDF 另给经项目权限读的原文件地址。读取接口 SHALL NOT 返回补页的正文或抄录。

#### Scenario: 读到补页列表
- **WHEN** 补了一页粘贴、一页截图之后读取
- **THEN** 往期同标一支的视图里有两页补页、截图那页有原文件地址，整个响应里没有正文（`research-intake-db.isolated.test.ts`）
