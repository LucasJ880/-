/**
 * FIX-26（FIX-25 安全审查 S1）：审计日志详情里的成本、毛利、落地价类的值只给有财务查看权的人（纯模块，不读库）。
 *
 * 键名判定 = 写死的清单 + 兜底规则（键名不分大小写含 cost / margin / markup / profit / landed；或按驼峰 / 下划线拆词后有一个词是
 * gm / gp / expense / spend 一类缩写）。递归扫对象与数组，
 * 命中的键整值置 null（含它下面的整棵子树），返回被置空的键路径（如 beforeData.sourceCost、afterData.lines[0].costPrice）；
 * 本来就是 null / 没有值的不算。不改输入。
 * 不藏：卖价类（sellingPrice、sourceSellingPrice、ourBidPrice、total；我方报价对项目读者可见，FIX-25 D6）；
 * 供应商原价 unitPrice / totalPrice 跟 FIX-26b（现在维持可见）。
 * 守卫测试 src/lib/audit/__tests__/audit-detail-redaction.test.ts 扫全仓审计写入，像钱的键都要分到「藏」或写明理由的「可见」。
 * 只认键名：不处理自由文本、JSON 字符串值、整条是字符串的 afterData，也不认不含这些词的键名（如 cogs、purchasePrice、中文键）——
 * 这些靠守卫测试逼着写的人在写入处决定。
 * Muse 账本行（targetType muse_bridge_request 的 compare / price_scenario）的回复正文与附件里有所选供应商落地价，
 * 是拼在句子里的，按键名藏不住：回复确实带落地价时（附件里有落地价 / 情景键），对没有财务查看权的人整段替换回复正文与附件、
 * 用户原话也换成「（已隐藏）」（与脱敏「命中即整段替换、不做局部遮盖」同一思路）；报错回复（没有附件）原样。
 * 裁剪只对「带项目的行」与「目标类型在项目财务名单里的行」生效（AUDIT_FINANCE_TARGET_TYPES）：本 change 只管项目报价的成本，
 * 不带项目、又不在名单里的设置类审计（销售报价折扣设置的 costRates、营销经济模型的 productMarginsJson 等）对组织管理员保持原样。
 */
import { financeHiddenHintZh, UNCONFIRMED_HINT_ZH, type FinanceHintReason } from "@/lib/project-finance/view-hint";

/** 2026-11-23 全仓扫 logAudit / writeAuditLog 调用与它们可能带进去的对象得到的清单（兜底规则之外再写一遍，读的人一眼看到） */
export const AUDIT_FINANCE_HIDDEN_KEYS: readonly string[] = [
  "sourceCost", "sourceMargin", "estimatedCost", "grossProfit", "grossMarginPct", "markupPct", "pricingRate",
  "calculatedCost", "calculatedMargin", "unitCost", "internalCost", "profitMargin", "costPrice", "costLines",
  "breakdown", "scenarios", "ourCostCad", "ourCostSource", "targetMarginPct", "marginPct",
  "landedCad", "landedCadTotal", "landedCadUnit", "landedCost", "expectedRemainingCostCad",
];

/** 兜底：以后新加的 xxxCost 一类键不登记也藏住（键名碰巧含这些词的非金额值也会被藏，无害） */
export const AUDIT_FINANCE_KEY_PATTERN = /cost|margin|markup|profit|landed/i;
/** 兜底（按词）：毛利 / 毛利额的缩写与费用、花费类词——按驼峰 / 下划线拆词后整词相同才算（不误伤 gmail 一类） */
export const AUDIT_FINANCE_KEY_WORDS: readonly string[] = ["gm", "gp", "expense", "expenses", "spend", "spends", "spent", "spending"];

const HIDDEN = new Set(AUDIT_FINANCE_HIDDEN_KEYS);
const WORDS = new Set(AUDIT_FINANCE_KEY_WORDS);

/** 驼峰 / 下划线 / 连字符拆词（小写） */
export function auditKeyWords(key: string): string[] {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_\-]/g, " ").toLowerCase().split(/\s+/).filter(Boolean);
}

/** 按词兜底不管 id / 时间戳（expenseId、expenseOccurredAt 是编号与时间，不是金额） */
const ID_OR_TIME_WORDS = new Set(["id", "ids", "at"]);

export function isAuditFinanceKey(key: string): boolean {
  if (HIDDEN.has(key) || AUDIT_FINANCE_KEY_PATTERN.test(key)) return true;
  const w = auditKeyWords(key);
  return !ID_OR_TIME_WORDS.has(w[w.length - 1] ?? "") && w.some((x) => WORDS.has(x));
}

export function redactAuditFinance(value: unknown, rootPath: string): { value: unknown; paths: string[] } {
  const paths: string[] = [];
  const walk = (v: unknown, path: string): unknown => {
    if (Array.isArray(v)) return v.map((item, i) => walk(item, `${path}[${i}]`));
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        if (isAuditFinanceKey(k)) {
          out[k] = null;
          if (child !== null && child !== undefined) paths.push(`${path}.${k}`);
        } else {
          out[k] = walk(child, `${path}.${k}`);
        }
      }
      return out;
    }
    return v;
  };
  return { value: walk(value, rootPath), paths };
}

/**
 * 项目财务名单：不带项目的审计行，只有目标类型在这里时才按财务查看权裁剪（带项目的行一律按该项目判）。
 * 报价 / 报价引擎（src/lib/quote-engine/service.ts 的 QUOTE_AUDIT_TARGET；逐行报价、只报总价、客户报价单、投标价同用它）、
 * 报价引擎成本导入（src/lib/quote-engine/import/import-service.ts 的 IMPORT_AUDIT_TARGET）、项目财务（预算版本 / 剩余成本预测）、
 * Muse 账本行。写死在这里（本模块是纯模块，不导入那几个服务）；与源码里的常量一字不差由 audit-detail-redaction.test.ts 按源码文本核对。
 */
export const AUDIT_FINANCE_TARGET_TYPES: readonly string[] = ["project_quote", "quote_cost_import", "project_budget_version", "muse_bridge_request"];

/** 这条审计在不在本 change 的裁剪范围里：带项目，或目标类型在项目财务名单里 */
export function auditRowInFinanceScope(row: { projectId: string | null; targetType: string }): boolean {
  return !!row.projectId || AUDIT_FINANCE_TARGET_TYPES.includes(row.targetType);
}

/** Muse 账本行：回复里带所选供应商落地价的意图（src/lib/muse-bridge/router.ts 的 ledger()；只有这两个意图的回复带落地价） */
export const MUSE_LEDGER_TARGET_TYPE = "muse_bridge_request";
export const MUSE_LEDGER_LANDED_ACTIONS: readonly string[] = ["muse:compare", "muse:price_scenario"];
/** 回复附件（afterData.data）里出现这些键（值不为空）才算这条回复带落地价：compare 的 matrix.rows[].landedCad，price_scenario 的情景、落地价与保本价 */
export const MUSE_LEDGER_LANDED_DATA_KEYS: readonly string[] = ["landedCad", "landedCostCad", "scenarios", "breakEvenPriceCad"];
/** 替换后的回复正文 */
export const MUSE_LEDGER_HIDDEN_MESSAGE_ZH = "这条回复里有所选供应商的落地价，已隐藏。";
/** 替换后的用户原话（原话里可能带落地价，如「按 12,346 的落地价算」） */
export const MUSE_LEDGER_HIDDEN_UTTERANCE_ZH = "（已隐藏）";

const asRecord = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** 回复附件里有没有落地价 / 情景键（报错回复与「还没有报价」一类的回复没有附件 → 没有） */
export function museLedgerCarriesLanded(afterData: unknown): boolean {
  const keys = new Set(MUSE_LEDGER_LANDED_DATA_KEYS);
  const walk = (v: unknown): boolean => {
    if (Array.isArray(v)) return v.some(walk);
    const o = asRecord(v);
    if (!o) return false;
    return Object.entries(o).some(([k, child]) => (keys.has(k) && child !== null && child !== undefined) || walk(child));
  };
  return walk(asRecord(afterData)?.data);
}

/**
 * Muse 账本行：回复确实带落地价时，没有财务查看权的人看到的回复正文与附件整段替换、用户原话换成「（已隐藏）」
 * （其余键照常再按键名裁剪）。别的意图、不是账本行、回复不带落地价：原样。
 */
export function redactMuseLedger(input: { targetType: string; action: string; beforeData: unknown; afterData: unknown }): {
  beforeData: unknown;
  afterData: unknown;
  beforePaths: string[];
  afterPaths: string[];
} {
  const untouched = { beforeData: input.beforeData, afterData: input.afterData, beforePaths: [], afterPaths: [] };
  const a = asRecord(input.afterData);
  if (input.targetType !== MUSE_LEDGER_TARGET_TYPE || !MUSE_LEDGER_LANDED_ACTIONS.includes(input.action) || !a || !museLedgerCarriesLanded(a)) {
    return untouched;
  }
  const after: Record<string, unknown> = { ...a };
  const afterPaths: string[] = [];
  if (typeof a.message === "string" && a.message) {
    after.message = MUSE_LEDGER_HIDDEN_MESSAGE_ZH;
    afterPaths.push("afterData.message");
  }
  if ("data" in a && a.data !== null && a.data !== undefined) {
    after.data = null;
    afterPaths.push("afterData.data");
  }
  const b = asRecord(input.beforeData);
  let before: unknown = input.beforeData;
  const beforePaths: string[] = [];
  if (b && typeof b.utterance === "string" && b.utterance) {
    before = { ...b, utterance: MUSE_LEDGER_HIDDEN_UTTERANCE_ZH };
    beforePaths.push("beforeData.utterance");
  }
  return { beforeData: before, afterData: after, beforePaths, afterPaths };
}

/** 审计日志页：详情被裁剪时写的那句（默认：记录带项目、项目有真人负责人） */
export const AUDIT_COST_HIDDEN_HINT_ZH = financeHiddenHintZh("这条记录里的成本和毛利");
/** 不带项目的组织级记录：只有平台超级管理员与持组织范围财务键的人能看，没有「项目负责人」可找 */
export const AUDIT_COST_HIDDEN_ORG_HINT_ZH = "这条记录里的成本和毛利只给有全企业「查看项目结算」权限的人看。";

/** 按原因换句：授权查询出错 → 暂时无法确认；不带项目 → 不写「请找项目负责人」；项目没有真人负责人 → 找组织管理员 */
export function auditCostHiddenHintZh(input: { hasProject: boolean; reason?: FinanceHintReason }): string {
  if (input.reason === "unconfirmed") return UNCONFIRMED_HINT_ZH;
  if (!input.hasProject) return AUDIT_COST_HIDDEN_ORG_HINT_ZH;
  return financeHiddenHintZh("这条记录里的成本和毛利", input.reason ?? "no_access");
}
