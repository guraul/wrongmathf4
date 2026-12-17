import { NextResponse } from "next/server";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isSubjectId } from "@wrongmath/core";
import { parseWrongNumbers } from "@wrongmath/core/manual";
import { countPdfPages } from "@wrongmath/core/pdfingest";
import {
  checkRequestContentLength,
  checkUploadCounts,
  readValidatedPdfs,
  readValidatedUploads,
  UPLOAD_LIMITS,
} from "@wrongmath/core/upload";

import { createBatch, createManualBatch, listBatchSummaries, type BatchMode } from "../../../lib/store";
import { ensureRecovered, enqueue } from "../../../lib/worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  await ensureRecovered();
  // 列表只回摘要：首页不渲染 wrong/explanations/log，完整数据由详情接口给
  const batches = await listBatchSummaries();
  // 学科入口各看各的：不传 subject 时保持旧行为（全部）
  const subject = new URL(request.url).searchParams.get("subject");
  if (subject !== null && !isSubjectId(subject)) {
    return NextResponse.json({ error: `未知学科：${subject}` }, { status: 400 });
  }
  const filtered =
    subject === null ? batches : batches.filter((batch) => (batch.subject ?? "math") === subject);
  return NextResponse.json({ batches: filtered });
}

export async function POST(request: Request) {
  // formData() 会把整个 multipart 请求体缓冲进内存；有 Content-Length 时先按请求体上限拒绝，
  // 不进入解析。无 Content-Length（chunked）仍走现有 file.size 校验（已知边界）。
  const tooLarge = checkRequestContentLength(request.headers.get("content-length"));
  if (tooLarge !== null) {
    return NextResponse.json({ error: tooLarge.error }, { status: tooLarge.status });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "请求不是 multipart/form-data" }, { status: 400 });
  }

  const rawMode = form.get("mode");
  const mode: BatchMode = rawMode === "ungraded" ? "ungraded" : rawMode === "manual" ? "manual" : "graded";

  const rawSubject = form.get("subject");
  if (rawSubject !== null && !isSubjectId(String(rawSubject))) {
    return NextResponse.json({ error: `未知学科：${String(rawSubject)}` }, { status: 400 });
  }
  const subject = rawSubject === null ? "math" : (String(rawSubject) as "math" | "english");

  const files = form.getAll("images").filter((f): f is File => f instanceof File);
  const pdfFiles = form.getAll("pdfs").filter((f): f is File => f instanceof File);

  if (mode === "manual") {
    return handleManual(form, pdfFiles, subject);
  }

  if (files.length === 0) {
    return NextResponse.json({ error: "没有收到图片" }, { status: 400 });
  }

  // 数量先算：原图 1–5 张，PDF 可选且必须与图片一一对应
  const countError = checkUploadCounts(files.length, pdfFiles.length);
  if (countError !== null) {
    return NextResponse.json({ error: countError }, { status: 400 });
  }
  if (pdfFiles.length > 0 && subject !== "english") {
    return NextResponse.json({ error: "只有英语批次可以上传擦除 PDF" }, { status: 400 });
  }

  // MIME 只做快速预筛；真正的格式/损坏/像素校验交给解码判断。
  const notImage = files.find((f) => !f.type.startsWith("image/"));
  if (notImage !== undefined) {
    return NextResponse.json({ error: `只支持图片，收到 ${notImage.name}（${notImage.type || "未知类型"}）` }, { status: 400 });
  }
  const notPdf = pdfFiles.find((f) => f.type !== "application/pdf");
  if (notPdf !== undefined) {
    return NextResponse.json({ error: `只支持 PDF，收到 ${notPdf.name}（${notPdf.type || "未知类型"}）` }, { status: 400 });
  }

  // 先在 file.size 层面拒绝「合并后超限」的请求（chunked 无 Content-Length 时 413 预检靠不住），
  // 再读字节；否则图片与 PDF 合计可能先整份进内存。
  const declaredBytes = [...files, ...pdfFiles].reduce((sum, file) => sum + file.size, 0);
  if (declaredBytes > UPLOAD_LIMITS.maxTotalBytes) {
    return NextResponse.json(
      { error: `原图 + PDF 总大小超过 ${Math.round(UPLOAD_LIMITS.maxTotalBytes / (1024 * 1024))} MiB 上限` },
      { status: 400 },
    );
  }

  // 再按 file.size 拒绝单个超限文件，然后逐个读取。
  const validated = await readValidatedUploads(files);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }
  const images = validated.images.map(({ name, buffer }) => ({ name, buffer }));

  const validatedPdfs = await readValidatedPdfs(pdfFiles);
  if (!validatedPdfs.ok) {
    return NextResponse.json({ error: validatedPdfs.error }, { status: 400 });
  }
  const pdfs = validatedPdfs.pdfs;

  const totalBytes =
    images.reduce((sum, image) => sum + image.buffer.byteLength, 0) +
    pdfs.reduce((sum, pdf) => sum + pdf.buffer.byteLength, 0);
  if (totalBytes > UPLOAD_LIMITS.maxTotalBytes) {
    return NextResponse.json(
      { error: `原图 + PDF 总大小超过 ${Math.round(UPLOAD_LIMITS.maxTotalBytes / (1024 * 1024))} MiB 上限` },
      { status: 400 },
    );
  }

  const rawFromPaper = form.get("fromPaper");
  if (rawFromPaper !== null && !/^[\w-]{1,64}$/.test(String(rawFromPaper))) {
    return NextResponse.json({ error: "来源卷子 id 不合法" }, { status: 400 });
  }
  const fromPaper = rawFromPaper === null ? undefined : String(rawFromPaper);

  const batch = await createBatch(images, mode, subject, fromPaper, pdfs);
  enqueue(batch.id);

  return NextResponse.json({ id: batch.id }, { status: 201 });
}

/** 按错题号整理：只接收擦除 PDF + 每页错题号，不自动判对错。 */
async function handleManual(form: FormData, pdfFiles: File[], subject: "math" | "english"): Promise<Response> {
  if (subject !== "english") {
    return NextResponse.json({ error: "只有英语支持按错题号整理" }, { status: 400 });
  }
  const images = form.getAll("images").filter((f): f is File => f instanceof File);
  if (images.length > 0) {
    return NextResponse.json({ error: "按错题号整理只需要上传擦除 PDF，不需要卷子照片" }, { status: 400 });
  }
  if (pdfFiles.length === 0) {
    return NextResponse.json({ error: "按错题号整理需要上传手写擦除 PDF" }, { status: 400 });
  }
  if (pdfFiles.length > UPLOAD_LIMITS.maxPdfs) {
    return NextResponse.json({ error: `一次最多 ${UPLOAD_LIMITS.maxPdfs} 个 PDF，现在选了 ${pdfFiles.length} 个` }, { status: 400 });
  }
  const notPdf = pdfFiles.find((f) => f.type !== "application/pdf");
  if (notPdf !== undefined) {
    return NextResponse.json({ error: `只支持 PDF，收到 ${notPdf.name}（${notPdf.type || "未知类型"}）` }, { status: 400 });
  }

  let parsed: ReturnType<typeof parseWrongNumbers>;
  try {
    parsed = parseWrongNumbers(String(form.get("wrongNos") ?? ""));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }

  const declaredBytes = pdfFiles.reduce((sum, file) => sum + file.size, 0);
  if (declaredBytes > UPLOAD_LIMITS.maxTotalBytes) {
    return NextResponse.json(
      { error: `PDF 总大小超过 ${Math.round(UPLOAD_LIMITS.maxTotalBytes / (1024 * 1024))} MiB 上限` },
      { status: 400 },
    );
  }
  const validatedPdfs = await readValidatedPdfs(pdfFiles);
  if (!validatedPdfs.ok) {
    return NextResponse.json({ error: validatedPdfs.error }, { status: 400 });
  }
  const pdfs = validatedPdfs.pdfs;
  const totalBytes = pdfs.reduce((sum, pdf) => sum + pdf.buffer.byteLength, 0);
  if (totalBytes > UPLOAD_LIMITS.maxTotalBytes) {
    return NextResponse.json(
      { error: `PDF 总大小超过 ${Math.round(UPLOAD_LIMITS.maxTotalBytes / (1024 * 1024))} MiB 上限` },
      { status: 400 },
    );
  }

  const dir = await mkdtemp(join(tmpdir(), "wrongmath-manual-"));
  try {
    const pageCounts: number[] = [];
    for (const [index, pdf] of pdfs.entries()) {
      const filePath = join(dir, `${index}.pdf`);
      await writeFile(filePath, pdf.buffer);
      pageCounts.push(await countPdfPages(filePath));
    }
    const totalPages = pageCounts.reduce((sum, count) => sum + count, 0);
    if (totalPages < 1) throw new Error("PDF 没有页面");
    const wrongByPage = new Map<number, string[]>();
    for (const entry of parsed) {
      if (entry.page > totalPages) {
        return NextResponse.json(
          { error: `错题号里写了第 ${entry.page} 页，但 PDF 共 ${totalPages} 页` },
          { status: 400 },
        );
      }
      wrongByPage.set(entry.page, entry.numbers);
    }
    const batch = await createManualBatch(pdfs, pageCounts, wrongByPage, subject);
    enqueue(batch.id);
    return NextResponse.json({ id: batch.id }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
