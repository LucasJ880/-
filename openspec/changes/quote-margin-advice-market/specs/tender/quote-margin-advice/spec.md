## Purpose

「标书与报价」新页面 ② 定报价里的 AI 毛利建议：人点一次，先收集项目里已入库的市场依据、做至多两条网络检索，再调用一次模型，给出品类判断、建议毛利率、区间、把握程度、理由与出处；没有市场依据时照实写明；人点「采用」才写进报价的目标毛利率并留一条审计。

## ADDED Requirements

### Requirement: 按钮的位置与可点条件
新页面逐行报价与总价报价的编辑器里，「目标毛利率（按售价）」旁边 SHALL 有「AI 建议毛利率」按钮。能改这份报价的人（编辑权限，报价不在锁定状态）才 SHALL 看到它。以下情况按钮 SHALL 不可点，并写明原因：有没保存的修改（「有没保存的修改，先保存再请 AI 建议」）；引擎算不出（「报价算不出来，先改好标红的行」）；成本合计不大于 0（「成本合计为 0，先填成本再请 AI 建议」）。

#### Scenario: 能改的人看到按钮
- **WHEN** 有编辑权限的人打开一份草稿或待批准的总价报价、逐行报价
- **THEN** 「目标毛利率」旁边有「AI 建议毛利率」，可点（`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`）

#### Scenario: 不能点的情况
- **WHEN** 只读的人打开；报价已批准；改了一格没保存；成本全是 0
- **THEN** 前两种看不到按钮；后两种按钮不可点，旁边写对应的原因（同一测试）

### Requirement: 只在人点的时候调用
AI 毛利建议 SHALL 只在人点「AI 建议毛利率」时调用：打开编辑器、保存、切换报价、刷新页面 SHALL NOT 发起检索或模型调用；没有任何定时任务、队列或别的入口发起它。

#### Scenario: 打开编辑器不调用
- **WHEN** 打开、保存、切换报价，不点按钮
- **THEN** 没有请求取建议的接口（`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`）

### Requirement: 每次点击的调用上限
每次点击取一次建议，SHALL 最多做 2 次网络检索、恰好 1 次模型调用；检索只走既有的 Tavily 通道，SHALL NOT 读需要登录的页面。检索词 SHALL 只由货品关键词、年份与固定的英文词组成，SHALL NOT 含项目名、报价名、采购方、成本、毛利或任何金额。没有货品关键词时 SHALL NOT 检索。毛利建议与关税建议在源码里 SHALL 各只有一个模型调用点。

#### Scenario: 数调用次数
- **WHEN** 换上假的检索与模型，取一次建议（有关键词、已配置检索）
- **THEN** 检索恰好 2 次、模型恰好 1 次；两条检索词里没有项目名、报价名、采购方与任何数字金额（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 没有货品关键词
- **WHEN** 总价报价只填了货品总数、没有明细
- **THEN** 检索 0 次、模型 1 次（同一测试）

#### Scenario: 源码里的调用点
- **WHEN** 数建议器源码里的模型调用点
- **THEN** 仍是 2 个，一个关税建议、一个毛利建议（同一测试）

### Requirement: 货品关键词从哪里来
货品品类与规格关键词 SHALL 只取这份报价里计入的货品成本行的说明（逐行报价的品名 / 规格、总价报价的货品明细型号）；系统固定写的说明（如货品总数一项的说明）SHALL NOT 当作关键词。关键词去重后最多 8 条、每条最多 80 个字。

#### Scenario: 逐行报价的关键词
- **WHEN** 逐行报价有两行品名「遮光卷帘」「铝合金轨道」，另有海运行
- **THEN** 关键词是这两条，海运行与系统说明不在里面（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

### Requirement: 项目里已入库的市场依据
每次取建议 SHALL 只读项目里已入库的三类市场依据，SHALL NOT 为此新发情报检索或写入情报、授标与报价表助手的数据：
- 历史授标价：同一采购方、他人中标、同口径同币种、不少于 3 个样本的分组（最低 / 中位 / 最高）；授标记录没接通时不读；
- 对手价与价格带：报价表助手存的对手价、现任价格带或联邦合同对标；
- 市场参考价：外部情报存的市场价格（来源原文与原币种，不换汇）。
每一条 SHALL 写明它是哪一类、什么口径。读取出错时 SHALL 当作这一类没有，不报错。

#### Scenario: 三类都有
- **WHEN** 项目有 3 个同采购方他人授标、报价表助手存了对手价、外部情报存了 2 条市场价
- **THEN** 依据列表有授标分组 1 条、对手价 1 条、市场价 2 条，各写口径；库里情报与授标记录的行数不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 授标不足 3 个
- **WHEN** 同采购方他人授标只有 2 个
- **THEN** 依据列表里没有授标（同一测试）

### Requirement: 返回的内容
取建议成功 SHALL 返回：品类判断（大宗通用 / 常规 / 特殊定制，判断不出时写「没判断出品类」）、建议值、建议区间（低 – 高）、把握程度（高 / 中 / 低）、理由、至多 4 条考虑因素、出处链接（模型引用的检索结果，标题与网址）、用到的市场依据列表，以及是否做过检索。页面 SHALL 把这些都显示出来，出处是可点的链接。

#### Scenario: 有依据时的结果
- **WHEN** 有市场依据、检索有结果、模型引用了 1 条
- **THEN** 面板显示品类、建议值、区间、把握程度、理由、考虑因素、1 条出处链接与依据列表（`npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx`）

### Requirement: 建议值与区间的范围
建议值与区间 SHALL 限在 5%–40%，保留一位小数；大宗通用品类 SHALL 允许个位数。模型给出的数超出时 SHALL 夹回，并写「已按上下限收窄」。区间 SHALL 包含建议值：低于建议值的上限、高于建议值的下限，都改成建议值。

#### Scenario: 夹回与区间
- **WHEN** 模型给建议值 3、区间 2–6；另一次给 45、区间 30–50；再一次给 12、区间 14–10
- **THEN** 依次得到 5、5–6，写「已按上下限收窄」；40、30–40，写「已按上下限收窄」；12、10–14，不写（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 大宗品给个位数
- **WHEN** 模型判断大宗通用、给 8
- **THEN** 建议值 8，不收窄（同一测试）

### Requirement: 没有市场依据时照实写
用上的市场依据 = 库里读到的依据条数加上模型引用的检索结果条数。为 0 时 SHALL 照样给出只按成本结构的建议，把握程度 SHALL 固定为「低」（不论模型给什么），并 SHALL 写「没有查到市场价格依据，仅按成本结构估计」；出处为空。不为 0 时，把握程度取模型给的，模型给的不认识时 SHALL 为「低」。

#### Scenario: 都没有
- **WHEN** 库里没有依据、检索没配置，模型给「高」
- **THEN** 把握程度「低」，写「没有查到市场价格依据，仅按成本结构估计」（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 检索有结果但模型没引用
- **WHEN** 库里没有依据，检索返回 3 条，模型没引用任何一条
- **THEN** 同上：「低」、那一句、出处为空（同一测试）

### Requirement: 检索没配置或失败不报错
没有配置检索、检索超时或返回错误时，取建议 SHALL 照常返回（按上一条处理把握程度），SHALL NOT 返回错误。

#### Scenario: 断开检索配置
- **WHEN** 没有配置检索，点「AI 建议毛利率」
- **THEN** 返回 200，有建议值，把握程度「低」并写明没有市场依据（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 模型失败时怎么写
模型调用失败时取建议 SHALL 返回 502 与「AI 暂时不可用，请稍后再试；毛利率没有改动」；模型返回的内容不是要求的格式或建议值不是数时 SHALL 返回 422 与「AI 返回的内容读不懂，请再点一次；毛利率没有改动」。两种情况都 SHALL NOT 写库。

#### Scenario: 模型出错与乱答
- **WHEN** 假模型抛错；假模型返回一段不是 JSON 的话
- **THEN** 依次 502 与 422，带对应的话；报价的修改时间与目标毛利率不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 建议不存库，不采用就不变
取建议 SHALL NOT 写库：报价、成本行、审计、通知、情报都不变。建议只留在页面上；不点「采用」时报价的目标毛利率 SHALL 不变。

#### Scenario: 取建议后不采用
- **WHEN** 取一次建议，不点「采用」
- **THEN** 报价的修改时间、目标毛利率、审计条数都与取之前相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 采用
结果面板 SHALL 有「采用」：点了把建议值写进这份报价的目标毛利率（定价方式按售价倒扣），并刷新编辑器，写「已采用 AI 建议 X%」。请求 SHALL 带读取时的修改时间；库里的修改时间不一样、报价已锁定时 SHALL 返回 409、什么都不写。采用的数 SHALL 在 5–40 之间，否则 400。有没保存的修改时「采用」SHALL 不可点。

#### Scenario: 采用成功
- **WHEN** 建议值 12，点「采用」
- **THEN** 报价目标毛利率变成 12，税前报价按新毛利重算；编辑器显示「已采用 AI 建议 12%」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

#### Scenario: 别人改过
- **WHEN** 取建议后别人保存过这份报价，再点「采用」
- **THEN** 409，目标毛利率不变（同一测试）

### Requirement: 采用的审计
每次采用成功 SHALL 写一条报价更新审计，标明来自采用 AI 建议，记采用前后的目标毛利率与税前报价。毛利率 SHALL 只以结构化字段记，SHALL NOT 写进任何说明文字；审计里 SHALL NOT 有建议理由、出处、市场依据或成本。

#### Scenario: 一条审计
- **WHEN** 采用 12（原来 20）
- **THEN** 多一条报价更新审计：来自采用 AI 建议，目标毛利率 20 → 12，税前报价前后各一个数，没有别的金额或文字（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 两个接口的守卫与门
取建议（`POST /api/projects/{id}/bid-page/quotes/{quoteId}/margin-advice`）与采用（`POST …/margin-advice/adopt`）SHALL 先过编辑权限的守卫，再过新页面开关与招投标项目（否则 404），再过金额门（内部成本权限且有财务查看权，否则 403）。只收新页面的逐行与总价报价：专业模式做的报价 409「这份报价是在专业模式里做的，AI 毛利建议请在专业模式里用」，旧版报价单 409「这份是旧版报价单（外贸标准报价），这里不给 AI 毛利建议」。报价已锁定时 SHALL 返回 409。

#### Scenario: 没权限与不是新页面的报价
- **WHEN** 只读成员调用；没有财务查看权的项目操作员调用；对专业模式报价调用
- **THEN** 403 / 403 / 409，都不检索、不调用模型（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）

### Requirement: 不输出与不外发的内容
取建议的检索请求 SHALL NOT 带出成本、毛利、金额、项目名、报价名或采购方；取建议与采用 SHALL NOT 发通知、邮件或任何对外消息；取建议的响应 SHALL NOT 带成本行明细（只有建议、依据列表与出处）。

#### Scenario: 检索请求里没有敏感内容
- **WHEN** 报价名与项目名里都有采购方名称、成本 900,000，取一次建议
- **THEN** 发给检索的两条请求里没有这几个词与数；通知条数不变（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

### Requirement: 专业模式的毛利建议照旧
专业模式的 AI 毛利建议（专业模式里的按钮与既有建议接口）SHALL 与改动前相同：同样的提示词与输入、仍限在 15%–30%、返回形状不变、不检索。开关开着也 SHALL 不变。

#### Scenario: 专业模式的提示词
- **WHEN** 换上假模型，按专业模式的方式取一次毛利建议
- **THEN** 发给模型的提示词与改动前逐字相同；模型给 45 时返回 30；检索 0 次（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

### Requirement: 开关关着时零变化
`TENDER_BID_PAGE_V2_ENABLED` 关着、或组织不在 `TENDER_BID_PAGE_V2_ORG_ALLOWLIST` 里时：两个新接口在守卫之后 SHALL 返回 404，SHALL NOT 读请求体、检索、调用模型或碰库；旧页面、专业模式的页面与接口 SHALL 与改动前相同。

#### Scenario: 开关关
- **WHEN** 开关关着，调用两个新接口
- **THEN** 都是 404「新版标书与报价页未启用」；检索 0 次、模型 0 次；报价与审计不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts`）
