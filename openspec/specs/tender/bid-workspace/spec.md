# tender/bid-workspace Specification

## Purpose
规定按项目存取「投标工作区」的接口：开关与访问控制、能保存什么与怎么校验、读取时返回哪些算出的结果，以及不落库的成本核算。财务数据不进入会被普通项目成员读到的存储。

## Requirements

### Requirement: 开关默认关闭且关闭时零影响
投标工作区的全部接口 SHALL 受开关 `TENDER_BID_WORKSPACE_ENABLED` 与组织白名单 `TENDER_BID_WORKSPACE_ORG_ALLOWLIST` 控制。开关未设、为假、或项目所属组织不在非空的白名单内时，接口 SHALL 返回 404，SHALL NOT 读取或写入任何投标工作区数据，SHALL NOT 建立情报室记录。白名单为空时 SHALL 对所有组织生效。

#### Scenario: 开关关闭
- **WHEN** 开关未设，项目负责人请求 `GET /api/projects/{id}/bid-workspace`，再 `PUT` 一份价格表
- **THEN** 两次都返回 404；该项目没有新建情报室记录，也没有审计记录（`npx tsx src/lib/tender-bid-workspace/__tests__/bid-workspace-db.isolated.test.ts`）

#### Scenario: 组织不在白名单
- **WHEN** 开关打开、白名单只含另一个组织
- **THEN** 返回 404（同一测试）

### Requirement: 访问控制与租户隔离
读取 SHALL 要求项目读权限，保存 SHALL 要求项目写权限，判定沿用既有的项目访问规则。项目所属组织 SHALL 只取自服务端加载的项目记录；请求里出现的组织或用户标识 SHALL 被忽略。不属于该项目所在组织的用户 SHALL NOT 读到或改到该项目的投标工作区。

#### Scenario: 其它组织的用户
- **WHEN** 另一个组织的管理员请求读取或保存本组织某项目的投标工作区
- **THEN** 被拒绝（403 或 404），数据未变（同一测试）

#### Scenario: 只读成员不能保存
- **WHEN** 只有项目读权限的成员发起保存
- **THEN** 返回 403，数据未变；该成员读取仍然成功（同一测试）

#### Scenario: 请求体里伪造组织与用户
- **WHEN** 有写权限的成员保存时在请求体里附带另一个组织的标识与另一个用户的标识
- **THEN** 保存成功，数据落在项目自己的组织下，审计记录的操作者是登录用户（同一测试）

### Requirement: 可保存的内容与校验
投标工作区 SHALL 只保存：价格表行项；每行的拟投品牌、型号、产品尺寸；每行的证书（状态、覆盖范围、发证机构、是否在加拿大受认可、所列型号、到期日）；文件领取方名单；补遗（编号、日期、影响的行号、说明）。保存前 SHALL 逐字段校验类型与长度，行项不超过 300 行；校验失败 SHALL 返回 400 与中文说明，SHALL NOT 写入任何内容。价格表行项结构无效（行号不连续、单位不识别等）时 SHALL 允许保存，并在读取结果里列出问题。投标工作区 SHALL NOT 保存供应商报价、成本假设、成本、报价或毛利。

#### Scenario: 保存后读回
- **WHEN** 保存渥太华 18 行价格表、第 13 行的品牌型号与一张证书、9 家的领取方名单、第 1 号补遗
- **THEN** 读取返回相同的内容（同一测试）

#### Scenario: 字段类型错误
- **WHEN** 某一行的数量写成一个对象，或行项超过 300 行
- **THEN** 返回 400 与中文说明，已存内容不变（同一测试）

#### Scenario: 请求体里带成本字段
- **WHEN** 保存请求里夹带供应商报价或成本字段
- **THEN** 这些字段不被保存；读回的内容里没有它们（同一测试）

### Requirement: 保存不影响同一存储位里的其它内容
保存投标工作区 SHALL 只改动它自己的内容；同一存储位里由其它功能写入的内容 SHALL 原样保留。分块保存（只给价格表，或只给领取方名单）时，未给出的块 SHALL 保持原值。两次保存并发发生时 SHALL NOT 丢失其中一次的改动。

#### Scenario: 其它功能的内容原样保留
- **WHEN** 情报室里已有定价输入与公告监控配置，随后保存价格表
- **THEN** 定价输入与公告监控配置与保存前逐字相同（同一测试）

#### Scenario: 分块保存
- **WHEN** 先保存价格表，再只保存领取方名单
- **THEN** 两者都在（同一测试）

#### Scenario: 并发保存
- **WHEN** 同时发起两次保存，一次只给价格表，一次只给领取方名单
- **THEN** 两者都在（同一测试）

### Requirement: 保存留痕且操作者来自登录身份
每次成功的保存 SHALL 写一条审计记录，含操作者、组织、项目与改动了哪几块。操作者 SHALL 取自登录会话，SHALL NOT 取自请求内容。审计记录 SHALL NOT 含证书全文以外的敏感内容或任何金额。

#### Scenario: 审计记录
- **WHEN** 项目负责人保存价格表
- **THEN** 多出一条审计记录，操作者是该负责人，动作为投标工作区更新，改动块为价格表（同一测试）

### Requirement: 读取返回算出的结果
读取 SHALL 在已存内容之外返回由它确定性算出的结果：价格表结构校验；有尺寸要求的各行的尺寸对照；带认证要求的各行的认证闸；文件领取方汇总（领取方数、我方条目、竞争对手领取方数，投标人数未知）；可投标判定；十三个阶段的决定与三张清单。我方名称 SHALL 取自项目所属组织的名称。截标时间 SHALL 取自项目记录。阶段决定所需的「手头材料」SHALL 由服务端从实际数据推导：项目有文件或已存价格表 → 有招标文件；已存领取方名单 → 有名单；该项目询价里已有报价的供应商 → 有供应商报价；项目组织开了进口线索导入且该项目有导入的进口记录（未被标为不采用）→ 有进口线索；有符合口径的授标记录或关联的历史合同（见「历史授标或采购记录这份材料的口径」）→ 有历史授标或采购记录。读取结果 SHALL NOT 含任何成本、报价金额或毛利，也 SHALL NOT 含进口记录、授标记录或历史合同的条数或内容。保存返回的结果 SHALL 与读取相同。

#### Scenario: 渥太华读取结果
- **WHEN** 存入渥太华 18 行、9 家领取方名单（含我方）与第 1 号补遗，第 13–15 行没有证书，项目截标时间已过
- **THEN** 读取返回：价格表有效；领取方数 9、竞争对手领取方数 8、投标人数未知；第 13–15 行认证阻断；可投标判定为不可投标；阶段清单里供应商外联等四项为停下等批准（同一测试）

#### Scenario: 读取结果里没有金额
- **WHEN** 检查读取结果的全部字段
- **THEN** 没有成本、单位报价、行合计、利润、毛利率字段（同一测试）

#### Scenario: 导入了进口记录
- **WHEN** 组织开了进口线索导入，项目导入过一条进口记录，读取投标工作区
- **THEN** 手头材料有进口线索，「进口线索」阶段的决定为执行、说明「只处理人工提供的进口线索」，未接通清单里没有它；读取结果里没有进口商、出口商、来源网址（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/readiness-count-db.isolated.test.ts`；`npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts`）

#### Scenario: 进口线索导入开关关闭或没有记录
- **WHEN** 组织没开进口线索导入（即使库里有这个项目的导入记录）；或开了但项目没有导入记录（只有别的项目、别的组织的记录）；或唯一一条已被标为不采用
- **THEN** 手头材料里没有进口线索，「进口线索」阶段仍为未接通，读取结果与没有本功能时相同（`readiness-count-db.isolated.test.ts`）

#### Scenario: 有已确认的历史授标
- **WHEN** 授标情报开关开着，本组织有一条人工确认的授标记录，采购方与本项目采购方规范化后相同，读取投标工作区
- **THEN** 手头材料有历史授标或采购记录，「历史授标与采购」阶段的决定为执行，未接通或仅人工清单里没有它；读取结果里没有中标方、金额、招标编号，除材料与阶段外与写入这条记录之前逐字相同（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`；`npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts`）

### Requirement: 成本核算不落库且按财务权限
`POST /api/projects/{id}/bid-workspace/cost-sheet` SHALL 以请求里的成本输入与已存的价格表行项算出核算表，返回视图、Markdown 与带成本的可投标判定。它 SHALL 要求财务查看权（平台超级管理员、持企业级财务键者或项目负责人）；没有该权限的项目成员 SHALL 得到 403。它 SHALL NOT 保存成本输入或计算结果，SHALL NOT 写审计以外的任何数据。成本输入里引用了价格表里不存在的行号时 SHALL 返回 400。还没有保存价格表时 SHALL 返回 409 与说明。

#### Scenario: 项目负责人算出核算表
- **WHEN** 项目负责人对已存的 18 行价格表提交一组成本输入
- **THEN** 返回核算表视图（行项 18 行、合计块、假设与出处、阻断与提示）与 Markdown；合计等于逐行之和（同一测试）

#### Scenario: 没有财务权限的成员
- **WHEN** 一名有项目写权限但没有财务查看权的成员提交同样的请求
- **THEN** 返回 403（同一测试）

#### Scenario: 不落库
- **WHEN** 成本核算请求成功之后读取投标工作区与情报室记录
- **THEN** 其中没有任何成本输入或计算结果（同一测试）

#### Scenario: 还没有价格表
- **WHEN** 项目还没有保存价格表就请求成本核算
- **THEN** 返回 409，说明先保存价格表（同一测试）

### Requirement: 不对外、不调模型
投标工作区的接口 SHALL NOT 发送邮件、建立审批、调用模型或访问外部网络。

#### Scenario: 源码断言
- **WHEN** 检查 `src/lib/tender-bid-workspace/` 与两个路由文件的源码
- **THEN** 没有发信、建立审批、模型调用或外部网络请求的引用（`npx tsx src/lib/tender-bid-workspace/__tests__/workspace-contract.test.ts`）

### Requirement: 历史授标或采购记录这份材料的口径
「历史授标或采购记录」SHALL 在下面任一条成立时算有：授标情报开关开着，本组织有一条状态为有效、核实状态为人工确认或系统核实的授标记录，且它的采购方与本项目采购方规范化后相同、或它挂在本项目上；采购记录开关开着，本项目关联了一份关系为「前序」或「相关历史」的历史合同。本项目登记投标结果时自动写入的授标记录（我方中标、我方没中时填的中标方，含撤回后重记的）SHALL NOT 算，是不是这种记录 SHALL 以该记录最早的来源为准；招标编号与本项目的招标编号规范化后相同的授标记录（这一标自己的授标）SHALL NOT 算；「待人工复核」「AI 提取·待确认」、已撤回的授标记录与关系为「当前」的合同 SHALL NOT 算。哪个开关关着，系统 SHALL NOT 查对应的记录。

#### Scenario: 只有不算的授标
- **WHEN** 本项目采购方只有「待人工复核」（含核实状态待人工复核、记录状态有效的）、「AI 提取·待确认」、人工确认但记录状态待复核、已撤回的授标，或只有别的采购方、别的组织（即使挂着本项目 id）的授标，或只有本项目登记投标结果时写入的记录（含撤回后重记的）
- **THEN** 手头材料里没有历史授标或采购记录，「历史授标与采购」阶段仍为仅人工，读取结果与什么都没有时逐字相同（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 这一标自己的授标
- **WHEN** 项目填了招标编号 `PW-AR-7788`，本组织有同一采购方、招标编号写成 `pw ar 7788` 的系统核实授标（外部情报自动观察到这一标的公开授标），也有挂在本项目上、同一编号的授标；这类授标超过一页
- **THEN** 都不算，阶段仍为仅人工；同一采购方、没填招标编号的另一个项目算有；再有一条别的招标编号的授标（排在第二页）时本项目算有（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 系统核实的公开授标
- **WHEN** 本组织有一条系统核实（自动检索观察到）的有效授标，采购方与本项目相同
- **THEN** 算有历史授标或采购记录（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 以最早的来源为准
- **WHEN** 挂在本项目上的一条授标，最早的来源是本项目历史授标检索的人工确认，后来本项目登记结果时又挂上；另一条最早的来源是本项目登记结果时写入的，后来又被公开数据观察到
- **THEN** 前一条算，后一条不算（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 没填采购方的项目与我方另一个项目的结果
- **WHEN** 一个项目没有填采购方，但在它的历史授标检索里人工确认了一条授标；另一个项目与我方另一个项目登记的结果是同一采购方
- **THEN** 两个项目都算有，阶段为执行；前一条授标对别的项目不算（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 关联了历史合同
- **WHEN** 采购记录开关开着，本项目关联了一份「前序」或「相关历史」合同；或只关联了「当前」那份、或关联在别的项目上、或别的组织的关联挂着本项目 id
- **THEN** 前一种算有、阶段为执行；后几种不算、阶段仍为仅人工（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 只开一个开关
- **WHEN** 只开授标情报开关；或只开采购记录开关
- **THEN** 前者只有靠授标的项目为执行、只有历史合同关联的项目为仅人工；后者反过来（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 开关都关
- **WHEN** 授标情报开关与采购记录开关都关着，库里有本项目采购方已确认的授标与本项目关联的前序合同
- **THEN** 手头材料里没有历史授标或采购记录，读取结果与什么都没有的项目相同，也不查这两类记录（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 撤回后回到原样
- **WHEN** 让阶段变为执行的那条授标被组织管理员撤回
- **THEN** 下次读取时阶段回到仅人工，整个读取响应与写入那条授标之前逐字相同（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

### Requirement: 授标那一半只给本组织有效成员
授标记录是本组织跨项目的信息：投标工作区的读取与保存 SHALL 只在调用人是平台超级管理员或本组织有效成员时查授标记录；否则（如已被移出组织、项目成员关系还在的人）SHALL NOT 查，这一半按没有算，项目关联的历史合同 SHALL 照常算。成本核算、项目页「下一步」与投标页摘要不输出阶段表，SHALL NOT 查授标记录，也 SHALL NOT 查历史合同关联。

#### Scenario: 被移出组织的项目成员
- **WHEN** 本组织有本项目采购方已确认的授标；一个项目成员已被移出组织，读投标工作区
- **THEN** 他看到的「历史授标与采购」仍为仅人工、手头材料里没有这份材料，这次读取一次都不查授标记录（历史合同照查）；同一时刻组织管理员读同一项目看到执行；本项目关联了前序合同后，他看到的也是执行（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 成本核算与「下一步」
- **WHEN** 本组织有本项目采购方已确认的授标，项目负责人调用成本核算、读项目页「下一步」
- **THEN** 两次请求都一次不查授标记录、一次不查历史合同关联；对照：组织管理员读投标工作区时两类都查（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

### Requirement: 查不出来时按没有
查授标记录或历史合同关联出错时，系统 SHALL 把出错的那一半按没有算，并记一行不含名称、id 与错误原文的警告；投标工作区读取与保存、成本核算、项目页「下一步」与投标页摘要 SHALL 照常返回，SHALL NOT 因此失败。

#### Scenario: 查询出错
- **WHEN** 读投标工作区时授标记录的查询（采购方相同的那一步、挂在本项目上的记录、它们的来源，任一处）或历史合同关联的查询出错
- **THEN** 读取返回 200，出错的那一半按没有、阶段为仅人工（另一半有记录时照样执行）；每次出错记一行警告，不含项目或组织的名称与 id、不含错误原文（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）
