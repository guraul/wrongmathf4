import { loadEnv } from "../packages/core/src/env.js";

loadEnv();

/**
 * 离线门禁：默认测试禁止真实外网请求。
 *
 * `.env` 里有 key 不等于允许调真实模型——真实 golden 必须显式 `RUN_LIVE_GOLDEN=1`。
 * 任何测试若意外发起外部 fetch，这里直接返回失败，避免静默消耗额度或长时间卡住。
 * 回环地址放行，留给需要本地服务的测试。
 */
if (process.env.RUN_LIVE_GOLDEN?.trim() !== "1") {
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const host = new URL(url).hostname;
    const loopback =
      host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
    if (loopback) return realFetch(input, init);
    return Promise.reject(
      new Error(
        `[离线门禁] 默认测试禁止真实网络请求：${host}；真实 golden 请用 RUN_LIVE_GOLDEN=1 或 pnpm test:golden`,
      ),
    );
  }) as typeof fetch;
}
