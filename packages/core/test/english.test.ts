import { describe, expect, it } from "vitest";

import { compareEnglishAnswers, normalizeEnglishAnswer } from "../src/judge/english.js";
import { getSubjectProfile } from "../src/subject/index.js";

describe("英语答案归一化", () => {
  it("大小写、句末标点、多余空格不算错", () => {
    expect(normalizeEnglishAnswer("  An Apple.  ")).toBe("an apple");
    expect(normalizeEnglishAnswer("YES!")).toBe("yes");
    expect(normalizeEnglishAnswer("hello   world")).toBe("hello world");
  });

  it("全角字母与弯引号按半角处理", () => {
    expect(normalizeEnglishAnswer("Ｈｅｌｌｏ")).toBe("hello");
    expect(normalizeEnglishAnswer("it’s")).toBe(normalizeEnglishAnswer("it's"));
    expect(normalizeEnglishAnswer("“hi”")).toBe('"hi"');
  });

  it("拼写不同不能判对（不做同义改写、不做词干还原）", () => {
    expect(compareEnglishAnswers("go", "went")).toBe("differ");
    expect(compareEnglishAnswers("apple", "apples")).toBe("differ");
    expect(compareEnglishAnswers("helo", "hello")).toBe("differ");
  });

  it("多空按；逐空比", () => {
    expect(compareEnglishAnswers("is; are", "is；are")).toBe("equal");
    expect(compareEnglishAnswers("is; are", "are; is")).toBe("differ");
    expect(compareEnglishAnswers("is; are", "is")).toBe("differ");
  });

  it("只剩标点时归一为空串，判 unknown 而不是相等", () => {
    expect(compareEnglishAnswers("。", "。")).toBe("unknown");
    expect(compareEnglishAnswers("  ", "yes")).toBe("unknown");
  });

  it("学生没写或求解答缺失 → unknown", () => {
    expect(compareEnglishAnswers(null, "yes")).toBe("unknown");
    expect(compareEnglishAnswers("yes", null)).toBe("unknown");
  });
});

describe("英语学科配置", () => {
  const profile = getSubjectProfile("english");

  it("提示词是英语口径，不出现几何/数学规则", () => {
    expect(profile.transcribe.system).toContain("英语");
    expect(profile.transcribe.system).not.toContain("composite");
    expect(profile.transcribe.user).toContain("figures 一律给 []");
    expect(profile.explain.system).toContain("英语老师");
    expect(profile.explain.system).toContain("不要出现数学公式");
  });

  it("不做动画、不开几何图，主观题有专门文案", () => {
    expect(profile.animation).toBe(false);
    expect(profile.figures).toBe(false);
    expect(profile.subjectiveReason).toBe("作文/翻译暂不支持自动批改，需人工判断");
  });

  it("未批改卷转写明确禁止编造勾叉", () => {
    expect(profile.transcribe.userUngraded).toContain("不要编造");
    expect(profile.transcribe.userUngraded).toContain("none");
  });
});
