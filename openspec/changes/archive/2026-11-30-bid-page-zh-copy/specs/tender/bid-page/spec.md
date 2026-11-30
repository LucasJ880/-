# Spec Delta：tender/bid-page

## MODIFIED Requirements

### Requirement: 「更多」里的版本历史
看得到金额的人，新页面右上角 SHALL 有「更多」，点开后有「版本历史」，打开的是改版前的同一个版本历史抽屉；项目有旧版报价单（外贸标准报价）时 SHALL 另有「旧版报价单」，打开的是改版前同一个报价单区块（在抽屉里，打开时才挂），没有时 SHALL NOT 出现这一项（判断点 4）。有没有旧版报价单由汇总接口的 `viewer.hasLegacyQuotes` 告诉新页面：看得到金额且项目有旧版报价单时为真，否则 SHALL NOT 带这个键；新页面 SHALL NOT 为此另发请求。旧版报价单 SHALL NOT 再挂在 ② 下面。新页面打开的版本历史里，生成文件 SHALL 写第 ③ 步同一个中文名（改版前的页签照旧写存储的标题）。新页面 SHALL NOT 在页面顶部单独放「版本历史」按钮。

#### Scenario: 版本历史在「更多」里
- **WHEN** 看得到金额的人打开新页面
- **THEN** 顶部没有单独的「版本历史」按钮，「更多」菜单打开后有它（`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`）

#### Scenario: 旧版报价单在「更多」里
- **WHEN** 看得到金额的人打开新页面，项目有一份旧版报价单；另一个项目没有
- **THEN** 前者「更多」里有「旧版报价单」（在「版本历史」下面），打开是同一个报价单区块，② 下面没有它；后者「更多」里只有「版本历史」（`npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`）

#### Scenario: 汇总接口的 hasLegacyQuotes
- **WHEN** 项目没有旧版报价单；有一份，看得到金额的人与看不到的人分别读汇总
- **THEN** 没有时不带这个键；有时看得到金额的人为真，看不到的人不带（`NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts`）
