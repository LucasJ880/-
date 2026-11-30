/**
 * TREE-6 一键送页：真实 DB（隔离库）。文件存储、搜索、模型、网络都是假的；读页层是 TREE-1 的真实实现 + 假网络。
 * 粘贴 / 截图 / PDF 三种方式提交 → 审计行不含正文、不填项目号列 → 建了整棵树或重查树（发起方式 human_page_intake）→ 跑完后
 * 读取接口列出补页、记录是「人工提供，未复读」、整个响应里没有正文；有在查的树 409 什么都不存；撤回与重算；上限；守卫与开关；
 * 存文件出错与没配文件存储；整库只多审计行与 Job。
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/web-reader/__tests__/tree6-research-intake-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不发任何外部请求、不调真实模型、不连真实文件存储。
 */

import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 TREE-6 一键送页 DB（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "TREE-6 research page intake DB test" });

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

/** 粘贴的一页（登录墙后面的会员页）：值所在的句子之外另有一句只在正文里的话，用来查「哪里都没有正文」 */
const PASTE_SECRET = "PASTE-SECRET-SENTENCE only the members area shows this line";
const PASTE_TEXT =
  "INTAKE-MARK-PASTE Award notice RFT-2023-044. The City of Example awarded the contract to Acme Bins Ltd for 10,000 bins. Total value $230,000 including delivery. " +
  "Please keep this information within your organization. ".repeat(6) +
  PASTE_SECRET;
const SHOT_TEXT = "INTAKE-MARK-SHOT 中标方 Delta Supply Inc，合同额 $96,000，数量 4,000 个，2021 年，含运费。SHOT-SECRET-LINE 图里另有一行备注";
const PDF_LINE_1 = "INTAKE-MARK-PDF Award summary page one";
const PDF_LINE_2 = "Contract awarded to Gamma Ltd for 5000 bins value 120000 including delivery";

const MARKS: Array<{ mark: string; facts: Array<{ factType: string; value: string; excerpt: string; group?: string }> }> = [
  {
    mark: "INTAKE-MARK-PASTE",
    facts: [
      { factType: "winner", value: "Acme Bins Ltd", excerpt: "awarded the contract to Acme Bins Ltd for 10,000 bins.", group: "a1" },
      { factType: "award_amount", value: "$230,000", excerpt: "Total value $230,000 including delivery.", group: "a1" },
      { factType: "quantity", value: "10,000", excerpt: "awarded the contract to Acme Bins Ltd for 10,000 bins.", group: "a1" },
    ],
  },
  {
    // PDF（政府网址）：口径写明了，核对后可以已核实
    mark: "INTAKE-MARK-PDF",
    facts: [
      { factType: "winner", value: "Gamma Ltd", excerpt: "Contract awarded to Gamma Ltd for 5000 bins", group: "p1" },
      { factType: "award_amount", value: "120000", excerpt: "Gamma Ltd for 5000 bins value 120000 including delivery", group: "p1" },
      { factType: "quantity", value: "5000", excerpt: "Gamma Ltd for 5000 bins value 120000 including delivery", group: "p1" },
      { factType: "scope_basis", value: "freight", excerpt: "value 120000 including delivery", group: "p1" },
    ],
  },
  {
    mark: "INTAKE-MARK-SHOT",
    facts: [
      { factType: "winner", value: "Delta Supply Inc", excerpt: "中标方 Delta Supply Inc，合同额 $96,000，数量 4,000 个", group: "s1" },
      { factType: "award_amount", value: "$96,000", excerpt: "中标方 Delta Supply Inc，合同额 $96,000，数量 4,000 个", group: "s1" },
    ],
  },
];

/** 三页政府网址的补页（往期同标）：单价 21.00 / 23.00 / 25.00，核对后已核实，建议区间 21.00–25.00、中位 23.00 */
const GOV_PAGES = [
  { n: 1, winner: "Alpha Bins Ltd", amount: "210,000", unit: "21.00" },
  { n: 2, winner: "Bravo Bins Ltd", amount: "230,000", unit: "23.00" },
  { n: 3, winner: "Charlie Bins Ltd", amount: "250,000", unit: "25.00" },
].map((g) => ({
  ...g,
  url: `https://buyandsell.gc.ca/award/notice-${g.n}`,
  text:
    `INTAKE-MARK-GOVPAGE-${g.n} Contract award notice. The City of Example awarded the contract to ${g.winner} for 10,000 bins. ` +
    `Total value $${g.amount} including delivery. All amounts are in CAD. ` +
    "Public notice for the record. ".repeat(4),
}));
for (const g of GOV_PAGES) {
  MARKS.push({
    mark: `INTAKE-MARK-GOVPAGE-${g.n}`,
    facts: [
      { factType: "winner", value: g.winner, excerpt: `awarded the contract to ${g.winner} for 10,000 bins.`, group: "g" },
      { factType: "award_amount", value: `$${g.amount}`, excerpt: `Total value $${g.amount} including delivery.`, group: "g" },
      { factType: "quantity", value: "10,000", excerpt: `awarded the contract to ${g.winner} for 10,000 bins.`, group: "g" },
      { factType: "scope_basis", value: "freight", excerpt: `Total value $${g.amount} including delivery.`, group: "g" },
      { factType: "currency", value: "CAD", excerpt: "All amounts are in CAD.", group: "g" },
    ],
  });
}

type Call = { status: number; body: Record<string, unknown>; text: string };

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
  const { makeWorld } = await import("@/lib/web-reader/__tests__/fake-world");
  const { __setResearchTreeDepsForTest } = await import("@/lib/tender-research-tree/deps");
  const { __setIntakeFileStoreForTest, writeIntakeAudit, loadBranchIntakePages, loadIntakeTexts, INTAKE_AUDIT_ACTION, INTAKE_WITHDRAW_AUDIT_ACTION, sha256Hex } = await import("@/lib/tender-research-tree/intake-store");
  const { buildPdf } = await import("@/lib/tender-auto-analysis/__tests__/fixtures/nul-pdf");
  const intakeRoute = await import("@/app/api/projects/[id]/research-tree/intake/route");
  const treeRoute = await import("@/app/api/projects/[id]/research-tree/route");
  const filesRoute = await import("@/app/api/files/[...path]/route");

  console.log("TREE-6 research page intake — isolated DB");
  const fx = await seedWorkforceFixture("ri");
  const ORG = fx.orgId;
  const WRITER = await db.user.findUniqueOrThrow({ where: { id: fx.approverUserId } }); // org_admin
  const READER = await db.user.findUniqueOrThrow({ where: { id: fx.ownerUserId } }); // 组织成员 + 项目成员（只读）
  await db.user.update({ where: { id: WRITER.id }, data: { name: "王经理" } });
  process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = `${process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST},${WRITER.id}`;
  const on = () => {
    process.env.TENDER_RESEARCH_TREE_ENABLED = "1";
    process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = ORG;
  };
  on();
  process.env.TENDER_EXTERNAL_INTEL_ENABLED = "1";
  process.env.TAVILY_API_KEY = "test-key-not-real";

  // 假的私有文件存储（内存）
  const files = new Map<string, { body: Buffer; contentType: string }>();
  let puts = 0;
  const memoryStore = {
    configured: () => true,
    put: async (p: string, body: Buffer, contentType: string) => ((puts += 1), void files.set(p, { body: Buffer.from(body), contentType })),
    read: async (p: string) => files.get(p)?.body ?? null,
    remove: async (p: string) => void files.delete(p),
  };
  __setIntakeFileStoreForTest(memoryStore);

  const world = makeWorld();
  const modelPrompts: string[] = [];
  __setResearchTreeDepsForTest({
    openData: async () => ({ ok: true, rows: [], note: null }),
    search: async () => ({ status: "EMPTY", httpStatus: 200, hits: [] }),
    invokerFor: () => async (req) => {
      const latest = req.userPrompt.split("【本轮结果】")[1] ?? "";
      modelPrompts.push(latest);
      const m = MARKS.find((x) => latest.includes(x.mark));
      const decision = m ? { facts: m.facts, next: { action: "finish" } } : { next: { action: "finish" } };
      return { content: JSON.stringify(decision), model: "fake-model", elapsedMs: 1 };
    },
    verifierInvokerFor: () => ({
      choice: { model: "fake-verifier", switched: true, noteZh: null },
      invoker: async (req) => {
        const ids = [...req.userPrompt.matchAll(/^\[(K[0-9a-f]{8})\]/gm)].map((x) => x[1]);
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
      data: { name: `Fixture Intake ${fx.tag}-${seq}`, orgId: ORG, ownerId: WRITER.id, workDomain, intakeStatus: "dispatched", clientOrganization: "City of Example" },
      select: { id: true },
    });
    projectIds.push(p.id);
    await db.projectMember.create({ data: { projectId: p.id, userId: READER.id, role: "viewer", status: "active" } }).catch(() => undefined);
    return p.id;
  }
  const cookieFor = async (u: { id: string; email: string; role: string }) => `qy_session=${await createSession({ sub: u.id, email: u.email, role: u.role })}`;
  async function asCall(res: Response): Promise<Call> {
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(text);
    } catch {
      /* 非 JSON */
    }
    return { status: res.status, body, text };
  }
  async function postJson(user: { id: string; email: string; role: string }, projectId: string, body: unknown, headers: Record<string, string> = {}): Promise<Call> {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree/intake`, {
      method: "POST",
      headers: { cookie: await cookieFor(user), "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return asCall(await intakeRoute.POST(req, { params: Promise.resolve({ id: projectId }) }));
  }
  async function postForm(user: { id: string; email: string; role: string }, projectId: string, fields: Record<string, string | Blob>): Promise<Call> {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (typeof v === "string") form.set(k, v);
      else form.set(k, v, k === "file" ? "upload.bin" : undefined);
    }
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree/intake`, { method: "POST", headers: { cookie: await cookieFor(user) }, body: form });
    return asCall(await intakeRoute.POST(req, { params: Promise.resolve({ id: projectId }) }));
  }
  /** 不带 content-length 的流式请求体（分块上传）：highWaterMark 0，只有真去读才会拉；记下拉了几块 */
  function countingStream(totalBytes: number, chunk = 64 * 1024) {
    const st = { pulls: 0, sent: 0 };
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          st.pulls += 1;
          if (st.sent >= totalBytes) return c.close();
          const n = Math.min(chunk, totalBytes - st.sent);
          st.sent += n;
          c.enqueue(new Uint8Array(n).fill(0x41));
        },
      },
      { highWaterMark: 0 },
    );
    return { stream, st };
  }
  async function postStream(user: { id: string; email: string; role: string }, projectId: string, contentType: string, stream: ReadableStream<Uint8Array>): Promise<Call> {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree/intake`, {
      method: "POST",
      headers: { cookie: await cookieFor(user), "content-type": contentType },
      body: stream,
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    return asCall(await intakeRoute.POST(req, { params: Promise.resolve({ id: projectId }) }));
  }
  async function view(user: { id: string; email: string; role: string }, projectId: string): Promise<Call> {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree`, { method: "GET", headers: { cookie: await cookieFor(user) } });
    return asCall(await treeRoute.GET(req, { params: Promise.resolve({ id: projectId }) }));
  }
  async function postTree(user: { id: string; email: string; role: string }, projectId: string, body: unknown): Promise<Call> {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree`, {
      method: "POST",
      headers: { cookie: await cookieFor(user), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return asCall(await treeRoute.POST(req, { params: Promise.resolve({ id: projectId }) }));
  }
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
  const intakeAudits = (projectId: string) =>
    db.auditLog.findMany({
      where: { orgId: ORG, targetId: projectId, action: { in: [INTAKE_AUDIT_ACTION, INTAKE_WITHDRAW_AUDIT_ACTION] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  const filesOf = (projectId: string) => [...files.keys()].filter((k) => k.startsWith(`projects/${projectId}/research-intake/`) || k.startsWith(`research-intake-text/${projectId}/`));
  const textPath = (projectId: string, intakeId: string) => `research-intake-text/${projectId}/${intakeId}/content.json`;
  const paste = (branchKey = "research_prior_awards", text = PASTE_TEXT, url = "https://portal.example-city.ca/award?id=77&sessionid=abc#top") => ({ branchKey, url, title: "Award RFT-2023-044", text });
  const PNG = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])], { type: "image/png" });
  const allResponses: string[] = [];
  const track = (c: Call) => (allResponses.push(c.text), c);

  // 项目与情报室都先建好，再给整库拍快照（之后只许多审计行与运行时的 Job 行）
  const p1 = await mkProject();
  const pOtherProbe = await mkProject();
  const pSales = await mkProject("sales");
  const pOther = await mkProject();
  const p2 = await mkProject();
  const p3 = await mkProject();
  const pRace = await mkProject();
  const pGov = await mkProject();
  const pGov2 = await mkProject();
  const pPlain = await mkProject();
  await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: p1, summaryJson: { otherFeature: { keep: true } } } });
  const roomPrior = async () =>
    (((await db.bidIntelligenceRoom.findUniqueOrThrow({ where: { projectId: p1 }, select: { summaryJson: true } })).summaryJson as Record<string, unknown>).researchTree as
      | { branches: Array<{ key: string; recordCount: number; verifiedCount: number }> }
      | undefined)?.branches.find((b) => b.key === "research_prior_awards");
  async function tableCounts(): Promise<Map<string, number>> {
    const tables = await db.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    const out = new Map<string, number>();
    for (const { t } of tables) {
      const r = await db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*)::bigint AS n FROM "${t.replace(/"/g, "")}"`);
      out.set(t, Number(r[0]!.n));
    }
    return out;
  }
  const snapshot = await tableCounts();
  const offModes: Array<[string, () => void]> = [
    ["不设", () => void delete process.env.TENDER_RESEARCH_TREE_ENABLED],
    ["设成 0", () => void (process.env.TENDER_RESEARCH_TREE_ENABLED = "0")],
    ["开了但组织不在名单", () => ((process.env.TENDER_RESEARCH_TREE_ENABLED = "1"), (process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = "some-other-org"))],
  ];

  try {
    /* ── 守卫与开关 ── */
    console.log("\n[守卫、开关与支]");
    const ro = track(await postJson(READER, p1, paste()));
    ok(ro.status === 403 && (await intakeAudits(p1)).length === 0 && filesOf(p1).length === 0 && (await researchJobs(p1)).length === 0, "只有读权限的成员提交：守卫的 403，什么都不存", ro);
    const twoPagesPdf = buildPdf([`BT /F1 12 Tf 72 720 Td (${PDF_LINE_1}) Tj ET`, `BT /F1 12 Tf 72 720 Td (${PDF_LINE_2}) Tj ET`]);
    for (const [label, setOff] of offModes) {
      setOff();
      const codes = [
        track(await postJson(WRITER, p1, paste())).status,
        track(await postForm(WRITER, p1, { branchKey: "research_prior_awards", kind: "screenshot", file: PNG, transcription: SHOT_TEXT })).status,
        track(await postForm(WRITER, p1, { branchKey: "research_similar", kind: "pdf", file: new Blob([new Uint8Array(twoPagesPdf)], { type: "application/pdf" }) })).status,
        track(await postJson(WRITER, p1, { action: "withdraw", intakeId: "ri_nosuch000000000" })).status,
      ];
      ok(codes.every((c) => c === 404) && (await intakeAudits(p1)).length === 0 && filesOf(p1).length === 0 && (await researchJobs(p1)).length === 0, `开关关（${label}）：粘贴、截图、PDF、撤回都 404，不存、不建 Job`, codes);
      const offForm = countingStream(8 * 1024 * 1024);
      const offJson = countingStream(1024 * 1024);
      const offCodes = [
        (await postStream(WRITER, p1, "multipart/form-data; boundary=x", offForm.stream)).status,
        (await postStream(WRITER, p1, "application/json", offJson.stream)).status,
      ];
      ok(offCodes.every((c) => c === 404) && offForm.st.pulls === 0 && offJson.st.pulls === 0, `开关关（${label}）：请求体一块都没读（分块上传的流一次都没被拉）`, { offCodes, pulls: [offForm.st.pulls, offJson.st.pulls] });
      on();
    }
    const plain = track(await postJson(WRITER, p1, paste(), { "content-type": "text/plain" }));
    ok(plain.status === 415 && (await intakeAudits(p1)).length === 0, "请求体不是 application/json 或 multipart/form-data：415，不存", plain);
    const evil = track(await postJson(WRITER, p1, paste(), { origin: "https://evil.example", host: "localhost" }));
    const sameSite = track(await postJson(WRITER, p1, paste(), { "sec-fetch-site": "same-site" }));
    const crossSite = track(await postJson(WRITER, p1, paste(), { "sec-fetch-site": "cross-site", origin: "http://localhost", host: "localhost" }));
    ok(
      evil.status === 403 && sameSite.status === 403 && crossSite.status === 403 && (await intakeAudits(p1)).length === 0 && filesOf(p1).length === 0,
      "不是本站页面发来的（Sec-Fetch-Site 是 same-site / cross-site，即使 Origin 对得上；没有这个头时 Origin 是别的站）：403，不存",
      [evil.status, sameSite.status, crossSite.status],
    );
    const cl = track(await postJson(WRITER, p1, paste("research_clauses")));
    ok(cl.status === 400 && cl.body.error === "这一支不收补页" && (await intakeAudits(p1)).length === 0, "条款一支：400「这一支不收补页」，不存", cl);
    const sales = track(await postJson(WRITER, pSales, paste()));
    ok(sales.status === 409 && (await intakeAudits(pSales)).length === 0, "不是招投标项目：409", sales);
    const short = track(await postJson(WRITER, p1, paste("research_prior_awards", "太短")));
    ok(short.status === 400 && /太短/.test(String(short.body.error)), "正文太短：400 写明哪一项", short);
    const badUrl = track(await postJson(WRITER, p1, paste("research_prior_awards", PASTE_TEXT, "javascript:alert(1)")));
    ok(badUrl.status === 400 && (await intakeAudits(p1)).length === 0, "网址不是 http / https：400", badUrl);

    /* ── 请求体按上限读：不靠 content-length ── */
    console.log("\n[请求体的上限（不靠声明的长度）]");
    const putsBefore = puts;
    const bigForm = countingStream(6 * 1024 * 1024);
    const tooBigForm = track(await postStream(WRITER, p1, "multipart/form-data; boundary=----qy", bigForm.stream));
    ok(
      tooBigForm.status === 413 && tooBigForm.body.error === "上传的内容太大（截图与 PDF 最多 4 MB），请只留有用的部分，或者把文字粘贴进来" && bigForm.st.sent < 6 * 1024 * 1024 && puts === putsBefore && (await intakeAudits(p1)).length === 0 && (await researchJobs(p1)).length === 0,
      "表单请求体没有 content-length、实际超过 4 MB 多：读到上限就停（没读完）、413 写明怎么办，没存文件、没写审计、没建 Job",
      { status: tooBigForm.status, sent: bigForm.st.sent, puts: puts - putsBefore },
    );
    const bigJson = countingStream(2 * 1024 * 1024);
    const tooBigJson = track(await postStream(WRITER, p1, "application/json", bigJson.stream));
    ok(
      tooBigJson.status === 413 && tooBigJson.body.error === "粘贴的内容太长（正文最多 5 万字），请只留有用的那一部分" && bigJson.st.sent < 2 * 1024 * 1024 && puts === putsBefore && (await intakeAudits(p1)).length === 0,
      "JSON 请求体没有 content-length、实际超过上限：读到上限就停、413，不存",
      { status: tooBigJson.status, sent: bigJson.st.sent },
    );
    const declared = track(await postJson(WRITER, p1, paste(), { "content-length": String(9 * 1024 * 1024) }));
    ok(declared.status === 413 && puts === putsBefore, "声明的长度就超了：不读、413", declared.status);

    /* ── 粘贴一页：还没有树 → 整棵树 ── */
    console.log("\n[粘贴一页：存放、审计、整棵树]");
    // Sec-Fetch-Site 是 same-origin：主路径只看它（代理后 host 写成什么都不影响）
    const s1 = track(await postJson(WRITER, p1, paste(), { origin: "http://localhost", host: "internal-proxy.example", "sec-fetch-site": "same-origin" }));
    const intake1 = String(s1.body.intakeId);
    ok(s1.status === 200 && s1.body.saved === true && s1.body.started === true && typeof s1.body.jobId === "string" && /开始重算/.test(String(s1.body.messageZh)), "粘贴：saved true、started true，接口给中文句", s1.body);
    const jobs1 = await researchJobs(p1);
    const meta1 = jobs1[0]!.metadata as Record<string, unknown>;
    ok(jobs1.length === 1 && meta1.researchTrigger === "human_page_intake" && meta1.researchBaseJobId === undefined && meta1.requestId === `page_intake:${intake1}`, "还没有树：建整棵树，发起方式 human_page_intake", meta1);
    const a1 = (await intakeAudits(p1))[0]!;
    const after1 = JSON.parse(String(a1.afterData)) as Record<string, unknown>;
    ok(
      a1.action === INTAKE_AUDIT_ACTION && a1.projectId === null && a1.targetType === "research_project" && a1.targetId === p1 && a1.userId === WRITER.id,
      "审计一行 research.page_intake：记在提交人名下、targetId 是项目号、不填项目号列",
      { projectId: a1.projectId, targetType: a1.targetType },
    );
    ok(
      after1.chars === PASTE_TEXT.length &&
        after1.sha256 === sha256Hex(PASTE_TEXT) &&
        after1.url === "https://portal.example-city.ca/award?id=77" &&
        after1.urlCleaned === true &&
        after1.kind === "paste" &&
        after1.branchKey === "research_prior_awards",
      "审计行有字数、哈希、清洗过的网址（会话号去掉）与方式",
      after1,
    );
    const auditText = JSON.stringify(a1);
    ok(!auditText.includes("PASTE-SECRET") && !auditText.includes("Acme Bins Ltd") && !auditText.includes("including delivery"), "审计行里找不到正文里的任何一句", after1);
    ok(
      JSON.stringify(Object.keys(after1).sort()) === JSON.stringify(["branchKey", "chars", "contentPath", "fileName", "filePath", "intakeId", "kind", "pages", "sha256", "title", "url", "urlCleaned", "v"]),
      "审计行只有约定的几项",
      Object.keys(after1),
    );
    const stored = files.get(textPath(p1, intake1));
    ok(stored !== undefined && JSON.parse(stored.body.toString("utf8")).text === PASTE_TEXT && filesOf(p1).length === 1 && after1.contentPath === textPath(p1, intake1), "正文只进私有文件存储（research-intake-text/<项目>/<补页号>/ 下一个 JSON，不在项目目录下）", after1.contentPath);
    // 文件代理不认这个开头：项目成员（只读的、能改的）经 /api/files 都取不到正文（未知前缀 404，连项目权限都不走）
    const viaFiles = async (u: { id: string; email: string; role: string }, path: string) => {
      const req = new NextRequest(`http://localhost/api/files/${path}`, { method: "GET", headers: { cookie: await cookieFor(u) } });
      return asCall(await filesRoute.GET(req, { params: Promise.resolve({ path: path.split("/") }) }));
    };
    const fr = await viaFiles(READER, textPath(p1, intake1));
    const fw = await viaFiles(WRITER, textPath(p1, intake1));
    const fGuarded = await viaFiles(READER, `projects/no-such-project-${fx.tag}/research-intake/${intake1}/original.png`);
    ok(
      fr.status === 404 && fw.status === 404 && fr.body.error === "文件不存在" && !fr.text.includes("PASTE-SECRET") && !fw.text.includes("PASTE-SECRET") && fGuarded.status === 403,
      "经 /api/files 取正文：只读成员与能改的人都 404（未知前缀，不走项目权限；对照：项目目录下的路径要过项目权限，403）",
      [fr.status, fw.status, fGuarded.status],
    );
    ok(!s1.text.includes("PASTE-SECRET"), "接口响应里没有正文");

    /* ── 有在查的树：409，什么都不存 ── */
    console.log("\n[有在查的树]");
    const busy = track(await postJson(WRITER, p1, paste("research_similar")));
    ok(busy.status === 409 && busy.body.error === "调研树还在查，等这一棵查完再补" && (await intakeAudits(p1)).length === 1 && filesOf(p1).length === 1 && (await researchJobs(p1)).length === 1, "同项目的调研树还在运行：409，没有新的审计行、文件与 Job", busy);
    // 注定被拒的不解析 PDF：一份解析不了的「PDF」在有在查的树时直接 409（不是「读不出来」的 400）
    const brokenPdf = new Blob([new TextEncoder().encode("%PDF-1.4\n this is not really a pdf")], { type: "application/pdf" });
    const busyPdf = track(await postForm(WRITER, p1, { branchKey: "research_similar", kind: "pdf", file: brokenPdf }));
    ok(busyPdf.status === 409 && busyPdf.body.error === "调研树还在查，等这一棵查完再补" && filesOf(p1).length === 1, "有在查的树时上传 PDF：先回 409，不读文件、不解析", busyPdf);
    const wBusy = track(await postJson(WRITER, p1, { action: "withdraw", intakeId: intake1 }));
    ok(wBusy.status === 409 && (await intakeAudits(p1)).length === 1, "有在查的树时撤回：409，不撤", wBusy);

    ok((await runToEnd(String(s1.body.jobId))) === "completed", "整棵树跑完");
    const priorCalls = modelPrompts.filter((x) => x.includes("INTAKE-MARK-PASTE"));
    ok(priorCalls.length === 1, "补页只交给了往期同标这一支、只交一次", priorCalls.length);
    const v1 = track(await view(WRITER, p1));
    const row1 = (v1.body.branches as Array<Record<string, unknown>>).find((b) => b.key === "research_prior_awards")!;
    const intakes1 = row1.intakes as Array<Record<string, unknown>>;
    ok(intakes1.length === 1 && intakes1[0]!.kind === "paste" && intakes1[0]!.byZh === "王经理" && intakes1[0]!.chars === PASTE_TEXT.length && intakes1[0]!.urlCleaned === true && intakes1[0]!.withdrawn === false, "读取接口：往期同标列出这一页补页（方式、提交人、字数、网址清洗过）", intakes1);
    const recs1 = (v1.body.verify as { records: Array<Record<string, unknown>> }).records;
    const man1 = recs1.find((r) => r.source === "manual");
    ok(man1 !== undefined && man1.status === "manual_unverified" && (man1.manual as Record<string, unknown>).byZh === "王经理", "这一支重算出一条「人工提供，未复读」的记录", man1);
    ok(!v1.text.includes("PASTE-SECRET"), "读取接口的整个响应里没有正文");
    ok((await roomPrior())?.recordCount === 1, "树干结论跟着变：情报室里往期同标有 1 条记录（补页那条）");
    const roView = track(await view(READER, p1));
    ok(roView.status === 200 && ((roView.body.branches as Array<Record<string, unknown>>).find((b) => b.key === "research_prior_awards")!.intakes as unknown[]).length === 1, "只能看的人也看得到补页列表（项目读权限）");

    /* ── 截图：抄录 ── */
    console.log("\n[截图]");
    const shotShort = track(await postForm(WRITER, p1, { branchKey: "research_prior_awards", kind: "screenshot", file: PNG, transcription: "合同额 96000" }));
    ok(shotShort.status === 400 && /抄下图里的要点/.test(String(shotShort.body.error)) && (await intakeAudits(p1)).length === 1 && filesOf(p1).length === 1, "截图的抄录不到 20 字：400 写明要抄下要点，不存", shotShort);
    const fake = new Blob([new TextEncoder().encode("<svg onload=alert(1)>")], { type: "image/png" });
    const shotFake = track(await postForm(WRITER, p1, { branchKey: "research_prior_awards", kind: "screenshot", file: fake, transcription: SHOT_TEXT }));
    ok(shotFake.status === 400 && filesOf(p1).length === 1, "文件头不是图片（改了类型的 SVG）：400，不存", shotFake);
    const shot = track(await postForm(WRITER, p1, { branchKey: "research_prior_awards", kind: "screenshot", file: PNG, transcription: SHOT_TEXT, url: "" }));
    const intake2 = String(shot.body.intakeId);
    ok(shot.status === 200 && shot.body.saved === true && shot.body.started === true, "截图加抄录：收下并开始重算", shot.body);
    const jobs2 = await researchJobs(p1);
    const meta2 = jobs2[jobs2.length - 1]!.metadata as Record<string, unknown>;
    ok(jobs2.length === 2 && meta2.researchTrigger === "human_page_intake" && meta2.researchBaseJobId === String(s1.body.jobId) && meta2.researchRerunBranch === "research_prior_awards", "有树：在最新一棵上重新查这一支，发起方式是 human_page_intake，不是 human_rerun", meta2);
    ok(files.has(`projects/${p1}/research-intake/${intake2}/original.png`) && files.get(`projects/${p1}/research-intake/${intake2}/original.png`)!.contentType === "image/png", "原图存进私有文件存储");
    const after2 = JSON.parse(String((await intakeAudits(p1))[1]!.afterData)) as Record<string, unknown>;
    ok(after2.kind === "screenshot" && after2.url === null && after2.filePath === `projects/${p1}/research-intake/${intake2}/original.png` && !JSON.stringify(after2).includes("Delta"), "截图的审计行：没有网址、有原文件路径、没有抄录", after2);
    ok((await runToEnd(String(shot.body.jobId))) === "completed", "重查树跑完");
    const v2 = track(await view(WRITER, p1));
    const in2 = ((v2.body.branches as Array<Record<string, unknown>>).find((b) => b.key === "research_prior_awards")!.intakes as Array<Record<string, unknown>>);
    const shotView = in2.find((x) => x.intakeId === intake2)!;
    ok(in2.length === 2 && shotView.kind === "screenshot" && shotView.fileUrl === `/api/files/projects/${p1}/research-intake/${intake2}/original.png`, "补了一页粘贴、一页截图：往期同标两页补页，截图那页有原文件地址", in2);
    const recs2 = (v2.body.verify as { records: Array<Record<string, unknown>> }).records;
    const shotRec = recs2.find((r) => (r.manual as Record<string, unknown> | null)?.intakeId === intake2);
    ok(
      shotRec !== undefined && (shotRec.manual as Record<string, unknown>).screenshot === true && (shotRec.manual as Record<string, unknown>).fileUrl === shotView.fileUrl && shotRec.status === "manual_unverified",
      "截图来的记录：标截图、给原图地址、「人工提供，未复读」",
      shotRec,
    );
    ok(recs2.some((r) => (r.manual as Record<string, unknown> | null)?.intakeId === intake1), "重查树里粘贴那一页也照样读到（同一支的有效补页都读）");
    ok(!v2.text.includes("PASTE-SECRET") && !v2.text.includes("SHOT-SECRET"), "整个响应里没有正文与抄录（只有 ≤200 字的摘录）");
    ok((await roomPrior())?.recordCount === 2, "树干结论跟着变：往期同标 2 条（粘贴一条、截图一条）");
    // 存储里的正文被改过（哈希对不上）：分支与核对都当这一页不存在
    const shotPath = textPath(p1, intake2);
    const original = files.get(shotPath)!;
    files.set(shotPath, { ...original, body: Buffer.from(original.body.toString("utf8").replace("$96,000", "$69,000"), "utf8") });
    const tampered = await loadBranchIntakePages(ORG, p1, "research_prior_awards");
    const pagesTampered = tampered.pages;
    const textsTampered = await loadIntakeTexts(ORG, p1, [intake1, intake2]);
    ok(
      pagesTampered.map((x) => x.intakeId).join() === intake1 && tampered.validCount === 2 && textsTampered.get(intake2)?.status === "unreadable" && textsTampered.get(intake1)?.status === "ok",
      "正文被改过、哈希对不上：这一页当不存在（分支不读、核对记读不出来）；有效页数仍按审计索引算",
      { pages: pagesTampered.map((x) => x.intakeId), t: [...textsTampered.entries()].map(([k, v]) => [k, v.status]) },
    );
    files.set(shotPath, original);
    ok((await loadIntakeTexts(ORG, pOtherProbe, [intake1])).get(intake1)?.status === "unreadable", "按别的项目读这一页的正文：读不到（只认本项目的）");

    /* ── PDF ── */
    console.log("\n[PDF]");
    const scanned = buildPdf(["", ""]);
    const pdfScan = track(await postForm(WRITER, p1, { branchKey: "research_similar", kind: "pdf", file: new Blob([new Uint8Array(scanned)], { type: "application/pdf" }) }));
    ok(pdfScan.status === 400 && pdfScan.body.error === "这份 PDF 没有文字层，请改用截图并抄下要点" && (await intakeAudits(p1)).length === 2, "扫描件 PDF：400，不存", pdfScan);
    const pdf = track(await postForm(WRITER, p1, { branchKey: "research_similar", kind: "pdf", file: new Blob([new Uint8Array(twoPagesPdf)], { type: "application/pdf" }), url: "https://buyandsell.gc.ca/x" }));
    const intake3 = String(pdf.body.intakeId);
    ok(pdf.status === 200 && pdf.body.saved === true, "有文字的 PDF：收下", pdf.body);
    const pdfText = JSON.parse(files.get(textPath(p1, intake3))!.body.toString("utf8")).text as string;
    ok(/〔第 1 页〕[\s\S]*INTAKE-MARK-PDF[\s\S]*〔第 2 页〕[\s\S]*Gamma Ltd/.test(pdfText), "存下的正文按「〔第 1 页〕」「〔第 2 页〕」分页", pdfText.slice(0, 200));
    const after3 = JSON.parse(String((await intakeAudits(p1))[2]!.afterData)) as Record<string, unknown>;
    ok(after3.kind === "pdf" && after3.pages === 2 && after3.fileName === "upload.bin", "PDF 的审计行有页数与清洗过的原文件名", after3);
    ok((await runToEnd(String(pdf.body.jobId))) === "completed", "重查树跑完");
    const vPdf = track(await view(WRITER, p1));
    const pdfRec = (vPdf.body.verify as { records: Array<Record<string, unknown>> }).records.find((r) => (r.manual as Record<string, unknown> | null)?.intakeId === intake3);
    ok(pdfRec !== undefined && pdfRec.status === "verified" && (vPdf.body.summary as { verifiedCount: number }).verifiedCount >= 1, "PDF → 记录 →（政府网址、口径写明）已核实：端到端", pdfRec);
    const many = buildPdf(Array.from({ length: 55 }, (_, i) => `BT /F1 12 Tf 72 720 Td (page ${i + 1} text here) Tj ET`));
    const { extractIntakePdfPages } = await import("@/lib/tender-research-tree/intake-store");
    const ex = await extractIntakePdfPages(many);
    ok(ex.totalPages === 55 && ex.pages.length === 50 && ex.pages[49]!.contentText.includes("page 50"), "PDF 一页一页只取前 50 页", { t: ex.totalPages, n: ex.pages.length });

    /* ── 上限 ── */
    console.log("\n[上限]");
    for (let i = 0; i < 5; i++) {
      await writeIntakeAudit(db, {
        orgId: ORG,
        userId: WRITER.id,
        projectId: p1,
        data: {
          v: 1,
          intakeId: `ri_cap${i}0000000000`,
          branchKey: "research_wave2_relaxed",
          kind: "paste",
          url: "https://x.example.ca/a",
          urlCleaned: false,
          title: null,
          chars: 30,
          sha256: "0".repeat(64),
          contentPath: textPath(p1, `ri_cap${i}0000000000`),
          filePath: null,
          fileName: null,
          pages: null,
        },
      });
    }
    const before6 = { a: (await intakeAudits(p1)).length, f: filesOf(p1).length, j: (await researchJobs(p1)).length };
    const sixth = track(await postJson(WRITER, p1, paste("research_wave2_relaxed")));
    ok(sixth.status === 400 && sixth.body.error === "这一支最多补 5 页，请先撤回一页" && (await intakeAudits(p1)).length === before6.a && filesOf(p1).length === before6.f && (await researchJobs(p1)).length === before6.j, "一支已有 5 页有效补页时再提交：400，不存", sixth);

    /* ── 撤回 ── */
    console.log("\n[撤回]");
    const ghost = track(await postJson(WRITER, p1, { action: "withdraw", intakeId: "ri_nosuch000000000" }));
    ok(ghost.status === 404 && ghost.body.error === "找不到这一页补页", "撤回一页不存在的补页：404", ghost);
    const cross = track(await postJson(WRITER, pOther, { action: "withdraw", intakeId: intake1 }));
    ok(cross.status === 404 && (await intakeAudits(p1)).filter((a) => a.action === INTAKE_WITHDRAW_AUDIT_ACTION).length === 0, "拿别的项目的补页号来撤回：404", cross);
    const roW = track(await postJson(READER, p1, { action: "withdraw", intakeId: intake1 }));
    ok(roW.status === 403, "只能看的人撤回：403");
    for (const [label, setOff] of offModes) {
      setOff();
      const c = track(await postJson(WRITER, p1, { action: "withdraw", intakeId: intake1 }));
      ok(c.status === 404 && (await intakeAudits(p1)).filter((a) => a.action === INTAKE_WITHDRAW_AUDIT_ACTION).length === 0, `开关关（${label}）：撤回 404，不撤`);
      on();
    }
    const jobsBeforeW = (await researchJobs(p1)).length;
    const promptsBefore = modelPrompts.length;
    const w = track(await postJson(WRITER, p1, { action: "withdraw", intakeId: intake1 }));
    ok(w.status === 200 && w.body.withdrawn === true && w.body.changed === true && w.body.started === true, "撤回往期同标的那页粘贴：收下并开始重算", w.body);
    const wRow = (await intakeAudits(p1)).find((a) => a.action === INTAKE_WITHDRAW_AUDIT_ACTION)!;
    ok(wRow && wRow.projectId === null && JSON.parse(String(wRow.afterData)).intakeId === intake1, "多一行撤回审计（不填项目号列）");
    const jobsW = await researchJobs(p1);
    const metaW = jobsW[jobsW.length - 1]!.metadata as Record<string, unknown>;
    ok(jobsW.length === jobsBeforeW + 1 && metaW.researchTrigger === "human_page_intake" && metaW.researchRerunBranch === "research_prior_awards", "撤回后为这一支建一棵重查树（发起方式 human_page_intake）", metaW);
    ok(!files.has(textPath(p1, intake1)) && files.has(textPath(p1, intake2)), "撤回时删掉这一页的正文（别的页不动）");
    ok((await runToEnd(jobsW[jobsW.length - 1]!.id)) === "completed", "重查树跑完");
    const newPrompts = modelPrompts.slice(promptsBefore);
    ok(!newPrompts.some((x) => x.includes("INTAKE-MARK-PASTE")) && newPrompts.some((x) => x.includes("INTAKE-MARK-SHOT")), "新树里这一支不再读撤回的那一页（另一页照读）");
    const vW = track(await view(WRITER, p1));
    const inW = ((vW.body.branches as Array<Record<string, unknown>>).find((b) => b.key === "research_prior_awards")!.intakes as Array<Record<string, unknown>>);
    ok(inW.find((x) => x.intakeId === intake1)?.withdrawn === true && inW.find((x) => x.intakeId === intake2)?.withdrawn === false, "补页列表里撤回的那页标已撤回", inW);
    ok((await roomPrior())?.recordCount === 1, "树干结论跟着变：撤回后往期同标回到 1 条（只剩截图那条）");
    const { intakeViewsOf } = await import("@/lib/tender-research-tree/view");
    const { loadProjectIntakeIndex } = await import("@/lib/tender-research-tree/intake-store");
    const idx = await loadProjectIntakeIndex(ORG, p1);
    const shotEntry = idx.find((e) => e.intakeId === intake2)!;
    const asWithdrawn = intakeViewsOf([{ ...shotEntry, withdrawn: true, withdrawnAt: new Date().toISOString() }], new Map()).get("research_prior_awards")![0]!;
    ok(asWithdrawn.fileUrl === null && intakeViewsOf([shotEntry], new Map()).get("research_prior_awards")![0]!.fileUrl !== null, "撤回了的截图不再给原图地址（原文件已删）");
    const again = track(await postJson(WRITER, p1, { action: "withdraw", intakeId: intake1 }));
    ok(again.status === 200 && again.body.changed === false && (await intakeAudits(p1)).filter((a) => a.action === INTAKE_WITHDRAW_AUDIT_ACTION).length === 1, "再撤回一次：不再写、不再重算", again.body);

    /* ── 与 TREE-5 合起来：停在中途整组退回、补页记录按指纹剔除 ── */
    console.log("\n[补页与整组退回、补页记录按指纹剔除（与 TREE-5 合起来）]");
    const { RECORD_EXCLUDED_ACTION } = await import("@/lib/tender-research-tree/exclusions");
    const { productionStore } = await import("@/lib/tender-research-tree/deps");
    type Rec = Record<string, unknown> & { manual?: Record<string, unknown> | null };
    const priorRow = (c: Call) => (c.body.branches as Array<Record<string, unknown>>).find((b) => b.key === "research_prior_awards")!;
    const recsOf = (c: Call) => (c.body.verify as { records: Rec[] }).records;
    const PNG2 = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6])], { type: "image/png" });
    const shotAgain = track(await postForm(WRITER, p1, { branchKey: "research_prior_awards", kind: "screenshot", file: PNG2, transcription: SHOT_TEXT }));
    const intake4 = String(shotAgain.body.intakeId);
    const stoppedJob = String(shotAgain.body.jobId);
    ok(shotAgain.status === 200 && shotAgain.body.started === true, "准备：同样内容的截图再补一页，开始重算", shotAgain.body);
    const stop = track(await postTree(WRITER, p1, { action: "cancel", jobId: stoppedJob }));
    ok(stop.status === 200 && stop.body.cancelled === true, "这棵重查树还没跑完就停了", stop.body);
    const vStop = track(await view(WRITER, p1));
    const rowStop = priorRow(vStop);
    const inStop = rowStop.intakes as Array<Record<string, unknown>>;
    ok(
      rowStop.inherited === true && inStop.some((x) => x.intakeId === intake4 && x.withdrawn === false) && inStop.some((x) => x.intakeId === intake2 && x.withdrawn === false),
      "停在中途、往期同标整组退回上一次：这一行照样列出本项目给它的补页（含刚补、还没用上的那页）",
      { inherited: rowStop.inherited, intakes: inStop.map((x) => x.intakeId) },
    );
    ok(
      inStop.find((x) => x.intakeId === intake4)?.unusedZh === "还没用上（这一次没查完，点「重新查」）" && !inStop.find((x) => x.intakeId === intake2)?.unusedZh && !inStop.find((x) => x.intakeId === intake1)?.unusedZh,
      "刚补、没用上的那页标「还没用上（这一次没查完，点「重新查」）」；上一次用上的、撤回的不标",
      inStop.map((x) => [x.intakeId, x.unusedZh ?? null]),
    );
    const recsStop = recsOf(vStop);
    const shotStop = recsStop.find((r) => r.manual?.intakeId === intake2);
    ok(
      shotStop !== undefined && shotStop.manual!.fileUrl === shotView.fileUrl && shotStop.status === "manual_unverified" && !recsStop.some((r) => r.manual?.intakeId === intake4),
      "退回时证据表显示上一次的补页记录（提交人、原图地址照给），没用上的那页不出记录",
      recsStop.map((r) => [r.source, r.manual?.intakeId ?? null]),
    );
    const exc = track(await postTree(WRITER, p1, { action: "exclude_record", jobId: stoppedJob, recordId: shotStop!.recordId, reason: "截图抄错了" }));
    const exRow = await db.auditLog.findFirst({ where: { orgId: ORG, targetId: stoppedJob, action: RECORD_EXCLUDED_ACTION }, orderBy: { createdAt: "desc" } });
    const exAfter = exRow ? (JSON.parse(String(exRow.afterData)) as Record<string, unknown>) : {};
    ok(
      exc.status === 200 && exc.body.excluded === true && exAfter.recordId === shotStop!.recordId && /^[0-9a-f]{32}$/.test(String(exAfter.fingerprint)),
      "停下后剔除页面上那条补页记录：按显示的那一份记下内容指纹",
      { exc: exc.body, exAfter },
    );
    const vEx = track(await view(WRITER, p1));
    ok(recsOf(vEx).find((r) => r.recordId === shotStop!.recordId)?.excluded === true, "读取接口：这条补页记录标已剔除");
    const rr = track(await postTree(WRITER, p1, { action: "rerun_branch", jobId: stoppedJob, branchKey: "research_prior_awards" }));
    ok(rr.status === 200 && typeof rr.body.jobId === "string" && (await runToEnd(String(rr.body.jobId))) === "completed", "再点「重新查」往期同标：跑完", rr.body);
    const vRe = track(await view(WRITER, p1));
    ok(!(priorRow(vRe).intakes as Array<Record<string, unknown>>).some((x) => x.unusedZh), "再重查跑完：补页都用上了，不再标「还没用上」");
    const rec4 = recsOf(vRe).find((r) => r.manual?.intakeId === intake4);
    const rec2 = recsOf(vRe).find((r) => r.manual?.intakeId === intake2);
    ok(
      rec4 !== undefined && rec4.recordId !== shotStop!.recordId && rec4.excluded === true && rec2?.excluded === true && (rec4.exclusion as Record<string, unknown> | null)?.byZh === "王经理",
      "新树里另一页补页抄来的同样内容（记录号不同）：按指纹跨树照样剔除，标剔除人",
      recsOf(vRe).map((r) => [r.recordId, r.manual?.intakeId ?? null, r.excluded]),
    );
    const step4 = await db.agentRunStep.findFirst({ where: { orgId: ORG, runId: String(rr.body.jobId), stepKey: "research_prior_awards" }, select: { outputJson: true } });
    const raw4 = ((step4?.outputJson as { researchHandoff?: { records?: Array<Record<string, unknown>> } } | null)?.researchHandoff?.records ?? []).find(
      (r) => (r.intake as Record<string, unknown> | undefined)?.intakeId === intake4,
    );
    const isEx = await productionStore.loadExclusionCheck!(ORG, p1);
    ok(raw4 !== undefined && isEx(raw4 as never), "第二波分叉用的剔除判定（研究库）对这条补页记录也认（不让它压住第二波）");

    /* ── 存好了而发起失败 ── */
    console.log("\n[存好了而发起失败、存文件出错、没配文件存储]");
    // 别的请求正拿着发起服务那把项目级咨询锁（正在发起这个项目的调研树）：补页不存，409
    const { researchStartLockKey } = await import("@/lib/tender-research-tree/start");
    const locked = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${researchStartLockKey(ORG, p2)}))`;
        return track(await postJson(WRITER, p2, paste("research_similar")));
      },
      { timeout: 30_000 },
    );
    ok(locked.status === 409 && locked.body.error === "正在开始调研，请稍后再补" && (await intakeAudits(p2)).length === 0 && filesOf(p2).length === 0, "正在发起同一项目（锁被拿着）：409，审计与文件都没留下", locked);
    const savedAllow = process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST;
    process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = "nobody";
    let notStarted: Call;
    try {
      notStarted = track(await postJson(WRITER, p2, paste("research_similar")));
    } finally {
      process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = savedAllow;
    }
    ok(
      notStarted.status === 200 && notStarted.body.saved === true && notStarted.body.started === false && /重算没开始：.+；可以点「重新查」/.test(String(notStarted.body.messageZh)) && (await intakeAudits(p2)).length === 1,
      "运行时不让建：这一页已收下，写明重算没开始的原因与「重新查」",
      notStarted.body,
    );
    __setIntakeFileStoreForTest({ ...memoryStore, put: async () => Promise.reject(new Error(`disk full while writing ${PASTE_TEXT}`)) });
    const broken = track(await postJson(WRITER, p2, paste("research_wave2_full")));
    ok(broken.status === 500 && broken.body.error === "这一页没有存下来，请稍后重试" && !broken.text.includes("PASTE-SECRET") && !broken.text.includes("disk full") && (await intakeAudits(p2)).length === 1, "存文件出错：固定的中文句，响应里没有正文与原始错误，不写审计", broken);
    __setIntakeFileStoreForTest({ ...memoryStore, configured: () => false });
    const noStore = track(await postJson(WRITER, p2, paste("research_wave2_full")));
    ok(noStore.status === 503 && noStore.body.error === "这个环境没有配置文件存储，暂时不能补页", "没配文件存储：503", noStore);
    __setIntakeFileStoreForTest(memoryStore);

    /* ── 没有树时撤回：只记审计、不发起 ── */
    console.log("\n[没有树时撤回、复用了查别的支的树]");
    process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = "nobody";
    let s3: Call;
    try {
      s3 = track(await postJson(WRITER, p3, paste("research_similar")));
    } finally {
      process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = savedAllow;
    }
    ok(s3.status === 200 && s3.body.started === false && (await researchJobs(p3)).length === 0, "准备：p3 收下一页、没有树");
    const w3 = track(await postJson(WRITER, p3, { action: "withdraw", intakeId: s3.body.intakeId }));
    ok(w3.status === 200 && w3.body.changed === true && w3.body.started === false && w3.body.messageZh === "已撤回这一页" && (await researchJobs(p3)).length === 0 && filesOf(p3).length === 0, "没有树时撤回：只记审计、不建树，正文删掉", w3.body);
    // 复用了别人刚建的、在查别的支的树：照实说这次没用上
    const r0 = track(await postJson(WRITER, pRace, paste("research_similar")));
    ok(r0.status === 200 && (await runToEnd(String(r0.body.jobId))) === "completed", "准备：pRace 有一棵查完的树");
    const { startResearchTree } = await import("@/lib/tender-research-tree/start");
    const runDelegate = db.agentRun as unknown as { findFirst: (args: Record<string, unknown>) => Promise<unknown> };
    const realFindFirst = runDelegate.findFirst.bind(runDelegate);
    let armed = true;
    let otherJob: string | null = null;
    runDelegate.findFirst = async (args) => {
      if (armed && args && "orderBy" in args && !("status" in ((args.where as Record<string, unknown>) ?? {}))) {
        // 补页存好、发起之前，别人点了另一支的「重新查」
        armed = false;
        const base = (await realFindFirst({ where: { orgId: ORG, AND: [{ metadata: { path: ["researchProjectId"], equals: pRace } }] }, orderBy: { createdAt: "desc" }, select: { id: true } })) as { id: string };
        const o = await startResearchTree({ orgId: ORG, projectId: pRace, userId: WRITER.id, role: WRITER.role, trigger: "human_rerun", rerun: { baseJobId: base.id, branchKey: "research_wave2_relaxed" } });
        otherJob = o.ok ? o.jobId : null;
      }
      return realFindFirst(args);
    };
    let raced: Call;
    try {
      raced = track(await postJson(WRITER, pRace, paste("research_prior_awards")));
    } finally {
      runDelegate.findFirst = realFindFirst;
    }
    ok(
      otherJob !== null && raced.status === 200 && raced.body.jobId === otherJob && raced.body.messageZh === "这一页已收下，但调研树正在查别的支，这次没用上；查完后点「重新查」",
      "复用了正在查别的支的树：照实说这次没用上，查完后点「重新查」",
      raced.body,
    );
    if (otherJob) await runToEnd(otherJob);
    const vRace = track(await view(WRITER, pRace));
    const raceIntakes = ((vRace.body.branches as Array<Record<string, unknown>>).find((b) => b.key === "research_prior_awards")!.intakes as Array<Record<string, unknown>>);
    ok(raceIntakes.length === 1 && raceIntakes[0]!.unusedZh === "还没用上（点「重新查」）", "复用了查别的支的树、查完后：这页标「还没用上（点「重新查」）」", raceIntakes);

    /* ── 撤回后重算停下 / 没发起成：撤回那一页的记录不再「已核实」、不进区间（读取时即刻生效） ── */
    console.log("\n[撤回后重算停下或没发起成：读取时这一页的记录记未能核对、移出区间]");
    type GovRec = Record<string, unknown> & { manual?: Record<string, unknown> | null; reasonsZh?: string[] };
    const govRecs = (c: Call) => (c.body.verify as { records: GovRec[] }).records;
    const rangesOfView = (c: Call) => ((c.body.summary as { ranges?: Array<Record<string, unknown>> } | null)?.ranges ?? []).map((r) => `${r.min}–${r.max}/${r.median}/${r.count}`);
    async function threeGovPages(projectId: string): Promise<string[]> {
      const ids: string[] = [];
      for (const g of GOV_PAGES) {
        const c = track(await postJson(WRITER, projectId, { branchKey: "research_prior_awards", url: g.url, title: `Award notice ${g.n}`, text: g.text }));
        ids.push(String(c.body.intakeId));
        if (c.status !== 200 || (await runToEnd(String(c.body.jobId))) !== "completed") return [];
      }
      return ids;
    }
    const govIds = await threeGovPages(pGov);
    const vGov = track(await view(WRITER, pGov));
    const verifiedGov = govRecs(vGov).filter((r) => r.source === "manual" && r.status === "verified");
    ok(govIds.length === 3 && verifiedGov.length === 3 && JSON.stringify(rangesOfView(vGov)) === JSON.stringify(["21.00–25.00/23.00/3"]), "准备：三页政府网址的补页都已核实，建议区间 21.00–25.00、中位 23.00", { n: verifiedGov.length, ranges: rangesOfView(vGov) });
    const wGov = track(await postJson(WRITER, pGov, { action: "withdraw", intakeId: govIds[1] }));
    ok(wGov.status === 200 && wGov.body.started === true, "撤回单价 23.00 的那一页：开始重算", wGov.body);
    const stopGov = track(await postTree(WRITER, pGov, { action: "cancel", jobId: String(wGov.body.jobId) }));
    ok(stopGov.status === 200, "这棵重查树没跑就停了");
    const vGovStop = track(await view(WRITER, pGov));
    const gone = govRecs(vGovStop).find((r) => r.manual?.intakeId === govIds[1]);
    ok(
      gone !== undefined && gone.status === "unverifiable" && (gone.reasonsZh ?? []).some((x) => x.includes("这一页补页已经撤回")) && gone.unitPrice === "23.00",
      "重算停下、整组退回上一次：撤回那一页的记录记「未能核对」，原因写这一页补页已经撤回",
      gone,
    );
    ok(
      rangesOfView(vGovStop).length === 0 && (vGovStop.body.summary as { verifiedCount: number }).verifiedCount === 2 && govRecs(vGovStop).filter((r) => r.status === "verified").length === 2,
      "它移出建议区间：只剩两条已核实，不到 3 笔，不出区间",
      { ranges: rangesOfView(vGovStop), verified: (vGovStop.body.summary as { verifiedCount: number }).verifiedCount },
    );
    // 运行时关着（后台跑不了 Job）：撤回了，重算没发起成
    const govIds2 = await threeGovPages(pGov2);
    const vGov2 = track(await view(WRITER, pGov2));
    ok(govIds2.length === 3 && JSON.stringify(rangesOfView(vGov2)) === JSON.stringify(["21.00–25.00/23.00/3"]), "准备：另一个项目同样三页、区间 21.00–25.00", rangesOfView(vGov2));
    const keepAllow = process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST;
    process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = "nobody";
    let wGov2: Call;
    try {
      wGov2 = track(await postJson(WRITER, pGov2, { action: "withdraw", intakeId: govIds2[1] }));
    } finally {
      process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = keepAllow;
    }
    const vGov2W = track(await view(WRITER, pGov2));
    const gone2 = govRecs(vGov2W).find((r) => r.manual?.intakeId === govIds2[1]);
    ok(
      wGov2.status === 200 && wGov2.body.changed === true && wGov2.body.started === false && gone2?.status === "unverifiable" && (gone2.reasonsZh ?? []).some((x) => x.includes("这一页补页已经撤回")) && rangesOfView(vGov2W).length === 0,
      "后台跑不了 Job、重算没发起成：撤回那一页的记录同样记未能核对、移出区间（不出 21.00–25.00）",
      { w: wGov2.body, status: gone2?.status, ranges: rangesOfView(vGov2W) },
    );
    const withdrawnSet = await productionStore.loadWithdrawnIntakeIds!(ORG, pGov2);
    ok(withdrawnSet.has(govIds2[1]!) && !withdrawnSet.has(govIds2[0]!), "研究库给第二波分叉的撤回名单里有这一页（来自它的记录不算查到了）");

    // 补页的审计索引读不出来（撤回了哪几页不知道）：显示的结果里有补页记录 → 整个核对视图兜底，不把撤回了的那条冒充成已核实
    const plainStart = await startResearchTree({ orgId: ORG, projectId: pPlain, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    ok(plainStart.ok && (await runToEnd(plainStart.ok ? plainStart.jobId : "")) === "completed", "准备：一个没有补页的项目跑完一棵树");
    const auditDelegate = db.auditLog as unknown as { findMany: (args: { where?: { action?: { in?: unknown[] } } }) => Promise<unknown> };
    const realAuditFindMany = auditDelegate.findMany.bind(auditDelegate);
    let indexReads = 0;
    auditDelegate.findMany = async (args) => {
      if (args?.where?.action?.in?.includes(INTAKE_AUDIT_ACTION)) {
        indexReads += 1;
        throw new Error("audit index unavailable (injected)");
      }
      return realAuditFindMany(args);
    };
    let vBroken: Call;
    let vPlainBroken: Call;
    try {
      vBroken = track(await view(WRITER, pGov));
      vPlainBroken = track(await view(WRITER, pPlain));
    } finally {
      auditDelegate.findMany = realAuditFindMany;
    }
    const brokenVerify = vBroken.body.verify as { state: string; messageZh?: string; records: GovRec[] };
    ok(
      vBroken.status === 200 &&
        indexReads >= 1 &&
        brokenVerify.state === "stopped" &&
        brokenVerify.messageZh === "核对结果暂时读不出来，请稍后再试" &&
        brokenVerify.records.length === 0 &&
        rangesOfView(vBroken).length === 0 &&
        !vBroken.text.includes("21.00–25.00"),
      "补页的审计索引读不出来、显示的结果里有补页记录：核对视图整个兜底成「核对结果暂时读不出来」，不出区间（不把撤回了的那条当成已核实）",
      { state: brokenVerify.state, n: brokenVerify.records.length, ranges: rangesOfView(vBroken) },
    );
    ok(
      ((vBroken.body.branches as Array<Record<string, unknown>>).find((b) => b.key === "research_prior_awards")?.intakes as unknown[] | undefined)?.length === 0 &&
        (vBroken.body.branches as unknown[]).length > 0,
      "补页列表读不出来就是空的，每支一行照样显示",
    );
    const plainVerify = vPlainBroken.body.verify as { state: string };
    ok(vPlainBroken.status === 200 && plainVerify.state !== "stopped", "没有补页记录的项目：索引读不出来也不连累核对视图", plainVerify.state);

    /* ── 补页页面的项目列表 ── */
    console.log("\n[补页页面的项目列表]");
    const { listIntakeProjects, resolveIntakeOrgId } = await import("@/lib/tender-research-tree/intake-store");
    const listed = await listIntakeProjects({ id: WRITER.id, role: WRITER.role }, ORG);
    ok(projectIds.filter((id) => id !== pSales).every((id) => listed.some((x) => x.id === id)) && !listed.some((x) => x.id === pSales) && listed.every((x) => Object.keys(x).sort().join() === "id,name"), "能改的人：列出本组织的招投标项目（只给编号与名字），不列别的业务", listed.length);
    ok((await listIntakeProjects({ id: READER.id, role: READER.role }, ORG)).length === 0, "只读的项目成员：一个都不列（不能补）");
    ok((await resolveIntakeOrgId({ id: WRITER.id, role: WRITER.role, activeOrgId: null })) === ORG, "只有一家组织：当前组织就是它");
    const { decideIntakePage } = await import("@/lib/tender-research-tree/intake-store");
    const projectDelegate = db.project as unknown as { findMany: (args: unknown) => Promise<unknown> };
    const realFindMany = projectDelegate.findMany.bind(projectDelegate);
    let projectQueries = 0;
    let userLoads = 0;
    projectDelegate.findMany = async (args) => ((projectQueries += 1), realFindMany(args));
    const loadUser = async (id: string) => ((userLoads += 1), { id, role: WRITER.role, status: "active", activeOrgId: null });
    try {
      for (const [label, setOff] of offModes) {
        setOff();
        projectQueries = 0;
        userLoads = 0;
        const d = await decideIntakePage(WRITER.id, { loadUser });
        ok(d.kind === "not_found" && projectQueries === 0 && (label === "开了但组织不在名单" || userLoads === 0), `补页页面开关关（${label}）：找不到页面，没查项目${label === "开了但组织不在名单" ? "" : "、没读用户"}`, { d, projectQueries, userLoads });
        on();
      }
      const okPage = await decideIntakePage(WRITER.id, { loadUser });
      ok(okPage.kind === "ok" && okPage.projects.some((x) => x.id === p1), "开关开：给能补页的项目列表");
      ok((await decideIntakePage(null, { loadUser })).kind === "login" && (await decideIntakePage(WRITER.id, { loadUser: async () => null })).kind === "login", "没登录或账号读不到：去登录");
    } finally {
      projectDelegate.findMany = realFindMany;
    }

    /* ── 整库只多审计行与 Job ── */
    console.log("\n[整库只多审计行与 Job]");
    const after = await tableCounts();
    ok(after.get("ProjectDocument") === snapshot.get("ProjectDocument"), "没有建任何项目文件（补页不进标书包）");
    ok(after.get("Notification") === snapshot.get("Notification") && after.get("PendingAction") === snapshot.get("PendingAction"), "没有通知、没有待批卡");
    const other = await db.auditLog.findMany({ where: { orgId: ORG, targetId: { in: projectIds } }, select: { action: true } });
    ok(other.every((a) => a.action === INTAKE_AUDIT_ACTION || a.action === INTAKE_WITHDRAW_AUDIT_ACTION), "以项目为目标的审计行只有补页与撤回两种", [...new Set(other.map((a) => a.action))]);
    ok(allResponses.every((t) => !t.includes("PASTE-SECRET") && !t.includes("SHOT-SECRET")), "所有接口响应里都没有正文与抄录");
    const changed = [...after.entries()].filter(([t, n]) => snapshot.get(t) !== n).map(([t, n]) => `${t}:${snapshot.get(t) ?? 0}→${n}`);
    // 运行时建 Job、跑 Job 时自己写的表：AgentRun*（Job、步骤、事件、核验）、AgentSession（建 Job 时的会话）、
    // CapabilityQuotaReservation（每次跑的额度占用）；补页的代码一张都不碰
    const allowedChange = (entry: string) => /^(AuditLog|AgentRun[A-Za-z]*|AgentSession|CapabilityQuotaReservation):/.test(entry);
    ok(changed.length > 0 && changed.every(allowedChange), "整库快照：除审计行与运行时的 Job 表外，每张表的行数都没变", changed);
  } finally {
    __setResearchTreeDepsForTest(null);
    __setIntakeFileStoreForTest(null);
    await db.agentRun.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => undefined);
    await db.bidIntelligenceRoom.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.projectMember.deleteMany({ where: { projectId: { in: projectIds } } }).catch(() => undefined);
    await db.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => undefined);
    await cleanupWorkforceFixture(fx);
  }

  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
