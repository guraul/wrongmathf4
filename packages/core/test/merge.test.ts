import { describe, expect, it } from "vitest";

import { mergeSubQuestions } from "../src/render/merge.js";
import { Question } from "../src/schema.js";

const SHARED = "爷爷用篱笆靠墙围了一个梯形农场（如图 1），面积为 300m²，高为 20m。";

function question(originalNo: string, stem: string): Question {
  return Question.parse({
    id: originalNo,
    originalNo,
    sequence: 1,
    kind: "geometry",
    stem,
    figures: [{ type: "cards", values: ["1"] }],
    teacherMark: "wrong",
    studentAnswer: "1",
    solverAnswer: "2",
    verdict: "wrong",
    confidence: 1,
    evidence: {},
  });
}

describe("带圈小问合并", () => {
  it("①② 共用题干时合成一道题，题干保留两个小问，图形只留一份", () => {
    const merged = mergeSubQuestions([
      question("3.(7)①", `${SHARED}① 围出这个梯形农场需要篱笆 ___ m。`),
      question("3.(7)②", `${SHARED}② 扩建后等腰梯形面积为 ___ m²。`),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.originalNo).toBe("3.(7)");
    expect(merged[0]?.stem).toContain("①");
    expect(merged[0]?.stem).toContain("②");
    expect(merged[0]?.stem).toContain("篱笆");
    expect(merged[0]?.stem).toContain("等腰梯形");
    expect(merged[0]?.figures).toHaveLength(1);
  });

  it("（1）（2）并列小题不合并", () => {
    const merged = mergeSubQuestions([
      question("四.2（1）", "选择（在括号里填上正确答案前的字母）（1）如果 12<a<19，那么 a 可能是（ ）。"),
      question("四.2（2）", "选择（在括号里填上正确答案前的字母）（2）一个三角形和一个平行四边形面积相等（ ）。"),
    ]);
    expect(merged).toHaveLength(2);
  });

  it("题干只共享很短前缀时不合并", () => {
    const merged = mergeSubQuestions([
      question("3.(1)①", "如图，求（1）面积。"),
      question("3.(1)②", "如图，求（2）周长。"),
    ]);
    expect(merged).toHaveLength(2);
  });

  it("不同大题的同号小问不合并", () => {
    const merged = mergeSubQuestions([
      question("3.(7)①", `${SHARED}① 第一问。`),
      question("4.(7)②", `${SHARED}② 第二问。`),
    ]);
    expect(merged).toHaveLength(2);
  });
});
