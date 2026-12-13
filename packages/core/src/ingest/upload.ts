import sharp from "sharp";

/**
 * 上传入口的三道闸：单文件字节数、整批字节数、像素数。
 *
 * 取值理由（2026-12 的手机/微信常见图）：
 * - 30 MiB：48MP 手机 JPEG 通常 8–12 MiB，微信原图也多在 10 MiB 内；留约两倍余量，
 *   正常拍照上传不会被误杀。
 * - 80 MiB：5 张 12 MiB 左右的作业照片 + 每页一个擦除 PDF；再大一次解压/落盘对家用机器是明显负担。
 * - 6000 万像素：主流手机最高 48–50MP（8160×6120 ≈ 4990 万），留出余量；
 *   同时挡住小文件解压成巨图的 decompression bomb。
 */
export const UPLOAD_LIMITS = {
  /** 原图最多 5 张（一页一张） */
  maxImages: 5,
  /** 擦除 PDF 最多 5 个，与图片一一对应 */
  maxPdfs: 5,
  /** 原图 + PDF 合计最多 10 个文件 */
  maxFiles: 10,
  /** 单张图片上限 */
  maxFileBytes: 30 * 1024 * 1024,
  /** 单个 PDF 上限 */
  maxPdfBytes: 30 * 1024 * 1024,
  /** 整批上限（5 张 30 MiB 图 + 5 个 30 MiB PDF 仍留有余量） */
  maxTotalBytes: 80 * 1024 * 1024,
  maxPixels: 60_000_000,
} as const;

/** PDF 文件头；用于不依赖 PDF 解析库的快速真伪校验。 */
export const PDF_MAGIC = "%PDF-";

/**
 * multipart 请求体比文件字节总和多出来的余量。
 *
 * part 的 boundary、Content-Disposition / Content-Type 头、文件名，加上 mode / subject / fromPaper
 * 几个小字段，10 个文件合计通常只有几 KB。这里留 1 MiB，覆盖不同手机浏览器、
 * 微信内置浏览器可能多加的表单字段和长文件名，又不会把「整批 80 MiB」实质放宽。
 */
export const UPLOAD_MULTIPART_OVERHEAD_BYTES = 1 * 1024 * 1024;

/** 有 Content-Length 时允许的最大请求体：文件总上限 + multipart 结构开销。 */
export const MAX_UPLOAD_REQUEST_BYTES =
  UPLOAD_LIMITS.maxTotalBytes + UPLOAD_MULTIPART_OVERHEAD_BYTES;

export interface UploadRequestRejection {
  status: 413;
  error: string;
}

/**
 * 解析 multipart 之前的请求体预检（纯函数）。
 *
 * `request.formData()` 一旦调用就会把整个 multipart 请求体缓冲进内存；有 Content-Length 时
 * 在 handler 最前面按「整批上限 + multipart 开销」拒绝，避免超大请求先整份进内存。
 *
 * 返回 null 表示放行：
 * - 没有 Content-Length（chunked）或值不合法：交回现有 `file.size` 校验，这是已知边界；
 * - 未超过请求体上限。
 *
 * 真正的流式 multipart 解析没有做，也不引入新依赖。
 */
export function checkRequestContentLength(
  contentLength: string | null,
): UploadRequestRejection | null {
  if (contentLength === null) return null;
  const trimmed = contentLength.trim();
  if (trimmed === "") return null;

  const bytes = Number(trimmed);
  // 非有限值（NaN / ±Infinity）或负数不是合法字节数，交给底层 HTTP 解析器 / 现有流程。
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  // 先按数值大小判断：十六位以上的合法 Content-Length 会超出 safe integer 范围，
  // 若此时才做精度守卫就会因 !isSafeInteger 提前放行，超大请求被绕过预检。
  // 任何有限非负数只要超过上限一律 413，不因精度问题放行。
  if (bytes > MAX_UPLOAD_REQUEST_BYTES) {
    return {
      status: 413,
      error:
        `请求体 ${formatMiB(bytes)}，超过上传请求上限 ${formatMiB(MAX_UPLOAD_REQUEST_BYTES)}` +
        `（整批 ${formatMiB(UPLOAD_LIMITS.maxTotalBytes)} + multipart 开销余量 ` +
        `${formatMiB(UPLOAD_MULTIPART_OVERHEAD_BYTES)}）`,
    };
  }
  // 未超限但非安全整数（如 "3.5"）仍视为非法值，放行给后续流程。
  if (!Number.isSafeInteger(bytes)) return null;
  return null;
}

/**
 * 只放行真正会进入管线的格式。
 *
 * 前端 `accept="image/*"` 会带出 GIF / TIFF / SVG 等，但管线和拍照场景都不需要；
 * 统一在入队前挡住，避免后续 sharp / 模型拿到不认识的输入。
 * HEIF 是否可用取决于 sharp 的 libvips 构建，运行时再用 `sharp.format` 确认。
 */
const ACCEPTED_FORMATS = ["jpeg", "png", "webp", "heif"] as const;
type AcceptedFormat = (typeof ACCEPTED_FORMATS)[number];

export interface UploadSizeInfo {
  name: string;
  size: number;
}

export interface UploadSource extends UploadSizeInfo {
  /** File 的结构化子集：先看 size，确认没超限才调它读字节。 */
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface DecodedUploadImage {
  name: string;
  buffer: Buffer;
  width: number;
  height: number;
  format: string;
}

export type ImageInspection = { ok: true; image: DecodedUploadImage } | { ok: false; error: string };

export type UploadReadResult = { ok: true; images: DecodedUploadImage[] } | { ok: false; error: string };

type SharpMetadata = Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;

function formatMiB(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return Number.isInteger(mib) ? `${mib} MiB` : `${mib.toFixed(1)} MiB`;
}

/**
 * 仅用 FormData 里的 `file.size` 做预检，不读字节。
 *
 * 必须在 `arrayBuffer()` 之前调用：否则超限文件已经整份进了内存，再拒绝就失去意义。
 */
export function checkUploadSizes(files: readonly UploadSizeInfo[]): string | null {
  const maxFile = formatMiB(UPLOAD_LIMITS.maxFileBytes);

  for (const file of files) {
    if (file.size <= 0) {
      return `${file.name} 是空文件，请重新选择图片`;
    }
    if (file.size > UPLOAD_LIMITS.maxFileBytes) {
      return `${file.name} 大小 ${formatMiB(file.size)}，超过单张 ${maxFile} 上限`;
    }
  }

  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > UPLOAD_LIMITS.maxTotalBytes) {
    return `图片总大小 ${formatMiB(total)}，超过 ${formatMiB(UPLOAD_LIMITS.maxTotalBytes)} 上限`;
  }

  return null;
}

export function checkPixelLimit(width: number, height: number): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    return `图片尺寸不合法：${width}×${height}`;
  }
  const pixels = width * height;
  if (pixels > UPLOAD_LIMITS.maxPixels) {
    return `图片像素 ${width}×${height}（${pixels} 像素）超过 ${UPLOAD_LIMITS.maxPixels} 像素上限`;
  }
  return null;
}

function isAcceptedFormat(format: string): format is AcceptedFormat {
  return (ACCEPTED_FORMATS as readonly string[]).includes(format);
}

function sharpCanReadBuffer(format: string): boolean {
  const info = sharp.format[format as keyof typeof sharp.format];
  return info?.input?.buffer === true;
}

/**
 * 用 sharp 读真实元数据并解一次缩略图，不信任 `file.type`。
 *
 * `metadata()` 只看文件头，成本低，用来拿格式和尺寸；随后把图缩到 64px 真解码一次，
 * 才能发现「文件头完好、像素数据损坏」的 JPEG——这类图如果放进队列，会在 worker 里才炸。
 */
export async function inspectImage(name: string, buffer: Buffer): Promise<ImageInspection> {
  if (buffer.byteLength === 0) {
    return { ok: false, error: `${name} 是空文件，请重新选择图片` };
  }

  let meta: SharpMetadata;
  try {
    // 先关掉 sharp 自带的像素限制，自己检查后再给明确的「像素超限」文案；
    // 这里只解析文件头，不会因为一张巨图就分配全尺寸内存。
    meta = await sharp(buffer, { failOn: "error", limitInputPixels: false }).metadata();
  } catch {
    return { ok: false, error: `无法解码 ${name}，图片可能已损坏或格式不受支持` };
  }

  if (meta.format === undefined || meta.width === undefined || meta.height === undefined) {
    return { ok: false, error: `无法读取 ${name} 的图片信息，图片可能已损坏` };
  }

  if (!isAcceptedFormat(meta.format) || !sharpCanReadBuffer(meta.format)) {
    return {
      ok: false,
      error: `不支持 ${name} 的格式（识别为 ${meta.format}），请上传 JPEG、PNG 或 WebP 图片`,
    };
  }

  const pixelError = checkPixelLimit(meta.width, meta.height);
  if (pixelError !== null) {
    return { ok: false, error: `${name}：${pixelError}` };
  }

  try {
    // 真解码一次，输出缩略图；failOn: "error" 让截断/损坏的像素数据直接失败，
    // 但不对 warning 过度敏感，避免误杀微信转存的 JPEG。
    await sharp(buffer, { failOn: "error", limitInputPixels: UPLOAD_LIMITS.maxPixels })
      .resize({ width: 64, height: 64, fit: "inside" })
      .toBuffer();
  } catch {
    return { ok: false, error: `无法解码 ${name}，图片可能已损坏或格式不受支持` };
  }

  return {
    ok: true,
    image: { name, buffer, width: meta.width, height: meta.height, format: meta.format },
  };
}

/**
 * 上传字节的统一读取入口：先按 size 拒绝，再逐张读取并校验。
 *
 * 串行读取/解码（而不是 Promise.all）是为了控制峰值内存：5 张大图并行解码
 * 的瞬时占用会远高于 80 MiB 的请求体本身。
 */
export async function readValidatedUploads(files: readonly UploadSource[]): Promise<UploadReadResult> {
  const sizeError = checkUploadSizes(files);
  if (sizeError !== null) return { ok: false, error: sizeError };

  const images: DecodedUploadImage[] = [];
  for (const file of files) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const inspected = await inspectImage(file.name, buffer);
    if (!inspected.ok) return inspected;
    images.push(inspected.image);
  }

  return { ok: true, images };
}


/** 上传的擦除 PDF：只保留文件名与字节，页数在批处理阶段再核对。 */
export interface DecodedUploadPdf {
  name: string;
  buffer: Buffer;
}

export type PdfReadResult =
  | { ok: true; pdfs: DecodedUploadPdf[] }
  | { ok: false; error: string };

/**
 * 原图与 PDF 的数量校验（纯函数）。
 *
 * 一次上传 = 一个批次：原图 1–5 张；PDF 可选，给了就必须与图片一一对应。
 */
export function checkUploadCounts(imageCount: number, pdfCount: number): string | null {
  if (imageCount < 1) return "至少上传 1 张原图";
  if (imageCount > UPLOAD_LIMITS.maxImages) {
    return `一次最多 ${UPLOAD_LIMITS.maxImages} 张原图，收到 ${imageCount} 张`;
  }
  if (pdfCount > UPLOAD_LIMITS.maxPdfs) {
    return `一次最多 ${UPLOAD_LIMITS.maxPdfs} 个擦除 PDF，收到 ${pdfCount} 个`;
  }
  if (imageCount + pdfCount > UPLOAD_LIMITS.maxFiles) {
    return `原图 + PDF 合计最多 ${UPLOAD_LIMITS.maxFiles} 个文件，收到 ${imageCount + pdfCount} 个`;
  }
  if (pdfCount > 0 && pdfCount !== imageCount) {
    return `擦除 PDF 要每页一个：原图 ${imageCount} 张，PDF ${pdfCount} 个`;
  }
  return null;
}

/** PDF 的字节预检：只看 size，不读内容。 */
export function checkPdfSizes(files: readonly UploadSizeInfo[]): string | null {
  const maxPdf = formatMiB(UPLOAD_LIMITS.maxPdfBytes);
  for (const file of files) {
    if (file.size <= 0) return `${file.name} 是空文件，请重新导出`;
    if (file.size > UPLOAD_LIMITS.maxPdfBytes) {
      return `${file.name} 大小 ${formatMiB(file.size)}，超过单个 PDF ${maxPdf} 上限`;
    }
  }
  return null;
}

/**
 * 校验一个 PDF：`%PDF-` 魔数 + 非空。
 *
 * 不在这里解析页数：没有引入 PDF 库，上传阶段只校验魔数与大小；
 * 页数与页序的核对接在 #255 的批处理管线里（pdftoppm 读页）。
 */
export async function inspectPdf(
  name: string,
  buffer: Buffer,
): Promise<{ ok: true; pdf: DecodedUploadPdf } | { ok: false; error: string }> {
  if (buffer.byteLength === 0) return { ok: false, error: `${name} 是空文件，请重新导出` };
  if (buffer.subarray(0, PDF_MAGIC.length).toString("latin1") !== PDF_MAGIC) {
    return { ok: false, error: `${name} 不是 PDF 文件` };
  }
  return { ok: true, pdf: { name, buffer } };
}

/** PDF 的统一读取入口：先按 size 拒绝，再逐个读字节校验。 */
export async function readValidatedPdfs(files: readonly UploadSource[]): Promise<PdfReadResult> {
  const sizeError = checkPdfSizes(files);
  if (sizeError !== null) return { ok: false, error: sizeError };

  const pdfs: DecodedUploadPdf[] = [];
  for (const file of files) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const inspected = await inspectPdf(file.name, buffer);
    if (!inspected.ok) return inspected;
    pdfs.push(inspected.pdf);
  }
  return { ok: true, pdfs };
}
