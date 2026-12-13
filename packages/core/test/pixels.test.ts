import { describe, expect, it } from "vitest";

import {
  isRedInk,
  isRedInkLoose,
  redMask,
  targetSize,
  visualizeMask,
  type RgbaImage,
} from "../src/ingest/pixels.js";

function makeImage(pixels: Array<[number, number, number]>): RgbaImage {
  const data = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  });
  return { width: pixels.length, height: 1, data };
}

describe("红笔判定", () => {
  it("认得老师红笔的典型色", () => {
    expect(isRedInk(200, 60, 50)).toBe(true);
    expect(isRedInk(160, 120, 130)).toBe(true);
  });

  it("裁块用的宽松阈值能抓到保守阈值漏掉的浅红（压在答案上的淡粉更正）", () => {
    // r-g=20：保守阈值（≥22）漏掉，宽松阈值（≥15）抓到
    expect(isRedInk(150, 130, 125)).toBe(false);
    expect(isRedInkLoose(150, 130, 125)).toBe(true);
    const strict = redMask(makeImage([[150, 130, 125]]));
    const loose = redMask(makeImage([[150, 130, 125]]), { loose: true });
    expect(strict.redPixels).toBe(0);
    expect(loose.redPixels).toBe(1);
  });

  it("宽松阈值仍不把灰纸/铅笔算成红", () => {
    expect(isRedInkLoose(150, 150, 150)).toBe(false);
    expect(isRedInkLoose(120, 110, 105)).toBe(false);
  });

  it("不把灰纸、铅笔、暗部算成红", () => {
    expect(isRedInk(150, 150, 150)).toBe(false); // 中性灰
    expect(isRedInk(120, 110, 105)).toBe(false); // 偏黄纸面
    expect(isRedInk(80, 40, 30)).toBe(false); // 亮度过低
  });
});

describe("掩膜", () => {
  it("统计红像素占比", () => {
    const img = makeImage([
      [200, 60, 50],
      [150, 150, 150],
      [210, 70, 60],
      [120, 120, 118],
    ]);
    const result = redMask(img);

    expect(result.redPixels).toBe(2);
    expect(result.totalPixels).toBe(4);
    expect(result.ratio).toBeCloseTo(0.5);
    expect(Array.from(result.mask)).toEqual([1, 0, 1, 0]);
  });

  it("可视化时红像素变纯红、其余压成灰", () => {
    const img = makeImage([
      [200, 60, 50],
      [150, 150, 150],
    ]);
    const { mask } = redMask(img);
    const out = visualizeMask(img, mask);

    expect(Array.from(out.data.slice(0, 4))).toEqual([220, 0, 0, 255]);
    const grey = Array.from(out.data.slice(4, 7));
    expect(grey[0]).toBe(grey[1]);
    expect(grey[1]).toBe(grey[2]);
  });
});

describe("放大尺寸", () => {
  it("默认放大 2.5 倍，长边不超过 3000", () => {
    expect(targetSize(1080, 1920)).toEqual({ width: 1688, height: 3000 });
  });

  it("长边未超上限时按倍数放大", () => {
    expect(targetSize(600, 800)).toEqual({ width: 1500, height: 2000 });
  });

  it("倍数小于 1 时按 1 处理，不缩小", () => {
    expect(targetSize(1080, 1920, { scale: 0.5 })).toEqual({ width: 1080, height: 1920 });
  });

  it("原图长边已超过上限时，按上限收缩（控制 token）", () => {
    expect(targetSize(4000, 2000)).toEqual({ width: 3000, height: 1500 });
  });
});
