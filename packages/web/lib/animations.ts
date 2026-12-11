import {
  generateAnimation,
  type Animation as AnimScript,
  type Explanation,
  type Question,
} from "@wrongmath/core";

import { getBatch, updateBatch } from "./store";
import { createClient } from "./worker";

export type { AnimScript as Animation };

export interface EnsureAnimationResult {
  animation: AnimScript | null;
  cached: boolean;
  error?: string;
}

/**
 * 按题生成讲解动画，并把结果写进 batch.json。
 *
 * 每题独立：某题生成失败只影响它自己，其它题的动画照旧。
 * `animations` 与 `wrong` 同序，未生成/失败为 null。
 */
export async function ensureAnimation(
  batchId: string,
  index: number,
  options: { refresh?: boolean } = {},
): Promise<EnsureAnimationResult> {
  // 先做一次只读的快速检查：命中缓存时不必排队，直接返回
  const snapshot = await getBatch(batchId);
  if (snapshot === null) return { animation: null, cached: false, error: "批次不存在" };
  if (snapshot.wrong[index] === undefined) return { animation: null, cached: false, error: "题号超出范围" };

  const cachedAnimation = snapshot.animations?.[index] ?? null;
  if (cachedAnimation !== null && options.refresh !== true) {
    return { animation: cachedAnimation, cached: true };
  }

  // 动画生成是 12–20 秒的网络调用，放在锁外跑：并发点开不同题时不必互相干等。
  // 写完之前用 updateBatch 重新读盘，避免把 include / 其它题的动画覆盖掉。
  const built = createClient({ timeoutMs: 90_000, maxTokens: 4_000 });
  if ("error" in built) return { animation: null, cached: false, error: built.error };

  const startedAt = Date.now();
  let animation: AnimScript;
  try {
    const explanation: Explanation | null = snapshot.explanations?.[index] ?? null;
    animation = await generateAnimation(built.client, snapshot.wrong[index] as Question, explanation);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const timedOut = /timeout|timed out|aborted/i.test(message);
    return {
      animation: null,
      cached: false,
      error: timedOut ? "生成超时，可以再点一次重试" : message,
    };
  }
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);

  const result = await updateBatch<EnsureAnimationResult>(batchId, (record) => {
    if (record.wrong[index] === undefined) return { animation: null, cached: false, error: "题号超出范围" };
    if (record.status === "queued" || record.status === "processing") {
      return { animation: null, cached: false, error: "批次还在处理中，跑完才能生成动画" };
    }

    const existing = record.animations?.[index] ?? null;
    if (existing !== null && options.refresh !== true) {
      return { animation: existing, cached: true };
    }

    const animations = [...(record.animations ?? [])];
    while (animations.length <= index) animations.push(null);
    animations[index] = animation;
    record.animations = animations;

    const stamp = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    record.log.push(
      `${stamp} 第 ${index + 1} 题生成动画：${animation.steps.length} 镜 / ${animation.duration} 秒（用时 ${elapsed}s）`,
    );

    return { animation, cached: false };
  });

  return result ?? { animation: null, cached: false, error: "批次不存在" };
}
