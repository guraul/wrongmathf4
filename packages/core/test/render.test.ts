import { describe, expect, it } from "vitest";

import { escapeHtml, renderWorksheet } from "../src/render/html.js";
import { Question } from "../src/schema.js";

const wrongQuestion = Question.parse({
  id: "q1",
  originalNo: "一（2）",
  sequence: 1,
  kind: "geometry",
  stem: "求下列组合图形的面积。（单位：cm）",
  figures: [
    {
      type: "composite",
      layout: "stack",
      parts: [{ shape: "triangle", base: "4.2", height: "2" }],
    },
  ],
  teacherMark: "wrong",
  solverAnswer: "13.32 cm²",
  verdict: "wrong",
  confidence: 1,
  evidence: { reason: "老师标记 ✗" },
});

const rightQuestion = Question.parse({
  ...wrongQuestion,
  id: "q2",
  originalNo: "二.1",
  sequence: 2,
  kind: "unitFill",
  stem: "顾村公园的占地面积约为 4（　）。",
  figures: [],
  teacherMark: "right",
  studentAnswer: null,
  verdict: "right",
  confidence: 1,
});

describe("复刻卷渲染", () => {
  const html = renderWorksheet([wrongQuestion, rightQuestion], { subtitle: "2026-11-18" });

  it("输出完整 HTML 文档", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<meta charset=\"utf-8\">");
    expect(html.trimEnd().endsWith("</html>")).toBe(true);
  });

  it("按顺序重新编号，不印原卷题号", () => {
    expect(html).toContain('<span class="no">1.</span>');
    expect(html).toContain('<span class="no">2.</span>');
    expect(html).not.toContain("一（2）");
  });

  it("不泄露任何判定痕迹", () => {
    expect(html).not.toContain("wrong");
    expect(html).not.toContain("7.92");
    expect(html).not.toContain("confidence");
    expect(html).not.toContain("teacherMark");
    expect(html).not.toContain("verdict");
  });

  it("题干文本保留，图形渲染成 SVG", () => {
    expect(html).toContain("求下列组合图形的面积");
    expect(html).toContain('class="figure figure-composite"');
    expect(html).not.toContain("图形待生成");
  });

  it("题数写进副标题区", () => {
    expect(html).toContain("共 2 题 · 2026-11-18");
  });

  it("同一输入两次渲染字节相同", () => {
    expect(renderWorksheet([wrongQuestion, rightQuestion], { subtitle: "2026-11-18" })).toBe(html);
  });

  it("空题目列表直接报错", () => {
    expect(() => renderWorksheet([])).toThrow();
  });

  it("可以注入自定义图形渲染器", () => {
    const custom = renderWorksheet([wrongQuestion], { figureRenderer: () => "<svg data-x></svg>" });
    expect(custom).toContain("<svg data-x></svg>");
    expect(custom).not.toContain('class="figure figure-composite"');
  });
});

describe("转义", () => {
  it("题干里的标签被转义", () => {
    const evil = Question.parse({ ...wrongQuestion, stem: '面积 <script>alert(1)</script> & "引号"' });
    const html = renderWorksheet([evil]);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&amp;");
  });

  it("escapeHtml 覆盖五个字符", () => {
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
  });
});

describe("打印与答案页", () => {
  const q = (i: number, solverAnswer: string, studentAnswer: string): Question =>
    Question.parse({
      id: `q${i}`,
      originalNo: `(${i})`,
      sequence: i,
      kind: "fill",
      stem: `${i}. 求答案`,
      teacherMark: "wrong",
      studentAnswer,
      solverAnswer,
      verdict: "wrong",
      confidence: 1,
      evidence: {},
    });

  it("打印样式留 14mm 安全边（@page 归零，避免切字）", () => {
    const html = renderWorksheet([q(1, "4", "10")]);
    expect(html).toContain("@page { size: A4; margin: 0; }");
    expect(html).toContain("@media print { body { padding: 14mm; }");
  });

  it("家长版在卷末追加答案页：题号 / 正确答案 / 学生答案", () => {
    const html = renderWorksheet([q(1, "4", "10"), q(2, "40", "10")], { answers: true });
    expect(html).toContain('class="answers"');
    expect(html).toContain("<th>题号</th><th>正确答案</th><th>学生答案</th>");
    expect(html).toContain("<td>(1)</td><td>4</td><td>10</td>");
    expect(html).toContain("<td>(2)</td><td>40</td><td>10</td>");
  });

  it("学生版默认不带答案页", () => {
    const html = renderWorksheet([q(1, "4", "10")]);
    expect(html).not.toContain('class="answers"');
  });
});

describe("填空线渲染", () => {
  it("连续下划线换成 CSS 填空线，不再依赖字体", () => {
    const q = Question.parse({
      id: "q1",
      originalNo: "(1)",
      sequence: 1,
      kind: "fill",
      stem: "面积是＿＿＿cm²，周长是____cm。",
      teacherMark: "wrong",
      studentAnswer: null,
      solverAnswer: "4",
      verdict: "wrong",
      confidence: 1,
      evidence: {},
    });
    const html = renderWorksheet([q]);
    expect(html).not.toContain("＿＿＿");
    expect(html).not.toContain("____");
    // 两处空：全角 3 个 → 1.8em，半角 4 个 → 2.4em
    expect(html).toContain('class="blank" style="width:1.8em"');
    expect(html).toContain('class="blank" style="width:2.4em"');
  });
});
