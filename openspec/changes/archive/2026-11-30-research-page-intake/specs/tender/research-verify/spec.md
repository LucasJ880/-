# Spec Delta：tender/research-verify

## MODIFIED Requirements

### Requirement: 一条记录一个状态

每条记录 SHALL 只有一个核对状态，按优先级取：人工剔除 > 被拒 > 未能核对 > 矛盾 > 公司名待确认 > 人工提供，未复读 > 单一来源 > 口径不明 > 已核实，并带一句中文原因。只有「已核实」SHALL 进建议区间。

#### Scenario: 状态优先级
- **WHEN** 一条记录既单一来源又口径不明
- **THEN** 状态是「单一来源」，原因里两条都写（`research-verify-pure.test.ts`）

#### Scenario: 人工提供排在单一来源前
- **WHEN** 一条人工补页的记录在提交的文字里对得上、网址不是官方来源、口径也不明
- **THEN** 状态是「人工提供，未复读」，原因里口径不明也写（`src/lib/tender-research-tree/__tests__/research-intake-pure.test.ts`）

## ADDED Requirements

### Requirement: 人工提供的记录在提交的文字里核对

来源为 `manual` 的记录 SHALL NOT 重读网址；核对员 SHALL 在那一页补页的正文里逐字回查合同额、数量、中标方（与重读网页同一套规则：完整的数、名字前后有边界、认不清的写法不认），找不到 SHALL 记「被拒」并写明哪一项；补页撤回了或正文读不出来 SHALL 记「未能核对」。核对员那一次模型请求里，补页记录的原文段 SHALL 取自补页正文，放在它自己的不可信块里，项头（块外）SHALL 注明「人工补页的原文，系统没有重读」，系统提示里那一句说明只在有补页的项时才加。撤回 SHALL 在读取时即刻生效（与剔除一样）。补页的记录 SHALL NOT 给别的记录作印证（不算一个域名、不算官方来源）；矛盾照常比。

#### Scenario: 正文里没有这个数
- **WHEN** 补页记录的合同额不在补页正文里
- **THEN** 记录「被拒」（`research-intake-pure.test.ts`）

#### Scenario: 补页不作印证
- **WHEN** 一条网页记录只在一个非官方网站上读到，另有一页补页写着同一笔授标
- **THEN** 网页记录仍是「单一来源」（同上测试）

#### Scenario: 核对员不重读补页网址
- **WHEN** 核对一棵含补页记录的树
- **THEN** 核对员的读页里没有补页的网址（`tree6-research-intake.test.ts`）

#### Scenario: 核对员看得出是补页
- **WHEN** 核对员那一次请求里有补页的记录
- **THEN** 那几项的项头注明「人工补页的原文，系统没有重读」，网页记录的项不注明（`research-intake-pure.test.ts`）

#### Scenario: 没有补页的核对请求
- **WHEN** 核对员那一次请求里没有补页的记录
- **THEN** 系统提示与项头都不提补页，与 TREE-4 一字不差，提示版本仍是 `research-verify-prompt/v2`；有补页的才是 v3（同上测试）

#### Scenario: 撤回在读取时生效
- **WHEN** 核对时这一页补页还在、之后撤回了，而这一支的重算被停或没发起成
- **THEN** 读取接口里来自这一页的记录记「未能核对」（「这一页补页已经撤回，没法核对」），不进建议区间、不给别的记录比矛盾；第二波分叉也不把它算成查到了（`research-intake-pure.test.ts`、`tree6-research-intake.test.ts`、`src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts`）

### Requirement: 人工提供的记录的核对状态

在补页正文里对得上的记录：截图来的 SHALL 一律记「人工提供，未复读」（不看网址：截图里读出的数是人抄的，不自动采信），原因句「截图，人工抄录，需对照原图确认」；别的方式网址是官方来源时 SHALL 照常走其余规则（可以是「已核实」）；网址不是官方来源或没有网址时 SHALL 记「人工提供，未复读」，原因句「系统没有重读这个网址，不进建议区间」（没有网址写「没有网址，系统没法重读，不进建议区间」）。提交人与日期只写在证据表的原文一格，原因句里不重复。截图来的记录 SHALL 另标「截图，人工抄录」。

#### Scenario: 普通网址的补页
- **WHEN** 补页的网址是一个市政网站，正文里有那条记录的合同额与数量
- **THEN** 记录是「人工提供，未复读」，原因「系统没有重读这个网址，不进建议区间」，不进区间（`research-intake-pure.test.ts`、`src/lib/web-reader/__tests__/tree6-research-intake.test.ts`）

#### Scenario: 政府网址的补页
- **WHEN** 同样的补页把网址换成政府域名
- **THEN** 记录可以是「已核实」并进区间（同上测试；PDF 配政府网址另由 `tree6-research-intake-db.isolated.test.ts` 端到端核对）

#### Scenario: 截图配政府网址
- **WHEN** 一页截图的网址填的是政府域名，抄录里有那条记录的合同额与数量
- **THEN** 记录仍是「人工提供，未复读」，原因「截图，人工抄录，需对照原图确认」，不进区间（同上测试）

#### Scenario: 补页记录被剔除
- **WHEN** 有人把一条补页记录标成「这条不对」，之后另一页补页抄来同样的内容（网址、合同额、数量、中标方相同），在新的一棵树里成了另一条记录（记录号不同）
- **THEN** 新的那条也是已剔除——「这条不对」按同一笔授标的内容生效（补页记录的内容指纹与别的记录同一规则，同一网址同样内容的网页记录也一起剔；合同额、数量、中标方都没有的补页记录没有指纹，只按记录号认），第二波分叉也不把它算成查到了（`research-intake-pure.test.ts`、`src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts`）
