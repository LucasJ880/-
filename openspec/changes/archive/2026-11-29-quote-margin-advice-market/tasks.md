# Tasks：AI 毛利建议先查市场再给数（BIDPAGE-5）

- [x] 1. 建议器与整理（design D1、D3、D5、D10、D11）：
  - `src/lib/quote-engine/advisors.ts`：`adviseMargin` 加可选 `market` 输入与 `deps.complete`。
    - 不传 `market` 时，两段提示词、`maxTokens`、`temperature`、夹取 15–30、返回对象与改动前逐字相同；
    - 传 `market` 时，用 D11 的提示词与输入（不含报价名 / 项目名 / 采购方），`maxTokens: 1500`、`timeoutMs: 30_000`，返回模型原样给出的字段；
    - 源码里 `createCompletion(` 仍是 2 处。
  - `src/lib/bid-page-v2/margin-advice/contract.ts`（纯函数）：
    - 请求 schema（取建议 `{ baseUpdatedAt }`、采用 `{ marginPct, baseUpdatedAt }`）；
    - 中文文案：按钮、不可点原因、请求中、品类与把握程度的叫法、无依据的固定句、收窄说明、检索情况、各种报错；
    - 货品关键词（按成本行角色认货品行、去重、8 条 × 80 字）；
    - 两条检索词（英文固定词放在非界面常量 `MARGIN_ADVICE_SEARCH_TERMS`）与外发闸（`outboundBlockReason` + `internalNumberTokens` + 名称比对，命中整条不发）；
    - 模型输出整理：品类、夹取 5–40、区间、出处序号与 http / https、计入规则（带价格的检索结果）、把握程度兜底与「最多中」。
  - 新测试 `src/lib/bid-page-v2/__tests__/margin-advice.test.ts`，注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`（接在 BIDPAGE-6 的行之后）。

  verify：
  - `npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts` 全过，覆盖 spec 下列各条的场景：
    - 「每次点击的调用上限」「检索词的外发闸」「货品关键词从哪里来」；
    - 「建议值与区间的范围」「把握程度与没有市场依据」；
    - 「返回的内容」（出处）「不输出与不外发的内容」「专业模式的毛利建议照旧」。
  - 把专业模式路径的提示词改一个字的变异体跑这份测试时失败；
  - 照样全过：`npx tsx src/lib/quote-engine/__tests__/quote-ops-contract.test.ts`（SPU-6 / SPU-7 对 `advisors.ts` 的断言）、`npx tsx src/lib/quote-engine/__tests__/quote-engine-contract.test.ts`。
- [x] 2. 市场依据与服务（design D2、D4、D6、D7、D8）：
  - `src/lib/bid-page-v2/margin-advice/evidence.ts`：
    - 只读四类依据（`listOthersAwardsForBuyer` / `deriveAwardIntelligence` / `buildAwardColumn` / `readPricingBenchmark` / `buildMarketColumn`）；
    - 对手价等于价格带中位数不单列；每条带 `counted`；每类出错当作没有。
  - `src/lib/bid-page-v2/margin-advice/service.ts`：
    - 取建议：
      - 先核对：修改时间、锁定、引擎算不出、成本 ≤ 0、月度 AI 费用预检 → 409 / 409 / 409 / 422 / 429，都在检索与模型之前；
      - 再：关键词 → 依据 → 检索（`tavilySearchDetailed`，总闸 + key，两条并发，检索情况分 `NOT_RUN` / `OK` / `EMPTY` / `FAILED`）→ 一次 `adviseMargin` → 整理；
      - 模型抛错或超时 502，解析失败 422。
    - 采用：
      - 5–40 校验；用新毛利率先算一次，算不出 409；
      - 按修改时间 `updateMany`，再 `snapshotQuote`；
      - 一条 `quote_updated` 审计，`beforeData` / `afterData` 都写对象字面量：`targetMarginPct` 前后、`sellingPrice` 前后、`via: "ai_margin_advice"`。
    - `deps` 可换检索的 `fetchImpl`、模型与环境变量。

  verify：在任务 3 的隔离库测试里，对服务函数逐条覆盖 spec 这几条的场景：「取建议之前先核对」「项目里已入库的市场依据」「检索的情况照实写」「模型失败时怎么写」「建议不存库，不采用就不变」「采用」「采用的审计」。纯逻辑测试另断言采用审计的两个槽位是对象字面量。
- [x] 3. 两个处理函数 `…/{quoteId}/margin-advice` 与 `…/{quoteId}/margin-advice/adopt`（design D8）：
  - 第一步 `requireQuoteAccess(…, "edit")` 并紧接着检查；
  - 再 `lineModeGate`，再请求体校验，再服务；取不属于这个项目的报价 404；
  - 取建议 `maxDuration = 60`；
  - 新测试 `src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts` 注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`。

  verify：
  - `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts` 在隔离库全过：任务 2 的各条，加上直接调路由处理函数的门场景。
    - 全局 `fetch` 计数器在 import 之前装好，计数为 0，且 AI 调用记录为 0；
    - 开关关 404 且不读请求体；
    - 只读成员、没有财务查看权的项目操作员 403；
    - 别的项目的报价 404；
    - 专业模式报价、旧版报价单 409。
  - `npx tsx src/lib/projects/__tests__/project-routes-guard.test.ts` 全过（新路由第一步是守卫）。
- [x] 4. 界面（design D6、D9）：
  - `src/components/bid-page-v2/margin-advice.tsx`：
    - 按钮、不可点原因、请求中；
    - 结果面板：品类 / 建议值 / 区间 / 把握程度 / 理由 / 考虑因素 / 出处链接（http / https、新窗口、`rel="noopener noreferrer"`）/ 依据列表（不计入的标明）/ 检索情况 / 无依据句 / 收窄说明；
    - 「采用」「不采用」、报错。
  - `quote-step.tsx` 与 `lump-sum-editor.tsx` 在「目标毛利率」输入框后面挂它。
  - 采用后经编辑器的 `onMarginAdopted` 交给 `QuoteStep` 重新读取；「已采用 AI 建议 X%」由 `noticeForQuote` 判，只在修改时间等于采用返回值时显示。
  - `quote-actions.test.tsx` 那条逐字匹配旧写法的源码断言改成认 `noticeForQuote`（design D6），被断言的性质不变。
  - 新测试 `src/components/bid-page-v2/__tests__/margin-advice.test.tsx` 注册进两个脚本。

  verify：
  - `npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx` 全过，覆盖 spec「按钮的位置与可点条件」「只在人点的时候调用」「返回的内容」与「采用」的界面部分（含采用后又保存，提示消失）；挂载、保存、换报价都不请求取建议接口；
  - 照样全过：`quote-step.test.tsx`、`lump-sum-editor.test.tsx`、`bid-page-v2.test.tsx`、`quote-actions.test.tsx`。
- [x] 5. 门禁、开关关对比、浏览器抽检：
  - 全量门禁；
  - 开关关时，新旧页签渲染与专业模式 advise 接口对比；
  - 本地合成数据走一遍验收 6 能走的部分，截图放 `docs/acceptance/bidpage-5/`。

  verify：
  - `npm test`：失败项与 main 既有失败逐项相同；
  - `npm run test:ci` PASS；`npm run lint:baseline` PASS；`npm run typecheck` 通过；
  - `bash scripts/check-test-registry.sh` OK，基线不加行；
  - `openspec validate quote-margin-advice-market --strict` valid；
  - `git diff origin/main -- prisma/ vercel.json` 为空；
  - `git diff origin/main -- 'src/app/api/projects/[id]/quote-engine/' src/components/quote-engine/` 为空；
  - 开关关：分支与 main 的页签 HTML 逐字节相同，截图逐像素一致。
- [x] 6. 写 `docs/QINGYAN_BIDPAGE-5_REPORT.md` + 更新 TASKFLOW 状态列（BIDPAGE-5 改 `[~]`）+ 更新 `docs/QINGYAN_BIDPAGE_HANDOFF.md`。

  verify：
  - 报告含：
    - 改了什么；
    - 开工前审查与多维审查（七个维度 + 交叉验证，意见逐条去向）；
    - 没验证到的；
    - 要 Lucas / Evan 确认的：`openspec/config.yaml` 第 7 条的补充、外部情报总闸的取舍、毛利建议两个入口两套范围；
    - 回退。
  - `docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 的 BIDPAGE-5 行是 `[~]` 并指向报告。

## Workflow follow-up

- 合并后确认生产部署（`release-drift`），归档 `quote-margin-advice-market`（独立小 PR，至少一个子代理核对主规格与增量一致），TASKFLOW 改 `[x]`。
