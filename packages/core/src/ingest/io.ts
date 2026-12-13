import sharp from "sharp";

import { targetSize, type RgbaImage, type UpscaleOptions } from "./pixels.js";

/** 解码成 RGBA 原始像素，并按 EXIF 摆正（手机拍的照片常常带旋转标记）。 */
export async function loadImage(path: string): Promise<RgbaImage> {
  const { data, info } = await sharp(path)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data),
  };
}

/**
 * 内存里的图解码成 RGBA 原始像素（pdftoppm 转出来的清洁页走这条）。
 * 与 `loadImage` 同一口径：按 EXIF 摆正、补 alpha。
 */
export async function loadImageBuffer(buffer: Buffer): Promise<RgbaImage> {
  const { data, info } = await sharp(buffer)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data),
  };
}

export function encodePng(img: RgbaImage): Promise<Buffer> {
  return sharp(Buffer.from(img.data), {
    raw: { width: img.width, height: img.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

export interface CropResult {
  dataUrl: string;
  width: number;
  height: number;
  /** 实际用的外扩比例（默认 1%，被切断的边会更大） */
  padding: number;
}

/**
 * 一条边被判为「图被切断」的条件：裁剪边内侧的深色像素里有**连续成段的线**。
 *
 * 不能用「深色像素比例」一刀切：作业照片里图旁边常贴着文字（第 9 题左侧就是），
 * 那样每一级都会触发外扩，反而把邻题文字越拉越多。外框线被切的特征是沿边缘有连续的
 * 黑色长条（≥ 40px），而文字是散落的短笔画，用最长连续段区分。
 */
const EDGE_RUN_PX = 40;
/** 单侧最多外扩到 12% 页宽 */
const MAX_SIDE_PADDING = 0.12;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Side = "left" | "top" | "right" | "bottom";

/**
 * 按归一化框从整页图里裁一块，输出 data URL。
 *
 * 复刻卷里画不出来的图（几何证明图、带花纹的表）就走这条路：直接把照片上那一块贴回去，
 * 比参数化重画保真，也不怕模型编错坐标。
 *
 * 模型给的框通常贴得很紧，外框线容易正好压在裁剪边上被切断。所以按**边**判断：
 * 哪条边检出了被切断的线，就只把那条边往外扩（2% → 4% → 8% → 12%），其它边不动——
 * 避免为了补一条边把旁边题目的文字一起拉进来。
 */
export async function cropToDataUrl(
  img: RgbaImage,
  box: readonly [number, number, number, number],
  opts: { padding?: number } = {},
): Promise<CropResult | null> {
  const base = opts.padding ?? 0.01;
  const pad: Record<Side, number> = { left: base, top: base, right: base, bottom: base };

  for (let round = 0; round < 3; round += 1) {
    const rect = rectFor(img, box, pad);
    if (rect === null) return null;
    const cut = cutSides(img, rect);
    if (cut.length === 0) break;
    let grew = false;
    for (const side of cut) {
      const next = Math.min(MAX_SIDE_PADDING, pad[side] * 2);
      if (next > pad[side]) {
        pad[side] = next;
        grew = true;
      }
    }
    if (!grew) break;
  }

  const rect = rectFor(img, box, pad);
  if (rect === null) return null;
  return encodeCrop(img, { ...rect, padding: Math.max(...Object.values(pad)) });
}

function rectFor(
  img: RgbaImage,
  box: readonly [number, number, number, number],
  pad: Record<Side, number>,
): Rect | null {
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  const x = clamp(box[0], 0, 1);
  const y = clamp(box[1], 0, 1);
  const w = clamp(box[2], 0, 1);
  const h = clamp(box[3], 0, 1);

  const left = Math.round(clamp(x - pad.left, 0, 1) * img.width);
  const top = Math.round(clamp(y - pad.top, 0, 1) * img.height);
  const right = Math.round(clamp(x + w + pad.right, 0, 1) * img.width);
  const bottom = Math.round(clamp(y + h + pad.bottom, 0, 1) * img.height);

  const width = right - left;
  const height = bottom - top;
  if (width < 8 || height < 8) return null;
  return { left, top, width, height };
}

/** 哪几条边的内侧有「被切断的连续黑线」 */
function cutSides(img: RgbaImage, rect: Rect): Side[] {
  const dark = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
    const i = (y * img.width + x) * 4;
    const luma =
      0.299 * (img.data[i] ?? 0) + 0.587 * (img.data[i + 1] ?? 0) + 0.114 * (img.data[i + 2] ?? 0);
    return luma < 150;
  };

  const longestRun = (points: Array<[number, number]>): number => {
    let best = 0;
    let run = 0;
    for (const [x, y] of points) {
      if (dark(x, y)) {
        run += 1;
        best = Math.max(best, run);
      } else {
        run = 0;
      }
    }
    return best;
  };

  // 每条边取内侧 2px，沿边走一圈；任一像素列的连续段够长就算被切断
  const band = 2;
  const rows: Array<[number, number]> = [];
  for (let x = rect.left; x < rect.left + rect.width; x += 1) rows.push([x, rect.top]);
  const rowsBottom: Array<[number, number]> = [];
  for (let x = rect.left; x < rect.left + rect.width; x += 1) rowsBottom.push([x, rect.top + rect.height - 1]);
  const colsLeft: Array<[number, number]> = [];
  for (let y = rect.top; y < rect.top + rect.height; y += 1) colsLeft.push([rect.left, y]);
  const colsRight: Array<[number, number]> = [];
  for (let y = rect.top; y < rect.top + rect.height; y += 1) colsRight.push([rect.left + rect.width - 1, y]);

  // 两侧都要查：线被切断时墨迹压在裁剪线上；边框线也可能整条落在裁剪线外 1–2px，
  // 这时只有往外看才能发现（真机第 10 题②的价格表左框就是这么丢的）。
  const checkBoth = (
    points: Array<[number, number]>,
    inward: (d: number) => Array<[number, number]>,
    outward: (d: number) => Array<[number, number]>,
  ): boolean => {
    for (let d = 0; d < band; d += 1) {
      if (longestRun(inward(d)) >= EDGE_RUN_PX) return true;
      if (longestRun(outward(d)) >= EDGE_RUN_PX) return true;
    }
    return false;
  };

  const sides: Side[] = [];
  if (checkBoth(rows, (d) => rows.map(([x, y]) => [x, y + d]), (d) => rows.map(([x, y]) => [x, y - 1 - d]))) {
    sides.push("top");
  }
  if (
    checkBoth(rowsBottom, (d) => rowsBottom.map(([x, y]) => [x, y - d]), (d) => rowsBottom.map(([x, y]) => [x, y + 1 + d]))
  ) {
    sides.push("bottom");
  }
  if (checkBoth(colsLeft, (d) => colsLeft.map(([x, y]) => [x + d, y]), (d) => colsLeft.map(([x, y]) => [x - 1 - d, y]))) {
    sides.push("left");
  }
  if (
    checkBoth(colsRight, (d) => colsRight.map(([x, y]) => [x - d, y]), (d) => colsRight.map(([x, y]) => [x + 1 + d, y]))
  ) {
    sides.push("right");
  }
  return sides;
}

async function encodeCrop(
  img: RgbaImage,
  rect: { left: number; top: number; width: number; height: number; padding: number },
): Promise<CropResult> {
  const buffer = await sharp(Buffer.from(img.data), {
    raw: { width: img.width, height: img.height, channels: 4 },
  })
    .extract({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })
    .png()
    .toBuffer();

  return {
    dataUrl: `data:image/png;base64,${buffer.toString("base64")}`,
    width: rect.width,
    height: rect.height,
    padding: rect.padding,
  };
}

export interface PreparedImage {
  buffer: Buffer;
  width: number;
  height: number;
}

/**
 * 送模型前的预处理：摆正 → 按长边放大（默认 2.5×，上限 3000px）→ PNG。
 * 只放大不缩小，见 pixels.ts 里 targetSize 的说明。
 */
export async function prepareForModel(
  path: string,
  opts: UpscaleOptions = {},
): Promise<PreparedImage> {
  return prepareImageForModel(await loadImage(path), opts);
}

/** 已经解码好的图（内存里的清洁页）走同一套放大口径 */
export async function prepareBufferForModel(
  buffer: Buffer,
  opts: UpscaleOptions = {},
): Promise<PreparedImage> {
  return prepareImageForModel(await loadImageBuffer(buffer), opts);
}

export async function prepareImageForModel(img: RgbaImage, opts: UpscaleOptions = {}): Promise<PreparedImage> {
  const size = targetSize(img.width, img.height, opts);

  const buffer = await sharp(Buffer.from(img.data), {
    raw: { width: img.width, height: img.height, channels: 4 },
  })
    .resize(size.width, size.height, { kernel: "lanczos3" })
    .png()
    .toBuffer();

  return { buffer, width: size.width, height: size.height };
}

/** 直接给模型接口用的 data URL。 */
export async function prepareDataUrl(path: string, opts: UpscaleOptions = {}): Promise<string> {
  const prepared = await prepareForModel(path, opts);
  return `data:image/png;base64,${prepared.buffer.toString("base64")}`;
}
