import { describe, expect, it } from "vitest";

import { decide } from "../src/judge/verdict.js";
import { normalizeQuestionNo } from "../src/vlm/parse.js";

describe("题号归一", () => {
  it("去掉句末标点与空白（英语卷常见 1. / 2、）", () => {
    expect(normalizeQuestionNo("1.")).toBe("1");
    expect(normalizeQuestionNo(" 2、 ")).toBe("2");
    expect(normalizeQuestionNo("3.②")).toBe("3.②");
    expect(normalizeQuestionNo("4。")).toBe("4");
  });
});

describe("学科判分口径（英语）", () => {
  it("主观看答案文案：英语用专门原因，数学用缺省", () => {
    const base = {
      teacherMark: "none" as const,
      studentAnswer: "something",
      solverAnswer: null,
      rules: [],
    };
    const english = decide({ ...base, subjective: true, subjectiveReason: "作文/翻译暂不支持自动批改，需人工判断" });
    const math = decide({ ...base, subjective: true });
    expect(english.evidence.reason).toBe("作文/翻译暂不支持自动批改，需人工判断");
    expect(math.evidence.reason).toBe("主观题，不参与判定");
  });
});
