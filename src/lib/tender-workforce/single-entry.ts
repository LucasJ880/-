/**
 * FIX-18 招标分析只留一个入口 —— 连库部分（openspec change tender-analysis-single-entry，design D1 / D4 / D5 / D10）
 *
 * 两条流程（一键分析、旧的自动分析）的每一个发起都拿同一把事务级 advisory lock，键沿用一键分析原有的
 * `tender-workforce-start:<项目的组织号>:<项目号>`。拿锁、试拿锁、等锁超时的处理只写在这里。
 *
 * 锁的不变式（design D4，FIX-20b 的「继续」同样遵守）：
 *   1. 这把锁是事务里的第一把锁：事务第一条语句 `SET LOCAL lock_timeout = '10s'`，第二条拿锁，之后才读写表；
 *   2. 已经持有 Project 行、调查室行或分析记录行锁的事务不申请这把锁；
 *   3. 拿锁的事务一律 { maxWait: 5_000, timeout: 20_000 }：取连接最多 5 秒、整个事务最多 20 秒、等锁最多 10 秒；
 *   4. 等锁超过 10 秒数据库报 SQLSTATE 55P03，这里转成「正在启动」交给调用方回 409，不抛出；
 *   5. 持锁段里新加的读写都走事务连接（调用方拿到的 tx）。
 *
 * 不是队列、不是租约：事务结束锁就释放（硬纪律 3）。
 */

import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { WORKFORCE_JOB_RUN_TYPE } from "@/lib/workforce-runtime/constants";
import { isWorkforceRuntimeEnabled } from "@/lib/workforce-runtime/flags";
import { resolveEffectivePlatformRole } from "@/lib/rbac/effective-platform-role";
import { isTenderWorkforceAnalysisEnabled } from "./flags";
import { TENDER_AGENT_RUN_STATUS, TENDER_WORKFORCE_ANALYSIS_VERSION } from "./analysis-run-service";
import {
  decideWorkforceBlocking,
  isLegacyRunInFlight,
  isLegacyRunRetryPending,
  jobIdFromWorkforceIdempotencyKey,
  LEGACY_IN_FLIGHT_STATUSES,
  LEGACY_RETRY_MAX_ATTEMPTS,
  TENDER_JOB_BLOCKING_STATUSES,
  TENDER_JOB_RUNNING_STATUSES,
  type WorkforceBlockingDecision,
} from "./single-entry-rules";

type Client = Prisma.TransactionClient | typeof db;

/**
 * 测试注入口（与 tools.ts 的 setTenderRiskModelForTests 同一写法）：一键分析发起在锁内、停掉旧管线失败待重试之前调用它，
 * 隔离库测试借它用另一条连接模拟定时任务恰在这一刻认领那一单（worker.ts claimRun 的条件更新）。
 * 只在 NODE_ENV=test 下读取；生产不设，调用即空操作。
 */
const START_HOOK_KEY = Symbol.for("qingyan.tenderWorkforce.startBeforeSupersedeHook");

export async function runTenderStartBeforeSupersedeHookForTests(): Promise<void> {
  if (process.env.NODE_ENV !== "test") return;
  const fn = (globalThis as Record<symbol, unknown>)[START_HOOK_KEY];
  if (typeof fn === "function") await (fn as () => Promise<void>)();
}

export function setTenderStartBeforeSupersedeHookForTests(fn: (() => Promise<void>) | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setTenderStartBeforeSupersedeHookForTests 仅允许在 NODE_ENV=test 下调用");
  }
  (globalThis as Record<symbol, unknown>)[START_HOOK_KEY] = fn ?? undefined;
}

/** 拿这把锁的事务参数（不变式 3） */
export const TENDER_START_TX_OPTIONS = { maxWait: 5_000, timeout: 20_000 } as const;

/** 锁的键：组织号一律取项目自己的组织号（三边都是） */
export function tenderStartLockKey(orgId: string, projectId: string): string {
  return `tender-workforce-start:${orgId}:${projectId}`;
}

/** 本项目的招投标作业（AgentRun 没有 projectId 列：按 metadata 里的 projectId / workDomain 认） */
export function tenderJobWhere(orgId: string, projectId: string): Prisma.AgentRunWhereInput {
  return {
    orgId,
    runType: WORKFORCE_JOB_RUN_TYPE,
    AND: [
      { metadata: { path: ["projectId"], equals: projectId } },
      { metadata: { path: ["workDomain"], equals: "tender" } },
    ],
  };
}

/**
 * 数据库报的是不是等锁超时（SQLSTATE 55P03 lock_not_available）。
 * 原生查询的错误带 meta.code；Prisma 模型 API 的 PrismaClientUnknownRequestError 只在消息里带 55P03 或 Postgres 原文，
 * 所以消息也要认，但只认 55P03 与原文「canceling statement due to lock timeout」，消息里别处出现「lock timeout」字样的错误原样抛出。
 * 持锁事务里等行锁超过 10 秒（lock_timeout 对整个事务生效）也是 55P03，同样回「正在启动」。
 */
export function isLockTimeoutError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const meta = (e as { meta?: { code?: unknown } }).meta;
  if (meta && meta.code === "55P03") return true;
  const message = e instanceof Error ? e.message : String((e as { message?: unknown }).message ?? "");
  return /\b55P03\b|canceling statement due to lock timeout/.test(message);
}

export type TenderStartLockResult<T> = { ok: true; value: T } | { ok: false; reason: "lock_timeout" };

/**
 * 在持锁的事务里执行 fn（不变式 1、3、4）：第一条语句设等锁上限，第二条拿锁，之后才轮到 fn；
 * 等锁超时返回 { ok: false, reason: "lock_timeout" }，其余错误原样抛出。
 */
export async function runWithTenderStartLock<T>(
  orgId: string,
  projectId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<TenderStartLockResult<T>> {
  const lockKey = tenderStartLockKey(orgId, projectId);
  try {
    const value = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '10s'`;
      // $executeRaw：pg_advisory_xact_lock 返回 void，不可走 $queryRaw 反序列化
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      return fn(tx);
    }, TENDER_START_TX_OPTIONS);
    return { ok: true, value };
  } catch (e) {
    if (isLockTimeoutError(e)) return { ok: false, reason: "lock_timeout" };
    throw e;
  }
}

/**
 * 本项目是不是正有一单在发起、还没建完（design D10）：用同一个键试拿一次锁，拿不到就是正在启动。
 * 一条单独的语句（不在交互事务里）：语句自成一个事务，拿到的锁在语句结束时就释放。
 * 不用会话级的那种：连接池里的连接会带着锁被别的请求复用。
 */
export async function isTenderStartInProgress(orgId: string, projectId: string): Promise<boolean> {
  const lockKey = tenderStartLockKey(orgId, projectId);
  const rows = await db.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext(${lockKey})) AS locked`;
  return rows[0]?.locked === false;
}

/**
 * 当前用户能不能用卡片发起（design D1）：组织开了一键分析，并且过了建作业时的用户级开关
 * （与 src/lib/workforce-runtime/job.ts 建作业时同一组函数，角色按岗位派生）。项目写权限不在这个判定里。
 */
export async function canUserStartFromCard(input: {
  orgId: string;
  userId: string;
  role?: string | null;
}): Promise<boolean> {
  if (!isTenderWorkforceAnalysisEnabled({ orgId: input.orgId })) return false;
  const role = await resolveEffectivePlatformRole({ userId: input.userId, orgId: input.orgId, platformRole: input.role });
  return isWorkforceRuntimeEnabled({ userId: input.userId, role, orgId: input.orgId });
}

/** 旧管线在跑（design D5）：本项目有非一键分析版本、PENDING / EXTRACTING / ANALYZING 的记录 */
export async function hasLegacyRunInFlight(client: Client, orgId: string, projectId: string): Promise<boolean> {
  const row = await client.tenderAnalysisRun.findFirst({
    where: {
      orgId,
      projectId,
      analysisVersion: { not: TENDER_WORKFORCE_ANALYSIS_VERSION },
      status: { in: [...LEGACY_IN_FLIGHT_STATUSES] },
    },
    select: { status: true, analysisVersion: true },
  });
  // 查询条件与纯判定同一口径；返回前再按纯判定确认（单测测的就是这里用的判定）
  return row ? isLegacyRunInFlight(row, TENDER_WORKFORCE_ANALYSIS_VERSION) : false;
}

/**
 * 停掉旧管线失败后的自动重试（design D6）：把本项目「FAILED、尝试次数没到上限、非一键分析版本」的记录按状态条件
 * 改成 SUPERSEDED（同时清掉租约与下次重试时间）。定时任务认领时也按状态条件更新，谁先改到谁赢；
 * 有一条没改到（被定时任务刚认领）时 claimedByWorker = true。调用方不靠这个值判断：定时任务也可能在这里的 findMany
 * 之前就认领了（这时找不到它，claimedByWorker 是 false），所以调用方标记之后一律再查一次旧管线在不在跑（挑错复核 F1）；
 * 这个值只用于测试与排查。
 */
export async function supersedeLegacyRetryPending(
  tx: Prisma.TransactionClient,
  orgId: string,
  projectId: string,
): Promise<{ supersededIds: string[]; claimedByWorker: boolean }> {
  const candidates = await tx.tenderAnalysisRun.findMany({
    where: {
      orgId,
      projectId,
      analysisVersion: { not: TENDER_WORKFORCE_ANALYSIS_VERSION },
      status: "FAILED",
      attemptCount: { lt: LEGACY_RETRY_MAX_ATTEMPTS },
    },
    select: { id: true, status: true, analysisVersion: true, attemptCount: true },
  });
  const supersededIds: string[] = [];
  let claimedByWorker = false;
  for (const run of candidates) {
    if (!isLegacyRunRetryPending(run, TENDER_WORKFORCE_ANALYSIS_VERSION)) continue;
    const updated = await tx.tenderAnalysisRun.updateMany({
      where: { id: run.id, status: "FAILED", attemptCount: { lt: LEGACY_RETRY_MAX_ATTEMPTS } },
      data: { status: "SUPERSEDED", leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: null },
    });
    if (updated.count > 0) supersededIds.push(run.id);
    else claimedByWorker = true;
  }
  return { supersededIds, claimedByWorker };
}

/** 本项目有一张招投标作业正在排队或分析中（卡片没有发起按钮的那几种状态；文件提示用，design D13） */
export async function hasWorkforceJobRunning(client: Client, orgId: string, projectId: string): Promise<boolean> {
  const row = await client.agentRun.findFirst({
    where: { ...tenderJobWhere(orgId, projectId), status: { in: [...TENDER_JOB_RUNNING_STATUSES] } },
    select: { id: true },
  });
  return Boolean(row);
}

/**
 * 一键分析在跑（design D5，旧管线发起时查）：本项目的招投标作业处于活跃阻断集；组织关了一键分析时等审批、等人处理不算。
 * 「AI 数字员工分析中」的领域记录不单独算，只看它对应的作业。
 */
export async function findWorkforceBlocking(
  client: Client,
  input: { orgId: string; projectId: string; orgEnabled: boolean },
): Promise<WorkforceBlockingDecision> {
  const jobs = await client.agentRun.findMany({
    where: { ...tenderJobWhere(input.orgId, input.projectId), status: { in: [...TENDER_JOB_BLOCKING_STATUSES] } },
    select: { status: true },
  });
  const analyzing = await client.tenderAnalysisRun.findMany({
    where: {
      orgId: input.orgId,
      projectId: input.projectId,
      analysisVersion: TENDER_WORKFORCE_ANALYSIS_VERSION,
      status: TENDER_AGENT_RUN_STATUS.running,
    },
    select: { idempotencyKey: true },
  });
  const jobIds = analyzing
    .map((r) => jobIdFromWorkforceIdempotencyKey(r.idempotencyKey))
    .filter((id): id is string => Boolean(id));
  const analyzingJobs = jobIds.length
    ? await client.agentRun.findMany({ where: { orgId: input.orgId, id: { in: jobIds } }, select: { id: true, status: true } })
    : [];
  const statusById = new Map(analyzingJobs.map((j) => [j.id, j.status]));
  return decideWorkforceBlocking({
    jobStatuses: jobs.map((j) => j.status),
    analyzingRunJobStatuses: jobIds.map((id) => statusById.get(id) ?? null),
    orgEnabled: input.orgEnabled,
  });
}
