/**
 * FIX-19 系统生成的文件不进招标文件包——真实 DB（隔离库）
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated \
 *   npx tsx src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不调模型、不发邮件、不访问外部存储
 * （本地存储目录指到本测试独有的临时目录，结束时删掉）。
 *
 * 口径（协调会话 2026-11-29 按推荐定，Lucas 授权）：白名单 + 旧数据兜底，见 src/lib/files/document-source.ts。
 * 覆盖：12-3 复现（生成简报被判主文件）、内部项目分析 / 客户报价 / 报价导入 / 投标准备清单 / 外部链接不进包、
 * 不读不补写生成文件的指纹、就绪与指纹、覆盖计数、agent 技能清单、旧流程入队、执行摘要过期、
 * 旧分析文件列表的标签，以及旧数据兜底（external_link 有存储内容且不在系统目录 → 进包）。
 */
import fs from "node:fs";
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

async function main() {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "fix19-blobs-"));
  process.env.PRODUCT_CONTENT_LOCAL_STORE = "1";
  process.env.PRODUCT_CONTENT_LOCAL_STORE_DIR = storeDir;

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { putPrivateBlob } = await import("@/lib/files/blob-access");
  const { getTenderPackageDocuments, computePackageFingerprint, detectMultiplePrimaryWarning } = await import("../package");
  const { getTenderPackageReadiness } = await import("../package-ready");
  const { getPackageCoverage } = await import("../package-coverage");
  const { enqueueTenderPackageAnalysis } = await import("../enqueue-package");
  const { buildAnalyzerInputForRun } = await import("../v2-persist");
  const { getExecutiveBrief } = await import("../executive-brief");
  const { loadTenderPackageInventory } = await import("@/lib/tender-understanding/load-package");
  const { buildTenderPackage, TENDER_PACKAGE_COMPLETE } = await import("@/lib/tender-understanding/package-input");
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
  };
  async function mkDoc(projectId: string, d: DocInput) {
    const doc = await db.projectDocument.create({
      data: {
        projectId,
        title: d.title,
        url: d.url ?? d.blobUrl ?? "",
        blobUrl: d.blobUrl ?? null,
        fileType: d.fileType ?? "pdf",
        parseStatus: d.parseStatus ?? "done",
        contentHash: d.contentHash ?? null,
        pageCount: d.pageText ? 1 : null,
        ...(d.source ? { source: d.source } : {}),
        uploadedById: OWNER,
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

  try {
    // ══════ 1. 12-3 复现：两份上传 + 生成简报（有指纹）+ 内部项目分析 + 客户报价 + 报价导入 + 外部链接 + 投标准备清单 ══════
    console.log("\n[1. 12-3 复现]");
    const p1 = await mkProject("12-3");
    const U1 = await mkDoc(p1, { title: "RFP Window Coverings.pdf", source: "upload", contentHash: `h_rfp_${stamp}`, blobUrl: uploadUrl(p1, "RFP.pdf"), pageText: "REQUEST FOR PROPOSAL - Window Coverings. Bidders must submit a bid bond of 10%." });
    const U2 = await mkDoc(p1, { title: "Pricing Form.pdf", source: "upload", contentHash: `h_price_${stamp}`, blobUrl: uploadUrl(p1, "Pricing.pdf"), pageText: "PRICING FORM. Item, Qty, Unit Price." });
    const G1 = await mkDoc(p1, { title: "China Supplier Sourcing Brief v1", source: "generated", contentHash: `h_brief_${stamp}`, blobUrl: generatedUrl(p1, "china_supplier_brief-v1-1764000000000.pdf"), pageText: "China Supplier Sourcing Brief. Suppliers must quote FOB Ningbo." });
    const G2 = await mkDoc(p1, { title: "内部项目分析 v1", source: "generated", contentHash: `h_internal_${stamp}`, blobUrl: generatedUrl(p1, "internal_analysis-v1-1764000000000.pdf"), pageText: "内部项目分析\n我方报价：128000 CAD\n中标价：119500 CAD\n预估金额：150000 CAD" });
    const CQ = await mkDoc(p1, { title: "Quotation Q-0001 R0 · PDF #1", source: "generated_customer_quotation", contentHash: `h_cq_${stamp}`, blobUrl: generatedUrl(p1, "customer-quotation-q1-v1-1764000000000.pdf"), pageText: "QUOTATION. Total 128000 CAD." });
    const QI = await mkDoc(p1, { title: "供应商报价表.xlsx", source: "quote_import", fileType: "xlsx", contentHash: `h_qi_${stamp}`, blobUrl: `/api/files/projects/${p1}/quote-imports/q1/1764000000000_quote.xlsx`, pageText: "Item,Qty,Unit Price\nRoller blind,10,120" });
    const E1 = await mkDoc(p1, { title: "Tender Notice.pdf", source: "external_link", parseStatus: "pending", url: "https://bidtogo.example/notice.pdf" });
    const CK = await mkDoc(p1, { title: "投标准备清单", source: "ai_checklist", fileType: "json", url: "internal://bid-checklist" });
    const G3url = await putReal(`projects/${p1}/generated/owner_clarification-v1-1764000000000.pdf`, "RFI questions");
    const G3 = await mkDoc(p1, { title: "RFI 问题清单（中英） v1", source: "generated", blobUrl: G3url, contentHash: null });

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

    const ready1 = await getTenderPackageReadiness(p1);
    ok(ready1.ready === true && ready1.documentCount === 2, "就绪：已就绪、文件数 2（待解析的外部链接、生成文件不挡）", ready1);

    const expectFp = computePackageFingerprint([{ documentId: U1, contentHash: `h_rfp_${stamp}` }, { documentId: U2, contentHash: `h_price_${stamp}` }]);
    ok(computePackageFingerprint(pkg1) === expectFp, "当前文件包指纹只由两份上传文件算出", { got: computePackageFingerprint(pkg1), expectFp });

    const cov1 = await getPackageCoverage(p1, null);
    ok(cov1.uploaded === 2 && cov1.eligible === 2 && cov1.excludedFiles.length === 0, "覆盖清单：上传 2，系统文件不进排除明细", cov1);

    const inv1 = await loadTenderPackageInventory(p1);
    const tp1 = buildTenderPackage({ projectId: p1, inventory: inv1 });
    const sysExcluded = tp1.manifest.filter((m) => m.exclusionReason === "SYSTEM_GENERATED").map((m) => m.documentId);
    ok(sameSet(tp1.includedDocuments.map((d) => d.documentId), [U1, U2]) && sameSet(sysExcluded, [G1, G2, CQ, QI, E1, CK, G3]), "agent「标书分析」技能：清单只纳入两份上传文件，其余 7 份标排除（SYSTEM_GENERATED）", { included: tp1.includedDocuments.map((d) => d.documentId), sysExcluded });
    ok(tp1.completeness.status === TENDER_PACKAGE_COMPLETE && tp1.completeness.counts.TENDER_RELEVANT_DOCUMENTS === 2 && tp1.completeness.counts.TOTAL_DOCUMENTS === 9, "agent 技能完整性：完整，相关文档 2、总文件 9", tp1.completeness);

    const enq1 = await enqueueTenderPackageAnalysis({ projectId: p1, orgId: ORG, userId: OWNER });
    const runDocs1 = enq1.runId ? (await db.tenderAnalysisRunDocument.findMany({ where: { runId: enq1.runId }, select: { documentId: true } })).map((r) => r.documentId) : [];
    ok(enq1.enqueued === true && enq1.documentCount === 2 && sameSet(runDocs1, [U1, U2]) && !enq1.classificationWarning, "旧流程入队：新建的分析只含两份上传文件，没有分类歧义提示", { enq1, runDocs1 });
    const input1 = enq1.runId ? await buildAnalyzerInputForRun(enq1.runId) : null;
    const corpus1 = (input1?.documents ?? []).flatMap((d) => d.pages.map((p) => p.contentText)).join("\n");
    ok(!!input1 && input1.documents.length === 2 && !corpus1.includes("我方报价") && !corpus1.includes("中标价") && !corpus1.includes("Sourcing Brief"), "按清单交给分析器的页面里没有内部项目分析（我方报价 / 中标价）与生成简报的页面", corpus1.slice(0, 300));

    if (enq1.runId) await db.tenderAnalysisRun.update({ where: { id: enq1.runId }, data: { status: "REVIEW_REQUIRED" } });
    await mkDoc(p1, { title: "投标分析师备忘录 v1", source: "generated", contentHash: `h_memo_${stamp}`, blobUrl: generatedUrl(p1, "analyst_memo-v1-1764000000001.pdf"), pageText: "Analyst memo." });
    const brief1 = await getExecutiveBrief(p1, "tender");
    ok(brief1.runId === enq1.runId && brief1.stale === false, "分析完成之后再生成文件：当前指纹仍等于这份分析的指纹，执行摘要不显示过期", { runId: brief1.runId, stale: brief1.stale });

    // ══════ 2. 旧数据兜底：2026-08-25 之前的真上传可能落成 external_link ══════
    console.log("\n[2. 旧数据兜底]");
    const p2 = await mkProject("legacy");
    const L1 = await mkDoc(p2, { title: "Old RFP Window Coverings.pdf", contentHash: `h_l1_${stamp}`, blobUrl: uploadUrl(p2, "OldRFP.pdf"), pageText: "REQUEST FOR PROPOSAL (2026-07). Bidders must comply." });
    const L2url = await putReal(`projects/${p2}/generated/internal_analysis-v1-1750000000000.pdf`, "old generated");
    const L2 = await mkDoc(p2, { title: "Old internal analysis.pdf", blobUrl: L2url, contentHash: null });
    const L3 = await mkDoc(p2, { title: "Tender Notice (BidToGo).pdf", parseStatus: "pending", url: "https://bidtogo.example/legacy.pdf" });
    const L4 = await mkDoc(p2, { title: "Old Pricing Form.pdf", contentHash: `h_l4_${stamp}`, url: "https://blob.test/legacy/pricing.pdf", pageText: "PRICING FORM." });
    const srcRows = await db.projectDocument.findMany({ where: { projectId: p2 }, select: { source: true } });
    ok(srcRows.length === 4 && srcRows.every((r) => r.source === "external_link"), "夹具不写来源 → 落库默认 external_link（与 2026-08-25 之前可能的上传同形）", srcRows);

    let strictErr2: unknown = null;
    let pkg2: Awaited<ReturnType<typeof getTenderPackageDocuments>> = [];
    try { pkg2 = await getTenderPackageDocuments(p2, { failOnMissingHash: true }); } catch (e) { strictErr2 = e instanceof Error ? e.message : String(e); }
    ok(strictErr2 === null && sameSet(pkg2.map((d) => d.documentId), [L1, L4]), "兜底：external_link + 有存储地址或指纹 + 不在系统目录 → 进包；没有存储内容的外部链接、/generated/ 下的不进，也不报缺指纹", { strictErr2, got: pkg2.map((d) => d.documentId), L1, L2, L3, L4 });
    const l2After = await db.projectDocument.findUnique({ where: { id: L2 }, select: { contentHash: true } });
    ok(l2After?.contentHash === null, "兜底：/generated/ 下的 external_link 不读存储、不补写指纹", l2After);
    const ready2 = await getTenderPackageReadiness(p2);
    ok(ready2.ready === true && ready2.documentCount === 2, "兜底：就绪为已就绪、文件数 2（待解析的真外部链接不挡）", ready2);
    const cov2 = await getPackageCoverage(p2, null);
    ok(cov2.uploaded === 2, "兜底：覆盖清单「上传 2」与选包一致", cov2);
    const tp2 = buildTenderPackage({ projectId: p2, inventory: await loadTenderPackageInventory(p2) });
    ok(sameSet(tp2.includedDocuments.map((d) => d.documentId), [L1, L4]) && tp2.manifest.find((m) => m.documentId === L2)?.exclusionReason === "SYSTEM_GENERATED" && tp2.manifest.find((m) => m.documentId === L3)?.exclusionReason === "SYSTEM_GENERATED", "兜底：agent 技能清单与选包同一口径", tp2.manifest.map((m) => [m.title, m.exclusionReason]));

    // ══════ 3. 只有系统文件 ══════
    console.log("\n[3. 只有系统文件]");
    const p3 = await mkProject("system-only");
    await mkDoc(p3, { title: "China Supplier Sourcing Brief v1", source: "generated", contentHash: `h_p3g_${stamp}`, blobUrl: generatedUrl(p3, "china_supplier_brief-v1-1764000000000.pdf"), pageText: "Brief." });
    await mkDoc(p3, { title: "投标准备清单", source: "ai_checklist", fileType: "json", url: "internal://bid-checklist" });
    const pkg3 = await getTenderPackageDocuments(p3);
    const ready3 = await getTenderPackageReadiness(p3);
    const enq3 = await enqueueTenderPackageAnalysis({ projectId: p3, orgId: ORG, userId: OWNER });
    const runs3 = await db.tenderAnalysisRun.count({ where: { projectId: p3 } });
    ok(pkg3.length === 0 && !ready3.ready && ready3.code === "NO_PACKAGE_DOCUMENTS", "只有生成文件和投标准备清单：文件包为空，就绪为「没有文件包」", { pkg3: pkg3.length, ready3 });
    ok(enq3.enqueued === false && enq3.reason === "no_package_documents" && runs3 === 0, "只有系统文件：旧流程入队原因为「没有文件包」，不建分析记录", { enq3, runs3 });

    // ══════ 4. 已经纳入生成文件的旧分析：标签与过期 ══════
    console.log("\n[4. 旧分析]");
    const p4 = await mkProject("old-run");
    const P4U = await mkDoc(p4, { title: "RFP Window Coverings.pdf", source: "upload", contentHash: `h_p4u_${stamp}`, blobUrl: uploadUrl(p4, "RFP.pdf"), pageText: "RFP." });
    const P4P = await mkDoc(p4, { title: "Pricing Form.pdf", source: "upload", contentHash: `h_p4p_${stamp}`, blobUrl: uploadUrl(p4, "Pricing.pdf"), pageText: "Pricing." });
    const P4G = await mkDoc(p4, { title: "China Supplier Sourcing Brief v1", source: "generated", contentHash: `h_p4g_${stamp}`, blobUrl: generatedUrl(p4, "china_supplier_brief-v1-1764000000000.pdf"), pageText: "Brief." });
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
    ok(brief4.runId === oldRun.id && brief4.stale === true, "旧分析清单里有生成文件、上传文件没变：当前指纹与它不同，执行摘要显示过期", { runId: brief4.runId, stale: brief4.stale });
  } finally {
    for (const projectId of projectIds) {
      await db.tenderAnalysisRun.deleteMany({ where: { projectId } }).catch(() => undefined);
      await db.project.delete({ where: { id: projectId } }).catch(() => undefined);
    }
    await db.organizationMember.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.organization.delete({ where: { id: ORG } }).catch(() => undefined);
    await db.user.delete({ where: { id: OWNER } }).catch(() => undefined);
    fs.rmSync(storeDir, { recursive: true, force: true });
    await db.$disconnect();
  }

  console.log(`\nFIX-19 package source DB: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
