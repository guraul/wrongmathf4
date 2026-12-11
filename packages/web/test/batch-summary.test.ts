import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { BatchRecord, WrongItem } from "../lib/store";
import { saveBatch, toBatchSummary } from "../lib/store";

function wrongItem(overrides: Partial<WrongItem> = {}): WrongItem {
  return {
    id: "q1",
    sequence: 1,
    originalNo: "1",
    kind: "fill",
    stem: "1 + 1 = ?",
    figures: [],
    teacherMark: "wrong",
    studentAnswer: "1",
    solverAnswer: "2",
    verdict: "wrong",
    confidence: 0.9,
    evidence: { reason: "计算错误" },
    ...overrides,
  } as WrongItem;
}

function record(overrides: Partial<BatchRecord> = {}): BatchRecord {
  return {
    id: "20261211000000-aaaa",
    createdAt: "2026-12-11T00:00:00.000Z",
    status: "done",
    subject: "math",
    mode: "graded",
    kind: "upload",
    pages: [
      { file: "01-page.jpg", name: "page.jpg", status: "done", wrong: 1, questions: 3 },
      { file: "02-page.jpg", name: "page2.jpg", status: "done", wrong: 1, questions: 2, error: "识别失败" },
    ],
    wrong: [wrongItem(), wrongItem({ id: "q2", sequence: 2, originalNo: "2" })],
    explanations: [null, null],
    animations: [null, null],
    excluded: [wrongItem({ id: "q3", sequence: 3, originalNo: "3" })],
    log: ["创建批次", "处理完成"],
    passedBankIds: ["bank-1"],
    ...overrides,
  };
}

describe("批次摘要", () => {
  it("只保留列表字段，wrong 变成数量", () => {
    const summary = toBatchSummary(record({ fromPaper: "paper-1" }));

    expect(summary).toMatchObject({
      id: "20261211000000-aaaa",
      status: "done",
      subject: "math",
      mode: "graded",
      kind: "upload",
      fromPaper: "paper-1",
      wrongCount: 2,
    });
    expect(summary.pages).toEqual([
      { name: "page.jpg", status: "done", wrong: 1, questions: 3 },
      { name: "page2.jpg", status: "done", wrong: 1, questions: 2, error: "识别失败" },
    ]);
    for (const key of ["wrong", "explanations", "animations", "excluded", "log", "passedBankIds"]) {
      expect(summary).not.toHaveProperty(key);
    }
    expect(summary.pages[0]).not.toHaveProperty("file");
  });
});

describe("GET /api/batches 路由", () => {
  const previousDataDir = process.env.WRONGMATH_DATA_DIR;
  let dataDir = "";

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "wrongmath-summary-"));
    process.env.WRONGMATH_DATA_DIR = dataDir;
    await saveBatch(record(), dataDir);
    await saveBatch(
      record({
        id: "20261211000001-bbbb",
        createdAt: "2026-12-11T00:00:01.000Z",
        subject: "english",
        mode: "ungraded",
        wrong: [],
        explanations: [],
        animations: [],
        excluded: [],
        passedBankIds: undefined,
      }),
      dataDir,
    );
  });

  afterAll(async () => {
    if (previousDataDir === undefined) delete process.env.WRONGMATH_DATA_DIR;
    else process.env.WRONGMATH_DATA_DIR = previousDataDir;
    await rm(dataDir, { recursive: true, force: true });
  });

  it("列表返回摘要，不返回完整 wrong/讲解/日志", async () => {
    const { GET } = await import("../app/api/batches/route");
    const res = await GET(new Request("http://localhost/api/batches?subject=math"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { batches: Array<Record<string, unknown>> };

    expect(body.batches).toHaveLength(1);
    const summary = body.batches[0]!;
    expect(summary).toMatchObject({ id: "20261211000000-aaaa", subject: "math", wrongCount: 2 });
    expect(summary).not.toHaveProperty("wrong");
    expect(summary).not.toHaveProperty("explanations");
    expect(summary).not.toHaveProperty("animations");
    expect(summary).not.toHaveProperty("excluded");
    expect(summary).not.toHaveProperty("log");
    expect(summary.pages).toHaveLength(2);
  });

  it("详情接口仍返回完整批次", async () => {
    const { GET } = await import("../app/api/batches/[id]/route");
    const res = await GET(new Request("http://localhost/api/batches/20261211000000-aaaa"), {
      params: { id: "20261211000000-aaaa" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { batch: BatchRecord };
    expect(body.batch.wrong).toHaveLength(2);
    expect(body.batch.explanations).toHaveLength(2);
    expect(body.batch.log).toEqual(["创建批次", "处理完成"]);
    expect(body.batch.passedBankIds).toEqual(["bank-1"]);
  });
});
