import { resolveProvider } from "../../src/vlm/providers.js";

export interface LiveGoldenGate {
  /** 是否允许执行真实模型调用 */
  run: boolean;
  /** 放行/跳过的原因，用于跳过时的可见提示 */
  reason: string;
}

/**
 * 真实 golden 的显式开关。
 *
 * 默认 `pnpm test` 必须离线：即使 `.env` 里已经配好 key，只要没设
 * `RUN_LIVE_GOLDEN=1` 就不执行任何真实模型请求。只有「显式开关 + 可用 key」
 * 同时满足才放行，避免开发机误跑 golden 产生费用或长时间卡住。
 */
export function liveGoldenGate(env: NodeJS.ProcessEnv = process.env): LiveGoldenGate {
  if (env.RUN_LIVE_GOLDEN?.trim() !== "1") {
    return {
      run: false,
      reason: "真实 golden 默认关闭；设 RUN_LIVE_GOLDEN=1 或执行 pnpm test:golden 才运行",
    };
  }

  const provider = resolveProvider(env);
  if (!provider.ok) {
    return { run: false, reason: `已设 RUN_LIVE_GOLDEN=1，但缺少模型 key：${provider.reason}` };
  }

  return { run: true, reason: `真实 golden 已开启：provider=${provider.value.preset.id}` };
}

export function isLiveGoldenEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RUN_LIVE_GOLDEN?.trim() === "1";
}
