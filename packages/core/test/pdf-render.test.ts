import PDFDocument from "pdfkit";
import { describe, expect, it, vi } from "vitest";

import { flowText, MATH_ANSWER_LINE_GEOMETRY, renderWorksheetPdf } from "../src/pdf/render.js";
import type { Question } from "../src/schema.js";

/** 页面对象数量（PDFKit 不使用对象流，`/Type /Page` 在文件里是明文） */
function pdfPages(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
}

function question(stem: string, overrides: Partial<Question> = {}): Question {
  return {
    id: "q1",
    sequence: 1,
    originalNo: "2",
    kind: "fill",
    stem,
    figures: [],
    teacherMark: "annotated",
    studentAnswer: null,
    solverAnswer: "salt",
    verdict: "wrong",
    confidence: 0.8,
    evidence: {},
    ...overrides,
  } as Question;
}

/** 每位病人一段，足够长时材料会超过一页 */
function patientPassage(count: number): string {
  return Array.from({ length: count }, (_, i) => {
    const age = 10 + i;
    return `Patient ${i + 1}: Person number ${i + 1} (${age} years old)\nHe or she has a fever and a sore throat. He also has a cold and needs to stay at home to rest, drink warm water and take medicine every day.\nTips: Eat less salt, take a walk every day, and take medicine each morning.`;
  }).join("\n");
}

function readingStem(count: number): string {
  return `任务二：根据短文内容，回答下列问题\n${patientPassage(count)}\n2.What should Grandma Zhang eat less?`;
}

describe("PDF 长文本显式分页", () => {
  it("超过一页的材料被拆成可量的块，PDFKit 没有隐式换页", () => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 40, bottom: 40, left: 40, right: 40 },
      bufferPages: true,
    });
    let currentPage = 1;
    const originalAddPage = doc.addPage.bind(doc);
    let addedPages = 0;
    (doc as unknown as { addPage: (...args: unknown[]) => unknown }).addPage = (...args: unknown[]) => {
      addedPages += 1;
      currentPage += 1;
      return (originalAddPage as unknown as (...inner: unknown[]) => unknown)(...args);
    };

    // 记录每次落字的页码与纵向范围：既验证文字确实落在页内，也验证跨页由 flowText 控制
    const drawn: Array<{ page: number; y: number; height: number }> = [];
    const originalText = doc.text.bind(doc);
    (
      doc as unknown as {
        text: (text: string, x: number, y: number, options: { width: number; lineGap: number }) => unknown;
      }
    ).text = (text, textX, textY, options) => {
      drawn.push({ page: currentPage, y: textY, height: doc.heightOfString(text, options) });
      return originalText(text, textX, textY, options);
    };

    const result = flowText(doc, patientPassage(14), {
      x: 50,
      y: 40,
      width: 515,
      top: 40,
      bottom: 801.89,
      lineGap: 3,
      tailReserve: 120,
    });

    expect(result.pages).toBeGreaterThan(1);
    // 每换一页都必须来自 flowText 的显式 addPage；多出来就是 PDFKit 隐式分页
    expect(addedPages).toBe(result.pages - 1);
    // 最后一页要给后面的小问留出 tailReserve
    expect(result.y + 120).toBeLessThanOrEqual(801.89 + 0.01);
    // 文字落页：所有文字块都落在 [top, bottom] 内，且确实分布在本轮用到的页上
    expect(drawn.length).toBeGreaterThan(1);
    expect(new Set(drawn.map((block) => block.page)).size).toBe(result.pages);
    for (const block of drawn) {
      expect(block.y).toBeGreaterThanOrEqual(40 - 0.01);
      expect(block.y + block.height).toBeLessThanOrEqual(801.89 + 0.01);
    }
  });
});

describe("英语长阅读 PDF", () => {
  it("任务说明、材料和小问分页合理：两页内完成，不出现整页空白", async () => {
    const pdf = await renderWorksheetPdf([question(readingStem(14))], {
      title: "英语 错题",
      subject: "english",
    });
    expect(pdfPages(pdf)).toBe(2);
  });

  it("短阅读仍是一页，材料起点和小问不被硬拆", async () => {
    const pdf = await renderWorksheetPdf([question(readingStem(2))], {
      title: "英语 错题",
      subject: "english",
    });
    expect(pdfPages(pdf)).toBe(1);
  });
});

/**
 * 归一化每次渲染都可能变化的字段，只留下版面内容用于逐字节比对。
 *
 * PDFKit 默认把 CreationDate 写成独立字符串对象 `(D:YYYYMMDDHHmmSSZ)`，
 * Info 字典以 `/CreationDate n 0 R` 引用；本版本不写 /ModDate，但一并兼容。
 * `/ID` 由 info（含 CreationDate）派生，跨秒也会变化。这两类字段不代表版式，
 * 版式回归只比较其余字节。
 */
function normalizeVolatile(pdf: Buffer): string {
  return pdf
    .toString("latin1")
    .replace(/\/ID\s*\[<[0-9a-f]+>\s*<[0-9a-f]+>\]/gi, "/ID [<id> <id>]")
    .replace(/\/(CreationDate|ModDate)\s*\([^)]*\)/g, "/$1 (D:<date>)")
    .replace(/\(D:\d{14}(?:[+-]\d{2}'\d{2}')?Z?\)/g, "(D:<date>)");
}

describe("数学 PDF 版式不变", () => {
  it("答题横线仍是 22 / 24 / 56 常量", () => {
    expect(MATH_ANSWER_LINE_GEOMETRY).toEqual({ startOffset: 22, lineGap: 24, height: 56 });
  });

  it("数学卷仍是一页，重复渲染内容一致", async () => {
    const math = question("1. 求答案", { originalNo: "1", kind: "fill" });
    const first = await renderWorksheetPdf([math], { title: "数学 错题" });
    const second = await renderWorksheetPdf([math], { title: "数学 错题" });

    expect(pdfPages(first)).toBe(1);
    // 时间戳与 /ID 每次渲染都可能不同；其余字节必须完全一致（版式没有漂移）
    expect(normalizeVolatile(second)).toBe(normalizeVolatile(first));
  });

  it("同一进程两次渲染除时间戳与 /ID 外逐字节一致", async () => {
    const math = question("1. 求答案", { originalNo: "1", kind: "fill" });
    // 产品代码不暴露 info 注入点（本 issue 要求纯测试改动），在测试边界冻结 Date
    // 来固定 CreationDate；再手动推进 5 秒，确定性地复现跨秒场景（不 sleep、不重试）。
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const first = await renderWorksheetPdf([math], { title: "数学 错题" });
      vi.setSystemTime(new Date("2026-01-01T00:00:05Z"));
      const second = await renderWorksheetPdf([math], { title: "数学 错题" });

      const rawFirst = first.toString("latin1");
      const rawSecond = second.toString("latin1");
      // 确认两次渲染确实带上了不同的 CreationDate，否则这条用例就退化了
      expect(rawFirst).toMatch(/\(D:20260101000000Z\)/);
      expect(rawSecond).toMatch(/\(D:20260101000005Z\)/);
      expect(rawSecond).not.toBe(rawFirst);
      // 差异只能落在时间戳与 /ID 上，其余字节逐一相同
      expect(normalizeVolatile(second)).toBe(normalizeVolatile(first));
    } finally {
      vi.useRealTimers();
    }
  });
});
