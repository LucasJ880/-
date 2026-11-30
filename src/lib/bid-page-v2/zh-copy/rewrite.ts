/**
 * BIDPAGE-8 出口改写的纯函数（openspec change bid-page-zh-copy，design D6）
 *
 * 共用模块写好的说明（投标决定的提醒、项目页「下一步」卡、报价引擎的报错、试算的提示）在新页面开关开着时，从出口换成新页面的说法；
 * 读开关的那一层在 server.ts（只给服务端），组件在中文模式下直接调这里。共用模块本身一字不改，开关关着时谁也不调这些函数。
 * 只做确定的字面替换：认不出的原样返回。
 */
import { IMPORT_STATUS_LABELS_ZH, QUOTE_STATUS_LABELS_ZH } from "./labels";

/* ------------------------------- 投标决定：No-Go → 不投 ------------------------------- */

/**
 * 「投标决定是不投（No-Go，2026年11月19日定的）：…」→「投标决定是不投（2026年11月19日定的）：…」；没有日期的「（No-Go）」整个去掉；
 * 别处单独出现的「No-Go」写成「不投」。BIDPAGE-7 起草卡的提醒与 BIDPAGE-8 询价入口、「下一步」卡共用这一条规则。
 */
export function noGoZh(text: string): string {
  return text.replace(/（No-Go，\s*/g, "（").replace(/（No-Go）/g, "").replace(/No-Go/g, "不投");
}

/* ------------------------------- 「问供应商要价」→「起草询价」 ------------------------------- */

/** 新页面上那个按钮叫「起草询价」（BIDPAGE-2）；没带书名号的「问供应商要价」也一并换，免得说法两样 */
export function draftRfqZh(text: string): string {
  return text.split("问供应商要价").join("起草询价");
}

/** 「下一步」卡上一句话：两条改写都过一遍 */
export const nextStepTextZh = (text: string): string => draftRfqZh(noGoZh(text));

/** 「下一步」卡（结论、原因、按钮、提醒、顺带要办的事）整张过一遍；其余字段（规则名、位置、阶段）原样 */
export function nextStepViewZh<
  T extends { headlineZh: string; reasonsZh: string[]; action: { labelZh: string } | null; urgencyZh: string | null; also: Array<{ textZh: string }> },
>(view: T): T {
  return {
    ...view,
    headlineZh: nextStepTextZh(view.headlineZh),
    reasonsZh: view.reasonsZh.map(nextStepTextZh),
    action: view.action ? { ...view.action, labelZh: nextStepTextZh(view.action.labelZh) } : null,
    urgencyZh: view.urgencyZh == null ? null : nextStepTextZh(view.urgencyZh),
    also: view.also.map((a) => ({ ...a, textZh: nextStepTextZh(a.textZh) })),
  };
}

/* ------------------------------- 报价引擎的报错（专业模式页会显示的几句） ------------------------------- */

const statusZh = (s: string) => QUOTE_STATUS_LABELS_ZH[s] ?? s;
const importStatusZh = (s: string) => IMPORT_STATUS_LABELS_ZH[s] ?? s;

/** 按报错的写法逐条对；第一条对上的就用。括号里带的原因（同步失败的原文）照抄 */
const QUOTE_ENGINE_ERROR_ZH: ReadonlyArray<readonly [RegExp, (...m: string[]) => string]> = [
  [/^状态 (\w+) 的报价内容已冻结，请创建修订版本$/, (_, s) => `这份报价已是「${statusZh(s)}」，内容不能再改；要改请先建修订版本`],
  [/^状态 (\w+) 的报价已冻结（含客户报价行\/抬头\/条款），请创建修订版本$/, (_, s) => `这份报价已是「${statusZh(s)}」，给客户的报价单（行、抬头、条款）不能再改；要改请先建修订版本`],
  [/^状态 (\w+) 的报价已冻结，不能导入成本；请先创建修订版本$/, (_, s) => `这份报价已是「${statusZh(s)}」，不能再导入成本；要改请先建修订版本`],
  [/^不允许 (\w+) → (\w+)$/, (_, a, b) => `不能从「${statusZh(a)}」改成「${statusZh(b)}」`],
  [/^Standing Offer 分级\/单位经济存在错误$/, () => "长期供货协议的分级或单位经济有错，请先改正"],
  [/^只有 approved 报价可以 award$/, () => "只有已批准的报价才能标记中标"],
  [/^只有 approved\/awarded 的报价可以成为我方报价（当前 (\w+)）$/, (_, s) => `只有已批准或已中标的报价才能选为我方报价（现在是「${statusZh(s)}」）`],
  [/^award 已回滚：我方报价同步失败（([\s\S]*)）$/, (_, why) => `标记中标没有生效：我方报价同步失败（${why}）`],
  [/^状态 (\w+) 的导入不可编辑$/, (_, s) => `这次导入已是「${importStatusZh(s)}」，不能再改`],
  [/^状态 (\w+) 不能确认（需 REVIEW_REQUIRED）$/, (_, s) => `这次导入已是「${importStatusZh(s)}」，只有待审核的导入才能确认`],
  [/^状态 (\w+) 不能应用（需先确认）$/, (_, s) => `这次导入已是「${importStatusZh(s)}」，要先确认才能写入成本`],
  [/^同一文件已导入（(\w+)）；如需再次导入请显式选择「重新导入为新版本」$/, (_, s) => `这个文件已经导入过（${importStatusZh(s)}）；要再导一次请点「重新导入为新版本」`],
  [/^PDF 渲染失败（客户文档不回落 HTML）：([\s\S]*)$/, (_, why) => `PDF 没能生成（给客户的文件不改用网页版）：${why}`],
];

/** 报价引擎报错的中文写法：认得的那几句换成中文，其余（本来就是中文的、只给程序看的参数错误）原样 */
export function quoteEngineErrorZh(message: string): string {
  for (const [re, to] of QUOTE_ENGINE_ERROR_ZH) {
    const m = re.exec(message);
    if (m) return to(...m);
  }
  return message;
}

/* ------------------------------- 试算的提示（computeQuote 给的，计算模块不改） ------------------------------- */

const CALC_MESSAGE_ZH: Readonly<Record<string, string>> = {
  "Margin ≥ 100%": "目标毛利率不能达到或超过 100%",
  "当前报价没有显式 contingency": "当前报价没有单列预备金",
  "Standing Offer 单位经济输入缺失": "长期供货协议的单位经济没填全",
};

/** 计算模块写的「缺 rate」（被替换掉的那一边；名字以 _EN 结尾的常量守卫不扫） */
const MISSING_RATE_EN = "缺 rate";

/** 试算错误、提醒、「待填」原因的中文写法：认得的几句换；句子里的「缺 rate」写成「缺百分比」；其余原样 */
export const calcMessageZh = (message: string): string => CALC_MESSAGE_ZH[message] ?? message.split(MISSING_RATE_EN).join("缺百分比");

/* ------------------------------- 情景对比的默认情景名（quote-engine/contract.ts 的 DEFAULT_SCENARIOS） ------------------------------- */

/** 键：默认情景名原文（报价里可以自定义情景，名字是人写的，认不出就原样） */
const SCENARIO_LABEL_ZH: Readonly<Record<string, string>> = {
  "Aggressive（进攻）": "进攻",
  "Recommended（推荐）": "推荐",
  "Target（目标）": "目标",
};

/** 情景名的中文写法：默认的三个换成中文；自定义的原样 */
export const scenarioLabelZh = (label: string): string => SCENARIO_LABEL_ZH[label] ?? label;

/* ------------------------------- 成本导入的说明（抽取时写进导入记录的，按原样存着） ------------------------------- */

/** 键：抽取时写的原文片段；值：中文。几段互不重叠，替换先后不影响结果 */
const IMPORT_NOTE_ZH: Readonly<Record<string, string>> = {
  "RECONCILIATION_MISMATCH：": "对账不符：",
  "Sheet「": "工作表「",
  "PDF 的 Total": "PDF 的合计",
  "（扫描件需 OCR，本版本不支持）": "（扫描件要先做文字识别，这一版不支持）",
  "全部行标 AMBIGUOUS_AMOUNT_COLUMN，需人工填写金额": "这些行都标成「金额列不明」，要人工填写金额",
};

/** 导入记录里的说明在中文模式下显示时的写法（存储不改） */
export function importNoteZh(note: string): string {
  return Object.entries(IMPORT_NOTE_ZH).reduce((t, [from, to]) => t.split(from).join(to), note);
}

/* ------------------------------- 项目预算版本的备注（标记中标时写的，按原样存着） ------------------------------- */

/** 「Quote Q-2026-0001-AB12 v2 award」→「报价 Q-2026-0001-AB12 v2 中标」；认不出的原样（存储不改） */
export function budgetNoteZh(note: string): string {
  const m = /^Quote (\S+) v(\d+) award$/.exec(note);
  return m ? `报价 ${m[1]} v${m[2]} 中标` : note;
}

/* ------------------------------- 我方报价的说明 ------------------------------- */

/** 我方报价接口写的「Approved Quote」（被替换掉的那一边） */
const APPROVED_QUOTE_EN = "Approved Quote";

/** 我方报价接口给的说明里「Approved Quote V2」→「已批准的报价 V2」（附录 A） */
export const approvedQuoteZh = (text: string): string => text.split(APPROVED_QUOTE_EN).join("已批准的报价");
