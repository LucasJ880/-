/**
 * FIX-26：旧报价单（`ProjectQuote` 里所属组织为空的行）的财务查看裁剪、详情白名单、是否报价引擎的报价与固定句子。
 * 纯模块：不 import next/server 与数据库，客户端组件（编辑器、报价管理区块）也 import 这里的句子。
 *
 * 判定（谁能看、谁能编辑）不在这里：服务端由 legacy-access.ts 按 CHAIN-2e 的 resolveFinanceViewSafe +
 * resolveQuoteCapabilities 算出 LegacyQuoteCaps，再交给这里的纯函数裁剪。
 * - 能看（canViewInternal）= 平台超级管理员、持组织范围 project.finance.manage / project.finance.read 的人、项目负责人
 * - 能编辑（canEdit）= 能看 且（平台超级管理员、持组织范围 project.finance.manage 的人或项目负责人——不含只持 read 的人；
 *   或项目角色带成本写权限）
 * 有财务查看权时这里的函数对输入逐字段原样返回（测试用 JSON.stringify 比）。
 */
import { financeHiddenHintZh, NO_OWNER_NEXT_STEP_ZH, UNCONFIRMED_HINT_ZH } from "@/lib/project-finance/view-hint";
import { QUOTE_EDIT_HIDDEN_HINT_ZH } from "@/lib/quote-engine/finance-hint";

/** 接口 capabilities 里的 hintReason：默认（没有权限、有真人负责人）时不带 */
export type LegacyQuoteHintReason = "no_owner" | "unconfirmed";
export type LegacyQuoteCaps = { canViewInternal: boolean; canEdit: boolean; hintReason?: LegacyQuoteHintReason };

/* ------------------------------------------------------------------ 句子 */

/** 「要做报价，请项目负责人或组织管理员在项目成员里把你设为主负责人。」——取自报价引擎同一句的后半句 */
const ASSIGN_OWNER_ZH = `${QUOTE_EDIT_HIDDEN_HINT_ZH.split("。")[1]}。`;
const NOT_OWNER_EDIT_ZH = "你不是本项目负责人，不能新建、修改、确认或删除报价单。";
const NOT_OWNER_AI_DRAFT_ZH = "你不是本项目负责人，不能用 AI 起草报价单。";

function notOwnerHint(lead: string, reason?: LegacyQuoteHintReason): string {
  if (reason === "unconfirmed") return UNCONFIRMED_HINT_ZH;
  return `${lead}${reason === "no_owner" ? NO_OWNER_NEXT_STEP_ZH : ASSIGN_OWNER_ZH}`;
}

/** 不能编辑时（编辑器顶部、报价管理区块；不带「没有改动：」）。canEdit = false 的人一定不是负责人（负责人是特权） */
export function legacyQuoteEditHintZh(reason?: LegacyQuoteHintReason): string {
  return notOwnerHint(NOT_OWNER_EDIT_ZH, reason);
}

/** 新建 / 修改 / 确认 / 删除 / 保存 AI 草稿被拒（403） */
export function legacyQuoteWriteForbiddenZh(reason?: LegacyQuoteHintReason): string {
  return `没有改动：${legacyQuoteEditHintZh(reason)}`;
}

/** AI 起草被拒（403） */
export function legacyQuoteAiDraftForbiddenZh(reason?: LegacyQuoteHintReason): string {
  return `没有生成：${notOwnerHint(NOT_OWNER_AI_DRAFT_ZH, reason)}`;
}

/** AI 审查被拒（403）：审查要把成本与利润率交给模型 */
export function legacyQuoteAiReviewForbiddenZh(reason?: LegacyQuoteHintReason): string {
  return financeHiddenHintZh("AI 审查用到的成本和利润率", reason ?? "no_access");
}

/** 编辑器顶部：看不到内部成本与利润率时 */
export function legacyQuoteCostHiddenHintZh(reason?: LegacyQuoteHintReason): string {
  return financeHiddenHintZh("报价单的内部成本和利润率", reason ?? "no_access");
}

/**
 * 旧接口遇到报价引擎 / 逐行报价 / 只报总价的报价（409）。说法与新报价页一致（「新版报价」「用专业模式打开」，
 * src/components/bid-page-v2/quote-step.tsx 的 openLineInProMode）；只读的人也会看到，所以不写「修改」。
 */
export const LEGACY_QUOTE_ENGINE_CONFLICT_ZH = "这份报价是在新版报价里做的，旧报价单打不开它。";
export const OPEN_IN_PRO_MODE_ZH = "用专业模式打开";
export function engineQuoteHref(projectId: string, quoteId: string): string {
  return `/projects/${projectId}/quote-engine/${quoteId}`;
}

/** 智能体报价技能审查遇到报价引擎的报价：与旧接口 409 同口径，不调模型 */
export const AGENT_QUOTE_ENGINE_REVIEW_ZH = `${LEGACY_QUOTE_ENGINE_CONFLICT_ZH}请在专业模式里打开。`;

/**
 * 智能体报价技能起草：执行这一步的人没有财务查看权时跳过（不调模型、不写库），一键投标方案与投标准备流程的后续步骤照跑。
 * 按原因换句：没有真人负责人 → 找组织管理员；授权查询出错 → 暂时无法确认。
 */
export function agentQuoteDraftSkippedZh(reason?: LegacyQuoteHintReason): string {
  if (reason === "unconfirmed") return `跳过报价草稿：${UNCONFIRMED_HINT_ZH}`;
  return `跳过报价草稿：${financeHiddenHintZh("起草要用的供应商报价和成本价", reason ?? "no_access")}`;
}

/** 智能体报价技能审查：执行的人看不到成本时，摘要末尾补的半句（没做 AI 审查与利润率检查） */
export function agentQuoteReviewCostHiddenNoteZh(reason?: LegacyQuoteHintReason): string {
  return `（没有做 AI 审查和利润率检查：${legacyQuoteCostHiddenHintZh(reason)}）`;
}

/** 某一步的输出是不是「看不到成本、跳过了」（报价技能起草跳过时的 data：skipped 与 costHidden 都为真） */
export function isCostHiddenSkipOutput(output: unknown): boolean {
  const o = output && typeof output === "object" && !Array.isArray(output) ? (output as Record<string, unknown>) : null;
  return o?.skipped === true && o.costHidden === true;
}

/** 中文并列：A / A和B / A、B和C */
function joinZh(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join("、")}和${items[items.length - 1]}`;
}

/**
 * 一键投标方案完成通知的摘要：按实际完成的步骤拼（确定性拼接，不调模型）。
 * 没有跳过的步骤时与改动前那句相同（四步齐全时是「文档摘要、情报分析、报价草稿和邮件草稿已全部完成，可前往 AI 工作台查看」）；
 * 报价那步因看不到成本跳过时单独说，不再写「已全部完成」。
 */
export function bidPackageDoneSummaryZh(steps: ReadonlyArray<{ label: string; costHiddenSkipped: boolean }>): string {
  const done = steps.filter((s) => !s.costHiddenSkipped).map((s) => s.label);
  const skipped = steps.filter((s) => s.costHiddenSkipped).map((s) => s.label);
  const tail = "，可前往 AI 工作台查看";
  if (skipped.length === 0) return `${done.length > 0 ? joinZh(done) : "投标方案的各步骤"}已全部完成${tail}`;
  const skippedPart = `${joinZh(skipped)}因看不到成本已跳过`;
  return done.length > 0 ? `${joinZh(done)}已完成；${skippedPart}${tail}` : `${skippedPart}${tail}`;
}

/** 编辑器读取失败 */
export const QUOTE_SHEET_LOAD_FAILED_PREFIX_ZH = "打不开这个报价单：";
/** 网络连不上（不把浏览器的英文报错直出给人） */
export const NETWORK_DOWN_ZH = "网络连不上，请检查网络后刷新。";
/** 保存 / 确认被拒（接口没给原因时）：与报价引擎单个报价页同一句式（QUOTE_SAVE_FORBIDDEN_ZH），只换成「报价单」 */
export const QUOTE_SHEET_SAVE_FORBIDDEN_ZH = "没有保存：你现在没有修改这份报价单的权限（权限可能刚被调整，或暂时无法确认）。填的内容还留在页面上，可以先复制下来；刷新页面后再试，或找项目负责人。";
/** 报价管理区块读取列表失败 */
export const QUOTE_LIST_LOAD_FAILED_ZH = "报价单列表没读出来，请刷新。";

/** 导出菜单 */
export const EXPORT_CUSTOMER_PDF_LABEL_ZH = "导出客户报价单（PDF）";
export const EXPORT_INTERNAL_EXCEL_LABEL_ZH = "导出内部成本表（Excel）";
export const EXPORT_EXCEL_LABEL_ZH = "导出 Excel";
/** 有财务查看权的人导出的 Excel：第一张表首行 */
export const INTERNAL_COST_SHEET_TITLE_ZH = "内部成本表（含成本和利润率，不要发给客户）";
/** 内部成本表的文件名后缀（与客户报价单 PDF 区分） */
export const INTERNAL_COST_FILE_SUFFIX_ZH = "_内部成本表";

/** 编辑器顶部该出哪几句：不能编辑那句、看不到成本那句；同一句只出一次（暂时无法确认时两句相同） */
export function legacyQuoteHintLinesZh(caps: LegacyQuoteCaps): Array<{ kind: "edit" | "cost"; text: string }> {
  const out: Array<{ kind: "edit" | "cost"; text: string }> = [];
  if (!caps.canEdit) out.push({ kind: "edit", text: legacyQuoteEditHintZh(caps.hintReason) });
  if (!caps.canViewInternal) out.push({ kind: "cost", text: legacyQuoteCostHiddenHintZh(caps.hintReason) });
  return out.filter((l, i) => out.findIndex((x) => x.text === l.text) === i);
}

/* ------------------------------------------------------------------ 判别与裁剪 */

/** 所属组织不为空 = 报价引擎、逐行报价（BIDPAGE-3）或只报总价（BIDPAGE-4）建的报价；旧路由建报价从不写所属组织 */
export function isEngineQuote(row: { orgId?: string | null }): boolean {
  return row.orgId != null;
}

/** 响应里的 capabilities：默认那句时不带 hintReason */
export function capabilitiesField(caps: LegacyQuoteCaps): LegacyQuoteCaps {
  return { canViewInternal: caps.canViewInternal, canEdit: caps.canEdit, ...(caps.hintReason ? { hintReason: caps.hintReason } : {}) };
}

/** 列表行：看不到时只把 profitMargin 置 null（总额照旧） */
export function legacyQuoteListRow<T extends { profitMargin?: unknown }>(row: T, canViewInternal: boolean): T {
  return canViewInternal ? row : ({ ...row, profitMargin: null } as T);
}

/** 列表响应：{ quotes, capabilities }，看不到时另带 costHidden: true */
export function legacyQuoteListBody<T extends { profitMargin?: unknown }>(rows: T[], caps: LegacyQuoteCaps): Record<string, unknown> {
  return {
    quotes: rows.map((r) => legacyQuoteListRow(r, caps.canViewInternal)),
    capabilities: capabilitiesField(caps),
    ...(caps.canViewInternal ? {} : { costHidden: true }),
  };
}

/** 详情白名单：报价头、合计、内部数字、AI 原文、关联与创建信息——编辑器只读这些（quote-editor.tsx） */
export const LEGACY_QUOTE_DETAIL_FIELDS = [
  "id", "projectId", "templateType", "version", "status", "title", "currency", "tradeTerms", "paymentTerms", "deliveryDays",
  "validUntil", "moq", "originCountry", "subtotal", "totalAmount", "internalCost", "profitMargin", "internalNotes",
  "aiGenerated", "aiDraftJson", "aiReviewJson", "inquiryId", "createdById", "createdAt", "updatedAt",
] as const;
/** 行项白名单（不含报价引擎的分组、可选项、暂定金额、应税与内部溯源） */
export const LEGACY_QUOTE_LINE_FIELDS = [
  "id", "sortOrder", "category", "itemName", "specification", "unit", "quantity", "unitPrice", "totalPrice", "remarks", "costPrice", "isInternal",
] as const;
/** 没有财务查看权时置 null 的报价头字段（另：每行 costPrice） */
export const LEGACY_QUOTE_HIDDEN_FIELDS = ["internalCost", "profitMargin", "internalNotes", "aiDraftJson", "aiReviewJson"] as const;

function pick(src: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in src) out[k] = src[k];
  return out;
}

/** 详情 / 修改成功的返回：只给旧报价单字段；看不到时内部数字置 null 并带 costHidden；都带 capabilities */
export function legacyQuoteDetailView(quote: Record<string, unknown>, caps: LegacyQuoteCaps): Record<string, unknown> {
  const head = pick(quote, LEGACY_QUOTE_DETAIL_FIELDS);
  const lines = (Array.isArray(quote.lineItems) ? (quote.lineItems as Array<Record<string, unknown>>) : []).map((l) => {
    const line = pick(l, LEGACY_QUOTE_LINE_FIELDS);
    return caps.canViewInternal ? line : { ...line, costPrice: null };
  });
  if (!caps.canViewInternal) for (const k of LEGACY_QUOTE_HIDDEN_FIELDS) head[k] = null;
  return {
    ...head,
    lineItems: lines,
    capabilities: capabilitiesField(caps),
    ...(caps.canViewInternal ? {} : { costHidden: true }),
  };
}

function bodyError(body: unknown): string | null {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return typeof b.error === "string" && b.error.trim() ? b.error : null;
}

/**
 * 编辑器读取失败：「打不开这个报价单：」+ 接口给的原因；status 0 = 网络连不上。
 * 409（报价引擎的报价）：直接写那句（它本身就说了打不开，不重复前缀），另给报价页地址（界面「用专业模式打开」）。
 */
export function legacyQuoteLoadError(status: number, body: unknown): { message: string; href?: string; engineQuote?: true } {
  if (status === 0) return { message: `${QUOTE_SHEET_LOAD_FAILED_PREFIX_ZH}${NETWORK_DOWN_ZH}` };
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const href = status === 409 && typeof b.href === "string" && b.href.startsWith("/projects/") ? b.href : undefined;
  if (status === 409) return { message: bodyError(body) ?? LEGACY_QUOTE_ENGINE_CONFLICT_ZH, engineQuote: true, ...(href ? { href } : {}) };
  return { message: `${QUOTE_SHEET_LOAD_FAILED_PREFIX_ZH}${bodyError(body) ?? `请求失败（${status}）`}` };
}

/** 编辑器保存 / 确认没成功：接口给的原因（如「没有改动：……」）优先；填的内容留在页面上（调用方不清空表单） */
export function legacyQuoteSaveErrorZh(status: number, body: unknown): string {
  const err = bodyError(body);
  if (err) return err;
  if (status === 0) return "没有保存：网络连不上，请检查网络后再试。填的内容还留在页面上。";
  if (status === 403) return QUOTE_SHEET_SAVE_FORBIDDEN_ZH;
  return `没有保存：保存没有成功（${status}）。填的内容还留在页面上，可以稍后再试。`;
}

/** AI 起草 / 审查、新建报价单没成功：接口给的原因优先（403 时就是「没有生成：……」「AI 审查用到的……」「没有改动：……」） */
export function legacyQuoteActionErrorZh(status: number, body: unknown, what: string): string {
  const err = bodyError(body);
  if (err) return err;
  if (status === 0) return `${what}没有完成：网络连不上，请检查网络后再试。`;
  return `${what}没有完成（${status}），请稍后再试。`;
}
