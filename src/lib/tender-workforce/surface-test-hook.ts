/**
 * FIX-20b 第二轮修订 Y2：招投标收尾（job-failure-surfacing.ts）的测试注入口，单独成文件——收尾模块本身不读环境变量（CHAIN-0c 的源码断言）。
 *
 * 与 single-entry.ts 的 setTenderStartBeforeSupersedeHookForTests 同一写法：收尾算完轮次、开事务改记录之前调用一次
 * （phase "before_record_update"），事务里确认 Job 仍停着之后、改记录之前再调用一次（phase "in_guard"）。
 * 隔离库测试借它从真实入口模拟迟到的收尾。只在 NODE_ENV=test 下读取；生产不设，调用即空操作；非测试环境设置时抛错。
 */
export type TenderSurfaceHookPhase = "before_record_update" | "in_guard";
const SURFACE_HOOK_KEY = Symbol.for("qingyan.tenderWorkforce.surfaceHook");

export async function runTenderSurfaceHookForTests(phase: TenderSurfaceHookPhase, jobId: string): Promise<void> {
  if (process.env.NODE_ENV !== "test") return;
  const fn = (globalThis as Record<symbol, unknown>)[SURFACE_HOOK_KEY];
  if (typeof fn === "function") await (fn as (p: TenderSurfaceHookPhase, j: string) => Promise<void>)(phase, jobId);
}

export function setTenderSurfaceHookForTests(fn: ((phase: TenderSurfaceHookPhase, jobId: string) => Promise<void>) | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setTenderSurfaceHookForTests 仅允许在 NODE_ENV=test 下调用");
  }
  (globalThis as Record<symbol, unknown>)[SURFACE_HOOK_KEY] = fn ?? undefined;
}
