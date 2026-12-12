# CONVENTIONS.md — 编码约定与红线

> 最后更新: 2026-12-12 | commit: `072d628`
> 覆盖路径: `tsconfig.base.json`, `vitest.config.ts`, `package.json`, `packages/core/src/ingest/pixels.ts`, `packages/core/src/pdf/render.ts`, `packages/core/src/render/english.ts`, `packages/core/test/english-render.test.ts`

## 代码

- **TypeScript 严格模式**：`strict` + `noUncheckedIndexedAccess` + `verbatimModuleSyntax`，类型导入必须写 `import type`。
- **ESM**：所有包 `"type": "module"`，相对导入带 `.js` 后缀（`./schema.js`）。
- **纯函数优先**：`packages/core` 不读盘、不联网、不读 `process.env`；需要外部输入时由调用方传参。
- **错误不吞**：不用 `try {} catch {}` 空块；拿不到数据就抛，让上层记日志。
- **不用 `any`**：外部数据一律过 zod，`parse` 失败就是失败。
- **注释写"为什么"**，不写"是什么"；中文，与用户可见文案一致。
- **改动后必须跑**：`pnpm test` 与 `pnpm typecheck` 都退 0 才能提交。

## 测试

- vitest，只测纯逻辑；不引入浏览器测试依赖（会动 lockfile）。
- 契约与管线测试放在 `packages/core/test/`，用真实卷面数据当样例（见 `test/fixtures/`）。
- Web 侧的纯函数测试（`applyIncluded`、学科搜索过滤这类）放 `packages/web/test/`，与页面代码同包。
- golden 回归只比结构化数据，不比像素。
- **默认测试必须离线**：`pnpm test` 即使 `.env` 里配了 key 也不得访问真实模型——`test/setup.ts`
  会劫持 `fetch`，非回环地址直接 reject。真实 golden 只在 `RUN_LIVE_GOLDEN=1`（或根
  `package.json` 的 `pnpm test:golden`）且模型 key 可用时执行；新增联网测试必须挂在这个开关后面。
- 纯函数改动就地配纯函数测试：英语卷排版（标点整理、题干拆分、答题行数、HTML 结构、数学不受影响）
  8 条在 `packages/core/test/english-render.test.ts`，改 `packages/core/src/render/english.ts` 先跑它。

## 依赖

- **只用 pnpm**；不出现 `package-lock.json` / `yarn.lock`。
- 加依赖前先说清楚为什么；能不加就不加。
- 需要跑构建脚本的包（如 `esbuild`）写进 `pnpm-workspace.yaml` 的 `allowBuilds`，不要用 `pnpm.onlyBuiltDependencies`（pnpm 12 不再读它）。
- **原生依赖只允许 `sharp` 一个**（图像解码/缩放）。像素级判定写成纯函数放 `pixels.ts`，不依赖 sharp，方便测试。
- CLI 脚本用 `tsx` 跑，不引入构建步骤；脚本一律相对仓根传路径，或自己 `path.resolve`。

## 交付闸门

闸门在两种情况下拒绝合并、要求人工放行：命中高风险路径，或变更超过 400 行（不含测试）。

**本仓规则（用户 2026-11-18 授权）**：reviewer 判定 `APPROVE` 后即可自动合并，不必逐次请示。
每次放行必须满足两条：

1. PR 里留一条评论，写明 reviewer 判定、闸门拒绝原因、放行依据
2. 用 `merge --no-review --reason "<原因>"` 合并，审计由工具写入 `.dsh-web/reviews/skips/`

这条规则**不免除审核**：没有 `APPROVE` 记录时一律不得合并。

## 红线

- 不打印、不回显任何 token / 密码 / 密钥 / cookie。
- 不在复刻卷里加"低置信""建议抽查"之类的提示——卷面必须干净。
- 不让模型输出坐标或 HTML；模型只输出结构化参数。
- 不改 `scripts/pipeline/`（生成物），要改就改共享包后用 `dsh-pipeline shim install` 重生成。
- 不在主工作区改码：所有改动走 `scripts/pipeline/new-task.sh` 建的 worktree。
- 不引打印机直连：`scripts/print-agent` 与 `print-agent` 根脚本已随 b24f123 删除，打印一律走导出 PDF；
  要动打印就改 `packages/core/src/pdf/render.ts`，别把外设依赖加回来。
- **数学卷 PDF 的答题横线几何常量（起始 22、行距 24、空白高 56）不许顺手改**：已导出为
  `MATH_ANSWER_LINE_GEOMETRY`，英语卷用 `ENGLISH_ANSWER_LINE_GEOMETRY`（起始 20、行距 26、
  按题型 0–3 行），由 `split === null` 分支选择。英语长阅读材料必须走 `flowText` 显式分页
  （按 `heightOfString` 量高、自己 `addPage`、用 `tailReserve` 给后面小问/答题区留位），
  不能让 PDFKit 隐式换页——否则调用方的 `y` 会停在旧页，后续题干/答题线错位。
  改排版前先确认没把数学分支一起带走——2026-12-07 的评审就为此打回过一次。
