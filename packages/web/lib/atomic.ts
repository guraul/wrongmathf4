import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";

/**
 * 原子写文本文件：先写唯一临时文件，再 rename 覆盖目标。
 *
 * 临时文件名带 PID + UUID，避免并发写同一目标时争用同一个 `.tmp`。
 * 读方要么看到旧文件、要么看到新文件，不会读到半截 JSON。
 */
export async function writeFileAtomic(target: string, contents: string): Promise<void> {
  const temp = `${target}.${process.pid}-${randomUUID()}.tmp`;
  try {
    await writeFile(temp, contents, "utf8");
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}
