/**
 * 观察期包2+包3 — 单管线与完成通知（纯平面，零 DB）
 *
 * 包3（FIX-18 改写）：开了一键分析的组织自动入队不发起任何分析（不再改派 workforce，做法 B）；
 *      对方在跑由 single-entry 的共享判定挡住（入队与重新分析都查）；没开一键分析的组织照常走旧管线。
 * 包2：workforce 终态化接完成/失败通知（复用 alerts.ts；sourceKey 幂等；
 *      cancelled 不打扰；通知失败绝不回滚 canonical）。
 *
 * 反例守卫：legacy queue 不得 retire（P3-02「auto 路径绝不 restart」随改派一起删掉：自动路径不再发起一键分析）；
 * cancelled 不通知；成功通知门=REVIEW_REQUIRED（createNotification sourceKey 去重）。
 *
 * 运行：npx tsx src/lib/tender-auto-analysis/__tests__/obs-p2p3-single-pipeline.test.ts
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

let pass = 0;
let fail = 0;
const ok = (c: boolean, n: string, d?: unknown) => {
  if (c) { pass++; console.log(`  ✓ ${n}`); }
  else { fail++; console.error(`  ✗ ${n}`, d ?? ""); }
};
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const code = (rel: string) =>
  read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

console.log("观察期包2+包3 — 单管线与完成通知");

const enq = code("src/lib/tender-auto-analysis/enqueue-package.ts");
const ifReady = enq.slice(enq.indexOf("export async function enqueueTenderPackageIfReady"));
ok(
  /isTenderWorkforceAnalysisEnabledWithEnv\(\s*\{\s*orgId: input\.orgId\s*\}[^)]*\)\s*\)\s*\{\s*return \{ enqueued: false, reason: "agent_card_manual" \};/.test(ifReady) &&
    !enq.includes("startTenderWorkforceAnalysis"),
  "P3-01（FIX-18）: 一键分析组织自动入队不发起（agent_card_manual），不再改派一键分析",
);
ok(
  (enq.match(/findWorkforceBlocking\(tx,/g) ?? []).length === 2 &&
    !enq.includes('TENDER_AGENT_RUN_STATUS') &&
    !/reason: "workforce_active",\s*runId:/.test(enq),
  "P3-03（FIX-18）: 对方在跑由 single-entry 的共享判定挡住（入队与重新分析都查；不再只看 AGENT_ANALYZING、不带对方记录号）",
);
ok(
  /return enqueueTenderPackageAnalysis\(\{\s*projectId: input\.projectId,\s*userId: input\.userId,\s*orgId: input\.orgId,\s*\}\);\s*\}\s*$/.test(ifReady.trim()) &&
    (enq.match(/enqueueTenderPackageAnalysis\(\{/g) ?? []).length >= 1,
  "P3-04（反例守卫，FIX-18）: 旧管线不退役——没开一键分析的组织照常调用入队函数",
);
ok(
  !enq.includes("auto-enqueue:") && !/requestId:/.test(enq),
  "P3-05（FIX-18）: 源码里没有固定 requestId（auto-enqueue:<projectId> 已删除）",
);

const svc = code("src/lib/tender-workforce/analysis-run-service.ts");
ok(
  // FIX-20：canonical V2 路径多传一个可选的「综合汇总未生成」那一句，第一个参数仍是 analysisRunId
  (svc.match(/notifyTenderRunSucceeded\(\s*input\.analysisRunId[,)]/g) ?? []).length === 2,
  "P2-01: 两条终态化路径（canonical V2 + V1 兼容）均接完成通知",
);
ok(
  svc.includes("notifyTenderRunFailed") &&
    svc.includes('input.errorCode !== "cancelled"'),
  "P2-02: 失败通知接线且 cancelled（用户重新分析）不打扰",
);
ok(
  (svc.match(/try \{[\s\S]{0,700}?notifyTenderRun(Succeeded|Failed)/g) ?? []).length === 3 &&
    !/await notifyTenderRun(Succeeded|Failed)\([^)]*\);\s*return \{ ok: false/.test(svc),
  "P2-03（反例守卫）: 三处接线全部包 try/catch（通知失败绝不回滚 canonical）",
);

const alerts = code("src/lib/tender-auto-analysis/alerts.ts");
ok(
  alerts.includes('run.status !== "REVIEW_REQUIRED"') &&
    alerts.includes("tenderSuccessSourceKey"),
  "P2-04: 成功通知门=REVIEW_REQUIRED + sourceKey 幂等（DUPLICATE=0 机制）",
);
const notif = code("src/lib/notifications/create.ts");
ok(
  notif.includes("findUnique({ where: { sourceKey } })"),
  "P2-05（回归钉）: createNotification sourceKey 唯一去重机制原样",
);

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
