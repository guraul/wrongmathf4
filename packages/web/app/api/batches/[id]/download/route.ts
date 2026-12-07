import { readFile } from "node:fs/promises";

import { NextResponse } from "next/server";

import { tokens } from "../../../../../lib/ui";
import { getBatch, worksheetPath } from "../../../../../lib/store";
import { renderBatch } from "@wrongmath/core/pipeline";
import { getSubjectProfile } from "@wrongmath/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 打印按钮：hover 效果靠 CSS，点击直接调起系统打印 */
const PRINT_BUTTON = '<button type="button" class="print-fab" onclick="window.print()">打印（A4）</button>';

const PRINT_CSS = `.print-fab { position: fixed; top: 14px; right: 14px; z-index: 10; padding: 9px 18px; border-radius: 999px; border: 1px solid ${tokens.color.primary}; background: ${tokens.color.primary}; color: ${tokens.color.onPrimary}; font-size: 14px; cursor: pointer; box-shadow: ${tokens.shadow.md}; }
.print-fab:hover { background: ${tokens.color.primaryHover}; }
@media print { .print-fab { display: none; } }`;

/** 旧批次没有这段脚本：?print=1 自动打印、?embed=1 隐藏按钮 */
const PRINT_SCRIPT = `<script>(function () {
  var params = new URLSearchParams(location.search);
  if (params.get("embed") === "1") { var fab = document.querySelector(".print-fab"); if (fab) fab.remove(); return; }
  if (params.get("print") === "1") window.print();
})();</script>`;

/**
 * 旧批次的复刻卷是加按钮之前渲染的，页面上就没有打印入口。
 * 这里兜底注入一次（幂等）：已有按钮的新批次原样返回，不会插重复。
 */
function withPrintButton(html: string): string {
  if (html.includes('class="print-fab"')) {
    // 新批次已带按钮；旧版本可能只有按钮没有脚本，补一下脚本
    return html.includes("URLSearchParams") ? html : html.replace("</body>", `${PRINT_SCRIPT}\n</body>`);
  }
  const withCss = html.includes("</style>") ? html.replace("</style>", `${PRINT_CSS}\n</style>`) : html;
  const withBody = withCss.includes("<body>") ? withCss.replace("<body>", `<body>\n${PRINT_BUTTON}`) : withCss;
  return withBody.includes("</body>") ? withBody.replace("</body>", `${PRINT_SCRIPT}\n</body>`) : withBody;
}

/** 嵌在批次页 iframe 里：脚本被禁，打印按钮是死的，直接返回不带按钮的版本 */
function withoutPrintButton(html: string): string {
  return html
    .replace(/<button type="button" class="print-fab"[^>]*>[^<]*<\/button>\s*/g, "")
    .replace(/<script>\s*\(function \(\) \{[\s\S]*?<\/script>\s*/g, "");
}

export async function GET(request: Request, { params }: { params: { id: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  // ?inline=1 时浏览器直接渲染（预览/打印用）；不带参数仍是下载，方便存档
  const search = new URL(request.url).searchParams;
  const inline = search.get("inline") === "1";
  const embed = search.get("embed") === "1";

  try {
    // 优先按当前代码重新渲染：排版规则（尤其英语卷）会随版本变，
    // 老批次存的 worksheet.html 是旧排版，直接用会让家长看到过期样式。
    const batch = await getBatch(params.id);
    let raw: string;
    if (batch !== null && batch.wrong.length > 0) {
      const profile = getSubjectProfile(batch.subject);
      raw = renderBatch(batch.wrong, {
        subtitle: batch.createdAt.slice(0, 10),
        title: `${profile.label} 错题`,
        subject: profile.id,
      });
    } else {
      raw = await readFile(worksheetPath(params.id), "utf8");
    }
    const html = embed ? withoutPrintButton(raw) : withPrintButton(raw);
    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": inline
          ? `inline; filename="wrongmath-${params.id}.html"`
          : `attachment; filename="wrongmath-${params.id}.html"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "还没有生成复刻卷" }, { status: 404 });
  }
}
