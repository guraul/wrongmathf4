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
  /** 实际用的外扩比例（0 表示没扩） */
  padding: number;
}

/** 边检阈值：裁剪边上深色像素比例超过它，就认为图被切断了 */
const EDGE_INK_RATIO = 0.004;

/**
 * 按归一化框从整页图里裁一块，输出 data URL。
 *
 * 复刻卷里画不出来的图（几何证明图、带花纹的表）就走这条路：直接把照片上那一块贴回去，
 * 比参数化重画保真，也不怕模型编错坐标。
 *
 * 模型给的框通常贴得很紧，外框线经常正好压在裁剪边上，一裁就断。所以：
 * 先统一留 2% 边距；再检查裁剪框四周 2px 的深色像素，超过阈值就按 4%/8%/12% 逐级外扩重裁。
 */
export async function cropToDataUrl(
  img: RgbaImage,
  box: readonly [number, number, number, number],
  opts: { padding?: number } = {},
): Promise<CropResult | null> {
  const base = opts.padding ?? 0.02;
  const attempts = [base, base * 2, base * 4, base * 6];
  let last: { left: number; top: number; width: number; height: number; padding: number } | null = null;

  for (const padding of attempts) {
    const rect = clampRect(img, box, padding);
    if (rect === null) return last === null ? null : encodeCrop(img, last);
    last = { ...rect, padding };
    if (!borderHasInk(img, rect)) break;
  }

  if (last === null) return null;
  return encodeCrop(img, last);
}

function clampRect(
  img: RgbaImage,
  box: readonly [number, number, number, number],
  padding: number,
): { left: number; top: number; width: number; height: number } | null {
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  const x = clamp(box[0], 0, 1);
  const y = clamp(box[1], 0, 1);
  const w = clamp(box[2], 0, 1);
  const h = clamp(box[3], 0, 1);

  const left = Math.round(clamp(x - padding, 0, 1) * img.width);
  const top = Math.round(clamp(y - padding, 0, 1) * img.height);
  const right = Math.round(clamp(x + w + padding, 0, 1) * img.width);
  const bottom = Math.round(clamp(y + h + padding, 0, 1) * img.height);

  const width = right - left;
  const height = bottom - top;
  if (width < 8 || height < 8) return null;
  return { left, top, width, height };
}

/** 裁剪框四周 2px 上的深色像素比例 */
function borderHasInk(
  img: RgbaImage,
  rect: { left: number; top: number; width: number; height: number },
): boolean {
  const dark = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
    const i = (y * img.width + x) * 4;
    const luma = 0.299 * (img.data[i] ?? 0) + 0.587 * (img.data[i + 1] ?? 0) + 0.114 * (img.data[i + 2] ?? 0);
    return luma < 150;
  };

  let ink = 0;
  let total = 0;
  const band = 2;
  for (let d = 0; d < band; d += 1) {
    for (let x = rect.left; x < rect.left + rect.width; x += 1) {
      for (const y of [rect.top + d, rect.top + rect.height - 1 - d]) {
        total += 1;
        if (dark(x, y)) ink += 1;
      }
    }
    for (let y = rect.top; y < rect.top + rect.height; y += 1) {
      for (const x of [rect.left + d, rect.left + rect.width - 1 - d]) {
        total += 1;
        if (dark(x, y)) ink += 1;
      }
    }
  }

  return total > 0 && ink / total > EDGE_INK_RATIO;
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
  const img = await loadImage(path);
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
