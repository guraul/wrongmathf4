import { describe, expect, it } from "vitest";

import { buildQuestions } from "../src/judge/pipeline.js";
import type { RawPage } from "../src/vlm/parse.js";
import { englishProfile, mathProfile } from "../src/subject/index.js";

function raw(overrides: Partial<RawPage["questions"][number]> = {}): RawPage["questions"][number] {
  return {
    originalNo: "1",
    kind: "choice",
    stem: "1. She ____ to school every day. A. go B. goes",
    figures: [],
    teacherMark: "none",
    markBox: null,
    studentAnswer: "B",
    annotationError: null,
    markNote: "",
    subjective: false,
    ...overrides,
  };
}

describe("英语 v1：可重做题筛选", () => {
  const exclude = (q: RawPage["questions"][number]) => englishProfile.excludeReason?.(q) ?? null;

  it("听力大题整段排除", () => {
    expect(exclude(raw({ section: "Part 1 Listening" }))).toBe("听力题需要音频，无法重做");
    expect(exclude(raw({ stem: "Listen and choose. 1. A.doctor B.daughter" }))).toBe(
      "听力题需要音频，无法重做",
    );
  });

  it("作文/翻译与主观题排除，理由与判分文案一致", () => {
    expect(exclude(raw({ section: "IV Writing", stem: "Write about your friend." }))).toBe(
      "作文/翻译暂不支持自动批改，需人工判断",
    );
    expect(exclude(raw({ subjective: true }))).toBe("作文/翻译暂不支持自动批改，需人工判断");
    expect(englishProfile.subjectiveReason).toBe("作文/翻译暂不支持自动批改，需人工判断");
  });

  it("只有图片、没有题干的题排除", () => {
    expect(exclude(raw({ stem: "（图片）" }))).toBe("题干只有图片，无法重做");
    expect(exclude(raw({ stem: "  ( )  " }))).toBe("题干只有图片，无法重做");
  });

  it("普通选择题与阅读题保留", () => {
    expect(exclude(raw())).toBeNull();
    expect(
      exclude(
        raw({
          section: "III. Read and finish the tasks",
          stem: "Tom is 11. He likes football. Q: How old is Tom?",
        }),
      ),
    ).toBeNull();
  });

  it("数学不设排除规则（模型能算出图形，听力/写作这类问题不存在）", () => {
    expect(mathProfile.excludeReason).toBeUndefined();
    expect(mathProfile.solverFallback).toBe(true);
    // 英语也开求解兜底：老师红圈记漏时靠求解兜住；自由作答由仲裁复核
    expect(englishProfile.solverFallback).toBe(true);
    expect(englishProfile.verifySolverWrong).toBe(true);
    expect(mathProfile.verifySolverWrong).toBeUndefined();
  });
});

describe("英语 v1：判错只认红笔", () => {
  // 页面上必须另有「老师确实批到」的题，漏批兜底才会开闸（claimedMarks > 0）
  const judge = (solverFallback: boolean, teacherMark: "none" | "wrong") => {
    const page: RawPage = {
      questions: [
        raw({ originalNo: "0", teacherMark: "right", studentAnswer: "A" }),
        raw({ originalNo: "1", teacherMark, studentAnswer: "go" }),
      ],
    };
    const { questions } = buildQuestions({
      page,
      solver: new Map([
        ["0", "A"],
        ["1", "went"],
      ]),
      foundClusters: 5,
      redVerifiedMarks: 5,
      mode: "graded",
      compare: englishProfile.compareAnswers,
      solverFallback,
    });
    return questions[1];
  };

  it("老师没批 + 求解不一致：英语判 unknown（不靠求解兜底）", () => {
    expect(judge(false, "none")?.verdict).toBe("unknown");
  });

  it("同一道题数学仍可用求解兜底判错（行为不变）", () => {
    expect(judge(true, "none")?.verdict).toBe("wrong");
  });

  it("老师打了叉，英语照样判错（红笔是硬证据）", () => {
    expect(judge(false, "wrong")?.verdict).toBe("wrong");
  });
});

describe("英语 v1：排除规则的口径边界", () => {
  const exclude = (q: RawPage["questions"][number]) => englishProfile.excludeReason?.(q) ?? null;

  it("阅读题干里出现 listening 不算听力题", () => {
    expect(exclude(raw({ stem: "My sister likes listening to music after school." }))).toBeNull();
  });

  it("以 Listen 开头的指令式题干仍算听力", () => {
    expect(exclude(raw({ stem: "Listen and judge. 1. Tom practised running." }))).not.toBeNull();
  });
});
