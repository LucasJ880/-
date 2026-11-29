# Spec Delta：tender/research-records-request

## Purpose

调研树的往期同标查不到金额时，带着已知的采购方、编号与年份，经采购记录申请流程（PROC-1）建一张申请卡草稿；提交仍由人按 PROC-1 的规矩办。

## ADDED Requirements

### Requirement: 什么时候出现起草资料申请

只有往期同标一支 SHALL 判断是否起草资料申请。一条记录 SHALL 在它没被人工剔除、核对状态不是「被拒」，并且「有中标方、没有合同额」或「有上一期招标编号或合同编号、既没有中标方也没有合同额」时算触发；这一支有任一触发记录 SHALL 出现「起草资料申请」。判断 SHALL 是确定性的纯函数，SHALL NOT 调模型。

#### Scenario: 两种触发
- **WHEN** 往期同标一支有一条「中标方 Acme、没有金额」的记录，或一条「上一期编号 RFT-2021-07、没有中标方与金额」的记录
- **THEN** 两种情形都触发（`src/lib/tender-research-tree/__tests__/research-records-request-pure.test.ts`）

#### Scenario: 不触发
- **WHEN** 触发样子的记录被人工剔除、被拒，或在同类项目一支里，或在补查一支里，或记录有合同额
- **THEN** 都不触发（同上测试）

### Requirement: 预填由代码算

预填 SHALL 是：采购方取项目的采购方（没有再取触发记录的采购方）；编号取触发记录的合同编号与上一期招标编号（去重、最多 5 个）；起止日期取触发记录年份的最早一年 1 月 1 日到最晚一年 12 月 31 日（都没有年份就不填）；辖区按联邦数据或联邦政府网址 → 联邦、省政府网址 → 那个省、否则项目所在地的省份、都认不出 → 「其它」并写明请人选；标题用项目名；用途写「核对往期同类合同的中标金额（来自调研树）」；缺口句列出每条触发记录。缺的字段 SHALL 交给 PROC-1 照它的规则留方括号。预填 SHALL NOT 含我方报价、项目估值或毛利。

#### Scenario: 预填
- **WHEN** 两条触发记录分别是 2021 年与 2022 年、编号相同写法不同，网址一个是 `ontario.ca`
- **THEN** 编号只有一个，起止日期是 2021-01-01 ～ 2022-12-31，辖区是安大略（`research-records-request-pure.test.ts`）

#### Scenario: 认不出辖区
- **WHEN** 记录的网址是市政网站、项目所在地没写省份
- **THEN** 辖区是「其它」，缺口里写明请在申请卡里选（同上测试）

### Requirement: 建草稿的接口

`POST /api/projects/<id>/research-tree/records-request`（请求体 `{jobId, branchKey}`）的第一步 SHALL 是不带条件地校验项目写权限，失败原样返回；项目没有组织或调研树开关关着 SHALL 返回 404；采购记录申请没在本环境启用 SHALL 返回 409「采购记录申请还没在本环境启用」；当前用户不是本组织 `org_member` 以上 SHALL 返回 403；`jobId` 不是本项目最新一棵调研树或它沿用的树 SHALL 返回 404；`branchKey` 不是往期同标 SHALL 返回 400；这一支没有触发记录 SHALL 返回 409「这一支没有需要申请公开的记录」。都过了 SHALL 用采购记录申请既有的建草稿服务建一张草稿（同一棵树同一支只建一张，再点 SHALL 返回已建的那张），返回 `{requestId, created, url}`。错误响应 SHALL NOT 含原始错误文本。

#### Scenario: 建一张草稿
- **WHEN** 有写权限的组织成员对有触发记录的往期同标一支点起草
- **THEN** 建了一张草稿，正文里有预填的采购方与编号，没有的留方括号，返回申请卡的地址（`src/lib/tender-research-tree/__tests__/research-records-request-db.isolated.test.ts`）

#### Scenario: 重复点
- **WHEN** 同一支再点一次
- **THEN** 返回同一张草稿，`created` 为 false，库里没有第二张（同上测试）

#### Scenario: 守卫与开关
- **WHEN** 只读成员点、调研树开关关着点、采购记录申请没启用时点
- **THEN** 分别是 403、404、409，库里没有新草稿（同上测试）

### Requirement: 只建草稿、不提交

建草稿 SHALL 只写采购记录申请的申请、版本、事件三行与它自己的一条审计；SHALL NOT 提交、标为就绪、交接、发邮件、建通知、建任务或建待批卡。

#### Scenario: 整库只多草稿
- **WHEN** 建一张草稿前后对比整库
- **THEN** 只多申请、版本、事件三行与一条审计，没有通知、任务、待批卡与邮件（`research-records-request-db.isolated.test.ts`）

### Requirement: 卡片上的入口

调研树读取接口 SHALL 在往期同标一支的视图里给出起草资料申请的信息（其余各支为空）：采购记录申请已启用且有触发记录时给出预填内容与已建草稿的号，否则为空。卡片 SHALL 只对能改项目的人显示「起草资料申请」：点了先确认（列出预填内容，并写「只建草稿，不会提交；提交按申请卡上的步骤由人办」），成功后跳到申请卡；已建过的 SHALL 显示「已起草，去看申请卡」与链接。采购记录申请没启用、开关关着或只能看的人 SHALL NOT 看到这个按钮。

#### Scenario: 按钮出现条件
- **WHEN** 读取接口给了起草信息、或没给、或看的人只有读权限
- **THEN** 只有第一种且能改项目的人看到按钮；已建过的显示链接（`src/components/tender-intel/__tests__/research-tree-card.test.tsx`）
