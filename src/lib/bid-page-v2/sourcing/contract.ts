/**
 * BIDPAGE-2 第 ① 步「找供应商、询价」— 纯函数与文案（前端也引用；openspec change bid-page-sourcing-step）
 *
 * 只引能进浏览器的模块（源码断言看住）：表的来源 / 在用 / 询价状态 / 报价单元格 / 排序 / 预先勾选 / 请求校验 /
 * 「回复截止」与「让系统去找」的写法。读库、开关、守卫都在服务端（service.ts、copy-server.ts、amounts-gate.ts）。
 */
import { formatMoneyZh } from "../next-step";

/* ---------------------------------- 文案 ---------------------------------- */

export const SOURCING_TEXT = {
  title: "本项目的供应商",
  columns: { supplier: "供应商", source: "来源", status: "状态", inquiry: "询价状态", quote: "报价", actions: "操作" },
  inUse: "在用",
  notInUse: "不用了",
  supplierInactive: "供应商已停用",
  emptyEditSearch: "还没有供应商。添加一家，或让系统去找。",
  emptyEdit: "还没有供应商。添加一家。",
  emptyReadOnly: "还没有供应商。",
  loadError: "供应商表没加载出来，请刷新页面。",
  entryLoadError: "询价入口没加载出来，「起草询价」暂时不可用。",
  entryStale: "询价入口这次没刷新成功，下面是上一次的状态。",
  roundsHidden: "询价轮次里有供应商报价，所以轮次明细只给项目负责人和有财务查看权的同事看。各家的询价状态在上面的表里。",
  addSupplier: "添加供应商",
  addNew: "新建一家",
  addFromLibrary: "从供应商库选",
  fieldName: "名称",
  fieldEmail: "邮箱",
  fieldContact: "联系人（可不填）",
  fieldPhone: "电话（可不填）",
  librarySearch: "按名称搜",
  libraryEmpty: "供应商库里没有可选的（已在本项目的不再列出）",
  libraryNoMatch: "没有找到匹配的供应商（已在本项目的不再列出）",
  libraryAllLinked: "列出来的这些都已在本项目里，按名称搜可以找别的",
  libraryError: "供应商库没加载出来，请重试",
  loading: "正在读取…",
  retry: "重试",
  roundsEmptyReadOnly: "还没有询价轮次。",
  save: "添加",
  cancel: "取消",
  findBySystem: "让系统去找",
  finding: "正在找…（可能要一两分钟）",
  draft: "起草询价",
  askThis: "向这家询价",
  markNotInUse: "不用了",
  markInUse: "改回在用",
  reasonPlaceholder: "原因（可不填）",
  confirm: "确定",
  workspace: "进入采购工作台",
  pendingCardsTitle: "待批准的询价",
  addSupplierAction: "添加供应商",
  replyByNoClose: "请尽快（项目没有截标日）",
  replyBySoon: "请尽快",
  drawerEmpty: "组织里还没有供应商。先在本页点「添加供应商」。",
  drawerProgress: "之后的进度看本页「本项目的供应商」表",
  /** 新页面询价区还没有轮次时（「问供应商要价」按钮不在询价区里，在上面的表那里叫「起草询价」） */
  roundsEmpty: "还没有询价轮次。在上面的表里点「起草询价」，选几家供应商，系统按已确认的要求生成询价单。",
  errors: {
    invalid: "提交的内容格式不对，请刷新后再试",
    name: "名称要填，1–200 字",
    email: "邮箱格式不对，供应商收不到询价",
    contact: "联系人、电话各至多 100 字",
    reason: "原因至多 200 字",
    notMember: "只有本组织在职的项目负责人或项目管理员能改",
    notInProject: "这家供应商不在本项目里",
    notInLibrary: "供应商库里没有这一家",
    notEnabled: "新版标书与报价页未启用",
    saveFailed: "没保存成功，请稍后再试",
  },
} as const;

export const SOURCE_ZH = { import_lead: "进口线索", system: "系统寻到", manual: "自己添加" } as const;
export const INQUIRY_STATUS_ZH = { not_asked: "未询", pending: "已起草待批", approved: "已批准，正在发出", sent: "已发", responded: "已回" } as const;
export const INQUIRY_DETAIL_ZH = { expired: "已过期", quoted: "已报价", declined: "拒绝", replied_no_quote: "回了没报价", no_response: "没回复" } as const;
export const ASK_BLOCKED_ZH = { no_email: "这家还没有邮箱，先补上邮箱", inactive: "这家供应商已停用", not_in_list: "这家现在不能询价" } as const;

/** 新页面上没有「问供应商要价」按钮（叫「起草询价」）：共用面板给的结果文字在新页面的提示里改成这个名字 */
export const askButtonCopyV2 = (text: string) => text.split("「问供应商要价」").join(`「${SOURCING_TEXT.draft}」`);

export const addedZh = (name: string) => `已添加「${name}」`;
export const matchedExistingZh = (name: string) => `组织里已有这家供应商「${name}」，已关联到本项目`;
export const alreadyLinkedZh = (name: string) => `「${name}」已经在本项目的供应商里`;
export const sourcingSummaryZh = (poolCount: number | null) => (poolCount !== null && poolCount > 0 ? `系统找到 ${poolCount} 家可能的供应商，查看` : "查看系统的寻源建议");

/** 空表那一句（spec「空表的写法」） */
export function emptyTableZh(input: { canEdit: boolean; canSearch: boolean }): string {
  if (!input.canEdit) return SOURCING_TEXT.emptyReadOnly;
  return input.canSearch ? SOURCING_TEXT.emptyEditSearch : SOURCING_TEXT.emptyEdit;
}

/* ---------------------------------- 来源 ---------------------------------- */

export type SupplierSource = keyof typeof SOURCE_ZH;
/** 进口线索写的供应商来源；情报线索建的供应商来源（`signals-panel.tsx`） */
export const SUPPLIER_SOURCE_TRADE_DATA = "trade_data";
export const SUPPLIER_SOURCE_INTEL_SIGNAL = "supplier_intel_signal";
/** 算「系统寻到」的搜索候选来源：外部结果与新发现；内部库（MEMORY / HISTORICAL_SUCCESS / SAVED）不算 */
export const SYSTEM_FOUND_ORIGINS = ["EXTERNAL_SEARCH", "NEW_DISCOVERY"] as const;

/** 来源按先后命中（spec「来源」）：进口线索 → 系统寻到 → 自己添加 */
export function supplierSourceOf(input: { supplierSource: string | null; externalCandidateInProject: boolean; linkedSignalInProject: boolean }): SupplierSource {
  if (input.supplierSource === SUPPLIER_SOURCE_TRADE_DATA) return "import_lead";
  if (input.supplierSource === SUPPLIER_SOURCE_INTEL_SIGNAL || input.externalCandidateInProject || input.linkedSignalInProject) return "system";
  return "manual";
}

/* ---------------------------------- 状态 ---------------------------------- */

/** 关联卡标为未入选 = 不用了；其余（候选 / 短名单 / 入选 / 没有关联卡）= 在用 */
export const inUseOfRole = (role: string | null | undefined) => (role ?? "").toLowerCase() !== "rejected";

export function supplierStatusZh(input: { inUse: boolean; reason: string | null; supplierInactive: boolean }): string {
  const base = input.inUse ? SOURCING_TEXT.inUse : input.reason ? `${SOURCING_TEXT.notInUse}（${input.reason}）` : SOURCING_TEXT.notInUse;
  return input.supplierInactive ? `${base} · ${SOURCING_TEXT.supplierInactive}` : base;
}

/* -------------------------------- 询价状态 -------------------------------- */

export type InquiryItemFact = { status: string; roundNumber: number };
export type SendCardFact = { status: "pending" | "approved"; roundNumber: number | null; expired: boolean };
export type InquiryStatusCode = keyof typeof INQUIRY_STATUS_ZH;
export type InquiryDetailCode = keyof typeof INQUIRY_DETAIL_ZH;
export type SupplierInquiryStatus = { code: InquiryStatusCode; detail: InquiryDetailCode | null };

const RESPONDED = new Set(["replied", "quoted", "declined"]);
const roundOf = (n: number | null) => (n === null ? Number.POSITIVE_INFINITY : n);

/**
 * 每家的询价状态（spec「每家的询价状态」，design D2）：最近一次发出的明细与 countInquiry 同一取法；
 * 已批准正在发出的卡 → 待批的卡 → 最近一次发出的状态 → 未询。卡的口径与入口的轮次锁一致（pending 不看过期 + approved）。
 */
export function supplierInquiryStatus(items: readonly InquiryItemFact[], cards: readonly SendCardFact[]): SupplierInquiryStatus {
  let latest: InquiryItemFact | null = null;
  let quotedAny = false;
  for (const it of items) {
    if (it.status === "quoted") quotedAny = true;
    if (it.status === "pending") continue;
    if (!latest || it.roundNumber > latest.roundNumber) latest = it;
  }
  const latestRound = latest ? latest.roundNumber : Number.NEGATIVE_INFINITY;
  if (cards.some((c) => c.status === "approved" && roundOf(c.roundNumber) >= latestRound)) return { code: "approved", detail: null };
  const pending = cards.filter((c) => c.status === "pending" && roundOf(c.roundNumber) > latestRound).sort((a, b) => roundOf(b.roundNumber) - roundOf(a.roundNumber));
  if (pending.length > 0) return { code: "pending", detail: pending[0]!.expired ? "expired" : null };
  if (latest) {
    if (RESPONDED.has(latest.status)) return { code: "responded", detail: quotedAny ? "quoted" : latest.status === "declined" ? "declined" : "replied_no_quote" };
    return { code: "sent", detail: latest.status === "no_response" ? "no_response" : null };
  }
  return { code: "not_asked", detail: null };
}

export function inquiryStatusZh(s: SupplierInquiryStatus): string {
  const base = INQUIRY_STATUS_ZH[s.code];
  return s.detail ? `${base} · ${INQUIRY_DETAIL_ZH[s.detail]}` : base;
}

/* ---------------------------------- 报价 ---------------------------------- */

export type SupplierQuote = { unitPrice: number | null; totalPrice: number | null; currency: string };

/** 报价单元格：单价、总价，币种照原样（只在能看金额时出现） */
export function quoteCellZh(q: SupplierQuote | null | undefined): string {
  if (!q) return "—";
  const parts: string[] = [];
  if (typeof q.unitPrice === "number" && Number.isFinite(q.unitPrice)) parts.push(`单价 ${formatMoneyZh(q.unitPrice, q.currency)}`);
  if (typeof q.totalPrice === "number" && Number.isFinite(q.totalPrice)) parts.push(`总价 ${formatMoneyZh(q.totalPrice, q.currency)}`);
  return parts.length ? parts.join(" · ") : "—";
}

/* ---------------------------------- 表 ---------------------------------- */

export type SourcingRow = {
  supplierId: string;
  name: string;
  source: SupplierSource;
  inUse: boolean;
  reason: string | null;
  supplierInactive: boolean;
  inquiry: SupplierInquiryStatus;
  emailReady: boolean;
  /** 只在能看金额时出现 */
  quote?: SupplierQuote | null;
};

export type SourcingView = {
  rows: SourcingRow[];
  canEdit: boolean;
  canViewAmounts: boolean;
  supplierSearch: { enabled: true } | null;
  sourcingSummary: { poolCount: number | null } | null;
  workspaceHref: string;
};

/** 排序（spec「「本项目的供应商」表的行」）：在用在前；同组内按关联卡建立时间，没有关联卡的按最早一条询价明细的建立时间 */
export function sortRows<T extends { inUse: boolean; sortAt: number; name: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.inUse !== b.inUse) return a.inUse ? -1 : 1;
    if (a.sortAt !== b.sortAt) return a.sortAt - b.sortAt;
    return a.name.localeCompare(b.name, "zh-CN");
  });
}

/* -------------------------------- 起草询价 -------------------------------- */

/** 入口可选名单里与勾选有关的两项（`EntrySupplier` 的子集） */
export type EntrySupplierLite = { id: string; ready: boolean; blockedReason: "no_email" | "inactive" | null };
export const MAX_DRAFT_SUPPLIERS = 8;

/** 「起草询价」：按表的顺序勾在用、未询、在入口名单里可发的，至多 8 家 */
export function draftPreselection(rows: readonly SourcingRow[], entrySuppliers: readonly EntrySupplierLite[]): string[] {
  const ready = new Set(entrySuppliers.filter((s) => s.ready).map((s) => s.id));
  return rows
    .filter((r) => r.inUse && r.inquiry.code === "not_asked" && ready.has(r.supplierId))
    .slice(0, MAX_DRAFT_SUPPLIERS)
    .map((r) => r.supplierId);
}

/**
 * 抽屉的默认勾选（spec `tender/rfq-web-entry`「新页面里的询价抽屉」）：给了预先勾选时按给的先后取其中在名单里且可发的，
 * 至多 8 家；没给或一家也勾不上时用原来的预选（`fallback`，原样返回同一个数组）
 */
export function initialDrawerSelection(ids: readonly string[] | undefined, suppliers: readonly EntrySupplierLite[], fallback: string[]): string[] {
  if (!ids || ids.length === 0) return fallback;
  const ready = new Set(suppliers.filter((s) => s.ready).map((s) => s.id));
  const picked = [...new Set(ids)].filter((id) => ready.has(id)).slice(0, MAX_DRAFT_SUPPLIERS);
  return picked.length > 0 ? picked : fallback;
}

/** 「向这家询价」不可点的原因；可点时为 null */
export function askThisBlockedReason(row: SourcingRow, entrySuppliers: readonly EntrySupplierLite[]): keyof typeof ASK_BLOCKED_ZH | null {
  const s = entrySuppliers.find((x) => x.id === row.supplierId);
  if (s) return s.ready ? null : (s.blockedReason ?? "not_in_list");
  if (row.supplierInactive) return "inactive";
  if (!row.emailReady) return "no_email";
  return "not_in_list";
}

/** 入口的出路指向页面上不在的询价轮次（看不到金额时轮次不在页面上）→ 不给链接 */
export function entryActionVisible(action: { href: string } | null | undefined, showRounds: boolean): boolean {
  if (!action) return false;
  if (!showRounds && /#rfq-round-|#rfq-section/.test(action.href)) return false;
  return true;
}

/* ------------------------------- 请求校验 ------------------------------- */

/**
 * 与 `tender-rfq/web-entry-pure.ts` 的 `EMAIL_RE` 逐字相同（那边没导出、不改那个文件）：就绪 = 原始邮箱通过它，不先 trim。
 * 对照测试按 `orderEntrySuppliers` 的 ready 逐例核对，保证「加进来就能询价」。
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmailReady = (email: string | null | undefined) => !!email && EMAIL_RE.test(email);

export type AddSupplierRequest =
  | { mode: "new"; name: string; email: string; contactName: string | null; phone: string | null }
  | { mode: "existing"; supplierId: string };
export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const optionalShort = (v: unknown): string | null | undefined => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (t.length > 100) return undefined;
  return t || null;
};

/** 添加供应商的请求：二选一（新建 / 从库里选） */
export function parseAddSupplierRequest(body: unknown): ParseResult<AddSupplierRequest> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: SOURCING_TEXT.errors.invalid };
  const b = body as Record<string, unknown>;
  if (b.supplierId !== undefined) {
    if (typeof b.supplierId !== "string" || !b.supplierId.trim() || b.supplierId.length > 64) return { ok: false, error: SOURCING_TEXT.errors.invalid };
    return { ok: true, value: { mode: "existing", supplierId: b.supplierId.trim() } };
  }
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 200) return { ok: false, error: SOURCING_TEXT.errors.name };
  if (typeof b.email !== "string" || b.email.length > 320 || !isEmailReady(b.email)) return { ok: false, error: SOURCING_TEXT.errors.email };
  const contactName = optionalShort(b.contactName);
  const phone = optionalShort(b.phone);
  if (contactName === undefined || phone === undefined) return { ok: false, error: SOURCING_TEXT.errors.contact };
  return { ok: true, value: { mode: "new", name, email: b.email, contactName, phone } };
}

/** 改在用 / 不用了的请求 */
export function parsePatchSupplierRequest(body: unknown): ParseResult<{ inUse: boolean; reason: string | null }> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: SOURCING_TEXT.errors.invalid };
  const b = body as Record<string, unknown>;
  if (typeof b.inUse !== "boolean") return { ok: false, error: SOURCING_TEXT.errors.invalid };
  if (b.inUse) return { ok: true, value: { inUse: true, reason: null } };
  if (b.reason !== undefined && b.reason !== null && typeof b.reason !== "string") return { ok: false, error: SOURCING_TEXT.errors.invalid };
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (reason.length > 200) return { ok: false, error: SOURCING_TEXT.errors.reason };
  return { ok: true, value: { inUse: false, reason: reason || null } };
}

/* ---------------------------- 回复截止与让系统去找 ---------------------------- */

/** 入口不可发是因为询价单没生成成功的那几种原因（这时「回复截止」算不出来，原因就是入口那句） */
export const BUILD_FAILURE_REASONS: ReadonlySet<string> = new Set(["no_confirmed_requirements", "sensitive_leak", "identity_leak"]);

/**
 * 新页面抽屉的「回复截止」（spec `tender/rfq-web-entry`「新页面里的询价抽屉」）：
 * 有日期写日期；项目没有截标日 →「请尽快（项目没有截标日）」；有截标日、询价单没生成成功（入口原因是没有已确认的要求 / 含不能发的内容 /
 * 含招标身份信息）→「还算不出来：」加入口的原因；其余没有日期的情形（入口可发却算不出日期，如离截标太近；或别的原因不可发）→「请尽快」
 */
export function replyByTextV2(input: { replyByText: string | null; hasCloseDate: boolean | null | undefined; stateEnabled: boolean; stateReason?: string | null; stateMessage: string | null | undefined }): string {
  if (input.replyByText) return input.replyByText;
  if (input.hasCloseDate !== true) return SOURCING_TEXT.replyByNoClose;
  if (input.stateEnabled || !input.stateReason || !BUILD_FAILURE_REASONS.has(input.stateReason)) return SOURCING_TEXT.replyBySoon;
  return `还算不出来：${input.stateMessage?.trim() || "询价单没生成成功"}`;
}

export type SupplierSearchOutcome =
  | { kind: "completed"; candidates: number; signals: number }
  | { kind: "failed" }
  | { kind: "running" }
  | { kind: "error"; message: string | null };

const n0 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** 建搜索被拒时接口给的错误码 → 中文说明（与采购工作台的写法一致）；接口原话带英文或内部术语时不直接给人看 */
export const SEARCH_ERROR_ZH: Record<string, string> = {
  CANONICAL_REQUIREMENTS_UNAVAILABLE: "项目还没有可用的招标分析，先到「招标要求」完成分析再来找",
  BLOCKED_BY_CANONICAL_REQUIREMENT_SOURCE: "招标要求的来源无法证明完整，先到「招标要求」复核",
};

function searchErrorMessage(b: { error?: unknown; code?: unknown }): string | null {
  if (typeof b.code === "string" && SEARCH_ERROR_ZH[b.code]) return SEARCH_ERROR_ZH[b.code]!;
  const raw = typeof b.error === "string" ? b.error.trim() : "";
  if (!raw || /[A-Za-z]{2,}/.test(raw)) return null;
  return raw;
}

/**
 * 两步请求的返回 → 结果（spec「让系统去找」）。409 只在「执行」那一步算「还在跑」：建搜索那一步的 409 是被拒
 *（如项目还没有可用的招标分析），与其它非 2xx 一样写「这次没找成：」加原因
 */
export function classifySupplierSearch(status: number, body: unknown, step: "create" | "discover" = "discover"): SupplierSearchOutcome {
  const b = (body && typeof body === "object" ? body : {}) as { result?: Record<string, unknown>; error?: unknown; code?: unknown };
  if (status === 409 && step === "discover") return { kind: "running" };
  if (step === "create") return { kind: "error", message: searchErrorMessage(b) };
  if (status >= 200 && status < 300 && b.result && typeof b.result === "object") {
    const r = b.result;
    if (r.runStatus === "COMPLETED") return { kind: "completed", candidates: n0(r.candidatesCreated) + n0(r.candidatesDeduped), signals: n0(r.signalsCreated) + n0(r.signalsDeduped) };
    if (r.runStatus === "FAILED") return { kind: "failed" };
    return { kind: "running" };
  }
  return { kind: "error", message: searchErrorMessage(b) };
}

export function supplierSearchZh(o: SupplierSearchOutcome): string {
  switch (o.kind) {
    case "completed":
      if (o.candidates === 0 && o.signals === 0) return "这次没有找到候选，可以去采购工作台看搜索记录";
      return `找到 ${o.candidates} 家候选（未筛选）${o.signals > 0 ? `，另有 ${o.signals} 条外部线索` : ""}，去采购工作台查看`;
    case "failed":
      return "这次没找成，请稍后再试";
    case "running":
      return "这次搜索还在跑，请稍后去采购工作台看";
    case "error":
      return `这次没找成：${o.message ?? "请稍后再试"}`;
  }
}

/** 采购工作台地址（与改版前的链接卡相同） */
export const workspaceHrefOf = (projectId: string) => `/projects/intelligence/supply-chain?projectId=${encodeURIComponent(projectId)}`;
