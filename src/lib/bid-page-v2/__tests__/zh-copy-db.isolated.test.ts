/**
 * BIDPAGE-8 中文写法的服务端出口——真实 DB（隔离库）经真实路由处理函数
 * （openspec change bid-page-zh-copy，spec tender/bid-page-chinese-ui、tender/bid-page-sourcing「询价入口的不投提醒」、
 *   tender/rfq-web-entry「新页面上撞锁的出路」、tender/bid-page「更多」里的旧版报价单）
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated \
 *   npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture（虚构组织 / 用户 / 合成金额）。不发任何东西。
 */
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 BIDPAGE-8 中文写法 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "BIDPAGE-8 中文写法 隔离库测试" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : ""); }
}

type Res = { status: number; text: string; body: Record<string, unknown> };

async function main() {
  const { readFileSync } = await import("node:fs");
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedOrgAuthorizationProfiles } = await import("@/lib/authorization/seed-org-profiles");
  const { resolveProModeZhForCookies } = await import("../zh-copy/server");
  const { englishLeftover } = await import("./zh-scan");
  const { createLineQuote } = await import("../quote-line/service");
  const { createEngineQuote, transitionQuote } = await import("@/lib/quote-engine/service");
  const { templateSupplyInstallLines } = await import("@/lib/quote-engine/templates");
  const { loadWebNextStep } = await import("@/lib/tender-next-step/service");
  const { loadRfqWebEntry } = await import("@/lib/tender-rfq/web-entry");
  const { loadBidPageView } = await import("../service");
  const createRoute = await import("@/app/api/projects/[id]/quote-engine/route");
  const quoteRoute = await import("@/app/api/projects/[id]/quote-engine/[quoteId]/route");
  const awardRoute = await import("@/app/api/projects/[id]/quote-engine/[quoteId]/award/route");
  const statusRoute = await import("@/app/api/projects/[id]/quote-engine/[quoteId]/status/route");
  const selectRoute = await import("@/app/api/projects/[id]/quote-engine/[quoteId]/select-bid/route");
  const analyzeRoute = await import("@/app/api/projects/[id]/quote-engine/[quoteId]/analyze/route");
  const nextStepRoute = await import("@/app/api/projects/[id]/next-step/route");
  const entryRoute = await import("@/app/api/projects/[id]/tender-rfq/entry/route");
  const roundsRoute = await import("@/app/api/projects/[id]/tender-rfq/rounds/route");

  console.log("BIDPAGE-8 中文写法的服务端出口——隔离库");
  const stamp = Date.now().toString(36);
  const OWNER = `bp8own_${stamp}`, PADMIN = `bp8pad_${stamp}`, OUTSIDER = `bp8out_${stamp}`;
  const USERS = [OWNER, PADMIN, OUTSIDER];
  const ORG = `bp8org_${stamp}`, ORG_B = `bp8orgb_${stamp}`;
  const ORGS = [ORG, ORG_B];
  const email = (id: string) => `${id}@fixture.test`;
  const MAILBOX = `mailbox_${stamp}@fixture.test`;
  const DAY = 86_400_000;
  const ENV_KEYS = [
    "TENDER_BID_PAGE_V2_ENABLED", "TENDER_BID_PAGE_V2_ORG_ALLOWLIST", "TENDER_QUOTE_ENGINE_ENABLED", "TENDER_WEB_NEXT_STEP_ENABLED", "TENDER_WEB_NEXT_STEP_ORG_ALLOWLIST",
    "TENDER_DECISION_GATES_ENABLED", "TENDER_DECISION_GATES_ORG_ALLOWLIST", "T2_LEDGER_SCHEMA_READY", "T2_LEDGER_PRODUCERS_ENABLED",
  ];
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.TENDER_QUOTE_ENGINE_ENABLED = "1";
  process.env.TENDER_WEB_NEXT_STEP_ENABLED = "1";
  process.env.TENDER_DECISION_GATES_ENABLED = "1";
  const v2On = (allowlist?: string) => {
    process.env.TENDER_BID_PAGE_V2_ENABLED = "1";
    if (allowlist === undefined) delete process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST;
    else process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST = allowlist;
  };
  const v2Off = () => { delete process.env.TENDER_BID_PAGE_V2_ENABLED; delete process.env.TENDER_BID_PAGE_V2_ORG_ALLOWLIST; };
  const projectIds: string[] = [];

  const cookies = new Map<string, string>();
  const cookieOf = async (u: string) => {
    if (!cookies.has(u)) cookies.set(u, `qy_session=${await createSession({ sub: u, email: email(u), role: "user" })}`);
    return cookies.get(u)!;
  };
  const mkReq = async (url: string, userId: string, init: { method?: string; body?: unknown } = {}) =>
    new NextRequest(`http://localhost${url}`, { method: init.method ?? "GET", headers: { cookie: await cookieOf(userId), ...(init.body !== undefined ? { "content-type": "application/json" } : {}) }, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  const asRes = async (res: Response): Promise<Res> => {
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* 非 JSON */ }
    return { status: res.status, text, body };
  };
  const q2 = (id: string, quoteId: string) => ({ params: Promise.resolve({ id, quoteId }) });
  const p1 = (id: string) => ({ params: Promise.resolve({ id }) });

  let seq = 0;
  async function mkProject(o: { orgId?: string; workDomain?: string; members?: Array<[string, string]> } = {}): Promise<string> {
    seq += 1;
    const id = `bp8proj_${stamp}_${seq}`;
    projectIds.push(id);
    await db.project.create({ data: { id, name: `合成招标项目 ${stamp}-${seq}`, orgId: o.orgId ?? ORG, ownerId: OWNER, workDomain: o.workDomain ?? "tender", intakeStatus: "dispatched", closeDate: new Date(Date.now() + 30 * DAY) } });
    for (const [u, role] of o.members ?? [[PADMIN, "project_admin"]]) await db.projectMember.create({ data: { projectId: id, userId: u, role, status: "active" } });
    return id;
  }

  try {
    for (const id of USERS) await db.user.create({ data: { id, email: email(id), name: `Fixture ${id}`, role: "user" } });
    await db.organization.create({ data: { id: ORG, name: "Fixture Zh Inc.", code: `bp8-${stamp}`, ownerId: OWNER, industryPackId: "window_covering_services_v1" } });
    await db.organization.create({ data: { id: ORG_B, name: "Other Fixture Org", code: `bp8b-${stamp}`, ownerId: OUTSIDER } });
    await db.organizationMember.create({ data: { orgId: ORG, userId: OWNER, role: "org_admin", status: "active" } });
    await db.organizationMember.create({ data: { orgId: ORG, userId: PADMIN, role: "org_member", status: "active" } });
    await db.organizationMember.create({ data: { orgId: ORG_B, userId: OUTSIDER, role: "org_admin", status: "active" } });
    await seedOrgAuthorizationProfiles(ORG);

    const P = await mkProject();
    const PNT = await mkProject({ workDomain: "sales" });
    const PB = await mkProject({ orgId: ORG_B, members: [] });
    await db.project.update({ where: { id: PB }, data: { ownerId: OUTSIDER } });
    const PPEND = await mkProject();
    await db.project.update({ where: { id: PPEND }, data: { intakeStatus: "pending_dispatch" } });

    /* ======================= 1. 专业模式页的判定 ======================= */
    console.log("— 1. resolveProModeZh");
    const tokenOf = async (u: string) => createSession({ sub: u, email: email(u), role: "user" });
    const [tOwner, tPadmin, tOut] = [`qy_session=${await tokenOf(OWNER)}`, `qy_session=${await tokenOf(PADMIN)}`, `qy_session=${await tokenOf(OUTSIDER)}`];
    v2Off();
    ok((await resolveProModeZhForCookies(P, tOwner)) === false, "开关没设：false（负责人看自己的招投标项目也是——说明没读库就返回了）");
    const serverSrc = readFileSync("src/lib/bid-page-v2/zh-copy/server.ts", "utf8");
    const fnPage = serverSrc.slice(serverSrc.indexOf("export async function resolveProModeZh("));
    const fnSess = serverSrc.slice(serverSrc.indexOf("export async function resolveProModeZhForCookies"), serverSrc.indexOf("export async function resolveProModeZh("));
    ok(fnPage.indexOf("if (!isBidPageV2EnvOn()) return false;") > 0 && fnPage.indexOf("if (!isBidPageV2EnvOn()) return false;") < fnPage.indexOf("cookies()") && fnSess.indexOf("if (!isBidPageV2EnvOn()) return false;") > 0 && fnSess.indexOf("if (!isBidPageV2EnvOn()) return false;") < fnSess.indexOf("requireProjectReadAccess"), "源码：先看总开关，没开不读 cookie、不碰库");
    v2On(ORG);
    ok((await resolveProModeZhForCookies(P, tOwner)) === true && (await resolveProModeZhForCookies(P, tPadmin)) === true, "开关开、组织在名单里、招投标项目、看的人能读这个项目（负责人 / 项目管理员）：true");
    ok((await resolveProModeZhForCookies(PNT, tOwner)) === false && (await resolveProModeZhForCookies(`nope_${stamp}`, tOwner)) === false, "不是招投标项目 / 没有这个项目：false");
    ok((await resolveProModeZhForCookies(P, tOut)) === false && (await resolveProModeZhForCookies(P, null)) === false && (await resolveProModeZhForCookies(P, "qy_session=not-a-token")) === false && (await resolveProModeZhForCookies(P, "other=1")) === false, "别的组织的人、没登录、坏令牌：false（页面语言不透露项目在不在、属于哪个组织）");
    ok((await resolveProModeZhForCookies(PPEND, tPadmin)) === false, "还没分派的项目（项目接口对非超管当不存在）：false");
    v2On();
    ok((await resolveProModeZhForCookies(PB, tOut)) === true && (await resolveProModeZhForCookies(PB, tOwner)) === false, "名单为空 = 所有组织：别的组织的人看自己组织的招投标项目是 true；看不了的人照样 false");
    const pageSrc = readFileSync("src/app/(main)/projects/[id]/quote-engine/[quoteId]/page.tsx", "utf8");
    ok(/const zh = await resolveProModeZh\(id\);/.test(pageSrc) && /return zh \? <PricingControlCenter projectId=\{id\} quoteId=\{quoteId\} zh \/> : <PricingControlCenter projectId=\{id\} quoteId=\{quoteId\} \/>;/.test(pageSrc), "page.tsx：判定后传 zh；不是中文模式时渲染与改动前同一个元素（不带 zh）");

    /* ======================= 2. 新页面新建的模板说明 ======================= */
    console.log("— 2. 模板说明");
    v2On(ORG);
    const linesOf = (quoteId: string) => db.quoteCostLine.findMany({ where: { quoteId }, orderBy: { sortOrder: "asc" } });
    const created = await createLineQuote({ projectId: P, orgId: ORG, userId: OWNER, businessType: "SUPPLY_INSTALL" });
    const zhLines = await linesOf(created.id);
    const legacyRes = await asRes(await createRoute.POST(await mkReq(`/api/projects/${P}/quote-engine`, OWNER, { method: "POST", body: { quoteType: "PROJECT_SUPPLY_INSTALL" } }), p1(P)));
    const legacyId = String((legacyRes.body.quote as { id?: string } | undefined)?.id ?? legacyRes.body.id ?? "");
    const enLines = legacyId ? await linesOf(legacyId) : [];
    const tpl = templateSupplyInstallLines();
    ok(legacyRes.status === 201 && enLines.length === tpl.length && enLines.every((l, i) => l.description === tpl[i].description), "开关开着时改版前的新建入口：说明与模板原文逐项相同（不变）", { status: legacyRes.status, n: enLines.length });
    ok(zhLines.length === enLines.length && zhLines.some((l) => l.description === "海运费") && zhLines.some((l) => l.description === "报关费") && zhLines.every((l) => englishLeftover(l.description) === null), "新页面新建：说明是中文（海运费、报关费），没有英文界面词", zhLines.map((l) => l.description));
    const same = (a: (typeof zhLines)[number], b: (typeof zhLines)[number]) =>
      a.category === b.category && a.subcategory === b.subcategory && a.calculationType === b.calculationType && a.calculationBase === b.calculationBase && a.unit === b.unit && a.sourceCurrency === b.sourceCurrency && String(a.rate) === String(b.rate) && String(a.duration) === String(b.duration) && a.included === b.included && a.sortOrder === b.sortOrder;
    ok(zhLines.every((l, i) => same(l, enLines[i])), "两份逐项只差说明：类别、分节、计算方式、基数、单位、币种、比例、周期、纳入、顺序都相同");
    const zhQuote = await db.projectQuote.findUnique({ where: { id: created.id }, select: { title: true } });
    const enQuote = legacyId ? await db.projectQuote.findUnique({ where: { id: legacyId }, select: { title: true } }) : null;
    ok(zhQuote?.title === "PROJECT_SUPPLY_INSTALL v1" && enQuote?.title === "PROJECT_SUPPLY_INSTALL v1", "没填名称时标题两边都照旧（标题会在没有客户行时进给客户的英文报价单，不写中文）", [zhQuote?.title, enQuote?.title]);
    const so = await createLineQuote({ projectId: P, orgId: ORG, userId: OWNER, businessType: "STANDING_OFFER" });
    ok((await linesOf(so.id)).map((l) => l.description).join("|") === "资金使用（售价的百分比）|管理费（售价的百分比）", "新页面新建长期供货协议：两行说明写中文");

    /* ======================= 3. 专业模式接口的报错 ======================= */
    console.log("— 3. 报错");
    const draft = await createEngineQuote({ projectId: P, orgId: ORG, userId: OWNER, quoteType: "PROJECT_SUPPLY_INSTALL" });
    const award = async () => asRes(await awardRoute.POST(await mkReq(`/api/projects/${P}/quote-engine/${draft.id}/award`, OWNER, { method: "POST", body: { mode: "with_budget" } }), q2(P, draft.id)));
    const toApproved = async () => asRes(await statusRoute.POST(await mkReq(`/api/projects/${P}/quote-engine/${draft.id}/status`, OWNER, { method: "POST", body: { to: "approved" } }), q2(P, draft.id)));
    const select = async () => asRes(await selectRoute.POST(await mkReq(`/api/projects/${P}/quote-engine/${draft.id}/select-bid`, OWNER, { method: "POST", body: {} }), q2(P, draft.id)));
    v2Off();
    const [aOff, tOff, sOff] = [await award(), await toApproved(), await select()];
    ok(aOff.status === 409 && aOff.body.error === "只有 approved 报价可以 award" && aOff.body.code === "NOT_APPROVED", "开关关：标记中标的报错与改动前逐字相同", aOff.body);
    ok(tOff.status === 409 && tOff.body.error === "不允许 draft → approved", "开关关：状态改不了的报错照旧", tOff.body);
    ok(sOff.status === 409 && sOff.body.error === "只有 approved/awarded 的报价可以成为我方报价（当前 draft）", "开关关：选为我方报价的报错照旧", sOff.body);
    v2On("someone-else");
    const aOther = await award();
    ok(aOther.text === aOff.text, "开关开、组织不在名单里：与关着逐字相同");
    v2On(ORG);
    const [aOn, tOn, sOn] = [await award(), await toApproved(), await select()];
    ok(aOn.status === 409 && aOn.body.error === "只有已批准的报价才能标记中标" && aOn.body.code === "NOT_APPROVED", "开关开：标记中标的报错写中文（状态码、错误码不变）", aOn.body);
    ok(tOn.body.error === "不能从「草稿」改成「已批准」" && sOn.body.error === "只有已批准或已中标的报价才能选为我方报价（现在是「草稿」）", "开关开：状态与我方报价的报错写中文", [tOn.body.error, sOn.body.error]);
    ok([aOn, tOn, sOn].every((r) => englishLeftover(String(r.body.error)) === null), "这几句没有英文界面词");
    // 冻结的报价再保存
    const frozen = await createEngineQuote({ projectId: P, orgId: ORG, userId: OWNER, quoteType: "SUPPLY_ONLY" });
    await transitionQuote({ quoteId: frozen.id, projectId: P, userId: OWNER, orgId: ORG, to: "cancelled" });
    const put = async () => asRes(await quoteRoute.PUT(await mkReq(`/api/projects/${P}/quote-engine/${frozen.id}`, OWNER, { method: "PUT", body: { header: { name: "x" } } }), q2(P, frozen.id)));
    const putOn = await put();
    v2Off();
    const putOff = await put();
    ok(putOff.body.error === "状态 cancelled 的报价内容已冻结，请创建修订版本" && putOn.body.error === "这份报价已是「已作废」，内容不能再改；要改请先另起新版", "冻结的报价保存：关着照旧，开着写中文", [putOff.body.error, putOn.body.error]);
    // 只给程序看的参数错误不变
    v2On(ORG);
    const bad = await asRes(await statusRoute.POST(await mkReq(`/api/projects/${P}/quote-engine/${draft.id}/status`, OWNER, { method: "POST", body: { to: "nope" } }), q2(P, draft.id)));
    ok(bad.status === 400 && bad.body.error === "无效状态", "参数错误（无效状态）开着也照旧");

    /* ======================= 4. 确定性分析 ======================= */
    console.log("— 4. 分析");
    const demo = await createEngineQuote({ projectId: P, orgId: ORG, userId: OWNER, quoteType: "PROJECT_SUPPLY_INSTALL", demo: "A" });
    const analyze = async () => asRes(await analyzeRoute.GET(await mkReq(`/api/projects/${P}/quote-engine/${demo.id}/analyze`, OWNER), q2(P, demo.id)));
    const anOn = await analyze();
    v2Off();
    const anOff = await analyze();
    type An = { summary: string[]; recommendations: string[]; missingCostItems: string[]; marginRisk: { note: string; level: string; grossMarginPct: number } };
    const on = anOn.body.analysis as An, off = anOff.body.analysis as An;
    ok(!!off && off.summary.some((s) => s.startsWith("Gross margin ")) && off.marginRisk.note.startsWith("margin "), "开关关：分析照旧英文", off?.summary);
    ok(!!on && [...on.summary, ...on.recommendations, ...on.missingCostItems, on.marginRisk.note].every((s) => englishLeftover(s) === null) && on.summary.some((s) => s.includes("毛利率")), "开关开：分析的每一句写中文", on?.summary);
    ok(!!on && !!off && on.marginRisk.level === off.marginRisk.level && on.marginRisk.grossMarginPct === off.marginRisk.grossMarginPct && on.summary.length === off.summary.length && on.recommendations.length === off.recommendations.length, "开与关只差写法：等级、数字、条数相同");
    // 「由内部成本生成草稿」的说明
    const customerQuoteRoute = await import("@/app/api/projects/[id]/quote-engine/[quoteId]/customer-quote/route");
    const draftNote = async () => asRes(await customerQuoteRoute.POST(await mkReq(`/api/projects/${P}/quote-engine/${demo.id}/customer-quote`, OWNER, { method: "POST", body: { action: "draft" } }), q2(P, demo.id)));
    const dnOff = await draftNote();
    v2On(ORG);
    const dnOn = await draftNote();
    v2Off();
    const noteOf = (r: Res) => String((r.body.draft as { note?: string } | undefined)?.note);
    ok(dnOff.status === 200 && noteOf(dnOff) === "建议行仅供参考：确认后才会成为正式客户报价行（Commission / Profit / 供应商成本已按比例摊入，绝不单列）" && dnOn.status === 200 && noteOf(dnOn).startsWith("建议行仅供参考") && englishLeftover(noteOf(dnOn)) === null && JSON.stringify((dnOn.body.draft as { lines?: unknown }).lines) === JSON.stringify((dnOff.body.draft as { lines?: unknown }).lines), "生成草稿：关着时说明与改动前逐字相同，开着时写中文；建议行两边相同", [noteOf(dnOff), noteOf(dnOn)]);
    // 财务控制没开时「标记中标并建项目预算」
    const demo2 = await createEngineQuote({ projectId: P, orgId: ORG, userId: OWNER, quoteType: "PROJECT_SUPPLY_INSTALL", demo: "A" });
    await transitionQuote({ quoteId: demo2.id, projectId: P, userId: OWNER, orgId: ORG, to: "review" });
    await transitionQuote({ quoteId: demo2.id, projectId: P, userId: OWNER, orgId: ORG, to: "approved" });
    const awardBudget = async () => asRes(await awardRoute.POST(await mkReq(`/api/projects/${P}/quote-engine/${demo2.id}/award`, OWNER, { method: "POST", body: { mode: "with_budget" } }), q2(P, demo2.id)));
    const abOff = await awardBudget();
    v2On(ORG);
    const abOn = await awardBudget();
    v2Off();
    ok(abOff.status === 409 && String(abOff.body.error).startsWith("BUDGET_NOT_CREATED：TENDER_FINANCIAL_CONTROL_ENABLED 未开启") && abOn.status === 409 && abOn.body.code === abOff.body.code && abOn.body.error === "财务控制没有打开，建不了项目预算；报价仍是「已批准」（不建预算请点「只标记中标」）", "财务控制没开时标记中标并建预算：关着时报错照旧，开着时写中文（错误码相同）", [abOff.body.error, abOn.body.error]);

    /* ======================= 5. 项目页「下一步」卡与询价入口 ======================= */
    console.log("— 5. 「下一步」卡与询价入口");
    await db.emailProvider.create({ data: { userId: OWNER, type: "gmail", accessToken: "fixture", accountEmail: MAILBOX, grantedScopes: "gmail.compose gmail.readonly" } });
    await db.organization.update({ where: { id: ORG }, data: { settingsJson: { timezone: "America/Toronto", tenderRfq: { fromName: "Fixture Purchasing", fromEmail: MAILBOX, mailboxEmail: MAILBOX } } } });
    const PN = await mkProject();
    await db.projectDocument.create({ data: { projectId: PN, title: "Tender.pdf", url: "fixture://tender.pdf", fileType: "pdf", parseStatus: "done" } as never });
    const run = await db.tenderAnalysisRun.create({ data: { orgId: ORG, projectId: PN, status: "APPROVED", approvedById: OWNER, approvedAt: new Date(), idempotencyKey: `bp8-${stamp}-run`, sourceHashFingerprint: "fixture", createdById: OWNER, summaryJson: { criticalFacts: { buyer: { status: "KNOWN", factId: "f1" } } } } });
    await db.tenderExtractedRequirement.create({ data: { projectId: PN, analysisRunId: run.id, requirementCode: "R-001", category: "product", originalRequirement: "Fixture requirement", chineseTranslation: "示例要求", mandatory: true, reviewStatus: "CONFIRMED" } });
    await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: PN, goDecision: "NO_GO", goDecidedAt: new Date("2026-11-10T17:00:00Z"), goDecisionById: OWNER } as never });
    const nextStep = async () => asRes(await nextStepRoute.GET(await mkReq(`/api/projects/${PN}/next-step`, OWNER), p1(PN)));
    const project = await db.project.findUniqueOrThrow({ where: { id: PN } });
    v2Off();
    const nsOff = await nextStep();
    const direct = await loadWebNextStep({ project: { ...project, orgId: ORG } as never, userId: OWNER, canManage: true });
    ok(nsOff.status === 200 && JSON.stringify(nsOff.body.view) === JSON.stringify(JSON.parse(JSON.stringify(direct))) && nsOff.text.includes("问供应商要价") && nsOff.text.includes("No-Go"), "开关关：「下一步」卡与直接组装的逐字相同（写「问供应商要价」与「No-Go」）", nsOff.body.view);
    v2On(ORG);
    const nsOn = await nextStep();
    const viewOn = nsOn.body.view as { rule: string; reasonsZh: string[] };
    ok(nsOn.status === 200 && viewOn.rule === (nsOff.body.view as { rule: string }).rule && !nsOn.text.includes("问供应商要价") && nsOn.text.includes("起草询价") && !nsOn.text.includes("No-Go") && nsOn.text.includes("投标决定是不投（2026年11月10日定的）"), "开关开：「下一步」卡写「起草询价」、不投提醒不写「No-Go」，规则不变", viewOn);
    const entry = async (u = OWNER) => asRes(await entryRoute.GET(await mkReq(`/api/projects/${PN}/tender-rfq/entry`, u), p1(PN)));
    const enOn = await entry();
    const stOn = enOn.body.state as { warnings: string[] };
    ok(enOn.status === 200 && stOn.warnings.includes("投标决定是不投（2026年11月10日定的）：照常可以询价，请确认是否还要起草询价") && !enOn.text.includes("No-Go") && !JSON.stringify(stOn.warnings).includes("问供应商要价") && enOn.body.decisionNoGoZh === "投标决定是不投（2026年11月10日定的）：照常可以询价，请确认是否还要起草询价", "开关开：询价入口的提醒与 decisionNoGoZh 都写「不投」「起草询价」、没有「No-Go」", stOn.warnings);
    v2Off();
    const enOff = await entry();
    const directEntry = await loadRfqWebEntry({ projectId: PN, orgId: ORG, userId: OWNER });
    ok(enOff.status === 200 && JSON.stringify((enOff.body.state as { warnings: string[] }).warnings) === JSON.stringify(directEntry.available ? directEntry.state.warnings : null) && enOff.text.includes("（No-Go，"), "开关关：询价入口的提醒与直接读的逐字相同（照旧写 No-Go）", (enOff.body.state as { warnings: string[] }).warnings);

    /* ======================= 6. 撞锁的出路 ======================= */
    console.log("— 6. 撞锁出路");
    const sup = await db.supplier.create({ data: { orgId: ORG, name: `合成供应商-${stamp}`, contactEmail: `s-${stamp}@fixture.test`, status: "active", createdById: OWNER } });
    const round = await db.projectInquiry.create({ data: { projectId: PN, roundNumber: 1, title: "第 1 轮", scope: "fixture", status: "in_progress", createdById: OWNER } });
    await db.inquiryItem.create({ data: { inquiryId: round.id, supplierId: sup.id, status: "sent", sentAt: new Date(Date.now() - DAY), createdById: OWNER } });
    const post = async (u: string) => asRes(await roundsRoute.POST(await mkReq(`/api/projects/${PN}/tender-rfq/rounds`, u, { method: "POST", body: { supplierIds: [sup.id] } }), p1(PN)));
    type UM = { message: string; action: { label: string; href: string } | null };
    const offPad = await post(PADMIN);
    v2On(ORG);
    const onPad = await post(PADMIN), onOwner = await post(OWNER);
    const um = (r: Res) => r.body.userMessage as UM;
    ok(offPad.body.errorCode === "ROUND_LOCKED" && um(offPad).action?.href === "#rfq-rounds", "开关关：撞锁出路照旧带「查看询价轮次」链接", um(offPad));
    ok(onPad.body.errorCode === "ROUND_LOCKED" && um(onPad).action === null && um(onPad).message === um(offPad).message, "开关开、看不到金额的人（项目管理员、没有财务查看权）：那句照写、不带链接", um(onPad));
    ok(onOwner.body.errorCode === "ROUND_LOCKED" && um(onOwner).action?.href === "#rfq-rounds", "开关开、看得到金额的人（项目负责人）：照旧带链接", um(onOwner));

    /* ======================= 7. 汇总接口：有没有旧报价单 ======================= */
    console.log("— 7. 旧版报价单");
    const access = { canManage: true, quoteAvailable: true, canViewAmounts: true, canDraftRfq: true };
    const proj = await db.project.findUniqueOrThrow({ where: { id: P } });
    const noLegacy = await loadBidPageView({ project: { ...proj, orgId: ORG } as never, userId: OWNER, access });
    ok(!("hasLegacyQuotes" in noLegacy.viewer), "没有旧报价单：viewer 不带 hasLegacyQuotes（形状与改动前相同）", noLegacy.viewer);
    await db.projectQuote.create({ data: { projectId: P, orgId: null, quoteType: "CUSTOM", createdById: OWNER, title: "合成旧版报价单" } as never });
    const withLegacy = await loadBidPageView({ project: { ...proj, orgId: ORG } as never, userId: OWNER, access });
    const hidden = await loadBidPageView({ project: { ...proj, orgId: ORG } as never, userId: OWNER, access: { ...access, canViewAmounts: false } });
    ok(withLegacy.viewer.hasLegacyQuotes === true && !("hasLegacyQuotes" in hidden.viewer), "有旧报价单：看得到金额的人 viewer.hasLegacyQuotes 为真；看不到金额的人不带", [withLegacy.viewer, hidden.viewer]);
  } finally {
    for (const k of ENV_KEYS) delete process.env[k];
    await db.auditLog.deleteMany({ where: { OR: [{ orgId: { in: ORGS } }, { userId: { in: USERS } }, { projectId: { in: projectIds } }] } }).catch(() => undefined);
    await db.pendingAction.deleteMany({ where: { OR: [{ orgId: { in: ORGS } }, { projectId: { in: projectIds } }] } }).catch(() => undefined);
    await db.notification.deleteMany({ where: { OR: [{ orgId: { in: ORGS } }, { userId: { in: USERS } }] } }).catch(() => undefined);
    await db.inquiryItem.deleteMany({ where: { inquiry: { projectId: { in: projectIds } } } }).catch(() => undefined);
    await db.projectInquiry.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectEvent.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectQuote.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.tenderExtractedRequirement.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.tenderAnalysisRun.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectDocument.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.bidIntelligenceRoom.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.supplier.deleteMany({ where: { orgId: { in: ORGS } } }).catch(() => undefined);
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => undefined);
    await db.emailProvider.deleteMany({ where: { userId: { in: USERS } } }).catch(() => undefined);
    await db.principalRoleBinding.deleteMany({ where: { orgId: { in: ORGS } } }).catch(() => undefined);
    await db.roleProfile.deleteMany({ where: { orgId: { in: ORGS } } }).catch(() => undefined);
    await db.organizationMember.deleteMany({ where: { orgId: { in: ORGS } } }).catch(() => undefined);
    await db.organization.deleteMany({ where: { id: { in: ORGS } } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: USERS } } }).catch(() => undefined);
    await db.$disconnect();
  }

  console.log(`\n${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
