import { describe, expect, it } from "vitest";

import { isLabelOnly, repairStems } from "../src/judge/stem.js";
import type { RawPage } from "../src/vlm/parse.js";

function page(entries: Array<[string, string]>): RawPage {
  return {
    questions: entries.map(([originalNo, stem]) => ({
      originalNo,
      kind: "geometry" as const,
      stem,
      figures: [],
      teacherMark: "right" as const,
      markBox: null,
      studentAnswer: null,
      annotationError: null,
      markNote: "",
      subjective: false,
    })),
  };
}

const SHARED = "求下列组合图形的面积。（单位：cm）";

describe("标号识别", () => {
  it("只有编号的算标号", () => {
    expect(isLabelOnly("（2）")).toBe(true);
    expect(isLabelOnly("(3)")).toBe(true);
    expect(isLabelOnly("2.")).toBe(true);
    expect(isLabelOnly("三、")).toBe(true);
    expect(isLabelOnly("   ")).toBe(true);
  });

  it("有实际内容的不是标号", () => {
    expect(isLabelOnly(SHARED)).toBe(false);
    expect(isLabelOnly("2. 求面积")).toBe(false);
    expect(isLabelOnly("（2）求阴影部分面积")).toBe(false);
  });
});

describe("题干补全", () => {
  it("只有标号的题沿用同大题题干", () => {
    const result = repairStems(page([["一", SHARED], ["一（2）", "（2）"]]));

    expect(result.page.questions[1]?.stem).toBe(SHARED);
    expect(result.inherited).toEqual(["一（2）"]);
  });

  it("不同大题之间不串用", () => {
    const result = repairStems(page([["一", SHARED], ["二（1）", "（1）"]]));

    expect(result.page.questions[1]?.stem).toBe("（1）");
    expect(result.inherited).toEqual([]);
  });

  it("同大题有多个题干时取最长的那个", () => {
    const result = repairStems(
      page([
        ["一（1）", "求面积"],
        ["一（2）", SHARED],
        ["一（3）", "（3）"],
      ]),
    );
    expect(result.page.questions[2]?.stem).toBe(SHARED);
  });

  it("补不出来就保持原样，不编造", () => {
    const result = repairStems(page([["一（2）", "（2）"]]));
    expect(result.page.questions[0]?.stem).toBe("（2）");
    expect(result.inherited).toEqual([]);
  });

  it("本来就有题干的题不动", () => {
    const result = repairStems(page([["一（1）", SHARED], ["一（2）", "求阴影面积"]]));
    expect(result.page.questions[1]?.stem).toBe("求阴影面积");
    expect(result.inherited).toEqual([]);
  });
});
describe("图形继承", () => {
  const gridFigure = {
    type: "polygon" as const,
    closed: false,
    unit: "dm",
    points: [],
    segments: [],
    fills: [],
    texts: [],
    grid: { cell: 1, cols: 12, rows: 7 },
  };

  const build = (stems: string[], figures: Array<typeof gridFigure | null>, numbers?: string[]) => ({
    questions: stems.map((stem, index) => ({
      originalNo: numbers?.[index] ?? `二.2(${index + 1})`,
      kind: "geometry" as const,
      stem,
      figures: figures[index] === null ? [] : [gridFigure],
      teacherMark: "wrong" as const,
      studentAnswer: null,
      solverAnswer: null,
      annotationError: null,
      markNote: "",
      markBox: null,
      subjective: false,
    })),
  });

  it("题干提到「图中」且本题无图时，继承同大题前一题的图", () => {
    const page = build(
      ["在右图中画出一个等腰梯形", "请将这个等腰梯形照图中的样子分割成两部分"],
      [gridFigure, null],
      ["二.2(2)①", "二.2(2)②"],
    );
    const repaired = repairStems(page);
    expect(repaired.page.questions[1]?.figures).toHaveLength(1);
    expect(repaired.figuresInherited).toEqual(["二.2(2)②"]);
  });

  it("用「这个等腰梯形」指代图形时也继承", () => {
    const page = build(
      ["在右图中画出一个等腰梯形", "将这个等腰梯形分割成一个平行四边形和一个三角形"],
      [gridFigure, null],
      ["二.2(2)①", "二.2(2)②"],
    );
    const repaired = repairStems(page);
    expect(repaired.page.questions[1]?.figures).toHaveLength(1);
    expect(repaired.figuresInherited).toEqual(["二.2(2)②"]);
  });

  it("题干没提图就不继承，避免张冠李戴", () => {
    const page = build(["在右图中画出一个等腰梯形", "梯形的面积公式是什么"], [gridFigure, null]);
    const repaired = repairStems(page);
    expect(repaired.page.questions[1]?.figures).toHaveLength(0);
    expect(repaired.figuresInherited).toEqual([]);
  });

  it("无圈号题（如 3.(6)）不继承同大题别的题的图", () => {
    const page = build(
      ["如图 2，爷爷用篱笆靠墙围了一个梯形农场", "有一个等腰三角形，底边是 12 分米，这个等腰三角形周长是"],
      [gridFigure, null],
      ["3.(7)①", "3.(6)"],
    );
    const repaired = repairStems(page);
    expect(repaired.page.questions[1]?.figures).toHaveLength(0);
    expect(repaired.figuresInherited).toEqual([]);
  });

  it("不跨大题继承", () => {
    const page = {
      questions: [
        { ...build(["在右图中画出一个梯形"], [gridFigure]).questions[0]!, originalNo: "一.1" },
        { ...build(["如图，求面积"], [null]).questions[0]!, originalNo: "二.1" },
      ],
    };
    const repaired = repairStems(page);
    expect(repaired.page.questions[1]?.figures).toHaveLength(0);
  });
});
