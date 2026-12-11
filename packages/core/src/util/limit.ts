/**
 * 模型调用的小并发闸门。
 *
 * 真机上串行等太久，无上限并行又会瞬时打满提供方并更容易撞 429。
 * 这里只做两件事：把同时进行的调用压到一个小上限（默认 2），以及保证
 * 某一项失败时立刻让出名额，不让后面的调用被一起卡死。
 *
 * 撞到 429 / 限流类错误时，限流器把并发临时降到 1（冷却窗口内串行），
 * 冷却结束或窗口内连续成功若干次后回到默认并发。降级只影响**新启动**的任务，
 * 已在跑的任务不会被中断；429 / 5xx 的重试与退避仍在 `VlmClient.complete()` 里，
 * 限流器不改变重试次数与退避语义。
 */
export const DEFAULT_CONCURRENCY = 2;

/** 撞限流后的默认冷却窗口：窗口内新任务串行，窗口结束自动回升 */
export const DEFAULT_COOLDOWN_MS = 10_000;

/** 冷却窗口内连续成功多少次可提前恢复默认并发 */
export const DEFAULT_RECOVERY_SUCCESSES = 3;

/** 并发数兜底：非法值回默认，最小 1 */
export function clampConcurrency(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_CONCURRENCY;
  return Math.max(1, Math.floor(value));
}

function clampCooldown(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_COOLDOWN_MS;
  return Math.max(0, Math.floor(value));
}

function clampRecoverySuccesses(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_RECOVERY_SUCCESSES;
  return Math.max(1, Math.floor(value));
}

/** 错误消息里出现 429 / rate limit / too many requests 才算限流类错误 */
export function isRateLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b429\b|rate[\s_-]?limit|too many requests/i.test(message);
}

export interface LimiterOptions {
  /** 注入时钟（毫秒），测试用；默认 `Date.now` */
  now?: () => number;
  /** 撞 429 后的串行冷却窗口，默认 `DEFAULT_COOLDOWN_MS` */
  cooldownMs?: number;
  /** 冷却窗口内连续成功多少次可提前恢复，默认 `DEFAULT_RECOVERY_SUCCESSES` */
  recoverySuccesses?: number;
  /** 降级回调，便于上层记日志；默认静默 */
  onDegrade?: (info: { error: unknown; until: number }) => void;
  /** 恢复回调；默认静默 */
  onRecover?: () => void;
}

export interface Limiter {
  <T>(task: () => Promise<T>): Promise<T>;
  /** 配置的默认并发（上限） */
  readonly concurrency: number;
  /** 当前生效并发：降级窗口内为 1，否则等于 `concurrency` */
  readonly effectiveConcurrency: number;
}

/**
 * 信号量：同时最多跑 `concurrency` 个任务；任务抛错也会释放名额。
 *
 * 429 降级是有界的：冷却窗口是固定上限，窗口结束或连续成功后一定回升，
 * 不会因为一次 429 永久串行；重复 429 只会重新开始一个冷却窗口，不会叠加。
 */
export function createLimiter(
  concurrency: number = DEFAULT_CONCURRENCY,
  options: LimiterOptions = {},
): Limiter {
  const width = clampConcurrency(concurrency);
  const now = options.now ?? Date.now;
  const cooldownMs = clampCooldown(options.cooldownMs);
  const recoverySuccesses = clampRecoverySuccesses(options.recoverySuccesses);

  let active = 0;
  let degradedUntil = 0;
  let successStreak = 0;
  const waiting: Array<() => void> = [];

  const isDegraded = (): boolean => degradedUntil > 0;

  const recover = (): void => {
    if (!isDegraded()) return;
    degradedUntil = 0;
    successStreak = 0;
    options.onRecover?.();
  };

  const degrade = (error: unknown): void => {
    // 重复 429 只重置窗口，不累加：冷却时间始终有上界
    degradedUntil = now() + cooldownMs;
    successStreak = 0;
    options.onDegrade?.({ error, until: degradedUntil });
  };

  const noteSuccess = (): void => {
    if (!isDegraded()) return;
    if (now() >= degradedUntil) {
      recover();
      return;
    }
    successStreak += 1;
    if (successStreak >= recoverySuccesses) recover();
  };

  const effectiveWidth = (): number => (isDegraded() && now() < degradedUntil ? 1 : width);

  const pump = (): void => {
    // 冷却到期后即使没有新的成功，也要在下次调度时恢复
    if (isDegraded() && now() >= degradedUntil) recover();
    const widthNow = isDegraded() ? 1 : width;
    while (waiting.length > 0 && active < widthNow) {
      active += 1;
      waiting.shift()?.();
    }
  };

  const run = <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const start = (): void => {
        void (async () => {
          try {
            const value = await task();
            noteSuccess();
            resolve(value);
          } catch (error) {
            if (isRateLimitError(error)) degrade(error);
            reject(error);
          } finally {
            active -= 1;
            pump();
          }
        })();
      };

      waiting.push(start);
      pump();
    });

  const limiter = run as Limiter;
  Object.defineProperties(limiter, {
    concurrency: { value: width, enumerable: true },
    effectiveConcurrency: { get: effectiveWidth, enumerable: true },
  });
  return limiter;
}

export type LimitedResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * 限流 map：结果顺序与输入一致；单项失败只记在自己的位置上，不影响其它项。
 *
 * 内部复用 `createLimiter`，所以三个接入点（转写投票、裁图复核、讲解）
 * 共享同一套 429 降级逻辑。比 `Promise.all(items.map(...))` 多两层保护：
 * - 同时在跑的调用不超过 `limit` 个；
 * - 某一项抛错时其它项照常跑完，调用方拿到的数组不会有空洞。
 */
export async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<Array<LimitedResult<R>>> {
  const limiter = createLimiter(limit);
  const results = new Array<LimitedResult<R>>(items.length);

  await Promise.all(
    items.map(async (item, index) => {
      try {
        results[index] = { ok: true, value: await limiter(() => task(item, index)) };
      } catch (error) {
        results[index] = { ok: false, error };
      }
    }),
  );

  return results;
}
