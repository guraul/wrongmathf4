import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { Animation } from "@wrongmath/core";

import { addToBank, loadBank, saveBank, withBankLock, type BankItem } from "../lib/bank";
import { applyIncluded } from "../lib/include";
import { getBatch, saveBatch, updateBatch, type BatchRecord } from "../lib/store";

/** 给并发任务制造一个重叠窗口：没有串行化时两边都会先读到旧快照。 */
function delay(ms = 20): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bankItem(id: string, stem: string): BankItem {
  return {
    id,
    subject: "math",
    stem,
    answer: "1",
    figures: [],
    originalNo: id,
    source: { batchId: "20261211000000-test" },
    dedupeKey: `math|${stem}|1`,
    status: "active",
    createdAt: "2026-12-11T00:00:00.000Z",
    askedCount: 0,
  };
}

const ANIMATION: Animation = {
  animatable: false,
  reason: "测试用",
  duration: 5,
  answer: { primary: "", secondary: "", hint: "" },
  steps: [{ at: 0, title: "", formula: "", note: "", caption: "测试", sub: "", showFigure: false }],
};

function batchRecord(): BatchRecord {
  return {
    id: "20261211000000-test",
    createdAt: "2026-12-11T00:00:00.000Z",
    status: "done",
    subject: "math",
    mode: "graded",
    pages: [],
    wrong: [
      {
        id: "q1",
        sequence: 1,
        originalNo: "1",
        kind: "fill",
        stem: "1+1=____",
        figures: [],
        teacherMark: "wrong",
        studentAnswer: "3",
        solverAnswer: "2",
        verdict: "wrong",
        confidence: 1,
        evidence: {},
      } as never,
    ],
    explanations: [null],
    animations: [null],
    excluded: [
      {
        id: "q2",
        sequence: 2,
        originalNo: "2",
        kind: "fill",
        stem: "2+2=____",
        figures: [],
        teacherMark: "annotated",
        studentAnswer: "5",
        solverAnswer: "4",
        verdict: "right",
        confidence: 0.5,
        evidence: {},
      } as never,
    ],
    log: [],
  };
}

describe("并发写入串行化", () => {
  it("题库并发各加不同条目时都保留", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bank-concurrency-"));
    try {
      await Promise.all([
        withBankLock(async () => {
          const current = await loadBank(dir);
          await delay();
          await saveBank(addToBank(current, [bankItem("a", "甲题")]).items, dir);
        }, dir),
        withBankLock(async () => {
          const current = await loadBank(dir);
          await delay();
          await saveBank(addToBank(current, [bankItem("b", "乙题")]).items, dir);
        }, dir),
      ]);

      const loaded = await loadBank(dir);
      expect(loaded.map((item) => item.id).sort()).toEqual(["a", "b"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("同批次 include 与动画写入不互相覆盖", async () => {
    const dir = await mkdtemp(join(tmpdir(), "batch-concurrency-"));
    try {
      const record = batchRecord();
      await saveBatch(record, dir);

      await Promise.all([
        updateBatch(
          record.id,
          async (current) => {
            const applied = applyIncluded(current, [0]);
            expect(applied.ok).toBe(true);
            await delay();
          },
          dir,
        ),
        updateBatch(
          record.id,
          async (current) => {
            const animations = [...(current.animations ?? [])];
            animations[0] = ANIMATION;
            current.animations = animations;
            await delay();
          },
          dir,
        ),
      ]);

      const final = await getBatch(record.id, dir);
      expect(final?.wrong).toHaveLength(2);
      expect(final?.excluded).toHaveLength(0);
      expect(final?.animations?.[0]).toEqual(ANIMATION);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
