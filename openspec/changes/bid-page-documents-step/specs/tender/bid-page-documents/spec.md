# Spec Delta：tender/bid-page-documents

## Purpose

规定改版后「标书与报价」页第 ③ 步「出文件」的对外行为：文件怎样按用途分组、每行写什么与有哪些按钮、生成怎样走既有接口、没生成成功时怎样说明、带金额的文件给谁、价格表导出在 ③ 里的样子、以前生成的文件放在哪，以及开关关着时改版前的页面不变。

## ADDED Requirements

### Requirement: 第 ③ 步按用途分三组
新页面的「③ 出文件」SHALL 依次显示三组：「交给招标方」（投标文件起草、澄清问题清单、按招标方价格表导出）、「发给供应商」（供应商询价单）、「内部用」（分析师备忘录、内部项目分析、同事任务单），组内按这个顺序一行一个文件。SHALL NOT 有供应商技术确认表与国内供应商简报两行。新页面的 ③ SHALL NOT 再挂改版前的「一键生成文档」下拉菜单。

#### Scenario: 三组七行
- **WHEN** 能编辑、看得到金额的人打开新页面的 ③，项目还没有生成过文件
- **THEN** 依次是「交给招标方」「发给供应商」「内部用」三个组名，七行的名称按上面的顺序；没有「供应商技术确认表」「国内供应商简报」「一键生成文档」「选择生成」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；新页面源码里不再挂改版前的菜单：`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`）

### Requirement: 每一行写名称、用途与上次生成时间
每行 SHALL 写中文名称、一句话用途与上次生成时间。上次生成时间取文件列表里这一类最新的一份，写「上次生成：年-月-日 时:分（第 N 版）」；这一份标了过期时 SHALL 另写「可能过期」；这一类没生成过时 SHALL 写「还没生成」。名称 SHALL 是固定的中文名，SHALL NOT 用生成记录的标题。「按招标方价格表导出」一行的时间一栏 SHALL 写「导出时按我方报价现算」。

#### Scenario: 生成过两版、其中最新一版过期
- **WHEN** 文件列表里有澄清问题清单第 1 版与第 2 版（第 2 版更新、标了过期），标题是「RFI 问题清单（中英）」
- **THEN** 「澄清问题清单」一行写第 2 版的生成时间与「（第 2 版）」，并有「可能过期」；这一行不出现「RFI」；没生成过的行写「还没生成」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；挑最新一份与时间写法另由 `npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 断言）

### Requirement: 每一行的按钮
没生成过的文件 SHALL 只有「生成」；生成过的 SHALL 有「重新生成」「打开」「下载」，打开与下载都指向最新一份，下载 SHALL 按文件实际的格式命名（存成网页文件的叫 `.html`，SHALL NOT 叫 `.pdf`）。正在生成时，那一行 SHALL 写「正在生成…」，所有行的生成与重新生成按钮 SHALL 不可点。

#### Scenario: 生成过与没生成过
- **WHEN** 同事任务单生成过一份（存成网页文件），其余没生成过
- **THEN** 「同事任务单」一行有「重新生成」「打开」「下载」，下载地址带 `download=1` 与 `.html` 的文件名；其余行只有「生成」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；下载地址的写法另由 `npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 断言）

#### Scenario: 正在生成
- **WHEN** 分析师备忘录正在生成
- **THEN** 那一行写「正在生成…」，七行里所有生成与重新生成按钮都不可点（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 生成照旧走既有接口
点「生成」或「重新生成」SHALL 向既有生成接口发与改版前菜单相同的请求：请求体只有文件类型。接口回「还在进行」时 SHALL 自动再发，最多发 12 次；期间写接口给的进度并加「（全文多轮推理，可能需要几分钟）」；发满 12 次仍没完成时写「多轮生成超出轮次上限，请再点一次继续」。成功后 SHALL 重新读文件列表，并请求一次页面汇总。文件的生成逻辑、内容、模板与语言 SHALL NOT 因新页面改变。

#### Scenario: 多轮生成
- **WHEN** 生成分析师备忘录，接口前两次回「还在进行」（带进度），第三次回成功
- **THEN** 一共发了三次，每次的请求体都只有 `{"docType":"analyst_memo"}`；进度写过一次；结束后读了一次文件列表、请求了一次页面汇总（`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`，注入假的 `fetch`）

#### Scenario: 发满 12 次
- **WHEN** 接口一直回「还在进行」
- **THEN** 发满 12 次后停下，那一行写「多轮生成超出轮次上限，请再点一次继续」，不请求页面汇总（同一测试）

### Requirement: 没生成成功时说明原因
没生成成功时 SHALL 在那一行下方写原因：接口回 403 时写「生成文件需要项目编辑权限，请找项目负责人。」；分析师备忘录缺招标分析时写「先在「招标要求」完成招标分析（待复核或已批准都可以），再生成分析师备忘录。」；接口给的说明里没有连续 3 个以上的英文字母（「PDF」除外）时原样写；其余（说明里有英文、没有说明、请求失败）写「没有生成成功，请稍后再试；一直不行请联系管理员。」。

#### Scenario: 几种失败
- **WHEN** 分别是：403；接口说「先完成标书分析（REVIEW_REQUIRED/APPROVED）再生成分析师备忘录」；接口给 422 与「询价单 PDF 超过 5 MB，没有保存。…」；接口给 500 与一句英文报错；请求本身失败
- **THEN** 依次写上面对应的那句，第三种原样写；只有出错的那一行有说明（`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`；只在那一行：`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 生成成功时带回的提醒
生成接口在成功的响应里带回提醒（一组字符串）时，那一行 SHALL 在下方写出这些提醒（多句用空格连起来）；不带、或不是一组字符串时 SHALL NOT 写任何提醒。

#### Scenario: 带提醒与不带
- **WHEN** 生成供应商询价单成功，响应分别带 `notices: ["有 2 条要求没有中文译文。"]`、不带 `notices`、`notices` 不是数组
- **THEN** 只有第一种在那一行下方写「有 2 条要求没有中文译文。」（`npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts`）

### Requirement: 投标文件起草的提醒
「投标文件起草」一行 SHALL 显示既有起草接口给的两条提醒（投标决定是不投、当前分析还没批准），与改版前的菜单写法相同；它们只提醒，SHALL NOT 让生成按钮不可点。起草接口没给提醒或读取失败时 SHALL NOT 显示。

#### Scenario: 有提醒
- **WHEN** 起草接口给了「当前分析还没批准，起草会基于未确认的要求」
- **THEN** 「投标文件起草」一行下方有这句，「生成」仍可点；起草接口没给时没有这句（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 内部项目分析只给看得到金额的人
汇总接口标明不能看金额时，「内部项目分析」一行 SHALL NOT 有任何按钮与上次生成时间，只写「内部项目分析会写出我方报价与中标价，只给项目负责人和有财务查看权的同事生成、查看。」；「以前生成的文件」SHALL NOT 列出内部项目分析与给客户的报价单的任何一份。这一门只决定新页面显示什么，生成接口与文件列表接口的口径不在本能力内。

#### Scenario: 看不到金额的人
- **WHEN** 能编辑、看不到金额的人打开 ③，项目有内部项目分析两份、给客户的报价单一份
- **THEN** 「内部项目分析」一行只有那句说明，没有「生成」「重新生成」「打开」「下载」与生成时间；页面上没有这三份文件的地址（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

#### Scenario: 看得到金额的人
- **WHEN** 同一项目，看得到金额的人打开 ③
- **THEN** 「内部项目分析」一行照常有按钮与生成时间，旧的那份与给客户的报价单在「以前生成的文件」里（同一测试）

### Requirement: 看得到金额的人在 ③ 里按招标方价格表导出
看得到金额的人，「按招标方价格表导出」一行 SHALL 与 ② 底部的导出同一判定：可用时有「导出」，指向与 ② 底部相同的导出地址，并写「我方报价第 N 版」；不可用时写与 ② 底部相同的原因，「导出」不可点。② 的报价还在读取时写「正在读取…」；报价功能未开通时写「报价功能未开通，没有可导出的价格表。」；② 的报价没读出来时写「报价没读出来，请到「定报价」里看。」。

#### Scenario: 可用与不可用
- **WHEN** 我方报价是逐行报价第 3 版且已定；我方报价是总价报价；还没有我方报价；② 还在读取；报价功能未开通
- **THEN** 依次是：「导出」指向 `/api/projects/{id}/bid-page/quotes/{报价 id}/export` 并写「我方报价第 3 版」；总价报价的那句原因与不可点的「导出」；没定的那句原因；「正在读取…」；「报价功能未开通，没有可导出的价格表。」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；② 把可用性交给 ③：`npx tsx src/components/bid-page-v2/__tests__/quote-step.test.tsx` 源码断言）

### Requirement: 看不到金额的人在 ③ 里的价格表导出
汇总接口标明不能看金额时，「按招标方价格表导出」一行 SHALL 只写「价格表带单价与合计，只给项目负责人和有财务查看权的同事导出。」，SHALL NOT 有导出按钮或导出地址。

#### Scenario: 看不到金额
- **WHEN** 看不到金额的人打开 ③
- **THEN** 那一行只有这句，页面上没有 `/export` 地址（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 以前生成的文件
③ 最下面 SHALL 有折叠的「以前生成的文件（N 份）」，按生成时间从新到旧列出文件列表里没在七行里当作最新一份的生成记录（同一类的旧版本、已停用的两类、给客户的报价单等）；每份写中文名称、第几版与生成时间，已停用的两类标「已停用」，其余标了过期的标「可能过期」，都有「打开」「下载」。认不出类型的记录写它的标题。没有这样的记录时 SHALL NOT 显示这一块。

#### Scenario: 旧版本与已停用的文件
- **WHEN** 项目有供应商询价单两版、供应商技术确认表一份、国内供应商简报一份、给客户的报价单一份，看的人看得到金额
- **THEN** 「以前生成的文件（4 份）」里依次是这四份（新的在前），名称分别是「供应商询价单」「供应商技术确认表」「国内供应商简报」「给客户的报价单」，两类已停用的标「已停用」；最新那份询价单在「供应商询价单」一行（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`；分拣另由 `npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts` 断言）

### Requirement: 文件列表的读取与出错
③ SHALL 在挂上时读一次文件列表：读取中写「正在读取文件列表…」；接口出错或请求失败时 SHALL 写「文件列表没读出来。」与「重试」，SHALL NOT 显示七行（避免把生成过的文件写成「还没生成」）。

#### Scenario: 读取失败
- **WHEN** 文件列表接口回 500
- **THEN** ③ 里是「文件列表没读出来。」与「重试」，没有七行的按钮（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: ③ 不在页面上写金额
新页面的 ③ SHALL NOT 在页面上写任何金额、成本、毛利、毛利率或供应商报价；价格表导出一行只写版本号，生成文件里的内容只在打开或下载后看到。

#### Scenario: 页面上没有金额
- **WHEN** 看得到金额的人打开 ③，我方报价第 3 版已定（合成金额 12,345.00 加元）、项目有给客户的报价单
- **THEN** ③ 的页面文字里没有 `12,345`、`12345`、「加元」「毛利」「成本」（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）

### Requirement: 开关关着时改版前的页面不变
开关关着（含组织不在白名单）时，「标书与报价」页签上的「一键生成文档」菜单、生成接口、文件列表接口与起草接口 SHALL 与改动前逐字节相同；改版前的页面 SHALL NOT 引用 ③ 的新组件。

#### Scenario: 开关关
- **WHEN** 渲染改版前的「一键生成文档」菜单（有编辑权限）
- **THEN** 静态渲染结果的 sha256 与 main 上录下的相同；改版前的页签、菜单、生成接口的源码不引用 ③ 的新组件与新模块（`npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx`）
