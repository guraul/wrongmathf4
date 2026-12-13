import sharp from "sharp";

import {
  alignColumns,
  alignProfiles,
  buildInkMask,
  projectInk,
  type AlignResult,
  type InkMask,
} from "../ingest/align.js";
import { removeRedInk } from "../ingest/dered.js";
import { loadImage, loadImageBuffer, prepareBufferForModel } from "../ingest/io.js";
import { rasterizePdfToPng } from "../ingest/pdf.js";
import { looksLikeSpread } from "../ingest/split.js";
import { englishProfile, isWritingSection } from "./english.js";
import type { SubjectProfile } from "./types.js";
import { normalizeQuestionNo, type RawQuestion } from "../vlm/parse.js";
import type { VlmClient } from "../vlm/client.js";
import type { BatchMode, Question } from "../schema.js";

/**
 * 英语「原图 + 擦除PDF」模板批改管线（issue #255）。
 *
 * 豆包爱学导出的擦除 PDF 没有手写、没有文字层（jsPDF 包图），拿它转成清洁页后：
 * 1. 清洁页单轮转写：题干/题号准确，同时让模型给出每道题的 `pageBox`（整页归一化范围）；
 * 2. 按题号回绕/大题标题分组（`groupQuestions`），每组用组内 pageBox 求清洁页行窗口；
 * 3. 清洁页行窗口 → 原图行投影上做滑窗相关：第一组全范围搜，之后以上一组结果为初值
 *    只搜 ±60px（连续性约束，避免被行距周期性带偏）；
 * 4. 每组分块裁原图（≤8 题/块，判断/选择类保留红笔、填空/改写类去红），
 *    逐块让视觉模型读学生答案并判定。
 *
 * 任何一步不可信就抛 `TemplateFallbackError`，由 worker 回退原来的整页识别，不整批失败。
 * 不再有「整页一块」路径：15–27 题一次判会让模型把答案和大题配错（实测）。
 */

/** 一次视觉判定最多几道题：再多模型就开始配错题干和答案 */
export const MAX_QUESTIONS_PER_CROP = 6;
/** 组窗口滑窗相关的相关度门槛：低于它就回退整页识别（宁可不做，也不按错位裁块批改） */
export const MIN_ALIGN_SCORE = 0.5;
/** 横向偏移相关度门槛：列投影对不上时左右会裁偏，同样回退 */
export const MIN_COLUMN_SCORE = 0.3;
/** 裁块四周留边：整体放大 1.1 倍，避免题干/答案贴边被切掉 */
export const CROP_SCALE = 1.1;
/**
 * 裁块窗口上下额外留多少清洁页像素：模型给的 pageBox 会有 1–3 行的偏差，
 * 留足余量才能把答案行包进来（页 3 实测偏差约 50px）。
 */
export const WINDOW_MARGIN = 160;
/** 连续性约束：下一组的偏移只在上一次映射 ±60px 内搜 */
export const CONTINUITY_OFFSET = 60;
/** 连续性约束：缩放只在上一次结果 ±0.03 内微调（同一页透视变化很小） */
export const CONTINUITY_SCALE = 0.03;

/** 清洁页转写：在原提示词后追加 pageBox 要求（模板管线定位裁块用） */
const PAGE_BOX_SYSTEM =
  '\n\n本页还要额外输出一道题的页面范围，供裁图使用：每道题必须有 "pageBox": [x0, y0, x1, y1]，' +
  "归一化到整页（0–1，原点左上），从题干第一行到这道题的答案区最后一行；" +
  "没有把握也要给近似值，绝对不能省略或给 null。";

const PAGE_BOX_USER = "\n7. 另外给每道题一个 pageBox（归一化 [x0,y0,x1,y1]），标出它在整页上的纵向范围。";

/** 模板管线没法可靠处理这一页：worker 捕获后回退 `runPage`（不整批失败） */
export class TemplateFallbackError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "TemplateFallbackError";
  }
}

export interface TemplatePageOptions {
  /** 学生原卷照片 */
  photoPath: string;
  /** 豆包爱学导出的擦除 PDF */
  pdfPath: string;
  /** PDF 页号，从 1 开始（每页一个 PDF 时传 1） */
  pageIndex?: number;
  client: VlmClient;
  mode?: BatchMode;
  /** 学科配置；默认英语。没有 `gradeBlock` 提示词的学科直接回退 */
  profile?: SubjectProfile;
  /** 注入用：测试里替换 pdftoppm（默认走 `rasterizePdfToPng`） */
  rasterizePdf?: (pdfPath: string, pageIndex: number) => Promise<Buffer>;
  onProgress?: (message: string) => void;
}

/** 清洁页上的一段纵向范围，`bottom` 不含 */
export interface CleanWindow {
  top: number;
  bottom: number;
}


/** 清洁页上的文字行带（连续有墨迹的行） */
export function textBands(profile: ArrayLike<number>, threshold: number): Array<{ top: number; bottom: number }> {
  const bands: Array<{ top: number; bottom: number }> = [];
  let start = -1;
  for (let y = 0; y <= profile.length; y++) {
    const on = y < profile.length && profile[y]! > threshold;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      if (y - start >= 4) bands.push({ top: start, bottom: y });
      start = -1;
    }
  }
  return bands;
}

/**
 * 按「最大的 N-1 个行间空白」把清洁页切成 N 段（issue #255 的自动化手工框选）。
 *
 * 不依赖模型给的 pageBox：模型坐标每次跑都在漂（实测同一页 II 组窗口能差 400px）。
 * 大题之间的空白通常大于行距，取排名前 N-1 的间隙正好等价于「手工框出每个大题」。
 */
export function splitSegments(
  profile: ArrayLike<number>,
  count: number,
  threshold: number,
): Array<{ top: number; bottom: number }> | null {
  const bands = textBands(profile, threshold);
  if (count < 1 || bands.length < count) return null;

  const gaps: Array<{ index: number; size: number }> = [];
  for (let i = 0; i + 1 < bands.length; i++) {
    gaps.push({ index: i, size: bands[i + 1]!.top - bands[i]!.bottom });
  }
  if (gaps.length < count - 1) return null;

  const cuts = gaps
    .slice()
    .sort((a, b) => b.size - a.size)
    .slice(0, count - 1)
    .map((gap) => gap.index)
    .sort((a, b) => a - b);

  const segments: Array<{ top: number; bottom: number }> = [];
  let bandStart = 0;
  for (const cut of cuts) {
    segments.push({ top: bands[bandStart]!.top, bottom: bands[cut]!.bottom });
    bandStart = cut + 1;
  }
  segments.push({ top: bands[bandStart]!.top, bottom: bands.at(-1)!.bottom });
  return segments;
}

/** 题号里的第一个数字：「II.3」→ 3、「任务二 1」→ 2（取不到返回 null） */
function leadingNumber(originalNo: string): number | null {
  const match = String(originalNo ?? "").match(/\d+/);
  return match === null ? null : Number(match[0]);
}

function normalizeSection(section: string | null | undefined): string {
  return (section ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * 把转写出来的题按大题分组。
 *
 * 主要信号是题号回绕（题号变小/重复 = 换了大题，如 I.1–I.5 后面又出现 1）；
 * 但如果两题的 `section` 相同（同一个大题里的「任务一 / 任务二」各自从 1 编号），
 * 题号回绕不算换大题。section 变了则一定换大题。
 */
export function groupQuestions(questions: readonly RawQuestion[]): RawQuestion[][] {
  const groups: RawQuestion[][] = [];
  let lastNumber: number | null = null;
  let lastSection = "";

  for (const question of questions) {
    const number = leadingNumber(question.originalNo);
    const section = normalizeSection(question.section);
    const sectionChanged = section !== "" && lastSection !== "" && section !== lastSection;
    const numberWrap = number !== null && lastNumber !== null && number <= lastNumber;
    // 同一 section 内编号重新从 1 开始（任务一/任务二）不算新大题
    const sameSectionRestart = numberWrap && section !== "" && section === lastSection;
    const startNew = groups.length === 0 || sectionChanged || (numberWrap && !sameSectionRestart);

    if (startNew) groups.push([]);
    groups[groups.length - 1]!.push(question);
    lastNumber = number ?? lastNumber;
    lastSection = section === "" ? lastSection : section;
  }

  return groups;
}

/** 去掉完全重复的题（同题号 + 同题干）；清洁页没有学生答案，重复基本是模型抄重 */
export function dedupeQuestions(questions: readonly RawQuestion[]): RawQuestion[] {
  const seen = new Set<string>();
  const kept: RawQuestion[] = [];
  for (const question of questions) {
    const key = `${normalizeQuestionNo(question.originalNo)}\u0000${question.stem.trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(question);
  }
  return kept;
}

/**
 * 模板管线的跳过规则（不裁不判，直接标 unknown）。
 *
 * 只跳过「看图也判不了」的题：没有音频的听力、整篇写作、语音辨析、纯图片题。
 * **不复用 `SubjectProfile.excludeReason`**：整页链路把 `subjective` 的改写句也排除（求解不可靠），
 * 但模板管线是模型直接读学生写的整句判语法/句意，改写句恰恰能判——页 2 的 IV 就是人工错题表里的题，
 * 照整页规则会被整组排除、全漏。
 */
export function templateSkipReason(question: RawQuestion): string | null {
  const section = (question.section ?? "").toLowerCase();
  const stem = question.stem.trim();
  if (/listen|听力|听录音/.test(section)) return "听力题需要音频，无法重做";
  if (/^listen\b/i.test(stem) || /听录音|听力部分/.test(stem)) return "听力题需要音频，无法重做";
  if (isWritingSection(section) || /作文|书面表达/.test(section)) return "作文/翻译暂不支持自动批改，需人工判断";
  if (/音标|语音|发音/.test(section) || /圈出含|圈出.*发音|读音/.test(stem) || /\/\w{1,3}\//.test(stem)) {
    return "语音辨析题机器无法判定，需人工核对";
  }
  const bare = stem.replace(/[\s（）()\[\]【】]/g, "");
  if (bare === "" || /^图片数字化$|^图片$/.test(bare) || bare.length < 2) return "题干只有图片，无法重做";
  return null;
}

/**
 * 判断/选择类题保留红笔：p3 II 任务一的 T/F 答案就是学生用红笔写的，
 * 去红会把答案擦掉（2026-12-13 实测）。填空/改写类才去红，避免把老师的红笔更正读成答案。
 */
export function keepsRed(question: RawQuestion): boolean {
  const section = question.section ?? "";
  const text = `${section}\n${question.stem}`;
  // 改写/整句答案：红笔更正最容易被读成学生答案，必须去红
  if (question.kind === "short" || question.kind === "unitFill") return false;
  if (/填空|改写|完成句子|翻译|写作|补全对话/.test(text)) return false;
  // 有横线空格的题：学生答案写在横线上，红字基本是老师更正，去红
  if (/_{2,}|＿{2,}/.test(question.stem)) return false;
  // 剩下的判断（T/F）/选择/无空格的短答：答案常直接写在括号或行首。
  // 判断题例外：老师把正确答案写在题号左边（深色），学生答案在括号里（可能是红笔），
  // 保留红笔、靠提示词只读括号；去红会把学生答案擦掉（页 3 II 任务一实测）。
  return true;
}

/**
 * 一组题按「红笔策略 + 题数」切块：一次判 ≤8 题。
 *
 * 先按 keepsRed 切成连续段（红笔策略不同不能混在一张图里判），再按 8 题封顶；
 * 同一段超过 8 题时按 8 题均分（最后一块可能略少）。
 */
export function chunkQuestions(questions: readonly RawQuestion[]): RawQuestion[][] {
  const runs: RawQuestion[][] = [];
  for (const question of questions) {
    const last = runs.at(-1);
    const currentNo = leadingNumber(question.originalNo);
    const previousNo = last === undefined ? null : leadingNumber(last.at(-1)!.originalNo);
    const reset = currentNo !== null && previousNo !== null && currentNo <= previousNo;
    // 题号回绕 = 同一页里的下一个大题（任务一/任务二各从 1 编号）；
    // 不切开的话块内题号重复，按题号配对会串题。
    if (last === undefined || keepsRed(last[0]!) !== keepsRed(question) || reset) runs.push([question]);
    else last.push(question);
  }

  const chunks: RawQuestion[][] = [];
  for (const run of runs) {
    if (run.length <= MAX_QUESTIONS_PER_CROP) {
      chunks.push(run);
      continue;
    }
    const parts = Math.ceil(run.length / MAX_QUESTIONS_PER_CROP);
    const size = Math.ceil(run.length / parts);
    for (let i = 0; i < run.length; i += size) chunks.push(run.slice(i, i + size));
  }
  return chunks;
}

/** pageBox 归一化 → 清洁页像素窗口；坏数据返回 null */
function pageBoxWindow(question: RawQuestion, cleanHeight: number): CleanWindow | null {
  const box = question.pageBox;
  if (box === null || box === undefined) return null;
  const top = Math.min(box[1], box[3]);
  const bottom = Math.max(box[1], box[3]);
  if (!(bottom - top > 0.002)) return null;
  return {
    top: Math.max(0, Math.min(1, top)) * cleanHeight,
    bottom: Math.max(0, Math.min(1, bottom)) * cleanHeight,
  };
}

/** 一组题在清洁页上的行窗口（组内 pageBox 的并集） */
export interface GroupWindow {
  questions: RawQuestion[];
  window: CleanWindow;
}

/**
 * 把题号分组映射成清洁页行窗口。
 *
 * 缺 pageBox 的题用相邻组的边界补位；所有组都没有 pageBox 时抛回退错误
 * （没有位置就没法裁块，不能退回「整页一次判」——那正是要修的错配来源）。
 */
export function planGroupWindows(groups: readonly RawQuestion[][], cleanHeight: number): GroupWindow[] {
  const raw = groups.map((questions) => {
    const windows = questions
      .map((question) => pageBoxWindow(question, cleanHeight))
      .filter((window): window is CleanWindow => window !== null);
    if (windows.length === 0) return { questions, window: null };
    return {
      questions,
      window: {
        top: Math.min(...windows.map((window) => window.top)),
        bottom: Math.max(...windows.map((window) => window.bottom)),
      },
    };
  });

  if (raw.every((group) => group.window === null)) {
    throw new TemplateFallbackError("清洁页转写没有给出题目位置（pageBox 全缺），无法裁块");
  }

  let previousBottom = 0;
  const planned: GroupWindow[] = [];
  for (let index = 0; index < raw.length; index++) {
    const group = raw[index]!;
    let window = group.window;
    if (window === null) {
      // 缺位：用上一组下沿到下一组上沿之间的区域补齐
      let nextTop = cleanHeight;
      for (let next = index + 1; next < raw.length; next++) {
        if (raw[next]?.window !== null && raw[next]?.window !== undefined) {
          nextTop = raw[next]!.window!.top;
          break;
        }
      }
      window = { top: previousBottom, bottom: Math.max(previousBottom + 8, nextTop) };
    }
    const top = Math.max(previousBottom === 0 ? 0 : previousBottom - 4, Math.min(window.top, cleanHeight - 8));
    const bottom = Math.max(top + 8, Math.min(window.bottom, cleanHeight));
    planned.push({ questions: group.questions, window: { top, bottom } });
    previousBottom = bottom;
  }

  return planned;
}

/** 把模型按块判定的结果按题号对回转写题目里；题号对不上的按出现顺序兜底 */
function matchGrades(questions: readonly RawQuestion[], grades: readonly BlockGradeLike[]): Map<RawQuestion, BlockGradeLike> {
  const matched = new Map<RawQuestion, BlockGradeLike>();
  const byNo = new Map<string, BlockGradeLike>();
  for (const grade of grades) byNo.set(normalizeQuestionNo(grade.originalNo), grade);
  // 块内题号有重复（如任务一/任务二都从 1 编号）时，题号配对必然串题，按顺序配对
  const numbers = questions.map((question) => normalizeQuestionNo(question.originalNo));
  const unique = new Set(numbers).size === numbers.length;

  const used = new Set<BlockGradeLike>();
  if (unique) {
    for (const question of questions) {
      const grade = byNo.get(normalizeQuestionNo(question.originalNo));
      if (grade !== undefined && !used.has(grade)) {
        matched.set(question, grade);
        used.add(grade);
      }
    }
  }
  const remaining = grades.filter((grade) => !used.has(grade));
  for (const question of questions) {
    if (matched.has(question)) continue;
    const grade = remaining.shift();
    if (grade !== undefined) matched.set(question, grade);
  }
  return matched;
}

interface BlockGradeLike {
  originalNo: string;
  studentAnswer: string | null;
  correctAnswer?: string | null;
  correct: boolean;
  reason: string;
}

/** 一页的模板批改；失败抛 `TemplateFallbackError`（由 worker 回退旧路径） */
export async function gradePageWithTemplate(opts: TemplatePageOptions): Promise<Question[]> {
  const pageIndex = opts.pageIndex ?? 1;
  const mode = opts.mode ?? "graded";
  const profile = opts.profile ?? englishProfile;
  const onProgress = (message: string): void => opts.onProgress?.(message);

  if (profile.gradeBlock === undefined) {
    throw new TemplateFallbackError(`学科「${profile.label}」没有配置按块批改提示词`);
  }

  const photoImg = await loadImage(opts.photoPath);
  if (looksLikeSpread(photoImg.width, photoImg.height)) {
    throw new TemplateFallbackError("照片是并排两页，模板管线按单页处理");
  }

  let cleanBuffer: Buffer;
  try {
    cleanBuffer = await (opts.rasterizePdf ?? rasterizePdfToPng)(opts.pdfPath, pageIndex);
  } catch (error) {
    throw new TemplateFallbackError(`PDF 转图失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const cleanImg = await loadImageBuffer(cleanBuffer);
  onProgress(`清洁页 ${cleanImg.width}×${cleanImg.height}，原图 ${photoImg.width}×${photoImg.height}`);

  const prepared = await prepareBufferForModel(cleanBuffer);
  const cleanDataUrl = `data:image/png;base64,${prepared.buffer.toString("base64")}`;

  let transcribed: RawQuestion[];
  try {
    const page = await opts.client.transcribe(cleanDataUrl, mode, profile, { redRemoved: true });
    transcribed = page.questions;
  } catch (error) {
    throw new TemplateFallbackError(`清洁页转写失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const questions = dedupeQuestions(
    transcribed.filter((question) => question.originalNo.trim() !== "" && question.stem.trim() !== ""),
  );
  if (questions.length === 0) throw new TemplateFallbackError("清洁页没转写出可批改的题目");
  onProgress(`清洁页转写 ${questions.length} 题（单轮）`);

  const grouped = groupQuestions(questions);
  const cleanMask = buildInkMask(cleanImg);
  const photoMask = buildInkMask(photoImg);
  const cleanRow = projectInk(cleanMask, "row");
  const photoRow = projectInk(photoMask, "row");

  // 大题范围让模型在清洁页上粗定位（替代手工框选），再靠行投影相关校准。
  // 不用逐题 pageBox：模型给的逐题坐标每次跑都在漂（同一页能差 400px）。
  let sections: Array<{ top: number; bottom: number }> | null = null;
  try {
    sections = await opts.client.locateSections(cleanDataUrl, grouped.length);
  } catch {
    sections = null;
  }
  if (sections === null) {
    throw new TemplateFallbackError(`清洁页版面分析没给出 ${grouped.length} 个大题的范围`);
  }
  // 把模型给的粗边界吸附到最近的文字行，消除 ±20px 噪声
  const bandThreshold = Math.max(6, Math.max(...cleanRow) * 0.04);
  const bands = textBands(cleanRow, bandThreshold);
  const snap = (value: number, edges: number[]): number => {
    let best = value;
    let bestDistance = cleanImg.height * 0.03;
    for (const edge of edges) {
      const distance = Math.abs(edge - value);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = edge;
      }
    }
    return best;
  };
  const tops = bands.map((band) => band.top);
  const bottoms = bands.map((band) => band.bottom);
  const groups = grouped.map((groupQuestionsInGroup, index) => {
    const rawTop = Math.max(0, Math.round(sections![index]!.top * cleanImg.height));
    const rawBottom = Math.min(cleanImg.height, Math.round(sections![index]!.bottom * cleanImg.height));
    const top = snap(rawTop, tops);
    const bottom = Math.max(top + 8, snap(rawBottom, bottoms));
    return { questions: groupQuestionsInGroup, window: { top, bottom } };
  });
  onProgress(
    `按题号分成 ${groups.length} 组（版面分析定位大题）：` +
      groups.map((group) => `${Math.round(group.window.top)}–${Math.round(group.window.bottom)}`).join(" / "),
  );

  // 学科规则排除的题（听力/作文/语音）不裁不判：省调用，也不会把无法重做的题判成错
  const excluded = new Map<RawQuestion, string>();
  for (const question of questions) {
    const reason = templateSkipReason(question);
    if (reason !== null) excluded.set(question, reason);
  }

  // 第一组全范围搜；之后用上一组的映射做初值，只在 ±60px / ±0.03 内微调
  let previous: { scale: number; offsetPage: number } | null = null;
  let xMapping: { scale: number; offset: number } | null = null;
  let chunkIndex = 0;
  const graded = new Map<RawQuestion, { grade: BlockGradeLike; block: number; align: AlignResult }>();

  for (const [groupIndex, group] of groups.entries()) {
    const { top, bottom } = group.window;
    const cleanSlice = cleanRow.slice(top, bottom);

    let align: AlignResult;
    if (previous === null) {
      align = alignProfiles(cleanSlice, photoRow);
    } else {
      align = alignProfiles(cleanSlice, photoRow, {
        scaleMin: previous.scale - CONTINUITY_SCALE,
        scaleMax: previous.scale + CONTINUITY_SCALE,
        // 清洁页 local 0 对应原图 expectedTop：上一次映射在 top 处预测的原图行
        offsetMin: previous.scale * top + previous.offsetPage - CONTINUITY_OFFSET,
        offsetMax: previous.scale * top + previous.offsetPage + CONTINUITY_OFFSET,
      });
    }
    if (align.score < MIN_ALIGN_SCORE) {
      throw new TemplateFallbackError(
        `第 ${groupIndex + 1} 组纵向对齐相关度 ${align.score.toFixed(2)} 低于 ${MIN_ALIGN_SCORE}`,
      );
    }
    // photo = scale * cleanPageY + offsetPage
    const offsetPage = align.offset - align.scale * top;
    previous = { scale: align.scale, offsetPage };

    if (xMapping === null) {
      const cleanCol = projectInk(cleanMask, "column");
      const photoCol = projectInk(photoMask, "column");
      const column = alignColumns(cleanCol, photoCol, align.scale);
      if (column.score < MIN_COLUMN_SCORE) {
        throw new TemplateFallbackError(
          `横向对齐相关度 ${column.score.toFixed(2)} 低于 ${MIN_COLUMN_SCORE}`,
        );
      }
      xMapping = { scale: align.scale, offset: column.offset };
    }

    onProgress(
      `第 ${groupIndex + 1}/${groups.length} 组：${group.questions.length} 题，` +
        `清洁页行 ${Math.round(top)}–${Math.round(bottom)}，缩放 ${align.scale}、相关度 ${align.score.toFixed(2)}`,
    );

    for (const chunk of chunkQuestions(group.questions.filter((question) => !excluded.has(question)))) {
      // 用整组窗口裁，而不是按 chunk 的 pageBox 缩窗：模型给的 pageBox 常短 1–2 行，
      // 缩窗会把组尾的题（p3 III 任务二第 3 题）和判断题的短文上下文一起切掉。
      const window = group.window;
      const marginTop = Math.max(0, window.top - WINDOW_MARGIN);
      const marginBottom = Math.min(cleanImg.height, window.bottom + WINDOW_MARGIN);
      const photoTop = previous.scale * marginTop + previous.offsetPage;
      const photoBottom = previous.scale * marginBottom + previous.offsetPage;
      const left = xMapping.offset;
      const right = xMapping.offset + xMapping.scale * cleanImg.width;
      const crop = padBox(
        { left, top: photoTop, width: right - left, height: photoBottom - photoTop },
        photoImg.width,
        photoImg.height,
      );

      const redPresent = keepsRed(chunk[0]!);
      let cropDataUrl: string;
      try {
        const cropPng = await sharp(Buffer.from(photoImg.data), {
          raw: { width: photoImg.width, height: photoImg.height, channels: 4 },
        })
          .extract(crop)
          .png()
          .toBuffer();
        const bytes = redPresent ? cropPng : (await removeRedInk(cropPng, { loose: true })).buffer;
        const debugDir = process.env.WM_TEMPLATE_DEBUG;
        if (debugDir !== undefined) {
          await sharp(bytes).toFile(`${debugDir}/block-${chunkIndex + 1}${redPresent ? "-red" : ""}.png`);
        }
        cropDataUrl = `data:image/png;base64,${bytes.toString("base64")}`;
      } catch (error) {
        throw new TemplateFallbackError(`第 ${chunkIndex + 1} 块裁图失败：${error instanceof Error ? error.message : String(error)}`);
      }

      let grades: BlockGradeLike[];
      try {
        grades = await opts.client.gradeBlock(cropDataUrl, chunk, profile, { redPresent });
      } catch (error) {
        throw new TemplateFallbackError(
          `第 ${chunkIndex + 1} 块视觉判定失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }

      onProgress(
        `  第 ${chunkIndex + 1} 块：${chunk.length} 题（${redPresent ? "保留红笔" : "去红"}），` +
          `裁 ${crop.width}×${crop.height}`,
      );

      if (process.env.WM_TEMPLATE_DEBUG !== undefined) {
        console.log("  grades:", JSON.stringify(grades.map((g) => ({ no: g.originalNo, ans: g.studentAnswer, ok: g.correct }))));
      }
      const matched = matchGrades(chunk, grades);

      // 判「对」的题再过一遍：模型的漏判集中在两处——手写细节读错（drinks→drink）、
      // 判断题自己算真假不稳。第二次只看这些题，任一判错就按错处理。
      const rights = chunk.filter((question) => {
        const grade = matched.get(question);
        return grade !== undefined && grade.correct && grade.studentAnswer !== null;
      });
      if (!isTfChunk(chunk) && rights.length > 0) {
        try {
          // 判对的题放大 1.6 倍再看：手写细节（drinks 末尾的 s）在原尺寸下容易读丢
          const zoom = await sharp(Buffer.from(cropDataUrl.split(",")[1]!, "base64"))
            .resize({ width: Math.round(crop.width * 1.6) })
            .png()
            .toBuffer();
          const zoomUrl = `data:image/png;base64,${zoom.toString("base64")}`;
          const second = await opts.client.gradeBlock(zoomUrl, rights, profile, { redPresent });
          const again = matchGrades(rights, second);
          for (const question of rights) {
            const first = matched.get(question)!;
            const reread = again.get(question);
            if (reread !== undefined && reread.correct === false && reread.studentAnswer !== null) {
              matched.set(question, {
                ...first,
                correct: false,
                studentAnswer: reread.studentAnswer,
                reason: `复核：${reread.reason}`,
              });
              onProgress(`  复核改判错：${question.originalNo}「${reread.studentAnswer}」`);
            }
          }
        } catch {
          // 复核失败保留第一次判定，不影响整页
        }
      }

      // 判错的题再复核一次：防模型把对的判错（will go 这类）
      const wrongs = chunk.filter((question) => {
        const grade = matched.get(question);
        return grade !== undefined && !grade.correct && grade.studentAnswer !== null;
      });
      if (!isTfChunk(chunk) && wrongs.length > 0) {
        try {
          const third = await opts.client.gradeBlock(cropDataUrl, wrongs, profile, { redPresent });
          const again = matchGrades(wrongs, third);
          for (const question of wrongs) {
            const first = matched.get(question)!;
            const reread = again.get(question);
            const sameAnswer =
              reread !== undefined &&
              reread.studentAnswer !== null &&
              reread.studentAnswer.trim().toLowerCase() === (first.studentAnswer ?? "").trim().toLowerCase();
            if (reread !== undefined && reread.correct && sameAnswer) {
              matched.set(question, {
                ...first,
                correct: true,
                correctAnswer: reread.correctAnswer ?? first.correctAnswer,
                reason: `复核：${reread.reason}`,
              });
              onProgress(`  复核改判对：${question.originalNo}`);
            }
          }
        } catch {
          // 复核失败保留第一次判定
        }
      }

      for (const question of chunk) {
        const grade = matched.get(question);
        if (grade !== undefined) {
          graded.set(question, {
            grade,
            block: chunkIndex + 1,
            align: { scale: previous.scale, offset: previous.offsetPage, score: align.score },
          });
        }
      }
      chunkIndex += 1;
    }
  }

  // 按页面原顺序产出：被排除的题也保留（标 unknown + 理由），但没裁块也没花模型调用
  const result: Question[] = [];
  let sequence = 1;
  for (const question of groups.flatMap((group) => group.questions)) {
    const info = graded.get(question);
    const excludedReason = excluded.get(question);
    if (info === undefined && excludedReason !== undefined) {
      result.push(buildExcludedQuestion(question, excludedReason, sequence, profile));
    } else {
      result.push(
        buildQuestion(
          question,
          info?.grade,
          sequence,
          info?.block ?? 0,
          info?.align ?? { scale: 0, offset: 0, score: 0 },
          profile,
        ),
      );
    }
    sequence += 1;
  }
  return result;
}

/** 学科规则排除的题：不裁不判，产出 unknown + 排除理由 */
function buildExcludedQuestion(
  raw: RawQuestion,
  reason: string,
  sequence: number,
  profile: SubjectProfile,
): Question {
  const question = buildQuestion(raw, undefined, sequence, 0, { scale: 0, offset: 0, score: 0 }, profile);
  question.verdict = "unknown";
  question.confidence = 0;
  question.solverAnswer = null;
  question.evidence = { mode: "template", reason, excludedBySubject: true };
  return question;
}

/** 清洁页转写用：在学科提示词后追加 pageBox 要求（只影响这一次调用，不改全局配置） */
function withPageBoxPrompt(profile: SubjectProfile): SubjectProfile {
  return {
    ...profile,
    transcribe: {
      system: profile.transcribe.system + PAGE_BOX_SYSTEM,
      user: profile.transcribe.user + PAGE_BOX_USER,
      userUngraded: profile.transcribe.userUngraded,
    },
  };
}

/** 裁块四周放大 `CROP_SCALE` 倍并夹到图内 */
function padBox(
  box: { left: number; top: number; width: number; height: number },
  imageWidth: number,
  imageHeight: number,
): { left: number; top: number; width: number; height: number } {
  const width = Math.max(8, box.width) * CROP_SCALE;
  const height = Math.max(8, box.height) * CROP_SCALE;
  const left = box.left + box.width / 2 - width / 2;
  const top = box.top + box.height / 2 - height / 2;
  const x = Math.max(0, Math.min(imageWidth - 1, Math.round(left)));
  const y = Math.max(0, Math.min(imageHeight - 1, Math.round(top)));
  return {
    left: x,
    top: y,
    width: Math.max(1, Math.min(imageWidth - x, Math.round(width))),
    height: Math.max(1, Math.min(imageHeight - y, Math.round(height))),
  };
}

/** 判断题块：答案在括号里，老师用红圈标错；这类题不做二次复核，避免模型反复改判 */
function isTfChunk(chunk: readonly RawQuestion[]): boolean {
  return chunk.some((question) => /\(\s*\)/.test(question.stem));
}

/** T/F 与选项字母用代码直接比对；其它题型仍以模型判定为准（语义等价没法字符串比） */
function compareTfOrChoice(student: string | null, correct: string | null): boolean | null {
  const tf = (value: string): "T" | "F" | null => {
    const v = value.trim().toLowerCase();
    if (/^(t|true|正确|对)$/.test(v)) return "T";
    if (/^(f|false|错误|错)$/.test(v)) return "F";
    return null;
  };
  if (student === null || correct === null) return null;
  const a = tf(student);
  const b = tf(correct);
  if (a !== null || b !== null) return a !== null && b !== null ? a === b : null;
  const sa = student.trim().toLowerCase();
  const ca = correct.trim().toLowerCase();
  if (/^[a-f]$/.test(sa) && /^[a-f]$/.test(ca)) return sa === ca;
  // 填空/改写：去掉标点与多余空白后逐字一致，直接判对（等价改写交给模型）
  const norm = (value: string): string =>
    value.toLowerCase().replace(/[.,!?;:'"“”‘’]/g, "").replace(/\s+/g, " ").trim();
  if (norm(student) === norm(correct)) return true;
  return null;
}

function buildQuestion(
  raw: RawQuestion,
  grade: BlockGradeLike | undefined,
  sequence: number,
  blockIndex: number,
  align: { scale: number; offset: number; score: number },
  profile: SubjectProfile,
): Question {
  const evidence: Record<string, unknown> = {
    mode: "template",
    block: blockIndex,
    align: { scale: align.scale, offset: align.offset, score: align.score },
  };
  if (grade !== undefined) {
    if (grade.reason !== "") evidence.reason = grade.reason;
  } else {
    evidence.reason = "视觉模型没有返回这道题的判定";
  }

  const question: Question = {
    id: `q${sequence}`,
    originalNo: raw.originalNo.trim(),
    sequence,
    kind: raw.kind,
    stem: raw.stem,
    figures: [],
    teacherMark: "none",
    studentAnswer: grade?.studentAnswer ?? null,
    solverAnswer: grade?.correctAnswer ?? null,
    verdict:
      grade === undefined
        ? "unknown"
        : grade.studentAnswer === null
          ? "unknown"
          : (compareTfOrChoice(grade.studentAnswer, grade.correctAnswer ?? null) ?? grade.correct)
            ? "right"
            : "wrong",
    confidence: grade === undefined ? 0 : grade.studentAnswer === null ? 0.4 : 0.8,
    evidence,
  };
  if (grade !== undefined && !grade.correct && grade.studentAnswer === null) {
    // 没读到学生答案时判 unknown：模型漏读 ≠ 学生写错，不能拿来凑错题
    evidence.reason = grade.reason === "" ? "模型没读到学生答案，按 unknown 处理" : `${grade.reason}（没读到学生答案，按 unknown 处理）`;
  }

  // 看图也判不了的题（听力/写作/语音）不参与判错
  const excluded = templateSkipReason(raw);
  if (excluded !== null && excluded !== undefined) {
    question.verdict = "unknown";
    question.confidence = 0;
    question.solverAnswer = null;
    question.evidence = { ...question.evidence, reason: excluded, excludedBySubject: true };
  }

  return question;
}
