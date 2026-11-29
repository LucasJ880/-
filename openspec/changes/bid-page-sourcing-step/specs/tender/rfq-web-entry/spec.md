## ADDED Requirements

### Requirement: 新页面开着时询价入口多给的内容
新页面开关对本组织开着时，询价入口的响应 SHALL 多给「项目有没有截标日」；可选供应商名单 SHALL 在取数之后、排序之前并进本项目「本项目的供应商」表里在用且状态正常的供应商（含只在询价里出现的），去重、不截断，之后照原规则排序。因此能询价的家数与入口状态可能与开关关着时不同；项目页「下一步」卡不受影响。开关关着时入口的响应 SHALL 与改动前逐字相同：没有这一项，名单也不并。

#### Scenario: 开与关
- **WHEN** 组织里有 101 家在用供应商，本项目关联了更新时间最早的那一家；开关开与关时各读一次入口
- **THEN** 开着时响应有「项目有没有截标日」、名单里有那一家；关着时没有这一项、名单与改动前相同（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts`）

### Requirement: 新页面里的询价抽屉
在新页面里打开时，询价抽屉 SHALL 接受预先勾选：给了供应商时按给的先后只勾其中在可选名单里且邮箱就绪的（至多 8 家），一家也勾不上时用原来的预选。「回复截止」SHALL 这样写：有日期写日期；没有日期且项目没有截标日写「请尽快（项目没有截标日）」；没有日期但项目有截标日写「还算不出来：」加入口给的原因。可选名单为空时那一句 SHALL 指向本页的「添加供应商」；生成后那句「之后的进度」SHALL 指向「本项目的供应商」表。在改版前的页面上打开时，抽屉的预选、「回复截止」与这几句 SHALL 与改动前相同。

#### Scenario: 预先勾选
- **WHEN** 新页面打开抽屉并预先勾选两家（一家邮箱就绪、一家没有邮箱）
- **THEN** 只勾上邮箱就绪的那家（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）

#### Scenario: 回复截止的三种写法
- **WHEN** 有回复截止日期；没有日期且项目没有截标日；没有日期但项目有截标日、要求未确认
- **THEN** 依次写日期、「请尽快（项目没有截标日）」、「还算不出来：」加要求未确认的那句（`npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts`）

#### Scenario: 改版前的页面照旧
- **WHEN** 改版前的页面打开抽屉，不传新页面属性
- **THEN** 预选仍是原来的分组预选，「回复截止」仍是原来那句，渲染与改动前录下的相同（`npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx`）
