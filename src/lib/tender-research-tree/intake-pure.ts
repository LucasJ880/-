/**
 * 一键送页（TREE-6）的纯函数：网址清洗（D9）、三种方式的长度与类型校验（D6、D7、D11）、文件头识别、PDF 文字层拼成正文、
 * 补页页面收到的消息校验与等待（D8）、书签小工具的代码（D8）、上限与中文句。
 *
 * 不读库、不联网、只引类型——补页框与补页页面（浏览器里）也用它。服务端的存放与读取在 intake-store.ts，提交后重算在
 * intake.ts。设计见 openspec/changes/research-page-intake/design.md。
 */

import type { IntakeKind } from "./types";

/* ───────────────────────────── 支与方式 ───────────────────────────── */

/** 收补页的四支（往期同标、同类项目、补查、放宽条件）；条款一支不收（D2）。与 fork-rules 的步骤键一致（测试比对） */
export const INTAKE_BRANCH_KEYS = ["research_prior_awards", "research_similar", "research_wave2_full", "research_wave2_relaxed"] as const;
export type IntakeBranchKey = (typeof INTAKE_BRANCH_KEYS)[number];

/** 这四支的中文名（与 fork-rules 的 BRANCH_DEFS 一致；补页页面在浏览器里用，不引服务端模块；测试比对） */
export const INTAKE_BRANCH_LABEL_ZH: Readonly<Record<IntakeBranchKey, string>> = Object.freeze({
  research_prior_awards: "往期同标",
  research_similar: "同类项目（初查）",
  research_wave2_full: "同类项目（补查）",
  research_wave2_relaxed: "同类项目（放宽条件）",
});

export function isIntakeBranchKey(v: unknown): v is IntakeBranchKey {
  return typeof v === "string" && (INTAKE_BRANCH_KEYS as readonly string[]).includes(v);
}

export const INTAKE_KINDS: readonly IntakeKind[] = Object.freeze(["paste", "bookmarklet", "screenshot", "pdf"]);

export const INTAKE_KIND_ZH: Readonly<Record<IntakeKind, string>> = Object.freeze({
  paste: "粘贴",
  bookmarklet: "书签小工具带来的",
  screenshot: "截图",
  pdf: "PDF",
});

export function isIntakeKind(v: unknown): v is IntakeKind {
  return typeof v === "string" && (INTAKE_KINDS as readonly string[]).includes(v);
}

/* ───────────────────────────── 上限（D11） ───────────────────────────── */

export const INTAKE_LIMITS = Object.freeze({
  /** 每支最多几页有效补页、每个项目最多几页（撤回的不算） */
  PER_BRANCH: 5,
  PER_PROJECT: 20,
  /** 一支开跑时最多读几页（最新的优先） */
  PAGES_PER_BRANCH_RUN: 5,
  /** 粘贴的正文（PDF 取出的文字同一上限） */
  TEXT_MIN: 20,
  TEXT_MAX: 50_000,
  /** 截图的抄录 */
  TRANSCRIPTION_MIN: 20,
  TRANSCRIPTION_MAX: 5_000,
  TITLE_MAX: 200,
  URL_MAX: 2_048,
  FILE_NAME_MAX: 120,
  /** 截图与 PDF 都 ≤4 MB：Vercel 函数的请求体上限约 4.5 MB（预发未实测），留出表单其余字段的余量 */
  IMAGE_MAX_BYTES: 4 * 1024 * 1024,
  PDF_MAX_BYTES: 4 * 1024 * 1024,
  /** PDF 只取前几页的文字层 */
  PDF_MAX_PAGES: 50,
  /** 补页页面等书签小工具的内容最多等几毫秒，之后提示复制粘贴 */
  WAIT_MESSAGE_MS: 10_000,
  /** 书签小工具在原页面上等「准备好了」最多几毫秒（含没登录、先去登录的时间） */
  BOOKMARKLET_LISTEN_MS: 600_000,
});

/* ───────────────────────────── 中文句 ───────────────────────────── */

export const INTAKE_TEXT_ZH = Object.freeze({
  branchNotAccepted: "这一支不收补页",
  branchCap: `这一支最多补 ${INTAKE_LIMITS.PER_BRANCH} 页，请先撤回一页`,
  projectCap: `这个项目最多补 ${INTAKE_LIMITS.PER_PROJECT} 页，请先撤回一页`,
  urlRequired: "请填写这一页的网址",
  urlInvalid: "网址只收 http 或 https 开头的",
  urlTooLong: `网址太长（最多 ${INTAKE_LIMITS.URL_MAX} 字）`,
  urlHasCredentials: "网址里不能带用户名或密码",
  textMissing: `请粘贴页面文字（至少 ${INTAKE_LIMITS.TEXT_MIN} 字）`,
  textTooShort: `页面文字太短（至少 ${INTAKE_LIMITS.TEXT_MIN} 字）`,
  textTooLong: `页面文字太长（最多 ${INTAKE_LIMITS.TEXT_MAX} 字），请只粘贴有用的部分`,
  transcriptionTooShort: `请抄下图里的要点（至少 ${INTAKE_LIMITS.TRANSCRIPTION_MIN} 字：合同额、数量、中标方、年份等）`,
  transcriptionTooLong: `抄录太长（最多 ${INTAKE_LIMITS.TRANSCRIPTION_MAX} 字）`,
  imageMissing: "请选一张截图",
  pdfMissing: "请选一份 PDF",
  imageType: "截图只收 PNG、JPG 或 WebP 图片",
  imageTooBig: "截图太大（最多 4 MB），请只截有用的那一块，或者存成 JPG 再传",
  pdfType: "只收 PDF 文件",
  pdfTooBig: "PDF 太大（最多 4 MB），请只留有用的几页，或者把文字粘贴进来",
  pdfNoText: "这份 PDF 没有文字层，请改用截图并抄下要点",
  pdfUnreadable: "这份 PDF 读不出来，请改用截图并抄下要点",
  kindInvalid: "上传的方式不对（只收截图或 PDF）",
  badBody: "请求的格式不对",
  crossSite: "这个请求不是从青砚的页面发来的，没有收",
  /** 请求体超过上限（413；按读到的字节数判，不靠请求头里声明的长度） */
  bodyTooBig: "上传的内容太大（截图与 PDF 最多 4 MB），请只留有用的部分，或者把文字粘贴进来",
  textTooBig: "粘贴的内容太长（正文最多 5 万字），请只留有用的那一部分",
  treeBusy: "调研树还在查，等这一棵查完再补",
  starting: "正在开始调研，请稍后再补",
  storeMissing: "这个环境没有配置文件存储，暂时不能补页",
  saveFailed: "这一页没有存下来，请稍后重试",
  withdrawFailed: "撤回没有成功，请稍后重试",
  notFound: "找不到这一页补页",
  alreadyWithdrawn: "这一页已经撤回过了",
  saved: "这一页已收下，这一支开始重算",
  savedReused: "这一页已收下；调研树已经在查，会用上这一页",
  savedOtherBranch: "这一页已收下，但调研树正在查别的支，这次没用上；查完后点「重新查」",
  savedBusy: "这一页已收下；调研树正在开始，稍后会用上这一页",
  savedNotStarted: "这一页已收下，但重算没开始",
  withdrawn: "已撤回这一页，这一支开始重算",
  withdrawnNoTree: "已撤回这一页",
  withdrawnReused: "已撤回这一页；调研树已经在查，不会再用这一页",
  withdrawnOtherBranch: "已撤回这一页，但调研树正在查别的支，这次没重算；查完后点「重新查」",
  withdrawnBusy: "已撤回这一页；调研树正在开始，不会再用这一页",
  withdrawnNotStarted: "已撤回这一页，但重算没开始",
  rerunHint: "可以点「重新查」",
  popupBlocked: "青砚的补页窗口没有打开（可能被浏览器拦了），请允许本站弹出窗口后再点一次",
  /** 补页页面：opener 为空（对方网站设了 COOP、窗口被换掉）与 10 秒没收到统一这一句 */
  bookmarkletBlocked: "没收到书签小工具带来的内容（有的网站不让带）。可以回到那一页再点一次「送页到青砚」，或复制正文粘贴到下面",
  /** 补页页面：消息里的网址与发消息的那一页的来源对不上（或来源读不出）→ 丢掉网址、保留正文 */
  urlMismatch: "网址与这一页的来源对不上，请自己填",
  /** 交给模型时只看前 12 000 字（与 RESEARCH_TREE_LIMITS.PAGE_CHARS_FOR_MODEL 一致，测试比对） */
  modelSeesHead: "超过 12 000 字时只看前 12 000 字",
  manualNote: "补进来的内容记为人工提供，系统不会去重读这个网址；不是官方网址的不进建议区间",
  urlCleaned: "网址里像登录凭证的部分已去掉",
  /** 补页列表：比这一支当前显示的结果新的补页（显示的那一份没读过它）。树停在中途 / 树查完了而这一页没赶上 */
  unusedStopped: "还没用上（这一次没查完，点「重新查」）",
  unusedLater: "还没用上（点「重新查」）",
  noUrl: "人工上传的文件",
  screenshotSource: "截图，人工抄录",
});

/** 「这一页已收下，但重算没开始：〈原因〉；可以点「重新查」」 */
export function notStartedZh(head: string, reasonZh: string): string {
  return `${head}：${reasonZh}；${INTAKE_TEXT_ZH.rerunHint}`;
}

/* ───────────────────────────── 网址清洗（D9） ───────────────────────────── */

/** 名字完全是这些的查询参数（大小写、下划线、连字符不论）一律去掉 */
const CREDENTIAL_PARAM_EXACT: ReadonlySet<string> = new Set([
  "token",
  "session",
  "sid",
  "auth",
  "key",
  "sig",
  "signature",
  "password",
  "pwd",
  "pass",
  "passwd",
  "code",
  "jwt",
  "ticket",
  "state",
  "nonce",
  "otp",
  "secret",
  "credential",
  "credentials",
  "authkey",
  "apikey",
  "accesskey",
  "cfid",
  "cftoken",
  "samlresponse",
  "samlrequest",
  "relaystate",
  // 账号一类（登录后的平台常把账号名放进网址）
  "login",
  "user",
  "username",
  "email",
  "account",
]);

/** 名字里带着这些的查询参数也去掉（sessionid、access_token、x-amz-signature、PHPSESSID …） */
const CREDENTIAL_PARAM_PARTS: readonly string[] = [
  "token",
  "session",
  "sessid",
  "password",
  "passwd",
  "secret",
  "signature",
  "credential",
  "jwt",
  "apikey",
  "accesskey",
  "authorization",
  "authcode",
  "accesscode",
  "otp",
  "ticket",
  "hmac",
  "csrf",
  "xsrf",
  "bearer",
  "saml",
];

/** 查询参数的名字像不像登录凭证 */
export function isCredentialParamName(raw: string): boolean {
  let name = raw;
  try {
    name = decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    // 认不清的写法照原样比
  }
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!n) return false;
  if (CREDENTIAL_PARAM_EXACT.has(n)) return true;
  return CREDENTIAL_PARAM_PARTS.some((p) => n.includes(p));
}

/** 路径里的会话号（;jsessionid=… 一类；按解码后的路径判，%3Bjsessionid%3D 也认） */
const PATH_SESSION_RE = /;(?:jsessionid|sessionid|phpsessid|sid)=[^/?#;]*/gi;
/** ASP.NET 无 cookie 会话：路径里的 /(S(…))/、/(A(…)S(…))/ 一段 */
const ASPNET_SESSION_RE = /\/\((?:[A-Za-z]\([^)/]*\))+\)(?=\/|$)/g;

function safeDecodePath(p: string): string {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

export type CleanUrlResult = { ok: true; url: string; cleaned: boolean } | { ok: false; reasonZh: string };

/**
 * 补页的网址（D9）：只收 http / https、不超过 2 048 字、不带用户名密码；去掉 # 之后的部分、名字像登录凭证的查询参数与
 * 路径里的会话号。`cleaned`：去掉过像登录凭证的东西（查询参数、路径里的会话号、# 后面带着 = 的一段）。系统不请求这个网址。
 */
export function cleanIntakeUrl(raw: unknown): CleanUrlResult {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlRequired };
  const s = raw.trim();
  if (s.length > INTAKE_LIMITS.URL_MAX) return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlTooLong };
  if (/[\u0000-\u001F\u007F\s]/.test(s)) return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlInvalid };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlInvalid };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlInvalid };
  if (!u.hostname) return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlInvalid };
  if (u.username || u.password) return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlHasCredentials };
  let cleaned = false;
  const hash = u.hash.replace(/^#/, "");
  if (hash && /[=&]/.test(hash)) cleaned = true;
  u.hash = "";
  const decodedPath = safeDecodePath(u.pathname);
  const path = decodedPath.replace(PATH_SESSION_RE, "").replace(ASPNET_SESSION_RE, "");
  if (path !== decodedPath) {
    cleaned = true;
    u.pathname = path || "/";
  }
  const query = u.search.replace(/^\?/, "");
  if (query) {
    const parts = query.split("&").filter(Boolean);
    const kept = parts.filter((p) => !isCredentialParamName(p.split("=")[0] ?? ""));
    if (kept.length !== parts.length) cleaned = true;
    u.search = kept.length ? `?${kept.join("&")}` : "";
  }
  const out = u.toString();
  if (out.length > INTAKE_LIMITS.URL_MAX) return { ok: false, reasonZh: INTAKE_TEXT_ZH.urlTooLong };
  return { ok: true, url: out, cleaned };
}

/* ───────────────────────────── 文字 ───────────────────────────── */

/** 正文与抄录：统一换行、控制字符换成空格（换行与制表符保留）、去掉落单的代理字符、去掉首尾空白 */
export function cleanIntakeText(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .trim();
}

/** 标题：去掉不可见与控制字符、压空白、截到 200 字；空 → null */
export function cleanIntakeTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw
    .normalize("NFC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, INTAKE_LIMITS.TITLE_MAX)
    .trim();
  return t || null;
}

/** 原文件名（只给人看）：去掉路径、控制字符与不常见的符号，截到 120 字；空 → null */
export function cleanIntakeFileName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const base = raw.split(/[\\/]/).pop() ?? "";
  const t = base
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[^\p{L}\p{N}._()\- ]/gu, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, INTAKE_LIMITS.FILE_NAME_MAX);
  return t || null;
}

/* ───────────────────────────── 三种方式的校验 ───────────────────────────── */

export type IntakeCheck<T> = ({ ok: true } & T) | { ok: false; reasonZh: string };

/** 粘贴（含书签小工具带来的）：支、网址（必填）、标题（可空）、正文 20 ～ 50 000 字 */
export function validatePasteIntake(input: {
  branchKey: unknown;
  url: unknown;
  title?: unknown;
  text: unknown;
  via?: unknown;
}): IntakeCheck<{ branchKey: IntakeBranchKey; kind: "paste" | "bookmarklet"; url: string; urlCleaned: boolean; title: string | null; text: string }> {
  if (!isIntakeBranchKey(input.branchKey)) return { ok: false, reasonZh: INTAKE_TEXT_ZH.branchNotAccepted };
  const u = cleanIntakeUrl(input.url);
  if (!u.ok) return u;
  if (typeof input.text !== "string") return { ok: false, reasonZh: INTAKE_TEXT_ZH.textMissing };
  if (input.text.length > INTAKE_LIMITS.TEXT_MAX * 2) return { ok: false, reasonZh: INTAKE_TEXT_ZH.textTooLong };
  const text = cleanIntakeText(input.text);
  if (text.length < INTAKE_LIMITS.TEXT_MIN) return { ok: false, reasonZh: text ? INTAKE_TEXT_ZH.textTooShort : INTAKE_TEXT_ZH.textMissing };
  if (text.length > INTAKE_LIMITS.TEXT_MAX) return { ok: false, reasonZh: INTAKE_TEXT_ZH.textTooLong };
  return {
    ok: true,
    branchKey: input.branchKey,
    kind: input.via === "bookmarklet" ? "bookmarklet" : "paste",
    url: u.url,
    urlCleaned: u.cleaned,
    title: cleanIntakeTitle(input.title),
    text,
  };
}

/** 截图与 PDF 的网址可以不填（出处写「人工上传的文件」） */
export function optionalIntakeUrl(raw: unknown): IntakeCheck<{ url: string | null; urlCleaned: boolean }> {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return { ok: true, url: null, urlCleaned: false };
  const u = cleanIntakeUrl(raw);
  return u.ok ? { ok: true, url: u.url, urlCleaned: u.cleaned } : u;
}

/** 截图的抄录：20 ～ 5 000 字（抄录就是这一页的正文；系统不识别图里的字） */
export function validateTranscription(raw: unknown): IntakeCheck<{ text: string }> {
  if (typeof raw !== "string") return { ok: false, reasonZh: INTAKE_TEXT_ZH.transcriptionTooShort };
  if (raw.length > INTAKE_LIMITS.TRANSCRIPTION_MAX * 2) return { ok: false, reasonZh: INTAKE_TEXT_ZH.transcriptionTooLong };
  const text = cleanIntakeText(raw);
  if (text.length < INTAKE_LIMITS.TRANSCRIPTION_MIN) return { ok: false, reasonZh: INTAKE_TEXT_ZH.transcriptionTooShort };
  if (text.length > INTAKE_LIMITS.TRANSCRIPTION_MAX) return { ok: false, reasonZh: INTAKE_TEXT_ZH.transcriptionTooLong };
  return { ok: true, text };
}

/** 按文件头认文件（不看扩展名与浏览器给的类型）：PNG / JPG / WebP / PDF；认不出 → null */
export function sniffIntakeFile(bytes: Uint8Array): "png" | "jpg" | "webp" | "pdf" | null {
  const b = (i: number) => bytes[i] ?? -1;
  if (bytes.length >= 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 && b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a) return "png";
  if (bytes.length >= 3 && b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "jpg";
  if (bytes.length >= 12 && b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return "webp";
  if (bytes.length >= 5 && b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46 && b(4) === 0x2d) return "pdf";
  return null;
}

export const INTAKE_FILE_CONTENT_TYPE: Readonly<Record<"png" | "jpg" | "webp" | "pdf", string>> = Object.freeze({
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  pdf: "application/pdf",
});

/** 上传的文件（截图或 PDF）：按文件头认类型、看大小 */
export function validateIntakeFile(kind: "screenshot" | "pdf", bytes: Uint8Array | null): IntakeCheck<{ ext: "png" | "jpg" | "webp" | "pdf" }> {
  if (!bytes || bytes.length === 0) return { ok: false, reasonZh: kind === "screenshot" ? INTAKE_TEXT_ZH.imageMissing : INTAKE_TEXT_ZH.pdfMissing };
  const ext = sniffIntakeFile(bytes);
  if (kind === "screenshot") {
    if (ext !== "png" && ext !== "jpg" && ext !== "webp") return { ok: false, reasonZh: INTAKE_TEXT_ZH.imageType };
    if (bytes.length > INTAKE_LIMITS.IMAGE_MAX_BYTES) return { ok: false, reasonZh: INTAKE_TEXT_ZH.imageTooBig };
    return { ok: true, ext };
  }
  if (ext !== "pdf") return { ok: false, reasonZh: INTAKE_TEXT_ZH.pdfType };
  if (bytes.length > INTAKE_LIMITS.PDF_MAX_BYTES) return { ok: false, reasonZh: INTAKE_TEXT_ZH.pdfTooBig };
  return { ok: true, ext };
}

/**
 * PDF 的文字层 → 正文（D7）：只取前 50 页，有文字的页按「〔第 N 页〕」分页拼起来，最多 50 000 字；一页文字都没有
 * （扫描件）→ null。
 */
export function pdfIntakeText(pages: ReadonlyArray<{ pageNumber: number; contentText: string }>): { text: string; pagesWithText: number; pagesRead: number } | null {
  const head = pages.slice(0, INTAKE_LIMITS.PDF_MAX_PAGES);
  const parts: string[] = [];
  for (const p of head) {
    const t = cleanIntakeText(p.contentText);
    if (!t) continue;
    parts.push(`〔第 ${p.pageNumber} 页〕\n${t}`);
  }
  if (parts.length === 0) return null;
  return { text: parts.join("\n\n").slice(0, INTAKE_LIMITS.TEXT_MAX).trim(), pagesWithText: parts.length, pagesRead: head.length };
}

/* ───────────────────────────── 书签小工具与补页页面（D8） ───────────────────────────── */

/** 补页页面加载后发给打开它的窗口的「准备好了」（不带数据） */
export const INTAKE_READY_TYPE = "qingyan-intake-ready" as const;
/** 书签小工具交完一次就摘掉监听（再点一次书签是新的一次，交的是那时的页面） */
/** 书签小工具交过来的内容 */
export const INTAKE_MESSAGE_TYPE = "qingyan-page-intake" as const;
/** 补页页面的路径（不带任何参数） */
export const INTAKE_PAGE_PATH = "/research-intake" as const;
/** 书签小工具打开的窗口名（再点一次复用同一个窗口） */
export const INTAKE_WINDOW_NAME = "qingyan_research_intake" as const;
/** 书签小工具把这一次的监听挂在原页面 window 的这个属性上：同一页（单页应用不换文档）再点一次，先摘掉上一次没交出去的监听 */
export const INTAKE_LISTENER_KEY = "__qingyanIntakeListener" as const;

/** 青砚的地址 → 只留协议与主机（只收 http / https）；不对 → null */
export function intakeOriginOf(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * 书签小工具（一个 `javascript:` 链接）。点它：打开青砚的补页页面（网址不带任何参数）；等那个窗口发来「准备好了」、且消息
 * 确实来自它打开的那个窗口与青砚的地址，才用指定了青砚地址的 postMessage 交过去当前页的网址、标题与正文（innerText，最多
 * 50 000 字），交完立刻摘掉监听（只交一次）。只读 `location.href`、`document.title`、`document.body.innerText`；不读
 * cookie、本地存储、会话存储与表单，不发任何请求。弹窗被拦时提示一句。10 分钟后不再等（含先去登录的时间）。
 * 同一页再点一次（单页应用里文档不换、同名窗口被复用）：先摘掉上一次还没交出去的监听（挂在 `window[INTAKE_LISTENER_KEY]`），
 * 只有这一次的监听会回「准备好了」——交的是这一次的页面。
 */
export function bookmarkletCode(qingyanOrigin: string): string {
  const origin = intakeOriginOf(qingyanOrigin);
  if (!origin) throw new Error("青砚的地址只收 http / https");
  const j = (v: unknown) => JSON.stringify(v);
  const code =
    `(function(){var o=${j(origin)};` +
    `var d={type:${j(INTAKE_MESSAGE_TYPE)},url:String(location.href),title:String(document.title||""),` +
    `text:String(document.body?document.body.innerText:"").slice(0,${INTAKE_LIMITS.TEXT_MAX})};` +
    `var w=window.open(o+${j(INTAKE_PAGE_PATH)},${j(INTAKE_WINDOW_NAME)});` +
    `if(!w){alert(${j(INTAKE_TEXT_ZH.popupBlocked)});return}` +
    `var k=${j(INTAKE_LISTENER_KEY)};if(window[k])window.removeEventListener("message",window[k]);` +
    `var x=function(){window.removeEventListener("message",h);if(window[k]===h)window[k]=null};` +
    `var h=function(e){if(e.source!==w||e.origin!==o||!e.data||e.data.type!==${j(INTAKE_READY_TYPE)})return;x();w.postMessage(d,o)};` +
    `window[k]=h;window.addEventListener("message",h);` +
    `setTimeout(x,${INTAKE_LIMITS.BOOKMARKLET_LISTEN_MS})})();`;
  return `javascript:${code}`;
}

export type IntakeMessage = { url: string; urlCleaned: boolean; title: string | null; text: string };

/**
 * 补页页面收到的消息（不可信资料）：类型对、网址只收 http / https（清洗过）、标题与正文是字符串且不超长；不合格 → null
 * （不显示、不提交）。正文太短照样收下（提交时再说「太短」）。
 */
export function parseIntakeMessage(data: unknown): IntakeMessage | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d.type !== INTAKE_MESSAGE_TYPE) return null;
  if (typeof d.url !== "string" || typeof d.text !== "string") return null;
  if (d.title !== undefined && d.title !== null && typeof d.title !== "string") return null;
  if (d.url.length > INTAKE_LIMITS.URL_MAX || d.text.length > INTAKE_LIMITS.TEXT_MAX) return null;
  if (typeof d.title === "string" && d.title.length > INTAKE_LIMITS.TITLE_MAX * 10) return null;
  const u = cleanIntakeUrl(d.url);
  if (!u.ok) return null;
  return { url: u.url, urlCleaned: u.cleaned, title: cleanIntakeTitle(d.title), text: cleanIntakeText(d.text) };
}

/** 补页页面收下的一条消息：网址只在与发消息那一页的来源一致时留下（否则 null、`urlMismatch`）；`sourceHost` 是那一页的主机 */
export type AcceptedIntakeMessage = {
  url: string | null;
  urlCleaned: boolean;
  urlMismatch: boolean;
  title: string | null;
  text: string;
  sourceHost: string | null;
};

/**
 * 补页页面收消息（D8；`origin` 是 MessageEvent.origin，浏览器给的、发消息那一页的来源）：形状不对 → null（不显示）；
 * 来源是 "null"（沙箱页、data: 页）读不出、或消息里网址的来源与它不一样 → 丢掉网址、保留正文，记 `urlMismatch`
 * （外站能改掉页面里的 String、抢先回一条带政府网址的假消息——网址只认浏览器给的来源）。
 */
export function acceptIntakeMessage(origin: unknown, data: unknown): AcceptedIntakeMessage | null {
  const m = parseIntakeMessage(data);
  if (!m) return null;
  const from = typeof origin === "string" && origin !== "null" ? intakeOriginOf(origin) : null;
  let claimed: string | null = null;
  try {
    claimed = new URL(m.url).origin;
  } catch {
    claimed = null;
  }
  const sourceHost = from ? new URL(from).host : null;
  if (!from || claimed !== from) return { url: null, urlCleaned: false, urlMismatch: true, title: m.title, text: m.text, sourceHost };
  return { url: m.url, urlCleaned: m.urlCleaned, urlMismatch: false, title: m.title, text: m.text, sourceHost };
}

export type IntakePagePhase = "ask" | "no_opener" | "waiting" | "received" | "timeout";

/**
 * 补页页面现在处在哪一步：收到了 → received；不是书签小工具打开的（opener 为空）→ no_opener；人还没点「接收」→ ask；
 * 点了之后等满 10 秒 → timeout；否则 waiting。no_opener 与 timeout 给同一句提示。
 */
export function intakePagePhaseOf(input: { hasOpener: boolean; requested: boolean; received: boolean; elapsedMs: number }): IntakePagePhase {
  if (input.received) return "received";
  if (!input.hasOpener) return "no_opener";
  if (!input.requested) return "ask";
  return input.elapsedMs >= INTAKE_LIMITS.WAIT_MESSAGE_MS ? "timeout" : "waiting";
}

/* ───────────────────────────── 补页接口的请求 ───────────────────────────── */

/**
 * 补页接口只收本站页面发来的请求（D10）。主路径靠浏览器给的 Sec-Fetch-Site（现代浏览器都带，不经代理改写）：有这个头时只放行
 * same-origin 与 none，same-site、cross-site 一律不收。没有这个头时才退回比 Origin 的主机与请求的主机（x-forwarded-host 的
 * 第一个值优先，没有再看 host；Origin 是 "null" 或读不出也不收）；Origin 也没有（浏览器以外的调用）→ 放行（照样要会话与写权限）。
 * `hosts` 按优先顺序给：[x-forwarded-host, host]。
 */
export function intakeRequestCrossSite(h: { secFetchSite: string | null; origin: string | null; hosts: ReadonlyArray<string | null> }): boolean {
  const site = (h.secFetchSite ?? "").trim().toLowerCase();
  if (site) return site !== "same-origin" && site !== "none";
  if (h.origin === null || h.origin === undefined) return false;
  let originHost = "";
  try {
    originHost = new URL(h.origin).host.toLowerCase();
  } catch {
    return true;
  }
  const requestHost = h.hosts.map((x) => (x ?? "").split(",")[0]!.trim().toLowerCase()).find(Boolean) ?? "";
  return !requestHost || requestHost !== originHost;
}

/** 请求体的类型：粘贴与撤回只收 application/json，截图与 PDF 只收 multipart/form-data；别的 → null（415） */
export function intakeBodyKind(contentType: string | null): "json" | "form" | null {
  const ct = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (ct === "application/json") return "json";
  if (ct === "multipart/form-data") return "form";
  return null;
}

/* ───────────────────────────── 补页的文件 ───────────────────────────── */

/** 补页原文件（截图、PDF）在私有文件存储里的目录（经 /api/files 读要项目读权限；正文另放，见 intake-store.ts intakeContentPath） */
export function intakeDirOf(projectId: string, intakeId: string): string {
  return `projects/${projectId}/research-intake/${intakeId}`;
}

/** 经文件代理读的补页原文件地址才渲染成链接（别的一律不当链接） */
export function isIntakeFileUrl(u: unknown): u is string {
  return typeof u === "string" && /^\/api\/files\/projects\/[A-Za-z0-9_-]+\/research-intake\/[A-Za-z0-9_-]+\/original\.(?:png|jpg|webp|pdf)$/.test(u);
}

/**
 * 这一页补页是不是比这一支当前显示的结果新（显示的那一份没读过它）→ 补页列表上的小标；用上了、撤回了、树还在查 → null。
 * `shownFrom`：显示的结果那一步开始跑的时间（没有显示的结果为 null）；`usedIds`：显示的结果里来自补页的记录的补页号
 * （开始之后才存进来、却赶上读了的，也算用上）。树停在中途或停下了用「这一次没查完」，查完了而没赶上用「点重新查」。
 */
export function intakeUnusedZh(i: {
  intakeId: string;
  at: string;
  withdrawn: boolean;
  treeOpen: boolean;
  treeStopped: boolean;
  shownFrom: string | null;
  usedIds: ReadonlySet<string>;
}): string | null {
  if (i.withdrawn || i.treeOpen || i.usedIds.has(i.intakeId)) return null;
  const at = Date.parse(i.at);
  const from = i.shownFrom ? Date.parse(i.shownFrom) : Number.NaN;
  if (Number.isFinite(at) && Number.isFinite(from) && at <= from) return null;
  return i.treeStopped ? INTAKE_TEXT_ZH.unusedStopped : INTAKE_TEXT_ZH.unusedLater;
}

/** 补页号的形状（审计行与请求里只认这种） */
export function isIntakeId(v: unknown): v is string {
  return typeof v === "string" && /^ri_[a-z0-9]{8,40}$/.test(v);
}

/** 日期（给人看）：ISO → 「2026-11-29」 */
export function intakeDateZh(iso: string | null | undefined): string {
  if (!iso) return "";
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  return m ? m[1]! : "";
}
