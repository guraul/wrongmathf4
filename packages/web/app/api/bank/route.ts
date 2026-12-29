import { NextResponse } from "next/server";

import { ensureRecovered } from "../../../lib/worker";
import { getBatch } from "../../../lib/store";
import { addToBank, loadBank, resolveExtraQuestions, saveBank, toBankItem, withBankLock } from "../../../lib/bank";
import { getSubjectProfile, isSubjectId, type Question } from "@wrongmath/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 题库列表：缺省只给 active；`?include=all` 连软删的一起给（复原用） */
export async function GET(request: Request) {
  await ensureRecovered();
  const search = new URL(request.url).searchParams;
  const subjectParam = search.get("subject");
  const include = search.get("include") === "all";

  const subject = subjectParam === null ? null : isSubjectId(subjectParam) ? subjectParam : undefined;
  if (subject === undefined) return NextResponse.json({ error: "学科不合法" }, { status: 400 });

  let items = await loadBank();
  if (subject !== null) items = items.filter((item) => item.subject === subject);
  if (!include) items = items.filter((item) => item.status === "active");

  return NextResponse.json({ items });
}

/**
 * 把批次的错题加入题库。
 *
 * 请求体：{ batchId: string, indices?: number[] }
 * indices 缺省 = 该批次全部错题；重复加入靠 dedupeKey 去重。
 */
export async function POST(request: Request) {
  await ensureRecovered();

  let body: { batchId?: unknown; indices?: unknown; extra?: unknown };
  try {
    body = (await request.json()) as { batchId?: unknown; indices?: unknown; extra?: unknown };
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const batchId = body.batchId;
  if (typeof batchId !== "string" || !/^[\w-]{1,64}$/.test(batchId)) {
    return NextResponse.json({ error: "批次 id 不合法" }, { status: 400 });
  }

  const batch = await getBatch(batchId);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });

  const hasExtra = body.extra !== undefined;
  let extraQuestions: Question[] = [];
  if (hasExtra) {
    const resolved = resolveExtraQuestions(batch.allQuestions, body.extra);
    if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: 400 });
    extraQuestions = resolved.questions;
  }

  const rawIndices = body.indices;
  if (rawIndices !== undefined && !Array.isArray(rawIndices)) {
    return NextResponse.json({ error: "indices 必须是数组" }, { status: 400 });
  }
  const indices: number[] =
    rawIndices === undefined ? (hasExtra ? [] : batch.wrong.map((_, index) => index)) : rawIndices;
  for (const index of indices) {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= batch.wrong.length) {
      return NextResponse.json({ error: "题目下标不合法" }, { status: 400 });
    }
  }
  if (indices.length === 0 && extraQuestions.length === 0) {
    return NextResponse.json({ error: "没有可加入题库的题目" }, { status: 400 });
  }

  const now = new Date().toISOString();
  const subject = getSubjectProfile(batch.subject).id;
  const incoming = [
    ...indices.map((index) => {
      const question = batch.wrong[index] as (typeof batch.wrong)[number];
      return toBankItem(question, { subject, batchId, now });
    }),
    ...extraQuestions.map((question) => toBankItem(question, { subject, batchId, now })),
  ];

  const result = await withBankLock(async () => {
    const current = await loadBank();
    const merged = addToBank(current, incoming);
    await saveBank(merged.items);
    return merged;
  });

  return NextResponse.json({
    added: result.added.length,
    skipped: result.skipped,
    restored: result.restored,
    total: result.items.filter((item) => item.status === "active").length,
  });
}
