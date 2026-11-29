/**
 * TREE-7 查不到金额就去申请公开：读取接口每支的起草信息、建草稿（读库；触发与预填的规则在 records-request.ts）。
 *
 * - 采购记录申请（PROC-1）没在本环境启用（PROCUREMENT_RECORDS_SCHEMA_READY 关）时不碰它的表，起草信息一律为 null；
 * - 建草稿只调用采购记录申请既有的 createRequestDraft（申请、版本、事件三行与它自己的一条审计），不提交、不标就绪、
 *   不交接、不发邮件、不建通知 / 任务 / 待批卡；同一棵树同一支按去重键只建一张；
 * - `src/lib/procurement-records/**` 只调用、一行不改。设计见 openspec/changes/research-records-request-draft/design.md。
 */

import { db } from "@/lib/db";
import { isProcurementSchemaReady } from "@/lib/procurement-records/flags";
import { createRequestDraft } from "@/lib/procurement-records/requests";
import { handoffFromOutput, recordsOf } from "./fork-rules";
import {
  RECORDS_REQUEST_BRANCH_KEYS,
  candidateOf,
  recordsRequestDraftKeyOf,
  recordsRequestPrefillOf,
  recordsRequestTriggersOf,
  recordsRequestUrlOf,
  type RecordsRequestBranchKey,
  type ResearchRecordsRequestView,
} from "./records-request";

/** 读取接口算好的每条记录的核对状态（按剔除重算过的） */
export type RecordVerdictLookup = ReadonlyMap<string, { status: string; excluded: boolean }>;

/**
 * 往期同标与补查两支的起草信息（键 → 视图；没有触发记录的支不在里面）。只用读取接口已经拿到的东西：各支的交接单、
 * 每条记录的核对状态、这一支的结果是哪一棵查的；另读项目名、采购方与所在地，查已建的草稿。
 * 核对状态里没有的记录（核对视图读不出来时）不算触发——宁可不出按钮，也不把剔除了的记录拿去起草。
 */
export async function loadRecordsRequestViews(input: {
  orgId: string;
  projectId: string;
  branchOutputs: Readonly<Record<string, unknown>>;
  verdicts: RecordVerdictLookup;
  sourceJobOf: (branchKey: string) => string;
}): Promise<Map<RecordsRequestBranchKey, ResearchRecordsRequestView>> {
  const out = new Map<RecordsRequestBranchKey, ResearchRecordsRequestView>();
  if (!isProcurementSchemaReady()) return out;
  const triggered = RECORDS_REQUEST_BRANCH_KEYS.map((key) => {
    const h = handoffFromOutput(input.branchOutputs[key]);
    const candidates = recordsOf(h).flatMap((r) => {
      const v = r && typeof r.recordId === "string" ? input.verdicts.get(r.recordId) : undefined;
      return v ? [candidateOf(r, v)] : [];
    });
    return { key, triggers: recordsRequestTriggersOf(key, candidates) };
  }).filter((x) => x.triggers.length > 0);
  if (triggered.length === 0) return out;

  const project = await db.project.findFirst({
    where: { id: input.projectId, orgId: input.orgId },
    select: { name: true, clientOrganization: true, location: true },
  });
  if (!project) return out;
  for (const { key, triggers } of triggered) {
    const jobId = input.sourceJobOf(key);
    const existing = await db.recordsRequest.findUnique({
      where: { orgId_autoDraftKey: { orgId: input.orgId, autoDraftKey: recordsRequestDraftKeyOf(jobId, key) } },
      select: { id: true },
    });
    out.set(key, {
      eligible: true,
      jobId,
      prefill: recordsRequestPrefillOf(project, triggers),
      existingRequestId: existing?.id ?? null,
      existingUrl: existing ? recordsRequestUrlOf(existing.id) : null,
    });
  }
  return out;
}

/**
 * 读取接口的每一行加上起草信息（不是那两支、没有触发、没启用的为 null）。读不出来（例如开关开了、表还没建）不连累
 * 整个读取：起草信息都按 null。
 */
export async function withRecordsRequests<Row extends { key: string }>(
  rows: ReadonlyArray<Row>,
  input: Parameters<typeof loadRecordsRequestViews>[0],
): Promise<Array<Row & { recordsRequest: ResearchRecordsRequestView | null }>> {
  let views = new Map<RecordsRequestBranchKey, ResearchRecordsRequestView>();
  try {
    views = await loadRecordsRequestViews(input);
  } catch {
    views = new Map();
  }
  return rows.map((r) => ({ ...r, recordsRequest: views.get(r.key as RecordsRequestBranchKey) ?? null }));
}

export type CreateResearchRecordsRequestResult =
  | { ok: true; requestId: string; created: boolean; url: string }
  | { ok: false; status: number; message: string; code: string };

/**
 * 用采购记录申请既有的建草稿服务建一张（调用方已经过了项目写权限、开关、启用与组织成员几道关，并确认这一支有触发）。
 * 同一个去重键已经有一张 → 返回那一张（created: false）；并发两次时由它的唯一约束兜底，也返回同一张。
 */
export async function createResearchRecordsRequest(input: {
  orgId: string;
  userId: string;
  projectId: string;
  branchKey: RecordsRequestBranchKey;
  view: ResearchRecordsRequestView;
}): Promise<CreateResearchRecordsRequestResult> {
  const autoDraftKey = recordsRequestDraftKeyOf(input.view.jobId, input.branchKey);
  const existing = await db.recordsRequest.findUnique({ where: { orgId_autoDraftKey: { orgId: input.orgId, autoDraftKey } }, select: { id: true } });
  if (existing) return { ok: true, requestId: existing.id, created: false, url: recordsRequestUrlOf(existing.id) };
  const p = input.view.prefill;
  const r = await createRequestDraft({
    orgId: input.orgId,
    userId: input.userId,
    projectId: input.projectId,
    instrumentNumbers: p.instrumentNumbers,
    jurisdiction: p.jurisdiction,
    recipientInstitution: p.recipientInstitution,
    startDate: p.startDate,
    endDate: p.endDate,
    title: p.title,
    purposeZh: p.purposeZh,
    gapsZh: p.gapsZh,
    autoDraftKey,
    createdVia: "USER",
  });
  if (!r.ok) return { ok: false, status: r.status, message: r.message, code: r.code };
  return { ok: true, requestId: r.requestId, created: r.created, url: recordsRequestUrlOf(r.requestId) };
}
