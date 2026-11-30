# Spec Delta

## MODIFIED Requirements

### Requirement: 能用卡片发起的人只看到卡片上的发起按钮
「能用卡片发起」指组织开了一键分析，并且当前用户过了建作业时的用户级开关（角色按岗位派生）；项目写权限不在这个判定里。能用卡片发起的人在「招标要求」页签上，系统 SHALL NOT 显示分析面板的「重新分析当前投标文件包」与空态的「分析投标文件」，发起分析的按钮 SHALL 只有卡片上的「开始 AI 分析」或「重新分析」（这次分析可继续时另有「从失败的这一步继续」，见 `tender/analysis-continue-from-failed`）；空态说明 SHALL 为「暂无分析记录。分析在上方「AI 数字员工 · 投标分析」卡片上发起，完成后结果显示在这里。」（不看卡片当前状态）。组织开了一键分析、卡片还没有回报能否发起时，面板 SHALL NOT 显示两个旧按钮，空态说明 SHALL 为「暂无分析记录。」。

#### Scenario: 能用卡片发起
- **WHEN** 面板列表数据带回组织开着一键分析，卡片接口返回 `canStart` 为 `true`，项目已有一份待审分析
- **THEN** 面板不显示「重新分析当前投标文件包」；项目还没有分析记录时，面板不显示「分析投标文件」，空态说明为上面那句（`npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts`）

#### Scenario: 卡片接口还没返回
- **WHEN** 面板列表数据带回组织开着一键分析，卡片接口还没有返回，项目没有分析记录
- **THEN** 两个旧按钮都不显示，空态说明为「暂无分析记录。」（同一测试）

### Requirement: 点下去到新任务出现之间显示「正在启动」
从用户点卡片的「开始 AI 分析」「重新分析」或「从失败的这一步继续」，到请求成功后卡片第一次读到数据为止（不论读到的作业是不是这次建的；请求成功前就已发出的读取不算），或到请求失败后的重新读取结束为止，卡片的状态行 SHALL 为「正在启动…」，发起按钮 SHALL 只有一个不可点的「正在启动…」（可继续时的两个按钮合成这一个），SHALL NOT 显示「上次 AI 分析已取消」。卡片接口 `starting` 为 `true` 时，卡片 SHALL 同样这样显示，并且像排队、分析中那样定时重新读取。正在启动期间卡片 SHALL NOT 显示「取消」，SHALL NOT 显示上一次分析的原因与重试、受阻说明（这时显示的是即将被替换的旧作业）。

#### Scenario: 自己点的
- **WHEN** 最近一次分析已取消，用户点「重新分析」，请求还没返回
- **THEN** 状态行为「正在启动…」，按钮为不可点的「正在启动…」（`npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts`）

#### Scenario: 别人点的
- **WHEN** 卡片接口返回 `starting` 为 `true`，最近一次分析为已取消
- **THEN** 状态行为「正在启动…」，不是「上次 AI 分析已取消」（同一测试）

#### Scenario: 请求失败后重新读取期间
- **WHEN** 用户点「重新分析」，请求返回失败，卡片正在重新读取接口
- **THEN** 状态行与按钮仍是不可点的「正在启动…」，不闪回上一次的状态和可点的按钮；重新读取结束后才同时显示失败原因与可点的按钮（`single-entry.test.ts` 纯函数 `reduceCardStart` 与卡片接线）

#### Scenario: 正在启动时不显示取消
- **WHEN** 最近一次分析在分析中，卡片接口返回 `starting` 为 `true`
- **THEN** 没有「取消」，也没有那一次分析的受阻说明（同一测试）

#### Scenario: 点的是继续
- **WHEN** 最近一次分析可继续，用户点「从失败的这一步继续」，请求还没返回
- **THEN** 状态行为「正在启动…」，只有一个不可点的「正在启动…」按钮，没有「重新分析」（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts` 对 `reduceCardStart` 与卡片显示纯函数的用例）

### Requirement: 卡片按钮是正常按钮
卡片的「开始 AI 分析」「重新分析」（与「从失败的这一步继续」同时出现时除外）「从失败的这一步继续」「正在启动…」SHALL 是主题色底、对比色字、悬停加深的主按钮，颜色与形状 SHALL 与「招标要求」页签的「向业主提问」相同；「取消」，以及与「从失败的这一步继续」同时出现时的「重新分析」，SHALL 是有边框、悬停时底色微微加深的次按钮（两者颜色与形状相同）。卡片里用到的每一种颜色 SHALL 是主题里已定义的颜色或 Tailwind 自带的色阶，SHALL NOT 出现没有定义的颜色，SHALL NOT 用深灰色作按钮的悬停底色。

#### Scenario: 卡片的颜色都有定义
- **WHEN** 枚举卡片源码里的颜色类，逐个对照 `src/app/globals.css` 的主题颜色
- **THEN** 每个都有定义，没有 `primary`、`muted-foreground`，没有 `bg-muted`；发起按钮的颜色与形状类与「向业主提问」一致（`npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts`）

#### Scenario: 可继续时「重新分析」是次按钮
- **WHEN** 读卡片源码与卡片显示纯函数在可继续时的结果
- **THEN** 「从失败的这一步继续」用发起按钮那一组类，「重新分析」用与「取消」相同的那一组类（`npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts`）
