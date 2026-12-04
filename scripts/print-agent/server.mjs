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

import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 把入参变成 Chrome 能打开的目标：优先本机文件，其次调试用的 url */
async function resolveSource(input, workDir) {
  if (typeof input.html === "string" && input.html.length > 100) {
    const htmlPath = join(workDir, "doc.html");
    await writeFile(htmlPath, input.html, "utf8");
    return `file://${encodeURI(htmlPath)}`;
  }
  if (typeof input.url === "string" && input.url.startsWith("http")) return input.url;
  throw new Error("缺少 html（或调试用 url）");
}

/** 体检：页数与文本量；顺带识别 Chrome 错误页 */
async function pdfTextProbe(pdfPath) {
  const script = `
import fitz, sys, json
doc = fitz.open(sys.argv[1])
text = "".join(page.get_text() for page in doc)
print(json.dumps({"pages": doc.page_count, "chars": len(text.strip()),
                  "looksLikeError": ("ERR_" in text) or ("This site can" in text)}))
`;
  const { stdout } = await run("python3", ["-c", script, pdfPath], { timeout: 60_000 });
  const probe = JSON.parse(stdout.trim());
  probe.pages = Number(probe.pages);
  return probe;
}

/**
 * HTML → 单份 PDF（A4，无页眉页脚）。
 *
 * Chrome 生成完 PDF 后**不会自己退出**（无头模式下尤其如此），所以不能用 execFile 等它结束：
 * 改成 spawn + 轮询文件，文件出现且大小稳定就主动 kill。
 * 用独立 `--user-data-dir`：和本机其它 Chrome 抢默认 profile 会渲染出残缺页（实测只出 1 页）。
 */
async function htmlToPdf(url, pdfPath, workDir) {
  const child = spawn(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      `--user-data-dir=${join(workDir, "chrome-profile")}`,
      "--no-pdf-header-footer",
      "--virtual-time-budget=5000",
      `--print-to-pdf=${pdfPath}`,
      url,
    ],
    { stdio: "ignore" },
  );

  try {
    const deadline = Date.now() + 120_000;
    let lastSize = 0;
    while (Date.now() < deadline) {
      await sleep(400);
      try {
        const size = (await stat(pdfPath)).size;
        // 连续两次大小一致且大于 1KB，认为写完
        if (size > 1024 && size === lastSize) return;
        lastSize = size;
      } catch {
        // 文件还没出现，继续等
      }
      if (child.exitCode !== null && child.exitCode !== 0) {
        throw new Error(`Chrome 渲染失败（exit ${child.exitCode}）`);
      }
    }
    throw new Error("Chrome 渲染超时，没有生成 PDF");
  } finally {
    child.kill("SIGKILL");
  }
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

/** 打印机是否空闲（没排队任务） */
async function printerIdle() {
  try {
    const { stdout } = await run("ipptool", ["-t", PRINTER_URI, "get-printer-attributes.test"], {
      timeout: 15_000,
    });
    const state = /printer-state \(enum\) = (\w+)/.exec(stdout)?.[1];
    const queued = /queued-job-count \(integer\) = (\d+)/.exec(stdout)?.[1];
    return state === "idle" && (queued === undefined || queued === "0");
  } catch {
    return false;
  }
}

/** 等打印机把上一页吃完：连发多页时不等会被拒（2026-12-03 实测 server-error-busy） */
async function waitPrinterIdle(maxMs = 90_000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (await printerIdle()) return;
    await sleep(1500);
  }
}

/** 用 ipptool 发一页（失败先等空闲再重试一次） */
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
  let lastError = "";
  // 打印机走 WiFi，从省电唤醒时连接偶发失败；execFile 非零退出也必须重试，
  // 否则第一页失败就整个放弃（2026-12-04 实测："Operation now in progress"）。
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const { stdout } = await run("ipptool", ["-T", "30", "-tv", PRINTER_URI, jobFile], {
        timeout: 120_000,
      });
      if (stdout.includes("successful-ok")) {
        return /job-id \(integer\) = (\d+)/.exec(stdout)?.[1] ?? null;
      }
      lastError = stdout.replace(/\s+/g, " ").slice(0, 200);
    } catch (error) {
      const stderr = typeof error === "object" && error !== null && "stderr" in error ? String(error.stderr) : "";
      lastError = (stderr || (error instanceof Error ? error.message : String(error))).replace(/\s+/g, " ").slice(0, 200);
    }
    console.log(`[print-agent] 第 ${attempt} 次发送失败，等打印机后重试：${lastError}`);
    if (attempt < 3) await waitPrinterIdle();
  }
  throw new Error(`打印机发送失败（已重试 3 次）：${lastError}`);
}

/**
 * 渲染并（可选）打印。
 *
 * 优先吃 `html` 字符串：写到临时文件用 `file://` 渲染，完全不依赖网络地址——
 * 之前传 URL 时，代理访问不到的地址会被 Chrome 打开成错误页（正好 1 页），
 * 结果"成功"打出一页错误页。
 */
async function renderAndPrint(input, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "wrongmath-print-"));
  const cleanup = () => rm(dir, { recursive: true, force: true });

  try {
    const pdfPath = join(dir, "doc.pdf");
    const source = await resolveSource(input, dir);
    await htmlToPdf(source, pdfPath, dir);

    // 打印前体检：错误页/空白页不送纸（这是上次"打出 1 页错误页"的兜底）
    const probe = await pdfTextProbe(pdfPath);
    if (probe.chars < 10 || probe.looksLikeError) {
      throw new Error(`渲染结果不像卷子（${probe.chars} 字符），已拒绝打印以免浪费纸`);
    }

    const pages = await pdfToJpegs(pdfPath, dir);
    if (pages < 1) throw new Error("渲染出来的 PDF 没有页面");

    // dry：只渲染不出纸，用来自检（不浪费纸）
    if (options.dry === true) {
      await cleanup();
      return { pages, jobs: [], dry: true, chars: probe.chars };
    }

    const sendPages = async (jobList) => {
      for (let index = 0; index < pages; index++) {
        await waitPrinterIdle();
        jobList.push(await printJpeg(join(dir, `page-${index + 1}.jpg`)));
      }
    };

    if (options.wait === true) {
      const jobs = [];
      await sendPages(jobs);
      await cleanup();
      return { pages, jobs };
    }

    // 打印机一页要 1 分多钟，逐页等完网页会挂 5 分钟——先回报"已收到"，发纸在后台跑
    const jobs = [];
    void sendPages(jobs)
      .then(() => console.log(`[print-agent] 已发完 ${pages} 页：${jobs.join(",")}`))
      .catch((error) => console.error("[print-agent] 后台打印失败", error))
      .finally(cleanup);

    return { pages, jobs, accepted: true };
  } catch (error) {
    await cleanup();
    throw error;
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

  // 必须按 Buffer 收：按字符串拼会在 64KB chunk 边界把中文切成乱码（U+FFFD）
  const MAX_BODY = 20 * 1024 * 1024;
  const chunks = [];
  let received = 0;
  let tooLarge = false;

  request.on("data", (chunk) => {
    received += chunk.length;
    if (received > MAX_BODY) {
      tooLarge = true;
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on("end", () => {
    if (tooLarge) {
      sendJson(response, 413, { error: "请求体超过 20MB" });
      return;
    }
    const body = Buffer.concat(chunks).toString("utf8");
    void serialize(async () => {
      try {
        const parsed = JSON.parse(body || "{}");
        const hasHtml = typeof parsed.html === "string" && parsed.html.length > 100;
        const hasUrl = typeof parsed.url === "string" && parsed.url.startsWith("http");
        if (!hasHtml && !hasUrl) {
          sendJson(response, 400, { error: "缺少 html（或调试用 url）" });
          return;
        }
        const started = Date.now();
        const result = await renderAndPrint(parsed, { dry: parsed.dry === true, wait: parsed.wait === true });
        delete result.dir;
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
