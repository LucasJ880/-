## MODIFIED Requirements

### Requirement: 读取返回算出的结果
读取 SHALL 在已存内容之外返回由它确定性算出的结果：价格表结构校验；有尺寸要求的各行的尺寸对照；带认证要求的各行的认证闸；文件领取方汇总（领取方数、我方条目、竞争对手领取方数，投标人数未知）；可投标判定；十三个阶段的决定与三张清单。我方名称 SHALL 取自项目所属组织的名称。截标时间 SHALL 取自项目记录。阶段决定所需的「手头材料」SHALL 由服务端从实际数据推导：项目有文件或已存价格表 → 有招标文件；已存领取方名单 → 有名单；该项目询价里已有报价的供应商 → 有供应商报价；项目组织开了进口线索导入且该项目有导入的进口记录（未被标为不采用）→ 有进口线索；有符合口径的授标记录或关联的历史采购（见「历史授标或采购记录这份材料的口径」）→ 有历史授标或采购记录。读取结果 SHALL NOT 含任何成本、报价金额或毛利，也 SHALL NOT 含进口记录、授标记录或采购记录的条数或内容。保存返回的结果 SHALL 与读取相同。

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
- **THEN** 手头材料有历史授标或采购记录，「历史授标与采购」阶段的决定为执行、说明「只处理人工提供的历史授标或采购记录」，未接通或仅人工清单里没有它；读取结果里没有中标方、金额、招标编号，除材料与阶段外与写入这条记录之前逐字相同（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）；`npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts`

## ADDED Requirements

### Requirement: 历史授标或采购记录这份材料的口径
「历史授标或采购记录」SHALL 在下面任一条成立时算有：授标情报开关开着，本组织有一条状态为有效、核实状态为人工确认或系统核实的授标记录，且它的采购方与本项目采购方规范化后相同、或它挂在本项目上；采购记录开关开着，本项目关联了一份关系为「前序」或「相关历史」的采购。由本项目自己的项目结果回灌写入的授标记录（我方中标、我方未中标时填的中标方，含撤回后重记的）SHALL NOT 算；待复核、AI 抽取未确认、已撤回的授标记录与关系为「当前」的采购 SHALL NOT 算。哪个开关关着，系统 SHALL NOT 查对应的记录。

#### Scenario: 只有待复核或本项目自己的结果
- **WHEN** 本项目采购方只有待复核的人工录入、AI 抽取未确认或已撤回的授标记录，或只有本项目自己的项目结果回灌写入的记录，或这些记录在别的组织
- **THEN** 手头材料里没有历史授标或采购记录，「历史授标与采购」阶段仍为仅人工，读取结果与没有本功能时相同（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 挂在本项目上或来自我方别的项目
- **WHEN** 项目没有填采购方，但在本项目的历史授标检索里人工确认了一条授标；或同一采购方的授标来自我方另一个项目的结果回灌
- **THEN** 两种情形都算有历史授标或采购记录，阶段为执行（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 关联了历史采购
- **WHEN** 采购记录开关开着，本项目关联了一份「前序」或「相关历史」采购；或只关联了「当前」那份、或关联在别的项目上
- **THEN** 前一种算有、阶段为执行；后两种不算、阶段仍为仅人工（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）

#### Scenario: 开关关着
- **WHEN** 授标情报开关与采购记录开关都关着，库里有本项目采购方已确认的授标与本项目关联的前序采购
- **THEN** 手头材料里没有历史授标或采购记录，读取结果与没有本功能时相同，也不查这两类记录（`NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts`）
