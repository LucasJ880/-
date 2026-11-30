# Design：bid-page-first-render（BIDPAGE-1b）

## Context

BIDPAGE-1 的页签入口 `BidTabEntry`（`src/components/bid-page-v2/bid-tab-entry.tsx`）第一次渲染一定是改版前的 `BidTab`，等汇总接口 `GET /api/projects/{id}/bid-page-summary` 回答「已开启」才换成新页面。这样做是为了「开关关 = 零变化」：入口在浏览器里拿不到服务端的开关，只能先渲染旧页面。代价（整体交叉验证实测，本机）：开关开着时每次进页签先看到旧页面 3.6–4.0 秒（直接打开）/ 7.8 秒（从工作台点进），期间有「Our Bid · 我方报价」「Approved Quote…」「SUPPLY_ONLY」等英文；旧页面的组件挂上就请求旧接口——看不到金额的人的浏览器收到 `GET /quote-engine` 的 `sellingPrice` 与 `GET /inquiries` 的供应商报价。验收第 1、5 条因此没过。Lucas 2026-11-30 定「另起 change 修掉」。

项目页（`src/app/(main)/projects/[id]/page.tsx`，客户端组件）先并发取项目、成员、概览、交接、招标分析五个接口，项目回来以后才渲染页签——所以只要项目接口里带上「新页面」这一位，入口第一次渲染时就知道。

## Goals / Non-Goals

**Goals**：开关开着（项目接口标明）时页签第一次渲染不是改版前的页面、不挂它的组件、不发它的请求；开关关着时渲染、请求与今天逐字节相同。

**Non-Goals**：不改旧接口对看不到金额的人的口径；不改其它页签上的旧组件；不改汇总接口与新页面内容。

## Decisions

### D1 「新页面」这一位放在项目接口里

`GET /api/projects/{id}` 在 `!!project.orgId && project.workDomain === "tender" && isBidPageV2EnabledForOrg(project.orgId)` 时，在响应顶层加 `bidPageV2: true`（与汇总接口的开关判定同一个函数、同一组条件）；否则不加，响应逐字节不变。

备选：
- (a) 项目页在那五个并发请求里顺便请求汇总接口，把结果交给入口——开关关着的人也要等它（页面变慢一点），且请求时机变了；汇总接口还要算「下一步」，比一个布尔重。不采用。
- (b) 入口不管开关，一律先显示占位、等汇总接口回答再决定——开关关着时第一次渲染从旧页面变成占位，违反「开关关 = 零变化」。不采用。
- (c) 把项目页改成服务端组件——改动面太大，牵动其它轨道。不采用。

### D2 入口：收到 `v2Expected` 先显示占位

`BidTabEntry` 多一个可选属性 `v2Expected?: true`。
- 没收到：与今天逐字节相同（第一次渲染 `<BidTab {...props} />`，挂载时请求一次汇总接口）。
- 收到：第一次渲染一行「正在打开标书与报价…」（不含金额、不挂改版前页面的任何组件）；汇总接口回答「已开启」→ 新页面；回答没开（404）、出错、请求失败 → 改版前的页面（与今天的退路相同）；10 秒内没回答 → 改版前的页面（之后汇总接口若回答「已开启」仍换成新页面，与今天停在旧页面时收到「已开启」的行为相同）。
- 入口仍只发一次汇总请求，不在浏览器里记「开过」。

`v2Expected` 不传给 `BidTab` / `BidPageV2`（它们的属性不变）。

### D3 项目页只在字段为 `true` 时传

项目页从项目接口的响应读 `bidPageV2`，只在它严格等于 `true` 时渲染 `<BidTabEntry … v2Expected />`；否则渲染与今天相同的 `<BidTabEntry projectId={id} orgId={project.orgId} canManage={canManage} />`。

### D4 10 秒

汇总接口在本机冷启动时最慢几秒（开发服务器编译另算）；10 秒足够正常情况，又不让人在占位上卡太久。超时只是退回今天的样子，不报错。

### D5 测试随之改的断言

`bid-page-v2.test.tsx` 里钉住 BIDPAGE-1 入口形状的几条断言要按新形状改（不是放宽）：入口的 effect 个数（多一个超时计时）、「改版前分支原样渲染 `<BidTab {...props} />`」改为「没有 `v2Expected` 时原样渲染」、项目页传给入口的属性（多一个只在字段为 `true` 时出现的 `v2Expected`）。「开关关：入口的渲染与改版前页面逐字节相同」这条不动、继续钉住；另加 `v2Expected` 时第一次渲染不含改版前页面、各种汇总结果与超时的走向。

## 验证方式

- `npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx`：没有 `v2Expected` 时入口渲染与改版前页面逐字节相同（原断言）；有 `v2Expected` 时第一次渲染是占位、不含改版前页面；汇总回答「已开启」/ 没开 / 出错 / 超时各自的走向（注入假的取数与计时）；项目页只在字段为 `true` 时传 `v2Expected`。
- `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/bid-page-v2/__tests__/bid-page-summary-db.isolated.test.ts`：项目接口三种关法响应与改动前逐字节相同，开着时多 `bidPageV2: true`、其余字段相同。
- 浏览器（本机合成数据）：开关开着、看不到金额的账号进页签，第一屏是占位、不出现改版前页面，网络面板里没有 `/quote-engine`、`/inquiries` 请求；开关关着时与改动前相同。
- `openspec validate bid-page-first-render --strict`；全量门禁、`npm run typecheck`、`npm run lint:baseline`、注册校验。

## 八条硬纪律

1. 零 schema：不改 `prisma/`。2. 出站先审批：不涉及。3. 不建第三套队列：不涉及。4. 脱敏：新字段只是一个布尔，不带金额与权限；看不到金额的人从此不再因首屏旧页面收到旧接口的金额（页签内）。5. 不爬登录页：不涉及。6. 邮箱分离：不涉及。7. 确定性优先：没有模型调用。8. 测试注册：只改已注册的测试文件。

## 开关关 = 零变化

项目接口在开关没设、组织不在名单、项目没有组织、不是招投标项目时不加字段（逐字节相同，隔离库测试钉住）；项目页因此不传 `v2Expected`；入口走原分支（逐字节相同，原断言钉住）；请求个数与先后不变。

## Risks / Trade-offs

- 项目接口是全站共用的读接口，加字段只在开关开着的组织里出现；前端其它地方忽略未知字段。
- 汇总接口失败时会先看到占位、再退回旧页面——比今天多一步，但只在出错时。
- 工作台等其它页签上的旧组件仍按旧接口口径请求（Out of scope）。

## Migration Plan

无数据迁移。合并即生效于开关开着的组织（生产开关没开，生产无变化）；回退：`git revert -m 1 <合并提交>`。本 change 不在八个 PR 的自行合并授权内，实现与合并都等 Lucas 拍板。
