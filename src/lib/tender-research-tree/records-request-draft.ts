/**
 * TREE-7 查不到金额就去申请公开：读取接口往期同标一支的起草信息、建草稿（读库；触发与预填的规则在 records-request.ts）。
 *
 * - 采购记录申请（PROC-1）没在本环境启用（PROCUREMENT_RECORDS_SCHEMA_READY 关）时不碰它的表，起草信息一律为 null，建草稿
 *   也直接拒绝（这里自己再过一次闸，不只靠接口）；
 * - 建草稿只调用采购记录申请既有的 createRequestDraft（组织里第一次时它先补默认的申请规则；之后每次是申请、版本、事件三行
 *   与它自己的一条审计），不提交、不标就绪、不交接、不发邮件、不建通知 / 任务 / 待批卡；每个项目按去重键只建一张；
 * - `src/lib/procurement-records/**` 只调用、一行不改。设计见 openspec/changes/research-records-request-draft/design.md。
 */

import { db } from "@/lib/db";
import { hasOrgRole } from "@/lib/rbac/roles";
import { torontoDateStr } from "@/lib/time/core";
import { isProcurementSchemaReady } from "@/lib/procurement-records/flags";
import { createRequestDraft } from "@/lib/procurement-records/requests";
import { handoffFromOutput, recordsOf } from "./fork-rules";
import {
  RECORDS_REQUEST_BRANCH_KEYS,
  candidateOf,
  recordsRequestDraftInputOf,
  recordsRequestDraftKeyOf,
  recordsRequestPrefillOf,
  recordsRequestTriggersOf,
  recordsRequestUrlOf,
  type RecordsRequestBranchKey,
  type RecordsRequestPrefill,
  type ResearchRecordsRequestView,
} from "./records-request";
import type { Jurisdiction } from "@/lib/procurement-records/identity";
import type { VerifyStatusCode } from "./types";

/** 读取接口算好的每条记录的核对状态（按剔除重算过的） */
export type RecordVerdictLookup = ReadonlyMap<string, { status: VerifyStatusCode; excluded: boolean }>;

export type RecordsRequestLoadInput = {
  orgId: string;
  projectId: string;
  branchOutputs: Readonly<Record<string, unknown>>;
  verdicts: RecordVerdictLookup;
  /** 看的人在本组织的角色（读取接口的守卫给的；super_admin 记 org_admin）；没有 = 不能起草 */
  orgRole?: string | null;
  /** 多伦多的今天（YYYY-MM-DD）；不给就取现在 */
  today?: string;
};

/** 看的人能不能起草：本组织 org_member 以上（与采购记录申请建草稿同一门槛） */
export function canDraftRecordsRequest(orgRole: string | null | undefined): boolean {
  return Boolean(orgRole && hasOrgRole(orgRole, "org_member"));
}

/** 看的人能不能打开申请卡：本组织 org_viewer 以上（与采购记录申请读申请详情同一门槛，requireRequestAccess 的 org_viewer） */
export function canViewRecordsRequest(orgRole: string | null | undefined): boolean {
  return Boolean(orgRole && hasOrgRole(orgRole, "org_viewer"));
}

/**
 * 往期同标一支的起草信息（键 → 视图）。只用读取接口已经拿到的东西：交接单、每条记录的核对状态；另读项目名、采购方与所在地，
 * 查本项目已建的那张（每个项目一张，有就始终给出，没有触发记录也给）。核对状态里没有的记录（核对视图读不出来时）不算触发。
 */
export async function loadRecordsRequestViews(input: RecordsRequestLoadInput): Promise<Map<RecordsRequestBranchKey, ResearchRecordsRequestView>> {
  const out = new Map<RecordsRequestBranchKey, ResearchRecordsRequestView>();
  if (!isProcurementSchemaReady()) return out;
  const existing = await db.recordsRequest.findUnique({
    where: { orgId_autoDraftKey: { orgId: input.orgId, autoDraftKey: recordsRequestDraftKeyOf(input.projectId) } },
    select: { id: true },
  });
  for (const key of RECORDS_REQUEST_BRANCH_KEYS) {
    const h = handoffFromOutput(input.branchOutputs[key]);
    const candidates = recordsOf(h).flatMap((r) => {
      const v = r && typeof r.recordId === "string" ? input.verdicts.get(r.recordId) : undefined;
      return v ? [candidateOf(r, v)] : [];
    });
    const triggers = recordsRequestTriggersOf(key, candidates);
    let prefill: RecordsRequestPrefill | null = null;
    if (triggers.length > 0) {
      const project = await db.project.findFirst({
        where: { id: input.projectId, orgId: input.orgId },
        select: { name: true, clientOrganization: true, location: true },
      });
      if (project) prefill = recordsRequestPrefillOf(project, triggers, input.today ?? torontoDateStr());
    }
    if (!prefill && !existing) continue;
    out.set(key, {
      eligible: prefill !== null,
      canDraft: canDraftRecordsRequest(input.orgRole),
      canView: canViewRecordsRequest(input.orgRole),
      prefill,
      existingRequestId: existing?.id ?? null,
      existingUrl: existing ? recordsRequestUrlOf(existing.id) : null,
    });
  }
  return out;
}

/**
 * 有起草信息的那一行加上 `recordsRequest`（往期同标、有触发或已建过、采购记录申请已启用）；其余各行原样不动、不加这个键
 * （没有可显示的东西时读取接口与没有本功能时逐字一致）。默认读不出来不连累整个读取（都不加）；`strict`（建草稿接口用）时
 * 原样抛出，由接口回 500，不当成「没有触发」。
 */
export async function withRecordsRequests<Row extends { key: string }>(
  rows: ReadonlyArray<Row>,
  input: RecordsRequestLoadInput,
  opts: { strict?: boolean; load?: typeof loadRecordsRequestViews } = {},
): Promise<Array<Row & { recordsRequest?: ResearchRecordsRequestView }>> {
  let views = new Map<RecordsRequestBranchKey, ResearchRecordsRequestView>();
  try {
    views = await (opts.load ?? loadRecordsRequestViews)(input);
  } catch (e) {
    if (opts.strict) throw e;
    views = new Map();
  }
  return rows.map((r) => {
    const v = views.get(r.key as RecordsRequestBranchKey);
    return v ? { ...r, recordsRequest: v } : r;
  });
}

export type CreateResearchRecordsRequestResult =
  | { ok: true; requestId: string; created: boolean; url: string }
  | { ok: false; status: number; message: string; code: string };

export const RECORDS_REQUEST_NOT_READY_ZH = "资料申请还没启用，暂时不能起草";

/**
 * 用采购记录申请既有的建草稿服务建一张（调用方已经过了项目写权限、开关、组织成员几道关，并确认有触发；这里自己再过一次启用闸）。
 * 本项目已经有一张 → 返回那一张（created: false）；并发两次时由它的唯一约束兜底，也返回同一张。`jurisdiction` 是人在对话框里选的。
 */
export async function createResearchRecordsRequest(input: {
  orgId: string;
  userId: string;
  projectId: string;
  prefill: RecordsRequestPrefill;
  jurisdiction?: Jurisdiction | null;
}): Promise<CreateResearchRecordsRequestResult> {
  if (!isProcurementSchemaReady()) return { ok: false, status: 409, code: "RECORDS_REQUEST_NOT_READY", message: RECORDS_REQUEST_NOT_READY_ZH };
  const autoDraftKey = recordsRequestDraftKeyOf(input.projectId);
  const existing = await db.recordsRequest.findUnique({ where: { orgId_autoDraftKey: { orgId: input.orgId, autoDraftKey } }, select: { id: true } });
  if (existing) return { ok: true, requestId: existing.id, created: false, url: recordsRequestUrlOf(existing.id) };
  const p = input.prefill;
  const final = recordsRequestDraftInputOf(p, input.jurisdiction ?? null);
  const r = await createRequestDraft({
    orgId: input.orgId,
    userId: input.userId,
    projectId: input.projectId,
    instrumentNumbers: p.instrumentNumbers,
    jurisdiction: final.jurisdiction,
    recipientInstitution: p.recipientInstitution,
    startDate: p.startDate,
    endDate: p.endDate,
    title: p.title,
    purposeZh: p.purposeZh,
    gapsZh: final.gapsZh,
    autoDraftKey,
    createdVia: "USER",
  });
  if (!r.ok) return { ok: false, status: r.status, message: r.message, code: r.code };
  return { ok: true, requestId: r.requestId, created: r.created, url: recordsRequestUrlOf(r.requestId) };
}
