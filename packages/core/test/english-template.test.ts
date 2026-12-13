import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  TemplateFallbackError,
  dedupeQuestions,
  gradePageWithTemplate,
  groupQuestions,
  pairBlocks,
} from "../src/subject/english-template.js";
import type { RawQuestion } from "../src/vlm/parse.js";
import type { VlmClient } from "../src/vlm/client.js";

function raw(originalNo: string, section: string, stem = `题目 ${originalNo}`): RawQuestion {
  return {
    originalNo,
    section,
    stem,
    kind: "fill",
    figures: [],
    teacherMark: "none",
    markBox: null,
    studentAnswer: null,
    annotationError: null,
    markNote: "",
    subjective: false,
  };
}

describe("题号分组", () => {
  it("题号回绕即新大题：I.1–I.3 之后出现 1", () => {
    const questions = [raw("I.1", "I"), raw("I.2", "I"), raw("I.3", "I"), raw("II.1", "II"), raw("II.2", "II")];
    const groups = groupQuestions(questions);
    expect(groups.map((group) => group.length)).toEqual([3, 2]);
    expect(groups[1]?.[0]?.originalNo).toBe("II.1");
  });

  it("同一大题里「任务一/任务二」各自从 1 编号：不算新大题", () => {
    const questions = [
      raw("任务一 1", "II. Read and finish the tasks"),
      raw("任务一 2", "II. Read and finish the tasks"),
      raw("任务二 1", "II. Read and finish the tasks"),
      raw("任务二 2", "II. Read and finish the tasks"),
    ];
    const groups = groupQuestions(questions);
    expect(groups.length).toBe(1);
    expect(groups[0]?.length).toBe(4);
  });

  it("section 变了即使题号连续也切块", () => {
    const questions = [raw("1", "I. Read and circle"), raw("2", "I. Read and circle"), raw("3", "II. Read and write")];
    const groups = groupQuestions(questions);
    expect(groups.map((group) => group.length)).toEqual([2, 1]);
  });

  it("section 为空时只认题号回绕", () => {
    const questions = [raw("3", ""), raw("4", ""), raw("5", ""), raw("1", ""), raw("2", "")];
    const groups = groupQuestions(questions);
    expect(groups.map((group) => group.length)).toEqual([3, 2]);
  });

  it("没有数字题号时全部留在同一组", () => {
    const groups = groupQuestions([raw("IV", "IV Writing"), raw("补充", "IV Writing")]);
    expect(groups.length).toBe(1);
  });
});

describe("去重", () => {
  it("同题号 + 同题干只留一条，题号写法差异视为同一题号", () => {
    const questions = [raw("1.", "I", "同一道题"), raw("1", "I", "同一道题"), raw("2", "I", "别的题")];
    expect(dedupeQuestions(questions).map((question) => question.originalNo)).toEqual(["1.", "2"]);
  });
});

describe("块配对", () => {
  const blocks = [
    { start: 0, end: 100 },
    { start: 120, end: 220 },
    { start: 240, end: 340 },
  ];
  const groups = [[raw("1", "I")], [raw("1", "II")], [raw("1", "III")], [raw("1", "IV")]];

  it("数量一致时按顺序配对", () => {
    const pairing = pairBlocks(blocks, blocks, groups.slice(0, 3));
    expect(pairing.fallback).toBeNull();
    expect(pairing.pairs.map((pair) => pair.questions[0]?.section)).toEqual(["I", "II", "III"]);
  });

  it("清洁页与原图块数不一致：降级整页（给出原因）", () => {
    const pairing = pairBlocks(blocks, blocks.slice(0, 2), groups.slice(0, 3));
    expect(pairing.pairs).toEqual([]);
    expect(pairing.fallback).toContain("3 块");
    expect(pairing.fallback).toContain("2 块");
  });

  it("块数与题号分组数不一致：同样降级", () => {
    const pairing = pairBlocks(blocks, blocks, groups);
    expect(pairing.pairs).toEqual([]);
    expect(pairing.fallback).toContain("4 组");
  });
});

/** 合成一页：白底 + 若干条黑色横线，模拟印刷题目行 */
async function synthPage(width: number, height: number, lines: number[]): Promise<Buffer> {
  const rects = lines
    .map((y) => `<rect x="${Math.round(width * 0.1)}" y="${y}" width="${Math.round(width * 0.8)}" height="6" fill="#111"/>`)
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${rects}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function fakeClient(questions: RawQuestion[], answers: Record<string, string | null>): VlmClient {
  return {
    transcribe: async () => ({ questions }),
    gradeBlock: async (_dataUrl: string, asked: RawQuestion[]) =>
      asked.map((question) => ({
        originalNo: question.originalNo,
        studentAnswer: answers[question.originalNo] ?? null,
        correct: (answers[question.originalNo] ?? "x") !== "wrong",
        reason: "合成测试",
      })),
  } as unknown as VlmClient;
}

describe("模板管线（合成小图 + 假模型）", () => {
  it("整页一块：产出与 Question 契约一致的结果", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 120, 180, 240, 300, 360];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      // 原图比清洁页大 1.4 倍（缩放落在 1.2–1.7 的搜索范围里）
      const photo = await synthPage(Math.round(300 * 1.4), Math.round(600 * 1.4), cleanLines.map((y) => Math.round(y * 1.4)));
      await writeFile(photoPath, photo);

      const questions = [raw("1", "I. Read"), raw("2", "I. Read")];
      const result = await gradePageWithTemplate({
        photoPath,
        pdfPath: "unused.pdf",
        rasterizePdf: async () => clean,
        client: fakeClient(questions, { "1": "takes", "2": "wrong" }),
      });

      expect(result.map((question) => question.verdict)).toEqual(["right", "wrong"]);
      expect(result.map((question) => question.sequence)).toEqual([1, 2]);
      expect(result[0]).toMatchObject({
        id: "q1",
        originalNo: "1",
        teacherMark: "none",
        studentAnswer: "takes",
        solverAnswer: null,
        confidence: 0.8,
      });
      expect(result[0]?.evidence.mode).toBe("template");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("PDF 转图失败：抛 TemplateFallbackError（由 worker 回退旧路径）", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const photoPath = join(dir, "photo.png");
      await writeFile(photoPath, await synthPage(300, 600, [60, 120]));
      await expect(
        gradePageWithTemplate({
          photoPath,
          pdfPath: "unused.pdf",
          rasterizePdf: async () => {
            throw new Error("找不到 pdftoppm");
          },
          client: fakeClient([], {}),
        }),
      ).rejects.toBeInstanceOf(TemplateFallbackError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("共页照片（对开）：直接回退，不硬按单页裁", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const photoPath = join(dir, "spread.png");
      await writeFile(photoPath, await synthPage(1200, 600, [60, 120]));
      await expect(
        gradePageWithTemplate({
          photoPath,
          pdfPath: "unused.pdf",
          rasterizePdf: async () => synthPage(600, 500, [60, 120]),
          client: fakeClient([], {}),
        }),
      ).rejects.toThrow(/并排两页/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
