import { describe, expect, it } from "vitest";

import { attachImageFigures } from "../src/pipeline/images.js";
import { Question } from "../src/schema.js";

const box: [number, number, number, number] = [0.5, 0.5, 0.2, 0.2];

function question(withImage: boolean): Question {
  return Question.parse({
    id: "q1",
    originalNo: "3.(7)",
    sequence: 1,
    kind: "geometry",
    stem: "爷爷用篱笆靠墙围了一个梯形农场（如图 1）",
    figures: withImage ? [{ type: "image", box, alt: "裁原图" }] : [{ type: "cards", values: ["1"] }],
    teacherMark: "wrong",
    studentAnswer: "35",
    solverAnswer: "50",
    verdict: "wrong",
    confidence: 1,
    evidence: {},
  });
}

const cut = { dataUrl: "data:image/png;base64,AAA", width: 100, height: 80, padding: 0.01 };

describe("裁图复核", () => {
  it("复核通过时把图挂上去", async () => {
    const result = await attachImageFigures([question(true)], async () => cut, async () => true);
    const figure = result[0]?.figures[0];
    expect(figure?.type === "image" && figure.src).toBe("data:image/png;base64,AAA");
  });

  it("复核不通过时丢弃，渲染成「图略」而不是贴错图", async () => {
    const messages: string[] = [];
    const result = await attachImageFigures([question(true)], async () => cut, async () => false, {
      onProgress: (message) => messages.push(message),
    });
    const figure = result[0]?.figures[0];
    expect(figure?.type === "image" && figure.src).toBeUndefined();
    expect(messages.some((message) => message.includes("对不上"))).toBe(true);
  });

  it("复核调用抛错时保留原图，不把整页拖垮", async () => {
    const result = await attachImageFigures(
      [question(true)],
      async () => cut,
      async () => {
        throw new Error("fetch failed");
      },
    );
    const figure = result[0]?.figures[0];
    expect(figure?.type === "image" && figure.src).toBe("data:image/png;base64,AAA");
  });

  it("没有 image 图形时原样返回，不触发复核", async () => {
    let called = false;
    const result = await attachImageFigures([question(false)], async () => cut, async () => {
      called = true;
      return true;
    });
    expect(called).toBe(false);
    expect(result[0]?.figures[0]?.type).toBe("cards");
  });
});
