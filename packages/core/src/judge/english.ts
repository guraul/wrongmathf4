import type { CompareResult } from "./answer.js";

/**
 * 英语答案归一化。
 *
 * 卷面上同一个答案有很多写法：大小写、句末句号、引号全半角、多余空格。
 * 这些不该判错；但**拼写、词形、时态**必须判错——所以只做「表面格式」归一，
 * 不做同义改写、不做词干还原（"go" 和 "went" 是两回事）。
 */
export function normalizeEnglishAnswer(input: string): string {
  return input
    .normalize("NFKC") // 全角字母/标点 → 半角
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.。,，;；:：!！?？]+/, "")
    .replace(/[.。,，;；:：!！?？]+$/, "")
    .toLowerCase();
}

const BLANK_SEPARATOR = /[；;]/;

function splitBlanks(text: string): string[] {
  return text
    .split(BLANK_SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

/**
 * 英语答案比对。
 *
 * 返回 unknown 表示「没法判」：学生没写、或解析没定出答案。
 * 多空按「；」拆开逐空比，空数不一致说明转写有问题，直接判 differ。
 */
export function compareEnglishAnswers(student: string | null, solver: string | null): CompareResult {
  if (student === null || solver === null) return "unknown";

  const studentBlanks = splitBlanks(student);
  const solverBlanks = splitBlanks(solver);
  if (studentBlanks.length > 1 || solverBlanks.length > 1) {
    if (studentBlanks.length !== solverBlanks.length) return "differ";
    return studentBlanks.every(
      (blank, index) => normalizeEnglishAnswer(blank) === normalizeEnglishAnswer(solverBlanks[index] ?? ""),
    )
      ? "equal"
      : "differ";
  }

  const left = normalizeEnglishAnswer(student);
  const right = normalizeEnglishAnswer(solver);
  // 只剩标点时归一化会得到空串：那是转写噪声（学生其实没写），不能判成"相等"
  if (left === "" || right === "") return "unknown";
  return left === right ? "equal" : "differ";
}
