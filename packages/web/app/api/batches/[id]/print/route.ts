import { NextResponse } from "next/server";

import { readFile } from "node:fs/promises";

import { getBatch, loadEnvFromCandidates, worksheetPath } from "../../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 直接把复刻卷打到局域网打印机。
 *
 * 用户系统里没配打印机，浏览器打印对话框只能"另存为 PDF"，所以走服务端：
 * 把卷子 URL 交给打印代理（跑在有 Chrome 的那台机器上）渲染成 JPEG 再发 IPP。
 *
 * 代理地址用 `WM_PRINT_AGENT` 配置（如 http://192.168.0.104:19500）。
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });
  if (batch.wrong.length === 0) return NextResponse.json({ error: "这个批次还没有可打印的卷子" }, { status: 409 });

  // 这个路由直接读 process.env，必须先自己加载 .env（部署时 cwd 不确定）
  loadEnvFromCandidates();
  const agent = process.env.WM_PRINT_AGENT?.trim();
  if (agent === undefined || agent === "") {
    return NextResponse.json(
      { error: "还没配置打印代理（WM_PRINT_AGENT），可以在 Mac 上运行 scripts/print-agent/server.mjs" },
      { status: 503 },
    );
  }

  const dry = new URL(request.url).searchParams.get("dry") === "1";
  let html: string;
  try {
    // 直接把卷子 HTML 内容交给代理：传 URL 会让代理依赖"能访问到 app"，
    // 地址不对时 Chrome 打开错误页（正好 1 页），结果打出一页错误页。
    html = await readFile(worksheetPath(params.id), "utf8");
  } catch {
    return NextResponse.json({ error: "还没有生成复刻卷" }, { status: 404 });
  }

  try {
    const response = await fetch(`${agent.replace(/\/$/, "")}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ html, dry }),
      signal: AbortSignal.timeout(300_000),
    });
    const data = (await response.json()) as {
      pages?: number;
      jobs?: unknown[];
      accepted?: boolean;
      error?: string;
    };
    if (!response.ok) {
      return NextResponse.json({ error: data.error ?? `打印代理返回 ${response.status}` }, { status: 502 });
    }
    // 代理收下后立即返回（打印在后台逐页进行，一页约 1 分钟）
    return NextResponse.json({ pages: data.pages ?? 0, jobs: data.jobs ?? [], accepted: data.accepted === true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `连不上打印代理（${agent}）：${message}。确认 Mac 上代理在跑，且同一 WiFi` },
      { status: 503 },
    );
  }
}
