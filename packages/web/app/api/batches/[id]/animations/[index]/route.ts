import { NextResponse } from "next/server";

import { ensureAnimation } from "../../../../../../lib/animations";
import { assertBatchId, getBatch } from "../../../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 按题生成讲解动画。
 *
 * 已经生成过就直接返回缓存（`cached:true`），`?refresh=1` 强制重生成。
 * 生成要 12–20 秒，所以这是"点开才算"的按需接口，不在批次处理时预生成。
 */
export async function POST(request: Request, { params }: { params: { id: string; index: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }
  if (!/^\d{1,3}$/.test(params.index)) {
    return NextResponse.json({ error: "非法题号" }, { status: 400 });
  }

  assertBatchId(params.id);

  // 批次还在跑的时候 wrong 列表还不是最终态，生成出来的动画可能对不上题
  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });
  if (batch.status === "queued" || batch.status === "processing") {
    return NextResponse.json({ error: "批次还在处理中，跑完才能生成动画" }, { status: 409 });
  }

  const url = new URL(request.url);
  const refresh = url.searchParams.get("refresh") === "1";

  const result = await ensureAnimation(params.id, Number(params.index), { refresh });
  if (result.error !== undefined) {
    const status = result.error === "批次不存在" ? 404 : result.error === "题号超出范围" ? 400 : 502;
    return NextResponse.json({ error: result.error }, { status });
  }

  return NextResponse.json({ animation: result.animation, cached: result.cached });
}
