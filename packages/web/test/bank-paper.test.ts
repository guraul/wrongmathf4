import { describe, expect, it } from "vitest";

import { buildBankPaper, makeBatchId, toPaperQuestion } from "../lib/bank-paper";
import type { BankItem } from "../lib/bank";

function item(overrides: Partial<BankItem> = {}): BankItem {
  return {
    id: "item-1",
    subject: "english",
    stem: "Excellent! The students ____ (take) photos now.",
    answer: "are taking",
    figures: [],
    originalNo: "II.1",
    source: { batchId: "20261206000000-test" },
    dedupeKey: "english|...|aretaking",
    status: "active",
    createdAt: "2026-12-08T00:00:00.000Z",
    askedCount: 0,
    ...overrides,
  };
}

describe("题库组卷", () => {
  it("批次 id 符合时间戳-随机规范", () => {
    const id = makeBatchId(new Date("2026-12-08T05:06:07.000Z"), () => 0.5);
    expect(id).toMatch(/^20261208050607-[a-z0-9]{4}$/);
  });

  it("题库条目转成可渲染题目：id 带 bank 前缀、答案是库里的正确答案", () => {
    const question = toPaperQuestion(item(), 3);
    expect(question.id).toBe("bank:item-1");
    expect(question.sequence).toBe(3);
    expect(question.solverAnswer).toBe("are taking");
    expect(question.evidence).toMatchObject({ fromBank: true, bankItemId: "item-1" });
  });

  it("组卷记录：wrong 同序、讲解/动画同长、kind 标记、学科取自题目", () => {
    const items = [item(), item({ id: "item-2", originalNo: "II.5", subject: "english" })];
    const record = buildBankPaper("20261208000000-abcd", items, new Date("2026-12-08T00:00:00.000Z"));

    expect(record.kind).toBe("bank-paper");
    expect(record.status).toBe("done");
    expect(record.subject).toBe("english");
    expect(record.wrong.map((q) => q.originalNo)).toEqual(["II.1", "II.5"]);
    expect(record.explanations).toHaveLength(2);
    expect(record.animations).toHaveLength(2);
    expect(record.log[0]).toContain("从错题库组卷：2 道");
    expect(record.pages).toEqual([]);
  });

  it("空题库条目组卷会得到空题集（调用方负责拦截）", () => {
    const record = buildBankPaper("20261208000000-abcd", [], new Date("2026-12-08T00:00:00.000Z"));
    expect(record.wrong).toEqual([]);
    expect(record.subject).toBe("math");
  });
});
