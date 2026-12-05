import { describe, expect, it } from "vitest";

import { groupSubQuestions, mergeSubQuestions } from "../src/render/merge.js";
import { Question } from "../src/schema.js";

const SHARED = "爷爷用篱笆靠墙围了一个梯形农场（如图 1），面积为 300m²，高为 20m。";

function question(originalNo: string, stem: string): Question {
  return Question.parse({
    id: originalNo,
    originalNo,
    sequence: 1,
    kind: "geometry",
    stem,
    figures: [],
    teacherMark: "wrong",
    studentAnswer: "1",
    solverAnswer: "2",
    verdict: "wrong",
    confidence: 1,
    evidence: {},
  });
}

describe("小问分组（答案页用）", () => {
  it("合并后的题带原始下标，答案页据此取讲解", () => {
    const groups = groupSubQuestions([
      question("1", "单独一道"),
      question("3.(7)①", `${SHARED}① 围出篱笆要多少米。`),
      question("3.(7)②", `${SHARED}② 扩建后面积是多少。`),
    ]);
    expect(groups.map((g) => g.indices)).toEqual([[0], [1, 2]]);
    expect(groups[1]?.question.originalNo).toBe("3.(7)");
    expect(groups[1]?.question.stem).toContain("①");
    expect(groups[1]?.question.stem).toContain("②");
  });

  it("mergeSubQuestions 与分组结果一致", () => {
    const input = [
      question("3.(7)①", `${SHARED}① 围出篱笆要多少米。`),
      question("3.(7)②", `${SHARED}② 扩建后面积是多少。`),
    ];
    expect(mergeSubQuestions(input).map((q) => q.originalNo)).toEqual(
      groupSubQuestions(input).map((g) => g.question.originalNo),
    );
  });
});
