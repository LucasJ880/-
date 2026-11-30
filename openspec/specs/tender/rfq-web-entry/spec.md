# tender/rfq-web-entry Specification

## Purpose
在青砚项目页发起招标询价轮次：发起前的前置判断、生成并送审、原地审批、发出后的状态展示，以及旧的单封直发入口下线。询价内容的生成、审批、发送、回信入表与催单沿用既有询价引擎，本能力只规定 Web 入口的对外行为。

## Requirements

### Requirement: 发起前的入口状态
`GET /api/projects/{id}/tender-rfq/entry` SHALL 在不创建任何询价轮次、询价项或审批卡的前提下返回 `state: { enabled, reason, message, action?, warnings }`，并按以下优先级给出第一个命中的不可发原因：`pending_approval`（已有待批的询价发送卡）、`recently_sent`（轮次锁期内已发出）、`no_confirmed_requirements`、`sensitive_leak`、`identity_leak`（询价内容含招标身份信息，见 `tender/supplier-identity-guard`）、`sender_not_connected`（授权邮箱未连接 Gmail）、`sender_no_compose_scope`、`no_ready_suppliers`（没有一家在用且有联系邮箱的供应商）。

#### Scenario: 不可发原因按优先级判定
- **WHEN** 项目同时存在待批发送卡且授权邮箱未连接
- **THEN** `state.enabled` 为 false、`reason` 为 `pending_approval`；`npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts` 覆盖八种原因的优先级与可发态

#### Scenario: 身份信息排在内部敏感词之后
- **WHEN** 询价内容同时含内部敏感词与采购方名称，且授权邮箱未连接
- **THEN** `reason` 为 `sensitive_leak`；去掉内部敏感词后 `reason` 为 `identity_leak`（同一测试）

#### Scenario: 查询不产生副作用
- **WHEN** 连续调用两次 entry
- **THEN** 项目的询价轮次数与审批卡数不变（实现只做读与内存中的 RFQ 预构建）

### Requirement: 入口说明文字与出路
每个不可发原因 SHALL 带一句中文说明与一个可点击的出路（`action: { label, href }`，待批发送卡指向该审批卡），说明文字 SHALL NOT 含错误码或英文枢纽词。可发时 `message` SHALL 写明发件地址、已确认要求条数与回复截止日。授权邮箱缺读信权限 SHALL 作为不阻断的提醒放进 `warnings`，说明「回信不会自动进表」。

#### Scenario: 可发态说明
- **WHEN** 发件地址 project@sunnyshutter.ca、已确认要求 12 条、回复截止 2026-11-13
- **THEN** `message` 为「将从 project@sunnyshutter.ca 发出 · 已确认要求 12 条 · 回复截止 11-13」；同一测试覆盖

#### Scenario: 只缺读信权限仍可发
- **WHEN** 授权邮箱有发信权限、没有读信权限，其余条件满足
- **THEN** `state.enabled` 为 true，`warnings` 含「回信不会自动进表」；同一测试覆盖

### Requirement: 可选供应商与默认条款
entry SHALL 返回本组织 active 供应商与操作者常用供应商的并集，每家标明 `ready` 与不可选原因（`no_email` / `inactive`），`ready` 的判定 SHALL 与送审时的供应商就绪规则逐条一致；操作者常用供应商 SHALL 标 `isDefault: true` 并排在前面；SHALL 返回默认贸易条款及其是否来自个人偏好。Web 提交的贸易条款 SHALL 按用户显式选择生效，选「不指定」时 SHALL NOT 回退到个人默认。操作者有生效的供应商分组时，entry 返回的可选供应商 SHALL 另外包含各分组里的供应商（同样标明 `ready` 与不可选原因），抽屉的预先勾选 SHALL 改由分组决定（见 `tender/rfq-supplier-groups`），常用供应商仍标 `isDefault: true` 并排在前面但 SHALL NOT 被预先勾选；操作者没有分组或分组功能未开启时，预先勾选的 SHALL 仍是可选的常用供应商。

#### Scenario: 常用供应商默认勾选、没邮箱的不可选
- **WHEN** 操作者常用供应商里有一家没有联系邮箱
- **THEN** 该供应商 `isDefault: true`、`ready: false`、`blockedReason: "no_email"`，前端灰显并给出「补邮箱」链接到该供应商页

#### Scenario: 入口可选与送审就绪一致
- **WHEN** 供应商邮箱为 `"sales@x.com "`（末尾空格）、`"a@b"`、空串或已停用
- **THEN** 入口判为不可选的集合与送审时判为不就绪的集合完全相同；`web-entry-pure.test.ts` 用送审规则做对照

#### Scenario: 选「不指定」贸易条款
- **WHEN** 操作者个人默认为 DDP，在抽屉里选「不指定」后提交
- **THEN** 询价单不写贸易条款，结果页显示「贸易条款：不指定」

#### Scenario: 有分组时常用供应商不预先勾选
- **WHEN** 操作者有 2 家可选的常用供应商，也有一个分组，项目名称没有对上任何一组
- **THEN** 这 2 家仍标 `isDefault: true`、排在前面，但抽屉没有预先勾选任何供应商（`npx tsx src/lib/tender-rfq/__tests__/supplier-groups.test.ts`）

#### Scenario: 分组里的供应商在可选列表里
- **WHEN** 分组里有一家供应商已停用（不在 active 供应商里，也不是常用供应商）
- **THEN** entry 的可选供应商里有这一家，`ready: false`、`blockedReason: "inactive"`（`npx tsx src/lib/tender-rfq/__tests__/supplier-groups-db.isolated.test.ts`）

### Requirement: 生成并送审
`POST /api/projects/{id}/tender-rfq/rounds` SHALL 要求项目写权限，用 zod 校验请求体（`supplierIds` 1–8 个、`extraQuestions` ≤ 5 条、`incoterm` 限 EXW/FOB/CIF/DDP/DAP），校验失败返回 400 与中文说明。通过后 SHALL 以 `source: "web"` 调用与 Muse `rfq` 意图相同的询价生成流程（轮次锁、供应商就绪、只发已确认要求、敏感内容整单拦截、招标身份信息整单拦截），成功时创建且只创建一张 `tender.send_rfq` 审批卡，响应 SHALL 含轮次号、每家收件人、回复截止与 `approval: { approvalId, canApprove, payloadHash }`（`canApprove` 与审批中心对同一张卡的判定一致）。批准前系统 SHALL NOT 发出任何邮件。失败时响应 SHALL 含 `userMessage: { message, action? }`。

#### Scenario: 成功送审、零出站
- **WHEN** 选 3 家有邮箱的供应商提交
- **THEN** 返回 200 与 3 个收件人、一张待批 `tender.send_rfq`；询价项状态全部为 `pending`，没有发出邮件

#### Scenario: 审批卡没建成不留孤儿轮次
- **WHEN** 询价轮次已建、创建审批卡失败（`DRAFT_FAILED`）
- **THEN** 该轮次被标为已取消，用户重试时不会看到一轮无法发送的草稿

#### Scenario: 错误码转成人话
- **WHEN** `prepareRfqRound` 返回 `ROUND_LOCKED` / `NO_CONFIRMED_REQUIREMENTS` / `SENSITIVE_LEAK` / `IDENTITY_LEAK` / `SUPPLIERS_NOT_READY` / `NO_SUPPLIERS` / `PROJECT_NOT_FOUND` / `DRAFT_FAILED`
- **THEN** `userMessage.message` 为对应中文说明（不含错误码），能给出路的附 `action`；`web-entry-pure.test.ts` 逐码覆盖

#### Scenario: 招标身份信息整单拦截
- **WHEN** 一条已确认要求含采购方名称，选 3 家有邮箱的供应商提交
- **THEN** 返回 422、`errorCode` 为 `IDENTITY_LEAK`；不建轮次、不建审批卡、没有发出邮件（`npx tsx src/lib/tender-rfq/__tests__/supplier-identity-guard-db.isolated.test.ts`）

### Requirement: 人工填写栏目的出站敏感词
补充说明、目的地或任一附加问题含出站敏感词（与询价生成器对人工自由文本使用的同一规则）时，`POST …/tender-rfq/rounds` SHALL 返回 422、`errorCode: "FREE_TEXT_SENSITIVE"` 与指明是哪一栏的中文说明，SHALL NOT 把用户引向「需求」tab，SHALL NOT 建轮次或审批卡。

#### Scenario: 自己填的内容含内部词
- **WHEN** 补充说明写了「报价含运费 cost」
- **THEN** 返回 422、`errorCode` 为 `FREE_TEXT_SENSITIVE`，`userMessage.message` 以「你填的补充说明里」开头、无出路链接；不建轮次、不建审批卡

### Requirement: 发出后的轮次状态
由询价引擎发出的轮次（任一询价项记有邮件线程）SHALL 在卡片上显示状态行：已发出家数、已报价 / 已回复 / 未响应家数、等回复家数与回复截止日；SHALL 显示「回信每 10 分钟自动检查并进表；{N} 天没回会自动起草催单给你批」，其中 N 与催单引擎使用的天数一致；授权邮箱缺读信权限时 SHALL 改为说明回信不会自动进表并给出重新授权链接。有对应已执行发送卡的轮次 SHALL 显示「从发起到发出：x 分 x 秒」（取审批卡创建与执行时间）。

#### Scenario: 状态行与耗时
- **WHEN** 一轮 3 家已发出、1 家已报价、回复截止 2026-11-13，审批卡创建到执行 252 秒，催单天数 3
- **THEN** 显示「已发出 3 家 · 已报价 1 · 等回复 2（截止 11-13）」「从发起到发出：4 分 12 秒」与「3 天没回会自动起草催单给你批」；`web-entry-pure.test.ts` 覆盖文案与耗时边界（< 1 分钟、≥ 1 小时）

### Requirement: 预览不含敏感商务数字
entry 与 rounds 的响应、抽屉与结果页 SHALL NOT 包含毛利率、项目估值（`estimatedValue`）、我方报价（`ourBidPrice` / `winningBidPrice`）；预览只含发件抬头与地址、回复截止、要求条数、供应商名称与收件邮箱、询价正文（正文已由询价生成器做敏感内容整单拦截），以及（CHAIN-4a）发询价卡所带询价单 PDF 的文件名、页数、字节数、预览链接与读卡核对结果。

#### Scenario: 预览字段白名单
- **WHEN** 读取 entry 响应
- **THEN** 响应对象中不存在 `estimatedValue`、`ourBidPrice`、`winningBidPrice`、`margin` 字段（实现按白名单组装）

#### Scenario: 询价单 PDF 的预览字段
- **WHEN** 读一张带询价单 PDF 的发询价卡的邮件预览
- **THEN** 每封预览的附件信息只有文件名、页数、字节数、预览链接与核对结果五个字段（`npx tsx src/lib/tender-rfq/__tests__/attachment.test.ts`）

### Requirement: 单封直发下线
`POST /api/projects/{id}/inquiries/{inquiryId}/items/{itemId}/email/send` 与 `…/email/generate` SHALL 返回 410 与「单封直发已下线，请用项目页『问供应商要价』」，SHALL NOT 发送邮件、SHALL NOT 调用 LLM、SHALL NOT 写 `ProjectEmail`。询价明细 SHALL NOT 再显示「生成邮件」按钮；首页 AI 建议「批量催促供应商」SHALL 跳转到该项目的「标书与报价」tab。

#### Scenario: 旧接口返回 410
- **WHEN** 对 `email/send` 或 `email/generate` 发 POST
- **THEN** 返回 410 与上述中文说明；无邮件、无 LLM 调用、无数据写入

### Requirement: Muse 旁路行为不变
Muse `rfq` 意图 SHALL 继续可用且响应结构不变；它与 Web 入口共用同一询价生成流程，审批卡 `source.toolName` SHALL 区分来源（Web 为 `tender_send_rfq_web`，Muse 为 `tender_send_rfq`）。

#### Scenario: Muse 纯逻辑测试不回归
- **WHEN** 运行 `npx tsx src/lib/muse-bridge/__tests__/muse-bridge-pure.test.ts`
- **THEN** 全部通过

### Requirement: 从链接直达询价轮次
打开项目「标书与报价」时，地址带 `#rfq-round-{轮次 id}` 且该轮属于这个项目的，询价列表加载完后 SHALL 展开这一轮并滚动到它，优先于默认展开（最新一轮，或待批的那一轮）。轮次 id 不属于该项目、格式不对或没有锚点时，SHALL 按默认展开，不报错。

#### Scenario: 从通知点进来
- **WHEN** 用户打开 `/projects/P?tab=bid#rfq-round-R`，R 是项目 P 的第 1 轮，第 2 轮正在待批
- **THEN** 第 1 轮展开并滚到可见位置，第 2 轮不自动展开

#### Scenario: 轮次不属于该项目
- **WHEN** 用户打开 `/projects/P?tab=bid#rfq-round-X`，X 不是项目 P 的轮次
- **THEN** 按默认规则展开，页面不报错

#### Scenario: 测试
- **WHEN** 运行 `npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts`
- **THEN** 锚点解析（合法 id、空、错前缀、含多余字符）与"锚点轮次优先于默认展开"的断言通过，退出码 0

### Requirement: 待批催单卡的原地审批
「标书与报价」的轮次卡片 SHALL 显示本轮待批（含已批准、还在发出中）的催单与缺字段追问审批卡：卡片头部加 `催单待批 {N}`；展开后每张卡一块面板，写明哪家、是第几次催单还是缺字段追问，并能看将在原邮件线程里发出的正文。已过期没人批的卡不显示；那家已不用再催的待批卡（催单：已不在「已发出」；追问：已不在「已回复 / 已报价」）也不显示——批了也不会发出。

对审批中心判定能批准的用户，面板 SHALL 提供「批准并发送」与「驳回」，调用审批中心既有接口，批准后显示执行结果。驳回 SHALL 只让这一封不发出，SHALL NOT 取消该轮或影响其它供应商。不能批准的用户看到 `需要项目负责人或组织管理员批准` 与审批中心链接。

#### Scenario: 从催单待批通知点进来
- **WHEN** 定时检查为第 2 轮起草了丙厂、丁厂的催单，项目负责人打开 `/projects/P?tab=bid#rfq-round-R`
- **THEN** 第 2 轮展开，卡片头显示「催单待批 2」，丙厂、丁厂各有一块带「批准并发送」的面板

#### Scenario: 驳回一封催单
- **WHEN** 负责人驳回丙厂的催单
- **THEN** 丙厂这封不发出，第 2 轮的状态不变，丁厂的面板仍在

#### Scenario: 这家已经回复了
- **WHEN** 定时检查给丙厂起草催单后，丙厂回了信
- **THEN** 第 2 轮不再列丙厂那张待批催单卡

#### Scenario: 测试
- **WHEN** 运行 `npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts`
- **THEN** 催单面板标题与驳回文案、单封催单的正文预览、卡片头计数、「还用不用催」判定的断言通过，退出码 0

### Requirement: 催单卡审批结果的文案
批准催单卡后，面板与轮次卡片 SHALL 用中文说明结果，SHALL NOT 出现英文状态、Message-ID 或 threadId：
- 发出了：`已给{供应商}发出第 {i} 次催单，回复会在原询价线程里自动进表。`（追问写「缺字段追问」）；
- 没发出（这家已回复、此前已发过、已追问过）：说明原因，用中性样式，不用「已发出」的样式；
- 批准或驳回没成功：显示原因，再加 `去审批中心看这张卡现在的状态；如果是发送失败，下次自动检查会按规则重新起草。`，SHALL NOT 声称一定会重新起草。

#### Scenario: 发出了
- **WHEN** 负责人批准丙厂的第 1 次催单，执行器发出
- **THEN** 显示"已给丙厂发出第 1 次催单，回复会在原询价线程里自动进表。"

#### Scenario: 批准时这家已经回复
- **WHEN** 批准时丙厂已回复，执行器没有发出
- **THEN** 显示"丙厂现在是「已回复」，这封催单没有发出。"，中性样式，不出现 `replied`

#### Scenario: 测试
- **WHEN** 运行 `npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts`
- **THEN** 执行结果映射（发出 / 没发出 / 失败原因里的状态）与失败提示不声称一定重新起草的断言通过，退出码 0

### Requirement: 询价卡的原地审批与待批轮次保护
对 `canApprove` 为 true 的用户，送审结果页与待批轮次卡片 SHALL 提供「批准并发送」与「驳回」，并调用既有 `POST /api/capabilities/approvals/{approvalId}/approve|reject`（带 `idempotencyKey`、`expectedPayloadHash` 与卡所属企业 `orgId`），不跳转页面。`canApprove` SHALL 按项目所属企业解析审批中心上下文后取同一判定；为 false 时 SHALL 显示「需要组织管理员批准」与审批中心链接，SHALL NOT 声称已通知任何人。一个轮次有待批发送卡、或入口数据尚未成功加载时，草稿轮次 SHALL NOT 显示「标记发送」「开始询价」「添加供应商」。带询价单 PDF 的卡对不上时的例外，见「询价单 PDF 对不上时只给驳回」。

#### Scenario: 决策结果留在轮次卡片上
- **WHEN** 批准后执行结果为「已发出 2/3：A、B；失败：C（invalid_grant）」
- **THEN** 决策按钮消失，结果以「已发出 2/3：A、B；失败：C（Gmail 授权失效）」留在该轮卡片上直到手动关闭（审批面板随刷新卸载也不丢）；执行失败时说明这张卡已失效、需重新发起；`web-entry-pure.test.ts` 覆盖文案替换

#### Scenario: 非待批状态的卡
- **WHEN** 卡处于已批准未执行完（APPROVED）或已过期未清理（EXPIRED）
- **THEN** 面板不显示决策按钮，分别显示「已批准，正在发出…稍后刷新」与「已过期……2 小时内自动作废，之后可以重新发起」

#### Scenario: 创建人原地批准
- **WHEN** 创建人（审批中心对该卡 `canApprove` 为 true）点「批准并发送」
- **THEN** 前端调用既有 approve 接口，展示「已发出 N/N：…」，刷新后该轮状态为进行中、各家为已发送

#### Scenario: 待批轮次不能手工标记发送
- **WHEN** 某轮有待批 `tender.send_rfq`
- **THEN** 该轮询价明细里没有「标记发送」「开始询价」按钮，只显示审批面板

### Requirement: 询价单 PDF 对不上时只给驳回
本条是「询价卡的原地审批与待批轮次保护」的例外（CHAIN-4a）：待批的发询价卡带询价单 PDF、且读卡时核对出 PDF 与现在的项目资料对不上（或暂时核对不了）时，SHALL NOT 显示「批准并发送」，有驳回权限的人 SHALL 仍看到「驳回」，没有的人看到「需要组织管理员驳回这张卡。」；说明文字见 `tender/rfq-supplier-attachment`「卡上提前说附件已变」。

#### Scenario: 询价单 PDF 对不上时只给驳回
- **WHEN** 一张带询价单 PDF 的待批卡起草后改了一条已确认要求，组织管理员打开这一轮
- **THEN** 没有「批准并发送」，有「驳回」与「起草后项目资料有改动……请点「驳回」……」的说明（`npx tsx src/lib/tender-rfq/__tests__/attachment.test.ts` 源码断言；`NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/attachment-db.isolated.test.ts` 读卡标记）

### Requirement: 新页面开着时询价入口多给的内容
新页面开关对本组织开着时，询价入口的响应 SHALL 多给「项目有没有截标日」；看的人是组织在职成员（或超级管理员）时，可选供应商名单 SHALL 在取数之后、排序之前并进本项目「本项目的供应商」表里在用且状态正常的供应商（含只在询价里出现的），去重、不截断，之后照原规则排序；已离开组织、项目成员记录还在的人 SHALL NOT 因此多看到这些供应商。因此能询价的家数与入口状态可能与开关关着时不同；项目页「下一步」卡不受影响。开关关着时入口的响应 SHALL 与改动前逐字相同：没有这一项，名单也不并。

#### Scenario: 开与关
- **WHEN** 组织里有 101 家在用供应商，本项目关联了更新时间最早的那一家；开关开与关时各读一次入口
- **THEN** 开着时响应有「项目有没有截标日」、名单里有那一家；关着时没有这一项、名单与改动前相同；开着时已离开组织的项目只读成员拿到的名单与关着时相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 新页面里的询价抽屉
在新页面里打开时，询价抽屉 SHALL 接受预先勾选：给了供应商时按给的先后只勾其中在可选名单里且邮箱就绪的（至多 8 家），一家也勾不上时用原来的预选。标题 SHALL 写「起草询价」（与打开它的按钮同名）。「回复截止」SHALL 这样写：有日期写日期；没有日期且项目没有截标日写「请尽快（项目没有截标日）」；没有日期、项目有截标日、询价单没生成成功（入口原因是没有已确认的要求、含不能发的内容或含招标身份信息）时写「还算不出来：」加入口给的原因；其余没有日期的情形写「请尽快」。可选名单为空时那一句 SHALL 是「组织里还没有供应商。先在本页点「添加供应商」。」；生成后那句「之后的进度」SHALL 指向「本项目的供应商」表；抽屉里审批面板的字按新页面写（「招标要求」「起草询价」）。在改版前的页面上打开时，抽屉的预选、「回复截止」与这几句 SHALL 与改动前相同。

#### Scenario: 预先勾选
- **WHEN** 新页面打开抽屉并预先勾选两家（一家邮箱就绪、一家没有邮箱）
- **THEN** 只勾上邮箱就绪的那家（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 回复截止的几种写法
- **WHEN** 有回复截止日期；没有日期且项目没有截标日；没有日期、项目有截标日、要求未确认；没有日期、项目有截标日、入口可发（或因轮次锁不可发）
- **THEN** 依次写日期、「请尽快（项目没有截标日）」、「还算不出来：」加要求未确认的那句、「请尽快」（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`；抽屉 `npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 改版前的页面照旧
- **WHEN** 改版前的页面打开抽屉，不传新页面属性
- **THEN** 预选仍是原来的分组预选，「回复截止」仍是原来那句，渲染与改动前录下的相同（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

### Requirement: 新页面上撞锁的出路
新页面开关对本组织开着时，网页生成并送审撞上轮次锁（`ROUND_LOCKED`），看不到询价轮次的人（不能看金额，新页面上没有轮次那一块）得到的出路 SHALL NOT 带指向轮次区的链接，那句说明 SHALL 照写；看得到金额的人照旧带「查看询价轮次」链接。开关关着（含组织不在名单里）时 SHALL 与改动前逐字相同，且 SHALL NOT 为此读库。抽屉组件本身 SHALL NOT 因此改变。

#### Scenario: 撞锁
- **WHEN** 项目最近一轮刚发出；开关关时项目管理员（没有财务查看权）送审；开关开时项目管理员与项目负责人各送审一次
- **THEN** 开关关：带「查看询价轮次」链接；开关开：项目管理员那次说明相同、没有链接，项目负责人那次照旧带链接（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`）
