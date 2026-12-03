import { readFile } from "node:fs/promises";

import { NextResponse } from "next/server";

import { answersSheetPath, worksheetPath } from "../../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: { id: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  // ?inline=1 时浏览器直接渲染（预览/打印用）；不带参数仍是下载，方便存档
  const search = new URL(request.url).searchParams;
  const inline = search.get("inline") === "1";
  // ?answers=1 出家长版（卷子 + 卷末答案页）
  const withAnswers = search.get("answers") === "1";

  try {
    const html = await readFile(withAnswers ? answersSheetPath(params.id) : worksheetPath(params.id), "utf8");
    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": inline
          ? `inline; filename="wrongmath-${params.id}${withAnswers ? "-answers" : ""}.html"`
          : `attachment; filename="wrongmath-${params.id}${withAnswers ? "-answers" : ""}.html"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "还没有生成复刻卷" }, { status: 404 });
  }
}
