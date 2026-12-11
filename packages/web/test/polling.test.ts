import { describe, expect, it } from "vitest";

import {
  createPollRunner,
  createRequestGuard,
  hasActiveStatus,
  isActiveStatus,
} from "../lib/polling";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("轮询状态判断", () => {
  it("只有 queued / processing 算活动批次", () => {
    expect(isActiveStatus("queued")).toBe(true);
    expect(isActiveStatus("processing")).toBe(true);
    expect(isActiveStatus("done")).toBe(false);
    expect(isActiveStatus("failed")).toBe(false);
    expect(isActiveStatus("unknown")).toBe(false);
  });

  it("列表里没有任何活动批次就停止轮询", () => {
    expect(hasActiveStatus([])).toBe(false);
    expect(hasActiveStatus([{ status: "done" }, { status: "failed" }])).toBe(false);
    expect(hasActiveStatus([{ status: "done" }, { status: "queued" }])).toBe(true);
    expect(hasActiveStatus([{ status: "processing" }])).toBe(true);
  });
});

describe("请求序号保护", () => {
  it("只有最新一次 begin 的 token 是当前 token", () => {
    const guard = createRequestGuard();
    const first = guard.begin();
    const second = guard.begin();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
  });

  it("invalidate 后旧 token 全部作废", () => {
    const guard = createRequestGuard();
    const token = guard.begin();
    guard.invalidate();
    expect(guard.isCurrent(token)).toBe(false);
  });
});

describe("轮询请求去重与乱序保护", () => {
  it("在飞请求会复用，不会并发打两次", async () => {
    const gate = deferred();
    let calls = 0;
    const runner = createPollRunner(async () => {
      calls += 1;
      await gate.promise;
    });

    const first = runner.run();
    const second = runner.run();
    expect(second).toBe(first);
    expect(calls).toBe(1);

    gate.resolve();
    await first;
    expect(runner.running).toBe(false);
  });

  it("慢的旧响应晚到也不能覆盖新请求结果", async () => {
    const gates = [deferred(), deferred()];
    let calls = 0;
    const landed: number[] = [];
    const runner = createPollRunner(async (isCurrent) => {
      const id = calls;
      calls += 1;
      await gates[id]!.promise;
      if (isCurrent()) landed.push(id);
    });

    const oldRequest = runner.run();
    const newRequest = runner.run(true);

    // 新请求先回：允许落地
    gates[1]!.resolve();
    await newRequest;
    expect(landed).toEqual([1]);

    // 旧请求后回：token 已过期，必须丢弃
    gates[0]!.resolve();
    await oldRequest;
    expect(landed).toEqual([1]);
  });

  it("身份切换后旧响应直接丢弃", async () => {
    const gate = deferred();
    let landed = false;
    const runner = createPollRunner(async (isCurrent) => {
      await gate.promise;
      if (isCurrent()) landed = true;
    });

    const request = runner.run();
    runner.invalidate();
    gate.resolve();
    await request;
    expect(landed).toBe(false);
  });
});
