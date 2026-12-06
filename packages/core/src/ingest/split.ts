import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";

/**
 * 对开双页照片的判定阈值。
 *
 * A4 单页竖拍约 0.71，横拍约 1.41；把卷子摊开拍两页时约 1.6–1.8。
 * 只有明显更宽的长条才当对开处理——单页横拍误切会让一道题被劈成两半。
 */
export const SPREAD_RATIO = 1.55;

export type SpreadAxis = "vertical" | "horizontal";

/**
 * 判断一张照片里是不是左右并排了两页（只需看宽高比）。
 *
 * 只自动切「横拍的对开」：宽 > 高且比例 ≥ 1.55（A4 单页横拍约 1.41，切不误）。
 * 竖拍照片一律不切——竖拍的单页和对开两页叠放在像素上一样高窄，
 * 只看比例分不开，误切会把一道题劈成两半（数学卷竖拍占多数）。
 * 竖拍的对开请重新横拍，或一页一张。
 */
export function spreadAxis(width: number, height: number): SpreadAxis | null {
  if (width <= 0 || height <= 0) return null;
  return width / height >= SPREAD_RATIO ? "vertical" : null;
}

/** 是否像对开双页（任一长边明显超过短边的 1.55 倍） */
export function looksLikeSpread(width: number, height: number): boolean {
  return spreadAxis(width, height) !== null;
}

export interface SplitSpread {
  /** 左右两页的临时文件 */
  paths: [string, string];
  cleanup: () => Promise<void>;
}

/**
 * 把对开照片切成左右两页。
 *
 * 2026-12-06 真实英语批次实测：整张对开图直接转写会把老师红笔更正读成学生答案、
 * 大量漏标记，还会因内容太密触发输出截断；切成单页后同一页的三处红笔更正
 * （take→are taking、drinks→drink、temperature）全部正确读出。
 */
export async function splitSpread(imagePath: string): Promise<SplitSpread> {
  const meta = await sharp(imagePath).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const axis = spreadAxis(width, height);
  if (axis === null) throw new Error(`不是对开双页照片（${width}x${height}）`);

  const left = join(tmpdir(), `wrongmath-spread-${randomUUID()}-l.jpg`);
  const right = join(tmpdir(), `wrongmath-spread-${randomUUID()}-r.jpg`);

  if (axis === "vertical") {
    const half = Math.floor(width / 2);
    await sharp(imagePath).extract({ left: 0, top: 0, width: half, height }).jpeg({ quality: 95 }).toFile(left);
    await sharp(imagePath)
      .extract({ left: half, top: 0, width: width - half, height })
      .jpeg({ quality: 95 })
      .toFile(right);
  } else {
    const half = Math.floor(height / 2);
    await sharp(imagePath).extract({ left: 0, top: 0, width, height: half }).jpeg({ quality: 95 }).toFile(left);
    await sharp(imagePath)
      .extract({ left: 0, top: half, width, height: height - half })
      .jpeg({ quality: 95 })
      .toFile(right);
  }

  return {
    paths: [left, right],
    cleanup: async () => {
      await unlink(left).catch(() => {});
      await unlink(right).catch(() => {});
    },
  };
}
