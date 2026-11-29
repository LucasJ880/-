/**
 * TREE-7 查不到金额就去申请公开（纯函数，不读库、不调模型）：往期同标一支出不出现「起草资料申请」、草稿预填什么。
 *
 * 原则（多维审查后定）：**只有可信来源能替换采购记录申请正文里的方括号**。可信来源只有项目自己的字段与联邦合同公开数据；
 * 网页上读到的（往期标名、采购方、年份）一律不进正文的方括号，只写进缺口句（外来文字里的 [ ] < > 换成全角）。
 *
 * - 触发（design D1）：只看往期同标一支（第二波甲是「同类项目（补查）」，找的是别家的合同，不算）。一条记录没被人工剔除、
 *   核对状态不是「被拒」，并且「有中标方、没有算数的合同额」或「有上一期招标的编号或标名、或合同编号，既没有中标方
 *   也没有算数的合同额」时触发。核对状态是 被拒 / 未能核对 / 未核对 / 人工剔除 的合同额不算数。
 * - 预填（design D2）：采购方只取项目的、没有再取联邦数据记录的；编号取联邦数据的合同编号与网页上严格像编号的往期标名
 *   （白名单，最多 5 个）；起止日期只看近 10 年（多伦多的今天往前）、结束日期不晚于今天；辖区按联邦数据 → 采购方认出的
 *   机关 → 联邦 / 省政府网址 → 项目所在地推断，冲突或认不出 → 「其他」，由人在对话框里选；标题「往期合同资料：〈项目名〉」
 *   （含汉字，采购记录申请正文保留 [PROJECT TITLE]，就绪闸拦着人补上一期的标名）。
 * - 预填只用项目名、项目的采购方与所在地和记录本身，不碰我方报价、项目估值与毛利。
 *
 * 读库、建草稿在 records-request-draft.ts；接口在 src/app/api/projects/[id]/research-tree/records-request/route.ts。
 * 设计见 openspec/changes/research-records-request-draft/design.md。
 */

import {
  JURISDICTIONS,
  JURISDICTION_LABELS,
  institutionDisplayName,
  normalizeInstitutionKey,
  normalizeInstrumentNumber,
  type Jurisdiction,
} from "@/lib/procurement-records/identity";
import { RESEARCH_STEP_IDS } from "./fork-rules";
import { hostOf } from "./official-sources";
import type { ResearchAwardRecordV1 } from "./types";

/** 出现「起草资料申请」的支：只有往期同标（同类项目的初查、补查、放宽找的都是别家的合同，申请公开的对象不对） */
export const RECORDS_REQUEST_BRANCH_KEYS = Object.freeze([RESEARCH_STEP_IDS.priorAwards] as const);
export type RecordsRequestBranchKey = (typeof RECORDS_REQUEST_BRANCH_KEYS)[number];

export function isRecordsRequestBranchKey(v: unknown): v is RecordsRequestBranchKey {
  return typeof v === "string" && (RECORDS_REQUEST_BRANCH_KEYS as readonly string[]).includes(v);
}

/** 编号最多几个 */
export const RECORDS_REQUEST_MAX_NUMBERS = 5;
/** 起止日期只看近几年（含今年） */
export const RECORDS_REQUEST_YEARS_BACK = 10;

export const RECORDS_REQUEST_TEXT_ZH = Object.freeze({
  titlePrefix: "往期合同资料：",
  purpose: "核对本采购方上一期合同的中标金额（来自调研树「往期同标」）",
  noAmount: "没查到金额",
  amountUnverified: "金额没核实",
  knownPriorNoResult: "知道有上一期合同、没查到结果",
  priorTitle: "往期招标：",
  webBuyerPrefix: "网页上的采购方：",
  webBuyerSuffix: "（未核实）",
  recipientMissing: "资料持有机关未核实（请在申请卡里填上持有往期合同记录的机关）",
  jurisdictionUnknown: "没认出采购方所在的辖区，请在对话框里选",
  jurisdictionChosen: "辖区由起草人在对话框里选为",
  municipalLaw: "市级机关适用 MFIPPA / LA FOIP，请在申请卡里核对适用的法律",
});

/** 申请卡的地址（采购记录申请既有的页面） */
export function recordsRequestUrlOf(requestId: string): string {
  return `/projects/intelligence/records/${encodeURIComponent(requestId)}`;
}

/** 草稿去重键：每个项目只建一张（重新查、整棵重查都还是这一张） */
export function recordsRequestDraftKeyOf(projectId: string): string {
  return `research:${projectId}:prior_awards`;
}

/** 外来文字放进缺口句：[ ] < > 换成全角（采购记录申请的正文模板与导出把方括号当占位符 / 链接） */
export function fullWidthBrackets(s: string): string {
  return s.replace(/\[/g, "［").replace(/\]/g, "］").replace(/</g, "＜").replace(/>/g, "＞");
}

/* ───────────────────────────── 触发（D1） ───────────────────────────── */

/** 一条记录在这里用到的样子：记录本身的几项 + 读取接口算好的核对状态与是否剔除 */
export type RecordsRequestCandidate = {
  recordId: string;
  source: "web" | "open_data";
  url: string;
  referenceNumber: string | null;
  priorTender: string | null;
  winner: string | null;
  buyer: string | null;
  /** 解析后的合同额；没有或解析不出为 null */
  amount: string | null;
  year: number | null;
  /** 核对状态（verify.ts 的 VerifyStatus；没核对完是 not_checked） */
  status: string;
  excluded: boolean;
};

export type RecordsRequestTriggerKind = "winner_no_amount" | "known_prior_no_result";
export type RecordsRequestTrigger = { candidate: RecordsRequestCandidate; kind: RecordsRequestTriggerKind };

/** 外来文字：去掉控制与格式字符、空白坍缩、截短；空 → null */
function clean(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
  return t ? t : null;
}

/** 交接单里的一条记录 + 它的核对状态 → 候选（字段形状不对的按没有处理） */
export function candidateOf(record: ResearchAwardRecordV1, verdict: { status: string; excluded: boolean }): RecordsRequestCandidate {
  const fields = record.fields && typeof record.fields === "object" ? record.fields : {};
  return {
    recordId: record.recordId,
    source: record.source === "open_data" ? "open_data" : "web",
    url: typeof record.url === "string" ? record.url : "",
    referenceNumber: clean(record.referenceNumber, 100),
    priorTender: clean(fields.priorTender?.value, 100),
    winner: clean(fields.winner?.value, 120),
    buyer: clean(fields.buyer?.value, 200),
    amount: typeof record.amount === "string" && record.amount.trim() ? record.amount : null,
    year: typeof record.year === "number" && Number.isInteger(record.year) ? record.year : null,
    status: verdict.status,
    excluded: verdict.excluded,
  };
}

/** 这几种核对状态下的合同额不算数（没核实的金额不能把按钮压下去） */
const AMOUNT_NOT_COUNTED: ReadonlySet<string> = new Set(["rejected", "unverifiable", "not_checked", "excluded"]);

/** 这条记录有没有算数的合同额 */
export function hasCountedAmount(c: RecordsRequestCandidate): boolean {
  return Boolean(c.amount) && !c.excluded && !AMOUNT_NOT_COUNTED.has(c.status);
}

/** 一条记录触不触发、按哪一种（被剔除、被拒、有算数的合同额的都不触发） */
export function triggerKindOf(c: RecordsRequestCandidate): RecordsRequestTriggerKind | null {
  if (c.excluded || c.status === "excluded" || c.status === "rejected") return null;
  if (hasCountedAmount(c)) return null;
  if (c.winner) return "winner_no_amount";
  if (c.referenceNumber || c.priorTender) return "known_prior_no_result";
  return null;
}

/** 这一支的触发记录（不是往期同标的支一律没有） */
export function recordsRequestTriggersOf(branchKey: string, candidates: ReadonlyArray<RecordsRequestCandidate>): RecordsRequestTrigger[] {
  if (!isRecordsRequestBranchKey(branchKey)) return [];
  const out: RecordsRequestTrigger[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (seen.has(c.recordId)) continue;
    const kind = triggerKindOf(c);
    if (!kind) continue;
    seen.add(c.recordId);
    out.push({ candidate: c, kind });
  }
  return out;
}

/* ───────────────────────────── 编号（D2） ───────────────────────────── */

/** 网页来的编号的白名单：字母或数字开头、只有字母数字与 . _ / # -、4–40 个字符（不含空格） */
const WEB_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9._/#-]{3,39}$/;
/** 这些开头的不是招标编号（分包、阶段、季度、财年、不适用、No.） */
const WEB_NUMBER_EXCLUDED_PREFIX = /^(?:lot|phase|q[1-4]|fy|n\/a|no)(?![a-z])/i;

/** 网页上读到的值像不像编号（严格：含数字，且含字母或 . _ / # - 之一——纯数字的年份不算） */
export function isWebInstrumentNumber(raw: string | null | undefined): boolean {
  const s = (raw ?? "").trim();
  if (!WEB_NUMBER_RE.test(s) || !/\d/.test(s) || !/[A-Za-z._/#-]/.test(s)) return false;
  if (WEB_NUMBER_EXCLUDED_PREFIX.test(s)) return false;
  return Boolean(normalizeInstrumentNumber(s).normalized);
}

/** 联邦数据的合同编号：数据集字段，照收（归一得出东西、不超过 60 字） */
export function isOpenDataInstrumentNumber(raw: string | null | undefined): boolean {
  const s = (raw ?? "").trim();
  return s.length > 0 && s.length <= 60 && Boolean(normalizeInstrumentNumber(s).normalized);
}

function acceptedNumber(c: RecordsRequestCandidate, raw: string | null, field: "referenceNumber" | "priorTender"): boolean {
  if (!raw) return false;
  return c.source === "open_data" && field === "referenceNumber" ? isOpenDataInstrumentNumber(raw) : isWebInstrumentNumber(raw);
}

/** 一条触发记录里收进编号的值（合同编号在前） */
function numbersOfCandidate(c: RecordsRequestCandidate): string[] {
  const out: string[] = [];
  if (acceptedNumber(c, c.referenceNumber, "referenceNumber")) out.push(c.referenceNumber!);
  if (acceptedNumber(c, c.priorTender, "priorTender")) out.push(c.priorTender!);
  return out;
}

/** 一条触发记录里没收进编号的往期标名 / 编号（当标题写进缺口句） */
function titlesOfCandidate(c: RecordsRequestCandidate): string[] {
  const out: string[] = [];
  if (c.referenceNumber && !acceptedNumber(c, c.referenceNumber, "referenceNumber")) out.push(c.referenceNumber);
  if (c.priorTender && !acceptedNumber(c, c.priorTender, "priorTender")) out.push(c.priorTender);
  return [...new Set(out)];
}

/** 编号：先合同编号、再上一期招标编号，只收可信 / 严格像编号的，按采购记录申请的编号归一去重，最多 5 个 */
export function prefillNumbersOf(triggers: ReadonlyArray<RecordsRequestTrigger>, max = RECORDS_REQUEST_MAX_NUMBERS): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of triggers) {
    for (const raw of numbersOfCandidate(t.candidate)) {
      const n = normalizeInstrumentNumber(raw);
      if (!n.normalized || seen.has(n.normalized)) continue;
      if (out.length >= max) return out;
      seen.add(n.normalized);
      out.push(n.raw);
    }
  }
  return out;
}

/* ───────────────────────────── 年份（D2） ───────────────────────────── */

/**
 * 起止日期：只看近 10 年（多伦多的今天所在年往前 10 年到今年）的年份，最早一年 1 月 1 日到最晚一年 12 月 31 日，结束日期
 * 不晚于今天；范围外的年份另记下来写进缺口句。都没有 → 都不填。
 */
export function prefillDatesOf(
  triggers: ReadonlyArray<RecordsRequestTrigger>,
  today: string,
): { startDate: string | null; endDate: string | null; outOfRange: number[] } {
  const thisYear = Number(today.slice(0, 4));
  const minYear = thisYear - RECORDS_REQUEST_YEARS_BACK;
  const years = triggers.map((t) => t.candidate.year).filter((y): y is number => typeof y === "number");
  const inRange = years.filter((y) => y >= minYear && y <= thisYear);
  const outOfRange = [...new Set(years.filter((y) => y < minYear || y > thisYear))].sort((a, b) => a - b);
  if (inRange.length === 0) return { startDate: null, endDate: null, outOfRange };
  const end = `${Math.max(...inRange)}-12-31`;
  return { startDate: `${Math.min(...inRange)}-01-01`, endDate: end > today ? today : end, outOfRange };
}

/* ───────────────────────────── 辖区（D2） ───────────────────────────── */

/** 联邦政府网址（核对员官方名单里的联邦域名） */
const FEDERAL_HOST_SUFFIXES: readonly string[] = Object.freeze(["canada.ca", "gc.ca"]);

/** 省政府网址 → 那个省（只有采购记录申请有模板的六个省；别的省政府网址按认不出处理） */
const PROVINCE_HOST_SUFFIXES: ReadonlyArray<readonly [string, Jurisdiction]> = Object.freeze([
  ["ontario.ca", "CA-ON"],
  ["gov.on.ca", "CA-ON"],
  ["gov.bc.ca", "CA-BC"],
  ["gov.mb.ca", "CA-MB"],
  ["quebec.ca", "CA-QC"],
  ["gouv.qc.ca", "CA-QC"],
  ["alberta.ca", "CA-AB"],
  ["saskatchewan.ca", "CA-SK"],
  ["gov.sk.ca", "CA-SK"],
] as const);

/** 采购记录申请机关别名表里的联邦机关（命中 → 联邦）；多伦多市政府 → 安大略 */
const FEDERAL_INSTITUTION_KEYS: ReadonlySet<string> = new Set(["PSPC", "CSC", "CORCAN", "DND", "TBS"]);
const PROVINCIAL_INSTITUTION_KEYS: Readonly<Record<string, Jurisdiction>> = Object.freeze({ TORONTO: "CA-ON" });

/** 项目所在地里的省份写法：全名不分大小写；缩写分大小写（免得把英文介词 on 认成安大略） */
const LOCATION_PATTERNS: ReadonlyArray<{ j: Jurisdiction; names: RegExp; code: RegExp }> = Object.freeze([
  { j: "CA-ON", names: /\bOntario\b|安大略|安省/i, code: /(?<![A-Za-z])ON(?![A-Za-z])/ },
  { j: "CA-BC", names: /\bBritish\s+Columbia\b|\bColombie[-\s]Britannique\b|不列颠哥伦比亚|卑诗/i, code: /(?<![A-Za-z])B\.?C\.?(?![A-Za-z])/ },
  { j: "CA-MB", names: /\bManitoba\b|曼尼托巴|曼省/i, code: /(?<![A-Za-z])MB(?![A-Za-z])/ },
  { j: "CA-QC", names: /\bQu[eé]bec\b|魁北克|魁省/i, code: /(?<![A-Za-z])QC(?![A-Za-z])/ },
  { j: "CA-AB", names: /\bAlberta\b|阿尔伯塔|亚伯达|阿省/i, code: /(?<![A-Za-z])AB(?![A-Za-z])/ },
  { j: "CA-SK", names: /\bSaskatchewan\b|萨斯喀彻温|萨省/i, code: /(?<![A-Za-z])SK(?![A-Za-z])/ },
]);

/** 像市级机关的采购方（安省、萨省的市级机关适用 MFIPPA / LA FOIP，不是省级法） */
const MUNICIPAL_RE =
  /(?<!\p{L})(?:city|town|township|municipality|municipal|region|regional|county|district|village|ville|municipalit[eé]|cit[eé])(?!\p{L})/iu;

export function isMunicipalLike(name: string | null | undefined): boolean {
  return Boolean(name && MUNICIPAL_RE.test(name));
}

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

/** 项目所在地写的是哪个省（只认出一个才算；一个都没有或写了两个省 → null） */
export function provinceOfLocation(location: string | null | undefined): Jurisdiction | null {
  const s = clean(location, 300);
  if (!s) return null;
  const hits = new Set<Jurisdiction>();
  for (const p of LOCATION_PATTERNS) if (p.names.test(s) || p.code.test(s)) hits.add(p.j);
  return hits.size === 1 ? [...hits][0]! : null;
}

/** 采购方按采购记录申请的机关别名表认出的辖区（认不出 → null） */
export function institutionJurisdictionOf(recipient: string | null | undefined): { j: Jurisdiction; labelZh: string } | null {
  if (!recipient) return null;
  const k = normalizeInstitutionKey(recipient);
  if (!k.mapped) return null;
  if (FEDERAL_INSTITUTION_KEYS.has(k.key)) return { j: "CA-FED", labelZh: `采购方 ${institutionDisplayName(k.key)} 是联邦机关` };
  const prov = PROVINCIAL_INSTITUTION_KEYS[k.key];
  return prov ? { j: prov, labelZh: `采购方是 ${institutionDisplayName(k.key)}` } : null;
}

export type JurisdictionGuess = {
  jurisdiction: Jurisdiction;
  /** 认出来了（「其他」= 冲突或认不出，要人在对话框里选） */
  recognized: boolean;
  /** 怎么认的：联邦数据 / 采购方 / 网址 / 项目所在地 / 冲突 / 认不出 */
  basis: "open_data" | "institution" | "web" | "location" | "conflict" | "none";
  /** 写进对话框与缺口句的说明（按所在地推断、冲突、认不出） */
  notesZh: string[];
};

const provinceZh = (j: Jurisdiction) => JURISDICTION_LABELS[j];
const conflictOf = (labels: string[]): JurisdictionGuess => ({
  jurisdiction: "OTHER",
  recognized: false,
  basis: "conflict",
  notesZh: [`辖区对不上（${labels.join("、")}），请在对话框里选`],
});

/**
 * 辖区（不猜）：
 * 1. 有联邦合同公开数据的记录 → 联邦；同时有省政府网址、或采购方认成了省里的机关 → 冲突；
 * 2. 采购方按采购记录申请的机关别名表认出的机关（联邦机关 → 联邦；多伦多市政府 → 安大略）；与省政府网址或联邦政府网址
 *    指向不同的辖区 → 冲突；项目所在地不看（联邦机关在哪个省办公都是联邦）；
 * 3. 网页上的联邦政府网址 → 联邦；同时有省政府网址或项目所在地写了省份 → 冲突（网页不比项目所在地可信）；
 * 4. 省政府网址只指向一个省 → 那个省；两个以上 → 冲突；
 * 5. 项目所在地的省份 → 那个省，并写明「按项目所在地推断，采购方若是联邦或市级机关请在对话框里改」；
 * 6. 都没有 → 「其他」，请人选。
 */
export function jurisdictionOf(
  triggers: ReadonlyArray<RecordsRequestTrigger>,
  recipient: string | null,
  projectLocation: string | null | undefined,
): JurisdictionGuess {
  const hasData = triggers.some((t) => t.candidate.source === "open_data");
  const webHosts = triggers.filter((t) => t.candidate.source !== "open_data").map((t) => hostOf(t.candidate.url)).filter(Boolean);
  const fedWeb = webHosts.some((h) => FEDERAL_HOST_SUFFIXES.some((s) => hostMatches(h, s)));
  const provWeb = new Set<Jurisdiction>();
  for (const h of webHosts) for (const [s, j] of PROVINCE_HOST_SUFFIXES) if (hostMatches(h, s)) provWeb.add(j);
  const provLabels = [...provWeb].map((j) => `${provinceZh(j)}政府网址`);
  const inst = institutionJurisdictionOf(recipient);
  const loc = provinceOfLocation(projectLocation);

  if (hasData) {
    if (provWeb.size > 0) return conflictOf(["联邦合同公开数据", ...provLabels]);
    if (inst && inst.j !== "CA-FED") return conflictOf(["联邦合同公开数据", inst.labelZh]);
    return { jurisdiction: "CA-FED", recognized: true, basis: "open_data", notesZh: [] };
  }
  if (inst) {
    const other = [...provWeb].filter((j) => j !== inst.j);
    if (other.length > 0) return conflictOf([inst.labelZh, ...other.map((j) => `${provinceZh(j)}政府网址`)]);
    if (fedWeb && inst.j !== "CA-FED") return conflictOf([inst.labelZh, "联邦政府网址"]);
    return { jurisdiction: inst.j, recognized: true, basis: "institution", notesZh: [] };
  }
  if (fedWeb) {
    if (provWeb.size > 0) return conflictOf(["联邦政府网址", ...provLabels]);
    if (loc) return conflictOf(["联邦政府网址", `项目所在地在${provinceZh(loc)}`]);
    return { jurisdiction: "CA-FED", recognized: true, basis: "web", notesZh: [] };
  }
  if (provWeb.size === 1) return { jurisdiction: [...provWeb][0]!, recognized: true, basis: "web", notesZh: [] };
  if (provWeb.size > 1) return conflictOf(provLabels);
  if (loc) {
    return {
      jurisdiction: loc,
      recognized: true,
      basis: "location",
      notesZh: [`辖区按项目所在地推断为${provinceZh(loc)}，采购方若是联邦或市级机关请在对话框里改`],
    };
  }
  return { jurisdiction: "OTHER", recognized: false, basis: "none", notesZh: [RECORDS_REQUEST_TEXT_ZH.jurisdictionUnknown] };
}

/* ───────────────────────────── 预填（D2） ───────────────────────────── */

export type RecordsRequestPrefill = {
  /** 采购方（资料持有机关）：只来自项目或联邦数据；没有为 null（申请卡正文留 [INSTITUTION]） */
  recipientInstitution: string | null;
  /** 合同编号与上一期招标编号（只收可信 / 严格像编号的，归一去重，最多 5 个） */
  instrumentNumbers: string[];
  /** YYYY-MM-DD；没有近 10 年的年份为 null */
  startDate: string | null;
  endDate: string | null;
  /** 推断的辖区（对话框里的默认值） */
  jurisdiction: Jurisdiction;
  jurisdictionZh: string;
  /** 辖区是不是认出来的（「其他」= 冲突或认不出，要人在对话框里选一个才能起草） */
  jurisdictionRecognized: boolean;
  /** 辖区的说明（按所在地推断 / 冲突 / 认不出） */
  jurisdictionNotesZh: string[];
  /** 采购方像市级机关（辖区选安省、萨省时提醒核对 MFIPPA / LA FOIP） */
  municipalBuyer: boolean;
  /** 申请卡标题「往期合同资料：〈项目名〉」 */
  title: string;
  purposeZh: string;
  /** 要问的：每条触发记录一句、没进编号的往期标名、范围外的年份、网页上的采购方（未核实）、采购方未核实 */
  gapItemsZh: string[];
  /** 触发记录号 */
  recordIds: string[];
};

/** 一条触发记录的缺口句（外来文字的 [ ] < > 换成全角） */
export function gapLinesOf(t: RecordsRequestTrigger): string[] {
  const T = RECORDS_REQUEST_TEXT_ZH;
  const c = t.candidate;
  const titles = titlesOfCandidate(c).map((x) => fullWidthBrackets(x));
  if (t.kind === "winner_no_amount") {
    const what = c.amount ? T.amountUnverified : T.noAmount;
    return [`${c.year ? `${c.year} 年` : ""}中标方 ${fullWidthBrackets(c.winner ?? "")}：${what}`, ...titles.map((x) => `${T.priorTitle}${x}`)];
  }
  const nums = [...new Set(numbersOfCandidate(c))];
  if (nums.length) return [`编号 ${nums.join(" / ")}：${T.knownPriorNoResult}`, ...titles.map((x) => `${T.priorTitle}${x}`)];
  return [`${T.priorTitle}${titles.join("，")}（${T.knownPriorNoResult}）`];
}

/** 预填：只用项目名、项目的采购方与所在地、触发记录本身；`today` 是多伦多的今天（YYYY-MM-DD） */
export function recordsRequestPrefillOf(
  project: { name: string | null; clientOrganization: string | null; location: string | null },
  triggers: ReadonlyArray<RecordsRequestTrigger>,
  today: string,
): RecordsRequestPrefill {
  const T = RECORDS_REQUEST_TEXT_ZH;
  const fromProject = clean(project.clientOrganization, 200);
  const fromData = triggers.filter((t) => t.candidate.source === "open_data").map((t) => t.candidate.buyer).find((b): b is string => Boolean(b)) ?? null;
  const recipient = fromProject ?? fromData;
  const j = jurisdictionOf(triggers, recipient, project.location);
  const dates = prefillDatesOf(triggers, today);
  const gaps = triggers.flatMap(gapLinesOf);
  for (const y of dates.outOfRange) gaps.push(`${y} 年的记录不在近 ${RECORDS_REQUEST_YEARS_BACK} 年内，没算进起止日期`);
  if (!recipient) {
    const webBuyers = new Set(triggers.filter((t) => t.candidate.source !== "open_data").map((t) => t.candidate.buyer).filter((x): x is string => Boolean(x)));
    for (const b of webBuyers) gaps.push(`${T.webBuyerPrefix}${fullWidthBrackets(b)}${T.webBuyerSuffix}`);
    gaps.push(T.recipientMissing);
  }
  const name = clean(project.name, 180);
  return {
    recipientInstitution: recipient,
    instrumentNumbers: prefillNumbersOf(triggers),
    startDate: dates.startDate,
    endDate: dates.endDate,
    jurisdiction: j.jurisdiction,
    jurisdictionZh: JURISDICTION_LABELS[j.jurisdiction],
    jurisdictionRecognized: j.recognized,
    jurisdictionNotesZh: j.notesZh,
    municipalBuyer: isMunicipalLike(recipient) || triggers.some((t) => isMunicipalLike(t.candidate.buyer)),
    title: name ? `${T.titlePrefix}${name}` : T.titlePrefix.replace(/：$/, ""),
    purposeZh: T.purpose,
    gapItemsZh: [...new Set(gaps)],
    recordIds: triggers.map((t) => t.candidate.recordId),
  };
}

export function isJurisdictionValue(v: unknown): v is Jurisdiction {
  return typeof v === "string" && (JURISDICTIONS as readonly string[]).includes(v);
}

/** 市级机关的提醒要不要出（辖区是安省或萨省、采购方像市级机关） */
export function needsMunicipalLawNote(prefill: Pick<RecordsRequestPrefill, "municipalBuyer">, jurisdiction: Jurisdiction | ""): boolean {
  return prefill.municipalBuyer && (jurisdiction === "CA-ON" || jurisdiction === "CA-SK");
}

/**
 * 建草稿时的辖区与缺口句：人在对话框里选了别的（或推断不出时选了一个）→ 用选的，缺口句写「辖区由起草人在对话框里选为〈…〉」，
 * 不再写推断的说明；没选 → 用推断的与它的说明。辖区是安省或萨省、采购方像市级机关 → 加 MFIPPA / LA FOIP 的提醒。
 */
export function recordsRequestDraftInputOf(prefill: RecordsRequestPrefill, chosen?: Jurisdiction | null): { jurisdiction: Jurisdiction; gapsZh: string } {
  const T = RECORDS_REQUEST_TEXT_ZH;
  const picked = chosen && (chosen !== prefill.jurisdiction || !prefill.jurisdictionRecognized) ? chosen : null;
  const jurisdiction = picked ?? prefill.jurisdiction;
  const lines = [...prefill.gapItemsZh, ...(picked ? [`${T.jurisdictionChosen}${JURISDICTION_LABELS[picked]}`] : prefill.jurisdictionNotesZh)];
  if (needsMunicipalLawNote(prefill, jurisdiction)) lines.push(T.municipalLaw);
  return { jurisdiction, gapsZh: lines.join("；") };
}

/* ───────────────────────────── 读取接口里的样子（D4） ───────────────────────────── */

/** 读取接口往期同标一支的起草信息：采购记录申请已启用、并且有触发记录或已经建过一张时才有，否则为 null */
export type ResearchRecordsRequestView = {
  /** 这一支现在有触发记录（可以起草） */
  eligible: boolean;
  /** 看的人能不能起草：本组织 org_member 以上（观察者不显示按钮） */
  canDraft: boolean;
  /** 有触发记录时的预填；没有为 null */
  prefill: RecordsRequestPrefill | null;
  /** 本项目已经建过的那张申请卡（每个项目一张）；没建过为 null */
  existingRequestId: string | null;
  existingUrl: string | null;
};
