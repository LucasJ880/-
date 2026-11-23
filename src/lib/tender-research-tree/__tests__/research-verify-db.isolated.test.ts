/**
 * TREE-4 核对：真实 DB（隔离库）——读取接口的核对视图与建议区间、人工剔除 / 恢复（写权限守卫、开关关 404、
 * 记录号校验、审计一行、同状态不写、即刻重算区间、不改步骤结果与情报室）、没有核对一步的旧单。
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-research-tree/__tests__/research-verify-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不发任何外部请求。
 */

import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 TREE-4 核对 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "TREE-4 research verify DB test" });

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : "");
  }
}

type Rec = { recordId: string; url: string; winner: string; amount: string; quantity: string; unitPrice: string };

async function main() {
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedWorkforceFixture, cleanupWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const route = await import("@/app/api/projects/[id]/research-tree/route");
  const { startResearchTree } = await import("@/lib/tender-research-tree/start");
  const { BRANCH_DEFS, RESEARCH_STEP_IDS, staticHandoff } = await import("@/lib/tender-research-tree/fork-rules");
  const { RECORD_EXCLUDED_ACTION, RECORD_RESTORED_ACTION } = await import("@/lib/tender-research-tree/exclusions");
  const { RESEARCH_VERIFY_VERSION } = await import("@/lib/tender-research-tree/types");

  console.log("TREE-4 research verify — isolated DB");
  const fx = await seedWorkforceFixture("rv");
  const ORG = fx.orgId;
  const WRITER = await db.user.findUniqueOrThrow({ where: { id: fx.approverUserId } });
  const READER = await db.user.findUniqueOrThrow({ where: { id: fx.ownerUserId } });
  process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = `${process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST},${WRITER.id}`;
  const OUTSIDER = await db.user.create({ data: { email: `outsider-${fx.tag}@example.test`, name: "Outsider", passwordHash: "x", role: "user" } });
  const projectIds: string[] = [];
  const on = () => {
    process.env.TENDER_RESEARCH_TREE_ENABLED = "1";
    process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = ORG;
  };
  const off = () => {
    process.env.TENDER_RESEARCH_TREE_ENABLED = "0";
  };

  const cookieFor = async (u: { id: string; email: string; role: string }) => `qy_session=${await createSession({ sub: u.id, email: u.email, role: u.role })}`;
  async function call(method: "GET" | "POST", user: { id: string; email: string; role: string }, projectId: string, body?: unknown) {
    const req = new NextRequest(`http://localhost/api/projects/${projectId}/research-tree`, {
      method,
      headers: { cookie: await cookieFor(user), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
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

  /** 四条官方来源的记录（互不依赖印证），单价 21 / 23 / 25 / 27 */
  const RECS: Rec[] = [
    { recordId: "rv-a", url: "https://buyandsell.gc.ca/a", winner: "Acme Bins Ltd", amount: "210000.00", quantity: "10000", unitPrice: "21.00" },
    { recordId: "rv-b", url: "https://www.ontario.ca/b", winner: "Beta Supply Inc.", amount: "230000.00", quantity: "10000", unitPrice: "23.00" },
    { recordId: "rv-c", url: "https://www2.gov.bc.ca/c", winner: "Gamma Ltd", amount: "250000.00", quantity: "10000", unitPrice: "25.00" },
    { recordId: "rv-d", url: "https://www.alberta.ca/d", winner: "Delta Ltd", amount: "270000.00", quantity: "10000", unitPrice: "27.00" },
  ];
  const record = (r: Rec, i: number) => ({
    recordId: r.recordId,
    kind: "comparable_award",
    source: "web",
    url: r.url,
    fetchedAt: "2026-11-23T00:00:00.000Z",
    referenceNumber: null,
    fields: { winner: { value: r.winner, excerpt: r.winner }, amount: { value: r.amount, excerpt: r.amount }, quantity: { value: r.quantity, excerpt: r.quantity }, buyer: { value: "City of Example", excerpt: "City of Example" } },
    basisEvidence: [{ tag: "freight", excerpt: "delivery included" }],
    amount: r.amount,
    quantity: r.quantity,
    year: 2021 + i,
    currency: "CAD",
    currencyBasis: "stated",
    basis: ["freight"],
    unitPrice: r.unitPrice,
    comparability: { sameBuyer: "yes", sameSpec: "yes", quantityInRange: "yes", recent: "yes", score: 4 },
  });
  const branchOutput = () => {
    const h = staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.similar], "unavailable", "x");
    return { researchHandoff: { ...h, status: "found", notFound: [], records: RECS.map(record), usage: { ...h.usage, models: ["fake-model"] } } };
  };
  const verifyOutput = () => {
    const h = staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.similar], "unavailable", "x");
    const items = RECS.map((r, i) => ({
      recordId: r.recordId,
      branchKey: RESEARCH_STEP_IDS.similar,
      source: "web",
      url: r.url,
      referenceNumber: null,
      values: { winner: r.winner, amount: r.amount, quantity: r.quantity, buyer: "City of Example", year: String(2021 + i) },
      amount: r.amount,
      quantity: r.quantity,
      year: 2021 + i,
      basis: ["freight"],
      unitPrice: r.unitPrice,
      currency: "CAD",
    }));
    return {
      researchHandoff: {
        ...h,
        branchKey: RESEARCH_STEP_IDS.verify,
        kind: "verify",
        labelZh: "核对",
        status: "found",
        statusZh: "已核实 4 条",
        notFound: [],
        verify: {
          version: RESEARCH_VERIFY_VERSION,
          items,
          checks: RECS.map((r) => ({ recordId: r.recordId, outcome: "ok", missing: [], reasonZh: null })),
          verdicts: RECS.map((r) => ({ recordId: r.recordId, status: "verified", statusZh: "已核实", reasonsZh: [], contradicts: [] })),
          verifier: { model: "fake-verifier", switched: true, noteZh: null },
          verifiedCount: 4,
          total: 4,
        },
      },
    };
  };

  try {
    on();
    const p = await db.project.create({
      data: { name: `Bins ${fx.tag}`, orgId: ORG, ownerId: WRITER.id, workDomain: "tender", intakeStatus: "dispatched", estimatedValue: 987654, ourBidPrice: 876543, clientOrganization: "City of Example" },
      select: { id: true },
    });
    projectIds.push(p.id);
    await db.projectMember.create({ data: { projectId: p.id, userId: READER.id, role: "viewer", status: "active" } }).catch(() => undefined);
    await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: p.id, summaryJson: { otherFeature: { keep: true } } } });

    const started = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    ok(started.ok, "发起", started);
    const jobId = started.ok ? started.jobId : "";
    const stepKeys = (await db.agentRunStep.findMany({ where: { runId: jobId }, select: { stepKey: true } })).map((s) => s.stepKey);
    ok(stepKeys.includes(RESEARCH_STEP_IDS.verify) && stepKeys.length === 7, "计划七步，含核对", stepKeys);

    const pending = await call("GET", READER, p.id);
    ok(pending.status === 200 && (pending.body.verify as { state: string }).state === "pending", "核对还没交单：在查", pending.body.verify);

    // 照运行时的写法把同类项目与核对两步的结果放进步骤输出
    await db.agentRunStep.update({ where: { runId_stepKey: { runId: jobId, stepKey: RESEARCH_STEP_IDS.similar } }, data: { status: "completed", outputJson: branchOutput() as never } });
    await db.agentRunStep.update({ where: { runId_stepKey: { runId: jobId, stepKey: RESEARCH_STEP_IDS.verify } }, data: { status: "completed", outputJson: verifyOutput() as never } });

    /* ── 读取：四条已核实，区间 21–27 ── */
    const done = await call("GET", READER, p.id);
    const v = done.body.verify as { state: string; verifiedCount: number; records: Array<{ recordId: string; status: string; excluded: boolean; amount: string; unitPrice: string; url: string | null; comparability: unknown }>; ranges: Array<{ min: string; max: string; median: string; count: number; currency: string }> };
    ok(done.status === 200 && v.state === "done" && v.verifiedCount === 4 && v.records.every((r) => r.status === "verified" && !r.excluded), "读到核对结果：四条已核实", v);
    ok(v.ranges.length === 1 && v.ranges[0]!.min === "21.00" && v.ranges[0]!.max === "27.00" && v.ranges[0]!.median === "24.00" && v.ranges[0]!.count === 4 && v.ranges[0]!.currency === "CAD", "建议区间 21.00–27.00、中位数 24.00", v.ranges);
    ok(v.records.every((r) => typeof r.amount === "string" && typeof r.unitPrice === "string" && r.comparability !== null), "项目读者看得到授标金额、单价与可比度（照授标历史的口径）");
    ok(!/987654|876543/.test(done.text) && !done.text.includes("researchSummary"), "不给我方成本与步骤原始输出", done.text.slice(0, 200));

    /* ── 剔除：守卫、开关、校验 ── */
    const ex = { action: "exclude_record", jobId, recordId: "rv-d", reason: "  这条是别的采购​方的\u0007，不对  " };
    const asReader = await call("POST", READER, p.id, ex);
    ok(asReader.status === 403, "只有读权限：剔除被守卫挡下（403）", asReader);
    const asOutsider = await call("POST", OUTSIDER, p.id, ex);
    ok(asOutsider.status === 403 || asOutsider.status === 404, "不是项目成员：守卫的结果", asOutsider.status);
    off();
    const offEx = await call("POST", WRITER, p.id, ex);
    const offRows = await db.auditLog.count({ where: { orgId: ORG, action: { in: [RECORD_EXCLUDED_ACTION, RECORD_RESTORED_ACTION] } } });
    ok(offEx.status === 404 && offEx.body.error === "未找到" && offRows === 0, "开关关：剔除 404，没有审计行", { offEx, offRows });
    const offOutsider = await call("POST", OUTSIDER, p.id, ex);
    ok(offOutsider.status === asOutsider.status, "开关关 + 不是项目成员：照样得到守卫的结果", offOutsider.status);
    process.env.TENDER_RESEARCH_TREE_ENABLED = "1";
    process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = "some-other-org";
    const notListed = await call("POST", WRITER, p.id, ex);
    ok(notListed.status === 404, "开关开、但组织不在名单里：剔除 404", notListed);
    on();
    const noRec = await call("POST", WRITER, p.id, { action: "exclude_record", jobId });
    ok(noRec.status === 400, "缺记录号：400", noRec);
    const badAction = await call("POST", WRITER, p.id, { action: "exclude", jobId, recordId: "rv-d" });
    ok(badAction.status === 400 && badAction.body.error === "不支持的操作", "动作写错：400", badAction);
    const unknown = await call("POST", WRITER, p.id, { action: "exclude_record", jobId, recordId: "rv-zzz" });
    ok(unknown.status === 404 && unknown.body.error === "没有这条记录", "记录号不在这棵树里：404「没有这条记录」", unknown);
    const p2 = await db.project.create({ data: { name: `Other ${fx.tag}`, orgId: ORG, ownerId: WRITER.id, workDomain: "tender", intakeStatus: "dispatched" }, select: { id: true } });
    projectIds.push(p2.id);
    const otherJob = await call("POST", WRITER, p2.id, { action: "exclude_record", jobId, recordId: "rv-d" });
    ok(otherJob.status === 404 && otherJob.body.error === "没有这条记录", "别的项目的调研号：404", otherJob);

    /* ── 剔除一条：一行审计、即刻重算、不改步骤结果与情报室 ── */
    const stepBefore = await db.agentRunStep.findUniqueOrThrow({ where: { runId_stepKey: { runId: jobId, stepKey: RESEARCH_STEP_IDS.verify } }, select: { outputJson: true } });
    const roomBefore = await db.bidIntelligenceRoom.findUniqueOrThrow({ where: { projectId: p.id }, select: { summaryJson: true } });
    const before = await snapshot();
    const r1 = await call("POST", WRITER, p.id, ex);
    ok(r1.status === 200 && r1.body.changed === true && r1.body.excluded === true, "剔除：changed、excluded", r1);
    const r2 = await call("POST", WRITER, p.id, ex);
    ok(r2.status === 200 && r2.body.changed === false && r2.body.excluded === true, "再剔除一次：没有变化", r2);
    const after = await snapshot();
    ok(JSON.stringify(changedTables(before, after)) === JSON.stringify(["AuditLog"]), "整库只多了审计", changedTables(before, after));
    const rows = await db.auditLog.findMany({ where: { orgId: ORG, action: RECORD_EXCLUDED_ACTION, targetId: jobId }, select: { userId: true, projectId: true, targetType: true, afterData: true } });
    const rawAd = rows[0]?.afterData;
    const ad = (typeof rawAd === "string" ? JSON.parse(rawAd) : rawAd) as { recordId?: string; reason?: string } | undefined;
    ok(rows.length === 1 && rows[0]!.userId === WRITER.id && rows[0]!.projectId === null && rows[0]!.targetType === "research_job", "审计只有一行，记在点按钮的人名下、挂在调研 Job 下（不进项目动态）", rows);
    ok(ad?.recordId === "rv-d" && ad.reason === "这条是别的采购方的 ，不对", "审计里有记录号与清洗过的原因（去掉零宽与控制字符，全角标点不动）", ad);
    const stepAfter = await db.agentRunStep.findUniqueOrThrow({ where: { runId_stepKey: { runId: jobId, stepKey: RESEARCH_STEP_IDS.verify } }, select: { outputJson: true } });
    const roomAfter = await db.bidIntelligenceRoom.findUniqueOrThrow({ where: { projectId: p.id }, select: { summaryJson: true } });
    ok(JSON.stringify(stepAfter) === JSON.stringify(stepBefore) && JSON.stringify(roomAfter) === JSON.stringify(roomBefore), "不改步骤结果与情报室");
    const exView = (await call("GET", READER, p.id)).body.verify as typeof v;
    ok(exView.records.find((r) => r.recordId === "rv-d")?.status === "excluded" && exView.records.find((r) => r.recordId === "rv-d")?.excluded === true, "被剔除的那条是「人工剔除」", exView.records);
    const exRec = (exView.records as unknown as Array<{ recordId: string; exclusion: { byZh: string | null; reasonZh: string | null } | null }>).find((r) => r.recordId === "rv-d");
    ok(exRec?.exclusion?.reasonZh === "这条是别的采购方的 ，不对" && exRec.exclusion.byZh === (WRITER.name?.trim() || null), "读取里写明谁剔的、为什么", exRec?.exclusion);
    ok((exView as unknown as { statusZh: string }).statusZh === "已核实 3 条", "状态行按剔除后重算", (exView as unknown as { statusZh: string }).statusZh);
    ok(exView.ranges.length === 1 && exView.ranges[0]!.count === 3 && exView.ranges[0]!.min === "21.00" && exView.ranges[0]!.max === "25.00" && exView.ranges[0]!.median === "23.00" && exView.verifiedCount === 3, "区间按剩下三条重算：21.00–25.00、中位数 23.00", exView.ranges);

    /* ── 恢复 ── */
    const back = await call("POST", WRITER, p.id, { action: "restore_record", jobId, recordId: "rv-d" });
    ok(back.status === 200 && back.body.changed === true && back.body.excluded === false, "恢复：changed、不再剔除", back);
    const restoredRows = await db.auditLog.count({ where: { orgId: ORG, action: RECORD_RESTORED_ACTION, targetId: jobId } });
    ok(restoredRows === 1, "恢复写一行审计");
    const backView = (await call("GET", READER, p.id)).body.verify as typeof v;
    ok(backView.verifiedCount === 4 && backView.ranges[0]?.count === 4, "恢复后又是四条、区间 21–27", backView.ranges);
    const again = await call("POST", WRITER, p.id, { action: "restore_record", jobId, recordId: "rv-d" });
    ok(again.status === 200 && again.body.changed === false, "再恢复一次：没有变化");

    /* ── 开关关：读取 404 ── */
    off();
    const offGet = await call("GET", READER, p.id);
    ok(offGet.status === 404, "开关关：读取 404");
    on();

    /* ── 没有核对一步的旧单（6 步） ── */
    const p3 = await db.project.create({ data: { name: `Legacy ${fx.tag}`, orgId: ORG, ownerId: WRITER.id, workDomain: "tender", intakeStatus: "dispatched" }, select: { id: true } });
    projectIds.push(p3.id);
    await db.projectMember.create({ data: { projectId: p3.id, userId: READER.id, role: "viewer", status: "active" } }).catch(() => undefined);
    const s3 = await startResearchTree({ orgId: ORG, projectId: p3.id, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    const job3 = s3.ok ? s3.jobId : "";
    await db.agentRunStep.delete({ where: { runId_stepKey: { runId: job3, stepKey: RESEARCH_STEP_IDS.verify } } });
    await db.agentRunStep.update({ where: { runId_stepKey: { runId: job3, stepKey: RESEARCH_STEP_IDS.similar } }, data: { status: "completed", outputJson: branchOutput() as never } });
    await db.agentRun.update({ where: { id: job3 }, data: { status: "completed" } });
    const legacy = (await call("GET", READER, p3.id)).body.verify as { state: string; legacy: boolean; records: Array<{ status: string }>; ranges: unknown[] };
    ok(legacy.state === "done" && legacy.legacy === true && legacy.records.length === 4 && legacy.records.every((r) => r.status === "not_checked") && legacy.ranges.length === 0, "旧单：记录都是「未核对」，不出区间", legacy);
    const legacyEx = await call("POST", WRITER, p3.id, { action: "exclude_record", jobId: job3, recordId: "rv-a" });
    ok(legacyEx.status === 200 && legacyEx.body.changed === true, "旧单的记录也能剔除");
  } finally {
    for (const id of projectIds) {
      await db.agentRun.deleteMany({ where: { orgId: ORG, AND: [{ metadata: { path: ["researchProjectId"], equals: id } }] } }).catch(() => undefined);
      await db.bidIntelligenceRoom.deleteMany({ where: { projectId: id } }).catch(() => undefined);
      await db.project.delete({ where: { id } }).catch(() => undefined);
    }
    await db.auditLog.deleteMany({ where: { orgId: ORG, action: { in: ["research.branch_step", "research.record_excluded", "research.record_restored"] } } }).catch(() => undefined);
    await db.user.delete({ where: { id: OUTSIDER.id } }).catch(() => undefined);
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
