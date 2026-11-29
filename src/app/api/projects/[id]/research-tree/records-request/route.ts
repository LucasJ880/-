import { NextRequest, NextResponse } from "next/server";
import { requireProjectWriteAccess } from "@/lib/projects/access";
import { isResearchTreeEnabledForOrg } from "@/lib/tender-research-tree/flags";
import { isProcurementSchemaReady } from "@/lib/procurement-records/flags";
import { requireProcurementOrg } from "@/lib/procurement-records/access";
import { researchJobWhere } from "@/lib/tender-research-tree/job-query";
import { loadResearchTreeView, treeJobIdsOf } from "@/lib/tender-research-tree/view";
import { isRecordsRequestBranchKey } from "@/lib/tender-research-tree/records-request";
import { createResearchRecordsRequest } from "@/lib/tender-research-tree/records-request-draft";
import { db } from "@/lib/db";

/**
 * TREE-7 查不到金额就去申请公开：从调研树的一支起草一张资料申请草稿
 *
 * POST /api/projects/[id]/research-tree/records-request   body: { jobId, branchKey }
 *   → 201 { requestId, created: true, url } / 200 { requestId, created: false, url }（同一棵树同一支已经建过：返回那一张）
 *
 * 第一步、不带条件地校验项目写权限（失败原样返回）；项目没有组织或调研树开关关着 → 404；采购记录申请没在本环境启用
 * （PROCUREMENT_RECORDS_SCHEMA_READY 关）→ 409；不是本组织 org_member 以上 → 403（与采购记录申请建草稿同一门槛）；
 * jobId 不是本项目最新一棵调研树或它沿用的树 → 404；branchKey 不是往期同标（research_prior_awards）→ 400；这一支没有
 * 触发记录 → 409。
 * 都过了才用采购记录申请既有的建草稿服务建一张草稿：只写申请、版本、事件三行与一条审计，不提交、不发邮件、
 * 不建通知 / 任务 / 待批卡。错误只回固定的中文句或采购记录申请自己的中文句，不带原始错误文本。
 */

const NOT_FOUND = { error: "未找到" } as const;
const NOT_READY = { error: "采购记录申请还没在本环境启用", code: "RECORDS_REQUEST_NOT_READY" } as const;
const NOT_MEMBER = { error: "只有本组织的成员可以起草资料申请", code: "ORG_MEMBER_REQUIRED" } as const;
const BAD_BODY = { error: "无效的请求体" } as const;
const BAD_JOB = { error: "请求里缺少这棵调研树的编号，或编号不对" } as const;
const BAD_BRANCH = { error: "只有往期同标一支可以起草资料申请" } as const;
const NO_TREE = { error: "没有这棵调研树，或它已经不是最新的一棵，请刷新后再试" } as const;
const TREE_CHANGED = { error: "调研树刚刚更新了，请刷新后再试", code: "TREE_CHANGED" } as const;
const NO_TRIGGER = { error: "这一支没有需要申请公开的记录", code: "NOTHING_TO_REQUEST" } as const;
const FAILED = { error: "起草没有成功，请稍后重试" } as const;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectWriteAccess(request, id);
  if (access instanceof NextResponse) return access;

  const orgId = access.project.orgId;
  if (!orgId || !isResearchTreeEnabledForOrg(orgId)) {
    return NextResponse.json(NOT_FOUND, { status: 404 });
  }
  // 采购记录申请没启用：不碰它的表
  if (!isProcurementSchemaReady()) {
    return NextResponse.json(NOT_READY, { status: 409 });
  }
  const member = await requireProcurementOrg(access.user, orgId, "org_member");
  if (member instanceof NextResponse) {
    return NextResponse.json(NOT_MEMBER, { status: 403 });
  }

  const raw = await request.text().catch(() => "");
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(BAD_BODY, { status: 400 });
  }
  const jobId = typeof body.jobId === "string" ? body.jobId.trim() : "";
  if (!jobId || jobId.length > 100) return NextResponse.json(BAD_JOB, { status: 400 });
  const branchKey = body.branchKey;
  if (!isRecordsRequestBranchKey(branchKey)) return NextResponse.json(BAD_BRANCH, { status: 400 });

  try {
    const latest = await db.agentRun.findFirst({
      where: researchJobWhere(orgId, access.project.id),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, metadata: true },
    });
    if (!latest || !treeJobIdsOf(latest.id, latest.metadata).includes(jobId)) {
      return NextResponse.json(NO_TREE, { status: 404 });
    }
    // 触发与预填照读取接口算（同一套纯函数、同样按剔除与核对状态）；中间又起了一棵新树 → 请人刷新
    const view = await loadResearchTreeView(orgId, access.project.id);
    if (view.job?.id !== latest.id) return NextResponse.json(TREE_CHANGED, { status: 409 });
    const info = view.branches.find((b) => b.key === branchKey)?.recordsRequest ?? null;
    if (!info) return NextResponse.json(NO_TRIGGER, { status: 409 });

    const r = await createResearchRecordsRequest({ orgId, userId: access.user.id, projectId: access.project.id, branchKey, view: info });
    if (!r.ok) return NextResponse.json({ error: r.message, code: r.code }, { status: r.status });
    return NextResponse.json({ requestId: r.requestId, created: r.created, url: r.url }, { status: r.created ? 201 : 200 });
  } catch {
    return NextResponse.json(FAILED, { status: 500 });
  }
}
