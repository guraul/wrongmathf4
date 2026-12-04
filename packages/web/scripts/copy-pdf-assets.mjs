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
    // 复制不全会让部署后的 /pdf 路由 500，宁可构建失败
    throw new Error(`[copy-pdf-assets] 解析不到依赖 ${name}，standalone 会缺文件`);
  }
  const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  seen.set(name, dir);
  const childReq = createRequire(join(dir, "package.json"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    await walk(dep, childReq);
  }
}

await walk("pdfkit", webRequire);
if (seen.size < 2) throw new Error("[copy-pdf-assets] 依赖图异常（只解析到 pdfkit 自己）");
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

// 从 standalone 里真实 require 一次，确认能跑
const standaloneRequire = createRequire(join(standaloneModules, "..", "package.json"));
try {
  const pdfkitPath = standaloneRequire.resolve("pdfkit");
  createRequire(pdfkitPath)("pdfkit");
  console.log("[copy-pdf-assets] smoke require 通过");
} catch (error) {
  throw new Error(`[copy-pdf-assets] standalone 里 require('pdfkit') 失败：${error.message}`);
}

console.log("[copy-pdf-assets] 完成");
