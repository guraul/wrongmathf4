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

  const passage = "阅读下面的短文，根据短文内容回答问题。短文讲述学校花园里学生们正在浇花和种树的事情。";

  it("同阅读材料的多个小问按顺序分别匹配，不再全部 missing", () => {
    const paper = [
      paperItem("b1", `${passage}问题一：花园里有多少学生？`),
      paperItem("b2", `${passage}问题二：学生们在做什么？`),
    ];
    const graded = [
      question({ stem: `${passage}问题一：花园里有二十名学生。` }),
      question({ stem: `${passage}问题二：学生们正在浇花和种树。` }),
    ];
    // 共享材料让交叉相似度也很高，旧算法会因为「第二名差距 <0.15」把两道都判 missing。
    expect(stemSimilarity(paper[0]!.stem, graded[0]!.stem) - stemSimilarity(paper[0]!.stem, graded[1]!.stem)).toBeLessThan(0.15);
    expect(stemSimilarity(paper[1]!.stem, graded[1]!.stem) - stemSimilarity(paper[1]!.stem, graded[0]!.stem)).toBeLessThan(0.15);
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: ["b1", "b2"], stillWrong: [], missing: [] });
  });

  it("转写顺序变化后仍按题干内容匹配回原题", () => {
    const paper = [
      paperItem("b1", `${passage}问题一：花园里有多少学生？`),
      paperItem("b2", `${passage}问题二：学生们在做什么？`),
    ];
    const graded = [
      question({ stem: `${passage}问题二：学生们正在浇花和种树。` }),
      question({ stem: `${passage}问题一：花园里有二十名学生。` }),
    ];
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: ["b1", "b2"], stillWrong: [], missing: [] });
  });

  it("缺页导致顺序整体错位时，只把没拍到的题记 missing", () => {
    const paper = [
      paperItem("b1", "Shenzhen was shy and quiet."),
      paperItem("b2", "You should take some medicine."),
      paperItem("b3", "The music teacher helped Alex a lot."),
    ];
    const graded = [
      question({ stem: "Shenzhen was shy and quiet." }),
      question({ stem: "The music teacher helped Alex a lot." }),
    ];
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: ["b1", "b3"], stillWrong: [], missing: ["b2"] });
  });

  it("两个候选相似度完全相同且都空闲时仍判歧义", () => {
    const paper = [paperItem("b1", "Jim drinks more warm water every day.")];
    const graded = [
      question({ stem: "Jim drinks warm water every night." }),
      question({ stem: "Jim drinks warm water every morning." }),
    ];
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: [], stillWrong: [], missing: ["b1"] });
  });

  it("组卷里题干完全重复时全部 missing，不靠数组顺序硬猜", () => {
    const stem = "Jim drinks more warm water every day.";
    const paper = [paperItem("b1", stem), paperItem("b2", stem)];
    const graded = [question({ stem })];
    expect(matchPassedBankItems(paper, graded)).toEqual({ passed: [], stillWrong: [], missing: ["b1", "b2"] });
  });

  it("一道转写题只回写给一个题库条目", () => {
    const graded = [question({ stem: "Jim drinks more warm water every day." })];
    const paper = [
      paperItem("b1", "Jim drinks more warm water every day."),
      paperItem("b2", "Jim drinks more warm water every day at home."),
    ];
    const close = matchPassedBankItems(paper, graded);
    expect(close.passed).toEqual(["b1"]);
    expect(close.missing).toEqual(["b2"]);
  });
});
