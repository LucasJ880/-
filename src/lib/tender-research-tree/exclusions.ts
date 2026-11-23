/**
 * 人工剔除与恢复（TREE-4 规则 ⑧）：每次改变写一行审计；当前是否剔除 = 这条记录最新的那一行。
 * 剔除即刻生效：读取时按审计行重算状态与区间，不改任何步骤结果与情报室。零 schema（先例：tender-import-leads 的别名决定）。
 */

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit/logger";
import { RESEARCH_AUDIT_TARGET_TYPE } from "./deps";

export const RECORD_EXCLUDED_ACTION = "research.record_excluded" as const;
export const RECORD_RESTORED_ACTION = "research.record_restored" as const;
export const EXCLUSION_REASON_MAX = 200;

export type ExclusionRow = { action: string; recordId: string; at: number; seq: number };

/** 审计行 → 当前被剔除的记录号（每条记录按时间最新的那一行；同一时刻按写入顺序） */
export function effectiveExclusions(rows: ReadonlyArray<ExclusionRow>): Set<string> {
  const latest = new Map<string, ExclusionRow>();
  for (const r of rows) {
    if (r.action !== RECORD_EXCLUDED_ACTION && r.action !== RECORD_RESTORED_ACTION) continue;
    const prev = latest.get(r.recordId);
    if (!prev || r.at > prev.at || (r.at === prev.at && r.seq > prev.seq)) latest.set(r.recordId, r);
  }
  const out = new Set<string>();
  for (const [id, r] of latest) if (r.action === RECORD_EXCLUDED_ACTION) out.add(id);
  return out;
}

/** 原因：清掉不可见与控制字符、压空白、截到 200 字（NFC，不折全角标点）；空 → null */
export function cleanReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.normalize("NFC").replace(/\p{Cf}/gu, "").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, EXCLUSION_REASON_MAX);
  return t || null;
}

function parse(raw: unknown): Record<string, unknown> {
  let d: unknown = raw;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch {
      return {};
    }
  }
  return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : {};
}

/** 这棵树的剔除 / 恢复审计行（按写入先后） */
export async function loadExclusionRows(orgId: string, jobId: string): Promise<ExclusionRow[]> {
  const rows = await db.auditLog.findMany({
    where: { orgId, targetType: RESEARCH_AUDIT_TARGET_TYPE, targetId: jobId, action: { in: [RECORD_EXCLUDED_ACTION, RECORD_RESTORED_ACTION] } },
    select: { action: true, afterData: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 2000,
  });
  return rows
    .map((r, i) => ({ action: r.action, recordId: String(parse(r.afterData).recordId ?? ""), at: r.createdAt.getTime(), seq: i }))
    .filter((r) => r.recordId);
}

/**
 * 剔除或恢复一条记录：与当前状态相同 → 不写，返回 changed: false；否则写一行审计（记在操作人名下）。
 * 同一棵树的剔除在一个事务里加咨询锁串行，免得两个人同时点出两行互相覆盖。
 */
export async function setRecordExcluded(input: {
  orgId: string;
  userId: string;
  projectId: string;
  jobId: string;
  recordId: string;
  exclude: boolean;
  reason?: unknown;
}): Promise<{ changed: boolean; excluded: boolean }> {
  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`research-exclusion:${input.jobId}`}))`;
    const rows = await tx.auditLog.findMany({
      where: { orgId: input.orgId, targetType: RESEARCH_AUDIT_TARGET_TYPE, targetId: input.jobId, action: { in: [RECORD_EXCLUDED_ACTION, RECORD_RESTORED_ACTION] } },
      select: { action: true, afterData: true, createdAt: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 2000,
    });
    const current = effectiveExclusions(
      rows.map((r, i) => ({ action: r.action, recordId: String(parse(r.afterData).recordId ?? ""), at: r.createdAt.getTime(), seq: i })),
    ).has(input.recordId);
    if (current === input.exclude) return { changed: false, excluded: current };
    await writeAuditLog(tx, {
      userId: input.userId,
      orgId: input.orgId,
      projectId: input.projectId,
      action: input.exclude ? RECORD_EXCLUDED_ACTION : RECORD_RESTORED_ACTION,
      targetType: RESEARCH_AUDIT_TARGET_TYPE,
      targetId: input.jobId,
      afterData: { recordId: input.recordId, ...(input.exclude ? { reason: cleanReason(input.reason) } : {}) },
    });
    return { changed: true, excluded: input.exclude };
  });
}
