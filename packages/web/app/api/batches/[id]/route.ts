import { NextResponse } from "next/server";

import { ensureRecovered } from "../../../../lib/worker";

import { assertBatchId, deleteBatch, getBatch } from "../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  await ensureRecovered();
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });

  return NextResponse.json({ batch });
}

/**
 * 删除批次。
 *
 * 会连原图、复刻卷、讲解一起删掉，不可恢复；前端必须先二次确认。
 */
export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });

  // 处理中的批次正被 worker 写：删了会被 saveBatch 重建出残缺目录，等它跑完再删
  if (batch.status === "queued" || batch.status === "processing") {
    return NextResponse.json({ error: "批次正在处理中，等它跑完再删" }, { status: 409 });
  }

  await deleteBatch(params.id);
  return NextResponse.json({ ok: true });
}
