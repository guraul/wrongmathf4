#!/usr/bin/env node
/**
 * 打印代理：把网页卷子直接发给局域网打印机，绕过系统打印对话框。
 *
 * 链路（2026-12-03 实测可用）：
 *   HTML → Chrome headless --print-to-pdf → PyMuPDF 逐页转 JPEG@150dpi → ipptool Print-Job
 *
 * 为什么要代理：打印机只吃光栅（JPEG/PCL），不认 PDF；而手机端没有 Chrome，
 * 所以渲染放在这台有 Chrome 的 Mac 上，网页只要把 URL 丢过来。
 *
 * 运行：node scripts/print-agent/server.mjs
 * 环境变量：
 *   PORT          监听端口，默认 19500
 *   PRINTER_URI   IPP 地址，默认 ipp://192.168.0.106:631/ipp/print
 *   CHROME_PATH   Chrome 可执行文件，默认 macOS 路径
 */

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const PORT = Number(process.env.PORT ?? 19500);
const PRINTER_URI = process.env.PRINTER_URI ?? "ipp://192.168.0.106:631/ipp/print";
const CHROME_PATH =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** 打印机队列一次只收一页，串行跑避免把队列搞乱 */
let queue = Promise.resolve();
function serialize(task) {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

/** HTML → 单份 PDF（A4，无页眉页脚） */
async function htmlToPdf(url, pdfPath) {
  await run(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--no-pdf-header-footer",
      "--virtual-time-budget=5000",
      `--print-to-pdf=${pdfPath}`,
      url,
    ],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
  );
}

/** PDF → 每页一张 JPEG@150dpi（A4 正好 1240×1754） */
async function pdfToJpegs(pdfPath, outDir) {
  const script = `
import fitz, sys
doc = fitz.open(sys.argv[1])
for index, page in enumerate(doc):
    pix = page.get_pixmap(dpi=150)
    pix.save(f"{sys.argv[2]}/page-{index + 1}.jpg")
print(doc.page_count)
`;
  const { stdout } = await run("python3", ["-c", script, pdfPath, outDir], { timeout: 120_000 });
  return Number(stdout.trim());
}

/** 用 ipptool 发一页 */
async function printJpeg(jpegPath) {
  const jobFile = jpegPath.replace(/\.jpg$/, ".test");
  await writeFile(
    jobFile,
    `{
  OPERATION Print-Job
  GROUP operation-attributes-tag
  ATTR charset attributes-charset utf-8
  ATTR language attributes-natural-language en
  ATTR uri printer-uri ${PRINTER_URI}
  ATTR name requesting-user-name wrongmath
  ATTR mimeMediaType document-format image/jpeg
  FILE ${jpegPath}
}
`,
    "utf8",
  );
  const { stdout } = await run("ipptool", ["-tv", PRINTER_URI, jobFile], { timeout: 120_000 });
  const jobId = /job-id \(integer\) = (\d+)/.exec(stdout)?.[1] ?? null;
  if (!stdout.includes("successful-ok")) throw new Error(`打印机返回失败：${stdout.slice(0, 200)}`);
  return jobId;
}

async function printUrl(url) {
  const dir = await mkdtemp(join(tmpdir(), "wrongmath-print-"));
  try {
    const pdfPath = join(dir, "doc.pdf");
    await htmlToPdf(url, pdfPath);
    const pages = await pdfToJpegs(pdfPath, dir);
    const jobs = [];
    for (let index = 0; index < pages; index++) {
      jobs.push(await printJpeg(join(dir, `page-${index + 1}.jpg`)));
    }
    return { pages, jobs };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(payload);
}

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    sendJson(response, 200, { ok: true, printer: PRINTER_URI });
    return;
  }

  if (request.method !== "POST" || request.url !== "/print") {
    sendJson(response, 404, { error: "未知接口" });
    return;
  }

  let body = "";
  request.on("data", (chunk) => {
    body += chunk;
  });
  request.on("end", () => {
    void serialize(async () => {
      try {
        const parsed = JSON.parse(body || "{}");
        if (typeof parsed.url !== "string" || !parsed.url.startsWith("http")) {
          sendJson(response, 400, { error: "缺少 url" });
          return;
        }
        const started = Date.now();
        const result = await printUrl(parsed.url);
        sendJson(response, 200, { ...result, seconds: ((Date.now() - started) / 1000).toFixed(1) });
      } catch (error) {
        sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
      }
    });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[print-agent] 监听 :${PORT}，打印机 ${PRINTER_URI}`);
});
