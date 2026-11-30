/**
 * BIDPAGE-2 第 ① 步「找供应商、询价」— 读表、添加供应商、改在用 / 不用了（只给服务端；openspec change bid-page-sourcing-step）
 *
 * - 读表（design D2）：关联卡（含「不用了」）∪ 没取消的询价轮次里的供应商；来源、状态、询价状态都由纯函数算；
 *   报价只在金额门通过时出键；响应按白名单（不出联系方式、备注、落地价、成本）。
 * - 添加供应商（D4）：新建（同一邮箱有在用的就关联那一家，按组织 + 邮箱取事务级锁）或从库里选；一个事务里建卡并写审计。
 * - 改在用 / 不用了（D3）：有卡改卡、没卡建卡（并发撞唯一键改为更新）；状态没变不写库。
 * 审计两个槽位一律写对象字面量（FIX-26 的全仓审计守卫只认字面量）。不发通知、不建审批卡、不调用模型。
 */
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit/logger";
import { isSupplierIntelEnabledForOrg } from "@/lib/supplier-intel/flags";
import { isAutoSupplierRunEnabledForOrg } from "@/lib/tender-intel/sourcing-flags";
import { loadAnalysisAndPool } from "@/lib/tender-intel/sourcing-suggestions";
import { TENDER_SEND_RFQ_TYPE } from "@/lib/tender-rfq/types";
import {
  SOURCING_TEXT,
  SYSTEM_FOUND_ORIGINS,
  inUseOfRole,
  isEmailReady,
  sortRows,
  supplierInquiryStatus,
  supplierSourceOf,
  workspaceHrefOf,
  type AddSupplierRequest,
  type SendCardFact,
  type SourcingRow,
  type SourcingView,
  type SupplierQuote,
} from "./contract";

type Tx = Prisma.TransactionClient;

export class SourcingError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SourcingError";
  }
}

const LINK_TARGET = "project_supplier_link";

/** 出错日志只记错误类型与库的错误码，不记 message（Prisma 校验错误的 message 里可能带供应商名称与邮箱） */
export function logSafe(e: unknown): string {
  if (e instanceof Prisma.PrismaClientKnownRequestError) return `${e.name} ${e.code}`;
  return e instanceof Error ? e.name : typeof e;
}

/* ---------------------------------- 读表 ---------------------------------- */

const num = (v: Prisma.Decimal | number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));

export async function loadSourcingView(input: {
  orgId: string;
  projectId: string;
  canEdit: boolean;
  canViewAmounts: boolean;
  /** 组织在职成员或超级管理员（寻源建议入口与寻源建议卡同一组条件） */
  activeMember: boolean;
  /** 真的是本组织在职成员（超级管理员也要是成员）：「让系统去找」调的接口不给平台旁路 */
  realMember: boolean;
}): Promise<SourcingView> {
  const { orgId, projectId, canViewAmounts } = input;
  const [links, items, cards] = await Promise.all([
    db.projectSupplierLink.findMany({ where: { projectId, orgId }, select: { supplierId: true, role: true, rejectReason: true, createdAt: true } }),
    db.inquiryItem.findMany({
      where: { inquiry: { projectId, project: { orgId }, status: { not: "canceled" } } },
      select: {
        supplierId: true,
        status: true,
        createdAt: true,
        inquiryId: true,
        inquiry: { select: { roundNumber: true } },
        ...(canViewAmounts ? { unitPrice: true, totalPrice: true, currency: true } : {}),
      },
    }),
    // 与入口的轮次锁同一口径：待批（不看过期）+ 已批准正在发出
    db.pendingAction.findMany({
      where: { orgId, projectId, type: TENDER_SEND_RFQ_TYPE, status: { in: ["pending", "approved"] } },
      select: { status: true, expiresAt: true, payload: true },
    }),
  ]);

  const supplierIds = [...new Set([...links.map((l) => l.supplierId), ...items.map((i) => i.supplierId)])];
  const [suppliers, externalCandidates, linkedSignals] = supplierIds.length
    ? await Promise.all([
        db.supplier.findMany({ where: { id: { in: supplierIds }, orgId }, select: { id: true, name: true, source: true, status: true, contactEmail: true } }),
        db.supplierCandidate.findMany({
          where: { orgId, supplierId: { in: supplierIds }, originSource: { in: [...SYSTEM_FOUND_ORIGINS] }, searchRun: { projectId } },
          select: { supplierId: true },
        }),
        db.supplierDiscoverySignal.findMany({ where: { orgId, projectId, status: "LINKED", linkedSupplierId: { in: supplierIds } }, select: { linkedSupplierId: true } }),
      ])
    : [[], [], []];

  const now = Date.now();
  // 卡 → 这一轮里的供应商（载荷 items[].supplierId）
  const cardsBySupplier = new Map<string, SendCardFact[]>();
  for (const c of cards) {
    const payload = (c.payload ?? {}) as { roundNumber?: unknown; items?: Array<{ supplierId?: unknown }> };
    const round = typeof payload.roundNumber === "number" ? payload.roundNumber : null;
    const fact: SendCardFact = { status: c.status === "approved" ? "approved" : "pending", roundNumber: round, expired: c.expiresAt.getTime() <= now };
    for (const it of Array.isArray(payload.items) ? payload.items : []) {
      if (typeof it?.supplierId !== "string") continue;
      const arr = cardsBySupplier.get(it.supplierId) ?? [];
      arr.push(fact);
      cardsBySupplier.set(it.supplierId, arr);
    }
  }
  const external = new Set(externalCandidates.map((c) => c.supplierId));
  const signals = new Set(linkedSignals.map((s) => s.linkedSupplierId).filter((x): x is string => !!x));
  const linkBy = new Map(links.map((l) => [l.supplierId, l]));
  const itemsBy = new Map<string, typeof items>();
  for (const it of items) itemsBy.set(it.supplierId, [...(itemsBy.get(it.supplierId) ?? []), it]);

  const rows = suppliers.map((s) => {
    const link = linkBy.get(s.id) ?? null;
    const mine = itemsBy.get(s.id) ?? [];
    const inUse = link ? inUseOfRole(link.role) : true;
    const firstInquiryAt = mine.reduce((m, it) => Math.min(m, it.createdAt.getTime()), Number.POSITIVE_INFINITY);
    const row: SourcingRow & { sortAt: number } = {
      supplierId: s.id,
      name: s.name,
      source: supplierSourceOf({ supplierSource: s.source ?? null, externalCandidateInProject: external.has(s.id), linkedSignalInProject: signals.has(s.id) }),
      inUse,
      reason: !inUse ? (link?.rejectReason?.trim() || null) : null,
      supplierInactive: s.status !== "active",
      inquiry: supplierInquiryStatus(
        mine.map((it) => ({ status: it.status, roundNumber: it.inquiry.roundNumber })),
        cardsBySupplier.get(s.id) ?? [],
      ),
      emailReady: s.status === "active" && isEmailReady(s.contactEmail),
      sortAt: link ? link.createdAt.getTime() : firstInquiryAt,
    };
    if (canViewAmounts) {
      const quoted = mine.filter((it) => it.status === "quoted").sort((a, b) => b.inquiry.roundNumber - a.inquiry.roundNumber)[0] as
        | (typeof mine)[number] & { unitPrice?: Prisma.Decimal | null; totalPrice?: Prisma.Decimal | null; currency?: string | null }
        | undefined;
      row.quote = quoted ? ({ unitPrice: num(quoted.unitPrice), totalPrice: num(quoted.totalPrice), currency: quoted.currency || "CAD" } satisfies SupplierQuote) : null;
    }
    return row;
  });

  const sorted = sortRows(rows).map((r) => {
    const { sortAt, ...row } = r;
    void sortAt;
    return row;
  });
  const intelOn = isSupplierIntelEnabledForOrg(orgId);
  let sourcingSummary: SourcingView["sourcingSummary"] = null;
  if (canViewAmounts && input.activeMember && intelOn && isAutoSupplierRunEnabledForOrg(orgId)) {
    const pool = await loadAnalysisAndPool(orgId, projectId);
    sourcingSummary = { poolCount: pool.autoPoolCount };
  }
  return {
    rows: sorted,
    canEdit: input.canEdit,
    canViewAmounts,
    supplierSearch: intelOn && input.canEdit && input.realMember ? { enabled: true } : null,
    sourcingSummary,
    workspaceHref: workspaceHrefOf(projectId),
  };
}

/* -------------------------------- 添加供应商 -------------------------------- */

async function advisoryLock(tx: Tx, key: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${key}))) AS l`;
}

export type AddSupplierResult = { supplierId: string; name: string; createdSupplier: boolean; matchedExisting: boolean; alreadyLinked: boolean };

/** 同一项目、同一家供应商的关联卡一次只让一个事务读改（添加与改状态共用；并发连点时后到的等前一个提交后再读） */
const lockLink = (tx: Tx, projectId: string, supplierId: string) => advisoryLock(tx, `bid-page-link:${projectId}:${supplierId}`);

/** 关联到本项目（在用）；已在本项目且在用 → 不写；是「不用了」→ 改回在用；没有卡 → 建 */
async function linkInUse(
  tx: Tx,
  input: { orgId: string; projectId: string; userId: string; supplierId: string; createdSupplier: boolean },
): Promise<{ alreadyLinked: boolean }> {
  await lockLink(tx, input.projectId, input.supplierId);
  const existing = await tx.projectSupplierLink.findFirst({ where: { projectId: input.projectId, supplierId: input.supplierId }, select: { id: true, role: true, rejectReason: true } });
  if (existing && inUseOfRole(existing.role)) return { alreadyLinked: true };
  if (existing) {
    await tx.projectSupplierLink.update({ where: { id: existing.id }, data: { role: "candidate", rejectReason: null } });
    await writeAuditLog(tx, {
      userId: input.userId,
      orgId: input.orgId,
      projectId: input.projectId,
      action: "project_supplier_link_updated",
      targetType: LINK_TARGET,
      targetId: existing.id,
      beforeData: { role: existing.role, rejectReason: existing.rejectReason },
      afterData: { role: "candidate", rejectReason: null, via: "bid_page_add" },
    });
    return { alreadyLinked: false };
  }
  const link = await tx.projectSupplierLink.create({ data: { orgId: input.orgId, projectId: input.projectId, supplierId: input.supplierId, role: "candidate" }, select: { id: true } });
  await writeAuditLog(tx, {
    userId: input.userId,
    orgId: input.orgId,
    projectId: input.projectId,
    action: "project_supplier_linked",
    targetType: LINK_TARGET,
    targetId: link.id,
    afterData: { supplierId: input.supplierId, role: "candidate", via: "bid_page_add", createdSupplier: input.createdSupplier },
  });
  return { alreadyLinked: false };
}

/** Prisma 的不分大小写 equals 生成 ILIKE：`%`、`_`、`\` 先转义，免得「info_cn@」配上「info.cn@」 */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function addSupplierToProject(input: { orgId: string; projectId: string; userId: string; request: AddSupplierRequest }): Promise<AddSupplierResult> {
  try {
    return await addSupplierOnce(input);
  } catch (e) {
    // 与别处（如采购工作台的旧接口）同时建同一张关联卡：后到的撞唯一键 → 再走一遍（这时已有卡，按已在本项目处理）
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return addSupplierOnce(input);
    throw e;
  }
}

async function addSupplierOnce(input: { orgId: string; projectId: string; userId: string; request: AddSupplierRequest }): Promise<AddSupplierResult> {
  const { orgId, projectId, userId, request } = input;
  return db.$transaction(async (tx) => {
    if (request.mode === "existing") {
      const s = await tx.supplier.findFirst({ where: { id: request.supplierId, orgId, status: "active" }, select: { id: true, name: true } });
      if (!s) throw new SourcingError(404, SOURCING_TEXT.errors.notInLibrary);
      const { alreadyLinked } = await linkInUse(tx, { orgId, projectId, userId, supplierId: s.id, createdSupplier: false });
      return { supplierId: s.id, name: s.name, createdSupplier: false, matchedExisting: false, alreadyLinked };
    }
    const emailKey = request.email.toLowerCase();
    // 同一邮箱连点两次：第二次等第一次建完，再按同一邮箱关联，不会建出两家（锁的键用邮箱的 sha256，不带明文）
    await advisoryLock(tx, `bid-page-supplier:${orgId}:${createHash("sha256").update(emailKey).digest("hex")}`);
    const candidates = await tx.supplier.findMany({
      where: { orgId, status: "active", contactEmail: { equals: escapeLike(request.email), mode: "insensitive" } },
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: { id: true, name: true, contactEmail: true },
    });
    // 再按原样比一次（不分大小写），只认真的同一邮箱
    const same = candidates.find((c) => (c.contactEmail ?? "").toLowerCase() === emailKey) ?? null;
    if (same) {
      const { alreadyLinked } = await linkInUse(tx, { orgId, projectId, userId, supplierId: same.id, createdSupplier: false });
      return { supplierId: same.id, name: same.name, createdSupplier: false, matchedExisting: true, alreadyLinked };
    }
    const made = await tx.supplier.create({
      data: {
        orgId,
        name: request.name,
        contactEmail: request.email,
        contactName: request.contactName,
        contactPhone: request.phone,
        source: "other",
        sourceDetail: "标书与报价页添加",
        status: "active",
        createdById: userId,
      },
      select: { id: true, name: true },
    });
    await linkInUse(tx, { orgId, projectId, userId, supplierId: made.id, createdSupplier: true });
    return { supplierId: made.id, name: made.name, createdSupplier: true, matchedExisting: false, alreadyLinked: false };
  });
}

/* ------------------------------ 在用 / 不用了 ------------------------------ */

export type SetInUseResult = { supplierId: string; inUse: boolean; reason: string | null; changed: boolean };

async function setInUseOnce(input: { orgId: string; projectId: string; userId: string; supplierId: string; inUse: boolean; reason: string | null }): Promise<SetInUseResult> {
  const { orgId, projectId, userId, supplierId, inUse, reason } = input;
  return db.$transaction(async (tx) => {
    const supplier = await tx.supplier.findFirst({ where: { id: supplierId, orgId }, select: { id: true } });
    if (supplier) await lockLink(tx, projectId, supplierId);
    const link = supplier ? await tx.projectSupplierLink.findFirst({ where: { projectId, supplierId }, select: { id: true, role: true, rejectReason: true } }) : null;
    const inInquiry = supplier && !link ? await tx.inquiryItem.findFirst({ where: { supplierId, inquiry: { projectId, project: { orgId }, status: { not: "canceled" } } }, select: { id: true } }) : null;
    if (!supplier || (!link && !inInquiry)) throw new SourcingError(404, SOURCING_TEXT.errors.notInProject);

    const role = inUse ? "candidate" : "rejected";
    const rejectReason = inUse ? null : reason;
    if (link) {
      const nowInUse = inUseOfRole(link.role);
      // 状态没变：在用 → 在用不写；不用了 → 不用了且原因相同也不写
      if (nowInUse === inUse && (inUse || (link.rejectReason ?? null) === rejectReason)) return { supplierId, inUse, reason: nowInUse ? null : (link.rejectReason ?? null), changed: false };
      await tx.projectSupplierLink.update({ where: { id: link.id }, data: { role, rejectReason, ...(inUse ? {} : { selected: false }) } });
      await writeAuditLog(tx, {
        userId,
        orgId,
        projectId,
        action: "project_supplier_link_updated",
        targetType: LINK_TARGET,
        targetId: link.id,
        beforeData: { role: link.role, rejectReason: link.rejectReason },
        afterData: { role, rejectReason, via: "bid_page" },
      });
      return { supplierId, inUse, reason: rejectReason, changed: true };
    }
    // 只在询价里、没有关联卡：在用本来就是默认，不写；改成不用了才建卡
    if (inUse) return { supplierId, inUse: true, reason: null, changed: false };
    const made = await tx.projectSupplierLink.create({ data: { orgId, projectId, supplierId, role, rejectReason }, select: { id: true } });
    await writeAuditLog(tx, {
      userId,
      orgId,
      projectId,
      action: "project_supplier_linked",
      targetType: LINK_TARGET,
      targetId: made.id,
      afterData: { supplierId, role, rejectReason, via: "bid_page" },
    });
    return { supplierId, inUse, reason: rejectReason, changed: true };
  });
}

export async function setSupplierInUse(input: { orgId: string; projectId: string; userId: string; supplierId: string; inUse: boolean; reason: string | null }): Promise<SetInUseResult> {
  try {
    return await setInUseOnce(input);
  } catch (e) {
    // 两次并发都要建卡：后到的撞唯一键 → 再走一遍（这时已有卡，按改卡处理）
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return setInUseOnce(input);
    throw e;
  }
}
