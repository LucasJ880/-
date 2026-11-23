/**
 * 调研树的读取（TREE-3：条款结果；TREE-4：核对结果与建议区间；TREE-5 在同一个读取上加整棵树）。只读：不写任何数据。
 *
 * 取本项目最新一棵调研树（按建立时间）的 Job 状态、「① 条款」与「核对」两步的结果。不读情报室（每一步完成就能看到，
 * 不等树干）。条款结果只有标书文件名、页码、标书摘录与答案枚举；核对结果有每条授标记录的显示字段（金额与单价照
 * 授标历史的口径对项目读者可见）、核对状态与原因，来源网址只给 http / https 的；不给网页正文与我方成本。
 * 人工剔除即刻生效：按审计行重算每条的状态与建议区间（exclusions.ts），不改步骤结果。
 */

import { db } from "@/lib/db";
import { BRANCH_DEFS, BRANCH_STEP_IDS, RESEARCH_STEP_IDS, TEXT_ZH, handoffFromOutput, recordsOf } from "./fork-rules";
import { OPEN_RESEARCH_STATUSES, researchJobWhere } from "./start";
import { effectiveExclusions, loadExclusionRows } from "./exclusions";
import { priceRangesOf, type PriceRange } from "./range";
import { VERIFY_STATUS_ZH, finalVerdicts, type RereadCheck, type VerifyItem, type VerifyStatus } from "./verify";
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
};

export type ResearchVerifyView =
  | { state: "pending" }
  | { state: "stopped"; messageZh: string }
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

export type ResearchTreeView = {
  job: { id: string; status: string; createdAt: string } | null;
  clauses: ResearchClausesView | null;
  verify: ResearchVerifyView | null;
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

const VERIFY_STOPPED_ZH = "核对停下了，没有结果；可以重新查";
const VERIFY_UNREADABLE_ZH = "核对结果读不出来；可以重新查";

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

function recordView(
  item: VerifyItem,
  rec: ResearchAwardRecordV1 | null,
  verdict: { status: VerifyStatus; statusZh: string; reasonsZh: string[]; contradicts: string[] },
  excluded: boolean,
): ResearchRecordView {
  const label = (BRANCH_DEFS as Record<string, { labelZh: string }>)[item.branchKey]?.labelZh ?? item.branchKey;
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
    excluded,
  };
}

function rangesOf(records: ReadonlyArray<ResearchRecordView>): PriceRange[] {
  return priceRangesOf(
    records.map((r) => ({ recordId: r.recordId, verified: r.status === "verified", excluded: r.excluded, unitPrice: r.unitPrice, currency: r.currency, basis: r.basis })),
  );
}

/** 记录 → 核对项（旧单没有核对一步时用来列「未核对」的记录） */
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

/** 核对一步完成的结果 + 剔除 → 视图：按剔除重算每条的状态（被剔除的不再给别的记录作印证）与建议区间 */
export function verifyViewOf(outputJson: unknown, branchOutputs: Readonly<Record<string, unknown>>, excluded: ReadonlySet<string>): ResearchVerifyView {
  const h: ResearchHandoffV1 | null = handoffFromOutput(outputJson);
  if (!h || h.kind !== "verify") return { state: "stopped", messageZh: VERIFY_UNREADABLE_ZH };
  const v = h.verify;
  const recs = branchRecordsOf(branchOutputs);
  if (!v || !Array.isArray(v.items) || !Array.isArray(v.checks)) {
    return {
      state: "done",
      status: h.status,
      statusZh: h.statusZh,
      reasonZh: typeof h.reasonZh === "string" ? h.reasonZh : null,
      legacy: false,
      verifier: null,
      verifiedCount: 0,
      total: 0,
      records: [],
      ranges: [],
    };
  }
  const items = v.items as VerifyItem[];
  const checks: RereadCheck[] = v.checks.map((c) => ({ recordId: c.recordId, outcome: c.outcome, missing: [...c.missing], reasonZh: c.reasonZh, windows: [] }));
  const verdicts = new Map(finalVerdicts(items, checks, excluded).map((x) => [x.recordId, x]));
  const records = items.map((it) => recordView(it, recs.get(it.recordId)?.record ?? null, verdicts.get(it.recordId)!, excluded.has(it.recordId)));
  return {
    state: "done",
    status: h.status,
    statusZh: h.statusZh,
    reasonZh: typeof h.reasonZh === "string" ? h.reasonZh : null,
    legacy: false,
    verifier: v.verifier ?? null,
    verifiedCount: records.filter((r) => r.status === "verified").length,
    total: records.length,
    records,
    ranges: rangesOf(records),
  };
}

/** 没有核对一步的旧单（6 步）：各支的记录都是「未核对」，不出区间；剔除照样显示 */
export function legacyVerifyViewOf(branchOutputs: Readonly<Record<string, unknown>>, excluded: ReadonlySet<string>): ResearchVerifyView {
  const records = [...branchRecordsOf(branchOutputs).values()].map(({ record, branchKey }) => {
    const ex = excluded.has(record.recordId);
    const status: VerifyStatus = ex ? "excluded" : "not_checked";
    return recordView(itemOfRecord(record, branchKey), record, { status, statusZh: VERIFY_STATUS_ZH[status], reasonsZh: ex ? ["人工标成「不对」，已剔除"] : ["这棵树是旧版，没有核对一步"], contradicts: [] }, ex);
  });
  return {
    state: "done",
    status: "none",
    statusZh: "没有核对",
    reasonZh: "这棵树是旧版，没有核对一步，记录都是「未核对」",
    legacy: true,
    verifier: null,
    verifiedCount: 0,
    total: records.length,
    records,
    ranges: [],
  };
}

/**
 * Job 与核对一步的状态 → 核对视图：步骤完成 → 读结果；计划里有分支、没有核对一步（6 步旧单）且 Job 停了 → 旧单视图；
 * Job 还在跑（含还没排出计划）、步骤也没停 → 在查；其余 → 停下了。步骤行在排计划时一次建齐，所以「有分支行、没有
 * 核对行」就是旧单。
 */
export function verifyViewFor(
  jobStatus: string,
  step: { status: string; outputJson: unknown } | null,
  branchOutputs: Readonly<Record<string, unknown>>,
  excluded: ReadonlySet<string>,
  plan: "none" | "legacy" | "current",
): ResearchVerifyView {
  if (step && step.status === "completed") return verifyViewOf(step.outputJson, branchOutputs, excluded);
  const jobOpen = (OPEN_RESEARCH_STATUSES as readonly string[]).includes(jobStatus);
  if (plan === "legacy") return jobOpen ? { state: "pending" } : legacyVerifyViewOf(branchOutputs, excluded);
  if (jobOpen && !(step && STOPPED_STEP_STATUSES.has(step.status))) return { state: "pending" };
  return { state: "stopped", messageZh: VERIFY_STOPPED_ZH };
}

/** 这棵树交接单里的记录号（剔除 / 恢复只认这些） */
export async function loadTreeRecordIds(orgId: string, jobId: string): Promise<Set<string>> {
  const steps = await db.agentRunStep.findMany({
    where: { orgId, runId: jobId, stepKey: { in: [...BRANCH_STEP_IDS, RESEARCH_STEP_IDS.verify] } },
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

export async function loadResearchTreeView(orgId: string, projectId: string): Promise<ResearchTreeView> {
  const job = await db.agentRun.findFirst({
    where: researchJobWhere(orgId, projectId),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, createdAt: true },
  });
  if (!job) return { job: null, clauses: null, verify: null };
  const steps = await db.agentRunStep.findMany({
    where: { orgId, runId: job.id, stepKey: { in: [...BRANCH_STEP_IDS, RESEARCH_STEP_IDS.verify] } },
    select: { stepKey: true, status: true, outputJson: true },
  });
  const byKey = new Map(steps.map((s) => [s.stepKey, s]));
  const branchOutputs: Record<string, unknown> = {};
  for (const s of steps) if (s.status === "completed" && s.stepKey !== RESEARCH_STEP_IDS.verify) branchOutputs[s.stepKey] = s.outputJson;
  const excluded = effectiveExclusions(await loadExclusionRows(orgId, job.id));
  const verifyStep = byKey.get(RESEARCH_STEP_IDS.verify) ?? null;
  return {
    job: { id: job.id, status: job.status, createdAt: job.createdAt.toISOString() },
    clauses: clausesViewFor(job.status, byKey.get(RESEARCH_STEP_IDS.clauses) ?? null),
    verify: verifyViewFor(job.status, verifyStep, branchOutputs, excluded, verifyStep ? "current" : steps.length > 0 ? "legacy" : "none"),
  };
}
