import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { looksLikeSpread, spreadAxis, splitSpread } from "../src/ingest/split.js";

describe("对开双页判定", () => {
  it("横拍的对开可以切（左右两页）", () => {
    expect(spreadAxis(1920, 1080)).toBe("vertical");
    expect(spreadAxis(3000, 1600)).toBe("vertical");
  });

  it("竖拍一律不切：竖拍单页与叠放对开在比例上分不开，误切会把题劈开", () => {
    expect(spreadAxis(1080, 1920)).toBeNull();
    expect(looksLikeSpread(1080, 1920)).toBe(false);
  });

  it("单页横拍不算对开（A4 横拍约 1.41）", () => {
    expect(looksLikeSpread(1414, 1000)).toBe(false);
    expect(looksLikeSpread(1000, 1414)).toBe(false);
  });

  it("尺寸非法时不切", () => {
    expect(looksLikeSpread(0, 0)).toBe(false);
    expect(looksLikeSpread(-100, 50)).toBe(false);
  });

  it("切成左右两半：宽度相加等于原图", async () => {
    const dir = await mkdtemp(join(tmpdir(), "split-test-"));
    const path = join(dir, "spread.jpg");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="100%" height="100%" fill="#fff"/><text x="40" y="80" font-size="40">left</text><text x="840" y="80" font-size="40">right</text></svg>`;
    await writeFile(path, await sharp(Buffer.from(svg)).jpeg().toBuffer());

    const split = await splitSpread(path);
    const [left, right] = await Promise.all(split.paths.map(async (p) => sharp(p).metadata()));
    expect(left?.width).toBe(800);
    expect(right?.width).toBe(800);
    expect(left?.height).toBe(1000);
    await split.cleanup();
    await rm(dir, { recursive: true, force: true });
  });
});
