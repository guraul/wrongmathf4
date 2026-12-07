import { NextResponse } from "next/server";

import { applyIncluded } from "../../../../../lib/include";
import { getBatch, saveBatch, writeWorksheet } from "../../../../../lib/store";
import { renderBatch } from "@wrongmath/core/pipeline";
import { getSubjectProfile } from "@wrongmath/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 把「疑似错题」里勾选的题加进复刻卷。
 *
 * 英语批次的自动判错不稳（视觉模型分不清学生黑笔与老师红笔订正），
 * 所以批次页把「老师有标记但系统没判错」的题列成候选，由家长勾选确认。
 * 请求体：{ indices: number[] } —— batch.excluded 的下标。
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });
  if (batch.status === "queued" || batch.status === "processing") {
    return NextResponse.json({ error: "批次还在处理中，等它跑完再确认" }, { status: 409 });
  }

  let body: { indices?: unknown };
  try {
    body = (await request.json()) as { indices?: unknown };
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const applied = applyIncluded(batch, body.indices);
  if (!applied.ok) return NextResponse.json({ error: applied.error }, { status: applied.status });
  await saveBatch(applied.batch);

  try {
    const title = `${getSubjectProfile(applied.batch.subject).label} 错题`;
    await writeWorksheet(
      applied.batch.id,
      renderBatch(applied.batch.wrong, { subtitle: new Date().toISOString().slice(0, 10), title, subject: getSubjectProfile(applied.batch.subject).id }),
    );
  } catch (error) {
    return NextResponse.json(
      { error: `题目已记为错题，但复刻卷重新生成失败：${(error as Error).message}` },
      { status: 500 },
    );
  }

  return NextResponse.json({ batch: applied.batch });
}
