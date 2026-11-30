/**
 * FIX-15 真实模型请求链路——本机假模型服务（不连库，进 CI 子集）
 *
 * 不装任何测试注入口，走真实的 `createCompletion` → openai SDK，模型服务换成只监听 127.0.0.1 的假服务：
 *   ① `createCompletion({ timeoutMs })` 到点时 SDK 抛出的两种中止形态都被认作「被中止」：
 *      不回响应头 → `APIUserAbortError`；回了响应头、正文卡住 → 名为 `AbortError` 的 DOMException
 *   ② 综合汇总、规划各走一次真实路径：预算本身 30 秒、还剩 27 秒（开工门槛退为 10 秒，超时约 12 秒），
 *      假服务一直不回 → 本方计时器约 12 秒时中止 → 综合返回 continuation（deadline_cut）、规划返回 invocationDeadline: "cut"
 *   核验与风险分析旧分支的真实路径要连库（任务 / 招标分析记录），放在隔离库测试里，用同一个假服务。
 *
 * 运行：NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-real-sdk.test.ts（约 15 秒）
 * 只连 127.0.0.1；不需要、也不读 OPENAI_API_KEY；不连库。
 */
import { startFakeModelServer, type FakeModelRequest } from "./fake-model-server";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail)?.slice(0, 800) : "");
  }
}
const S = 1000;
/** 被测代码不带超时时不让测试挂住：到点返回 "HUNG" */
const guard = <T,>(p: Promise<T>, ms: number): Promise<T | "HUNG"> =>
  Promise.race([p, new Promise<"HUNG">((resolve) => setTimeout(() => resolve("HUNG"), ms).unref())]);
/** 客户端中止后，假服务那一侧的 close 事件稍后才到 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

async function main() {
  const fake = await startFakeModelServer({ fallbackAfterMs: 16 * S });
  delete process.env.OPENAI_API_KEY;
  process.env.OPENAI_BASE_URL = fake.baseURL;
  const { createCompletion } = await import("@/lib/ai/client");
  const abortMod = (await import("@/lib/ai/abort-error").catch(() => null)) as { isInvocationAbortError?: (e: unknown) => boolean } | null;
  const flagsMod = (await import("@/lib/agent-runtime-v2/flags")) as unknown as { isInvocationAbortError?: (e: unknown) => boolean };
  const isAbort = abortMod?.isInvocationAbortError ?? flagsMod.isInvocationAbortError ?? (() => false);
  console.log("FIX-15 invocation deadline — real SDK against a local fake model server");

  try {
    // ① 两种中止形态
    console.log("\n[① createCompletion 带超时]");
    ok(typeof abortMod?.isInvocationAbortError === "function", "「被中止」的判定在 src/lib/ai/abort-error.ts（冻结区外）");
    for (const [mode, ctor, name] of [
      ["hang", "APIUserAbortError", "Error"],
      ["headers_then_stall", "DOMException", "AbortError"],
    ] as const) {
      fake.setMode(mode);
      const before = fake.requests.length;
      const t0 = Date.now();
      let caught: unknown = null;
      const r = await guard(
        createCompletion({ systemPrompt: "s", userPrompt: "u", timeoutMs: 400 }).catch((e: unknown) => {
          caught = e;
          return "THREW" as const;
        }),
        8 * S,
      );
      await settle();
      const err = caught as { constructor?: { name?: string }; name?: string } | null;
      const req = fake.requests[before] as FakeModelRequest | undefined;
      ok(r === "THREW" && err?.constructor?.name === ctor && err?.name === name, `${mode}：约 400 毫秒后 SDK 抛 ${ctor}（name=${name}）`, { r, ctor: err?.constructor?.name, name: err?.name, ms: Date.now() - t0 });
      ok(isAbort(caught), `${mode}：被认作「被中止」`);
      ok(!!req && req.clientClosedAt !== null && req.serverEndedAt === null, `${mode}：是本方断开的连接（假服务还没应答）`, req && { clientClosedAt: req.clientClosedAt, serverEndedAt: req.serverEndedAt });
    }

    // ② 综合汇总与规划的真实路径（并行跑，约 12 秒）
    console.log("\n[② 综合汇总 / 规划：不装注入口的真实路径]");
    fake.setMode("hang");
    const synthesis = await import("@/lib/workforce-runtime/synthesis");
    const planner = await import("@/lib/agent-runtime-v2/planner");
    const start = Date.now();
    const budget = () => ({ deadlineAt: Date.now() + 27 * S, tickBudgetMs: 30 * S });
    const [synth, plan] = await Promise.all([
      guard(
        synthesis.executeWorkforceSynthesisTask({
          orgId: "",
          userId: "",
          runId: "run_fix15_real",
          stepKey: "t8_synthesis",
          objective: "汇总前 7 步（本机假服务）",
          upstreamHandoffs: [{ stepKey: "t3_analyze_package_v2", payload: { source: { workerKey: "tender_analyst" }, summary: "canonical V2 已落库" } }] as never,
          executionBudget: budget(),
        } as Parameters<typeof synthesis.executeWorkforceSynthesisTask>[0]),
        20 * S,
      ),
      guard(
        planner.planAgentRuntimeV2({
          orgId: "",
          userId: "",
          userRole: "sales",
          channel: "workforce",
          goal: "请整理本季度客户回款情况并写一份简短说明（本机假服务）",
          availableTools: [{ name: "sales_get_pipeline", description: "pipeline", readOnly: true, requiresApproval: false }],
          executionBudget: budget(),
        } as Parameters<typeof planner.planAgentRuntimeV2>[0]),
        20 * S,
      ),
    ]);
    const elapsed = Date.now() - start;
    await settle();
    const s = synth as { ok?: boolean; continuation?: { reason?: string; phase?: string }; error?: string } | "HUNG";
    const p = plan as { ok?: boolean; invocationDeadline?: string; error?: string } | "HUNG";
    ok(s !== "HUNG" && s.ok === true && s.continuation?.reason === "INVOCATION_DEADLINE" && s.continuation?.phase === "deadline_cut", "综合汇总：真实请求约 12 秒时被本方中止 → continuation（INVOCATION_DEADLINE / deadline_cut）", s);
    ok(p !== "HUNG" && p.ok === false && p.invocationDeadline === "cut", "规划：真实请求约 12 秒时被本方中止 → invocationDeadline: \"cut\"", p);
    ok(elapsed > 9 * S && elapsed < 15 * S, "两个请求都在「截止 − 15 秒」前后结束（不是等到假服务 16 秒收场）", elapsed);
    const real = fake.requests.filter((r) => r.receivedAt >= start);
    const synthReq = real.find((r) => r.body.includes("综合汇总执行器"));
    const planReq = real.find((r) => r.body.includes("Agent Runtime Planner"));
    for (const [label, req] of [["综合汇总", synthReq], ["规划", planReq]] as const) {
      const held = req && req.clientClosedAt !== null ? req.clientClosedAt - req.receivedAt : null;
      ok(!!req && req.serverEndedAt === null && held !== null && held > 9 * S && held < 13.5 * S, `${label}：请求真的发到了模型服务，并由本方在约 12 秒时断开`, req && { held, serverEndedAt: req.serverEndedAt });
    }
  } finally {
    await fake.close();
  }
  console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
