import { NextResponse } from "next/server";

import { renderChordAnimation } from "@wrongmath/core";

import { tokens } from "../../../../../../../lib/ui";
import { getBatch } from "../../../../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 弦图动画：直接用 2026-12-03 手调的那版模板渲染，不调模型。
 *
 * 几何参数取自题目的 chord 图形（legA/legB/unit），所以画面、字幕、进度天然一致；
 * 没有 chord 图形的题返回 404，页面自动退回模型生成的分镜版。
 */
export async function GET(_request: Request, { params }: { params: { id: string; index: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }
  const index = Number(params.index);
  if (!Number.isInteger(index) || index < 0) {
    return NextResponse.json({ error: "非法题号" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });

  const question = batch.wrong[index];
  if (question === undefined) return NextResponse.json({ error: "题号超出范围" }, { status: 404 });

  const chord = (question.figures ?? []).find((figure) => figure.type === "chord");
  if (chord === undefined || chord.type !== "chord") {
    return NextResponse.json({ error: "这道题没有弦图，用分镜版动画" }, { status: 404 });
  }

  let html: string;
  try {
    html = renderChordAnimation({
      legA: Number(chord.legA),
      legB: Number(chord.legB),
      unit: chord.unit,
      heading: `第 ${index + 1} 题 · 拼一拼，算一算`,
      meta: question.stem,
    });
  } catch (error) {
    // 参数不支持（如边长不是整数）时给一页可读提示，别让 iframe 里显示裸 JSON
    const message = (error as Error).message;
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>这道题暂时没有弦图动画</title>
<style>body{margin:0;padding:28px;font-family:${tokens.font.family.sans};color:${tokens.color.text};background:${tokens.color.infoSoft}}
h1{font-size:17px;margin:0 0 8px}p{margin:0;color:${tokens.color.textSecondary};font-size:14px;line-height:1.7}</style></head>
<body><h1>这道题的图形参数做不了弦图动画</h1><p>${message.replace(/</g, "&lt;")}</p></body></html>`;
    return new NextResponse(html, {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  return new NextResponse(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
