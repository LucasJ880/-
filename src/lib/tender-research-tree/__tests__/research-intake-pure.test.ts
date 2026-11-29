/**
 * TREE-6 一键送页：纯函数（网址清洗、三种方式的校验、文件头、PDF 文字层、补页页面收到的消息、书签小工具的代码、核对「人工提供，
 * 未复读」的状态与优先级、官方网址例外、补页不作印证、分叉规则「有补页的第二波照跑」、记录与游标、源码扫描）。
 * 无 DB、无网络：npx tsx src/lib/tender-research-tree/__tests__/research-intake-pure.test.ts
 */

import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  INTAKE_BRANCH_KEYS,
  INTAKE_BRANCH_LABEL_ZH,
  INTAKE_LIMITS,
  INTAKE_MESSAGE_TYPE,
  INTAKE_READY_TYPE,
  INTAKE_TEXT_ZH,
  bookmarkletCode,
  cleanIntakeFileName,
  cleanIntakeTitle,
  cleanIntakeUrl,
  intakePagePhaseOf,
  isCredentialParamName,
  isIntakeBranchKey,
  isIntakeFileUrl,
  optionalIntakeUrl,
  parseIntakeMessage,
  pdfIntakeText,
  sniffIntakeFile,
  validateIntakeFile,
  validatePasteIntake,
  validateTranscription,
} from "../intake-pure";
import { BRANCH_DEFS, RESEARCH_STEP_IDS, decideWave2Full, decideWave2Relaxed, factKey, withIntakePages, INTAKE_RUN_REASON_ZH } from "../fork-rules";
import { VERIFY_STATUS_ZH, checkManualText, finalVerdicts, manualReasonZh, statusRank, verifyItemsFrom, type RereadCheck, type VerifyItem } from "../verify";
import { assembleRecords } from "../awards";
import { restoreCursorState } from "../cursor";
import { RESEARCH_HANDOFF_VERSION, type FoundFact, type IntakeRef, type ResearchHandoffV1 } from "../types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 2000) : "");
  }
}

/* ───────────────────────────── 支与上限 ───────────────────────────── */

console.log("\n[收补页的四支]");
{
  ok(
    JSON.stringify([...INTAKE_BRANCH_KEYS]) === JSON.stringify([RESEARCH_STEP_IDS.priorAwards, RESEARCH_STEP_IDS.similar, RESEARCH_STEP_IDS.wave2Full, RESEARCH_STEP_IDS.wave2Relaxed]),
    "收补页的是往期同标、同类项目、补查、放宽条件四支（与分支定义一致）",
  );
  ok(INTAKE_BRANCH_KEYS.every((k) => INTAKE_BRANCH_LABEL_ZH[k] === BRANCH_DEFS[k].labelZh), "四支的中文名与分支定义一致（补页页面在浏览器里用）");
  ok(!isIntakeBranchKey(RESEARCH_STEP_IDS.clauses) && !isIntakeBranchKey(RESEARCH_STEP_IDS.verify) && !isIntakeBranchKey("research_trunk"), "条款、核对、树干不收补页");
  ok(INTAKE_LIMITS.PER_BRANCH === 5 && INTAKE_LIMITS.PER_PROJECT === 20 && INTAKE_LIMITS.PAGES_PER_BRANCH_RUN === 5, "每支 5 页、每个项目 20 页、一支开跑时读 5 页");
}

/* ───────────────────────────── 网址清洗 ───────────────────────────── */

console.log("\n[网址的清洗（D9）]");
{
  const a = cleanIntakeUrl("https://portal.example.ca/award?id=77&sessionid=abc#top");
  ok(a.ok && a.url === "https://portal.example.ca/award?id=77" && a.cleaned, "带会话号的网址：去掉 sessionid 与 # 之后的部分，记下去掉过", a);
  const b = cleanIntakeUrl("https://bids.example.ca/app;jsessionid=ABC123/notice?ID=5&Token=x&SIG=y&code=1&state=2&keyword=bins");
  ok(b.ok && b.url === "https://bids.example.ca/app/notice?ID=5&keyword=bins" && b.cleaned, "路径里的 ;jsessionid=、大小写不同的 Token / SIG、code、state 都去掉；keyword 与 ID 留着", b);
  const c = cleanIntakeUrl("https://city.example.ca/award?id=9#section-2");
  ok(c.ok && c.url === "https://city.example.ca/award?id=9" && !c.cleaned, "只有普通锚点：去掉但不算「像登录凭证」", c);
  const d = cleanIntakeUrl("https://app.example.com/cb#access_token=abc&expires_in=3600");
  ok(d.ok && d.url === "https://app.example.com/cb" && d.cleaned, "# 后面带 access_token：去掉并记下去掉过", d);
  ok(["access_token", "PHPSESSID", "x-amz-signature", "api_key", "AuthToken", "pwd", "ticket", "jwt", "sid", "SAMLResponse"].every(isCredentialParamName), "像凭证的参数名（各种写法）都认得出");
  ok(!["id", "keyword", "author", "page", "lang", "notice", "q"].some(isCredentialParamName), "普通参数名不当凭证（公告号常在 ?id= 里）");
  const e = cleanIntakeUrl("https://user:pass@example.ca/x");
  ok(!e.ok && e.reasonZh === INTAKE_TEXT_ZH.urlHasCredentials, "带用户名密码的网址不收", e);
  ok(["javascript:alert(1)", "ftp://x.ca/a", "data:text/html,x", "/relative", "file:///etc/passwd", "https://exa mple.ca/x"].every((u) => !cleanIntakeUrl(u).ok), "只收 http / https（别的协议、相对地址、带空白的都不收）");
  ok(!cleanIntakeUrl(`https://example.ca/${"a".repeat(2100)}`).ok && cleanIntakeUrl(`https://example.ca/${"a".repeat(1900)}`).ok, "不超过 2 048 字");
  ok(!cleanIntakeUrl("").ok && !cleanIntakeUrl(null).ok, "粘贴必须有网址");
  const o = optionalIntakeUrl("");
  ok(o.ok && o.url === null && !optionalIntakeUrl("javascript:x").ok, "截图与 PDF 的网址可以不填，填了照样清洗");
}

/* ───────────────────────────── 三种方式 ───────────────────────────── */

console.log("\n[三种方式的校验]");
{
  const body = "The City of Example awarded RFT-2023-044 to Acme Bins Ltd for $230,000.00 (10,000 bins).";
  const clauses = validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.clauses, url: "https://x.ca/a", text: body });
  ok(!clauses.ok && clauses.reasonZh === "这一支不收补页", "条款一支：「这一支不收补页」", clauses);
  const p = validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.priorAwards, url: "https://x.ca/a?id=1&token=z", title: "  Award\u200b <b>notice</b>  ", text: `  ${body}\r\n\u0000` });
  ok(p.ok && p.kind === "paste" && p.url === "https://x.ca/a?id=1" && p.urlCleaned && p.title === "Award <b>notice</b>" && p.text === body, "粘贴：网址清洗、标题去掉零宽与多余空白（外来文字照原样留作纯文本）、正文去掉控制字符", p);
  const via = validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.similar, url: "https://x.ca/a", text: body, via: "bookmarklet" });
  ok(via.ok && via.kind === "bookmarklet", "书签小工具带来的记方式 bookmarklet");
  ok(!validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.similar, url: "https://x.ca/a", text: "太短了" }).ok, "正文少于 20 字不收");
  const long = validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.similar, url: "https://x.ca/a", text: "x".repeat(50_001) });
  ok(!long.ok && long.reasonZh === INTAKE_TEXT_ZH.textTooLong, "正文超过 5 万字不收");
  ok(validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.similar, url: "https://x.ca/a", text: "x".repeat(50_000) }).ok, "正好 5 万字收");
  const t1 = validateTranscription("合同额 230000");
  ok(!t1.ok && t1.reasonZh === INTAKE_TEXT_ZH.transcriptionTooShort && /抄下图里的要点/.test(t1.reasonZh), "截图的抄录不到 20 字：写明要抄下图里的要点", t1);
  ok(validateTranscription("中标方 Acme Bins Ltd，合同额 $230,000，数量 10,000 个，2023 年").ok, "抄录够 20 字收");
  ok(!validateTranscription("x".repeat(5_001)).ok, "抄录超过 5 000 字不收");
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0]);
  const pdf = new TextEncoder().encode("%PDF-1.4\n...");
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  ok(sniffIntakeFile(png) === "png" && sniffIntakeFile(jpg) === "jpg" && sniffIntakeFile(webp) === "webp" && sniffIntakeFile(pdf) === "pdf", "按文件头认出 PNG / JPG / WebP / PDF");
  ok(sniffIntakeFile(html) === null && sniffIntakeFile(svg) === null, "HTML 与 SVG 认不出（改了扩展名也不收）");
  ok(validateIntakeFile("screenshot", png).ok && !validateIntakeFile("screenshot", pdf).ok && !validateIntakeFile("screenshot", svg).ok, "截图只收图片");
  ok(validateIntakeFile("pdf", pdf).ok && !validateIntakeFile("pdf", png).ok, "PDF 只收 PDF");
  const big = new Uint8Array(INTAKE_LIMITS.IMAGE_MAX_BYTES + 1);
  big.set(png);
  ok(!validateIntakeFile("screenshot", big).ok, "截图超过 6 MB 不收");
  ok(!validateIntakeFile("screenshot", null).ok && !validateIntakeFile("pdf", new Uint8Array(0)).ok, "没选文件不收");
  ok(cleanIntakeFileName("C:\\fakepath\\..\\award<script>.png") === "award_script_.png" && cleanIntakeFileName("") === null, "原文件名去掉路径与怪符号");
  ok(cleanIntakeTitle("x".repeat(300))!.length === 200 && cleanIntakeTitle(42) === null, "标题截到 200 字");
}

console.log("\n[PDF 的文字层]");
{
  const two = pdfIntakeText([
    { pageNumber: 1, contentText: "Award notice RFT-2023-044" },
    { pageNumber: 2, contentText: "Total value $230,000.00" },
  ]);
  ok(two !== null && two.text === "〔第 1 页〕\nAward notice RFT-2023-044\n\n〔第 2 页〕\nTotal value $230,000.00" && two.pagesWithText === 2, "两页都有文字：按「〔第 N 页〕」分页拼起来", two);
  ok(pdfIntakeText([{ pageNumber: 1, contentText: "   " }, { pageNumber: 2, contentText: "\u0000" }]) === null, "一页文字都没有（扫描件）→ null");
  const many = pdfIntakeText(Array.from({ length: 60 }, (_, i) => ({ pageNumber: i + 1, contentText: `page ${i + 1}` })));
  ok(many !== null && many.pagesRead === 50 && many.text.includes("〔第 50 页〕") && !many.text.includes("〔第 51 页〕"), "只取前 50 页");
  const huge = pdfIntakeText([{ pageNumber: 1, contentText: "y".repeat(60_000) }]);
  ok(huge !== null && huge.text.length === INTAKE_LIMITS.TEXT_MAX, "正文最多 5 万字");
}

/* ───────────────────────────── 补页页面收到的消息 ───────────────────────────── */

console.log("\n[补页页面收到的消息（不可信资料）]");
{
  const good = parseIntakeMessage({ type: INTAKE_MESSAGE_TYPE, url: "https://portal.example.ca/a?id=1&sid=s", title: "T", text: "body text that is long enough" });
  ok(good !== null && good.url === "https://portal.example.ca/a?id=1" && good.urlCleaned && good.title === "T", "形状对：收下，网址照样清洗", good);
  ok(parseIntakeMessage({ type: "other", url: "https://a.ca", text: "x".repeat(30) }) === null, "类型不对：不收");
  ok(parseIntakeMessage({ type: INTAKE_MESSAGE_TYPE, url: "javascript:alert(1)", text: "x".repeat(30) }) === null, "网址不是 http / https：不收");
  ok(parseIntakeMessage({ type: INTAKE_MESSAGE_TYPE, url: "https://a.ca", text: "x".repeat(50_001) }) === null, "正文超长：不收");
  ok(parseIntakeMessage({ type: INTAKE_MESSAGE_TYPE, url: "https://a.ca", title: { evil: 1 }, text: "x".repeat(30) }) === null, "标题不是字符串：不收");
  ok(parseIntakeMessage("string") === null && parseIntakeMessage(null) === null && parseIntakeMessage([1]) === null, "不是对象：不收");
  ok(
    intakePagePhaseOf({ hasOpener: true, received: false, elapsedMs: 9_999 }) === "waiting" &&
      intakePagePhaseOf({ hasOpener: true, received: false, elapsedMs: 10_000 }) === "timeout" &&
      intakePagePhaseOf({ hasOpener: true, received: true, elapsedMs: 20_000 }) === "received" &&
      intakePagePhaseOf({ hasOpener: false, received: false, elapsedMs: 0 }) === "no_opener",
    "等满 10 秒没收到 → 提示复制粘贴；不是书签小工具打开的另写一句",
  );
}

/* ───────────────────────────── 书签小工具 ───────────────────────────── */

console.log("\n[书签小工具（D8）]");
{
  const QY = "https://qy.example.com";
  const code = bookmarkletCode(`${QY}/projects/p1?x=1`);
  ok(code.startsWith("javascript:(function(){") && code.includes(JSON.stringify(QY)), "是一个 javascript: 链接，带青砚的地址（只留协议与主机）");
  ok(!/cookie|localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|sendBeacon|forms|getSelection|innerHTML|outerHTML|querySelector/i.test(code), "代码里没有 cookie、存储、请求、表单与选中文字", code);
  ok(!/[%#]/.test(code), "代码里没有 % 与 #（放进书签栏不被当成转义或锚点）");
  let threw = false;
  try {
    bookmarkletCode("javascript:alert(1)");
  } catch {
    threw = true;
  }
  ok(threw, "青砚的地址不是 http / https：不生成");

  // 在假的页面里跑一遍：记下它读了哪些东西、打开了什么网址、什么时候交、交给谁
  type Run = { reads: string[]; opened: Array<{ url: string; name: string }>; posted: Array<{ data: Record<string, unknown>; origin: string }>; alerts: number; fire: (e: Record<string, unknown>) => void; timers: number[] };
  function run(opts: { popup?: boolean; text?: string } = {}): Run {
    const reads: string[] = [];
    const track = <T extends object>(name: string, o: T): T =>
      new Proxy(o, {
        get(t, p) {
          reads.push(`${name}.${String(p)}`);
          return Reflect.get(t, p);
        },
      });
    const opened: Run["opened"] = [];
    const posted: Run["posted"] = [];
    const listeners: Array<(e: unknown) => void> = [];
    const timers: number[] = [];
    let alerts = 0;
    const child = { postMessage: (data: unknown, origin: string) => posted.push({ data: JSON.parse(JSON.stringify(data)), origin }) };
    const body = track("body", { innerText: opts.text ?? "Awarded to Acme Bins Ltd for $230,000", innerHTML: "<b>SECRET-HTML</b>" });
    const ctx = {
      location: track("location", { href: "https://portal.example.ca/award?id=77", search: "?id=77", hash: "" }),
      document: track("document", { title: "Award 77", body, cookie: "session=SECRET-COOKIE", forms: [] }),
      window: track("window", {
        open: (url: string, name: string) => {
          opened.push({ url, name });
          return opts.popup === false ? null : child;
        },
        addEventListener: (_t: string, h: (e: unknown) => void) => listeners.push(h),
        removeEventListener: () => undefined,
        localStorage: { getItem: () => "SECRET-STORAGE" },
      }),
      alert: () => {
        alerts += 1;
      },
      setTimeout: (_fn: () => void, ms: number) => {
        timers.push(ms);
        return 1;
      },
      String,
    };
    vm.runInNewContext(code.slice("javascript:".length), ctx);
    return { reads, opened, posted, alerts, timers, fire: (e) => listeners.forEach((h) => h({ ...e, source: e.source === "child" ? child : e.source })) };
  }
  const r = run();
  const allowed = new Set(["location.href", "document.title", "document.body", "body.innerText", "window.open", "window.addEventListener"]);
  ok(r.reads.every((x) => allowed.has(x)) && r.reads.includes("location.href") && r.reads.includes("document.title") && r.reads.includes("body.innerText"), "只读 location.href、document.title、document.body.innerText", r.reads);
  ok(JSON.stringify(r.opened) === JSON.stringify([{ url: `${QY}/research-intake`, name: "qingyan_research_intake" }]), "打开的是补页页面，网址里没有正文、没有任何参数", r.opened);
  ok(r.posted.length === 0, "还没收到「准备好了」：什么都不交");
  r.fire({ source: {}, origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(r.posted.length === 0, "「准备好了」不是它打开的那个窗口发的：不交");
  r.fire({ source: "child", origin: "https://evil.example", data: { type: INTAKE_READY_TYPE } });
  ok(r.posted.length === 0, "来源不是青砚的地址：不交");
  r.fire({ source: "child", origin: QY, data: { type: "something-else" } });
  ok(r.posted.length === 0, "消息类型不对：不交");
  r.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(
    r.posted.length === 1 &&
      r.posted[0]!.origin === QY &&
      JSON.stringify(r.posted[0]!.data) === JSON.stringify({ type: INTAKE_MESSAGE_TYPE, url: "https://portal.example.ca/award?id=77", title: "Award 77", text: "Awarded to Acme Bins Ltd for $230,000" }),
    "收到青砚那个窗口的「准备好了」：用指定了青砚地址的 postMessage 交网址、标题与正文",
    r.posted,
  );
  ok(!JSON.stringify(r.posted).includes("SECRET"), "交过去的东西里没有 cookie、存储与 HTML");
  ok(r.timers.length === 1 && r.timers[0] === INTAKE_LIMITS.BOOKMARKLET_LISTEN_MS, "10 分钟后不再等");
  const longRun = run({ text: "z".repeat(60_000) });
  longRun.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(String(longRun.posted[0]?.data.text ?? "").length === INTAKE_LIMITS.TEXT_MAX, "正文最多 5 万字");
  const blocked = run({ popup: false });
  ok(blocked.alerts === 1 && blocked.timers.length === 0, "弹窗被拦：提示一句，不监听");
}

/* ───────────────────────────── 核对：人工提供，未复读 ───────────────────────────── */

const INTAKE: IntakeRef = { intakeId: "ri_abc123def456", kind: "paste", byUserId: "u1", byName: "王经理", at: "2026-11-29T08:00:00.000Z" };
function item(o: Partial<VerifyItem> & { recordId: string; url: string }): VerifyItem {
  return {
    branchKey: RESEARCH_STEP_IDS.priorAwards,
    source: "web",
    referenceNumber: null,
    values: { winner: "Acme Bins Ltd", amount: "$230,000", quantity: "10,000", buyer: "City of Example" },
    amount: "230000.00",
    quantity: "10000",
    year: 2023,
    basis: ["freight"],
    unitPrice: "23.00",
    currency: "CAD",
    ...o,
  };
}
const okCheck = (id: string): RereadCheck => ({ recordId: id, outcome: "ok", missing: [], reasonZh: null, windows: [] });
const TEXT = "The City of Example awarded the contract to Acme Bins Ltd for 10,000 bins. Total value $230,000 including delivery.";

console.log("\n[核对：人工提供，未复读（D5）]");
{
  ok(VERIFY_STATUS_ZH.manual_unverified === "人工提供，未复读", "新状态的中文名");
  ok(statusRank("name_pending") < statusRank("manual_unverified") && statusRank("manual_unverified") < statusRank("single_source") && statusRank("contradicted") < statusRank("manual_unverified"), "优先级：公司名待确认 > 人工提供，未复读 > 单一来源");
  const m = item({ recordId: "m1", source: "manual", url: "https://www.example-city.ca/award", intake: INTAKE, basis: [] });
  const c = checkManualText(m, TEXT);
  ok(c.outcome === "ok" && c.windows.length === 3, "在补页的正文里逐字找到中标方、合同额、数量（与重读同一套规则）", c);
  const v = finalVerdicts([m], [c], new Set())[0]!;
  ok(v.status === "manual_unverified" && v.reasonsZh.some((x) => x === "人工提供（王经理，2026-11-29），系统没有重读这个网址") && v.reasonsZh.some((x) => /口径不明/.test(x)), "普通网址、口径也不明：「人工提供，未复读」，原因写提交人与日期，口径不明也写", v);
  ok(!v.reasonsZh.some((x) => /一个非官方网站/.test(x)), "不再另写「单一来源」那一句（人工提供已经说明了）");
  const gov = item({ recordId: "m2", source: "manual", url: "https://buyandsell.gc.ca/award/77", intake: INTAKE });
  const vg = finalVerdicts([gov], [checkManualText(gov, TEXT)], new Set())[0]!;
  ok(vg.status === "verified", "同样的补页把网址换成政府域名：可以是「已核实」（进区间）", vg);
  const noUrl = item({ recordId: "m3", source: "manual", url: "", intake: { ...INTAKE, kind: "screenshot", byName: null } });
  const vn = finalVerdicts([noUrl], [checkManualText(noUrl, TEXT)], new Set())[0]!;
  ok(vn.status === "manual_unverified" && /提交人没有填名字/.test(vn.reasonsZh[0]!) && /没有网址/.test(vn.reasonsZh[0]!), "没有网址的截图：「人工提供，未复读」（不算官方来源）", vn);
  const miss = checkManualText(item({ recordId: "m4", source: "manual", url: "https://x.ca/a", intake: INTAKE, amount: "250000.00", values: { winner: "Acme Bins Ltd", amount: "$250,000" } }), TEXT);
  ok(miss.outcome === "rejected" && miss.reasonZh === "补页的正文里找不到合同额", "正文里没有这个数：被拒，写明哪一项", miss);
  const vr = finalVerdicts([item({ recordId: "m4", source: "manual", url: "https://x.ca/a", intake: INTAKE })], [miss], new Set())[0]!;
  ok(vr.status === "rejected", "被拒排在人工提供前面");
  const partial = checkManualText(item({ recordId: "m5", source: "manual", url: "https://x.ca/a", intake: INTAKE, quantity: "1000", values: { quantity: "1,000" } }), TEXT);
  ok(partial.outcome === "rejected" && partial.missing.includes("quantity"), "「1,000」不算在「10,000」里（完整的数）");

  // 补页不作印证：一条网页记录只在一个非官方网站上读到，另有一页补页写着同一笔授标
  const web = item({ recordId: "w1", url: "https://news.example-b.com/story" });
  const man = item({ recordId: "m6", source: "manual", url: "https://other.example-c.ca/x", intake: INTAKE });
  const vs = finalVerdicts([web, man], [okCheck("w1"), okCheck("m6")], new Set());
  ok(vs.find((x) => x.recordId === "w1")?.status === "single_source" && vs.find((x) => x.recordId === "m6")?.status === "manual_unverified", "网页记录仍是「单一来源」，补页记录是「人工提供，未复读」", vs);
  const govMan = item({ recordId: "m7", source: "manual", url: "https://www.ontario.ca/x", intake: INTAKE });
  const vs2 = finalVerdicts([web, govMan], [okCheck("w1"), okCheck("m7")], new Set());
  ok(vs2.find((x) => x.recordId === "w1")?.status === "single_source" && vs2.find((x) => x.recordId === "m7")?.status === "verified", "政府网址的补页自己可以已核实，但也不给网页记录作印证", vs2);
  // 矛盾照常比：同一笔授标（同一个中标方）两边的合同额对不上
  const webDiff = item({ recordId: "w2", url: "https://news.example-b.com/story2", amount: "250000.00", unitPrice: "25.00", values: { winner: "Acme Bins Ltd", amount: "$250,000", quantity: "10,000" } });
  const vs3 = finalVerdicts([webDiff, man], [okCheck("w2"), okCheck("m6")], new Set());
  ok(vs3.every((x) => x.status === "contradicted"), "补页记录与网页记录同一笔授标、合同额对不上：两条都是「矛盾」", vs3);
  ok(manualReasonZh({ url: "https://a.ca", intake: { ...INTAKE, at: "bad" } }).includes("日期不明"), "日期读不出来写「日期不明」");
}

/* ───────────────────────────── 分叉规则 ───────────────────────────── */

console.log("\n[分叉规则：有补页的第二波照跑]");
{
  const rec = { recordId: "r1", unitPrice: "23.00", fields: { winner: { value: "Acme", excerpt: "" } } } as unknown as NonNullable<ResearchHandoffV1["records"]>[number];
  const prior = { version: RESEARCH_HANDOFF_VERSION, kind: "prior_awards", records: [rec], found: [], notFound: [] } as unknown as ResearchHandoffV1;
  const notRun = decideWave2Full(prior);
  ok(!notRun.run, "② 有记录：第二波甲本来不跑");
  const withPage = withIntakePages(notRun, 1);
  ok(withPage.run && withPage.reasonZh.startsWith(INTAKE_RUN_REASON_ZH) && withPage.reasonZh.includes("往期同标查到了 1 条") && !withPage.reasonZh.includes("无需追查"), "甲有一页有效补页：照跑，理由句写「有人工补的页」并带上原来的理由", withPage);
  ok(withIntakePages(notRun, 0) === notRun, "没有补页：照分叉规则");
  const runs = decideWave2Relaxed([]);
  ok(runs.run && withIntakePages(runs, 2) === runs, "本来就跑的：不变（理由句照分叉规则）");
}

/* ───────────────────────────── 记录与游标 ───────────────────────────── */

console.log("\n[补页的事实与记录]");
{
  const URL1 = "https://www.example-city.ca/award";
  const fact = (o: Partial<FoundFact>): FoundFact => ({ factType: "winner", value: "Acme Bins Ltd", url: URL1, excerpt: "awarded the contract to Acme Bins Ltd", fetchedAt: INTAKE.at, source: "web", ...o });
  const webFacts = [fact({}), fact({ factType: "award_amount", value: "$230,000", excerpt: "Total value $230,000 including delivery." })];
  const manFacts = webFacts.map((f) => ({ ...f, source: "manual" as const, intake: INTAKE }));
  const otherIntake = manFacts.map((f) => ({ ...f, intake: { ...INTAKE, intakeId: "ri_zzz999yyy888" } }));
  const cmp = { buyer: null, quantity: null, refYear: 2026, specTokens: [] };
  const recs = assembleRecords([...webFacts, ...manFacts, ...otherIntake], "prior_award", cmp);
  ok(recs.length === 3 && recs.filter((r) => r.source === "manual").length === 2 && recs.filter((r) => r.source === "web").length === 1, "同一个网址：网页一条、两页补页各一条（按补页号成页，不并成一条）", recs.map((r) => [r.source, r.recordId]));
  const man = recs.find((r) => r.source === "manual" && r.intake?.intakeId === INTAKE.intakeId)!;
  ok(man.intake?.byName === "王经理" && man.intake.at === INTAKE.at && man.recordId !== recs.find((r) => r.source === "web")!.recordId, "补页的记录带补页号与提交人，记录号与网页那条不同");
  ok(factKey(webFacts[0]!) !== factKey(manFacts[0]!) && factKey(manFacts[0]!) !== factKey(otherIntake[0]!), "事实的去重键按补页号区分");
  const items = verifyItemsFrom([{ version: RESEARCH_HANDOFF_VERSION, kind: "prior_awards", branchKey: RESEARCH_STEP_IDS.priorAwards, records: recs, found: [], notFound: [] } as unknown as ResearchHandoffV1]);
  ok(items.filter((i) => i.source === "manual").every((i) => i.intake?.intakeId && i.intake.byName === "王经理"), "核对项带上补页的出处");

  const rows = [
    { branchKey: "research_prior_awards", seq: 0, kind: "intake_page", data: { intakeId: INTAKE.intakeId, chars: 120 } },
    { branchKey: "research_prior_awards", seq: 1, kind: "model_call", data: { turn: 1, intakeId: INTAKE.intakeId } },
    { branchKey: "research_prior_awards", seq: 2, kind: "decision", data: { turn: 1, ok: true, action: "search", query: "x", intakeId: INTAKE.intakeId, facts: manFacts, rejected: 0 } },
    { branchKey: "research_prior_awards", seq: 3, kind: "intake_page", data: { intakeId: "ri_zzz999yyy888", chars: 80 } },
    { branchKey: "research_prior_awards", seq: 4, kind: "model_call", data: { turn: 2, intakeId: "ri_zzz999yyy888" } },
  ];
  const st = restoreCursorState(rows, "research_prior_awards");
  ok(st.intakeDone.has(INTAKE.intakeId) && !st.intakeDone.has("ri_zzz999yyy888") && st.intakeTurns === 2 && st.modelCalls === 2, "续跑：有决定行的补页算处理过，没有的（让出在模型请求前后）还要再交", { done: [...st.intakeDone], turns: st.intakeTurns });
  ok(st.pending === null && !st.modelFinished, "补页那一轮的「下一步」不留待执行");
  ok(st.facts.length === 2 && st.facts.every((f) => f.source === "manual" && f.intake?.intakeId === INTAKE.intakeId), "游标恢复出来的事实仍是 manual、带补页出处");
  const st2 = restoreCursorState([{ branchKey: "b", seq: 0, kind: "decision", data: { ok: true, action: "finish", facts: [{ ...manFacts[0], intake: { bad: 1 } }] } }], "b");
  ok(st2.facts.length === 0, "来源 manual、出处读不出来的事实不要（不当成网上读到的）");
  ok(!JSON.stringify(rows.filter((r) => r.kind === "intake_page")).includes("Acme"), "游标的「补页」行只有补页号与字数");
}

/* ───────────────────────────── 补页文件的链接 ───────────────────────────── */

console.log("\n[补页文件的链接]");
{
  ok(isIntakeFileUrl("/api/files/projects/p_1/research-intake/ri_abc123def456/original.png"), "经文件代理读的原图地址认得");
  ok(!isIntakeFileUrl("javascript:alert(1)") && !isIntakeFileUrl("https://evil.example/x.png") && !isIntakeFileUrl("/api/files/projects/p1/research-intake/ri_abc123def456/content.json"), "别的地址（含正文 JSON）都不当链接");
}

/* ───────────────────────────── 源码扫描（D10） ───────────────────────────── */

console.log("\n[源码扫描：补页的模块、接口与页面不打印、不把正文放进错误]");
{
  const files = [
    "src/lib/tender-research-tree/intake.ts",
    "src/lib/tender-research-tree/intake-store.ts",
    "src/lib/tender-research-tree/intake-pure.ts",
    "src/app/api/projects/[id]/research-tree/intake/route.ts",
    "src/app/(main)/research-intake/page.tsx",
    "src/components/tender-intel/research-intake-dialog.tsx",
    "src/components/tender-intel/research-intake-page.tsx",
  ];
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  for (const f of files) {
    const src = strip(readFileSync(join(process.cwd(), f), "utf8"));
    ok(!/\bconsole\s*\./.test(src), `${f}：没有 console.`);
    ok(!/\$\{[^}]*\b(?:text|transcription|raw|body|err|error|e)\b[^}]*\}/.test(src), `${f}：模板字符串里不拼正文、请求体与错误`);
    ok(!/String\(\s*(?:e|err|error)\s*\)|\b(?:e|err|error)\.(?:message(?!\.includes\()|stack)|JSON\.stringify\(\s*(?:e|err|error)\s*\)/.test(src), `${f}：不把原始错误文本带出去`);
  }
  const route = strip(readFileSync(join(process.cwd(), "src/app/api/projects/[id]/research-tree/intake/route.ts"), "utf8"));
  ok(!/searchParams|nextUrl\.search/.test(route), "接口不读网址参数（正文只在请求体里）");
  const page = strip(readFileSync(join(process.cwd(), "src/app/(main)/research-intake/page.tsx"), "utf8"));
  ok(!/searchParams/.test(page), "补页页面不读网址参数");
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
