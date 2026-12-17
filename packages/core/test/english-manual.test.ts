import { describe, expect, it } from "vitest";
import sharp from "sharp";

import {
  extractManualPage,
  matchManualQuestions,
  normalizeWrongNo,
  parseWrongNumbers,
  renumberQuestions,
  toManualQuestions,
} from "../src/subject/english-manual.js";
import type { RawQuestion } from "../src/vlm/parse.js";
import type { VlmClient } from "../src/vlm/client.js";
import { englishProfile } from "../src/subject/english.js";

function raw(originalNo: string, stem = `题干 ${originalNo}`): RawQuestion {
  return {
    originalNo,
    section: "II. Read and write",
    kind: "fill",
    stem,
    figures: [],
    teacherMark: "none",
    markBox: null,
    studentAnswer: null,
    annotationError: null,
    markNote: "",
    subjective: false,
  };
}

describe("错题号输入解析（#283）", () => {
  it("每页一行，支持 第N页 / 中文冒号 / 多行同页合并", () => {
    const parsed = parseWrongNumbers("2: II.1 II.5\n第3页：IV.1 IV.2 IV.6\n3: IV.6 IV.7\n\n4: II任务一1,II任务一2");
    expect(parsed).toEqual([
      { page: 2, numbers: ["II.1", "II.5"] },
      { page: 3, numbers: ["IV.1", "IV.2", "IV.6", "IV.7"] },
      { page: 4, numbers: ["II任务一1", "II任务一2"] },
    ]);
  });

  it("空文本、无页号、空错题号都报错", () => {
    expect(() => parseWrongNumbers("")).toThrow(/请填写错题号/);
    expect(() => parseWrongNumbers("II.1 II.5")).toThrow(/格式不对/);
    expect(() => parseWrongNumbers("2:")).toThrow(/没有填写错题号/);
  });
});

describe("题号规范化与匹配（#283）", () => {
  it("忽略标点/大小写/空白，中文任务号转数字", () => {
    expect(normalizeWrongNo("II.1")).toBe("ii1");
    expect(normalizeWrongNo("II1")).toBe("ii1");
    expect(normalizeWrongNo("IV.6")).toBe("iv6");
    expect(normalizeWrongNo("II任务一1")).toBe("iit1z1");
    expect(normalizeWrongNo("II 任务一 1")).toBe("iit1z1");
  });

  it("精确匹配 II.1↔II1、IV.1↔IV1、II任务一1", () => {
    const questions = [raw("II1"), raw("II5"), raw("IV1"), raw("II任务一1"), raw("II任务二1")];
    const result = matchManualQuestions(questions, ["II.1", "II.5", "IV.1", "II任务一1"]);
    expect(result.matched.map((item) => item.raw.originalNo)).toEqual(["II1", "II5", "IV1", "II任务一1"]);
    expect(result.missing).toEqual([]);
    expect(result.ambiguous).toEqual([]);
  });

  it("用户省略任务号时按去任务前缀兜底；多候选报歧义不猜", () => {
    const questions = [raw("II任务一1"), raw("II任务二1")];
    const ambiguous = matchManualQuestions(questions, ["II.1"]);
    expect(ambiguous.matched).toEqual([]);
    expect(ambiguous.ambiguous).toEqual([{ query: "II.1", candidates: ["II任务一1", "II任务二1"] }]);

    const unique = matchManualQuestions([raw("II任务一1")], ["II.1"]);
    expect(unique.matched.map((item) => item.raw.originalNo)).toEqual(["II任务一1"]);
  });

  it("匹配不到的题号列进 missing，并给出页面可用题号", () => {
    const result = matchManualQuestions([raw("II1")], ["II.1", "II.9"]);
    expect(result.missing).toEqual(["II.9"]);
    expect(result.available).toEqual(["II1"]);
  });
});

describe("整理为错题 Question（#283）", () => {
  it("按输入的错题号产出 verdict=wrong、无学生答案、按顺序编号", () => {
    const questions = toManualQuestions([
      { query: "II.1", raw: raw("II1", "1. Excellent! The students ____ (take) photos.") },
      { query: "II.5", raw: raw("II5", "5. Jim, ____ (drink) more warm water.") },
    ]);
    expect(questions).toHaveLength(2);
    expect(questions[0]).toMatchObject({
      id: "q1",
      originalNo: "II1",
      sequence: 1,
      kind: "fill",
      stem: "1. Excellent! The students ____ (take) photos.",
      studentAnswer: null,
      verdict: "wrong",
      teacherMark: "none",
    });
    expect(questions[1]?.sequence).toBe(2);
    expect(questions[1]?.evidence).toMatchObject({ mode: "manual", requestedNo: "II.5" });
  });

  it("多页合并时按页序重排 id 与 sequence", () => {
    const page1 = toManualQuestions([{ query: "II.1", raw: raw("II1") }]);
    const page2 = toManualQuestions([{ query: "IV.1", raw: raw("IV1") }, { query: "IV.6", raw: raw("IV6") }]);
    const merged = [...renumberQuestions(page1, 1), ...renumberQuestions(page2, page1.length + 1)];
    expect(merged.map((question) => [question.id, question.sequence])).toEqual([
      ["q1", 1],
      ["q2", 2],
      ["q3", 3],
    ]);
  });

  it("extractManualPage：转写一次后按题号挑题，不判对错", async () => {
    const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: { r: 255, g: 255, b: 255 } } })
      .png()
      .toBuffer();
    const calls: number[] = [];
    const client = {
      transcribe: async () => {
        calls.push(1);
        return { questions: [raw("II1"), raw("II5")] };
      },
    } as unknown as VlmClient;
    const result = await extractManualPage({
      image: png,
      numbers: ["II.1", "II.9"],
      client,
      profile: englishProfile,
    });
    expect(calls).toHaveLength(1);
    expect(result.questions.map((question) => question.originalNo)).toEqual(["II1"]);
    expect(result.missing).toEqual(["II.9"]);
  });
});
