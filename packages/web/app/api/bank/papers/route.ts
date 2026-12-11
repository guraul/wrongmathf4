import { NextResponse } from "next/server";

import { ensureRecovered } from "../../../../lib/worker";
import { loadBank, markAsked, saveBank, withBankLock } from "../../../../lib/bank";
import { buildBankPaper, makeBatchId } from "../../../../lib/bank-paper";
import { saveBatch, writeWorksheet } from "../../../../lib/store";
import { renderBatch } from "@wrongmath/core/pipeline";
import { getSubjectProfile, isSubjectId } from "@wrongmath/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 从错题库组卷：勾选的题库条目 → 一个 kind=bank-paper 的批次（可直接打印 PDF）。
 * 请求体：{ subject, ids: string[] }
 */
export async function POST(request: Request) {
  await ensureRecovered();

  let body: { subject?: unknown; ids?: unknown };
  try {
    body = (await request.json()) as { subject?: unknown; ids?: unknown };
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const subject = typeof body.subject === "string" && isSubjectId(body.subject) ? body.subject : null;
  if (subject === null) return NextResponse.json({ error: "学科不合法" }, { status: 400 });
  if (!Array.isArray(body.ids) || body.ids.length === 0) {
    return NextResponse.json({ error: "请先勾选题目" }, { status: 400 });
  }
  if (body.ids.length > 60) return NextResponse.json({ error: "一次最多组 60 道" }, { status: 400 });
  if (body.ids.some((id) => typeof id !== "string")) {
    return NextResponse.json({ error: "题目 id 不合法" }, { status: 400 });
  }

  const wanted = new Set(body.ids as string[]);
  const bank = await loadBank();
  const picked = bank.filter((item) => wanted.has(item.id) && item.status === "active" && item.subject === subject);
  if (picked.length === 0) return NextResponse.json({ error: "勾选的题不在题库里（或已删除）" }, { status: 400 });
  if (picked.length !== wanted.size) {
    return NextResponse.json(
      { error: `有 ${wanted.size - picked.length} 道题不可用（已删除或学科不符），请刷新后重试` },
      { status: 409 },
    );
  }

  const now = new Date();
  const record = buildBankPaper(makeBatchId(now), picked, now);
  await saveBatch(record);

  const profile = getSubjectProfile(record.subject);
  await writeWorksheet(
    record.id,
    renderBatch(record.wrong, {
      subtitle: record.createdAt.slice(0, 10),
      title: `${profile.label} 错题（错题库组卷）`,
      subject: profile.id,
    }),
  );

  // 重新读盘再累加：组卷请求与入库/回写并发时，不能拿旧数组整体覆盖
  await withBankLock(async () => {
    const fresh = await loadBank();
    await saveBank(markAsked(fresh, picked.map((item) => item.id)));
  });

  return NextResponse.json({ batchId: record.id, count: picked.length });
}
