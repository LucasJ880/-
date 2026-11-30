# Spec Delta：tender/bid-page-documents

## Purpose

规定改版后「标书与报价」页第 ③ 步「出文件」的对外行为：文件怎样按用途分组、每行写什么与有哪些按钮、生成怎样走既有接口、没生成成功时怎样说明、③ 自己的文件列表接口给谁什么、带金额的文件给谁、价格表导出在 ③ 里的样子、以前生成的文件放在哪，以及开关关着时改版前的页面不变。

## ADDED Requirements

### Requirement: 第 ③ 步按用途分三组
新页面的「③ 出文件」SHALL 依次显示三组：「交给招标方」（投标文件起草、澄清问题清单、按招标方价格表导出）、「发给供应商」（供应商询价单）、「内部用」（分析师备忘录、内部项目分析、同事任务单），组内按这个顺序一行一个文件。SHALL NOT 有供应商技术确认表与国内供应商简报两行。新页面的 ③ SHALL NOT 再挂改版前的「一键生成文档」下拉菜单。

#### Scenario: 三组七行
- **WHEN** 能编辑、看得到金额的人打开新页面的 ③，项目还没有生成过文件
- **THEN** 依次是「交给招标方」「发给供应商」「内部用」三个组名，七行的名称按上面的顺序；没有「供应商技术确认表」「国内供应商简报」「一键生成文档」「选择生成」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；新页面源码里不再挂改版前的菜单：`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`）

### Requirement: 每一行写名称、用途与上次生成时间
每行 SHALL 写中文名称、一句话用途与上次生成时间。上次生成时间取 ③ 的文件列表里这一类最新的一份，写「上次生成：年-月-日 时:分（第 N 版）」（浏览器本地时间）；这一份标了过期时 SHALL 另写「可能过期（之后项目里传过新文件）」；列表里没有这一类时 SHALL 写「还没生成」。名称 SHALL 是固定的中文名，SHALL NOT 用生成记录的标题。「按招标方价格表导出」一行只在能导出时在时间一栏写「导出时按我方报价现算」。

#### Scenario: 生成过两版、其中最新一版过期
- **WHEN** 文件列表里有澄清问题清单第 1 版与第 2 版（第 2 版更新、标了过期），标题是「RFI 问题清单（中英）」
- **THEN** 「澄清问题清单」一行写第 2 版的生成时间与「（第 2 版）」，并有「可能过期（之后项目里传过新文件）」；这一行不出现「RFI」；没生成过的行写「还没生成」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；挑最新一份、时间写法与换一个时区写本地时间另由 `npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 断言）

### Requirement: 每一行的按钮
没生成过的文件 SHALL 只有「生成」；生成过的 SHALL 有「重新生成」「打开」「下载」，打开与下载都指向最新一份。下载的文件名 SHALL 是中文名加第几版，后缀按文件实际的格式（存成网页文件的叫 `.html`，SHALL NOT 叫 `.pdf`）。正在生成时，那一行 SHALL 写「正在生成…」，所有行的生成与重新生成按钮 SHALL 不可点。

#### Scenario: 生成过与没生成过
- **WHEN** 同事任务单生成过两版，其余没生成过
- **THEN** 「同事任务单」一行有「重新生成」「打开」「下载」，下载地址带 `download=1` 与「同事任务单 第2版」的文件名；其余行只有「生成」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；下载地址的写法与改版前菜单同一组输入同一输出、`.html` 后缀另由 `npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 断言）

#### Scenario: 正在生成
- **WHEN** 分析师备忘录正在生成
- **THEN** 那一行写「正在生成…」，七行里所有生成与重新生成按钮都不可点（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 生成照旧走既有接口
点「生成」或「重新生成」SHALL 向既有生成接口发与改版前菜单相同的请求：请求体只有文件类型。接口回「还在进行」时 SHALL 自动再发，最多发 12 次；期间写接口给的进度（没给时写「多轮推理进行中…」）并加「（要分几轮读完全文，可能需要几分钟）」；发满 12 次仍没完成时写「这次还没生成完。再点一次按钮会接着上次的进度做，不会从头来。」。成功后 SHALL 重新读 ③ 的文件列表与起草提醒，并请求一次页面汇总。文件的生成逻辑、内容、模板与语言 SHALL NOT 因新页面改变。

#### Scenario: 多轮生成
- **WHEN** 生成分析师备忘录，接口第一次回「还在进行」并带进度、第二次回「还在进行」不带进度、第三次回成功
- **THEN** 一共发了三次，每次的请求体都只有 `{"docType":"analyst_memo"}`；进度依次是接口给的那句与默认句；结束后读了一次文件列表、请求了一次页面汇总（`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`，注入假的 `fetch`）

#### Scenario: 发满 12 次
- **WHEN** 接口一直回「还在进行」
- **THEN** 发满 12 次后停下，那一行写「这次还没生成完。再点一次按钮会接着上次的进度做，不会从头来。」，不读列表、不请求页面汇总（同一测试）

### Requirement: 没生成成功时说明原因
没生成成功时 SHALL 在那一行下方写原因：接口回 403 时写「生成文件需要项目编辑权限，请找项目负责人。」；错误码是询价单不生成的几种原因、招标身份命中或已停用类型时，原样写接口的说明；分析师备忘录或投标文件起草缺招标分析、备忘录读不到招标文件文字时，写指向「招标要求」的固定句；其余说明没有连续 3 个以上的英文字母（「PDF」除外）时原样写；再其余（有英文、没有说明、请求失败）写「没有生成成功，请稍后再试；一直不行请联系管理员。」。

#### Scenario: 几种失败
- **WHEN** 分别是：403；接口说「先完成标书分析（REVIEW_REQUIRED/APPROVED）再生成分析师备忘录」；接口给 422、`IDENTITY_LEAK` 与「…（命中：采购方名称·要求 GEN-003），未生成。」；接口给 422 与「询价单 PDF 超过 5 MB，没有保存。…」；接口给 500 与一句英文报错；请求本身失败
- **THEN** 依次是权限那句、「先在「招标要求」完成招标分析（等待审核或已批准都可以），再生成分析师备忘录。」、原样、原样、兜底句、兜底句；只有出错的那一行有说明（`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`；只在那一行：`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 生成成功时带回的提醒
生成成功、但接口回的那份文件会被文件列表滤掉（PDF 没生成出来、改存成网页文件）时，那一行 SHALL 写「这次没能生成正常的文件（改存成了网页文件），这类文件不在列表里显示。请再生成一次；一直不行请联系管理员。」。生成接口在成功的响应里带回提醒（一组字符串）时，那一行 SHALL 接着写出这些提醒（多句用空格连起来）；不带、或不是一组字符串时 SHALL NOT 写。

#### Scenario: 带提醒与存成网页文件
- **WHEN** 生成成功，响应分别带 `notices: ["有 2 条要求没有中文译文。"]`、不带 `notices`、`notices` 不是数组、那份文件的渲染方式是网页回落
- **THEN** 第一种写那句提醒，第二、三种什么都不写，第四种写「这次没能生成正常的文件…」（`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`）

### Requirement: 投标文件起草的提醒
「投标文件起草」一行 SHALL 显示既有起草接口给的两条提醒（投标决定是不投、当前分析还没批准），只提醒，SHALL NOT 让生成按钮不可点。「投标决定是不投」那条在 ③ 上 SHALL NOT 写「No-Go」。起草接口没给提醒或读取失败时 SHALL NOT 显示。

#### Scenario: 有提醒
- **WHEN** 起草接口给了「投标决定是不投（No-Go，2026年11月19日定的）：…」与「当前分析还没批准，起草会基于未确认的要求」
- **THEN** 「投标文件起草」一行下方是「投标决定是不投（2026年11月19日定的）：…」与第二句，页面上没有「No-Go」，「生成」仍可点；起草接口没给时没有这两句（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；改写另由 `npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 断言）

### Requirement: ③ 的文件列表接口
系统 SHALL 提供只读接口 `GET /api/projects/{id}/bid-page/documents`。第一步 SHALL 检查项目写权限（与改版前的生成文件列表同一个守卫）；之后开关关、组织不在名单里、项目没有组织或不是招投标项目时 SHALL 返回 404，且 SHALL NOT 读任何生成记录。它 SHALL 返回本项目的全部生成记录（至多 500 份，新的在前，乱码时代的文件照旧滤掉），每份只有类型、第几版、标题、是否过期、生成时间与文件地址；SHALL NOT 返回 `metaJson`。它 SHALL NOT 写任何东西。改版前的生成文件列表接口 SHALL NOT 因此改变。

#### Scenario: 守卫与开关
- **WHEN** 开关未设时负责人调用；没登录；组织不在名单里；项目只读成员；别的组织的人；不是招投标项目
- **THEN** 依次是 404、401、404、403、被拒、404，响应里都没有记录（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts`）；404 在算金额门、读记录之前（`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 源码断言）

#### Scenario: 不只最近 30 份
- **WHEN** 项目先生成过一份同事任务单，之后又生成了 35 份供应商询价单
- **THEN** 新接口的记录里有那份同事任务单，「同事任务单」一行不写「还没生成」；改版前的列表接口照旧只给最近 30 份（同一测试）

### Requirement: 带金额的文件只给看得到金额的人
汇总接口与 ③ 的文件列表接口判定看不到金额（报价内部成本权限 ∧ 财务查看权）的人：文件列表 SHALL NOT 含内部项目分析与给客户的报价单；「内部项目分析」一行 SHALL NOT 有任何按钮与上次生成时间，按钮的位置写「内部项目分析可能写出我方报价与中标价，只给项目负责人和有财务查看权的同事生成、查看。」。生成接口与改版前的列表接口、项目文件列表的口径不在本能力内。

#### Scenario: 看不到金额的人
- **WHEN** 能编辑、看不到金额的项目管理员打开 ③，项目有内部项目分析两份、给客户的报价单一份
- **THEN** 新接口的记录里没有这三份与它们的地址；「内部项目分析」一行只有那句说明（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts`；页面：`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

#### Scenario: 看得到金额的人
- **WHEN** 同一项目，负责人或企业范围持财务查看权的项目管理员打开 ③
- **THEN** 三份都在，「内部项目分析」一行照常有按钮与生成时间，旧的那份与给客户的报价单在「以前生成的文件」里（同两个测试）

### Requirement: 以前的做法生成、可能带金额的文件
看不到金额的人从 ③ 的文件列表接口拿到的下列记录 SHALL 只有类型、第几版、是否过期与生成时间，SHALL NOT 有标题与文件地址：分析师备忘录第一版做法生成的；CHAIN-4b 部署前生成、不是分析综合那一版的供应商询价单，以及那之前的供应商技术确认表；CHAIN-2d 部署前生成的澄清问题清单与投标文件起草。这类记录是某一行的最新一份时，那一行 SHALL 写时间与「这一版是以前的做法生成的，可能带我方报价或成本，只给项目负责人和有财务查看权的同事打开。重新生成会按现在的做法出一版。」，只有「重新生成」；在「以前生成的文件」里 SHALL 标「只给负责人和财务查看」，没有打开、下载。

#### Scenario: 以前做法的文件
- **WHEN** 项目有分析师备忘录 v1、CHAIN-2d 部署前的投标文件起草、CHAIN-4b 部署前的技术确认表、之后的投标文件起草各一份，看不到金额的项目管理员读列表并打开 ③
- **THEN** 前三份没有标题与地址；最新的投标文件起草照常；以前做法的那份若是一行的最新一份，那一行写那句说明且只有「重新生成」，在「以前生成的文件」里标「只给负责人和财务查看」；看得到金额的人照常有地址（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts`；判定与截止时间：`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`；页面：`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 看得到金额的人在 ③ 里按招标方价格表导出
看得到金额的人（有没有项目编辑权限都一样），「按招标方价格表导出」一行 SHALL 与 ② 底部的导出同一判定：可用时有「导出」，指向与 ② 底部相同的导出地址，并写「我方报价第 N 版」；不可用时写与 ② 底部相同的原因并接「（在「定报价」里处理）」，「导出」不可点。② 的报价还在读取时写「正在读取…」；报价功能未开通时写「报价功能未开通，没有可导出的价格表。」；② 的报价列表没加载出来时写「报价列表没加载出来，暂时不能导出，请刷新页面再试。」。

#### Scenario: 可用与不可用
- **WHEN** 我方报价是逐行报价第 3 版且已定；我方报价有新版没定；② 还在读取；报价功能未开通；② 没加载出来
- **THEN** 依次是：「导出」指向 `/api/projects/{id}/bid-page/quotes/{报价 id}/export` 并写「我方报价第 3 版」；那句原因接「（在「定报价」里处理）」与不可点的「导出」；「正在读取…」；未开通那句；没加载出来那句（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；② 把可用性交给 ③：`npx tsx src/components/bid-page-v2/__tests__/quote-step.test.tsx`）

### Requirement: 看不到金额的人在 ③ 里的价格表导出
汇总接口标明不能看金额时，「按招标方价格表导出」一行按钮的位置 SHALL 只写「价格表带单价与合计，只给项目负责人和有财务查看权的同事导出。」，SHALL NOT 有导出按钮、导出地址或版本号。

#### Scenario: 看不到金额
- **WHEN** 看不到金额的人打开 ③（② 那边报来的是可导出，或还在读取）
- **THEN** 那一行只有这句，页面上没有 `/export` 地址与「我方报价第」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 以前生成的文件
③ 最下面 SHALL 有折叠的「以前生成的文件（N 份）」，按生成时间从新到旧列出文件列表里没在七行里当作最新一份的记录；每份写中文名称、第几版（给客户的报价单写「第 N 份」）与生成时间，标记是：以前做法、看的人打不开的「只给负责人和财务查看」；已停用两类「已停用」；仍在生成的六类的旧版本「旧版」；其余标了过期的「可能过期」。能打开的都有「打开」「下载」。认不出类型的记录写它的标题。没有这样的记录时 SHALL NOT 显示这一块。

#### Scenario: 旧版本与已停用的文件
- **WHEN** 项目有供应商询价单两版、供应商技术确认表一份、国内供应商简报一份、给客户的报价单一份，看的人看得到金额
- **THEN** 「以前生成的文件（4 份）」里依次是这四份（新的在前），名称分别是「给客户的报价单 第 1 份」「供应商询价单 第 1 版」「国内供应商简报」「供应商技术确认表」，停用两类标「已停用」；最新那份询价单在「供应商询价单」一行（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；分拣与标记另由 `npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 断言）

### Requirement: 文件列表的读取与出错
③ SHALL 在挂上时读一次文件列表：读取中写「正在读取文件列表…」；接口出错或请求失败时 SHALL 写「文件列表没加载出来。」与「重试」，SHALL NOT 显示七行（避免把生成过的文件写成「还没生成」）。

#### Scenario: 读取失败
- **WHEN** 文件列表接口回 500
- **THEN** ③ 里是「文件列表没加载出来。」与「重试」，没有七行的按钮（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: ③ 标题那句只数看得到的种类
「③ 出文件」标题右侧「已生成 N 种文件」里的 N SHALL 按看的人在 ③ 看得到的记录数：看不到金额的人 SHALL NOT 把内部项目分析与给客户的报价单算进去。

#### Scenario: 种数
- **WHEN** 项目有内部项目分析、给客户的报价单、同事任务单各一份，负责人与没有财务查看权的项目管理员分别读汇总
- **THEN** 负责人是「已生成 3 种文件」，项目管理员是「已生成 1 种文件」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/bid-page-summary-db.isolated.test.ts`）

### Requirement: ③ 不在页面上写金额
新页面的 ③ SHALL NOT 在页面上写任何金额、成本、毛利、毛利率或供应商报价；价格表导出一行只写版本号，生成文件里的内容只在打开或下载后看到。

#### Scenario: 页面上没有金额
- **WHEN** 看得到金额的人打开 ③，我方报价第 3 版已定，项目有一份给客户的报价单（记录的元数据带合计 12,345）
- **THEN** ③ 的页面（含属性）里没有 `12,345`、`12345`、「加元」、`CAD`、「毛利」「成本」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 开关关着时改版前的页面不变
开关关着（含组织不在白名单）时，「标书与报价」页签上的「一键生成文档」菜单、生成接口、改版前的生成文件列表接口与起草接口 SHALL 与改动前逐字节相同；③ 的文件列表接口 SHALL 返回 404；改版前的页面 SHALL NOT 引用 ③ 的新组件与新模块。

#### Scenario: 开关关
- **WHEN** 渲染改版前的「一键生成文档」菜单（有编辑权限）
- **THEN** 静态渲染结果的 sha256 与 main 上录下的相同；改版前的页签、菜单、生成接口的源码不引用 ③ 的新组件与新模块（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；新接口开关关时 404：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts`）
