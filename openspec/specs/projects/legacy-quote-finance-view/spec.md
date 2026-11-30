# projects/legacy-quote-finance-view Specification

## Purpose
旧报价单（列表、详情、新建 / 修改 / 删除、AI 审查与起草、编辑器、Excel 导出）、智能体报价技能、问青砚两个报价工具与审计日志详情：谁能看内部成本、成本价与利润率，谁能改，被拒时返回什么，不输出什么，界面写什么。判定与成本核算、报价引擎同一个财务查看权。报价单 PDF 不在本能力内（FIX-26a 的 `projects/legacy-quote-pdf`）。

## Requirements

### Requirement: 旧报价单的查看与编辑口径
旧报价单的接口、编辑器、Excel 导出与报价 AI SHALL 先过项目读权限，再按与成本核算、报价引擎相同的财务查看权判定能不能看内部数字：平台超级管理员、持组织范围 `project.finance.manage` 或 `project.finance.read` 的人、项目负责人。项目没有组织、或授权查询出错时 SHALL 只认负责人与平台超级管理员，出错时响应 SHALL 带 `hintReason: "unconfirmed"`，项目负责人是导入用的系统账号时不能编辑的人 SHALL 带 `hintReason: "no_owner"`。能编辑 SHALL 是能看且（是平台超级管理员、持组织范围 `project.finance.manage` 的人或项目负责人——不含只持 `project.finance.read` 的人；或项目角色带成本写权限）。

#### Scenario: 九种身份
- **WHEN** 只读成员（viewer）、不是负责人的项目管理员、operator、不是项目成员也没有财务键的组织管理员、只在分配范围持 `project.finance.read` 的投标同事、持组织范围 `project.finance.read` 且项目角色为 viewer 的成员、持组织范围 `project.finance.read` 且项目角色为 operator 的成员、项目负责人、平台超级管理员分别读同一份旧报价单
- **THEN** 前五人的 `capabilities` 为 `{ canViewInternal: false, canEdit: false }`，第六人为 `{ canViewInternal: true, canEdit: false }`，后三人为 `{ canViewInternal: true, canEdit: true }`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

#### Scenario: 判定出错与项目没有组织
- **WHEN** 授权查询抛错；或项目没有组织
- **THEN** 负责人与平台超级管理员（没有组织时也是两者都）仍能看、能编辑，其余人都不能；出错时带 `hintReason: "unconfirmed"`，没有组织时不调用授权查询（`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts`）

### Requirement: 报价单列表不带利润率
`GET /api/projects/{项目}/quotes` SHALL 只列所属组织为空的旧报价单，SHALL NOT 列出报价引擎、逐行报价、只报总价建的报价（与旧接口对它们 409 同一口径）。响应 SHALL 对所有人多带 `capabilities`（`canViewInternal`、`canEdit`）。没有财务查看权的人：每份报价的 `profitMargin` SHALL 为 `null`，响应 SHALL 带 `costHidden: true`；`totalAmount`、标题、状态、版本、行数等其它字段 SHALL 照旧。有财务查看权的人每份旧报价单的字段 SHALL 与改动前相同。

#### Scenario: 只读成员与负责人读列表
- **WHEN** 项目里有一份旧报价单（利润率 23.45）、一份报价引擎的报价、一份逐行报价和一份只报总价，只读成员与项目负责人分别读列表
- **THEN** 两人都只拿到那份旧报价单；只读成员的 `profitMargin` 是 `null`、带 `costHidden: true`、`totalAmount` 与负责人看到的相同；负责人的 `profitMargin` 是 23.45，没有 `costHidden`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: 报价单详情只返回旧报价单字段
`GET /api/projects/{项目}/quotes/{报价}` 与修改成功的返回 SHALL 只含：报价头（标题、模板、币种、贸易方式、付款条款、交期、有效期、MOQ、原产地、状态、版本）、小计、总额、内部成本、利润率、内部备注、AI 草稿与审查原文、是否 AI 生成、关联询价、创建人与时间，行项（顺序、类别、品名、规格、单位、数量、单价、合计、备注、成本价、是否内部行），以及 `capabilities`。没有财务查看权时内部成本、利润率、内部备注、AI 草稿与审查原文、每行成本价 SHALL 为 `null`，并带 `costHidden: true`。

#### Scenario: 只读成员读详情
- **WHEN** 旧报价单每行成本价 17.31、内部成本 91,234.56、利润率 23.45、存有 AI 草稿，只读成员读详情
- **THEN** 报价头、行项的品名、数量、单价、合计与负责人看到的相同；内部成本、利润率、内部备注、AI 草稿与审查原文、每行成本价都是 `null`，带 `costHidden: true`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`；`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts`）

### Requirement: 旧报价单接口不处理报价引擎的报价
所属组织不为空的报价（报价引擎、逐行报价、只报总价建的）经旧报价单的读详情、修改、删除与 AI 审查接口时，系统 SHALL 返回 409「这份报价是在新版报价里做的，旧报价单打不开它。」并带报价页地址 `href`，SHALL NOT 写库、SHALL NOT 调模型。判定顺序 SHALL 是项目读权限、报价不存在或不属于本项目 404、报价引擎的报价 409，再判编辑权或财务查看权（只读成员动引擎报价也是 409）。

#### Scenario: 负责人用旧接口改引擎报价
- **WHEN** 项目负责人对一份报价引擎的报价、一份逐行报价、一份只报总价（目标毛利已存进定价比例）分别调旧接口的详情、`PATCH`（带行项与 `status: "approved"`）、`DELETE` 与 AI 审查
- **THEN** 三份报价的四次请求都是 409 与那句话、带 `href`，详情的响应里没有定价比例与目标毛利；这三份报价的行项、状态、成本列与定价比例与请求前相同；本机假模型服务没有收到请求；另一个项目里的报价引擎的报价经本项目旧接口是 404、不带 `href`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: 新建、修改、删除旧报价单要能编辑
新建（`POST …/quotes`）、修改与确认（`PATCH …/quotes/{报价}`）、删除（`DELETE …/quotes/{报价}`）、保存 AI 草稿（`POST …/quotes/save-ai-draft`）对不能编辑的人 SHALL 返回 403「没有改动：你不是本项目负责人，不能新建、修改、确认或删除报价单。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。」，SHALL NOT 写库。项目没有真人负责人时后一句 SHALL 换成「这个项目还没有指定负责人，请找组织管理员在项目成员里把做报价的同事设为主负责人。」；授权查询出错时整句 SHALL 换成「没有改动：暂时无法确认你的查看权限，请稍后刷新。」。能编辑的人 SHALL 与改动前相同（删除仍只限草稿）。

#### Scenario: 只读成员与不是负责人的项目管理员改报价
- **WHEN** 只读成员、不是负责人也没有财务键的项目管理员分别新建报价、把一份旧报价单的单价改掉并确认、删除一份草稿
- **THEN** 都是 403 与那句话；报价份数、那份报价的行项、成本列与状态、那份草稿都与请求前相同（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

#### Scenario: 负责人照常修改
- **WHEN** 项目负责人改一份旧报价单的行项并确认
- **THEN** 返回 200，状态为已确认，内部成本与利润率按新行项重算，返回里带成本，没有 `costHidden`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: 旧报价单的行都是客户行
旧报价单的修改（`PATCH …/quotes/{报价}` 带行项时）SHALL 把每一行存成非内部行（「是否内部行」为否），SHALL NOT 采用请求里带的「是否内部行」的值；其余行项字段 SHALL 照旧按请求保存。旧报价单的编辑器、PDF、Excel 与合计 SHALL 照旧把全部行当客户行处理。

#### Scenario: 请求里把一行标成内部行
- **WHEN** 项目负责人保存一份旧报价单，两行里一行带「是否内部行」为是
- **THEN** 返回 200；库里与返回里两行的「是否内部行」都为否，其余字段与请求相同，合计按两行算（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: 报价 AI 只给有资格的人
`POST …/quotes/{报价}/ai/review` SHALL 只对有财务查看权的人调用模型；没有的人 SHALL 得到 403「AI 审查用到的成本和利润率只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。」（后半句与下一句同样按 `hintReason` 换）。`POST …/quotes/ai/generate-draft` SHALL 只对能编辑的人调用模型；不能编辑的人 SHALL 得到 403「没有生成：你不是本项目负责人，不能用 AI 起草报价单。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。」（后一句按上一条同样换）。被拒时 SHALL NOT 调模型。有资格的人的模型输入与返回 SHALL 与改动前相同。

#### Scenario: 被拒的 AI 请求不调模型
- **WHEN** 只读成员调 AI 审查与 AI 起草，项目负责人再各调一次
- **THEN** 只读成员两次 403 与对应那句话，本机假模型服务没有收到请求；负责人两次 200，假模型服务各收到一次、系统提示与用户提示都与改动前逐字相同（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: 没有财务查看权时旧报价单不带出的内容
对没有财务查看权的人，报价单列表、详情、修改返回与报价 AI 两个接口的返回 SHALL NOT 含内部成本、每行成本价、利润率（含报价引擎写进同一张表的毛利率）、内部备注、AI 草稿与审查原文。对任何人，旧报价单详情 SHALL NOT 含报价引擎的估算成本、毛利、毛利率、加成、成本分解、情景、定价方式与比例、客户抬头与条款快照，也 SHALL NOT 含行项的内部溯源。

#### Scenario: 响应里搜不到成本数字
- **WHEN** 旧报价单成本价 17.31、内部成本 91,234.56、利润率 23.45，引擎报价快照里估算成本 87,654.32；只读成员与不是成员的组织管理员读列表、读详情，并调两个 AI 接口
- **THEN** 每个响应的 JSON 里都搜不到 17.31、91234.56、23.45、87654.32；负责人读这份引擎报价的旧接口详情得到 409，任何人的旧接口详情里都没有 `summaryJson`、`engineJson`、`pricingRate`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: Excel 导出按财务查看权分两种
有财务查看权的人导出的 Excel SHALL 是内部成本表：两张表的首行 SHALL 都写「内部成本表（含成本和利润率，不要发给客户）」，含内部成本、利润率两行与「成本价（内部）」一列，文件名末尾 SHALL 带「_内部成本表」，其余与改动前相同；导出菜单 SHALL 写「导出内部成本表（Excel）」。没有财务查看权的人导出的 Excel SHALL NOT 含内部成本、利润率与成本价，首行 SHALL 写「报价单信息」，菜单 SHALL 写「导出 Excel」。导出菜单的 PDF 项 SHALL 写「导出客户报价单（PDF）」；已确认报价单的顶部摘要 SHALL 用同样的名字说能导出什么。

#### Scenario: 两种 Excel
- **WHEN** 同一份报价单分别按能看成本与不能看成本生成 Excel 内容
- **THEN** 前者两张表首行是那句内部成本表、有内部成本、利润率与成本价一列、文件名带「_内部成本表」；后者首行是「报价单信息」，没有这三样，其余单元格与前者相同；展开的导出菜单在两种情况下分别写「导出客户报价单（PDF）」「导出内部成本表（Excel）」与「导出客户报价单（PDF）」「导出 Excel」（`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts`）

### Requirement: 编辑器与报价管理区块的显示
没有财务查看权时编辑器 SHALL 在顶部写「报价单的内部成本和利润率只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。」，SHALL NOT 显示成本价一栏、内部成本、利润率、「AI 深度审查」与「内部成本表」入口，规则检查 SHALL NOT 出利润率检查项。不能编辑时编辑器 SHALL 只读并写不能编辑那句（不带「没有改动：」），SHALL NOT 显示保存、确认、AI 起草与 AI 自动流，SHALL NOT 自动请求模板推荐，模板与检查项的「应用」SHALL 不可点，空报价单与空行项表 SHALL NOT 提示「可手动添加 / AI 生成」；报价管理区块 SHALL NOT 显示「新建报价」并写同一句，空列表 SHALL NOT 引人去创建。版本历史抽屉的那一节 SHALL 叫「旧版报价单」，为空时写「暂无旧版报价单。新版报价在报价区查看。」。

#### Scenario: 四种状态
- **WHEN** 编辑器分别收到看不到成本且不能编辑的详情、能看不能编辑的详情、已确认且看不到成本的详情、能看能编辑的详情
- **THEN** 第一种有两句话、没有成本价一栏、内部成本、利润率、保存、AI 起草与 AI 审查；第二种有成本、只有不能编辑那句、没有保存与 AI 起草、有 AI 深度审查；第三种顶部写「可导出客户报价单（PDF）、Excel」；第四种与改动前一样（`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts`）

### Requirement: 编辑器与报价管理区块遇到失败时写原因
编辑器读取失败时 SHALL 写「打不开这个报价单：」加接口给的原因（网络连不上时写「网络连不上，请检查网络后刷新。」），SHALL NOT 显示空白表单；报价引擎的报价（409）SHALL 用中性底色直接写那句 409（不重复「打不开」）并给「用专业模式打开」。保存、确认、AI 起草、AI 审查与新建报价单没成功时 SHALL 写接口给的原因（保存 / 确认被拒且没有原因时写「没有保存：你现在没有修改这份报价单的权限……填的内容还留在页面上……」），SHALL NOT 清空填的内容、SHALL NOT 刷新「上次保存」。报价管理区块读不出列表时 SHALL 写「报价单列表没读出来，请刷新。」，SHALL NOT 当成「暂无报价单」。

#### Scenario: 读取失败与 409
- **WHEN** 编辑器的读取结果分别是 403「无权查看该项目」、引擎报价的 409、网络断、读取中
- **THEN** 前三种写原因（403 红底「打不开这个报价单：无权查看该项目」；409 中性底色写那句并有「用专业模式打开」；网络断写那句中文，不直出英文），都没有空白表单；读取中只转圈（`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts`）

### Requirement: 智能体报价技能按执行的人判
报价技能（问青砚 `project_bid_quote`、智能体任务、投标准备流程与一键投标方案的报价步骤）SHALL 按执行这一步的人判财务查看权（停用账号、以岗位预览身份执行的都按实际身份判）。审查指定的报价不属于本项目时 SHALL 返回「报价单不存在」；不指定时 SHALL 只取本项目最新一份旧报价单；指定报价引擎的报价时 SHALL 返回「这份报价是在新版报价里做的，旧报价单打不开它。请在专业模式里打开。」且 SHALL NOT 调模型。没有财务查看权时审查 SHALL NOT 调模型，结果 SHALL NOT 含成本价、内部成本、利润率与利润率检查项，带 `costHidden: true`，摘要末尾 SHALL 写明没做 AI 审查与利润率检查及原因；起草 SHALL 跳过（不调模型、不写库，成功并带 `skipped` 与 `costHidden`），摘要「跳过报价草稿：……」按 `hintReason` 换句，后续步骤 SHALL 照跑。

#### Scenario: 只读成员经问青砚审查与起草
- **WHEN** 只读成员经 `project_bid_quote` 审查本项目报价、审查另一个项目的报价 ID、起草报价；负责人再审查一次、审查一份报价引擎的报价、不指定报价审查
- **THEN** 第一次成功、没有 AI 审查、规则检查里没有利润率、带 `costHidden`、摘要末尾写明原因；第二次「报价单不存在」；第三次跳过与那句话；三次假模型服务都没收到请求；负责人审查假模型服务收到一次、结果里有利润率检查；审查引擎报价得到那句话、不调模型；不指定时取的是旧报价单（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

#### Scenario: 一键投标方案里看不到成本的人
- **WHEN** 不是负责人、没有财务键的项目管理员执行「报价草稿 → 邮件草稿」两步
- **THEN** 报价那步成功、摘要「跳过报价草稿：……」，邮件那步照跑，任务完成、发一条完成通知，报价那步没调模型（`NODE_ENV=test npx tsx src/lib/projects/__tests__/intel-bidpackage-access-db.isolated.test.ts`）

### Requirement: 问青砚报价工具先查项目读权限
问青砚 `project_bid_quote` 与 `project_get_project_quotes` SHALL 先按项目读权限判调用者（平台超级管理员；项目已分发且是负责人、组织管理员或项目 active 成员），不过时 SHALL 返回「项目不存在或不属于当前组织」且 SHALL NOT 读报价、SHALL NOT 调模型。没有组织的老项目：`project_get_project_quotes` 对所有人（含平台超级管理员）SHALL 返回这句；`project_bid_quote` 只有平台超级管理员例外。`project_get_project_quotes` SHALL 照旧列出本项目全部报价（含报价引擎的），对没有财务查看权的人每份的 `profitMargin` SHALL 为 `null`、带 `costHidden: true` 与一句为什么，小计与总额 SHALL 照旧；有财务查看权的人（含能看不能编辑的人）SHALL 与改动前相同。

#### Scenario: 普通组织成员与只读成员查报价
- **WHEN** 不是项目成员的普通组织成员、只读成员、项目负责人分别调 `project_get_project_quotes`
- **THEN** 第一人得到「项目不存在或不属于当前组织」；只读成员拿到总额、`profitMargin` 为 `null`、带 `costHidden` 与那句话；负责人与能看不能编辑的会计岗拿到利润率 23.45（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: 审计详情不给没有财务查看权的人看成本与毛利
`GET /api/audit-logs/{id}` SHALL 在原有权限检查之后，对带项目的行与目标类型在项目财务名单里（报价 / 报价引擎、成本导入、项目财务、Muse 账本行）的行按财务查看权判定（带项目时按该项目，不带项目时只认平台超级管理员与持组织范围财务键的人）；不带项目又不在名单里的行 SHALL 与改动前相同。没有的人：`beforeData` / `afterData` 里（含嵌套对象与数组）成本、毛利、落地价类的键 SHALL 置为 `null`；有值被置空时响应 SHALL 带 `costHidden: true` 与被置空的键路径，没有命中的记录 SHALL 与改动前形状相同；这类键 SHALL 包括写死清单里的键、键名含 cost、margin、markup、profit、landed（不分大小写）的键，以及拆词后含 gm、gp、expense、spend 的键（编号与时间键除外）。动作、操作人、时间、目标与其余键 SHALL 照旧，卖价 SHALL 照旧。有财务查看权的人 SHALL 与改动前相同。

#### Scenario: 另起新版的审计
- **WHEN** 报价引擎的一份报价另起新版后（审计里记着原版估算成本与毛利率，即改动前写下的历史行），不是负责人也没有财务键的项目管理员、组织管理员、项目负责人、持组织范围 `project.finance.read` 的组织管理员、平台超级管理员、只读成员分别读这条审计详情
- **THEN** 前两人 200、`beforeData` 里原版估算成本与毛利率为 `null`、卖价照旧、带 `costHidden: true`、被置空的键路径与那句话；负责人、持财务键的组织管理员与平台超级管理员读到原值、没有 `costHidden`；只读成员仍 403（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

#### Scenario: 不带项目的审计按名单判
- **WHEN** 组织管理员与组织管理员 + accounting 读一条不带项目、目标类型是项目财务（`project_budget_version`）的审计，组织管理员再读一条不带项目的销售报价折扣设置（`quote_discount_settings`，带 `costRates`）审计
- **THEN** 项目财务那条：组织管理员看到成本置空与不提项目负责人的那句，组织管理员 + accounting 读到原值；销售设置那条组织管理员读到原值、不带 `costHidden`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

#### Scenario: 授权查询出错
- **WHEN** 授权查询抛错时，组织管理员 + accounting 读一条带项目与一条不带项目（名单里）的审计，项目负责人读带项目的那条
- **THEN** 前两次成本置空、带 `costHidden` 与「暂时无法确认你的查看权限，请稍后刷新。」；项目负责人读到原值（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

#### Scenario: 新加的审计键不会漏
- **WHEN** 扫描全仓写审计的调用里 `beforeData` / `afterData` 的键
- **THEN** 每个像金额的键要么会被置空，要么在写明理由的可见名单里；嵌套与数组里的键同样置空（`npx tsx src/lib/audit/__tests__/audit-detail-redaction.test.ts`）

### Requirement: 审计日志页写明为什么看不到
审计详情有值被置空时，接口 SHALL 带一句话、审计日志页 SHALL 显示它：「这条记录里的成本和毛利只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。」；项目负责人是导入用的系统账号时后半句换成找组织管理员，授权查询出错时整句换成「暂时无法确认你的查看权限，请稍后刷新。」，不带项目的记录写「这条记录里的成本和毛利只给有全企业「查看项目结算」权限的人看。」。页面 SHALL 在被藏的键旁标「（已隐藏）」，键下面有被藏的值时标「（部分已隐藏）」；整条数据是数组时同样标。

#### Scenario: 被藏的键与那句话
- **WHEN** 组织管理员读一条带项目、一条不带项目的审计详情，页面渲染变更前后
- **THEN** 带项目的写默认那句、不带项目的写不提项目负责人的那句；被藏的键旁是「（已隐藏）」，数组里有被藏的值的键旁是「（部分已隐藏）」，整条是数组时下标旁也标（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`；`npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts`；`npx tsx src/lib/audit/__tests__/audit-detail-redaction.test.ts`）

### Requirement: Muse 账本行的回复对没有财务查看权的人整段替换
审计日志详情里 Muse 账本行（`compare` 与 `price_scenario` 两个意图）的回复正文与附件里有所选供应商落地价，拼在句子里、按键名藏不住。回复确实带落地价时（附件里有落地价 / 情景键），对没有财务查看权的人，回复正文 SHALL 整段换成「这条回复里有所选供应商的落地价，已隐藏。」，附件 SHALL 为 `null`，用户原话 SHALL 换成「（已隐藏）」，响应 SHALL 带 `costHidden: true` 与这几条键路径；报错回复（没有附件）、其余意图与有财务查看权的人 SHALL 与改动前相同。

#### Scenario: 项目管理员读 Muse 比价账本行
- **WHEN** 一条 `price_scenario` 与一条 `compare` 账本行的回复里带落地价 12,346，不是负责人的项目管理员、组织管理员与项目负责人分别读
- **THEN** 前两人看到那句替换后的正文、附件为 `null`、用户原话为「（已隐藏）」、搜不到落地价；负责人读到原文；一条 `compare` 报错回复（「没找到这个项目」）项目管理员读到原样、不带 `costHidden`（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）

### Requirement: 另起新版的审计不再记原版成本与毛利
报价另起新版时写的审计 SHALL 记原版报价的 id、版本号与卖价，SHALL NOT 记原版的估算成本与毛利率（原版报价不删，数在原版里查得到）。

#### Scenario: 新写的审计
- **WHEN** 项目负责人把一份已批准的报价另起新版
- **THEN** 新写的那条审计 `beforeData` 的键恰好是原版 id、版本号与卖价三个，没有估算成本与毛利率（`NODE_ENV=test npx tsx src/lib/quote/__tests__/legacy-quote-finance-db.isolated.test.ts`）
