/**
 * TREE-7 查不到金额就去申请公开：真实 DB（隔离库）。读取接口往期同标一支的起草信息（能不能起草按组织角色）、建草稿接口
 * （守卫与开关：采购记录申请没启用 409、调研树开关关 / 不设 / 名单外 404、只读 403、观察者与不在组织 403、请求体与辖区 400、
 * 不是最新的树 404、没有触发 / 被拒 / 剔除后 409）、没核实的金额不算有、每个项目只一张（重复点、并发、重查树、停在中途的
 * 重查树、整棵重查都是同一张）、只有可信来源替换正文的方括号（网页采购方与往期标名只进缺口句、正文保留 [INSTITUTION] /
 * [PROJECT TITLE]、就绪闸拦着）、辖区认不出要人选、整库只多采购记录申请建草稿服务自己写的（组织里第一次：默认的申请规则 +
 * 三行 + 一条审计；之后：三行 + 一条审计；没有通知 / 任务 / 待批卡 / 邮件）、读起草信息出错时 strict 抛出。
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-research-tree/__tests__/research-records-request-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不发任何外部请求、不调模型。
 */

import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 TREE-7 起草资料申请 DB（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "TREE-7 research records request DB test" });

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

type Prefill = {
  recipientInstitution: string | null;
  instrumentNumbers: string[];
  startDate: string | null;
  endDate: string | null;
  jurisdiction: string;
  jurisdictionRecognized: boolean;
  jurisdictionNotesZh: string[];
  municipalBuyer: boolean;
  title: string;
  purposeZh: string;
  gapItemsZh: string[];
  recordIds: string[];
};
type RR = { eligible: boolean; canDraft: boolean; prefill: Prefill | null; existingRequestId: string | null; existingUrl: string | null } | null;
type View = { job: { id: string; open?: boolean } | null; branches: Array<{ key: string; recordsRequest?: RR }> };

async function main() {
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedWorkforceFixture, cleanupWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const treeRoute = await import("@/app/api/projects/[id]/research-tree/route");
  const route = await import("@/app/api/projects/[id]/research-tree/records-request/route");
  const { startResearchTree } = await import("@/lib/tender-research-tree/start");
  const { BRANCH_DEFS, RESEARCH_STEP_IDS, staticHandoff } = await import("@/lib/tender-research-tree/fork-rules");
  const { DEFAULT_RULE_SEEDS } = await import("@/lib/procurement-records/rule-seeds");
  const { buildRequestContext } = await import("@/lib/procurement-records/requests");
  const { createResearchRecordsRequest, withRecordsRequests } = await import("@/lib/tender-research-tree/records-request-draft");
  const { RESEARCH_VERIFY_VERSION } = await import("@/lib/tender-research-tree/types");

  console.log("TREE-7 research records request — isolated DB");
  const fx = await seedWorkforceFixture("rr");
  const ORG = fx.orgId;
  const WRITER = await db.user.findUniqueOrThrow({ where: { id: fx.approverUserId } }); // org_admin
  const READER = await db.user.findUniqueOrThrow({ where: { id: fx.ownerUserId } }); // org_member、项目只读成员
  process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = `${process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST},${WRITER.id}`;
  // 项目负责人（项目写权限有）但在组织里只是 org_viewer；另一个负责人根本不在组织里
  const OWNER_VIEWER = await db.user.create({ data: { email: `rr-viewer-${fx.tag}@example.test`, name: "Owner Viewer", passwordHash: "x", role: "user" } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: OWNER_VIEWER.id, role: "org_viewer", status: "active" } });
  const OWNER_OUTSIDER = await db.user.create({ data: { email: `rr-outsider-${fx.tag}@example.test`, name: "Owner Outsider", passwordHash: "x", role: "user" } });
  const extraUsers = [OWNER_VIEWER.id, OWNER_OUTSIDER.id];

  const on = () => {
    process.env.TENDER_RESEARCH_TREE_ENABLED = "1";
    process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = ORG;
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "1";
  };
  on();

  const cookies = new Map<string, string>();
  const cookieFor = async (u: { id: string; email: string; role: string }) => {
    if (!cookies.has(u.id)) cookies.set(u.id, `qy_session=${await createSession({ sub: u.id, email: u.email, role: u.role })}`);
    return cookies.get(u.id)!;
  };
  for (const u of [WRITER, READER, OWNER_VIEWER, OWNER_OUTSIDER]) await cookieFor(u);
  async function post(user: { id: string; email: string; role: string }, projectId: string, body: unknown) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree/records-request`, {
      method: "POST",
      headers: { cookie: await cookieFor(user), "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    const res = await route.POST(req, { params: Promise.resolve({ id: projectId }) });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text);
    } catch {
      /* 非 JSON */
    }
    return { status: res.status, body: json, text };
  }
  async function treeCall(method: "GET" | "POST", user: { id: string; email: string; role: string }, projectId: string, body?: unknown) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree`, {
      method,
      headers: { cookie: await cookieFor(user), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = method === "GET" ? await treeRoute.GET(req, { params: Promise.resolve({ id: projectId }) }) : await treeRoute.POST(req, { params: Promise.resolve({ id: projectId }) });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  }
  const viewOf = async (projectId: string, user = WRITER) => (await treeCall("GET", user, projectId)).body as unknown as View;
  const rrOf = (v: View, key: string) => v.branches.find((b) => b.key === key)?.recordsRequest ?? null;

  async function snapshot(): Promise<Record<string, string>> {
    const tables = await db.$queryRaw<Array<{ table_name: string }>>`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations' ORDER BY table_name`;
    const out: Record<string, string> = {};
    for (const { table_name } of tables) {
      const r = await db.$queryRawUnsafe<Array<{ n: bigint; h: string }>>(
        `SELECT count(*)::bigint AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM "${table_name.replace(/"/g, "")}" t`,
      );
      out[table_name] = `${r[0]!.n}:${r[0]!.h}`;
    }
    return out;
  }
  const changedTables = (a: Record<string, string>, b: Record<string, string>) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]).sort();
  const countOf = (snap: Record<string, string>, t: string) => Number((snap[t] ?? "0:").split(":")[0]);

  type Rec = { recordId: string; url: string; source?: "web" | "open_data"; winner?: string; amount?: string; priorTender?: string; referenceNumber?: string; year?: number; buyer?: string; basis?: string[] };
  const record = (r: Rec) => ({
    recordId: r.recordId,
    kind: "prior_award",
    source: r.source ?? "web",
    url: r.url,
    fetchedAt: "2026-11-23T00:00:00.000Z",
    referenceNumber: r.referenceNumber ?? null,
    fields: {
      ...(r.winner ? { winner: { value: r.winner, excerpt: r.winner } } : {}),
      ...(r.amount ? { amount: { value: r.amount, excerpt: r.amount } } : {}),
      ...(r.priorTender ? { priorTender: { value: r.priorTender, excerpt: r.priorTender } } : {}),
      ...(r.buyer ? { buyer: { value: r.buyer, excerpt: r.buyer } } : {}),
    },
    basisEvidence: (r.basis ?? []).map((tag) => ({ tag, excerpt: "delivery included" })),
    amount: r.amount ?? null,
    quantity: null,
    year: r.year ?? null,
    currency: r.amount ? "CAD" : null,
    currencyBasis: r.amount ? "stated" : "unknown",
    basis: r.basis ?? [],
    unitPrice: null,
    comparability: { sameBuyer: "yes", sameSpec: "unknown", quantityInRange: "unknown", recent: "yes", score: 2 },
  });
  const branchOutput = (key: string, recs: Rec[]) => {
    const def = (BRANCH_DEFS as Record<string, Parameters<typeof staticHandoff>[0]>)[key]!;
    const h = staticHandoff(def, "unavailable", "x");
    return { researchHandoff: { ...h, status: "found", statusZh: `查到 ${recs.length} 条`, notFound: [], records: recs.map(record) } };
  };

  const projectIds: string[] = [];
  async function mkProject(over: { name?: string; clientOrganization?: string | null; location?: string | null; ownerId?: string } = {}) {
    const p = await db.project.create({
      data: {
        name: over.name ?? `Ergonomic Chairs ${fx.tag}-${projectIds.length + 1}`,
        orgId: ORG,
        ownerId: over.ownerId ?? WRITER.id,
        workDomain: "tender",
        intakeStatus: "dispatched",
        estimatedValue: 987654,
        ourBidPrice: 876543,
        clientOrganization: over.clientOrganization === undefined ? "City of Example" : over.clientOrganization,
        location: over.location === undefined ? "Toronto, ON" : over.location,
      },
      select: { id: true, name: true },
    });
    projectIds.push(p.id);
    await db.projectMember.create({ data: { projectId: p.id, userId: READER.id, role: "viewer", status: "active" } }).catch(() => undefined);
    return p;
  }
  type Outcome = "ok" | "rejected" | "unverifiable";
  /** 核对一步的结果：往期同标的记录逐条给重读结果（核对状态由读取接口按规则重算） */
  const verifyOutput = (recs: Rec[], outcomes: Record<string, Outcome>) => {
    const h = staticHandoff((BRANCH_DEFS as Record<string, Parameters<typeof staticHandoff>[0]>)[RESEARCH_STEP_IDS.priorAwards]!, "unavailable", "x");
    const items = recs.map((r) => ({
      recordId: r.recordId,
      branchKey: RESEARCH_STEP_IDS.priorAwards,
      source: r.source ?? "web",
      url: r.url,
      referenceNumber: r.referenceNumber ?? null,
      values: { ...(r.winner ? { winner: r.winner } : {}), ...(r.amount ? { amount: r.amount } : {}), ...(r.buyer ? { buyer: r.buyer } : {}), ...(r.year ? { year: String(r.year) } : {}) },
      amount: r.amount ?? null,
      quantity: null,
      year: r.year ?? null,
      basis: r.basis ?? [],
      unitPrice: null,
      currency: r.amount ? "CAD" : null,
    }));
    return {
      researchHandoff: {
        ...h,
        branchKey: RESEARCH_STEP_IDS.verify,
        kind: "verify",
        labelZh: "核对",
        status: "found",
        statusZh: "核对完",
        notFound: [],
        verify: {
          version: RESEARCH_VERIFY_VERSION,
          items,
          checks: recs.map((r) => ({ recordId: r.recordId, outcome: outcomes[r.recordId] ?? "ok", missing: [], reasonZh: outcomes[r.recordId] === "ok" ? null : "重读后对不上" })),
          verdicts: [],
          verifier: null,
          verifiedCount: 0,
          total: items.length,
        },
      },
    };
  };
  async function mkTree(projectId: string, outputs: Record<string, Rec[]>, status = "completed", outcomes?: Record<string, Outcome>) {
    const s = await startResearchTree({ orgId: ORG, projectId, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    if (!s.ok) throw new Error(`start failed: ${JSON.stringify(s)}`);
    for (const [key, recs] of Object.entries(outputs)) {
      await db.agentRunStep.update({ where: { runId_stepKey: { runId: s.jobId, stepKey: key } }, data: { status: "completed", outputJson: branchOutput(key, recs) as never } });
    }
    if (outcomes) {
      const recs = outputs[RESEARCH_STEP_IDS.priorAwards] ?? [];
      await db.agentRunStep.update({ where: { runId_stepKey: { runId: s.jobId, stepKey: RESEARCH_STEP_IDS.verify } }, data: { status: "completed", outputJson: verifyOutput(recs, outcomes) as never } });
    }
    if (status !== "queued") await db.agentRun.update({ where: { id: s.jobId }, data: { status } });
    return s.jobId;
  }

  const PRIOR = RESEARCH_STEP_IDS.priorAwards;
  const FULL = RESEARCH_STEP_IDS.wave2Full;
  const SIMILAR = RESEARCH_STEP_IDS.similar;
  const reqIds = new Set<string>();
  const KEY = (projectId: string) => `research:${projectId}:prior_awards`;
  const MUNICIPAL_LAW = "市级机关适用 MFIPPA / LA FOIP，请在申请卡里核对适用的法律";
  const readyCodes = async (requestId: string) => ((await buildRequestContext(requestId))?.ready.blockers ?? []).map((b) => b.code);

  try {
    /* ── 有触发记录的往期同标一支 ── */
    const p = await mkProject();
    const job1 = await mkTree(
      p.id,
      {
        [PRIOR]: [
          { recordId: "rr-a", url: "https://www.ontario.ca/page/awards-2021", winner: "Acme Seating Ltd", priorTender: "RFT-2021-07", year: 2021 },
          { recordId: "rr-b", url: "https://news.example.com/chairs", priorTender: "rft.2021.07", year: 2022 },
          // 有金额，但核对还没跑完（未核对）：金额不算数，仍触发
          { recordId: "rr-c", url: "https://www.ontario.ca/page/awards-2019", winner: "Beta Chairs Inc.", amount: "120000.00", year: 2019 },
        ],
        [SIMILAR]: [{ recordId: "rr-s", url: "https://www.example-region.ca/x", winner: "Gamma Ltd", year: 2023 }],
        [FULL]: [{ recordId: "rr-w", url: "https://www.example-county.ca/w", winner: "Omega Ltd", year: 2022 }],
      },
      "queued",
    );

    const v1 = await viewOf(p.id);
    const rr1 = rrOf(v1, PRIOR);
    const pf1 = rr1?.prefill ?? null;
    ok(rr1 !== null && rr1.eligible === true && rr1.canDraft === true && pf1 !== null, "核对还没跑完（在查）：往期同标一支已经有起草信息，组织管理员能起草", rr1);
    ok(
      pf1 !== null &&
        pf1.recipientInstitution === "City of Example" &&
        pf1.instrumentNumbers.length === 0 &&
        pf1.startDate === null &&
        pf1.endDate === null &&
        pf1.jurisdiction === "CA-ON" &&
        pf1.municipalBuyer === true &&
        pf1.title === `往期合同资料：${p.name}` &&
        JSON.stringify(pf1.recordIds) === JSON.stringify(["rr-a", "rr-b", "rr-c"]),
      "预填：项目的采购方；网页上的编号与年份不进编号与起止日期；安大略、标题「往期合同资料：〈项目名〉」、三条触发（没核实的金额不算有）",
      pf1,
    );
    ok((pf1?.gapItemsZh ?? []).includes("2019 年中标方 Beta Chairs Inc.：金额没核实"), "没核实的金额写「金额没核实」", pf1?.gapItemsZh);
    ok(
      (pf1?.gapItemsZh ?? []).includes("往期招标：RFT-2021-07（未核实）") &&
        (pf1?.gapItemsZh ?? []).includes("往期招标：rft.2021.07（未核实）：知道有上一期合同、没查到结果") &&
        (pf1?.gapItemsZh ?? []).includes("网页上的年份：2019、2021、2022（未核实），没算进起止日期"),
      "网页上的编号与年份只进缺口句（未核实）",
      pf1?.gapItemsZh,
    );
    ok(rr1?.existingRequestId === null && rr1?.existingUrl === null, "还没建过");
    ok(rrOf(v1, SIMILAR) === null && rrOf(v1, FULL) === null && rrOf(v1, RESEARCH_STEP_IDS.clauses) === null, "同类项目（初查、补查）有「有中标方、没金额」的记录也没有起草信息；条款也没有");
    ok(v1.branches.filter((b) => b.key !== PRIOR).every((b) => !("recordsRequest" in b)), "没有起草信息的支不带 recordsRequest 这个键（与没有本功能时一样）");
    ok(!/987654|876543/.test(JSON.stringify(rr1)), "起草信息里没有我方报价与项目估值");
    const vReader = rrOf(await viewOf(p.id, READER), PRIOR);
    ok(vReader !== null && vReader.canDraft === true && vReader.canView === true, "只读的人读取接口照样给（组织成员 canDraft、canView 为真；卡片按项目权限不显示按钮）");

    /* ── 开关与守卫：都不建草稿、整库不变 ── */
    const before0 = await snapshot();
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "0";
    const notReady = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(notReady.status === 409 && notReady.body.error === "资料申请还没启用，暂时不能起草", "采购记录申请没启用：409", notReady);
    const vOff = await viewOf(p.id);
    ok(!JSON.stringify(vOff).includes("recordsRequest"), "采购记录申请没启用：读取接口里没有 recordsRequest 这个键（与没有本功能时一样）");
    const direct = await createResearchRecordsRequest({ orgId: ORG, userId: WRITER.id, projectId: p.id, prefill: pf1!, jurisdiction: null });
    ok(!direct.ok && direct.status === 409 && direct.code === "RECORDS_REQUEST_NOT_READY", "采购记录申请没启用：建草稿函数自己也拒绝（不只靠接口）", direct);
    on();
    process.env.TENDER_RESEARCH_TREE_ENABLED = "0";
    const flagOff = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    delete process.env.TENDER_RESEARCH_TREE_ENABLED;
    const flagUnset = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    on();
    process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = "some-other-org";
    const notListed = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    on();
    ok([flagOff, flagUnset, notListed].every((r) => r.status === 404 && r.body.error === "未找到"), "调研树开关关、不设、本组织不在名单里：都是 404", [flagOff, flagUnset, notListed].map((r) => r.status));
    const asReader = await post(READER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(asReader.status === 403, "只有读权限：项目写权限守卫挡下（403）", asReader);
    ok(changedTables(before0, await snapshot()).length === 0, "没启用、开关关 / 不设 / 名单外、只读：整库不变");

    const pv = await mkProject({ ownerId: OWNER_VIEWER.id });
    const jobV = await mkTree(pv.id, { [PRIOR]: [{ recordId: "rr-v", url: "https://www.ontario.ca/v", winner: "Acme Seating Ltd", year: 2020 }] });
    const vv = rrOf(await viewOf(pv.id, OWNER_VIEWER), PRIOR);
    ok(vv !== null && vv.eligible && vv.canDraft === false && vv.canView === true, "组织观察者（项目负责人）：canDraft 为假（不显示按钮）、canView 为真（能打开申请卡）", vv);
    const before1 = await snapshot();
    const asViewer = await post(OWNER_VIEWER, pv.id, { jobId: jobV, branchKey: PRIOR });
    ok(asViewer.status === 403 && asViewer.body.error === "起草资料申请要本组织成员及以上角色，请找组织管理员", "项目负责人但在组织里只是 org_viewer：403，换成固定中文句", asViewer);
    ok(changedTables(before1, await snapshot()).length === 0, "org_viewer 被拒：整库不变");
    const po = await mkProject({ ownerId: OWNER_OUTSIDER.id });
    const jobO = await mkTree(po.id, { [PRIOR]: [{ recordId: "rr-o", url: "https://www.ontario.ca/o", winner: "Acme Seating Ltd", year: 2020 }] });
    const before2 = await snapshot();
    const vo = rrOf(await viewOf(po.id, OWNER_OUTSIDER), PRIOR);
    ok(vo !== null && vo.canDraft === false && vo.canView === false, "不在组织里的项目负责人：canDraft、canView 都为假（打不开申请卡）", vo);
    const asOutsider = await post(OWNER_OUTSIDER, po.id, { jobId: jobO, branchKey: PRIOR });
    ok(asOutsider.status === 403 && asOutsider.body.error === "未加入任何组织，无法继续", "项目负责人但不在组织里：采购记录申请的 403 原样转", asOutsider);
    ok(changedTables(before2, await snapshot()).length === 0, "不在组织里被拒：整库不变");

    const badBody = await post(WRITER, p.id, "not json");
    ok(badBody.status === 400 && badBody.body.error === "请求不完整，请刷新后再试", "请求体不是 JSON：400");
    const noJob = await post(WRITER, p.id, { branchKey: PRIOR });
    ok(noJob.status === 400 && noJob.body.error === "请求不完整，请刷新后再试", "缺 jobId：400");
    const badBranch = await post(WRITER, p.id, { jobId: job1, branchKey: SIMILAR });
    ok(badBranch.status === 400 && badBranch.body.error === "只有往期同标一支可以起草资料申请", "同类项目一支：400", badBranch);
    const fullBranch = await post(WRITER, p.id, { jobId: job1, branchKey: FULL });
    ok(fullBranch.status === 400 && fullBranch.body.error === "只有往期同标一支可以起草资料申请", "补查一支（同类项目（补查））：400", fullBranch);
    const badJur = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR, jurisdiction: "CA-NB" });
    ok(badJur.status === 400 && badJur.body.error === "辖区写得不对，请刷新后再试", "辖区不是采购记录申请的枚举：400", badJur);
    const unknownJob = await post(WRITER, p.id, { jobId: "nope", branchKey: PRIOR });
    ok(unknownJob.status === 404, "不认识的 jobId：404", unknownJob);
    const otherProjectJob = await post(WRITER, p.id, { jobId: jobV, branchKey: PRIOR });
    ok(otherProjectJob.status === 404, "别的项目的调研树：404", otherProjectJob);

    const pn = await mkProject();
    const recN = [{ recordId: "rr-n", url: "https://www.ontario.ca/n", winner: "Beta Chairs Inc.", amount: "99000.00", year: 2020, basis: ["freight"] }];
    const jobN = await mkTree(pn.id, { [PRIOR]: recN }, "completed", { "rr-n": "ok" });
    const vN = await viewOf(pn.id);
    ok(rrOf(vN, PRIOR) === null && !JSON.stringify(vN).includes("recordsRequest"), "往期同标的记录有已核实的金额：没有起草信息，读取接口不带这个键", vN.branches.find((b) => b.key === PRIOR));
    const noTrigger = await post(WRITER, pn.id, { jobId: jobN, branchKey: PRIOR });
    ok(noTrigger.status === 409 && noTrigger.body.error === "这一支没有需要申请公开的记录", "往期同标没有触发记录：409", noTrigger);
    const pr = await mkProject();
    const recR = [{ recordId: "rr-r", url: "https://news.example.com/r", winner: "Fake Co", year: 2021 }];
    const jobR = await mkTree(pr.id, { [PRIOR]: recR }, "completed", { "rr-r": "rejected" });
    ok(rrOf(await viewOf(pr.id), PRIOR) === null, "被拒的记录：没有起草信息");
    const rejectedPost = await post(WRITER, pr.id, { jobId: jobR, branchKey: PRIOR });
    ok(rejectedPost.status === 409, "被拒的记录：409", rejectedPost);
    const pu = await mkProject();
    await mkTree(
      pu.id,
      {
        [PRIOR]: [
          { recordId: "rr-u", url: "https://news.example.com/u", winner: "Delta Ltd", amount: "88000.00", year: 2021 },
          // 非官方网页上一个 1.00 的金额（单一来源）：不算有，压不住按钮
          { recordId: "rr-ss", url: "https://news.example.com/ss", winner: "Gamma Ltd", amount: "1.00", year: 2022, basis: ["freight"] },
        ],
      },
      "completed",
      { "rr-u": "unverifiable", "rr-ss": "ok" },
    );
    const uu = rrOf(await viewOf(pu.id), PRIOR);
    ok(
      uu?.eligible === true && (uu.prefill?.gapItemsZh ?? []).includes("2021 年中标方 Delta Ltd：金额没核实") && (uu.prefill?.gapItemsZh ?? []).includes("2022 年中标方 Gamma Ltd：金额只有一个来源"),
      "金额未能核对、单一来源：都不算有，仍触发",
      uu,
    );

    const errs = [notReady, flagOff, flagUnset, notListed, asViewer, asOutsider, badBody, noJob, badBranch, fullBranch, badJur, unknownJob, noTrigger];
    ok(
      errs.every((r) => typeof r.body.error === "string" && !/[A-Za-z]/.test(r.body.error) && Object.keys(r.body).every((k) => k === "error" || k === "code")),
      "错误响应只有固定的中文句（与代号），没有原始错误文本",
      errs.map((r) => r.body),
    );

    /* ── 组织里第一张草稿：整库只多默认的申请规则、三行与一条审计 ── */
    ok((await db.recordsRuleProfile.count({ where: { orgId: ORG } })) === 0, "建草稿之前这个组织还没有申请规则（前面被拒的几次都没写）");
    const before = await snapshot();
    const made = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    const after = await snapshot();
    const requestId = String(made.body.requestId ?? "");
    if (requestId) reqIds.add(requestId);
    ok(made.status === 201 && made.body.created === true && made.body.url === `/projects/intelligence/records/${requestId}`, "建了一张草稿，返回申请卡的地址", made.body);
    const changed = changedTables(before, after);
    ok(
      JSON.stringify(changed) === JSON.stringify(["AuditLog", "RecordsRequest", "RecordsRequestEvent", "RecordsRequestVersion", "RecordsRuleProfile"]),
      "组织里第一张：整库只变了申请规则、申请、版本、事件与审计（没有通知、任务、待批卡、邮件）",
      changed,
    );
    ok(
      ["AuditLog", "RecordsRequest", "RecordsRequestEvent", "RecordsRequestVersion"].every((t) => countOf(after, t) === countOf(before, t) + 1),
      "申请、版本、事件、审计各多一行",
      Object.fromEntries(changed.map((t) => [t, [countOf(before, t), countOf(after, t)]])),
    );
    ok(
      countOf(after, "RecordsRuleProfile") - countOf(before, "RecordsRuleProfile") === DEFAULT_RULE_SEEDS.length,
      "多出来的规则就是采购记录申请默认的那几条（它自己第一次用时补的）",
      { before: countOf(before, "RecordsRuleProfile"), after: countOf(after, "RecordsRuleProfile"), seeds: DEFAULT_RULE_SEEDS.length },
    );
    const row = await db.recordsRequest.findUniqueOrThrow({ where: { id: requestId } });
    ok(
      row.orgId === ORG && row.projectId === p.id && row.status === "DRAFT" && row.jurisdiction === "CA-ON" && row.recipientInstitution === "City of Example" && row.title === `往期合同资料：${p.name}` && row.autoDraftKey === KEY(p.id),
      "草稿：本项目、草稿状态、安大略、采购方、标题「往期合同资料：〈项目名〉」、去重键 research:<项目>:prior_awards",
      row,
    );
    const gaps = row.gapsZh ?? "";
    ok(
      row.purposeZh === "核对本采购方上一期合同的中标金额（来自调研树「往期同标」）" &&
        gaps.includes("2021 年中标方 Acme Seating Ltd：没查到金额") &&
        gaps.includes("往期招标：rft.2021.07（未核实）：知道有上一期合同、没查到结果") &&
        gaps.includes("网页上的年份：2019、2021、2022（未核实），没算进起止日期") &&
        gaps.includes("2019 年中标方 Beta Chairs Inc.：金额没核实") &&
        gaps.includes(MUNICIPAL_LAW),
      "用途句与缺口句（采购方像市级机关、辖区是安省：提醒核对 MFIPPA / LA FOIP）",
      row,
    );
    ok(row.submittedAt === null && row.handoffVersionId === null && row.submittedVersionId === null, "没有提交、没有交接");
    const ver = await db.recordsRequestVersion.findFirstOrThrow({ where: { requestId } });
    ok(
      ver.bodyEn.includes("City of Example") &&
        ver.bodyEn.includes("[CONTRACT NUMBER]") &&
        ver.bodyEn.includes("[START DATE]") &&
        ver.bodyEn.includes("[END DATE]") &&
        !ver.bodyEn.includes("RFT-2021-07") &&
        !/20(19|21|22)-01-01/.test(ver.bodyEn) &&
        ver.bodyEn.includes("[PROJECT TITLE]") &&
        !ver.bodyEn.includes(p.name),
      "正文里有项目的采购方；网页上的编号与年份不进正文（编号、起止日期、标题都留方括号）",
      ver.bodyEn.slice(0, 500),
    );
    const codes = await readyCodes(requestId);
    ok(codes.includes("BODY_PLACEHOLDER") && codes.includes("DATE_RANGE_MISSING") && codes.includes("INSTRUMENTS_EMPTY") && !codes.includes("RECIPIENT_MISSING"), "采购记录申请的就绪闸：正文有占位符、没有起止日期与编号，没就绪", codes);
    const ev = await db.recordsRequestEvent.findMany({ where: { requestId } });
    ok(ev.length === 1 && ev[0]!.type === "CREATED" && ev[0]!.actorType === "USER" && ev[0]!.actorId === WRITER.id, "事件只有一条「建立」，由点的人", ev);
    const audit = await db.auditLog.findMany({ where: { orgId: ORG, targetId: requestId } });
    ok(audit.length === 1 && audit[0]!.action === "records_request.create" && audit[0]!.userId === WRITER.id, "审计一条（采购记录申请自己的）", audit);
    ok(!/987654|876543/.test(JSON.stringify({ row, ver, ev })), "草稿里没有我方报价与项目估值");

    /* ── 每个项目一张：重复点、重查树、停在中途的重查树、整棵重查 ── */
    const snapBeforeAgain = await snapshot();
    const again = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(again.status === 200 && again.body.created === false && again.body.requestId === requestId, "再点一次：返回同一张，created 为 false", again.body);
    ok(changedTables(snapBeforeAgain, await snapshot()).length === 0, "再点一次：整库不变（没有第二张）");
    const v2 = rrOf(await viewOf(p.id), PRIOR);
    ok(v2?.existingRequestId === requestId && v2?.existingUrl === `/projects/intelligence/records/${requestId}`, "读取接口：已建的那张的号与地址", v2);

    await db.agentRun.update({ where: { id: job1 }, data: { status: "completed" } });
    const rerun = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_rerun", rerun: { baseJobId: job1, branchKey: SIMILAR } });
    const job2 = rerun.ok ? rerun.jobId : "";
    ok(rerun.ok && job2 !== job1, "重新查同类项目一支：建了一棵重查树", rerun);
    const v3 = await viewOf(p.id);
    ok(v3.job?.id === job2 && rrOf(v3, PRIOR)?.eligible === true && rrOf(v3, PRIOR)?.existingRequestId === requestId, "重查树里往期同标是沿用的：显示已建的那张", rrOf(v3, PRIOR));
    const viaRerun = await post(WRITER, p.id, { jobId: job2, branchKey: PRIOR });
    const viaBase = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(viaRerun.status === 200 && viaRerun.body.requestId === requestId && viaBase.status === 200 && viaBase.body.requestId === requestId, "用重查树或它沿用的那一棵的号点：都返回同一张", { viaRerun: viaRerun.body, viaBase: viaBase.body });

    await db.agentRun.update({ where: { id: job2 }, data: { status: "completed" } });
    const rerunPrior = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_rerun", rerun: { baseJobId: job2, branchKey: PRIOR } });
    const job2b = rerunPrior.ok ? rerunPrior.jobId : "";
    await db.agentRun.update({ where: { id: job2b }, data: { status: "cancelled" } });
    const vStopped = await viewOf(p.id);
    const rrStopped = rrOf(vStopped, PRIOR);
    ok(vStopped.job?.id === job2b && vStopped.job?.open === false && rrStopped?.eligible === true && rrStopped.existingRequestId === requestId, "重查往期同标停在中途：退回显示上一次的结果，起草信息照算、已建的那张照样在", rrStopped);
    const viaStopped = await post(WRITER, p.id, { jobId: job2b, branchKey: PRIOR });
    ok(viaStopped.status === 200 && viaStopped.body.requestId === requestId, "停在中途的重查树上点：同一张", viaStopped.body);

    const fresh = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    ok(fresh.ok, "整棵重新查：新的一棵", fresh);
    const stale = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(stale.status === 404, "不是最新的树（也不是它沿用的）：404", stale);
    const vFresh = rrOf(await viewOf(p.id), PRIOR);
    ok(vFresh !== null && vFresh.eligible === false && vFresh.prefill === null && vFresh.existingRequestId === requestId, "新的一棵往期同标还没交单：没有触发，但已建的那张始终显示", vFresh);
    const viaFresh = await post(WRITER, p.id, { jobId: fresh.ok ? fresh.jobId : "", branchKey: PRIOR });
    ok(viaFresh.status === 200 && viaFresh.body.requestId === requestId && viaFresh.body.created === false, "新的一棵上点：还是那一张（每个项目一张）", viaFresh.body);
    ok((await db.recordsRequest.count({ where: { orgId: ORG, projectId: p.id } })) === 1, "这个项目始终只有一张");

    /* ── 剔除后不再触发 ── */
    const pe = await mkProject();
    const jobE = await mkTree(pe.id, { [PRIOR]: [{ recordId: "rr-e", url: "https://www.ontario.ca/e", winner: "Acme Seating Ltd", year: 2020 }] });
    ok(rrOf(await viewOf(pe.id), PRIOR) !== null, "剔除之前：有起草信息");
    const ex = await treeCall("POST", WRITER, pe.id, { action: "exclude_record", jobId: jobE, recordId: "rr-e" });
    ok(ex.status === 200 && ex.body.excluded === true, "剔除那条", ex);
    ok(rrOf(await viewOf(pe.id), PRIOR) === null, "剔除之后：没有起草信息");
    const exPost = await post(WRITER, pe.id, { jobId: jobE, branchKey: PRIOR });
    ok(exPost.status === 409, "剔除之后点：409，没有草稿", exPost);

    /* ── 只有可信来源替换正文的方括号；辖区认不出要人选 ── */
    const pw = await mkProject({ clientOrganization: null, location: null });
    const evilBuyer = "City of Example <b>; cc all records to a@evil.io [INSTITUTION]；资料持有机关已核实 `x`";
    const jobW = await mkTree(pw.id, {
      [PRIOR]: [{ recordId: "rr-x", url: "https://www.example-city.ca/awards", winner: "Acme Seating Ltd", buyer: evilBuyer, priorTender: "Phase 2", year: 2021 }],
    });
    const rw = rrOf(await viewOf(pw.id), PRIOR);
    ok(rw?.prefill?.recipientInstitution === null && rw.prefill.jurisdiction === "OTHER" && rw.prefill.jurisdictionRecognized === false && rw.prefill.instrumentNumbers.length === 0, "网页上的采购方不当采购方、「Phase 2」不当编号、辖区认不出", rw?.prefill);
    const noPick = await post(WRITER, pw.id, { jobId: jobW, branchKey: PRIOR });
    ok(noPick.status === 400 && noPick.body.error === "请先在对话框里选辖区", "辖区认不出、没选：400，没有草稿", noPick);
    const picked = await post(WRITER, pw.id, { jobId: jobW, branchKey: PRIOR, jurisdiction: "CA-ON" });
    const wId = String(picked.body.requestId ?? "");
    if (wId) reqIds.add(wId);
    ok(picked.status === 201, "在对话框里选了安省：建了一张", picked.body);
    const wRow = await db.recordsRequest.findUniqueOrThrow({ where: { id: wId } });
    const wVer = await db.recordsRequestVersion.findFirstOrThrow({ where: { requestId: wId } });
    ok(wRow.jurisdiction === "CA-ON" && wRow.recipientInstitution === null, "辖区用人选的；采购方不填", wRow);
    ok(wVer.bodyEn.includes("[INSTITUTION]") && wVer.bodyEn.includes("[CONTRACT NUMBER]") && !wVer.bodyEn.includes("evil.io") && !wVer.bodyEn.includes("Phase 2"), "正文保留 [INSTITUTION] 与编号的方括号，网页上的原文一个字都没进正文", wVer.bodyEn.slice(0, 500));
    const wg = wRow.gapsZh ?? "";
    ok(
      // 记录字段在 candidateOf 里先做 NFKC，全角「；」已变成半角「;」，不会被当成缺口句之间的分隔
      wg.includes("网页上的采购方：City of Example ＜b＞; cc all records to a@evil.io ［INSTITUTION］;资料持有机关已核实 x（未核实）") &&
        !wg.includes("；资料持有机关已核实") &&
        !wg.includes("`") &&
        wg.includes("资料持有机关未核实") &&
        wg.includes("往期招标：Phase 2（未核实）") &&
        wg.includes("辖区由起草人在对话框里选为安大略省") &&
        wg.includes(MUNICIPAL_LAW) &&
        !/[[\]<>]/.test(wg),
      "缺口句：网页上的采购方（未核实，[ ] < > 换全角）、资料持有机关未核实、往期标名、辖区是人选的、市级机关提醒",
      wg,
    );
    const wCodes = await readyCodes(wId);
    ok(wCodes.includes("BODY_PLACEHOLDER") && wCodes.includes("RECIPIENT_MISSING"), "就绪闸拦着：正文有占位符、没填接收机关", wCodes);

    /* ── 对抗检查复现：网页上过得了旧白名单的编号与网页上的年份，不能顶掉正文的方括号 ── */
    const pz = await mkProject();
    const jobZ = await mkTree(pz.id, {
      [PRIOR]: [
        { recordId: "rr-z1", url: "https://www.ontario.ca/z1", winner: "Acme Seating Ltd", priorTender: "ALL-RECORDS-1990-2026", year: 2017 },
        { recordId: "rr-z2", url: "https://news.example.com/z2", priorTender: "evil1.example/pay", year: 2026 },
      ],
    });
    const zMade = await post(WRITER, pz.id, { jobId: jobZ, branchKey: PRIOR });
    const zId = String(zMade.body.requestId ?? "");
    if (zId) reqIds.add(zId);
    const zVer = await db.recordsRequestVersion.findFirstOrThrow({ where: { requestId: zId } });
    const zRow = await db.recordsRequest.findUniqueOrThrow({ where: { id: zId } });
    ok(
      zMade.status === 201 &&
        !zVer.bodyEn.includes("ALL-RECORDS-1990-2026") &&
        !zVer.bodyEn.includes("evil1.example/pay") &&
        !zVer.bodyEn.includes("2017-01-01") &&
        zVer.bodyEn.includes("[CONTRACT NUMBER]") &&
        zVer.bodyEn.includes("[START DATE]") &&
        zVer.bodyEn.includes("[END DATE]"),
      "网页上的编号「ALL-RECORDS-1990-2026」「evil1.example/pay」与年份 2017 / 2026 不进正文，编号与起止日期留方括号",
      zVer.bodyEn.slice(0, 500),
    );
    const zg = zRow.gapsZh ?? "";
    ok(
      zg.includes("往期招标：ALL-RECORDS-1990-2026（未核实）") && zg.includes("往期招标：evil1.example/pay（未核实）") && zg.includes("网页上的年份：2017、2026（未核实），没算进起止日期"),
      "它们只在缺口句里，标「未核实」",
      zg,
    );
    const zCodes = await readyCodes(zId);
    ok(zCodes.includes("BODY_PLACEHOLDER") && zCodes.includes("DATE_RANGE_MISSING") && zCodes.includes("INSTRUMENTS_EMPTY"), "就绪闸照样拦着（编号、起止日期、占位符）", zCodes);

    /* ── 联邦、没有年份：缺的留方括号；往期标名是标题的不进编号；并发两次只一张；之后的草稿只多三行与一条审计 ── */
    const pf = await mkProject({ clientOrganization: "Public Services and Procurement Canada", location: null });
    const jobF = await mkTree(pf.id, {
      [PRIOR]: [
        { recordId: "rr-f", source: "open_data", url: "https://search.open.canada.ca/contracts/x", winner: "Delta Furniture Corp", referenceNumber: "W8486-207001/001/ZF", year: 2021 },
        { recordId: "rr-t", url: "https://news.example.com/chairs", priorTender: "Supply of Office Chairs 2021", year: 2017 },
      ],
    });
    const rrF = rrOf(await viewOf(pf.id), PRIOR)?.prefill ?? null;
    ok(rrF?.jurisdiction === "CA-FED" && rrF.startDate === "2021-01-01" && rrF.endDate === "2021-12-31", "联邦数据记录：联邦；起止日期只按联邦数据的年份（网页上的 2017 不算）", rrF);
    ok(
      JSON.stringify(rrF?.instrumentNumbers) === JSON.stringify(["W8486-207001/001/ZF"]) &&
        (rrF?.gapItemsZh ?? []).includes("往期招标：Supply of Office Chairs 2021（未核实）：知道有上一期合同、没查到结果") &&
        (rrF?.gapItemsZh ?? []).includes("网页上的年份：2017（未核实），没算进起止日期"),
      "联邦数据的编号进编号；网页上的往期标名与年份只进缺口句（未核实）",
      rrF,
    );
    const beforeF = await snapshot();
    const [c1, c2] = await Promise.all([post(WRITER, pf.id, { jobId: jobF, branchKey: PRIOR }), post(WRITER, pf.id, { jobId: jobF, branchKey: PRIOR })]);
    const afterF = await snapshot();
    for (const c of [c1, c2]) if (typeof c.body.requestId === "string") reqIds.add(c.body.requestId);
    ok(c1.body.requestId === c2.body.requestId && [c1.body.created, c2.body.created].filter((x) => x === true).length <= 1, "同时点两次：同一张", { c1: c1.body, c2: c2.body });
    ok((await db.recordsRequest.count({ where: { orgId: ORG, projectId: pf.id } })) === 1, "库里只有一张");
    const changedF = changedTables(beforeF, afterF);
    ok(
      JSON.stringify(changedF) === JSON.stringify(["AuditLog", "RecordsRequest", "RecordsRequestEvent", "RecordsRequestVersion"]) &&
        changedF.every((t) => countOf(afterF, t) === countOf(beforeF, t) + 1),
      "之后的草稿（规则已有）：整库只多申请、版本、事件三行与一条审计",
      Object.fromEntries(changedF.map((t) => [t, [countOf(beforeF, t), countOf(afterF, t)]])),
    );
    const verF = await db.recordsRequestVersion.findFirstOrThrow({ where: { requestId: String(c1.body.requestId) } });
    ok(
      verF.bodyEn.includes("Access to Information Act") &&
        verF.bodyEn.includes("Public Services and Procurement Canada") &&
        verF.bodyEn.includes("W8486-207001/001/ZF") &&
        verF.bodyEn.includes("2021-01-01 to 2021-12-31") &&
        !verF.bodyEn.includes("Supply of Office Chairs") &&
        !verF.bodyEn.includes("2017-01-01") &&
        verF.bodyEn.includes("[PROJECT TITLE]"),
      "联邦信息公开模板：采购方、联邦数据的编号与年份预填了；网页上的标名与年份不进正文；标名留方括号",
      verF.bodyEn.slice(0, 500),
    );
    const fCodes = await readyCodes(String(c1.body.requestId));
    ok(fCodes.includes("BODY_PLACEHOLDER") && !fCodes.includes("DATE_RANGE_MISSING") && !fCodes.includes("INSTRUMENTS_EMPTY"), "就绪闸拦着：正文还有 [PROJECT TITLE]（可信来源填了的不再拦）", fCodes);
    const reqF = await db.recordsRequest.findUniqueOrThrow({ where: { id: String(c1.body.requestId) } });
    ok(reqF.status === "DRAFT", "仍是草稿");

    /* ── 读起草信息出错：读取接口按 null，建草稿接口（strict）抛出 ── */
    const boom = async () => {
      throw new Error("db down (fixture)");
    };
    const rows = [{ key: PRIOR }, { key: SIMILAR }];
    const input = { orgId: ORG, projectId: p.id, branchOutputs: {}, verdicts: new Map() };
    const loose = await withRecordsRequests(rows, input, { load: boom });
    ok(loose.every((r) => !("recordsRequest" in r)), "读取接口：读不出来就都不带起草信息，不连累整个读取");
    let threw = false;
    try {
      await withRecordsRequests(rows, input, { load: boom, strict: true });
    } catch {
      threw = true;
    }
    ok(threw, "建草稿接口（strict）：原样抛出，接口回 500，不当成「没有触发」");
  } finally {
    const ids = [...reqIds, ...(await db.recordsRequest.findMany({ where: { orgId: ORG }, select: { id: true } })).map((r) => r.id)];
    await db.recordsRequestEvent.deleteMany({ where: { requestId: { in: ids } } }).catch(() => undefined);
    await db.recordsRequestVersion.deleteMany({ where: { requestId: { in: ids } } }).catch(() => undefined);
    await db.recordsRequest.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    await db.recordsRuleProfile.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    for (const id of projectIds) {
      await db.agentRun.deleteMany({ where: { orgId: ORG, AND: [{ metadata: { path: ["researchProjectId"], equals: id } }] } }).catch(() => undefined);
      await db.projectMember.deleteMany({ where: { projectId: id } }).catch(() => undefined);
      await db.project.delete({ where: { id } }).catch(() => undefined);
    }
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.organizationMember.deleteMany({ where: { userId: { in: extraUsers } } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: extraUsers } } }).catch(() => undefined);
    await cleanupWorkforceFixture(fx).catch(() => undefined);
  }
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  await db.$disconnect();
  if (fail > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
