import { describe, expect, it } from "vitest";

import { matchPassedBankItems, normalizeStem } from "../lib/bank-writeback";
import type { Question } from "@wrongmath/core";

function question(overrides: Partial<Question> = {}): Question {
  return {
    id: "q",
    sequence: 1,
    originalNo: "II.1",
    kind: "fill",
    stem: "Excellent! The students ____ (take) photos.",
    figures: [],
    teacherMark: "annotated",
    studentAnswer: null,
    solverAnswer: "are taking",
    verdict: "right",
    confidence: 1,
    evidence: {},
    ...overrides,
  } as Question;
}

function paperItem(bankItemId: string, stem: string): Question {
  return question({ id: `bank:${bankItemId}`, stem, evidence: { fromBank: true, bankItemId } });
}

describe("题库回写匹配", () => {
  it("归一化题干忽略空白和标点", () => {
    expect(normalizeStem("A  b, c.")).toBe(normalizeStem("ab c"));
  });

  it("做对的题进 passed，仍错的进 stillWrong", () => {
    const paper = [paperItem("b1", "Jim, ____ (drink) more water."), paperItem("b2", "Shenzhen was shy.")];
    const graded = [
      question({ stem: "jim, ____ (drink) more water.", verdict: "right" }),
      question({ stem: "Shenzhen was shy.", verdict: "wrong" }),
    ];
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: ["b1"], stillWrong: ["b2"], missing: [] });
  });

  it("卷子里没找到对应题的进 missing（漏拍/漏识别）", () => {
    const paper = [paperItem("b1", "Jim, ____ (drink) more water.")];
    expect(matchPassedBankItems(paper, [])).toEqual({ passed: [], stillWrong: [], missing: ["b1"] });
  });

  it("没有 bankItemId 的题直接跳过", () => {
    const paper = [question({ stem: "普通题" })];
    expect(matchPassedBankItems(paper, [question({ stem: "普通题", verdict: "right" })])).toEqual({
      passed: [],
      stillWrong: [],
      missing: [],
    });
  });
});
