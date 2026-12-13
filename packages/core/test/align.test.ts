import { describe, expect, it } from "vitest";

import {
  alignBlock,
  alignColumns,
  alignProfiles,
  buildInkMask,
  darkProfile,
  detectBlocks,
  mapRow,
  projectInk,
  type InkMask,
} from "../src/ingest/align.js";
import { loadImageBuffer } from "../src/ingest/io.js";
import type { RgbaImage } from "../src/ingest/pixels.js";

/** 白底 + 黑色矩形条带，造合成小图（不读盘、不依赖大图） */
function makeImage(width: number, height: number, ink: (x: number, y: number) => boolean): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const value = ink(x, y) ? 0 : 255;
      data[o] = value;
      data[o + 1] = value;
      data[o + 2] = value;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** 一段「文字行」投影：每 10 行里前 4 行有墨，模拟行距 */
function textProfile(lines: number, pitch = 16, lineHeight = 6): number[] {
  const profile = new Array<number>(lines * pitch).fill(0);
  for (let line = 0; line < lines; line++) {
    for (let d = 0; d < lineHeight; d++) profile[line * pitch + d] = 80 + line;
  }
  return profile;
}

describe("墨迹投影", () => {
  it("行投影只在有内容的位置计数", () => {
    const img = makeImage(40, 30, (_x, y) => y >= 10 && y < 12);
    const row = darkProfile(img, "row");
    expect(row[10]).toBe(40);
    expect(row[11]).toBe(40);
    expect(row[9]).toBe(0);
    expect(row[12]).toBe(0);
  });

  it("列投影支持限定行范围（按块求列投影）", () => {
    const img = makeImage(30, 40, (x, y) => x >= 5 && x < 7 && y >= 20 && y < 24);
    const col = darkProfile(img, "column", { from: 18, to: 26 });
    expect(col[5]).toBe(4);
    expect(col[6]).toBe(4);
    // 不限定范围时也是 4（图里只有这一处在 y>=20）
    expect(darkProfile(img, "column")[5]).toBe(4);
  });

  it("均匀暗背景不算墨迹：局部反差才能把桌面/阴影排除掉", () => {
    const img = makeImage(60, 60, () => false);
    // 整张压成均匀深灰
    for (let i = 0; i < img.width * img.height; i++) {
      const o = i * 4;
      img.data[o] = 100;
      img.data[o + 1] = 100;
      img.data[o + 2] = 100;
    }
    const mask = buildInkMask(img);
    expect([...mask.data].every((v) => v === 0)).toBe(true);

    // 深灰底上画一条更黑的线：有局部反差，要算墨迹
    for (let x = 0; x < 60; x++) {
      const o = (30 * 60 + x) * 4;
      img.data[o] = 10;
      img.data[o + 1] = 10;
      img.data[o + 2] = 10;
    }
    const mask2 = buildInkMask(img);
    expect([...mask2.data].reduce((sum, v) => sum + v, 0)).toBeGreaterThan(40);
  });

  it("空图不炸：全白投影全 0", () => {
    const img = makeImage(10, 10, () => false);
    expect(darkProfile(img, "row")).toEqual(new Array(10).fill(0));
    expect(detectBlocks(darkProfile(img, "row"))).toEqual([]);
  });
});

describe("按空白切块", () => {
  it("空白明显大于行距才切：普通行距不切、大题间距切", () => {
    // 两段：每段 4 行、行距 10；两段之间空 40 行
    const profile = [
      ...new Array(40).fill(0),
      ...textProfile(4),
      ...new Array(40).fill(0),
      ...textProfile(4),
      ...new Array(20).fill(0),
    ];
    const blocks = detectBlocks(profile);
    expect(blocks.length).toBe(2);
    expect(blocks[0]).toEqual({ start: 40, end: 94 });
    expect(blocks[1]?.start).toBe(144);
  });

  it("行距均匀、没有大空白时整页一块", () => {
    const profile = textProfile(20);
    const blocks = detectBlocks(profile);
    expect(blocks.length).toBe(1);
    expect(blocks[0]).toEqual({ start: 0, end: 20 * 16 - 10 });
  });

  it("gapFactor 调大后原本的切点会合并", () => {
    const profile = [
      ...textProfile(3),
      ...new Array(30).fill(0),
      ...textProfile(3),
      ...new Array(200).fill(0),
      ...textProfile(3),
    ];
    expect(detectBlocks(profile, { gapFactor: 1.8 }).length).toBe(3);
    expect(detectBlocks(profile, { gapFactor: 5 }).length).toBe(2);
  });

  it("前导/尾随空白不算块", () => {
    const profile = [...new Array(30).fill(0), ...textProfile(3), ...new Array(30).fill(0)];
    const blocks = detectBlocks(profile);
    expect(blocks.length).toBe(1);
    expect(blocks[0]?.start).toBe(30);
  });
});

describe("块级对齐", () => {
  it("能找回缩放与偏移（清洁页 → 原图仿射）", () => {
    const scale = 1.45;
    const offset = 37;
    const clean = textProfile(16, 18, 7);
    const photoLength = Math.ceil(clean.length * scale) + 80;
    const photo = new Array<number>(photoLength).fill(0);
    for (let j = 0; j < photoLength; j++) {
      const i = Math.round((j - offset) / scale);
      photo[j] = i >= 0 && i < clean.length ? (clean[i] ?? 0) : 0;
    }

    const result = alignBlock(clean, photo);
    expect(result.score).toBeGreaterThan(0.9);
    expect(Math.abs(result.scale - scale)).toBeLessThan(0.02);
    expect(Math.abs(result.offset - offset)).toBeLessThanOrEqual(2);
    // mapRow：清洁页局部行 → 原图行
    expect(mapRow(100, result)).toBeCloseTo(result.scale * 100 + result.offset, 6);
  });

  it("完全对不上的两块相关度低（上层据此回退）", () => {
    const clean = textProfile(10, 18, 6);
    const photo = new Array<number>(clean.length).fill(0);
    // 原图这块几乎空白，只有一条随机墨线
    photo[Math.floor(photo.length / 3)] = 5;
    const result = alignProfiles(clean, photo);
    expect(result.score).toBeLessThan(0.5);
  });

  it("投影太短时判失败，不硬凑缩放", () => {
    const result = alignBlock([1, 2, 3, 4], [1, 2, 3, 4, 5, 6]);
    expect(result.score).toBe(0);
  });

  it("横向对齐固定缩放、只搜偏移", () => {
    const clean = textProfile(10, 18, 6);
    const scale = 1.4;
    const offset = 21;
    const photo = new Array<number>(Math.ceil(clean.length * scale) + 50).fill(0);
    for (let j = 0; j < photo.length; j++) {
      const i = Math.round((j - offset) / scale);
      photo[j] = i >= 0 && i < clean.length ? (clean[i] ?? 0) : 0;
    }
    const result = alignColumns(clean, photo, scale);
    expect(result.score).toBeGreaterThan(0.9);
    expect(Math.abs(result.offset - offset)).toBeLessThanOrEqual(2);
  });

  it("空/全零投影不抛错", () => {
    expect(alignBlock([], []).score).toBe(0);
    expect(alignBlock(new Array(50).fill(0), new Array(50).fill(0)).score).toBe(0);
  });
});

describe("墨迹掩膜类型", () => {
  it("projectInk 与 darkProfile 结果一致", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40">
      <rect width="100%" height="100%" fill="#fff"/>
      <rect x="5" y="10" width="40" height="4" fill="#000"/>
    </svg>`;
    const sharp = (await import("sharp")).default;
    const img = await loadImageBuffer(await sharp(Buffer.from(svg)).png().toBuffer());
    const mask: InkMask = buildInkMask(img);
    expect(projectInk(mask, "row")).toEqual(darkProfile(img, "row"));
  });
});
