/**
 * FIX-26 旧报价单的财务查看裁剪：纯函数、句子、判定兜底、规则检查、Excel 两种内容、编辑器与报价管理区块的静态渲染、接线源码断言
 * （openspec change legacy-quote-finance-gate，spec projects/legacy-quote-finance-view；无 DB / 无模型 / 无浏览器）
 * 运行：npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts
 *
 * 每一组都在 section() 里动态 import 被测模块：在改动前的代码上跑时，缺的模块只让那一组记一条失败，其余组照常跑完
 * （用来记「改动前失败条数」）。
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1200) : ""); }
}
async function section(title: string, fn: () => Promise<void>) {
  console.log(`\n${title}`);
  try { await fn(); }
  catch (e) { fail++; console.error(`  ✗ 这一组没跑完：${e instanceof Error ? e.message.split("\n")[0] : String(e)}`); }
}
type Rec = Record<string, unknown>;
const h = React.createElement;
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/* 规格里的句子（写死，不从实现取） */
const S = {
  write: "没有改动：你不是本项目负责人，不能新建、修改、确认或删除报价单。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。",
  writeNoOwner: "没有改动：你不是本项目负责人，不能新建、修改、确认或删除报价单。这个项目还没有指定负责人，请找组织管理员在项目成员里把做报价的同事设为主负责人。",
  writeUnconfirmed: "没有改动：暂时无法确认你的查看权限，请稍后刷新。",
  draft: "没有生成：你不是本项目负责人，不能用 AI 起草报价单。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。",
  draftNoOwner: "没有生成：你不是本项目负责人，不能用 AI 起草报价单。这个项目还没有指定负责人，请找组织管理员在项目成员里把做报价的同事设为主负责人。",
  review: "AI 审查用到的成本和利润率只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。",
  engine: "这份报价是在新版报价里做的，旧报价单打不开它。",
  skillEngine: "这份报价是在新版报价里做的，旧报价单打不开它。请在专业模式里打开。",
  skip: "跳过报价草稿：起草要用的供应商报价和成本价只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。",
  skipNoOwner: "跳过报价草稿：起草要用的供应商报价和成本价只给项目负责人和有全企业「查看项目结算」权限的人看；这个项目还没有指定负责人，请找组织管理员在项目成员里把做报价的同事设为主负责人。",
  skipUnconfirmed: "跳过报价草稿：暂时无法确认你的查看权限，请稍后刷新。",
  saveForbidden: "没有保存：你现在没有修改这份报价单的权限（权限可能刚被调整，或暂时无法确认）。填的内容还留在页面上，可以先复制下来；刷新页面后再试，或找项目负责人。",
  network: "网络连不上，请检查网络后刷新。",
  listFailed: "报价单列表没读出来，请刷新。",
  costHidden: "报价单的内部成本和利润率只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。",
  edit: "你不是本项目负责人，不能新建、修改、确认或删除报价单。要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。",
  internalSheet: "内部成本表（含成本和利润率，不要发给客户）",
};

/* 一份「整行」报价（含报价引擎写进同一张表的字段），用来核对白名单 */
const FULL_ROW: Rec = {
  id: "q1", projectId: "p1", templateType: "export_standard", version: 3, status: "draft", title: "Fixture", currency: "CAD",
  tradeTerms: "FOB", paymentTerms: "T/T 30/70", deliveryDays: 21, validUntil: "2027-02-01T00:00:00.000Z", moq: 50, originCountry: "China",
  subtotal: "119175", totalAmount: "119175", internalCost: "91234.56", profitMargin: "23.45", internalNotes: "内部备注-LQ47",
  aiGenerated: true, aiDraftJson: "{\"costPrice\":17.31}", aiReviewJson: "{\"summary\":\"x\"}", inquiryId: null, createdById: "u1",
  createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z",
  orgId: null, quoteType: "CUSTOM", quoteNumber: "Q-1", name: "n", sourceQuoteId: null, revisionReason: null, pricingMethod: "MARKUP_ON_COST",
  pricingRate: "27.13", engineJson: { a: 1 }, summaryJson: { estimatedCost: 87654.32 }, calcVersion: "v1", submittedAt: null, approvedById: null,
  approvedAt: null, supersededAt: null, awardedAt: null, cancelledAt: null, customerJson: { clientName: "c" }, termsJson: { payment: "p" },
  lineItems: [
    { id: "l1", quoteId: "q1", sortOrder: 0, category: "product", itemName: "Roller", specification: "1.2m", unit: "pc", quantity: "100", unitPrice: "18", totalPrice: "1800", remarks: "r", costPrice: "17.31", isInternal: false, section: "A", optional: false, allowance: false, taxable: true, sourceJson: { costLineIds: ["c1"] }, createdAt: "x", updatedAt: "y" },
  ],
};
const HEADER_FIELDS = ["id", "projectId", "templateType", "version", "status", "title", "currency", "tradeTerms", "paymentTerms", "deliveryDays", "validUntil", "moq", "originCountry", "subtotal", "totalAmount", "internalCost", "profitMargin", "internalNotes", "aiGenerated", "aiDraftJson", "aiReviewJson", "inquiryId", "createdById", "createdAt", "updatedAt"];
const LINE_FIELDS = ["id", "sortOrder", "category", "itemName", "specification", "unit", "quantity", "unitPrice", "totalPrice", "remarks", "costPrice", "isInternal"];
const ENGINE_KEYS = ["orgId", "quoteType", "quoteNumber", "name", "sourceQuoteId", "revisionReason", "pricingMethod", "pricingRate", "engineJson", "summaryJson", "calcVersion", "submittedAt", "approvedById", "approvedAt", "supersededAt", "awardedAt", "cancelledAt", "customerJson", "termsJson"];

async function main() {
  console.log("FIX-26 legacy quote finance view — pure");

  await section("[句子]", async () => {
    const fv = await import("@/lib/quote/finance-view");
    const { QUOTE_EDIT_HIDDEN_HINT_ZH } = await import("@/lib/quote-engine/finance-hint");
    ok(fv.legacyQuoteWriteForbiddenZh() === S.write && fv.legacyQuoteWriteForbiddenZh("no_owner") === S.writeNoOwner && fv.legacyQuoteWriteForbiddenZh("unconfirmed") === S.writeUnconfirmed, "写被拒的三种句子与规格逐字相同", [fv.legacyQuoteWriteForbiddenZh(), fv.legacyQuoteWriteForbiddenZh("no_owner"), fv.legacyQuoteWriteForbiddenZh("unconfirmed")]);
    ok(fv.legacyQuoteAiDraftForbiddenZh() === S.draft && fv.legacyQuoteAiDraftForbiddenZh("no_owner") === S.draftNoOwner && fv.legacyQuoteAiDraftForbiddenZh("unconfirmed") === "没有生成：暂时无法确认你的查看权限，请稍后刷新。", "AI 起草被拒的句子（后一句按原因换）");
    ok(fv.legacyQuoteAiReviewForbiddenZh() === S.review && fv.legacyQuoteAiReviewForbiddenZh("unconfirmed") === "暂时无法确认你的查看权限，请稍后刷新。", "AI 审查被拒的句子（由 financeHiddenHintZh 拼成）");
    ok(fv.LEGACY_QUOTE_ENGINE_CONFLICT_ZH === S.engine && fv.OPEN_IN_PRO_MODE_ZH === "用专业模式打开" && fv.engineQuoteHref("p1", "q9") === "/projects/p1/quote-engine/q9" && fv.AGENT_QUOTE_ENGINE_REVIEW_ZH === S.skillEngine, "409 那句（新版报价、打不开，不写「修改」）、按钮「用专业模式打开」与报价页地址；技能审查遇到引擎报价同口径");
    const { QUOTE_STEP_TEXT } = await import("@/components/bid-page-v2/quote-step");
    ok(QUOTE_STEP_TEXT.openLineInProMode === fv.OPEN_IN_PRO_MODE_ZH, "按钮与新报价页的「用专业模式打开」同一说法", QUOTE_STEP_TEXT.openLineInProMode);
    ok(fv.legacyQuoteCostHiddenHintZh() === S.costHidden && fv.legacyQuoteEditHintZh() === S.edit, "编辑器两句");
    ok(fv.agentQuoteDraftSkippedZh() === S.skip && fv.agentQuoteDraftSkippedZh("no_owner") === S.skipNoOwner && fv.agentQuoteDraftSkippedZh("unconfirmed") === S.skipUnconfirmed, "技能起草跳过那句按原因换（默认 / 没有真人负责人 / 暂时无法确认）", [fv.agentQuoteDraftSkippedZh(), fv.agentQuoteDraftSkippedZh("no_owner"), fv.agentQuoteDraftSkippedZh("unconfirmed")]);
    ok(fv.agentQuoteReviewCostHiddenNoteZh() === `（没有做 AI 审查和利润率检查：${S.costHidden}）` && fv.agentQuoteReviewCostHiddenNoteZh("unconfirmed") === "（没有做 AI 审查和利润率检查：暂时无法确认你的查看权限，请稍后刷新。）", "技能审查看不到成本时摘要末尾的半句（按原因换）");
    ok(fv.legacyQuoteSaveErrorZh(403, { error: S.write }) === S.write && fv.legacyQuoteSaveErrorZh(403, null) === S.saveForbidden && fv.legacyQuoteSaveErrorZh(0, null) === "没有保存：网络连不上，请检查网络后再试。填的内容还留在页面上。" && fv.legacyQuoteSaveErrorZh(500, {}) === "没有保存：保存没有成功（500）。填的内容还留在页面上，可以稍后再试。", "保存 / 确认没成功的说法：接口给的原因优先，没给时 403 用与报价引擎同句式的那句");
    ok(fv.legacyQuoteActionErrorZh(403, { error: S.draft }, "AI 起草") === S.draft && fv.legacyQuoteActionErrorZh(502, null, "AI 审查") === "AI 审查没有完成（502），请稍后再试。" && fv.legacyQuoteActionErrorZh(0, null, "新建报价单") === "新建报价单没有完成：网络连不上，请检查网络后再试。", "AI 起草 / 审查、新建没成功：接口给的原因优先");
    ok(fv.QUOTE_LIST_LOAD_FAILED_ZH === S.listFailed && fv.NETWORK_DOWN_ZH === S.network, "报价管理区块读取失败与网络断的说法");
    ok(S.edit === QUOTE_EDIT_HIDDEN_HINT_ZH.replace("新建、修改或批准报价", "新建、修改、确认或删除报价单"), "不能编辑那句与报价引擎同一句式，只换了做的事");
    ok(fv.QUOTE_SHEET_LOAD_FAILED_PREFIX_ZH === "打不开这个报价单：" && fv.EXPORT_CUSTOMER_PDF_LABEL_ZH === "导出客户报价单（PDF）" && fv.EXPORT_INTERNAL_EXCEL_LABEL_ZH === "导出内部成本表（Excel）" && fv.EXPORT_EXCEL_LABEL_ZH === "导出 Excel" && fv.INTERNAL_COST_SHEET_TITLE_ZH === S.internalSheet, "读取失败前缀、导出菜单与内部成本表首行");
    const both = fv.legacyQuoteHintLinesZh({ canViewInternal: false, canEdit: false });
    ok(both.length === 2 && both.some((l) => l.text === S.costHidden) && both.some((l) => l.text === S.edit), "看不到也不能编辑：两句各出一次", both);
    ok(fv.legacyQuoteHintLinesZh({ canViewInternal: false, canEdit: false, hintReason: "unconfirmed" }).length === 1, "暂时无法确认：两句相同，只出一次");
    ok(JSON.stringify(fv.legacyQuoteHintLinesZh({ canViewInternal: true, canEdit: false })) === JSON.stringify([{ kind: "edit", text: S.edit }]) && fv.legacyQuoteHintLinesZh({ canViewInternal: true, canEdit: true }).length === 0, "能看不能编辑：只出不能编辑那句；都能：不出");
  });

  await section("[一键投标方案完成通知的摘要（按实际完成的步骤拼）]", async () => {
    const fv = await import("@/lib/quote/finance-view");
    const four = [{ label: "文档摘要", costHiddenSkipped: false }, { label: "情报分析", costHiddenSkipped: false }, { label: "报价草稿", costHiddenSkipped: false }, { label: "邮件草稿", costHiddenSkipped: false }];
    ok(fv.bidPackageDoneSummaryZh(four) === "文档摘要、情报分析、报价草稿和邮件草稿已全部完成，可前往 AI 工作台查看", "四步都做了：与改动前那句逐字相同", fv.bidPackageDoneSummaryZh(four));
    const skipQuote = four.map((x) => (x.label === "报价草稿" ? { ...x, costHiddenSkipped: true } : x));
    ok(fv.bidPackageDoneSummaryZh(skipQuote) === "文档摘要、情报分析和邮件草稿已完成；报价草稿因看不到成本已跳过，可前往 AI 工作台查看" && !fv.bidPackageDoneSummaryZh(skipQuote).includes("全部"), "报价那步因看不到成本跳过：做了的列出来、跳过的单独说，不写「已全部完成」", fv.bidPackageDoneSummaryZh(skipQuote));
    ok(fv.bidPackageDoneSummaryZh([{ label: "报价草稿", costHiddenSkipped: true }, { label: "邮件草稿", costHiddenSkipped: false }]) === "邮件草稿已完成；报价草稿因看不到成本已跳过，可前往 AI 工作台查看" && fv.bidPackageDoneSummaryZh([{ label: "报价草稿", costHiddenSkipped: true }]) === "报价草稿因看不到成本已跳过，可前往 AI 工作台查看" && fv.bidPackageDoneSummaryZh([{ label: "情报分析", costHiddenSkipped: false }, { label: "文档摘要", costHiddenSkipped: false }]) === "情报分析和文档摘要已全部完成，可前往 AI 工作台查看", "两步、只有跳过的一步、两步都做了：按顺序拼（确定性，不调模型）");
    ok(fv.isCostHiddenSkipOutput({ skipped: true, costHidden: true }) && !fv.isCostHiddenSkipOutput({ skipped: true }) && !fv.isCostHiddenSkipOutput({ draft: {} }) && !fv.isCostHiddenSkipOutput(null) && !fv.isCostHiddenSkipOutput("x") && !fv.isCostHiddenSkipOutput([{ skipped: true, costHidden: true }]), "只有报价技能起草跳过时的输出（skipped 与 costHidden 都为真）算看不到成本跳过");
  });

  await section("[判定：八种身份、出错兜底、没有组织、没有真人负责人]", async () => {
    const { resolveLegacyQuoteCaps } = await import("@/lib/quote/legacy-access");
    const user = (id: string, role = "user") => ({ id, email: `${id}@x.test`, name: id, nickname: null, avatar: null, role, status: "active", canEditCustomers: true });
    const project = (o: Rec = {}) => ({ id: "p1", orgId: "org1", ownerId: "owner", ...o }) as never;
    const keys: Record<string, { manage: boolean; read: boolean }> = { acc: { manage: false, read: true }, boss: { manage: true, read: true } };
    const calls: string[] = [];
    const resolve = async (u: { id: string; role: string }, orgId: string, ownerId: string | null) => {
      calls.push(u.id);
      const k = keys[u.id] ?? { manage: false, read: false };
      const privileged = u.role === "super_admin" || k.manage || (!!ownerId && ownerId === u.id);
      return { privileged, canReadAll: privileged || k.read };
    };
    const deps = { resolve: resolve as never, ownerAssigned: async () => true };
    const cases: Array<[string, string, string | null, string, boolean, boolean]> = [
      ["只读成员", "viewer", "viewer", "user", false, false],
      ["不是负责人的项目管理员", "padmin", "project_admin", "user", false, false],
      ["operator", "oper", "operator", "user", false, false],
      ["组织管理员（不是成员）", "admin", null, "user", false, false],
      ["bids（只在分配范围）", "bids", "operator", "user", false, false],
      ["accounting + viewer", "acc", "viewer", "user", true, false],
      ["accounting + operator（带成本写权限）", "acc", "operator", "user", true, true],
      ["accounting + project_admin（带成本写权限）", "acc", "project_admin", "user", true, true],
      ["项目负责人", "owner", "project_admin", "user", true, true],
      ["平台超级管理员", "super", "project_admin", "super_admin", true, true],
    ];
    for (const [label, uid, role, prole, view, edit] of cases) {
      const c = await resolveLegacyQuoteCaps({ user: user(uid, prole), project: project(), projectRole: role } as never, deps);
      ok(c.canViewInternal === view && c.canEdit === edit && !("hintReason" in c), `${label}：canViewInternal=${view}、canEdit=${edit}`, c);
    }
    const throwing = async () => { throw new Error("authorize down"); };
    // 兜底会记一条 console.error：只在被测调用期间静音，ok() 的失败行照常打出来
    const quiet = async <T,>(fn: () => Promise<T>): Promise<T> => {
      const prevErr = console.error;
      console.error = () => undefined;
      try { return await fn(); } finally { console.error = prevErr; }
    };
    const thr = { resolve: throwing as never, ownerAssigned: async () => true };
    const o = await quiet(() => resolveLegacyQuoteCaps({ user: user("owner"), project: project(), projectRole: "project_admin" } as never, thr));
    const s = await quiet(() => resolveLegacyQuoteCaps({ user: user("super", "super_admin"), project: project(), projectRole: null } as never, thr));
    const a = await quiet(() => resolveLegacyQuoteCaps({ user: user("acc"), project: project(), projectRole: "viewer" } as never, thr));
    const v = await quiet(() => resolveLegacyQuoteCaps({ user: user("viewer"), project: project(), projectRole: "viewer" } as never, thr));
    ok(o.canViewInternal && o.canEdit && s.canViewInternal && s.canEdit, "授权查询出错：负责人与平台超级管理员仍能看、能编辑", { o, s });
    ok(!a.canViewInternal && !a.canEdit && a.hintReason === "unconfirmed" && !v.canViewInternal && v.hintReason === "unconfirmed", "授权查询出错：持财务键的人与只读成员都不能，带 hintReason: unconfirmed", { a, v });
    calls.length = 0;
    const noOrgOwner = await resolveLegacyQuoteCaps({ user: user("owner"), project: project({ orgId: null }), projectRole: null } as never, deps);
    const noOrgAcc = await resolveLegacyQuoteCaps({ user: user("acc"), project: project({ orgId: null }), projectRole: "viewer" } as never, deps);
    const noOrgSuper = await resolveLegacyQuoteCaps({ user: user("super", "super_admin"), project: project({ orgId: null }), projectRole: null } as never, deps);
    ok(noOrgOwner.canEdit && noOrgSuper.canViewInternal && noOrgSuper.canEdit && !noOrgAcc.canViewInternal && calls.length === 0, "项目没有组织：只剩负责人与平台超级管理员（两者都能看能编辑），不调用授权查询", { noOrgOwner, noOrgSuper, noOrgAcc, calls });
    const sys = await resolveLegacyQuoteCaps({ user: user("viewer"), project: project({ ownerId: "system" }), projectRole: "viewer" } as never, { resolve: resolve as never, ownerAssigned: async () => false });
    ok(sys.hintReason === "no_owner" && !sys.canEdit, "负责人是导入用的系统账号：hintReason = no_owner", sys);
  });

  await section("[列表行与详情白名单]", async () => {
    const fv = await import("@/lib/quote/finance-view");
    const row = { id: "q1", templateType: "export_standard", version: 1, status: "draft", title: "T", currency: "CAD", totalAmount: "119175", profitMargin: "23.45", aiGenerated: false, createdAt: "c", updatedAt: "u", _count: { lineItems: 1 } };
    ok(JSON.stringify(fv.legacyQuoteListRow(row, true)) === JSON.stringify(row), "有财务查看权：列表行与输入逐字段相同");
    const hid = fv.legacyQuoteListRow(row, false) as Rec;
    ok(hid.profitMargin === null && JSON.stringify({ ...hid, profitMargin: row.profitMargin }) === JSON.stringify(row), "没有：只把 profitMargin 置 null，其它字段照旧", hid);
    const bodyV = fv.legacyQuoteListBody([row], { canViewInternal: true, canEdit: true }) as Rec;
    const bodyH = fv.legacyQuoteListBody([row], { canViewInternal: false, canEdit: false, hintReason: "no_owner" }) as Rec;
    ok(JSON.stringify(Object.keys(bodyV)) === JSON.stringify(["quotes", "capabilities"]) && JSON.stringify(bodyV.capabilities) === JSON.stringify({ canViewInternal: true, canEdit: true }), "列表响应：quotes + capabilities（能看的人不带 costHidden / hintReason）", bodyV);
    ok(bodyH.costHidden === true && JSON.stringify(bodyH.capabilities) === JSON.stringify({ canViewInternal: false, canEdit: false, hintReason: "no_owner" }), "看不到：带 costHidden 与 hintReason", bodyH);

    const v = fv.legacyQuoteDetailView(FULL_ROW, { canViewInternal: true, canEdit: true }) as Rec;
    ok(HEADER_FIELDS.every((k) => JSON.stringify(v[k]) === JSON.stringify(FULL_ROW[k])) && Object.keys(v).sort().join() === [...HEADER_FIELDS, "lineItems", "capabilities"].sort().join(), "有财务查看权：详情 = 白名单字段，与输入逐字段相同，另加 capabilities", Object.keys(v));
    const vl = (v.lineItems as Rec[])[0];
    ok(LINE_FIELDS.every((k) => JSON.stringify(vl[k]) === JSON.stringify((FULL_ROW.lineItems as Rec[])[0][k])) && Object.keys(vl).sort().join() === [...LINE_FIELDS].sort().join(), "行项：白名单字段逐字段相同，没有 sourceJson / section / optional 等", Object.keys(vl));
    ok(ENGINE_KEYS.every((k) => !(k in v)) && !JSON.stringify(v).includes("87654.32") && !JSON.stringify(v).includes("27.13"), "详情白名单不含任何报价引擎字段（估算成本、定价比例、快照、抬头、条款）");
    const hv = fv.legacyQuoteDetailView(FULL_ROW, { canViewInternal: false, canEdit: false }) as Rec;
    ok(["internalCost", "profitMargin", "internalNotes", "aiDraftJson", "aiReviewJson"].every((k) => k in hv && hv[k] === null) && (hv.lineItems as Rec[]).every((l) => "costPrice" in l && l.costPrice === null) && hv.costHidden === true, "没有财务查看权：内部成本、利润率、内部备注、AI 草稿与审查原文、每行成本价逐个为 null，带 costHidden", hv);
    ok(["title", "totalAmount", "subtotal", "tradeTerms", "status", "version"].every((k) => hv[k] === FULL_ROW[k]) && (hv.lineItems as Rec[])[0].unitPrice === "18" && !["17.31", "91234.56", "23.45", "LQ47"].some((t) => JSON.stringify(hv).includes(t)), "其余字段照旧；整个详情里搜不到成本价、内部成本、利润率、内部备注");
    ok(fv.isEngineQuote({ orgId: "org1" }) && !fv.isEngineQuote({ orgId: null }), "所属组织不为空 = 报价引擎的报价");
    const e403 = fv.legacyQuoteLoadError(403, { error: "无权查看该项目" });
    const e409 = fv.legacyQuoteLoadError(409, { error: S.engine, href: "/projects/p1/quote-engine/q1" });
    const e500 = fv.legacyQuoteLoadError(500, null);
    const e0 = fv.legacyQuoteLoadError(0, null);
    ok(e0.message === `打不开这个报价单：${S.network}` && !/[A-Za-z]{4,}/.test(e0.message), "网络断：「打不开这个报价单：网络连不上……」，不直出英文", e0);
    ok(e403.message === "打不开这个报价单：无权查看该项目" && !e403.href && e409.message === S.engine && e409.href === "/projects/p1/quote-engine/q1" && e409.engineQuote === true && e500.message === "打不开这个报价单：请求失败（500）", "读取失败：前缀 + 接口给的原因；409 直接写那句（不重复「打不开」）、带报价页地址", [e403, e409, e500]);
  });

  await section("[规则检查]", async () => {
    const { runQuoteChecks } = await import("@/lib/quote/rules");
    const H = { title: "T", templateType: "export_standard" as const, currency: "CAD", tradeTerms: "FOB", paymentTerms: "T/T 30/70", deliveryDays: 21, validUntil: "2027-02-01", moq: 50, originCountry: "China", internalNotes: "" };
    const line = (o: Rec) => ({ sortOrder: 0, category: "product" as const, itemName: "A", specification: "", unit: "pc", quantity: 100, unitPrice: 18, totalPrice: 1800, remarks: "", costPrice: 17.31, isInternal: false, ...o });
    const cases: Array<[string, typeof H, unknown[], string]> = [
      ["low", H, [line({})], "430c9dd89356ffa9"],
      ["warn", H, [line({ costPrice: 16.5 })], "a1f09eb154b8c792"],
      ["high", H, [line({ costPrice: 5 })], "9b9f5c19d5718a31"],
      ["ok", H, [line({ costPrice: 14 })], "af53adfc78fa6e5b"],
      ["gov", { ...H, templateType: "gov_procurement" as never }, [line({ quantity: null })], "1b00e10f093d1829"],
      ["empty", { ...H, tradeTerms: "", originCountry: "" }, [], "3e56a6ddc54ff271"],
    ];
    const MARGIN_IDS = ["low_margin", "margin_warning", "high_margin"];
    for (const [label, hdr, lines, hash] of cases) {
      const def = runQuoteChecks(hdr, lines as never);
      ok(sha(JSON.stringify(def)) === hash, `${label}：默认调用与改动前 JSON.stringify 相同`, sha(JSON.stringify(def)));
      const hidden = runQuoteChecks(hdr, lines as never, undefined, { costHidden: true });
      ok(!hidden.some((c) => MARGIN_IDS.includes(c.id)) && JSON.stringify(hidden) === JSON.stringify(def.filter((c) => !MARGIN_IDS.includes(c.id))) && !JSON.stringify(hidden).includes("利润率"), `${label}：「看不到成本」时没有利润率检查项，其余与默认相同`, hidden.map((c) => c.id));
    }
  });

  await section("[Excel 两种内容]", async () => {
    const { buildQuoteExcelContent } = await import("@/lib/quote/export-excel");
    const header = { title: "T", templateType: "export_standard" as const, currency: "CAD", tradeTerms: "FOB", paymentTerms: "T/T", deliveryDays: 21, validUntil: "2027-02-01", moq: 50, originCountry: "China", internalNotes: "" };
    const lines = [{ sortOrder: 0, category: "product" as const, itemName: "A", specification: "s", unit: "pc", quantity: 100, unitPrice: 18, totalPrice: 1800, remarks: "r", costPrice: 17.31, isInternal: false }];
    const totals = { subtotal: 1800, internalCost: 1731, totalAmount: 1800, profitMargin: 3.83, lineCount: 1 };
    const base = { header, lines, totals, projectName: "Fixture", quoteVersion: 2 };
    const vis = buildQuoteExcelContent({ ...base, costVisible: true });
    const hid = buildQuoteExcelContent({ ...base, costVisible: false });
    const label = (rows: unknown[][]) => rows.map((r) => r[0]);
    ok(vis.infoRows[0][0] === S.internalSheet && label(vis.infoRows).includes("内部成本") && label(vis.infoRows).includes("利润率") && JSON.stringify(vis.lineRows[0]) === JSON.stringify([S.internalSheet]) && vis.lineRows[1].includes("成本价（内部）") && vis.lineRows[2].includes(17.31), "能看成本：两张表的首行都是内部成本表那句（不要发给客户），有内部成本、利润率两行与成本价一列", vis);
    ok(vis.filename === "T_v2_内部成本表.xlsx" && hid.filename === "T_v2.xlsx", "内部成本表的文件名末尾带「_内部成本表」；不含成本的照旧", [vis.filename, hid.filename]);
    ok(hid.infoRows[0][0] === "报价单信息" && !label(hid.infoRows).includes("内部成本") && !label(hid.infoRows).includes("利润率") && !hid.lineRows[0].includes("成本价（内部）") && !JSON.stringify(hid).includes("17.31") && !JSON.stringify(hid).includes("1731") && !JSON.stringify(hid).includes("3.83"), "看不到成本：首行「报价单信息」，没有内部成本、利润率与成本价", hid);
    const visRest = vis.infoRows.slice(1).filter((r) => r[0] !== "内部成本" && r[0] !== "利润率");
    ok(JSON.stringify(visRest) === JSON.stringify(hid.infoRows.slice(1)) && JSON.stringify(vis.lineRows.slice(1).map((r) => r.slice(0, 9))) === JSON.stringify(hid.lineRows) && vis.lineRows[1].length === 10, "其余单元格两者相同（内部版只多那三样与两行提示）");
    const src = code("src/lib/quote/export-excel.ts");
    ok(/costVisible: boolean/.test(src) && !/costVisible\?:/.test(src), "导出参数里能不能看成本是必填（漏传编译不过）");
  });

  await section("[编辑器四种状态与各组件]", async () => {
    const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
    const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as never;
    const render = (el: React.ReactElement) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router }, el));
    const prevErr = console.error;
    console.error = (...a: unknown[]) => { if (!String(a[0]).includes("non-boolean attribute")) prevErr(...a); };
    try {
      const ed = await import("@/components/quote/quote-editor");
      const detail = (caps: Rec, hidden: boolean) => ({ ...FULL_ROW, ...(hidden ? { internalCost: null, profitMargin: null, internalNotes: null, aiDraftJson: null, aiReviewJson: null, costHidden: true, lineItems: (FULL_ROW.lineItems as Rec[]).map((l) => ({ ...l, costPrice: null })) } : {}), capabilities: caps });
      const noBoth = render(h(ed.QuoteEditorView, { projectId: "p1", projectName: "P", quoteId: "q1", detail: detail({ canViewInternal: false, canEdit: false }, true) as never }));
      const noHints = (html: string) => html.split(S.costHidden).join("").split(S.edit).join("");
      ok(noBoth.includes(S.costHidden) && noBoth.includes(S.edit) && !noHints(noBoth).includes("成本价") && !noHints(noBoth).includes("内部成本") && !noHints(noBoth).includes("利润率") && !noBoth.includes("保存草稿") && !noBoth.includes("确认报价"), "看不到且不能编辑：两句话；没有成本价一栏、内部成本、利润率、保存与确认", noBoth.slice(0, 600));
      ok(!noBoth.includes("AI 草稿生成") && !noBoth.includes("AI 深度审查") && !noBoth.includes("一键生成完整报价") && !noBoth.includes("添加行") && /<input[^>]*disabled/.test(noBoth) && !/<input(?![^>]*disabled)[^>]*>/.test(noBoth), "不能编辑：没有 AI 起草、AI 审查、AI 自动流、添加行；输入框全是只读");
      ok(/导出/.test(noBoth), "仍有「导出」按钮（导出菜单的文字见下面 QuoteExportMenu）");
      const viewOnly = render(h(ed.QuoteEditorView, { projectId: "p1", projectName: "P", quoteId: "q1", detail: detail({ canViewInternal: true, canEdit: false }, false) as never }));
      ok(viewOnly.includes("内部成本") && viewOnly.includes("成本价") && viewOnly.includes(S.edit) && !viewOnly.includes(S.costHidden) && !viewOnly.includes("保存草稿") && !viewOnly.includes("AI 草稿生成") && !viewOnly.includes("一键生成完整报价"), "能看不能编辑：有成本，只有不能编辑那句，没有保存、AI 起草与 AI 自动流", viewOnly.slice(0, 600));
      ok(viewOnly.includes("AI 深度审查"), "能看不能编辑：「AI 深度审查」照样有（与接口一致：AI 审查只看财务查看权，D6）");
      const full = render(h(ed.QuoteEditorView, { projectId: "p1", projectName: "P", quoteId: "q1", detail: detail({ canViewInternal: true, canEdit: true }, false) as never }));
      ok(full.includes("保存草稿") && full.includes("确认报价") && full.includes("成本价") && full.includes("利润率") && full.includes("AI 深度审查") && !full.includes(S.edit) && !full.includes(S.costHidden), "能看能编辑：与改动前一样有保存、确认、成本价、利润率、AI 审查，不出两句话");
      const missingCaps = render(h(ed.QuoteEditorView, { projectId: "p1", projectName: "P", quoteId: "q1", detail: { ...FULL_ROW } as never }));
      ok(!missingCaps.includes("保存草稿") && !noHints(missingCaps).includes("内部成本") && missingCaps.includes(S.costHidden), "接口没带 capabilities 时按看不到、不能编辑处理（不放开）");
      const confHidden = render(h(ed.QuoteEditorView, { projectId: "p1", projectName: "P", quoteId: "q1", detail: { ...detail({ canViewInternal: false, canEdit: false }, true), status: "confirmed" } as never }));
      const { CONFIRMED_EXPORT_HINT_ZH, CONFIRMED_EXPORT_HINT_COST_ZH } = await import("@/components/quote/quote-top-summary");
      ok(confHidden.includes(CONFIRMED_EXPORT_HINT_ZH) && !confHidden.includes(CONFIRMED_EXPORT_HINT_COST_ZH) && !confHidden.includes("AI 深度审查") && !noHints(confHidden).includes("利润率") && !noHints(confHidden).includes("内部成本"), "已确认 + 看不到成本：顶部写「可导出客户报价单（PDF）、Excel」，没有 AI 审查、利润率与内部成本", confHidden.slice(0, 600));
      ok(CONFIRMED_EXPORT_HINT_COST_ZH === "可导出客户报价单（PDF）、内部成本表（Excel）" && CONFIRMED_EXPORT_HINT_ZH === "可导出客户报价单（PDF）、Excel", "顶部摘要的导出说法与导出菜单同名", [CONFIRMED_EXPORT_HINT_COST_ZH, CONFIRMED_EXPORT_HINT_ZH]);
      const f403 = render(h(ed.QuoteLoadFailed, { message: "打不开这个报价单：无权查看该项目" }));
      ok(f403.includes("打不开这个报价单：无权查看该项目") && !f403.includes("<input") && !f403.includes("用专业模式打开") && f403.includes("rgba(166,61,61"), "403：红底只写「打不开这个报价单：无权查看该项目」，没有空白表单", f403);
      const f409 = render(h(ed.QuoteLoadFailed, { message: S.engine, href: "/projects/p1/quote-engine/q1", engineQuote: true }));
      ok(f409.includes(S.engine) && !f409.includes("打不开这个报价单") && f409.includes("href=\"/projects/p1/quote-engine/q1\"") && f409.includes("用专业模式打开") && !f409.includes("rgba(166,61,61") && !f409.includes("<input"), "409：中性底色写那句（不重复「打不开」），给「用专业模式打开」，没有空白表单", f409);
      // 读取状态 → 渲染（P5）：失败分支渲染读取失败，不渲染表单；读取中只转圈
      const st403 = ed.quoteEditorLoadState(false, 403, { error: "无权查看该项目" });
      const st409 = ed.quoteEditorLoadState(false, 409, { error: S.engine, href: "/projects/p1/quote-engine/q1" });
      const st0 = ed.quoteEditorLoadState(false, 0, null);
      const bFail = render(h(ed.QuoteEditorBody, { state: st403, projectId: "p1", projectName: "P", quoteId: "q1" } as never));
      const b409 = render(h(ed.QuoteEditorBody, { state: st409, projectId: "p1", projectName: "P", quoteId: "q1" } as never));
      const b0 = render(h(ed.QuoteEditorBody, { state: st0, projectId: "p1", projectName: "P", quoteId: "q1" } as never));
      const bLoading = render(h(ed.QuoteEditorBody, { state: { kind: "loading" }, projectId: "p1", projectName: "P", quoteId: "q1" } as never));
      const bOk = render(h(ed.QuoteEditorBody, { state: ed.quoteEditorLoadState(true, 200, detail({ canViewInternal: true, canEdit: true }, false)), projectId: "p1", projectName: "P", quoteId: "q1" } as never));
      ok(bFail.includes("打不开这个报价单：无权查看该项目") && !bFail.includes("<input") && b409.includes("用专业模式打开") && !b409.includes("<input") && b0.includes(S.network) && !/Failed to fetch|TypeError/.test(b0) && bLoading.includes("animate-spin") && !bLoading.includes("<input") && bOk.includes("保存草稿"), "编辑器按读取状态渲染：403 / 409 / 网络断写原因、不出空白表单；读取中只转圈；读到了才出编辑器");

      const { QuoteSummaryBar, QuoteExportMenu } = await import("@/components/quote/quote-summary-bar");
      const totals = { subtotal: 1800, internalCost: 1731, totalAmount: 1800, profitMargin: 3.83, lineCount: 1 };
      const sbH = render(h(QuoteSummaryBar, { totals, currency: "CAD", status: "draft", showCost: false } as never));
      const sbV = render(h(QuoteSummaryBar, { totals, currency: "CAD", status: "draft", showCost: true } as never));
      ok(sbH.includes("报价总额") && !sbH.includes("内部成本") && !sbH.includes("利润率") && !sbH.includes("1,731") && !sbH.includes("3.83"), "合计条看不到成本：只有报价总额", sbH);
      ok(sbV.includes("内部成本") && sbV.includes("1,731.00") && sbV.includes("3.83%"), "合计条能看：内部成本与利润率照旧");
      const noop = () => undefined;
      const menuV = render(h(QuoteExportMenu, { showCost: true, onExportPdf: noop, onExportExcel: noop }));
      const menuH = render(h(QuoteExportMenu, { showCost: false, onExportPdf: noop, onExportExcel: noop }));
      const btnText = (html: string) => [...html.matchAll(/<\/svg>([^<]+)<\/button>/g)].map((m) => m[1]);
      ok(JSON.stringify(btnText(menuV)) === JSON.stringify(["导出客户报价单（PDF）", "导出内部成本表（Excel）"]) && JSON.stringify(btnText(menuH)) === JSON.stringify(["导出客户报价单（PDF）", "导出 Excel"]), "导出菜单（展开）：能看成本时「导出客户报价单（PDF）」「导出内部成本表（Excel）」；看不到时「导出客户报价单（PDF）」「导出 Excel」", [btnText(menuV), btnText(menuH)]);
      const sbSrc = code("src/components/quote/quote-summary-bar.tsx");
      ok(/<QuoteExportMenu[\s\S]{0,40}showCost=\{showCost\}/.test(sbSrc), "合计条把能不能看成本原样交给导出菜单");

      const { QuoteLineTable } = await import("@/components/quote/quote-line-table");
      const lt = [{ sortOrder: 0, category: "product", itemName: "A", specification: "", unit: "", quantity: 1, unitPrice: 2, totalPrice: 2, remarks: "", costPrice: 1.5, isInternal: false }];
      const ltH = render(h(QuoteLineTable, { lines: lt, onChange: () => undefined, disabled: true, showCost: false } as never));
      const ltV = render(h(QuoteLineTable, { lines: lt, onChange: () => undefined, disabled: false, showCost: true } as never));
      ok(!ltH.includes("成本价") && !ltH.includes("value=\"1.5\"") && ltV.includes("成本价") && ltV.includes("value=\"1.5\""), "行项表：看不到成本时没有成本价一栏", { ltH: ltH.slice(0, 300) });
      const ltEmptyRo = render(h(QuoteLineTable, { lines: [], onChange: () => undefined, disabled: true, showCost: false } as never));
      const ltEmptyEd = render(h(QuoteLineTable, { lines: [], onChange: () => undefined, disabled: false, showCost: true } as never));
      ok(ltEmptyRo.includes("暂无行项目") && !ltEmptyRo.includes("可手动添加") && !ltEmptyRo.includes("AI 生成") && ltEmptyEd.includes("可手动添加或使用右侧 AI 生成草稿"), "行项表空的时候：只读不提「可手动添加 / AI 生成」，能编辑照旧");

      const { QuoteTopSummary } = await import("@/components/quote/quote-top-summary");
      const tsH = render(h(QuoteTopSummary, { templateType: "export_standard", checks: [], profitMargin: null, status: "confirmed", lineCount: 1, showCost: false, canEdit: false } as never));
      ok(!tsH.includes("利润率") && !tsH.includes("内部") && tsH.includes(CONFIRMED_EXPORT_HINT_ZH), "顶部摘要看不到成本：不显示利润率、不提内部成本表", tsH);
      const urgent = [{ id: "total_mismatch", severity: "urgent", field: "totalAmount", message: "x" }];
      const tsU = render(h(QuoteTopSummary, { templateType: "export_standard", checks: urgent, profitMargin: null, status: "draft", lineCount: 1, showCost: false, canEdit: false } as never));
      ok(!tsU.includes("h-3 w-px"), "顶部摘要有高风险、看不到利润率：不留孤立的分隔线", tsU);
      const tsEmpty = render(h(QuoteTopSummary, { templateType: "export_standard", checks: [], profitMargin: null, status: "draft", lineCount: 0, showCost: false, canEdit: false } as never));
      ok(!tsEmpty.includes("AI 生成") && tsEmpty.includes("还没有行项目"), "顶部摘要空报价单、不能编辑：不提示「可使用 AI 生成报价草稿」");

      const { QuoteAiPanel } = await import("@/components/quote/quote-ai-panel");
      const header = { title: "T", templateType: "export_standard", currency: "CAD", tradeTerms: "", paymentTerms: "", deliveryDays: null, validUntil: "", moq: null, originCountry: "", internalNotes: "" };
      const panel = (o: Rec) => render(h(QuoteAiPanel, { projectId: "p1", quoteId: "q1", header, lines: lt, checks: [], onTemplateChange: noop, onApplyCheckAction: noop, onApplyDraft: noop, status: "draft", canEdit: true, showCost: true, ...o } as never));
      const apNo = panel({ lines: [], canEdit: false, showCost: false });
      ok(!apNo.includes("一键生成完整报价") && !apNo.includes("AI 草稿生成") && !apNo.includes("AI 深度审查"), "AI 面板看不到也不能编辑：没有 AI 自动流、AI 起草、AI 审查", apNo.slice(0, 400));
      const apView = panel({ lines: [], canEdit: false, showCost: true });
      ok(!apView.includes("一键生成完整报价") && !apView.includes("AI 草稿生成") && apView.includes("AI 深度审查"), "AI 面板能看不能编辑：有 AI 审查，没有 AI 起草与 AI 自动流");
      const apEdit = panel({ lines: [] });
      ok(apEdit.includes("一键生成完整报价") && apEdit.includes("AI 草稿生成") && apEdit.includes("AI 深度审查"), "AI 面板能编辑：与改动前一样");
      const expH = panel({ status: "confirmed", showCost: false, initialSection: "export" });
      const expV = panel({ status: "confirmed", showCost: true, initialSection: "export" });
      ok(expH.includes("输出版本") && expH.includes("客户报价单") && !expH.includes("内部成本表") && expV.includes("内部成本表"), "AI 面板「输出版本」展开：看不到成本时没有「内部成本表」，能看时有", { expH: expH.slice(-500) });

      const sec = await import("@/components/quote/project-quote-section");
      const q = { id: "q1", templateType: "export_standard", version: 1, status: "draft", title: "T", currency: "CAD", totalAmount: "1800", profitMargin: null, aiGenerated: false, createdAt: "c", updatedAt: "u", _count: { lineItems: 1 } };
      const view = (o: Rec) => render(h(sec.ProjectQuoteSectionView, { quotes: [q], capabilities: { canViewInternal: false, canEdit: false }, loading: false, creating: false, onCreate: noop, onOpen: noop, ...o } as never));
      const sNo = view({});
      const sYes = view({ capabilities: { canViewInternal: true, canEdit: true } });
      const sNoOwner = view({ quotes: [], capabilities: { canViewInternal: false, canEdit: false, hintReason: "no_owner" } });
      ok(!sNo.includes("新建报价") && sNo.includes(S.edit) && sNo.includes("CAD 1,800.00") && sYes.includes("新建报价") && !sYes.includes(S.edit), "报价管理区块：不能编辑时不出「新建报价」、写那句；列表照旧显示总额", { sNo: sNo.slice(0, 400) });
      ok(sNoOwner.includes("这个项目还没有指定负责人") && !sNoOwner.includes("新建报价") && !sNoOwner.includes("创建报价单"), "报价管理区块：没有真人负责人时换句，空列表不再引人去创建", sNoOwner);
      const sFail = view({ quotes: [], capabilities: null, loadFailed: true });
      const sCreateErr = view({ capabilities: { canViewInternal: true, canEdit: true }, createError: S.write });
      ok(sFail.includes(S.listFailed) && !sFail.includes("暂无报价单") && !sFail.includes("新建报价") && sCreateErr.includes(S.write), "报价管理区块：读取失败写「报价单列表没读出来，请刷新。」（不当成暂无报价单）；新建没成功写接口给的原因");

      const audit = await import("@/components/admin/audit-log-detail-data");
      const paths = ["beforeData.sourceCost", "afterData.lines[0].costPrice"];
      const dBefore = render(h(audit.AuditLogDataList, { title: "变更前", data: { sourceCost: null, sourceSellingPrice: 114881.15 }, rootPath: "beforeData", redactedPaths: paths, tone: "before" }));
      const dAfter = render(h(audit.AuditLogDataList, { title: "变更后", data: { lines: [{ costPrice: null }], version: 2 }, rootPath: "afterData", redactedPaths: paths, tone: "after" }));
      ok(dBefore.includes("sourceCost（已隐藏）") && dBefore.includes("sourceSellingPrice<") && dAfter.includes("lines（部分已隐藏）") && dAfter.includes("version<"), "审计详情：被藏的键旁标「（已隐藏）」，下面有被藏的值标「（部分已隐藏）」，其余照旧", { dBefore, dAfter });
      const arrPaths = ["afterData[0].landedCad", "afterData[2]"];
      const dArr = render(h(audit.AuditLogDataList, { title: "变更后", data: [{ landedCad: null, itemId: "it1" }, { itemId: "it2" }, null], rootPath: "afterData", redactedPaths: arrPaths, tone: "after" }));
      ok(dArr.includes("0（部分已隐藏）") && dArr.includes("2（已隐藏）") && !dArr.includes("1（") && audit.auditKeyHiddenState("afterData", "0", arrPaths, true) === "partly" && audit.auditKeyHiddenState("afterData", "0", arrPaths) === null, "整条是数组时（路径 afterData[0]…）：下标旁同样标「（部分已隐藏）」「（已隐藏）」", dArr);
      const noteOn = render(h(audit.AuditCostHiddenNote, { costHidden: true, hint: "暂时无法确认你的查看权限，请稍后刷新。" }));
      const noteDefault = render(h(audit.AuditCostHiddenNote, { costHidden: true }));
      const noteOff = render(h(audit.AuditCostHiddenNote, { costHidden: false, hint: "x" }));
      ok(noteOn.includes("暂时无法确认你的查看权限") && noteDefault.includes("这条记录里的成本和毛利只给项目负责人") && noteOff === "", "审计详情那句：按接口给的原因换句；没有被藏的不出", { noteOn, noteDefault, noteOff });
    } finally { console.error = prevErr; }
  });

  await section("[接线源码断言]", async () => {
    const list = code("src/app/api/projects/[id]/quotes/route.ts");
    ok(/orgId: null/.test(list) && /legacyQuoteListBody\(/.test(list) && /resolveLegacyQuoteCaps\(access\)/.test(list) && /legacyQuoteWriteForbiddenZh\(/.test(list), "列表只取 orgId 为空的旧报价单、按能力裁剪；新建要能编辑");
    const one = code("src/app/api/projects/[id]/quotes/[quoteId]/route.ts");
    ok((one.match(/isEngineQuote\(/g) ?? []).length === 3 && /isInternal: false/.test(one) && !/item\.isInternal/.test(one) && (one.match(/legacyQuoteDetailView\(/g) ?? []).length === 2, "详情 / 修改 / 删除都先判报价引擎的报价；修改时每行一律存非内部行；详情与修改返回都走白名单");
    const rv = code("src/app/api/projects/[id]/quotes/[quoteId]/ai/review/route.ts");
    ok(/isEngineQuote\(/.test(rv) && /caps\.canViewInternal/.test(rv) && rv.indexOf("caps.canViewInternal") < rv.indexOf("createCompletion("), "AI 审查：先判引擎报价与财务查看权，再调模型");
    const gd = code("src/app/api/projects/[id]/quotes/ai/generate-draft/route.ts");
    ok(/caps\.canEdit/.test(gd) && gd.indexOf("caps.canEdit") < gd.indexOf("request.json()"), "AI 起草：先判能不能编辑，再读请求体");
    const sv = code("src/app/api/projects/[id]/quotes/save-ai-draft/route.ts");
    ok(/caps\.canEdit/.test(sv) && sv.indexOf("caps.canEdit") < sv.indexOf("request.json()"), "保存 AI 草稿：先判能不能编辑，再读请求体");
    const ed = code("src/components/quote/quote-editor.tsx");
    ok(/costHidden: !costVisible/.test(ed) && /quoteEditorLoadState\(/.test(ed) && !/if \(!res\.ok\) return;/.test(ed), "编辑器：规则检查按「看不到成本」跑、读取失败写原因（不再静默留空白表单）");
    // Excel 导出的接线（精确匹配：不被 showCost={costVisible} 一类别处的写法蒙过；兜底的是上面 Excel 两种内容的纯函数测试）
    ok(/fn\(\{ header, lines, totals, projectName, quoteVersion: version, costVisible \}\)/.test(ed) && !/costVisible:\s*(true|false)/.test(ed), "编辑器导出 Excel 时把能不能看成本原样传下去（没有写死 true / false）");
    ok(/setSaveError\(legacyQuoteSaveErrorZh\(res\.status/.test(ed) && /setSaveError\(legacyQuoteSaveErrorZh\(0, null\)\)/.test(ed) && !/setLines\(\[\]\)|setHeader\(DEFAULT_HEADER\)/.test(ed), "编辑器保存 / 确认没成功：写接口给的原因（网络断另一句），不清空表单");
    const ap = code("src/components/quote/quote-ai-panel.tsx");
    ok(/setAiDraftError\(legacyQuoteActionErrorZh\(res\.status/.test(ap) && /setAiReviewError\(legacyQuoteActionErrorZh\(res\.status/.test(ap), "AI 面板：起草 / 审查没成功时写接口给的原因（不再静默）");
    const qs = code("src/components/quote/project-quote-section.tsx");
    ok(/setCreateError\(legacyQuoteActionErrorZh\(res\.status/.test(qs) && /setLoadFailed\(true\)/.test(qs), "报价管理区块：新建没成功写原因；列表读取失败单独标出");
    const drawer = code("src/components/project-detail/version-history-drawer.tsx");
    ok(drawer.includes("旧版报价单") && drawer.includes("新版报价在报价区查看") && !drawer.includes("报价版本"), "版本历史抽屉：标题「旧版报价单」，空的时候写新版报价在报价区查看");
    const skill = code("src/lib/agent/skills/quote.ts");
    ok(/resolveLegacyQuoteCapsForUser\(ctx\.userId, ctx\.projectId\)/.test(skill) && /projectId: ctx\.projectId/.test(skill.slice(skill.indexOf("async function executeReview"))), "智能体报价技能：按执行的人判，审查只取本项目的报价");
    ok(/where: \{ projectId: ctx\.projectId, orgId: null \}/.test(skill) && /isEngineQuote\(quote\)/.test(skill) && skill.indexOf("isEngineQuote(quote)") < skill.indexOf("getQuoteReviewPrompt({"), "技能审查：不传报价时只取旧报价单；传了引擎报价先回那句、不调模型");
    ok(/success: true, data: \{ skipped: true, costHidden: true \}/.test(skill), "技能起草：看不到成本时跳过（success 为真，后续步骤照跑）");
    const rs = code("src/app/api/projects/[id]/ai-bid-package/run-step/route.ts");
    ok(/summary: doneSummary,/.test(rs) && /bidPackageDoneSummaryZh\(/.test(rs) && /isCostHiddenSkipOutput\(s\.id === nextStep\.id \? result\.data : parseStepOutput\(s\.outputJson\)\)/.test(rs) && !rs.includes("已全部完成，可前往"), "一键投标方案完成通知：摘要按实际完成的步骤拼（这一步看本次结果，其余看库里的输出），不再写死「已全部完成」");
    const ps = code("src/lib/agent-core/tools/project-skills.ts");
    ok(/probeProjectAccess\(/.test(ps) && (ps.match(/probeProjectAccess\(/g) ?? []).length === 1, "project-skills.ts 只对 project_bid_quote 加项目读权限检查");
    const ro = code("src/lib/agent-core/tools/enterprise-readonly.ts");
    const sec = ro.split("registry.register").find((s) => s.includes('name: "project_get_project_quotes"')) ?? "";
    ok(/probeProjectAccess\(/.test(sec) && /costHidden: true/.test(sec) && /profitMargin: null/.test(sec) && /costHiddenHint: legacyQuoteCostHiddenHintZh\(caps\.hintReason\)/.test(sec), "project_get_project_quotes：先查项目读权限，没有财务查看权时 profitMargin 为 null、带 costHidden 与一句为什么");
    const svc = code("src/lib/quote-engine/service.ts");
    ok(!/sourceCost/.test(svc) && !/sourceMargin/.test(svc) && /sourceSellingPrice/.test(svc), "另起新版的审计不再写 sourceCost / sourceMargin（卖价照旧）");
    ok(!code("src/lib/quote/finance-view.ts").includes("next/server") && !code("src/lib/quote/finance-view.ts").includes("@/lib/db"), "finance-view.ts 是纯模块（不 import next/server 与数据库）");
  });

  console.log(`\nFIX-26 legacy quote finance view: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
