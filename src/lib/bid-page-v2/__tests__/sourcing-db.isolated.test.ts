/**
 * BIDPAGE-2 第 ① 步「找供应商、询价」——真实 DB（隔离库）经真实路由处理函数
 * （openspec change bid-page-sourcing-step：spec tender/bid-page-sourcing 各条的接口部分；tender/rfq-web-entry「新页面开着时询价入口多给的内容」；
 *  tender/rfq-supplier-attachment 与 tender/supplier-identity-guard 的「新页面开关开着」场景；「开关关着时零变化」的入口响应）
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture（虚构组织 / 用户 / 供应商、@fixture.test 邮箱、合成金额）。
 *
 * - 全局 fetch 在 import 任何模块之前换成计数器（任何出网都记一次并抛错），结尾断言整份测试 0 次：不发信、不检索、不调模型。
 * - PDF 生成函数与发信函数是注入的假函数；经 Muse 批准的那两张卡在发信前就因附件命中招标身份被拒（发信 0 次）。
 * - 「改动前」的询价入口响应：按 main 上入口路由的写法（`git show origin/main:'src/app/api/projects/[id]/tender-rfq/entry/route.ts'`）
 *   在测试里重算——loadRfqWebEntry 不传 includeProjectSuppliers + loadRfqApprovalInfo + loadRfqSendEmails 的拼法——再与路由逐字节比对。
 * - 「改动前」的说明：取纯模块里的原常量 / 原函数（web-entry-pure、attachment-view，这两个文件本 change 不改，sha256 由 sourcing.test.ts 钉住）。
 */
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 BIDPAGE-2 第 ① 步找供应商、询价 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "BIDPAGE-2 第 ① 步找供应商、询价 隔离库测试" });

// 任何出网都记一次并失败（在 import 任何业务模块之前装好）
let netCalls = 0;
const netUrls: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  netCalls += 1;
  netUrls.push((typeof input === "string" ? input : ((input as { url?: string })?.url ?? String(input))).slice(0, 120));
  throw new Error("隔离库测试里不许出网");
}) as unknown as typeof fetch;

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : ""); }
}

type Quote = { unitPrice: number | null; totalPrice: number | null; currency: string };
type Row = { supplierId: string; name: string; source: string; inUse: boolean; reason: string | null; supplierInactive: boolean; inquiry: { code: string; detail: string | null }; emailReady: boolean; quote?: Quote | null };
type View = { rows: Row[]; canEdit: boolean; canViewAmounts: boolean; supplierSearch: { enabled: true } | null; sourcingSummary: { poolCount: number | null } | null; workspaceHref: string };
type Res = { status: number; text: string; body: Record<string, unknown>; reads: number };
type EntryBody = {
  available?: boolean;
  state: { enabled: boolean; reason: string | null; message: string; action: { label: string; href: string } | null; warnings: string[] };
  suppliers: Array<{ id: string; ready: boolean }>;
  pendingSends: Array<{ actionId: string }>;
  bidPage?: { hasCloseDate: boolean };
};
type UserMsg = { message: string; action: { label: string; href: string } | null };

async function main() {
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { getCurrentUser } = await import("@/lib/auth");
  const { seedOrgAuthorizationProfiles } = await import("@/lib/authorization/seed-org-profiles");
  const suppliersRoute = await import("@/app/api/projects/[id]/bid-page/suppliers/route");
  const supplierRoute = await import("@/app/api/projects/[id]/bid-page/suppliers/[supplierId]/route");
  const entryRoute = await import("@/app/api/projects/[id]/tender-rfq/entry/route");
  const roundsRoute = await import("@/app/api/projects/[id]/tender-rfq/rounds/route");
  const previewRoute = await import("@/app/api/projects/[id]/tender-rfq/attachment/route");
  const sourcingRoute = await import("@/app/api/projects/[id]/tender-intel/sourcing/route");
  const { SOURCING_TEXT, SOURCE_ZH, matchedExistingZh, alreadyLinkedZh, addedZh, supplierStatusZh, inquiryStatusZh } = await import("../sourcing/contract");
  const { requirementsTabCopyV2 } = await import("../sourcing/copy");
  const { loadRfqWebEntry } = await import("@/lib/tender-rfq/web-entry");
  const { loadRfqApprovalInfo, loadRfqSendEmails } = await import("@/lib/tender-rfq/web-entry-approval");
  const { rfqErrorToUserMessage } = await import("@/lib/tender-rfq/web-entry-pure");
  const { prepareRfqRound } = await import("@/lib/tender-rfq/service");
  const { execTenderSendRfq } = await import("@/lib/tender-rfq/execute");
  const { __setRfqAttachmentPdfRendererForTest, rebuildRfqAttachment } = await import("@/lib/tender-rfq/attachment-service");
  const { rfqAttachmentFailedMessageZh, rfqAttachmentIdentityExecZh, RFQ_ATTACHMENT_IDENTITY_CARD_ZH } = await import("@/lib/tender-rfq/attachment-view");
  const { describeIdentityHits } = await import("@/lib/bid-workflow/project-identity-deny");
  const { TENDER_SEND_RFQ_TYPE } = await import("@/lib/tender-rfq/types");
  const { maybeAutoSupplierRun } = await import("@/lib/tender-intel/auto-supplier-run");
  const { handleMuseCommand } = await import("@/lib/muse-bridge/router");
  const { MUSE_BRIDGE_CONTRACT_VERSION } = await import("@/lib/muse-bridge/contract");
  type Payload = import("@/lib/tender-rfq/types").TenderSendRfqPayload;
  type MuseEnvelope = import("@/lib/muse-bridge/contract").MuseCommandEnvelope;

  console.log("BIDPAGE-2 第 ① 步「找供应商、询价」——隔离库");
  const stamp = Date.now().toString(36);
  const OWNER = `bp2owner_${stamp}`, PADMIN = `bp2padmin_${stamp}`, VIEWER = `bp2viewer_${stamp}`, FINVIEW = `bp2fin_${stamp}`;
  const EXOWNER = `bp2ex_${stamp}`, ORGMATE = `bp2mate_${stamp}`, OUTSIDER = `bp2out_${stamp}`;
  /** 平台超级管理员，不是任何组织的成员 */
  const SUPER = `bp2super_${stamp}`;
  const USERS = [OWNER, PADMIN, VIEWER, FINVIEW, EXOWNER, ORGMATE, OUTSIDER, SUPER];
  const ORG = `bp2org_${stamp}`, ORG_B = `bp2orgb_${stamp}`, ORG_C = `bp2orgc_${stamp}`;
  const ORGS = [ORG, ORG_B, ORG_C];
  const email = (id: string) => `${id}@fixture.test`;
  const MAILBOX = `mailbox_${stamp}@fixture.test`;
  const DAY = 86_400_000;
  const ENV_KEYS = [
    "TENDER_BID_PAGE_V2_ENABLED", "TENDER_BID_PAGE_V2_ORG_ALLOWLIST", "SUPPLIER_INTEL_ENABLED", "SUPPLIER_INTEL_ORG_ALLOWLIST",
    "TENDER_AUTO_SUPPLIER_RUN_ENABLED", "TENDER_AUTO_SUPPLIER_RUN_ORG_ALLOWLIST", "TENDER_RFQ_ATTACHMENT_ENABLED", "TENDER_RFQ_ATTACHMENT_ORG_ALLOWLIST",
    "TENDER_EXTERNAL_INTEL_ENABLED", "TAVILY_API_KEY", "MUSE_BRIDGE_INTENTS", "MUSE_BRIDGE_ORG_ALLOWLIST", "TENDER_RFQ_AUTO_DRAFT_ENABLED",
    "TENDER_RFQ_SUPPLIER_GROUPS_ENABLED", "TENDER_RFQ_FOLLOWUP_PREAPPROVAL_ENABLED", "TENDER_QUOTE_ENGINE_ENABLED", "T4_AWARD_INTELLIGENCE_SCHEMA_READY",
  ];
  for (const k of ENV_KEYS) delete process.env[k];
  const v2On = (allowlist?: string) => {
    process.env.TENDER_BID_PAGE_V2_ENABLED = "1";
    if (allowlist === undefined) delete process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST;
    else process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST = allowlist;
  };
  const v2Off = () => { delete process.env.TENDER_BID_PAGE_V2_ENABLED; delete process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST; };

  const projectIds: string[] = [];
  let seq = 0;
  type ReqIn = { text: string; zh?: string; status?: string; category?: string };
  async function mkProject(o: {
    orgId?: string; ownerId?: string; workDomain?: string; closeDate?: Date | null; name?: string; clientOrganization?: string | null;
    reqs?: ReqIn[]; runStatus?: string; risks?: boolean; members?: Array<[string, string]>;
  } = {}): Promise<{ id: string; runId: string | null }> {
    seq += 1;
    const id = `bp2proj_${stamp}_${seq}`;
    projectIds.push(id);
    const orgId = o.orgId ?? ORG;
    await db.project.create({
      data: {
        id, name: o.name ?? `合成招标项目 ${stamp}-${seq}`, orgId, ownerId: o.ownerId ?? OWNER, workDomain: o.workDomain ?? "tender", intakeStatus: "dispatched",
        closeDate: o.closeDate === undefined ? new Date(Date.now() + 30 * DAY) : o.closeDate, clientOrganization: o.clientOrganization ?? null,
      },
    });
    // PADMIN：项目管理员（能编辑、没有财务查看权）；VIEWER：只读；FINVIEW：操作员 + 财务查看权
    const members = o.members ?? (orgId === ORG ? ([[PADMIN, "project_admin"], [VIEWER, "viewer"], [FINVIEW, "operator"]] as Array<[string, string]>) : []);
    for (const [u, role] of members) await db.projectMember.create({ data: { projectId: id, userId: u, role, status: "active" } });
    if (!o.reqs) return { id, runId: null };
    const run = await db.tenderAnalysisRun.create({ data: { orgId, projectId: id, status: o.runStatus ?? "APPROVED", idempotencyKey: `bp2-${stamp}-run-${seq}`, sourceHashFingerprint: "fixture", createdById: o.ownerId ?? OWNER } });
    if (o.risks) await db.tenderAnalysisSection.create({ data: { runId: run.id, sectionKey: "RISKS", contentZh: "无", structuredJson: { risks: [] } } });
    for (const [i, r] of o.reqs.entries()) {
      await db.tenderExtractedRequirement.create({
        data: { projectId: id, analysisRunId: run.id, requirementCode: `R-${String(i + 1).padStart(3, "0")}`, category: r.category ?? "PRODUCT", originalRequirement: r.text, chineseTranslation: r.zh ?? `示例要求 ${i + 1}`, mandatory: true, reviewStatus: r.status ?? "CONFIRMED" },
      });
    }
    return { id, runId: run.id };
  }
  let sseq = 0;
  const supplierContacts: string[] = [];
  const mkSupplier = async (label: string, o: { orgId?: string; email?: string | null; status?: string; source?: string | null; updatedAt?: Date } = {}) => {
    sseq += 1;
    const contactEmail = o.email === undefined ? `s${sseq}-${stamp}@fixture.test` : o.email;
    const phone = `+1 555 ${sseq} ${stamp}`;
    const notes = `内部备注 ${label} ${stamp}`;
    if (contactEmail) supplierContacts.push(contactEmail);
    supplierContacts.push(phone, notes);
    const s = await db.supplier.create({
      data: { orgId: o.orgId ?? ORG, name: `合成供应商${label}-${stamp}`, contactEmail, contactName: `联系人${label}`, contactPhone: phone, notes, status: o.status ?? "active", source: o.source ?? null, createdById: OWNER, ...(o.updatedAt ? { updatedAt: o.updatedAt } : {}) },
    });
    return s.id;
  };
  const mkLink = (projectId: string, supplierId: string, role = "candidate", o: { reason?: string | null; selected?: boolean; createdAt?: Date } = {}) =>
    db.projectSupplierLink.create({ data: { orgId: ORG, projectId, supplierId, role, rejectReason: o.reason ?? null, selected: o.selected ?? false, ...(o.createdAt ? { createdAt: o.createdAt } : {}) } });
  const mkRound = (projectId: string, roundNumber: number, status = "in_progress") =>
    db.projectInquiry.create({ data: { projectId, roundNumber, title: `第 ${roundNumber} 轮`, scope: "fixture", status, createdById: OWNER } });
  const mkItem = (inquiryId: string, supplierId: string, status: string, extra: { createdAt?: Date; unitPrice?: number; totalPrice?: number; currency?: string } = {}) =>
    db.inquiryItem.create({ data: { inquiryId, supplierId, status, createdById: OWNER, ...(status === "pending" ? {} : { sentAt: new Date(Date.now() - 2 * DAY) }), ...extra } });
  let cseq = 0;
  const mkCard = (projectId: string, o: { status: string; round: number; supplierIds: string[]; expiresAt?: Date; type?: string }) =>
    db.pendingAction.create({
      data: {
        type: o.type ?? TENDER_SEND_RFQ_TYPE, title: `合成发询价卡 ${++cseq}`, preview: "fixture", status: o.status, createdById: OWNER, orgId: ORG, projectId,
        payload: { projectId, inquiryId: `fixture-${cseq}`, roundNumber: o.round, items: o.supplierIds.map((supplierId) => ({ supplierId })) },
        expiresAt: o.expiresAt ?? new Date(Date.now() + 72 * 3600_000), idempotencyKey: `bp2-${stamp}-card-${cseq}`,
      },
    });

  // —— 请求：真实路由处理函数；请求体的读取被计数（poison：一读就抛错）——
  const cookies = new Map<string, string>();
  const cookieOf = async (u: string) => {
    if (!cookies.has(u)) cookies.set(u, `qy_session=${await createSession({ sub: u, email: email(u), role: "user" })}`);
    return cookies.get(u)!;
  };
  async function mkReq(url: string, userId: string | null, init: { method?: string; body?: unknown; poison?: boolean } = {}) {
    const headers: Record<string, string> = {};
    if (userId) headers.cookie = await cookieOf(userId);
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const req = new NextRequest(`http://localhost${url}`, { method: init.method ?? "GET", headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
    const t = { reads: 0 };
    for (const m of ["json", "text", "arrayBuffer", "formData", "blob"]) {
      const orig = (req as unknown as Record<string, () => Promise<unknown>>)[m].bind(req);
      Object.defineProperty(req, m, { configurable: true, value: async () => { t.reads += 1; if (init.poison) throw new Error("这个请求的请求体不该被读"); return orig(); } });
    }
    return { req, t };
  }
  const asRes = async (res: Response, t: { reads: number }): Promise<Res> => {
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* 非 JSON */ }
    return { status: res.status, text, body, reads: t.reads };
  };
  const getTable = async (P: string, u: string | null = OWNER) => {
    const { req, t } = await mkReq(`/api/projects/${P}/bid-page/suppliers`, u);
    return asRes(await suppliersRoute.GET(req, { params: Promise.resolve({ id: P }) }), t);
  };
  const view = async (P: string, u: string = OWNER): Promise<View> => {
    const r = await getTable(P, u);
    if (r.status !== 200) throw new Error(`读表失败 ${r.status} ${r.text}`);
    return r.body as unknown as View;
  };
  const addSupplier = async (P: string, body: unknown, u: string | null = OWNER, poison = false) => {
    const { req, t } = await mkReq(`/api/projects/${P}/bid-page/suppliers`, u, { method: "POST", body, poison });
    return asRes(await suppliersRoute.POST(req, { params: Promise.resolve({ id: P }) }), t);
  };
  const patchSupplier = async (P: string, S: string, body: unknown, u: string | null = OWNER, poison = false) => {
    const { req, t } = await mkReq(`/api/projects/${P}/bid-page/suppliers/${S}`, u, { method: "PATCH", body, poison });
    return asRes(await supplierRoute.PATCH(req, { params: Promise.resolve({ id: P, supplierId: S }) }), t);
  };
  const getEntry = async (P: string, u: string = OWNER) => {
    const { req, t } = await mkReq(`/api/projects/${P}/tender-rfq/entry`, u);
    return asRes(await entryRoute.GET(req, { params: Promise.resolve({ id: P }) }), t);
  };
  /** main 上入口路由的整份响应（不传 includeProjectSuppliers、不替换说明、没有 bidPage），按同一写法在这里重算 */
  const mainEntryText = async (P: string, u: string = OWNER): Promise<string> => {
    const { req } = await mkReq(`/api/projects/${P}/tender-rfq/entry`, u);
    const user = await getCurrentUser(req);
    const orgId = (await db.project.findUnique({ where: { id: P }, select: { orgId: true } }))?.orgId;
    if (!user || !orgId) throw new Error("fixture：入口重算缺用户或组织");
    const entry = await loadRfqWebEntry({ projectId: P, orgId, userId: user.id });
    if (!entry.available) return JSON.stringify(entry);
    const actionIds = [...entry.pendingSends.map((p) => p.actionId), ...entry.pendingChases.map((c) => c.actionId)];
    const [approvals, emails] = await Promise.all([loadRfqApprovalInfo(req, user, orgId, actionIds), loadRfqSendEmails(orgId, actionIds)]);
    return JSON.stringify({
      ...entry,
      pendingSends: entry.pendingSends.map((p) => ({ ...p, approval: approvals[p.actionId] ?? null, emails: emails[p.actionId] ?? [] })),
      pendingChases: entry.pendingChases.map((c) => ({ ...c, approval: approvals[c.actionId] ?? null, emails: emails[c.actionId] ?? [] })),
    });
  };
  const postRound = async (P: string, supplierIds: string[], u: string = OWNER) => {
    const { req, t } = await mkReq(`/api/projects/${P}/tender-rfq/rounds`, u, { method: "POST", body: { supplierIds, incoterm: "DDP" } });
    return asRes(await roundsRoute.POST(req, { params: Promise.resolve({ id: P }) }), t);
  };
  const getPreview = async (P: string, actionId: string, u: string = OWNER) => {
    const { req } = await mkReq(`/api/projects/${P}/tender-rfq/attachment?actionId=${encodeURIComponent(actionId)}`, u);
    const res = await previewRoute.GET(req, { params: Promise.resolve({ id: P }) });
    return { status: res.status, text: await res.text() };
  };
  const MUSE_ID = { userId: OWNER, orgId: ORG, role: "user", orgRole: "org_admin" };
  let museSeq = 0;
  const muse = async (command: Record<string, unknown>) =>
    (await handleMuseCommand({ contractVersion: MUSE_BRIDGE_CONTRACT_VERSION, requestId: `bp2-${stamp}-muse-${++museSeq}`, orgId: ORG, museUserRef: `fixture-${stamp}`, command } as unknown as MuseEnvelope, MUSE_ID)) as unknown as { ok: boolean; message: string; errorCode?: string };
  const sends: unknown[] = [];
  const fakeSend = (async (_u: string, m: unknown) => { sends.push(m); return { messageId: `m_${sends.length}`, threadId: `t_${sends.length}_${stamp}` }; }) as never;
  const FONT = "<</Type /Font /BaseFont /AAAAAA+NotoSansSC-Regular>>";
  const okRenderer = async (html: string) => Buffer.from(`%PDF-1.7\n${FONT}\n1 0 obj <</Type /Page>> endobj\n% ${html.length}\n%%EOF`, "latin1");
  const bigRenderer = async () => Buffer.concat([Buffer.from(`%PDF-1.7\n${FONT}\n`), Buffer.alloc(5 * 1024 * 1024)]);

  const auditWhere = () => ({ OR: [{ orgId: { in: ORGS } }, { userId: { in: USERS } }, { projectId: { in: projectIds } }] });
  const snapshot = async () =>
    JSON.stringify({
      suppliers: (await db.supplier.findMany({ where: { orgId: { in: ORGS } }, orderBy: { id: "asc" }, select: { id: true, name: true, status: true, contactEmail: true, updatedAt: true } })).map((s) => [s.id, s.name, s.status, s.contactEmail, s.updatedAt.toISOString()]),
      links: (await db.projectSupplierLink.findMany({ where: { orgId: { in: ORGS } }, orderBy: { id: "asc" }, select: { id: true, supplierId: true, role: true, rejectReason: true, selected: true, updatedAt: true } })).map((l) => [l.id, l.supplierId, l.role, l.rejectReason, l.selected, l.updatedAt.toISOString()]),
      audits: await db.auditLog.count({ where: auditWhere() }),
      actions: (await db.pendingAction.findMany({ where: { orgId: { in: ORGS } }, orderBy: { id: "asc" }, select: { id: true, status: true, updatedAt: true } })).map((a) => [a.id, a.status, a.updatedAt.toISOString()]),
      notifications: await db.notification.count({ where: { OR: [{ userId: { in: USERS } }, { orgId: { in: ORGS } }] } }),
      items: (await db.inquiryItem.findMany({ where: { inquiry: { projectId: { in: projectIds } } }, orderBy: { id: "asc" }, select: { id: true, status: true, updatedAt: true } })).map((i) => [i.id, i.status, i.updatedAt.toISOString()]),
      rounds: await db.projectInquiry.count({ where: { projectId: { in: projectIds } } }),
    });
  const linkAudits = (P: string) => db.auditLog.findMany({ where: { projectId: P, targetType: "project_supplier_link" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const parseJson = (s: string | null): Record<string, unknown> | null => (s ? (JSON.parse(s) as Record<string, unknown>) : null);
  const rowOf = (v: View, id: string) => v.rows.find((r) => r.supplierId === id);

  /** 读表响应的白名单（spec「不输出与不外发的内容」）：返回越界的键 */
  const TOP_KEYS = ["rows", "canEdit", "canViewAmounts", "supplierSearch", "sourcingSummary", "workspaceHref"];
  const ROW_KEYS = ["supplierId", "name", "source", "inUse", "reason", "supplierInactive", "inquiry", "emailReady", "quote"];
  function whitelistProblems(v: Record<string, unknown>, amounts: boolean): string[] {
    const out: string[] = [];
    for (const k of Object.keys(v)) if (!TOP_KEYS.includes(k)) out.push(`top:${k}`);
    for (const k of TOP_KEYS) if (!(k in v)) out.push(`missing:${k}`);
    if (v.supplierSearch !== null && JSON.stringify(v.supplierSearch) !== '{"enabled":true}') out.push("supplierSearch");
    const sum = v.sourcingSummary as Record<string, unknown> | null;
    if (sum !== null && Object.keys(sum).join() !== "poolCount") out.push("sourcingSummary keys");
    if (!amounts && sum !== null) out.push("sourcingSummary without amounts");
    for (const r of v.rows as Array<Record<string, unknown>>) {
      for (const k of Object.keys(r)) if (!ROW_KEYS.includes(k) || (k === "quote" && !amounts)) out.push(`row:${k}`);
      if (amounts && !("quote" in r)) out.push("row missing quote");
      if (Object.keys(r.inquiry as object).sort().join() !== "code,detail") out.push("inquiry keys");
      if (r.quote && Object.keys(r.quote as object).sort().join() !== "currency,totalPrice,unitPrice") out.push("quote keys");
      if (typeof r.emailReady !== "boolean") out.push("emailReady not boolean");
    }
    return out;
  }

  try {
    // —— fixture：用户、组织、成员 ——
    for (const id of USERS) await db.user.create({ data: { id, email: email(id), name: `Fixture ${id}`, role: id === SUPER ? "super_admin" : "user" } });
    await db.organization.create({ data: { id: ORG, name: "Fixture Bidder Inc.", code: `bp2-${stamp}`, ownerId: OWNER, industryPackId: "window_covering_services_v1" } });
    await db.organization.create({ data: { id: ORG_B, name: "Fixture Other Org", code: `bp2b-${stamp}`, ownerId: OUTSIDER } });
    await db.organization.create({ data: { id: ORG_C, name: "Fixture Pool Org", code: `bp2c-${stamp}`, ownerId: OWNER } });
    for (const [u, role, status] of [[OWNER, "org_admin", "active"], [PADMIN, "org_member", "active"], [VIEWER, "org_member", "active"], [FINVIEW, "org_member", "active"], [EXOWNER, "org_member", "inactive"], [ORGMATE, "org_member", "active"]] as const) {
      await db.organizationMember.create({ data: { orgId: ORG, userId: u, role, status } });
    }
    await db.organizationMember.create({ data: { orgId: ORG_B, userId: OUTSIDER, role: "org_admin", status: "active" } });
    await db.organizationMember.create({ data: { orgId: ORG_C, userId: OWNER, role: "org_admin", status: "active" } });
    // 岗位模板：accounting 在 ORG 范围持 project.finance.read（FINVIEW：操作员 + 财务查看权 → 能看金额、不能编辑）
    await seedOrgAuthorizationProfiles(ORG);
    const accounting = await db.roleProfile.findUnique({ where: { orgId_key: { orgId: ORG, key: "accounting" } } });
    if (!accounting) throw new Error("缺少岗位模板 accounting");
    await db.principalRoleBinding.create({ data: { orgId: ORG, principalType: "HUMAN", principalId: FINVIEW, roleProfileId: accounting.id, status: "active" } });
    await db.emailProvider.create({ data: { userId: OWNER, type: "gmail", accessToken: "fixture", accountEmail: MAILBOX, grantedScopes: "gmail.compose gmail.readonly" } });
    await db.organization.update({ where: { id: ORG }, data: { settingsJson: { timezone: "America/Toronto", tenderRfq: { fromName: "Fixture Purchasing", fromEmail: MAILBOX, mailboxEmail: MAILBOX } } } });

    v2On();

    /* ======================= 1. 「本项目的供应商」表的行 ======================= */
    console.log("— 1. 表的行");
    const P1 = (await mkProject()).id;
    const a1 = await mkSupplier("甲"), b1 = await mkSupplier("乙"), c1 = await mkSupplier("丙"), d1 = await mkSupplier("丁");
    const t1 = Date.now() - 20 * DAY;
    await mkLink(P1, a1, "candidate", { createdAt: new Date(t1 + 2 * DAY) });
    await mkLink(P1, b1, "rejected", { createdAt: new Date(t1), reason: "价格太高" });
    const r1a = await mkRound(P1, 1);
    await mkItem(r1a.id, c1, "sent", { createdAt: new Date(t1 + DAY) });
    const r1b = await mkRound(P1, 2, "canceled");
    await mkItem(r1b.id, d1, "sent");
    const v1 = await view(P1);
    ok(v1.rows.length === 3 && !v1.rows.some((r) => r.supplierId === d1), "关联卡与询价里的供应商合成一张表：三行，没有只在已取消轮次里的第四家", v1.rows.map((r) => r.name));
    ok(v1.rows.map((r) => r.supplierId).join() === [c1, a1, b1].join() && v1.rows[0].inUse && v1.rows[1].inUse && !v1.rows[2].inUse, "在用的两家在前（同组：没有关联卡的丙按最早一条询价明细的时间排在甲的卡之前），不用了的那家在后", v1.rows.map((r) => [r.name, r.inUse]));

    /* =========================== 2. 来源 =========================== */
    console.log("— 2. 来源");
    const P2 = (await mkProject()).id;
    const P2other = (await mkProject()).id;
    const mkRun = (projectId: string) =>
      db.supplierSearchRun.create({ data: { orgId: ORG, projectId, status: "COMPLETED", completedAt: new Date(), briefSnapshotJson: {}, requirementSnapshotJson: {}, sourceConfigJson: {}, queriesJson: [], scoreVersion: "fixture", evaluationVersion: "fixture", createdByUserId: OWNER } });
    let candSeq = 0;
    const mkCand = (searchRunId: string, supplierId: string, originSource: string) =>
      db.supplierCandidate.create({ data: { orgId: ORG, searchRunId, supplierId, candidateKey: `bp2-${stamp}-cand-${++candSeq}`, originSource, supplierSnapshotJson: {}, scoreVersion: "fixture" } });
    const mkSignal = (projectId: string, supplierId: string, status: string) =>
      db.supplierDiscoverySignal.create({ data: { orgId: ORG, projectId, platform: "OPEN_WEB", contentType: "PROFILE", sourceOrigin: "PUBLIC_WEB", title: "合成外部线索", status, linkedSupplierId: supplierId } });
    const run2 = await mkRun(P2);
    const run2other = await mkRun(P2other);
    const tTrade = await mkSupplier("进口且外部", { source: "trade_data" });
    const tExt = await mkSupplier("外部结果");
    const tOther = await mkSupplier("别的项目外部");
    const tNew = await mkSupplier("新发现");
    const tSig = await mkSupplier("已关联线索");
    const tSigOther = await mkSupplier("别的项目线索");
    const tSigReviewed = await mkSupplier("未关联线索");
    const tIntel = await mkSupplier("情报建的", { source: "supplier_intel_signal" });
    for (const s of [tTrade, tExt, tOther, tNew, tSig, tSigOther, tSigReviewed, tIntel]) await mkLink(P2, s);
    await mkCand(run2.id, tTrade, "EXTERNAL_SEARCH");
    await mkCand(run2.id, tExt, "EXTERNAL_SEARCH");
    await mkCand(run2other.id, tOther, "EXTERNAL_SEARCH");
    await mkCand(run2.id, tNew, "NEW_DISCOVERY");
    await mkSignal(P2, tSig, "LINKED");
    await mkSignal(P2other, tSigOther, "LINKED");
    await mkSignal(P2, tSigReviewed, "REVIEWED");
    // 在本页自己添加，之后被本项目搜索的内部库列为候选（三种内部来源）
    const added2 = await addSupplier(P2, { name: `合成供应商自己添加-${stamp}`, email: `self-${stamp}@fixture.test` });
    const tAdded = String(added2.body.supplierId);
    ok(added2.status === 200 && added2.body.createdSupplier === true, "（准备）在本页添加一家供应商", added2.body);
    for (const origin of ["MEMORY", "HISTORICAL_SUCCESS", "SAVED"]) await mkCand(run2.id, tAdded, origin);
    const v2 = await view(P2);
    const src = (id: string) => rowOf(v2, id)?.source;
    ok([tTrade, tExt, tOther, tAdded].map(src).join() === "import_lead,system,manual,manual" && [tTrade, tExt, tOther, tAdded].map((id) => SOURCE_ZH[src(id) as keyof typeof SOURCE_ZH]).join() === "进口线索,系统寻到,自己添加,自己添加",
      "来源的先后与内部候选：进口数据且外部结果 → 进口线索；本项目外部结果 → 系统寻到；只是别的项目的外部结果 → 自己添加；自己添加后被内部库列为候选 → 自己添加", [tTrade, tExt, tOther, tAdded].map(src));
    ok(src(tNew) === "system" && src(tSig) === "system" && src(tIntel) === "system", "本项目搜索的新发现、本项目一条已关联的外部线索、情报线索建的供应商 → 系统寻到", [src(tNew), src(tSig), src(tIntel)]);
    ok(src(tSigOther) === "manual" && src(tSigReviewed) === "manual", "别的项目里已关联的线索、本项目里还没关联（已看过）的线索 → 都不算，自己添加", [src(tSigOther), src(tSigReviewed)]);

    /* ======================== 3. 在用与不用了 ======================== */
    console.log("— 3. 在用与不用了");
    const P3 = (await mkProject()).id;
    const sCand = await mkSupplier("候选"), sShort = await mkSupplier("短名单"), sSel = await mkSupplier("入选"), sRej = await mkSupplier("未入选"), sInact = await mkSupplier("已停用", { status: "inactive" });
    const t3 = Date.now() - 15 * DAY;
    await mkLink(P3, sRej, "rejected", { createdAt: new Date(t3), reason: "价格太高" });
    await mkLink(P3, sCand, "candidate", { createdAt: new Date(t3 + 1 * DAY) });
    await mkLink(P3, sShort, "shortlisted", { createdAt: new Date(t3 + 2 * DAY) });
    await mkLink(P3, sSel, "selected", { createdAt: new Date(t3 + 3 * DAY), selected: true });
    const r3 = await mkRound(P3, 1);
    await mkItem(r3.id, sInact, "sent", { createdAt: new Date(t3 + 4 * DAY) });
    await mkItem(r3.id, sSel, "sent", { createdAt: new Date(t3 + 5 * DAY) }); // 有关联卡又在询价里：同一家只占一行
    const links3 = async () => JSON.stringify(await db.projectSupplierLink.findMany({ where: { projectId: P3 }, orderBy: { id: "asc" } }));
    const links3Before = await links3();
    const v3 = await view(P3);
    const statusZh3 = [sCand, sShort, sSel, sRej, sInact].map((id) => { const r = rowOf(v3, id); return r ? supplierStatusZh(r) : null; });
    ok(statusZh3.join("|") === "在用|在用|在用|不用了（价格太高）|在用 · 供应商已停用", "四个旧状态收成两个：候选 / 短名单 / 入选 → 在用；未入选（价格太高）→ 不用了（价格太高）；没有关联卡、供应商已停用 → 在用 · 供应商已停用", statusZh3);
    ok(v3.rows.length === 5 && v3.rows.map((r) => r.supplierId).join() === [sCand, sShort, sSel, sInact, sRej].join(), "同一家只占一行；在用的按卡 / 最早明细的时间排，不用了的在最后", v3.rows.map((r) => r.name));
    ok(rowOf(v3, sInact)?.supplierInactive === true && rowOf(v3, sInact)?.emailReady === false && rowOf(v3, sCand)?.emailReady === true, "停用的供应商标为已停用、邮箱不算就绪；在用有邮箱的就绪（只给布尔）", [rowOf(v3, sInact), rowOf(v3, sCand)]);
    ok((await links3()) === links3Before, "读表前后关联卡（角色、原因、入选、更新时间）不变");
    const v3viewer = await view(P3, VIEWER);
    ok(rowOf(v3viewer, sRej)?.reason === "价格太高" && v3viewer.canEdit === false, "「不用了」的原因对只读成员也可见", rowOf(v3viewer, sRej));

    /* ==================== 4. 每家的询价状态（卡的状态取法） ==================== */
    console.log("— 4. 每家的询价状态");
    const P4 = (await mkProject()).id;
    const P4other = (await mkProject()).id;
    const kLink = await mkSupplier("只在关联卡"), kPend = await mkSupplier("待批第1轮"), kQP = await mkSupplier("报价后第2轮待批"), kSent = await mkSupplier("已发");
    const kNR = await mkSupplier("没回复"), kDecl = await mkSupplier("报价后拒绝"), kAppr = await mkSupplier("已批准正在发"), kExp = await mkSupplier("过期待批");
    const kRej = await mkSupplier("驳回的卡"), kExec = await mkSupplier("执行完的卡"), kFail = await mkSupplier("失败的卡"), kReplied = await mkSupplier("回了没报价"), kDeclOnly = await mkSupplier("拒绝");
    const kCancCard = await mkSupplier("取消的卡");
    const kQ2 = await mkSupplier("两轮报价"), kCanc = await mkSupplier("只在取消的轮次");
    await mkLink(P4, kLink);
    const r41 = await mkRound(P4, 1), r42 = await mkRound(P4, 2), r43 = await mkRound(P4, 3), r44 = await mkRound(P4, 4), r45 = await mkRound(P4, 5), r46 = await mkRound(P4, 6), r47 = await mkRound(P4, 7, "canceled");
    await mkItem(r41.id, kPend, "pending");
    await mkItem(r41.id, kQP, "quoted", { unitPrice: 10, totalPrice: 100 });
    await mkItem(r42.id, kQP, "pending");
    await mkItem(r41.id, kSent, "sent");
    await mkItem(r41.id, kNR, "no_response");
    await mkItem(r41.id, kDecl, "quoted", { unitPrice: 20, totalPrice: 200 });
    await mkItem(r42.id, kDecl, "declined");
    await mkItem(r43.id, kAppr, "pending");
    await mkItem(r44.id, kExp, "pending");
    await mkItem(r45.id, kRej, "pending");
    await mkItem(r46.id, kExec, "pending");
    await mkItem(r46.id, kFail, "pending");
    await mkItem(r46.id, kCancCard, "pending");
    await mkItem(r41.id, kReplied, "replied");
    await mkItem(r41.id, kDeclOnly, "declined");
    await mkItem(r41.id, kQ2, "quoted", { unitPrice: 100, totalPrice: 1000, currency: "CAD" });
    await mkItem(r42.id, kQ2, "quoted", { unitPrice: 90.5, totalPrice: 905, currency: "USD" });
    await mkItem(r47.id, kCanc, "quoted", { unitPrice: 1, totalPrice: 1 });
    await mkCard(P4, { status: "pending", round: 1, supplierIds: [kPend] });
    await mkCard(P4, { status: "pending", round: 2, supplierIds: [kQP] });
    await mkCard(P4, { status: "approved", round: 3, supplierIds: [kAppr] });
    await mkCard(P4, { status: "pending", round: 4, supplierIds: [kExp], expiresAt: new Date(Date.now() - 3600_000) });
    await mkCard(P4, { status: "rejected", round: 5, supplierIds: [kRej] });
    await mkCard(P4, { status: "executed", round: 6, supplierIds: [kExec] });
    await mkCard(P4, { status: "failed", round: 6, supplierIds: [kFail] });
    await mkCard(P4, { status: "canceled", round: 6, supplierIds: [kCancCard] }); // 审批卡没有这个状态值（取消走 rejected）；除待批与已批准外一律不算
    await mkCard(P4, { status: "pending", round: 1, supplierIds: [kSent], type: "tender.send_chase" }); // 催单卡不算发询价卡
    await mkCard(P4other, { status: "pending", round: 1, supplierIds: [kLink] }); // 别的项目的卡不算
    const v4 = await view(P4);
    const expect4: Array<[string, string, string, string | null, string]> = [
      ["只在关联卡里", kLink, "not_asked", null, "未询"],
      ["在待批卡的第 1 轮里", kPend, "pending", null, "已起草待批"],
      ["第 1 轮报了价、第 2 轮在待批卡里", kQP, "pending", null, "已起草待批"],
      ["第 1 轮已发出", kSent, "sent", null, "已发"],
      ["第 1 轮没回复", kNR, "sent", "no_response", "已发 · 没回复"],
      ["第 2 轮拒绝但第 1 轮报过价", kDecl, "responded", "quoted", "已回 · 已报价"],
      ["在已批准正在发出的卡里", kAppr, "approved", null, "已批准，正在发出"],
      ["在已过期的待批卡里", kExp, "pending", "expired", "已起草待批 · 已过期"],
      ["在已驳回的卡里", kRej, "not_asked", null, "未询"],
      ["在已执行完的卡里（卡不算）", kExec, "not_asked", null, "未询"],
      ["在发送失败的卡里（卡不算）", kFail, "not_asked", null, "未询"],
      ["在已取消的卡里（卡不算）", kCancCard, "not_asked", null, "未询"],
      ["第 1 轮回复了没报价", kReplied, "responded", "replied_no_quote", "已回 · 回了没报价"],
      ["第 1 轮拒绝", kDeclOnly, "responded", "declined", "已回 · 拒绝"],
      ["两轮都报了价", kQ2, "responded", "quoted", "已回 · 已报价"],
    ];
    for (const [label, id, code, detail, zh] of expect4) {
      const r = rowOf(v4, id);
      ok(!!r && r.inquiry.code === code && r.inquiry.detail === detail && inquiryStatusZh(r.inquiry as Parameters<typeof inquiryStatusZh>[0]) === zh, `询价状态（真实审批卡）：${label} → ${zh}`, r?.inquiry);
    }
    ok(!rowOf(v4, kCanc) && v4.rows.length === expect4.length, "只在已取消轮次里的那家不在表里", v4.rows.length);

    /* ==================== 5. 报价列只给能看金额的人 ==================== */
    console.log("— 5. 报价列");
    process.env.SUPPLIER_INTEL_ENABLED = "1";
    process.env.TENDER_AUTO_SUPPLIER_RUN_ENABLED = "1";
    const own4 = await getTable(P4, OWNER);
    const ov = own4.body as unknown as View;
    ok(ov.canViewAmounts === true && JSON.stringify(rowOf(ov, kQ2)?.quote) === JSON.stringify({ unitPrice: 90.5, totalPrice: 905, currency: "USD" }), "有财务查看权的项目负责人：那一行有轮次号最大的已报价明细的单价、总价、币种", rowOf(ov, kQ2));
    ok(JSON.stringify(rowOf(ov, kDecl)?.quote) === JSON.stringify({ unitPrice: 20, totalPrice: 200, currency: "CAD" }) && rowOf(ov, kSent)?.quote === null && ov.rows.every((r) => "quote" in r), "第 2 轮拒绝的那家取第 1 轮的报价；没报过价的行 quote 为 null（键在）", [rowOf(ov, kDecl)?.quote, rowOf(ov, kSent)?.quote]);
    ok(JSON.stringify(ov.sourcingSummary) === JSON.stringify({ poolCount: null }), "负责人（在职、能看金额、两个开关开着、没有候选池）：sourcingSummary = { poolCount: null }", ov.sourcingSummary);
    const pad4 = await getTable(P4, PADMIN);
    const pv = pad4.body as unknown as View;
    ok(pad4.status === 200 && pv.canViewAmounts === false && pv.canEdit === true && pv.rows.length === ov.rows.length && pv.rows.every((r) => !("quote" in r)), "没有财务查看权、能编辑项目的项目管理员：每一行都没有报价字段", pv.rows.find((r) => "quote" in r));
    ok(pv.sourcingSummary === null && !/unitPrice|totalPrice|"quote"|90\.5|905|"USD"/.test(pad4.text), "项目管理员：sourcingSummary 为 null，整个响应里没有报价与金额", pad4.text.slice(0, 300));
    const fin4 = await view(P4, FINVIEW);
    ok(fin4.canViewAmounts === true && fin4.canEdit === false && JSON.stringify(rowOf(fin4, kQ2)?.quote) === JSON.stringify(rowOf(ov, kQ2)?.quote), "持 ORG 范围财务查看权的操作员：看得到报价、不能编辑（金额门与编辑权分开判）", { canViewAmounts: fin4.canViewAmounts, canEdit: fin4.canEdit });
    const vw4 = await getTable(P4, VIEWER);
    ok((vw4.body as unknown as View).canViewAmounts === false && !/"quote"/.test(vw4.text), "只读成员（没有财务查看权）：没有报价字段", vw4.text.slice(0, 200));

    /* ============== 11a. 字段白名单（能看金额与看不到金额的人各读一次） ============== */
    console.log("— 11a. 字段白名单");
    ok(whitelistProblems(own4.body, true).length === 0, "能看金额的人：响应的键都在白名单里（顶层六项、每行九项、询价状态两项、报价三项）", whitelistProblems(own4.body, true));
    ok(whitelistProblems(pad4.body, false).length === 0, "看不到金额的人：响应的键都在白名单里，没有 quote 与寻源建议家数", whitelistProblems(pad4.body, false));
    const leaked = supplierContacts.filter((c) => own4.text.includes(c) || pad4.text.includes(c));
    ok(leaked.length === 0 && !/contactEmail|contactPhone|contactName|notes|landed|cost/i.test(own4.text), "任何响应都不带供应商的邮箱、电话、联系人、备注、落地价或成本", leaked.slice(0, 5));
    ok(ov.workspaceHref === `/projects/intelligence/supply-chain?projectId=${encodeURIComponent(P4)}`, "workspaceHref 是采购工作台地址", ov.workspaceHref);
    delete process.env.SUPPLIER_INTEL_ENABLED;
    delete process.env.TENDER_AUTO_SUPPLIER_RUN_ENABLED;

    // 11b 的前后对照：添加供应商与改状态（6、7 两节）前后，通知条数、审批卡都不变
    const notifBefore = await db.notification.count({ where: { OR: [{ userId: { in: USERS } }, { orgId: { in: ORGS } }] } });
    const actionsBefore = await db.pendingAction.count({ where: { OR: [{ orgId: { in: ORGS } }, { projectId: { in: projectIds } }] } });

    /* =========================== 6. 添加供应商 =========================== */
    console.log("— 6. 添加供应商");
    const P6 = (await mkProject()).id;
    const orgSupplierCount = () => db.supplier.count({ where: { orgId: ORG } });
    // 新建并关联
    const nSup0 = await orgSupplierCount();
    const aud6a = (await linkAudits(P6)).length;
    const jia = await addSupplier(P6, { name: `  合成供应商甲-${stamp}  `, email: `jia-${stamp}@fixture.test`, contactName: "合成联系人", phone: "+1 555 0000" });
    const jiaId = String(jia.body.supplierId);
    ok(jia.status === 200 && Object.keys(jia.body).sort().join() === "alreadyLinked,createdSupplier,matchedExisting,name,supplierId" && jia.body.createdSupplier === true && jia.body.matchedExisting === false && jia.body.alreadyLinked === false && jia.body.name === `合成供应商甲-${stamp}`,
      "新建并关联：200，响应只有 supplierId / name / createdSupplier / matchedExisting / alreadyLinked，名称去了首尾空白", jia.body);
    ok(addedZh(String(jia.body.name)) === `已添加「合成供应商甲-${stamp}」`, "页面那句：已添加「名称」");
    const jiaRow = await db.supplier.findUnique({ where: { id: jiaId } });
    ok((await orgSupplierCount()) === nSup0 + 1 && jiaRow?.orgId === ORG && jiaRow.contactEmail === `jia-${stamp}@fixture.test` && jiaRow.source === "other" && jiaRow.sourceDetail === "标书与报价页添加" && jiaRow.status === "active" && jiaRow.createdById === OWNER && jiaRow.contactName === "合成联系人" && jiaRow.contactPhone === "+1 555 0000",
      "组织里多一家供应商（来源 other、来源说明「标书与报价页添加」、建立人是当前用户、联系人与电话照存）", jiaRow);
    const jiaLink = await db.projectSupplierLink.findFirst({ where: { projectId: P6, supplierId: jiaId } });
    const aud6 = await linkAudits(P6);
    const jiaAudit = aud6.find((a) => a.targetId === jiaLink?.id);
    ok(jiaLink?.role === "candidate" && aud6.length === aud6a + 1 && jiaAudit?.action === "project_supplier_linked" && JSON.stringify(parseJson(jiaAudit.afterData)) === JSON.stringify({ supplierId: jiaId, role: "candidate", via: "bid_page_add", createdSupplier: true }) && jiaAudit.beforeData === null,
      "项目多一张在用的关联卡、多一条关联审计（after 只有 supplierId / role / via / createdSupplier）", { jiaLink, audit: jiaAudit });
    const v6a = await view(P6);
    ok(rowOf(v6a, jiaId)?.source === "manual" && rowOf(v6a, jiaId)?.inquiry.code === "not_asked" && rowOf(v6a, jiaId)?.inUse === true && rowOf(v6a, jiaId)?.emailReady === true, "表里多一行：来源「自己添加」、询价状态「未询」、在用、邮箱就绪", rowOf(v6a, jiaId));
    // 同一邮箱（不分大小写）
    const yiId = await mkSupplier("乙已在库", { email: `Yi-${stamp}@Fixture.test` });
    const nSup1 = await orgSupplierCount();
    const yi = await addSupplier(P6, { name: `合成供应商乙另起名-${stamp}`, email: `yi-${stamp}@fixture.test` });
    ok(yi.status === 200 && yi.body.supplierId === yiId && yi.body.createdSupplier === false && yi.body.matchedExisting === true && yi.body.alreadyLinked === false && (await orgSupplierCount()) === nSup1,
      "组织里已有在用供应商邮箱 Yi-…@Fixture.test，再新建 yi-…@fixture.test：不新建，按那一家关联", yi.body);
    ok(matchedExistingZh(String(yi.body.name)) === `组织里已有这家供应商「合成供应商乙已在库-${stamp}」，已关联到本项目` && !!(await db.projectSupplierLink.findFirst({ where: { projectId: P6, supplierId: yiId, role: "candidate" } })), "写「组织里已有这家供应商「库里的名称」…」，只建了关联卡", yi.body.name);
    // 从库里选：没有邮箱的进口线索供应商
    const zTrade = await mkSupplier("进口线索无邮箱", { email: null, source: "trade_data" });
    const pick1 = await addSupplier(P6, { supplierId: zTrade });
    ok(pick1.status === 200 && pick1.body.supplierId === zTrade && pick1.body.createdSupplier === false && pick1.body.matchedExisting === false && pick1.body.alreadyLinked === false, "从库里选一家没有邮箱的进口线索供应商：建关联卡", pick1.body);
    const v6b = await view(P6);
    ok(rowOf(v6b, zTrade)?.source === "import_lead" && rowOf(v6b, zTrade)?.emailReady === false && SOURCE_ZH.import_lead === "进口线索", "表里那一行来源「进口线索」、邮箱没就绪", rowOf(v6b, zTrade));
    const snapPick = await snapshot();
    const pick2 = await addSupplier(P6, { supplierId: zTrade });
    ok(pick2.status === 200 && pick2.body.alreadyLinked === true && alreadyLinkedZh(String(pick2.body.name)) === `「合成供应商进口线索无邮箱-${stamp}」已经在本项目的供应商里` && (await snapshot()) === snapPick, "再选一次同一家：alreadyLinked，写「已经在本项目的供应商里」，库里不变", pick2.body);
    const sameAgain = await addSupplier(P6, { name: "随便", email: `JIA-${stamp}@FIXTURE.TEST` });
    ok(sameAgain.status === 200 && sameAgain.body.supplierId === jiaId && sameAgain.body.matchedExisting === true && sameAgain.body.alreadyLinked === true && (await snapshot()) === snapPick, "新建时邮箱命中本项目里已在用的那家：matchedExisting + alreadyLinked，库里不变", sameAgain.body);
    // 从库里选：不用了的 → 改回在用
    const zRej = await mkSupplier("不用了再选");
    const zRejLink = await mkLink(P6, zRej, "rejected", { reason: "价格太高" });
    const pick3 = await addSupplier(P6, { supplierId: zRej });
    const zRejAfter = await db.projectSupplierLink.findUnique({ where: { id: zRejLink.id } });
    const zRejAudit = (await linkAudits(P6)).filter((a) => a.targetId === zRejLink.id);
    ok(pick3.status === 200 && pick3.body.alreadyLinked === false && zRejAfter?.role === "candidate" && zRejAfter.rejectReason === null && zRejAudit.length === 1 && zRejAudit[0].action === "project_supplier_link_updated"
      && JSON.stringify(parseJson(zRejAudit[0].beforeData)) === JSON.stringify({ role: "rejected", rejectReason: "价格太高" }) && JSON.stringify(parseJson(zRejAudit[0].afterData)) === JSON.stringify({ role: "candidate", rejectReason: null, via: "bid_page_add" }),
      "从库里选一家「不用了」的：改回在用（候选、清掉原因），一条改卡审计", { zRejAfter, audit: zRejAudit[0] });
    // 从库里选：停用的 / 别的组织的 / 不存在的 → 404「供应商库里没有这一家」
    const zInact = await mkSupplier("停用的库里", { status: "inactive" });
    const zOrgB = await mkSupplier("别的组织", { orgId: ORG_B });
    const snap404 = await snapshot();
    const miss = await Promise.all([zInact, zOrgB, `nope_${stamp}`].map((id) => addSupplier(P6, { supplierId: id })));
    ok(miss.every((r) => r.status === 404 && r.body.error === SOURCING_TEXT.errors.notInLibrary) && (await snapshot()) === snap404, "选的供应商已停用、不属于本组织、不存在：404「供应商库里没有这一家」，库里不变", miss.map((r) => [r.status, r.body.error]));
    // 校验不过
    const snap400 = await snapshot();
    const bad = [
      [{ name: "   ", email: `ok-${stamp}@fixture.test` }, SOURCING_TEXT.errors.name, "名称为空"],
      [{ name: `合成供应商-${stamp}`, email: "a@b" }, SOURCING_TEXT.errors.email, "邮箱是 a@b"],
      [{ name: `合成供应商-${stamp}`, email: ` pad-${stamp}@fixture.test ` }, SOURCING_TEXT.errors.email, "邮箱首尾带空格"],
      [{ name: "x".repeat(201), email: `ok-${stamp}@fixture.test` }, SOURCING_TEXT.errors.name, "名称超过 200 字"],
      [{ name: `合成供应商-${stamp}`, email: `ok-${stamp}@fixture.test`, contactName: "x".repeat(101) }, SOURCING_TEXT.errors.contact, "联系人超过 100 字"],
      [[{ name: "数组" }], SOURCING_TEXT.errors.invalid, "请求体是数组"],
    ] as const;
    for (const [b, msg, label] of bad) {
      const r = await addSupplier(P6, b);
      ok(r.status === 400 && r.body.error === msg, `校验不过（${label}）：400，写「${msg}」`, r.body);
    }
    ok((await snapshot()) === snap400, "校验不过的几次：库里都不变");
    // 并发：同一个新邮箱（大小写不同）同时提交两次
    const bingEmail = `bing-${stamp}@fixture.test`;
    const [c6a, c6b] = await Promise.all([
      addSupplier(P6, { name: `合成供应商丙并发一-${stamp}`, email: bingEmail }),
      addSupplier(P6, { name: `合成供应商丙并发二-${stamp}`, email: bingEmail.toUpperCase() }),
    ]);
    const bingCount = await db.supplier.count({ where: { orgId: ORG, contactEmail: { equals: bingEmail, mode: "insensitive" } } });
    const bingLinks = await db.projectSupplierLink.count({ where: { projectId: P6, supplier: { contactEmail: { equals: bingEmail, mode: "insensitive" } } } });
    ok(c6a.status === 200 && c6b.status === 200 && bingCount === 1 && bingLinks === 1 && c6a.body.supplierId === c6b.body.supplierId && [c6a.body.createdSupplier, c6b.body.createdSupplier].filter(Boolean).length === 1,
      "同一邮箱并发提交两次：都成功，组织里只有一家这个邮箱的供应商、一张关联卡", { a: c6a.body, b: c6b.body, bingCount, bingLinks });
    // 邮箱里的「_」「%」不当通配符：已有 info.cn-…，新建 info_cn-… 要新建一家，不能配到 info.cn 那家
    const zDot = await mkSupplier("点号邮箱", { email: `info.cn-${stamp}@fixture.test` });
    const wild = await addSupplier(P6, { name: `合成供应商下划线-${stamp}`, email: `info_cn-${stamp}@fixture.test` });
    const wild2 = await addSupplier(P6, { name: `合成供应商百分号-${stamp}`, email: `info%cn-${stamp}@fixture.test` });
    ok(wild.status === 200 && wild.body.createdSupplier === true && wild.body.matchedExisting === false && wild.body.supplierId !== zDot && wild2.body.createdSupplier === true && wild2.body.supplierId !== zDot,
      "邮箱带「_」「%」时按原样比：不配到只差一个字符的另一家，新建一家", { wild: wild.body, wild2: wild2.body });
    // 并发：从库里选同一家，同时点两次（连点）——都成功、一张关联卡、一条审计，没有 500
    const zDouble = await mkSupplier("库里连点");
    const audBeforeDouble = (await linkAudits(P6)).length;
    const dbl = await Promise.all([addSupplier(P6, { supplierId: zDouble }), addSupplier(P6, { supplierId: zDouble }), addSupplier(P6, { supplierId: zDouble })]);
    const dblLinks = await db.projectSupplierLink.count({ where: { projectId: P6, supplierId: zDouble } });
    const dblAudits = (await linkAudits(P6)).length - audBeforeDouble;
    ok(dbl.every((r) => r.status === 200) && dblLinks === 1 && dblAudits === 1 && dbl.filter((r) => r.body.alreadyLinked === false).length === 1,
      "从库里选同一家并发三次：都 200、只有一张关联卡、一条审计（其余两次是已经在本项目里）", { statuses: dbl.map((r) => [r.status, r.body]), dblLinks, dblAudits });
    // 并发：对一张「不用了」的卡同时从库里选三次（只有改卡、不会撞唯一键）——靠项目 + 供应商的锁：只改回一次、一条审计
    const zRejDouble = await mkSupplier("不用了连点");
    await mkLink(P6, zRejDouble, "rejected", { reason: "价格太高" });
    const audBeforeRej = (await linkAudits(P6)).length;
    const rejDbl = await Promise.all([addSupplier(P6, { supplierId: zRejDouble }), addSupplier(P6, { supplierId: zRejDouble }), addSupplier(P6, { supplierId: zRejDouble })]);
    const rejLink = await db.projectSupplierLink.findFirst({ where: { projectId: P6, supplierId: zRejDouble } });
    const rejAudits = (await linkAudits(P6)).length - audBeforeRej;
    ok(rejDbl.every((r) => r.status === 200) && rejLink?.role === "candidate" && rejAudits === 1 && rejDbl.filter((r) => r.body.alreadyLinked === false).length === 1,
      "对「不用了」的卡并发从库里选三次：都 200、改回在用一次、一条审计（其余两次是已经在本项目里）", { statuses: rejDbl.map((r) => [r.status, r.body]), role: rejLink?.role, rejAudits });

    /* ========================= 7. 改在用与不用了 ========================= */
    console.log("— 7. 改在用与不用了");
    const P7 = (await mkProject()).id;
    const pSL = await mkSupplier("短名单改"), pSel = await mkSupplier("入选改"), pIn = await mkSupplier("在用不变"), pRej = await mkSupplier("不用了不变");
    const pQ = await mkSupplier("只在询价"), pQIn = await mkSupplier("只在询价改在用");
    const pQCs = [await mkSupplier("并发改一"), await mkSupplier("并发改二"), await mkSupplier("并发改三")];
    const lSL = await mkLink(P7, pSL, "shortlisted");
    const lSel = await mkLink(P7, pSel, "selected", { selected: true });
    const lIn = await mkLink(P7, pIn, "candidate");
    const lRej = await mkLink(P7, pRej, "rejected", { reason: "价格太高" });
    const r7 = await mkRound(P7, 1);
    for (const s of [pQ, pQIn, ...pQCs]) await mkItem(r7.id, s, "sent");
    const xNotIn = await mkSupplier("不在本项目");
    const r7c = await mkRound(P7, 2, "canceled");
    const xCanc = await mkSupplier("只在取消轮次");
    await mkItem(r7c.id, xCanc, "sent");
    let writes7 = 0;
    const link = (id: string) => db.projectSupplierLink.findUnique({ where: { id } });
    // 短名单 → 不用了（交期太长）→ 改回在用
    const p7a = await patchSupplier(P7, pSL, { inUse: false, reason: "  交期太长  ", note: "其它键忽略" });
    writes7 += 1;
    const lSLa = await link(lSL.id);
    ok(p7a.status === 200 && JSON.stringify(p7a.body) === JSON.stringify({ supplierId: pSL, inUse: false, reason: "交期太长" }) && lSLa?.role === "rejected" && lSLa.rejectReason === "交期太长" && lSLa.selected === false,
      "把短名单的卡改成不用了（原因「交期太长」）：卡是未入选、原因「交期太长」；响应只有 supplierId / inUse / reason", { body: p7a.body, link: lSLa });
    ok(supplierStatusZh(rowOf(await view(P7), pSL)!) === "不用了（交期太长）", "表里那一行写「不用了（交期太长）」");
    const p7b = await patchSupplier(P7, pSL, { inUse: true, reason: "改回来时原因不收" });
    writes7 += 1;
    const lSLb = await link(lSL.id);
    ok(p7b.status === 200 && JSON.stringify(p7b.body) === JSON.stringify({ supplierId: pSL, inUse: true, reason: null }) && lSLb?.role === "candidate" && lSLb.rejectReason === null, "再改回在用：卡是候选、没有原因", { body: p7b.body, link: lSLb });
    const p7sel = await patchSupplier(P7, pSel, { inUse: false });
    writes7 += 1;
    const lSelA = await link(lSel.id);
    ok(p7sel.status === 200 && lSelA?.role === "rejected" && lSelA.selected === false && lSelA.rejectReason === null && p7sel.body.reason === null, "入选的卡改成不用了：未入选并取消入选，没填原因就没有原因", lSelA);
    // 只在询价里的供应商：建一张未入选的卡
    const p7q = await patchSupplier(P7, pQ, { inUse: false, reason: "不做这类" });
    writes7 += 1;
    const lQ = await db.projectSupplierLink.findFirst({ where: { projectId: P7, supplierId: pQ } });
    const lQAudit = (await linkAudits(P7)).find((a) => a.targetId === lQ?.id);
    ok(p7q.status === 200 && lQ?.role === "rejected" && lQ.rejectReason === "不做这类" && lQ.orgId === ORG && lQAudit?.action === "project_supplier_linked" && JSON.stringify(parseJson(lQAudit.afterData)) === JSON.stringify({ supplierId: pQ, role: "rejected", rejectReason: "不做这类", via: "bid_page" }),
      "把只在询价里的供应商改成不用了：多一张未入选的卡，一条建卡审计", { lQ, audit: lQAudit?.afterData });
    // 并发改同一家（两次都要建卡）：三家各并发两次，一起发出
    const c7 = await Promise.all(pQCs.flatMap((s) => [patchSupplier(P7, s, { inUse: false, reason: "重复" }), patchSupplier(P7, s, { inUse: false, reason: "重复" })]));
    writes7 += pQCs.length; // 每家两次只写一次：后到的那次撞唯一键后重走一遍，这时状态没变、不写
    const qcLinks = await db.projectSupplierLink.findMany({ where: { projectId: P7, supplierId: { in: pQCs } } });
    const qcAudits = (await linkAudits(P7)).filter((a) => qcLinks.some((l) => l.id === a.targetId));
    ok(c7.every((r) => r.status === 200 && r.body.inUse === false && r.body.reason === "重复") && qcLinks.length === pQCs.length && qcLinks.every((l) => l.role === "rejected") && qcAudits.length === pQCs.length,
      "对同一家并发改两次（三家各两次）：每家只有一张卡、没有 500、每家只有一条审计", { statuses: c7.map((r) => r.status), bodies: c7.filter((r) => r.status !== 200).map((r) => r.body), links: qcLinks.length, audits: qcAudits.length });
    // 状态没变：不写库
    const snapSame = await snapshot();
    const same1 = await patchSupplier(P7, pIn, { inUse: true });
    const same2 = await patchSupplier(P7, pRej, { inUse: false, reason: " 价格太高 " });
    const same3 = await patchSupplier(P7, pQIn, { inUse: true });
    ok([same1, same2, same3].every((r) => r.status === 200) && JSON.stringify(same1.body) === JSON.stringify({ supplierId: pIn, inUse: true, reason: null }) && JSON.stringify(same2.body) === JSON.stringify({ supplierId: pRej, inUse: false, reason: "价格太高" }) && JSON.stringify(same3.body) === JSON.stringify({ supplierId: pQIn, inUse: true, reason: null }),
      "状态没变（在用 → 在用、不用了同一原因、只在询价里的改在用）：200，照实回当前状态", [same1.body, same2.body, same3.body]);
    ok((await snapshot()) === snapSame && !(await db.projectSupplierLink.findFirst({ where: { projectId: P7, supplierId: pQIn } })), "状态没变时不写库：卡、审计都不变，只在询价里的那家也没被建卡");
    const p7r = await patchSupplier(P7, pRej, { inUse: false, reason: "交期太长" });
    writes7 += 1;
    ok(p7r.status === 200 && (await link(lRej.id))?.rejectReason === "交期太长", "不用了但换了原因：算改了，写库", await link(lRej.id));
    ok((await link(lIn.id))?.role === "candidate", "（对照）没动过的在用卡仍是候选");
    // 请求格式
    const snap7bad = await snapshot();
    const bad7 = [
      [{ inUse: "no" }, SOURCING_TEXT.errors.invalid, "inUse 不是是或否"],
      [{}, SOURCING_TEXT.errors.invalid, "没有 inUse"],
      [{ inUse: false, reason: "x".repeat(201) }, SOURCING_TEXT.errors.reason, "原因超过 200 字"],
      [{ inUse: false, reason: 7 }, SOURCING_TEXT.errors.invalid, "原因不是文字"],
    ] as const;
    for (const [b, msg, label] of bad7) {
      const r = await patchSupplier(P7, pSL, b);
      ok(r.status === 400 && r.body.error === msg, `改状态请求不对（${label}）：400「${msg}」`, r.body);
    }
    ok((await snapshot()) === snap7bad, "请求不对的几次：库里不变");
    // 审计：每次写库各一条，只记状态与原因
    const aud7 = await linkAudits(P7);
    const allowedBefore = ["role", "rejectReason"], allowedAfter = ["role", "rejectReason", "via", "supplierId"];
    const badKeys = aud7.flatMap((a) => [
      ...Object.keys(parseJson(a.beforeData) ?? {}).filter((k) => !allowedBefore.includes(k)),
      ...Object.keys(parseJson(a.afterData) ?? {}).filter((k) => !allowedAfter.includes(k)),
    ]);
    ok(aud7.length === writes7 && aud7.every((a) => a.userId === OWNER && a.orgId === ORG && ["project_supplier_link_updated", "project_supplier_linked"].includes(a.action)), `每次写库各一条关联审计（${writes7} 次写库 = ${aud7.length} 条）`, aud7.map((a) => [a.action, a.afterData]));
    ok(badKeys.length === 0 && aud7.every((a) => !/price|amount|cost|quote|currency|报价|金额/i.test(`${a.beforeData ?? ""}${a.afterData ?? ""}`)), "审计 before / after 只有 role / rejectReason / via（建卡另有 supplierId），没有报价或金额", { badKeys });
    const updatedAudit = aud7.find((a) => a.targetId === lSL.id);
    ok(!!updatedAudit && JSON.stringify(parseJson(updatedAudit.beforeData)) === JSON.stringify({ role: "shortlisted", rejectReason: null }) && JSON.stringify(parseJson(updatedAudit.afterData)) === JSON.stringify({ role: "rejected", rejectReason: "交期太长", via: "bid_page" }), "改卡审计：before {role, rejectReason}、after {role, rejectReason, via: bid_page}", updatedAudit && [updatedAudit.beforeData, updatedAudit.afterData]);

    /* ============== 11b. 添加供应商、改状态不发通知、不建审批卡 ============== */
    ok((await db.notification.count({ where: { OR: [{ userId: { in: USERS } }, { orgId: { in: ORGS } }] } })) === notifBefore, "添加供应商、改状态前后：通知条数不变", notifBefore);
    ok((await db.pendingAction.count({ where: { OR: [{ orgId: { in: ORGS } }, { projectId: { in: projectIds } }] } })) === actionsBefore, "添加供应商、改状态前后：没有新的待批卡", actionsBefore);

    // 别的组织的行混进本项目（同一个 projectId、别的 orgId 的卡与关联卡）：都不进表、不影响询价状态
    {
      const PX = (await mkProject({})).id;
      const sMine = await mkSupplier("本组织在表里");
      await mkLink(PX, sMine);
      const sB = await mkSupplier("别的组织的", { orgId: ORG_B });
      await db.projectSupplierLink.create({ data: { orgId: ORG_B, projectId: PX, supplierId: sB, role: "candidate" } });
      await db.pendingAction.create({ data: { type: TENDER_SEND_RFQ_TYPE, title: "别的组织的卡", preview: "fixture", status: "pending", createdById: OUTSIDER, orgId: ORG_B, projectId: PX, payload: { projectId: PX, inquiryId: "fixture-x", roundNumber: 1, items: [{ supplierId: sMine }] }, expiresAt: new Date(Date.now() + 72 * 3600_000), idempotencyKey: `bp2-${stamp}-xorg-card` } });
      const vx = await view(PX, OWNER);
      ok(vx.rows.length === 1 && rowOf(vx, sMine)?.inquiry.code === "not_asked" && !rowOf(vx, sB), "同一个项目上别的组织的关联卡与发询价卡：不进表，本组织那家仍是「未询」", vx.rows.map((r) => [r.name, r.inquiry.code]));
    }

    /* ======================== 8. 让系统去找（按钮条件） ======================== */
    console.log("— 8. 让系统去找");
    const PEX = (await mkProject({ ownerId: EXOWNER })).id;
    process.env.SUPPLIER_INTEL_ENABLED = "1";
    const s8owner = await view(P1, OWNER), s8padmin = await view(P1, PADMIN), s8viewer = await view(P1, VIEWER), s8fin = await view(P1, FINVIEW), s8ex = await view(PEX, EXOWNER);
    ok(JSON.stringify(s8owner.supplierSearch) === '{"enabled":true}' && s8owner.canEdit === true, "供应商情报开通、能编辑的在职成员（负责人）：supplierSearch.enabled", s8owner.supplierSearch);
    ok(JSON.stringify(s8padmin.supplierSearch) === '{"enabled":true}' && s8padmin.canEdit === true, "供应商情报开通、能编辑的在职项目管理员（看不到金额）：也有", s8padmin.supplierSearch);
    ok(s8viewer.supplierSearch === null && s8viewer.canEdit === false && s8fin.supplierSearch === null && s8fin.canEdit === false, "开通但只读的人（只读成员、操作员）：null、不能编辑", [s8viewer.supplierSearch, s8fin.supplierSearch]);
    ok(s8ex.supplierSearch === null && s8ex.canEdit === false, "开通、能编辑但已不是组织在职成员的项目负责人：null、不能编辑", { supplierSearch: s8ex.supplierSearch, canEdit: s8ex.canEdit });
    const s8super = await view(P1, SUPER);
    ok(s8super.supplierSearch === null && s8super.canEdit === true, "开通、不是本组织成员的超级管理员：能编辑，但没有「让系统去找」（供应商情报接口不给平台旁路，点了一定 403）", { supplierSearch: s8super.supplierSearch, canEdit: s8super.canEdit });
    process.env.SUPPLIER_INTEL_ORG_ALLOWLIST = ORG_B;
    ok((await view(P1, OWNER)).supplierSearch === null, "供应商情报只对别的组织开通：null");
    delete process.env.SUPPLIER_INTEL_ORG_ALLOWLIST;
    delete process.env.SUPPLIER_INTEL_ENABLED;
    ok((await view(P1, OWNER)).supplierSearch === null, "供应商情报没开通：null（不报错）");

    /* ==================== 9. 寻源建议摘要入口的家数 ==================== */
    console.log("— 9. 寻源建议摘要入口");
    process.env.SUPPLIER_INTEL_ENABLED = "1";
    process.env.TENDER_AUTO_SUPPLIER_RUN_ENABLED = "1";
    await mkSupplier("池甲", { orgId: ORG_C });
    await mkSupplier("池乙", { orgId: ORG_C });
    const PC = await mkProject({ orgId: ORG_C, members: [], risks: true, reqs: [{ text: "Sleeping bag rated to -20C.", zh: "睡袋须达到 -20°C。" }, { text: "Delivery within 30 days.", zh: "30 天内交付。" }] });
    const auto = await maybeAutoSupplierRun({ orgId: ORG_C, projectId: PC.id, runId: PC.runId!, userId: OWNER });
    const poolRuns = await db.supplierSearchRun.findMany({ where: { orgId: ORG_C, projectId: PC.id }, select: { id: true } });
    const poolCandidates = await db.supplierCandidate.count({ where: { orgId: ORG_C, searchRunId: { in: poolRuns.map((r) => r.id) } } });
    ok(auto.created === true && poolCandidates === 2, "（准备）系统为本项目当前那份分析自动建了 2 家的候选池（只用内部来源）", { auto, poolCandidates });
    const vc = await view(PC.id, OWNER);
    const sug = await (async () => {
      const { req } = await mkReq(`/api/projects/${PC.id}/tender-intel/sourcing`, OWNER);
      const res = await sourcingRoute.GET(req, { params: Promise.resolve({ id: PC.id }) });
      return { status: res.status, body: (await res.json()) as { recommendations?: { poolNoteZh?: string | null } } };
    })();
    const noteNum = /（(\d+) 家，未筛选）/.exec(sug.body.recommendations?.poolNoteZh ?? "")?.[1];
    ok(vc.sourcingSummary?.poolCount === 2, "读表接口给的家数是 2", vc.sourcingSummary);
    ok(sug.status === 200 && noteNum !== undefined && Number(noteNum) === vc.sourcingSummary?.poolCount, "与寻源建议卡那句话里的数相同", { note: sug.body.recommendations?.poolNoteZh, poolCount: vc.sourcingSummary?.poolCount });
    ok(vc.rows.length === 0, "系统建的候选池不自动加进本项目的表", vc.rows.length);
    const vexPool = await view(PEX, EXOWNER);
    ok(vexPool.canViewAmounts === true && vexPool.sourcingSummary === null, "能看金额但已不是组织在职成员的项目负责人：sourcingSummary 为 null", { canViewAmounts: vexPool.canViewAmounts, sourcingSummary: vexPool.sourcingSummary });
    delete process.env.TENDER_AUTO_SUPPLIER_RUN_ENABLED;
    ok((await view(PC.id, OWNER)).sourcingSummary === null, "自动建池没开通：sourcingSummary 为 null");
    process.env.TENDER_AUTO_SUPPLIER_RUN_ENABLED = "1";
    delete process.env.SUPPLIER_INTEL_ENABLED;
    ok((await view(PC.id, OWNER)).sourcingSummary === null, "供应商情报没开通（卡只在它开着时才算家数）：sourcingSummary 为 null");
    delete process.env.TENDER_AUTO_SUPPLIER_RUN_ENABLED;

    /* ===================== 10. 三个接口的守卫与门 ===================== */
    console.log("— 10. 守卫与门");
    const PT = (await mkProject({ workDomain: "trade" })).id;
    const validNew = { name: `合成供应商守卫-${stamp}`, email: `guard-${stamp}@fixture.test` };
    const snapGuard = await snapshot();
    const anon = [await getTable(P7, null), await addSupplier(P7, validNew, null), await patchSupplier(P7, pQIn, { inUse: false }, null)];
    ok(anon.every((r) => r.status === 401), "没登录调三个接口：401", anon.map((r) => r.status));
    const vwPost = await addSupplier(P7, validNew, VIEWER), vwPatch = await patchSupplier(P7, pQIn, { inUse: false }, VIEWER);
    const finPost = await addSupplier(P7, validNew, FINVIEW);
    ok(vwPost.status === 403 && vwPatch.status === 403 && finPost.status === 403, "只读成员（与操作员）调两个写接口：403", [vwPost.status, vwPatch.status, finPost.status]);
    const exPost = await addSupplier(PEX, validNew, EXOWNER), exPatch = await patchSupplier(PEX, pQIn, { inUse: false }, EXOWNER);
    ok(exPost.status === 403 && exPost.body.error === SOURCING_TEXT.errors.notMember && exPatch.status === 403 && exPatch.body.error === SOURCING_TEXT.errors.notMember, "已不是组织在职成员的项目负责人调添加（与改状态）：403「只有本组织在职的项目负责人或项目管理员能改」", [exPost.body, exPatch.body]);
    const outsider = await getTable(P7, OUTSIDER);
    ok(outsider.status >= 400 && outsider.status < 500 && !outsider.text.includes("合成供应商"), "别的组织的人读表：被拒，没有供应商内容", outsider.status);
    const mate = await getTable(P7, ORGMATE);
    ok(mate.status === 403, "本组织的人但不是项目成员读表：403", mate.status);
    // 开关关着：404，在读请求体之前
    v2Off();
    const offGet = await getTable(P7), offPost = await addSupplier(P7, validNew, OWNER, true), offPatch = await patchSupplier(P7, pQIn, { inUse: false }, OWNER, true);
    ok([offGet, offPost, offPatch].every((r) => r.status === 404 && r.body.error === SOURCING_TEXT.errors.notEnabled) && offPost.reads === 0 && offPatch.reads === 0, "开关关着调用：404「新版标书与报价页未启用」，请求体没被读", [offGet, offPost, offPatch].map((r) => [r.status, r.body.error, r.reads]));
    const offAnon = await addSupplier(P7, validNew, null, true), offViewer = await addSupplier(P7, validNew, VIEWER, true), offEx = await addSupplier(PEX, validNew, EXOWNER, true);
    ok(offAnon.status === 401 && offViewer.status === 403 && offEx.status === 403 && offEx.body.error === SOURCING_TEXT.errors.notMember && [offAnon, offViewer, offEx].every((r) => r.reads === 0), "开关关着时守卫仍在前：没登录 401、只读 403、离职负责人 403，都没读请求体", [offAnon.status, offViewer.status, offEx.status]);
    v2On(ORG_B);
    const alGet = await getTable(P7), alPost = await addSupplier(P7, validNew, OWNER, true), alPatch = await patchSupplier(P7, pQIn, { inUse: false }, OWNER, true);
    ok([alGet, alPost, alPatch].every((r) => r.status === 404 && r.body.error === SOURCING_TEXT.errors.notEnabled) && alPost.reads === 0 && alPatch.reads === 0, "组织不在名单里调用：404，请求体没被读", [alGet, alPost, alPatch].map((r) => [r.status, r.reads]));
    v2On(`${ORG_B}, ${ORG}`);
    ok((await getTable(P7)).status === 200, "组织在名单里：200");
    v2On();
    const ntGet = await getTable(PT), ntPost = await addSupplier(PT, validNew, OWNER, true), ntPatch = await patchSupplier(PT, pQIn, { inUse: false }, OWNER, true);
    ok([ntGet, ntPost, ntPatch].every((r) => r.status === 404 && r.body.error === SOURCING_TEXT.errors.notEnabled) && ntPost.reads === 0 && ntPatch.reads === 0, "不是招投标项目：404，请求体没被读", [ntGet, ntPost, ntPatch].map((r) => [r.status, r.reads]));
    const orgBSupplier = await db.supplier.findFirst({ where: { orgId: ORG_B }, select: { id: true } });
    const nip = [
      await patchSupplier(P7, orgBSupplier!.id, { inUse: false }),
      await patchSupplier(P7, xNotIn, { inUse: false }),
      await patchSupplier(P7, xCanc, { inUse: false }),
      await patchSupplier(P7, `nope_${stamp}`, { inUse: true }),
    ];
    ok(nip.every((r) => r.status === 404 && r.body.error === SOURCING_TEXT.errors.notInProject), "对别的组织的供应商、本组织但不在本项目的、只在已取消轮次里的、不存在的供应商改状态：404「这家供应商不在本项目里」", nip.map((r) => [r.status, r.body.error]));
    ok((await snapshot()) === snapGuard, "守卫与门的所有调用之后：库里都不变（供应商、关联卡、审计、审批卡、通知、询价）");

    /* =================== 12. 从表上起草询价 → 起草后仍待批 =================== */
    console.log("— 12. 从表上起草询价");
    const P12 = (await mkProject({ reqs: [{ text: "Fixture blackout roller blinds, 1.2 m wide.", zh: "遮光卷帘，宽 1.2 米。" }, { text: "Delivery within 30 days of award.", zh: "授标后 30 天内交付。" }] })).id;
    const add12 = await addSupplier(P12, { name: `合成供应商询价-${stamp}`, email: `draft-${stamp}@fixture.test` }, PADMIN);
    const s12 = String(add12.body.supplierId);
    const v12a = await view(P12, PADMIN);
    ok(add12.status === 200 && rowOf(v12a, s12)?.inquiry.code === "not_asked" && rowOf(v12a, s12)?.emailReady === true, "看不到金额、能编辑的项目管理员添加一家：表里「未询」、邮箱就绪", rowOf(v12a, s12));
    const pendingCards = () => db.pendingAction.count({ where: { orgId: ORG, projectId: P12, type: TENDER_SEND_RFQ_TYPE, status: "pending" } });
    const cards12Before = await pendingCards();
    const round12 = await postRound(P12, [s12], PADMIN);
    ok(round12.status === 200 && round12.body.ok === true, "项目管理员从表上起草询价（生成并送审）：200", round12.body);
    const v12b = await view(P12, PADMIN);
    const items12 = await db.inquiryItem.findMany({ where: { inquiry: { projectId: P12 } } });
    ok((await pendingCards()) === cards12Before + 1, "多一张待批的发询价卡", { before: cards12Before, after: await pendingCards() });
    ok(rowOf(v12b, s12)?.inquiry.code === "pending" && rowOf(v12b, s12)?.inquiry.detail === null && inquiryStatusZh(rowOf(v12b, s12)!.inquiry as Parameters<typeof inquiryStatusZh>[0]) === "已起草待批" && !("quote" in rowOf(v12b, s12)!), "那一行变成「已起草待批」（看不到金额的人仍没有报价字段）", rowOf(v12b, s12));
    ok(items12.length === 1 && items12.every((i) => i.status === "pending" && i.sentAt === null) && (await db.pendingAction.count({ where: { orgId: ORG, projectId: P12, status: { in: ["approved", "executed"] } } })) === 0 && sends.length === 0 && netCalls === 0, "没有发出任何邮件：询价项仍是待发、卡没被批准或执行、发信 0 次、出网 0 次", { items: items12.map((i) => i.status), sends: sends.length, netCalls });

    // 看不到金额的人批自己起草的卡（spec「待批询价卡的审批面板」）：审批中心判定他能批；卡批准后（正在发出）那一行写「已批准，正在发出」
    const P12b = (await mkProject({ reqs: [{ text: "Fixture blackout roller blinds, 1.5 m wide.", zh: "遮光卷帘，宽 1.5 米。" }] })).id;
    const add12b = await addSupplier(P12b, { name: `合成供应商自批-${stamp}`, email: `selfapprove-${stamp}@fixture.test` }, PADMIN);
    const s12b = String(add12b.body.supplierId);
    const round12b = await postRound(P12b, [s12b], PADMIN);
    const entry12b = (await getEntry(P12b, PADMIN)).body as unknown as { pendingSends: Array<{ actionId: string; approval: { canApprove: boolean; canReject: boolean } | null }> };
    ok(round12b.status === 200 && entry12b.pendingSends.length === 1 && entry12b.pendingSends[0]!.approval?.canApprove === true && entry12b.pendingSends[0]!.approval?.canReject === true, "看不到金额的项目管理员起草后：入口给的审批信息是他能批、能驳回（审批中心原有判定）", entry12b.pendingSends.map((p) => p.approval));
    await db.pendingAction.update({ where: { id: entry12b.pendingSends[0]!.actionId }, data: { status: "approved" } });
    const v12c = await view(P12b, PADMIN);
    ok(rowOf(v12c, s12b)?.inquiry.code === "approved" && inquiryStatusZh(rowOf(v12c, s12b)!.inquiry as Parameters<typeof inquiryStatusZh>[0]) === "已批准，正在发出" && !("quote" in rowOf(v12c, s12b)!), "卡批准后（正在发出）：那一行写「已批准，正在发出」，仍没有报价字段", rowOf(v12c, s12b));

    /* ====== 13 / 14. 询价入口与「「需求」」出口：开关关着逐字不变，开着写「「招标要求」」====== */
    console.log("— 13. 询价入口");
    const reqsOk: ReqIn[] = [{ text: "Fixture LED lantern, 300 lumen.", zh: "LED 营灯，300 流明。" }, { text: "Delivery within 30 days of award.", zh: "授标后 30 天内交付。" }];
    const PNOREQ = (await mkProject({ reqs: [{ text: "Fixture lantern requirement.", status: "AI_EXTRACTED" }] })).id;
    const BUYER_ID = "Harbour Fixture Authority";
    const PID = (await mkProject({ clientOrganization: BUYER_ID, reqs: [{ text: `Goods to be delivered to ${BUYER_ID} warehouse.`, zh: "交到指定仓库。" }] })).id;
    const PNOCLOSE = (await mkProject({ closeDate: null, reqs: reqsOk })).id;
    const sReady = await mkSupplier("可询价");

    // 开关关着：整份响应与改动前逐字节相同
    v2Off();
    for (const [label, P] of [["要求未确认", PNOREQ], ["要求含采购方名称", PID], ["有一张待批卡（带审批信息与正文）", P12], ["没有截标日", PNOCLOSE]] as const) {
      const routeRes = await getEntry(P);
      const expected = await mainEntryText(P);
      ok(routeRes.status === 200 && routeRes.text === expected && !("bidPage" in routeRes.body), `开关关着读询价入口（${label}）：整份 JSON 与按 main 上入口路由的写法重算的结果逐字节相同，没有 bidPage`, routeRes.text === expected ? undefined : { route: routeRes.text.slice(0, 600), main: expected.slice(0, 600) });
    }
    const offNoReq = (await getEntry(PNOREQ)).body as unknown as EntryBody;
    const offId = (await getEntry(PID)).body as unknown as EntryBody;
    ok(offNoReq.state.reason === "no_confirmed_requirements" && offNoReq.state.action?.label === "去「需求」确认要求", "开关关着：要求未确认时入口的出路仍是「去「需求」确认要求」", offNoReq.state);
    // 注：web-entry.ts 预构建失败时把已确认要求数记为 0（`built.ok ? … : 0`），decideRfqEntryState 先判「0 条」再判 IDENTITY_LEAK，
    // 所以经真实入口读到的是 no_confirmed_requirements，入口给不出 identity_leak。main 上就是这样（不是本 change 引入的，开关关着时
    // 不能改），登记在交接里。命中身份时「招标要求」的写法改由网页送审（生成并送审，422 IDENTITY_LEAK）证明，见 13b。
    const PID_STATE_OFF = offId.state;
    // 开关开着：多给 bidPage.hasCloseDate，出路写「「招标要求」」
    v2On();
    const onNoReqRes = await getEntry(PNOREQ);
    const onNoReq = onNoReqRes.body as unknown as EntryBody;
    ok(onNoReq.state.action?.label === "去「招标要求」确认要求" && onNoReq.state.message === offNoReq.state.message && JSON.stringify(onNoReq.bidPage) === '{"hasCloseDate":true}', "开关开着：出路写「去「招标要求」确认要求」、说明不变；bidPage.hasCloseDate = true（有截标日）", { state: onNoReq.state, bidPage: onNoReq.bidPage });
    const { state: _s1, bidPage: _b1, ...onRest } = onNoReq;
    const { state: _s0, ...offRest } = offNoReq;
    void _s1; void _b1; void _s0;
    ok(JSON.stringify(onRest) === JSON.stringify(offRest), "开关开着（本项目表里没有供应商）：除 state 与 bidPage 外，响应与开关关着时相同");
    const onId = (await getEntry(PID)).body as unknown as EntryBody;
    ok(onId.state.reason === PID_STATE_OFF.reason && onId.state.message === PID_STATE_OFF.message, "开关开着、要求含采购方名称：入口的原因与说明与开关关着时相同（只换出路里的「「需求」」）", { on: onId.state, off: PID_STATE_OFF });
    const onNoClose = (await getEntry(PNOCLOSE)).body as unknown as EntryBody;
    ok(JSON.stringify(onNoClose.bidPage) === '{"hasCloseDate":false}', "开关开着、项目没有截标日：bidPage.hasCloseDate = false", onNoClose.bidPage);
    v2On(ORG_B);
    const alEntry = await getEntry(PNOREQ);
    ok(alEntry.text === (await mainEntryText(PNOREQ)) && !("bidPage" in alEntry.body), "组织不在名单里：入口与改动前逐字节相同");
    v2On();

    // 生成并送审失败（要求含采购方名称 → 422 IDENTITY_LEAK；spec tender/supplier-identity-guard「新页面开关开着」）
    console.log("— 13b. 生成并送审、Muse、执行器、预览的说明");
    v2Off();
    const idOff = await postRound(PID, [sReady]);
    const idOffMsg = idOff.body.userMessage as { message: string; action: { label: string } | null } | undefined;
    ok(idOff.status === 422 && idOff.body.errorCode === "IDENTITY_LEAK" && idOffMsg?.action?.label === "去「需求」检查" && (idOffMsg?.message ?? "").startsWith("询价内容含招标身份信息（命中：采购方名称") && !(idOffMsg?.message ?? "").includes(BUYER_ID), "开关关着：要求含采购方名称时网页送审 422 IDENTITY_LEAK，出路仍是「去「需求」检查」，说明不复述原文", idOff.body);
    v2On();
    const idOn = await postRound(PID, [sReady]);
    const idOnMsg = idOn.body.userMessage as { message: string; action: { label: string } | null } | undefined;
    ok(idOn.status === 422 && idOn.body.errorCode === "IDENTITY_LEAK" && idOnMsg?.message === idOffMsg?.message && idOnMsg?.action?.label === "去「招标要求」检查", "开关开着、同一条含采购方名称的要求：网页送审的说明不变，出路为「去「招标要求」检查」（supplier-identity-guard）", idOn.body);
    // 生成并送审失败（要求未确认）
    v2Off();
    const tz = "America/Toronto";
    const expNoReq = rfqErrorToUserMessage("NO_CONFIRMED_REQUIREMENTS", { projectId: PNOREQ, now: new Date(), timeZone: tz });
    const rOffNoReq = await postRound(PNOREQ, [sReady]);
    ok(rOffNoReq.status === 422 && rOffNoReq.body.errorCode === "NO_CONFIRMED_REQUIREMENTS" && JSON.stringify(rOffNoReq.body.userMessage) === JSON.stringify(expNoReq) && (expNoReq.action?.label ?? "").includes("「需求」"), "开关关着：生成并送审失败的说明与出路与改动前逐字相同（「去「需求」确认要求」）", rOffNoReq.body.userMessage);
    v2On();
    const rOnNoReq = await postRound(PNOREQ, [sReady]);
    const onNoReqMsg = rOnNoReq.body.userMessage as UserMsg;
    ok(rOnNoReq.status === 422 && onNoReqMsg.message === expNoReq.message && onNoReqMsg.action?.label === "去「招标要求」确认要求" && onNoReqMsg.action.href === expNoReq.action?.href, "开关开着：生成并送审失败的出路写「去「招标要求」确认要求」，说明与链接不变", onNoReqMsg);

    // 询价单超过 5 MB：网页送审、prepareRfqRound（Muse rfq 拿的那一句）、经 Muse 指令
    process.env.TENDER_RFQ_ATTACHMENT_ENABLED = "1";
    process.env.TENDER_RFQ_ATTACHMENT_ORG_ALLOWLIST = ORG;
    process.env.MUSE_BRIDGE_INTENTS = "status,rfq,approve";
    __setRfqAttachmentPdfRendererForTest(bigRenderer);
    const PBIG5 = (await mkProject({ reqs: reqsOk })).id;
    const origTooLarge = rfqAttachmentFailedMessageZh("too_large");
    const expBig = rfqErrorToUserMessage("ATTACHMENT_FAILED", { projectId: PBIG5, now: new Date(), timeZone: tz, attachmentReason: "too_large" });
    v2Off();
    const bigOffWeb = await postRound(PBIG5, [sReady]);
    const bigOffPrep = await prepareRfqRound({ projectId: PBIG5, orgId: ORG, userId: OWNER, source: "muse", supplierIds: [sReady] });
    const bigOffMuse = await muse({ intent: "rfq", projectId: PBIG5, supplierIds: [sReady] });
    ok(bigOffWeb.status === 422 && bigOffWeb.body.errorCode === "ATTACHMENT_FAILED" && JSON.stringify(bigOffWeb.body.userMessage) === JSON.stringify(expBig) && expBig.message === origTooLarge && origTooLarge.includes("请到「需求」减少要问供应商的要求后再试") && expBig.action?.label === "去「需求」检查",
      "开关关着：网页送审超过 5 MB 的说明与出路与改动前逐字相同", bigOffWeb.body.userMessage);
    ok(!bigOffPrep.ok && bigOffPrep.errorCode === "ATTACHMENT_FAILED" && bigOffPrep.message === origTooLarge, "开关关着：prepareRfqRound（Muse rfq 拿的那一句）与改动前逐字相同", bigOffPrep);
    ok(!bigOffMuse.ok && bigOffMuse.errorCode === "VALIDATION_FAILED" && bigOffMuse.message === origTooLarge, "开关关着：Muse 发询价遇到询价单超过 5 MB → VALIDATION_FAILED，说明与改动前逐字相同", bigOffMuse);
    v2On();
    const bigOnWeb = await postRound(PBIG5, [sReady]);
    const bigOnPrep = await prepareRfqRound({ projectId: PBIG5, orgId: ORG, userId: OWNER, source: "muse", supplierIds: [sReady] });
    const bigOnMuse = await muse({ intent: "rfq", projectId: PBIG5, supplierIds: [sReady] });
    const bigOnMsg = bigOnWeb.body.userMessage as UserMsg;
    ok(bigOnWeb.status === 422 && bigOnMsg.message === requirementsTabCopyV2(origTooLarge) && bigOnMsg.message.includes("请到「招标要求」减少要问供应商的要求后再试") && bigOnMsg.action?.label === "去「招标要求」检查", "开关开着：网页送审写「请到「招标要求」减少要问供应商的要求后再试」，出路为「去「招标要求」检查」", bigOnMsg);
    ok(!bigOnPrep.ok && bigOnPrep.message === bigOnMsg.message && !bigOnMuse.ok && bigOnMuse.errorCode === "VALIDATION_FAILED" && bigOnMuse.message === bigOnMsg.message, "开关开着：prepareRfqRound 与 Muse 指令给的是同一句（网页与 Muse 同一句）", { prep: !bigOnPrep.ok ? bigOnPrep.message : null, muse: bigOnMuse.message });
    v2On(ORG_B);
    const bigAlPrep = await prepareRfqRound({ projectId: PBIG5, orgId: ORG, userId: OWNER, source: "muse", supplierIds: [sReady] });
    ok(!bigAlPrep.ok && bigAlPrep.message === origTooLarge, "组织不在名单里：prepareRfqRound 的说明与改动前逐字相同", bigAlPrep);
    v2On();
    ok((await db.projectInquiry.count({ where: { projectId: PBIG5 } })) === 0 && (await db.pendingAction.count({ where: { projectId: PBIG5 } })) === 0, "超过 5 MB 的几次：零轮次零卡");

    // 批准后发信前附件命中身份：执行器（网页 / 审批中心 / Muse approve 都拿这一句）与预览 409
    __setRfqAttachmentPdfRendererForTest(okRenderer);
    const NORTH = "Northwind Fixture Authority";
    async function identityCard() {
      const P = (await mkProject({ clientOrganization: NORTH, reqs: [{ text: "LED lantern, 300 lumen.", zh: "LED 营灯，300 流明。" }] }));
      const r = await postRound(P.id, [sReady]);
      if (r.status !== 200) throw new Error(`fixture：送审失败 ${r.status} ${r.text}`);
      const card = await db.pendingAction.findFirst({ where: { orgId: ORG, projectId: P.id, type: TENDER_SEND_RFQ_TYPE }, orderBy: { createdAt: "desc" } });
      const payload = card!.payload as unknown as Payload;
      if (!payload.attachment) throw new Error("fixture：卡上没有附件");
      // 起草后确认了一条写着采购方名称的新要求（邮件正文里没有它）
      await db.tenderExtractedRequirement.create({ data: { projectId: P.id, analysisRunId: P.runId!, requirementCode: "R-009", category: "DELIVERY", originalRequirement: `Deliver to ${NORTH} depot.`, chineseTranslation: "交付到指定仓库。", mandatory: true, reviewStatus: "CONFIRMED" } });
      const rebuilt = await rebuildRfqAttachment(payload, payload.attachment);
      if (rebuilt.ok || rebuilt.stale !== "identity") throw new Error("fixture：重排没有命中身份");
      return { projectId: P.id, cardId: card!.id, payload, expectedOff: rfqAttachmentIdentityExecZh(describeIdentityHits(rebuilt.hits)) };
    }
    const ic1 = await identityCard();
    const ctx = { userId: OWNER, role: "user", orgId: ORG };
    v2Off();
    const exOff = await execTenderSendRfq(ic1.payload, ctx, { send: fakeSend });
    ok(!exOff.ok && exOff.errorCode === "RFQ_IDENTITY_LEAK" && exOff.error === ic1.expectedOff && ic1.expectedOff.includes("请到「需求」检查后重新「问供应商要价」") && !ic1.expectedOff.includes(NORTH) && sends.length === 0, "开关关着：执行器发信前的说明与改动前逐字相同（「请到「需求」检查后重新「问供应商要价」」），发信 0 次", exOff);
    const pvOff = await getPreview(ic1.projectId, ic1.cardId);
    ok(pvOff.status === 409 && pvOff.text.includes(`<p>${RFQ_ATTACHMENT_IDENTITY_CARD_ZH}</p>`) && RFQ_ATTACHMENT_IDENTITY_CARD_ZH.includes("到「需求」检查"), "开关关着：附件预览 409 的说明与改动前逐字相同", pvOff.text.slice(-300));
    v2On();
    const exOn = await execTenderSendRfq(ic1.payload, ctx, { send: fakeSend });
    ok(!exOn.ok && exOn.errorCode === "RFQ_IDENTITY_LEAK" && exOn.error === requirementsTabCopyV2(ic1.expectedOff) && (exOn.error ?? "").includes("请到「招标要求」检查后重新「问供应商要价」") && sends.length === 0, "开关开着：执行器写「请到「招标要求」检查后重新「问供应商要价」」，其余一字不变，发信 0 次", exOn);
    const pvOn = await getPreview(ic1.projectId, ic1.cardId);
    ok(pvOn.status === 409 && pvOn.text.includes(`<p>${requirementsTabCopyV2(RFQ_ATTACHMENT_IDENTITY_CARD_ZH)}</p>`) && pvOn.text.includes("到「招标要求」检查后再重新「问供应商要价」"), "开关开着：附件预览 409 写「招标要求」", pvOn.text.slice(-300));
    v2On(ORG_B);
    const exAl = await execTenderSendRfq(ic1.payload, ctx, { send: fakeSend });
    ok(!exAl.ok && exAl.error === ic1.expectedOff, "组织不在名单里：执行器的说明与改动前逐字相同", exAl);
    v2On();
    // 经 Muse approve（= 审批中心的批准）真正走执行器：关着 / 开着各一张卡
    const ic2 = await identityCard();
    const ic3 = await identityCard();
    v2Off();
    const museOff = await muse({ intent: "approve", approvalId: ic2.cardId });
    ok(!museOff.ok && museOff.message === ic2.expectedOff, "开关关着：Muse 批准这张卡，拿到的说明与改动前逐字相同", museOff);
    v2On();
    const museOn = await muse({ intent: "approve", approvalId: ic3.cardId });
    ok(!museOn.ok && museOn.message === requirementsTabCopyV2(ic3.expectedOff) && museOn.message === exOn.error, "开关开着：Muse 批准拿到的说明与网页执行器同一句（写「招标要求」）", { muse: museOn.message, web: exOn.error });
    const ic23Items = await db.inquiryItem.findMany({ where: { inquiry: { projectId: { in: [ic1.projectId, ic2.projectId, ic3.projectId] } } } });
    ok(sends.length === 0 && ic23Items.every((i) => i.status === "pending" && i.sentAt === null), "执行器拒发的几次：一封都没有发，询价项仍待发", { sends: sends.length, items: ic23Items.map((i) => i.status) });
    __setRfqAttachmentPdfRendererForTest(null);
    delete process.env.TENDER_RFQ_ATTACHMENT_ENABLED;
    delete process.env.TENDER_RFQ_ATTACHMENT_ORG_ALLOWLIST;
    delete process.env.MUSE_BRIDGE_INTENTS;

    /* ====== 14. 可选名单在开关开着时并进本项目在用的供应商（排在最近 100 家之外的也在） ====== */
    console.log("— 14. 可选名单并进本项目的供应商");
    const OLD = new Date("2020-01-01T00:00:00Z");
    const PBIG = (await mkProject({ reqs: reqsOk })).id;
    const sOld = await mkSupplier("最早的关联", { updatedAt: OLD });
    const sOldInq = await mkSupplier("最早的只在询价", { updatedAt: new Date(OLD.getTime() + 1000) });
    const sOldRej = await mkSupplier("最早的不用了", { updatedAt: new Date(OLD.getTime() + 2000) });
    const sOldInact = await mkSupplier("最早的已停用", { updatedAt: new Date(OLD.getTime() + 3000), status: "inactive" });
    const sOldCanc = await mkSupplier("最早的只在取消轮次", { updatedAt: new Date(OLD.getTime() + 4000) });
    await mkLink(PBIG, sOld);
    await mkLink(PBIG, sOldRej, "rejected");
    const rb1 = await mkRound(PBIG, 1, "completed");
    await mkItem(rb1.id, sOldInq, "no_response");
    await mkItem(rb1.id, sOldInact, "sent");
    // 「不用了」但第 1 轮回过：表里写「不用了」、没有「向这家询价」，入口名单也不并
    await mkItem(rb1.id, sOldRej, "replied");
    const rb2 = await mkRound(PBIG, 2, "canceled");
    await mkItem(rb2.id, sOldCanc, "sent");
    await db.supplier.createMany({ data: Array.from({ length: 100 }, (_, i) => ({ orgId: ORG, name: `合成批量供应商${i}-${stamp}`, contactEmail: `bulk${i}-${stamp}@fixture.test`, status: "active", createdById: OWNER })) });
    const activeInOrg = await db.supplier.count({ where: { orgId: ORG, status: "active" } });
    v2Off();
    const bigOffRes = await getEntry(PBIG);
    const bigOff = bigOffRes.body as unknown as EntryBody;
    ok(activeInOrg > 101 && !bigOff.suppliers.some((s) => [sOld, sOldInq, sOldRej, sOldInact, sOldCanc].includes(s.id)) && bigOff.suppliers.length === 100, "开关关着：组织在用供应商超过 100 家，最早的那几家不在可选名单里（名单与改动前相同）", { activeInOrg, n: bigOff.suppliers.length });
    ok(bigOffRes.text === (await mainEntryText(PBIG)) && !("bidPage" in bigOff), "开关关着：这个项目的整份入口响应也与按 main 上入口路由的写法重算的结果逐字节相同");
    v2On();
    const bigOn = (await getEntry(PBIG)).body as unknown as EntryBody;
    const onIds = bigOn.suppliers.map((s) => s.id);
    ok(onIds.includes(sOld) && onIds.includes(sOldInq) && bigOn.suppliers.find((s) => s.id === sOld)?.ready === true, "开关开着：本项目关联的、只在询价里的、排在最近 100 家之外的供应商都在名单里（可勾）", { has: [onIds.includes(sOld), onIds.includes(sOldInq)] });
    ok(!onIds.includes(sOldRej) && !onIds.includes(sOldInact) && !onIds.includes(sOldCanc), "开关开着：不用了的（即使在没取消的轮次里回过）、已停用的、只在已取消轮次里的不并进来", { rej: onIds.includes(sOldRej), inact: onIds.includes(sOldInact), canc: onIds.includes(sOldCanc) });
    ok(new Set(onIds).size === onIds.length && onIds.length === bigOff.suppliers.length + 2 && JSON.stringify(bigOn.bidPage) === '{"hasCloseDate":true}', "开关开着：去重、不截断（100 + 2 家），并带 bidPage.hasCloseDate", { n: onIds.length });
    // 已离开组织、项目成员记录还在的只读成员：开关开着也不多看到本项目那几家（入口只要项目读权限）
    await db.projectMember.create({ data: { projectId: PBIG, userId: EXOWNER, role: "viewer", status: "active" } });
    const exReader = await getEntry(PBIG, EXOWNER);
    const exIds = ((exReader.body as unknown as EntryBody).suppliers ?? []).map((s) => s.id);
    ok(exReader.status === 200 && JSON.stringify([...exIds].sort()) === JSON.stringify(bigOff.suppliers.map((s) => s.id).sort()) && !exIds.includes(sOld) && !exIds.includes(sOldInq), "开关开着、已离开组织的项目只读成员：可选名单与开关关着时相同，不多出本项目那几家", { status: exReader.status, n: exIds.length, hasOld: exIds.includes(sOld) });

    /* ============================ 出网 ============================ */
    ok(netCalls === 0 && sends.length === 0, "整份测试：出网 0 次、发信 0 次（不检索、不调模型、不发邮件）", { netCalls, netUrls: netUrls.slice(0, 5), sends: sends.length });
  } catch (e) {
    ok(false, "测试过程中抛错", e instanceof Error ? `${e.message}\n${e.stack?.split("\n").slice(1, 6).join("\n")}` : String(e));
  } finally {
    __setRfqAttachmentPdfRendererForTest(null);
    for (const k of ENV_KEYS) delete process.env[k];
    const runIds = (await db.supplierSearchRun.findMany({ where: { orgId: { in: ORGS } }, select: { id: true } })).map((r) => r.id);
    await db.supplierRequirementMatch.deleteMany({ where: { candidate: { searchRunId: { in: runIds } } } }).catch(() => undefined);
    await db.supplierCandidate.deleteMany({ where: { OR: [{ searchRunId: { in: runIds } }, { orgId: { in: ORGS } }] } });
    await db.supplierDiscoverySignal.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.supplierSearchRun.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.auditLog.deleteMany({ where: auditWhere() });
    await db.pendingAction.deleteMany({ where: { OR: [{ orgId: { in: ORGS } }, { projectId: { in: projectIds } }] } });
    await db.notification.deleteMany({ where: { OR: [{ orgId: { in: ORGS } }, { userId: { in: USERS } }] } });
    await db.inquiryItem.deleteMany({ where: { inquiry: { projectId: { in: projectIds } } } });
    await db.projectInquiry.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.task.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectSupplierLink.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.tenderExtractedRequirement.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.tenderAnalysisSection.deleteMany({ where: { run: { projectId: { in: projectIds } } } }).catch(() => undefined);
    await db.tenderAnalysisRun.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.bidIntelligenceRoom.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.supplier.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.project.deleteMany({ where: { id: { in: projectIds } } });
    await db.emailProvider.deleteMany({ where: { userId: { in: USERS } } });
    await db.principalRoleBinding.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.organizationMember.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.organization.deleteMany({ where: { id: { in: ORGS } } });
    await db.user.deleteMany({ where: { id: { in: USERS } } });
    await db.$disconnect();
  }

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
