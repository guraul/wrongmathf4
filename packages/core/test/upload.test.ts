import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  checkPdfSizes,
  checkPixelLimit,
  checkRequestContentLength,
  checkUploadCounts,
  checkUploadSizes,
  inspectImage,
  inspectPdf,
  MAX_UPLOAD_REQUEST_BYTES,
  readValidatedPdfs,
  readValidatedUploads,
  UPLOAD_LIMITS,
  UPLOAD_MULTIPART_OVERHEAD_BYTES,
  type UploadSource,
} from "../src/ingest/upload.js";

const MiB = 1024 * 1024;

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy.buffer;
}

function source(name: string, size: number, buffer: Buffer = Buffer.alloc(0)): UploadSource {
  return { name, size, arrayBuffer: async () => toArrayBuffer(buffer) };
}

async function makeImage(format: "jpeg" | "png", width = 5, height = 4): Promise<Buffer> {
  const pipeline = sharp({
    create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } },
  });
  return format === "jpeg" ? pipeline.jpeg().toBuffer() : pipeline.png().toBuffer();
}

describe("上传大小预检（只看 file.size）", () => {
  it("单文件边界：恰好 30 MiB 通过，多 1 字节拒绝", () => {
    expect(checkUploadSizes([{ name: "max.jpg", size: UPLOAD_LIMITS.maxFileBytes }])).toBeNull();
    expect(checkUploadSizes([{ name: "big.jpg", size: UPLOAD_LIMITS.maxFileBytes + 1 }])).toMatch(
      /超过单张 30 MiB 上限/,
    );
  });

  it("总大小边界：恰好 80 MiB 通过，多 1 字节拒绝", () => {
    const first = UPLOAD_LIMITS.maxFileBytes;
    const last = UPLOAD_LIMITS.maxTotalBytes - first * 2;
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThanOrEqual(first);

    expect(
      checkUploadSizes([
        { name: "1.jpg", size: first },
        { name: "2.jpg", size: first },
        { name: "3.jpg", size: last },
      ]),
    ).toBeNull();

    expect(
      checkUploadSizes([
        { name: "1.jpg", size: first },
        { name: "2.jpg", size: first },
        { name: "3.jpg", size: last + 1 },
      ]),
    ).toMatch(/图片总大小 .*超过 80 MiB 上限/);
  });

  it("空文件直接拒绝", () => {
    expect(checkUploadSizes([{ name: "empty.jpg", size: 0 }])).toMatch(/空文件/);
  });
});

describe("解析表单前的 Content-Length 预检", () => {
  it("无 Content-Length（chunked）不拦截，交给现有流程", () => {
    expect(checkRequestContentLength(null)).toBeNull();
    expect(checkRequestContentLength("")).toBeNull();
  });

  it("恰好整批上限 + multipart 开销时通过", () => {
    expect(MAX_UPLOAD_REQUEST_BYTES).toBe(
      UPLOAD_LIMITS.maxTotalBytes + UPLOAD_MULTIPART_OVERHEAD_BYTES,
    );
    expect(checkRequestContentLength(String(MAX_UPLOAD_REQUEST_BYTES))).toBeNull();
  });

  it("超过请求体上限 1 字节拒绝，给 413 与中文文案", () => {
    const rejection = checkRequestContentLength(String(MAX_UPLOAD_REQUEST_BYTES + 1));
    expect(rejection?.status).toBe(413);
    expect(rejection?.error).toMatch(/请求体 .*超过上传请求上限/);
    expect(rejection?.error).toMatch(/整批 80 MiB/);
    expect(rejection?.error).toMatch(/multipart 开销余量/);
  });

  it("非法或负数 Content-Length 不在预检里拦截", () => {
    expect(checkRequestContentLength("abc")).toBeNull();
    expect(checkRequestContentLength("-1")).toBeNull();
    expect(checkRequestContentLength("3.5")).toBeNull();
  });

  it("超大但合法的 Content-Length 不因超 safe integer 精度而放行", () => {
    // 16 位：1e16 已超出 safe integer（2^53-1 ≈ 9.007e15），旧逻辑会提前放行。
    expect(checkRequestContentLength("10000000000000000")?.status).toBe(413);
    // 17–19 位同样必须拒绝。
    for (const digits of ["1" + "0".repeat(16), "1" + "0".repeat(17), "1" + "0".repeat(18)]) {
      expect(checkRequestContentLength(digits)?.status).toBe(413);
    }
  });

  it("Infinity 类 Content-Length 视为非法值放行给后续流程", () => {
    expect(checkRequestContentLength("Infinity")).toBeNull();
    expect(checkRequestContentLength("1e400")).toBeNull();
    expect(checkRequestContentLength("-Infinity")).toBeNull();
  });
});

describe("像素上限", () => {
  it("常见手机 48MP 与上限值通过", () => {
    expect(checkPixelLimit(8000, 6000)).toBeNull();
    expect(checkPixelLimit(UPLOAD_LIMITS.maxPixels, 1)).toBeNull();
  });

  it("超过 6000 万像素与非法尺寸拒绝", () => {
    expect(checkPixelLimit(UPLOAD_LIMITS.maxPixels + 1, 1)).toMatch(/像素上限/);
    expect(checkPixelLimit(0, 100)).toMatch(/尺寸不合法/);
  });
});

describe("真实图片校验（不信任 MIME）", () => {
  it("正常 JPEG 通过并拿到真实尺寸", async () => {
    const jpeg = await makeImage("jpeg");
    const result = await inspectImage("作业.jpg", jpeg);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.image.format).toBe("jpeg");
      expect(result.image.width).toBe(5);
      expect(result.image.height).toBe(4);
    }
  });

  it("正常 PNG 通过", async () => {
    const png = await makeImage("png");
    const result = await inspectImage("作业.png", png);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.image.format).toBe("png");
  });

  it("伪造 MIME：字节不是图片，按内容拒绝", async () => {
    const fake = Buffer.from("这不是一张 JPEG，只是改了扩展名和 Content-Type");
    const result = await inspectImage("fake.jpg", fake);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/无法解码 .*fake.jpg/);
  });

  it("损坏图片：随机字节拒绝并给中文原因", async () => {
    const broken = Buffer.alloc(2048, 0x42);
    const result = await inspectImage("broken.png", broken);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/无法解码 .*broken.png，图片可能已损坏/);
  });

  it("不支持的格式（TIFF）在入队前拒绝", async () => {
    const tiff = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .tiff()
      .toBuffer();
    const result = await inspectImage("scan.tiff", tiff);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/不支持 .*scan.tiff 的格式/);
  });
});

describe("读取顺序：超限文件不应被读入内存", () => {
  it("单文件超限时一次 arrayBuffer 都不调用", async () => {
    let reads = 0;
    const result = await readValidatedUploads([
      {
        name: "huge.jpg",
        size: UPLOAD_LIMITS.maxFileBytes + 1,
        arrayBuffer: async () => {
          reads += 1;
          return new ArrayBuffer(0);
        },
      },
    ]);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/超过单张 30 MiB 上限/);
    expect(reads).toBe(0);
  });

  it("整批超总大小时一次 arrayBuffer 都不调用", async () => {
    let reads = 0;
    const bytes = UPLOAD_LIMITS.maxFileBytes;
    const files = [
      { name: "1.jpg", size: bytes, arrayBuffer: async () => (reads += 1, new ArrayBuffer(0)) },
      { name: "2.jpg", size: bytes, arrayBuffer: async () => (reads += 1, new ArrayBuffer(0)) },
      {
        name: "3.jpg",
        size: UPLOAD_LIMITS.maxTotalBytes - bytes * 2 + 1,
        arrayBuffer: async () => (reads += 1, new ArrayBuffer(0)),
      },
    ];

    const result = await readValidatedUploads(files);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/图片总大小 .*超过 80 MiB 上限/);
    expect(reads).toBe(0);
  });

  it("合法 JPEG + PNG 一起通过，并返回可落盘的原字节", async () => {
    const jpeg = await makeImage("jpeg");
    const png = await makeImage("png");
    const result = await readValidatedUploads([
      source("第1页.jpg", jpeg.byteLength, jpeg),
      source("第2页.png", png.byteLength, png),
    ]);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.images).toHaveLength(2);
      expect(result.images[0]?.buffer.equals(jpeg)).toBe(true);
      expect(result.images[1]?.buffer.equals(png)).toBe(true);
    }
  });
});

describe("原图 + PDF 数量校验", () => {
  it("原图 1–5 张；PDF 每页一个", () => {
    expect(checkUploadCounts(1, 0)).toBeNull();
    expect(checkUploadCounts(3, 0)).toBeNull();
    expect(checkUploadCounts(3, 3)).toBeNull();
    expect(checkUploadCounts(5, 5)).toBeNull();
    expect(checkUploadCounts(0, 0)).toMatch(/至少上传 1 张原图/);
    expect(checkUploadCounts(6, 0)).toMatch(/最多 5 张原图/);
    expect(checkUploadCounts(3, 2)).toMatch(/每页一个/);
    expect(checkUploadCounts(5, 6)).toMatch(/最多 5 个擦除 PDF/);
  });
});

describe("PDF 校验", () => {
  it("魔数、空文件与大小边界", async () => {
    const ok = await inspectPdf("a.pdf", Buffer.from("%PDF-1.7\n%\u00e2\u00e3\n"));
    expect(ok.ok).toBe(true);

    const notPdf = await inspectPdf("a.pdf", Buffer.from("not a pdf"));
    expect(notPdf.ok).toBe(false);
    if (!notPdf.ok) expect(notPdf.error).toMatch(/不是 PDF/);

    const empty = await inspectPdf("a.pdf", Buffer.alloc(0));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toMatch(/空文件/);

    expect(checkPdfSizes([{ name: "a.pdf", size: UPLOAD_LIMITS.maxPdfBytes }])).toBeNull();
    expect(checkPdfSizes([{ name: "a.pdf", size: UPLOAD_LIMITS.maxPdfBytes + 1 }])).toMatch(
      /超过单个 PDF 30 MiB 上限/,
    );
  });

  it("readValidatedPdfs 串行读取并校验", async () => {
    const pdfBuffer = Buffer.from("%PDF-1.4\n%%EOF");
    const ok = await readValidatedPdfs([source("p1.pdf", pdfBuffer.byteLength, pdfBuffer)]);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.pdfs[0]?.buffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const bad = await readValidatedPdfs([source("p1.pdf", 7, Buffer.from("garbage"))]);
    expect(bad.ok).toBe(false);
  });
});
