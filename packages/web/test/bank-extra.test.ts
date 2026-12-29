import { describe, expect, it } from "vitest";

import type { Question } from "@wrongmath/core";

import { resolveExtraQuestions } from "../lib/bank";
import type { BatchAllQuestions } from "../lib/store";

function question(originalNo: string, stem: string): Question {
  return {
    id: "q1",
    sequence: 1,
    originalNo,
    kind: "short",
    stem,
    figures: [],
    teacherMark: "none",
    studentAnswer: null,
    solverAnswer: "24",
    verdict: "right",
    confidence: 0.9,
    evidence: {},
  };
}

const groups: BatchAllQuestions[] = [
  {
    page: 2,
    name: "page-2.jpg",
    questions: [question("（3）①", "汇率①"), question("（4）", "发射塔架"), question("（5）", "天然气")],
  },
];

describe("补录未判错题解析", () => {
  it("按页号和页内下标取题", () => {
    const result = resolveExtraQuestions(groups, [{ page: 2, index: 1 }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.questions.map((q) => q.stem)).toEqual(["发射塔架"]);
  });

  it("重复的引用只取一次", () => {
    const result = resolveExtraQuestions(groups, [
      { page: 2, index: 1 },
      { page: 2, index: 1 },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.questions).toHaveLength(1);
  });

  it("旧批次没有全部题目时给出提示", () => {
    const result = resolveExtraQuestions(undefined, [{ page: 2, index: 0 }]);
    expect(result).toEqual({ ok: false, error: "这个批次没有保存全部识别题目（旧批次），重新跑一次批次后再补录" });
  });

  it("非法引用、缺页、越界都报错", () => {
    expect(resolveExtraQuestions(groups, "bad")).toMatchObject({ ok: false });
    expect(resolveExtraQuestions(groups, [{ page: 0, index: 0 }])).toMatchObject({ ok: false });
    expect(resolveExtraQuestions(groups, [{ page: 2, index: -1 }])).toMatchObject({ ok: false });
    expect(resolveExtraQuestions(groups, [{ page: 9, index: 0 }])).toMatchObject({ ok: false });
    expect(resolveExtraQuestions(groups, [{ page: 2, index: 9 }])).toMatchObject({ ok: false });
  });
});
