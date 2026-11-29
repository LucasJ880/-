# Spec Delta：navigation/route-gate

## MODIFIED Requirements

### Requirement: 其余无侧栏入口的页面随相关入口放行
没有侧栏入口的其余页面 SHALL 随相关入口判定：
- `/sales/measure` 随"报价"；
- `/operations/tender-profile` 随"招投标中心"；
- `/inbox` 随"数字员工"；
- `/sales/calendar` 在"日历"可见者之外，SHALL 还对持 `install.task.update` 的安装工放行；
- `/sales/website-bookings` SHALL 对持 `sales.customer.create` 或 `sales.customer.read` 的成员与管理层放行；
- `/settings/email` SHALL 对持销售工作键、`project.create` / `project.update`、`trade.read` / `trade.manage` 的成员与管理层放行；
- `/organizations`（列表页本身）SHALL 在侧栏"成员与组织"可见时放行，用户在当前企业没有 active 成员身份时也放行（便于从"前往组织"进入）。
- `/research-intake`（调研树的补页页面，书签小工具打开的那一页）SHALL 随"项目详情"放行，当前企业有 active 项目成员关系也放行；能补哪些项目由页面与补页接口按项目写权限判定。

#### Scenario: 随入口规则
- **WHEN** 运行 `npx tsx src/lib/navigation/__tests__/route-gate.test.ts`
- **THEN** 上列页面对测试身份的放行结果与本要求一致，测试通过

#### Scenario: 安装工看日历
- **WHEN** 只持 `installer` 岗位的成员打开 `/sales/calendar`
- **THEN** 页面正常打开（`installation/install-tasks`「安装工页面与日历」不变）

#### Scenario: 会计看网站预约
- **WHEN** 只持 `accounting` 岗位的成员打开 `/sales/website-bookings`
- **THEN** 页面正常打开（`calendar/website-booking-intake`「页面与入口」不变）

#### Scenario: 梦馨外贸绑定邮箱
- **WHEN** 梦馨只持 `trade_rep` 岗位的成员打开 `/settings/email`
- **THEN** 页面正常打开；只持 `installer` 岗位的成员请求同一路径返回 302 到 `/install`

#### Scenario: 补页页面
- **WHEN** 运行 `npx tsx src/lib/navigation/__tests__/route-gate.test.ts`
- **THEN** `/research-intake` 在页面快照里、命中随项目详情放行（项目成员也放行）的规则，测试通过
