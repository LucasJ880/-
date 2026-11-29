/**
 * CHAIN-3c 「是不是同一家」的裁决与撤回：从审计行算出每对的有效裁决（纯函数）
 *
 * 裁决行：action = tender.import_lead_alias_decided，afterData 是 AliasDecision。
 * 撤回行：action = tender.import_lead_alias_revoked，beforeData 是原裁决，afterData = { pairKey, revokedAuditId, revokedBy, revokedAt, reason }。
 */
import type { AliasDecision } from "@/lib/tender-competition/company-identity";

export const IMPORT_LEAD_ALIAS_AUDIT_ACTION = "tender.import_lead_alias_decided";
/** 撤回一条裁决（afterData.revokedAuditId 指向被撤回的那条裁决审计行） */
export const IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION = "tender.import_lead_alias_revoked";

export function parseDecision(afterData: string | null, pairKey: string): AliasDecision | null {
  try {
    const d = JSON.parse(afterData ?? "") as Partial<AliasDecision>;
    if (d.pairKey !== pairKey || (d.decision !== "CONFIRMED" && d.decision !== "REJECTED")) return null;
    return { pairKey: d.pairKey, nameA: String(d.nameA ?? ""), nameB: String(d.nameB ?? ""), decision: d.decision, decidedBy: String(d.decidedBy ?? ""), decidedAt: String(d.decidedAt ?? "") };
  } catch {
    return null;
  }
}

/** CHAIN-3c：带审计行 id 与写入时间的有效裁决（撤回请求要带上这个 id） */
export type EffectiveDecision = AliasDecision & { auditId: string; recordedAt: string };

export type AliasAuditRow = { id: string; action: string; targetId: string | null; afterData: string | null; createdAt: Date };

/**
 * CHAIN-3c：一组裁决 / 撤回审计行 → 每对的有效裁决。
 * 被撤回行的 afterData.revokedAuditId 指向的裁决行无效；剩下的里取每对最新的一条（正常情况下每对最多一条：裁决与撤回同一把锁）。
 * CHAIN-3e：只认与裁决行同一审计目标的撤回行。代码写的撤回行一定与被撤回的裁决同一审计目标（`writeAliasRevoke`），
 * 所以这条只改变坏数据的结果：以前项目面板与导入（`loadProjectState` / 导入时比对）都一次读本项目全部候选对（`loadDecisions`），
 * 一条审计目标是 D 对、却指向 E 对裁决的坏撤回行会让 E 回到待确认；现在不会，与组织页一次读全组织的结果一致。
 * 不靠撤回行与裁决行的时间先后（应用进程取时间，多实例时钟有偏差）。
 */
export function effectiveDecisions(rows: readonly AliasAuditRow[], pairKeyOfTarget: ReadonlyMap<string, string>): EffectiveDecision[] {
  const revokedKey = (targetId: string, auditId: string) => `${targetId}\u0000${auditId}`;
  const revoked = new Set<string>();
  for (const r of rows) {
    if (r.action !== IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION || !r.targetId) continue;
    try {
      const a = JSON.parse(r.afterData ?? "") as { revokedAuditId?: unknown };
      if (typeof a.revokedAuditId === "string") revoked.add(revokedKey(r.targetId, a.revokedAuditId));
    } catch {
      /* 形状不对的撤回行不算 */
    }
  }
  const sorted = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const out = new Map<string, EffectiveDecision>();
  for (const r of sorted) {
    if (r.action !== IMPORT_LEAD_ALIAS_AUDIT_ACTION || revoked.has(revokedKey(r.targetId ?? "", r.id))) continue;
    const pairKey = r.targetId ? pairKeyOfTarget.get(r.targetId) : undefined;
    if (!pairKey || out.has(pairKey)) continue;
    const d = parseDecision(r.afterData, pairKey);
    if (d) out.set(pairKey, { ...d, auditId: r.id, recordedAt: r.createdAt.toISOString() });
  }
  return [...out.values()];
}

/**
 * CHAIN-3e 组织级：从裁决行的 afterData.pairKey 认出每一对（审计目标 → 这一对的键）。
 * 只认 `targetIdOf(pairKey) === targetId` 的行（被改过、对不上或内容不是合法格式的跳过）；撤回行不用来认对。
 * `targetIdOf` 由服务传入（`aliasTargetId`），纯函数本身不依赖加密库。
 */
export function aliasTargetsFromRows(rows: readonly AliasAuditRow[], targetIdOf: (pairKey: string) => string): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    if (r.action !== IMPORT_LEAD_ALIAS_AUDIT_ACTION || !r.targetId || out.has(r.targetId)) continue;
    try {
      const a = JSON.parse(r.afterData ?? "") as { pairKey?: unknown };
      if (typeof a.pairKey === "string" && a.pairKey && targetIdOf(a.pairKey) === r.targetId) out.set(r.targetId, a.pairKey);
    } catch {
      /* 内容不是合法格式的行跳过 */
    }
  }
  return out;
}
