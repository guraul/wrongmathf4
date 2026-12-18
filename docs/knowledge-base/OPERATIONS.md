# OPERATIONS.md — 运行、部署与踩坑

> 最后更新: 2026-12-18 | commit: `6669ce1`
> 覆盖路径: `package.json`, `packages/web/next.config.mjs`, `packages/web/lib/**`, `packages/web/app/**`, `pnpm-workspace.yaml`, `packages/core/src/ingest/**`, `packages/core/src/pipeline/run.ts`, `packages/core/src/pdf/render.ts`, `packages/core/src/util/limit.ts`, `test/setup.ts`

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
| `WM_TEMPLATE_DEBUG` | 无 | 英语「原图 + PDF」模板管线排查：设成**已存在的可写目录**时，每块裁图落 `block-<n>[-red].png`，并打印版面定位 / 块判定的模型原文；目录不可写会让该块回退整页识别 |
| `WM_RECHECK` | 未设置（启用） | 英语批次可疑单题复核开关：`off` 时不创建 `verifyOne`，模板管线不做 CodeBuddy 单题复核（主模型整块复核不受影响） |
| `WM_CODEBUDDY_MODEL` | `mimo-v2.6-pro` | 可疑单题复核用的 CodeBuddy 模型（`packages/core/src/vlm/codebuddy.ts`） |
| `WM_CODEBUDDY_BIN` | `codebuddy` | CodeBuddy CLI 可执行文件名或路径；找不到时单题复核失败并保持首判 |
| `RUN_LIVE_GOLDEN` | 无 | 仅从 shell 读：`1` 时放行真实网络与 golden；**不要写进 `.env`**，否则默认测试入口会被误开 |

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
`test/setup.ts` 会替换 `globalThis.fetch`，除 `localhost` / `127.0.0.1` / `::1` 外一律拒绝并提示
「[离线门禁] 默认测试禁止真实网络请求」。需要真机回归时用 `RUN_LIVE_GOLDEN=1 pnpm test` 或
`pnpm test:golden`（只跑 `packages/core/test/golden.test.ts`）——开关只从 shell 环境读，别写进
`.env`，否则默认入口会被误开。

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

## 外部命令依赖（poppler / pdftoppm / pdfinfo）

英语「原图 + 擦除 PDF」模板管线（#255）要把豆包导出的擦除 PDF 按页转成 PNG，调用系统的 `pdftoppm`；
「按错题号整理」（`manual` 模式，#284）在创建批次时用 `pdfinfo` 计页、再用 `pdftoppm` 把每个 PDF 的每一页渲染成 PNG：

```bash
pdftoppm -png -r 150 -f <页号> -l <页号> -singlefile <pdf> <输出前缀>
```

- **服务器 / mi6 自带 poppler**，不用装；**macOS 默认没有**，本地验证前先 `brew install poppler`。
  缺 poppler 时 `countPdfPages` 抛「找不到 pdfinfo：…」，`rasterizePdfToPng` 抛「找不到 pdftoppm：…」。
- **manual 模式的 poppler 缺失是同步报错**：计页与逐页渲染都在 `createManualBatch`
  （`packages/web/lib/store.ts`）里、上传请求内完成，缺命令 / 无法读取页数 / 渲染失败直接让上传失败，
  不会回退整页识别，也不会生成一个待处理的批次。
- **CodeBuddy CLI**（不新增 npm 包，可选）：只在英语模板管线的「可疑单题复核」调用 `codebuddy`
  （默认 `mimo-v2.6-pro`，`WM_CODEBUDDY_MODEL` / `WM_CODEBUDDY_BIN` 可覆盖），走 `ViewImage` 逐字母照抄。
  触发条件：主模型 `studentAnswer` 与 `correctAnswer` 规范化后不同，且判对（漏判）或判错但编辑距离 ≤1；
  判断题块跳过，每块最多复核前 3 题。worker 仅在英语批次且 `WM_RECHECK !== "off"` 时注入，
  批次日志记「单题复核：CodeBuddy（mimo-v2.6-pro，可疑题）」。默认超时 240s（超时报「CodeBuddy 复核超时（240s）」）；
  按 `codebuddy.ts` 顶部注释的量级，单次约 40s、13k 输入 token。
  **失败不阻塞批次、保持首判，不再回退主模型**：
  日志记「单题复核失败：<题号>，保持首判（…）」；改判时记「单题复核：<题号> 改判对/错（答案）」，
  复核过的题不再进后续主模型整块复核。需在主机安装并登录 CodeBuddy CLI；未安装/未登录/超时都只记失败日志并保持首判，不阻塞批次。
  排障先看批次日志里是否出现上述单题复核行；完全不想用可设 `WM_RECHECK=off`。
- 找不到 `pdftoppm` 时该页抛「找不到 poppler」并回退整页识别（日志里能看到原因），**不整批失败**、
  也不影响数学批次与没有 PDF 的英语批次。
- 只依赖命令行，**不新增 npm 包**；不要为了这个把 poppler 打进 Node 依赖。
- 150dpi 是关键参数：清洁页约 1240×1753，与手机照片（约 1700–1800 宽）的缩放 ≈1.4，
  正好落在 `alignBlock` 的缩放搜索范围 1.2–1.7 内（`align.ts` 的 `AlignOptions.scaleMin/scaleMax`）；改 dpi 要同步改这个范围。
- 单测不跑真实 `pdftoppm`（macOS 没装也能过）：`pdf.test.ts` 用假可执行文件验证参数与错误路径。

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

**列表与轮询**：首页/批次页走 `GET /api/batches` 摘要（`wrong` 只给 `wrongCount`，不带完整错题、
讲解、动画、日志），只在存在 `queued` / `processing` 时每 3 秒轮询，全部 `done` / `failed` 后自动停表；
首拉失败或刚上传待确认时按 10 秒慢速重试，同一时刻只保留一个请求，晚到的旧响应会被丢弃
（`packages/web/lib/polling.ts`）。

## 错题库、组卷与批改回写

**落盘位置**：题库是单个 JSON 文件 `$WRONGMATH_DATA_DIR/bank/bank.json`
（缺省仓根 `data/bank/bank.json`，`packages/web/lib/bank.ts` 的 `bankPath()`）。
写入走「同目录 `.tmp` + rename」；文件损坏直接抛错并停止读写，不会当空库覆盖。
**写入串行化**：批次与题库的读改写都过 `withLock`（key 为 `batch:<数据根>:<id>` / `bank:<数据根>`，
锁表挂 `globalThis`，避免 Next 多份路由模块各持一份 Map）；worker 处理期间一直持有该批次锁，
接口侧 `updateBatch` 在锁内重读再写。批次进度由 `packages/web/lib/progress-save.ts` 节流，
最多每 5 秒落一次盘，所有 `saveBatch` 串成一条写入链；页结束 / 批次终态走 `critical` 写入，
失败会把批次标 `failed`，不会永远停在 `processing`。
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
- **上传 413 / 400 先分清是哪道闸**：有 `Content-Length` 且请求体 >81 MiB（整批 80 MiB + 1 MiB
  multipart 余量）→ **413**，在 `formData()` 之前直接拒绝，不会把整份请求读进内存；chunked 请求没有
  长度，只能回落到逐文件校验（已知边界）。**400** 常见于：0 张、原图超过 5 张、PDF 超过 5 个、
  原图 + PDF 合计超过 10 个文件、PDF 与图片数量不等、单张图 / 单个 PDF >30 MiB、图片 + PDF 合计
  >80 MiB、解码后 >6000 万像素、MIME 不是 `image/*`、PDF 不是 `application/pdf`、真实内容不是
  JPEG / PNG / WebP（HEIF 取决于 sharp 构建）、PDF 非英语学科或文件头不是 `%PDF-`。
  **manual 模式同样受这些闸限制**；它的计页与渲染在上传请求内同步执行，PDF 没有页面会抛
  「PDF 没有可处理的页面」，poppler 缺失/渲染失败也表现为上传接口报错（详见上一节）。
- **manual（按错题号整理）批次目录**：记录在 `data/batches/<id>/batch.json`，`mode: "manual"`，
  原 PDF 落在同目录 `pdfs/`（`NN-<安全文件名>.pdf`），渲染图落在 `images/`
  （`NN-<安全文件名>-p<页号>.png`）；`pages` 按 PDF 文件顺序连续编号（从 1 起），
  每页带用户填写的 `wrongNos`（该页要整理的题号）。worker 对 manual 页只转写、不判对错，
  不做仲裁、不做 CodeBuddy 单题复核，也在批次末尾跳过讲解生成；页面结果按页序统一
  `renumberQuestions`，避免多页 `sequence` 各自从 1 排导致复刻卷题序交错。
- **英语「原图 + PDF」模板管线回退不是批次失败**：日志出现「PDF 模板管线回退整页识别（原因）」
  表示这一页改走整页转写，批次继续；成功时是「PDF 模板管线完成（N 题）」。常见原因：没装
  `pdftoppm`、PDF 转图 / 清洁页转写 / 版面分析失败、照片是并排两页、纵向对齐相关度 <0.5、
  横向 <0.3、块判定失败。先确认批次学科是英语、每张原图都配了 PDF（`pdfPaths` 与 `pages` 同序），
  且 PDF 每个只用第 1 页。设 `WM_TEMPLATE_DEBUG=<已存在的可写目录>` 可落裁块图与定位原文；
  非 `TemplateFallbackError` 的异常只把该页标 `failed`（异常上抛给按页 catch）；所有页都失败才把批次
  标 `failed`。页面处理异常之外，`createClient` 失败或关键进度写失败也会让批次 `failed`，按日志正文查根因。
- **manual 批次排障先看日志里的错题号匹配结果**：创建批次首条日志「创建批次，共 N 页，模式：按错题号整理（只提取题干，不判对错）」；
  「页 X：没有填写错题号，跳过」表示该页 `wrongNos` 为空、直接置 `done`；
  「页 X：未匹配到错题号 A、B（本页可用题号：…）」是模型没在该页找到对应题号，
  「页 X：错题号有歧义 A→1/2」是用「1」这类前缀匹配到多个候选，需在页面上改写完整题号；
  一个都没匹配到会抛「没有匹配到任何错题号：…」使该页 `failed`。正常完成记「页 X 完成：按错题号整理 M 道」，
  批次末尾仍可能因没有题目而显示「本批没有错题，未生成复刻卷」。manual 不生成讲解，没有「生成讲解」进度行属正常。
- **429 是提供方限流，不是批次坏了**：转写、裁图复核、讲解、表格抽取各自一个限流器，默认并发 2；
  新调用撞 429 / rate limit 后该限流器把并发临时降到 1（冷却 10s，窗口内连续成功 3 次提前恢复），
  已在跑的调用不中断，重试与退避仍由 `VlmClient` 负责。持续 429 时先保证一次只跑一个批次，必要时
  `WM_PROVIDER=deepseek` 换提供方；并发数与冷却窗口没有环境变量。
- **进度看起来“卡住”先等一个节流窗口**：批次进度最多每 5 秒落一次盘，短时间日志不更新是正常的；
  超过 5 秒仍无变化再看服务端日志，页结束 / 终态的 critical 写入失败会把批次标 `failed`，不会永停 `processing`。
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
- 英语长阅读由 `flowText` 显式分页并预留 `tailReserve`（给后面的小问与答题区留位置），不再交给
  PDFKit 隐式换页；出现材料中途断句、末尾多空白页时先查 `render.ts` 的分页参数，别动数学分支几何
- 中文字体：优先手机 `/system/fonts/NotoSansCJK-Regular.ttc`，开发机退 Arial Unicode；
  注册后用「汉字宽度≈数字两倍 + 全角括号同宽」校验，TTC family 给错会退化成乱码
- `pdfkit` 必须保持 external（打进 bundle 会触发 Next require-hook 的 `import.meta.url` 报错），
  构建后由 `packages/web/scripts/copy-pdf-assets.mjs` 把 pdfkit 及传递依赖复制进 standalone
- 找不到可用中文字体时接口 500 并提示，不会静默生成一页方块
