import { describe, expect, it } from "vitest";

import { buildChatMessages, buildExplainMessages } from "../src/explain/prompt.js";
import { generateExplanation, generateExplanations } from "../src/explain/generate.js";
import { Question } from "../src/schema.js";
import type { VlmClient } from "../src/vlm/client.js";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sample(): Question {
  return Question.parse({
    id: "q1",
    originalNo: "(9)",
    sequence: 1,
    kind: "fill",
    stem: "正方形 ABCD 由四个形状相同的直角三角形和一个小正方形拼成，直角三角形的两条直角边为 6cm 和 8cm。则小正方形（阴影部分）的面积为____cm²。",
    teacherMark: "wrong",
    studentAnswer: "10",
    solverAnswer: "4",
    verdict: "wrong",
    confidence: 1,
    evidence: { reason: "答案不一致：正确答案 4，学生答案 10" },
  });
}

/** 假客户端：只实现 chat，不打网络 */
function fakeClient(reply: string): VlmClient {
  return { chat: async () => reply } as unknown as VlmClient;
}

describe("讲解生成", () => {
  it("提示词带上题干、正确答案、学生答案和批改信息", () => {
    const messages = buildExplainMessages(sample());
    const user = messages.find((m) => m.role === "user");
    const text = typeof user?.content === "string" ? user.content : "";
    expect(text).toContain("正方形 ABCD");
    expect(text).toContain("正确答案：4");
    expect(text).toContain("学生答案：10");
    expect(text).toContain("答案不一致");
  });

  it("解析模型返回的 JSON（容忍围栏）", async () => {
    const reply = '```json\n{"steps":["先算斜边 10","再算面积 4"],"analysis":"勾股定理","lostPoints":"把周长当面积","teaching":"用两个正方形拼一拼"}\n```';
    const explanation = await generateExplanation(fakeClient(reply), sample());
    expect(explanation.steps).toHaveLength(2);
    expect(explanation.analysis).toBe("勾股定理");
    expect(explanation.teaching).toBe("用两个正方形拼一拼");
  });

  it("模型返回垃圾时抛错，不返回半成品", async () => {
    await expect(generateExplanation(fakeClient("抱歉，我无法回答"), sample())).rejects.toThrow();
  });

  it("第一次吐坏 JSON 时会重试一次", async () => {
    const replies = [
      '{"steps":["先算斜边"，"analysis":"坏了",}', // 中文逗号 + 多余括号：解析必失败
      '{"steps":["先算斜边 10"],"analysis":"面积法","lostPoints":"周长当面积","teaching":"拼一拼"}',
    ];
    let calls = 0;
    const client = {
      chat: async () => replies[calls++],
    } as unknown as VlmClient;

    const explanation = await generateExplanation(client, sample());
    expect(calls).toBe(2);
    expect(explanation.analysis).toBe("面积法");
  });
});

describe("批量讲解", () => {
  function numbered(index: number): Question {
    return Question.parse({ ...sample(), id: `q${index}`, originalNo: `(${index})`, sequence: index, stem: `第${index}题的题干` });
  }
  function reply(messages: Array<{ role: string; content: unknown }>): string {
    const user = messages.find((message) => message.role === "user");
    const text = typeof user?.content === "string" ? user.content : "";
    const no = /题目编号：(.+)/.exec(text)?.[1] ?? "";
    return JSON.stringify({ steps: ["一步"], analysis: `分析${no}`, lostPoints: "失分", teaching: "讲法" });
  }

  it("限流并行，最大并发不超过 2，结果保持输入顺序", async () => {
    let active = 0, max = 0;
    const started: number[] = [];
    const client = {
      chat: async (messages: Array<{ role: string; content: unknown }>) => {
        active += 1;
        max = Math.max(max, active);
        await delay(10);
        active -= 1;
        return reply(messages);
      },
    } as unknown as VlmClient;
    const questions = Array.from({ length: 5 }, (_, index) => numbered(index + 1));
    const out = await generateExplanations(client, questions, undefined, { onStart: (total) => started.push(total) });

    // 并发上限、开始回调、以及与输入一一对应的结果顺序
    expect([max, started, out.map((explanation) => explanation?.analysis)]).toEqual([
      2,
      [5],
      questions.map((question) => `分析${question.originalNo}`),
    ]);
  });

  it("单题失败记 null，其它题照常返回，位置不串", async () => {
    const failures: number[] = [];
    const client = {
      chat: async (messages: Array<{ role: string; content: unknown }>) => {
        await delay(5);
        if (reply(messages).includes("分析(2)")) throw new Error("HTTP 429");
        return reply(messages);
      },
    } as unknown as VlmClient;
    const questions = Array.from({ length: 3 }, (_, index) => numbered(index + 1));
    const out = await generateExplanations(client, questions, undefined, {
      onError: (_question, index) => failures.push(index),
    });
    expect(out).toHaveLength(3);
    expect(out[1]).toBeNull();
    expect(failures).toEqual([1]);
    expect(out[0]?.analysis).toBe("分析(1)");
    expect(out[2]?.analysis).toBe("分析(3)");
  });

  it("每完成一道（含失败）回调一次进度，最后推进到总数", async () => {
    const progress: Array<[number, number]> = [];
    const client = {
      chat: async (messages: Array<{ role: string; content: unknown }>) => {
        await delay(5);
        // 第 2 题失败也要算作「已完成」，否则进度会永远差一格
        if (reply(messages).includes("分析(2)")) throw new Error("HTTP 429");
        return reply(messages);
      },
    } as unknown as VlmClient;
    const questions = Array.from({ length: 3 }, (_, index) => numbered(index + 1));

    const out = await generateExplanations(client, questions, undefined, {
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(out).toHaveLength(3);
    expect(progress).toHaveLength(3);
    expect(progress.map(([done]) => done).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(progress.every(([, total]) => total === 3)).toBe(true);
    expect(progress.at(-1)?.[0]).toBe(3);
  });
});

describe("追问上下文", () => {
  it("带题目、讲解和对话历史", () => {
    const messages = buildChatMessages(
      sample(),
      { steps: ["先算斜边"], analysis: "勾股", lostPoints: "看错单位", teaching: "画图" },
      [{ role: "user", content: "还有别的解法吗" }],
    );
    const system = messages[0];
    const text = typeof system?.content === "string" ? system.content : "";
    expect(text).toContain("学生答案：10");
    expect(text).toContain("先算斜边");
    expect(messages[messages.length - 1]).toMatchObject({ role: "user", content: "还有别的解法吗" });
  });
});
