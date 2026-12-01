/**
 * FIX-22 中文补翻：自动补翻与「翻译成中文」兜底按钮共用的同一个函数（design D14、D15、D17、D18）。
 *
 * 一次补翻 = 开始（锁这次分析的记录行、重读摘要，核对仍是该项目最新的一条，判「有没有补翻在进行」与自动次数，只记开始时间、方式与自动次数）
 *          → 取要求、事实与关键事实：先筛出仍是英文的，再取前 400 条（第 400 条以后的英文也轮得到）
 *          → 调既有的中文化服务 translateAnalysisZh
 *            （同一提示词 tender-requirement-translate v1、50 条一批、一次最多 400 条；预算 = min(100 秒, 请求开始 + 105 秒 − 现在)）
 *          → 写回：要求与事实先按行条件更新（译文还等于翻译前读到的那一句才写，不锁分析记录行）；
 *            再锁行重读摘要，只改自己的键（被译的关键事实槽、补翻记录、手动的频控戳）——持锁只覆盖这一次摘要写回。
 * 不建表、不加定时任务、不扫别的分析、不记谁在做、不续期；函数中途被停掉没有任何东西接手，下次有人打开页面时按次数重新判定（G9：不算租约）。
 * 自动补翻只由矩阵读接口经 scheduleZhBackfillAfterResponse 交给「响应发出后执行」（生产是 Next.js 的 after()）。
 */

import { after } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { LlmInvoker } from "@/lib/tender-understanding/llm";
import { needsChineseTranslation } from "./requirement-lang";
import { TRANSLATE_MAX_ITEMS, translateAnalysisZh, type AnalysisTranslateOutcome } from "./requirement-translate";
import {
  decideZhBackfillStart,
  errorLogSummary,
  isRunCompleted,
  zhBackfillBudgetMs,
  zhBackfillOf,
  type ZhBackfillKind,
  type ZhBackfillRecord,
} from "./requirement-matrix";

/** 手动补翻的 60 秒频控戳（与改动前同一个键） */
export const ZH_MANUAL_RATE_KEY = "bidFitTranslateAt";

/* ── 测试注入口：「响应发出后执行」与模型调用。只在 NODE_ENV=test 下读取；非测试环境设置时抛错 ── */
type ZhBackfillDeps = {
  schedule?: ((task: () => Promise<unknown>) => void) | null;
  invoker?: LlmInvoker | null;
};
const DEPS_KEY = Symbol.for("qingyan.tenderZhBackfill.deps");
function depsForTests(): ZhBackfillDeps {
  if (process.env.NODE_ENV !== "test") return {};
  const d = (globalThis as Record<symbol, unknown>)[DEPS_KEY];
  return d && typeof d === "object" ? (d as ZhBackfillDeps) : {};
}
export function setZhBackfillDepsForTests(deps: ZhBackfillDeps | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setZhBackfillDepsForTests 仅允许在 NODE_ENV=test 下调用");
  }
  (globalThis as Record<symbol, unknown>)[DEPS_KEY] = deps ?? undefined;
}

/**
 * 把补翻交给「响应发出后执行」：生产用 after()（受路由 maxDuration 约束；在请求作用域外调用会抛错，调用方按没有补翻处理）。
 */
export function scheduleZhBackfillAfterResponse(task: () => Promise<unknown>): void {
  const override = depsForTests().schedule;
  if (override) {
    override(task);
    return;
  }
  after(() =>
    task().then(
      () => undefined,
      (e: unknown) => {
        // 只记错误名、code 与第一条非空行（Prisma 的错误首行常是空串），不记整段原文
        console.warn("[zh-backfill] 自动补翻出错（不影响页面）：", errorLogSummary(e));
      },
    ),
  );
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const toJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
type CriticalFacts = Record<string, { status?: string; text?: string | null }>;

export type ZhBackfillResult =
  | { started: false; reason: "not_found" | "not_latest" | "not_completed" | "no_attempts" | "no_english" }
  /** 进行中的那一次是自动还是手动开始的（手动补翻接口据此选文案） */
  | { started: false; reason: "in_progress"; startedKind: ZhBackfillKind | null }
  | { started: true; attempt: number; outcome: AnalysisTranslateOutcome };

async function stillHasEnglish(tx: Prisma.TransactionClient, runId: string, sj: Record<string, unknown>): Promise<boolean> {
  const reqs = await tx.tenderExtractedRequirement.findMany({ where: { analysisRunId: runId }, select: { chineseTranslation: true } });
  if (reqs.some((r) => needsChineseTranslation(r.chineseTranslation))) return true;
  const facts = await tx.tenderAnalysisFact.findMany({ where: { runId }, select: { contentZh: true } });
  if (facts.some((f) => needsChineseTranslation(f.contentZh ?? ""))) return true;
  const cf = asRecord(sj.criticalFacts) as CriticalFacts;
  return Object.values(cf).some((s) => !!s && s.status === "KNOWN" && typeof s.text === "string" && needsChineseTranslation(s.text));
}

export async function runZhBackfill(input: { runId: string; kind: ZhBackfillKind; requestStartedAt: number }): Promise<ZhBackfillResult> {
  const { runId, kind } = input;

  // 1. 开始（design D15）：短事务，锁这次分析的记录行、重读摘要，只写开始时间、方式与自动次数
  const start = await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string; status: string; summaryJson: unknown; projectId: string; orgId: string }>>`
      SELECT "id", "status", "summaryJson", "projectId", "orgId" FROM "TenderAnalysisRun" WHERE "id" = ${runId} FOR UPDATE
    `;
    const run = locked[0];
    if (!run) return { ok: false as const, reason: "not_found" as const };
    // 交出之后项目可能新建了分析：在锁里再核对一次仍是该项目最新的一条（写法与矩阵写入相同）；不是就不开始、不占次数
    const latest = await tx.tenderAnalysisRun.findFirst({ where: { projectId: run.projectId, orgId: run.orgId }, orderBy: { createdAt: "desc" }, select: { id: true } });
    if (latest?.id !== run.id) return { ok: false as const, reason: "not_latest" as const };
    if (!isRunCompleted(run.status)) return { ok: false as const, reason: "not_completed" as const };
    const sj = asRecord(run.summaryJson);
    const rec = zhBackfillOf(sj);
    const decision = decideZhBackfillStart(rec, kind, Date.now());
    if (!decision.ok) {
      return decision.reason === "in_progress"
        ? { ok: false as const, reason: "in_progress" as const, startedKind: rec.startedKind }
        : { ok: false as const, reason: decision.reason };
    }
    // 自动的还要「还有英文」：两个读请求先后交出的两件事里，后一件看到前一件已经译完就不再开始、不占次数
    if (kind === "auto" && !(await stillHasEnglish(tx, run.id, sj))) return { ok: false as const, reason: "no_english" as const };
    await tx.tenderAnalysisRun.update({ where: { id: run.id }, data: { summaryJson: toJson({ ...sj, zhBackfill: decision.next }) } });
    return { ok: true as const, attempt: decision.attempt, criticalFacts: JSON.parse(JSON.stringify(sj.criticalFacts ?? null)) as CriticalFacts | null };
  });
  if (!start.ok) return start.reason === "in_progress" ? { started: false, reason: "in_progress", startedKind: start.startedKind } : { started: false, reason: start.reason };

  // 2. 取目标、翻译（同一个中文化服务；落库前的那一次中文化与服务本身都不改）。
  //    先取全部行、筛出仍是英文的，再取前 400 条：只在前 400 行里挑英文的话，第 400 条以后的英文永远轮不到（兜底按钮会一直留着）
  const reqRows = (
    await db.tenderExtractedRequirement.findMany({
      where: { analysisRunId: runId },
      orderBy: [{ mandatory: "desc" }, { requirementCode: "asc" }],
      select: { id: true, chineseTranslation: true },
    })
  )
    .filter((r) => needsChineseTranslation(r.chineseTranslation))
    .slice(0, TRANSLATE_MAX_ITEMS);
  const factRows = (
    await db.tenderAnalysisFact.findMany({
      where: { runId },
      orderBy: { createdAt: "asc" },
      select: { id: true, contentZh: true },
    })
  )
    .filter((f) => needsChineseTranslation(f.contentZh ?? ""))
    .slice(0, TRANSLATE_MAX_ITEMS);
  const reqTargets = reqRows.map((r) => ({ id: r.id, chineseTranslation: r.chineseTranslation }));
  const factTargets = factRows.map((f) => ({ id: f.id, contentZh: f.contentZh ?? "" }));
  const before = {
    req: new Map(reqTargets.map((r) => [r.id, r.chineseTranslation])),
    fact: new Map(factTargets.map((f) => [f.id, f.contentZh])),
    cf: new Map(Object.entries(start.criticalFacts ?? {}).map(([k, v]) => [k, v?.text ?? null] as const)),
  };
  const criticalFacts = start.criticalFacts;
  const invoker = depsForTests().invoker ?? undefined;
  const outcome = await translateAnalysisZh(
    { requirements: reqTargets, facts: factTargets, criticalFacts },
    { timeoutMs: zhBackfillBudgetMs(input.requestStartedAt, Date.now()), invoker },
  );

  // 3. 写回（design D17）
  // 3a. 要求与事实按行条件更新（译文还等于翻译前读到的那一句才写）：条件本身防覆盖，不锁分析记录行、不包一个长事务，
  //     这样矩阵的标注写入（默认 5 秒的事务）不会因为等补翻写回的锁而失败
  const reqUpdates = reqTargets.filter((r) => before.req.get(r.id) !== r.chineseTranslation);
  const factUpdates = factTargets.filter((f) => before.fact.get(f.id) !== f.contentZh);
  for (const u of reqUpdates) {
    await db.tenderExtractedRequirement.updateMany({
      where: { id: u.id, analysisRunId: runId, chineseTranslation: before.req.get(u.id) },
      data: { chineseTranslation: u.chineseTranslation },
    });
  }
  for (const u of factUpdates) {
    await db.tenderAnalysisFact.updateMany({
      where: { id: u.id, runId, contentZh: before.fact.get(u.id) },
      data: { contentZh: u.contentZh },
    });
  }
  // 3b. 摘要写回：锁行重读，只改自己的键；持锁只覆盖这一句
  await db.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<Array<{ summaryJson: unknown }>>`
        SELECT "summaryJson" FROM "TenderAnalysisRun" WHERE "id" = ${runId} FOR UPDATE
      `;
      const sj = asRecord(locked[0]?.summaryJson);
      const at = new Date().toISOString();
      const rec = zhBackfillOf(sj);
      const nextRec: ZhBackfillRecord = {
        ...rec,
        last: { at, kind, translated: outcome.translated, failed: outcome.failed },
        autoLastTranslated: kind === "auto" ? outcome.translated : rec.autoLastTranslated,
      };
      const patch: Record<string, unknown> = { ...sj, zhBackfill: nextRec };
      if (kind === "manual") patch[ZH_MANUAL_RATE_KEY] = at;
      if (criticalFacts) {
        const current = asRecord(sj.criticalFacts);
        const nextCf: Record<string, unknown> = { ...current };
        let changed = false;
        for (const [slot, v] of Object.entries(criticalFacts)) {
          const was = before.cf.get(slot) ?? null;
          const translated = v?.text ?? null;
          if (typeof was !== "string" || typeof translated !== "string" || was === translated) continue;
          const curSlot = asRecord(current[slot]);
          if (curSlot.text !== was) continue; // 别人改过这个槽：不盖
          nextCf[slot] = { ...curSlot, text: translated };
          changed = true;
        }
        if (changed) patch.criticalFacts = nextCf;
      }
      await tx.tenderAnalysisRun.update({ where: { id: runId }, data: { summaryJson: toJson(patch) } });
    },
    // 只有一次读、一次写：与矩阵写入同样的 5 秒上限（design D18 的 15 秒留给 3a 与这一步）
    { maxWait: 5_000, timeout: 5_000 },
  );

  return { started: true, attempt: start.attempt, outcome };
}
