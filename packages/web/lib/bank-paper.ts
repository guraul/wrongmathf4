import type { Question } from "@wrongmath/core";

import type { BankItem } from "./bank";
import type { BatchRecord } from "./store";

/** 批次 id：与上传批次同一规范（时间戳 + 4 位随机） */
export function makeBatchId(now: Date = new Date(), random: () => number = Math.random): string {
  const stamp = now
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 14);
  const suffix = Math.floor(random() * 36 ** 4)
    .toString(36)
    .padStart(4, "0");
  return `${stamp}-${suffix}`;
}

/** 题库条目 → 可渲染的题目（答案就是库里的正确答案） */
export function toPaperQuestion(item: BankItem, sequence: number): Question {
  return {
    id: `bank:${item.id}`,
    sequence,
    originalNo: item.originalNo,
    kind: "fill",
    stem: item.stem,
    figures: item.figures,
    teacherMark: "wrong",
    studentAnswer: null,
    solverAnswer: item.answer,
    verdict: "wrong",
    confidence: 1,
    evidence: { fromBank: true, bankItemId: item.id },
  } as Question;
}

/**
 * 由题库条目组一份复刻卷批次记录。
 *
 * 纯函数：只拼结构，不写盘、不渲染。题目顺序 = 传入顺序（题库页按创建时间给）。
 */
export function buildBankPaper(
  batchId: string,
  items: BankItem[],
  now: Date = new Date(),
): BatchRecord {
  const wrong = items.map((item, index) => toPaperQuestion(item, index + 1));
  return {
    id: batchId,
    createdAt: now.toISOString(),
    status: "done",
    subject: items[0]?.subject ?? "math",
    mode: "graded",
    kind: "bank-paper",
    pages: [],
    wrong,
    explanations: wrong.map(() => null),
    animations: wrong.map(() => null),
    log: [`从错题库组卷：${wrong.length} 道（${now.toISOString()}）`],
  };
}
