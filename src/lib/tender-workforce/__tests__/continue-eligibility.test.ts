/**
 * FIX-20b 招标一键分析失败后从失败的这一步继续 —— 可继续判定（纯函数 + 源码断言，不连库，进 CI 子集）
 *
 * openspec change tender-job-continue-from-failed，design D1 / D2 / D7；规格 tender/analysis-continue-from-failed。
 * 运行：npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts
 * 期望的文案在这里照规格逐字写一遍；改动前的代码上判定模块不存在，本测试即失败。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1200) : "");
  }
}

/** 规格里的十句（逐字） */
const SPEC_TEXT = {
  notLatest: "这次分析已不是最新的一次，请在最新那次上操作",
  notDeterministic: "这次分析不支持从中途继续，请重新分析",
  notStoppedOnFailure: "这次分析没有停在失败的步骤上",
  recordIncomplete: "这次的执行记录不完整，请重新分析",
  packageChanged: "投标文件包已变化，请重新分析",
  continuedTooOften: "这次分析已经继续过 2 次，请重新分析",
  attemptBudget: "这次分析的执行次数已接近上限，请重新分析",
  blockedByLegacy: "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。",
  startInProgress: "这个项目正有一次分析在启动，过几秒再试。",
  stateChanged: "状态已变化，请刷新后再试",
};

async function main() {
  const root = process.cwd();
  const read = (f: string) => readFileSync(path.join(root, f), "utf8");
  /** 只看代码（去掉注释） */
  const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

  let mod: typeof import("../continue-eligibility");
  try {
    mod = await import("../continue-eligibility");
  } catch (e) {
    ok(false, "判定模块 src/lib/tender-workforce/continue-eligibility.ts 存在（改动前没有）", e instanceof Error ? e.message : String(e));
    console.log(`\nFIX-20b 可继续判定：${pass} 通过，${fail} 失败`);
    process.exit(1);
  }
  const {
    evaluateTenderJobContinue,
    continuePrerequisitesHold,
    CONTINUE_REJECT_TEXT,
    CONTINUE_EXECUTION_FAILURE_CODES,
    CONTINUE_STOP_ERROR_CODES,
    TENDER_JOB_CONTINUE_MAX,
    TENDER_JOB_CONTINUED_AUDIT_ACTION,
  } = mod;
  const { SYNTHESIS_EXECUTION_FAILURE_CODES } = await import("@/lib/workforce-runtime/synthesis-degrade");
  const { STEP_ERROR_TOOL_FAILED } = await import("@/lib/workforce-runtime/constants");
  const { SINGLE_ENTRY_TEXT } = await import("../single-entry-rules");
  type Input = Parameters<typeof evaluateTenderJobContinue>[0];
  type Step = Input["steps"][number];

  const KEYS = [
    "t1_validate_input",
    "t2_parse_documents",
    "t3_analyze_package_v2",
    "t4_evidence_compliance",
    "t5_risk_analysis",
    "t6_clarification_draft",
    "t7_build_deliverables",
    "t8_synthesis",
    "t9_finalize_analysis",
  ];
  /** 第 3 步余额不足失败、第 4–9 步待开始（规格「第 3 步余额不足」） */
  function steps(patch: Record<string, Partial<Step>> = {}, failedAt = "t3_analyze_package_v2"): Step[] {
    const at = KEYS.indexOf(failedAt);
    return KEYS.map((k, i) => {
      const base: Step =
        i < at
          ? { id: `s${i + 1}`, stepKey: k, status: "completed", errorCode: null, attemptCount: 1 }
          : i === at
            ? { id: `s${i + 1}`, stepKey: k, status: "failed", errorCode: "model_quota_exhausted", attemptCount: 2 }
            : { id: `s${i + 1}`, stepKey: k, status: "pending", errorCode: null, attemptCount: 0 };
      return { ...base, ...(patch[k] ?? {}) };
    });
  }
  function input(over: Partial<Input> = {}): Input {
    return {
      isLatest: true,
      planSource: "SERVER_AUTHORED",
      job: { status: "needs_human", errorCode: "blocked_graph" },
      steps: steps(),
      analysisRun: { status: "AGENT_FAILED", errorCode: "model_quota_exhausted", sourceHashFingerprint: "fp1" },
      currentPackageFingerprint: "fp1",
      continuedCount: 0,
      maxToolCalls: 12,
      ...over,
    };
  }
  const reasonOf = (i: Input) => {
    const r = evaluateTenderJobContinue(i);
    return r.ok ? null : r.reason;
  };

  console.log("FIX-20b 可继续判定 — 纯函数");

  /* ── 文案与常量 ── */
  console.log("\n[十句原因与常量]");
  ok(JSON.stringify(CONTINUE_REJECT_TEXT) === JSON.stringify(SPEC_TEXT), "十句拒绝原因与规格逐字相同、顺序相同", CONTINUE_REJECT_TEXT);
  ok(
    CONTINUE_REJECT_TEXT.blockedByLegacy === SINGLE_ENTRY_TEXT.blockedByLegacy && CONTINUE_REJECT_TEXT.startInProgress === SINGLE_ENTRY_TEXT.startInProgress,
    "旧管线在跑、等锁超时两句与 FIX-18 一键分析被挡住时的两句是同一份文字（规格「三句的原文」）",
  );
  ok(
    JSON.stringify([...CONTINUE_EXECUTION_FAILURE_CODES].sort()) ===
      JSON.stringify(["model_quota_exhausted", "org_ai_budget_exhausted", "stale_running_exhausted", "step_attempts_exhausted", "synthesis_failed", "tool_failed"]),
    "执行失败码集合恰好是规格列的六种",
    CONTINUE_EXECUTION_FAILURE_CODES,
  );
  ok(
    SYNTHESIS_EXECUTION_FAILURE_CODES.every((c) => CONTINUE_EXECUTION_FAILURE_CODES.includes(c)) &&
      CONTINUE_EXECUTION_FAILURE_CODES.includes(STEP_ERROR_TOOL_FAILED) &&
      CONTINUE_EXECUTION_FAILURE_CODES.length === SYNTHESIS_EXECUTION_FAILURE_CODES.length + 1,
    "集合取自 FIX-20 的降级集合（synthesis-degrade.ts）加 constants.ts 的 tool_failed",
  );
  ok(JSON.stringify(CONTINUE_STOP_ERROR_CODES) === JSON.stringify(["blocked_graph", "verification_failed"]), "可继续的 Job 错误码：blocked_graph / verification_failed");
  ok(TENDER_JOB_CONTINUE_MAX === 2 && TENDER_JOB_CONTINUED_AUDIT_ACTION === "tender.workforce.continued", "最多继续 2 次；审计动作 tender.workforce.continued");
  ok(/failed:\s*"AGENT_FAILED"/.test(read("src/lib/tender-workforce/analysis-run-service.ts")) && /const ANALYSIS_RUN_FAILED = "AGENT_FAILED";/.test(read("src/lib/tender-workforce/continue-eligibility.ts")), "判定认的「AI 分析未完成」与 analysis-run-service 的 AGENT_FAILED 相同");

  /* ── 第一条要求：Job 停在关键步骤的执行失败上 ── */
  console.log("\n[可继续需要 Job 停在关键步骤的执行失败上]");
  const good = evaluateTenderJobContinue(input());
  ok(good.ok && good.failedSteps.length === 1 && good.failedSteps[0].stepKey === "t3_analyze_package_v2" && good.failedSteps[0].id === "s3", "第 3 步余额不足：可继续，失败步骤只有第 3 步", good);
  ok(evaluateTenderJobContinue(input({ job: { status: "needs_human", errorCode: "verification_failed" } })).ok, "验证器停下（verification_failed）也可继续");
  const synth = evaluateTenderJobContinue(input({ steps: steps({ t8_synthesis: { errorCode: "synthesis_failed" } }, "t8_synthesis") }));
  ok(synth.ok && synth.failedSteps[0].stepKey === "t8_synthesis", "旧 Job 停在第 8 步综合汇总（synthesis_failed）：可继续", synth);
  for (const c of ["tool_failed", "org_ai_budget_exhausted", "step_attempts_exhausted", "stale_running_exhausted"]) {
    ok(evaluateTenderJobContinue(input({ steps: steps({ t3_analyze_package_v2: { errorCode: c } }) })).ok, `失败步骤错误码 ${c}：可继续`);
  }
  ok(reasonOf(input({ job: { status: "failed", errorCode: "external_timeout" } })) === SPEC_TEXT.notStoppedOnFailure, "租约超时且重试耗尽被清扫为「失败」：不可继续");
  ok(reasonOf(input({ job: { status: "failed", errorCode: "model_failed" } })) === SPEC_TEXT.notStoppedOnFailure, "处理器重试耗尽的「失败」：不可继续");
  ok(reasonOf(input({ job: { status: "needs_human", errorCode: "USER_INACTIVE" } })) === SPEC_TEXT.notStoppedOnFailure, "身份失效停下的需要人工处理：不可继续（走既有身份恢复）");
  ok(reasonOf(input({ job: { status: "needs_human", errorCode: null } })) === SPEC_TEXT.notStoppedOnFailure, "超过最大工具调用次数停下（没有错误码）：不可继续");
  ok(reasonOf(input({ job: { status: "awaiting_approval", errorCode: null } })) === SPEC_TEXT.notStoppedOnFailure, "等待审批：不可继续");
  ok(reasonOf(input({ steps: steps({ t3_analyze_package_v2: { errorCode: "HANDOFF_UPSTREAM_MISSING" } }) })) === SPEC_TEXT.recordIncomplete, "契约损坏（上游交接数据缺失）：这次的执行记录不完整");
  for (const c of ["workforce_task_invalid", "handoff_build_failed", "no_tool", "permission_denied", "module_disabled", "org_forbidden", null]) {
    ok(reasonOf(input({ steps: steps({ t3_analyze_package_v2: { errorCode: c } }) })) === SPEC_TEXT.recordIncomplete, `失败步骤错误码 ${c ?? "（空）"}：这次的执行记录不完整`);
  }
  ok(
    reasonOf(input({ steps: steps({ t5_risk_analysis: { status: "failed", errorCode: "HANDOFF_VERSION_UNSUPPORTED", attemptCount: 1 } }) })) === SPEC_TEXT.recordIncomplete,
    "两个失败步骤里有一个是契约码：不可继续（每个失败步骤都要是执行失败）",
  );
  const noFailed = steps({ t3_analyze_package_v2: { status: "completed", errorCode: null, attemptCount: 1 } });
  ok(reasonOf(input({ steps: noFailed })) === SPEC_TEXT.notStoppedOnFailure, "没有失败步骤：这次分析没有停在失败的步骤上");
  ok(reasonOf(input({ steps: steps({ t2_parse_documents: { status: "running" } }) })) === SPEC_TEXT.notStoppedOnFailure, "有执行中的步骤：不可继续");
  ok(reasonOf(input({ steps: steps({ t4_evidence_compliance: { status: "awaiting_approval" } }) })) === SPEC_TEXT.notStoppedOnFailure, "有等待审批的步骤：不可继续");
  ok(reasonOf(input({ isLatest: false })) === SPEC_TEXT.notLatest, "不是最新的 Job：这次分析已不是最新的一次");
  ok(reasonOf(input({ planSource: "LLM_PLANNER" })) === SPEC_TEXT.notDeterministic, "模型规划的兼容路径：这次分析不支持从中途继续");
  ok(reasonOf(input({ planSource: undefined })) === SPEC_TEXT.notDeterministic, "没有计划来源：这次分析不支持从中途继续");

  /* ── 第二条要求：分析记录、文件包与次数 ── */
  console.log("\n[可继续需要分析记录、文件包与次数都合格]");
  ok(reasonOf(input({ analysisRun: null })) === SPEC_TEXT.notStoppedOnFailure, "找不到分析记录：不可继续");
  ok(reasonOf(input({ analysisRun: { status: "AGENT_ANALYZING", errorCode: null, sourceHashFingerprint: "fp1" } })) === SPEC_TEXT.notStoppedOnFailure, "分析记录还在「分析中」：不可继续");
  ok(reasonOf(input({ analysisRun: { status: "REVIEW_REQUIRED", errorCode: null, sourceHashFingerprint: "fp1" } })) === SPEC_TEXT.notStoppedOnFailure, "分析记录已待审阅：不可继续");
  ok(reasonOf(input({ analysisRun: { status: "AGENT_FAILED", errorCode: "cancelled", sourceHashFingerprint: "fp1" } })) === SPEC_TEXT.notStoppedOnFailure, "用户取消的：不可继续");
  ok(
    evaluateTenderJobContinue(input({ analysisRun: { status: "AGENT_ANALYZING", errorCode: null, sourceHashFingerprint: "fp1" }, assumeRunStoppedNotCancelled: true })).ok,
    "收尾时（记录即将收尾为未完成）第 5 条按成立代入：可继续",
  );
  ok(reasonOf(input({ analysisRun: null, assumeRunStoppedNotCancelled: true })) === SPEC_TEXT.notStoppedOnFailure, "收尾时找不到分析记录：仍不可继续");
  ok(reasonOf(input({ currentPackageFingerprint: "fp2" })) === SPEC_TEXT.packageChanged, "停下之后新上传了一份补遗（指纹变了）：投标文件包已变化");
  ok(reasonOf(input({ currentPackageFingerprint: null })) === SPEC_TEXT.packageChanged, "缺内容指纹、算不出指纹：投标文件包已变化");
  ok(reasonOf(input({ analysisRun: { status: "AGENT_FAILED", errorCode: "tool_failed", sourceHashFingerprint: null } })) === SPEC_TEXT.packageChanged, "分析记录没记指纹：投标文件包已变化");
  ok(evaluateTenderJobContinue(input({ continuedCount: 1 })).ok, "已继续 1 次：可继续");
  ok(reasonOf(input({ continuedCount: 2 })) === SPEC_TEXT.continuedTooOften, "已继续 2 次：这次分析已经继续过 2 次");
  ok(reasonOf(input({ continuedCount: 3 })) === SPEC_TEXT.continuedTooOften, "已继续 3 次（不该出现）：同样拒绝");

  // 执行次数边界：第 1、2 步各 1 次 = 2；第 3 步清零；未完成 7 步（3–9）→ 2 + 7 = 9
  const base9 = input();
  ok(evaluateTenderJobContinue({ ...base9, maxToolCalls: 10 }).ok, "清零后已用 2 + 未完成 7 = 9，上限 10（比上限少 1）：可继续");
  ok(reasonOf({ ...base9, maxToolCalls: 9 }) === SPEC_TEXT.attemptBudget, "同上，上限 9（恰好等于上限）：这次分析的执行次数已接近上限");
  ok(reasonOf({ ...base9, maxToolCalls: 8 }) === SPEC_TEXT.attemptBudget, "同上，上限 8（超出 1）：不可继续");
  ok(evaluateTenderJobContinue({ ...base9, steps: steps({ t3_analyze_package_v2: { attemptCount: 99 } }), maxToolCalls: 10 }).ok, "失败步骤自己的尝试次数不计（清零后才算）");
  const skippedSynth = steps({ t3_analyze_package_v2: { status: "completed", errorCode: null, attemptCount: 1 }, t4_evidence_compliance: { status: "completed", attemptCount: 1 }, t5_risk_analysis: { status: "failed", errorCode: "tool_failed", attemptCount: 2 }, t8_synthesis: { status: "skipped", attemptCount: 2 } });
  // 已用：t1 1 + t2 1 + t3 1 + t4 1 + t8 2 = 6；未完成：t5 t6 t7 t9 = 4（skipped 不算未完成）→ 10
  ok(evaluateTenderJobContinue(input({ steps: skippedSynth, maxToolCalls: 11 })).ok && reasonOf(input({ steps: skippedSynth, maxToolCalls: 10 })) === SPEC_TEXT.attemptBudget, "已跳过的步骤算已完成、它的次数照算：6 + 4 = 10，上限 11 可、10 不可");

  /* ── 拒绝原因只取第一条 ── */
  console.log("\n[拒绝原因只取第一条]");
  ok(reasonOf(input({ isLatest: false, currentPackageFingerprint: "fp2" })) === SPEC_TEXT.notLatest, "既不是最新的一次、文件包也已变化：原因为「这次分析已不是最新的一次」");
  ok(reasonOf(input({ planSource: "LLM_PLANNER", job: { status: "failed", errorCode: "model_failed" } })) === SPEC_TEXT.notDeterministic, "不是确定性计划又是失败状态：先报「不支持从中途继续」");
  ok(reasonOf(input({ steps: steps({ t3_analyze_package_v2: { errorCode: "HANDOFF_UPSTREAM_MISSING" }, t2_parse_documents: { status: "running" } }) })) === SPEC_TEXT.recordIncomplete, "契约码（第 3 条）先于执行中的步骤（第 4 条）");
  ok(reasonOf(input({ currentPackageFingerprint: "fp2", continuedCount: 2, maxToolCalls: 1 })) === SPEC_TEXT.packageChanged, "文件包变了、次数满了、执行次数不够：先报文件包");
  ok(reasonOf(input({ continuedCount: 2, maxToolCalls: 1 })) === SPEC_TEXT.continuedTooOften, "次数满了、执行次数不够：先报继续过 2 次");

  /* ── 要不要重算指纹 ── */
  console.log("\n[重算指纹的前提]");
  ok(continuePrerequisitesHold(input()), "第 1、2、5 条成立时才重算文件包指纹");
  ok(!continuePrerequisitesHold(input({ isLatest: false })) && !continuePrerequisitesHold(input({ planSource: "LLM_PLANNER" })) && !continuePrerequisitesHold(input({ job: { status: "completed", errorCode: null } })) && !continuePrerequisitesHold(input({ analysisRun: null })), "不是最新 / 不是确定性计划 / 不在需要人工处理 / 没有分析记录：不读文件包");
  ok(continuePrerequisitesHold(input({ analysisRun: { status: "AGENT_ANALYZING", errorCode: null, sourceHashFingerprint: "x" }, assumeRunStoppedNotCancelled: true })), "收尾时按成立代入，同样重算");
  // 前提不成立时传 null 指纹，结论仍是更早的那一句（不会被误报成文件包变了）
  ok(reasonOf(input({ isLatest: false, currentPackageFingerprint: null })) === SPEC_TEXT.notLatest && reasonOf(input({ job: { status: "failed", errorCode: "x" }, currentPackageFingerprint: null })) === SPEC_TEXT.notStoppedOnFailure, "前提不成立、没有重算指纹时，原因仍是更早命中的那句");

  /* ── 源码断言 ── */
  console.log("\n[源码断言]");
  const elig = code("src/lib/tender-workforce/continue-eligibility.ts");
  ok(!/@\/lib\/db/.test(elig) && !/from "\.\/analysis-run-service"/.test(elig) && !/process\.env/.test(elig), "判定文件不连库、不引连库的模块、不读环境变量");
  ok(!/errorMessage/.test(elig), "判定不读错误原文");
  const svc = code("src/lib/tender-workforce/trigger-service.ts");
  ok(!/\.agentRun\s*\.\s*(update|updateMany|upsert)\s*\(/.test(svc) && !/\.agentRunStep\s*\.\s*(update|updateMany|upsert|create)\s*\(/.test(svc), "trigger-service.ts 不直接写 Job 与步骤（运行时基线之外不新增写入方）");
  const fnAt = svc.indexOf("export async function continueTenderWorkforceAnalysis");
  ok(fnAt > -1, "trigger-service.ts 有继续动作 continueTenderWorkforceAnalysis");
  const fn = fnAt > -1 ? svc.slice(fnAt, svc.indexOf("\nexport ", fnAt + 10) > -1 ? svc.indexOf("\nexport ", fnAt + 10) : undefined) : "";
  const iCan = fn.indexOf("canUserStartFromCard(");
  const iLock = fn.indexOf("runWithTenderStartLock(");
  const iLegacy1 = fn.indexOf("hasLegacyRunInFlight(tx");
  const iHook = fn.indexOf("runTenderStartBeforeSupersedeHookForTests()");
  const iStop = fn.indexOf("supersedeLegacyRetryPending(tx");
  const iLegacy2 = fn.indexOf("hasLegacyRunInFlight(tx", iStop);
  const iReset = fn.indexOf("continueFailedWorkforceStepsInTx(tx");
  ok(iCan > -1 && iLock > iCan, "继续：拿锁之前先判能不能用卡片发起（过不了 403、不碰记录）", { iCan, iLock });
  ok(iLock > -1 && iLegacy1 > iLock && iHook > iLegacy1 && iStop > iHook && iLegacy2 > iStop && iReset > iLegacy2, "继续：经 FIX-18 的锁；锁内先查旧管线、再测试注入口与停掉失败待重试、再无条件查一次，最后才重置（开工复核 B）", { iLock, iLegacy1, iHook, iStop, iLegacy2, iReset });
  ok(!/db\.\$transaction/.test(fn) && !/pg_advisory/.test(fn), "继续不自己开事务拿锁（锁都经 single-entry.ts，带 lock_timeout）");
  const resume = code("src/lib/workforce-runtime/resume.ts");
  ok(/export async function continueFailedWorkforceStepsInTx\(\s*tx: Prisma\.TransactionClient/.test(resume), "resume.ts 新增在调用方事务里执行的 continueFailedWorkforceStepsInTx");
  ok(!/tender/i.test(resume.slice(resume.indexOf("export async function continueFailedWorkforceStepsInTx"))), "resume.ts 的新函数不认识招投标（分析记录与审计经域回调）");
  const ars = code("src/lib/tender-workforce/analysis-run-service.ts");
  ok(
    /getTenderPackageDocuments\(projectId, \{ failOnMissingHash: true, noHashBackfill: true \}\)/.test(ars) &&
      /if \(!hash && row\.blobUrl && !opts\?\.noHashBackfill\)/.test(code("src/lib/tender-auto-analysis/package.ts")) &&
      !/getTenderPackageDocuments/.test(svc) &&
      /computeCurrentWorkforcePackageFingerprint\(input\.projectId\)/.test(svc),
    "重算文件包指纹只读：不读存储、不回写指纹（卡片读接口与收尾都会判）；卡片读接口所在的 trigger-service 不直接调 getTenderPackageDocuments",
  );
  const route = code("src/app/api/projects/[id]/tender-analysis/agent/route.ts");
  ok(/action === "continue"/.test(route) && /continueTenderWorkforceAnalysis\(/.test(route), "接口：POST 新 action continue");

  console.log(`\nFIX-20b 可继续判定：${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
