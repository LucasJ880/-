/**
 * 调研树的读取（TREE-3：条款结果；TREE-4：核对结果与建议区间；TREE-5 在同一个读取上加整棵树）。只读：不写任何数据。
 *
 * 取本项目最新一棵调研树（按建立时间）的 Job 状态、「① 条款」与「核对」两步的结果。不读情报室（每一步完成就能看到，
 * 不等树干）。条款结果只有标书文件名、页码、标书摘录与答案枚举；核对结果有每条授标记录的显示字段（金额与单价照
 * 授标历史的口径对项目读者可见）、核对状态与原因，来源网址只给 http / https 的；不给网页正文与我方成本。
 * 人工剔除即刻生效：按审计行重算每条的状态与建议区间（exclusions.ts），不改步骤结果。
 */

import { db } from "@/lib/db";
import {
  BRANCH_DEFS,
  BRANCH_STEP_IDS,
  RESEARCH_STEP_IDS,
  TEXT_ZH,
  handoffFromOutput,
  pendingReverseOf,
  recordsOf,
  statusLineZh,
  unchasedLeadsOf,
} from "./fork-rules";
import { BRANCH_ROW_KEYS, branchRowOf, headlineOf as treeHeadlineOf, leadLabelZh, rangePhraseZh, usageTotal, type BranchRowView } from "./trunk-view";
import { MAX_INHERIT_DEPTH, baseJobIdOf, rerunBranchOf } from "./rerun";
import { loadInheritedOutputsFromDb } from "./deps";
import { RESEARCH_TREE_LIMITS } from "./limits";
import { OPEN_RESEARCH_STATUSES, researchJobWhere } from "./start";
import { exclusionInfoOf, loadExclusionRows, type ExclusionInfo } from "./exclusions";
import { priceRangesOf, type PriceRange } from "./range";
import { VERIFY_STATUS_ZH, awardKeysOf, finalVerdicts, verifySummaryZh, type RereadCheck, type VerifyItem, type VerifyStatus } from "./verify";
import type { AwardComparability, BranchStatus, ClauseFindingsV1, ResearchAwardRecordV1, ResearchHandoffV1, ScopeBasisTag } from "./types";

export type ResearchClausesView =
  | { state: "pending" }
  /** 调研已经停下（完成、失败、取消、需要人工处理）而条款一步没有结果，或结果读不出来 */
  | { state: "stopped"; messageZh: string }
  | {
      state: "done";
      status: BranchStatus;
      statusZh: string;
      reasonZh: string | null;
      /** 没查到 / 未接通 / 到上限的原因句 */
      messagesZh: string[];
      findings: ClauseFindingsV1 | null;
    };

/** 一条授标记录在读取接口里的样子（显示字段 + 核对状态） */
export type ResearchRecordView = {
  recordId: string;
  branchKey: string;
  branchLabelZh: string;
  source: "web" | "open_data";
  /** 只给 http / https 的来源网址；别的为 null */
  url: string | null;
  referenceNumber: string | null;
  buyer: string | null;
  winner: string | null;
  year: number | null;
  quantity: string | null;
  amount: string | null;
  currency: "CAD" | "USD" | null;
  unitPrice: string | null;
  basis: ScopeBasisTag[];
  comparability: AwardComparability | null;
  status: VerifyStatus;
  statusZh: string;
  reasonsZh: string[];
  /** 与这条矛盾的记录号 */
  contradicts: string[];
  excluded: boolean;
  /** 被剔除时：谁、什么时候、为什么（没被剔除为 null） */
  exclusion: { byZh: string | null; at: string; reasonZh: string | null } | null;
};

/** 核对视图（三种状态都列出各支的记录：没核对完的记「未核对」） */
export type ResearchVerifyView =
  | { state: "pending"; records: ResearchRecordView[] }
  | { state: "stopped"; messageZh: string; records: ResearchRecordView[] }
  | {
      state: "done";
      status: BranchStatus;
      statusZh: string;
      reasonZh: string | null;
      /** 没有核对一步的旧单：记录都是「未核对」 */
      legacy: boolean;
      verifier: { model: string | null; switched: boolean; noteZh: string | null } | null;
      verifiedCount: number;
      total: number;
      records: ResearchRecordView[];
      ranges: PriceRange[];
    };

/** TREE-5：树干结论（一句话、区间、待反查、未追线索）与全树用量 */
export type ResearchTrunkSummaryView = {
  headlineZh: string;
  ranges: PriceRange[];
  /** 每个区间的中文说法（与 ranges 一一对应；卡片只显示） */
  rangesZh: string[];
  verifiedCount: number;
  total: number;
  pendingReverse: string[];
  unchasedLeads: Array<{ kind: string; labelZh: string }>;
  usage: { searches: number; reads: number; modelCalls: number };
};

export type ResearchTreeView = {
  job: {
    id: string;
    status: string;
    createdAt: string;
    /** 结束时间（还在查为 null） */
    finishedAt: string | null;
    /** 在查（排队或运行中） */
    open: boolean;
    /** 重查树：沿用的那一棵与重查的那一支；整棵树为 null */
    rerun: { baseJobId: string; branchKey: string } | null;
  } | null;
  clauses: ResearchClausesView | null;
  verify: ResearchVerifyView | null;
  /** TREE-5：五支与核对一行一行（没有树为 []） */
  branches: BranchRowView[];
  summary: ResearchTrunkSummaryView | null;
};

/** 条款一步的业务输出 → 视图（形状不对的：结果读不出来） */
export function clausesViewOf(outputJson: unknown): ResearchClausesView {
  const h = handoffFromOutput(outputJson);
  if (!h || h.kind !== "clauses") return { state: "stopped", messageZh: TEXT_ZH.clausesUnreadable };
  return {
    state: "done",
    status: h.status,
    statusZh: h.statusZh,
    reasonZh: typeof h.reasonZh === "string" ? h.reasonZh : null,
    messagesZh: h.notFound.filter((n) => typeof n.messageZh === "string").map((n) => n.messageZh),
    findings: h.clauses ?? null,
  };
}

/** 步骤停下、不会再跑的状态 */
const STOPPED_STEP_STATUSES: ReadonlySet<string> = new Set(["failed", "skipped", "cancelled", "blocked"]);

/**
 * Job 与条款一步的状态 → 条款视图：步骤完成 → 读结果；Job 还在排队或运行中、步骤也没停 → 在查；
 * 其余（Job 完成 / 失败 / 取消 / 需要人工处理、步骤失败或跳过）→ 停下了（不会自己再跑，不能一直说「在查」）
 */
export function clausesViewFor(jobStatus: string, step: { status: string; outputJson: unknown } | null): ResearchClausesView {
  if (step && step.status === "completed") return clausesViewOf(step.outputJson);
  const jobOpen = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(jobStatus);
  if (jobOpen && !(step && STOPPED_STEP_STATUSES.has(step.status))) return { state: "pending" };
  return { state: "stopped", messageZh: TEXT_ZH.clausesStopped };
}

/* ───────────────────────────── 核对（TREE-4） ───────────────────────────── */

const VERIFY_STOPPED_ZH = "核对停下了，没有结果";
const VERIFY_UNREADABLE_ZH = "核对结果读不出来";
const NOT_CHECKED_ZH = Object.freeze({
  legacy: "这棵树是旧版，没有核对一步",
  notDone: "核对还没做完",
  overLimit: `超出每棵树核对 ${RESEARCH_TREE_LIMITS.VERIFY_MAX_RECORDS} 条的上限，没有核对`,
});

export type ExclusionLookup = { info: ReadonlyMap<string, ExclusionInfo>; userNames?: ReadonlyMap<string, string> };

const NO_EXCLUSIONS: ExclusionLookup = { info: new Map() };

function httpUrlOrNull(u: string): string | null {
  try {
    const p = new URL(u).protocol;
    return p === "http:" || p === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** 上游各支的记录（按记录号；同一条在两支都有时取先出现的） */
export function branchRecordsOf(branchOutputs: Readonly<Record<string, unknown>>): Map<string, { record: ResearchAwardRecordV1; branchKey: string }> {
  const out = new Map<string, { record: ResearchAwardRecordV1; branchKey: string }>();
  for (const key of BRANCH_STEP_IDS) {
    const h = handoffFromOutput(branchOutputs[key]);
    if (!h || h.kind === "clauses") continue;
    for (const r of recordsOf(h)) if (!out.has(r.recordId)) out.set(r.recordId, { record: r, branchKey: h.branchKey });
  }
  return out;
}

function exclusionOf(id: string, ex: ExclusionLookup): ResearchRecordView["exclusion"] {
  const e = ex.info.get(id);
  if (!e) return null;
  return { byZh: e.userId ? ex.userNames?.get(e.userId) ?? null : null, at: e.at, reasonZh: e.reasonZh };
}

function recordView(
  item: VerifyItem,
  rec: ResearchAwardRecordV1 | null,
  verdict: { status: VerifyStatus; statusZh: string; reasonsZh: string[]; contradicts: string[] },
  ex: ExclusionLookup,
): ResearchRecordView {
  const label = (BRANCH_DEFS as Record<string, { labelZh: string }>)[item.branchKey]?.labelZh ?? item.branchKey;
  const exclusion = exclusionOf(item.recordId, ex);
  return {
    recordId: item.recordId,
    branchKey: item.branchKey,
    branchLabelZh: label,
    source: item.source,
    url: httpUrlOrNull(item.url),
    referenceNumber: item.referenceNumber,
    buyer: item.values.buyer ?? null,
    winner: item.values.winner ?? null,
    year: item.year,
    quantity: item.quantity,
    amount: item.amount,
    currency: item.currency,
    unitPrice: item.unitPrice,
    basis: [...item.basis],
    comparability: rec?.comparability ?? null,
    status: verdict.status,
    statusZh: verdict.statusZh,
    reasonsZh: verdict.reasonsZh,
    contradicts: verdict.contradicts,
    excluded: exclusion !== null,
    exclusion,
  };
}

/** 记录 → 核对项（没进核对的记录用来列「未核对」） */
function itemOfRecord(r: ResearchAwardRecordV1, branchKey: string): VerifyItem {
  const v: VerifyItem["values"] = {};
  if (r.fields.winner?.value) v.winner = r.fields.winner.value;
  if (r.fields.amount?.value) v.amount = r.fields.amount.value;
  if (r.fields.quantity?.value) v.quantity = r.fields.quantity.value;
  if (r.fields.buyer?.value) v.buyer = r.fields.buyer.value;
  return {
    recordId: r.recordId,
    branchKey,
    source: r.source,
    url: r.url,
    referenceNumber: r.referenceNumber,
    values: v,
    amount: r.amount,
    quantity: r.quantity,
    year: r.year,
    basis: [...r.basis],
    unitPrice: r.unitPrice,
    currency: r.currency,
  };
}

/** 没核对到的记录：被剔除的记「人工剔除」，其余记「未核对」并写明为什么 */
function notCheckedView(record: ResearchAwardRecordV1, branchKey: string, reasonZh: string, ex: ExclusionLookup): ResearchRecordView {
  const excluded = ex.info.has(record.recordId);
  const status: VerifyStatus = excluded ? "excluded" : "not_checked";
  return recordView(
    itemOfRecord(record, branchKey),
    record,
    { status, statusZh: VERIFY_STATUS_ZH[status], reasonsZh: excluded ? ["人工标成「不对」，已剔除", reasonZh] : [reasonZh], contradicts: [] },
    ex,
  );
}

/** 各支的记录都列成「未核对」（核对没做完、停下了、旧单） */
function allNotChecked(branchOutputs: Readonly<Record<string, unknown>>, reasonZh: string, ex: ExclusionLookup): ResearchRecordView[] {
  return [...branchRecordsOf(branchOutputs).values()].map(({ record, branchKey }) => notCheckedView(record, branchKey, reasonZh, ex));
}

/** 建议区间：只用已核实、没被剔除的；同一笔授标的几个来源只算一笔（awardKeysOf） */
function rangesOf(records: ReadonlyArray<ResearchRecordView>, items: ReadonlyArray<VerifyItem>): PriceRange[] {
  const verified = new Set(records.filter((r) => r.status === "verified" && !r.excluded).map((r) => r.recordId));
  const keys = awardKeysOf(items, verified);
  return priceRangesOf(
    records.map((r) => ({
      recordId: r.recordId,
      verified: r.status === "verified",
      excluded: r.excluded,
      unitPrice: r.unitPrice,
      currency: r.currency,
      basis: r.basis,
      awardKey: keys.get(r.recordId),
    })),
  );
}

/** 状态行：按重算后的结果（剔除即刻生效） */
function headlineOf(verifiedCount: number, total: number): { status: BranchStatus; statusZh: string } {
  if (total === 0) return { status: "none", statusZh: "没有要核对的" };
  return verifiedCount > 0 ? { status: "found", statusZh: statusLineZh("found", verifiedCount, "verify") } : { status: "none", statusZh: statusLineZh("none", 0, "verify") };
}

/**
 * 核对一步完成的结果 + 剔除 → 视图：按剔除重算每条的状态（被剔除的不再给别的记录作印证）、状态行、理由句与建议区间；
 * 没进核对的记录（超出 30 条上限）照列、记「未核对」；核对一步没交回核对结果（出错停下）→ 各支的记录都列成「未核对」。
 */
export function verifyViewOf(outputJson: unknown, branchOutputs: Readonly<Record<string, unknown>>, ex: ExclusionLookup = NO_EXCLUSIONS): ResearchVerifyView {
  const h: ResearchHandoffV1 | null = handoffFromOutput(outputJson);
  if (!h || h.kind !== "verify") return { state: "stopped", messageZh: VERIFY_UNREADABLE_ZH, records: allNotChecked(branchOutputs, VERIFY_UNREADABLE_ZH, ex) };
  const v = h.verify;
  const recs = branchRecordsOf(branchOutputs);
  if (!v || !Array.isArray(v.items) || !Array.isArray(v.checks)) {
    const why = h.notFound.find((n) => typeof n.messageZh === "string")?.messageZh ?? VERIFY_STOPPED_ZH;
    const records = allNotChecked(branchOutputs, `核对没有做成：${why}`, ex);
    return { state: "done", status: h.status, statusZh: h.statusZh, reasonZh: why, legacy: false, verifier: null, verifiedCount: 0, total: records.length, records, ranges: [] };
  }
  const items = v.items as VerifyItem[];
  const checks: RereadCheck[] = v.checks.map((c) => ({ recordId: c.recordId, outcome: c.outcome, missing: [...c.missing], reasonZh: c.reasonZh, windows: [] }));
  const excludedIds = new Set(ex.info.keys());
  const final = finalVerdicts(items, checks, excludedIds);
  const verdicts = new Map(final.map((x) => [x.recordId, x]));
  const records = items.map((it) => recordView(it, recs.get(it.recordId)?.record ?? null, verdicts.get(it.recordId)!, ex));
  const inItems = new Set(items.map((it) => it.recordId));
  for (const [id, { record, branchKey }] of recs) if (!inItems.has(id)) records.push(notCheckedView(record, branchKey, NOT_CHECKED_ZH.overLimit, ex));
  const verifiedCount = records.filter((r) => r.status === "verified").length;
  const head = headlineOf(verifiedCount, items.length);
  return {
    state: "done",
    status: head.status,
    statusZh: head.statusZh,
    reasonZh: verifySummaryZh(final, items.length),
    legacy: false,
    verifier: v.verifier ?? null,
    verifiedCount,
    total: records.length,
    records,
    ranges: rangesOf(records, items),
  };
}

/** 没有核对一步的旧单（6 步）：各支的记录都是「未核对」，不出区间；剔除照样显示 */
export function legacyVerifyViewOf(branchOutputs: Readonly<Record<string, unknown>>, ex: ExclusionLookup = NO_EXCLUSIONS): ResearchVerifyView {
  const records = allNotChecked(branchOutputs, NOT_CHECKED_ZH.legacy, ex);
  return {
    state: "done",
    status: "none",
    statusZh: VERIFY_STATUS_ZH.not_checked,
    reasonZh: `${NOT_CHECKED_ZH.legacy}，记录都是「未核对」`,
    legacy: true,
    verifier: null,
    verifiedCount: 0,
    total: records.length,
    records,
    ranges: [],
  };
}

/**
 * Job 与核对一步的状态 → 核对视图：步骤完成 → 读结果；计划里有分支、没有核对一步（6 步旧单）→ 旧单视图（在跑也是，它
 * 不会核对）；Job 还在跑（含还没排出计划）、步骤也没停 → 在查；其余 → 停下了。在查与停下了也列出各支已交的记录（未核对）。
 * 步骤行在排计划时一次建齐，所以「有分支行、没有核对行」就是旧单。
 */
export function verifyViewFor(
  jobStatus: string,
  step: { status: string; outputJson: unknown } | null,
  branchOutputs: Readonly<Record<string, unknown>>,
  ex: ExclusionLookup,
  plan: "none" | "legacy" | "current",
): ResearchVerifyView {
  if (step && step.status === "completed") return verifyViewOf(step.outputJson, branchOutputs, ex);
  if (plan === "legacy") return legacyVerifyViewOf(branchOutputs, ex);
  const jobOpen = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(jobStatus);
  if (jobOpen && !(step && STOPPED_STEP_STATUSES.has(step.status))) return { state: "pending", records: allNotChecked(branchOutputs, NOT_CHECKED_ZH.notDone, ex) };
  return { state: "stopped", messageZh: VERIFY_STOPPED_ZH, records: allNotChecked(branchOutputs, VERIFY_STOPPED_ZH, ex) };
}

/** 这一棵与它沿用的几棵（近的在前，最多 1 + 5 棵；只认本组织本项目的调研 Job） */
export async function loadChainJobIds(orgId: string, projectId: string, jobId: string): Promise<string[]> {
  const out: string[] = [];
  let id: string | null = jobId;
  for (let depth = 0; id && depth <= MAX_INHERIT_DEPTH && !out.includes(id); depth++) {
    const job: { id: string; metadata: unknown } | null = await db.agentRun.findFirst({ where: { id, ...researchJobWhere(orgId, projectId) }, select: { id: true, metadata: true } });
    if (!job) break;
    out.push(job.id);
    id = baseJobIdOf(job.metadata);
  }
  return out;
}

/** 这棵树（含它沿用的几棵）交接单里的记录号（剔除 / 恢复只认这些） */
export async function loadTreeRecordIds(orgId: string, jobId: string, chainJobIds: ReadonlyArray<string> = [jobId]): Promise<Set<string>> {
  const steps = await db.agentRunStep.findMany({
    where: { orgId, runId: { in: [...new Set([jobId, ...chainJobIds])] }, stepKey: { in: [...BRANCH_STEP_IDS, RESEARCH_STEP_IDS.verify] } },
    select: { stepKey: true, outputJson: true },
  });
  const ids = new Set<string>();
  for (const s of steps) {
    const h = handoffFromOutput(s.outputJson);
    for (const r of recordsOf(h)) ids.add(r.recordId);
    for (const it of h?.verify?.items ?? []) if (it && typeof it.recordId === "string") ids.add(it.recordId);
  }
  return ids;
}

/** 剔除人的显示名（只给名字；没填名字的不显示，不拿邮箱充数） */
async function loadUserNames(ids: ReadonlyArray<string>): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(users.filter((u) => u.name && u.name.trim()).map((u) => [u.id, u.name!.trim()]));
}

export async function loadResearchTreeView(orgId: string, projectId: string): Promise<ResearchTreeView> {
  const job = await db.agentRun.findFirst({
    where: researchJobWhere(orgId, projectId),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, createdAt: true, completedAt: true, metadata: true },
  });
  if (!job) return { job: null, clauses: null, verify: null, branches: [], summary: null };
  const open = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(job.status);
  const baseJobId = baseJobIdOf(job.metadata);
  const rerunBranch = rerunBranchOf(job.metadata);
  const steps = await db.agentRunStep.findMany({
    where: { orgId, runId: job.id, stepKey: { in: [...BRANCH_STEP_IDS, RESEARCH_STEP_IDS.verify] } },
    select: { stepKey: true, status: true, outputJson: true },
  });
  const own = new Map(steps.map((s) => [s.stepKey, s]));
  // 重查树：计划之外的支用沿用的那一棵已完成的结果
  let inherited: Record<string, unknown> = {};
  let chain: string[] = [job.id];
  if (baseJobId) {
    try {
      inherited = await loadInheritedOutputsFromDb(orgId, projectId, baseJobId);
      chain = await loadChainJobIds(orgId, projectId, job.id);
    } catch {
      inherited = {};
    }
  }
  const stepFor = (key: string): { status: string; outputJson: unknown } | null => {
    const s = own.get(key);
    if (s) return s;
    return key in inherited ? { status: "completed", outputJson: inherited[key] } : null;
  };
  const isInherited = (key: string) => !own.has(key) && key in inherited;
  const planned = steps.length > 0 || Object.keys(inherited).length > 0;

  const clauses = clausesViewFor(job.status, stepFor(RESEARCH_STEP_IDS.clauses));
  const branchOutputs: Record<string, unknown> = {};
  for (const key of BRANCH_STEP_IDS) {
    const s = stepFor(key);
    if (s && s.status === "completed") branchOutputs[key] = s.outputJson;
  }
  // 核对视图单独兜底：它出错不连累条款卡片
  let verify: ResearchVerifyView;
  try {
    const info = exclusionInfoOf(await loadExclusionRows(orgId, chain));
    const userNames = await loadUserNames([...info.values()].map((e) => e.userId).filter((x): x is string => Boolean(x)));
    const verifyStep = stepFor(RESEARCH_STEP_IDS.verify);
    verify = verifyViewFor(job.status, verifyStep, branchOutputs, { info, userNames }, verifyStep ? "current" : planned ? "legacy" : "none");
  } catch {
    verify = { state: "stopped", messageZh: "核对结果暂时读不出来，请稍后再试", records: [] };
  }

  const branches = BRANCH_ROW_KEYS.map((key) =>
    branchRowOf({
      key,
      jobOpen: open,
      step: stepFor(key),
      inherited: isInherited(key),
      absent: key === RESEARCH_STEP_IDS.verify && planned && !stepFor(key),
    }),
  );
  const handoffs = BRANCH_STEP_IDS.map((k) => handoffFromOutput(branchOutputs[k]));
  const done = verify.state === "done" ? verify : null;
  const summary: ResearchTrunkSummaryView = {
    headlineZh: treeHeadlineOf({
      job: { open },
      rows: branches,
      records: done ? { total: done.total, verified: done.verifiedCount, legacy: done.legacy } : verify.records.length ? { total: verify.records.length, verified: 0, legacy: true } : { total: 0, verified: 0, legacy: false },
      ranges: done ? done.ranges : [],
    }),
    ranges: done ? done.ranges : [],
    rangesZh: (done ? done.ranges : []).map(rangePhraseZh),
    verifiedCount: done ? done.verifiedCount : 0,
    total: done ? done.total : verify.records.length,
    pendingReverse: pendingReverseOf(handoffFromOutput(branchOutputs[RESEARCH_STEP_IDS.priorAwards])),
    unchasedLeads: unchasedLeadsOf(handoffs).map((l) => ({ kind: l.kind, labelZh: leadLabelZh(l.kind) })),
    usage: usageTotal(branches),
  };
  return {
    job: {
      id: job.id,
      status: job.status,
      createdAt: job.createdAt.toISOString(),
      finishedAt: job.completedAt ? job.completedAt.toISOString() : null,
      open,
      rerun: baseJobId && rerunBranch ? { baseJobId, branchKey: rerunBranch } : null,
    },
    clauses,
    verify,
    branches,
    summary,
  };
}
