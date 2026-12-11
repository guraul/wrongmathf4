import { describe, expect, it } from "vitest";

import { upgradeTableFigures } from "../src/judge/tables.js";
import { Question } from "../src/schema.js";
import type { VlmClient } from "../src/vlm/client.js";

function imageQuestion(stem: string, originalNo = "(10)②"): Question {
  return Question.parse({
    id: "q1",
    originalNo,
    sequence: 1,
    kind: "fill",
    stem,
    teacherMark: "wrong",
    studentAnswer: "B",
    solverAnswer: "A",
    verdict: "wrong",
    confidence: 1,
    evidence: { reason: "答案不一致" },
    figures: [{ type: "image", box: [0.13, 0.69, 0.85, 0.29], alt: "裁原图" }],
  });
}

const TABLE_JSON = JSON.stringify({
  rows: [
    ["", "A网站", "B网站"],
    ["机票", "成人：1000元", "成人：1100元"],
    ["酒店", "每晚：800元", "每晚：665元"],
  ],
  header: true,
  caption: "两站价格",
});

function fakeClient(reply: string, calls: { count: number }): VlmClient {
  return {
    chat: async () => {
      calls.count++;
      return reply;
    },
  } as unknown as VlmClient;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("表格截图兜底", () => {
  it("题干说了「下表」但图是截图时，抽成结构化表格", async () => {
    const calls = { count: 0 };
    const result = await upgradeTableFigures(
      fakeClient(TABLE_JSON, calls),
      [imageQuestion("下表为 A 网站和 B 网站相应价格，她选__网站更便宜")],
      async () => "data:image/png;base64,AAA",
    );
    expect(calls.count).toBe(1);
    expect(result[0]?.figures[0]?.type).toBe("table");
    if (result[0]?.figures[0]?.type === "table") {
      expect(result[0].figures[0].rows).toHaveLength(3);
      expect(result[0].figures[0].caption).toBe("两站价格");
    }
  });

  it("题干没有表格线索时不动它", async () => {
    const calls = { count: 0 };
    const result = await upgradeTableFigures(
      fakeClient(TABLE_JSON, calls),
      [imageQuestion("如右图，求阴影部分面积")],
      async () => "data:image/png;base64,AAA",
    );
    expect(calls.count).toBe(0);
    expect(result[0]?.figures[0]?.type).toBe("image");
  });

  it("模型返回垃圾时保留原截图，不抛错", async () => {
    const calls = { count: 0 };
    const result = await upgradeTableFigures(
      fakeClient("抱歉，看不清", calls),
      [imageQuestion("下表为两站价格")],
      async () => "data:image/png;base64,AAA",
    );
    expect(result[0]?.figures[0]?.type).toBe("image");
  });

  it("只有一行的表格视为抽取失败", async () => {
    const calls = { count: 0 };
    const result = await upgradeTableFigures(
      fakeClient(JSON.stringify({ rows: [["A网站", "B网站"]], header: true }), calls),
      [imageQuestion("下表为两站价格")],
      async () => "data:image/png;base64,AAA",
    );
    expect(result[0]?.figures[0]?.type).toBe("image");
  });

  it("模型调用并发不超过默认的 2", async () => {
    let active = 0;
    let max = 0;
    const questions = Array.from({ length: 5 }, (_, index) =>
      imageQuestion(`下表为第 ${index} 题的价格`, `(${index})`),
    );
    const client = {
      chat: async () => {
        active += 1;
        max = Math.max(max, active);
        await delay(10);
        active -= 1;
        return TABLE_JSON;
      },
    } as unknown as VlmClient;

    const result = await upgradeTableFigures(client, questions, async () => "data:image/png;base64,AAA", {
      maxAttempts: 5,
    });

    expect(max).toBe(2);
    expect(result.every((question) => question.figures[0]?.type === "table")).toBe(true);
  });

  it("maxAttempts 仍生效，且并发下按输入顺序认领名额", async () => {
    const calls = { count: 0 };
    const questions = Array.from({ length: 5 }, (_, index) =>
      imageQuestion(`下表为第 ${index} 题的价格`, `(${index})`),
    );
    // 第一道故意慢：若按完成顺序认领，后面的快题会先占名额
    const client = {
      chat: async () => {
        calls.count += 1;
        await delay(calls.count === 1 ? 30 : 5);
        return TABLE_JSON;
      },
    } as unknown as VlmClient;

    const result = await upgradeTableFigures(client, questions, async () => "data:image/png;base64,AAA", {
      maxAttempts: 2,
    });

    expect(calls.count).toBe(2);
    expect(result.slice(0, 2).every((question) => question.figures[0]?.type === "table")).toBe(true);
    expect(result.slice(2).every((question) => question.figures[0]?.type === "image")).toBe(true);
  });

  it("结果顺序与输入一致，单题失败保留原图且不影响其它题", async () => {
    const questions = [
      imageQuestion("下表为第 0 题", "(0)"),
      imageQuestion("如右图，求阴影面积", "(1)"),
      imageQuestion("表中为第 2 题", "(2)"),
      imageQuestion("统计表第 3 题", "(3)"),
    ];
    const client = {
      chat: async (messages: unknown) => {
        await delay(5);
        if (JSON.stringify(messages).includes("第 2 题")) throw new Error("boom");
        return TABLE_JSON;
      },
    } as unknown as VlmClient;

    const result = await upgradeTableFigures(client, questions, async () => "data:image/png;base64,AAA", {
      maxAttempts: 3,
    });

    expect(result.map((question) => question.originalNo)).toEqual(questions.map((question) => question.originalNo));
    expect(result.map((question) => question.stem)).toEqual(questions.map((question) => question.stem));
    expect(result[0]?.figures[0]?.type).toBe("table");
    expect(result[1]?.figures[0]?.type).toBe("image");
    expect(result[2]?.figures[0]?.type).toBe("image");
    expect(result[3]?.figures[0]?.type).toBe("table");
  });

  it("未命中表格提示词的题不占用名额", async () => {
    const calls = { count: 0 };
    const questions = [
      imageQuestion("如右图，求阴影面积", "(0)"),
      imageQuestion("下表为两站价格", "(1)"),
    ];

    const result = await upgradeTableFigures(fakeClient(TABLE_JSON, calls), questions, async () => "data:image/png;base64,AAA", {
      maxAttempts: 1,
    });

    expect(calls.count).toBe(1);
    expect(result[0]?.figures[0]?.type).toBe("image");
    expect(result[1]?.figures[0]?.type).toBe("table");
  });
});
