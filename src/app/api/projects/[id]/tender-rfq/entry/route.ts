/**
 * GET /api/projects/[id]/tender-rfq/entry（W-1）
 *
 * 「问供应商要价」按钮的一切前置信息：能不能发 / 为什么 / 去哪解决、可选供应商、默认条款、将发出的内容摘要、
 * 本项目待批的发送卡与催单 / 追问卡（附能否原地批与每封正文）、引擎发出的轮次耗时、自动进表说明。
 * 零副作用：不建轮次、不建审批卡、不发信。
 *
 * BIDPAGE-2：新页面开关对本组织开着时，可选名单并进本项目在用的供应商，多给 `bidPage.hasCloseDate`，说明与出路里的
 * 「「需求」」写成「「招标要求」」；开关关着时响应与本功能之前逐字相同。
 */

import { NextRequest, NextResponse } from "next/server";
import { isBidPageV2EnabledForOrg } from "@/lib/bid-page-v2/flags";
import { isActiveOrgMemberOrSuper } from "@/lib/bid-page-v2/sourcing/amounts-gate";
import { requirementsTabCopyV2 } from "@/lib/bid-page-v2/sourcing/copy";
import { draftRfqZh, noGoZh } from "@/lib/bid-page-v2/zh-copy/rewrite";
import { requireProjectReadAccess } from "@/lib/projects/access";
import { loadRfqWebEntry } from "@/lib/tender-rfq/web-entry";
import { loadRfqApprovalInfo, loadRfqSendEmails } from "@/lib/tender-rfq/web-entry-approval";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const { id: projectId } = await params;
  const access = await requireProjectReadAccess(request, projectId);
  if (access instanceof NextResponse) return access;

  const orgId = access.project.orgId;
  if (!orgId) return NextResponse.json({ available: false, reason: "not_tender" });

  const bidPageV2 = isBidPageV2EnabledForOrg(orgId);
  // 并进本项目的供应商只给组织在职成员（或超级管理员）：已离开组织、项目成员记录还在的人不多看到这些供应商的邮箱
  const entry = await loadRfqWebEntry({ projectId, orgId, userId: access.user.id, ...(bidPageV2 && isActiveOrgMemberOrSuper(access) ? { includeProjectSuppliers: true } : {}) });
  if (!entry.available) return NextResponse.json(entry);

  // 发送卡与催单卡（T-1）一起补：能否原地批 + 每封正文
  const actionIds = [...entry.pendingSends.map((p) => p.actionId), ...entry.pendingChases.map((c) => c.actionId)];
  const [approvals, emails] = await Promise.all([
    loadRfqApprovalInfo(request, access.user, orgId, actionIds),
    loadRfqSendEmails(orgId, actionIds),
  ]);

  const body = {
    ...entry,
    pendingSends: entry.pendingSends.map((p) => ({
      ...p,
      approval: approvals[p.actionId] ?? null,
      emails: emails[p.actionId] ?? [],
    })),
    pendingChases: entry.pendingChases.map((c) => ({
      ...c,
      approval: approvals[c.actionId] ?? null,
      emails: emails[c.actionId] ?? [],
    })),
  };
  if (!bidPageV2) return NextResponse.json(body);
  return NextResponse.json({
    ...body,
    state: {
      ...body.state,
      message: requirementsTabCopyV2(body.state.message),
      action: body.state.action ? { ...body.state.action, label: requirementsTabCopyV2(body.state.action.label) } : null,
      // BIDPAGE-8：提醒里不写「No-Go」、「问供应商要价」写成新页面上的按钮名「起草询价」（这个接口只给网页；Muse 不走这条路，不变）
      warnings: body.state.warnings.map((w) => draftRfqZh(noGoZh(requirementsTabCopyV2(w)))),
    },
    ...(body.decisionNoGoZh ? { decisionNoGoZh: draftRfqZh(noGoZh(body.decisionNoGoZh)) } : {}),
    bidPage: { hasCloseDate: !!access.project.closeDate },
  });
}
