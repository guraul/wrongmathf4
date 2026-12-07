import { NextResponse } from "next/server";

import { renderWorksheetPdf } from "@wrongmath/core/pdf";
import { getSubjectProfile } from "@wrongmath/core";

import { getBatch } from "../../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 生成复刻卷 PDF。
 *
 * 纯代码排版（PDFKit + 系统中文 TTF），不依赖浏览器与打印机：
 * 手机点一下就能下载，不弹打印对话框。
 */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });
  if (batch.wrong.length === 0) return NextResponse.json({ error: "这个批次没有错题" }, { status: 409 });

  try {
    const day = batch.createdAt.slice(0, 10);
    const title = `${getSubjectProfile(batch.subject ?? "math").label} 错题`;
    const pdf = await renderWorksheetPdf(batch.wrong, { subtitle: day, notes: batch.excluded ?? [], title, subject: getSubjectProfile(batch.subject).id });
    const body = new Uint8Array(pdf);
    return new NextResponse(body, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="wrongmath-${params.id}.pdf"`,
        "Content-Length": String(pdf.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
