"use client";

/**
 * TREE-8「直接问采购方」：调研树卡片里往期同标一支展开后的那一块。只显示读取接口给的这一条（问题、英文邮件草稿、截止日），
 * 卡片不算任何东西（触发、截止日与模板都在服务端 buyer-question.ts）。「复制邮件」只把文字放进剪贴板，不发任何东西；
 * 能看项目的人都能复制（不需要写权限）。外来文字（招标编号、项目名）在邮件里，按纯文本显示。
 */

import { useState } from "react";
import type { ResearchBuyerQuestionView } from "@/lib/tender-research-tree/buyer-question";

export const BUYER_QUESTION_TEXT = {
  title: "直接问采购方",
  intro: "往期同标没查到中标方或合同额，可以在提问期里直接问采购方：",
  emailTitle: "英文邮件草稿",
  to: "收件人：留空，请按标书规定的提问方式发出",
  copy: "复制邮件",
  copied: "已复制，系统没有发送任何东西",
  copyFailed: "复制没有成功，请手动选中上面的邮件文字复制",
  deadlineUnknown: "提问有截止日，过了就不显示这一条；没认出提问截止日，请按标书核对",
  addendum: "采购方的答复通常会以补遗形式发给所有投标人",
  asked: "导出的「RFI 问题清单」里也有这一条；问过了可以忽略",
} as const;

/** 截止日那一句：认出了写日期；认不出写提示核对 */
export function buyerDeadlineLineZh(q: Pick<ResearchBuyerQuestionView, "deadline">): string {
  return q.deadline?.date ? `提问有截止日（${q.deadline.date}），过了就不显示这一条` : BUYER_QUESTION_TEXT.deadlineUnknown;
}

/** 放进剪贴板的文字：主题一行 + 空行 + 正文 */
export function buyerEmailTextOf(q: Pick<ResearchBuyerQuestionView, "emailSubject" | "emailBody">): string {
  return `Subject: ${q.emailSubject}\n\n${q.emailBody}`;
}

export function BuyerQuestionBox({ question }: { question: ResearchBuyerQuestionView }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const onCopy = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(buyerEmailTextOf(question));
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };
  return (
    <div className="mt-1 min-w-0 space-y-1 rounded-md border border-border/60 bg-muted/20 px-2 py-1.5" data-testid="research-buyer-question">
      <p className="text-[11px] font-medium text-foreground">{BUYER_QUESTION_TEXT.title}</p>
      <p className="text-[11px] text-muted">{BUYER_QUESTION_TEXT.intro}</p>
      <p className="text-[11px] text-foreground">{question.questionZh}</p>
      <p className="pt-0.5 text-[11px] text-muted">{BUYER_QUESTION_TEXT.emailTitle}</p>
      <p className="text-[11px] text-muted">{BUYER_QUESTION_TEXT.to}</p>
      <pre
        className="max-w-full whitespace-pre-wrap break-words rounded border border-border/50 bg-background px-1.5 py-1 font-sans text-[11px] text-foreground"
        data-testid="research-buyer-email"
      >
        {buyerEmailTextOf(question)}
      </pre>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/40"
          onClick={() => void onCopy()}
        >
          {BUYER_QUESTION_TEXT.copy}
        </button>
        {copy === "copied" ? <span className="text-[11px] text-emerald-700">{BUYER_QUESTION_TEXT.copied}</span> : null}
        {copy === "failed" ? <span className="text-[11px] text-amber-700">{BUYER_QUESTION_TEXT.copyFailed}</span> : null}
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted">
        <li>{buyerDeadlineLineZh(question)}</li>
        <li>{BUYER_QUESTION_TEXT.addendum}</li>
        <li>{BUYER_QUESTION_TEXT.asked}</li>
      </ul>
    </div>
  );
}
