## ADDED Requirements

### Requirement: 组织级的全部裁决
系统 SHALL 提供组织级页面，列出本组织现在有效的全部「是不是同一家」裁决（确认与否决；被撤回的不列；撤回行只认与裁决同一审计目标的），不依赖任何项目的进口记录：只在别的项目里有记录、或否决期间记录没保存的对也 SHALL 列出。每一对 SHALL 写 `进口商「{进口商}」和中标者「{中标者}」：{已确认是同一家 / 已标为不是同一家}（裁决人：{名字}，{日期}）`（名称是裁决时记下的写法，裁决人规则同「已裁决的一节」，日期读不出时用写入日期）；裁决记录里没有名称时 SHALL 写 `「{甲}」和「{乙}」（规整后的名称）`，SHALL NOT 显示「⇄」。SHALL 按日期从新到旧（同日按写入先后从新到旧），每页 50 对。

#### Scenario: 不依赖项目记录
- **WHEN** 组织管理员读组织页；本组织有：记录在项目甲的一对确认、记录已删掉的一对否决、裁决所在项目已删除的一对（另有一条审计目标是别的对、却指向它的坏撤回行）、在项目面板撤回过的一对、裁决记录里没有名称的一对等
- **THEN** 列出除撤回过那一对以外的六对；名称是裁决时的写法（没有名称的那一对名称字段是这一对的键），项目名称与项目一致，项目已删除的不写项目；坏撤回行不算撤回（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）

#### Scenario: 排序、分页与每一对那一句
- **WHEN** 120 对裁决分在 28 个日期里按页读取；另有恰好 100 对、101 对两组；同一天的三对写入时间不同；有一行裁决的键与审计目标对不上、一行内容不是合法格式
- **THEN** 第 1、2、3 页依次 50、50、20 对，跨页不重不漏、按日期从新到旧，第 4 页为空；100 对时第 2 页没有下一页、101 对时有；同日按写入时间从新到旧；两行坏记录不出现；那一句写 `进口商「Glacier Linen Supply」和中标者「Glacier Linen Supply Inc.」：已确认是同一家（裁决人：王某，2026-11-05）`，没有名称时写 `「glacier linen」和「glacier linen inc」（规整后的名称）：…`（`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`）

### Requirement: 组织级裁决页的「在哪个项目里裁决」
每一对裁决时所在的项目 SHALL 只在它是本组织现有项目、且查看人按项目可见性规则看得到（待分派的项目只有平台超级管理员看得到）时写出 `在项目「{项目名称}」里裁决（去「情报」页看进口线索）`，点开 SHALL 到 `/projects/{项目}?tab=intel`；否则（含已删除的项目、审计行指向别的组织的项目）SHALL NOT 写项目。

#### Scenario: 项目可见性
- **WHEN** 平台超级管理员在一个待分派的本组织项目里裁决了一对；另一对的审计行指向别的组织的项目；组织管理员与平台超级管理员分别读组织页
- **THEN** 组织管理员看到的两对都不写项目；平台超级管理员看到前一对写着那个待分派项目、后一对不写（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）

### Requirement: 组织级裁决页的筛选与合计
页面 SHALL 可按结论（全部 / 已确认是同一家 / 已标为不是同一家）与名称关键字筛选：关键字只取前 100 字，任一名称规整后包含规整后的关键字即算符合，只有空白或标点的关键字 SHALL 不算筛选；换结论 SHALL 同时用上输入框里的关键字；SHALL 有「清除筛选」。筛选时 SHALL 写 `筛选出 N 对`，没有符合的写 `没有符合筛选条件的裁决。可以换个名称，或点「清除筛选」看全部。`。合计 SHALL 写 `本组织：已确认是同一家 a 对，已标为不是同一家 b 对`（为 0 的那一半不写，都为 0 不写），SHALL NOT 受筛选影响。

#### Scenario: 筛选与合计
- **WHEN** 按「否决」筛选 120 对（40 对否决）；按关键字 `  ningbo   LINEN ` 筛选三对（两对的进口商或中标者含 Ningbo Linen）；关键字只有空白或只有标点；关键字 150 字、名称含它的前 100 字；读源码看结论下拉与「筛选」
- **THEN** 依次剩 40 对、合计仍是确认 80 对否决 40 对；剩那两对；不筛；符合；换结论时带上输入的关键字，只有标点不显示「筛选出」（`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`）

### Requirement: 组织级裁决页的接口
系统 SHALL 提供 `GET /api/organizations/{组织}/import-lead-aliases`：参数 `page`（读不出或小于 1 按第 1 页）、`decision`（`CONFIRMED` / `REJECTED`，其余按全部）、`q`（名称关键字，超过 100 字截掉）；返回 `decisions`、`total`（筛选后）、`confirmedCount`、`rejectedCount`、`page`、`pageSize`（50）、`hasMore`、`orgName`。读不出 SHALL 返回 500 `裁决暂时读不出来，请稍后刷新。`。另 SHALL 提供 `POST …/import-lead-aliases/revoke`（见「在组织级页面撤回」）。两个接口的每个响应（含 401 / 400 / 403 / 404 / 409 / 500）SHALL 带 `Cache-Control: private, no-store`。

#### Scenario: 参数与读不出
- **WHEN** 组织管理员带 `decision=REJECTED`、`q=glacier LINEN`、`page=abc`、130 多字的 `q` 读；读审计行时出错
- **THEN** 依次只有两对否决、只有 Glacier 那一对（合计不变）、第 1 页、没有符合的；出错时 500、写那一句、不缓存（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）

### Requirement: 组织级裁决页的权限与判定顺序
两个接口的判定顺序 SHALL 是：未登录 401；不是本组织有效成员（平台超级管理员除外；已停用的成员也算不是）404 `没有找到这个组织，或你不是它的成员。`；开关对本组织关闭 404 `本组织没有开启进口线索。`（`code: NOT_ENABLED`）；不是组织管理员（口径同「疑似同一家由人裁决」）403 `只有组织管理员能查看和撤回本组织的全部「是不是同一家」裁决。`（`code: NOT_ORG_ADMIN`）；撤回请求不完整 400 `请求不完整`（`code: INVALID_INPUT`）。403 与 404 SHALL NOT 写库，也 SHALL NOT 带任何裁决内容。

#### Scenario: 权限矩阵
- **WHEN** 没登录的人、别的组织的成员、已停用的本组织 org_admin、本组织的项目编辑者、组织管理员、组织所有者、平台超级管理员分别读组织页；开关关闭时组织管理员读与撤回、项目编辑者读；白名单不含本组织时组织管理员读；项目编辑者撤回
- **THEN** 依次 401、404、404、403（`NOT_ORG_ADMIN`）、200、200、200；开关关闭与白名单不含本组织时都是 404（`NOT_ENABLED`）；项目编辑者撤回 403、不写库；401 / 403 / 404 都不缓存、不带裁决内容（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）

### Requirement: 在组织级页面撤回
组织管理员 SHALL 能在组织页撤回任一当前有效的裁决，请求带这一对的键、页面上那条裁决的标识与原因。原因的规整、上限与说法 SHALL 同「撤回要写原因」（`code` 为 `REASON_REQUIRED` / `REASON_TOO_LONG`），在 409 之前判，服务自己也再规整一次。没有这条有效裁决（含别的组织的标识、已被换掉的旧标识）SHALL 返回 409（同「撤回裁决」那句，`code: NOTHING_TO_REVOKE`）且 SHALL NOT 写库。成功 SHALL 返回 `{ revokedDecision, importerName, winnerName }`（没有名称时 `importerName` 是这一对的键、`winnerName` 为空）。

#### Scenario: 组织页撤回的请求与冲突
- **WHEN** 组织管理员在组织页撤回时不带原因、只填空白、填 201 字；拿别的组织的裁决标识；请求只带键；别的组织的管理员在自己的组织页拿本组织的标识；拿已在项目面板撤回、又重新裁决之前的旧标识；直接调服务时原因只有空白、201 字、`  a  b `
- **THEN** 依次 400（`REASON_REQUIRED`）、400（`REASON_REQUIRED`）、400（`REASON_TOO_LONG`）、409、400（`INVALID_INPUT`）、409、409，都不缓存、都不写库；直接调服务时前两次 400 且不写，第三次成功、审计记着 `a b`（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）

### Requirement: 组织级撤回的审计与串行
组织页的撤回 SHALL 与项目面板的撤回写同一种审计（原裁决原样、指向原裁决审计行、撤回人、时间、原因；不填项目），与同一对的裁决、撤回 SHALL 用同一把锁串行，并在锁内重读、比对标识。撤回后这一对对本组织所有项目 SHALL 不再有裁决，各项目里有它的记录时 SHALL 重新显示为待确认；撤回 SHALL NOT 解除供应商关联，也 SHALL NOT 删除供应商。

#### Scenario: 组织页撤回后项目随之改变
- **WHEN** 组织管理员在组织页撤回一对只在项目甲有记录、出口商已加入供应商库的确认，再撤回一对记录已删掉的否决
- **THEN** 项目甲这一对回到待确认、出口商移出汇总，线索与供应商的关联不变、供应商还在；撤回审计的字段与项目面板撤回的相同、项目为空；否决的那一对从组织页消失，重新导入后回到待确认、可以重新裁决（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）

#### Scenario: 锁内重读与并发
- **WHEN** 组织页撤回的锁外判定通过后在这一对的锁上排队，期间同事撤回又重新裁决；之后 6 个请求同时在组织页撤回同一条，另有 1 个同时在项目面板撤回它
- **THEN** 排队的撤回 409，同事的新裁决还在、只有同事那一行撤回；并发的 7 个只有 1 个成功、只多 1 行撤回审计（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）

### Requirement: 组织级裁决页的文字
页面外框标题 SHALL 是 `进口线索：是不是同一家（组织全部裁决）`；第一行 SHALL 带组织名 `{组织名}：进口线索的「是不是同一家」裁决`，接着写 `这里列出本组织现在有效的全部「是不是同一家」裁决（确认和否决都在内，对本组织所有项目生效）。撤回后，各项目里有这两个名称的记录时会重新提示组织管理员确认。`。没有裁决 SHALL 写 `本组织还没有「是不是同一家」的裁决。组织管理员在项目「情报」页的进口线索里确认或否决一对后，会出现在这里。`；读取中 SHALL 写 `正在读取…`、按钮不可点；读不出 SHALL 写 `裁决暂时读不出来，请稍后刷新。` 并有「重试」。页面 SHALL 用「你」，SHALL NOT 用「您」。

#### Scenario: 页面文字
- **WHEN** 读文字常量与组织页组件的源码
- **THEN** 上面几句逐字出现，组件里没有「您」（`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`）

### Requirement: 组织级裁决页的提示与组织
开关关闭 SHALL 写 `本组织没有开启进口线索。` 与 `如需使用，请联系平台管理员开启。`；不是组织管理员 SHALL 写 403 那句与 `要撤回某一对，请联系组织管理员。`；不是成员 SHALL 写 404 那句。页面 SHALL 先认地址里的 `orgId`，没有才用当前组织（接口仍按地址里的组织核对成员身份）；属于多个组织又没选时 SHALL 写 `你属于多个组织，请先在组织切换器中选择当前组织。`，一个组织都没有时 SHALL 写 `没有找到你所在的组织。`。

#### Scenario: 提示与组织
- **WHEN** 读文字常量、组织页与组件的源码
- **THEN** 几句提示逐字出现；组织先取地址里的 `orgId`，再取当前组织（`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`）

### Requirement: 组织级撤回的文字与交互
点「撤回」SHALL 在这一对下面先写后果、再要原因（原因标签、`n/200`、红色「确认撤回」与「取消」同项目面板；Esc 取消；计数与输入框关联）；撤回否决时占位提示 SHALL 写 `如：核对后发现其实是同一家（英文名写法不同）`。后果与结果 SHALL 按结论写（逐字见场景）。结果提示 SHALL 可聚焦并滚到看得见的地方。换页、换筛选 SHALL 清掉提示、收起撤回表单，换页 SHALL 回到页顶；读取或撤回中「筛选」SHALL 不可点；后发先到的旧响应 SHALL 丢掉；撤回了一页的最后一对时 SHALL 等这一页的结果回来后只退回一页。

#### Scenario: 撤回的后果与结果
- **WHEN** 对进口商「A」和中标者「B」分别看撤回确认与撤回否决的后果、撤回成功后的结果；读组件源码
- **THEN** 确认的后果写 `撤回进口商「A」和中标者「B」是同一家的确认？撤回后这一对从本页移除，回到待确认，靠它对上的进口记录会移出出口商汇总（已加入供应商库的供应商和关联不变）：请到相关项目的「情报」页，点「导入 / 查看进口线索」，在「要确认是不是同一家」里重新判断（这家进口商在那个项目里已和别的中标者对上的，不会再提示）。`
- **AND** 否决的后果写 `撤回进口商「A」和中标者「B」不是同一家的否决？撤回后这一对从本页移除，回到待确认：请到相关项目的「情报」页，点「导入 / 查看进口线索」，在「要确认是不是同一家」里重新判断（这家进口商在那个项目里已和别的中标者对上的，不会再提示）。撤回否决时，否决期间被跳过的记录要在原项目里重新导入原表。`
- **AND** 结果依次写 `已撤回进口商「A」和中标者「B」的确认，这一对已从本页移除、回到待确认；靠它对上的记录已移出出口商汇总（已加入供应商库的不受影响）。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」。` 与 `已撤回进口商「A」和中标者「B」的否决，这一对已从本页移除、回到待确认。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」；否决期间被跳过的记录要在原项目里重新导入原表（已导入的不会重复）。`；组件按上面的交互写（请求带序号、只退一页、Esc、计数关联）（`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`）

### Requirement: 组织级裁决页的入口
项目进口线索面板 SHALL 只对组织管理员在标题行显示链接 `本组织全部「是不是同一家」裁决 →`；「已裁决的」一节有对时，它的标题行也 SHALL 有同一个链接（同样只对组织管理员）。链接 SHALL 带上项目所属组织（`?orgId=`）。情报中心导航 SHALL NOT 加标签；新页面在路由门里沿用 `/projects/intelligence` 那一条。

#### Scenario: 入口
- **WHEN** 读项目面板、情报卡片与情报中心外框的源码；跑路由门的测试
- **THEN** 两处链接都包在组织管理员判断里、地址带上项目所属组织；外框不含新地址；路由门页面快照多一页（168）、命中 `/projects/intelligence` 那一条（`npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts`；`npx tsx src/lib/navigation/__tests__/route-gate.test.ts`）

### Requirement: 组织级裁决页不带出的内容
组织页接口的响应 SHALL NOT 含任何人的邮箱与用户标识，SHALL NOT 含别的组织的裁决，也 SHALL NOT 含进口记录的内容（出口商、货物、来源网址）。

#### Scenario: 响应里没有邮箱、用户标识与记录内容
- **WHEN** 遍历组织页接口响应的全部字段；别的组织也有裁决；本组织项目导入过带来源网址的记录
- **THEN** 没有邮箱格式的值、没有裁决人或撤回人的用户标识、没有别的组织的对、没有出口商名称与来源网址（`NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts`）
