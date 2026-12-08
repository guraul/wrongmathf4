# API.md — 接口清单

> 最后更新: 2026-12-08 | commit: `1397e25`
> 覆盖路径: `packages/web/app/api/**`, `packages/web/app/home-screen.tsx`, `packages/web/lib/store.ts`, `packages/web/lib/include.ts`

## 状态

Next.js App Router 的 API 路由共 9 个文件（`packages/web/app/api/` 下），页面与接口同进程。
`rerun` / `debug` 仍是计划，未实现。

## 现行路由

| 方法 | 路径 | 入参 | 出参 |
|---|---|---|---|
| POST | `/api/batches` | multipart：`images`（可多个，仅图片，≤5 张）+ 可选 `mode`（`graded` 默认 / `ungraded`）+ 可选 `subject`（`math` 默认 / `english`） | `{ id }`（201） |
| GET | `/api/batches` | 可选 `?subject=math\|english`：只列该学科的批次（老批次没有 `subject` 字段按 math 算）；未知学科 → 400 | `{ batches: Batch[] }`，按时间倒序 |
| GET | `/api/batches/:id` | — | `{ batch: Batch }` |
| DELETE | `/api/batches/:id` | — | `{ ok: true }`；批次在 `queued` / `processing` → **409** |
| GET | `/api/batches/:id/download` | 可选 `?inline=1`（`Content-Disposition: inline`，浏览器直接渲染）、`?embed=1`（去掉打印按钮与脚本，给 iframe 预览用） | 复刻卷 HTML，**按当前代码实时渲染**；缺省 `attachment` 下载 |
| GET | `/api/batches/:id/pdf` | — | 复刻卷 PDF 字节（`application/pdf`）；没有错题 → 409 |
| GET | `/api/batches/:id/images/:name` | `name` 必须在 `batch.pages[].file` 白名单里（白名单同时挡住 `../` 路径穿越） | 原图字节，按扩展名给 `Content-Type`，长缓存 |
| POST | `/api/batches/:id/include` | JSON `{ indices: number[] }`（`batch.excluded` 的下标） | `{ batch }`：勾选的疑似错题并入错题并重出复刻卷 |
| POST | `/api/batches/:id/animations/:index` | 可选 `?refresh=1` 强制重生成 | `{ animation, cached }`；批次还在跑 → 409 |
| GET | `/api/batches/:id/animations/:index/view` | — | 弦图动画 HTML；该题没有 `chord` 图形 → 404（前端退回分镜版） |
| POST | `/api/batches/:id/chat` | `{ index: number, messages: [{role, content}] }` | `{ reply: string }` |

`GET /api/batches` 与 `GET /api/batches/:id` 先跑 `ensureRecovered()`（`packages/web/lib/worker.ts`）：
服务重启后首个请求会把被中断的批次重新排队。

## 错误约定

- 一律 `{ error: string }`，HTTP 状态码与文案对应：非法 id / 非法入参 → 400；批次或资源不存在 → 404；
  批次正在被 worker 写（`queued` / `processing`）→ **409**；上游模型失败 → 502。
- 上传：非 multipart → 400；无文件 → 400；超过 5 张 → 400；非图片 → 400；未知学科 → 400。

## 约定

- `mode` 决定批次怎么批改（`packages/web/lib/store.ts` 的 `BatchMode`）：`graded`（默认，找红叉/批注）/
  `ungraded`（整页没红笔，系统先自动批改再挑错）。上传页「卷子类型」单选（`packages/web/app/home-screen.tsx`）
  把它放进表单；服务端只认 `ungraded`，其余值一律回落 `graded`。
- `subject` 同理：首页「学科」选择块（`home-screen.tsx`）随表单提交；服务端 `isSubjectId` 校验，
  未知值 400，缺省 `math`。学科决定提示词与判分规则，见 ARCHITECTURE「学科是配置」。
- 上传同步返回 `{ id }`，管线在后台串行跑；进度靠轮询 `GET /api/batches/:id` 的 `status` 与 `pages[].status`。
- **疑似错题候选清单**（`POST .../include`）：老师有标记但系统复核没判错的题进 `batch.excluded`，
  批次页勾选确认后并入 `wrong`（纯函数 `packages/web/lib/include.ts` 的 `applyIncluded` 负责校验下标、
  给 `explanations` / `animations` 补 `null` 占位，路由再重出 `worksheet.html`）。
  批次还在跑 → 409；下标越界 / 没勾选 → 400。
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
- **不支持 PDF 上传**：前端 `accept="image/*"`，服务端校验 `Content-Type`；PDF 只做出参（`/pdf` 导出）。
- 不做鉴权：只在家里局域网跑。需要外网再在反向代理层加 Basic Auth。
- 删除批次：递归删除该批次目录（`batch.json`、`images/`、`worksheet.html`），原图、复刻卷、答案与讲解
  一起删，不可恢复；前端必须先二次确认。

## 计划中的路由（未实现）

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/api/batches/:id/rerun` | 重跑管线（换模型后重判） |
| GET | `/api/batches/:id/debug` | 三票明细、掩膜图、低置信项 |
