/**
 * BIDPAGE-7 第 ③ 步「出文件」的纯逻辑（openspec change bid-page-documents-step，spec tender/bid-page-documents）
 *
 * 七行与分组、挑最新一份与「以前生成的文件」的分拣、金额门的过滤、中文名称、时间写法、下载地址（与改版前菜单同一组输入同一输出）、
 * 出错说明、成功时带回的提醒、生成流程（注入假的 fetch：请求序列、请求体、发满 12 次、请求失败）、读列表。
 * 运行：npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts
 */
process.env.TZ = "UTC";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_PDF_DOC_TYPES } from "@/lib/bid-workflow/pdf-doc-types";
import {
  AMOUNT_DOC_TYPES,
  CURATED_ERROR_CODES,
  bidDraftGatesZh,
  downloadNameOf,
  generatedDocHidden,
  historyTagZh,
  versionZh,
  DOCUMENTS_TEXT,
  DOC_GROUPS,
  DOC_GROUP_TITLES_ZH,
  DOC_ROWS,
  GENERATE_MAX_ROUNDS,
  docNameZh,
  docUrlOf,
  downloadFilenameOf,
  downloadHrefOf,
  formatGeneratedAtZh,
  generateErrorZh,
  generateThenRefresh,
  hasEnglishWord,
  historyLineZh,
  historyTitleZh,
  lastGeneratedZh,
  layoutDocuments,
  loadGeneratedDocs,
  noticesOf,
  parseGeneratedDocs,
  priceVersionZh,
  runGenerate,
  type DocsFetch,
  type GeneratedDoc,
} from "../documents/contract";
import { CHAIN_2D_CUTOFF, CHAIN_4B_CUTOFF, legacyDocMayCarryAmounts } from "../documents/amount-risk";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}${detail === undefined ? "" : ` → ${JSON.stringify(detail).slice(0, 600)}`}`);
  }
}
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let seq = 0;
function doc(o: Partial<GeneratedDoc> & { docType: string; createdAt: string }): GeneratedDoc {
  seq += 1;
  return { id: `d${seq}`, version: 1, title: `合成文件 ${seq}`, stale: false, fileUrl: `/api/files/projects/p1/generated/f${seq}.pdf`, blobUrl: null, ...o };
}

async function main() {
  console.log("━━━ 1. 三组七行（规格「第 ③ 步按用途分三组」） ━━━");
  {
    ok(JSON.stringify(DOC_GROUPS) === '["tenderer","supplier","internal"]' && DOC_GROUPS.map((g) => DOC_GROUP_TITLES_ZH[g]).join("/") === "交给招标方/发给供应商/内部用", "三组的先后与组名");
    const byGroup = DOC_GROUPS.map((g) => DOC_ROWS.filter((r) => r.group === g).map((r) => r.nameZh).join("、"));
    ok(byGroup[0] === "投标文件起草、澄清问题清单、按招标方价格表导出" && byGroup[1] === "供应商询价单" && byGroup[2] === "分析师备忘录、内部项目分析、同事任务单", "每组的行与先后", byGroup);
    const fileKeys = DOC_ROWS.map((r) => r.key).filter((k) => k !== "price_schedule");
    ok(fileKeys.length === 6 && [...fileKeys].sort().join() === [...PROJECT_PDF_DOC_TYPES].sort().join(), "六行文件正好是仍在生成的六类（不多不少）", fileKeys);
    ok(!DOC_ROWS.some((r) => /技术确认|简报|tech_confirm|china_supplier_brief/.test(`${r.key}${r.nameZh}${r.purposeZh}`)), "没有已停用的两类");
    const copy = [...DOC_ROWS.flatMap((r) => [r.nameZh, r.purposeZh]), ...Object.values(DOC_GROUP_TITLES_ZH), ...Object.values(DOCUMENTS_TEXT), priceVersionZh(3), historyTitleZh(4)];
    const english = copy.filter((t) => /[A-Za-z]{3,}/.test(t));
    ok(english.length === 0, "③ 自己写的字里没有连续 3 个以上的英文字母（含「PDF」「RFI」）", english);
    ok(!copy.some((t) => /PDF|RFI/.test(t)), "名称与说明不再写「PDF」「RFI」（附录 A：RFI → 澄清问题）");
    ok(AMOUNT_DOC_TYPES.has("internal_analysis") && AMOUNT_DOC_TYPES.has("customer_quotation") && AMOUNT_DOC_TYPES.size === 2, "金额门管的两类：内部项目分析、给客户的报价单");
  }

  console.log("\n━━━ 2. 生成记录：解析、挑最新、以前生成的文件（规格「每一行…」「以前生成的文件」「内部项目分析只给…」） ━━━");
  {
    const parsed = parseGeneratedDocs({
      documents: [
        { id: "a", docType: "teammate_tasks", version: 2, title: "同事执行任务单 v2", stale: true, createdAt: "2026-11-30T10:00:00.000Z", fileUrl: "/api/files/x.html", blobUrl: null, metaJson: '{"total":12345}' },
        { id: "b", docType: "supplier_rfq", createdAt: "not a date" },
        { docType: "supplier_rfq", createdAt: "2026-11-30T10:00:00.000Z" },
        null,
        { id: "c", docType: "analyst_memo", createdAt: "2026-11-29T10:00:00.000Z" },
      ],
    });
    ok(parsed?.length === 2 && parsed[0]!.id === "a" && parsed[1]!.id === "c", "缺 id / 类型 / 时间或时间认不出的丢掉", parsed);
    ok(!!parsed && !("metaJson" in parsed[0]!) && parsed[0]!.stale === true && parsed[1]!.version === 1 && parsed[1]!.fileUrl === null, "只留用得到的字段（不留 metaJson）；缺版本按 1、缺地址为 null", parsed);
    ok(parseGeneratedDocs(null) === null && parseGeneratedDocs({}) === null && parseGeneratedDocs({ documents: "x" }) === null && JSON.stringify(parseGeneratedDocs({ documents: [] })) === "[]", "形状不对为 null；空列表是空数组");

    const rfi1 = doc({ docType: "owner_clarification", version: 1, createdAt: "2026-11-28T09:00:00.000Z", title: "RFI 问题清单（中英）" });
    const rfi2 = doc({ docType: "owner_clarification", version: 2, stale: true, createdAt: "2026-11-29T09:05:00.000Z", title: "RFI 问题清单（中英）" });
    const rfqOld = doc({ docType: "supplier_rfq", version: 1, createdAt: "2026-11-20T08:00:00.000Z" });
    const rfqNew = doc({ docType: "supplier_rfq", version: 2, createdAt: "2026-11-27T08:00:00.000Z" });
    const tech = doc({ docType: "tech_confirm", version: 1, createdAt: "2026-11-10T08:00:00.000Z" });
    const brief = doc({ docType: "china_supplier_brief", version: 1, createdAt: "2026-11-11T08:00:00.000Z" });
    const cq = doc({ docType: "customer_quotation", version: 1, createdAt: "2026-11-26T08:00:00.000Z", title: "Quotation Q-1 Rev 0 · PDF #1" });
    const ia1 = doc({ docType: "internal_analysis", version: 1, createdAt: "2026-11-21T08:00:00.000Z" });
    const ia2 = doc({ docType: "internal_analysis", version: 2, createdAt: "2026-11-25T08:00:00.000Z" });
    const odd = doc({ docType: "something_else", createdAt: "2026-11-24T08:00:00.000Z", title: "别的文件" });
    const all = [rfi1, rfqOld, tech, rfi2, brief, cq, ia1, rfqNew, ia2, odd];

    const amounts = layoutDocuments(all, { canViewAmounts: true });
    ok(amounts.latest.owner_clarification?.id === rfi2.id && amounts.latest.supplier_rfq?.id === rfqNew.id && amounts.latest.internal_analysis?.id === ia2.id, "每类取生成时间最新的一份（与列表里的先后无关）", amounts.latest);
    ok(amounts.history.map((d) => d.id).join() === [rfi1, cq, odd, ia1, rfqOld, brief, tech].map((d) => d.id).join(), "以前生成的文件：其余记录按生成时间从新到旧（旧版本、停用两类、给客户的报价单、认不出的）", amounts.history.map((d) => d.docType));
    const hidden = layoutDocuments(all, { canViewAmounts: false });
    ok(!hidden.latest.internal_analysis && !hidden.history.some((d) => d.docType === "internal_analysis" || d.docType === "customer_quotation"), "看不到金额：内部项目分析与给客户的报价单一份都不在（行里也不在）", hidden);
    ok(hidden.latest.supplier_rfq?.id === rfqNew.id && hidden.history.some((d) => d.id === tech.id), "看不到金额：其它类照常");
    const tie = layoutDocuments([doc({ docType: "teammate_tasks", version: 1, createdAt: "2026-11-30T00:00:00.000Z" }), doc({ docType: "teammate_tasks", version: 3, createdAt: "2026-11-30T00:00:00.000Z" })], { canViewAmounts: true });
    ok(tie.latest.teammate_tasks?.version === 3 && tie.history[0]?.version === 1, "生成时间相同：版本大的算最新", tie);
    const sample = [rfqOld, rfqNew, tech, brief, cq];
    const h = layoutDocuments(sample, { canViewAmounts: true }).history;
    ok(h.length === 4 && h.map((d) => docNameZh(d)).join("、") === "给客户的报价单、供应商询价单、国内供应商简报、供应商技术确认表", "规格场景「旧版本与已停用的文件」：4 份，新的在前，名称是中文", h.map((d) => docNameZh(d)));
    ok(historyTitleZh(h.length) === "以前生成的文件（4 份）", "折叠块的标题");

    ok(docNameZh(rfi2) === "澄清问题清单" && docNameZh({ docType: "bid_draft", title: "投标文件起草（英文提交稿 + 中文审阅注） v1" }) === "投标文件起草", "六类用固定的中文名，不用记录标题（标题里的 RFI 不上页面）");
    ok(docNameZh(odd) === "别的文件" && docNameZh({ docType: "x", title: "" }) === "生成的文件", "认不出的类型用标题；没有标题写「生成的文件」");
  }

  console.log("\n━━━ 3. 时间与版本的写法 ━━━");
  {
    ok(formatGeneratedAtZh("2026-11-29T09:05:00.000Z") === "2026-11-29 09:05" && formatGeneratedAtZh("2026-01-02T03:04:59.000Z") === "2026-01-02 03:04", "年-月-日 时:分（浏览器本地时间；测试按 UTC）");
    ok(formatGeneratedAtZh("not a date") === "—", "认不出的时间写「—」");
    const d = doc({ docType: "owner_clarification", version: 2, createdAt: "2026-11-29T09:05:00.000Z" });
    ok(lastGeneratedZh(d) === "上次生成：2026-11-29 09:05（第 2 版）" && lastGeneratedZh(null) === "还没生成" && lastGeneratedZh(undefined) === "还没生成", "上次生成：…（第 N 版）/ 还没生成");
    ok(historyLineZh(doc({ docType: "tech_confirm", version: 1, createdAt: "2026-11-10T08:00:00.000Z" })) === "供应商技术确认表 第 1 版 · 2026-11-10 08:00", "以前生成的文件每一份的写法");
    ok(priceVersionZh(3) === "我方报价第 3 版", "价格表导出写版本");
  }

  console.log("\n━━━ 4. 打开与下载地址：与改版前菜单同一写法（规格「每一行的按钮」） ━━━");
  {
    // 从改版前菜单的源码里取出 withDownloadParam，去掉类型后执行，与新函数逐例比对
    const menu = read("src/components/project-generate/project-generate-menu.tsx");
    const start = menu.indexOf("function withDownloadParam(url: string, filename: string): string {");
    let depth = 0;
    let end = -1;
    for (let i = menu.indexOf("{", start); i < menu.length; i++) {
      if (menu[i] === "{") depth++;
      else if (menu[i] === "}" && --depth === 0) {
        end = i + 1;
        break;
      }
    }
    ok(start > 0 && end > start, "改版前菜单里的下载地址函数还在");
    const legacySrc = menu.slice(start, end).replace("function withDownloadParam(url: string, filename: string): string {", "function withDownloadParam(url, filename) {");
    const legacy = new Function(`${legacySrc}; return withDownloadParam;`)() as (url: string, filename: string) => string;
    const cases: Array<[string, string]> = [
      ["/api/files/projects/p1/generated/a.pdf", "同事执行任务单 v1.pdf"],
      ["/api/files/projects/p1/generated/a.html", "同事执行任务单 v1.pdf"],
      ["/api/files/projects/p1/generated/a.HTM", "内部投标决策备忘录"],
      ["/api/files/x.pdf?v=2", "投标分析师备忘录.pdf"],
      ["https://files.example.test/b.html", "RFI 问题清单（中英）"],
      ["http://[bad", "坏地址"],
    ];
    for (const [url, filename] of cases) ok(downloadHrefOf(url, filename) === legacy(url, filename), `同一输入同一输出：${url}`, [downloadHrefOf(url, filename), legacy(url, filename)]);
    ok(downloadHrefOf("/api/files/projects/p1/generated/a.html", "同事执行任务单 v1.pdf").includes("download=1") && /filename=%E5%90%8C%E4%BA%8B.*\.html$/.test(downloadHrefOf("/api/files/projects/p1/generated/a.html", "同事执行任务单 v1.pdf")), "存成网页文件的下载名是 .html，不叫 .pdf");
    ok(downloadFilenameOf("同事执行任务单 v1") === "同事执行任务单 v1.pdf" && downloadFilenameOf("a.pdf") === "a.pdf", "下载文件名与菜单同一取法");
    ok(docUrlOf({ fileUrl: "/f", blobUrl: "/b" }) === "/f" && docUrlOf({ fileUrl: null, blobUrl: "/b" }) === "/b" && docUrlOf({ fileUrl: "", blobUrl: null }) === null, "打开地址：先文件地址、再存储地址");
  }

  console.log("\n━━━ 5. 没生成成功时的说明（规格「没生成成功时说明原因」） ━━━");
  {
    ok(generateErrorZh(403, { error: "无权限" }) === DOCUMENTS_TEXT.noPermission && DOCUMENTS_TEXT.noPermission === "生成文件需要项目编辑权限，请找项目负责人。", "403 → 要项目编辑权限");
    ok(generateErrorZh(500, { error: "先完成标书分析（REVIEW_REQUIRED/APPROVED）再生成分析师备忘录" }) === "先在「招标要求」完成招标分析（等待审核或已批准都可以），再生成分析师备忘录。", "缺招标分析 → 固定的中文句子（招标要求页上的叫法「等待审核」）");
    ok(generateErrorZh(500, { error: "该分析没有已解析的页级文本（请先完成标书分析）" }) === "招标文件还没有可读的文字，先在「招标要求」确认文件已解析、招标分析已完成，再生成分析师备忘录。", "备忘录没有可读的文字 → 固定句（不写「页级文本」）");
    ok(generateErrorZh(500, { error: "尚无已完成的分析，无法起草" }) === "先在「招标要求」完成招标分析（等待审核或已批准都可以），再起草投标文件。", "起草缺分析 → 固定句，写清去哪");
    ok(generateErrorZh(500, { error: "服务器内部错误" }) === DOCUMENTS_TEXT.genericError, "「服务器内部错误」→ 兜底句");
    // 招标身份命中：位置带「要求 GEN-003」这类编号，按错误码原样写（审查 ②2 / ⑥5）
    const leak = "供应商侧文件含招标身份信息（命中：采购方名称·要求 GEN-003），未生成。";
    ok(generateErrorZh(422, { error: leak, errorCode: "IDENTITY_LEAK" }) === leak, "招标身份命中（编号里有字母）→ 按错误码原样写，不换成「请稍后再试」");
    ok(generateErrorZh(422, { error: leak }) === DOCUMENTS_TEXT.genericError && generateErrorZh(500, { error: "Prisma error P2002", errorCode: "SOMETHING" }) === DOCUMENTS_TEXT.genericError, "不认识的错误码不放行：带英文照样换兜底句");
    ok(["IDENTITY_LEAK", "NO_CONFIRMED_REQUIREMENTS", "SENSITIVE_LEAK", "RFQ_SHEET_RENDER_FAILED", "RFQ_SHEET_TOO_LARGE", "DOC_TYPE_RETIRED"].every((c) => CURATED_ERROR_CODES.has(c)) && CURATED_ERROR_CODES.size === 6, "放行的错误码就这六种（说明都是写给人看的中文）");
    ok(generateErrorZh(422, { error: "", errorCode: "IDENTITY_LEAK" }) === DOCUMENTS_TEXT.genericError, "放行的错误码但没有说明 → 兜底句");
    const big = "询价单 PDF 超过 5 MB，没有保存。通常是要问供应商的已确认要求太多，请联系管理员处理。";
    ok(generateErrorZh(422, { error: big, errorCode: "RFQ_SHEET_TOO_LARGE" }) === big, "说明里只有「PDF」「MB」→ 原样");
    ok(generateErrorZh(400, { error: "「供应商技术确认表」已停用，请改用「供应商询价单 PDF」。之前生成的文件仍可在列表里打开、下载。", errorCode: "DOC_TYPE_RETIRED" }).startsWith("「供应商技术确认表」已停用"), "中文说明原样");
    ok(generateErrorZh(500, { error: "Cannot read properties of undefined (reading 'x')" }) === DOCUMENTS_TEXT.genericError, "英文报错 → 兜底句");
    ok(generateErrorZh(400, { error: "docType 无效" }) === DOCUMENTS_TEXT.genericError, "带英文代码的说明 → 兜底句");
    ok(generateErrorZh(500, null) === DOCUMENTS_TEXT.genericError && generateErrorZh(null, undefined) === DOCUMENTS_TEXT.genericError && generateErrorZh(500, { error: "  " }) === DOCUMENTS_TEXT.genericError, "没有说明 → 兜底句");
    ok(DOCUMENTS_TEXT.genericError === "没有生成成功，请稍后再试；一直不行请联系管理员。", "兜底句的写法");
    ok(hasEnglishWord("abc") && !hasEnglishWord("PDF 5 MB") && hasEnglishWord("PDFs") === false && hasEnglishWord("RFI 问题"), "英文判定：连续 3 个以上字母，「PDF」不算");
  }

  console.log("\n━━━ 6. 成功时带回的提醒（规格「生成成功时带回的提醒」） ━━━");
  {
    ok(noticesOf({ document: {}, notices: ["有 2 条要求没有中文译文。"] }) === "有 2 条要求没有中文译文。", "一组字符串 → 写出");
    ok(noticesOf({ notices: ["甲。", " ", "乙。"] }) === "甲。 乙。", "多句用空格连起来，空的去掉");
    ok(noticesOf({ document: {} }) === null && noticesOf({ notices: "x" }) === null && noticesOf({ notices: ["x", 1] }) === null && noticesOf({ notices: [] }) === null && noticesOf(null) === null, "不带 / 不是一组字符串 → 不写");
  }

  console.log("\n━━━ 7. 生成流程（规格「生成照旧走既有接口」，注入假的 fetch） ━━━");
  {
    type Call = { url: string; init?: RequestInit };
    const fakeFetch = (responses: Array<{ status: number; body: unknown } | "throw">) => {
      const calls: Call[] = [];
      let i = 0;
      const f: DocsFetch = async (url, init) => {
        calls.push({ url, init });
        const r = responses[Math.min(i++, responses.length - 1)]!;
        if (r === "throw") throw new Error("network");
        return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body };
      };
      return { f, calls };
    };

    // 多轮：前两次「还在进行」，第三次成功
    {
      const { f, calls } = fakeFetch([
        { status: 200, body: { inProgress: true, statusZh: "第 1 轮：深读" } },
        { status: 200, body: { inProgress: true } },
        { status: 200, body: { document: { id: "x" } } },
      ]);
      const progress: string[] = [];
      let reloads = 0;
      let changed = 0;
      const out = await generateThenRefresh({ projectId: "p1", docType: "analyst_memo", fetchImpl: f, onProgress: (z) => progress.push(z), reload: async () => void reloads++, onChanged: () => void changed++ });
      ok(out.ok === true && calls.length === 3, "一共发了三次，最后成功", { out, n: calls.length });
      ok(calls.every((c) => c.url === "/api/projects/p1/generate-pdf" && c.init?.method === "POST" && c.init?.body === '{"docType":"analyst_memo"}' && (c.init?.headers as Record<string, string>)["Content-Type"] === "application/json"), "每次都是 POST 既有生成接口，请求体只有 docType（与改版前菜单相同）", calls);
      ok(progress.join("|") === `第 1 轮：深读|${DOCUMENTS_TEXT.progressDefault}`, "还在进行时报进度（没给进度用默认那句）", progress);
      ok(reloads === 1 && changed === 1, "成功后读一次列表、请求一次页面汇总", { reloads, changed });
      ok(DOCUMENTS_TEXT.progressSuffix === "（要分几轮读完全文，可能需要几分钟）" && DOCUMENTS_TEXT.progressDefault === "多轮推理进行中…", "进度后缀写直白（审查 ⑥e）；默认句与改版前菜单相同");
    }
    // 发满 12 次
    {
      const { f, calls } = fakeFetch([{ status: 200, body: { inProgress: true, statusZh: "进行中" } }]);
      let reloads = 0;
      let changed = 0;
      const out = await generateThenRefresh({ projectId: "p1", docType: "analyst_memo", fetchImpl: f, reload: async () => void reloads++, onChanged: () => void changed++ });
      ok(GENERATE_MAX_ROUNDS === 12 && calls.length === 12, "发满 12 次后停下", calls.length);
      ok(!out.ok && out.messageZh === "这次还没生成完。再点一次按钮会接着上次的进度做，不会从头来。" && reloads === 0 && changed === 0, "写「这次还没生成完。再点一次按钮会接着上次的进度做…」，不读列表、不请求汇总", out);
    }
    // 失败与请求失败
    {
      const { f } = fakeFetch([{ status: 422, body: { error: "没有已确认且属于供应商侧的要求，先在青砚「招标要求」里逐条确认后再生成询价。", errorCode: "NO_CONFIRMED_REQUIREMENTS" } }]);
      let changed = 0;
      const out = await generateThenRefresh({ projectId: "p1", docType: "supplier_rfq", fetchImpl: f, reload: async () => undefined, onChanged: () => void changed++ });
      ok(!out.ok && out.messageZh.startsWith("没有已确认且属于供应商侧的要求") && changed === 0, "422 的中文说明原样带回，不请求汇总", out);
      const { f: boom } = fakeFetch(["throw"]);
      const out2 = await runGenerate("p1", "teammate_tasks", boom);
      ok(!out2.ok && out2.messageZh === DOCUMENTS_TEXT.genericError, "请求本身失败 → 兜底句", out2);
      const { f: bad } = fakeFetch([{ status: 500, body: "not json" }]);
      const out3 = await runGenerate("p1", "teammate_tasks", bad);
      ok(!out3.ok && out3.messageZh === DOCUMENTS_TEXT.genericError, "500 没有说明 → 兜底句", out3);
      const { f: withNotice } = fakeFetch([{ status: 200, body: { document: { id: "y" }, notices: ["有 2 条要求没有中文译文。"] } }]);
      const out4 = await runGenerate("p1", "supplier_rfq", withNotice);
      ok(out4.ok && out4.notice === "有 2 条要求没有中文译文。", "成功时带回的提醒交给那一行", out4);
      const { f: plain, calls } = fakeFetch([{ status: 200, body: { document: { id: "z" } } }]);
      const out5 = await runGenerate("p 1", "teammate_tasks", plain);
      ok(out5.ok && out5.notice === null && calls.length === 1 && calls[0]!.url === "/api/projects/p%201/generate-pdf", "一次就成功：只发一次；项目 id 编码", { out5, calls });
    }
    // 读列表
    {
      const { f, calls } = fakeFetch([{ status: 200, body: { documents: [{ id: "a", docType: "teammate_tasks", createdAt: "2026-11-30T00:00:00.000Z" }] } }]);
      const docs = await loadGeneratedDocs("p1", f);
      ok(docs?.length === 1 && calls[0]!.url === "/api/projects/p1/bid-page/documents" && (calls[0]!.init?.method ?? "GET") === "GET" && calls[0]!.init?.cache === "no-store", "读列表：GET 新页面自己的列表接口、不缓存");
      ok((await loadGeneratedDocs("p1", fakeFetch([{ status: 500, body: { error: "x" } }]).f)) === null && (await loadGeneratedDocs("p1", fakeFetch(["throw"]).f)) === null && (await loadGeneratedDocs("p1", fakeFetch([{ status: 200, body: { nope: 1 } }]).f)) === null, "出错 / 请求失败 / 形状不对 → null（页面写「文件列表没读出来」）");
    }
  }

  console.log("\n━━━ 8. 源码 ━━━");
  {
    const src = read("src/lib/bid-page-v2/documents/contract.ts");
    const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    ok(imports.join() === "@/lib/bid-workflow/pdf-doc-types,@/lib/projects/generate/legacy-doc-filter,@/lib/bid-page-v2/quote-line/contract,@/lib/bid-page-v2/zh-copy/rewrite" && /^import type \{ ExportAvailability \}/m.test(src), "只引停用类型表、乱码件判定（都是纯函数、没有引用）、一个类型与 No-Go 改写（BIDPAGE-8 挪到 zh-copy 共用）：能进浏览器", imports);
    const rw = read("src/lib/bid-page-v2/zh-copy/rewrite.ts");
    const rwImports = [...rw.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    const lb = read("src/lib/bid-page-v2/zh-copy/labels.ts");
    ok(rwImports.join() === "./labels" && [...lb.matchAll(/^import (type )?.* from "([^"]+)";$/gm)].every((m) => m[1] === "type ") && [...lb.matchAll(/^export \{[^}]*\} from "([^"]+)";$/gm)].map((m) => m[1]).join() === "../quote-line/contract", "No-Go 改写所在的模块只引中文标签表；标签表只引类型、转出 quote-line/contract 的币种写法（② 的前端本来就在用）：能进浏览器", rwImports);
    ok(!/^import /m.test(read("src/lib/projects/generate/legacy-doc-filter.ts")) && !/^import /m.test(read("src/lib/bid-workflow/pdf-doc-types.ts")), "那两个模块自己不引任何东西");
    ok(!/server-only|@\/lib\/db|node:/.test(stripComments(src)), "不引服务端模块");
    // 新接口：开关 / 名单 / 招投标项目的 404 在读任何生成记录、算金额门之前（审查交叉验证 M04：隔离库测试抓不到「先读后判」）
    const route = stripComments(read("src/app/api/projects/[id]/bid-page/documents/route.ts"));
    const iGuard = route.indexOf("const access = await requireProjectWriteAccess(request, projectId);");
    const iCheck = route.indexOf("if (access instanceof NextResponse) return access;");
    const i404 = route.indexOf("status: 404");
    const iAmounts = route.indexOf("canViewSourcingAmounts(access, orgId)");
    const iLoad = route.indexOf("loadDocumentsList(");
    ok(iGuard > 0 && iCheck > iGuard && i404 > iCheck && iAmounts > i404 && iLoad > iAmounts && (route.match(/loadDocumentsList\(/g) ?? []).length === 1 && (route.match(/db\./g) ?? []).length === 0, "新接口：先项目写权限并紧接着判结果 → 开关 / 名单 / 招投标项目 404 → 才算金额门、读记录（只读一处，路由里不直接碰库）", { iGuard, iCheck, i404, iAmounts, iLoad });
    const step = stripComments(read("src/components/bid-page-v2/documents-step.tsx"));
    ok(!/ProjectGenerateMenu|project-generate-menu/.test(step) && /<BidDraftGateNotes gates=\{props\.gates\} \/>/.test(step), "③ 的组件不挂改版前的菜单；投标文件起草的提醒用既有的同一个组件");
    ok(/generateThenRefresh\(\{ projectId, docType, fetchImpl: apiFetch/.test(step) && /loadGeneratedDocs\(projectId, apiFetch\)/.test(step), "组件的生成与读列表用这里测过的函数（带 401 跳登录的 apiFetch）");
    ok(/disabled=\{!!busy\}/.test(step), "正在生成时所有生成按钮不可点");
  }

  console.log("\n━━━ 9. 审查后补的：旧版标记、序号、下载名、存成网页文件、起草提醒、以前做法的文件、本地时间 ━━━");
  {
    ok(historyTagZh({ docType: "teammate_tasks", stale: true }) === "旧版" && historyTagZh({ docType: "tech_confirm", stale: true }) === "已停用" && historyTagZh({ docType: "customer_quotation", stale: true }) === "可能过期" && historyTagZh({ docType: "customer_quotation", stale: false }) === null, "以前生成的文件的标记：六类的旧版本写「旧版」、停用两类「已停用」、其余过期的「可能过期」");
    ok(historyTagZh({ docType: "bid_draft", stale: false, restricted: true }) === "只给负责人和财务查看", "以前做法生成、看不到金额的人打不开的：标「只给负责人和财务查看」");
    ok(DOCUMENTS_TEXT.staleLatest === "可能过期（之后项目里传过新文件）", "最新一份过期时写清原因（项目里传过新文件）");
    ok(versionZh({ docType: "customer_quotation", version: 4 }) === "第 4 份" && versionZh({ docType: "supplier_rfq", version: 4 }) === "第 4 版", "给客户的报价单写「第 N 份」（是本项目第几份报价单文件，不是报价的版本）");
    ok(downloadNameOf({ docType: "owner_clarification", title: "RFI 问题清单（中英） v2", version: 2 }) === "澄清问题清单 第2版.pdf" && downloadNameOf({ docType: "customer_quotation", title: "Quotation Q-1 Rev 0 · PDF #1", version: 1 }) === "给客户的报价单 第1份.pdf" && downloadNameOf({ docType: "tech_confirm", title: "x", version: 1 }) === "供应商技术确认表 第1版.pdf", "下载的文件名用中文名 + 第几版（与那一行对得上）");
    ok(downloadNameOf({ docType: "something_else", title: "别的文件", version: 1 }) === "别的文件.pdf" && downloadNameOf({ docType: "something_else", title: "", version: 1 }) === "生成的文件.pdf", "认不出的类型用标题");
    ok(generatedDocHidden({ document: { metaJson: JSON.stringify({ renderMode: "html_fallback:chromium_unavailable" }), blobUrl: "/x.html" } }) === true && generatedDocHidden({ document: { metaJson: JSON.stringify({ renderMode: "chromium_pdf" }), blobUrl: "/x.pdf" } }) === false && generatedDocHidden({}) === false && generatedDocHidden(null) === false, "成功响应里那份会不会被列表滤掉：与列表同一个判定");
    const fb = await runGenerate("p1", "teammate_tasks", async () => ({ status: 200, ok: true, json: async () => ({ document: { id: "z", metaJson: JSON.stringify({ renderMode: "html_fallback:x" }), blobUrl: "/f.html" }, notices: ["另一句。"] }) }));
    ok(fb.ok && fb.notice === `${DOCUMENTS_TEXT.fallbackHidden} 另一句。`, "存成了网页文件：成功，但那一行写明这一份不在列表里、再生成一次（提醒排在前面）", fb);
    ok(!/[A-Za-z]{3,}/.test(DOCUMENTS_TEXT.fallbackHidden.replace(/PDF/g, "")), "这句没有英文");
    // 线上的写法：日期是 zh-CN 的「年月日」（tender-decision-gates/gates.ts 的 dayInZone）
    const g1 = bidDraftGatesZh({ noGoZh: "投标决定是不投（No-Go，2026年11月19日定的）：照常可以起草，请确认是否还要准备投标文件", pendingAnalysisZh: null });
    const g2 = bidDraftGatesZh({ noGoZh: "投标决定是不投（No-Go）：照常可以起草，请确认是否还要准备投标文件", pendingAnalysisZh: "当前分析还没批准，起草会基于未确认的要求" });
    ok(g1?.noGoZh === "投标决定是不投（2026年11月19日定的）：照常可以起草，请确认是否还要准备投标文件" && g2?.noGoZh === "投标决定是不投：照常可以起草，请确认是否还要准备投标文件" && g2?.pendingAnalysisZh === "当前分析还没批准，起草会基于未确认的要求", "起草提醒在 ③ 不写「No-Go」（有日期 / 没日期），另一条原样", [g1, g2]);
    ok(bidDraftGatesZh(undefined) === undefined && bidDraftGatesZh({ noGoZh: null, pendingAnalysisZh: null })?.noGoZh === null, "没有提醒时原样");
    const restricted = parseGeneratedDocs({ documents: [{ id: "r", docType: "bid_draft", version: 1, createdAt: "2026-11-20T00:00:00.000Z", restricted: true, title: "", fileUrl: "/should-not-keep", blobUrl: "/x" }] });
    ok(restricted?.[0]?.restricted === true && restricted[0]!.fileUrl === null && restricted[0]!.blobUrl === null, "以前做法生成、只给类型与时间的那份：解析后没有地址（就算接口给了也不留）", restricted);
    // 以前做法生成、可能带金额（审查 ③1）
    const at = (iso: string) => new Date(iso);
    ok(legacyDocMayCarryAmounts({ docType: "analyst_memo", createdAt: at("2026-08-25T00:00:00Z"), metaJson: JSON.stringify({ conclusionVersion: "tender-analyst-memo/v1" }) }) && !legacyDocMayCarryAmounts({ docType: "analyst_memo", createdAt: at("2026-08-25T00:00:00Z"), metaJson: JSON.stringify({ conclusionVersion: "analyst_memo_v2" }) }), "分析师备忘录：只认 v1");
    ok(legacyDocMayCarryAmounts({ docType: "supplier_rfq", createdAt: at("2026-11-19T00:00:00Z"), metaJson: "{}" }) && legacyDocMayCarryAmounts({ docType: "tech_confirm", createdAt: at("2026-11-20T00:00:00Z"), metaJson: null }) && !legacyDocMayCarryAmounts({ docType: "supplier_rfq", createdAt: at("2026-11-19T00:00:00Z"), metaJson: JSON.stringify({ conclusionVersion: "analyst_synthesis_v1" }) }) && !legacyDocMayCarryAmounts({ docType: "supplier_rfq", createdAt: at("2026-11-25T00:00:00Z"), metaJson: JSON.stringify({ conclusionVersion: "rfq_sheet_v1" }) }), "询价单 / 技术确认表：CHAIN-4b 部署前、不是分析综合那一版的才算");
    ok(legacyDocMayCarryAmounts({ docType: "owner_clarification", createdAt: at("2026-11-23T12:00:00Z"), metaJson: null }) && legacyDocMayCarryAmounts({ docType: "bid_draft", createdAt: at("2026-11-01T00:00:00Z"), metaJson: null }) && !legacyDocMayCarryAmounts({ docType: "bid_draft", createdAt: at("2026-11-24T00:00:00Z"), metaJson: null }), "澄清问题清单 / 起草稿：CHAIN-2d 部署前的才算");
    ok(!["internal_analysis", "teammate_tasks", "customer_quotation", "china_supplier_brief"].some((t) => legacyDocMayCarryAmounts({ docType: t, createdAt: at("2026-01-01T00:00:00Z"), metaJson: null })), "其余类型不按这条（内部项目分析与给客户的报价单整类另挡；任务单历来不拼项目上下文）");
    ok(CHAIN_4B_CUTOFF.toISOString() === "2026-11-20T00:26:27.000Z" && CHAIN_2D_CUTOFF.toISOString() === "2026-11-23T16:48:31.000Z", "截止时间 = 合并时间（#522 2026-11-19 18:26:27 UTC、#538 2026-11-23 10:48:31 UTC）再加 6 小时");
    // 浏览器本地时间：换一个时区跑同一个函数（审查 ②6：测试固定了 UTC，本地时间没被测到）
    const out = execFileSync(process.execPath, ["--import", "tsx", "-e", `import("${join(process.cwd(), "src/lib/bid-page-v2/documents/contract.ts").replace(/\\/g, "/")}").then((m) => console.log((m.formatGeneratedAtZh ?? m.default.formatGeneratedAtZh)("2026-11-29T09:05:00.000Z")))`], { env: { ...process.env, TZ: "Asia/Shanghai" }, encoding: "utf8" }).trim();
    ok(out === "2026-11-29 17:05", "上海时区下写本地时间 17:05（不是 UTC 的 09:05）", out);
  }

  console.log(`\n${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
