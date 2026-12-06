import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { removeRedInk } from "../src/ingest/dered.js";
import { redMask } from "../src/ingest/pixels.js";
import { loadImage } from "../src/ingest/io.js";
import { englishProfile, isWritingSection, mathProfile } from "../src/subject/index.js";

describe("去掉老师红笔", () => {
  it("红笔像素被刷白，黑笔学生答案保留", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dered-test-"));
    const path = join(dir, "page.png");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">
      <rect width="100%" height="100%" fill="#fff"/>
      <text x="10" y="60" font-size="30" fill="#111">take</text>
      <text x="110" y="40" font-size="30" fill="#d00">are taking</text>
    </svg>`;
    await writeFile(path, await sharp(Buffer.from(svg)).png().toBuffer());

    const before = redMask(await loadImage(path));
    expect(before.redPixels).toBeGreaterThan(0);

    const dered = await removeRedInk(path);
    const outPath = join(dir, "dered.png");
    await writeFile(outPath, dered.buffer);
    const after = redMask(await loadImage(outPath));

    expect(after.redPixels).toBe(0);
    // 黑笔还在：去红图里仍有深色像素
    const { data } = await sharp(outPath).greyscale().raw().toBuffer({ resolveWithObject: true });
    expect([...data].filter((v) => v < 80).length).toBeGreaterThan(20);

    await rm(dir, { recursive: true, force: true });
  });

  it("尺寸与原图一致（坐标不会偏）", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dered-test-"));
    const path = join(dir, "page.png");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="321" height="123"><rect width="100%" height="100%" fill="#fff"/><text x="10" y="60" fill="#d00">红</text></svg>`;
    await writeFile(path, await sharp(Buffer.from(svg)).png().toBuffer());
    const dered = await removeRedInk(path);
    expect(dered.width).toBe(321);
    expect(dered.height).toBe(123);
    await rm(dir, { recursive: true, force: true });
  });
});

describe("学科开关", () => {
  it("英语转写前去红笔，数学不去", () => {
    expect(englishProfile.usesRedRemovedTranscribe).toBe(true);
    expect(mathProfile.usesRedRemovedTranscribe).toBeUndefined();
  });

  it("总标题 Reading and writing 不当作作文，真写作小节才排除", () => {
    expect(isWritingSection("Part 3 Reading and writing(阅读与写作)")).toBe(false);
    expect(isWritingSection("IV Writing (写作)")).toBe(true);
    expect(isWritingSection("作文")).toBe(true);
    const excluded = englishProfile.excludeReason?.({
      section: "Part 3 Reading and writing",
      stem: "1. You should take some medicine.(对画线部分提问)",
      subjective: false,
    });
    expect(excluded).toBeNull();
  });

  it("选项不在本页的补全对话判 unknown（学生填对 d/e/f 曾被误判）", () => {
    const reason = englishProfile.excludeReason?.({
      section: "Part 3 Reading and writing",
      stem: "Sally: What did you do to change? Minmin: 4. ____",
      studentAnswer: "d",
      subjective: false,
    });
    expect(reason).toContain("补全对话的选项在上一页");
  });

  it("题干里带选项列表的选择题不受影响", () => {
    const reason = englishProfile.excludeReason?.({
      section: "Part 3 Reading and writing",
      stem: "1. ____? A. What's the matter? B. I'm sorry. C. Not at all.",
      studentAnswer: "a",
      subjective: false,
    });
    expect(reason).toBeNull();
  });

  it("语音辨析题判 unknown，不进错题", () => {
    const reason = englishProfile.excludeReason?.({
      section: "Part 2",
      stem: "1./fr/ She used to sit at the front of the classroom.",
      subjective: false,
    });
    expect(reason).toContain("语音辨析");
  });
});
