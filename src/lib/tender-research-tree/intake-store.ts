/**
 * 一键送页（TREE-6）的存放与读取（design D1）。
 *
 * - 正文（粘贴的文字、PDF 取出的文字、截图的抄录）写成一个 JSON 文件，放私有文件存储 `research-intake-text/<项目>/<补页号>/`
 *   （/api/files 不认这个开头，浏览器取不到，只有服务端读）；原文件（截图、PDF）另存一个文件，放
 *   `projects/<项目>/research-intake/<补页号>/…`（证据表的「看原图」/「看原文件」经 /api/files 读，要项目读权限）。
 * - 审计记一行 `research.page_intake`（记在提交人名下、targetType research_project、targetId 项目号，**不填** projectId 列，
 *   免得进项目动态）：只有版本、补页号、支、方式、网址、网址清洗过没有、标题、字数、正文的 sha256、文件路径、清洗过的原文件名、
 *   页数——不记正文。撤回记一行 `research.page_intake_withdraw`（补页号、支）。
 * - 读补页按项目取这两种行，再按需读正文 JSON：读出来的 sha256 或字数对不上就当这一页不存在。
 *
 * 文件存储在测试里经 `__setIntakeFileStoreForTest` 换成假的（只在 NODE_ENV=test 的进程里生效）。本模块不打印、不把正文放进
 * 错误信息。零 schema：库里只多审计行。
 */

import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit/logger";
import { deleteBlob, putPrivateBlob, readBlobBuffer } from "@/lib/files/blob-access";
import { hasOrgRole, hasProjectRole, isSuperAdmin } from "@/lib/rbac/roles";
import { isResearchTreeEnabledForOrgWithEnv, isResearchTreeSwitchOn } from "./flags";
import {
  INTAKE_FILE_CONTENT_TYPE,
  INTAKE_LIMITS,
  INTAKE_TEXT_ZH,
  intakeDirOf,
  isIntakeBranchKey,
  isIntakeId,
  isIntakeKind,
  type IntakeBranchKey,
} from "./intake-pure";
import type { BranchIntakePage, BranchIntakeSet, IntakeTextResult } from "./deps";
import type { IntakeKind } from "./types";

export const INTAKE_AUDIT_ACTION = "research.page_intake" as const;
export const INTAKE_WITHDRAW_AUDIT_ACTION = "research.page_intake_withdraw" as const;
export const INTAKE_AUDIT_TARGET_TYPE = "research_project" as const;
export const INTAKE_RECORD_VERSION = 1 as const;

/** 读审计索引时最多取最新的几行（每个项目最多 20 页有效补页；撤回的另算） */
const MAX_INDEX_ROWS = 1_000;

/* ───────────────────────────── 文件存储 ───────────────────────────── */

export type IntakeFileStore = {
  /** 这个环境配没配私有文件存储 */
  configured: () => boolean;
  put: (pathname: string, body: Buffer, contentType: string) => Promise<void>;
  /** 读不到 → null */
  read: (pathname: string) => Promise<Buffer | null>;
  remove: (pathname: string) => Promise<void>;
};

const productionFileStore: IntakeFileStore = {
  configured: () =>
    Boolean(process.env.BLOB_PRIVATE_READ_WRITE_TOKEN || process.env.BLOB_READ_WRITE_TOKEN || process.env.PRODUCT_CONTENT_LOCAL_STORE === "1"),
  put: async (pathname, body, contentType) => {
    await putPrivateBlob({ pathname, body, contentType });
  },
  read: async (pathname) => (await readBlobBuffer(pathname))?.buffer ?? null,
  remove: (pathname) => deleteBlob(pathname),
};

let testFileStore: IntakeFileStore | null = null;

/** 测试注入：只在 NODE_ENV=test 的进程里可用 */
export function __setIntakeFileStoreForTest(store: IntakeFileStore | null): void {
  if (process.env.NODE_ENV !== "test") throw new Error("__setIntakeFileStoreForTest 只能在测试进程里调用");
  testFileStore = store;
}

export function intakeFileStore(): IntakeFileStore {
  return testFileStore && process.env.NODE_ENV === "test" ? testFileStore : productionFileStore;
}

/* ───────────────────────────── 补页号与路径 ───────────────────────────── */

export function newIntakeId(): string {
  return `ri_${randomBytes(12).toString("hex")}`;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * 补页正文（粘贴的文字、PDF 取出的文字、截图的抄录）放在 /api/files 不认的前缀下（D1）：那个代理对不认识的开头一律 404，
 * 浏览器取不到，只有服务端（分支与核对员）按审计行里的路径读。原文件（截图、PDF）留在项目目录下，证据表要给人「看原图」。
 */
export const INTAKE_TEXT_PREFIX = "research-intake-text" as const;

export function intakeContentPath(projectId: string, intakeId: string): string {
  return `${INTAKE_TEXT_PREFIX}/${projectId}/${intakeId}/content.json`;
}

export function intakeOriginalPath(projectId: string, intakeId: string, ext: keyof typeof INTAKE_FILE_CONTENT_TYPE): string {
  return `${intakeDirOf(projectId, intakeId)}/original.${ext}`;
}

/* ───────────────────────────── 审计索引 ───────────────────────────── */

/** 审计里的一页补页（不含正文） */
export type IntakeIndexEntry = {
  intakeId: string;
  branchKey: IntakeBranchKey;
  kind: IntakeKind;
  url: string | null;
  urlCleaned: boolean;
  title: string | null;
  chars: number;
  sha256: string;
  contentPath: string;
  /** 截图与 PDF 的原文件（粘贴为 null） */
  filePath: string | null;
  fileName: string | null;
  pages: number | null;
  userId: string | null;
  at: string;
  withdrawn: boolean;
  withdrawnAt: string | null;
};

type AuditClient = Pick<Prisma.TransactionClient, "auditLog">;

function parseAfter(raw: unknown): Record<string, unknown> | null {
  let d: unknown = raw;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch {
      return null;
    }
  }
  return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/** 一行 research.page_intake → 索引项；形状不对、路径不在本项目这一页的目录下 → null */
function entryOf(projectId: string, a: Record<string, unknown>, userId: string | null, at: Date): IntakeIndexEntry | null {
  const intakeId = a.intakeId;
  if (!isIntakeId(intakeId) || !isIntakeBranchKey(a.branchKey) || !isIntakeKind(a.kind)) return null;
  const sha = str(a.sha256);
  const chars = num(a.chars);
  if (!sha || !/^[0-9a-f]{64}$/.test(sha) || chars === null) return null;
  const contentPath = intakeContentPath(projectId, intakeId);
  if (a.contentPath !== contentPath) return null;
  const fp = str(a.filePath);
  const dir = intakeDirOf(projectId, intakeId);
  const filePath = fp && new RegExp(`^${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/original\\.(?:png|jpg|webp|pdf)$`).test(fp) ? fp : null;
  if (fp && !filePath) return null;
  return {
    intakeId,
    branchKey: a.branchKey,
    kind: a.kind,
    url: str(a.url),
    urlCleaned: a.urlCleaned === true,
    title: str(a.title),
    chars,
    sha256: sha,
    contentPath,
    filePath,
    fileName: str(a.fileName),
    pages: num(a.pages),
    userId,
    at: at.toISOString(),
    withdrawn: false,
    withdrawnAt: null,
  };
}

/** 本项目的补页（按提交先后；撤回的标上撤回时间）。只读审计行，不读正文 */
export async function loadProjectIntakeIndex(orgId: string, projectId: string, client: AuditClient = db): Promise<IntakeIndexEntry[]> {
  const rows = await client.auditLog.findMany({
    where: { orgId, targetType: INTAKE_AUDIT_TARGET_TYPE, targetId: projectId, action: { in: [INTAKE_AUDIT_ACTION, INTAKE_WITHDRAW_AUDIT_ACTION] } },
    select: { action: true, afterData: true, createdAt: true, userId: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_INDEX_ROWS,
  });
  const entries = new Map<string, IntakeIndexEntry>();
  const withdrawals: Array<{ intakeId: string; at: Date }> = [];
  for (const r of rows.slice().reverse()) {
    const a = parseAfter(r.afterData);
    if (!a) continue;
    if (r.action === INTAKE_AUDIT_ACTION) {
      const e = entryOf(projectId, a, r.userId, r.createdAt);
      if (e && !entries.has(e.intakeId)) entries.set(e.intakeId, e);
    } else if (isIntakeId(a.intakeId)) {
      withdrawals.push({ intakeId: a.intakeId, at: r.createdAt });
    }
  }
  for (const w of withdrawals) {
    const e = entries.get(w.intakeId);
    if (e && !e.withdrawn) {
      e.withdrawn = true;
      e.withdrawnAt = w.at.toISOString();
    }
  }
  return [...entries.values()];
}

/** 有效补页的条数：每支与整个项目（撤回的不算） */
export function validIntakeCounts(entries: ReadonlyArray<IntakeIndexEntry>): { total: number; perBranch: Map<string, number> } {
  const perBranch = new Map<string, number>();
  let total = 0;
  for (const e of entries) {
    if (e.withdrawn) continue;
    total += 1;
    perBranch.set(e.branchKey, (perBranch.get(e.branchKey) ?? 0) + 1);
  }
  return { total, perBranch };
}

/** 再收一页会不会超上限（D11）：超了 → 中文句；没超 → null */
export function intakeCapReason(entries: ReadonlyArray<IntakeIndexEntry>, branchKey: string): string | null {
  const c = validIntakeCounts(entries);
  if ((c.perBranch.get(branchKey) ?? 0) >= INTAKE_LIMITS.PER_BRANCH) return INTAKE_TEXT_ZH.branchCap;
  if (c.total >= INTAKE_LIMITS.PER_PROJECT) return INTAKE_TEXT_ZH.projectCap;
  return null;
}

/* ───────────────────────────── 正文 ───────────────────────────── */

/** 读一页补页的正文：读不到、读出来的哈希或字数对不上 → null（当这一页不存在） */
export async function readIntakeText(entry: Pick<IntakeIndexEntry, "contentPath" | "sha256" | "chars" | "intakeId">, store: IntakeFileStore = intakeFileStore()): Promise<string | null> {
  try {
    const buf = await store.read(entry.contentPath);
    if (!buf) return null;
    const j = parseAfter(buf.toString("utf8"));
    const text = j && j.intakeId === entry.intakeId ? str(j.text) : null;
    if (text === null || text.length !== entry.chars || sha256Hex(text) !== entry.sha256) return null;
    return text;
  } catch {
    return null;
  }
}

/** 提交人的显示名（只给名字；没填名字的不显示） */
export async function loadIntakeUserNames(ids: ReadonlyArray<string | null>): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (want.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: want } }, select: { id: true, name: true } });
  return new Map(users.filter((u) => u.name && u.name.trim()).map((u) => [u.id, u.name!.trim()]));
}

/**
 * 一支开跑时读的补页（D3）：本项目给这一支的有效补页，最新的优先、最多 5 页；正文读不出来或哈希对不上的当不存在。
 * 另给审计索引里的有效页数（第二波照跑按它判）。
 */
export async function loadBranchIntakePages(orgId: string, projectId: string, branchKey: string): Promise<BranchIntakeSet> {
  if (!isIntakeBranchKey(branchKey)) return { validCount: 0, pages: [] };
  const valid = (await loadProjectIntakeIndex(orgId, projectId))
    .filter((e) => e.branchKey === branchKey && !e.withdrawn)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const entries = valid.slice(0, INTAKE_LIMITS.PAGES_PER_BRANCH_RUN);
  if (entries.length === 0) return { validCount: 0, pages: [] };
  const store = intakeFileStore();
  const names = await loadIntakeUserNames(entries.map((e) => e.userId));
  const out: BranchIntakePage[] = [];
  for (const e of entries) {
    const text = await readIntakeText(e, store);
    if (text === null) continue;
    out.push({
      intakeId: e.intakeId,
      kind: e.kind,
      url: e.url,
      title: e.title,
      text,
      byUserId: e.userId,
      byName: e.userId ? names.get(e.userId) ?? null : null,
      at: e.at,
    });
  }
  return { validCount: valid.length, pages: out };
}

/** 核对员按补页号读正文（D5）：只认本项目的；撤回了 → withdrawn；不存在或读不出来 → unreadable */
export async function loadIntakeTexts(orgId: string, projectId: string, intakeIds: ReadonlyArray<string>): Promise<Map<string, IntakeTextResult>> {
  const out = new Map<string, IntakeTextResult>();
  if (intakeIds.length === 0) return out;
  const byId = new Map((await loadProjectIntakeIndex(orgId, projectId)).map((e) => [e.intakeId, e]));
  const store = intakeFileStore();
  for (const id of new Set(intakeIds)) {
    const e = byId.get(id);
    if (!e) {
      out.set(id, { status: "unreadable" });
      continue;
    }
    if (e.withdrawn) {
      out.set(id, { status: "withdrawn" });
      continue;
    }
    const text = await readIntakeText(e, store);
    out.set(id, text === null ? { status: "unreadable" } : { status: "ok", text });
  }
  return out;
}

/* ───────────────────────────── 写 ───────────────────────────── */

export type IntakeFileInput = { bytes: Buffer; ext: keyof typeof INTAKE_FILE_CONTENT_TYPE };

/** 先把正文 JSON 与原文件写进私有文件存储（审计行在事务里另写）；写不进去抛错（调用方删掉已写的、回固定中文句） */
export async function saveIntakeFiles(
  store: IntakeFileStore,
  input: { projectId: string; intakeId: string; text: string; file: IntakeFileInput | null },
): Promise<{ contentPath: string; filePath: string | null; written: string[] }> {
  const contentPath = intakeContentPath(input.projectId, input.intakeId);
  const filePath = input.file ? intakeOriginalPath(input.projectId, input.intakeId, input.file.ext) : null;
  const written: string[] = [];
  try {
    await store.put(contentPath, Buffer.from(JSON.stringify({ v: INTAKE_RECORD_VERSION, intakeId: input.intakeId, text: input.text }), "utf8"), "application/json");
    written.push(contentPath);
    if (input.file && filePath) {
      await store.put(filePath, input.file.bytes, INTAKE_FILE_CONTENT_TYPE[input.file.ext]);
      written.push(filePath);
    }
  } catch {
    await removeIntakeFiles(store, written);
    throw new Error("INTAKE_FILE_WRITE_FAILED");
  }
  return { contentPath, filePath, written };
}

/** 删掉已写的文件（尽力而为：删不掉也不抛错） */
export async function removeIntakeFiles(store: IntakeFileStore, paths: ReadonlyArray<string>): Promise<void> {
  for (const p of paths) {
    try {
      await store.remove(p);
    } catch {
      // 留下的文件没有审计行指向它，读补页时不会读到
    }
  }
}

/** 审计行 research.page_intake 的内容（不含正文；D1） */
export type IntakeAuditData = {
  v: typeof INTAKE_RECORD_VERSION;
  intakeId: string;
  branchKey: IntakeBranchKey;
  kind: IntakeKind;
  url: string | null;
  urlCleaned: boolean;
  title: string | null;
  chars: number;
  sha256: string;
  contentPath: string;
  filePath: string | null;
  fileName: string | null;
  pages: number | null;
};

export async function writeIntakeAudit(client: AuditClient, input: { orgId: string; userId: string; projectId: string; data: IntakeAuditData }): Promise<void> {
  // 不带 projectId 列：和调研游标一样不进项目的「最近动态」
  await writeAuditLog(client, {
    userId: input.userId,
    orgId: input.orgId,
    action: INTAKE_AUDIT_ACTION,
    targetType: INTAKE_AUDIT_TARGET_TYPE,
    targetId: input.projectId,
    afterData: input.data,
  });
}

export async function writeIntakeWithdrawAudit(
  client: AuditClient,
  input: { orgId: string; userId: string; projectId: string; intakeId: string; branchKey: IntakeBranchKey },
): Promise<void> {
  await writeAuditLog(client, {
    userId: input.userId,
    orgId: input.orgId,
    action: INTAKE_WITHDRAW_AUDIT_ACTION,
    targetType: INTAKE_AUDIT_TARGET_TYPE,
    targetId: input.projectId,
    afterData: { v: INTAKE_RECORD_VERSION, intakeId: input.intakeId, branchKey: input.branchKey },
  });
}

/* ───────────────────────────── PDF 的文字层 ───────────────────────────── */

/**
 * PDF 前 50 页的文字层（D7）：用既有的 unpdf（与一键分析同一个引擎），只取前 50 页、一页一页取（不先把整份都取一遍），
 * 文字照 unpdf 的拼法（每段文字、行尾换行）。解析出错抛给调用方（接口回固定的中文句）。
 */
export async function extractIntakePdfPages(bytes: Uint8Array, maxPages: number = INTAKE_LIMITS.PDF_MAX_PAGES): Promise<{ totalPages: number; pages: Array<{ pageNumber: number; contentText: string }> }> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const n = Math.min(pdf.numPages, Math.max(0, maxPages));
    const pages: Array<{ pageNumber: number; contentText: string }> = [];
    for (let i = 1; i <= n; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => {
          const item = it as { str?: unknown; hasEOL?: unknown };
          return typeof item.str === "string" ? item.str + (item.hasEOL === true ? "\n" : "") : "";
        })
        .join("");
      pages.push({ pageNumber: i, contentText: text });
    }
    return { totalPages: pdf.numPages, pages };
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
}

/* ───────────────────────────── 补页页面 ───────────────────────────── */

/**
 * 补页页面的当前组织（与路由门的选法一致）：平台 super_admin 用自己选的当前组织；别人只有一家可用组织就用它，几家时用
 * 当前组织且须是其中之一；否则没有。
 */
export async function resolveIntakeOrgId(user: { id: string; role: string | null; activeOrgId: string | null }): Promise<string | null> {
  if (isSuperAdmin(user.role ?? "")) return user.activeOrgId;
  const rows = await db.organizationMember.findMany({
    where: { userId: user.id, status: "active", org: { status: { not: "archived" } } },
    select: { orgId: true },
  });
  const ids = rows.map((r) => r.orgId);
  if (ids.length === 1) return ids[0]!;
  return user.activeOrgId && ids.includes(user.activeOrgId) ? user.activeOrgId : null;
}

export type IntakePageUser = { id: string; role: string | null; status: string; activeOrgId: string | null };
export type IntakePageDecision = { kind: "login" } | { kind: "not_found" } | { kind: "ok"; projects: Array<{ id: string; name: string }> };

/**
 * 补页页面（`/research-intake`）给谁看什么（D8、D11）：先判总开关（关 → 找不到页面，不读用户、成员与项目）；再读用户（没有或
 * 停用 → 去登录）；当前组织没有或开关对它关着 → 找不到页面（不读项目）；否则给能补页的项目列表。
 */
export async function decideIntakePage(
  userId: string | null,
  deps: { env?: Record<string, string | undefined>; loadUser?: (id: string) => Promise<IntakePageUser | null> } = {},
): Promise<IntakePageDecision> {
  const env = deps.env ?? process.env;
  if (!isResearchTreeSwitchOn(env)) return { kind: "not_found" };
  if (!userId) return { kind: "login" };
  const loadUser =
    deps.loadUser ??
    (async (id: string) => {
      // 与路由门同一个取用户的办法（含以岗位预览）
      const { ROUTE_GATE_LOADER } = await import("@/lib/navigation/context-server");
      return ROUTE_GATE_LOADER.loadUser(id);
    });
  const user = await loadUser(userId);
  if (!user || user.status !== "active") return { kind: "login" };
  const orgId = await resolveIntakeOrgId(user);
  if (!orgId || !isResearchTreeEnabledForOrgWithEnv(orgId, env)) return { kind: "not_found" };
  return { kind: "ok", projects: await listIntakeProjects({ id: user.id, role: user.role }, orgId) };
}

/**
 * 补页页面能选的项目（D8）：本组织、已分发的招投标项目里自己能改的（与项目写权限同一口径：平台 super_admin、组织
 * 管理员以上、项目负责人、项目管理员），按最近更新排、最多 50 个。只给编号与名字。
 */
export async function listIntakeProjects(user: { id: string; role: string | null }, orgId: string, take = 50): Promise<Array<{ id: string; name: string }>> {
  const base: Prisma.ProjectWhereInput = { orgId, workDomain: "tender", intakeStatus: "dispatched" };
  let where: Prisma.ProjectWhereInput = base;
  if (!isSuperAdmin(user.role ?? "")) {
    const om = await db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId: user.id } }, select: { role: true, status: true } });
    const orgAdmin = om?.status === "active" && hasOrgRole(om.role, "org_admin");
    if (!orgAdmin) {
      const adminRoles = ["project_admin", "operator", "tester", "accounting", "viewer"].filter((r) => hasProjectRole(r, "project_admin"));
      where = { ...base, OR: [{ ownerId: user.id }, { members: { some: { userId: user.id, status: "active", role: { in: adminRoles } } } }] };
    }
  }
  return db.project.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take, select: { id: true, name: true } });
}
