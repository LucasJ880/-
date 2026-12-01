"use client";

/**
 * Tab 2「招标要求」— Requirement + Evidence + Compliance 同一工作空间（T1A）。
 * FIX-22：要求只在投标合规矩阵一处列出。从上到下：分析运行状态条 → 分析面板的进度部分 →
 * 投标合规矩阵（经面板的插槽挂载，与面板读同一次分析）→ 收起的风险 / 澄清问题 / 中文分析 / 来源 →
 * 「标书条款（调研树）」卡片（TREE-3，仍在矩阵之后）→ 正式澄清（RFI）。
 */

import { useState } from "react";
import { FileQuestion } from "lucide-react";
import { TenderAnalysisPanel } from "@/components/tender-analysis/analysis-panel";
import { BidFitMatrixCard } from "@/components/tender-analysis/bid-fit-matrix-card";
import { ResearchClausesCard } from "@/components/tender-analysis/research-clauses-card";
import { AnalysisProgressBanner } from "@/components/tender-analysis/analysis-progress-banner";
import { ProjectQuestionDialog } from "@/components/project-question/project-question-dialog";
import { ProjectQuestionStatusList } from "@/components/project-question/project-question-status-list";

interface RequirementsTabProps {
  projectId: string;
  canManage: boolean;
  projectStatus: string;
}

export function RequirementsTab({ projectId, canManage, projectStatus }: RequirementsTabProps) {
  const [showQuestionDialog, setShowQuestionDialog] = useState(false);

  return (
    <div className="space-y-6">
      <AnalysisProgressBanner projectId={projectId} showDetailLink={false} />

      {/* 进度部分 → 投标合规矩阵（已有/可开发/需Partner/需RFI/No-Go；面板拿到最新一条就交给插槽）→ 收起的其余分区 */}
      <TenderAnalysisPanel
        projectId={projectId}
        sections={["risks", "clarifications", "report", "sources"]}
        initialTab="risks"
        collapseSections
        renderMatrixSlot={(slot) => <BidFitMatrixCard projectId={projectId} canManage={canManage} {...slot} />}
      />

      {/* TREE-3：调研树条款员的结论（只读；开关关或还没有调研树时不显示）。在投标合规矩阵之后 */}
      <ResearchClausesCard projectId={projectId} />

      {/* 正式澄清（RFI） */}
      {canManage && projectStatus !== "abandoned" && (
        <div className="rounded-xl border border-border bg-card-bg p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileQuestion size={16} className="text-accent" />
              <h3 className="text-sm font-semibold">正式澄清（RFI）</h3>
              <span className="hidden text-xs text-muted sm:inline">向业主/GC/顾问发送澄清邮件</span>
            </div>
            <button
              type="button"
              onClick={() => setShowQuestionDialog(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:bg-accent-hover"
            >
              <FileQuestion size={12} />向业主提问
            </button>
          </div>
          <p className="mt-1 text-xs text-muted sm:hidden">向业主/GC/顾问发送澄清邮件</p>
          {/* FB-15：已发问题生命周期 + 业主答复证据 + 手动检索兜底 */}
          <ProjectQuestionStatusList projectId={projectId} />
        </div>
      )}
      <ProjectQuestionDialog
        projectId={projectId}
        open={showQuestionDialog}
        onOpenChange={setShowQuestionDialog}
        onSent={() => setShowQuestionDialog(false)}
      />
    </div>
  );
}
