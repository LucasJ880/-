/**
 * BIDPAGE-2 第 ① 步「找供应商、询价」— 纯逻辑与源码断言（无 DB / 无浏览器）
 * （openspec change bid-page-sourcing-step，spec tender/bid-page-sourcing、tender/rfq-web-entry「新页面里的询价抽屉」）
 * 运行：npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts
 * 数据全是虚构的，不含任何真实项目。
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ASK_BLOCKED_ZH,
  MAX_DRAFT_SUPPLIERS,
  SOURCE_ZH,
  SOURCING_TEXT,
  addedZh,
  alreadyLinkedZh,
  askThisBlockedReason,
  classifySupplierSearch,
  draftPreselection,
  emptyTableZh,
  entryActionVisible,
  initialDrawerSelection,
  inquiryStatusZh,
  inUseOfRole,
  isEmailReady,
  matchedExistingZh,
  parseAddSupplierRequest,
  parsePatchSupplierRequest,
  quoteCellZh,
  replyByTextV2,
  sortRows,
  sourcingSummaryZh,
  supplierInquiryStatus,
  supplierSearchZh,
  supplierSourceOf,
  supplierStatusZh,
  workspaceHrefOf,
  type SendCardFact,
  type SourcingRow,
} from "../sourcing/contract";
import { REQUIREMENTS_TAB_NEW, REQUIREMENTS_TAB_OLD, requirementsTabCopyV2, requirementsTabCopyV2Maybe } from "../sourcing/copy";
import { decideRfqEntryState, orderEntrySuppliers } from "@/lib/tender-rfq/web-entry-pure";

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
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

console.log("BIDPAGE-2 第 ① 步——纯逻辑");

// —— 1. 来源（spec「来源」：进口线索 → 系统寻到 → 自己添加） ——
{
  const s = (supplierSource: string | null, ext = false, sig = false) => supplierSourceOf({ supplierSource, externalCandidateInProject: ext, linkedSignalInProject: sig });
  ok(s("trade_data", true, true) === "import_lead", "进口数据的供应商，同时也是本项目外部结果 → 进口线索（先命中）");
  ok(s("other", true) === "system" && s(null, false, true) === "system" && s("supplier_intel_signal") === "system", "本项目外部结果 / 关联到它的外部线索 / 从情报线索建的 → 系统寻到");
  ok(s("other") === "manual" && s(null) === "manual" && s("manual") === "manual", "其余（包括只是别的项目的外部结果、内部库候选——服务端不把它们算成外部结果）→ 自己添加");
  ok(SOURCE_ZH.import_lead === "进口线索" && SOURCE_ZH.system === "系统寻到" && SOURCE_ZH.manual === "自己添加", "三种来源的写法");
}

// —— 2. 在用与不用了（spec「在用与不用了」） ——
{
  ok(["candidate", "shortlisted", "selected", "CANDIDATE", null, undefined].every((r) => inUseOfRole(r as string | null)) && !inUseOfRole("rejected") && !inUseOfRole("REJECTED"), "候选 / 短名单 / 入选 / 没有关联卡 → 在用；未入选 → 不用了");
  ok(supplierStatusZh({ inUse: false, reason: "价格太高", supplierInactive: false }) === "不用了（价格太高）", "不用了带原因");
  ok(supplierStatusZh({ inUse: false, reason: null, supplierInactive: false }) === "不用了", "不用了没原因");
  ok(supplierStatusZh({ inUse: true, reason: null, supplierInactive: true }) === "在用 · 供应商已停用", "供应商本身停用时补一句");
  ok(supplierStatusZh({ inUse: true, reason: null, supplierInactive: false }) === "在用", "在用");
}

// —— 3. 每家的询价状态（spec「每家的询价状态」的状态组合） ——
{
  const st = (items: Array<[string, number]>, cards: SendCardFact[] = []) => inquiryStatusZh(supplierInquiryStatus(items.map(([status, roundNumber]) => ({ status, roundNumber })), cards));
  const pending = (roundNumber: number | null, expired = false): SendCardFact => ({ status: "pending", roundNumber, expired });
  const approved = (roundNumber: number | null): SendCardFact => ({ status: "approved", roundNumber, expired: false });
  const rows = [
    st([]),
    st([["pending", 1]], [pending(1)]),
    st([["quoted", 1], ["pending", 2]], [pending(2)]),
    st([["sent", 1]]),
    st([["no_response", 1]]),
    st([["quoted", 1], ["declined", 2]]),
    st([["pending", 1]], [approved(1)]),
    st([["pending", 1]], [pending(1, true)]),
    // 已驳回的卡：服务端不把它当成卡传进来，明细还是未发出
    st([["pending", 1]]),
  ];
  ok(
    JSON.stringify(rows) ===
      JSON.stringify(["未询", "已起草待批", "已起草待批", "已发", "已发 · 没回复", "已回 · 已报价", "已批准，正在发出", "已起草待批 · 已过期", "未询"]),
    "九种组合依次是：未询、已起草待批、已起草待批、已发、已发 · 没回复、已回 · 已报价、已批准正在发出、已起草待批 · 已过期、未询",
    rows,
  );
  ok(st([["declined", 1]]) === "已回 · 拒绝" && st([["replied", 1]]) === "已回 · 回了没报价", "拒绝 / 回了没报价");
  ok(st([["sent", 2]], [pending(1)]) === "已发", "待批卡的轮次比最近一次发出的早 → 不算");
  ok(st([["sent", 1]], [pending(1)]) === "已发", "待批卡与最近一次发出的同一轮 → 不算（要「那一轮更晚」）");
  ok(st([["sent", 1]], [approved(1)]) === "已批准，正在发出", "已批准正在发出的那一轮不早于最近一次发出的 → 已批准，正在发出");
  ok(st([["sent", 2]], [approved(1)]) === "已发", "已批准的卡比最近一次发出的早 → 不算");
  ok(st([], [pending(null)]) === "已起草待批", "卡上没有轮次号（老卡）→ 当作最新");
  ok(st([["quoted", 1], ["sent", 2]]) === "已发", "最近一次发出的是第 2 轮已发（第 1 轮报过价不影响「已发」）");
}

// —— 4. 报价单元格与排序 ——
{
  ok(quoteCellZh(null) === "—" && quoteCellZh(undefined) === "—" && quoteCellZh({ unitPrice: null, totalPrice: null, currency: "CAD" }) === "—", "没有报价 → —");
  const q = quoteCellZh({ unitPrice: 12.5, totalPrice: 1250, currency: "CAD" });
  ok(q === "单价 12.50 加元 · 总价 1,250.00 加元", "单价、总价与币种（金额写法与新页面其余地方同一个 formatMoneyZh）", q);
  ok(quoteCellZh({ unitPrice: Number.NaN, totalPrice: 900, currency: "USD" }).startsWith("总价 "), "坏的数不写");
  const sorted = sortRows([
    { name: "丙", inUse: false, sortAt: 1 },
    { name: "乙", inUse: true, sortAt: 20 },
    { name: "甲", inUse: true, sortAt: 10 },
    { name: "丁", inUse: true, sortAt: 10 },
  ]).map((r) => r.name);
  ok(sorted.slice(2).join("") === "乙丙" && sorted.slice(0, 2).sort().join("") === "丁甲" && sorted[3] === "丙", "在用在前；同组内按时间", sorted);
}

// —— 5. 起草询价的预先勾选与「向这家询价」（spec「从表上起草询价」的「预先勾选与不可点」） ——
const row = (supplierId: string, o: Partial<SourcingRow> = {}): SourcingRow => ({
  supplierId,
  name: `合成供应商${supplierId}`,
  source: "manual",
  inUse: true,
  reason: null,
  supplierInactive: false,
  inquiry: { code: "not_asked", detail: null },
  emailReady: true,
  ...o,
});
{
  const rows = [row("甲"), row("乙"), row("丙", { emailReady: false }), row("丁", { inquiry: { code: "sent", detail: null } }), row("戊", { inUse: false })];
  const entry = [
    { id: "甲", ready: true, blockedReason: null },
    { id: "乙", ready: true, blockedReason: null },
    { id: "丙", ready: false, blockedReason: "no_email" as const },
    { id: "丁", ready: true, blockedReason: null },
    { id: "戊", ready: true, blockedReason: null },
  ];
  ok(JSON.stringify(draftPreselection(rows, entry)) === JSON.stringify(["甲", "乙"]), "「起草询价」按表的顺序勾在用、未询、可发的：甲、乙");
  ok(JSON.stringify(initialDrawerSelection(["乙"], entry, ["x"])) === JSON.stringify(["乙"]), "「向这家询价」只勾这一家");
  ok(askThisBlockedReason(rows[2]!, entry) === "no_email" && ASK_BLOCKED_ZH.no_email === "这家还没有邮箱，先补上邮箱", "丙没邮箱：不可点，写「这家还没有邮箱，先补上邮箱」");
  ok(askThisBlockedReason(rows[0]!, entry) === null, "甲可点");
  ok(askThisBlockedReason(row("己", { supplierInactive: true }), entry) === "inactive" && ASK_BLOCKED_ZH.inactive === "这家供应商已停用", "不在名单里、已停用 → 这家供应商已停用");
  ok(askThisBlockedReason(row("庚"), entry) === "not_in_list" && ASK_BLOCKED_ZH.not_in_list === "这家现在不能询价", "不在入口名单里 → 这家现在不能询价");
  ok(askThisBlockedReason(row("辛", { emailReady: false }), entry) === "no_email", "不在名单里、没邮箱 → 没有邮箱");
  const fallback = ["默认"];
  ok(initialDrawerSelection(undefined, entry, fallback) === fallback && initialDrawerSelection([], entry, fallback) === fallback, "没给预先勾选 → 原来的预选（同一个数组）");
  ok(initialDrawerSelection(["丙", "不存在"], entry, fallback) === fallback, "一家也勾不上 → 原来的预选");
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, ready: true, blockedReason: null }));
  ok(initialDrawerSelection(many.map((s) => s.id), many, fallback).length === MAX_DRAFT_SUPPLIERS && MAX_DRAFT_SUPPLIERS === 8, "至多 8 家");
  ok(JSON.stringify(initialDrawerSelection(["乙", "甲", "乙"], entry, fallback)) === JSON.stringify(["乙", "甲"]), "按给的先后，重复的只算一次");
  ok(JSON.stringify(initialDrawerSelection(["甲", "丙"], entry, fallback)) === JSON.stringify(["甲"]), "预先勾选一家邮箱就绪、一家没有邮箱 → 只勾就绪的那家（spec「预先勾选」场景）");
  ok(draftPreselection(rows.slice(2), entry).length === 0, "没有在用未询可发的 → 空（抽屉用原来的预选）");
  ok(entryActionVisible({ href: "#rfq-round-abc" }, false) === false && entryActionVisible({ href: "#rfq-round-abc" }, true) && entryActionVisible({ href: "/projects/p?tab=requirements" }, false) && !entryActionVisible(null, true), "出路指向轮次、看的人又看不到轮次 → 不给链接");
}

// —— 6. 请求校验与邮箱规则（spec「添加供应商」「改在用与不用了」） ——
{
  const emails = ["a@fixture.test", "A@Fixture.test", "a@b", " a@fixture.test", "a@fixture.test ", "a b@fixture.test", "@fixture.test", "a@fixture.", "a@@fixture.test", "a@fixture.test.cn", "", "合成@供应商.中国"];
  const mismatch = emails.filter((e) => isEmailReady(e) !== orderEntrySuppliers([{ id: "x", name: "x", contactEmail: e, status: "active" }], [])[0]!.ready);
  ok(mismatch.length === 0, "邮箱就绪与询价入口的 ready 逐例一致（加进来就能询价）", mismatch);
  ok(!isEmailReady(null) && !isEmailReady(undefined), "没有邮箱 → 不就绪");

  const add = (b: unknown) => parseAddSupplierRequest(b);
  ok(JSON.stringify(add({ name: "  合成供应商甲 ", email: "a@fixture.test" })) === JSON.stringify({ ok: true, value: { mode: "new", name: "合成供应商甲", email: "a@fixture.test", contactName: null, phone: null } }), "新建：名称去首尾空白，联系人电话可不填");
  ok(JSON.stringify(add({ name: "", email: "a@fixture.test" })) === JSON.stringify({ ok: false, error: SOURCING_TEXT.errors.name }) && SOURCING_TEXT.errors.name === "名称要填，1–200 字", "名称为空 → 写名称那一项");
  ok(!add({ name: "x".repeat(201), email: "a@fixture.test" }).ok && add({ name: "x".repeat(200), email: "a@fixture.test" }).ok, "名称至多 200 字");
  const badEmail = [add({ name: "甲", email: "a@b" }), add({ name: "甲", email: " a@fixture.test" }), add({ name: "甲", email: "a@fixture.test " }), add({ name: "甲" })];
  ok(badEmail.every((r) => !r.ok && r.error === SOURCING_TEXT.errors.email) && SOURCING_TEXT.errors.email === "邮箱格式不对，供应商收不到询价", "邮箱「a@b」、首尾带空格、没填 → 写邮箱那一项");
  ok(!add({ name: "甲", email: "a@fixture.test", contactName: "x".repeat(101) }).ok && !add({ name: "甲", email: "a@fixture.test", phone: 123 }).ok, "联系人、电话各至多 100 字且是文字");
  ok(JSON.stringify(add({ supplierId: " s1 " })) === JSON.stringify({ ok: true, value: { mode: "existing", supplierId: "s1" } }), "从库里选");
  ok(!add({ supplierId: "" }).ok && !add({ supplierId: 5 }).ok && !add(null).ok && !add([]).ok && !add("x").ok, "格式不对 → 400 那一句");

  const patch = (b: unknown) => parsePatchSupplierRequest(b);
  ok(JSON.stringify(patch({ inUse: false, reason: " 交期太长 " })) === JSON.stringify({ ok: true, value: { inUse: false, reason: "交期太长" } }), "不用了，原因去首尾空白");
  ok(JSON.stringify(patch({ inUse: true, reason: "忽略" })) === JSON.stringify({ ok: true, value: { inUse: true, reason: null } }), "改回在用不收原因");
  ok(JSON.stringify(patch({ inUse: "yes" })) === JSON.stringify({ ok: false, error: "提交的内容格式不对，请刷新后再试" }) && !patch({}).ok && !patch(null).ok, "「在用」不是是或否 → 「提交的内容格式不对，请刷新后再试」");
  ok(!patch({ inUse: false, reason: "x".repeat(201) }).ok && patch({ inUse: false, reason: "x".repeat(200) }).ok && !patch({ inUse: false, reason: 3 }).ok, "原因至多 200 字");
  ok(JSON.stringify(patch({ inUse: false, reason: "   " })) === JSON.stringify({ ok: true, value: { inUse: false, reason: null } }), "原因只有空白 → 不带原因");
}

// —— 7. 「回复截止」的三种写法（spec tender/rfq-web-entry「新页面里的询价抽屉」） ——
{
  ok(replyByTextV2({ replyByText: "12月20日（截标日前留出余量）", hasCloseDate: true, stateEnabled: true, stateMessage: "x" }) === "12月20日（截标日前留出余量）", "算得出 → 原来的写法");
  ok(replyByTextV2({ replyByText: null, hasCloseDate: false, stateEnabled: true, stateMessage: "x" }) === "请尽快（项目没有截标日）", "没有截标日 → 请尽快（项目没有截标日）");
  ok(replyByTextV2({ replyByText: null, hasCloseDate: undefined, stateEnabled: true, stateMessage: "x" }) === "请尽快（项目没有截标日）", "入口没给这一项 → 同上");
  ok(replyByTextV2({ replyByText: null, hasCloseDate: true, stateEnabled: false, stateReason: "no_confirmed_requirements", stateMessage: "还没有已确认的要求，询价单会是空的。" }) === "还算不出来：还没有已确认的要求，询价单会是空的。", "有截标日、询价单没生成成功（没有已确认的要求）→ 还算不出来：入口的原因");
  ok(replyByTextV2({ replyByText: null, hasCloseDate: true, stateEnabled: false, stateReason: "identity_leak", stateMessage: "  " }) === "还算不出来：询价单没生成成功", "原因是空的 → 询价单没生成成功");
  ok(replyByTextV2({ replyByText: null, hasCloseDate: true, stateEnabled: false, stateReason: "pending_approval", stateMessage: "第 1 轮还有一张待批准的发送卡，批准或驳回后才能开新一轮。" }) === "请尽快", "有截标日、因为别的原因不可发（如轮次锁）→ 请尽快，不把锁的说明当成回复截止的原因");
  ok(replyByTextV2({ replyByText: null, hasCloseDate: true, stateEnabled: true, stateMessage: "将从 rfq@fixture.test 发出 · 已确认要求 3 条 · 回复截止：请尽快" }) === "请尽快", "有截标日、入口可发却没有日期（如离截标太近）→ 请尽快，不把可发时的说明当成原因");
}

// —— 8. 让系统去找（spec「让系统去找」的「不调用模型与搜完的写法」） ——
{
  const done = (r: Record<string, unknown>) => supplierSearchZh(classifySupplierSearch(200, { result: r }));
  ok(done({ runStatus: "COMPLETED", candidatesCreated: 3, candidatesDeduped: 1, signalsCreated: 0, signalsDeduped: 0 }) === "找到 4 家候选（未筛选），去采购工作台查看", "新建 3、去重 1、线索 0");
  ok(done({ runStatus: "COMPLETED", candidatesCreated: 3, candidatesDeduped: 1, signalsCreated: 1, signalsDeduped: 1 }) === "找到 4 家候选（未筛选），另有 2 条外部线索，去采购工作台查看", "外部线索 2 条");
  ok(done({ runStatus: "FAILED" }) === "这次没找成，请稍后再试", "失败");
  ok(supplierSearchZh(classifySupplierSearch(409, { error: "x" })) === "这次搜索还在跑，请稍后去采购工作台看" && done({ runStatus: "RUNNING" }) === "这次搜索还在跑，请稍后去采购工作台看", "409 / 还在跑");
  ok(supplierSearchZh(classifySupplierSearch(400, { error: "该项目还没有可用的招标分析" })) === "这次没找成：该项目还没有可用的招标分析" && supplierSearchZh(classifySupplierSearch(500, null)) === "这次没找成：请稍后再试", "建搜索被拒 / 出错");
  ok(done({ runStatus: "COMPLETED", candidatesCreated: -1, candidatesDeduped: "2", signalsCreated: 1 }) === "找到 0 家候选（未筛选），另有 1 条外部线索，去采购工作台查看", "坏的计数按 0");
  ok(done({ runStatus: "COMPLETED", candidatesCreated: 0, candidatesDeduped: 0, signalsCreated: 0, signalsDeduped: 0 }) === "这次没有找到候选，可以去采购工作台看搜索记录", "一家也没找到、也没有线索：单独一句");
  // 建搜索被拒（409 = 项目还没有可用的招标分析 / 招标要求来源不完整）不是「还在跑」；接口原话带英文或内部术语时不直接给人看
  const created = (status: number, body: unknown) => supplierSearchZh(classifySupplierSearch(status, body, "create"));
  ok(created(409, { error: "该项目尚无可用的招标分析（REVIEW_REQUIRED/APPROVED）——供应商搜索以 canonical 需求为真相源", code: "CANONICAL_REQUIREMENTS_UNAVAILABLE" }) === "这次没找成：项目还没有可用的招标分析，先到「招标要求」完成分析再来找", "建搜索 409（没有可用的招标分析）：写「这次没找成：」加中文原因与出路，不写「还在跑」");
  ok(created(409, { error: "canonical uncertain", code: "BLOCKED_BY_CANONICAL_REQUIREMENT_SOURCE" }) === "这次没找成：招标要求的来源无法证明完整，先到「招标要求」复核", "建搜索 409（招标要求来源不完整）：中文原因");
  ok(created(500, { error: "Internal error SCHEMA_REQUIRED" }) === "这次没找成：请稍后再试" && created(403, { error: "无权访问该组织" }) === "这次没找成：无权访问该组织", "认不出的错误：原话带英文 → 请稍后再试；纯中文原话照给");
  const stepSrc = stripComments(read("src/components/bid-page-v2/sourcing-step.tsx"));
  ok(/JSON\.stringify\(\{ projectId, useLlm: false \}\)/.test(stepSrc) && (stepSrc.match(/\/api\/supplier-intel\/runs\?/g) ?? []).length === 1, "发起搜索的唯一一处带 useLlm: false（不调用模型）");
}

// —— 9. 写法与「招标要求」（spec「开关开着时询价说明里的「招标要求」」的「只换那四个字符」） ——
{
  ok(requirementsTabCopyV2("去「需求」确认要求；需求里有") === "去「招标要求」确认要求；需求里有", "只换带书名号的「「需求」」");
  ok(requirementsTabCopyV2("「需求」与「需求」") === "「招标要求」与「招标要求」" && requirementsTabCopyV2("没有书名号的需求") === "没有书名号的需求", "每处都换；没有书名号的不动");
  ok(REQUIREMENTS_TAB_OLD === "「需求」" && REQUIREMENTS_TAB_NEW === "「招标要求」" && requirementsTabCopyV2Maybe(null) === null && requirementsTabCopyV2Maybe(undefined) === undefined, "可空版本原样返回空");
  ok(addedZh("甲") === "已添加「甲」" && matchedExistingZh("甲") === "组织里已有这家供应商「甲」，已关联到本项目" && alreadyLinkedZh("甲") === "「甲」已经在本项目的供应商里", "添加的三种写法");
  ok(sourcingSummaryZh(5) === "系统找到 5 家可能的供应商，查看" && sourcingSummaryZh(0) === "查看系统的寻源建议" && sourcingSummaryZh(null) === "查看系统的寻源建议", "寻源建议入口的写法");
  ok(emptyTableZh({ canEdit: true, canSearch: true }) === "还没有供应商。添加一家，或让系统去找。" && emptyTableZh({ canEdit: true, canSearch: false }) === "还没有供应商。添加一家。" && emptyTableZh({ canEdit: false, canSearch: true }) === "还没有供应商。", "三种空表");
  ok(SOURCING_TEXT.loadError === "供应商表没加载出来，请刷新页面。" && SOURCING_TEXT.roundsHidden === "询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。", "读表出错与看不到金额的说明与规格逐字一致");
  ok(SOURCING_TEXT.errors.notMember === "只有本组织在职的项目负责人或项目管理员能改" && SOURCING_TEXT.errors.notEnabled === "新版标书与报价页未启用" && SOURCING_TEXT.errors.notInProject === "这家供应商不在本项目里" && SOURCING_TEXT.errors.notInLibrary === "供应商库里没有这一家", "接口的说明与规格逐字一致");
  ok(workspaceHrefOf("p 1") === "/projects/intelligence/supply-chain?projectId=p%201", "采购工作台地址与改版前的链接卡相同");
  const allZh = JSON.stringify(SOURCING_TEXT) + JSON.stringify(SOURCE_ZH) + JSON.stringify(ASK_BLOCKED_ZH);
  ok(!/[A-Za-z]{3,}/.test(allZh.replace(/"[a-zA-Z_]+":/g, "")), "页面上的文案都是中文");
  // 改版前的纯模块里仍是「需求」：替换只在出口（copy-server），不改纯模块
  const blocked = decideRfqEntryState({ projectId: "p", confirmedRequirementCount: 0, lock: { locked: false }, sender: { ok: true }, hasReadScope: true, readySupplierCount: 1, timeZone: "UTC", fromEmail: "rfq@fixture.test", mailboxEmail: "rfq@fixture.test", replyBy: null } as never);
  ok(blocked.action?.label === "去「需求」确认要求", "改版前的入口说明仍写「「需求」」（开关关着时原样）", blocked.action);
}

// —— 10. 源码断言 ——
{
  // 三个文案常量所在的纯模块不改（与 main 逐字相同；以后别的改动有意改了它们时，确认与 BIDPAGE-2 无关后更新这里的哈希）
  const pinned: Record<string, string> = {
    "src/lib/tender-rfq/web-entry-pure.ts": "f81c4b00ab64708d4e3e3578aa7d23f7c8e558987d7e3e8c80455c67058344d4",
    "src/lib/tender-rfq/attachment-view.ts": "b9b3ec5e8bc7e86a359cc5e77eeea24f23734e78c20318f464d8b892075e4294",
    "src/lib/tender-rfq/auto-draft-pure.ts": "be3c861e0fedbe1974bd7b972cbf1bffd25ba7fcfeea0a218a31f9fda5abe947",
  };
  const drift = Object.entries(pinned).filter(([f, h]) => sha256(read(f)) !== h).map(([f]) => f);
  ok(drift.length === 0, "web-entry-pure.ts、attachment-view.ts、auto-draft-pure.ts 与录下时（main）逐字相同", drift);

  const importsOf = (f: string) => [...read(f).matchAll(/^import[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]!);
  const contractImports = importsOf("src/lib/bid-page-v2/sourcing/contract.ts");
  const copyImports = importsOf("src/lib/bid-page-v2/sourcing/copy.ts");
  const nextStepImports = importsOf("src/lib/bid-page-v2/next-step.ts");
  ok(JSON.stringify(contractImports) === JSON.stringify(["../next-step"]) && copyImports.length === 0 && nextStepImports.length === 0, "contract.ts、copy.ts 只引能进浏览器的模块（next-step.ts 零依赖）", { contractImports, copyImports, nextStepImports });

  const service = stripComments(read("src/lib/bid-page-v2/sourcing/service.ts"));
  const audits = [...service.matchAll(/writeAuditLog\(tx, \{([\s\S]*?)\n\s*\}\);/g)].map((m) => m[1]!);
  const slotsLiteral = audits.every((a) => [...a.matchAll(/(beforeData|afterData):\s*(\S)/g)].every((m) => m[2] === "{"));
  ok(audits.length === 4 && slotsLiteral && audits.every((a) => /afterData:\s*\{/.test(a)), "新写的四处审计，两个槽位都是对象字面量（FIX-26 审计守卫）", audits.length);
  ok(!/unitPrice|totalPrice|price|amount/i.test(audits.join("\n")), "审计不记报价或金额");
  ok(!/notif|sendMail|gmail|createApproval|ApprovalRequest|llm|openai|anthropic/i.test(service), "服务不发通知、不建审批卡、不调用模型");
  ok(/advisoryLock\(tx, `bid-page-supplier:\$\{orgId\}:\$\{createHash\("sha256"\)\.update\(emailKey\)\.digest\("hex"\)\}`\)/.test(service) && !/bid-page-supplier:\$\{orgId\}:\$\{emailKey\}/.test(service), "按邮箱取的锁用邮箱的 sha256，键里不带明文邮箱");
  ok(/export async function addSupplierToProject[\s\S]*?e\.code === "P2002"\) return addSupplierOnce\(input\)/.test(service) && /export async function setSupplierInUse[\s\S]*?e\.code === "P2002"\) return setInUseOnce\(input\)/.test(service), "添加与改状态撞唯一键都重走一遍");
  const routes = ["src/app/api/projects/[id]/bid-page/suppliers/route.ts", "src/app/api/projects/[id]/bid-page/suppliers/[supplierId]/route.ts"].map((f) => stripComments(read(f)));
  ok(routes.every((r) => /console\.error\([^)]*logSafe\(e\)\)/.test(r) && !/console\.error\([^;]*e\.message/.test(r)) && /return `\$\{e\.name\} \$\{e\.code\}`/.test(service), "两个写接口的出错日志只记错误类型与库错误码（logSafe），不记 message");
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
