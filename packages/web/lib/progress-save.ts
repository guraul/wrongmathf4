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
 * - 保存失败只记日志，绝不把 Promise rejection 抛回 `onProgress`（同步回调接不住）。
 */

/** 需求要求 5–10 秒，默认取 5 秒 */
export const DEFAULT_PROGRESS_SAVE_INTERVAL_MS = 5_000;

export interface ProgressSaverOptions {
  /** 把当前内存快照写成 batch.json；调用方保证闭包里读到的就是最新 record */
  save: () => Promise<void>;
  /** 节流窗口，默认 5000ms；测试可调小 */
  intervalMs?: number;
  /** 注入时钟，测试用 */
  now?: () => number;
}

export interface ProgressSaver {
  /** 高频同步回调里调用：按节流窗口决定是否落盘 */
  mark(): void;
  /** 立即落盘（页开始 / 页结束 / 失败）；会取消已排队的定时器 */
  saveNow(): Promise<void>;
  /** 停止定时器并等待已排队的写入完成；之后 mark/saveNow 不再落盘 */
  dispose(): Promise<void>;
  /** 已发起的落盘次数，测试用 */
  readonly saveCount: number;
}

export function createProgressSaver(options: ProgressSaverOptions): ProgressSaver {
  const intervalMs = Math.max(0, options.intervalMs ?? DEFAULT_PROGRESS_SAVE_INTERVAL_MS);
  const now = options.now ?? Date.now;

  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSaveAt = now();
  let saveCount = 0;

  // 串行写入链：每一步都吞掉异常，链本身永远是 resolved
  let chain: Promise<void> = Promise.resolve();

  function enqueue(): Promise<void> {
    saveCount += 1;
    lastSaveAt = now();
    chain = chain
      .then(options.save)
      .catch((error: unknown) => {
        console.error("[worker] 进度落盘失败", error);
      });
    return chain;
  }

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function schedule(): void {
    const wait = Math.max(0, intervalMs - (now() - lastSaveAt));
    timer = setTimeout(() => {
      timer = null;
      // dispose 可能刚好发生在定时器回调之前；这里再挡一次，杜绝迟到写入
      if (disposed) return;
      void enqueue();
    }, wait);
  }

  return {
    mark(): void {
      if (disposed) return;
      // 已有一个待落盘的定时器：本窗口内的后续进度合并到那一次写入
      if (timer !== null) return;
      if (now() - lastSaveAt >= intervalMs) {
        void enqueue();
        return;
      }
      schedule();
    },

    saveNow(): Promise<void> {
      if (disposed) return chain;
      clearTimer();
      return enqueue();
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
