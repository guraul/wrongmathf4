/**
 * 把 external 的运行期依赖复制进 standalone 产物。
 *
 * pdfkit 必须 external（打包会触发 Next require-hook 的 import.meta.url 报错），
 * 而 external 模块不会被 output tracing 收进 standalone，部署后会 require 不到。
 * 这里按依赖图递归复制；pnpm 的严格布局下依赖要从各自包目录解析。
 */
import { cp, mkdir, readFile, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRequire = createRequire(join(here, "../package.json"));
const standaloneModules = join(here, "../.next/standalone/node_modules");

/** 包目录：exports 字段常挡住 /package.json，退化成从入口文件逐级上溯 */
async function resolveDir(name, req) {
  try {
    return dirname(req.resolve(`${name}/package.json`));
  } catch {
    // 换下一种方式
  }
  try {
    let dir = dirname(req.resolve(name));
    for (let hop = 0; hop < 6; hop++) {
      try {
        const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
        if (pkg.name === name) return dir;
      } catch {
        // 继续上溯
      }
      dir = dirname(dir);
    }
  } catch {
    // 找不到
  }
  return null;
}

const seen = new Map();

async function walk(name, req) {
  if (seen.has(name)) return;
  const dir = await resolveDir(name, req);
  if (dir === null) {
    console.warn(`[copy-pdf-assets] 解析不到 ${name}，跳过`);
    return;
  }
  const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  seen.set(name, dir);
  const childReq = createRequire(join(dir, "package.json"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    await walk(dep, childReq);
  }
}

await walk("pdfkit", webRequire);
console.log(`[copy-pdf-assets] 需要复制 ${seen.size} 个包`);

for (const [name, dir] of seen) {
  const target = join(standaloneModules, name);
  await rm(target, { recursive: true, force: true });
  await mkdir(dirname(target), { recursive: true });
  // 解引用 pnpm 符号链接，复制实体目录
  await cp(await realpath(dir), target, { recursive: true, dereference: true });
}

// 清掉可能残留的旧副本（之前 tracing 尝试留下的）
await rm(join(standaloneModules, "..", "packages", "web", "node_modules", "pdfkit"), {
  recursive: true,
  force: true,
});

console.log("[copy-pdf-assets] 完成");
