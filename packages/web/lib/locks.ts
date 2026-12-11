/**
 * 进程内异步串行锁：同一个 key 的任务排队执行，不同 key 互不影响。
 *
 * 挂 globalThis：Next 会按路由打多份模块，普通模块级 Map 在每份里都是独立的，
 * 不挂全局等于没锁（题库/批次写入都会退化成并发读改写）。
 */
const globalForLocks = globalThis as unknown as {
  __wrongmathLocks?: Map<string, Promise<unknown>>;
};

export function withLock<T>(key: string, task: () => Promise<T> | T): Promise<T> {
  const chains = (globalForLocks.__wrongmathLocks ??= new Map());
  const tail = chains.get(key) ?? Promise.resolve();
  const run = tail.then(task, task);
  // 链尾只保留「是否结束」，避免持有上一个任务的返回值造成泄漏
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, settled);
  void settled.then(() => {
    if (chains.get(key) === settled) chains.delete(key);
  });
  return run;
}
