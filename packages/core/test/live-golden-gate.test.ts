import { describe, expect, it } from "vitest";

import { liveGoldenGate } from "./helpers/live-golden.js";

/**
 * 门禁本身的回归：只有「显式开关 + 可用 key」同时满足才放行。
 * 这里只用假 key 验证判定，不发起任何真实请求。
 */
describe("真实 golden 的显式开关", () => {
  it("只有 key、没有 RUN_LIVE_GOLDEN 时拒绝执行", () => {
    const gate = liveGoldenGate({ DEEPSEEK_API_KEY: "dummy-key" });
    expect(gate.run).toBe(false);
    expect(gate.reason).toContain("RUN_LIVE_GOLDEN");
  });

  it("RUN_LIVE_GOLDEN=1 但没有 key 时仍拒绝执行", () => {
    const gate = liveGoldenGate({ RUN_LIVE_GOLDEN: "1" });
    expect(gate.run).toBe(false);
    expect(gate.reason).toContain("key");
  });

  it("RUN_LIVE_GOLDEN=1 且有 key 时才放行", () => {
    const gate = liveGoldenGate({ RUN_LIVE_GOLDEN: "1", DEEPSEEK_API_KEY: "dummy-key" });
    expect(gate.run).toBe(true);
    expect(gate.reason).toContain("provider=deepseek");
  });

  it("默认环境即使已从 .env 载入 key 也不放行", () => {
    // 模拟 test/setup.ts loadEnv 之后的 process.env：有 key，但没有显式开关
    const gate = liveGoldenGate({ ...process.env, RUN_LIVE_GOLDEN: "" });
    expect(gate.run).toBe(false);
    expect(gate.reason).toContain("默认关闭");
  });
});
