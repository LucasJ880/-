/**
 * FIX-18 招标分析只留一个入口 —— 纯逻辑 + 颜色类 + 源码接线（不连库，进 CI 子集）
 *   npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts
 *
 * openspec change tender-analysis-single-entry，design D14 第 1 层：
 *   - 纯函数：卡片各状态（正在启动 / 启动失败 / 文件提示 / 过不了用户级开关 / FIX-20 三句）、面板 D2 表、D5「在跑」判定；
 *   - 颜色：卡片源码里的每个颜色类都是主题里定义过的颜色或 Tailwind 自带色阶，发起按钮与「向业主提问」同一组类；
 *   - 纯函数另有：卡片「正在启动 / 启动失败」状态转移 reduceCardStart、读取失败时回报什么 cardReportOnLoadFailure（第二轮修订）；
 *   - 接线：面板旧按钮 / 空态说明 / 「还没纳入」那句只看纯函数；卡片回报；发起失败后先重新读取再结束「正在启动」；
 *     一键分析发起先判能不能发起、先查旧管线再取消；三处拿共享锁（lock_timeout → 拿锁，事务参数）；试拿锁；
 *     卡片接口在 enabled=false 时不多查；做法 B 的两处短路；不再有 auto-enqueue: 固定请求号；文案只定义一次。
 * 新模块用动态 import：改动前以「找不到模块」报出，其余断言照常跑完。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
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

function read(rel: string): string {
  try {
    return readFileSync(join(process.cwd(), rel), "utf8");
  } catch {
    return "";
  }
}
/** 去掉注释、压平空白（与 FIX-13 接线断言同一写法） */
function code(rel: string): string {
  return read(rel)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([^:"'`])\/\/[^\n"'`]*$/gm, "$1")
    .replace(/\s+/g, " ");
}
/** 从 start 处的第一个 "{" 起按括号配平取出一段（源码断言用） */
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
function errMsg(e: unknown): string {
  return e instanceof Error ? e.message.split("\n")[0] : String(e);
}

async function main() {
  console.log("FIX-18 招标分析只留一个入口 — 纯逻辑与接线");

  /* ══════════ 1. D5 / D6 / D7 纯规则 ══════════ */
  console.log("\n[纯规则 single-entry-rules.ts]");
  let rules: typeof import("../single-entry-rules") | null = null;
  try {
    rules = await import("../single-entry-rules");
  } catch (e) {
    ok(false, "single-entry-rules.ts 存在（找不到模块）", errMsg(e));
  }
  if (rules) {
    const T = rules.SINGLE_ENTRY_TEXT;
    ok(
      T.blockedByLegacy === "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。" &&
        T.blockedByWorkforceOrgOn === "AI 数字员工正在分析这个项目（或在等人处理），进度见「AI 数字员工 · 投标分析」卡片；那一次分析结束后再发起。" &&
        T.blockedByWorkforceOrgOff === "AI 数字员工还有一次分析没跑完，跑完后再发起。" &&
        T.startInProgress === "这个项目正有一次分析在启动，过几秒再试。",
      "四句文案与 design D7 一字不差",
    );
    const blocking = ["queued", "acknowledged", "planning", "planned", "running", "executing", "verifying", "repairing", "awaiting_approval", "needs_human"];
    ok(
      JSON.stringify([...rules.TENDER_JOB_BLOCKING_STATUSES]) === JSON.stringify(blocking),
      "活跃阻断集与原 trigger-service.ts 的集合相同",
    );
    for (const s of blocking) {
      const human = s === "awaiting_approval" || s === "needs_human";
      ok(rules.isWorkforceJobBlocking(s, true) === true, `D5：组织开着，作业 ${s} 算在跑`);
      ok(rules.isWorkforceJobBlocking(s, false) === !human, `D5：组织关着，作业 ${s} ${human ? "不算" : "仍算"}在跑`);
    }
    for (const s of ["completed", "partial", "failed", "cancelled", null, undefined, ""]) {
      ok(!rules.isWorkforceJobBlocking(s, true) && !rules.isWorkforceJobBlocking(s, false), `D5：作业 ${String(s)} 不算在跑`);
    }
    // 挑错复核 F8：卡片接口算文件提示时的「作业在跑」= 卡片显示「已排队 / 分析中」、没有发起按钮的那几种状态
    if (!Array.isArray(rules.TENDER_JOB_RUNNING_STATUSES)) {
      ok(false, "single-entry-rules.ts 导出 TENDER_JOB_RUNNING_STATUSES（改动前没有）");
    } else {
      const { projectJobStatus } = await import("@/lib/workforce-runtime/read-model/projection");
      const running = [...rules.TENDER_JOB_RUNNING_STATUSES];
      ok(
        JSON.stringify(running) === JSON.stringify(blocking.filter((s) => s !== "awaiting_approval" && s !== "needs_human")),
        "文件提示用的「作业在跑」= 活跃阻断集去掉等审批、等人处理",
        running,
      );
      const mismatched = blocking.filter((s) => {
        const card = projectJobStatus({ status: s, attempts: 0, errorCode: null, planJson: null, completedAt: null, cancelledAt: null }, []);
        return (card === "QUEUED" || card === "WORKING") !== running.includes(s);
      });
      ok(mismatched.length === 0, "这几种状态正是卡片显示「已排队 / 分析中」的状态（等审批、等人处理是「需要处理」，卡片有「重新分析」）", mismatched);
    }
    const on = rules.decideWorkforceBlocking({ jobStatuses: ["queued"], orgEnabled: true });
    const off = rules.decideWorkforceBlocking({ jobStatuses: ["queued"], orgEnabled: false });
    ok(on.blocked && on.message === T.blockedByWorkforceOrgOn, "旧管线被挡（组织开着）用组织开着那句", on);
    ok(off.blocked && off.message === T.blockedByWorkforceOrgOff, "旧管线被挡（组织关着）用组织关着那句", off);
    ok(!rules.decideWorkforceBlocking({ jobStatuses: ["needs_human"], orgEnabled: false }).blocked, "组织关着时等人处理不挡旧入口");
    ok(
      !rules.decideWorkforceBlocking({ jobStatuses: [], analyzingRunJobStatuses: ["completed"], orgEnabled: true }).blocked,
      "D5：领域记录停在「分析中」而作业已结束，不挡旧入口",
    );
    ok(
      !rules.decideWorkforceBlocking({ jobStatuses: [], analyzingRunJobStatuses: [null], orgEnabled: true }).blocked,
      "D5：领域记录「分析中」但找不到作业，不挡旧入口",
    );
    ok(
      rules.decideWorkforceBlocking({ jobStatuses: [], analyzingRunJobStatuses: ["running"], orgEnabled: true }).blocked,
      "D5：领域记录「分析中」且作业还在跑，算在跑",
    );
    const WF = "tender-workforce-analysis-v1";
    ok(rules.isLegacyRunInFlight({ status: "PENDING", analysisVersion: "tender-auto-analysis-v1" }, WF), "旧管线 PENDING 算在跑");
    ok(rules.isLegacyRunInFlight({ status: "EXTRACTING", analysisVersion: "x" }, WF) && rules.isLegacyRunInFlight({ status: "ANALYZING", analysisVersion: "x" }, WF), "旧管线 EXTRACTING / ANALYZING 算在跑");
    ok(
      !rules.isLegacyRunInFlight({ status: "REVIEW_REQUIRED", analysisVersion: "x" }, WF) &&
        !rules.isLegacyRunInFlight({ status: "FAILED", analysisVersion: "x" }, WF) &&
        !rules.isLegacyRunInFlight({ status: "PENDING", analysisVersion: WF }, WF),
      "待审 / 失败 / 一键分析版本不算旧管线在跑",
    );
    ok(rules.isLegacyRunRetryPending({ status: "FAILED", analysisVersion: "x", attemptCount: 2 }, WF), "D6：FAILED 尝试 2 次算失败待重试");
    ok(!rules.isLegacyRunRetryPending({ status: "FAILED", analysisVersion: "x", attemptCount: 5 }, WF), "D6：尝试 5 次的不算（重试已用完）");
    ok(!rules.isLegacyRunRetryPending({ status: "FAILED", analysisVersion: WF, attemptCount: 0 }, WF), "D6：一键分析版本的失败记录不算");
    const workerMax = /export const MAX_ATTEMPTS = (\d+);/.exec(read("src/lib/tender-auto-analysis/worker.ts"))?.[1];
    ok(workerMax !== undefined && Number(workerMax) === rules.LEGACY_RETRY_MAX_ATTEMPTS, `D6：重试上限与 worker.ts 的 MAX_ATTEMPTS 相同（${workerMax}）`);
    ok(
      rules.jobIdFromWorkforceIdempotencyKey("tender-workforce:v1:job_1") === "job_1" && rules.jobIdFromWorkforceIdempotencyKey("other") === null,
      "领域记录幂等键取出作业号",
    );
    ok(
      rules.AGENT_CARD_MANUAL_MESSAGE === "已开通 AI 数字员工分析：上传后不自动分析，请在「AI 数字员工 · 投标分析」卡片上发起",
      "做法 B 的说明与 design D9 一字不差",
    );
    ok(rules.WORKFORCE_DISABLED_MESSAGE === "你的账号还没开通 AI 数字员工分析，不能在卡片上发起。", "提前判定的 403 是白话（A7），码值仍是 WORKFORCE_DISABLED");
    ok(
      Object.values(T).every((s) => !/一单|上一单|那一单|过几秒再看/.test(s)),
      "新文案里不用「一单 / 那一单」，「过几秒再试」",
    );
    ok(
      JSON.stringify([...rules.LEGACY_IN_FLIGHT_STATUSES]) === JSON.stringify(["PENDING", "EXTRACTING", "ANALYZING"]),
      "旧管线在跑的状态常量是 PENDING / EXTRACTING / ANALYZING（生产查询与纯判定共用）",
    );
  }

  /* ══════════ 1b. single-entry.ts：等锁超时判定、停掉失败待重试（假事务） ══════════ */
  console.log("\n[single-entry.ts 不连库的部分]");
  let seMod: typeof import("../single-entry") | null = null;
  try {
    seMod = await import("../single-entry");
  } catch (e) {
    ok(false, "single-entry.ts 存在（找不到模块）", errMsg(e));
  }
  if (seMod) {
    const S = seMod;
    ok(S.isLockTimeoutError({ code: "P2010", meta: { code: "55P03", message: "ERROR: canceling statement due to lock timeout" } }), "等锁超时：原生查询错误的 meta.code = 55P03");
    ok(S.isLockTimeoutError(new Error("Raw query failed. Code: `55P03`. Message: `ERROR: canceling statement due to lock timeout`")), "等锁超时：消息里的 55P03");
    ok(S.isLockTimeoutError(new Error("ERROR: canceling statement due to lock timeout")), "等锁超时：Postgres 原文");
    {
      // 模型 API 的 PrismaClientUnknownRequestError：没有 meta.code，消息里只有 SQLSTATE（挑错复核 F3 / 变异 X8）
      const unknownReq = Object.assign(new Error('Error occurred during query execution: ConnectorError(QueryError(PostgresError { code: "55P03", severity: "ERROR" }))'), {
        name: "PrismaClientUnknownRequestError",
        clientVersion: "6.0.0",
      });
      ok(S.isLockTimeoutError(unknownReq), "等锁超时：没有 meta.code、消息里只带 55P03（不带 Postgres 原文）也认成等锁超时");
    }
    ok(!S.isLockTimeoutError(new Error("upstream service lock timeout, please retry")), "消息里只是含「lock timeout」字样的普通错误不算等锁超时（原样抛出）");
    ok(!S.isLockTimeoutError(new Error("Lock Timeout")) && !S.isLockTimeoutError(null) && !S.isLockTimeoutError("55P0"), "其它错误不算等锁超时");
    // B1：假事务——findMany 给一条 FAILED，updateMany 改到 / 改不到；记下 updateMany 的参数
    type FakeTx = Parameters<typeof S.supersedeLegacyRetryPending>[0];
    const updateArgs: Array<{ where?: Record<string, unknown>; data?: Record<string, unknown> }> = [];
    const fakeTx = (count: number): FakeTx =>
      ({
        tenderAnalysisRun: {
          findMany: async () => [{ id: "run_f", status: "FAILED", analysisVersion: "tender-auto-analysis-v1", attemptCount: 2 }],
          updateMany: async (args: { where?: Record<string, unknown>; data?: Record<string, unknown> }) => {
            updateArgs.push(args);
            return { count };
          },
        },
      }) as unknown as FakeTx;
    const lost = await S.supersedeLegacyRetryPending(fakeTx(0), "org", "p");
    ok(lost.claimedByWorker === true && lost.supersededIds.length === 0, "D6：标记时改不到（定时任务刚认领）→ claimedByWorker = true", lost);
    const won = await S.supersedeLegacyRetryPending(fakeTx(1), "org", "p");
    ok(won.claimedByWorker === false && JSON.stringify(won.supersededIds) === JSON.stringify(["run_f"]), "D6：改到了 → 记进 supersededIds", won);
    const w = updateArgs[0]?.where ?? {};
    ok(
      updateArgs.length === 2 &&
        w.id === "run_f" &&
        w.status === "FAILED" &&
        JSON.stringify(w.attemptCount) === JSON.stringify({ lt: 5 }) &&
        updateArgs[0]?.data?.status === "SUPERSEDED" &&
        updateArgs[0]?.data?.nextAttemptAt === null,
      "D6：标记是条件更新——只在那一单仍是 FAILED 且尝试次数 < 5 时改成 SUPERSEDED、清掉下次重试时间（被定时任务认领后改不到）",
      updateArgs[0],
    );
    // X1 的测试注入口：生产（NODE_ENV 不是 test）调用是空操作，设置函数直接抛错
    if (typeof S.setTenderStartBeforeSupersedeHookForTests !== "function" || typeof S.runTenderStartBeforeSupersedeHookForTests !== "function") {
      ok(false, "single-entry.ts 导出 D6 测试注入口（改动前没有）");
    } else {
      const prevEnv = process.env.NODE_ENV;
      let hookCalls = 0;
      const env = process.env as Record<string, string | undefined>;
      try {
        env.NODE_ENV = "test";
        S.setTenderStartBeforeSupersedeHookForTests(async () => {
          hookCalls++;
        });
        await S.runTenderStartBeforeSupersedeHookForTests();
        const inTest = hookCalls;
        env.NODE_ENV = "production";
        await S.runTenderStartBeforeSupersedeHookForTests();
        let threw = false;
        try {
          S.setTenderStartBeforeSupersedeHookForTests(null);
        } catch {
          threw = true;
        }
        ok(inTest === 1 && hookCalls === 1 && threw, "D6 测试注入口：只在 NODE_ENV=test 下生效；生产调用是空操作，设置函数抛错", { inTest, hookCalls, threw });
      } finally {
        env.NODE_ENV = "test";
        S.setTenderStartBeforeSupersedeHookForTests(null);
        env.NODE_ENV = prevEnv;
      }
    }
  }

  /* ══════════ 2. 卡片与面板纯函数（design D2 / D3 / D10 / D13，FIX-20 三句） ══════════ */
  console.log("\n[卡片与面板纯函数 agent-card-view.ts]");
  let view: typeof import("../agent-card-view") | null = null;
  try {
    view = await import("../agent-card-view");
  } catch (e) {
    ok(false, "agent-card-view.ts 存在（找不到模块）", errMsg(e));
  }
  if (view) {
    const V = view;
    type Payload = import("../agent-card-view").AgentCardPayload;
    type Job = NonNullable<Payload["job"]>;
    const job = (status: Job["status"], extra: Partial<Job> = {}): Job => ({
      jobId: "job_1",
      status,
      progress: { totalTasks: 9, completedTasks: 3, activeTasks: 1, blockedTasks: 0 },
      createdAt: "2026-11-22T16:27:00.000Z",
      ...extra,
    });
    const payload = (p: Partial<Payload>): Payload => ({ enabled: true, job: null, latestAnalysisRun: null, canStart: true, starting: false, packageHint: null, ...p });
    const card = (p: Partial<Payload>, o: Partial<import("../agent-card-view").AgentCardViewInput> = {}) =>
      V.buildAgentCardView({ data: payload(p), clientStarting: false, startError: null, ...o });

    // 正在启动
    const clientStarting = card({ job: job("CANCELLED") }, { clientStarting: true });
    ok(
      clientStarting.statusLine === "正在启动…" &&
        clientStarting.startButton?.label === "正在启动…" &&
        clientStarting.startButton.disabled === true &&
        clientStarting.statusLine !== "上次 AI 分析已取消" &&
        clientStarting.poll === true,
      "自己点的：最近一单已取消、请求还没返回 → 状态行与按钮都是不可点的「正在启动…」，定时重新读取",
      clientStarting,
    );
    const serverStarting = card({ job: job("CANCELLED"), starting: true });
    ok(
      serverStarting.statusLine === "正在启动…" && serverStarting.startButton?.disabled === true && serverStarting.poll === true && !serverStarting.showCancel,
      "别人点的：接口 starting=true、最近一单已取消 → 「正在启动…」，不是「上次 AI 分析已取消」",
      serverStarting,
    );
    const startingNoPermission = card({ job: job("CANCELLED"), starting: true, canStart: false });
    ok(startingNoPermission.statusLine === "正在启动…" && startingNoPermission.startButton === null, "过不了用户级开关的人看到「正在启动…」，没有按钮");

    // 启动失败
    const failedAfterCancel = card({ job: job("CANCELLED") }, { startError: { message: "启动 AI 分析失败，请稍后重试", jobId: "job_1" } });
    ok(
      failedAfterCancel.statusLine === "上一次分析已取消，新的分析没能启动" &&
        failedAfterCancel.errorLine === "启动 AI 分析失败，请稍后重试" &&
        failedAfterCancel.startButton?.label === "重新分析" &&
        failedAfterCancel.startButton.disabled === false,
      "建单失败：状态行「上一次分析已取消，新的分析没能启动」，下面一行接口给的原因，按钮仍是可点的「重新分析」",
      failedAfterCancel,
    );
    const cancelledNoError = card({ job: job("CANCELLED") });
    ok(cancelledNoError.statusLine === "上次 AI 分析已取消" && cancelledNoError.errorLine === null, "没有这次失败的人：仍是「上次 AI 分析已取消」");
    const blockedNotCancelled = card({ job: job("COMPLETED") }, { startError: { message: "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。", jobId: "job_1" } });
    ok(
      blockedNotCancelled.statusLine === "AI 分析完成，结果已生成" &&
        blockedNotCancelled.errorLine === "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。",
      "被挡住而没有取消：状态行仍为「AI 分析完成，结果已生成」，下面一行是 409 的那句",
      blockedNotCancelled,
    );
    // A1：发起失败后重新读取也失败时，失败原因挂在当前正在显示的作业上，照样显示
    for (const st of ["COMPLETED", "CANCELLED"] as const) {
      const v = card({ job: job(st) }, { startError: { message: "启动 AI 分析失败，请稍后重试", jobId: "job_1" } });
      ok(v.errorLine === "启动 AI 分析失败，请稍后重试", `重新读取失败时：已有作业是 ${st}、失败原因挂在当前作业号上 → 显示原因`, v);
    }
    ok(card({}, { startError: { message: "x", jobId: null } }).errorLine === "x", "没有作业时（jobId 为 null）失败原因照样显示");
    const staleError = card({ job: job("QUEUED", { jobId: "job_2" }) }, { startError: { message: "x", jobId: "job_1" } });
    ok(staleError.errorLine === null && staleError.statusLine === "AI 分析已排队，即将开始", "作业换了（别人又发起了）：不再显示上一次的失败");
    // 挑错复核 F3（变异 X26）：「上一次分析已取消，新的分析没能启动」只在最近一单是已取消时出现
    const failedWithError = card({ job: job("FAILED") }, { startError: { message: "启动 AI 分析失败，请稍后重试", jobId: "job_1" } });
    ok(
      failedWithError.statusLine === "上次 AI 分析未完成" && failedWithError.errorLine === "启动 AI 分析失败，请稍后重试",
      "最近一单是未完成（FAILED）时发起失败：状态行仍是「上次 AI 分析未完成」，不显示「上一次分析已取消…」，下面一行是原因",
      failedWithError,
    );

    // 「正在启动 / 启动失败」状态转移（纯函数 reduceCardStart，挑错复核 F2 / F4）
    if (typeof V.reduceCardStart !== "function") {
      ok(false, "agent-card-view.ts 导出 reduceCardStart（改动前没有）");
    } else {
      const R = V.reduceCardStart;
      const err = { message: "启动 AI 分析失败，请稍后重试", jobId: "job_0" };
      const afterClick = R({ starting: false, endAfterSeq: null, startError: err }, { type: "click" });
      ok(afterClick.starting && afterClick.endAfterSeq === null && afterClick.startError === null, "点下去：进入「正在启动」，清掉上一次的失败原因", afterClick);
      // 成功：请求成功前已发出的读取（序号 ≤ 记下的序号）不结束，之后开始的读取成功才结束
      const ok1 = R(afterClick, { type: "request_ok", loadSeq: 4 });
      ok(ok1.starting && ok1.endAfterSeq === 4, "请求成功：记下当时的读取序号，仍在「正在启动」", ok1);
      const staleLoad = R(ok1, { type: "load_ok", seq: 4 });
      ok(staleLoad.starting && staleLoad.endAfterSeq === 4, "请求成功前就已发出的读取（序号 4）读完：不结束「正在启动」", staleLoad);
      const freshLoad = R(staleLoad, { type: "load_ok", seq: 5 });
      ok(!freshLoad.starting && freshLoad.endAfterSeq === null && freshLoad.startError === null, "请求成功后开始的读取（序号 5）读完：结束「正在启动」", freshLoad);
      // 还没请求成功（或请求失败）时，读取成功不结束「正在启动」
      const loadBeforeOk = R(afterClick, { type: "load_ok", seq: 9 });
      ok(loadBeforeOk.starting, "请求还没返回时读取成功：不结束「正在启动」（这时读到的是旧数据）", loadBeforeOk);
      // 失败：重新读取期间一直「正在启动」，读完才同时写入原因并结束
      const reloadDuringFailure = R(afterClick, { type: "load_ok", seq: 6 });
      ok(reloadDuringFailure.starting && reloadDuringFailure.startError === null, "请求失败后重新读取的那一下读完：仍在「正在启动」、还没有失败原因（不闪回旧状态和可点的按钮）", reloadDuringFailure);
      const failed = R(reloadDuringFailure, { type: "request_failed_reloaded", message: err.message, reloaded: { job: { ...job("CANCELLED"), jobId: "job_9" } }, shownJobId: "job_1" });
      ok(!failed.starting && failed.endAfterSeq === null && failed.startError?.message === err.message && failed.startError.jobId === "job_9", "请求失败、重新读取结束：同时结束「正在启动」并写入原因，挂在重新读到的作业号上", failed);
      const failedNoJob = R(afterClick, { type: "request_failed_reloaded", message: "x", reloaded: { job: null }, shownJobId: "job_1" });
      ok(!failedNoJob.starting && failedNoJob.startError?.jobId === null, "重新读到的数据没有作业：失败原因挂在 null 上", failedNoJob);
      const failedReloadFailed = R(afterClick, { type: "request_failed_reloaded", message: "x", reloaded: null, shownJobId: "job_1" });
      ok(!failedReloadFailed.starting && failedReloadFailed.startError?.jobId === "job_1", "重新读取也失败：结束「正在启动」，失败原因挂在当前正在显示的作业号上（照样显示）", failedReloadFailed);
      // 全程按卡片显示走一遍：失败分支的每一步都没有可点的发起按钮，最后是原因 + 可点的按钮
      const shown = (s: import("../agent-card-view").CardStartState, j: Job | null) =>
        card({ job: j }, { clientStarting: s.starting, startError: s.startError });
      const midway = shown(reloadDuringFailure, job("CANCELLED"));
      const end = shown(R(reloadDuringFailure, { type: "request_failed_reloaded", message: err.message, reloaded: { job: job("CANCELLED") }, shownJobId: "job_1" }), job("CANCELLED"));
      ok(
        midway.startButton?.disabled === true &&
          midway.statusLine === "正在启动…" &&
          end.startButton?.disabled === false &&
          end.statusLine === "上一次分析已取消，新的分析没能启动" &&
          end.errorLine === err.message,
        "失败分支按卡片显示：重新读取期间仍是不可点的「正在启动…」，读完是「上一次分析已取消，新的分析没能启动」+ 原因 + 可点的按钮",
        { midway: midway.statusLine, end: end.statusLine },
      );
      const cleared = R(failed, { type: "clear_error" });
      ok(cleared.startError === null && !cleared.starting, "点「取消」：清掉上一次的启动失败原因", cleared);
      ok(V.CARD_START_IDLE.starting === false && V.CARD_START_IDLE.endAfterSeq === null && V.CARD_START_IDLE.startError === null, "初始状态：不在「正在启动」，没有失败原因");
    }

    // 文件提示
    const ready = card({ packageHint: { kind: "ready" } });
    ok(
      ready.notes.some((n) => n.key === "file-hint" && n.text === "文件已就绪，点「开始 AI 分析」") && ready.startButton?.label === "开始 AI 分析",
      "刚传完文件：卡片显示「文件已就绪，点「开始 AI 分析」」",
      ready.notes,
    );
    const { notYetAnalyzedHint } = await import("@/lib/tender-auto-analysis/exclusion-text");
    const notYet = card({ job: job("COMPLETED"), packageHint: { kind: "not_yet_analyzed", count: 2 } });
    ok(
      notYet.notes.some((n) => n.key === "file-hint" && n.text === "有 2 个能读的文件还没纳入这次分析，重新分析后会一起纳入。" && n.text === notYetAnalyzedHint(6, 4)),
      "分析之后又传了 2 个文件：卡片显示 FIX-13 的同一句、同一个 N",
      notYet.notes,
    );
    ok(!card({ job: job("WORKING"), packageHint: { kind: "ready" } }).notes.some((n) => n.key === "file-hint"), "有一单在跑时不显示文件提示");
    const needsYouHint = card({ job: job("NEEDS_YOU"), packageHint: { kind: "not_yet_analyzed", count: 2 } });
    ok(
      needsYouHint.notes.some((n) => n.key === "file-hint" && n.text === "有 2 个能读的文件还没纳入这次分析，重新分析后会一起纳入。") && needsYouHint.startButton?.label === "重新分析",
      "作业等人处理时卡片有「重新分析」，「还没纳入」那句照常显示（挑错复核 F8）",
      needsYouHint.notes,
    );

    // 过不了用户级开关（design D3）
    const noAccount = card({ job: job("COMPLETED"), canStart: false, packageHint: { kind: "ready" } });
    ok(
      noAccount.statusLine === "AI 分析完成，结果已生成" &&
        noAccount.startButton === null &&
        noAccount.notes.some((n) => n.key === "account" && n.text === "你的账号还没开通 AI 数字员工分析，请用本页下方的分析按钮") &&
        !noAccount.notes.some((n) => n.key === "file-hint"),
      "不在名单里的用户：显示「AI 分析完成，结果已生成」与开通说明，没有发起按钮、没有文件提示",
      noAccount,
    );
    const noAccountWorking = card({ job: job("WORKING"), canStart: false });
    ok(noAccountWorking.showCancel === true && noAccountWorking.startButton === null, "过不了用户级开关的人：「取消」的显示条件不变（分析中照样有）");
    // A5：有一次分析在排队 / 分析中 / 等人处理 / 正在启动时，不叫他们现在去点会被挡住的旧按钮
    const BUSY_LINE = "你的账号还没开通 AI 数字员工分析。这次分析结束或被取消后，可以用本页下方的分析按钮。";
    const IDLE_LINE = "你的账号还没开通 AI 数字员工分析，请用本页下方的分析按钮";
    const accountLine = (v: ReturnType<typeof card>) => v.notes.find((n) => n.key === "account")?.text;
    for (const [label, v] of [
      ["排队", card({ job: job("QUEUED"), canStart: false })],
      ["分析中", noAccountWorking],
      ["等人处理", card({ job: job("NEEDS_YOU"), canStart: false })],
      ["正在启动", card({ job: job("COMPLETED"), canStart: false, starting: true })],
    ] as const) {
      ok(accountLine(v) === BUSY_LINE, `账号没开通、作业${label}时写「这次分析结束或被取消后，可以用本页下方的分析按钮」`, accountLine(v));
    }
    for (const [label, v] of [
      ["已完成", noAccount],
      ["已取消", card({ job: job("CANCELLED"), canStart: false })],
      ["未完成", card({ job: job("FAILED"), canStart: false })],
      ["从没跑过", card({ canStart: false })],
    ] as const) {
      ok(accountLine(v) === IDLE_LINE, `账号没开通、作业${label}时仍写「请用本页下方的分析按钮」`, accountLine(v));
    }
    // A10：正在启动期间不显示「取消」与上一次的说明（这几秒里显示的是即将被替换的旧作业）
    const startingWorking = card({ job: job("WORKING", { blockedReason: "卡在第 3 步〈x〉：y" }), starting: true });
    ok(startingWorking.showCancel === false && !startingWorking.notes.some((n) => n.key === "blocked"), "分析中 + 正在启动：不显示「取消」与受阻说明", startingWorking);
    const startingFailed = card({
      job: job("FAILED"),
      starting: true,
      latestAnalysisRun: { id: "r1", status: "AGENT_FAILED", summaryText: null, completedAt: null, failureReason: "卡在第 3 步〈x〉：y" },
    });
    ok(!startingFailed.notes.some((n) => n.key === "failure-reason"), "正在启动：不显示上一次的原因");
    ok(card({ job: job("NEEDS_YOU") }).showCancel === false, "「需要你处理」时仍没有「取消」（不改，后续任务第 4 条）");

    // FIX-20 三句与 CHAIN-0c 原因（逐字搬进纯函数，意思不变）
    const retrying = card({ job: job("WORKING", { retrying: { stepIndex: 8, stepTitle: "Workforce 执行汇总", attempt: 1, maxRetries: 1, reasonZh: "原因白话", running: false, sentenceZh: "第 8 步〈Workforce 执行汇总〉等待第 1 次重试（最多重试 1 次）。上一次没成功：原因白话" } }) });
    ok(retrying.notes.some((n) => n.key === "retrying" && n.text.startsWith("第 8 步〈Workforce 执行汇总〉等待第 1 次重试")), "FIX-20：「AI 分析中」那一行后面写重试句（接口给的整句）");
    const blocked = card({ job: job("WORKING", { blockedReason: "卡在第 3 步〈Canonical V2 包级分析〉：工具执行失败" }) });
    ok(blocked.notes.some((n) => n.key === "blocked" && n.tone === "warn" && n.text === "卡在第 3 步〈Canonical V2 包级分析〉：工具执行失败"), "FIX-20：「AI 分析中」那一行后面写受阻原因");
    const synth = card({
      job: job("COMPLETED", { synthesisNotGenerated: { stepIndex: 8, stepTitle: "Workforce 执行汇总", reasonZh: "r", sentenceZh: "本次 AI 数字员工的综合汇总未生成：r。招标分析结果见下方。" } }),
      latestAnalysisRun: { id: "r1", status: "REVIEW_REQUIRED", summaryText: null, completedAt: null },
    });
    ok(synth.footer.reviewReady && synth.footer.synthesisNote === "本次 AI 数字员工的综合汇总未生成：r。招标分析结果见下方。", "FIX-20：待审阅那一行下方写「综合汇总未生成」");
    const failedRun = card({
      job: job("NEEDS_YOU", { needsYou: { title: "t", detail: "需要你处理的说明" } }),
      latestAnalysisRun: { id: "r1", status: "AGENT_FAILED", summaryText: null, completedAt: null, failureReason: "卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析" },
    });
    ok(
      failedRun.notes.some((n) => n.key === "failure-reason" && n.text.startsWith("卡在第 3 步")) &&
        !failedRun.notes.some((n) => n.key === "needs-you") &&
        failedRun.startButton?.label === "重新分析",
      "CHAIN-0c：分析未完成且有原因时显示原因，不另外显示「需要你处理」的说明；能用卡片发起的人按钮仍是「重新分析」",
      failedRun,
    );
    const failedRunNoAccount = card({
      job: job("FAILED"),
      canStart: false,
      latestAnalysisRun: { id: "r1", status: "AGENT_FAILED", summaryText: null, completedAt: null, failureReason: "卡在第 3 步〈…〉：x" },
    });
    ok(failedRunNoAccount.notes.some((n) => n.key === "failure-reason") && failedRunNoAccount.startButton === null, "过不了用户级开关的人看到原因但没有「重新分析」");
    ok(!card({ enabled: false }).render, "组织没开一键分析：卡片不渲染");
    ok(
      !V.cardCanStartReport(null) && !V.cardCanStartReport(payload({ enabled: false, canStart: true })) && !V.cardCanStartReport(payload({ canStart: false })) && V.cardCanStartReport(payload({ canStart: true })),
      "卡片回报：接口失败 / enabled=false / canStart=false 都回报 false",
    );
    if (typeof V.cardReportOnLoadFailure !== "function") {
      ok(false, "agent-card-view.ts 导出 cardReportOnLoadFailure（改动前没有）");
    } else {
      ok(V.cardReportOnLoadFailure(false) === false, "卡片读取失败、还没读到过数据：回报 false（面板显示旧按钮）");
      ok(V.cardReportOnLoadFailure(true) === null, "卡片读取失败、已经读到过数据：不回报，保留上一次（卡片还有按钮时面板不多出一套旧按钮，挑错复核 F5）");
      {
        // 按面板纯函数走一遍：能用卡片发起的人读到过数据后，一次读取失败不让旧按钮冒出来
        let report: boolean | null = null;
        report = V.cardCanStartReport(payload({ canStart: true }));
        const failReport = V.cardReportOnLoadFailure(true);
        if (failReport !== null) report = failReport;
        const entryAfterFail = V.buildPanelEntryView({ listState: "loaded", agentCardEnabled: true, cardReport: report, hasCard: true });
        let firstReport: boolean | null = null;
        const firstFail = V.cardReportOnLoadFailure(false);
        if (firstFail !== null) firstReport = firstFail;
        const entryFirstFail = V.buildPanelEntryView({ listState: "loaded", agentCardEnabled: true, cardReport: firstReport, hasCard: true });
        ok(!entryAfterFail.showLegacyEntry && entryFirstFail.showLegacyEntry, "读到过数据后读取失败：面板仍不显示旧按钮；第一次就读取失败：面板显示旧按钮", { entryAfterFail, entryFirstFail });
      }
    }

    // 面板 D2 表
    const P = V.PANEL_EMPTY_TEXT;
    const rows: Array<[import("../agent-card-view").PanelEntryInput, boolean, string, string]> = [
      [{ listState: "loading", agentCardEnabled: null, cardReport: null, hasCard: true }, false, P.plain, "列表还没回来：不显示旧入口，「暂无分析记录。」"],
      [{ listState: "loading", agentCardEnabled: null, cardReport: false, hasCard: true }, false, P.plain, "列表还没回来、卡片已回报：仍不显示"],
      [{ listState: "loaded", agentCardEnabled: false, cardReport: null, hasCard: true }, true, P.legacy, "没开一键分析、卡片还没回报：显示旧入口与原句（不等卡片）"],
      [{ listState: "loaded", agentCardEnabled: false, cardReport: true, hasCard: true }, true, P.legacy, "没开一键分析：不论卡片回报什么都显示旧入口"],
      [{ listState: "loaded", agentCardEnabled: true, cardReport: null, hasCard: true }, false, P.plain, "开了一键分析、卡片还没回报：不显示旧入口，「暂无分析记录。」"],
      [{ listState: "loaded", agentCardEnabled: true, cardReport: true, hasCard: true }, false, P.card, "开了一键分析、能用卡片发起：不显示旧入口，空态说明分析在卡片上发起"],
      [{ listState: "loaded", agentCardEnabled: true, cardReport: false, hasCard: true }, true, P.legacy, "开了一键分析、卡片回报不能发起（含接口失败）：显示旧入口与原句"],
      [{ listState: "failed", agentCardEnabled: null, cardReport: null, hasCard: true }, false, P.plain, "列表失败、卡片还没回报：不显示"],
      [{ listState: "failed", agentCardEnabled: null, cardReport: true, hasCard: true }, false, P.card, "列表失败：按卡片回报（能发起）"],
      [{ listState: "failed", agentCardEnabled: null, cardReport: false, hasCard: true }, true, P.legacy, "列表失败：按卡片回报（不能发起）"],
      [{ listState: "loading", agentCardEnabled: null, cardReport: null, hasCard: false }, true, P.legacy, "没挂卡片（提交页签）：按今天的条件"],
    ];
    for (const [input, show, text, name] of rows) {
      const r = V.buildPanelEntryView(input);
      ok(r.showLegacyEntry === show && r.emptyText === text && r.showNotYetHint === show, `面板 D2：${name}`, r);
    }
    ok(
      P.legacy === "暂无分析记录。可对当前项目已上传的投标 PDF 包发起分析（无需重新上传）。" &&
        P.card === "暂无分析记录。分析在上方「AI 数字员工 · 投标分析」卡片上发起，完成后结果显示在这里。" &&
        P.plain === "暂无分析记录。",
      "空态三句与规格一字不差",
    );
  }

  /* ══════════ 3. 卡片颜色（design D12） ══════════ */
  console.log("\n[卡片颜色]");
  {
    const cardSrc = read("src/components/tender-analysis/agent-card.tsx");
    const css = read("src/app/globals.css");
    const themeColors = new Set([...css.matchAll(/--color-([a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const cssVars = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const PALETTE = /^(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(50|[1-9]00|950)$/;
    const NON_COLOR = /^(xs|sm|base|lg|xl|[2-9]xl|left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|[0-9]+|b|t|l|r|x|y|s|e|solid|dashed|dotted|double|none|collapse|separate|opacity-[0-9]+)$/;
    const tokens = [...cardSrc.matchAll(/(?<![\w\-[])(?:[a-z]+:)*(bg|text|border)-([a-z0-9][a-z0-9-]*)(?:\/(?:\[[^\]]*\]|\d+))?/g)];
    const unknown: string[] = [];
    for (const m of tokens) {
      const name = m[2];
      if (NON_COLOR.test(name)) continue;
      if (PALETTE.test(name) || ["white", "black", "transparent", "current", "inherit"].includes(name)) continue;
      if (!themeColors.has(name)) unknown.push(m[0]);
    }
    // 任意值写法：var(--x) 里的变量要在 globals.css 里有定义；写死的颜色值（#…、rgb(…)）不许出现
    const arbitrary = [...cardSrc.matchAll(/(?:bg|text|border)-\[([^\]]+)\]/g)];
    for (const m of arbitrary) {
      const vars = [...m[1].matchAll(/var\((--[a-z0-9-]+)\)/g)].map((v) => v[1]);
      if (/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(m[1]) || vars.some((v) => !cssVars.has(v))) unknown.push(m[0]);
    }
    ok(arbitrary.length > 0, "颜色检查覆盖到了任意值写法（卡片里有 text-[color:var(--on-accent)]）");
    ok(tokens.length > 5 && unknown.length === 0, "卡片里每个颜色类都是 globals.css 里定义过的主题色或 Tailwind 自带色阶", unknown);
    ok(!/primary/.test(cardSrc), "卡片里没有主题里没定义的 primary（bg-primary / text-primary-foreground）");
    ok(!/muted-foreground/.test(cardSrc), "卡片里没有没定义的 muted-foreground");
    ok(!/(?<![\w-])(?:hover:)?bg-muted(?![\w-])/.test(cardSrc), "卡片里没有深灰色 bg-muted（含悬停底色）");
    const D12 = "rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-[color:var(--on-accent)] hover:bg-accent-hover";
    const askBtn = /className="inline-flex items-center gap-1\.5 ([^"]+)"/.exec(read("src/components/project-detail/tabs/requirements-tab.tsx"))?.[1];
    ok(askBtn === D12, "「向业主提问」用的是 design D12 那一组类", askBtn);
    ok(cardSrc.includes(`"${D12} disabled:opacity-50"`), "发起按钮（开始 AI 分析 / 重新分析 / 正在启动…）与「向业主提问」同一组颜色与形状类，另加 disabled:opacity-50");
    ok(cardSrc.includes('"rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-foreground/[0.04] disabled:opacity-50"'), "「取消」是有边框、悬停底色微微加深的次按钮");
    ok(/const NOTE_TONE_CLASS[^}]*warn:\s*"text-amber-700"/.test(cardSrc) && !/text-amber-600/.test(/const NOTE_TONE_CLASS[^}]*\}/.exec(cardSrc)?.[0] ?? "x"), "卡片说明的琥珀色用 amber-700（「还没纳入」那句在白底上看得清）");
  }

  /* ══════════ 4. 源码接线 ══════════ */
  console.log("\n[接线]");
  const panel = code("src/components/tender-analysis/analysis-panel.tsx");
  const cardCode = code("src/components/tender-analysis/agent-card.tsx");
  const svc = code("src/lib/tender-workforce/trigger-service.ts");
  const se = code("src/lib/tender-workforce/single-entry.ts");
  const enq = code("src/lib/tender-auto-analysis/enqueue-package.ts");
  const enqUpload = code("src/lib/tender-auto-analysis/enqueue.ts");
  const agentRoute = code("src/app/api/projects/[id]/tender-analysis/agent/route.ts");
  const runsRoute = code("src/app/api/projects/[id]/tender-analysis/runs/route.ts");
  const reRoute = code("src/app/api/projects/[id]/tender-analysis/runs/[runId]/reanalyze/route.ts");

  // 面板
  ok(/buildPanelEntryView\(/.test(panel) && /list\.agentCardEnabled === true/.test(panel), "面板：读列表带回的 agentCardEnabled，入口由 buildPanelEntryView 决定");
  ok(/\{\s*entry\.showLegacyEntry\s*\?\s*\(\s*<button(?:(?!<\/button>)[^])*分析投标文件(?:(?!<\/button>)[^])*<\/button>\s*\)\s*:\s*null\s*\}/.test(panel), "面板：空态「分析投标文件」只按纯函数结果显示（`entry.showLegacyEntry ? ( <button…> ) : null`）");
  ok(/\{\s*entry\.showLegacyEntry\s*\?\s*\(\s*<button(?:(?!<\/button>)[^])*重新分析当前投标文件包\s*<\/button>\s*\)\s*:\s*null\s*\}/.test(panel), "面板：「重新分析当前投标文件包」只按纯函数结果显示（不再按最新记录已被替代隐藏）");
  ok(!/SUPERSEDED"\s*&&\s*entry\.showLegacyEntry/.test(panel), "面板：重新分析按钮不看最新记录是不是已被替代（A3）");
  // 挑错复核 F9：初值与调用参数分别断言，不要求两句紧挨着
  const panelEntryCall = block(panel, panel.indexOf("buildPanelEntryView({"));
  ok(/const \[cardCanStart, setCardCanStart\] = useState<boolean \| null>\(null\)/.test(panel), "面板：卡片回报的初值是 null（还没回报，不当成 false）");
  ok(
    /\blistState\s*,/.test(panelEntryCall) &&
      /\bagentCardEnabled\s*,/.test(panelEntryCall) &&
      /cardReport:\s*cardCanStart\s*,/.test(panelEntryCall) &&
      /hasCard:\s*showRunControls\s*,?/.test(panelEntryCall),
    "面板传给纯函数的输入：列表状态、组织开关、卡片回报原样、是否挂卡片按 showRunControls",
    panelEntryCall,
  );
  ok(
    /if \(listRes\.ok\) \{ setAgentCardEnabled\(list\.agentCardEnabled === true\); setListState\("loaded"\); \} else \{ setListState\("failed"\); \}/.test(panel) &&
      /catch \(e\) \{ setListState\(\(s\) => \(s === "loading" \? "failed" : s\)\);/.test(panel),
    "面板：列表接口非 2xx 时列表状态置 failed（不会一直停在 loading、两边都没入口）；抛异常时还在 loading 才置 failed（挑错复核 F2）",
  );
  ok(/: entry\.emptyText\}/.test(panel) && !panel.includes("暂无分析记录。可对当前项目已上传的投标 PDF 包发起分析"), "面板：空态说明取纯函数的结果，面板里不再写死原句");
  ok(/\{ ?entry\.showNotYetHint && notYetHint \? \(?[^]{0,200}\{ ?notYetHint ?\}/.test(panel), "面板：「还没纳入」那句按纯函数结果显示");
  ok((panel.match(/onCanStartChange=\{setCardCanStart\}/g) ?? []).length === 2, "面板：两处挂卡片都收卡片的回报（切换时回报值留在面板里）");

  // 卡片：回报（读取成功三种情形 + 读取失败按 cardReportOnLoadFailure）
  const loadBody = block(cardCode, cardCode.indexOf("const load = useCallback("));
  const FAIL_REPORT = "const report = cardReportOnLoadFailure(hasLoadedRef.current); if (report !== null) reportCanStart(report);";
  ok(
    loadBody.includes(`if (!res.ok) { ${FAIL_REPORT} return null; }`) &&
      loadBody.includes(`catch { ${FAIL_REPORT} return null; }`) &&
      !/reportCanStart\(false\)/.test(loadBody) &&
      loadBody.indexOf("reportCanStart(cardCanStartReport(body.agent))") > -1 &&
      loadBody.indexOf("reportCanStart(cardCanStartReport(body.agent))") < loadBody.indexOf("setData(body.agent)") &&
      /reportRef\.current\?\.\(canStart\)/.test(cardCode) &&
      /reportRef\.current = onCanStartChange;/.test(cardCode),
    "卡片在 enabled=false 时也回报（读完先回报再存数据）；非 2xx、抛异常时按 cardReportOnLoadFailure：还没读到过数据回报 false，读到过就不回报（挑错复核 F5）",
    loadBody.slice(0, 500),
  );
  ok(
    /const hasLoadedRef = useRef\(false\)/.test(cardCode) && /hasLoadedRef\.current = true; setData\(body\.agent\);/.test(loadBody) && (cardCode.match(/hasLoadedRef\.current = /g) ?? []).length === 1,
    "卡片：「读到过数据」只在读取成功时置 true（之后不再改回）",
  );
  const startBody = block(cardCode, cardCode.indexOf("const start = async"));
  const failBlock = block(startBody, startBody.indexOf("if (failure !== null)"));
  // 挑错复核 F2 / F4：状态转移在 reduceCardStart（上面的纯函数用例）；组件里只剩接线，下面几条钉住接线
  ok(
    /const \[startState, dispatchStart\] = useReducer\(reduceCardStart, CARD_START_IDLE\);/.test(cardCode) &&
      /const clientStarting = startState\.starting; const startError = startState\.startError;/.test(cardCode) &&
      !/useState[^;]*(?:clientStarting|startError)/.test(cardCode) &&
      !/setClientStarting|setStartError|endStartingAfterSeqRef/.test(cardCode),
    "卡片：「正在启动 / 启动失败」只来自 reduceCardStart（组件里不再自己 setClientStarting / setStartError）",
  );
  ok(/^\{ dispatchStart\(\{ type: "click" \}\);/.test(startBody), "卡片：点下去第一件事是进入「正在启动」", startBody.slice(0, 120));
  ok(
    failBlock === '{ const latest = await load(); dispatchStart({ type: "request_failed_reloaded", message: failure, reloaded: latest, shownJobId: shownJobIdRef.current }); return; }',
    "卡片：发起请求失败后先重新读取，读完才派发「失败已重新读取」（结束「正在启动」与写入原因在同一次转移里，重新读取前不结束——挑错复核 F2 / F4）",
    failBlock,
  );
  ok(
    /if \(!res\.ok\) \{ failure = [^;]+; \} else \{ dispatchStart\(\{ type: "request_ok", loadSeq: loadSeqRef\.current \}\); \}/.test(startBody) &&
      /\} await load\(\); \}$/.test(startBody),
    "卡片：请求成功时派发 request_ok（带当时的读取序号），然后 await load()——读取成功派发 load_ok 结束「正在启动」",
    startBody.slice(-200),
  );
  ok(
    /const seq = \+\+loadSeqRef\.current/.test(loadBody) && /setData\(body\.agent\); dispatchStart\(\{ type: "load_ok", seq(?:, job: body\.agent\.job)? \}\);/.test(loadBody),
    "卡片：每次读取取一个递增序号，读取成功时带序号派发 load_ok（FIX-20b 第二轮修订 Y3 起同时带上读到的作业）",
  );
  ok(
    /useEffect\(\(\) => \{ shownJobIdRef\.current = data\?\.job\?\.jobId \?\? null; \}, \[data\]\);/.test(cardCode),
    "卡片：「正在显示的作业号」随数据同步（effect 依赖 [data]）——重新读取也失败时失败原因挂在它上面（A1）",
  );
  ok(/dispatchStart\(\{ type: "clear_error" \}\)/.test(block(cardCode, cardCode.indexOf("const cancel = async"))), "卡片：点「取消」时清掉上一次的启动失败原因");
  ok(/buildAgentCardView\(\{\s*data,\s*clientStarting,\s*startError,\s*actionError,\s*busy\s*\}\)/.test(cardCode), "卡片：把数据、正在启动、启动失败、操作错误、取消中都交给纯函数");
  ok(/\{\s*view\.notes\.map\(\(\w+\) => \([^]{0,400}\{\s*\w+\.text\s*\}/.test(cardCode), "卡片：逐条渲染纯函数给的说明（重试句 / 受阻 / 原因 / 文件提示 / 账号说明）");
  ok(/\{\s*view\.footer\.synthesisNote\s*\?\s*\([^]{0,300}\{\s*view\.footer\.synthesisNote\s*\}/.test(cardCode), "卡片：渲染「综合汇总未生成」那句");
  ok(/\{\s*view\.errorLine\s*\?\s*<div[^>]*>\s*\{\s*view\.errorLine\s*\}/.test(cardCode), "卡片：渲染错误行（启动失败原因 / 409 文案）");
  ok(/disabled=\{\s*startButton\.disabled\s*\}/.test(cardCode), "卡片：发起按钮按纯函数给的 disabled（正在启动时不可点）");
  ok(/buildAgentCardView\(/.test(cardCode) && !cardCode.includes("上次 AI 分析已取消") && !cardCode.includes("AI 分析完成，结果已生成"), "卡片：状态文案只来自纯函数");
  ok(!/expectedJobId|createdJobId/.test(cardCode), "卡片：不再按「作业号等于返回的那个」判断（不会一直停住）");
  ok(/\}, \[projectId, reportCanStart\]\);/.test(cardCode) && !/\[projectId, onCanStartChange\]/.test(cardCode), "卡片：回报回调放在 ref 里，读取函数不随父组件传的回调变化（不会反复读取）");

  // 一键分析发起
  const startFn = block(svc, svc.indexOf("Promise<StartTenderAnalysisResult> {", svc.indexOf("export async function startTenderWorkforceAnalysis")));
  const iCan = startFn.indexOf("canUserStartFromCard(");
  const iLock = startFn.indexOf("runWithTenderStartLock(");
  const iLegacy = startFn.indexOf("if (await hasLegacyRunInFlight(tx");
  const iStop = startFn.indexOf("supersedeLegacyRetryPending(tx");
  const iCancel = startFn.indexOf("cancelAgentRun(");
  ok(iCan > -1 && iLock > iCan, "一键分析发起：拿锁之前先判能不能用卡片发起（过不了 403、不碰记录）", { iCan, iLock });
  const iActive = startFn.indexOf("findActiveTenderJob(tx,");
  ok(iLegacy > iLock && iLegacy < iActive && iLegacy < iCancel, "一键分析发起时锁内第一件事是查旧管线在不在跑：在查本项目作业（复用）之前、取消旧单之前（发起时没有查旧管线即失败）", { iLock, iLegacy, iActive, iCancel });
  ok(iStop > iLock && iStop < iCancel, "一键分析发起：停掉旧管线失败待重试在取消旧单之前");
  const iRecheck = startFn.indexOf("if (await hasLegacyRunInFlight(tx", iStop);
  ok(
    /await runTenderStartBeforeSupersedeHookForTests\(\); await supersedeLegacyRetryPending\(tx, input\.orgId, input\.projectId\); if \(await hasLegacyRunInFlight\(tx, input\.orgId, input\.projectId\)\) \{ return \{ ok: false, code: "ACTIVE_JOB_EXISTS", error: SINGLE_ENTRY_TEXT\.blockedByLegacy \};/.test(startFn) &&
      iRecheck > iStop &&
      iRecheck < iCancel &&
      !/claimedByWorker/.test(startFn),
    "一键分析发起：停掉失败待重试之后无条件再查一次旧管线在不在跑 → 409 ACTIVE_JOB_EXISTS，在取消旧单、建作业之前（不看 claimedByWorker，挑错复核 F1）",
    { iStop, iRecheck, iCancel },
  );
  ok(/return row \? isLegacyRunInFlight\(row, TENDER_WORKFORCE_ANALYSIS_VERSION\) : false;/.test(se) && /status: \{ in: \[\.\.\.LEGACY_IN_FLIGHT_STATUSES\] \}/.test(se), "生产查询 hasLegacyRunInFlight 用的就是纯判定 isLegacyRunInFlight 与同一个状态常量（A12）");
  ok(!/pg_advisory_xact_lock/.test(svc) && !/db\.\$transaction/.test(svc), "trigger-service 不自己开事务拿锁（锁都经 single-entry.ts，带 lock_timeout）");
  ok(/findActiveTenderJob\(tx,/.test(startFn), "一键分析发起：锁内查本项目作业走事务连接");

  // 共享锁的写法（不变式 1 / 3 / 4）
  const lockFn = block(se, se.indexOf("export async function runWithTenderStartLock"));
  const txCb = block(lockFn, lockFn.indexOf("db.$transaction("));
  const stmts = txCb.slice(1).trim().split(";").map((s) => s.trim());
  ok(stmts[0] === "await tx.$executeRaw`SET LOCAL lock_timeout = '10s'`", "共享锁：事务第一条语句是 SET LOCAL lock_timeout = '10s'（没有 lock_timeout 即失败）", stmts[0]);
  ok(/^await tx\.\$executeRaw`SELECT pg_advisory_xact_lock\(hashtext\(\$\{lockKey\}\)\)`$/.test(stmts[1] ?? ""), "共享锁：第二条语句拿 pg_advisory_xact_lock(hashtext(键))", stmts[1]);
  ok(/\},\s*TENDER_START_TX_OPTIONS\s*\)/.test(lockFn) && /TENDER_START_TX_OPTIONS = \{\s*maxWait:\s*5_?000,\s*timeout:\s*20_?000\s*\}/.test(se), "共享锁：事务参数写明 maxWait 5 秒、timeout 20 秒");
  ok(/catch \((\w+)\) \{\s*if \(isLockTimeoutError\(\1\)\) return \{ ok: false, reason: "lock_timeout" \};\s*throw \1;\s*\}/.test(lockFn) && /55P03/.test(se), "共享锁：55P03 转成「正在启动」，其余错误原样抛出");
  ok(/`tender-workforce-start:\$\{orgId\}:\$\{projectId\}`/.test(se), "锁的键沿用 tender-workforce-start:<组织>:<项目>");
  ok((enq.match(/runWithTenderStartLock\(/g) ?? []).length === 2 && !/db\.\$transaction\(/.test(enq), "旧管线入队与重新分析都经共享锁（enqueue-package.ts 不再自己开事务）");
  const enqLockBodies = [...enq.matchAll(/runWithTenderStartLock\(/g)].map((m) => block(enq, m.index ?? -1));
  ok(enqLockBodies.length === 2 && enqLockBodies.every((b) => b.length > 50 && !/\bdb\./.test(b)), "旧管线持锁段里没有 db. 调用（全走事务连接）");
  ok(enqLockBodies.length > 0, "找到了旧管线的持锁段（下面两条不是空转）");
  ok(
    enqLockBodies.some((b) => /^\{ await tx\.\$executeRaw` SELECT id FROM "Project" WHERE id = \$\{input\.projectId\} FOR UPDATE `;/.test(b)),
    "旧管线重新分析：先拿共享锁，再锁 Project 行（持锁回调的第一条语句）",
  );
  ok(enqLockBodies.every((b) => /findWorkforceBlocking\(tx,/.test(b)), "旧管线两个发起都在锁内查一键分析在不在跑");

  // 试拿锁（design D10）
  const tryFn = block(se, se.indexOf("export async function isTenderStartInProgress"));
  ok(/db\.\$queryRaw<.+?>`SELECT pg_try_advisory_xact_lock\(hashtext\(\$\{lockKey\}\)\) AS locked`/.test(tryFn) && !/\$transaction/.test(tryFn), "卡片接口试拿锁：一条不在事务里的 $queryRaw，pg_try_advisory_xact_lock");
  const libFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? (f === "__tests__" ? [] : libFiles(p)) : /\.tsx?$/.test(f) ? [p] : [];
    });
  const sessionLock = [...libFiles("src/lib/tender-workforce"), ...libFiles("src/lib/tender-auto-analysis")].filter((p) => /pg_try_advisory_lock\(/.test(readFileSync(p, "utf8")));
  ok(sessionLock.length === 0, "源码里没有会话级的 pg_try_advisory_lock", sessionLock);

  // 卡片接口：enabled=false 不多查；三项各自兜底
  const statusFn = block(svc, svc.indexOf("Promise<TenderAnalysisAgentStatus> {", svc.indexOf("export async function getTenderWorkforceAnalysisStatus")));
  ok(
    /let canStart = false; let starting = false; let packageHint: TenderAnalysisPackageHint = null; if \(enabled\) \{/.test(statusFn),
    "卡片接口：三项默认 false / false / null，只在组织开了一键分析时才算（enabled=false 不派生角色、不试拿锁、不算文件提示）",
  );
  ok(
    /try \{ canStart = await canUserStartFromCard\([^]*?\} catch \{ canStart = false; \}/.test(statusFn) &&
      /try \{ starting = await isTenderStartInProgress\([^]*?\} catch \{ starting = false; \}/.test(statusFn) &&
      /try \{ const running =[^]*?computePackageHint\([^]*?\} catch \{ packageHint = null; \}/.test(statusFn),
    "卡片接口：canStart / starting / packageHint 各在自己的出错兜底里",
  );
  ok(
    /const running = \(await hasLegacyRunInFlight\(db, input\.orgId, input\.projectId\)\) \|\| \(await hasWorkforceJobRunning\(db, input\.orgId, input\.projectId\)\);/.test(statusFn) &&
      !/findWorkforceBlocking/.test(statusFn) &&
      /status: \{ in: \[\.\.\.TENDER_JOB_RUNNING_STATUSES\] \}/.test(block(se, se.indexOf("export async function hasWorkforceJobRunning"))),
    "卡片接口：文件提示的「有一次分析在跑」= 旧管线在跑，或作业排队 / 分析中（TENDER_JOB_RUNNING_STATUSES；等人处理、等审批不算，挑错复核 F8）",
  );
  ok(!/getTenderPackageDocuments/.test(svc), "卡片接口的文件提示不调 getTenderPackageDocuments（不读存储、不回写指纹）");
  ok(/viewer: \{ userId: access\.user\.id, role: access\.user\.role \}/.test(agentRoute) && !/@\/lib\/db/.test(agentRoute) && !/\bdb\./.test(agentRoute), "卡片接口路由把当前用户传进状态函数，不直接连数据库");
  ok(/const agentCardEnabled = isTenderWorkforceAnalysisEnabled\(\{ orgId \}\); return NextResponse\.json\(\{ run: items\[0\] \?\? null, agentCardEnabled \}\)/.test(runsRoute), "列表接口 ?latest=1 带 agentCardEnabled（只看组织开关）");
  ok(/result\.code === "active_run" \? 409/.test(reRoute), "单条记录重新分析接口：active_run 回 409，码值不变");

  // 做法 B
  const ifReady = block(enq, enq.indexOf("export async function enqueueTenderPackageIfReady"));
  ok(
    /if \( input\.orgId && isTenderWorkforceAnalysisEnabledWithEnv\(\{ orgId: input\.orgId \}, input\.env \?\? process\.env\) \) \{ return \{ enqueued: false, reason: "agent_card_manual" \}; \}/.test(ifReady),
    "做法 B：文件处理完后的自动入队只在组织开了一键分析时短路为 agent_card_manual",
  );
  ok(/if \(isTenderWorkforceAnalysisEnabled\(\{ orgId \}\)\) \{ return \{ enqueued: false, reason: "agent_card_manual" \}; \}/.test(enqUpload), "做法 B：上传逐文件入队只在组织开了一键分析时短路为 agent_card_manual");
  ok(
    enqUpload.indexOf("data: { contentHash }") > -1 && enqUpload.indexOf("data: { contentHash }") < enqUpload.indexOf('reason: "agent_card_manual"'),
    "做法 B：上传时内容指纹照写（在短路之前）",
  );
  ok(!enq.includes("auto-enqueue:"), "enqueue-package.ts 里不再有固定请求号 auto-enqueue:");
  ok(!/startTenderWorkforceAnalysis/.test(enq) && !/pipeline: "workforce"/.test(enq), "enqueue-package.ts 不再调用一键分析的发起函数（不再改派）");

  // 文案只定义一次、纯文件不连库
  const srcFiles = libFiles("src");
  if (rules) {
    for (const [k, text] of Object.entries(rules.SINGLE_ENTRY_TEXT)) {
      const hits = srcFiles.filter((p) => readFileSync(p, "utf8").includes(text));
      ok(hits.length === 1 && hits[0].endsWith("single-entry-rules.ts"), `文案 ${k} 只在 single-entry-rules.ts 定义一次`, hits);
    }
  }
  for (const f of ["src/lib/tender-workforce/single-entry-rules.ts", "src/lib/tender-workforce/agent-card-view.ts"]) {
    const s = read(f);
    ok(s.length > 0 && !/@\/lib\/db/.test(s) && !/from "react"/.test(s), `${f} 不引用 @/lib/db（纯函数，客户端可用）`);
  }
  // FIX-19 守卫：本次改动的 src 非测试代码不写 source: "upload" 字面量
  const touched = [
    "src/lib/tender-workforce/single-entry-rules.ts",
    "src/lib/tender-workforce/single-entry.ts",
    "src/lib/tender-workforce/agent-card-view.ts",
    "src/lib/tender-workforce/trigger-service.ts",
    "src/lib/tender-auto-analysis/enqueue-package.ts",
    "src/lib/tender-auto-analysis/enqueue.ts",
    "src/lib/tender-auto-analysis/enqueue-outcome.ts",
    "src/components/tender-analysis/agent-card.tsx",
    "src/components/tender-analysis/analysis-panel.tsx",
    "src/app/api/projects/[id]/tender-analysis/agent/route.ts",
    "src/app/api/projects/[id]/tender-analysis/runs/route.ts",
    "src/app/api/projects/[id]/tender-analysis/runs/[runId]/reanalyze/route.ts",
  ];
  const literal = touched.filter((f) => /source:\s*["'`]upload["'`]/.test(read(f)));
  ok(literal.length === 0, "本次改动的 src 非测试代码里没有 source: \"upload\" 字面量", literal);

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
