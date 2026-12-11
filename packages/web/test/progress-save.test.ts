import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { createProgressSaver, type TimerHandle } from "../lib/progress-save";
import { getBatch, saveBatch, updateBatch, type BatchRecord } from "../lib/store";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface FakeClock {
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => TimerHandle;
  clearTimeout: (handle: TimerHandle) => void;
  advance: (ms: number) => Promise<void>;
  pending: () => number;
}

/**
 * 测试用可控时钟：`advance()` 只按逻辑时间触发已排队的定时器，
 * 不依赖真实耗时，也不修改全局 `setTimeout`/`Date`（避免影响文件 I/O）。
 */
function createFakeClock(): FakeClock {
  let current = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();

  // 让定时器回调里排入的 Promise 链走到真正的 save；文件写入是否完成由测试显式 await。
  const flushMicrotasks = () => new Promise<void>((resolve) => setImmediate(resolve));

  return {
    now: () => current,
    setTimeout(callback, ms) {
      const id = nextId++;
      timers.set(id, { at: current + Math.max(0, ms), callback });
      return id as unknown as TimerHandle;
    },
    clearTimeout(handle) {
      timers.delete(handle as unknown as number);
    },
    async advance(ms) {
      const target = current + ms;
      for (;;) {
        let dueId = 0;
        let dueAt = Number.POSITIVE_INFINITY;
        for (const [id, timer] of timers) {
          if (timer.at <= target && timer.at < dueAt) {
            dueId = id;
            dueAt = timer.at;
          }
        }
        if (dueId === 0) break;
        const due = timers.get(dueId);
        timers.delete(dueId);
        current = dueAt;
        due?.callback();
        await flushMicrotasks();
      }
      current = target;
    },
    pending: () => timers.size,
  };
}

function longPageRecord(): BatchRecord {
  return {
    id: "20261211000000-progress",
    createdAt: "2026-12-11T00:00:00.000Z",
    status: "processing",
    subject: "math",
    mode: "graded",
    pages: [{ file: "01-page.png", name: "长页.png", status: "processing", wrong: 0, questions: 0 }],
    wrong: [],
    log: ["开始处理"],
  };
}

describe("进度节流落盘", () => {
  it("长页处理期间按节流落盘：中途读 batch.json 能看到新进度，最终状态完整", async () => {
    const dir = await mkdtemp(join(tmpdir(), "progress-save-"));
    try {
      const record = longPageRecord();
      await saveBatch(record, dir);

      const clock = createFakeClock();
      const pendingSaves: Promise<void>[] = [];
      const progress = createProgressSaver({
        save: () => {
          const write = saveBatch(record, dir);
          pendingSaves.push(write);
          return write;
        },
        intervalMs: 80,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      });
      await progress.saveNow(); // 页开始立即落盘
      const initialLog = record.log.length;

      let marks = 0;
      let mid: BatchRecord | null = null;
      let midMarks = 0;
      let midSaves = 0;

      // 模拟一页 5–9 分钟的模型调用：高频 onProgress，但写盘要被节流。
      // 逻辑时钟每次推进 5ms，不依赖真实耗时，排除机器负载对窗口边界的影响。
      for (let elapsed = 0; elapsed < 320; elapsed += 5) {
        marks += 1;
        record.log.push(`  页 1：第 ${marks} 次转写进度`);
        progress.mark();
        await clock.advance(5);

        if (mid === null && elapsed + 5 === 170) {
          midMarks = marks;
          midSaves = progress.saveCount;
          await Promise.all(pendingSaves);
          mid = await getBatch(record.id, dir);
        }
      }

      // 中途（尚未结束）就能从磁盘读到内存里已经推进的日志
      expect(mid).not.toBeNull();
      expect(mid?.pages[0]?.status).toBe("processing");
      expect((mid?.log.length ?? 0) > initialLog).toBe(true);
      // 明显少于回调次数：不是每次微小日志都写盘
      expect(midSaves).toBeLessThan(midMarks / 2);
      expect(progress.saveCount).toBeLessThan(marks / 2);

      // 页结束：更新最终状态并立即落盘
      record.pages[0] = { file: "01-page.png", name: "长页.png", status: "done", wrong: 1, questions: 3 };
      record.status = "done";
      record.wrong = [
        {
          id: "q1",
          sequence: 1,
          originalNo: "1",
          kind: "fill",
          stem: "1+1=____",
          figures: [],
          teacherMark: "wrong",
          studentAnswer: "3",
          solverAnswer: "2",
          verdict: "wrong",
          confidence: 1,
          evidence: {},
        } as never,
      ];
      record.log.push("批次完成");

      // 故意留一个待触发的定时器再 saveNow，验证它会被取消而不是覆盖最终状态
      progress.mark();
      await progress.saveNow();
      await progress.dispose();

      const final = await getBatch(record.id, dir);
      expect(final?.status).toBe("done");
      expect(final?.pages[0]).toMatchObject({ status: "done", wrong: 1, questions: 3 });
      expect(final?.wrong).toHaveLength(1);
      expect(final?.log.at(-1)).toContain("批次完成");

      // dispose 之后不再有迟到的写入：推进逻辑时钟也不会再触发定时器
      const settledSaves = progress.saveCount;
      await clock.advance(200);
      await Promise.all(pendingSaves);
      expect(progress.saveCount).toBe(settledSaves);
      expect(clock.pending()).toBe(0);
      expect(await getBatch(record.id, dir)).toEqual(final);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("注入时钟：窗口内多次 mark 只写一次，窗口结束后 mark 立即补写尾部", async () => {
    const clock = createFakeClock();
    let logEntries = 0;
    const savedLogSizes: number[] = [];
    const progress = createProgressSaver({
      save: async () => {
        savedLogSizes.push(logEntries);
      },
      intervalMs: 100,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    // 同一个窗口内连续 10 次 mark：只排一个定时器，不立即写盘
    for (let i = 0; i < 10; i += 1) {
      logEntries += 1;
      progress.mark();
    }
    expect(progress.saveCount).toBe(0);
    expect(clock.pending()).toBe(1);

    await clock.advance(99);
    expect(progress.saveCount).toBe(0);

    // 窗口结束时补写一次，落的是窗口内最后一次 mark 的尾部状态
    await clock.advance(1);
    expect(progress.saveCount).toBe(1);
    expect(savedLogSizes).toEqual([10]);

    // 空闲超过一个窗口后再 mark：立即补写，不再等待新的定时器
    await clock.advance(300);
    logEntries += 1;
    progress.mark();
    expect(progress.saveCount).toBe(2);

    await progress.dispose();
    expect(savedLogSizes).toEqual([10, 11]);
  });

  it("dispose 清掉定时器，之后 mark 不再写盘", async () => {
    const dir = await mkdtemp(join(tmpdir(), "progress-dispose-"));
    try {
      const record = longPageRecord();
      await saveBatch(record, dir);
      const clock = createFakeClock();
      const progress = createProgressSaver({
        save: () => saveBatch(record, dir),
        intervalMs: 20,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      });

      progress.mark(); // 计划 20ms 后落盘
      record.log.push("最终状态");
      await progress.saveNow(); // 取消上面的定时器
      await progress.dispose();

      const count = progress.saveCount;
      progress.mark(); // dispose 后必须是无操作
      await clock.advance(80);
      expect(progress.saveCount).toBe(count);
      expect(clock.pending()).toBe(0);

      const final = await getBatch(record.id, dir);
      expect(final?.log).toContain("最终状态");
      expect(final?.log).not.toContain("迟到的进度");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("并发 saveNow 串行执行，不会同时写同一个文件", async () => {
    const order: number[] = [];
    let active = 0;
    let maxActive = 0;
    let calls = 0;

    const progress = createProgressSaver({
      intervalMs: 0,
      save: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const seq = (calls += 1);
        await delay(10);
        order.push(seq);
        active -= 1;
      },
    });

    // 同时发起三次写入：必须一条链排队，而不是并发写
    void progress.saveNow();
    void progress.saveNow();
    const last = progress.saveNow();
    await last;
    await progress.dispose();

    expect(maxActive).toBe(1);
    expect(order).toEqual([1, 2, 3]);
  });

  it("单次落盘失败不产生未处理拒绝，后续写入照常", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      let calls = 0;
      const progress = createProgressSaver({
        intervalMs: 0,
        save: async () => {
          calls += 1;
          if (calls === 1) throw new Error("磁盘抖动");
        },
      });

      await expect(progress.saveNow()).resolves.toBeUndefined();
      await expect(progress.saveNow()).resolves.toBeUndefined();
      await progress.dispose();

      expect(calls).toBe(2);
      // 失败被吞成日志，不会变成 unhandledRejection
      expect(errors).toHaveBeenCalledOnce();
    } finally {
      errors.mockRestore();
    }
  });

  it("关键落盘失败 reject，之后链仍能继续写且 dispose 不抛", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      let calls = 0;
      const progress = createProgressSaver({
        intervalMs: 0,
        save: async () => {
          calls += 1;
          if (calls === 2) throw new Error("磁盘抖动");
        },
      });

      await expect(progress.saveNow()).resolves.toBeUndefined();
      // 关键写入（页结束 / 批次终态）必须把失败交回调用方
      await expect(progress.saveNow({ critical: true })).rejects.toThrow("磁盘抖动");
      // 之前吞掉的是链上的失败，不能妨碍后续关键写入
      await expect(progress.saveNow({ critical: true })).resolves.toBeUndefined();
      await expect(progress.dispose()).resolves.toBeUndefined();

      expect(calls).toBe(3);
    } finally {
      errors.mockRestore();
    }
  });

  it("终态写失败传播后能把批次标 failed，不会永远停在 processing", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const dir = await mkdtemp(join(tmpdir(), "progress-critical-"));
    try {
      const record = longPageRecord();
      await saveBatch(record, dir);

      let failNext = false;
      const progress = createProgressSaver({
        intervalMs: 0,
        save: async () => {
          if (failNext) {
            failNext = false;
            throw new Error("磁盘已满");
          }
          await saveBatch(record, dir);
        },
      });

      // 模拟 runBatchBody 收尾：内存里已是 done，但终态落盘失败
      record.pages[0] = { file: "01-page.png", name: "长页.png", status: "done", wrong: 0, questions: 3 };
      record.status = "done";
      failNext = true;

      // 模拟 pump 的 catch：关键写入失败 → updateBatch 把批次标 failed
      await progress.saveNow({ critical: true }).catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        await updateBatch(
          record.id,
          (current) => {
            current.status = "failed";
            current.error = message;
          },
          dir,
        );
      });
      await progress.dispose();

      const final = await getBatch(record.id, dir);
      expect(final?.status).toBe("failed");
      expect(final?.error).toContain("磁盘已满");
    } finally {
      errors.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
