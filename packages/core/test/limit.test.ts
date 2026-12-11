import { describe, expect, it } from "vitest";
import { createLimiter, isRateLimitError, mapWithLimit } from "../src/util/limit.js";

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("统一限流", () => {
  it("createLimiter 最多跑设定数量，失败也会释放名额", async () => {
    const limiter = createLimiter(2);
    let active = 0, max = 0;
    const tasks = Array.from({ length: 5 }, (_, index) =>
      limiter(async () => {
        active += 1;
        max = Math.max(max, active);
        await delay(10);
        active -= 1;
        if (index === 1) throw new Error("HTTP 429");
        return index;
      }).catch(() => null),
    );
    const results = await Promise.all(tasks);
    expect(max).toBe(2);
    expect(results.filter((value) => value !== null)).toHaveLength(4);
  });
  it("mapWithLimit 不超过并发上限，结果顺序与输入一致", async () => {
    let active = 0, max = 0;
    const results = await mapWithLimit([3, 1, 4, 2, 5], 2, async (value) => {
      active += 1;
      max = Math.max(max, active);
      await delay(5 + (5 - value) * 5); // 故意让后面的先完成：顺序由输入决定
      active -= 1;
      return value * 10;
    });
    expect(max).toBe(2);
    expect(results.map((result) => (result.ok ? result.value : null))).toEqual([30, 10, 40, 20, 50]);
  });
  it("单项失败只影响自己，其它项照常完成（含 429 回退）", async () => {
    const results = await mapWithLimit([1, 2, 3, 4], 2, async (value) => {
      await delay(5);
      if (value === 2) throw new Error("HTTP 429");
      return value;
    });
    expect(results[1]).toMatchObject({ ok: false });
    expect(results.filter((result) => result.ok).map((result) => (result.ok ? result.value : null))).toEqual([1, 3, 4]);
  });
  it("空输入不启动任务", async () => {
    let calls = 0;
    await mapWithLimit([], 2, async () => {
      calls += 1;
      return 1;
    });
    expect(calls).toBe(0);
  });
});

describe("429 自适应降级", () => {
  it("429 后新任务串行，冷却结束恢复默认并发", async () => {
    let clock = 0;
    const limiter = createLimiter(2, { now: () => clock, cooldownMs: 1000, recoverySuccesses: 99 });

    await limiter(async () => {
      throw new Error("模型调用失败 HTTP 429（deepseek）: rate limit");
    }).catch(() => null);
    expect(limiter.effectiveConcurrency).toBe(1);

    let active = 0;
    let max = 0;
    const first = deferred<number>();
    const second = deferred<number>();
    const firstTask = limiter(async () => {
      active += 1;
      max = Math.max(max, active);
      await first.promise;
      active -= 1;
      return 1;
    });
    const secondTask = limiter(async () => {
      active += 1;
      max = Math.max(max, active);
      await second.promise;
      active -= 1;
      return 2;
    });

    // 降级窗口内只有第一个任务拿到名额
    expect(max).toBe(1);
    first.resolve(1);
    await firstTask;
    // 第一个结束后第二个才启动，峰值仍是 1
    expect(max).toBe(1);
    second.resolve(1);
    await secondTask;
    expect(max).toBe(1);

    // 冷却到期后实际调度也回到默认并发，而不只是读数变化
    clock = 1000;
    expect(limiter.effectiveConcurrency).toBe(2);
    active = 0;
    max = 0;
    const gate = deferred<number>();
    const recoveredFirst = limiter(async () => {
      active += 1;
      max = Math.max(max, active);
      await gate.promise;
      active -= 1;
      return 1;
    });
    const recoveredSecond = limiter(async () => {
      active += 1;
      max = Math.max(max, active);
      await gate.promise;
      active -= 1;
      return 2;
    });
    expect(max).toBe(2);
    gate.resolve(1);
    await Promise.all([recoveredFirst, recoveredSecond]);
  });

  it("冷却窗口内连续成功达到阈值后恢复默认并发", async () => {
    let clock = 0;
    const limiter = createLimiter(2, { now: () => clock, cooldownMs: 10_000, recoverySuccesses: 2 });

    await limiter(async () => {
      throw new Error("HTTP 429");
    }).catch(() => null);
    expect(limiter.effectiveConcurrency).toBe(1);

    clock = 1;
    await limiter(async () => "ok");
    expect(limiter.effectiveConcurrency).toBe(1);

    await limiter(async () => "ok");
    expect(limiter.effectiveConcurrency).toBe(2);
  });

  it("非 429 错误不触发降级", async () => {
    const limiter = createLimiter(2, { cooldownMs: 1000 });

    await limiter(async () => {
      throw new Error("模型调用失败 HTTP 500");
    }).catch(() => null);
    expect(limiter.effectiveConcurrency).toBe(2);

    let active = 0;
    let max = 0;
    const gate = deferred<number>();
    const tasks = [1, 2].map(() =>
      limiter(async () => {
        active += 1;
        max = Math.max(max, active);
        await gate.promise;
        active -= 1;
        return 1;
      }),
    );
    expect(max).toBe(2);
    gate.resolve(1);
    await Promise.all(tasks);
  });

  it("429 降级后排队的任务逐个完成，失败不泄漏名额", async () => {
    let clock = 0;
    const limiter = createLimiter(2, { now: () => clock, cooldownMs: 1000, recoverySuccesses: 99 });

    await limiter(async () => {
      throw new Error("HTTP 429");
    }).catch(() => null);

    const seen: number[] = [];
    const values = await Promise.all(
      [1, 2, 3].map((value) =>
        limiter(async () => {
          seen.push(value);
          return value;
        }),
      ),
    );
    expect(values).toEqual([1, 2, 3]);
    expect(seen).toEqual([1, 2, 3]);
  });

  it("只把 429 / rate limit 类消息判为限流", () => {
    expect(isRateLimitError(new Error("模型调用失败 HTTP 429（deepseek）"))).toBe(true);
    expect(isRateLimitError(new Error("Rate limit exceeded"))).toBe(true);
    expect(isRateLimitError(new Error("too many requests"))).toBe(true);
    expect(isRateLimitError(new Error("模型调用失败 HTTP 500"))).toBe(false);
    expect(isRateLimitError(new Error("错误码 4290 与限流无关"))).toBe(false);
  });
});
