import { describe, expect, it } from "vitest";

import { EXPLAIN_SYSTEM } from "../src/explain/prompt.js";
import { compareAnswers } from "../src/judge/answer.js";
import { getSubjectProfile, hasSubjectProfile, isSubjectId, mathProfile } from "../src/subject/index.js";
import { solveSystem, TRANSCRIBE_SYSTEM, TRANSCRIBE_USER, TRANSCRIBE_USER_UNGRADED } from "../src/vlm/prompt.js";

describe("学科配置（数学）", () => {
  it("缺省取数学，提示词与重构前完全一致", () => {
    const profile = getSubjectProfile(undefined);
    expect(profile.id).toBe("math");
    expect(profile.transcribe.system).toBe(TRANSCRIBE_SYSTEM);
    expect(profile.transcribe.user).toBe(TRANSCRIBE_USER);
    expect(profile.transcribe.userUngraded).toBe(TRANSCRIBE_USER_UNGRADED);
    expect(profile.explain.system).toBe(EXPLAIN_SYSTEM);
    expect(profile.solve.system()).toBe(solveSystem());
  });

  it("判分直接复用现有数学规则（单位、量词、精度）", () => {
    expect(mathProfile.compareAnswers("40", "40 个")).toBe("equal");
    expect(mathProfile.compareAnswers("14", "14.075 厘米")).toBe("equal");
    expect(mathProfile.compareAnswers("3", "3.4")).toBe("differ");
    expect(mathProfile.compareAnswers(null, "3")).toBe("unknown");
    expect(compareAnswers("13.320", "13.32")).toBe("equal");
  });

  it("数学有动画与几何图能力", () => {
    expect(mathProfile.animation).toBe(true);
    expect(mathProfile.figures).toBe(true);
  });

  it("英文还没接入时显式报错，不静默按数学处理", () => {
    // english 是合法学科 id，但配置还没落地
    expect(isSubjectId("math")).toBe(true);
    expect(isSubjectId("english")).toBe(true);
    expect(isSubjectId("physics")).toBe(false);
    expect(hasSubjectProfile("english")).toBe(false);
    expect(() => getSubjectProfile("english")).toThrow(/还没有接入/);
  });
});
