import type { Figure, Question } from "../schema.js";
import { escapeHtml } from "./escape.js";
import { renderFigure } from "./figures.js";

export { escapeHtml } from "./escape.js";

/**
 * 复刻卷渲染：结构化题目 → 可直接打印的 HTML。
 *
 * 三条硬约束：
 * 1. 纯函数，不读盘、不看时间——同一输入必须渲染出同样的字节，才能做回归比对
 * 2. 复刻卷是给学生重做的，任何判定痕迹（红笔、置信度、学生原答案）都不能出现
 * 3. 题干来自模型转写，必须转义后再拼进 HTML
 */

export interface RenderOptions {
  /** 卷名，如「数学 错题」 */
  title?: string;
  /** 副标题，如日期 */
  subtitle?: string;
  /** 图形渲染器；默认走 renderFigure，测试里可替换 */
  figureRenderer?: (figure: Figure, index: number) => string;
  /** 每题下方留给答题的空白高度（px） */
  answerSpacePx?: number;
  /** 是否在卷末追加答案页（家长版） */
  answers?: boolean;
}

const DEFAULT_TITLE = "数学 错题";

/**
 * 把题干里的连续下划线（半角 `_` / 全角 `＿`）换成 CSS 画的填空线。
 *
 * 原来直接输出下划线字符，不同字体渲染宽度不一致，打印出来会断成「＿ ＿ ＿」。
 * 换成带下边框的 span 后宽度稳定、连续，和字体无关。
 */
function renderBlanks(stem: string): string {
  const escaped = escapeHtml(stem);
  return escaped.replace(/[_＿]{2,}/g, (run) => {
    const width = Math.min(12, Math.max(2, run.length)) * 0.6;
    return `<span class="blank" style="width:${width.toFixed(1)}em"></span>`;
  });
}

function renderQuestion(
  question: Question,
  index: number,
  opts: Required<Pick<RenderOptions, "answerSpacePx">> & RenderOptions,
): string {
  const figure = opts.figureRenderer ?? ((f: Figure) => renderFigure(f));
  const figures = question.figures
    .map((f, i) => figure(f, i))
    .join("\n      ");

  const figureBlock = figures === "" ? "" : `\n      <div class="figures">\n      ${figures}\n      </div>`;

  return `    <section class="question">
      <p class="stem"><span class="no">${index + 1}.</span>${renderBlanks(question.stem)}</p>${figureBlock}
      <div class="answer-space" style="height:${opts.answerSpacePx}px"></div>
    </section>`;
}

const STYLE = `
  /* 打印边距统一交给 body padding（14mm）：@page 归零后，浏览器直接打印和
     「渲成 A4 图再发给打印机」两条路的版心完全一致，不会再出现满宽排到打印机
     不可打印边上、把「形」字切一半的情况。 */
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px 28px; background: #fff; color: #111;
    font-family: "Songti SC", "SimSun", "Noto Serif CJK SC", serif;
    font-size: 15pt; line-height: 1.9;
  }
  header { margin-bottom: 18px; border-bottom: 1px solid #ddd; padding-bottom: 8px; }
  h1 { margin: 0; font-size: 17pt; font-weight: 600; letter-spacing: 1px; }
  .meta { margin: 4px 0 0; font-size: 10pt; color: #666; }
  .question { break-inside: avoid; page-break-inside: avoid; margin-bottom: 6px; }
  .stem { margin: 0 0 6px; text-align: justify; }
  .no { margin-right: 6px; }
  .blank { display: inline-block; border-bottom: 1px solid #111; margin: 0 2px; vertical-align: -0.15em; }
  .figures { margin: 6px 0 10px; text-align: center; }
  .answer-space { border-bottom: 1px dotted #e2e2e2; }
  .figure-table { border-collapse: collapse; margin: 6px auto; font-size: 11pt; }
  .figure-table th, .figure-table td { border: 1px solid #bbb; padding: 4px 10px; text-align: center; }
  .figure-table th { background: #f4f4f4; font-weight: 600; }
  .figure-table caption { caption-side: top; font-size: 11pt; padding-bottom: 4px; }
  .figure-image { max-width: 70%; }
  .figure-image-missing { border: 1px dashed #bbb; color: #888; padding: 10px 16px; display: inline-block; }
  @media print { body { padding: 14mm; } .answer-space { border-bottom: none; } }
  .answers { page-break-before: always; break-before: page; }
  .answers h2 { font-size: 15pt; margin: 0 0 10px; }
  .answers table { border-collapse: collapse; width: 100%; font-size: 11pt; }
  .answers th, .answers td { border: 1px solid #bbb; padding: 6px 8px; text-align: left; }
  .answers th { background: #f4f4f4; }
`;

export function renderWorksheet(questions: Question[], opts: RenderOptions = {}): string {
  if (questions.length === 0) throw new Error("没有可渲染的题目");

  const title = opts.title ?? DEFAULT_TITLE;
  const subtitle = opts.subtitle ?? "";
  const answerSpacePx = opts.answerSpacePx ?? 110;

  const meta = [`共 ${questions.length} 题`, subtitle].filter((s) => s !== "").join(" · ");

  // 调用方可以传未排序数组，编号以 sequence 为准
  const ordered = [...questions].sort((a, b) => a.sequence - b.sequence);

  const body = ordered
    .map((q, i) => renderQuestion(q, i, { ...opts, answerSpacePx }))
    .join("\n");

  const answersBlock =
    opts.answers === true
      ? `\n<section class="answers">\n<h2>答案</h2>\n<table>\n<thead><tr><th>题号</th><th>正确答案</th><th>学生答案</th></tr></thead>\n<tbody>\n${ordered
          .map(
            (q) =>
              `<tr><td>${escapeHtml(q.originalNo)}</td><td>${escapeHtml(q.solverAnswer ?? "—")}</td><td>${escapeHtml(q.studentAnswer ?? "—")}</td></tr>`,
          )
          .join("\n")}\n</tbody>\n</table>\n</section>`
      : "";

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <p class="meta">${escapeHtml(meta)}</p>
</header>
<main>
${body}
</main>
${answersBlock}
</body>
</html>
`;
}
