import { NextResponse } from "next/server";

import { ensureRecovered } from "../../../../lib/worker";
import { loadBank, removeFromBank, restoreToBank, saveBank, withBankLock } from "../../../../lib/bank";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 软删 / 复原 / 彻底删除 题库条目（只影响题库副本，不动原批次） */
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  await ensureRecovered();

  let body: { action?: unknown };
  try {
    body = (await request.json()) as { action?: unknown };
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (body.action !== "remove" && body.action !== "restore") {
    return NextResponse.json({ error: "action 只能是 remove 或 restore" }, { status: 400 });
  }

  const found = await withBankLock(async () => {
    const items = await loadBank();
    if (!items.some((item) => item.id === params.id)) return false;

    const next =
      body.action === "remove"
        ? removeFromBank(items, params.id, new Date().toISOString())
        : restoreToBank(items, params.id);
    await saveBank(next);
    return true;
  });
  if (!found) return NextResponse.json({ error: "题库里没有这道题" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  await ensureRecovered();

  const found = await withBankLock(async () => {
    const items = await loadBank();
    if (!items.some((item) => item.id === params.id)) return false;
    await saveBank(items.filter((item) => item.id !== params.id));
    return true;
  });
  if (!found) return NextResponse.json({ error: "题库里没有这道题" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
