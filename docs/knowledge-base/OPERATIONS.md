# OPERATIONS.md — 运行、部署与踩坑

> 最后更新: 2026-12-11 | commit: `06cf114`
> 覆盖路径: `packages/web/next.config.mjs`, `packages/web/lib/store.ts`, `packages/web/lib/worker.ts`, `packages/web/lib/bank*.ts`, `packages/web/app/api/**`, `packages/web/app/batches/**`, `pnpm-workspace.yaml`, `packages/core/src/ingest/io.ts`, `packages/core/src/pipeline/run.ts`, `packages/core/src/pdf/render.ts`

## 环境变量

| 变量 | 缺省 | 用途 |
|---|---|---|
| `PORT` | `19238` | Web 端口（`packages/web` 的 dev/start 读它） |
| `OPENCODE_GO_API_KEY` | 无 | **默认提供方** opencode go 的 key（也认 `OPENCODE_API_KEY`） |
| `DEEPSEEK_API_KEY` | 无 | 备用：DeepSeek 官方接口 |
| `WM_PROVIDER` | 自动 | 强制指定 `opencode-go` / `deepseek`，写了不存在的值直接报错 |
| `WRONGMATH_DATA_DIR` | 仓根 `data/` | 上传件与产物根目录（`packages/web/lib/store.ts` 读它） |
| `WM_VLM_TIMEOUT_MS` | `600000`（600s） | 单次模型调用超时；只接受 60s–1h 之间的值，越界回落缺省（`packages/web/lib/worker.ts` 的 `readTimeoutMs()`） |
| `WM_ADJUDICATOR_MODEL` | `hy4-flash` | **仲裁**（换模型复核判错题）用的模型（`packages/web/lib/worker.ts` 的 `createAdjudicator()`）：未批改卷全量复核 + 英语「求解兜底判出的错题」复核；仅 `opencode-go` 提供方下有缺省值，与主模型相同或为空则不建仲裁 |

模型提供方与 key 的对应关系：

| 提供方 | 端点 | 模型 | 取 key |
|---|---|---|---|
| `opencode-go`（默认） | `https://opencode.ai/inference/go/openai/v1/chat/completions` | `deepseek-v4.1-flash` | `OPENCODE_GO_API_KEY` → `OPENCODE_API_KEY` |
| `deepseek` | `https://api.deepseek.com/chat/completions` | `deepseek-flash` | `DEEPSEEK_API_KEY` |

选法：`WM_PROVIDER` 有值就用它（缺 key 直接报错，不静默换），否则按上表顺序找第一个配了 key 的。
`.env` 由 `process.loadEnvFile()` 自动加载（Node 自带，不引 dotenv），文件不存在就跳过。

**真机耗时**：整卷转写单次 110–175 秒（推理占约 1 万 tokens），两轮投票后约 5 分钟/页；
英语样张信息量大，单轮实测 4–5 分钟——所以单次模型调用超时缺省 600s，短了会整页失败
（`WM_VLM_TIMEOUT_MS` 可覆盖，见上表）。`maxTokens` 必须给到 32000，16000 会出现 JSON 被截断。

`response_format: json_object` 只对 DeepSeek 官方发送——opencode go 的网关没验证过是否支持，
关掉它不影响解析（`extractJson` 自己会剥围栏找 JSON）。`WM_ENDPOINT` 可临时把请求指向别的端点。

**opencode go 必须带 `x-opencode-session` 请求头**，缺了返回 `MissingSessionID`；
无 key 或 key 无效返回 401 `authentication_error: Invalid credential`（两者都实测过）。

`.env` 不入库。检查配置只输出存在性，不打印值。

## 本地运行

```bash
pnpm install          # 首次
pnpm test             # 离线测试：默认不访问真实模型，golden 自动跳过并说明原因
pnpm test:golden      # 真实 golden：显式 RUN_LIVE_GOLDEN=1，需模型 key
pnpm typecheck        # 类型检查
pnpm dev              # http://localhost:19238（PORT 可覆盖）
pnpm build            # Next standalone 构建
pnpm mask test/fixtures/2026-11-17/p1-geo5.jpg /tmp/mask.png   # 红笔掩膜可视化
pnpm judge test/fixtures/2026-11-17/p1-geo5.jpg --mask test/fixtures/2026-11-17/p1-geo5.jpg  # 判定报告（需 key）
pnpm judge --replay test/fixtures/2026-11-17/page1.replay.json --mask test/fixtures/2026-11-17/p1-geo5.jpg  # 离线复算
pnpm render test/fixtures/2026-11-17/wrong.json test/screenshots/worksheet.html  # 渲染复刻卷（自动建目录；CLI 不传 subject，出的是数学版）
```

`pnpm test` 始终离线：即使 `.env` 配好了模型 key，真实 golden 也会跳过并在输出里打印原因；
测试进程对外部 `fetch` 设有离线门禁，意外外呼会直接报错而不是静默发请求。需要真机回归时用
`RUN_LIVE_GOLDEN=1 pnpm test` 或 `pnpm test:golden`——开关只从 shell 环境读，别写进 `.env`，
否则默认入口会被误开。

`pnpm mask` 必须在**仓根**执行：脚本是 `tsx packages/core/src/cli/mask.ts`，
若用 `pnpm -F @wrongmath/core mask`，工作目录会切到包内，相对路径就找不到了。

## 依赖安装的坑

1. **必须用 pnpm**。本机 store 在 `~/workspace/global_node_modules/v11`，与项目同卷，靠硬链/clone 去重。
2. **pnpm 12 不再读 `package.json` 的 `pnpm` 字段**。构建脚本白名单只能写在 `pnpm-workspace.yaml`：
   ```yaml
   allowBuilds:
     esbuild: true
   ```
   写成旧字段会报 `ERR_PNPM_IGNORED_BUILDS`，而错误提示只让你跑 `pnpm approve-builds`，不说该写哪。
3. 默认 registry 是 npmmirror（`registry.npmmirror.com`）。首次装 next 会慢（数十秒），之后走缓存。
4. **sharp 是原生模块**（libvips 预编译），`packages/core` 依赖它做解码与缩放；不需要编译工具链，但换平台要重装。
5. **CLI 用 tsx 跑 TypeScript**（根 devDependency），没有独立构建步骤。

## 交付流程

四件套由 `dsh-pipeline init` 生成，`--check` 可校验：

```bash
node ~/workspace/dsh-pipeline/bin/cli.mjs init --check --root .
scripts/pipeline/new-task.sh <issue号>     # 建 worktree + 任务分支
scripts/pipeline/open-pr.sh                 # 推分支 + 开 PR
scripts/pipeline/review.sh prepare --pr <n> # 生成审核请求
scripts/pipeline/merge-pr.sh --pr <n> --record <记录> --root .
```

`.dsh/pipeline.json` 里 `checks.packages` 决定 `check-all` 在哪些包装跑检查，当前是
`packages/core` 与 `packages/web`。

## 界面怎么跑

```bash
pnpm dev                       # 开发模式，默认 19238
PORT=19240 pnpm dev            # 换端口（package.json 里的 ${PORT:-19238}）
WRONGMATH_DATA_DIR=/tmp/wm pnpm dev   # 换数据目录
```

`.env` 按候选路径加载：`envCandidates()`（`packages/web/lib/store.ts`）= 仓库根 + 从 cwd 向上最多
4 层中含 `package.json` 的目录，先到先得——Next 默认只读 `packages/web/` 下的 `.env`，不加这一步会找不到 key。
统一入口是 `loadEnvFromCandidates()`（同文件）：批次处理与按题生成动画共用的 `createClient()`
（`packages/web/lib/worker.ts`）、PDF 导出接口（`app/api/batches/[id]/pdf/route.ts`）都调它；
答案页对话接口自己逐个 `loadEnv`（`app/api/batches/[id]/chat/route.ts`）。

批次跑完会**逐题生成讲解**（进度日志「生成讲解 n/m」），单题失败只记日志、占 `null`，
不阻断批次；服务重启后首个批次请求会自动接回被中断的批次（`worker.ts` 的 `ensureRecovered()`，
进度日志「服务重启过，这个批次被中断，已自动重新排队」）。

批处理队列只在内存里（`globalThis.__wrongmathQueue`，`packages/web/lib/worker.ts`），
`pending` 排队、`processing` 记录正在跑的批次。`recoverStuck()` 只把「queued/processing 且既不在
pending 也不在 processing」的批次当卡住——`processing` 集合就是防误判的：没有它，打开题库页触发的
`ensureRecovered()` 会把正在跑的批次清零重排，同一批 VLM 调用翻倍。重启/崩溃后没有 `processing` 记录，
才会重新排队。

## 错题库、组卷与批改回写

**落盘位置**：题库是单个 JSON 文件 `$WRONGMATH_DATA_DIR/bank/bank.json`
（缺省仓根 `data/bank/bank.json`，`packages/web/lib/bank.ts` 的 `bankPath()`）。
写入走「同目录 `.tmp` + rename」；文件损坏直接抛错并停止读写，不会当空库覆盖。
组卷批次仍是普通批次，记录在 `data/batches/<id>/batch.json`，只多一个 `kind: "bank-paper"`
（上传批次缺省 `upload`，老批次无此字段），卷面 HTML 在建卷时写进同目录 `worksheet.html`。

**组卷**：题库页勾选 → `POST /api/bank/papers`（`packages/web/app/api/bank/papers/route.ts`）。
一次 1–60 道，必须同学科且状态 `active`；有条目不可用返回 409。生成的批次直接 `done`，
不经过 worker，页面标题「错题库组卷」，PDF 仍走 `GET /api/batches/<id>/pdf`。
题库条目的 `askedCount` 每次组卷 +1。

**批改回写**：组卷批次页「批改做完的卷子」跳到 `/?subject=<学科>&fromPaper=<组卷批次id>`，
上传时表单带 `fromPaper`，批次记录写入 `fromPaper`。worker 在批次收尾后按**题干词元重叠度 + 组卷顺序**
做全局一对一分配（英文单词 + 汉字，相似度低于 0.6 不建边；分配后仍有空闲候选差距 <0.15 或题干完全重复
则记 `missing`，`packages/web/lib/bank-writeback.ts`）：
做对的题在题库里记 `passedAt`，并把 id 写进批次的 `passedBankIds`。
进度日志「回写题库：N 道做对，M 道仍错（，K 道没找到对应题）」是正常结果；
「回写题库失败：…」只记日志，不改批次状态。匹配宁漏勿错：填空横线做过之后已被答案填上，
重转写的标点/空格也不同，所以不能按题干全等匹配。批改批次页「这次做对 N 道」区默认全选，
点「从题库移除」是软删（`status: "removed"`，题库页「已删除」可复原）；该区在 0 错题批次也显示。

## 打印讲解（A4 家长版）

答案页右上「打印讲解（A4）」→ `/batches/<id>/answers/print?print=1`
（`packages/web/app/batches/[id]/answers/print/page.tsx`）。纯服务端渲染、无交互，不需要额外服务：

- 带 `?print=1` 时等页面 `load` 后再调 `window.print()`，早调会打出空白页；页面自带「打印（A4）」按钮，打印时隐藏
- 版式与复刻卷同口径：`@page margin: 0` + `body padding: 14mm`，每题一块 `break-inside: avoid`
- 讲解为 `null` 的题显示「讲解未生成」；批次未 `done` 时顶部提示状态
- 颜色与字体取自 `packages/web/lib/ui.ts` 的 `tokens`，打印页也不许写裸色值

## 知识库 stamp 的语义

页眉两行里的 `commit` 指**内容所对齐的代码提交**，不是写文档那天。

这带来一个不可避免的现象：**同一个 PR 里既改代码又改文档时，`kb check --strict` 在 PR 内一定报 stale**
——stamp 只能指向 base 提交，而覆盖路径恰好在本 PR 里变了。所以：

- PR 内以 `kb check`（非 strict）退 0 为准，并确认 stale 项都是本次有意改动的文档
- 合并后立刻用一个 docs-only 的小 PR 把 stamp 重打到合并提交，`--strict` 才回到 0 stale
- 长期方案是把本仓加进 DSH 的「知识库日更队列巡检」，由它每天重打

## 部署（M7）

- systemd 单服务，`ExecStart` 跑 `packages/web` 的 Next standalone 产物，端口 `PORT`
- `deploy/` 里有 Node 版的 systemd 单元与 macOS launchd 配置，说明见 `deploy/README.md`
- 无反向代理、无数据库服务、无 worker 进程

## 部署到 Android 手机（Termux，M8 起）

2026-11-20 在小米 6（arm64 / Android 9 / Termux）上实际跑通并常驻，地址 `192.168.0.159:19238`。
完整步骤见 `deploy/README.md` 的「Android / Termux」一节，这里只记关键结论：

- **构建只在开发机做**：Next 的 SWC 没有 android-arm64 版本，手机侧只跑产物
- **sharp 必须用 WASM 版**：`@img/sharp-wasm32` 放在应用 `node_modules` 顶层，实测单页预处理 4.6 秒
- **sharp 必须保持外部依赖**：`next.config.mjs` 里对服务端构建显式 externals，否则被 webpack 内联后平台探测失效
- **`.env` 放应用根**：standalone 启动后 cwd 会切到 `packages/web`，worker 按候选路径向上找
- **服务托管用 runit**（`$PREFIX/var/service/wrongmath`），与手机上的 mihomo 等服务同一套机制
- **手机没有 rsync**：部署走 `tar` 管道

## 已知陷阱

- **多页合并**：一个批次产出恰好一份复刻卷，不同作业要分开上传。
- **上传页的「卷子类型」单选决定批次模式**：`ungraded`（未批改）时系统先自动批改再挑错题，
  批次首条日志记「模式：未批改卷（系统先自动批改）」；进度里出现
  「未批改卷：N 道题的两次求解对不上」「仲裁模型：hy4-flash」「复核判定学生答对，移出错题」都是正常日志，不是报错。
- **首页的「学科」选择块决定提示词与判分**：`subject`（`math` / `english`）随表单提交，历史列表按
  `GET /api/batches?subject=` 过滤。英语批次进度里出现「学科：英语」「N 道题按英语规则不参与判定
  （听力/图片/主观题等）」「去掉 N 道重复题」「照片是并排两页，切成单页分别识别」都是正常日志。
- **「另有 N 道题老师有标记、复核未判错，已写入卷末『未收录说明』」不是报错**：这些题进批次页
  「疑似错题（请勾选确认）」清单，勾选后点「加入复刻卷」会记「人工确认 N 道疑似错题为错题，已重新生成复刻卷」；
  学科规则排除的题（听力/作文/语音）不进清单。
- **「本批没有错题，未生成复刻卷」是正常完成**：批次照样置 `done`（不是 `failed`），英语卷常见；
  此时没有复刻卷与 PDF 可下载。
- **英语卷排成数学版 = 出卷接口漏传 `subject`**：`renderBatch` / `renderWorksheetPdf` 的 `subject`
  缺省数学，`worker` 出卷、`include` 重出、`pdf` 导出、`download` 实时渲染都要传
  `getSubjectProfile(...).id`（老批次没有 `subject` 字段时按 `math` 算）。
  下载接口现在按当前代码实时渲染，排版规则一改老批次立刻生效；只有批次读不到或 `wrong` 为空
  才回落读存盘的 `worksheet.html`，读不到返回 404「还没有生成复刻卷」。
- **图片不要预先缩小**：V1 把图缩到 2000px 宽导致小字糊掉，V2 改成放大 2–3 倍再送模型。
- **`low` 档位会压到 512×512**：模型接口的 `detail` 必须用 `original`，否则 10px 的字直接不可读。
- **批次进度里的「一处裁图外扩 N%」不是报错**：`image` 图型裁原图时按边检外框线（`packages/core/src/ingest/io.ts` 的 `cropToDataUrl`），检出被切断就逐级外扩重裁，外扩比例写进进度日志；复刻卷里出现「图略」占位才是裁图失败（框越界、过小，或复核认定不是本题的图）。
- **进度里的「一处裁图与题干对不上，已丢弃」是复核生效**：裁完的图会再让模型看一眼是不是本题的（`pipeline/images.ts` → `client.verifyCrop`），对不上就丢弃、渲染成「图略」——宁缺不错，别当成裁图 bug。
- **进度里的「第 X 题的表格已从截图重抽成结构化表格」不是报错**：题干指向下表、图型却是 `image` 时，`run.ts` 会调 `judge/tables.ts` 兜底抽回（每页最多 3 次），失败保留原图。
- **讲解生成失败不影响批次**：进度日志出现「讲解生成失败（题号）」只代表这题的家长版讲解占 `null`，批次照常完成。
- **答案页动画首次点开要等**：按题生成（通常 8–20 秒，90 秒超时快速失败），生成后缓存进 `batch.json` 的 `animations`，再点秒开；「看动画」按钮点了没反应先看服务端日志。
- **Android 上 `ps` 看不到进程命令行**：要杀掉占端口的进程，先从 `/proc/net/tcp` 取 socket inode，
  再扫 `/proc/*/fd` 找持有者。`/tmp` 在 Termux 里不可写，临时文件放 `$HOME`。

## 弦图动画（复用手调模板）

`packages/core/src/anim/chordTemplate.ts` 是 2026-12-03 手调那版动效的**参数化移植**
（原型：`test/compare/2026-12-03/animation/q9-2d.html`）。

- 几何参数直接来自题目的 chord 图形（`legA`/`legB`/`unit`），不调用模型
- 画面、字幕、进度条同源，所以不会出现「图配不上字幕」
- 播放倍速 0.6（给小朋友跟上），可拖进度条
- 页面：`GET /api/batches/<id>/animations/<index>/view`（没有 chord 图形的题返回 404，
  前端退回模型分镜版）
- 边长不是整数（勾股不是整平方）时拒绝渲染，避免页面出现小数乱标
## 复刻卷 PDF（纯代码生成）

打印机的直连方案已移除（硬件不出墨），改为**服务端直接生成 PDF**：

```
batch.json → PDFKit 排版（A4、14mm 边距、自动分页）→ GET /api/batches/<id>/pdf
```

- 排版代码：`packages/core/src/pdf/render.ts`（通过 `@wrongmath/core/pdf` 子入口引入，
  不进主 barrel，避免客户端组件把 `node:fs` 打进 bundle）
- 九种图形全部矢量绘制：表格、单位表、数卡、除法竖式、弦图、组合图形、多边形、多图并排；裁图直接嵌 JPEG/PNG
- 英语卷按学科排版：`renderWorksheetPdf` 收 `subject`（缺省数学），英语分支不印原卷题号、
  任务说明与阅读材料单独成块（9.5pt / 9pt 小字缩进 + 左边线）、答题横线按题型 0–3 行；
  **数学分支的几何常量（起始 22、行距 24、空白高 56）保持不变**，只有英语分支用 20 / 26 行距
- 中文字体：优先手机 `/system/fonts/NotoSansCJK-Regular.ttc`，开发机退 Arial Unicode；
  注册后用「汉字宽度≈数字两倍 + 全角括号同宽」校验，TTC family 给错会退化成乱码
- `pdfkit` 必须保持 external（打进 bundle 会触发 Next require-hook 的 `import.meta.url` 报错），
  构建后由 `packages/web/scripts/copy-pdf-assets.mjs` 把 pdfkit 及传递依赖复制进 standalone
- 找不到可用中文字体时接口 500 并提示，不会静默生成一页方块
