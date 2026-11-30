## MODIFIED Requirements

### Requirement: 网页送审与 Muse 的附件失败说明
起草时附件失败，网页送审 SHALL 返回 422、`errorCode: "ATTACHMENT_FAILED"`：生成出错时说明为 `询价单 PDF 没能生成，这一轮询价没有建立，也没有发出任何邮件。请稍后再试；一直不行请联系管理员。`，没有出路链接；超过 5 MB 时说明为 `询价单 PDF 超过 5 MB，邮件带不了，这一轮询价没有建立。通常是要发的要求太多：请到「需求」减少要问供应商的要求后再试。`，出路为「去「需求」检查」。Muse `rfq` 意图 SHALL 返回 `VALIDATION_FAILED`，说明同网页送审。说明 SHALL NOT 含错误码、异常原文或堆栈。新页面开关对本组织开着时，超过 5 MB 的说明与出路里的「「需求」」SHALL 写成「「招标要求」」，网页与 Muse 同一句。

#### Scenario: 网页送审的说明
- **WHEN** 开关打开，PDF 生成函数抛错，经网页送审
- **THEN** 422、`ATTACHMENT_FAILED`，说明含「询价单 PDF 没能生成」，不含异常原文（`NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/attachment-db.isolated.test.ts`；两种原因的文案与出路 `npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts`）

#### Scenario: Muse 入口
- **WHEN** 附件超过 5 MB 时经 Muse 入口（同一起草流程）起草
- **THEN** 起草结果为 `ATTACHMENT_FAILED`、说明含「超过 5 MB」（`attachment-db.isolated.test.ts`；`rfq` 意图把这类结果落到 `VALIDATION_FAILED` 是既有映射，`attachment.test.ts` 源码断言）

#### Scenario: 新页面开关开着
- **WHEN** 新页面开关对本组织开着，附件超过 5 MB，分别经网页送审与 Muse 入口起草
- **THEN** 两边的说明都写「请到「招标要求」减少要问供应商的要求后再试」，网页的出路为「去「招标要求」检查」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 执行时附件命中招标身份
执行前重新排出附件内容时命中本项目的禁出清单（例如起草后确认了一条写着采购方名称的新要求，邮件正文里没有它），系统 SHALL 整张卡拒发，错误码沿用 `RFQ_IDENTITY_LEAK`，说明 `起草后项目资料有改动，询价单 PDF 里会出现招标身份信息（命中：{类别·位置}），这张卡一封都没有发。请到「需求」检查后重新「问供应商要价」。`，SHALL NOT 复述命中的原文，SHALL NOT 发出任何邮件。新页面开关对本组织开着时，说明里的「「需求」」SHALL 写成「「招标要求」」。

#### Scenario: 起草后确认了一条写着采购方名称的新要求
- **WHEN** 一张带附件的卡起草之后，确认了一条原文写着采购方名称的新要求，然后执行
- **THEN** 返回 `RFQ_IDENTITY_LEAK`，说明含「采购方名称」与「一封都没有发」、不含采购方名称原文，发信 0 次（`attachment-db.isolated.test.ts`）

#### Scenario: 新页面开关开着
- **WHEN** 新页面开关对本组织开着，同样起草后确认了写着采购方名称的新要求再执行
- **THEN** 说明写「请到「招标要求」检查后重新「问供应商要价」」（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 卡上提前说附件已变
读带附件、状态为待批的发询价卡时，系统 SHALL 按执行时同样的方式重排比对（不生成 PDF）；已批准、正在执行的卡 SHALL NOT 再核对（已不能驳回）。比对不过或核对出错时，卡上 SHALL 显示对应的一句，SHALL NOT 显示「批准并发送」与预览链接；有驳回权限的人 SHALL 仍看到「驳回」，没有的人看到「需要组织管理员驳回这张卡。」：
- 内容在起草后变了：`起草后项目资料有改动（要求、关键事实或截标日期），询价单 PDF 和现在对不上，这张卡不能再批准发送。请点「驳回」，再重新「问供应商要价」。`
- 版式已更新：`系统升级了询价单 PDF 的格式，这张卡不能再批准发送。请点「驳回」，再重新「问供应商要价」。`
- 重排时命中招标身份：`起草后项目资料有改动，询价单 PDF 里会出现招标身份信息，这张卡不能再批准发送。请点「驳回」，到「需求」检查后再重新「问供应商要价」。`（新页面开关开着时，附件预览上写「招标要求」；新页面上的审批面板写「招标要求」，三句里的「问供应商要价」写「起草询价」）
- 核对出错（例如一时查不了库）：`暂时核对不了询价单 PDF，先不要批准。请稍后刷新页面再看。`

#### Scenario: 起草后又改了一条要求
- **WHEN** 一张带附件的卡起草之后，一条已确认要求的中文翻译被改动，再读这张卡的邮件预览
- **THEN** 附件信息标为内容已变（`attachment-db.isolated.test.ts`）

#### Scenario: 已批准执行中的卡
- **WHEN** 同样改了要求，但卡已是已批准状态
- **THEN** 不标内容已变，预览链接照给（同一测试）

#### Scenario: 核对出错与按钮
- **WHEN** 读卡时重排比对抛错；以及附件对不上时有驳回权限的人看这张卡
- **THEN** 前者标为「暂时核对不了」、不给批准；后者没有「批准并发送」、有「驳回」（`attachment.test.ts` 文案与源码断言）

#### Scenario: 新页面上的审批面板
- **WHEN** 在新页面上渲染一张重排时命中招标身份的待批卡；同一张卡在改版前的页面上渲染
- **THEN** 新页面写「请点「驳回」，到「招标要求」检查后再重新「起草询价」。」；改版前的页面原样写「需求」与「问供应商要价」（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 起草后项目补填了招标编号
- **WHEN** 起草之后项目补填的招标编号恰好出现在一条要求原文里
- **THEN** 附件信息标为命中身份信息（同一测试）
