/**
 * 重查树（TREE-5 D4）：重新查一支时另建一条调研 Job，计划只有这一支与受它影响的步骤；计划之外的支用沿用的那一棵
 * （及它沿用的，最多 5 层）已完成的结果。这里是「沿用的结果」的纯函数部分与把它并进处理上下文的入口；读库在
 * deps.ts 的 `loadInheritedOutputs`。沿用的结果只读、不改。
 */

import type { AdapterContext } from "@/lib/agent-runtime-v2/adapters";

/** 沿用最多往上读几层 */
export const MAX_INHERIT_DEPTH = 5;

/** Job 元数据里沿用的那一棵；没有 / 形状不对 → null */
export function baseJobIdOf(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const v = (metadata as Record<string, unknown>).researchBaseJobId;
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null;
}

/** 重查树重查的那一支；不是重查树 → null */
export function rerunBranchOf(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const v = (metadata as Record<string, unknown>).researchRerunBranch;
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null;
}

/** 合并：本树有的用本树的，没有的用沿用的（沿用的按就近优先：先给的优先） */
export function mergeOutputs(own: Readonly<Record<string, unknown>> | undefined, ...inherited: ReadonlyArray<Readonly<Record<string, unknown>>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const layer of [...inherited].reverse()) for (const [k, v] of Object.entries(layer)) if (v != null) out[k] = v;
  for (const [k, v] of Object.entries(own ?? {})) if (v != null) out[k] = v;
  return out;
}

export type InheritedLoader = (orgId: string, projectId: string, baseJobId: string) => Promise<Record<string, unknown>>;

/**
 * 重查树的处理上下文：priorEvidence = 本树的上游 + 沿用的结果（本树优先）。不是重查树、或没有读沿用的函数 → 原样返回。
 * 读库出错交给调用方（它会以「出错停下了」收尾）。
 */
export async function withInheritedEvidence(
  ctx: AdapterContext,
  input: { orgId: string; projectId: string; metadata: unknown; load: InheritedLoader | undefined },
): Promise<AdapterContext> {
  const baseJobId = baseJobIdOf(input.metadata);
  if (!baseJobId || !input.load) return ctx;
  const inherited = await input.load(input.orgId, input.projectId, baseJobId);
  return { ...ctx, priorEvidence: mergeOutputs(ctx.priorEvidence as Record<string, unknown> | undefined, inherited) };
}
