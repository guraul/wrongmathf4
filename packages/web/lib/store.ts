import { loadEnv } from "@wrongmath/core/env";
import { rasterizePdfToPng } from "@wrongmath/core/pdfingest";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { writeFileAtomic } from "./atomic";
import { withLock } from "./locks";

export type Status = "queued" | "processing" | "done" | "failed";

export interface PageRecord {
  /** 保存后的文件名 */
  file: string;
  /** 用户上传时的原始文件名，展示用 */
  name: string;
  status: Status;
  wrong: number;
  questions: number;
  /** 按错题号整理模式：这一页要整理的题号（用户填写） */
  wrongNos?: string[];
  error?: string;
}

import type { Animation, Explanation, Question, SubjectId } from "@wrongmath/core";

export type WrongItem = Question;

/** 批次处理时每页识别出的全部题目（含判对/判错的），供批次页手动补录到错题库 */
export interface BatchAllQuestions {
  page: number;
  name: string;
  questions: Question[];
}

/** 批次模式：graded = 老师已批改；ungraded = 学生做完未批改，系统自己判；manual = 按用户给的错题号整理题干 */
export type BatchMode = "graded" | "ungraded" | "manual";

export interface BatchRecord {
  id: string;
  createdAt: string;
  status: Status;
  /** 学科：缺省 math（老批次没有这个字段） */
  subject?: SubjectId;
  /** 缺省 graded（老批次没有这个字段） */
  mode?: BatchMode;
  /** 批次来源：缺省上传；bank-paper = 从错题库组卷生成 */
  kind?: "upload" | "bank-paper";
  /** 这份卷子批改自哪个组卷批次（题库回写用） */
  fromPaper?: string;
  /** 回写题库时判定为做对的题库条目 id（页面提供「移出题库」） */
  passedBankIds?: string[];
  pages: PageRecord[];
  /** 每页识别出的全部题目；旧批次没有这个字段 */
  allQuestions?: BatchAllQuestions[];
  /** 擦除 PDF 的文件名，与 pages 同序；没有 PDF 的批次不写 */
  pdfPaths?: string[];
  wrong: WrongItem[];
  /** 每道错题的讲解，与 wrong 同序（生成失败的位置为 null）；只在网页看，不打印 */
  explanations?: Array<Explanation | null>;
  /** 每道错题的讲解动画脚本，与 wrong 同序（未生成/失败为 null）；点开才生成 */
  animations?: Array<Animation | null>;
  /**
   * 未收录的题：老师有红色标记、但系统复核认为没写错，所以没进复刻卷。
   *
   * 典型（2026-12-05 实测）：工厂题 6.(2) 学生算出 16 块是对的，
   * 老师批的是「应写 ≈16，不要写 16块……0.12kg」——书写格式问题，判定模型没有这个类别。
   * 家长会问「这题怎么没收录」，所以把理由原样留下，卷末写出来。
   */
  excluded?: WrongItem[];
  /** 处理日志，前端直接显示，省得猜"卡在哪了" */
  log: string[];
  error?: string;
}

/**
 * 首页列表用的批次摘要。
 *
 * 列表只渲染状态、页数和错题数，不需要 wrong / explanations / animations /
 * excluded / log 这些大字段；英语卷实测完整列表约 75KB，摘要只有约 1KB。
 * 详情页仍走 `getBatch()` 返回完整 BatchRecord。
 */
export interface BatchSummaryPage {
  name: string;
  status: Status;
  wrong: number;
  questions: number;
  error?: string;
}

export interface BatchSummary {
  id: string;
  createdAt: string;
  status: Status;
  /** 学科：缺省 math（老批次没有这个字段） */
  subject?: SubjectId;
  /** 缺省 graded（老批次没有这个字段） */
  mode?: BatchMode;
  /** 批次来源：缺省上传；bank-paper = 从错题库组卷生成 */
  kind?: "upload" | "bank-paper";
  /** 这份卷子批改自哪个组卷批次（题库回写用） */
  fromPaper?: string;
  pages: BatchSummaryPage[];
  wrongCount: number;
}

export function toBatchSummary(batch: BatchRecord): BatchSummary {
  return {
    id: batch.id,
    createdAt: batch.createdAt,
    status: batch.status,
    subject: batch.subject,
    mode: batch.mode,
    kind: batch.kind,
    fromPaper: batch.fromPaper,
    pages: batch.pages.map((page) => ({
      name: page.name,
      status: page.status,
      wrong: page.wrong,
      questions: page.questions,
      error: page.error,
    })),
    wrongCount: batch.wrong.length,
  };
}

/** 仓库根：从 cwd 往上找 pnpm-workspace.yaml；找不到就用 cwd */
export function repoRoot(start = process.cwd()): string {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return start;
}

export function dataDir(): string {
  return process.env.WRONGMATH_DATA_DIR ?? join(repoRoot(), "data");
}

const BATCH_ID = /^[\w-]{1,64}$/;

/**
 * 批次 id 会直接进文件路径，必须先过白名单。
 * 不校验的话，路由参数里编码的 ../ 能拼出 data/batches 之外的路径。
 */
export function assertBatchId(id: string): string {
  if (!BATCH_ID.test(id)) throw new Error(`非法批次 id: ${id}`);
  return id;
}

/**
 * `.env` 可能在哪。
 *
 * 开发时 cwd 是 packages/web，`.env` 在仓库根；
 * Next standalone 启动后 `server.js` 会把 cwd 切到它自己所在目录（packages/web），
 * 而部署时 `.env` 通常放在应用根——所以从 cwd 逐级向上找。
 *
 * 只认含 `package.json` 的目录：避免误读到家目录或系统目录里的无关 `.env`。
 */
export function envCandidates(start = process.cwd()): string[] {
  const candidates: string[] = [join(repoRoot(start), ".env")];

  let dir = start;
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(dir, "package.json"))) candidates.push(join(dir, ".env"));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return [...new Set(candidates)];
}

/**
 * 删除整个批次目录。
 *
 * 批次是一个自包含目录：batch.json（题目/判定/讲解）、images/（原图）、worksheet.html（复刻卷）。
 * 删目录 = 这些一起没，不可恢复——所以调用方必须先让用户确认。
 * id 走 assertBatchId 白名单，避免拼出 `../` 之类的路径。
 */
export async function deleteBatch(id: string, root = dataDir()): Promise<void> {
  await rm(batchDir(id, root), { recursive: true, force: true });
}

/**
 * 按候选路径加载 `.env`（先到先得，`loadEnvFile` 不会覆盖已有变量）。
 *
 * 部署形态不同 cwd 也会不同，所以统一从 store 走这一条，别的路由别再各写一份。
 */
export function loadEnvFromCandidates(): void {
  for (const candidate of envCandidates()) loadEnv(candidate);
}

export function batchDir(id: string, root = dataDir()): string {
  return join(root, "batches", assertBatchId(id));
}

function recordPath(id: string, root = dataDir()): string {
  return join(batchDir(id, root), "batch.json");
}

/** 同一批次的读改写排一条链；key 带上数据目录，测试用的临时目录互不干扰。 */
export function withBatchLock<T>(id: string, task: () => Promise<T> | T, root = dataDir()): Promise<T> {
  return withLock(`batch:${resolve(root)}:${assertBatchId(id)}`, task);
}

/**
 * 批次的读改写：锁内重新读盘 → 修改 → 原子写回。
 *
 * 不要在锁外先读快照再调 saveBatch，否则 include 与动画写入会互相覆盖。
 * 批次不存在返回 null；存在则一定会保存修改后的 record。
 */
export async function updateBatch<T>(
  id: string,
  mutate: (record: BatchRecord) => Promise<T> | T,
  root = dataDir(),
): Promise<T | null> {
  return withBatchLock(
    id,
    async () => {
      const record = await getBatch(id, root);
      if (record === null) return null;
      const result = await mutate(record);
      await saveBatch(record, root);
      return result;
    },
    root,
  );
}

export async function createBatch(
  files: Array<{ name: string; buffer: Buffer }>,
  mode: BatchMode = "graded",
  subject: SubjectId = "math",
  fromPaper?: string,
  pdfs: Array<{ name: string; buffer: Buffer }> = [],
): Promise<BatchRecord> {
  const id = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + "-" + Math.random().toString(36).slice(2, 6);
  const dir = batchDir(id);

  await mkdir(join(dir, "images"), { recursive: true });

  const pages: PageRecord[] = [];
  for (const [index, file] of files.entries()) {
    const safe = `${String(index + 1).padStart(2, "0")}-${file.name.replace(/[^\w.\-\u4e00-\u9fa5]/g, "_")}`;
    await writeFile(join(dir, "images", safe), file.buffer);
    pages.push({ file: safe, name: file.name, status: "queued", wrong: 0, questions: 0 });
  }

  const pdfPaths: string[] = [];
  if (pdfs.length > 0) {
    await mkdir(join(dir, "pdfs"), { recursive: true });
    for (const [index, file] of pdfs.entries()) {
      const safe = `${String(index + 1).padStart(2, "0")}-${file.name.replace(/[^\w.\-\u4e00-\u9fa5]/g, "_")}.pdf`;
      await writeFile(join(dir, "pdfs", safe), file.buffer);
      pdfPaths.push(safe);
    }
  }

  const record: BatchRecord = {
    id,
    createdAt: new Date().toISOString(),
    status: "queued",
    subject,
    mode,
    ...(fromPaper === undefined ? {} : { fromPaper }),
    pages,
    ...(pdfPaths.length === 0 ? {} : { pdfPaths }),
    wrong: [],
    log: [
      `创建批次，共 ${pages.length} 页（学科：${subject === "english" ? "英语" : "数学"}）` +
        (pdfPaths.length === 0 ? "" : `，配 ${pdfPaths.length} 个擦除 PDF`),
      mode === "ungraded" ? "模式：未批改卷（系统先自动批改）" : "模式：老师已批改（找红叉错题）",
    ],
  };

  await saveBatch(record);
  return record;
}

/**
 * 按错题号整理模式的批次：PDF 每页渲染成图片，页面记录该页要整理的题号；
 * worker 只转写、不判对错。页面顺序按 PDF 文件顺序连续编号（1 起）。
 */
export async function createManualBatch(
  pdfs: Array<{ name: string; buffer: Buffer }>,
  pageCounts: number[],
  wrongByPage: Map<number, string[]>,
  subject: SubjectId = "english",
): Promise<BatchRecord> {
  const id = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + "-" + Math.random().toString(36).slice(2, 6);
  const dir = batchDir(id);
  await mkdir(join(dir, "images"), { recursive: true });
  await mkdir(join(dir, "pdfs"), { recursive: true });

  const pdfPaths: string[] = [];
  const pages: PageRecord[] = [];
  let pageNo = 1;
  for (const [index, file] of pdfs.entries()) {
    const safeName = file.name.replace(/[^\w.\-\u4e00-\u9fa5]/g, "_");
    const safePdf = `${String(index + 1).padStart(2, "0")}-${safeName}.pdf`;
    const pdfPath = join(dir, "pdfs", safePdf);
    await writeFile(pdfPath, file.buffer);
    pdfPaths.push(safePdf);
    const count = pageCounts[index] ?? 0;
    for (let page = 1; page <= count; page += 1) {
      const png = await rasterizePdfToPng(pdfPath, page);
      const safeImage = `${String(pageNo).padStart(2, "0")}-${safeName}-p${page}.png`;
      await writeFile(join(dir, "images", safeImage), png);
      pages.push({
        file: safeImage,
        name: `${file.name} 第${page}页`,
        status: "queued",
        wrong: 0,
        questions: 0,
        wrongNos: wrongByPage.get(pageNo) ?? [],
      });
      pageNo += 1;
    }
  }
  if (pages.length === 0) throw new Error("PDF 没有可处理的页面");

  const record: BatchRecord = {
    id,
    createdAt: new Date().toISOString(),
    status: "queued",
    subject,
    mode: "manual",
    pages,
    ...(pdfPaths.length === 0 ? {} : { pdfPaths }),
    wrong: [],
    log: [`创建批次，共 ${pages.length} 页，模式：按错题号整理（只提取题干，不判对错）`],
  };
  await saveBatch(record);
  return record;
}

export async function saveBatch(record: BatchRecord, root = dataDir()): Promise<void> {
  await mkdir(batchDir(record.id, root), { recursive: true });
  // 临时文件 + rename：worker 写得频繁，前端又在轮询，不能让它读到半截 JSON
  await writeFileAtomic(recordPath(record.id, root), JSON.stringify(record, null, 2));
}

export async function getBatch(id: string, root = dataDir()): Promise<BatchRecord | null> {
  try {
    return JSON.parse(await readFile(recordPath(id, root), "utf8")) as BatchRecord;
  } catch {
    return null;
  }
}

export async function listBatches(root = dataDir()): Promise<BatchRecord[]> {
  const batchesRoot = join(root, "batches");
  if (!existsSync(batchesRoot)) return [];

  const ids = await readdir(batchesRoot);
  const all = await Promise.all(ids.map((id) => getBatch(id, root)));
  return all
    .filter((b): b is BatchRecord => b !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 列表接口专用：只把首页需要的字段读出来，避免把整批题目/讲解/日志传给前端。 */
export async function listBatchSummaries(root = dataDir()): Promise<BatchSummary[]> {
  return (await listBatches(root)).map(toBatchSummary);
}

export async function writeWorksheet(id: string, html: string): Promise<string> {
  const path = join(batchDir(id), "worksheet.html");
  await writeFile(path, html, "utf8");
  return path;
}

export function worksheetPath(id: string): string {
  return join(batchDir(id), "worksheet.html");
}
