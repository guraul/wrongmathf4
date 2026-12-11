import { describe, expect, it } from "vitest";

import { isLiveGoldenEnabled } from "./helpers/live-golden.js";

/**
 * 默认入口的离线保证：setup.ts 会拦截外部 fetch。
 * 这条测试不依赖真实模型，只验证「就算有 key，默认测试也发不出去」。
 */
describe.skipIf(isLiveGoldenEnabled())("默认测试的离线网络门禁", () => {
  it("外部地址会被拦截，并提示显式开启方式", async () => {
    await expect(
      fetch("https://opencode.ai/inference/go/openai/v1/chat/completions"),
    ).rejects.toThrow(/离线门禁/);
  });
});
