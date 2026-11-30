/**
 * TREE-6 一键送页：补页在分支里当作刚交来的一页（交给模型、不占读页、不调读网页层、不进读页缓存、续跑不重复、来源 manual）、
 * 第二波有补页照跑、核对员在补页正文里逐字回查（不重读补页网址；普通网址「人工提供，未复读」、政府网址可以已核实；撤回了
 * 未能核对）。假网络 + TREE-1 真读页层 + 假模型 + 假联邦数据 + 内存游标与内存补页。无 DB、无外网：
 * npx tsx src/lib/web-reader/__tests__/tree6-research-intake.test.ts
 */

import type { AdapterContext, AdapterResult } from "@/lib/agent-runtime-v2/adapters";
import type { RunFence } from "@/lib/agent-runtime/lease";
import { readPublicPage } from "@/lib/web-reader";
import type { LlmCallRequest } from "@/lib/tender-understanding/llm";
import type { TavilyDetailedResult } from "@/lib/tender-intel/tavily-client";
import { html, makeWorld, openSession, RESEARCH_JOB, type World } from "./fake-world";
import { runResearchBranch, type BranchRunDeps } from "@/lib/tender-research-tree/branch-run";
import type { BranchIntakePage, CursorWrite, IntakeTextResult, OpenDataResult, ResearchProjectRow, ResearchStore } from "@/lib/tender-research-tree/deps";
import { RESEARCH_STEP_IDS, staticHandoff, BRANCH_DEFS } from "@/lib/tender-research-tree/fork-rules";
import { MANUAL_VERIFY_ZH } from "@/lib/tender-research-tree/verify";
import { verifyViewOf } from "@/lib/tender-research-tree/view";
import type { ResearchAwardRecordV1, ResearchHandoffV1 } from "@/lib/tender-research-tree/types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2500) : "");
  }
}

const ORG = "org1";
const JOB = "job1";
const META = { ...(RESEARCH_JOB.metadata as Record<string, unknown>), researchProjectId: "p1" };
const PROJECT: ResearchProjectRow = {
  id: "p1",
  orgId: ORG,
  workDomain: "tender",
  name: "Waste Bins Supply",
  clientOrganization: "City of Example",
  solicitationNumber: "RFT-2026-11",
  location: "Example",
  category: "Waste bins",
  closeDate: new Date("2026-12-01T00:00:00Z"),
  estimatedValue: 987654,
  ourBidPrice: 876543,
  winningBidPrice: null,
};
const ENV_ON = { TENDER_RESEARCH_TREE_ENABLED: "1", TENDER_EXTERNAL_INTEL_ENABLED: "1", TAVILY_API_KEY: "test-key" };

/** 登录墙后面的那一页：人自己看到、粘贴进来的文字（系统读不到这个网址） */
const PORTAL = "https://portal.example-city.ca/award?id=77";
const INTAKE_TEXT =
  "Members area — Award notice RFT-2023-044. The City of Example awarded the contract to Acme Bins Ltd for 10,000 bins. " +
  "Total value $230,000 including delivery. " +
  "Please keep this information confidential within your organization. ".repeat(6) +
  "SECRET-MEMBERS-ONLY-PARAGRAPH: this sentence only exists behind the login.";
const SENTENCE_W = "awarded the contract to Acme Bins Ltd for 10,000 bins.";
const SENTENCE_A = "Total value $230,000 including delivery.";
const INTAKE: BranchIntakePage = {
  intakeId: "ri_aaaa1111bbbb2222",
  kind: "paste",
  url: PORTAL,
  title: "Award RFT-2023-044",
  text: INTAKE_TEXT,
  byUserId: "u1",
  byName: "王经理",
  at: "2026-11-29T08:00:00.000Z",
};
/** 交给模型的事实（逐字在补页正文里） */
const FACTS = [
  { factType: "winner", value: "Acme Bins Ltd", excerpt: SENTENCE_W, group: "a1" },
  { factType: "award_amount", value: "$230,000", excerpt: SENTENCE_A, group: "a1" },
  { factType: "quantity", value: "10,000", excerpt: SENTENCE_W, group: "a1" },
  { factType: "scope_basis", value: "freight", excerpt: SENTENCE_A, group: "a1" },
];

type Harness = {
  world: World;
  rows: CursorWrite[];
  prompts: LlmCallRequest[];
  searches: string[];
  openDataQueries: string[];
  storeCalls: string[];
  sessions: number;
  run: (stepKey: string, over?: Partial<AdapterContext>) => Promise<AdapterResult>;
};

function makeHarness(opts: {
  intakes?: Record<string, BranchIntakePage[]>;
  /** 审计索引里的有效页数（缺省 = 读出来的页数） */
  validCounts?: Record<string, number>;
  texts?: Record<string, IntakeTextResult>;
  /** 本项目撤回了的补页号（第二波分叉不算来自它们的记录） */
  withdrawn?: string[];
  decide?: (req: LlmCallRequest, n: number, h: { advance: (ms: number) => void }) => unknown;
  search?: (q: string) => TavilyDetailedResult;
  openData?: (q: string) => OpenDataResult;
  pages?: Record<string, string>;
  rows?: CursorWrite[];
  settings?: unknown;
  env?: Record<string, string | undefined>;
  verifyDecide?: (req: LlmCallRequest) => unknown;
}): Harness {
  const world = makeWorld();
  for (const [u, p] of Object.entries(opts.pages ?? {})) world.handlers.set(u, () => html(p));
  const rows: CursorWrite[] = opts.rows ?? [];
  const prompts: LlmCallRequest[] = [];
  const searches: string[] = [];
  const openDataQueries: string[] = [];
  const storeCalls: string[] = [];
  let n = 0;
  let offset = 0;
  let sessions = 0;
  const now = () => world.now() + offset;
  const advance = (ms: number) => {
    offset += ms;
  };
  const store: ResearchStore = {
    loadJob: async (id) => (storeCalls.push("loadJob"), { id, orgId: ORG, status: "running", metadata: META }),
    loadProject: async () => (storeCalls.push("loadProject"), PROJECT),
    loadOrgSettings: async () => (storeCalls.push("loadOrgSettings"), opts.settings ?? null),
    loadCursorRows: async (_o, _j, take) =>
      (storeCalls.push("loadCursorRows"), rows.map((r) => ({ branchKey: r.branchKey, seq: r.seq, kind: r.kind, data: JSON.parse(JSON.stringify(r.data)) })).slice(0, take)),
    writeCursorRow: async (_c, row) => {
      storeCalls.push(`write:${row.kind}`);
      rows.push(JSON.parse(JSON.stringify(row)));
    },
    writeRoomSummary: async () => true,
    loadTenderPages: async () => ({ documentCount: 0, emptyDocumentCount: 0, scannedPages: 0, pages: [] }),
    loadRequirementFacts: async () => ({ quantity: null, contractDays: null }),
    loadBranchIntakes: async (_o, projectId, branchKey) => {
      storeCalls.push(`loadBranchIntakes:${projectId}:${branchKey}`);
      const pages = (opts.intakes ?? {})[branchKey] ?? [];
      return { validCount: (opts.validCounts ?? {})[branchKey] ?? pages.length, pages };
    },
    ...(opts.withdrawn ? { loadWithdrawnIntakeIds: async () => (storeCalls.push("loadWithdrawnIntakeIds"), new Set(opts.withdrawn)) } : {}),
    loadIntakeTexts: async (_o, projectId, ids) => {
      storeCalls.push(`loadIntakeTexts:${projectId}:${ids.join(",")}`);
      return new Map(ids.map((id) => [id, (opts.texts ?? {})[id] ?? { status: "unreadable" as const }]));
    },
  };
  const deps: BranchRunDeps = {
    store,
    external: {
      now,
      env: opts.env ?? ENV_ON,
      search: async (q) => {
        searches.push(q);
        return opts.search ? opts.search(q) : { status: "EMPTY", hits: [], httpStatus: 200 };
      },
      openData: async (q) => {
        openDataQueries.push(q);
        return opts.openData ? opts.openData(q) : { ok: true, rows: [], note: null };
      },
      invokerFor: () => async (req) => {
        prompts.push(req);
        offset += 1_000;
        const d = opts.decide ? opts.decide(req, n++, { advance }) : { next: { action: "finish" } };
        if (d instanceof Error) throw d;
        return { content: typeof d === "string" ? d : JSON.stringify(d), model: "fake-model", elapsedMs: 1 };
      },
      verifierInvokerFor: () => ({
        choice: { model: "fake-verifier", switched: true, noteZh: null },
        invoker: async (req) => {
          prompts.push(req);
          const ids = [...req.userPrompt.matchAll(/^\[(K[0-9a-f]{8})\]/gm)].map((m) => m[1]!);
          const d = opts.verifyDecide ? opts.verifyDecide(req) : { items: ids.map((id) => ({ id, verdict: "supports" })) };
          return { content: JSON.stringify(d), model: "fake-verifier", elapsedMs: 1 };
        },
      }),
      openReadSession: async () => {
        sessions += 1;
        return openSession(world, { job: { ...RESEARCH_JOB, metadata: META } });
      },
      readPage: (url, c) => readPublicPage(url, c),
    },
  };
  const fence: RunFence = { runId: JOB, check: async () => true, guard: async (fn) => fn({} as never) };
  const harness: Harness = {
    world,
    rows,
    prompts,
    searches,
    openDataQueries,
    storeCalls,
    get sessions() {
      return sessions;
    },
    run: (stepKey, over = {}) =>
      runResearchBranch(
        {
          orgId: ORG,
          userId: "u1",
          role: "admin",
          runId: JOB,
          stepKey,
          operationKey: `op:${stepKey}`,
          priorEvidence: {},
          runFence: fence,
          executionBudget: { deadlineAt: now() + 240_000, tickBudgetMs: 240_000 },
          ...over,
        } as AdapterContext,
        deps,
      ),
  };
  return harness;
}

function handoffOf(r: AdapterResult): ResearchHandoffV1 {
  return ((r as { data?: Record<string, unknown> }).data?.researchHandoff ?? null) as ResearchHandoffV1;
}
const latestOf = (req: LlmCallRequest) => req.userPrompt.split("【本轮结果】")[1] ?? "";
/** 本轮结果是那一页补页 → 交回事实；其余结束 */
function decideFacts(req: LlmCallRequest) {
  return latestOf(req).includes("SECRET-MEMBERS-ONLY") ? { facts: FACTS, next: { action: "search", query: "IGNORED-INTAKE-TURN-QUERY" } } : { next: { action: "finish" } };
}

async function main() {
  /* ── 补页当作刚交来的一页 ── */
  console.log("\n[补页交给模型（D3）]");
  let priorHandoff: ResearchHandoffV1 | null = null;
  {
    const hx = makeHarness({ intakes: { [RESEARCH_STEP_IDS.priorAwards]: [INTAKE] }, decide: decideFacts });
    const r = await hx.run(RESEARCH_STEP_IDS.priorAwards);
    const h = handoffOf(r);
    priorHandoff = h;
    const first = hx.prompts[0]!;
    ok(latestOf(first).includes(`读到的网页：${PORTAL}`) && latestOf(first).includes("SECRET-MEMBERS-ONLY-PARAGRAPH"), "第一轮模型请求看到的是这一页补页（网址与正文在本轮结果里）", latestOf(first).slice(0, 400));
    ok(
      /^<untrusted ([0-9a-f]{12})>$[\s\S]*SECRET-MEMBERS-ONLY[\s\S]*^<\/untrusted \1>$/m.test(latestOf(first)) && !first.systemPrompt.includes("SECRET-MEMBERS-ONLY"),
      "补页正文放在不可信块里（块标记带这一次请求的随机串），不进系统提示",
    );
    ok(h.found.length === 4 && h.found.every((f) => f.source === "manual" && f.intake?.intakeId === INTAKE.intakeId && f.intake.byName === "王经理"), "收下的事实来源是 manual、带补页号与提交人", h.found);
    const rec = (h.records ?? []).find((x) => x.source === "manual");
    ok(rec !== undefined && rec.url === PORTAL && rec.amount === "230000.00" && rec.quantity === "10000" && rec.unitPrice === "23.00" && rec.basis.includes("freight"), "组成一条来源 manual 的授标记录（单价、口径照常由代码算）", rec);
    ok(h.usage.reads === 0 && hx.world.log.length === 0 && hx.sessions === 0, "读页次数是 0，读网页层一次都没调用（没建读页会话、没发任何请求）", { reads: h.usage.reads, log: hx.world.log.length, sessions: hx.sessions });
    ok(h.usage.modelCalls === 2 && hx.prompts.length === 2, "补页那一轮占一次模型请求（再加一轮正常的结束）", h.usage);
    ok(!hx.searches.includes("IGNORED-INTAKE-TURN-QUERY"), "补页那一轮模型给的下一步不执行", hx.searches);
    ok(hx.openDataQueries.length >= 1, "补页那一轮不算「请求过模型」：往期同标照样查联邦合同公开数据", hx.openDataQueries);
    const odAt = hx.rows.findIndex((x) => x.kind === "search_sent" && x.data.source === "open_data");
    const ipAt = hx.rows.findIndex((x) => x.kind === "intake_page");
    ok(ipAt >= 0 && odAt > ipAt, "补页在查联邦数据之前交给模型", hx.rows.map((x) => x.kind));
    const ip = hx.rows[ipAt]!;
    ok(JSON.stringify(Object.keys(ip.data).sort()) === JSON.stringify(["at", "chars", "intakeId"]) && ip.data.chars === INTAKE_TEXT.length, "游标记一行「补页」：只有补页号与字数", ip.data);
    const dec = hx.rows.find((x) => x.kind === "decision" && x.data.intakeId === INTAKE.intakeId)!;
    ok(dec && dec.data.ok === true && dec.data.query === undefined && dec.data.url === undefined, "决定行带补页号，不记模型写的搜索词", dec?.data);
    ok(!JSON.stringify(hx.rows).includes("SECRET-MEMBERS-ONLY") && !JSON.stringify(h).includes("SECRET-MEMBERS-ONLY"), "游标与交接单里没有补页正文（事实只留 ≤200 字的摘录）");
    ok(hx.storeCalls.includes(`loadBranchIntakes:p1:${RESEARCH_STEP_IDS.priorAwards}`), "按本项目与这一支读补页");
  }

  /* ── 续跑不重复 ── */
  console.log("\n[续跑]");
  {
    const rows: CursorWrite[] = [];
    const hx = makeHarness({
      rows,
      intakes: { [RESEARCH_STEP_IDS.similar]: [INTAKE] },
      decide: (req, _n, t) => {
        if (latestOf(req).includes("SECRET-MEMBERS-ONLY")) {
          // 这一轮之后离这一片的截止不足一轮：让出
          t.advance(200_000);
          return { facts: FACTS, next: { action: "finish" } };
        }
        return { next: { action: "finish" } };
      },
    });
    const r1 = await hx.run(RESEARCH_STEP_IDS.similar);
    ok(r1.ok && (r1 as { continuation?: unknown }).continuation !== undefined && hx.prompts.length === 1, "处理完一页补页之后这一片让出", r1);
    const r2 = await hx.run(RESEARCH_STEP_IDS.similar);
    const h2 = handoffOf(r2);
    ok(hx.prompts.length === 2 && !latestOf(hx.prompts[1]!).includes("SECRET-MEMBERS-ONLY"), "续跑：这一页不再交给模型", latestOf(hx.prompts[1]!).slice(0, 200));
    ok(rows.filter((x) => x.kind === "intake_page").length === 1 && h2.records?.some((x) => x.source === "manual") === true && h2.usage.modelCalls === 2, "续跑后事实还在（从游标恢复），模型请求合计 2 次", h2.usage);
  }
  {
    // 上一片记了「补页」与模型请求、没来得及交回决定（崩在请求途中）：续跑重新读文件再交一次
    const rows: CursorWrite[] = [
      { orgId: ORG, userId: "u1", jobId: JOB, branchKey: RESEARCH_STEP_IDS.similar, seq: 0, kind: "intake_page", data: { intakeId: INTAKE.intakeId, chars: INTAKE_TEXT.length, at: 1 } },
      { orgId: ORG, userId: "u1", jobId: JOB, branchKey: RESEARCH_STEP_IDS.similar, seq: 1, kind: "model_call", data: { turn: 1, intakeId: INTAKE.intakeId, at: 2 } },
    ];
    const hx = makeHarness({ rows, intakes: { [RESEARCH_STEP_IDS.similar]: [INTAKE] }, decide: decideFacts });
    const h = handoffOf(await hx.run(RESEARCH_STEP_IDS.similar));
    ok(latestOf(hx.prompts[0]!).includes("SECRET-MEMBERS-ONLY") && h.usage.modelCalls === 3 && h.records?.some((x) => x.source === "manual") === true, "没有决定行的补页再交一次（中断那次照样算一次模型请求）", h.usage);
  }
  {
    // 模型请求失败一次：同一片里这一页再交一次；成功后不再交
    const hx = makeHarness({
      intakes: { [RESEARCH_STEP_IDS.similar]: [INTAKE] },
      decide: (req, n) => (n < 2 ? new Error("model down") : decideFacts(req)),
    });
    const h = handoffOf(await hx.run(RESEARCH_STEP_IDS.similar));
    const intakeRows = hx.rows.filter((x) => x.kind === "intake_page").length;
    ok(intakeRows === 2 && h.records?.some((x) => x.source === "manual") === true, "模型请求失败：这一页再交一次（每次交都先记一行「补页」）", { intakeRows, usage: h.usage });
  }

  /* ── 不进读页缓存 ── */
  console.log("\n[不进读页缓存]");
  {
    const PUBLIC_VERSION = "<html><body><p>Public notice: the award results are available to registered members only.</p></body></html>";
    const hx = makeHarness({
      pages: { [PORTAL]: PUBLIC_VERSION },
      intakes: { [RESEARCH_STEP_IDS.priorAwards]: [INTAKE] },
      search: (q) => (q.startsWith("bins") ? { status: "SUCCESS", httpStatus: 200, hits: [{ title: "award", url: PORTAL, snippet: "award" }] } : { status: "EMPTY", hits: [], httpStatus: 200 }),
      decide: (req) => {
        const l = latestOf(req);
        if (l.includes("SECRET-MEMBERS-ONLY")) return { facts: FACTS, next: { action: "finish" } };
        if (l.includes("搜索「bins")) return { next: { action: "read", url: PORTAL } };
        if (l.includes("Public notice")) return { next: { action: "finish" } };
        return { next: { action: "search", query: "bins award City of Example" } };
      },
    });
    await hx.run(RESEARCH_STEP_IDS.priorAwards);
    // 别的支（同类项目）之后读到同一个网址：走读网页层真的去读，拿到的是公开页，不是补页的正文
    const r = await hx.run(RESEARCH_STEP_IDS.similar);
    const readPrompt = hx.prompts.find((p) => latestOf(p).includes("Public notice"));
    ok(hx.world.log.filter((l) => l.url === PORTAL).length === 1 && readPrompt !== undefined, "别的支读这个网址：走读网页层真的去读（发了一次请求）", hx.world.log.map((l) => l.url));
    ok(hx.prompts.filter((p) => latestOf(p).includes("SECRET-MEMBERS-ONLY")).length === 1, "别的支拿不到补页的正文（只有补页那一轮看过）");
    ok(handoffOf(r).found.every((f) => f.source === "web"), "别的支的事实都是网上读到的");
  }

  /* ── 第二波有补页照跑 ── */
  console.log("\n[第二波：有人工补的页照跑]");
  {
    const priorRec: ResearchAwardRecordV1 = {
      recordId: "r-prior",
      kind: "prior_award",
      source: "web",
      url: "https://www.example-city.ca/old",
      fetchedAt: "2026-11-23T00:00:00.000Z",
      referenceNumber: null,
      fields: { winner: { value: "Beta Co", excerpt: "Beta Co won" } },
      basisEvidence: [],
      amount: null,
      quantity: null,
      year: 2022,
      currency: null,
      currencyBasis: "unknown",
      basis: [],
      unitPrice: null,
      comparability: { sameBuyer: "yes", sameSpec: "unknown", quantityInRange: "unknown", recent: "yes", score: 2 },
    };
    const prior = { researchHandoff: { ...staticHandoff(BRANCH_DEFS[RESEARCH_STEP_IDS.priorAwards], "unavailable", "x"), status: "found", notFound: [], records: [priorRec] } };
    const noIntake = makeHarness({ decide: decideFacts });
    const h0 = handoffOf(await noIntake.run(RESEARCH_STEP_IDS.wave2Full, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: prior } }));
    ok(h0.status === "not_needed" && noIntake.prompts.length === 0, "② 有记录、没有补页：第二波甲无需追查");
    const hx = makeHarness({ intakes: { [RESEARCH_STEP_IDS.wave2Full]: [INTAKE] }, decide: decideFacts });
    const h = handoffOf(await hx.run(RESEARCH_STEP_IDS.wave2Full, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: prior } }));
    ok(h.status === "found" && (h.reasonZh ?? "").includes("有人工补的页") && h.records?.some((x) => x.source === "manual") === true, "甲有一页有效补页：照跑，理由句写「有人工补的页」", { s: h.status, r: h.reasonZh });
    // 续跑时那一页的正文偶尔读不出来：跑不跑按审计索引里的有效页数判，已收的事实不丢
    const flaky = makeHarness({ rows: hx.rows.filter((x) => x.kind !== "finish"), intakes: { [RESEARCH_STEP_IDS.wave2Full]: [] }, validCounts: { [RESEARCH_STEP_IDS.wave2Full]: 1 }, decide: decideFacts });
    const hf = handoffOf(await flaky.run(RESEARCH_STEP_IDS.wave2Full, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: prior } }));
    ok(hf.status === "found" && (hf.reasonZh ?? "").includes("有人工补的页（1 页）") && hf.records?.some((x) => x.source === "manual") === true, "正文读不出来也照跑（按有效页数），已经收下的补页事实还在", { s: hf.status, r: hf.reasonZh });
    // 上游往期同标只有一条来自补页的记录：那一页还在 → 第二波甲无需追查；撤回了（重算停下、上游还留着它）→ 不算查到了，照跑
    const manualPrior = { ...priorRec, recordId: "r-prior-manual", source: "manual" as const, intake: { intakeId: "ri_wd00aa11bb22cc33", kind: "paste" as const, byUserId: "u1", byName: "王经理", at: "2026-11-29T08:00:00.000Z" } };
    const priorManual = { researchHandoff: { ...prior.researchHandoff, records: [manualPrior] } };
    const kept = makeHarness({ withdrawn: [], decide: decideFacts });
    const hk = handoffOf(await kept.run(RESEARCH_STEP_IDS.wave2Full, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: priorManual } }));
    const wd = makeHarness({ withdrawn: ["ri_wd00aa11bb22cc33"], decide: decideFacts });
    const hw = handoffOf(await wd.run(RESEARCH_STEP_IDS.wave2Full, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: priorManual } }));
    ok(hk.status === "not_needed" && hw.status !== "not_needed" && wd.storeCalls.includes("loadWithdrawnIntakeIds"), "来自撤回了的补页的上游记录：第二波不算查到了（与剔除一样），照跑", { kept: hk.status, withdrawn: hw.status });
  }

  /* ── 上限与开关 ── */
  console.log("\n[上限、条款与开关]");
  {
    const hx = makeHarness({ intakes: { [RESEARCH_STEP_IDS.similar]: [INTAKE, { ...INTAKE, intakeId: "ri_cccc3333dddd4444" }] }, decide: decideFacts, settings: { researchTree: { limits: { modelCallsPerBranch: 1 } } } });
    const h = handoffOf(await hx.run(RESEARCH_STEP_IDS.similar));
    ok(hx.prompts.length === 1 && h.usage.modelCalls === 1 && h.status === "found" && h.notFound.some((x) => x.reason === "limit"), "补页占这一支的模型次数：组织调到 1 次时只交了第一页，记「到上限」", { p: hx.prompts.length, u: h.usage, nf: h.notFound });
    const cl = makeHarness({ intakes: { [RESEARCH_STEP_IDS.clauses]: [INTAKE] } });
    await cl.run(RESEARCH_STEP_IDS.clauses);
    ok(!cl.storeCalls.some((c) => c.startsWith("loadBranchIntakes")), "条款一支不读补页");
    const off = makeHarness({ env: { TENDER_RESEARCH_TREE_ENABLED: "0" }, intakes: { [RESEARCH_STEP_IDS.similar]: [INTAKE] } });
    await off.run(RESEARCH_STEP_IDS.similar);
    ok(off.storeCalls.length === 0 && off.prompts.length === 0, "开关关：不读库、不读补页、不请求模型");
    const none = makeHarness({ intakes: { [RESEARCH_STEP_IDS.similar]: [] }, decide: decideFacts });
    const hn = handoffOf(await none.run(RESEARCH_STEP_IDS.similar));
    ok(none.prompts.every((p) => !latestOf(p).includes("SECRET-MEMBERS-ONLY")) && !(hn.records ?? []).some((x) => x.source === "manual"), "撤回后（读到的补页里没有它）不再交这一页");
  }

  /* ── 核对 ── */
  console.log("\n[核对：在补页正文里逐字回查（D5）]");
  {
    const prior = { researchHandoff: priorHandoff! };
    const hx = makeHarness({ texts: { [INTAKE.intakeId]: { status: "ok", text: INTAKE_TEXT } }, pages: { [PORTAL]: "<html><body>public</body></html>" } });
    const r = await hx.run(RESEARCH_STEP_IDS.verify, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: prior } });
    const h = handoffOf(r);
    const rid = priorHandoff!.records!.find((x) => x.source === "manual")!.recordId;
    const v = h.verify?.verdicts.find((x) => x.recordId === rid);
    ok(v?.status === "manual_unverified" && v.reasonsZh.includes("系统没有重读这个网址，不进建议区间"), "普通网址的补页：「人工提供，未复读」，原因写系统没有重读、不进建议区间", v);
    ok(hx.world.log.length === 0 && hx.sessions === 0 && h.usage.reads === 0, "核对员的读页里没有补页的网址（不重读）", { log: hx.world.log.map((l) => l.url), u: h.usage });
    ok(hx.storeCalls.some((c) => c === `loadIntakeTexts:p1:${INTAKE.intakeId}`), "按本项目的补页号读正文");
    const vp = hx.prompts.find((p) => p.userPrompt.includes("【待核对的项】"));
    ok(vp !== undefined && /<untrusted [0-9a-f]+>[\s\S]*Acme Bins Ltd[\s\S]*<\/untrusted [0-9a-f]+>/.test(vp.userPrompt) && !vp.userPrompt.includes("SECRET-MEMBERS-ONLY"), "交给核对员那一次请求的原文段取自补页正文，放在它自己的不可信块里（只是值所在处的一小段）", vp?.userPrompt.slice(0, 600));
    const vr = hx.rows.find((x) => x.kind === "verify_result" && x.data.intakeId === INTAKE.intakeId);
    ok(vr !== undefined && !JSON.stringify(vr).includes("SECRET-MEMBERS-ONLY"), "核对的游标只记结果与 ≤200 字的原文段");
    const view = verifyViewOf((r as { data: unknown }).data, { [RESEARCH_STEP_IDS.priorAwards]: prior }, { info: new Map() });
    const rv = view.state === "done" ? view.records.find((x) => x.recordId === rid) : undefined;
    ok(rv?.status === "manual_unverified" && rv.manual?.byZh === "王经理" && rv.manual.screenshot === false && view.state === "done" && view.ranges.length === 0, "读取视图：「人工提供，未复读」、写提交人，不进区间", rv);
  }
  {
    // 同样的补页把网址换成政府域名：可以已核实、进区间
    const GOV = "https://buyandsell.gc.ca/award/77";
    const govIntake = { ...INTAKE, intakeId: "ri_eeee5555ffff6666", url: GOV };
    const mk = makeHarness({ intakes: { [RESEARCH_STEP_IDS.similar]: [govIntake] }, decide: decideFacts });
    const hs = handoffOf(await mk.run(RESEARCH_STEP_IDS.similar));
    const sim = { researchHandoff: hs };
    const hx = makeHarness({ texts: { [govIntake.intakeId]: { status: "ok", text: INTAKE_TEXT } } });
    const h = handoffOf(await hx.run(RESEARCH_STEP_IDS.verify, { priorEvidence: { [RESEARCH_STEP_IDS.similar]: sim } }));
    ok(h.verify?.verdicts[0]?.status === "verified" && h.verify.verifiedCount === 1 && hx.world.log.length === 0, "政府网址的补页：已核实（不重读也不发请求）", h.verify?.verdicts);
    // 截图配政府网址：截图里读出的数不自动采信——照样「人工提供，未复读」
    const shotIntake = { ...govIntake, intakeId: "ri_gggg7777hhhh8888", kind: "screenshot" as const };
    const ms = makeHarness({ intakes: { [RESEARCH_STEP_IDS.similar]: [shotIntake] }, decide: decideFacts });
    const hshot = handoffOf(await ms.run(RESEARCH_STEP_IDS.similar));
    const hv = handoffOf(await makeHarness({ texts: { [shotIntake.intakeId]: { status: "ok", text: INTAKE_TEXT } } }).run(RESEARCH_STEP_IDS.verify, { priorEvidence: { [RESEARCH_STEP_IDS.similar]: { researchHandoff: hshot } } }));
    ok(hv.verify?.verdicts[0]?.status === "manual_unverified" && hv.verify.verdicts[0].reasonsZh.includes("截图，人工抄录，需对照原图确认") && hv.verify.verifiedCount === 0, "截图配政府网址：「人工提供，未复读」，原因写需对照原图确认", hv.verify?.verdicts);
  }
  {
    const prior = { researchHandoff: priorHandoff! };
    const rid = priorHandoff!.records!.find((x) => x.source === "manual")!.recordId;
    const withdrawn = handoffOf(await makeHarness({ texts: { [INTAKE.intakeId]: { status: "withdrawn" } } }).run(RESEARCH_STEP_IDS.verify, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: prior } }));
    const w = withdrawn.verify?.verdicts.find((x) => x.recordId === rid);
    ok(w?.status === "unverifiable" && w.reasonsZh.includes(MANUAL_VERIFY_ZH.withdrawn), "补页撤回了：未能核对", w);
    const gone = handoffOf(await makeHarness({}).run(RESEARCH_STEP_IDS.verify, { priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: prior } }));
    ok(gone.verify?.verdicts.find((x) => x.recordId === rid)?.status === "unverifiable", "补页正文读不出来：未能核对");
    const changed = handoffOf(
      await makeHarness({ texts: { [INTAKE.intakeId]: { status: "ok", text: INTAKE_TEXT.replace("$230,000", "$250,000") } } }).run(RESEARCH_STEP_IDS.verify, {
        priorEvidence: { [RESEARCH_STEP_IDS.priorAwards]: prior },
      }),
    );
    const c = changed.verify?.verdicts.find((x) => x.recordId === rid);
    ok(c?.status === "rejected" && c.reasonsZh.some((x) => x.includes("补页的正文里找不到合同额")), "补页正文里没有这个数：被拒，写明哪一项", c);
  }

  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
