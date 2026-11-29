/**
 * CHAIN-3d 投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史采购——真实 DB（隔离库），调用真实路由
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts
 * 源码断言不连库也执行；没有隔离库时其余部分自动跳过。全部数据为 fixture；外部请求一律被替换成计数后报错的假函数（不出站）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : ""); }
}

// —— 源码断言（不连库也执行） ——
console.log("CHAIN-3d readiness reads award records — source assertions");
const src = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const importsOf = (text: string) => [...text.matchAll(/^import\s.*?from\s+"([^"]+)";?$/gm)].map((m) => m[1]).sort();
ok(JSON.stringify(importsOf(src("src/lib/tender-intel/award-readiness.ts"))) === JSON.stringify(["./award-flags", "@/lib/corporate-memory/normalize", "@/lib/db"]), "award-readiness.ts 只 import @/lib/db、./award-flags 与规范化函数", importsOf(src("src/lib/tender-intel/award-readiness.ts")));
ok(JSON.stringify(importsOf(src("src/lib/procurement-records/readiness-links.ts"))) === JSON.stringify(["./flags", "@/lib/db"]), "readiness-links.ts 只 import @/lib/db 与 ./flags", importsOf(src("src/lib/procurement-records/readiness-links.ts")));
const backfill = src("src/lib/tender-intel/own-result-backfill.ts");
ok(backfill.includes("`tender-result-winner:${project.id}`") && backfill.includes("`own-result:${project.id}`") && /`\$\{baseKey\}:after:\$\{res\.record\.id\}`/.test(backfill), "两个回灌键前缀与后继键写法与 own-result-backfill.ts 一致");
const store = src("src/lib/tender-bid-workspace/store.ts");
ok(store.includes("hasAwardRecordsForReadiness({ orgId, projectId, buyer: project?.clientOrganization ?? null })") && store.includes("hasHistoryProcurementLinkForReadiness({ orgId, projectId })") && /clientOrganization: true/.test(store), "loadWorkspaceContext 读项目采购方并调两个判定");

function finish(): never {
  console.log(`\nCHAIN-3d readiness award records DB: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}
function skip(reason: string): never {
  console.log(`⏭  跳过 CHAIN-3d 投标准备度读取授标记录 DB 部分（${reason}）`);
  finish();
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "CHAIN-3d readiness award records DB test" });

type Stage = { key: string; decision: string; detailZh: string };
type View = { materials: string[]; stages: { ok: boolean; stages: Stage[]; lists: { notConnected: Array<{ stageKey: string }>; missingMaterials: Array<{ stageKey: string }> } } };

async function main() {
  let outbound = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = typeof input === "string" ? input : (input as { url?: string })?.url ?? String(input);
    if (!/^https?:\/\/localhost/.test(url)) { outbound += 1; throw new Error(`blocked outbound in test: ${url}`); }
    return realFetch(input as RequestInfo);
  }) as typeof fetch;

  const saved = {
    t4: process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY,
    proc: process.env.PROCUREMENT_RECORDS_SCHEMA_READY,
    ws: process.env.TENDER_BID_WORKSPACE_ENABLED,
  };
  process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";
  process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
  process.env.TENDER_BID_WORKSPACE_ENABLED = "1";

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { normalizeBuyerName } = await import("@/lib/corporate-memory/normalize");
  const { normalizeVendorName } = await import("../awards");
  const { hasAwardRecordsForReadiness } = await import("../award-readiness");
  const { hasHistoryProcurementLinkForReadiness } = await import("@/lib/procurement-records/readiness-links");
  const workspaceRoute = await import("@/app/api/projects/[id]/bid-workspace/route");

  console.log("CHAIN-3d readiness reads award records — isolated DB");
  const stamp = Date.now().toString(36);
  const OWNER = `arowner_${stamp}`, OTHER = `arother_${stamp}`, ORG = `arorg_${stamp}`, ORG2 = `arorg2_${stamp}`;
  const USERS = [OWNER, OTHER];
  const email = (id: string) => `${id}@fixture.test`;
  for (const id of USERS) await db.user.create({ data: { id, email: email(id), name: `Fixture ${id}`, role: "user" } });
  await db.organization.create({ data: { id: ORG, name: "Sunny Fixture Inc.", code: `ar-${stamp}`, ownerId: OWNER } });
  await db.organization.create({ data: { id: ORG2, name: "Other Fixture Org", code: `ar2-${stamp}`, ownerId: OTHER } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: OWNER, role: "org_admin", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG2, userId: OTHER, role: "org_admin", status: "active" } });

  const BUYER = "City of Fixture";
  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(orgId: string, ownerId: string, buyer: string | null) {
    seq += 1;
    const projectId = `arproj_${stamp}_${seq}`;
    projectIds.push(projectId);
    await db.project.create({ data: { id: projectId, name: `Fixture Bedding Tender ${stamp}-${seq}`, orgId, ownerId, workDomain: "tender", intakeStatus: "dispatched", clientOrganization: buyer } });
    return projectId;
  }
  let aseq = 0;
  async function mkAward(o: { orgId?: string; buyer?: string | null; projectId?: string | null; verificationStatus?: string; status?: string; sourceKeys?: string[] }) {
    aseq += 1;
    const orgId = o.orgId ?? ORG;
    const buyer = o.buyer === undefined ? BUYER : o.buyer;
    const winner = `Fixture Winner ${aseq} Ltd`;
    const rec = await db.awardRecord.create({
      data: { orgId, buyerNameRaw: buyer, buyerNameNormalized: buyer ? normalizeBuyerName(buyer) : null, projectId: o.projectId ?? null, winnerName: winner, winnerNameNormalized: normalizeVendorName(winner), solicitationNumber: `SOL-AR-${aseq}`, contractAmount: 98765.43, currency: "CAD", scopeSummary: "Bedding", awardDate: new Date("2025-03-01T00:00:00Z"), confidence: "HIGH", verificationStatus: o.verificationStatus ?? "HUMAN_CONFIRMED", status: o.status ?? "ACTIVE", createdByType: "user", createdById: OWNER },
    });
    const keys = o.sourceKeys ?? [`manual:ar-${stamp}-${aseq}`];
    for (let i = 0; i < keys.length; i++) {
      await db.awardRecordSource.create({ data: { orgId, awardRecordId: rec.id, sourceType: i === 0 ? "USER_ENTRY" : "CANADABUYS_OPEN_DATA", sourceKey: keys[i], capturedAt: new Date("2025-03-02T00:00:00Z"), createdById: OWNER, createdAt: new Date(Date.UTC(2025, 2, 2, 0, 0, i)) } });
    }
    return rec.id;
  }
  const retract = (id: string) => db.awardRecord.update({ where: { id }, data: { status: "RETRACTED" } });
  let iseq = 0;
  async function mkLink(orgId: string, projectId: string, relation: string) {
    iseq += 1;
    const num = `AR-${stamp}-${iseq}`;
    const inst = await db.procurementInstrument.create({ data: { orgId, jurisdiction: "CA-FED", instrumentClass: "AWARD_INSTRUMENT", officialNumber: num, normalizedNumber: num.toLowerCase(), procuringEntityKey: "fixture-entity", dedupeKey: `CA-FED|fixture-entity|AWARD_INSTRUMENT|${num.toLowerCase()}`, origin: "MANUAL" } });
    await db.procurementTenderLink.create({ data: { orgId, projectId, instrumentId: inst.id, relation, createdById: OWNER } });
  }

  const cookieOf = async (id: string) => `qy_session=${await createSession({ sub: id, email: email(id), role: "user" })}`;
  const owner = await cookieOf(OWNER);
  const readWorkspace = async (p: string) => {
    const res = await workspaceRoute.GET(new NextRequest(`http://localhost/api/projects/${p}/bid-workspace`, { headers: { cookie: owner } }), { params: Promise.resolve({ id: p }) });
    const json = (await res.json()) as { view?: View } & Record<string, unknown>;
    return { status: res.status, text: JSON.stringify(json.view ?? null), full: JSON.stringify(json), json, view: json.view };
  };
  const stageOf = (v: View | undefined) => v?.stages.stages.find((s) => s.key === "historical_awards");
  const has = (projectId: string, buyer: string | null = BUYER, orgId = ORG) => hasAwardRecordsForReadiness({ orgId, projectId, buyer });
  const strip = (r: { json: Record<string, unknown>; view?: View }) => JSON.stringify({ ...r.json, view: { ...r.view, materials: null, stages: null } });

  try {
    const P = await mkProject(ORG, OWNER, BUYER);
    const PE = await mkProject(ORG, OWNER, BUYER); // 对照：什么都没有
    const PN = await mkProject(ORG, OWNER, null); // 没填采购方
    const PX = await mkProject(ORG, OWNER, BUYER); // 我方另一个项目（结果回灌）
    const PL = await mkProject(ORG, OWNER, "Another Buyer"); // 只有采购关联
    const PO = await mkProject(ORG2, OTHER, BUYER); // 别的组织

    // —— 1. 什么都没有：没有材料，阶段仅人工 ——
    const w0 = await readWorkspace(P);
    ok((await has(P)) === false && (await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: P })) === false, "什么都没有：两个判定都是 false");
    ok(w0.status === 200 && !w0.view!.materials.includes("AWARD_RECORDS") && stageOf(w0.view)?.decision === "MANUAL_ONLY" && w0.view!.stages.lists.notConnected.some((n) => n.stageKey === "historical_awards"), "什么都没有：历史授标与采购阶段仅人工、在未接通或仅人工清单里", stageOf(w0.view));

    // —— 2. 不算的授标：待复核、AI 抽取、已撤回、别的组织、别的采购方、本项目自己的结果回灌 ——
    await mkAward({ verificationStatus: "NEEDS_REVIEW", status: "NEEDS_REVIEW" });
    ok((await has(P)) === false, "待复核（如 Alberta 人工录入、疑似重复）：不算");
    await mkAward({ verificationStatus: "AI_EXTRACTED", status: "ACTIVE" });
    ok((await has(P)) === false, "AI 抽取未确认：不算");
    await mkAward({ verificationStatus: "HUMAN_CONFIRMED", status: "NEEDS_REVIEW" });
    ok((await has(P)) === false, "人工确认但记录状态待复核：不算");
    await retract(await mkAward({}));
    ok((await has(P)) === false, "已撤回：不算");
    await mkAward({ orgId: ORG2, projectId: PO });
    await mkAward({ orgId: ORG2 });
    ok((await has(P)) === false && (await has(PO, BUYER, ORG)) === false, "别的组织的同一采购方授标：不算（拿本组织查别的组织的项目也不算）");
    await mkAward({ buyer: "Region of Elsewhere" });
    ok((await has(P)) === false, "别的采购方：不算");
    await mkAward({ projectId: P, sourceKeys: [`own-result:${P}`] });
    await mkAward({ projectId: P, sourceKeys: [`tender-result-winner:${P}:after:xyz`] });
    await mkAward({ projectId: P, sourceKeys: [`own-result:${P}:after:abc`, `canadabuys:AR-${stamp}`] });
    ok((await has(P)) === false, "本项目自己的结果回灌（我方中标、填的中标方、撤回后重记的后继键、后来又被公开数据观察到）：不算");
    const wNo = await readWorkspace(P);
    ok(stageOf(wNo.view)?.decision === "MANUAL_ONLY" && wNo.full === w0.full, "只有不算的授标：整个读取响应与什么都没有时逐字相同");

    // —— 3. 算的授标 ——
    const variant = await mkAward({ buyer: "CITY OF FIXTURE." });
    ok((await has(P)) === true, "采购方写法不同但规范化相同、人工确认、不挂项目：算");
    const w1 = await readWorkspace(P);
    const s1 = stageOf(w1.view);
    ok(w1.view!.materials.includes("AWARD_RECORDS") && s1?.decision === "RUN" && s1.detailZh === "只处理人工提供的历史授标或采购记录" && !w1.view!.stages.lists.notConnected.some((n) => n.stageKey === "historical_awards"), "投标工作区：历史授标与采购阶段执行、只处理人工提供的，不在未接通或仅人工清单里", s1);
    ok(!w1.view!.stages.lists.missingMaterials.some((m) => m.stageKey === "historical_awards"), "也不在缺材料清单里");
    ok(!/Fixture Winner|SOL-AR-|98765|Bedding/.test(w1.full), "整个读取响应里没有中标方、招标编号、金额、范围");
    ok(strip(w1) === strip(w0), "写入前后：除了手头材料与阶段，整个读取响应逐字相同（不带条数与内容）");
    const wE = await readWorkspace(PE);
    ok(wE.view!.materials.includes("AWARD_RECORDS") && stageOf(wE.view)?.decision === "RUN", "同一采购方的另一个项目也算（授标按采购方，不只看挂在哪个项目）");
    await retract(variant);
    ok((await has(P)) === false, "撤回之后：不再算");
    ok((await readWorkspace(P)).full === w0.full, "撤回之后：整个读取响应回到写入之前");

    const sys = await mkAward({ verificationStatus: "SYSTEM_VERIFIED" });
    ok((await has(P)) === true, "系统核实：算");
    await retract(sys);
    const other = await mkAward({ projectId: PX, sourceKeys: [`own-result:${PX}`] });
    ok((await has(P)) === true, "我方另一个项目的结果回灌、同一采购方：对本项目算");
    await retract(other);
    const confirmedHere = await mkAward({ projectId: P, sourceKeys: [`canadabuys:AR-here-${stamp}`, `own-result:${P}`] });
    ok((await has(P)) === true, "挂在本项目上、最早来源是本项目历史授标检索的人工确认：算（按最早来源判定）");
    await retract(confirmedHere);
    ok((await has(P)) === false, "撤回后又只剩本项目的回灌：不算");
    await mkAward({ buyer: null, projectId: PN, sourceKeys: [`project:${PN}:${stamp}`] });
    ok((await has(PN, null)) === true && (await has(P)) === false, "项目没填采购方、授标挂在本项目上：算；对别的项目不算");
    const wN = await readWorkspace(PN);
    ok(stageOf(wN.view)?.decision === "RUN", "没填采购方的项目：投标工作区阶段执行");

    // —— 4. 采购关联 ——
    await mkLink(ORG, P, "CURRENT");
    ok((await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: P })) === false && stageOf((await readWorkspace(P)).view)?.decision === "MANUAL_ONLY", "只关联了「当前」那份：不算，阶段仍仅人工");
    await mkLink(ORG, PL, "PREDECESSOR");
    ok((await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: PL })) === true && (await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: P })) === false, "「前序」：算；关联在别的项目上：不算");
    const wL = await readWorkspace(PL);
    ok(wL.view!.materials.includes("AWARD_RECORDS") && stageOf(wL.view)?.decision === "RUN" && !/AR-/.test(wL.full), "只有采购关联的项目：阶段执行，读取响应里没有采购编号");
    await mkLink(ORG, PE, "RELATED_HISTORY");
    ok((await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: PE })) === true, "「相关历史」：算");
    await mkLink(ORG2, PO, "PREDECESSOR");
    ok((await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: PO })) === false && (await hasHistoryProcurementLinkForReadiness({ orgId: ORG2, projectId: P })) === false, "组织与项目要对上：别的组织的关联不算");

    // —— 5. 开关关：不查、按没有；读取结果与没有记录时相同 ——
    process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "0";
    ok((await has(PN, null)) === false && (await has(PE)) === false, "授标情报开关关：库里有已确认的授标也是 false");
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "0";
    ok((await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: PL })) === false, "采购记录开关关：库里有前序关联也是 false");
    const wOffL = await readWorkspace(PL);
    const wOffE = await readWorkspace(PE);
    const wOffP = await readWorkspace(P);
    ok(stageOf(wOffE.view)?.decision === "MANUAL_ONLY" && !wOffE.view!.materials.includes("AWARD_RECORDS") && wOffE.text === wOffP.text && wOffL.text === wOffP.text, "两个开关都关：有授标、有关联的项目，读取结果与什么都没有的项目完全相同", [stageOf(wOffE.view), stageOf(wOffL.view)]);
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
    ok(stageOf((await readWorkspace(PE)).view)?.decision === "RUN", "只开采购记录开关：靠「相关历史」关联仍执行（两个开关各管各的）");
    process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";

    // 开关关时不查对应的表：把两个表的查询换成会报错的假函数，判定照样返回 false
    process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "0";
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "0";
    const ar = db.awardRecord as unknown as Record<string, unknown>;
    const pl = db.procurementTenderLink as unknown as Record<string, unknown>;
    const orig = { arFirst: ar.findFirst, arMany: ar.findMany, plFirst: pl.findFirst };
    let touched = 0;
    const boom = () => { touched += 1; throw new Error("should not query"); };
    ar.findFirst = boom; ar.findMany = boom; pl.findFirst = boom;
    const patched = ar.findFirst === boom && pl.findFirst === boom;
    let offResult: boolean[] = [];
    let onThrew = 0;
    try {
      offResult = [await has(PE), await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: PL })];
      // 对照：开关开着时同样的假函数会被调到（证明上面没被调到不是因为替换没生效）
      if (touched === 0) {
        process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";
        process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
        await has(PE).catch(() => { onThrew += 1; });
        await hasHistoryProcurementLinkForReadiness({ orgId: ORG, projectId: PL }).catch(() => { onThrew += 1; });
      }
    } finally {
      ar.findFirst = orig.arFirst; ar.findMany = orig.arMany; pl.findFirst = orig.plFirst;
      process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";
      process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
    }
    ok(patched && offResult.every((x) => x === false) && onThrew === 2 && touched === 2, "开关关时不查授标表与采购关联表（对照：开着时两处都会查）", { patched, touched, onThrew, offResult });

    ok(outbound === 0, "外部请求次数为 0");
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of [["T4_AWARD_INTELLIGENCE_SCHEMA_READY", saved.t4], ["PROCUREMENT_RECORDS_SCHEMA_READY", saved.proc], ["TENDER_BID_WORKSPACE_ENABLED", saved.ws]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await db.procurementTenderLink.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.procurementInstrument.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.awardRecordSource.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.awardRecord.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.bidIntelligenceRoom.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.auditLog.deleteMany({ where: { OR: [{ orgId: { in: [ORG, ORG2] } }, { userId: { in: USERS } }, { projectId: { in: projectIds } }] } });
    await db.project.deleteMany({ where: { id: { in: projectIds } } });
    await db.organizationMember.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.organization.deleteMany({ where: { id: { in: [ORG, ORG2] } } });
    await db.user.deleteMany({ where: { id: { in: USERS } } });
    await db.$disconnect();
  }
  finish();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
