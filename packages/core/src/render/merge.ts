import type { Question } from "../schema.js";

/** 题号末尾的圈号：`3.(7)①` → parent `3.(7)`、marker `①` */
function splitCircled(originalNo: string): { parent: string; marker: string } | null {
  const match = /^(.+?)([①②③④⑤⑥⑦⑧⑨⑩])$/u.exec(originalNo.trim());
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { parent: match[1], marker: match[2] };
}

function commonPrefix(a: string, b: string): string {
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while (index < limit && a[index] === b[index]) index += 1;
  return a.slice(0, index);
}

/**
 * 复刻卷渲染前：把带圈小问合成一道题。
 *
 * 卷面上一道题常写成「3.(7) …」下挂 ①②，模型会拆成两条、每条都抄一遍公共题干，
 * 复刻卷上就成了两道几乎一样的题（2026-12-04 用户反馈：8/9、10/11 明明是一道题）。
 *
 * 只合并**带圈小问**（①…⑩）且父编号相同、题干共享足够长前缀的相邻题；
 * `（1）（2）` 那种并列小题不合并——它们是独立题目，合起来反而看不懂。
 */
export function mergeSubQuestions(questions: Question[]): Question[] {
  const merged: Question[] = [];

  for (const question of questions) {
    const current = splitCircled(question.originalNo);
    const previousIndex = merged.length - 1;
    const previous = previousIndex >= 0 ? merged[previousIndex] : undefined;
    const previousSplit = previous === undefined ? null : splitCircled(previous.originalNo);

    // 已经是合并后的编号（父编号），后续小问要能接上
    const sameParent =
      previous !== undefined &&
      (previousSplit !== null
        ? previousSplit.parent === current?.parent
        : previous.originalNo === current?.parent);

    if (current === null || previous === undefined || !sameParent) {
      merged.push(question);
      continue;
    }

    const prefix = commonPrefix(previous.stem, question.stem);
    if (prefix.length < 12) {
      merged.push(question);
      continue;
    }

    const leftRest = previous.stem.slice(prefix.length).trim();
    const rightRest = question.stem.slice(prefix.length).trim();
    const leftLine = leftRest.startsWith(previousSplit?.marker ?? "") ? leftRest : `${previousSplit?.marker ?? ""}${leftRest}`;
    const rightLine = rightRest.startsWith(current.marker) ? rightRest : `${current.marker}${rightRest}`;

    merged[previousIndex] = {
      ...previous,
      originalNo: current.parent,
      stem: `${prefix.trim()} ${leftLine} ${rightLine}`.replace(/\s+/g, " ").trim(),
      // 图形只留一份：两个小问共用同一幅图
      figures: previous.figures.length > 0 ? previous.figures : question.figures,
    };
  }

  return merged;
}
