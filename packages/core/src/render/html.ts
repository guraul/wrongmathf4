import type { Figure, Question } from "../schema.js";
import { englishAnswerLines, prettifyEnglishText, splitPassage, trimTrailingBlank } from "./english.js";
import { escapeHtml } from "./escape.js";
import { renderFigure } from "./figures.js";
import { mergeSubQuestions } from "./merge.js";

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
  /** 每题下方留给答题的空白高度（px）；英语按题型自动算行数，不看这个值 */
  answerSpacePx?: number;
  /** 学科：english 走英文排版（阅读材料分块、按题型给答题行），缺省数学 */
  subject?: string;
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

function renderEnglishQuestion(
  question: Question,
  index: number,
  opts: RenderOptions,
  figureBlock: string,
): string {
  const split = splitPassage(question.stem);
  const instruction =
    split.instruction === null
      ? ""
      : `\n      <div class="instruction">${escapeHtml(split.instruction)}</div>`;
  const passage =
    split.passage === null
      ? ""
      : `\n      <div class="passage">${escapeHtml(split.passage).replace(/\n/g, "<br>")}</div>`;
  const lines = englishAnswerLines(question, split);
  const questionText = lines >= 2 ? trimTrailingBlank(split.question) : split.question;
  const answer =
    lines === 0 ? "" : `\n      <div class="answer-space lined" style="height:${lines * 30}px"></div>`;
  return `    <section class="question">${instruction}${passage}
      <p class="stem"><span class="no">${index + 1}.</span>${renderBlanks(questionText)}</p>${figureBlock}${answer}
    </section>`;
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

  if (opts.subject === "english") return renderEnglishQuestion(question, index, opts, figureBlock);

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
  /* 浮动打印按钮：只在屏幕上看得到，纸上不出现 */
  .print-fab {
    position: fixed; top: 14px; right: 14px; z-index: 10;
    padding: 9px 18px; border-radius: 999px; border: 1px solid #1673c4;
    background: #1673c4; color: #fff; font-size: 14px; cursor: pointer;
    box-shadow: 0 4px 14px rgba(20, 40, 70, .18);
  }
  .print-fab:hover { background: #125c9e; }
  /* 英语卷：英文用衬线字体栈、左对齐（justify 会把英文拉出大空隙），
     阅读材料单独成块（浅底 + 左边线），答题区画等距横线 */
  body.en { font-family: Georgia, "Times New Roman", "Songti SC", "SimSun", serif; font-size: 12.5pt; line-height: 1.85; }
  body.en h1 { font-size: 15pt; }
  body.en .stem { text-align: left; }
  body.en .instruction { margin: 0 0 4px; font-weight: 600; font-size: .95em; }
  body.en .passage {
    margin: 0 0 8px; padding: 8px 12px; border-left: 3px solid #d9d9d9; background: #f7f7f7;
    font-size: .9em; line-height: 1.7; text-align: left; color: #222;
  }
  body.en .answer-space.lined {
    border-bottom: none;
    background-image: repeating-linear-gradient(to bottom, transparent 0, transparent 28px, #e2e2e2 28px, #e2e2e2 29px);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  @media print { body { padding: 14mm; } .answer-space { border-bottom: none; } .print-fab { display: none; } }
`;

export function renderWorksheet(input: Question[], opts: RenderOptions = {}): string {
  if (input.length === 0) throw new Error("没有可渲染的题目");
  // 带圈小问（①②）在卷面上是一道题，渲染前合成一条，别拆成两道
  const questions = mergeSubQuestions(input);

  const title = opts.title ?? DEFAULT_TITLE;
  const subtitle = opts.subtitle ?? "";
  const answerSpacePx = opts.answerSpacePx ?? 110;

  const meta = [`共 ${questions.length} 题`, subtitle].filter((s) => s !== "").join(" · ");

  // 调用方可以传未排序数组，编号以 sequence 为准
  const ordered = [...questions].sort((a, b) => a.sequence - b.sequence);

  const body = ordered
    .map((q, i) => renderQuestion(q, i, { ...opts, answerSpacePx }))
    .join("\n");

  const bodyClass = opts.subject === "english" ? ' class="en"' : "";

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body${bodyClass}>
<button type="button" class="print-fab" onclick="window.print()">保存为 PDF</button>
<script>
(function () {
  var params = new URLSearchParams(location.search);
  // 嵌在批次页的 sandbox iframe 里脚本跑不了，按钮点了也没反应——预览里直接藏掉
  if (params.get("embed") === "1") {
    var fab = document.querySelector(".print-fab");
    if (fab) fab.remove();
    return;
  }
  // 从「打印复刻卷」进来时自动调起打印（用户点击打开的新标签页，不会被拦）
  if (params.get("print") === "1") window.print();
})();
</script>
<header>
  <h1>${escapeHtml(title)}</h1>
  <p class="meta">${escapeHtml(meta)}</p>
</header>
<main>
${body}
</main>
</body>
</html>
`;
}
