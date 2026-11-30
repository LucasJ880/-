/**
 * BIDPAGE-8 英文守卫（openspec change bid-page-zh-copy，spec tender/bid-page-chinese-ui「英文守卫」；design D9）
 *
 * 运行：npx tsx src/lib/bid-page-v2/__tests__/zh-guard.test.ts
 *
 * 扫三处：
 *  1) 新页面的组件 `src/components/bid-page-v2/*.tsx`：JSX 文字、JSX 里直接写的字符串、title / placeholder / aria-label / alt、
 *     setMsg / confirm / prompt 的文字、`[...].map(...)` 里直接写的标签；
 *  2) 新页面的文案常量 `src/lib/bid-page-v2/**\/*.ts`：名字以 `_TEXT` / `_ZH` 结尾的常量与以 `Zh` 结尾的函数里的字符串；
 *  3) `src/lib/bid-page-v2/zh-copy/*.ts` 的全部字符串（专业模式的中文文案在这里）。
 * 去掉白名单（zh-scan.ts 的 EN_WHITELIST，每项写了来源）后还有连续 3 个以上英文字母就失败；「No-Go」这类短写法另列禁止。
 * 专业模式五块的中文那一边由 `src/components/quote-engine/__tests__/pro-mode-zh.test.tsx` 按开投影扫。
 */
import { readFileSync, readdirSync } from "node:fs";
import { BANNED_SHORT, EN_WHITELIST, collectConstStrings, collectUiStrings, englishLeftover, type UiString } from "./zh-scan";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : ""); }
}

const COMPONENT_DIR = "src/components/bid-page-v2";
const LIB_DIR = "src/lib/bid-page-v2";
const componentFiles = readdirSync(COMPONENT_DIR).filter((f) => f.endsWith(".tsx")).map((f) => `${COMPONENT_DIR}/${f}`);
const walk = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "__tests__" ? [] : walk(`${d}/${e.name}`)) : e.name.endsWith(".ts") ? [`${d}/${e.name}`] : []));
const libFiles = walk(LIB_DIR);
const isZhCopy = (f: string) => f.startsWith(`${LIB_DIR}/zh-copy/`);

type Hit = { file: string; line: number; where: string; text: string; word: string };
function scanComponent(file: string, source: string): { seen: number; hits: Hit[] } {
  const ui = collectUiStrings(file, source);
  const hits = ui.flatMap((u: UiString) => { const w = englishLeftover(u.text, { codeOk: u.codeOk }); return w ? [{ file, line: u.line, where: u.where, text: u.text, word: w }] : []; });
  return { seen: ui.length, hits };
}
function scanConstants(file: string, source: string): { seen: number; hits: Hit[] } {
  // zh-copy 的文案模块整份扫、不放过像代码的整串（「failed」「LOW」这类写进文案会被拦）；zh-copy/server.ts 只有判定、没有文案，按常量规则扫
  const all = isZhCopy(file) && !file.endsWith("/zh-copy/server.ts");
  const strs = collectConstStrings(file, source, all ? { all: true } : { varName: /(_TEXT|_ZH)$/, fnName: /Zh$/ });
  const hits = strs.flatMap((u) => { const w = englishLeftover(u.text, { codeOk: !all }); return w ? [{ file, line: u.line, where: u.where, text: u.text, word: w }] : []; });
  return { seen: strs.length, hits };
}

console.log("━━━ 1. 新页面的组件 ━━━");
{
  let seen = 0;
  const hits: Hit[] = [];
  for (const f of componentFiles) { const r = scanComponent(f, readFileSync(f, "utf8")); seen += r.seen; hits.push(...r.hits); }
  ok(componentFiles.length >= 8 && componentFiles.includes(`${COMPONENT_DIR}/bid-page-v2.tsx`) && componentFiles.includes(`${COMPONENT_DIR}/quote-step.tsx`) && componentFiles.includes(`${COMPONENT_DIR}/documents-step.tsx`), `扫到新页面的组件（${componentFiles.length} 个文件）`, componentFiles);
  ok(seen > 150, `收集到的界面文字够多（${seen} 句；太少说明收集坏了）`);
  ok(hits.length === 0, "新页面组件的界面文字没有英文界面词", hits.map((h) => `${h.file}:${h.line} [${h.where}] ${h.text} → ${h.word}`));
}

console.log("\n━━━ 2. 新页面的文案常量与 zh-copy ━━━");
{
  let seen = 0;
  let zhSeen = 0;
  const hits: Hit[] = [];
  for (const f of libFiles) { const r = scanConstants(f, readFileSync(f, "utf8")); seen += r.seen; if (isZhCopy(f)) zhSeen += r.seen; hits.push(...r.hits); }
  ok(libFiles.some((f) => f.endsWith("/zh-copy/pro-mode.ts")) && libFiles.some((f) => f.endsWith("/sourcing/contract.ts")) && libFiles.some((f) => f.endsWith("/documents/contract.ts")), "扫到 zh-copy 与各步的 contract.ts");
  ok(seen > 400 && zhSeen > 150, `收集到的文案够多（全部 ${seen} 句，其中 zh-copy ${zhSeen} 句）`);
  ok(hits.length === 0, "文案常量与专业模式的中文文案没有英文界面词", hits.map((h) => `${h.file}:${h.line} [${h.where}] ${h.text} → ${h.word}`));
}

console.log("\n━━━ 3. 守卫自己会抓（临时副本，只在内存里改） ━━━");
{
  const qs = `${COMPONENT_DIR}/quote-step.tsx`;
  const src = readFileSync(qs, "utf8");
  const target = src.match(/>([一-龥][^<>{}\n]{1,30})</);
  if (!target) throw new Error("quote-step.tsx 里找不到一句中文 JSX 文字");
  const planted = src.replace(target[0], ">Pricing Method<");
  const r1 = scanComponent(qs, planted);
  const expectLine = src.slice(0, src.indexOf(target[0])).split("\n").length;
  ok(r1.hits.length === 1 && r1.hits[0].text === "Pricing Method" && r1.hits[0].file === qs && r1.hits[0].line === expectLine, "组件里一句写成「Pricing Method」：失败并指出文件与行号", r1.hits);
  const planted2 = src.replace(target[0], ">投标决定是不投（No-Go）<");
  const r2 = scanComponent(qs, planted2);
  ok(r2.hits.length === 1 && r2.hits[0].word === "No-Go", "写进「No-Go」（只有两个字母一段、白名单抓不到）：也失败", r2.hits);
  const sc = `${LIB_DIR}/sourcing/contract.ts`;
  const csrc = readFileSync(sc, "utf8");
  const plantedC = csrc.replace(/draft: "起草询价"/, 'draft: "Draft RFQ"');
  ok(plantedC !== csrc && scanConstants(sc, plantedC).hits.some((h) => h.text === "Draft RFQ" && h.where === "SOURCING_TEXT"), "文案常量里一句写成英文：失败并指出是哪个常量", scanConstants(sc, plantedC).hits);
  const pm = `${LIB_DIR}/zh-copy/pro-mode.ts`;
  const psrc = readFileSync(pm, "utf8");
  const plantedP = psrc.replace('costBuilderTitle: "成本明细（内部看，不给客户）"', 'costBuilderTitle: "Cost Builder"');
  ok(plantedP !== psrc && scanConstants(pm, plantedP).hits.some((h) => h.text === "Cost Builder"), "专业模式的中文文案里写回「Cost Builder」：失败");
}

console.log("\n━━━ 4. 白名单与短写法 ━━━");
{
  ok(EN_WHITELIST.every((w) => w.why.length > 6) && EN_WHITELIST.length <= 9, "白名单每项都写了来源，条数受控", EN_WHITELIST.map((w) => w.why));
  const pm = readFileSync(`${LIB_DIR}/zh-copy/pro-mode.ts`, "utf8");
  ok(scanConstants(`${LIB_DIR}/zh-copy/pro-mode.ts`, pm.replace('failed: "失败",', 'failed: "failed",')).hits.some((h) => h.text === "failed"), "zh-copy 里写成小写英文单词（「failed」）也被拦");
  const allowed = ["CAD 与 CNY", "FOB 或 DAP", "HS ≈ 9403", "HST / GST / PST", "单位 Each（个）、Box（盒）", "导出 Excel、PDF、CSV", "连接 Gmail", "AI 建议毛利率", "Section B — Optional"];
  ok(allowed.every((t) => englishLeftover(t) === null), "白名单里的写法放行（币种、贸易术语、海关编码、税名、价格表单位、文件格式、品牌、给客户的分组名）", allowed.filter((t) => englishLeftover(t) !== null));
  const blocked = ["Pricing Method", "目标 Margin", "Approved Quote V2", "提交 review", "RFQ 草稿", "投标决定是不投（No-Go）", "Go/No-Go", "Customer Quote", "按 Box 计", "ISO 代码"];
  ok(blocked.every((t) => englishLeftover(t) !== null), "附录 A 左列的写法、RFQ、No-Go 都拦下", blocked.filter((t) => englishLeftover(t) === null));
  ok(BANNED_SHORT.some((re) => re.test("No-Go")) && BANNED_SHORT.some((re) => re.test("RFQ")), "短写法单列（No-Go、RFQ）");
  ok(englishLeftover("PROCUREMENT", { codeOk: true }) === null && englishLeftover("PROCUREMENT") === "PROCUREMENT", "像代码的整串只在取值的位置放行（[…].map 里的取值）；界面位置照样拦");
}

console.log(`\n${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
