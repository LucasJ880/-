/**
 * TREE-8 直接问采购方：真实 DB（隔离库）——读取接口在往期同标一支上给出这一条（往期同标没交回结果不给；补查一支的同类授标
 * 不算；没过核对的不算查到；截止日取项目字段 / 正好是 UTC 零点的当作只填了日期 / 分析那句话）；验收 13 原样（只有中标方
 * 没有金额 → RFI 问题清单有那一行；截止日用 UTC 零点存成昨天 → 没有）；三种关法读取 404、导出与「有分析与备忘录、没有那一行」
 * 时逐字一致；满 20 条时那一行仍在、备忘录与分析共 19 条；翻译请求里没有那一条；剔除后重算；整库没有新的 RFI 邮件记录、
 * 待批卡、通知与邮件。
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不发任何外部请求：全局 fetch 换成一律失败的假函数（导出照旧把备忘录与分析的问题
 * 送去翻译，请求在进程里就被挡下、记下内容，翻译照旧失败、英文留空待补译）；导出的文件存本机临时目录
 * （PRODUCT_CONTENT_LOCAL_STORE），PDF 转换故意不可用 → 存 HTML，便于读出来查。
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 TREE-8 直接问采购方 DB（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "TREE-8 research buyer question DB test" });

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

type BuyerQ = { questionZh: string; questionEn: string; emailSubject: string; emailBody: string; tenderNumber: string | null; deadline: { date: string | null; source: string | null } } | null;
type Row = { key: string; status: string; buyerQuestion?: BuyerQ };

async function main() {
  const blobDir = mkdtempSync(path.join(tmpdir(), "tree8-rfi-"));
  process.env.PRODUCT_CONTENT_LOCAL_STORE = "1";
  process.env.PRODUCT_CONTENT_LOCAL_STORE_DIR = blobDir;
  // PDF 转换故意不可用：导出回落存 HTML（与生产的降级同一条路），测试读出来查
  process.env.CHROME_EXECUTABLE_PATH = path.join(blobDir, "no-chrome-for-test");
  // 不发任何外部请求：fetch 一律失败，并记下想发什么（翻译请求里不能有调研树那一条）
  const fetchBodies: string[] = [];
  globalThis.fetch = (async (_input: unknown, init?: { body?: unknown }) => {
    fetchBodies.push(typeof init?.body === "string" ? init.body : "");
    throw new Error("no network in test");
  }) as typeof fetch;

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedWorkforceFixture, cleanupWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const route = await import("@/app/api/projects/[id]/research-tree/route");
  const { startResearchTree } = await import("@/lib/tender-research-tree/start");
  const { BRANCH_DEFS, RESEARCH_STEP_IDS, staticHandoff } = await import("@/lib/tender-research-tree/fork-rules");
  const { generateProjectDocument } = await import("@/lib/projects/generate/generate-docs");
  const { BUYER_QUESTION_EN, BUYER_QUESTION_RFI_WHY_ZH, BUYER_QUESTION_ZH, COUNTED_VERIFY_STATUSES } = await import("@/lib/tender-research-tree/buyer-question");
  const { BID_STRATEGY_MEMO_NO_COST_VERSION } = await import("@/lib/tender-intel/memo-pricing");
  const { RESEARCH_VERIFY_VERSION } = await import("@/lib/tender-research-tree/types");
  const { torontoDateStr, startOfDayToronto, endOfDayToronto } = await import("@/lib/time/core");

  console.log("TREE-8 research buyer question — isolated DB");
  const fx = await seedWorkforceFixture("bq");
  const ORG = fx.orgId;
  const WRITER = await db.user.findUniqueOrThrow({ where: { id: fx.approverUserId } });
  const READER = await db.user.findUniqueOrThrow({ where: { id: fx.ownerUserId } });
  process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST = `${process.env.WORKFORCE_RUNTIME_USER_ALLOWLIST},${WRITER.id}`;
  const projectIds: string[] = [];
  const on = () => {
    process.env.TENDER_RESEARCH_TREE_ENABLED = "1";
    process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = ORG;
  };
  /** 三种关法：不设、设成 "0"、开着但组织不在名单里 */
  const OFF_MODES: Array<[string, () => void]> = [
    ["不设", () => {
      delete process.env.TENDER_RESEARCH_TREE_ENABLED;
      process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = ORG;
    }],
    ["设成 0", () => {
      process.env.TENDER_RESEARCH_TREE_ENABLED = "0";
      process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = ORG;
    }],
    ["开着但组织不在名单里", () => {
      process.env.TENDER_RESEARCH_TREE_ENABLED = "1";
      process.env.TENDER_RESEARCH_TREE_ORG_ALLOWLIST = "some-other-org";
    }],
  ];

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
  const rowsOf = async (projectId: string) => ((await call("GET", READER, projectId)).body.branches ?? []) as Row[];
  const priorRow = async (projectId: string) => (await rowsOf(projectId)).find((r) => r.key === RESEARCH_STEP_IDS.priorAwards);
  /** 不给这一条时往期同标那一行没有这个键（与没有本功能时逐字一致） */
  const noKey = (r: Row | undefined) => r !== undefined && !("buyerQuestion" in r);
  const hasQ = (r: Row | undefined) => r !== undefined && r.buyerQuestion !== undefined && r.buyerQuestion !== null;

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
  const outboundCounts = async () => ({
    projectQuestion: await db.projectQuestion.count(),
    pendingAction: await db.pendingAction.count(),
    notification: await db.notification.count(),
    projectEmail: await db.projectEmail.count(),
    tenderClarificationQuestion: await db.tenderClarificationQuestion.count(),
  });

  const blobFiles = (dir = blobDir): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? blobFiles(p) : n.endsWith(".meta.json") ? [] : [p];
    });
  /** 导出一份 RFI 问题清单，返回存下来的 HTML 与存法 */
  async function exportRfi(projectId: string): Promise<{ html: string; renderMode: string }> {
    const row = await generateProjectDocument({ projectId, orgId: ORG, userId: WRITER.id, docType: "owner_clarification" });
    const r = row as { version: number; metaJson: string | null };
    const meta = JSON.parse(r.metaJson ?? "{}") as { renderMode?: string };
    const file = blobFiles().find((f) => f.includes(`${path.sep}${projectId}${path.sep}`) && path.basename(f).startsWith(`owner_clarification-v${r.version}-`));
    return { html: file ? readFileSync(file, "utf8") : "", renderMode: meta.renderMode ?? "" };
  }
  const RESEARCH_ROW = '<td class="src">调研树（固定模板，请确认要不要问）</td>';
  const rowCount = (html: string) => (html.match(/<td class="n">/g) ?? []).length;
  const researchRows = (html: string) => (html.match(/<td class="src">调研树（固定模板，请确认要不要问）<\/td>/g) ?? []).length;
  const sameExport = (a: string, b: string) => a.replace(/生成：[^<]*/g, "") === b.replace(/生成：[^<]*/g, "");

  // 多伦多的今天、明天与昨天（中午，避开换日）
  const now = new Date();
  const todayStart = startOfDayToronto(now);
  const tomorrowNoon = new Date(endOfDayToronto(now).getTime() + 12 * 3600_000);
  const yesterdayNoon = new Date(todayStart.getTime() - 12 * 3600_000);
  const TOMORROW = torontoDateStr(tomorrowNoon);
  const TODAY = torontoDateStr(now);
  const YESTERDAY = torontoDateStr(yesterdayNoon);

  const handoffOf = (stepKey: string, status: "none" | "found", records: unknown[]) => {
    const h = staticHandoff(BRANCH_DEFS[stepKey as keyof typeof BRANCH_DEFS], "unavailable", "x");
    return {
      researchHandoff: {
        ...h,
        status,
        statusZh: status === "found" ? `查到 ${records.length} 条` : "没查到",
        notFound: status === "none" ? [{ reason: "none", messageZh: "没查到往期同标的授标" }] : [],
        records,
      },
    };
  };
  const record = (recordId: string, kind: "prior_award" | "comparable_award", fields: { winner?: string; amount?: string }) => ({
    recordId,
    kind,
    source: "web",
    url: `https://www.example-city.ca/awards/${recordId}`,
    fetchedAt: "2026-11-23T00:00:00.000Z",
    referenceNumber: null,
    fields: {
      ...(fields.winner ? { winner: { value: fields.winner, excerpt: `awarded to ${fields.winner}` } } : {}),
      ...(fields.amount ? { amount: { value: fields.amount, excerpt: `total ${fields.amount}` } } : {}),
      buyer: { value: "City of Example", excerpt: "City of Example" },
    },
    basisEvidence: [],
    amount: fields.amount ?? null,
    quantity: null,
    year: 2023,
    currency: fields.amount ? "CAD" : null,
    currencyBasis: fields.amount ? "stated" : "unknown",
    basis: [],
    unitPrice: null,
    comparability: { sameBuyer: "yes", sameSpec: "unknown", quantityInRange: "unknown", recent: "yes", score: 2 },
  });
  /** 核对一步：这几条重读都对得上（outcome ok） */
  const verifyOutputOf = (recs: Array<{ recordId: string; winner: string; amount: string; branchKey?: string }>) => {
    const h = staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.priorAwards], "unavailable", "x");
    return {
      researchHandoff: {
        ...h,
        branchKey: RESEARCH_STEP_IDS.verify,
        kind: "verify",
        labelZh: "核对",
        status: "found",
        statusZh: `已核实 ${recs.length} 条`,
        notFound: [],
        verify: {
          version: RESEARCH_VERIFY_VERSION,
          items: recs.map((r) => ({
            recordId: r.recordId,
            branchKey: r.branchKey ?? RESEARCH_STEP_IDS.priorAwards,
            source: "web",
            url: `https://www.example-city.ca/awards/${r.recordId}`,
            referenceNumber: null,
            values: { winner: r.winner, amount: r.amount, buyer: "City of Example", year: "2023" },
            amount: r.amount,
            quantity: null,
            year: 2023,
            basis: [],
            unitPrice: null,
            currency: "CAD",
          })),
          checks: recs.map((r) => ({ recordId: r.recordId, outcome: "ok", missing: [], reasonZh: null })),
          verdicts: [],
          verifier: { model: "fake-verifier", switched: true, noteZh: null },
          verifiedCount: recs.length,
          total: recs.length,
        },
      },
    };
  };
  const setStep = (jobId: string, stepKey: string, outputJson: unknown) =>
    db.agentRunStep.update({ where: { runId_stepKey: { runId: jobId, stepKey } }, data: { status: "completed", outputJson: outputJson as never } });

  const memoOf = (n: number) => ({ version: BID_STRATEGY_MEMO_NO_COST_VERSION, strategicRfis: Array.from({ length: n }, (_, i) => ({ questionZh: `备忘录问题 ${i + 1}：评分权重是否可以说明？`, whyZh: "评分" })) });
  const clarsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ questionZh: `分析问题 ${i + 1}：交付地点是否可以确认？`, reasonZh: "文件未写", priority: "HIGH" }));

  const countsAtStart = await outboundCounts();
  try {
    on();
    const p = await db.project.create({
      data: {
        name: "Waste Bins Supply",
        orgId: ORG,
        ownerId: WRITER.id,
        workDomain: "tender",
        intakeStatus: "dispatched",
        estimatedValue: 987654,
        ourBidPrice: 876543,
        clientOrganization: "City of Example",
        solicitationNumber: "24062-27-057",
        questionCloseDate: tomorrowNoon,
      },
      select: { id: true },
    });
    projectIds.push(p.id);
    await db.projectMember.create({ data: { projectId: p.id, userId: READER.id, role: "viewer", status: "active" } }).catch(() => undefined);
    // 夹具先建分析结果（带澄清问题）与策略备忘录（不带成本的版本），导出里本来就有这几条
    await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: p.id, summaryJson: { otherFeature: { keep: true }, bidStrategyMemo: memoOf(1) } as never } });
    const run = await db.tenderAnalysisRun.create({
      data: { orgId: ORG, projectId: p.id, status: "APPROVED", idempotencyKey: `bq-${fx.tag}`, sourceHashFingerprint: `bq-${fx.tag}`, summaryJson: { analystSynthesis: { clarifications: clarsOf(1) } } },
      select: { id: true },
    });
    const setRun = (criticalFacts: Record<string, unknown> | null, clarifications = clarsOf(1)) =>
      db.tenderAnalysisRun.update({ where: { id: run.id }, data: { summaryJson: { analystSynthesis: { clarifications }, ...(criticalFacts ? { criticalFacts } : {}) } as never } });

    /* ── 没有调研树：没有这一条；这一份就是「有分析与备忘录、没有那一行」的导出 ── */
    const noTree = await call("GET", READER, p.id);
    ok(noTree.status === 200 && (noTree.body.branches as unknown[]).length === 0, "还没有调研树：没有每支一行，也没有这一条", noTree.body);
    const base = await exportRfi(p.id);
    ok(base.renderMode.startsWith("html_fallback") && rowCount(base.html) === 2 && researchRows(base.html) === 0 && base.html.includes("备忘录问题 1") && base.html.includes("分析问题 1"), "没有调研树：导出的清单只有备忘录与分析的两条", base.renderMode);

    const started = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    ok(started.ok, "发起", started);
    const jobId = started.ok ? started.jobId : "";

    /* ── 在查、没交回结果、核对在查：不问（往期同标那一行没有这个键，整个回应里也没有） ── */
    const pendingRes = await call("GET", READER, p.id);
    const pending = ((pendingRes.body.branches ?? []) as Row[]).find((r) => r.key === RESEARCH_STEP_IDS.priorAwards);
    ok(pending?.status === "pending" && noKey(pending) && !pendingRes.text.includes("buyerQuestion"), "往期同标还在查：不给，回应里没有这个键", pending);
    await db.agentRun.update({ where: { id: jobId }, data: { status: "completed", completedAt: new Date() } });
    const stopped = await priorRow(p.id);
    ok(stopped?.status === "stopped" && noKey(stopped), "树停了、往期同标没交回结果：不给", stopped);

    /* ── 验收 13 原样：往期同标只查到中标方、没有金额；补查（同类项目，别家的合同）有一条两者都有的 → 问 ── */
    await setStep(jobId, RESEARCH_STEP_IDS.priorAwards, handoffOf(RESEARCH_STEP_IDS.priorAwards, "found", [record("bq-winner-only", "prior_award", { winner: "Acme Bins Ltd" })]));
    await setStep(jobId, RESEARCH_STEP_IDS.wave2Full, handoffOf(RESEARCH_STEP_IDS.wave2Full, "found", [record("bq-similar-both", "comparable_award", { winner: "Other Buyer Supplier Inc", amount: "120000.00" })]));
    // 树还在跑、核对一步还没做：核对视图是「在查」，记录都是未核对 → 不给
    await db.agentRun.update({ where: { id: jobId }, data: { status: "running", completedAt: null } });
    const verifying = await call("GET", READER, p.id);
    const verifyingPrior = ((verifying.body.branches ?? []) as Row[]).find((r) => r.key === RESEARCH_STEP_IDS.priorAwards);
    ok((verifying.body.verify as { state?: string }).state === "pending" && verifyingPrior?.status === "found" && noKey(verifyingPrior), "往期同标交回了、核对还在查：不给", verifying.body.verify);
    await db.agentRun.update({ where: { id: jobId }, data: { status: "completed", completedAt: new Date() } });
    // 补查那一条过了核对（算查到了的状态）：仍不算往期同标查到了
    await setStep(jobId, RESEARCH_STEP_IDS.verify, verifyOutputOf([{ recordId: "bq-similar-both", winner: "Other Buyer Supplier Inc", amount: "120000.00", branchKey: RESEARCH_STEP_IDS.wave2Full }]));

    const beforeRead = await snapshot();
    const got = await call("GET", READER, p.id);
    const afterRead = await snapshot();
    const rows = (got.body.branches ?? []) as Row[];
    const q = rows.find((r) => r.key === RESEARCH_STEP_IDS.priorAwards)?.buyerQuestion ?? null;
    const similarRec = ((got.body.verify as { records?: Array<{ recordId: string; status: string; branchKey: string }> }).records ?? []).find((r) => r.recordId === "bq-similar-both");
    ok(similarRec?.branchKey === RESEARCH_STEP_IDS.wave2Full && COUNTED_VERIFY_STATUSES.has(similarRec.status), "补查那一条过了核对（是算查到了的状态）", similarRec);
    ok(got.status === 200 && q !== null && q.questionZh === BUYER_QUESTION_ZH && q.questionEn === BUYER_QUESTION_EN, "读取接口：往期同标只有中标方没有金额 → 给出这一条（补查那条同类授标不算；只有读权限的人也看得到）", rows.find((r) => r.key === RESEARCH_STEP_IDS.priorAwards));
    ok(q?.emailSubject === "Clarification request – 24062-27-057" && q.tenderNumber === "24062-27-057" && q.emailBody.includes("solicitation 24062-27-057 (Waste Bins Supply)") && q.emailBody.endsWith("Kind regards,"), "邮件草稿：主题带招标编号，正文带编号与英文项目名", q);
    ok(q?.deadline.date === TOMORROW && q.deadline.source === "project", "截止日取项目的提问截止日（多伦多日期）", q?.deadline);
    ok(rows.filter((r) => r.key !== RESEARCH_STEP_IDS.priorAwards).every((r) => !("buyerQuestion" in r)), "别的支没有这个键");
    ok(!/987654|876543/.test(got.text), "读取里没有我方估值与报价");
    ok(changedTables(beforeRead, afterRead).length === 0, "读取不写任何东西（整库不变）", changedTables(beforeRead, afterRead));

    /* ── 导出：清单最后多一条，备忘录与分析的照旧 ── */
    const fetchBefore = fetchBodies.length;
    const beforeExport = await snapshot();
    const ex1 = await exportRfi(p.id);
    const afterExport = await snapshot();
    const lastRow = ex1.html.split("<tr>").pop() ?? "";
    ok(researchRows(ex1.html) === 1 && rowCount(ex1.html) === 3 && lastRow.includes(RESEARCH_ROW) && lastRow.includes('<td class="n">3</td>'), "验收 13：导出的 RFI 问题清单 HTML 最后多一行「调研树（固定模板，请确认要不要问）」（第 3 条）", ex1.html.slice(-1500));
    ok(lastRow.includes(BUYER_QUESTION_EN) && lastRow.includes(BUYER_QUESTION_ZH) && lastRow.includes(`为什么问：${BUYER_QUESTION_RFI_WHY_ZH}`), "那一行：模板英文、中文问题、中性的「为什么问」");
    ok(ex1.html.includes("备忘录问题 1") && ex1.html.includes("分析问题 1") && (ex1.html.match(/EN translation pending/g) ?? []).length === 2, "备忘录与分析的两条照旧（翻译被挡下，英文待补译）");
    const sentNow = fetchBodies.slice(fetchBefore);
    ok(sentNow.length > 0 && sentNow.every((b) => !b.includes(BUYER_QUESTION_ZH) && !b.includes("上一期同类合同")) && sentNow.some((b) => b.includes("分析问题 1")), "翻译请求里只有备忘录与分析的问题，没有调研树那一条（请求都在进程里挡下）", sentNow.length);
    const exportChanged = changedTables(beforeExport, afterExport);
    ok(exportChanged.every((t) => ["ProjectDocument", "ProjectGeneratedDocument"].includes(t)), "导出只多了生成文件的记录（没有 RFI 邮件记录、待批卡、通知与邮件）", exportChanged);

    /* ── 验收 13：截止日用 UTC 零点存成昨天 → 读取与导出都没有；存成今天的 UTC 零点 → 有 ── */
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: new Date(`${YESTERDAY}T00:00:00.000Z`) } });
    const past = await priorRow(p.id);
    ok(noKey(past), `验收 13：截止日存成昨天（${YESTERDAY}）的 UTC 零点：读取不再给这一条（没有这个键）`, past);
    const ex2 = await exportRfi(p.id);
    ok(researchRows(ex2.html) === 0 && sameExport(ex2.html, base.html), "改到昨天后导出：没有那一行，与没有调研树时逐字一致（除生成时间）", ex2.html.slice(-800));
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: new Date(`${TODAY}T00:00:00.000Z`) } });
    const utcToday = (await priorRow(p.id))?.buyerQuestion ?? null;
    ok(utcToday !== null && utcToday.deadline.date === TODAY && utcToday.deadline.source === "project", `截止日存成今天（${TODAY}）的 UTC 零点：仍给，截止日写今天`, utcToday?.deadline);
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: yesterdayNoon } });
    ok(noKey(await priorRow(p.id)), "截止日存成昨天中午：不给");

    /* ── 三种关法：读取 404，导出与「有分析与备忘录、没有那一行」逐字一致 ── */
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: tomorrowNoon } });
    for (const [label, apply] of OFF_MODES) {
      apply();
      const offGet = await call("GET", READER, p.id);
      ok(offGet.status === 404, `开关${label}：读取 404`);
      const exOff = await exportRfi(p.id);
      ok(researchRows(exOff.html) === 0 && sameExport(exOff.html, base.html), `开关${label}（截止日还没过、本会触发）：导出与没有那一行时逐字一致（除生成时间）`, exOff.html.slice(-600));
    }
    on();
    ok(hasQ(await priorRow(p.id)), "开关再打开：又有这一条");

    /* ── 满 20 条：备忘录 8 条 + 分析 15 条，备忘录与分析共 19 条，那一行仍在 ── */
    await db.bidIntelligenceRoom.update({ where: { projectId: p.id }, data: { summaryJson: { otherFeature: { keep: true }, bidStrategyMemo: memoOf(8) } as never } });
    await setRun(null, clarsOf(15));
    const full = await exportRfi(p.id);
    ok(rowCount(full.html) === 20 && researchRows(full.html) === 1 && (full.html.split("<tr>").pop() ?? "").includes('<td class="n">20</td>'), "满 20 条：那一行仍在（第 20 条）、备忘录与分析共 19 条", rowCount(full.html));
    ok(full.html.includes("分析问题 11") && !full.html.includes("分析问题 12："), "备忘录 8 条 + 分析 11 条，后面的分析问题让位", null);
    process.env.TENDER_RESEARCH_TREE_ENABLED = "0";
    const fullOff = await exportRfi(p.id);
    ok(rowCount(fullOff.html) === 20 && researchRows(fullOff.html) === 0 && fullOff.html.includes("分析问题 12："), "开关关：照旧 20 条备忘录与分析（不留位置）");
    on();
    await db.bidIntelligenceRoom.update({ where: { projectId: p.id }, data: { summaryJson: { otherFeature: { keep: true }, bidStrategyMemo: memoOf(1) } as never } });

    /* ── 项目字段没填：取分析出的提问截止日那句话里的日期；招标编号取项目字段 ── */
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: null } });
    await setRun({ question_deadline: { status: "KNOWN", text: `Questions must be submitted by ${TOMORROW} 14:00 ET.` }, tender_number: { status: "KNOWN", text: "招标编号为 RFT-9999-01" } });
    const fromAnalysis = (await priorRow(p.id))?.buyerQuestion ?? null;
    ok(fromAnalysis?.deadline.date === TOMORROW && fromAnalysis.deadline.source === "analysis", "项目字段没填：截止日取分析那句话里的日期", fromAnalysis?.deadline);
    ok(fromAnalysis?.emailSubject === "Clarification request – 24062-27-057", "招标编号：项目字段优先", fromAnalysis?.emailSubject);
    await db.project.update({ where: { id: p.id }, data: { solicitationNumber: null } });
    ok(((await priorRow(p.id))?.buyerQuestion ?? null)?.emailSubject === "Clarification request – RFT-9999-01", "项目字段没填：取分析那句话里第一个像编号的片段");
    await setRun({ question_deadline: { status: "KNOWN", text: `提问截止 ${YESTERDAY} 下午 2 点` }, tender_number: { status: "KNOWN", text: "见标书封面" } });
    ok(noKey(await priorRow(p.id)), "分析那句话里的日期已过：不给");
    await setRun({ question_deadline: { status: "KNOWN", text: "November 30 at 2:00 PM" }, tender_number: { status: "KNOWN", text: "提问编号 No. 3，发布于 2026-11-20" } });
    const unknownDeadline = (await priorRow(p.id))?.buyerQuestion ?? null;
    ok(unknownDeadline !== null && unknownDeadline.deadline.date === null && unknownDeadline.tenderNumber === null && unknownDeadline.emailSubject === "Clarification request", "认不出截止日与招标编号：照常给，截止日与编号为空（卡片提示核对与补编号）", unknownDeadline);
    const exUnknown = await exportRfi(p.id);
    ok(researchRows(exUnknown.html) === 1, "认不出截止日：导出里照常有那一行");
    await db.project.update({ where: { id: p.id }, data: { solicitationNumber: "24062-27-057", questionCloseDate: tomorrowNoon } });

    /* ── 往期同标有一条既有中标方又有合同额：没过核对时照样问；过了核对不问；剔除后又问 ── */
    await setStep(jobId, RESEARCH_STEP_IDS.priorAwards, handoffOf(RESEARCH_STEP_IDS.priorAwards, "found", [record("bq-both", "prior_award", { winner: "Acme Bins Ltd", amount: "230000.00" })]));
    const notChecked = await call("GET", READER, p.id);
    const ncRec = ((notChecked.body.verify as { records?: Array<{ recordId: string; status: string }> }).records ?? []).find((r) => r.recordId === "bq-both");
    ok(ncRec?.status === "not_checked" && hasQ((notChecked.body.branches as Row[]).find((r) => r.key === RESEARCH_STEP_IDS.priorAwards)), "两者都有、但核对没做（未核对）：当没查到，照样给", ncRec);
    await setStep(jobId, RESEARCH_STEP_IDS.verify, verifyOutputOf([{ recordId: "bq-both", winner: "Acme Bins Ltd", amount: "230000.00" }]));
    const checked = await call("GET", READER, p.id);
    const ckRec = ((checked.body.verify as { records?: Array<{ recordId: string; status: string }> }).records ?? []).find((r) => r.recordId === "bq-both");
    ok(ckRec !== undefined && COUNTED_VERIFY_STATUSES.has(ckRec.status) && noKey((checked.body.branches as Row[]).find((r) => r.key === RESEARCH_STEP_IDS.priorAwards)) && !checked.text.includes("buyerQuestion"), "两者都有、过了核对：不给（回应里没有这个键）", ckRec);
    ok(researchRows((await exportRfi(p.id)).html) === 0, "这时导出里也没有");
    const ex = await call("POST", WRITER, p.id, { action: "exclude_record", jobId, recordId: "bq-both", reason: "不是同一份合同" });
    ok(ex.status === 200 && ex.body.excluded === true, "把那一条标成「不对」", ex.body);
    ok(hasQ(await priorRow(p.id)), "剔除后即刻重算：又给这一条");

    /* ── 核对视图读不出来（读取接口兜底）：记录是空的，不能据此判「没查到」→ 不给 ── */
    await setStep(jobId, RESEARCH_STEP_IDS.verify, { researchHandoff: { ...verifyOutputOf([]).researchHandoff, verify: { ...verifyOutputOf([]).researchHandoff.verify, items: [null], checks: [] } } });
    const unreadable = await call("GET", READER, p.id);
    const uv = unreadable.body.verify as { state?: string; messageZh?: string; records?: unknown[] };
    ok(uv.state === "stopped" && uv.messageZh === "核对结果暂时读不出来，请稍后再试" && (uv.records ?? []).length === 0, "（夹具：核对结果形状坏了，读取接口走兜底）", uv);
    ok(noKey(((unreadable.body.branches ?? []) as Row[]).find((r) => r.key === RESEARCH_STEP_IDS.priorAwards)), "核对读不出来：不给这一条");
    await setStep(jobId, RESEARCH_STEP_IDS.verify, verifyOutputOf([{ recordId: "bq-both", winner: "Acme Bins Ltd", amount: "230000.00" }]));
    ok(hasQ(await priorRow(p.id)), "核对恢复（那条仍是剔除的）：又给");

    /* ── 重新查同类支以后：同一条记录两支都交回，核对项归到同类支 → 按往期同标那一行的记录号认，不给 ── */
    const p2 = await db.project.create({
      data: { name: "Waste Bins Rerun", orgId: ORG, ownerId: WRITER.id, workDomain: "tender", intakeStatus: "dispatched", solicitationNumber: "RR-2026-01", questionCloseDate: tomorrowNoon },
      select: { id: true },
    });
    projectIds.push(p2.id);
    await db.projectMember.create({ data: { projectId: p2.id, userId: READER.id, role: "viewer", status: "active" } }).catch(() => undefined);
    await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: p2.id, summaryJson: {} } });
    const base2 = await startResearchTree({ orgId: ORG, projectId: p2.id, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    const baseJob = base2.ok ? base2.jobId : "";
    const shared = record("bq-shared", "prior_award", { winner: "Acme Bins Ltd", amount: "230000.00" });
    await setStep(baseJob, RESEARCH_STEP_IDS.clauses, { researchHandoff: staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.clauses], "unavailable", "x") });
    await setStep(baseJob, RESEARCH_STEP_IDS.priorAwards, handoffOf(RESEARCH_STEP_IDS.priorAwards, "found", [shared]));
    await setStep(baseJob, RESEARCH_STEP_IDS.similar, handoffOf(RESEARCH_STEP_IDS.similar, "none", []));
    await setStep(baseJob, RESEARCH_STEP_IDS.wave2Full, { researchHandoff: staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.wave2Full], "not_needed", "往期同标查到了") });
    await setStep(baseJob, RESEARCH_STEP_IDS.wave2Relaxed, { researchHandoff: staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.wave2Relaxed], "not_needed", "不需要") });
    await setStep(baseJob, RESEARCH_STEP_IDS.verify, verifyOutputOf([{ recordId: "bq-shared", winner: "Acme Bins Ltd", amount: "230000.00" }]));
    await db.agentRun.update({ where: { id: baseJob }, data: { status: "completed", completedAt: new Date() } });
    ok(noKey(await priorRow(p2.id)), "重查前：往期同标交回一条两者都有、过了核对 → 不给");
    const rerun = await startResearchTree({ orgId: ORG, projectId: p2.id, userId: WRITER.id, role: WRITER.role, trigger: "human_rerun", rerun: { baseJobId: baseJob, branchKey: RESEARCH_STEP_IDS.similar } });
    ok(rerun.ok && rerun.jobId !== baseJob, "重新查同类项目（初查）一支：建了一棵重查树", rerun);
    const rerunJob = rerun.ok ? rerun.jobId : "";
    // 重查的同类支也交回了同一条（同一个网址、同一组）；核对按先到先得把它记在同类支名下
    await setStep(rerunJob, RESEARCH_STEP_IDS.similar, handoffOf(RESEARCH_STEP_IDS.similar, "found", [shared]));
    await setStep(rerunJob, RESEARCH_STEP_IDS.wave2Relaxed, { researchHandoff: staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.wave2Relaxed], "not_needed", "不需要") });
    await setStep(rerunJob, RESEARCH_STEP_IDS.verify, verifyOutputOf([{ recordId: "bq-shared", winner: "Acme Bins Ltd", amount: "230000.00", branchKey: RESEARCH_STEP_IDS.similar }]));
    // 树干一步也做完（重查树计划里的步骤都完成，读取接口才显示这一棵自己的结果，不退回上一次）
    await setStep(rerunJob, RESEARCH_STEP_IDS.trunk, {});
    await db.agentRun.update({ where: { id: rerunJob }, data: { status: "completed", completedAt: new Date() } });
    const afterRerun = await call("GET", READER, p2.id);
    const rr = afterRerun.body as { job?: { id: string; rerun: unknown }; branches?: Row[]; verify?: { records?: Array<{ recordId: string; branchKey: string; status: string }> } };
    const rrPrior = (rr.branches ?? []).find((r) => r.key === RESEARCH_STEP_IDS.priorAwards) as (Row & { recordIds?: string[]; inherited?: boolean }) | undefined;
    const rrRec = (rr.verify?.records ?? []).find((r) => r.recordId === "bq-shared");
    ok(rr.job?.id === rerunJob && rrPrior?.inherited === true && (rrPrior.recordIds ?? []).includes("bq-shared") && rrRec?.branchKey === RESEARCH_STEP_IDS.similar && COUNTED_VERIFY_STATUSES.has(rrRec.status), "（夹具：重查树里往期同标沿用上一次、那条记录的核对项归到同类支）", { rrPrior, rrRec });
    ok(noKey(rrPrior), "重查同类支以后：仍按往期同标那一行的记录号认，不给", rrPrior);

    /* ── 整库没有出站 ── */
    const countsAtEnd = await outboundCounts();
    ok(JSON.stringify(countsAtEnd) === JSON.stringify(countsAtStart), "前后整库没有新的 RFI 邮件记录、待批卡、通知、项目邮件与澄清问题表的行", { countsAtStart, countsAtEnd });
    ok(fetchBodies.every((b) => !b.includes(BUYER_QUESTION_ZH)), "整个测试里没有一次请求带着调研树那一条");
  } finally {
    for (const id of projectIds) {
      await db.agentRun.deleteMany({ where: { orgId: ORG, AND: [{ metadata: { path: ["researchProjectId"], equals: id } }] } }).catch(() => undefined);
      await db.projectGeneratedDocument.deleteMany({ where: { projectId: id } }).catch(() => undefined);
      await db.projectDocument.deleteMany({ where: { projectId: id } }).catch(() => undefined);
      await db.tenderAnalysisRun.deleteMany({ where: { projectId: id } }).catch(() => undefined);
      await db.bidIntelligenceRoom.deleteMany({ where: { projectId: id } }).catch(() => undefined);
      await db.projectMember.deleteMany({ where: { projectId: id } }).catch(() => undefined);
      await db.project.delete({ where: { id } }).catch(() => undefined);
    }
    await db.auditLog.deleteMany({ where: { orgId: ORG, action: { in: ["research.branch_step", "research.record_excluded", "research.record_restored"] } } }).catch(() => undefined);
    await cleanupWorkforceFixture(fx).catch(() => undefined);
    rmSync(blobDir, { recursive: true, force: true });
  }
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  await db.$disconnect();
  if (fail > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
