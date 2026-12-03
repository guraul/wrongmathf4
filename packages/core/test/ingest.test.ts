import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { cropToDataUrl } from "../src/ingest/io.js";

import { loadImage, prepareForModel } from "../src/ingest/io.js";
import { redMask } from "../src/ingest/pixels.js";

const FIXTURES = fileURLToPath(new URL("../../../test/fixtures/2026-11-17/", import.meta.url));
const PAGE_1 = `${FIXTURES}p1-geo5.jpg`;
const PAGE_2 = `${FIXTURES}p2-geo6.jpg`;

describe("读图", () => {
  it("解出原始像素尺寸", async () => {
    const img = await loadImage(PAGE_1);
    expect(img.width).toBe(1080);
    expect(img.height).toBe(1920);
    expect(img.data.length).toBe(1080 * 1920 * 4);
  });
});

describe("红笔掩膜（真实卷面）", () => {
  it.each([
    ["第一页（组合图形）", PAGE_1],
    ["第二页（公顷与面积）", PAGE_2],
  ])("%s 的红像素占比落在合理区间", async (_label, path) => {
    const img = await loadImage(path);
    const { ratio } = redMask(img);

    // 实测第一页 0.6%、第二页 1.1%；留到 0.4%–3%，阈值漂 3 倍就红
    expect(ratio).toBeGreaterThan(0.004);
    expect(ratio).toBeLessThan(0.03);
  });
});

describe("送模型前的预处理", () => {
  it("放大到长边 3000 并输出 PNG", async () => {
    const prepared = await prepareForModel(PAGE_1);

    expect(prepared.width).toBe(1688);
    expect(prepared.height).toBe(3000);
    expect(prepared.buffer.length).toBeGreaterThan(100_000);
    // PNG magic
    expect(prepared.buffer.subarray(1, 4).toString("ascii")).toBe("PNG");
  });
});

/** 造一张白底图，可选在指定矩形上画黑线（模拟图的外框） */
function blank(width: number, height: number): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function drawRect(
  img: { width: number; height: number; data: Uint8ClampedArray },
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (x !== x0 && x !== x1 - 1 && y !== y0 && y !== y1 - 1) continue;
      const i = (y * img.width + x) * 4;
      img.data[i] = 0;
      img.data[i + 1] = 0;
      img.data[i + 2] = 0;
    }
  }
}

describe("裁图留边距与边检外扩", () => {
  it("纯白区域裁图不会多扩（只留默认 2%）", async () => {
    const img = blank(200, 200);
    const crop = await cropToDataUrl(img, [0.4, 0.4, 0.2, 0.2]);
    expect(crop).not.toBeNull();
    // 0.2 页宽 = 40px，加 2% 边距 ≈ 48px 上下
    expect(crop?.width).toBeGreaterThanOrEqual(44);
    expect(crop?.width).toBeLessThanOrEqual(52);
  });

  it("裁剪边压到连续黑线时，只扩被切断的那条边", async () => {
    const img = blank(200, 200);
    // 一条横贯全图的黑线正好落在默认 1% 边距的裁剪上沿（y=38）
    drawRect(img, 0, 38, 200, 40);
    const crop = await cropToDataUrl(img, [0.2, 0.2, 0.5, 0.3]);
    expect(crop).not.toBeNull();
    // 上沿外扩后越过黑线：高度变大（1% 时 64px）
    expect(crop?.height ?? 0).toBeGreaterThan(64);
    // 左右两侧没有黑线，宽度不跟着涨（只有 2% 边距）
    expect(crop?.width ?? 0).toBeLessThan(120);
  });

  it("边缘只有散落文字笔画时不外扩（避免把邻题文字拉进来）", async () => {
    const img = blank(200, 200);
    // 裁剪左沿在 x=68（0.35×200 − 1% 边距）；把 3px 短笔画点进边界带内（x=68–70），
    // 模拟贴着边散落的文字：每一段都短于 40px，按连续段判据不算"线"
    for (let y = 50; y < 150; y += 8) drawRect(img, 68, y, 71, y + 3);
    const crop = await cropToDataUrl(img, [0.35, 0.3, 0.4, 0.4]);
    expect(crop).not.toBeNull();
    expect(crop?.padding ?? 0).toBeLessThanOrEqual(0.011);
  });

  it("边框线落在裁剪线外侧时也会外扩", async () => {
    const img = blank(200, 200);
    // 裁剪框 [0.2,0.2,0.5,0.3] 加 1% 边距后左沿在 x=38；竖线画在 x=36–37（恰好在外侧）
    for (let y = 30; y < 130; y += 1) drawRect(img, 36, y, 38, y + 1);
    const crop = await cropToDataUrl(img, [0.2, 0.2, 0.5, 0.3]);
    expect(crop).not.toBeNull();
    // 左沿外扩后宽度变大（1% 时 104px）
    expect(crop?.width ?? 0).toBeGreaterThan(104);
  });

  it("框太小（不足 8px）返回 null", async () => {
    const img = blank(200, 200);
    expect(await cropToDataUrl(img, [0.5, 0.5, 0.005, 0.005], { padding: 0 })).toBeNull();
  });

});
