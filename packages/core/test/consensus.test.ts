import { describe, expect, it } from "vitest";

import {
  dedupePage,
  dedupeResolved,
  hasDisagreement,
  markKey,
  mergeRuns,
  mergeSplitBlanks,
  transcribeWithConsensus,
  voteMarks,
} from "../src/judge/consensus.js";
import type { ResolvedQuestion } from "../src/judge/consensus.js";
import type { RawPage } from "../src/vlm/parse.js";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function page(entries: Array<[string, "right" | "wrong" | "none", string?]>): RawPage {
  return {
    questions: entries.map(([originalNo, teacherMark, stem]) => ({
      originalNo,
      section: "",
      kind: "geometry" as const,
      stem: stem ?? `${originalNo} 的题干`,
      figures: [],
      markBox: null,
      teacherMark,
      studentAnswer: null,
      annotationError: null,
      markNote: "",
      subjective: false,
    })),
  };
}

describe("题号对齐", () => {
  it("全角半角、空白、分隔符差异视为同一题", () => {
    expect(markKey("一（2）")).toBe(markKey("一(2)"));
    expect(markKey("二 . 1")).toBe(markKey("二.1"));
    expect(markKey("一（２）")).toBe(markKey("一(2)"));
    // 真机上同一道题会写成这三种
    expect(markKey("二.1")).toBe(markKey("二（1）"));
    expect(markKey("二、1")).toBe(markKey("二.1"));
  });

  it("不同小问仍然是不同键", () => {
    expect(markKey("一（1）")).not.toBe(markKey("一（2）"));
  });
});

describe("编号去重", () => {
  it("同题号同题干只留一条", () => {
    const p = page([
      ["一", "right", "6 平方千米 = （ ）平方米"],
      ["一", "right", "6 平方千米 = （ ）平方米"],
      ["二.1", "wrong"],
    ]);
    expect(dedupePage(p).questions).toHaveLength(2);
  });

  it("同题号但题干不同都保留", () => {
    const p = page([
      ["一", "right", "第一行"],
      ["一", "right", "第二行"],
    ]);
    expect(dedupePage(p).questions).toHaveLength(2);
  });

  it("题号或题干为空的条目丢掉", () => {
    const p = page([
      ["", "right"],
      ["二.1", "none", "   "],
      ["二.2", "none"],
    ]);
    expect(dedupePage(p).questions.map((q) => q.originalNo)).toEqual(["二.2"]);
  });
});

describe("标记投票", () => {
  it("一致时采用该标记", () => {
    expect(voteMarks(["wrong", "wrong"]).mark).toBe("wrong");
  });

  it("三票两票相同取多数", () => {
    expect(voteMarks(["wrong", "right", "wrong"]).mark).toBe("wrong");
  });

  it("两票不同且没第三轮时取 none", () => {
    expect(voteMarks(["wrong", "right"]).mark).toBe("none");
  });

  it("三票各不同时取 none", () => {
    expect(voteMarks(["wrong", "right", "none"]).mark).toBe("none");
  });

  it("保留原始票供排查", () => {
    expect(voteMarks(["wrong", "right", "wrong"]).votes).toEqual(["wrong", "right", "wrong"]);
  });
});

describe("多轮合并", () => {
  it("正文取旁证最多的那轮，标记取多数", () => {
    const run1 = page([
      ["一（1）", "right"],
      ["一（2）", "wrong"],
    ]);
    const run2 = page([
      ["一（1）", "right"],
      ["一（2）", "right"],
      ["一（3）", "none"],
    ]);

    const merged = mergeRuns([run1, run2]);
    expect(merged.page.questions).toHaveLength(3);
    // 两轮互相旁证数相同，取独有更少、更短的那轮做底稿（run1）
    expect(merged.spineIndex).toBe(0);
    // 一（2）两轮不一致 → none（保守）
    expect(merged.page.questions.find((q) => q.originalNo === "一（2）")?.teacherMark).toBe("none");
    expect(merged.page.questions.find((q) => q.originalNo === "一（1）")?.teacherMark).toBe("right");
  });

  it("某轮漏抄的带标记题不被采信（精度优先，交给第三轮补）", () => {
    const run1 = page([
      ["一（1）", "right"],
      ["一（2）", "wrong"],
    ]);
    const run2 = page([["一（1）", "right"]]);
    const merged = mergeRuns([run1, run2]);
    // 一（2）只有一轮看到、带 wrong 标记：单票不可信，丢掉。
    // 2026-11-21 真机：不丢的话，模型编出来的题会被当成真错题塞进错题卷。
    expect(merged.page.questions.map((q) => q.originalNo)).toEqual(["一（1）"]);
  });

  it("空输入直接报错", () => {
    expect(() => mergeRuns([])).toThrow();
  });
});

describe("红色批改痕迹投票", () => {
  it("两轮都看到圈注 → 保留 annotated", () => {
    expect(voteMarks(["annotated", "annotated"]).mark).toBe("annotated");
  });

  it("一轮打叉一轮圈注 → 取叉（叉更明确）", () => {
    expect(voteMarks(["wrong", "annotated"]).mark).toBe("wrong");
  });

  it("勾 vs 圈注 → 平票，判 none", () => {
    expect(voteMarks(["right", "annotated"]).mark).toBe("none");
  });

  it("语义复核按多轮过半：两轮都说错 → 判错", () => {
    const a = page([["一（1）", "none"]]);
    a.questions[0]!.teacherMark = "annotated";
    a.questions[0]!.annotationError = true;
    a.questions[0]!.markNote = "余数 8 米";
    const b = page([["一（1）", "none"]]);
    b.questions[0]!.teacherMark = "annotated";
    b.questions[0]!.annotationError = true;
    const merged = mergeRuns([a, b]);
    expect(merged.page.questions[0]?.teacherMark).toBe("annotated");
    expect(merged.page.questions[0]?.annotationError).toBe(true);
  });

  it("语义复核一真一假 → 不下结论（null）", () => {
    const a = page([["一（1）", "none"]]);
    a.questions[0]!.teacherMark = "annotated";
    a.questions[0]!.annotationError = true;
    const b = page([["一（1）", "none"]]);
    b.questions[0]!.teacherMark = "annotated";
    b.questions[0]!.annotationError = false;
    const merged = mergeRuns([a, b]);
    expect(merged.page.questions[0]?.annotationError).toBe(null);
  });
});

describe("一题多空合并", () => {
  const stem9a = "如右图所示，正方形ABCD由四个形状相同的直角三角形和一个小正方形拼成。已知直角三角形的两条直角边为6cm和8cm。则小正方形（阴影部分）的面积为____cm²";
  const stem9b = "如右图所示，正方形ABCD由四个形状相同的直角三角形和一个小正方形拼成。已知直角三角形的两条直角边为6cm和8cm。正方形ABCD的周长为____cm。";

  it("同题号、共享题干前缀的两条 → 合成一条，题干不重复", () => {
    const run = page([
      ["(9)", "right", stem9a],
      ["(9)", "wrong", stem9b],
    ]);
    const merged = mergeRuns([run]);
    expect(merged.page.questions).toHaveLength(1);
    const q = merged.page.questions[0];
    expect(q?.stem).toContain("面积为");
    expect(q?.stem).toContain("周长为");
    // 公共开头只出现一次
    expect(q?.stem.split("正方形ABCD由四个形状相同的直角三角形").length).toBe(2);
  });

  it("标记取最强：一个空打勾、一个空打叉 → 整题判错", () => {
    const run = page([
      ["(9)", "right", stem9a],
      ["(9)", "wrong", stem9b],
    ]);
    const merged = mergeRuns([run]);
    expect(merged.page.questions[0]?.teacherMark).toBe("wrong");
  });

  it("两个空都打勾 → 整题打勾，不会被凑成错", () => {
    const run = page([
      ["(9)", "right", stem9a],
      ["(9)", "right", stem9b],
    ]);
    const merged = mergeRuns([run]);
    expect(merged.page.questions).toHaveLength(1);
    expect(merged.page.questions[0]?.teacherMark).toBe("right");
  });

  it("同号但题干不共享前缀 → 不合并", () => {
    const run = page([
      ["(9)", "right", "求下列组合图形的面积。（单位：cm）"],
      ["(9)", "wrong", "求下面图形的面积。（单位：dm）"],
    ]);
    const merged = mergeRuns([run]);
    expect(merged.page.questions).toHaveLength(2);
  });
});

describe("去重合并", () => {
  const q = (no: string, mark: "right" | "wrong" | "none", stem: string) =>
    page([[no, mark, stem]]).questions[0] as ResolvedQuestion;

  it("重复抄法不会把已收敛的「错」翻成「没批」", () => {
    const questions = [
      q("一（1）", "wrong", "求组合图形的面积。（单位：cm）"),
      q("第3天一（1）", "none", "二、求组合图形的面积。（单位：cm）"),
    ];
    const { questions: out } = dedupeResolved(questions, [
      { mark: "wrong", votes: ["wrong", "none"] },
      { mark: "none", votes: ["none"] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.teacherMark).toBe("wrong");
  });

  it("已收敛的是 none 时，采纳重复项的标记", () => {
    const questions = [
      q("一（1）", "none", "求组合图形的面积。（单位：cm）"),
      q("第3天一（1）", "wrong", "二、求组合图形的面积。（单位：cm）"),
    ];
    const { questions: out } = dedupeResolved(questions, [
      { mark: "none", votes: ["none"] },
      { mark: "wrong", votes: ["wrong"] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.teacherMark).toBe("wrong");
  });

  it("同一题的重复项里出现两种不同标记 → 判 none，不猜", () => {
    const questions = [
      q("一（1）", "wrong", "求组合图形的面积。（单位：cm）"),
      q("第3天一（1）", "right", "二、求组合图形的面积。（单位：cm）"),
      q("第4天一（1）", "wrong", "三、求组合图形的面积。（单位：cm）"),
    ];
    const { questions: out } = dedupeResolved(questions, [
      { mark: "wrong", votes: ["wrong"] },
      { mark: "right", votes: ["right"] },
      { mark: "wrong", votes: ["wrong"] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.teacherMark).toBe("none");
  });

  it("合并后的票是干净单票，不会制造假分歧", () => {
    const questions = [
      q("一（1）", "none", "求组合图形的面积。（单位：cm）"),
      q("第3天一（1）", "wrong", "二、求组合图形的面积。（单位：cm）"),
    ];
    const { votes } = dedupeResolved(questions, [
      { mark: "none", votes: ["none"] },
      { mark: "wrong", votes: ["wrong"] },
    ]);
    expect(votes).toHaveLength(1);
    expect(new Set(votes[0]?.votes).size).toBe(1);
  });

  it("两份重复抄法都标了圈注 → 合并后仍是 annotated，不被拍平成没批", () => {
    const q1 = q("一（1）", "none", "求组合图形的面积。（单位：cm）") as ResolvedQuestion;
    q1.teacherMark = "annotated";
    q1.annotationError = true;
    const q2 = q("第3天一（1）", "none", "二、求组合图形的面积。（单位：cm）") as ResolvedQuestion;
    q2.teacherMark = "annotated";
    q2.annotationError = true;

    const { questions: out, votes } = dedupeResolved(
      [q1, q2],
      [
        { mark: "annotated", votes: ["annotated"] },
        { mark: "annotated", votes: ["annotated"] },
      ],
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.teacherMark).toBe("annotated");
    expect(out[0]?.annotationError).toBe(true);
    expect(votes).toHaveLength(1);
  });

  it("题号不兼容的同题干不合并", () => {
    const questions = [
      q("一（1）", "wrong", "求组合图形的面积。（单位：cm）"),
      q("一（2）", "none", "求组合图形的面积。（单位：cm）"),
    ];
    const { questions: out } = dedupeResolved(questions, [
      { mark: "wrong", votes: ["wrong"] },
      { mark: "none", votes: ["none"] },
    ]);
    expect(out).toHaveLength(2);
  });
});

describe("分歧检测", () => {
  it("标记不同就算有分歧", () => {
    expect(hasDisagreement([page([["一", "wrong"]]), page([["一", "right"]])])).toBe(true);
  });

  it("标记相同就是没分歧", () => {
    expect(hasDisagreement([page([["一", "wrong"]]), page([["一", "wrong"]])])).toBe(false);
  });
});

describe("带投票的转写", () => {
  it("两轮一致只跑两次", async () => {
    let calls = 0;
    const result = await transcribeWithConsensus(async () => {
      calls += 1;
      return page([["一（2）", "wrong"]]);
    });
    expect(calls).toBe(2);
    expect(result.runs).toBe(2);
    expect(result.page.questions[0]?.teacherMark).toBe("wrong");
  });

  it("有分歧时补第三轮", async () => {
    const scripted = [page([["一（2）", "wrong"]]), page([["一（2）", "right"]]), page([["一（2）", "wrong"]])];
    let calls = 0;
    const result = await transcribeWithConsensus(async () => scripted[calls++] as RawPage);
    expect(calls).toBe(3);
    expect(result.page.questions[0]?.teacherMark).toBe("wrong");
  });

  it("前两轮并行，最大并发不超过 2，进度按轮次顺序回调", async () => {
    let active = 0, max = 0;
    let call = 0;
    const events: number[] = [];
    const result = await transcribeWithConsensus(
      async () => {
        const index = call;
        call += 1;
        active += 1;
        max = Math.max(max, active);
        // 第一轮更慢：回调仍必须是 1、2，而不是按返回先后
        await delay(index === 0 ? 25 : 5);
        active -= 1;
        return page([["一（2）", "wrong"]]);
      },
      { onRun: (index) => events.push(index) },
    );
    expect(max).toBe(2);
    expect(events).toEqual([1, 2]);
    expect(result.runs).toBe(2);
  });

  it("有分歧时补第三轮，回调 1、2、3，最大并发仍为 2", async () => {
    const scripted = [page([["一（2）", "wrong"]]), page([["一（2）", "right"]]), page([["一（2）", "wrong"]])];
    const events: number[] = [];
    let active = 0, max = 0;
    let call = 0;
    const result = await transcribeWithConsensus(
      async () => {
        const index = call;
        call += 1;
        active += 1;
        max = Math.max(max, active);
        await delay(5);
        active -= 1;
        return scripted[index] as RawPage;
      },
      { onRun: (index) => events.push(index) },
    );
    expect(result.runs).toBe(3);
    expect(max).toBe(2);
    expect(events).toEqual([1, 2, 3]);
  });
});

describe("模型回包容错", () => {
  it("字段回 null 时按保守默认值解析，而不是整卷失败", async () => {
    const { RawPage } = await import("../src/vlm/parse.js");
    const parsed = RawPage.parse({
      questions: [
        { originalNo: null, kind: "fill", stem: null, figures: null, teacherMark: null, subjective: null },
        { originalNo: "二.1", kind: "unitFill", stem: "顾村公园的占地面积约为 4（　）。", teacherMark: "wrong" },
      ],
    });

    // 缺失的标记记成 unread（没读到），不是 none（读到了没有标记）
    expect(parsed.questions[0]).toMatchObject({ originalNo: "", stem: "", teacherMark: "unread", figures: [] });
    // 空编号的条目在去重时被丢掉
    expect(dedupePage(parsed).questions.map((q) => q.originalNo)).toEqual(["二.1"]);
  });
});

describe("题干有出入时的对齐", () => {
  const runA = page([
    ["一（1）", "right", "求下列组合图形的面积。（单位：cm）"],
    ["一（2）", "wrong", "求下列组合图形的面积。（单位：cm）"],
    ["一（3）", "right", "求下列组合图形的面积。（单位：cm）"],
    ["一（4）", "right", "求下面图形的面积。（单位：dm）"],
  ]);
  const runB = page([
    ["一（1）", "right", "求下列组合图形的面积(单位:cm)"],
    ["一（2）", "wrong", "求下列组合图形的面积（单位：cm）。"],
    ["一（3）", "right", "求下列组合图形的面积。（单位：cm）"],
    ["一（4）", "wrong", "求下面图形的面积（单位：dm）"],
  ]);
  const runC = page([
    ["一（1）", "right", "求组合图形面积（单位：cm）"],
    ["一（2）", "wrong", "求组合图形面积（单位：cm）"],
    ["一（3）", "right", "求组合图形面积（单位：cm）"],
    ["一（4）", "right", "求组合图形面积（单位：dm）"],
  ]);

  it("三轮都是 4 题，合并后仍是 4 题（不会因为题干出入翻倍）", () => {
    const merged = mergeRuns([runA, runB, runC]);
    expect(merged.page.questions).toHaveLength(4);
  });

  it("一（4）两票 right 一票 wrong，多数决为 right", () => {
    const merged = mergeRuns([runA, runB, runC]);
    expect(merged.page.questions.find((q) => q.originalNo === "一（4）")?.teacherMark).toBe("right");
  });

  it("题干出入也能识别出真正的分歧", () => {
    expect(hasDisagreement([runA, runB, runC])).toBe(true);
    const calm = [runA, runA, runA];
    expect(hasDisagreement(calm)).toBe(false);
  });
});

describe("同号多题（填空行）", () => {
  const make = (marks: Array<"right" | "wrong">) => ({
    questions: marks.map((teacherMark, i) => ({
      originalNo: "一",
      section: "",
      kind: "unitFill" as const,
      stem: `第 ${i + 1} 行填空`,
      figures: [],
      markBox: null,
      teacherMark,
      studentAnswer: null,
      annotationError: null,
      markNote: "",
      subjective: false,
    })),
  });

  it("6 条同号不同题干不会被并成一条", () => {
    const merged = mergeRuns([make(["right", "wrong", "right", "right", "right", "right"])]);
    expect(merged.page.questions).toHaveLength(6);
  });

  it("两轮同号多题按顺序配对投票", () => {
    const merged = mergeRuns([
      make(["right", "wrong", "right"]),
      make(["right", "wrong", "right"]),
    ]);
    expect(merged.page.questions).toHaveLength(3);
    expect(merged.page.questions.map((q) => q.teacherMark)).toEqual(["right", "wrong", "right"]);
  });
});

describe("两轮编号写法不同", () => {
  const runA = page([
    ["一（1）", "right", "求下列组合图形的面积。（单位：cm）"],
    ["一（2）", "wrong", "求下列组合图形的面积。（单位：cm）"],
    ["一（3）", "right", "求下列组合图形的面积。（单位：cm）"],
    ["一（4）", "right", "求下面图形的面积。（单位：dm）"],
  ]);
  const runB = page([
    ["1", "right", "求组合图形面积(单位:cm)"],
    ["2", "wrong", "求组合图形面积（单位：cm）"],
    ["3", "right", "求组合图形面积（单位:cm)"],
    ["4", "right", "求下面图形面积（单位：dm）"],
  ]);

  it("按位置对齐，不会因为编号写法不同翻倍", () => {
    const merged = mergeRuns([runA, runB]);
    expect(merged.page.questions).toHaveLength(4);
  });

  it("标记取两轮投票，正文用底稿", () => {
    const merged = mergeRuns([runA, runB]);
    expect(merged.page.questions.map((q) => q.teacherMark)).toEqual(["right", "wrong", "right", "right"]);
    expect(merged.page.questions[0]?.originalNo).toBe("一（1）");
  });
});

describe("评审指出的两个边界场景", () => {
  const full = page([
    ["一（1）", "right", "求下列组合图形的面积。（单位：cm）"],
    ["一（2）", "wrong", "求下列组合图形的面积。（单位：cm）"],
    ["一（3）", "right", "求下列组合图形的面积。（单位：cm）"],
    ["一（4）", "right", "求下面图形的面积。（单位：dm）"],
  ]);

  it("题数不同 + 编号写法不同，不会把整页当新题追加", () => {
    // 另一轮漏掉一道，而且编号写成 1/2/3
    const short = page([
      ["1", "right", "求组合图形面积(单位:cm)"],
      ["2", "wrong", "求组合图形面积（单位：cm）"],
      ["3", "right", "求组合图形面积（单位：cm）"],
    ]);

    const merged = mergeRuns([full, short]);
    expect(merged.page.questions).toHaveLength(4);
    expect(merged.page.questions.map((q) => q.teacherMark)).toEqual(["right", "wrong", "right", "right"]);
  });

  it("等题数但中间漏一题、末尾拆一条，不会整体错位投票", () => {
    const shifted = page([
      ["一（1）", "right", "求下列组合图形的面积。（单位：cm）"],
      ["一（3）", "right", "求下列组合图形的面积。（单位：cm）"],
      ["一（4）", "right", "求下面图形的面积。（单位：dm）"],
      ["一（4）补", "right", "另起一行再问一次面积（单位：dm）"],
    ]);

    const merged = mergeRuns([full, shifted]);
    // 一（2）只有底稿这一票，标记不被别的题污染
    expect(merged.page.questions[1]?.originalNo).toBe("一（2）");
    expect(merged.page.questions[1]?.teacherMark).toBe("wrong");
    // 多出来的那条不会丢
    expect(merged.page.questions.length).toBeGreaterThanOrEqual(4);
  });

  it("题干几乎一样但编号读错时，按同一题合并（不丢题也不翻倍）", () => {
    const merged = mergeRuns([
      page([["一（2）", "wrong", "求下列组合图形的面积。（单位：cm）"]]),
      page([["一（1）", "wrong", "求下列组合图形的面积（单位：cm）"]]),
    ]);
    expect(merged.page.questions).toHaveLength(1);
    expect(merged.page.questions[0]?.teacherMark).toBe("wrong");
  });
});

describe("没读到 vs 没有标记", () => {
  it("unread 是弃权票，不参与多数决的分母", () => {
    expect(voteMarks(["right", "unread"]).mark).toBe("right");
    expect(voteMarks(["wrong", "unread"]).mark).toBe("wrong");
  });

  it("两票都 unread 时判 none（保守），不会被凑成多数", () => {
    expect(voteMarks(["unread", "unread"]).mark).toBe("none");
  });

  it("三票里一票 unread、两票冲突时仍然按有效票判平", () => {
    expect(voteMarks(["wrong", "right", "unread"]).mark).toBe("none");
  });

  it("原始票里保留 unread，便于排查", () => {
    expect(voteMarks(["right", "unread"]).votes).toEqual(["right", "unread"]);
  });
});

describe("去重键用完整题干", () => {
  it("前 24 字相同但后面不同的题干不会被并成一条", () => {
    const long = "在括号内填入合适的数，并说说你的理由，这道题有三个空需要填写";
    const merged = mergeRuns([
      page([
        ["一", "right", `${long}甲`],
        ["一", "right", `${long}乙`],
      ]),
    ]);
    expect(merged.page.questions).toHaveLength(2);
  });
});
