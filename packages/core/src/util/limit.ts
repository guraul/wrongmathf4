/**
 * 模型调用的小并发闸门。
 *
 * 真机上串行等太久，无上限并行又会瞬时打满提供方并更容易撞 429。
 * 这里只做两件事：把同时进行的调用压到一个小上限（默认 2），以及保证
 * 某一项失败时立刻让出名额，不让后面的调用被一起卡死。
 *
 * 429 / 5xx 的重试与退避仍在 `VlmClient.complete()` 里：限流器不改变重试语义，
 * 也不会在失败后擅自提高并发。
 */
export const DEFAULT_CONCURRENCY = 2;

/** 并发数兜底：非法值回默认，最小 1 */
export function clampConcurrency(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_CONCURRENCY;
  return Math.max(1, Math.floor(value));
}

export interface Limiter {
  <T>(task: () => Promise<T>): Promise<T>;
  readonly concurrency: number;
}

/** 信号量：同时最多跑 `concurrency` 个任务；任务抛错也会释放名额。 */
export function createLimiter(concurrency: number = DEFAULT_CONCURRENCY): Limiter {
  const width = clampConcurrency(concurrency);
  let active = 0;
  const waiting: Array<() => void> = [];

  const run = <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const start = (): void => {
        active += 1;
        void (async () => {
          try {
            resolve(await task());
          } catch (error) {
            reject(error);
          } finally {
            active -= 1;
            waiting.shift()?.();
          }
        })();
      };

      if (active < width) start();
      else waiting.push(start);
    });

  return Object.assign(run, { concurrency: width });
}

export type LimitedResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * 限流 map：结果顺序与输入一致；单项失败只记在自己的位置上，不影响其它项。
 *
 * 比 `Promise.all(items.map(...))` 多两层保护：
 * - 同时在跑的调用不超过 `limit` 个；
 * - 某一项抛错时其它项照常跑完，调用方拿到的数组不会有空洞。
 */
export async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<Array<LimitedResult<R>>> {
  const width = clampConcurrency(limit);
  const results = new Array<LimitedResult<R>>(items.length);
  let next = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      try {
        results[index] = { ok: true, value: await task(items[index] as T, index) };
      } catch (error) {
        results[index] = { ok: false, error };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(width, items.length) }, () => worker()));
  return results;
}
