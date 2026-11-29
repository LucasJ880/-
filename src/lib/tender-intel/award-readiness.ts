/**
 * CHAIN-3d 投标准备度：本项目有没有可用的历史授标记录（只读，找到一条就停）
 *
 * 算：本组织、有效（ACTIVE）、已确认（人工确认 / 系统核实）的授标记录，采购方与本项目采购方规范化后相同，或记录挂在本项目上。
 * 不算：待复核、AI 抽取未确认、已撤回；以及由本项目自己的项目结果回灌写入的记录（最早那条来源的键是
 * `own-result:{本项目}` 或 `tender-result-winner:{本项目}`，含撤回后重记的后继键 `…:after:{id}`）——那是这一标自己的结果，不是它的历史。
 * 我方别的项目回灌的结果、我方中标都算（这个采购方过去怎么买）。
 *
 * 这个文件会被投标工作区读取（以及成本核算接口、项目页「下一步」卡）带进去，所以只依赖 @/lib/db、./award-flags 与规范化函数；
 * 两个回灌键前缀写成字面量，测试核对它们与 own-result-backfill.ts 写入的键一致。
 */
import { db } from "@/lib/db";
import { normalizeBuyerName } from "@/lib/corporate-memory/normalize";
import { isT4AwardSchemaReady } from "./award-flags";

export const READINESS_AWARD_STATUS = "ACTIVE";
export const READINESS_AWARD_VERIFIED = ["HUMAN_CONFIRMED", "SYSTEM_VERIFIED"] as const;
/** 本项目自己的项目结果回灌写入的来源键前缀（后面接本项目 id） */
export const READINESS_OWN_RESULT_KEY_PREFIXES = ["own-result:", "tender-result-winner:"] as const;

/** 来源键是不是本项目自己的结果回灌写的（基础键 `{前缀}{项目}`，或后继键 `{前缀}{项目}:after:{id}`） */
export function isOwnResultKeyOfProject(sourceKey: string, projectId: string): boolean {
  return READINESS_OWN_RESULT_KEY_PREFIXES.some((prefix) => {
    const base = `${prefix}${projectId}`;
    return sourceKey === base || sourceKey.startsWith(`${base}:after:`);
  });
}

/**
 * 授标情报开关关 → false、不查。查询出错 → 记一行 warn（不带名称与 id）、按没有：这只是阶段表的一个辅助提示，
 * 不能让投标工作区读写、成本核算、「下一步」卡与投标页摘要因此出错（按没有是安全的方向：阶段照旧「仅人工」）。
 */
export async function hasAwardRecordsForReadiness(input: { orgId: string; projectId: string; buyer: string | null }): Promise<boolean> {
  if (!isT4AwardSchemaReady()) return false;
  try {
    return await findUsableAward(input);
  } catch {
    console.warn("[tender-intel] award readiness unavailable; treated as none");
    return false;
  }
}

async function findUsableAward(input: { orgId: string; projectId: string; buyer: string | null }): Promise<boolean> {
  const usable = { orgId: input.orgId, status: READINESS_AWARD_STATUS, verificationStatus: { in: [...READINESS_AWARD_VERIFIED] } };
  const buyerKey = input.buyer?.trim() ? normalizeBuyerName(input.buyer) : "";

  // 第 1 步：采购方相同、且不挂在本项目上的（不可能是本项目的回灌）；Prisma 的 not 不含空值，空值要单列
  if (buyerKey) {
    const hit = await db.awardRecord.findFirst({
      where: { ...usable, buyerNameNormalized: buyerKey, OR: [{ projectId: null }, { projectId: { not: input.projectId } }] },
      select: { id: true },
    });
    if (hit) return true;
  }

  // 第 2 步：挂在本项目上的（每个项目只有几条）：按最早那条来源剔除本项目自己的结果回灌
  const own = await db.awardRecord.findMany({ where: { ...usable, projectId: input.projectId }, select: { id: true } });
  if (!own.length) return false;
  const sources = await db.awardRecordSource.findMany({
    where: { orgId: input.orgId, awardRecordId: { in: own.map((r) => r.id) } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { awardRecordId: true, sourceKey: true },
  });
  const first = new Map<string, string>();
  for (const s of sources) if (!first.has(s.awardRecordId)) first.set(s.awardRecordId, s.sourceKey);
  return own.some((r) => !isOwnResultKeyOfProject(first.get(r.id) ?? "", input.projectId));
}
