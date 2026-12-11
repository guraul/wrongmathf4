/**
 * 批次进度落盘节流器。
 *
 * `runPage` 的 `onProgress` 是同步回调（转写/求解/复核每个阶段都会调），而写盘是异步的。
 * 每次回调都 `saveBatch` 会让一页写几百次盘；只在整页结束写，前端每 3 秒轮询又始终
 * 只能看到「开始处理」。这里在两者之间取一个节流窗口：高频进度最多每 `intervalMs`
 * 落一次盘，页开始 / 页结束 / 失败用 `saveNow()` 立即落盘。
 *
 * 必须守住的几点：
 * - 所有写入串成一条链，避免并发 `saveBatch` 让旧快照后落盘、覆盖新状态；
 * - `dispose()` 清掉定时器并等待已发起的写入收尾，结束后不再有迟到的进度覆盖最终状态；
 * - 链本身永远保持 resolved：中间某次写入失败不能卡死后续写入，也不能让 `dispose()` 抛；
 * - 普通节流进度保存失败只记日志降级（`onProgress` 是同步回调，接不住 rejection）；
 * - 关键写入（页结束 / 批次终态）用 `saveNow({ critical: true })`，失败会 reject 回调用方，
 *   由上层把批次标 failed——否则磁盘会永远停在 processing，轮询一直显示处理中。
 */

/** 需求要求 5–10 秒，默认取 5 秒 */
export const DEFAULT_PROGRESS_SAVE_INTERVAL_MS = 5_000;

export interface ProgressSaverOptions {
  /** 把当前内存快照写成 batch.json；调用方保证闭包里读到的就是最新 record */
  save: () => Promise<void>;
  /** 节流窗口，默认 5000ms；测试可调小 */
  intervalMs?: number;
  /** 注入时钟，测试用；默认 Date.now */
  now?: () => number;
  /** 注入定时器，测试用；默认全局 setTimeout */
  setTimeout?: (callback: () => void, ms: number) => TimerHandle;
  /** 注入定时器，测试用；默认全局 clearTimeout */
  clearTimeout?: (handle: TimerHandle) => void;
}

/** 定时器句柄类型跟随运行环境（Node 为 Timeout，浏览器为 number） */
export type TimerHandle = ReturnType<typeof setTimeout>;

export interface SaveNowOptions {
  /**
   * 关键写入：页结束 / 批次终态。失败会 reject 回调用方，让上层把批次标 failed。
   * 默认 false——只记日志降级，不进到主流程。
   */
  critical?: boolean;
}

export interface ProgressSaver {
  /** 高频同步回调里调用：按节流窗口决定是否落盘 */
  mark(): void;
  /** 立即落盘（页开始 / 页结束 / 失败）；会取消已排队的定时器 */
  saveNow(options?: SaveNowOptions): Promise<void>;
  /** 停止定时器并等待已排队的写入完成；之后 mark/saveNow 不再落盘 */
  dispose(): Promise<void>;
  /** 已发起的落盘次数，测试用 */
  readonly saveCount: number;
}

export function createProgressSaver(options: ProgressSaverOptions): ProgressSaver {
  const intervalMs = Math.max(0, options.intervalMs ?? DEFAULT_PROGRESS_SAVE_INTERVAL_MS);
  const now = options.now ?? Date.now;
  // 通过调用包裹而不是直接引用全局函数，避免注入点与宿主环境的 this 绑定差异；
  // 默认仍调用全局 setTimeout/clearTimeout，生产行为不变。
  const scheduleTimeout = options.setTimeout ?? ((callback, ms) => setTimeout(callback, ms));
  const cancelTimeout = options.clearTimeout ?? ((handle) => clearTimeout(handle));

  let disposed = false;
  let timer: TimerHandle | null = null;
  let lastSaveAt = now();
  let saveCount = 0;

  // 串行写入链：链本身永远 resolved。单次失败不能阻塞后续写入，
  // 也不能让 dispose() await 到这步时抛错（所以失败在这里被吞成日志）。
  let chain: Promise<void> = Promise.resolve();

  function enqueue(critical: boolean): Promise<void> {
    saveCount += 1;
    lastSaveAt = now();
    const attempt = chain.then(options.save);

    // 链上这一步永远吞掉异常：后续写入照常排队，dispose 也不会因历史失败而抛。
    chain = attempt.catch((error: unknown) => {
      if (!critical) console.error("[worker] 进度落盘失败", error);
    });

    if (!critical) return chain;

    // 关键写入：把这次失败显式交回调用方。返回的 Promise 自己挂 catch，
    // chain 上也挂了 catch，两条消费路径都在，不会产生未处理拒绝。
    return attempt.catch((error: unknown) => {
      console.error("[worker] 关键进度落盘失败", error);
      throw error;
    });
  }

  function clearTimer(): void {
    if (timer !== null) {
      cancelTimeout(timer);
      timer = null;
    }
  }

  function schedule(): void {
    const wait = Math.max(0, intervalMs - (now() - lastSaveAt));
    timer = scheduleTimeout(() => {
      timer = null;
      // dispose 可能刚好发生在定时器回调之前；这里再挡一次，杜绝迟到写入
      if (disposed) return;
      void enqueue(false);
    }, wait);
  }

  return {
    mark(): void {
      if (disposed) return;
      // 已有一个待落盘的定时器：本窗口内的后续进度合并到那一次写入
      if (timer !== null) return;
      if (now() - lastSaveAt >= intervalMs) {
        void enqueue(false);
        return;
      }
      schedule();
    },

    saveNow(options: SaveNowOptions = {}): Promise<void> {
      if (disposed) return chain;
      clearTimer();
      return enqueue(options.critical === true);
    },

    async dispose(): Promise<void> {
      if (!disposed) {
        disposed = true;
        clearTimer();
      }
      await chain;
    },

    get saveCount(): number {
      return saveCount;
    },
  };
}
