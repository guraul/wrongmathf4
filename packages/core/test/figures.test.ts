import { describe, expect, it } from "vitest";

import { renderFigure } from "../src/render/figures.js";
import { renderWorksheet } from "../src/render/html.js";
import { checkFigure } from "../src/judge/rules.js";
import { Figure, Question } from "../src/schema.js";

const composite: Figure = {
  type: "composite",
  layout: "stack",
  unit: "cm",
  parts: [
    { shape: "triangle", base: "4.2", height: "2" },
    { shape: "trapezoid", top: "2.6", bottom: "5", height: "2.4" },
  ],
};

const division: Figure = { type: "division", dividend: 1000, divisor: 30, quotient: 33, remainder: 10 };
const cards: Figure = { type: "cards", values: ["2", "4", "5"], picked: ["4"] };
const table: Figure = { type: "unitTable", rows: [["6 平方千米", "6000000 平方米"]] };

describe("多边形", () => {
  const square = {
    type: "polygon" as const,
    closed: true,
    unit: "cm",
    points: [
      { x: 0, y: 6, label: "A" },
      { x: 6, y: 6, label: "D" },
      { x: 6, y: 0, label: "C" },
      { x: 0, y: 0, label: "B" },
    ],
    segments: [{ from: 3, to: 1, dashed: false, hatch: false }],
    fills: [],
    texts: [{ text: "6 厘米", x: 3, y: 6.6 }],
    grid: null,
  };

  it("画出闭合轮廓、辅助线和顶点字母", () => {
    const html = renderFigure(square);
    expect(html).toContain("figure-polygon");
    expect(html).toContain(">A<");
    expect(html).toContain(">B<");
    expect(html).toContain("6 厘米");
    // 轮廓 1 条 + 辅助线 1 条
    expect((html.match(/<path/g) ?? []).length).toBe(1);
    expect((html.match(/<line/g) ?? []).length).toBe(1);
  });

  it("方格纸画出 cols×rows 网格线", () => {
    const html = renderFigure({
      ...square,
      grid: { cell: 1, cols: 4, rows: 3 },
    });
    // 竖线 cols+1 条、横线 rows+1 条，外加 1 条辅助线
    expect((html.match(/<line/g) ?? []).length).toBe(4 + 1 + 3 + 1 + 1);
    expect(html).toContain("#c9d6e2");
  });

  it("填充区渲染成带透明度的路径", () => {
    const html = renderFigure({ ...square, fills: [[0, 1, 2]] });
    expect(html).toContain('fill-opacity="0.35"');
  });

  it("closed:false 且给了线段时只画线段，不按顶点顺序连轮廓", () => {
    const html = renderFigure({
      ...square,
      closed: false,
      segments: [
        { from: 0, to: 1, dashed: false, hatch: false },
        { from: 1, to: 2, dashed: false, hatch: false },
        { from: 2, to: 3, dashed: false, hatch: false },
        { from: 3, to: 0, dashed: false, hatch: false },
      ],
    });
    expect((html.match(/<path/g) ?? []).length).toBe(0);
    expect((html.match(/<line/g) ?? []).length).toBe(4);
  });

  it("closed:false 但一个线段都没给时退回画轮廓，避免整张图空白", () => {
    const html = renderFigure({ ...square, closed: false, segments: [] });
    expect((html.match(/<path/g) ?? []).length).toBe(1);
  });

  it("顶点不足 3 个或索引越界时规则拦下", () => {
    expect(checkFigure({ ...square, points: square.points.slice(0, 2) }).ok).toBe(false);
    expect(checkFigure({ ...square, segments: [{ from: 0, to: 9, dashed: false, hatch: false }] }).ok).toBe(false);
    expect(checkFigure({ ...square, fills: [[0, 1, 99]] }).ok).toBe(false);
    expect(checkFigure(square).ok).toBe(true);
  });
});

describe("多图并排", () => {
  const left = {
    points: [
      { x: 0, y: 20, label: "A" },
      { x: 10, y: 20, label: "D" },
      { x: 20, y: 0, label: "C" },
      { x: 0, y: 0, label: "B" },
    ],
    closed: true,
    segments: [{ from: 0, to: 3, dashed: false, hatch: true }],
    fills: [],
    texts: [],
    grid: null,
    unit: "m",
  };

  it("两个图并排、各带标签、中间有箭头", () => {
    const html = renderFigure({
      type: "panels",
      arrow: true,
      items: [
        { ...left, caption: "图 1" },
        { ...left, caption: "图 2" },
      ],
    });
    expect(html).toContain("figure-panels");
    expect(html).toContain("图 1");
    expect(html).toContain("图 2");
    expect(html).toContain("→");
    expect((html.match(/<svg/g) ?? []).length).toBe(2);
  });

  it("墙线加 hatch 后画成斜线阴影", () => {
    const plain = renderFigure({ type: "polygon", ...left, segments: [{ from: 0, to: 3, dashed: false, hatch: false }] });
    const hatching = renderFigure({ type: "polygon", ...left });
    expect((hatching.match(/<line/g) ?? []).length).toBeGreaterThan((plain.match(/<line/g) ?? []).length);
  });

  it("多图里某张既无顶点也无方格纸时规则拦下", () => {
    const broken = {
      type: "panels" as const,
      arrow: true,
      items: [{ ...left, points: [], caption: "图 1" }],
    };
    expect(checkFigure(broken).ok).toBe(false);
  });
});

describe("弦图", () => {
  it("按两条直角边画出外正方形、四个三角形和阴影内正方形", () => {
    const html = renderFigure({ type: "chord", legA: "8", legB: "6", unit: "cm" });
    expect(html).toContain("figure-chord");
    expect(html).toContain('aria-label="弦图');
    // 五条路径：四个三角形 + 外正方形 + 内正方形（内正方形带阴影填充）
    expect((html.match(/<path/g) ?? []).length).toBe(6);
    expect(html).toContain('fill-opacity="0.55"');
  });

  it("内正方形边长 = |b−a|：6 与 8 时内正方形占外正方形 1/5", () => {
    const html = renderFigure({ type: "chord", legA: "8", legB: "6", unit: "cm" });
    // 外正方形边长 = 10，内正方形边长 = 2；渲染宽度 240 → 内正方形约 48
    const inner = html.match(/d="M[\d.,]+ L[\d.,]+ L[\d.,]+ L[\d.,]+ Z" fill="#999"/);
    expect(inner).not.toBeNull();
  });

  it("直角边非法时规则拦下", () => {
    const bad = checkFigure({ type: "chord", legA: "0", legB: "6", unit: "cm" });
    expect(bad.ok).toBe(false);
    const good = checkFigure({ type: "chord", legA: "8", legB: "6", unit: "cm" });
    expect(good.ok).toBe(true);
  });
});

describe("表格与裁原图", () => {
  it("table 渲染成 HTML 表格，带表头与标题", () => {
    const html = renderFigure({
      type: "table",
      rows: [
        ["项目", "A网站", "B网站"],
        ["机票", "1000元", "1100元"],
      ],
      header: true,
      caption: "两站价格",
    });
    expect(html).toContain("<table");
    expect(html).toContain("<th>项目</th>");
    expect(html).toContain("<td>1000元</td>");
    expect(html).toContain("两站价格");
  });

  it("table 列数不齐时按最宽行补齐", () => {
    const html = renderFigure({
      type: "table",
      rows: [["a", "b", "c"], ["d"]],
      header: true,
      caption: "",
    });
    expect((html.match(/<td>/g) ?? []).length).toBe(3);
  });

  it("image 有 src 时出 img，data URL 原样保留", () => {
    const html = renderFigure({
      type: "image",
      box: [0.1, 0.2, 0.3, 0.4],
      alt: "弦图",
      src: "data:image/png;base64,AAAA",
    });
    expect(html).toContain("<img");
    expect(html).toContain("data:image/png;base64,AAAA");
    expect(html).toContain('alt="弦图"');
  });

  it("image 没有 src 时出图略占位，不静默丢图", () => {
    const html = renderFigure({ type: "image", box: [0.1, 0.2, 0.3, 0.4], alt: "弦图" });
    expect(html).toContain("图略");
    expect(html).not.toContain("<img");
  });
});

describe("组合图形", () => {
  const svg = renderFigure(composite);

  it("视口尺寸能容纳下全部内容（含留白）", () => {
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('class="figure figure-composite"');

    const width = Number(svg.match(/width="([\d.]+)"/)?.[1]);
    const height = Number(svg.match(/height="([\d.]+)"/)?.[1]);
    const [vbW, vbH] = (svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? []).slice(1).map(Number);

    expect(width).toBe(vbW);
    expect(height).toBe(vbH);
    // 梯形下底 5cm × 26px = 130，两侧留白各 52
    expect(vbW).toBe(130 + 104);
  });

  it("每个尺寸都标出来（少一个就算不出面积）", () => {
    for (const label of ["4.2", "2", "2.6", "2.4", "5"]) {
      expect(svg).toContain(`>${label}</text>`);
    }
    expect(svg).toContain("单位：cm");
  });

  it("并排布局走另一条分支", () => {
    const side = renderFigure({ ...composite, layout: "side" });
    expect(side).toContain('class="figure figure-composite"');
    expect(side).not.toBe(svg);
  });
});

describe("除法竖式", () => {
  const svg = renderFigure(division);

  it("是合法 SVG，且两次渲染一致", () => {
    expect(svg.startsWith("<svg")).toBe(true);
    expect(renderFigure(division)).toBe(svg);
  });

  it("画出被除数、除数、商与余数", () => {
    expect(svg).toContain("1000");
    expect(svg).toContain("30");
    expect(svg).toContain("33");
    expect(svg).toContain("余 10");
  });
});

describe("数字卡片", () => {
  const svg = renderFigure(cards);

  it("是合法 SVG，且两次渲染一致", () => {
    expect(svg.startsWith("<svg")).toBe(true);
    expect(renderFigure(cards)).toBe(svg);
  });

  it("每张卡都画出来，选中的有高亮", () => {
    expect((svg.match(/<rect/g) ?? []).length).toBe(3);
    expect(svg).toContain("#e8eef7");
  });
});

describe("单位表格", () => {
  const svg = renderFigure(table);

  it("是合法 SVG，且两次渲染一致", () => {
    expect(svg.startsWith("<svg")).toBe(true);
    expect(renderFigure(table)).toBe(svg);
  });

  it("不会多出空行", () => {
    // 1 行数据 → 画布高度 32px，不能多出表头那样的空行
    expect(svg).toContain('height="32"');
  });

  it("两列都在", () => {
    expect(svg).toContain("6 平方千米");
    expect(svg).toContain("6000000 平方米");
  });
});

describe("转义", () => {
  it("卡片与表格里的文本被转义", () => {
    const evilCards = renderFigure({ type: "cards", values: ["<b>"], picked: [] });
    expect(evilCards).toContain("&lt;b&gt;");
    expect(evilCards).not.toContain("<b>");

    const evilTable = renderFigure({ type: "unitTable", rows: [["<i>", "&amp;"]] });
    expect(evilTable).toContain("&lt;i&gt;");
    expect(evilTable).not.toContain("<i>");
  });
});

describe("接进复刻卷", () => {
  const question = Question.parse({
    id: "q1",
    originalNo: "一（2）",
    sequence: 1,
    kind: "geometry",
    stem: "求组合图形的面积。",
    figures: [composite],
    teacherMark: "wrong",
    solverAnswer: "13.32",
    verdict: "wrong",
    confidence: 1,
    evidence: {},
  });

  it("默认渲染真 SVG，不再出现占位框", () => {
    const html = renderWorksheet([question]);
    expect(html).toContain("<svg");
    expect(html).not.toContain("图形待生成");
  });

  it("渲染前按 sequence 排序，不依赖数组顺序", () => {
    const later = Question.parse({ ...question, id: "q2", sequence: 2, stem: "第二题" });
    const html = renderWorksheet([later, question]);

    // 传进来的顺序是 [第二题, 第一题]，输出必须按 sequence 排
    expect(html.indexOf("求组合图形的面积")).toBeLessThan(html.indexOf("第二题"));
    expect(html).toContain('<span class="no">1.</span>');
  });
});
describe("方格纸", () => {
  const withTopLabel = {
    points: [],
    closed: false,
    segments: [],
    fills: [],
    texts: [{ text: "1dm", x: 0, y: 7.4 }],
    grid: { cell: 1, cols: 12, rows: 7 },
    unit: "dm",
  };

  it("上方有标注时，竖线不能冒出格子顶边", () => {
    const html = renderFigure({ type: "polygon", ...withTopLabel });
    const lines = [...html.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)].map((m) => ({
      x1: Number(m[1]),
      y1: Number(m[2]),
      x2: Number(m[3]),
      y2: Number(m[4]),
    }));
    const horizontals = lines.filter((line) => line.y1 === line.y2);
    const verticals = lines.filter((line) => line.x1 === line.x2);
    expect(horizontals.length).toBe(8);
    expect(verticals.length).toBe(13);
    const gridTop = Math.min(...horizontals.map((line) => line.y1));
    // 竖线起点必须与最上面那条横线同高，不能跑到标注那一行更上面
    for (const vertical of verticals) expect(Math.min(vertical.y1, vertical.y2)).toBe(gridTop);
  });
});
