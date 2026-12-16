import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  TemplateFallbackError,
  chunkQuestions,
  dedupeQuestions,
  ensureUniqueQuestionNos,
  gradePageWithTemplate,
  groupQuestions,
  keepsRed,
  missingOptionsReason,
} from "../src/subject/english-template.js";
import type { RawQuestion } from "../src/vlm/parse.js";
import type { VlmClient } from "../src/vlm/client.js";

function raw(
  originalNo: string,
  section: string,
  stem = `题目 ${originalNo}`,
  kind: RawQuestion["kind"] = "fill",
): RawQuestion {
  return {
    originalNo,
    section,
    stem,
    kind,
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

describe("题号兜底（#277）", () => {
  it("不撞号的裸号与已有前缀原样保留", () => {
    const questions = [
      raw("1)", "II. Read and finish the tasks"),
      raw("2.", "II. Read and finish the tasks"),
      raw("4", ""),
      raw("III任务二3", "III. Read and finish the tasks"),
    ];
    expect(ensureUniqueQuestionNos(questions).map((question) => question.originalNo)).toEqual([
      "1)",
      "2.",
      "4",
      "III任务二3",
    ]);
  });

  it("跨任务裸号撞号时按 section 补前缀，同前缀再撞加后缀", () => {
    const questions = [
      raw("1)", "I. Read and circle", "一1"),
      raw("1.", "II. Read and finish the tasks", "二任务一1"),
      raw("1.", "II. Read and finish the tasks", "二任务二1"),
      raw("2.", "II. Read and finish the tasks", "二任务一2"),
    ];
    expect(ensureUniqueQuestionNos(questions).map((question) => question.originalNo)).toEqual([
      "I-1",
      "II-1",
      "II-1·2",
      "2.",
    ]);
  });
});

describe("红笔策略", () => {
  it("判断/选择类保留红笔（T/F 答案可能就是红笔）", () => {
    expect(keepsRed(raw("1", "I. Read and choose", "选正确答案", "choice"))).toBe(true);
    expect(keepsRed(raw("任务一 1", "II. Read and finish", "( )1. Liu Ming should go to school.", "fill"))).toBe(true);
    expect(keepsRed(raw("1", "I. Read and circle（圈出含有该发音的单词）", "圈出 /ʃ/", "choice"))).toBe(true);
  });

  it("填空/改写类去红（避免把老师的红笔更正读成答案）", () => {
    expect(keepsRed(raw("1", "II. Read and write（用所给单词的适当形式填空）", "He ____ (go) to school.", "fill"))).toBe(false);
    expect(keepsRed(raw("IV.1", "IV.Rewrite the sentences", "You should take some medicine.", "short"))).toBe(false);
  });

  it("无空格、非改写的短答（判断 T/F）保留红笔", () => {
    expect(keepsRed(raw("任务一 1", "II. Read and finish the tasks", "Li Ming should go to school.", "fill"))).toBe(true);
  });
});

describe("按块切分", () => {
  it("红笔策略不同的题不混在同一块", () => {
    const questions = [
      raw("1", "II", "判断", "choice"),
      raw("2", "II", "判断", "choice"),
      raw("3", "II", "填空", "fill"),
    ];
    const chunks = chunkQuestions(questions);
    expect(chunks.map((chunk) => chunk.length)).toEqual([2, 1]);
  });

  it("同一策略超过 6 题时拆块，每块 ≤6 题", () => {
    const questions = Array.from({ length: 17 }, (_, index) => raw(`${index + 1}`, "II", "填空", "fill"));
    const chunks = chunkQuestions(questions);
    expect(chunks.length).toBe(3);
    expect(chunks.every((chunk) => chunk.length <= 6)).toBe(true);
    expect(chunks.flat().length).toBe(17);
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

interface FakeCall {
  redPresent: boolean;
  count: number;
}

function fakeClient(
  questions: RawQuestion[],
  answers: Record<string, string | null>,
  calls: FakeCall[] = [],
): VlmClient {
  return {
    transcribe: async () => ({ questions }),
    // 合成页没有真实版面：按组数均分，让模板管线拿到可用的段范围
    locateSections: async (_dataUrl: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        top: 0.04 + (index / count) * 0.9,
        bottom: 0.04 + ((index + 1) / count) * 0.9,
      })),
    gradeBlock: async (
      _dataUrl: string,
      asked: RawQuestion[],
      _profile: unknown,
      opts: { redPresent?: boolean } = {},
    ) => {
      calls.push({ redPresent: opts.redPresent === true, count: asked.length });
      return asked.map((question) => ({
        originalNo: question.originalNo,
        studentAnswer: answers[question.originalNo] ?? null,
        correct: (answers[question.originalNo] ?? "x") !== "wrong",
        reason: "合成测试",
      }));
    },
  } as unknown as VlmClient;
}

describe("跨页续题缺选项（#279）", () => {
  const dialogue = (no: string, stem: string) => raw(no, "Part 3 Reading and writing", stem);

  it("本组题干没有选项、学生填的是单字母：标 unknown（p3 页首对话填空 4/5/6）", () => {
    const stem4 = "Sally: What did you do to change? Minmin: 4. ____";
    expect(missingOptionsReason(dialogue("4", stem4), "d", false)).toContain("选项不在本页");
    // 手写 d 被读成 A 也一样：没有选项，对错都不可信
    expect(missingOptionsReason(dialogue("4", stem4), "A", false)).not.toBeNull();
    expect(missingOptionsReason(dialogue("5", "Minmin: And Miss Li always tells me, 5. \"____\"."), "e", false)).not.toBeNull();
    expect(missingOptionsReason(dialogue("6", "Sally: She is right. 6. ____."), "(f)", false)).not.toBeNull();
  });

  it("选项在本页（同组任一题干带选项文本）或学生填的不是选项字母：照常判", () => {
    const stem4 = "Sally: What did you do to change? Minmin: 4. ____";
    expect(missingOptionsReason(dialogue("4", stem4), "d", true)).toBeNull();
    expect(missingOptionsReason(dialogue("4", "He ____ (go) to school by bike."), "go", false)).toBeNull();
    expect(missingOptionsReason(dialogue("4", stem4), null, false)).toBeNull();
    // 没有横线的题不按缺选项处理
    expect(missingOptionsReason(dialogue("4", "Uncle Liu should help his friend."), "b", false)).toBeNull();
  });

  it("判断题的 F 是「错」，不是选项 f：不受影响", () => {
    expect(missingOptionsReason(dialogue("4", "( ) 4. Uncle Liu should help his friend."), "F", false)).toBeNull();
    expect(missingOptionsReason(dialogue("4", "(T/F) Uncle Liu has a backache."), "f", false)).toBeNull();
  });
});

describe("模板管线（合成小图 + 假模型）", () => {
  it("按组裁块：产出与 Question 契约一致的结果", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 100, 140, 180, 220, 260];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      await writeFile(
        photoPath,
        await synthPage(420, 840, cleanLines.map((y) => Math.round(y * 1.4))),
      );

      const questions = [
        raw("1", "II. Read and write", "题一"),
        raw("2", "II. Read and write", "题二"),
      ];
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

  it("判断类保留红笔、填空类去红，一次判 ≤6 题，判对的题二次复核", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 100, 140, 180, 220, 260];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      await writeFile(
        photoPath,
        await synthPage(420, 840, cleanLines.map((y) => Math.round(y * 1.4))),
      );

      const questions = [
        raw("1", "II. Read and finish", "( )1. 判断一", "choice"),
        raw("2", "II. Read and finish", "( )2. 判断二", "choice"),
        raw("3", "II. Read and finish", "填空三"),
      ];
      const calls: FakeCall[] = [];
      await gradePageWithTemplate({
        photoPath,
        pdfPath: "unused.pdf",
        rasterizePdf: async () => clean,
        client: fakeClient(questions, { "1": "T", "2": "F", "3": "go" }, calls),
      });

      // 每块至少一次首判；判对的题会放大复核、判错的题会再判一次，调用次数不固定
      expect(calls.length).toBeGreaterThanOrEqual(3);
      expect(calls.every((call) => call.count <= 6)).toBe(true);
      expect(calls.map((call) => call.redPresent)).toContain(true);
      expect(calls.map((call) => call.redPresent)).toContain(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("单题复核改判「错」后，整块判错复核不能把它翻回「对」", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 100, 140, 180];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      await writeFile(
        photoPath,
        await synthPage(420, 840, cleanLines.map((y) => Math.round(y * 1.4))),
      );

      const questions = [raw("1", "II. Read and write", "He ____ (take) photos."), raw("2", "II. Read and write", "题二")];
      let gradeCalls = 0;
      const client = {
        transcribe: async () => ({ questions }),
        locateSections: async (_dataUrl: string, count: number) =>
          Array.from({ length: count }, (_, index) => ({
            top: 0.04 + (index / count) * 0.9,
            bottom: 0.04 + ((index + 1) / count) * 0.9,
          })),
        gradeBlock: async (_dataUrl: string, asked: RawQuestion[]) => {
          gradeCalls += 1;
          // 首判把 take 判成对（漏判）；后续复核把学生答案“补全”成 are taking，试图翻回对
          return asked.map((question) => ({
            originalNo: question.originalNo,
            studentAnswer: gradeCalls === 1 ? "take" : "are taking",
            correctAnswer: "are taking",
            correct: true,
            reason: "合成测试",
          }));
        },
      } as unknown as VlmClient;

      const result = await gradePageWithTemplate({
        photoPath,
        pdfPath: "unused.pdf",
        rasterizePdf: async () => clean,
        client,
        verifyOne: async () => ({
          originalNo: "1",
          studentAnswer: "take",
          correctAnswer: "are taking",
          correct: false,
          reason: "单题复核",
        }),
      });

      expect(result[0]?.verdict).toBe("wrong");
      expect(result[0]?.studentAnswer).toBe("take");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("判错复核把老师订正句读成学生答案时，不翻回对", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 100, 140, 180];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      await writeFile(
        photoPath,
        await synthPage(420, 840, cleanLines.map((y) => Math.round(y * 1.4))),
      );

      const questions = [raw("3", "III. Read and finish", "____ always helps Alex with his lessons.")];
      let gradeCalls = 0;
      const client = {
        transcribe: async () => ({ questions }),
        locateSections: async (_dataUrl: string, count: number) =>
          Array.from({ length: count }, (_, index) => ({
            top: 0.04 + (index / count) * 0.9,
            bottom: 0.04 + ((index + 1) / count) * 0.9,
          })),
        gradeBlock: async (_dataUrl: string, asked: RawQuestion[]) => {
          gradeCalls += 1;
          return asked.map((question) => ({
            originalNo: question.originalNo,
            studentAnswer: gradeCalls === 1 ? "The music teacher" : "His teacher and classmates",
            correctAnswer: "His teacher and classmates",
            correct: gradeCalls !== 1,
            reason: "合成测试",
          }));
        },
      } as unknown as VlmClient;

      const result = await gradePageWithTemplate({
        photoPath,
        pdfPath: "unused.pdf",
        rasterizePdf: async () => clean,
        client,
      });

      expect(result[0]?.verdict).toBe("wrong");
      expect(result[0]?.studentAnswer).toBe("The music teacher");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("拼写误读（traditinal→traditional）仍能被复核改判对", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 100, 140, 180];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      await writeFile(
        photoPath,
        await synthPage(420, 840, cleanLines.map((y) => Math.round(y * 1.4))),
      );

      const questions = [raw("8", "II. Read and write", "about ____ (tradition) Chinese festivals.")];
      let gradeCalls = 0;
      const client = {
        transcribe: async () => ({ questions }),
        locateSections: async (_dataUrl: string, count: number) =>
          Array.from({ length: count }, (_, index) => ({
            top: 0.04 + (index / count) * 0.9,
            bottom: 0.04 + ((index + 1) / count) * 0.9,
          })),
        gradeBlock: async (_dataUrl: string, asked: RawQuestion[]) => {
          gradeCalls += 1;
          return asked.map((question) => ({
            originalNo: question.originalNo,
            studentAnswer: gradeCalls === 1 ? "traditinal" : "traditional",
            correctAnswer: "traditional",
            correct: gradeCalls !== 1,
            reason: "合成测试",
          }));
        },
      } as unknown as VlmClient;

      const result = await gradePageWithTemplate({
        photoPath,
        pdfPath: "unused.pdf",
        rasterizePdf: async () => clean,
        client,
      });

      expect(result[0]?.verdict).toBe("right");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("判断题块不触发可疑单题复核（红圈规则优先）", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 100, 140, 180];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      await writeFile(
        photoPath,
        await synthPage(420, 840, cleanLines.map((y) => Math.round(y * 1.4))),
      );

      const questions = [
        raw("1", "II. Read and finish", "( )1. 判断一", "choice"),
        raw("2", "II. Read and finish", "( )2. 判断二", "choice"),
      ];
      const client = {
        transcribe: async () => ({ questions }),
        locateSections: async (_dataUrl: string, count: number) =>
          Array.from({ length: count }, (_, index) => ({
            top: 0.04 + (index / count) * 0.9,
            bottom: 0.04 + ((index + 1) / count) * 0.9,
          })),
        gradeBlock: async (_dataUrl: string, asked: RawQuestion[]) =>
          asked.map((question) => ({
            originalNo: question.originalNo,
            studentAnswer: "T",
            correctAnswer: "true",
            correct: true,
            reason: "合成测试",
          })),
      } as unknown as VlmClient;

      let verifyCalls = 0;
      const result = await gradePageWithTemplate({
        photoPath,
        pdfPath: "unused.pdf",
        rasterizePdf: async () => clean,
        client,
        verifyOne: async () => {
          verifyCalls += 1;
          return null;
        },
      });

      expect(verifyCalls).toBe(0);
      expect(result.map((question) => question.verdict)).toEqual(["right", "right"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("页首跨页对话填空 4/5/6（选项在上一页）不进错题，同页其它题照常判（#279）", async () => {
    const dir = await mkdtemp(join(tmpdir(), "template-test-"));
    try {
      const cleanLines = [60, 100, 140, 180, 300, 340, 380, 420];
      const clean = await synthPage(300, 600, cleanLines);
      const photoPath = join(dir, "photo.png");
      await writeFile(
        photoPath,
        await synthPage(420, 840, cleanLines.map((y) => Math.round(y * 1.4))),
      );

      const questions = [
        raw("4", "", "Sally: What did you do to change? Minmin: 4. ____"),
        raw("5", "", "Minmin: And Miss Li always tells me, 5. \"____\"."),
        raw("6", "", "Sally: She is right. 6. ____."),
        raw("任务一 1", "II. Read and finish the tasks", "( )1. Li Ming should go to school.", "fill"),
        raw("任务二 2", "II. Read and finish the tasks", "What should Grandma Zhang eat less? 2. ____"),
      ];
      const seen = new Set<string>();
      const client = {
        transcribe: async () => ({ questions }),
        locateSections: async (_dataUrl: string, count: number) =>
          Array.from({ length: count }, (_, index) => ({
            top: 0.04 + (index / count) * 0.9,
            bottom: 0.04 + ((index + 1) / count) * 0.9,
          })),
        // 首判把 4 读成 A 并把 4/5/6 全判错；复核则改口，用来确认缺选项的题不再进复核
        gradeBlock: async (_dataUrl: string, asked: RawQuestion[]) => {
          const grades: Record<string, [string, string]> = {
            "4": ["A", "d"],
            "5": ["e", "e"],
            "6": ["f", "f"],
            "任务一 1": ["F", "F"],
            "任务二 2": ["Eat less salty food.", "She eats less salt."],
          };
          return asked.map((question) => {
            const first = !seen.has(question.originalNo);
            seen.add(question.originalNo);
            return {
              originalNo: question.originalNo,
              studentAnswer: grades[question.originalNo]![first ? 0 : 1],
              correctAnswer: grades[question.originalNo]![1],
              correct: !first,
              reason: "合成测试",
            };
          });
        },
      } as unknown as VlmClient;
      let verifyCalls = 0;

      const result = await gradePageWithTemplate({
        photoPath,
        pdfPath: "unused.pdf",
        rasterizePdf: async () => clean,
        client,
        verifyOne: async (_url: string, question: { originalNo: string }) => {
          verifyCalls += 1;
          return { originalNo: question.originalNo, studentAnswer: "x", correctAnswer: "y", correct: true, reason: "单题复核" };
        },
      });

      expect(result.map((question) => question.verdict)).toEqual([
        "unknown",
        "unknown",
        "unknown",
        "wrong",
        "wrong",
      ]);
      expect(result[0]).toMatchObject({
        studentAnswer: "A",
        solverAnswer: null,
        confidence: 0,
        evidence: { mode: "template", excludedBySubject: true },
      });
      expect(String(result[0]?.evidence?.reason)).toContain("选项不在本页");
      expect(result[3]?.evidence?.excludedBySubject).toBeUndefined();
      expect(verifyCalls).toBe(0);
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
