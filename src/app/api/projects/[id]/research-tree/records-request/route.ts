import { NextRequest, NextResponse } from "next/server";
import { requireProjectWriteAccess } from "@/lib/projects/access";
import { isResearchTreeEnabledForOrg } from "@/lib/tender-research-tree/flags";
import { isProcurementSchemaReady } from "@/lib/procurement-records/flags";
import { requireProcurementOrg } from "@/lib/procurement-records/access";
import { researchJobWhere } from "@/lib/tender-research-tree/job-query";
import { loadResearchTreeView, treeJobIdsOf } from "@/lib/tender-research-tree/view";
import { isJurisdictionValue, isRecordsRequestBranchKey } from "@/lib/tender-research-tree/records-request";
import { RECORDS_REQUEST_NOT_READY_ZH, createResearchRecordsRequest } from "@/lib/tender-research-tree/records-request-draft";
import { db } from "@/lib/db";

/**
 * TREE-7 查不到金额就去申请公开：从调研树的往期同标一支起草一张资料申请草稿
 *
 * POST /api/projects/[id]/research-tree/records-request   body: { jobId, branchKey, jurisdiction? }
 *   → 201 { requestId, created: true, url } / 200 { requestId, created: false, url }（本项目已经建过：返回那一张，每个项目一张）
 *
 * 第一步、不带条件地校验项目写权限（失败原样返回）；项目没有组织或调研树开关关着 → 404；采购记录申请没在本环境启用
 * （PROCUREMENT_RECORDS_SCHEMA_READY 关）→ 409；组织成员校验用采购记录申请的 requireProcurementOrg（org_member 以上；
 * 它的响应原样转，只把角色不够那种换成固定中文句）；请求体不对 → 400；jobId 不是本项目最新一棵调研树或它沿用的树 → 404；
 * branchKey 不是往期同标（research_prior_awards）→ 400；jurisdiction 给了但不是采购记录申请的辖区 → 400；中间又起了一棵新树
 * → 409；本项目已经建过 → 返回那一张；这一支没有触发记录 → 409；辖区认不出、又没在对话框里选 → 400。都过了才用采购记录申请
 * 既有的建草稿服务建一张：组织里第一次时它先补默认的申请规则，之后每次只写申请、版本、事件三行与一条审计；不提交、不发邮件、
 * 不建通知 / 任务 / 待批卡。读起草信息出错 → 500（不当成没有触发）。错误只回固定中文句或采购记录申请自己的中文句。
 */

const NOT_FOUND = { error: "未找到" } as const;
const NOT_READY = { error: RECORDS_REQUEST_NOT_READY_ZH, code: "RECORDS_REQUEST_NOT_READY" } as const;
const NOT_MEMBER = { error: "起草资料申请要本组织成员及以上角色，请找组织管理员", code: "ORG_MEMBER_REQUIRED" } as const;
const BAD_BODY = { error: "请求不完整，请刷新后再试" } as const;
const BAD_BRANCH = { error: "只有往期同标一支可以起草资料申请" } as const;
const BAD_JURISDICTION = { error: "辖区写得不对，请刷新后再试" } as const;
const PICK_JURISDICTION = { error: "请先在对话框里选辖区", code: "JURISDICTION_REQUIRED" } as const;
const NO_TREE = { error: "没有这棵调研树，或它已经不是最新的一棵，请刷新后再试" } as const;
const TREE_CHANGED = { error: "已重新读取，请再点一次", code: "TREE_CHANGED" } as const;
const NO_TRIGGER = { error: "这一支没有需要申请公开的记录", code: "NOTHING_TO_REQUEST" } as const;
const FAILED = { error: "起草没有成功，请稍后再试" } as const;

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
    // 原样转；只有「角色不够」那一种（它的句子带英文角色名）换成固定中文句
    const j = (await member.clone().json().catch(() => null)) as { error?: unknown } | null;
    if (member.status === 403 && typeof j?.error === "string" && j.error.startsWith("需要 ")) return NextResponse.json(NOT_MEMBER, { status: 403 });
    return member;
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
  if (!jobId || jobId.length > 100) return NextResponse.json(BAD_BODY, { status: 400 });
  const branchKey = body.branchKey;
  if (!isRecordsRequestBranchKey(branchKey)) return NextResponse.json(BAD_BRANCH, { status: 400 });
  const jurisdiction = body.jurisdiction === undefined || body.jurisdiction === null ? null : body.jurisdiction;
  if (jurisdiction !== null && !isJurisdictionValue(jurisdiction)) return NextResponse.json(BAD_JURISDICTION, { status: 400 });

  try {
    const latest = await db.agentRun.findFirst({
      where: researchJobWhere(orgId, access.project.id),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, metadata: true },
    });
    if (!latest || !treeJobIdsOf(latest.id, latest.metadata).includes(jobId)) {
      return NextResponse.json(NO_TREE, { status: 404 });
    }
    // 触发与预填照读取接口算（同一套纯函数、同样按剔除与核对状态）；读不出来原样抛出 → 500
    const view = await loadResearchTreeView(orgId, access.project.id, { strict: true, orgRole: member.orgRole });
    if (view.job?.id !== latest.id) return NextResponse.json(TREE_CHANGED, { status: 409 });
    const info = view.branches.find((b) => b.key === branchKey)?.recordsRequest ?? null;
    if (info?.existingRequestId && info.existingUrl) {
      return NextResponse.json({ requestId: info.existingRequestId, created: false, url: info.existingUrl }, { status: 200 });
    }
    if (!info || !info.eligible || !info.prefill) return NextResponse.json(NO_TRIGGER, { status: 409 });
    if (!info.prefill.jurisdictionRecognized && jurisdiction === null) return NextResponse.json(PICK_JURISDICTION, { status: 400 });

    const r = await createResearchRecordsRequest({ orgId, userId: access.user.id, projectId: access.project.id, prefill: info.prefill, jurisdiction });
    if (!r.ok) return NextResponse.json({ error: r.message, code: r.code }, { status: r.status });
    return NextResponse.json({ requestId: r.requestId, created: r.created, url: r.url }, { status: r.created ? 201 : 200 });
  } catch {
    return NextResponse.json(FAILED, { status: 500 });
  }
}
