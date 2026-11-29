/**
 * CHAIN-3 按出口商汇总进口线索 + 面板视图的文案（纯函数，判断点 7 A：只计数与比对，不调模型、不打「推荐」）
 */

import { normalizeCompanyName } from "@/lib/tender-competition/company-identity";
import { IMPORT_LEAD_CAVEAT_ZH, IMPORT_LEAD_STATUS_ZH, isOlderThanCurrentWindow } from "@/lib/tender-competition/import-leads";

export const MAX_SHARED_KEYWORDS = 5;

/** 关键词比对时去掉的常见虚词与泛称（英文；品名与招标要求的原文多为英文） */
const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "these", "those", "shall", "must", "will", "are", "not", "all", "any", "each", "per",
  "only", "into", "upon", "such", "may", "can", "has", "have", "been", "being", "its", "our", "your", "their", "which", "who", "whom", "what",
  "when", "where", "how", "than", "then", "also", "other", "item", "unit", "product", "supply", "supplie", "including", "include", "etc",
  "made", "used", "use", "new", "one", "two", "set", "pcs", "pce", "piece", "carton", "ctn", "package", "pkg", "box", "general", "goods",
  "meet", "minimum", "maximum", "least", "required", "requirement", "provide", "provided", "contractor", "supplier", "vendor", "bidder",
]);

function stem(w: string): string {
  return w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
}

export function keywordsOf(text: string | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const raw of (text ?? "").toLowerCase().split(/[^a-z]+/)) {
    if (raw.length < 3) continue;
    const w = stem(raw);
    if (w.length < 3 || STOPWORDS.has(w) || STOPWORDS.has(raw)) continue;
    out.add(w);
  }
  return out;
}

/** 品名与要求共有的词：按去掉词尾 s 的词比，显示品名里的原词（不显示「batterie」这种截出来的样子） */
export function sharedKeywords(goods: ReadonlyArray<string | null>, requirementTexts: readonly string[], max = MAX_SHARED_KEYWORDS): string[] {
  const req = new Set<string>();
  for (const t of requirementTexts) for (const k of keywordsOf(t)) req.add(k);
  const shown = new Map<string, string>();
  for (const g of goods) {
    for (const raw of (g ?? "").toLowerCase().split(/[^a-z]+/)) {
      if (raw.length < 3) continue;
      const k = stem(raw);
      if (!req.has(k) || STOPWORDS.has(k) || STOPWORDS.has(raw) || shown.has(k)) continue;
      shown.set(k, raw);
    }
  }
  return [...shown.values()].sort().slice(0, max);
}

/* ---------------------------------- 汇总 ---------------------------------- */

export type LinkedSupplierRef = { id: string; name: string; hasEmail: boolean; active: boolean };

export type MatchedLeadInput = {
  exporterName: string;
  shipmentDate: string | null;
  goods: string | null;
  winners: readonly string[];
  linkedSupplier: LinkedSupplierRef | null;
  /** 还能关联（状态 NEW / REVIEWED 且没关联供应商）——「加入供应商库」之后新导入或新确认的会是这种 */
  linkable?: boolean;
};

export type ExporterSummary = {
  exporterKey: string;
  exporterName: string;
  winnerNames: string[];
  shipments: number;
  last12Months: number;
  latestDate: string | null;
  /** 最近一票早于 12 个月前；都没有日期 = null（「日期未知」） */
  historical: boolean | null;
  sharedKeywords: string[];
  supplier: LinkedSupplierRef | null;
  /** 这家出口商里还没关联到供应商的线索条数（>0 时仍给「加入供应商库」/「关联新导入的」） */
  unlinkedLeads: number;
};

const day = (s: string) => new Date(`${s}T00:00:00Z`);

export function aggregateByExporter(leads: readonly MatchedLeadInput[], opts: { now: Date; requirementTexts: readonly string[] }): ExporterSummary[] {
  const groups = new Map<string, { name: string; winners: string[]; dates: string[]; goods: Array<string | null>; shipments: number; supplier: LinkedSupplierRef | null; unlinked: number }>();
  for (const l of leads) {
    const key = normalizeCompanyName(l.exporterName);
    if (!key) continue;
    const g = groups.get(key) ?? { name: l.exporterName.trim(), winners: [], dates: [], goods: [], shipments: 0, supplier: null, unlinked: 0 };
    g.shipments += 1;
    if (l.linkable) g.unlinked += 1;
    if (l.shipmentDate) g.dates.push(l.shipmentDate);
    g.goods.push(l.goods);
    for (const w of l.winners) if (!g.winners.some((x) => normalizeCompanyName(x) === normalizeCompanyName(w))) g.winners.push(w);
    if (!g.supplier && l.linkedSupplier) g.supplier = l.linkedSupplier;
    groups.set(key, g);
  }
  const out: ExporterSummary[] = [...groups.entries()].map(([exporterKey, g]) => {
    const latestDate = g.dates.length ? [...g.dates].sort()[g.dates.length - 1] : null;
    return {
      exporterKey,
      exporterName: g.name,
      winnerNames: g.winners,
      shipments: g.shipments,
      // 上界与解析时「在未来」的界线一致：UTC 今天再加一天（时差）
      last12Months: g.dates.filter((d) => !isOlderThanCurrentWindow(day(d), opts.now) && day(d).getTime() <= opts.now.getTime() + 24 * 60 * 60 * 1000).length,
      latestDate,
      historical: latestDate ? isOlderThanCurrentWindow(day(latestDate), opts.now) : null,
      sharedKeywords: sharedKeywords(g.goods, opts.requirementTexts),
      supplier: g.supplier,
      unlinkedLeads: g.unlinked,
    };
  });
  return out.sort(
    (a, b) =>
      b.last12Months - a.last12Months ||
      b.shipments - a.shipments ||
      (b.latestDate ?? "").localeCompare(a.latestDate ?? "") ||
      a.exporterName.localeCompare(b.exporterName),
  );
}

/* ---------------------------------- 视图 ---------------------------------- */

/** CHAIN-3c（Lucas 2026-11-20）：撤回必须填原因，与授标记录撤回同一口径（空白折叠、去首尾空白、最多 200 字） */
export const IMPORT_LEAD_REVOKE_REASON_MAX = 200;

export function normalizeRevokeReason(raw: unknown): { ok: true; reason: string } | { ok: false; code: "REASON_REQUIRED" | "REASON_TOO_LONG"; messageZh: string } {
  const reason = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!reason) return { ok: false, code: "REASON_REQUIRED", messageZh: IMPORT_LEADS_TEXT.revokeReasonRequired };
  if (reason.length > IMPORT_LEAD_REVOKE_REASON_MAX) return { ok: false, code: "REASON_TOO_LONG", messageZh: IMPORT_LEADS_TEXT.revokeReasonTooLong };
  return { ok: true, reason };
}

export const IMPORT_LEADS_TEXT = {
  caveat: IMPORT_LEAD_CAVEAT_ZH,
  leadStatus: IMPORT_LEAD_STATUS_ZH.LEAD_UNVERIFIED,
  winnersNotConnected: "授标记录还没有接通，没法比对历史中标者（请联系管理员开启）。",
  winnersNoBuyer: "项目没有采购方名称，没法找历史中标者。",
  winnersNone: "本项目采购方还没有他人中标的记录（不含我方结果），没法比对。",
  winnersUnavailable: "历史中标者暂时读不出来，请稍后刷新。",
  empty: "还没有导入进口记录。",
  unreadable: "进口线索暂时读不出来，请稍后刷新。",
  aliasConflict: "同事已经处理过这一对，页面已更新。",
  /** CHAIN-3c：裁决与撤回只限组织管理员 */
  notOrgAdmin: "只有组织管理员能确认、否决或撤回「是不是同一家」（对本组织所有项目生效）。",
  revokeConflict: "同事已经撤回或改过这一对的裁决，页面已更新；请看清现在的结论再操作。",
  revokeReasonRequired: "请填写撤回原因。",
  revokeReasonTooLong: `撤回原因最多 ${IMPORT_LEAD_REVOKE_REASON_MAX} 字，请删减后再提交。`,
  pairNotInProject: "本项目已没有涉及这一对的记录（可能刚在供应链页标为不采用，或历史中标者有变），页面已更新。",
  revokedConfirmed: (importer: string, winner: string) => `已撤回「${importer}」和「${winner}」的确认，这一对回到待确认；靠它对上的记录已移出出口商汇总（已加入供应商库的不受影响）。`,
  revokedRejected: (importer: string, winner: string) => `已撤回「${importer}」和「${winner}」的否决，这一对回到待确认。否决期间导入时被当作「不是这个采购方的中标者」跳过的记录没有保存，需要的话请重新导入原表（已导入的不会重复）。`,
  /** 撤回后这一对在本项目里不显示为待确认：进口商已和别的中标者对上 */
  revokedNotPendingHere: "本项目里这家进口商已和别的中标者对上，这一对不会显示为待确认。",
  /** 裁决人不是本组织现有成员（已离开，或平台人员） */
  formerMember: "本组织以外的人",
  /** 本组织现有成员、但没有填名字 */
  unnamedMember: "本组织成员（未填姓名）",
  aliasNotPending: "这一对已不需要确认。",
  exporterNotInSummary: "这家出口商不在本项目的进口线索汇总里。",
  aliasConfirmed: "已确认是同一家，相关记录已加入出口商汇总。",
  aliasRejected: "已标为不是同一家，这些记录不再显示。",
  leadCap: (n: number, cap: number) => `这个项目已有 ${n} 条进口记录（含在供应链页标为不采用的），最多 ${cap} 条，这一批放不下了。`,
  storedButHidden: (n: number) => `已导入 ${n} 条进口记录；历史中标者现在读不出来，先不显示。`,
  storedPending: (n: number) => `已导入 ${n} 条进口记录，都在等组织管理员确认是不是同一家（打开进口线索查看）。`,
  /** 只有一部分记录在等确认（其余对不上或已标为不是同一家）：K 只数还在待确认的 */
  storedPartlyPending: (n: number, k: number) => `已导入 ${n} 条进口记录，其中 ${k} 条在等组织管理员确认是不是同一家（打开进口线索查看）。`,
  storedUnmatched: (n: number) => `已导入 ${n} 条进口记录，但都对不上本采购方现在的历史中标者（或已标为不是同一家），不显示。`,
  cannotImport: (reason: string) => `暂时不能导入：${reason}`,
  supplierCreated: "已加入供应商库。进口记录通常没有邮箱，请先补上联系邮箱才能发询价；补上后在项目里点「问供应商要价」就能勾选它。",
  supplierLinkedNoEmail: "它还没有联系邮箱，补上后才能发询价。",
  supplierLinked: (name: string) => `供应商库里已有「${name}」，已关联，没有新建。`,
  supplierInactive: "它已停用，要发询价请先在供应商页启用。",
  supplierMissingEmail: "缺联系邮箱，去补邮箱",
  supplierNotAdded: "未加入供应商库",
  supplierReady: "已在供应商库",
  dateUnknown: "日期未知",
  historical: "已超过 12 个月",
} as const;

export type WinnersState =
  | { status: "ok"; names: string[] }
  | { status: "not_connected" | "no_buyer" | "none" | "unavailable"; messageZh: string };

export function winnersStateMessage(status: "not_connected" | "no_buyer" | "none" | "unavailable"): string {
  return status === "not_connected"
    ? IMPORT_LEADS_TEXT.winnersNotConnected
    : status === "no_buyer"
      ? IMPORT_LEADS_TEXT.winnersNoBuyer
      : status === "none"
        ? IMPORT_LEADS_TEXT.winnersNone
        : IMPORT_LEADS_TEXT.winnersUnavailable;
}

export type PendingSuggestionView = { pairKey: string; importerName: string; winnerName: string; basisZh: string; recordCount: number };

/** CHAIN-3c：本项目现有记录涉及、当前有裁决的一对（名称用本项目的写法；裁决人只显示本组织现有成员的名字） */
export type DecidedPairView = {
  pairKey: string;
  /** 那条裁决审计行的 id；撤回请求带上它，裁决已被同事换掉时 409 */
  decisionId: string;
  importerName: string;
  winnerName: string;
  decision: "CONFIRMED" | "REJECTED";
  deciderName: string;
  /** YYYY-MM-DD（UTC） */
  decidedOn: string;
  recordCount: number;
};

export type ImportLeadsView = {
  caveatZh: string;
  leadStatusZh: string;
  sourceNotesZh: string[];
  winners: WinnersState;
  suggestions: PendingSuggestionView[];
  exporters: ExporterSummary[];
  /** 挂上的线索条数 */
  leadCount: number;
  /** 本项目存着的线索条数（不含在供应链页标为不采用的） */
  storedLeadCount: number;
  /** 其中还在等确认是不是同一家的条数（一条记录涉及几对待确认也只算一次） */
  pendingLeadCount: number;
  canEdit: boolean;
  /** CHAIN-3c：调用人能不能确认、否决、撤回「是不是同一家」（组织管理员） */
  canDecideAliases: boolean;
  /** CHAIN-3c：已裁决的一节 */
  decidedPairs: DecidedPairView[];
  /** 本项目记录里至少涉及一对「不是同一家」的条数（去重；不含不采用的） */
  rejectedPairRecordCount: number;
};

/**
 * 槽里那一行摘要：有挂上的线索时「{N} 家出口商（{M} 条线索）」；存着线索但中标者读不出来 / 在等确认时照实说
 * （按还在待确认的条数说：全部在等写「都在等」，只有一部分写「其中 K 条在等」，不和下面「已标为不是同一家」那行矛盾）；
 * 一条都没有时「还没有导入进口记录。」
 */
export function slotSummaryZh(view: Pick<ImportLeadsView, "exporters" | "leadCount" | "storedLeadCount" | "pendingLeadCount" | "winners">): string {
  if (view.exporters.length) return `${view.exporters.length} 家出口商（${view.leadCount} 条线索）`;
  if (view.storedLeadCount > 0) {
    if (view.winners.status !== "ok") return IMPORT_LEADS_TEXT.storedButHidden(view.storedLeadCount);
    if (view.pendingLeadCount <= 0) return IMPORT_LEADS_TEXT.storedUnmatched(view.storedLeadCount);
    return view.pendingLeadCount >= view.storedLeadCount ? IMPORT_LEADS_TEXT.storedPending(view.storedLeadCount) : IMPORT_LEADS_TEXT.storedPartlyPending(view.storedLeadCount, view.pendingLeadCount);
  }
  if (view.winners.status !== "ok") return IMPORT_LEADS_TEXT.cannotImport(view.winners.messageZh);
  return IMPORT_LEADS_TEXT.empty;
}

/** 本项目每条记录（不含不采用的）涉及的对 → 至少涉及一对「不是同一家」的条数（一条记录涉及两对否决也只算一次） */
export function countRecordsTouchingRejected(recordPairKeys: readonly (readonly string[])[], rejectedPairKeys: ReadonlySet<string>): number {
  return recordPairKeys.filter((keys) => keys.some((k) => rejectedPairKeys.has(k))).length;
}

/**
 * CHAIN-3c（Lucas 2026-11-20「需要单独计数」）：已标为「不是同一家」的对单独计数——
 * 槽里另写一行「已标为不是同一家 N 对（涉及 M 条进口记录）」；没有就不写。
 * M 由服务算好（`rejectedPairRecordCount`：本项目记录里至少涉及一对否决的，去重、不含不采用的）。
 * 不写「因此不显示」：同一条记录可能另和别的中标者对上（照常显示）或还在待确认里。
 */
export function rejectedPairsSummaryZh(view: { decidedPairs: Pick<DecidedPairView, "decision">[]; rejectedPairRecordCount: number }): string | null {
  const rejected = view.decidedPairs.filter((d) => d.decision === "REJECTED").length;
  if (!rejected) return null;
  return `已标为不是同一家 ${rejected} 对（涉及 ${view.rejectedPairRecordCount} 条进口记录）`;
}

/** 已裁决的一节的标题后面写「本项目涉及：」与两种结论各几对（为 0 的不写；都为 0 时空串） */
export function decidedCountsZh(decidedPairs: Pick<DecidedPairView, "decision">[]): string {
  const confirmed = decidedPairs.filter((d) => d.decision === "CONFIRMED").length;
  const rejected = decidedPairs.filter((d) => d.decision === "REJECTED").length;
  const parts = [confirmed ? `已确认是同一家 ${confirmed} 对` : "", rejected ? `已标为不是同一家 ${rejected} 对` : ""].filter(Boolean).join("，");
  return parts ? `本项目涉及：${parts}` : "";
}

export type ImportResultCounts = {
  totalRecords: number;
  imported: number;
  matched: number;
  suggested: number;
  duplicates: number;
  unrelated: number;
  unrelatedImporters: string[];
  problemRecords: number;
};

/**
 * 导入结果那一句：「共 N 条：导入 a 条（b 条已对应中标者，c 条要等组织管理员确认是不是同一家）；重复跳过 d 条；
 * e 条的进口商不是这个采购方的中标者，没有保存（甲、乙）；f 条有问题没有导入，见下。」——为 0 的那半句不写。
 */
export function importResultZh(r: ImportResultCounts): string {
  const detail = [r.matched ? `${r.matched} 条已对应中标者` : "", r.suggested ? `${r.suggested} 条要等组织管理员确认是不是同一家` : ""].filter(Boolean).join("，");
  const parts = [r.imported ? `导入 ${r.imported} 条${detail ? `（${detail}）` : ""}` : "没有新导入"];
  if (r.duplicates) parts.push(`重复跳过 ${r.duplicates} 条`);
  if (r.unrelated) parts.push(`${r.unrelated} 条的进口商不是这个采购方的中标者，没有保存${r.unrelatedImporters.length ? `（${r.unrelatedImporters.join("、")}）` : ""}`);
  if (r.problemRecords) parts.push(`${r.problemRecords} 条有问题没有导入，见下`);
  return `共 ${r.totalRecords} 条：${parts.join("；")}。`;
}

/* ---------------------------------- CHAIN-3e 组织级的全部裁决 ---------------------------------- */

export const ORG_ALIAS_PAGE_SIZE = 50;
/** 关键字最多取这么多字（超出的截掉） */
export const ORG_ALIAS_KEYWORD_MAX = 100;
export const ORG_ALIAS_PAGE_PATH = "/projects/intelligence/import-lead-aliases";

/** 组织页的地址：带上项目所属组织（一人管理多个组织时不会看成别的组织） */
export function orgAliasPageHref(orgId: string | null | undefined): string {
  return orgId ? `${ORG_ALIAS_PAGE_PATH}?orgId=${encodeURIComponent(orgId)}` : ORG_ALIAS_PAGE_PATH;
}

/** 一对的说法：「进口商「X」和中标者「Y」」；裁决记录里没有名称时用规整后的两个名称（看不出谁是进口商） */
export function orgPairPhraseZh(d: { pairKey: string; importerName: string; winnerName: string }): string {
  if (d.winnerName) return `进口商「${d.importerName}」和中标者「${d.winnerName}」`;
  const [a, b] = d.pairKey.split(" ⇄ ");
  return b !== undefined ? `「${a}」和「${b}」（规整后的名称）` : `「${d.pairKey}」`;
}

const ORG_ALIAS_REDECIDE = "请到相关项目的「情报」页，点「导入 / 查看进口线索」，在「要确认是不是同一家」里重新判断（这家进口商在那个项目里已和别的中标者对上的，不会再提示）。";

export const ORG_ALIAS_TEXT = {
  /** 情报中心外框的标题（不带组织名） */
  shellTitle: "进口线索：是不是同一家（组织全部裁决）",
  /** 页面第一行：带组织名 */
  heading: (orgName: string) => `${orgName}：进口线索的「是不是同一家」裁决`,
  intro: "这里列出本组织现在有效的全部「是不是同一家」裁决（确认和否决都在内，对本组织所有项目生效）。撤回后，各项目里有这两个名称的记录时会重新提示组织管理员确认。",
  empty: "本组织还没有「是不是同一家」的裁决。组织管理员在项目「情报」页的进口线索里确认或否决一对后，会出现在这里。",
  emptyFiltered: "没有符合筛选条件的裁决。可以换个名称，或点「清除筛选」看全部。",
  filteredCount: (n: number) => `筛选出 ${n} 对`,
  notEnabled: "本组织没有开启进口线索。",
  notEnabledHint: "如需使用，请联系平台管理员开启。",
  notOrgAdmin: "只有组织管理员能查看和撤回本组织的全部「是不是同一家」裁决。",
  notOrgAdminHint: "要撤回某一对，请联系组织管理员。",
  unreadable: "裁决暂时读不出来，请稍后刷新。",
  /** 撤回接口出了意外（不是 400 / 409） */
  revokeFailed: "撤回没有成功，请稍后再试。",
  retry: "重试",
  reading: "正在读取…",
  orgNotFound: "没有找到这个组织，或你不是它的成员。",
  ambiguousOrg: "你属于多个组织，请先在组织切换器中选择当前组织。",
  noOrg: "没有找到你所在的组织。",
  clearFilter: "清除筛选",
  /** 项目进口线索面板里给组织管理员的链接 */
  panelLink: "本组织全部「是不是同一家」裁决 →",
  decidedIn: (projectName: string) => `在项目「${projectName}」里裁决（去「情报」页看进口线索）`,
  revokeRejectedPlaceholder: "如：核对后发现其实是同一家（英文名写法不同）",
  confirmRevokeConfirmed: (pair: string) => `撤回${pair}是同一家的确认？撤回后这一对从本页移除，回到待确认，靠它对上的进口记录会移出出口商汇总（已加入供应商库的供应商和关联不变）：${ORG_ALIAS_REDECIDE}`,
  confirmRevokeRejected: (pair: string) => `撤回${pair}不是同一家的否决？撤回后这一对从本页移除，回到待确认：${ORG_ALIAS_REDECIDE}撤回否决时，否决期间被跳过的记录要在原项目里重新导入原表。`,
  revokedConfirmed: (pair: string) => `已撤回${pair}的确认，这一对已从本页移除、回到待确认；靠它对上的记录已移出出口商汇总（已加入供应商库的不受影响）。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」。`,
  revokedRejected: (pair: string) => `已撤回${pair}的否决，这一对已从本页移除、回到待确认。要重新判断，请到相关项目的「情报」页，点「导入 / 查看进口线索」；否决期间被跳过的记录要在原项目里重新导入原表（已导入的不会重复）。`,
} as const;

/** 组织页的一对（名称是裁决时记下的写法；没有名称时 importerName 是这一对的键、winnerName 为空） */
export type OrgDecidedPairView = {
  pairKey: string;
  /** 那条裁决审计行的 id；撤回请求带上它 */
  decisionId: string;
  importerName: string;
  winnerName: string;
  decision: "CONFIRMED" | "REJECTED";
  deciderName: string;
  /** YYYY-MM-DD（UTC） */
  decidedOn: string;
  /** 裁决时所在的项目（本组织现有、且查看人按项目可见性规则看得到的项目才有） */
  decidedInProject: { id: string; name: string } | null;
};

export type OrgDecisionFilter = { decision?: "ALL" | "CONFIRMED" | "REJECTED"; keyword?: string; page?: number };

export type OrgDecisionsPage = {
  decisions: OrgDecidedPairView[];
  /** 筛选后的总对数 */
  total: number;
  /** 本组织确认 / 否决各几对（不受筛选影响） */
  confirmedCount: number;
  rejectedCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

/**
 * 只认最后一次请求的结果（后发先到时，先发的那次回来也不再采用）：每次 `run` 取一个新号，
 * `fetcher` 的结果回来时号不是最新的就丢掉、不调 `apply`，返回 null。组织页的读取用它。
 */
export function createLatestOnly() {
  let latest = 0;
  return async function run<T>(fetcher: () => Promise<T>, apply: (value: T) => void): Promise<T | null> {
    const mine = ++latest;
    const value = await fetcher();
    if (mine !== latest) return null;
    apply(value);
    return value;
  };
}

/** 读接口的响应：这一页 + 组织名称 */
export type OrgDecisionsResponse = OrgDecisionsPage & { orgName: string };

/** 裁决日期：裁决里记的日期读得出就用它，否则用审计行写入日期（UTC） */
export function decidedOnOf(d: { decidedAt: string; recordedAt: string }): string {
  return /^\d{4}-\d{2}-\d{2}/.test(d.decidedAt) ? d.decidedAt.slice(0, 10) : d.recordedAt.slice(0, 10);
}

/** 页码：取正整数，读不出按第 1 页 */
export function orgAliasPageOf(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/** 规整后的关键字（先截到 100 字）；只有标点或空白时为空串 = 不筛 */
export function orgAliasKeywordOf(raw: string | null | undefined): string {
  return normalizeCompanyName((raw ?? "").slice(0, ORG_ALIAS_KEYWORD_MAX));
}

/**
 * 组织页的筛选、排序与分页（纯函数）：按日期从新到旧，同日按写入时间从新到旧，再按审计行 id；
 * 结论与关键字（任一名称规整后包含规整后的关键字）筛选；每页 50 对；确认 / 否决各几对不受筛选影响。
 */
export function pageOrgDecisions(items: readonly (OrgDecidedPairView & { recordedAt: string })[], filter: OrgDecisionFilter = {}): OrgDecisionsPage {
  const decision = filter.decision === "CONFIRMED" || filter.decision === "REJECTED" ? filter.decision : "ALL";
  const keyword = orgAliasKeywordOf(filter.keyword);
  const page = orgAliasPageOf(filter.page);
  const sorted = [...items].sort((a, b) => (a.decidedOn !== b.decidedOn ? (a.decidedOn < b.decidedOn ? 1 : -1) : a.recordedAt !== b.recordedAt ? (a.recordedAt < b.recordedAt ? 1 : -1) : a.decisionId < b.decisionId ? 1 : a.decisionId > b.decisionId ? -1 : 0));
  const filtered = sorted.filter((d) => (decision === "ALL" || d.decision === decision) && (!keyword || normalizeCompanyName(d.importerName).includes(keyword) || normalizeCompanyName(d.winnerName).includes(keyword)));
  const start = (page - 1) * ORG_ALIAS_PAGE_SIZE;
  const decisions = filtered.slice(start, start + ORG_ALIAS_PAGE_SIZE).map(({ recordedAt: _recordedAt, ...d }) => {
    void _recordedAt;
    return d;
  });
  return {
    decisions,
    total: filtered.length,
    confirmedCount: items.filter((d) => d.decision === "CONFIRMED").length,
    rejectedCount: items.filter((d) => d.decision === "REJECTED").length,
    page,
    pageSize: ORG_ALIAS_PAGE_SIZE,
    hasMore: start + ORG_ALIAS_PAGE_SIZE < filtered.length,
  };
}

/** 组织页合计那一句：「本组织：已确认是同一家 a 对，已标为不是同一家 b 对」（为 0 的不写；都为 0 时空串） */
export function orgDecisionTotalsZh(p: Pick<OrgDecisionsPage, "confirmedCount" | "rejectedCount">): string {
  const parts = [p.confirmedCount ? `已确认是同一家 ${p.confirmedCount} 对` : "", p.rejectedCount ? `已标为不是同一家 ${p.rejectedCount} 对` : ""].filter(Boolean).join("，");
  return parts ? `本组织：${parts}` : "";
}

/** 组织页的一对那一句：「进口商「X」和中标者「Y」：结论（裁决人：名字，日期）」 */
export function orgDecisionLineZh(d: Pick<OrgDecidedPairView, "pairKey" | "importerName" | "winnerName" | "decision" | "deciderName" | "decidedOn">): string {
  return `${orgPairPhraseZh(d)}：${d.decision === "CONFIRMED" ? "已确认是同一家" : "已标为不是同一家"}（裁决人：${d.deciderName}，${d.decidedOn}）`;
}
