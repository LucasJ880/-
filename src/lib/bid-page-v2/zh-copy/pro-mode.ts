/**
 * BIDPAGE-8 专业模式报价页五块的中文文案（openspec change bid-page-zh-copy，design D2；术语按任务书附录 A）
 *
 * 组件里写成 `{zh ? PRO_ZH.xxx : "原文"}`：原文留在原处一字不改，中文集中在这里（守卫测试扫这里的全部文字）。
 * 给客户的报价单预览里客户看的部分（行表头、可选 / 暂列标记、小计、税名、合计）不在这里：照旧英文。纯常量，前后端都能引。
 */

/** 报价测算（pricing-control-center.tsx） */
export const PCC_ZH = {
  customerPreviewTitle: "给客户的报价单预览（只含公开字段；没有成本、销售提成、利润）",
  drift: "保存的结果与现在的试算对不上（计算规则版本或数字变了）——保存一次就会刷新",
  awardWithBudget: "标记中标并建项目预算",
  awardWithoutBudget: "只标记中标（不建预算）",
  cancel: "作废",
  cancelConfirm: "作废这份报价？",
  toCustomerPreview: "给客户的报价单预览",
  statusChanged: (statusZh: string) => `状态已改为「${statusZh}」`,
  awardConfirmWithBudget: "标记中标并建立项目预算版本？（两件事一起生效：预算建不了就不标记中标）",
  awardConfirmWithoutBudget: "不建项目预算，直接标记中标？（会记进操作记录）",
  awardDoneWithBudget: "已标记中标，项目预算已建好（见下方「中标与项目预算」）",
  awardDoneWithoutBudget: "已标记中标（没建预算）",
  awardFailed: (error: string) => `${error}——报价仍是「已批准」`,
  failed: "失败",
  adviceFailed: "建议没拿到",
  kpi: {
    totalBid: "税前报价",
    estimatedCost: "成本合计",
    grossProfit: "利润",
    grossMargin: "毛利率",
    markup: "加成率",
    cashRequired: "资金占用",
    financingCost: "资金使用",
    contingency: "预备金",
    quoteVersion: "报价版本",
    costPerPiece: "每件到手成本",
    costPerBox: "每箱到手成本",
    sellPerPiece: "每件售价",
    sellPerBox: "每箱售价",
    containersL1: "柜数（第一级）",
  },
  lineRef: (tail: string) => `行 ${tail}：`,
  pricingTitle: "定价（必须选定定价方式）",
  pricingMethod: "定价方式",
  targetMarginPct: "目标毛利率（按售价）%",
  markupPct: "成本加成率（按成本）%",
  revenueNote: (pctText: string) => `按售价计的行合计 ${pctText}（只算计算方式为「售价的百分比」的行；这类行使 税前报价 = 成本 ÷ (1 − Σ%)，不是 × (1 + Σ%)）`,
  marginAdvice: (pct: number) => `AI 建议毛利率：${pct}%（仅供参考，采用才生效）`,
  costBuilderTitle: "成本明细（内部看，不给客户）",
  fxHeader: "汇率",
  calcTypeHeader: "计算方式",
  subcatTagTitle: (groupZh: string | null) => `标记组（按组汇总基数，如分品类算关税）${groupZh ? `：${groupZh}` : ""}`,
  subcatOption: "标记组…",
  dutyAdvice: (ratePct: number, hs: string | null, confidenceZh: string) => `AI 关税建议：${ratePct}%${hs ? `（HS ≈ ${hs}）` : ""} · 把握程度：${confidenceZh}（仅供参考，采用才生效）`,
  soTitle: "长期供货协议 · 单位经济",
  moq: "起订量",
  customsPerContainer: "报关/柜",
  otherPerContainer: "其他/柜",
  fxToQuote: "汇率（→报价币种）",
  containersMathProcurement: "柜数（数学→采购）",
  unitEconomics: {
    piecesPerContainer: "每柜件数",
    supplierPerContainer: "每柜货值",
    freight: "运费",
    customs: "报关",
    duty: "关税",
    warehouse: "仓储",
    otherInventory: "其他与库存持有",
    landedPerContainer: "= 每柜到手成本",
    landedPerBox: "每箱到手成本",
    landedPerPiece: "每件到手成本",
  },
  tiersTitle: "数量分级",
  tierMin: "最少",
  tierMax: "最多",
  tierMarkup: "成本加成率",
  tierMargin: "目标毛利率",
  breakdownTitle: "成本构成",
  scenarioTitle: "情景对比",
  scenarioPrice: "税前报价",
  scenarioProfit: "利润",
  scenarioMarkup: "加成率",
  scenarioMargin: (rate: number) => `毛利率 ${rate}%`,
  scenarioMarkupRate: (rate: number) => `加成率 ${rate}%`,
  runAnalysis: "运行分析（仅供参考）",
  marginRisk: (levelZh: string) => `毛利风险：${levelZh} · 仅供参考，不会修改报价；最终价格由人工确认。`,
  revise: "另起新版",
  revisePrompt: "另起新版的原因（必填，会记进操作记录）",
  reviseFailed: "另起新版没成功",
  revisedTag: "（新版）",
  validationFailed: "有一项填得不对（如必填项为空），请检查后再保存",
  saveFailed: "保存失败",
} as const;

/** 导入成本（cost-import-panel.tsx） */
export const IMPORT_ZH = {
  title: "导入成本 · 来源文件（供应商报价、成本表）",
  flow: "上传 → 抽取 → 审核 → 确认 → 成本行（不会自动写入）",
  currencyOption: (label: string) => `${label} · 明确选定`,
  saveReview: "保存审核结果",
  reviewSaved: "审核结果已保存",
  alreadyImported: "这个文件已经导入过",
  uploadFailed: "上传失败",
  failed: "失败",
  currencyRequired: (n: number, ccy: string) => `要确认币种：${n} 行没认出币种（不会按报价币种 ${ccy} 兜底）。请选供应商的币种：`,
  reconMismatch: "对账不符：抽取合计与工作簿参考总计对不上，请逐行核对金额（系统不会自动改动金额）",
  reconOk: "对账：抽取合计与工作簿参考总计一致（容差内）",
  reconNone: "对账：工作簿里没有参考总计（没找到合计行或末尾的校验行）",
  ambiguousAmount: (n: number) => `金额列不明：${n} 行确定不了金额列（单价、总价或多个数值列），请在「单价 / 金额」栏人工填写后再确认。`,
  profitNotice: (n: number) => `这个文件有 ${n} 行识别为利润（默认没勾选）。利润一般在定价（目标毛利率）里设置，而不是当作项目成本；确实要当成本，请人工重新勾选。系统不会把百分比自动变成定价规则——按什么计由你决定。`,
  suggestedCategory: "建议类别",
  issueRow: (tail: string, message: string) => `行 ${tail} ${message}`,
  cancelConfirm: "取消这次导入？（已写入成本的导入不能取消）",
} as const;

/** 导入行的提示（与 cost-import-panel.tsx 原表同键；只改了带英文的那一句） */
export const IMPORT_WARN_ZH: Readonly<Record<string, string>> = {
  MISSING_AMOUNT: "缺金额",
  MISSING_CURRENCY: "缺币种",
  AMBIGUOUS_CATEGORY: "类别不明",
  LOW_CONFIDENCE: "低置信度",
  NEGATIVE_AMOUNT: "负数",
  UNPARSED_NUMBER: "数字未解析",
  QTY_PRICE_MISMATCH: "数量×单价≠金额",
  AMBIGUOUS_AMOUNT_COLUMN: "金额列不明（请填金额）",
  PROFIT_PRICING_RULE_RECOMMENDED: "利润行：建议在定价里设置",
};

/** 「由内部成本生成草稿」接口带回的说明（中文模式下服务端写这句） */
export const DRAFT_NOTE_ZH = "建议行仅供参考：确认后才成为正式的客户报价行（销售提成、利润、供应商成本已按比例摊进各行，不单独列出）";

/** 给客户的报价单（customer-quote-builder.tsx）：编辑区写中文；预览合计那一行（客户看的）照旧英文 */
export const BUILDER_ZH = {
  title: "给客户的报价单（这里是公开给客户的行，不是内部成本）",
  frozen: "报价已冻结（已批准、已被新版替代、已中标或已作废）：给客户的行、抬头、条款不能改，要改请另起新版；PDF 照常可以生成。",
  headerSummary: "报价单抬头（客户、项目、编号）",
  termsSummary: "条款（自由填写，可以套用组织模板）",
  exclusions: "不包含的内容（每行一条）",
  assumptions: "前提假设（每行一条）",
  linesTitle: "给客户的行（分组、可选、暂列、计税）",
  pdfQuoteVersion: (v: number | undefined) => `报价 V${v ?? ""}`,
  pdfTitle: (n: number) => `给客户的报价单 PDF 第 ${n} 份`,
  saveFailed: "保存失败",
  pdfFailed: "生成失败",
  save: "保存给客户的报价单",
  saved: "给客户的报价单已保存",
  pdfConfirm: "生成给客户的报价单 PDF？（服务端会先检查有没有内部字段，有就不生成；旧的 PDF 保留）",
  generatePdf: "生成给客户的报价单 PDF",
  fillDefaults: "填入项目默认值（客户公司、项目名称、招标编号）",
  validationFailed: "有一项填得不对（如「项目」不能为空），请检查后再保存",
  th: { section: "分组", item: "项目", description: "说明", qty: "数量", unit: "单位", unitPrice: "单价", amount: "金额", optional: "可选", allowance: "暂列", taxable: "计税" },
} as const;

/** 报价单抬头字段（键与 HEADER_FIELDS 相同） */
export const BUILDER_HEADER_ZH: Readonly<Record<string, string>> = {
  clientCompany: "客户公司",
  clientName: "客户姓名或部门",
  clientAddress: "客户地址",
  contactName: "联系人",
  contactEmail: "联系人邮箱",
  contactPhone: "联系人电话",
  projectName: "项目名称",
  projectNumber: "项目编号",
  tenderNumber: "招标编号",
  preparedBy: "编制人",
  quoteDate: "报价日期",
  validUntil: "有效期至",
};

/** 条款字段 */
export const BUILDER_TERMS_ZH: Readonly<Record<string, string>> = {
  paymentTerms: "付款条件",
  delivery: "交货方式",
  leadTime: "交货周期",
  warranty: "质保",
  validity: "报价有效期",
  notes: "备注",
};

/** 添加行的三个分组按钮（分组名本身是给客户看的英文，照旧写进行里） */
export const BUILDER_SECTION_ZH: Readonly<Record<string, string>> = {
  "Section A — Base Work": "基本项",
  "Section B — Optional": "可选项",
  "Section C — Allowances": "暂列金额",
};

/** 我方报价（tender-our-bid.tsx 的 TenderBidPanel；附录 A：Tender Integration 删去，并入「我方报价」） */
export const BID_PANEL_ZH = {
  selectConfirm: "把这份报价选为我方报价？会记进操作记录，并同步到项目的「我方报价」。",
  failed: "失败",
  title: "我方报价",
  isOurBid: "这份就是我方报价",
  select: "选为我方报价",
  needApprove: "要有批准权限才能选",
  onlyApproved: "只有已批准或已中标的报价才能选为我方报价",
  currentAuthoritative: (version: number, ref: string, followed: boolean) => `当前：已批准的报价 V${version}（${ref}）${followed ? "，已自动跟随新版" : ""}`,
  current: (reason: string) => `当前：${reason}`,
} as const;

/** 中标与建项目预算（award-project-panel.tsx） */
export const AWARD_ZH = {
  title: "中标与项目预算",
  financialPerformance: "查看项目财务表现 →",
  disabled: "财务控制没有打开：报价已中标，但项目预算与「预算对比实际」暂时不能用。",
  noVersions: "还没有预算版本（标记中标时选了「不建预算」）。可以在财务控制卡里手动新建。",
  freezeBaseline: "冻结中标基线（原始预算）",
  footer: (quoteTail: string, versions: string) => `预算行的来源记有这份报价（…${quoteTail}），可以追溯${versions ? `；来自报价的版本：${versions}` : ""}`,
  failed: "操作没成功",
} as const;
