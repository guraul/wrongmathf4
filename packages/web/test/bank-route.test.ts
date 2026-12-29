import { describe, expect, it, vi } from "vitest";

import type { Question } from "@wrongmath/core";

const getBatch = vi.hoisted(() => vi.fn());
const loadBank = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const saveBank = vi.hoisted(() => vi.fn(async (_items: unknown[]) => {}));

vi.mock("../lib/worker", () => ({ ensureRecovered: async () => {} }));
vi.mock("../lib/store", () => ({ getBatch }));
vi.mock("../lib/bank", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/bank")>();
  return {
    ...actual,
    loadBank,
    saveBank,
    withBankLock: async (fn: () => Promise<unknown>) => fn(),
  };
});

import { POST } from "../app/api/bank/route";

function question(originalNo: string, stem: string, verdict: Question["verdict"] = "right"): Question {
  return {
    id: "q1",
    sequence: 1,
    originalNo,
    kind: "short",
    stem,
    figures: [],
    teacherMark: "none",
    studentAnswer: null,
    solverAnswer: "24",
    verdict,
    confidence: 0.9,
    evidence: {},
  };
}

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/bank", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/bank 补录题目", () => {
  it("带 extra 时只加 extra 指定的题（indices: []）", async () => {
    getBatch.mockResolvedValue({
      id: "b1",
      subject: "math",
      wrong: [question("（5）", "已判错的题", "wrong")],
      allQuestions: [{ page: 2, name: "p2", questions: [question("（4）", "发射塔架")] }],
    });
    saveBank.mockClear();
    const res = await post({ batchId: "b1", indices: [], extra: [{ page: 2, index: 0 }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ added: 1, skipped: 0 });
    const saved = saveBank.mock.calls[0]?.[0] as Array<{ stem: string }>;
    expect(saved.map((item) => item.stem)).toEqual(["发射塔架"]);
  });

  it("旧请求 indices 缺省仍加入全部错题", async () => {
    getBatch.mockResolvedValue({
      id: "b1",
      subject: "math",
      wrong: [question("（5）", "已判错的题", "wrong")],
      allQuestions: [{ page: 2, name: "p2", questions: [question("（4）", "发射塔架")] }],
    });
    saveBank.mockClear();
    const res = await post({ batchId: "b1" });
    expect(res.status).toBe(200);
    const saved = saveBank.mock.calls[0]?.[0] as Array<{ stem: string }>;
    expect(saved.map((item) => item.stem)).toEqual(["已判错的题"]);
  });

  it("旧批次没有 allQuestions 时 extra 返回 400 提示", async () => {
    getBatch.mockResolvedValue({ id: "b1", subject: "math", wrong: [] });
    const res = await post({ batchId: "b1", extra: [{ page: 2, index: 0 }] });
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string };
    expect(data.error).toContain("重新跑一次批次");
  });
});
