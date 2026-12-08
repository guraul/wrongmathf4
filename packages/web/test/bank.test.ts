import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  addToBank,
  dedupeKeyOf,
  loadBank,
  markAsked,
  markPassed,
  normalizeForDedupe,
  removeFromBank,
  restoreToBank,
  saveBank,
  toBankItem,
  type BankItem,
} from "../lib/bank";
import type { Question } from "@wrongmath/core";

function question(overrides: Partial<Question> = {}): Question {
  return {
    id: "q1",
    sequence: 1,
    originalNo: "II.1",
    kind: "fill",
    stem: "Excellent! The students ____ (take) photos in the school garden now.",
    figures: [],
    teacherMark: "annotated",
    studentAnswer: "take",
    solverAnswer: "are taking",
    verdict: "wrong",
    confidence: 0.8,
    evidence: {},
    ...overrides,
  } as Question;
}

const NOW = "2026-12-08T00:00:00.000Z";

function item(overrides: Partial<BankItem> = {}): BankItem {
  const base = toBankItem(question(), {
    subject: "english",
    batchId: "20261206000000-test",
    pageIndex: 0,
    now: NOW,
  });
  return { ...base, id: "item-1", ...overrides };
}

describe("题库去重键", () => {
  it("忽略空白、标点、大小写", () => {
    expect(normalizeForDedupe("What do you should do?")).toBe(normalizeForDedupe("what  do you should do"));
    expect(dedupeKeyOf({ subject: "english", stem: "A  B", answer: "C." })).toBe(
      dedupeKeyOf({ subject: "english", stem: "ab", answer: "c" }),
    );
  });

  it("学科不同就不算同一道题", () => {
    expect(dedupeKeyOf({ subject: "english", stem: "1+1", answer: "2" })).not.toBe(
      dedupeKeyOf({ subject: "math", stem: "1+1", answer: "2" }),
    );
  });
});

describe("加入题库", () => {
  it("同键重复加入只留一份", () => {
    const first = item();
    const second = item({ id: "item-2" });
    const result = addToBank([first], [second]);
    expect(result.added).toHaveLength(0);
    expect(result.skipped).toBe(1);
    expect(result.items).toHaveLength(1);
  });

  it("不同题会新增，并记录来源批次", () => {
    const other = toBankItem(question({ stem: "Jim, ____ (drink) more warm water." }), {
      subject: "english",
      batchId: "batch-2",
      pageIndex: 1,
      now: NOW,
    });
    const result = addToBank([item()], [other]);
    expect(result.added).toHaveLength(1);
    expect(result.items[1]?.source.batchId).toBe("batch-2");
    expect(result.items[1]?.status).toBe("active");
  });

  it("之前删掉的同键题再加回来会恢复成 active", () => {
    const removed = item({ status: "removed", removedAt: NOW });
    const result = addToBank([removed], [item({ id: "item-3" })]);
    expect(result.restored).toBe(1);
    expect(result.items[0]?.status).toBe("active");
    expect(result.items[0]?.removedAt).toBeUndefined();
  });
});

describe("状态迁移", () => {
  it("软删只影响目标条目，可复原", () => {
    const a = item();
    const b = item({ id: "item-2", dedupeKey: "other" });
    const removed = removeFromBank([a, b], "item-1", NOW);
    expect(removed.find((x) => x.id === "item-1")?.status).toBe("removed");
    expect(removed.find((x) => x.id === "item-1")?.removedAt).toBe(NOW);
    expect(removed.find((x) => x.id === "item-2")?.status).toBe("active");

    const restored = restoreToBank(removed, "item-1");
    expect(restored.find((x) => x.id === "item-1")?.status).toBe("active");
    expect(restored.find((x) => x.id === "item-1")?.removedAt).toBeUndefined();
  });

  it("做对记 passedAt，抽中累计 askedCount", () => {
    const passed = markPassed([item()], "item-1", NOW);
    expect(passed[0]?.passedAt).toBe(NOW);
    const asked = markAsked(passed, ["item-1", "not-exist"]);
    expect(asked[0]?.askedCount).toBe(1);
  });
});

describe("落盘往返", () => {
  it("保存后能原样读回；文件不存在时返回空数组", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bank-test-"));
    expect(await loadBank(dir)).toEqual([]);

    const items = [item(), item({ id: "item-2", dedupeKey: "k2" })];
    await saveBank(items, dir);
    const loaded = await loadBank(dir);
    expect(loaded).toHaveLength(2);
    expect(loaded[0]?.id).toBe("item-1");
    await rm(dir, { recursive: true, force: true });
  });
});
