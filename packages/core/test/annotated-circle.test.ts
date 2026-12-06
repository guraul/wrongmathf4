import { describe, expect, it } from "vitest";

import { buildQuestions } from "../src/judge/pipeline.js";
import type { RawPage } from "../src/vlm/parse.js";
import { decide } from "../src/judge/verdict.js";
import { englishProfile, mathProfile } from "../src/subject/index.js";

function raw(overrides: Partial<RawPage["questions"][number]> = {}): RawPage["questions"][number] {
  return {
    originalNo: "1",
    kind: "fill",
    stem: "He ____ (drink) more water.",
    figures: [],
    teacherMark: "annotated",
    markBox: null,
    studentAnswer: "drinks",
    annotationError: false,
    markNote: "圈了 drinks",
    subjective: false,
    ...overrides,
  };
}

describe("英语：红圈算错（annotatedAsWrong）", () => {
  it("英语 annotated 直接判错，即使复核说没发现错误", () => {
    const result = decide({
      teacherMark: "annotated",
      subjective: false,
      studentAnswer: "drinks",
      solverAnswer: "drink",
      rules: [],
      annotationError: false,
      annotatedAsWrong: true,
    });
    expect(result.verdict).toBe("wrong");
    expect(result.evidence.reason).toContain("红圈");
  });

  it("数学保持原规则：annotated + 复核未发现错误 → right", () => {
    const result = decide({
      teacherMark: "annotated",
      subjective: false,
      studentAnswer: "drinks",
      solverAnswer: "drinks",
      rules: [],
      annotationError: false,
    });
    expect(result.verdict).toBe("right");
  });

  it("buildQuestions 把学科开关透传下去", () => {
    const page: RawPage = { questions: [raw()] };
    const english = buildQuestions({
      page,
      solver: new Map([["1", "drink"]]),
      foundClusters: 0,
      redVerifiedMarks: 0,
      mode: "graded",
      compare: englishProfile.compareAnswers,
      annotatedAsWrong: englishProfile.annotatedAsWrong,
    });
    const math = buildQuestions({
      page,
      solver: new Map([["1", "drink"]]),
      foundClusters: 0,
      redVerifiedMarks: 0,
      mode: "graded",
      compare: mathProfile.compareAnswers,
    });
    expect(english.questions[0]?.verdict).toBe("wrong");
    expect(math.questions[0]?.verdict).toBe("right");
  });
});
