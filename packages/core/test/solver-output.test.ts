import { describe, expect, it } from "vitest";

import { SolverOutput } from "../src/vlm/parse.js";

describe("求解输出容错", () => {
  it("数字答案转成字符串", () => {
    const parsed = SolverOutput.parse({
      answers: [
        { originalNo: "1", answer: 5 },
        { originalNo: "2", answer: 3.5 },
      ],
    });
    expect(parsed.answers.map((a) => a.answer)).toEqual(["5", "3.5"]);
  });

  it("布尔答案按判断题口径转 T/F", () => {
    const parsed = SolverOutput.parse({
      answers: [
        { originalNo: "1", answer: true },
        { originalNo: "2", answer: false },
      ],
    });
    expect(parsed.answers.map((a) => a.answer)).toEqual(["T", "F"]);
  });

  it("字符串答案原样保留（去掉首尾空白）", () => {
    const parsed = SolverOutput.parse({ answers: [{ originalNo: "1", answer: "  went " }] });
    expect(parsed.answers[0]?.answer).toBe("went");
  });

  it("空答案能解析出来（由调用方当没解出来丢掉，不整页失败）", () => {
    const parsed = SolverOutput.parse({
      answers: [
        { originalNo: "1", answer: "   " },
        { originalNo: "2", answer: 5 },
      ],
    });
    expect(parsed.answers.map((a) => a.answer)).toEqual(["", "5"]);
  });
});
