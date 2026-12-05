# API.md — 接口清单

> 最后更新: 2026-12-05 | commit: `d435738`
> 覆盖路径: `packages/web/app/page.tsx`, `packages/web/app/api/batches/route.ts`, `packages/web/lib/store.ts`

## 状态

**M5 落了四个接口**，其余（`rerun` / `debug`）仍只是计划。

## 现行路由（M5）

| 方法 | 路径 | 入参 | 出参 |
|---|---|---|---|
| POST | `/api/batches` | multipart，字段 `images`（可多个，仅图片）+ 可选 `mode`（`graded` 默认 / `ungraded`） | `{ id }`（201） |
| GET | `/api/batches` | — | `{ batches: Batch[] }`，按时间倒序 |
| GET | `/api/batches/:id` | — | `{ batch: Batch }`，`batch.mode` 为 `graded`（老批次缺省）或 `ungraded` |
| GET | `/api/batches/:id/download` | — | 复刻卷 HTML，`Content-Disposition: attachment` |

错误一律 `{ error: string }`：非法 id → 400；非 multipart / 无文件 / 非图片 → 400；批次不存在或结果未生成 → 404。

## 计划中的路由（未实现）

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/api/batches/:id/rerun` | 重跑管线（换模型后重判） |
| GET | `/api/batches/:id/debug` | 三票明细、掩膜图、低置信项 |

## 约定

- 所有接口返回 JSON；失败形如 `{ error: string }`，HTTP 状态码与之对应。
- 上传接口同步返回 `{ id }`，管线在后台串行跑；进度靠轮询 `GET /api/batches/:id` 的 `status` 与 `pages[].status`。
- `mode` 决定批次怎么批改（`packages/web/lib/store.ts` 的 `BatchMode`）：`graded`（默认，找红叉）/
  `ungraded`（整页没红笔，系统先自动批改再挑错）。上传页的「卷子类型」单选（`packages/web/app/page.tsx`）
  把它放进表单；服务端只认 `ungraded`，其余值一律回落 `graded`。
- **不支持 PDF**：原计划的 PDF 上传没有实现，前端 `accept="image/*"`，服务端校验 `Content-Type`。
- 不做鉴权：只在家里局域网跑。需要外网再在反向代理层加 Basic Auth。
- 不做 PDF 导出：要打印直接浏览器打印。

### POST /api/batches/[id]/chat

答案解析页的追问。请求体 `{"index":0,"messages":[{"role":"user","content":"…"}]}`，
返回 `{"reply":"…"}`；上游模型失败返回 502 与 `error`。
对话不落盘，带题目 + 讲解 + 最近 20 条历史作为上下文。

### DELETE /api/batches/[id]

删除批次：递归删除该批次目录（`batch.json`、`images/`、`worksheet.html`），
即原图、复刻卷、答案与讲解一起删，不可恢复；前端必须先二次确认。
id 非法返回 400，批次不存在返回 404；
批次处于 `queued` / `processing` 时返回 **409**（正被 worker 写，删了会被 saveBatch 重建出残缺目录），
等它跑完再删；成功返回 `{"ok":true}`。
