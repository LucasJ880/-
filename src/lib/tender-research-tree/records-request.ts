/**
 * TREE-7 查不到金额就去申请公开（纯函数，不读库、不调模型）：哪一支出现「起草资料申请」、草稿预填什么。
 *
 * - 只看往期同标一支（design D1；第二波甲是「同类项目（补查）」，找的是别家的合同，不算）。一条记录触发：没被人工剔除、核对状态不是「被拒」，并且「有中标方、没有合同额」
 *   或「有上一期招标编号或合同编号、既没有中标方也没有合同额」。在查（核对没跑完）时也可以触发，只看记录本身。
 * - 预填（design D2）：采购方先取项目的、没有再取触发记录的；编号取触发记录的合同编号与上一期招标编号里像编号的（含数字、
 *   不超过 40 字、不是一串英文词；往期标名常常是标题，标题写进缺口句「往期招标：〈标题〉」）（按采购记录申请
 *   的编号归一去重，最多 5 个）；起止日期取触发记录年份的最早一年 1 月 1 日到最晚一年 12 月 31 日；辖区按记录来源与网址、
 *   再按项目所在地推断，认不出就是「其他」并在缺口里写明；缺的字段交给采购记录申请照它的规则留方括号。
 * - 预填只用项目名、项目的采购方与所在地和记录本身，不碰我方报价、项目估值与毛利。
 *
 * 建草稿、查已建的那张在 records-request-draft.ts；接口在 src/app/api/projects/[id]/research-tree/records-request/route.ts。
 * 设计见 openspec/changes/research-records-request-draft/design.md。
 */

import { JURISDICTION_LABELS, normalizeInstrumentNumber, type Jurisdiction } from "@/lib/procurement-records/identity";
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

export const RECORDS_REQUEST_TEXT_ZH = Object.freeze({
  purpose: "核对往期同类合同的中标金额（来自调研树）",
  winnerNoAmount: "查到中标方、没查到金额",
  knownPriorNoResult: "知道有上一期合同、没查到结果",
  priorTitle: "往期招标：",
  jurisdictionUnknown: "没认出采购方所在的辖区，请在申请卡里选",
});

/** 申请卡的地址（采购记录申请既有的页面） */
export function recordsRequestUrlOf(requestId: string): string {
  return `/projects/intelligence/records/${encodeURIComponent(requestId)}`;
}

/** 草稿去重键：同一棵树（这一支的结果是哪一棵查的）同一支只建一张 */
export function recordsRequestDraftKeyOf(jobId: string, branchKey: RecordsRequestBranchKey): string {
  return `research:${jobId}:${branchKey}`;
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
    year: typeof record.year === "number" && Number.isInteger(record.year) && record.year >= 1900 && record.year <= 2100 ? record.year : null,
    status: verdict.status,
    excluded: verdict.excluded,
  };
}

/** 一条记录触不触发、按哪一种（被剔除、被拒、有合同额的都不触发） */
export function triggerKindOf(c: RecordsRequestCandidate): RecordsRequestTriggerKind | null {
  if (c.excluded || c.status === "excluded" || c.status === "rejected") return null;
  if (c.amount) return null;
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

/** 项目所在地里的省份写法：全名不分大小写；缩写分大小写（免得把英文介词 on 认成安大略） */
const LOCATION_PATTERNS: ReadonlyArray<{ j: Jurisdiction; names: RegExp; code: RegExp }> = Object.freeze([
  { j: "CA-ON", names: /\bOntario\b|安大略|安省/i, code: /(?<![A-Za-z])ON(?![A-Za-z])/ },
  { j: "CA-BC", names: /\bBritish\s+Columbia\b|\bColombie[-\s]Britannique\b|不列颠哥伦比亚|卑诗/i, code: /(?<![A-Za-z])B\.?C\.?(?![A-Za-z])/ },
  { j: "CA-MB", names: /\bManitoba\b|曼尼托巴|曼省/i, code: /(?<![A-Za-z])MB(?![A-Za-z])/ },
  { j: "CA-QC", names: /\bQu[eé]bec\b|魁北克|魁省/i, code: /(?<![A-Za-z])QC(?![A-Za-z])/ },
  { j: "CA-AB", names: /\bAlberta\b|阿尔伯塔|亚伯达|阿省/i, code: /(?<![A-Za-z])AB(?![A-Za-z])/ },
  { j: "CA-SK", names: /\bSaskatchewan\b|萨斯喀彻温|萨省/i, code: /(?<![A-Za-z])SK(?![A-Za-z])/ },
]);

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

export type JurisdictionGuess = { jurisdiction: Jurisdiction; recognized: boolean };

/**
 * 辖区：触发记录里有联邦数据记录或联邦政府网址 → 联邦；有省政府网址（只指向一个省）→ 那个省；否则按项目所在地的省份；
 * 都认不出（含省政府网址指向两个以上的省）→ 「其他」（不猜，免得套错法律）。
 */
export function jurisdictionOf(triggers: ReadonlyArray<RecordsRequestTrigger>, projectLocation: string | null | undefined): JurisdictionGuess {
  const hosts = triggers.map((t) => hostOf(t.candidate.url)).filter(Boolean);
  if (triggers.some((t) => t.candidate.source === "open_data") || hosts.some((h) => FEDERAL_HOST_SUFFIXES.some((s) => hostMatches(h, s)))) {
    return { jurisdiction: "CA-FED", recognized: true };
  }
  const provinces = new Set<Jurisdiction>();
  for (const h of hosts) for (const [s, j] of PROVINCE_HOST_SUFFIXES) if (hostMatches(h, s)) provinces.add(j);
  if (provinces.size === 1) return { jurisdiction: [...provinces][0]!, recognized: true };
  if (provinces.size > 1) return { jurisdiction: "OTHER", recognized: false };
  const fromLocation = provinceOfLocation(projectLocation);
  return fromLocation ? { jurisdiction: fromLocation, recognized: true } : { jurisdiction: "OTHER", recognized: false };
}

/* ───────────────────────────── 预填（D2） ───────────────────────────── */

export type RecordsRequestPrefill = {
  /** 采购方（资料持有机关）；没有为 null（申请卡正文留方括号） */
  recipientInstitution: string | null;
  /** 合同编号与上一期招标编号（归一去重，最多 5 个） */
  instrumentNumbers: string[];
  /** YYYY-MM-DD；没有年份为 null */
  startDate: string | null;
  endDate: string | null;
  jurisdiction: Jurisdiction;
  jurisdictionZh: string;
  /** 辖区是不是认出来的（认不出 = 「其他」，要人在申请卡里选） */
  jurisdictionRecognized: boolean;
  /** 申请卡标题（项目名）；项目名为空为 null（采购记录申请自己起名） */
  title: string | null;
  purposeZh: string;
  /** 缺口句：每条触发记录一句，认不出辖区时再加一句 */
  gapsZh: string;
  /** 触发记录号 */
  recordIds: string[];
};

/** 编号最长几个字（再长的多半是标题或一句话） */
export const RECORDS_REQUEST_MAX_NUMBER_CHARS = 40;

/**
 * 像不像编号：含数字、不超过 40 字、不含汉字、按采购记录申请的写法归一得出东西，并且不是一串英文词（纯字母、4 个字母
 * 以上的词最多一个：「Tender No. 2021-07」算编号，「Supply of Office Chairs 2021」不算）。往期标名在分支提示里是
 * 「上一期那次采购的标题或编号」，标题不进编号（申请卡会把编号写成合同编号），写进缺口句。
 */
export function looksLikeInstrumentNumber(raw: string | null | undefined): boolean {
  const s = (raw ?? "").trim();
  if (!s || s.length > RECORDS_REQUEST_MAX_NUMBER_CHARS) return false;
  if (!/\d/.test(s) || /\p{Script=Han}/u.test(s)) return false;
  if (!normalizeInstrumentNumber(s).normalized) return false;
  return s.split(/[\s,;:()]+/).filter((w) => /^\p{L}{4,}$/u.test(w)).length <= 1;
}

/** 一条触发记录里像编号的值（合同编号在前） */
function numbersOfCandidate(c: RecordsRequestCandidate): string[] {
  return [c.referenceNumber, c.priorTender].filter((x): x is string => looksLikeInstrumentNumber(x));
}

/** 一条触发记录里不像编号的往期标名 / 编号（当标题写进缺口句） */
function titlesOfCandidate(c: RecordsRequestCandidate): string[] {
  return [...new Set([c.referenceNumber, c.priorTender].filter((x): x is string => Boolean(x) && !looksLikeInstrumentNumber(x)))];
}

/** 编号：先合同编号、再上一期招标编号，只收像编号的，按采购记录申请的编号归一去重，最多 5 个 */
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

/** 起止日期：触发记录年份的最早一年 1 月 1 日到最晚一年 12 月 31 日；都没有年份 → 都不填 */
export function prefillDatesOf(triggers: ReadonlyArray<RecordsRequestTrigger>): { startDate: string | null; endDate: string | null } {
  const years = triggers.map((t) => t.candidate.year).filter((y): y is number => typeof y === "number");
  if (years.length === 0) return { startDate: null, endDate: null };
  return { startDate: `${Math.min(...years)}-01-01`, endDate: `${Math.max(...years)}-12-31` };
}

/** 一条触发记录的缺口句（不像编号的往期标名另起一句「往期招标：〈标题〉」） */
export function gapLinesOf(t: RecordsRequestTrigger): string[] {
  const T = RECORDS_REQUEST_TEXT_ZH;
  const titles = titlesOfCandidate(t.candidate).map((x) => `${T.priorTitle}${x}`);
  if (t.kind === "winner_no_amount") {
    return [`${t.candidate.winner ?? ""}${t.candidate.year ? ` ${t.candidate.year} 年` : ""}：${T.winnerNoAmount}`, ...titles];
  }
  const nums = [...new Set(numbersOfCandidate(t.candidate))];
  if (nums.length) return [`编号 ${nums.join(" / ")}：${T.knownPriorNoResult}`, ...titles];
  return [`${titles.join("，")}（${T.knownPriorNoResult}）`];
}

/** 预填：只用项目名、项目的采购方与所在地、触发记录本身 */
export function recordsRequestPrefillOf(
  project: { name: string | null; clientOrganization: string | null; location: string | null },
  triggers: ReadonlyArray<RecordsRequestTrigger>,
): RecordsRequestPrefill {
  const recipient = clean(project.clientOrganization, 200) ?? triggers.map((t) => t.candidate.buyer).find((b): b is string => Boolean(b)) ?? null;
  const j = jurisdictionOf(triggers, project.location);
  const { startDate, endDate } = prefillDatesOf(triggers);
  const gaps = [...new Set(triggers.flatMap(gapLinesOf))];
  if (!j.recognized) gaps.push(RECORDS_REQUEST_TEXT_ZH.jurisdictionUnknown);
  return {
    recipientInstitution: recipient,
    instrumentNumbers: prefillNumbersOf(triggers),
    startDate,
    endDate,
    jurisdiction: j.jurisdiction,
    jurisdictionZh: JURISDICTION_LABELS[j.jurisdiction],
    jurisdictionRecognized: j.recognized,
    title: clean(project.name, 200),
    purposeZh: RECORDS_REQUEST_TEXT_ZH.purpose,
    gapsZh: gaps.join("；"),
    recordIds: triggers.map((t) => t.candidate.recordId),
  };
}

/* ───────────────────────────── 读取接口里的样子（D4） ───────────────────────────── */

/** 读取接口每支的起草信息：采购记录申请已启用且这一支有触发记录时才有，否则为 null */
export type ResearchRecordsRequestView = {
  eligible: true;
  /** 这一支的结果是哪一棵调研树查的（沿用的支是沿用的那一棵；草稿按它去重） */
  jobId: string;
  prefill: RecordsRequestPrefill;
  /** 已经建过的那张申请卡；没建过为 null */
  existingRequestId: string | null;
  existingUrl: string | null;
};
