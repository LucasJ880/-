/**
 * 直接问采购方（TREE-8；纯函数，不读库、不调模型、不发任何东西）。设计见 openspec/changes/research-buyer-question/design.md。
 *
 * 往期同标一支交回了结果、核对不在查，而这一支自己交回的记录（按记录号认）里查到了的（核对是已核实 / 单一来源 /
 * 公司名待确认 / 口径不明）没有一条既有中标方又有合同额 → 往 RFI 问题清单里加一条待确认的问题，并给一段可以复制的英文邮件草稿（收件人留空，由人按标书规定的提问方式发出）。
 * 同类项目各支（初查、补查、放宽条件）找的是别家的合同，不参与判断。
 * 过了提问截止日（多伦多日期，今天晚于截止日）不再出现；认不出截止日照常出现并提示核对。
 * 这一条不存（现算）：同一份调研结果、同一天，算出来的一定一样。问题与邮件都是固定模板。
 */

import { torontoDateStr } from "@/lib/time/core";

/* ───────────────────────────── 固定模板 ───────────────────────────── */

export const BUYER_QUESTION_ZH = "上一期同类合同的中标方、合同额与合同期是否可以提供？";
/** RFI 问题清单「为什么问」一栏（中性句，不提调研树） */
export const BUYER_QUESTION_RFI_WHY_ZH = "往期同类合同的中标方与合同额没有查到公开记录";
export const BUYER_QUESTION_EN =
  "Could you please advise the name of the successful supplier, the total contract value and the contract period of the previous contract for the same or a similar requirement?";

const EMAIL_SUBJECT = "Clarification request";
/** 正文里的三问（与英文问题同义，一问一行） */
const EMAIL_QUESTIONS: readonly string[] = Object.freeze([
  "1. The name of the successful supplier;",
  "2. The total contract value;",
  "3. The contract period.",
]);

/** 项目名的长度上限（去掉换行与控制字符之后） */
export const BUYER_QUESTION_TEXT_MAX = 200;
/** 招标编号的长度上限 */
export const TENDER_NUMBER_MAX = 64;

/** 往期同标一支的步骤号（与 fork-rules.ts 的 RESEARCH_STEP_IDS 一致；这里不引它，免得纯函数文件带上分支定义） */
export const BUYER_QUESTION_BRANCH_KEYS = Object.freeze({ priorAwards: "research_prior_awards" });

/* ───────────────────────────── 触发（D1） ───────────────────────────── */

/** 一支一行的状态与这一支交回的记录号（trunk-view.ts 的 BranchRowView） */
export type BuyerQuestionRowInput = { key: string; status: string; recordIds?: ReadonlyArray<string> } | null | undefined;

/**
 * 一条记录在核对视图里的样子里用得到的几项（view.ts 的 ResearchRecordView）。归哪一支按往期同标那一行的记录号认，
 * 不看这里的 branchKey：同一条记录两支都交回时，核对项按先到先得归到别的支（重新查同类支后常见）
 */
export type BuyerQuestionRecordInput = {
  recordId: string;
  branchKey: string;
  winner: string | null;
  amount: string | null;
  excluded: boolean;
  status: string;
};

/**
 * 往期同标一行「交回了结果」的状态（有交接单）：查到 / 没查到 / 被挡 / 到上限 / 未接通。没有交接单的（在查、没跑、没跑完就停下）
 * 与未开启、无需追查都不算
 */
export const PRIOR_ANSWERED_ROW_STATUSES: ReadonlySet<string> = new Set(["found", "none", "blocked", "limit", "unavailable"]);

/**
 * 算「查到了」的核对状态：已核实 / 单一来源 / 公司名待确认 / 口径不明（口径不明算查到，待 Evan 确认）。矛盾（合同额或数量
 * 两处对不上，正是该问的，待 Evan 确认）、人工提供未复读（TREE-6 补页，人贴的，没经系统复读）、未能核对、未核对、被拒、
 * 人工剔除都当没查到（宁可多问）
 */
export const COUNTED_VERIFY_STATUSES: ReadonlySet<string> = new Set(["verified", "single_source", "name_pending", "basis_unclear"]);

const filled = (v: unknown) => typeof v === "string" && v.trim().length > 0;

/**
 * 触发吗（design D1）：往期同标一支没有交回结果（没有这一行、在查、没跑完就停下）、未开启 → 不触发；核对还在查 → 不触发
 * （那时记录都是「未核对」）；这一支自己交回的记录（按那一行的记录号认）里有一条算查到了的（没被剔除、核对是已核实 /
 * 单一来源 / 公司名待确认 / 口径不明）、既有中标方又有合同额 → 不触发；其余触发（没查到、被挡、到上限、未接通、只有中标方
 * 或只有金额、矛盾、没过核对，都问）。别的支交回的记录不看。
 */
export function buyerQuestionTriggered(input: {
  prior: BuyerQuestionRowInput;
  records: ReadonlyArray<BuyerQuestionRecordInput>;
  /** 核对视图还在查（读取接口的 verify.state === "pending"） */
  verifyInProgress?: boolean;
}): boolean {
  const prior = input.prior;
  if (!prior || !PRIOR_ANSWERED_ROW_STATUSES.has(prior.status)) return false;
  if (input.verifyInProgress) return false;
  const priorIds = new Set(prior.recordIds ?? []);
  const answered = input.records.some((r) => priorIds.has(r.recordId) && !r.excluded && COUNTED_VERIFY_STATUSES.has(r.status) && filled(r.winner) && filled(r.amount));
  return !answered;
}

/* ───────────────────────────── 提问截止日（D2） ───────────────────────────── */

export type QuestionDeadline = {
  /** 截止日（YYYY-MM-DD）；认不出为 null */
  date: string | null;
  /** project = 项目的提问截止日；analysis = 分析出的提问截止日那句话里的日期 */
  source: "project" | "analysis" | null;
};

const YMD = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;

/** 那句话里第一个真实存在的 YYYY-MM-DD（2026-02-30 这种不算） */
export function firstYmdIn(text: string | null | undefined): string | null {
  if (typeof text !== "string" || !text) return null;
  for (const m of text.matchAll(YMD)) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const t = new Date(Date.UTC(y, mo - 1, d));
    if (t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return null;
}

/** 正好是 UTC 零点（时分秒毫秒全为 0）：项目编辑与外部导入只给日期时存成这样 */
function isUtcMidnight(d: Date): boolean {
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
}

/**
 * 提问截止日：项目的提问截止日——正好是 UTC 零点的当作只填了日期，取它的 UTC 日期（换成多伦多日期会落到前一天、截止当天
 * 就不显示了）；其余按多伦多换算成日期。没填时取分析出的提问截止日那句话里第一个 YYYY-MM-DD；都没有 → 认不出
 */
export function questionDeadlineOf(input: { projectQuestionCloseDate: Date | string | null | undefined; analysisQuestionDeadline: string | null | undefined }): QuestionDeadline {
  const raw = input.projectQuestionCloseDate;
  if (raw) {
    const d = raw instanceof Date ? raw : new Date(raw);
    if (!Number.isNaN(d.getTime())) return { date: isUtcMidnight(d) ? d.toISOString().slice(0, 10) : torontoDateStr(d), source: "project" };
  }
  const fromText = firstYmdIn(input.analysisQuestionDeadline);
  if (fromText) return { date: fromText, source: "analysis" };
  return { date: null, source: null };
}

/** 过了吗：今天（多伦多）晚于截止日才算过；当天不算；认不出不算 */
export function questionDeadlinePassed(deadline: QuestionDeadline, now: Date): boolean {
  if (!deadline.date) return false;
  return torontoDateStr(now) > deadline.date;
}

/* ───────────────────────────── 问题与邮件（D3） ───────────────────────────── */

/** 外来文字按纯文本拼进邮件：去掉换行、控制字符与格式字符（零宽、方向控制），连续空白并成一个，≤max 字；空 → null */
export function plainLineOf(v: unknown, max = BUYER_QUESTION_TEXT_MAX): string | null {
  if (typeof v !== "string") return null;
  const s = v
    .replace(/[\p{Cf}]/gu, "")
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  // 按字符截（不把一个表情或生僻字劈成两半）
  const cut = [...s].slice(0, max).join("").trim();
  return cut ? cut : null;
}

const ID_CHARS = /^[A-Za-z0-9 ._/#-]+$/;

/** 像编号的短串（整串）：≤64 字、含数字、只由字母数字空格与 .-_/# 组成；不是 → null */
export function idLikeOf(v: unknown): string | null {
  const s = plainLineOf(v, 1000);
  if (!s || s.length > TENDER_NUMBER_MAX || !/\d/.test(s) || !ID_CHARS.test(s)) return null;
  return s;
}

/** 日期的写法（2026-11-20、2026/11/20、20.11.2026、2026-11）：不当招标编号 */
const DATE_SHAPES: readonly RegExp[] = [/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/, /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/, /^\d{4}[-/.](0?[1-9]|1[0-2])$/];

/**
 * 标签开头的片段（批次、阶段、部分、章节、页码、序号、季度、财年）：lot / phase / part / section / sec / page / p / pp / no / fy
 * 后面直接或隔一个分隔符跟数字，或 q1–q4 开头；不分大小写。「Lot-2」「p.12」「No.3」「Phase-2」「FY2026」「Q3-2026」都不当编号
 */
const LABEL_PREFIXES: readonly RegExp[] = [/^(?:lot|phase|part|section|sec|pages?|pp?|no|fy)[-_./#]?\d/i, /^q[1-4](?:$|[-_./#]|\d|fy)/i];
/** 只有数字和点的章节号（3.2.1） */
const DOTTED_SECTION = /^\d+(?:\.\d+)+$/;

/**
 * 分析那句话里的片段像不像招标编号（从严）：先过 idLikeOf，再要 ≥4 字、含字母或分隔符（- / .）、不是日期的写法、
 * 不是标签开头（批次 / 阶段 / 章节 / 页码 / 序号 / 季度 / 财年）、不是只有数字和点的章节号。
 * 「No. 3」「第 2 期」「Issued 2026-11-20」「24062」「Lot-2」「p.12」「Section 3.2.1」都不算
 */
export function isTenderNumberFragment(fragment: string): boolean {
  const id = idLikeOf(fragment);
  if (!id || id.length < 4) return false;
  if (!/[A-Za-z]/.test(id) && !/[-/.]/.test(id)) return false;
  if (LABEL_PREFIXES.some((re) => re.test(id)) || DOTTED_SECTION.test(id)) return false;
  return !DATE_SHAPES.some((re) => re.test(id));
}

/**
 * 分析那句话里第一个像招标编号的片段：按空白与不在 .-_/# 里的符号切开，每段去掉首尾的 . - _ /（句号常贴在编号后面），
 * 第一段过 isTenderNumberFragment 的就是；都不过 → null（卡片写「没认出招标编号」）
 */
export function firstIdFragmentIn(text: unknown): string | null {
  const s = plainLineOf(text, 2000);
  if (!s) return null;
  for (const m of s.matchAll(/[A-Za-z0-9._/#-]+/g)) {
    const frag = m[0].replace(/^[._/-]+|[._/-]+$/g, "");
    if (isTenderNumberFragment(frag)) return idLikeOf(frag);
  }
  return null;
}

/**
 * 邮件里的招标编号：项目的招标编号（整串像编号才用）优先；其次分析出的招标编号那句话里第一个像编号的片段；都不合格 → 不写编号
 */
export function tenderNumberOf(projectSolicitationNumber: string | null | undefined, analysisTenderNumber: string | null | undefined): string | null {
  return idLikeOf(projectSolicitationNumber) ?? firstIdFragmentIn(analysisTenderNumber);
}

/** 含中文（汉字、中文标点 U+3000–303F、全角字符 U+FF00–FFEF） */
export function hasChinese(s: string): boolean {
  return /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u.test(s);
}

export type BuyerEmailDraft = { subject: string; body: string };

/**
 * 英文邮件草稿（固定模板）：收件人留空；主题「Clarification request – 〈招标编号〉」（编号不像编号或没有 → 「Clarification request」）；
 * 正文写明招标编号（项目名不含中文时带项目名），列出三问，以「Thank you.」与「Kind regards,」结尾（落款由人补）。
 * 只拼招标编号与项目名，不含任何金额。
 */
export function buyerEmailDraftOf(input: { tenderNumber: string | null | undefined; projectName: string | null | undefined }): BuyerEmailDraft {
  const num = idLikeOf(input.tenderNumber);
  const rawName = plainLineOf(input.projectName);
  const name = rawName && !hasChinese(rawName) ? rawName : null;
  const ref = [num ? `solicitation ${num}` : "this solicitation", name ? `(${name})` : null].filter(Boolean).join(" ");
  const body = [
    "Dear Contracting Authority,",
    "",
    `With reference to ${ref}, could you please provide the following information regarding the previous contract for the same or a similar requirement:`,
    "",
    ...EMAIL_QUESTIONS,
    "",
    "Thank you.",
    "",
    "Kind regards,",
  ].join("\n");
  return { subject: num ? `${EMAIL_SUBJECT} – ${num}` : EMAIL_SUBJECT, body };
}

/** 读取接口里往期同标一支的「直接问采购方」（design D5） */
export type ResearchBuyerQuestionView = {
  questionZh: string;
  questionEn: string;
  emailSubject: string;
  emailBody: string;
  /** 邮件里用的招标编号；认不出为 null（卡片提示发出前补上） */
  tenderNumber: string | null;
  deadline: QuestionDeadline;
};

/** 触发且没过截止日 → 这一条；否则 null */
export function buyerQuestionViewOf(input: {
  triggered: boolean;
  deadline: QuestionDeadline;
  now: Date;
  tenderNumber: string | null | undefined;
  projectName: string | null | undefined;
}): ResearchBuyerQuestionView | null {
  if (!input.triggered || questionDeadlinePassed(input.deadline, input.now)) return null;
  const email = buyerEmailDraftOf({ tenderNumber: input.tenderNumber, projectName: input.projectName });
  return {
    questionZh: BUYER_QUESTION_ZH,
    questionEn: BUYER_QUESTION_EN,
    emailSubject: email.subject,
    emailBody: email.body,
    tenderNumber: idLikeOf(input.tenderNumber),
    deadline: { date: input.deadline.date, source: input.deadline.source },
  };
}

/** RFI 问题清单里的那一条（design D4）：中文问题、中性的「为什么问」、模板英文（在翻译之后追加，不送去翻译） */
export function buyerQuestionRfiInputOf(view: ResearchBuyerQuestionView | null | undefined): { questionZh: string; whyZh: string; questionEn: string } | null {
  if (!view) return null;
  return { questionZh: BUYER_QUESTION_ZH, whyZh: BUYER_QUESTION_RFI_WHY_ZH, questionEn: BUYER_QUESTION_EN };
}
