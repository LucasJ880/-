/**
 * TI-4a 投标工作区读取结果与成本核算（纯逻辑）
 * 运行：npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts
 */
import assert from "node:assert/strict";
import { mergeWorkspace, type CostSheetRequest, type StoredWorkspace } from "../contract";
import { buildCostSheet, buildWorkspaceView, deriveMaterials, type WorkspaceContext } from "../workspace-view";
import { OTTAWA_18026, OTTAWA_18026_LINES } from "@/lib/tender-price-schedule/__tests__/fixtures/ottawa-18026";
import { OTTAWA_SYNTHETIC_SCENARIO } from "@/lib/tender-bid-cost/__tests__/fixtures/ottawa-synthetic-scenario";

let passed = 0;
function ok(name: string, cond: boolean) { assert.equal(cond, true, name); passed += 1; console.log(`  ✓ ${name}`); }
const now = new Date("2026-11-11T15:00:00Z");
const ctx = (o: Partial<WorkspaceContext> = {}): WorkspaceContext => ({
  now, closingAtIso: new Date(OTTAWA_18026.opportunity.closingAt).toISOString(), ownNames: ["Sunny Shutter Inc."], documentCount: 3, quotedSupplierCount: 0, ...o,
});
const HOLDERS = ["Northfield Pest Supply Inc.", "Lakeshore Linen Co.", "Maple Facility Products Ltd.", "Harbour Bedding Wholesale", "Rideau Janitorial Supply", "Capital Textile Imports Inc.", "SUNNY SHUTTER INC", "Prairie Hospitality Goods", "Summit Thermal Equipment"];
const stored: StoredWorkspace = mergeWorkspace(null, {
  priceSchedule: { lines: OTTAWA_18026_LINES },
  lineDetails: { "18": { offeredDimensions: "36 x 39" }, "1": { offeredDimensions: "39 x 77.5 x 12" } },
  documentHolders: { solicitationId: "18026-93121-T01", portal: "MERX", sourceKind: "USER_UPLOAD_SCREENSHOT", capturedAt: "2026-11-06T10:00:00-05:00", entries: HOLDERS.map((name) => ({ name })) },
  addenda: [{ number: 1, issuedOn: "2026-11-05", affectedLineNos: [13, 14, 15], effect: "整机加拿大电气认证" }],
}, "user_1", now);
const costRequest: CostSheetRequest = {
  label: "合成数据",
  lines: OTTAWA_SYNTHETIC_SCENARIO.lines.map(({ line, ...rest }) => ({ lineNo: line.lineNo, ...rest })) as CostSheetRequest["lines"],
  importGst: OTTAWA_SYNTHETIC_SCENARIO.importGst as CostSheetRequest["importGst"],
  freight: OTTAWA_SYNTHETIC_SCENARIO.freight as CostSheetRequest["freight"],
  reserves: OTTAWA_SYNTHETIC_SCENARIO.reserves as CostSheetRequest["reserves"],
  pricing: OTTAWA_SYNTHETIC_SCENARIO.pricing as CostSheetRequest["pricing"],
};

console.log("tender-bid-workspace view");

{
  const v = buildWorkspaceView(stored, ctx());
  ok("渥太华：价格表有效，18 行", v.hasPriceSchedule && v.schedule.validation.valid && v.schedule.lines.length === 18);
  ok("领取方数 9、竞争对手领取方数 8、投标人数未知", !!v.documentHolders && v.documentHolders.ok && v.documentHolders.documentHolderCount === 9 && v.documentHolders.competitorHolderCount === 8 && v.documentHolders.bidderCount === null);
  const cert = (n: number) => v.lineChecks.find((c) => c.lineNo === n)!.certification.verdict;
  ok("第 13–15 行认证阻断，第 1 行不适用", [13, 14, 15].every((n) => cert(n) === "BLOCKED") && cert(1) === "NOT_APPLICABLE");
  ok("第 18 行 36×39 → 尺寸不符；第 1 行在区间内 → 相符", v.lineChecks.find((c) => c.lineNo === 18)!.dimension?.verdict === "MISMATCH" && v.lineChecks.find((c) => c.lineNo === 1)!.dimension?.verdict === "MATCH");
  ok("没填产品尺寸的行没有对照结果（判定里报尚未核对）", v.lineChecks.find((c) => c.lineNo === 2)!.dimension === null && v.readiness.blockers.some((b) => b.code === "DIMENSION_UNKNOWN" && b.lineNo === 2));
  ok("可投标判定：不可投标，含已过截标与三行认证", v.readiness.state === "NOT_READY" && v.readiness.blockers.some((b) => b.code === "WINDOW_EXPIRED") && v.readiness.blockers.filter((b) => b.code === "CERTIFICATION_BLOCKED").length === 3);
  ok("读取时没有成本 → 阻断项里写明还没有成本核算", v.readiness.blockers.some((b) => b.code === "COST_MISSING"));
  assert.ok(v.stages.ok);
  ok("阶段清单：四项停下等批准", v.stages.lists.awaitingApproval.map((a) => a.stageKey).join() === "owner_decision,supplier_outreach,records_request,submission");
  ok("阶段清单：成本核算缺供应商报价，进口线索未接通", v.stages.lists.missingMaterials.some((m) => m.stageKey === "costing") && v.stages.lists.notConnected.some((n) => n.sourceKey === "LICENSED_TRADE_DATA"));
  ok("读取结果里没有成本、报价金额、利润、毛利率字段", !/"(goods|duty|freight|directCost|unitCost|unitBid|extended|profit|grossMarginPct|markupPct|bidExclHst)"\s*:/.test(JSON.stringify(v)));
}
{
  ok("材料推导：有文件或有价格表 → 有招标文件", deriveMaterials(null, { documentCount: 1, quotedSupplierCount: 0 }).join() === "TENDER_DOCUMENTS" && deriveMaterials(stored, { documentCount: 0, quotedSupplierCount: 0 }).includes("TENDER_DOCUMENTS"));
  ok("材料推导：已存名单 → 有领取方名单；有已报价供应商 → 有供应商报价", deriveMaterials(stored, { documentCount: 0, quotedSupplierCount: 2 }).join() === "TENDER_DOCUMENTS,DOCUMENT_HOLDER_LIST,SUPPLIER_QUOTES");
  ok("什么都没有 → 没有材料", deriveMaterials(null, { documentCount: 0, quotedSupplierCount: 0 }).length === 0);
  const empty = buildWorkspaceView(null, ctx({ documentCount: 0 }));
  assert.ok(empty.stages.ok);
  ok("空工作区：文件接收等材料，不抛错", !empty.hasPriceSchedule && empty.stages.stages.find((s) => s.key === "intake")!.decision === "WAIT_MATERIAL");
  const withQuotes = buildWorkspaceView(stored, ctx({ quotedSupplierCount: 3 }));
  assert.ok(withQuotes.stages.ok);
  ok("询价里已有报价 → 成本核算阶段直接执行", withQuotes.stages.stages.find((s) => s.key === "costing")!.decision === "RUN");
}
{
  // CHAIN-3b：导入的进口记录 = 人工提供的进口线索
  ok("材料推导：有导入的进口记录 → 有进口线索（排在供应商报价之后）", deriveMaterials(stored, { documentCount: 0, quotedSupplierCount: 2, hasImportLeads: true }).join() === "TENDER_DOCUMENTS,DOCUMENT_HOLDER_LIST,SUPPLIER_QUOTES,IMPORT_LEADS");
  ok("材料推导：hasImportLeads 为 false 或缺省 → 没有进口线索", !deriveMaterials(stored, { documentCount: 1, quotedSupplierCount: 0, hasImportLeads: false }).includes("IMPORT_LEADS") && !deriveMaterials(stored, { documentCount: 1, quotedSupplierCount: 0 }).includes("IMPORT_LEADS"));
  ok("缺省与 false 的读取结果完全相同", JSON.stringify(buildWorkspaceView(stored, ctx())) === JSON.stringify(buildWorkspaceView(stored, ctx({ hasImportLeads: false }))));
  const withLeads = buildWorkspaceView(stored, ctx({ hasImportLeads: true }));
  assert.ok(withLeads.stages.ok);
  const leads = withLeads.stages.stages.find((s) => s.key === "import_leads")!;
  ok("有导入的进口记录 → 进口线索阶段执行，只处理人工提供的", leads.decision === "RUN" && leads.detailZh === "只处理人工提供的进口线索" && withLeads.materials.includes("IMPORT_LEADS"));
  ok("面板写在阶段标签下的那一行：进口线索：只处理人工提供的进口线索", `${withLeads.stages.stages.find((s) => s.key === "import_leads")!.labelZh}：${leads.detailZh}` === "进口线索：只处理人工提供的进口线索");
  ok("有导入的进口记录 → 未接通清单里没有进口线索；历史授标照旧在未接通 / 仅人工清单里", !withLeads.stages.lists.notConnected.some((n) => n.stageKey === "import_leads") && withLeads.stages.lists.notConnected.some((n) => n.stageKey === "historical_awards"));
}
{
  // CHAIN-3d：已确认的授标记录或关联的历史采购 = 人工提供的历史授标或采购记录
  ok("材料推导：有历史授标或采购记录 → 有这份材料（按材料键顺序，排在供应商报价之后、进口线索之前）", deriveMaterials(stored, { documentCount: 0, quotedSupplierCount: 2, hasAwardRecords: true, hasImportLeads: true }).join() === "TENDER_DOCUMENTS,DOCUMENT_HOLDER_LIST,SUPPLIER_QUOTES,AWARD_RECORDS,IMPORT_LEADS");
  ok("材料推导：hasAwardRecords 为 false 或缺省 → 没有这份材料", !deriveMaterials(stored, { documentCount: 1, quotedSupplierCount: 0, hasAwardRecords: false }).includes("AWARD_RECORDS") && !deriveMaterials(stored, { documentCount: 1, quotedSupplierCount: 0 }).includes("AWARD_RECORDS"));
  ok("hasAwardRecords 缺省与 false 的读取结果完全相同", JSON.stringify(buildWorkspaceView(stored, ctx())) === JSON.stringify(buildWorkspaceView(stored, ctx({ hasAwardRecords: false }))));
  const withAwards = buildWorkspaceView(stored, ctx({ hasAwardRecords: true }));
  const without = buildWorkspaceView(stored, ctx());
  assert.ok(withAwards.stages.ok && without.stages.ok);
  const hist = withAwards.stages.stages.find((s) => s.key === "historical_awards")!;
  ok("没有这份材料 → 历史授标与采购阶段仅人工、在未接通或仅人工清单里", without.stages.stages.find((s) => s.key === "historical_awards")!.decision === "MANUAL_ONLY" && without.stages.lists.notConnected.some((n) => n.stageKey === "historical_awards"));
  ok("有这份材料 → 历史授标与采购阶段执行，说明写明只用了哪两类记录、去哪里看", hist.decision === "RUN" && hist.detailZh === "只用本组织已确认或系统核实、采购方与本项目相同（或挂在本项目上）的历史授标（见「历史中标」页）和本项目关联的历史合同（见「情报」页「历史采购与资料申请」），不是官方来源的全部记录" && withAwards.materials.includes("AWARD_RECORDS"));
  ok("没有这份材料 → 说明写明还缺哪两类记录", without.stages.stages.find((s) => s.key === "historical_awards")!.detailZh.startsWith("官方授标与合同披露仅支持人工提供；还没有可用的记录："));
  ok("有这份材料 → 未接通或仅人工清单里没有历史授标与采购，进口线索照旧在里面；缺材料清单不变", !withAwards.stages.lists.notConnected.some((n) => n.stageKey === "historical_awards") && withAwards.stages.lists.notConnected.some((n) => n.stageKey === "import_leads") && JSON.stringify(withAwards.stages.lists.missingMaterials) === JSON.stringify(without.stages.lists.missingMaterials));
  ok("有这份材料 → 除材料与阶段外，读取结果与没有时逐字相同", JSON.stringify({ ...withAwards, materials: null, stages: null }) === JSON.stringify({ ...without, materials: null, stages: null }));
}
{
  const r = buildCostSheet(stored, costRequest, ctx());
  assert.ok(r.ok);
  const rows = r.view.groups.flatMap((g) => g.rows);
  const cents = (s: string) => Math.round(Number(s.replace(/,/g, "")) * 100);
  ok("核算表：行项 18 行，四块齐全", rows.length === 18 && r.view.assumptions.length > 0 && ["## 行项", "## 合计", "## 假设与出处", "## 阻断与提示"].every((h) => r.markdown.includes(h)));
  ok("合计等于逐行之和", rows.reduce((a, x) => a + cents(x.directCost), 0) === cents(r.view.totals.directCost) && rows.reduce((a, x) => a + cents(x.extended), 0) === cents(r.view.totals.bidExclHst));
  ok("带成本的可投标判定：不再报还没有成本核算，改报未核实的关税假设", !r.readiness.blockers.some((b) => b.code === "COST_MISSING") && r.readiness.blockers.some((b) => b.code === "DUTY_UNVERIFIED"));
  const partial = buildCostSheet(stored, { ...costRequest, lines: costRequest.lines.filter((l) => l.lineNo !== 5) }, ctx());
  ok("少给一行成本输入 → 该行在表上为空并写明缺供应商报价，合计标不完整", partial.ok && partial.view.blockers.some((b) => b.lineNo === 5 && b.reasons.includes("缺供应商报价")) && partial.view.totals.marks.includes("不完整"));
  const stray = buildCostSheet(stored, { ...costRequest, lines: [...costRequest.lines, { ...costRequest.lines[0], lineNo: 99 }] }, ctx());
  ok("成本输入引用不存在的行号 → 400", !stray.ok && stray.status === 400 && stray.code === "UNKNOWN_LINE" && stray.messageZh.includes("99"));
  const none = buildCostSheet(null, costRequest, ctx());
  ok("还没有价格表 → 409", !none.ok && none.status === 409 && none.code === "NO_PRICE_SCHEDULE");
  const rejected = buildCostSheet(stored, { ...costRequest, freight: { plans: [{ key: "a", mode: "FCL", charges: [] }, { key: "b", mode: "LCL", charges: [] }] } }, ctx());
  ok("自相矛盾的成本输入（两个运费方案）→ 400 并带原因", !rejected.ok && rejected.status === 400 && rejected.code === "COST_INPUT_REJECTED" && rejected.messageZh.includes("只能选一个"));
}

{
  // TI-4c：补遗之后已核对的行需要复核
  const verified = { id: "CSA-1", status: "VERIFIED" as const, coverage: "WHOLE_UNIT" as const, issuer: "CSA Group", issuerAccreditedInCanada: true, coveredModels: ["HX-100"], expiresAt: "2028-01-01", evidenceRef: "csa-listing.pdf" };
  const line13 = { product: { make: "HeatX", model: "HX-100" }, offeredDimensions: "40 x 24 x 24", certificates: [verified], basedOnAddendum: 1 };
  const base = mergeWorkspace(stored, { lineDetails: { ...stored.lineDetails, "13": line13 } }, "user_1", now);
  const v1 = buildWorkspaceView(base, ctx());
  ok("第 13 行六个条件齐全、按第 1 号补遗核对 → 认证通过、尺寸相符、没有待复核", v1.lineChecks.find((c) => c.lineNo === 13)!.certification.verdict === "PASS" && v1.lineChecks.find((c) => c.lineNo === 13)!.dimension?.verdict === "MATCH" && !v1.readiness.blockers.some((b) => b.code === "STALE_AFTER_ADDENDUM"));
  const after = mergeWorkspace(base, { addenda: [...base.addenda, { number: 2, issuedOn: "2026-11-08", affectedLineNos: [13], effect: "腔体最小尺寸修订" }] }, "user_1", now);
  const v2 = buildWorkspaceView(after, ctx());
  const stale = v2.readiness.blockers.filter((b) => b.code === "STALE_AFTER_ADDENDUM");
  ok("之后来了影响第 13 行的第 2 号补遗 → 尺寸对照与认证判定各报一条待复核", stale.length === 2 && stale.every((b) => b.lineNo === 13 && b.messageZh.includes("第 2 号补遗之后需要复核")) && stale.some((b) => b.messageZh.includes("认证判定")) && stale.some((b) => b.messageZh.includes("尺寸对照")));
  ok("待复核使判定为不可投标；不影响没被补遗涉及的行", v2.readiness.state === "NOT_READY" && !stale.some((b) => b.lineNo === 1));
  const resaved = mergeWorkspace(after, { lineDetails: { ...after.lineDetails, "13": { ...line13, basedOnAddendum: 2 } } }, "user_1", now);
  ok("重新保存该行（按第 2 号补遗）→ 待复核消失", !buildWorkspaceView(resaved, ctx()).readiness.blockers.some((b) => b.code === "STALE_AFTER_ADDENDUM"));
  const lied = mergeWorkspace(base, { lineDetails: { ...base.lineDetails, "13": { ...line13, basedOnAddendum: 99 } } }, "user_1", now);
  const liedAfter = mergeWorkspace(lied, { addenda: [...lied.addenda, { number: 2, affectedLineNos: [13] }] }, "user_1", now);
  ok("先虚报补遗号也躲不过之后的复核", buildWorkspaceView(liedAfter, ctx()).readiness.blockers.some((b) => b.code === "STALE_AFTER_ADDENDUM" && b.lineNo === 13));
  const claimedOnly = mergeWorkspace(stored, { lineDetails: { ...stored.lineDetails, "14": { product: { make: "HeatX", model: "HX-200" }, certificates: [{ ...verified, id: "X-2", status: "CLAIMED" as const, coveredModels: ["HX-200"], evidenceRef: null }] } } }, "user_1", now);
  ok("只有供应商声称的证书 → 认证仍未过，原因写明未经核验", buildWorkspaceView(claimedOnly, ctx()).lineChecks.find((c) => c.lineNo === 14)!.certification.reasons.some((r) => r.code === "CERT_NOT_VERIFIED"));
}

console.log(`\ntender-bid-workspace view: ${passed} passed`);
