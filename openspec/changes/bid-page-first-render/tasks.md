# Tasks：bid-page-first-render（BIDPAGE-1b）

## 1. 测试先行

- [ ] 1.1 `bid-page-summary-db.isolated.test.ts` 加一节：项目接口在开关没设、开着但组织不在名单、开着但不是招投标项目时，响应与改动前逐字节相同（没有 `bidPageV2`）；开着且组织在名单、招投标项目时多 `bidPageV2: true`、其余字段相同。verify：改动前的代码上「开着时多字段」那条失败，其余通过。
- [ ] 1.2 `bid-page-v2.test.tsx`：加 `v2Expected` 时第一次渲染是「正在打开标书与报价…」、不含改版前页面；汇总回答「已开启」/ 没开 / 出错 / 10 秒超时的走向（注入取数与计时）；没有 `v2Expected` 时与改版前页面逐字节相同（原断言保留）。按 design D5 改钉住入口形状的几条断言。verify：改动前的代码上新加的几条失败。

## 2. 实现

- [ ] 2.1 项目接口 GET：开关对组织开着且招投标项目时加 `bidPageV2: true`。verify：1.1 通过。
- [ ] 2.2 `BidTabEntry`：可选属性 `v2Expected`、占位、10 秒退路；没收到时原分支不变。verify：1.2 通过。
- [ ] 2.3 项目页：读 `bidPageV2`，严格为 `true` 时传 `v2Expected`。verify：1.2 里项目页的断言通过。

## 3. 验证

- [ ] 3.1 design「验证方式」列的测试、浏览器抽检（开关开 / 关、看不到金额的账号的网络请求）、`openspec validate bid-page-first-render --strict`。verify：全过，截图入库。
- [ ] 3.2 全量门禁、`npm run typecheck`、`npm run lint:baseline`、`bash scripts/check-test-registry.sh`。verify：失败名单与 main 基线逐项相同，其余全过。

## 4. 收尾

- [ ] 4.1 写 `docs/QINGYAN_BIDPAGE-1b_REPORT.md` + 更新 TASKFLOW 状态列（BIDPAGE-1b）。verify：报告写清改了什么、怎么验证、多维审查意见去向、合并由 Lucas 拍板；TASKFLOW 引用的文件都存在。
