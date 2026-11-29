/**
 * TREE-7 查不到金额就去申请公开：真实 DB（隔离库）。读取接口每支的起草信息、建草稿接口（守卫与开关、采购记录申请没启用
 * 409、只读 403、不是组织成员 403、不是最新的树 404、没有触发 409、建一张草稿、重复点与并发只一张、重查树沿用的支用同
 * 一张、剔除后不再触发、同类项目与补查两支不触发、往期标名是标题的不进编号）、整库只多采购记录申请建草稿服务自己写的
 * （组织里第一次：默认的申请规则 + 三行 + 一条审计；之后：三行 + 一条审计；没有通知 / 任务 / 待批卡 / 邮件）。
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
  title: string | null;
  purposeZh: string;
  gapsZh: string;
  recordIds: string[];
};
type RR = { eligible: true; jobId: string; prefill: Prefill; existingRequestId: string | null; existingUrl: string | null } | null;
type View = { job: { id: string } | null; branches: Array<{ key: string; recordsRequest?: RR }> };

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

  type Rec = { recordId: string; url: string; source?: "web" | "open_data"; winner?: string; amount?: string; priorTender?: string; referenceNumber?: string; year?: number; buyer?: string };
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
    basisEvidence: [],
    amount: r.amount ?? null,
    quantity: null,
    year: r.year ?? null,
    currency: r.amount ? "CAD" : null,
    currencyBasis: r.amount ? "stated" : "unknown",
    basis: [],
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
  async function mkTree(projectId: string, outputs: Record<string, Rec[]>, status = "completed") {
    const s = await startResearchTree({ orgId: ORG, projectId, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    if (!s.ok) throw new Error(`start failed: ${JSON.stringify(s)}`);
    for (const [key, recs] of Object.entries(outputs)) {
      await db.agentRunStep.update({ where: { runId_stepKey: { runId: s.jobId, stepKey: key } }, data: { status: "completed", outputJson: branchOutput(key, recs) as never } });
    }
    if (status !== "queued") await db.agentRun.update({ where: { id: s.jobId }, data: { status } });
    return s.jobId;
  }

  const PRIOR = RESEARCH_STEP_IDS.priorAwards;
  const FULL = RESEARCH_STEP_IDS.wave2Full;
  const SIMILAR = RESEARCH_STEP_IDS.similar;
  const reqIds = new Set<string>();

  try {
    /* ── 有触发记录的往期同标一支 ── */
    const p = await mkProject();
    const job1 = await mkTree(p.id, {
      [PRIOR]: [
        { recordId: "rr-a", url: "https://www.ontario.ca/page/awards-2021", winner: "Acme Seating Ltd", priorTender: "RFT-2021-07", year: 2021 },
        { recordId: "rr-b", url: "https://news.example.com/chairs", priorTender: "rft 2021 07", year: 2022 },
        { recordId: "rr-c", url: "https://www.ontario.ca/page/awards-2019", winner: "Beta Chairs Inc.", amount: "120000.00", year: 2019 },
      ],
      [SIMILAR]: [{ recordId: "rr-s", url: "https://www.example-region.ca/x", winner: "Gamma Ltd", year: 2023 }],
      [FULL]: [{ recordId: "rr-w", url: "https://www.example-county.ca/w", winner: "Omega Ltd", year: 2022 }],
    }, "queued");

    const v1 = await viewOf(p.id);
    const rr1 = rrOf(v1, PRIOR);
    ok(rr1 !== null && rr1.eligible === true && rr1.jobId === job1, "核对还没跑完（在查）：往期同标一支已经有起草信息", rr1);
    ok(
      rr1 !== null &&
        rr1.prefill.recipientInstitution === "City of Example" &&
        JSON.stringify(rr1.prefill.instrumentNumbers) === JSON.stringify(["RFT-2021-07"]) &&
        rr1.prefill.startDate === "2021-01-01" &&
        rr1.prefill.endDate === "2022-12-31" &&
        rr1.prefill.jurisdiction === "CA-ON" &&
        JSON.stringify(rr1.prefill.recordIds) === JSON.stringify(["rr-a", "rr-b"]),
      "预填：项目的采购方、编号归一后一个、2021-01-01 ～ 2022-12-31、安大略、触发的两条（有金额的那条不算）",
      rr1?.prefill,
    );
    ok(rr1?.existingRequestId === null && rr1?.existingUrl === null, "还没建过");
    ok(rrOf(v1, SIMILAR) === null && rrOf(v1, FULL) === null && rrOf(v1, RESEARCH_STEP_IDS.clauses) === null, "同类项目（初查、补查）有「有中标方、没金额」的记录也没有起草信息；条款也没有");
    ok(v1.branches.every((b) => "recordsRequest" in b), "每一支都带 recordsRequest（没有的为 null）");
    ok(!/987654|876543/.test(JSON.stringify(rr1)), "起草信息里没有我方报价与项目估值");
    const vReader = await viewOf(p.id, READER);
    ok(rrOf(vReader, PRIOR) !== null, "只读的人读取接口照样给（卡片按权限不显示按钮）");

    /* ── 开关与守卫：都不建草稿、整库不变 ── */
    const before0 = await snapshot();
    process.env.PROCUREMENT_RECORDS_SCHEMA_READY = "0";
    const notReady = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(notReady.status === 409 && notReady.body.error === "采购记录申请还没在本环境启用", "采购记录申请没启用：409", notReady);
    const vOff = await viewOf(p.id);
    ok(vOff.branches.every((b) => b.recordsRequest === null), "采购记录申请没启用：读取接口每支的起草信息都是 null");
    on();
    process.env.TENDER_RESEARCH_TREE_ENABLED = "0";
    const flagOff = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(flagOff.status === 404 && flagOff.body.error === "未找到", "调研树开关关：404", flagOff);
    on();
    const asReader = await post(READER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(asReader.status === 403, "只有读权限：项目写权限守卫挡下（403）", asReader);
    ok(changedTables(before0, await snapshot()).length === 0, "没启用、开关关、只读：整库不变");
    const pv = await mkProject({ ownerId: OWNER_VIEWER.id });
    const jobV = await mkTree(pv.id, { [PRIOR]: [{ recordId: "rr-v", url: "https://www.ontario.ca/v", winner: "Acme Seating Ltd", year: 2020 }] });
    const before1 = await snapshot();
    const asViewer = await post(OWNER_VIEWER, pv.id, { jobId: jobV, branchKey: PRIOR });
    ok(asViewer.status === 403 && asViewer.body.error === "只有本组织的成员可以起草资料申请", "项目负责人但在组织里只是 org_viewer：403", asViewer);
    ok(changedTables(before1, await snapshot()).length === 0, "org_viewer 被拒：整库不变");
    const po = await mkProject({ ownerId: OWNER_OUTSIDER.id });
    const jobO = await mkTree(po.id, { [PRIOR]: [{ recordId: "rr-o", url: "https://www.ontario.ca/o", winner: "Acme Seating Ltd", year: 2020 }] });
    const before2 = await snapshot();
    const asOutsider = await post(OWNER_OUTSIDER, po.id, { jobId: jobO, branchKey: PRIOR });
    ok(asOutsider.status === 403 && asOutsider.body.error === "只有本组织的成员可以起草资料申请", "项目负责人但不在组织里：403", asOutsider);
    ok(changedTables(before2, await snapshot()).length === 0, "不在组织里被拒：整库不变");

    const badBody = await post(WRITER, p.id, "not json");
    ok(badBody.status === 400 && badBody.body.error === "无效的请求体", "请求体不是 JSON：400");
    const noJob = await post(WRITER, p.id, { branchKey: PRIOR });
    ok(noJob.status === 400, "缺 jobId：400");
    const badBranch = await post(WRITER, p.id, { jobId: job1, branchKey: SIMILAR });
    ok(badBranch.status === 400 && badBranch.body.error === "只有往期同标一支可以起草资料申请", "同类项目一支：400", badBranch);
    const fullBranch = await post(WRITER, p.id, { jobId: job1, branchKey: FULL });
    ok(fullBranch.status === 400 && fullBranch.body.error === "只有往期同标一支可以起草资料申请", "补查一支（同类项目（补查））：400", fullBranch);
    const unknownJob = await post(WRITER, p.id, { jobId: "nope", branchKey: PRIOR });
    ok(unknownJob.status === 404, "不认识的 jobId：404", unknownJob);
    const otherProjectJob = await post(WRITER, p.id, { jobId: jobV, branchKey: PRIOR });
    ok(otherProjectJob.status === 404, "别的项目的调研树：404", otherProjectJob);
    const pn = await mkProject();
    const jobN = await mkTree(pn.id, { [PRIOR]: [{ recordId: "rr-n", url: "https://www.ontario.ca/n", winner: "Beta Chairs Inc.", amount: "99000.00", year: 2020 }] });
    ok(rrOf(await viewOf(pn.id), PRIOR) === null, "往期同标的记录都有金额：没有起草信息");
    const noTrigger = await post(WRITER, pn.id, { jobId: jobN, branchKey: PRIOR });
    ok(noTrigger.status === 409 && noTrigger.body.error === "这一支没有需要申请公开的记录", "往期同标没有触发记录：409", noTrigger);
    const errs = [notReady, flagOff, asViewer, asOutsider, badBody, noJob, badBranch, fullBranch, unknownJob, noTrigger];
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
    const rules = await db.recordsRuleProfile.findMany({ where: { orgId: ORG }, select: { orgId: true } });
    ok(
      countOf(after, "RecordsRuleProfile") - countOf(before, "RecordsRuleProfile") === DEFAULT_RULE_SEEDS.length && rules.length === DEFAULT_RULE_SEEDS.length,
      "多出来的规则就是采购记录申请默认的那几条（它自己第一次用时补的）",
      { before: countOf(before, "RecordsRuleProfile"), after: countOf(after, "RecordsRuleProfile"), seeds: DEFAULT_RULE_SEEDS.length },
    );
    const row = await db.recordsRequest.findUniqueOrThrow({ where: { id: requestId } });
    ok(
      row.orgId === ORG && row.projectId === p.id && row.status === "DRAFT" && row.jurisdiction === "CA-ON" && row.recipientInstitution === "City of Example" && row.title === p.name && row.autoDraftKey === `research:${job1}:${PRIOR}`,
      "草稿：本项目、草稿状态、安大略、采购方、标题是项目名、去重键 research:<树>:<支>",
      row,
    );
    ok(row.purposeZh === "核对往期同类合同的中标金额（来自调研树）" && (row.gapsZh ?? "").includes("Acme Seating Ltd 2021 年：查到中标方、没查到金额") && (row.gapsZh ?? "").includes("知道有上一期合同、没查到结果"), "用途与缺口句", row);
    ok(row.submittedAt === null && row.handoffVersionId === null && row.submittedVersionId === null, "没有提交、没有交接");
    const ver = await db.recordsRequestVersion.findFirstOrThrow({ where: { requestId } });
    ok(ver.bodyEn.includes("City of Example") && ver.bodyEn.includes("RFT-2021-07") && ver.bodyEn.includes("2021-01-01 to 2022-12-31") && ver.bodyEn.includes(p.name), "正文里有预填的采购方、编号、起止日期与项目名", ver.bodyEn.slice(0, 400));
    const ev = await db.recordsRequestEvent.findMany({ where: { requestId } });
    ok(ev.length === 1 && ev[0]!.type === "CREATED" && ev[0]!.actorType === "USER" && ev[0]!.actorId === WRITER.id, "事件只有一条「建立」，由点的人", ev);
    const audit = await db.auditLog.findMany({ where: { orgId: ORG, targetId: requestId } });
    ok(audit.length === 1 && audit[0]!.action === "records_request.create" && audit[0]!.userId === WRITER.id, "审计一条（采购记录申请自己的）", audit);
    const dump = JSON.stringify({ row, ver, ev });
    ok(!/987654|876543/.test(dump), "草稿里没有我方报价与项目估值");

    /* ── 重复点、读取接口里的已建、重查树沿用的支用同一张 ── */
    const snapBeforeAgain = await snapshot();
    const again = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(again.status === 200 && again.body.created === false && again.body.requestId === requestId, "再点一次：返回同一张，created 为 false", again.body);
    ok(changedTables(snapBeforeAgain, await snapshot()).length === 0, "再点一次：整库不变（没有第二张）");
    const v2 = await viewOf(p.id);
    ok(rrOf(v2, PRIOR)?.existingRequestId === requestId && rrOf(v2, PRIOR)?.existingUrl === `/projects/intelligence/records/${requestId}`, "读取接口：已建的那张的号与地址", rrOf(v2, PRIOR));

    await db.agentRun.update({ where: { id: job1 }, data: { status: "completed" } });
    const rerun = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_rerun", rerun: { baseJobId: job1, branchKey: SIMILAR } });
    const job2 = rerun.ok ? rerun.jobId : "";
    ok(rerun.ok && job2 !== job1, "重新查同类项目一支：建了一棵重查树", rerun);
    const v3 = await viewOf(p.id);
    ok(v3.job?.id === job2 && rrOf(v3, PRIOR)?.jobId === job1 && rrOf(v3, PRIOR)?.existingRequestId === requestId, "重查树里往期同标是沿用的：起草信息按查它的那一棵算，显示已建的那张", rrOf(v3, PRIOR));
    const viaRerun = await post(WRITER, p.id, { jobId: job2, branchKey: PRIOR });
    const viaBase = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(viaRerun.status === 200 && viaRerun.body.requestId === requestId && viaBase.status === 200 && viaBase.body.requestId === requestId, "用重查树或它沿用的那一棵的号点：都返回同一张", { viaRerun: viaRerun.body, viaBase: viaBase.body });
    await db.agentRun.update({ where: { id: job2 }, data: { status: "completed" } });
    const fresh = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    ok(fresh.ok, "整棵重新查：新的一棵", fresh);
    const stale = await post(WRITER, p.id, { jobId: job1, branchKey: PRIOR });
    ok(stale.status === 404, "不是最新的树（也不是它沿用的）：404", stale);
    ok(rrOf(await viewOf(p.id), PRIOR) === null, "新的一棵往期同标还没交单：没有起草信息");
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

    /* ── 联邦、没有年份：缺的留方括号；往期标名是标题的不进编号；并发两次只一张；之后的草稿只多三行与一条审计 ── */
    const pf = await mkProject({ clientOrganization: "Public Services and Procurement Canada", location: null });
    const jobF = await mkTree(pf.id, {
      [PRIOR]: [
        { recordId: "rr-f", source: "open_data", url: "https://search.open.canada.ca/contracts/x", winner: "Delta Furniture Corp", referenceNumber: "W8486-207001/001/ZF" },
        { recordId: "rr-t", url: "https://news.example.com/chairs", priorTender: "Supply of Office Chairs 2021" },
      ],
    });
    const rrF = rrOf(await viewOf(pf.id), PRIOR);
    ok(rrF?.prefill.jurisdiction === "CA-FED" && rrF.prefill.startDate === null && rrF.prefill.endDate === null, "联邦数据记录：联邦、没有年份不填日期", rrF?.prefill);
    ok(
      JSON.stringify(rrF?.prefill.instrumentNumbers) === JSON.stringify(["W8486-207001/001/ZF"]) && (rrF?.prefill.gapsZh ?? "").includes("往期招标：Supply of Office Chairs 2021"),
      "往期标名是标题：不进编号，写进缺口句",
      rrF?.prefill,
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
        !verF.bodyEn.includes("Supply of Office Chairs") &&
        verF.bodyEn.includes("[START DATE]") &&
        verF.bodyEn.includes("[END DATE]"),
      "联邦信息公开模板：采购方与编号预填了，标题没被当成编号写进正文，起止日期留方括号（由采购记录申请的就绪闸拦）",
      verF.bodyEn.slice(0, 500),
    );
    const reqF = await db.recordsRequest.findUniqueOrThrow({ where: { id: String(c1.body.requestId) } });
    ok(reqF.status === "DRAFT", "仍是草稿");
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
