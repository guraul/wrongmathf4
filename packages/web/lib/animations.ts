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
 * 同一批次的动画生成串行化。
 *
 * `ensureAnimation` 是「读 batch.json → 改 animations → 写回」的读改写，
 * 两题同时点生成时各自基于旧快照写回会互相覆盖（后写赢，先写的动画丢了）。
 * 这里按批次 id 排一条链，同一批次的写操作一次只跑一个；不同批次互不影响。
 *
 * 挂 globalThis：Next 会按路由打多份模块，普通模块级 Map 在每份里是独立的，等于没锁。
 */
const globalForAnim = globalThis as unknown as { __wrongmathAnimChains?: Map<string, Promise<unknown>> };

function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
  const chains = (globalForAnim.__wrongmathAnimChains ??= new Map());
  const tail = chains.get(key) ?? Promise.resolve();
  const run = tail.then(task, task);
  chains.set(key, run.catch(() => undefined));
  return run;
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

  return serialize(batchId, async () => {
    // 排队拿到锁后再读一次：等锁期间可能已被另一个请求生成好了
    const record = await getBatch(batchId);
    if (record === null) return { animation: null, cached: false, error: "批次不存在" };

    const question = record.wrong[index];
    if (question === undefined) return { animation: null, cached: false, error: "题号超出范围" };

    if (record.status === "queued" || record.status === "processing") {
      return { animation: null, cached: false, error: "批次还在处理中，跑完才能生成动画" };
    }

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
        error: timedOut ? "生成超时，可以再点一次重试" : message,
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
  });
}
