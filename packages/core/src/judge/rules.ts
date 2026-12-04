import type { Figure } from "../schema.js";

/**
 * 规则票：只做"一定能算出来"的检查。
 * 不猜语义、不做单位换算题（那需要题目上下文），只校验模型自己给出的参数是否自洽。
 */

export interface RuleCheck {
  ok: boolean;
  reason?: string;
}

export function checkDivision(fig: {
  dividend: number;
  divisor: number;
  quotient: number;
  remainder: number;
}): RuleCheck {
  const expected = fig.divisor * fig.quotient + fig.remainder;
  if (expected === fig.dividend) return { ok: true };
  return {
    ok: false,
    reason: `${fig.divisor}×${fig.quotient}+${fig.remainder}=${expected}，与被除数 ${fig.dividend} 不符`,
  };
}

function isPositive(dim: string): boolean {
  const n = Number(dim);
  return Number.isFinite(n) && n > 0;
}

function checkComposite(fig: Extract<Figure, { type: "composite" }>): RuleCheck {
  for (const part of fig.parts) {
    const dims =
      part.shape === "rect"
        ? [part.width, part.height]
        : part.shape === "triangle"
          ? [part.base, part.height]
          : [part.top, part.bottom, part.height];
    for (const d of dims) {
      if (!isPositive(d)) return { ok: false, reason: `图形参数不是正数: ${d}` };
    }
    if (part.shape === "trapezoid" && Number(part.top) > Number(part.bottom)) {
      return { ok: false, reason: `梯形上底 ${part.top} 大于下底 ${part.bottom}` };
    }
  }
  return { ok: true };
}

export function checkFigure(fig: Figure): RuleCheck {
  switch (fig.type) {
    case "division":
      return checkDivision(fig);
    case "composite":
      return checkComposite(fig);
    case "cards":
      return fig.values.length > 0 ? { ok: true } : { ok: false, reason: "数卡为空" };
    case "unitTable":
      return fig.rows.length > 0 ? { ok: true } : { ok: false, reason: "表格为空" };
    case "table":
      return fig.rows.length > 0 ? { ok: true } : { ok: false, reason: "表格为空" };
    case "image":
      // 裁原图的图没法做参数校验，交给渲染层（裁不出来会出「图略」占位）
      return { ok: true };
    case "chord": {
      const a = Number(fig.legA);
      const b = Number(fig.legB);
      if (!(a > 0) || !(b > 0)) return { ok: false, reason: "弦图的直角边必须是正数" };
      return { ok: true };
    }
    case "panels": {
      if (fig.items.length === 0) return { ok: false, reason: "多图并排至少要有一个图" };
      for (const item of fig.items) {
        const count = item.points.length;
        if (count < 3 && item.grid === null) return { ok: false, reason: "多图里有一张图既没有顶点也没有方格纸" };
        const outOfRange = [...item.segments.flatMap((s) => [s.from, s.to]), ...item.fills.flat()].some(
          (index) => index >= count,
        );
        if (outOfRange) return { ok: false, reason: "多图里有图引用了不存在的顶点" };
      }
      return { ok: true };
    }
    case "polygon": {
      const count = fig.points.length;
      if (count < 3 && fig.grid === null) return { ok: false, reason: "多边形至少要有 3 个顶点，或给出方格纸" };
      if (count > 0 && count < 3) return { ok: false, reason: "多边形顶点不足 3 个" };
      const outOfRange = [...fig.segments.flatMap((s) => [s.from, s.to]), ...fig.fills.flat()].some(
        (index) => index >= count,
      );
      if (outOfRange) return { ok: false, reason: "多边形的线段或填充引用了不存在的顶点" };
      if (fig.grid !== null && fig.grid.cell <= 0) return { ok: false, reason: "方格纸格子边长必须是正数" };
      return { ok: true };
    }
  }
}

export function checkFigures(figures: Figure[]): RuleCheck[] {
  return figures.map(checkFigure);
}
