## Purpose

「标书与报价」新页面第 ① 步「找供应商、询价」：一张「本项目的供应商」表看全来源、在用与否、询价进度与报价；空库也能在本页添加供应商、让系统去找、起草询价；询价从表上发起，仍是待批卡、人点了才发；看不到金额的人能起草询价但看不到报价。

## ADDED Requirements

### Requirement: 「本项目的供应商」表的行
新页面第 ① 步 SHALL 有一张「本项目的供应商」表，行是本项目关联卡里的供应商（含「不用了」的）与本项目没取消的询价轮次里的供应商，同一家只占一行。列 SHALL 依次是供应商、来源、状态、询价状态、报价（只在能看金额时有）、操作。排序 SHALL 是在用在前，同组内按关联卡建立时间，没有关联卡的按第一次询价时间。没有任何供应商时 SHALL 写「还没有供应商。添加一家，或让系统去找。」，「让系统去找」不可用时只写前一句。

#### Scenario: 关联卡与询价里的供应商合成一张表
- **WHEN** 项目有两张关联卡（一家在用、一家不用了），另有一家只出现在第 1 轮询价里，还有一轮已取消的询价里有第四家
- **THEN** 表里有三行，在用的两家在前、不用了的那家在后，没有第四家（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 空表
- **WHEN** 项目没有关联卡也没有询价；另一次同样的项目但「让系统去找」不可用
- **THEN** 前者写「还没有供应商。添加一家，或让系统去找。」，后者只写「还没有供应商。添加一家。」（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 来源
每行的来源 SHALL 按先后命中：供应商来源是进口数据 →「进口线索」；这家出现在本项目任一次供应商搜索的候选里 →「系统寻到」；其余 →「自己添加」。

#### Scenario: 三种来源
- **WHEN** 一家供应商来源是进口数据且也在本项目搜索候选里；一家只在本项目搜索候选里；一家在别的项目的搜索候选里；一家都不是
- **THEN** 依次是「进口线索」「系统寻到」「自己添加」「自己添加」（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

### Requirement: 在用与不用了
状态列 SHALL 只有两种：关联卡标为未入选的写「不用了」，有原因时带原因；其余（候选、短名单、入选、没有关联卡）写「在用」。存储里的关联卡原值 SHALL NOT 因显示而改变。

#### Scenario: 四个旧状态收成两个
- **WHEN** 四家供应商的关联卡分别是候选、短名单、入选、未入选（原因「价格太高」），另一家没有关联卡
- **THEN** 依次是在用、在用、在用、「不用了（价格太高）」、在用；读表前后关联卡的值不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 每家的询价状态
询价状态 SHALL 按家算：取这家最近一次发出的询价明细（轮次号最大、状态不是未发出），待批、没过期的发询价卡里这家所在轮次的号更大或这家从没发出过时，SHALL 写「已起草待批」；否则最近一次是回复、报价或拒绝时写「已回」，并补「已报价」（任何一轮报过价）、「拒绝」或「回了没报价」；是已发出或没回复时写「已发」，没回复补「没回复」；都没有时写「未询」。过期或已处理的发询价卡 SHALL NOT 算待批。

#### Scenario: 状态组合
- **WHEN** 一家只在关联卡里；一家在待批卡的第 1 轮里；一家第 1 轮报了价、第 2 轮在待批卡里；一家第 1 轮已发出；一家第 1 轮没回复；一家第 2 轮拒绝但第 1 轮报过价；一家在一张已过期的卡里
- **THEN** 依次是未询、已起草待批、已起草待批、已发、「已发 · 没回复」、「已回 · 已报价」、未询（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

### Requirement: 报价列只给能看金额的人
报价列 SHALL 只在看的人能看金额（报价内部成本权限且有财务查看权，与新页面金额门同一判定）时出现，内容是这家轮次号最大的已报价明细的单价、总价与币种。看不到金额的人：页面 SHALL NOT 有报价列，表接口的响应 SHALL NOT 带报价字段。

#### Scenario: 能看与不能看
- **WHEN** 有财务查看权的项目负责人与没有财务查看权、能编辑项目的项目管理员分别读同一张表，其中一家报过价
- **THEN** 前者那一行有单价、总价、币种；后者的响应里每一行都没有报价字段、页面没有报价列（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 添加供应商
能编辑项目的人 SHALL 能在表上方「添加供应商」，名称与邮箱必填，联系人与电话可填，不离开本页。邮箱 SHALL 用询价「邮箱就绪」的同一条规则；名称去首尾空白后 1–200 字。组织里已有同一邮箱（不分大小写）的在用供应商时 SHALL 只关联那一家并写「组织里已有这家供应商「名称」，已关联到本项目」；否则 SHALL 在同一事务里建供应商与关联卡（在用），并写一条关联审计。校验不过时 SHALL NOT 写任何东西。

#### Scenario: 新建并关联
- **WHEN** 能编辑项目的人添加名称「合成供应商甲」、邮箱「a@fixture.test」
- **THEN** 组织里多一家供应商、项目多一张在用的关联卡、多一条关联审计；表里多一行，来源「自己添加」，询价状态「未询」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 同一邮箱只关联
- **WHEN** 组织里已有在用供应商邮箱「A@Fixture.test」，再添加邮箱「a@fixture.test」
- **THEN** 不新建供应商，只建关联卡，返回写明是关联已有的那一家（同一测试）

#### Scenario: 校验不过
- **WHEN** 名称为空、或邮箱是「a@b」、或邮箱首尾带空格
- **THEN** 都返回 400，组织与项目里什么都没写（同一测试）

### Requirement: 改在用与不用了
能编辑项目的人 SHALL 能把一行改成「不用了」（可填原因，至多 200 字，不填写「不用了」）或改回「在用」。有关联卡时 SHALL 改那张卡：不用了写未入选并取消入选，改回在用写候选并清掉原因；只在询价里出现、没有关联卡时 SHALL 建一张。状态没变时 SHALL NOT 写库。每次写库 SHALL 写一条关联审计，只记状态与原因。

#### Scenario: 改卡与建卡
- **WHEN** 把一张短名单的卡改成不用了（原因「交期太长」）再改回在用；把一家只在询价里的供应商改成不用了
- **THEN** 第一张卡依次是未入选（原因「交期太长」）、候选（无原因）；第二家多了一张未入选的卡；每次各一条审计（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 让系统去找
供应商情报对本组织开通、且看的人能编辑项目时，表上方 SHALL 有「让系统去找」，点了触发既有的供应商情报搜索，且 SHALL NOT 调用模型（检索简报只用确定性的那份）；搜完写「找到 N 家候选（另有 M 条外部线索），去采购工作台查看」，M 为 0 时不写括号，失败写「这次没找成，请稍后再试」，搜索还在跑时写「这次搜索还在跑，请稍后再看」。供应商情报没开通或看的人不能编辑时，按钮 SHALL NOT 出现，也 SHALL NOT 报错。搜到的候选 SHALL NOT 自动加进本项目。

#### Scenario: 按钮出现与否
- **WHEN** 供应商情报开通、能编辑项目的人打开；没开通时打开；开通但只读的人打开
- **THEN** 只有第一种有「让系统去找」（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 不调用模型
- **WHEN** 扫新页面发起搜索的源码
- **THEN** 发起搜索时带着「不用模型」的参数（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

#### Scenario: 搜完的写法
- **WHEN** 搜索返回新建 3 家、去重 1 家候选、外部线索 0 条；另一次返回失败
- **THEN** 写「找到 4 家候选，去采购工作台查看」与「这次没找成，请稍后再试」（同一测试）

### Requirement: 寻源建议摘要入口
自动建候选池对本组织开通时，表下方 SHALL 有寻源建议的入口：系统为本项目自动建的候选池有 N 家（N > 0）时写「系统找到 N 家可能的供应商，查看」，否则写「查看系统的寻源建议」；点开 SHALL 显示情报页签那张寻源建议卡，不另写一套。没开通时 SHALL NOT 出现。

#### Scenario: 入口的写法
- **WHEN** 开通且候选池 5 家；开通但没有候选池；没开通
- **THEN** 依次是「系统找到 5 家可能的供应商，查看」「查看系统的寻源建议」、没有入口（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 家数与寻源建议卡相同
- **WHEN** 系统为本项目当前那份分析自动建了 2 家的候选池
- **THEN** 表接口给的家数是 2，与寻源建议卡那句话里的数相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 从表上起草询价
能编辑项目的人 SHALL 在表上方有「起草询价」、每个在用行有「向这家询价」，都打开既有的询价抽屉：「起草询价」预先勾上在用、未询、邮箱就绪的本项目供应商（至多 8 家，一家也没有时用抽屉原来的预选），「向这家询价」只勾这一家。起草后 SHALL 仍是一张待批卡，批准前 SHALL NOT 发出任何东西。询价入口不可发（有待批卡、这一轮没结束、要求未确认等）时两个按钮 SHALL 不可点，并写入口给的原因。新页面上的询价区 SHALL NOT 再放自己的「问供应商要价」按钮与抽屉，手工建一轮照旧。

#### Scenario: 预先勾选
- **WHEN** 本项目有在用未询邮箱就绪的两家、在用未询没有邮箱的一家、在用已发的一家、不用了的一家；点「起草询价」；点第五家以外某一家的「向这家询价」
- **THEN** 前者勾上那两家；后者只勾那一家（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 起草后仍待批
- **WHEN** 从表上起草询价并「生成并送审」
- **THEN** 多一张待批的发询价卡，那一行变成「已起草待批」，没有发出任何邮件（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 入口不可发
- **WHEN** 项目有一张待批的发询价卡
- **THEN** 「起草询价」与「向这家询价」都不可点，写入口给的那句原因（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 看不到金额的人在第 ① 步能做的事
看不到金额但能编辑项目的人 SHALL 能用表（没有报价列）、「添加供应商」、「让系统去找」、「起草询价」与「向这家询价」、抽屉与抽屉里的审批面板。带供应商报价的询价轮次明细 SHALL 只给能看金额的人；看不到金额的人在表下方 SHALL 看到「询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。」

#### Scenario: 看不到金额的项目管理员起草询价
- **WHEN** 能编辑项目、没有财务查看权的人打开新页面第 ① 步
- **THEN** 有表、「添加供应商」、「起草询价」，没有报价列，没有询价轮次明细，有那一句说明；他起草的询价生成一张待批卡（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`；隔离库 `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 没有编辑权限的人只读
不能编辑项目的人 SHALL 只看到表（按金额门决定有没有报价列），SHALL NOT 看到「添加供应商」「让系统去找」「起草询价」与操作列；直接调两个写接口 SHALL 返回 403。

#### Scenario: 只读成员
- **WHEN** 只读的项目成员打开第 ① 步，并直接调添加供应商与改状态
- **THEN** 页面只有表；两个写接口都是 403，库里不变（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`；隔离库同上）

### Requirement: 三个接口的守卫与门
读表（`GET /api/projects/{id}/bid-page/suppliers`）SHALL 先过项目读权限，添加供应商（`POST` 同一地址）与改状态（`PATCH …/suppliers/{供应商 id}`）SHALL 先过项目写权限；之后新页面开关关着、组织不在名单里或不是招投标项目时 SHALL 返回 404「新版标书与报价页未启用」，在读请求体与读写库之前。改状态的供应商不属于本组织或不在本项目的行里时 SHALL 返回 404，不带内容。

#### Scenario: 守卫与门
- **WHEN** 没登录调用；开关关着调用；组织不在名单里调用；对别的组织的供应商改状态；对本组织但不在本项目的供应商改状态
- **THEN** 依次 401、404（请求体没被读）、404、404、404，库里都不变（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 开关开着时询价说明里的「招标要求」
新页面开关对本组织开着时，询价相关说明里的「「需求」」SHALL 写成「「招标要求」」：询价入口的说明与出路、生成并送审失败的说明与出路、送审时询价单附件失败的说明（网页与 Muse 同一句）、批准后发信前与预览时的附件说明、新页面里审批面板的提前说明。招标要求页签上的自动起草失败说明与出路 SHALL NOT 因此改变。开关关着时这些说明 SHALL 与改动前逐字相同。

#### Scenario: 开与关
- **WHEN** 要求未确认时读询价入口、生成并送审、Muse 发询价遇到询价单超过 5 MB，各在开关开与关时做一次
- **THEN** 开着时说明与出路写「「招标要求」」、Muse 与网页同一句；关着时与改动前逐字相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

#### Scenario: 只换那四个字符
- **WHEN** 说明里有「「需求」」也有不带书名号的「需求」
- **THEN** 只换带书名号的那处（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

### Requirement: 不输出与不外发的内容
表接口的每一行 SHALL 只带供应商 id、名称、来源、状态与原因、询价状态与明细，以及能看金额时的报价；SHALL NOT 带供应商的联系方式、备注、落地价或任何成本，看不到金额的人 SHALL NOT 拿到报价。添加供应商、改状态、让系统去找 SHALL NOT 发通知、邮件或对外消息；审计 SHALL NOT 记报价或金额。询价仍只经既有的待批卡发出。

#### Scenario: 不发通知
- **WHEN** 添加一家供应商、改一次状态
- **THEN** 通知条数不变、没有新的待批卡（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 开关关着时零变化
新页面开关关着、或组织不在名单里时：改版前的页面 SHALL 与改动前逐字节相同；询价抽屉、询价区、审批面板在不传新页面属性时的输出 SHALL 与改动前相同；询价入口、生成并送审、Muse、发信前与预览的输出 SHALL 与改动前逐字相同；三个新接口 SHALL 在守卫之后返回 404。页面共用的前端代码 SHALL NOT 引入只能在服务端运行的模块。

#### Scenario: 共用组件不传新属性
- **WHEN** 渲染询价抽屉、询价区、审批面板，不传新页面属性
- **THEN** 输出与改动前逐字节相同（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 入口响应
- **WHEN** 开关关着读询价入口
- **THEN** 整份响应与改动前相同，没有截标日的那个键，可选名单没有并进本项目供应商（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）
