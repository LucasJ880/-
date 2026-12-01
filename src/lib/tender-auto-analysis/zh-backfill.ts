/**
 * FIX-22 中文补翻：自动补翻与「翻译成中文」兜底按钮共用的同一个函数（design D14、D15、D17、D18）。
 *
 * 一次补翻 = 开始（锁这次分析的记录行、重读摘要，判「有没有补翻在进行」与自动次数，只记开始时间、方式与自动次数）
 *          → 取要求、事实与关键事实（与改动前的手动补翻同一取法）→ 调既有的中文化服务 translateAnalysisZh
 *            （同一提示词 tender-requirement-translate v1、50 条一批、一次最多 400 条；预算 = min(100 秒, 请求开始 + 105 秒 − 现在)）
 *          → 写回（锁行重读，只改自己的键：被译的关键事实槽、补翻记录、手动的频控戳；要求与事实按行条件更新）。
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
        console.warn("[zh-backfill] 自动补翻出错（不影响页面）：", e instanceof Error ? e.message.split("\n")[0] : String(e));
      },
    ),
  );
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const toJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
type CriticalFacts = Record<string, { status?: string; text?: string | null }>;

export type ZhBackfillResult =
  | { started: false; reason: "not_found" | "not_completed" | "in_progress" | "no_attempts" | "no_english" }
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
    const locked = await tx.$queryRaw<Array<{ id: string; status: string; summaryJson: unknown }>>`
      SELECT "id", "status", "summaryJson" FROM "TenderAnalysisRun" WHERE "id" = ${runId} FOR UPDATE
    `;
    const run = locked[0];
    if (!run) return { ok: false as const, reason: "not_found" as const };
    if (!isRunCompleted(run.status)) return { ok: false as const, reason: "not_completed" as const };
    const sj = asRecord(run.summaryJson);
    const decision = decideZhBackfillStart(zhBackfillOf(sj), kind, Date.now());
    if (!decision.ok) return { ok: false as const, reason: decision.reason };
    // 自动的还要「还有英文」：两个读请求先后交出的两件事里，后一件看到前一件已经译完就不再开始、不占次数
    if (kind === "auto" && !(await stillHasEnglish(tx, run.id, sj))) return { ok: false as const, reason: "no_english" as const };
    await tx.tenderAnalysisRun.update({ where: { id: run.id }, data: { summaryJson: toJson({ ...sj, zhBackfill: decision.next }) } });
    return { ok: true as const, attempt: decision.attempt, criticalFacts: JSON.parse(JSON.stringify(sj.criticalFacts ?? null)) as CriticalFacts | null };
  });
  if (!start.ok) return { started: false, reason: start.reason };

  // 2. 取目标、翻译（同一个中文化服务；落库前的那一次中文化与服务本身都不改）
  const reqRows = await db.tenderExtractedRequirement.findMany({
    where: { analysisRunId: runId },
    orderBy: [{ mandatory: "desc" }, { requirementCode: "asc" }],
    take: TRANSLATE_MAX_ITEMS,
    select: { id: true, chineseTranslation: true },
  });
  const factRows = await db.tenderAnalysisFact.findMany({
    where: { runId },
    orderBy: { createdAt: "asc" },
    take: TRANSLATE_MAX_ITEMS,
    select: { id: true, contentZh: true },
  });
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

  // 3. 写回（design D17）：锁行重读，只改自己的键；要求与事实按行条件更新（译文还等于翻译前读到的那一句）
  const reqUpdates = reqTargets.filter((r) => before.req.get(r.id) !== r.chineseTranslation);
  const factUpdates = factTargets.filter((f) => before.fact.get(f.id) !== f.contentZh);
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
      for (const u of reqUpdates) {
        await tx.tenderExtractedRequirement.updateMany({
          where: { id: u.id, analysisRunId: runId, chineseTranslation: before.req.get(u.id) },
          data: { chineseTranslation: u.chineseTranslation },
        });
      }
      for (const u of factUpdates) {
        await tx.tenderAnalysisFact.updateMany({
          where: { id: u.id, runId, contentZh: before.fact.get(u.id) },
          data: { contentZh: u.contentZh },
        });
      }
    },
    // 写回的 15 秒（design D18）：最多 400 条要求、400 条事实的按行条件更新加一次摘要写回
    { maxWait: 5_000, timeout: 15_000 },
  );

  return { started: true, attempt: start.attempt, outcome };
}
