# Design：询价入口如实给出 identity_leak / sensitive_leak（FIX-27）

## Context

- 入口加载器 `src/lib/tender-rfq/web-entry.ts` 读好要求与事实后，在内存里预构建一份询价单（`buildRfqDocument`），再把事实交给纯函数 `decideRfqEntryState`（`src/lib/tender-rfq/web-entry-pure.ts`）查表。传进去的已确认要求数是 `built.ok ? built.doc.lineItems.length : 0`。
- 生成器 `src/lib/tender-rfq/build.ts` 的失败只有三种：没有一条已确认且面向供应商的要求 → `NO_CONFIRMED_REQUIREMENTS`；否则先查内部敏感词 → `SENSITIVE_LEAK`，再查招标身份 → `IDENTITY_LEAK`。也就是说后两种失败时行项一定不为空，但加载器把条数记成了 0。
- 纯函数按主规格的优先级先判 `buildError === "NO_CONFIRMED_REQUIREMENTS" || confirmedRequirementCount <= 0`，于是后两种失败都落进 `no_confirmed_requirements`。纯函数本身与主规格一致；它的测试一直喂「条数 > 0 + 命中」，那正是真实加载器给不出的组合，所以测试是绿的。
- 同一份入口结论被另外两处直接使用：自动起草（`src/lib/tender-rfq/auto-draft-service.ts` 把 `entry.state.reason` 映射成原因码，身份命中时说明取 `entry.state.message`）与下一步卡片（`src/lib/tender-next-step/service.ts` 把 `entry.state.message` 写进原因）。它们自己的判定是对的，错在输入，所以入口修好它们就跟着对了。
- 网页送审（`POST …/tender-rfq/rounds` → `prepareRfqRound`）与 Muse `rfq` 不经过入口，本来就对。
- BIDPAGE-2（change `bid-page-sourcing-step`，分支 `claude/laughing-curie-2b9s1v`，未合并）的 `src/lib/bid-page-v2/__tests__/sourcing.test.ts` 按 sha256 钉住 `web-entry-pure.ts`、`attachment-view.ts`、`auto-draft-pure.ts`；它对 `web-entry.ts` 的改动是新增的 `loadProjectTableSuppliers`、`loadRfqWebEntry` 的入参、以及供应商并入那一处，不碰预构建那几行与 `./build` 的引入。它的规格增量也 MODIFIED 了主规格 `tender/supplier-identity-guard` 的「询价入口、送审与自动起草的说明」。
- 生成器查内部敏感词与招标身份时，查的不只是要求：我方抬头（组织设置的发件抬头）按全量敏感词查，交付要求与目的地（分析事实）也过身份清单。入口响应的 `preview.fromName` 原样带着我方抬头，所以命中在我方抬头时，命中的那段文字本来就在响应里。

## Goals / Non-Goals

**Goals**

- 入口的「已确认要求数」不再依赖预构建成败，而是与询价单收行项用同一条规则算出来；`sensitive_leak` / `identity_leak` 从真实入口走得到。
- 这条规则只有一份：生成器和入口调用同一个函数，以后改类别判定（如 FIX-1 那次）两边一起变。
- 用真实库、真实路由证明入口与自动起草给出正确的原因，并在改动之前的代码上失败。

**Non-Goals（具体到文件）**

- `src/lib/tender-rfq/web-entry-pure.ts`、`src/lib/tender-rfq/auto-draft-pure.ts`、`src/lib/tender-rfq/attachment-view.ts`：一字不改（BIDPAGE-2 钉住了它们）。
- `src/lib/tender-rfq/auto-draft-service.ts`、`src/lib/tender-next-step/service.ts`、`src/lib/tender-next-step/web-next-step.ts`：不改；它们读入口结论的方式不变。
- `src/lib/tender-rfq/service.ts`（`prepareRfqRound`）、`src/app/api/projects/[id]/tender-rfq/rounds/route.ts`、`src/app/api/projects/[id]/tender-rfq/entry/route.ts`、`src/lib/tender-rfq/execute.ts`：不改。
- `src/lib/muse-bridge/**`：不改。
- `src/components/inquiry/rfq-web-entry-drawer.tsx`、`src/components/inquiry/project-inquiry-section.tsx`：不改。
- 入口响应的 `preview`（`confirmedRequirementCount` / `excludedCount` / `replyBy`）：取值方式不变，仍取自预构建的询价单（见 D3）。
- 主规格 `openspec/specs/tender/supplier-identity-guard/spec.md` 的「询价入口、送审与自动起草的说明」：本 change 不出它的增量（见 D4）。
- BIDPAGE-2 分支上的任何文件。

## Decisions

### D1 在加载器里修，不改纯函数

`web-entry.ts` 给纯函数的条数改为按规则算出的真实条数；纯函数与它的优先级不动。

- 否决：改 `decideRfqEntryState`，先判明确的失败码、再判条数。从结果看它同样正确（生成器只在至少有一条行项时才给出两种命中），改动也更小；但这个文件被 BIDPAGE-2 按 sha256 钉住，改它会让那个分支变基后测试变红、必须重钉，要多一轮跨 change 的协调。纯函数与主规格的优先级本来就一致，两种修法没有可观察的差别，所以选不碰被钉文件的这一种。
- 否决：两处都改（双保险）。同样要动被钉住的文件；加载器修对之后，纯函数那条分支改不改都没有可观察的差别。

### D2 把「哪些要求进询价单」抽成生成器与入口共用的函数

在 `build.ts` 导出一个纯函数，按现有规则（`reviewStatus` 为 `CONFIRMED`、类别经 `normalizeSupplierFacingCategory` 归一后属于供应商侧）把要求分成行项与被排除的两组；`buildRfqDocument` 改为调用它，输出逐字段不变。入口用它的行项数作为条数。生成成功时这个数按构造等于 `lineItems.length`，所以可发态的「已确认要求 N 条」不变。

- 否决：在 `web-entry.ts` 里照抄一遍筛选条件。两份规则会走散（FIX-1 就改过一次类别判定），走散之后入口与询价单对「有没有已确认的要求」又会说法不一。
- 否决：直接数库里 `reviewStatus = CONFIRMED` 的行。会把投保、提交这类不面向供应商的要求也算进去：项目同时有这类要求与供应商侧要求时，可发态说明里的条数会大于询价单行数，与生成器的判断不一致。
- 否决：生成失败的结果里带回行项数。要改 `RfqBuildResult` 的三种失败形状，所有调用方（送审、菜单生成询价单、附件）都得看一遍，比抽一个函数的范围大。

### D3 `preview` 照旧取自预构建的询价单

预构建失败时 `preview.confirmedRequirementCount`、`excludedCount` 仍是 0，`replyBy` 仍是 null；只有喂给判定的条数改用 D2 的函数。于是命中的项目上会同时出现 `state.reason = identity_leak` 与 `preview.confirmedRequirementCount = 0`：`preview` 描述的是「将发出的那一份询价单」，预构建失败就没有这一份，0 / 0 / null 是照实写；这一点写进报告。

- 否决：`preview` 也改用 D2 的条数与排除数。`excludedCount` 跟着改会让 `no_confirmed_requirements` 那条路的响应也变（原来是 0，改后是被排除的条数），而这条路要保持不变；只改条数不改排除数又让 `preview` 自相矛盾。入口不可发时抽屉按钮是灰的（`project-inquiry-section.tsx` 里 `disabled={!ready.state.enabled}`），`preview` 在界面上看不到，改它没有用户能看见的好处。`replyBy` 为空被说成「项目没有截标日」那件事由 BIDPAGE-2 处理（任务书「回复截止」文案修正），这里不插手。

### D4 规格增量写在 `tender/rfq-web-entry` 与 `tender/rfq-auto-draft`，不改写 `tender/supplier-identity-guard`

主规格 `tender/supplier-identity-guard` 已经写明入口给 `identity_leak`、自动起草给 `IDENTITY_LEAK`，行为要求本身对，是代码没做到。本 change 在 `tender/rfq-web-entry`「发起前的入口状态」里把 `no_confirmed_requirements` 的含义写死、补真实入口的场景；在 `tender/rfq-auto-draft`「起草条件」里写明命中时的原因码、补真实项目的场景。

- 否决：MODIFIED `tender/supplier-identity-guard` 的那一条，给场景补上真实库测试。BIDPAGE-2 也 MODIFIED 了同一条（加「新页面开关开着」一句与一个场景）；MODIFIED 归档时整条替换，后归档的一方会把先归档的一方的改动覆盖掉。行为由另外两条能力的增量覆盖，没有必要去抢这一条。
- 下一步卡片（`tender/web-next-step`「询价入口的说法与入口自己一致」）本来就要求照抄入口的原因，要求不变，不出增量；由新测试经 `GET /api/projects/{id}/next-step` 断言它对命中的项目引用的是入口那句。
- 「不含命中的原文」只对 `state` 写死（与 `tender/supplier-identity-guard`「说明 SHALL NOT 含…命中的原文」同一范围），不对整个响应：命中在我方抬头时，`preview.fromName` 本来就原样带着它（见 Context）。测试里对采购方名称那个项目仍断言整个响应不含它。

## 与八条硬纪律的关系

1. 零 schema：不涉及。不加表、字段、迁移；不写库（入口仍是只读）。
2. 出站先审批：不涉及新的出站。入口仍零副作用（测试断言调用前后轮次与审批卡数不变）；自动起草对命中的项目不起草，自然不建卡、不发信。
3. 禁止第三套队列：不涉及。
4. 脱敏：触碰。命中时的说明仍只写类别与位置，测试断言入口的 `state` 不含命中的原文，并对要求里写了采购方名称的项目断言整个响应不含它；`preview` 的白名单不变，不出估值、我方报价、毛利。
5. 不爬登录页：不涉及。
6. 邮箱分离：不涉及。授权邮箱仍只从组织设置的 `mailboxEmail` 取；测试里改的是组织设置，不是请求内容。
7. 确定性优先：触碰（判定）。仍是查表与纯函数，不调用模型。
8. 测试注册：触碰。新增的 `web-entry-leak-db.isolated.test.ts` 在同一个 task 里注册进 `scripts/test-all.sh` 与 `scripts/test-ci-unit.sh`；`bash scripts/check-test-registry.sh` 校验。

## Risks / Trade-offs

- [抽函数时不小心改了生成器的输出] → `build.test.ts` 原有用例全部照跑；新增对照：成功时共用函数的行项与 `doc.lineItems` 逐项相同、排除项与 `doc.excluded` 逐项相同。
- [下一步卡片的原因句对命中的项目变了] → 这是修正：`tender/web-next-step` 本来就要求照抄入口的原因；变化只发生在本来说错的那类项目上。新测试断言它，报告里写明。
- [我方抬头含内部敏感词的组织：每个有已确认供应商侧要求的项目，入口都从「还没有已确认的要求」变成「要求里含有…」] → 这类组织本来就一封询价也送审不了（送审返回 `SENSITIVE_LEAK`），入口现在与送审一致；说法仍把人引去「需求」，归入 proposal Out of scope 登记的后续。
- [修好之后仍有入口可发、送审才拦下的情形：命中只在渲染后的邮件或附件复查里出现（`service.ts` 渲染后逐家复查）] → 既有问题，本 change 不碰，报告里记下。
- [与 BIDPAGE-2 合并冲突] → 实施时在临时 worktree 里把本分支与 `origin/claude/laughing-curie-2b9s1v` 合并，确认 `web-entry.ts` 无冲突，并跑它的 `sourcing.test.ts`（sha256 钉住的三个文件不变）与 `sourcing-db.isolated.test.ts`。
- [隔离库测试依赖本地 Postgres] → 无库时与其它 `*-db.isolated.test.ts` 一样自动跳过；报告里记下本地跑的命令与输出。

## Migration Plan

没有开关、没有数据迁移，合并即生效。回滚就是还原这两处代码改动：入口回到原来的（错误的）说法，没有数据残留。

## 验证方式

- `npx tsx src/lib/tender-rfq/__tests__/build.test.ts`：全部通过（含新增对照）。
- `NODE_ENV=test DATABASE_ENVIRONMENT=isolated npx tsx src/lib/tender-rfq/__tests__/web-entry-leak-db.isolated.test.ts`（本地隔离库）：全部通过；在改动之前的 `web-entry.ts` 上 `identity_leak`、`sensitive_leak`、自动起草的断言失败。
- 不回归：`web-entry-pure.test.ts`、`auto-draft-pure.test.ts`、`supplier-identity-guard-db.isolated.test.ts`、`auto-draft-db.isolated.test.ts`、`supplier-groups-db.isolated.test.ts`、`analysis-update-note-db.isolated.test.ts`、`rfq-timing-settings-db.isolated.test.ts`、`src/lib/tender-decision-gates/__tests__/decision-gates-db.isolated.test.ts`、`src/lib/tender-import-leads/__tests__/import-leads-db.isolated.test.ts`、`src/lib/tender-next-step/__tests__/` 下已注册的测试（这些都经 `loadRfqWebEntry`）。
- `git diff --quiet origin/main -- src/lib/tender-rfq/web-entry-pure.ts src/lib/tender-rfq/auto-draft-pure.ts src/lib/tender-rfq/attachment-view.ts`：退出码 0。
- 门禁：`npm run typecheck`、`npm run lint:baseline`、`bash scripts/check-test-registry.sh`、`npm run test:ci`、`npm test`（与同一时刻 main 的失败名单对比）、`openspec validate rfq-entry-leak-reason --strict`。
