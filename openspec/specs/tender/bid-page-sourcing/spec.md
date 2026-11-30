# tender/bid-page-sourcing Specification

## Purpose
「标书与报价」新页面第 ① 步「找供应商、询价」：一张「本项目的供应商」表看全来源、在用与否、询价进度与报价；空库也能在本页添加供应商、让系统去找、起草询价并批准自己的卡；询价仍是待批卡、人点了才发；看不到金额的人能起草询价但看不到报价。

## Requirements

### Requirement: 「本项目的供应商」表的行
新页面第 ① 步 SHALL 有一张「本项目的供应商」表，位置是 `#project-suppliers`。行是本项目关联卡里的供应商（含「不用了」的）与本项目没取消的询价轮次里的供应商，同一家只占一行；列 SHALL 是供应商、来源、状态、询价状态、报价（只在能看金额时）、操作（只在能编辑时）。排序 SHALL 是在用在前，同组内有关联卡的按卡的建立时间、没有的按这家最早一条询价明细的建立时间。读表出错（不是 404）时 SHALL 写「供应商表没加载出来，请刷新页面。」，并保留上一次成功的表。

#### Scenario: 关联卡与询价里的供应商合成一张表
- **WHEN** 项目有两张关联卡（一家在用、一家不用了），另有一家只出现在第 1 轮询价里，还有一轮已取消的询价里有第四家
- **THEN** 表里有三行，在用的两家在前、不用了的那家在后，没有第四家（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 读表出错
- **WHEN** 表已加载过一次，之后一次读表返回 500
- **THEN** 表照旧，写「供应商表没加载出来，请刷新页面。」（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 空表的写法
没有任何供应商时，表 SHALL 写「还没有供应商。添加一家，或让系统去找。」；「让系统去找」不可用时写「还没有供应商。添加一家。」；看的人不能编辑项目时写「还没有供应商。」。

#### Scenario: 三种空表
- **WHEN** 能编辑且能让系统去找、能编辑但不能让系统去找、只读的人分别打开没有供应商的项目
- **THEN** 依次是那三句（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 来源
每行的来源 SHALL 按先后命中：
1. 供应商来源是进口数据 →「进口线索」；
2. 供应商是从情报线索建出来的，或在本项目的供应商搜索里作为外部结果或新发现出现过，或本项目有一条已关联到它的外部线索 →「系统寻到」；
3. 其余 →「自己添加」。
本项目搜索里来自组织内部供应商库的候选 SHALL NOT 算「系统寻到」。

#### Scenario: 来源的先后与内部候选
- **WHEN** 一家来源是进口数据且也是本项目外部搜索结果；一家只是本项目外部搜索结果；一家只是别的项目的外部搜索结果；一家在本页自己添加、之后被本项目搜索的内部库列为候选
- **THEN** 依次是「进口线索」「系统寻到」「自己添加」「自己添加」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`；先后规则 `npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

### Requirement: 在用与不用了
状态列 SHALL 只有两种：关联卡标为未入选的写「不用了」，有原因时写「不用了（原因）」；其余（候选、短名单、入选、没有关联卡）写「在用」。供应商本身已停用时 SHALL 补「供应商已停用」。存储里的关联卡原值 SHALL NOT 因显示而改变。原因 SHALL 对所有能看这张表的人可见。

#### Scenario: 四个旧状态收成两个
- **WHEN** 四家的关联卡分别是候选、短名单、入选、未入选（原因「价格太高」），另一家没有关联卡且供应商已停用
- **THEN** 依次是在用、在用、在用、「不用了（价格太高）」、「在用 · 供应商已停用」；读表前后关联卡不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 每家的询价状态
询价状态 SHALL 按家算，先取最近一次发出的明细（轮次号最大、状态不是未发出）：
- 这家在一张已批准、正在发出的发询价卡里，且那一轮不早于最近一次发出的 →「已批准，正在发出」；
- 否则在一张待批的发询价卡里，且那一轮更晚或这家从没发出过 →「已起草待批」，卡已过期补「已过期」；
- 否则最近一次是回复、报价或拒绝 →「已回」，补「已报价」（任何一轮报过价）、「拒绝」或「回了没报价」；是已发出或没回复 →「已发」，没回复补「没回复」；
- 都没有 →「未询」。
已驳回、已执行完、发送失败或已取消的卡 SHALL NOT 算。

#### Scenario: 状态组合
- **WHEN** 一家只在关联卡里；一家在待批卡的第 1 轮里；一家第 1 轮报了价、第 2 轮在待批卡里；一家第 1 轮已发出；一家第 1 轮没回复；一家第 2 轮拒绝但第 1 轮报过价；一家在已批准正在发出的卡里；一家在已过期的待批卡里；一家在已驳回的卡里
- **THEN** 依次是未询、已起草待批、已起草待批、已发、「已发 · 没回复」、「已回 · 已报价」、「已批准，正在发出」、「已起草待批 · 已过期」、未询（纯函数 `npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`；卡的状态取法 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 报价列只给能看金额的人
报价列 SHALL 只在看的人能看金额（报价内部成本权限且有财务查看权，与新页面金额门同一判定）时出现，内容是这家轮次号最大的已报价明细的单价、总价与币种。看不到金额的人：页面 SHALL NOT 有报价列，表接口的响应 SHALL NOT 带报价字段。

#### Scenario: 能看与不能看
- **WHEN** 有财务查看权的项目负责人与没有财务查看权、能编辑项目的项目管理员分别读同一张表，其中一家报过价
- **THEN** 前者那一行有单价、总价、币种；后者的响应里每一行都没有报价字段，页面没有报价列（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`；页面 `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 添加供应商
能编辑项目的人 SHALL 能在表上方「添加供应商」，不离开本页，两种方式：
- 新建一家：名称（去首尾空白后 1–200 字）与邮箱（询价「邮箱就绪」的同一条规则）必填，联系人与电话可填；组织里已有同一邮箱（不分大小写）的在用供应商时按选那一家处理；
- 从组织供应商库选一家在用的。
SHALL 在一次事务里建供应商（新建时）、建关联卡或把「不用了」改回在用，并写一条关联审计。成功后 SHALL 写「已添加「名称」」「组织里已有这家供应商「名称」，已关联到本项目」或「「名称」已经在本项目的供应商里」（这时不写库）。校验不过 SHALL 返回 400 并写哪一项不对，什么都不写；选的供应商不属于本组织或已停用时 SHALL 返回 404「供应商库里没有这一家」。同一邮箱同时提交两次 SHALL 只建一家。

#### Scenario: 新建并关联
- **WHEN** 能编辑项目的人新建名称「合成供应商甲」、邮箱「a@fixture.test」
- **THEN** 组织里多一家供应商、项目多一张在用的关联卡、多一条关联审计；表里多一行，来源「自己添加」、询价状态「未询」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 同一邮箱、从库里选、已在本项目
- **WHEN** 组织里已有在用供应商邮箱「A@Fixture.test」，再新建邮箱「a@fixture.test」；从库里选一家没有邮箱的进口线索供应商；再选一次同一家
- **THEN** 第一次不新建、只建关联卡，写「组织里已有这家供应商…」；第二次建关联卡，表里来源「进口线索」；第三次不写库，写「已经在本项目的供应商里」（同一测试）

#### Scenario: 校验不过与并发
- **WHEN** 名称为空、邮箱是「a@b」、邮箱首尾带空格各提交一次；同一个新邮箱并发提交两次
- **THEN** 前三次都是 400、写哪一项不对、库里不变；并发两次后组织里只有一家这个邮箱的供应商（同一测试）

### Requirement: 改在用与不用了
能编辑项目的人 SHALL 能把一行改成「不用了」（原因可填，至多 200 字）或改回「在用」。请求的「在用」不是是或否时 SHALL 返回 400「提交的内容格式不对，请刷新后再试」。有关联卡时 SHALL 改那张卡：不用了写未入选并取消入选，改回在用写候选并清掉原因；没有关联卡时 SHALL 建一张，并发建卡 SHALL NOT 报错。状态没变时 SHALL NOT 写库。每次写库 SHALL 写一条关联审计，只记状态与原因。

#### Scenario: 改卡与建卡
- **WHEN** 把一张短名单的卡改成不用了（原因「交期太长」）再改回在用；把一家只在询价里的供应商改成不用了；对同一家并发改两次
- **THEN** 第一张卡依次是未入选（原因「交期太长」）、候选（无原因）；第二家多了一张未入选的卡；并发两次只有一张卡、没有 500；每次写库各一条审计（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 让系统去找
供应商情报对本组织开通、看的人能编辑项目且是本组织在职成员（超级管理员也要是本组织成员，既有的供应商情报接口不给平台旁路）时，表上方 SHALL 有「让系统去找」：点了触发既有的供应商情报搜索，SHALL NOT 调用模型。写法：
- 请求中写「正在找…（可能要一两分钟）」并不可再点；
- 搜完写「找到 N 家候选（未筛选），去采购工作台查看」，有外部线索时在「（未筛选）」后补「，另有 M 条外部线索」；
- 搜索失败写「这次没找成，请稍后再试」；
- 搜索还在跑写「这次搜索还在跑，请稍后去采购工作台看」；
- 建搜索被拒或请求出错写「这次没找成：」加原因（写法见「让系统去找出错与没找到时的写法」）。
不满足条件时按钮 SHALL NOT 出现，也 SHALL NOT 报错；搜到的候选 SHALL NOT 自动加进本项目。

#### Scenario: 按钮出现与否
- **WHEN** 供应商情报开通、能编辑的在职成员打开；没开通时打开；开通但只读的人打开；开通、能编辑但已不是组织在职成员的项目负责人打开；开通、不是本组织成员的超级管理员打开
- **THEN** 只有第一种有「让系统去找」（读表接口 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`；页面 `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 不调用模型与搜完的写法
- **WHEN** 扫新页面发起搜索的源码；搜索返回新建 3 家、去重 1 家候选、外部线索 0 条；另一次外部线索 2 条；另一次失败；另一次接口回 409
- **THEN** 发起搜索时带着不用模型的参数；依次写「找到 4 家候选（未筛选），去采购工作台查看」「找到 4 家候选（未筛选），另有 2 条外部线索，去采购工作台查看」「这次没找成，请稍后再试」「这次搜索还在跑，请稍后去采购工作台看」（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

### Requirement: 寻源建议摘要入口
自动建候选池与供应商情报都对本组织开通、看的人是组织在职成员（或超级管理员）且能看金额时，表下方 SHALL 有寻源建议的入口：系统为本项目当前那份分析自动建的候选池有 N 家（N > 0）时写「系统找到 N 家可能的供应商，查看」，否则写「查看系统的寻源建议」；点开 SHALL 显示情报页签那张寻源建议卡，不另写一套。不满足条件时 SHALL NOT 出现（寻源建议卡上有可比授标金额与市场价）。

#### Scenario: 入口的写法与条件
- **WHEN** 条件都满足且候选池 5 家；条件都满足但没有候选池；看不到金额；自动建池没开通
- **THEN** 依次是「系统找到 5 家可能的供应商，查看」「查看系统的寻源建议」、没有入口、没有入口（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 家数与寻源建议卡相同
- **WHEN** 系统为本项目当前那份分析自动建了 2 家的候选池
- **THEN** 读表接口给的家数是 2，与寻源建议卡那句话里的数相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 从表上起草询价
能编辑项目的人 SHALL 在表上方有「起草询价」、每个在用行有「向这家询价」，都打开既有的询价抽屉：
- 「起草询价」按表的顺序预先勾上在用、未询、邮箱就绪的供应商（至多 8 家），一家也没有时用抽屉原来的预选；
- 「向这家询价」只勾这一家；这家没有邮箱、已停用或不在入口可选名单里时不可点，并分别写「这家还没有邮箱，先补上邮箱」「这家供应商已停用」「这家现在不能询价」。
起草后 SHALL 仍是一张待批卡，批准前 SHALL NOT 发出任何东西。询价入口不可发时，两个按钮 SHALL 不可点并写入口给的原因；出路指向页面上看不到的询价轮次时 SHALL NOT 给那个链接。入口原因是没有能询价的供应商时，出路 SHALL 是本页的「添加供应商」。新页面上的询价区 SHALL NOT 再放「问供应商要价」按钮、按钮旁的说明与它自己的抽屉，手工建一轮照旧（询价区与入口出错的写法见「新页面询价区与询价入口出错的写法」）。

#### Scenario: 预先勾选与不可点
- **WHEN** 表里依次是在用未询邮箱就绪的甲、乙，在用未询没有邮箱的丙，在用已发的丁，不用了的戊；点「起草询价」；点乙的「向这家询价」；看丙的「向这家询价」
- **THEN** 前者勾上甲、乙；乙那一下只勾乙；丙的按钮不可点，写「这家还没有邮箱，先补上邮箱」（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 起草后仍待批
- **WHEN** 从表上起草询价并「生成并送审」
- **THEN** 多一张待批的发询价卡，那一行变成「已起草待批」，没有发出任何邮件（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 入口不可发与空库
- **WHEN** 看不到金额的人打开一个上周发出、这一轮还没结束的项目；另一个项目组织里没有能询价的供应商
- **THEN** 前者两个按钮不可点，写入口的那句原因，没有「查看第 N 轮」链接；后者出路是本页的「添加供应商」（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 添加供应商的校验与写法
添加供应商时联系人与电话 SHALL 各至多 100 字，超出写「联系人、电话各至多 100 字」；请求体不是 JSON 或格式不对 SHALL 返回 400「提交的内容格式不对，请刷新后再试」；保存出错 SHALL 返回 500「没保存成功，请稍后再试」，不带异常原文。邮箱比较 SHALL 按原样不分大小写，SHALL NOT 把邮箱里的符号当通配符。从库里选时搜不到匹配写「没有找到匹配的供应商（已在本项目的不再列出）」，库里没有可选的写「供应商库里没有可选的（已在本项目的不再列出）」，库没加载出来写「供应商库没加载出来，请重试」。

#### Scenario: 邮箱符号与校验
- **WHEN** 组织里已有邮箱「info.cn-…」的供应商，再新建邮箱「info_cn-…」与「info%cn-…」；联系人超过 100 字提交一次
- **THEN** 前两次各新建一家、不配到「info.cn」那家；后一次 400「联系人、电话各至多 100 字」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`；库选的写法 `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 让系统去找出错与没找到时的写法
「让系统去找」搜完一家候选也没有、也没有外部线索时 SHALL 写「这次没有找到候选，可以去采购工作台看搜索记录」。建搜索被拒（包括项目还没有可用的招标分析时的 409）或请求出错 SHALL 写「这次没找成：」加原因，SHALL NOT 写成「还在跑」：没有可用的招标分析写「项目还没有可用的招标分析，先到「招标要求」完成分析再来找」；招标要求来源不完整写「招标要求的来源无法证明完整，先到「招标要求」复核」；接口原话是中文时照给，带英文或内部术语时写「请稍后再试」。

#### Scenario: 建搜索被拒
- **WHEN** 建搜索返回 409 与「没有可用的招标分析」的错误码；另一次返回 500 与一句英文
- **THEN** 依次写「这次没找成：项目还没有可用的招标分析，先到「招标要求」完成分析再来找」「这次没找成：请稍后再试」（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

### Requirement: 新页面询价区与询价入口出错的写法
新页面询价区没有轮次时，能编辑的人 SHALL 看到「还没有询价轮次。在上面的表里点「起草询价」，选几家供应商，系统按已确认的要求生成询价单。」，不能编辑的人看到「还没有询价轮次。」。入口取不到时「起草询价」「向这家询价」SHALL 不可点并写「询价入口没加载出来，「起草询价」暂时不可用。」与「重试」；入口取到过、这次重取失败时 SHALL 照上一次的状态并写「询价入口这次没刷新成功，下面是上一次的状态。」与「重试」，询价区不另写。新页面上（表上方的提示、审批面板、轮次卡的结果条）说明里的「「问供应商要价」」SHALL 写成「「起草询价」」。

#### Scenario: 入口出错与按钮名
- **WHEN** 入口从没取到；入口取到过、这次重取失败；驳回后面板给「需要的话重新「问供应商要价」」
- **THEN** 依次写「询价入口没加载出来，「起草询价」暂时不可用。」「询价入口这次没刷新成功，下面是上一次的状态。」，询价区没有另一句；提示写「需要的话重新「起草询价」」（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 待批询价卡的审批面板
表上方 SHALL 为本项目每一张待批的发询价卡显示审批面板，内容与询价区轮次卡里的审批面板相同（收件人、邮件正文、附件信息），SHALL NOT 含任何供应商报价。谁能批准或驳回 SHALL 照审批中心原有的判定。批准或驳回后，表与询价区 SHALL 刷新。

#### Scenario: 看不到金额的人批自己起草的卡
- **WHEN** 能编辑、没有财务查看权的人从表上起草了一张卡、关掉抽屉
- **THEN** 表上方有这张卡的审批面板，没有报价；审批中心判定他能批准、能驳回；卡批准后（正在发出）那一行变成「已批准，正在发出」（面板 `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`；能批与批准后的那一行 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 第 ① 步写成功后刷新
添加供应商、改在用与不用了、起草询价、在表上方或询价区批准与驳回成功后，新页面 SHALL 重新读表、刷新询价区的入口与轮次，并请求一次页面汇总。

#### Scenario: 添加后刷新
- **WHEN** 在表上方添加一家供应商成功
- **THEN** 表重新读取并多一行，询价区重新取入口，页面汇总被请求一次（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 看不到金额的人在第 ① 步能做的事
看不到金额但能编辑项目的人 SHALL 能用表（没有报价列）、「添加供应商」、「让系统去找」（满足条件时）、「起草询价」与「向这家询价」、抽屉与待批卡的审批面板。带供应商报价的询价轮次明细与寻源建议入口 SHALL 只给能看金额的人。看不到金额的人在表下方 SHALL 看到「询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。」

#### Scenario: 看不到金额的项目管理员
- **WHEN** 能编辑项目、没有财务查看权的人打开新页面第 ① 步，并从表上起草询价
- **THEN** 有表、「添加供应商」、「起草询价」，没有报价列、询价轮次明细与寻源建议入口，有那一句说明；起草得到一张待批卡（页面 `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`；待批卡 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 没有编辑权限的人只读
不能编辑项目的人 SHALL 只看到表与（能看金额时）表下方的区块，SHALL NOT 看到「添加供应商」「让系统去找」「起草询价」、操作列、待批卡的审批按钮与「进入采购工作台」（采购工作台链接只给能编辑的人）。

#### Scenario: 只读成员
- **WHEN** 只读的项目成员打开第 ① 步
- **THEN** 页面只有表，没有那三个按钮与操作列（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 三个接口的守卫与门
读表（`GET /api/projects/{id}/bid-page/suppliers`）SHALL 先过项目读权限；添加供应商（`POST` 同一地址）与改状态（`PATCH …/suppliers/{供应商 id}`）SHALL 先过项目写权限，再要求组织在职成员（超级管理员除外），否则 403「只有本组织在职的项目负责人或项目管理员能改」。之后开关关着、组织不在名单里或不是招投标项目时 SHALL 返回 404「新版标书与报价页未启用」，在读请求体与读写库之前。改状态的供应商不属于本组织或不在本项目的行里时 SHALL 返回 404「这家供应商不在本项目里」。

#### Scenario: 守卫与门
- **WHEN** 没登录调用；只读成员调两个写接口；已不是组织在职成员的项目负责人调添加；开关关着调用；组织不在名单里调用；对别的组织的供应商改状态；对本组织但不在本项目的供应商改状态
- **THEN** 依次 401、403、403、404（请求体没被读）、404、404、404，库里都不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 开关开着时询价说明里的「招标要求」
新页面开关对本组织开着时，询价相关说明里的「「需求」」SHALL 写成「「招标要求」」，覆盖：询价入口的说明与出路；生成并送审失败的说明与出路；送审时询价单附件失败的说明（网页与 Muse 同一句）；批准后发信前附件命中身份的说明（网页、审批中心与 Muse 同一句）；附件预览的拒绝说明；新页面里审批面板的提前说明。招标要求页签上的自动起草失败说明与出路、审批中心里审批面板的提前说明 SHALL NOT 因此改变。开关关着时这些说明 SHALL 与改动前逐字相同。只有带书名号的「「需求」」SHALL 被替换。开关开着时，网页询价入口的提醒里「投标决定是不投（No-Go…）」SHALL 写成「投标决定是不投（…）」、「问供应商要价」SHALL 写成「起草询价」，SHALL NOT 出现「No-Go」；Muse 的提醒 SHALL NOT 因此改变。

#### Scenario: 开与关
- **WHEN** 要求未确认时读询价入口、生成并送审、Muse 发询价遇到询价单超过 5 MB、执行时附件命中身份，各在开关开与关时做一次
- **THEN** 开着时说明与出路写「「招标要求」」，网页与 Muse 同一句；关着时与改动前逐字相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 只换那四个字符
- **WHEN** 说明里有「「需求」」也有不带书名号的「需求」
- **THEN** 只换带书名号的那处（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

#### Scenario: 询价入口的不投提醒
- **WHEN** 情报室决定是不投，开关开与关时分别读网页询价入口
- **THEN** 开着时提醒是「投标决定是不投（2026年11月10日定的）：照常可以询价，请确认是否还要起草询价」，没有「No-Go」；关着时与改动前逐字相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`；改写：`npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts`）

### Requirement: 不输出与不外发的内容
读表接口的响应 SHALL 只有：行、能不能编辑、能不能看金额、让系统去找可不可用、寻源建议家数（只在能看金额时）、采购工作台地址；每行 SHALL 只带供应商 id、名称、来源、在用与否与原因、供应商是否停用、询价状态与明细、邮箱是否就绪（不给地址），以及能看金额时的报价。两个写接口 SHALL 只回供应商 id、名称与这次做了什么。任何响应 SHALL NOT 带供应商的联系方式、备注、落地价或成本。添加供应商、改状态 SHALL NOT 发通知、邮件或对外消息；「让系统去找」只经既有的外部检索通道发查询，SHALL NOT 对任何人发送内容。审计 SHALL NOT 记报价或金额。

#### Scenario: 字段白名单与不发通知
- **WHEN** 能看金额与看不到金额的人各读一次表；添加一家供应商、改一次状态
- **THEN** 响应的键都在白名单里，看不到金额的人没有报价与寻源建议家数；通知条数不变、没有新的待批卡（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 开关关着时零变化
新页面开关关着、或组织不在名单里时：改版前的页面 SHALL 与改动前逐字节相同；询价抽屉、询价区、审批面板在不传新页面属性时的输出 SHALL 与改动前相同；询价入口、生成并送审、Muse、发信前与预览的输出 SHALL 与改动前逐字相同；三个新接口 SHALL 在守卫之后返回 404。

#### Scenario: 共用组件不传新属性
- **WHEN** 渲染询价抽屉、询价区、审批面板，不传新页面属性
- **THEN** 输出与改动前录下的相同（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 入口响应
- **WHEN** 开关关着读询价入口
- **THEN** 整份响应与改动前相同：没有截标日的那一项，可选名单没有并进本项目供应商，说明没有替换（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）
