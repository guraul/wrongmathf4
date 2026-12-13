import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { rasterizePdfToPng } from "../src/ingest/pdf.js";

/** 假 pdftoppm：把收到的参数写进最后一个参数 + .png，便于核对命令行 */
async function fakePoppler(dir: string): Promise<string> {
  const bin = join(dir, "fake-pdftoppm.sh");
  await writeFile(
    bin,
    [
      "#!/bin/sh",
      'out=""',
      'for a in "$@"; do out="$a"; done',
      'printf "%s\\n" "$@" > "$out.png"',
    ].join("\n"),
    { mode: 0o755 },
  );
  return bin;
}

describe("PDF 页转图", () => {
  it("找不到 pdftoppm 时抛清晰错误（带安装提示）", async () => {
    await expect(
      rasterizePdfToPng("/tmp/whatever.pdf", 1, { bin: "wrongmath-pdftoppm-not-installed" }),
    ).rejects.toThrow(/pdftoppm/);
    await expect(
      rasterizePdfToPng("/tmp/whatever.pdf", 1, { bin: "wrongmath-pdftoppm-not-installed" }),
    ).rejects.toThrow(/poppler/);
  });

  it("页号从 1 开始，非正整数直接拒绝", async () => {
    await expect(rasterizePdfToPng("/tmp/whatever.pdf", 0)).rejects.toThrow(/从 1 开始/);
    await expect(rasterizePdfToPng("/tmp/whatever.pdf", 1.5)).rejects.toThrow(/从 1 开始/);
  });

  it("把 -f/-l 与页号传给 pdftoppm，并读回 PNG", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pdf-test-"));
    try {
      const bin = await fakePoppler(dir);
      const pdf = join(dir, "page.pdf");
      await writeFile(pdf, "%PDF-1.4");

      const png = await rasterizePdfToPng(pdf, 3, { bin, dpi: 150 });
      // 假 pdftoppm 把收到的参数写进「PNG」内容里，正好核对命令行
      const args = png.toString().split("\n");
      expect(args).toContain("-png");
      expect(args[args.indexOf("-r") + 1]).toBe("150");
      expect(args[args.indexOf("-f") + 1]).toBe("3");
      expect(args[args.indexOf("-l") + 1]).toBe("3");
      expect(args).toContain("-singlefile");
      expect(args).toContain(pdf);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("pdftoppm 退出码非 0 时带上 stderr 片段", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pdf-test-"));
    try {
      const bin = join(dir, "fail-pdftoppm.sh");
      await writeFile(bin, ["#!/bin/sh", 'echo "boom: bad pdf" >&2', "exit 2"].join("\n"), { mode: 0o755 });
      const pdf = join(dir, "bad.pdf");
      await writeFile(pdf, "not a pdf");
      await expect(rasterizePdfToPng(pdf, 1, { bin })).rejects.toThrow(/退出码 2.*bad pdf/s);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
