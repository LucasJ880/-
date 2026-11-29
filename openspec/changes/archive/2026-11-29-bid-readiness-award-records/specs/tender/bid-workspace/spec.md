## MODIFIED Requirements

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

## ADDED Requirements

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
