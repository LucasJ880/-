/**
 * 人工剔除与恢复（TREE-4 规则 ⑧）：每次改变写一行审计；当前是否剔除 = 这条记录最新的那一行。
 * 剔除即刻生效：读取时按审计行重算状态与区间，不改任何步骤结果与情报室。零 schema（先例：tender-import-leads 的别名决定）。
 */

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit/logger";
import { RESEARCH_AUDIT_TARGET_TYPE } from "./deps";
import { researchJobWhere } from "./job-query";

export const RECORD_EXCLUDED_ACTION = "research.record_excluded" as const;
export const RECORD_RESTORED_ACTION = "research.record_restored" as const;
export const EXCLUSION_REASON_MAX = 200;

export type ExclusionRow = { action: string; recordId: string; at: number; seq: number; userId?: string | null; reason?: string | null };

/** 一条当前被剔除的记录：谁、什么时候、为什么（读取接口给页面看） */
export type ExclusionInfo = { userId: string | null; at: string; reasonZh: string | null };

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

/** 当前被剔除的记录 → 剔除人、时间、原因（每条记录最新的那一行） */
export function exclusionInfoOf(rows: ReadonlyArray<ExclusionRow>): Map<string, ExclusionInfo> {
  const latest = new Map<string, ExclusionRow>();
  for (const r of rows) {
    if (r.action !== RECORD_EXCLUDED_ACTION && r.action !== RECORD_RESTORED_ACTION) continue;
    const prev = latest.get(r.recordId);
    if (!prev || r.at > prev.at || (r.at === prev.at && r.seq > prev.seq)) latest.set(r.recordId, r);
  }
  const out = new Map<string, ExclusionInfo>();
  for (const [id, r] of latest) {
    if (r.action === RECORD_EXCLUDED_ACTION) out.set(id, { userId: r.userId ?? null, at: new Date(r.at).toISOString(), reasonZh: r.reason ?? null });
  }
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

const MAX_EXCLUSION_ROWS = 2000;

type RawRow = { action: string; afterData: unknown; createdAt: Date; userId: string | null };

/** 取最新的 2000 行（倒序取、再按写入先后排），免得行多了以后最新的剔除不生效 */
function toRows(raw: ReadonlyArray<RawRow>): ExclusionRow[] {
  return raw
    .slice()
    .reverse()
    .map((r, i) => {
      const d = parse(r.afterData);
      return {
        action: r.action,
        recordId: String(d.recordId ?? ""),
        at: r.createdAt.getTime(),
        seq: i,
        userId: r.userId,
        reason: typeof d.reason === "string" ? d.reason : null,
      };
    })
    .filter((r) => r.recordId);
}

const ROW_SELECT = { action: true, afterData: true, createdAt: true, userId: true } as const;
const ROW_ORDER = [{ createdAt: "desc" as const }, { id: "desc" as const }];

/** 本项目所有调研树（整棵的、重查的、自动起的）的编号 */
async function projectResearchJobIds(client: Pick<Prisma.TransactionClient, "agentRun">, orgId: string, projectId: string): Promise<string[]> {
  const jobs = await client.agentRun.findMany({ where: researchJobWhere(orgId, projectId), select: { id: true } });
  return jobs.map((j) => j.id);
}

/**
 * 本项目的剔除 / 恢复审计行（TREE-5 D11）：记录号是确定性的（网址 + 组 / 合同编号的哈希），所以剔除按记录号在本项目的
 * 所有调研树里生效——重查树、之后再「开始调研」的新树、批准后自动起的树里查回同一条，都还是剔除的。
 */
export async function loadProjectExclusionRows(orgId: string, projectId: string): Promise<ExclusionRow[]> {
  return loadExclusionRows(orgId, await projectResearchJobIds(db, orgId, projectId));
}

/**
 * 这几棵树的剔除 / 恢复审计行（按写入先后；最多最新的 2000 行）。
 */
export async function loadExclusionRows(orgId: string, jobIds: string | ReadonlyArray<string>): Promise<ExclusionRow[]> {
  const ids = typeof jobIds === "string" ? [jobIds] : [...jobIds];
  const rows = await db.auditLog.findMany({
    where: { orgId, targetType: RESEARCH_AUDIT_TARGET_TYPE, targetId: { in: ids }, action: { in: [RECORD_EXCLUDED_ACTION, RECORD_RESTORED_ACTION] } },
    select: ROW_SELECT,
    orderBy: ROW_ORDER,
    take: MAX_EXCLUSION_ROWS,
  });
  return toRows(rows);
}

/**
 * 剔除或恢复一条记录：与当前状态相同 → 不写，返回 changed: false；否则写一行审计（记在操作人名下）。
 * 同一项目的剔除在一个事务里加咨询锁串行，免得两个人同时点出两行互相覆盖。
 */
export async function setRecordExcluded(input: {
  orgId: string;
  userId: string;
  jobId: string;
  recordId: string;
  exclude: boolean;
  reason?: unknown;
  /** 当前状态按本项目所有调研树合起来算；新行写在 jobId（点按钮时看到的那一棵）名下 */
  projectId: string;
}): Promise<{ changed: boolean; excluded: boolean }> {
  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`research-exclusion:${input.orgId}:${input.projectId}`}))`;
    const ids = await projectResearchJobIds(tx, input.orgId, input.projectId);
    const rows = await tx.auditLog.findMany({
      where: {
        orgId: input.orgId,
        targetType: RESEARCH_AUDIT_TARGET_TYPE,
        targetId: { in: [input.jobId, ...ids] },
        action: { in: [RECORD_EXCLUDED_ACTION, RECORD_RESTORED_ACTION] },
      },
      select: ROW_SELECT,
      orderBy: ROW_ORDER,
      take: MAX_EXCLUSION_ROWS,
    });
    const current = effectiveExclusions(toRows(rows)).has(input.recordId);
    if (current === input.exclude) return { changed: false, excluded: current };
    // 不带 projectId：和调研游标、读页审计一样只挂在调研 Job 名下，不进项目的「最近动态」与进度摘要
    await writeAuditLog(tx, {
      userId: input.userId,
      orgId: input.orgId,
      action: input.exclude ? RECORD_EXCLUDED_ACTION : RECORD_RESTORED_ACTION,
      targetType: RESEARCH_AUDIT_TARGET_TYPE,
      targetId: input.jobId,
      afterData: { recordId: input.recordId, ...(input.exclude ? { reason: cleanReason(input.reason) } : {}) },
    });
    return { changed: true, excluded: input.exclude };
  });
}
