/**
 * 直接问采购方（TREE-8）的取数：只读，不写任何数据、不调模型、不发任何东西。
 *
 * - `loadBuyerQuestionView`：读取接口（view.ts）在往期同标一支上挂的那一条。先按每支一行与核对视图的记录判触发（纯函数）；
 *   触发了才读项目的提问截止日、招标编号、项目名与最新一次分析的关键事实（提问截止日、招标编号）。
 * - `researchBuyerQuestionForRfi`：RFI 问题清单导出（generate-docs.ts 的 owner_clarification）用的那一条：开关对该组织关、
 *   没有调研树、不触发或过了截止日 → null（导出与没有本功能时一致）；读调研树出错也是 null（不让导出失败）。
 * 两处取的是同一个读取（最新一棵调研树，含沿用），同一天算出来的一定一样。
 */

import { db } from "@/lib/db";
import { readCriticalFactSlot } from "@/lib/tender-rfq/round-pure";
import { isResearchTreeEnabledForOrg } from "./flags";
import {
  BUYER_QUESTION_BRANCH_KEYS,
  buyerQuestionRfiInputOf,
  buyerQuestionTriggered,
  buyerQuestionViewOf,
  questionDeadlineOf,
  tenderNumberOf,
  type BuyerQuestionRecordInput,
  type ResearchBuyerQuestionView,
} from "./buyer-question";

/** 分析结果里与 RFI 导出取的是同一种（最新一次待审 / 已批准的分析） */
const ANALYSIS_STATUSES = ["REVIEW_REQUIRED", "APPROVED"];

function slotText(summaryJson: unknown, type: string): string | null {
  const s = readCriticalFactSlot(summaryJson ?? null, type);
  return s && "text" in s ? s.text : null;
}

export async function loadBuyerQuestionView(input: {
  orgId: string;
  projectId: string;
  /** 每支一行（往期同标那一行带它自己交回的记录号） */
  rows: ReadonlyArray<{ key: string; status: string; recordIds?: ReadonlyArray<string> }>;
  records: ReadonlyArray<BuyerQuestionRecordInput>;
  /** 核对视图还在查 */
  verifyInProgress: boolean;
  now: Date;
}): Promise<ResearchBuyerQuestionView | null> {
  const triggered = buyerQuestionTriggered({
    prior: input.rows.find((r) => r.key === BUYER_QUESTION_BRANCH_KEYS.priorAwards) ?? null,
    records: input.records,
    verifyInProgress: input.verifyInProgress,
  });
  if (!triggered) return null;
  const project = await db.project.findFirst({
    where: { id: input.projectId, orgId: input.orgId },
    select: { name: true, solicitationNumber: true, questionCloseDate: true },
  });
  if (!project) return null;
  const run = await db.tenderAnalysisRun.findFirst({
    where: { projectId: input.projectId, orgId: input.orgId, status: { in: ANALYSIS_STATUSES } },
    orderBy: { createdAt: "desc" },
    select: { summaryJson: true },
  });
  const deadline = questionDeadlineOf({
    projectQuestionCloseDate: project.questionCloseDate,
    analysisQuestionDeadline: slotText(run?.summaryJson, "question_deadline"),
  });
  return buyerQuestionViewOf({
    triggered,
    deadline,
    now: input.now,
    tenderNumber: tenderNumberOf(project.solicitationNumber, slotText(run?.summaryJson, "tender_number")),
    projectName: project.name,
  });
}

export async function researchBuyerQuestionForRfi(
  orgId: string | null | undefined,
  projectId: string,
  now: Date = new Date(),
): Promise<{ questionZh: string; whyZh: string; questionEn: string } | null> {
  if (!orgId || !isResearchTreeEnabledForOrg(orgId)) return null;
  try {
    // 读取接口在 view.ts 里（它也引本文件的 loadBuyerQuestionView）：用到时再引，免得两个文件互相静态引用
    const { loadResearchTreeView } = await import("./view");
    const view = await loadResearchTreeView(orgId, projectId, { now });
    const prior = view.branches.find((r) => r.key === BUYER_QUESTION_BRANCH_KEYS.priorAwards);
    return buyerQuestionRfiInputOf(prior?.buyerQuestion ?? null);
  } catch (e) {
    // 只写固定文字与错误类名，不写错误内容（可能带着项目资料或查询参数）
    console.warn(`[research-buyer-question] 读调研树没有成功，RFI 问题清单不加这一条（${e instanceof Error ? e.name : typeof e}）`);
    return null;
  }
}
