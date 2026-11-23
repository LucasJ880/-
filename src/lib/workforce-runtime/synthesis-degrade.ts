/**
 * FIX-20 — 综合汇总没做出来不扣住招标分析结果：降级判定与降级产出（纯函数）
 *
 * 招投标域、服务端确定性计划里的原生综合汇总（taskKind=synthesis ∧ 无 preferredTool）因执行失败
 * 而终止时，改为「已跳过」并写入有效交接数据，让依赖它的收尾步骤照常开工（design D1–D3）。
 *
 * 分工（多维审查 2026-11-23：冻结区执行器不承载业务策略）：
 * - 本文件只算「哪些步骤该降级、降级后的产出是什么」：不连库、不写库、不调模型；
 * - 处理器（processor.ts，AgentRunStep 的已登记写入方）在每轮驱动执行器之前调用，
 *   按返回的清单在 Run 租约 fence 下做条件更新（仍为 failed 才改）并写一条步骤完成事件；
 * - 「上游有 canonical V2 证据」的判定与第 9 步同一个函数（tender-workforce/tools 的
 *   findCanonicalV2Evidence），由处理器注入，本文件不认招投标的证据标记字面量。
 */

import {
  buildWorkforceHandoffV1,
  collectUpstreamHandoffs,
  type WorkforceHandoffPayloadV1,
} from "./handoff";
import { PLAN_SOURCE } from "./server-plan";
import { readWorkforceTaskSpec } from "./task-contract";
import { getWorkforceWorker, workerSupportsTaskKind } from "./workers";

/** 业务域 + 计划来源：招投标、服务端确定性计划（两个都是只有服务端能写的保留键） */
export function isTenderServerAuthoredPlan(workDomain: unknown, planSource: unknown): boolean {
  return workDomain === "tender" && planSource === PLAN_SOURCE.SERVER_AUTHORED;
}

/**
 * 综合汇总「执行失败」的错误码集合：只有这些可以降级为已跳过（design D3）。
 * 契约类（workforce_task_invalid / workforce_worker_invalid / HANDOFF_* /
 * handoff_build_failed / workforce_step_exception）不在其中，照旧停下。
 * FIX-20b「从失败的这一步继续」也从这里取。
 */
export const SYNTHESIS_EXECUTION_FAILURE_CODES: readonly string[] = [
  "synthesis_failed",
  "model_quota_exhausted",
  "org_ai_budget_exhausted",
  "step_attempts_exhausted",
  "stale_running_exhausted",
];

/**
 * 失败的综合汇总步骤该不该降级为「已跳过」（五个条件同时满足）：
 * 招投标域、服务端确定性计划、原生综合汇总、执行失败码，且声明上游里有 canonical V2 证据
 * （V1 兼容模式下第 9 步要用综合摘要写结果，综合汇总不可缺，不降级）。
 */
export function shouldDegradeFailedSynthesisStep(input: {
  workDomain: unknown;
  planSource: unknown;
  isNativeSynthesis: boolean;
  errorCode: string | null | undefined;
  canonicalV2Upstream: boolean;
}): boolean {
  return (
    isTenderServerAuthoredPlan(input.workDomain, input.planSource) &&
    input.isNativeSynthesis &&
    typeof input.errorCode === "string" &&
    SYNTHESIS_EXECUTION_FAILURE_CODES.includes(input.errorCode) &&
    input.canonicalV2Upstream
  );
}

/** 降级判定读到的步骤行（AgentRunStep 的子集） */
export type SynthesisDegradeStep = {
  id: string;
  stepKey: string;
  title: string;
  status: string;
  errorCode: string | null;
  preferredTool: string | null;
  inputJson: unknown;
  outputJson: unknown;
  dependsOnJson: unknown;
};

/** 一条降级：处理器据此做条件更新（仍为 failed 才改）并写一条步骤完成事件 */
export type SynthesisDegradeUpdate = {
  stepId: string;
  stepKey: string;
  title: string;
  /** 原错误码（保留在步骤上，也写进产出供说明查表） */
  reasonCode: string | null;
  outputJson: {
    synthesisNotGenerated: true;
    reasonCode: string | null;
    workforceHandoff: WorkforceHandoffPayloadV1;
  };
};

/** 声明依赖的产出（声明序；与执行器给工具的 priorEvidence 同一口径，#89） */
function scopedEvidence(
  steps: readonly SynthesisDegradeStep[],
  dependsOnJson: unknown,
): Record<string, unknown> {
  const deps = Array.isArray(dependsOnJson)
    ? dependsOnJson.filter((x): x is string => typeof x === "string")
    : [];
  const byKey = new Map(steps.map((s) => [s.stepKey, s]));
  const out: Record<string, unknown> = {};
  for (const key of deps) {
    const s = byKey.get(key);
    if (s?.outputJson && typeof s.outputJson === "object") out[key] = s.outputJson;
  }
  return out;
}

/**
 * 算出本轮该降级的综合汇总步骤与降级后的产出。上游交接数据收不齐（契约损坏）、
 * 执行者无效、交接数据构建失败时，那一步不在清单里——保持失败。
 */
export function planSynthesisDegrade(input: {
  runId: string;
  runMetadata: Record<string, unknown>;
  steps: readonly SynthesisDegradeStep[];
  /** 声明上游的产出里有没有 canonical V2 证据（处理器注入第 9 步用的同一个判定） */
  hasCanonicalV2Evidence: (evidence: Record<string, unknown>) => boolean;
  completedAt: Date;
}): SynthesisDegradeUpdate[] {
  const { runId, runMetadata, steps } = input;
  if (!isTenderServerAuthoredPlan(runMetadata.workDomain, runMetadata.planSource)) return [];
  const updates: SynthesisDegradeUpdate[] = [];
  for (const step of steps) {
    if (step.status !== "failed") continue;
    const spec = readWorkforceTaskSpec(step.inputJson);
    if (spec.kind !== "valid") continue;
    const isNativeSynthesis = spec.spec.taskKind === "synthesis" && !step.preferredTool;
    if (
      !shouldDegradeFailedSynthesisStep({
        workDomain: runMetadata.workDomain,
        planSource: runMetadata.planSource,
        isNativeSynthesis,
        errorCode: step.errorCode,
        canonicalV2Upstream: input.hasCanonicalV2Evidence(
          scopedEvidence(steps, step.dependsOnJson),
        ),
      })
    ) {
      continue;
    }
    // 与执行前同一道任务校验：执行者有效、上游交接数据按声明序收得齐
    const worker = getWorkforceWorker(spec.spec.worker.workerKey);
    if (!worker || !workerSupportsTaskKind(spec.spec.worker.workerKey, spec.spec.taskKind)) continue;
    const upstream = collectUpstreamHandoffs({ runId, dependsOnJson: step.dependsOnJson, steps: [...steps] });
    if (!upstream.ok) continue;
    const businessOutput = { synthesisNotGenerated: true as const, reasonCode: step.errorCode };
    const handoff = buildWorkforceHandoffV1({
      runId,
      stepKey: step.stepKey,
      workerKey: worker.workerKey,
      taskKind: spec.spec.taskKind,
      stepStatus: "skipped",
      taskObjective: spec.spec.objective,
      businessOutput,
      completedAt: input.completedAt,
      upstreamHandoffs: upstream.upstream,
    });
    if (!handoff.ok) continue;
    updates.push({
      stepId: step.id,
      stepKey: step.stepKey,
      title: step.title,
      reasonCode: step.errorCode,
      outputJson: { ...businessOutput, workforceHandoff: handoff.payload },
    });
  }
  return updates;
}
