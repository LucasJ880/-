## Purpose

「标书与报价」新页面 ② 定报价里的 AI 毛利建议：人点一次，先读项目里已入库的市场依据、做至多两条网络检索，再调用一次模型，给出品类判断、建议毛利率、区间、把握程度、理由与出处；没有市场依据时照实写明；人点「采用」才写进报价的目标毛利率并留一条审计。

## ADDED Requirements

### Requirement: 按钮的位置与可点条件
新页面逐行报价与总价报价的编辑器里，「目标毛利率（按售价）」旁边 SHALL 有「AI 建议毛利率」按钮。能改这份报价的人（编辑权限，报价不在锁定状态）才 SHALL 看到它。以下情况按钮 SHALL 不可点，并写明原因：有修改还没保存（「有修改还没保存：先保存或放弃修改，再请 AI 建议」）；引擎算不出（「还算不出报价：先按「还算不出报价」那条提示改好，再请 AI 建议」）；成本合计不大于 0（「成本合计为 0，先填成本再请 AI 建议」）。请求进行中按钮 SHALL 不可再点，并写「正在请 AI 建议…（一般半分钟左右）」。

#### Scenario: 能改的人看到按钮
- **WHEN** 有编辑权限的人打开一份草稿或待批准的总价报价、逐行报价
- **THEN** 「目标毛利率」旁边有「AI 建议毛利率」，可点（`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`）

#### Scenario: 不能点的情况
- **WHEN** 只读的人打开；报价已批准；改了一格没保存；成本全是 0；已点了一次、还没返回
- **THEN** 前两种看不到按钮；后三种按钮不可点，写对应的原因（同一测试）

### Requirement: 只在人点的时候调用
AI 毛利建议 SHALL 只在人点「AI 建议毛利率」时调用：打开编辑器、保存、切换报价、刷新页面 SHALL NOT 发起检索或模型调用；没有任何定时任务、队列或别的入口发起它。

#### Scenario: 打开编辑器不调用
- **WHEN** 打开、保存、切换报价，不点按钮
- **THEN** 没有请求取建议的接口（`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`）

### Requirement: 取建议之前先核对
取建议的请求 SHALL 带读取时的修改时间。下面几种情况 SHALL 在检索与调用模型之前返回，SHALL NOT 检索、调用模型或写库：
- 修改时间与库里不同：409「这份报价刚被别人改过（也可能是你在专业模式里改的），请刷新后再请 AI 建议」；
- 报价已锁定：409，写明锁定原因；
- 引擎算不出：409「还算不出报价：先按「还算不出报价」那条提示改好，再请 AI 建议」；
- 成本合计不大于 0：422「成本合计为 0，先填成本再请 AI 建议」；
- 本组织本月 AI 费用额度已用完：429「本月 AI 费用额度已用完，请找组织管理员；毛利率没有改动」。

#### Scenario: 先核对后花钱
- **WHEN** 依次用旧的修改时间、已批准的报价、算不出的报价、成本为 0 的报价、额度已用完的组织取建议
- **THEN** 依次 409 / 409 / 409 / 422 / 429，检索 0 次、模型 0 次（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 每次点击的调用上限
每次点击取一次建议，SHALL 最多做 2 次网络检索、最多 1 次模型调用；模型客户端在同一次调用里的自动重试不另算（最多 3 个模型请求）。模型调用 SHALL 有超时。检索只走既有的 Tavily 通道，SHALL NOT 读任何网页正文或需要登录的页面。外部情报总闸 `TENDER_EXTERNAL_INTEL_ENABLED` 没开、没配置检索 key、没有货品关键词时 SHALL NOT 检索。毛利建议与关税建议在源码里 SHALL 各只有一个模型调用点。

#### Scenario: 数调用次数
- **WHEN** 换上假的检索与模型，总闸开、有 key、有关键词，取一次建议；模型出错或乱答时再各取一次
- **THEN** 检索恰好 2 次、模型恰好 1 次；出错与乱答时模型也只调 1 次（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 不检索的三种情况
- **WHEN** 总闸关；没有 key；没有货品关键词
- **THEN** 都是检索 0 次、模型 1 次（同一测试）

#### Scenario: 源码里的调用点
- **WHEN** 扫建议器与新页面的源码
- **THEN** 模型调用点仍是 2 个（关税、毛利）；新页面不直接调模型、不引别的检索入口，检索只在服务里调一处；全仓只有专业模式的建议接口与新页面的服务调毛利建议（同一测试）

### Requirement: 检索词的外发闸
检索词 SHALL 只由货品关键词、年份与固定的英文词组成。每条检索词发出前 SHALL 过外发闸，命中下列任一项就整条不发（不做局部删改）：
- 内部数字：引擎算出的全部金额（行金额、各类小计、成本、税前报价、毛利、税）、成本行单价、项目估值、我方报价、中标价；
- 成本、毛利、利润、加价（markup、GP、GM、gross profit）一类的词；
- 认不清的数字；
- 项目名、报价名或采购方名称。
外发闸查的是关键词部分：代码拼上的固定英文词与年份是常量，SHALL NOT 拿来比内部数字；整条检索词超长时也不发。被拦下时检索情况写「检索词里带了内部金额或项目、采购方名称，为保密没发出去」。

#### Scenario: 拦下带内部数字、利润词与名称的检索词
- **WHEN** 货品说明里写了「卷帘 900000」（成本合计 900,000）、毛利额或税额、「markup」「GP」，或采购方名称
- **THEN** 这些关键词拼出的检索词都不发；发出去的检索词里没有这些数、词与名称（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 年份撞上内部金额
- **WHEN** 内部金额里有 2026 与 202.5，关键词是「roller blind」；另一次关键词是「卷帘 2026 款」
- **THEN** 前者两条照常发；后者整条不发（同一测试）

### Requirement: 货品关键词从哪里来
货品品类与规格关键词 SHALL 只取这份报价里计入的货品行的说明（逐行报价的品名 / 规格行、总价报价的货品明细行）；总价报价只填了货品总数时，SHALL 取货品一项的备注。各大项、共用费用、预置项 SHALL NOT 当作关键词。含项目名、报价名或采购方名称的关键词 SHALL 剔掉，检索与模型都不给。关键词去重后最多 8 条、每条最多 80 个字。

#### Scenario: 逐行报价的关键词
- **WHEN** 逐行报价有两行品名「遮光卷帘」「铝合金轨道」，另有海运与预置项；总价报价只填了货品总数，备注写「遮光卷帘 3m 宽」
- **THEN** 前者关键词是这两条；后者是那条备注（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

### Requirement: 项目里已入库的市场依据
每次取建议 SHALL 只读已入库的四类市场依据，SHALL NOT 为此新发情报检索或写入情报、授标与报价表助手的数据：
- 历史授标价：本组织授标记录里同一采购方、他人中标、同口径同币种、不少于 3 个样本的分组；授标记录没接通时不读；口径文字含项目名、报价名或采购方名称时不写口径；
- 价格带：现任价格带或联邦合同对标；
- 对手价：报价表助手存的；等于价格带中位数时不单列；
- 市场参考价：外部情报存的，来源原文与原币种，不换汇，带来源网址（只放 http / https）。
每一条 SHALL 写明类别与口径，金额写成「…加元」。文字里提到项目名、报价名或采购方名称的条目 SHALL NOT 列出（这些文字会交给模型）。读取出错时 SHALL 当作这一类没有，不报错；调查室不属于本组织时 SHALL NOT 读。

#### Scenario: 四类都有
- **WHEN** 有 3 个同采购方他人授标、价格带、人填的对手价、2 条市场价
- **THEN** 依据列表有授标 1 条、价格带 1 条、对手价 1 条、市场价 2 条（各带来源网址），各写口径；情报与授标记录行数不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 授标不足与对手价是中位数
- **WHEN** 同采购方他人授标只有 2 个；对手价等于价格带中位数
- **THEN** 依据列表里没有授标，也没有单列的对手价（同一测试）

### Requirement: 检索的情况照实写
页面 SHALL 写明这次检索的情况，下面几种互相区分：
- 没检索，写原因与下一步：总闸没开（需管理员开启）、没配置检索服务（需管理员配置）、没有货品关键词、检索词为保密没发出去；
- 查到：按去重后交给 AI 的条数写；另一条失败时也写出来；结果里没有可用的价格时补一句；提到项目、报价或采购方名称、没交给 AI 的结果写明条数；
- 查了没找到；
- 检索失败：检索超时、密钥无效（请找管理员）、限流或服务出错，写明哪条。
任何一种检索情况 SHALL NOT 让取建议返回错误。

#### Scenario: 检索失败与没找到
- **WHEN** 假检索一次超时、一次返回空；另一次两条都返回空
- **THEN** 都是 200，有建议值；检索情况分别写「检索失败（…）」「查了没找到」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 断开检索配置
- **WHEN** 没配置检索 key，库里没有计入的依据，点「AI 建议毛利率」
- **THEN** 返回 200，有建议值，把握程度「低」并写「没有查到市场价格依据，仅按成本结构估计」，检索情况写「这次没检索（没配置检索服务，需管理员配置）」（同一测试）

### Requirement: 返回的内容
取建议成功 SHALL 返回并在页面显示：
- 品类判断：大宗通用 / 常规 / 特殊定制，判断不出时写「没判断出」；
- 建议目标毛利率、建议区间（低 – 高；低高相同时不写区间）、把握程度（高 / 中 / 低）；
- 理由、至多 4 条考虑因素；
- 出处：模型引用的检索结果，标题与网址；只放 http / https 网址，在新窗口打开；没计入的出处标「摘要里没有可核对的价格，不计入」；
- 项目里已有的价格信息（不计入的标「只作参考，不计入把握程度」）、网络检索的情况。

#### Scenario: 有依据时的结果
- **WHEN** 有市场依据、检索有结果、模型引用了 2 条，其中 1 条计入
- **THEN** 面板显示品类、建议目标毛利率、区间、把握程度、理由、考虑因素、2 条出处链接（没计入的那条标明）与依据列表（`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`）

#### Scenario: 不是网页地址的出处
- **WHEN** 模型引用的一条检索结果网址是 `javascript:` 开头
- **THEN** 这条不进出处（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

### Requirement: 建议值与区间的范围
建议值与区间 SHALL 限在 5%–40%，保留一位小数；下限是 5%，所以个位数可以出现（大宗通用品常见）。模型给出的数超出时 SHALL 夹回，并写「已按上下限收窄」。区间 SHALL 包含建议值：低于建议值的上限、高于建议值的下限，都改成建议值；低、高都给了且颠倒时互换；只给了一边时 SHALL NOT 补出模型没给的边界。

#### Scenario: 夹回与区间
- **WHEN** 模型给建议值 3、区间 2–6；另一次给 45、区间 30–50；再一次给 12、区间 14–10；再一次给 12、只给上限 3
- **THEN** 依次得到 5、5–6，写「已按上下限收窄」；40、30–40，写「已按上下限收窄」；12、10–14，不写；12、12–12（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 大宗品给个位数
- **WHEN** 模型判断大宗通用、给 8
- **THEN** 建议值 8，不收窄（同一测试）

### Requirement: 把握程度与没有市场依据
计入「用上的依据」的 SHALL 只有：市场参考价、单列的对手价、模型引用的检索结果里原文价格核对得上的（模型另给原文价格：它逐字出现在那条摘要里，本身是币种或货币符号紧挨数字的价格，且其中每个价格数字都是摘要里按价格写法出现的数字；年份、汇率、型号写法不算）。授标分组与价格带只列出、SHALL NOT 计入。
- 计入为 0 时：照样给只按成本结构的建议，把握程度 SHALL 固定为「低」，SHALL 写「没有查到市场价格依据，仅按成本结构估计」；列了参考条目或出处时再补「下面列的价格信息与链接只作参考，不计入」；
- 只有检索结果计入时：把握程度 SHALL 最多为「中」；
- 其余取模型给的；模型给的不认识时为「低」。

#### Scenario: 都没有
- **WHEN** 库里只有授标分组与价格带，检索没配置，模型给「高」
- **THEN** 把握程度「低」，写那句固定的话与「只作参考」（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 引用了核对不上价格的结果
- **WHEN** 库里没有计入的依据；模型引用了摘要里没有价格的结果；或摘要有价格但模型没给原文价格；或给的原文价格不在摘要里
- **THEN** 都是「低」、那句话；出处照样列出、标不计入（同一测试）

#### Scenario: 不算价格的写法
- **WHEN** 摘要里是「download the updated 2026 CAD library」「1 USD = 1.37 CAD」「Model 3 EUR-pallet」「2026元旦促销」，模型依次抄出「26 CAD」「1.37 CAD」「3 EUR」「26元」；另一次摘要「CAD 425」、模型抄「CAD 42」；再一次模型抄不带币种的「42」
- **THEN** 都不计入，把握程度「低」并写那句固定的话（同一测试）

#### Scenario: 只有检索结果
- **WHEN** 库里没有计入的依据，模型引用 1 条原文价格核对得上的结果、给「高」
- **THEN** 把握程度「中」，出处 1 条（同一测试）

#### Scenario: 库里有依据、没检索
- **WHEN** 库里有 1 条市场参考价，没配置检索，模型给「中」
- **THEN** 把握程度「中」，不写那句固定的话，检索情况写「这次没检索（没配置检索服务，需管理员配置）」（同一测试）

### Requirement: 理由里不留没有依据的价格说法
理由与考虑因素里下列句子 SHALL 整句去掉：
- 这次没有检索结果交给 AI 时，说检索、搜索、网上的；用中文数字写价格的；
- 没有计入的依据时，提到价格（含不带币种的单价）或市场价、行情、查到、批发价、公开资料一类说法的；
- 有依据时，价格的数字（去千分位与小数末尾的 0）与计入的依据、摘要原文里任何一个数字都不相同的。
去掉了 SHALL 写「理由里有 N 句没有依据的价格或「查过」的说法，已去掉」。整段都去掉时，没有计入的依据写「…这条建议只按成本结构估计」，有则写「…请对照下面的价格信息看这条建议」。

#### Scenario: 没有依据时模型说查过
- **WHEN** 没有计入的依据，模型理由写「我们检索了加拿大卷帘批发市场，市场价约 CAD 35–50/㎡。按成本结构，货品占九成。」
- **THEN** 只留「按成本结构，货品占九成。」，并写去掉了几句（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 有依据时价格对不上
- **WHEN** 计入的依据是「$45.00」，理由写「约 CAD 4」「约 $5」「约 $45」；依据是对手价「260,000.00 加元」，理由写「约 260 加元每平方米」
- **THEN** 只留「约 $45」那句；「260 加元每平方米」去掉（同一测试）

#### Scenario: 库里有依据、没检索，模型说上网查过
- **WHEN** 库里有 1 条市场参考价，没有检索结果，理由写「我们在网上检索了同类产品，价格偏低。」
- **THEN** 这句去掉（同一测试）

### Requirement: 模型失败时怎么写
模型调用失败或超时时，取建议 SHALL 返回 502 与「AI 暂时不可用，请稍后再试；毛利率没有改动」；模型调用里的额度检查没过时 SHALL 返回 429 与额度那句。模型返回的内容不是要求的格式、或建议值不是数时，SHALL 返回 422 与「AI 返回的内容读不懂，请再点一次；毛利率没有改动」。几种情况都 SHALL NOT 写库。

#### Scenario: 模型出错与乱答
- **WHEN** 假模型抛错；假模型返回一段不是 JSON 的话
- **THEN** 依次 502 与 422，带对应的话；报价的修改时间与目标毛利率不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 建议不存库，不采用就不变
取建议 SHALL NOT 写库：报价、成本行、审计、通知、情报都不变。建议只留在页面上；不点「采用」时报价的目标毛利率 SHALL 不变。

#### Scenario: 取建议后不采用
- **WHEN** 在第一次取建议之前记下库的状态，之后取建议成功 3 次、失败 2 次，都不点「采用」
- **THEN** 报价的修改时间与目标毛利率、成本行、审计、通知、调查室与授标记录都与之前相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 采用
结果面板 SHALL 有「采用」与「不采用」。点「采用」把建议值写进这份报价的目标毛利率（定价方式按售价倒扣），刷新编辑器，在 ② 上方与按钮旁写「已采用 AI 建议 X%」；这句只在报价修改时间没再变时显示。请求 SHALL 带读取时的修改时间。下列情况什么都 SHALL NOT 写：
- 修改时间不一样：409「…这次没采用：请刷新后再请 AI 建议」；报价已锁定：409；
- 按这个毛利率引擎算不出：409「按这个毛利率算不出报价：目标毛利率加上按售价算的各项比例，合计到了 100% 或以上；毛利率没有改动」；
- 采用的数不在 5–40 之间：400。
有修改还没保存时「采用」SHALL 不可点，并写明保存或放弃后这条建议会收起。

#### Scenario: 采用成功
- **WHEN** 建议值 12，点「采用」
- **THEN** 报价目标毛利率变成 12，税前报价按新毛利重算；编辑器显示「已采用 AI 建议 12%」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 别人改过与算不出
- **WHEN** 取建议后别人保存过这份报价，再点「采用」；另一份报价按售价算的比例已有 70%，采用 35
- **THEN** 都是 409，目标毛利率不变（同一测试）

#### Scenario: 两次采用同时发
- **WHEN** 带同一个修改时间同时发两次采用（12 与 15）
- **THEN** 一次写进去，另一次 409「…这次没采用」；审计只多 1 条（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 采用后又改了
- **WHEN** 采用 12 以后把目标毛利率改成 15 并保存
- **THEN** 「已采用 AI 建议 12%」不再显示（`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`）

### Requirement: 采用的审计
每次采用成功 SHALL 写一条报价更新审计，标明来自采用 AI 建议，记采用前后的目标毛利率与税前报价。毛利率 SHALL 只以结构化字段记，SHALL NOT 写进任何说明文字；审计里 SHALL NOT 有建议理由、出处、市场依据或成本。

#### Scenario: 一条审计
- **WHEN** 采用 12（原来 20）
- **THEN** 多一条报价更新审计：来自采用 AI 建议，目标毛利率 20 → 12，税前报价前后各一个数，没有别的金额或文字（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 两个接口的守卫与门
取建议（`POST /api/projects/{id}/bid-page/quotes/{quoteId}/margin-advice`）与采用（`POST …/margin-advice/adopt`）SHALL 依次过：
1. 编辑权限的守卫；
2. 新页面开关、组织名单与招投标项目，否则 404；
3. 金额门：内部成本权限且有财务查看权，否则 403；
4. 报价属于这个项目，否则 404，不带内容。
只收新页面的逐行与总价报价（加元）：专业模式做的或币种改成别的币种的报价 409，写明去专业模式；旧版报价单 409「这份是旧版报价单（外贸标准报价），这里不给 AI 毛利建议」。

#### Scenario: 没权限、别的项目、不是新页面的报价
- **WHEN** 只读成员调用；没有财务查看权的项目操作员调用；用别的项目的报价 id 调用；对专业模式报价、币种改成美元的报价调用；组织不在名单里时调用
- **THEN** 403 / 403 / 404 / 409 / 409 / 404，都不检索、不调用模型（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 不输出与不外发的内容
取建议的检索请求 SHALL NOT 带出成本、毛利、金额、项目名、报价名或采购方。交给模型的输入 SHALL NOT 含项目名、报价名或采购方名称（整段出现时：含这些名称的关键词、授标口径、市场依据条目与检索结果都不给）。取建议与采用 SHALL NOT 发通知、邮件或任何对外消息。取建议的响应 SHALL NOT 带成本行明细，只有建议、依据列表、检索情况与出处。

#### Scenario: 检索请求与模型输入里没有名称
- **WHEN** 逐行报价的货品行里一行带采购方名称、一行带报价名、一行带单价 743；授标范围原文、一条市场参考价的商家名与一条检索结果的标题里都有采购方名称，取一次建议
- **THEN** 检索只发 1 条，里面没有名称与 743；交给模型的输入里没有这几个名称、那条市场参考价与那条检索结果；依据里授标不写范围（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 不发通知
- **WHEN** 取一次建议并采用
- **THEN** 通知条数不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 专业模式的毛利建议照旧
专业模式的 AI 毛利建议（专业模式里的按钮与既有建议接口）SHALL 与改动前相同：同样的提示词与输入、仍限在 15%–30%、返回形状不变、不检索。开关开着也 SHALL 不变。

#### Scenario: 专业模式的提示词
- **WHEN** 换上假模型，按专业模式的方式取一次毛利建议
- **THEN** 发给模型的提示词与调用参数与改动前逐字相同；模型给 45 时返回 30；检索 0 次（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

### Requirement: 开关关着时零变化
`TENDER_BID_PAGE_V2_ENABLED` 关着、或组织不在 `TENDER_BID_PAGE_V2_ORG_ALLOWLIST` 里时：两个新接口在守卫之后 SHALL 返回 404，SHALL NOT 读请求体、检索、调用模型或碰库；旧页面、专业模式的页面与接口 SHALL 与改动前相同。页面共用的前端代码 SHALL NOT 引入只能在服务端运行的模块。

#### Scenario: 开关关
- **WHEN** 开关关着，调用两个新接口
- **THEN** 都是 404「新版标书与报价页未启用」；检索 0 次、模型 0 次；报价与审计不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 前端代码能构建
- **WHEN** 扫前端也用的契约文件与按钮组件的引用；跑生产构建
- **THEN** 只引用能进浏览器的模块；`next build --webpack` 成功（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）
