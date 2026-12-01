## MODIFIED Requirements

### Requirement: 分析记录列表接口带组织开关
`GET /api/projects/:id/tender-analysis/runs?latest=1` 的响应 SHALL 带 `agentCardEnabled`（布尔），取值 SHALL 与卡片接口的 `enabled` 相同；原有的 `run` SHALL 保持原有字段与取值，只多带一个布尔 `willAutoRetry`（旧管线「分析失败」后系统还会不会自动重试，见能力 `tender/requirements-tab`「旧管线分析失败时说一句白话」）。这个字段 SHALL NOT 反映用户级开关、岗位或权限。

#### Scenario: 两种组织
- **WHEN** 分别在开了与没开一键分析的组织里读这个接口
- **THEN** `agentCardEnabled` 分别为 `true` 与 `false`，`run` 除多一个 `willAutoRetry` 外与改动前相同（`single-entry-db.isolated.test.ts`）

#### Scenario: 分析失败后还会重试
- **WHEN** 最新一条分析为「分析失败」，一次带下次重试时间，一次不带
- **THEN** `run.willAutoRetry` 分别为 `true` 与 `false`（`npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge-db.isolated.test.ts`）
