# OPERATIONS.md — 运行、部署与踩坑

> 最后更新: 2026-12-04 | commit: `2e5a5e5`
> 覆盖路径: `packages/web/next.config.mjs`, `packages/web/lib/store.ts`, `packages/web/lib/worker.ts`, `.dsh/pipeline.json`, `pnpm-workspace.yaml`, `packages/core/src/ingest/io.ts`, `packages/core/src/pipeline/run.ts`, `packages/core/src/cli/mask.ts`

## 环境变量

| 变量 | 缺省 | 用途 |
|---|---|---|
| `PORT` | `19238` | Web 端口（`packages/web` 的 dev/start 读它） |
| `OPENCODE_GO_API_KEY` | 无 | **默认提供方** opencode go 的 key（也认 `OPENCODE_API_KEY`） |
| `DEEPSEEK_API_KEY` | 无 | 备用：DeepSeek 官方接口 |
| `WM_PROVIDER` | 自动 | 强制指定 `opencode-go` / `deepseek`，写了不存在的值直接报错 |
| `WRONGMATH_DATA_DIR` | 仓根 `data/` | 上传件与产物根目录（`packages/web/lib/store.ts` 读它） |
| `WM_PRINT_AGENT` | 无 | 打印代理地址（如 `http://192.168.0.104:19500`），网页「直接打印」用 |

模型提供方与 key 的对应关系：

| 提供方 | 端点 | 模型 | 取 key |
|---|---|---|---|
| `opencode-go`（默认） | `https://opencode.ai/inference/go/openai/v1/chat/completions` | `deepseek-v4.1-flash` | `OPENCODE_GO_API_KEY` → `OPENCODE_API_KEY` |
| `deepseek` | `https://api.deepseek.com/chat/completions` | `deepseek-flash` | `DEEPSEEK_API_KEY` |

选法：`WM_PROVIDER` 有值就用它（缺 key 直接报错，不静默换），否则按上表顺序找第一个配了 key 的。
`.env` 由 `process.loadEnvFile()` 自动加载（Node 自带，不引 dotenv），文件不存在就跳过。

**真机耗时**：整卷转写单次 110–175 秒（推理占约 1 万 tokens），两轮投票后约 5 分钟/页；
`maxTokens` 必须给到 32000，16000 会出现 JSON 被截断。

`response_format: json_object` 只对 DeepSeek 官方发送——opencode go 的网关没验证过是否支持，
关掉它不影响解析（`extractJson` 自己会剥围栏找 JSON）。`WM_ENDPOINT` 可临时把请求指向别的端点。

**opencode go 必须带 `x-opencode-session` 请求头**，缺了返回 `MissingSessionID`；
无 key 或 key 无效返回 401 `authentication_error: Invalid credential`（两者都实测过）。

`.env` 不入库。检查配置只输出存在性，不打印值。

## 本地运行

```bash
pnpm install          # 首次
pnpm test             # 契约 + 图像输入测试
pnpm typecheck        # 类型检查
pnpm dev              # http://localhost:19238（PORT 可覆盖）
pnpm build            # Next standalone 构建
pnpm mask test/fixtures/2026-11-17/p1-geo5.jpg /tmp/mask.png   # 红笔掩膜可视化
pnpm judge test/fixtures/2026-11-17/p1-geo5.jpg --mask test/fixtures/2026-11-17/p1-geo5.jpg  # 判定报告（需 key）
pnpm judge --replay test/fixtures/2026-11-17/page1.replay.json --mask test/fixtures/2026-11-17/p1-geo5.jpg  # 离线复算
pnpm render test/fixtures/2026-11-17/wrong.json test/screenshots/worksheet.html  # 渲染复刻卷（自动建目录）
```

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
（`packages/web/lib/worker.ts`）、打印接口（`app/api/batches/[id]/print/route.ts`）都调它；
答案页对话接口自己逐个 `loadEnv`（`app/api/batches/[id]/chat/route.ts`）。

批次跑完会**逐题生成讲解**（进度日志「生成讲解 n/m」），单题失败只记日志、占 `null`，
不阻断批次；服务重启后首个批次请求会自动接回被中断的批次（`worker.ts` 的 `ensureRecovered()`，
进度日志「服务重启过，这个批次被中断，已自动重新排队」）。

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
- **图片不要预先缩小**：V1 把图缩到 2000px 宽导致小字糊掉，V2 改成放大 2–3 倍再送模型。
- **`low` 档位会压到 512×512**：模型接口的 `detail` 必须用 `original`，否则 10px 的字直接不可读。
- **批次进度里的「一处裁图外扩 N%」不是报错**：`image` 图型裁原图时按边检外框线（`packages/core/src/ingest/io.ts` 的 `cropToDataUrl`），检出被切断就逐级外扩重裁，外扩比例由 `packages/core/src/pipeline/run.ts` 写进进度日志；复刻卷里出现「图略」占位才是裁图失败（框越界或过小）。
- **进度里的「第 X 题的表格已从截图重抽成结构化表格」不是报错**：题干指向下表、图型却是 `image` 时，`run.ts` 会调 `judge/tables.ts` 兜底抽回（每页最多 3 次），失败保留原图。
- **讲解生成失败不影响批次**：进度日志出现「讲解生成失败（题号）」只代表这题的家长版讲解占 `null`，批次照常完成。
- **答案页动画首次点开要等**：按题生成（通常 8–20 秒，90 秒超时快速失败），生成后缓存进 `batch.json` 的 `animations`，再点秒开；「看动画」按钮点了没反应先看服务端日志。
- **Android 上 `ps` 看不到进程命令行**：要杀掉占端口的进程，先从 `/proc/net/tcp` 取 socket inode，
  再扫 `/proc/*/fd` 找持有者。`/tmp` 在 Termux 里不可写，临时文件放 `$HOME`。

## 直接打印（绕过系统打印对话框）

安装系统打印机驱动太麻烦，而在浏览器里点打印只会弹出"另存为 PDF"，
所以卷子打印走**服务端直连**：

```
网页「直接打印（HP）」
  → POST /api/batches/<id>/print
  → 打印代理（Mac，:19500）
      Chrome headless --print-to-pdf
      → PyMuPDF 逐页转 JPEG@150dpi（A4 = 1240×1754）
      → ipptool Print-Job 逐页发到 ipp://192.168.0.106:631/ipp/print
```

启动代理（那台有 Chrome 的 Mac 上）：

```bash
pnpm print-agent            # 监听 :19500
```

手机端 `.env` 里配置代理地址（IP 变了要跟着改）：

```
WM_PRINT_AGENT=http://192.168.0.104:19500
```

- 代理必须与打印机、手机在同一 WiFi
- 代理是串行处理：一次只跑一个打印任务，免得打乱打印机队列
- `GET /health` 可自检；代理没启动时网页会明确报"连不上打印代理"，不会静默失败

## 弦图动画（复用手调模板）

`packages/core/src/anim/chordTemplate.ts` 是 2026-12-03 手调那版动效的**参数化移植**
（原型：`test/compare/2026-12-03/animation/q9-2d.html`）。

- 几何参数直接来自题目的 chord 图形（`legA`/`legB`/`unit`），不调用模型
- 画面、字幕、进度条同源，所以不会出现「图配不上字幕」
- 播放倍速 0.6（给小朋友跟上），可拖进度条
- 页面：`GET /api/batches/<id>/animations/<index>/view`（没有 chord 图形的题返回 404，
  前端退回模型分镜版）
- 边长不是整数（勾股不是整平方）时拒绝渲染，避免页面出现小数乱标
