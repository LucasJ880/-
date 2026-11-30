/**
 * TREE-5 树干结论与页面：真实 DB（隔离库），搜索 / 模型 / 网络是假的，读页层是 TREE-1 的真实实现 + 假网络。
 * 重查树经处理器跑完（沿用的支不再请求、核对合起来、树干写全）、在查时复用、停止只动调研 Job、剔除跨树、
 * 停在中途的重查树整组退回上一次（核对时被停不混新旧、停下后页面上那条能剔除）、剔除按内容指纹跨树（组名换了仍剔除）、
 * 批准分析后自动起一次（开关关不起、出错不影响批准）、读取接口的新字段、守卫与 404。
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/web-reader/__tests__/tree5-research-trunk-view-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不发任何外部请求、不调真实模型。
 */

import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 TREE-5 树干与页面 DB（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "TREE-5 research trunk view DB test" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : "");
  }
}

const A = "https://www.example-city.ca/awards/2023-bins";
const S1 = "https://procurement.example-region.ca/awards/bins-2024";
const R1 = "https://bids.example-county.gov/award-results/containers";
const PAGES: Record<string, { html: string; facts: Array<{ factType: string; value: string; excerpt: string; group?: string }> }> = {
  [A]: {
    html: "<html><body><p>The City of Example awarded contract RFT-2023-044 to Acme Bins Ltd. Total value: $230,000.00 for 10,000 waste bins.</p></body></html>",
    facts: [
      { factType: "winner", value: "Acme Bins Ltd", excerpt: "awarded contract RFT-2023-044 to Acme Bins Ltd." },
      { factType: "award_amount", value: "$230,000.00", excerpt: "Total value: $230,000.00 for 10,000 waste bins." },
    ],
  },
  [S1]: {
    html: "<html><body><p>Region of Example: 8,000 waste bins awarded for $200,000 in 2024.</p></body></html>",
    facts: [
      { factType: "quantity", value: "8,000", excerpt: "Region of Example: 8,000 waste bins awarded for $200,000 in 2024.", group: "s1" },
      { factType: "award_amount", value: "$200,000", excerpt: "Region of Example: 8,000 waste bins awarded for $200,000 in 2024.", group: "s1" },
      { factType: "award_year", value: "2024", excerpt: "Region of Example: 8,000 waste bins awarded for $200,000 in 2024.", group: "s1" },
    ],
  },
  [R1]: {
    html: "<html><body><p>County award: 12,500 refuse containers, $262,500 (2022).</p><p>Second award: 4,000 carts, $96,000 (2021).</p></body></html>",
    facts: [
      { factType: "quantity", value: "12,500", excerpt: "County award: 12,500 refuse containers, $262,500 (2022).", group: "r1" },
      { factType: "award_amount", value: "$262,500", excerpt: "County award: 12,500 refuse containers, $262,500 (2022).", group: "r1" },
      { factType: "quantity", value: "4,000", excerpt: "Second award: 4,000 carts, $96,000 (2021).", group: "r2" },
      { factType: "award_amount", value: "$96,000", excerpt: "Second award: 4,000 carts, $96,000 (2021).", group: "r2" },
    ],
  },
};

/*
 * 政府域名（.gov，官方来源）的一组夹具：每条都写了口径，重读与 AI 核对都通过 → 已核实、能出区间（验收合成数
 * 23.00 / 25.00 / 21.00 → 21.00–25.00，中位 23.00）。往期同标一页上另有一笔 Delta（换组名时用）。
 */
const GA = "https://purchasing.example-city.gov/awards/2023-bins";
const GS = "https://procurement.example-region.gov/awards/bins-2024";
const GR = "https://bids.example-county.gov/award-results/containers";
const GB = "https://purchasing.example-town.gov/awards/2024-bins";
const GA_ACME = "The City of Example awarded contract RFT-2023-044 to Acme Bins Ltd. Total value: $230,000.00 for 10,000 waste bins, delivery included.";
const GA_DELTA = "The City also awarded a second contract to Delta Bins Inc. for recycling bins.";
const gaFacts = (acmeGroup: string, withDelta: boolean) => [
  { factType: "winner", value: "Acme Bins Ltd", excerpt: GA_ACME, group: acmeGroup },
  { factType: "award_amount", value: "$230,000.00", excerpt: GA_ACME, group: acmeGroup },
  { factType: "quantity", value: "10,000", excerpt: GA_ACME, group: acmeGroup },
  { factType: "scope_basis", value: "freight", excerpt: GA_ACME, group: acmeGroup },
  // 一页一轮最多收 5 条事实（MAX_FACTS_PER_TURN）：Delta 只写中标方
  ...(withDelta ? [{ factType: "winner", value: "Delta Bins Inc", excerpt: GA_DELTA, group: "a1" }] : []),
];
const GS_TEXT = "Region of Example: 8,000 waste bins awarded for $200,000 in 2024, delivery included.";
const GR_TEXT = "County award: 12,500 refuse containers, $262,500 (2022), delivery included.";
const GB_TEXT = "The Town of Example awarded Beta Containers Inc. $100,000.00 for 4,000 waste bins, delivery included.";
const GOV_PAGES: Record<string, { html: string; facts: Array<{ factType: string; value: string; excerpt: string; group?: string }> }> = {
  [GA]: { html: `<html><body><p>${GA_ACME}</p><p>${GA_DELTA}</p></body></html>`, facts: gaFacts("a1", false) },
  [GS]: {
    html: `<html><body><p>${GS_TEXT}</p></body></html>`,
    facts: [
      { factType: "quantity", value: "8,000", excerpt: GS_TEXT, group: "s1" },
      { factType: "award_amount", value: "$200,000", excerpt: GS_TEXT, group: "s1" },
      { factType: "award_year", value: "2024", excerpt: GS_TEXT, group: "s1" },
      { factType: "scope_basis", value: "freight", excerpt: GS_TEXT, group: "s1" },
    ],
  },
  [GR]: {
    html: `<html><body><p>${GR_TEXT}</p></body></html>`,
    facts: [
      { factType: "quantity", value: "12,500", excerpt: GR_TEXT, group: "r1" },
      { factType: "award_amount", value: "$262,500", excerpt: GR_TEXT, group: "r1" },
      { factType: "scope_basis", value: "freight", excerpt: GR_TEXT, group: "r1" },
    ],
  },
  [GB]: {
    html: `<html><body><p>${GB_TEXT}</p></body></html>`,
    facts: [
      { factType: "winner", value: "Beta Containers Inc", excerpt: GB_TEXT, group: "b1" },
      { factType: "award_amount", value: "$100,000.00", excerpt: GB_TEXT, group: "b1" },
      { factType: "quantity", value: "4,000", excerpt: GB_TEXT, group: "b1" },
      { factType: "scope_basis", value: "freight", excerpt: GB_TEXT, group: "b1" },
    ],
  },
};
/** 用哪一组夹具：null = 上面那组（非官方站、没写口径）；acme / beta = 政府域名、往期同标查到 Acme / Beta；regroup = 同一页上 Acme 换了组名、旧组名给了 Delta */
type GovMode = null | "acme" | "beta" | "regroup";
let govMode: GovMode = null;
function factsFor(url: string) {
  if (govMode === "regroup" && url === GA) return gaFacts("lot-1", true);
  return (govMode ? GOV_PAGES[url]?.facts : undefined) ?? PAGES[url]?.facts ?? null;
}
function searchHit(q: string): string | null {
  if (govMode) return q.startsWith("prior") ? (govMode === "beta" ? GB : GA) : q.startsWith("relaxed") ? GR : q.startsWith("similar") ? GS : null;
  return q.startsWith("prior") ? A : q.startsWith("relaxed") ? R1 : q.startsWith("similar") ? S1 : null;
}

function branchTag(systemPrompt: string): string {
  if (systemPrompt.includes("同一个采购方")) return "prior";
  if (systemPrompt.includes("放宽")) return "relaxed";
  if (systemPrompt.includes("往期同标没查到")) return "full";
  return "similar";
}

type View = {
  job: { id: string; status: string; createdAt: string; finishedAt: string | null; open: boolean; rerun: { baseJobId: string; branchKey: string } | null } | null;
  clauses: unknown;
  verify: {
    state: string;
    total?: number;
    verifiedCount?: number;
    records: Array<{ recordId: string; branchKey: string; winner: string | null; unitPrice: string | null; excluded: boolean; status: string; reasonsZh: string[]; exclusion: { byZh: string | null; reasonZh: string | null } | null }>;
  } | null;
  branches: Array<{ key: string; labelZh: string; status: string; statusZh: string; inherited: boolean; recordIds: string[]; rerunnable: boolean; usage: { searches: number; reads: number; modelCalls: number } }>;
  summary: { headlineZh: string; ranges: unknown[]; rangesZh: string[]; verifiedCount: number; total: number; pendingReverse: string[]; unchasedLeads: unknown[]; usage: { searches: number; reads: number; modelCalls: number } } | null;
};

async function main() {
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedWorkforceFixture, cleanupWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const { processWorkforceJobSlice } = await import("@/lib/workforce-runtime/processor");
  const { WORKFORCE_ACTIVE_STATUSES } = await import("@/lib/workforce-runtime/constants");
  const { createResearchReadSessionWithDeps } = await import("@/lib/web-reader/read-page");
  const { loadResearchJobRow, loadOrgSettingsJson, loadTreeHistory, writeWebReadAudit } = await import("@/lib/web-reader/db-deps");
  const { readPublicPage } = await import("@/lib/web-reader");
  const { makeWorld, html, status } = await import("@/lib/web-reader/__tests__/fake-world");
  const { __setResearchTreeDepsForTest } = await import("@/lib/tender-research-tree/deps");
  const { maybeAutoStartResearchTree } = await import("@/lib/tender-research-tree/auto-start");
  const { BRANCH_ROW_KEYS } = await import("@/lib/tender-research-tree/trunk-view");
  const { RERUN_STEPS } = await import("@/lib/tender-research-tree/graph");
  const route = await import("@/app/api/projects/[id]/research-tree/route");
  const approveRoute = await import("@/app/api/projects/[id]/tender-analysis/runs/[runId]/approve/route");

  console.log("TREE-5 research trunk view — isolated DB");
  const fx = await seedWorkforceFixture("tv");
  const ORG = fx.orgId;
  const WRITER = await db.user.findUniqueOrThrow({ where: { id: fx.approverUserId } }); // org_admin
  const READER = await db.user.findUniqueOrThrow({ where: { id: fx.ownerUserId } }); // 组织成员 + 项目成员（只读）
  const OUTSIDER = await db.user.create({ data: { email: `outsider-${fx.tag}@example.test`, name: "Outsider", passwordHash: "x", role: "user" } });
  await db.user.update({ where: { id: WRITER.id }, data: { name: "王经理" } });
  process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = `${process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST},${WRITER.id}`;
  const on = () => {
    process.env.TENDER_RESEARCH_TREE_ENABLED = "1";
    process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = ORG;
  };
  const off = () => {
    delete process.env.TENDER_RESEARCH_TREE_ENABLED;
  };
  on();
  process.env.TENDER_EXTERNAL_INTEL_ENABLED = "1";
  process.env.TAVILY_API_KEY = "test-key-not-real";
  // 批准接口的另外两个钩子关着（本测试只看调研树）
  delete process.env.TENDER_AUTO_SUPPLIER_RUN_ENABLED;
  delete process.env.TENDER_RFQ_AUTO_DRAFT_ENABLED;

  const world = makeWorld();
  for (const [u, p] of Object.entries({ ...PAGES, ...GOV_PAGES })) world.handlers.set(u, () => html(p.html));
  const searches: string[] = [];
  const modelTags: string[] = [];
  const openDataQueries: string[] = [];
  let verifyCalls = 0;
  /** 下一次核对员调用时停止的那一棵 */
  let stopAtVerify: { projectId: string; jobId: string } | null = null;
  let stopViaRoute: (t: { projectId: string; jobId: string }) => Promise<void> = async () => undefined;
  __setResearchTreeDepsForTest({
    openData: async (q) => {
      openDataQueries.push(q);
      return { ok: true, rows: [], note: null };
    },
    search: async (q) => {
      searches.push(q);
      const url = searchHit(q);
      return url ? { status: "SUCCESS", httpStatus: 200, hits: [{ title: "award", url, snippet: "award" }] } : { status: "EMPTY", httpStatus: 200, hits: [] };
    },
    invokerFor: () => async (req) => {
      const tag = branchTag(req.systemPrompt);
      modelTags.push(tag);
      const latest = req.userPrompt.split("【本轮结果】")[1] ?? "";
      let decision: unknown;
      const pageUrl = /读到的网页：(\S+)/.exec(latest)?.[1]?.replace(/（.*$/, "");
      const hit = /^\d+\. (\S+)/m.exec(latest)?.[1];
      const facts = pageUrl ? factsFor(pageUrl) : null;
      if (facts) decision = { facts, next: { action: "finish" } };
      else if (hit) decision = { next: { action: "read", url: hit } };
      else if (latest.includes("这是第一轮") || latest.includes("联邦合同公开数据")) decision = { next: { action: "search", query: `${tag} waste bins contract award` } };
      else decision = { next: { action: "finish" } };
      return { content: JSON.stringify(decision), model: "fake-model", elapsedMs: 1 };
    },
    verifierInvokerFor: () => ({
      choice: { model: "fake-verifier", switched: true, noteZh: null },
      invoker: async (req) => {
        verifyCalls++;
        // 核对员调用时停止（模拟人点「停止」）：这一片之后写不进
        if (stopAtVerify) {
          const id = stopAtVerify;
          stopAtVerify = null;
          await stopViaRoute(id);
        }
        // 项号是 K + 8 位十六进制（verify-prompt.ts）
        const ids = [...req.userPrompt.matchAll(/^\[(K[0-9a-f]{8})\]/gm)].map((m) => m[1]);
        return { content: JSON.stringify({ items: ids.map((id) => ({ id, verdict: "supports" })) }), model: "fake-verifier", elapsedMs: 1 };
      },
    }),
    openReadSession: (input) =>
      createResearchReadSessionWithDeps(input, {
        loadJob: loadResearchJobRow,
        loadOrgSettings: loadOrgSettingsJson,
        loadTreeHistory,
        reader: { net: world.net, clock: world.clock, audit: writeWebReadAudit },
      }),
    readPage: (url, c) => readPublicPage(url, c),
  });

  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(workDomain = "tender") {
    seq += 1;
    const p = await db.project.create({
      data: { name: `Fixture Bins ${fx.tag}-${seq}`, orgId: ORG, ownerId: WRITER.id, workDomain, intakeStatus: "dispatched", estimatedValue: 987654, clientOrganization: "City of Example" },
      select: { id: true },
    });
    projectIds.push(p.id);
    await db.projectMember.create({ data: { projectId: p.id, userId: READER.id, role: "viewer", status: "active" } }).catch(() => undefined);
    await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: p.id, summaryJson: { otherFeature: { keep: true } } } });
    return p.id;
  }
  const cookieFor = async (u: { id: string; email: string; role: string }) => `qy_session=${await createSession({ sub: u.id, email: u.email, role: u.role })}`;
  async function call(method: "GET" | "POST", user: { id: string; email: string; role: string }, projectId: string, body?: unknown) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree`, {
      method,
      headers: { cookie: await cookieFor(user), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = method === "GET" ? await route.GET(req, { params: Promise.resolve({ id: projectId }) }) : await route.POST(req, { params: Promise.resolve({ id: projectId }) });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text);
    } catch {
      /* 非 JSON */
    }
    return { status: res.status, body: json, text };
  }
  const view = async (projectId: string) => (await call("GET", WRITER, projectId)).body as unknown as View;
  stopViaRoute = async (t) => {
    const r = await call("POST", WRITER, t.projectId, { action: "cancel", jobId: t.jobId });
    if (r.status !== 200) throw new Error(`fixture: 停止没有成功 ${r.status}`);
  };
  async function runToEnd(jobId: string, maxSlices = 40) {
    for (let i = 0; i < maxSlices; i++) {
      const row = await db.agentRun.findUniqueOrThrow({ where: { id: jobId }, select: { status: true } });
      if (!(["queued", ...WORKFORCE_ACTIVE_STATUSES] as string[]).includes(row.status)) return row.status;
      await db.agentRun.update({ where: { id: jobId }, data: { nextAttemptAt: new Date(Date.now() - 1_000), leaseExpiresAt: null } });
      await processWorkforceJobSlice(jobId, { executionBudget: { deadlineAt: Date.now() + 240_000, tickBudgetMs: 240_000 } });
    }
    return (await db.agentRun.findUniqueOrThrow({ where: { id: jobId }, select: { status: true } })).status;
  }
  const researchJobs = (projectId: string) =>
    db.agentRun.findMany({
      where: { orgId: ORG, AND: [{ metadata: { path: ["researchTree"], equals: true } }, { metadata: { path: ["researchProjectId"], equals: projectId } }] },
      select: { id: true, status: true, metadata: true },
      orderBy: { createdAt: "asc" },
    });
  const roomTree = async (projectId: string) =>
    ((await db.bidIntelligenceRoom.findUniqueOrThrow({ where: { projectId }, select: { summaryJson: true } })).summaryJson as Record<string, unknown>).researchTree as
      | { jobId: string; branches: Array<{ key: string; status: string }>; usage: { modelCalls: number } }
      | undefined;

  try {
    /* ── 整棵树查完：读取接口的新字段 ── */
    console.log("\n[整棵树查完：每支一行、树干结论、全树用量]");
    const p1 = await mkProject();
    const s1 = await call("POST", WRITER, p1, { action: "start", requestId: "tv-1" });
    const job1 = String(s1.body.jobId);
    ok(s1.status === 200 && (await runToEnd(job1)) === "completed", "整棵树发起并跑完", s1);
    const v1 = await view(p1);
    ok(v1.job?.id === job1 && v1.job.open === false && typeof v1.job.finishedAt === "string" && v1.job.rerun === null, "Job：查完了、有结束时间、不是重查树", v1.job);
    ok(JSON.stringify(v1.branches.map((b) => b.key)) === JSON.stringify(BRANCH_ROW_KEYS), "五支加核对一行一行", v1.branches.map((b) => b.key));
    const row1 = (k: string) => v1.branches.find((b) => b.key === k)!;
    ok(row1("research_clauses").statusZh === "未接通" && row1("research_wave2_full").statusZh === "无需追查" && row1("research_wave2_full").rerunnable === false, "短状态照交接单（条款未接通、第二波甲无需追查且不能重新查）", v1.branches.map((b) => [b.key, b.statusZh, b.rerunnable]));
    ok(/^查到 \d+ 条$/.test(row1("research_similar").statusZh) && row1("research_similar").recordIds.length === 1 && row1("research_verify").rerunnable === false, "第三支查到 1 条，记录号给证据表筛；核对一行不能重新查", row1("research_similar"));
    const total = v1.summary!.usage;
    const sum = v1.branches.reduce((a, b) => ({ s: a.s + b.usage.searches, r: a.r + b.usage.reads, m: a.m + b.usage.modelCalls }), { s: 0, r: 0, m: 0 });
    ok(total.searches === sum.s && total.reads === sum.r && total.modelCalls === sum.m && total.modelCalls === (await roomTree(p1))!.usage.modelCalls, "全树用量 = 各行之和，与树干写进情报室的一致", { total, sum });
    const vv = v1.verify!;
    ok(vv.state === "done" && v1.summary!.headlineZh.startsWith(`${vv.total} 条里 ${vv.verifiedCount} 条已核实`), "顶上的一句话写「N 条里 M 条已核实」", v1.summary!.headlineZh);
    ok(vv.records.length > 0 && vv.records.every((r) => !r.reasonsZh.some((x) => x.includes("没有拿到 AI 对这一条的核对结论"))), "假核对员认得出项号：每条都拿到了 AI 的核对结论（非官方站、没写口径的照规则记单一来源 / 口径不明）", vv.records.map((r) => [r.status, r.reasonsZh]));
    ok(v1.summary!.rangesZh.length === v1.summary!.ranges.length && JSON.stringify(v1.summary!.pendingReverse) === JSON.stringify(["Acme Bins Ltd"]), "区间的说法与区间一一对应；待反查的名字", v1.summary);
    ok(!/https?:\/\/|987654|Fixture Bins/.test(JSON.stringify(v1.summary)), "树干结论里没有网址、估值与项目名", v1.summary);

    /* ── 守卫与开关 ── */
    console.log("\n[守卫与开关关 404]");
    ok((await call("GET", OUTSIDER, p1)).status === 403, "不是项目成员：读取 403");
    for (const body of [{ action: "cancel", jobId: job1 }, { action: "rerun_branch", jobId: job1, branchKey: "research_similar" }]) {
      const ro = await call("POST", READER, p1, body);
      ok(ro.status === 403, `只读的人：${body.action} 403`, ro);
    }
    ok((await call("POST", WRITER, p1, { action: "rerun_branch", jobId: job1, branchKey: "research_verify" })).status === 400, "重新查核对一行：400（只认五支）");
    ok((await call("POST", WRITER, p1, { action: "rerun_branch", branchKey: "research_similar" })).status === 400, "重新查没给是哪一棵：400");
    const ghost = await call("POST", WRITER, p1, { action: "rerun_branch", jobId: "no-such-job", branchKey: "research_similar" });
    ok(ghost.status === 404 && ghost.body.error === "没有这棵调研树", "重新查一棵不存在的树：404「没有这棵调研树」", ghost);
    const pOther = await mkProject();
    const cross = await call("POST", WRITER, pOther, { action: "rerun_branch", jobId: job1, branchKey: "research_similar" });
    ok(cross.status === 404 && (await researchJobs(pOther)).length === 0, "拿别的项目的树来重新查：404，不建 Job", cross);
    const cnone = await call("POST", WRITER, p1, { action: "cancel", jobId: job1 });
    ok(cnone.status === 404 && cnone.body.error === "没有这棵在查的调研", "停止一棵已经查完的树：404「没有这棵在查的调研」", cnone);
    ok((await call("POST", WRITER, p1, { action: "cancel" })).status === 400, "停止没给是哪一棵：400");
    off();
    const offGet = await call("GET", WRITER, p1);
    const offCancel = await call("POST", WRITER, p1, { action: "cancel", jobId: job1 });
    const offRerun = await call("POST", WRITER, p1, { action: "rerun_branch", jobId: job1, branchKey: "research_similar" });
    ok(offGet.status === 404 && offCancel.status === 404 && offRerun.status === 404 && (await researchJobs(p1)).length === 1, "开关关：读取、停止、重新查都 404，不建 Job", [offGet.status, offCancel.status, offRerun.status]);
    ok((await call("POST", OUTSIDER, p1, { action: "cancel", jobId: job1 })).status === 403, "开关关 + 不是成员：照样先得到守卫的结果");
    for (const [label, setOff] of [
      ["设成 0", () => (process.env.TENDER_RESEARCH_TREE_ENABLED = "0")],
      ["开了但组织不在名单", () => ((process.env.TENDER_RESEARCH_TREE_ENABLED = "1"), (process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = "some-other-org"))],
    ] as const) {
      setOff();
      const codes = [
        (await call("GET", WRITER, p1)).status,
        (await call("POST", WRITER, p1, { action: "cancel", jobId: job1 })).status,
        (await call("POST", WRITER, p1, { action: "rerun_branch", jobId: job1, branchKey: "research_similar" })).status,
      ];
      ok(codes.every((c) => c === 404) && (await researchJobs(p1)).length === 1, `开关关（${label}）：读取、停止、重新查都 404，不建 Job`, codes);
      on();
    }
    on();

    /* ── 重查一支 ── */
    console.log("\n[重查树：只跑这一支与受它影响的步骤，其余沿用]");
    const before = { s: searches.length, o: openDataQueries.length, m: modelTags.length, w: world.log.length, v: verifyCalls };
    const r1 = await call("POST", WRITER, p1, { action: "rerun_branch", jobId: job1, branchKey: "research_similar", requestId: "tv-rerun-1" });
    const job2 = String(r1.body.jobId);
    ok(r1.status === 200 && job2 !== job1 && r1.body.reused === false, "重新查：建出另一条调研 Job", r1);
    const meta2 = (await db.agentRun.findUniqueOrThrow({ where: { id: job2 }, select: { metadata: true } })).metadata as Record<string, unknown>;
    ok(meta2.researchTrigger === "human_rerun" && meta2.researchBaseJobId === job1 && meta2.researchRerunBranch === "research_similar", "元数据：发起方式重新查、沿用的树、重查的支", meta2);
    const steps2 = await db.agentRunStep.findMany({ where: { runId: job2 }, select: { stepKey: true } });
    ok(JSON.stringify(steps2.map((s) => s.stepKey).sort()) === JSON.stringify([...RERUN_STEPS.research_similar].sort()), "计划只有这一支、第二波乙、核对与树干", steps2.map((s) => s.stepKey));
    ok((await runToEnd(job2)) === "completed", "重查树跑完");
    const newTags = new Set(modelTags.slice(before.m));
    ok(!newTags.has("prior") && !newTags.has("full") && openDataQueries.length === before.o, "沿用的支不再请求：往期同标与第二波甲没有模型请求、没有联邦数据查询", [...newTags]);
    ok(searches.slice(before.s).every((q) => q.startsWith("similar") || q.startsWith("relaxed")), "新的搜索只来自重查的支与第二波乙", searches.slice(before.s));
    ok(verifyCalls === before.v + 1, "核对员又核了一次（合起来的记录）");
    const v2 = await view(p1);
    ok(v2.job?.id === job2 && JSON.stringify(v2.job.rerun) === JSON.stringify({ baseJobId: job1, branchKey: "research_similar" }), "读取接口给最新一棵，标明是重查树、沿用哪一棵", v2.job);
    const inh = Object.fromEntries(v2.branches.map((b) => [b.key, b.inherited]));
    ok(inh.research_clauses && inh.research_prior_awards && inh.research_wave2_full && !inh.research_similar && !inh.research_wave2_relaxed && !inh.research_verify, "没重查的支标沿用，重查的不标", inh);
    const priorIds = v1.branches.find((b) => b.key === "research_prior_awards")!.recordIds;
    ok(priorIds.length > 0 && priorIds.every((id) => v2.verify!.records.some((r) => r.recordId === id)) && v2.verify!.total === v1.verify!.total, "核对合起来：沿用的往期同标记录也在核对视图里，条数与上一棵相同", { priorIds, t1: v1.verify!.total, t2: v2.verify!.total });
    ok(priorIds.every((id) => v2.verify!.records.find((r) => r.recordId === id)?.status !== "not_checked"), "沿用的记录在重查树里也核对了（不是「未核对」）", v2.verify!.records.map((r) => [r.recordId, r.status]));
    const meta2b = (await db.agentRun.findUniqueOrThrow({ where: { id: job2 }, select: { metadata: true } })).metadata as Record<string, unknown>;
    ok(typeof meta2b.researchInheritFrom === "string" && String(meta2b.researchInheritFrom).includes(`research_prior_awards=${job1}`), "沿用表写在元数据里（每一步沿用哪一棵）", meta2b.researchInheritFrom);
    const rt2 = await roomTree(p1);
    ok(rt2?.jobId === job2 && rt2.branches.length === 5 && rt2.branches.every((b) => b.status !== "pending"), "树干写全：情报室里是重查树的结论，五支都有", rt2);

    /* ── 剔除跨树 ── */
    console.log("\n[剔除跨重查树]");
    const target = priorIds[0]!;
    const ex = await call("POST", WRITER, p1, { action: "exclude_record", jobId: job2, recordId: target, reason: "不是同一个采购方" });
    ok(ex.status === 200 && ex.body.excluded === true, "在重查树上剔除沿用的那条记录", ex);
    const rEx = (await view(p1)).verify!.records.find((r) => r.recordId === target)!;
    ok(rEx.excluded && rEx.exclusion?.byZh === "王经理" && rEx.exclusion.reasonZh === "不是同一个采购方", "读取时这条标人工剔除，写谁剔的、为什么", rEx);

    /* ── 在查时复用 ── */
    console.log("\n[在查时复用、停止只动调研 Job]");
    const r3 = await call("POST", WRITER, p1, { action: "rerun_branch", jobId: job2, branchKey: "research_wave2_relaxed" });
    const job3 = String(r3.body.jobId);
    ok(r3.status === 200 && r3.body.reused === false, "再重查一支：又一棵重查树（沿用重查树）", r3);
    const again = await call("POST", WRITER, p1, { action: "rerun_branch", jobId: job2, branchKey: "research_similar" });
    const start = await call("POST", WRITER, p1, { action: "start" });
    ok(again.body.jobId === job3 && again.body.reused === true && start.body.jobId === job3 && start.body.reused === true && (await researchJobs(p1)).length === 3, "有在查的树时：再点重新查或开始调研都复用这一棵", { again: again.body, start: start.body });
    const v3 = await view(p1);
    ok(v3.job?.id === job3 && v3.job.open === true && v3.verify!.records.find((r) => r.recordId === target)?.excluded === true, "跨两层沿用：最新一棵里这条仍是人工剔除", v3.verify?.records.find((r) => r.recordId === target));
    const restore = await call("POST", WRITER, p1, { action: "restore_record", jobId: job3, recordId: target });
    ok(restore.status === 200 && (await view(p1)).verify!.records.find((r) => r.recordId === target)?.excluded === false, "在最新一棵上恢复：不再剔除", restore);
    // 同项目另有一条一键分析的 Job（不是调研 Job）
    const { startTenderWorkforceAnalysis } = await import("@/lib/tender-workforce/trigger-service");
    process.env.TENDER_WORKFORCE_ANALYSIS_ENABLED = "1";
    const analysis = await startTenderWorkforceAnalysis({ orgId: ORG, projectId: p1, projectName: "x", userId: WRITER.id, role: "admin" });
    const analysisId = analysis.ok ? analysis.jobId : "";
    const statusOf = async (id: string) => (await db.agentRun.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
    const analysisBefore = await statusOf(analysisId);
    const notAResearchJob = await call("POST", WRITER, p1, { action: "cancel", jobId: analysisId });
    ok(analysis.ok && notAResearchJob.status === 404 && (await statusOf(analysisId)) === analysisBefore, "拿一键分析的 Job 来停止：404，分析不受影响", notAResearchJob);
    const stop = await call("POST", WRITER, p1, { action: "cancel", jobId: job3 });
    ok(stop.status === 200 && stop.body.cancelled === true && (await statusOf(job3)) === "cancelled", "停止在查的调研：这条调研 Job 取消", stop);
    ok((await statusOf(analysisId)) === analysisBefore && (await statusOf(job2)) === "completed" && (await statusOf(job1)) === "completed", "一键分析与之前的两棵树都不变");
    const v4 = await view(p1);
    const relaxed4 = v4.branches.find((b) => b.key === "research_wave2_relaxed");
    const relaxed2 = v2.branches.find((b) => b.key === "research_wave2_relaxed");
    ok(
      v4.job?.id === job3 && v4.job.open === false && relaxed4?.inherited === true && relaxed4.statusZh === relaxed2?.statusZh && v4.branches.find((b) => b.key === "research_prior_awards")?.inherited === true,
      "停下后读取：重查的那一支没做完，退回显示上一次的结果（标沿用），不变成空的",
      v4.branches.map((b) => [b.key, b.statusZh, b.inherited]),
    );
    ok(v4.verify?.state === "done" && v4.verify.records.length === v2.verify!.records.length, "停下后读取：核对也退回上一次的，证据表不丢记录", { v4: v4.verify?.state, n4: v4.verify?.records.length, n2: v2.verify?.records.length });
    if (analysisId) await db.agentRun.update({ where: { id: analysisId }, data: { status: "cancelled" } });

    /* ── 连续重查 6 次、剔除跟着项目走、只能在最新的一棵上重新查 ── */
    console.log("\n[连续重查 6 次：没重查过的支仍沿用最早那一棵；剔除在整个项目里生效]");
    const p6 = await mkProject();
    const k0 = String((await call("POST", WRITER, p6, { action: "start" })).body.jobId);
    await runToEnd(k0);
    const k0View = await view(p6);
    const k0Prior = k0View.branches.find((b) => b.key === "research_prior_awards")!;
    const exId = k0Prior.recordIds[0]!;
    ok((await call("POST", WRITER, p6, { action: "exclude_record", jobId: k0, recordId: exId, reason: "不对" })).status === 200, "在最早那一棵上剔除往期同标的那条");
    let latest = k0;
    for (let i = 0; i < 6; i++) {
      const r = await call("POST", WRITER, p6, { action: "rerun_branch", jobId: latest, branchKey: "research_similar" });
      latest = String(r.body.jobId);
      await runToEnd(latest);
    }
    const v6 = await view(p6);
    const prior6 = v6.branches.find((b) => b.key === "research_prior_awards")!;
    ok(v6.job?.id === latest && prior6.inherited && prior6.statusZh === k0Prior.statusZh && v6.branches.find((b) => b.key === "research_clauses")!.inherited, "第 6 次重查后：条款、往期同标仍沿用最早那一棵的结果（不变成「停下了」）", v6.branches.map((b) => [b.key, b.statusZh, b.inherited]));
    ok(v6.verify!.records.find((r) => r.recordId === exId)?.excluded === true, "第 6 次重查后：最早那一棵上剔除的那条仍是剔除的");
    const stale = await call("POST", WRITER, p6, { action: "rerun_branch", jobId: k0, branchKey: "research_similar" });
    ok(stale.status === 409 && (await researchJobs(p6)).length === 7, "拿旧的一棵来重新查（已经有更新的一棵）：409，不建 Job", stale);
    const fresh = String((await call("POST", WRITER, p6, { action: "start" })).body.jobId);
    await runToEnd(fresh);
    const vFresh = await view(p6);
    ok(vFresh.job?.id === fresh && vFresh.job.rerun === null && vFresh.verify!.records.find((r) => r.recordId === exId)?.excluded === true, "之后再「开始调研」整棵新树：查回同一条，仍是剔除的", vFresh.verify!.records.find((r) => r.recordId === exId));

    console.log("\n[重查往期同标：第二波重新决定；沿用的支不再请求]");
    const p9 = await mkProject();
    const q0 = String((await call("POST", WRITER, p9, { action: "start" })).body.jobId);
    await runToEnd(q0);
    const m9 = modelTags.length;
    const o9 = openDataQueries.length;
    const q1 = String((await call("POST", WRITER, p9, { action: "rerun_branch", jobId: q0, branchKey: "research_prior_awards" })).body.jobId);
    await runToEnd(q1);
    const tags9 = new Set(modelTags.slice(m9));
    ok(tags9.has("prior") && !tags9.has("similar") && openDataQueries.length > o9, "重查往期同标：往期同标重新查（含联邦数据），同类项目沿用、不再请求", [...tags9]);
    const v9 = await view(p9);
    const inh9 = Object.fromEntries(v9.branches.map((b) => [b.key, b.inherited]));
    ok(!inh9.research_prior_awards && !inh9.research_wave2_full && !inh9.research_wave2_relaxed && inh9.research_similar && inh9.research_clauses, "新查的：往期同标、第二波甲乙、核对；沿用的：条款、同类项目", inh9);
    ok(v9.branches.find((b) => b.key === "research_wave2_full")?.statusZh === "无需追查", "第二波甲按新的往期同标重新决定（查到了 → 无需追查）");

    console.log("\n[被剔除的沿用记录不再压住第二波]");
    const p8 = await mkProject();
    const w0 = String((await call("POST", WRITER, p8, { action: "start" })).body.jobId);
    await runToEnd(w0);
    const w0View = await view(p8);
    for (const id of w0View.branches.find((b) => b.key === "research_prior_awards")!.recordIds) await call("POST", WRITER, p8, { action: "exclude_record", jobId: w0, recordId: id });
    const mw = modelTags.length;
    const w1 = String((await call("POST", WRITER, p8, { action: "rerun_branch", jobId: w0, branchKey: "research_wave2_full" })).body.jobId);
    await runToEnd(w1);
    const full8 = (await view(p8)).branches.find((b) => b.key === "research_wave2_full")!;
    ok(full8.statusZh !== "无需追查" && modelTags.slice(mw).includes("full"), "往期同标唯一的记录被剔除后重查第二波甲：不再「无需追查」，真的去查了", { full8: full8.statusZh, tags: modelTags.slice(mw) });

    console.log("\n[上一次被挡的站：重查时不再请求]");
    const p7 = await mkProject();
    world.handlers.set(S1, () => status(403));
    const b0 = String((await call("POST", WRITER, p7, { action: "start" })).body.jobId);
    await runToEnd(b0);
    const b0View = await view(p7);
    const sim7 = b0View.branches.find((b) => b.key === "research_similar")!;
    ok(sim7.blockedZh.some((x) => x.startsWith("procurement.example-region.ca")), "同类项目那一页 403：被挡，写明被挡的站", sim7);
    const host = "procurement.example-region.ca";
    const before7 = world.log.filter((l) => l.url.includes(host)).length;
    const b1 = String((await call("POST", WRITER, p7, { action: "rerun_branch", jobId: b0, branchKey: "research_similar" })).body.jobId);
    await runToEnd(b1);
    ok(world.log.filter((l) => l.url.includes(host)).length === before7, "重查同类项目：上一次被挡的站（含 robots.txt）一个请求都没有再发", world.log.filter((l) => l.url.includes(host)).slice(-3));
    world.handlers.set(S1, () => html(PAGES[S1]!.html));

    /* ── 政府域名：DB 层走到已核实与区间；核对时被停整组退回；停下后页面上那条能剔除 ── */
    console.log("\n[政府域名夹具：DB 层走到「已核实」与区间]");
    govMode = "acme";
    const pG = await mkProject();
    const g0 = String((await call("POST", WRITER, pG, { action: "start" })).body.jobId);
    ok((await runToEnd(g0)) === "completed", "整棵树跑完（政府域名）");
    const vg0 = await view(pG);
    ok(
      vg0.verify!.verifiedCount === 3 && vg0.verify!.records.length === 3 && vg0.verify!.records.every((r) => r.status === "verified") && vg0.verify!.records.some((r) => r.winner === "Acme Bins Ltd"),
      "三条都已核实（官方来源、写了口径、AI 核对支持）",
      vg0.verify!.records.map((r) => [r.winner, r.unitPrice, r.status, r.reasonsZh]),
    );
    ok(
      vg0.summary!.ranges.length === 1 && vg0.summary!.headlineZh.startsWith("3 条里 3 条已核实；单价（美元，含运费）21.00–25.00，中位 23.00（3 笔不同的授标）"),
      "区间与一句话：21.00–25.00，中位 23.00",
      vg0.summary,
    );

    console.log("\n[重查树在核对时被停：计划里的步骤整组退回上一次，不混新旧]");
    govMode = "beta";
    const g1 = String((await call("POST", WRITER, pG, { action: "rerun_branch", jobId: g0, branchKey: "research_prior_awards" })).body.jobId);
    stopAtVerify = { projectId: pG, jobId: g1 };
    const vc1 = verifyCalls;
    ok((await runToEnd(g1)) === "cancelled" && verifyCalls === vc1 + 1 && stopAtVerify === null, "重查往期同标：核对员调用时停止，这棵树是已取消");
    const g1Steps = new Map((await db.agentRunStep.findMany({ where: { runId: g1 }, select: { stepKey: true, status: true, outputJson: true } })).map((x) => [x.stepKey, x]));
    ok(
      g1Steps.get("research_prior_awards")?.status === "completed" && JSON.stringify(g1Steps.get("research_prior_awards")?.outputJson).includes("Beta Containers Inc") && g1Steps.get("research_verify")?.status !== "completed",
      "前提：这一次的往期同标做完了（查到 Beta，单价 25.00），核对没做完",
      [...g1Steps.values()].map((x) => [x.stepKey, x.status]),
    );
    const vg1 = await view(pG);
    ok(vg1.job?.id === g1 && vg1.job.open === false && vg1.verify?.state === "done" && vg1.summary!.headlineZh.startsWith("调研停下了，没有查完；3 条里 3 条已核实"), "读取：停下了，核对是上一次做完的", { job: vg1.job, h: vg1.summary?.headlineZh });
    ok(
      !vg1.verify!.records.some((r) => r.winner === "Beta Containers Inc") && vg1.verify!.records.find((r) => r.winner === "Acme Bins Ltd")?.status === "verified" && vg1.verify!.records.length === 3,
      "页面上没有 Beta，旧的 Acme 照旧已核实（不把这一次的往期同标与上一次的核对混在一起）",
      vg1.verify!.records.map((r) => [r.winner, r.status]),
    );
    ok(JSON.stringify(vg1.summary!.ranges) === JSON.stringify(vg0.summary!.ranges) && JSON.stringify(vg1.summary!.rangesZh) === JSON.stringify(vg0.summary!.rangesZh), "区间是上一次的", { g1: vg1.summary!.rangesZh, g0: vg0.summary!.rangesZh });
    const rowOf = (v: View, k: string) => v.branches.find((b) => b.key === k)!;
    ok(
      ["research_prior_awards", "research_wave2_full", "research_wave2_relaxed", "research_verify"].every((k) => rowOf(vg1, k).inherited && rowOf(vg1, k).statusZh === rowOf(vg0, k).statusZh) &&
        JSON.stringify(rowOf(vg1, "research_prior_awards").recordIds) === JSON.stringify(rowOf(vg0, "research_prior_awards").recordIds),
      "重查的支、第二波与核对都标沿用、显示上一次的短状态与记录",
      vg1.branches.map((b) => [b.key, b.statusZh, b.inherited]),
    );

    console.log("\n[停下的重查树：页面上显示的（上一次的）那条能剔除]");
    const g2 = String((await call("POST", WRITER, pG, { action: "rerun_branch", jobId: g1, branchKey: "research_prior_awards" })).body.jobId);
    ok((await runToEnd(g2)) === "completed", "再重查往期同标：跑完（换到 Beta 那一条）");
    const vg2 = await view(pG);
    const beta2 = vg2.verify!.records.find((r) => r.winner === "Beta Containers Inc");
    ok(beta2?.status === "verified" && !vg2.verify!.records.some((r) => r.winner === "Acme Bins Ltd"), "Beta 已核实，Acme 不在了", vg2.verify!.records.map((r) => [r.winner, r.status]));
    const g3 = String((await call("POST", WRITER, pG, { action: "rerun_branch", jobId: g2, branchKey: "research_prior_awards" })).body.jobId);
    const stop3 = await call("POST", WRITER, pG, { action: "cancel", jobId: g3 });
    ok(stop3.status === 200 && (await statusOf(g3)) === "cancelled", "又重查往期同标、立刻停止", stop3);
    const vg3 = await view(pG);
    const beta3 = vg3.verify!.records.find((r) => r.winner === "Beta Containers Inc");
    ok(vg3.job?.id === g3 && beta3 !== undefined && beta3.recordId === beta2?.recordId && rowOf(vg3, "research_prior_awards").inherited, "页面上显示的是上一次（Beta 那一棵）的记录", vg3.verify!.records.map((r) => [r.winner, r.status]));
    const ex3 = await call("POST", WRITER, pG, { action: "exclude_record", jobId: g3, recordId: beta3?.recordId ?? "", reason: "不是同一个采购方" });
    ok(ex3.status === 200 && ex3.body.excluded === true, "对页面上显示的那条点「这条不对」：200（不是 404）", ex3);
    ok((await view(pG)).verify!.records.find((r) => r.recordId === beta3?.recordId)?.excluded === true, "读取时那条是人工剔除");

    console.log("\n[剔除按内容指纹跨树：组名换了仍剔除，旧组名落到别的一笔上不误剔]");
    govMode = "acme";
    const pF = await mkProject();
    const f0 = String((await call("POST", WRITER, pF, { action: "start" })).body.jobId);
    await runToEnd(f0);
    const acmeF0 = (await view(pF)).verify!.records.find((r) => r.winner === "Acme Bins Ltd");
    ok((await call("POST", WRITER, pF, { action: "exclude_record", jobId: f0, recordId: acmeF0?.recordId ?? "", reason: "价格不对" })).status === 200, "在第一棵上剔除 Acme");
    const exRow = await db.auditLog.findFirst({ where: { orgId: ORG, action: "research.record_excluded", targetId: f0 }, orderBy: { createdAt: "desc" }, select: { afterData: true } });
    const exData = (typeof exRow?.afterData === "string" ? JSON.parse(exRow.afterData) : (exRow?.afterData ?? {})) as Record<string, unknown>;
    ok(exData.recordId === acmeF0?.recordId && /^[0-9a-f]{32}$/.test(String(exData.fingerprint ?? "")), "剔除的审计行另记这条记录的内容指纹", exData);
    govMode = "regroup";
    const f1 = String((await call("POST", WRITER, pF, { action: "rerun_branch", jobId: f0, branchKey: "research_prior_awards" })).body.jobId);
    ok((await runToEnd(f1)) === "completed", "重查往期同标：同一页上 Acme 换了组名，旧组名给了另一笔 Delta");
    const vf1 = await view(pF);
    const acmeF1 = vf1.verify!.records.find((r) => r.winner === "Acme Bins Ltd");
    const deltaF1 = vf1.verify!.records.find((r) => r.winner === "Delta Bins Inc");
    ok(acmeF1 !== undefined && acmeF1.recordId !== acmeF0?.recordId && deltaF1?.recordId === acmeF0?.recordId, "前提：Acme 换了记录号，旧记录号落到了 Delta 上", { acme0: acmeF0?.recordId, acme1: acmeF1?.recordId, delta: deltaF1?.recordId });
    ok(acmeF1?.excluded === true && acmeF1.status === "excluded" && acmeF1.exclusion?.reasonZh === "价格不对", "Acme 换了记录号仍是人工剔除（按内容指纹认）", acmeF1);
    ok(deltaF1?.excluded === false && deltaF1.status !== "excluded", "Delta（记录号与被剔的旧记录号相同、内容不同）不误剔", deltaF1);
    ok(vf1.summary!.ranges.length === 0 && vf1.summary!.headlineZh.includes("只列事实，不给区间"), "被剔的 Acme 不回到区间（剩同类 25.00、放宽 21.00 两笔，不出区间）", vf1.summary);
    const rs = await call("POST", WRITER, pF, { action: "restore_record", jobId: f1, recordId: acmeF1?.recordId ?? "" });
    ok(rs.status === 200 && rs.body.changed === true && (await view(pF)).verify!.records.find((r) => r.recordId === acmeF1?.recordId)?.excluded === false, "恢复同理：按指纹认出它是剔除的，恢复后不再剔除", rs);
    govMode = null;

    /* ── 批准分析后自动起一次 ── */
    console.log("\n[批准分析后自动起一次]");
    async function mkApprovable() {
      const projectId = await mkProject();
      const run = await db.tenderAnalysisRun.create({ data: { orgId: ORG, projectId, status: "REVIEW_REQUIRED", idempotencyKey: `tv-${fx.tag}-${projectId}`, sourceHashFingerprint: "fixture", createdById: WRITER.id } });
      await db.tenderAnalysisSection.create({ data: { runId: run.id, sectionKey: "RISKS", contentZh: "无", structuredJson: { risks: [] } } });
      for (const i of [1, 2]) {
        await db.tenderExtractedRequirement.create({
          data: { projectId, analysisRunId: run.id, requirementCode: `R-00${i}`, category: "product", originalRequirement: `Waste bin requirement ${i}`, chineseTranslation: `垃圾桶要求 ${i}`, mandatory: true, reviewStatus: "CONFIRMED" },
        });
      }
      return { projectId, runId: run.id };
    }
    const approve = async (p: { projectId: string; runId: string }) => {
      const req = new NextRequest(`http://localhost/api/projects/${p.projectId}/tender-analysis/runs/${p.runId}/approve`, {
        method: "POST",
        headers: { cookie: await cookieFor(WRITER), "content-type": "application/json" },
        body: "{}",
      });
      const res = await approveRoute.POST(req, { params: Promise.resolve({ id: p.projectId, runId: p.runId }) });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };
    off();
    const aOff = await mkApprovable();
    const rOff = await approve(aOff);
    ok(rOff.status === 200 && rOff.json.status === "APPROVED" && (await researchJobs(aOff.projectId)).length === 0, "开关关：批准照常，不起调研树", rOff);
    const keysOff = Object.keys(rOff.json).sort().join();
    on();
    const a1 = await mkApprovable();
    const ra1 = await approve(a1);
    const jobsA1 = await researchJobs(a1.projectId);
    const metaA1 = (jobsA1[0]?.metadata ?? {}) as Record<string, unknown>;
    ok(ra1.status === 200 && jobsA1.length === 1 && metaA1.researchTrigger === "requirements_confirmed" && metaA1.requestId === `requirements_confirmed:${a1.runId}` && metaA1.initiatedByUserId === WRITER.id, "开关开：批准后起了一棵调研树（招标要求已确认、请求号按这次分析、发起人是点批准的人）", { ra1, metaA1 });
    ok(Object.keys(ra1.json).sort().join() === keysOff, "批准接口的响应字段与开关关时相同", Object.keys(ra1.json));
    const ra1b = await approve(a1);
    ok(ra1b.status === 200 && (await researchJobs(a1.projectId)).length === 1, "重复批准：不再起", ra1b.status);
    await db.agentRun.update({ where: { id: jobsA1[0]!.id }, data: { status: "completed" } });
    const replay = await maybeAutoStartResearchTree({ orgId: ORG, projectId: a1.projectId, runId: a1.runId, userId: WRITER.id, role: "admin" });
    ok(replay.started === true && replay.jobId === jobsA1[0]!.id && replay.reused === true && (await researchJobs(a1.projectId)).length === 1, "同一次分析再触发（树已查完）：按请求号认回那一棵，不另起", replay);
    const aNot = await mkApprovable();
    const notApproved = await maybeAutoStartResearchTree({ orgId: ORG, projectId: aNot.projectId, runId: aNot.runId, userId: WRITER.id, role: "admin" });
    ok(notApproved.started === false && notApproved.reason === "not_approved" && (await researchJobs(aNot.projectId)).length === 0, "这次分析还没批准（或不是这个人批准的）：不起", notApproved);
    const aHas = await mkApprovable();
    await call("POST", WRITER, aHas.projectId, { action: "start" });
    const rHas = await approve(aHas);
    ok(rHas.status === 200 && (await researchJobs(aHas.projectId)).length === 1, "项目已经有一棵调研树（人点的）：批准后不再自动起（每个项目只自动起一次）", (await researchJobs(aHas.projectId)).length);
    for (const [label, setOff] of [
      ["设成 0", () => (process.env.TENDER_RESEARCH_TREE_ENABLED = "0")],
      ["开了但组织不在名单", () => ((process.env.TENDER_RESEARCH_TREE_ENABLED = "1"), (process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = "some-other-org"))],
    ] as const) {
      setOff();
      const aOff2 = await mkApprovable();
      const r = await approve(aOff2);
      ok(r.status === 200 && Object.keys(r.json).sort().join() === keysOff && (await researchJobs(aOff2.projectId)).length === 0, `开关关（${label}）：批准照常，不起调研树`, r.status);
      on();
    }
    const pSales = await mkProject("sales");
    const sales = await maybeAutoStartResearchTree({ orgId: ORG, projectId: pSales, runId: "x", userId: WRITER.id, role: "admin" });
    ok(sales.started === false && sales.reason === "not_tender" && (await researchJobs(pSales)).length === 0, "不是招投标项目：不起", sales);
    // 自动起出错（读项目那一步抛错）：批准照常
    const a2 = await mkApprovable();
    const projectDelegate = db.project as unknown as { findUnique: (args: { select?: Record<string, unknown> }) => Promise<unknown> };
    const realFindUnique = projectDelegate.findUnique.bind(projectDelegate);
    projectDelegate.findUnique = async (args) => {
      const sel = Object.keys(args?.select ?? {}).sort().join();
      if (sel === "orgId,workDomain") throw new Error("fixture: db down");
      return realFindUnique(args);
    };
    let ra2: Awaited<ReturnType<typeof approve>>;
    try {
      ra2 = await approve(a2);
    } finally {
      projectDelegate.findUnique = realFindUnique;
    }
    ok(ra2.status === 200 && ra2.json.status === "APPROVED" && (await researchJobs(a2.projectId)).length === 0, "自动起出错：批准照常成功，不起调研树", ra2);
    // 运行时不让建（发起人不在运行时名单）：不起、不报错
    const a3 = await mkApprovable();
    const savedAllow = process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST;
    process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = "nobody";
    let ra3: Awaited<ReturnType<typeof approve>>;
    try {
      ra3 = await approve(a3);
    } finally {
      process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = savedAllow;
    }
    ok(ra3.status === 200 && ra3.json.status === "APPROVED" && (await researchJobs(a3.projectId)).length === 0, "建不了调研 Job：批准照常成功", ra3);
  } finally {
    __setResearchTreeDepsForTest(null);
    await db.agentRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.tenderExtractedRequirement.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.tenderAnalysisSection.deleteMany({ where: { run: { projectId: { in: projectIds } } } }).catch(() => undefined);
    await db.tenderAnalysisRun.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.bidIntelligenceRoom.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => undefined);
    await db.user.delete({ where: { id: OUTSIDER.id } }).catch(() => undefined);
    await cleanupWorkforceFixture(fx);
  }

  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
