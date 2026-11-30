# Spec Delta：navigation/route-gate

## ADDED Requirements

### Requirement: 调研树的补页页面随项目详情放行
`/research-intake`（调研树的补页页面，书签小工具打开的那一页）SHALL 随"项目详情"放行，当前企业有 active 项目成员关系也放行；能补哪些项目由页面与补页接口按项目写权限判定。`/research-intake` SHALL 在 (main) 页面快照里。

#### Scenario: 补页页面
- **WHEN** 运行 `npx tsx src/lib/navigation/__tests__/route-gate.test.ts`
- **THEN** `/research-intake` 在页面快照里、命中随项目详情放行（项目成员也放行）的规则，测试通过
