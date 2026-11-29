/**
 * CHAIN-3c「是不是同一家」裁决与撤回——真实 DB（隔离库）的对抗用例（交叉验证 2026-11-23 补进正式测试）
 *
 * 覆盖：两个组织同一对互不影响（读裁决按组织过滤）；并发撤回 / 并发裁决只成功一个；
 * 加锁后重读、锁内与锁外各自比对裁决标识（「同事撤回后又重新裁决」，用测试自己先拿住同一把锁来造出确定的先后）；
 * 裁决人不是本组织现有成员时写「本组织以外的人」；没有采购方时撤回 422；槽里待确认条数按记录数；各种身份与请求形状。
 * CHAIN-3e：组织级的全部裁决页（读与撤回）——权限矩阵、不依赖项目记录、撤回后项目随之改变、冲突与并发、响应不带邮箱与用户标识。
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；外部请求一律被替换成计数后报错的假函数（不出站）。
 */
import type { Prisma } from "@prisma/client";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 CHAIN-3c 别名裁决与撤回 DB 对抗用例（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "CHAIN-3c alias decisions DB test" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : ""); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let outbound = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = typeof input === "string" ? input : (input as { url?: string })?.url ?? String(input);
    if (!/^https?:\/\/localhost/.test(url)) { outbound += 1; throw new Error(`blocked outbound in test: ${url}`); }
    return realFetch(input as RequestInfo);
  }) as typeof fetch;

  const saved = { t4: process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY, leads: process.env.TENDER_IMPORT_LEADS_ENABLED, allow: process.env.TENDER_IMPORT_LEADS_ORG_ALLOWLIST };
  process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";
  process.env.TENDER_IMPORT_LEADS_ENABLED = "1";
  delete process.env.TENDER_IMPORT_LEADS_ORG_ALLOWLIST;

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { normalizeBuyerName } = await import("@/lib/corporate-memory/normalize");
  const { normalizeVendorName } = await import("@/lib/tender-intel/awards");
  const { IMPORT_LEAD_ALIAS_AUDIT_ACTION: DEC, IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION: REV } = await import("../alias-decisions");
  const { slotSummaryZh, rejectedPairsSummaryZh } = await import("../aggregate-pure");
  const svc = await import("../service");
  const leadsRoute = await import("@/app/api/projects/[id]/tender-intel/import-leads/route");
  const aliasesRoute = await import("@/app/api/projects/[id]/tender-intel/import-leads/aliases/route");
  const revokeRoute = await import("@/app/api/projects/[id]/tender-intel/import-leads/aliases/revoke/route");
  const orgListRoute = await import("@/app/api/organizations/[orgId]/import-lead-aliases/route");
  const orgRevokeRoute = await import("@/app/api/organizations/[orgId]/import-lead-aliases/revoke/route");
  type View = import("../aggregate-pure").ImportLeadsView;

  const CONFLICT = "同事已经撤回或改过这一对的裁决，页面已更新；请看清现在的结论再操作。";
  const DECIDE_CONFLICT = "同事已经处理过这一对，页面已更新。";

  console.log("CHAIN-3c alias decisions — isolated DB");
  const stamp = Date.now().toString(36);
  const ADMIN = `adv_admin_${stamp}`, POWNER = `adv_powner_${stamp}`, VIEWER = `adv_viewer_${stamp}`, OP = `adv_op_${stamp}`, INACT = `adv_inact_${stamp}`, ADMIN2 = `adv_admin2_${stamp}`, SUPER = `adv_super_${stamp}`, FORMER = `adv_former_${stamp}`, OWNER3 = `adv_owner3_${stamp}`;
  const ORG = `adv_org_${stamp}`, ORG2 = `adv_org2_${stamp}`, ORG3 = `adv_org3_${stamp}`;
  const ORGS = [ORG, ORG2, ORG3];
  const USERS = [ADMIN, POWNER, VIEWER, OP, INACT, ADMIN2, SUPER, FORMER, OWNER3];
  const email = (id: string) => `${id}@fixture.test`;
  for (const id of USERS) await db.user.create({ data: { id, email: email(id), name: `N ${id}`, role: id === SUPER ? "super_admin" : "user" } });
  await db.organization.create({ data: { id: ORG, name: "Adv Org", code: `adv-${stamp}`, ownerId: ADMIN } });
  await db.organization.create({ data: { id: ORG2, name: "Adv Org2", code: `adv2-${stamp}`, ownerId: ADMIN2 } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: ADMIN, role: "org_admin", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: POWNER, role: "org_member", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: VIEWER, role: "org_viewer", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: OP, role: "org_member", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: INACT, role: "org_admin", status: "inactive" } });
  // FORMER：本组织的组织管理员（裁决之后被移出），同时是别的组织的现有成员
  await db.organizationMember.create({ data: { orgId: ORG, userId: FORMER, role: "org_admin", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG2, userId: ADMIN2, role: "org_admin", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG2, userId: FORMER, role: "org_member", status: "active" } });

  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(org: string, ownerId: string, buyer: string | null) {
    seq += 1;
    const id = `adv_proj_${stamp}_${seq}`;
    projectIds.push(id);
    await db.project.create({ data: { id, name: `Adv ${stamp}-${seq}`, orgId: org, ownerId, workDomain: "tender", intakeStatus: "dispatched", clientOrganization: buyer } });
    return id;
  }
  let aseq = 0;
  async function mkAward(org: string, buyer: string, winner: string) {
    aseq += 1;
    const rec = await db.awardRecord.create({ data: { orgId: org, buyerNameRaw: buyer, buyerNameNormalized: normalizeBuyerName(buyer), projectId: null, winnerName: winner, winnerNameNormalized: normalizeVendorName(winner), contractAmount: 1000, currency: "CAD", scopeSummary: "Bedding", awardDate: new Date("2025-03-01T00:00:00Z"), confidence: "HIGH", verificationStatus: "HUMAN_CONFIRMED", status: "ACTIVE", createdByType: "user", createdById: ADMIN } });
    await db.awardRecordSource.create({ data: { orgId: org, awardRecordId: rec.id, sourceType: "USER_ENTRY", sourceKey: `adv:${stamp}-${aseq}`, capturedAt: new Date("2025-03-02T00:00:00Z"), createdById: ADMIN } });
  }
  const cookie = async (id: string) => `qy_session=${await createSession({ sub: id, email: email(id), role: id === SUPER ? "super_admin" : "user" })}`;
  const base = (p: string) => `http://localhost/api/projects/${p}/tender-intel/import-leads`;
  const post = (url: string, body: unknown, who: string) => new NextRequest(url, { method: "POST", headers: { cookie: who, "content-type": "application/json" }, body: JSON.stringify(body) });
  const get = async (p: string, who: string) => {
    const res = await leadsRoute.GET(new NextRequest(base(p), { headers: { cookie: who } }), { params: Promise.resolve({ id: p }) });
    return { status: res.status, json: (await res.json()) as View & { error?: string } };
  };
  const doImport = async (p: string, text: string, who: string) => {
    const res = await leadsRoute.POST(post(base(p), { text }, who), { params: Promise.resolve({ id: p }) });
    return { status: res.status, json: (await res.json()) as { view?: View; error?: string } };
  };
  const decide = async (p: string, body: unknown, who: string) => {
    const res = await aliasesRoute.POST(post(`${base(p)}/aliases`, body, who), { params: Promise.resolve({ id: p }) });
    return { status: res.status, json: (await res.json()) as { view?: View; error?: string; code?: string } };
  };
  const revoke = async (p: string, body: unknown, who: string) => {
    const res = await revokeRoute.POST(post(`${base(p)}/aliases/revoke`, body, who), { params: Promise.resolve({ id: p }) });
    return { status: res.status, json: (await res.json()) as { view?: View; error?: string; code?: string; revokedDecision?: string } };
  };
  const aliasRows = (org: string, action?: string) => db.auditLog.count({ where: { orgId: org, action: action ? action : { in: [DEC, REV] } } });
  const rowsOf = (org: string, pairKey: string, action: string) => db.auditLog.findMany({ where: { orgId: org, action, targetId: svc.aliasTargetId(pairKey) }, orderBy: { createdAt: "asc" } });
  const effective = async (p: string, who: string, pairKey: string) => (await get(p, who)).json.decidedPairs.filter((d) => d.pairKey === pairKey);

  /**
   * 测试先在自己的事务里拿住某一对的那把锁，发出请求，等它在锁上排队（它的锁外判定已经做完）；
   * 再在锁里以「同事」身份写入 `whileHeld` 的那几行，提交、放锁，最后拿到请求的结果。
   */
  const lockKey = (org: string, pairKey: string) => `import-lead-alias:${org}:${svc.aliasTargetId(pairKey)}`;
  const holdLock = async <T>(org: string, pairKey: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey(org, pairKey)}))) AS l`;
      return fn(tx);
    }, { maxWait: 10_000, timeout: 30_000 });
  async function withPairLockHeld<T>(org: string, pairKey: string, fire: () => Promise<T>, whileHeld: (tx: Prisma.TransactionClient, waited: boolean) => Promise<void>): Promise<{ result: T; waited: boolean }> {
    const box: { pending?: Promise<T>; waited: boolean } = { waited: false };
    await holdLock(org, pairKey, async (tx) => {
      box.pending = fire();
      for (let i = 0; i < 100 && !box.waited; i++) {
        const rows = await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
        if ((rows[0]?.n ?? 0) > 0) box.waited = true;
        else await sleep(50);
      }
      await whileHeld(tx, box.waited);
    });
    return { result: await box.pending!, waited: box.waited };
  }

  try {
    const admin = await cookie(ADMIN), powner = await cookie(POWNER), viewer = await cookie(VIEWER), op = await cookie(OP), inact = await cookie(INACT), admin2 = await cookie(ADMIN2), sup = await cookie(SUPER), former = await cookie(FORMER);
    // —— 第 1–14 节（中途出错也不跳过第 15 节） ——
    try {
    const BUYER = "Town of Adversarial Fixture";
    const W1 = "Alpha Linen Supply Inc.", W2 = "Alpha Linen Supply Wholesale", W3 = "Beta Tents Inc.";
    for (const w of [W1, W2, W3]) { await mkAward(ORG, BUYER, w); await mkAward(ORG2, BUYER, w); }
    const pA = await mkProject(ORG, POWNER, BUYER); // 项目负责人是 org_member
    const pA2 = await mkProject(ORG, ADMIN, BUYER);
    const pB = await mkProject(ORG2, ADMIN2, BUYER);
    for (const p of [pA, pA2]) {
      await db.projectMember.create({ data: { projectId: p, userId: VIEWER, role: "viewer", status: "active" } });
      await db.projectMember.create({ data: { projectId: p, userId: OP, role: "project_admin", status: "active" } });
      await db.projectMember.create({ data: { projectId: p, userId: INACT, role: "viewer", status: "active" } });
    }
    const CSV = ["Importer,Exporter,URL", "Alpha Linen Supply,Ningbo A Co,https://example.test/a/1", "Alpha Linen Supply,Ningbo B Co,https://example.test/a/2", "Beta Tents,Fuzhou T Co,https://example.test/a/3"].join("\n");

    // —— 1. 导入；一条记录同时涉及两对；待确认条数按记录数 ——
    const ia = await doImport(pA, CSV, powner);
    ok(ia.status === 200 && ia.json.view?.suggestions.length === 3 && ia.json.view.canDecideAliases === false && ia.json.view.canEdit === true, "项目负责人（org_member）能导入；canDecideAliases 为 false；三对待确认", ia.json.view && { s: ia.json.view.suggestions.map((s) => [s.importerName, s.winnerName, s.recordCount]), c: ia.json.view.canDecideAliases });
    const ib = await doImport(pB, CSV, admin2);
    ok(ib.status === 200 && ib.json.view?.suggestions.length === 3, "别的组织同采购方的项目导入同一批：三对待确认");
    const sug = ia.json.view!.suggestions;
    const k1 = sug.find((s) => s.winnerName === W1)!.pairKey, k2 = sug.find((s) => s.winnerName === W2)!.pairKey, k3 = sug.find((s) => s.winnerName === W3)!.pairKey;
    ok(sug.find((s) => s.pairKey === k1)?.recordCount === 2 && sug.find((s) => s.pairKey === k2)?.recordCount === 2, "一条记录（Alpha Linen Supply）同时涉及两对");
    ok(ia.json.view!.storedLeadCount === 3 && ia.json.view!.pendingLeadCount === 3 && slotSummaryZh(ia.json.view!) === "已导入 3 条进口记录，都在等组织管理员确认是不是同一家（打开进口线索查看）。", "待确认条数按记录数：3 条（不是各对条数相加的 5），槽里「都在等」", { stored: ia.json.view!.storedLeadCount, pending: ia.json.view!.pendingLeadCount });

    // —— 2. 权限：各种不是组织管理员的身份 ——
    const r0 = await aliasRows(ORG);
    const nonAdmins: Array<[string, string, number]> = [["项目负责人（org_member）", powner, 403], ["项目管理员（org_member）", op, 403], ["org_viewer + 项目 viewer", viewer, 403], ["已停用的 org_admin + 项目成员", inact, 404], ["别的组织的管理员", admin2, 404]];
    for (const [label, who, exp] of nonAdmins) {
      const d = await decide(pA, { pairKey: k1, decision: "CONFIRMED" }, who);
      const r = await revoke(pA, { pairKey: k1, decisionId: "x", reason: "r" }, who);
      ok(d.status === exp && r.status === exp, `${label}：裁决 ${exp}、撤回 ${exp}`, [d.status, r.status, d.json.error]);
    }
    ok((await revoke(pA, {}, powner)).status === 403, "不是组织管理员、请求体为空：403（权限在请求完整之前）");
    ok((await aliasRows(ORG)) === r0, "不是组织管理员的各种调用：没有写审计行");

    // —— 3. 两对否决（一条记录涉及两对）：单独计数与槽里那一行按实际待确认的条数说 ——
    ok((await decide(pA, { pairKey: k1, decision: "REJECTED" }, admin)).status === 200 && (await decide(pA, { pairKey: k2, decision: "REJECTED" }, admin)).status === 200, "组织管理员否决 k1、k2");
    const v = (await get(pA, admin)).json;
    const rejPairs = v.decidedPairs.filter((d) => d.decision === "REJECTED");
    ok(rejPairs.length === 2 && v.rejectedPairRecordCount === 2 && rejPairs.reduce((a, d) => a + d.recordCount, 0) === 4, "已标为不是同一家 2 对、涉及 2 条（去重；各对条数相加是 4）", { n: rejPairs.length, m: v.rejectedPairRecordCount });
    ok(v.storedLeadCount === 3 && v.pendingLeadCount === 1 && v.suggestions.length === 1 && slotSummaryZh(v) === "已导入 3 条进口记录，其中 1 条在等组织管理员确认是不是同一家（打开进口线索查看）。" && rejectedPairsSummaryZh(v) === "已标为不是同一家 2 对（涉及 2 条进口记录）", "槽里：其中 1 条在等（不说「都在等」），与「另有 1 对」「已标为不是同一家 2 对」不矛盾", [slotSummaryZh(v), rejectedPairsSummaryZh(v), v.pendingLeadCount]);

    // —— 4. 两个组织同一对互不影响（读裁决按组织过滤） ——
    const vb = (await get(pB, admin2)).json;
    ok(vb.suggestions.length === 3 && vb.decidedPairs.length === 0 && vb.rejectedPairRecordCount === 0 && vb.pendingLeadCount === 3, "别的组织的同一对不受本组织否决影响：仍是三对待确认、没有已裁决的", { s: vb.suggestions.length, d: vb.decidedPairs.length });
    const dk1 = v.decidedPairs.find((d) => d.pairKey === k1)!;
    const xr = await revoke(pB, { pairKey: k1, decisionId: dk1.decisionId, reason: "跨组织" }, admin2);
    ok(xr.status === 409 && (await aliasRows(ORG2)) === 0, "别的组织的管理员在自己的项目里拿本组织的裁决标识撤回：409，不写", xr);
    ok((await effective(pA, admin, k1)).some((d) => d.decisionId === dk1.decisionId), "本组织的裁决仍有效");
    const b1 = await decide(pB, { pairKey: k1, decision: "CONFIRMED" }, admin2);
    const aK1 = await effective(pA, admin, k1);
    ok(b1.status === 200 && aK1.length === 1 && aK1[0].decision === "REJECTED" && aK1[0].decisionId === dk1.decisionId && !(await get(pA, admin)).json.exporters.some((e) => e.exporterName === "Ningbo A Co"), "别的组织确认同一对（更晚）：本组织仍是否决、记录不进汇总", { b1: b1.status, aK1 });

    // —— 5. 撤回标识与请求的各种错 ——
    const orgTwoRow = await db.auditLog.findFirst({ where: { orgId: ORG2, action: DEC } });
    for (const [label, id] of [["别的组织那条裁决的标识", orgTwoRow!.id], ["不存在的标识", "c_nonexistent"], ["空白标识", " "]] as const) {
      const r = await revoke(pA, { pairKey: k1, decisionId: id, reason: "x" }, admin);
      ok(r.status === 409 && r.json.error === CONFLICT, `撤回带${label}：409`, r.status);
    }
    ok((await revoke(pA, { pairKey: k1, decisionId: dk1.decisionId, reason: 123 }, admin)).status === 400, "原因不是字符串：400");
    ok((await revoke(pA, { pairKey: k1, decisionId: 5, reason: "x" }, admin)).status === 400, "裁决标识不是字符串：400");

    // —— 6. 并发撤回同一条：只成功一个 ——
    const before6 = await aliasRows(ORG);
    const conc = await Promise.all(Array.from({ length: 6 }, (_, i) => revoke(pA, { pairKey: k1, decisionId: dk1.decisionId, reason: `并发 ${i}` }, i % 2 ? sup : admin)));
    const st = conc.map((c) => c.status).sort();
    ok(st.filter((s) => s === 200).length === 1 && st.filter((s) => s === 409).length === 5 && (await rowsOf(ORG, k1, REV)).length === 1 && (await aliasRows(ORG)) === before6 + 1, "6 个并发撤回同一条：1 个 200、5 个 409、只多 1 行撤回", st);
    ok((await aliasRows(ORG2, REV)) === 0 && (await effective(pB, admin2, k1)).some((d) => d.decision === "CONFIRMED"), "本组织撤回不影响别的组织对同一对的确认");

    // —— 7. 并发裁决同一对：只成功一个 ——
    const cd = await Promise.all([decide(pA, { pairKey: k1, decision: "CONFIRMED" }, admin), decide(pA, { pairKey: k1, decision: "REJECTED" }, sup), decide(pA, { pairKey: k1, decision: "CONFIRMED" }, admin)]);
    const cds = cd.map((c) => c.status).sort();
    const effK1 = await effective(pA, admin, k1);
    ok(cds.filter((s) => s === 200).length === 1 && cds.filter((s) => s === 409).length === 2 && effK1.length === 1 && (await rowsOf(ORG, k1, DEC)).length === 2, "3 个并发裁决：1 个 200、2 个 409、只多 1 行裁决", { cds, effK1 });

    // —— 8. 锁内重读并比对标识：请求的锁外判定已通过，等锁期间同事撤回又重新裁决 → 409、不写 ——
    {
      const cur = effK1[0];
      const decRow = (await rowsOf(ORG, k1, DEC)).find((r) => r.id === cur.decisionId)!;
      const prev = JSON.parse(decRow.afterData ?? "{}") as Record<string, unknown>;
      let colleagueDecisionId = "";
      const { result, waited } = await withPairLockHeld(ORG, k1, () => revoke(pA, { pairKey: k1, decisionId: cur.decisionId, reason: "锁内重读" }, admin), async (tx, w) => {
        if (!w) return;
        const at = new Date().toISOString();
        await tx.auditLog.create({ data: { userId: SUPER, orgId: ORG, projectId: pA, action: REV, targetType: "import_lead_alias", targetId: svc.aliasTargetId(k1), beforeData: decRow.afterData, afterData: JSON.stringify({ pairKey: k1, revokedAuditId: cur.decisionId, revokedBy: SUPER, revokedAt: at, reason: "同事撤回" }) } });
        const row = await tx.auditLog.create({ data: { userId: SUPER, orgId: ORG, projectId: pA, action: DEC, targetType: "import_lead_alias", targetId: svc.aliasTargetId(k1), afterData: JSON.stringify({ ...prev, decision: prev.decision === "CONFIRMED" ? "REJECTED" : "CONFIRMED", decidedBy: SUPER, decidedAt: at }) } });
        colleagueDecisionId = row.id;
      });
      const revs = await rowsOf(ORG, k1, REV);
      const pointsTo = (id: string) => revs.filter((r) => (JSON.parse(r.afterData ?? "{}") as { revokedAuditId?: string }).revokedAuditId === id).length;
      const now8 = await effective(pA, admin, k1);
      ok(waited && result.status === 409 && result.json.error === CONFLICT && revs.length === 2 && pointsTo(cur.decisionId) === 1 && pointsTo(colleagueDecisionId) === 0 && now8.length === 1 && now8[0].decisionId === colleagueDecisionId, "等锁期间同事撤回又重新裁决：锁内重读、标识对不上 → 409，没有撤掉同事的新裁决", { waited, status: result.status, revs: revs.length, now8 });
    }

    // —— 9. 锁外先比对标识：拿旧标识撤回时不去排队等锁，锁被占着也直接 409 ——
    {
      const stale = (await rowsOf(ORG, k1, DEC))[0].id; // 已被撤回的那条
      const before9 = await aliasRows(ORG);
      const box: { pending?: Promise<Awaited<ReturnType<typeof revoke>>> } = {};
      const raced = await holdLock(ORG, k1, async () => {
        box.pending = revoke(pA, { pairKey: k1, decisionId: stale, reason: "旧标识" }, admin);
        return Promise.race([box.pending.then((r) => r.status), sleep(4000).then(() => "TIMEOUT" as const)]);
      });
      const final9 = await box.pending!;
      ok(raced === 409 && final9.json.error === CONFLICT && (await aliasRows(ORG)) === before9, "拿旧标识撤回：锁被占着时也立即 409（锁外先比对，不排队），不写", { raced, status: final9.status });
    }

    // —— 10. 裁决也在锁内重读：等锁期间同事已裁决 → 409、只有同事那一行 ——
    {
      const cur = (await effective(pA, admin, k1))[0];
      ok((await revoke(pA, { pairKey: k1, decisionId: cur.decisionId, reason: "让它回到待确认" }, admin)).status === 200 && (await get(pA, admin)).json.suggestions.some((s) => s.pairKey === k1), "撤回同事的新裁决：回到待确认");
      const decBefore = (await rowsOf(ORG, k1, DEC)).length;
      const sample = JSON.parse((await rowsOf(ORG, k1, DEC))[0].afterData ?? "{}") as Record<string, unknown>;
      let colleague = "";
      const { result, waited } = await withPairLockHeld(ORG, k1, () => decide(pA, { pairKey: k1, decision: "CONFIRMED" }, admin), async (tx, w) => {
        if (!w) return;
        const row = await tx.auditLog.create({ data: { userId: SUPER, orgId: ORG, projectId: pA, action: DEC, targetType: "import_lead_alias", targetId: svc.aliasTargetId(k1), afterData: JSON.stringify({ ...sample, decision: "REJECTED", decidedBy: SUPER, decidedAt: new Date().toISOString() }) } });
        colleague = row.id;
      });
      const now10 = await effective(pA, admin, k1);
      ok(waited && result.status === 409 && result.json.error === DECIDE_CONFLICT && (await rowsOf(ORG, k1, DEC)).length === decBefore + 1 && now10.length === 1 && now10[0].decisionId === colleague && now10[0].decision === "REJECTED", "等锁期间同事已裁决：锁内重读 → 409，只多同事那一行", { waited, status: result.status, now10 });
    }

    // —— 11. 两个管理员同时撤回同一条；同组织另一个项目随之回到待确认 ——
    {
      const cur = (await effective(pA, admin, k1))[0];
      const mix = await Promise.all([revoke(pA, { pairKey: k1, decisionId: cur.decisionId, reason: "交错" }, admin), revoke(pA, { pairKey: k1, decisionId: cur.decisionId, reason: "交错 2" }, sup)]);
      ok(mix.map((m) => m.status).sort().join() === "200,409", "两个管理员同时撤回同一条：一个成功、一个 409", mix.map((m) => m.status));
      const imp2 = await doImport(pA2, "Importer,Exporter,URL\nAlpha Linen Supply,Dalian X Co,https://example.test/a2/1\n", admin);
      ok(imp2.json.view?.suggestions.some((s) => s.pairKey === k1) === true, "同组织另一个项目：撤回后这一对重新待确认");
    }

    // —— 12. 裁决人不是本组织现有成员（已被移出、但是别的组织的现有成员）：写「本组织以外的人」 ——
    {
      const f = await decide(pA, { pairKey: k3, decision: "CONFIRMED" }, former);
      const named = f.json.view?.decidedPairs.find((d) => d.pairKey === k3)?.deciderName;
      await db.organizationMember.update({ where: { orgId_userId: { orgId: ORG, userId: FORMER } }, data: { status: "inactive" } });
      const after = (await get(pA, admin)).json.decidedPairs.find((d) => d.pairKey === k3);
      const vals: string[] = [];
      const walk = (x: unknown) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") Object.values(x).forEach(walk); else if (typeof x === "string") vals.push(x); };
      walk((await get(pA, admin)).json);
      ok(f.status === 200 && named === `N ${FORMER}` && after?.deciderName === "本组织以外的人" && !vals.some((s) => s.includes(FORMER)), "裁决人被移出本组织（仍是别的组织的成员）：写「本组织以外的人」，不带名字与用户 id", { named, after: after?.deciderName });
      const s = await decide(pA, { pairKey: k1, decision: "CONFIRMED" }, sup);
      ok(s.status === 200 && s.json.view?.decidedPairs.find((d) => d.pairKey === k1)?.deciderName === "本组织以外的人", "平台超级管理员（不是本组织成员）裁决：写「本组织以外的人」");
    }

    // —— 13. 没有采购方：撤回 422（与导入同一判定），不写 ——
    {
      const pNoBuyer = await mkProject(ORG, ADMIN, null);
      const before = await aliasRows(ORG);
      const r = await revoke(pNoBuyer, { pairKey: k1, decisionId: "x", reason: "x" }, admin);
      ok(r.status === 422 && r.json.error === "项目没有采购方名称，没法找历史中标者。" && (await aliasRows(ORG)) === before, "项目没有采购方：撤回 422（中标者那句说明），不写", r);
    }

    // —— 14. 开关与白名单；原因 200 字 ——
    process.env.TENDER_IMPORT_LEADS_ORG_ALLOWLIST = ORG2;
    const g = await get(pA, admin), d404 = await decide(pA, { pairKey: k2, decision: "CONFIRMED" }, admin), r404 = await revoke(pA, { pairKey: k2, decisionId: "x", reason: "x" }, admin);
    delete process.env.TENDER_IMPORT_LEADS_ORG_ALLOWLIST;
    ok(g.status === 404 && d404.status === 404 && r404.status === 404, "白名单不含本组织：读、裁决、撤回都 404", [g.status, d404.status, r404.status]);
    process.env.TENDER_IMPORT_LEADS_ENABLED = "0";
    const sr = await revoke(pA, { pairKey: k2, decisionId: "x", reason: "x" }, sup);
    process.env.TENDER_IMPORT_LEADS_ENABLED = "1";
    ok(sr.status === 404, "开关关：平台超级管理员撤回也 404", sr.status);
    const dk2 = (await effective(pA, admin, k2))[0];
    const long = await revoke(pA, { pairKey: k2, decisionId: dk2.decisionId, reason: "错".repeat(200) }, admin);
    const last = (await rowsOf(ORG, k2, REV)).pop();
    ok(long.status === 200 && (JSON.parse(last?.afterData ?? "{}") as { reason?: string }).reason === "错".repeat(200), "原因 200 个汉字：通过，原样写入", long.status);


    } catch (e) {
      fail++;
      console.error("  ✗ 第 1–14 节中途出错（第 15 节照跑）", e);
    }

    // —— 15. CHAIN-3e 组织级的全部裁决（新组织 ORG3，干净的数据；单独包一层，前面出错也照跑） ——
    try {
      const { aliasPairKey } = await import("@/lib/tender-competition/company-identity");
      const suppliersRoute = await import("@/app/api/projects/[id]/tender-intel/import-leads/suppliers/route");
      await db.organization.create({ data: { id: ORG3, name: "Adv Org3", code: `adv3-${stamp}`, ownerId: OWNER3 } });
      await db.organizationMember.create({ data: { orgId: ORG3, userId: OWNER3, role: "org_owner", status: "active" } });
      await db.organizationMember.create({ data: { orgId: ORG3, userId: ADMIN, role: "org_admin", status: "active" } });
      await db.organizationMember.create({ data: { orgId: ORG3, userId: POWNER, role: "org_member", status: "active" } });
      await db.organizationMember.create({ data: { orgId: ORG3, userId: INACT, role: "org_admin", status: "inactive" } });
      const owner3 = await cookie(OWNER3);
      // 第 15 节里的显示名不含用户 id（遍历响应时任何含用户 id 的值都算泄露）
      await db.user.update({ where: { id: ADMIN }, data: { name: "管理员甲" } });
      await db.user.update({ where: { id: OWNER3 }, data: { name: "所有者乙" } });
      const B3 = "City of Org Page Fixture";
      const X1 = "Glacier Linen Supply Inc.", Y1 = "Delta Tents Inc.", Z1 = "Echo Blinds Inc.", V1 = "Fjord Mattress Inc.";
      for (const w of [X1, Y1, Z1, V1]) await mkAward(ORG3, B3, w);
      const q1 = await mkProject(ORG3, POWNER, B3), q2 = await mkProject(ORG3, ADMIN, B3), q3 = await mkProject(ORG3, ADMIN, B3);
      const orgUrl = (org: string) => `http://localhost/api/organizations/${org}/import-lead-aliases`;
      type OrgPage = import("../aggregate-pure").OrgDecisionsResponse & { error?: string; code?: string };
      const orgGet = async (who: string | null, q = "", org = ORG3) => {
        const res = await orgListRoute.GET(new NextRequest(`${orgUrl(org)}${q}`, { headers: who ? { cookie: who } : {} }), { params: Promise.resolve({ orgId: org }) });
        return { status: res.status, cache: res.headers.get("cache-control") ?? "", json: (await res.json()) as OrgPage };
      };
      const orgRevoke = async (body: unknown, who: string, org = ORG3) => {
        const res = await orgRevokeRoute.POST(post(`${orgUrl(org)}/revoke`, body, who), { params: Promise.resolve({ orgId: org }) });
        return { status: res.status, cache: res.headers.get("cache-control") ?? "", json: (await res.json()) as { error?: string; code?: string; revokedDecision?: string; importerName?: string; winnerName?: string } };
      };
      /** 直接写一条裁决审计行（与服务写的形状相同），用来造各种边角 */
      const insertDecision = async (org: string, nameA: string, nameB: string, decision: "CONFIRMED" | "REJECTED", by: string, projectId: string | null, names = true) => {
        const pairKey = aliasPairKey(nameA, nameB);
        const at = new Date().toISOString();
        const row = await db.auditLog.create({ data: { userId: by, orgId: org, projectId, action: DEC, targetType: "import_lead_alias", targetId: svc.aliasTargetId(pairKey), afterData: JSON.stringify({ pairKey, nameA: names ? nameA : "", nameB: names ? nameB : "", decision, decidedBy: by, decidedAt: at }) } });
        return { pairKey, id: row.id };
      };
      // 项目甲（q1）有 Glacier 的记录；项目乙（q2）有 Delta、Fjord 的记录；项目丙（q3）有 Echo 的记录（之后删掉项目）
      const i1 = await doImport(q1, "Importer,Exporter,URL\nGlacier Linen Supply,Ningbo G Co,https://example.test/g/1\n", powner);
      const i2 = await doImport(q2, "Importer,Exporter,URL\nDelta Tents,Fuzhou D Co,https://example.test/d/1\nFjord Mattress,Qingdao F Co,https://example.test/f/1\n", admin);
      const i3 = await doImport(q3, "Importer,Exporter,URL\nEcho Blinds,Xiamen E Co,https://example.test/e/1\n", admin);
      const pk = (v: View | undefined, w: string) => v?.suggestions.find((x) => x.winnerName === w)?.pairKey ?? "";
      const kX = pk(i1.json.view, X1), kY = pk(i2.json.view, Y1), kV = pk(i2.json.view, V1), kZ = pk(i3.json.view, Z1);
      ok(!!kX && !!kY && !!kV && !!kZ, "ORG3 三个项目导入：四对待确认", [i1.status, i2.status, i3.status]);
      ok((await decide(q1, { pairKey: kX, decision: "CONFIRMED" }, admin)).status === 200 && (await decide(q2, { pairKey: kY, decision: "REJECTED" }, admin)).status === 200 && (await decide(q3, { pairKey: kZ, decision: "CONFIRMED" }, owner3)).status === 200 && (await decide(q2, { pairKey: kV, decision: "CONFIRMED" }, admin)).status === 200, "ORG3：确认 Glacier（项目甲）、否决 Delta（项目乙）、确认 Echo（项目丙）、确认 Fjord（项目乙）");
      // Glacier 的出口商加入供应商库（之后在组织页撤回，关联不应解除）
      const exG = (await get(q1, admin)).json.exporters.find((e) => e.exporterName === "Ningbo G Co");
      const addG = exG ? await suppliersRoute.POST(post(`${base(q1)}/suppliers`, { exporterKey: exG.exporterKey }, admin), { params: Promise.resolve({ id: q1 }) }) : null;
      const linkedBefore = await db.supplierDiscoverySignal.count({ where: { orgId: ORG3, projectId: q1, linkedSupplierId: { not: null } } });
      ok(addG?.status === 200 && linkedBefore === 1, "Glacier 的出口商加入供应商库：1 条线索已关联", { status: addG?.status, linkedBefore });
      // Fjord 在项目面板撤回（不再列）；Delta 否决后项目乙的那条记录没了（模拟否决期间记录没保存）；项目丙被删除（审计行的项目随之清空，与删除接口同一做法）
      const dV = (await get(q2, admin)).json.decidedPairs.find((d) => d.pairKey === kV)!;
      ok((await revoke(q2, { pairKey: kV, decisionId: dV.decisionId, reason: "项目面板撤回" }, admin)).status === 200, "Fjord 在项目面板撤回");
      const projRevokeRow = (await rowsOf(ORG3, kV, REV))[0];
      const q2Signals = await db.supplierDiscoverySignal.findMany({ where: { orgId: ORG3, projectId: q2 }, select: { id: true, rawMetadataJson: true } });
      await db.supplierDiscoverySignal.deleteMany({ where: { id: { in: q2Signals.filter((x) => JSON.stringify(x.rawMetadataJson ?? "").includes("Delta Tents")).map((x) => x.id) } } });
      const rY404 = await revoke(q2, { pairKey: kY, decisionId: "x", reason: "x" }, admin);
      ok(!(await get(q2, admin)).json.decidedPairs.some((d) => d.pairKey === kY) && rY404.status === 404 && rY404.json.code === "PAIR_NOT_IN_PROJECT", "Delta 的记录没了：项目乙的面板看不到也撤回不了这一对（404）");
      await db.supplierDiscoverySignal.deleteMany({ where: { projectId: q3 } });
      await db.auditLog.updateMany({ where: { projectId: q3 }, data: { projectId: null } });
      await db.project.delete({ where: { id: q3 } });
      // 边角：待分派项目里（只有平台超级管理员看得到）的裁决；审计行指向别的组织的项目；裁决记录里没有名称；指向 Echo 那条裁决、但审计目标是别的对的坏撤回行
      const q4 = `adv_proj_${stamp}_pend`;
      projectIds.push(q4);
      await db.project.create({ data: { id: q4, name: `Adv ${stamp} 待分派`, orgId: ORG3, ownerId: SUPER, workDomain: "tender", intakeStatus: "pending_dispatch", clientOrganization: B3 } });
      const qo = await mkProject(ORG2, ADMIN2, B3);
      const hPend = await insertDecision(ORG3, "Hotel Linen", "Hotel Linen Inc.", "CONFIRMED", SUPER, q4);
      const hOther = await insertDecision(ORG3, "India Tents", "India Tents Inc.", "REJECTED", ADMIN, qo);
      const hNoName = await insertDecision(ORG3, "Juliet Blinds", "Juliet Blinds Inc.", "CONFIRMED", ADMIN, null, false);
      const hGone = await insertDecision(ORG3, "Lima Tents", "Lima Tents Inc.", "CONFIRMED", INACT, null);
      const echoDecision = (await rowsOf(ORG3, kZ, DEC))[0];
      await db.auditLog.create({ data: { userId: ADMIN, orgId: ORG3, projectId: null, action: REV, targetType: "import_lead_alias", targetId: svc.aliasTargetId(hOther.pairKey), afterData: JSON.stringify({ pairKey: hOther.pairKey, revokedAuditId: echoDecision.id, revokedBy: ADMIN, revokedAt: new Date().toISOString(), reason: "坏行" }) } });

      // 权限矩阵与开关
      const anon = await orgGet(null), outsider = await orgGet(admin2), editor = await orgGet(powner), inactive = await orgGet(inact), adminR = await orgGet(admin), ownerR = await orgGet(owner3), superR = await orgGet(sup);
      ok(anon.status === 401 && outsider.status === 404 && outsider.json.error === "没有找到这个组织，或你不是它的成员。" && inactive.status === 404 && inactive.json.error === "没有找到这个组织，或你不是它的成员。" && editor.status === 403 && editor.json.code === "NOT_ORG_ADMIN" && editor.json.error === "只有组织管理员能查看和撤回本组织的全部「是不是同一家」裁决。" && adminR.status === 200 && ownerR.status === 200 && superR.status === 200, "组织页权限：未登录 401、别的组织成员 404、已停用的 org_admin 404、项目编辑者 403（NOT_ORG_ADMIN）、组织管理员 / 所有者 / 平台超级管理员 200", [anon.status, outsider.status, inactive.status, editor.status, adminR.status, ownerR.status, superR.status]);
      ok([anon, outsider, inactive, editor, adminR].every((r) => r.cache.includes("no-store")) && !JSON.stringify([anon.json, outsider.json, inactive.json, editor.json]).includes("Glacier"), "组织页 401 / 404 / 403 / 200 都不缓存；401 / 404 / 403 不带任何裁决内容");
      process.env.TENDER_IMPORT_LEADS_ENABLED = "0";
      const offG = await orgGet(admin), offR = await orgRevoke({ pairKey: kX, decisionId: "x", reason: "x" }, admin), offEditor = await orgGet(powner), offOutsider = await orgGet(admin2);
      process.env.TENDER_IMPORT_LEADS_ENABLED = "1";
      process.env.TENDER_IMPORT_LEADS_ORG_ALLOWLIST = ORG;
      const wlG = await orgGet(admin);
      delete process.env.TENDER_IMPORT_LEADS_ORG_ALLOWLIST;
      ok([offG, offR, offEditor, wlG].every((r) => r.status === 404 && r.json.code === "NOT_ENABLED" && r.json.error === "本组织没有开启进口线索。" && r.cache.includes("no-store")), "开关关、白名单不含本组织：组织管理员读与撤回、项目编辑者读都 404（NOT_ENABLED）", [offG.status, offR.status, offEditor.status, wlG.status, offEditor.json.code]);
      ok(offOutsider.status === 404 && offOutsider.json.code === undefined && offOutsider.json.error === "没有找到这个组织，或你不是它的成员。", "开关关时不是本组织成员：仍是「没有找到这个组织」那句（成员身份先于开关判）", offOutsider.json);
      const ghostG = await orgGet(sup, "", `adv_ghost_${stamp}`), ghostR = await orgRevoke({ pairKey: kX, decisionId: "x", reason: "x" }, sup, `adv_ghost_${stamp}`);
      ok(ghostG.status === 404 && ghostG.json.error === "没有找到这个组织，或你不是它的成员。" && ghostR.status === 404 && ghostR.json.error === "没有找到这个组织，或你不是它的成员。" && ghostG.cache.includes("no-store") && ghostR.cache.includes("no-store"), "平台超级管理员读或撤回不存在的组织：404（不回空列表）", [ghostG.status, ghostR.status]);
      const before15 = await aliasRows(ORG3);
      const ed403 = await orgRevoke({ pairKey: kX, decisionId: "x", reason: "x" }, powner), ed403b = await orgRevoke({}, powner);
      ok(ed403.status === 403 && ed403.json.code === "NOT_ORG_ADMIN" && ed403b.status === 403 && (await aliasRows(ORG3)) === before15, "项目编辑者在组织页撤回：403（NOT_ORG_ADMIN），不写（权限在请求完整之前）");

      // 列表：不依赖项目记录；项目只给看得到的；没有名称的那一对写键；坏撤回行不撤 Echo
      const L = adminR.json;
      const byKey = (k: string, page: OrgPage = L) => page.decisions.find((d) => d.pairKey === k);
      const q1Name = (await db.project.findUnique({ where: { id: q1 }, select: { name: true } }))!.name, q2Name = (await db.project.findUnique({ where: { id: q2 }, select: { name: true } }))!.name;
      ok(L.orgName === "Adv Org3" && L.total === 7 && L.confirmedCount === 5 && L.rejectedCount === 2 && L.page === 1 && L.pageSize === 50 && L.hasMore === false && !byKey(kV) && byKey(kX)?.importerName === "Glacier Linen Supply" && byKey(kX)?.winnerName === X1 && byKey(kX)?.decidedInProject?.id === q1 && byKey(kX)?.decidedInProject?.name === q1Name && byKey(kY)?.decision === "REJECTED" && byKey(kY)?.decidedInProject?.name === q2Name && byKey(kZ)?.decidedInProject === null && byKey(kZ)?.deciderName === "所有者乙" && byKey(kX)?.deciderName === "管理员甲" && /^\d{4}-\d{2}-\d{2}$/.test(byKey(kX)?.decidedOn ?? ""), "组织页：Glacier、Delta（记录已没有）、Echo（项目已删除、坏撤回行不算）等七对，名称是裁决时的写法，项目名称对得上；已撤回的 Fjord 不列", L.decisions.map((d) => [d.importerName, d.decision, d.decidedInProject?.name ?? null]));
      ok(byKey(hPend.pairKey)?.decidedInProject === null && byKey(hPend.pairKey, superR.json)?.decidedInProject?.id === q4 && byKey(hOther.pairKey)?.decidedInProject === null && byKey(hOther.pairKey, superR.json)?.decidedInProject === null, "「在哪个项目里裁决」按项目可见性：待分派项目只有平台超级管理员看得到；指向别的组织的项目谁都不写");
      ok(byKey(hNoName.pairKey)?.importerName === hNoName.pairKey && byKey(hNoName.pairKey)?.winnerName === "", "裁决记录里没有名称：名称写这一对的键");
      ok(byKey(hPend.pairKey)?.deciderName === "本组织以外的人" && byKey(hGone.pairKey)?.deciderName === "本组织以外的人", "裁决人只取本组织现有成员：平台超级管理员（不是本组织成员）、已停用的成员都写「本组织以外的人」", [byKey(hPend.pairKey)?.deciderName, byKey(hGone.pairKey)?.deciderName]);
      const onlyRej = await orgGet(admin, "?decision=REJECTED"), kwR = await orgGet(admin, "?q=glacier%20LINEN"), badPage = await orgGet(admin, "?page=abc"), longQ = await orgGet(admin, `?q=${encodeURIComponent("Glacier Linen Supply" + "x".repeat(130))}`);
      ok(onlyRej.json.total === 2 && onlyRej.json.decisions.every((d) => d.decision === "REJECTED") && kwR.json.total === 1 && kwR.json.decisions[0]?.pairKey === kX && kwR.json.confirmedCount === 5 && badPage.json.page === 1 && longQ.json.total === 0, "组织页参数：按结论、按名称关键字；合计不受筛选影响；读不出的页码按第 1 页；关键字超过 100 字只按前 100 字比");

      // 响应里没有邮箱、用户标识、别的组织的对与记录内容
      const vals: string[] = [];
      const walk = (x: unknown) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") Object.values(x).forEach(walk); else if (typeof x === "string") vals.push(x); };
      walk(L);
      const org3DecIds = new Set((await db.auditLog.findMany({ where: { orgId: ORG3, action: DEC }, select: { id: true } })).map((r) => r.id));
      ok(!vals.some((v) => /@/.test(v) || USERS.some((u) => v.includes(u)) || /Ningbo|Fuzhou|Xiamen|example\.test/.test(v)) && L.decisions.every((d) => org3DecIds.has(d.decisionId)), "组织页响应：没有邮箱、任何含用户标识的值、出口商与来源网址，也没有别的组织的裁决", vals.filter((v) => /@|adv_|Ningbo|example/.test(v)));

      // 读不出：500、固定那句、不缓存
      const realFindMany = db.auditLog.findMany;
      (db.auditLog as unknown as { findMany: unknown }).findMany = async () => { throw new Error("boom"); };
      const r500 = await orgGet(admin).finally(() => { (db.auditLog as unknown as { findMany: unknown }).findMany = realFindMany; });
      ok(r500.status === 500 && r500.json.error === "裁决暂时读不出来，请稍后刷新。" && r500.cache.includes("no-store"), "读裁决出错：500，写「裁决暂时读不出来，请稍后刷新。」，不缓存", r500);
      {
        const realMember = db.organizationMember.findUnique;
        (db.organizationMember as unknown as { findUnique: unknown }).findUnique = async () => { throw new Error("boom"); };
        const g500 = await orgGet(admin).finally(() => { (db.organizationMember as unknown as { findUnique: unknown }).findUnique = realMember; });
        const before500 = await aliasRows(ORG3);
        (db.auditLog as unknown as { findMany: unknown }).findMany = async () => { throw new Error("boom"); };
        const v500 = await orgRevoke({ pairKey: kX, decisionId: "x", reason: "出错" }, admin).finally(() => { (db.auditLog as unknown as { findMany: unknown }).findMany = realFindMany; });
        ok(g500.status === 500 && g500.json.error === "裁决暂时读不出来，请稍后刷新。" && g500.cache.includes("no-store") && v500.status === 500 && v500.json.error === "撤回没有成功，请稍后再试。" && v500.cache.includes("no-store") && (await aliasRows(ORG3)) === before500, "权限判定出错、撤回出错：都是 500、固定那句、不缓存，不写库", [g500.status, v500.status, v500.json.error]);
      }

      // 组织页撤回：原因 400、别的组织的标识 409、请求不完整 400（都带 code、都不缓存、都不写）
      const dX = byKey(kX)!;
      const otherOrgDec = await insertDecision(ORG2, "Kilo Linen", "Kilo Linen Inc.", "CONFIRMED", ADMIN2, null);
      const r400 = await orgRevoke({ pairKey: kX, decisionId: dX.decisionId }, admin), rBlank = await orgRevoke({ pairKey: kX, decisionId: dX.decisionId, reason: "   " }, admin), rLong = await orgRevoke({ pairKey: kX, decisionId: dX.decisionId, reason: "错".repeat(201) }, admin);
      const rX = await orgRevoke({ pairKey: kX, decisionId: otherOrgDec.id, reason: "跨组织" }, admin), rIncomplete = await orgRevoke({ pairKey: kX }, admin);
      const rCross = await orgRevoke({ pairKey: kX, decisionId: dX.decisionId, reason: "跨组织" }, admin2, ORG2);
      ok(r400.status === 400 && r400.json.code === "REASON_REQUIRED" && r400.json.error === "请填写撤回原因。" && rBlank.status === 400 && rBlank.json.code === "REASON_REQUIRED" && rLong.status === 400 && rLong.json.code === "REASON_TOO_LONG" && rLong.json.error === "撤回原因最多 200 字，请删减后再提交。" && rX.status === 409 && rX.json.code === "NOTHING_TO_REVOKE" && rX.json.error === CONFLICT && rIncomplete.status === 400 && rIncomplete.json.code === "INVALID_INPUT" && rIncomplete.json.error === "请求不完整" && rCross.status === 409 && (await aliasRows(ORG3)) === before15, "组织页撤回：没填 / 空白 400（REASON_REQUIRED）、201 字 400（REASON_TOO_LONG）、别的组织的标识 409、请求不完整 400（INVALID_INPUT）、别的组织的管理员在自己的组织页拿本组织的标识 409，都不写", [r400.status, rBlank.status, rLong.status, rX.status, rIncomplete.status, rCross.status]);
      ok([r400, rBlank, rLong, rX, rIncomplete, rCross].every((r) => r.cache.includes("no-store")), "组织页撤回的 400 / 409 都不缓存");

      // 锁内重读：组织页撤回的锁外判定已通过、在锁上排队时，同事撤回又重新裁决 → 409，同事的新裁决还在
      {
        const decRowX = (await rowsOf(ORG3, kX, DEC))[0];
        const prev = JSON.parse(decRowX.afterData ?? "{}") as Record<string, unknown>;
        let colleague = "";
        const { result, waited } = await withPairLockHeld(ORG3, kX, () => orgRevoke({ pairKey: kX, decisionId: dX.decisionId, reason: "锁内重读" }, admin), async (tx, w) => {
          if (!w) return;
          const at = new Date().toISOString();
          await tx.auditLog.create({ data: { userId: OWNER3, orgId: ORG3, projectId: q1, action: REV, targetType: "import_lead_alias", targetId: svc.aliasTargetId(kX), beforeData: decRowX.afterData, afterData: JSON.stringify({ pairKey: kX, revokedAuditId: dX.decisionId, revokedBy: OWNER3, revokedAt: at, reason: "同事撤回" }) } });
          const row = await tx.auditLog.create({ data: { userId: OWNER3, orgId: ORG3, projectId: q1, action: DEC, targetType: "import_lead_alias", targetId: svc.aliasTargetId(kX), afterData: JSON.stringify({ ...prev, decidedBy: OWNER3, decidedAt: at }) } });
          colleague = row.id;
        });
        const nowX = (await orgGet(admin)).json.decisions.find((d) => d.pairKey === kX);
        const revsX = await rowsOf(ORG3, kX, REV);
        ok(waited && result.status === 409 && result.json.code === "NOTHING_TO_REVOKE" && result.cache.includes("no-store") && nowX?.decisionId === colleague && revsX.length === 1, "等锁期间同事撤回又重新裁决：组织页撤回锁内重读、标识对不上 → 409，同事的新裁决还在、只有同事那一行撤回", { waited, status: result.status, now: nowX?.decisionId, colleague, revs: revsX.length });
      }

      // 锁外先比对标识：拿旧标识在组织页撤回时不去排队等锁，锁被占着也直接 409
      {
        const beforeStale = await aliasRows(ORG3);
        const box: { pending?: ReturnType<typeof orgRevoke> } = {};
        const raced = await holdLock(ORG3, kX, async () => {
          box.pending = orgRevoke({ pairKey: kX, decisionId: dX.decisionId, reason: "旧标识" }, admin);
          return Promise.race([box.pending.then((r) => r.status), sleep(4000).then(() => "TIMEOUT" as const)]);
        });
        const finalStale = await box.pending!;
        ok(raced === 409 && finalStale.json.code === "NOTHING_TO_REVOKE" && (await aliasRows(ORG3)) === beforeStale, "组织页拿旧标识撤回：锁被占着时也立即 409（锁外先比对，不排队），不写", { raced, status: finalStale.status });
      }

      // 组织页撤回 Glacier（同事重新确认的那条；记录只在项目甲）：项目甲回到待确认、出口商移出汇总、供应商关联不变；审计形状与项目面板撤回相同、项目为空
      const curX = (await orgGet(admin)).json.decisions.find((d) => d.pairKey === kX)!;
      const okX = await orgRevoke({ pairKey: kX, decisionId: curX.decisionId, reason: "  组织页 撤回  " }, admin);
      const vq1 = (await get(q1, admin)).json;
      const orgRevRow = (await rowsOf(ORG3, kX, REV)).find((r) => r.projectId === null && r.userId === ADMIN);
      const curDecRow = (await rowsOf(ORG3, kX, DEC)).find((r) => r.id === curX.decisionId)!;
      const a = JSON.parse(orgRevRow?.afterData ?? "{}") as Record<string, unknown>, pa = JSON.parse(projRevokeRow.afterData ?? "{}") as Record<string, unknown>;
      ok(okX.status === 200 && okX.json.revokedDecision === "CONFIRMED" && okX.json.importerName === "Glacier Linen Supply" && okX.json.winnerName === X1 && okX.cache.includes("no-store"), "组织页撤回 Glacier 的确认：200，返回 { revokedDecision, importerName, winnerName }", okX);
      ok(vq1.suggestions.some((x) => x.pairKey === kX) && !vq1.exporters.some((e) => e.exporterName === "Ningbo G Co") && !vq1.decidedPairs.some((d) => d.pairKey === kX), "项目甲随之改变：这一对回到待确认，出口商移出汇总");
      const linkedAfter = await db.supplierDiscoverySignal.count({ where: { orgId: ORG3, projectId: q1, linkedSupplierId: { not: null } } });
      ok(linkedAfter === linkedBefore && (await db.supplier.count({ where: { orgId: ORG3 } })) === 1, "组织页撤回不解除供应商关联、不删供应商", { linkedAfter });
      ok(!!orgRevRow && orgRevRow.beforeData === curDecRow.afterData && a.revokedAuditId === curX.decisionId && a.reason === "组织页 撤回" && a.pairKey === kX && a.revokedBy === ADMIN && Object.keys(a).sort().join() === Object.keys(pa).sort().join() && projRevokeRow.projectId === q2, "组织页撤回的审计：同一种 action、原裁决原样、指向原裁决行、原因已规整、字段与项目面板撤回相同，项目为空", { a, keys: Object.keys(pa) });
      // 撤回 Delta 的否决（记录已没有）：从组织页消失；重新导入后可以重新裁决
      const dY = byKey(kY)!;
      const okY = await orgRevoke({ pairKey: kY, decisionId: dY.decisionId, reason: "否决错了" }, owner3);
      const afterY = await orgGet(admin);
      const reY = await doImport(q2, "Importer,Exporter,URL\nDelta Tents,Fuzhou D Co,https://example.test/d/1\n", admin);
      ok(okY.status === 200 && okY.json.revokedDecision === "REJECTED" && !afterY.json.decisions.some((d) => d.pairKey === kY) && afterY.json.total === 5 && reY.json.view?.suggestions.some((x) => x.pairKey === kY) === true && (await decide(q2, { pairKey: kY, decision: "CONFIRMED" }, admin)).status === 200, "组织页撤回记录已没有的否决：从组织页消失；重新导入后回到待确认、可以重新裁决", { okY: okY.status, total: afterY.json.total });
      const staleV = await orgRevoke({ pairKey: kV, decisionId: dV.decisionId, reason: "旧标识" }, admin);
      ok((await decide(q2, { pairKey: kV, decision: "REJECTED" }, admin)).status === 200 && staleV.status === 409 && staleV.json.code === "NOTHING_TO_REVOKE", "拿项目面板撤回、又重新裁决之前的旧标识在组织页撤回：409");

      // 直接调服务：原因也在服务里规整（只有空白、201 字 400 且不写；「  a  b 」记成「a b」）
      {
        const beforeSvc = await aliasRows(ORG3);
        const s1 = await svc.revokeOrgImportLeadAlias({ orgId: ORG3, userId: ADMIN, pairKey: hNoName.pairKey, decisionId: hNoName.id, reason: "   " });
        const s2 = await svc.revokeOrgImportLeadAlias({ orgId: ORG3, userId: ADMIN, pairKey: hNoName.pairKey, decisionId: hNoName.id, reason: "错".repeat(201) });
        const noWrite = (await aliasRows(ORG3)) === beforeSvc;
        const s3 = await svc.revokeOrgImportLeadAlias({ orgId: ORG3, userId: ADMIN, pairKey: hNoName.pairKey, decisionId: hNoName.id, reason: "  a  b " });
        const svcRow = (await rowsOf(ORG3, hNoName.pairKey, REV))[0];
        ok(!s1.ok && s1.status === 400 && !s2.ok && s2.status === 400 && noWrite && s3.ok && (JSON.parse(svcRow?.afterData ?? "{}") as { reason?: string }).reason === "a b" && s3.ok && s3.importerName === hNoName.pairKey && s3.winnerName === "", "直接调服务：只有空白、201 字都 400 且不写；「  a  b 」记成「a b」；没有名称时返回这一对的键", { s1: s1.ok ? 200 : s1.status, s2: s2.ok ? 200 : s2.status, noWrite });
      }

      // 并发：同一条裁决，6 个组织页撤回 + 1 个项目面板撤回，只成功 1 个、只多 1 行撤回
      ok((await decide(q1, { pairKey: kX, decision: "CONFIRMED" }, admin)).status === 200, "项目甲重新确认 Glacier");
      const cur = (await orgGet(admin)).json.decisions.find((d) => d.pairKey === kX)!;
      const revBefore = (await rowsOf(ORG3, kX, REV)).length;
      const race = await Promise.all([
        ...Array.from({ length: 6 }, (_, i) => orgRevoke({ pairKey: kX, decisionId: cur.decisionId, reason: `组织页并发 ${i}` }, i % 2 ? owner3 : admin)),
        revoke(q1, { pairKey: kX, decisionId: cur.decisionId, reason: "项目面板并发" }, admin),
      ]);
      const rs = race.map((r) => r.status).sort();
      ok(rs.filter((x) => x === 200).length === 1 && rs.filter((x) => x === 409).length === 6 && (await rowsOf(ORG3, kX, REV)).length === revBefore + 1, "6 个组织页撤回与 1 个项目面板撤回同时：1 个 200、6 个 409、只多 1 行撤回", rs);
      ok(!(await orgGet(admin)).json.decisions.some((d) => d.pairKey === kX) && (await get(q1, admin)).json.suggestions.some((x) => x.pairKey === kX), "并发之后：组织页与项目甲一致（Glacier 回到待确认）");
    } catch (e) {
      fail++;
      console.error("  ✗ 第 15 节（CHAIN-3e 组织页）中途出错", e);
    }

    ok(outbound === 0, "整个过程外部请求 0 次", outbound);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, val] of [["T4_AWARD_INTELLIGENCE_SCHEMA_READY", saved.t4], ["TENDER_IMPORT_LEADS_ENABLED", saved.leads], ["TENDER_IMPORT_LEADS_ORG_ALLOWLIST", saved.allow]] as const) {
      if (val === undefined) delete process.env[k];
      else process.env[k] = val;
    }
    await db.supplierDiscoverySignal.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.supplier.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.auditLog.deleteMany({ where: { OR: [{ orgId: { in: ORGS } }, { userId: { in: USERS } }, { projectId: { in: projectIds } }] } });
    await db.awardRecordSource.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.awardRecord.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.project.deleteMany({ where: { id: { in: projectIds } } });
    await db.organizationMember.deleteMany({ where: { orgId: { in: ORGS } } });
    await db.organization.deleteMany({ where: { id: { in: ORGS } } });
    await db.user.deleteMany({ where: { id: { in: USERS } } });
    await db.$disconnect();
  }
  console.log(`CHAIN-3c alias decisions DB: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
