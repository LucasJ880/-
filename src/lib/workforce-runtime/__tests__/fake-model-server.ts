/**
 * 测试用本机假模型服务（FIX-15）：只监听 127.0.0.1 的随机端口，给 `OPENAI_BASE_URL` 指过去，
 * 让真实的 `createCompletion` → openai SDK 链路在本机跑完，不出本机、不需要 API key。
 *
 * 三种应答方式：
 *   reject             立刻回 400（默认；有哪一处没走注入口时也只会拿到一个本机错误，且被记下来）
 *   hang               不回响应头（模拟模型一直不返回）
 *   headers_then_stall 先回响应头与半截正文，然后卡住（模拟读响应体途中）
 * hang / headers_then_stall 下，到 `fallbackAfterMs` 还没被客户端断开就由服务端收场
 * （没回过头的回 400，回过头的断开连接），免得被测代码不带超时时测试挂住。
 *
 * 每个请求记下：收到时间、客户端断开的时间（服务端还没应答完时）、服务端是否已应答或收场。
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export type FakeModelMode = "reject" | "hang" | "headers_then_stall";

export type FakeModelRequest = {
  body: string;
  mode: FakeModelMode;
  receivedAt: number;
  /** 服务端应答完或收场之前，客户端先断开的时间（= 本方计时器中止了请求） */
  clientClosedAt: number | null;
  /** 服务端应答完（400）或收场（断开）的时间 */
  serverEndedAt: number | null;
};

export type FakeModelServer = {
  baseURL: string;
  requests: FakeModelRequest[];
  setMode: (mode: FakeModelMode) => void;
  close: () => Promise<void>;
};

export async function startFakeModelServer(opts: { fallbackAfterMs?: number } = {}): Promise<FakeModelServer> {
  const fallbackAfterMs = opts.fallbackAfterMs ?? 16_000;
  let mode: FakeModelMode = "reject";
  const requests: FakeModelRequest[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const entry: FakeModelRequest = { body, mode, receivedAt: Date.now(), clientClosedAt: null, serverEndedAt: null };
      requests.push(entry);
      res.on("close", () => {
        if (entry.serverEndedAt === null) entry.clientClosedAt = Date.now();
      });
      const reject = () => {
        if (res.writableEnded || res.destroyed) return;
        entry.serverEndedAt = Date.now();
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "fake model server: request rejected", type: "invalid_request_error" } }));
      };
      if (entry.mode === "reject") return reject();
      if (entry.mode === "headers_then_stall") {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"id":"fake","object":"chat.completion","choices":[');
      }
      const timer = setTimeout(() => {
        if (entry.clientClosedAt !== null || res.destroyed) return;
        if (res.headersSent) {
          entry.serverEndedAt = Date.now();
          res.destroy();
        } else {
          reject();
        }
      }, fallbackAfterMs);
      timer.unref();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    baseURL: `http://127.0.0.1:${port}/v1`,
    requests,
    setMode: (m) => {
      mode = m;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
