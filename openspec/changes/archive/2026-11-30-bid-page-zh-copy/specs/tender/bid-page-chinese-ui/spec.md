# Spec Delta：tender/bid-page-chinese-ui

## Purpose

规定改版后的「标书与报价」页与从它进入的专业模式报价页在新页面开关开着时写中文的对外行为：专业模式页怎样判定、中文标签表、新页面新建报价的模板说明、服务端说明的中文写法与出口替换、英文守卫与白名单，以及开关关着时这些地方逐字不变。

## ADDED Requirements

### Requirement: 专业模式报价页按组织开关写中文
专业模式报价页（`/projects/{id}/quote-engine/{quoteId}`）SHALL 在新页面开关对项目所属组织开着、是招投标项目、且看的人对项目有读权限（与项目接口同一条规则）时，用中文写报价测算、导入成本、给客户的报价单、我方报价（选为我方报价那一块）、中标与建项目预算五块的界面文字，术语按任务书附录 A。开关没设时 SHALL NOT 为此读库。开关关着（含组织不在名单里、项目没有组织、不是招投标项目）或看的人读不了项目时，这五块的输出 SHALL 与改动前逐字节相同。

#### Scenario: 开与关
- **WHEN** 分别在开关没设、开着但组织不在名单里、开着且组织在名单里时打开同一份报价的专业模式页
- **THEN** 前两种页面与改动前相同，第三种是中文（「定价方式」「成本明细」「目标毛利率（按售价）」等），没有附录 A 左列的写法；别的组织的人、没登录的人、还没分派的项目判为不是中文模式（`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`；判定：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`）

### Requirement: 给客户的报价单保留英文
专业模式页上「给客户的报价单」的预览里，给客户看的部分（行表头、可选 / 暂列标记、小计、税名、合计）与编辑区下面的合计一行 SHALL 保持英文，与发给加拿大客户的报价单一致；写进给客户的行里的分组名（Section A — Base Work 等）SHALL 照旧。预览外面的标题、编辑区的栏名、按钮与提示 SHALL 在中文模式下写中文。

#### Scenario: 预览
- **WHEN** 中文模式下渲染给客户的报价单预览
- **THEN** 表头仍是 Item / Description / Qty / Unit / Unit Price / Amount，合计仍是 Subtotal / Total；预览标题写「给客户的报价单预览（只含公开字段；没有成本、销售提成、利润）」（`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`）

### Requirement: 中文标签表
系统 SHALL 提供计算方式、定价方式、成本类别、报价状态、业务类型的中文标签表，术语按附录 A（例：按售价倒扣写「目标毛利率（按售价）」，成本加成写「成本加成率（按成本）」，草稿 / 待批准 / 已批准 / 已被新版替代 / 已中标 / 已作废）。原来的标签表 SHALL NOT 改变。

#### Scenario: 标签
- **WHEN** 读中文标签表与原标签表
- **THEN** 每个取值都有中文标签且没有英文界面词；原标签表与改动前逐字相同（`npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts`）

### Requirement: 新页面新建专业模式报价的模板说明
从新页面新建供货加安装或长期供货协议报价时，模板预置的成本行说明 SHALL 写中文；行的类别、分节、计算方式、取值与顺序 SHALL 与改版前的模板逐项相同。报价标题 SHALL 照旧（没有客户行时它会进给客户的英文报价单）；中文模式下新加分级的默认名 SHALL 照旧写「Level n」（会进给客户的报价行）。改版前入口的新建、已存在报价里的行说明 SHALL NOT 改变。

#### Scenario: 新建
- **WHEN** 开关开着时在新页面新建一份供货加安装报价；同一项目在改版前的新建入口再建一份
- **THEN** 前者的说明是中文（如「海运费」「报关费」），标题与其余各项与后者相同；后者的说明与标题与改动前相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`；模板逐项对照：`npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts`）

### Requirement: 旧英文行说明的中文兜底
中文模式下，专业模式页的成本明细 SHALL 在每行显示中文类别名；已存在的行说明 SHALL 原样显示与保存，SHALL NOT 被改写。

#### Scenario: 旧报价
- **WHEN** 中文模式下打开一份用改版前模板建的报价（行说明是「Ocean freight」等）
- **THEN** 每行有中文类别名，行说明仍是输入框里的原文，保存时不写回中文（`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`）

### Requirement: 专业模式页的报错写中文
开关对项目所属组织开着（且是招投标项目）时，专业模式接口给人看的报错里带英文的几句 SHALL 写中文（例：只有已批准的报价才能标记中标、不能从「草稿」改成「已批准」、报价已冻结、长期供货协议分级有错、导入状态不对、AI 建议没配检索或读不懂），状态码与错误码 SHALL 不变；页面在中文模式下 SHALL NOT 把报错明细原样拼成 JSON（试算类明细写成中文的说明，其余不写）。开关关着时这些报错 SHALL 与改动前逐字相同。只给程序看的参数错误 SHALL NOT 改变。

#### Scenario: 报错
- **WHEN** 开关开着与关着时分别对一份草稿报价调标记中标、改成已批准、选为我方报价，对一份已作废的报价保存
- **THEN** 开着时说明是中文、没有英文界面词、错误码不变；关着时与改动前逐字相同；「无效状态」两种下都照旧（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`）

### Requirement: 专业模式页的说明与提示写中文
开关开着时，专业模式页的确定性分析与「由内部成本生成草稿」的说明 SHALL 由服务端写中文（分析的条数、等级、数字与英文版相同）；试算的英文提示（毛利率达到 100%、没有单列预备金、比例、标记组等）、导入记录里的英文说明、预算备注与预算接口的英文报错、我方报价说明里的「Approved Quote」、默认情景名、系统拼的默认报价标题、新页面「更多」→「版本历史」与客户 PDF 列表里的生成文件标题 SHALL 在显示时换成中文，存储 SHALL NOT 改变。开关关着时这些 SHALL 与改动前逐字相同。

#### Scenario: 分析与提示
- **WHEN** 开关开与关时对同一份合成报价运行分析；中文模式下显示「Margin ≥ 100%」与带「缺 rate」的提示
- **THEN** 开着时每一句是中文、条数与等级与关着相同；关着时与 main 逐字相同；提示写「目标毛利率不能达到或超过 100%」「缺百分比」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`；`npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts`）

### Requirement: 项目页「下一步」卡指向新页面上的按钮名
新页面开关对组织开着时，项目页「下一步」卡里的「问供应商要价」SHALL 写成「起草询价」（新页面上的按钮名），不投提醒里的「No-Go」SHALL 写成不投；规则、位置与其余字段 SHALL 不变。开关关着时 SHALL 与改动前逐字相同。

#### Scenario: 下一步卡
- **WHEN** 开关开着与关着时分别读一个可以发询价、投标决定是不投的项目的「下一步」卡
- **THEN** 开着时写「起草询价」与「投标决定是不投（2026年11月10日定的）」，规则相同；关着时与直接组装的卡逐字相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`）

### Requirement: 英文守卫
系统 SHALL 有一个守卫测试：扫描新页面的组件源码（界面文字与面向人的属性）、新页面的文案常量、zh-copy 的全部文案，以及专业模式五块中文那一边的界面文字，出现连续 3 个以上英文字母、且不在白名单里的就失败并指出文件与行。白名单 SHALL 只含：币种代码、贸易术语、海关编码、价格表单位、加拿大税名、文件格式、品牌与软件名、给客户的报价单的英文部分，每项写明来源。「No-Go」「RFQ」这类短写法 SHALL 另列禁止。

#### Scenario: 守卫
- **WHEN** 运行守卫测试；另在新页面的一句文案里写进「Pricing Method」或「No-Go」
- **THEN** 现在的代码通过；写进去以后失败并指出是哪个文件哪一行（`npx tsx src/lib/bid-page-v2/__tests__/zh-guard.test.ts`；专业模式：`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`）

### Requirement: 开关关着时逐字不变
开关关着（含组织不在名单里）时，专业模式页的五块、原标签表、模板函数不传参数的输出、改版前入口的新建、专业模式接口的报错与分析、项目页「下一步」卡、询价入口与送审的说明 SHALL 与改动前逐字节相同；Muse 的文案在开关开着、关着时都 SHALL NOT 改变。

#### Scenario: 开关关
- **WHEN** 开关没设，静态渲染专业模式五块（不传中文标记）、读原标签表与模板、经真实路由调专业模式接口、「下一步」卡、询价入口与送审
- **THEN** 与 main 上录下的输出相同（`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`；`npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts`；接口：`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`）
