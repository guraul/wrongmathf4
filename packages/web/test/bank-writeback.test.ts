import { describe, expect, it } from "vitest";

import { matchPassedBankItems, stemSimilarity } from "../lib/bank-writeback";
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
  it("填空被答案填上后仍能匹配", () => {
    const paper = [paperItem("b1", "Excellent! The students ____ (take) photos in the school garden now.")];
    const graded = [question({ stem: "Excellent! The students are taking (take) photos in the school garden now." })];
    expect(stemSimilarity(paper[0]!.stem, graded[0]!.stem)).toBeGreaterThan(0.6);
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: ["b1"], stillWrong: [], missing: [] });
  });

  it("大小写、标点、多空格差异不影响", () => {
    const paper = [paperItem("b1", "Jim, ____ (drink) more warm water.")];
    const graded = [question({ stem: "jim  ,  drink   (drink)  more warm water" })];
    expect(matchPassedBankItems(paper, graded).passed).toEqual(["b1"]);
  });

  it("做错仍进 stillWrong，缺卷进 missing", () => {
    const paper = [paperItem("b1", "Shenzhen was shy and quiet."), paperItem("b2", "Jim, ____ (drink) more water.")];
    const graded = [question({ stem: "Shenzhen was shy and quiet.", verdict: "wrong" })];
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: [], stillWrong: ["b1"], missing: ["b2"] });
  });

  it("题干完全不同的题不会误记做对", () => {
    const paper = [paperItem("b1", "You should take some medicine.")];
    const graded = [question({ stem: "The music teacher helped Alex a lot." })];
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: [], stillWrong: [], missing: ["b1"] });
  });

  it("两个候选相似度接近时报 missing，不猜", () => {
    const paper = [paperItem("b1", "Jim drinks more warm water every day.")];
    const graded = [
      question({ stem: "Jim drinks warm water every day.", verdict: "right" }),
      question({ stem: "Jim drinks more warm water every night.", verdict: "right" }),
    ];
    expect(matchPassedBankItems(paper, graded).missing).toEqual(["b1"]);
  });

  it("没有 bankItemId 的题直接跳过", () => {
    expect(matchPassedBankItems([question({ stem: "普通题" })], [question({ stem: "普通题" })])).toEqual({
      passed: [],
      stillWrong: [],
      missing: [],
    });
  });
});
