import type { Question } from "../schema.js";

/**
 * 英语卷排版用的文本整理与结构拆分。
 *
 * 英语题和数学题长得不一样：数学题干短、答案是一行算式；英语阅读题把
 * 任务说明 + 阅读材料 + 小问全塞在一个 stem 里，直接整段输出会挤成一大块。
 * 这里把三者拆开，渲染层分别排版。
 */

/**
 * 英文标点整理：
 * - 句末标点后补空格（转写常丢空格：`Excellent!The` → `Excellent! The`）
 * - 标点前不留空格（`medicine .` → `medicine.`）
 * - `)(`、`)_` 之间补空格
 */
export function prettifyEnglishText(text: string): string {
  return text
    .replace(/[ \t]+([,.!?;:])/g, "$1")
    .replace(/([.!?])(?=[A-Za-z])/g, "$1 ")
    .replace(/\)(?=[A-Za-z_])/g, ") ")
    .replace(/(?<=[A-Za-z0-9])[:：](?=[A-Za-z])/g, (match) => (match === "：" ? "： " : ": "))
    .replace(/,([A-Za-z])/g, ", $1")
    .replace(/([A-Za-z])\s*\(\s*([a-z]+\s*\))/g, "$1 ($2")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export interface SplitStem {
  /** 任务说明（如「任务二：根据短文内容，回答下列问题」） */
  instruction: string | null;
  /** 阅读材料正文（已按段落整理） */
  passage: string | null;
  /** 小问本身 */
  question: string;
}

/** 材料里每段 Patient/人物描述另起一行，`·` 项目符也另起一行 */
function formatPassage(body: string): string {
  return body
    .replace(/\s*·\s*/g, "\n")
    .replace(/\s*(?=(Patient|Tips)\s*\d*\s*[:：])/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * 把「任务说明 + 阅读材料 + 小问」拆开。
 *
 * 判定条件：整体够长（> 160 字）、材料部分够长、小问在末尾（末 160 字内）
 * 且小问形如 `2.What should ...` / `3.____ always help ...`。
 * 拆不出来就原样返回（短题、普通填空不受影响）。
 */
export function splitPassage(stem: string): SplitStem {
  const text = prettifyEnglishText(stem);
  const fallback: SplitStem = { instruction: null, passage: null, question: text };
  if (text.length < 160) return fallback;

  // 末尾的小问编号：`2.What`、`3.____`、`4.（ ）...`（编号后接字母/下划线/括号）
  const tail = text.slice(Math.max(0, text.length - 160));
  const pattern = /(?:^|\s)(\d{1,2})[.、]\s*(?=[A-Za-z_(（])/g;
  let lastIndex = -1;
  for (const match of tail.matchAll(pattern)) {
    lastIndex = match.index ?? -1;
  }
  if (lastIndex < 0) return fallback;
  const cut = Math.max(0, text.length - 160) + lastIndex;
  const head = text.slice(0, cut).trim();
  const question = text.slice(cut).replace(/^\s*\d{1,2}[.、]\s*/, "").trim();
  if (head.length < 80 || question === "") return fallback;

  // 任务说明：首行以「任务X：」开头
  const instructionMatch = /^(任务[一二三四五六七八九十]?[之]?[一二三四五六七八九十]?[:：][^\n]*)\n?(.*)$/s.exec(head);
  const instructionRaw = instructionMatch?.[1];
  const instruction = instructionRaw === undefined ? null : instructionRaw.trim();
  const body = instructionMatch === null ? head : (instructionMatch[2] ?? "").trim();
  const passage = body === "" ? null : formatPassage(body);
  return { instruction, passage, question };
}

/**
 * 英语题答题行数：改写/提问类 2 行，阅读简答 3 行，填空 1 行，选择题不留。
 */
/**
 * 改写类题目的题干末尾常带一条残留的横线（学生原答案位置），
 * 下面已经给了答题横线，再留一条空线会显得重复。
 */
export function trimTrailingBlank(text: string): string {
  return text.replace(/[\s_＿]{2,}$/, "").trim();
}

/**
 * 英语题答题行数：改写/提问类 2 行，阅读简答 3 行，填空 1 行，选择题不留。
 */
export function englishAnswerLines(question: Question, split: SplitStem): number {
  if (question.kind === "choice") return 0;
  if (split.passage !== null) return 3;
  if (/改为|对画线|改写|一般疑问|否定句|提问/.test(split.question)) return 2;
  return 1;
}
