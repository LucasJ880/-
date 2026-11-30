/**
 * FIX-19 系统生成的文件不进招标文件包——真实 DB（隔离库）
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated \
 *   npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不调真实模型（项目情报打到本机的假模型服务，备忘录注入假的模型调用）、
 * 不发邮件、不访问外部存储（本地存储目录指到本测试独有的临时目录，结束时删掉）。
 * 第 6 组跑 docs/acceptance/fix-19/prod-check.sql，要本机有 psql；没有时只跳过这一组。
 *
 * 口径（协调会话 2026-11-29 按推荐定，Lucas 授权）：白名单 + 旧数据兜底，见 src/lib/files/document-source.ts。
 * 覆盖：12-3 复现（生成简报被判主文件）、内部项目分析 / 客户报价 / 报价导入 / 投标准备清单 / 外部链接不进包、
 * 不读不补写生成文件的指纹、就绪与指纹、覆盖计数、agent 技能清单与回复、调研树条款员读的页面、旧流程入队与重新分析、
 * 一键分析校验输入、执行摘要过期、旧分析文件列表的标签、旧流程自动入队只多建一份、项目情报与备忘录交给模型的内容、
 * 旧数据兜底（external_link 有存储内容且不在系统目录 → 进包），以及生产只读核对 SQL 的输出。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 FIX-19 招标文件包来源 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "FIX-19 tender package source DB test" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : ""); }
}
const sameSet = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

const SQL_FILE = path.join(process.cwd(), "docs/acceptance/fix-19/prod-check.sql");

// ── 本机 OpenAI 兼容假服务：记下每次请求的 user 提示，一律回一个空对象（项目情报用） ──
const modelPrompts: string[] = [];
const modelServer = createServer((req: IncomingMessage, res: ServerResponse) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let model = "test-model";
    try {
      const parsed = JSON.parse(body || "{}") as { model?: string; messages?: Array<{ role: string; content: string }> };
      model = parsed.model ?? model;
      modelPrompts.push(parsed.messages?.find((m) => m.role === "user")?.content ?? "");
    } catch {
      modelPrompts.push("");
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "chatcmpl-fix19", object: "chat.completion", created: Math.floor(Date.now() / 1000), model, choices: [{ index: 0, message: { role: "assistant", content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
});

async function main() {
  await new Promise<void>((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(modelServer.address() as AddressInfo).port}/v1`;
  process.env.OPENAI_API_KEY = "fix19-test-key";
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "fix19-blobs-"));
  process.env.PRODUCT_CONTENT_LOCAL_STORE = "1";
  process.env.PRODUCT_CONTENT_LOCAL_STORE_DIR = storeDir;
  // 旧流程（不改派一键分析）；自动入队开关只在第 4 组临时打开
  delete process.env.TENDER_WORKFORCE_ANALYSIS_ENABLED;
  delete process.env.TENDER_WORKFORCE_ANALYSIS_ORG_ALLOWLIST;
  delete process.env.TENDER_AUTO_PACKAGE_ANALYSIS_ENABLED;

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { putPrivateBlob } = await import("@/lib/files/blob-access");
  const { getTenderPackageDocuments, computePackageFingerprint, detectMultiplePrimaryWarning } = await import("../package");
  const { getTenderPackageReadiness } = await import("../package-ready");
  const { getPackageCoverage } = await import("../package-coverage");
  const { enqueueTenderPackageAnalysis, enqueueTenderPackageIfReady, reanalyzeTenderPackage } = await import("../enqueue-package");
  const { normalizeReanalyzeResult } = await import("../enqueue-outcome");
  const { buildAnalyzerInputForRun } = await import("../v2-persist");
  const { getExecutiveBrief } = await import("../executive-brief");
  const { loadTenderPackageInventory } = await import("@/lib/tender-understanding/load-package");
  const { buildTenderPackage, TENDER_PACKAGE_COMPLETE, TENDER_PACKAGE_INCOMPLETE } = await import("@/lib/tender-understanding/package-input");
  const { createOrReuseWorkforceTenderAnalysisRun } = await import("@/lib/tender-workforce/analysis-run-service");
  const { productionStore } = await import("@/lib/tender-research-tree/deps");
  const { generateProjectIntelligence } = await import("@/lib/files/intelligence-extractor");
  const { runMemoV2Step } = await import("@/lib/tender-analyst-memo/v2/pipeline");
  await import("@/lib/agent/skills/tender-analysis");
  const { getSkill } = await import("@/lib/agent/skills/registry");
  const runRoute = await import("@/app/api/projects/[id]/tender-analysis/runs/[runId]/route");

  console.log("FIX-19 tender package source — isolated DB");
  const stamp = Date.now().toString(36);
  const OWNER = `f19owner_${stamp}`, ORG = `f19org_${stamp}`;
  const email = (id: string) => `${id}@fixture.test`;
  await db.user.create({ data: { id: OWNER, email: email(OWNER), name: `Fixture ${OWNER}`, role: "user" } });
  await db.organization.create({ data: { id: ORG, name: "Fixture Window Co.", code: `f19-${stamp}`, ownerId: OWNER } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: OWNER, role: "org_admin", status: "active" } });

  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(label: string) {
    seq += 1;
    const id = `f19proj_${stamp}_${seq}`;
    projectIds.push(id);
    await db.project.create({ data: { id, name: `Fixture ${label} ${stamp}`, orgId: ORG, ownerId: OWNER, workDomain: "tender", intakeStatus: "dispatched" } });
    return id;
  }
  type DocInput = {
    title: string;
    source?: string;
    fileType?: string;
    parseStatus?: string;
    contentHash?: string | null;
    blobUrl?: string | null;
    url?: string;
    pageText?: string;
    /** 整份文字（项目情报读它） */
    contentText?: string;
  };
  let clock = Date.UTC(2026, 0, 1);
  async function mkDoc(projectId: string, d: DocInput) {
    clock += 1000;
    const doc = await db.projectDocument.create({
      data: {
        projectId,
        title: d.title,
        url: d.url ?? d.blobUrl ?? "",
        blobUrl: d.blobUrl ?? null,
        fileType: d.fileType ?? "pdf",
        parseStatus: d.parseStatus ?? "done",
        contentHash: d.contentHash ?? null,
        contentText: d.contentText ?? null,
        pageCount: d.pageText ? 1 : null,
        ...(d.source ? { source: d.source } : {}),
        uploadedById: OWNER,
        createdAt: new Date(clock),
      },
      select: { id: true },
    });
    if (d.pageText) {
      await db.projectDocumentPage.create({ data: { documentId: doc.id, pageNumber: 1, contentText: d.pageText, charCount: d.pageText.length, parseStatus: "done", extractionMethod: "unpdf" } });
    }
    return doc.id;
  }
  const uploadUrl = (pid: string, name: string) => `/api/files/projects/${pid}/1764000000000_${name}`;
  const generatedUrl = (pid: string, name: string) => `/api/files/projects/${pid}/generated/${name}`;
  /** 存储里真有这个文件（本地存储目录）：改动前的选包会读出它、补写指纹 */
  async function putReal(pathname: string, text: string) {
    return (await putPrivateBlob({ pathname, body: Buffer.from(`%PDF-1.4\n${text}\n%%EOF`), contentType: "application/pdf" })).proxyUrl;
  }
  const cookie = `qy_session=${await createSession({ sub: OWNER, email: email(OWNER), role: "user" })}`;
  const getRun = async (projectId: string, runId: string) =>
    runRoute.GET(new NextRequest(`http://localhost/api/projects/${projectId}/tender-analysis/runs/${runId}`, { headers: { cookie } }), { params: Promise.resolve({ id: projectId, runId }) });
  const skill = getSkill("tender_analysis");
  const runSkill = (projectId: string) => skill!.execute({ projectId, userId: OWNER, taskId: `f19task_${stamp}`, stepId: `f19step_${stamp}`, input: {} });
  /** 本测试夹具里出现的文件标题（第 6 组断言核对 SQL 的输出里一个都没有） */
  const fixtureTitles = new Set<string>();
  const titled = async (projectId: string, d: DocInput) => {
    fixtureTitles.add(d.title);
    return mkDoc(projectId, d);
  };

  try {
    // ══════ 1. 12-3 复现：两份上传 + 生成简报（有指纹）+ 内部项目分析 + 客户报价 + 报价导入 + 外部链接 + 投标准备清单 ══════
    console.log("\n[1. 12-3 复现]");
    const p1 = await mkProject("12-3");
    const U1 = await titled(p1, { title: "RFP Window Coverings.pdf", source: "upload", contentHash: `h_rfp_${stamp}`, blobUrl: uploadUrl(p1, "RFP.pdf"), pageText: "REQUEST FOR PROPOSAL - Window Coverings. Bidders must submit a bid bond of 10%." });
    const U2 = await titled(p1, { title: "Pricing Form.pdf", source: "upload", contentHash: `h_price_${stamp}`, blobUrl: uploadUrl(p1, "Pricing.pdf"), pageText: "PRICING FORM. Item, Qty, Unit Price." });
    const G1 = await titled(p1, { title: "China Supplier Sourcing Brief v1", source: "generated", contentHash: `h_brief_${stamp}`, blobUrl: generatedUrl(p1, "china_supplier_brief-v1-1764000000000.pdf"), pageText: "China Supplier Sourcing Brief. Suppliers must quote FOB Ningbo." });
    const G2 = await titled(p1, { title: "内部项目分析 v1", source: "generated", contentHash: `h_internal_${stamp}`, blobUrl: generatedUrl(p1, "internal_analysis-v1-1764000000000.pdf"), pageText: "内部项目分析\n我方报价：128000 CAD\n中标价：119500 CAD\n预估金额：150000 CAD" });
    const CQ = await titled(p1, { title: "Quotation Q-0001 R0 · PDF #1", source: "generated_customer_quotation", contentHash: `h_cq_${stamp}`, blobUrl: generatedUrl(p1, "customer-quotation-q1-v1-1764000000000.pdf"), pageText: "QUOTATION. Total 128,000 CAD." });
    const QI = await titled(p1, { title: "供应商报价表.xlsx", source: "quote_import", fileType: "xlsx", contentHash: `h_qi_${stamp}`, blobUrl: `/api/files/projects/${p1}/quote-imports/q1/1764000000000_quote.xlsx`, pageText: "Item,Qty,Unit Price\nRoller blind,10,12.5" });
    const E1 = await titled(p1, { title: "Tender Notice.pdf", source: "external_link", parseStatus: "pending", url: "https://bidtogo.example/notice.pdf" });
    const CK = await titled(p1, { title: "投标准备清单", source: "ai_checklist", fileType: "json", url: "internal://bid-checklist" });
    const G3url = await putReal(`projects/${p1}/generated/owner_clarification-v1-1764000000000.pdf`, "RFI questions");
    const G3 = await titled(p1, { title: "RFI 问题清单（中英） v1", source: "generated", blobUrl: G3url, contentHash: null });

    const pkg1 = await getTenderPackageDocuments(p1);
    const ids1 = pkg1.map((d) => d.documentId);
    ok(sameSet(ids1, [U1, U2]), "选包恰好是两份上传文件（生成简报、内部项目分析、客户报价、报价导入、外部链接、投标准备清单、无指纹的生成文件都不在）", { ids1, U1, U2, G1, G2, CQ, QI, E1, CK, G3 });
    ok(!ids1.includes(G1) && !ids1.includes(QI), "生成简报与报价导入不进包", ids1);
    const primaries = pkg1.filter((d) => d.role === "PRIMARY").map((d) => d.documentId);
    ok(sameSet(primaries, [U1]) && pkg1.find((d) => d.documentId === U2)?.role === "PRICING", "被判为主文件的只有「RFP Window Coverings.pdf」，「Pricing Form.pdf」判为报价", pkg1.map((d) => [d.filename, d.role]));
    ok(detectMultiplePrimaryWarning(pkg1) === null, "没有分类歧义提示（不再有两份以上被判为主文件）", detectMultiplePrimaryWarning(pkg1));
    const g3After = await db.projectDocument.findUnique({ where: { id: G3 }, select: { contentHash: true } });
    ok(g3After?.contentHash === null, "无指纹、存储里真有文件的生成文件：选包后指纹仍为空（不读它的存储、不补写）", g3After);

    let strictErr: unknown = null;
    let strict1: Awaited<ReturnType<typeof getTenderPackageDocuments>> = [];
    try { strict1 = await getTenderPackageDocuments(p1, { failOnMissingHash: true }); } catch (e) { strictErr = e instanceof Error ? e.message : String(e); }
    ok(strictErr === null && sameSet(strict1.map((d) => d.documentId), [U1, U2]), "要求「不缺内容指纹」的选包不因外部链接 PDF 报「缺少内容指纹」，结果仍是两份上传文件", strictErr);

    let forceErr: { name: string; message: string } | null = null;
    try { await getTenderPackageDocuments(p1, { forceIncludeDocumentIds: [G1] }); } catch (e) { forceErr = { name: (e as Error).name, message: (e as Error).message }; }
    ok(!!forceErr && forceErr.message.includes("不是上传的招标文件") && !forceErr.message.includes("缺少内容指纹") && forceErr.message.includes(G1), "强制纳入一份生成文件：明确报「不是上传的招标文件，不能强制纳入」，不再误报「缺少内容指纹」", forceErr);

    const ready1 = await getTenderPackageReadiness(p1);
    ok(ready1.ready === true && ready1.documentCount === 2, "就绪：已就绪、文件数 2（待解析的外部链接、生成文件不挡）", ready1);

    const expectFp = computePackageFingerprint([{ documentId: U1, contentHash: `h_rfp_${stamp}` }, { documentId: U2, contentHash: `h_price_${stamp}` }]);
    ok(computePackageFingerprint(pkg1) === expectFp, "当前文件包指纹只由两份上传文件算出", { got: computePackageFingerprint(pkg1), expectFp });

    const cov1 = await getPackageCoverage(p1, null);
    ok(cov1.uploaded === 2 && cov1.eligible === 2 && cov1.excludedFiles.length === 0, "覆盖清单：上传 2，系统文件与外部链接不进排除明细", cov1);

    const inv1 = await loadTenderPackageInventory(p1);
    const tp1 = buildTenderPackage({ projectId: p1, inventory: inv1 });
    const sysExcluded = tp1.manifest.filter((m) => m.exclusionReason === "SYSTEM_GENERATED").map((m) => m.documentId);
    const e1Entry = tp1.manifest.find((m) => m.documentId === E1);
    ok(sameSet(tp1.includedDocuments.map((d) => d.documentId), [U1, U2]) && sameSet(sysExcluded, [G1, G2, CQ, QI, CK, G3]), "agent「标书分析」技能：清单只纳入两份上传文件，6 份系统文件标排除（SYSTEM_GENERATED）", { included: tp1.includedDocuments.map((d) => d.documentId), sysExcluded });
    ok(!!e1Entry && !e1Entry.includedForAnalysis && e1Entry.exclusionReason !== "SYSTEM_GENERATED", "agent 技能：没有内容的外部链接不纳入，排除原因照旧按角色与解析状态给（不是系统文件）", e1Entry);
    ok(tp1.completeness.status === TENDER_PACKAGE_COMPLETE && tp1.completeness.counts.TENDER_RELEVANT_DOCUMENTS === 2 && tp1.completeness.counts.TOTAL_DOCUMENTS === 9, "agent 技能完整性：完整，相关文档 2、总文件 9", tp1.completeness);

    const tree1 = await productionStore.loadTenderPages(p1);
    const treeText = tree1.pages.map((p) => p.text).join("\n");
    ok(tree1.documentCount === 2 && sameSet([...new Set(tree1.pages.map((p) => p.documentId))], [U1, U2]) && !/我方报价|中标价|Total 128,000|Roller blind|Sourcing Brief/.test(treeText), "调研树条款员读的招标页只来自两份上传文件，没有生成文件、客户报价合计与报价导入的页面", { documentCount: tree1.documentCount, titles: tree1.pages.map((p) => p.documentTitle) });

    const enq1 = await enqueueTenderPackageAnalysis({ projectId: p1, orgId: ORG, userId: OWNER });
    const runDocs1 = enq1.runId ? (await db.tenderAnalysisRunDocument.findMany({ where: { runId: enq1.runId }, select: { documentId: true } })).map((r) => r.documentId) : [];
    ok(enq1.enqueued === true && enq1.documentCount === 2 && sameSet(runDocs1, [U1, U2]) && !enq1.classificationWarning, "旧流程入队：新建的分析只含两份上传文件，没有分类歧义提示", { enq1, runDocs1 });
    const input1 = enq1.runId ? await buildAnalyzerInputForRun(enq1.runId) : null;
    const corpus1 = (input1?.documents ?? []).flatMap((d) => d.pages.map((p) => p.contentText)).join("\n");
    ok(!!input1 && input1.documents.length === 2 && !corpus1.includes("我方报价") && !corpus1.includes("中标价") && !corpus1.includes("Sourcing Brief"), "按清单交给分析器的页面里没有内部项目分析（我方报价 / 中标价）与生成简报的页面", corpus1.slice(0, 300));

    if (enq1.runId) await db.tenderAnalysisRun.update({ where: { id: enq1.runId }, data: { status: "REVIEW_REQUIRED" } });
    await titled(p1, { title: "投标分析师备忘录 v1", source: "generated", contentHash: `h_memo_${stamp}`, blobUrl: generatedUrl(p1, "analyst_memo-v1-1764000000001.pdf"), pageText: "Analyst memo." });
    const brief1 = await getExecutiveBrief(p1, "tender");
    ok(brief1.runId === enq1.runId && brief1.stale === false, "分析完成之后再生成文件：当前指纹仍等于这份分析的指纹，执行摘要不显示过期", { runId: brief1.runId, stale: brief1.stale });

    // ══════ 2. 旧数据兜底：代码之外写进来、没写来源的上传会落成 external_link（按代码历史预期没有，兜底给它们留余地）══════
    console.log("\n[2. 旧数据兜底]");
    const p2 = await mkProject("legacy");
    const L1 = await titled(p2, { title: "Old RFP Window Coverings.pdf", contentHash: `h_l1_${stamp}`, blobUrl: uploadUrl(p2, "OldRFP.pdf"), pageText: "REQUEST FOR PROPOSAL (2026-07). Bidders must comply." });
    const L2url = await putReal(`projects/${p2}/generated/internal_analysis-v1-1750000000000.pdf`, "old generated");
    const L2 = await titled(p2, { title: "Old internal analysis.pdf", blobUrl: L2url, contentHash: null });
    const L3 = await titled(p2, { title: "Tender Notice (BidToGo).pdf", parseStatus: "pending", url: "https://bidtogo.example/legacy.pdf" });
    const L4 = await titled(p2, { title: "Old Pricing Form.pdf", contentHash: `h_l4_${stamp}`, url: "https://blob.test/legacy/pricing.pdf", pageText: "PRICING FORM." });
    const L5url = await putReal(`projects/${p2}/1750000000000_Old_RFP.pdf`, "old rfp only blob");
    const L5 = await titled(p2, { title: "Old RFP Appendix.pdf", blobUrl: L5url, contentHash: null, pageText: "APPENDIX A. Specifications. Bidders shall comply." });
    const L6 = await titled(p2, { title: "Old customer quote.pdf", contentHash: `h_l6_${stamp}`, blobUrl: generatedUrl(p2, "customer-quotation-old-v1-1750000000000.pdf"), pageText: "QUOTATION. Total 99,000 CAD." });
    // 存储地址是空串、指纹只有空格：判定算「没有存储内容」，SQL 第 2 段也不能列（抓 NULLIF / btrim 被去掉）
    const L7 = await titled(p2, { title: "Blank blob link.pdf", blobUrl: "", contentHash: null, url: "https://blob.test/legacy/blank-blob.pdf" });
    const L8 = await titled(p2, { title: "Blank hash link.pdf", blobUrl: null, contentHash: "  ", url: "https://blob.test/legacy/blank-hash.pdf" });
    const srcRows = await db.projectDocument.findMany({ where: { projectId: p2 }, select: { source: true } });
    ok(srcRows.length === 8 && srcRows.every((r) => r.source === "external_link"), "夹具不写来源 → 落库默认 external_link", srcRows);

    let strictErr2: unknown = null;
    let pkg2: Awaited<ReturnType<typeof getTenderPackageDocuments>> = [];
    try { pkg2 = await getTenderPackageDocuments(p2, { failOnMissingHash: true }); } catch (e) { strictErr2 = e instanceof Error ? e.message : String(e); }
    ok(strictErr2 === null && sameSet(pkg2.map((d) => d.documentId), [L1, L4, L5]), "兜底：external_link + 有存储地址或指纹 + 不在系统目录 → 进包；没有存储内容的外部链接（含存储地址为空串、指纹只有空格的）、/generated/ 下的不进，也不报缺指纹", { strictErr2, got: pkg2.map((d) => d.documentId), L1, L2, L3, L4, L5, L6, L7, L8 });
    const after2 = new Map((await db.projectDocument.findMany({ where: { id: { in: [L2, L5] } }, select: { id: true, contentHash: true } })).map((r) => [r.id, r.contentHash] as const));
    ok(after2.get(L2) === null, "兜底：/generated/ 下的 external_link 不读存储、不补写指纹", Object.fromEntries(after2));
    ok(!!after2.get(L5), "兜底：只有存储地址（不在系统目录）、没有指纹的旧行 → 从存储补写了指纹（与上传文件同样处理）", Object.fromEntries(after2));
    const ready2 = await getTenderPackageReadiness(p2);
    ok(ready2.ready === true && ready2.documentCount === 3, "兜底：就绪为已就绪、文件数 3（待解析的真外部链接、/generated/ 下的不计）", ready2);
    const cov2 = await getPackageCoverage(p2, null);
    ok(cov2.uploaded === 3, "兜底：覆盖清单「上传 3」与选包一致（/generated/ 下有指纹的旧行不计入）", cov2);
    const tp2 = buildTenderPackage({ projectId: p2, inventory: await loadTenderPackageInventory(p2) });
    const tp2Reason = (id: string) => tp2.manifest.find((m) => m.documentId === id)?.exclusionReason;
    ok(
      sameSet(tp2.includedDocuments.map((d) => d.documentId), [L1, L4, L5]) &&
        tp2Reason(L2) === "SYSTEM_GENERATED" &&
        tp2Reason(L6) === "SYSTEM_GENERATED" &&
        tp2Reason(L3) !== "SYSTEM_GENERATED" &&
        !tp2.includedDocuments.some((d) => d.documentId === L3),
      "兜底：agent 技能清单与选包同一口径（系统目录下的标 SYSTEM_GENERATED；没有内容的外部链接不纳入、照旧按角色与解析状态给原因）",
      tp2.manifest.map((m) => [m.title, m.exclusionReason]),
    );
    // 一份只纳入兜底旧行的分析：第 6 组断言它不进「重新分析」名单
    await db.tenderAnalysisRun.create({ data: { orgId: ORG, projectId: p2, status: "REVIEW_REQUIRED", runKind: "FULL", idempotencyKey: `f19-legacy-${stamp}`, sourceHashFingerprint: "fixture", createdById: OWNER, documents: { create: [{ documentId: L1, contentHash: `h_l1_${stamp}`, role: "PRIMARY" }] } } });

    // ══════ 3. 只有系统文件 / 只有外部链接 ══════
    console.log("\n[3. 只有系统文件 / 只有外部链接]");
    const p3 = await mkProject("system-only");
    await titled(p3, { title: "China Supplier Sourcing Brief v1", source: "generated", contentHash: `h_p3g_${stamp}`, blobUrl: generatedUrl(p3, "china_supplier_brief-v1-1764000000000.pdf"), pageText: "Brief." });
    await titled(p3, { title: "投标准备清单", source: "ai_checklist", fileType: "json", url: "internal://bid-checklist" });
    const pkg3 = await getTenderPackageDocuments(p3);
    const ready3 = await getTenderPackageReadiness(p3);
    const enq3 = await enqueueTenderPackageAnalysis({ projectId: p3, orgId: ORG, userId: OWNER });
    const wf3 = await createOrReuseWorkforceTenderAnalysisRun({ orgId: ORG, projectId: p3, jobId: `f19job_${stamp}`, userId: OWNER });
    const re3 = normalizeReanalyzeResult(await reanalyzeTenderPackage({ projectId: p3, orgId: ORG, actorUserId: OWNER }));
    const runs3 = await db.tenderAnalysisRun.count({ where: { projectId: p3 } });
    ok(pkg3.length === 0 && !ready3.ready && ready3.code === "NO_PACKAGE_DOCUMENTS", "只有生成文件和投标准备清单：文件包为空，就绪为「没有文件包」", { pkg3: pkg3.length, ready3 });
    ok(enq3.enqueued === false && enq3.reason === "no_package_documents", "只有系统文件：旧流程入队原因为「没有文件包」", enq3);
    ok(!wf3.ok && wf3.code === "INPUT_MISSING" && wf3.error.includes("项目内没有可分析的投标文件"), "只有系统文件：一键 AI 分析校验输入以「项目内没有可分析的投标文件」结束", wf3);
    ok(!re3.ok && re3.code === "NO_PACKAGE_DOCUMENTS" && re3.message === "没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。" && !re3.message.includes("还没有"), "只有系统文件：点「重新分析当前投标文件包」提示先看「未纳入」的原因、没上传的再上传招标文件", re3);
    ok(runs3 === 0, "只有系统文件：三个入口都不建分析记录", runs3);
    const skill3 = await runSkill(p3);
    ok(skill3.success && skill3.summary === "未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）", "只有系统文件：agent「标书分析」技能说明可能的原因并提示上传，不写「不完整」", skill3.summary);

    const p3b = await mkProject("links-only");
    await titled(p3b, { title: "RFP Office Chairs.pdf", source: "external_link", parseStatus: "pending", url: "https://bidtogo.example/rfp.pdf" });
    await titled(p3b, { title: "Addendum No. 2.pdf", source: "external_link", parseStatus: "pending", url: "https://bidtogo.example/add2.pdf" });
    const skill3b = await runSkill(p3b);
    const comp3b = (skill3b.data as { completeness?: { status?: string } }).completeness;
    ok(skill3b.success && comp3b?.status === TENDER_PACKAGE_INCOMPLETE && (skill3b.summary ?? "").startsWith(TENDER_PACKAGE_INCOMPLETE), "只有外部链接（外部系统建项）：agent 技能照旧判不完整，回复「未找到可分析的招标正文（见清单排除原因）」那一条", skill3b.summary);

    // 已上传、但全被排除（超过包分析页数上限 / 解析失败 / 格式不支持）或读不出文字：提示不能预设「还没上传」
    for (const [label, over] of [
      ["over-page-limit", { pageCount: 120 }],
      ["parse-failed", { parseStatus: "failed" }],
      ["jpg", { fileType: "jpg" }],
    ] as const) {
      const pX = await mkProject(`uploaded-${label}`);
      const xUrl = uploadUrl(pX, "RFP.pdf");
      await db.projectDocument.create({ data: { projectId: pX, title: "RFP Big.pdf", url: xUrl, blobUrl: xUrl, fileType: "pdf", parseStatus: "done", source: "upload", contentHash: `h_x_${label}_${stamp}`, uploadedById: OWNER, ...over } });
      fixtureTitles.add("RFP Big.pdf");
      const reX = normalizeReanalyzeResult(await reanalyzeTenderPackage({ projectId: pX, orgId: ORG, actorUserId: OWNER }));
      const covX = await getPackageCoverage(pX, null);
      ok(!reX.ok && reX.code === "NO_PACKAGE_DOCUMENTS" && reX.message === "没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。" && !reX.message.includes("还没有") && covX.uploaded === 1 && covX.excludedFiles.length === 1, `已上传但被排除（${label}）：重新分析提示先看「未纳入」的原因，不说「还没有」；覆盖清单把这份列为未纳入`, { reX, excluded: covX.excludedFiles.map((f) => f.exclusionReason) });
    }
    const pScan = await mkProject("uploaded-scan");
    await titled(pScan, { title: "scan001.pdf", source: "upload", contentHash: `h_scan_${stamp}`, blobUrl: uploadUrl(pScan, "scan001.pdf") });
    const skillScan = await runSkill(pScan);
    ok(skillScan.success && skillScan.summary === "未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）", "已上传但读不出文字的扫描件：agent 技能说明可能读不出文字或不是招标文件，不预设「还没上传」", skillScan.summary);

    // ══════ 4. 已经纳入生成文件的旧分析：标签、过期、旧流程自动入队只多建一份 ══════
    console.log("\n[4. 旧分析]");
    const p4 = await mkProject("old-run");
    const P4U = await titled(p4, { title: "RFP Window Coverings.pdf", source: "upload", contentHash: `h_p4u_${stamp}`, blobUrl: uploadUrl(p4, "RFP.pdf"), pageText: "RFP." });
    const P4P = await titled(p4, { title: "Pricing Form.pdf", source: "upload", contentHash: `h_p4p_${stamp}`, blobUrl: uploadUrl(p4, "Pricing.pdf"), pageText: "Pricing." });
    const P4G = await titled(p4, { title: "China Supplier Sourcing Brief v1", source: "generated", contentHash: `h_p4g_${stamp}`, blobUrl: generatedUrl(p4, "china_supplier_brief-v1-1764000000000.pdf"), pageText: "Brief." });
    const oldFp = computePackageFingerprint([
      { documentId: P4U, contentHash: `h_p4u_${stamp}` },
      { documentId: P4P, contentHash: `h_p4p_${stamp}` },
      { documentId: P4G, contentHash: `h_p4g_${stamp}` },
    ]);
    const oldRun = await db.tenderAnalysisRun.create({
      data: {
        orgId: ORG, projectId: p4, status: "REVIEW_REQUIRED", runKind: "FULL", idempotencyKey: `f19-old-${stamp}`, sourceHashFingerprint: oldFp, createdById: OWNER,
        documents: { create: [
          { documentId: P4U, contentHash: `h_p4u_${stamp}`, role: "PRIMARY" },
          { documentId: P4P, contentHash: `h_p4p_${stamp}`, role: "PRICING" },
          { documentId: P4G, contentHash: `h_p4g_${stamp}`, role: "PRIMARY" },
        ] },
      },
      select: { id: true },
    });
    const res4 = await getRun(p4, oldRun.id);
    const j4 = (await res4.json()) as { documents?: Array<Record<string, unknown>> };
    const docs4 = j4.documents ?? [];
    const byId4 = new Map(docs4.map((d) => [String(d.documentId), d] as const));
    ok(res4.status === 200 && byId4.get(P4G)?.roleLabel === "不是上传的招标文件（重新分析后不再纳入）" && byId4.get(P4G)?.role === "PRIMARY", "旧分析文件列表：生成简报标「不是上传的招标文件（重新分析后不再纳入）」，记录的角色值不改", docs4);
    ok(byId4.get(P4U)?.roleLabel === "主文件" && byId4.get(P4P)?.roleLabel === "报价", "旧分析文件列表：两份上传文件的标签与改动前相同（主文件 / 报价）", docs4);
    ok(docs4.length === 3 && docs4.every((d) => Object.keys(d).sort().join() === "documentId,pageCount,role,roleLabel,title"), "分析详情接口的 documents 每项字段与改动前相同，没有来源、存储地址、指纹或正文", docs4.map((d) => Object.keys(d)));
    const brief4 = await getExecutiveBrief(p4, "tender");
    ok(brief4.runId === oldRun.id && brief4.stale === true, "旧分析（等待审核）清单里有生成文件、上传文件没变：当前指纹与它不同，执行摘要显示过期", { runId: brief4.runId, stale: brief4.stale });
    await db.tenderAnalysisRun.update({ where: { id: oldRun.id }, data: { status: "APPROVED" } });
    const brief4b = await getExecutiveBrief(p4, "tender");
    ok(brief4b.runId === oldRun.id && brief4b.stale === true, "旧分析已批准：同样显示过期", { runId: brief4b.runId, stale: brief4b.stale });
    await db.tenderAnalysisRun.update({ where: { id: oldRun.id }, data: { status: "REVIEW_REQUIRED" } });

    // 自动入队（第 7 组）会给 p4 新建一份分析，放在第 6 组跑 SQL 之后：跑 SQL 时旧分析仍是 p4 最新的一份
    // ══════ 5. 项目情报与备忘录 v2：交给模型的内容 ══════
    console.log("\n[5. 项目情报与备忘录 v2]");
    const pI = await mkProject("intel");
    for (let i = 0; i < 10; i++) {
      await titled(pI, { title: `Generated brief ${i} v1`, source: "generated", contentHash: `h_pi_${i}_${stamp}`, blobUrl: generatedUrl(pI, `g${i}.pdf`), contentText: `GENERATED_MARK_${i} 我方报价 128000 CAD`, pageText: `GENERATED_MARK_${i}` });
    }
    await titled(pI, { title: "供应商报价表 intel.xlsx", source: "quote_import", fileType: "xlsx", contentHash: `h_pi_q_${stamp}`, blobUrl: `/api/files/projects/${pI}/quote-imports/q/1_quote.xlsx`, contentText: "QUOTE_IMPORT_MARK Roller blind,10,12.5" });
    await titled(pI, { title: "RFP Intel.pdf", source: "upload", contentHash: `h_pi_u_${stamp}`, blobUrl: uploadUrl(pI, "RFP.pdf"), contentText: "UPLOAD_MARK REQUEST FOR PROPOSAL. Bidders must submit a bid bond.", pageText: "UPLOAD_MARK" });
    modelPrompts.length = 0;
    await generateProjectIntelligence(pI).catch(() => undefined);
    const intelPrompts = [...modelPrompts];
    ok(intelPrompts.length > 0 && intelPrompts[0]!.includes("UPLOAD_MARK"), "项目情报：先建 10 份生成文件再建 1 份上传，交给模型的提示里仍有上传文件（10 个名额不被生成文件占掉）", { n: intelPrompts.length, head: (intelPrompts[0] ?? "").slice(0, 200) });
    ok(intelPrompts.length > 0 && !intelPrompts.some((p) => /GENERATED_MARK|我方报价|QUOTE_IMPORT_MARK/.test(p)), "项目情报：所有模型请求里都没有生成文件与报价导入的正文", intelPrompts.map((p) => p.slice(0, 120)));

    const pM = await mkProject("memo");
    await titled(pM, { title: "RFP Memo.pdf", source: "upload", contentHash: `h_pm_u_${stamp}`, blobUrl: uploadUrl(pM, "RFP.pdf"), pageText: "UPLOAD_MARK RFP text. Bidders must submit a bid bond." });
    await titled(pM, { title: "Legacy RFP Memo.pdf", contentHash: `h_pm_l_${stamp}`, blobUrl: uploadUrl(pM, "Legacy.pdf"), pageText: "LEGACY_MARK legacy tender text." });
    await titled(pM, { title: "内部项目分析 memo v1", source: "generated", contentHash: `h_pm_g_${stamp}`, blobUrl: generatedUrl(pM, "internal_analysis-v1-1.pdf"), pageText: "GENERATED_MARK 我方报价：128000 CAD" });
    await titled(pM, { title: "Quotation memo · PDF #1", source: "generated_customer_quotation", contentHash: `h_pm_c_${stamp}`, blobUrl: generatedUrl(pM, "customer-quotation-q-v1-1.pdf"), pageText: "QUOTATION. Total 128,000 CAD." });
    await titled(pM, { title: "供应商报价表 memo.xlsx", source: "quote_import", fileType: "xlsx", contentHash: `h_pm_q_${stamp}`, blobUrl: `/api/files/projects/${pM}/quote-imports/q/1_quote.xlsx`, pageText: "Item,Qty,Unit Price\nRoller blind,10,12.5" });
    const runM = await db.tenderAnalysisRun.create({ data: { orgId: ORG, projectId: pM, status: "REVIEW_REQUIRED", runKind: "FULL", idempotencyKey: `f19-memo-${stamp}`, sourceHashFingerprint: "fixture", createdById: OWNER }, select: { id: true } });
    const memoPrompts: string[] = [];
    const fakeInvoker = async (req: { userPrompt: string }) => {
      memoPrompts.push(req.userPrompt);
      throw new Error("fix19 fake invoker: stop after the first chunk");
    };
    await runMemoV2Step({ projectId: pM, runId: runM.id, deadlineMs: Date.now() + 10 * 60_000, invoker: fakeInvoker as never, fetchImpl: (() => { throw new Error("no network in tests"); }) as never }).catch(() => undefined);
    const memoAll = memoPrompts.join("\n");
    ok(memoPrompts.length > 0 && memoAll.includes("UPLOAD_MARK") && memoAll.includes("LEGACY_MARK"), "备忘录 v2：深读提示里有上传文件与兜底纳入的旧上传的页面", memoPrompts.map((p) => p.slice(0, 200)));
    ok(memoPrompts.length > 0 && !/GENERATED_MARK|我方报价|Total 128,000|Roller blind/.test(memoAll), "备忘录 v2：深读提示里没有生成文件（我方报价）、客户报价合计与报价导入的供应商单价", memoPrompts.map((p) => p.slice(0, 200)));

    // ══════ 6. 生产只读核对 SQL：口径与判定函数相同，输出不含文件标题 ══════
    console.log("\n[6. 生产只读核对 SQL]");
    if (spawnSync("psql", ["--version"]).status !== 0) {
      console.log("  ⏭  本机没有 psql，跳过这一组");
    } else {
      const url = process.env.DATABASE_URL!.replace(/\?.*$/, "");
      const run = spawnSync("psql", ["-X", "-A", "-t", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-f", SQL_FILE, url], { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
      ok(run.status === 0, "核对文件整个跑完、中途不报错（ON_ERROR_STOP）", { status: run.status, stderr: run.stderr?.slice(0, 600) });
      const out = run.stdout || "";
      const rows = out.split("\n").map((l) => l.split("\t")).filter((f) => ["1", "2", "3", "4"].includes(f[0]));
      const mine = projectIds;
      const sec2 = rows.filter((f) => f[0] === "2" && mine.includes(f[2]));
      ok(sameSet(sec2.map((f) => f[1]), [L1, L4, L5, (await db.projectDocument.findFirst({ where: { projectId: pM, title: "Legacy RFP Memo.pdf" }, select: { id: true } }))!.id]) && !sec2.some((f) => f[1] === L7 || f[1] === L8), "第 2 条恰好列出被兜底纳入的旧行（与判定函数同一口径：/generated/ 下的、没有存储内容的外部链接不列，存储地址为空串、指纹只有空格的也不列）", sec2);
      const sec3 = rows.filter((f) => f[0] === "3" && mine.includes(f[2]));
      const sec3ByProject = new Map(sec3.map((f) => [f[2], f] as const));
      ok(sec3ByProject.has(p4) && sec3ByProject.get(p4)![6] === "1" && sec3ByProject.get(p4)![7] === "generated/PRIMARY" && sec3ByProject.get(p4)![8] === P4G, "第 3 条列出旧分析纳入生成简报的项目：1 份、「generated/PRIMARY」、文件编号", sec3ByProject.get(p4));
      ok(!sec3ByProject.has(p2) && !sec3ByProject.has(p1), "第 3 条不列只纳入了上传文件或兜底旧行的项目（兜底纳入的旧行算上传）", sec3.map((f) => f[2]));
      const sec4 = rows.filter((f) => f[0] === "4" && mine.includes(f[1]));
      ok(sameSet(sec4.map((f) => f[1]), [p1, p2, p3b]), "第 4 条列出有可分析类型、没有存储内容的外部链接的项目", sec4);
      const leaked = [...fixtureTitles].filter((t) => out.includes(t));
      ok(leaked.length === 0 && !out.includes("/api/files/") && !out.includes("bidtogo.example"), "核对的输出里没有任何文件标题、存储地址或链接原文", leaked);
    }

    // ══════ 7. 旧流程自动入队对受影响项目只多建一份 ══════
    console.log("\n[7. 旧流程自动入队]");
    const autoEnv = { ...process.env, TENDER_AUTO_PACKAGE_ANALYSIS_ENABLED: "true" };
    const runsBefore = await db.tenderAnalysisRun.count({ where: { projectId: p4 } });
    const auto1 = await enqueueTenderPackageIfReady({ projectId: p4, userId: OWNER, orgId: ORG, trigger: "fix19-test", env: autoEnv });
    const autoDocs = auto1.runId ? (await db.tenderAnalysisRunDocument.findMany({ where: { runId: auto1.runId }, select: { documentId: true } })).map((d) => d.documentId) : [];
    ok(runsBefore === 1 && auto1.enqueued === true && auto1.documentCount === 2 && sameSet(autoDocs, [P4U, P4P]), "旧流程自动入队（没改派一键分析）：给受影响项目新建一份只含两份上传文件的完整分析", { runsBefore, auto1, autoDocs });
    const auto2 = await enqueueTenderPackageIfReady({ projectId: p4, userId: OWNER, orgId: ORG, trigger: "fix19-test", env: autoEnv });
    const runsAfter = await db.tenderAnalysisRun.count({ where: { projectId: p4 } });
    ok(auto2.enqueued === false && auto2.reason === "idempotent_reuse" && auto2.runId === auto1.runId && runsAfter === 2, "这一份还在进行时再触发自动入队：复用它，不再新建（项目共 2 份）", { auto2, runsAfter });
  } finally {
    for (const projectId of projectIds) {
      await db.tenderAnalysisRun.deleteMany({ where: { projectId } }).catch(() => undefined);
      await db.bidIntelligenceRoom.deleteMany({ where: { projectId } }).catch(() => undefined);
      await db.project.delete({ where: { id: projectId } }).catch((e) => console.error("cleanup", projectId, e instanceof Error ? e.message.slice(0, 200) : e));
    }
    await db.organizationMember.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.organization.delete({ where: { id: ORG } }).catch(() => undefined);
    await db.user.delete({ where: { id: OWNER } }).catch(() => undefined);
    fs.rmSync(storeDir, { recursive: true, force: true });
    await db.$disconnect();
    modelServer.close();
  }

  console.log(`\nFIX-19 package source DB: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
