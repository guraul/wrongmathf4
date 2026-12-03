import {
  generateAnimation,
  type Animation as AnimScript,
  type Explanation,
  type Question,
} from "@wrongmath/core";

import { getBatch, saveBatch } from "./store";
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
  const record = await getBatch(batchId);
  if (record === null) return { animation: null, cached: false, error: "批次不存在" };

  const question = record.wrong[index];
  if (question === undefined) return { animation: null, cached: false, error: "题号超出范围" };

  const existing = record.animations?.[index] ?? null;
  if (existing !== null && options.refresh !== true) {
    return { animation: existing, cached: true };
  }

  // 动画是"点开就要看到"的交互：卡住 5 分钟不如快速失败让用户重试
  const built = createClient({ timeoutMs: 90_000, maxTokens: 4_000 });
  if ("error" in built) return { animation: null, cached: false, error: built.error };

  const startedAt = Date.now();
  let animation: AnimScript;
  try {
    const explanation: Explanation | null = record.explanations?.[index] ?? null;
    animation = await generateAnimation(built.client, question as Question, explanation);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const timedOut = /timeout|timed out|aborted/i.test(message);
    return {
      animation: null,
      cached: false,
      error: timedOut ? "生成超时（90 秒），可以再点一次重试" : message,
    };
  }
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);

  const animations = [...(record.animations ?? [])];
  while (animations.length <= index) animations.push(null);
  animations[index] = animation;
  record.animations = animations;

  const stamp = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  record.log.push(
    `${stamp} 第 ${index + 1} 题生成动画：${animation.steps.length} 镜 / ${animation.duration} 秒（用时 ${elapsed}s）`,
  );
  await saveBatch(record);

  return { animation, cached: false };
}
