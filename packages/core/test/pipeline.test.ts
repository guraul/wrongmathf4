import { describe, expect, it } from "vitest";

import { buildQuestions, wrongQuestions } from "../src/judge/pipeline.js";
import { RawPage } from "../src/vlm/parse.js";

const page = RawPage.parse({
  questions: [
    {
      originalNo: "一（2）",
      kind: "geometry",
      stem: "求下列组合图形的面积。（单位：cm）",
      figures: [
        {
          type: "composite",
          layout: "stack",
          parts: [
            { shape: "triangle", base: "4.2", height: "2" },
            { shape: "trapezoid", top: "2.6", bottom: "5", height: "2.4" },
          ],
        },
      ],
      teacherMark: "wrong",
      studentAnswer: "7.92 cm²",
      subjective: false,
    },
    {
      originalNo: "二.1",
      kind: "unitFill",
      stem: "顾村公园的占地面积约为 4（　）。",
      figures: [],
      teacherMark: "none",
      studentAnswer: "ha",
      subjective: false,
    },
    {
      originalNo: "三.1",
      kind: "short",
      stem: "比较两种方法的相同点与不同点。",
      figures: [],
      teacherMark: "none",
      studentAnswer: null,
      subjective: true,
    },
  ],
});

const solver = new Map([
  ["一（2）", "13.32 cm²"],
  ["二.1", "km²"],
]);

describe("拼装题目", () => {
  const built = buildQuestions({ page, solver, foundClusters: 1, redVerifiedMarks: 1 });

  it("保留原卷题号与顺序", () => {
    expect(built.questions.map((q) => q.originalNo)).toEqual(["一（2）", "二.1", "三.1"]);
    expect(built.questions.map((q) => q.sequence)).toEqual([1, 2, 3]);
  });

  it("老师打叉的题判错，且独立求解结果被记录下来", () => {
    const q = built.questions[0];
    expect(q?.verdict).toBe("wrong");
    expect(q?.solverAnswer).toBe("13.32 cm²");
  });

  it("红笔卷（标记框内压到红笔）漏批兜底仍然生效", () => {
    const q = built.questions[1];
    expect(q?.verdict).toBe("wrong");
    expect(q?.evidence.reason).toBe("独立求解与作答不一致");
  });

  it("黑笔卷（整页无红笔）不靠求解补判", () => {
    const blackPen = buildQuestions({ page, solver, foundClusters: 0, redVerifiedMarks: 0 });
    const q = blackPen.questions[1];
    expect(q?.verdict).toBe("unknown");
    expect(String(q?.evidence.reason)).toContain("不据此判错");
    expect(q?.solverAnswer).toBe("km²");
  });

  it("主观题不判定", () => {
    expect(built.questions[2]?.verdict).toBe("unknown");
  });

  it("红笔卷上：老师打叉 + 漏批兜底，共两类进错题集", () => {
    expect(wrongQuestions(built.questions).map((q) => q.originalNo)).toEqual(["一（2）", "二.1"]);
  });

  it("未批改卷（ungraded）：没有红笔也能按求解判错", () => {
    const ungraded = buildQuestions({ page, solver, foundClusters: 0, redVerifiedMarks: 0, mode: "ungraded" });
    const q = ungraded.questions[1];
    expect(q?.verdict).toBe("wrong");
    expect(q?.evidence.reason).toBe("独立求解与作答不一致");
    expect(wrongQuestions(ungraded.questions).map((q) => q.originalNo)).toEqual(["一（2）", "二.1"]);
  });

  it("未批改卷：学生答对时判对，不进错题集", () => {
    const ungraded = buildQuestions({
      page,
      solver: new Map([["二.1", "ha"]]),
      foundClusters: 0,
      redVerifiedMarks: 0,
      mode: "ungraded",
    });
    expect(ungraded.questions[1]?.verdict).toBe("right");
  });

  it("未批改卷：求解没有答案时仍判 unknown", () => {
    const ungraded = buildQuestions({
      page,
      solver: new Map(),
      foundClusters: 0,
      redVerifiedMarks: 0,
      mode: "ungraded",
    });
    expect(ungraded.questions[1]?.verdict).toBe("unknown");
  });

  it("模型声称 0 个标记时，再多的红簇也不开闸", () => {
    const unmarked = RawPage.parse({
      questions: [
        { originalNo: "一（1）", kind: "short", stem: "甲", teacherMark: "none", studentAnswer: "1" },
        { originalNo: "一（2）", kind: "short", stem: "乙", teacherMark: "none", studentAnswer: "2" },
      ],
    });
    const solvers = new Map([
      ["一（1）", "9"],
      ["一（2）", "9"],
    ]);
    const built = buildQuestions({ page: unmarked, solver: solvers, foundClusters: 5, redVerifiedMarks: 0 });
    expect(wrongQuestions(built.questions)).toHaveLength(0);
  });

  it("红章/页眉带进的零星红簇（少于标记数）不启动兜底", () => {
    // 四个题都声称被批过，但整页只有 2 簇红笔——不像红笔批改的卷子（真机红笔卷是 7 簇 / 2 个标记）
    const marked = RawPage.parse({
      questions: [
        { originalNo: "一（1）", kind: "short", stem: "甲", teacherMark: "right", studentAnswer: "1" },
        { originalNo: "一（2）", kind: "short", stem: "乙", teacherMark: "wrong", studentAnswer: "2" },
        { originalNo: "一（3）", kind: "short", stem: "丙", teacherMark: "right", studentAnswer: "3" },
        { originalNo: "一（4）", kind: "short", stem: "丁", teacherMark: "right", studentAnswer: "4" },
      ],
    });
    const solvers = new Map([
      ["一（1）", "1"],
      ["一（2）", "9"],
      ["一（3）", "3"],
      ["一（4）", "40"],
    ]);
    const builtRed = buildQuestions({
      page: marked,
      solver: solvers,
      foundClusters: 2,
      redVerifiedMarks: 0,
    });
    // 一（4）求解与作答不一致，但红簇不足 → 不补判
    expect(wrongQuestions(builtRed.questions).map((q) => q.originalNo)).toEqual(["一（2）"]);
  });

  it("黑笔卷上：只有老师打叉的题进错题集", () => {
    const blackPen = buildQuestions({ page, solver, foundClusters: 0, redVerifiedMarks: 0 });
    expect(wrongQuestions(blackPen.questions).map((q) => q.originalNo)).toEqual(["一（2）"]);
  });

  it("自报标记数与簇数对账", () => {
    expect(built.claimedMarks).toBe(1);
  });
});
