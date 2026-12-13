/**
 * 原图 ↔ 清洁页的局部对齐（纯函数，不读盘、不依赖 sharp）。
 *
 * 「原图 + 擦除 PDF」英语管线（#255）靠这里把清洁页上的题块映射回手机拍的原图：
 * 1. `darkProfile` 求行/列暗像素投影；
 * 2. `detectBlocks` 按明显大于常规行距的空白切出大题块；
 * 3. `alignBlock` 在缩放 1.2–1.7、有限偏移里做归一化相关搜索，求纵向仿射；
 * 4. `mapRow` 把清洁页的行坐标换算到原图。
 *
 * 清洁页是 pdftoppm 按 150dpi 出的 A4（约 1240×1753），原图是手机拍的同一页
 * （约 1700×2400，缩放 ≈1.43）。同一大题内部行距一致，所以块级仿射就够用，
 * 不需要整页透视矫正。
 */

import type { RgbaImage } from "./pixels.js";

/** 投影方向：行投影沿 y 计数（长度 = 高度），列投影沿 x 计数（长度 = 宽度） */
export type ProjectionAxis = "row" | "column";

export interface InkMaskOptions {
  /**
   * 比局部纸面暗多少算「墨迹」，默认 30。
   *
   * 不能用整页固定阈值：手机照片会曝光不足（实测纸面 luma 只有 150–175），
   * 固定阈值会把半张纸算成暗像素，行投影就没有行距结构了。
   * 按局部均值判「相对暗」，纸面明暗不均、桌面背景、阴影都自动忽略。
   */
  contrast?: number;
  /** 局部均值窗口边长（像素），默认 21 */
  window?: number;
}

/** 墨迹掩膜：每像素 1 字节，1 = 比局部纸面暗（印刷字 / 手写 / 表格线） */
export interface InkMask {
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * 求墨迹掩膜：亮度显著低于局部均值的像素。
 *
 * 用积分图做盒式均值，O(像素)，不依赖 sharp。窗口内以纸面为主时印刷/手写笔画
 * 会被判为墨迹；整块均匀的暗背景（桌面、阴影）没有局部反差，不会被误判。
 */
export function buildInkMask(img: RgbaImage, opts: InkMaskOptions = {}): InkMask {
  const contrast = opts.contrast ?? 30;
  const radius = Math.max(1, Math.floor((opts.window ?? 21) / 2));
  const { width, height } = img;

  const luma = new Uint8Array(width * height);
  for (let i = 0; i < luma.length; i++) {
    const o = i * 4;
    luma[i] = Math.round(
      0.299 * (img.data[o] ?? 0) + 0.587 * (img.data[o + 1] ?? 0) + 0.114 * (img.data[o + 2] ?? 0),
    );
  }

  // 积分图：stride = width + 1，sum[(y+1)*stride + (x+1)] = 左上角 (0,0)–(x,y) 的亮度和
  const stride = width + 1;
  const integral = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowBase = (y + 1) * stride;
    const prevBase = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += luma[y * width + x] ?? 0;
      integral[rowBase + x + 1] = (integral[prevBase + x + 1] ?? 0) + rowSum;
    }
  }

  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    const rowTop = y0 * stride;
    const rowBottom = y1 * stride;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const sum =
        (integral[rowBottom + x1] ?? 0) -
        (integral[rowTop + x1] ?? 0) -
        (integral[rowBottom + x0] ?? 0) +
        (integral[rowTop + x0] ?? 0);
      const mean = sum / ((x1 - x0) * (y1 - y0));
      const value = luma[y * width + x] ?? 0;
      if (value + contrast < mean) mask[y * width + x] = 1;
    }
  }

  return { data: mask, width, height };
}

export interface DarkProfileOptions extends InkMaskOptions {
  /**
   * 积分范围（沿「非投影轴」）。行投影时是 y 范围，列投影时也是 y 范围：
   * 求一块区域的列投影必须限定在这块的行范围里，否则会把整页的字算进每一列。
   */
  from?: number;
  to?: number;
}

/** 把墨迹掩膜投影成每行（或每列）的墨迹像素数 */
export function projectInk(
  mask: InkMask,
  axis: ProjectionAxis,
  opts: Pick<DarkProfileOptions, "from" | "to"> = {},
): number[] {
  const from = Math.max(0, opts.from ?? 0);
  const to = Math.min(mask.height, opts.to ?? mask.height);
  if (axis === "row") {
    const profile = new Array<number>(mask.height).fill(0);
    for (let y = from; y < to; y++) {
      let count = 0;
      for (let x = 0; x < mask.width; x++) count += mask.data[y * mask.width + x] ?? 0;
      profile[y] = count;
    }
    return profile;
  }
  const profile = new Array<number>(mask.width).fill(0);
  for (let y = from; y < to; y++) {
    for (let x = 0; x < mask.width; x++) profile[x] = (profile[x] ?? 0) + (mask.data[y * mask.width + x] ?? 0);
  }
  return profile;
}

/**
 * 行/列墨迹投影：返回每个行（或列）上墨迹像素的个数。
 *
 * 空白行接近 0，压着一行字的行有几十到几百——切块和对齐都靠这个形状。
 */
export function darkProfile(img: RgbaImage, axis: ProjectionAxis, opts: DarkProfileOptions = {}): number[] {
  return projectInk(buildInkMask(img, opts), axis, opts);
}

/** 一块内容在投影轴上的范围，`end` 不含（半开区间） */
export interface Block {
  start: number;
  end: number;
}

/** 切块参数 */
export interface DetectOptions {
  /** 块间空白 ≥ 常规行距的多少倍才切开，默认 1.8 */
  gapFactor?: number;
  /** 判定「这一行有内容」的暗像素下限比例（相对最大投影），默认 0.04 */
  contentRatio?: number;
  /** 块间空白的最小绝对行数，防行距很密时把每一行都切开，默认 6 */
  minGap?: number;
}

/**
 * 按「明显大于常规行距的空白」把投影切成块。
 *
 * 常规行距取所有空白段长度的中位数——文本区内绝大多数空白是行距，
 * 大题之间的大空白是少数，中位数不会被它们带偏。
 * 切出来的块就是大题（Part / I / II / III）区域，供块级对齐用。
 */
export function detectBlocks(profile: readonly number[], opts: DetectOptions = {}): Block[] {
  const gapFactor = opts.gapFactor ?? 1.8;
  const contentRatio = opts.contentRatio ?? 0.04;
  const minGap = opts.minGap ?? 6;

  const n = profile.length;
  if (n === 0) return [];
  let max = 0;
  for (const value of profile) if (value > max) max = value;
  if (max <= 0) return [];

  const contentThreshold = Math.max(1, max * contentRatio);
  const runs: Block[] = [];
  let index = 0;
  while (index < n) {
    while (index < n && (profile[index] ?? 0) <= contentThreshold) index++;
    if (index >= n) break;
    const start = index;
    while (index < n && (profile[index] ?? 0) > contentThreshold) index++;
    runs.push({ start, end: index });
  }
  if (runs.length <= 1) return runs;

  // 常规行距：相邻内容段之间空白长度的中位数
  const gaps: number[] = [];
  for (let i = 1; i < runs.length; i++) {
    gaps.push((runs[i]?.start ?? 0) - (runs[i - 1]?.end ?? 0));
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const splitGap = Math.max(minGap, Math.round(median * gapFactor));

  const blocks: Block[] = [];
  let current: Block = { ...runs[0]! };
  for (let i = 1; i < runs.length; i++) {
    const run = runs[i]!;
    const gap = run.start - current.end;
    if (gap >= splitGap) {
      blocks.push(current);
      current = { ...run };
    } else {
      current.end = run.end;
    }
  }
  blocks.push(current);
  return blocks;
}

export interface AlignOptions {
  /** 缩放下限，默认 1.2（原图相对清洁页至少大 20%） */
  scaleMin?: number;
  /** 缩放上限，默认 1.7 */
  scaleMax?: number;
  /** 偏移搜索范围（相对清洁页映射长度），默认 ±0.35 */
  offsetRatio?: number;
  /** 绝对偏移下限（给「连续性约束」用：只在上一次映射 ±60px 内搜） */
  offsetMin?: number;
  /** 绝对偏移上限 */
  offsetMax?: number;
  /** 至少要有多少比例的短边落在重叠区，默认 0.5 */
  minOverlap?: number;
}

export interface AlignResult {
  /** 清洁页局部坐标 → 原图：photo = scale * clean + offset */
  scale: number;
  offset: number;
  /** 归一化相关度，1 = 完全一致；低于 0.5 视为不可信（调用方回退整页识别） */
  score: number;
}

/** 做相关搜索所需的最短投影长度；太短没有统计意义，直接判失败 */
const MIN_PROFILE_LENGTH = 24;

/**
 * 两段投影做归一化相关搜索，求缩放 + 偏移。
 *
 * 映射关系是 `photo[scale * i + offset]` ≈ `clean[i]`：把清洁页的投影按候选缩放
 * 拉伸、平移后与原图投影做 Pearson 相关，取相关度最高的一组。
 * 先粗搜（缩放步长 0.02、偏移步长 3px）再局部细化，避免整页搜索时算太久。
 */
export function alignProfiles(clean: readonly number[], photo: readonly number[], opts: AlignOptions = {}): AlignResult {
  const scaleMin = opts.scaleMin ?? 1.2;
  const scaleMax = opts.scaleMax ?? 1.7;
  const offsetRatio = opts.offsetRatio ?? 0.35;
  const minOverlap = opts.minOverlap ?? 0.5;
  const fixedOffsetMin = opts.offsetMin ?? Number.NEGATIVE_INFINITY;
  const fixedOffsetMax = opts.offsetMax ?? Number.POSITIVE_INFINITY;

  const fallback: AlignResult = { scale: clampScale((scaleMin + scaleMax) / 2, scaleMin, scaleMax), offset: 0, score: 0 };
  if (clean.length < MIN_PROFILE_LENGTH || photo.length < MIN_PROFILE_LENGTH) return fallback;

  const best = { scale: fallback.scale, offset: 0, score: -1 };

  const search = (scaleFrom: number, scaleTo: number, scaleStep: number, offsetStep: number, base?: AlignResult): void => {
    for (let scale = scaleFrom; scale <= scaleTo + 1e-9; scale += scaleStep) {
      const mapped = scale * clean.length;
      const overlapMin = minOverlap * Math.min(mapped, photo.length);
      const minOffset = Math.max(-mapped + overlapMin, fixedOffsetMin);
      const maxOffset = Math.min(photo.length - overlapMin, fixedOffsetMax);
      if (minOffset > maxOffset) continue;
      const offsetFrom = base === undefined ? minOffset : base.offset - offsetStep * 2;
      const offsetTo = base === undefined ? maxOffset : base.offset + offsetStep * 2;
      for (let offset = offsetFrom; offset <= offsetTo + 1e-9; offset += offsetStep) {
        if (offset < minOffset - 1e-9 || offset > maxOffset + 1e-9) continue;
        const scored = scoreAt(clean, photo, scale, offset);
        if (scored.score > best.score + 1e-9) {
          best.scale = scale;
          best.offset = offset;
          best.score = scored.score;
        }
      }
    }
  };

  // 粗搜
  search(scaleMin, scaleMax, 0.02, 3);
  // 细化：围绕粗搜最优再算一遍
  if (best.score > 0) {
    const coarse = { scale: best.scale, offset: best.offset, score: best.score };
    search(
      Math.max(scaleMin, coarse.scale - 0.03),
      Math.min(scaleMax, coarse.scale + 0.03),
      0.005,
      1,
      coarse,
    );
  }

  return {
    scale: round(best.scale, 4),
    offset: Math.round(best.offset),
    score: best.score <= 0 ? 0 : round(best.score, 4),
  };
}

/**
 * 块级纵向对齐：清洁页某块的「行投影」→ 原图某块的「行投影」。
 * 默认缩放 1.2–1.7，正好覆盖 150dpi A4 到手机照片（≈1.43）。
 */
export function alignBlock(cleanProfile: readonly number[], photoProfile: readonly number[], opts: AlignOptions = {}): AlignResult {
  return alignProfiles(cleanProfile, photoProfile, opts);
}

/**
 * 块级横向对齐：缩放固定为纵向对齐求出的值（同一页横竖缩放一致），只搜偏移。
 * 清洁页与照片的左右页边距不同，列投影的形状能对上。
 */
export function alignColumns(
  cleanProfile: readonly number[],
  photoProfile: readonly number[],
  scale: number,
  opts: AlignOptions = {},
): { offset: number; score: number } {
  const result = alignProfiles(cleanProfile, photoProfile, { ...opts, scaleMin: scale, scaleMax: scale });
  return { offset: result.offset, score: result.score };
}

/** 清洁页行坐标 → 原图行坐标（块内局部坐标） */
export function mapRow(y: number, align: Pick<AlignResult, "scale" | "offset">): number {
  return align.scale * y + align.offset;
}

/** Pearson 相关（只用两边都落在投影内的配对点） */
function scoreAt(
  clean: readonly number[],
  photo: readonly number[],
  scale: number,
  offset: number,
): { score: number; pairs: number } {
  let pairs = 0;
  let sumC = 0;
  let sumP = 0;
  let sumCC = 0;
  let sumPP = 0;
  let sumCP = 0;
  for (let i = 0; i < clean.length; i++) {
    const position = scale * i + offset;
    const index = Math.round(position);
    if (index < 0 || index >= photo.length) continue;
    const c = clean[i] ?? 0;
    const p = photo[index] ?? 0;
    pairs++;
    sumC += c;
    sumP += p;
    sumCC += c * c;
    sumPP += p * p;
    sumCP += c * p;
  }
  // 配对点太少时相关度没有统计意义，人为压低，避免「一小段偶然吻合」胜出
  if (pairs < MIN_PROFILE_LENGTH) return { score: -1, pairs };
  const numerator = pairs * sumCP - sumC * sumP;
  const denominator = Math.sqrt((pairs * sumCC - sumC * sumC) * (pairs * sumPP - sumP * sumP));
  if (!(denominator > 0)) return { score: -1, pairs };
  return { score: numerator / denominator, pairs };
}

function clampScale(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
