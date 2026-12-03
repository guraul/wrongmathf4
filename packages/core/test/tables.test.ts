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
});
