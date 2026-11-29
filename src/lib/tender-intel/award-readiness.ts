/**
 * CHAIN-3d 投标准备度：本项目有没有可用的历史授标记录（只读，找到一条就停）
 *
 * 算：本组织、有效（ACTIVE）、人工确认或系统核实的授标记录，采购方与本项目采购方规范化后相同，或记录挂在本项目上。
 * 不算：
 * - 「待人工复核」「AI 提取·待确认」、已撤回的；
 * - 本项目登记投标结果时自动写入的（最早那条来源的键等于 `own-result:{本项目}` / `tender-result-winner:{本项目}`，
 *   或是基础键后接 `:after:` 的撤回后重记键）——那是这一标自己的结果；
 * - 招标编号与本项目的招标编号规范化后相同的（这一标自己的授标，例如外部情报自动观察到的那条公开授标）。
 * 我方别的项目登记的结果、我方中标都算（这个采购方过去怎么买）。
 *
 * 这个文件会被投标工作区读取带进去，所以只依赖 @/lib/db、./award-flags、./awards（只用招标编号规范化，那个文件本身只依赖这几样）与采购方规范化函数；
 * 两个回灌键前缀写成字面量，测试核对它们与 own-result-backfill.ts 写入的键一致。
 */
import { db } from "@/lib/db";
import { normalizeBuyerName } from "@/lib/corporate-memory/normalize";
import { isT4AwardSchemaReady } from "./award-flags";
import { normalizeSolicitationKey } from "./awards";

export const READINESS_AWARD_STATUS = "ACTIVE";
export const READINESS_AWARD_VERIFIED = ["HUMAN_CONFIRMED", "SYSTEM_VERIFIED"] as const;
/** 本项目自己登记投标结果时写入的来源键前缀（后面接本项目 id） */
export const READINESS_OWN_RESULT_KEY_PREFIXES = ["own-result:", "tender-result-winner:"] as const;
/** 第 1 步按页取（一页里全是本标自己的招标编号时才翻下一页） */
export const READINESS_AWARD_PAGE = 50;

/** 来源键是不是本项目自己登记结果时写的（基础键 `{前缀}{项目}`，或后继键 `{前缀}{项目}:after:{id}`） */
export function isOwnResultKeyOfProject(sourceKey: string, projectId: string): boolean {
  return READINESS_OWN_RESULT_KEY_PREFIXES.some((prefix) => {
    const base = `${prefix}${projectId}`;
    return sourceKey === base || sourceKey.startsWith(`${base}:after:`);
  });
}

type Input = { orgId: string; projectId: string; buyer: string | null; solicitationNumber: string | null };

/**
 * 授标情报开关关 → false、不查。查询出错 → 记一行 warn（不带名称与 id）、按没有：这只是阶段表的一个辅助提示，
 * 不能让投标工作区读写因此出错（按没有是安全的方向：阶段照旧「仅人工」）。
 */
export async function hasAwardRecordsForReadiness(input: Input): Promise<boolean> {
  if (!isT4AwardSchemaReady()) return false;
  try {
    return await findUsableAward(input);
  } catch {
    console.warn("[tender-intel] award readiness unavailable; treated as none");
    return false;
  }
}

async function findUsableAward(input: Input): Promise<boolean> {
  const usable = { orgId: input.orgId, status: READINESS_AWARD_STATUS, verificationStatus: { in: [...READINESS_AWARD_VERIFIED] } };
  const buyerKey = input.buyer?.trim() ? normalizeBuyerName(input.buyer) : "";
  const ownTender = normalizeSolicitationKey(input.solicitationNumber);
  const notOwnTender = (r: { solicitationNumber: string | null }) => !ownTender || normalizeSolicitationKey(r.solicitationNumber) !== ownTender;

  // 第 1 步：采购方相同、且不挂在本项目上的（不可能是本项目登记的结果）；Prisma 的 not 不含空值，空值要单列
  if (buyerKey) {
    let cursor: string | null = null;
    for (;;) {
      const page: Array<{ id: string; solicitationNumber: string | null }> = await db.awardRecord.findMany({
        where: { ...usable, buyerNameNormalized: buyerKey, OR: [{ projectId: null }, { projectId: { not: input.projectId } }] },
        select: { id: true, solicitationNumber: true },
        orderBy: { id: "asc" },
        take: READINESS_AWARD_PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (page.some(notOwnTender)) return true;
      if (page.length < READINESS_AWARD_PAGE) break;
      cursor = page[page.length - 1].id;
    }
  }

  // 第 2 步：挂在本项目上的（每个项目只有几条）：剔除本标自己的招标编号，再按最早那条来源剔除本项目登记的结果
  const own = (await db.awardRecord.findMany({ where: { ...usable, projectId: input.projectId }, select: { id: true, solicitationNumber: true } })).filter(notOwnTender);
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
