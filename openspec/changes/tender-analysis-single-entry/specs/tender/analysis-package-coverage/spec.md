# Spec Delta

## MODIFIED Requirements

### Requirement: 分析面板显示解析失败原文与下一步

投标包 AI 体验开启时，分析面板「上传 · 纳入分析 · 排除」下面的逐文件明细，对解析失败的文件 SHALL 显示「〈文件名〉 · 未纳入：文件解析失败（原因：〈parseError 原文〉）」；没有记录原因时 SHALL 显示「（原因：系统未记录原因）」。清单里只要有解析失败的文件，面板 SHALL 在清单下面加一句「解析失败的文件 AI 没有读到。原因里写了怎么处理的，先照着做；没写的，请到右上角「项目文件」里重新处理，再回到这里重新分析；仍然失败请把上面的原因发给管理员。」；没有解析失败的文件时 SHALL NOT 显示这句话。

分析结果里「排除 K（原因）」展开后的列表（内容来自分析完成时保存的清单），对解析失败的文件 SHALL 在「文件解析失败」后面按同样的写法带上原因，原文取该文件当前的记录；该文件当前已经不在解析失败之列时，SHALL 显示「文件解析失败（这是上次分析时的情况；文件之后已重新处理或已删除，重新分析后这里会更新）」。展开列表按文件名对应当前的记录：两个同名的解析失败文件 SHALL 显示同一段原因（后一个文件的）。

#### Scenario: 面板上看到原因
- **WHEN** 打开一个项目的分析面板，两份附录 B 解析失败
- **THEN** 两行都写「未纳入：文件解析失败（原因：…）」，括号里是各自 `parseError` 的原文；清单下面有「解析失败的文件 AI 没有读到。原因里写了怎么处理的，先照着做…」这句话
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts` 通过

#### Scenario: 原因缺失
- **WHEN** 一个解析失败的文件 `parseError` 为空
- **THEN** 该行写「未纳入：文件解析失败（原因：系统未记录原因）」
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts` 通过

#### Scenario: 分析完成之后文件重新解析成功
- **WHEN** 一份分析完成时两份附录 B 解析失败，之后这两份文件重新解析成功、还没有重新分析
- **THEN** 这份分析的「排除 K（原因）」展开列表里这两行写「文件解析失败（这是上次分析时的情况；文件之后已重新处理或已删除，重新分析后这里会更新）」，不带「（原因：…）」；当前用户不能用一键分析卡片发起时，面板清单下面写「有 2 个能读的文件还没纳入这次分析，重新分析后会一起纳入。」，能用卡片发起时这句只在卡片上（见「分析面板提醒还没纳入的能读文件」）
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts` 通过

#### Scenario: 只有其它原因的排除
- **WHEN** 被排除的文件都是格式不支持或超出页数上限
- **THEN** 每行照旧只写排除原因，清单下面不出现「解析失败的文件 AI 没有读到…」这句话
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts` 通过

#### Scenario: 两个同名的解析失败文件
- **WHEN** 一份分析的展开列表里有两个同名的解析失败文件，各自的原因不同
- **THEN** 两行显示同一段原因（后一个文件的）；这份清单在分析完成时只按文件名保存，分不出是哪一份
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts` 通过

### Requirement: 分析面板提醒还没纳入的能读文件

投标包 AI 体验开启时，能读的文件数（上传里格式支持、没有解析失败、没有超出页数上限的）比这次纳入分析的多 N 个时，分析面板 SHALL 在覆盖清单下面加一句「有 N 个能读的文件还没纳入这次分析，重新分析后会一起纳入。」；不多时 SHALL NOT 显示。当前用户能用一键分析卡片发起时（组织开了一键分析且过了用户级开关），面板 SHALL NOT 显示这句，改由卡片显示（卡片在本项目有一次分析在排队、分析中或正在启动时不显示文件提示，作业等人处理、等审批时照常显示，见 `tender/analysis-single-entry`「卡片提示文件已就绪或有文件没纳入」）；组织开了一键分析、卡片还没有回报能否发起时，面板 SHALL NOT 显示这句（见 `tender/analysis-single-entry`）。

#### Scenario: 能读的文件比纳入的多
- **WHEN** 能读的文件有 6 个、这次分析纳入了 4 个（不论另外有没有被排除的文件），当前用户不能用卡片发起
- **THEN** 面板清单下面写「有 2 个能读的文件还没纳入这次分析，重新分析后会一起纳入。」；能读的不比纳入的多时不出现这句
- **AND** 测试 `npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts` 通过（含分析面板接线的断言）

#### Scenario: 能用卡片发起的人只在卡片上看到
- **WHEN** 同上，但当前用户能用卡片发起，本项目没有分析在排队或分析中
- **THEN** 面板清单下面没有这句，卡片上有同一句、同一个 N（`npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts`）
