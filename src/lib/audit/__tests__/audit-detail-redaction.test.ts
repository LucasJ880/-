/**
 * FIX-26 审计日志详情按财务查看权裁剪成本与毛利：纯函数 + 扫全仓审计写入调用的守卫（无 DB）
 * （openspec change legacy-quote-finance-gate，design D11；spec projects/legacy-quote-finance-view「审计详情不给没有财务查看权的人看成本与毛利」）
 * 运行：npx tsx src/lib/audit/__tests__/audit-detail-redaction.test.ts
 *
 * 守卫：用 TypeScript 语法树扫 src/**（不含 __tests__）里每个 logAudit( / writeAuditLog( / logAuditWithTx( 调用（含 `const w = logAudit`
 * 这类别名），取 beforeData / afterData 对象字面量里的全部键（含嵌套字面量、数组里的对象字面量、条件表达式与 ?? / || / && 两边的字面量）。
 * 键名像钱的——按驼峰 / 下划线拆词后有一个词是 price / amount / total / cost / margin / markup / profit / landed / rate / budget / fee /
 * gm / gp / expense / spend（含复数），或整个键名含 cost / margin / markup / profit / landed——必须要么会被裁剪（写死清单或兜底规则），
 * 要么在下面写明理由的「可见」名单里。新加一个两边都不在的键，测试失败，逼着写的人决定藏还是给看。
 * 下面这些看不到里面的键，列成名单（文件 → 槽位 → 次数）与实际逐条核对，名单变了也失败（读到的人去看新调用带进去的是什么）：
 *   beforeData / afterData 整个是变量、字面量里有展开、整个参数是变量、参数里有展开、计算键、别名调用，
 *   以及嵌套值里「可能是对象」的非字面量——调用（String / Number / toISOString / slice 一类明显返回标量的除外），
 *   或名字像容器的变量 / 属性（…Json、…Data、summary、snapshot、payload、result、before / after、input、rows / lines / items、details、
 *   config、settings、patch、diff、policy、limits、schedule、command、view、state …，规则见 CONTAINER_NAME）。
 *   这些调用的内容靠读取侧按键名裁剪兜住；判不出的标量（如 `status: input.to`）不进名单。
 * 不在扫描范围、只靠读取侧按键名兜底的：
 *   - 直接写 `db.auditLog.create` / `tx.auditLog.create` 的 13 处（不经这三个函数；下面 DIRECT_WRITES 只核对位置与次数，不看键）：
 *     src/app/api/sunny-process/zebra-ratios/route.ts、src/app/api/cron/progress-summary/route.ts、src/app/api/cron/inspect/route.ts、
 *     src/app/api/install/warranty-settings/route.ts、src/lib/tender-import-leads/service.ts（2 处）、src/lib/sunny-process/autogen.ts（4 处）、
 *     src/lib/capabilities/governance/audit.ts、src/lib/tender-rfq/auto-followup-optin-service.ts、src/lib/tender-rfq/supplier-groups-service.ts；
 *   - 字符串值里的数字（自由文本、JSON 字符串、整条是字符串的 afterData）不裁剪；不含上面那些词的键名（cogs、purchasePrice、中文键）
 *     也不认——读取侧只认键名。Muse 账本行的回复正文另按意图整段替换（redactMuseLedger）。
 * 读取侧只对带项目的行与目标类型在项目财务名单里的行生效（AUDIT_FINANCE_TARGET_TYPES；名单与源码里的常量逐个核对）。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : ""); }
}
async function section(title: string, fn: () => Promise<void>) {
  console.log(`\n${title}`);
  try { await fn(); }
  catch (e) { fail++; console.error(`  ✗ 这一组没跑完：${e instanceof Error ? e.message.split("\n")[0] : String(e)}`); }
}
type Rec = Record<string, unknown>;

/** 写进审计、像钱但给没有财务查看权的审计读者看的键（卖价、对外价、公开数据、计数与分数） */
const VISIBLE_WITH_REASON: Record<string, string> = {
  sellingPrice: "我方卖价（对项目读者可见，FIX-25 D6）",
  sourceSellingPrice: "原版报价的卖价（同上）",
  ourBidPrice: "我方报价（对项目读者可见，FIX-25 D6）",
  winningBidPrice: "我方最终报价 / 中标价，是卖价不是成本（项目页对项目读者可见）",
  contractAmount: "公开授标金额（授标公告）",
  grandTotal: "销售报价给客户的总价",
  submittedTotal: "销售报价提交给客户的总价",
  promotionAmount: "销售报价对客户的优惠金额",
  total: "客户报价单合计 / 营销指标条数",
  totalProjects: "条数",
  totalRecords: "条数",
  totalYards: "库存码数",
  totalScore: "评分",
  officialTotalScore: "评分",
  priceEvidenceTier: "价格证据等级（标签，不是金额）",
  budgetTrimmed: "搜索额度被截断的标记（不是钱）",
  budgetVersionId: "预算版本 id（不是金额）",
};

/**
 * 传变量的审计写入（文件 → 槽位 → 次数）。槽位：beforeData 变量 / afterData 变量 / beforeData 展开 / afterData 展开 / 整个参数 /
 * 参数里有展开 / beforeData 嵌套变量 / afterData 嵌套变量 / 计算键 / 别名调用（含义见文件头）。
 * 与财务有关的几条：quote-engine/import/import-service.ts（成本导入的 before / after 摘要）、quote-engine/service.ts（编辑报价前的卖价）、
 * quote-engine/tender-bid.ts（选为我方报价前的指针与卖价）、
 * bid-page-v2 两个 service（逐行报价 / 只报总价保存前的摘要）、muse-bridge/router.ts（Muse 账本行：整份回复，含所选供应商落地价）。
 */
const VARIABLE_CALLS: Record<string, number> = {
  "src/app/api/install/tasks/[id]/complete/route.ts afterData 嵌套变量": 1,
  "src/app/api/marketing/attributions/backfill/route.ts afterData 展开": 1,
  "src/app/api/marketing/attributions/route.ts afterData 变量": 1,
  "src/app/api/marketing/brand-profile/route.ts afterData 展开": 1,
  "src/app/api/marketing/brand-profile/route.ts beforeData 变量": 1,
  "src/app/api/marketing/campaigns/[id]/assets/route.ts afterData 变量": 1,
  "src/app/api/marketing/campaigns/[id]/publications/route.ts afterData 变量": 1,
  "src/app/api/marketing/campaigns/route.ts afterData 变量": 1,
  "src/app/api/marketing/economics/route.ts afterData 变量": 1,
  "src/app/api/marketing/experiments/[id]/route.ts afterData 变量": 1,
  "src/app/api/marketing/experiments/[id]/route.ts beforeData 变量": 1,
  "src/app/api/marketing/experiments/route.ts afterData 变量": 1,
  "src/app/api/marketing/metrics/route.ts afterData 变量": 1,
  "src/app/api/organizations/[orgId]/members/[memberId]/route.ts beforeData 变量": 2,
  "src/app/api/organizations/[orgId]/route.ts beforeData 变量": 2,
  "src/app/api/organizations/[orgId]/tender-awards/manual/route.ts afterData 展开": 1,
  "src/app/api/organizations/[orgId]/tender-awards/manual/route.ts afterData 嵌套变量": 1,
  "src/app/api/projects/[id]/agents/[agentId]/route.ts afterData 变量": 1,
  "src/app/api/projects/[id]/conversation-feedbacks/[feedbackId]/route.ts afterData 变量": 1,
  "src/app/api/projects/[id]/conversations/[conversationId]/messages/route.ts afterData 展开": 2,
  "src/app/api/projects/[id]/conversations/[conversationId]/route.ts beforeData 变量": 1,
  "src/app/api/projects/[id]/environments/[envId]/route.ts beforeData 变量": 2,
  "src/app/api/projects/[id]/evaluation-tags/[tagId]/route.ts afterData 变量": 1,
  "src/app/api/projects/[id]/knowledge-bases/[kbId]/documents/[docId]/route.ts beforeData 展开": 1,
  "src/app/api/projects/[id]/knowledge-bases/[kbId]/route.ts beforeData 展开": 1,
  "src/app/api/projects/[id]/members/[memberId]/route.ts afterData 嵌套变量": 1,
  "src/app/api/projects/[id]/members/[memberId]/route.ts beforeData 变量": 2,
  "src/app/api/projects/[id]/members/route.ts afterData 展开": 1,
  "src/app/api/projects/[id]/members/route.ts 参数里有展开": 1,
  "src/app/api/projects/[id]/message-feedbacks/[feedbackId]/route.ts afterData 变量": 1,
  "src/app/api/projects/[id]/prompts/[promptId]/route.ts beforeData 变量": 1,
  "src/app/api/projects/[id]/route.ts afterData 展开": 1,
  "src/app/api/projects/[id]/route.ts beforeData 展开": 1,
  "src/app/api/projects/[id]/supplier-links/[linkId]/route.ts afterData 变量": 1,
  "src/app/api/projects/[id]/tender-analysis/runs/[runId]/requirements/batch-confirm/route.ts afterData 嵌套变量": 1,
  "src/app/api/projects/[id]/tender-result/route.ts beforeData 变量": 1,
  "src/app/api/projects/[id]/tender-rfq/rounds/route.ts afterData 嵌套变量": 1,
  "src/app/api/projects/[id]/tools/[toolId]/route.ts afterData 变量": 1,
  "src/app/api/sales/actions/[id]/route.ts afterData 变量": 1,
  "src/app/api/sales/quote-settings/discounts/route.ts afterData 展开": 3,
  "src/app/api/sales/quote-settings/discounts/route.ts afterData 嵌套变量": 3,
  "src/app/api/sales/quote-settings/discounts/route.ts beforeData 嵌套变量": 1,
  "src/app/api/sales/quote-settings/log/route.ts afterData 嵌套变量": 2,
  "src/app/api/sales/quote-settings/log/route.ts beforeData 嵌套变量": 1,
  "src/app/api/sales/quote-settings/verify-deposit-code/route.ts afterData 变量": 1,
  "src/app/api/sales/quote-settings/verify-line-discount-code/route.ts afterData 变量": 1,
  "src/app/api/sales/quotes/[quoteId]/route.ts afterData 嵌套变量": 1,
  "src/app/api/sales/quotes/[quoteId]/route.ts beforeData 嵌套变量": 1,
  "src/app/api/sales/quotes/route.ts afterData 展开": 1,
  "src/app/api/trade/channels/[channel]/route.ts afterData 变量": 1,
  "src/app/api/trade/channels/[channel]/route.ts beforeData 变量": 1,
  "src/app/api/users/[id]/route.ts afterData 变量": 1,
  "src/app/api/users/[id]/route.ts beforeData 变量": 1,
  "src/lib/agent-core/tools/mail.ts afterData 变量": 1,
  "src/lib/authorization/audit.ts afterData 变量": 1,
  "src/lib/authorization/audit.ts beforeData 变量": 1,
  "src/lib/bid-page-v2/lump-sum/service.ts beforeData 变量": 1,
  "src/lib/bid-page-v2/quote-confirm/service.ts beforeData 嵌套变量": 1,
  "src/lib/bid-page-v2/quote-line/service.ts beforeData 变量": 1,
  "src/lib/calendar-watch/run.ts afterData 变量": 1,
  "src/lib/calendar-watch/settings.ts afterData 变量": 1,
  "src/lib/calendar-watch/settings.ts beforeData 变量": 1,
  "src/lib/cockpit/daily-digest.ts afterData 变量": 1,
  "src/lib/install/balance-service.ts afterData 变量": 1,
  "src/lib/install/repair-service.ts afterData 变量": 1,
  "src/lib/install/repair-service.ts afterData 嵌套变量": 1,
  "src/lib/mail-watch/run.ts afterData 变量": 1,
  "src/lib/mail-watch/run.ts afterData 展开": 1,
  "src/lib/mail-watch/settings.ts beforeData 嵌套变量": 1,
  "src/lib/mention-gateway/identity-service.ts afterData 变量": 1,
  "src/lib/mention-gateway/identity-service.ts afterData 展开": 2,
  "src/lib/mention-gateway/identity-service.ts beforeData 变量": 1,
  "src/lib/muse-bridge/router.ts afterData 变量": 1,
  "src/lib/muse-bridge/router.ts beforeData 嵌套变量": 1,
  "src/lib/notifications/collab/digest.ts afterData 变量": 1,
  "src/lib/operations/publish-events.ts afterData 展开": 1,
  "src/lib/organizations/onboarding.ts afterData 展开": 3,
  "src/lib/organizations/onboarding.ts afterData 嵌套变量": 3,
  "src/lib/organizations/onboarding.ts beforeData 变量": 1,
  "src/lib/organizations/onboarding.ts beforeData 嵌套变量": 4,
  "src/lib/organizations/org-access.ts beforeData 嵌套变量": 1,
  "src/lib/pending-actions/executor.ts afterData 展开": 6,
  "src/lib/pending-actions/executor.ts afterData 嵌套变量": 3,
  "src/lib/pending-actions/executor.ts beforeData 嵌套变量": 1,
  "src/lib/preview/audit.ts afterData 嵌套变量": 1,
  "src/lib/procurement-records/requests.ts afterData 变量": 1,
  "src/lib/procurement-records/rules.ts afterData 展开": 1,
  "src/lib/procurement-records/watch-service.ts afterData 嵌套变量": 2,
  "src/lib/quote-engine/import/import-service.ts afterData 变量": 1,
  "src/lib/quote-engine/import/import-service.ts beforeData 变量": 1,
  "src/lib/quote-engine/quotation-pdf.ts afterData 嵌套变量": 1,
  "src/lib/quote-engine/service.ts afterData 嵌套变量": 1,
  "src/lib/quote-engine/service.ts beforeData 变量": 1,
  "src/lib/quote-engine/tender-bid.ts beforeData 变量": 1,
  "src/lib/revenue-spine/draft-preferences.ts afterData 变量": 1,
  "src/lib/revenue-spine/fact-proposals.ts afterData 变量": 1,
  "src/lib/revenue-spine/fact-proposals.ts beforeData 变量": 1,
  "src/lib/revenue-spine/fde/draft-feedback.ts 整个参数": 1,
  "src/lib/revenue-spine/transition.ts afterData 展开": 1,
  "src/lib/sales/period/narrative.ts afterData 嵌套变量": 1,
  "src/lib/sales/quote-update.ts afterData 展开": 1,
  "src/lib/sales/signed-quote-approval.ts afterData 嵌套变量": 1,
  "src/lib/sales/signed-quote-approval.ts beforeData 嵌套变量": 1,
  "src/lib/supplier-intel/evaluation-run-service.ts afterData 嵌套变量": 5,
  "src/lib/supplier-intel/evaluation-run-service.ts beforeData 嵌套变量": 1,
  "src/lib/supplier-intel/signal-service.ts afterData 展开": 1,
  "src/lib/tender-bid-workspace/store.ts afterData 嵌套变量": 1,
  "src/lib/tender-research-tree/deps.ts afterData 展开": 1,
  // TREE-4（#594，归档 #605）调研记录排除 / 恢复：只展开 `{ reason }`（排除原因，已清洗），另有 recordId；不带成本与毛利。
  // TREE-5 另展开 `{ fingerprint }`（来源网址 + 公开授标的合同额 + 数量 + 中标方归一后的 sha256 前 32 位，不可还原），也不带成本与毛利
  "src/lib/tender-research-tree/exclusions.ts afterData 展开": 2,
  // TREE-6 人工补页 research.page_intake：afterData 是 IntakeAuditData（版本、补页号、支、方式、网址、标题、字数、正文 sha256、文件路径、原文件名、页数），不含正文、成本与毛利
  "src/lib/tender-research-tree/intake-store.ts afterData 变量": 1,
  "src/lib/tender-rfq/auto-draft-service.ts afterData 变量": 1,
  "src/lib/tender-rfq/chase-service.ts afterData 嵌套变量": 1,
  "src/lib/tender-rfq/followup-service.ts afterData 嵌套变量": 1,
  "src/lib/tender-rfq/inbound-sync.ts afterData 变量": 1,
  "src/lib/tender-submission/service.ts 参数里有展开": 1,
  "src/lib/tender-submission/service.ts 整个参数": 1,
};

const MONEY_WORD = /^(price|prices|amount|amounts|total|totals|cost|costs|margin|margins|markup|markups|profit|profits|landed|rate|rates|budget|budgets|fee|fees|gm|gp|expense|expenses|spend|spends|spent|spending)$/;
const words = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-]/g, " ").toLowerCase().split(/\s+/).filter(Boolean);
const looksLikeMoney = (k: string) => words(k).some((w) => MONEY_WORD.test(w)) || /cost|margin|markup|profit|landed/i.test(k);

/** 嵌套值里「名字像容器」的变量 / 属性：可能是整个对象（看不到里面的键） */
const CONTAINER_NAME = /(json|data|summary|snapshot|payload|result|results|before|after|input|body|rows?|lines?|items?|breakdown|details?|config|settings|patch|diff|changes|compare|policy|limits|schedule|command|scenarios?|record|view|meta|metadata|state|context|response|output|totals?)$/i;
/** 嵌套值里明显返回标量的调用 */
const SCALAR_CALL = /^(Boolean|String|Number|Math\.\w+|.*\.toISOString|.*\.slice|.*\.toFixed|.*\.join|.*\.trim|.*\.toString|.*\.includes|sha256Hex|countPdfPages|maskSecret|failureKind|Object\.keys)$/;

/** 直接写审计表的位置（文件 → 次数）：不经 logAudit / writeAuditLog，守卫看不到它们的键 */
const DIRECT_WRITES: Record<string, number> = {
  "src/app/api/cron/inspect/route.ts": 1,
  "src/app/api/cron/progress-summary/route.ts": 1,
  "src/app/api/install/warranty-settings/route.ts": 1,
  "src/app/api/sunny-process/zebra-ratios/route.ts": 1,
  "src/lib/capabilities/governance/audit.ts": 1,
  "src/lib/sunny-process/autogen.ts": 4,
  "src/lib/tender-import-leads/service.ts": 2,
  "src/lib/tender-rfq/auto-followup-optin-service.ts": 1,
  "src/lib/tender-rfq/supplier-groups-service.ts": 1,
};

function scanAuditWrites(root: string): { keys: Map<string, Set<string>>; variable: Record<string, number>; direct: Record<string, number>; calls: number } {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (n !== "__tests__" && n !== "node_modules") walk(p); }
      else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(p);
    }
  };
  walk(join(root, "src"));
  const BASE_CALLEES = ["logAudit", "writeAuditLog", "logAuditWithTx"];
  const keys = new Map<string, Set<string>>();
  const variable: Record<string, number> = {};
  const direct: Record<string, number> = {};
  const bump = (k: string) => { variable[k] = (variable[k] ?? 0) + 1; };
  let calls = 0;
  const strip = (e: ts.Expression): ts.Expression => {
    let x = e;
    while (ts.isAsExpression(x) || ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
    return x;
  };
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    const rel = relative(root, f);
    if (rel === "src/lib/audit/logger.ts") continue; // logAudit 本身把参数原样交给 writeAuditLog
    const directCount = (src.match(/\.auditLog\.create(Many)?\(/g) ?? []).length;
    if (directCount > 0) direct[rel] = directCount;
    if (!/logAudit|writeAuditLog/.test(src)) continue;
    const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    // 别名：const w = logAudit / let w = writeAuditLog
    const callees = new Set(BASE_CALLEES);
    const findAliases = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isIdentifier(strip(n.initializer)) && BASE_CALLEES.includes((strip(n.initializer) as ts.Identifier).text)) {
        callees.add(n.name.text);
        bump(`${rel} 别名调用`);
      }
      ts.forEachChild(n, findAliases);
    };
    findAliases(sf);
    const addKey = (name: string) => {
      if (!keys.has(name)) keys.set(name, new Set());
      keys.get(name)!.add(rel);
    };
    const value = (init: ts.Expression, slot: string) => {
      const e = strip(init);
      if (ts.isObjectLiteralExpression(e)) return collect(e, slot);
      if (ts.isArrayLiteralExpression(e)) { for (const el of e.elements) value(el as ts.Expression, slot); return; }
      if (ts.isConditionalExpression(e)) { value(e.whenTrue, slot); value(e.whenFalse, slot); return; }
      if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(e.operatorToken.kind)) { value(e.left, slot); value(e.right, slot); return; }
      if (ts.isSpreadElement(e)) { bump(`${rel} ${slot} 展开`); return; }
      if (ts.isCallExpression(e)) { if (!SCALAR_CALL.test(e.expression.getText(sf))) bump(`${rel} ${slot} 嵌套变量`); return; }
      const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : "";
      if (name && CONTAINER_NAME.test(name)) bump(`${rel} ${slot} 嵌套变量`);
    };
    const collect = (o: ts.ObjectLiteralExpression, slot: string) => {
      for (const p of o.properties) {
        if (ts.isSpreadAssignment(p)) { bump(`${rel} ${slot} 展开`); continue; }
        if (p.name && ts.isComputedPropertyName(p.name)) { bump(`${rel} ${slot} 计算键`); continue; }
        const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name)) ? p.name.text : "<其它键>";
        addKey(name);
        if (ts.isPropertyAssignment(p)) value(p.initializer, slot);
        else if (ts.isShorthandPropertyAssignment(p) && CONTAINER_NAME.test(p.name.text)) bump(`${rel} ${slot} 嵌套变量`);
      }
    };
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const c = n.expression;
        const name = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : "";
        if (callees.has(name)) {
          calls++;
          const isWrite = name === "writeAuditLog" || name === "logAuditWithTx" || (!BASE_CALLEES.includes(name) && n.arguments.length >= 2);
          const arg = isWrite ? n.arguments[1] : n.arguments[0];
          if (!arg || !ts.isObjectLiteralExpression(strip(arg))) bump(`${rel} 整个参数`);
          else {
            for (const p of (strip(arg) as ts.ObjectLiteralExpression).properties) {
              if (ts.isSpreadAssignment(p)) { bump(`${rel} 参数里有展开`); continue; }
              const pn = p.name && ts.isIdentifier(p.name) ? p.name.text : "";
              if (pn !== "beforeData" && pn !== "afterData") continue;
              const init = ts.isPropertyAssignment(p) ? strip(p.initializer) : null;
              if (init && ts.isObjectLiteralExpression(init)) collect(init, pn);
              else bump(`${rel} ${pn} 变量`);
            }
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { keys, variable, direct, calls };
}

async function main() {
  console.log("FIX-26 audit detail redaction");

  await section("[写死清单与兜底规则]", async () => {
    const m = await import("@/lib/audit/redact-finance");
    const LIST = ["sourceCost", "sourceMargin", "estimatedCost", "grossProfit", "grossMarginPct", "markupPct", "pricingRate", "calculatedCost", "calculatedMargin", "unitCost", "internalCost", "profitMargin", "costPrice", "costLines", "breakdown", "scenarios", "ourCostCad", "ourCostSource", "targetMarginPct", "marginPct", "landedCad", "landedCadTotal", "landedCadUnit", "landedCost", "expectedRemainingCostCad"];
    ok(LIST.every((k) => m.AUDIT_FINANCE_HIDDEN_KEYS.includes(k)) && LIST.every((k) => m.isAuditFinanceKey(k)), "design D11 的清单逐个在写死清单里、都会被置空", LIST.filter((k) => !m.AUDIT_FINANCE_HIDDEN_KEYS.includes(k)));
    ok(["newShippingCost", "COST_X", "grossmargin", "MarkupRate", "netProfitCad", "landedTotal", "costHidden"].every((k) => m.isAuditFinanceKey(k)), "兜底：键名含 cost / margin / markup / profit / landed（不分大小写）也置空");
    ok(["gmPct", "gpCad", "expense", "expenseTotal", "spendCad", "adSpend", "media_spend", "GM_PCT"].every((k) => m.isAuditFinanceKey(k)), "兜底（按词）：gm / gp / expense / spend 一类缩写与费用词也置空", ["gmPct", "gpCad", "expense", "expenseTotal", "spendCad", "adSpend", "media_spend", "GM_PCT"].filter((k) => !m.isAuditFinanceKey(k)));
    ok(["gmail", "gmailThreadId", "expenseId", "expenseSubmissionId", "expenseOccurredAt", "gpu"].every((k) => !m.isAuditFinanceKey(k)), "按词兜底不误伤 gmail 一类与编号 / 时间（expenseId、expenseOccurredAt）", ["gmail", "gmailThreadId", "expenseId", "expenseSubmissionId", "expenseOccurredAt", "gpu"].filter((k) => m.isAuditFinanceKey(k)));
    ok(["sellingPrice", "sourceSellingPrice", "ourBidPrice", "total", "unitPrice", "totalPrice", "status", "version", "reason", "sourceQuoteId"].every((k) => !m.isAuditFinanceKey(k)), "卖价、供应商原价（跟 FIX-26b）、状态、版本、原因等照旧可见");
    ok(m.AUDIT_COST_HIDDEN_HINT_ZH === "这条记录里的成本和毛利只给项目负责人和有全企业「查看项目结算」权限的人看；需要的话请找项目负责人。", "审计详情页那句");
  });

  await section("[递归裁剪]", async () => {
    const { redactAuditFinance } = await import("@/lib/audit/redact-finance");
    const before = { sourceQuoteId: "q1", sourceVersion: 1, sourceSellingPrice: 114881.15, sourceCost: 87654.32, sourceMargin: 23.7, nested: { breakdown: [{ category: "MATERIAL", amount: 1 }], note: "n", inner: { ourCostCad: 5, ok: true } }, lines: [{ itemName: "a", costPrice: 17.31, unitPrice: 18 }, { itemName: "b", unitPrice: 2 }], already: { estimatedCost: null } };
    const r = redactAuditFinance(before, "beforeData");
    const v = r.value as Rec;
    ok(v.sourceCost === null && v.sourceMargin === null && v.sourceSellingPrice === 114881.15 && v.sourceVersion === 1 && v.sourceQuoteId === "q1", "顶层：成本、毛利置 null，卖价、版本、id 照旧", v);
    ok((v.nested as Rec).breakdown === null && (v.nested as Rec).note === "n" && ((v.nested as Rec).inner as Rec).ourCostCad === null && ((v.nested as Rec).inner as Rec).ok === true, "嵌套对象：整个 breakdown 与里层的 ourCostCad 置 null，其余照旧", v.nested);
    ok(((v.lines as Rec[])[0]).costPrice === null && ((v.lines as Rec[])[0]).unitPrice === 18 && ((v.lines as Rec[])[1]).unitPrice === 2, "数组：每个元素里的成本价置 null，单价照旧", v.lines);
    ok(JSON.stringify(r.paths) === JSON.stringify(["beforeData.sourceCost", "beforeData.sourceMargin", "beforeData.nested.breakdown", "beforeData.nested.inner.ourCostCad", "beforeData.lines[0].costPrice"]), "返回被置空的键路径（本来就是 null 的不算）", r.paths);
    ok(JSON.stringify(before.lines[0]) === JSON.stringify({ itemName: "a", costPrice: 17.31, unitPrice: 18 }), "不改输入对象");
    const arrTop = redactAuditFinance([{ landedCad: 1 }, 3, "x", null], "afterData");
    ok(JSON.stringify(arrTop.value) === JSON.stringify([{ landedCad: null }, 3, "x", null]) && JSON.stringify(arrTop.paths) === JSON.stringify(["afterData[0].landedCad"]), "顶层是数组也递归", arrTop);
    const plain = redactAuditFinance({ status: "approved" }, "afterData");
    ok(JSON.stringify(plain.value) === JSON.stringify({ status: "approved" }) && plain.paths.length === 0 && redactAuditFinance(null, "beforeData").value === null && redactAuditFinance("text", "afterData").value === "text", "没有命中：原样、不报路径；null 与字符串原样");
  });

  await section("[接口与页面接线]", async () => {
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    const routeFile = strip(readFileSync(join(process.cwd(), "src/app/api/audit-logs/[id]/route.ts"), "utf8"));
    ok(/return auditLogDetailResponse\(request, id\);/.test(routeFile) && !/db\./.test(routeFile), "路由文件只转调 src/lib/audit/detail-response.ts（授权判定在那里可注入）");
    const route = strip(readFileSync(join(process.cwd(), "src/lib/audit/detail-response.ts"), "utf8"));
    const guardEnd = route.lastIndexOf("需要项目管理员权限查看此日志");
    const scope = route.indexOf("if (!auditRowInFinanceScope(log))");
    ok(guardEnd > 0 && scope > guardEnd && route.indexOf("resolveFinanceViewSafe(") > scope && route.indexOf("redactAuditFinance(") > scope, "审计详情：原有权限检查之后、先判在不在范围里，再判财务查看权并裁剪");
    ok(/resolveFinanceViewSafe\(user, log\.orgId, projectOwnerId, deps\.resolveFinance\)/.test(route), "授权判定可注入（deps.resolveFinance，默认 resolveFinancePrivilege）");
    ok(/finance\.canReadAll/.test(route) && /costHidden: true/.test(route) && /redactedPaths/.test(route), "有财务查看权原样返回；没有时带 costHidden 与被置空的键路径");
    ok(route.indexOf("redactMuseLedger(") > scope && /costHiddenHint: auditCostHiddenHintZh\(\{ hasProject: !!log\.projectId, reason \}\)/.test(route), "Muse 账本行先整段替换；带按原因换的那句（不带项目时不写「请找项目负责人」）");
    const page = strip(readFileSync(join(process.cwd(), "src/app/(main)/admin/audit-logs/page.tsx"), "utf8"));
    ok(/setSelectedHidden\(d\.costHidden === true \? \{ paths: d\.redactedPaths \?\? \[\], hint: d\.costHiddenHint \?\? null \} : null\)/.test(page) && /<AuditCostHiddenNote costHidden=\{selectedHidden !== null\}/.test(page) && (page.match(/redactedPaths=\{selectedHidden\?\.paths \?\? \[\]\}/g) ?? []).length === 2, "审计日志页：接口带 costHidden 时写那句、被藏的键旁标「（已隐藏）」（展示部分的渲染见 legacy-quote-finance-view.test.ts）");
  });

  await section("[项目财务名单：不带项目的行只有名单里的才裁剪]", async () => {
    const m = await import("@/lib/audit/redact-finance");
    ok(JSON.stringify(m.AUDIT_FINANCE_TARGET_TYPES) === JSON.stringify(["project_quote", "quote_cost_import", "project_budget_version", "muse_bridge_request"]), "名单恰好是报价 / 报价引擎、成本导入、项目财务、Muse 账本行四个", m.AUDIT_FINANCE_TARGET_TYPES);
    const src = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
    ok(/export const QUOTE_AUDIT_TARGET = "project_quote";/.test(src("src/lib/quote-engine/service.ts")) && /export const IMPORT_AUDIT_TARGET = "quote_cost_import";/.test(src("src/lib/quote-engine/import/import-service.ts")) && /targetType: "project_budget_version"/.test(src("src/lib/project-finance/forecast-service.ts")) && /targetType: "project_budget_version"/.test(src("src/lib/quote-engine/service.ts")) && /const LEDGER_TARGET_TYPE = "muse_bridge_request"/.test(src("src/lib/muse-bridge/router.ts")) && m.MUSE_LEDGER_TARGET_TYPE === "muse_bridge_request", "名单里的目标类型与源码里的常量 / 字面量一字不差（报价引擎、成本导入、预算与剩余成本预测、Muse 账本）");
    ok(m.auditRowInFinanceScope({ projectId: "p1", targetType: "quote_discount_settings" }) && m.auditRowInFinanceScope({ projectId: "p1", targetType: "organization" }), "带项目的行一律在范围里（不看目标类型）");
    ok(m.AUDIT_FINANCE_TARGET_TYPES.every((t) => m.auditRowInFinanceScope({ projectId: null, targetType: t })), "不带项目、目标类型在名单里：在范围里");
    ok(["quote_discount_settings", "marketing_economics_setting", "organization", "sales_quote", "user"].every((t) => !m.auditRowInFinanceScope({ projectId: null, targetType: t })), "不带项目、不在名单里（销售报价折扣设置、营销经济模型、组织、销售报价、用户）：不在范围里，原样返回");
  });

  await section("[Muse 账本行与审计详情那句]", async () => {
    const m = await import("@/lib/audit/redact-finance");
    const resp = { contractVersion: 1, requestId: "r1", ok: true, message: "推荐 Fixture A：落地价 12,346 CAD", data: { matrix: { rows: [{ landedCad: { total: 12345.67 } }] } }, suggestedActions: [{ label: "按 A 的落地价算情景", command: { intent: "price_scenario" } }] };
    const before = { museUserRef: "mu1", command: { intent: "compare", projectId: "p1" }, utterance: "按 12,346 的落地价算一下" };
    for (const action of ["muse:compare", "muse:price_scenario"]) {
      const r = m.redactMuseLedger({ targetType: "muse_bridge_request", action, beforeData: before, afterData: resp });
      const v = r.afterData as Rec;
      const b = r.beforeData as Rec;
      ok(v.message === m.MUSE_LEDGER_HIDDEN_MESSAGE_ZH && v.data === null && JSON.stringify(v.suggestedActions) === JSON.stringify(resp.suggestedActions) && JSON.stringify(r.afterPaths) === JSON.stringify(["afterData.message", "afterData.data"]) && !JSON.stringify(v).includes("12,346") && resp.message.includes("12,346"), `${action}：回复正文换成一句、附件置空（整段替换，不做局部遮盖），其余照旧，不改输入`, r);
      ok(b.utterance === "（已隐藏）" && m.MUSE_LEDGER_HIDDEN_UTTERANCE_ZH === "（已隐藏）" && JSON.stringify(b.command) === JSON.stringify(before.command) && b.museUserRef === "mu1" && JSON.stringify(r.beforePaths) === JSON.stringify(["beforeData.utterance"]) && before.utterance.includes("12,346"), `${action}：用户原话换成「（已隐藏）」（原话可能带落地价），指令与 Muse 用户照旧，不改输入`, r);
    }
    const ps = { ...resp, message: "按 Fixture A 的落地价 12,346 算：保本价 15,000", data: { supplierItemId: "it1", scenarios: [{ priceCad: 12345.67 }], landedCostCad: 12345.67, breakEvenPriceCad: 15000 } };
    ok(m.museLedgerCarriesLanded(resp) && m.museLedgerCarriesLanded(ps) && m.museLedgerCarriesLanded({ data: { breakEvenPriceCad: 1 } }), "附件里有落地价 / 情景键（矩阵行的 landedCad、scenarios、landedCostCad、breakEvenPriceCad）：算带落地价");
    const errResp = { contractVersion: 1, requestId: "r2", ok: false, message: "没找到这个项目，或它不属于你的组织。", suggestedActions: [], errorCode: "PROJECT_NOT_FOUND" };
    const noQuotes = { contractVersion: 1, requestId: "r3", ok: true, message: "还没有供应商报价。", suggestedActions: [] };
    const emptyLanded = { ...resp, data: { matrix: { rows: [] }, landedCostCad: null } };
    ok(!m.museLedgerCarriesLanded(errResp) && !m.museLedgerCarriesLanded(noQuotes) && !m.museLedgerCarriesLanded(emptyLanded) && !m.museLedgerCarriesLanded(null) && !m.museLedgerCarriesLanded("x"), "报错回复（没有附件）、「还没有报价」的建议回复、附件里落地价为空：不算带落地价");
    for (const [label, a] of [["报错回复", errResp], ["还没有报价", noQuotes]] as const) {
      const r = m.redactMuseLedger({ targetType: "muse_bridge_request", action: "muse:compare", beforeData: before, afterData: a });
      ok(r.afterData === a && r.beforeData === before && r.afterPaths.length === 0 && r.beforePaths.length === 0, `compare 的${label}：原样（正文、原话都不换，不报路径）`, r);
    }
    const other = m.redactMuseLedger({ targetType: "muse_bridge_request", action: "muse:status", beforeData: before, afterData: resp });
    const notLedger = m.redactMuseLedger({ targetType: "project_quote", action: "muse:compare", beforeData: before, afterData: resp });
    ok(other.afterData === resp && other.beforeData === before && other.afterPaths.length + other.beforePaths.length === 0 && notLedger.afterData === resp && notLedger.afterPaths.length + notLedger.beforePaths.length === 0, "别的意图、不是账本行：原样（只有 compare / price_scenario 的回复带落地价）");
    const noUtter = m.redactMuseLedger({ targetType: "muse_bridge_request", action: "muse:compare", beforeData: { command: { intent: "compare" }, utterance: null }, afterData: resp });
    ok((noUtter.beforeData as Rec).utterance === null && noUtter.beforePaths.length === 0 && noUtter.afterPaths.length === 2, "没有原话（null）：不报 beforeData.utterance，回复照样替换");
    ok(m.auditCostHiddenHintZh({ hasProject: true }) === m.AUDIT_COST_HIDDEN_HINT_ZH && m.auditCostHiddenHintZh({ hasProject: true, reason: "no_owner" }).includes("这个项目还没有指定负责人") && m.auditCostHiddenHintZh({ hasProject: true, reason: "unconfirmed" }) === "暂时无法确认你的查看权限，请稍后刷新。" && m.auditCostHiddenHintZh({ hasProject: false }) === "这条记录里的成本和毛利只给有全企业「查看项目结算」权限的人看。" && !m.auditCostHiddenHintZh({ hasProject: false }).includes("项目负责人") && m.auditCostHiddenHintZh({ hasProject: false, reason: "unconfirmed" }) === "暂时无法确认你的查看权限，请稍后刷新。", "审计详情那句按原因换：默认 / 没有真人负责人 / 暂时无法确认 / 不带项目（不写「请找项目负责人」）");
  });

  await section("[守卫：全仓审计写入里像钱的键都已分到「藏」或「可见」]", async () => {
    const { isAuditFinanceKey } = await import("@/lib/audit/redact-finance");
    const { keys, variable, direct, calls } = scanAuditWrites(process.cwd());
    // 维护用：FIX26_PRINT_AUDIT_SCAN=1 时打印当前扫描到的名单，照着核对、更新下面的常量
    if (process.env.FIX26_PRINT_AUDIT_SCAN) console.log(JSON.stringify({ variable: Object.fromEntries(Object.entries(variable).sort()), direct }, null, 1));
    ok(calls >= 300 && keys.size >= 400, `扫到 ${calls} 处写入、${keys.size} 个键（防空跑）`);
    const money = [...keys.keys()].filter(looksLikeMoney).sort();
    const unclassified = money.filter((k) => !isAuditFinanceKey(k) && !(k in VISIBLE_WITH_REASON));
    ok(unclassified.length === 0, "像钱的键要么会被置空，要么在写明理由的可见名单里", unclassified.map((k) => `${k}（${[...keys.get(k)!].join("、")}）`));
    const bothWays = Object.keys(VISIBLE_WITH_REASON).filter((k) => isAuditFinanceKey(k));
    ok(bothWays.length === 0, "可见名单里的键不会被兜底规则误藏", bothWays);
    const stale = Object.keys(VISIBLE_WITH_REASON).filter((k) => !keys.has(k));
    ok(stale.length === 0, "可见名单里的键都还在某处写入（不留过期条目）", stale);
    const hiddenSeen = money.filter((k) => isAuditFinanceKey(k));
    ok(hiddenSeen.includes("expectedRemainingCostCad"), "已知的成本键（项目财务预测的剩余成本）在扫描里且会被置空", hiddenSeen);
    const exp = JSON.stringify(Object.entries(VARIABLE_CALLS).sort());
    const got = JSON.stringify(Object.entries(variable).sort());
    const added = Object.entries(variable).filter(([k, v]) => VARIABLE_CALLS[k] !== v);
    const removed = Object.entries(VARIABLE_CALLS).filter(([k, v]) => variable[k] !== v);
    ok(exp === got, "传变量的审计写入与名单逐条相同（变了就去看新调用带进去的是什么，再更新名单）", { added, removed });
    const dAdded = Object.entries(direct).filter(([k, v]) => DIRECT_WRITES[k] !== v);
    const dRemoved = Object.entries(DIRECT_WRITES).filter(([k, v]) => direct[k] !== v);
    ok(dAdded.length === 0 && dRemoved.length === 0, "直接写审计表的位置与名单相同（13 处；新加的直写守卫看不到键，要么改走 logAudit，要么写进名单）", { added: dAdded, removed: dRemoved });
  });

  console.log(`\nFIX-26 audit detail redaction: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
