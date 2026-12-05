import { describe, expect, it } from "vitest";

import { FIGURE_CSS } from "../src/render/figures.js";

describe("几何图窄屏不溢出", () => {
  it("svg 自带 figure 类时也有 max-width 约束", () => {
    // 渲染出来是 <svg class="figure figure-polygon">，不是 .figure 的后代
    expect(FIGURE_CSS).toContain("svg.figure");
    expect(FIGURE_CSS).toMatch(/svg\.figure[^{]*\{[^}]*max-width:\s*100%/);
  });
});
