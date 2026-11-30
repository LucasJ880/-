/**
 * 情报调研树的一支（`tender_research_branch` 的处理函数）：一个有上限的循环，一轮 = 一次模型请求。
 *
 * 每一轮：模型提出下一步（搜索 / 读页 / 结束）与针对上一页的事实；代码执行并扣额度；直到模型结束或额度用完。
 * 跨处理切片续跑：每一次模型请求、搜索与读页之前先经租约防栅栏记一条审计（research.branch_step），续跑时从审计
 * 恢复；快到截止就让出。任何问题（模型不可用、搜索未接通、被挡、到上限、读库出错）都交一张写明原因的交接单、
 * 正常完成步骤；只有「不是调研 Job」「计划里没有这一步」这类不该发生的情况返回失败。租约丢了原样抛出交给运行时。
 *
 * TREE-3：条款一支交给条款员（clauses-run.ts）；往期同标在第一轮模型请求之前先查联邦合同公开数据；授标支的事实
 * 由代码组装成授标记录（awards.ts），单价、口径、币种与可比度都由代码算。
 *
 * TREE-6：授标四支开跑时（含续跑）读本项目给这一支的有效人工补页（最多 5 页，最新的优先），在查联邦数据与第一次模型请求
 * 之前一页一页当成刚读到的页交给模型（每页占一次模型请求，不占读页次数、不经读网页层、不进读页缓存；那一轮只提取事实，
 * 模型给的下一步不执行），收下的事实与记录来源记 manual、带补页的出处。第二波的一支有补页时分叉规则本来不跑也照跑。
 */

import type { AdapterContext, AdapterResult } from "@/lib/agent-runtime-v2/adapters";
import { LostLeaseError, type RunFence } from "@/lib/agent-runtime/lease";
import { AGENT_RUN_TERMINAL_STATUSES } from "@/lib/agent-runtime/types";
import { TENDER_CALL_DEADLINE_CODE } from "@/lib/ai/model-policy";
import { callStructured } from "@/lib/tender-understanding/llm";
import { isExternalIntelEnabled } from "@/lib/tender-intel/canadabuys";
import { hasWebSearchKey } from "@/lib/tender-intel/websearch";
import {
  HUMAN_RESEARCH_TRIGGERS,
  normalizeReadableUrl,
  type PageReadResult,
  type ResearchReadContext,
} from "@/lib/web-reader";
import { isResearchTreeEnabledForOrgWithEnv } from "./flags";
import {
  BRANCH_DEFS,
  BRANCH_STEP_IDS,
  NUMERIC_FACT_TYPES,
  RESEARCH_STEP_IDS,
  TEXT_ZH,
  branchDefOf,
  branchOutcome,
  decideWave2Full,
  decideWave2Relaxed,
  dedupeFacts,
  factKey,
  handoffFromOutput,
  withIntakePages,
  recordsOf,
  staticHandoff,
  statusLineZh,
  type BranchDef,
} from "./fork-rules";
import {
  PROJECT_SPEC_TOKENS_MAX,
  assembleRecords,
  decToFixed,
  mergeRecords,
  openDataRecords,
  projectQuantityDec,
  refreshComparability,
  specTokens,
  type ComparabilityContext,
  type OpenDataRow,
} from "./awards";
import { openDataLinesOf, openDataPlanFor, type OpenDataPlanEntry } from "./federal";
import { mergeOpenDataLines } from "./cursor";
import { sanitizeUntrusted } from "./prompt";
import { INTAKE_LIMITS, isIntakeBranchKey } from "./intake-pure";
import { createHash } from "node:crypto";
import { runClausesBranch } from "./clauses-run";
import { runVerifyStep } from "./verify-run";
import { inheritFromOf, inheritedBlockedSitesOf, withInheritedEvidence } from "./rerun";
import { branchDone as done, branchYield as yieldSlice, modelOfLogs } from "./results";
import { allowReadableUrl, checkFact, internalNumberTokens, outboundBlockReason, OUTBOUND_BLOCK_ZH, urlBlockReason } from "./guards";
import { RESEARCH_TREE_LIMITS, RESEARCH_TREE_TIMING, effectiveBranchLimits, effectiveTreeLimits, type BranchLimits } from "./limits";
import {
  BranchDecisionSchema,
  RESEARCH_BRANCH_PROMPT_NAME,
  RESEARCH_BRANCH_PROMPT_VERSION,
  buildBranchSystemPrompt,
  buildBranchUserPrompt,
  type BranchPromptInput,
  type PublicProjectFacts,
} from "./prompt";
import { restoreCursorState, treeReadIndex, type BranchCursorState, type CursorKind, type TreeReadEntry } from "./cursor";
import {
  CURSOR_TAKE,
  externalDeps,
  productionStore,
  type BranchIntakePage,
  type RequirementFactsRow,
  type ResearchExternalDeps,
  type ResearchProjectRow,
  type ResearchStore,
} from "./deps";
import { RESEARCH_HANDOFF_VERSION, type FoundFact, type IntakeRef, type ResearchAwardRecordV1, type ResearchHandoffV1 } from "./types";

export type BranchRunDeps = { external: ResearchExternalDeps; store: ResearchStore };

export function defaultBranchRunDeps(): BranchRunDeps {
  return { external: externalDeps(), store: productionStore };
}

/* ───────────────────────────── 调研 Job 自检 ───────────────────────────── */

export type ResearchJobCheck =
  | { ok: true; projectId: string; initiatedByUserId: string }
  | { ok: false; error: string };

const FINISHED: ReadonlySet<string> = new Set(AGENT_RUN_TERMINAL_STATUSES);

/** 工具只在调研 Job 里跑：组织一致、调研标记齐全、发起方式是人发起的几种、Job 没结束 */
export function checkResearchJob(job: { orgId: string; status?: string; metadata: unknown } | null, orgId: string): ResearchJobCheck {
  if (!job) return { ok: false, error: "RESEARCH_JOB_NOT_FOUND: 调研 Job 不存在" };
  if (job.orgId !== orgId) return { ok: false, error: "RESEARCH_JOB_ORG_MISMATCH: 调研 Job 不属于该组织" };
  if (typeof job.status === "string" && FINISHED.has(job.status)) return { ok: false, error: "RESEARCH_JOB_FINISHED: 调研 Job 已结束" };
  const m = job.metadata && typeof job.metadata === "object" && !Array.isArray(job.metadata) ? (job.metadata as Record<string, unknown>) : {};
  if (m.researchTree !== true || m.workDomain !== "tender" || m.researchTreeVersion !== 1) {
    return { ok: false, error: "NOT_RESEARCH_JOB: 这不是一条调研 Job" };
  }
  const trigger = typeof m.researchTrigger === "string" ? m.researchTrigger : "";
  if (!(HUMAN_RESEARCH_TRIGGERS as readonly string[]).includes(trigger)) {
    return { ok: false, error: "NOT_HUMAN_INITIATED: 调研 Job 不是由人发起的" };
  }
  const projectId = typeof m.researchProjectId === "string" ? m.researchProjectId.trim() : "";
  const initiatedByUserId = typeof m.initiatedByUserId === "string" ? m.initiatedByUserId.trim() : "";
  if (!projectId) return { ok: false, error: "RESEARCH_PROJECT_MISSING: 调研 Job 没有所属项目" };
  if (!initiatedByUserId) return { ok: false, error: "RESEARCH_INITIATOR_MISSING: 调研 Job 没有发起人" };
  return { ok: true, projectId, initiatedByUserId };
}

/**
 * 交给模型的项目公开资料（只这几项；数量只给一个数，合同期只给天数，规格关键词由代码从项目名与类别取）。
 * 项目名、采购方等可能是从标书摘要自动回填的外来文字：同样清洗（块边界、零宽、控制字符）
 */
export function publicProjectFacts(p: ResearchProjectRow, req: RequirementFactsRow | null = null): PublicProjectFacts {
  const clean = (s: string | null) => (s && s.trim() ? sanitizeUntrusted(s.trim(), 200).trim() || null : null);
  const q = projectQuantityDec(req?.quantity ?? null);
  const days = req?.contractDays;
  return {
    name: sanitizeUntrusted(p.name.trim(), 200).trim(),
    buyer: clean(p.clientOrganization),
    solicitationNumber: clean(p.solicitationNumber),
    location: clean(p.location),
    category: clean(p.category),
    closeYear: p.closeDate ? p.closeDate.getUTCFullYear() : null,
    quantity: q ? decToFixed(q, Math.min(q.scale, 3)) : null,
    contractDays: typeof days === "number" && Number.isFinite(days) && days > 0 ? Math.round(days) : null,
    specKeywords: specTokens([p.name, p.category], PROJECT_SPEC_TOKENS_MAX).map((t) => sanitizeUntrusted(t, 40)),
  };
}

/**
 * 模型给的组名 → 组键：小写、空白换成连字符、只留字母数字下划线连字符（「Lot 1」→「lot-1」）。清的时候删过字符、
 * 或长过 12 字，就在截下的前 12 字后面加原文的哈希（「Contract 2024-001」与「…-002」、「Lot 1.1」与「Lot 11」不会被
 * 并成一组）；清完是空的（例如全是中文）只用哈希。
 */
export function groupKeyOf(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  // 先去掉不可见的格式字符与末尾的标点（「Lot 1.」与「Lot 1」是同一组），哈希按小写、空白归一后的写法算
  // （「CONTRACT 2024-001」与「Contract 2024-001」是同一组）
  const norm = raw.normalize("NFKC").replace(/\p{Cf}/gu, "").trim().replace(/[.,;:。，；：]+$/u, "").trim();
  if (!norm) return undefined;
  const full = norm.toLowerCase().replace(/\s+/g, "-");
  const stripped = full.replace(/[^a-z0-9_-]/g, "");
  const hash = createHash("sha256").update(full).digest("hex").slice(0, 8);
  if (!stripped) return `g${hash}`;
  if (stripped === full && stripped.length <= 12) return stripped;
  return `${stripped.slice(0, 12)}~${hash}`;
}

/** 可比度的项目一侧：采购方、数量、参照年（截标年份，没有就今年）、规格关键词（项目名与类别，最多 5 个） */
export function comparabilityContextOf(p: ResearchProjectRow, req: RequirementFactsRow | null, nowMs: number): ComparabilityContext {
  return {
    buyer: p.clientOrganization && p.clientOrganization.trim() ? p.clientOrganization.trim() : null,
    quantity: projectQuantityDec(req?.quantity ?? null),
    refYear: p.closeDate ? p.closeDate.getUTCFullYear() : new Date(nowMs).getUTCFullYear(),
    specTokens: specTokens([p.name, p.category], PROJECT_SPEC_TOKENS_MAX),
  };
}

/** 出错停下时给人看的一句：核对一步不是「一支」 */
function internalErrorZh(def: BranchDef): string {
  return def.kind === "verify" ? TEXT_ZH.verifyInternalError : TEXT_ZH.internalError;
}

/* ───────────────────────────── 入口 ───────────────────────────── */

export async function handleResearchBranch(ctx: AdapterContext): Promise<AdapterResult> {
  return runResearchBranch(ctx, defaultBranchRunDeps());
}

export async function runResearchBranch(ctx: AdapterContext, deps: BranchRunDeps): Promise<AdapterResult> {
  const def = branchDefOf(ctx.stepKey);
  const { external: ext, store } = deps;

  // 开关关：什么都不做（不读库、不写审计、不发请求），先于其它任何判断
  if (!isResearchTreeEnabledForOrgWithEnv(ctx.orgId, ext.env)) {
    return def
      ? done(staticHandoff(def, "flag_off", TEXT_ZH.flagOff))
      : { ok: true, data: { researchSkipped: { status: "flag_off", messageZh: TEXT_ZH.flagOff } } };
  }
  if (!def) return { ok: false, error: `RESEARCH_UNKNOWN_BRANCH: 计划里没有这一支（${String(ctx.stepKey).slice(0, 60)}）` };
  let job: Awaited<ReturnType<ResearchStore["loadJob"]>>;
  try {
    job = await store.loadJob(ctx.runId);
  } catch {
    // 读库出错：这一支以「出错停下了」收尾，不连累别的支与树干（还没有发出任何请求）
    return done(staticHandoff(def, "unavailable", internalErrorZh(def)));
  }
  const jc = checkResearchJob(job, ctx.orgId);
  if (!jc.ok) return { ok: false, error: jc.error };

  // 重查树（TREE-5）：计划之外的支按沿用表读已完成的结果（第二波的分叉、核对员的记录都看合起来的）
  const ownUpstream = Object.keys(ctx.priorEvidence ?? {});
  const inheritSources = inheritFromOf(job?.metadata);
  const inheritedBlocked = inheritedBlockedSitesOf(job?.metadata);
  try {
    ctx = await withInheritedEvidence(ctx, { orgId: ctx.orgId, projectId: jc.projectId, metadata: job?.metadata, load: store.loadInheritedOutputs });
  } catch {
    return done(staticHandoff(def, "unavailable", internalErrorZh(def)));
  }

  if (def.notWired) return done(staticHandoff(def, "unavailable", TEXT_ZH.notWired));

  // 人工补页（TREE-6）：授标四支读本项目给这一支的有效补页（读不出来的当不存在；读库出错这一支以「出错停下了」收尾）
  let intakes: BranchIntakePage[] = [];
  let intakeValidCount = 0;
  if (isIntakeBranchKey(def.stepId) && store.loadBranchIntakes) {
    try {
      const set = await store.loadBranchIntakes(ctx.orgId, jc.projectId, def.stepId);
      intakes = set.pages.slice(0, INTAKE_LIMITS.PAGES_PER_BRANCH_RUN);
      intakeValidCount = Math.max(0, set.validCount);
    } catch {
      return done(staticHandoff(def, "unavailable", internalErrorZh(def)));
    }
  }

  // 第二波：按分叉规则决定跑不跑（有人工补页的照跑）
  let alreadyCovered: string[] = [];
  let reasonZh: string | null = null;
  if (def.wave === 2) {
    // 人已经标成「这条不对」的记录（本项目任何一棵树里）不算查到了：不让它压住第二波；来自撤回了的补页的记录同样不算（TREE-6）
    let excluded: (record: ResearchAwardRecordV1) => boolean = () => false;
    let withdrawnIntakes: ReadonlySet<string> = new Set();
    try {
      if (store.loadExclusionCheck) excluded = await store.loadExclusionCheck(ctx.orgId, jc.projectId);
      if (store.loadWithdrawnIntakeIds) withdrawnIntakes = await store.loadWithdrawnIntakeIds(ctx.orgId, jc.projectId);
    } catch {
      return done(staticHandoff(def, "unavailable", internalErrorZh(def)));
    }
    const notCounted = (r: ResearchAwardRecordV1) => excluded(r) || (r.source === "manual" && Boolean(r.intake) && withdrawnIntakes.has(r.intake!.intakeId));
    const up = (key: string) => withoutExcluded(handoffFromOutput(ctx.priorEvidence?.[key]), notCounted);
    const d = withIntakePages(
      def.stepId === RESEARCH_STEP_IDS.wave2Full
        ? decideWave2Full(up(RESEARCH_STEP_IDS.priorAwards))
        : decideWave2Relaxed([up(RESEARCH_STEP_IDS.similar), up(RESEARCH_STEP_IDS.wave2Full)]),
      // 按审计索引里的有效页数判（续跑时某一页正文偶尔读不出来，也不改这一支跑不跑）
      intakeValidCount,
    );
    if (!d.run) return done(staticHandoff(def, "not_needed", d.reasonZh));
    reasonZh = d.reasonZh;
    alreadyCovered = coveredFrom(
      def.stepId === RESEARCH_STEP_IDS.wave2Full ? [up(RESEARCH_STEP_IDS.similar)] : [up(RESEARCH_STEP_IDS.similar), up(RESEARCH_STEP_IDS.wave2Full)],
    );
  }

  const fence = ctx.runFence;
  if (!fence) return done(staticHandoff(def, "unavailable", internalErrorZh(def)));
  let project: ResearchProjectRow | null;
  let settings: unknown;
  let rows: Awaited<ReturnType<ResearchStore["loadCursorRows"]>>;
  try {
    project = await store.loadProject(jc.projectId);
    settings = await store.loadOrgSettings(ctx.orgId);
    rows = await store.loadCursorRows(ctx.orgId, ctx.runId, CURSOR_TAKE);
  } catch {
    return done(staticHandoff(def, "unavailable", internalErrorZh(def)));
  }
  // 重查树：沿用的几支在它们那一棵里读过的网址也算「这棵树读过」（同一网址一棵树只读一次，按合起来的那棵算）
  let inheritedRows: Awaited<ReturnType<ResearchStore["loadCursorRows"]>> = [];
  if (Object.keys(inheritSources).length > 0 && store.loadInheritedCursorRows) {
    try {
      inheritedRows = await store.loadInheritedCursorRows(ctx.orgId, jc.projectId, inheritSources);
    } catch {
      return done(staticHandoff(def, "unavailable", internalErrorZh(def)));
    }
  }
  if (!project || project.orgId !== ctx.orgId || project.workDomain !== "tender") {
    return done(staticHandoff(def, "unavailable", TEXT_ZH.projectMissing));
  }

  // 核对（TREE-4）：不是分支，不受「每棵树几支、最深几层」的限制；额度按一支满额、再受核对自己的常量上限
  if (def.kind === "verify") {
    const state = restoreCursorState(rows, def.stepId);
    const rec = cursorRecorder({ ctx, def, store, fence, initiatedByUserId: jc.initiatedByUserId, state, now: ext.now });
    const budgetDeadline = ctx.executionBudget?.deadlineAt;
    try {
      return await runVerifyStep({
        ctx,
        def,
        ext,
        // 重查树：本树新查的支排在前面（核对的读页次数先给新记录），上一次被挡的站不再读
        preferBranches: ownUpstream,
        inheritedBlockedSites: inheritedBlocked,
        initiatedByUserId: jc.initiatedByUserId,
        limits: effectiveBranchLimits("full", settings),
        state,
        internalNumbers: internalNumberTokens([project.estimatedValue, project.ourBidPrice, project.winningBidPrice]),
        historyOverflow: rows.length > RESEARCH_TREE_LIMITS.CURSOR_MAX_ROWS,
        record: rec,
        sliceDeadline:
          typeof budgetDeadline === "number" && Number.isFinite(budgetDeadline) ? budgetDeadline : ext.now() + RESEARCH_TREE_TIMING.DEFAULT_SLICE_MS,
        // 人工补页的记录（TREE-6）：在补页的正文里核对（只读本项目的补页；不重读网址）
        loadIntakeTexts: store.loadIntakeTexts ? (ids) => store.loadIntakeTexts!(ctx.orgId, jc.projectId, ids) : undefined,
      });
    } catch (err) {
      if (err instanceof LostLeaseError) throw err;
      const h = staticHandoff(def, "unavailable", TEXT_ZH.verifyInternalError);
      return done({ ...h, usage: { ...h.usage, modelCalls: state.modelCalls, reads: state.reads, searches: state.searches } });
    }
  }

  // 组织把每棵树的分支数或深度调低了：超出的支不跑（交「到上限」）
  const tree = effectiveTreeLimits(settings);
  const index = BRANCH_STEP_IDS.indexOf(def.stepId as (typeof BRANCH_STEP_IDS)[number]) + 1;
  if (index > tree.maxBranches || def.depth > tree.maxDepth) {
    const h = staticHandoff(def, "unavailable", TEXT_ZH.limit);
    return done({
      ...h,
      status: "limit",
      statusZh: statusLineZh("limit", 0),
      reasonZh: index > tree.maxBranches ? `本组织设置每棵树最多 ${tree.maxBranches} 支` : `本组织设置最深 ${tree.maxDepth} 层`,
      notFound: [{ reason: "limit", messageZh: TEXT_ZH.limit }],
    });
  }

  const limits = effectiveBranchLimits(def.scale, settings);
  const state = restoreCursorState(rows, def.stepId);

  // ① 条款：条款员（不联网，至多一次模型请求）
  if (def.kind === "clauses") {
    const rec = cursorRecorder({ ctx, def, store, fence, initiatedByUserId: jc.initiatedByUserId, state, now: ext.now });
    const budgetDeadline = ctx.executionBudget?.deadlineAt;
    try {
      return await runClausesBranch({
        ctx,
        def,
        ext,
        store,
        projectId: jc.projectId,
        initiatedByUserId: jc.initiatedByUserId,
        limits,
        state,
        record: rec,
        sliceDeadline:
          typeof budgetDeadline === "number" && Number.isFinite(budgetDeadline) ? budgetDeadline : ext.now() + RESEARCH_TREE_TIMING.DEFAULT_SLICE_MS,
      });
    } catch (err) {
      if (err instanceof LostLeaseError) throw err;
      const h = staticHandoff(def, "unavailable", err instanceof StopBranch ? err.unavailableZh : TEXT_ZH.internalError);
      return done({ ...h, usage: { ...h.usage, modelCalls: state.modelCalls } });
    }
  }

  // 授标支：数量与合同期（读不出就当没有，不挡这一支）
  let req: RequirementFactsRow = { quantity: null, contractDays: null };
  try {
    req = await store.loadRequirementFacts(jc.projectId);
  } catch {
    // 照常查，只是可比度的「数量相近」为不明
  }

  const loop = new BranchLoop({
    ctx,
    def,
    ext,
    store,
    fence,
    project,
    limits,
    initiatedByUserId: jc.initiatedByUserId,
    alreadyCovered,
    reasonZh,
    req,
    state,
    treeReads: treeReadIndex([...rows, ...inheritedRows], def.stepId),
    inheritedBlocked,
    historyOverflow: rows.length > RESEARCH_TREE_LIMITS.CURSOR_MAX_ROWS,
    intakes,
  });
  return loop.run();
}

/** 去掉人工剔除的记录（只改这一份副本，不改步骤结果） */
function withoutExcluded(h: ResearchHandoffV1 | null, excluded: (record: ResearchAwardRecordV1) => boolean): ResearchHandoffV1 | null {
  if (!h || !Array.isArray(h.records)) return h;
  return { ...h, records: h.records.filter((r) => r && !excluded(r)) };
}

/** 第二波的「已经查过的」：上游收下的事实（类型与值）、记录的网址与读过的网址（人工补页的网址系统没读过，不算读过） */
function coveredFrom(handoffs: ReadonlyArray<ResearchHandoffV1 | null>): string[] {
  const out: string[] = [];
  const urls = new Set<string>();
  for (const h of handoffs) {
    for (const f of h?.found ?? []) {
      out.push(`${f.factType}：${f.value}`);
      if (f.source !== "manual" && f.url) urls.add(f.url);
    }
    for (const r of recordsOf(h)) if (r.source === "web") urls.add(r.url);
  }
  for (const u of urls) out.push(`读过：${u}`);
  return out.slice(0, 40);
}

/* ───────────────────────────── 游标 ───────────────────────────── */

class StopBranch extends Error {
  constructor(readonly unavailableZh: string) {
    super(unavailableZh);
  }
}

/** 先写后发：每条游标都经租约防栅栏写入（栅栏同时断言租约还在）；写不进去就停（租约丢了原样抛出） */
function cursorRecorder(i: {
  ctx: AdapterContext;
  def: BranchDef;
  store: ResearchStore;
  fence: RunFence;
  initiatedByUserId: string;
  state: BranchCursorState;
  now: () => number;
}): (kind: CursorKind, data: Record<string, unknown>) => Promise<void> {
  return async (kind, data) => {
    const seq = i.state.nextSeq++;
    const at = i.now();
    if (i.state.firstAt === null) i.state.firstAt = at;
    try {
      await i.fence.guard((client) =>
        i.store.writeCursorRow(client, {
          orgId: i.ctx.orgId,
          userId: i.initiatedByUserId,
          jobId: i.ctx.runId,
          branchKey: i.def.stepId,
          seq,
          kind,
          data: { ...data, at },
        }),
      );
    } catch (err) {
      if (err instanceof LostLeaseError) throw err;
      throw new StopBranch(TEXT_ZH.internalError);
    }
  };
}

/* ───────────────────────────── 循环 ───────────────────────────── */

type LoopInput = {
  ctx: AdapterContext;
  def: BranchDef;
  ext: ResearchExternalDeps;
  store: ResearchStore;
  fence: RunFence;
  project: ResearchProjectRow;
  limits: BranchLimits;
  initiatedByUserId: string;
  alreadyCovered: string[];
  reasonZh: string | null;
  /** 招标要求里的数量与合同期（交给模型与可比度用） */
  req: RequirementFactsRow;
  state: BranchCursorState;
  /** 这棵树里别的支请求过的网址（同一网址在一棵树内只读一次；重查树含沿用的几支读过的） */
  treeReads: Map<string, TreeReadEntry>;
  /** 重查树：上一次被挡过的站（这一支不再读） */
  inheritedBlocked: readonly string[];
  historyOverflow: boolean;
  /** 人工补页（TREE-6）：本项目给这一支的有效补页（最新的优先） */
  intakes: readonly BranchIntakePage[];
};

type Latest = BranchPromptInput["latest"];

/** 本片里刚读到、还没交给模型提取的页（人工补页时带补页的出处） */
type FreshPage = { url: string; requestedUrl: string; text: string; fetchedAt: string; truncated: boolean; factsAllowed: boolean; intake?: IntakeRef };

/** 人工补页交给模型之后给模型的说明（代码写的） */
const INTAKE_DONE_NOTE = "上面那一页是人工补的；能核对上原文的事实已经收下。接着按目标查。";

/** 主机名去掉开头的 www.：用来判断跳转有没有换站 */
function siteHostOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
  } catch {
    return "";
  }
}

class BranchLoop {
  private readonly sliceStarted: number;
  private readonly sliceDeadline: number;
  private readonly internalNumbers: string[];
  private readonly searchConfigured: boolean;
  private reader: ResearchReadContext | null = null;
  private invoker: ReturnType<ResearchExternalDeps["invokerFor"]> | null = null;
  private readerUnavailable = false;
  private readerUsed = 0;
  private latest: Latest = null;
  private page: FreshPage | null = null;
  private ticks = 0;
  private limitHit: boolean;
  private unavailableZh: string | null = null;
  private stopped = false;
  private readonly cmp: ComparabilityContext;
  /** 往期同标：联邦数据要查的检索词（其它支为空） */
  private readonly openDataPlan: OpenDataPlanEntry[];
  /** 往期同标：联邦数据为什么没查（没开通 / 没有检索词 / 被闸拦下）；查了为 null */
  private readonly openDataNote: string | null;
  private readonly recordCursor: (kind: CursorKind, data: Record<string, unknown>) => Promise<void>;

  constructor(private readonly i: LoopInput) {
    this.sliceStarted = i.ext.now();
    const budgetDeadline = i.ctx.executionBudget?.deadlineAt;
    this.sliceDeadline =
      typeof budgetDeadline === "number" && Number.isFinite(budgetDeadline)
        ? budgetDeadline
        : this.sliceStarted + RESEARCH_TREE_TIMING.DEFAULT_SLICE_MS;
    this.internalNumbers = internalNumberTokens([i.project.estimatedValue, i.project.ourBidPrice, i.project.winningBidPrice]);
    this.searchConfigured = isExternalIntelEnabled(i.ext.env as NodeJS.ProcessEnv) && hasWebSearchKey(i.ext.env as NodeJS.ProcessEnv);
    this.limitHit = i.state.limitHit;
    this.cmp = comparabilityContextOf(i.project, i.req, this.sliceStarted);
    this.recordCursor = cursorRecorder({
      ctx: i.ctx,
      def: i.def,
      store: i.store,
      fence: i.fence,
      initiatedByUserId: i.initiatedByUserId,
      state: i.state,
      now: i.ext.now,
    });
    if (i.def.kind === "prior_awards") {
      if (!isExternalIntelEnabled(i.ext.env as NodeJS.ProcessEnv)) {
        this.openDataPlan = [];
        this.openDataNote = TEXT_ZH.openDataOff;
      } else {
        this.openDataPlan = openDataPlanFor(i.project, this.internalNumbers);
        this.openDataNote =
          this.openDataPlan.length === 0 ? TEXT_ZH.openDataNoQuery : this.openDataPlan.every((e) => e.blocked) ? TEXT_ZH.openDataBlocked : null;
      }
    } else {
      this.openDataPlan = [];
      this.openDataNote = null;
    }
    // 联邦数据的行在模型第一次交回可用的决定之前一直交给模型（续跑、请求失败、撞到截止都不丢）
    if (i.state.openDataLines.length > 0) {
      this.latest = { kind: "open_data", lines: i.state.openDataLines, recorded: i.state.openDataRecords.length };
    }
    if (i.state.unextractedPage) {
      this.latest = {
        kind: "note",
        text: `上一轮处理时间到了：读到了 ${i.state.unextractedPage}，但还没来得及提取；这一页的正文没有保存，也不会再读。`,
      };
    }
  }

  private get st(): BranchCursorState {
    return this.i.state;
  }

  private remainingMs(): number {
    return this.sliceDeadline - this.i.ext.now();
  }

  private searchAvailable(): boolean {
    return this.searchConfigured && !this.st.searchUnavailable;
  }

  private canSearch(): boolean {
    return this.searchAvailable() && this.st.searches < this.i.limits.searches;
  }

  private readsUsed(): number {
    return Math.max(this.st.reads, this.readerUsed);
  }

  private readsSpent(): boolean {
    return this.st.readsClosed || this.readsUsed() >= this.i.limits.reads;
  }

  private unreadUrls(): string[] {
    return [...this.st.readable.keys()].filter((u) => !this.st.attempted.has(u) && !this.i.treeReads.has(u));
  }

  private canRead(): boolean {
    return !this.readerUnavailable && !this.readsSpent() && this.unreadUrls().length > 0;
  }

  private record(kind: CursorKind, data: Record<string, unknown>): Promise<void> {
    return this.recordCursor(kind, data);
  }

  /**
   * 往期同标：还没查的联邦数据检索词（第一轮模型请求之前；已经请求过模型就不再查——人工补页那几轮不算；按序号与检索词
   * 文字都比）
   */
  private nextOpenData(): OpenDataPlanEntry | null {
    if (this.st.modelCalls - this.st.intakeTurns > 0) return null;
    for (const e of this.openDataPlan) {
      if (e.blocked || this.st.openDataSent.has(e.index) || this.st.openDataSentQueries.has(e.query)) continue;
      return e;
    }
    return null;
  }

  /** 联邦数据查一次，最多等到「数据接口超时」与「这一片剩余时间 − 余量」中较早的那个；出错或超时都当作没查成 */
  private async queryOpenData(query: string): Promise<{ ok: boolean; rows: OpenDataRow[]; note: string | null }> {
    const timeoutMs = Math.max(1_000, Math.min(RESEARCH_TREE_TIMING.OPEN_DATA_TIMEOUT_MS, this.remainingMs() - RESEARCH_TREE_TIMING.CALL_MARGIN_MS));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.i.ext.openData(query, this.i.ext.env, { timeoutMs }),
        new Promise<{ ok: boolean; rows: OpenDataRow[]; note: string | null }>((resolve) => {
          timer = setTimeout(() => resolve({ ok: false, rows: [], note: "查询超时" }), timeoutMs);
        }),
      ]);
    } catch {
      return { ok: false, rows: [], note: "查询出错" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 查一次联邦合同公开数据：先记游标、算一次搜索；同一采购方、规格对得上的行转成记录（全支最多 5 条）；全部行交给模型看 */
  private async doOpenData(e: OpenDataPlanEntry): Promise<void> {
    await this.record("search_sent", { query: e.query, source: "open_data", openDataIndex: e.index });
    this.st.searches += 1;
    this.st.openDataSent.add(e.index);
    this.st.openDataSentQueries.add(e.query);
    this.st.history.push(`查联邦合同公开数据「${e.query.slice(0, 120)}」`);
    const r = await this.queryOpenData(e.query);
    const fetchedAt = new Date(this.i.ext.now()).toISOString();
    const before = new Set(this.st.openDataRecords.map((x) => x.recordId));
    const room = Math.max(0, RESEARCH_TREE_LIMITS.OPEN_DATA_RECORDS - this.st.openDataRecords.length);
    const recs = r.ok ? openDataRecords(r.rows, this.cmp, fetchedAt).filter((x) => !before.has(x.recordId)).slice(0, room) : [];
    const merged = mergeOpenDataLines(this.st.openDataLines, r.ok ? openDataLinesOf(r.rows) : []);
    await this.record("open_data_result", {
      ok: r.ok,
      rows: r.ok ? r.rows.length : 0,
      records: recs,
      // 合并后的行（续跑时整份恢复给模型；每行不超过 200 字，最多 10 行）
      lines: merged,
      ...(r.ok ? {} : { messageZh: String(r.note ?? "查询失败").slice(0, 120) }),
    });
    this.st.openDataRecords.push(...recs);
    this.st.openDataLines = merged;
    if (r.ok) this.st.openDataSuccesses += 1;
    else this.st.openDataFailures += 1;
    this.st.history.push(
      r.ok ? `  → 联邦数据 ${r.rows.length} 行（同一采购方、规格对得上的 ${recs.length} 行记为记录）` : `  → 联邦数据没查成：${String(r.note ?? "").slice(0, 80)}`,
    );
    this.latest = { kind: "open_data", lines: merged, recorded: this.st.openDataRecords.length };
  }

  async run(): Promise<AdapterResult> {
    if (this.st.finished) return done(this.st.finished);
    try {
      if (this.i.historyOverflow) {
        this.limitHit = true;
        return await this.finish();
      }
      for (;;) {
        // 人工补页（TREE-6）：在查联邦数据与第一次模型请求之前，一页一页当成刚读到的页交给模型（每页一次模型请求）
        const ik = this.nextIntake();
        if (ik) {
          if (this.st.consecutiveModelFailures >= RESEARCH_TREE_LIMITS.MAX_CONSECUTIVE_MODEL_FAILURES) {
            this.unavailableZh = TEXT_ZH.modelUnavailable;
            return await this.finish();
          }
          if (this.st.modelCalls >= this.i.limits.modelCalls) {
            this.limitHit = true;
            return await this.finish();
          }
          if (this.remainingMs() < RESEARCH_TREE_TIMING.MIN_TURN_MS) return yieldSlice(this.i.def.stepId, this.ticks);
          const outcome = await this.doIntake(ik);
          if (outcome === "yield") return yieldSlice(this.i.def.stepId, this.ticks);
          continue;
        }
        // 往期同标：第一轮模型请求之前先查联邦合同公开数据（每次算一次搜索）
        const od = this.nextOpenData();
        if (od) {
          if (this.st.searches >= this.i.limits.searches) {
            // 搜索次数用完：这个检索词不查，记一行（续跑时同样跳过，到上限也照样成立）
            await this.record("blocked_query", { target: "search", budget: true, openDataIndex: od.index, messageZh: TEXT_ZH.openDataBudget });
            this.limitHit = true;
            this.st.openDataSent.add(od.index);
            continue;
          }
          if (this.remainingMs() < RESEARCH_TREE_TIMING.MIN_TURN_MS) return yieldSlice(this.i.def.stepId, this.ticks);
          await this.doOpenData(od);
          continue;
        }
        // 上一片留下的、还没执行的决定先执行（不为同一个决定再请求一次模型）
        if (this.st.pending) {
          const p = this.st.pending;
          const need = p.action === "read" ? RESEARCH_TREE_TIMING.MIN_READ_TURN_MS : RESEARCH_TREE_TIMING.MIN_TURN_MS;
          if (this.remainingMs() < need) return yieldSlice(this.i.def.stepId, this.ticks);
          this.st.pending = null;
          if (p.action === "search") await this.doSearch(p.query);
          else await this.doRead(p.url);
          continue;
        }
        if (this.st.modelFinished) return await this.finish();
        if (this.st.consecutiveModelFailures >= RESEARCH_TREE_LIMITS.MAX_CONSECUTIVE_MODEL_FAILURES) {
          this.unavailableZh = TEXT_ZH.modelUnavailable;
          return await this.finish();
        }
        if (this.st.modelCalls >= this.i.limits.modelCalls) {
          this.limitHit = true;
          return await this.finish();
        }
        if (!this.canSearch() && !this.canRead() && !this.page) {
          // 什么都做不了：额度用完记到上限；否则是搜索没接通
          const searchSpent = this.searchAvailable() && this.st.searches >= this.i.limits.searches;
          if (searchSpent || (this.readsSpent() && this.st.readable.size > 0)) this.limitHit = true;
          else if (!this.searchAvailable()) this.unavailableZh = TEXT_ZH.searchUnavailable;
          return await this.finish();
        }
        if (this.remainingMs() < RESEARCH_TREE_TIMING.MIN_TURN_MS) return yieldSlice(this.i.def.stepId, this.ticks);
        const outcome = await this.turn();
        if (outcome === "yield") return yieldSlice(this.i.def.stepId, this.ticks);
      }
    } catch (err) {
      if (err instanceof LostLeaseError) throw err;
      this.unavailableZh = err instanceof StopBranch ? err.unavailableZh : TEXT_ZH.internalError;
      this.stopped = true;
      return done(this.buildHandoff());
    }
  }

  /** 人工补页（TREE-6）：还没交给模型、或交了而模型没交回决定的第一页（按最新的优先） */
  private nextIntake(): BranchIntakePage | null {
    for (const p of this.i.intakes) if (!this.st.intakeDone.has(p.intakeId)) return p;
    return null;
  }

  /**
   * 人工补的一页当成刚读到的页交给模型（D3）：先记一行「补页」（补页号与字数，不记正文），不经读网页层、不占读页次数、不进
   * 读页缓存；网址是补页的网址（没有网址的写「人工上传的文件」），正文照样截到给模型的上限。
   */
  private async doIntake(p: BranchIntakePage): Promise<"continue" | "yield"> {
    await this.record("intake_page", { intakeId: p.intakeId, chars: p.text.length });
    this.st.history.push(`看了一页人工补的页（${p.text.length} 字）`);
    const truncated = p.text.length > RESEARCH_TREE_LIMITS.PAGE_CHARS_FOR_MODEL;
    const intake: IntakeRef = { intakeId: p.intakeId, kind: p.kind, byUserId: p.byUserId, byName: p.byName, at: p.at };
    this.page = { url: p.url ?? "", requestedUrl: p.url ?? "", text: p.text, fetchedAt: p.at, truncated, factsAllowed: true, intake };
    this.latest = { kind: "page", url: p.url ?? "（人工上传的文件，没有网址）", text: p.text, truncated };
    return this.turn(p);
  }

  /** 一轮：一次模型请求 → 执行它选的动作（人工补页那一轮只提取事实，下一步不执行） */
  private async turn(intakePage?: BranchIntakePage): Promise<"continue" | "yield"> {
    this.ticks += 1;
    const turn = this.st.modelCalls + 1;
    const intakeTag = intakePage ? { intakeId: intakePage.intakeId } : {};
    await this.record("model_call", { turn, ...intakeTag });
    this.st.modelCalls += 1;
    if (intakePage) this.st.intakeTurns += 1;
    const page = this.page;
    this.invoker ??= this.i.ext.invokerFor({ orgId: this.i.ctx.orgId, userId: this.i.initiatedByUserId });
    const callDeadline = Math.max(this.i.ext.now() + 1_000, this.sliceDeadline - RESEARCH_TREE_TIMING.CALL_MARGIN_MS);
    const res = await callStructured(
      this.invoker,
      {
        promptName: RESEARCH_BRANCH_PROMPT_NAME,
        promptVersion: RESEARCH_BRANCH_PROMPT_VERSION,
        systemPrompt: buildBranchSystemPrompt(this.i.def),
        userPrompt: buildBranchUserPrompt(this.promptInput()),
        maxTokens: RESEARCH_TREE_TIMING.MODEL_MAX_TOKENS,
        timeoutMs: RESEARCH_TREE_TIMING.MODEL_TIMEOUT_MS,
        tenderStage: "triage",
        deadlineAt: callDeadline,
      },
      BranchDecisionSchema,
      { maxAttempts: 2 },
    );
    if (!res.ok) {
      await this.record("decision", { turn, ok: false, errorCode: res.errorCode, ...intakeTag });
      this.st.history.push(`（第 ${turn} 次模型请求没有交回可用的结果）`);
      // 刚读到的页留着，下一轮还能提取（同一片里）；没有页时提示重新给出下一步（联邦数据的行还没看过就一并留着）
      if (!page) {
        const retry = "上一次请求没有交回可用的结果，请重新给出下一步。";
        this.latest =
          this.st.openDataLines.length > 0
            ? { kind: "open_data", lines: this.st.openDataLines, recorded: this.st.openDataRecords.length, note: retry }
            : { kind: "note", text: retry };
      }
      // 撞到这一片的截止：不算模型失败，下一片接着做
      if (res.errorCode === TENDER_CALL_DEADLINE_CODE) return "yield";
      this.st.consecutiveModelFailures += 1;
      return "continue";
    }
    this.page = null;
    this.st.consecutiveModelFailures = 0;
    // 模型交回了可用的决定：联邦数据的行已经看过了
    this.st.openDataLines = [];
    const v = res.value;

    // 事实：只认刚读到的那一页
    const accepted: FoundFact[] = [];
    let rejected = 0;
    const room = RESEARCH_TREE_LIMITS.MAX_FACTS_PER_BRANCH - this.st.facts.length;
    const known = new Set(this.st.facts.map(factKey));
    for (const c of v.facts.slice(0, RESEARCH_TREE_LIMITS.MAX_FACTS_PER_TURN)) {
      if (!page || !page.factsAllowed) {
        rejected += 1;
        continue;
      }
      const chk = checkFact(c, page.text, this.i.def.factTypes, NUMERIC_FACT_TYPES);
      if (!chk.ok) {
        rejected += 1;
        continue;
      }
      // 组名归一成组键（「Lot 1」→「lot-1」；清完是空的用原文的哈希），不同的组名不会被并成一组
      const group = groupKeyOf(c.group);
      const candidate = { url: page.url, factType: chk.factType, value: chk.value, group, intake: page.intake };
      // 先去重（重复的不占名额、也不算丢弃），再按名额截
      if (known.has(factKey(candidate))) continue;
      if (accepted.length >= room) {
        rejected += 1;
        continue;
      }
      known.add(factKey(candidate));
      accepted.push({
        factType: chk.factType,
        value: chk.value,
        url: page.url,
        ...(page.requestedUrl !== page.url ? { requestedUrl: page.requestedUrl } : {}),
        excerpt: chk.excerpt,
        fetchedAt: page.fetchedAt,
        // 人工补页（TREE-6）：来源 manual，带补页号与提交人
        source: page.intake ? "manual" : "web",
        ...(group ? { group } : {}),
        ...(page.intake ? { intake: { ...page.intake } } : {}),
      });
    }
    rejected += Math.max(0, v.facts.length - RESEARCH_TREE_LIMITS.MAX_FACTS_PER_TURN);
    const fresh = dedupeFacts([...this.st.facts, ...accepted]).slice(this.st.facts.length);
    const suggestions = v.suggestedBranches
      .slice(0, RESEARCH_TREE_LIMITS.MAX_SUGGESTIONS_PER_TURN)
      .map((s) => ({ kind: s.kind.trim().slice(0, 40), reasonZh: s.reason.trim().slice(0, 200) }))
      .filter((s) => s.kind && s.reasonZh);

    if (intakePage) {
      // 人工补页那一轮（TREE-6）：只认这一页的事实；模型给的下一步不执行、不记搜索词与网址（续跑时这一页不再交）
      await this.record("decision", {
        turn,
        ok: true,
        action: v.next.action,
        facts: fresh,
        rejected,
        suggestions,
        intakeId: intakePage.intakeId,
        ...(res.logs.some((l) => l.fallbackUsed) ? { fallbackUsed: true } : {}),
        ...(modelOfLogs(res.logs) ? { model: modelOfLogs(res.logs) } : {}),
      });
      const used = modelOfLogs(res.logs);
      if (used && !this.st.models.includes(used)) this.st.models.push(used);
      this.st.intakeDone.add(intakePage.intakeId);
      this.st.facts.push(...fresh);
      this.st.rejectedFacts += rejected;
      this.st.suggestions.push(...suggestions);
      if (fresh.length) this.st.history.push(`收下 ${fresh.length} 条事实`);
      if (rejected) this.st.history.push(`另有 ${rejected} 条对不上原文，没收`);
      this.latest = { kind: "note", text: INTAKE_DONE_NOTE };
      return "continue";
    }

    // 外发闸在记决定之前：被拦的搜索词与网址不进审计
    const next = v.next;
    let blockedZh: string | null = null;
    if (next.action === "search") {
      const why = outboundBlockReason(next.query.trim(), { internalNumbers: this.internalNumbers, maxChars: RESEARCH_TREE_LIMITS.MAX_QUERY_CHARS });
      if (why) blockedZh = OUTBOUND_BLOCK_ZH[why];
    } else if (next.action === "read") {
      const why = urlBlockReason(next.url, this.internalNumbers);
      if (why) blockedZh = OUTBOUND_BLOCK_ZH[why];
    }
    const decision: Record<string, unknown> = {
      turn,
      ok: true,
      action: next.action,
      facts: fresh,
      rejected,
      suggestions,
      ...(page ? { pageUrl: page.url } : {}),
      ...(res.logs.some((l) => l.fallbackUsed) ? { fallbackUsed: true } : {}),
      // 实际用的模型（TREE-4 核对员据此换另一个模型）
      ...(modelOfLogs(res.logs) ? { model: modelOfLogs(res.logs) } : {}),
    };
    if (blockedZh) decision.blocked = true;
    else if (next.action === "search") decision.query = next.query.trim();
    else if (next.action === "read") {
      // 只记本支可读网址里的（模型乱写的网址不进审计，免得网页借网址字段把文字带进去）
      const key = normalizeReadableUrl(next.url.trim());
      if (key && this.st.readable.has(key)) decision.url = key;
      else decision.urlNotAllowed = true;
    }
    await this.record("decision", decision);
    const usedModel = modelOfLogs(res.logs);
    if (usedModel && !this.st.models.includes(usedModel)) this.st.models.push(usedModel);
    this.st.facts.push(...fresh);
    this.st.rejectedFacts += rejected;
    this.st.suggestions.push(...suggestions);
    if (fresh.length) this.st.history.push(`收下 ${fresh.length} 条事实`);
    if (rejected) this.st.history.push(`另有 ${rejected} 条对不上原文，没收`);

    if (blockedZh) {
      await this.blocked(next.action === "search" ? "search" : "read", blockedZh, false);
      return "continue";
    }
    if (next.action === "finish") {
      this.st.modelFinished = true;
      return "continue";
    }
    const need = next.action === "read" ? RESEARCH_TREE_TIMING.MIN_READ_TURN_MS : RESEARCH_TREE_TIMING.MIN_TURN_MS;
    if (this.remainingMs() < need) {
      // 时间不够：决定已记下，下一片先执行它
      this.st.pending = next.action === "search" ? { action: "search", query: next.query.trim() } : { action: "read", url: next.url.trim() };
      return "yield";
    }
    if (next.action === "search") await this.doSearch(next.query.trim());
    else await this.doRead(next.url.trim());
    return "continue";
  }

  private async blocked(target: "search" | "read", messageZh: string, budget: boolean): Promise<void> {
    await this.record("blocked_query", { target, messageZh, ...(budget ? { budget: true } : {}) });
    if (budget) this.limitHit = true;
    this.st.history.push(`（${messageZh}）`);
    this.latest = { kind: "note", text: messageZh };
  }

  private async doSearch(query: string): Promise<void> {
    if (!this.searchAvailable()) {
      await this.blocked("search", "搜索现在不可用，没有发出", false);
      return;
    }
    if (this.st.searches >= this.i.limits.searches) {
      await this.blocked("search", "搜索额度已用完，没有发出", true);
      return;
    }
    const why = outboundBlockReason(query, { internalNumbers: this.internalNumbers, maxChars: RESEARCH_TREE_LIMITS.MAX_QUERY_CHARS });
    if (why) {
      await this.blocked("search", OUTBOUND_BLOCK_ZH[why], false);
      return;
    }
    await this.record("search_sent", { query });
    this.st.searches += 1;
    this.st.history.push(`搜索「${query.slice(0, 120)}」`);
    const timeoutMs = Math.max(1_000, Math.min(RESEARCH_TREE_TIMING.SEARCH_TIMEOUT_MS, this.remainingMs() - RESEARCH_TREE_TIMING.CALL_MARGIN_MS));
    const r = await this.i.ext.search(query, { timeoutMs, maxResults: RESEARCH_TREE_LIMITS.SEARCH_MAX_RESULTS });
    const hits: Array<{ url: string; title: string; snippet: string }> = [];
    for (const h of r.hits.slice(0, RESEARCH_TREE_LIMITS.SEARCH_MAX_RESULTS)) {
      const u = normalizeReadableUrl(h.url);
      if (!u) continue;
      hits.push({ url: u, title: String(h.title ?? "").slice(0, 160), snippet: String(h.snippet ?? "").slice(0, 500) });
    }
    const statusZh = SEARCH_STATUS_ZH[r.status] ?? null;
    await this.record("search_result", {
      status: r.status,
      httpStatus: r.httpStatus,
      hits: hits.map((h) => ({ url: h.url, title: h.title })),
      ...(statusZh ? { statusZh } : {}),
    });
    let added = 0;
    for (const h of hits) {
      if (!this.st.readable.has(h.url)) added += 1;
      this.st.readable.set(h.url, h.title);
    }
    if (r.status === "AUTH_ERROR") this.st.searchUnavailable = true;
    if (r.status === "SUCCESS" || r.status === "EMPTY") this.st.searchSuccesses += 1;
    else this.st.searchFailures += 1;
    this.st.history.push(`  → ${hits.length} 条结果（新增可读网址 ${added} 个）${statusZh ? `；${statusZh}` : ""}`);
    this.latest = { kind: "search", query, hits };
  }

  private async openReader(): Promise<ResearchReadContext | null> {
    if (this.reader) return this.reader;
    if (this.readerUnavailable) return null;
    try {
      const session = await this.i.ext.openReadSession({ orgId: this.i.ctx.orgId, jobId: this.i.ctx.runId });
      const used = Math.min(this.st.reads, this.i.limits.reads, RESEARCH_TREE_LIMITS.READS_PER_BRANCH);
      this.reader = session.forBranch({
        branchKey: this.i.def.stepId,
        budget: { remaining: Math.max(0, this.i.limits.reads - used), used },
        blockedSites: [...new Set([...this.st.blockedSites.keys(), ...this.i.inheritedBlocked])],
        // 给读完之后的那次提取留够一轮
        deadlineAt: this.sliceDeadline - RESEARCH_TREE_TIMING.MIN_TURN_MS,
        allowUrl: (url: URL) => this.allowUrl(url),
      });
      this.readerUsed = this.reader.budget.used;
      return this.reader;
    } catch {
      // 读页会话建不出来（开关、Job 状态、分支数到上限等）：这一支不再读页
      this.readerUnavailable = true;
      return null;
    }
  }

  /** 读页层交来的网址：只有本支搜索结果里的、且网址里没有本项目内部数字的才放行 */
  private allowUrl(url: URL): boolean {
    return allowReadableUrl(normalizeReadableUrl(url.toString()), this.st.readable, this.internalNumbers);
  }

  private async doRead(rawUrl: string): Promise<void> {
    const url = normalizeReadableUrl(rawUrl);
    if (!url || !this.st.readable.has(url)) {
      await this.blocked("read", "这个网址不在本支的搜索结果里，没有读", false);
      return;
    }
    if (this.st.attempted.has(url)) {
      await this.blocked("read", "这个网址这一支已经读过，没有再读", false);
      return;
    }
    const other = this.i.treeReads.get(url);
    if (other) {
      this.st.attempted.add(url);
      await this.blocked("read", other.blocked ? "这个网址在别的支被挡过，没有再读" : "这个网址在这棵树里已经读过，没有再读", false);
      return;
    }
    const outbound = urlBlockReason(url, this.internalNumbers);
    if (outbound) {
      await this.blocked("read", OUTBOUND_BLOCK_ZH[outbound], false);
      return;
    }
    if (this.readsSpent()) {
      await this.blocked("read", "这一支不能再读页了，没有读", true);
      return;
    }
    const reader = await this.openReader();
    if (!reader) {
      await this.blocked("read", "读网页现在不可用，没有读", false);
      return;
    }
    // 先写后发：崩在读页途中，续跑时这一页算读过一次、不再读
    await this.record("read_sent", { url });
    const r: PageReadResult = await this.i.ext.readPage(url, reader);
    this.readerUsed = Math.max(this.readerUsed, reader.budget.used);
    const deadlineMiss = r.outcome === "unreachable" && r.reason === "deadline";
    if (!deadlineMiss) this.st.attempted.add(url);
    const finalUrl = r.finalUrl ? normalizeReadableUrl(r.finalUrl) ?? r.finalUrl : url;
    if (finalUrl !== url) this.st.attempted.add(finalUrl);
    if (r.attempts > 0) this.st.reads += 1;
    const blockedSite = r.blocked?.site ?? null;
    if (blockedSite && !this.st.blockedSites.has(blockedSite)) this.st.blockedSites.set(blockedSite, r.messageZh.slice(0, 200));
    if (r.outcome === "limit") this.st.readsClosed = true;
    await this.record("read_result", {
      url,
      finalUrl: r.finalUrl,
      outcome: r.outcome,
      reason: r.reason,
      blockedSite,
      fetchedAt: r.fetchedAt,
      chars: r.text.length,
      attempts: r.attempts,
      fromCache: r.fromCache,
      messageZh: r.messageZh.slice(0, 200),
    });
    this.st.history.push(`读 ${url.slice(0, 200)} → ${r.messageZh.slice(0, 120)}`);
    if (r.outcome === "ok" && r.text) {
      // 跳转到了别的站、且那个站不在本支搜索结果里：这一页的事实不收（免得别的站的内容记在搜索结果那个网址名下）
      const crossSite = siteHostOf(finalUrl) !== siteHostOf(url) && !this.st.readable.has(finalUrl);
      const truncated = r.truncated || r.text.length > RESEARCH_TREE_LIMITS.PAGE_CHARS_FOR_MODEL;
      this.page = { url: finalUrl, requestedUrl: url, text: r.text, fetchedAt: r.fetchedAt, truncated, factsAllowed: !crossSite };
      this.latest = crossSite
        ? { kind: "note", text: `读 ${url} 跳转到了别的站（${siteHostOf(finalUrl)}），这一页的事实不收；要用那个站的内容，请先搜索到它。` }
        : { kind: "page", url: finalUrl, text: r.text, truncated };
    } else {
      const extra = blockedSite ? `（${blockedSite} 被挡，这一支不再读这个站，换别的来源）` : "";
      this.latest = { kind: "note", text: `读 ${url} 没有读到正文：${r.messageZh}${extra}` };
    }
  }

  private promptInput(): BranchPromptInput {
    const remainingReads = Math.max(0, this.i.limits.reads - this.readsUsed());
    const searchNote = !this.searchAvailable() ? "搜索现在不可用" : this.st.searches >= this.i.limits.searches ? "搜索额度已用完" : null;
    return {
      def: this.i.def,
      project: publicProjectFacts(this.i.project, this.i.req),
      remaining: {
        searches: this.canSearch() ? this.i.limits.searches - this.st.searches : 0,
        reads: this.st.readsClosed || this.readerUnavailable ? 0 : remainingReads,
        modelCalls: this.i.limits.modelCalls - this.st.modelCalls + 1,
      },
      searchNote,
      history: this.st.history,
      accepted: this.st.facts.map((f) => ({ factType: f.factType, value: f.value, url: f.url })),
      alreadyCovered: this.i.alreadyCovered,
      readable: this.unreadUrls().map((u) => ({ url: u, title: this.st.readable.get(u) ?? "" })),
      latest: this.latest,
    };
  }

  private buildHandoff(): ResearchHandoffV1 {
    const facts = dedupeFacts(this.st.facts);
    const kind = this.i.def.kind === "prior_awards" ? "prior_award" : "comparable_award";
    const records = mergeRecords(
      this.st.openDataRecords.map((r) => refreshComparability(r, this.cmp)),
      assembleRecords(facts, kind, this.cmp),
    );
    const outcome = branchOutcome({
      foundCount: records.length,
      limitHit: this.limitHit,
      anyBlocked: this.st.blockedSites.size > 0,
      unavailableZh: this.unavailableZh,
      searchFailures: this.st.searchFailures,
      searchSuccesses: this.st.searchSuccesses,
      stopped: this.stopped,
    });
    const { status } = outcome;
    // 只收下了零散的事实、凑不成一条授标：「没查到」换成写明这一点的句子
    const notFound =
      records.length === 0 && facts.length > 0
        ? outcome.notFound.map((n) => (n.reason === "none" ? { reason: n.reason, messageZh: TEXT_ZH.noneScattered } : n))
        : outcome.notFound;
    const openDataZh =
      this.openDataNote ?? (this.st.openDataFailures > 0 && this.st.openDataSuccesses === 0 ? TEXT_ZH.openDataFailed : null);
    const reasonZh = [this.i.reasonZh, openDataZh].filter((x): x is string => Boolean(x)).join("；") || null;
    const since = this.st.firstAt ?? this.sliceStarted;
    return {
      version: RESEARCH_HANDOFF_VERSION,
      branchKey: this.i.def.stepId,
      kind: this.i.def.kind,
      labelZh: this.i.def.labelZh,
      status,
      statusZh: statusLineZh(status, records.length, this.i.def.kind),
      reasonZh,
      found: facts,
      records,
      clauses: null,
      notFound,
      suggestedBranches: this.st.suggestions.slice(0, RESEARCH_TREE_LIMITS.MAX_UNCHASED_LEADS),
      usage: {
        searches: this.st.searches,
        reads: this.readsUsed(),
        modelCalls: this.st.modelCalls,
        blockedSites: this.st.blockedSites.size,
        elapsedMs: Math.max(0, this.i.ext.now() - since),
        models: [...this.st.models],
      },
      blockedSites: [...this.st.blockedSites].slice(0, 24).map(([site, messageZh]) => ({ site, messageZh })),
      rejectedFacts: this.st.rejectedFacts,
    };
  }

  private async finish(): Promise<AdapterResult> {
    const handoff = this.buildHandoff();
    try {
      await this.record("finish", { handoff });
    } catch (err) {
      if (err instanceof LostLeaseError) throw err;
      // 交单记录写不进去也照样交单（下次再执行会按没有交过处理，不会多花：额度已经从前面的记录恢复）
    }
    return done(handoff);
  }
}

const SEARCH_STATUS_ZH: Partial<Record<string, string>> = {
  EMPTY: "没有结果",
  TIMEOUT: "搜索超时",
  RATE_LIMITED: "搜索服务限流",
  PROVIDER_ERROR: "搜索服务出错",
  AUTH_ERROR: "搜索服务没有开通",
};

/** 测试用：每支的定义表 */
export const __BRANCH_DEFS_FOR_TEST = BRANCH_DEFS;
