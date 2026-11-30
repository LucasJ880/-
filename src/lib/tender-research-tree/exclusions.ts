/**
 * 人工剔除与恢复（TREE-4 规则 ⑧）：每次改变写一行审计；当前是否剔除 = 这条记录最新的那一行。
 * 剔除即刻生效：读取时按审计行重算状态与区间，不改任何步骤结果与情报室。零 schema（先例：tender-import-leads 的别名决定）。
 *
 * TREE-5：剔除跨树按「这条记录」认，不只按记录号。网页记录的记录号含模型写的组名（awards.ts 的 recordIdOf），重查时组名
 * 一换，同一笔授标就换了记录号；所以审计行另记这条记录的内容指纹（来源网址 + 合同额 + 数量 + 中标方，归一后的哈希）：
 * 有指纹的行按指纹认（记录号不同也算，记录号相同而指纹不同不算），没有指纹的旧行照旧按记录号认。恢复同理。
 */

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit/logger";
import { RESEARCH_AUDIT_TARGET_TYPE } from "./deps";
import { researchJobWhere } from "./job-query";
import { decCents, decFromString, decToFixed } from "./awards";
import { normName } from "./verify";

export const RECORD_EXCLUDED_ACTION = "research.record_excluded" as const;
export const RECORD_RESTORED_ACTION = "research.record_restored" as const;
export const EXCLUSION_REASON_MAX = 200;

export type ExclusionRow = {
  action: string;
  recordId: string;
  /** 这条记录的内容指纹（TREE-5 之前写的行没有） */
  fingerprint?: string | null;
  at: number;
  seq: number;
  userId?: string | null;
  reason?: string | null;
};

/** 一条当前被剔除的记录：谁、什么时候、为什么（读取接口给页面看） */
export type ExclusionInfo = { userId: string | null; at: string; reasonZh: string | null };

/** 剔除判定里的一条记录：记录号 + 内容指纹（算不出指纹为 null） */
export type ExclusionKey = { recordId: string; fingerprint: string | null };

const FINGERPRINT_RE = /^[0-9a-f]{32}$/;

function canonicalUrl(u: string): string {
  const t = String(u ?? "").trim();
  try {
    return new URL(t).href;
  } catch {
    return t;
  }
}

/**
 * 一条记录的内容指纹：来源网址 + 合同额（到分）+ 数量 + 中标方（核对员比对名字时的归一：NFKC、去格式字符、小写、压空白）
 * 的哈希。合同额、数量、中标方都没有的（只有网址，同一页别的组也会撞上）→ null，照记录号认。
 */
export function recordFingerprintOf(r: { url: string; amount: string | null; quantity: string | null; winner?: string | null }): string | null {
  const amount = decFromString(r.amount);
  const quantity = decFromString(r.quantity);
  const winner = r.winner ? normName(r.winner) : "";
  if (!amount && !quantity && !winner) return null;
  const parts = ["fp1", canonicalUrl(r.url), amount ? decCents(amount).toString() : "", quantity ? decToFixed(quantity, 6) : "", winner];
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

/** 授标记录（交接单里的）→ 剔除判定用的键 */
export function recordKeyOf(r: { recordId: string; url: string; amount: string | null; quantity: string | null; fields?: { winner?: { value?: string | null } | null } | null }): ExclusionKey {
  return { recordId: r.recordId, fingerprint: recordFingerprintOf({ url: r.url, amount: r.amount, quantity: r.quantity, winner: r.fields?.winner?.value ?? null }) };
}

/** 核对项（核对一步的结果里的）→ 剔除判定用的键（与它那条记录的相同） */
export function verifyItemKeyOf(it: { recordId: string; url: string; amount: string | null; quantity: string | null; values?: { winner?: string | null } | null }): ExclusionKey {
  return { recordId: it.recordId, fingerprint: recordFingerprintOf({ url: it.url, amount: it.amount, quantity: it.quantity, winner: it.values?.winner ?? null }) };
}

/** 剔除 / 恢复行的索引：有指纹的行按指纹、没有指纹的旧行按记录号，各留最新的一行（按时间；同一时刻按写入顺序） */
export type ExclusionIndex = { byFingerprint: ReadonlyMap<string, ExclusionRow>; byRecordId: ReadonlyMap<string, ExclusionRow> };

const newer = (a: ExclusionRow, b: ExclusionRow | undefined | null): boolean => !b || a.at > b.at || (a.at === b.at && a.seq > b.seq);

export function exclusionIndexOf(rows: ReadonlyArray<ExclusionRow>): ExclusionIndex {
  const byFingerprint = new Map<string, ExclusionRow>();
  const byRecordId = new Map<string, ExclusionRow>();
  for (const r of rows) {
    if (r.action !== RECORD_EXCLUDED_ACTION && r.action !== RECORD_RESTORED_ACTION) continue;
    const fp = r.fingerprint && FINGERPRINT_RE.test(r.fingerprint) ? r.fingerprint : null;
    const map = fp ? byFingerprint : byRecordId;
    const k = fp ?? r.recordId;
    if (newer(r, map.get(k))) map.set(k, r);
  }
  return { byFingerprint, byRecordId };
}

/** 这条记录最新的那一行：指纹相等的行与没有指纹、记录号相等的旧行里取最新；都没有 → null */
export function latestExclusionRow(index: ExclusionIndex, key: ExclusionKey): ExclusionRow | null {
  const byFp = key.fingerprint ? index.byFingerprint.get(key.fingerprint) : undefined;
  const byId = index.byRecordId.get(key.recordId);
  if (byFp && byId) return newer(byFp, byId) ? byFp : byId;
  return byFp ?? byId ?? null;
}

export function isExcluded(index: ExclusionIndex, key: ExclusionKey): boolean {
  return latestExclusionRow(index, key)?.action === RECORD_EXCLUDED_ACTION;
}

/** 这几条记录里当前被剔除的记录号 */
export function effectiveExclusions(rows: ReadonlyArray<ExclusionRow>, keys: Iterable<ExclusionKey>): Set<string> {
  const index = exclusionIndexOf(rows);
  const out = new Set<string>();
  for (const k of keys) if (isExcluded(index, k)) out.add(k.recordId);
  return out;
}

/** 这几条记录里当前被剔除的 → 剔除人、时间、原因（这条记录最新的那一行） */
export function exclusionInfoOf(rows: ReadonlyArray<ExclusionRow>, keys: Iterable<ExclusionKey>): Map<string, ExclusionInfo> {
  const index = exclusionIndexOf(rows);
  const out = new Map<string, ExclusionInfo>();
  for (const k of keys) {
    const r = latestExclusionRow(index, k);
    if (r?.action === RECORD_EXCLUDED_ACTION) out.set(k.recordId, { userId: r.userId ?? null, at: new Date(r.at).toISOString(), reasonZh: r.reason ?? null });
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
        fingerprint: typeof d.fingerprint === "string" && FINGERPRINT_RE.test(d.fingerprint) ? d.fingerprint : null,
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
 * 本项目的剔除 / 恢复审计行（TREE-5 D11）：剔除在本项目的所有调研树里生效——重查树、之后再「开始调研」的新树、批准后
 * 自动起的树里查回同一条（内容指纹相同；旧行没有指纹的按记录号），都还是剔除的。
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
  /** 这条记录（页面上显示的那一份）的内容指纹；算不出为 null（这一行就只按记录号认） */
  fingerprint: string | null;
  exclude: boolean;
  reason?: unknown;
  /** 当前状态按本项目所有调研树合起来算；新行写在 jobId（点按钮时看到的那一棵）名下 */
  projectId: string;
}): Promise<{ changed: boolean; excluded: boolean }> {
  const fingerprint = input.fingerprint && FINGERPRINT_RE.test(input.fingerprint) ? input.fingerprint : null;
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
    const current = isExcluded(exclusionIndexOf(toRows(rows)), { recordId: input.recordId, fingerprint });
    if (current === input.exclude) return { changed: false, excluded: current };
    // 不带 projectId：和调研游标、读页审计一样只挂在调研 Job 名下，不进项目的「最近动态」与进度摘要
    await writeAuditLog(tx, {
      userId: input.userId,
      orgId: input.orgId,
      action: input.exclude ? RECORD_EXCLUDED_ACTION : RECORD_RESTORED_ACTION,
      targetType: RESEARCH_AUDIT_TARGET_TYPE,
      targetId: input.jobId,
      afterData: { recordId: input.recordId, ...(fingerprint ? { fingerprint } : {}), ...(input.exclude ? { reason: cleanReason(input.reason) } : {}) },
    });
    return { changed: true, excluded: input.exclude };
  });
}
