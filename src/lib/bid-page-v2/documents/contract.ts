/**
 * BIDPAGE-7 新页面第 ③ 步「出文件」——纯函数与文案（openspec change bid-page-documents-step，design D2 / D3 / D4 / D8）
 *
 * 前端用：只 import 能进浏览器的模块（停用类型表、类型）。生成与读列表走既有接口：
 * `GET / POST /api/projects/{id}/generate-pdf`（与改版前「一键生成文档」菜单同一请求），起草提醒读 `GET /api/projects/{id}/bid-draft`。
 * 金额门（内部项目分析、给客户的报价单）只决定新页面显示什么，接口口径不在这里（design D4）。
 */
import { RETIRED_PROJECT_PDF_DOC_TYPES, type ProjectPdfDocType } from "@/lib/bid-workflow/pdf-doc-types";
import { isLegacyGarbledGeneratedDoc } from "@/lib/projects/generate/legacy-doc-filter";
import type { ExportAvailability } from "@/lib/bid-page-v2/quote-line/contract";
import { noGoZh as noGoZhRewrite } from "@/lib/bid-page-v2/zh-copy/rewrite";

/* ---------------------------------- 分组与七行 ---------------------------------- */

export const DOC_GROUPS = ["tenderer", "supplier", "internal"] as const;
export type DocGroup = (typeof DOC_GROUPS)[number];

export const DOC_GROUP_TITLES_ZH: Record<DocGroup, string> = {
  tenderer: "交给招标方",
  supplier: "发给供应商",
  internal: "内部用",
};

/** 七行：六类仍在生成的文件 + ② 已有的价格表导出（不是新文件类型） */
export type DocRowKey = ProjectPdfDocType | "price_schedule";

export type DocRowDef = { key: DocRowKey; group: DocGroup; nameZh: string; purposeZh: string };

export const DOC_ROWS: readonly DocRowDef[] = [
  { key: "bid_draft", group: "tenderer", nameZh: "投标文件起草", purposeZh: "英文投标稿（草稿），附中文审阅注；逐段核对、删掉审阅注再交" },
  { key: "owner_clarification", group: "tenderer", nameZh: "澄清问题清单", purposeZh: "中英对照的澄清问题：英文那列核对后逐条交给招标方，中文和「为什么问」只给内部看" },
  { key: "price_schedule", group: "tenderer", nameZh: "按招标方价格表导出", purposeZh: "逐行报价每一行的单价与合计；行取自逐行表，交出去之前与招标方的价格表核对" },
  { key: "supplier_rfq", group: "supplier", nameZh: "供应商询价单", purposeZh: "按已确认的要求生成的询价单，格式与起草询价时附的相同（不含起草时另填的数量、目的地与补充问题）" },
  { key: "analyst_memo", group: "internal", nameZh: "分析师备忘录", purposeZh: "通读招标文件写的投标备忘录：采购要点、技术规格与引用的标准、商务条款、风险、市场价参考与投不投的判断" },
  { key: "internal_analysis", group: "internal", nameZh: "内部项目分析", purposeZh: "内部讨论投不投用：建议结论、废标风险、要求与风险、澄清问题、下一步；还没有招标分析结果时改写相似项目与已确认的要点，有我方报价与中标价时写出价差" },
  { key: "teammate_tasks", group: "internal", nameZh: "同事任务单", purposeZh: "项目里还没做完的任务（最多 20 条）：谁负责、优先级、什么时候到期" },
];

/** 给客户的报价单（报价引擎生成，也在生成文件列表里） */
export const CUSTOMER_QUOTATION_DOC_TYPE = "customer_quotation";

/** 会写出我方报价 / 售价的两类：看不到金额的人在新页面上看不到它们（design D4） */
export const AMOUNT_DOC_TYPES: ReadonlySet<string> = new Set(["internal_analysis", CUSTOMER_QUOTATION_DOC_TYPE]);

/* ---------------------------------- 文案 ---------------------------------- */

export const DOCUMENTS_TEXT = {
  notGenerated: "还没生成",
  stale: "可能过期",
  /** 最新一份标了过期：生成以后项目里传过新文件 */
  staleLatest: "可能过期（之后项目里传过新文件）",
  /** 以前生成的文件里，同一类的旧版本 */
  oldVersion: "旧版",
  retired: "已停用",
  generate: "生成",
  regenerate: "重新生成",
  open: "打开",
  download: "下载",
  generating: "正在生成…",
  progressDefault: "多轮推理进行中…",
  progressSuffix: "（要分几轮读完全文，可能需要几分钟）",
  roundLimit: "这次还没生成完。再点一次按钮会接着上次的进度做，不会从头来。",
  noPermission: "生成文件需要项目编辑权限，请找项目负责人。",
  analysisMissing: "先在「招标要求」完成招标分析（等待审核或已批准都可以），再生成分析师备忘录。",
  memoNoText: "招标文件还没有可读的文字，先在「招标要求」确认文件已解析、招标分析已完成，再生成分析师备忘录。",
  draftNoAnalysis: "先在「招标要求」完成招标分析（等待审核或已批准都可以），再起草投标文件。",
  genericError: "没有生成成功，请稍后再试；一直不行请联系管理员。",
  /** 生成成功、但这次没能存成 PDF：改存的网页文件不进列表（改版前就这样过滤），那一行看不到它 */
  fallbackHidden: "这次没能生成正常的文件（改存成了网页文件），这类文件不在列表里显示。请再生成一次；一直不行请联系管理员。",
  loadingList: "正在读取文件列表…",
  listError: "文件列表没加载出来。",
  retry: "重试",
  internalLocked: "内部项目分析可能写出我方报价与中标价，只给项目负责人和有财务查看权的同事生成、查看。",
  priceHidden: "价格表带单价与合计，只给项目负责人和有财务查看权的同事导出。",
  priceTime: "导出时按我方报价现算",
  priceExport: "导出",
  priceLoading: "正在读取…",
  priceDisabled: "报价功能未开通，没有可导出的价格表。",
  priceError: "报价列表没加载出来，暂时不能导出，请刷新页面再试。",
  /** 不可用原因后面补一句去哪处理（原因与 ② 底部同一句） */
  priceWhere: "（在「定报价」里处理）",
  /** 最新一份是以前的做法生成、可能带金额（看的人看不到金额） */
  restrictedRow: "这一版是以前的做法生成的，可能带我方报价或成本，只给项目负责人和有财务查看权的同事打开。重新生成会按现在的做法出一版。",
  restrictedTag: "只给负责人和财务查看",
} as const;

export const priceVersionZh = (version: number) => `我方报价第 ${version} 版`;
export const historyTitleZh = (count: number) => `以前生成的文件（${count} 份）`;

/* ---------------------------------- 生成记录 ---------------------------------- */

/** 生成文件列表里新页面用得到的字段（其余字段不留：metaJson 里可能有合计） */
export type GeneratedDoc = {
  id: string;
  docType: string;
  version: number;
  title: string;
  stale: boolean;
  createdAt: string;
  fileUrl: string | null;
  blobUrl: string | null;
  /** 以前的做法生成、可能带金额，看的人看不到金额：只有类型、版本、时间，没有标题与地址（design D10） */
  restricted?: boolean;
};

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** 生成文件列表接口的响应 → 记录；形状不对（不是 `{ documents: [] }`）为 null，单条不对的丢掉 */
export function parseGeneratedDocs(body: unknown): GeneratedDoc[] | null {
  if (!body || typeof body !== "object") return null;
  const list = (body as { documents?: unknown }).documents;
  if (!Array.isArray(list)) return null;
  const out: GeneratedDoc[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const d = raw as Record<string, unknown>;
    const id = str(d.id);
    const docType = str(d.docType);
    const createdAt = str(d.createdAt);
    if (!id || !docType || !createdAt || !Number.isFinite(Date.parse(createdAt))) continue;
    out.push({
      id,
      docType,
      version: typeof d.version === "number" && Number.isFinite(d.version) ? d.version : 1,
      title: str(d.title) ?? "",
      stale: d.stale === true,
      createdAt,
      fileUrl: d.restricted === true ? null : str(d.fileUrl),
      blobUrl: d.restricted === true ? null : str(d.blobUrl),
      ...(d.restricted === true ? { restricted: true } : {}),
    });
  }
  return out;
}

/** 新的在前：生成时间相同时版本大的在前 */
function newestFirst(a: GeneratedDoc, b: GeneratedDoc): number {
  const t = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return t !== 0 ? t : b.version - a.version;
}

export type DocumentsLayout = {
  /** 六类文件各自最新的一份（看不到金额时没有内部项目分析） */
  latest: Partial<Record<ProjectPdfDocType, GeneratedDoc>>;
  /** 其余记录，新的在前（看不到金额时没有内部项目分析与给客户的报价单） */
  history: GeneratedDoc[];
};

const ROW_DOC_TYPES = new Set<string>(DOC_ROWS.map((r) => r.key).filter((k) => k !== "price_schedule"));

export function layoutDocuments(docs: readonly GeneratedDoc[], opts: { canViewAmounts: boolean }): DocumentsLayout {
  const visible = docs.filter((d) => opts.canViewAmounts || !AMOUNT_DOC_TYPES.has(d.docType)).slice().sort(newestFirst);
  const latest: Partial<Record<ProjectPdfDocType, GeneratedDoc>> = {};
  const history: GeneratedDoc[] = [];
  for (const d of visible) {
    if (ROW_DOC_TYPES.has(d.docType) && !latest[d.docType as ProjectPdfDocType]) latest[d.docType as ProjectPdfDocType] = d;
    else history.push(d);
  }
  return { latest, history };
}

export const isRetiredDocType = (docType: string) => Object.prototype.hasOwnProperty.call(RETIRED_PROJECT_PDF_DOC_TYPES, docType);

/** 记录的中文名称：六类同行名、停用两类用停用表的名称、给客户的报价单；认不出的用标题 */
export function docNameZh(d: Pick<GeneratedDoc, "docType" | "title">): string {
  const row = DOC_ROWS.find((r) => r.key === d.docType);
  if (row) return row.nameZh;
  if (isRetiredDocType(d.docType)) return RETIRED_PROJECT_PDF_DOC_TYPES[d.docType]!;
  if (d.docType === CUSTOMER_QUOTATION_DOC_TYPE) return "给客户的报价单";
  return d.title || "生成的文件";
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 浏览器本地时间「年-月-日 时:分」；认不出的时间写「—」 */
export function formatGeneratedAtZh(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function lastGeneratedZh(d: GeneratedDoc | null | undefined): string {
  return d ? `上次生成：${formatGeneratedAtZh(d.createdAt)}（第 ${d.version} 版）` : DOCUMENTS_TEXT.notGenerated;
}

/** 第几版；给客户的报价单的序号是本项目第几份报价单文件，不是报价的版本，写「第 N 份」 */
export const versionZh = (d: Pick<GeneratedDoc, "docType" | "version">) => (d.docType === CUSTOMER_QUOTATION_DOC_TYPE ? `第 ${d.version} 份` : `第 ${d.version} 版`);

export function historyLineZh(d: GeneratedDoc): string {
  return `${docNameZh(d)} ${versionZh(d)} · ${formatGeneratedAtZh(d.createdAt)}`;
}

/** 以前生成的文件每一份的标记：停用两类「已停用」；仍在生成的六类的旧版本「旧版」（生成新版时旧版都会被标过期）；其余标了过期的「可能过期」 */
export function historyTagZh(d: Pick<GeneratedDoc, "docType" | "stale" | "restricted">): string | null {
  if (d.restricted) return DOCUMENTS_TEXT.restrictedTag;
  if (isRetiredDocType(d.docType)) return DOCUMENTS_TEXT.retired;
  if (ROW_DOC_TYPES.has(d.docType)) return DOCUMENTS_TEXT.oldVersion;
  return d.stale ? DOCUMENTS_TEXT.stale : null;
}

/** 打开用的地址（与改版前菜单同一取法） */
export const docUrlOf = (d: Pick<GeneratedDoc, "fileUrl" | "blobUrl">): string | null => d.fileUrl || d.blobUrl || null;

/** 下载用的文件名（与改版前菜单同一取法：标题，没有 .pdf 后缀时补上；真实后缀在下载地址里按存储地址改） */
export const downloadFilenameOf = (title: string) => (title.endsWith(".pdf") ? title : `${title}.pdf`);

/** 新页面上下载的文件名：认得的类型用中文名 + 第几版（与那一行的名称对得上；标题里有「RFI」「Quotation」），认不出的用标题 */
export function downloadNameOf(d: Pick<GeneratedDoc, "docType" | "title" | "version">): string {
  const known = ROW_DOC_TYPES.has(d.docType) || isRetiredDocType(d.docType) || d.docType === CUSTOMER_QUOTATION_DOC_TYPE;
  return downloadFilenameOf(known ? `${docNameZh(d)} ${versionZh(d).replace(/ /g, "")}` : d.title || "生成的文件");
}

/**
 * 下载地址：与改版前菜单 `withDownloadParam` 同一写法（design D2）——加 `download=1`，`filename` 的后缀跟随存储地址的
 * 真实扩展名（PDF 渲染失败回落 HTML 时不能叫 .pdf），相对地址只留路径与查询。
 */
export function downloadHrefOf(url: string, filename: string, origin: string = typeof window !== "undefined" ? window.location.origin : "http://local"): string {
  try {
    const u = new URL(url, origin);
    u.searchParams.set("download", "1");
    const realExt = /\.html?$/i.test(u.pathname) ? ".html" : ".pdf";
    u.searchParams.set("filename", filename.replace(/\.(pdf|html?)$/i, "") + realExt);
    if (url.startsWith("/")) return `${u.pathname}${u.search}`;
    return u.toString();
  } catch {
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}download=1&filename=${encodeURIComponent(filename)}`;
  }
}

/* ---------------------------------- 生成 ---------------------------------- */

/** 连续 3 个以上英文字母（「PDF」不算）：说明里有就不原样上页面 */
export function hasEnglishWord(text: string): boolean {
  return /[A-Za-z]{3,}/.test(text.replace(/PDF/g, ""));
}

/**
 * 这几种错误码的说明本来就是写给人看的中文（询价单不生成的几种原因、招标身份命中、已停用的类型）：原样写。
 * 招标身份命中的位置可能带「要求 GEN-003」这类编号，不能因为编号里有字母就换成兜底句（那是内容问题，重试没用）
 */
export const CURATED_ERROR_CODES: ReadonlySet<string> = new Set(["IDENTITY_LEAK", "NO_CONFIRMED_REQUIREMENTS", "SENSITIVE_LEAK", "RFQ_SHEET_RENDER_FAILED", "RFQ_SHEET_TOO_LARGE", "DOC_TYPE_RETIRED"]);

/** 没生成成功时那一行写什么（design D3） */
export function generateErrorZh(status: number | null, body: unknown): string {
  if (status === 403) return DOCUMENTS_TEXT.noPermission;
  const b = body && typeof body === "object" ? (body as { error?: unknown; errorCode?: unknown }) : {};
  const msg = typeof b.error === "string" ? b.error.trim() : "";
  if (msg && typeof b.errorCode === "string" && CURATED_ERROR_CODES.has(b.errorCode)) return msg;
  if (msg.startsWith("先完成标书分析")) return DOCUMENTS_TEXT.analysisMissing;
  if (msg.includes("没有已解析的页级文本")) return DOCUMENTS_TEXT.memoNoText;
  if (msg.startsWith("尚无已完成的分析")) return DOCUMENTS_TEXT.draftNoAnalysis;
  if (msg === "服务器内部错误") return DOCUMENTS_TEXT.genericError;
  if (msg && !hasEnglishWord(msg)) return msg;
  return DOCUMENTS_TEXT.genericError;
}

/** 起草接口给的「投标决定是不投（No-Go，日期定的）…」在新页面上不写「No-Go」（共用的说法不改，只在 ③ 改写；规则与询价入口共用，BIDPAGE-8 挪到 zh-copy） */
export function bidDraftGatesZh<T extends { noGoZh: string | null; pendingAnalysisZh: string | null }>(gates: T | undefined): T | undefined {
  if (!gates?.noGoZh) return gates;
  return { ...gates, noGoZh: noGoZhRewrite(gates.noGoZh) };
}

/** 成功响应里带回的提醒（RFQ-PDF-2 会加 `notices`）：是一组字符串才写，空的去掉；不是就没有 */
export function noticesOf(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const n = (body as { notices?: unknown }).notices;
  if (!Array.isArray(n) || n.length === 0 || !n.every((x) => typeof x === "string")) return null;
  const lines = (n as string[]).map((x) => x.trim()).filter(Boolean);
  return lines.length > 0 ? lines.join(" ") : null;
}

export const GENERATE_MAX_ROUNDS = 12;

export type DocsFetch = (input: string, init?: RequestInit) => Promise<{ status: number; ok: boolean; json: () => Promise<unknown> }>;

export type GenerateOutcome = { ok: true; notice: string | null } | { ok: false; messageZh: string };

/** 成功响应里的那份文件会不会被列表滤掉（PDF 没生成出来、改存了网页文件：改版前就这样过滤） */
export function generatedDocHidden(body: unknown): boolean {
  const d = body && typeof body === "object" ? (body as { document?: unknown }).document : null;
  if (!d || typeof d !== "object") return false;
  const x = d as { metaJson?: unknown; blobUrl?: unknown };
  return isLegacyGarbledGeneratedDoc({ metaJson: typeof x.metaJson === "string" ? x.metaJson : null, blobUrl: typeof x.blobUrl === "string" ? x.blobUrl : null });
}

/**
 * 生成一份：与改版前菜单同一请求（POST `{ docType }`）；回「还在进行」就再发，最多 12 次（分析师备忘录的多轮管线）。
 * 不抛：请求失败、接口出错、发满 12 次都归成一句中文。
 */
export async function runGenerate(projectId: string, docType: ProjectPdfDocType, fetchImpl: DocsFetch, onProgress: (zh: string) => void = () => undefined): Promise<GenerateOutcome> {
  for (let round = 0; round < GENERATE_MAX_ROUNDS; round++) {
    let status: number;
    let ok: boolean;
    let body: unknown;
    try {
      const res = await fetchImpl(`/api/projects/${encodeURIComponent(projectId)}/generate-pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docType }),
      });
      status = res.status;
      ok = res.ok;
      body = await res.json().catch(() => null);
    } catch {
      return { ok: false, messageZh: DOCUMENTS_TEXT.genericError };
    }
    if (!ok) return { ok: false, messageZh: generateErrorZh(status, body) };
    const b = (body ?? {}) as { inProgress?: unknown; statusZh?: unknown };
    if (!b.inProgress) {
      const notices = [generatedDocHidden(body) ? DOCUMENTS_TEXT.fallbackHidden : null, noticesOf(body)].filter((x): x is string => !!x);
      return { ok: true, notice: notices.length > 0 ? notices.join(" ") : null };
    }
    onProgress(typeof b.statusZh === "string" && b.statusZh ? b.statusZh : DOCUMENTS_TEXT.progressDefault);
  }
  return { ok: false, messageZh: DOCUMENTS_TEXT.roundLimit };
}

/** 生成一份，成功后重新读列表、请求一次页面汇总（失败时两样都不做） */
export async function generateThenRefresh(input: {
  projectId: string;
  docType: ProjectPdfDocType;
  fetchImpl: DocsFetch;
  onProgress?: (zh: string) => void;
  reload: () => Promise<void>;
  onChanged?: () => void;
}): Promise<GenerateOutcome> {
  const outcome = await runGenerate(input.projectId, input.docType, input.fetchImpl, input.onProgress);
  if (outcome.ok) {
    await input.reload();
    input.onChanged?.();
  }
  return outcome;
}

/** 读 ③ 的文件列表（新页面自己的只读接口，design D9）：成功为记录，出错 / 请求失败 / 形状不对为 null */
export async function loadGeneratedDocs(projectId: string, fetchImpl: DocsFetch): Promise<GeneratedDoc[] | null> {
  try {
    const res = await fetchImpl(`/api/projects/${encodeURIComponent(projectId)}/bid-page/documents`, { cache: "no-store" });
    if (!res.ok) return null;
    return parseGeneratedDocs(await res.json().catch(() => null));
  } catch {
    return null;
  }
}

/* ---------------------------------- 价格表导出 ---------------------------------- */

/** ② 的报价列表报给 ③ 的导出状态（design D5） */
export type PriceExportState = { kind: "loading" } | { kind: "disabled" } | { kind: "error" } | { kind: "ready"; availability: ExportAvailability };
