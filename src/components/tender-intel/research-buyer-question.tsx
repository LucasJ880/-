"use client";

/**
 * TREE-8「直接问采购方」：调研树卡片网格下方的通栏一块（往期同标那一行旁写「· 可问采购方」）。只显示读取接口给的这一条
 * （问题、英文问题、英文邮件草稿、截止日、招标编号），卡片不算任何东西（触发、截止日与模板都在服务端 buyer-question.ts）。
 * 「复制英文问题」「复制邮件」只把文字放进剪贴板，不发任何东西；能看项目的人都能复制（不需要写权限）。
 * 外来文字（招标编号、项目名）在邮件里，按纯文本显示。
 */

import { useState } from "react";
import type { ResearchBuyerQuestionView } from "@/lib/tender-research-tree/buyer-question";

export const BUYER_QUESTION_TEXT = {
  title: "直接问采购方（往期同标）",
  rowTag: "· 可问采购方",
  intro: "往期同标还缺能用的中标方或合同额（缺一项、或没过核对的都算）",
  questionEnTitle: "英文问题（门户提问框用）",
  copyQuestion: "复制英文问题",
  emailTitle: "英文邮件草稿",
  to: "收件人没有填：请按标书规定的提问方式（门户或指定邮箱）发出",
  copy: "复制邮件",
  signature: "发出前补上落款",
  noTenderNumber: "没认出招标编号，发出前请在主题与正文里补上",
  copied: "已复制，系统没有发送任何东西",
  copyFailed: "复制没有成功，请手动选中上面的文字复制",
  deadlineUnknown: "没认出截止日，这一条会一直显示，请按标书核对",
  fromAnalysis: "（取自文件分析）",
  addendum: "采购方的答复通常会以补遗形式发给所有投标人",
  notInAnalysis: "这一条不在分析的澄清问题与 AI 推荐里；要用系统发，可在「正式澄清（RFI）」新建一条贴进去",
  asked: "导出的「RFI 问题清单」里也有这一条；问过了可以忽略",
} as const;

/** 截止日那一句：认出了写日期（来源是分析时注明）；认不出写提示核对 */
export function buyerDeadlineLineZh(q: Pick<ResearchBuyerQuestionView, "deadline">): string {
  const d = q.deadline;
  if (!d?.date) return BUYER_QUESTION_TEXT.deadlineUnknown;
  return `提问有截止日（${d.date}，具体时刻以标书为准），过了就不显示这一条${d.source === "analysis" ? BUYER_QUESTION_TEXT.fromAnalysis : ""}`;
}

/** 放进剪贴板的邮件：主题一行 + 空行 + 正文 */
export function buyerEmailTextOf(q: Pick<ResearchBuyerQuestionView, "emailSubject" | "emailBody">): string {
  return `Subject: ${q.emailSubject}\n\n${q.emailBody}`;
}

const BTN = "rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/40";

type CopyState = { what: "question" | "email"; ok: boolean } | null;

export function BuyerQuestionBox({ question }: { question: ResearchBuyerQuestionView }) {
  const [copy, setCopy] = useState<CopyState>(null);
  const onCopy = async (what: "question" | "email") => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(what === "question" ? question.questionEn : buyerEmailTextOf(question));
      setCopy({ what, ok: true });
    } catch {
      setCopy({ what, ok: false });
    }
  };
  // 复制结果写在 role="status" 里（读屏会念出来）；还没复制时是空的
  const status = (what: "question" | "email") => (
    <span role="status" className={`text-[11px] ${copy?.what === what && copy.ok ? "text-emerald-700" : "text-amber-700"}`}>
      {copy?.what === what ? (copy.ok ? BUYER_QUESTION_TEXT.copied : BUYER_QUESTION_TEXT.copyFailed) : ""}
    </span>
  );
  return (
    <section className="min-w-0 space-y-1 rounded-md border border-border/60 bg-muted/20 px-2 py-1.5" data-testid="research-buyer-question">
      <h4 className="text-xs font-medium text-foreground">{BUYER_QUESTION_TEXT.title}</h4>
      <p className="text-[11px] text-muted">{BUYER_QUESTION_TEXT.intro}</p>
      <p className="text-[11px] text-foreground">{question.questionZh}</p>
      <p className="pt-0.5 text-[11px] text-muted">{BUYER_QUESTION_TEXT.questionEnTitle}</p>
      <p className="max-w-full break-words text-[11px] text-foreground" data-testid="research-buyer-question-en">
        {question.questionEn}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN} onClick={() => void onCopy("question")}>
          {BUYER_QUESTION_TEXT.copyQuestion}
        </button>
        {status("question")}
      </div>
      <p className="pt-0.5 text-[11px] text-muted">{BUYER_QUESTION_TEXT.emailTitle}</p>
      <p className="text-[11px] text-muted">{BUYER_QUESTION_TEXT.to}</p>
      {question.tenderNumber ? null : <p className="text-[11px] text-amber-700">{BUYER_QUESTION_TEXT.noTenderNumber}</p>}
      <pre
        className="max-w-full whitespace-pre-wrap break-words rounded border border-border/50 bg-background px-1.5 py-1 font-sans text-[11px] text-foreground"
        data-testid="research-buyer-email"
      >
        {buyerEmailTextOf(question)}
      </pre>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN} onClick={() => void onCopy("email")}>
          {BUYER_QUESTION_TEXT.copy}
        </button>
        <span className="text-[11px] text-muted">{BUYER_QUESTION_TEXT.signature}</span>
        {status("email")}
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted">
        <li>{buyerDeadlineLineZh(question)}</li>
        <li>{BUYER_QUESTION_TEXT.addendum}</li>
        <li>{BUYER_QUESTION_TEXT.notInAnalysis}</li>
        <li>{BUYER_QUESTION_TEXT.asked}</li>
      </ul>
    </section>
  );
}
