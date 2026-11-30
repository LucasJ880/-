"use client";

/**
 * BIDPAGE-1 改版后的「标书与报价」页：「更多」（版本历史）→「下一步」→ ① 找供应商、询价 → ② 定报价 → ③ 出文件。
 *
 * - 三个分区先挂既有组件（不改它们），由 BIDPAGE-2 / 3 / 4 / 6 / 7 替换；② 已由 BIDPAGE-3 换成新的报价区（`quote-step.tsx`），
 *   不再挂投标工作区面板与改版前的报价区；① 已由 BIDPAGE-2 换成「本项目的供应商」表（`sourcing-step.tsx`），
 *   不再挂采购工作台链接卡与关联供应商卡，询价区只在能看金额时挂在表下方（新页面模式）；③ 已由 BIDPAGE-7 换成按用途分组的
 *   文件表（`documents-step.tsx`），不再挂改版前的「一键生成文档」菜单。
 * - 金额（任务书附录 C 决定 C）：带金额的区块（询价轮次里的供应商报价、我方报价一行与报价区、旧版报价单、
 *   「更多」里的版本历史）只给看得到金额的人挂；其余人在那里看到一句说明。新页面自己写的字只用汇总接口给的金额。
 *   这只是「不挂组件」，不是数据保护：旧接口的口径照旧（决定 C 留给 CHAIN-2e）。
 * - 收起的分区仍挂在页面上、只加 hidden：组件取数照常，页内位置（rfq-section、bid-quote-area）一直在；改版前投标工作区的位置（bid-workspace）落到 ②。
 * - 打开时展开哪个分区：地址里的 #位置 落在哪个分区就展开哪个（优先）；否则展开「下一步」指向的那个。
 * - 「下一步」按钮只导航：展开分区并滚过去，或切到「招标要求」页签。不起草、不批准、不发送、不保存、不生成。
 * - 不放国内供应商简报面板（去向以 #544 为准）。
 * - 旧版报价单（BIDPAGE-8，判断点 4）：不再折叠挂在 ② 下面；项目有旧报价单时（汇总接口的 viewer.hasLegacyQuotes）「更多」里多一项
 *   「旧版报价单」，点开是同一个 `ProjectQuoteSection`（抽屉里，打开时才挂）；没有时不出现。只给看得到金额的人（「更多」本来就只给他们）。
 */
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronDown, Compass, FileText, History, Lock, MoreHorizontal } from "lucide-react";
import { VersionHistoryDrawer } from "@/components/project-detail/version-history-drawer";
import { BodyPortal } from "@/components/project-detail/project-utility-drawers";
import { Drawer } from "@/components/ui/drawer";
import { ProjectQuoteSection } from "@/components/quote/project-quote-section";
import type { BidTab } from "@/components/project-detail/tabs/bid-tab";
import { BID_PAGE_SECTIONS, BID_PAGE_SECTION_TITLES_ZH, type BidPageSection, type BidPageTarget, type BidPageView } from "@/lib/bid-page-v2/next-step";
import { DOCUMENTS_TEXT, type PriceExportState } from "@/lib/bid-page-v2/documents/contract";
import { cn } from "@/lib/utils";
import { DocumentsStep, PriceExportOnly } from "./documents-step";
import { SECTION_ANCHOR, sectionForAnchor } from "./entry-mode";
import { QuoteStep } from "./quote-step";
import { SourcingStep } from "./sourcing-step";

/** onRefresh：在 ② 里定为我方报价、提交、退回、另起新版之后，让入口再取一次汇总（BIDPAGE-6） */
export type BidPageV2Props = ComponentProps<typeof BidTab> & { view: BidPageView; onRefresh?: () => void };

/**
 * 看不到金额的人在 ② 报价的位置看到的说明；没有编辑权限的人在 ③ 看到的说明。
 * ① 的那句在 `sourcing/contract.ts` 的 `SOURCING_TEXT.roundsHidden`（BIDPAGE-2：表人人可用，只藏轮次明细）
 */
export const QUOTE_AMOUNTS_HIDDEN_ZH = "报价的金额与成本只给项目负责人和有财务查看权的同事看。要做报价或查看金额，请找他们。";
export const DOCUMENTS_NO_EDIT_ZH = DOCUMENTS_TEXT.noPermission;

/** 「更多」里的旧版报价单（附录 A：legacy 报价单 → 旧版报价单） */
export const LEGACY_QUOTES_ZH = { menu: "旧版报价单", title: "旧版报价单", note: "改版前的外贸标准报价（旧版报价单）在这里查看、修改与新建。" } as const;

/** 打开时展开哪个：#位置 落在某个分区 → 它；否则「下一步」指向的那个 */
export function initialOpenSection(hash: string | null | undefined, view: BidPageView): BidPageSection {
  return sectionForAnchor(hash) ?? view.expanded;
}

export function BidPageV2({ projectId, orgId, canManage, view, onRefresh }: BidPageV2Props) {
  const router = useRouter();
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [open, setOpen] = useState<Record<BidPageSection, boolean>>(() =>
    openOnly(initialOpenSection(typeof window === "undefined" ? null : window.location.hash, view)),
  );
  const userTouched = useRef(false);
  const showAmounts = view.viewer.canViewAmounts;
  // ② 报来的价格表导出状态，③ 用同一份（BIDPAGE-7 design D5）；看不到金额的人不挂 ②，③ 也不看它
  const [priceExport, setPriceExport] = useState<PriceExportState>({ kind: "loading" });
  // BIDPAGE-8：项目有旧报价单时汇总接口给 viewer.hasLegacyQuotes（只给看得到金额的人算），「更多」里才列「旧版报价单」
  const hasLegacyQuotes = showAmounts && view.viewer.hasLegacyQuotes === true;
  const [legacyOpen, setLegacyOpen] = useState(false);

  // 「下一步」换了指向（如回到页面时刷新了状态），人还没自己开合过、地址里也没有 #位置 → 跟着展开
  useEffect(() => {
    if (userTouched.current || sectionForAnchor(window.location.hash)) return;
    setOpen(openOnly(view.expanded));
  }, [view.expanded]);

  // 地址里的 #位置 落在收起的分区里 → 展开那个分区，并自己滚过去一次（项目页「下一步」卡的重滚有时间窗）
  useEffect(() => {
    const expandForHash = () => {
      const hash = window.location.hash;
      const section = sectionForAnchor(hash);
      if (!section) return;
      userTouched.current = true;
      setOpen((prev) => (prev[section] ? prev : { ...prev, [section]: true }));
      const id = hash.replace(/^#/, "");
      window.setTimeout(() => {
        let el: HTMLElement | null = null;
        try {
          el = document.getElementById(decodeURIComponent(id));
        } catch {
          el = document.getElementById(id);
        }
        (el ?? document.getElementById(SECTION_ANCHOR[section]))?.scrollIntoView({ behavior: "auto", block: "start" });
      }, 60);
    };
    expandForHash();
    window.addEventListener("hashchange", expandForHash);
    return () => window.removeEventListener("hashchange", expandForHash);
  }, []);

  // ② 里定 / 提交 / 退回 / 另起新版之后刷新汇总：在 ② 里做过操作就算自己开合过，「下一步」换了指向也不把 ② 收起（BIDPAGE-6）
  const onBidChanged = useCallback(() => {
    userTouched.current = true;
    onRefresh?.();
  }, [onRefresh]);

  // ① 里添加供应商、改状态、起草、批准 / 驳回之后刷新汇总；同样算自己开合过，不把 ① 收起（BIDPAGE-2）
  const onSourcingChanged = useCallback(() => {
    userTouched.current = true;
    onRefresh?.();
  }, [onRefresh]);

  // ③ 里生成成功后刷新汇总（③ 标题那句「已生成 N 种文件」）；同样算自己开合过（BIDPAGE-7）
  const onDocumentsChanged = useCallback(() => {
    userTouched.current = true;
    onRefresh?.();
  }, [onRefresh]);

  const toggle = useCallback((section: BidPageSection) => {
    userTouched.current = true;
    setOpen((prev) => ({ ...prev, [section]: !prev[section] }));
  }, []);

  // 「下一步」按钮：只导航。切页签只换地址里的 ?tab=，用 router.replace（与项目页自己切页签同一做法；
  // 项目页跟着 ?tab= 切页签）。原生 history.replaceState 在这个版本的 Next 里不会同步 useSearchParams（浏览器实测）
  const go = useCallback(
    (target: BidPageTarget) => {
      if (target.kind === "tab") {
        router.replace(tabHref(window.location.href, target.tab), { scroll: false });
        return;
      }
      userTouched.current = true;
      setOpen((prev) => ({ ...prev, [target.section]: true }));
      window.setTimeout(() => document.getElementById(SECTION_ANCHOR[target.section])?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    },
    [router],
  );

  const content: Record<BidPageSection, ReactNode> = {
    // BIDPAGE-2：「本项目的供应商」表 + 起草询价 + 待批卡；能看金额时表下方挂询价区（新页面模式），看不到时一句说明
    sourcing: <SourcingStep projectId={projectId} orgId={orgId} canManage={canManage} showAmounts={showAmounts} onChanged={onSourcingChanged} />,
    quote: showAmounts ? (
      <div className="space-y-6">
        {/* 改版前的我方报价卡并入 ② 最上面的「我方报价」一行（BIDPAGE-6，在 QuoteStep 里）；投标工作区面板与改版前的报价区不进新页面（BIDPAGE-3 design D10） */}
        {/* 项目页「下一步」卡滚动到投标价的位置 */}
        <div id="bid-quote-area" className="scroll-mt-4">
          <QuoteStep projectId={projectId} onBidChanged={onBidChanged} onExportChange={setPriceExport} />
        </div>
      </div>
    ) : (
      // 位置照样留着，项目页「下一步」卡跳过来落在这句说明上
      <div id="bid-quote-area" className="scroll-mt-4">
        <AmountsHiddenNote textZh={QUOTE_AMOUNTS_HIDDEN_ZH} testId="bid-page-quote-hidden" />
      </div>
    ),
    // BIDPAGE-7：按用途分三组的文件表；内部项目分析与价格表导出按金额门
    documents: view.viewer.canGenerate ? (
      <DocumentsStep projectId={projectId} canViewAmounts={showAmounts} priceExport={priceExport} onChanged={onDocumentsChanged} />
    ) : (
      // 没有编辑权限：一句说明；看得到金额的人另有价格表导出这一行（「下一步」「已定」会把他们带到这里）
      <div className="space-y-4">
        <AmountsHiddenNote textZh={DOCUMENTS_NO_EDIT_ZH} testId="bid-page-documents-no-edit" />
        {showAmounts ? <PriceExportOnly projectId={projectId} priceExport={priceExport} /> : null}
      </div>
    ),
  };

  return (
    <div className="space-y-4" data-testid="bid-page-v2">
      {/* 「更多」里的版本历史会带出报价金额与毛利率（旧接口）：只给看得到金额的人 */}
      {showAmounts ? (
        <div className="flex items-center justify-end">
          <MoreMenu onOpenVersions={() => setVersionsOpen(true)} onOpenLegacyQuotes={hasLegacyQuotes ? () => setLegacyOpen(true) : undefined} />
        </div>
      ) : null}

      <NextStepBanner view={view} onGo={go} />

      {BID_PAGE_SECTIONS.map((section) => (
        <StepSection key={section} section={section} statusZh={view.sections[section].statusZh} open={open[section]} onToggle={() => toggle(section)}>
          {content[section]}
        </StepSection>
      ))}

      {showAmounts ? <VersionHistoryDrawer projectId={projectId} open={versionsOpen} onClose={() => setVersionsOpen(false)} zh /> : null}
      {hasLegacyQuotes ? <LegacyQuotesDrawer projectId={projectId} open={legacyOpen} onClose={() => setLegacyOpen(false)} /> : null}
    </div>
  );
}

/** 「更多」→「旧版报价单」：改版前的报价单区块原样放进抽屉（打开时才挂，取数照旧走它自己的接口） */
function LegacyQuotesDrawer({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  return (
    <BodyPortal>
      <Drawer open={open} onClose={onClose} title={LEGACY_QUOTES_ZH.title} width="w-[720px]">
        <div className="space-y-3 p-4" data-testid="bid-page-legacy-quote">
          <p className="text-xs text-muted">{LEGACY_QUOTES_ZH.note}</p>
          {open ? <ProjectQuoteSection projectId={projectId} /> : null}
        </div>
      </Drawer>
    </BodyPortal>
  );
}

function AmountsHiddenNote({ textZh, testId }: { textZh: string; testId: string }) {
  return (
    <p className="flex items-start gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs leading-5 text-muted" data-testid={testId}>
      <Lock size={12} className="mt-0.5 shrink-0" />
      {textZh}
    </p>
  );
}

/** 当前地址换成另一个页签：保留其它参数，去掉 #位置 与动态深链（与项目页切页签同一做法） */
export function tabHref(href: string, tab: string): string {
  const url = new URL(href);
  url.searchParams.set("tab", tab);
  url.searchParams.delete("activity");
  url.hash = "";
  return `${url.pathname}${url.search}`;
}

function openOnly(section: BidPageSection): Record<BidPageSection, boolean> {
  return { sourcing: section === "sourcing", quote: section === "quote", documents: section === "documents" };
}

/** 右上角「更多」：「版本历史」；项目有旧报价单时（给了 onOpenLegacyQuotes）多一项「旧版报价单」 */
export function MoreMenu({ onOpenVersions, onOpenLegacyQuotes, initialOpen = false }: { onOpenVersions: () => void; onOpenLegacyQuotes?: () => void; initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-accent-soft hover:text-foreground"
        data-testid="bid-page-more"
      >
        <MoreHorizontal size={12} />
        更多
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 min-w-[9rem] rounded-lg border border-border bg-card-bg p-1 shadow-lg" data-testid="bid-page-more-menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenVersions();
            }}
            className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground hover:bg-accent-soft"
            data-testid="open-version-history"
          >
            <History size={12} />
            版本历史
          </button>
          {onOpenLegacyQuotes ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenLegacyQuotes();
              }}
              className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground hover:bg-accent-soft"
              data-testid="open-legacy-quotes"
            >
              <FileText size={12} />
              {LEGACY_QUOTES_ZH.menu}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** 顶部「下一步」横条：一句结论、至多一句原因、一个只导航的按钮 */
export function NextStepBanner({ view, onGo }: { view: BidPageView | null; onGo: (target: BidPageTarget) => void }) {
  return (
    <section
      className="rounded-[var(--radius-xl)] border border-accent/30 bg-accent-soft/40 p-4"
      aria-labelledby="bid-page-next-step-title"
      data-testid="bid-page-next-step"
      data-rule={view?.rule ?? ""}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-accent">
            <Compass size={13} /> 下一步
          </p>
          <h2 id="bid-page-next-step-title" className="mt-1 text-base font-semibold text-foreground" data-testid="bid-page-next-step-headline">
            {view ? view.headlineZh : "正在读取…"}
          </h2>
          {view?.reasonZh ? (
            <p className="mt-1 text-xs leading-5 text-muted" data-testid="bid-page-next-step-reason">
              {view.reasonZh}
            </p>
          ) : null}
          {view?.alsoZh ? (
            <p className="mt-0.5 text-xs leading-5 text-muted" data-testid="bid-page-next-step-also">
              另外：{view.alsoZh}
            </p>
          ) : null}
        </div>
        {view ? (
          <button
            type="button"
            onClick={() => onGo(view.action.target)}
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent/90 sm:self-auto"
            data-testid="bid-page-next-step-action"
          >
            {view.action.labelZh} <ArrowRight size={13} />
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** 一个可折叠的步骤分区：标题 + 一句状态；收起时内容仍挂着、只隐藏 */
export function StepSection({
  section,
  statusZh,
  open,
  onToggle,
  children,
}: {
  section: BidPageSection;
  statusZh: string | null;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const bodyId = `${SECTION_ANCHOR[section]}-body`;
  return (
    <section id={SECTION_ANCHOR[section]} className="scroll-mt-4 rounded-xl border border-border bg-card-bg" data-testid={`bid-page-section-${section}`} data-open={open ? "1" : "0"}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
        data-testid={`bid-page-section-toggle-${section}`}
      >
        <span className="text-sm font-semibold text-foreground">{BID_PAGE_SECTION_TITLES_ZH[section]}</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-xs text-muted" data-testid={`bid-page-section-status-${section}`}>
            {statusZh ?? "正在读取…"}
          </span>
          <ChevronDown size={14} className={cn("shrink-0 text-muted transition-transform", open ? "rotate-180" : "")} />
        </span>
      </button>
      <div id={bodyId} hidden={!open} className="border-t border-border px-4 pb-4 pt-4">
        {children}
      </div>
    </section>
  );
}
