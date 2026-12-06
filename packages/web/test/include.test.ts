import { describe, expect, it } from "vitest";

import { applyIncluded } from "../lib/include";
import type { BatchRecord } from "../lib/store";

function batch(overrides: Partial<BatchRecord> = {}): BatchRecord {
  return {
    id: "20261206000000-test",
    createdAt: "2026-12-06T00:00:00.000Z",
    status: "done",
    subject: "english",
    mode: "graded",
    pages: [],
    wrong: [
      {
        id: "q1",
        sequence: 1,
        originalNo: "II.1",
        kind: "fill",
        stem: "take",
        figures: [],
        teacherMark: "annotated",
        studentAnswer: "take",
        solverAnswer: "are taking",
        verdict: "wrong",
        confidence: 0.8,
        evidence: {},
      } as never,
    ],
    explanations: [null],
    animations: [null],
    excluded: [
      {
        id: "q2",
        sequence: 2,
        originalNo: "II.8",
        kind: "fill",
        stem: "tradition",
        figures: [],
        teacherMark: "annotated",
        studentAnswer: "traditional",
        solverAnswer: "traditional",
        verdict: "right",
        confidence: 0.6,
        evidence: { reason: "红笔更正读成学生答案" },
      } as never,
      {
        id: "q3",
        sequence: 3,
        originalNo: "VI.2",
        kind: "fill",
        stem: "temperature",
        figures: [],
        teacherMark: "annotated",
        studentAnswer: "temperatures",
        solverAnswer: "temperature",
        verdict: "unknown",
        confidence: 0.4,
        evidence: { reason: "听力题" },
      } as never,
    ],
    log: [],
    ...overrides,
  };
}

describe("疑似错题勾选加入复刻卷", () => {
  it("勾选一道：从 excluded 移到 wrong，讲解补 null 占位", () => {
    const record = batch();
    const result = applyIncluded(record, [0]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.moved).toBe(1);
    expect(result.batch.wrong).toHaveLength(2);
    expect(result.batch.wrong[1]?.originalNo).toBe("II.8");
    expect(result.batch.excluded?.map((q) => q.originalNo)).toEqual(["VI.2"]);
    expect(result.batch.explanations).toEqual([null, null]);
    expect(result.batch.animations).toEqual([null, null]);
    expect(result.batch.log.at(-1)).toContain("人工确认 1 道");
  });

  it("勾选多道且重复下标只算一次", () => {
    const result = applyIncluded(batch(), [1, 1, 0]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.moved).toBe(2);
    expect(result.batch.wrong).toHaveLength(3);
    expect(result.batch.excluded).toHaveLength(0);
  });

  it("没勾选/下标越界/非整数一律拒绝", () => {
    expect(applyIncluded(batch(), [])).toMatchObject({ ok: false, status: 400 });
    expect(applyIncluded(batch(), [5])).toMatchObject({ ok: false, status: 400 });
    expect(applyIncluded(batch(), [0.5])).toMatchObject({ ok: false, status: 400 });
    expect(applyIncluded(batch(), "0")).toMatchObject({ ok: false, status: 400 });
  });

  it("处理中的批次拒绝确认", () => {
    expect(applyIncluded(batch({ status: "processing" }), [0])).toMatchObject({ ok: false, status: 409 });
  });

  it("没有 excluded 字段时安全拒绝", () => {
    expect(applyIncluded(batch({ excluded: undefined }), [0])).toMatchObject({ ok: false, status: 400 });
  });
});
