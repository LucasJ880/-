/**
 * BIDPAGE-8 测试工具（不是测试本身）：组件源码的「中文开 / 关」投影与界面文字收集（openspec change bid-page-zh-copy，design D9 / D10）
 *
 * 1) 关投影（off）：把源码里所有 `zh ? 甲 : 乙` 换成「乙」，去掉中文标记的属性、传参与 zh-copy 的引用，再按 React 的语义把 JSX 文字、
 *    `{"字符串"}`、`{<元素/>}` 规整成同一种写法，序列化成一串结构文本。分支源码的关投影 = main 源码的规整结果
 *    ⇒ 不传 `zh` 时组件渲染的元素树与 main 逐个相同（组件取数在挂载后，静态渲染看不到数据，所以按源码证）。
 * 2) 开投影（on）：换成「甲」，收集界面上会出现的文字（JSX 文字、JSX 里直接写的字符串、title / placeholder / aria-label / alt、
 *    setMsg / confirm / prompt 的文字、`[...].map(...)` 里直接写的标签），给守卫查英文。
 * 只认 `zh ? … : …` 这一种写法（design D2）：别的写法不会被投影，关投影就和 main 对不上，测试会失败。
 */
import ts from "typescript";
import { createHash } from "node:crypto";

export type ZhMode = "off" | "on";

const ZH_COPY_PREFIX = "@/lib/bid-page-v2/zh-copy";

export function parseTsx(fileName: string, source: string): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

const strip = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? strip(e.expression) : e);
const isZhId = (e: ts.Expression) => {
  const x = strip(e);
  return ts.isIdentifier(x) && x.text === "zh";
};
const isZhCond = (n: ts.Node): n is ts.ConditionalExpression => ts.isConditionalExpression(n) && isZhId(n.condition);

/** 把 `zh ? 甲 : 乙`（外面可以套括号）一层层解开到选中的那一边 */
export function resolveZh(e: ts.Expression, mode: ZhMode): ts.Expression {
  const x = strip(e);
  if (isZhCond(x)) return resolveZh(mode === "on" ? x.whenTrue : x.whenFalse, mode);
  return e;
}

/** React 对 JSX 文字的规整（与 Babel 的 cleanJSXElementLiteralChild 相同）：多行时逐行去首尾空白、空行去掉、用一个空格连 */
export function cleanJsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  if (lines.length === 1) return raw;
  let lastNonEmpty = 0;
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) lastNonEmpty = i; });
  let out = "";
  lines.forEach((line, i) => {
    const isFirst = i === 0;
    const isLast = i === lines.length - 1;
    const isLastNonEmpty = i === lastNonEmpty;
    let t = line.replace(/\t/g, " ");
    if (!isFirst) t = t.replace(/^[ ]+/, "");
    if (!isLast) t = t.replace(/[ ]+$/, "");
    if (t) {
      if (!isLastNonEmpty) t += " ";
      out += t;
    }
  });
  return out;
}

/** 文件顶层组件函数的第一个参数（`export function X({ …, zh = false }: { …; zh?: boolean })`） */
const isTopLevelFirstParam = (p: ts.Node | undefined): p is ts.ParameterDeclaration =>
  !!p && ts.isParameter(p) && ts.isFunctionDeclaration(p.parent) && ts.isSourceFile(p.parent.parent) && p.parent.parameters[0] === p;

/**
 * 中文标记的接线，关投影时去掉。只认这几种严格的写法（审查 ④：任意取值的属性、嵌套作用域里的同名绑定都不算接线，照常序列化，指纹就会变）：
 * - zh-copy 的 import；
 * - 顶层组件函数第一个参数解构里的 `zh = false`，与它类型里的 `zh?: boolean`；
 * - 往子组件传的 `zh={zh}`（取值恰好是这个参数）。
 */
export const isZhPlumbing = (n: ts.Node): boolean => {
  if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text.startsWith(ZH_COPY_PREFIX)) return true;
  if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && n.name.text === "zh" && !n.propertyName && n.initializer?.kind === ts.SyntaxKind.FalseKeyword && ts.isObjectBindingPattern(n.parent) && isTopLevelFirstParam(n.parent.parent)) return true;
  if (ts.isPropertySignature(n) && ts.isIdentifier(n.name) && n.name.text === "zh" && !!n.questionToken && n.type?.kind === ts.SyntaxKind.BooleanKeyword && ts.isTypeLiteralNode(n.parent) && isTopLevelFirstParam(n.parent.parent)) return true;
  if (ts.isJsxAttribute(n) && ts.isIdentifier(n.name) && n.name.text === "zh" && !!n.initializer && ts.isJsxExpression(n.initializer) && !!n.initializer.expression && ts.isIdentifier(n.initializer.expression) && n.initializer.expression.text === "zh") return true;
  return false;
};

/** 原生标签（小写）：规整（片段摊平、去掉 `{null}`、去掉投影成 undefined 的属性）只对它们等价；option / select / textarea / title 的子节点另有语义，不规整 */
const NO_NORMALIZE_TAGS = new Set(["option", "select", "textarea", "title"]);
const intrinsicTag = (tag: ts.JsxTagNameExpression): string | null => (ts.isIdentifier(tag) && /^[a-z]/.test(tag.text) ? tag.text : null);
const normalizableParent = (tag: string | null): boolean => !!tag && !NO_NORMALIZE_TAGS.has(tag);

/** JSX 文字与 JSX 属性字符串会解码 `&amp;` 这类实体，`{"…"}` 不会：带实体的写成另一种前缀，两种写法就对不上 */
const hasEntity = (t: string) => /&(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/.test(t);
const jsxTextKey = (t: string) => `${hasEntity(t) ? "E" : "S"}${JSON.stringify(t)}`;

/** 属性值投影后是 `undefined`（`title={zh ? "…" : undefined}`）：原生标签上 React 不输出这个属性，等于没写 */
const attrProjectsToUndefined = (n: ts.Node, mode: ZhMode): boolean => {
  if (!ts.isJsxAttribute(n) || !n.initializer || !ts.isJsxExpression(n.initializer) || !n.initializer.expression) return false;
  const opening = n.parent?.parent;
  if (!opening || !(ts.isJsxOpeningElement(opening) || ts.isJsxSelfClosingElement(opening)) || !normalizableParent(intrinsicTag(opening.tagName))) return false;
  if (!isZhCond(strip(n.initializer.expression))) return false;
  const r = strip(resolveZh(n.initializer.expression, mode));
  return ts.isIdentifier(r) && r.text === "undefined";
};

/**
 * 一个 JSX 子节点规整后的样子（可能是 0 个、1 个或多个）：投影后是片段 `<>…</>` 的，把片段里的子节点摊进父节点
 * （`<p>{<>甲{x}乙</>}</p>` 与 `<p>甲{x}乙</p>` 渲染出来相同）。
 */
function serJsxChildren(children: ts.NodeArray<ts.JsxChild>, mode: ZhMode, parentTag: string | null): string[] {
  const out: string[] = [];
  const norm = normalizableParent(parentTag);
  for (const c of children) {
    if (norm && ts.isJsxExpression(c) && c.expression) {
      const e = strip(resolveZh(c.expression, mode));
      if (ts.isJsxFragment(e)) { out.push(...serJsxChildren(e.children, mode, parentTag)); continue; }
    }
    const one = serJsxChild(c, mode, norm);
    if (one !== null) out.push(one);
  }
  return out;
}

function serJsxChild(c: ts.JsxChild, mode: ZhMode, norm: boolean): string | null {
  if (ts.isJsxText(c)) {
    const t = cleanJsxText(c.text);
    return t ? jsxTextKey(t) : null;
  }
  if (ts.isJsxExpression(c)) {
    if (!c.expression) return null; // {/* 注释 */}
    const e = strip(resolveZh(c.expression, mode));
    if (norm && e.kind === ts.SyntaxKind.NullKeyword) return null; // 原生标签里 {zh ? <x/> : null} 关时 = 没写
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text ? `S${JSON.stringify(e.text)}` : null;
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) return ser(e, mode);
    return `JsxExpression(${ser(e, mode)})`;
  }
  return ser(c, mode);
}

/** 结构序列化（与格式、注释、引号无关）；off 投影时跳过中文标记的接线 */
export function ser(node: ts.Node, mode: ZhMode): string {
  if (isZhCond(node)) return ser(resolveZh(node, mode), mode);
  if (ts.isParenthesizedExpression(node) && isZhCond(strip(node.expression))) return ser(resolveZh(node.expression, mode), mode);
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return `#${node.text}`;
  if (ts.isStringLiteral(node)) return `S${JSON.stringify(node.text)}`;
  if (ts.isNoSubstitutionTemplateLiteral(node)) return `T${JSON.stringify(node.text)}`;
  if (ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) return `N${node.text}`;
  if (ts.isRegularExpressionLiteral(node)) return `R${node.text}`;
  if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return `${ts.SyntaxKind[node.kind]}${JSON.stringify(node.text)}`;
  if (ts.isJsxText(node)) {
    const t = cleanJsxText(node.text);
    return t ? jsxTextKey(t) : "";
  }
  // title="甲"（JSX 属性字符串，会解码实体）
  if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)) return `JsxAttribute(${ser(node.name, mode)},${jsxTextKey(node.initializer.text)})`;
  // title={"甲"} 与 title="甲" 相同（属性值投影后是字符串时按字符串写；不解码实体，所以带实体时前缀不同）
  if (ts.isJsxAttribute(node) && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
    const e = strip(resolveZh(node.initializer.expression, mode));
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return `JsxAttribute(${ser(node.name, mode)},S${JSON.stringify(e.text)})`;
  }
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    const open = ts.isJsxElement(node) ? ser(node.openingElement, mode) : "<>";
    const kids = serJsxChildren(node.children, mode, ts.isJsxElement(node) ? intrinsicTag(node.openingElement.tagName) : null);
    return `${ts.SyntaxKind[node.kind]}(${open}|${kids.join(",")})`;
  }
  const parts: string[] = [];
  ts.forEachChild(node, (c) => {
    if (mode === "off" && isZhPlumbing(c)) return;
    if (attrProjectsToUndefined(c, mode)) return;
    parts.push(ser(c, mode));
  });
  return `${ts.SyntaxKind[node.kind]}(${parts.join(",")})`;
}

/** 关投影的指纹：分支源码的这个值要等于 main 源码的（main 没有中文标记，投影就是规整） */
export function offFingerprint(fileName: string, source: string): string {
  return createHash("sha256").update(ser(parseTsx(fileName, source), "off")).digest("hex");
}

/* ------------------------------- 开投影：收集界面文字 ------------------------------- */

/** `codeOk`：`[…].map` 里的字符串可能是取值（"DIRECT_COST"、"paymentTerms"），像代码的不算界面文字；别的位置一律当界面文字 */
export type UiString = { text: string; line: number; where: string; codeOk: boolean };

const UI_ATTRS = new Set(["title", "placeholder", "aria-label", "alt"]);
const UI_CALLS = new Set(["setMsg", "confirm", "prompt", "setLoadError"]);

/** 一段表达式（开投影后）里直接写的文字：字符串、模板里的字面部分；不进函数调用的参数（如 JSON.stringify） */
function literalTexts(e: ts.Expression, mode: ZhMode, out: string[]): void {
  const x = strip(resolveZh(e, mode));
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) { out.push(x.text); return; }
  if (ts.isTemplateExpression(x)) {
    out.push(x.head.text);
    for (const s of x.templateSpans) { literalTexts(s.expression, mode, out); out.push(s.literal.text); }
    return;
  }
  if (ts.isConditionalExpression(x)) { literalTexts(x.whenTrue, mode, out); literalTexts(x.whenFalse, mode, out); return; }
  if (ts.isBinaryExpression(x) && (x.operatorToken.kind === ts.SyntaxKind.PlusToken || x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || x.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    literalTexts(x.left, mode, out); literalTexts(x.right, mode, out); return;
  }
}

/** 是 `[...].map(...)` 的接收者（或它里面的一层数组）：里面直接写的字符串多半是标签 */
const isMapReceiverArray = (n: ts.Node): boolean => {
  let cur: ts.Node = n;
  while (cur.parent && (ts.isArrayLiteralExpression(cur.parent) || ts.isParenthesizedExpression(cur.parent) || ts.isAsExpression(cur.parent))) cur = cur.parent;
  return !!cur.parent && ts.isPropertyAccessExpression(cur.parent) && cur.parent.expression === cur && cur.parent.name.text === "map";
};

/**
 * 开投影后收集界面文字。`only`：只看这些顶层函数（如 tender-our-bid.tsx 只看 TenderBidPanel）；`skip`：不看这些函数（如保持英文的客户预览表）。
 */
export function collectUiStrings(fileName: string, source: string, opts: { only?: string[]; skip?: string[]; skipTestIds?: string[] } = {}): UiString[] {
  const sf = parseTsx(fileName, source);
  const out: UiString[] = [];
  const push = (texts: string[], node: ts.Node, where: string, codeOk = false) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    for (const t of texts) if (t.trim()) out.push({ text: t, line, where, codeOk });
  };
  const testIdOf = (el: ts.JsxOpeningLikeElement): string | null => {
    for (const p of el.attributes.properties) if (ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === "data-testid" && p.initializer && ts.isStringLiteral(p.initializer)) return p.initializer.text;
    return null;
  };
  const visit = (node: ts.Node): void => {
    if (isZhCond(node)) { visit(node.whenTrue); return; }
    // 给客户看的英文块（预览合计那一行）：整块不查
    if (opts.skipTestIds && (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node))) {
      const id = testIdOf(ts.isJsxElement(node) ? node.openingElement : node);
      if (id && opts.skipTestIds.includes(id)) return;
    }
    if (ts.isJsxText(node)) { const t = cleanJsxText(node.text); if (t) push([t], node, "JSX 文字"); return; }
    if (ts.isJsxExpression(node) && node.expression && node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      const texts: string[] = []; literalTexts(node.expression, "on", texts); push(texts, node, "JSX 里的字符串");
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && UI_ATTRS.has(node.name.text) && node.initializer) {
      const texts: string[] = [];
      if (ts.isStringLiteral(node.initializer)) texts.push(node.initializer.text);
      else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) literalTexts(node.initializer.expression, "on", texts);
      push(texts, node, `属性 ${node.name.text}`);
    }
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ts.isIdentifier(node.expression) ? node.expression.text : "";
      if (UI_CALLS.has(callee)) for (const a of node.arguments) { const texts: string[] = []; literalTexts(a, "on", texts); push(texts, a, `${callee}(…)`); }
    }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && isMapReceiverArray(node)) push([node.text], node, "[…].map 里的标签", true);
    ts.forEachChild(node, visit);
  };
  for (const st of sf.statements) {
    const name = ts.isFunctionDeclaration(st) && st.name ? st.name.text : ts.isVariableStatement(st) ? (st.declarationList.declarations[0]?.name as ts.Identifier | undefined)?.text : undefined;
    if (opts.only && (!name || !opts.only.includes(name))) continue;
    if (opts.skip && name && opts.skip.includes(name)) continue;
    if (ts.isImportDeclaration(st)) continue;
    visit(st);
  }
  return out;
}

/* ------------------------------- 英文判定与白名单 ------------------------------- */

/**
 * 白名单（任务书 BIDPAGE-8「可以保留原文的只有…」+ 附录 A 的例外）。每项写来源；只在这里加，加的时候写清楚为什么。
 * 匹配到的写法先从文字里去掉，剩下的再查「连续 3 个以上英文字母」。
 */
export const EN_WHITELIST: ReadonlyArray<{ re: RegExp; why: string }> = [
  { re: /\b(?:CAD|CNY|USD|EUR|GBP)\b/g, why: "币种代码（任务书：可以保留）" },
  { re: /\b(?:FOB|DAP|DDP|EXW|CIF|CFR|FCA|CPT|CIP|DPU|Incoterms?)\b/g, why: "贸易术语（任务书：可以保留）" },
  { re: /\bHS\b/g, why: "海关编码（任务书：可以保留）" },
  { re: /\b(?:HST|GST|PST)\b/g, why: "加拿大税名（附录 A：保留原文）" },
  { re: /\b(?:Each|Pack|Box|Roll|Pair|Set|Case|Bag|sqft)（/g, why: "价格表单位（附录 A：保留原文，下拉附中文：只放行「Each（个）」这种带中文的写法，单独出现的英文词照样拦）" },
  { re: /\b(?:Excel|CSV|PDF|xlsx|xls|csv|pdf)\b/g, why: "文件格式与软件名（品牌与软件名）" },
  { re: /\b(?:Gmail|Muse|AI)\b/g, why: "品牌与产品名（任务书：品牌可以保留）" },
  { re: /Section [ABC] — (?:Base Work|Optional|Allowances)/g, why: "给客户的报价单里的分组名：写进给客户的行，客户看的英文（任务书：给客户的报价单不在范围）" },
];

/** 两个字母组成、白名单抓不到的旧说法，另列禁止（附录 A 左列） */
export const BANNED_SHORT: ReadonlyArray<RegExp> = [/No-Go/i, /Go\/No-Go/i, /\bRFQ\b/, /\bRFI\b/];

/** 附录 A 左列（界面上不许再出现的写法）：开投影的界面文字里查 */
export const APPENDIX_A_LEFT: ReadonlyArray<string> = [
  "Pricing Control Center", "Cost Builder", "Pricing Method", "Target Margin", "Markup", "MARGIN_ON_REVENUE", "MARKUP_ON_COST",
  "Our Bid", "Tender Bid", "Approved Quote", "Tender Integration", "Standing Offer", "Project Supply", "Supply Only",
  "Scenario", "Cost Import", "Source Documents", "Customer Quote", "advisory", "legacy",
  "draft", "review", "approved", "superseded", "awarded", "cancelled",
];

/** 像代码的整串：常量名、驼峰与下划线的标识符（cookie 名、取值）、站内或本机地址 */
const CODE_LIKE = [/^[A-Z0-9_:./-]+$/, /^[a-z][a-zA-Z0-9]*$/, /^[a-z][a-z0-9_]*$/, /^https?:\/\/\S+$/];

/** 这句文字去掉白名单以后还有没有英文界面词；有就返回命中的词。`codeOk`：像代码的整串（取值）不算 */
export function englishLeftover(text: string, opts: { codeOk?: boolean } = {}): string | null {
  const t = text.trim();
  for (const re of BANNED_SHORT) { const m = re.exec(t); if (m) return m[0]; }
  if (opts.codeOk && CODE_LIKE.some((re) => re.test(t))) return null;
  let rest = t;
  for (const w of EN_WHITELIST) rest = rest.replace(w.re, " ");
  const m = /[A-Za-z]{3,}/.exec(rest);
  return m ? m[0] : null;
}

/* ------------------------------- 文案常量：收集写给人看的字符串 ------------------------------- */

/** 日期、数字格式化的参数（时区名、"2-digit"、语言代码）是取值，不是界面文字 */
const LOCALE_CALL = /^(toLocale\w*String|DateTimeFormat|NumberFormat)$/;
function inLocaleCall(node: ts.Node): boolean {
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
    if (ts.isCallExpression(cur) || ts.isNewExpression(cur)) {
      const callee = ts.isPropertyAccessExpression(cur.expression) ? cur.expression.name.text : ts.isIdentifier(cur.expression) ? cur.expression.text : "";
      if (LOCALE_CALL.test(callee)) return true;
    }
    if (ts.isFunctionLike(cur) || ts.isSourceFile(cur)) return false;
  }
  return false;
}

/**
 * 在文案模块里收集字符串（与模板里的字面部分）：
 * - `all`：整个文件（zh-copy 的模块）；否则只在名字匹配 `varName` 的常量与 `fnName` 的函数里（如各 contract.ts 的 `*_TEXT`、`*_ZH`、`*Zh()`）。
 * - 不收：对象的键、类型里的字面量、import / export from 的路径、正则、`===` / `!==` 两边的比较值，
 *   以及名字以 `_EN` 结尾的常量（改写时要认的英文原文，就是被替换掉的那一边）。
 */
export function collectConstStrings(fileName: string, source: string, opts: { all?: boolean; varName?: RegExp; fnName?: RegExp } = {}): UiString[] {
  const sf = parseTsx(fileName, source);
  const out: UiString[] = [];
  const push = (text: string, node: ts.Node, where: string) => {
    if (!text.trim()) return;
    out.push({ text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, where, codeOk: true });
  };
  const nameOf = (n: ts.Node): string | null =>
    (ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name && ts.isIdentifier(n.name) ? n.name.text : null;
  const visit = (node: ts.Node, inScope: boolean, where: string): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isRegularExpressionLiteral(node) || ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return;
    let scope = inScope;
    let at = where;
    const name = nameOf(node);
    if (name) {
      if (/_EN$/.test(name)) return;
      if (opts.all || opts.varName?.test(name) || opts.fnName?.test(name)) { scope = true; at = name; }
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const p = node.parent;
      const isKey = (ts.isPropertyAssignment(p) && p.name === node) || (ts.isElementAccessExpression(p) && p.argumentExpression === node);
      const isCompare = ts.isBinaryExpression(p) && (p.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || p.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken || p.operatorToken.kind === ts.SyntaxKind.InKeyword);
      const isCase = ts.isCaseClause(p) && p.expression === node;
      if (scope && !isKey && !isCompare && !isCase && !inLocaleCall(node)) push(node.text, node, at);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      if (scope) { push(node.head.text, node, at); for (const sp of node.templateSpans) push(sp.literal.text, sp, at); }
      for (const sp of node.templateSpans) visit(sp.expression, scope, at);
      return;
    }
    ts.forEachChild(node, (c) => visit(c, scope, at));
  };
  visit(sf, !!opts.all, fileName);
  return out;
}
