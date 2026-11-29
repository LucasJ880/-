import { NextRequest, NextResponse } from "next/server";
import { requireProjectReadAccess, requireProjectWriteAccess } from "@/lib/projects/access";
import { isResearchTreeEnabledForOrg } from "@/lib/tender-research-tree/flags";
import { OPEN_RESEARCH_STATUSES, researchJobWhere, startResearchTree } from "@/lib/tender-research-tree/start";
import { isRerunBranchKey, type RerunBranchKey } from "@/lib/tender-research-tree/graph";
import { cancelAgentRun } from "@/lib/agent-runtime/run";
import { loadResearchTreeView, loadTreeRecordKeys } from "@/lib/tender-research-tree/view";
import { setRecordExcluded } from "@/lib/tender-research-tree/exclusions";
import { db } from "@/lib/db";

/**
 * TREE-2 情报调研树 — 人发起
 *
 * POST /api/projects/[id]/research-tree   body（可省略）: { action?: "start", requestId?: string }
 *   → { jobId, reused, status }
 *
 * 第一步、不带条件地校验项目写权限（发起会花模型与搜索的钱，口径同一键分析的发起）；项目没有组织或开关对该组织
 * 关着 → 404，不建 Job、不发任何外部请求；只收招投标项目（否则 409）。
 *
 * TREE-4 人工剔除与恢复（同一个接口、同样第一步校验写权限、开关关 404）：
 *   body: { action: "exclude_record", jobId, recordId, reason? } / { action: "restore_record", jobId, recordId }
 *   → { changed, excluded }；Job 不是本项目的调研 Job、记录号不在这棵树里 → 404「没有这条记录」
 *
 * TREE-5 重新查一支与停止（同样第一步校验写权限、开关关 404）：
 *   body: { action: "rerun_branch", jobId, branchKey, requestId? } → { jobId, reused, status }：建一棵重查树（只跑这一支与
 *     受它影响的步骤，其余沿用）；jobId 不是本项目的调研树 → 404「没有这棵调研树」；不是最新的一棵 → 409；有在查的树 → 复用它
 *   body: { action: "cancel", jobId } → { cancelled, jobId }：只停本项目在查的调研 Job（不是 → 404「没有这棵在查的调研」）
 *
 * TREE-3 情报调研树 — 读取（只读）；TREE-5 加每支一行（branches）、树干结论（summary）、Job 的结束时间与重查树信息
 *
 * GET /api/projects/[id]/research-tree
 *   → { job: { id, status, createdAt } | null,
 *       clauses: { state: "pending" } | { state: "stopped", messageZh } | { state: "done", status, statusZh, reasonZh, messagesZh, findings } | null,
 *       verify: { state: "pending" } | { state: "stopped", messageZh } | { state: "done", …, records, ranges } | null }
 *
 * 第一步、不带条件地校验项目读权限；项目没有组织或开关关着 → 404（招标要求页的条款卡片据此不显示）。
 * 条款结果只有标书文件名、页码、标书摘录与答案；核对结果有每条授标记录的显示字段（金额与单价照授标历史的口径对
 * 项目读者可见）、核对状态与原因、按剔除重算的建议区间，来源网址只给 http / https 的；不给网页正文与我方成本。
 */

const ACTIONS: ReadonlySet<unknown> = new Set([undefined, "start", "rerun_branch", "cancel", "exclude_record", "restore_record"]);
const NO_OPEN_TREE = { error: "没有这棵在查的调研" } as const;
const NO_TREE = { error: "没有这棵调研树" } as const;
const NO_RECORD = { error: "没有这条记录" } as const;

const NOT_FOUND = { error: "未找到" } as const;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectWriteAccess(request, id);
  if (access instanceof NextResponse) return access;

  const orgId = access.project.orgId;
  if (!orgId || !isResearchTreeEnabledForOrg(orgId)) {
    return NextResponse.json(NOT_FOUND, { status: 404 });
  }

  // 请求体可以省略；省略 action 等于 start；给了就只认 ACTIONS 里的几个
  const raw = await request.text().catch(() => "");
  let body: Record<string, unknown> = {};
  if (raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "无效的请求体" }, { status: 400 });
    }
  }
  if (!ACTIONS.has(body.action)) {
    return NextResponse.json({ error: "不支持的操作" }, { status: 400 });
  }
  if (body.action === "exclude_record" || body.action === "restore_record") {
    const jobId = typeof body.jobId === "string" ? body.jobId.trim() : "";
    const recordId = typeof body.recordId === "string" ? body.recordId.trim() : "";
    if (!jobId || !recordId || jobId.length > 100 || recordId.length > 100) {
      return NextResponse.json({ error: "请求里缺少这棵调研树或这条记录的编号，或编号不对" }, { status: 400 });
    }
    try {
      const job = await db.agentRun.findFirst({ where: { id: jobId, ...researchJobWhere(orgId, access.project.id) }, select: { id: true, status: true, metadata: true } });
      if (!job) return NextResponse.json(NO_RECORD, { status: 404 });
      // 重查树：记录号也认它沿用的与它上一次（停在中途时页面上显示的）那几棵里的；当前状态按本项目所有调研树合起来算，
      // 按这条记录（页面上显示的那一份）的内容指纹认（TREE-5 D11）
      const key = (await loadTreeRecordKeys(orgId, access.project.id, job)).get(recordId);
      if (!key) return NextResponse.json(NO_RECORD, { status: 404 });
      const r = await setRecordExcluded({
        orgId,
        userId: access.user.id,
        projectId: access.project.id,
        jobId: job.id,
        recordId,
        fingerprint: key.fingerprint,
        exclude: body.action === "exclude_record",
        reason: body.reason,
      });
      return NextResponse.json({ changed: r.changed, excluded: r.excluded });
    } catch {
      return NextResponse.json({ error: body.action === "exclude_record" ? "剔除没有成功，请稍后重试" : "恢复没有成功，请稍后重试" }, { status: 500 });
    }
  }
  if (body.action === "cancel") {
    // TREE-5 停止：只停本项目在查的调研 Job（运行时既有的取消函数；不碰一键分析）
    const jobId = typeof body.jobId === "string" ? body.jobId.trim() : "";
    if (!jobId || jobId.length > 100) return NextResponse.json({ error: "请求里缺少这棵调研树的编号，或编号不对" }, { status: 400 });
    try {
      const job = await db.agentRun.findFirst({
        where: { id: jobId, ...researchJobWhere(orgId, access.project.id), status: { in: [...OPEN_RESEARCH_STATUSES] } },
        select: { id: true },
      });
      if (!job) return NextResponse.json(NO_OPEN_TREE, { status: 404 });
      await cancelAgentRun(orgId, job.id);
      return NextResponse.json({ cancelled: true, jobId: job.id });
    } catch {
      return NextResponse.json({ error: "停止没有成功，请稍后重试" }, { status: 500 });
    }
  }
  let rerun: { baseJobId: string; branchKey: RerunBranchKey } | null = null;
  if (body.action === "rerun_branch") {
    const jobId = typeof body.jobId === "string" ? body.jobId.trim() : "";
    if (!jobId || jobId.length > 100 || !isRerunBranchKey(body.branchKey)) {
      return NextResponse.json({ error: "请求里缺少要重新查的那棵调研树或那一支，或写得不对" }, { status: 400 });
    }
    rerun = { baseJobId: jobId, branchKey: body.branchKey };
  }
  if (access.project.workDomain !== "tender") {
    return NextResponse.json({ error: "只有招投标项目能开始调研" }, { status: 409 });
  }

  try {
    const started = await startResearchTree({
      orgId,
      projectId: access.project.id,
      userId: access.user.id,
      role: access.user.role,
      trigger: rerun ? "human_rerun" : "human_start",
      requestId: typeof body.requestId === "string" ? body.requestId : null,
      rerun,
    });
    if (!started.ok) {
      if (started.code === "FEATURE_DISABLED") return NextResponse.json(NOT_FOUND, { status: 404 });
      if (started.code === "BASE_NOT_FOUND") return NextResponse.json(NO_TREE, { status: 404 });
      if (started.code === "STALE_BASE") return NextResponse.json({ error: started.error, code: started.code }, { status: 409 });
      if (started.code === "BUSY") return NextResponse.json({ error: "正在开始调研，请稍后再看", code: started.code }, { status: 409 });
      if (started.code === "WORKFORCE_DISABLED") {
        return NextResponse.json({ error: "后台任务服务未开启，暂时不能开始调研，请联系管理员", code: started.code }, { status: 503 });
      }
      return NextResponse.json({ error: rerun ? "重新查没有成功，请稍后重试" : "开始调研失败，请稍后重试", code: started.code }, { status: 500 });
    }
    return NextResponse.json({ jobId: started.jobId, reused: started.reused, status: started.status });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("配额")) {
      return NextResponse.json({ error: "AI 任务额度不够（今日次数或同时运行数到上限），请稍后再试或联系管理员" }, { status: 429 });
    }
    return NextResponse.json({ error: rerun ? "重新查没有成功，请稍后重试" : "开始调研失败，请稍后重试" }, { status: 500 });
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectReadAccess(request, id);
  if (access instanceof NextResponse) return access;

  const orgId = access.project.orgId;
  if (!orgId || !isResearchTreeEnabledForOrg(orgId)) {
    return NextResponse.json(NOT_FOUND, { status: 404 });
  }
  try {
    // TREE-7：看的人在本组织的角色（往期同标一支「起草资料申请」的按钮只给 org_member 以上）
    return NextResponse.json(await loadResearchTreeView(orgId, access.project.id, { orgRole: access.orgRole }));
  } catch {
    return NextResponse.json({ error: "调研结果暂时读不出来，请稍后再试" }, { status: 500 });
  }
}
