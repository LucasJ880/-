/**
 * FIX-15：一次模型请求是不是被本方计时器中止（`createCompletion({ timeoutMs })` 到点 abort）。
 *
 * 只按错误类型判定，不看错误文案：
 * - 发请求 / 等响应头时被中止：openai SDK 抛 `APIUserAbortError`（这个类没有设置 name，只能按类判断）；
 * - 已收到响应头、读响应体时被中止：抛名为 `AbortError` 的 DOMException（测试注入口抛同名错误模拟）。
 * SDK 自己的连接超时（`APIConnectionTimeoutError`）、429 限流与余额不足、费用预检拒绝都不算。
 *
 * 放在 `src/lib/ai/`（统一 Model Runtime 一侧、冻结区外）：判定依赖 openai 包的错误类，
 * 冻结区 `agent-runtime-v2/flags.ts` 只放不引用任何模块的门槛与纯函数，调用方从这里取判定。
 * 两种形态都由 `src/lib/workforce-runtime/__tests__/invocation-deadline-real-sdk.test.ts` 对真实 SDK 核对。
 */
import { APIUserAbortError } from "openai";

export function isInvocationAbortError(err: unknown): boolean {
  if (err instanceof APIUserAbortError) return true;
  if (typeof err !== "object" || err === null) return false;
  return (err as { name?: unknown }).name === "AbortError";
}
