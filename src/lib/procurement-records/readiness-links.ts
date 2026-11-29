/**
 * CHAIN-3d 投标准备度：本项目有没有关联的历史采购（只读，找到一条就停）
 *
 * 算：本组织、本项目在「历史采购与资料申请」里关联的、关系为「前序」或「相关历史」的采购；「当前」是这一标自己的公告，不算。
 * 采购记录开关（PROCUREMENT_RECORDS_SCHEMA_READY）关时不查库、按没有；查询出错也按没有（记一行 warn）。
 *
 * 这个文件会被投标工作区读取带进去，所以只依赖 @/lib/db 与 ./flags。
 */
import { db } from "@/lib/db";
import { isProcurementSchemaReady } from "./flags";

export const READINESS_HISTORY_RELATIONS = ["PREDECESSOR", "RELATED_HISTORY"] as const;

export async function hasHistoryProcurementLinkForReadiness(input: { orgId: string; projectId: string }): Promise<boolean> {
  if (!isProcurementSchemaReady()) return false;
  try {
    const row = await db.procurementTenderLink.findFirst({
      where: { orgId: input.orgId, projectId: input.projectId, relation: { in: [...READINESS_HISTORY_RELATIONS] } },
      select: { id: true },
    });
    return row !== null;
  } catch {
    // 只是阶段表的辅助提示：出错记一行（不带 id）、按没有，不让投标工作区等读取因此出错
    console.warn("[procurement-records] history link readiness unavailable; treated as none");
    return false;
  }
}
