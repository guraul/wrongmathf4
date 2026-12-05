import { describe, expect, it } from "vitest";

import { sameSubjectSearch, subjectFromSearch, subjectSearchFor } from "../lib/subject.js";

describe("学科 URL 参数", () => {
  it("数学不带参数，英语带 subject=english", () => {
    expect(subjectSearchFor("math")).toBe("");
    expect(subjectSearchFor("english")).toBe("?subject=english");
  });

  it("解析：只有 english 算英语，其余按数学", () => {
    expect(subjectFromSearch("")).toBe("math");
    expect(subjectFromSearch("?subject=math")).toBe("math");
    expect(subjectFromSearch("?subject=english")).toBe("english");
    expect(subjectFromSearch("?subject=physics")).toBe("math");
  });

  it("等价判断：?subject=math 与不带参数视为同一学科，不触发 URL 改写", () => {
    expect(sameSubjectSearch("?subject=math", "")).toBe(true);
    expect(sameSubjectSearch("", "")).toBe(true);
    expect(sameSubjectSearch("?subject=english", "")).toBe(false);
    expect(sameSubjectSearch("", "?subject=english")).toBe(false);
  });
});
