# tender/analysis-package-inputs Specification

## Purpose
规定招标文件包由哪些文件组成：只纳入用户经项目文件上传进来的文件，外加来源没有值或为库里默认值「外部链接」、但有存储内容且不在系统生成目录下的旧文件（旧数据兜底）。系统自己生成的文件、报价导入的供应商报价、外部系统带来的没有内容的外部链接都不算招标文件。就绪判断、内容指纹与覆盖计数只算纳入的文件；读招标全文的其它地方（包括 agent「标书分析」技能的完整性判定与调研树条款员）用同一口径；已经误纳入这些文件的旧分析要写明它们不该在里面。

## Requirements

### Requirement: 招标文件包只纳入用户上传的文件与兜底纳入的旧文件

系统为一个项目确定招标文件包时，SHALL 只从以下两类文件里选：来源为「用户上传」的文件；来源没有值或恰好为库里的默认值「外部链接」（空串、大小写不同都算别的来源值）、有存储内容（存储地址或内容指纹去掉首尾空白后不为空）、且存储地址（没有时取文件链接）不在系统生成目录（`/generated/`、`/quote-imports/`）下的旧文件。这一规则对所有入口都适用：一键 AI 分析建分析清单、分析面板的「分析投标文件」与「重新分析当前投标文件包」、上传之后的自动入队、执行摘要计算当前文件包。纳入文件的既有规则不变：文件类型、解析状态、单文件页数上限、只作补遗的文件、内容指纹、按标题判角色。

#### Scenario: 生成的国内供应商简报不再被当成主文件（12-3 复现）
- **WHEN** 一个投标项目有两份上传的招标 PDF「RFP Window Coverings.pdf」「Pricing Form.pdf」（已解析、有内容指纹；按标题分别判为主文件与报价），另有一份「一键生成文档」生成的「China Supplier Sourcing Brief v1」（PDF、已解析、有内容指纹）
- **THEN** 文件包只有两份上传文件，没有生成文件
- **AND** 被判为主文件的只有「RFP Window Coverings.pdf」，不出现「两份以上文件被判为主文件」的分类歧义提示
- **AND** 改动前同一项目的文件包含有这份生成文件，并出现分类歧义提示
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（隔离库；同一测试在改动前的代码上失败）

#### Scenario: 一键 AI 分析与旧流程入队都不含生成文件
- **WHEN** 项目有两份上传的「RFP Window Coverings.pdf」「Addendum 1.pdf」和一份生成的「China Supplier Sourcing Brief v1」（已解析、有内容指纹、有页面），对它发起一键 AI 分析，或者走旧流程入队
- **THEN** 一键 AI 分析在校验输入这一步建的分析清单只有两份上传文件
- **AND** 旧流程新建的分析记录只含这两份上传文件
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-workforce/__tests__/t1b-integration.test.ts` 通过

#### Scenario: 旧数据兜底纳入没有写来源的旧上传
- **WHEN** 项目里有一份来源为「外部链接」的旧文件，它有存储地址与内容指纹，存储地址不在系统生成目录下；另有一份来源为「外部链接」、只有内容指纹、文件链接不在系统生成目录下的旧文件
- **THEN** 两份都进文件包，与上传文件走相同的纳入规则
- **AND** 覆盖清单把它们计入「上传 N」，agent「标书分析」技能把它们照上传文件纳入
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（第 2 组「旧数据兜底」）

#### Scenario: 兜底不纳入系统生成目录下的文件与没有内容的外部链接
- **WHEN** 项目里有一份来源为「外部链接」、存储在 `/generated/` 下的文件（没有内容指纹、存储里真有这个文件），以及一份来源为「外部链接」、既没有存储地址也没有内容指纹的外部链接
- **THEN** 两份都不进文件包；前一份的内容指纹仍为空
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

### Requirement: 系统生成的文件与没有内容的外部链接不进文件包

以下文件 SHALL NOT 进入文件包：「一键生成文档」与其它生成入口产出的文件（投标分析师备忘录、供应商询价单、内部项目分析、同事执行任务单、RFI 问题清单、投标文件起草，以及已停用的国内供应商简报、供应商技术确认表留下的旧文件）；客户报价 PDF；投标准备清单；报价工具导入的供应商报价；外部系统建项带来的没有存储内容的外部链接；存储在系统生成目录下的文件；来源既不是「用户上传」、也不是没有值或「外部链接」的任何文件。文件包为空时，「重新分析当前投标文件包」SHALL 提示先看文件清单里「未纳入」的原因、还没上传的再上传招标文件，SHALL NOT 预设项目「还没有」上传，也 SHALL NOT 只回「需 parse 完成且有内容指纹」。

#### Scenario: 报价导入的供应商报价不进文件包
- **WHEN** 项目里有一份经报价工具导入的供应商报价表（xlsx、已解析、有内容指纹）和一份上传的招标 PDF
- **THEN** 文件包只有上传的招标 PDF
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（第 1 组「12-3 复现」）

#### Scenario: 外部链接文件不再让整次分析失败
- **WHEN** 外部系统建项时带来一份文件类型为 pdf 的外部链接（没有存储内容、没有内容指纹、待解析），项目另有一份上传的招标 PDF（已解析、有内容指纹）
- **THEN** 在要求「不缺内容指纹」的入口（一键 AI 分析、分析投标文件、重新分析、上传后与就绪后的自动入队）上，文件包只有上传的那份，不因「缺少内容指纹」失败
- **AND** 改动前，同一项目在要求「不缺内容指纹」时确定文件包，报「投标 PDF 缺少内容指纹」
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（第 1 组；同一测试在改动前的代码上失败）

#### Scenario: 项目里只有系统生成的文件
- **WHEN** 项目里只有生成文件和投标准备清单，没有上传文件
- **THEN** 文件包为空，系统不建分析记录
- **AND** 各入口给出「没有可分析的投标文件」一类的结果：旧流程入队原因为「没有文件包」；一键 AI 分析在校验输入这一步以「项目内没有可分析的投标文件」结束；「重新分析当前投标文件包」返回「没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。」
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

#### Scenario: 上传了招标文件、但全被排除
- **WHEN** 项目里唯一一份上传的文件超过包分析的单文件页数上限、解析失败，或格式不支持（如 jpg），对它点「重新分析当前投标文件包」
- **THEN** 返回「没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。」，不说「还没有」；覆盖清单把这份文件列为未纳入并写明原因
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（第 3 组）

#### Scenario: 判定的真值表
- **WHEN** 对来源、存储地址、文件链接、内容指纹的各种组合做判定（四种系统来源、未知来源、大小写不同的「Upload」、兜底的各种组合）
- **THEN** 只有来源恰好为「用户上传」，或满足兜底三个条件的旧文件判为招标文件包的文件
- **AND** 测试 `npx tsx src/lib/files/__tests__/document-source.test.ts` 通过

### Requirement: 就绪判断与内容指纹只算文件包里的文件

自动入队判断文件包是否就绪时，系统 SHALL 只看文件包认的文件。其余文件不论处在哪种解析状态，SHALL NOT 让结果变成「仍在处理」或「缺内容指纹」，也 SHALL NOT 计入就绪的文件数。文件包的内容指纹 SHALL 只由纳入的文件算出。在项目里生成文件、生成投标准备清单、生成客户报价 PDF、导入供应商报价，都 SHALL NOT 改变文件包的内容指纹，SHALL NOT 让执行摘要把现有分析显示为过期。选文件时，系统 SHALL NOT 读取文件包以外的文件的存储内容，SHALL NOT 给它们补写内容指纹。

#### Scenario: 待解析的外部链接不挡就绪
- **WHEN** 项目有一份已解析的上传 PDF 和一份待解析的外部链接 PDF
- **THEN** 就绪判断为已就绪，文件数为 1
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-ready.test.ts` 通过

#### Scenario: 分析完成之后再生成文件
- **WHEN** 一份分析完成之后，在「一键生成文档」里生成一份文件
- **THEN** 当前文件包的内容指纹仍等于这份分析的指纹，执行摘要不把它显示为过期
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（第 1 组）

#### Scenario: 不给生成文件补写内容指纹
- **WHEN** 一份生成文件没有内容指纹、有存储地址且存储里真有这个文件
- **THEN** 确定文件包之后，这份文件的内容指纹仍为空，也不在文件包里
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

#### Scenario: 已经纳入生成文件的旧分析显示为过期
- **WHEN** 项目的最新一份分析处在等待审核或已批准，它的文件清单里有生成文件，项目的上传文件没有变，且项目里至少有一份文件包认的文件
- **THEN** 当前文件包的内容指纹与这份分析的指纹不同，执行摘要把这份分析显示为过期（等待审核与已批准两种都是）
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

#### Scenario: 旧流程自动入队对受影响项目只多建一份
- **WHEN** 组织没有把自动入队改派到一键 AI 分析，旧流程的自动入队开关开着
- **AND** 项目的最新分析（等待审核或已批准）清单里有生成文件
- **AND** 项目此前没有任何一份分析的文件包指纹等于当前文件包的指纹
- **AND** 文件流水线处理完毕，触发自动入队
- **THEN** 新建一份只含文件包里文件的完整分析
- **AND** 这一份还在进行或等待审核时再触发自动入队，复用这一份，不再新建
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

### Requirement: 覆盖清单的计数与新分析的文件列表一致

招标分析的覆盖清单「上传 N · 纳入分析 M」SHALL 只计文件包认的文件（用户上传的文件与兜底纳入的旧文件）；来源为「用户上传」的文件与系统生成的文件的计数与改动前相同。新建的分析，其文件列表里 SHALL 只有文件包认的文件，覆盖清单不计的文件 SHALL NOT 出现在文件列表里。

#### Scenario: 混合来源的项目
- **WHEN** 项目有 2 份上传的招标 PDF、1 份生成文件、1 份报价导入文件、1 份投标准备清单、1 份没有内容的外部链接，对它新建一份分析并完成
- **THEN** 覆盖清单为「上传 2 · 纳入分析 2」，分析的文件列表恰好是这 2 份上传文件
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts` 通过

### Requirement: 读招标全文的其它地方用同一口径

以下读取 SHALL 只取文件包认的文件：生成项目情报时交给模型的文件（先按同一口径过滤，再取前 10 份）；分析师备忘录（v2）的全文语料；agent「标书分析」技能交给模型分析的文件；调研树条款员读的招标页（经同一技能的文件包取页）。在技能的文件清单里，系统生成的文件（四种系统来源，或存在系统生成目录下的）与来源是别的值（空串、大小写不同、未知值）的文件 SHALL 标排除、原因为 `SYSTEM_GENERATED`；没有存储内容的外部链接 SHALL 标排除、原因照旧按角色与解析状态给出；文件包认的文件的判定 SHALL 与改动前相同。业主回复匹配 SHALL 只在来源为「用户上传」的文件里找候选，与改动前相同。

#### Scenario: agent 标书分析技能排除生成文件与报价导入
- **WHEN** 技能的文件清单里有一份上传的招标文件、一份生成文件、一份报价导入文件、一份投标准备清单、一份没有内容的外部链接
- **THEN** 生成文件、报价导入、投标准备清单被标为排除，原因 `SYSTEM_GENERATED`；外部链接被标为排除，原因不是 `SYSTEM_GENERATED`；上传的招标文件照旧纳入
- **AND** 测试 `npx tsx src/lib/tender-understanding/__tests__/input-completeness.test.ts` 通过

#### Scenario: 已被解析过的生成文件不进备忘录语料与项目情报
- **WHEN** 项目里先有 10 份已解析的生成文件、后有 1 份上传的招标文件，或一份生成文件此前已被页级解析过（有页面行与正文），之后刷新项目情报或生成分析师备忘录
- **THEN** 交给模型的项目情报提示里有上传文件、没有生成文件与报价导入的正文；备忘录深读的提示里没有生成文件、客户报价合计与报价导入的页面
- **AND** 因为语料不再含这些页面，语料变了的项目下次生成备忘录时整篇重新深读
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（项目情报打到本机假模型服务，备忘录注入假的模型调用）

#### Scenario: 调研树条款员不读系统生成文件的页面
- **WHEN** 项目里有两份上传的招标 PDF、一份正文含「我方报价」的内部项目分析、一份客户报价 PDF、一份报价导入表，条款员取招标页
- **THEN** 取到的页只来自两份上传文件
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

### Requirement: agent「标书分析」技能的完整性判定不计系统生成的文件

agent「标书分析」技能判定文件包是否完整时，系统生成的文件（排除原因为 `SYSTEM_GENERATED` 的）SHALL NOT 计入相关文档数与补遗数，SHALL NOT 让完整性结论变成「不完整」，SHALL NOT 出现在「不完整」的原因里；它们 SHALL 照旧列在交给模型的文件清单里、标为排除，总文件数与排除数照实计入。没有存储内容的外部链接 SHALL 照旧计入相关文档与补遗，与改动前相同。只有上传文件时，完整性判定 SHALL 与改动前相同。没有可分析的文件、且判定为完整时，技能 SHALL 说明已上传的文件可能读不出文字或不是招标文件，并提示在「项目文件」上传招标文件，SHALL NOT 预设项目还没上传。

#### Scenario: 上传文件齐全、另有系统文件时判为完整
- **WHEN** 技能的文件清单里有一份上传的招标 PDF（有正文）、一份被页级解析过的生成文件「China Supplier Sourcing Brief v1」（有正文）、一份被页级解析过的报价导入表（正文含单价）、一份投标准备清单
- **THEN** 完整性结论为完整，相关文档数为 1，纳入分析的文档数为 1
- **AND** 结果的局限说明里没有「相关文档 N 份中仅 M 份纳入分析」
- **AND** 测试 `npx tsx src/lib/tender-understanding/__tests__/input-completeness.test.ts` 通过（同一用例在改动前的代码上失败）

#### Scenario: 生成文件正文像补遗时不算补遗
- **WHEN** 一份生成文件的正文含「Addendum No. 1」，项目另有一份上传的招标 PDF
- **THEN** 补遗覆盖率不因这份生成文件低于 1，「不完整」的原因里没有补遗
- **AND** 测试 `npx tsx src/lib/tender-understanding/__tests__/input-completeness.test.ts` 通过

#### Scenario: 外部系统建项的项目照旧提示不完整
- **WHEN** 项目里有一份上传的 RFP，另有两份外部系统建项带来、待解析的外部链接 PDF「Tender Notice.pdf」「Addendum No. 2.pdf」；或者项目里只有这类外部链接
- **THEN** 完整性结论为不完整，补遗覆盖率为 0（与改动前相同）；只有外部链接时技能回复「不完整」那一条（未找到可分析的招标正文，见清单排除原因）
- **AND** 测试 `npx tsx src/lib/tender-understanding/__tests__/input-completeness.test.ts` 通过（完整性结论）；技能回复那半条由 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 第 3 组「只有外部链接」断言

#### Scenario: 项目里只有系统文件
- **WHEN** 技能的文件清单里只有生成文件与投标准备清单
- **THEN** 完整性结论为完整、纳入分析的文档数为 0，技能回复「未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）」，不写「不完整」
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

#### Scenario: 上传的扫描件读不出文字
- **WHEN** 项目里唯一一份上传的 PDF 是没有文字层的扫描件（已解析、没有正文）
- **THEN** 技能回复同上一条，说明已上传的文件可能读不出文字，不预设还没上传
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（第 3 组）

### Requirement: 旧分析里不该纳入的文件写明

分析详情接口返回的文件列表里，文件包不认的文件 SHALL 带角色标签「不是上传的招标文件（重新分析后不再纳入）」，SHALL NOT 标「主文件」或其它招标文件角色。文件包认的文件的角色标签 SHALL 与改动前相同：补遗、附件、报价、表格、图纸、未分类、主文件。分析记录里保存的角色值不改。分析面板 SHALL 用与「未纳入」那几行相同的琥珀色显示带这个标签的行。

#### Scenario: 打开 12-3 那份旧分析
- **WHEN** 打开一份文件清单里有「China Supplier Sourcing Brief v1」（生成文件，记录时角色为主文件）的旧分析
- **THEN** 文件列表里这一行显示「China Supplier Sourcing Brief v1 · 不是上传的招标文件（重新分析后不再纳入）」，返回的角色值仍是主文件
- **AND** 两份上传文件的标签与改动前相同
- **AND** 分析面板上这一行是琥珀色
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过（经真实的分析详情接口处理函数）；`npx tsx src/lib/files/__tests__/document-source.test.ts` 通过（面板的源码断言）

### Requirement: 系统生成文件里的我方报价与估值不经文件包进入分析

部分系统生成的文件写有我方报价、预估金额、中标价或报价合计：「内部项目分析」写前三项，客户报价 PDF 写报价合计。这些内容 SHALL NOT 经招标文件包进入：分析结果（事实、要求、章节、澄清、交付物）、综合解读、分析师备忘录的全文语料、项目情报交给模型的输入、agent「标书分析」技能交给模型分析的文件、调研树条款员读的招标页。分析详情接口对文件包不认的文件 SHALL 只改角色标签的值，不新增字段；SHALL NOT 返回这些文件的正文、来源值、存储地址或内容指纹。

#### Scenario: 内部项目分析不进分析
- **WHEN** 项目里有一份「内部项目分析 v1」（PDF、已解析，正文含「我方报价：…」「中标价：…」）和一份上传的招标 PDF，对项目发起分析
- **THEN** 分析清单里没有这份内部项目分析，按清单交给分析器的页面里也没有它的页面
- **AND** 测试 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts` 通过

#### Scenario: 分析详情接口不带出来源与正文
- **WHEN** 打开一份文件清单里有非上传文件的旧分析
- **THEN** 接口返回的文件列表里每一项的字段与改动前相同（文档编号、角色、角色标签、标题、页数），没有来源值、存储地址、内容指纹或正文
- **AND** 测试 `npx tsx src/lib/files/__tests__/document-source.test.ts` 与上面的隔离库测试通过

### Requirement: 只有项目文件上传接口把文件记为用户上传

项目文件上传接口写入的文件 SHALL 记为用户上传，存储地址 SHALL NOT 在系统生成目录下。以下写入文件的入口 SHALL NOT 把文件记为用户上传：一键生成与其它生成入口、客户报价 PDF、投标准备清单、报价工具导入、外部系统建项。外部系统建项不写来源时，沿用库里的默认值「外部链接」，SHALL NOT 写存储地址与内容指纹。

#### Scenario: 写入入口的来源值
- **WHEN** 检查六个写入文件的入口
- **THEN** 只有项目文件上传接口写「用户上传」
- **AND** 生成文件写 `generated` 并存在 `/generated/` 下，客户报价 PDF 写 `generated_customer_quotation` 并存在 `/generated/` 下，投标准备清单写 `ai_checklist` 且没有存储地址，报价导入写 `quote_import` 并存在 `/quote-imports/` 下
- **AND** 外部系统建项不写来源、存储地址与内容指纹
- **AND** 测试 `npx tsx src/lib/files/__tests__/document-source.test.ts` 通过
