# Proposal：询价入口如实给出 identity_leak / sensitive_leak

TASKFLOW：FIX-27（Phase F（续）— 情报串联；既有问题：`sensitive_leak`（W-1 起）与 `identity_leak`（CHAIN-4b 起）两个不可发原因从真实入口都走不到）
来源：BIDPAGE-2（change `bid-page-sourcing-step`，分支 `claude/laughing-curie-2b9s1v`）实现时的隔离库测试发现（`src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts` 第 812–814 行的注释），登记在它的 proposal「出入」第 10 条；本 change 的任务 1.1 先在改动之前的代码上用真实库复现。

## Why

要求里写了采购方名称（或我方内部词）的项目，询价入口说的是「还没有已确认的要求，询价单会是空的」、让人「去「需求」确认要求」——可要求明明已经确认了，人被指去做一件不用做的事；主规格 `tender/supplier-identity-guard` 要求入口此时给 `identity_leak`。原因是入口的加载器在询价单预构建失败时一律把已确认要求数记成 0，判定又先看「0 条」，`sensitive_leak` 与 `identity_leak` 两个分支从真实入口永远走不到；同一个错的结论还传给了自动起草与下一步卡片。

## What Changes

- 把「哪些要求进询价单」（已确认且面向供应商）的规则抽成询价单生成器与入口共用的一个函数；生成器本身的输出不变。
- 让询价入口用这个函数算已确认要求数，不再从预构建的成败推出来：询价内容命中内部敏感词时入口给 `sensitive_leak`，命中招标身份信息时给 `identity_leak`（说明与出路按既有规格），只有真没有已确认的供应商侧要求时才给 `no_confirmed_requirements`。
- 让自动起草经入口如实给出 `SENSITIVE_LEAK` / `IDENTITY_LEAK`（`quiet` 为 false；`IDENTITY_LEAK` 的说明与入口相同，`SENSITIVE_LEAK` 用它原有的那句），不再说成没有已确认的要求；自动起草的代码不改。
- 新增隔离库测试，经真实的入口路由、网页送审路由、下一步路由与自动起草服务读真实项目：要求含采购方名称、含内部敏感词、两者都含、我方抬头含内部敏感词、要求都不面向供应商、要求都没确认、干净项目、授权邮箱未连接时的先后；断言入口的 `state` 不复述命中的原文、入口与网页送审的原因一致、下一步卡片引用的是入口那句。测试在改动之前的代码上失败。
- 给生成器测试补上共用函数的对照：生成成功时条数等于询价单行数，命中敏感词或身份信息时条数大于 0，没有供应商侧要求时为 0。

## 受影响的 Muse 意图

无。不改 `src/lib/muse-bridge/` 下任何文件。Muse `rfq` 意图走 `prepareRfqRound`，不经过询价入口；本 change 不改 `prepareRfqRound`。

## Out of scope

- 入口判定的纯函数与不可发原因的优先级：不改（`src/lib/tender-rfq/web-entry-pure.ts` 一字不动；优先级与主规格一致，错的是喂给它的条数）。
- `src/lib/tender-rfq/auto-draft-pure.ts`、`src/lib/tender-rfq/attachment-view.ts`、`src/lib/tender-rfq/auto-draft-service.ts`：不改（前两个连同 `web-entry-pure.ts` 被 BIDPAGE-2 的 `sourcing.test.ts` 按 sha256 钉住）。
- 入口响应里的 `preview`（要求条数、排除条数、回复截止）：照旧取自预构建的询价单，预构建失败时仍是 0 / 0 / null。入口不可发时抽屉打不开，界面上看不到；「回复截止」被说成「项目没有截标日」的问题归 BIDPAGE-2。
- BIDPAGE-2 分支上的测试与规格：不改。本 change 合并后，那边的 `sourcing-db.isolated.test.ts` 可以把「新页面开关开着、命中招标身份」改回经入口断言，proposal 出入第 10 条可以删——由那个 change 自己做。
- 主规格 `tender/supplier-identity-guard` 的「询价入口、送审与自动起草的说明」：不改写（它对入口原因 `identity_leak`、自动起草原因码 `IDENTITY_LEAK` 与说明的要求本来就对；BIDPAGE-2 也在改同一条，两边都改会在归档时互相覆盖）。真实入口的证明写进 `tender/rfq-web-entry` 与 `tender/rfq-auto-draft` 的增量。那一条写「自动起草的说明与出路同入口」，而自动起草的出路叫「去「需求」」、入口叫「去「需求」检查」（链接相同）：既有出入，不在本 change 里改，登记为后续。
- 命中不在要求里时的说法：命中在我方抬头（组织设置里的发件抬头）、交付要求或目的地（分析事实）时，入口现在也会写「要求里含有…」或「去「需求」检查」，而「需求」里改不了它们——网页送审本来就这么说，本 change 只是让入口、自动起草与下一步卡片说得与送审一致。改说法要动被钉住的 `web-entry-pure.ts`，登记为后续。
- 只有投保、提交这类不面向供应商的已确认要求时的说法：入口仍写「还没有已确认的要求」「去「需求」确认要求」（文案在被钉住的 `web-entry-pure.ts`）；下一步卡片数已确认要求时把这类要求也算进去（`src/lib/tender-next-step/service.ts`），会走到「还没询价」并引用入口那句。两处都是既有问题，登记为后续。
- 网页送审（`POST …/tender-rfq/rounds`）、执行器、催单、Muse：行为不变。
- schema 变更、模型调用、定时任务、新的出站：没有。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `tender/rfq-web-entry`：「发起前的入口状态」写明 `no_confirmed_requirements` 只在没有一条已确认的供应商侧要求时给出，询价内容命中内部敏感词或招标身份信息时不得说成没有已确认的要求；补真实入口的场景。
- `tender/rfq-auto-draft`：「起草条件」写明询价内容命中时的原因是 `SENSITIVE_LEAK` / `IDENTITY_LEAK`，不得说成没有已确认的要求；补真实项目的场景。

## Impact

- 代码：`src/lib/tender-rfq/build.ts`（抽出共用函数，生成器改用它）、`src/lib/tender-rfq/web-entry.ts`（入口用它算条数）。
- 测试：新增 `src/lib/tender-rfq/__tests__/web-entry-leak-db.isolated.test.ts`（注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`）；`src/lib/tender-rfq/__tests__/build.test.ts` 补对照。
- 对外行为：`GET /api/projects/{id}/tender-rfq/entry` 的 `state` 对命中的项目（含组织的我方抬头命中内部敏感词、项目又有已确认的供应商侧要求的情形）改为 `sensitive_leak` / `identity_leak`；四个审核接口响应里的 `rfqAutoDraft` 对这类项目改为 `SENSITIVE_LEAK` / `IDENTITY_LEAK`；`GET /api/projects/{id}/next-step` 指向询价入口时引用的入口原因随之改为正确的那句（`tender/web-next-step`「询价入口的说法与入口自己一致」本来就要求照抄入口的原因，不出增量，由新测试覆盖）。其余原因、可发态的说明与 `preview` 不变。
- 文档：`docs/QINGYAN_FIX-27_REPORT.md`；`docs/QINGYAN_MUSE_BRIDGE_TASKFLOW.md` 新增 FIX-27 一行。
