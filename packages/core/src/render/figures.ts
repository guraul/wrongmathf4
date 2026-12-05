import type { Figure, ImageFigure } from "../schema.js";
import { escapeHtml } from "./escape.js";

/**
 * 参数化图形：模型只报尺寸，坐标全部由这里算。
 * 理由很直接——让模型给坐标，画出来的梯形十次里有三次是歪的，而尺寸是它能读准的东西。
 */

/** 1 个长度单位（cm）画多少像素 */
const PX_PER_UNIT = 26;
const LABEL_SIZE = 13;
const STROKE = "#222";
const SHAPE_FILL = "#f7f7f5";

const px = (dim: string): number => Number(dim) * PX_PER_UNIT;

interface Size {
  w: number;
  h: number;
}

/** 带刻度的尺寸线：水平尺寸画在图形上方，竖直尺寸画在图形右侧。 */
function horizontalDim(x1: number, x2: number, y: number, label: string): string {
  return `<g class="dim">
    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#888" stroke-width="1"/>
    <line x1="${x1}" y1="${y - 5}" x2="${x1}" y2="${y + 5}" stroke="#888" stroke-width="1"/>
    <line x1="${x2}" y1="${y - 5}" x2="${x2}" y2="${y + 5}" stroke="#888" stroke-width="1"/>
    <text x="${(x1 + x2) / 2}" y="${y - 6}" font-size="${LABEL_SIZE}" text-anchor="middle" fill="#444">${escapeHtml(label)}</text>
  </g>`;
}

function verticalDim(y1: number, y2: number, x: number, label: string): string {
  return `<g class="dim">
    <line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="#888" stroke-width="1"/>
    <line x1="${x - 5}" y1="${y1}" x2="${x + 5}" y2="${y1}" stroke="#888" stroke-width="1"/>
    <line x1="${x - 5}" y1="${y2}" x2="${x + 5}" y2="${y2}" stroke="#888" stroke-width="1"/>
    <text x="${x + 8}" y="${(y1 + y2) / 2 + 4}" font-size="${LABEL_SIZE}" text-anchor="start" fill="#444">${escapeHtml(label)}</text>
  </g>`;
}

type Part = Extract<Figure, { type: "composite" }>["parts"][number];

function partSize(part: Part): Size {
  switch (part.shape) {
    case "rect":
      return { w: px(part.width), h: px(part.height) };
    case "triangle":
      return { w: px(part.base), h: px(part.height) };
    case "trapezoid":
      return { w: px(part.bottom), h: px(part.height) };
  }
}

function partShape(part: Part, box: { x: number; y: number; w: number; h: number }): string {
  const { x, y, w, h } = box;
  const common = `fill="${SHAPE_FILL}" stroke="${STROKE}" stroke-width="1.5"`;

  switch (part.shape) {
    case "rect":
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${common}/>`;
    case "triangle":
      return `<polygon points="${x},${y + h} ${x + w},${y + h} ${x + w / 2},${y}" ${common}/>`;
    case "trapezoid": {
      const top = px(part.top);
      const leftTop = x + (w - top) / 2;
      return `<polygon points="${x},${y + h} ${x + w},${y + h} ${leftTop + top},${y} ${leftTop},${y}" ${common}/>`;
    }
  }
}

function renderComposite(fig: Extract<Figure, { type: "composite" }>): string {
  const sizes = fig.parts.map(partSize);
  const unit = fig.unit ?? "cm";
  /** 叠放时每块之间留出的空隙，用来放尺寸线 */
  const GAP = 48;

  const boxes: Array<{ x: number; y: number; size: Size }> = [];

  if (fig.layout === "side") {
    const height = Math.max(...sizes.map((s) => s.h));
    let cursor = 0;
    fig.parts.forEach((_, i) => {
      const size = sizes[i] as Size;
      boxes.push({ x: cursor, y: height - size.h, size });
      cursor += size.w + GAP;
    });
  } else {
    const width = Math.max(...sizes.map((s) => s.w));
    let cursor = 0;
    fig.parts.forEach((_, i) => {
      const size = sizes[i] as Size;
      boxes.push({ x: (width - size.w) / 2, y: cursor, size });
      cursor += size.h + GAP;
    });
  }

  const contentW = fig.layout === "side" ? sizes.reduce((s, x) => s + x.w, 0) + GAP * (sizes.length - 1) : Math.max(...sizes.map((s) => s.w));
  const contentH = fig.layout === "side" ? Math.max(...sizes.map((s) => s.h)) : sizes.reduce((s, x) => s + x.h, 0) + GAP * (sizes.length - 1);

  // 四周留白要算进 viewBox，否则内容会被裁掉
  const padX = 52;
  const padTop = 40;
  const padBottom = 34;

  const parts = fig.parts
    .map((part, i) => {
      const box = boxes[i] as { x: number; y: number; size: Size };
      const { x, y, size } = box;
      const shape = partShape(part, { x, y, w: size.w, h: size.h });

      const dims: string[] = [];
      switch (part.shape) {
        case "rect":
          dims.push(horizontalDim(x, x + size.w, y + size.h + 16, part.width));
          dims.push(verticalDim(y, y + size.h, x + size.w + 14, part.height));
          break;
        case "triangle":
          dims.push(horizontalDim(x, x + size.w, y + size.h + 16, part.base));
          dims.push(verticalDim(y, y + size.h, x - 14, part.height));
          break;
        case "trapezoid":
          dims.push(horizontalDim(x, x + size.w, y + size.h + 16, part.bottom));
          dims.push(verticalDim(y, y + size.h, x + size.w + 14, part.height));
          {
            // 上底也要标：少了它，梯形的面积根本算不出来
            const top = px(part.top);
            dims.push(horizontalDim(x + (size.w - top) / 2, x + (size.w + top) / 2, y - 12, part.top));
          }
          break;
      }

      return `${shape}\n    ${dims.join("\n    ")}`;
    })
    .join("\n    ");

  const vbW = contentW + padX * 2;
  const vbH = contentH + padTop + padBottom;

  return `<svg class="figure figure-composite" xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="0 0 ${vbW} ${vbH}" role="img" aria-label="组合图形（单位：${escapeHtml(unit)}）">
  <g transform="translate(${padX},${padTop})">
    ${parts}
  </g>
</svg>`;
}

function renderDivision(fig: Extract<Figure, { type: "division" }>): string {
  // 中国小学竖式：除数在左，被除数在横线下方，商在横线上方，余数写在最下面
  const dividendText = String(fig.dividend);
  const charW = 12;

  const divisorX = 8;
  const bracketX = divisorX + Math.max(String(fig.divisor).length * charW, 20) + 14;
  const dividendX = bracketX + 10;
  const width = dividendX + dividendText.length * charW + 28;
  const height = 118;

  const quotientBaseline = 30;
  const barY = 42;
  const dividendBaseline = 66;

  return `<svg class="figure figure-division" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="除法竖式">
  <text x="${divisorX}" y="${dividendBaseline}" font-size="17" fill="#222">${escapeHtml(String(fig.divisor))}</text>
  <path d="M ${bracketX} ${barY} L ${bracketX} ${dividendBaseline + 6}" fill="none" stroke="#222" stroke-width="1.6"/>
  <line x1="${bracketX}" y1="${barY}" x2="${width - 12}" y2="${barY}" stroke="#222" stroke-width="1.6"/>
  <text x="${dividendX}" y="${dividendBaseline}" font-size="17" fill="#222">${escapeHtml(dividendText)}</text>
  <text x="${dividendX + dividendText.length * charW}" y="${quotientBaseline}" font-size="17" text-anchor="end" fill="#222">${escapeHtml(String(fig.quotient))}</text>
  <text x="${dividendX}" y="${dividendBaseline + 30}" font-size="11" fill="#666">余 ${escapeHtml(String(fig.remainder))}</text>
</svg>`;
}

function renderCards(fig: Extract<Figure, { type: "cards" }>): string {
  const cardW = 34;
  const gap = 8;
  const width = fig.values.length * (cardW + gap) - gap;
  const height = 46;

  const picked = new Set(fig.picked ?? []);

  const cards = fig.values
    .map((value, i) => {
      const x = i * (cardW + gap);
      const on = picked.has(value);
      const fill = on ? "#e8eef7" : "#fff";
      const stroke = on ? "#4a6fa5" : "#666";
      return `<g>
      <rect x="${x}" y="4" width="${cardW}" height="${height - 8}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
      <text x="${x + cardW / 2}" y="30" font-size="16" text-anchor="middle" fill="#222">${escapeHtml(value)}</text>
    </g>`;
    })
    .join("\n    ");

  return `<svg class="figure figure-cards" xmlns="http://www.w3.org/2000/svg" width="${Math.max(width, 10)}" height="${height}" viewBox="0 0 ${Math.max(width, 10)} ${height}" role="img" aria-label="数字卡片">
    ${cards}
</svg>`;
}

function renderUnitTable(fig: Extract<Figure, { type: "unitTable" }>): string {
  const colW = 150;
  const rowH = 32;
  const width = colW * 2;
  const height = rowH * fig.rows.length;

  const lines = fig.rows
    .map((row, r) => {
      // 行底边在 r+1，文字基线取该行中间偏下
      const y = (r + 1) * rowH;
      const baseline = r * rowH + rowH / 2 + 5;
      const [left, right] = row;
      const bottom = r < fig.rows.length - 1
        ? `<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#bbb" stroke-width="1"/>`
        : "";
      return `${bottom}
    <text x="10" y="${baseline}" font-size="14" fill="#222">${escapeHtml(left ?? "")}</text>
    <text x="${colW + 10}" y="${baseline}" font-size="14" fill="#222">${escapeHtml(right ?? "")}</text>`;
    })
    .join("\n    ");

  return `<svg class="figure figure-unit-table" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="单位换算表">
    <rect x="0" y="0" width="${width}" height="${height}" fill="none" stroke="#bbb" stroke-width="1"/>
    <line x1="${colW}" y1="0" x2="${colW}" y2="${height}" stroke="#bbb" stroke-width="1"/>
    ${lines}
</svg>`;
}

/**
 * 弦图：外正方形边长 = 斜边，四个全等直角三角形，中间小正方形填阴影。
 *
 * 坐标全部由两条直角边算出来，模型只给 a、b 两个数——不存在「框裁歪」的问题。
 */
function renderChord(fig: Extract<Figure, { type: "chord" }>): string {
  const a = Number(fig.legA);
  const b = Number(fig.legB);
  const c = Math.hypot(a, b);
  const scale = 240 / c;
  const pad = 34;
  const px = (x: number, y: number): [number, number] => [x * scale + pad, y * scale + pad];

  // 外正方形 A(0,0) D(c,0) C(c,c) B(0,c)；每边的直角三角形直角顶点在内侧
  const A: [number, number] = [0, 0];
  const D: [number, number] = [c, 0];
  const C: [number, number] = [c, c];
  const B: [number, number] = [0, c];
  const V1: [number, number] = [(a * a) / c, (a * b) / c];
  const rotate = ([x, y]: [number, number]): [number, number] => [c - y, x];
  const V2 = rotate(V1);
  const V3 = rotate(V2);
  const V4 = rotate(V3);

  const poly = (points: Array<[number, number]>) =>
    points
      .map(([x, y], i) => {
        const [sx, sy] = px(x, y);
        return `${i === 0 ? "M" : "L"}${sx.toFixed(2)},${sy.toFixed(2)}`;
      })
      .join(" ") + " Z";

  const size = c * scale + pad * 2;
  const label = ([x, y]: [number, number], text: string, dx: number, dy: number) => {
    const [sx, sy] = px(x, y);
    return `<text x="${(sx + dx).toFixed(1)}" y="${(sy + dy).toFixed(1)}" font-size="13" font-family="Helvetica, Arial" fill="#222">${text}</text>`;
  };

  return `<svg class="figure figure-chord" xmlns="http://www.w3.org/2000/svg" width="${size.toFixed(0)}" height="${size.toFixed(0)}" viewBox="0 0 ${size.toFixed(0)} ${size.toFixed(0)}" role="img" aria-label="弦图（直角边 ${escapeHtml(fig.legA)} 与 ${escapeHtml(fig.legB)} ${escapeHtml(fig.unit)}）">
    <path d="${poly([A, D, V1])}" fill="none" stroke="#222" stroke-width="1.2"/>
    <path d="${poly([D, C, V2])}" fill="none" stroke="#222" stroke-width="1.2"/>
    <path d="${poly([C, B, V3])}" fill="none" stroke="#222" stroke-width="1.2"/>
    <path d="${poly([B, A, V4])}" fill="none" stroke="#222" stroke-width="1.2"/>
    <path d="${poly([A, D, C, B])}" fill="none" stroke="#222" stroke-width="1.6"/>
    <path d="${poly([V1, V2, V3, V4])}" fill="#999" fill-opacity="0.55" stroke="#222" stroke-width="1.2"/>
    ${label(A, "A", -20, -9)}
    ${label(D, "D", 10, -9)}
    ${label(C, "C", 10, 20)}
    ${label(B, "B", -20, 20)}
</svg>`;
}

/** 普通表格：直接出 HTML 表格，多列多行、中文长文本都能排好 */
function renderTable(fig: Extract<Figure, { type: "table" }>): string {
  const cols = Math.max(...fig.rows.map((row) => row.length));
  const rows = fig.rows
    .map((row, r) => {
      const cells = Array.from({ length: cols }, (_, c) => {
        const value = row[c] ?? "";
        const tag = r === 0 && fig.header ? "th" : "td";
        return `<${tag}>${escapeHtml(value)}</${tag}>`;
      });
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("");

  const caption =
    fig.caption === "" ? "" : `<caption>${escapeHtml(fig.caption)}</caption>`;

  return `<table class="figure figure-table">${caption}<tbody>${rows}</tbody></table>`;
}

/**
 * 裁原图：`src` 是渲染前填好的 data URL。
 *
 * 填不进来（没给图、裁切失败）时出占位框并写明「图略」，不静默丢图——
 * 复刻卷上少一张图，孩子就没法做题，必须肉眼可见。
 */
function renderImage(fig: ImageFigure): string {
  if (fig.src !== undefined && fig.src !== "") {
    return `<img class="figure figure-image" src="${escapeHtml(fig.src)}" alt="${escapeHtml(fig.alt)}">`;
  }
  const label = fig.alt === "" ? "图略" : `图略：${fig.alt}`;
  return `<div class="figure figure-image-missing">${escapeHtml(label)}</div>`;
}

/**
 * 墙线：加粗线条 + 沿线的斜线阴影（靠墙题目的标准画法）。
 *
 * 斜线跨过线段两侧，孩子一眼能看出"这条边是墙，不用围篱笆"。
 */
function hatchLine(x1: number, y1: number, x2: number, y2: number): string[] {
  const parts: string[] = [];
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 1) return parts;
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  const ticks = Math.max(2, Math.floor(length / 9));
  for (let i = 0; i <= ticks; i++) {
    const t = (i / ticks) * length;
    const cx = x1 + ux * t;
    const cy = y1 + uy * t;
    // 与线段成 45° 的短线，长度 6
    const dx = (ux - uy) * 3;
    const dy = (uy + ux) * 3;
    parts.push(
      `<line x1="${(cx - dx).toFixed(2)}" y1="${(cy - dy).toFixed(2)}" x2="${(cx + dx).toFixed(2)}" y2="${(cy + dy).toFixed(2)}" stroke="#1b2b3a" stroke-width="1"/>`,
    );
  }
  return parts;
}

/**
 * 平面几何图：按包围盒等比缩放到 300×260 内再画。
 *
 * y 轴翻转：模型按数学惯例给（y 向上），SVG 的 y 向下，这里统一换算，
 * 否则图会上下颠倒。
 */
function renderPolygon(fig: Extract<Figure, { type: "polygon" }>): string {
  const grid = fig.grid;
  // 没顶点也没格子 = 没有任何可画的东西。静默出空白图最糟：孩子会以为图印丢了
  if (fig.points.length === 0 && grid === null) {
    return `<div class="figure figure-image-missing">图略：图形参数为空</div>`;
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
  // 但留白要按图的范围成比例给，固定 11 个数据单位会把小图（7 格高）压扁一半。
  const margin = Math.max(maxX - minX, maxY - minY, 1) * 0.03;
  for (const text of fig.texts) {
    const halfWidth = (text.text.length * 11) / 2 / 8;
    minX = Math.min(minX, text.x - halfWidth);
    maxX = Math.max(maxX, text.x + halfWidth);
    minY = Math.min(minY, text.y - margin);
    maxY = Math.max(maxY, text.y + margin);
  }

  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const pad = 26;
  const scale = Math.min(300 / spanX, 240 / spanY);
  const width = spanX * scale + pad * 2;
  const height = spanY * scale + pad * 2;
  const sx = (x: number): number => pad + (x - minX) * scale;
  const sy = (y: number): number => pad + (maxY - y) * scale;

  const parts: string[] = [];

  if (grid !== null) {
    // 竖线只画到格子顶边：maxY 会被上方标注（"1dm"）撑大，用它会让竖线冒出格子
    const gridTop = grid.rows * grid.cell;
    for (let col = 0; col <= grid.cols; col++) {
      const x = sx(col * grid.cell);
      parts.push(
        `<line x1="${x.toFixed(2)}" y1="${sy(gridTop).toFixed(2)}" x2="${x.toFixed(2)}" y2="${sy(0).toFixed(2)}" stroke="#c9d6e2" stroke-width="0.8"/>`,
      );
    }
    for (let row = 0; row <= grid.rows; row++) {
      const y = sy(row * grid.cell);
      parts.push(
        `<line x1="${sx(0).toFixed(2)}" y1="${y.toFixed(2)}" x2="${sx(grid.cols * grid.cell).toFixed(2)}" y2="${y.toFixed(2)}" stroke="#c9d6e2" stroke-width="0.8"/>`,
      );
    }
  }

  for (const polygon of fig.fills) {
    const points = polygon.map((index) => fig.points[index]).filter((point) => point !== undefined);
    if (points.length < 3) continue;
    const d =
      points
        .map((point, i) => `${i === 0 ? "M" : "L"}${sx(point.x).toFixed(2)},${sy(point.y).toFixed(2)}`)
        .join(" ") + " Z";
    parts.push(`<path d="${d}" fill="#8fa9c4" fill-opacity="0.35" stroke="none"/>`);
  }

  // closed:false 时顶点可能是「外围 + 内部点」混排，按顺序连线会画出乱线；
  // 这种情况只画 segments；模型若一个 segments 都没给，才退回连线兜底
  const drawOutline = fig.points.length >= 2 && (fig.closed || fig.segments.length === 0);
  if (drawOutline) {
    const outline = fig.points
      .map((point, i) => `${i === 0 ? "M" : "L"}${sx(point.x).toFixed(2)},${sy(point.y).toFixed(2)}`)
      .join(" ");
    parts.push(
      `<path d="${outline}${fig.closed ? " Z" : ""}" fill="none" stroke="#1b2b3a" stroke-width="1.6"/>`,
    );
  }

  for (const segment of fig.segments) {
    const from = fig.points[segment.from];
    const to = fig.points[segment.to];
    if (from === undefined || to === undefined) continue;
    if (segment.hatch) {
      parts.push(
        `<line x1="${sx(from.x).toFixed(2)}" y1="${sy(from.y).toFixed(2)}" x2="${sx(to.x).toFixed(2)}" y2="${sy(to.y).toFixed(2)}" stroke="#1b2b3a" stroke-width="2.6"/>`,
        ...hatchLine(sx(from.x), sy(from.y), sx(to.x), sy(to.y)),
      );
      continue;
    }
    parts.push(
      `<line x1="${sx(from.x).toFixed(2)}" y1="${sy(from.y).toFixed(2)}" x2="${sx(to.x).toFixed(2)}" y2="${sy(to.y).toFixed(2)}" stroke="#1b2b3a" stroke-width="1.4"${segment.dashed ? ' stroke-dasharray="5 4"' : ""}/>`,
    );
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  for (const point of fig.points) {
    if (point.label === "") continue;
    const dx = point.x === centerX ? 0 : point.x > centerX ? 10 : -10;
    const dy = point.y === centerY ? 0 : point.y > centerY ? -8 : 14;
    parts.push(
      `<text x="${(sx(point.x) + dx).toFixed(2)}" y="${(sy(point.y) + dy).toFixed(2)}" font-size="12" fill="#1b2b3a" text-anchor="middle">${escapeHtml(point.label)}</text>`,
    );
  }

  for (const text of fig.texts) {
    parts.push(
      `<text x="${sx(text.x).toFixed(2)}" y="${sy(text.y).toFixed(2)}" font-size="11" fill="#1b2b3a" text-anchor="middle">${escapeHtml(text.text)}</text>`,
    );
  }

  return `<svg class="figure figure-polygon" role="img" aria-label="几何图" width="${width.toFixed(2)}" height="${height.toFixed(2)}" viewBox="0 0 ${width.toFixed(2)} ${height.toFixed(2)}">${parts.join("")}</svg>`;
}

/** 多图并排：每个 panel 独立缩放，图之间画箭头 */
function renderPanels(fig: Extract<Figure, { type: "panels" }>): string {
  const inner = fig.items.map(({ caption, ...polygon }) => {
    const svg = renderPolygon({ ...polygon, type: "polygon" });
    return `<span class="panel">${svg}${caption === "" ? "" : `<span class="panel-caption">${escapeHtml(caption)}</span>`}</span>`;
  });
  const joiner = fig.arrow ? '<span class="panel-arrow">→</span>' : "";
  return `<div class="figure figure-panels">${inner.join(joiner)}</div>`;
}

export function renderFigure(fig: Figure): string {
  switch (fig.type) {
    case "composite":
      return renderComposite(fig);
    case "division":
      return renderDivision(fig);
    case "cards":
      return renderCards(fig);
    case "unitTable":
      return renderUnitTable(fig);
    case "table":
      return renderTable(fig);
    case "image":
      return renderImage(fig);
    case "chord":
      return renderChord(fig);
    case "polygon":
      return renderPolygon(fig);
    case "panels":
      return renderPanels(fig);
  }
}

/**
 * 图形样式：复刻卷 HTML 与答案页共用。
 *
 * 图形是裸 `<table class="figure-table">` / `<svg>`，没有这套样式就既没边框也没居中
 * （2026-12-04 答案页里表格挤成一列、无边框就是这个原因）。
 */
export const FIGURE_CSS = `
  .figures { margin: 6px 0 10px; text-align: center; }
  .figure-table { border-collapse: collapse; margin: 6px auto; font-size: 11pt; width: 100%; max-width: 560px; }
  .figure-table th, .figure-table td { border: 1px solid #bbb; padding: 4px 10px; text-align: center; }
  .figure-table th { background: #f4f4f4; font-weight: 600; }
  .figure-table caption { caption-side: top; font-size: 11pt; padding-bottom: 4px; }
  .figure-image { max-width: 100%; height: auto; }
  .figure-image-missing { border: 1px dashed #bbb; color: #888; padding: 10px 16px; display: inline-block; }
  /* 几何图直接渲染成 <svg class="figure …">——svg 自带 figure 类，不是 .figure 的后代，
     所以两个选择器都要写，否则固定 width 会撑破窄屏容器（2026-12-05 实测 360px 溢出）。 */
  .figure svg, svg.figure { max-width: 100%; height: auto; }
  .figure-panels { display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; }
  .figure-panels .panel { display: inline-flex; flex-direction: column; align-items: center; gap: 2px; }
  .figure-panels .panel svg { max-width: 100%; height: 120px; width: auto; }
  .figure-panels .panel-caption { font-size: 10pt; color: #333; }
  .figure-panels .panel-arrow { font-size: 20pt; color: #1b2b3a; }
`;
