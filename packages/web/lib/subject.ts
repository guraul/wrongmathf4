/** 学科选项：入口用选择块呈现（与「卷子类型」同款），不用 tab */
export const SUBJECT_OPTIONS = [
  { id: "math", label: "数学", hint: "算式、几何、单位换算这类卷子" },
  { id: "english", label: "英语", hint: "词汇、语法、阅读这类卷子；听力与作文暂不收录" },
] as const;

export type SubjectId = (typeof SUBJECT_OPTIONS)[number]["id"];
