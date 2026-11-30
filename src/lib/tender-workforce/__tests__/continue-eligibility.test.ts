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

/** 规格里的十一句（逐字） */
const SPEC_TEXT = {
  notLatest: "这次分析已不是最新的一次，请在最新那次上操作",
  notDeterministic: "这次分析不支持从中途继续，请重新分析",
  alreadyContinued: "这次分析已经有人继续了，进度见上面。",
  notStoppedOnFailure: "这次分析没有停在失败的步骤上",
  recordIncomplete: "这次的执行记录不完整，请重新分析",
  packageChanged: "投标文件包已变化，请重新分析",
  continuedTooOften: "这次分析已经继续过 2 次，请重新分析",
  attemptBudget: "这次分析的执行次数已接近上限，请重新分析",
  blockedByLegacy: "这个项目已经有一次招标文件分析在进行，进度见本页顶部「招标文件分析」一栏；那一次分析结束后再点。",
  startInProgress: "这个项目正有一次分析在启动，过几秒再试。",
  stateChanged: "这次分析的状态刚刚有变化，请按卡片上的最新状态操作。",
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
    workforcePackageUnchanged,
  } = mod;
  const { computePackageFingerprintFromPairs } = await import("@/lib/tender-auto-analysis/hash");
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
      analysisRun: { status: "AGENT_FAILED", errorCode: "model_quota_exhausted" },
      packageUnchanged: true,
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
  console.log("\n[十一句原因与常量]");
  ok(JSON.stringify(CONTINUE_REJECT_TEXT) === JSON.stringify(SPEC_TEXT), "十一句拒绝原因与规格逐字相同、顺序相同", CONTINUE_REJECT_TEXT);
  ok(!/刷新/.test(CONTINUE_REJECT_TEXT.stateChanged), "「状态有变化」那句不再叫人刷新再试（第一轮修订 A4）");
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
  // B9：只看代码（不读注释原文），允许 as const
  ok(/failed:\s*"AGENT_FAILED"/.test(code("src/lib/tender-workforce/analysis-run-service.ts")) && /const ANALYSIS_RUN_FAILED\s*=\s*"AGENT_FAILED"(?:\s+as\s+const)?\s*;/.test(code("src/lib/tender-workforce/continue-eligibility.ts")), "判定认的「AI 分析未完成」与 analysis-run-service 的 AGENT_FAILED 相同");

  /* ── 第一条要求：Job 停在执行失败的步骤上 ── */
  console.log("\n[可继续需要 Job 停在执行失败的步骤上]");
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
  // B5（E03）：错误码可继续、但状态不是需要人工处理
  ok(reasonOf(input({ job: { status: "failed", errorCode: "blocked_graph" } })) === SPEC_TEXT.notStoppedOnFailure && reasonOf(input({ job: { status: "cancelled", errorCode: "verification_failed" } })) === SPEC_TEXT.notStoppedOnFailure, "错误码可继续、但状态是「失败」或「已取消」：不可继续");
  ok(reasonOf(input({ job: { status: "needs_human", errorCode: "USER_INACTIVE" } })) === SPEC_TEXT.notStoppedOnFailure, "身份失效停下的需要人工处理：不可继续（走既有身份恢复）");
  ok(reasonOf(input({ job: { status: "needs_human", errorCode: null } })) === SPEC_TEXT.notStoppedOnFailure, "超过最大工具调用次数停下（没有错误码）：不可继续");
  ok(reasonOf(input({ job: { status: "awaiting_approval", errorCode: null } })) === SPEC_TEXT.notStoppedOnFailure, "等待审批：不可继续");
  // A4：已经被人继续（排队 / 执行中、继续过）
  ok(reasonOf(input({ job: { status: "queued", errorCode: null }, continuedCount: 1 })) === SPEC_TEXT.alreadyContinued && reasonOf(input({ job: { status: "executing", errorCode: null }, continuedCount: 2 })) === SPEC_TEXT.alreadyContinued, "已经有人继续了（排队 / 执行中、继续过）：这次分析已经有人继续了，进度见上面");
  ok(reasonOf(input({ job: { status: "queued", errorCode: null }, continuedCount: 0 })) === SPEC_TEXT.notStoppedOnFailure, "排队中、从没继续过（直接调接口）：仍是「没有停在失败的步骤上」");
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
  ok(reasonOf(input({ analysisRun: { status: "AGENT_ANALYZING", errorCode: null } })) === SPEC_TEXT.notStoppedOnFailure, "分析记录还在「分析中」：不可继续");
  ok(reasonOf(input({ analysisRun: { status: "REVIEW_REQUIRED", errorCode: null } })) === SPEC_TEXT.notStoppedOnFailure, "分析记录已待审阅：不可继续");
  ok(reasonOf(input({ analysisRun: { status: "AGENT_FAILED", errorCode: "cancelled" } })) === SPEC_TEXT.notStoppedOnFailure, "用户取消的：不可继续");
  ok(evaluateTenderJobContinue(input({ analysisRun: { status: "AGENT_ANALYZING", errorCode: null }, assumeRunStoppedNotCancelled: true })).ok, "收尾时（记录即将收尾为未完成）第 5 条按成立代入：可继续");
  ok(reasonOf(input({ analysisRun: null, assumeRunStoppedNotCancelled: true })) === SPEC_TEXT.notStoppedOnFailure, "收尾时找不到分析记录：仍不可继续");
  ok(reasonOf(input({ packageUnchanged: false })) === SPEC_TEXT.packageChanged, "文件包变了：投标文件包已变化");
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
  // B5（E25）：partially_executed 也算已完成
  ok(evaluateTenderJobContinue({ ...base9, steps: steps({ t4_evidence_compliance: { status: "partially_executed", attemptCount: 1 } }), maxToolCalls: 10 }).ok && reasonOf({ ...base9, steps: steps({ t4_evidence_compliance: { status: "partially_executed", attemptCount: 1 } }), maxToolCalls: 9 }) === SPEC_TEXT.attemptBudget, "部分执行的步骤算已完成：3 + 6 = 9，上限 10 可、9 不可");

  /* ── 拒绝原因按条目顺序取第一条 ── */
  console.log("\n[拒绝原因按条目顺序取第一条]");
  ok(reasonOf(input({ isLatest: false, packageUnchanged: false })) === SPEC_TEXT.notLatest, "既不是最新的一次、文件包也已变化：原因为「这次分析已不是最新的一次」");
  // B5（E30）：第 1 条两半的顺序
  ok(reasonOf(input({ isLatest: false, planSource: "LLM_PLANNER" })) === SPEC_TEXT.notLatest, "不是最新又不是确定性计划：先报不是最新");
  ok(reasonOf(input({ planSource: "LLM_PLANNER", job: { status: "failed", errorCode: "model_failed" } })) === SPEC_TEXT.notDeterministic, "不是确定性计划又是失败状态：先报「不支持从中途继续」");
  ok(reasonOf(input({ steps: steps({ t3_analyze_package_v2: { errorCode: "HANDOFF_UPSTREAM_MISSING" }, t2_parse_documents: { status: "running" } }) })) === SPEC_TEXT.recordIncomplete, "契约码（第 3 条）先于执行中的步骤（第 4 条）");
  ok(reasonOf(input({ steps: steps({ t3_analyze_package_v2: { errorCode: "HANDOFF_UPSTREAM_MISSING" } }), analysisRun: null })) === SPEC_TEXT.recordIncomplete, "契约码（第 3 条）先于分析记录不符（第 5 条）");
  ok(reasonOf(input({ packageUnchanged: false, continuedCount: 2, maxToolCalls: 1 })) === SPEC_TEXT.packageChanged, "文件包变了、次数满了、执行次数不够：先报文件包");
  ok(reasonOf(input({ continuedCount: 2, maxToolCalls: 1 })) === SPEC_TEXT.continuedTooOften, "次数满了、执行次数不够：先报继续过 2 次");

  /* ── 要不要读文件包 ── */
  console.log("\n[读文件包的前提]");
  ok(continuePrerequisitesHold(input()), "第 1、2、5 条成立时才读文件包判第 6 条");
  ok(!continuePrerequisitesHold(input({ isLatest: false })) && !continuePrerequisitesHold(input({ planSource: "LLM_PLANNER" })) && !continuePrerequisitesHold(input({ job: { status: "completed", errorCode: null } })) && !continuePrerequisitesHold(input({ analysisRun: null })), "不是最新 / 不是确定性计划 / 不在需要人工处理 / 没有分析记录：不读文件包");
  ok(continuePrerequisitesHold(input({ analysisRun: { status: "AGENT_ANALYZING", errorCode: null }, assumeRunStoppedNotCancelled: true })), "收尾时按成立代入，同样读");
  ok(reasonOf(input({ isLatest: false, packageUnchanged: false })) === SPEC_TEXT.notLatest && reasonOf(input({ job: { status: "failed", errorCode: "x" }, packageUnchanged: false })) === SPEC_TEXT.notStoppedOnFailure, "前提不成立、没有读文件包时，原因仍是更早命中的那句");

  /* ── 第 6 条：对照分析记录里记下的文件集合（第一轮修订 A1） ── */
  console.log("\n[文件包没变：对照记下的文件集合]");
  const t0 = new Date("2026-11-22T10:00:00Z");
  const before = new Date(t0.getTime() - 60_000);
  const after = new Date(t0.getTime() + 60_000);
  const recorded = [{ documentId: "d1", contentHash: "HASH1" }, { documentId: "d2", contentHash: "hash2" }];
  const fp = computePackageFingerprintFromPairs(recorded);
  const doc = (id: string, contentHash: string | null, extra: Partial<{ fileType: string; createdAt: Date; source: string | null; blobUrl: string | null; url: string | null }> = {}) => ({
    id, contentHash, fileType: "pdf", createdAt: before, source: "upload", blobUrl: `/api/files/projects/p/${id}.pdf`, url: `/api/files/projects/p/${id}.pdf`, ...extra,
  });
  const pkg = (projectDocuments: ReturnType<typeof doc>[], over: Partial<{ recordFingerprint: string | null; recorded: typeof recorded }> = {}) =>
    workforcePackageUnchanged({ recordFingerprint: fp, recordCreatedAt: t0, recorded, projectDocuments, ...over });
  ok(pkg([doc("d1", "hash1"), doc("d2", "hash2")]), "记下的两份都在、内容指纹没变（大小写、首尾空白不算变）：没变");
  ok(pkg([doc("d1", "hash1"), doc("d2", "hash2"), doc("old-failed", "h9", { createdAt: before })]), "分析开始前就在、当时没被选进来的文件（比如那时解析失败或超过 80 页）：不算新文件");
  ok(!pkg([doc("d1", "hash1")], { recorded: [recorded[0]] }), "一份文件被删了（记录文件那一行随之级联删掉）：拿剩下的重算指纹对不上发起时的指纹 → 变了");
  ok(!pkg([doc("d1", "hash1"), doc("d2", "hash2-new")]), "一份文件的内容被替换（内容指纹变了）：变了");
  ok(!pkg([doc("d1", "hash1"), doc("d2", null)]), "一份文件现在没有内容指纹：变了");
  ok(!pkg([doc("d1", "hash1"), doc("d2", "hash2"), doc("d3", "hash3", { createdAt: after })]), "分析开始后新传了一份招标文件：变了");
  ok(pkg([doc("d1", "hash1"), doc("d2", "hash2"), doc("g1", "hash-g", { createdAt: after, source: "generated", blobUrl: "/generated/x.pdf", url: "/generated/x.pdf" })]), "分析开始后系统生成了一份文件（不属于招标文件包）：不算");
  ok(pkg([doc("d1", "hash1"), doc("d2", "hash2"), doc("img", "hash-i", { createdAt: after, fileType: "png" })]), "分析开始后传了一份不可分析的文件类型：不算");
  ok(!pkg([doc("d1", "hash1"), doc("d2", "hash2"), doc("big", null, { createdAt: after })]), "分析开始后新传的文件即使还没指纹、将来会超过 80 页或解析失败：也算新文件（不看页数与解析状态）");
  // B5（E17）：记录没记指纹、记录里没有文件
  ok(!pkg([doc("d1", "hash1"), doc("d2", "hash2")], { recordFingerprint: null }) && !pkg([], { recorded: [] }), "分析记录没记指纹、或记录里一份文件都没有：变了");

  /* ── 源码断言 ── */
  console.log("\n[源码断言]");
  const elig = code("src/lib/tender-workforce/continue-eligibility.ts");
  ok(!/@\/lib\/db/.test(elig) && !/from "\.\/analysis-run-service"/.test(elig) && !/process\.env/.test(elig), "判定文件不连库、不引连库的模块、不读环境变量");
  ok(!/errorMessage/.test(elig), "判定不读错误原文");
  const svc = code("src/lib/tender-workforce/trigger-service.ts");
  ok(!/\.agentRun\s*\.\s*(update|updateMany|upsert)\s*\(/.test(svc) && !/\.agentRunStep\s*\.\s*(update|updateMany|upsert|create)\s*\(/.test(svc), "trigger-service.ts 不直接写 Job 与步骤（运行时基线之外不新增写入方）");
  const pkgFn = svc.slice(svc.indexOf("async function readWorkforcePackageUnchanged"), svc.indexOf("export async function readTenderJobContinueEligibility"));
  ok(
    pkgFn.length > 50 && !/getTenderPackageDocuments|readBlobBuffer|\.update\(|\.updateMany\(/.test(pkgFn) && /documents: \{ select: \{ documentId: true, contentHash: true \} \}/.test(pkgFn) && /workforcePackageUnchanged\(/.test(pkgFn) && !/getTenderPackageDocuments/.test(svc),
    "第 6 条只读：对照分析记录里记下的文件（TenderAnalysisRunDocument），不走选包规则、不读存储、不回写指纹",
  );
  ok(!/noHashBackfill/.test(read("src/lib/tender-auto-analysis/package.ts")), "package.ts 回到改动前（没有 noHashBackfill）");
  const fnAt = svc.indexOf("export async function continueTenderWorkforceAnalysis");
  ok(fnAt > -1, "trigger-service.ts 有继续动作 continueTenderWorkforceAnalysis");
  const fnEnd = svc.indexOf("\nexport ", fnAt + 10);
  const fn = fnAt > -1 ? svc.slice(fnAt, fnEnd > -1 ? fnEnd : undefined) : "";
  const flat = fn.replace(/\s+/g, " ");
  const iMember = fn.indexOf("isActiveOrgMember(");
  const iCan = fn.indexOf("canUserStartFromCard(");
  const iLock = fn.indexOf("runWithTenderStartLock(");
  ok(iMember > -1 && iCan > -1 && iLock > iMember && iLock > iCan, "继续：拿锁之前先判是组织有效成员（A2）、能用卡片发起（过不了 403、不碰记录）", { iMember, iCan, iLock });
  // B9（W01）：锁内顺序按语句逐字连着断言（不能只留文字不执行）
  ok(
    /async \(tx\): Promise<true> => \{ if \(await hasLegacyRunInFlight\(tx, input\.orgId, input\.projectId\)\) \{ throw new TenderContinueRejected\("ACTIVE_JOB_EXISTS", CONTINUE_REJECT_TEXT\.blockedByLegacy\); \}/.test(flat) &&
      /await runTenderStartBeforeSupersedeHookForTests\(\); await supersedeLegacyRetryPending\(tx, input\.orgId, input\.projectId\); if \(await hasLegacyRunInFlight\(tx, input\.orgId, input\.projectId\)\) \{ throw new TenderContinueRejected\("ACTIVE_JOB_EXISTS", CONTINUE_REJECT_TEXT\.blockedByLegacy\); \}/.test(flat) &&
      flat.indexOf("await supersedeLegacyRetryPending(tx") < flat.indexOf("await continueFailedWorkforceStepsInTx(tx"),
    "继续：经 FIX-18 的锁；锁内第一句查旧管线，然后注入口、停掉失败待重试、无条件再查——三句连着、都真的执行，最后才重置（开工复核 B）",
  );
  ok(!/db\.\$transaction/.test(fn) && !/pg_advisory/.test(fn), "继续不自己开事务拿锁（锁都经 single-entry.ts，带 lock_timeout）");
  const resume = code("src/lib/workforce-runtime/resume.ts");
  const contAt = resume.indexOf("export async function continueFailedWorkforceStepsInTx");
  const cont = resume.slice(contAt);
  ok(/export async function continueFailedWorkforceStepsInTx\(\s*tx: Prisma\.TransactionClient/.test(resume), "resume.ts 新增在调用方事务里执行的 continueFailedWorkforceStepsInTx");
  ok(!/tender/i.test(cont), "resume.ts 的新函数不认识招投标（分析记录与审计经域回调）");
  // A8：payload 里调用方给的字段先展开、固定字段在后；错误码限定在运行时允许的集合里
  const payloadBlock = cont.slice(cont.indexOf("payload: {"), cont.indexOf("visibleToUser: true"));
  ok(/^payload: \{\s*\.\.\.\(input\.eventPayload \?\? \{\}\),\s*trigger: input\.trigger,\s*stepKeys,\s*principalUserId,\s*humanActorUserId: input\.humanActorUserId,\s*\},\s*$/.test(payloadBlock), "恢复事件：调用方的字段先展开，trigger / stepKeys / principalUserId / humanActorUserId 写在后面不会被覆盖（A8）", payloadBlock);
  ok(/CONTINUE_ALLOWED_FROM_ERROR_CODES: readonly string\[\] = \["blocked_graph", "verification_failed"\]/.test(resume) && /input\.fromErrorCodes\.filter\(\(c\) => CONTINUE_ALLOWED_FROM_ERROR_CODES\.includes\(c\)\)/.test(cont) && /errorCode: \{ in: fromErrorCodes \}/.test(cont), "运行时一侧把可继续的错误码限定在 blocked_graph / verification_failed（A8）");
  // A8：全仓只有 trigger-service.ts 调用它
  const { execSync } = await import("node:child_process");
  const refs = execSync("git grep -l continueFailedWorkforceStepsInTx -- src", { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean).filter((f) => !/__tests__\//.test(f));
  ok(JSON.stringify(refs.sort()) === JSON.stringify(["src/lib/tender-workforce/trigger-service.ts", "src/lib/workforce-runtime/resume.ts"]), "全仓只有 trigger-service.ts 引用 continueFailedWorkforceStepsInTx（A8：调用方须持有业务域发起锁）", refs);
  const route = code("src/app/api/projects/[id]/tender-analysis/agent/route.ts");
  ok(/action === "continue"/.test(route) && /continueTenderWorkforceAnalysis\(/.test(route), "接口：POST 新 action continue");
  ok((route.match(/const jobId = readJobId\(body\.jobId\);/g) ?? []).length === 2 && /typeof raw === "string" \? raw\.trim\(\) : null/.test(route), "接口：continue 与 cancel 的 jobId 都先判是不是字符串（A9）");

  console.log(`\nFIX-20b 可继续判定：${pass} 通过，${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
