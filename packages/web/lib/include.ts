import type { BatchRecord } from "./store";

export type IncludeResult =
  | { ok: true; batch: BatchRecord; moved: number }
  | { ok: false; error: string; status: number };

/**
 * 把「疑似错题」里勾选的题（`batch.excluded` 的下标）移进 `wrong`。
 *
 * 纯函数，便于测试：不做 IO，只改传入批次对象并返回结果。
 * 讲解/动画数组与 wrong 同序，新加入的题补 null 占位。
 */
export function applyIncluded(batch: BatchRecord, indices: unknown): IncludeResult {
  if (batch.status === "queued" || batch.status === "processing") {
    return { ok: false, error: "批次还在处理中，等它跑完再确认", status: 409 };
  }
  if (!Array.isArray(indices) || indices.length === 0) {
    return { ok: false, error: "没有勾选任何题目", status: 400 };
  }
  const excluded = batch.excluded ?? [];
  const picked = [...new Set(indices)];
  for (const index of picked) {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= excluded.length) {
      return { ok: false, error: "题目下标不合法", status: 400 };
    }
  }
  const chosen = new Set(picked as number[]);
  const moved = excluded.filter((_, index) => chosen.has(index));
  const remaining = excluded.filter((_, index) => !chosen.has(index));

  batch.wrong = [...batch.wrong, ...moved];
  batch.excluded = remaining;
  if (batch.explanations !== undefined) {
    batch.explanations = [...batch.explanations, ...moved.map(() => null)];
  }
  if (batch.animations !== undefined) {
    batch.animations = [...batch.animations, ...moved.map(() => null)];
  }
  batch.log.push(`人工确认 ${moved.length} 道疑似错题为错题，已重新生成复刻卷`);

  return { ok: true, batch, moved: moved.length };
}
