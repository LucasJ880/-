/**
 * BIDPAGE-8 中文标签表（openspec change bid-page-zh-copy，design D3；术语按任务书附录 A）
 *
 * 只给中文模式（新页面开关开着时的专业模式页、新页面）用；`src/lib/quote-engine/contract.ts` 的原标签表一字不改，
 * 改版前的页面、工作台与旧接口照旧用原表。纯常量，前后端都能引。
 */
import type { CalculationType, CostCategory, PricingMethod, QuoteStatus, QuoteType } from "@/lib/quote-engine/contract";

export const CALCULATION_TYPE_LABELS_ZH: Readonly<Record<string, string>> = {
  FIXED: "固定金额",
  PER_UNIT: "按数量",
  PER_HOUR: "按小时",
  PER_DAY: "按天",
  PER_MONTH: "按月",
  PER_TRIP: "按次",
  PER_CONTAINER: "按柜",
  PERCENT_OF_COST: "成本的百分比（选基数）",
  PERCENT_OF_REVENUE: "售价的百分比",
  PERCENT_OF_CAPITAL: "资本占用的百分比",
  PCT_ANNUALIZED_ON_COST: "资金使用（年化百分比 × 月数）",
  PCT_SELF_INCLUSIVE_ON_COST: "管理费（自含百分比）",
  PCT_ON_COST_SUBTOTAL: "成本小计的百分比（现金备用金）",
  PCT_OF_GROSS_PROFIT: "销售提成（毛利的百分比）",
  TIER_BASED: "分级（长期供货协议）",
  CUSTOM_FORMULA: "自定义公式（停用）",
} satisfies Record<CalculationType, string>;

export const PRICING_METHOD_LABELS_ZH: Readonly<Record<string, string>> = {
  MARKUP_ON_COST: "成本加成率（按成本）",
  MARGIN_ON_REVENUE: "目标毛利率（按售价）",
} satisfies Record<PricingMethod, string>;

/** 成本类别（附录 A：Procurement → 货品，Labour → 人工 …）。键用 string 取值方便组件按行查；`satisfies` 保证每个类别都有 */
export const COST_CATEGORY_LABELS_ZH: Readonly<Record<string, string>> = {
  MATERIAL: "材料",
  PROCUREMENT: "货品",
  LOGISTICS: "物流",
  FREIGHT: "运费",
  CUSTOMS: "报关",
  DUTY: "关税",
  LABOUR: "人工",
  EQUIPMENT: "设备",
  SITE_GENERAL: "现场杂项",
  ENGINEERING: "深化图",
  PERMIT: "许可",
  COMPLIANCE: "检测与验收",
  PROJECT_MANAGEMENT: "项目管理",
  INSURANCE: "保险",
  BOND: "保函",
  FINANCING: "资金使用",
  WAREHOUSING: "仓储",
  ADMIN: "管理费",
  COMMISSION: "销售提成",
  CONTINGENCY: "预备金",
  PROFIT: "利润",
  OTHER: "其他",
} satisfies Record<CostCategory, string>;

/** 报价状态（附录 A：draft / review / approved / superseded / awarded / cancelled） */
export const QUOTE_STATUS_LABELS_ZH: Readonly<Record<string, string>> = {
  draft: "草稿",
  review: "待批准",
  approved: "已批准",
  superseded: "已被新版替代",
  awarded: "已中标",
  cancelled: "已作废",
} satisfies Record<QuoteStatus, string>;

/** 报价的业务类型（附录 A：Project Supply & Install → 供货加安装 …） */
export const QUOTE_TYPE_LABELS_ZH: Readonly<Record<string, string>> = {
  PROJECT_SUPPLY_INSTALL: "供货加安装",
  STANDING_OFFER: "长期供货协议",
  SUPPLY_ONLY: "只供货",
  INSTALL_ONLY: "只安装",
  SERVICE: "服务",
  CUSTOM: "自定义",
} satisfies Record<QuoteType, string>;

/** 模板里成本行的分节名（存储里是英文，只在中文模式下换着显示；认不出的原样显示） */
export const SUBCATEGORY_LABELS_ZH: Readonly<Record<string, string>> = {
  Procurement: "货品",
  Logistics: "物流",
  Labour: "人工",
  "Equipment / Site": "设备与现场",
  "Engineering & Compliance": "深化图、许可与检测",
  "Project Overhead": "项目管理",
  Commercial: "商务费用",
};

/** 分节名的中文：认得的换成中文，认不出的（人自己填的）原样 */
export const subcategoryZh = (s: string | null | undefined): string | null => (s ? (SUBCATEGORY_LABELS_ZH[s] ?? s) : null);

/** 计算基数（百分比行的基数选择） */
export const CALC_BASE_LABELS_ZH: Readonly<Record<string, string>> = {
  DIRECT_COST: "直接成本",
  PROCUREMENT: "材料与货品",
  LANDED: "到手成本",
  CAPITAL: "资本占用",
  REVENUE: "售价",
};

/** 成本导入的状态（中文模式下列表、详情与报错改写都用；APPLIED 写「已写入」，与按钮「确认并写入」一致） */
export const IMPORT_STATUS_LABELS_ZH: Readonly<Record<string, string>> = {
  UPLOADED: "已上传",
  EXTRACTING: "抽取中",
  REVIEW_REQUIRED: "待审核",
  CONFIRMED: "已确认",
  APPLIED: "已写入",
  FAILED: "失败",
  CANCELLED: "已取消",
};

/** 高 / 中 / 低（情景的风险、毛利风险、关税建议的置信度都用这三档） */
export const LEVEL_LABELS_ZH: Readonly<Record<string, string>> = { LOW: "低", MEDIUM: "中", HIGH: "高" };

/** 币种写法「人民币（CNY）」（附录 A；BIDPAGE-3 的同一张表）。专业模式组件只从 zh-copy 引中文模式要用的东西，所以在这里转一次 */
export { currencyLabelZh } from "../quote-line/contract";
