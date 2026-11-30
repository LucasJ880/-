/**
 * BIDPAGE-7 第 ③ 步「出文件」的渲染与开关关（openspec change bid-page-documents-step，spec tender/bid-page-documents）
 *
 * 服务端静态渲染（首屏用 initial 带数据）+ 源码断言；无浏览器 / 无 DB。数据全是合成的。
 * 「开关关」：改版前「一键生成文档」菜单的静态渲染与 main 上录下的 sha256 相同（录法见 documents-shared-render.tsx），
 * 改版前的页签、菜单、生成接口不引用 ③ 的新组件与新模块。
 * 运行：npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx
 */
process.env.TZ = "UTC";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DOCUMENTS_TEXT, parseGeneratedDocs, type GeneratedDoc, type PriceExportState } from "@/lib/bid-page-v2/documents/contract";
import { DocumentsStep, PriceExportOnly, type DocumentsStepProps } from "../documents-step";
import { renderLegacyGenerateMenu, sha256 } from "./documents-shared-render";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 800)}`}`);
  }
}
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

let seq = 0;
function doc(o: Partial<GeneratedDoc> & { docType: string; createdAt: string }): GeneratedDoc {
  seq += 1;
  return { id: `d${seq}`, version: 1, title: `合成文件 ${seq}`, stale: false, fileUrl: `/api/files/projects/p1/generated/f${seq}.pdf`, blobUrl: null, ...o };
}
const READY_LINE: PriceExportState = { kind: "ready", availability: { available: true, quoteId: "q_line", version: 3 } };

function render(p: Partial<DocumentsStepProps> & { initial?: DocumentsStepProps["initial"] }): string {
  return renderToStaticMarkup(<DocumentsStep projectId="p1" canViewAmounts={p.canViewAmounts ?? true} priceExport={p.priceExport ?? READY_LINE} initial={p.initial ?? { docs: [] }} />);
}
/** 一行的 HTML（data-testid="documents-row-{key}" 的 li） */
function rowOf(html: string, key: string): string {
  const start = html.indexOf(`data-testid="documents-row-${key}"`);
  if (start < 0) return "";
  const end = html.indexOf("</li>", start);
  return html.slice(start, end);
}

console.log("━━━ 1. 三组七行（规格「第 ③ 步按用途分三组」） ━━━");
{
  const html = render({});
  const groups = [...html.matchAll(/data-testid="documents-group-(\w+)"/g)].map((m) => m[1]);
  ok(groups.join() === "tenderer,supplier,internal", "三组的先后", groups);
  const t = textOf(html);
  const at = (s: string) => t.indexOf(s);
  ok(at("交给招标方") < at("发给供应商") && at("发给供应商") < at("内部用") && at("交给招标方") >= 0, "组名依次是交给招标方、发给供应商、内部用");
  const names = [...html.matchAll(/data-testid="documents-row-name">([^<]+)</g)].map((m) => m[1]);
  ok(names.join("、") === "投标文件起草、澄清问题清单、按招标方价格表导出、供应商询价单、分析师备忘录、内部项目分析、同事任务单", "七行的名称与先后", names);
  ok(!/供应商技术确认表|国内供应商简报|一键生成文档|选择生成/.test(t), "没有技术确认表、国内供应商简报两行，也不是改版前的菜单");
  ok((t.match(/还没生成/g) ?? []).length === 6 && (html.match(/data-testid="documents-generate"/g) ?? []).length === 6, "没生成过：六行文件各写「还没生成」、各有一个「生成」");
  ok(!/documents-open|documents-download|documents-history/.test(html), "没生成过：没有打开、下载，也没有「以前生成的文件」");
  ok(rowOf(html, "price_schedule").includes(DOCUMENTS_TEXT.priceTime), "价格表导出一行的时间一栏写「导出时按我方报价现算」");
  const english = t.match(/[A-Za-z]{3,}/g) ?? [];
  ok(english.length === 0, "页面文字里没有连续 3 个以上的英文字母", english);
}

console.log("\n━━━ 2. 每一行写什么（规格「每一行写名称、用途与上次生成时间」） ━━━");
{
  const html = render({
    initial: {
      docs: [
        doc({ docType: "owner_clarification", version: 1, createdAt: "2026-11-28T09:00:00.000Z", title: "RFI 问题清单（中英）" }),
        doc({ docType: "owner_clarification", version: 2, stale: true, createdAt: "2026-11-29T09:05:00.000Z", title: "RFI 问题清单（中英）" }),
      ],
    },
  });
  const row = rowOf(html, "owner_clarification");
  ok(textOf(row).includes("上次生成：2026-11-29 09:05（第 2 版）") && row.includes('data-testid="documents-row-stale"') && row.includes("可能过期（之后项目里传过新文件）"), "写最新一份的时间与版本，并标「可能过期（之后项目里传过新文件）」", textOf(row));
  ok(!/RFI/.test(textOf(html).replace(/filename=[^ ]+/g, "")) && textOf(row).includes("澄清问题清单") && textOf(row).includes("中英对照的澄清问题：英文那列核对后逐条交给招标方，中文和「为什么问」只给内部看"), "名称是固定的中文名与用途，不用记录标题（页面上没有「RFI」）");
  ok(textOf(rowOf(html, "teammate_tasks")).includes("还没生成"), "没生成过的写「还没生成」");
}

console.log("\n━━━ 3. 每一行的按钮（规格「每一行的按钮」） ━━━");
{
  const tasks = doc({ docType: "teammate_tasks", version: 1, createdAt: "2026-11-30T01:00:00.000Z", title: "同事执行任务单", fileUrl: "/api/files/projects/p1/generated/tasks.html" });
  const html = render({ initial: { docs: [tasks] } });
  const row = rowOf(html, "teammate_tasks");
  ok(row.includes(">重新生成<") && row.includes('href="/api/files/projects/p1/generated/tasks.html"') && row.includes('data-testid="documents-download"'), "生成过：重新生成、打开（指向最新一份）、下载", row);
  const dl = row.match(/data-testid="documents-download"/) ? row.match(/<a href="([^"]+)"[^>]*data-testid="documents-download"/)?.[1] ?? "" : "";
  ok(dl.includes("download=1") && /filename=[^"&]*\.html$/.test(dl.replace(/&amp;/g, "&")), "下载地址带 download=1、文件名是 .html（存成网页文件的不叫 .pdf）", dl);
  const others = ["bid_draft", "owner_clarification", "supplier_rfq", "analyst_memo", "internal_analysis"].map((k) => rowOf(html, k));
  ok(others.every((r) => r.includes(">生成<") && !r.includes("重新生成") && !r.includes("documents-open")), "其余行只有「生成」");

  const busy = render({ initial: { docs: [tasks], busy: "analyst_memo", progressZh: "第 2 轮：研究" } });
  const memo = rowOf(busy, "analyst_memo");
  ok(memo.includes("正在生成…") && textOf(memo).includes("第 2 轮：研究（要分几轮读完全文，可能需要几分钟）"), "正在生成：那一行写「正在生成…」与进度", textOf(memo));
  const buttons = [...busy.matchAll(/<button[^>]*data-testid="documents-generate"[^>]*>/g)].map((m) => m[0]);
  ok(buttons.length === 6 && buttons.every((b) => /disabled=""/.test(b)), "正在生成：所有行的生成与重新生成按钮都不可点", buttons.length);
  ok(!/disabled=""/.test([...html.matchAll(/<button[^>]*data-testid="documents-generate"[^>]*>/g)].map((m) => m[0]).join("")), "没在生成：按钮都可点");
}

console.log("\n━━━ 4. 出错说明与提醒只在那一行（规格「没生成成功时说明原因」「生成成功时带回的提醒」「投标文件起草的提醒」） ━━━");
{
  const html = render({ initial: { docs: [], messages: { supplier_rfq: { tone: "error", text: "没有已确认且属于供应商侧的要求，先在青砚「招标要求」里逐条确认后再生成询价。" } } } });
  ok(rowOf(html, "supplier_rfq").includes('role="alert"') && rowOf(html, "supplier_rfq").includes("没有已确认且属于供应商侧的要求") && (html.match(/documents-row-error/g) ?? []).length === 1, "出错说明只在出错的那一行");
  const notice = render({ initial: { docs: [], messages: { supplier_rfq: { tone: "notice", text: "有 2 条要求没有中文译文。" } } } });
  ok(rowOf(notice, "supplier_rfq").includes('role="status"') && rowOf(notice, "supplier_rfq").includes("有 2 条要求没有中文译文。") && !notice.includes('role="alert"'), "成功时带回的提醒写在那一行下方（不是出错的样子）");
  const gates = render({ initial: { docs: [], gates: { noGoZh: null, pendingAnalysisZh: "当前分析还没批准，起草会基于未确认的要求" } } });
  const draft = rowOf(gates, "bid_draft");
  ok(draft.includes("当前分析还没批准，起草会基于未确认的要求") && draft.includes('data-testid="bid-draft-gate-notes"') && !/<button[^>]*disabled=""[^>]*data-testid="documents-generate"/.test(draft), "投标文件起草一行有提醒，「生成」仍可点");
  ok(!render({ initial: { docs: [] } }).includes("bid-draft-gate-notes") && !rowOf(gates, "owner_clarification").includes("bid-draft-gate-notes"), "起草接口没给时没有提醒；别的行不挂");
}

console.log("\n━━━ 5. 金额门（规格「内部项目分析只给看得到金额的人」「看不到金额的人在 ③ 里的价格表导出」「③ 不在页面上写金额」） ━━━");
const ia1 = doc({ docType: "internal_analysis", version: 1, createdAt: "2026-11-21T08:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/ia-1.pdf" });
const ia2 = doc({ docType: "internal_analysis", version: 2, createdAt: "2026-11-25T08:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/ia-2.pdf" });
const cq = doc({ docType: "customer_quotation", version: 1, createdAt: "2026-11-26T08:00:00.000Z", title: "Quotation Q-1 Rev 0 · PDF #1", fileUrl: "/api/files/projects/p1/generated/customer-quotation-q1.pdf" });
{
  const hidden = render({ canViewAmounts: false, priceExport: { kind: "loading" }, initial: { docs: [ia1, ia2, cq] } });
  const row = rowOf(hidden, "internal_analysis");
  ok(textOf(row).includes(DOCUMENTS_TEXT.internalLocked) && DOCUMENTS_TEXT.internalLocked === "内部项目分析可能写出我方报价与中标价，只给项目负责人和有财务查看权的同事生成、查看。", "看不到金额：内部项目分析一行写那句说明");
  ok(!/documents-generate|documents-open|documents-download|documents-row-time/.test(row), "看不到金额：内部项目分析一行没有按钮与生成时间", row);
  ok(!/ia-1\.pdf|ia-2\.pdf|customer-quotation/.test(hidden) && !hidden.includes("documents-history"), "看不到金额：页面上没有这三份文件的地址，也不列进「以前生成的文件」");
  const price = rowOf(hidden, "price_schedule");
  ok(textOf(price).includes("价格表带单价与合计，只给项目负责人和有财务查看权的同事导出。") && !/\/export|documents-price-export/.test(price), "看不到金额：价格表那一行只有一句说明，没有导出按钮或地址");

  const shown = render({ canViewAmounts: true, initial: { docs: [ia1, ia2, cq] } });
  const rowShown = rowOf(shown, "internal_analysis");
  ok(rowShown.includes("重新生成") && rowShown.includes("ia-2.pdf") && textOf(rowShown).includes("第 2 版") && !rowShown.includes("documents-internal-locked"), "看得到金额：内部项目分析一行照常（最新那份）");
  const hist = shown.slice(shown.indexOf('data-testid="documents-history"'));
  ok(hist.includes("ia-1.pdf") && hist.includes("customer-quotation-q1.pdf") && textOf(hist).includes("给客户的报价单 第 1 份"), "看得到金额：旧的那份与给客户的报价单在「以前生成的文件」里", textOf(hist));

  const money = render({ canViewAmounts: true, priceExport: READY_LINE, initial: { docs: [ia1, ia2, cq] } });
  ok(!/12,345|12345|加元|毛利|成本/.test(textOf(money)), "页面文字里没有金额、币种、毛利、成本（价格表一行只写版本号）", textOf(money));
}

console.log("\n━━━ 6. 看得到金额的人在 ③ 里导出价格表（规格「看得到金额的人在 ③ 里按招标方价格表导出」） ━━━");
{
  const on = rowOf(render({ priceExport: READY_LINE }), "price_schedule");
  ok(on.includes('href="/api/projects/p1/bid-page/quotes/q_line/export"') && on.includes("download") && textOf(on).includes("我方报价第 3 版"), "可用：「导出」指向与 ② 底部相同的地址，写版本", on);
  const lumpReason = "我方报价是总价报价，没有逐行价格表可导出";
  const lump = rowOf(render({ priceExport: { kind: "ready", availability: { available: false, reasonZh: lumpReason } } }), "price_schedule");
  ok(textOf(lump).includes(lumpReason) && /<button[^>]*disabled=""[^>]*data-testid="documents-price-export-disabled"/.test(lump) && !lump.includes("/export"), "不可用：写同一句原因，「导出」不可点", lump);
  const notDecided = "报价定为我方报价后才能导出：打开一份逐行报价点「定为我方报价」（没有批准权限的点「提交给负责人」）";
  ok(textOf(rowOf(render({ priceExport: { kind: "ready", availability: { available: false, reasonZh: notDecided } } }), "price_schedule")).includes(notDecided), "没定：写 ② 那句原因");
  ok(textOf(rowOf(render({ priceExport: { kind: "loading" } }), "price_schedule")).includes("正在读取…"), "② 还在读取：正在读取…");
  ok(textOf(rowOf(render({ priceExport: { kind: "disabled" } }), "price_schedule")).includes("报价功能未开通，没有可导出的价格表。"), "报价功能未开通");
  ok(textOf(rowOf(render({ priceExport: { kind: "error" } }), "price_schedule")).includes("报价列表没加载出来，暂时不能导出，请刷新页面再试。"), "② 没加载出来：暂时不能导出、请刷新");
  const step = stripComments(read("src/components/bid-page-v2/documents-step.tsx"));
  ok(/href=\{exportHrefOf\(projectId, a\.quoteId\)\}/.test(step) && /import \{ exportHrefOf \} from "\.\/quote-step";/.test(step) && !/\/export`/.test(step), "导出地址用 ② 的同一个函数，不另拼");
}

console.log("\n━━━ 7. 以前生成的文件（规格「以前生成的文件」） ━━━");
{
  const rfqOld = doc({ docType: "supplier_rfq", version: 1, createdAt: "2026-11-20T08:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/rfq-1.pdf" });
  const rfqNew = doc({ docType: "supplier_rfq", version: 2, createdAt: "2026-11-27T08:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/rfq-2.pdf" });
  const tech = doc({ docType: "tech_confirm", version: 1, createdAt: "2026-11-10T08:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/tech.pdf" });
  const brief = doc({ docType: "china_supplier_brief", version: 1, createdAt: "2026-11-11T08:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/brief.pdf" });
  const html = render({ initial: { docs: [rfqOld, tech, cq, rfqNew, brief] } });
  const hist = html.slice(html.indexOf('data-testid="documents-history"'));
  ok(hist.startsWith('data-testid="documents-history"') && /<details[^>]*data-testid="documents-history"/.test(html) && !/<details[^>]*open/.test(html), "折叠的「以前生成的文件」", html.slice(0, 0));
  ok(textOf(hist).includes("以前生成的文件（4 份）"), "标题写份数");
  const items = [...hist.matchAll(/data-testid="documents-history-name">([^<]+)</g)].map((m) => m[1]);
  ok(items.join(" | ") === "给客户的报价单 第 1 份 · 2026-11-26 08:00 | 供应商询价单 第 1 版 · 2026-11-20 08:00 | 国内供应商简报 第 1 版 · 2026-11-11 08:00 | 供应商技术确认表 第 1 版 · 2026-11-10 08:00", "新的在前，名称是中文", items);
  ok((hist.match(/data-testid="documents-history-retired"/g) ?? []).length === 2 && (hist.match(/data-testid="documents-open"/g) ?? []).length === 4 && (hist.match(/data-testid="documents-download"/g) ?? []).length === 4, "停用两类标「已停用」；每份都能打开、下载");
  ok(rowOf(html, "supplier_rfq").includes("rfq-2.pdf") && !hist.includes("rfq-2.pdf"), "最新那份询价单在「供应商询价单」一行，不在折叠块里");
  ok(!/Quotation/.test(textOf(html).replace(/filename=[^ ]+/g, "")), "给客户的报价单用中文名，不用英文标题");
}

console.log("\n━━━ 8. 读取中与读取失败（规格「文件列表的读取与出错」） ━━━");
{
  const loading = renderToStaticMarkup(<DocumentsStep projectId="p1" canViewAmounts priceExport={READY_LINE} />);
  ok(loading.includes("正在读取文件列表…") && !loading.includes("documents-row-"), "首屏（没带数据）：正在读取文件列表…");
  const err = render({ initial: { docs: "error" } });
  ok(err.includes("文件列表没加载出来。") && err.includes('data-testid="documents-retry"') && err.includes(">重试<") && !/documents-row-|还没生成|documents-generate/.test(err), "出错：一句话与「重试」，不显示七行（不把生成过的写成还没生成）");
}

console.log("\n━━━ 8b. 审查后补的：No-Go 改写、价格表时间与去处、旧版与只给负责人和财务查看的文件、下载名、不能编辑的人的导出行 ━━━");
{
  const nogo = render({ initial: { docs: [], gates: { noGoZh: "投标决定是不投（No-Go，2026年11月19日定的）：照常可以起草，请确认是否还要准备投标文件", pendingAnalysisZh: null } } });
  ok(rowOf(nogo, "bid_draft").includes("投标决定是不投（2026年11月19日定的）：照常可以起草") && !/No-Go/.test(nogo), "起草提醒在 ③ 不写「No-Go」（共用的说法不改；日期是线上的「年月日」写法）");
  const lockedTime = (ps: PriceExportState, amounts = true) => rowOf(render({ canViewAmounts: amounts, priceExport: ps }), "price_schedule").includes("documents-row-time");
  ok(lockedTime(READY_LINE) && !lockedTime({ kind: "loading" }) && !lockedTime({ kind: "disabled" }) && !lockedTime({ kind: "error" }) && !lockedTime({ kind: "ready", availability: { available: false, reasonZh: "x" } }) && !lockedTime(READY_LINE, false), "价格表一行的时间一栏只在能导出时写");
  const reason = rowOf(render({ priceExport: { kind: "ready", availability: { available: false, reasonZh: "我方报价有新版还没定：新版定为我方报价后才能导出" } } }), "price_schedule");
  ok(textOf(reason).includes("我方报价有新版还没定：新版定为我方报价后才能导出（在「定报价」里处理）"), "不可用原因后面写去哪处理", textOf(reason));
  const hiddenReady = render({ canViewAmounts: false, priceExport: READY_LINE });
  ok(textOf(rowOf(hiddenReady, "price_schedule")).includes("价格表带单价与合计") && !/\/export|documents-price-export|我方报价第/.test(hiddenReady), "② 报来可导出、但看的人看不到金额：仍只有那句说明，没有导出地址与版本");

  const t1 = doc({ docType: "teammate_tasks", version: 1, stale: true, createdAt: "2026-11-29T01:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/t1.pdf" });
  const t2 = doc({ docType: "teammate_tasks", version: 2, createdAt: "2026-11-30T01:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/t2.pdf" });
  const html = render({ initial: { docs: [t1, t2] } });
  const hist = html.slice(html.indexOf('data-testid="documents-history"'));
  ok(textOf(hist).includes("同事任务单 第 1 版") && hist.includes(">旧版<") && !hist.includes("可能过期"), "同一类的旧版本在以前生成的文件里标「旧版」（不是「可能过期」）", textOf(hist));
  const dl = rowOf(html, "teammate_tasks").match(/<a href="([^"]+)"[^>]*data-testid="documents-download"/)?.[1]?.replace(/&amp;/g, "&") ?? "";
  ok(decodeURIComponent(dl.replace(/\+/g, " ")).includes("filename=同事任务单 第2版.pdf"), "下载的文件名是中文名 + 第几版（与那一行对得上）", dl);

  const r1 = doc({ docType: "bid_draft", version: 1, createdAt: "2026-11-20T01:00:00.000Z", title: "", fileUrl: null, restricted: true });
  const r0 = doc({ docType: "owner_clarification", version: 1, createdAt: "2026-11-19T01:00:00.000Z", title: "", fileUrl: null, restricted: true });
  const r2 = doc({ docType: "owner_clarification", version: 2, createdAt: "2026-11-28T01:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/rfi2.pdf" });
  const rh = render({ canViewAmounts: false, priceExport: { kind: "loading" }, initial: { docs: [r1, r0, r2] } });
  const draftRow = rowOf(rh, "bid_draft");
  ok(textOf(draftRow).includes("上次生成：2026-11-20 01:00（第 1 版）") && draftRow.includes("documents-row-restricted") && textOf(draftRow).includes("这一版是以前的做法生成的，可能带我方报价或成本") && draftRow.includes(">重新生成<") && !/documents-open|documents-download/.test(draftRow), "最新一份是以前做法生成、看不到金额：写时间与说明，只能重新生成，打不开、下不了", textOf(draftRow));
  const rhist = rh.slice(rh.indexOf('data-testid="documents-history"'));
  ok(textOf(rhist).includes("澄清问题清单 第 1 版") && rhist.includes("只给负责人和财务查看") && !/documents-open|documents-download/.test(rhist), "以前生成的文件里的这类：标「只给负责人和财务查看」，没有打开、下载", textOf(rhist));
  ok(rowOf(rh, "owner_clarification").includes("rfi2.pdf") && !rowOf(rh, "owner_clarification").includes("documents-row-restricted"), "新做法生成的那一版照常");
  // 纵深一层：就算记录带着地址（服务端与解析都会清掉），页面也不给打开、下载（审查交叉验证 M19）
  const leaky: GeneratedDoc = { id: "leak", docType: "bid_draft", version: 1, title: "x", stale: false, createdAt: "2026-11-20T01:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/leak.pdf", blobUrl: "/api/files/projects/p1/generated/leak.pdf", restricted: true };
  const leakyOld: GeneratedDoc = { ...leaky, id: "leak0", version: 0, createdAt: "2026-11-19T01:00:00.000Z" };
  const lh = render({ canViewAmounts: false, priceExport: { kind: "loading" }, initial: { docs: [leaky, leakyOld] } });
  ok(!lh.includes("leak.pdf") && !/documents-open|documents-download/.test(rowOf(lh, "bid_draft")), "以前做法的那一版就算带着地址，那一行与以前生成的文件里都不出打开、下载", lh.match(/leak\.pdf/g));

  const only = renderToStaticMarkup(<PriceExportOnly projectId="p1" priceExport={READY_LINE} />);
  ok(only.includes("交给招标方") && only.includes('href="/api/projects/p1/bid-page/quotes/q_line/export"') && (only.match(/<li[^>]*data-testid="documents-row-/g) ?? []).length === 1 && only.includes('data-testid="documents-row-price_schedule"') && !/documents-generate|还没生成/.test(only), "看得到金额、不能编辑的人：③ 只有价格表导出这一行（导出照常），没有生成按钮");

  // 「页面上没有金额」：给客户的报价单的 metaJson 带合计 12345，先经解析再渲染（审查 ①9）
  const parsed = parseGeneratedDocs({ documents: [{ id: "cq9", docType: "customer_quotation", version: 1, title: "Quotation Q-9 Rev 0 · PDF #1", createdAt: "2026-11-26T08:00:00.000Z", fileUrl: "/api/files/projects/p1/generated/cq9.pdf", metaJson: JSON.stringify({ total: 12345, subtotal: 12345, currency: "CAD" }) }] }) ?? [];
  const m = render({ canViewAmounts: true, priceExport: READY_LINE, initial: { docs: parsed } });
  ok(parsed.length === 1 && !/12,345|12345|加元|CAD/.test(m), "带合计的记录经解析后渲染：页面上（含属性）没有 12345 与币种", m.match(/12345|CAD/));

  const step = stripComments(read("src/components/bid-page-v2/documents-step.tsx"));
  ok(/useEffect\(\(\) => \{\s*onChangedRef\.current = onChanged;\s*\}, \[onChanged\]\);/.test(step) && /onChanged: \(\) => onChangedRef\.current\?\.\(\)/.test(step), "生成结束时用最新的汇总回调（生成要好几分钟）");
  ok(/setBusy\(docType\);\s*setProgressZh\(null\);\s*setMessages\(\{\}\);/.test(step), "开始生成时清掉各行上一次的说明");
  ok(/onClick=\{\(\) => \{ setList\(\{ kind: "loading" \}\); void reload\(\); \}\}/.test(step) && /loadGeneratedDocs\(projectId, apiFetch\),\s*apiFetch\(`\/api\/projects\/\$\{encodeURIComponent\(projectId\)\}\/bid-draft`\)/.test(step), "重试重新读列表；读列表时一并重读起草提醒（与改版前菜单一样，生成成功后也会重读）");
}

console.log("\n━━━ 9. 开关关着时改版前的页面不变（规格「开关关着时改版前的页面不变」） ━━━");
{
  // 在 main 上录下的（与本 change 动手前的菜单源码相同；录法见 documents-shared-render.tsx）
  const BASELINE: Record<string, string> = {
    menuCanManage: "7e67a6a5b47e0859d5785aef214c1e3bda70ec34a7c5cb6c72be6134967c99d9",
    menuNoManage: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  };
  const now = renderLegacyGenerateMenu();
  for (const [k, v] of Object.entries(now)) ok(sha256(v) === BASELINE[k], `改版前菜单的静态渲染与 main 相同：${k}`, sha256(v));
  ok(now.menuCanManage.includes("一键生成文档") && now.menuCanManage.includes("选择生成"), "录的是改版前菜单本身");
  ok(now.menuNoManage === "", "没有编辑权限时改版前菜单什么都不渲染（那个基线就是空串的 sha256）");
  const legacy = ["src/components/project-detail/tabs/bid-tab.tsx", "src/components/project-generate/project-generate-menu.tsx", "src/app/api/projects/[id]/generate-pdf/route.ts", "src/app/api/projects/[id]/bid-draft/route.ts", "src/lib/projects/generate/generate-docs.ts"];
  for (const f of legacy) ok(!/documents-step|bid-page-v2\/documents/.test(read(f)), `改版前的 ${f.split("/").slice(-2).join("/")} 不引用 ③ 的新组件与新模块`);
  const pageSrc = stripComments(read("src/components/bid-page-v2/bid-page-v2.tsx"));
  ok((pageSrc.match(/<DocumentsStep\b/g) ?? []).length === 1 && /documents: view\.viewer\.canGenerate \? \(/.test(pageSrc), "③ 的新组件只在新页面挂一次，且只给有编辑权限的人");
}

console.log(`\n${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
