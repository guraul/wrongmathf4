# DATA.md — 数据与文件

> 最后更新: 2026-12-11 | commit: `06cf114`
> 覆盖路径: `packages/core/src/schema.ts`, `packages/web/lib/store.ts`, `packages/web/lib/bank.ts`, `packages/web/lib/bank-paper.ts`, `packages/web/lib/bank-writeback.ts`, `packages/web/lib/include.ts`, `packages/web/app/api/bank/papers/route.ts`

## 数据模型

## 错题库（`<dataDir>/bank/bank.json`）

```json
{ "items": [{ "id", "subject", "stem", "answer": "string|null", "figures", "originalNo",
  "source": { "batchId", "pageIndex"? }, "dedupeKey", "status": "active|removed",
  "createdAt", "passedAt?", "removedAt?", "askedCount" }] }
```

- 一条 = 一道错题的**副本**：删除/标 removed 只影响题库，不动原批次
- 去重键 `dedupeKey`：`subject|归一化题干|归一化答案`（`dedupeKeyOf`）；归一化 = 小写、去空白与标点（保留小数点，去掉句末点）
- 入库（`addToBank`）：同键已 active 跳过，同键已 removed 则恢复成 active（清 `removedAt`）
- `passedAt` 记录最近一次做对；`askedCount` 记录被组卷抽中次数
- 实现：`packages/web/lib/bank.ts`；接口 `/api/bank`
- 组卷：`POST /api/bank/papers { subject, ids }` → `buildBankPaper` 生成 `kind: "bank-paper"` 批次
  （`mode: "graded"`、`status: "done"`、`pages: []`；`wrong` 由题库条目还原，`explanations`/`animations` 补 null）
  → `saveBatch` 落盘 `batches/<id>/batch.json`、`writeWorksheet` 出 `worksheet.html`，题库侧 `askedCount +1`
  一次最多 60 道，且只接受该学科下 `active` 的条目
- 批改回写：组卷批次页「批改做完的卷子」→ 上传时带 `fromPaper`；worker 处理完按
  **题干词元重叠度 + 组卷顺序**做全局一对一分配，把本次判定对回 `evidence.bankItemId`
  （卷面空白横线已写答案、重转写标点有差异，全等匹配对不上）：题干的英文词（≥2 字母）+ 中文字，
  低于 0.6 不建边；分配后若仍有空闲候选差距 <0.15（歧义）或题干完全重复，记 `missing`。
  做对的记 `passedAt`，结果存 `passedBankIds`，批次页可勾选移出题库（软删，可复原）


五类对象，定义在 `packages/core/src/schema.ts`，用 zod 校验：

| 对象 | 关键字段 | 说明 |
|---|---|---|
| `Batch` | `id, source, createdAt, status, pages, questions, htmlPath` | 一次上传 = 一个批次 = 一份复刻卷；批次记录另带 `mode`（`graded` 默认 / `ungraded`，见下） |
| `Page` | `id, index, imagePath, width, height` | 批次里的一页 |
| `Question` | `originalNo, sequence, kind, stem, figures, teacherMark, studentAnswer, solverAnswer, verdict, confidence, evidence` | 一道题 |
| `Figure` | `type` + 参数 | 九种：`composite` / `division` / `cards` / `unitTable` / `table` / `image` / `chord` / `polygon` / `panels` |
| `Explanation` | `steps, analysis, lostPoints, teaching` | 一道错题的讲解（家长版答案页用）：解法 → 分析 → 失分原因 → 教学建议 |

约定：

- **尺寸是字符串**（`"0.8"`），不用浮点，避免 `0.1+0.2` 这类误差进契约；生成器自己做转换并报错。
- `originalNo` 保留卷面原印编号（`2(1)`、`3(5)①`），`sequence` 只用于排序。
- `mode`（`BatchMode`，`schema.ts` 的 `graded` / `ungraded`）存在 Web 侧批次记录（`packages/web/lib/store.ts`），
  不在 `Batch` 契约里；老批次缺省 `graded`，无数据迁移。决定这一批怎么批改，见 ARCHITECTURE「未批改卷模式」。
- `subject`（`SubjectId`：`math` / `english`）同样只在 Web 侧批次记录上，不在 `Batch` 契约里；
  老批次缺省 `math`。上传时由 `POST /api/batches` 写入，worker 据此取学科配置（见 ARCHITECTURE「学科是配置」）。
- `kind`（`"upload"` 缺省 / `"bank-paper"`，见 `buildBankPaper`）、`fromPaper`（本批次批改自哪个组卷批次 id）、
  `passedBankIds`（回写判定做对、可在批次页移出题库的条目 id）也只在 Web 侧批次记录的
  `BatchRecord`（`packages/web/lib/store.ts`）里：`fromPaper` 由上传入口写入，`passedBankIds` 由 worker 回写后写回。
- `excluded`（`BatchRecord.excluded?: Question[]`）：**疑似错题候选**——老师有标记（✗ / 圈注）但系统复核
  没判错、所以没进复刻卷的题，连同 `evidence.reason` 原样留着，批次页勾选确认后由
  `packages/web/lib/include.ts` 的 `applyIncluded` 移进 `wrong`（同时给 `explanations` / `animations`
  补 `null` 占位）。学科规则排除的题（听力/作文/语音，`evidence.excludedBySubject === true`）不进这个清单。
- `polygon` / `panels` 的顶点、线段、方格纸参数都进 `figures`（JSON 往返保留），渲染按包围盒归一化，模型给的尺度不影响版面。
- `teacherMark` 四值：`right` / `wrong` / `annotated`（红圈、划线等批改痕迹）/ `none`。
- `studentAnswer` 是学生写在卷面上的原样答案（家长版答案页对照用），与 `solverAnswer`（模型独立求解）分开存。
- `Explanation` 四段都有默认值，模型少给一段不至于整条解析失败；批次记录里与 `wrong` 同序存
  `explanations`（生成失败的位置为 `null`），只在网页答案页看，不进复刻卷。
- `annotationError`、`markNote` 只存在于转写与投票层，**不进 `Question` 契约**：语义复核的结论由判定层折进 `evidence.reason`（如「老师用红色标记指出此处写错：余数8米」）。
- `verdict` 三值，`unknown` 一律按 `wrong` 处理（宁可多报）。
- 转写投票的每轮结果可以在 `mergeRuns` 的返回值里拿到（`votes`），排查「为什么这题被判 none」时看它。
- `evidence` 存三票原始结论，**不进复刻卷**：`reason`、`rulesFailed`、`suspicious`（老师打勾但规则算不通）、`presenceMismatch`（模型说有标记但掩膜没找到）。
- `image` 图型的 `src`（裁好的 data URL）是可选字段，放在 schema 里而不是临时挂属性——否则 JSON 往返（存库 → 读库 → 渲染）会被剥掉，图全退化成「图略」。

## 数据库（目标，M5 引入）

SQLite，单文件 `data/wrongmath.db`：

| 表 | 列 |
|---|---|
| `batches` | `id, source, created_at, status, html_path` |
| `pages` | `id, batch_id, idx, image_path, width, height` |
| `questions` | `id, page_id, original_no, sequence, kind, stem, teacher_mark, solver_answer, verdict, confidence, evidence_json` |
| `figures` | `id, question_id, spec_json` |

`data/` 已 gitignore，不入库。

## 文件布局

存储是 JSON 文件，没有数据库（上一节的 SQLite 仍是目标，未引入）。一个批次一个自包含目录：

```
data/
├── bank/
│   └── bank.json      # 错题库：{ items: BankItem[] }，按学科 + 题干 + 答案去重
└── batches/<id>/
    ├── batch.json     # 批次记录：subject / mode / kind / fromPaper / passedBankIds / pages / wrong / excluded / explanations / animations / log
    ├── images/        # 原始上传件（每页一张）
    └── worksheet.html # 复刻卷产物（组卷批次也落这份，便于直接打印）
```

## 保留策略

原图与产物**永久保留**，不自动清理。理由：判错时能回头核对原卷；单页约 600KB，一年不过数百兆。
需要清理时手工删 `data/` 下对应目录，不做定时任务。

## 回归基准

`test/fixtures/` 存原图，`docs/错题整理_*.html` 存人工整理的成品。
golden 测试只断言结构化数据（错题集合、题干文字、图形参数），不比像素。

## 删除批次

`deleteBatch(id)` 直接删整个 `batches/<id>/` 目录。因为批次是自包含的，
删目录等于原图、复刻卷、讲解一起删——不可恢复，接口层要求前端二次确认。
