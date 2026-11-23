/**
 * 核对员（第 7 步 research_verify，TREE-4）：按八条规则核对五支交回的授标记录。
 *
 * 1. 核对项只取值与网址（规则 ①，verifyItemsFrom）；没有记录 → 「没有要核对的」，不读页、不请求模型。
 * 2. 网页记录：不同网址按记录先后去重，另开分支键 research_verify 重读（只放行这些网址；每棵树最多 12 次）；
 *    每读一页当场逐字核对（代码判，规则 ②），只存结果与找到处前后 ≤200 字的原文，不存正文。
 * 3. 联邦数据记录：按合同编号重查（最多 5 次，先过外发闸、先记游标）。
 * 4. 重读通过的各项一次交给模型（每棵树一次，换一个查找没用过的模型，规则 ⑦）；答案只能往下调。
 *    剩余时间不够就先让出；请求过、没有结论 → 不再请求，重读通过的各项记「未能核对」。
 * 5. 来源、公司名、口径、矛盾（规则 ③–⑥）由代码判，交一张带 research-verify/v1 的交接单。人工剔除（规则 ⑧）
 *    不在这里：读取时按审计行重算（exclusions.ts）。
 *
 * 任何问题都交单、正常完成步骤；租约丢了原样抛出。设计见 openspec/changes/research-cross-verify/design.md。
 */

import type { AdapterContext, AdapterResult } from "@/lib/agent-runtime-v2/adapters";
import { LostLeaseError } from "@/lib/agent-runtime/lease";
import { callStructured } from "@/lib/tender-understanding/llm";
import { normalizeReadableUrl, type PageReadResult, type ResearchReadContext } from "@/lib/web-reader";
import type { BranchCursorState, CursorKind, VerifyCheckRow } from "./cursor";
import type { ResearchExternalDeps } from "./deps";
import { BRANCH_STEP_IDS, handoffFromOutput, statusLineZh, type BranchDef } from "./fork-rules";
import { OUTBOUND_BLOCK_ZH, outboundBlockReason, urlBlockReason } from "./guards";
import { RESEARCH_TREE_LIMITS, RESEARCH_TREE_TIMING, type BranchLimits } from "./limits";
import { branchDone, branchYield, modelOfLogs } from "./results";
import {
  RESEARCH_HANDOFF_VERSION,
  RESEARCH_VERIFY_VERSION,
  type BranchStatus,
  type NotFoundEntry,
  type ResearchHandoffV1,
  type VerifyHandoffV1,
} from "./types";
import {
  applyModelVerdicts,
  checkOpenDataRows,
  checkRereadText,
  finalVerdicts,
  unverifiable,
  verifyItemsFrom,
  type ModelVerdict,
  type OpenDataCheckRow,
  type RereadCheck,
  type VerifyItem,
} from "./verify";
import {
  RESEARCH_VERIFY_PROMPT_NAME,
  RESEARCH_VERIFY_PROMPT_VERSION,
  VerifyDecisionSchema,
  buildVerifySystemPrompt,
  buildVerifyUserPrompt,
  verdictsByRecord,
  verifyPromptEntries,
} from "./verify-prompt";

export type VerifyRunInput = {
  ctx: AdapterContext;
  def: BranchDef;
  ext: ResearchExternalDeps;
  initiatedByUserId: string;
  limits: BranchLimits;
  state: BranchCursorState;
  internalNumbers: string[];
  /** 先写后发：经租约防栅栏记一条游标（写不进去抛错；租约丢了原样抛出） */
  record: (kind: CursorKind, data: Record<string, unknown>) => Promise<void>;
  sliceDeadline: number;
};

/** 核对的一次模型请求至少要留这么多时间（模型超时 + 余量）：不够就先让出 */
export const VERIFY_MIN_CALL_MS = RESEARCH_TREE_TIMING.MODEL_TIMEOUT_MS + RESEARCH_TREE_TIMING.CALL_MARGIN_MS;

export const VERIFY_TEXT_ZH = Object.freeze({
  noRecords: "各支没有交回授标记录，没有要核对的",
  readsUsed: "核对的读页次数用完，没有重读",
  readInterrupted: "重读时中断，这一页不再读",
  readerUnavailable: "读网页现在不可用，没有重读",
  crossSite: "重读时跳到了别的站，读到的不算这个网址的内容",
  queriesUsed: "核对的重查次数用完，没有重查",
  queryInterrupted: "重查时中断，这个合同编号不再查",
  noRef: "这条联邦数据记录没有合同编号，没法按编号重查",
  modelCapZero: "本组织把 AI 请求次数调到了 0，没有做 AI 核对",
  modelUsed: "核对的 AI 请求已经发过一次、没有拿到结论，不再请求",
  modelFailed: "核对的 AI 请求没有交回可用的结论",
  nothingToCheck: "这条记录没有可核对的中标方、合同额或数量",
  notSwitched: "未能换模型：实际用的模型与查找用过的相同",
});

function siteHostOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
  } catch {
    return "";
  }
}

/** 游标行 ↔ 核对结果（游标里只存结果与 ≤200 字的原文段） */
function toRow(c: RereadCheck): VerifyCheckRow {
  return {
    recordId: c.recordId,
    outcome: c.outcome,
    missing: [...c.missing],
    reasonZh: c.reasonZh ? c.reasonZh.slice(0, 200) : null,
    windows: c.windows.map((w) => ({ field: w.field, value: w.value.slice(0, 200), text: w.text.slice(0, 200) })),
  };
}

export async function runVerifyStep(i: VerifyRunInput): Promise<AdapterResult> {
  const st = i.state;
  if (st.finished) return branchDone(st.finished);
  const started = i.ext.now();
  const upstream = BRANCH_STEP_IDS.map((k) => handoffFromOutput(i.ctx.priorEvidence?.[k]));
  const items = verifyItemsFrom(upstream);
  const checks = st.verifyChecks;

  const remainingMs = () => i.sliceDeadline - i.ext.now();
  const usage = () => ({
    searches: st.searches,
    reads: st.reads,
    modelCalls: st.modelCalls,
    blockedSites: 0,
    elapsedMs: Math.max(0, i.ext.now() - (st.firstAt ?? started)),
    models: [...st.models],
  });

  const finish = async (status: BranchStatus, verify: VerifyHandoffV1 | null, notFound: NotFoundEntry[], reasonZh: string | null): Promise<AdapterResult> => {
    const h: ResearchHandoffV1 = {
      version: RESEARCH_HANDOFF_VERSION,
      branchKey: i.def.stepId,
      kind: i.def.kind,
      labelZh: i.def.labelZh,
      status,
      statusZh: statusLineZh(status, verify?.verifiedCount ?? 0, i.def.kind),
      reasonZh,
      found: [],
      records: [],
      verify,
      notFound,
      suggestedBranches: [],
      usage: usage(),
      blockedSites: [],
      rejectedFacts: 0,
    };
    try {
      await i.record("finish", { handoff: h });
    } catch (err) {
      if (err instanceof LostLeaseError) throw err;
    }
    return branchDone(h);
  };

  if (items.length === 0) {
    return finish("none", emptyVerify(), [{ reason: "none", messageZh: VERIFY_TEXT_ZH.noRecords }], VERIFY_TEXT_ZH.noRecords);
  }

  // ② 网页记录重读
  const webUrls: string[] = [];
  const itemsByUrl = new Map<string, VerifyItem[]>();
  for (const it of items) {
    if (it.source !== "web") continue;
    const u = normalizeReadableUrl(it.url) ?? it.url;
    if (!itemsByUrl.has(u)) {
      itemsByUrl.set(u, []);
      webUrls.push(u);
    }
    itemsByUrl.get(u)!.push(it);
  }
  const allowed = new Set(webUrls);
  const readCap = Math.max(0, Math.min(RESEARCH_TREE_LIMITS.VERIFY_READS, i.limits.reads));
  let reader: ResearchReadContext | null = null;
  let readerUnavailable = false;
  const openReader = async (): Promise<ResearchReadContext | null> => {
    if (reader) return reader;
    if (readerUnavailable) return null;
    try {
      const session = await i.ext.openReadSession({ orgId: i.ctx.orgId, jobId: i.ctx.runId });
      const used = Math.min(st.reads, readCap);
      reader = session.forBranch({
        branchKey: i.def.stepId,
        budget: { remaining: Math.max(0, readCap - used), used },
        blockedSites: [],
        deadlineAt: i.sliceDeadline - RESEARCH_TREE_TIMING.MIN_TURN_MS,
        // 只放行这些记录的网址（规则 ①：核对员不跟着页面里的链接走）
        allowUrl: (url: URL) => {
          const n = normalizeReadableUrl(url.toString());
          return n !== null && allowed.has(n) && urlBlockReason(n, i.internalNumbers) === null;
        },
      });
      return reader;
    } catch {
      readerUnavailable = true;
      return null;
    }
  };
  const setChecks = async (cs: RereadCheck[], data: Record<string, unknown>) => {
    for (const c of cs) checks.set(c.recordId, toRow(c));
    await i.record("verify_result", { ...data, checks: cs.map(toRow) });
  };

  for (const url of webUrls) {
    const its = itemsByUrl.get(url)!;
    if (its.every((it) => checks.has(it.recordId))) continue;
    if (st.verifyUrlsSent.has(url)) {
      // 记了重读、结果丢了：算读过一次，不再读
      await setChecks(its.map((it) => unverifiable(it, VERIFY_TEXT_ZH.readInterrupted)), { url });
      continue;
    }
    const outbound = urlBlockReason(url, i.internalNumbers);
    if (outbound) {
      await setChecks(its.map((it) => unverifiable(it, OUTBOUND_BLOCK_ZH[outbound])), { url });
      continue;
    }
    if (st.reads >= readCap) {
      await setChecks(its.map((it) => unverifiable(it, VERIFY_TEXT_ZH.readsUsed)), { url });
      continue;
    }
    if (remainingMs() < RESEARCH_TREE_TIMING.MIN_READ_TURN_MS) return branchYield(i.def.stepId, st.modelCalls + 1);
    const r0 = await openReader();
    if (!r0) {
      await setChecks(its.map((it) => unverifiable(it, VERIFY_TEXT_ZH.readerUnavailable)), { url });
      continue;
    }
    // 先写后发：崩在读页途中，续跑时这一页算读过一次、不再读
    await i.record("verify_read_sent", { url });
    st.verifyUrlsSent.add(url);
    st.reads += 1;
    const r: PageReadResult = await i.ext.readPage(url, r0);
    const finalUrl = r.finalUrl ? normalizeReadableUrl(r.finalUrl) ?? r.finalUrl : url;
    let cs: RereadCheck[];
    if (r.outcome === "ok" && r.text) {
      cs = siteHostOf(finalUrl) !== siteHostOf(url) ? its.map((it) => unverifiable(it, VERIFY_TEXT_ZH.crossSite)) : its.map((it) => checkRereadText(it, r.text));
    } else {
      cs = its.map((it) => unverifiable(it, `重读没有读到正文：${r.messageZh.slice(0, 120)}`));
    }
    await setChecks(cs, { url, outcome: r.outcome, reason: r.reason, attempts: r.attempts, fromCache: r.fromCache, chars: r.text.length });
  }

  // ③ 联邦数据记录按合同编号重查
  const queryCap = Math.max(0, Math.min(RESEARCH_TREE_LIMITS.VERIFY_OPEN_DATA_QUERIES, i.limits.searches));
  const itemsByRef = new Map<string, VerifyItem[]>();
  const refs: string[] = [];
  for (const it of items) {
    if (it.source !== "open_data" || checks.has(it.recordId)) continue;
    const ref = (it.referenceNumber ?? "").trim();
    if (!ref) {
      await setChecks([unverifiable(it, VERIFY_TEXT_ZH.noRef)], { ref: null });
      continue;
    }
    if (!itemsByRef.has(ref)) {
      itemsByRef.set(ref, []);
      refs.push(ref);
    }
    itemsByRef.get(ref)!.push(it);
  }
  for (const ref of refs) {
    const its = itemsByRef.get(ref)!;
    if (st.verifyRefsSent.has(ref)) {
      await setChecks(its.map((it) => unverifiable(it, VERIFY_TEXT_ZH.queryInterrupted)), { ref });
      continue;
    }
    const why = outboundBlockReason(ref, { internalNumbers: i.internalNumbers, maxChars: RESEARCH_TREE_LIMITS.MAX_QUERY_CHARS });
    if (why) {
      await setChecks(its.map((it) => unverifiable(it, OUTBOUND_BLOCK_ZH[why])), { ref });
      continue;
    }
    if (st.searches >= queryCap) {
      await setChecks(its.map((it) => unverifiable(it, VERIFY_TEXT_ZH.queriesUsed)), { ref });
      continue;
    }
    if (remainingMs() < RESEARCH_TREE_TIMING.OPEN_DATA_TIMEOUT_MS + RESEARCH_TREE_TIMING.CALL_MARGIN_MS) return branchYield(i.def.stepId, st.modelCalls + 1);
    await i.record("verify_query_sent", { ref });
    st.verifyRefsSent.add(ref);
    st.searches += 1;
    const q = await queryOpenData(i, ref, remainingMs());
    const cs = q.ok ? its.map((it) => checkOpenDataRows(it, q.rows)) : its.map((it) => unverifiable(it, `重查联邦合同公开数据没查成：${String(q.note ?? "查询失败").slice(0, 80)}`));
    await setChecks(cs, { ref, ok: q.ok, rows: q.rows.length });
  }

  // ④ 一次模型请求（只能往下调）
  const all: RereadCheck[] = items.map((it) => {
    const c = checks.get(it.recordId);
    if (!c) return unverifiable(it, "没有核对到这一条");
    // 重读通过、却没有一项可交给 AI 核对的：不算核实
    return c.outcome === "ok" && c.windows.length === 0 ? unverifiable(it, VERIFY_TEXT_ZH.nothingToCheck) : c;
  });
  const entries = verifyPromptEntries(items, all);
  let verdicts: Map<string, ModelVerdict> | null = null;
  let modelNoteZh: string | null = null;
  let verifier: VerifyHandoffV1["verifier"] = st.verifyModel
    ? { ...st.verifyModel, noteZh: st.verifyModel.switched ? null : "未能换模型" }
    : null;
  if (entries.length > 0) {
    const cap = Math.min(RESEARCH_TREE_LIMITS.VERIFY_MODEL_REQUESTS_PER_TREE, i.limits.modelCalls);
    if (st.verifyVerdicts) {
      verdicts = new Map(Object.entries(st.verifyVerdicts).filter((e): e is [string, ModelVerdict] => ["supports", "not_supported", "unclear"].includes(e[1])));
    } else if (cap < 1) {
      modelNoteZh = VERIFY_TEXT_ZH.modelCapZero;
    } else if (st.modelCalls >= cap) {
      modelNoteZh = VERIFY_TEXT_ZH.modelUsed;
    } else {
      if (remainingMs() < VERIFY_MIN_CALL_MS) return branchYield(i.def.stepId, st.modelCalls + 1);
      const finderModels = upstream.flatMap((h) => h?.usage.models ?? []);
      const { invoker, choice } = i.ext.verifierInvokerFor({
        orgId: i.ctx.orgId,
        userId: i.initiatedByUserId,
        finderModels,
        promptVersion: RESEARCH_VERIFY_PROMPT_VERSION,
      });
      await i.record("model_call", { turn: 1, entries: entries.length, model: choice.model });
      st.modelCalls += 1;
      const res = await callStructured(
        invoker,
        {
          promptName: RESEARCH_VERIFY_PROMPT_NAME,
          promptVersion: RESEARCH_VERIFY_PROMPT_VERSION,
          systemPrompt: buildVerifySystemPrompt(),
          userPrompt: buildVerifyUserPrompt(entries),
          maxTokens: RESEARCH_TREE_TIMING.MODEL_MAX_TOKENS,
          timeoutMs: RESEARCH_TREE_TIMING.MODEL_TIMEOUT_MS,
          tenderStage: "triage",
          deadlineAt: Math.max(i.ext.now() + 1_000, i.sliceDeadline - RESEARCH_TREE_TIMING.CALL_MARGIN_MS),
        },
        VerifyDecisionSchema,
        { maxAttempts: 2 },
      );
      const used = modelOfLogs(res.logs);
      if (used && !st.models.includes(used)) st.models.push(used);
      // 换没换成看实际用的模型：用的不是查找用过的才算换成
      const switched = used !== null && !finderModels.includes(used) && choice.switched;
      verifier = { model: used ?? choice.model, switched, noteZh: switched ? null : choice.noteZh ?? VERIFY_TEXT_ZH.notSwitched };
      if (!res.ok) {
        await i.record("decision", { turn: 1, ok: false, errorCode: res.errorCode, verifier: { model: verifier.model, switched } });
        modelNoteZh = VERIFY_TEXT_ZH.modelFailed;
      } else {
        verdicts = verdictsByRecord(entries, res.value);
        await i.record("decision", {
          turn: 1,
          ok: true,
          verdicts: Object.fromEntries(verdicts),
          ...(used ? { model: used } : {}),
          verifier: { model: verifier.model, switched },
        });
      }
    }
  }

  // 没有请求模型（次数为 0、请求过没结论、请求失败）：重读通过的各项一律未能核对，原因写这一句
  const okBefore = new Set(all.filter((c) => c.outcome === "ok").map((c) => c.recordId));
  const adjusted = applyModelVerdicts(all, verdicts).map((c) =>
    c.outcome === "unverifiable" && modelNoteZh && okBefore.has(c.recordId) ? { ...c, reasonZh: modelNoteZh } : c,
  );
  const final = finalVerdicts(items, adjusted, new Set());
  const verifiedCount = final.filter((v) => v.status === "verified").length;
  const verify: VerifyHandoffV1 = {
    version: RESEARCH_VERIFY_VERSION,
    items: items.map((it) => ({ ...it, values: { ...it.values }, basis: [...it.basis] })),
    checks: adjusted.map((c) => ({ recordId: c.recordId, outcome: c.outcome, missing: [...c.missing], reasonZh: c.reasonZh })),
    verdicts: final.map((v) => ({ recordId: v.recordId, status: v.status, statusZh: v.statusZh, reasonsZh: [...v.reasonsZh], contradicts: [...v.contradicts] })),
    verifier,
    verifiedCount,
    total: items.length,
  };
  const reasonZh = summaryOf(final, items.length);
  return finish(verifiedCount > 0 ? "found" : "none", verify, verifiedCount > 0 ? [] : [{ reason: "none", messageZh: "没有已核实的记录" }], reasonZh);
}

function emptyVerify(): VerifyHandoffV1 {
  return { version: RESEARCH_VERIFY_VERSION, items: [], checks: [], verdicts: [], verifier: null, verifiedCount: 0, total: 0 };
}

/** 理由句：核对了几条，各状态几条（只列有的） */
function summaryOf(final: ReadonlyArray<{ statusZh: string }>, total: number): string {
  const counts = new Map<string, number>();
  for (const v of final) counts.set(v.statusZh, (counts.get(v.statusZh) ?? 0) + 1);
  return `核对 ${total} 条：${[...counts].map(([k, n]) => `${k} ${n} 条`).join("、")}`;
}

/** 联邦数据重查一次：最多等到「数据接口超时」与「剩余时间 − 余量」中较早的那个；出错或超时都当作没查成 */
async function queryOpenData(i: VerifyRunInput, ref: string, remaining: number): Promise<{ ok: boolean; rows: OpenDataCheckRow[]; note: string | null }> {
  const timeoutMs = Math.max(1_000, Math.min(RESEARCH_TREE_TIMING.OPEN_DATA_TIMEOUT_MS, remaining - RESEARCH_TREE_TIMING.CALL_MARGIN_MS));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([
      i.ext.openData(ref, i.ext.env, { timeoutMs }),
      new Promise<{ ok: false; rows: []; note: string }>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, rows: [], note: "查询超时" }), timeoutMs);
      }),
    ]);
    return {
      ok: r.ok,
      note: r.note,
      rows: r.rows.map((x) => ({ vendorName: x.vendorName, contractValue: x.contractValue, referenceNumber: x.referenceNumber, contractDate: x.contractDate })),
    };
  } catch {
    return { ok: false, rows: [], note: "查询出错" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
