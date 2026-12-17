import { describe, expect, it, vi } from "vitest";

/**
 * POST /api/batches 的「按错题号整理」入口（#283）。
 * 只验证路由层校验顺序与入参：不真的跑 poppler、不渲染图片、不读磁盘。
 */

const createManualBatch = vi.hoisted(() =>
  vi.fn(
    async (
      pdfs: Array<{ name: string; buffer: Buffer }>,
      pageCounts: number[],
      wrongByPage: Map<number, string[]>,
      subject: string,
    ) => ({ id: "manual-1", pages: pdfs, pdfPaths: pdfs.map((pdf) => pdf.name), pageCounts, wrongByPage, subject }),
  ),
);

const countPdfPages = vi.hoisted(() => vi.fn(async () => 4));

vi.mock("../lib/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/store")>();
  return { ...actual, createManualBatch };
});

vi.mock("../lib/worker", () => ({
  ensureRecovered: async () => {},
  enqueue: () => {},
}));

vi.mock("@wrongmath/core/pdfingest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@wrongmath/core/pdfingest")>();
  return { ...actual, countPdfPages };
});

vi.mock("@wrongmath/core/upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@wrongmath/core/upload")>();
  return {
    ...actual,
    readValidatedPdfs: async (files: Array<{ name: string }>) => ({
      ok: true as const,
      pdfs: files.map((file) => ({ name: file.name, buffer: Buffer.from("%PDF-1.4") })),
    }),
  };
});

import { POST } from "../app/api/batches/route";

function file(name: string, type: string, content = "x"): File {
  return new File([content], name, { type });
}

function requestOf(fields: Record<string, string | File[]>): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value)) for (const item of value) form.append(key, item);
    else form.set(key, value);
  }
  return { headers: new Headers(), formData: async () => form } as unknown as Request;
}

async function errorOf(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error;
}

describe("POST /api/batches 的按错题号整理入口", () => {
  it("数学批次：400", async () => {
    const response = await POST(
      requestOf({ mode: "manual", subject: "math", pdfs: [file("a.pdf", "application/pdf")], wrongNos: "2: II.1" }),
    );
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toContain("只有英语");
  });

  it("带卷子照片：400", async () => {
    const response = await POST(
      requestOf({
        mode: "manual",
        subject: "english",
        images: [file("p.jpg", "image/jpeg")],
        pdfs: [file("a.pdf", "application/pdf")],
        wrongNos: "2: II.1",
      }),
    );
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toContain("只需要上传擦除 PDF");
  });

  it("没有 PDF：400", async () => {
    const response = await POST(requestOf({ mode: "manual", subject: "english", wrongNos: "2: II.1" }));
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toContain("需要上传");
  });

  it("错题号格式不对：400", async () => {
    const response = await POST(
      requestOf({ mode: "manual", subject: "english", pdfs: [file("a.pdf", "application/pdf")], wrongNos: "II.1 II.5" }),
    );
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toContain("格式不对");
  });

  it("页号超过 PDF 页数：400", async () => {
    countPdfPages.mockResolvedValueOnce(4);
    const response = await POST(
      requestOf({ mode: "manual", subject: "english", pdfs: [file("a.pdf", "application/pdf")], wrongNos: "9: IV.1" }),
    );
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toContain("PDF 共 4 页");
  });

  it("合法请求：建 manual 批次并按页传入错题号", async () => {
    createManualBatch.mockClear();
    countPdfPages.mockResolvedValueOnce(4);
    const response = await POST(
      requestOf({
        mode: "manual",
        subject: "english",
        pdfs: [file("手写擦除.pdf", "application/pdf")],
        wrongNos: "2: II.1 II.5\n4: II任务一1 III任务二3",
      }),
    );
    expect(response.status).toBe(201);
    const args = createManualBatch.mock.calls[0]!;
    expect(args[1]).toEqual([4]);
    expect(args[2].get(2)).toEqual(["II.1", "II.5"]);
    expect(args[2].get(4)).toEqual(["II任务一1", "III任务二3"]);
    expect(args[3]).toBe("english");
  });
});
