/**
 * CHAIN-3d 投标准备度的「历史授标与采购」阶段读取已确认的授标记录与关联的历史合同——真实 DB（隔离库），调用真实路由
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts
 * 源码断言与纯函数用例不连库也执行；没有隔离库时其余部分自动跳过。全部数据为 fixture；外部请求一律被替换成计数后报错的假函数（不出站）。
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
function finish(): never {
  console.log(`\nCHAIN-3d readiness award records DB: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

const HIST_RUN = "只用本组织已确认或系统核实、采购方与本项目相同（或挂在本项目上）的历史授标（见「历史中标」页）和本项目关联的历史合同（见「情报」页「历史采购与资料申请」），不是官方来源的全部记录";
const HIST_MISSING = "官方授标与合同披露仅支持人工提供；还没有可用的记录：需要本组织已确认或系统核实、采购方与本项目相同（或挂在本项目上）的历史授标（待人工复核的不算），或本项目关联的前序 / 相关历史合同";

/** 源码断言与纯函数（不连库） */
async function staticChecks() {
  console.log("CHAIN-3d readiness reads award records — source assertions");
  const src = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
  // 认多行 import（import {\n a,\n b\n} from "x"）
  const importsOf = (text: string) => [...text.matchAll(/^import\s[\s\S]*?\sfrom\s+"([^"]+)";?/gm)].map((m) => m[1]).sort();
  const award = src("src/lib/tender-intel/award-readiness.ts");
  ok(JSON.stringify(importsOf(award)) === JSON.stringify(["./award-flags", "./awards", "@/lib/corporate-memory/normalize", "@/lib/db"]) && !/\brequire\(|import\(/.test(award), "award-readiness.ts 只 import @/lib/db、./award-flags、./awards 与采购方规范化函数", importsOf(award));
  ok(JSON.stringify(importsOf(src("src/lib/tender-intel/awards.ts"))) === JSON.stringify(["./award-flags", "@/lib/corporate-memory/normalize", "@/lib/db"]), "awards.ts 本身也只依赖这几样（工作区读取带进去不重）", importsOf(src("src/lib/tender-intel/awards.ts")));
  const links = src("src/lib/procurement-records/readiness-links.ts");
  ok(JSON.stringify(importsOf(links)) === JSON.stringify(["./flags", "@/lib/db"]) && !/\brequire\(|import\(/.test(links), "readiness-links.ts 只 import @/lib/db 与 ./flags", importsOf(links));
  ok(importsOf('import {\n  a,\n  b,\n} from "@/x/multi";\nimport c from "./y";').join() === "./y,@/x/multi", "import 解析认得多行写法");
  const backfill = src("src/lib/tender-intel/own-result-backfill.ts");
  ok(backfill.includes("`own-result:${project.id}`"), "回灌键 own-result:{项目} 仍是 own-result-backfill.ts 的写法");
  ok(backfill.includes("`tender-result-winner:${project.id}`"), "回灌键 tender-result-winner:{项目} 仍是 own-result-backfill.ts 的写法");
  ok(/`\$\{baseKey\}:after:\$\{res\.record\.id\}`/.test(backfill), "撤回后重记的后继键仍是 {基础键}:after:{id}");
  ok(award.includes('"own-result:"') && award.includes('"tender-result-winner:"'), "award-readiness.ts 里写着这两个前缀");

  // 每个调用 loadWorkspaceContext 的地方都明确写了查哪些来源：投标工作区读 / 写按调用人算，其余不看阶段表、都不查
  const { execSync } = await import("node:child_process");
  const callers = execSync("grep -rln 'loadWorkspaceContext(' src --include=*.ts --include=*.tsx", { encoding: "utf8" }).split("\n").filter((f) => f && !f.includes("__tests__") && !f.endsWith("tender-bid-workspace/store.ts")).sort();
  ok(callers.join() === ["src/app/api/projects/[id]/bid-workspace/cost-sheet/route.ts", "src/app/api/projects/[id]/bid-workspace/route.ts", "src/lib/tender-next-step/service.ts"].join(), "loadWorkspaceContext 只有这三处调用（投标页摘要经「下一步」的取数间接调用）", callers);
  const wsRoute = src("src/app/api/projects/[id]/bid-workspace/route.ts");
  ok((wsRoute.match(/loadWorkspaceContext\(projectId, orgId, now, \{ historySources: historySourcesFor\(access\) \}\)/g) ?? []).length === 2 && /isSuperAdmin\(access\.user\.role\) \|\| access\.orgRole !== null \? "awards_and_links" : "links_only"/.test(wsRoute), "投标工作区读与写：按调用人算（平台超级管理员或本组织有效成员 → 两类都查，否则只查历史合同）");
  ok(src("src/app/api/projects/[id]/bid-workspace/cost-sheet/route.ts").includes('loadWorkspaceContext(projectId, orgId, now, { historySources: "none" })') && src("src/lib/tender-next-step/service.ts").includes('loadWorkspaceContext(projectId, orgId, now, { historySources: "none" })'), "成本核算与「下一步」（含投标页摘要）不看阶段表：historySources 为 none");

  const { isOwnResultKeyOfProject } = await import("../award-readiness");
  const P = "projX";
  ok(isOwnResultKeyOfProject(`own-result:${P}`, P) && isOwnResultKeyOfProject(`tender-result-winner:${P}`, P), "基础键：是本项目的回灌");
  ok(isOwnResultKeyOfProject(`own-result:${P}:after:abc`, P) && isOwnResultKeyOfProject(`tender-result-winner:${P}:after:abc:after:def`, P), "后继键：是本项目的回灌");
  ok(!isOwnResultKeyOfProject(`own-result:${P}0`, P) && !isOwnResultKeyOfProject(`own-result:${P}0:after:abc`, P), "别的项目 id 只是以本项目 id 开头：不是");
  ok(!isOwnResultKeyOfProject(`own-result:other`, P) && !isOwnResultKeyOfProject(`manual:${P}:winner:x`, P) && !isOwnResultKeyOfProject(`canadabuys:${P}`, P) && !isOwnResultKeyOfProject("", P), "别的项目、人工确认、公开数据、空键：不是");
}

type Stage = { key: string; decision: string; detailZh: string };
type View = { materials: string[]; stages: { ok: boolean; stages: Stage[]; lists: { notConnected: Array<{ stageKey: string }>; missingMaterials: Array<{ stageKey: string }> } } };
type Src = { key: string; id?: string; createdAt?: Date; capturedAt?: Date };

/** 来源类型按键前缀（与各写入方一致） */
function sourceTypeOf(key: string): string {
  if (key.startsWith("canadabuys:")) return "CANADABUYS_OPEN_DATA";
  if (key.startsWith("web:")) return "WEB_SEARCH";
  if (key.startsWith("project:")) return "PROJECT_RECORD";
  if (/^(manual|own-result|tender-result-winner):/.test(key)) return "USER_ENTRY";
  return "OTHER_PUBLIC";
}

async function dbChecks() {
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
    ns: process.env.TENDER_WEB_NEXT_STEP_ENABLED,
  };
  process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";
  process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
  process.env.TENDER_BID_WORKSPACE_ENABLED = "1";
  process.env.TENDER_WEB_NEXT_STEP_ENABLED = "1";

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { normalizeBuyerName } = await import("@/lib/corporate-memory/normalize");
  const { normalizeVendorName } = await import("../awards");
  const { hasAwardRecordsForReadiness, READINESS_AWARD_PAGE } = await import("../award-readiness");
  const { hasHistoryProcurementLinkForReadiness } = await import("@/lib/procurement-records/readiness-links");
  const { OTTAWA_SYNTHETIC_SCENARIO } = await import("@/lib/tender-bid-cost/__tests__/fixtures/ottawa-synthetic-scenario");
  const workspaceRoute = await import("@/app/api/projects/[id]/bid-workspace/route");
  const costRoute = await import("@/app/api/projects/[id]/bid-workspace/cost-sheet/route");
  const nextStepRoute = await import("@/app/api/projects/[id]/next-step/route");

  console.log("CHAIN-3d readiness reads award records — isolated DB");
  const stamp = Date.now().toString(36);
  const OWNER = `arowner_${stamp}`, OTHER = `arother_${stamp}`, MEMBER = `armember_${stamp}`, ORG = `arorg_${stamp}`, ORG2 = `arorg2_${stamp}`;
  const USERS = [OWNER, OTHER, MEMBER];
  const email = (id: string) => `${id}@fixture.test`;
  for (const id of USERS) await db.user.create({ data: { id, email: email(id), name: `Fixture ${id}`, role: "user" } });
  await db.organization.create({ data: { id: ORG, name: "Sunny Fixture Inc.", code: `ar-${stamp}`, ownerId: OWNER } });
  await db.organization.create({ data: { id: ORG2, name: "Other Fixture Org", code: `ar2-${stamp}`, ownerId: OTHER } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: OWNER, role: "org_admin", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG2, userId: OTHER, role: "org_admin", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: MEMBER, role: "org_member", status: "active" } });

  const BUYER = "City of Fixture";
  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(orgId: string, ownerId: string, buyer: string | null, solicitationNumber: string | null = null) {
    seq += 1;
    const projectId = `arproj_${stamp}_${seq}`;
    projectIds.push(projectId);
    await db.project.create({ data: { id: projectId, name: `Fixture Bedding Tender ${stamp}-${seq}`, orgId, ownerId, workDomain: "tender", intakeStatus: "dispatched", clientOrganization: buyer, solicitationNumber } });
    return projectId;
  }
  let aseq = 0;
  const BASE = Date.UTC(2025, 2, 2);
  async function mkAward(o: { id?: string; orgId?: string; buyer?: string | null; projectId?: string | null; verificationStatus?: string; status?: string; solicitationNumber?: string | null; sources?: Array<string | Src> }) {
    aseq += 1;
    const orgId = o.orgId ?? ORG;
    const buyer = o.buyer === undefined ? BUYER : o.buyer;
    const winner = `Fixture Winner ${aseq} Ltd`;
    const rec = await db.awardRecord.create({
      data: { ...(o.id ? { id: o.id } : {}), orgId, buyerNameRaw: buyer, buyerNameNormalized: buyer ? normalizeBuyerName(buyer) : null, projectId: o.projectId ?? null, winnerName: winner, winnerNameNormalized: normalizeVendorName(winner), solicitationNumber: o.solicitationNumber === undefined ? `SOL-AR-${aseq}` : o.solicitationNumber, contractAmount: 98765.43, currency: "CAD", scopeSummary: "Bedding", awardDate: new Date("2025-03-01T00:00:00Z"), confidence: "HIGH", verificationStatus: o.verificationStatus ?? "HUMAN_CONFIRMED", status: o.status ?? "ACTIVE", createdByType: "user", createdById: OWNER },
    });
    const sources: Src[] = (o.sources ?? [`manual:arsrc_${stamp}_${aseq}:winner:${normalizeVendorName(winner)}`]).map((s) => (typeof s === "string" ? { key: s } : s));
    for (let i = 0; i < sources.length; i++) {
      const s = sources[i];
      // 写入时间（createdAt）按顺序递增，观察时间（capturedAt）故意倒过来：判定只能按写入时间
      await db.awardRecordSource.create({ data: { ...(s.id ? { id: s.id } : {}), orgId, awardRecordId: rec.id, sourceType: sourceTypeOf(s.key), sourceKey: s.key, capturedAt: s.capturedAt ?? new Date(BASE - i * 86_400_000), createdById: OWNER, createdAt: s.createdAt ?? new Date(BASE + i * 1000) } });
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
  const readWorkspace = async (p: string, cookie = owner) => {
    const res = await workspaceRoute.GET(new NextRequest(`http://localhost/api/projects/${p}/bid-workspace`, { headers: { cookie } }), { params: Promise.resolve({ id: p }) });
    const json = (await res.json()) as { view?: View } & Record<string, unknown>;
    return { status: res.status, text: JSON.stringify(json.view ?? null), full: JSON.stringify(json), json, view: json.view };
  };
  const stageOf = (v: View | undefined) => v?.stages.stages.find((s) => s.key === "historical_awards");
  const has = (projectId: string, buyer: string | null = BUYER, orgId = ORG, solicitationNumber: string | null = null) => hasAwardRecordsForReadiness({ orgId, projectId, buyer, solicitationNumber });
  const link = (projectId: string, orgId = ORG) => hasHistoryProcurementLinkForReadiness({ orgId, projectId });
  const strip = (r: { json: Record<string, unknown>; view?: View }) => JSON.stringify({ ...r.json, view: { ...r.view, materials: null, stages: null } });
  const ar = db.awardRecord as unknown as Record<string, unknown>;
  const ars = db.awardRecordSource as unknown as Record<string, unknown>;
  const pl = db.procurementTenderLink as unknown as Record<string, unknown>;
  const orig = { arFirst: ar.findFirst, arMany: ar.findMany, arsMany: ars.findMany, plFirst: pl.findFirst };
  const restore = () => { ar.findFirst = orig.arFirst; ar.findMany = orig.arMany; ars.findMany = orig.arsMany; pl.findFirst = orig.plFirst; };
  /** 计数后照常查：数这段时间里授标两张表、历史合同关联表各查了几次 */
  async function counted<T>(fn: () => Promise<T>): Promise<{ value: T; award: number; link: number }> {
    const n = { award: 0, link: 0 };
    const wrap = (target: Record<string, unknown>, name: string, delegate: unknown, kind: "award" | "link") => {
      const real = target[name] as (...a: unknown[]) => unknown;
      target[name] = (...a: unknown[]) => { n[kind] += 1; return real.apply(delegate, a); };
    };
    wrap(ar, "findFirst", db.awardRecord, "award");
    wrap(ar, "findMany", db.awardRecord, "award");
    wrap(ars, "findMany", db.awardRecordSource, "award");
    wrap(pl, "findFirst", db.procurementTenderLink, "link");
    try {
      return { value: await fn(), ...n };
    } finally {
      restore();
    }
  }

  try {
    const P = await mkProject(ORG, OWNER, BUYER);
    const PE = await mkProject(ORG, OWNER, BUYER); // 同一采购方的另一个项目
    const PN = await mkProject(ORG, OWNER, null); // 没填采购方
    const PX = await mkProject(ORG, OWNER, BUYER); // 我方另一个项目（登记过结果）
    const PL = await mkProject(ORG, OWNER, "Another Buyer"); // 只有历史合同关联
    const PT = await mkProject(ORG, OWNER, "The City of  Fixture,"); // 采购方写法不同
    const PM = await mkProject(ORG, OWNER, BUYER); // 被移出组织的项目成员读
    const SOL_BUYER = "Town of Solicit";
    const PS = await mkProject(ORG, OWNER, SOL_BUYER, "PW-AR-7788"); // 有自己的招标编号
    const PS2 = await mkProject(ORG, OWNER, SOL_BUYER, null); // 同一采购方、没有招标编号
    await db.projectMember.create({ data: { projectId: PM, userId: MEMBER, role: "operator", status: "active" } });

    // —— 1. 什么都没有：没有材料，阶段仅人工 ——
    const w0 = await readWorkspace(P);
    ok((await has(P)) === false && (await link(P)) === false, "什么都没有：两个判定都是 false");
    ok(w0.status === 200 && !w0.view!.materials.includes("AWARD_RECORDS") && stageOf(w0.view)?.decision === "MANUAL_ONLY" && stageOf(w0.view)!.detailZh === HIST_MISSING && w0.view!.stages.lists.notConnected.some((n) => n.stageKey === "historical_awards"), "什么都没有：历史授标与采购阶段仅人工、说明逐字、在未接通或仅人工清单里", stageOf(w0.view));

    // —— 2. 不算的授标 ——
    await mkAward({ verificationStatus: "NEEDS_REVIEW", status: "NEEDS_REVIEW" });
    ok((await has(P)) === false, "待人工复核（如 Alberta 人工录入、疑似重复）：不算");
    await mkAward({ verificationStatus: "NEEDS_REVIEW", status: "ACTIVE" });
    ok((await has(P)) === false, "核实状态待人工复核、记录状态有效：不算");
    await mkAward({ verificationStatus: "AI_EXTRACTED", status: "ACTIVE" });
    ok((await has(P)) === false, "AI 提取·待确认：不算");
    await mkAward({ verificationStatus: "HUMAN_CONFIRMED", status: "NEEDS_REVIEW" });
    ok((await has(P)) === false, "人工确认但记录状态待复核：不算");
    await retract(await mkAward({}));
    ok((await has(P)) === false, "已撤回：不算");
    await mkAward({ buyer: "Region of Elsewhere" });
    ok((await has(P)) === false, "别的采购方：不算");
    await mkAward({ projectId: P, sources: [`own-result:${P}`] });
    ok((await has(P)) === false, "本项目登记结果时写的「我方中标」（own-result:本项目）：不算");
    await mkAward({ projectId: P, sources: [`tender-result-winner:${P}:after:xyz`] });
    ok((await has(P)) === false, "本项目登记结果时填的中标方、撤回后重记的后继键：不算");
    await mkAward({ projectId: P, sources: [`own-result:${P}:after:abc`, `canadabuys:AR-${stamp}`] });
    ok((await has(P)) === false, "本项目的回灌、后来又被公开数据观察到（以最早的来源为准；观察时间故意更早也不算）：不算");
    // 别的组织的同一采购方授标，而且挂着本项目 id：本组织查本项目仍不算
    await mkAward({ orgId: ORG2, projectId: P });
    await mkAward({ orgId: ORG2 });
    ok((await has(P)) === false, "别的组织的授标（同一采购方、甚至挂着本项目 id）：不算");
    const wNo = await readWorkspace(P);
    ok(stageOf(wNo.view)?.decision === "MANUAL_ONLY" && wNo.full === w0.full, "只有不算的授标：整个读取响应与什么都没有时逐字相同");

    // —— 3. 算的授标 ——
    const variant = await mkAward({ buyer: "CITY OF FIXTURE." });
    ok((await has(P)) === true, "授标的采购方写法不同但规范化相同、人工确认、不挂项目：算");
    ok((await has(PT, "The City of  Fixture,")) === true, "项目的采购方写法不同（The、两个空格、逗号）但规范化相同：算");
    const w1 = await readWorkspace(P);
    const s1 = stageOf(w1.view);
    ok(w1.view!.materials.includes("AWARD_RECORDS") && s1?.decision === "RUN" && s1.detailZh === HIST_RUN && !w1.view!.stages.lists.notConnected.some((n) => n.stageKey === "historical_awards"), "投标工作区：历史授标与采购阶段执行、说明逐字，不在未接通或仅人工清单里", s1);
    ok(!w1.view!.stages.lists.missingMaterials.some((m) => m.stageKey === "historical_awards"), "也不在缺材料清单里");
    ok(!/Fixture Winner|SOL-AR-|98765|Bedding/.test(w1.full), "整个读取响应里没有中标方、招标编号、金额、范围");
    ok(strip(w1) === strip(w0), "写入前后：除了手头材料与阶段，整个读取响应逐字相同（不带条数与内容）");
    const wE = await readWorkspace(PE);
    ok(wE.view!.materials.includes("AWARD_RECORDS") && stageOf(wE.view)?.decision === "RUN", "同一采购方的另一个项目也算（授标按采购方，不只看挂在哪个项目）");
    await retract(variant);
    ok((await has(P)) === false, "撤回之后：不再算");
    ok((await readWorkspace(P)).full === w0.full, "撤回之后：整个读取响应回到写入之前");

    const sys = await mkAward({ verificationStatus: "SYSTEM_VERIFIED", sources: [`canadabuys:AR-sys-${stamp}`] });
    ok((await has(P)) === true, "系统核实（自动检索观察到的公开授标）、同一采购方：算");
    await retract(sys);
    const other = await mkAward({ projectId: PX, sources: [`own-result:${PX}`] });
    ok((await has(P)) === true, "我方另一个项目登记结果时写的、同一采购方：对本项目算");
    await retract(other);
    const confirmedHere = await mkAward({ projectId: P, sources: [`canadabuys:AR-here-${stamp}`, `own-result:${P}:after:def`] });
    ok((await has(P)) === true, "挂在本项目上、最早的来源是本项目历史授标检索的人工确认：算（以最早的来源为准；观察时间故意更晚也算）");
    await retract(confirmedHere);
    ok((await has(P)) === false, "撤回后又只剩本项目的回灌：不算");
    // 写入时间相同：按来源 id 先后判定
    const tieAt = new Date(BASE + 60_000);
    await mkAward({ projectId: P, sources: [{ key: `canadabuys:AR-tie1-${stamp}`, id: `arsrc_${stamp}_tie1_b`, createdAt: tieAt }, { key: `own-result:${P}:after:tie1`, id: `arsrc_${stamp}_tie1_a`, createdAt: tieAt }] });
    ok((await has(P)) === false, "两条来源写入时间相同、id 较小的是本项目的回灌：不算");
    const tie2 = await mkAward({ projectId: P, sources: [{ key: `own-result:${P}:after:tie2`, id: `arsrc_${stamp}_tie2_b`, createdAt: tieAt }, { key: `canadabuys:AR-tie2-${stamp}`, id: `arsrc_${stamp}_tie2_a`, createdAt: tieAt }] });
    ok((await has(P)) === true, "两条来源写入时间相同、id 较小的是公开数据：算");
    await retract(tie2);
    await mkAward({ buyer: null, projectId: PN, sources: [`manual:${PN}:winner:${normalizeVendorName("Fixture Manual Winner")}`] });
    ok((await has(PN, null)) === true && (await has(P)) === false, "项目没填采购方、授标挂在本项目上：算；对别的项目不算");
    ok(stageOf((await readWorkspace(PN)).view)?.decision === "RUN", "没填采购方的项目：投标工作区阶段执行");

    // —— 3b. 本标自己的招标编号不算 ——
    const solIds = Array.from({ length: READINESS_AWARD_PAGE + 2 }, (_, i) => `ar_sol_${stamp}_${String(i).padStart(3, "0")}`);
    await mkAward({ id: solIds[0], buyer: SOL_BUYER, verificationStatus: "SYSTEM_VERIFIED", solicitationNumber: "pw ar 7788", sources: [`canadabuys:pw-ar-7788-${stamp}`] });
    ok((await has(PS, SOL_BUYER, ORG, "PW-AR-7788")) === false, "授标的招标编号与本项目的规范化后相同（这一标自己的授标）：不算");
    ok(stageOf((await readWorkspace(PS)).view)?.decision === "MANUAL_ONLY", "投标工作区：本标自己被自动观察到的授标不让阶段变执行（项目的招标编号由服务端读出）");
    ok((await has(PS2, SOL_BUYER)) === true && stageOf((await readWorkspace(PS2)).view)?.decision === "RUN", "同一采购方、没有招标编号的另一个项目：那条授标算");
    await mkAward({ buyer: SOL_BUYER, projectId: PS, solicitationNumber: "PW AR 7788", sources: [`manual:${PS}:winner:x-${stamp}`] });
    ok((await has(PS, SOL_BUYER, ORG, "PW-AR-7788")) === false, "挂在本项目上、招标编号是本标自己的：也不算");
    for (const id of solIds.slice(1)) await mkAward({ id, buyer: SOL_BUYER, solicitationNumber: "PW-AR-7788", sources: [`canadabuys:${id}`] });
    ok((await has(PS, SOL_BUYER, ORG, "PW-AR-7788")) === false, `本标自己的授标超过一页（${READINESS_AWARD_PAGE + 2} 条）：仍不算`);
    // id 排在第 50 条（_049）之后、第 51 条（_050）之前：恰好是第二页的第一条，翻页跳一行就会漏掉它
    await mkAward({ id: `ar_sol_${stamp}_0495`, buyer: SOL_BUYER, solicitationNumber: "PW-AR-1111", sources: [`canadabuys:pw-ar-1111-${stamp}`] });
    ok((await has(PS, SOL_BUYER, ORG, "PW-AR-7788")) === true, "第二页的第一条是别的招标：算（翻页不跳行）");

    // —— 4. 历史合同关联 ——
    await mkLink(ORG, P, "CURRENT");
    ok((await link(P)) === false && stageOf((await readWorkspace(P)).view)?.decision === "MANUAL_ONLY", "只关联了「当前」那份：不算，阶段仍仅人工");
    await mkLink(ORG, PL, "PREDECESSOR");
    ok((await link(PL)) === true && (await link(P)) === false, "「前序」：算；关联在别的项目上：不算");
    const wL = await readWorkspace(PL);
    ok(wL.view!.materials.includes("AWARD_RECORDS") && stageOf(wL.view)?.decision === "RUN" && !/AR-/.test(wL.full), "只有历史合同关联的项目：阶段执行，读取响应里没有采购编号");
    await mkLink(ORG, PE, "RELATED_HISTORY");
    ok((await link(PE)) === true, "「相关历史」：算");
    // 别的组织把关联挂在本项目 id 上：本组织查本项目仍不算
    await mkLink(ORG2, P, "PREDECESSOR");
    ok((await link(P)) === false && stageOf((await readWorkspace(P)).view)?.decision === "MANUAL_ONLY", "别的组织的关联（挂着本项目 id）：不算，阶段仍仅人工");

    // —— 5. 被移出组织、项目成员关系还在的人：不看授标那一半，也不查 ——
    await mkAward({ buyer: BUYER }); // 同一采购方、已确认：P、PM 本来会算
    const ctl = await counted(() => readWorkspace(P));
    ok(stageOf(ctl.value.view)?.decision === "RUN" && ctl.award >= 1 && ctl.link === 1, "对照：组织管理员读，授标与历史合同都查", { award: ctl.award, link: ctl.link });
    const member = await cookieOf(MEMBER);
    const mIn = await readWorkspace(PM, member);
    ok(mIn.status === 200 && stageOf(mIn.view)?.decision === "RUN", "本组织有效成员（项目成员）读：阶段执行");
    await db.organizationMember.updateMany({ where: { orgId: ORG, userId: MEMBER }, data: { status: "removed" } });
    const mOut = await counted(() => readWorkspace(PM, member));
    ok(mOut.value.status === 200 && stageOf(mOut.value.view)?.decision === "MANUAL_ONLY" && !mOut.value.view!.materials.includes("AWARD_RECORDS"), "被移出组织的项目成员读：看不出本组织有这个采购方的授标，阶段仍仅人工", stageOf(mOut.value.view));
    ok(mOut.award === 0 && mOut.link === 1, "被移出组织的项目成员读：授标两张表一次都不查，历史合同照查", { award: mOut.award, link: mOut.link });
    ok(stageOf((await readWorkspace(PM)).view)?.decision === "RUN", "同一时刻组织管理员读同一项目：阶段执行");
    await mkLink(ORG, PM, "PREDECESSOR");
    ok(stageOf((await readWorkspace(PM, member)).view)?.decision === "RUN", "项目自己关联的历史合同照常算（被移出组织的项目成员也看得到）");

    // —— 5b. 成本核算与「下一步」不看阶段表：两类都不查 ——
    const costBody = {
      label: "合成数据",
      lines: OTTAWA_SYNTHETIC_SCENARIO.lines.map(({ line, ...rest }) => ({ lineNo: line.lineNo, ...rest })),
      importGst: OTTAWA_SYNTHETIC_SCENARIO.importGst, freight: OTTAWA_SYNTHETIC_SCENARIO.freight, reserves: OTTAWA_SYNTHETIC_SCENARIO.reserves, pricing: OTTAWA_SYNTHETIC_SCENARIO.pricing,
    };
    const cost = await counted(async () => (await costRoute.POST(new NextRequest(`http://localhost/api/projects/${P}/bid-workspace/cost-sheet`, { method: "POST", headers: { cookie: owner, "content-type": "application/json" }, body: JSON.stringify(costBody) }), { params: Promise.resolve({ id: P }) })).status);
    ok(cost.value === 409 && cost.award === 0 && cost.link === 0, "成本核算（读了工作区上下文、因没有价格表 409）：授标与历史合同一次都不查", cost);
    const ns = await counted(async () => (await nextStepRoute.GET(new NextRequest(`http://localhost/api/projects/${P}/next-step`, { headers: { cookie: owner } }), { params: Promise.resolve({ id: P }) })).status);
    ok(ns.value === 200 && ns.award === 0 && ns.link === 0, "「下一步」：授标与历史合同一次都不查", ns);

    // —— 6. 只开一个开关 ——
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "0";
    ok(stageOf((await readWorkspace(PE)).view)?.decision === "RUN" && stageOf((await readWorkspace(PL)).view)?.decision === "MANUAL_ONLY", "只开授标情报开关：靠授标的项目执行，只有历史合同关联的项目仅人工");
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
    process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "0";
    ok(stageOf((await readWorkspace(PL)).view)?.decision === "RUN" && stageOf((await readWorkspace(PT)).view)?.decision === "MANUAL_ONLY", "只开采购记录开关：靠历史合同关联的项目执行，只有授标的项目仅人工");

    // —— 7. 两个开关都关：按没有、读取结果与没有记录时相同、不查 ——
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "0";
    ok((await has(PN, null)) === false && (await has(PE)) === false && (await link(PL)) === false, "两个开关都关：库里有已确认的授标、有前序关联也是 false");
    const wOffL = await readWorkspace(PL);
    const wOffE = await readWorkspace(PE);
    const wOffP = await readWorkspace(P);
    ok(stageOf(wOffE.view)?.decision === "MANUAL_ONLY" && !wOffE.view!.materials.includes("AWARD_RECORDS") && wOffE.text === wOffP.text && wOffL.text === wOffP.text, "两个开关都关：有授标、有关联的项目，读取结果与什么都没有的项目完全相同", [stageOf(wOffE.view), stageOf(wOffL.view)]);
    let touched = 0;
    const boom = () => { touched += 1; return Promise.reject(new Error("should not query")); };
    ar.findFirst = boom; ar.findMany = boom; ars.findMany = boom; pl.findFirst = boom;
    const patched = ar.findMany === boom && pl.findFirst === boom;
    let offResult: boolean[] = [];
    let touchedOff = -1;
    let onResult: boolean[] = [];
    const realWarn0 = console.warn;
    console.warn = () => {};
    try {
      offResult = [await has(PE), await link(PL)];
      touchedOff = touched;
      // 对照：开关开着时同样的假函数会被调到（证明上面没被调到不是因为替换没生效）；出错按没有
      process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";
      process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
      onResult = [await has(PE), await link(PL)];
    } finally {
      restore();
      console.warn = realWarn0;
    }
    ok(patched && touchedOff === 0 && offResult.every((x) => x === false), "开关关时不查授标表与关联表", { patched, touchedOff, offResult });
    ok(touched === 2 && onResult.every((x) => x === false), "对照：开关开着时两处都会查；查询出错按没有", { touched, onResult });

    // —— 8. 查询出错：读取照常 200，阶段按没有（仅人工），只记一行不带名称与 id 的 warn ——
    const warns: string[] = [];
    const realWarn = console.warn;
    const read = async (p: string, patch: () => void) => {
      patch();
      console.warn = (...a: unknown[]) => { warns.push(a.map(String).join(" ")); };
      try {
        return await readWorkspace(p);
      } finally {
        restore();
        console.warn = realWarn;
      }
    };
    const rej = (what: string) => () => Promise.reject(new Error(`boom ${what}`));
    const wErrE = await read(PE, () => { ar.findMany = rej(`${PE} ${BUYER}`); });
    ok(wErrE.status === 200 && stageOf(wErrE.view)?.decision === "RUN" && warns.length === 0, "授标查询会出错、但项目有「相关历史」关联：读取 200，阶段执行（有关联就不再查授标）");
    const wErrL = await read(PL, () => { pl.findFirst = rej(PL); });
    ok(wErrL.status === 200 && stageOf(wErrL.view)?.decision === "MANUAL_ONLY", "关联查询出错：读取 200，阶段按没有（仅人工）", stageOf(wErrL.view));
    const wErrT = await read(PT, () => { ar.findMany = rej(PT); });
    ok(wErrT.status === 200 && stageOf(wErrT.view)?.decision === "MANUAL_ONLY", "第 1 步（采购方相同）出错：读取 200，阶段按没有（仅人工）", stageOf(wErrT.view));
    ok(stageOf((await readWorkspace(PN)).view)?.decision === "RUN", "对照：没填采购方、授标挂在本项目上的项目，正常时执行（只走第 2 步）");
    const wErrN1 = await read(PN, () => { ar.findMany = rej(PN); });
    ok(wErrN1.status === 200 && stageOf(wErrN1.view)?.decision === "MANUAL_ONLY", "第 2 步取挂在本项目上的记录出错：读取 200，阶段按没有（仅人工）", stageOf(wErrN1.view));
    const wErrN2 = await read(PN, () => { ars.findMany = rej(PN); });
    ok(wErrN2.status === 200 && stageOf(wErrN2.view)?.decision === "MANUAL_ONLY", "第 2 步取这些记录的来源出错：读取 200，阶段按没有（仅人工）", stageOf(wErrN2.view));
    ok(warns.length === 4 && warns.every((w) => !w.includes(stamp) && !w.includes("Fixture") && !w.includes("boom")), "出错各记一行 warn，不带名称、id 与错误原文", warns);

    ok(outbound === 0, "外部请求次数为 0");
  } finally {
    restore();
    globalThis.fetch = realFetch;
    for (const [k, v] of [["T4_AWARD_INTELLIGENCE_SCHEMA_READY", saved.t4], ["PROCUREMENT_RECORDS_SCHEMA_READY", saved.proc], ["TENDER_BID_WORKSPACE_ENABLED", saved.ws], ["TENDER_WEB_NEXT_STEP_ENABLED", saved.ns]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await db.procurementTenderLink.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.procurementInstrument.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.awardRecordSource.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.awardRecord.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.bidIntelligenceRoom.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.auditLog.deleteMany({ where: { OR: [{ orgId: { in: [ORG, ORG2] } }, { userId: { in: USERS } }, { projectId: { in: projectIds } }] } });
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.project.deleteMany({ where: { id: { in: projectIds } } });
    await db.organizationMember.deleteMany({ where: { orgId: { in: [ORG, ORG2] } } });
    await db.organization.deleteMany({ where: { id: { in: [ORG, ORG2] } } });
    await db.user.deleteMany({ where: { id: { in: USERS } } });
    await db.$disconnect();
  }
}

(async () => {
  await staticChecks();
  const skipWhy = !process.env.DATABASE_URL?.trim()
    ? "未提供 DATABASE_URL"
    : process.env.NODE_ENV !== "test"
      ? "需 NODE_ENV=test"
      : (process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated"
        ? "需 DATABASE_ENVIRONMENT=isolated"
        : null;
  if (skipWhy) {
    console.log(`⏭  跳过 CHAIN-3d 投标准备度读取授标记录 DB 部分（${skipWhy}）`);
    finish();
  }
  assertSafeTestDatabase({ scriptName: "CHAIN-3d readiness award records DB test" });
  await dbChecks();
  finish();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
