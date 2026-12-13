import sharp from "sharp";

import { loadImage } from "./io.js";
import { redMask } from "./pixels.js";

/** 去掉红笔后的整页图（PNG 缓冲，尺寸不变） */
export interface DeInked {
  buffer: Buffer;
  width: number;
  height: number;
}

/**
 * 把老师红笔刷成白色，得到「只有学生黑笔答案」的干净页。
 *
 * 2026-12-06 实测：同一页里模型有时能把「take」和老师红笔「are taking」分开，
 * 有时又把「traditional」「temperature」当成学生答案——靠提示词约束不稳定。
 * 物理上把红字抹掉后，转写只能读到学生自己写的内容。
 *
 * 只用于「读学生答案」这一步；老师标记仍看原图（数学的红叉、英语的红圈都在原图上）。
 */
export interface RedRemovalOptions {
  /** 用更激进的红笔阈值（裁块专用）：把浅红更正也清掉，见 `isRedInkLoose` */
  loose?: boolean;
}

export async function removeRedInk(input: string | Buffer, opts: RedRemovalOptions = {}): Promise<DeInked> {
  // 传 Buffer 时直接当作已放大好的图（转写前那步会先放大到长边 3000，
  // 去红必须作用在放大后的图上，否则小字会重新变糊）
  const img =
    typeof input === "string"
      ? await loadImage(input)
      : await sharp(input)
          .rotate()
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true })
          .then(({ data, info }) => ({
            width: info.width,
            height: info.height,
            data: new Uint8ClampedArray(data),
          }));
  const { mask } = redMask(img, { loose: opts.loose === true });
  const data = new Uint8ClampedArray(img.data);

  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue;
    const o = i * 4;
    data[o] = 255;
    data[o + 1] = 255;
    data[o + 2] = 255;
  }

  const buffer = await sharp(Buffer.from(data), {
    raw: { width: img.width, height: img.height, channels: 4 },
  })
    .png()
    .toBuffer();

  return { buffer, width: img.width, height: img.height };
}
