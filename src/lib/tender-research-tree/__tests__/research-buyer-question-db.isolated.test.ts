/**
 * TREE-8 直接问采购方：真实 DB（隔离库）——读取接口在往期同标一支上给出这一条（补查一支的同类授标不算；截止日取项目字段 /
 * 正好是 UTC 零点的当作只填了日期 / 分析那句话）、
 * 把项目的提问截止日改到昨天后不再给、导出的 RFI 问题清单 HTML 里有「调研树（待确认）」那一行（改到昨天后没有）、
 * 开关关时导出与没有本功能时一致、两者都有的记录让它不出现（剔除后又出现）、整库没有新的 RFI 邮件记录、待批卡、通知与邮件。
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated JWT_SECRET=… \
 *   npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为 fixture；不发任何外部请求、不调模型（清单里只有调研树那一条，英文是模板，不送去翻译）；
 * 导出的文件存本机临时目录（PRODUCT_CONTENT_LOCAL_STORE），PDF 转换故意不可用 → 存 HTML，便于读出来查。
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

type BuyerQ = { questionZh: string; questionEn: string; emailSubject: string; emailBody: string; deadline: { date: string | null; source: string | null } } | null;
type Row = { key: string; status: string; buyerQuestion?: BuyerQ };

async function main() {
  const blobDir = mkdtempSync(path.join(tmpdir(), "tree8-rfi-"));
  process.env.PRODUCT_CONTENT_LOCAL_STORE = "1";
  process.env.PRODUCT_CONTENT_LOCAL_STORE_DIR = blobDir;
  // PDF 转换故意不可用：导出回落存 HTML（与生产的降级同一条路），测试读出来查
  process.env.CHROME_EXECUTABLE_PATH = path.join(blobDir, "no-chrome-for-test");

  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const { seedWorkforceFixture, cleanupWorkforceFixture } = await import("@/lib/workforce-runtime/__tests__/helpers");
  const route = await import("@/app/api/projects/[id]/research-tree/route");
  const { startResearchTree } = await import("@/lib/tender-research-tree/start");
  const { BRANCH_DEFS, RESEARCH_STEP_IDS, staticHandoff } = await import("@/lib/tender-research-tree/fork-rules");
  const { generateProjectDocument } = await import("@/lib/projects/generate/generate-docs");
  const { BUYER_QUESTION_EN, BUYER_QUESTION_ZH } = await import("@/lib/tender-research-tree/buyer-question");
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
  const off = () => {
    process.env.TENDER_RESEARCH_TREE_ENABLED = "0";
  };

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
  const RESEARCH_ROW = '<td class="src">调研树（待确认）</td>';
  const sameExport = (a: string, b: string) => a.replace(/生成：[^<]*/g, "") === b.replace(/生成：[^<]*/g, "");

  // 多伦多的今天、明天与昨天（中午，避开换日）
  const now = new Date();
  const todayStart = startOfDayToronto(now);
  const tomorrowNoon = new Date(endOfDayToronto(now).getTime() + 12 * 3600_000);
  const yesterdayNoon = new Date(todayStart.getTime() - 12 * 3600_000);
  const TOMORROW = torontoDateStr(tomorrowNoon);
  const TODAY = torontoDateStr(now);
  const YESTERDAY = torontoDateStr(yesterdayNoon);

  const handoffOf = (stepKey: typeof RESEARCH_STEP_IDS.priorAwards | typeof RESEARCH_STEP_IDS.wave2Full, status: "none" | "found", records: unknown[]) => {
    const h = staticHandoff(BRANCH_DEFS[stepKey], "unavailable", "x");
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
  const setStep = (jobId: string, stepKey: string, outputJson: unknown) =>
    db.agentRunStep.update({ where: { runId_stepKey: { runId: jobId, stepKey } }, data: { status: "completed", outputJson: outputJson as never } });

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
    await db.bidIntelligenceRoom.create({ data: { orgId: ORG, projectId: p.id, summaryJson: { otherFeature: { keep: true } } } });

    /* ── 没有调研树：没有这一条，导出与今天一致 ── */
    const noTree = await call("GET", READER, p.id);
    ok(noTree.status === 200 && (noTree.body.branches as unknown[]).length === 0, "还没有调研树：没有每支一行，也没有这一条", noTree.body);
    const exNoTree = await exportRfi(p.id);
    ok(exNoTree.renderMode.startsWith("html_fallback") && exNoTree.html.includes("RFI 问题清单") && !exNoTree.html.includes(RESEARCH_ROW), "没有调研树：导出的清单里没有调研树那一行", exNoTree.renderMode);

    const started = await startResearchTree({ orgId: ORG, projectId: p.id, userId: WRITER.id, role: WRITER.role, trigger: "human_start" });
    ok(started.ok, "发起", started);
    const jobId = started.ok ? started.jobId : "";

    /* ── 在查：不问 ── */
    const pending = await priorRow(p.id);
    ok(pending?.status === "pending" && pending.buyerQuestion === null, "往期同标还在查：这一条为空", pending);

    /* ── 往期同标没查到；补查（同类项目，别家的合同）查到一条既有中标方又有金额的 → 仍然问 ── */
    await setStep(jobId, RESEARCH_STEP_IDS.priorAwards, handoffOf(RESEARCH_STEP_IDS.priorAwards, "none", []));
    await setStep(jobId, RESEARCH_STEP_IDS.wave2Full, handoffOf(RESEARCH_STEP_IDS.wave2Full, "found", [record("bq-similar-both", "comparable_award", { winner: "Other Buyer Supplier Inc", amount: "120000.00" })]));
    await db.agentRun.update({ where: { id: jobId }, data: { status: "completed", completedAt: new Date() } });

    const beforeRead = await snapshot();
    const got = await call("GET", READER, p.id);
    const afterRead = await snapshot();
    const rows = (got.body.branches ?? []) as Row[];
    const q = rows.find((r) => r.key === RESEARCH_STEP_IDS.priorAwards)?.buyerQuestion ?? null;
    ok(got.status === 200 && q !== null && q.questionZh === BUYER_QUESTION_ZH && q.questionEn === BUYER_QUESTION_EN, "读取接口：往期同标一支给出这一条（补查那条同类授标不算；只有读权限的人也看得到）", rows.find((r) => r.key === RESEARCH_STEP_IDS.priorAwards));
    ok(q?.emailSubject === "Clarification request – 24062-27-057" && q.emailBody.includes("solicitation 24062-27-057 (Waste Bins Supply)") && q.emailBody.endsWith("Thank you."), "邮件草稿：主题带招标编号，正文带编号与英文项目名", q);
    ok(q?.deadline.date === TOMORROW && q.deadline.source === "project", "截止日取项目的提问截止日（多伦多日期）", q?.deadline);
    ok(rows.filter((r) => r.key !== RESEARCH_STEP_IDS.priorAwards).every((r) => !("buyerQuestion" in r)), "别的支没有这个键");
    ok(!/987654|876543/.test(got.text), "读取里没有我方估值与报价");
    ok(changedTables(beforeRead, afterRead).length === 0, "读取不写任何东西（整库不变）", changedTables(beforeRead, afterRead));

    /* ── 导出：清单里多一条「调研树（待确认）」 ── */
    const beforeExport = await snapshot();
    const ex1 = await exportRfi(p.id);
    const afterExport = await snapshot();
    ok(ex1.html.includes(RESEARCH_ROW) && ex1.html.includes(BUYER_QUESTION_EN) && ex1.html.includes(BUYER_QUESTION_ZH), "导出的 RFI 问题清单 HTML 里有「调研树（待确认）」那一行（英文是模板）", ex1.html.slice(-1500));
    ok(!ex1.html.includes("EN translation pending"), "这一条有英文，不用等翻译（清单里没有要送去翻译的，不请求模型）");
    const exportChanged = changedTables(beforeExport, afterExport);
    ok(exportChanged.every((t) => ["ProjectDocument", "ProjectGeneratedDocument"].includes(t)), "导出只多了生成文件的记录（没有 RFI 邮件记录、待批卡、通知与邮件）", exportChanged);

    /* ── 提问截止日改到昨天：不再给、导出里也没有 ── */
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: yesterdayNoon } });
    const past = await priorRow(p.id);
    ok(past !== undefined && past.buyerQuestion === null, `提问截止日改到昨天（${YESTERDAY}）：读取不再给这一条`, past);
    const ex2 = await exportRfi(p.id);
    ok(!ex2.html.includes(RESEARCH_ROW) && !ex2.html.includes(BUYER_QUESTION_EN), "改到昨天后导出：没有那一行", ex2.html.slice(-800));

    /* ── 截止日存成 UTC 零点（只填了日期）：今天的仍给，昨天的不给 ── */
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: new Date(`${TODAY}T00:00:00.000Z`) } });
    const utcToday = (await priorRow(p.id))?.buyerQuestion ?? null;
    ok(utcToday !== null && utcToday.deadline.date === TODAY && utcToday.deadline.source === "project", `截止日存成今天（${TODAY}）的 UTC 零点：仍给，截止日写今天`, utcToday?.deadline);
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: new Date(`${YESTERDAY}T00:00:00.000Z`) } });
    ok((await priorRow(p.id))?.buyerQuestion === null, "截止日存成昨天的 UTC 零点：不给");
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: yesterdayNoon } });

    /* ── 开关关：读取 404，导出与没有本功能时一致 ── */
    off();
    const offGet = await call("GET", READER, p.id);
    ok(offGet.status === 404, "开关关：读取 404");
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: tomorrowNoon } });
    const exOff = await exportRfi(p.id);
    ok(!exOff.html.includes(RESEARCH_ROW), "开关关（截止日还没过、本会触发）：导出里没有那一行", exOff.html.slice(-800));
    ok(sameExport(exOff.html, ex2.html) && sameExport(exOff.html, exNoTree.html), "开关关的导出与「不触发 / 没有调研树」时逐字一致（除生成时间）");
    on();
    ok((await priorRow(p.id))?.buyerQuestion !== null, "开关再打开：又有这一条");

    /* ── 项目字段没填：取分析出的提问截止日那句话里的日期 ── */
    await db.project.update({ where: { id: p.id }, data: { questionCloseDate: null } });
    const run = await db.tenderAnalysisRun.create({
      data: {
        orgId: ORG,
        projectId: p.id,
        status: "APPROVED",
        idempotencyKey: `bq-${fx.tag}`,
        sourceHashFingerprint: `bq-${fx.tag}`,
        summaryJson: { criticalFacts: { question_deadline: { status: "KNOWN", text: `Questions must be submitted by ${TOMORROW} 14:00 ET.` }, tender_number: { status: "KNOWN", text: "招标编号为 24062-27-057" } } },
      },
      select: { id: true },
    });
    const fromAnalysis = (await priorRow(p.id))?.buyerQuestion ?? null;
    ok(fromAnalysis?.deadline.date === TOMORROW && fromAnalysis.deadline.source === "analysis", "项目字段没填：截止日取分析那句话里的日期", fromAnalysis?.deadline);
    ok(fromAnalysis?.emailSubject === "Clarification request – 24062-27-057", "招标编号仍用项目字段（分析那句是中文，不用）", fromAnalysis?.emailSubject);
    await db.tenderAnalysisRun.update({ where: { id: run.id }, data: { summaryJson: { criticalFacts: { question_deadline: { status: "KNOWN", text: `提问截止 ${YESTERDAY} 下午 2 点` } } } } });
    ok((await priorRow(p.id))?.buyerQuestion === null, "分析那句话里的日期已过：不给");
    await db.tenderAnalysisRun.update({ where: { id: run.id }, data: { summaryJson: { criticalFacts: { question_deadline: { status: "KNOWN", text: "November 30 at 2:00 PM" } } } } });
    const unknownDeadline = (await priorRow(p.id))?.buyerQuestion ?? null;
    ok(unknownDeadline !== null && unknownDeadline.deadline.date === null && unknownDeadline.deadline.source === null, "认不出截止日：照常给，截止日为空（卡片提示核对）", unknownDeadline);
    const exUnknown = await exportRfi(p.id);
    ok(exUnknown.html.includes(RESEARCH_ROW), "认不出截止日：导出里照常有那一行");

    /* ── 有一条既有中标方又有合同额的：不问；剔除后又问 ── */
    await setStep(jobId, RESEARCH_STEP_IDS.priorAwards, handoffOf(RESEARCH_STEP_IDS.priorAwards, "found", [record("bq-both", "prior_award", { winner: "Acme Bins Ltd", amount: "230000.00" })]));
    ok((await priorRow(p.id))?.buyerQuestion === null, "往期同标有一条既有中标方又有合同额：不给");
    ok(!(await exportRfi(p.id)).html.includes(RESEARCH_ROW), "这时导出里也没有");
    const ex = await call("POST", WRITER, p.id, { action: "exclude_record", jobId, recordId: "bq-both", reason: "不是同一份合同" });
    ok(ex.status === 200 && ex.body.excluded === true, "把那一条标成「不对」", ex.body);
    ok((await priorRow(p.id))?.buyerQuestion !== null, "剔除后即刻重算：又给这一条");

    /* ── 整库没有出站 ── */
    const countsAtEnd = await outboundCounts();
    ok(JSON.stringify(countsAtEnd) === JSON.stringify(countsAtStart), "前后整库没有新的 RFI 邮件记录、待批卡、通知、项目邮件与澄清问题表的行", { countsAtStart, countsAtEnd });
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
