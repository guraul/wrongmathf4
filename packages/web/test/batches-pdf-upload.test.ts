import { describe, expect, it, vi } from "vitest";

/**
 * POST /api/batches 的「原图 + 擦除 PDF」入口（issue #254）。
 *
 * 只测路由层的判定顺序：数量配对 → 学科门禁 → MIME 预筛 → 落库。
 * 图片/PDF 的真实解码由 core 的单测覆盖；这里把两个读取函数换成轻量桩，
 * 免得为路由测试引入 sharp 与磁盘依赖。
 */

const createBatch = vi.hoisted(() =>
  vi.fn(async (
    images: Array<{ name: string; buffer: Buffer }>,
    _mode: string,
    _subject: string,
    _fromPaper: string | undefined,
    pdfs: Array<{ name: string; buffer: Buffer }>,
  ) => ({
    id: "batch-1",
    pages: images.map((image) => ({ file: image.name })),
    pdfPaths: pdfs.map((pdf) => pdf.name),
  })),
);

vi.mock("../lib/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/store")>();
  return { ...actual, createBatch };
});

vi.mock("../lib/worker", () => ({
  ensureRecovered: async () => {},
  enqueue: () => {},
}));

vi.mock("@wrongmath/core/upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@wrongmath/core/upload")>();
  return {
    ...actual,
    readValidatedUploads: async (files: Array<{ name: string }>) => ({
      ok: true as const,
      images: files.map((file) => ({
        name: file.name,
        buffer: Buffer.from("image"),
        width: 10,
        height: 10,
        format: "png",
      })),
    }),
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

describe("POST /api/batches 的 PDF 配对入口", () => {
  it("数学批次带 PDF：400，且不落库", async () => {
    createBatch.mockClear();
    const response = await POST(
      requestOf({
        subject: "math",
        images: [file("p1.jpg", "image/jpeg")],
        pdfs: [file("p1.pdf", "application/pdf")],
      }),
    );

    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe("只有英语批次可以上传擦除 PDF");
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("英语批次图片与 PDF 数量不匹配：400", async () => {
    createBatch.mockClear();
    const response = await POST(
      requestOf({
        subject: "english",
        images: [file("p1.jpg", "image/jpeg"), file("p2.jpg", "image/jpeg")],
        pdfs: [file("p1.pdf", "application/pdf")],
      }),
    );

    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatch(/每页一个/);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("超过 5 张原图：400", async () => {
    createBatch.mockClear();
    const images = Array.from({ length: 6 }, (_, index) => file(`p${index + 1}.jpg`, "image/jpeg"));
    const response = await POST(requestOf({ subject: "math", images }));

    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatch(/最多 5 张原图/);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("PDF 的 MIME 不是 application/pdf：400", async () => {
    createBatch.mockClear();
    const response = await POST(
      requestOf({
        subject: "english",
        images: [file("p1.jpg", "image/jpeg")],
        pdfs: [file("p1.pdf", "text/plain")],
      }),
    );

    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatch(/只支持 PDF/);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("英语 2 图 + 2 PDF：201，PDF 按顺序传给 createBatch", async () => {
    createBatch.mockClear();
    const response = await POST(
      requestOf({
        subject: "english",
        images: [file("p1.jpg", "image/jpeg"), file("p2.jpg", "image/jpeg")],
        pdfs: [file("p1.pdf", "application/pdf"), file("p2.pdf", "application/pdf")],
      }),
    );

    expect(response.status).toBe(201);
    expect(((await response.json()) as { id: string }).id).toBe("batch-1");
    expect(createBatch).toHaveBeenCalledTimes(1);
    const [, , subject, , pdfs] = createBatch.mock.calls[0]!;
    expect(subject).toBe("english");
    expect(pdfs.map((pdf) => pdf.name)).toEqual(["p1.pdf", "p2.pdf"]);
  });

  it("英语不带 PDF：201，PDF 参数为空数组（旧路径）", async () => {
    createBatch.mockClear();
    const response = await POST(
      requestOf({
        subject: "english",
        images: [file("p1.jpg", "image/jpeg")],
      }),
    );

    expect(response.status).toBe(201);
    const [, , , , pdfs] = createBatch.mock.calls[0]!;
    expect(pdfs).toEqual([]);
  });
});
