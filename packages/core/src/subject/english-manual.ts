import { prepareBufferForModel } from "../ingest/io.js";
import type { Question } from "../schema.js";
import type { VlmClient } from "../vlm/client.js";
import type { RawQuestion } from "../vlm/parse.js";

import type { SubjectProfile } from "./types.js";

export interface PageWrongNumbers {
  page: number;
  numbers: string[];
}

export interface MatchedManualQuestion {
  query: string;
  raw: RawQuestion;
}

export interface ManualMatch {
  matched: MatchedManualQuestion[];
  missing: string[];
  ambiguous: Array<{ query: string; candidates: string[] }>;
  available: string[];
}

export interface ManualExtractResult extends ManualMatch {
  questions: Question[];
}

const CN_DIGIT: Record<string, string> = {
  一: "1",
  二: "2",
  三: "3",
  四: "4",
  五: "5",
  六: "6",
  七: "7",
  八: "8",
  九: "9",
  十: "10",
};

/** 题号规范化：忽略大小写/空白/标点，并把「任务一」这类中文序号转成数字。 */
export function normalizeWrongNo(no: string): string {
  return no
    .trim()
    .toLowerCase()
    .replace(/任务([一二三四五六七八九十]|\d+)/g, (_all, digit: string) => `t${CN_DIGIT[digit] ?? digit}z`)
    .replace(/[\s.,。、:：;；()（）\[\]【】\-–—_'"“”‘’]/g, "");
}

/**
 * 解析「每页一行」的错题号文本：
 *   2: II.1 II.5
 *   第3页：IV.1 IV.2 IV.6
 * 同一页可以写多行，题号按空格/逗号/分号分隔。
 */
export function parseWrongNumbers(text: string): PageWrongNumbers[] {
  const byPage = new Map<number, string[]>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    const match = line.match(/^(?:第\s*)?(\d+)\s*(?:页)?\s*[:：]\s*(.*)$/);
    if (match === null) throw new Error(`错题号格式不对：${line}（每页一行，写成 2: II.1 II.5）`);
    const page = Number(match[1]);
    if (page < 1) throw new Error(`页号必须从 1 开始：${line}`);
    const tokens = match[2]!
      .split(/[,，、;；\s]+/)
      .map((token) => token.trim())
      .filter((token) => token !== "");
    if (tokens.length === 0) throw new Error(`第 ${page} 页没有填写错题号`);
    const existing = byPage.get(page) ?? [];
    for (const token of tokens) {
      const key = normalizeWrongNo(token);
      if (!existing.some((item) => normalizeWrongNo(item) === key)) existing.push(token);
    }
    byPage.set(page, existing);
  }
  if (byPage.size === 0) throw new Error("请填写错题号（每页一行，如 2: II.1 II.5）");
  return [...byPage.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([page, numbers]) => ({ page, numbers }));
}

/**
 * 按用户给的错题号从清洁页转写结果里挑题。
 *
 * 先按规范化题号精确匹配；精确匹配不到时，把两侧的「任务N」前缀都去掉再比一次
 * （例如用户写 II.1、转写写 II任务一1）；仍有多道候选就报歧义，不猜。
 */
export function matchManualQuestions(questions: readonly RawQuestion[], numbers: readonly string[]): ManualMatch {
  const byKey = new Map<string, RawQuestion[]>();
  for (const question of questions) {
    const key = normalizeWrongNo(question.originalNo);
    const list = byKey.get(key) ?? [];
    list.push(question);
    byKey.set(key, list);
  }
  const matched: MatchedManualQuestion[] = [];
  const missing: string[] = [];
  const ambiguous: Array<{ query: string; candidates: string[] }> = [];
  const used = new Set<RawQuestion>();
  const withoutTask = (key: string): string => key.replace(/t\d+z/g, "");
  for (const query of numbers) {
    const key = normalizeWrongNo(query);
    let hits = byKey.get(key) ?? [];
    if (hits.length === 0) {
      const looseKey = withoutTask(key);
      hits = questions.filter((question) => withoutTask(normalizeWrongNo(question.originalNo)) === looseKey);
    }
    const fresh = hits.filter((question) => !used.has(question));
    if (fresh.length === 1) {
      matched.push({ query, raw: fresh[0]! });
      used.add(fresh[0]!);
    } else if (fresh.length === 0) {
      missing.push(query);
    } else {
      ambiguous.push({ query, candidates: fresh.map((question) => question.originalNo) });
    }
  }
  return { matched, missing, ambiguous, available: questions.map((question) => question.originalNo) };
}

/** 匹配结果 → 错题 Question 契约（不判对错，直接按老师/家长指定的错题号收题）。 */
export function toManualQuestions(matched: readonly MatchedManualQuestion[]): Question[] {
  return matched.map((entry, index) => ({
    id: `q${index + 1}`,
    originalNo: entry.raw.originalNo.trim(),
    sequence: index + 1,
    kind: entry.raw.kind,
    stem: entry.raw.stem.trim(),
    figures: [],
    teacherMark: "none",
    studentAnswer: null,
    solverAnswer: null,
    verdict: "wrong",
    confidence: 1,
    evidence: { mode: "manual", requestedNo: entry.query },
  }));
}

/** 多页批次把各页题目按页序接上时，统一重排 id 与 sequence（renderWorksheet 按 sequence 排序）。 */
export function renumberQuestions(questions: readonly Question[], startSequence = 1): Question[] {
  return questions.map((question, index) => {
    const sequence = startSequence + index;
    return { ...question, id: `q${sequence}`, sequence };
  });
}

/** 一页清洁 PDF：转写一次 → 按错题号挑题；不判对错、不读学生答案。 */
export async function extractManualPage(opts: {
  image: Buffer;
  numbers: readonly string[];
  client: VlmClient;
  profile: SubjectProfile;
}): Promise<ManualExtractResult> {
  const prepared = await prepareBufferForModel(opts.image);
  const dataUrl = `data:image/png;base64,${prepared.buffer.toString("base64")}`;
  const page = await opts.client.transcribe(dataUrl, "graded", opts.profile, { redRemoved: true });
  const match = matchManualQuestions(page.questions, opts.numbers);
  return { ...match, questions: toManualQuestions(match.matched) };
}
