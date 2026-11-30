/**
 * 树干结论与卡片状态（TREE-5；纯函数，不调模型、不读库）：每支一行的短状态、顶上的一句话、未追线索的中文名、全树用量。
 * 读取接口（view.ts）用它们拼出视图，卡片只显示。设计见 openspec/changes/research-trunk-view/design.md D3、D6、D9、D12。
 */

import { SCOPE_BASIS_ZH } from "./awards";
import { BRANCH_DEFS, BRANCH_STEP_IDS, RESEARCH_STEP_IDS, handoffFromOutput, recordsOf, statusLineZh } from "./fork-rules";
import type { PriceRange } from "./range";
import type { BranchStatus, IntakeKind, ResearchHandoffV1 } from "./types";
import { isIntakeBranchKey } from "./intake-pure";

/* ───────────────────────────── 每支一行 ───────────────────────────── */

export type BranchRowStatus = BranchStatus | "pending" | "stopped" | "not_checked";

/** 一支的一页人工补页（TREE-6；读取接口给的样子，不含正文与抄录） */
export type ResearchIntakeView = {
  intakeId: string;
  kind: IntakeKind;
  /** 粘贴 / 截图 / PDF / 书签小工具带来的 */
  kindZh: string;
  /** 只给 http / https 的网址；没有或别的协议为 null */
  url: string | null;
  title: string | null;
  /** 提交人的名字（没填名字为 null） */
  byZh: string | null;
  at: string;
  chars: number;
  /** PDF 取了几页（别的为 null） */
  pages: number | null;
  withdrawn: boolean;
  withdrawnAt: string | null;
  /** 网址里像登录凭证的部分去掉过 */
  urlCleaned: boolean;
  /** 截图与 PDF 的原文件（经 /api/files 读，要项目读权限）；粘贴为 null */
  fileUrl: string | null;
  /** 比这一支当前显示的结果新、还没用上时的小标（intakeUnusedZh）；用上了或没算为 null / 没有这一项 */
  unusedZh?: string | null;
};

export type BranchRowView = {
  key: string;
  labelZh: string;
  status: BranchRowStatus;
  statusZh: string;
  reasonZh: string | null;
  /** 未查到 / 未接通 / 到上限的原因句 */
  messagesZh: string[];
  /** 「〈站〉被挡：〈原因〉」 */
  blockedZh: string[];
  usage: { searches: number; reads: number; modelCalls: number };
  /** 重查树里没重查、沿用上一次的结果 */
  inherited: boolean;
  /** 这一支交回的授标记录号（证据表按它筛） */
  recordIds: string[];
  /** 能不能重新查（无需追查与核对一行不能） */
  rerunnable: boolean;
  /** 这一支收不收人工补页（TREE-6：授标四支收，条款与核对不收） */
  acceptsIntake: boolean;
  /** 本项目给这一支的人工补页（有效的与撤回的；读取接口填，没有为 []） */
  intakes: ResearchIntakeView[];
};

const STEP_STOPPED: ReadonlySet<string> = new Set(["failed", "skipped", "cancelled", "blocked"]);

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
/** 交接单里的数组：形状不对（不是数组、里面有 null）也不让读取接口出错 */
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** 这一行的中文名：五支用分支定义的名字，核对一行写「核对」 */
export function rowLabelZh(key: string): string {
  if (key === RESEARCH_STEP_IDS.verify) return "核对";
  return (BRANCH_DEFS as Record<string, { labelZh: string }>)[key]?.labelZh ?? key;
}

/**
 * 一支一行（design D6）：交接单完成 → 交接单的短状态；步骤没完成、Job 在查 → 在查；Job 停了 → 停下了；没有这一步
 * （核对一步在 6 步旧单里）→ 未核对。
 */
export function branchRowOf(input: {
  key: string;
  jobOpen: boolean;
  step: { status: string; outputJson: unknown } | null;
  inherited?: boolean;
  /** 计划里根本没有这一步（旧单的核对一步） */
  absent?: boolean;
}): BranchRowView {
  const labelZh = rowLabelZh(input.key);
  const isVerify = input.key === RESEARCH_STEP_IDS.verify;
  const base = {
    key: input.key,
    labelZh,
    reasonZh: null,
    messagesZh: [] as string[],
    blockedZh: [] as string[],
    usage: { searches: 0, reads: 0, modelCalls: 0 },
    inherited: input.inherited === true,
    recordIds: [] as string[],
    acceptsIntake: isIntakeBranchKey(input.key),
    intakes: [] as ResearchIntakeView[],
  };
  if (input.absent) return { ...base, status: "not_checked", statusZh: "未核对", rerunnable: false };
  const h: ResearchHandoffV1 | null = input.step && input.step.status === "completed" ? handoffFromOutput(input.step.outputJson) : null;
  if (h) {
    const status = h.status;
    const count = h.kind === "verify" ? num(h.verify?.verifiedCount) : h.kind === "clauses" ? countStated(h) : arr(recordsOf(h)).length;
    return {
      ...base,
      status,
      statusZh: statusLineZh(status, count, h.kind),
      reasonZh: typeof h.reasonZh === "string" ? h.reasonZh.slice(0, 300) : null,
      // 原因句与理由句相同的不再列一遍
      messagesZh: arr(h.notFound)
        .filter((n): n is { messageZh: string } => Boolean(n) && typeof (n as { messageZh?: unknown }).messageZh === "string")
        .map((n) => n.messageZh.slice(0, 200))
        .filter((m) => m !== h.reasonZh),
      blockedZh: arr(h.blockedSites)
        .filter((b): b is { site: string; messageZh?: string } => Boolean(b) && typeof (b as { site?: unknown }).site === "string" && Boolean((b as { site: string }).site))
        .map((b) => `${b.site}被挡：${String(b.messageZh ?? "").slice(0, 160)}`),
      usage: { searches: num(h.usage?.searches), reads: num(h.usage?.reads), modelCalls: num(h.usage?.modelCalls) },
      recordIds: arr(recordsOf(h))
        .filter((r): r is { recordId: string } => Boolean(r) && typeof (r as { recordId?: unknown }).recordId === "string")
        .map((r) => r.recordId),
      rerunnable: !isVerify && status !== "not_needed" && status !== "flag_off",
    };
  }
  const stopped = !input.jobOpen || (input.step !== null && STEP_STOPPED.has(input.step.status));
  return { ...base, status: stopped ? "stopped" : "pending", statusZh: stopped ? "停下了" : "在查", rerunnable: stopped && !isVerify };
}

function countStated(h: ResearchHandoffV1): number {
  const qs = h.clauses?.questions;
  return Array.isArray(qs) ? qs.filter((q) => q && q.answer && q.answer !== "not_stated").length : 0;
}

/** 全树用量（五支 + 核对；沿用的支照它当时的用量算） */
export function usageTotal(rows: ReadonlyArray<BranchRowView>): { searches: number; reads: number; modelCalls: number } {
  return rows.reduce((a, r) => ({ searches: a.searches + r.usage.searches, reads: a.reads + r.usage.reads, modelCalls: a.modelCalls + r.usage.modelCalls }), {
    searches: 0,
    reads: 0,
    modelCalls: 0,
  });
}

export const BRANCH_ROW_KEYS: readonly string[] = Object.freeze([...BRANCH_STEP_IDS, RESEARCH_STEP_IDS.verify]);

/* ───────────────────────────── 一句话 ───────────────────────────── */

const CURRENCY_ZH: Record<"CAD" | "USD", string> = { CAD: "加元", USD: "美元" };

/** 区间的说法：「单价（加元，含运费）21.00–25.00，中位 23.00（3 笔不同的授标）」 */
export function rangePhraseZh(r: PriceRange): string {
  const basis = r.basis.length ? r.basis.map((b) => SCOPE_BASIS_ZH[b] ?? b).join("、") : "口径不明";
  return `单价（${CURRENCY_ZH[r.currency]}，${basis}）${r.min}–${r.max}，中位 ${r.median}（${r.count} 笔不同的授标）`;
}

export type HeadlineInput = {
  /** 没有调研树为 null；stopped = 停下了（取消、失败、需要人工处理），没有查完 */
  job: { open: boolean; stopped?: boolean } | null;
  rows: ReadonlyArray<BranchRowView>;
  /** 核对视图里的条数（各支的每条记录都列出）与已核实条数；旧单为 legacy */
  records: { total: number; verified: number; legacy: boolean } | null;
  ranges: ReadonlyArray<PriceRange>;
};

const NO_RECORD_REASONS: ReadonlyArray<[BranchRowStatus, string]> = [
  ["blocked", "有网站被挡"],
  ["limit", "查询次数用完"],
  ["unavailable", "有的支没接通"],
  ["stopped", "有的支中途停下了"],
];

/** 顶上的一句话（design D3 的表）；数字都由代码写。停下了的树在前面加「调研停下了，没有查完」 */
export function headlineOf(input: HeadlineInput): string {
  if (!input.job) return "还没有调研";
  if (!input.job.open && input.job.stopped) {
    const rest = headlineCore(input);
    return rest === STOPPED_ALL || (input.records?.total ?? 0) === 0 ? `${STOPPED_ALL}` : `调研停下了，没有查完；${rest}`;
  }
  return headlineCore(input);
}

const STOPPED_ALL = "调研停下了，没有查完；可以重新查";

function headlineCore(input: HeadlineInput): string {
  if (!input.job) return "还没有调研";
  const branchRows = input.rows.filter((r) => r.key !== RESEARCH_STEP_IDS.verify);
  if (input.job.open) {
    const done = branchRows.filter((r) => r.status !== "pending").length;
    return `正在查…（已查完 ${done} / ${branchRows.length} 支）`;
  }
  const rec = input.records;
  const total = rec?.total ?? 0;
  if (total === 0) {
    if (branchRows.length > 0 && branchRows.every((r) => r.status === "stopped")) return STOPPED_ALL;
    const award = branchRows.filter((r) => r.key !== RESEARCH_STEP_IDS.clauses);
    const reasons = NO_RECORD_REASONS.filter(([s]) => award.some((r) => r.status === s)).map(([, zh]) => zh);
    return reasons.length ? `没有查到授标记录：${reasons.join("、")}` : "没有查到授标记录";
  }
  if (rec!.legacy) return `${total} 条记录都未核对，不给区间`;
  const head = `${total} 条里 ${rec!.verified} 条已核实`;
  if (input.ranges.length === 0) return `${head}；已核实且口径、币种一致的不足 3 笔，只列事实，不给区间`;
  const best = input.ranges.slice().sort((a, b) => b.count - a.count)[0]!;
  const more = input.ranges.length - 1;
  return `${head}；${rangePhraseZh(best)}${more > 0 ? `；另有 ${more} 组口径或币种不同的区间，列在下面` : ""}；仅供报价参考，报价由人定`;
}

/* ───────────────────────────── 未追线索 ───────────────────────────── */

/** 认识的几类未追线索的中文名；其余一律「其它建议」（design D12） */
export const LEAD_KIND_ZH: Readonly<Record<string, string>> = Object.freeze({
  reverse_winner: "反查中标方",
  supplier_lookup: "查供应商",
  us_federal: "美国联邦授标",
  manufacturer: "查厂家",
  distributor: "查经销商",
  trade_data: "贸易数据",
});

export function leadLabelZh(kind: string): string {
  return LEAD_KIND_ZH[kind] ?? "其它建议";
}
