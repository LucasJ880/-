/**
 * CHAIN-0c — 招投标 Job 停下时的原因与收尾接线（纯函数 + 源码断言）
 * 运行：npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { tenderJobStopMessageZh, tenderJobStopReason, type TenderStopStep } from "../job-failure-surfacing";
import { tenderFailureSourceKey, tenderFailureSummary } from "@/lib/tender-auto-analysis/alerts";
import { projectAgentCardNotes } from "../trigger-service";
import { buildAgentCardView, CARD_START_IDLE, reduceCardStart, reduceTerminalNotify, TENDER_CARD_WRAP_UP_WINDOW_MS, tenderJobInWrapUpWindow, type AgentCardPayload } from "../agent-card-view";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`, detail === undefined ? "" : JSON.stringify(detail)); }
}

const s = (title: string, status: string, errorCode: string | null = null, errorMessage: string | null = null): TenderStopStep => ({ title, status, errorCode, errorMessage });
const base = [s("校验输入", "completed"), s("解析投标文件", "completed")];

console.log("job-failure-surfacing");

// ── 原因 ──
{
  const empty = tenderJobStopMessageZh({
    steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "ANALYSIS_EMPTY: 本次分析零成功模型调用且零抽取产出（12/12 次调用失败），拒绝写入空结果")],
    jobStatus: "failed", jobErrorCode: "model_failed", jobErrorMessage: null,
  });
  ok(empty === "卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析", "已知标记 ANALYSIS_EMPTY → 固定中文", empty);
  ok(!empty.includes("ANALYSIS_EMPTY") && !empty.includes("12/12"), "不复述原始错误文本");

  const limited = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "OpenAI error status 429: Rate limit reached")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(limited.endsWith("：模型调用被限流"), "429 / rate limit → 模型调用被限流", limited);
  const timeout = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "request timed out after 180000ms")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(timeout.endsWith("：单次调用超时"), "timed out → 单次调用超时", timeout);

  const page429 = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "第 429 页解析失败；Transaction already closed: timeout expired")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(page429.endsWith("：工具执行失败"), "「第 429 页」「Transaction … timeout」不误认为限流 / 超时", page429);
  const jobLevel = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "boom")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: "ANALYSIS_EMPTY: 来自 Job 层" });
  ok(jobLevel.endsWith("：工具执行失败"), "只认停住那一步自己的错误文本，不认 Job 层的", jobLevel);
  const allDone = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "completed")], jobStatus: "needs_human", jobErrorCode: "verification_failed", jobErrorMessage: null });
  ok(allDone === "卡在第 3 步〈Canonical V2 包级分析〉：结果没有通过校验", "每一步都完成（验证器最后判 needs_human）→ 算在最后一步、原因取 Job 错误码", allDone);
  const stack = "TypeError: Cannot read properties of undefined (reading 'x')\n    at analyze (/var/task/.next/server/chunks/123.js:1:2)";
  const unknown = tenderJobStopMessageZh({ steps: [s("校验输入", "completed"), s("解析投标文件", "failed", "weird_code", stack)], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: stack });
  ok(unknown === "卡在第 2 步〈解析投标文件〉：执行出错", "不认识的错误 → 执行出错", unknown);
  ok(!unknown.includes("TypeError") && !unknown.includes("/var/task"), "不含堆栈里的任何一行");

  ok(tenderJobStopMessageZh({ steps: [], jobStatus: "failed", jobErrorCode: "db_error", jobErrorMessage: "workforce_job 缺少 goal，无法规划" }) === "系统未记录原因", "没有步骤（规划阶段就失败）→ 系统未记录原因");

  const parked = tenderJobStopReason({ steps: [...base, s("Canonical V2 包级分析", "running")], jobStatus: "needs_human", jobErrorCode: null, jobErrorMessage: null });
  ok(parked?.stepIndex === 3 && parked.reasonZh === "需要人工处理", "停在需要人工处理、没有失败步骤 → 第一个没完成的那步 + 需要人工处理", parked);

  const exhausted = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "step_attempts_exhausted", "boom")], jobStatus: "failed", jobErrorCode: "model_failed", jobErrorMessage: null });
  ok(exhausted.endsWith("：重试次数用尽"), "按错误码查表", exhausted);
}

// ── FIX-20：原因顺序 具体码 → 已知标记（余额不足排第一）→ 笼统码 → 执行出错 ──
{
  const QUOTA_ZH = "AI 账户余额不足，请联系平台管理员充值";
  const six = [...base, s("Canonical V2 包级分析", "completed"), s("证据与合规覆盖", "completed"), s("风险分析", "completed"), s("澄清问题草稿", "completed"), s("Grounded 交付物物化", "completed")];
  const t8quota = tenderJobStopMessageZh({
    steps: [...six, s("Workforce 执行汇总", "failed", "model_quota_exhausted", "SYNTHESIS_MODEL_FAILED: 429 You exceeded your current quota"), s("Canonical V2 状态终态化", "pending")],
    jobStatus: "needs_human", jobErrorCode: "blocked_graph", jobErrorMessage: "步骤依赖无法推进",
  });
  ok(t8quota === `卡在第 8 步〈Workforce 执行汇总〉：${QUOTA_ZH}`, "第 8 步余额不足（步骤码 model_quota_exhausted、Job 码 blocked_graph）→ 余额不足", t8quota);
  ok(!t8quota.includes("前置步骤没有完成") && !t8quota.includes("quota"), "不写「前置步骤没有完成」，不含 quota");
  const text429 = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "HTTP 429 insufficient_quota")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(text429.endsWith(`：${QUOTA_ZH}`), "笼统码 tool_failed、文本「HTTP 429 insufficient_quota」→ 余额不足（排在限流之前）", text429);
  const sdk = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "TOOL_FAILED: 429 You exceeded your current quota, please check your plan and billing details")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(sdk.endsWith(`：${QUOTA_ZH}`), "SDK 拼出的「429 You exceeded your current quota…」也认得（旧数据没有新码时）", sdk);
  const noCredits = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "tool_failed", "TOOL_FAILED: 429 no credits remaining")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(noCredits.endsWith(`：${QUOTA_ZH}`), "生产原话「429 no credits remaining」→ 余额不足（不是「模型调用被限流」）", noCredits);
  const specificFirst = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "stale_running_exhausted", "request timed out after 180000ms")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(specificFirst.endsWith("：长时间没有进展"), "具体原因码优先于已知标记（不写「单次调用超时」）", specificFirst);
  const budget = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "org_ai_budget_exhausted", "配额限制：月 AI 费用已达 hard limit")], jobStatus: "failed", jobErrorCode: null, jobErrorMessage: null });
  ok(budget.endsWith("：本组织本月 AI 费用已达上限，请组织管理员调高月度上限"), "具体原因码 org_ai_budget_exhausted", budget);
  const generic = tenderJobStopMessageZh({ steps: [...six, s("Workforce 执行汇总", "failed", "synthesis_failed", "SYNTHESIS_INVALID_OUTPUT: 模型未返回 JSON 结构化综合结果")], jobStatus: "needs_human", jobErrorCode: "blocked_graph", jobErrorMessage: null });
  ok(generic === "卡在第 8 步〈Workforce 执行汇总〉：综合汇总生成失败", "笼统码 synthesis_failed 不回落 Job 的 blocked_graph", generic);
  const leftover = tenderJobStopMessageZh({ steps: [...six, s("Workforce 执行汇总", "completed"), s("Canonical V2 状态终态化", "completed", "model_quota_exhausted", "429 You exceeded your current quota")], jobStatus: "needs_human", jobErrorCode: "verification_failed", jobErrorMessage: null });
  ok(leftover === "卡在第 9 步〈Canonical V2 状态终态化〉：结果没有通过校验", "已完成步骤上的旧错误码与旧原文不算数 → 结果没有通过校验", leftover);
  const contract = tenderJobStopMessageZh({ steps: [...six, s("Workforce 执行汇总", "failed", "HANDOFF_VERSION_UNSUPPORTED", "t5_risk_analysis: 不支持的 handoff contractVersion: x")], jobStatus: "needs_human", jobErrorCode: "HANDOFF_VERSION_UNSUPPORTED", jobErrorMessage: null });
  ok(contract === "卡在第 8 步〈Workforce 执行汇总〉：执行出错", "契约损坏（码不在表里）→ 执行出错（不再是「需要人工处理」）", contract);
  // 多维审查（正确性 2）：失败步骤的码与文本都认不出 → 退回 Job 的码（不是 blocked_graph 时）
  const fallbackJob = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "approval_reconcile", "boom")], jobStatus: "failed", jobErrorCode: "model_failed", jobErrorMessage: null });
  ok(fallbackJob.endsWith("：重试次数用尽"), "失败步骤的码不认识 → 退回 Job 的码", fallbackJob);
  const noBlocked = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", null, "boom")], jobStatus: "needs_human", jobErrorCode: "blocked_graph", jobErrorMessage: null });
  ok(noBlocked.endsWith("：执行出错") && !noBlocked.includes("前置步骤没有完成"), "失败步骤没有码、Job 的码是 blocked_graph → 执行出错（不写「前置步骤没有完成」）", noBlocked);
  const perm = tenderJobStopMessageZh({ steps: [...base, s("Canonical V2 包级分析", "failed", "permission_denied", "缺少权限 bids.analysis")], jobStatus: "needs_human", jobErrorCode: "permission_denied", jobErrorMessage: null });
  ok(perm.endsWith("：权限或功能设置有变化，需要管理员处理"), "权限类的码 → 权限或功能设置有变化，需要管理员处理", perm);
  const recovered = tenderJobStopReason({ steps: [...base, s("Canonical V2 包级分析", "ready", "stale_running_recovered", null)], jobStatus: "needs_human", jobErrorCode: "INITIATOR_MISSING", jobErrorMessage: null });
  ok(recovered?.stepIndex === 3 && recovered.reasonZh === "需要人工处理", "停在待开始的步骤（留着回收码）→ 只按 Job 的码，不写「上一次执行时间过长被中断」", recovered);
  const mod = readFileSync(path.join(process.cwd(), "src/lib/tender-workforce/job-failure-surfacing.ts"), "utf8");
  ok(/import \{ isModelQuotaExhaustedText[^}]*\} from "@\/lib\/workforce-runtime\/constants"/.test(mod), "余额不足的识别从 workforce-runtime/constants 取同一份规则");
  ok(/const failedStepCode = steps\.find\(\(s\) => s\.status === "failed"\)\?\.errorCode;\s*const errorCode = failedStepCode \|\| job\.errorCode \|\|/.test(mod), "写进分析记录的错误码取第一个失败步骤的，没有才取 Job 的");
}

// ── 失败通知摘要 ──
{
  const withStop = tenderFailureSummary({ projectName: "12-01 21C31-254242", errorCode: "tool_failed", attemptCount: 0, stopReason: "卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析" });
  ok(withStop === "「12-01 21C31-254242」的 AI 分析已停止：卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析。可在项目里重新发起分析。", "摘要写明卡在哪一步与重新发起", withStop);
  const legacy = tenderFailureSummary({ projectName: "P", errorCode: "empty_analysis", attemptCount: 2, stopReason: "Some legacy message" });
  ok(legacy === "「P」的 AI 分析已停止：模型调用全部失败，未产出有效分析（已尝试 2 次）。可在项目里重新发起分析。", "不是「卡在第」开头的（legacy）摘要照旧", legacy);
  ok(tenderFailureSummary({ projectName: "P", errorCode: "needs_human", attemptCount: 0 }).includes("分析卡住，需要处理"), "Job 错误码有白话原因");
}

// ── FIX-20b：从失败的这一步继续——卡片按钮、正在启动、「已通知结束」的记号、失败通知末句与去重键 ──
{
  type CardJob = NonNullable<AgentCardPayload["job"]>;
  const job = (status: CardJob["status"]): CardJob => ({ jobId: "j1", status, progress: { totalTasks: 9, completedTasks: 4, activeTasks: 0, blockedTasks: 1 }, createdAt: "2026-11-22T00:00:00.000Z", needsYou: { title: "需要人工处理" } });
  const failedRun = { id: "r1", status: "AGENT_FAILED", summaryText: null, completedAt: null, failureReason: "卡在第 3 步〈Canonical V2 包级分析〉：AI 账户余额不足，请联系平台管理员充值" };
  const HINT = "「从失败的这一步继续」保留已做完的步骤，只补做没做完的；「重新分析」从第一步重来，用时更长。";
  const view = (p: Partial<AgentCardPayload>, clientStarting = false, extra: { busy?: boolean; startError?: { message: string; jobId: string | null; jobStatus?: string | null } | null } = {}) =>
    buildAgentCardView({ data: { enabled: true, job: job("NEEDS_YOU"), latestAnalysisRun: failedRun, canStart: true, starting: false, packageHint: null, ...p }, clientStarting, startError: extra.startError ?? null, busy: extra.busy });

  const two = view({ continuable: true });
  ok(two.continueButton?.label === "从失败的这一步继续" && two.continueButton.disabled === false, "可继续时两个按钮：主按钮「从失败的这一步继续」", two.continueButton);
  ok(two.startButton?.label === "重新分析" && two.startButton.secondary === true && two.startButton.restart === true, "可继续时两个按钮：「重新分析」为次按钮", two.startButton);
  ok(two.notes.some((n) => n.key === "failure-reason" && n.text === failedRun.failureReason), "可继续时两个按钮：卡片照常显示这句原因", two.notes);
  ok(two.buttonHint === HINT, "可继续时按钮下面那行说明（第一轮修订 A5）逐字", two.buttonHint);
  const one = view({ continuable: false });
  ok(one.continueButton === null && one.startButton?.label === "重新分析" && one.startButton.secondary === false && one.buttonHint === null, "不可继续时：只有既有的「重新分析」（主按钮），没有那行说明", { c: one.continueButton, s: one.startButton, h: one.buttonHint });
  ok(view({}).continueButton === null, "旧接口没有 continuable：按不可继续");
  // B5（V04）：取消请求进行中，继续按钮也不可点
  const busy = view({ continuable: true }, false, { busy: true });
  ok(busy.continueButton?.disabled === true && busy.startButton?.disabled === true, "取消请求进行中：「从失败的这一步继续」与「重新分析」都不可点", { c: busy.continueButton, s: busy.startButton });
  const noAccount = view({ continuable: true, canStart: false });
  ok(noAccount.continueButton === null && noAccount.startButton === null && noAccount.buttonHint === null && noAccount.notes.some((n) => n.key === "failure-reason"), "过不了用户级开关的人：看到原因，不显示「重新分析」，也不显示「从失败的这一步继续」（这次分析可继续也一样）", { c: noAccount.continueButton, s: noAccount.startButton });
  const working = view({ continuable: true, job: job("WORKING") });
  ok(working.continueButton === null && working.startButton === null && working.showCancel, "作业已回到分析中（接口还带着旧的 continuable）：不显示继续，显示「取消」");
  // 点了继续：与开始 / 重新分析同一段状态转移（reduceCardStart）
  const clicked = reduceCardStart(CARD_START_IDLE, { type: "click" });
  const startingView = view({ continuable: true }, clicked.starting);
  ok(clicked.starting && startingView.statusLine === "正在启动…" && startingView.continueButton === null && startingView.buttonHint === null && startingView.startButton?.label === "正在启动…" && startingView.startButton.disabled === true && startingView.startButton.secondary === false, "点的是继续：状态行「正在启动…」，只有一个不可点的「正在启动…」，没有「重新分析」", { statusLine: startingView.statusLine, c: startingView.continueButton, s: startingView.startButton });
  const serverStarting = view({ continuable: true, starting: true });
  ok(serverStarting.statusLine === "正在启动…" && serverStarting.continueButton === null && serverStarting.startButton?.disabled === true, "别人正在启动（接口 starting）时同样只剩「正在启动…」");
  const REJECT = "这次分析的状态刚刚有变化，请按卡片上的最新状态操作。";
  const failed = reduceCardStart(clicked, { type: "request_failed_reloaded", message: REJECT, reloaded: { job: job("NEEDS_YOU") }, shownJobId: "j1" });
  const afterFail = view({ continuable: false }, failed.starting, { startError: failed.startError });
  ok(!failed.starting && failed.startError?.jobStatus === "NEEDS_YOU" && afterFail.errorLine === REJECT && afterFail.statusLine.startsWith("AI 分析需要处理") && afterFail.startButton?.disabled === false, "继续被拒：重新读取之后把原因写在当前状态下面（记下当时的作业状态），按钮恢复可点", { errorLine: afterFail.errorLine, statusLine: afterFail.statusLine, se: failed.startError });
  // A4：同一张作业的状态变了（别人点了继续、作业跑完），红字不再显示
  ok(view({ job: job("WORKING") }, false, { startError: failed.startError }).errorLine === null && view({ job: job("COMPLETED") }, false, { startError: failed.startError }).errorLine === null, "继续被拒的红字：作业回到分析中、或跑完之后不再显示（第一轮修订 A4）");
  ok(view({ job: job("NEEDS_YOU") }, false, { startError: failed.startError }).errorLine === REJECT, "作业还停在原来的状态：红字照常显示");
  const reloadFailed = reduceCardStart(clicked, { type: "request_failed_reloaded", message: "x", reloaded: null, shownJobId: "j1" });
  ok(reloadFailed.startError?.jobStatus === undefined && view({ job: job("WORKING") }, false, { startError: reloadFailed.startError }).errorLine === "x", "重新读取也失败（不知道当时的状态）：只按作业号判断，与 FIX-18 相同");
  // 第二轮修订 Y3（照复核日志 p-card-error 的三步）：停着时被拒 → 别人继续、回到分析中 → 又停下回到原来的状态，红字不再出现
  const y3a = reduceCardStart(failed, { type: "load_ok", seq: 20, job: { jobId: "j1", status: "NEEDS_YOU" } });
  const y3b = reduceCardStart(y3a, { type: "load_ok", seq: 21, job: { jobId: "j1", status: "WORKING" } });
  const y3c = reduceCardStart(y3b, { type: "load_ok", seq: 22, job: { jobId: "j1", status: "NEEDS_YOU" } });
  ok(
    y3a.startError?.message === REJECT &&
      view({ job: job("NEEDS_YOU") }, false, { startError: y3a.startError }).errorLine === REJECT &&
      y3b.startError === null &&
      view({ job: job("WORKING") }, false, { startError: y3b.startError }).errorLine === null &&
      y3c.startError === null &&
      view({ job: job("NEEDS_YOU") }, false, { startError: y3c.startError }).errorLine === null,
    "被拒原因：作业状态变过一次就清掉，之后又回到原来的状态也不再出现（第二轮修订 Y3）",
    { a: y3a.startError, b: y3b.startError, c: y3c.startError },
  );
  ok(reduceCardStart(failed, { type: "load_ok", seq: 23, job: { jobId: "j2", status: "NEEDS_YOU" } }).startError === null && reduceCardStart(failed, { type: "load_ok", seq: 24, job: null }).startError === null, "读到别的作业、或没有作业：同样清掉被拒原因（Y3）");
  ok(reduceCardStart(failed, { type: "load_ok", seq: 25 }).startError?.message === REJECT && reduceCardStart(reloadFailed, { type: "load_ok", seq: 26, job: { jobId: "j1", status: "WORKING" } }).startError?.message === "x", "读取不带作业（FIX-18 的用法）时不动被拒原因；被拒时不知道状态的只按作业号判断（Y3）");
  // A6 / 第二轮修订 Y1：作业停下不到 2 分钟（服务端说在收尾窗口里）、分析记录还在分析中——继续读，写「正在整理分析记录…」
  const ANALYZING = { id: "r1", status: "AGENT_ANALYZING", summaryText: null, completedAt: null };
  const windowView = view({ continuable: false, latestAnalysisRun: ANALYZING, job: { ...job("NEEDS_YOU"), wrapUpWindow: true } });
  ok(windowView.poll === true && windowView.footer.organizing === true, "收尾窗口里（作业停下不到 2 分钟）、分析记录还在「分析中」：继续每 8 秒读、显示「正在整理分析记录…」（A6 / Y1）", { poll: windowView.poll, organizing: windowView.footer.organizing });
  const failedWindow = view({ job: { ...job("FAILED"), wrapUpWindow: true }, latestAnalysisRun: ANALYZING });
  ok(failedWindow.poll === true && failedWindow.footer.organizing === true, "作业失败、在收尾窗口里、分析记录还在「分析中」：同样继续读");
  const stuck = view({ continuable: false, latestAnalysisRun: ANALYZING, job: { ...job("NEEDS_YOU"), wrapUpWindow: false } });
  ok(stuck.poll === false && stuck.footer.organizing === false && stuck.startButton?.label === "重新分析", "过了收尾窗口（历史卡死的记录、收尾钩子出错）：按普通的停下状态显示，不轮询、不写「正在整理…」，照常有「重新分析」（Y1）", { poll: stuck.poll, organizing: stuck.footer.organizing, s: stuck.startButton });
  ok(view({ continuable: false, latestAnalysisRun: ANALYZING }).poll === false, "旧接口没有 wrapUpWindow：按不在窗口里（Y1）");
  // 第二轮修订 X6：正在启动时不算收尾窗口（「正在启动…」优先，不写「正在整理…」）
  const startingInWindow = view({ continuable: false, latestAnalysisRun: ANALYZING, job: { ...job("NEEDS_YOU"), wrapUpWindow: true } }, true);
  ok(startingInWindow.statusLine === "正在启动…" && startingInWindow.footer.organizing === false && startingInWindow.poll === true, "正在启动时：即使在收尾窗口里也不写「正在整理分析记录…」，照常轮询（第二轮修订 X6）", { statusLine: startingInWindow.statusLine, organizing: startingInWindow.footer.organizing });
  ok(view({ continuable: true }).poll === false && view({ continuable: true }).footer.organizing === false, "收尾写完（记录为「AI 分析未完成」）之后不再轮询");
  // 收尾窗口由服务端按作业行最后一次更新的时间算：需要人工处理 / 失败、不到 2 分钟；等审批不算
  const t0 = new Date("2026-11-30T10:00:00.000Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);
  ok(
    TENDER_CARD_WRAP_UP_WINDOW_MS === 120_000 &&
      tenderJobInWrapUpWindow({ rawStatus: "needs_human", stoppedAt: t0, now: at(30_000) }) &&
      tenderJobInWrapUpWindow({ rawStatus: "failed", stoppedAt: t0, now: at(119_999) }) &&
      !tenderJobInWrapUpWindow({ rawStatus: "needs_human", stoppedAt: t0, now: at(120_000) }) &&
      !tenderJobInWrapUpWindow({ rawStatus: "needs_human", stoppedAt: t0, now: at(3 * 86_400_000) }) &&
      !tenderJobInWrapUpWindow({ rawStatus: "awaiting_approval", stoppedAt: t0, now: at(10_000) }) &&
      !tenderJobInWrapUpWindow({ rawStatus: "running", stoppedAt: t0, now: at(10_000) }),
    "收尾窗口：需要人工处理 / 失败、停下不到 2 分钟才算；满 2 分钟、历史卡死、等审批、还在跑都不算（Y1）",
  );

  // 「已通知结束」的记号：同一张作业回到排队 / 分析中就清掉、刷新一次面板，这次分析结束时照常再通知
  let m: string | null = null;
  const step = (status: string, jobId = "j1") => {
    const r = reduceTerminalNotify(m, { jobId, status });
    m = r.mark;
    return r;
  };
  ok(step("NEEDS_YOU").notify === true && m === "j1", "第一次停下：通知一次「分析结束」并记下作业号");
  ok(step("NEEDS_YOU").notify === false, "同一张作业仍停着：不再通知");
  const resumed = step("WORKING");
  ok(resumed.notify === false && resumed.refresh === true && m === null, "被继续、回到分析中：清掉记号，并刷新一次下方面板（第一轮修订 A12）");
  ok(step("WORKING").refresh === false, "之后的轮询不再刷新面板");
  ok(step("COMPLETED").notify === true, "继续后跑完：卡片再次调用「分析结束」回调（面板刷新）");
  ok(step("COMPLETED").notify === false && step("COMPLETED", "j2").notify === true, "之后不重复通知；换了一张作业照常通知");
  ok(reduceTerminalNotify("j9", null).notify === false && reduceTerminalNotify("j9", { jobId: "j1", status: "QUEUED" }).mark === "j9" && reduceTerminalNotify("j9", { jobId: "j1", status: "QUEUED" }).refresh === false, "没有作业、或别的作业在排队时记号不变、不刷新");

  // 卡片源码接线（B9：不依赖 JSX 属性顺序）
  const cardTsx = readFileSync(path.join(process.cwd(), "src/components/tender-analysis/agent-card.tsx"), "utf8");
  const contAt = cardTsx.indexOf("{view.continueButton && job ? (");
  const contBtn = contAt > -1 ? cardTsx.slice(contAt, cardTsx.indexOf("</button>", contAt)) : "";
  ok(/onClick=\{\(\) => void start\(false, job\.jobId\)\}/.test(contBtn) && /className=\{START_BUTTON_CLASS\}/.test(contBtn) && /disabled=\{view\.continueButton\.disabled\}/.test(contBtn), "卡片：「从失败的这一步继续」用发起按钮那一组类，点了走同一个 start（带作业号），按纯函数给的 disabled", contBtn);
  ok(/className=\{startButton\.secondary \? SECONDARY_BUTTON_CLASS : START_BUTTON_CLASS\}/.test(cardTsx) && /onClick=\{\(\) => void cancel\(\)\}[^>]*className=\{SECONDARY_BUTTON_CLASS\}/.test(cardTsx), "卡片：可继续时「重新分析」用与「取消」相同的那一组类（SECONDARY_BUTTON_CLASS）");
  ok(/continueJobId \? \{ action: "continue", jobId: continueJobId \} : \{ action: restart \? "restart" : "start", requestId: requestIdRef\.current \}/.test(cardTsx), "卡片：点继续时请求体为 { action: continue, jobId }");
  ok(/const next = reduceTerminalNotify\(lastTerminalNotifiedRef\.current, data\?\.job \?\? null\);\s*lastTerminalNotifiedRef\.current = next\.mark;\s*if \(next\.refresh\) \{\s*onAnalysisFinished\?\.\(\);\s*return;\s*\}\s*if \(!next\.notify\) return;/.test(cardTsx), "卡片：「已通知结束」的记号由 reduceTerminalNotify 决定；清掉记号时刷新一次面板（A12）");
  ok(/setData\(body\.agent\);\s*dispatchStart\(\{ type: "load_ok", seq, job: body\.agent\.job \}\);/.test(cardTsx), "卡片：读取成功时派发 load_ok，带上读到的作业（作业号与状态），被拒原因据此清掉（第二轮修订 Y3）");
  ok(/\{view\.buttonHint \? \(\s*<div className="text-xs text-muted"[^>]*>\s*\{view\.buttonHint\}/.test(cardTsx), "卡片：渲染按钮下面那行浅灰说明（A5）");
  ok(/<div className="flex flex-wrap items-center justify-between gap-3">\s*<div className="min-w-0 flex-1 basis-60">/.test(cardTsx.replace(/\{\/\*[\s\S]*?\*\/\}\s*/g, "")) && /<div className="flex shrink-0 flex-wrap items-center gap-2">/.test(cardTsx), "卡片：窄屏整块换行，左栏 min-w-0 flex-1 basis-60，按钮区可换行（A3：390 宽时左栏不被挤成一条）");

  // 失败通知：末句按可继续 / 原因 / 轮次（第一轮修订 A10 / A11）；第 n 轮的去重键带 r{n}
  const stop = "卡在第 3 步〈Canonical V2 包级分析〉：AI 账户余额不足，请联系平台管理员充值";
  const sum = (o: Partial<Parameters<typeof tenderFailureSummary>[0]>) => tenderFailureSummary({ projectName: "P", errorCode: "model_quota_exhausted", attemptCount: 0, stopReason: stop, ...o });
  ok(sum({ continuable: true }) === `「P」的 AI 分析已停止：${stop}。充值后可在项目里点「从失败的这一步继续」，或重新发起分析。`, "余额不足、可继续：末句「充值后可在项目里点「从失败的这一步继续」…」（A11）", sum({ continuable: true }));
  ok(sum({ continuable: true, errorCode: "org_ai_budget_exhausted" }).endsWith("。调高本组织本月 AI 费用上限后可在项目里点「从失败的这一步继续」，或重新发起分析。"), "本组织费用上限、可继续：末句先说调高上限");
  ok(sum({ continuable: true, errorCode: "tool_failed" }).endsWith("。可在项目里点「从失败的这一步继续」，或重新发起分析。"), "其它原因、可继续：末句「可在项目里点「从失败的这一步继续」，或重新发起分析。」");
  ok(sum({ continuable: false }) === `「P」的 AI 分析已停止：${stop}。可在项目里重新发起分析。`, "不可继续、从未继续过：正文与末句与改动前相同");
  ok(sum({ continuable: true, round: 1 }).startsWith("「P」的 AI 分析已停止（继续后再次停止）：") && !sum({ round: 0 }).includes("继续后再次停止"), "第 1 轮起正文写明「（继续后再次停止）」，第 0 轮不写（A11）");
  ok(sum({ continuable: false, round: 2 }).endsWith("。已继续过 2 次，可在项目里重新发起分析。"), "继续满 2 次后那条写明「已继续过 2 次」（A11）");
  ok(tenderFailureSourceKey("run_1") === "tender-run-failed:run_1" && tenderFailureSourceKey("run_1", 0) === "tender-run-failed:run_1" && tenderFailureSourceKey("run_1", 2) === "tender-run-failed:run_1:r2", "去重键：第 0 轮与改动前相同，第 n 轮带 r{n}");
  const alertsSrc = readFileSync(path.join(process.cwd(), "src/lib/tender-auto-analysis/alerts.ts"), "utf8");
  ok(/for \(const userId of recipients\) \{\s*let continuable = opts\?\.continuable === true;\s*if \(continuable && opts\?\.recipientCanContinue\) \{\s*continuable = await opts\.recipientCanContinue\(userId\)\.catch\(\(\) => false\);/.test(alertsSrc), "失败通知按收件人选末句：收件人过不了卡片发起的判定时用普通末句（A10）");
  const surf = readFileSync(path.join(process.cwd(), "src/lib/tender-workforce/job-failure-surfacing.ts"), "utf8");
  const iRound = surf.indexOf("countTenderJobContinued(db");
  const iJudge = surf.indexOf("assumeRunStoppedNotCancelled: true");
  const iFail = surf.indexOf("await failWorkforceTenderAnalysisRun(");
  ok(iRound > -1 && iJudge > iRound && iFail > iJudge && /notification: \{ round, continuable, recipientCanContinue: /.test(surf), "收尾：先数轮次、再按即将收尾判可继续，然后改记录，把轮次 / 可继续 / 按收件人判定交给失败通知");
  // 第二轮修订 Y2：收尾把 guard 交给 failWorkforceTenderAnalysisRun，guard 用的是开头算出的那个 round（不在 guard 里重数），锁 Job 行用 FOR UPDATE
  const surfCode = surf.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const failCall = surfCode.slice(surfCode.indexOf("await failWorkforceTenderAnalysisRun("), surfCode.indexOf("if (!updated)"));
  const guardBody = failCall.slice(failCall.indexOf("guard:"), failCall.indexOf("notification:"));
  ok(
    /guard: async \(tx\) => \{\s*const current = await tenderSurfaceStillCurrent\(tx, \{ orgId, jobId: job\.id, round \}\);/.test(guardBody) && /return current;\s*\},\s*$/.test(guardBody) && !/countTenderJobContinued/.test(guardBody) && /let round = 0;[\s\S]*round = await countTenderJobContinued\(db, job\.orgId, job\.id\);/.test(surfCode.slice(0, surfCode.indexOf("await failWorkforceTenderAnalysisRun("))),
    "收尾：guard 交给 failWorkforceTenderAnalysisRun，用开头算出的 round 调 tenderSurfaceStillCurrent，guard 返回它的结论（Y2）",
    guardBody,
  );
  ok(/SELECT status FROM "AgentRun" WHERE id = \$\{input\.jobId\} FOR UPDATE`/.test(surfCode) && /SURFACED_STATUSES\.has\(rows\[0\]\.status\)/.test(surfCode), "收尾：确认 Job 仍停着时用 FOR UPDATE 锁住 Job 行、并看 Job 状态（Y2 / X4）");
}

// ── 源码断言 ──
{
  const root = process.cwd();
  const read = (f: string) => readFileSync(path.join(root, f), "utf8");
  const proc = read("src/lib/workforce-runtime/processor.ts");
  ok(/result = await runClaimedSlice\(\);\s*\} finally \{\s*heartbeat\.stop\(\);\s*\}[\s\S]{0,300}await onWorkforceJobStopped\(\{ runId \}\);\s*return result;/.test(proc), "处理器：认领处理完（心跳停止之后）都交给钩子判断，返回值不变");
  ok(/status: true, metadata: true[\s\S]{0,200}run\.status !== "failed" && run\.status !== "needs_human"/.test(read("src/lib/workforce-runtime/domain-hooks.ts")), "钩子按库里的 Job 状态判断（不信内存里的 result）");
  ok(/eventType: "job\.failed",\s*title: "Workforce Job 失败（超时且重试耗尽）"[\s\S]{0,200}await onWorkforceJobStopped\(\{ runId: r\.id \}\);/.test(proc), "处理器：清扫写成 failed 后也调用钩子");
  const hook = read("src/lib/workforce-runtime/domain-hooks.ts");
  ok(/try \{[\s\S]*\} catch \(err\) \{[\s\S]*console\.warn/.test(hook) && !/throw /.test(hook), "钩子整体 try/catch，只记日志不抛");
  ok(/meta\.workDomain === "tender"/.test(hook) && /await import\("@\/lib\/tender-workforce\/job-failure-surfacing"\)/.test(hook), "钩子只对招投标 Job 动态加载收尾模块");
  const mod = read("src/lib/tender-workforce/job-failure-surfacing.ts");
  for (const [f, src] of [["domain-hooks.ts", hook], ["job-failure-surfacing.ts", mod]] as const) {
    ok(!/process\.env/.test(src), `${f} 不读任何开关 / 环境变量`);
  }
  ok(/failWorkforceTenderAnalysisRun\(/.test(mod) && /if \(!updated\) return/.test(mod), "收尾走既有 failWorkforceTenderAnalysisRun，只有改到了才写审计");
  // FIX-18：卡片的显示挪进纯函数 buildAgentCardView（src/lib/tender-workforce/agent-card-view.ts），这里对纯函数做用例，意思不变
  type CardJob = NonNullable<AgentCardPayload["job"]>;
  const cardJob = (status: CardJob["status"], extra: Partial<CardJob> = {}): CardJob => ({ jobId: "j1", status, progress: { totalTasks: 9, completedTasks: 2, activeTasks: 1, blockedTasks: 0 }, createdAt: "2026-11-22T00:00:00.000Z", ...extra });
  const cardView = (p: Partial<AgentCardPayload>) =>
    buildAgentCardView({ data: { enabled: true, job: null, latestAnalysisRun: null, canStart: true, starting: false, packageHint: null, ...p }, clientStarting: false, startError: null });
  const failedRun = { id: "r1", status: "AGENT_FAILED", summaryText: null, completedAt: null, failureReason: "卡在第 3 步〈Canonical V2 包级分析〉：模型调用全部失败，未产出有效分析" };
  const withReason = cardView({ job: cardJob("NEEDS_YOU", { needsYou: { title: "需要人工处理", detail: "需要你处理的说明" } }), latestAnalysisRun: failedRun });
  ok(withReason.notes.some((n) => n.key === "failure-reason" && n.text === failedRun.failureReason), "项目卡片：分析未完成且有原因时显示原因（取消的接口不给原因）", withReason.notes);
  ok(!withReason.notes.some((n) => n.key === "needs-you"), "项目卡片：有原因时不再另外显示需要你处理的说明（只一句）", withReason.notes);
  ok(cardView({ job: cardJob("NEEDS_YOU", { needsYou: { detail: "需要你处理的说明" } }) }).notes.some((n) => n.key === "needs-you"), "项目卡片：没有原因时照旧显示需要你处理的说明");
  ok(!cardView({ job: cardJob("WORKING"), latestAnalysisRun: failedRun }).notes.some((n) => n.key === "failure-reason"), "项目卡片：作业还在跑（分析中）时不显示上一次的原因");
  ok(withReason.startButton?.label === "重新分析", "项目卡片：按钮仍是「重新分析」（能用卡片发起的人，FIX-18）", withReason.startButton);
  const svc = read("src/lib/tender-workforce/trigger-service.ts");
  ok(/latestRun\.errorCode !== "cancelled"/.test(svc), "项目卡片接口：用户主动取消的不给原因");

  // FIX-20：卡片的三句说明（句子由接口给，卡片只挑出来显示）——FIX-18 后对纯函数做用例
  const retryInfo = { stepIndex: 8, stepTitle: "Workforce 执行汇总", attempt: 1, maxRetries: 1, reasonZh: "原因白话", running: false, sentenceZh: "第 8 步〈Workforce 执行汇总〉等待第 1 次重试（最多重试 1 次）。上一次没成功：原因白话" };
  const working = cardView({ job: cardJob("WORKING", { retrying: retryInfo, blockedReason: "卡在第 3 步〈Canonical V2 包级分析〉：工具执行失败" }) });
  ok(working.statusLine.startsWith("AI 分析中") && working.notes[0]?.key === "retrying" && working.notes[0].text === retryInfo.sentenceZh, "项目卡片：AI 分析中那一行后面写重试句", working.notes);
  ok(working.notes[1]?.key === "blocked" && working.notes[1].text === "卡在第 3 步〈Canonical V2 包级分析〉：工具执行失败", "项目卡片：AI 分析中那一行后面写受阻原因", working.notes);
  ok(!cardView({ job: cardJob("COMPLETED", { retrying: retryInfo, blockedReason: "x" }) }).notes.some((n) => n.key === "retrying" || n.key === "blocked"), "项目卡片：不在分析中时不写重试句与受阻原因");
  const sngNote = "本次 AI 数字员工的综合汇总未生成：原因。招标分析结果见下方。";
  const reviewing = cardView({ job: cardJob("COMPLETED", { synthesisNotGenerated: { stepIndex: 8, stepTitle: "Workforce 执行汇总", reasonZh: "原因", sentenceZh: sngNote } }), latestAnalysisRun: { id: "r1", status: "REVIEW_REQUIRED", summaryText: null, completedAt: null } });
  ok(reviewing.footer.reviewReady && reviewing.footer.synthesisNote === sngNote, "项目卡片：待审阅那一行（分析结果已就绪）下方写「综合汇总未生成」", reviewing.footer);
  const cardSources = read("src/lib/tender-workforce/agent-card-view.ts") + read("src/components/tender-analysis/agent-card.tsx");
  // 卡片真的把纯函数挑出的句子渲染出来（FIX-18 修订 B3：改写成纯函数用例后补上渲染这一环的保护）
  const cardTsx = read("src/components/tender-analysis/agent-card.tsx");
  ok(/\{\s*view\.notes\.map\(\(\w+\) => \([\s\S]{0,400}\{\s*\w+\.text\s*\}/.test(cardTsx), "项目卡片：逐条渲染纯函数给的说明（原因 / 重试句 / 受阻原因）");
  ok(/\{\s*view\.footer\.synthesisNote\s*\?\s*\([\s\S]{0,300}\{\s*view\.footer\.synthesisNote\s*\}/.test(cardTsx), "项目卡片：渲染「综合汇总未生成」那句");
  ok(/buildAgentCardView\(\{\s*data,/.test(cardTsx), "项目卡片：显示由 buildAgentCardView 算");
  ok(!/可照常审阅|不影响/.test(cardSources) && !/reasonZh\}/.test(cardSources) && !/reasonZh\b[^;]*\+/.test(cardSources), "项目卡片：不写「可照常审阅」「不影响」，也不自己拼原因文字（卡片与纯函数源码）");
  ok(/\.\.\.projectAgentCardNotes\(v\)/.test(svc), "项目卡片接口：三项说明从已拿到的作业视图转出");
  // 多维审查（G7 复议为 B）：完成通知多一句，只在综合汇总未生成时；alerts.ts 只加这一句
  const alertsSrc = read("src/lib/tender-auto-analysis/alerts.ts");
  ok(/export async function notifyTenderRunSucceeded\(\s*runId: string,[\s\S]{0,120}opts\?: \{ synthesisNoteZh\?: string \},?\s*\)/.test(alertsSrc) && /const summary =\s*tenderSuccessSummary\([\s\S]{0,600}\) \+ \(opts\?\.synthesisNoteZh \?\? ""\);/.test(alertsSrc), "完成通知：正文末尾接上综合汇总未生成那一句（没有就不接）");
  const toolsSrc = read("src/lib/tender-workforce/tools.ts");
  ok(/synthesisNoteZh: synthesis\s*\?\s*undefined\s*:/.test(toolsSrc), "第 9 步只在综合汇总未生成时把那一句交给完成通知");
}

// ── FIX-20：卡片接口的三项说明（纯函数） ──
{
  const QUOTA_ZH = "AI 账户余额不足，请联系平台管理员充值";
  const QUOTA_NEXT = "充值后不必为此重新分析，下次分析会照常生成综合汇总。";
  const task = (title: string, retry?: { attempt: number; maxRetries: number; reasonZh: string; running: boolean }) => ({ stepKey: title, title, status: retry ? (retry.running ? "running" : "ready") : "completed", ...(retry ? { retry } : {}) });
  const tasks = ["校验输入", "解析投标文件", "Canonical V2 包级分析", "证据与合规覆盖", "风险分析", "澄清问题草稿", "Grounded 交付物物化"].map((t) => task(t));
  const retrying = projectAgentCardNotes({ tasks: [...tasks, task("Workforce 执行汇总", { attempt: 1, maxRetries: 1, reasonZh: QUOTA_ZH, running: false }), task("Canonical V2 状态终态化")] });
  ok(retrying.retrying?.stepIndex === 8 && retrying.retrying.sentenceZh === `第 8 步〈Workforce 执行汇总〉等待第 1 次重试（最多重试 1 次）。上一次没成功：${QUOTA_ZH}`, "重试：卡片在「AI 分析中」那一行写出第 8 步的重试句（待开始写「等待」）", retrying);
  const two = projectAgentCardNotes({ tasks: [task("校验输入"), task("解析投标文件"), task("Canonical V2 包级分析", { attempt: 1, maxRetries: 1, reasonZh: "工具执行失败", running: true }), task("证据与合规覆盖", { attempt: 1, maxRetries: 1, reasonZh: QUOTA_ZH, running: false })] });
  ok(two.retrying?.stepIndex === 3 && two.retrying.sentenceZh === "第 3 步〈Canonical V2 包级分析〉正在第 1 次重试（最多重试 1 次）。上一次没成功：工具执行失败", "两步同时在重试：卡片取计划顺序第一个（执行中写「正在」）", two.retrying);
  const blocked = projectAgentCardNotes({ tasks, stopReason: { stepIndex: 3, stepTitle: "Canonical V2 包级分析", reasonZh: QUOTA_ZH, sentenceZh: `卡在第 3 步〈Canonical V2 包级分析〉：${QUOTA_ZH}` } });
  ok(blocked.blockedReason === `卡在第 3 步〈Canonical V2 包级分析〉：${QUOTA_ZH}` && blocked.retrying === undefined, "受阻：卡片接口带停止原因整句", blocked);
  const sng = projectAgentCardNotes({ tasks, synthesisNotGenerated: { stepIndex: 8, stepTitle: "Workforce 执行汇总", reasonZh: QUOTA_ZH, nextStepZh: QUOTA_NEXT } });
  ok(sng.synthesisNotGenerated?.sentenceZh === `本次 AI 数字员工的综合汇总未生成：${QUOTA_ZH}。${QUOTA_NEXT}招标分析结果见下方。`, "综合汇总未生成：卡片说明整句（原因 + 下一步，只接「招标分析结果见下方。」）", sng);
  const sngGeneric = projectAgentCardNotes({ tasks, synthesisNotGenerated: { stepIndex: 8, stepTitle: "Workforce 执行汇总", reasonZh: "AI 没有返回可用的结果" } });
  ok(sngGeneric.synthesisNotGenerated?.sentenceZh === "本次 AI 数字员工的综合汇总未生成：AI 没有返回可用的结果。招标分析结果见下方。", "没有下一步时只写原因", sngGeneric);
  ok(!/解读|可照常审阅|不影响/.test(sng.synthesisNotGenerated?.sentenceZh ?? ""), "说明不用「解读」，不对分析结果是否完整下判断");
  ok(Object.keys(projectAgentCardNotes({ tasks })).length === 0, "都没有时三项都不出现");
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
