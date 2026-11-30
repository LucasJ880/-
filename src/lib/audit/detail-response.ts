/**
 * GET /api/audit-logs/[id] 的实现：审计日志详情（含 beforeData / afterData）。路由文件只转调这里
 * （FIX-26 交叉验证 X3：授权判定留可注入的口子，测试里能造「授权查询出错」看「暂时无法确认」那句）。
 *
 * 权限收敛：必须验证该日志的 orgId/projectId 归属（平台超级管理员、组织管理员、该项目的 project_admin）。
 * FIX-26（FIX-25 安全审查 S1）：原有权限检查之后，只对本 change 管的行（带项目，或目标类型在项目财务名单里，见
 * src/lib/audit/redact-finance.ts 的 auditRowInFinanceScope）再判财务查看权（带项目时按该项目的负责人，不带项目时只认平台超级管理员与
 * 持组织范围财务键的人）。不带项目、又不在名单里的设置类审计（销售报价折扣设置、营销经济模型等）对能读的人原样返回，不查财务查看权。
 * 没有财务查看权的人 beforeData / afterData 里成本、毛利、落地价类的键置 null，有值被置空时响应带 costHidden、被置空的键路径与界面那句
 * （按原因换句；不带项目的记录不写「请找项目负责人」）；Muse 账本行（compare / price_scenario）回复确实带落地价时，回复正文与附件整段替换、
 * 用户原话换成「（已隐藏）」。有的人、不在范围里的行返回与改动前逐字节相同。
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/guards";
import { isSuperAdmin, hasOrgRole } from "@/lib/rbac/roles";
import { getOrgMembership, getProjectMembership } from "@/lib/auth";
import { db } from "@/lib/db";
import { resolveFinanceHintReason, resolveFinancePrivilege, resolveFinanceViewSafe } from "@/lib/project-finance/access";
import { auditCostHiddenHintZh, auditRowInFinanceScope, redactAuditFinance, redactMuseLedger } from "@/lib/audit/redact-finance";

export type AuditLogDetailDeps = {
  /** 组织范围财务键的查询（默认 resolveFinancePrivilege；测试传一个会抛错的，看授权查询出错时的收紧与那句话） */
  resolveFinance?: typeof resolveFinancePrivilege;
};

export async function auditLogDetailResponse(request: NextRequest, id: string, deps: AuditLogDetailDeps = {}): Promise<NextResponse> {
  const auth = await requireAuth(request);
  if (auth instanceof NextResponse) return auth;
  const { user } = auth;

  const log = await db.auditLog.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
  });

  if (!log) {
    return NextResponse.json({ error: "审计日志不存在" }, { status: 404 });
  }

  // ---- 权限校验 ----

  if (!isSuperAdmin(user.role)) {
    // 必须与该日志的 orgId 有关联
    if (!log.orgId) {
      return NextResponse.json({ error: "无权查看该审计日志" }, { status: 403 });
    }

    const membership = await getOrgMembership(user.id, log.orgId);
    if (!membership || membership.status !== "active") {
      return NextResponse.json({ error: "无权查看该审计日志" }, { status: 403 });
    }

    // org_admin 可查看组织内所有日志
    if (!hasOrgRole(membership.role, "org_admin")) {
      // 非 org_admin 需要是该项目的 project_admin
      if (!log.projectId) {
        return NextResponse.json(
          { error: "需要组织管理员权限查看此日志" },
          { status: 403 }
        );
      }
      const pm = await getProjectMembership(user.id, log.projectId);
      if (!pm || pm.status !== "active" || pm.role !== "project_admin") {
        return NextResponse.json(
          { error: "需要项目管理员权限查看此日志" },
          { status: 403 }
        );
      }
    }
  }

  const beforeData: unknown = log.beforeData ? JSON.parse(log.beforeData) : null;
  const afterData: unknown = log.afterData ? JSON.parse(log.afterData) : null;
  const logBody = (before: unknown, after: unknown) => ({
    id: log.id,
    orgId: log.orgId,
    projectId: log.projectId,
    action: log.action,
    targetType: log.targetType,
    targetId: log.targetId,
    beforeData: before,
    afterData: after,
    ip: log.ip,
    userAgent: log.userAgent,
    createdAt: log.createdAt,
    user: log.user,
  });

  // ---- 财务查看权（FIX-26）：只管带项目的行与项目财务名单里的行 ----
  if (!auditRowInFinanceScope(log)) {
    return NextResponse.json({ log: logBody(beforeData, afterData) });
  }
  const projectOwnerId = log.projectId
    ? (await db.project.findUnique({ where: { id: log.projectId }, select: { ownerId: true } }))?.ownerId ?? null
    : null;
  const finance = await resolveFinanceViewSafe(user, log.orgId, projectOwnerId, deps.resolveFinance);
  if (finance.canReadAll) {
    return NextResponse.json({ log: logBody(beforeData, afterData) });
  }

  const muse = redactMuseLedger({ targetType: log.targetType, action: log.action, beforeData, afterData });
  const before = redactAuditFinance(muse.beforeData, "beforeData");
  const after = redactAuditFinance(muse.afterData, "afterData");
  const redactedPaths = [...muse.beforePaths, ...before.paths, ...muse.afterPaths, ...after.paths];
  if (redactedPaths.length === 0) return NextResponse.json({ log: logBody(before.value, after.value) });
  const reason = finance.unconfirmed ? "unconfirmed" : log.projectId ? await resolveFinanceHintReason(finance, projectOwnerId) : undefined;
  return NextResponse.json({
    log: logBody(before.value, after.value),
    costHidden: true,
    redactedPaths,
    costHiddenHint: auditCostHiddenHintZh({ hasProject: !!log.projectId, reason }),
  });
}
