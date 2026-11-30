/**
 * BIDPAGE-2 第 ① 步「找供应商、询价」的页面（服务端静态渲染 + 注入 fetch 的请求函数 + 源码断言；无浏览器 / 无 DB）
 * （openspec change bid-page-sourcing-step，spec tender/bid-page-sourcing 的页面部分、tender/rfq-web-entry「新页面里的询价抽屉」、
 *   tender/bid-page「新页面上刷新汇总」）
 * 点击后的请求、刷新与抽屉另在浏览器里抽检（docs/acceptance/bidpage-2/）。
 * 运行：npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx
 * 数据全是虚构的，不含任何真实项目。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { RfqWebEntryDrawer } from "@/components/inquiry/rfq-web-entry-drawer";
import { RfqApprovalPanel } from "@/components/inquiry/rfq-approval-panel";
import { ProjectInquirySection } from "@/components/inquiry/project-inquiry-section";
import type { RfqEntryView } from "@/components/inquiry/rfq-web-entry-types";
import { SOURCING_TEXT, type SourcingRow, type SourcingView } from "@/lib/bid-page-v2/sourcing/contract";
import {
  AddSupplierPanel,
  BelowTable,
  PendingCards,
  RoundsHiddenNote,
  SourcingStep,
  SourcingTable,
  SourcingToolbar,
  addResultZh,
  classifyTableResponse,
  draftGateOf,
  noticeOfDecision,
  patchInUse,
  postAddSupplier,
  refreshAfterWrite,
  runSupplierSearch,
  tableAfterLoad,
} from "../sourcing-step";
import { renderSharedWithoutNewProps, sha256 } from "./sourcing-shared-render";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 600)}`}`);
  }
}
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as never;
const render = (el: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={router}>{el}</AppRouterContext.Provider>);
const noop = () => undefined;
const asyncNull = async () => null;

/* ---------------------------------- 夹具 ---------------------------------- */

const row = (supplierId: string, name: string, o: Partial<SourcingRow> = {}): SourcingRow => ({
  supplierId,
  name,
  source: "manual",
  inUse: true,
  reason: null,
  supplierInactive: false,
  inquiry: { code: "not_asked", detail: null },
  emailReady: true,
  ...o,
});
const ROWS: SourcingRow[] = [
  row("s_a", "合成供应商甲"),
  row("s_b", "合成供应商乙", { source: "system" }),
  row("s_c", "合成供应商丙", { emailReady: false }),
  row("s_d", "合成供应商丁", { source: "import_lead", inquiry: { code: "responded", detail: "quoted" }, quote: { unitPrice: 12.5, totalPrice: 1250, currency: "CAD" } }),
  row("s_e", "合成供应商戊", { inUse: false, reason: "价格太高" }),
];
const tableView = (o: Partial<SourcingView> = {}): SourcingView => ({
  rows: ROWS,
  canEdit: true,
  canViewAmounts: true,
  supplierSearch: { enabled: true },
  sourcingSummary: { poolCount: 5 },
  workspaceHref: "/projects/intelligence/supply-chain?projectId=p_fixture",
  ...o,
});
/** 看不到金额的人拿到的表：接口不出报价键、不给寻源建议家数 */
const noAmountsView = (): SourcingView =>
  tableView({
    canViewAmounts: false,
    sourcingSummary: null,
    rows: ROWS.map((r) => {
      const { quote, ...rest } = r;
      void quote;
      return rest;
    }),
  });

type EntryState = Extract<RfqEntryView, { available: true }>["state"];
const okState: EntryState = { enabled: true, reason: null, message: "将从 rfq@fixture.test 发出 · 已确认要求 3 条 · 回复截止：请尽快", action: null, warnings: [] };
const entryFixture = (o: { state?: EntryState; pending?: boolean; replyBy?: string | null; hasCloseDate?: boolean; suppliers?: "some" | "none" } = {}) =>
  ({
    available: true,
    state: o.state ?? okState,
    suppliers:
      o.suppliers === "none"
        ? []
        : [
            { id: "s_a", name: "合成供应商甲", contactEmail: "a@fixture.test", ready: true, blockedReason: null, isDefault: false },
            { id: "s_b", name: "合成供应商乙", contactEmail: "b@fixture.test", ready: true, blockedReason: null, isDefault: false },
            { id: "s_c", name: "合成供应商丙", contactEmail: null, ready: false, blockedReason: "no_email", isDefault: false },
            { id: "s_d", name: "合成供应商丁", contactEmail: "d@fixture.test", ready: true, blockedReason: null, isDefault: true },
          ],
    defaults: { incoterm: null, incotermFromPrefs: false },
    preview: { fromName: "合成公司", fromEmail: "rfq@fixture.test", replyBy: o.replyBy ?? null, confirmedRequirementCount: 3, excludedCount: 0 },
    pendingSends: o.pending
      ? [
          {
            actionId: "act_fixture",
            inquiryId: "inq_fixture",
            roundNumber: 1,
            createdAt: "2026-11-28T00:00:00.000Z",
            approval: { approvalId: "ap_fixture", orgId: "org_fixture", href: "/capabilities/approvals/ap_fixture", canApprove: true, canReject: true, payloadHash: "h", status: "pending" },
            emails: [{ supplierName: "合成供应商甲", to: "a@fixture.test", subject: "询价：合成货品", body: "您好，请按附件报价。" }],
          },
        ]
      : [],
    pendingChases: [],
    engineRounds: {},
    autoIngest: { message: "供应商回信会自动进表。", action: null },
    timeZone: "America/Toronto",
    followUp: null,
    ...(o.hasCloseDate === undefined ? {} : { bidPage: { hasCloseDate: o.hasCloseDate } }),
  }) as unknown as Extract<RfqEntryView, { available: true }>;

const step = (o: { view?: SourcingView | null; error?: boolean; entry?: RfqEntryView | null; showAmounts?: boolean; canManage?: boolean } = {}) =>
  render(
    <SourcingStep
      projectId="p_fixture"
      orgId="org_fixture"
      canManage={o.canManage ?? true}
      showAmounts={o.showAmounts ?? true}
      initial={{ table: { view: o.view === undefined ? tableView() : o.view, error: o.error ?? false }, entry: o.entry === undefined ? entryFixture() : o.entry }}
    />,
  );
const has = (h: string, testId: string) => h.includes(`data-testid="${testId}"`);

console.log("BIDPAGE-2 第 ① 步——页面");

// —— 1. 表：行、列、报价列（spec「「本项目的供应商」表的行」「报价列只给能看金额的人」） ——
{
  const h = step();
  ok(/<section id="project-suppliers"/.test(h), "表的位置是 #project-suppliers");
  const names = [...h.matchAll(/data-testid="sourcing-row" data-supplier-id="([^"]+)"/g)].map((m) => m[1]);
  ok(JSON.stringify(names) === JSON.stringify(["s_a", "s_b", "s_c", "s_d", "s_e"]), "按接口给的顺序一家一行", names);
  ok(["供应商", "来源", "状态", "询价状态", "报价", "操作"].every((c) => h.includes(`>${c}</th>`)), "列：供应商、来源、状态、询价状态、报价、操作");
  ok(h.includes(">系统寻到<") && h.includes(">进口线索<") && h.includes(">自己添加<") && h.includes(">不用了（价格太高）<") && h.includes(">已回 · 已报价<") && h.includes(">未询<"), "来源、状态、询价状态的写法");
  ok(h.includes("单价 12.50 加元 · 总价 1,250.00 加元"), "能看金额：报价列有单价、总价与币种");
  const hidden = step({ view: noAmountsView(), showAmounts: false });
  ok(!has(hidden, "sourcing-quote-col") && !hidden.includes(">报价</th>") && !hidden.includes("1,250.00"), "看不到金额：没有报价列，没有报价数字");
  ok(has(h, "sourcing-quote-col") && has(h, "sourcing-actions-col"), "能看金额、能编辑：有报价列与操作列");
}

// —— 2. 读表出错与空表（spec「读表出错」「空表的写法」） ——
{
  const view = tableView();
  const s1 = tableAfterLoad({ view: null, error: false }, { kind: "ok", view });
  const s2 = tableAfterLoad(s1, classifyTableResponse(500, { error: "x" }));
  ok(s2.view === view && s2.error === true, "表已加载过一次、之后读表 500 → 表照旧、标出错");
  ok(tableAfterLoad(s2, { kind: "ok", view }).error === false, "再读成功 → 不再写出错");
  ok(tableAfterLoad(s1, classifyTableResponse(404, null)) === s1, "404（新页面未启用）→ 不报错，页面随下一次汇总回到改版前");
  ok(classifyTableResponse(200, { rows: "x" }).kind === "error" && classifyTableResponse(200, view).kind === "ok" && classifyTableResponse(401, view).kind === "error", "只认 200 且形状对得上");
  const h = step({ error: true });
  ok(has(h, "sourcing-load-error") && h.includes("供应商表没加载出来，请刷新页面。") && (h.match(/data-testid="sourcing-row"/g) ?? []).length === 5, "读表出错：写那句，上一次的表照旧在");
  const firstFail = step({ view: null, error: true });
  ok(firstFail.includes("供应商表没加载出来，请刷新页面。") && !has(firstFail, "sourcing-table"), "第一次就读不出来：只有那句");
  const empty = (canEdit: boolean, search: boolean) => render(<SourcingTable view={tableView({ rows: [], canEdit })} error={false} entrySuppliers={[]} draftEnabled canSearch={search} onAsk={noop} onSetInUse={asyncNull} />);
  ok(empty(true, true).includes("还没有供应商。添加一家，或让系统去找。") && empty(true, false).includes("还没有供应商。添加一家。") && empty(false, true).includes(">还没有供应商。<"), "三种空表的写法");
  ok(step({ view: null }).includes("data-testid=\"sourcing-loading\""), "还没读到：转圈，不写空表");
}

// —— 3. 表上方的按钮与让系统去找（spec「让系统去找」「没有编辑权限的人只读」） ——
{
  const h = step();
  ok(has(h, "sourcing-add") && has(h, "sourcing-find") && has(h, "sourcing-draft") && h.includes(">添加供应商<") && h.includes(">让系统去找<") && h.includes(">起草询价<"), "能编辑：添加供应商、让系统去找、起草询价");
  ok(!has(step({ view: tableView({ supplierSearch: null }) }), "sourcing-find"), "接口说不能让系统去找（没开通 / 已不是在职成员）→ 没有按钮，也不报错");
  const ro = step({ view: tableView({ canEdit: false, supplierSearch: null }), canManage: false });
  ok(!has(ro, "sourcing-add") && !has(ro, "sourcing-find") && !has(ro, "sourcing-draft") && !has(ro, "sourcing-actions-col") && !has(ro, "sourcing-pending-cards") && !has(ro, "sourcing-workspace"), "只读：没有那三个按钮、操作列、待批卡与采购工作台链接");
  ok(!has(step({ view: tableView({ canEdit: false, supplierSearch: { enabled: true } }), canManage: false }), "sourcing-find"), "只读的人即使接口给了也不出「让系统去找」");
  const busy = render(<SourcingToolbar canEdit gate={draftGateOf(entryFixture(), false, true)} searchEnabled searching onAdd={noop} onSearch={noop} onDraft={noop} onRetryEntry={noop} />);
  ok(busy.includes("正在找…（可能要一两分钟）") && /<button[^>]*disabled=""[^>]*data-testid="sourcing-find"/.test(busy), "请求中：写「正在找…（可能要一两分钟）」并不可再点");
  const src = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  ok(/const searchEnabled = canEdit && !!view\?\.supplierSearch\?\.enabled && !!orgId;/.test(src), "按钮只看读表接口给的条件，且看的人能编辑");
}

// —— 4. 让系统去找的两次请求（注入 fetch；spec「不调用模型与搜完的写法」） ——
// tsx 按 cjs 转译、不支持顶层 await：异步的几项先跑起来，最后等它们跑完再出结果
const asyncChecks = (async () => {
  type Call = { url: string; body: unknown };
  const fake = (responses: Array<{ status: number; body: unknown } | Error>) => {
    const calls: Call[] = [];
    let i = 0;
    const f = async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      const r = responses[i++]!;
      if (r instanceof Error) throw r;
      return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body };
    };
    return { calls, f };
  };
  const a = fake([{ status: 201, body: { run: { id: "run_1" } } }, { status: 200, body: { result: { runStatus: "COMPLETED", candidatesCreated: 3, candidatesDeduped: 1, signalsCreated: 0, signalsDeduped: 0 } } }]);
  const o = await runSupplierSearch("org_fixture", "p_fixture", a.f);
  ok(a.calls.length === 2 && a.calls[0]!.url === "/api/supplier-intel/runs?orgId=org_fixture" && JSON.stringify(a.calls[0]!.body) === JSON.stringify({ projectId: "p_fixture", useLlm: false }), "先建一次搜索，请求体只有项目与 useLlm: false（不调用模型）", a.calls);
  ok(a.calls[1]!.url === "/api/supplier-intel/runs/run_1/discover?orgId=org_fixture" && o.kind === "completed" && o.candidates === 4, "再执行这次搜索，搜完 4 家候选");
  const b = fake([{ status: 400, body: { error: "该项目还没有可用的招标分析，无法按需求搜索。" } }]);
  const ob = await runSupplierSearch("org_fixture", "p_fixture", b.f);
  ok(b.calls.length === 1 && ob.kind === "error" && ob.message === "该项目还没有可用的招标分析，无法按需求搜索。", "建搜索被拒：不再执行，带接口的说明");
  const c = fake([new Error("offline")]);
  ok((await runSupplierSearch("org_fixture", "p_fixture", c.f)).kind === "error", "断网：归为没找成，不抛");
  const d = fake([{ status: 201, body: { run: { id: "run_2" } } }, { status: 409, body: { error: "running" } }]);
  ok((await runSupplierSearch("org_fixture", "p_fixture", d.f)).kind === "running", "执行回 409：这次搜索还在跑");
  const c409 = fake([{ status: 409, body: { error: "该项目尚无可用的招标分析（REVIEW_REQUIRED/APPROVED）", code: "CANONICAL_REQUIREMENTS_UNAVAILABLE" } }]);
  const o409 = await runSupplierSearch("org_fixture", "p_fixture", c409.f);
  ok(c409.calls.length === 1 && o409.kind === "error" && o409.message === "项目还没有可用的招标分析，先到「招标要求」完成分析再来找", "建搜索那一步回 409（没有可用的招标分析）：不再执行，写没找成与中文原因，不写「还在跑」", o409);
  const e = fake([{ status: 201, body: {} }]);
  ok((await runSupplierSearch("org_fixture", "p_fixture", e.f)).kind === "error" && e.calls.length === 1, "建了但没拿到搜索号：不执行，归为没找成");

  // 添加与改状态的请求
  const g = fake([{ status: 200, body: { supplierId: "s_new", name: "合成供应商甲", createdSupplier: true, matchedExisting: false, alreadyLinked: false } }]);
  const added = await postAddSupplier("p_fixture", { name: "合成供应商甲", email: "a@fixture.test" }, g.f);
  ok(added.ok && g.calls[0]!.url === "/api/projects/p_fixture/bid-page/suppliers" && added.ok && addResultZh(added.value) === "已添加「合成供应商甲」", "新建一家：发到本页的添加接口，写「已添加「名称」」");
  const bad = fake([]);
  const badR = await postAddSupplier("p_fixture", { name: "甲", email: "a@b" }, bad.f);
  ok(!badR.ok && badR.error === "邮箱格式不对，供应商收不到询价" && bad.calls.length === 0, "邮箱不对：浏览器里先挡下，不发请求");
  const srv = fake([{ status: 404, body: { error: "供应商库里没有这一家" } }]);
  const srvR = await postAddSupplier("p_fixture", { supplierId: "s_x" }, srv.f);
  ok(!srvR.ok && srvR.error === "供应商库里没有这一家", "接口拒了：写接口给的那句");
  ok(addResultZh({ supplierId: "s", name: "甲", createdSupplier: false, matchedExisting: true, alreadyLinked: false }) === "组织里已有这家供应商「甲」，已关联到本项目" && addResultZh({ supplierId: "s", name: "甲", createdSupplier: false, matchedExisting: false, alreadyLinked: true }) === "「甲」已经在本项目的供应商里", "匹配已有 / 已在本项目的写法");
  const p = fake([{ status: 200, body: { supplierId: "s_a", inUse: false, reason: "交期太长" } }]);
  await patchInUse("p_fixture", "s_a", false, "交期太长", p.f);
  const p2 = fake([{ status: 200, body: { supplierId: "s_a", inUse: true, reason: null } }]);
  await patchInUse("p_fixture", "s_a", true, null, p2.f);
  ok(p.calls[0]!.url === "/api/projects/p_fixture/bid-page/suppliers/s_a" && JSON.stringify(p.calls[0]!.body) === JSON.stringify({ inUse: false, reason: "交期太长" }) && JSON.stringify(p2.calls[0]!.body) === JSON.stringify({ inUse: true }), "改状态：不用了带原因，改回在用不带");
  const net = fake([new Error("offline")]);
  const netR = await patchInUse("p_fixture", "s_a", true, null, net.f);
  ok(!netR.ok && netR.error === SOURCING_TEXT.errors.saveFailed, "断网：没保存成功，请稍后再试");
})();

// —— 5. 寻源建议入口（spec「寻源建议摘要入口」的「入口的写法与条件」） ——
{
  ok(step().includes("系统找到 5 家可能的供应商，查看"), "条件都满足、候选池 5 家 →「系统找到 5 家可能的供应商，查看」");
  ok(step({ view: tableView({ sourcingSummary: { poolCount: null } }) }).includes("查看系统的寻源建议") && step({ view: tableView({ sourcingSummary: { poolCount: 0 } }) }).includes("查看系统的寻源建议"), "条件都满足、没有候选池 →「查看系统的寻源建议」");
  ok(!has(step({ view: tableView({ sourcingSummary: { poolCount: 5 } }), showAmounts: false }), "sourcing-summary-entry"), "看不到金额 → 没有入口（即使接口给了家数）");
  ok(!has(step({ view: tableView({ sourcingSummary: null }) }), "sourcing-summary-entry"), "自动建池没开通（接口不给）→ 没有入口");
  const open = render(<BelowTable projectId="p_fixture" canEdit summary={{ poolCount: 2 }} suggestionsOpen onToggleSuggestions={noop} workspaceHref="/x" />);
  ok(open.includes("data-testid=\"sourcing-suggestions-card\"") && open.includes(">寻源建议<"), "点开挂情报页签那张寻源建议卡（不另写一套）");
  ok(!render(<BelowTable projectId="p_fixture" canEdit summary={{ poolCount: 2 }} suggestionsOpen={false} onToggleSuggestions={noop} workspaceHref="/x" />).includes("sourcing-suggestions-card"), "没点开时不取数");
  ok(step().includes("进入采购工作台") && step().includes("href=\"/projects/intelligence/supply-chain?projectId=p_fixture\""), "能编辑：有「进入采购工作台」");
}

// —— 6. 从表上起草询价（spec「从表上起草询价」三个场景） ——
{
  const h = step();
  ok(!/<button[^>]*disabled=""[^>]*data-testid="sourcing-draft"/.test(h) && !/disabled=""[^>]*data-testid="sourcing-ask-s_a"/.test(h), "入口可发：起草询价、甲的「向这家询价」都可点");
  ok(/<button[^>]*disabled=""[^>]*data-testid="sourcing-ask-s_c"/.test(h) && h.includes("这家还没有邮箱，先补上邮箱"), "丙没有邮箱：不可点，写原因");
  ok(!h.includes("data-testid=\"sourcing-ask-s_e\"") && h.includes("data-testid=\"sourcing-restore-s_e\""), "不用了的行没有「向这家询价」，有「改回在用」");
  // 抽屉的预先勾选：「起草询价」= 甲、乙（丙没邮箱，丁已回，戊不用了）；「向这家询价」= 只这一家
  const checkedIn = (ids: string[] | undefined) =>
    [...render(<RfqWebEntryDrawer open onClose={noop} projectId="p_fixture" entry={entryFixture()} onChanged={noop} onDecision={noop} initialSupplierIds={ids} v2Copy />).matchAll(/<input type="checkbox" aria-label="选择 ([^"]+)"[^>]*>/g)].filter((m) => /checked=""/.test(m[0])).map((m) => m[1]);
  const src = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  ok(/onDraft=\{\(\) => setDrawer\(\{ open: true, ids: view && ready \? draftPreselection\(view\.rows, ready\.suppliers\) : undefined \}\)\}/.test(src) && /onAsk=\{\(row\) => setDrawer\(\{ open: true, ids: \[row\.supplierId\] \}\)\}/.test(src), "两个入口给抽屉的预先勾选：起草 = 表里在用未询可发的；向这家 = 只这一家");
  ok(JSON.stringify(checkedIn(["s_a", "s_b"])) === JSON.stringify(["合成供应商甲", "合成供应商乙"]), "起草询价：抽屉里勾上甲、乙", checkedIn(["s_a", "s_b"]));
  ok(JSON.stringify(checkedIn(["s_b"])) === JSON.stringify(["合成供应商乙"]), "向这家询价：只勾乙");
  ok(checkedIn(undefined).length > 0 && JSON.stringify(checkedIn(["s_c"])) === JSON.stringify(checkedIn(undefined)), "一家也勾不上：用抽屉原来的预选（这里是常用供应商丁）", checkedIn(undefined));

  // 入口不可发：上周发出、这一轮还没结束；看不到金额的人
  const locked: EntryState = { enabled: false, reason: "recently_sent", message: "第 1 轮（11月22日 发起）已发出，14 天内不开新轮。", action: { label: "查看第 1 轮", href: "#rfq-round-inq_fixture" }, warnings: [] };
  const hiddenLocked = step({ view: noAmountsView(), showAmounts: false, entry: entryFixture({ state: locked }) });
  ok(/<button[^>]*disabled=""[^>]*data-testid="sourcing-draft"/.test(hiddenLocked) && /disabled=""[^>]*data-testid="sourcing-ask-s_a"/.test(hiddenLocked), "入口不可发：两个按钮都不可点");
  ok(hiddenLocked.includes("第 1 轮（11月22日 发起）已发出，14 天内不开新轮。") && !hiddenLocked.includes("查看第 1 轮"), "写入口的那句原因；看不到金额时没有「查看第 1 轮」链接");
  const shownLocked = step({ entry: entryFixture({ state: locked }) });
  ok(shownLocked.includes("查看第 1 轮 →") && shownLocked.includes("href=\"#rfq-round-inq_fixture\""), "能看金额：给链接（询价区就在下面）");
  const noSuppliers: EntryState = { enabled: false, reason: "no_ready_suppliers", message: "组织里还没有能发询价的供应商（需要在用、并且有联系邮箱）。", action: { label: "去补供应商", href: "/suppliers" }, warnings: [] };
  const empty = step({ view: tableView({ rows: [] }), entry: entryFixture({ state: noSuppliers, suppliers: "none" }) });
  ok(has(empty, "sourcing-entry-add") && empty.includes("添加供应商 →") && !empty.includes("去补供应商"), "组织里没有能询价的供应商：出路是本页的「添加供应商」");
  const req: EntryState = { enabled: false, reason: "no_confirmed_requirements", message: "还没有已确认的要求，询价单会是空的。", action: { label: "去「招标要求」确认要求", href: "/projects/p_fixture?tab=requirements" }, warnings: [] };
  ok(step({ entry: entryFixture({ state: req }) }).includes("去「招标要求」确认要求 →"), "别的出路照给（入口已在开关开着时换成「招标要求」）");
  const gateErr = draftGateOf(null, true, true);
  ok(!gateErr.enabled && gateErr.message === "询价入口没加载出来，「起草询价」暂时不可用。", "入口取不到：不可点，写一句并给重试");
  ok(!draftGateOf(null, false, true).enabled && draftGateOf(null, false, true).message === null, "入口还没取到：先不可点、不写字");
  const staleGate = draftGateOf(entryFixture(), true, true);
  ok(staleGate.enabled && staleGate.stale === true && draftGateOf(entryFixture(), false, true).stale === undefined, "入口取到过、这次重取失败：照上一次的状态，并标出来");
  const staleBar = render(<SourcingToolbar canEdit gate={staleGate} searchEnabled={false} searching={false} onAdd={noop} onSearch={noop} onDraft={noop} onRetryEntry={noop} />);
  ok(staleBar.includes("询价入口这次没刷新成功，下面是上一次的状态。") && staleBar.includes(">重试<"), "表上方写「询价入口这次没刷新成功，下面是上一次的状态。」并给「重试」");
}

// —— 7. 待批询价卡的审批面板（spec「待批询价卡的审批面板」） ——
{
  const h = step({ view: noAmountsView(), showAmounts: false, entry: entryFixture({ pending: true }) });
  ok(has(h, "sourcing-pending-cards") && h.includes("待批准的询价") && h.includes("第 1 轮询价等待批准") && h.includes("合成供应商甲") && h.includes("点开可以看每家收到的正文"), "看不到金额、能编辑：表上方有这张卡的审批面板（收件人；正文点开看）");
  const panelOnly = render(<PendingCards projectId="p_fixture" entry={entryFixture({ pending: true })} onDone={noop} />);
  const legacyPanel = render(<RfqApprovalPanel projectId="p_fixture" inquiryId="inq_fixture" roundNumber={1} approval={entryFixture({ pending: true }).pendingSends[0]!.approval} emails={entryFixture({ pending: true }).pendingSends[0]!.emails} onDone={noop} />);
  ok(panelOnly.includes(legacyPanel), "内容与询价区轮次卡里的审批面板相同（同一个组件）");
  ok(!/单价|总价|报价金额|\d+\.\d{2} 加元/.test(panelOnly), "面板里没有任何供应商报价");
  ok(!has(step({ view: tableView({ canEdit: false }), canManage: false, entry: entryFixture({ pending: true }) }), "sourcing-pending-cards"), "只读的人没有待批卡的审批按钮");
  ok(!has(step({ entry: entryFixture({ pending: false }) }), "sourcing-pending-cards"), "没有待批卡 → 不显示");
}

// —— 8. 写成功后刷新（spec「第 ① 步写成功后刷新」、tender/bid-page「① 里写了以后刷新」） ——
{
  const calls: string[] = [];
  const deps = { loadTable: () => calls.push("table"), loadEntry: () => calls.push("entry"), reloadRounds: () => calls.push("rounds"), requestSummary: () => calls.push("summary") };
  refreshAfterWrite("own", deps);
  ok(JSON.stringify(calls) === JSON.stringify(["table", "entry", "rounds", "summary"]), "本组件的写：重新读表、重取入口、询价区重拉轮次、请求一次页面汇总");
  calls.length = 0;
  refreshAfterWrite("section", deps);
  ok(JSON.stringify(calls) === JSON.stringify(["table", "entry", "summary"]), "询价区自己的动作（它已自己重拉轮次）：读表、重取入口、请求一次汇总");
  const src = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  const body = (name: string) => {
    const i = src.indexOf(`const ${name} = `);
    return i < 0 ? "" : src.slice(i, src.indexOf("\n  };", i));
  };
  ok(/refreshOwn\(\)/.test(body("onAdded")) && /if \(!r\.alreadyLinked\)/.test(body("onAdded")), "添加成功（真的写了库）→ 刷新；已在本项目（没写库）→ 不刷新");
  ok(/refreshOwn\(\)/.test(body("onSetInUse")) && /if \(!r\.ok\) return r\.error;/.test(body("onSetInUse")), "改在用 / 不用了成功 → 刷新；失败不刷新");
  ok(/refreshOwn\(\)/.test(body("onDecision")), "表上方或抽屉里批准 / 驳回 → 刷新");
  ok(/<RfqWebEntryDrawer[\s\S]*?onChanged=\{refreshOwn\}[\s\S]*?onDecision=\{\(_id, o\) => onDecision\(o\)\}[\s\S]*?v2Copy/.test(src), "起草（生成并送审）→ 刷新；抽屉用新页面的写法");
  ok(/bidPage=\{\{ entry, entryError, reloadToken, onChanged: refreshFromSection \}\}/.test(src), "询价区：用同一份入口，动作后让新页面刷新表、入口与汇总");
  const pageSrc = stripComments(read("src/components/bid-page-v2/bid-page-v2.tsx"));
  ok(/<SourcingStep [^>]*onChanged=\{onSourcingChanged\}/.test(pageSrc) && /const onSourcingChanged = useCallback\(\(\) => \{\s*userTouched\.current = true;\s*onRefresh\?\.\(\);/.test(pageSrc), "页面：① 写了以后请求一次汇总（并算自己开合过，不把 ① 收起）");
  const entryTab = stripComments(read("src/components/bid-page-v2/bid-tab-entry.tsx"));
  ok(/onRefresh=\{/.test(entryTab), "入口把汇总刷新传给新页面");
}

// —— 9. 看不到金额的人在第 ① 步能做的事（spec「看不到金额的人在第 ① 步能做的事」） ——
{
  const h = step({ view: noAmountsView(), showAmounts: false });
  ok(has(h, "sourcing-table") && has(h, "sourcing-add") && has(h, "sourcing-draft") && has(h, "sourcing-actions-col"), "有表、添加供应商、起草询价与操作列");
  ok(!has(h, "sourcing-quote-col") && !h.includes("id=\"rfq-section\"") && !has(h, "sourcing-summary-entry"), "没有报价列、询价轮次明细（询价区）与寻源建议入口");
  ok(h.includes(SOURCING_TEXT.roundsHidden) && has(h, "bid-page-sourcing-hidden"), "表下方有那一句说明");
  const shown = step();
  ok(shown.includes("id=\"rfq-section\"") && !shown.includes(SOURCING_TEXT.roundsHidden), "能看金额：表下方挂询价区，没有那句说明");
  const src = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  ok(/\{showAmounts \? \(\s*<ProjectInquirySection [^>]*\/>\s*\) : \(\s*<RoundsHiddenNote \/>\s*\)\}/.test(src), "询价区只在能看金额的一支里");
  ok(/const summary = showAmounts && view\?\.canViewAmounts \? view\.sourcingSummary : null;/.test(src) && (src.match(/<SourcingSuggestionsCard\b/g) ?? []).length === 1, "寻源建议只在汇总与读表接口都说能看金额时");
  ok(render(<RoundsHiddenNote />).includes("询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。"), "那句说明与规格逐字一致");
}

// —— 10. 询价区的新页面模式与抽屉的新写法（design D1、D6、D7） ——
{
  const entry = entryFixture();
  const v2 = render(<ProjectInquirySection projectId="p_fixture" orgId="org_fixture" canManage bidPage={{ entry, entryError: false, reloadToken: 0, onChanged: noop }} />);
  ok(!v2.includes("data-testid=\"rfq-web-entry-open\"") && !v2.includes("问供应商要价") && !v2.includes("data-testid=\"rfq-web-entry-hint\""), "新页面里的询价区：没有「问供应商要价」按钮与按钮旁的说明（在上面的表那里）");
  ok(v2.includes("手工建一轮") && v2.includes("id=\"rfq-section\""), "手工建一轮照旧，位置 #rfq-section 照旧");
  const sec = stripComments(read("src/components/inquiry/project-inquiry-section.tsx"));
  ok(/\{ready && !v2 && \(\s*<RfqWebEntryDrawer/.test(sec) && /v2 \? \(canManage \? SOURCING_TEXT\.roundsEmpty : SOURCING_TEXT\.roundsEmptyReadOnly\)/.test(sec), "新页面模式不挂询价区自己的抽屉；没有轮次时能编辑的人看到指向「起草询价」的那句，只读的人只看到「还没有询价轮次。」");
  const v2err = render(<ProjectInquirySection projectId="p_fixture" orgId="org_fixture" canManage bidPage={{ entry: null, entryError: true, reloadToken: 0, onChanged: noop }} />);
  ok(!v2err.includes("问供应商要价") && !v2err.includes("询价入口没加载出来"), "新页面模式入口取不到：询价区不再另写一句（表上方已有提示与「重试」）");
  ok(/\{v2 \? askButtonCopyV2\(lastOutcome\.text\) : lastOutcome\.text\}/.test(sec) && /v2 \? askButtonCopyV2\(" 这张卡已失效/.test(sec), "新页面模式：轮次卡上的结果条把「问供应商要价」写成「起草询价」");
  ok(SOURCING_TEXT.roundsEmpty === "还没有询价轮次。在上面的表里点「起草询价」，选几家供应商，系统按已确认的要求生成询价单。", "空轮次那句");
  const drawer = (o: Parameters<typeof entryFixture>[0]) => render(<RfqWebEntryDrawer open onClose={noop} projectId="p_fixture" entry={entryFixture(o)} onChanged={noop} onDecision={noop} v2Copy />);
  ok(drawer({ hasCloseDate: false }).includes(">请尽快（项目没有截标日）<"), "回复截止：没有截标日 → 请尽快（项目没有截标日）");
  ok(drawer({ hasCloseDate: true, state: { enabled: false, reason: "no_confirmed_requirements", message: "还没有已确认的要求，询价单会是空的。", action: null, warnings: [] } }).includes(">还算不出来：还没有已确认的要求，询价单会是空的。<"), "回复截止：有截标日、询价单没生成成功 → 还算不出来：原因");
  ok(drawer({ hasCloseDate: true, state: { enabled: false, reason: "pending_approval", message: "第 1 轮还有一张待批准的发送卡，批准或驳回后才能开新一轮。", action: null, warnings: [] } }).includes(">请尽快<"), "回复截止：有截标日、因为轮次锁不可发 → 请尽快（锁的说明不是回复截止的原因）");
  ok(drawer({ hasCloseDate: true }).includes(">请尽快<"), "回复截止：有截标日、入口可发却没有日期 → 请尽快");
  ok(drawer({}).includes(">起草询价</h2>") || /<h2[^>]*>起草询价</.test(drawer({})), "新页面的抽屉标题叫「起草询价」（与表上的按钮同名）");
  ok(noticeOfDecision({ kind: "rejected", text: "已驳回，这一轮不会发出。需要的话重新「问供应商要价」。" }).text === "已驳回，这一轮不会发出。需要的话重新「起草询价」。" && noticeOfDecision({ kind: "sent", text: "已发出 2 封。" }).tone === "ok", "批准 / 驳回的结果放进表上方的提示，按钮名写成「起草询价」");
  const emptyDrawer = drawer({ suppliers: "none" });
  ok(emptyDrawer.includes("组织里还没有供应商。先在本页点「添加供应商」。") && !emptyDrawer.includes("href=\"/suppliers\""), "空名单：指向本页的「添加供应商」，不再跳到供应商库");
  // 新页面审批面板：提前说明写「招标要求」与「起草询价」；不传 v2Copy 时原样（spec tender/rfq-supplier-attachment「卡上提前说附件已变」）
  const staleEmails = [{ supplierName: "合成供应商甲", to: "a@fixture.test", subject: "询价：合成货品", body: "您好，请报价。", attachment: { filename: "rfq.pdf", sizeBytes: 1000, pages: 1, previewHref: "/x", stale: "identity" } }] as never;
  const staleApproval = entryFixture({ pending: true }).pendingSends[0]!.approval;
  const panelV2 = render(<RfqApprovalPanel projectId="p_fixture" inquiryId="inq_fixture" roundNumber={1} approval={staleApproval} emails={staleEmails} onDone={noop} v2Copy />);
  const panelOld = render(<RfqApprovalPanel projectId="p_fixture" inquiryId="inq_fixture" roundNumber={1} approval={staleApproval} emails={staleEmails} onDone={noop} />);
  ok(panelV2.includes("「招标要求」") && !panelV2.includes("「需求」") && !panelV2.includes("问供应商要价") && panelV2.includes("「起草询价」"), "新页面的审批面板：附件命中身份的提前说明写「招标要求」与「起草询价」", panelV2.match(/data-testid="rfq-attachment-stale"[^<]*>([^<]*)/)?.[1]);
  ok(panelOld.includes("「需求」") && panelOld.includes("问供应商要价") && !panelOld.includes("「招标要求」"), "不传 v2Copy（改版前的页面、审批中心）：原样写「需求」与「问供应商要价」");
  const expiredApproval = { ...staleApproval, status: "EXPIRED" } as never;
  const expV2 = render(<RfqApprovalPanel projectId="p_fixture" inquiryId="inq_fixture" roundNumber={1} approval={expiredApproval} emails={[]} onDone={noop} v2Copy />);
  const expOld = render(<RfqApprovalPanel projectId="p_fixture" inquiryId="inq_fixture" roundNumber={1} approval={expiredApproval} emails={[]} onDone={noop} />);
  ok(expOld.includes("问供应商要价") && !expV2.includes("问供应商要价") && expV2.includes("「起草询价」"), "过期卡的状态说明：新页面写「起草询价」，改版前原样写「问供应商要价」", { v2: expV2.includes("起草询价"), old: expOld.includes("问供应商要价") });
  const panelSrc = stripComments(read("src/components/inquiry/rfq-approval-panel.tsx"));
  ok(/\{v2Copy \? askButtonCopyV2\(outcome\.text\) : outcome\.text\}/.test(panelSrc) && /v2Copy \? askButtonCopyV2\(statusNote\) : statusNote/.test(panelSrc), "审批面板的结果文字与状态说明在新页面上过一遍按钮名替换（改版前原样）");
}

// —— 11. 添加供应商的面板 ——
{
  const h = render(<AddSupplierPanel projectId="p_fixture" orgId="org_fixture" existingIds={[]} onAdded={noop} onCancel={noop} />);
  ok(h.includes(">新建一家<") && h.includes(">从供应商库选<") && h.includes(">名称<") && h.includes(">邮箱<") && h.includes("联系人（可不填）") && h.includes("电话（可不填）"), "两种方式；新建要名称与邮箱，联系人与电话可不填");
  const noOrg = render(<AddSupplierPanel projectId="p_fixture" orgId={null} existingIds={[]} onAdded={noop} onCancel={noop} />);
  ok(!noOrg.includes("从供应商库选"), "没有组织：只能新建");
  const lib = render(<AddSupplierPanel projectId="p_fixture" orgId="org_fixture" existingIds={[]} onAdded={noop} onCancel={noop} initialMode="existing" />);
  ok(lib.includes("按名称搜") && lib.includes("正在读取…"), "从库里选：按名称搜");
  const src = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  ok(/new URLSearchParams\(\{ orgId, status: "active", pageSize: "50" \}\)/.test(src) && /filter\(\(s\) => !existing\.has\(s\.id\)\)/.test(src), "库里只列在用的，排除已在表里的");
  ok(/query\.trim\(\) \? SOURCING_TEXT\.libraryNoMatch : library\.length > 0 \? SOURCING_TEXT\.libraryAllLinked : SOURCING_TEXT\.libraryEmpty/.test(src) && /libraryError \? \(/.test(src) && SOURCING_TEXT.libraryError === "供应商库没加载出来，请重试", "搜不到匹配、列出来的都已在本项目、库是空的、没加载出来：四种写法");
  ok(/noValidate/.test(src), "新建表单不让浏览器先弹它自己的提示（校验用同一份中文说明）");
  ok(!/\/api\/suppliers"?,\s*\{\s*method: "POST"/.test(src) && !/project-supplier-links|\/supplier-links/.test(src), "不调旧的建供应商、关联卡接口（只用本页的添加接口）");
}

// —— 12. 开关关着时零变化：共用组件不传新属性（spec「开关关着时零变化」的「共用组件不传新属性」） ——
{
  // 改组件之前（与 main 相同的源码）用 sourcing-shared-render.tsx 录下的；以后有意改这三个组件时，确认与本功能无关后重录
  const BASELINE: Record<string, string> = {
    drawerNoReplyBy: "10458bcc9797f13f501fc49747ae195a128f49833bd4ac2af67ae61a55118fb3",
    drawerReplyBy: "fbc44f5b590a3475c969ac5ac248e2d8faebadce5a85003094803a24aaae4a30",
    drawerEmpty: "a15a9b2b31daf38a11e961618b7177c2b65ec3c187bfb70efe7b1e286a31909c",
    approvalPanel: "9cd1b9d49e68f746ac397c48ed24c4966c0ad307f3b2953f97ed7e0a28e7b0c5",
    approvalPanelStale: "cfdd98da4c26e955bfa5ba6057a6052b207675c641752f9b3d1490658691097b",
    inquirySectionManage: "e407740b268c3734901eb6853c47d54137496093d53336d494cdabb9067171e6",
    inquirySectionRead: "05e8550113ecf781599a73ceb698bd9103d05e6668d32c2e3ac09185fb15ed6e",
  };
  const now = renderSharedWithoutNewProps();
  const diff = Object.keys(BASELINE).filter((k) => sha256(now[k] ?? "") !== BASELINE[k]);
  ok(diff.length === 0 && Object.keys(now).length === Object.keys(BASELINE).length, "询价抽屉、审批面板、询价区不传新页面属性时，输出与改动前录下的逐字节相同", diff);
  const legacy = now.drawerEmpty!;
  ok(legacy.includes("组织里还没有供应商。") && legacy.includes("href=\"/suppliers\"") && !legacy.includes("先在上面「添加供应商」"), "（对照）改版前的抽屉空名单照旧指向供应商库");
  ok(now.drawerNoReplyBy!.includes("请尽快（项目没有截标日）") && now.drawerReplyBy!.includes("（截标日前留出余量）"), "（对照）改版前的「回复截止」照旧");
  // 询价区不传 bidPage 时的取数与界面：静态渲染只拍到「加载中」，取数后的分支用源码断言看住（浏览器比对见审查 ④）
  const secSrc = stripComments(read("src/components/inquiry/project-inquiry-section.tsx"));
  ok(/if \(v2\) loadRounds\(\);\s*else reloadAll\(\);/.test(secSrc) && /const loadEntry = useCallback\(\(\) => \{\s*if \(v2\) \{\s*bidPageRef\.current\?\.onChanged\(\);\s*return;\s*\}\s*apiFetch\(`\/api\/projects\/\$\{projectId\}\/tender-rfq\/entry`\)/.test(secSrc), "询价区不传 bidPage：首次照旧取入口与轮次，loadEntry 照旧自己取");
  ok(/\{!v2 && \(\s*<button/.test(secSrc) && /\{canManage && ready && !v2 && \(/.test(secSrc) && /\{ready && !v2 && \(\s*<RfqWebEntryDrawer/.test(secSrc) && /\{canManage && entryError && !v2 && \(/.test(secSrc), "询价区不传 bidPage：「问供应商要价」按钮、按钮旁的说明、自己的抽屉、入口出错那句都照旧在");
  const legacyTab = stripComments(read("src/components/project-detail/tabs/bid-tab.tsx"));
  ok(!/bidPage=|v2Copy|initialSupplierIds/.test(legacyTab), "改版前的页面不传任何新页面属性");
}

void asyncChecks
  .catch((e) => ok(false, "异步的几项没跑完", String(e)))
  .then(() => {
    console.log(`\n结果：${pass} 通过，${fail} 失败`);
    if (fail > 0) process.exit(1);
  });
