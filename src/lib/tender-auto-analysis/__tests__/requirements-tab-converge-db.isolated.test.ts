/**
 * FIX-22「招标要求」页签收口——真实 DB（隔离库），经真实的路由处理函数
 *
 * 运行（隔离库）：
 *   DATABASE_URL=… DIRECT_URL=… NODE_ENV=test DATABASE_ENVIRONMENT=isolated \
 *   npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge-db.isolated.test.ts
 * 无隔离库时自动跳过。全部数据为夹具（虚构组织 / 用户 / 要求）；当招标文件的 ProjectDocument 写 source: "upload"。
 * 模型调用全部是假的（经补翻模块的测试注入口），「响应发出后执行」换成测试自己收集、自己等待的执行。不发任何邮件。
 */
import { assertSafeTestDatabase } from "@/lib/testing/assert-safe-test-database";

function skip(reason: string): never {
  console.log(`⏭  跳过 FIX-22 招标要求页签 DB 测试（${reason}）`);
  process.exit(0);
}
if (!process.env.DATABASE_URL?.trim()) skip("未提供 DATABASE_URL");
if (process.env.NODE_ENV !== "test") skip("需 NODE_ENV=test");
if ((process.env.DATABASE_ENVIRONMENT || "").toLowerCase() !== "isolated") skip("需 DATABASE_ENVIRONMENT=isolated");
assertSafeTestDatabase({ scriptName: "FIX-22 requirements tab converge DB test" });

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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Json = Record<string, unknown>;

async function main() {
  const { NextRequest } = await import("next/server");
  const { db } = await import("@/lib/db");
  const { createSession } = await import("@/lib/auth/session");
  const route = await import("@/app/api/projects/[id]/bid-fit/route");
  const translateRoute = await import("@/app/api/projects/[id]/bid-fit/translate/route");
  const runsRoute = await import("@/app/api/projects/[id]/tender-analysis/runs/route");
  const approveRoute = await import("@/app/api/projects/[id]/tender-analysis/runs/[runId]/approve/route");
  const draftRoute = await import("@/app/api/projects/[id]/bid-draft/route");
  const { recordCompliancePosition } = await import("@/lib/tender-compliance-memory");
  const { loadRfqRequirementInputs } = await import("@/lib/tender-rfq/service");
  const { buildRfqDocument } = await import("@/lib/tender-rfq/build");
  const { buildProjectIdentityDenyList } = await import("@/lib/bid-workflow/project-identity-deny");
  const { gatherBidDraftInputs } = await import("@/lib/tender-bid-draft/gather");
  // 改动前这两个模块不存在：动态加载，加载失败时相关各组记失败
  const writeMod = await import("../requirement-matrix-write").catch(() => null);
  const backfillMod = await import("../zh-backfill").catch(() => null);

  console.log("FIX-22 requirements tab converge — isolated DB");
  const stamp = Date.now().toString(36);
  const OWNER = `rtowner_${stamp}`;
  const MEMBER = `rtmember_${stamp}`;
  const OUTSIDER = `rtout_${stamp}`;
  const ORG = `rtorg_${stamp}`;
  const email = (id: string) => `${id}@fixture.test`;
  delete process.env.TENDER_RFQ_AUTO_DRAFT_ENABLED;
  delete process.env.TENDER_RFQ_FOLLOWUP_PREAPPROVAL_ENABLED;

  for (const id of [OWNER, MEMBER, OUTSIDER]) await db.user.create({ data: { id, email: email(id), name: `Fixture ${id}`, role: "user" } });
  await db.organization.create({ data: { id: ORG, name: "Fixture Buyer Inc.", code: `rt-${stamp}`, ownerId: OWNER } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: OWNER, role: "org_admin", status: "active" } });
  await db.organizationMember.create({ data: { orgId: ORG, userId: MEMBER, role: "org_member", status: "active" } });

  const projectIds: string[] = [];
  let seq = 0;
  async function mkProject(name = "Fixture Tender") {
    seq += 1;
    const id = `rtproj_${stamp}_${seq}`;
    projectIds.push(id);
    await db.project.create({ data: { id, name: `${name} ${stamp}-${seq}`, orgId: ORG, ownerId: OWNER, workDomain: "tender", intakeStatus: "dispatched" } });
    await db.projectMember.create({ data: { projectId: id, userId: MEMBER, role: "viewer", status: "active" } });
    return id;
  }
  let runSeq = 0;
  async function mkRun(projectId: string, status: string, o: { minutesAgo?: number; nextAttemptAt?: Date | null; summaryJson?: Json; errorCode?: string; errorMessageSanitized?: string } = {}) {
    runSeq += 1;
    const run = await db.tenderAnalysisRun.create({
      data: {
        orgId: ORG,
        projectId,
        status,
        idempotencyKey: `rt-${stamp}-${runSeq}`,
        sourceHashFingerprint: "fixture",
        createdById: OWNER,
        createdAt: new Date(Date.now() - (o.minutesAgo ?? 0) * 60_000),
        nextAttemptAt: o.nextAttemptAt ?? null,
        summaryJson: (o.summaryJson ?? {}) as object,
        errorCode: o.errorCode ?? null,
        errorMessageSanitized: o.errorMessageSanitized ?? null,
      },
    });
    return run.id;
  }
  type ReqOpt = { reviewStatus?: string; category?: string; zh?: string; en?: string; mandatory?: boolean; evidenceRequired?: boolean; complianceStatus?: string };
  async function mkReqs(projectId: string, runId: string, n: number, opt: (i: number) => ReqOpt = () => ({})) {
    const rows = Array.from({ length: n }, (_, i) => {
      const o = opt(i);
      return {
        projectId,
        analysisRunId: runId,
        requirementCode: `R-${String(i + 1).padStart(3, "0")}`,
        category: o.category ?? "safety",
        originalRequirement: o.en ?? `Fixture requirement number ${i + 1} must be met.`,
        chineseTranslation: o.zh ?? `示例要求第 ${i + 1} 条必须满足。`,
        mandatory: o.mandatory ?? true,
        evidenceRequired: o.evidenceRequired ?? false,
        complianceStatus: o.complianceStatus ?? "NOT_ASSESSED",
        reviewStatus: o.reviewStatus ?? "AI_EXTRACTED",
      };
    });
    await db.tenderExtractedRequirement.createMany({ data: rows });
    const created = await db.tenderExtractedRequirement.findMany({ where: { analysisRunId: runId }, orderBy: { requirementCode: "asc" }, select: { id: true } });
    return created.map((r) => r.id);
  }
  const cookieOf = async (userId: string) => `qy_session=${await createSession({ sub: userId, email: email(userId), role: "user" })}`;
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  async function getMatrix(projectId: string, runId?: string | null, userId = OWNER) {
    const url = `http://localhost/api/projects/${projectId}/bid-fit${runId ? `?runId=${encodeURIComponent(runId)}` : ""}`;
    const res = await route.GET(new NextRequest(url, { headers: { cookie: await cookieOf(userId) } }), params(projectId));
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function postMatrix(projectId: string, body: unknown, userId = OWNER) {
    const res = await route.POST(
      new NextRequest(`http://localhost/api/projects/${projectId}/bid-fit`, { method: "POST", headers: { cookie: await cookieOf(userId), "content-type": "application/json" }, body: JSON.stringify(body) }),
      params(projectId),
    );
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function postTranslate(projectId: string, userId = OWNER) {
    const res = await translateRoute.POST(new NextRequest(`http://localhost/api/projects/${projectId}/bid-fit/translate`, { method: "POST", headers: { cookie: await cookieOf(userId) } }), params(projectId));
    return { status: res.status, body: (await res.json()) as Json };
  }
  async function approve(projectId: string, runId: string) {
    const res = await approveRoute.POST(
      new NextRequest(`http://localhost/api/projects/${projectId}/tender-analysis/runs/${runId}/approve`, { method: "POST", headers: { cookie: await cookieOf(OWNER), "content-type": "application/json" }, body: JSON.stringify({ confirmAllRequirements: false }) }),
      { params: Promise.resolve({ id: projectId, runId }) },
    );
    return { status: res.status, body: (await res.json()) as Json };
  }
  const reqState = async (ids: string[]) =>
    Object.fromEntries((await db.tenderExtractedRequirement.findMany({ where: { id: { in: ids } }, select: { id: true, reviewStatus: true, chineseTranslation: true, originalRequirement: true, mandatory: true, evidenceRequired: true, complianceStatus: true } })).map((r) => [r.id, r]));
  const summaryOf = async (runId: string) => ((await db.tenderAnalysisRun.findUnique({ where: { id: runId }, select: { summaryJson: true } }))?.summaryJson ?? {}) as Json;
  const matrixOf = async (runId: string) => ((await summaryOf(runId)).bidFitMatrix ?? {}) as Record<string, { fit: string; provenance?: { via?: string } }>;
  const audits = (runId: string) => db.auditLog.findMany({ where: { orgId: ORG, action: "tender_requirement_matrix_mark", targetId: runId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const V = { matrixVersion: 2 };

  // 假的模型：把每条译成「中文译文：…」。mode 控制失败 / 只译带标记的 / 在翻译途中做点别的
  let invokerCalls = 0;
  let invokerMode: "ok" | "fail" | "marked-only" = "ok";
  let duringTranslate: (() => Promise<void>) | null = null;
  let invokerDelayMs = 0;
  const fakeInvoker = async (req: { userPrompt: string }) => {
    invokerCalls += 1;
    if (duringTranslate) {
      const f = duringTranslate;
      duringTranslate = null;
      await f();
    }
    if (invokerDelayMs > 0) await sleep(invokerDelayMs);
    if (invokerMode === "fail") throw new Error("fixture model down: RAW-MODEL-ERROR-XYZ");
    const parsed = JSON.parse(req.userPrompt) as { items: Array<{ i: number; text: string }> };
    const items = parsed.items.map((it) => ({ i: it.i, zh: invokerMode === "marked-only" && !it.text.includes("[T]") ? it.text : `中文译文：${it.text.slice(0, 20)}` }));
    return { content: JSON.stringify({ items }), model: "fixture-model-RAWOUT", elapsedMs: 1 };
  };
  let collected: Array<Promise<unknown>> = [];
  let scheduleThrows = false;
  // deferTasks：交出的补翻先不跑，等 drain 时才跑（「交出之后、开始之前」要插一步的用例用，免得补翻抢在那一步之前开始）
  let deferTasks = false;
  let deferred: Array<() => Promise<unknown>> = [];
  if (backfillMod) {
    backfillMod.setZhBackfillDepsForTests({
      schedule: (task) => {
        if (scheduleThrows) throw new Error("after() 不可用（测试）");
        if (deferTasks) {
          deferred.push(task);
          return;
        }
        collected.push(Promise.resolve().then(task));
      },
      invoker: fakeInvoker as never,
    });
  }
  const drain = async () => {
    const list = collected;
    collected = [];
    const later = deferred;
    deferred = [];
    return Promise.all([...list, ...later.map((t) => t())]);
  };
  const reset = () => {
    invokerCalls = 0;
    invokerMode = "ok";
    duringTranslate = null;
    invokerDelayMs = 0;
    scheduleThrows = false;
    deferTasks = false;
  };

  // 每一组单独兜住：一组抛错（改动前接口还没有新字段时常见）记一条失败，后面的组照跑
  async function group(name: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      ok(false, `「${name}」这一组运行出错`, e instanceof Error ? e.message.split("\n")[0] : String(e));
    }
  }

  try {
    /* ── 1. 两处读同一次分析（12-3 的形状）── */
    console.log("\n[哪次分析]");
    await group("哪次分析", async () => {
      const p = await mkProject("12-3 Indoor Flag");
      const older = await mkRun(p, "REVIEW_REQUIRED", { minutesAgo: 120 });
      await mkReqs(p, older, 73);
      const newer = await mkRun(p, "AGENT_FAILED", { minutesAgo: 60 });
      await mkReqs(p, newer, 54);
      const r = await getMatrix(p);
      const run = r.body.run as Json | null;
      ok(
        r.status === 200 && r.body.runId === newer && (r.body.requirements as unknown[]).length === 54 && run?.status === "AGENT_FAILED" && run?.completed === false && run?.isLatest === true && r.body.total === 54,
        "12-3：不带分析 id 时矩阵取较新的「AI 分析未完成」那份，54 条、标明未完成",
        { status: r.status, runId: r.body.runId, run, n: (r.body.requirements as unknown[] | undefined)?.length },
      );
      const listRes = await runsRoute.GET(new NextRequest(`http://localhost/api/projects/${p}/tender-analysis/runs?latest=1`, { headers: { cookie: await cookieOf(OWNER) } }), params(p));
      const list = (await listRes.json()) as { run?: { id: string; willAutoRetry?: boolean } };
      ok(list.run?.id === newer && list.run?.willAutoRetry === false, "分析面板读的列表接口取的是同一条；列表项带「是否还会自动重试」", list.run);
      const old = await getMatrix(p, older);
      ok(old.status === 200 && (old.body.run as Json)?.isLatest === false && (old.body.requirements as unknown[]).length === 73, "带较早那份的 id 读：照样返回，标明不是最新一条", old.body.run);
    });

    /* ── 2. 未完成、不是最新、旧页面：409 ── */
    console.log("\n[只读与 409]");
    await group("只读与 409", async () => {
      const p = await mkProject();
      const run = await mkRun(p, "AGENT_ANALYZING");
      const ids = await mkReqs(p, run, 3);
      const before = JSON.stringify(await summaryOf(run));
      const r = await postMatrix(p, { runId: run, requirementId: ids[0], fit: "HAVE", ...V });
      const st = await reqState(ids);
      ok(r.status === 409 && r.body.error === "这次分析未完成，完成后才能标注" && st[ids[0]].reviewStatus === "AI_EXTRACTED" && JSON.stringify(await summaryOf(run)) === before && (await audits(run)).length === 0, "分析中的那一份：409「这次分析未完成，完成后才能标注」，审阅状态与摘要都没变，没有审计", r.body);
      const g = await getMatrix(p);
      ok(g.status === 200 && (g.body.run as Json).completed === false && (g.body.requirements as unknown[]).length === 3, "分析中已有要求：矩阵照样列出（只读）");

      const p2 = await mkProject();
      const a = await mkRun(p2, "REVIEW_REQUIRED", { minutesAgo: 30 });
      const aIds = await mkReqs(p2, a, 2);
      await mkRun(p2, "PENDING", { minutesAgo: 1 });
      const beforeA = JSON.stringify(await summaryOf(a));
      const s = await postMatrix(p2, { runId: a, requirementId: aIds[0], fit: "HAVE", ...V });
      ok(s.status === 409 && s.body.error === "页面上的分析已有更新，已为你重新加载" && s.body.code === "stale_run" && (await reqState(aIds))[aIds[0]].reviewStatus === "AI_EXTRACTED" && JSON.stringify(await summaryOf(a)) === beforeA, "页面停在 A、项目又新建了 B：对 A 的标注 409「页面上的分析已有更新，已为你重新加载」，A 不变", s.body);

      const p3 = await mkProject();
      const r3 = await mkRun(p3, "REVIEW_REQUIRED");
      const ids3 = await mkReqs(p3, r3, 2);
      const noV = await postMatrix(p3, { runId: r3, requirementId: ids3[0], fit: "HAVE" });
      const exact = await postMatrix(p3, { runId: r3, action: "apply-memory", mode: "exact" });
      const exactV = await postMatrix(p3, { runId: r3, action: "apply-memory", mode: "exact", ...V });
      ok(
        noV.status === 409 && noV.body.error === "页面版本过旧，请刷新页面后再标注" && exact.status === 409 && exact.body.error === "页面版本过旧，请刷新页面后再标注" && exactV.status === 409 &&
          (await reqState(ids3))[ids3[0]].reviewStatus === "AI_EXTRACTED" && Object.keys(await matrixOf(r3)).length === 0 && (await audits(r3)).length === 0,
        "旧页面：不带 matrixVersion: 2、或带 mode: \"exact\" 的带入，409「页面版本过旧，请刷新页面后再标注」，什么都没写",
        { noV: noV.body, exact: exact.body },
      );
      const memberPost = await postMatrix(p3, { runId: r3, requirementId: ids3[0], fit: "HAVE", ...V }, MEMBER);
      ok(memberPost.status === 403 && (await reqState(ids3))[ids3[0]].reviewStatus === "AI_EXTRACTED", "只有项目读权限的成员不能写（403）");
    });

    /* ── 3. 五态推出确认状态（D4 的表）── */
    console.log("\n[等待审核时的写入]");
    await group("等待审核时的写入", async () => {
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const ids = await mkReqs(p, run, 6, (i) => ({ reviewStatus: i === 1 ? "REJECTED" : "AI_EXTRACTED" }));
      const r1 = await postMatrix(p, { runId: run, requirementId: ids[0], fit: "HAVE", ...V });
      let st = await reqState(ids);
      let mx = await matrixOf(run);
      ok(r1.status === 200 && mx[ids[0]]?.fit === "HAVE" && st[ids[0]].reviewStatus === "CONFIRMED", "待确认的要求选「已有」：五态为已有、审阅状态为已确认", r1.body);
      ok((r1.body.counts as Json)?.confirmed === 1 && (r1.body.counts as Json)?.rejected === 1 && (r1.body.counts as Json)?.pending === 4 && !("rfqAutoDraft" in r1.body), "成功响应带三项计数，没有 rfqAutoDraft", r1.body.counts);
      const r2 = await postMatrix(p, { runId: run, requirementId: ids[1], fit: "BUILD", ...V });
      st = await reqState(ids);
      mx = await matrixOf(run);
      ok(r2.status === 200 && mx[ids[1]]?.fit === "BUILD" && st[ids[1]].reviewStatus === "CONFIRMED", "已驳回的要求改选「可开发」：回到已确认");
      await postMatrix(p, { runId: run, requirementId: ids[2], fit: "RFI", ...V });
      const rfiCount = (b: Json) => {
        const mx0 = (b.matrix ?? {}) as Record<string, { fit?: string }>;
        return ((b.requirements as Array<{ id: string; reviewStatus: string }>) ?? []).filter((r) => r.reviewStatus !== "REJECTED" && mx0[r.id]?.fit === "RFI").length;
      };
      const rfiBefore = rfiCount((await getMatrix(p)).body);
      const r3 = await postMatrix(p, { runId: run, requirementId: ids[2], fit: "NOT_A_REQUIREMENT", ...V });
      st = await reqState(ids);
      mx = await matrixOf(run);
      ok(r3.status === 200 && st[ids[2]].reviewStatus === "REJECTED" && !(ids[2] in mx) && Object.values(mx).every((x) => x.fit !== "NOT_A_REQUIREMENT"), "已标「需 RFI」的改选「这不是要求」：已驳回、去掉五态，不是第六种五态", { mx, r: r3.body });
      const rfiAfter = rfiCount((await getMatrix(p)).body);
      ok(rfiBefore === 1 && rfiAfter === 0, "矩阵上「需 RFI」的计数减 1", { rfiBefore, rfiAfter });
      const batchNotReq = await postMatrix(p, { runId: run, requirementIds: [ids[3], ids[4]], fit: "NOT_A_REQUIREMENT", ...V });
      ok(batchNotReq.status === 400 && (await reqState(ids))[ids[3]].reviewStatus === "AI_EXTRACTED", "没有批量的「这不是要求」（400，一条都不改）", batchNotReq.body);

      // 批量「设为已有」：12 条可见里 9 未标、1 条「这不是要求」、2 条已标
      const p2 = await mkProject();
      const run2 = await mkRun(p2, "REVIEW_REQUIRED");
      const ids2 = await mkReqs(p2, run2, 12, (i) => ({ reviewStatus: i === 9 ? "REJECTED" : "AI_EXTRACTED" }));
      await postMatrix(p2, { runId: run2, requirementId: ids2[10], fit: "NO_GO", ...V });
      await postMatrix(p2, { runId: run2, requirementId: ids2[11], fit: "PARTNER", ...V });
      const b = await postMatrix(p2, { runId: run2, requirementIds: ids2, fit: "HAVE", ...V });
      st = await reqState(ids2);
      mx = await matrixOf(run2);
      ok(
        b.status === 200 && ids2.slice(0, 9).every((id) => mx[id]?.fit === "HAVE" && st[id].reviewStatus === "CONFIRMED") && st[ids2[9]].reviewStatus === "REJECTED" && !(ids2[9] in mx) && mx[ids2[10]]?.fit === "NO_GO" && mx[ids2[11]]?.fit === "PARTNER",
        "「未标 9 条全部设为已有」：那 9 条为已有且已确认；「这不是要求」那条与已标的 2 条不变（在锁里按库里的标注重新筛）",
        { mx, b: b.body },
      );
      const a2 = await audits(run2);
      const last = JSON.parse(a2[a2.length - 1]?.afterData ?? "{}") as { action?: string; requirementIds?: string[]; changedCount?: number };
      ok(a2.length === 3 && a2[a2.length - 1].userId === OWNER && last.action === "HAVE" && last.changedCount === 9 && (last.requirementIds ?? []).length === 9, "批量设为已有留一条审计：操作者、分析、动作、要求号与实际改了几条", last);

      // 一并确认上线前的「标了五态、仍待确认」
      const p3 = await mkProject();
      const run3 = await mkRun(p3, "REVIEW_REQUIRED");
      const ids3 = await mkReqs(p3, run3, 5);
      const legacyMarks = Object.fromEntries(ids3.slice(0, 3).map((id) => [id, { fit: "RFI", noteZh: null, by: OWNER, at: new Date().toISOString() }]));
      await db.tenderAnalysisRun.update({ where: { id: run3 }, data: { summaryJson: { bidFitMatrix: legacyMarks } } });
      const g3 = await getMatrix(p3);
      ok(((g3.body.requirements as Array<{ id: string; reviewStatus: string }>) ?? []).filter((r) => r.reviewStatus === "AI_EXTRACTED").length === 5 && Object.keys((g3.body.matrix as Json) ?? {}).length === 3, "上线前的数据：读的时候不改库（3 条仍待确认，标注原样）");
      const cm = await postMatrix(p3, { runId: run3, action: "confirm-marked", ...V });
      st = await reqState(ids3);
      mx = await matrixOf(run3);
      const a3 = await audits(run3);
      ok(
        cm.status === 200 && ids3.slice(0, 3).every((id) => st[id].reviewStatus === "CONFIRMED" && mx[id]?.fit === "RFI") && ids3.slice(3).every((id) => st[id].reviewStatus === "AI_EXTRACTED") && a3.length === 1,
        "「把这 3 条一并确认」：这 3 条变为已确认、五态不变，有一条审计",
        cm.body,
      );
      const g3b = await getMatrix(p3);
      const rows3 = (g3b.body.requirements as Array<{ id: string; reviewStatus: string }>) ?? [];
      const mx3 = (g3b.body.matrix as Record<string, unknown>) ?? {};
      ok(rows3.filter((r) => r.reviewStatus === "AI_EXTRACTED" && r.id in mx3).length === 0, "之后已没有「已标未确认」的行（那一行消失）");

      // 合规记忆：逐字一致的不在打开页面时自动带入，由人点「采纳全部历史建议」
      const pOther = await mkProject("Other Tender");
      const textSame = "The supplier shall provide a written warranty of 5 years for all fabric.";
      const textSame2 = "All units shall be delivered within 30 days after award.";
      await recordCompliancePosition({ orgId: ORG, userId: OWNER, requirement: { text: textSame, code: "X-1", category: "warranty" }, fit: "PARTNER", noteZh: null, project: { id: pOther, name: "Other Tender" } });
      await recordCompliancePosition({ orgId: ORG, userId: OWNER, requirement: { text: textSame2, code: "X-2", category: "delivery" }, fit: "BUILD", noteZh: null, project: { id: pOther, name: "Other Tender" } });
      const p4 = await mkProject();
      const run4 = await mkRun(p4, "REVIEW_REQUIRED");
      const ids4 = await mkReqs(p4, run4, 3, (i) => ({ en: i === 0 ? textSame : i === 1 ? textSame2 : "Unrelated clause about parking." }));
      const g4 = await getMatrix(p4);
      const sugg = (g4.body.suggestions as Array<{ requirementId: string; kind: string }>) ?? [];
      st = await reqState(ids4);
      ok(sugg.length === 2 && Object.keys(await matrixOf(run4)).length === 0 && ids4.every((id) => st[id].reviewStatus === "AI_EXTRACTED"), "打开页面：与历史确认逐字一致的 2 条仍是未标、待确认，「合规记忆」列着可采纳的条数", sugg);
      const am = await postMatrix(p4, { runId: run4, action: "apply-memory", mode: "all", ...V });
      st = await reqState(ids4);
      mx = await matrixOf(run4);
      ok(am.status === 200 && mx[ids4[0]]?.fit === "PARTNER" && mx[ids4[0]]?.provenance?.via === "memory" && mx[ids4[1]]?.fit === "BUILD" && st[ids4[0]].reviewStatus === "CONFIRMED" && st[ids4[1]].reviewStatus === "CONFIRMED" && st[ids4[2]].reviewStatus === "AI_EXTRACTED", "「采纳全部历史建议」：带入候选那项（带来源）并算作已确认", { mx, am: am.body });
      const KEYS7 = "fit,kind,noteZh,requirementId,score,sourceProjectName,sourceRequirementCode";
      ok(sugg.every((s) => Object.keys(s).sort().join() === KEYS7), "B6 E02 候选只带 7 个字段（不带别的项目的要求原文与记录号）", sugg);
      const g4b = await getMatrix(p4);
      ok(
        !JSON.stringify(am.body).includes("claimId") && !JSON.stringify(g4b.body).includes("claimId") && !("claimId" in ((mx[ids4[0]]?.provenance ?? {}) as Json)) && am.body.applied === 2,
        "A3 采纳后：写接口与读接口的响应、库里的来源都没有记忆记录号；响应带实际写了几条（2）",
        { prov: mx[ids4[0]]?.provenance, applied: am.body.applied },
      );
    });

    /* ── 4. 批准之后 ── */
    console.log("\n[批准之后]");
    await group("批准之后", async () => {
      const p = await mkProject();
      const run = await mkRun(p, "APPROVED");
      const ids = await mkReqs(p, run, 4, (i) => ({ reviewStatus: ["CONFIRMED", "AI_EXTRACTED", "REJECTED", "AI_EXTRACTED"][i] }));
      await db.tenderAnalysisRun.update({ where: { id: run }, data: { summaryJson: { bidFitMatrix: { [ids[0]]: { fit: "HAVE", noteZh: null, by: OWNER, at: new Date().toISOString() } } } } });
      const a = await postMatrix(p, { runId: run, requirementId: ids[0], fit: "PARTNER", ...V });
      const b = await postMatrix(p, { runId: run, requirementId: ids[1], fit: "HAVE", ...V });
      const c = await postMatrix(p, { runId: run, requirementId: ids[2], fit: "HAVE", ...V });
      const d = await postMatrix(p, { runId: run, requirementId: ids[3], fit: "NOT_A_REQUIREMENT", ...V });
      const e = await postMatrix(p, { runId: run, action: "confirm-marked", ...V });
      const st = await reqState(ids);
      const mx = await matrixOf(run);
      ok(a.status === 200 && mx[ids[0]]?.fit === "PARTNER" && st[ids[0]].reviewStatus === "CONFIRMED", "已批准：已确认的要求从「已有」改为「需 Partner」，审阅状态仍是已确认");
      ok(b.status === 200 && mx[ids[1]]?.fit === "HAVE" && st[ids[1]].reviewStatus === "AI_EXTRACTED", "已批准：待确认的要求标「已有」，审阅状态仍是待确认");
      ok(c.status === 409 && c.body.error === "批准后已驳回的要求不能再标注" && !(ids[2] in mx) && st[ids[2]].reviewStatus === "REJECTED", "已批准：已驳回的要求 409「批准后已驳回的要求不能再标注」，都不变", c.body);
      ok(d.status === 409 && e.status === 409 && st[ids[3]].reviewStatus === "AI_EXTRACTED" && !(ids[3] in mx), "已批准：不提供「这不是要求」与「一并确认」（409）");
      ok(
        d.body.code === "approved_locked" && e.body.code === "approved_locked" && d.body.error === "分析已批准，确认状态不能再改" && e.body.error === "分析已批准，确认状态不能再改",
        "B9 W20 已批准时「这不是要求」与「一并确认」整次拒绝：code 为 approved_locked、白话为「分析已批准，确认状态不能再改」",
        { d: d.body, e: e.body },
      );
      ok((await audits(run)).length === 0, "批准后的标注不改审阅状态，不写审计");
      const bb = await postMatrix(p, { runId: run, requirementIds: [ids[3], ids[2]], fit: "BUILD", ...V });
      const st2 = await reqState(ids);
      const mx2 = await matrixOf(run);
      ok(bb.status === 200 && mx2[ids[3]]?.fit === "BUILD" && st2[ids[3]].reviewStatus === "AI_EXTRACTED" && !(ids[2] in mx2), "已批准的批量只填五态、不碰已驳回的行");
    });

    /* ── 5. 审计在提交之后，写不进去不影响写入 ── */
    console.log("\n[审计]");
    if (!writeMod) ok(false, "写入模块 requirement-matrix-write.ts 存在");
    else await group("审计", async () => {
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const ids = await mkReqs(p, run, 3);
      let seenCommitted: string | null = null;
      writeMod.setRequirementMatrixWriteHooksForTests({
        audit: async () => {
          seenCommitted = (await db.tenderExtractedRequirement.findUnique({ where: { id: ids[0] }, select: { reviewStatus: true } }))?.reviewStatus ?? null;
          throw new Error("审计表写不进去（测试）");
        },
      });
      const r = await postMatrix(p, { runId: run, requirementIds: [ids[0], ids[1]], fit: "HAVE", ...V });
      writeMod.setRequirementMatrixWriteHooksForTests(null);
      const st = await reqState(ids);
      ok(r.status === 200 && st[ids[0]].reviewStatus === "CONFIRMED" && st[ids[1]].reviewStatus === "CONFIRMED" && seenCommitted === "CONFIRMED", "审计写入抛错：两条仍是已有且已确认，接口返回成功；审计是在写入提交之后写的", { r: r.body, seenCommitted });
      const ok2 = await postMatrix(p, { runId: run, requirementIds: [ids[2]], fit: "HAVE", ...V });
      const a = await audits(run);
      const data = JSON.parse(a[0]?.afterData ?? "{}") as { action?: string; requirementIds?: string[]; changedCount?: number };
      ok(ok2.status === 200 && a.length === 1 && a[0].targetType === "tender_analysis_run" && a[0].projectId === p && data.changedCount === 1 && data.requirementIds?.[0] === ids[2], "正常时有一条审计，记下分析、动作、要求号与改了几条", data);
    });

    /* ── 6. 批准与标注并发 ── */
    console.log("\n[并发]");
    if (writeMod) await group("并发", async () => {
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const ids = await mkReqs(p, run, 2);
      let approvePromise: Promise<{ status: number; body: Json }> | null = null;
      let statusWhileLocked: string | null = null;
      writeMod.setRequirementMatrixWriteHooksForTests({
        inLock: async () => {
          approvePromise = approve(p, run);
          await sleep(500);
          statusWhileLocked = (await db.tenderAnalysisRun.findUnique({ where: { id: run }, select: { status: true } }))?.status ?? null;
        },
      });
      const mark = await postMatrix(p, { runId: run, requirementId: ids[0], fit: "HAVE", ...V });
      writeMod.setRequirementMatrixWriteHooksForTests(null);
      const ap = approvePromise ? await approvePromise : null;
      const st = await reqState(ids);
      const now = await db.tenderAnalysisRun.findUnique({ where: { id: run }, select: { status: true } });
      ok(mark.status === 200 && statusWhileLocked === "REVIEW_REQUIRED" && ap?.status === 200 && now?.status === "APPROVED" && st[ids[0]].reviewStatus === "CONFIRMED", "标注先拿到锁：批准等它提交后才改状态；结果与「先标注、后批准」相同", { mark: mark.body, ap: ap?.body, statusWhileLocked });
      const after = await postMatrix(p, { runId: run, requirementId: ids[1], fit: "HAVE", ...V });
      ok(after.status === 200 && (await reqState(ids))[ids[1]].reviewStatus === "AI_EXTRACTED", "批准之后再标：按已批准处理，审阅状态不变");
    });

    /* ── 7. 询价单按矩阵上的确认取行；投标草稿不收已驳回 ── */
    console.log("\n[询价单与投标草稿]");
    await group("询价单与投标草稿", async () => {
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const ids = await mkReqs(p, run, 3, () => ({ category: "product" }));
      await postMatrix(p, { runId: run, requirementId: ids[0], fit: "HAVE", ...V });
      await postMatrix(p, { runId: run, requirementId: ids[1], fit: "NO_GO", ...V });
      await postMatrix(p, { runId: run, requirementId: ids[2], fit: "NOT_A_REQUIREMENT", ...V });
      const ap = await approve(p, run);
      const inputs = await loadRfqRequirementInputs(p);
      const identity = {
        denyList: buildProjectIdentityDenyList({ projectName: "P", solicitationNumber: null, clientOrganization: null, closeDate: null, timeZone: "America/Toronto", facts: { tenderNumber: [], buyer: [], projectTitle: [], closingDatetime: [], location: [] }, allowedEmails: [] }),
        reference: "RFQ-TEST-2026-FIX22",
      };
      const built = buildRfqDocument({ identity, buyerDisplayName: "B", closeDate: null, now: new Date(), requirements: inputs.requirements, facts: inputs.facts });
      const codes = built.ok ? built.doc.lineItems.map((l) => l.requirementCode) : [];
      const excluded = built.ok ? built.doc.excluded : [];
      ok(ap.status === 200 && codes.join() === "R-001,R-002" && excluded.some((x) => x.requirementCode === "R-003" && x.reason === "not_confirmed"), "矩阵上选「已有」「No-Go」的两条进询价单行项；「这不是要求」那条不在，排除清单记 not_confirmed", { codes, excluded, ap: ap.status });

      const p2 = await mkProject();
      const run2 = await mkRun(p2, "REVIEW_REQUIRED");
      const ids2 = await mkReqs(p2, run2, 3, (i) => ({ reviewStatus: i === 1 ? "REJECTED" : "AI_EXTRACTED" }));
      await db.tenderAnalysisRun.update({ where: { id: run2 }, data: { summaryJson: { bidFitMatrix: { [ids2[1]]: { fit: "HAVE", noteZh: null, by: OWNER, at: new Date().toISOString() } } } } });
      await postMatrix(p2, { runId: run2, requirementId: ids2[0], fit: "NOT_A_REQUIREMENT", ...V });
      await postMatrix(p2, { runId: run2, requirementId: ids2[2], fit: "HAVE", ...V });
      const inputs2 = await gatherBidDraftInputs({ projectId: p2, orgId: ORG, userId: OWNER });
      const draftCodes = (inputs2?.requirements ?? []).map((r) => r.code);
      const meta = await draftRoute.GET(new NextRequest(`http://localhost/api/projects/${p2}/bid-draft`, { headers: { cookie: await cookieOf(OWNER) } }), params(p2));
      const metaBody = (await meta.json()) as Json;
      ok(draftCodes.join() === "R-003", "起草投标文件：矩阵上「这不是要求」的与上线前驳回、仍带旧标注的都不在合规表里", draftCodes);
      ok(metaBody.requirementCount === 1 && metaBody.markedCount === 1, "起草元信息的要求条数与已标条数都不算已驳回的", metaBody);
    });

    /* ── 8. 全部要求、批量上限、来源、跨项目 ── */
    console.log("\n[条数、来源、跨项目]");
    await group("条数、来源、跨项目", async () => {
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const long = `长译文${"很".repeat(500)}`;
      const ids = await mkReqs(p, run, 320, (i) => ({ zh: i === 0 ? long : undefined, en: i === 0 ? `Long original ${"x".repeat(600)}` : undefined }));
      const g = await getMatrix(p);
      const rows = (g.body.requirements as Array<{ id: string; textZh: string; textOriginal: string }>) ?? [];
      const first = rows.find((r) => r.id === ids[0]);
      ok(rows.length === 320 && g.body.total === 320 && first?.textZh === long && (first?.textOriginal ?? "").length > 600, "320 条的分析：读接口返回 320 条，长译文与原文都是全文", { n: rows.length, len: first?.textZh.length });
      const big = await postMatrix(p, { runId: run, requirementIds: ids.slice(0, 301), fit: "HAVE", ...V });
      ok(big.status === 400 && Object.keys(await matrixOf(run)).length === 0, "一次批量 301 条：整体拒绝，没有任何一条被改", big.body);

      const doc = await db.projectDocument.create({ data: { projectId: p, title: "RFP.pdf", url: "https://fixture.test/rfp.pdf", fileType: "pdf", source: "upload", parseStatus: "done" } });
      await db.tenderAnalysisRunDocument.create({ data: { runId: run, documentId: doc.id, contentHash: "fixture-hash" } });
      await db.tenderAnalysisSourceRef.create({ data: { runId: run, documentId: doc.id, pageNumber: 12, originalTextSnippet: "Section 4.2 The supplier shall ...", extractionMethod: "unpdf", requirementId: ids[1] } });
      const g2 = await getMatrix(p);
      const rows2 = (g2.body.requirements as Array<{ id: string; source: { locationLabel?: string; snippet?: string } | null }>) ?? [];
      const withSrc = rows2.find((r) => r.id === ids[1]);
      const noSrc = rows2.find((r) => r.id === ids[2]);
      ok(withSrc?.source?.locationLabel === "RFP.pdf · p.12" && withSrc?.source?.snippet === "Section 4.2 The supplier shall ..." && noSrc?.source === null, "有来源的返回「RFP.pdf · p.12」与原文摘录；没有来源的返回空", { withSrc: withSrc?.source, noSrc: noSrc?.source });

      const other = await mkProject();
      const otherRun = await mkRun(other, "REVIEW_REQUIRED");
      const otherIds = await mkReqs(other, otherRun, 1, () => ({ zh: "别的项目的秘密要求" }));
      const cross = await getMatrix(p, otherRun);
      ok(cross.status === 404 && !JSON.stringify(cross.body).includes("别的项目的秘密要求"), "带上另一个项目的分析 id 读：404，没有那份分析的内容", cross.body);
      const mixed = await postMatrix(p, { runId: run, requirementIds: [ids[3], ids[4], otherIds[0]], fit: "HAVE", ...V });
      const st = await reqState([ids[3], ids[4], otherIds[0]]);
      ok(mixed.status === 404 && [ids[3], ids[4], otherIds[0]].every((id) => st[id].reviewStatus === "AI_EXTRACTED"), "批量里混进别的分析的要求：404，3 条都没变", mixed.body);
      const outsider = await getMatrix(p, null, OUTSIDER);
      ok(outsider.status === 403 || outsider.status === 404, "组织外的人读不到（守卫拒绝）", outsider.status);
    });

    /* ── 9. 矩阵标注不触发自动起草 ── */
    console.log("\n[不触发起草]");
    await group("不触发起草", async () => {
      process.env.TENDER_RFQ_AUTO_DRAFT_ENABLED = "1";
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const ids = await mkReqs(p, run, 1, () => ({ category: "product" }));
      const r = await postMatrix(p, { runId: run, requirementId: ids[0], fit: "HAVE", ...V });
      const inquiries = await db.projectInquiry.count({ where: { projectId: p } });
      const cards = await db.pendingAction.count({ where: { projectId: p } });
      ok(r.status === 200 && !("rfqAutoDraft" in r.body) && inquiries === 0 && cards === 0, "最后一条待确认的要求在矩阵上选「已有」：没有询价轮次与审批卡，响应里没有 rfqAutoDraft", r.body);
      delete process.env.TENDER_RFQ_AUTO_DRAFT_ENABLED;
    });

    /* ── 10. 自动补翻 ── */
    console.log("\n[自动补翻]");
    if (!backfillMod) ok(false, "补翻模块 zh-backfill.ts 存在");
    else await group("自动补翻", async () => {
      const english = (i: number) => ({ zh: `Requirement ${i + 1} must be submitted in English only [T].`, en: `Requirement ${i + 1} must be submitted in English only [T].` });
      const zhOf = (b: Json) => (b.zh ?? {}) as { state?: string; englishCount?: number; attempt?: number };
      const zhRec = async (runId: string) => ((await summaryOf(runId)).zhBackfill ?? null) as { autoAttempts?: number; autoLastTranslated?: number | null; last?: { translated: number } | null } | null;

      // a. 落库前的中文化被跳过：20 条英文，读权限的人打开矩阵
      reset();
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const ids = await mkReqs(p, run, 20, english);
      const g = await getMatrix(p, null, MEMBER);
      ok(g.status === 200 && zhOf(g.body).state === "auto" && zhOf(g.body).attempt === 1 && collected.length === 1, "有读权限的人打开矩阵：接口先返回「自动补翻中」，补翻交给响应发出后执行", g.body.zh);
      await drain();
      const st = await reqState(ids);
      ok(ids.every((id) => st[id].chineseTranslation.startsWith("中文译文：") && st[id].originalRequirement.includes("English only")), "随后这 20 条被替换为中文，原文不变");
      const rec1 = await zhRec(run);
      ok(rec1?.autoAttempts === 1 && rec1?.autoLastTranslated === 20 && rec1?.last?.translated === 20, "补翻记录：自动 1 次、译成 20 条", rec1);
      const g2 = await getMatrix(p);
      ok(zhOf(g2.body).state === "none" && collected.length === 0, "已经是中文：不再发起补翻，什么都不显示", g2.body.zh);

      // b. 所有译文都是中文
      reset();
      const pz = await mkProject();
      const rz = await mkRun(pz, "REVIEW_REQUIRED");
      await mkReqs(pz, rz, 3);
      const gz = await getMatrix(pz);
      ok(zhOf(gz.body).state === "none" && collected.length === 0 && invokerCalls === 0, "所有译文都是中文：不发起补翻、没有模型调用", gz.body.zh);

      // c. 带旧的分析 id 读
      reset();
      const po = await mkProject();
      const oldRun = await mkRun(po, "APPROVED", { minutesAgo: 60 });
      await mkReqs(po, oldRun, 3, english);
      await mkRun(po, "REVIEW_REQUIRED", { minutesAgo: 1 });
      const go = await getMatrix(po, oldRun);
      ok(go.status === 200 && zhOf(go.body).state === "none" && collected.length === 0 && (await zhRec(oldRun)) === null, "带较早那份的 id 读：不发起补翻，那份的次数不变", go.body.zh);

      // d. 第 1 次一条也没译成
      reset();
      invokerMode = "fail";
      const pf = await mkProject();
      const rf = await mkRun(pf, "REVIEW_REQUIRED");
      await mkReqs(pf, rf, 5, english);
      await getMatrix(pf);
      await drain();
      const gf = await getMatrix(pf);
      ok(collected.length === 0 && zhOf(gf.body).state === "fallback" && (await zhRec(rf))?.autoAttempts === 1, "第 1 次模型调用全部失败：之后打开矩阵不再自动补翻，状态为「自动补翻没译完」", { zh: gf.body.zh, rec: await zhRec(rf) });
      const memberView = await getMatrix(pf, null, MEMBER);
      ok(zhOf(memberView.body).state === "fallback" && zhOf(memberView.body).englishCount === 5, "兜底时读接口给出还是英文的要求条数（卡片据此写说明或给按钮）");

      // e. 第 1 次中断
      reset();
      const pi = await mkProject();
      const ri = await mkRun(pi, "REVIEW_REQUIRED", { summaryJson: { zhBackfill: { startedAt: new Date(Date.now() - 200_000).toISOString(), startedKind: "auto", autoAttempts: 1, autoLastTranslated: null, last: null } } });
      await mkReqs(pi, ri, 4, english);
      const gi = await getMatrix(pi);
      ok(collected.length === 0 && zhOf(gi.body).state === "fallback", "第 1 次开始后没写下结果、超过 150 秒：不再自动补翻，状态为「自动补翻没译完」", gi.body.zh);

      // f. 第 1 次译了一部分 → 发第 2 次，之后不再
      reset();
      invokerMode = "marked-only";
      const pp = await mkProject();
      const rp = await mkRun(pp, "REVIEW_REQUIRED");
      const idsP = await mkReqs(pp, rp, 8, (i) => (i < 5 ? english(i) : { zh: `Plain english clause ${i}`, en: `Plain english clause ${i}` }));
      await getMatrix(pp);
      await drain();
      const rec2 = await zhRec(rp);
      const gp = await getMatrix(pp);
      ok(rec2?.autoAttempts === 1 && rec2?.autoLastTranslated === 5 && zhOf(gp.body).state === "auto" && zhOf(gp.body).attempt === 2 && collected.length === 1, "第 1 次译成 5 条、还剩 3 条英文：再打开矩阵发起第 2 次", { rec2, zh: gp.body.zh });
      await drain();
      const gp2 = await getMatrix(pp);
      ok(collected.length === 0 && (await zhRec(rp))?.autoAttempts === 2 && zhOf(gp2.body).state === "fallback", "第 2 次之后不论结果都不再自动补翻", { zh: gp2.body.zh });
      ok((await reqState(idsP))[idsP[6]].chineseTranslation === "Plain english clause 6", "没译成的条目保留原样");

      // g. 两个人同时打开
      reset();
      invokerDelayMs = 300;
      const pc = await mkProject();
      const rc = await mkRun(pc, "REVIEW_REQUIRED");
      await mkReqs(pc, rc, 6, english);
      const [x1, x2] = await Promise.all([getMatrix(pc), getMatrix(pc, null, MEMBER)]);
      await drain();
      ok(zhOf(x1.body).state === "auto" && zhOf(x2.body).state === "auto" && (await zhRec(rc))?.autoAttempts === 1 && invokerCalls === 1, "两个请求同时读同一次有英文的分析：两个响应都是「自动补翻中」，只补翻一次、只计 1 次", { calls: invokerCalls, rec: await zhRec(rc) });

      // h. 补翻期间有人标注
      reset();
      const pm = await mkProject();
      const rm = await mkRun(pm, "REVIEW_REQUIRED");
      const idsM = await mkReqs(pm, rm, 4, english);
      duringTranslate = async () => {
        await postMatrix(pm, { runId: rm, requirementId: idsM[0], fit: "HAVE", ...V });
      };
      await getMatrix(pm);
      await drain();
      const stM = await reqState(idsM);
      const mxM = await matrixOf(rm);
      ok(mxM[idsM[0]]?.fit === "HAVE" && stM[idsM[0]].reviewStatus === "CONFIRMED" && idsM.every((id) => stM[id].chineseTranslation.startsWith("中文译文：")), "补翻开始后、写回之前有人标「已有」：写回后这条仍是已有且已确认，其余译文是中文", { mxM, stM });

      // i. 手动补翻接口：补翻中 409；最新一条未完成 409
      reset();
      const pb = await mkProject();
      const rb = await mkRun(pb, "REVIEW_REQUIRED", { summaryJson: { zhBackfill: { startedAt: new Date(Date.now() - 10_000).toISOString(), startedKind: "auto", autoAttempts: 1, autoLastTranslated: null, last: null } } });
      await mkReqs(pb, rb, 2, english);
      const tb = await postTranslate(pb);
      ok(tb.status === 409 && tb.body.error === "正在自动翻译，请稍候" && invokerCalls === 0, "自动补翻进行中点「翻译成中文」：409「正在自动翻译，请稍候」", tb.body);
      const pu = await mkProject();
      const ru1 = await mkRun(pu, "REVIEW_REQUIRED", { minutesAgo: 60 });
      const idsU1 = await mkReqs(pu, ru1, 2, english);
      const ru2 = await mkRun(pu, "AGENT_FAILED", { minutesAgo: 1 });
      const idsU2 = await mkReqs(pu, ru2, 2, english);
      const tu = await postTranslate(pu);
      const stU = await reqState([...idsU1, ...idsU2]);
      ok(tu.status === 409 && tu.body.error === "这次分析未完成，完成后再翻译" && [...idsU1, ...idsU2].every((id) => !stU[id].chineseTranslation.startsWith("中文译文：")) && invokerCalls === 0, "最新一条为「AI 分析未完成」时手动补翻：409，两份都没有被翻译", tu.body);
      // 手动补翻成功时返回字段不变，写回频控戳
      const pk = await mkProject();
      const rk = await mkRun(pk, "REVIEW_REQUIRED", { summaryJson: { zhBackfill: { startedAt: new Date(Date.now() - 400_000).toISOString(), startedKind: "auto", autoAttempts: 2, autoLastTranslated: 0, last: { at: new Date(Date.now() - 300_000).toISOString(), kind: "auto", translated: 0, failed: 2 } } } });
      await mkReqs(pk, rk, 2, english);
      const tk = await postTranslate(pk);
      const sk = await summaryOf(rk);
      ok(tk.status === 200 && tk.body.ok === true && tk.body.translated === 2 && typeof (tk.body.byKind as Json)?.requirements === "number" && typeof sk.bidFitTranslateAt === "string" && ((sk.zhBackfill as Json)?.autoAttempts === 2), "兜底按钮的手动补翻：成功返回原来的字段，写下频控戳，不占自动次数", tk.body);
      const tk2 = await postTranslate(pk);
      ok(tk2.status === 429, "手动补翻 60 秒频控照旧（429）");

      // j. 交出去抛错
      reset();
      scheduleThrows = true;
      const pt = await mkProject();
      const rt = await mkRun(pt, "REVIEW_REQUIRED");
      await mkReqs(pt, rt, 3, english);
      const gt = await getMatrix(pt);
      ok(gt.status === 200 && zhOf(gt.body).state === "fallback" && zhOf(gt.body).englishCount === 3 && (await zhRec(rt)) === null, "A7 补翻没能交给「响应发出后执行」：不计次数，状态转为兜底（有写权限的人看到「翻译成中文」）", gt.body.zh);
      scheduleThrows = false;

      // k. 语义字段不动
      reset();
      const ps = await mkProject();
      const rs = await mkRun(ps, "REVIEW_REQUIRED");
      const idsS = await mkReqs(ps, rs, 3, (i) => ({ ...english(i), mandatory: i !== 1, evidenceRequired: i === 2, complianceStatus: i === 0 ? "COMPLIANT" : "PARTIAL" }));
      await postMatrix(ps, { runId: rs, requirementId: idsS[0], fit: "RFI", ...V });
      const beforeS = await reqState(idsS);
      const mxBefore = JSON.stringify(await matrixOf(rs));
      await getMatrix(ps);
      await drain();
      const afterS = await reqState(idsS);
      ok(
        idsS.every((id) => afterS[id].originalRequirement === beforeS[id].originalRequirement && afterS[id].mandatory === beforeS[id].mandatory && afterS[id].evidenceRequired === beforeS[id].evidenceRequired && afterS[id].complianceStatus === beforeS[id].complianceStatus && afterS[id].reviewStatus === beforeS[id].reviewStatus) &&
          JSON.stringify(await matrixOf(rs)) === mxBefore && idsS.every((id) => afterS[id].chineseTranslation.startsWith("中文译文：")),
        "补翻前后，每条要求的原文、是否强制、是否需证据、合规判定、审阅状态与五态标注都相同",
      );
    });

    /* ── 11. 响应里不输出什么 ── */
    console.log("\n[不输出]");
    await group("不输出", async () => {
      reset();
      const p = await mkProject();
      const run = await mkRun(p, "FAILED", { errorCode: "INTERNAL_CODE_X9", errorMessageSanitized: "worker stack trace SECRET-TRACE" });
      await mkReqs(p, run, 2);
      const g = await getMatrix(p);
      const s = JSON.stringify(g.body);
      ok(g.status === 200 && (g.body.run as Json)?.willAutoRetry === false && !s.includes("INTERNAL_CODE_X9") && !s.includes("SECRET-TRACE") && !/errorCode|errorMessage/.test(s), "不会再重试的「分析失败」：响应里没有错误码与内部错误文本", g.body.run);
      const p2 = await mkProject();
      const run2 = await mkRun(p2, "REVIEW_REQUIRED", { summaryJson: { zhBackfill: { startedAt: new Date(Date.now() - 5_000).toISOString(), startedKind: "auto", autoAttempts: 1, autoLastTranslated: null, last: null } } });
      await mkReqs(p2, run2, 2, () => ({ zh: "English text only here", en: "English text only here" }));
      const g2 = await getMatrix(p2);
      const s2 = JSON.stringify(g2.body);
      ok(
        (g2.body.zh as Json)?.state === "auto" && !/zhBackfill|startedAt|autoAttempts|autoLastTranslated|fixture-model-RAWOUT|RAW-MODEL-ERROR/.test(s2) && !/margin|winningBidPrice|estimatedValue|grossMargin/i.test(s2),
        "正在补翻的分析：响应里没有补翻记录原文、模型原文，也没有价格与毛利字段",
      );
    });

    /* ── 12. 第一轮修订：补翻与写入 ── */
    console.log("\n[第一轮修订]");
    const english2 = (i: number) => ({ zh: `Requirement ${i + 1} must be submitted in English only [T].`, en: `Requirement ${i + 1} must be submitted in English only [T].` });
    const zhOf2 = (b: Json) => (b.zh ?? {}) as { state?: string; englishCount?: number; attempt?: number };
    const zhRec2 = async (runId: string) => ((await summaryOf(runId)).zhBackfill ?? null) as { autoAttempts?: number; autoLastTranslated?: number | null } | null;
    if (!backfillMod || !writeMod) ok(false, "补翻模块与写入模块都存在");
    else await group("第一轮修订：补翻", async () => {
      // A1（探针 P3e）：450 条，前 400 条是强制的中文，后 50 条是非强制的英文
      reset();
      const p = await mkProject();
      const run = await mkRun(p, "REVIEW_REQUIRED");
      const ids = await mkReqs(p, run, 450, (i) => (i < 400 ? { mandatory: true } : { ...english2(i), mandatory: false }));
      const g = await getMatrix(p);
      await drain();
      const st = await reqState(ids.slice(400));
      const g2 = await getMatrix(p);
      ok(zhOf2(g.body).state === "auto" && zhOf2(g.body).englishCount === 50 && ids.slice(400).every((id) => st[id].chineseTranslation.startsWith("中文译文：")) && zhOf2(g2.body).state === "none", "A1 450 条、后 50 条是非强制英文：补翻后这 50 条被译到，之后没有英文、没有兜底按钮", { zh: g.body.zh, after: g2.body.zh });

      // A2（探针 P3f）：交出之后项目新建了分析，旧那份不开始、不占次数
      reset();
      const pa = await mkProject();
      const ra = await mkRun(pa, "REVIEW_REQUIRED", { minutesAgo: 5 });
      const idsA = await mkReqs(pa, ra, 3, english2);
      deferTasks = true;
      const ga = await getMatrix(pa);
      await mkRun(pa, "PENDING");
      const resA = (await drain()) as Array<{ started: boolean; reason?: string }>;
      const stA = await reqState(idsA);
      ok(zhOf2(ga.body).state === "auto" && resA[0]?.started === false && resA[0]?.reason === "not_latest" && (await zhRec2(ra)) === null && invokerCalls === 0 && idsA.every((id) => !stA[id].chineseTranslation.startsWith("中文译文：")), "A2 交出补翻之后项目新建了分析：旧那份不开始补翻、不占次数、没有模型调用", resA);

      // A6：手动补翻进行中再点，说「正在翻译成中文…」
      reset();
      const pm6 = await mkProject();
      const r6 = await mkRun(pm6, "REVIEW_REQUIRED", { summaryJson: { zhBackfill: { startedAt: new Date(Date.now() - 10_000).toISOString(), startedKind: "manual", autoAttempts: 2, autoLastTranslated: 0, last: null } } });
      await mkReqs(pm6, r6, 2, english2);
      const t6 = await postTranslate(pm6);
      ok(t6.status === 409 && t6.body.error === "正在翻译成中文…" && invokerCalls === 0, "A6 手动补翻进行中再点「翻译成中文」：409「正在翻译成中文…」", t6.body);

      // B1：事实与关键事实的补翻（并入 probe-facts）；翻译途中有人改了一条事实与一个关键事实槽
      reset();
      const pf = await mkProject();
      const rf = await mkRun(pf, "REVIEW_REQUIRED", { summaryJson: { criticalFacts: { buyer: { status: "KNOWN", text: "The buyer is the City of Example." }, closing: { status: "KNOWN", text: "Bids close on March 3 at noon." }, scope: { status: "UNKNOWN", text: null } } } });
      await mkReqs(pf, rf, 1);
      const f1 = await db.tenderAnalysisFact.create({ data: { runId: rf, statementKind: "CONFIRMED_FACT", contentZh: "Delivery must be within thirty days." } });
      const f2 = await db.tenderAnalysisFact.create({ data: { runId: rf, statementKind: "CONFIRMED_FACT", contentZh: "Warranty is five years for all items." } });
      duringTranslate = async () => {
        await db.tenderAnalysisFact.update({ where: { id: f2.id }, data: { contentZh: "人工改过的事实" } });
        const sj0 = await summaryOf(rf);
        await db.tenderAnalysisRun.update({ where: { id: rf }, data: { summaryJson: { ...sj0, criticalFacts: { ...(sj0.criticalFacts as Json), closing: { status: "KNOWN", text: "人工改过的截止时间" } } } as object } });
      };
      const gf = await getMatrix(pf);
      const scheduledF = collected.length;
      await drain();
      const facts = Object.fromEntries((await db.tenderAnalysisFact.findMany({ where: { runId: rf }, select: { id: true, contentZh: true } })).map((f) => [f.id, f.contentZh]));
      const cf = ((await summaryOf(rf)).criticalFacts ?? {}) as Record<string, { status?: string; text?: string | null }>;
      ok(zhOf2(gf.body).state === "auto" && zhOf2(gf.body).englishCount === 0 && scheduledF === 1, "B1 只有事实与关键事实是英文：读接口照样交出补翻（中文化状态「自动补翻中」，要求英文条数为 0）", gf.body.zh);
      ok((facts[f1.id] ?? "").startsWith("中文译文：") && cf.buyer?.text?.startsWith("中文译文：") === true, "B1 事实与关键事实被译成中文并写回", { f1: facts[f1.id], buyer: cf.buyer });
      ok(facts[f2.id] === "人工改过的事实" && cf.closing?.text === "人工改过的截止时间" && cf.scope?.status === "UNKNOWN" && cf.scope?.text === null, "B1 翻译途中有人改过的事实与关键事实槽：写回不覆盖（按行 / 按槽有条件写回）", { f2: facts[f2.id], closing: cf.closing });
      const gf2 = await getMatrix(pf);
      ok(zhOf2(gf2.body).state === "none", "B1 只剩事实里有中文改过的那条：不显示兜底按钮与说明", gf2.body.zh);

      // B1：只有事实是英文、关键事实是中文
      reset();
      const pg = await mkProject();
      const rg = await mkRun(pg, "REVIEW_REQUIRED", { summaryJson: { criticalFacts: { buyer: { status: "KNOWN", text: "买方是示例市政府。" } } } });
      await mkReqs(pg, rg, 1);
      const g1 = await db.tenderAnalysisFact.create({ data: { runId: rg, statementKind: "CONFIRMED_FACT", contentZh: "All flags shall be packed individually." } });
      await getMatrix(pg);
      await drain();
      const g1after = await db.tenderAnalysisFact.findUnique({ where: { id: g1.id }, select: { contentZh: true } });
      const cfG = ((await summaryOf(rg)).criticalFacts ?? {}) as Record<string, { text?: string }>;
      ok((g1after?.contentZh ?? "").startsWith("中文译文：") && cfG.buyer?.text === "买方是示例市政府。" && invokerCalls === 1, "B1 只有事实是英文、关键事实是中文：事实被译，关键事实原样", { fact: g1after?.contentZh, cf: cfG });

      // B2：要求按行条件写回（翻译途中有人改了一条译文）
      reset();
      const pr = await mkProject();
      const rr = await mkRun(pr, "REVIEW_REQUIRED");
      const idsR = await mkReqs(pr, rr, 3, english2);
      duringTranslate = async () => {
        await db.tenderExtractedRequirement.update({ where: { id: idsR[1] }, data: { chineseTranslation: "人工改过的译文" } });
      };
      await getMatrix(pr);
      await drain();
      const stR = await reqState(idsR);
      ok(stR[idsR[1]].chineseTranslation === "人工改过的译文" && stR[idsR[0]].chineseTranslation.startsWith("中文译文：") && stR[idsR[2]].chineseTranslation.startsWith("中文译文："), "B2 翻译途中有人改了一条要求的译文：写回后保持人改的值，其余两条是中文", stR);

      // B4(b)：补翻途中发起一条不等待的标注，标注在锁里停 300ms；写回后标注仍在
      reset();
      const pb = await mkProject();
      const rb = await mkRun(pb, "REVIEW_REQUIRED");
      const idsB = await mkReqs(pb, rb, 3, english2);
      let lockedResolve: () => void = () => undefined;
      const locked = new Promise<void>((resolve) => {
        lockedResolve = resolve;
      });
      let markP: Promise<{ status: number; body: Json }> | null = null;
      writeMod.setRequirementMatrixWriteHooksForTests({
        inLock: async () => {
          lockedResolve();
          await sleep(300);
        },
      });
      duringTranslate = async () => {
        markP = postMatrix(pb, { runId: rb, requirementId: idsB[0], fit: "BUILD", ...V });
        await locked;
      };
      await getMatrix(pb);
      await drain();
      const markRes = markP ? await markP : null;
      writeMod.setRequirementMatrixWriteHooksForTests(null);
      const mxB = await matrixOf(rb);
      const stB = await reqState(idsB);
      ok(markRes?.status === 200 && mxB[idsB[0]]?.fit === "BUILD" && stB[idsB[0]].reviewStatus === "CONFIRMED" && idsB.every((id) => stB[id].chineseTranslation.startsWith("中文译文：")) && ((await summaryOf(rb)).zhBackfill as Json)?.last != null, "B4(b) 补翻写回时有一条标注正拿着锁：写回等它提交后重读，标注与译文都在", { mxB, markRes });

      // B5：手动补翻接口要写权限（只读成员 403，不调模型）
      reset();
      const pw = await mkProject();
      const rw = await mkRun(pw, "REVIEW_REQUIRED", { summaryJson: { zhBackfill: { startedAt: new Date(Date.now() - 400_000).toISOString(), startedKind: "auto", autoAttempts: 2, autoLastTranslated: 0, last: { at: new Date(Date.now() - 300_000).toISOString(), kind: "auto", translated: 0, failed: 2 } } } });
      await mkReqs(pw, rw, 2, english2);
      const tw = await postTranslate(pw, MEMBER);
      ok(tw.status === 403 && invokerCalls === 0, "B5 只有读权限的成员点「翻译成中文」：403，没有模型调用", tw.body);

      // B6 Z18：自动补翻开始时已经没有英文 → no_english，不占次数
      reset();
      const pz = await mkProject();
      const rz = await mkRun(pz, "REVIEW_REQUIRED");
      await mkReqs(pz, rz, 2);
      const z18 = await backfillMod.runZhBackfill({ runId: rz, kind: "auto", requestStartedAt: Date.now() });
      ok(z18.started === false && (z18 as { reason?: string }).reason === "no_english" && (await zhRec2(rz)) === null && invokerCalls === 0, "B6 Z18 自动补翻开始时已经没有英文：不开始、不占次数", z18);

      // B9 Z12：预算从请求开始算（请求开始 104 秒后才开始，只剩 1 秒，不调模型）
      reset();
      const pq = await mkProject();
      const rq = await mkRun(pq, "REVIEW_REQUIRED", { summaryJson: { zhBackfill: { startedAt: null, startedKind: null, autoAttempts: 2, autoLastTranslated: 0, last: null } } });
      await mkReqs(pq, rq, 2, english2);
      const z12 = await backfillMod.runZhBackfill({ runId: rq, kind: "manual", requestStartedAt: Date.now() - 104_000 });
      ok(z12.started === true && (z12 as { outcome?: { failed: number; llmCalls: number } }).outcome?.failed === 2 && invokerCalls === 0, "B9 Z12 预算按请求开始算：请求开始 104 秒后才开始补翻，只剩约 1 秒，不调模型、2 条记为没译", z12);

      // B9 Z14：手动频控是 60 秒（10 秒前刚翻过 → 429）
      reset();
      const pk = await mkProject();
      const rk = await mkRun(pk, "REVIEW_REQUIRED", { summaryJson: { bidFitTranslateAt: new Date(Date.now() - 10_000).toISOString(), zhBackfill: { startedAt: new Date(Date.now() - 400_000).toISOString(), startedKind: "manual", autoAttempts: 2, autoLastTranslated: 0, last: { at: new Date(Date.now() - 300_000).toISOString(), kind: "manual", translated: 0, failed: 2 } } } });
      await mkReqs(pk, rk, 2, english2);
      const tk = await postTranslate(pk);
      ok(tk.status === 429 && invokerCalls === 0, "B9 Z14 手动补翻 10 秒前刚执行过：429（频控 60 秒）", tk.body);
    });

    await group("第一轮修订：写入", async () => {
      // B3：标注一次，摘要里除 bidFitMatrix 外的键原样保留
      const p = await mkProject();
      const keep = {
        criticalFacts: { buyer: { status: "KNOWN", text: "买方是示例市政府。" } },
        zhBackfill: { startedAt: new Date(Date.now() - 900_000).toISOString(), startedKind: "auto", autoAttempts: 1, autoLastTranslated: 3, last: { at: new Date(Date.now() - 890_000).toISOString(), kind: "auto", translated: 3, failed: 0 } },
        anyOtherKey: { nested: [1, 2, { deep: "值" }] },
      };
      const run = await mkRun(p, "REVIEW_REQUIRED", { summaryJson: keep });
      const ids = await mkReqs(p, run, 2);
      const r = await postMatrix(p, { runId: run, requirementId: ids[0], fit: "HAVE", ...V });
      const after = await summaryOf(run);
      const { bidFitMatrix: _m, ...rest } = after;
      void _m;
      // jsonb 不保留键的顺序：按键排序后再比
      const canon = (v: unknown): string =>
        JSON.stringify(v, (_k, val: unknown) =>
          val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.entries(val as Json).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) : val,
        );
      ok(r.status === 200 && canon(rest) === canon(keep), "B3 标注一次：摘要里除 bidFitMatrix 外的键（关键事实、补翻记录、任意键）深度相等", rest);

      // B4(a)：同一次分析的不同行并发单条标注，标注在锁里停 200ms，两条都在
      const p2 = await mkProject();
      const run2 = await mkRun(p2, "REVIEW_REQUIRED");
      const ids2 = await mkReqs(p2, run2, 2);
      writeMod?.setRequirementMatrixWriteHooksForTests({ inLock: () => sleep(200) });
      const [a, b] = await Promise.all([
        postMatrix(p2, { runId: run2, requirementId: ids2[0], fit: "HAVE", ...V }),
        postMatrix(p2, { runId: run2, requirementId: ids2[1], fit: "PARTNER", ...V }),
      ]);
      writeMod?.setRequirementMatrixWriteHooksForTests(null);
      const mx2 = await matrixOf(run2);
      const st2 = await reqState(ids2);
      ok(a.status === 200 && b.status === 200 && mx2[ids2[0]]?.fit === "HAVE" && mx2[ids2[1]]?.fit === "PARTNER" && st2[ids2[0]].reviewStatus === "CONFIRMED" && st2[ids2[1]].reviewStatus === "CONFIRMED", "B4(a) 同一次分析两行并发标注（锁里各停 200ms）：两条标注都在、都已确认", { mx2 });

      // B9 W13 / F04 / F08：版本号 1 → 409 stale_page；批量 2 条 → applied 2
      const p3 = await mkProject();
      const run3 = await mkRun(p3, "REVIEW_REQUIRED");
      const ids3 = await mkReqs(p3, run3, 3);
      const v1 = await postMatrix(p3, { runId: run3, requirementId: ids3[0], fit: "HAVE", matrixVersion: 1 });
      ok(v1.status === 409 && v1.body.code === "stale_page" && v1.body.error === "页面版本过旧，请刷新页面后再标注" && Object.keys(await matrixOf(run3)).length === 0, "B9 W13 / F04 带 matrixVersion: 1：409，code 为 stale_page，什么都没写", v1.body);
      const two = await postMatrix(p3, { runId: run3, requirementIds: [ids3[0], ids3[1]], fit: "HAVE", ...V });
      ok(two.status === 200 && two.body.applied === 2, "B9 F08 批量 2 条：响应 applied 为 2", two.body);

      // B6 W24：「这不是要求」不写进合规记忆（对照：选五态的会写）
      const p4 = await mkProject();
      const run4 = await mkRun(p4, "REVIEW_REQUIRED");
      const uniqA = `Unique clause ALPHA ${stamp} about flagpole finials.`;
      const uniqB = `Unique clause BRAVO ${stamp} about storage sleeves.`;
      const ids4 = await mkReqs(p4, run4, 2, (i) => ({ en: i === 0 ? uniqA : uniqB }));
      const claimsWith = (t: string) => db.memoryClaim.count({ where: { orgId: ORG, statement: { contains: t.slice(0, 40) } } });
      await postMatrix(p4, { runId: run4, requirementId: ids4[0], fit: "NOT_A_REQUIREMENT", ...V });
      await postMatrix(p4, { runId: run4, requirementId: ids4[1], fit: "HAVE", ...V });
      // 合规记忆在事务外、不等待地写：等对照那条写进去（最多 8 秒），再看「这不是要求」那条
      for (let i = 0; i < 40 && (await claimsWith(uniqB)) === 0; i++) await sleep(200);
      await sleep(300);
      ok((await claimsWith(uniqA)) === 0 && (await claimsWith(uniqB)) === 1, "B6 W24「这不是要求」不写进合规记忆；同时选「已有」的那条写进去了（对照）");

      // B9 E03 / E05：已驳回的要求不进候选；采纳时不带入本项目自己的历史立场
      const pOther = await mkProject("Other Tender E");
      const textE3 = `Rejected-candidate clause ${stamp}: banners shall be hemmed.`;
      const textE5 = `Own-project clause ${stamp}: poles shall be anodized.`;
      await recordCompliancePosition({ orgId: ORG, userId: OWNER, requirement: { text: textE3, code: "E-3", category: "product" }, fit: "BUILD", noteZh: null, project: { id: pOther, name: "Other Tender E" } });
      const p5 = await mkProject();
      await recordCompliancePosition({ orgId: ORG, userId: OWNER, requirement: { text: textE5, code: "E-5", category: "product" }, fit: "NO_GO", noteZh: null, project: { id: p5, name: "Own Tender" } });
      const run5 = await mkRun(p5, "REVIEW_REQUIRED");
      const ids5 = await mkReqs(p5, run5, 2, (i) => (i === 0 ? { en: textE3, reviewStatus: "REJECTED" } : { en: textE5 }));
      const g5 = await getMatrix(p5);
      const sugg5 = (g5.body.suggestions as Array<{ requirementId: string }>) ?? [];
      const am5 = await postMatrix(p5, { runId: run5, action: "apply-memory", mode: "all", ...V });
      const mx5 = await matrixOf(run5);
      ok(sugg5.length === 0 && !(ids5[0] in mx5) && !(ids5[1] in mx5) && am5.status === 200 && am5.body.applied === 0, "B9 E03 / E05 已驳回的要求不进候选；本项目自己的历史立场不进候选、采纳时也不带入", { sugg5, am5: am5.body, mx5 });

      // B6 A11：分析失败且有下次重试时间 → 列表接口 willAutoRetry 为 true
      const p6 = await mkProject();
      await mkRun(p6, "FAILED", { nextAttemptAt: new Date(Date.now() + 600_000) });
      const listRes = await runsRoute.GET(new NextRequest(`http://localhost/api/projects/${p6}/tender-analysis/runs?latest=1`, { headers: { cookie: await cookieOf(OWNER) } }), params(p6));
      const list = (await listRes.json()) as { run?: { willAutoRetry?: boolean } };
      ok(list.run?.willAutoRetry === true, "B6 A11 分析失败、带下次重试时间：列表接口 willAutoRetry 为 true", list.run);

      // A3：上线前的数据里来源带着记忆记录号，读接口滤掉
      const p7 = await mkProject();
      const run7 = await mkRun(p7, "REVIEW_REQUIRED");
      const ids7 = await mkReqs(p7, run7, 1);
      await db.tenderAnalysisRun.update({ where: { id: run7 }, data: { summaryJson: { bidFitMatrix: { [ids7[0]]: { fit: "HAVE", noteZh: null, by: OWNER, at: new Date().toISOString(), provenance: { via: "memory", kind: "exact", score: 1, claimId: "claim-of-other-project-XYZ", sourceProjectName: "Other", sourceRequirementCode: "X-9" } } } } } });
      const g7 = await getMatrix(p7);
      const prov7 = (((g7.body.matrix as Json)?.[ids7[0]] as Json)?.provenance ?? {}) as Json;
      ok(!JSON.stringify(g7.body).includes("claim-of-other-project-XYZ") && prov7.via === "memory" && prov7.sourceRequirementCode === "X-9", "A3 上线前的标注来源里带着记忆记录号：读接口只输出白名单里的键", prov7);
    });
  } finally {
    if (backfillMod) backfillMod.setZhBackfillDepsForTests({ schedule: null, invoker: null });
    if (writeMod) writeMod.setRequirementMatrixWriteHooksForTests(null);
    for (const pid of projectIds) {
      await db.auditLog.deleteMany({ where: { projectId: pid } }).catch(() => {});
      await db.tenderAnalysisRun.deleteMany({ where: { projectId: pid } }).catch(() => {});
      await db.projectDocument.deleteMany({ where: { projectId: pid } }).catch(() => {});
      await db.projectMember.deleteMany({ where: { projectId: pid } }).catch(() => {});
      await db.project.deleteMany({ where: { id: pid } }).catch(() => {});
    }
    await db.memoryClaim.deleteMany({ where: { orgId: ORG } }).catch(() => {});
    await db.auditLog.deleteMany({ where: { orgId: ORG } }).catch(() => {});
    await db.organizationMember.deleteMany({ where: { orgId: ORG } }).catch(() => {});
    await db.organization.deleteMany({ where: { id: ORG } }).catch(() => {});
    await db.user.deleteMany({ where: { id: { in: [OWNER, MEMBER, OUTSIDER] } } }).catch(() => {});
    await db.$disconnect();
  }

  console.log(`\nFIX-22 requirements tab converge DB: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
