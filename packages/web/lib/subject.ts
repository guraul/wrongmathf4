/** 学科选项：入口用选择块呈现（与「卷子类型」同款），不用 tab */
export const SUBJECT_OPTIONS = [
  { id: "math", label: "数学", hint: "算式、几何、单位换算这类卷子" },
  { id: "english", label: "英语", hint: "词汇、语法、阅读这类卷子；听力与作文暂不收录" },
] as const;

export type SubjectId = (typeof SUBJECT_OPTIONS)[number]["id"];

/**
 * 学科对应的 URL 查询参数。
 *
 * 数学是默认值，URL 里不带参数；英语带 `subject=english`。
 * 兼容手工输入 `subject=math`：视同默认，不主动改写。
 */
export function subjectSearchFor(subject: SubjectId): string {
  return subject === "english" ? "?subject=english" : "";
}

/** 当前查询串落在哪个学科：只有 `english` 算英语，其它（含空、math）都按数学 */
export function subjectFromSearch(search: string): SubjectId {
  return new URLSearchParams(search).get("subject") === "english" ? "english" : "math";
}

/** 两个查询串是否表达同一个学科选择（用来避免不必要地改写 URL） */
export function sameSubjectSearch(a: string, b: string): boolean {
  return subjectFromSearch(a) === subjectFromSearch(b);
}
