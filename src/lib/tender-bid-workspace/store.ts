/**
 * TI-4a 投标工作区存取（BidIntelligenceRoom.summaryJson.bidWorkspace；零 schema）
 *
 * 保存 = 事务里锁住该项目的情报室行 → 读出 JSON → 只替换自己的键 → 写回 → 写审计。
 * 同一 JSON 位里其它功能的内容原样保留；分块保存按块合并；并发保存不丢改动。
 * 这里只有非财务内容（见 contract.ts 文件头）。
 */
import { Prisma } from "@prisma/client";
import { patchRoomSummaryTx } from "@/lib/tender-room/summary-json";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit/logger";
import { BID_WORKSPACE_KEY, blocksIn, mergeWorkspace, readStoredWorkspace, type SaveWorkspaceRequest, type StoredWorkspace } from "./contract";
import type { WorkspaceContext } from "./workspace-view";
import { isSubmissionRecordEnabledForOrg } from "@/lib/tender-submission/flags";
import { loadSubmissionForReadiness } from "@/lib/tender-submission/read";
import { hasImportLeadsForReadiness } from "@/lib/tender-import-leads/readiness-count";
import { hasAwardRecordsForReadiness } from "@/lib/tender-intel/award-readiness";
import { hasHistoryProcurementLinkForReadiness } from "@/lib/procurement-records/readiness-links";

export const BID_WORKSPACE_AUDIT_ACTION = "tender.bid_workspace.update" as const;
export const BID_WORKSPACE_AUDIT_TARGET = "tender_bid_workspace" as const;

export async function loadWorkspace(projectId: string): Promise<StoredWorkspace | null> {
  const room = await db.bidIntelligenceRoom.findUnique({ where: { projectId }, select: { summaryJson: true } });
  return readStoredWorkspace(room?.summaryJson);
}

/** 读取结果要用到的项目事实：截标时间、我方名称、文件数、已报价的供应商行数、提交记录（FLOW-H4c）、有没有导入的进口记录（CHAIN-3b）、有没有历史授标或采购记录（CHAIN-3d）。 */
/**
 * CHAIN-3d「历史授标或采购记录」这份材料查哪些来源（必填，逼每个调用方想清楚）：
 * - `awards_and_links`：本组织的授标记录（跨项目的信息）+ 本项目关联的历史合同。只给平台超级管理员与本组织有效成员。
 * - `links_only`：只查本项目关联的历史合同。已被移出组织、但项目成员关系还在的人照样能读工作区，
 *   不能借阶段表看出「本组织有这个采购方的已确认授标」。
 * - `none`：都不查（成本核算、「下一步」与投标页摘要不看阶段表，用不上这份材料）。
 */
export type WorkspaceHistorySources = "awards_and_links" | "links_only" | "none";

export async function loadWorkspaceContext(projectId: string, orgId: string, now: Date, opts: { historySources: WorkspaceHistorySources }): Promise<WorkspaceContext> {
  const [project, org, documentCount, quotedSupplierCount, hasImportLeads, hasHistoryProcurement] = await Promise.all([
    db.project.findUnique({ where: { id: projectId }, select: { closeDate: true, dueDate: true, submittedAt: true, clientOrganization: true, solicitationNumber: true } }),
    db.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
    db.projectDocument.count({ where: { projectId } }),
    db.inquiryItem.count({ where: { inquiry: { projectId }, status: "quoted" } }),
    hasImportLeadsForReadiness({ orgId, projectId }),
    opts.historySources === "none" ? Promise.resolve(false) : hasHistoryProcurementLinkForReadiness({ orgId, projectId }),
  ]);
  // CHAIN-3d：授标那一半要用项目的采购方与招标编号，所以在项目查询之后；已有历史合同关联、或不是 awards_and_links 时不查
  const hasAwardRecords =
    hasHistoryProcurement ||
    (opts.historySources === "awards_and_links" &&
      (await hasAwardRecordsForReadiness({ orgId, projectId, buyer: project?.clientOrganization ?? null, solicitationNumber: project?.solicitationNumber ?? null })));
  const closing = project?.closeDate ?? project?.dueDate ?? null;
  // FLOW-H4c：截标之后，可投标判定要看提交记录（与项目当前提交时间对得上的那条的回执编号）；截标之前用不到，不查
  const afterClosing = !!closing && now.getTime() >= closing.getTime();
  const submission = afterClosing ? await loadSubmissionForReadiness({ projectId, orgId, submittedAt: project?.submittedAt ?? null }) : null;
  return {
    now,
    closingAtIso: closing ? closing.toISOString() : null,
    ownNames: org?.name ? [org.name] : [],
    documentCount,
    quotedSupplierCount,
    submission,
    submissionRecordEnabled: isSubmissionRecordEnabledForOrg(orgId),
    hasAwardRecords,
    hasImportLeads,
  };
}

async function ensureRoom(projectId: string, orgId: string): Promise<void> {
  try {
    await db.bidIntelligenceRoom.upsert({ where: { projectId }, create: { orgId, projectId }, update: {}, select: { id: true } });
  } catch (err) {
    // 两个请求同时首次建行：另一个已经建好，继续即可
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }
}

/**
 * 分块保存。orgId 与 userId 必须来自服务端（项目记录与登录会话），不取自请求内容。
 */
export async function saveWorkspaceBlocks(input: {
  projectId: string;
  orgId: string;
  userId: string;
  request: SaveWorkspaceRequest;
  now?: Date;
}): Promise<StoredWorkspace> {
  const now = input.now ?? new Date();
  await ensureRoom(input.projectId, input.orgId);
  return db.$transaction(async (tx) => {
    // FIX-11：与报价引擎、报价表助手拿同一把项目行锁（原来锁的是房间行，报价同步读房间时不锁它，仍会把价格表冲掉）；
    // 锁住后重读，只设 bidWorkspace
    let next!: StoredWorkspace;
    const written = await patchRoomSummaryTx(tx, {
      projectId: input.projectId,
      patch: (latest) => {
        next = mergeWorkspace(readStoredWorkspace(latest), input.request, input.userId, now);
        return { set: { [BID_WORKSPACE_KEY]: next } };
      },
    });
    if (!written) throw new Error("bid workspace room missing");
    const room = { id: written.roomId };
    await writeAuditLog(tx, {
      userId: input.userId,
      orgId: input.orgId,
      projectId: input.projectId,
      action: BID_WORKSPACE_AUDIT_ACTION,
      targetType: BID_WORKSPACE_AUDIT_TARGET,
      targetId: room.id,
      // 只记改了哪几块与规模，不记内容、不记任何金额
      afterData: { blocks: blocksIn(input.request), lineCount: next.priceSchedule.lines.length, addendaCount: next.addenda.length, hasDocumentHolders: !!next.documentHolders },
    });
    return next;
  });
}
