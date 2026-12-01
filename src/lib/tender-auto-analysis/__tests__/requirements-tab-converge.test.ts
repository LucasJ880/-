/**
 * FIX-22「招标要求」页签收口——纯函数与源码接线（无 DB，CI 子集里也跑）
 *   npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge.test.ts
 *
 * 纯函数（requirement-matrix.ts）：九种状态的完成判定与第二句、旧管线失败的两句白话、五态与确认状态的对应表（D4）、
 * 行上显示（D8）、计数口径（D11）、批量按钮与确认框文案（D9）、中文化状态与重读何时停（D16）、补翻开始与次数（D15）、
 * 时间预算（D18）、分析者模式的页签按分区过滤（D13）。
 * 源码接线：面板只留进度、拿到最新一条就渲染插槽，页签把插槽对象原样展开给卡片，卡片的读写、409 与重新加载、
 * 批量都过确认框、写入都带 matrixVersion: 2，自动与手动补翻走同一个函数，读接口经可替换的依赖交出补翻，投标草稿不收已驳回。
 * 模块不存在（改动前）时纯函数部分整体记失败，源码部分照样逐条报出。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 800) : "");
  }
}

const ROOT = process.cwd();
const raw = (p: string) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), "utf8") : "");
/** 去掉注释（块注释、JSX 注释、整行注释）后压平空白 */
const code = (p: string) =>
  raw(p)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\s+/g, " ");

/** 从 start 处起第一个「{」开始的整块（含配对的「}」） */
function block(src: string, start: number): string {
  if (start < 0) return "";
  const open = src.indexOf("{", start);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return src.slice(open);
}
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

const PANEL = "src/components/tender-analysis/analysis-panel.tsx";
const CARD = "src/components/tender-analysis/bid-fit-matrix-card.tsx";
const TAB = "src/components/project-detail/tabs/requirements-tab.tsx";
const SYNTH = "src/components/tender-analysis/analyst-synthesis-view.tsx";
const ROUTE = "src/app/api/projects/[id]/bid-fit/route.ts";
const TRANSLATE = "src/app/api/projects/[id]/bid-fit/translate/route.ts";
const RUNS = "src/app/api/projects/[id]/tender-analysis/runs/route.ts";
const DRAFT_ROUTE = "src/app/api/projects/[id]/bid-draft/route.ts";
const MATRIX = "src/lib/tender-auto-analysis/requirement-matrix.ts";
const WRITE = "src/lib/tender-auto-analysis/requirement-matrix-write.ts";
const BACKFILL = "src/lib/tender-auto-analysis/zh-backfill.ts";

async function main() {
  console.log("FIX-22「招标要求」页签收口 — 纯函数与接线");

  /* ══════════ A. 改动前就会判红的几条 ══════════ */
  console.log("\n[改动前的四处]");
  const route = code(ROUTE);
  ok(
    !/status: \{ in: \["REVIEW_REQUIRED", "APPROVED"\] \}/.test(route) && /orderBy: \{ createdAt: "desc" \}/.test(route),
    "矩阵只取等待审核 / 已批准：读接口改为取该项目最新创建的一条（不分状态）",
  );
  ok(!/take: 300/.test(route), "读接口只列 300 条：读接口不再设条数上限");
  const panel = code(PANEL);
  ok(
    !/tab === "requirements"/.test(panel) && !/r\.chineseTranslation/.test(panel) && !/type="checkbox"/.test(panel),
    "面板里还有要求列表：面板不再渲染要求列表与勾选框",
  );
  const card = code(CARD);
  ok(
    !/applyMemory\("exact"\)/.test(card) && !/mode: "exact"/.test(card) && !/autoAppliedRef/.test(card),
    "卡片加载即自动带入：卡片不再在加载后自动调用逐字一致的带入",
  );

  /* ══════════ B. 纯函数 ══════════ */
  console.log("\n[纯函数]");
  const m = await import("../requirement-matrix").catch((e: unknown) => {
    console.error("  （纯函数模块加载失败：", e instanceof Error ? e.message.split("\n")[0] : String(e), "）");
    return null;
  });
  if (!m) {
    ok(false, "纯函数模块 requirement-matrix.ts 存在并能加载");
  } else {
    // B1 完成判定（D1、D3）
    const ALL = ["PENDING", "EXTRACTING", "ANALYZING", "REVIEW_REQUIRED", "APPROVED", "FAILED", "SUPERSEDED", "AGENT_ANALYZING", "AGENT_FAILED"];
    ok(
      ALL.filter((s) => m.isRunCompleted(s)).join() === "REVIEW_REQUIRED,APPROVED",
      "九种状态：只有等待审核与已批准判为已完成",
      ALL.map((s) => [s, m.isRunCompleted(s)]),
    );
    ok(!m.isRunCompleted(null) && !m.isRunCompleted("UNKNOWN_X"), "没有状态、不认得的状态都算未完成");

    // B2 第二句（D3 的表）
    const lines = (status: string, willAutoRetry = false, requirementCount = 5) =>
      m.matrixIncompleteLines({ status, willAutoRetry, requirementCount });
    const HEAD = "本次分析未完成，以下可能不全";
    ok(
      ["PENDING", "EXTRACTING", "ANALYZING", "AGENT_ANALYZING"].every((s) => lines(s).join("|") === `${HEAD}|分析完成后才能标注`),
      "等待分析、正在提取、正在分析、AI 数字员工分析中：「分析完成后才能标注」",
    );
    ok(lines("FAILED", true).join("|") === `${HEAD}|分析完成后才能标注`, "分析失败、系统还会自动重试：「分析完成后才能标注」", lines("FAILED", true));
    ok(lines("FAILED", false).join("|") === `${HEAD}|重新分析完成后才能标注`, "分析失败、不会再自动重试：「重新分析完成后才能标注」", lines("FAILED", false));
    ok(lines("SUPERSEDED").join("|") === `${HEAD}|重新分析完成后才能标注`, "已由新分析替代：「重新分析完成后才能标注」");
    ok(lines("AGENT_FAILED").join("|") === `${HEAD}|继续或重新分析完成后才能标注`, "AI 分析未完成：「继续或重新分析完成后才能标注」");
    ok(
      lines("AGENT_ANALYZING", false, 0).join("|") === `${HEAD}|分析完成后才能标注|这次分析还没有摘出要求`,
      "分析中还没有要求：两句之后加「这次分析还没有摘出要求」",
    );
    ok(lines("REVIEW_REQUIRED").length === 0 && lines("APPROVED", false, 0).length === 0, "已完成时一句都不出");

    // B3 是否还会自动重试
    const now = new Date("2026-11-30T12:00:00Z");
    ok(
      m.runWillAutoRetry({ status: "FAILED", nextAttemptAt: now }) === true &&
        m.runWillAutoRetry({ status: "FAILED", nextAttemptAt: null }) === false &&
        m.runWillAutoRetry({ status: "AGENT_FAILED", nextAttemptAt: now }) === false &&
        m.runWillAutoRetry({ status: "PENDING", nextAttemptAt: now }) === false,
      "「还会自动重试」= 状态为分析失败且下次重试时间不为空",
    );

    // B4 旧管线失败的白话（D13）
    ok(
      m.legacyFailureLine({ status: "FAILED", willAutoRetry: true }) === "这次分析出错了，系统会自动重试。" &&
        m.legacyFailureLine({ status: "FAILED", willAutoRetry: false }) === "这次分析出错停下了，不会再自动重试，请重新分析。",
      "旧管线「分析失败」：还会重试与不会重试各一句固定白话",
    );
    ok(
      ["AGENT_FAILED", "REVIEW_REQUIRED", "SUPERSEDED", "PENDING"].every((s) => m.legacyFailureLine({ status: s, willAutoRetry: false }) === null) &&
        m.legacyFailureLine.length === 1,
      "其它状态不出这句；函数只收状态与是否重试（没有地方传内部错误文本）",
    );

    // B5 五态推出确认状态（D4 的表）
    const d = (runStatus: string, mode: string, target: string | null, reviewStatus: string, hasFit: boolean) =>
      m.decideRowWrite({ runStatus, mode, target, row: { reviewStatus, hasFit } } as Parameters<typeof m.decideRowWrite>[0]);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    ok(
      ["AI_EXTRACTED", "CONFIRMED", "REJECTED"].every((rs) => same(d("REVIEW_REQUIRED", "single", "RFI", rs, rs === "REJECTED"), { kind: "apply", fit: "RFI", review: "CONFIRMED" })),
      "等待审核 · 选五态 X：不论原来是待确认、已确认还是已驳回，写入 X 并改为已确认",
    );
    ok(same(d("REVIEW_REQUIRED", "single", "NOT_A_REQUIREMENT", "AI_EXTRACTED", true), { kind: "apply", fit: "remove", review: "REJECTED" }), "等待审核 · 「这不是要求」：去掉五态、改为已驳回");
    ok(
      same(d("REVIEW_REQUIRED", "batch", "HAVE", "AI_EXTRACTED", false), { kind: "apply", fit: "HAVE", review: "CONFIRMED" }) &&
        same(d("REVIEW_REQUIRED", "batch", "HAVE", "CONFIRMED", false), { kind: "apply", fit: "HAVE", review: "CONFIRMED" }) &&
        same(d("REVIEW_REQUIRED", "batch", "HAVE", "AI_EXTRACTED", true), { kind: "skip" }) &&
        same(d("REVIEW_REQUIRED", "batch", "HAVE", "REJECTED", false), { kind: "skip" }),
      "等待审核 · 批量「设为已有」：只作用于没有五态、也不是已驳回的行，写入已有并改为已确认",
    );
    ok(
      same(d("REVIEW_REQUIRED", "memory", "PARTNER", "AI_EXTRACTED", false), { kind: "apply", fit: "PARTNER", review: "CONFIRMED" }) &&
        same(d("REVIEW_REQUIRED", "memory", "PARTNER", "AI_EXTRACTED", true), { kind: "skip" }) &&
        same(d("REVIEW_REQUIRED", "memory", "PARTNER", "REJECTED", false), { kind: "skip" }),
      "等待审核 · 采纳历史建议：只作用于有候选、没有五态、不是已驳回的行，写入候选那项并改为已确认",
    );
    ok(
      same(d("REVIEW_REQUIRED", "confirm_marked", null, "AI_EXTRACTED", true), { kind: "apply", fit: "keep", review: "CONFIRMED" }) &&
        same(d("REVIEW_REQUIRED", "confirm_marked", null, "AI_EXTRACTED", false), { kind: "skip" }) &&
        same(d("REVIEW_REQUIRED", "confirm_marked", null, "CONFIRMED", true), { kind: "skip" }) &&
        same(d("REVIEW_REQUIRED", "confirm_marked", null, "REJECTED", true), { kind: "skip" }),
      "等待审核 · 「把这 N 条一并确认」：只作用于有五态而待确认的行，五态不变、改为已确认",
    );
    ok(
      same(d("APPROVED", "single", "PARTNER", "CONFIRMED", true), { kind: "apply", fit: "PARTNER", review: "keep" }) &&
        same(d("APPROVED", "single", "HAVE", "AI_EXTRACTED", false), { kind: "apply", fit: "HAVE", review: "keep" }) &&
        same(d("APPROVED", "single", "HAVE", "REJECTED", false), { kind: "reject" }),
      "已批准 · 选五态：已确认、待确认的行只改五态，审阅状态不变；已驳回的行拒绝",
    );
    ok(
      same(d("APPROVED", "batch", "HAVE", "AI_EXTRACTED", false), { kind: "apply", fit: "HAVE", review: "keep" }) &&
        same(d("APPROVED", "memory", "BUILD", "CONFIRMED", false), { kind: "apply", fit: "BUILD", review: "keep" }) &&
        same(d("APPROVED", "batch", "HAVE", "REJECTED", false), { kind: "skip" }),
      "已批准 · 批量与采纳：只填五态，不改审阅状态，不碰已驳回的行",
    );
    ok(
      m.matrixRequestRejection({ runStatus: "APPROVED", mode: "single", target: "NOT_A_REQUIREMENT" }) === "approved_locked" &&
        m.matrixRequestRejection({ runStatus: "APPROVED", mode: "confirm_marked", target: null }) === "approved_locked" &&
        m.matrixRequestRejection({ runStatus: "APPROVED", mode: "single", target: "HAVE" }) === null &&
        m.matrixRequestRejection({ runStatus: "REVIEW_REQUIRED", mode: "single", target: "NOT_A_REQUIREMENT" }) === null,
      "已批准时「这不是要求」与「一并确认」整次拒绝；等待审核时不拒",
    );
    ok(m.MATRIX_VERSION === 2 && m.BID_FIT_VALUES.join() === "HAVE,BUILD,PARTNER,RFI,NO_GO" && m.NOT_A_REQUIREMENT === "NOT_A_REQUIREMENT", "写入版本号为 2；五态取值不变，「这不是要求」不是第六种五态");
    ok(
      m.MATRIX_ERRORS.stalePage.zh === "页面版本过旧，请刷新页面后再标注" &&
        m.MATRIX_ERRORS.incomplete.zh === "这次分析未完成，完成后才能标注" &&
        m.MATRIX_ERRORS.staleRun.zh === "页面上的分析已有更新，已为你重新加载" &&
        m.MATRIX_ERRORS.approvedRejectedRow.zh === "批准后已驳回的要求不能再标注",
      "409 的几句白话",
    );

    // B6 行上显示（D8）
    const label = (reviewStatus: string, fit: string | null, runStatus = "REVIEW_REQUIRED") => m.rowStatusLabel({ reviewStatus, fit, runStatus });
    ok(
      [label("REJECTED", "HAVE"), label("CONFIRMED", null), label("AI_EXTRACTED", "RFI"), label("AI_EXTRACTED", null)].join("|") === "这不是要求|已确认（未标）|需 RFI · 待确认|未标",
      "上线前的四种组合依次显示「这不是要求」「已确认（未标）」「需 RFI · 待确认」「未标」",
    );
    ok(label("AI_EXTRACTED", "HAVE", "APPROVED") === "已有 · 批准前没确认，不进询价单" && label("CONFIRMED", "HAVE", "APPROVED") === "已有", "已批准分析上待确认的行：「已有 · 批准前没确认，不进询价单」");

    // B7 计数口径（D11）
    const rows = [
      { id: "a", reviewStatus: "REJECTED" },
      { id: "b", reviewStatus: "CONFIRMED" },
      { id: "c", reviewStatus: "AI_EXTRACTED" },
      { id: "d", reviewStatus: "AI_EXTRACTED" },
    ];
    const marks = { a: { fit: "RFI" }, c: { fit: "RFI" }, zz: { fit: "HAVE" } };
    const c = m.matrixCounts(rows, marks);
    ok(
      c.review.rejected === 1 && c.review.confirmed === 1 && c.review.pending === 2 && c.fit.RFI === 1 && c.fit.HAVE === 0 && c.markedPending === 1,
      "已驳回的行带着旧标注：「需 RFI」计数不算它，「已驳回」计数算它；不在这次分析里的键不算",
      c,
    );
    ok(
      m.markedPendingIds(rows, marks).join() === "c" && m.batchEligibleIds(rows, marks).join() === "b,d",
      "「已标的 N 条还没算确认」只数有五态而待确认的；批量只取没有五态、也不是已驳回的",
    );

    // B8 批量按钮（D11 300 条）
    ok(
      m.batchHaveLabel(9) === "未标 9 条全部设为已有" && m.batchHaveLabel(301) === "未标 301 条，先把前 300 条设为已有" && m.MATRIX_BATCH_LIMIT === 300,
      "未标的超过 300 条时按钮写「未标 N 条，先把前 300 条设为已有」",
    );
    const ids = Array.from({ length: 320 }, (_, i) => `r${i}`);
    ok(m.firstBatch(ids).length === 300 && m.firstBatch(ids)[299] === "r299", "一次点击只取前 300 条");

    // B9 确认框文案（D9、G12）
    const inReview = m.batchConfirmZh({ kind: "all", count: 9, runStatus: "REVIEW_REQUIRED" });
    const approved = m.batchConfirmZh({ kind: "group", count: 3, runStatus: "APPROVED" });
    const memory = m.batchConfirmZh({ kind: "memory", count: 4, runStatus: "REVIEW_REQUIRED" });
    const marked = m.batchConfirmZh({ kind: "confirm_marked", count: 3, runStatus: "REVIEW_REQUIRED" });
    ok(
      inReview.includes("9 条") && inReview.includes("这些要求会算作已确认，属于供应商侧的会进询价单") &&
        approved.includes("3 条") && approved.includes("批准后的标注不改确认状态，没确认的不会进询价单") && !approved.includes("会算作已确认") &&
        memory.includes("4 条") && memory.includes("会算作已确认") && marked.includes("3 条") && marked.includes("会算作已确认"),
      "批量确认框：写明条数；等待审核时写明会算作已确认并进询价单，批准后写明不改确认状态",
      { inReview, approved, memory, marked },
    );

    // B10 中文化（D15、D16、D18）
    const T0 = Date.parse("2026-11-30T12:00:00Z");
    const iso = (ms: number) => new Date(ms).toISOString();
    const rec = m.zhBackfillOf(undefined);
    ok(rec.startedAt === null && rec.autoAttempts === 0 && rec.last === null, "摘要里没有补翻记录时按全空算");
    ok(
      m.zhBackfillInProgress({ ...rec, startedAt: iso(T0 - 10_000), startedKind: "auto" }, T0) === true &&
        m.zhBackfillInProgress({ ...rec, startedAt: iso(T0 - 151_000), startedKind: "auto" }, T0) === false &&
        m.zhBackfillInProgress({ ...rec, startedAt: iso(T0 - 10_000), startedKind: "auto", last: { at: iso(T0 - 5_000), kind: "auto", translated: 1, failed: 0 } }, T0) === false,
      "「有补翻在进行」= 开始不到 150 秒且这一次还没写下结果",
    );
    const start = (r: ReturnType<typeof m.zhBackfillOf>, kind: "auto" | "manual") => m.decideZhBackfillStart(r, kind, T0);
    const s1 = start(rec, "auto");
    ok(s1.ok === true && s1.ok && s1.next.autoAttempts === 1 && s1.next.startedKind === "auto" && s1.next.autoLastTranslated === null && s1.next.startedAt === iso(T0), "第 1 次自动补翻：记开始时间、方式，次数 +1", s1);
    const afterFirst = (translated: number) => ({ ...rec, startedAt: iso(T0 - 200_000), startedKind: "auto" as const, autoAttempts: 1, autoLastTranslated: translated, last: { at: iso(T0 - 100_000), kind: "auto" as const, translated, failed: 0 } });
    const s2 = start(afterFirst(0), "auto");
    ok(s2.ok === false && !s2.ok && s2.reason === "no_attempts", "第 1 次一条也没译成：不发第 2 次");
    const s3 = start(afterFirst(100), "auto");
    ok(s3.ok === true && s3.ok && s3.next.autoAttempts === 2, "第 1 次译成至少 1 条：可以发第 2 次");
    const s4 = start({ ...afterFirst(100), autoAttempts: 2 }, "auto");
    ok(s4.ok === false && !s4.ok && s4.reason === "no_attempts", "两次用完不再自动补翻");
    const interrupted = { ...rec, startedAt: iso(T0 - 200_000), startedKind: "auto" as const, autoAttempts: 1, autoLastTranslated: null, last: null };
    const s5 = start(interrupted, "auto");
    ok(s5.ok === false && !s5.ok && s5.reason === "no_attempts", "第 1 次中断（开始超过 150 秒、没写下结果）按没有进展算，不发第 2 次");
    const busy = { ...rec, startedAt: iso(T0 - 20_000), startedKind: "auto" as const, autoAttempts: 1 };
    const s6 = start(busy, "auto");
    const s7 = start(busy, "manual");
    ok(s6.ok === false && !s6.ok && s6.reason === "in_progress" && s7.ok === false && !s7.ok && s7.reason === "in_progress", "补翻进行中：自动、手动都不再开始");
    const s8 = start({ ...afterFirst(0), autoAttempts: 2 }, "manual");
    ok(s8.ok === true && s8.ok && s8.next.autoAttempts === 2 && s8.next.startedKind === "manual", "手动补翻不占自动次数");
    ok(Object.keys(s1.ok ? s1.next : {}).sort().join() === "autoAttempts,autoLastTranslated,last,startedAt,startedKind", "补翻记录只有开始时间、方式、自动次数、上次译成几条与上次结果：不记是谁、哪个进程", s1);

    const st = (o: Partial<Parameters<typeof m.zhStateFor>[0]>) =>
      m.zhStateFor({ completed: true, isLatest: true, englishRequirementCount: 0, englishOtherCount: 0, record: rec, now: T0, ...o });
    const exhausted = { ...afterFirst(0) };
    const five = [
      st({}),
      st({ englishRequirementCount: 20 }),
      st({ englishRequirementCount: 20, record: busy }),
      st({ englishRequirementCount: 20, record: exhausted }),
      st({ englishOtherCount: 3, record: exhausted }),
    ];
    ok(
      five[0].state === "none" && !five[0].shouldStart &&
        five[1].state === "auto" && five[1].shouldStart && five[1].attempt === 1 && five[1].kind === "auto" &&
        five[2].state === "auto" && !five[2].shouldStart && five[2].attempt === 1 &&
        five[3].state === "fallback" && five[3].englishCount === 20 && !five[3].shouldStart &&
        five[4].state === "none" && !five[4].shouldStart,
      "五种情形：没有英文 / 还能自动补翻 / 正在补翻 / 要求有英文且次数用完 / 只有事实有英文且次数用完",
      five,
    );
    ok(
      st({ englishRequirementCount: 20, isLatest: false }).state === "none" && !st({ englishRequirementCount: 20, isLatest: false }).shouldStart &&
        st({ englishRequirementCount: 20, completed: false }).state === "none" && !st({ englishRequirementCount: 20, completed: false }).shouldStart,
      "不是最新一条、或分析未完成：不补翻、什么都不显示",
    );
    const manualBusy = st({ englishRequirementCount: 5, record: { ...rec, startedAt: iso(T0 - 5_000), startedKind: "manual", autoAttempts: 2 } });
    ok(manualBusy.state === "auto" && manualBusy.kind === "manual" && manualBusy.attempt === 0, "手动补翻进行中：同样按进行中显示（方式为手动，次数记 0）");

    const view = (zh: ReturnType<typeof m.zhStateFor>, canManage: boolean) => m.zhDisplay(zh, canManage);
    ok(
      view(five[1], true).text === "正在自动翻译成中文…" && !view(five[1], true).showButton &&
        view(manualBusy, true).text === "正在翻译成中文…" &&
        view(five[3], true).showButton && view(five[3], true).text === null &&
        !view(five[3], false).showButton && view(five[3], false).text === "有 20 条要求还是英文，自动翻译没有译完，请项目负责人点「翻译成中文」" &&
        !view(five[4], true).showButton && view(five[4], true).text === null && view(five[0], true).text === null,
      "卡片：进行中两种文案、没有按钮；兜底按钮只在次数用完且要求有英文时给有写权限的人；没有写权限写那句说明；只有事实是英文时什么都不显示",
    );

    // 重读：每 15 秒，同一次补翻最多 12 次，换了下一次重新计
    let poll = m.ZH_POLL_START;
    let polls = 0;
    let last: ReturnType<typeof m.nextZhPoll> | null = null;
    for (let i = 0; i < 20; i++) {
      last = m.nextZhPoll(poll, five[1]);
      poll = last.next;
      if (last.poll) polls++;
      else break;
    }
    ok(polls === 12 && last !== null && last.stalled && !last.poll, "同一次补翻最多重读 12 次，之后停下", { polls, last });
    ok(m.ZH_STALLED_TEXT === "自动翻译还没完成，稍后刷新页面查看" && m.ZH_POLL_INTERVAL_MS === 15_000, "停下后的那句与 15 秒的间隔");
    const second = m.nextZhPoll(poll, { ...five[1], attempt: 2 });
    ok(second.poll && !second.stalled && second.next.reads === 1, "读到第 2 次自动补翻时重新计数", second);
    const done = m.nextZhPoll(second.next, five[0]);
    ok(!done.poll && !done.stalled, "补翻结束（状态不是进行中）就不再重读");

    // 时间预算（D18）
    ok(
      m.zhBackfillBudgetMs(T0, T0 + 12_000) === 93_000 && m.zhBackfillBudgetMs(T0, T0) === 100_000 && m.zhBackfillBudgetMs(T0, T0 + 100_000) === 5_000 && m.zhBackfillBudgetMs(T0, T0 + 120_000) === 0,
      "补翻预算 = min(100 秒, 请求开始 + 105 秒 − 现在)：请求开始后 12 秒开始时是 93 秒",
    );
    ok(m.ZH_BACKFILL_MAX_AUTO === 2 && m.ZH_BACKFILL_IN_PROGRESS_MS === 150_000, "自动补翻最多 2 次；150 秒内算进行中");

    // B11 分析者模式的页签按分区过滤（D13、G3）
    const REQ_SECTIONS = ["risks", "clarifications", "report", "sources"];
    ok(
      ["analyst_overview", "analyst_risks", "analyst_clar", "sources"].every((k) => m.analystTabAllowed(k, REQ_SECTIONS)) &&
        !m.analystTabAllowed("analyst_key", REQ_SECTIONS) && !m.analystTabAllowed("requirements", REQ_SECTIONS) &&
        m.analystTabAllowed("analyst_key", undefined) && m.analystTabAllowed("requirements", ["requirements"]),
      "分析者模式按分区过滤：招标要求页签上没有「关键要求」「全部条款」；不传分区时照旧全部显示",
    );
    ok(
      m.foldedSectionsTitle(false) === "风险 · 澄清问题 · 中文分析 · 来源" && m.foldedSectionsTitle(true) === "项目解读 · 风险与缺口 · 澄清 / RFI · 来源",
      "收起时只有一行标题，两种模式各一种",
    );
    ok(m.MATRIX_TEXT.sourceMissing === "来源未记录" && m.MATRIX_TEXT.notLatest === "这次分析已不是最新的一次，正在重新加载" && m.MATRIX_TEXT.goMatrix === "去投标合规矩阵逐条看" && m.BID_FIT_MATRIX_ANCHOR === "bid-fit-matrix", "来源未记录、已不是最新、去矩阵的按钮文字与锚点");
    ok(!/@\/lib\/db|prisma|next\/server|fetch\(/.test(code(MATRIX)), "纯函数模块不读库、不发请求（客户端可用）");
  }

  /* ══════════ C. 源码接线 ══════════ */
  console.log("\n[面板与页签]");
  ok(!/\/requirements\//.test(panel) && !/\/approve`/.test(panel) && !/confirmAllRequirements/.test(panel), "面板里没有确认 / 驳回要求、批量确认与批准的请求");
  ok(!/r\.sources\[0\]/.test(panel) && !/reviewCountsLineZh|approveHintZh|submitBatchConfirm/.test(panel), "面板里没有要求的来源、计数行、批准前的提示与批量确认");
  ok(!/rfqAutoDraft/.test(panel), "自动起草的结果不在面板里显示（搬到矩阵）");
  const loadBody = block(panel, panel.indexOf("const load = useCallback("));
  ok(
    loadBody.indexOf("setLatestRun({ id: list.run.id") > -1 && loadBody.indexOf("setLatestRun({ id: list.run.id") < loadBody.indexOf("tender-analysis/runs/${list.run.id}"),
    "面板拿到列表的最新一条就记下（在取详情之前）",
    loadBody.slice(0, 600),
  );
  ok(
    /const matrixSlot = latestRun && renderMatrixSlot \? renderMatrixSlot\(\{ runId: latestRun\.id, status: [^,]+, reload: load \}\) : null;/.test(panel) &&
      count(panel, /\{matrixSlot\}/g) === 2,
    "面板把这次分析的 id、状态与「重新加载」交给插槽；详情没加载到的那一支与有数据的那一支都渲染插槽",
  );
  ok(/data && data\.run\.id === latestRun\.id \? data\.run\.status : latestRun\.status/.test(panel), "详情加载完后，插槽里的状态改用详情里的那一个");
  ok(
    /legacyFailureLine\(\{ status: data\.run\.status, willAutoRetry: data\.run\.willAutoRetry \}\)/.test(panel) && !/errorMessage/.test(panel),
    "面板的分析状态那一栏显示旧管线失败的白话，不显示内部错误文本",
  );
  ok(
    /const \[sectionsOpen, setSectionsOpen\] = useState\(!collapseSections\);/.test(panel) && /foldedSectionsTitle\(analystMode\)/.test(panel) &&
      /const visibleTabs = analystMode \? ANALYST_TABS\.filter\(\(t\) => analystTabAllowed\(t\.key, sections\)\) : legacyTabs;/.test(panel),
    "面板：其余分区默认收起（collapseSections 时初始为收起）；分析者模式的页签按分区过滤",
  );
  ok(/onGoToMatrix=\{/.test(panel) && /BID_FIT_MATRIX_ANCHOR/.test(panel), "「关键要求」不可见时，项目解读里的按钮滚到矩阵");
  const synth = code(SYNTH);
  ok(count(synth, /onGoToMatrix \? MATRIX_TEXT\.goMatrix :/g) === 2 && count(synth, /onGoToMatrix \?\? \(\(\) => onOpenTab\("analyst_key"\)\)/g) === 2, "项目解读里原来指向关键要求的两个按钮在矩阵模式下改为「去投标合规矩阵逐条看」");
  ok(/id="tender-analysis"/.test(panel), "面板的 tender-analysis 锚点还在（网页「下一步」与提交清单指向它）");

  const tab = code(TAB);
  ok(
    /sections=\{\["risks", "clarifications", "report", "sources"\]\}/.test(tab) && /initialTab="risks"/.test(tab) && /collapseSections/.test(tab),
    "页签：分区只剩风险、澄清问题、中文分析、来源，初始风险，默认收起",
  );
  ok(
    /renderMatrixSlot=\{\(slot\) => <BidFitMatrixCard projectId=\{projectId\} canManage=\{canManage\} \{\.\.\.slot\} \/>\}/.test(tab) && count(tab, /<BidFitMatrixCard /g) === 1,
    "页签：矩阵只经面板的插槽挂载，插槽对象原样展开成卡片属性（矩阵的分析 id 来自面板）",
  );
  ok(tab.indexOf("<TenderAnalysisPanel") > -1 && tab.indexOf("<ResearchClausesCard") > tab.indexOf("<TenderAnalysisPanel"), "页签：「标书条款（调研树）」卡片挂在面板之后（仍在矩阵之后）");
  ok(code("src/components/project-detail/tabs/submission-tab.tsx").includes('sections={["deliverables", "tasks"]}'), "「提交」页签的挂载不变");

  console.log("\n[矩阵卡片]");
  ok(/runId: string; status: string; reload: \(\) => void/.test(card) || /runId,\s*status,\s*reload/.test(card), "卡片用父级插槽给的分析 id、状态与重新加载");
  ok(/\/bid-fit\?runId=\$\{encodeURIComponent\(runId\)\}/.test(card), "卡片带 runId 读接口");
  ok(/id=\{BID_FIT_MATRIX_ANCHOR\}/.test(card) && /data-testid="bid-fit-matrix"/.test(card), "矩阵根元素带锚点");
  ok(/code === MATRIX_ERRORS\.staleRun\.code\) reload\(\)/.test(card) || /MATRIX_ERRORS\.staleRun\.code[^;]*reload\(\)/.test(card), "卡片收到「已有更新」的 409 时调用面板的重新加载");
  ok(
    /if \(res\.run && !res\.run\.isLatest\) \{ setNotLatest\(true\); if \(reloadedForRef\.current !== runId\) \{ reloadedForRef\.current = runId; reload\(\); \} return; \}/.test(card),
    "卡片读到这一份已不是最新一条时调用面板的重新加载（同一份只调一次）",
  );
  const effects = (() => {
    const out: string[] = [];
    let i = card.indexOf("useEffect(");
    while (i > -1) {
      out.push(block(card, i));
      i = card.indexOf("useEffect(", i + 10);
    }
    return out;
  })();
  ok(effects.length > 0 && effects.every((b) => !/applyMemory|apply-memory|postMark\(/.test(b)), "卡片加载后不会自动调用带入或任何写入");
  ok(
    count(card, /confirmThen\(batchConfirmZh\(\{ kind: "(all|group|memory|confirm_marked)"/g) === 4 && /if \(window\.confirm\(message\)\)/.test(card),
    "四个批量动作（全部设为已有、本组全部已有、采纳历史建议、一并确认）都先弹确认框",
  );
  ok(count(card, /requirementIds:/g) === count(card, /confirmThen\([^;]*?requirementIds:/g) && count(card, /requirementIds:/g) >= 2, "批量写入只在确认框之后发出");
  ok(
    /body: JSON\.stringify\(\{ \.\.\.body, runId, matrixVersion: MATRIX_VERSION \}\)/.test(card) && count(card, /apiFetch\(`\/api\/projects\/\$\{projectId\}\/bid-fit`/g) === 1,
    "所有写入都经同一个函数发出、都带 matrixVersion: 2",
  );
  ok(/expanded\[r\.id\][^]*?r\.textOriginal/.test(card) && /r\.textZh\.slice\(0, 200\)/.test(card), "每行收起时显示译文前 200 字，展开后显示译文全文与原文");
  ok(/SourceSnippetDialog/.test(card) && /MATRIX_TEXT\.sourceMissing/.test(card), "每行有「来源」，没有来源记录时写「来源未记录」");
  ok(
    /tender-analysis\/runs\/\$\{runId\}\/approve`/.test(card) && /\{ confirmAllRequirements: false \}/.test(card) && !/confirmAllRequirements: true/.test(card),
    "「批准分析」走既有的批准接口，请求体仍是 { confirmAllRequirements: false }",
  );
  ok(
    /const canApprove = canManage && writable && run\.status === "REVIEW_REQUIRED";/.test(card) && /\{canApprove \? \( <button[^]{0,400}?data-testid="bid-fit-approve"/.test(card) && count(card, /data-testid="bid-fit-approve"/g) === 1,
    "「批准分析」按钮只在 canApprove（有写权限、可写、等待审核）时渲染",
  );
  ok(/approveHintZh\(counts\.review\.pending\)/.test(card) && /matrixReviewLineZh\(\{ runStatus: run\.status, counts: counts\.review \}\)/.test(card), "矩阵顶部有分析状态与三项审阅计数、批准前的提示");
  ok(/\{rfqAutoDraft\.messageZh\}/.test(card) && /data-testid="rfq-auto-draft-result"/.test(card), "批准后矩阵顶部渲染批准响应里 rfqAutoDraft 的说明原文");
  ok(/r\.reviewStatus !== "REJECTED" && \(r\.evidenceRequired \|\| \(m != null && m\.fit !== "HAVE"\)\)/.test(card), "需要拍板的例外不算已驳回的行");
  ok(
    /const zhView = zhDisplay\(data\.zh, canManage && writable\);/.test(card) && /const p = nextZhPoll\(pollRef\.current, res\.zh\);/.test(card) &&
      /if \(p\.poll\) pollTimer\.current = setTimeout\(\(\) => void loadRef\.current\(\), ZH_POLL_INTERVAL_MS\);/.test(card),
    "中文化状态按纯函数显示（兜底按钮只给可写的有写权限的人），补翻进行中按 15 秒重读、同一次最多 12 次",
  );
  ok(/zhView\.showButton \?/.test(card) && /data-testid="bid-fit-translate"/.test(card), "「翻译成中文」只在兜底时出现");
  ok(!/needsChineseTranslation/.test(card), "卡片不再自己数可见行里的英文（服务端按全部要求算）");

  console.log("\n[接口与补翻]");
  ok(/export const maxDuration = 120;/.test(route), "矩阵读接口 maxDuration 120 秒（与手动补翻接口相同）");
  // 处理函数正文：参数列表里也有「{」，从参数列表收尾的「) {」起取
  const getBody = block(route, route.indexOf(") {", route.indexOf("export async function GET(")));
  ok(
    /const access = await requireProjectReadAccess\(request, projectId\); if \(access instanceof NextResponse\) return access; const requestStartedAt = Date\.now\(\);/.test(getBody),
    "读接口：守卫第一步、紧接着检查结果，检查通过后才记请求开始时刻",
  );
  ok(/scheduleZhBackfillAfterResponse\(\(\) => runZhBackfill\(\{ runId: run\.id, kind: "auto", requestStartedAt \}\)\)/.test(getBody) && /try \{[^}]*scheduleZhBackfillAfterResponse/.test(getBody) && !/\bafter\(/.test(route), "读接口经可替换的依赖把自动补翻交给「响应发出后执行」，交出失败按没有补翻处理");
  ok(/zh\.shouldStart/.test(getBody), "只在中文化状态说「该补」时才交出补翻");
  const translate = code(TRANSLATE);
  ok(/runZhBackfill\(\{ runId: run\.id, kind: "manual", requestStartedAt \}\)/.test(translate) && !/translateAnalysisZh\(/.test(translate), "手动补翻接口调用同一个补翻函数，不再自己调中文化服务");
  ok(/requireProjectWriteAccess/.test(translate) && /RATE_WINDOW_MS/.test(translate) && /status: 429/.test(translate), "手动补翻接口的写权限与 60 秒频控不变");
  const backfill = code(BACKFILL);
  ok(count(backfill, /translateAnalysisZh\(/g) === 1 && count(backfill, /zhBackfillBudgetMs\(/g) === 1, "补翻函数只在一处调用中文化服务、只按一个算法算预算（自动与手动共用）");
  ok(/import \{ after \} from "next\/server"/.test(backfill) && /setZhBackfillDepsForTests/.test(backfill) && /process\.env\.NODE_ENV !== "test"/.test(backfill), "「响应发出后执行」生产用 after()，测试只能在 NODE_ENV=test 下替换");
  ok(!/promptName:/.test(backfill) && !/promptName:/.test(code(WRITE)), "没有新的提示词名称");
  const translateSvc = await import("../requirement-translate").catch(() => null);
  ok(!!translateSvc && translateSvc.REQUIREMENT_TRANSLATE_PROMPT.name === "tender-requirement-translate" && translateSvc.REQUIREMENT_TRANSLATE_PROMPT.version === "1" && translateSvc.TRANSLATE_BATCH_SIZE === 50 && translateSvc.TRANSLATE_MAX_ITEMS === 400, "补翻调用不变：同一提示词与版本、50 条一批、一次最多 400 条");
  const write = code(WRITE);
  ok(count(write, /FOR UPDATE/g) === 1 && count(backfill, /FOR UPDATE/g) === 2, "标注写入锁这次分析的记录行再重读；补翻的开始与摘要写回两处都先锁行再重读");
  ok(!/maybeAutoDraftRfq|maybeAutoSupplierRun/.test(write) && !/maybeAutoDraftRfq|maybeAutoSupplierRun/.test(route), "矩阵写入不调用自动起草与供应商情报");
  ok(write.indexOf("logAudit(") > -1 && /REQUIREMENT_MATRIX_AUDIT_ACTION/.test(write), "改了审阅状态的写入留审计");
  ok(/nextAttemptAt: true/.test(code(RUNS)), "列表接口查询多取 nextAttemptAt");
  ok(
    /willAutoRetry: runWillAutoRetry\(\{ status: run\.status, nextAttemptAt: run\.nextAttemptAt \?\? null \}\)/.test(code("src/lib/tender-auto-analysis/serializers.ts")),
    "分析记录的序列化多一项「分析失败后是否还会自动重试」（按状态与下次重试时间现算）",
  );

  console.log("\n[投标草稿与其它]");
  const gather = code("src/lib/tender-bid-draft/gather.ts");
  ok(/where: \{ analysisRunId: run\.id, reviewStatus: \{ not: "REJECTED" \} \}/.test(gather), "投标草稿取要求的条件里有「不是已驳回」");
  const draftRoute = code(DRAFT_ROUTE);
  ok(/reviewStatus: \{ not: "REJECTED" \}/.test(draftRoute) && /rejectedIds/.test(draftRoute), "起草元信息的要求条数与已标条数不算已驳回的");
  const vercel = JSON.parse(raw("vercel.json") || "{}") as { crons?: Array<{ path: string }> };
  ok(Array.isArray(vercel.crons) && vercel.crons.every((c0) => !/bid-fit|translat|zh-|backfill|requirement/i.test(c0.path)), "vercel.json 没有补翻相关的定时任务");
  const guards = raw("src/lib/runtime-architecture/guards.ts");
  const tokensOf = (name: string) => [...(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\]`).exec(guards)?.[1] ?? "").matchAll(/"([a-z-]+)"/g)].map((x) => x[1]);
  const banned = [...tokensOf("PLANNER_TOKENS"), ...tokensOf("ENGINE_TOKENS")];
  const { basenameHasToken } = await import("@/lib/runtime-architecture/scan");
  const newBases = ["requirement-matrix", "requirement-matrix-write", "zh-backfill", "requirements-tab-converge", "requirements-tab-converge-db.isolated"];
  ok(banned.length >= 10 && newBases.every((b) => banned.every((t) => !basenameHasToken(b, t))), "新文件名不含架构守卫的禁用词", banned);


  /* ══════════ D. 第一轮修订（FIX-22 多维审查后）══════════ */
  console.log("\n[第一轮修订：文案与纯函数]");
  const safe = async (name: string, fn: () => void | Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      ok(false, `${name}（运行出错）`, e instanceof Error ? e.message.split("\n")[0] : String(e));
    }
  };
  // 改动前这些函数还不存在：调用即抛错，由 safe 记一条失败
  const mm = m as NonNullable<typeof m>;
  await safe("A8 怎么确认的那句", () => {
    ok(mm.MATRIX_TEXT?.howToConfirm === "每条右边选一项（已有 / 可开发 / 需 Partner / 需 RFI / No-Go）就算确认；不是要求的选「这不是要求」。", "A8 计数下方那句：选一项就算确认、不是要求的选「这不是要求」");
    ok(mm.MATRIX_TEXT?.approveHintTail === "（选一项就算确认）", "A8 批准提示末尾补「（选一项就算确认）」");
  });
  await safe("A11 / F15 计数行", () => {
    const rc = { confirmed: 3, pending: 6, rejected: 1 };
    ok(
      mm.matrixReviewLineZh({ runStatus: "REVIEW_REQUIRED", counts: rc }) === "等待审核 · 已确认 3 条 · 待确认 6 条 · 已驳回（这不是要求）1 条" &&
        mm.matrixReviewLineZh({ runStatus: "APPROVED", counts: rc }) === "已批准 · 已确认 3 条 · 待确认 6 条 · 已驳回（这不是要求）1 条" &&
        mm.matrixReviewLineZh({ runStatus: "AGENT_FAILED", counts: rc }) === "已确认 3 条 · 待确认 6 条 · 已驳回（这不是要求）1 条",
      "A11 计数前写分析状态（等待审核 · / 已批准 ·）；F15「已驳回（这不是要求）」",
    );
    ok(mm.approvedNoteZh(4) === "已批准。没确认的 4 条不会进询价单。" && mm.approvedNoteZh(0) === "已批准。", "A11 批准成功后那句：N 为 0 时只写「已批准。」");
  });
  await safe("A12 只看强制", () => {
    ok(mm.MATRIX_TEXT?.mandatoryOnly === "当前只显示强制条款" && mm.hiddenPendingLineZh(5, 40) === "其中 5 条是非强制的，点「全部 40 条」查看", "A12 切换链接旁写明只显示强制条款；隐藏的待确认行有提示");
    const allM = mm.batchConfirmZh({ kind: "all", count: 9, runStatus: "REVIEW_REQUIRED", scope: "mandatory" }) as string;
    const allA = mm.batchConfirmZh({ kind: "all", count: 9, runStatus: "REVIEW_REQUIRED", scope: "all" }) as string;
    ok(allM.startsWith("把强制条款里 9 条未标要求全部标为「已有」？") && allA.startsWith("把当前列出的 9 条未标要求全部标为「已有」？") && !allM.includes("当前可见") && !allA.includes("当前可见"), "A12「全部设为已有」确认框照实说「强制条款里」或「当前列出的」", { allM, allA });
  });
  await safe("A13 一并确认的确认框", () => {
    ok(
      mm.batchConfirmZh({ kind: "confirm_marked", count: 3, runStatus: "REVIEW_REQUIRED" }) === "把已经选了标注、还没算确认的 3 条一并确认？标注不变。\n这些要求会算作已确认，属于供应商侧的会进询价单。",
      "A13 一并确认的确认框不说「五态」",
    );
  });
  ok(
    [CARD, PANEL, MATRIX, ROUTE, TRANSLATE, WRITE, SYNTH, "src/components/tender-analysis/analysis-progress-banner.tsx", "src/lib/tender-auto-analysis/requirement-batch-confirm.ts"].every((f) => !/五态/.test(code(f))),
    "A13 面向用户的文案（去掉注释后）里不再有「五态」",
  );
  await safe("A9 没有例外时那句", () => {
    ok(
      mm.noExceptionsLineZh({ canWrite: true, unmarked: 7 }) === "暂无例外——其余均为常规合规条款，可用「未标 7 条全部设为已有」一键处理，或展开某组逐条核对。" &&
        mm.noExceptionsLineZh({ canWrite: true, unmarked: 320 }) === "暂无例外——其余均为常规合规条款，可用「未标 320 条，先把前 300 条设为已有」一键处理，或展开某组逐条核对。" &&
        mm.noExceptionsLineZh({ canWrite: true, unmarked: 0 }) === "暂无例外——其余均为常规合规条款。" &&
        mm.noExceptionsLineZh({ canWrite: false, unmarked: 7 }) === null,
      "A9「暂无例外…」只在能写时出现，按钮名与「未标 N 条全部设为已有」对齐",
    );
  });
  await safe("A14 待确认小标签", () => {
    ok(
      mm.rowChipZh("需 RFI · 待确认", 3) === "待确认（点顶部「把这 3 条一并确认」）" && mm.rowChipZh("已有 · 批准前没确认，不进询价单", 3) === "批准前没确认，不进询价单" && mm.rowChipZh("已有", 3) === null,
      "A14「待确认」小标签指向顶部的一并确认；其它情形照旧",
    );
  });
  await safe("A3 输出的来源只留五个键", () => {
    const pm = mm.publicMatrix({
      a: { fit: "HAVE", noteZh: null, by: "u", at: "t", provenance: { via: "memory", kind: "exact", score: 1, claimId: "c1", sourceProjectName: "P", sourceRequirementCode: "X-1", extra: 1 } },
      b: { fit: "BUILD", noteZh: null },
    }) as Record<string, Record<string, unknown>>;
    ok(
      JSON.stringify(Object.keys(pm.a.provenance as Record<string, unknown>).sort()) === JSON.stringify(["kind", "score", "sourceProjectName", "sourceRequirementCode", "via"]) && pm.a.fit === "HAVE" && pm.b.fit === "BUILD" && !("provenance" in pm.b),
      "A3 读写接口输出的标注里，来源只留 via / kind / score / sourceProjectName / sourceRequirementCode（旧数据里的记忆记录号也被滤掉）",
      pm,
    );
  });
  await safe("A7 交出失败按兜底", () => {
    const hf = mm.zhAfterHandoffFailure({ state: "auto", englishCount: 3, attempt: 1, kind: "auto", shouldStart: true });
    ok(hf.state === "fallback" && hf.englishCount === 3 && hf.attempt === 0 && hf.kind === null && hf.shouldStart === false && mm.zhAfterHandoffFailure({ state: "auto", englishCount: 0, attempt: 1, kind: "auto", shouldStart: true }).state === "none", "A7 补翻没能交出：要求有英文时转为兜底（给「翻译成中文」），只有事实英文时什么都不显示", hf);
    ok(mm.ZH_TEXT?.manualRunning === "正在翻译成中文…" && mm.ZH_TEXT?.inProgress === "正在自动翻译，请稍候", "A6 手动 / 自动补翻进行中的两句");
  });
  await safe("A4 出错日志", () => {
    const e1 = Object.assign(new Error("\n\nInvalid `prisma.tenderAnalysisRun.update()` invocation:\n\nsecret row data here"), { code: "P2028" });
    const s1 = mm.errorLogSummary(e1) as string;
    ok(s1 === "Error P2028 Invalid `prisma.tenderAnalysisRun.update()` invocation:" && !s1.includes("secret"), "A4 补翻出错只记错误名、code 与第一条非空行", s1);
    ok(mm.errorLogSummary("plain") === "plain" && (mm.errorLogSummary(new Error("x".repeat(500))) as string).length <= 220, "A4 不是 Error 的也能记；过长的截断");
  });

  console.log("\n[第一轮修订：接线]");
  const card2 = code(CARD);
  const panel2 = code(PANEL);
  ok(/canManage && writable && run\.status === "REVIEW_REQUIRED" && !empty \? \( <p[^>]*data-testid="bid-fit-how-to-confirm"[^>]*>\{MATRIX_TEXT\.howToConfirm\}<\/p>/.test(card2), "A8 卡片：等待审核、可写、有要求时计数下方写「选一项就算确认」");
  ok(/\{approveHintZh\(counts\.review\.pending\)\}\{MATRIX_TEXT\.approveHintTail\}/.test(card2), "A8 卡片：批准提示末尾补「（选一项就算确认）」");
  ok(/<\/select> <ChevronDown [^>]*pointer-events-none[^>]*\/>/.test(card2) && /appearance-none/.test(card2), "A8 卡片：下拉框带箭头图标");
  ok(/const empty = reqs\.length === 0;/.test(card2) && /\{!empty \? \( <div data-testid="bid-fit-exceptions"/.test(card2) && /noExceptionsLineZh\(\{ canWrite: canManage && writable, unmarked: unmarkedVisible\.length \}\)/.test(card2), "A9 卡片：没有要求时不显示例外区与分组；「暂无例外」那句按能不能写给出");
  ok(/run\.status === "FAILED" && showDetailLink \?/.test(code("src/components/tender-analysis/analysis-progress-banner.tsx")), "A10 招标要求页签上（不带「查看分析」链接时）横幅不再说另一句失败文案");
  ok(/const approve = async \(\) => \{ const pendingAtApprove = counts\.review\.pending;/.test(card2) && /setApprovedNote\(approvedNoteZh\(pendingAtApprove\)\);/.test(card2) && /data-testid="bid-fit-approved-note"/.test(card2), "A11 卡片：批准成功后显示「已批准。没确认的 N 条不会进询价单。」");
  ok(/\{!showAll \? <span[^>]*data-testid="bid-fit-mandatory-only"[^>]*>\{MATRIX_TEXT\.mandatoryOnly\}<\/span> : null\}/.test(card2) && /hiddenPendingLineZh\(hiddenPending, reqs\.length\)/.test(card2) && /scope: showAll \? "all" : "mandatory"/.test(card2), "A12 卡片：写明只显示强制条款、隐藏的待确认行有提示、确认框按可见范围说");
  ok(/rowChipZh\(label, markedPending\.length\)/.test(card2) && !/text-\[9px\]/.test(card2), "A14 卡片：待确认小标签指向一并确认；徽章最小 11px");
  const postMarkBody = block(card2, card2.indexOf("const postMark = async"));
  ok(
    /if \(!res\.ok\) \{ const text = json\.error \?\? "标注失败，请稍后重试"; setNote\(text\); if \(typeof body\.requirementId === "string"\) setRowError\(\{ id: body\.requirementId, text \}\);/.test(postMarkBody) &&
      /rowError\?\.id === r\.id \? <p[^>]*data-testid="bid-fit-row-error"/.test(card2) && /\{note \? \( <p[^>]*data-testid="bid-fit-note"[^>]*>\{note\}<\/p>/.test(card2),
    "A15 卡片：写入被拒时把接口给的那句显示在矩阵上，单行被拒时那一行下方也显示",
  );
  ok(
    /data-testid="bid-fit-incomplete"/.test(card2) && /border-warning\/30 bg-warning-bg[^"]*" data-testid="bid-fit-incomplete"/.test(card2) && !/text-amber-800|text-amber-900/.test(card2) && /text-warning" data-testid="legacy-failure-line"/.test(panel2),
    "A16 新加的提示用主题语义色（text-warning / bg-warning-bg border-warning/30），不用 amber-800 / amber-900",
  );
  ok(/className="mt-3 space-y-2 sm:max-h-\[32rem\] sm:overflow-auto sm:pr-1"/.test(card2) && !/ max-h-\[32rem\]/.test(card2), "A17 卡片：手机宽度下分组随整页滚动，桌面保留内层滚动");
  const loadBody2 = block(panel2, panel2.indexOf("const load = useCallback("));
  ok(
    loadBody2.indexOf("setData((d) => (d && d.run.id !== list.run.id ? null : d));") > -1 && loadBody2.indexOf("setData((d) => (d && d.run.id !== list.run.id ? null : d));") < loadBody2.indexOf("tender-analysis/runs/${list.run.id}"),
    "A18 面板重新加载换了一条分析时，先清掉旧那条的详情（详情加载失败时不再显示旧的进度）",
  );
  ok(count(panel2, /<div className=\{`\$\{PANEL_FRAME\} space-y-3`\}>/g) === 1, "A19 F13 面板「没有分析」「加载中」时的卡片与有数据时同样底色与内边距");
  ok(/className="inline-flex min-h-\[44px\] min-w-\[44px\] items-center text-accent underline" onClick=\{\(\) => setExpanded/.test(card2), "A19 F21「展开原文 / 收起」点击区不小于 44px");
  // B8 / B10 界面接线
  ok(/\{incompleteLines\.length > 0 \? \( <div/.test(card2), "B8 A08 未完成时显示黄框");
  ok(/const writable = run\.completed && run\.isLatest && !notLatest;/.test(card2), "B8 G09 只有已完成、是最新一条的分析可写");
  ok(/postMark\(\{ requirementIds: firstBatch\(unmarkedVisible\)\.map\(\(r\) => r\.id\), fit: "HAVE" \}, "__all__"\)/.test(card2) && /batchConfirmZh\(\{ kind: "all", count: firstBatch\(unmarkedVisible\)\.length,/.test(card2), "B8 W14「全部设为已有」只作用于当前列出的未标行（前 300 条）");
  ok(/onGoToMatrix=\{ visibleTabs\.some\(\(t\) => t\.key === "analyst_key"\) \? undefined : \(\) => document\.getElementById\(BID_FIT_MATRIX_ANCHOR\)/.test(panel2), "B8 G18「关键要求」不可见时才把项目解读的按钮改为滚到矩阵");
  const approveBody = block(card2, card2.indexOf("const approve = async"));
  ok(approveBody.indexOf("reload();") > approveBody.indexOf("setRfqAutoDraft(") && approveBody.indexOf("setRfqAutoDraft(") > approveBody.indexOf("if (!res.ok)"), "B8 批准成功后调用面板的重新加载（矩阵与面板都刷新为已批准）");
  ok(/\{run\.status === "REVIEW_REQUIRED" \? <option value=\{NOT_A_REQUIREMENT\}>这不是要求<\/option> : null\}/.test(card2), "B10 G10「这不是要求」只在等待审核时出现");
  ok(/\{canManage && writable && run\.status === "REVIEW_REQUIRED" && markedPending\.length > 0 \? \( <div/.test(card2), "B10 G11「把这 N 条一并确认」只在等待审核、可写、有写权限时出现");
  ok(/\{canManage && writable \? \( <button type="button" data-testid="bid-fit-apply-memory"/.test(card2), "B10 G12「采纳全部历史建议」只给可写的有写权限的人");
  ok(/const editable = canManage && writable && !\(run\.status === "APPROVED" && r\.reviewStatus === "REJECTED"\);/.test(card2), "B10 G13 批准后已驳回的行只读");
  ok(/\{zhStalled \? \( <span[^>]*data-testid="bid-fit-zh-stalled"[^>]*>\{ZH_STALLED_TEXT\}<\/span>/.test(card2), "B10 G16 重读停下后显示那句");
  // 接口与补翻
  const route2 = code(ROUTE);
  const getBody2 = block(route2, route2.indexOf(") {", route2.indexOf("export async function GET(")));
  ok(/matrix: publicMatrix\(matrix\)/.test(getBody2) && /matrix: publicMatrix\(result\.matrix\)/.test(route2), "A3 读写接口都按白名单输出标注里的来源");
  ok(!/claimId/.test(code(WRITE)), "A3 采纳历史建议写入的来源里不再写记忆记录号");
  ok(/\} catch \{ zh = zhAfterHandoffFailure\(zh\); \}/.test(getBody2), "A7 读接口：交出补翻失败时转为兜底");
  const backfill2 = code(BACKFILL);
  const startBody = block(backfill2, backfill2.indexOf("const start = await db.$transaction("));
  ok(/const latest = await tx\.tenderAnalysisRun\.findFirst\(\{ where: \{ projectId: run\.projectId, orgId: run\.orgId \}, orderBy: \{ createdAt: "desc" \}, select: \{ id: true \} \}\); if \(latest\?\.id !== run\.id\) return \{ ok: false as const, reason: "not_latest" as const/.test(startBody), "A2 补翻开始事务里再核对一次仍是该项目最新的一条");
  ok(/\.filter\(\(r\) => needsChineseTranslation\(r\.chineseTranslation\)\)\s*\.slice\(0, TRANSLATE_MAX_ITEMS\)/.test(backfill2) && /\.filter\(\(f\) => needsChineseTranslation\(f\.contentZh \?\? ""\)\)\s*\.slice\(0, TRANSLATE_MAX_ITEMS\)/.test(backfill2) && !/take: TRANSLATE_MAX_ITEMS/.test(backfill2), "A1 先筛出英文再取前 400 条（要求与事实）");
  const writeBackIdx = backfill2.lastIndexOf("FOR UPDATE");
  ok(backfill2.indexOf("tenderExtractedRequirement.updateMany(") > -1 && backfill2.indexOf("tenderExtractedRequirement.updateMany(") < writeBackIdx && backfill2.indexOf("tenderAnalysisFact.updateMany(") < writeBackIdx, "A5 要求与事实的按行条件更新在锁分析记录行之前，锁只覆盖摘要写回");
  ok(/console\.warn\("\[zh-backfill\] 自动补翻出错（不影响页面）：", errorLogSummary\(e\)\)/.test(backfill2), "A4 补翻出错日志只记错误名、code 与第一条非空行");
  ok(/result\.startedKind === "manual" \? ZH_TEXT\.manualRunning : ZH_TEXT\.inProgress/.test(code(TRANSLATE)), "A6 手动补翻进行中再点：按开始方式选文案");
  ok(/const RATE_WINDOW_MS = 60_000;/.test(code(TRANSLATE)) && /zhBackfillBudgetMs\(input\.requestStartedAt, Date\.now\(\)\)/.test(backfill2), "B9 Z14 手动频控 60 秒；Z12 预算从请求开始算");

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
