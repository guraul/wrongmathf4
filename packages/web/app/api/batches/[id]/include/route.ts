import { NextResponse } from "next/server";

import { applyIncluded } from "../../../../../lib/include";
import { getBatch, updateBatch, writeWorksheet, type BatchRecord } from "../../../../../lib/store";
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

  // 先做一次只读检查：处理中的批次直接 409，别让请求在写锁上干等整批跑完
  const snapshot = await getBatch(params.id);
  if (snapshot === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });
  if (snapshot.status === "queued" || snapshot.status === "processing") {
    return NextResponse.json({ error: "批次还在处理中，等它跑完再确认" }, { status: 409 });
  }

  let body: { indices?: unknown };
  try {
    body = (await request.json()) as { indices?: unknown };
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  type Outcome =
    | { ok: true; batch: BatchRecord; worksheetError: string | null }
    | { ok: false; error: string; status: number };

  const outcome = await updateBatch<Outcome>(params.id, async (batch) => {
    if (batch.status === "queued" || batch.status === "processing") {
      return { ok: false, error: "批次还在处理中，等它跑完再确认", status: 409 };
    }

    const applied = applyIncluded(batch, body.indices);
    if (!applied.ok) return applied;

    // 复刻卷也放在锁内重写：两个确认请求并发时，后写的那份不能基于旧 wrong 列表
    let worksheetError: string | null = null;
    try {
      const profile = getSubjectProfile(applied.batch.subject);
      await writeWorksheet(
        applied.batch.id,
        renderBatch(applied.batch.wrong, {
          subtitle: new Date().toISOString().slice(0, 10),
          title: `${profile.label} 错题`,
          subject: profile.id,
        }),
      );
    } catch (error) {
      worksheetError = (error as Error).message;
    }

    return { ok: true, batch: applied.batch, worksheetError };
  });

  if (outcome === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });
  if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  if (outcome.worksheetError !== null) {
    return NextResponse.json(
      { error: `题目已记为错题，但复刻卷重新生成失败：${outcome.worksheetError}` },
      { status: 500 },
    );
  }

  return NextResponse.json({ batch: outcome.batch });
}
