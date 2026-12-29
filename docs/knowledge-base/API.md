# API.md — 接口清单

> 最后更新: 2026-12-18 | commit: `6669ce1`
> 覆盖路径: `packages/web/app/api/**`, `packages/web/app/home-screen.tsx`, `packages/web/app/batches/**`, `packages/web/app/bank/**`, `packages/web/lib/store.ts`, `packages/web/lib/include.ts`, `packages/web/lib/bank.ts`, `packages/web/lib/bank-paper.ts`, `packages/web/lib/bank-writeback.ts`

## 状态

Next.js App Router 的 API 路由共 12 个文件（`packages/web/app/api/` 下），页面与接口同进程。
`rerun` / `debug` 仍是计划，未实现。

## 现行路由

| 方法 | 路径 | 入参 | 出参 |
|---|---|---|---|
| POST | `/api/batches` | multipart：`images`（1–5 张；单张 >0 且 ≤30 MiB、像素 ≤6000 万；真实内容只收 JPEG / PNG / WebP，HEIF 取决于 sharp 构建，MIME 仅预筛）+ 可选 `pdfs`（擦除 PDF，0–5 个，仅英语，数量必须与 `images` 相等、每页一个；单文件 ≤30 MiB、`%PDF-` 魔数）+ 可选 `mode`（`graded` 默认 / `ungraded` / `manual` 按错题号整理：仅英语，不收 `images`，必填 `pdfs`（1–5 个、可多页）+ `wrongNos`（每页一行 `2: II.1 II.5`，见「按错题号整理」），`manual` 下不校验也不处理 `fromPaper`）+ 可选 `subject`（`math` 默认 / `english`）+ 可选 `fromPaper`（来源组卷批次 id，`[\w-]{1,64}`，见「题库回写」）；原图 + PDF 合计 ≤10 个文件、总字节 ≤80 MiB；有 `Content-Length` 且请求体 >81 MiB → 413 | `{ id }`（201） |
| GET | `/api/batches` | 可选 `?subject=math\|english`：只列该学科的批次（老批次没有 `subject` 字段按 math 算）；未知学科 → 400 | `{ batches }`（摘要列表，字段按代码实际），按时间倒序 |
| GET | `/api/batches/:id` | — | `{ batch: Batch }`（含 `kind` / `fromPaper` / `passedBankIds`；配了 PDF 时含 `pdfPaths`，常规模式每页一个、与 `pages` 同序，`mode=manual` 为上传的 PDF 列表；`mode=manual` 的 `pages[]` 另含 `wrongNos`） |
| DELETE | `/api/batches/:id` | — | `{ ok: true }`；批次在 `queued` / `processing` → **409** |
| GET | `/api/batches/:id/download` | 可选 `?inline=1`（`Content-Disposition: inline`，浏览器直接渲染）、`?embed=1`（去掉打印按钮与脚本，给 iframe 预览用） | 复刻卷 HTML，**按当前代码实时渲染**；缺省 `attachment` 下载 |
| GET | `/api/batches/:id/pdf` | — | 复刻卷 PDF 字节（`application/pdf`）；没有错题 → 409 |
| GET | `/api/batches/:id/images/:name` | `name` 必须在 `batch.pages[].file` 白名单里（白名单同时挡住 `../` 路径穿越） | 原图字节，按扩展名给 `Content-Type`，长缓存 |
| POST | `/api/batches/:id/include` | JSON `{ indices: number[] }`（`batch.excluded` 的下标，非空、整数、不越界） | `{ batch }`：勾选的疑似错题并入 `wrong` 并重出复刻卷；非法 id / 非法 JSON / 下标非法 → 400，批次不存在 → 404，批次在 `queued` / `processing` → 409，复刻卷重生成失败 → 500（题目已并入，仅返回 `{ error }`） |
| POST | `/api/batches/:id/animations/:index` | 可选 `?refresh=1` 强制重生成 | `{ animation, cached }`；批次还在跑 → 409 |
| GET | `/api/batches/:id/animations/:index/view` | — | 弦图动画 HTML；该题没有 `chord` 图形 → 404（前端退回分镜版） |
| POST | `/api/batches/:id/chat` | `{ index: number, messages: [{role, content}] }` | `{ reply: string }` |
| GET | `/api/bank` | 可选 `?subject=math\|english`（按学科过滤）、`?include=all`（连软删的 `removed` 一起给，复原用）；未知学科 → 400 | `{ items: BankItem[] }`；缺省只给 `active` |
| POST | `/api/bank` | JSON `{ batchId: string, indices?: number[], extra?: Array<{ page: number, index: number }> }`；`batchId` 须匹配 `[\w-]{1,64}`；`indices` 缺省 = 该批次全部错题（带 `extra` 时缺省为空，不会顺带全量错题），元素必须是 `batch.wrong` 的整数下标；`extra` 引用 `batch.allQuestions` 里的页号 + 页内下标（系统未判错、但家长确认的题；旧批次没有 `allQuestions` → 400 提示重新跑一次） | `{ added, skipped, restored, total }`；无效 JSON / 批次 id / indices 非数组或下标非法 / extra 引用非法 → 400，批次不存在 → 404 |
| PATCH | `/api/bank/:id` | JSON `{ action: "remove" \| "restore" }`（软删 / 复原，只影响题库副本） | `{ ok: true }`；未知 action → 400，条目不存在 → 404 |
| DELETE | `/api/bank/:id` | — | `{ ok: true }`，从题库彻底删除；条目不存在 → 404 |
| POST | `/api/bank/papers` | JSON `{ subject, ids: string[] }`（1–60 个 id，元素须是字符串，且都须是 `active` 同科条目） | `{ batchId, count }`：新建 `kind=bank-paper` 批次并写复刻卷；学科不合法 / ids 非数组或为空 / 超 60 / 含非字符串 / 一道都不可用 → 400，仅部分条目不可用 → 409 |

`GET /api/batches`、`GET /api/batches/:id`、`/api/bank` 与 `/api/bank/*` 先跑 `ensureRecovered()`
（`packages/web/lib/worker.ts`）：服务重启后首个请求会把被中断的批次重新排队。

**列表摘要**（2026-12-11 起）：`GET /api/batches` 只返回首页需要的 `BatchSummary`：
`id / createdAt / status / subject / mode / kind / fromPaper / pages[] / wrongCount`，
其中 `pages[]` 仅含 `name / status / wrong / questions / error`（不含 `wrongNos`）。不返回 `wrong`、`explanations`、
`animations`、`excluded`、`log`、`passedBankIds`（英语卷完整列表实测约 75KB，摘要约 1KB）。
需要完整题目/讲解/日志时走 `GET /api/batches/:id`，详情接口不变。

## 错误约定

- 一律 `{ error: string }`，HTTP 状态码与文案对应：非法 id / 非法入参 → 400；批次或资源不存在 → 404；
  批次正在被 worker 写（`queued` / `processing`）或组卷勾选里有已删除 / 学科不符的条目 → **409**；
  上游模型失败 → 502。
- 上传：非 multipart → 400；无图 → 400；原图 >5 张 / PDF >5 个 / 原图 + PDF >10 个 / PDF 与图片数量不等
  → 400；非图片 MIME / PDF 非 `application/pdf` → 400；超单张 / 原图 + PDF 合计超 80 MiB → 400；
  像素超限 → 400；伪造 MIME、损坏图片、不支持的格式（只收 JPEG / PNG / WebP，HEIF 取决于 sharp 构建）
  → 400；PDF 非英语学科 / 非 `%PDF-` → 400；未知学科 → 400；`fromPaper` 不合法 → 400「来源卷子 id 不合法」。
  `mode=manual` 另有：非英语 / 带了 `images` / `pdfs` 为空或 >5 个 / `wrongNos` 为空或格式错误或页号 <1 或该页没写题号 /
  PDF 单文件 >30 MiB 或合计 >80 MiB / 非 `application/pdf` / 非 `%PDF-` / `wrongNos` 页号超过 PDF 总页数 /
  `pdfinfo` 或逐页渲染失败（含未装 poppler）→ 一律 400。
- **题库 / 组卷**：请求体非法 JSON、`batchId` 不合 `[\w-]{1,64}`、`indices` 非数组或下标非法、
  `action` 非 `remove` / `restore`、`ids` 非数组或为空 / 超 60 / 含非字符串 / 一道都不可用 → 400；
  条目或批次不存在 → 404；组卷仅部分条目不可用 → **409**（需刷新重试）。
- **上传请求体**：有 `Content-Length` 且超过 81 MiB → **413**（见下），其余上传校验失败均为 400。
- **请求体预检**（2026-12-11 起）：handler 最前面读 `Content-Length`，超过「整批 80 MiB + 1 MiB multipart
  开销余量」= 81 MiB 直接 **413**，不调用 `request.formData()`。余量覆盖 boundary、part 头和
  `mode` / `subject` / `fromPaper` 等小字段（10 个文件合计通常只有几 KB），正常手机拍照上传不受影响。
  没有 `Content-Length`（chunked）的请求仍走现有流程——这是**已知边界**，不能靠请求头预检，真正的
  流式 multipart 解析未做。
- 上传限制集中在 `packages/core/src/ingest/upload.ts` 的 `UPLOAD_LIMITS`：原图 5 张、PDF 5 个、合计 10 个文件，
  图片 / PDF 单文件各 30 MiB、整批 80 MiB、6000 万像素（取值理由见该文件注释）。注意：限制的是「入队前的
  二次拷贝 / 解码内存」以及「有 `Content-Length` 时的请求体大小」，**不是绝对不缓冲**——`request.formData()`
  本身仍会把整个 multipart 请求体读进内存（现在最多约 81 MiB）。随后先按 `images` + `pdfs` 的 `file.size`
  合计拒绝超限，再逐张 `arrayBuffer()`；不会把整批超限图二次读入内存或解码放大。最后用 sharp 读真实元数据并解码缩略图，
  `file.type` 只做快速预筛，不能决定放行。

## 约定

- `mode` 决定批次怎么批改（`packages/web/lib/store.ts` 的 `BatchMode`）：`graded`（默认，找红叉/批注）/
  `ungraded`（整页没红笔，系统先自动批改再挑错）/ `manual`（按用户给的错题号整理题干，不判对错）。
  上传页「卷子类型」单选（`packages/web/app/home-screen.tsx`）把它放进表单；服务端认 `ungraded` / `manual`，
  其余值一律回落 `graded`。
- `subject` 同理：首页「学科」选择块（`home-screen.tsx`）随表单提交；服务端 `isSubjectId` 校验，
  未知值 400，缺省 `math`。学科决定提示词与判分规则，见 ARCHITECTURE「学科是配置」。
- 上传同步返回 `{ id }`，管线在后台串行跑；进度靠轮询 `GET /api/batches/:id` 的 `status` 与 `pages[].status`。
  首页/批次页只在存在 `queued` / `processing` 时轮询（`packages/web/lib/polling.ts` 的
  `isActiveStatus` / `hasActiveStatus`），完成/失败即停；首次加载失败、最近一次加载失败或上传/手动动作
  待确认时，按 10s 慢速受控重试，直到成功拿到稳定状态才停（`createPollMachine`）。404 视为终止态不再重试。
  上传成功、手动动作、页面重新可见会补一次。同一时刻只保留一个在飞请求，慢的旧响应按 token 丢弃，
  不能覆盖新状态。
- **补录未判错的题**（2026-12-29 起）：批次处理时 worker 把每页识别出的全部题目写进 `batch.allQuestions`（含判对、判错；旧批次没有）。批次页的「补录未判错的题」列表展示 `verdict !== "wrong"` 的题（排除 `evidence.excludedBySubject`），勾选后用 `POST /api/bank` 的 `extra: [{page, index}]` 直接补进错题库；只进题库，不改本批 `wrong` 与复刻卷。
- **疑似错题候选清单**（`POST .../include`）：老师有标记但系统复核没判错的题进 `batch.excluded`，
  批次页勾选确认后并入 `wrong`（纯函数 `packages/web/lib/include.ts` 的 `applyIncluded` 负责校验下标、
  给 `explanations` / `animations` 补 `null` 占位，路由再重出 `worksheet.html`）。
  批次还在跑 → 409；下标越界 / 没勾选 → 400。
- **错题库入库**（`POST /api/bank`）：把批次错题复制进题库（`packages/web/lib/bank.ts` 的 `toBankItem` +
  `addToBank`）。一个条目 = 一道错题副本，只影响题库、不动原批次；去重键 = 学科 + 归一化题干 + 归一化答案，
  同键 `active` → `skipped`，同键已被软删 → `restored` 回 `active`。批次页支持整批与逐题勾选
  （`indices`）两种粒度，都走这一个接口。题库文件是 `data/bank/bank.json`（原子写，损坏时抛错不覆盖）。
- **题库条目状态**（`PATCH` / `DELETE /api/bank/:id`）：`remove` 软删（`status: removed` + `removedAt`，
  可在 `?include=all` 里复原），`delete` 彻底删；`passedAt` 由回写写入，`askedCount` 由组卷累加。
- **从错题库组卷**（`POST /api/bank/papers`）：`buildBankPaper`（`packages/web/lib/bank-paper.ts`）把条目转成
  `kind=bank-paper`、`status=done`、无 `pages` 的批次（题面 `evidence.bankItemId` 指回题库），
  路由立即 `renderBatch` 写 `worksheet.html`，并把抽中条目的 `askedCount` +1。组卷批次走正常的
  `/download` 与 `/pdf`（错题非空即可下载 PDF 打印）。
- **题库回写 passed**：组卷批次每道题带 `evidence.bankItemId`；组卷页「去做这张卷」跳到 `/?fromPaper=<batchId>`，
  上传表单带 `fromPaper`；管线跑完（`packages/web/lib/worker.ts`）若来源批次 `kind=bank-paper`，用
  `matchPassedBankItems`（`packages/web/lib/bank-writeback.ts`）按题干词元重叠度做全局一对一分配
  （一道转写题最多认领一道题库题、一道题库题也最多被认领一次；相似度 <0.6 不建边，组卷顺序仅加
  最多 0.05，分配后空闲候选差距 <0.15 或题干完全重复记 missing），做对的记 `passedAt` 并把本次
  做对的 id **覆盖**写入 `batch.passedBankIds`（`stillWrong` / `missing` 不写入）；批次页据此展示
  「这次做对了 N 道」，可一键 `PATCH /api/bank/:id { action: "remove" }` 移出题库。匹配失败/歧义
  只记 `missing`，不回写。
- **下载是实时渲染**（2026-12-07 起）：`download` 先 `getBatch()`，批次有错题就用当前代码
  `renderBatch(batch.wrong, { subject })` 现拼 HTML——排版规则（尤其英语卷）随版本变，老批次存盘的
  `worksheet.html` 是旧排版，直接读会让家长看到过期样式；只有批次读不到或 `wrong` 为空才回落读存盘文件，
  读不到就 404「还没有生成复刻卷」。
- **出卷接口都要传学科**：`download` / `pdf` / `include` 三个路由取 `getSubjectProfile(batch.subject).id`
  传给 `renderBatch` / `renderWorksheetPdf`（老批次没有 `subject` 字段时该函数按 `math` 取 profile）。
  漏传就退回数学排版——英语卷的阅读材料分块、按题型答题行全靠这个开关。
- 动画接口是**按需生成**：批次处理时不预生成，点开才调（12–20 秒），已生成的直接回 `cached: true`。
- `chat` 上下文 = 题目 + 讲解 + 最近 20 条历史（每条 content 截 2000 字符），120s 超时、不落盘，
  刷新即丢；对话失败返回 502 与 `error`。
- **擦除 PDF 上传**（2026-12-13 起）：英语批次可传 `pdfs`（前端单独 `accept="application/pdf"`），每个图片页配一个。
  上传只校验数量、大小与 `%PDF-` 魔数，不解析 PDF 内部页数（`mode=manual` 例外：用 `pdfinfo` 读页数并逐页渲染）；
  文件名写入批次 `pdfPaths`（常规模式与 `pages` 同序，`mode=manual` 为上传的 PDF 列表）。
- **按错题号整理（`mode=manual`，2026-12-17 起）**：只收英语；`images` 必须为空，`pdfs` 1–5 个、可多页，
  另必填 `wrongNos`（每页一行，写成 `2: II.1 II.5` / `第3页：IV.1 IV.2`；页号从 1 起、按多个 PDF 顺序合并编号；
  同一页多行合并、题号用空格/中英文逗号/顿号/中英文分号隔开并按规范化去重；空行忽略，不符合格式、页号 <1、
  某页没写题号或整段为空 → 400）。
  上传时同步用 `pdfinfo` 读每个 PDF 页数（poppler，缺失/失败 → 400），按 PDF 顺序把每页
  `pdftoppm` 渲染成 PNG 存进 `images/`，页面名 `<原文件名> 第N页`，并把该页要整理的题号写入
  `pages[].wrongNos`（没填写的页为 `[]`，worker 会直接标 `done` 并跳过）；错题号引用的页号超过总页数 → 400。
  成功返回 `{ id }`（201）。worker 对 `wrongNos` 非空的页只做清洁页转写一次，
  按规范化题号挑题（忽略标点/大小写，`II.1`↔`II1`、`IV.1`↔`IV1`、`II任务一1`↔`II任务一 1`；用户省略任务号时
  去任务前缀兜底，多候选报歧义不猜）→ 产出 `verdict=wrong` 的题（`id`/`sequence` 按页序跨页统一重排，
  `studentAnswer: null`、`solverAnswer: null`、`teacherMark: none`、`confidence: 1`、`figures: []`、
  `evidence: { mode: "manual", requestedNo }`），继续走现有错题卷渲染；不走仲裁与可疑单题复核、不生成讲解。
  匹配不到的题号与歧义项（附本页可用题号、候选列表）写进日志，仍有匹配时该页成功；一页一个都没匹配到则该页失败。
- **英语模板管线**：worker 对「英语且该页有 `pdfPaths`」的页走 `gradePageWithTemplate`
  （`packages/core/src/subject/english-template.ts`）：`pdftoppm -png -r 150` 转清洁页 → 单轮转写题干 →
  按题号 / 大题分组并对齐原图 → 按 `keepsRed` 逐题定红笔策略后裁块（判断/选择/无横线短答保留红笔，
  填空/改写/带横线才去红）→ 逐块判对错。转图失败、对齐相关度不足或版面不可信
  （`TemplateFallbackError`）时该页回退整页 `runPage`，`log` 记一行，批次不失败；依赖系统 poppler（`pdftoppm`），
  没装即回退。数学批次、没配 PDF 的英语批次照旧。
- 不做鉴权：只在家里局域网跑。需要外网再在反向代理层加 Basic Auth。
- 删除批次：递归删除该批次目录（`batch.json`、`images/`、`pdfs/`、`worksheet.html`），原图、擦除 PDF、
  复刻卷、答案与讲解一起删，不可恢复；前端必须先二次确认。删批次不影响已复制的题库条目。

## 计划中的路由（未实现）

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/api/batches/:id/rerun` | 重跑管线（换模型后重判） |
| GET | `/api/batches/:id/debug` | 三票明细、掩膜图、低置信项 |
