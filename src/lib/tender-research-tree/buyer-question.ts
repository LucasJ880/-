/**
 * 直接问采购方（TREE-8；纯函数，不读库、不调模型、不发任何东西）。设计见 openspec/changes/research-buyer-question/design.md。
 *
 * 往期同标一支不在查、而它能用的记录（没被人工剔除、核对不是「被拒」）没有一条既有中标方又有合同额 →
 * 往 RFI 问题清单里加一条待确认的问题，并给一段可以复制的英文邮件草稿（收件人留空，由人按标书规定的提问方式发出）。
 * 同类项目各支（初查、补查、放宽条件）找的是别家的合同，不参与判断。
 * 过了提问截止日（多伦多日期，今天晚于截止日）不再出现；认不出截止日照常出现并提示核对。
 * 这一条不存（现算）：同一份调研结果、同一天，算出来的一定一样。问题与邮件都是固定模板。
 */

import { torontoDateStr } from "@/lib/time/core";

/* ───────────────────────────── 固定模板 ───────────────────────────── */

export const BUYER_QUESTION_ZH = "上一期同类合同的中标方、合同额与合同期是否可以提供？";
export const BUYER_QUESTION_REASON_ZH = "调研树没查到往期同标的中标方或合同额";
export const BUYER_QUESTION_EN =
  "Could you please advise the name of the successful supplier, the total contract value and the contract period of the previous contract for the same or a similar requirement?";

const EMAIL_SUBJECT = "Clarification request";
/** 正文里的三问（与英文问题同义，一问一行） */
const EMAIL_QUESTIONS: readonly string[] = Object.freeze([
  "1. The name of the successful supplier;",
  "2. The total contract value;",
  "3. The contract period.",
]);

/** 招标编号与项目名的长度上限（去掉换行与控制字符之后） */
export const BUYER_QUESTION_TEXT_MAX = 200;

/** 往期同标一支的步骤号（与 fork-rules.ts 的 RESEARCH_STEP_IDS 一致；这里不引它，免得纯函数文件带上分支定义） */
export const BUYER_QUESTION_BRANCH_KEYS = Object.freeze({ priorAwards: "research_prior_awards" });

/* ───────────────────────────── 触发（D1） ───────────────────────────── */

/** 一支一行的状态（trunk-view.ts 的 BranchRowStatus） */
export type BuyerQuestionRowInput = { key: string; status: string } | null | undefined;

/** 一条记录在核对视图里的样子里用得到的几项（view.ts 的 ResearchRecordView） */
export type BuyerQuestionRecordInput = {
  branchKey: string;
  winner: string | null;
  amount: string | null;
  excluded: boolean;
  status: string;
};

const filled = (v: unknown) => typeof v === "string" && v.trim().length > 0;

/**
 * 触发吗（design D1）：往期同标一支没有、在查或未开启 → 不触发；它的记录里有一条没被剔除、不是「被拒」、既有中标方又有
 * 合同额的 → 不触发；其余触发（停下了、到上限、被挡、没查到、只有中标方或只有金额，都问）。别的支的记录不看。
 */
export function buyerQuestionTriggered(input: { prior: BuyerQuestionRowInput; records: ReadonlyArray<BuyerQuestionRecordInput> }): boolean {
  const prior = input.prior;
  if (!prior || prior.status === "pending" || prior.status === "flag_off") return false;
  const answered = input.records.some(
    (r) => r.branchKey === BUYER_QUESTION_BRANCH_KEYS.priorAwards && !r.excluded && r.status !== "rejected" && filled(r.winner) && filled(r.amount),
  );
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

/** 外来文字按纯文本拼进邮件：去掉换行、控制字符与格式字符（零宽、方向控制），连续空白并成一个，≤200 字；空 → null */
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

/**
 * 邮件里的招标编号：项目的招标编号优先；没填时用分析出的招标编号，但那句话含中文就不用（分析的关键事实常是一句中文，
 * 放进英文主题里不像样，宁可不写编号）
 */
export function tenderNumberOf(projectSolicitationNumber: string | null | undefined, analysisTenderNumber: string | null | undefined): string | null {
  const own = plainLineOf(projectSolicitationNumber);
  if (own) return own;
  const fromAnalysis = plainLineOf(analysisTenderNumber);
  return fromAnalysis && !hasChinese(fromAnalysis) ? fromAnalysis : null;
}

/** 含中文（汉字或中文标点） */
export function hasChinese(s: string): boolean {
  return /[\p{Script=Han}　-〿]/u.test(s);
}

export type BuyerEmailDraft = { subject: string; body: string };

/**
 * 英文邮件草稿（固定模板）：收件人留空；主题「Clarification request – 〈招标编号〉」（没有编号就是「Clarification request」）；
 * 正文写明招标编号（项目名不含中文时带项目名），列出三问，以「Thank you.」结尾。只拼招标编号与项目名，不含任何金额。
 */
export function buyerEmailDraftOf(input: { tenderNumber: string | null | undefined; projectName: string | null | undefined }): BuyerEmailDraft {
  const num = plainLineOf(input.tenderNumber);
  const rawName = plainLineOf(input.projectName);
  const name = rawName && !hasChinese(rawName) ? rawName : null;
  const ref = [num ? `solicitation ${num}` : "this solicitation", name ? `(${name})` : null].filter(Boolean).join(" ");
  const body = [
    "Dear Contracting Authority,",
    "",
    `With reference to ${ref}, could you please advise the following about the previous contract for the same or a similar requirement:`,
    "",
    ...EMAIL_QUESTIONS,
    "",
    "Thank you.",
  ].join("\n");
  return { subject: num ? `${EMAIL_SUBJECT} – ${num}` : EMAIL_SUBJECT, body };
}

/** 读取接口里往期同标一支的「直接问采购方」（design D5） */
export type ResearchBuyerQuestionView = {
  questionZh: string;
  questionEn: string;
  emailSubject: string;
  emailBody: string;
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
    deadline: { date: input.deadline.date, source: input.deadline.source },
  };
}

/** RFI 问题清单里的那一条（design D4）：英文用模板，不送去翻译 */
export function buyerQuestionRfiInputOf(view: ResearchBuyerQuestionView | null | undefined): { questionZh: string; whyZh: string; questionEn: string } | null {
  if (!view) return null;
  return { questionZh: view.questionZh, whyZh: BUYER_QUESTION_REASON_ZH, questionEn: view.questionEn };
}
