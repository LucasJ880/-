# Proposal：bid-page-first-render（BIDPAGE-1b，开关开着时不先渲染改版前的页面）

TASKFLOW：BIDPAGE-1b（BIDPAGE 验收前报告 §6 第 1 条；Lucas 2026-11-30 定「另起 change 修掉」）

## Why

开关开着时，「标书与报价」页签每次都先渲染几秒改版前的页面（BIDPAGE-1 为保证「开关关 = 零变化」做的取舍），期间页面上有英文界面词，看不到金额的人的浏览器还会收到旧接口里的报价金额与供应商报价——验收第 1、5 条因此没过，打开开关前要修掉。

## What Changes

- 改项目接口 `GET /api/projects/{id}`：新页面开关对项目所属组织开着、且是招投标项目时，响应顶层多一个 `bidPageV2: true`；否则响应与改动前逐字节相同（不出现这个字段）。
- 改项目页：把这个字段交给「标书与报价」页签入口（多一个属性 `v2Expected`，只在字段为 `true` 时传）。
- 改页签入口 `BidTabEntry`：收到 `v2Expected` 时，第一次渲染是一行中性的「正在打开标书与报价…」，不挂改版前的页面；汇总接口回答「已开启」就换成新页面，回答没开、出错、请求失败或超过 10 秒没回答时才渲染改版前的页面（与今天的退路相同）。没收到 `v2Expected` 时与今天逐字节相同（第一次渲染就是改版前的页面）。
- 补测试：项目接口三种关法（开关没设 / 开着但组织不在名单 / 不是招投标项目）响应与改动前逐字节相同、开着时多 `bidPageV2: true`；入口在 `v2Expected` 时第一次渲染不含改版前页面、不发改版前页面的请求，各种汇总结果的走向；没有 `v2Expected` 时与改版前页面逐字节相同。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `tender/bid-page`：改「开关关着时页签渲染改版前的页面」（写明开关开着、项目接口已标明时不先渲染改版前的页面）；加「项目接口标明新页面」。

## Impact

- 代码：`src/app/api/projects/[id]/route.ts`（GET 多一个条件字段）、`src/app/(main)/projects/[id]/page.tsx`（读字段、传属性）、`src/components/bid-page-v2/bid-tab-entry.tsx`（占位与超时退路）。
- 测试：`src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`（入口与项目页的源码 / 渲染断言随之改，见 design D5）；项目接口的隔离库断言放进已注册的 BIDPAGE-1 隔离库测试 `src/lib/bid-page-v2/__tests__/bid-page-summary-db.isolated.test.ts`。
- 开关关着：项目接口不出现新字段，项目页不传新属性，入口走原分支——渲染结果、请求与改动前相同。
- 零 schema；不碰 `computeQuote` / `QUOTE_ENGINE_CALC_VERSION`；不碰 muse-bridge；没有新的模型调用、队列或外发。
- 合并：BIDPAGE-1 ～ 8 之外的又一个 PR，不在八个 PR 的自行合并授权内；Lucas 2026-11-30 要求先看四件套，实现与合并都等 Lucas 拍板。

## Out of scope

- 改版前页面与工作台上旧组件自己请求的旧接口（`GET /quote-engine` 的 `sellingPrice`、`GET /inquiries` 的供应商报价等）对看不到金额的人的口径：不在本能力内（旧接口归各自的 change；交接 §5 第 2、3e 条）。本 change 只保证开关开着时「标书与报价」页签不再挂改版前的页面。
- 工作台「下一步」卡、我方报价卡（`TenderOurBidCard`）等其它页签上的旧组件。
- 汇总接口本身与新页面内容。
- 验收前报告 §6 的其余几条。
