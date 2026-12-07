import { describe, expect, it } from "vitest";

import { renderWorksheet } from "../src/render/html.js";
import { englishAnswerLines, prettifyEnglishText, splitPassage } from "../src/render/english.js";
import type { Question } from "../src/schema.js";

function question(overrides: Partial<Question> = {}): Question {
  return {
    id: "q1",
    sequence: 1,
    originalNo: "1",
    kind: "fill",
    stem: "Jim, ____ (drink) more warm water.",
    figures: [],
    teacherMark: "annotated",
    studentAnswer: "drinks",
    solverAnswer: "drink",
    verdict: "wrong",
    confidence: 0.8,
    evidence: {},
    ...overrides,
  } as Question;
}

const READING_STEM =
  "任务二：根据短文内容，回答下列问题\nPatient 1:Li Ming (10 years old) ·He has a fever and a sore throat.He also has a cold. " +
  "·Tips:Stay at home to rest,drink warm water and take medicine. Patient 2:Grandma Zhang(65 years old) " +
  "·She often feels dizzy and has high blood pressure. ·Tips:Eat less salt,take a walk every day,and take medicine each morning.\n" +
  "2.What should Grandma Zhang eat less?";

describe("英文文本整理", () => {
  it("句末标点后补空格，标点前不留空格", () => {
    expect(prettifyEnglishText("Excellent!The students (take)photos now.")).toBe(
      "Excellent! The students (take) photos now.",
    );
    expect(prettifyEnglishText("take some medicine .")).toBe("take some medicine.");
  });

  it("阅读题拆成「任务说明 + 材料 + 小问」", () => {
    const split = splitPassage(READING_STEM);
    expect(split.instruction).toContain("任务二");
    expect(split.passage).toContain("Patient 1");
    expect(split.passage).toContain("Tips");
    expect(split.question).toBe("What should Grandma Zhang eat less?");
  });

  it("短题不拆", () => {
    const split = splitPassage("Jim, ____ (drink) more warm water.");
    expect(split.passage).toBeNull();
    expect(split.question).toContain("Jim");
  });

  it("答题行数按题型给：选择 0、改写 2、阅读 3、填空 1", () => {
    expect(englishAnswerLines(question({ kind: "choice" }), splitPassage("2. ____ A. is B. be C. to be"))).toBe(0);
    expect(englishAnswerLines(question({ stem: "You should take some medicine.(对画线部分提问)" }), splitPassage("You should take some medicine.(对画线部分提问)"))).toBe(2);
    expect(englishAnswerLines(question(), splitPassage(READING_STEM))).toBe(3);
    expect(englishAnswerLines(question(), splitPassage("Jim, ____ (drink) more warm water."))).toBe(1);
  });
});

describe("英语卷 HTML 渲染", () => {
  it("阅读材料单独成块，小问不再重复编号", () => {
    const html = renderWorksheet([question({ originalNo: "2", stem: READING_STEM })], {
      title: "英语 错题",
      subject: "english",
    });
    expect(html).toContain('class="passage"');
    expect(html).toContain("Patient 1");
    expect(html).toContain('class="instruction"');
    // 小问只出现一次，且没有开头重复的「2.」
    expect(html.match(/What should Grandma Zhang eat less\?/g)?.length).toBe(1);
  });

  it("改写题只留 2 行横线，选择题不留答题区", () => {
    const rewrite = renderWorksheet([question({ stem: "Shenzhen was shy and quiet.(改为否定句)" })], {
      subject: "english",
    });
    expect(rewrite).toContain('class="answer-space lined" style="height:60px"');

    const choice = renderWorksheet(
      [question({ kind: "choice", stem: "3. ____? A. What's the matter? B. I'm sorry." })],
      { subject: "english" },
    );
    expect(choice).not.toContain('class="answer-space');
  });

  it("英文 body 用 en 类，标点补空格生效", () => {
    const html = renderWorksheet([question({ stem: "Excellent!The students ____ (take)photos." })], {
      subject: "english",
    });
    expect(html).toContain('<body class="en">');
    expect(html).toContain("Excellent! The students");
  });

  it("数学卷保持原样（默认无 en 类、110px 空白）", () => {
    const html = renderWorksheet([question({ stem: "求下列组合图形的面积。" })], { title: "数学 错题" });
    expect(html).not.toContain('class="en"');
    expect(html).toContain("height:110px");
  });
});
