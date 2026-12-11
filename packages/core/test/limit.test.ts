import { describe, expect, it } from "vitest";
import { createLimiter, mapWithLimit } from "../src/util/limit.js";

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
