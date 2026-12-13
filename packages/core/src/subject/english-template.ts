import sharp from "sharp";

import {
  alignBlock,
  alignColumns,
  buildInkMask,
  detectBlocks,
  projectInk,
  type Block,
} from "../ingest/align.js";
import { removeRedInk } from "../ingest/dered.js";
import { loadImage, loadImageBuffer, prepareBufferForModel } from "../ingest/io.js";
import { rasterizePdfToPng } from "../ingest/pdf.js";
import { looksLikeSpread } from "../ingest/split.js";
import { englishProfile } from "./english.js";
import type { SubjectProfile } from "./types.js";
import { normalizeQuestionNo, type RawQuestion } from "../vlm/parse.js";
import type { VlmClient } from "../vlm/client.js";
import type { BatchMode, Question } from "../schema.js";

/**
 * 英语「原图 + 擦除PDF」模板批改管线（issue #255）。
 *
 * 豆包爱学导出的擦除 PDF 没有手写、没有文字层（jsPDF 包图），拿它转成清洁页后：
 * 1. 清洁页转写一次 → 题干/题号（无手写干扰，准）；
 * 2. 按题号回绕/大题标题把题分组成大题；
 * 3. 清洁页与原图各自按「明显大于常规行距的空白」切块，块数对得上就按顺序配对；
 * 4. 每块求纵向仿射 + 横向偏移，在原图上裁块、去红；
 * 5. 视觉模型只看裁块读学生答案并逐题判对错，产出与 `Question` 契约一致的结果。
 *
 * 任何一步不可信都抛 `TemplateFallbackError`，由 worker 回退到原来的整页识别，
 * 不整批失败（PDF 转图失败、对齐 score < 0.5、块数对不上都是这种情况）。
 */

/** 切块的空白倍数：明显大于常规行距的空白才当大题分界 */
export const BLOCK_GAP_FACTOR = 1.8;
/** 纵向对齐相关度门槛：低于它就回退整页识别（宁可不做，也不按错位裁块批改） */
export const MIN_ALIGN_SCORE = 0.5;
/** 横向偏移相关度门槛：列投影对不上时左右会裁偏，同样回退 */
export const MIN_COLUMN_SCORE = 0.3;
/** 裁块时四周留边：整体放大 1.1 倍，避免题干/答案贴边被切掉 */
export const CROP_SCALE = 1.1;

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

interface PlannedBlock {
  clean: Block;
  photo: Block;
  questions: RawQuestion[];
}

/** 题号里的第一个数字：「II.3」→ 3、「任务二 1」→ 2（取不到返回 null） */
function leadingNumber(originalNo: string): number | null {
  const match = originalNo.match(/\d+/);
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

export interface BlockPairing {
  pairs: PlannedBlock[];
  /** 不能按块配对时的原因（调用方降级为整页一块） */
  fallback: string | null;
}

/**
 * 清洁页块 / 原图块 / 题号分组按顺序配对。
 *
 * 三个数量必须完全一致才按块做：清洁页和原图切出来的块是「大题」区域，
 * 与题号分组一一对应。对不上就整页一个大块——错位裁块会让学生答案和题干张冠李戴，
 * 比整页判得粗更糟。
 */
export function pairBlocks(
  cleanBlocks: readonly Block[],
  photoBlocks: readonly Block[],
  groups: readonly RawQuestion[][],
): BlockPairing {
  if (cleanBlocks.length !== photoBlocks.length) {
    return { pairs: [], fallback: `清洁页切出 ${cleanBlocks.length} 块、原图切出 ${photoBlocks.length} 块，数量不一致` };
  }
  if (cleanBlocks.length !== groups.length) {
    return { pairs: [], fallback: `切出 ${cleanBlocks.length} 块、题号分成 ${groups.length} 组，数量不一致` };
  }
  if (cleanBlocks.length === 0) return { pairs: [], fallback: "没有切出任何题块" };
  return {
    pairs: cleanBlocks.map((clean, index) => ({ clean, photo: photoBlocks[index]!, questions: groups[index]! })),
    fallback: null,
  };
}

/** 把模型按块判定的结果按题号对回转写题目里；题号对不上的按出现顺序兜底 */
function matchGrades(questions: readonly RawQuestion[], grades: readonly BlockGradeLike[]): Map<RawQuestion, BlockGradeLike> {
  const matched = new Map<RawQuestion, BlockGradeLike>();
  const byNo = new Map<string, BlockGradeLike>();
  for (const grade of grades) byNo.set(normalizeQuestionNo(grade.originalNo), grade);

  const used = new Set<BlockGradeLike>();
  for (const question of questions) {
    const grade = byNo.get(normalizeQuestionNo(question.originalNo));
    if (grade !== undefined && !used.has(grade)) {
      matched.set(question, grade);
      used.add(grade);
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

  const groups = groupQuestions(questions);
  const cleanMask = buildInkMask(cleanImg);
  const photoMask = buildInkMask(photoImg);
  const cleanRow = projectInk(cleanMask, "row");
  const photoRow = projectInk(photoMask, "row");
  const cleanBlocks = detectBlocks(cleanRow, { gapFactor: BLOCK_GAP_FACTOR });
  const photoBlocks = detectBlocks(photoRow, { gapFactor: BLOCK_GAP_FACTOR });
  const pairing = pairBlocks(cleanBlocks, photoBlocks, groups);

  let plans: PlannedBlock[];
  if (pairing.fallback === null) {
    plans = pairing.pairs;
    onProgress(`按大题切成 ${plans.length} 块，逐块对齐`);
  } else {
    plans = [{ clean: { start: 0, end: cleanImg.height }, photo: { start: 0, end: photoImg.height }, questions }];
    onProgress(`${pairing.fallback}，降级为整页一块`);
  }

  const result: Question[] = [];
  let sequence = 1;
  for (const [index, plan] of plans.entries()) {
    const cleanLength = plan.clean.end - plan.clean.start;
    const rowAlign = alignBlock(
      cleanRow.slice(plan.clean.start, plan.clean.end),
      photoRow.slice(plan.photo.start, plan.photo.end),
    );
    if (rowAlign.score < MIN_ALIGN_SCORE) {
      throw new TemplateFallbackError(
        `第 ${index + 1} 块纵向对齐相关度 ${rowAlign.score.toFixed(2)} 低于 ${MIN_ALIGN_SCORE}`,
      );
    }

    const cleanCol = projectInk(cleanMask, "column", { from: plan.clean.start, to: plan.clean.end });
    const photoCol = projectInk(photoMask, "column", { from: plan.photo.start, to: plan.photo.end });
    const colAlign = alignColumns(cleanCol, photoCol, rowAlign.scale);
    if (colAlign.score < MIN_COLUMN_SCORE) {
      throw new TemplateFallbackError(
        `第 ${index + 1} 块横向对齐相关度 ${colAlign.score.toFixed(2)} 低于 ${MIN_COLUMN_SCORE}`,
      );
    }

    // 清洁页局部坐标 → 原图坐标
    const top = plan.photo.start + rowAlign.offset;
    const bottom = plan.photo.start + rowAlign.scale * cleanLength + rowAlign.offset;
    const left = colAlign.offset;
    const right = colAlign.offset + rowAlign.scale * cleanImg.width;
    const crop = padBox({ left, top, width: right - left, height: bottom - top }, photoImg.width, photoImg.height);
    onProgress(
      `第 ${index + 1}/${plans.length} 块：缩放 ${rowAlign.scale}、相关度 ${rowAlign.score.toFixed(2)}，` +
        `裁 ${crop.width}×${crop.height}`,
    );

    const cropPng = await sharp(Buffer.from(photoImg.data), {
      raw: { width: photoImg.width, height: photoImg.height, channels: 4 },
    })
      .extract(crop)
      .png()
      .toBuffer();
    const dered = await removeRedInk(cropPng);
    const cropDataUrl = `data:image/png;base64,${dered.buffer.toString("base64")}`;

    let grades: BlockGradeLike[];
    try {
      grades = await opts.client.gradeBlock(cropDataUrl, plan.questions, profile);
    } catch (error) {
      throw new TemplateFallbackError(`第 ${index + 1} 块视觉判定失败：${error instanceof Error ? error.message : String(error)}`);
    }

    const matched = matchGrades(plan.questions, grades);
    for (const question of plan.questions) {
      const grade = matched.get(question);
      result.push(buildQuestion(question, grade, sequence, index + 1, rowAlign, profile));
      sequence += 1;
    }
  }

  return result;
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
    solverAnswer: null,
    verdict: grade === undefined ? "unknown" : grade.correct ? "right" : "wrong",
    confidence: grade === undefined ? 0 : 0.8,
    evidence,
  };

  // 学科规则排除的题（听力/作文/语音）不参与判错，与整页链路口径一致
  const excluded = profile.excludeReason?.({
    section: raw.section,
    stem: raw.stem,
    subjective: raw.subjective,
    studentAnswer: question.studentAnswer,
  });
  if (excluded !== null && excluded !== undefined) {
    question.verdict = "unknown";
    question.confidence = 0;
    question.solverAnswer = null;
    question.evidence = { ...question.evidence, reason: excluded, excludedBySubject: true };
  }

  return question;
}
