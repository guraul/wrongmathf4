/**
 * Next 的启动钩子：只跑一次，用来做「进程级」的初始化。
 *
 * 目前只做一件事：接回被重启打断的批次（内存队列在重启后就没了）。
 */
export async function register(): Promise<void> {
  // 只在 Node 运行时跑；Edge 运行时没有文件系统，也没有 worker
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { recoverStuck } = await import("./lib/worker");
  await recoverStuck();
}
