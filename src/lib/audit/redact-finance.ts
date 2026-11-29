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
 * 是拼在句子里的，按键名藏不住：对没有财务查看权的人整段替换（与脱敏「命中即整段替换、不做局部遮盖」同一思路）。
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

/** Muse 账本行：回复里带所选供应商落地价的意图（src/lib/muse-bridge/router.ts 的 ledger()；只有这两个意图的回复带落地价） */
export const MUSE_LEDGER_TARGET_TYPE = "muse_bridge_request";
export const MUSE_LEDGER_LANDED_ACTIONS: readonly string[] = ["muse:compare", "muse:price_scenario"];
/** 替换后的回复正文 */
export const MUSE_LEDGER_HIDDEN_MESSAGE_ZH = "这条回复里有所选供应商的落地价，已隐藏。";

/** Muse 账本行：没有财务查看权的人看到的回复正文与附件整段替换（其余键照常再按键名裁剪） */
export function redactMuseLedger(input: { targetType: string; action: string; afterData: unknown }): { value: unknown; paths: string[] } {
  const a = input.afterData;
  if (input.targetType !== MUSE_LEDGER_TARGET_TYPE || !MUSE_LEDGER_LANDED_ACTIONS.includes(input.action) || !a || typeof a !== "object" || Array.isArray(a)) {
    return { value: a, paths: [] };
  }
  const obj = a as Record<string, unknown>;
  const out: Record<string, unknown> = { ...obj };
  const paths: string[] = [];
  if (typeof obj.message === "string" && obj.message) {
    out.message = MUSE_LEDGER_HIDDEN_MESSAGE_ZH;
    paths.push("afterData.message");
  }
  if ("data" in obj && obj.data !== null && obj.data !== undefined) {
    out.data = null;
    paths.push("afterData.data");
  }
  return { value: out, paths };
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
