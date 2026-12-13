import { describe, expect, it } from "vitest";

import { decideRoute } from "../lib/worker";

/**
 * 英语「原图 + 擦除 PDF」批次的按页路由（issue #255）。
 *
 * 期望：只有「英语 + 这一页有 PDF」才进模板管线；数学 / 没有 PDF 的英语批次
 * 保持原来的整页识别路径，行为不变。
 */
describe("批次按页路由", () => {
  it("英语 + 有 PDF：走模板管线", () => {
    expect(decideRoute({ subject: "english", pdfPath: "01-p1.pdf" })).toBe("template");
  });

  it("数学批次即使带了 PDF 也不进模板管线", () => {
    expect(decideRoute({ subject: "math", pdfPath: "01-p1.pdf" })).toBe("page");
  });

  it("英语没有 PDF：保持旧路径", () => {
    expect(decideRoute({ subject: "english" })).toBe("page");
    expect(decideRoute({ subject: "english", pdfPath: "" })).toBe("page");
  });

  it("老批次没有 subject 字段：按数学处理，走旧路径", () => {
    expect(decideRoute({ pdfPath: "01-p1.pdf" })).toBe("page");
  });
});
