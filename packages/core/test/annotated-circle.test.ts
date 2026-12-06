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

describe("英语红圈：红圈 + 求解不一致才判错", () => {
  it("红圈 + 求解不一致 → 错（老师在改错）", () => {
    const result = decide({
      teacherMark: "annotated",
      subjective: false,
      studentAnswer: "drinks",
      solverAnswer: "drink",
      rules: [],
      annotationError: null,
      annotatedPolicy: "promoteBySolver",
    });
    expect(result.verdict).toBe("wrong");
    expect(result.evidence.reason).toContain("红圈");
  });

  it("红圈 + 求解一致 → 对（老师圈的是正确答案，如音标题）", () => {
    const result = decide({
      teacherMark: "annotated",
      subjective: false,
      studentAnswer: "fish",
      solverAnswer: "fish",
      rules: [],
      annotationError: null,
      annotatedPolicy: "promoteBySolver",
    });
    expect(result.verdict).toBe("right");
  });

  it("红圈但没求解答案时，退回复核结论", () => {
    const noSolver = decide({
      teacherMark: "annotated",
      subjective: false,
      studentAnswer: "fish",
      solverAnswer: null,
      rules: [],
      annotationError: true,
      annotatedPolicy: "promoteBySolver",
    });
    expect(noSolver.verdict).toBe("wrong");
    expect(noSolver.evidence.reason).toContain("红色标记指出此处写错");
  });

  it("复核明确说写错时优先：求解一致也判错", () => {
    const result = decide({
      teacherMark: "annotated",
      subjective: false,
      studentAnswer: "fish",
      solverAnswer: "fish",
      rules: [],
      annotationError: true,
      annotatedPolicy: "promoteBySolver",
    });
    expect(result.verdict).toBe("wrong");
    expect(result.evidence.reason).toContain("指出此处写错");
  });

  it("数学保持 review：复核说没发现错误 → 对", () => {
    const result = decide({
      teacherMark: "annotated",
      subjective: false,
      studentAnswer: "drinks",
      solverAnswer: "drink",
      rules: [],
      annotationError: false,
    });
    expect(result.verdict).toBe("right");
  });

  it("buildQuestions 透传学科策略", () => {
    const page: RawPage = { questions: [raw()] };
    const common = {
      page,
      foundClusters: 0,
      redVerifiedMarks: 0,
      mode: "graded" as const,
    };
    const english = buildQuestions({
      ...common,
      solver: new Map([["1", "drink"]]),
      compare: englishProfile.compareAnswers,
      annotatedPolicy: englishProfile.annotatedPolicy,
    });
    const math = buildQuestions({
      ...common,
      solver: new Map([["1", "drink"]]),
      compare: mathProfile.compareAnswers,
    });
    expect(english.questions[0]?.verdict).toBe("wrong");
    expect(math.questions[0]?.verdict).toBe("right");
  });
});
