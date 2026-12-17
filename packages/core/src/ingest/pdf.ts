import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * PDF 页 → PNG（「原图 + 擦除 PDF」英语管线用，issue #255）。
 *
 * 豆包爱学导出的擦除 PDF 没有文字层（就是 jsPDF 包了一张图），所以直接按页转图：
 * 150dpi 出的 A4 约 1240×1753，跟手机照片的行距比例稳定（实测缩放 ≈1.43），
 * 后面按大题局部对齐即可。
 *
 * 依赖系统的 poppler（`pdftoppm`）：服务器 / mi6 自带，macOS 需要 `brew install poppler`。
 * 找不到时抛清晰错误，由 worker 回退整页识别，不影响整批。
 */

export interface RasterizeOptions {
  /** 渲染 dpi，默认 150（与已验证的清晰度/对齐缩放匹配） */
  dpi?: number;
  /** pdftoppm 可执行文件，默认从 PATH 找；测试里可注入假实现 */
  bin?: string;
}

/** 找不到 poppler 时的提示：给出两个平台的安装方式，别让人猜 */
const POPPLER_HINT =
  "PDF 转图需要 poppler（pdftoppm）。安装方式：macOS `brew install poppler`，" +
  "Debian/Ubuntu `apt install poppler-utils`，Android/termux `pkg install poppler`。";

/**
 * 把 PDF 的第 `pageIndex` 页（从 1 开始，与 pdftoppm 的 -f/-l 一致）渲染成 PNG。
 *
 * 输出写到临时目录后读回 Buffer，并保证无论成功失败都清理临时文件。
 */
export async function rasterizePdfToPng(pdfPath: string, pageIndex: number, opts: RasterizeOptions = {}): Promise<Buffer> {
  if (!Number.isInteger(pageIndex) || pageIndex < 1) {
    throw new Error(`PDF 页号必须是从 1 开始的整数，收到 ${pageIndex}`);
  }
  const dpi = opts.dpi ?? 150;
  const bin = opts.bin ?? "pdftoppm";

  const dir = await mkdtemp(join(tmpdir(), "wrongmath-pdf-"));
  const prefix = join(dir, "page");
  try {
    await runPoppler(bin, ["-png", "-r", String(dpi), "-f", String(pageIndex), "-l", String(pageIndex), "-singlefile", pdfPath, prefix]);

    const output = `${prefix}.png`;
    const info = await stat(output).catch(() => null);
    if (info === null || info.size === 0) {
      throw new Error(`pdftoppm 没有产出 ${pageIndex} 页的图（${pdfPath}）`);
    }
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 读取 PDF 页数（`pdfinfo`，poppler 自带）；找不到 poppler 时给出安装提示。 */
export async function countPdfPages(pdfPath: string, opts: { bin?: string } = {}): Promise<number> {
  const bin = opts.bin ?? "pdfinfo";
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(bin, [pdfPath], { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => {
      errors.push(chunk);
      if (errors.length > 64) errors.shift();
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        reject(new Error(`找不到 ${bin}：${POPPLER_HINT}`));
        return;
      }
      reject(new Error(`调用 ${bin} 失败：${error.message}`));
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString("utf8"));
        return;
      }
      reject(new Error(`调用 ${bin} 失败（退出码 ${code ?? "null"}）：${Buffer.concat(errors).toString("utf8").trim().slice(0, 200)}`));
    });
  });
  const match = stdout.match(/^Pages:\s+(\d+)/m);
  if (match === null) throw new Error(`无法从 ${bin} 输出读取 PDF 页数（${pdfPath}）`);
  return Number(match[1]);
}

/** 跑 pdftoppm；区分「没装」和「渲染失败」，错误信息都带上 stderr 尾巴 */
function runPoppler(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    const errors: Buffer[] = [];

    child.stderr?.on("data", (chunk: Buffer) => {
      errors.push(chunk);
      // 正常渲染不会刷屏，兜一层上限避免异常输出吃内存
      if (errors.length > 64) errors.shift();
    });

    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        reject(new Error(`找不到 ${bin}：${POPPLER_HINT}`));
        return;
      }
      reject(new Error(`调用 ${bin} 失败：${error.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = Buffer.concat(errors).toString("utf8").trim().slice(-300);
      reject(new Error(`${bin} 退出码 ${code ?? "未知"}${detail === "" ? "" : `：${detail}`}`));
    });
  });
}
