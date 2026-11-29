/**
 * CHAIN-3 进口线索——服务端（读视图 / 导入 / 别名裁决 / 加入供应商库）
 *
 * 纪律：
 * - 不发任何网络请求、不调模型：只解析用户贴进来的文字（数据源接口只有人工粘贴一种实现）。
 * - 每条挂上或待确认的记录存为一条 SupplierDiscoverySignal（平台 TRADE_DATA、来源「人工录入」），明细存后不改；
 *   挂上 / 待确认 / 否决每次读的时候按最新的人工裁决重新算——裁决不改信号。
 * - 别名裁决只追加进审计（每一对一条，按 [targetType, targetId] 查回，没有条数上限）；已裁决的再裁决 → 409。
 * - 加入供应商库：同名（规整后）的关联一家，没有才新建（来源 trade_data、邮箱留空）；线索经既有「关联供应商」流程关联。
 * - 并发：导入、裁决、加入供应商库各自在事务里拿 advisory lock。
 */

import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { AuthUser } from "@/lib/auth";
import { buildProjectVisibilityWhere } from "@/lib/projects/visibility";
import { logAudit } from "@/lib/audit/logger";
import { isT4AwardSchemaReady } from "@/lib/tender-intel/award-flags";
import { listOthersAwardsForBuyer } from "@/lib/tender-intel/sourcing-suggestions";
import { normalizeSupplierFacingCategory } from "@/lib/tender-rfq/build";
import { createImportLead, type ImportLead } from "@/lib/tender-competition/import-leads";
import { decideAlias, normalizeCompanyName, type AliasDecision } from "@/lib/tender-competition/company-identity";
import { groupProblems, type DateOrder, type GroupedProblem } from "./parse";
import { importLeadSourceNotesZh, manualPasteProvider } from "./provider";
import { candidatePairKeys, createCandidatePairFinder, createImporterMatcher, uniqueWinnerNames } from "./match-pure";
import { IMPORT_LEAD_ALIAS_AUDIT_ACTION, IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION, aliasTargetsFromRows, effectiveDecisions, type EffectiveDecision } from "./alias-decisions";
import {
  normalizeRevokeReason,
  IMPORT_LEADS_TEXT,
  aggregateByExporter,
  winnersStateMessage,
  type ExporterSummary,
  type ImportLeadsView,
  type LinkedSupplierRef,
  type MatchedLeadInput,
  type DecidedPairView,
  type PendingSuggestionView,
  type WinnersState,
  countRecordsTouchingRejected,
  decidedOnOf,
  pageOrgDecisions,
  type OrgDecidedPairView,
  type OrgDecisionFilter,
  type OrgDecisionsResponse,
} from "./aggregate-pure";

export const IMPORT_LEAD_PLATFORM = "TRADE_DATA";
export const IMPORT_LEAD_KIND = "import_lead_v1";
export const IMPORT_LEADS_AUDIT_ACTION = "tender.import_leads_imported";
export { IMPORT_LEAD_ALIAS_AUDIT_ACTION, IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION } from "./alias-decisions";
export const IMPORT_LEAD_SUPPLIER_AUDIT_ACTION = "tender.import_lead_supplier_added";
export const IMPORT_LEAD_ALIAS_TARGET = "import_lead_alias";
export const TRADE_DATA_SUPPLIER_SOURCE = "trade_data";
/** 一个项目最多存这么多条进口记录（10 批满额导入）；到了上限拒绝再导入，读视图也只到这么多 */
export const MAX_PROJECT_LEADS = 5000;
const EVIDENCE_BACKED = new Set(["HUMAN_CONFIRMED", "SYSTEM_VERIFIED"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Tx = Prisma.TransactionClient;

export function aliasTargetId(pairKey: string): string {
  return `alias:${createHash("sha256").update(pairKey).digest("hex").slice(0, 32)}`;
}

async function advisoryLock(tx: Tx, key: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${key}))) AS l`;
}

/* ---------------------------------- 读：中标者 / 裁决 / 线索 ---------------------------------- */

/** 本项目采购方的历史中标者：他人授标（剔除我方结果），有效且有依据的中标方，按规整后名称去重 */
export async function loadProjectWinners(orgId: string, buyer: string | null): Promise<WinnersState> {
  if (!isT4AwardSchemaReady()) return { status: "not_connected", messageZh: winnersStateMessage("not_connected") };
  if (!buyer?.trim()) return { status: "no_buyer", messageZh: winnersStateMessage("no_buyer") };
  try {
    const { rows } = await listOthersAwardsForBuyer(orgId, buyer);
    const names = uniqueWinnerNames(rows.filter((r) => r.status === "ACTIVE" && EVIDENCE_BACKED.has(r.verificationStatus)).map((r) => r.winnerName));
    return names.length ? { status: "ok", names } : { status: "none", messageZh: winnersStateMessage("none") };
  } catch (err) {
    console.warn("[import-leads] winners unavailable:", err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200));
    return { status: "unavailable", messageZh: winnersStateMessage("unavailable") };
  }
}

/** 按对查回有效的裁决（没有条数上限：只查这几对）；裁决与撤回两种审计行都读，撤回过的不算 */
async function loadDecisions(client: Tx | typeof db, orgId: string, pairKeys: readonly string[]): Promise<EffectiveDecision[]> {
  if (!pairKeys.length) return [];
  const byTarget = new Map(pairKeys.map((k) => [aliasTargetId(k), k]));
  const rows = await client.auditLog.findMany({
    where: { orgId, action: { in: [IMPORT_LEAD_ALIAS_AUDIT_ACTION, IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION] }, targetType: IMPORT_LEAD_ALIAS_TARGET, targetId: { in: [...byTarget.keys()] } },
    select: { id: true, action: true, targetId: true, afterData: true, createdAt: true },
  });
  return effectiveDecisions(rows, byTarget);
}

type LeadMeta = {
  kind: string;
  lead: ImportLead;
  importerRaw: string;
  quantityRaw: string | null;
  sourceUrlRaw: string | null;
  dedupeKey: string;
  batchId: string;
  sourceLabel: string | null;
};

type LeadSignal = {
  id: string;
  status: string;
  meta: LeadMeta;
  linkedSupplier: LinkedSupplierRef | null;
};

function readMeta(raw: unknown): LeadMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Partial<LeadMeta>;
  if (m.kind !== IMPORT_LEAD_KIND || !m.lead || typeof m.importerRaw !== "string" || typeof m.dedupeKey !== "string") return null;
  return m as LeadMeta;
}

async function loadLeadSignals(client: Tx | typeof db, orgId: string, projectId: string): Promise<LeadSignal[]> {
  const rows = await client.supplierDiscoverySignal.findMany({
    where: { orgId, projectId, platform: IMPORT_LEAD_PLATFORM },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MAX_PROJECT_LEADS,
    select: { id: true, status: true, rawMetadataJson: true, linkedSupplier: { select: { id: true, name: true, contactEmail: true, status: true } } },
  });
  const out: LeadSignal[] = [];
  for (const r of rows) {
    const meta = readMeta(r.rawMetadataJson);
    if (!meta) continue;
    const s = r.linkedSupplier;
    out.push({
      id: r.id,
      status: r.status,
      meta,
      linkedSupplier: s ? { id: s.id, name: s.name, hasEmail: !!s.contactEmail && EMAIL_RE.test(s.contactEmail), active: s.status === "active" } : null,
    });
  }
  return out;
}

/** 本项目当前那份分析里已确认、面向供应商的要求原文（汇总时比关键词） */
async function loadRequirementTexts(orgId: string, projectId: string): Promise<string[]> {
  const run = await db.tenderAnalysisRun.findFirst({
    where: { projectId, orgId, status: { in: ["REVIEW_REQUIRED", "APPROVED"] } },
    orderBy: { createdAt: "desc" },
    select: { requirements: { select: { category: true, originalRequirement: true, reviewStatus: true } } },
  });
  return (run?.requirements ?? [])
    .filter((r) => r.reviewStatus === "CONFIRMED" && normalizeSupplierFacingCategory(r.category) !== null)
    .map((r) => r.originalRequirement ?? "")
    .filter(Boolean);
}

type Classified = {
  matched: Array<LeadSignal & { winners: string[] }>;
  suggestions: PendingSuggestionView[];
  /** 还在待确认的记录条数（一条记录涉及几对待确认也只算一次；不含不采用的） */
  pendingRecordCount: number;
};

/** 按当前中标者与最新裁决给每条线索归类（在供应链页被驳回的不算）；同一个进口商只比一次 */
function classify(signals: readonly LeadSignal[], winners: readonly string[], decisions: readonly AliasDecision[]): Classified {
  const matched: Classified["matched"] = [];
  const pending = new Map<string, PendingSuggestionView>();
  const match = createImporterMatcher(winners, decisions);
  let pendingRecordCount = 0;
  for (const s of signals) {
    if (s.status === "REJECTED") continue;
    const m = match(s.meta.importerRaw);
    if (m.status === "MATCHED") matched.push({ ...s, winners: m.winners });
    else if (m.status === "SUGGESTED") {
      pendingRecordCount += 1;
      for (const sg of m.suggestions) {
        const cur = pending.get(sg.pairKey) ?? { pairKey: sg.pairKey, importerName: s.meta.importerRaw, winnerName: sg.winnerName, basisZh: sg.basisZh, recordCount: 0 };
        cur.recordCount += 1;
        pending.set(sg.pairKey, cur);
      }
    }
  }
  return { matched, suggestions: [...pending.values()], pendingRecordCount };
}

type ProjectState = {
  project: { clientOrganization: string | null };
  winners: WinnersState;
  signals: LeadSignal[];
  decisions: EffectiveDecision[];
  classified: Classified;
  exporters: ExporterSummary[];
  /** CHAIN-3c：本项目现有记录（不含不采用的）与当前中标者之间「疑似同一家」的对 */
  activePairKeys: Set<string>;
  decidedPairs: DecidedPairView[];
  /** 本项目记录里（不含不采用的）至少涉及一对「不是同一家」的条数（去重） */
  rejectedPairRecordCount: number;
};

/** CHAIN-3c：裁决人显示名只取本组织现有成员（没填名字写「本组织成员（未填姓名）」）；其余写「本组织以外的人」（不带邮箱、不带用户 id） */
async function loadDeciderNames(orgId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  if (!userIds.length) return new Map();
  const rows = await db.organizationMember.findMany({
    where: { orgId, status: "active", userId: { in: [...new Set(userIds)] } },
    select: { userId: true, user: { select: { name: true } } },
  });
  return new Map(rows.map((r) => [r.userId, r.user?.name?.trim() || IMPORT_LEADS_TEXT.unnamedMember]));
}

async function loadProjectState(orgId: string, projectId: string, now: Date): Promise<ProjectState> {
  const project = await db.project.findFirst({ where: { id: projectId, orgId }, select: { clientOrganization: true } });
  const [winners, signals, requirementTexts] = await Promise.all([
    loadProjectWinners(orgId, project?.clientOrganization ?? null),
    loadLeadSignals(db, orgId, projectId),
    loadRequirementTexts(orgId, projectId),
  ]);
  const winnerNames = winners.status === "ok" ? winners.names : [];
  const decisions = await loadDecisions(db, orgId, candidatePairKeys(signals.map((s) => s.meta.importerRaw), winnerNames));
  const classified = winners.status === "ok" ? classify(signals, winnerNames, decisions) : { matched: [], suggestions: [], pendingRecordCount: 0 };
  // CHAIN-3c：本项目现有记录涉及的对（不含不采用的）与其中有有效裁决的那些
  const finder = createCandidatePairFinder(winnerNames);
  const activePairKeys = new Set<string>();
  const decisionByPair = new Map(decisions.map((d) => [d.pairKey, d]));
  const decidedAcc = new Map<string, { importerName: string; winnerName: string; recordCount: number }>();
  const recordPairKeys: string[][] = [];
  for (const s of signals) {
    if (s.status === "REJECTED") continue;
    const keys: string[] = [];
    recordPairKeys.push(keys);
    for (const p of finder(s.meta.importerRaw)) {
      activePairKeys.add(p.pairKey);
      keys.push(p.pairKey);
      if (!decisionByPair.has(p.pairKey)) continue;
      const cur = decidedAcc.get(p.pairKey) ?? { importerName: s.meta.importerRaw, winnerName: p.winnerName, recordCount: 0 };
      cur.recordCount += 1;
      decidedAcc.set(p.pairKey, cur);
    }
  }
  const rejectedPairRecordCount = countRecordsTouchingRejected(recordPairKeys, new Set(decisions.filter((d) => d.decision === "REJECTED").map((d) => d.pairKey)));
  const names = await loadDeciderNames(orgId, [...decidedAcc.keys()].map((k) => decisionByPair.get(k)!.decidedBy));
  const decidedPairs: DecidedPairView[] = [...decidedAcc.entries()].map(([pairKey, a]) => {
    const d = decisionByPair.get(pairKey)!;
    const decidedOn = decidedOnOf(d);
    return { pairKey, decisionId: d.auditId, importerName: a.importerName, winnerName: a.winnerName, decision: d.decision, deciderName: names.get(d.decidedBy) ?? IMPORT_LEADS_TEXT.formerMember, decidedOn, recordCount: a.recordCount };
  }).sort((x, y) => (x.decidedOn < y.decidedOn ? 1 : x.decidedOn > y.decidedOn ? -1 : 0));
  const leads: MatchedLeadInput[] = classified.matched.map((s) => ({
    exporterName: s.meta.lead.exporterName,
    shipmentDate: s.meta.lead.shipmentDate,
    goods: s.meta.lead.goodsDescription,
    winners: s.winners,
    linkedSupplier: s.linkedSupplier,
    linkable: !s.linkedSupplier && (s.status === "NEW" || s.status === "REVIEWED"),
  }));
  return { project: { clientOrganization: project?.clientOrganization ?? null }, winners, signals, decisions, classified, exporters: aggregateByExporter(leads, { now, requirementTexts }), activePairKeys, decidedPairs, rejectedPairRecordCount };
}

function toView(state: ProjectState, canEdit: boolean, canDecideAliases: boolean): ImportLeadsView {
  return {
    caveatZh: IMPORT_LEADS_TEXT.caveat,
    leadStatusZh: IMPORT_LEADS_TEXT.leadStatus,
    sourceNotesZh: importLeadSourceNotesZh(),
    winners: state.winners,
    suggestions: state.classified.suggestions,
    exporters: state.exporters,
    leadCount: state.classified.matched.length,
    storedLeadCount: state.signals.filter((s) => s.status !== "REJECTED").length,
    pendingLeadCount: state.classified.pendingRecordCount,
    canEdit,
    canDecideAliases,
    decidedPairs: state.decidedPairs,
    rejectedPairRecordCount: state.rejectedPairRecordCount,
  };
}

export async function loadImportLeadsView(input: { orgId: string; projectId: string; canEdit: boolean; canDecideAliases?: boolean; now?: Date }): Promise<ImportLeadsView> {
  return toView(await loadProjectState(input.orgId, input.projectId, input.now ?? new Date()), input.canEdit, input.canDecideAliases === true);
}

/* ---------------------------------- 导入 ---------------------------------- */

export type ImportResult = {
  totalRecords: number;
  problemRecords: number;
  imported: number;
  matched: number;
  suggested: number;
  duplicates: number;
  unrelated: number;
  unrelatedImporters: string[];
  problems: GroupedProblem[];
};

export type ServiceFailure = { ok: false; status: 400 | 404 | 409 | 422; code: string; messageZh: string };

export async function importLeads(input: {
  orgId: string;
  projectId: string;
  userId: string;
  text: string;
  sourceLabel: string | null;
  dateOrder: DateOrder | null;
  /** CHAIN-3c：返回的视图里带调用人的真实裁决权限 */
  canDecideAliases?: boolean;
  now?: Date;
}): Promise<{ ok: true; result: ImportResult; view: ImportLeadsView } | ServiceFailure> {
  const now = input.now ?? new Date();
  const project = await db.project.findFirst({ where: { id: input.projectId, orgId: input.orgId }, select: { clientOrganization: true } });
  const winners = await loadProjectWinners(input.orgId, project?.clientOrganization ?? null);
  if (winners.status !== "ok") return { ok: false, status: 422, code: "NO_WINNERS", messageZh: winners.messageZh };

  const parsed = manualPasteProvider.collect({ text: input.text, sourceLabel: input.sourceLabel, dateOrder: input.dateOrder, now });
  if (!parsed.ok) return { ok: false, status: 400, code: parsed.code, messageZh: parsed.messageZh };

  const batchId = randomUUID();
  const sourceLabel = input.sourceLabel?.trim().slice(0, 200) || null;
  const counts = { imported: 0, matched: 0, suggested: 0, existing: 0, unrelated: 0 };
  const unrelatedNames: string[] = [];

  // 比对在事务外做（只吃这一批的进口商与这几对的裁决；事务里只查重与写入）
  const decisions = await loadDecisions(db, input.orgId, candidatePairKeys(parsed.records.map((r) => r.importer), winners.names));
  const match = createImporterMatcher(winners.names, decisions);
  const candidates: Array<{ record: (typeof parsed.records)[number]; status: "MATCHED" | "SUGGESTED" }> = [];
  for (const r of parsed.records) {
    const m = match(r.importer);
    if (m.status === "UNRELATED") {
      counts.unrelated += 1;
      if (unrelatedNames.length < 10 && !unrelatedNames.some((n) => normalizeCompanyName(n) === normalizeCompanyName(r.importer))) unrelatedNames.push(r.importer);
      continue;
    }
    candidates.push({ record: r, status: m.status });
  }

  const capHit = await db.$transaction(
    async (tx) => {
      // 连点两次导入：第二次等第一次写完再查重，不会写出重复
      await advisoryLock(tx, `import-leads:${input.orgId}:${input.projectId}`);
      const keys = candidates.map((c) => c.record.dedupeKey);
      const existingRows = keys.length
        ? await tx.$queryRaw<Array<{ k: string | null }>>`SELECT "rawMetadataJson"->>'dedupeKey' AS k FROM "SupplierDiscoverySignal" WHERE "orgId" = ${input.orgId} AND "projectId" = ${input.projectId} AND "platform" = ${IMPORT_LEAD_PLATFORM} AND "rawMetadataJson"->>'dedupeKey' = ANY(${keys}::text[])`
        : [];
      const existing = new Set(existingRows.map((r) => r.k).filter((k): k is string => !!k));
      const fresh = candidates.filter((c) => !existing.has(c.record.dedupeKey));
      counts.existing = candidates.length - fresh.length;
      const stored = await tx.supplierDiscoverySignal.count({ where: { orgId: input.orgId, projectId: input.projectId, platform: IMPORT_LEAD_PLATFORM } });
      if (stored + fresh.length > MAX_PROJECT_LEADS) return stored;
      const rows: Prisma.SupplierDiscoverySignalCreateManyInput[] = [];
      for (const { record: r, status } of fresh) {
        const made = createImportLead(
          { importerName: r.importer, exporterName: r.exporter, sourceKind: manualPasteProvider.sourceKind, providerLabel: sourceLabel, capturedAt: now.toISOString(), shipmentDate: r.shipmentDate, goodsDescription: r.goods, evidenceRef: r.evidenceRef },
          now,
        );
        // 解析已校验过这些字段；万一不过，不写半条
        if (!made.ok) continue;
        const meta: LeadMeta = { kind: IMPORT_LEAD_KIND, lead: made.lead, importerRaw: r.importer, quantityRaw: r.quantityRaw, sourceUrlRaw: r.sourceUrlRaw, dedupeKey: r.dedupeKey, batchId, sourceLabel };
        rows.push({
          orgId: input.orgId,
          projectId: input.projectId,
          platform: IMPORT_LEAD_PLATFORM,
          contentType: "USER_SUBMITTED",
          sourceOrigin: "MANUAL_ENTRY",
          accountName: r.exporter,
          contentUrl: r.sourceUrlLink,
          title: `${r.exporter} → ${r.importer}`.slice(0, 500),
          description: r.goods,
          rawMetadataJson: meta as unknown as Prisma.InputJsonValue,
          status: "NEW",
        });
        counts.imported += 1;
        if (status === "MATCHED") counts.matched += 1;
        else counts.suggested += 1;
      }
      if (rows.length) await tx.supplierDiscoverySignal.createMany({ data: rows });
      return null;
    },
    { timeout: 30_000 },
  );
  if (capHit !== null) return { ok: false, status: 422, code: "LEAD_CAP", messageZh: IMPORT_LEADS_TEXT.leadCap(capHit, MAX_PROJECT_LEADS) };

  const result: ImportResult = {
    totalRecords: parsed.totalRecords,
    problemRecords: parsed.problems.length,
    imported: counts.imported,
    matched: counts.matched,
    suggested: counts.suggested,
    duplicates: parsed.duplicatesInBatch + counts.existing,
    unrelated: counts.unrelated,
    unrelatedImporters: unrelatedNames,
    problems: groupProblems(parsed.problems),
  };
  await logAudit({
    userId: input.userId,
    orgId: input.orgId,
    projectId: input.projectId,
    action: IMPORT_LEADS_AUDIT_ACTION,
    targetType: "project",
    targetId: input.projectId,
    afterData: { batchId, imported: result.imported, matched: result.matched, suggested: result.suggested, duplicates: result.duplicates, unrelated: result.unrelated, problemRecords: parsed.problems.length, totalRecords: parsed.totalRecords, sourceLabel },
  });
  return { ok: true, result, view: await loadImportLeadsView({ orgId: input.orgId, projectId: input.projectId, canEdit: true, canDecideAliases: input.canDecideAliases === true, now }) };
}

/* ---------------------------------- 别名裁决 ---------------------------------- */

export async function decideImportLeadAlias(input: {
  orgId: string;
  projectId: string;
  userId: string;
  pairKey: string;
  decision: "CONFIRMED" | "REJECTED";
  /** 调用人能不能修改本项目（组织管理员一般都能） */
  canEdit?: boolean;
  now?: Date;
}): Promise<{ ok: true; view: ImportLeadsView } | ServiceFailure> {
  const now = input.now ?? new Date();
  const state = await loadProjectState(input.orgId, input.projectId, now);
  const pending = state.classified.suggestions.find((s) => s.pairKey === input.pairKey);
  if (!pending) {
    const decided = (await loadDecisions(db, input.orgId, [input.pairKey])).length > 0;
    return decided
      ? { ok: false, status: 409, code: "ALREADY_DECIDED", messageZh: IMPORT_LEADS_TEXT.aliasConflict }
      : { ok: false, status: 404, code: "NOT_PENDING", messageZh: IMPORT_LEADS_TEXT.aliasNotPending };
  }
  const decided = decideAlias({ pairKey: pending.pairKey, nameA: pending.importerName, nameB: pending.winnerName }, { decision: input.decision, decidedBy: input.userId, decidedAt: now.toISOString() });
  if (!decided.ok) return { ok: false, status: 400, code: decided.code, messageZh: decided.messageZh };

  const targetId = aliasTargetId(pending.pairKey);
  const written = await db.$transaction(async (tx) => {
    await advisoryLock(tx, `import-lead-alias:${input.orgId}:${targetId}`);
    if ((await loadDecisions(tx, input.orgId, [pending.pairKey])).length > 0) return false;
    await tx.auditLog.create({
      data: {
        userId: input.userId,
        orgId: input.orgId,
        projectId: input.projectId,
        action: IMPORT_LEAD_ALIAS_AUDIT_ACTION,
        targetType: IMPORT_LEAD_ALIAS_TARGET,
        targetId,
        afterData: JSON.stringify(decided.decision),
      },
    });
    return true;
  });
  if (!written) return { ok: false, status: 409, code: "ALREADY_DECIDED", messageZh: IMPORT_LEADS_TEXT.aliasConflict };
  return { ok: true, view: await loadImportLeadsView({ orgId: input.orgId, projectId: input.projectId, canEdit: input.canEdit !== false, canDecideAliases: true, now }) };
}

/* ---------------------------------- 撤回裁决（CHAIN-3c） ---------------------------------- */

/**
 * 撤回本项目现有记录涉及的一对的当前裁决（调用方已确认是组织管理员）。
 * 判定：没有可比对的历史中标者（与导入同一判定）→ 422（最先判）；不是本项目现有记录涉及的对 → 404；现在没有有效裁决、或有效裁决不是请求带的那一条 → 409；锁内再查一次 → 409。
 * 写一条撤回审计行（beforeData = 原裁决，afterData.revokedAuditId 指向原裁决的审计行），不改旧行、不碰信号与供应商。
 */
export async function revokeImportLeadAlias(input: {
  orgId: string;
  projectId: string;
  userId: string;
  pairKey: string;
  decisionId: string;
  /** 撤回原因（已规整，必填） */
  reason: string;
  canEdit?: boolean;
  now?: Date;
}): Promise<{ ok: true; view: ImportLeadsView; revokedDecision: "CONFIRMED" | "REJECTED" } | ServiceFailure> {
  const now = input.now ?? new Date();
  // 原因在接口里已规整；这里再规整一次，别的调用方也写不进空原因
  const reason = normalizeRevokeReason(input.reason);
  if (!reason.ok) return { ok: false, status: 400, code: reason.code, messageZh: reason.messageZh };
  const state = await loadProjectState(input.orgId, input.projectId, now);
  // 没有可比对的历史中标者（授标记录没接通、项目没有采购方、采购方没有他人中标的记录、读不出来；与导入同一判定）时照实说，不当成「这一对不在本项目里」
  if (state.winners.status !== "ok") return { ok: false, status: 422, code: "NO_WINNERS", messageZh: state.winners.messageZh };
  if (!state.activePairKeys.has(input.pairKey)) return { ok: false, status: 404, code: "PAIR_NOT_IN_PROJECT", messageZh: IMPORT_LEADS_TEXT.pairNotInProject };
  const current = state.decisions.find((d) => d.pairKey === input.pairKey);
  if (!current || current.auditId !== input.decisionId) return { ok: false, status: 409, code: "NOTHING_TO_REVOKE", messageZh: IMPORT_LEADS_TEXT.revokeConflict };

  const revoked = await writeAliasRevoke({ orgId: input.orgId, projectId: input.projectId, userId: input.userId, pairKey: input.pairKey, decisionId: input.decisionId, reason: reason.reason, now });
  if (!revoked) return { ok: false, status: 409, code: "NOTHING_TO_REVOKE", messageZh: IMPORT_LEADS_TEXT.revokeConflict };
  return { ok: true, revokedDecision: revoked.decision, view: await loadImportLeadsView({ orgId: input.orgId, projectId: input.projectId, canEdit: input.canEdit !== false, canDecideAliases: true, now }) };
}

/**
 * 撤回的写入（项目面板与组织页共用，CHAIN-3e 从 `revokeImportLeadAlias` 抽出，行为不变）：
 * 拿这一对的锁 → 锁内重读有效裁决 → 标识对不上返回 null（调用方回 409）→ 写一条撤回审计行
 * （beforeData = 原裁决，afterData = { pairKey, revokedAuditId, revokedBy, revokedAt, reason }）。组织页撤回时 projectId 为空。
 */
async function writeAliasRevoke(input: { orgId: string; projectId: string | null; userId: string; pairKey: string; decisionId: string; reason: string; now: Date }): Promise<AliasDecision | null> {
  const targetId = aliasTargetId(input.pairKey);
  return db.$transaction(async (tx) => {
    await advisoryLock(tx, `import-lead-alias:${input.orgId}:${targetId}`);
    const latest = (await loadDecisions(tx, input.orgId, [input.pairKey]))[0];
    if (!latest || latest.auditId !== input.decisionId) return null;
    const { auditId, recordedAt: _recordedAt, ...decision } = latest;
    void _recordedAt;
    await tx.auditLog.create({
      data: {
        userId: input.userId,
        orgId: input.orgId,
        projectId: input.projectId,
        action: IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION,
        targetType: IMPORT_LEAD_ALIAS_TARGET,
        targetId,
        beforeData: JSON.stringify(decision),
        afterData: JSON.stringify({ pairKey: input.pairKey, revokedAuditId: auditId, revokedBy: input.userId, revokedAt: input.now.toISOString(), reason: input.reason }),
      },
    });
    return decision;
  });
}

/* ---------------------------------- 组织级的全部裁决（CHAIN-3e） ---------------------------------- */

/** 两个名称：裁决时记下的写法；记录里没有名称时用这一对的键 */
function orgPairNames(d: Pick<AliasDecision, "pairKey" | "nameA" | "nameB">): { importerName: string; winnerName: string } {
  const a = d.nameA.trim(), b = d.nameB.trim();
  return a && b ? { importerName: a, winnerName: b } : { importerName: d.pairKey, winnerName: "" };
}

/**
 * 本组织现在有效的全部裁决（调用方已确认是组织管理员）：读本组织两种 action 的全部审计行（不取前 N 条），
 * 由裁决行本身认出每一对（`aliasTargetsFromRows`），排除被撤回的，再筛选、排序、分页。不读任何项目的进口记录。
 * 「在哪个项目里裁决」只给查看人按项目可见性规则看得到的本组织项目（`buildProjectVisibilityWhere`：待分派的项目只有平台超级管理员看得到）。
 */
export async function listOrgImportLeadAliases(input: { orgId: string; viewer: AuthUser } & OrgDecisionFilter): Promise<OrgDecisionsResponse> {
  const rows = await db.auditLog.findMany({
    where: { orgId: input.orgId, targetType: IMPORT_LEAD_ALIAS_TARGET, action: { in: [IMPORT_LEAD_ALIAS_AUDIT_ACTION, IMPORT_LEAD_ALIAS_REVOKE_AUDIT_ACTION] } },
    select: { id: true, action: true, targetId: true, afterData: true, projectId: true, createdAt: true },
  });
  const decisions = effectiveDecisions(rows, aliasTargetsFromRows(rows, aliasTargetId));
  const projectOfRow = new Map(rows.map((r) => [r.id, r.projectId]));
  const projectIds = [...new Set(decisions.map((d) => projectOfRow.get(d.auditId)).filter((x): x is string => !!x))];
  const visibility = projectIds.length ? await buildProjectVisibilityWhere(input.viewer) : null;
  const [names, projects, org] = await Promise.all([
    loadDeciderNames(input.orgId, decisions.map((d) => d.decidedBy)),
    projectIds.length ? db.project.findMany({ where: { AND: [{ orgId: input.orgId, id: { in: projectIds } }, ...(visibility ? [visibility] : [])] }, select: { id: true, name: true } }) : Promise.resolve([]),
    db.organization.findUnique({ where: { id: input.orgId }, select: { name: true } }),
  ]);
  const projectById = new Map(projects.map((p) => [p.id, { id: p.id, name: p.name }]));
  const items: (OrgDecidedPairView & { recordedAt: string })[] = decisions.map((d) => {
    const pid = projectOfRow.get(d.auditId);
    return {
      pairKey: d.pairKey,
      decisionId: d.auditId,
      ...orgPairNames(d),
      decision: d.decision,
      deciderName: names.get(d.decidedBy) ?? IMPORT_LEADS_TEXT.formerMember,
      decidedOn: decidedOnOf(d),
      decidedInProject: (pid && projectById.get(pid)) || null,
      recordedAt: d.recordedAt,
    };
  });
  return { ...pageOrgDecisions(items, input), orgName: org?.name ?? "" };
}

/**
 * 在组织页撤回一对的当前裁决（调用方已确认是组织管理员）。没有项目上下文：只有原因 400 与 409（锁外、锁内各比对一次标识）。
 * 写入与项目面板撤回同一段（`writeAliasRevoke`），审计不填项目。
 */
export async function revokeOrgImportLeadAlias(input: {
  orgId: string;
  userId: string;
  pairKey: string;
  decisionId: string;
  reason: string;
  now?: Date;
}): Promise<{ ok: true; revokedDecision: "CONFIRMED" | "REJECTED"; importerName: string; winnerName: string } | ServiceFailure> {
  const now = input.now ?? new Date();
  const reason = normalizeRevokeReason(input.reason);
  if (!reason.ok) return { ok: false, status: 400, code: reason.code, messageZh: reason.messageZh };
  const current = (await loadDecisions(db, input.orgId, [input.pairKey]))[0];
  if (!current || current.auditId !== input.decisionId) return { ok: false, status: 409, code: "NOTHING_TO_REVOKE", messageZh: IMPORT_LEADS_TEXT.revokeConflict };
  const revoked = await writeAliasRevoke({ orgId: input.orgId, projectId: null, userId: input.userId, pairKey: input.pairKey, decisionId: input.decisionId, reason: reason.reason, now });
  if (!revoked) return { ok: false, status: 409, code: "NOTHING_TO_REVOKE", messageZh: IMPORT_LEADS_TEXT.revokeConflict };
  return { ok: true, revokedDecision: revoked.decision, ...orgPairNames(revoked) };
}

/* ---------------------------------- 加入供应商库 ---------------------------------- */

export type AddSupplierResult = {
  supplier: { id: string; name: string; created: boolean; hasEmail: boolean; active: boolean };
  linkedLeads: number;
  messageZh: string;
};

export async function addImportLeadSupplier(input: {
  orgId: string;
  projectId: string;
  userId: string;
  exporterKey: string;
  /** CHAIN-3c：返回的视图里带调用人的真实裁决权限 */
  canDecideAliases?: boolean;
  now?: Date;
}): Promise<{ ok: true; result: AddSupplierResult; view: ImportLeadsView } | ServiceFailure> {
  const now = input.now ?? new Date();
  const state = await loadProjectState(input.orgId, input.projectId, now);
  const exporter = state.exporters.find((e) => e.exporterKey === input.exporterKey);
  if (!exporter) return { ok: false, status: 404, code: "NOT_IN_SUMMARY", messageZh: IMPORT_LEADS_TEXT.exporterNotInSummary };
  const mine = state.classified.matched.filter((s) => normalizeCompanyName(s.meta.lead.exporterName) === exporter.exporterKey);
  const sourceLabel = mine.find((s) => s.meta.sourceLabel)?.meta.sourceLabel ?? null;

  const picked = await db.$transaction(async (tx) => {
    // 同一组织同一出口商连点两次：第二次等第一次建完，再按同名关联，不会建出两家
    await advisoryLock(tx, `import-lead-supplier:${input.orgId}:${exporter.exporterKey}`);
    // 这家出口商已有线索关联过供应商 → 就用那一家（「关联新导入的」走这里）
    const alreadyLinked = mine.find((m) => m.linkedSupplier)?.linkedSupplier;
    if (alreadyLinked) {
      const row = await tx.supplier.findFirst({ where: { id: alreadyLinked.id, orgId: input.orgId }, select: { id: true, name: true, contactEmail: true, status: true } });
      if (row) return { ...row, created: false };
    }
    // 规整后同名：按名称在本组织里全量比（库里没有规整名的列，也没有唯一约束；前缀筛会漏掉「&」、全角字、单字母等写法）
    const rows = await tx.supplier.findMany({ where: { orgId: input.orgId }, orderBy: { updatedAt: "desc" }, select: { id: true, name: true, contactEmail: true, status: true } });
    const same = rows.filter((r) => normalizeCompanyName(r.name) === exporter.exporterKey);
    const hasEmail = (r: { contactEmail: string | null }) => !!r.contactEmail && EMAIL_RE.test(r.contactEmail);
    const existing = same.find((r) => r.status === "active" && hasEmail(r)) ?? same.find((r) => r.status === "active") ?? same[0];
    if (existing) return { ...existing, created: false };
    const made = await tx.supplier.create({
      data: {
        orgId: input.orgId,
        name: exporter.exporterName,
        source: TRADE_DATA_SUPPLIER_SOURCE,
        sourceDetail: `进口线索：${exporter.winnerNames.join("、")} 的出口商${sourceLabel ? `（${sourceLabel}）` : ""}`.slice(0, 500),
        status: "active",
        contactEmail: null,
        createdById: input.userId,
      },
      select: { id: true, name: true, contactEmail: true, status: true },
    });
    return { ...made, created: true };
  });

  // 线索经既有「关联供应商」流程关联（状态机、行锁、resolutionJson、审计都按既有规则）；已关联 / 已驳回的不动
  const { linkSignalToSupplier } = await import("@/lib/supplier-intel/signal-service");
  let linkedLeads = 0;
  for (const s of mine) {
    if (s.status !== "NEW" && s.status !== "REVIEWED") continue;
    try {
      await linkSignalToSupplier({ orgId: input.orgId, userId: input.userId }, s.id, { supplierId: picked.id, note: "进口线索：加入供应商库" });
      linkedLeads += 1;
    } catch (err) {
      console.warn("[import-leads] link skipped:", err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200));
    }
  }

  const hasEmail = !!picked.contactEmail && EMAIL_RE.test(picked.contactEmail);
  const active = picked.status === "active";
  const messageZh = picked.created
    ? IMPORT_LEADS_TEXT.supplierCreated
    : `${IMPORT_LEADS_TEXT.supplierLinked(picked.name)}${active ? "" : IMPORT_LEADS_TEXT.supplierInactive}${hasEmail ? "" : IMPORT_LEADS_TEXT.supplierLinkedNoEmail}`;
  await logAudit({
    userId: input.userId,
    orgId: input.orgId,
    projectId: input.projectId,
    action: IMPORT_LEAD_SUPPLIER_AUDIT_ACTION,
    targetType: "supplier",
    targetId: picked.id,
    afterData: { supplierId: picked.id, created: picked.created, exporterName: exporter.exporterName, linkedLeads },
  });
  return {
    ok: true,
    result: { supplier: { id: picked.id, name: picked.name, created: picked.created, hasEmail, active }, linkedLeads, messageZh },
    view: await loadImportLeadsView({ orgId: input.orgId, projectId: input.projectId, canEdit: true, canDecideAliases: input.canDecideAliases === true, now }),
  };
}
