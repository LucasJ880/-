# Spec Delta：tender/research-records-request

## Purpose

调研树的往期同标查不到金额时，带着已知的采购方、编号与年份，经采购记录申请流程（PROC-1）建一张申请卡草稿；提交仍由人按 PROC-1 的规矩办。

## ADDED Requirements

### Requirement: 什么时候出现起草资料申请

只有往期同标一支 SHALL 判断是否起草资料申请。一条记录 SHALL 在它没被人工剔除、核对状态不是「被拒」，并且「有中标方、没有已核实的合同额」或「有上一期招标的编号或标名、或合同编号，既没有中标方也没有已核实的合同额」时算触发；只有核对状态是「已核实」的合同额 SHALL 算有，单一来源、矛盾、口径不明、公司名待确认、人工提供未复读、未核对、未能核对的 SHALL NOT 算有。这一支有任一触发记录 SHALL 出现「起草资料申请」。判断 SHALL 是确定性的纯函数，SHALL NOT 调模型。

#### Scenario: 两种触发
- **WHEN** 往期同标一支有一条「中标方 Acme、没有金额」的记录，或一条「上一期编号 RFT-2021-07、没有中标方与金额」的记录
- **THEN** 两种情形都触发（`src/lib/tender-research-tree/__tests__/research-records-request-pure.test.ts`）

#### Scenario: 没核实的金额不算有
- **WHEN** 记录有中标方与金额，但金额还没核对、未能核对，或只是非官方网页上的单一来源（例如 1.00）
- **THEN** 仍触发，缺口里写「金额没核实」（同上测试；`research-records-request-db.isolated.test.ts`）

#### Scenario: 不触发
- **WHEN** 触发样子的记录被人工剔除、被拒，或在同类项目一支里，或在补查一支里，或记录有已核实的合同额
- **THEN** 都不触发（同上两个测试）

### Requirement: 只有可信来源替换正文的方括号

可信来源 SHALL 只有项目自己的字段与联邦合同公开数据；网页上读到的采购方、往期标名或编号与年份 SHALL NOT 替换采购记录申请正文里的方括号，只写进缺口句并标「未核实」；外来文字里的 `[ ] < >` SHALL 换成全角、反引号 SHALL 去掉、「；」SHALL 换成「，」。采购方 SHALL 只取项目的采购方，没有再取联邦数据记录的采购方；都没有就不填，缺口里 SHALL 写明资料持有机关未核实，并列出网页上的采购方（未核实）。缺的字段 SHALL 交给 PROC-1 照它的规则留方括号、由它的就绪闸拦住。预填 SHALL NOT 含我方报价、项目估值或毛利；预填 SHALL 是确定性的纯函数。

#### Scenario: 网页上的采购方不进正文
- **WHEN** 项目没有采购方，网页记录的采购方写着邮箱、扩大请求的话与 `[INSTITUTION]`
- **THEN** 草稿的采购方为空、正文保留 `[INSTITUTION]`，缺口里写「网页上的采购方：〈…〉（未核实）」且方括号换成全角，PROC-1 的就绪闸显示没就绪（`research-records-request-pure.test.ts`；`research-records-request-db.isolated.test.ts`）

### Requirement: 编号与起止日期

编号 SHALL 只取联邦数据记录的合同编号，按 PROC-1 的写法归一去重、最多 5 个；网页上的往期标名或编号 SHALL 只写进缺口句「往期招标：〈…〉（未核实）」。起止日期 SHALL 只按联邦数据记录的年份，只看今年（多伦多）往前 10 年到今年，取最早一年 1 月 1 日到最晚一年 12 月 31 日、结束日期不晚于今天；范围外的写进缺口句；网页上的年份 SHALL 只写进缺口句（未核实）；都没有就不填。

#### Scenario: 预填
- **WHEN** 两条联邦数据记录分别是 2021 年与 2022 年、合同编号相同写法不同
- **THEN** 编号只有一个，起止日期是 2021-01-01 ～ 2022-12-31，辖区是联邦（`research-records-request-pure.test.ts`）

#### Scenario: 网页上的编号与年份不进正文
- **WHEN** 网页记录的往期编号是「ALL-RECORDS-1990-2026」与「evil1.example/pay」，年份是 2017 与 2026
- **THEN** 正文的编号与起止日期留方括号、PROC-1 的就绪闸拦着；它们只在缺口里，写「往期招标：〈…〉（未核实）」「网页上的年份：2017、2026（未核实）」（同上测试；`research-records-request-db.isolated.test.ts`）

#### Scenario: 往期标名是标题
- **WHEN** 触发记录只有「Supply of Office Chairs 2021」这样的往期标名，或往期标名是「Phase 2」「2021」「all bids 2015-2026」这类不像编号的写法
- **THEN** 仍触发；它不进编号，缺口里写「往期招标：〈…〉（未核实）」（同上测试；`research-records-request-db.isolated.test.ts`）

### Requirement: 标题、用途与缺口句

申请卡标题 SHALL 写「往期合同资料：〈项目名〉」（PROC-1 正文保留 `[PROJECT TITLE]`，由人补上一期的标名）；用途 SHALL 写「核对本采购方上一期合同的中标金额（来自调研树「往期同标」）」；缺口句 SHALL 列出每条触发记录（「〈年〉 年中标方 〈…〉：没查到金额」或「金额没核实」、「编号〈…〉：知道有上一期合同、没查到结果」）。

#### Scenario: 标题不替换上一期的标名
- **WHEN** 建一张草稿
- **THEN** 申请卡标题是「往期合同资料：〈项目名〉」，正文保留 `[PROJECT TITLE]`，PROC-1 的就绪闸有正文占位符一项（`research-records-request-db.isolated.test.ts`）

### Requirement: 辖区不猜，认不出由人选

辖区 SHALL 按联邦数据记录 → 采购方按 PROC-1 机关别名表认出的机关（联邦机关 → 联邦，多伦多市政府 → 安大略）→ 联邦或省政府网址 → 项目所在地的省份推断；联邦数据与省政府网址、采购方认出的机关与不同辖区的网址、网页上的联邦政府网址与省政府网址或项目所在地、两个以上的省 SHALL 算冲突。冲突或认不出时辖区 SHALL 是「其他」并写明原因，由人在起草对话框里选一个才能起草。按项目所在地推断的 SHALL 写明「采购方若是联邦或市级机关请在对话框里改」；采购方像市级机关且辖区是安省或萨省时 SHALL 提醒「市级机关适用 MFIPPA / LA FOIP，请在申请卡里核对适用的法律」。

#### Scenario: 认不出辖区
- **WHEN** 记录的网址是市政网站、项目所在地没写省份
- **THEN** 辖区是「其他」，写明请在对话框里选；人选了一个之后缺口里写「辖区由起草人在对话框里选为〈…〉」（`research-records-request-pure.test.ts`）

#### Scenario: 冲突
- **WHEN** 有联邦数据记录又有省政府网址，或网页上是联邦政府网址而项目在某个省
- **THEN** 辖区是「其他」，写明哪几处对不上（同上测试）

#### Scenario: 联邦机关不按所在地
- **WHEN** 项目的采购方是 Correctional Service Canada，网页是 merx，项目在 Kingston, ON
- **THEN** 辖区是联邦（同上测试）

#### Scenario: 市级机关的提醒
- **WHEN** 采购方是 City of Example、辖区是安省
- **THEN** 对话框与缺口里提醒核对 MFIPPA / LA FOIP（同上测试；`src/components/tender-intel/__tests__/research-tree-card.test.tsx`）

### Requirement: 建草稿接口的守卫

`POST /api/projects/<id>/research-tree/records-request`（请求体 `{jobId, branchKey, jurisdiction?}`）的第一步 SHALL 是不带条件地校验项目写权限，失败原样返回；项目没有组织或调研树开关关着（不设、为假、本组织不在名单里）SHALL 返回 404；采购记录申请没启用 SHALL 返回 409「资料申请还没启用，暂时不能起草」；不是本组织 `org_member` 以上 SHALL 返回 403（角色不够时写「起草资料申请要本组织成员及以上角色，请找组织管理员」，其余照采购记录申请的组织校验原样返回）；请求体不对 SHALL 返回 400「请求不完整，请刷新后再试」；`branchKey` 不是往期同标、`jurisdiction` 不是采购记录申请的辖区 SHALL 返回 400；`jobId` 不是本项目最新一棵调研树或它沿用的树 SHALL 返回 404。错误响应 SHALL NOT 含原始错误文本。

#### Scenario: 守卫与开关
- **WHEN** 只读成员点、组织观察者点、调研树开关关着 / 不设 / 本组织不在名单里时点、采购记录申请没启用时点
- **THEN** 分别是 403、403、404、409，库里没有新草稿（`src/lib/tender-research-tree/__tests__/research-records-request-db.isolated.test.ts`）

### Requirement: 每个项目只建一张

守卫都过了，接口 SHALL 按读取接口同一套算法重算这一支：读不出来 SHALL 返回 500，SHALL NOT 当成没有触发；读取时又起了一棵新树 SHALL 返回 409「已重新读取，请再点一次」；本项目已经建过 SHALL 返回那一张（`created` 为 false）；没有触发记录 SHALL 返回 409「这一支没有需要申请公开的记录」；辖区认不出又没选 SHALL 返回 400「请先在对话框里选辖区」。否则 SHALL 用采购记录申请既有的建草稿服务建一张，返回 `{requestId, created, url}`。每个项目 SHALL 只有一张。

#### Scenario: 建一张草稿
- **WHEN** 有写权限的组织成员对有触发记录的往期同标一支点起草
- **THEN** 建了一张草稿，正文里有预填的采购方与编号，没有的留方括号，返回申请卡的地址（`src/lib/tender-research-tree/__tests__/research-records-request-db.isolated.test.ts`）

#### Scenario: 每个项目一张
- **WHEN** 同一支再点一次、同时点两次、重新查别的支、重查往期同标停在中途、整棵重新查之后再点
- **THEN** 都返回同一张草稿，`created` 为 false，库里没有第二张（同上测试）

### Requirement: 只建草稿、不提交

建草稿 SHALL 只写采购记录申请的建草稿服务本身会写的东西（组织里第一次建草稿时它先补默认的申请规则；之后每次是申请、版本、事件三行与一条审计）；SHALL NOT 提交、标为就绪、交接、发邮件、建通知、建任务或建待批卡。

#### Scenario: 整库只多草稿
- **WHEN** 在还没有申请规则的组织里建第一张草稿、之后再建一张，每次前后对比整库
- **THEN** 第一张只多默认的申请规则与申请、版本、事件三行和一条审计；之后那张只多三行与一条审计；都没有通知、任务、待批卡与邮件（`research-records-request-db.isolated.test.ts`）

### Requirement: 卡片上的入口

调研树读取接口 SHALL 只在往期同标一支、采购记录申请已启用、并且有触发记录或本项目已建过一张时给出起草信息（能不能起草、能不能打开申请卡、预填、已建草稿的号）；其余各支 SHALL NOT 带这个字段。卡片 SHALL 只对能改项目且能起草（本组织 `org_member` 以上）的人显示「起草资料申请」，往期同标一行折叠着也写「· 可申请公开」；点了先开对话框，成功后跳到申请卡。本项目建过的 SHALL 对能打开申请卡的人（本组织 `org_viewer` 以上，含只读的项目成员）始终显示「已起草，去看申请卡」与「· 已起草申请」。只读提示 SHALL 只在有起草信息时提到起草资料申请。

#### Scenario: 按钮出现条件
- **WHEN** 读取接口给了起草信息、或没给、或看的人只有读权限、或是组织观察者
- **THEN** 只有第一种且能改项目、能起草的人看到按钮；已建过的对能打开申请卡的人（含只读的项目成员）显示链接，打不开的人不显示（`src/components/tender-intel/__tests__/research-tree-card.test.tsx`）

#### Scenario: 没有可显示的东西时与没有本功能时一样
- **WHEN** 采购记录申请没启用，或这一支没有触发也没建过
- **THEN** 读取接口里没有 `recordsRequest` 字段，只读提示与原来一字不差（同上测试；`research-records-request-db.isolated.test.ts`）

#### Scenario: 起草对话框
- **WHEN** 点「起草资料申请」
- **THEN** 对话框列出标题、采购方、编号、起止日期与要问的，辖区是下拉；认不出时「起草」不可点，选了才可点；写明「只建草稿，不会提交；建好后打开申请卡，由你按申请卡上的步骤提交」，点了显示「正在起草…」（同上测试）
