import { describe, expect, it } from "vitest";

import { getSubjectProfile } from "../src/subject/index.js";
import {
  buildVerifyPrompt,
  extractCodebuddyResult,
  parseCodebuddyGrades,
} from "../src/vlm/codebuddy.js";

describe("CodeBuddy 复核桥", () => {
  it("从 --output-format json 的消息数组里取最终文本", () => {
    const stdout = JSON.stringify([
      { type: "system", subtype: "init" },
      { type: "result", result: "```json\n[]\n```" },
    ]);
    expect(extractCodebuddyResult(stdout)).toBe("```json\n[]\n```");
  });

  it("结果里没有 result 字段时抛错", () => {
    expect(() => extractCodebuddyResult(JSON.stringify([{ type: "system" }]))).toThrow(/result/);
  });

  it("解析 Markdown 围栏里的 JSON 数组，并按 schema 过滤坏项", () => {
    const text = '```json\n[{"originalNo":"1","studentAnswer":"drinks","correctAnswer":"drink","correct":false}]\n```';
    expect(parseCodebuddyGrades(text)).toEqual([
      { originalNo: "1", studentAnswer: "drinks", correctAnswer: "drink", correct: false, reason: "" },
    ]);
  });

  it("没有 JSON 数组时抛错", () => {
    expect(() => parseCodebuddyGrades("我无法读取这张图片")).toThrow(/JSON 数组/);
  });

  it("单题复核提示词只带这一题，并要求逐字母照抄", () => {
    const prompt = buildVerifyPrompt(
      "/tmp/crop.png",
      { originalNo: "II.1", kind: "fill", stem: "The students ____ (take) photos." },
      { redPresent: true },
    );
    expect(prompt).toContain("/tmp/crop.png");
    expect(prompt).toContain("ViewImage");
    expect(prompt).toContain("The students ____ (take) photos.");
    expect(prompt).toContain("逐字母照抄");
    expect(prompt).toContain("老师批改");
  });
});
