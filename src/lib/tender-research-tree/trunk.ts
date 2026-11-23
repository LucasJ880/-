/**
 * 情报调研树的树干（`tender_research_trunk` 的处理函数）：确定性汇总五个分支的交接单，不调模型。
 *
 * 写进情报室 summaryJson.researchTree 的只有摘要：每支的状态、条数、记录数、已核实条数、未查到原因与用量，条款三问
 * 的答案，核对一步的状态与已核实 / 总条数、是否换了模型（TREE-4），待反查的中标方名，未追的线索，全树用量。不放金额、单价、摘录、页码、正文与网址（详情留在各支步骤的结果里，
 * 读取接口按 jobId 取）。
 * 项目还没有情报室时不新建（新建会让情报页签出现一个空房间），结果里写明没写入。
 */

import type { AdapterContext, AdapterResult } from "@/lib/agent-runtime-v2/adapters";
import { LostLeaseError } from "@/lib/agent-runtime/lease";
import { isResearchTreeEnabledForOrgWithEnv } from "./flags";
import { checkResearchJob, defaultBranchRunDeps, type BranchRunDeps } from "./branch-run";
import { withInheritedEvidence } from "./rerun";
import {
  BRANCH_DEFS,
  BRANCH_STEP_IDS,
  RESEARCH_STEP_IDS,
  TEXT_ZH,
  foundCountOf,
  handoffFromOutput,
  pendingReverseOf,
  recordsOf,
  statusLineZh,
  unchasedLeadsOf,
} from "./fork-rules";
import { CLAUSE_ANSWERS, CLAUSE_QUESTION_KEYS } from "./clauses";
import {
  RESEARCH_TREE_SUMMARY_VERSION,
  type ResearchHandoffV1,
  type ResearchTreeSummaryV1,
  type TrunkBranchSummary,
  type TrunkClausesSummary,
  type TrunkUsage,
  type TrunkVerifySummary,
} from "./types";

const ZERO_USAGE: TrunkUsage = { searches: 0, reads: 0, modelCalls: 0, elapsedMs: 0 };

function addUsage(a: TrunkUsage, b: TrunkUsage): TrunkUsage {
  return {
    searches: a.searches + b.searches,
    reads: a.reads + b.reads,
    modelCalls: a.modelCalls + b.modelCalls,
    elapsedMs: a.elapsedMs + b.elapsedMs,
  };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const REASONS: ReadonlySet<string> = new Set(["none", "unavailable", "blocked", "limit"]);

/** 条款三问的答案（只收枚举里有的；没有条款结论为 null） */
function clausesSummaryOf(h: ResearchHandoffV1 | null): TrunkClausesSummary | null {
  const qs = h?.clauses?.questions;
  if (!Array.isArray(qs)) return null;
  const out = {} as TrunkClausesSummary;
  for (const key of CLAUSE_QUESTION_KEYS) {
    const a = qs.find((q) => q && q.key === key)?.answer;
    out[key] = typeof a === "string" && a in CLAUSE_ANSWERS[key] ? a : "not_stated";
  }
  return out;
}

function usageOf(h: ResearchHandoffV1 | null): TrunkUsage {
  return {
    searches: num(h?.usage?.searches),
    reads: num(h?.usage?.reads),
    modelCalls: num(h?.usage?.modelCalls),
    elapsedMs: num(h?.usage?.elapsedMs),
  };
}

/** 核对一步的摘要：没有这一步（旧单）为 null；有这一步、没交回核对结果（出错停下）→ 0 / 0 */
function verifySummaryOf(h: ResearchHandoffV1 | null): TrunkVerifySummary | null {
  if (!h) return null;
  const v = h.verify ?? null;
  return {
    status: h.status,
    statusZh: statusLineZh(h.status, num(v?.verifiedCount), "verify"),
    verifiedCount: num(v?.verifiedCount),
    total: num(v?.total),
    modelSwitched: v?.verifier ? v.verifier.switched === true : null,
    usage: usageOf(h),
  };
}

/** 每支核对时已核实的条数（按核对项的来源支） */
function verifiedByBranch(h: ResearchHandoffV1 | null): Map<string, number> {
  const out = new Map<string, number>();
  const v = h?.verify;
  if (!v || !Array.isArray(v.items) || !Array.isArray(v.verdicts)) return out;
  const status = new Map(v.verdicts.map((x) => [x.recordId, x.status]));
  for (const it of v.items) {
    if (status.get(it.recordId) === "verified") out.set(it.branchKey, (out.get(it.branchKey) ?? 0) + 1);
  }
  return out;
}

/** 纯函数：从五个上游的输出算出树干摘要（不含金额、摘录、正文与网址；文字只取代码写的那几句） */
export function summarizeTree(input: {
  jobId: string;
  startedAt: string | null;
  finishedAt: string;
  priorEvidence: Record<string, unknown> | undefined;
}): ResearchTreeSummaryV1 {
  const handoffs = new Map<string, ResearchHandoffV1 | null>();
  for (const id of BRANCH_STEP_IDS) handoffs.set(id, handoffFromOutput(input.priorEvidence?.[id]));
  const verifyHandoff = handoffFromOutput(input.priorEvidence?.[RESEARCH_STEP_IDS.verify]);
  const verified = verifiedByBranch(verifyHandoff);
  const branches: TrunkBranchSummary[] = BRANCH_STEP_IDS.map((id) => {
    const def = BRANCH_DEFS[id];
    const h = handoffs.get(id) ?? null;
    if (!h) {
      return {
        key: id,
        kind: def.kind,
        labelZh: def.labelZh,
        status: "unavailable",
        statusZh: statusLineZh("unavailable", 0, def.kind),
        reasonZh: null,
        foundCount: 0,
        recordCount: 0,
        verifiedCount: 0,
        notFound: [{ reason: "unavailable", messageZh: TEXT_ZH.internalError }],
        usage: { ...ZERO_USAGE },
      };
    }
    return {
      key: id,
      kind: def.kind,
      labelZh: def.labelZh,
      status: h.status,
      statusZh: statusLineZh(h.status, foundCountOf(h), def.kind),
      reasonZh: typeof h.reasonZh === "string" ? h.reasonZh.slice(0, 200) : null,
      foundCount: foundCountOf(h),
      recordCount: recordsOf(h).length,
      verifiedCount: verified.get(id) ?? 0,
      notFound: h.notFound
        .filter((n) => REASONS.has(n.reason) && typeof n.messageZh === "string")
        .map((n) => ({ reason: n.reason, messageZh: n.messageZh.slice(0, 200) })),
      usage: usageOf(h),
    };
  });
  const verify = verifySummaryOf(verifyHandoff);
  return {
    version: RESEARCH_TREE_SUMMARY_VERSION,
    jobId: input.jobId,
    status: "done",
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    branches,
    pendingReverse: pendingReverseOf(handoffs.get(RESEARCH_STEP_IDS.priorAwards) ?? null),
    unchasedLeads: unchasedLeadsOf([...handoffs.values()]),
    clauses: clausesSummaryOf(handoffs.get(RESEARCH_STEP_IDS.clauses) ?? null),
    verify,
    usage: addUsage(
      branches.reduce((acc, b) => addUsage(acc, b.usage), { ...ZERO_USAGE }),
      verify?.usage ?? ZERO_USAGE,
    ),
  };
}

export async function handleResearchTrunk(ctx: AdapterContext): Promise<AdapterResult> {
  return runResearchTrunk(ctx, defaultBranchRunDeps());
}

export async function runResearchTrunk(ctx: AdapterContext, deps: BranchRunDeps): Promise<AdapterResult> {
  const { external: ext, store } = deps;
  // 开关关：不写情报室
  if (!isResearchTreeEnabledForOrgWithEnv(ctx.orgId, ext.env)) {
    return { ok: true, data: { researchTrunk: { status: "flag_off", roomWritten: false, messageZh: TEXT_ZH.flagOff } } };
  }
  let job: Awaited<ReturnType<typeof store.loadJob>>;
  try {
    job = await store.loadJob(ctx.runId);
  } catch {
    return { ok: true, data: { researchTrunk: { status: "error", roomWritten: false, messageZh: "树干没汇总：读库出错，可以重新查" } } };
  }
  const jc = checkResearchJob(job, ctx.orgId);
  if (!jc.ok) return { ok: false, error: jc.error };

  // 重查树（TREE-5）：把沿用的那几支一起汇总
  try {
    ctx = await withInheritedEvidence(ctx, { orgId: ctx.orgId, projectId: jc.projectId, metadata: job?.metadata, load: store.loadInheritedOutputs });
  } catch {
    return { ok: true, data: { researchTrunk: { status: "error", roomWritten: false, messageZh: "树干没汇总：读上一次调研的结果出错，可以重新查" } } };
  }

  const meta = job && job.metadata && typeof job.metadata === "object" ? (job.metadata as Record<string, unknown>) : {};
  const summary = summarizeTree({
    jobId: ctx.runId,
    startedAt: typeof meta.researchStartedAt === "string" ? meta.researchStartedAt : null,
    finishedAt: new Date(ext.now()).toISOString(),
    priorEvidence: ctx.priorEvidence,
  });

  let roomWritten = false;
  let writeFailed = false;
  const fence = ctx.runFence;
  if (fence) {
    try {
      roomWritten = await fence.guard((client) => store.writeRoomSummary(client, jc.projectId, summary));
    } catch (err) {
      if (err instanceof LostLeaseError) throw err;
      writeFailed = true;
    }
  } else {
    writeFailed = true;
  }
  return {
    ok: true,
    data: {
      researchTrunk: {
        status: "done",
        roomWritten,
        messageZh: roomWritten
          ? "树干已汇总，写进了情报室"
          : writeFailed
            ? "树干已汇总，但写进情报室时出错；摘要只留在这一步的结果里"
            : "树干已汇总；项目还没有情报室，摘要只留在这一步的结果里",
      },
      researchTree: summary,
    },
  };
}
