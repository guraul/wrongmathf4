/**
 * 复刻卷 PDF 生成：纯代码排版，不依赖浏览器。
 *
 * 为什么不走 HTML→PDF：手机（Termux）上没有 chromium/wkhtmltopdf，
 * 服务端渲染不了 HTML；而 PDFKit 能直接画文字、线条和图片，还能嵌入中文字体。
 *
 * 版面与网页版（render/html.ts）保持一致：A4、14mm 边距、题目 + 图形 + 答题空白。
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import PDFDocument from "pdfkit";
import sharp from "sharp";

import { englishAnswerLines, splitPassage, trimTrailingBlank } from "../render/english.js";
import { mergeSubQuestions } from "../render/merge.js";

import type { Figure, Question } from "../schema.js";

const A4 = { width: 595.28, height: 841.89 };
/** 14mm ≈ 39.7pt，和网页版 body padding 一致 */
const MARGIN = 40;
const CONTENT_WIDTH = A4.width - MARGIN * 2;
const BOTTOM = A4.height - MARGIN;

/**
 * 数学卷答题横线的既定几何量。
 *
 * 这三个数不是随便定的：起始 22、行距 24、空白高 56 是数学卷沿用到现在的版面，
 * 英语卷另有一套（20 / 26 / 按题型 0–3 行）。改 PDF 排版时不要顺手把数学分支带走。
 */
export const MATH_ANSWER_LINE_GEOMETRY = {
  startOffset: 22,
  lineGap: 24,
  height: 56,
} as const;

/** 英语卷答题横线：起始 20、行距 26，行数由题型决定 */
export const ENGLISH_ANSWER_LINE_GEOMETRY = {
  startOffset: 20,
  lineGap: 26,
} as const;

/**
 * 中文字体候选。
 *
 * `.ttc` 是字体集合，必须给对 family 名——给错时 PDFKit 不报错，但会退到一个
 * 没有汉字的字体，中文变成拉丁乱码（2026-12-04 实测）。
 * 所以每注册一个都要过 `looksLikeCjkFont` 校验。
 */
const FONT_CANDIDATES: Array<{ path: string; family?: string }> = [
  // 手机（Termux / Android）：只有一个 CJK 集合字体，family 名因版本而异
  { path: "/system/fonts/NotoSansCJK-Regular.ttc", family: "Noto Sans CJK SC" },
  { path: "/system/fonts/NotoSansCJK-Regular.ttc", family: "NotoSansCJKsc-Regular" },
  { path: "/system/fonts/NotoSansCJK-Regular.ttc", family: "Noto Sans CJK JP" },
  { path: "/system/fonts/NotoSansCJK-Regular.ttc", family: "NotoSansCJKjp-Regular" },
  // macOS 开发机
  { path: "/System/Library/Fonts/Supplemental/Arial Unicode.ttf" },
  { path: "/System/Library/Fonts/Supplemental/Songti.ttc", family: "STSongti-SC-Regular" },
  { path: "/System/Library/Fonts/Supplemental/Songti.ttc", family: "STSongti-SC-Bold" },
  { path: "/System/Library/Fonts/PingFang.ttc", family: "PingFangSC-Regular" },
];

const FONT = "cjk";

/** 表格/答题区的浅色，和网页版配色一致 */
const LINE = "#c9d6e2";
const HEADER_FILL = "#eef4fa";
const SHAPE_FILL = "#eaf2fb";
const TEXT = "#1b2a3a";
const MUTED = "#5d7285";

export interface WorksheetPdfOptions {
  /** 副标题，如日期 */
  subtitle?: string;
  /** 学科：english 走英文排版（阅读材料分块、按题型给答题行、不印原卷标签） */
  subject?: string;
  /** 大标题 */
  title?: string;
  /**
   * 未收录说明：老师有红色标记、但系统复核认为没写错的题。
   * 家长会问「这题怎么没收录」，所以把判定理由原样印在卷末。
   */
  notes?: Question[];
}

type Doc = PDFKit.PDFDocument;

/**
 * 判断注册进来的字体是不是真含汉字。
 *
 * 汉字宽度≈数字宽度的两倍（全角/半角）；退化成拉丁字形时比值会掉到 1 以下。
 * 另外全角括号「（」必须和汉字同宽——2026-12-04 实测错字体就坏在这一项上。
 */
function looksLikeCjkFont(doc: Doc): boolean {
  try {
    doc.font(FONT).fontSize(12);
    const cjk = doc.widthOfString("正");
    const digit = doc.widthOfString("0");
    const paren = doc.widthOfString("（");
    if (cjk <= 0 || digit <= 0) return false;
    if (cjk / digit < 1.4) return false;
    return Math.abs(paren - cjk) < 0.5;
  } catch {
    return false;
  }
}

/** 注册一个能显示中文的字体，返回是否成功 */
function registerCjkFont(doc: Doc): boolean {
  for (const candidate of FONT_CANDIDATES) {
    if (!existsSync(candidate.path)) continue;
    try {
      doc.registerFont(FONT, candidate.path, candidate.family);
      if (looksLikeCjkFont(doc)) return true;
    } catch {
      // 换下一个
    }
  }
  return false;
}

/** 把 data URL 解成 Buffer（配图都是 base64 内联的） */
function decodeDataUrl(src: string): Buffer | null {
  const match = /^data:[^;]+;base64,(.*)$/s.exec(src);
  if (match === null) return null;
  try {
    return Buffer.from(match[1] ?? "", "base64");
  } catch {
    return null;
  }
}

/** 文字换行高度预估：PDFKit 的 heightOfString 需要先设好字号与宽度 */
function measure(doc: Doc, text: string, width: number): number {
  return doc.heightOfString(text, { width, lineGap: 4 });
}

export interface TextFlowOptions {
  x: number;
  y: number;
  width: number;
  top: number;
  bottom: number;
  lineGap?: number;
  /**
   * 最后一页给后续小问 / 答题区预留的高度。
   * 有它才能保证「材料结尾 + 小问」尽量落在同一页，而不是把材料画满再翻页。
   */
  tailReserve?: number;
  /** 材料块左侧竖线颜色；给了才画（英语阅读材料用） */
  leftRule?: string;
}

export interface TextFlowResult {
  /** 最后一个文字块的底部 y（不含 tailReserve） */
  y: number;
  /** 本次流排实际用到的页数（从起始页算起） */
  pages: number;
}

/** 把段落文本整理成「一段一行」，避免空行干扰高度测量 */
function normalizeFlowText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join("\n");
}

interface PrefixChunk {
  text: string;
  height: number;
  rest: string;
}

/**
 * 取「当前页量得下」的最长前缀。
 *
 * 优先按整段切；单段超过一页时再按词切。返回高度一定不超过 available，
 * 这样调用方可以显式 addPage，而不是把超页文本交给 PDFKit 隐式分页。
 */
function takeFittingPrefix(
  doc: Doc,
  text: string,
  width: number,
  lineGap: number,
  available: number,
): PrefixChunk {
  const paragraphs = text.split("\n");
  let paragraphCount = 0;
  let bestText = "";
  let bestHeight = 0;

  for (let count = 1; count <= paragraphs.length; count++) {
    const candidate = paragraphs.slice(0, count).join("\n");
    const height = doc.heightOfString(candidate, { width, lineGap });
    if (height > available) break;
    bestText = candidate;
    bestHeight = height;
    paragraphCount = count;
  }

  // 页底只剩一行（常见于「Patient 12:」这种领起句）时把它挪到下一页，
  // 避免标题孤零零挂在页底、正文从下一页开始。
  if (paragraphCount > 1 && paragraphCount < paragraphs.length) {
    const lastLine = paragraphs[paragraphCount - 1] ?? "";
    if (doc.widthOfString(lastLine) <= width) {
      paragraphCount -= 1;
      bestText = paragraphs.slice(0, paragraphCount).join("\n");
      bestHeight = doc.heightOfString(bestText, { width, lineGap });
    }
  }

  if (paragraphCount > 0) {
    return { text: bestText, height: bestHeight, rest: paragraphs.slice(paragraphCount).join("\n") };
  }

  // 第一段就超过一页：按词切（英语段落有空格；没有空格时最后退到单字符）
  const first = paragraphs[0] ?? "";
  const words = first.split(/\s+/).filter((word) => word !== "");
  let wordCount = 0;
  let wordText = "";
  let wordHeight = 0;
  for (let count = 1; count <= words.length; count++) {
    const candidate = words.slice(0, count).join(" ");
    const height = doc.heightOfString(candidate, { width, lineGap });
    if (height > available) break;
    wordText = candidate;
    wordHeight = height;
    wordCount = count;
  }
  if (wordCount > 0) {
    const rest = [words.slice(wordCount).join(" "), ...paragraphs.slice(1)]
      .filter((part) => part !== "")
      .join("\n");
    return { text: wordText, height: wordHeight, rest };
  }

  return { text: "", height: 0, rest: text };
}

/**
 * 显式分页的长文本流排。
 *
 * 为什么不直接 `doc.text(longText)`：PDFKit 会在文字超出页面时自己 addPage，
 * 但调用方手里的 y 还停在旧页，后续题干/答题线就会和真实版面错位（2026-12-11 实测：
 * 一页只剩任务说明，材料被隐式拆到下一中途断句，末尾还多一张几乎空白的页）。
 *
 * 这里每次只画 `heightOfString` 量得下的块，换页由本函数显式完成；尾块还会受到
 * tailReserve 约束，给后面的小问留位置。
 */
export function flowText(doc: Doc, text: string, options: TextFlowOptions): TextFlowResult {
  const { x, width, top, bottom, lineGap = 4, tailReserve = 0, leftRule } = options;
  let y = options.y;
  let pages = 1;
  let remaining = normalizeFlowText(text);
  if (remaining === "") return { y, pages };

  const pageHeight = bottom - top;

  const draw = (chunk: string, height: number): void => {
    if (leftRule !== undefined && height > 0) {
      // 先画竖线再画字；save/restore 防止浅灰填充串到正文颜色
      doc.save().rect(x - 10, y - 2, 2, height + 6).fill(leftRule).restore();
    }
    doc.text(chunk, x, y, { width, lineGap });
    y += height;
  };

  while (remaining !== "") {
    const available = bottom - y;
    const remainingHeight = doc.heightOfString(remaining, { width, lineGap });

    if (remainingHeight + tailReserve <= available) {
      draw(remaining, remainingHeight);
      remaining = "";
      break;
    }

    // 最后一段能单独放下、但加上小问就放不下：把最后一段整体挪到下一页，
    // 和后面的小问待在一起，避免「材料结尾在上一页、小问孤零零在下一页」。
    if (remainingHeight <= available && y > top) {
      const paragraphs = remaining.split("\n");
      const last = paragraphs.at(-1);
      if (paragraphs.length >= 2 && last !== undefined) {
        const head = paragraphs.slice(0, -1).join("\n");
        const headHeight = doc.heightOfString(head, { width, lineGap });
        const lastHeight = doc.heightOfString(last, { width, lineGap });
        if (headHeight <= available && lastHeight + tailReserve <= pageHeight) {
          draw(head, headHeight);
          remaining = last;
          doc.addPage();
          pages += 1;
          y = top;
          continue;
        }
      }
    }

    const chunk = takeFittingPrefix(doc, remaining, width, lineGap, available);
    if (chunk.text === "") {
      // 当前页连一行都放不下：换页重试；已在页顶还放不下时退到单字符，避免死循环
      if (y > top) {
        doc.addPage();
        pages += 1;
        y = top;
        continue;
      }
      const firstChar = Array.from(remaining)[0] ?? "";
      const charHeight = doc.heightOfString(firstChar, { width, lineGap });
      draw(firstChar, charHeight);
      remaining = remaining.slice(firstChar.length).replace(/^\n+/, "");
      if (remaining !== "") {
        doc.addPage();
        pages += 1;
        y = top;
      }
      continue;
    }

    draw(chunk.text, chunk.height);
    remaining = chunk.rest;
    if (remaining !== "") {
      doc.addPage();
      pages += 1;
      y = top;
    }
  }

  return { y, pages };
}

// ---------------- 各类图形 ----------------

/** 画表格（header 为真时首行加粗加底色） */
interface TableMetrics {
  widths: number[];
  rowHeights: number[];
  captionHeight: number;
  totalHeight: number;
}

/** 只量不画：列宽、每行高度、总高度。分页要靠它，否则长表会画出页外 */
function measureTable(
  doc: Doc,
  rows: string[][],
  maxWidth: number,
  opts: { caption?: string } = {},
): TableMetrics {
  const cols = Math.max(...rows.map((row) => row.length));
  const cellPad = 6;
  const fontSize = 10;
  doc.fontSize(fontSize).font(FONT);

  // 列宽：按每列最长文本量，再等比缩放到可用宽度
  const natural = Array.from({ length: cols }, (_, col) => {
    const widest = Math.max(
      ...rows.map((row) => {
        const text = row[col] ?? "";
        return doc.widthOfString(text) + cellPad * 2;
      }),
    );
    return Math.max(widest, 40);
  });
  // 列宽不能简单等比缩放：长文本列会把窄列压成一个字宽（时间"9:20—10:00"竖排 10 行）。
  // 先给每列保底宽度，剩余空间再按自然宽度比例分；列多到保底都放不下时才压到均分。
  const minCol = Math.min(72, maxWidth / cols);
  const naturalTotal = natural.reduce((sum, value) => sum + value, 0);
  const spare = maxWidth - minCol * cols;
  const widths =
    spare <= 0
      ? natural.map(() => maxWidth / cols)
      : natural.map((value) => minCol + (spare * value) / naturalTotal);

  const rowHeights = rows.map((row) =>
    Math.max(
      ...Array.from({ length: cols }, (_, col) => {
        const text = row[col] ?? "";
        return doc.heightOfString(text, { width: (widths[col] ?? 40) - cellPad * 2, lineGap: 2 }) + cellPad * 2;
      }),
      22,
    ),
  );

  const captionHeight = opts.caption === undefined || opts.caption === "" ? 0 : 15;
  const totalHeight =
    captionHeight + rowHeights.reduce((sum, value) => sum + value, 0);

  return { widths, rowHeights, captionHeight, totalHeight };
}

function drawTable(
  doc: Doc,
  rows: string[][],
  x: number,
  y: number,
  maxWidth: number,
  opts: { header?: boolean; caption?: string } = {},
): number {
  const cellPad = 6;
  const fontSize = 10;
  doc.fontSize(fontSize).font(FONT);
  const metrics = measureTable(doc, rows, maxWidth, opts);
  const { widths, rowHeights } = metrics;

  let cursorY = y;
  if (opts.caption !== undefined && opts.caption !== "") {
    doc.fillColor(MUTED).fontSize(10).text(opts.caption, x, cursorY, { width: maxWidth });
    cursorY += metrics.captionHeight;
  }

  rows.forEach((row, rowIndex) => {
    const height = rowHeights[rowIndex] ?? 22;
    const isHeader = opts.header === true && rowIndex === 0;
    let cursorX = x;

    if (isHeader) {
      doc.rect(x, cursorY, widths.reduce((sum, value) => sum + value, 0), height).fill(HEADER_FILL);
    }

    row.forEach((cell, col) => {
      const width = widths[col] ?? 40;
      doc.rect(cursorX, cursorY, width, height).lineWidth(0.7).strokeColor(LINE).stroke();
      doc
        .fillColor(TEXT)
        .fontSize(fontSize)
        .text(cell, cursorX + cellPad, cursorY + cellPad, {
          width: width - cellPad * 2,
          lineGap: 2,
          // header 没有独立粗体字体，用略深颜色区分
          continued: false,
        });
      cursorX += width;
    });

    cursorY += height;
  });

  return cursorY;
}

/** 数卡：一排带圆角的数字 */
function drawCards(doc: Doc, values: string[], x: number, y: number, maxWidth: number): number {
  const cardWidth = Math.min(70, (maxWidth - (values.length - 1) * 10) / values.length);
  const cardHeight = 44;
  let cursorX = x;

  for (const value of values) {
    doc.roundedRect(cursorX, y, cardWidth, cardHeight, 6).lineWidth(1).strokeColor(TEXT).stroke();
    doc
      .fillColor(TEXT)
      .fontSize(16)
      .text(value, cursorX, y + 13, { width: cardWidth, align: "center" });
    cursorX += cardWidth + 10;
  }

  return y + cardHeight;
}

/** 除法竖式：divisor ⟌ dividend，商写在上方 */
function drawDivision(
  doc: Doc,
  fig: { dividend: number; divisor: number; quotient: number; remainder: number },
  x: number,
  y: number,
): number {
  const fontSize = 16;
  doc.fontSize(fontSize).fillColor(TEXT);
  const divisorText = String(fig.divisor);
  const dividendText = String(fig.dividend);
  const divisorWidth = doc.widthOfString(divisorText);

  // 商
  doc.text(String(fig.quotient), x + divisorWidth + 10, y, { lineBreak: false });

  // 除号：竖线 + 上横线
  const boxTop = y + fontSize + 6;
  const boxLeft = x + divisorWidth + 6;
  const dividendWidth = doc.widthOfString(dividendText);
  doc
    .moveTo(boxLeft, boxTop - 6)
    .lineTo(boxLeft, boxTop + fontSize + 8)
    .lineTo(boxLeft + dividendWidth + 12, boxTop + fontSize + 8)
    .lineWidth(1.4)
    .strokeColor(TEXT)
    .stroke();

  doc.text(divisorText, x, boxTop, { lineBreak: false });
  doc.text(dividendText, boxLeft + 6, boxTop, { lineBreak: false });

  let height = fontSize + 8 + fontSize + 16;
  if (fig.remainder > 0) {
    doc.fontSize(12).fillColor(MUTED).text(`余 ${fig.remainder}`, x, boxTop + fontSize + 14);
    height += 16;
  }
  return y + height;
}

/** 弦图：四个全等直角三角形 + 中间小正方形 */
function drawChord(
  doc: Doc,
  fig: { legA: string; legB: string; unit: string },
  x: number,
  y: number,
  maxWidth: number,
): number {
  const a = Math.max(Number(fig.legA), Number(fig.legB));
  const b = Math.min(Number(fig.legA), Number(fig.legB));
  const side = Math.round(Math.sqrt(a * a + b * b) * 1000) / 1000;
  if (!Number.isFinite(side) || side <= 0) return y;

  const size = Math.min(190, maxWidth);
  const scale = size / side;
  const originX = x + 10;
  const originY = y + 10;
  const p = (px: number, py: number): [number, number] => [originX + px * scale, originY + py * scale];

  // 四个三角形：A(0,0) D(s,0) C(s,s) B(0,s)，相邻顶点按勾股分割
  const v1: [number, number] = [(a * a) / side, (a * b) / side];
  const rotate = ([px, py]: [number, number]): [number, number] => [side - py, px];
  const v2 = rotate(v1);
  const v3 = rotate(v2);
  const v4 = rotate(v3);
  const A: [number, number] = [0, 0];
  const D: [number, number] = [side, 0];
  const C: [number, number] = [side, side];
  const B: [number, number] = [0, side];

  const triangles: [number, number][][] = [
    [A, v1, D],
    [D, v2, C],
    [C, v3, B],
    [B, v4, A],
  ];

  doc.fillColor(SHAPE_FILL).strokeColor(TEXT).lineWidth(1.2);
  for (const triangle of triangles) {
    const points = triangle.map((point) => p(point[0], point[1]));
    doc.polygon(...points).fillAndStroke(SHAPE_FILL, TEXT);
  }

  // 内正方形
  const inner = [v1, v2, v3, v4].map((point) => p(point[0], point[1]));
  doc.polygon(...inner).fillAndStroke("#dfe8f2", TEXT);

  // 外框
  doc.polygon(p(A[0], A[1]), p(D[0], D[1]), p(C[0], C[1]), p(B[0], B[1])).lineWidth(1.8).stroke(TEXT);

  // 边长标注
  doc.fontSize(9).fillColor("#c2410c");
  const [lx, ly] = p(0, side / 2);
  doc.text(`${a} ${fig.unit}`, lx - 34, ly + 6, { width: 30, align: "right" });
  const [bx, by] = p(side / 2, side);
  doc.text(`${b} ${fig.unit}`, bx - 20, by + 4, { width: 40, align: "center" });

  doc.fontSize(9).fillColor(TEXT);
  const [cx, cy] = p(side / 2, -0.06);
  doc.text(`边长 ${String(side)} ${fig.unit}`, cx - 40, cy - 12, { width: 80, align: "center" });

  return y + size + 20;
}

/** 组合图形：矩形/三角形/梯形按顺序叠放 */
function drawComposite(
  doc: Doc,
  fig: { parts: Array<Record<string, unknown>>; unit: string },
  x: number,
  y: number,
  maxWidth: number,
): number {
  const parts = fig.parts as Array<{ shape: string; width?: string; height: string; base?: string; top?: string; bottom?: string }>;
  const widths = parts.map((part) =>
    Number(part.shape === "rect" ? part.width : part.shape === "triangle" ? part.base : part.bottom),
  );
  const heights = parts.map((part) => Number(part.height));
  const maxPartWidth = Math.max(...widths);
  const scale = Math.min(1.6, (Math.min(maxWidth, 220) - 20) / Math.max(maxPartWidth, 1));

  let cursorY = y;
  doc.fillColor(SHAPE_FILL).strokeColor(TEXT).lineWidth(1.2);

  parts.forEach((part, index) => {
    const width = (widths[index] ?? 0) * scale;
    const height = (heights[index] ?? 0) * scale;
    const left = x + (Math.min(maxWidth, 220) - width) / 2;

    if (part.shape === "rect") {
      doc.rect(left, cursorY, width, height).fillAndStroke(SHAPE_FILL, TEXT);
    } else if (part.shape === "triangle") {
      doc.polygon([left, cursorY + height], [left + width, cursorY + height], [left + width / 2, cursorY])
        .fillAndStroke(SHAPE_FILL, TEXT);
    } else {
      const topWidth = Number(part.top ?? part.bottom) * scale;
      const topLeft = left + (width - topWidth) / 2;
      doc.polygon([left, cursorY + height], [left + width, cursorY + height], [topLeft + topWidth, cursorY], [topLeft, cursorY])
        .fillAndStroke(SHAPE_FILL, TEXT);
    }

    doc.fontSize(8).fillColor(MUTED).text(`${heights[index]} ${fig.unit}`, left + width + 4, cursorY + height / 2);
    cursorY += height + 14;
  });

  return cursorY;
}

/** 图片：data URL 解开直接嵌入 */
function drawImage(doc: Doc, src: string, x: number, y: number, maxWidth: number): number {
  const buffer = decodeDataUrl(src);
  if (buffer === null) {
    doc.fontSize(9).fillColor(MUTED).text("（图略）", x, y);
    return y + 14;
  }
  try {
    // 先按固定宽度插入，再读回布局高度（PDFKit 会把 image 的宽高写到 _image 上）
    const width = Math.min(maxWidth, 260);
    doc.image(buffer, x, y, { fit: [width, 400] });
    const placed = (doc as unknown as { _image?: { width: number; height: number } })._image;
    const height = placed === undefined ? width * 0.6 : (placed.height / placed.width) * width;
    return y + Math.min(height, 400) + 8;
  } catch {
    doc.fontSize(9).fillColor(MUTED).text("（图略）", x, y);
    return y + 14;
  }
}

/**
 * 只量不画：返回该图形在当前宽度下要占多少高度。
 *
 * 之前用固定 estimate=120 估分页，弦图（约 210）、图片（可达 400+）、长表格
 * 都远超估值 → 被画出页外且不报错（2026-12-04 评审抓到的静默截断）。
 */
async function measureFigure(doc: Doc, figure: Figure, maxWidth: number, maxHeight = 240, pad = 18): Promise<number> {
  switch (figure.type) {
    case "table":
      return measureTable(doc, figure.rows, maxWidth, { caption: figure.caption }).totalHeight;
    case "unitTable":
      return measureTable(doc, figure.rows, maxWidth, {}).totalHeight;
    case "cards":
      return 44;
    case "division": {
      const base = 16 + 8 + 16 + 16;
      return base + (figure.remainder > 0 ? 16 : 0);
    }
    case "chord":
      return Math.min(190, maxWidth) + 20;
    case "composite": {
      const parts = figure.parts as Array<{ width?: string; height: string; base?: string; bottom?: string; shape: string }>;
      const widths = parts.map((part) =>
        Number(part.shape === "rect" ? part.width : part.shape === "triangle" ? part.base : part.bottom),
      );
      const heights = parts.map((part) => Number(part.height));
      const scale = Math.min(1.6, (Math.min(maxWidth, 220) - 20) / Math.max(...widths, 1));
      return heights.reduce((sum, value) => sum + value * scale + 14, 0);
    }
    case "panels": {
      const count = figure.items.length;
      const arrowWidth = figure.arrow ? 26 : 8;
      const slotWidth = (maxWidth - arrowWidth * (count - 1)) / count;
      let tallest = 0;
      for (const item of figure.items) {
        const { caption, ...polygon } = item;
        const height = await measureFigure(doc, { ...polygon, type: "polygon" }, slotWidth, PANEL_MAX_HEIGHT, 6);
        tallest = Math.max(tallest, height + (caption === "" ? 0 : 12));
      }
      return tallest + 6;
    }
    case "polygon": {
      const grid = figure.grid;
      if (figure.points.length === 0 && grid === null) return 20;
      const xs = figure.points.map((point) => point.x);
      const ys = figure.points.map((point) => point.y);
      const textXs = figure.texts.flatMap((t) => [t.x - t.text.length * 0.6, t.x + t.text.length * 0.6]);
      const textYs = figure.texts.map((t) => t.y);
      // 与 drawPolygon 同一口径：有格子时把 0 与格子边界一起并进包围盒
      const allXs = grid === null ? [...xs, ...textXs] : [...xs, ...textXs, 0, grid.cols * grid.cell];
      const allYs = grid === null ? [...ys, ...textYs] : [...ys, ...textYs, 0, grid.rows * grid.cell];
      const spanX = Math.max(Math.max(...allXs) - Math.min(...allXs), 1e-6);
      const spanY = Math.max(Math.max(...allYs) - Math.min(...allYs), 1e-6);
      const scale = Math.min((Math.min(maxWidth, 300) - pad * 2) / spanX, maxHeight / spanY);
      return spanY * scale + pad * 2 + 6;
    }
    case "image": {
      const buffer = decodeDataUrl(figure.src ?? "");
      if (buffer === null) return 14;
      try {
        const meta = await sharp(buffer).metadata();
        const width = Math.min(maxWidth, 260);
        const height = ((meta.height ?? width) / (meta.width ?? width)) * width;
        return Math.min(height, 400) + 8;
      } catch {
        return Math.min(maxWidth, 260) * 0.75 + 8;
      }
    }
    default:
      return 0;
  }
}

/** 墙线斜线阴影：与 SVG 版同一画法（加粗 + 跨线的 45° 短线） */
function hatchLine(doc: Doc, x1: number, y1: number, x2: number, y2: number): void {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 1) return;
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  const ticks = Math.max(2, Math.floor(length / 9));
  doc.save().lineWidth(0.6).strokeColor(TEXT);
  for (let i = 0; i <= ticks; i++) {
    const t = (i / ticks) * length;
    const cx = x1 + ux * t;
    const cy = y1 + uy * t;
    const dx = (ux - uy) * 3;
    const dy = (uy + ux) * 3;
    doc.moveTo(cx - dx, cy - dy).lineTo(cx + dx, cy + dy).stroke();
  }
  doc.restore();
}

/** 平面几何图：与 SVG 版同一套坐标换算，保证打印件和网页一致 */
function drawPolygon(
  doc: Doc,
  fig: Extract<Figure, { type: "polygon" }>,
  x: number,
  y: number,
  maxWidth: number,
  maxHeight = 240,
  pad = 18,
): number {
  const grid = fig.grid;
  if (fig.points.length === 0 && grid === null) {
    doc.fillColor(MUTED).fontSize(10).text("图略：图形参数为空", x, y);
    return y + 20;
  }
  const xs = fig.points.map((point) => point.x);
  const ys = fig.points.map((point) => point.y);
  let minX = Math.min(...xs);
  let maxX = Math.max(...xs);
  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);
  if (grid !== null) {
    minX = Math.min(minX, 0);
    minY = Math.min(minY, 0);
    maxX = Math.max(maxX, grid.cols * grid.cell);
    maxY = Math.max(maxY, grid.rows * grid.cell);
  }
  // 标注常在图形外侧（"高 20 m" 放在左边），不算进包围盒就会被裁掉。
  // 留白按图的范围成比例给，固定 10 个数据单位会把小图压扁一半。
  const margin = Math.max(maxX - minX, maxY - minY, 1) * 0.03;
  for (const text of fig.texts) {
    const halfWidth = (text.text.length * 9) / 2 / 8;
    minX = Math.min(minX, text.x - halfWidth);
    maxX = Math.max(maxX, text.x + halfWidth);
    minY = Math.min(minY, text.y - margin);
    maxY = Math.max(maxY, text.y + margin);
  }

  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const scale = Math.min((Math.min(maxWidth, 300) - pad * 2) / spanX, maxHeight / spanY);
  const sx = (value: number): number => x + pad + (value - minX) * scale;
  const sy = (value: number): number => y + pad + (maxY - value) * scale;

  if (grid !== null) {
    doc.lineWidth(0.4).strokeColor(LINE);
    for (let col = 0; col <= grid.cols; col++) {
      // 竖线只画到格子顶边：maxY 会被上方标注撑大，用它会让竖线冒出格子
      doc.moveTo(sx(col * grid.cell), sy(grid.rows * grid.cell)).lineTo(sx(col * grid.cell), sy(0)).stroke();
    }
    for (let row = 0; row <= grid.rows; row++) {
      doc.moveTo(sx(0), sy(row * grid.cell)).lineTo(sx(grid.cols * grid.cell), sy(row * grid.cell)).stroke();
    }
  }

  for (const polygon of fig.fills) {
    const points = polygon.map((index) => fig.points[index]).filter((point) => point !== undefined);
    if (points.length < 3) continue;
    doc.save().fillOpacity(0.35).fillColor("#8fa9c4");
    doc.moveTo(sx(points[0]!.x), sy(points[0]!.y));
    for (const point of points.slice(1)) doc.lineTo(sx(point.x), sy(point.y));
    doc.closePath().fill();
    doc.restore();
  }

  // closed:false 时只画显式线段，避免把内部点连成乱线
  const drawOutline = fig.points.length >= 2 && (fig.closed || fig.segments.length === 0);
  if (drawOutline) {
    doc.lineWidth(1.2).strokeColor(TEXT);
    const outline = fig.points;
    doc.moveTo(sx(outline[0]!.x), sy(outline[0]!.y));
    for (const point of outline.slice(1)) doc.lineTo(sx(point.x), sy(point.y));
    if (fig.closed) doc.closePath();
    doc.stroke();
  }

  // 描线颜色必须在画网格/填充之后显式设回来：restore() 会把画笔换回画网格时的浅色
  doc.lineWidth(1.2).strokeColor(TEXT);
  for (const segment of fig.segments) {
    const from = fig.points[segment.from];
    const to = fig.points[segment.to];
    if (from === undefined || to === undefined) continue;
    doc.save();
    if (segment.hatch) {
      doc.lineWidth(2.2).strokeColor(TEXT);
      doc.moveTo(sx(from.x), sy(from.y)).lineTo(sx(to.x), sy(to.y)).stroke();
      doc.restore();
      hatchLine(doc, sx(from.x), sy(from.y), sx(to.x), sy(to.y));
      continue;
    }
    if (segment.dashed) doc.dash(5, { space: 4 });
    doc.moveTo(sx(from.x), sy(from.y)).lineTo(sx(to.x), sy(to.y)).stroke();
    doc.restore();
  }

  doc.fillColor(TEXT).fontSize(9);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  for (const point of fig.points) {
    if (point.label === "") continue;
    const dx = point.x === centerX ? 0 : point.x > centerX ? 9 : -9;
    const dy = point.y === centerY ? 0 : point.y > centerY ? -8 : 12;
    doc.text(point.label, sx(point.x) + dx - 3, sy(point.y) + dy - 4, { lineBreak: false });
  }
  for (const text of fig.texts) {
    doc.text(text.text, sx(text.x) - 20, sy(text.y) - 4, { width: 40, align: "center", lineBreak: false });
  }

  return y + spanY * scale + pad * 2 + 6;
}

/** 多图并排时单张图的高度上限（pt）；不封顶会一张图占掉半页 */
const PANEL_MAX_HEIGHT = 120;

/** 多图并排：每个 panel 独立缩放，图下方标 caption，图之间画箭头 */
function drawPanels(doc: Doc, fig: Extract<Figure, { type: "panels" }>, x: number, y: number, maxWidth: number): number {
  const count = fig.items.length;
  const arrowWidth = fig.arrow ? 26 : 8;
  const slotWidth = (maxWidth - arrowWidth * (count - 1)) / count;
  let cursorX = x;
  let tallest = 0;

  fig.items.forEach((item, index) => {
    const { caption, ...polygon } = item;
    // 先按高度封顶换算出实际可用宽度，避免一张图独占半页
    const height = drawPolygon(doc, { ...polygon, type: "polygon" }, cursorX, y, slotWidth, PANEL_MAX_HEIGHT, 6);
    tallest = Math.max(tallest, height - y);
    if (caption !== "") {
      doc.fillColor(MUTED).fontSize(9).text(caption, cursorX, y + height - y + 2, { width: slotWidth, align: "center" });
      tallest += 12;
    }
    cursorX += slotWidth;
    if (fig.arrow && index < count - 1) {
      doc.fillColor(TEXT).fontSize(16).text("→", cursorX + 2, y + tallest / 2 - 8, { width: arrowWidth, align: "center" });
      cursorX += arrowWidth;
    }
  });

  return y + tallest + 6;
}

/** 画一个图形，返回新高度 */
function drawFigure(doc: Doc, figure: Figure, x: number, y: number, maxWidth: number): number {
  switch (figure.type) {
    case "table":
      return drawTable(doc, figure.rows, x, y, maxWidth, {
        header: figure.header,
        caption: figure.caption,
      });
    case "unitTable":
      return drawTable(doc, figure.rows, x, y, maxWidth, { header: true });
    case "cards":
      return drawCards(doc, figure.values, x, y, maxWidth);
    case "division":
      return drawDivision(doc, figure, x, y);
    case "chord":
      return drawChord(doc, figure, x, y, maxWidth);
    case "polygon":
      return drawPolygon(doc, figure, x, y, maxWidth);
    case "panels":
      return drawPanels(doc, figure, x, y, maxWidth);
    case "composite":
      return drawComposite(doc, figure as never, x, y, maxWidth);
    case "image":
      return drawImage(doc, figure.src ?? "", x, y, maxWidth);
    default:
      return y;
  }
}

// ---------------- 文档主体 ----------------

/**
 * 生成复刻卷 PDF。
 *
 * 传入的 questions 按顺序排版；放不下就自动分页，页码在页脚。
 */
export async function renderWorksheetPdf(
  input: Question[],
  options: WorksheetPdfOptions = {},
): Promise<Buffer> {
  // 带圈小问（①②）在卷面上是一道题，排版前合成一条
  const questions = mergeSubQuestions(input);
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: options.title ?? "错题重做卷", Creator: "WrongMath" },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
  });

  if (!registerCjkFont(doc)) {
    throw new Error("找不到可用的中文字体，PDF 会显示成方框，请检查系统字体");
  }

  let y = MARGIN;

  // 标题
  doc.font(FONT).fontSize(20).fillColor(TEXT).text(options.title ?? "错题重做卷", MARGIN, y);
  y += 28;
  doc
    .fontSize(10)
    .fillColor(MUTED)
    .text(`共 ${questions.length} 题${options.subtitle === undefined ? "" : ` · ${options.subtitle}`}`, MARGIN, y);
  y += 22;

  for (const [index, question] of questions.entries()) {
    // 题号沿用卷面原文（如「3.(1)」），不再套一层括号，否则会出现「（(10)①）」
    // 英语卷不印原卷标签（「任务二 2」这种），只保留重排后的题号
    const english = options.subject === "english";
    const label = english ? "" : question.originalNo.trim();
    const split = english ? splitPassage(question.stem) : null;
    const stemText =
      split === null ? question.stem : englishAnswerLines(question, split) >= 2 ? trimTrailingBlank(split.question) : split.question;
    const stem = `${index + 1}. ${label === "" ? "" : `${label} `}${stemText}`;

    doc.font(FONT).fontSize(english ? 11.5 : 12).fillColor(TEXT);
    const stemHeight = measure(doc, stem, CONTENT_WIDTH);
    const figures = question.figures ?? [];

    // 答题区几何量：数学卷固定 22/24/56，英语卷 20/26 + 按题型的 0~3 行
    const isMathLayout = split === null;
    const lineCount = split === null ? 2 : englishAnswerLines(question, split);
    const answerGeometry = split === null ? MATH_ANSWER_LINE_GEOMETRY : ENGLISH_ANSWER_LINE_GEOMETRY;
    const answerHeight = split === null ? MATH_ANSWER_LINE_GEOMETRY.height : lineCount * ENGLISH_ANSWER_LINE_GEOMETRY.lineGap;

    // 英语卷：任务说明 + 阅读材料单独成块（小字、缩进、浅色），再画小问
    if (split !== null) {
      if (split.instruction !== null) {
        doc.font(FONT).fontSize(9.5).fillColor(TEXT);
        const instructionHeight = measure(doc, split.instruction, CONTENT_WIDTH - 10);

        // 任务说明不要单独留在页底：至少要和材料第一段同页（能放下才强绑）
        let keepWithPassage = 0;
        if (split.passage !== null) {
          const firstParagraph = split.passage.split("\n")[0] ?? "";
          doc.font(FONT).fontSize(9).fillColor(MUTED);
          keepWithPassage = measure(doc, firstParagraph, CONTENT_WIDTH - 16) + 8;
          doc.font(FONT).fontSize(9.5).fillColor(TEXT);
        }
        const together = instructionHeight + 3 + keepWithPassage;
        if (y + together > BOTTOM && y > MARGIN && together <= BOTTOM - MARGIN) {
          doc.addPage();
          y = MARGIN;
        } else if (y + instructionHeight > BOTTOM) {
          doc.addPage();
          y = MARGIN;
        }
        doc.text(split.instruction, MARGIN, y, { width: CONTENT_WIDTH - 10, lineGap: 3 });
        y += instructionHeight + 3;
      }

      if (split.passage !== null) {
        doc.font(FONT).fontSize(9).fillColor(MUTED);
        // 给材料后面的小问 + 答题区留高度：8（材料下间距）+ 6（题干下间距）+ 10（答题区下间距）
        const tailReserve = 8 + stemHeight + 6 + answerHeight + 10;
        const flowed = flowText(doc, split.passage, {
          x: MARGIN + 10,
          y,
          width: CONTENT_WIDTH - 16,
          top: MARGIN,
          bottom: BOTTOM,
          lineGap: 3,
          tailReserve,
          leftRule: "#d9d9d9",
        });
        y = flowed.y + 8;
      }
      doc.font(FONT).fontSize(11.5).fillColor(TEXT);
    }

    // 题号 + 题干
    // 有阅读材料时，flowText 的 tailReserve 已经给小问和答题区留过位置，不必再额外扣；
    // 其余情况沿用原逻辑，在页底留 60 给答题横线。
    const hasPassageBlock = split !== null && split.passage !== null;
    const stemBottom = hasPassageBlock ? BOTTOM : BOTTOM - 60;
    if (y + stemHeight > stemBottom) {
      doc.addPage();
      y = MARGIN;
    }
    doc.text(stem, MARGIN, y, { width: CONTENT_WIDTH, lineGap: 4 });
    y += stemHeight + 6;

    // 图形：先量真实高度，放不下就换页（写死估值会把图画出页外）
    for (const figure of figures) {
      const height = await measureFigure(doc, figure, CONTENT_WIDTH - 12);
      if (y + height > BOTTOM) {
        doc.addPage();
        y = MARGIN;
        // 图本身比整页还高时只能硬画，至少保证从页顶开始
      }
      const nextY = drawFigure(doc, figure, MARGIN + 6, y, CONTENT_WIDTH - 12);
      y = Math.max(nextY, y) + 6;
    }

    // 答题空白：两条淡色横线（英语按题型 0~3 行）。放不下就换页，不为空白硬开新页
    if (lineCount > 0) {
      const available = BOTTOM - y;
      if (available < answerHeight) {
        doc.addPage();
        y = MARGIN;
      }
      doc.lineWidth(0.7).strokeColor(LINE);
      for (let line = 0; line < lineCount; line++) {
        const lineY = y + answerGeometry.startOffset + line * answerGeometry.lineGap;
        doc.moveTo(MARGIN, lineY).lineTo(A4.width - MARGIN, lineY).stroke();
      }
      y += answerHeight + 10;
    } else {
      y += 6;
    }
  }

  // 未收录说明：老师有标记但复核认为没写错，写清楚为什么没进复刻卷
  const notes = options.notes ?? [];
  if (notes.length > 0) {
    if (y + 60 > BOTTOM) {
      doc.addPage();
      y = MARGIN;
    }
    doc.font(FONT).fontSize(13).fillColor(TEXT).text("未收录说明", MARGIN, y);
    y += 20;
    doc
      .fontSize(9)
      .fillColor(MUTED)
      .text("下面这些题老师有标记，但系统没有判定为错，所以没有收进复刻卷（理由如下）：", MARGIN, y, {
        width: CONTENT_WIDTH,
      });
    y += 16;

    for (const note of notes) {
      const markNote = typeof note.evidence.markNote === "string" ? note.evidence.markNote : "";
      const reason = typeof note.evidence.reason === "string" ? note.evidence.reason : "复核未发现错误";
      const lines = [
        `${note.originalNo}：${reason}`,
        `学生答案：${note.studentAnswer ?? "—"}　正确答案：${note.solverAnswer ?? "—"}`,
      ];
      if (markNote !== "") lines.push(`老师标记：${markNote}`);
      const text = lines.join("\n");
      doc.font(FONT).fontSize(10).fillColor(TEXT);
      const height = measure(doc, text, CONTENT_WIDTH - 8);
      if (y + height > BOTTOM) {
        doc.addPage();
        y = MARGIN;
      }
      doc.text(text, MARGIN + 4, y, { width: CONTENT_WIDTH - 8, lineGap: 3 });
      y += height + 10;
    }
  }

  // 页脚页码
  const range = doc.bufferedPageRange();
  for (let pageIndex = range.start; pageIndex < range.start + range.count; pageIndex++) {
    doc.switchToPage(pageIndex);
    // 页脚写在正文下边距之外：把该页下边距清零，否则 PDFKit 会认为放不下、自动再加一页
    doc.page.margins.bottom = 0;
    doc
      .fontSize(9)
      .fillColor(MUTED)
      .text(`第 ${pageIndex + 1} / ${range.count} 页`, MARGIN, A4.height - MARGIN + 8, {
        width: CONTENT_WIDTH,
        align: "center",
        lineBreak: false,
      });
  }

  doc.end();
  return done;
}

/** 从文件读字体的备用入口（部署环境把字体放到数据目录时用） */
export async function loadFontFromPath(path: string): Promise<Buffer | null> {
  if (!existsSync(path)) return null;
  return readFile(path);
}
