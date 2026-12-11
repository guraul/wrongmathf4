import { NextResponse } from "next/server";

import { isSubjectId } from "@wrongmath/core";
import {
  checkRequestContentLength,
  readValidatedUploads,
  UPLOAD_LIMITS,
} from "@wrongmath/core/upload";

import { createBatch, listBatchSummaries, type BatchMode } from "../../../lib/store";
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

  const files = form.getAll("images").filter((f): f is File => f instanceof File);

  if (files.length === 0) {
    return NextResponse.json({ error: "没有收到图片" }, { status: 400 });
  }

  if (files.length > UPLOAD_LIMITS.maxFiles) {
    return NextResponse.json(
      { error: `一次最多 ${UPLOAD_LIMITS.maxFiles} 张，收到 ${files.length} 张` },
      { status: 400 },
    );
  }

  // MIME 只做快速预筛；真正的格式/损坏/像素校验交给 readValidatedUploads 解码判断。
  const notImage = files.find((f) => !f.type.startsWith("image/"));
  if (notImage !== undefined) {
    return NextResponse.json({ error: `只支持图片，收到 ${notImage.name}（${notImage.type || "未知类型"}）` }, { status: 400 });
  }

  // 先按 file.size 拒绝超限文件，再逐张读取；避免把整批超限图先读进内存。
  const validated = await readValidatedUploads(files);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }
  const images = validated.images.map(({ name, buffer }) => ({ name, buffer }));

  const rawMode = form.get("mode");
  const mode: BatchMode = rawMode === "ungraded" ? "ungraded" : "graded";

  const rawSubject = form.get("subject");
  if (rawSubject !== null && !isSubjectId(String(rawSubject))) {
    return NextResponse.json({ error: `未知学科：${String(rawSubject)}` }, { status: 400 });
  }
  const subject = rawSubject === null ? "math" : (String(rawSubject) as "math" | "english");

  const rawFromPaper = form.get("fromPaper");
  if (rawFromPaper !== null && !/^[\w-]{1,64}$/.test(String(rawFromPaper))) {
    return NextResponse.json({ error: "来源卷子 id 不合法" }, { status: 400 });
  }
  const fromPaper = rawFromPaper === null ? undefined : String(rawFromPaper);

  const batch = await createBatch(images, mode, subject, fromPaper);
  enqueue(batch.id);

  return NextResponse.json({ id: batch.id }, { status: 201 });
}
