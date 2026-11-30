/**
 * BIDPAGE-7 第 ③ 步的文件列表接口——真实 DB（隔离库）经真实路由处理函数
 * （openspec change bid-page-documents-step，spec tender/bid-page-documents「③ 的文件列表接口」「以前的做法生成、可能带金额的文件」）
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated \
 *   npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture（虚构组织 / 用户 / 合成金额）。不生成任何真实文件、不发任何东西。
 */
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 BIDPAGE-7 文件列表接口 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "BIDPAGE-7 第 ③ 步文件列表接口 隔离库测试" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : ""); }
}

type Doc = { id: string; docType: string; version: number; title: string; stale: boolean; createdAt: string; fileUrl: string | null; blobUrl: string | null; restricted?: boolean };

async function main() {
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedOrgAuthorizationProfiles } = await import("@/lib/authorization/seed-org-profiles");
  const route = await import("@/app/api/projects/[id]/bid-page/documents/route");
  const legacyList = await import("@/app/api/projects/[id]/generate-pdf/route");

  console.log("BIDPAGE-7 第 ③ 步文件列表接口——隔离库");
  const stamp = Date.now().toString(36);
  const OWNER = `bp7own_${stamp}`, PADMIN = `bp7pad_${stamp}`, VIEWER = `bp7view_${stamp}`, FINREAD = `bp7fin_${stamp}`, OUTSIDER = `bp7out_${stamp}`;
  const ORG = `bp7org_${stamp}`, ORG_B = `bp7orgb_${stamp}`;
  const users = [OWNER, PADMIN, VIEWER, FINREAD, OUTSIDER];
  const email = (id: string) => `${id}@fixture.test`;
  const ENV_KEYS = ["TENDER_BID_PAGE_V2_ENABLED", "TENDER_BID_PAGE_V2_ORG_ALLOWLIST"];
  for (const k of ENV_KEYS) delete process.env[k];
  const projectIds: string[] = [];

  try {
  for (const id of users) await db.user.create({ data: { id, email: email(id), name: `Fixture ${id}`, role: "user" } });
  await db.organization.create({ data: { id: ORG, name: "Fixture Docs Inc.", code: `bp7-${stamp}`, ownerId: OWNER, industryPackId: "window_covering_services_v1" } });
  await db.organization.create({ data: { id: ORG_B, name: "Other Fixture Org", code: `bp7b-${stamp}`, ownerId: OUTSIDER } });
  for (const u of [OWNER, PADMIN, VIEWER, FINREAD]) await db.organizationMember.create({ data: { orgId: ORG, userId: u, role: u === OWNER ? "org_admin" : "org_member", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG_B, userId: OUTSIDER, role: "org_admin", status: "active" } });
  await seedOrgAuthorizationProfiles(ORG);
  const accounting = await db.roleProfile.findUnique({ where: { orgId_key: { orgId: ORG, key: "accounting" } } });
  if (!accounting) throw new Error("缺少岗位模板 accounting");
  // 企业范围持财务查看权、在项目里是项目管理员：看得到金额、能编辑
  await db.principalRoleBinding.create({ data: { orgId: ORG, principalType: "HUMAN", principalId: FINREAD, roleProfileId: accounting.id, status: "active" } });

  const cookieOf = async (userId: string) => `qy_session=${await createSession({ sub: userId, email: email(userId), role: "user" })}`;
  const call = async (projectId: string, userId: string | null) => {
    const res = await route.GET(new NextRequest(`http://localhost/api/projects/${projectId}/bid-page/documents`, { headers: userId ? { cookie: await cookieOf(userId) } : {} }), { params: Promise.resolve({ id: projectId }) });
    const text = await res.text();
    let body: { documents?: Doc[]; error?: string } = {};
    try { body = JSON.parse(text); } catch { /* 不是 JSON */ }
    return { status: res.status, text, body, cache: res.headers.get("cache-control") };
  };
  const legacyCall = async (projectId: string, userId: string) => {
    const res = await legacyList.GET(new NextRequest(`http://localhost/api/projects/${projectId}/generate-pdf`, { headers: { cookie: await cookieOf(userId) } }), { params: Promise.resolve({ id: projectId }) });
    return { status: res.status, text: await res.text() };
  };

    const P = `bp7proj_${stamp}`;
    projectIds.push(P);
    await db.project.create({ data: { id: P, name: `Fixture Docs Tender ${stamp}`, orgId: ORG, ownerId: OWNER, workDomain: "tender", intakeStatus: "dispatched" } });
    await db.projectMember.create({ data: { projectId: P, userId: PADMIN, role: "project_admin", status: "active" } });
    await db.projectMember.create({ data: { projectId: P, userId: VIEWER, role: "viewer", status: "active" } });
    await db.projectMember.create({ data: { projectId: P, userId: FINREAD, role: "project_admin", status: "active" } });

    const DAY = 86_400_000;
    const base = Date.parse("2026-11-29T12:00:00Z");
    let n = 0;
    const mk = async (docType: string, o: { ago?: number; meta?: Record<string, unknown> | null; blob?: string; version?: number; at?: Date } = {}) => {
      n += 1;
      const blobUrl = o.blob ?? `/api/files/projects/${P}/generated/f${n}.pdf`;
      return db.projectGeneratedDocument.create({
        data: { orgId: ORG, projectId: P, docType, version: o.version ?? 1, title: `合成 ${docType} ${n}`, blobUrl, fileUrl: blobUrl, metaJson: o.meta === null ? null : JSON.stringify(o.meta ?? { renderMode: "chromium_pdf" }), createdById: OWNER, createdAt: o.at ?? new Date(base - (o.ago ?? 0)) },
      });
    };
    // 同事任务单最早生成，之后 35 份供应商询价单——改版前的列表（最近 30 份）里就没有任务单了
    const tasks = await mk("teammate_tasks", { ago: 40 * DAY });
    for (let i = 0; i < 35; i++) await mk("supplier_rfq", { ago: (35 - i) * 3600_000, version: i + 1, meta: { renderMode: "chromium_pdf", conclusionVersion: "rfq_sheet_v1" } });
    const ia = await mk("internal_analysis", { ago: 2 * DAY });
    const cq = await mk("customer_quotation", { ago: 2 * DAY, meta: { renderMode: "chromium_pdf", total: 12345.67, subtotal: 11000, currency: "CAD" } });
    const garbled = await mk("analyst_memo", { ago: 3 * DAY, meta: null, blob: `/api/files/projects/${P}/generated/old.pdf` });
    const memoV1 = await mk("analyst_memo", { at: new Date("2026-08-25T10:00:00Z"), meta: { renderMode: "chromium_pdf", conclusionVersion: "tender-analyst-memo/v1" } });
    const oldDraft = await mk("bid_draft", { at: new Date("2026-11-22T10:00:00Z") });
    const newDraft = await mk("bid_draft", { at: new Date("2026-11-28T10:00:00Z"), version: 2 });
    const oldTech = await mk("tech_confirm", { at: new Date("2026-11-10T10:00:00Z") });
    const privateBlob = await mk("owner_clarification", { ago: DAY, blob: "https://abc.private.blob.vercel-storage.com/projects/x/generated/rfi.pdf" });

    // —— 1. 开关与守卫（规格「③ 的文件列表接口」）——
    const off = await call(P, OWNER);
    ok(off.status === 404 && !off.body.documents, "开关未设：404，没有记录", off.status);
    ok((await call(P, null)).status === 401, "没登录：401（第一步先做项目写权限检查）");
    process.env.TENDER_BID_PAGE_V2_ENABLED = "1";
    process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST = ORG_B;
    ok((await call(P, OWNER)).status === 404, "组织不在名单里：404");
    process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST = ORG;
    const viewer = await call(P, VIEWER);
    ok(viewer.status === 403 && !viewer.body.documents, "项目只读成员：403（与改版前的生成文件列表同一个守卫）", viewer.status);
    ok((await legacyCall(P, VIEWER)).status === 403, "对照：改版前的列表对只读成员也是 403");
    const outsider = await call(P, OUTSIDER);
    ok(outsider.status >= 400 && outsider.status < 500 && !outsider.text.includes("合成"), "别的组织的人：被拒", outsider.status);

    // —— 2. 负责人（看得到金额）——
    const own = await call(P, OWNER);
    const ownDocs = own.body.documents ?? [];
    ok(own.status === 200 && own.cache === "private, no-store", "负责人：200，不缓存", own.cache);
    ok(ownDocs.length === n - 1 && !ownDocs.some((d) => d.id === garbled.id), "全部记录都在（不只最近 30 份），乱码时代的那份照旧滤掉", ownDocs.length);
    ok(ownDocs.some((d) => d.id === tasks.id), "最早那份同事任务单在列表里（改版前的列表只取最近 30 份，会把它挤掉）");
    const legacyOwn = await legacyCall(P, OWNER);
    ok(legacyOwn.status === 200 && !legacyOwn.text.includes(tasks.id), "对照：改版前的列表接口不变，仍只给最近 30 份（里面没有那份任务单）");
    ok(ownDocs.some((d) => d.id === ia.id) && ownDocs.some((d) => d.id === cq.id), "看得到金额：内部项目分析与给客户的报价单都在");
    ok(!/metaJson|12345|11000|"total"|"subtotal"/.test(own.text), "响应里没有 metaJson，也没有给客户的报价单的合计", own.text.match(/metaJson|12345|total/));
    ok(ownDocs.every((d) => !d.restricted) && ownDocs.find((d) => d.id === memoV1.id)?.fileUrl?.startsWith("/api/files/"), "看得到金额：以前做法生成的文件照常有地址");
    const priv = ownDocs.find((d) => d.id === privateBlob.id);
    ok(!!priv?.fileUrl?.startsWith("/api/files/") && !priv.fileUrl.includes("vercel-storage"), "私有存储直链转成代理地址（与改版前的列表同一写法）", priv?.fileUrl);
    ok(ownDocs.map((d) => d.createdAt).join() === [...ownDocs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.version - a.version).map((d) => d.createdAt).join(), "新的在前");

    // —— 3. 项目管理员（能编辑、看不到金额）——
    const pad = await call(P, PADMIN);
    const padDocs = pad.body.documents ?? [];
    ok(pad.status === 200 && !padDocs.some((d) => d.docType === "internal_analysis" || d.docType === "customer_quotation"), "看不到金额：内部项目分析与给客户的报价单一份都没有", padDocs.map((d) => d.docType));
    ok(!pad.text.includes(ia.blobUrl!) && !pad.text.includes(cq.blobUrl!), "看不到金额：这两份的地址不在响应里");
    const restricted = padDocs.filter((d) => d.restricted);
    ok(restricted.map((d) => d.id).sort().join() === [memoV1.id, oldDraft.id, oldTech.id].sort().join(), "以前做法生成、可能带金额的三份（备忘录 v1、CHAIN-2d 之前的起草稿、CHAIN-4b 之前的技术确认表）只给类型、版本、时间", restricted.map((d) => d.docType));
    ok(restricted.every((d) => d.title === "" && d.fileUrl === null && d.blobUrl === null) && !pad.text.includes(memoV1.blobUrl!) && !pad.text.includes(oldDraft.blobUrl!) && !pad.text.includes(oldTech.blobUrl!), "这三份没有标题与地址");
    ok(padDocs.find((d) => d.id === newDraft.id)?.fileUrl === newDraft.fileUrl && !padDocs.find((d) => d.id === newDraft.id)?.restricted, "CHAIN-2d 之后的起草稿照常");
    ok(padDocs.some((d) => d.id === tasks.id) && padDocs.filter((d) => d.docType === "supplier_rfq").every((d) => !d.restricted && !!d.fileUrl), "其余照常（现在的询价单、任务单）");

    // —— 4. 企业范围持财务查看权的项目管理员：看得到金额 ——
    const fin = await call(P, FINREAD);
    ok(fin.status === 200 && (fin.body.documents ?? []).length === ownDocs.length && !(fin.body.documents ?? []).some((d) => d.restricted), "持财务查看权：与负责人同一份");

    // —— 5. 不写库 ——
    const before = await db.projectGeneratedDocument.count({ where: { projectId: P } });
    const auditsBefore = await db.auditLog.count({ where: { projectId: P } });
    await call(P, OWNER);
    await call(P, PADMIN);
    ok((await db.projectGeneratedDocument.count({ where: { projectId: P } })) === before && (await db.auditLog.count({ where: { projectId: P } })) === auditsBefore, "只读：调用前后记录数不变");

    // —— 6. 不是招投标项目 ——
    const PN = `bp7projn_${stamp}`;
    projectIds.push(PN);
    await db.project.create({ data: { id: PN, name: "Fixture non-tender", orgId: ORG, ownerId: OWNER, workDomain: "trade", intakeStatus: "dispatched" } });
    ok((await call(PN, OWNER)).status === 404, "不是招投标项目：404");
  } finally {
    for (const k of ENV_KEYS) delete process.env[k];
    await db.projectGeneratedDocument.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.auditLog.deleteMany({ where: { OR: [{ orgId: { in: [ORG, ORG_B] } }, { userId: { in: users } }, { projectId: { in: projectIds } }] } });
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.project.deleteMany({ where: { id: { in: projectIds } } });
    await db.principalRoleBinding.deleteMany({ where: { orgId: { in: [ORG, ORG_B] } } });
    await db.rolePermissionBinding.deleteMany({ where: { orgId: { in: [ORG, ORG_B] } } }).catch(() => undefined);
    await db.roleProfile.deleteMany({ where: { orgId: { in: [ORG, ORG_B] } } }).catch(() => undefined);
    await db.organizationMember.deleteMany({ where: { orgId: { in: [ORG, ORG_B] } } });
    await db.organization.deleteMany({ where: { id: { in: [ORG, ORG_B] } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
  console.log(`\nBIDPAGE-7 第 ③ 步文件列表接口 隔离库：${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
