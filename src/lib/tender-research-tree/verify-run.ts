/**
 * 核对员（第 7 步 research_verify，TREE-4）：按八条规则核对五支交回的授标记录。
 *
 * 1. 核对项只取值与网址（规则 ①，verifyItemsFrom，最多 30 条）；没有记录 → 「没有要核对的」，不读页、不请求模型。
 * 2. 网页记录：不同网址按记录先后去重，另开分支键 research_verify 重读（只放行这些网址；每棵树最多 12 次；各支被挡过的
 *    站不再读）；每读一页当场逐字核对（代码判，规则 ②），只存结果与找到处前后 ≤200 字的原文，不存正文。读页撞到这一片
 *    的截止 → 先让出，下一片再读（不算读过）。
 * 3. 联邦数据记录：按合同编号重查（最多 5 次，先过外发闸、先记游标），由代码按结构化字段比对完，不交给模型。
 * 4. 重读通过的网页记录一次交给模型（每棵树一次，换一个查找没用过的模型，规则 ⑦）；答案只能往下调。剩余时间不够就
 *    先让出；请求过、没有结论 → 不再请求，重读通过的网页记录记「未能核对」。
 * 5. 来源、公司名、口径、矛盾（规则 ③–⑥）由代码判，交一张带 research-verify/v1 的交接单。人工剔除（规则 ⑧）不在这里：
 *    读取时按审计行重算（exclusions.ts、view.ts）。
 *
 * 游标行数超过上限（续跑恢复可能不全）→ 不再发任何请求，全部记「未能核对」。任何问题都交单、正常完成步骤；租约丢了
 * 原样抛出。设计见 openspec/changes/research-cross-verify/design.md。
 *
 * TREE-6：人工补页的记录（来源 manual）不重读网址，在那一页补页的正文里用同一套规则逐字回查（不占读页、不发请求）；补页
 * 撤回了或正文读不出来 → 未能核对。对得上的与网页记录一样交给模型那一次请求（原文段取自补页正文，放在它自己的不可信块里）。
 */

import type { AdapterContext, AdapterResult } from "@/lib/agent-runtime-v2/adapters";
import { LostLeaseError } from "@/lib/agent-runtime/lease";
import { callStructured } from "@/lib/tender-understanding/llm";
import { normalizeReadableUrl, type PageReadResult, type ResearchReadContext } from "@/lib/web-reader";
import type { BranchCursorState, CursorKind, VerifyCheckRow } from "./cursor";
import type { IntakeTextResult, ResearchExternalDeps } from "./deps";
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
  MANUAL_VERIFY_ZH,
  applyModelVerdicts,
  checkManualText,
  checkOpenDataRows,
  checkRereadText,
  finalVerdicts,
  unverifiable,
  verifyItemsFrom,
  verifySummaryZh,
  type CheckField,
  type ModelAnswer,
  type OpenDataCheckRow,
  type RereadCheck,
  type VerifyItem,
} from "./verify";
import {
  RESEARCH_VERIFY_PROMPT_NAME,
  RESEARCH_VERIFY_PROMPT_VERSION_MANUAL,
  VERIFY_MODEL_MAX_TOKENS,
  VerifyDecisionSchema,
  buildVerifySystemPrompt,
  buildVerifyUserPrompt,
  verdictsByRecord,
  verifyPromptEntries,
  verifyPromptVersionOf,
} from "./verify-prompt";

export type VerifyRunInput = {
  ctx: AdapterContext;
  def: BranchDef;
  ext: ResearchExternalDeps;
  initiatedByUserId: string;
  limits: BranchLimits;
  state: BranchCursorState;
  internalNumbers: string[];
  /** 这棵树的游标行数超过了读取上限（续跑恢复可能不全）：不再发任何请求 */
  historyOverflow: boolean;
  /** 先写后发：经租约防栅栏记一条游标（写不进去抛错；租约丢了原样抛出） */
  record: (kind: CursorKind, data: Record<string, unknown>) => Promise<void>;
  sliceDeadline: number;
  /** 重查树（TREE-5）：本树新查的支排在前面（核对的读页次数先给新记录） */
  preferBranches?: readonly string[];
  /** 重查树：上一次被挡过的站（不再读） */
  inheritedBlockedSites?: readonly string[];
  /** 人工补页（TREE-6）：按补页号读正文（本项目的）；没给 → 补页的记录都记「未能核对」 */
  loadIntakeTexts?: (intakeIds: ReadonlyArray<string>) => Promise<Map<string, IntakeTextResult>>;
};

/** 核对的一次模型请求至少要留这么多时间（模型超时 + 余量）：不够就先让出 */
export const VERIFY_MIN_CALL_MS = RESEARCH_TREE_TIMING.MODEL_TIMEOUT_MS + RESEARCH_TREE_TIMING.CALL_MARGIN_MS;

export const VERIFY_TEXT_ZH = Object.freeze({
  noRecords: "各支没有交回授标记录，没有要核对的",
  readsUsed: "核对的读页次数用完，没有重读",
  readInterrupted: "重读时中断，这一页不再读",
  readerUnavailable: "读网页现在不可用，没有重读",
  siteBlocked: "这个站在调研里被挡过，没有重读",
  queriesUsed: "核对的重查次数用完，没有重查",
  queryInterrupted: "重查时中断，这个合同编号不再查",
  queryFailed: "重查联邦合同公开数据没查成（数据源出错或超时）",
  queryOff: "联邦合同公开数据没有开通，没有重查",
  noRef: "这条联邦数据记录没有合同编号，没法按编号重查",
  modelCapZero: "本组织把 AI 请求次数调到了 0，没有做 AI 核对",
  modelUsed: "核对的 AI 请求已经发过一次、没有拿到结论，不再请求",
  modelFailed: "核对的 AI 请求没有交回可用的结论",
  notSentToModel: "没有交给 AI 核对",
  historyOverflow: "这棵树的调研记录太多，核对没有再读页、重查或请求 AI",
  notSwitched: "未能换模型：实际用的模型与查找用过的相同",
  modelNotUsed: "核对的 AI 请求没有成功，没有用上换过的模型",
});

function siteHostOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
  } catch {
    return "";
  }
}

/** 主机是被挡过的站（或其子域） */
function hostBlocked(url: string, blocked: ReadonlyMap<string, string>): boolean {
  const h = siteHostOf(url);
  if (!h) return false;
  for (const site of blocked.keys()) {
    const s = site.toLowerCase().replace(/^www\./, "");
    if (h === s || h.endsWith(`.${s}`)) return true;
  }
  return false;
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

/** 游标里记下的模型答案 → ModelAnswer（形状不对的不要） */
function answersFromCursor(raw: Record<string, unknown>): Map<string, ModelAnswer> {
  const out = new Map<string, ModelAnswer>();
  for (const [id, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object") continue;
    const verdict = (v as Record<string, unknown>).verdict;
    const fields = (v as Record<string, unknown>).fields;
    if (verdict !== "supports" && verdict !== "not_supported" && verdict !== "unclear") continue;
    out.set(id, {
      verdict,
      fields: Array.isArray(fields) ? fields.filter((f): f is CheckField => f === "winner" || f === "amount" || f === "quantity") : [],
    });
  }
  return out;
}

export async function runVerifyStep(i: VerifyRunInput): Promise<AdapterResult> {
  const st = i.state;
  if (st.finished) return branchDone(st.finished);
  const started = i.ext.now();
  const prefer = new Set(i.preferBranches ?? []);
  const order = [...BRANCH_STEP_IDS.filter((k) => prefer.has(k)), ...BRANCH_STEP_IDS.filter((k) => !prefer.has(k))];
  const upstream = order.map((k) => handoffFromOutput(i.ctx.priorEvidence?.[k]));
  const items = verifyItemsFrom(upstream);
  const checks = st.verifyChecks;
  // 各支被挡过的站 + 核对员自己被挡过的站：都不再读（宁可少认）
  const blocked = new Map<string, string>(st.verifyBlockedSites);
  for (const h of upstream) for (const b of h?.blockedSites ?? []) if (b?.site && !blocked.has(b.site)) blocked.set(b.site, b.messageZh ?? "被挡");
  for (const site of i.inheritedBlockedSites ?? []) if (!blocked.has(site)) blocked.set(site, "上一次被挡过");

  const remainingMs = () => i.sliceDeadline - i.ext.now();
  const usage = () => ({
    searches: st.searches,
    reads: st.reads,
    modelCalls: st.modelCalls,
    blockedSites: st.verifyBlockedSites.size,
    elapsedMs: Math.max(0, i.ext.now() - (st.firstAt ?? started)),
    models: [...st.models],
  });

  const finish = async (status: BranchStatus, verify: VerifyHandoffV1, notFound: NotFoundEntry[], reasonZh: string | null): Promise<AdapterResult> => {
    const h: ResearchHandoffV1 = {
      version: RESEARCH_HANDOFF_VERSION,
      branchKey: i.def.stepId,
      kind: i.def.kind,
      labelZh: i.def.labelZh,
      status,
      statusZh: statusLineZh(status, verify.verifiedCount, i.def.kind),
      reasonZh,
      found: [],
      records: [],
      verify,
      notFound,
      suggestedBranches: [],
      usage: usage(),
      blockedSites: [...st.verifyBlockedSites].slice(0, 24).map(([site, messageZh]) => ({ site, messageZh })),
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

  const setChecks = async (cs: RereadCheck[], data: Record<string, unknown>) => {
    for (const c of cs) checks.set(c.recordId, toRow(c));
    await i.record("verify_result", { ...data, checks: cs.map(toRow) });
  };

  // 游标太多、恢复可能不全：不再发任何请求（免得重复读页、重查或请求模型）
  if (i.historyOverflow) {
    const all = items.map((it) => checks.get(it.recordId) ?? unverifiable(it, VERIFY_TEXT_ZH.historyOverflow));
    const adjusted = all.map((c) => (c.outcome === "ok" ? { ...c, outcome: "unverifiable" as const, reasonZh: VERIFY_TEXT_ZH.historyOverflow, windows: [] } : c));
    return finishWith(adjusted, st.verifyModel ? { ...st.verifyModel } : null);
  }

  // ② 人工补页的记录（TREE-6）：不重读网址，在补页的正文里逐字回查（不占读页、不发请求）
  const manualPending = items.filter((it) => it.source === "manual" && !checks.has(it.recordId));
  if (manualPending.length > 0) {
    const ids = [...new Set(manualPending.map((it) => it.intake?.intakeId).filter((x): x is string => Boolean(x)))];
    let texts: Map<string, IntakeTextResult> | null = null;
    try {
      texts = ids.length && i.loadIntakeTexts ? await i.loadIntakeTexts(ids) : new Map();
    } catch {
      texts = null;
    }
    const noRef = manualPending.filter((it) => !it.intake?.intakeId);
    if (noRef.length) await setChecks(noRef.map((it) => unverifiable(it, MANUAL_VERIFY_ZH.noIntake)), { intakeId: null });
    for (const id of ids) {
      const its = manualPending.filter((it) => it.intake?.intakeId === id);
      const t = texts?.get(id);
      const cs =
        t?.status === "ok"
          ? its.map((it) => checkManualText(it, t.text))
          : its.map((it) => unverifiable(it, t?.status === "withdrawn" ? MANUAL_VERIFY_ZH.withdrawn : MANUAL_VERIFY_ZH.unreadable));
      // 游标里只记结果与 ≤200 字的原文段（不记补页正文）
      await setChecks(cs, { intakeId: id });
    }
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
        blockedSites: [...blocked.keys()],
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
    if (hostBlocked(url, blocked)) {
      await setChecks(its.map((it) => unverifiable(it, `${VERIFY_TEXT_ZH.siteBlocked}（${siteHostOf(url)}）`)), { url });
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
    if (r.outcome === "unreachable" && r.reason === "deadline") {
      // 这一片的时间到了没读成：不算读过，下一片再读
      await i.record("verify_result", { url, deadline: true, attempts: r.attempts });
      st.verifyUrlsSent.delete(url);
      if (!(r.attempts > 0)) st.reads = Math.max(0, st.reads - 1);
      return branchYield(i.def.stepId, st.modelCalls + 1);
    }
    const finalUrl = r.finalUrl ? normalizeReadableUrl(r.finalUrl) ?? r.finalUrl : url;
    const blockedSite = r.blocked?.site ?? null;
    if (blockedSite && !st.verifyBlockedSites.has(blockedSite)) {
      st.verifyBlockedSites.set(blockedSite, r.messageZh.slice(0, 200));
      blocked.set(blockedSite, r.messageZh.slice(0, 200));
    }
    let cs: RereadCheck[];
    if (r.outcome === "ok" && r.text) {
      const toHost = siteHostOf(finalUrl);
      cs =
        toHost !== siteHostOf(url)
          ? its.map((it) => unverifiable(it, `重读时跳到了别的站（${toHost || "另一个网址"}），读到的不算这个网址的内容`))
          : its.map((it) => checkRereadText(it, r.text));
    } else {
      cs = its.map((it) => unverifiable(it, `重读没有读到正文：${r.messageZh.slice(0, 120)}`));
    }
    await setChecks(cs, {
      url,
      outcome: r.outcome,
      reason: r.reason,
      attempts: r.attempts,
      fromCache: r.fromCache,
      chars: r.text.length,
      ...(blockedSite ? { blockedSite, messageZh: r.messageZh.slice(0, 200) } : {}),
    });
  }

  // ③ 联邦数据记录按合同编号重查（代码比对完，不交给模型）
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
    const failZh = /未启用|未开启|没有开通|disabled/i.test(String(q.note ?? "")) ? VERIFY_TEXT_ZH.queryOff : VERIFY_TEXT_ZH.queryFailed;
    const cs = q.ok ? its.map((it) => checkOpenDataRows(it, q.rows)) : its.map((it) => unverifiable(it, failZh));
    await setChecks(cs, { ref, ok: q.ok, rows: q.rows.length });
  }

  // ④ 一次模型请求（只交重读通过的网页记录；只能往下调）
  const all: RereadCheck[] = items.map((it) => checks.get(it.recordId) ?? unverifiable(it, "没有核对到这一条"));
  const { entries, notSent } = verifyPromptEntries(items, all);
  const sentToModel = new Set(entries.map((e) => e.recordId));
  let verdicts: Map<string, ModelAnswer> | null = null;
  let modelNoteZh: string | null = null;
  let verifier: VerifyHandoffV1["verifier"] = st.verifyModel ? { ...st.verifyModel } : null;
  if (entries.length > 0) {
    const cap = Math.min(RESEARCH_TREE_LIMITS.VERIFY_MODEL_REQUESTS_PER_TREE, i.limits.modelCalls);
    if (st.verifyVerdicts) {
      verdicts = answersFromCursor(st.verifyVerdicts);
    } else if (cap < 1) {
      modelNoteZh = VERIFY_TEXT_ZH.modelCapZero;
    } else if (st.modelCalls >= cap) {
      modelNoteZh = VERIFY_TEXT_ZH.modelUsed;
    } else {
      if (remainingMs() < VERIFY_MIN_CALL_MS) return branchYield(i.def.stepId, st.modelCalls + 1);
      const finderModels = upstream.flatMap((h) => h?.usage.models ?? []);
      // 有人工补页的项才用 v3（系统提示多一句、项头注明）；没有的与 TREE-4 一字不差（v2）
      const promptVersion = verifyPromptVersionOf(entries);
      const { invoker, choice } = i.ext.verifierInvokerFor({
        orgId: i.ctx.orgId,
        userId: i.initiatedByUserId,
        finderModels,
        promptVersion,
      });
      await i.record("model_call", { turn: 1, entries: entries.length, model: choice.model });
      st.modelCalls += 1;
      const res = await callStructured(
        invoker,
        {
          promptName: RESEARCH_VERIFY_PROMPT_NAME,
          promptVersion,
          systemPrompt: buildVerifySystemPrompt({ manual: promptVersion === RESEARCH_VERIFY_PROMPT_VERSION_MANUAL }),
          userPrompt: buildVerifyUserPrompt(entries),
          maxTokens: VERIFY_MODEL_MAX_TOKENS,
          timeoutMs: RESEARCH_TREE_TIMING.MODEL_TIMEOUT_MS,
          tenderStage: "triage",
          deadlineAt: Math.max(i.ext.now() + 1_000, i.sliceDeadline - RESEARCH_TREE_TIMING.CALL_MARGIN_MS),
        },
        VerifyDecisionSchema,
        { maxAttempts: 2 },
      );
      // 实际用的模型只认请求成功的那一次（失败时日志里的「unknown」不算）
      const used = res.ok ? modelOfLogs(res.logs) : null;
      const realUsed = used && used !== "unknown" ? used : null;
      if (realUsed && !st.models.includes(realUsed)) st.models.push(realUsed);
      // 换没换成看实际用的模型：请求成功、用的不是查找用过的才算换成
      const switched = realUsed !== null && !finderModels.includes(realUsed) && choice.switched;
      verifier = {
        model: realUsed ?? choice.model,
        switched,
        noteZh: switched ? null : !res.ok ? VERIFY_TEXT_ZH.modelNotUsed : choice.noteZh ?? VERIFY_TEXT_ZH.notSwitched,
      };
      if (!res.ok) {
        await i.record("decision", { turn: 1, ok: false, errorCode: res.errorCode, attempts: res.logs.length, verifier });
        modelNoteZh = VERIFY_TEXT_ZH.modelFailed;
      } else {
        verdicts = verdictsByRecord(entries, res.value);
        await i.record("decision", {
          turn: 1,
          ok: true,
          attempts: res.logs.length,
          verdicts: Object.fromEntries(verdicts),
          ...(realUsed ? { model: realUsed } : {}),
          verifier,
        });
      }
    }
  }

  // 重读通过、却没交给模型的网页记录与人工补页的记录：未能核对（写明为什么没交）
  const itemById = new Map(items.map((it) => [it.recordId, it]));
  const gated = all.map((c) => {
    const it = itemById.get(c.recordId)!;
    if (c.outcome !== "ok" || it.source === "open_data" || sentToModel.has(c.recordId)) return c;
    return unverifiable(it, notSent.get(c.recordId) ?? VERIFY_TEXT_ZH.notSentToModel);
  });
  // 交给了模型、却没有请求成（次数为 0、请求过没结论、请求失败）：未能核对，原因写这一句
  const adjusted = applyModelVerdicts(gated, verdicts, sentToModel).map((c) =>
    c.outcome === "unverifiable" && modelNoteZh && sentToModel.has(c.recordId) ? { ...c, reasonZh: modelNoteZh } : c,
  );
  return finishWith(adjusted, verifier);

  function finishWith(adjusted: RereadCheck[], verifierOut: VerifyHandoffV1["verifier"]): Promise<AdapterResult> {
    const final = finalVerdicts(items, adjusted, new Set());
    const verifiedCount = final.filter((v) => v.status === "verified").length;
    const verify: VerifyHandoffV1 = {
      version: RESEARCH_VERIFY_VERSION,
      items: items.map((it) => ({ ...it, values: { ...it.values }, basis: [...it.basis] })),
      checks: adjusted.map((c) => ({ recordId: c.recordId, outcome: c.outcome, missing: [...c.missing], reasonZh: c.reasonZh })),
      verdicts: final.map((v) => ({ recordId: v.recordId, status: v.status, statusZh: v.statusZh, reasonsZh: [...v.reasonsZh], contradicts: [...v.contradicts] })),
      verifier: verifierOut,
      verifiedCount,
      total: items.length,
    };
    return finish(
      verifiedCount > 0 ? "found" : "none",
      verify,
      verifiedCount > 0 ? [] : [{ reason: "none", messageZh: "没有已核实的记录" }],
      verifySummaryZh(final, items.length),
    );
  }
}

function emptyVerify(): VerifyHandoffV1 {
  return { version: RESEARCH_VERIFY_VERSION, items: [], checks: [], verdicts: [], verifier: null, verifiedCount: 0, total: 0 };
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
