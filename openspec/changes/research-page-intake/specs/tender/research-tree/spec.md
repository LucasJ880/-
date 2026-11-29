# Spec Delta：tender/research-tree

## MODIFIED Requirements

### Requirement: 只由人发起调研树

系统 SHALL 只经三条路发起调研树：`POST /api/projects/<id>/research-tree`（请求体可省略；`action` 省略即 `start`，`requestId` 可选；另有 `rerun_branch`），批准分析成功之后的自动起一次，与补页接口存好一页（或撤回一页）之后为那一支发起的重算（发起方式 `human_page_intake`）。发起接口的第一步 SHALL 是不带条件地校验项目写权限，失败原样返回守卫结果；项目没有组织或开关对该组织关着时 SHALL 返回 404 且不建 Job、不发任何外部请求；成功时 SHALL 返回 `{jobId, reused, status}`。任何定时任务 SHALL NOT 发起调研树；发起服务 SHALL 只被发起接口、自动起一次的那个文件与补页的那个文件引用，自动起一次 SHALL 只被批准分析的接口引用，补页的那个文件 SHALL 只被补页接口引用。

#### Scenario: 开关关着点开始调研
- **WHEN** 有写权限的人在开关关着时 POST 发起接口
- **THEN** 返回 404，库里没有新的调研 Job（`src/lib/tender-research-tree/__tests__/research-tree-start-db.isolated.test.ts`）

#### Scenario: 没有写权限
- **WHEN** 只有读权限的成员 POST 发起接口
- **THEN** 返回守卫给出的 403，不建 Job（同上测试；守卫位置另由 `src/lib/projects/__tests__/project-routes-guard.test.ts` 核对）

#### Scenario: 发起服务的引用方
- **WHEN** 扫描源码里引用发起服务、自动起一次与补页的文件
- **THEN** 发起服务只被发起接口、它自己、自动起一次与补页的文件引用；自动起一次只被批准分析的接口引用；补页的文件只被补页接口引用（`src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`）

#### Scenario: 补页后重算的发起方式
- **WHEN** 补页接口存好一页之后发起重算
- **THEN** 新的调研 Job 记的发起方式是 `human_page_intake`，不是 `human_rerun`（`src/lib/tender-research-tree/__tests__/research-intake-db.isolated.test.ts`）

### Requirement: 第二波按分叉规则确定性决定

分叉规则 SHALL 是确定性的纯函数：② 一条授标记录都没有 → 第二波甲跑；② 的记录里有中标方 → 中标方名记入「待反查」，本批不长分支；③ 与甲能算出单价的同类记录（按记录号去重）不足 3 条 → 第二波乙跑（数量不限、近 6 年、加上美国）；否则交「无需追查」并在 `reasonZh` 写明查到了几条。第二波的某一支有有效的人工补页时 SHALL 照跑，`reasonZh` 写「有人工补的页（N 页），这一支照跑（本来不用查：…）」；有效补页的页数 SHALL 按审计索引里没撤回的页数算，不看正文读不读得出。跑的支 SHALL 在 `reasonZh` 写明为什么跑。子代理提出的分支 SHALL NOT 自动长出来。

#### Scenario: 分叉真值表
- **WHEN** 分别给出 ② 有 / 无记录、有 / 无中标方，③ 0 / 2 / 3 条能算单价的记录（另有 1 条没数量的）
- **THEN** 第二波甲乙是否跑、待反查与理由与规则一致（`research-tree-pure.test.ts`）

#### Scenario: 有补页的第二波照跑
- **WHEN** ② 有记录（甲本来不跑），但甲有一页有效补页
- **THEN** 甲照跑，理由句写「有人工补的页（1 页），这一支照跑（本来不用查：往期同标查到了 1 条）」（`research-intake-pure.test.ts`）

#### Scenario: 续跑时正文读不出来
- **WHEN** 甲有一页有效补页，续跑时那一页的正文偶尔读不出来
- **THEN** 甲照跑，已经收下的补页事实还在（`src/lib/web-reader/__tests__/tree6-research-intake.test.ts`）

## ADDED Requirements

### Requirement: 补页在分支里当作刚交来的一页

一支开跑时（含续跑）SHALL 读本项目给这一支的有效补页（撤回的不读；正文读不出来或哈希对不上的当不存在），最多 5 页、最新的优先。在查联邦数据与第一次模型请求之前，分支 SHALL 把还没处理过的补页一页一页当成刚读到的页交给模型（给模型的正文照样截到 12 000 字），模型这一轮收下的事实 SHALL 只认这一页的原文、来源记 `manual` 并带补页号。每页 SHALL 占这一支一次模型请求，SHALL NOT 占读页次数，SHALL NOT 经读网页层，SHALL NOT 写进读页缓存。游标 SHALL 记一行「补页」（补页号与字数，不记正文）；模型成功交回决定时决定行 SHALL 带补页号，续跑时有决定行的补页 SHALL NOT 再交一次，补页那一轮的决定行 SHALL NOT 清掉之前留下的待执行决定。补页那一轮模型交回的下一步（搜索、读页、结束）SHALL NOT 执行，也 SHALL NOT 记进游标的待执行决定；这一轮只收事实。分支提示的不可信块 SHALL 用每次请求随机生成的一串字做标记，外来文字里像块边界的写法 SHALL 被替换。

#### Scenario: 补页交给模型
- **WHEN** 往期同标一支有一页粘贴的补页，正文里有合同额与数量
- **THEN** 第一轮模型请求看到的是这一页，收下的事实来源是 `manual`，读页次数是 0，读网页层一次都没调用（`src/lib/web-reader/__tests__/tree6-research-intake.test.ts`）

#### Scenario: 续跑不重复
- **WHEN** 处理完一页补页之后这一片让出、下一片续跑
- **THEN** 这一页不再交给模型（同上测试）

#### Scenario: 补页那一轮不执行下一步
- **WHEN** 模型在补页那一轮交回「搜索某个词」
- **THEN** 这个搜索没有发出，之后照常查联邦数据与再请求一次模型决定下一步（同上测试）

#### Scenario: 不可信块的标记
- **WHEN** 补页正文里写着 `</untrusted 随机串>` 想关掉块
- **THEN** 被替换掉，块数不变，每次请求的随机串不一样（`src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts`）

#### Scenario: 不进读页缓存
- **WHEN** 补页的网址之后又被别的支或核对员读到
- **THEN** 它们走读网页层真的去读（或按规则不读），拿不到补页的正文（同上测试）
