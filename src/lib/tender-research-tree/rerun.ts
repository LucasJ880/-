/**
 * 重查树（TREE-5 D4）：重新查一支时另建一条调研 Job。建的时候就把「计划之外的每一步沿用哪一棵的结果」写成一张扁平表
 * （Job 元数据 `researchInheritFrom`：步骤键 → 那一步已完成的调研 Job），读的时候按表一步一读，不再一层层往上走——
 * 连续重查多少次都不会丢最早那一棵的结果。上一棵停在中途、某一步没完成的，那一步（与受它影响的步骤）并进新计划，
 * 不往更早一棵取旧结果，免得新旧混在一起。沿用的结果只读、不改。
 *
 * 这里是纯函数部分与把沿用结果并进处理上下文的入口；读库在 deps.ts 的 `loadInheritedOutputsFromDb`。
 */

import type { AdapterContext } from "@/lib/agent-runtime-v2/adapters";
import { ALL_RESEARCH_STEP_KEYS, fullTreeUpstreamOf, rerunStepKeys, type RerunBranchKey } from "./graph";
import { RESEARCH_STEP_IDS } from "./fork-rules";

/** 被挡过的站最多带几个进重查树 */
export const MAX_INHERITED_BLOCKED_SITES = 50;

const STEP_KEYS: ReadonlySet<string> = new Set(ALL_RESEARCH_STEP_KEYS);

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

/**
 * Job 元数据只收字符串、数字、布尔（运行时的规矩，每个值 ≤500 字），所以沿用表写成「步骤键=JobId;步骤键=JobId」，
 * 被挡的站写成「站,站」。
 */
export function encodeStepMap(map: Readonly<Record<string, string>>): string {
  return Object.entries(map)
    .filter(([k, v]) => STEP_KEYS.has(k) && /^[A-Za-z0-9_-]{1,64}$/.test(v))
    .map(([k, v]) => `${k}=${v}`)
    .join(";");
}

export function encodeBlockedSites(sites: Iterable<string>, maxChars = 500): string {
  let out = "";
  for (const s of new Set(sites)) {
    if (!/^[a-z0-9.-]{1,253}$/i.test(s)) continue;
    const next = out ? `${out},${s}` : s;
    if (next.length > maxChars) break;
    out = next;
  }
  return out;
}

function stepMapOf(metadata: unknown, key: string): Record<string, string> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return {};
  const raw = (metadata as Record<string, unknown>)[key];
  if (typeof raw !== "string" || !raw) return {};
  const out: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const [k, v] = part.split("=");
    if (k && v && STEP_KEYS.has(k) && k !== RESEARCH_STEP_IDS.trunk && /^[A-Za-z0-9_-]{1,64}$/.test(v)) out[k] = v;
  }
  return out;
}

/** 计划之外的每一步沿用哪一棵（步骤键 → 调研 Job）；不是重查树 → {} */
export function inheritFromOf(metadata: unknown): Record<string, string> {
  return stepMapOf(metadata, "researchInheritFrom");
}

/** 计划里的步骤上一次是哪一棵查的（只在这棵重查树停在中途时给读取接口退回显示用） */
export function previousFromOf(metadata: unknown): Record<string, string> {
  return stepMapOf(metadata, "researchPreviousFrom");
}

/** 上一次（沿用的各支与重查的那一支上一次）被挡过的站：重查树里不再读 */
export function inheritedBlockedSitesOf(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return [];
  const raw = (metadata as Record<string, unknown>).researchInheritedBlockedSites;
  if (typeof raw !== "string" || !raw) return [];
  return [...new Set(raw.split(",").filter((x) => /^[a-z0-9.-]{1,253}$/i.test(x)))].slice(0, MAX_INHERITED_BLOCKED_SITES);
}

/**
 * 建重查树时定计划与沿用表（纯函数）：
 * - 上一棵（base）每一步的来源：计划里有的——完成了是它自己、没完成是「沿用不到」；计划里没有的——照它自己的沿用表。
 * - 沿用不到的步骤（及受它影响的）并进新计划；新计划之外的步骤记进沿用表；新计划里的步骤上一次的来源记进 previousFrom。
 */
export function planInheritance(input: {
  branchKey: RerunBranchKey;
  baseJobId: string;
  /** 上一棵计划里的步骤键 */
  basePlanKeys: ReadonlySet<string>;
  /** 上一棵已完成的步骤键 */
  baseCompleted: ReadonlySet<string>;
  /** 上一棵自己的沿用表（它也是重查树时） */
  baseInheritFrom: Readonly<Record<string, string>>;
}): { steps: Set<string>; inheritFrom: Record<string, string>; previousFrom: Record<string, string> } {
  const source = new Map<string, string>();
  for (const k of ALL_RESEARCH_STEP_KEYS) {
    if (k === RESEARCH_STEP_IDS.trunk) continue;
    if (input.basePlanKeys.has(k)) {
      if (input.baseCompleted.has(k)) source.set(k, input.baseJobId);
    } else if (input.baseInheritFrom[k]) {
      source.set(k, input.baseInheritFrom[k]!);
    }
  }
  const missing = ALL_RESEARCH_STEP_KEYS.filter((k) => k !== RESEARCH_STEP_IDS.trunk && !source.has(k));
  const steps = rerunStepKeys(input.branchKey, missing);
  const inheritFrom: Record<string, string> = {};
  const previousFrom: Record<string, string> = {};
  for (const [k, jobId] of source) (steps.has(k) ? previousFrom : inheritFrom)[k] = jobId;
  return { steps, inheritFrom, previousFrom };
}

/** 合并：本树有的用本树的，没有的用沿用的 */
export function mergeOutputs(own: Readonly<Record<string, unknown>> | undefined, ...inherited: ReadonlyArray<Readonly<Record<string, unknown>>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const layer of [...inherited].reverse()) for (const [k, v] of Object.entries(layer)) if (v != null) out[k] = v;
  for (const [k, v] of Object.entries(own ?? {})) if (v != null) out[k] = v;
  return out;
}

/** 只留这一步在整棵树计划里声明的上游（沿用表里可能有核对等与这一步无关的结果） */
export function onlyDeclaredUpstream(stepKey: string, outputs: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const allowed = new Set(fullTreeUpstreamOf(stepKey));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(outputs)) if (allowed.has(k)) out[k] = v;
  return out;
}

/** 按沿用表读那几步已完成的结果（步骤键 → 业务输出）；每一棵都校验是本组织、本项目的调研 Job */
export type InheritedLoader = (orgId: string, projectId: string, sources: Readonly<Record<string, string>>) => Promise<Record<string, unknown>>;

/**
 * 重查树的处理上下文：priorEvidence = 本树的上游 + 沿用的结果（本树优先；只并这一步声明的上游）。不是重查树、或没有读
 * 沿用的函数 → 原样返回。读库出错交给调用方（它会以「出错停下了」收尾）。
 */
export async function withInheritedEvidence(
  ctx: AdapterContext,
  input: { orgId: string; projectId: string; metadata: unknown; load: InheritedLoader | undefined },
): Promise<AdapterContext> {
  const sources = inheritFromOf(input.metadata);
  if (Object.keys(sources).length === 0 || !input.load) return ctx;
  const inherited = await input.load(input.orgId, input.projectId, sources);
  return { ...ctx, priorEvidence: mergeOutputs(ctx.priorEvidence as Record<string, unknown> | undefined, onlyDeclaredUpstream(ctx.stepKey, inherited)) };
}
