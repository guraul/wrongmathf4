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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function questionAt(index: number): Question {
  return Question.parse({
    id: `q${index}`,
    originalNo: `${index + 1}`,
    sequence: index + 1,
    kind: "geometry",
    stem: `第${index}题的图`,
    figures: [{ type: "image", box, alt: "裁原图" }],
    teacherMark: "wrong",
    studentAnswer: "1",
    solverAnswer: "2",
    verdict: "wrong",
    confidence: 1,
    evidence: {},
  });
}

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

  it("多处裁图复核并发不超过 2，结果顺序与输入一致", async () => {
    let active = 0, max = 0;
    const questions = Array.from({ length: 6 }, (_, index) => questionAt(index));
    const result = await attachImageFigures(questions, async () => cut, async () => {
      active += 1;
      max = Math.max(max, active);
      await delay(10);
      active -= 1;
      return true;
    });
    expect(max).toBe(2);
    // 每道题的题面还是自己那道，没有被并到别的题上
    expect(result.map((item) => [item.id, item.stem])).toEqual(questions.map((item) => [item.id, item.stem]));
    expect(result.every((item) => item.figures[0]?.type === "image" && item.figures[0].src === cut.dataUrl)).toBe(true);
  });

  it("一处复核失败只影响自己，其它裁图照常挂上", async () => {
    const messages: string[] = [];
    const questions = Array.from({ length: 3 }, (_, index) => questionAt(index));
    const result = await attachImageFigures(questions, async () => cut, async (_dataUrl, stem) => {
      await delay(5);
      if (stem === "第1题的图") throw new Error("网络抖动");
      return true;
    }, { keepOnVerifyError: false, onProgress: (message) => messages.push(message) });
    const srcOf = (index: number) => {
      const figure = result[index]?.figures[0];
      return figure?.type === "image" ? figure.src : undefined;
    };
    expect([srcOf(0), srcOf(1), srcOf(2)]).toEqual([cut.dataUrl, undefined, cut.dataUrl]);
    expect(messages.some((message) => message.includes("复核失败"))).toBe(true);
  });
});
