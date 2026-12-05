import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

import { NextResponse } from "next/server";

import { batchDir, getBatch } from "../../../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

/**
 * 取批次里的原图（家长上传的卷子照片）。
 *
 * 只允许取 `batch.pages[].file` 里登记过的文件名：这个白名单同时挡住了
 * `../` 之类的路径穿越，比在 URL 上做字符串过滤可靠。
 */
export async function GET(_request: Request, { params }: { params: { id: string; name: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });

  // Next 已经对动态段做过一次解码，这里不再 decodeURIComponent：
  // 双重解码在遇到畸形百分号时会抛 URIError，把「没有这张图」变成 500。
  const name = params.name;
  const allowed = batch.pages.some((page) => page.file === name);
  if (!allowed) return NextResponse.json({ error: "没有这张图" }, { status: 404 });

  const contentType = CONTENT_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";

  try {
    const body = await readFile(join(batchDir(params.id), "images", name));
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": contentType,
        // 文件名带序号，内容不会变，可以长缓存
        "Cache-Control": "private, max-age=31536000, immutable",
        "Content-Length": String(body.length),
      },
    });
  } catch {
    return NextResponse.json({ error: "图片文件丢了" }, { status: 404 });
  }
}
