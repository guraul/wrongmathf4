/**
 * 轮询门控与请求保护。
 *
 * 首页/批次页以前每 3 秒无条件拉一次，批次跑完也停不下来；慢响应晚到还会把
 * 新状态覆盖回旧状态。这里把判断做成纯函数，页面只负责取数和 setState。
 */

/** 只有排队/处理中才需要继续轮询；done / failed / 未知状态一律停。 */
export function isActiveStatus(status: string): boolean {
  return status === "queued" || status === "processing";
}

export function hasActiveStatus(items: readonly { status: string }[]): boolean {
  return items.some((item) => isActiveStatus(item.status));
}

type PollToken = object;

/** 序号保护：只允许最新一次请求的响应落地。 */
export interface RequestGuard {
  begin(): PollToken;
  isCurrent(token: PollToken): boolean;
  /** 作废所有在飞请求（切换学科/批次、手动刷新前用） */
  invalidate(): void;
}

export function createRequestGuard(): RequestGuard {
  let current: PollToken | null = null;
  return {
    begin() {
      current = {};
      return current;
    },
    isCurrent(token) {
      return token === current;
    },
    invalidate() {
      current = null;
    },
  };
}

export interface PollRunner {
  /**
   * 跑一次取数。默认复用在飞请求（去重）；`force` 会作废旧请求并立即开新的，
   * 旧响应即使晚到也会被 `isCurrent()` 判定为过期。
   */
  run(force?: boolean): Promise<void>;
  /** 作废在飞请求，通常用在身份切换或手动动作之后 */
  invalidate(): void;
  readonly running: boolean;
}

/** 一次取数的结果：成功、可重试的失败、或终止（404 等）。 */
export type PollOutcome = "ok" | "retry" | "stop";

export interface PollScheduler {
  set(fn: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

const defaultScheduler: PollScheduler = {
  set: (fn, delayMs) => globalThis.setTimeout(fn, delayMs),
  clear: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface PollMachineOptions {
  /** 取数；成功返回 ok，暂时失败返回 retry，404 等终止态返回 stop。抛错按 retry 处理。 */
  load: (isCurrent: () => boolean) => Promise<PollOutcome>;
  /** 存在 queued/processing 时的正常间隔 */
  intervalMs?: number;
  /** 首拉未成功 / 上次失败 / 上传待确认时的重试间隔，故意更慢，避免恢复错误时打满 */
  retryMs?: number;
  scheduler?: PollScheduler;
}

/**
 * 受控轮询状态机。
 *
 * 只要「还没成功加载过」「上次加载失败」或「上传/手动动作后有待确认的新数据」，
 * 就按 `retryMs` 慢速重试；拿到一次成功结果后才允许按 `intervalMs` 正常轮询，
 * 稳定到 done/failed（`active=false`）时彻底停下。
 *
 * 404 等终止结果会 `stop()`，组件卸载/学科切换也走 `stop()`，旧响应一律作废。
 */
export interface PollMachine {
  /** 立即拉一次并开始调度；重复调用无副作用 */
  start(): void;
  /** 组件卸载/身份切换：作废在飞请求并清掉定时器 */
  stop(): void;
  /** 页面把 queued/processing 同步进来；false 且已稳定时停止调度 */
  setActive(active: boolean): void;
  /** 强制立即重拉；pending=true 表示这次结果必须成功才算数（上传/手动动作） */
  refresh(options?: { pending?: boolean }): Promise<void>;
  readonly unsettled: boolean;
  readonly stopped: boolean;
  readonly running: boolean;
}

export function createPollMachine({
  load,
  intervalMs = 3000,
  retryMs = 10000,
  scheduler = defaultScheduler,
}: PollMachineOptions): PollMachine {
  const guard = createRequestGuard();
  let active = false;
  let started = false;
  let stopped = false;
  /** 至少成功加载过一次；失败或待确认都不算稳定 */
  let loaded = false;
  let failed = false;
  let pending = false;
  let inFlight: Promise<void> | null = null;
  let timer: unknown = null;

  function clearTimer(): void {
    if (timer !== null) {
      scheduler.clear(timer);
      timer = null;
    }
  }

  function nextDelay(): number | null {
    if (stopped) return null;
    // 未稳定时优先慢速重试，直到一次成功把状态落稳
    if (!loaded || failed || pending) return retryMs;
    if (active) return intervalMs;
    return null;
  }

  function schedule(): void {
    clearTimer();
    // 在飞请求结束时还会再排一次，避免同时挂两个定时器
    if (stopped || !started || inFlight !== null) return;
    const delay = nextDelay();
    if (delay === null) return;
    timer = scheduler.set(() => {
      timer = null;
      void run(false);
    }, delay);
  }

  function run(force: boolean): Promise<void> {
    if (stopped) return Promise.resolve();
    if (!force && inFlight !== null) return inFlight;

    clearTimer();
    const token = guard.begin();

    // 先把 inFlight 挂上再开始取数：即使 load 同步抛错，也不会留下一个
    // 永远清不掉的「在飞」状态。
    let settle!: () => void;
    const task = new Promise<void>((resolve) => {
      settle = resolve;
    });
    inFlight = task;

    void (async () => {
      let outcome: PollOutcome = "retry";
      try {
        outcome = await load(() => guard.isCurrent(token));
      } catch {
        outcome = "retry";
      }

      // 过期响应（身份切换 / 更新的强制请求）不能改状态，也不能清掉新的 inFlight
      if (guard.isCurrent(token)) {
        if (outcome === "stop") {
          loaded = true;
          failed = false;
          pending = false;
          stopped = true;
        } else if (outcome === "ok") {
          loaded = true;
          failed = false;
          pending = false;
        } else {
          failed = true;
        }

        inFlight = null;
        schedule();
      }

      settle();
    })();

    return task;
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      void run(true);
    },
    stop() {
      stopped = true;
      clearTimer();
      guard.invalidate();
      inFlight = null;
    },
    setActive(next) {
      if (active === next) return;
      active = next;
      schedule();
    },
    refresh(options) {
      if (stopped) return Promise.resolve();
      if (options?.pending === true) pending = true;
      return run(true);
    },
    get unsettled() {
      return !loaded || failed || pending;
    },
    get stopped() {
      return stopped;
    },
    get running() {
      return inFlight !== null;
    },
  };
}

/**
 * @param load 取数函数；await 之后必须用 `isCurrent()` 判断能否写状态。
 */
export function createPollRunner(load: (isCurrent: () => boolean) => Promise<void>): PollRunner {
  const guard = createRequestGuard();
  let inFlight: Promise<void> | null = null;

  function run(force = false): Promise<void> {
    if (!force && inFlight !== null) return inFlight;

    const token = guard.begin();
    const task = (async () => {
      try {
        await load(() => guard.isCurrent(token));
      } catch {
        // 网络抖动保持当前画面，等下一轮或页面重新可见时再试
      } finally {
        if (guard.isCurrent(token)) inFlight = null;
      }
    })();
    inFlight = task;
    return task;
  }

  return {
    run,
    invalidate() {
      guard.invalidate();
      inFlight = null;
    },
    get running() {
      return inFlight !== null;
    },
  };
}
