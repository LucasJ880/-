/**
 * BIDPAGE-8 模板行的中文说明（openspec change bid-page-zh-copy，design D4；术语按任务书附录 A）
 *
 * 键是 `src/lib/quote-engine/templates.ts` 三个模板函数里成本行的原说明，值是中文说明。只在新页面新建专业模式报价时用
 * （`createEngineQuote` 的 `templateZh`）；改版前的新建、已存在报价里的说明不变。本来就是中文的资金使用、销售提成两行不在表里，原样保留；
 * 「管理费用」改成与附录 A 一致的「管理费」。纯常量，前后端都能引。
 */

export const TEMPLATE_DESCRIPTION_ZH: Readonly<Record<string, string>> = {
  "Product（供应商货值）": "货品（供应商货值）",
  "China domestic freight": "国内运费",
  "Ocean freight": "海运费",
  "Customs brokerage": "报关费",
  "Duty（% of procurement；可按 SUBCAT 分品类）": "关税（材料与货品成本的百分比；可按标记组分品类）",
  "Canada inland freight": "加拿大境内运费",
  "Canada inland freight（DAP 工地，卸货除外）": "加拿大境内运费（DAP 工地，卸货除外）",
  Packaging: "包装",
  Removal: "拆旧",
  Installation: "安装",
  Caulking: "打胶",
  "Painting repair": "补漆",
  Measurement: "测量",
  Foreman: "工长",
  Overtime: "加班",
  Lift: "升降车",
  "Fence / Protection": "围挡与成品保护",
  "Garbage bin": "垃圾箱",
  "Parking / Delivery": "停车与送货",
  Permit: "许可",
  "Engineer / Shop drawing": "深化图",
  "Shop drawings / 提交物": "深化图与提交物",
  "Testing / Inspection / ESA": "检测与验收（含电气安全检验）",
  "Project Manager": "项目管理",
  Insurance: "保险",
  Bond: "保函",
  Travel: "差旅",
  "Warranty / After-sales reserve": "售后预留",
  "Cash allowance（(直接成本+关税) × 1%）": "现金备用金（(直接成本+关税) × 1%）",
  "Contingency（% of direct cost）": "预备金（直接成本的百分比）",
  "Financing（% of revenue）": "资金使用（售价的百分比）",
  "Admin（% of revenue）": "管理费（售价的百分比）",
  "管理费用（自含 3%：100 → 103.09）": "管理费（自含 3%：100 → 103.09）",
};

/** 模板行说明的中文：表里有的换，没有的（本来就是中文的）原样 */
export const templateDescriptionZh = (description: string): string => TEMPLATE_DESCRIPTION_ZH[description] ?? description;
