/**
 * Phase B — 入队结果规范化（消除 HTTP 200 + ok:false 静默失败）
 * 运行：npx tsx src/lib/tender-auto-analysis/__tests__/enqueue-outcome.test.ts
 */

import {
  ENQUEUE_OUTCOME_CODES,
  mapReasonToOutcome,
  normalizeEnqueueResult,
  normalizeReanalyzeResult,
} from "../enqueue-outcome";
import type {
  EnqueuePackageResult,
  ReanalyzePackageResult,
} from "../enqueue-package";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
}

console.log("tender-auto-analysis enqueue-outcome");

// —— enqueue 成功语义 ——
{
  const r = normalizeEnqueueResult({
    enqueued: true,
    runId: "run_1",
    status: "PENDING",
    reason: "tender_domain",
    documentCount: 3,
    packageFingerprint: "fp",
  } as EnqueuePackageResult);
  ok(r.ok && r.httpStatus === 200 && r.code === "ENQUEUED", "enqueued=true → ENQUEUED/200/ok");
  ok(r.runId === "run_1" && r.documentCount === 3, "成功保留 runId/documentCount");
}

{
  const r = normalizeEnqueueResult({
    enqueued: false,
    runId: "run_existing",
    status: "ANALYZING",
    reason: "idempotent_reuse",
  } as EnqueuePackageResult);
  ok(
    r.ok && r.httpStatus === 200 && r.code === "IDEMPOTENT_REUSE",
    "idempotent_reuse → ok:true/200（复用非失败）",
  );
  ok(r.runId === "run_existing", "复用保留既有 runId");
}

// —— enqueue 各失败原因：均非 200 且 ok:false ——
const failCases: Array<{ reason: string; code: string; status: number }> = [
  { reason: "project_not_found", code: "PROJECT_NOT_FOUND", status: 404 },
  { reason: "missing_org", code: "MISSING_ORG", status: 422 },
  { reason: "gate_closed", code: "NOT_TENDER_PROJECT", status: 409 },
  { reason: "missing_content_hash", code: "MISSING_CONTENT_HASH", status: 409 },
  { reason: "no_package_documents", code: "NO_PACKAGE_DOCUMENTS", status: 422 },
  { reason: "PACKAGE_TOO_LARGE", code: "PACKAGE_TOO_LARGE", status: 413 },
];
for (const c of failCases) {
  const r = normalizeEnqueueResult({
    enqueued: false,
    reason: c.reason,
  } as EnqueuePackageResult);
  ok(
    r.ok === false && r.code === c.code && r.httpStatus === c.status,
    `enqueue 失败 ${c.reason} → ${c.code}/${c.status}/ok:false`,
  );
  ok(r.httpStatus !== 200, `enqueue 失败 ${c.reason} 绝不返回 200（无静默失败）`);
  ok(typeof r.message === "string" && r.message.length > 0, `${c.reason} 带人类可读 message`);
}

// gate_closed 附带 suggestion
{
  const r = normalizeEnqueueResult({
    enqueued: false,
    reason: "gate_closed",
    suggestion: "mark_as_tender",
  } as EnqueuePackageResult);
  ok(r.suggestion === "mark_as_tender", "gate_closed 带 mark_as_tender 建议");
}

// 未知 reason → UNKNOWN/400
{
  const r = normalizeEnqueueResult({
    enqueued: false,
    reason: "something_new",
  } as EnqueuePackageResult);
  ok(r.ok === false && r.code === "UNKNOWN" && r.httpStatus === 400, "未知 reason → UNKNOWN/400");
}

// auto_disabled（flag OFF 的后台触发）→ benign no-op：ok:true/200/AUTO_DISABLED
{
  const r = normalizeEnqueueResult({
    enqueued: false,
    reason: "auto_disabled",
  } as EnqueuePackageResult);
  ok(
    r.ok === true && r.code === "AUTO_DISABLED" && r.httpStatus === 200,
    "auto_disabled → AUTO_DISABLED/200/ok:true（非失败）",
  );
}

// Phase D not-ready reasons 经 enqueue 结果规范化（后台 auto 用）
{
  const r = normalizeEnqueueResult({
    enqueued: false,
    reason: "document_processing",
    documentCount: 5,
  } as EnqueuePackageResult);
  ok(
    r.ok === false && r.code === "DOCUMENT_PROCESSING" && r.httpStatus === 409,
    "document_processing → DOCUMENT_PROCESSING/409",
  );
}

// —— reanalyze ——
{
  const r = normalizeReanalyzeResult({
    ok: true,
    newRunId: "run_re",
    documentCount: 5,
    packageFingerprint: "fp2",
    status: "PENDING",
  } as ReanalyzePackageResult);
  ok(r.ok && r.httpStatus === 200 && r.code === "ENQUEUED" && r.runId === "run_re", "reanalyze 成功 → 200/ENQUEUED");
}

const reFail: Array<{ code: string; outCode: string; status: number }> = [
  { code: "rate_limited", outCode: "RATE_LIMITED", status: 429 },
  { code: "active_run", outCode: "ACTIVE_RUN_EXISTS", status: 409 },
  { code: "PACKAGE_TOO_LARGE", outCode: "PACKAGE_TOO_LARGE", status: 413 },
  { code: "not_found", outCode: "NOT_FOUND", status: 404 },
  { code: "invalid_status", outCode: "INVALID_STATUS", status: 422 },
  { code: "missing_content_hash", outCode: "MISSING_CONTENT_HASH", status: 409 },
];
for (const c of reFail) {
  const r = normalizeReanalyzeResult({
    ok: false,
    error: "内部错误原文",
    code: c.code,
  } as ReanalyzePackageResult);
  ok(
    r.ok === false && r.code === c.outCode && r.httpStatus === c.status,
    `reanalyze 失败 ${c.code} → ${c.outCode}/${c.status}`,
  );
  ok(r.httpStatus !== 200, `reanalyze 失败 ${c.code} 绝不返回 200`);
}

// reanalyze 保留后端已带的人类可读 error
{
  const r = normalizeReanalyzeResult({
    ok: false,
    error: "重新分析过于频繁，请稍后再试",
    code: "rate_limited",
  } as ReanalyzePackageResult);
  ok(r.message === "重新分析过于频繁，请稍后再试", "reanalyze 优先透传后端 error 文案");
}

// FIX-19：重新分析遇到空文件包（只有系统生成的文件 / 报价导入 / 外部链接）→ 白话提示先上传招标文件
{
  const r = normalizeReanalyzeResult({
    ok: false,
    error: "未找到可分析的投标 PDF（需 parse 完成且有内容指纹）",
    code: "no_package_documents",
  } as ReanalyzePackageResult);
  ok(
    r.ok === false &&
      r.code === "NO_PACKAGE_DOCUMENTS" &&
      r.httpStatus === 422 &&
      r.message ===
        "没有能纳入分析的招标文件：请先看分析面板文件清单里「未纳入」的原因（超过页数上限、解析失败、格式不支持等）；还没上传的，请在右上角「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）。" &&
      !r.message.includes("还没有"),
    "FIX-19：reanalyze 空文件包 → 422/NO_PACKAGE_DOCUMENTS，提示先看「未纳入」的原因、没上传的再上传（不预设「还没有」），不透传「需 parse 完成且有内容指纹」",
  );
}

// —— FIX-18：一键分析在跑 / 等锁超时 / 开了一键分析的组织上传后不自动发起 ——
{
  const ORG_ON = "AI 数字员工正在分析这个项目（或在等人处理），进度见「AI 数字员工 · 投标分析」卡片；那一次分析结束后再发起。";
  const ORG_OFF = "AI 数字员工还有一次分析没跑完，跑完后再发起。";
  const STARTING = "这个项目正有一次分析在启动，过几秒再试。";
  const wfDefault = normalizeEnqueueResult({ enqueued: false, reason: "workforce_active" } as EnqueuePackageResult);
  ok(
    wfDefault.ok === false && wfDefault.code === "ACTIVE_RUN_EXISTS" && wfDefault.httpStatus === 409 && wfDefault.message === ORG_ON,
    "FIX-18：workforce_active → 409/ACTIVE_RUN_EXISTS，结果没带文案时用组织开着那句（不再落成 UNKNOWN/400）",
  );
  const wfOwn = normalizeEnqueueResult({ enqueued: false, reason: "workforce_active", message: ORG_OFF } as EnqueuePackageResult);
  ok(wfOwn.code === "ACTIVE_RUN_EXISTS" && wfOwn.httpStatus === 409 && wfOwn.message === ORG_OFF && wfOwn.runId === undefined, "FIX-18：入队失败结果自带文案时优先用它（组织关着那句），不带对方记录号");
  const starting = normalizeEnqueueResult({ enqueued: false, reason: "start_in_progress", message: STARTING } as EnqueuePackageResult);
  ok(starting.code === "ACTIVE_RUN_EXISTS" && starting.httpStatus === 409 && starting.message === STARTING, "FIX-18：start_in_progress → 409/ACTIVE_RUN_EXISTS/「正在启动」");
  ok(mapReasonToOutcome("start_in_progress").message === STARTING, "FIX-18：码表里 start_in_progress 的默认文案是「正在启动」那句");
  const manual = normalizeEnqueueResult({ enqueued: false, reason: "agent_card_manual" } as EnqueuePackageResult);
  ok(
    manual.ok === true &&
      manual.code === "AUTO_DISABLED" &&
      manual.httpStatus === 200 &&
      manual.message === "已开通 AI 数字员工分析：上传后不自动分析，请在「AI 数字员工 · 投标分析」卡片上发起",
    "FIX-18：agent_card_manual → AUTO_DISABLED/200/ok（良性不发起）与说明",
  );
  const okWithMessage = normalizeEnqueueResult({ enqueued: true, runId: "r", reason: "tender_domain", message: "不该出现" } as EnqueuePackageResult);
  ok(okWithMessage.message === "已发起招标分析", "FIX-18：只有失败时才用结果自带的文案；成功仍用码表");
  const legacyNoMessage = normalizeEnqueueResult({ enqueued: false, reason: "no_package_documents" } as EnqueuePackageResult);
  ok(legacyNoMessage.message === "暂无有效的招标 PDF 文件，请先上传投标文件", "FIX-18：既有原因（结果不带文案）输出不变");
  const reBlocked = normalizeReanalyzeResult({ ok: false, code: "active_run", error: ORG_ON } as ReanalyzePackageResult);
  ok(reBlocked.httpStatus === 409 && reBlocked.code === "ACTIVE_RUN_EXISTS" && reBlocked.message === ORG_ON, "FIX-18：重新分析被一键分析挡住 → 409/ACTIVE_RUN_EXISTS，带后端那句");
}

// —— 码表自洽 ——
{
  ok(mapReasonToOutcome("").code === "UNKNOWN", "空 reason → UNKNOWN");
  ok(mapReasonToOutcome("GATE_CLOSED").code === "NOT_TENDER_PROJECT", "大小写不敏感归一化");
  const allCodesValid = ENQUEUE_OUTCOME_CODES.length === new Set(ENQUEUE_OUTCOME_CODES).size;
  ok(allCodesValid, "码枚举无重复");
}

console.log(`\nenqueue-outcome: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
