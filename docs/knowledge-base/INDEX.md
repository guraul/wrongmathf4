# INDEX.md — 项目知识库索引总览

> 最后更新: 2026-12-18 | commit: `6669ce1`
> 覆盖路径: `package.json`, `pnpm-workspace.yaml`, `packages/core/src/schema.ts`, `packages/core/src/ingest/**`, `packages/core/src/vlm/**`, `packages/core/src/subject/**`, `packages/core/src/anim/**`, `packages/core/src/pdf/**`, `packages/web/app/**`, `packages/web/lib/**`

## 使用说明

- **每次对话先读本文件**，建立全局认知后再按需加载对应文档。
- **维护约定**：涉及架构/接口/数据模型的变更，同 PR 更新对应文档。每篇顶部两行是 canonical 页眉
  （`最后更新 + commit` 与 `覆盖路径`），`dsh-pipeline kb check --strict` 会校验它们。

## 文档导航

| 文档 | 什么时候读 |
|---|---|
| [INDEX.md](INDEX.md) | 每次对话的第一份（本文件） |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 改管线、改判定规则、看图怎么画 |
| [DATA.md](DATA.md) | 改数据模型、增删表、改文件布局 |
| [API.md](API.md) | 加接口、改接口入参出参 |
| [CONVENTIONS.md](CONVENTIONS.md) | 动手前确认编码约定与红线 |
| [UI.md](UI.md) | **改任何前端界面之前**：色彩/字号/间距/组件规格/交互规则/落地规则 |
| [OPERATIONS.md](OPERATIONS.md) | 装依赖、起服务、部署、排障 |

## 项目一句话定位

把手机拍的数学作业变成可打印的错题卷：识别题目、判断对错、用结构化数据重画图形与版面，输出单文件 HTML。

## 当前阶段

**M7 完成，单栈运行**；M11 界面规范、M12 学科化（数学 / 英语）已落地。V1 的 Python 代码与旧的 Next.js 前端已删（回滚见 tag `v1-python`）。

| 能力 | 状态 |
|---|---|
| 批次/页面/题目/图形契约（含 `polygon` / `panels` / `BatchMode`） | 现行（`packages/core/src/schema.ts`） |
| 学科配置：提示词 / 判分 / 能力开关按学科隔离（数学与英语两个 profile） | 现行（`packages/core/src/subject/`） |
| 英语卷：可重做题筛选、去红笔转写、对开切页、求解兜底 + 换模型仲裁、复刻卷英文排版（阅读材料分块、按题型给答题行） | 现行（`packages/core/src/subject/english.ts`、`judge/english.ts`、`render/english.ts`） |
| 批次保存全部识别题目（`allQuestions`），批次页可勾选系统漏判的题补录进错题库 | 现行（`packages/web/lib/worker.ts`、`packages/web/lib/bank.ts`、`packages/web/app/api/bank/route.ts`、`packages/web/app/batches/[id]/page.tsx`） |
| 英语「按错题号整理」：上传手写擦除 PDF + 每页错题号，`pdfinfo` 计页并逐页转 PNG，只转写清洁页并按规范化题号取题干（不读学生答案、不判对错、不复核），多页合并统一重排 id/sequence，错题输出 `verdict=wrong` 继续走错题卷渲染（`mode=manual`） | 现行（`packages/core/src/subject/english-manual.ts`、`packages/core/src/ingest/pdf.ts`、`packages/web/lib/store.ts`、`packages/web/lib/worker.ts`、`packages/web/app/api/batches/route.ts`、`packages/web/app/home-screen.tsx`） |
| 英语「原图 + 擦除 PDF」模板批改：清洁页单轮转写、大题定位 + 局部对齐、按块判定（T/F/选项代码比对、判对/判错均放大 1.6 倍用主模型复核并仅接受与首判读数相差 ≤2 字母的拼写更正，不把老师订正句当学生答案）、可疑单题复核（漏判/编辑距离≤1 触发，CodeBuddy `mimo-v2.6-pro` 逐字复核，失败保持首判，`WM_RECHECK=off` 可关）、简答亦判语法、转写题号防撞、缺选项跨页对话填空标 unknown 不进错题、不可信按页回退整页识别 | 现行（`packages/core/src/subject/english-template.ts`、`packages/core/src/vlm/codebuddy.ts`、`packages/core/src/ingest/align.ts`、`packages/core/src/ingest/pdf.ts`） |
| 图片放大、红笔掩膜、去红笔、对开切页、PDF 转清洁页、对齐用墨迹投影 | 现行（`packages/core/src/ingest/`） |
| 上传校验：原图 1–5 张 + 可选擦除 PDF（每页一个，合计 ≤10 个文件）、单张/PDF ≤30 MiB、整批 ≤80 MiB、≤6000 万像素、真实图片格式、请求体预检 413；英语 `mode=manual` 不收图片，只收 1–5 个擦除 PDF + 必填 `wrongNos`（每页一行 `2: II.1 II.5`，页号不超总页数） | 现行（`packages/core/src/ingest/upload.ts`、`packages/web/app/api/batches/route.ts`） |
| 模型调用统一小并发（默认 2；429 时新调用降到 1，冷却或连续成功后回升） | 现行（`packages/core/src/util/limit.ts`） |
| 多轮投票与三票判定（含红圈/划线语义复核） | 现行（`packages/core/src/judge/`） |
| 未批改卷模式（系统自动批改 + 换模型仲裁） | 现行（`packages/core/src/pipeline/run.ts`） |
| 图表分级渲染（table/chord/polygon/panels 画出来，复杂图裁原图并复核） | 现行（`packages/core/src/render/`） |
| HTML 复刻渲染 + 复刻卷 PDF 导出（英语长阅读显式分页，避免隐式换页错位） | 现行（`packages/core/src/render/`、`packages/core/src/pdf/`） |
| 错题讲解（家长版答案页四段 + 追问对话） | 现行（`packages/core/src/explain/`、`packages/web/app/batches/`） |
| 讲解 A4 打印（服务端渲染、无交互、浏览器直接打印） | 现行（`packages/web/app/batches/[id]/answers/print/`） |
| 错题库（批次错题入库、按学科+题干+答案去重、软删/复原、勾选组卷） | 现行（`packages/web/lib/bank.ts`、`packages/web/lib/bank-paper.ts`、`packages/web/app/bank/`） |
| 错题库组卷批次的批改回写（题干相似度全局一对一，组卷顺序仅 ≤0.05 加成；做对记 `passedAt` 并可从题库移出） | 现行（`packages/web/lib/bank-writeback.ts`、`packages/web/lib/worker.ts`） |
| 讲解动画（按题生成、点开才生成、可播放；英语不做） | 现行（`packages/core/src/anim/`） |
| 疑似错题候选清单（老师有标记但系统没判错 → 批次页勾选加回复刻卷） | 现行（`packages/web/lib/include.ts`） |
| 上传 / 学科入口 / 列表 / 错题清单 / 看原图 / 下载界面 | 现行（`packages/web/app/`） |
| 批次列表摘要接口 + 按需轮询（只轮活跃批次，过期响应丢弃） | 现行（`packages/web/app/api/batches/route.ts`、`packages/web/lib/polling.ts`） |
| 批次处理进度 5s 节流落盘 + 批次/题库写入串行化 | 现行（`packages/web/lib/progress-save.ts`、`packages/web/lib/locks.ts`） |
| 测试默认离线（禁真实网络），真实 golden 需显式 `pnpm test:golden` | 现行（`test/setup.ts`、根 `package.json`） |

## 技术栈

| 类别 | 选型 | 说明 |
|---|---|---|
| 运行时 | Node.js ≥ 24 | 单进程，无 worker |
| 包管理 | pnpm workspace | `packages/*` |
| Web | Next.js 14 App Router | 页面与 API 路由同进程 |
| 契约 | zod | 模型输出必须过校验才进管线 |
| 测试 | vitest | 只测纯逻辑，不测浏览器；默认离线（`test/setup.ts` 拦真实网络），真实 golden 用 `pnpm test:golden` |
| 存储 | JSON 文件存储 | 现行（`packages/web/lib/store.ts`），better-sqlite3 未引入 |
| 模型 | `deepseek-v4.1-flash` | 默认走 opencode go 提供方（视觉输入）；备用 DeepSeek 官方 `deepseek-flash`；仲裁复核另用 `hy4-flash`（`WM_ADJUDICATOR_MODEL` 可覆盖，见 OPERATIONS） |

## 仓库拓扑

```
wrongmathf4/
├── package.json              # 根脚本：test / test:watch / test:golden / typecheck / dev / build / start / mask / judge / render
├── pnpm-workspace.yaml       # 工作区定义 + 构建白名单（allowBuilds）
├── tsconfig.base.json        # 共享编译选项
├── vitest.config.ts          # 测试入口（packages/*/test）
├── GLOSSARY.md               # 术语表，改判定规则前先读
├── .dsh/pipeline.json        # 交付流程配置（checks.packages）
├── scripts/pipeline/         # 由 dsh-pipeline init 生成，勿手改
├── docs/
│   ├── knowledge-base/       # 本知识库
│   ├── pipeline/             # 流程说明（生成物）
│   ├── superpowers/          # 历史设计与方案
│   └── 错题整理_*.html        # 人工整理的基准成品
├── packages/
│   ├── core/                 # 纯逻辑：契约、识别、判定、渲染、图形
│   └── web/                  # Next.js 页面与 API
├── test/fixtures/            # 回归用原图（2026-11-17 等）
└── deploy/                   # systemd 单元 + launchd 配置
```

## 模块地图

| 模块 | 位置 | 职责 |
|---|---|---|
| 契约 | `packages/core/src/schema.ts` | 五类数据的 zod 定义与类型导出 |
| 学科 | `packages/core/src/subject/` | `SubjectProfile` 注册表：数学 / 英语的提示词、判分规则、能力开关（`getSubjectProfile()` 是唯一入口）；`english-manual.ts` 为英语按错题号整理（`normalizeWrongNo` / `parseWrongNumbers` / `matchManualQuestions` / `toManualQuestions` / `renumberQuestions` / `extractManualPage`，经 `@wrongmath/core/manual` 导出） |
| 模板管线 | `packages/core/src/subject/english-template.ts` | 英语「原图 + 擦除 PDF」：清洁页单轮转写 → 大题定位 → 块级对齐裁块 → `gradeBlock` 逐块判对错 → 主模型整块复核 + 可疑单题复核（注入 `verifyOne`）；`TemplateFallbackError` 按页回退 |
| 限流 | `packages/core/src/util/limit.ts` | 统一并发上限（默认 2）；429 时新调用降到 1，冷却窗口结束或连续成功 3 次后回升 |
| 图像输入 | `packages/core/src/ingest/` | 摆正、放大、红笔掩膜；去红笔（英语转写前刷白）、对开切页；PDF 转页（`pdftoppm` 150dpi）、`pdfinfo` 计页（按错题号整理用）与对齐用局部反差墨迹投影（`align.ts`） |
| 识别 | `packages/core/src/vlm/` | 图片 → 结构化题目（转写两轮并行、独立求解）；`chat()` 供讲解/追问复用；模板管线用 `gradeBlock()` / `locateSections()`；`codebuddy.ts` 为可疑单题复核桥（CodeBuddy CLI，默认 `mimo-v2.6-pro`） |
| 管线编排 | `packages/core/src/pipeline/` | 单页链路：切页 → 预处理 → 转写投票 → 求解 → 判定 → 裁图复核；`run.ts` 也放未批改卷的双解与仲裁、学科排除 |
| 批次执行 | `packages/web/lib/worker.ts` | 进程内串行队列与恢复；英语有 PDF 的页按 `decideRoute` 走模板管线，`TemplateFallbackError` 按页回退整页识别；`mode=manual` 页只转写清洁页一次，按 `pages[].wrongNos` 用 `extractManualPage` 挑题并合并重排，不判对错、不复核、不生成讲解 |
| 判定 | `packages/core/src/judge/` | 三票收敛、圈注语义复核、答案比对（按学科注入）、掩膜聚类与对账、表格抽回 |
| 讲解 | `packages/core/src/explain/` | 家长版答案页四段讲解的提示词与生成 |
| 动画 | `packages/core/src/anim/` | 讲解动画分镜 schema / 提示词 / 生成 + 弦图参数化模板 |
| 渲染 | `packages/core/src/render/` | 结构化数据 → HTML；渲染前带圈小问合并（`merge.ts`）；英语卷排版（`english.ts`：标点整理、阅读材料拆分、按题型给答题行） |
| 图形 | `packages/core/src/render/figures.ts` | 参数 → SVG；`table` 出 HTML 表格，`image` 内联裁图；`FIGURE_CSS` 供答案页复用 |
| PDF | `packages/core/src/pdf/` | PDFKit 排版复刻卷 A4 PDF（七种图形矢量绘制） |
| 接口 | `packages/web/app/api/` | 上传、批次摘要列表、查询、下载、PDF、原图、追问、动画、疑似错题并入、错题库（列表/入库/删除复原/组卷） |
| 界面 | `packages/web/app/` | 上传页（学科选择 / 卷子类型；英语新增「按错题号整理」模式：只选擦除 PDF + 填每页错题号）、列表页、批次页、原图页、答案页、错题库页 |
| 错题库 | `packages/web/lib/bank.ts` | 条目模型、去重键、入库/软删/复原/记做对；数据在 `data/bank/bank.json` |
| 组卷 | `packages/web/lib/bank-paper.ts` | 题库条目 → `kind: "bank-paper"` 批次记录（可下载 PDF 打印） |
| 回写 | `packages/web/lib/bank-writeback.ts`、`bank-ids.ts` | 组卷批次重新批改后按题干相似度做全局一对一分配（顺序仅 ≤0.05 加成），做对记 `passedAt` |
| 轮询 | `packages/web/lib/polling.ts` | 摘要列表按需轮询：只轮 `queued/processing`，请求守卫丢弃过期响应 |
| 写入 | `packages/web/lib/locks.ts`、`progress-save.ts` | 批次/题库 key 级串行锁；进度 5s 节流并串行落盘 |

## 速查表

| 常见任务 | 命令 / 位置 |
|---|---|
| 跑测试 | `pnpm test`（默认离线，禁止真实网络） |
| 跑真实 golden | `pnpm test:golden`（等价 `RUN_LIVE_GOLDEN=1 vitest run packages/core/test/golden.test.ts`） |
| 看红笔掩膜 | `pnpm mask <图片> <输出.png>` |
| 跑判定报告 | `pnpm judge <图片> [--mask <图片>]`（需 `OPENCODE_GO_API_KEY`） |
| 离线复算判定 | `pnpm judge --replay <RawPage.json> --mask <图片>` |
| 渲染复刻卷 | `pnpm render <questions.json> <输出.html>`（CLI 不传学科，出的是数学版） |
| 英语按错题号整理 | 首页选英语 → 卷子类型选「按错题号整理」→ 上传手写擦除 PDF（可多页）并按每页一行填 `2: II.1 II.5`（`mode=manual` 不收卷子照片，不判对错）；解析与匹配见 `packages/core/src/subject/english-manual.ts`，接口 `POST /api/batches` |
| 英语模板批改排查 | 系统装 poppler（macOS `brew install poppler`）；`WM_RECHECK=off` 关闭可疑单题复核，`WM_CODEBUDDY_MODEL` / `WM_CODEBUDDY_BIN` 覆盖复核模型与可执行文件；`WM_TEMPLATE_DEBUG=<目录> pnpm dev` 落裁块图，见 OPERATIONS「外部命令依赖」 |
| 起界面 | `pnpm dev`（http://localhost:19238） |
| 导出复刻卷 PDF | 网页「下载 PDF（可打印）」，见 OPERATIONS |
| 错题库组卷 / 批改回写 | `/bank?subject=math` 勾选 → 生成卷子；批完在首页带 `?fromPaper=<批次id>` 上传，见 `packages/web/lib/bank*.ts` |
| 类型检查 | `pnpm typecheck` |
| 建任务分支 | `scripts/pipeline/new-task.sh <issue号>` |
| 开 PR | `scripts/pipeline/open-pr.sh` |
| 知识库自检 | `node ~/workspace/dsh-pipeline/bin/cli.mjs kb check --root .` |
