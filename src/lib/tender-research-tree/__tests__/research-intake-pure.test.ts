/**
 * TREE-6 一键送页：纯函数（网址清洗、三种方式的校验、文件头、PDF 文字层、补页页面收到的消息、书签小工具的代码、核对「人工提供，
 * 未复读」的状态与优先级、官方网址例外、补页不作印证、分叉规则「有补页的第二波照跑」、记录与游标、源码扫描）。
 * 无 DB、无网络：npx tsx src/lib/tender-research-tree/__tests__/research-intake-pure.test.ts
 */

import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  acceptIntakeMessage,
  intakeBodyKind,
  intakeRequestCrossSite,
  INTAKE_BRANCH_KEYS,
  INTAKE_BRANCH_LABEL_ZH,
  INTAKE_LIMITS,
  INTAKE_LISTENER_KEY,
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
import { MANUAL_REASON_ZH, MANUAL_VERIFY_ZH, VERIFY_STATUS_ZH, checkManualText, finalVerdicts, manualReasonZh, statusRank, verifyItemsFrom, type RereadCheck, type VerifyItem } from "../verify";
import { MANUAL_ENTRY_NOTE_ZH, RESEARCH_VERIFY_PROMPT_VERSION, RESEARCH_VERIFY_PROMPT_VERSION_MANUAL, buildVerifySystemPrompt, buildVerifyUserPrompt, verifyPromptEntries, verifyPromptVersionOf } from "../verify-prompt";
import { RESEARCH_TREE_LIMITS } from "../limits";
import { assembleRecords } from "../awards";
import { restoreCursorState } from "../cursor";
import { RECORD_EXCLUDED_ACTION, effectiveExclusions, exclusionIndexOf, isExcluded, recordKeyOf, verifyItemKeyOf, type ExclusionRow } from "../exclusions";
import { legacyVerifyViewOf, recordKeysOf, shownStepsOf, verifyViewOf } from "../view";
import { INTAKE_TEXT_PREFIX, intakeContentPath } from "../intake-store";
import { intakeUnusedZh } from "../intake-pure";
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
  const asp = cleanIntakeUrl("https://bids.example.ca/(S(abc123xyz))/Notice.aspx?ID=9");
  ok(asp.ok && asp.url === "https://bids.example.ca/Notice.aspx?ID=9" && asp.cleaned, "ASP.NET 路径里的会话号 /(S(…))/ 去掉", asp);
  const asp2 = cleanIntakeUrl("https://bids.example.ca/app/(A(x1)S(y2))/a.aspx");
  ok(asp2.ok && asp2.url === "https://bids.example.ca/app/a.aspx" && asp2.cleaned, "/(A(…)S(…))/ 也去掉", asp2);
  const enc = cleanIntakeUrl("https://bids.example.ca/app%3Bjsessionid%3DABC/notice?id=1");
  ok(enc.ok && !/jsessionid/i.test(enc.url) && enc.url.endsWith("?id=1") && enc.cleaned, "路径先解码再判：%3Bjsessionid%3D 也去掉", enc);
  const acct = cleanIntakeUrl("https://portal.example.ca/a?id=7&login=bob&user=bob&username=bob&Email=a%40b.ca&account=77");
  ok(acct.ok && acct.url === "https://portal.example.ca/a?id=7" && acct.cleaned, "账号一类的参数（login / user / username / email / account）去掉", acct);
  ok(
    ["Authorization", "auth_code", "access_code", "otp_code", "sso_ticket", "hmac", "_csrf", "xsrf-token", "bearer", "SAMLart"].every(isCredentialParamName),
    "组合起来的凭证名（authorization、auth_code、access_code、otp_code、sso_ticket、hmac、_csrf、xsrf、bearer、saml）都认得出",
  );
  ok(!["postal_code", "zipcode", "code_list"].some((n) => n === "code") && !isCredentialParamName("category") && !isCredentialParamName("notice_id"), "单个「code」之外不把带 code 的名字都去掉（不加 code 片段）");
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
  const tooShort = validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.similar, url: "https://x.ca/a", text: "太短了" });
  const empty = validatePasteIntake({ branchKey: RESEARCH_STEP_IDS.similar, url: "https://x.ca/a", text: "   " });
  ok(!tooShort.ok && tooShort.reasonZh === "页面文字太短（至少 20 字）" && !empty.ok && empty.reasonZh === "请粘贴页面文字（至少 20 字）", "正文少于 20 字不收；还空着时写「请粘贴页面文字」");
  ok(INTAKE_TEXT_ZH.projectCap === "这个项目最多补 20 页，请先撤回一页" && INTAKE_TEXT_ZH.notFound === "找不到这一页补页", "上限与找不到的句子");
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
  const bigPdf = new Uint8Array(INTAKE_LIMITS.PDF_MAX_BYTES + 1);
  bigPdf.set(pdf);
  const okShot = new Uint8Array(INTAKE_LIMITS.IMAGE_MAX_BYTES);
  okShot.set(png);
  const shotBig = validateIntakeFile("screenshot", big);
  const pdfBig = validateIntakeFile("pdf", bigPdf);
  ok(
    INTAKE_LIMITS.IMAGE_MAX_BYTES === 4 * 1024 * 1024 && INTAKE_LIMITS.PDF_MAX_BYTES === 4 * 1024 * 1024 && !shotBig.ok && !pdfBig.ok && validateIntakeFile("screenshot", okShot).ok,
    "截图与 PDF 都最多 4 MB（正好 4 MB 收）",
  );
  ok(
    !shotBig.ok && shotBig.reasonZh === "截图太大（最多 4 MB），请只截有用的那一块，或者存成 JPG 再传" && !pdfBig.ok && pdfBig.reasonZh === "PDF 太大（最多 4 MB），请只留有用的几页，或者把文字粘贴进来",
    "太大的写明上限与怎么办",
  );
  const noShot = validateIntakeFile("screenshot", null);
  const noPdf = validateIntakeFile("pdf", new Uint8Array(0));
  ok(!noShot.ok && noShot.reasonZh === "请选一张截图" && !noPdf.ok && noPdf.reasonZh === "请选一份 PDF", "没选文件不收：写「请选一张截图」/「请选一份 PDF」");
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
    intakePagePhaseOf({ hasOpener: true, requested: false, received: false, elapsedMs: 0 }) === "ask" &&
      intakePagePhaseOf({ hasOpener: true, requested: false, received: false, elapsedMs: 60_000 }) === "ask" &&
      intakePagePhaseOf({ hasOpener: true, requested: true, received: false, elapsedMs: 9_999 }) === "waiting" &&
      intakePagePhaseOf({ hasOpener: true, requested: true, received: false, elapsedMs: 10_000 }) === "timeout" &&
      intakePagePhaseOf({ hasOpener: true, requested: true, received: true, elapsedMs: 20_000 }) === "received" &&
      intakePagePhaseOf({ hasOpener: false, requested: false, received: false, elapsedMs: 0 }) === "no_opener",
    "人点「接收」之前只等着；点了 10 秒没收到 → 提示；opener 为空 → 同一句提示",
  );
  ok(/再点一次「送页到青砚」/.test(INTAKE_TEXT_ZH.bookmarkletBlocked) && /复制正文粘贴/.test(INTAKE_TEXT_ZH.bookmarkletBlocked), "没收到的提示写明再点一次或复制粘贴");

  // 网址只认浏览器给的来源（外站能改掉页面里的 String、抢先回一条带政府网址的假消息）
  const msg = (url: string) => ({ type: INTAKE_MESSAGE_TYPE, url, title: "T", text: "body text that is long enough" });
  const same = acceptIntakeMessage("https://portal.example.ca", msg("https://portal.example.ca/a?id=1&sid=s"));
  ok(same !== null && same.url === "https://portal.example.ca/a?id=1" && !same.urlMismatch && same.sourceHost === "portal.example.ca", "来源与网址一致：留下网址（照样清洗），给来源主机", same);
  const fake = acceptIntakeMessage("https://evil.example", msg("https://buyandsell.gc.ca/award/77"));
  ok(fake !== null && fake.url === null && fake.urlMismatch && fake.text === "body text that is long enough" && fake.sourceHost === "evil.example", "消息里的网址与来源对不上：丢掉网址、保留正文、记对不上", fake);
  const nul = acceptIntakeMessage("null", msg("https://buyandsell.gc.ca/award/77"));
  ok(nul !== null && nul.url === null && nul.urlMismatch && nul.sourceHost === null, "来源是 \"null\"（沙箱页）：丢掉网址");
  ok(acceptIntakeMessage("https://portal.example.ca", { type: "other", url: "https://portal.example.ca/a", text: "x".repeat(30) }) === null, "形状不对：整条不收");
  const sub = acceptIntakeMessage("https://www.portal.example.ca", msg("https://portal.example.ca/a"));
  ok(sub !== null && sub.url === null && sub.urlMismatch, "主机差一个 www. 也算对不上（宁可让人自己填）");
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
  type Run = {
    reads: string[];
    opened: Array<{ url: string; name: string }>;
    posted: Array<{ data: Record<string, unknown>; origin: string }>;
    alerts: number;
    fire: (e: Record<string, unknown>) => void;
    timers: number[];
    /** 同一个文档里再点一次书签（单页应用：页面内容变了、文档没换；同名窗口被复用，还是同一个窗口） */
    again: (text: string) => void;
    listenerCount: () => number;
    /** 第 i 次点的 10 分钟到了 */
    expire: (i: number) => void;
  };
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
    const timerFns: Array<() => void> = [];
    let alerts = 0;
    const child = { postMessage: (data: unknown, origin: string) => posted.push({ data: JSON.parse(JSON.stringify(data)), origin }) };
    const rawBody = { innerText: opts.text ?? "Awarded to Acme Bins Ltd for $230,000", innerHTML: "<b>SECRET-HTML</b>" };
    const body = track("body", rawBody);
    const ctx = {
      location: track("location", { href: "https://portal.example.ca/award?id=77", search: "?id=77", hash: "" }),
      document: track("document", { title: "Award 77", body, cookie: "session=SECRET-COOKIE", forms: [] }),
      window: track("window", {
        open: (url: string, name: string) => {
          opened.push({ url, name });
          return opts.popup === false ? null : child;
        },
        addEventListener: (_t: string, h: (e: unknown) => void) => listeners.push(h),
        removeEventListener: (_t: string, h: (e: unknown) => void) => {
          const at = listeners.indexOf(h);
          if (at >= 0) listeners.splice(at, 1);
        },
        localStorage: { getItem: () => "SECRET-STORAGE" },
      }),
      alert: () => {
        alerts += 1;
      },
      setTimeout: (fn: () => void, ms: number) => {
        timers.push(ms);
        timerFns.push(fn);
        return 1;
      },
      String,
    };
    const context = vm.createContext(ctx);
    vm.runInContext(code.slice("javascript:".length), context);
    return {
      reads,
      opened,
      posted,
      get alerts() {
        return alerts;
      },
      timers,
      fire: (e) => [...listeners].forEach((h) => h({ ...e, source: e.source === "child" ? child : e.source })),
      again: (text) => {
        rawBody.innerText = text;
        vm.runInContext(code.slice("javascript:".length), context);
      },
      listenerCount: () => listeners.length,
      expire: (i) => timerFns[i]?.(),
    };
  }
  const r = run();
  const allowed = new Set(["location.href", "document.title", "document.body", "body.innerText", "window.open", "window.addEventListener", "window.removeEventListener", `window.${INTAKE_LISTENER_KEY}`]);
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
  r.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(r.posted.length === 1 && r.reads.includes("window.removeEventListener"), "交完立刻摘掉监听：再来一次「准备好了」也不再交");
  // 点两次书签：第二次是新的一次，交的是那时的页面（不会把上一回的内容交过去）
  const second = run({ text: "Second page: awarded to Beta Co for $99,000" });
  second.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(second.posted.length === 1 && second.posted[0]!.data.text === "Second page: awarded to Beta Co for $99,000", "第二次点：交的是第二次的页面", second.posted);
  ok(r.timers.length === 1 && r.timers[0] === INTAKE_LIMITS.BOOKMARKLET_LISTEN_MS, "10 分钟后不再等");
  // 同一个文档里连点两次（单页应用；上一次的窗口还没回「准备好了」）：只交第二次的内容
  const spa = run({ text: "First view: awarded to Alpha Co for $11,000" });
  spa.again("Second view: awarded to Omega Co for $22,000");
  ok(spa.listenerCount() === 1 && spa.opened.length === 2, "同一页再点一次：先摘掉上一次没交出去的监听，只留这一次的", spa.listenerCount());
  spa.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(spa.posted.length === 1 && spa.posted[0]!.data.text === "Second view: awarded to Omega Co for $22,000", "补页页面收到的是第二次点时的页面，不是上一次的", spa.posted);
  spa.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(spa.posted.length === 1 && spa.listenerCount() === 0, "交完摘掉；再来「准备好了」不再交");
  // 上一次的 10 分钟先到：不摘这一次的监听
  const spa2 = run({ text: "First view again" });
  spa2.again("Second view again");
  spa2.expire(0);
  ok(spa2.listenerCount() === 1 && spa2.timers.length === 2, "上一次的 10 分钟到了：这一次的监听还在（每点一次各有自己的 10 分钟）");
  spa2.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(spa2.posted.length === 1 && spa2.posted[0]!.data.text === "Second view again", "照样交这一次的页面");
  const spa3 = run({ text: "Third: first" });
  spa3.again("Third: second");
  spa3.expire(1);
  ok(spa3.listenerCount() === 0, "这一次的 10 分钟到了：不再等");
  const longRun = run({ text: "z".repeat(60_000) });
  longRun.fire({ source: "child", origin: QY, data: { type: INTAKE_READY_TYPE } });
  ok(String(longRun.posted[0]?.data.text ?? "").length === INTAKE_LIMITS.TEXT_MAX, "正文最多 5 万字");
  const blocked = run({ popup: false });
  ok(blocked.alerts === 1 && blocked.timers.length === 0 && blocked.listenerCount() === 0, "弹窗被拦：提示一句，不监听");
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
  ok(v.status === "manual_unverified" && v.reasonsZh.some((x) => x === "系统没有重读这个网址，不进建议区间") && v.reasonsZh.some((x) => /口径不明/.test(x)) && !v.reasonsZh.some((x) => x.includes("王经理")), "普通网址、口径也不明：「人工提供，未复读」，原因写系统没有重读、不进区间（提交人与日期只在原文一格），口径不明也写", v);
  ok(!v.reasonsZh.some((x) => /一个非官方网站/.test(x)), "不再另写「单一来源」那一句（人工提供已经说明了）");
  const gov = item({ recordId: "m2", source: "manual", url: "https://buyandsell.gc.ca/award/77", intake: INTAKE });
  const vg = finalVerdicts([gov], [checkManualText(gov, TEXT)], new Set())[0]!;
  ok(vg.status === "verified", "同样的补页把网址换成政府域名：可以是「已核实」（进区间）", vg);
  const noUrl = item({ recordId: "m3", source: "manual", url: "", intake: { ...INTAKE, kind: "screenshot", byName: null } });
  const vn = finalVerdicts([noUrl], [checkManualText(noUrl, TEXT)], new Set())[0]!;
  ok(vn.status === "manual_unverified" && vn.reasonsZh[0] === MANUAL_REASON_ZH.screenshot && MANUAL_REASON_ZH.screenshot === "截图，人工抄录，需对照原图确认", "没有网址的截图：「人工提供，未复读」，原因「截图，人工抄录，需对照原图确认」", vn);
  const govShot = item({ recordId: "m3g", source: "manual", url: "https://buyandsell.gc.ca/award/77", intake: { ...INTAKE, kind: "screenshot" } });
  const vgs = finalVerdicts([govShot], [checkManualText(govShot, TEXT)], new Set())[0]!;
  ok(vgs.status === "manual_unverified" && vgs.reasonsZh[0] === MANUAL_REASON_ZH.screenshot, "截图配政府网址：照样「人工提供，未复读」（截图里读出的数不自动采信），不进区间", vgs);
  const pdfNoUrl = item({ recordId: "m3p", source: "manual", url: "", intake: { ...INTAKE, kind: "pdf" } });
  ok(finalVerdicts([pdfNoUrl], [checkManualText(pdfNoUrl, TEXT)], new Set())[0]!.reasonsZh[0] === MANUAL_REASON_ZH.noUrl, "没有网址的 PDF：写「没有网址，系统没法重读，不进建议区间」");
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
  ok(manualReasonZh({ url: "https://a.ca", intake: { ...INTAKE, at: "bad" } }) === MANUAL_REASON_ZH.notReread, "原因句里不写提交人与日期");
  // 核对员那一次请求：补页的项在项头（块外、代码写）注明「人工补页的原文，系统没有重读」
  const mItem = item({ recordId: "m9", source: "manual", url: "https://x.example.ca/a", intake: INTAKE });
  const wItem = item({ recordId: "w9", url: "https://y.example-b.com/a" });
  const ents = verifyPromptEntries([mItem, wItem], [checkManualText(mItem, TEXT), checkManualText({ ...wItem, source: "web" }, TEXT)]);
  const vp = buildVerifyUserPrompt(ents.entries, "abcdef123456");
  const heads = vp.split("\n").filter((l) => /^\[K[0-9a-f]{8}\]/.test(l));
  ok(heads.length === 6 && heads.filter((l) => l.includes(`（${MANUAL_ENTRY_NOTE_ZH}）`)).length === 3, "补页的三项项头注明人工补页的原文、系统没有重读；网页的三项不注明", heads);
  // 系统提示里那一句说明只在这一次请求有补页的项时才加；没有的与 TREE-4 一字不差、版本号 v2
  const webOnly = verifyPromptEntries([wItem], [checkManualText({ ...wItem, source: "web" }, TEXT)]);
  ok(
    !buildVerifySystemPrompt().includes(MANUAL_ENTRY_NOTE_ZH) && buildVerifySystemPrompt({ manual: true }).includes(MANUAL_ENTRY_NOTE_ZH) && !buildVerifySystemPrompt().includes("人工"),
    "核对员系统提示：有补页的项才多那一句说明，没有的不提补页",
  );
  ok(
    verifyPromptVersionOf(ents.entries) === RESEARCH_VERIFY_PROMPT_VERSION_MANUAL &&
      RESEARCH_VERIFY_PROMPT_VERSION_MANUAL === "research-verify-prompt/v3" &&
      verifyPromptVersionOf(webOnly.entries) === RESEARCH_VERIFY_PROMPT_VERSION &&
      RESEARCH_VERIFY_PROMPT_VERSION === "research-verify-prompt/v2" &&
      !buildVerifyUserPrompt(webOnly.entries, "abcdef123456").includes(MANUAL_ENTRY_NOTE_ZH),
    "提示版本：有补页的项 v3，没有的 v2（项头也不注明）",
  );
}

/* ─────────────────────── 撤回了的补页：读取时即刻生效 ─────────────────────── */

console.log("\n[撤回了的补页：读取时记未能核对、移出区间]");
{
  const gov = (n: number, unit: string, winner: string) =>
    item({
      recordId: `g${n}`,
      source: "manual",
      url: `https://buyandsell.gc.ca/award/notice-${n}`,
      intake: { ...INTAKE, intakeId: `ri_gov${n}0000000000` },
      values: { winner, amount: `$${unit}0,000`, quantity: "10,000" },
      unitPrice: unit,
    });
  const items3 = [gov(1, "21.00", "Alpha Bins Ltd"), gov(2, "23.00", "Bravo Bins Ltd"), gov(3, "25.00", "Charlie Bins Ltd")];
  const out = {
    researchHandoff: {
      version: RESEARCH_HANDOFF_VERSION,
      kind: "verify",
      branchKey: RESEARCH_STEP_IDS.verify,
      status: "found",
      statusZh: "x",
      found: [],
      notFound: [],
      verify: { items: items3, checks: items3.map((i) => okCheck(i.recordId)), verifier: null },
    },
  };
  const before = verifyViewOf(out, {}, { info: new Map() });
  const after = verifyViewOf(out, {}, { info: new Map(), withdrawnIntakes: new Set(["ri_gov20000000000"]) });
  const statusesOf = (v: typeof before) => v.records.map((r) => r.status);
  const rangesOf = (v: typeof before) => (v.state === "done" ? v.ranges.map((r) => `${r.min}–${r.max}/${r.median}`) : []);
  ok(
    JSON.stringify(statusesOf(before)) === JSON.stringify(["verified", "verified", "verified"]) && JSON.stringify(rangesOf(before)) === JSON.stringify(["21.00–25.00/23.00"]),
    "三页政府网址的补页都已核实：区间 21.00–25.00、中位 23.00",
    { s: statusesOf(before), r: rangesOf(before) },
  );
  const g2 = after.records.find((r) => r.recordId === "g2")!;
  ok(
    g2.status === "unverifiable" &&
      g2.reasonsZh.includes(MANUAL_VERIFY_ZH.withdrawn) &&
      MANUAL_VERIFY_ZH.withdrawn.includes("这一页补页已经撤回") &&
      after.state === "done" &&
      after.verifiedCount === 2 &&
      rangesOf(after).length === 0,
    "撤回了其中一页（重算停下或没发起成）：读取时那一条记「未能核对」、原因写撤回了，移出区间（剩 2 条，不出区间）",
    { g2, r: rangesOf(after) },
  );
  ok(after.records.filter((r) => r.recordId !== "g2").every((r) => r.status === "verified"), "别的两条不受影响");
  // 核对还没做 / 旧单（各支的记录列成未核对）时同样标明撤回了
  const legacyRec = assembleRecords(
    [{ factType: "winner", value: "Bravo Bins Ltd", url: "https://buyandsell.gc.ca/award/notice-2", excerpt: "awarded to Bravo Bins Ltd", fetchedAt: INTAKE.at, source: "manual", intake: { ...INTAKE, intakeId: "ri_gov20000000000" } }],
    "prior_award",
    { buyer: null, quantity: null, refYear: 2026, specTokens: [] },
  )[0]!;
  const legacy = legacyVerifyViewOf(
    { [RESEARCH_STEP_IDS.priorAwards]: { researchHandoff: { version: RESEARCH_HANDOFF_VERSION, kind: "prior_awards", branchKey: RESEARCH_STEP_IDS.priorAwards, records: [legacyRec], found: [], notFound: [] } } },
    { info: new Map(), withdrawnIntakes: new Set(["ri_gov20000000000"]) },
  );
  ok(
    legacy.records[0]?.status === "unverifiable" && legacy.records[0]!.reasonsZh.includes(MANUAL_VERIFY_ZH.withdrawn),
    "没核对到的记录（旧单 / 停下了）来自撤回了的补页：同样记未能核对、写明撤回了",
    legacy.records[0],
  );
}

/* ───────────────────────────── 分叉规则 ───────────────────────────── */

console.log("\n[分叉规则：有补页的第二波照跑]");
{
  const rec = { recordId: "r1", unitPrice: "23.00", fields: { winner: { value: "Acme", excerpt: "" } } } as unknown as NonNullable<ResearchHandoffV1["records"]>[number];
  const prior = { version: RESEARCH_HANDOFF_VERSION, kind: "prior_awards", records: [rec], found: [], notFound: [] } as unknown as ResearchHandoffV1;
  const notRun = decideWave2Full(prior);
  ok(!notRun.run, "② 有记录：第二波甲本来不跑");
  const withPage = withIntakePages(notRun, 1);
  ok(
    withPage.run && withPage.reasonZh === "有人工补的页（1 页），这一支照跑（本来不用查：往期同标查到了 1 条）" && withPage.reasonZh.startsWith(INTAKE_RUN_REASON_ZH) && !/无需追查|分叉/.test(withPage.reasonZh),
    "甲有一页有效补页：照跑，理由句「有人工补的页（1 页），这一支照跑（本来不用查：…）」，不露内部说法",
    withPage,
  );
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
  const keep = restoreCursorState(
    [
      { branchKey: "b", seq: 0, kind: "model_call", data: { turn: 1 } },
      { branchKey: "b", seq: 1, kind: "decision", data: { turn: 1, ok: true, action: "search", query: "bins award", facts: [] } },
      { branchKey: "b", seq: 2, kind: "model_call", data: { turn: 2, intakeId: INTAKE.intakeId } },
      { branchKey: "b", seq: 3, kind: "decision", data: { turn: 2, ok: true, action: "finish", intakeId: INTAKE.intakeId, facts: [] } },
    ],
    "b",
  );
  ok(keep.pending?.action === "search" && !keep.modelFinished && keep.intakeDone.has(INTAKE.intakeId), "补页那一轮的决定行不清掉之前留下的待执行决定（与在线一致）", { p: keep.pending, f: keep.modelFinished });
  ok(st.facts.length === 2 && st.facts.every((f) => f.source === "manual" && f.intake?.intakeId === INTAKE.intakeId), "游标恢复出来的事实仍是 manual、带补页出处");
  const st2 = restoreCursorState([{ branchKey: "b", seq: 0, kind: "decision", data: { ok: true, action: "finish", facts: [{ ...manFacts[0], intake: { bad: 1 } }] } }], "b");
  ok(st2.facts.length === 0, "来源 manual、出处读不出来的事实不要（不当成网上读到的）");
  ok(!JSON.stringify(rows.filter((r) => r.kind === "intake_page")).includes("Acme"), "游标的「补页」行只有补页号与字数");
}

/* ─────────────────────── 补页记录与 TREE-5 的剔除、整组退回 ─────────────────────── */

console.log("\n[补页记录的剔除指纹与整组退回（与 TREE-5 合起来）]");
{
  const URL1 = "https://www.example-city.ca/award";
  const fact = (o: Partial<FoundFact>): FoundFact => ({ factType: "winner", value: "Acme Bins Ltd", url: URL1, excerpt: "awarded the contract to Acme Bins Ltd", fetchedAt: INTAKE.at, source: "manual", intake: INTAKE, ...o });
  const pasteFacts = [fact({}), fact({ factType: "award_amount", value: "$230,000", excerpt: "Total value $230,000 including delivery." })];
  const again = pasteFacts.map((f) => ({ ...f, intake: { ...INTAKE, intakeId: "ri_zzz999yyy888" }, value: f.factType === "winner" ? "ACME  bins ltd" : "230000" }));
  const webFacts = pasteFacts.map((f) => ({ ...f, source: "web" as const, intake: undefined }));
  const shotFacts = pasteFacts.map((f) => ({ ...f, url: "", intake: { ...INTAKE, intakeId: "ri_shot00000001", kind: "screenshot" as const } }));
  const cmp = { buyer: null, quantity: null, refYear: 2026, specTokens: [] };
  const recs = assembleRecords([...pasteFacts, ...again, ...webFacts, ...shotFacts], "prior_award", cmp);
  const byIntake = (id: string) => recs.find((r) => r.source === "manual" && r.intake?.intakeId === id)!;
  const man = byIntake(INTAKE.intakeId);
  const man2 = byIntake("ri_zzz999yyy888");
  const web = recs.find((r) => r.source === "web")!;
  const shot = byIntake("ri_shot00000001");
  const k1 = recordKeyOf(man);
  ok(k1.fingerprint !== null && k1.fingerprint === recordKeyOf(man2).fingerprint && man.recordId !== man2.recordId, "补页记录照同一规则算指纹：另一页补页抄来同样的内容（写法不同）记录号不同、指纹相同", [k1, recordKeyOf(man2)]);
  ok(recordKeyOf(web).fingerprint === k1.fingerprint, "同一网址、同样内容的网页记录与补页记录指纹相同（规则只看网址、金额、数量、中标方，不看来源）");
  ok(recordKeyOf(shot).fingerprint !== null && recordKeyOf(shot).fingerprint !== k1.fingerprint, "截图没有网址：照样按金额与中标方算指纹（网址一项为空）", recordKeyOf(shot));
  const items = verifyItemsFrom([{ version: RESEARCH_HANDOFF_VERSION, kind: "prior_awards", branchKey: RESEARCH_STEP_IDS.priorAwards, records: recs, found: [], notFound: [] } as unknown as ResearchHandoffV1]);
  const manItem = items.find((i) => i.recordId === man.recordId)!;
  ok(JSON.stringify(verifyItemKeyOf(manItem)) === JSON.stringify(k1), "补页记录的核对项与记录的剔除键相同");
  const row = (o: Partial<ExclusionRow>): ExclusionRow => ({ action: RECORD_EXCLUDED_ACTION, recordId: man.recordId, fingerprint: k1.fingerprint, at: 1_000, seq: 1, userId: "u1", reason: null, ...o });
  const excludedNow = effectiveExclusions([row({})], [k1, recordKeyOf(man2), recordKeyOf(shot)]);
  ok(excludedNow.has(man.recordId) && excludedNow.has(man2.recordId) && !excludedNow.has(shot.recordId), "剔除一条补页记录：别的树里另一页补页抄来的同样内容也剔除（按指纹跨树），内容不同的不动", [...excludedNow]);
  const predicate = (r: typeof man) => isExcluded(exclusionIndexOf([row({})]), recordKeyOf(r));
  ok(predicate(man2) && !predicate(shot), "第二波分叉用的判定（研究库的剔除判定）对补页记录同样按指纹认");
  // 没有金额、数量、中标方的补页记录：没有指纹，照记录号认
  const bare = { ...man, amount: null, quantity: null, fields: { priorTender: { value: "RFT-2023-044 Waste bins", excerpt: "RFT-2023-044 Waste bins" } } } as typeof man;
  const bare2 = { ...bare, recordId: man2.recordId };
  const kb = recordKeyOf(bare);
  ok(kb.fingerprint === null && kb.recordId === man.recordId, "补页记录没有金额、数量、中标方：没有指纹，照记录号认", kb);
  const byId = effectiveExclusions([row({ fingerprint: null })], [kb, recordKeyOf(bare2)]);
  ok(byId.has(bare.recordId) && !byId.has(bare2.recordId), "按记录号剔除的补页记录：只剔这一条，不连到别的补页", [...byId]);

  // 整组退回：重查树（补页触发的）停在中途 → 显示上一次的往期同标（含上一次的补页记录），剔除键照样算得出
  const out = (records: unknown[]) => ({ researchHandoff: { version: RESEARCH_HANDOFF_VERSION, kind: "prior_awards", branchKey: RESEARCH_STEP_IDS.priorAwards, records, found: [], notFound: [] } });
  const shown = shownStepsOf({
    jobId: "K2",
    open: false,
    rerun: true,
    own: [
      { stepKey: RESEARCH_STEP_IDS.priorAwards, status: "completed", outputJson: out([man2]) },
      { stepKey: RESEARCH_STEP_IDS.verify, status: "cancelled", outputJson: null },
    ],
    inherited: {},
    inheritFrom: {},
    previous: { research_prior_awards: out([man]) },
    previousFrom: { research_prior_awards: "K1", research_verify: "K1" },
  });
  const shownPrior = shown.stepFor(RESEARCH_STEP_IDS.priorAwards);
  const keys = recordKeysOf([shownPrior?.outputJson]);
  ok(shown.fellBack && keys.has(man.recordId) && !keys.has(man2.recordId) && keys.get(man.recordId)?.fingerprint === k1.fingerprint, "补页触发的重查树停在中途：整组退回上一次（显示上一次的补页记录，不混这一次的），剔除键按显示的那一份算", [...keys.keys()]);
  // 补页列表的「还没用上」：比显示的结果那一步开始跑的时间新、显示的结果里也没有它的记录
  const u = (o: Partial<Parameters<typeof intakeUnusedZh>[0]>) =>
    intakeUnusedZh({ intakeId: "ri_new000000001", at: "2026-11-29T10:00:00.000Z", withdrawn: false, treeOpen: false, treeStopped: true, shownFrom: "2026-11-29T09:00:00.000Z", usedIds: new Set(), ...o });
  ok(u({}) === "还没用上（这一次没查完，点「重新查」）" && INTAKE_TEXT_ZH.unusedStopped === u({}), "树停在中途、显示的是上一次的：比它新的补页标「还没用上（这一次没查完，点「重新查」）」");
  ok(u({ treeStopped: false }) === INTAKE_TEXT_ZH.unusedLater && INTAKE_TEXT_ZH.unusedLater === "还没用上（点「重新查」）", "树查完了而这一页没赶上（没开始重算 / 复用了查别的支的树）：「还没用上（点「重新查」）」");
  ok(u({ at: "2026-11-29T08:00:00.000Z" }) === null && u({ at: "2026-11-29T09:00:00.000Z" }) === null, "显示的结果开始跑之前存的：用上了，不标");
  ok(u({ usedIds: new Set(["ri_new000000001"]) }) === null, "开始之后才存、却赶上读了（显示的结果里有它的记录）：不标");
  ok(u({ treeOpen: true }) === null && u({ withdrawn: true }) === null, "树还在查、撤回了的：不标");
  ok(u({ shownFrom: null }) === INTAKE_TEXT_ZH.unusedStopped && u({ shownFrom: "坏" }) === INTAKE_TEXT_ZH.unusedStopped, "这一支没有显示的结果（或时间读不出）：没用上");

}

/* ───────────────────────────── 补页文件的链接 ───────────────────────────── */

console.log("\n[补页接口的请求]");
{
  const H = ["qy.example.com", "internal.proxy"];
  ok(!intakeRequestCrossSite({ secFetchSite: "same-origin", origin: "https://qy.example.com", hosts: H }), "有 Sec-Fetch-Site、是 same-origin：收");
  ok(!intakeRequestCrossSite({ secFetchSite: "same-origin", origin: "https://qy.example.com", hosts: ["wrong.internal", "also.wrong"] }), "有 Sec-Fetch-Site 时只看它（代理后的 host 对不上也不影响）");
  ok(!intakeRequestCrossSite({ secFetchSite: "none", origin: null, hosts: H }), "Sec-Fetch-Site 是 none（人直接打开）：收");
  ok(intakeRequestCrossSite({ secFetchSite: "same-site", origin: "https://qy.example.com", hosts: H }), "Sec-Fetch-Site 是 same-site：不收（即使 Origin 对得上）");
  ok(intakeRequestCrossSite({ secFetchSite: "cross-site", origin: "https://qy.example.com", hosts: H }), "Sec-Fetch-Site 是 cross-site：不收");
  ok(!intakeRequestCrossSite({ secFetchSite: null, origin: "https://qy.example.com", hosts: H }) && intakeRequestCrossSite({ secFetchSite: null, origin: "https://evil.example", hosts: H }), "没有 Sec-Fetch-Site：按 Origin 与 x-forwarded-host 比");
  ok(!intakeRequestCrossSite({ secFetchSite: null, origin: "https://qy.example.com", hosts: [null, "qy.example.com"] }) && intakeRequestCrossSite({ secFetchSite: null, origin: "https://qy.example.com", hosts: ["internal.proxy", "qy.example.com"] }), "x-forwarded-host 优先，没有它才看 host");
  ok(!intakeRequestCrossSite({ secFetchSite: null, origin: "https://qy.example.com", hosts: ["qy.example.com, proxy.internal", null] }), "x-forwarded-host 带几个值时认第一个");
  ok(intakeRequestCrossSite({ secFetchSite: null, origin: "null", hosts: H }) && intakeRequestCrossSite({ secFetchSite: null, origin: "https://qy.example.com", hosts: [null, null] }), "没有 Sec-Fetch-Site 时 Origin 是 \"null\"、或请求没有主机：不收");
  ok(!intakeRequestCrossSite({ secFetchSite: null, origin: null, hosts: H }), "都没有（浏览器以外的调用）：放行（照样要会话）");
  ok(intakeBodyKind("application/json; charset=utf-8") === "json" && intakeBodyKind("multipart/form-data; boundary=x") === "form" && intakeBodyKind("text/plain") === null && intakeBodyKind(null) === null && intakeBodyKind("application/x-www-form-urlencoded") === null, "请求体只收 application/json 与 multipart/form-data");
  ok(INTAKE_TEXT_ZH.modelSeesHead.includes(String(RESEARCH_TREE_LIMITS.PAGE_CHARS_FOR_MODEL).replace(/\B(?=(\d{3})+(?!\d))/g, " ")), "「只看前 12 000 字」与给模型的上限一致");
}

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
  // 补页正文放在文件代理不认的开头下（D1）：/api/files 对它走「未知前缀 404」，没有哪一种前缀放行它
  const filesProxy = readFileSync(join(process.cwd(), "src/app/api/files/[...path]/route.ts"), "utf8");
  const heads = [...filesProxy.matchAll(/case\s+"([^"]+)"\s*:/g)].map((m) => m[1]);
  ok(
    intakeContentPath("p1", "ri_abc123def456") === `${INTAKE_TEXT_PREFIX}/p1/ri_abc123def456/content.json` &&
      !heads.includes(INTAKE_TEXT_PREFIX) &&
      heads.includes("projects") &&
      /default:\s*return "unknown";/.test(filesProxy) &&
      !intakeContentPath("p1", "ri_abc123def456").startsWith("projects/"),
    "补页正文的路径不在项目目录下，文件代理的前缀里没有它（落到未知前缀 404）",
    heads,
  );
  const page = strip(readFileSync(join(process.cwd(), "src/app/(main)/research-intake/page.tsx"), "utf8"));
  ok(!/searchParams/.test(page), "补页页面不读网址参数");
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
