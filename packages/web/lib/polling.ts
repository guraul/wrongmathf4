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
