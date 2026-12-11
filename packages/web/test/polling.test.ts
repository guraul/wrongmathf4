import { describe, expect, it } from "vitest";

import {
  createPollMachine,
  createPollRunner,
  createRequestGuard,
  hasActiveStatus,
  isActiveStatus,
  type PollOutcome,
  type PollScheduler,
} from "../lib/polling";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** 让 load 的 await 链和状态机 finally 里的 schedule 都跑完 */
async function flushAsync(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

/** 手动时钟：测试里显式决定「下一次定时器什么时候响」，不依赖真实时间。 */
function createManualScheduler() {
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; delay: number }>();

  const scheduler: PollScheduler = {
    set(fn, delay) {
      const id = nextId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clear(handle) {
      timers.delete(handle as number);
    },
  };

  return {
    scheduler,
    get delays() {
      return [...timers.values()].map((timer) => timer.delay);
    },
    get size() {
      return timers.size;
    },
    /** 触发当前挂着的定时器，并等异步取数落地 */
    async fire() {
      const due = [...timers.values()];
      timers.clear();
      for (const timer of due) timer.fn();
      await flushAsync();
    },
  };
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

describe("受控重试状态机", () => {
  it("首拉失败后按慢速重试，成功后拿到稳定状态就停", async () => {
    const clock = createManualScheduler();
    const outcomes: PollOutcome[] = ["retry", "ok"];
    let calls = 0;

    const machine = createPollMachine({
      load: async () => outcomes[calls++] ?? "ok",
      intervalMs: 3000,
      retryMs: 10000,
      scheduler: clock.scheduler,
    });

    machine.start();
    await flushAsync();

    expect(calls).toBe(1);
    expect(machine.unsettled).toBe(true);
    // 失败后走慢速重试，而不是每 3 秒打一次
    expect(clock.delays).toEqual([10000]);

    await clock.fire();

    expect(calls).toBe(2);
    expect(machine.unsettled).toBe(false);
    // 成功且没有活动批次 → 不再挂定时器
    expect(clock.size).toBe(0);
  });

  it("有活动批次时按正常间隔轮询，跑完后停止", async () => {
    const clock = createManualScheduler();
    const machine = createPollMachine({
      load: async () => "ok",
      intervalMs: 3000,
      retryMs: 10000,
      scheduler: clock.scheduler,
    });

    machine.setActive(true);
    machine.start();
    await flushAsync();

    expect(clock.delays).toEqual([3000]);

    await clock.fire();
    expect(clock.delays).toEqual([3000]);

    // 页面把 done/failed 同步进来 → 停表
    machine.setActive(false);
    expect(clock.size).toBe(0);
  });

  it("上传成功但 refresh 失败时继续重试，新批次出现并跑完后停止", async () => {
    const clock = createManualScheduler();
    let uploaded = false;
    let visible: Array<{ id: string; status: string }> = [];
    let failNext = false;
    let calls = 0;

    const machine = createPollMachine({
      load: async () => {
        calls += 1;
        if (failNext) {
          failNext = false;
          return "retry";
        }
        // 上传前是空列表；上传后服务端已经落盘，第一次成功取数就能看到新批次
        if (uploaded && visible.length === 0) visible = [{ id: "new-batch", status: "queued" }];
        return "ok";
      },
      intervalMs: 3000,
      retryMs: 10000,
      scheduler: clock.scheduler,
    });

    // 初次加载：空列表，稳定后停
    machine.start();
    await flushAsync();
    expect(machine.unsettled).toBe(false);
    expect(clock.size).toBe(0);

    // 上传成功，紧接着的 refresh 失败
    uploaded = true;
    failNext = true;
    await machine.refresh({ pending: true });
    await flushAsync();

    expect(calls).toBe(2);
    expect(visible).toEqual([]);
    expect(machine.unsettled).toBe(true);
    expect(clock.delays).toEqual([10000]);

    // 慢速重试成功，新批次出现（queued）→ 页面同步 active=true
    await clock.fire();
    expect(calls).toBe(3);
    expect(visible).toEqual([{ id: "new-batch", status: "queued" }]);
    expect(machine.unsettled).toBe(false);
    machine.setActive(true);
    expect(clock.delays).toEqual([3000]);

    // 再拉一次：批次完成，页面同步 active=false → 停止
    visible = [{ id: "new-batch", status: "done" }];
    await clock.fire();
    expect(calls).toBe(4);
    machine.setActive(false);
    expect(clock.size).toBe(0);
    expect(machine.unsettled).toBe(false);
  });

  it("404 等终止结果不再重试", async () => {
    const clock = createManualScheduler();
    let calls = 0;
    const machine = createPollMachine({
      load: async () => {
        calls += 1;
        return "stop";
      },
      scheduler: clock.scheduler,
    });

    machine.start();
    await flushAsync();

    expect(calls).toBe(1);
    expect(machine.stopped).toBe(true);
    expect(machine.unsettled).toBe(false);
    expect(clock.size).toBe(0);
  });

  it("卸载后晚到的旧响应不会再排下一次", async () => {
    const clock = createManualScheduler();
    const gate = deferred();
    let finished = false;

    const machine = createPollMachine({
      load: async () => {
        await gate.promise;
        finished = true;
        return "retry";
      },
      scheduler: clock.scheduler,
    });

    machine.start();
    machine.stop();
    gate.resolve();
    await flushAsync();

    expect(finished).toBe(true);
    expect(machine.stopped).toBe(true);
    expect(clock.size).toBe(0);
  });
});

describe("受控重试状态机的异常路径", () => {
  it("load 同步抛错按失败处理，不会卡在「在飞」状态", async () => {
    const clock = createManualScheduler();
    let calls = 0;

    const machine = createPollMachine({
      load: (): Promise<PollOutcome> => {
        calls += 1;
        if (calls === 1) throw new Error("boom");
        return Promise.resolve("ok");
      },
      retryMs: 10000,
      scheduler: clock.scheduler,
    });

    machine.start();
    await flushAsync();

    expect(machine.running).toBe(false);
    expect(machine.unsettled).toBe(true);
    expect(clock.delays).toEqual([10000]);

    await clock.fire();
    expect(machine.unsettled).toBe(false);
    expect(clock.size).toBe(0);
  });

  it("强制 refresh 后旧响应晚到不能写状态，也不能重复排表", async () => {
    const clock = createManualScheduler();
    const gates = [deferred(), deferred()];
    let calls = 0;
    const landed: string[] = [];

    const machine = createPollMachine({
      load: async (isCurrent) => {
        const id = calls++;
        await gates[id]!.promise;
        if (isCurrent()) landed.push(id === 0 ? "old" : "new");
        return "ok";
      },
      intervalMs: 3000,
      retryMs: 10000,
      scheduler: clock.scheduler,
    });

    machine.setActive(true);
    machine.start();
    const forced = machine.refresh();

    // 新请求先回：允许落地并排下一次
    gates[1]!.resolve();
    await forced;
    await flushAsync();
    expect(landed).toEqual(["new"]);
    expect(clock.delays).toEqual([3000]);

    // 旧请求后回：token 已过期，不能改状态也不能再排一个定时器
    gates[0]!.resolve();
    await flushAsync();
    expect(landed).toEqual(["new"]);
    expect(clock.delays).toEqual([3000]);
  });
});
