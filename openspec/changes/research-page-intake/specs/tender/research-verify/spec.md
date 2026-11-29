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

来源为 `manual` 的记录 SHALL NOT 重读网址；核对员 SHALL 在那一页补页的正文里逐字回查合同额、数量、中标方（与重读网页同一套规则：完整的数、名字前后有边界、认不清的写法不认），找不到 SHALL 记「被拒」并写明哪一项；补页撤回了或正文读不出来 SHALL 记「未能核对」。对得上而网址是官方来源时 SHALL 照常走其余规则（可以是「已核实」）；网址不是官方来源或没有网址时 SHALL 记「人工提供，未复读」，原因句写提交人与日期、写明系统没有重读这个网址。补页的记录 SHALL NOT 给别的记录作印证（不算一个域名、不算官方来源）；矛盾照常比。截图来的记录 SHALL 另标「截图，人工抄录」。核对员那一次模型请求里，补页记录的原文段 SHALL 取自补页正文，放在它自己的不可信块里。

#### Scenario: 普通网址的补页
- **WHEN** 补页的网址是一个市政网站，正文里有那条记录的合同额与数量
- **THEN** 记录是「人工提供，未复读」，不进区间（`research-intake-pure.test.ts`、`src/lib/web-reader/__tests__/tree6-research-intake.test.ts`）

#### Scenario: 政府网址的补页
- **WHEN** 同样的补页把网址换成政府域名
- **THEN** 记录可以是「已核实」并进区间（同上测试）

#### Scenario: 正文里没有这个数
- **WHEN** 补页记录的合同额不在补页正文里
- **THEN** 记录「被拒」（`research-intake-pure.test.ts`）

#### Scenario: 补页不作印证
- **WHEN** 一条网页记录只在一个非官方网站上读到，另有一页补页写着同一笔授标
- **THEN** 网页记录仍是「单一来源」（同上测试）

#### Scenario: 核对员不重读补页网址
- **WHEN** 核对一棵含补页记录的树
- **THEN** 核对员的读页里没有补页的网址（`tree6-research-intake.test.ts`）
