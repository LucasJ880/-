/**
 * BIDPAGE-5 AI 毛利建议——真实 DB（隔离库）
 * （openspec change quote-margin-advice-market，spec tender/quote-margin-advice）
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated \
 *   npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture（虚构组织 / 用户 / 任务书的合成金额）。
 *
 * - 门的场景直接调两个路由处理函数：全局 fetch 在 import 任何模块之前换成计数器（任何出网都算一次并抛错），
 *   另看 AI 调用记录前后不变——证明没有检索、没有模型请求。
 * - 建议与采用的行为调服务函数，注入假检索（fetchImpl）、假模型与环境变量；生产代码不留测试开关。
 */
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 BIDPAGE-5 AI 毛利建议 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "BIDPAGE-5 AI 毛利建议 隔离库测试" });

// 任何出网都记一次并失败（在 import 会建模型客户端的模块之前装好）
let netCalls = 0;
globalThis.fetch = (async () => {
  netCalls += 1;
  throw new Error("隔离库测试里不许出网");
}) as unknown as typeof fetch;

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : ""); }
}

async function main() {
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { getAiStats } = await import("@/lib/ai/monitor");
  const { seedOrgAuthorizationProfiles } = await import("@/lib/authorization/seed-org-profiles");
  const { createOrObserveAwardRecord } = await import("@/lib/tender-intel/awards");
  const { transitionQuote, createEngineQuote, QuoteEngineError } = await import("@/lib/quote-engine/service");
  const { getMarginAdvice, adoptMarginAdvice } = await import("@/lib/bid-page-v2/margin-advice/service");
  const { MARGIN_ADVICE_TEXT, notRunSummary } = await import("@/lib/bid-page-v2/margin-advice/contract");
  const listRoute = await import("@/app/api/projects/[id]/bid-page/quotes/route");
  const lumpRoute = await import("@/app/api/projects/[id]/bid-page/quotes/[quoteId]/lump/route");
  const lineRoute = await import("@/app/api/projects/[id]/bid-page/quotes/[quoteId]/line/route");
  const adviceRoute = await import("@/app/api/projects/[id]/bid-page/quotes/[quoteId]/margin-advice/route");
  const adoptRoute = await import("@/app/api/projects/[id]/bid-page/quotes/[quoteId]/margin-advice/adopt/route");
  type LumpView = import("@/lib/bid-page-v2/lump-sum/contract").LumpView;
  type LumpState = import("@/lib/bid-page-v2/lump-sum/contract").LumpState;
  type LineView = import("@/lib/bid-page-v2/quote-line/contract").LineModeView;
  type Deps = import("@/lib/bid-page-v2/margin-advice/service").MarginAdviceDeps;

  console.log("BIDPAGE-5 AI 毛利建议——隔离库");
  const stamp = Date.now().toString(36);
  const OWNER = `maowner_${stamp}`, FINEDIT = `mafinedit_${stamp}`, VIEWER = `maviewer_${stamp}`, OPERATOR = `maop_${stamp}`;
  const ORG = `maorg_${stamp}`;
  const BUYER = `Fixture School Board ${stamp}`;
  const users = [OWNER, FINEDIT, VIEWER, OPERATOR];
  const email = (id: string) => `${id}@fixture.test`;
  const ENV_KEYS = ["TENDER_BID_PAGE_V2_ENABLED", "TENDER_BID_PAGE_V2_ORG_ALLOWLIST", "TENDER_QUOTE_ENGINE_ENABLED", "T4_AWARD_INTELLIGENCE_SCHEMA_READY", "TENDER_EXTERNAL_INTEL_ENABLED", "TAVILY_API_KEY"];
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.TENDER_QUOTE_ENGINE_ENABLED = "1";
  process.env.T4_AWARD_INTELLIGENCE_SCHEMA_READY = "1";

  for (const id of users) await db.user.create({ data: { id, email: email(id), name: `Fixture ${id}`, role: "user" } });
  await db.organization.create({ data: { id: ORG, name: "Fixture Bidder Inc.", code: `ma-${stamp}`, ownerId: OWNER, industryPackId: "window_covering_services_v1" } });
  for (const [u, role] of [[OWNER, "org_admin"], [FINEDIT, "org_member"], [VIEWER, "org_member"], [OPERATOR, "org_member"]] as const) {
    await db.organizationMember.create({ data: { orgId: ORG, userId: u, role, status: "active" } });
  }
  await seedOrgAuthorizationProfiles(ORG);
  const accounting = await db.roleProfile.findUnique({ where: { orgId_key: { orgId: ORG, key: "accounting" } } });
  if (!accounting) throw new Error("缺少岗位模板 accounting");
  for (const u of [FINEDIT, VIEWER]) await db.principalRoleBinding.create({ data: { orgId: ORG, principalType: "HUMAN", principalId: u, roleProfileId: accounting.id, status: "active" } });

  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(opts: { buyer?: string | null } = {}) {
    seq += 1;
    const id = `maproj_${stamp}_${seq}`;
    projectIds.push(id);
    await db.project.create({ data: { id, name: `Fixture Tender ${stamp}-${seq}（${BUYER}）`, orgId: ORG, ownerId: OWNER, workDomain: "tender", intakeStatus: "dispatched", clientOrganization: opts.buyer === undefined ? BUYER : opts.buyer } });
    // FINEDIT：编辑 + 财务查看权；VIEWER：只读 + 财务查看权；OPERATOR：编辑、没有财务查看权
    for (const [u, role] of [[FINEDIT, "operator"], [VIEWER, "viewer"], [OPERATOR, "operator"]] as const) await db.projectMember.create({ data: { projectId: id, userId: u, role, status: "active" } });
    return id;
  }
  const cookieOf = async (userId: string) => `qy_session=${await createSession({ sub: userId, email: email(userId), role: "user" })}`;
  const req = async (url: string, userId: string | null, init: { method?: string; body?: unknown } = {}) =>
    new NextRequest(`http://localhost${url}`, { method: init.method ?? "GET", headers: { ...(userId ? { cookie: await cookieOf(userId) } : {}), ...(init.body !== undefined ? { "content-type": "application/json" } : {}) }, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  const json = async (res: Response) => {
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: res.status, text, body };
  };
  const pq = (P: string, Q: string) => ({ params: Promise.resolve({ id: P, quoteId: Q }) });
  const create = async (P: string, b: unknown) => json(await listRoute.POST(await req(`/api/projects/${P}/bid-page/quotes`, OWNER, { method: "POST", body: b }), { params: Promise.resolve({ id: P }) }));
  const getLump = async (P: string, Q: string) => json(await lumpRoute.GET(await req(`/api/projects/${P}/bid-page/quotes/${Q}/lump`, OWNER), pq(P, Q)));
  const putLump = async (P: string, Q: string, b: unknown) => json(await lumpRoute.PUT(await req(`/api/projects/${P}/bid-page/quotes/${Q}/lump`, OWNER, { method: "PUT", body: b }), pq(P, Q)));
  const advice = async (P: string, Q: string, b: unknown, u: string | null = OWNER) => json(await adviceRoute.POST(await req(`/api/projects/${P}/bid-page/quotes/${Q}/margin-advice`, u, { method: "POST", body: b }), pq(P, Q)));
  const adopt = async (P: string, Q: string, b: unknown, u: string | null = OWNER) => json(await adoptRoute.POST(await req(`/api/projects/${P}/bid-page/quotes/${Q}/margin-advice/adopt`, u, { method: "POST", body: b }), pq(P, Q)));

  const offPresets = (p: LumpState["presets"]) => ({ financing: { ...p.financing, included: false }, admin: { ...p.admin, included: false }, cashAllowance: { ...p.cashAllowance, included: false }, commission: { ...p.commission, included: false } });
  /** 一份填好的总价报价（验收 3 的合成数字：成本 900,000，毛利 25% → 税前报价 1,200,000） */
  async function pricedLump(P: string, margin = 25, goods = 800000): Promise<{ Q: string; view: LumpView }> {
    const c = await create(P, { entryMode: "LUMP_SUM", businessType: "SUPPLY_ONLY", name: `合成总价报价 ${BUYER}` });
    const Q = String(c.body.id);
    const v0 = (await getLump(P, Q)).body as unknown as LumpView;
    const state: LumpState = {
      ...v0.state,
      goods: { ...v0.state.goods, amount: goods, evidenceKind: "ESTIMATE" },
      items: v0.state.items.map((i) => (i.key === "ocean_freight" ? { ...i, amount: goods ? 60000 : 0 } : { ...i, amount: goods ? 40000 : 0 })),
      presets: offPresets(v0.state.presets),
      tax: { hstPct: 7, gstPct: null, pstPct: null },
      targetMarginPct: margin,
    };
    const r = await putLump(P, Q, { baseUpdatedAt: v0.quote.updatedAt, state });
    if (r.status !== 200) throw new Error(`保存总价报价失败 ${r.status} ${r.text}`);
    return { Q, view: r.body as unknown as LumpView };
  }
  const quoteRow = (Q: string) => db.projectQuote.findUnique({ where: { id: Q }, select: { updatedAt: true, pricingRate: true, pricingMethod: true, summaryJson: true, status: true } });
  const auditCount = (P: string) => db.auditLog.count({ where: { projectId: P } });
  const aiCalls = () => getAiStats(24 * 60).totalCalls;

  /* —— 假检索 / 假模型 —— */
  const SEARCH_ENV = { TENDER_EXTERNAL_INTEL_ENABLED: "1", TAVILY_API_KEY: "fake-key" } as unknown as NodeJS.ProcessEnv;
  const NO_SEARCH_ENV = {} as unknown as NodeJS.ProcessEnv;
  function fakeSearch(make: (q: string) => { status?: number; results?: Array<{ title: string; url: string; content: string }>; abort?: boolean }) {
    const queries: string[] = [];
    const fetchImpl = (async (_u: unknown, init?: { body?: string }) => {
      const q = (JSON.parse(String(init?.body ?? "{}")) as { query: string }).query;
      queries.push(q);
      const r = make(q);
      if (r.abort) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      const status = r.status ?? 200;
      return { ok: status < 300, status, json: async () => ({ results: r.results ?? [] }) } as unknown as Response;
    }) as unknown as typeof fetch;
    return { fetchImpl, queries };
  }
  function fakeModel(reply: string | (() => never)) {
    let calls = 0;
    const prompts: string[] = [];
    return {
      complete: (async (o: { systemPrompt?: string; userPrompt?: string }) => { calls += 1; prompts.push(`${o.systemPrompt ?? ""}\n${o.userPrompt ?? ""}`); return typeof reply === "function" ? reply() : reply; }) as never,
      calls: () => calls,
      prompts,
    };
  }
  const modelJson = (o: Record<string, unknown> = {}) => JSON.stringify({ category: "STANDARD", marginPct: 12, low: 10, high: 15, confidence: "MEDIUM", rationaleZh: "按成本结构", considerations: ["竞争"], sourceIndexes: [], ...o });
  const allow = async () => ({ allowed: true });
  const svcAdvice = (P: string, Q: string, baseUpdatedAt: string, deps: Deps, u = OWNER) => getMarginAdvice({ projectId: P, orgId: ORG, userId: u, quoteId: Q, request: { baseUpdatedAt }, deps });
  async function engineErr(p: Promise<unknown>): Promise<{ status: number; message: string } | null> {
    try {
      await p;
      return null;
    } catch (e) {
      return e instanceof QuoteEngineError ? { status: e.status, message: e.message } : { status: -1, message: String(e) };
    }
  }

  try {
    // —— 1. 开关关着：两个接口 404，不读请求体、不出网、不调模型，库里不变（spec「开关关着时零变化」）——
    process.env.TENDER_BID_PAGE_V2_ENABLED = "1";
    const P0 = await mkProject();
    const { Q: Q0, view: v0 } = await pricedLump(P0);
    delete process.env.TENDER_BID_PAGE_V2_ENABLED;
    const before0 = JSON.stringify([await quoteRow(Q0), await auditCount(P0)]);
    const net0 = netCalls;
    const ai0 = aiCalls();
    let reads = 0;
    const offs = [];
    for (const [route, path, b] of [[adviceRoute, "margin-advice", { baseUpdatedAt: v0.quote.updatedAt }], [adoptRoute, "margin-advice/adopt", { baseUpdatedAt: v0.quote.updatedAt, marginPct: 12 }]] as const) {
      const r = await req(`/api/projects/${P0}/bid-page/quotes/${Q0}/${path}`, OWNER, { method: "POST", body: b });
      const orig = r.json.bind(r);
      (r as unknown as { json: () => Promise<unknown> }).json = async () => { reads += 1; return orig(); };
      offs.push(await json(await route.POST(r, pq(P0, Q0))));
    }
    ok(offs.every((r) => r.status === 404 && r.body.error === "新版标书与报价页未启用") && reads === 0 && netCalls === net0 && aiCalls() === ai0 && JSON.stringify([await quoteRow(Q0), await auditCount(P0)]) === before0, "开关关：两个接口都 404「新版标书与报价页未启用」，请求体没被读，检索 0、模型 0，报价与审计不变", { s: offs.map((r) => r.status), reads });
    process.env.TENDER_BID_PAGE_V2_ENABLED = "1";

    // —— 2. 守卫与门（spec「两个接口的守卫与门」）——
    {
      const net = netCalls;
      const ai = aiCalls();
      const b = { baseUpdatedAt: v0.quote.updatedAt };
      const anon = [await advice(P0, Q0, b, null), await adopt(P0, Q0, { ...b, marginPct: 12 }, null)];
      ok(anon.every((r) => r.status === 401), "没登录：两个接口都 401（第一步报价权限守卫）", anon.map((r) => r.status));
      const view = [await advice(P0, Q0, b, VIEWER), await adopt(P0, Q0, { ...b, marginPct: 12 }, VIEWER)];
      ok(view.every((r) => r.status === 403), "只读成员（有财务查看权）：两个接口都 403（编辑权限的守卫）", view.map((r) => [r.status, r.body.error]));
      const op = [await advice(P0, Q0, b, OPERATOR), await adopt(P0, Q0, { ...b, marginPct: 12 }, OPERATOR)];
      // CHAIN-2e 起「能编辑」也要财务查看权（GATE ①），没有财务查看权的项目操作员先被编辑权限的守卫拦下，到不了金额门
      ok(op.every((r) => r.status === 403 && r.body.error === "无权执行该报价操作"), "没有财务查看权的项目操作员：两个接口都 403（CHAIN-2e 起在编辑权限的守卫就被拒）", op.map((r) => [r.status, r.body.error]));
      const Pother = await mkProject();
      const cross = [await advice(Pother, Q0, b), await adopt(Pother, Q0, { ...b, marginPct: 12 })];
      ok(cross.every((r) => r.status === 404 && !String(r.text).includes("900")), "用别的项目的报价 id：两个接口都 404，不带内容", cross.map((r) => [r.status, r.text]));
      const pro = await createEngineQuote({ projectId: P0, orgId: ORG, userId: OWNER, quoteType: "SUPPLY_ONLY" });
      const proU = (await quoteRow(pro.id))!.updatedAt.toISOString();
      const pros = [await advice(P0, pro.id, { baseUpdatedAt: proU }), await adopt(P0, pro.id, { baseUpdatedAt: proU, marginPct: 12 })];
      ok(pros.every((r) => r.status === 409 && r.body.error === MARGIN_ADVICE_TEXT.proMode), "专业模式做的报价：两个接口都 409，写明去专业模式", pros.map((r) => [r.status, r.body.error]));
      const legacy = await db.projectQuote.create({ data: { projectId: P0, orgId: ORG, quoteType: "CUSTOM", createdById: OWNER, title: "合成旧版报价单" } });
      const legs = [await advice(P0, legacy.id, { baseUpdatedAt: legacy.updatedAt.toISOString() }), await adopt(P0, legacy.id, { baseUpdatedAt: legacy.updatedAt.toISOString(), marginPct: 12 })];
      ok(legs.every((r) => r.status === 409 && r.body.error === MARGIN_ADVICE_TEXT.legacy), "旧版报价单：两个接口都 409，写明是旧版报价单", legs.map((r) => [r.status, r.body.error]));
      const bad = await advice(P0, Q0, {});
      ok(bad.status === 400, "取建议不带修改时间：400", bad.status);
      ok(netCalls === net && aiCalls() === ai, "上面这些都没有出网、没有调模型", { net: netCalls - net, ai: aiCalls() - ai });
    }

    // —— 3. 先核对后花钱（spec「取建议之前先核对」）——
    {
      const s = fakeSearch(() => ({ results: [] }));
      const m = fakeModel(modelJson());
      const deps: Deps = { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: m.complete, precheck: allow };
      const stale = await engineErr(svcAdvice(P0, Q0, "2000-01-01T00:00:00.000Z", deps));
      ok(stale?.status === 409 && stale.message === MARGIN_ADVICE_TEXT.changed, "修改时间不同：409「报价刚被别人改过…」", stale);
      const Pz = await mkProject();
      const { Q: Qz, view: vz } = await pricedLump(Pz, 25, 0);
      const zero = await engineErr(svcAdvice(Pz, Qz, vz.quote.updatedAt, deps));
      ok(zero?.status === 422 && zero.message === MARGIN_ADVICE_TEXT.zeroCost, "成本为 0：422「成本合计为 0…」", zero);
      const budget = await engineErr(svcAdvice(P0, Q0, v0.quote.updatedAt, { ...deps, precheck: async () => ({ allowed: false }) }));
      ok(budget?.status === 429 && budget.message === MARGIN_ADVICE_TEXT.budget, "本月 AI 费用额度用完：429", budget);
      const Pa = await mkProject();
      const { Q: Qa } = await pricedLump(Pa);
      await transitionQuote({ quoteId: Qa, projectId: Pa, userId: OWNER, orgId: ORG, to: "review" });
      await transitionQuote({ quoteId: Qa, projectId: Pa, userId: OWNER, orgId: ORG, to: "approved" });
      const qa = await quoteRow(Qa);
      const frozen = await engineErr(svcAdvice(Pa, Qa, qa!.updatedAt.toISOString(), deps));
      ok(frozen?.status === 409, "已批准的报价：409（锁定）", frozen);
      ok(s.queries.length === 0 && m.calls() === 0, "以上四种情况：检索 0 次、模型 0 次", { q: s.queries.length, m: m.calls() });
    }

    // —— 4. 市场依据：四类都有 / 授标不足 3 个与对手价是中位数（spec「项目里已入库的市场依据」）——
    {
      const P4 = await mkProject();
      const { Q: Q4, view: v4 } = await pricedLump(P4);
      for (let i = 0; i < 3; i++) {
        await createOrObserveAwardRecord({ orgId: ORG, actor: { actorType: "system", userId: null }, award: { winnerName: `Fixture Rival ${i} ${stamp}`, buyerNameRaw: BUYER, scopeSummary: "Window blinds supply", solicitationNumber: `MA-${stamp}-${i}`, awardDate: new Date(`2025-0${i + 1}-01T00:00:00Z`), contractAmount: 100000 * (i + 1), currency: "CAD" }, source: { sourceType: "CANADABUYS_OPEN_DATA", sourceKey: `canadabuys:ma-${stamp}-${i}`, capturedAt: new Date() }, confidence: "HIGH", verificationStatus: "SYSTEM_VERIFIED" } as never);
      }
      const summaryJson = {
        vendorPriceBenchmark: { vendor: "Fixture Incumbent", federalTotal: 3, sampleSize: 3, min: 200000, max: 300000, median: 250000 },
        pricingInputs: { competitorPriceCad: 260000 },
        marketPricing: { status: "ran", benchmarks: [{ productName: "Roller blind", vendor: "ShopA", priceRaw: "$45.00 / m²", currency: "USD", unit: "m²", sourceIndex: 1 }, { productName: "Blackout blind", vendor: null, priceRaw: "CAD 60", currency: "CAD", unit: "each", sourceIndex: 0 }], sources: [{ title: "B", url: "https://b.example/blackout", snippet: "" }, { title: "A", url: "https://a.example/roller", snippet: "" }] },
      };
      await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: P4, summaryJson } });
      const roomBefore = JSON.stringify((await db.bidIntelligenceRoom.findUnique({ where: { projectId: P4 } }))?.summaryJson);
      const awardsBefore = await db.awardRecord.count({ where: { orgId: ORG } });
      const r = await svcAdvice(P4, Q4, v4.quote.updatedAt, { env: NO_SEARCH_ENV, complete: fakeModel(modelJson({ confidence: "MEDIUM" })).complete, precheck: allow });
      const kinds = r.advice.evidence.map((e) => e.kind);
      ok(kinds.filter((k) => k === "award").length === 1 && kinds.filter((k) => k === "benchmark").length === 1 && kinds.filter((k) => k === "competitor").length === 1 && kinds.filter((k) => k === "market").length === 2 && r.advice.evidence.every((e) => e.textZh.length > 0), "四类都有：授标 1、价格带 1、对手价 1、市场价 2，各写口径", r.advice.evidence);
      ok(r.advice.countedEvidence === 3 && r.advice.confidence === "MEDIUM" && r.advice.noEvidenceNoteZh === null && r.advice.search.noteZh === notRunSummary("gate_off").noteZh, "计入 3 条（对手价 + 2 条市场价），没检索也不固定为低，写明这次没检索", r.advice);
      const mk = r.advice.evidence.filter((e) => e.kind === "market").map((e) => e.url);
      ok(JSON.stringify(mk) === JSON.stringify(["https://a.example/roller", "https://b.example/blackout"]), "市场参考价按来源序号带上来源网址", mk);
      ok(JSON.stringify((await db.bidIntelligenceRoom.findUnique({ where: { projectId: P4 } }))?.summaryJson) === roomBefore && (await db.awardRecord.count({ where: { orgId: ORG } })) === awardsBefore, "读依据前后：调查室与授标记录都没变");

      const P5 = await mkProject({ buyer: `Another Buyer ${stamp}` });
      const { Q: Q5, view: v5 } = await pricedLump(P5);
      for (let i = 0; i < 2; i++) {
        await createOrObserveAwardRecord({ orgId: ORG, actor: { actorType: "system", userId: null }, award: { winnerName: `Fixture Rival B${i} ${stamp}`, buyerNameRaw: `Another Buyer ${stamp}`, scopeSummary: "Window blinds supply", solicitationNumber: `MB-${stamp}-${i}`, awardDate: new Date(`2025-0${i + 1}-01T00:00:00Z`), contractAmount: 100000 * (i + 1), currency: "CAD" }, source: { sourceType: "CANADABUYS_OPEN_DATA", sourceKey: `canadabuys:mb-${stamp}-${i}`, capturedAt: new Date() }, confidence: "HIGH", verificationStatus: "SYSTEM_VERIFIED" } as never);
      }
      await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: P5, summaryJson: { vendorPriceBenchmark: { vendor: "X", sampleSize: 3, min: 1, max: 3, median: 250000 }, pricingInputs: { competitorPriceCad: 250000 } } } });
      const r5 = await svcAdvice(P5, Q5, v5.quote.updatedAt, { env: NO_SEARCH_ENV, complete: fakeModel(modelJson({ confidence: "HIGH" })).complete, precheck: allow });
      ok(!r5.advice.evidence.some((e) => e.kind === "award") && !r5.advice.evidence.some((e) => e.kind === "competitor") && r5.advice.evidence.some((e) => e.kind === "benchmark"), "授标只有 2 个：不列；对手价等于价格带中位数：不单列", r5.advice.evidence);
      ok(r5.advice.confidence === "LOW" && r5.advice.noEvidenceNoteZh === `${MARGIN_ADVICE_TEXT.noEvidence}；${MARGIN_ADVICE_TEXT.referenceOnly}` && r5.advice.search.noteZh === notRunSummary("gate_off").noteZh, "只剩价格带（不计入）、没检索：把握程度「低」并写固定的那句", r5.advice);
    }

    // —— 5. 检索情况与没配置检索（spec「检索的情况照实写」）——
    {
      const P6 = await mkProject();
      const { Q: Q6, view: v6 } = await pricedLump(P6);
      // 货品要有明细行才有关键词：总价报价只填了总数 → 没检索
      const noKw = await svcAdvice(P6, Q6, v6.quote.updatedAt, { env: SEARCH_ENV, fetchImpl: fakeSearch(() => ({ results: [] })).fetchImpl, complete: fakeModel(modelJson()).complete, precheck: allow });
      ok(noKw.advice.search.status === "NOT_RUN" && noKw.advice.search.noteZh.includes("没有货品关键词"), "总价报价只填货品总数：这次没检索（没有货品关键词）", noKw.advice.search);

      const Pl = await mkProject();
      const cl = await create(Pl, { entryMode: "LINE", businessType: "SUPPLY_ONLY", name: "合成逐行报价" });
      const QL = String(cl.body.id);
      const getLine = async () => json(await lineRoute.GET(await req(`/api/projects/${Pl}/bid-page/quotes/${QL}/line`, OWNER), pq(Pl, QL)));
      const lv0 = (await getLine()).body as unknown as LineView;
      const row = (d: string, price: number) => ({ costLineId: null, description: d, quantity: 100, uom: "Each", packCount: null, basis: "PER_TENDER_UOM", unitPrice: price, currency: "CAD", evidenceKind: "ESTIMATE", inquiryItemId: null, supplierId: null, supplierName: null, rowSource: "manual" });
      const pl = json(await lineRoute.PUT(await req(`/api/projects/${Pl}/bid-page/quotes/${QL}/line`, OWNER, { method: "PUT", body: { baseUpdatedAt: lv0.quote.updatedAt, state: { ...lv0.state, rows: [row("遮光卷帘", 750), row("铝合金轨道", 120)], targetMarginPct: 25, presets: { financing: { ...lv0.state.presets.financing, included: false }, admin: { ...lv0.state.presets.admin, included: false }, cashAllowance: { ...lv0.state.presets.cashAllowance, included: false }, commission: { ...lv0.state.presets.commission, included: false } } } } }), pq(Pl, QL)));
      const lv = (await pl).body as unknown as LineView;
      // 「不写库」的快照在第一次成功取建议之前取（交叉验证应改 3）：报价、成本行、审计、通知、调查室、授标
      const notifCount = () => db.notification.count({ where: { OR: [{ projectId: { in: projectIds } }, { userId: { in: users } }] } });
      const dbState = async () => JSON.stringify([await quoteRow(QL), await db.quoteCostLine.findMany({ where: { quoteId: QL }, orderBy: { id: "asc" } }), await auditCount(Pl), await notifCount(), await db.bidIntelligenceRoom.count({ where: { projectId: { in: projectIds } } }), await db.awardRecord.count({ where: { orgId: ORG } })]);
      const before = await dbState();
      const failS = fakeSearch((q) => (q.includes("wholesale") ? { abort: true } : { results: [] }));
      const failed = await svcAdvice(Pl, QL, lv.quote.updatedAt, { env: SEARCH_ENV, fetchImpl: failS.fetchImpl, complete: fakeModel(modelJson()).complete, precheck: allow });
      ok(failS.queries.length === 2 && failed.advice.search.status === "FAILED" && failed.advice.search.noteZh.startsWith("检索失败") && failed.advice.marginPct === 12, "逐行报价有品名：两条检索；一条超时、一条没结果 → 200，写「检索失败」", failed.advice.search);
      ok(failS.queries.every((q) => q.includes("遮光卷帘") && !q.includes(BUYER) && !/750|120|7500|12000/.test(q)), "检索词里是货品关键词，没有采购方与内部金额", failS.queries);
      const emptyS = fakeSearch(() => ({ results: [] }));
      const empty = await svcAdvice(Pl, QL, lv.quote.updatedAt, { env: SEARCH_ENV, fetchImpl: emptyS.fetchImpl, complete: fakeModel(modelJson()).complete, precheck: allow });
      ok(empty.advice.search.status === "EMPTY" && empty.advice.search.noteZh === "查了没找到", "都没结果：写「没找到」", empty.advice.search);
      const noKey = await svcAdvice(Pl, QL, lv.quote.updatedAt, { env: { TENDER_EXTERNAL_INTEL_ENABLED: "1" } as unknown as NodeJS.ProcessEnv, complete: fakeModel(modelJson({ confidence: "HIGH" })).complete, precheck: allow });
      ok(noKey.advice.marginPct === 12 && noKey.advice.confidence === "LOW" && !!noKey.advice.noEvidenceNoteZh?.startsWith(MARGIN_ADVICE_TEXT.noEvidence) && noKey.advice.search.noteZh === notRunSummary("no_key").noteZh, "断开检索配置、库里没有计入的依据：200，有建议值，把握程度「低」并写那句固定的话", noKey.advice);

      // —— 6. 模型失败不写库（spec「模型失败时怎么写」）；取建议不写库（spec「建议不存库，不采用就不变」）——
      const down = await engineErr(svcAdvice(Pl, QL, lv.quote.updatedAt, { env: NO_SEARCH_ENV, complete: fakeModel(() => { throw new Error("upstream down"); }).complete, precheck: allow }));
      const garbled = await engineErr(svcAdvice(Pl, QL, lv.quote.updatedAt, { env: NO_SEARCH_ENV, complete: fakeModel("不是 JSON 的一段话").complete, precheck: allow }));
      ok(down?.status === 502 && down.message === "AI 暂时不可用，请稍后再试；毛利率没有改动" && garbled?.status === 422 && garbled.message === "AI 返回的内容读不懂，请再点一次；毛利率没有改动", "模型出错 502、乱答 422，各带那句话", [down, garbled]);
      ok((await dbState()) === before, "取建议（快照在第一次成功之前取；之后成功 3 次、失败 2 次）都没写库：报价修改时间与目标毛利率、成本行、审计、通知、调查室、授标都不变");
    }

    // —— 6b. 真实组装（getMarginAdvice）：名称与内部数字不进检索词、名称不进模型输入（交叉验证应改 3，spec「不输出与不外发的内容」）——
    {
      const BUYER2 = `Second Board ${stamp}`;
      const Pn = await mkProject({ buyer: BUYER2 });
      const QNAME = `合成逐行报价 Quote Alpha ${stamp}`;
      const cl = await create(Pn, { entryMode: "LINE", businessType: "SUPPLY_ONLY", name: QNAME });
      const QN = String(cl.body.id);
      const lv0 = (await json(await lineRoute.GET(await req(`/api/projects/${Pn}/bid-page/quotes/${QN}/line`, OWNER), pq(Pn, QN)))).body as unknown as LineView;
      const row = (d: string, price: number) => ({ costLineId: null, description: d, quantity: 100, uom: "Each", packCount: null, basis: "PER_TENDER_UOM", unitPrice: price, currency: "CAD", evidenceKind: "ESTIMATE", inquiryItemId: null, supplierId: null, supplierName: null, rowSource: "manual" });
      const saved = await json(await lineRoute.PUT(await req(`/api/projects/${Pn}/bid-page/quotes/${QN}/line`, OWNER, { method: "PUT", body: { baseUpdatedAt: lv0.quote.updatedAt, state: { ...lv0.state, rows: [row("遮光卷帘", 750), row(`${BUYER2} 轨道`, 120), row(`${QNAME} 支架`, 90), row("卷帘 743", 743)], targetMarginPct: 25 } } }), pq(Pn, QN)));
      if (saved.status !== 200) throw new Error(`保存逐行报价失败 ${saved.status} ${saved.text}`);
      const lvn = saved.body as unknown as LineView;
      // 同一采购方他人授标 3 个，授标范围原文里带采购方名称 → 依据里不写范围
      for (let i = 0; i < 3; i++) {
        await createOrObserveAwardRecord({ orgId: ORG, actor: { actorType: "system", userId: null }, award: { winnerName: `Fixture Rival C${i} ${stamp}`, buyerNameRaw: BUYER2, scopeSummary: `Window blinds for ${BUYER2}`, solicitationNumber: `MC-${stamp}-${i}`, awardDate: new Date(`2025-0${i + 1}-01T00:00:00Z`), contractAmount: 100000 * (i + 1), currency: "CAD" }, source: { sourceType: "CANADABUYS_OPEN_DATA", sourceKey: `canadabuys:mc-${stamp}-${i}`, capturedAt: new Date() }, confidence: "HIGH", verificationStatus: "SYSTEM_VERIFIED" } as never);
      }
      // 市场参考价两条：一条商家名里带采购方名称（不列、不交给模型），一条干净
      await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: Pn, summaryJson: { vendorPriceBenchmark: { vendor: `${BUYER2} incumbent`, federalTotal: 3, sampleSize: 3, min: 200000, max: 300000, median: 250000 }, marketPricing: { status: "ran", benchmarks: [{ productName: "Roller blind", vendor: `${BUYER2} surplus store`, priceRaw: "CAD 51", currency: "CAD", unit: "each" }, { productName: "Blackout blind", vendor: "ShopZ", priceRaw: "CAD 60", currency: "CAD", unit: "each" }] } } } });
      const s = fakeSearch(() => ({ results: [{ title: `${BUYER2} awards blinds contract`, url: "https://news.example/n", content: "awarded at CAD 41 each" }, { title: "Blinds", url: "https://shop.example/s", content: "Blackout blinds CAD 58 each" }] }));
      const m = fakeModel(modelJson({ sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw: "CAD 58" }] }));
      const r = await svcAdvice(Pn, QN, lvn.quote.updatedAt, { env: SEARCH_ENV, fetchImpl: s.fetchImpl, complete: m.complete, precheck: allow, now: () => new Date("2026-05-01T00:00:00Z") });
      const sent = s.queries.join(" | ");
      const prompt = m.prompts.join("\n");
      const lower = (x: string) => x.toLowerCase();
      ok(s.queries.length === 1 && !lower(sent).includes(lower(BUYER2)) && !sent.includes("Quote Alpha") && !sent.includes("743") && sent.includes("遮光卷帘") && r.advice.search.noteZh.includes("另有 1 条检索词因含内部信息没发出"), "检索词：带采购方名称、报价名的关键词剔掉；带单价 743 的那条整条不发，只发 1 条；检索情况写明", { sent, note: r.advice.search.noteZh });
      ok(m.calls() === 1 && !lower(prompt).includes(lower(BUYER2)) && !prompt.includes("Quote Alpha") && !prompt.includes(`Fixture Tender ${stamp}`) && !prompt.includes("news.example") && prompt.includes("shop.example") && prompt.includes("ShopZ"), "交给模型的输入里没有项目名、报价名、采购方名称：带名称的关键词、授标范围、市场参考价、检索结果都没交给模型", prompt.slice(0, 1500));
      const award = r.advice.evidence.filter((e) => e.kind === "award");
      ok(award.length === 1 && !lower(award[0].textZh).includes(lower(BUYER2)) && !award[0].textZh.includes("范围") && !r.advice.evidence.some((e) => lower(e.textZh).includes(lower(BUYER2))) && r.advice.evidence.filter((e) => e.kind === "market").length === 1 && !r.advice.evidence.some((e) => e.kind === "benchmark"), "依据列表：授标范围含采购方名称时不写范围；商家名里带采购方名称的市场参考价、供应商名里带采购方名称的价格带都不列（复核变异 R10）", r.advice.evidence);
      ok(r.advice.search.noteZh.includes("另有 1 条结果提到了项目、报价或采购方名称，没交给 AI") && r.advice.sources.length === 1 && r.advice.sources[0].url === "https://shop.example/s" && r.advice.sources[0].counted, "检索结果提到采购方名称：那条不交给模型、不进出处，检索情况写明", r.advice);

      // 调查室的组织核对：项目的调查室记在别的组织名下时不读（交叉验证建议 6）
      const Po = await mkProject();
      const { Q: Qo, view: vo } = await pricedLump(Po);
      await db.bidIntelligenceRoom.create({ data: { orgId: `someone_else_${stamp}`, projectId: Po, summaryJson: { pricingInputs: { competitorPriceCad: 260000 }, marketPricing: { status: "ran", benchmarks: [{ productName: "Blind", vendor: null, priceRaw: "CAD 60", currency: "CAD", unit: "each" }] } } } });
      const ro = await svcAdvice(Po, Qo, vo.quote.updatedAt, { env: NO_SEARCH_ENV, complete: fakeModel(modelJson({ confidence: "HIGH" })).complete, precheck: allow });
      ok(!ro.advice.evidence.some((e) => e.kind === "competitor" || e.kind === "market" || e.kind === "benchmark") && ro.advice.countedEvidence === 0 && ro.advice.confidence === "LOW", "调查室记在别的组织名下：不读（没有对手价、市场参考价），计入 0、「低」", ro.advice.evidence);
    }

    // —— 7. 采用（spec「采用」「采用的审计」）——
    {
      const P7 = await mkProject();
      const { Q: Q7, view: v7 } = await pricedLump(P7, 20);
      const auditsBefore = await auditCount(P7);
      const r = await adopt(P7, Q7, { baseUpdatedAt: v7.quote.updatedAt, marginPct: 12 });
      const row7 = await quoteRow(Q7);
      const sp = (row7?.summaryJson as { sellingPrice?: number } | null)?.sellingPrice;
      ok(r.status === 200 && r.body.messageZh === "已采用 AI 建议 12%" && Number(row7?.pricingRate) === 12 && row7?.pricingMethod === "MARGIN_ON_REVENUE" && sp === 1022727.27 && r.body.updatedAt === row7?.updatedAt.toISOString(), "采用 12：目标毛利率 12，税前报价重算成 1,022,727.27；返回的修改时间就是库里的", { r: r.body, sp });
      const lv = (await getLump(P7, Q7)).body as unknown as LumpView;
      ok(lv.state.targetMarginPct === 12 && lv.quote.updatedAt === r.body.updatedAt, "重新读取编辑器：目标毛利率 12，修改时间与采用返回的一致", lv.state.targetMarginPct);
      const audits = await db.auditLog.findMany({ where: { projectId: P7, targetId: Q7 }, orderBy: { createdAt: "desc" }, take: 1 });
      const a = audits[0];
      const bd = JSON.parse(a?.beforeData ?? "{}");
      const ad = JSON.parse(a?.afterData ?? "{}");
      ok((await auditCount(P7)) === auditsBefore + 1 && a?.action === "quote_updated" && JSON.stringify(Object.keys(bd).sort()) === JSON.stringify(["sellingPrice", "targetMarginPct"]) && JSON.stringify(Object.keys(ad).sort()) === JSON.stringify(["sellingPrice", "targetMarginPct", "via"]) && bd.targetMarginPct === 20 && bd.sellingPrice === 1125000 && ad.targetMarginPct === 12 && ad.sellingPrice === 1022727.27 && ad.via === "ai_margin_advice", "一条报价更新审计：来自采用 AI 建议，毛利 20 → 12，税前报价前后各一个数，没有别的键", { bd, ad });

      const stale = await adopt(P7, Q7, { baseUpdatedAt: v7.quote.updatedAt, marginPct: 15 });
      ok(stale.status === 409 && stale.body.error === MARGIN_ADVICE_TEXT.adoptChanged && Number((await quoteRow(Q7))?.pricingRate) === 12, "修改时间不对（别人改过）：409，目标毛利率不变", stale.body);
      const out = await adopt(P7, Q7, { baseUpdatedAt: lv.quote.updatedAt, marginPct: 41 });
      ok(out.status === 400 && out.body.error === MARGIN_ADVICE_TEXT.adoptOutOfRange, "采用 41：400「采用的毛利率要在 5% 到 40% 之间」", out.body);

      // 按售价算的比例已有 70%：采用 35 → 分母 105%，算不出 → 409，不写
      const P8 = await mkProject();
      const { Q: Q8 } = await pricedLump(P8, 20);
      await db.quoteCostLine.create({ data: { quoteId: Q8, orgId: ORG, sortOrder: 9000, category: "OTHER", description: "合成按售价比例项", calculationType: "PERCENT_OF_REVENUE", rate: 70, included: true, sourceCurrency: "CAD" } });
      const q8 = await quoteRow(Q8);
      const nc = await adopt(P8, Q8, { baseUpdatedAt: q8!.updatedAt.toISOString(), marginPct: 35 });
      ok(nc.status === 409 && nc.body.error === MARGIN_ADVICE_TEXT.adoptNotComputable && Number((await quoteRow(Q8))?.pricingRate) === 20, "按这个毛利率算不出（比例合计到 100%）：409，目标毛利率不变", nc.body);

      // 已批准：409
      await transitionQuote({ quoteId: Q7, projectId: P7, userId: OWNER, orgId: ORG, to: "review" });
      await transitionQuote({ quoteId: Q7, projectId: P7, userId: OWNER, orgId: ORG, to: "approved" });
      const q7 = await quoteRow(Q7);
      const fz = await adopt(P7, Q7, { baseUpdatedAt: q7!.updatedAt.toISOString(), marginPct: 15 });
      ok(fz.status === 409 && Number((await quoteRow(Q7))?.pricingRate) === 12, "已批准的报价：采用 409，目标毛利率不变", fz.body);
    }

    // —— 7a. 两次采用同时发、带同一个修改时间：只有一次写进去，另一次 409（交叉验证建议 6，spec「采用」）——
    {
      const Pr = await mkProject();
      const { Q: Qr, view: vr } = await pricedLump(Pr, 20);
      const a0 = await auditCount(Pr);
      const both = await Promise.allSettled([12, 15].map((marginPct) => adoptMarginAdvice({ projectId: Pr, orgId: ORG, userId: OWNER, quoteId: Qr, request: { baseUpdatedAt: vr.quote.updatedAt, marginPct } })));
      const won = both.filter((x): x is PromiseFulfilledResult<Awaited<ReturnType<typeof adoptMarginAdvice>>> => x.status === "fulfilled");
      const lost = both.filter((x): x is PromiseRejectedResult => x.status === "rejected");
      const rowR = await quoteRow(Qr);
      ok(won.length === 1 && lost.length === 1 && lost[0].reason instanceof QuoteEngineError && lost[0].reason.status === 409 && lost[0].reason.message === MARGIN_ADVICE_TEXT.adoptChanged && Number(rowR?.pricingRate) === won[0].value.marginPct && (await auditCount(Pr)) === a0 + 1, "两次采用同时发：一次写进去，另一次 409「…这次没采用」；库里是写进去的那个数，审计只多 1 条", { won: won.map((w) => w.value.marginPct), lost: lost.map((l) => String(l.reason)), rate: rowR?.pricingRate });
    }

    // —— 7b. 不发通知（spec「不输出与不外发的内容」）、算不出 409、非加元 409、组织不在名单里 404 ——
    {
      const notif = () => db.notification.count({ where: { OR: [{ projectId: { in: projectIds } }, { userId: { in: users } }] } });
      const n0 = await notif();
      const Pn = await mkProject();
      const { Q: Qn, view: vn } = await pricedLump(Pn);
      await svcAdvice(Pn, Qn, vn.quote.updatedAt, { env: NO_SEARCH_ENV, complete: fakeModel(modelJson()).complete, precheck: allow });
      const ad = await adopt(Pn, Qn, { baseUpdatedAt: vn.quote.updatedAt, marginPct: 15 });
      ok(ad.status === 200 && (await notif()) === n0, "取建议与采用都不发通知：通知条数不变", { status: ad.status, before: n0, after: await notif() });

      const Pc = await mkProject();
      const { Q: Qc } = await pricedLump(Pc, 20);
      await db.quoteCostLine.create({ data: { quoteId: Qc, orgId: ORG, sortOrder: 9000, category: "OTHER", description: "合成按售价比例项", calculationType: "PERCENT_OF_REVENUE", rate: 70, included: true, sourceCurrency: "CAD" } });
      await db.projectQuote.update({ where: { id: Qc }, data: { pricingRate: 35 } });
      const qc = await quoteRow(Qc);
      const m = fakeModel(modelJson());
      const nc = await engineErr(svcAdvice(Pc, Qc, qc!.updatedAt.toISOString(), { env: SEARCH_ENV, fetchImpl: fakeSearch(() => ({ results: [] })).fetchImpl, complete: m.complete, precheck: allow }));
      ok(nc?.status === 409 && nc.message === MARGIN_ADVICE_TEXT.notComputed && m.calls() === 0, "取建议时引擎算不出：409「还算不出报价…」，不调模型", nc);

      const Pu = await mkProject();
      const { Q: Qu } = await pricedLump(Pu);
      await db.projectQuote.update({ where: { id: Qu }, data: { currency: "USD" } });
      const qu = await quoteRow(Qu);
      const usd = await advice(Pu, Qu, { baseUpdatedAt: qu!.updatedAt.toISOString() });
      ok(usd.status === 409 && String(usd.body.error).includes("币种") && String(usd.body.error).includes("专业模式"), "报价币种在专业模式里改成了美元：409，写明去专业模式", usd.body);

      process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST = `someone_else_${stamp}`;
      const notListed = [await advice(Pn, Qn, { baseUpdatedAt: "x" }), await adopt(Pn, Qn, { baseUpdatedAt: "x", marginPct: 12 })];
      delete process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST;
      ok(notListed.every((r) => r.status === 404 && r.body.error === "新版标书与报价页未启用"), "开关开着、组织不在名单里：两个接口都 404", notListed.map((r) => r.status));
    }

    // —— 7c. 完整成功路径：环境里也设上总闸、检索 key、模型 key；注入的检索 2 次、模型 1 次，全局出网与 AI 调用记录都不变 ——
    {
      const saved = { g: process.env.TENDER_EXTERNAL_INTEL_ENABLED, t: process.env.TAVILY_API_KEY, o: process.env.OPENAI_API_KEY };
      process.env.TENDER_EXTERNAL_INTEL_ENABLED = "1";
      process.env.TAVILY_API_KEY = "fake-key";
      process.env.OPENAI_API_KEY = "fake-key";
      const Pl = await mkProject();
      const cl = await create(Pl, { entryMode: "LINE", businessType: "SUPPLY_ONLY", name: "合成逐行报价（完整路径）" });
      const QL = String(cl.body.id);
      const lv0 = json(await lineRoute.GET(await req(`/api/projects/${Pl}/bid-page/quotes/${QL}/line`, OWNER), pq(Pl, QL)));
      const v0l = (await lv0).body as unknown as LineView;
      const row = { costLineId: null, description: "遮光卷帘", quantity: 100, uom: "Each", packCount: null, basis: "PER_TENDER_UOM", unitPrice: 750, currency: "CAD", evidenceKind: "ESTIMATE", inquiryItemId: null, supplierId: null, supplierName: null, rowSource: "manual" };
      const saved1 = (await json(await lineRoute.PUT(await req(`/api/projects/${Pl}/bid-page/quotes/${QL}/line`, OWNER, { method: "PUT", body: { baseUpdatedAt: v0l.quote.updatedAt, state: { ...v0l.state, rows: [row], targetMarginPct: 25 } } }), pq(Pl, QL)))).body as unknown as LineView;
      const net = netCalls;
      const ai = aiCalls();
      const s = fakeSearch(() => ({ results: [{ title: "Blinds", url: "https://shop.example/b", content: "Roller blinds CAD 42 per m²" }] }));
      const m = fakeModel(modelJson({ sourceIndexes: [0], sourcePrices: [{ index: 0, priceRaw: "CAD 42" }], confidence: "HIGH" }));
      const ok1 = await svcAdvice(Pl, QL, saved1.quote.updatedAt, { fetchImpl: s.fetchImpl, complete: m.complete, precheck: allow });
      ok(s.queries.length === 2 && m.calls() === 1 && netCalls === net && aiCalls() === ai && ok1.advice.confidence === "MEDIUM" && ok1.advice.sources.length === 1 && ok1.advice.sources[0].counted, "完整成功路径：注入的检索 2 次、模型 1 次；全局出网 0、AI 调用记录不变；只有检索结果计入时最多「中」", { q: s.queries.length, m: m.calls(), net: netCalls - net, ai: aiCalls() - ai, c: ok1.advice.confidence });
      for (const [k, v] of [["TENDER_EXTERNAL_INTEL_ENABLED", saved.g], ["TAVILY_API_KEY", saved.t], ["OPENAI_API_KEY", saved.o]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    // —— 8. 经路由走一次取建议的成功路径前的门：路由层不出网（检索与模型都只在服务里）——
    {
      const net = netCalls;
      const ai = aiCalls();
      const P9 = await mkProject();
      const { Q: Q9 } = await pricedLump(P9);
      const stale = await advice(P9, Q9, { baseUpdatedAt: "2000-01-01T00:00:00.000Z" });
      ok(stale.status === 409 && stale.body.error === MARGIN_ADVICE_TEXT.changed && netCalls === net && aiCalls() === ai, "经路由：修改时间不对 409，在检索与模型之前返回", stale.body);
    }
  } finally {
    for (const k of ENV_KEYS) delete process.env[k];
    await db.awardRecordSource.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.awardRecord.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.projectEvent.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectQuote.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.auditLog.deleteMany({ where: { OR: [{ orgId: ORG }, { userId: { in: users } }, { projectId: { in: projectIds } }] } });
    await db.notification.deleteMany({ where: { OR: [{ userId: { in: users } }, { projectId: { in: projectIds } }] } });
    await db.bidIntelligenceRoom.deleteMany({ where: { projectId: { in: projectIds } } });
    await db.project.deleteMany({ where: { id: { in: projectIds } } });
    await db.principalRoleBinding.deleteMany({ where: { orgId: ORG } });
    await db.roleProfile.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.organizationMember.deleteMany({ where: { orgId: ORG } });
    await db.organization.deleteMany({ where: { id: ORG } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: users } } }).catch(() => undefined);
    await db.$disconnect();
  }

  console.log(`\nBIDPAGE-5 AI 毛利建议 隔离库：${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
