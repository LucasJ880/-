# Spec Delta：tender/quote-margin-advice

## MODIFIED Requirements

### Requirement: 专业模式的毛利建议照旧
专业模式的 AI 毛利建议（专业模式里的按钮与既有建议接口）SHALL 与改动前相同：同样的提示词与输入、仍限在 15%–30%、返回形状不变、不检索。开关开着也 SHALL 不变，只有一个例外：新页面开关对项目所属组织开着、且是招投标项目时，建议卡的标题与建议接口给人看的报错按 `tender/bid-page-chinese-ui` 写中文；这只换显示文字，提示词、输入、范围、返回形状与不检索 SHALL 仍不变。

#### Scenario: 专业模式的提示词
- **WHEN** 换上假模型，按专业模式的方式取一次毛利建议
- **THEN** 发给模型的提示词与调用参数与改动前逐字相同；模型给 45 时返回 30；检索 0 次（`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）

#### Scenario: 开关开着时只换显示文字
- **WHEN** 开关对组织开着，在招投标项目的专业模式页上取一次毛利建议、建议接口报一次错
- **THEN** 建议卡标题写「AI 建议毛利率：N%（仅供参考，采用才生效）」，报错经中文改写；提示词与调用参数仍与改动前逐字相同（`npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx`；`npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts`）
