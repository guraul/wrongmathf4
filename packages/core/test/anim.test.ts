import { describe, expect, it } from "vitest";

import { animationTimelineValid, generateAnimation, normalizeTimeline } from "../src/anim/generate.js";
import { buildAnimMessages } from "../src/anim/prompt.js";
import { Animation } from "../src/anim/schema.js";
import { Question } from "../src/schema.js";
import type { VlmClient } from "../src/vlm/client.js";

function sample(): Question {
  return Question.parse({
    id: "q1",
    originalNo: "(9)",
    sequence: 1,
    kind: "geometry",
    stem: "正方形 ABCD 由四个形状相同的直角三角形和一个小正方形拼成，直角边 6cm 和 8cm。求阴影面积与周长。",
    teacherMark: "wrong",
    studentAnswer: "10",
    solverAnswer: "4平方厘米，40厘米",
    verdict: "wrong",
    confidence: 1,
    evidence: { reason: "答案不一致" },
  });
}

const GOOD = JSON.stringify({
  animatable: true,
  reason: "",
  duration: 25,
  answer: { primary: "4 平方厘米", secondary: "40 厘米", hint: "周长别忘乘 4" },
  steps: [
    { at: 0, title: "", formula: "", note: "", caption: "先看这四个三角形", sub: "它们一模一样", showFigure: true },
    { at: 6, title: "正方形面积公式", formula: "面积 = 边长 × 边长", note: "2 × 2 = 4", caption: "小方块的边是 2 厘米", sub: "8 − 6 = 2", showFigure: true },
  ],
});

function fakeClient(replies: string[]): { client: VlmClient; calls: () => number } {
  let index = 0;
  return {
    client: { chat: async () => replies[Math.min(index++, replies.length - 1)] } as unknown as VlmClient,
    calls: () => index,
  };
}

describe("讲解动画脚本", () => {
  it("提示词带上题干、答案、学生答案和已有解法", () => {
    const messages = buildAnimMessages(sample(), {
      steps: ["先算小正方形边长"],
      analysis: "面积",
      lostPoints: "把边长当周长",
      teaching: "先问孩子",
    });
    const user = messages.find((m) => m.role === "user");
    const text = typeof user?.content === "string" ? user.content : "";
    expect(text).toContain("正方形 ABCD");
    expect(text).toContain("正确答案：4平方厘米，40厘米");
    expect(text).toContain("学生答案：10");
    expect(text).toContain("先算小正方形边长");
    expect(text).toContain("把边长当周长");
  });

  it("解析模型返回的分镜", async () => {
    const fake = fakeClient([GOOD]);
    const animation = await generateAnimation(fake.client, sample(), null);
    expect(animation.steps).toHaveLength(2);
    expect(animation.answer.primary).toBe("4 平方厘米");
    expect(fake.calls()).toBe(1);
  });

  it("时间轴乱序时自动重排成等分，而不是抛错", async () => {
    const messy = JSON.stringify({
      animatable: true,
      duration: 20,
      steps: [
        { at: 9, caption: "第二步" },
        { at: 3, caption: "第一步" },
      ],
    });
    const fake = fakeClient([messy]);
    const animation = await generateAnimation(fake.client, sample(), null);
    expect(animation.steps.map((s) => s.at)).toEqual([0, 10]);
    expect(animationTimelineValid(animation)).toBe(true);
  });

  it("不适合动画的题原样返回 animatable=false", async () => {
    const fake = fakeClient([
      JSON.stringify({
        animatable: false,
        reason: "纯文字填空，没有可讲的图形过程",
        duration: 8,
        steps: [{ at: 0, caption: "这题看文字讲解就好" }],
      }),
    ]);
    const animation = await generateAnimation(fake.client, sample(), null);
    expect(animation.animatable).toBe(false);
    expect(animation.reason).toContain("纯文字填空");
  });

  it("第一次吐坏 JSON 会重试一次", async () => {
    const fake = fakeClient(['{"steps":[}', GOOD]);
    const animation = await generateAnimation(fake.client, sample(), null);
    expect(fake.calls()).toBe(2);
    expect(animation.steps).toHaveLength(2);
  });

  it("两次都坏则抛错", async () => {
    const fake = fakeClient(["不是 JSON", "也不是"]);
    await expect(generateAnimation(fake.client, sample(), null)).rejects.toThrow();
  });

  it("normalizeTimeline 按镜头数等分", () => {
    const animation = Animation.parse({
      duration: 30,
      steps: [{ at: 0, caption: "a" }, { at: 1, caption: "b" }, { at: 2, caption: "c" }],
    });
    expect(normalizeTimeline(animation).steps.map((s) => s.at)).toEqual([0, 10, 20]);
  });
});
