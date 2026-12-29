import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import type { Figure, Question, SubjectId } from "@wrongmath/core";

import { writeFileAtomic } from "./atomic";
import { withLock } from "./locks";
import { dataDir } from "./store";
import type { BatchAllQuestions } from "./store";

/**
 * 错题库（需求 2）。
 *
 * 语义（用户 2026-12-06 拍板）：
 * - 一个条目 = 一道错题的副本，删除/标 rejected 只影响题库，不动原批次
 * - 去重口径：学科 + 归一化题干 + 正确答案（同一道题从不同批次进来只留一份）
 * - 状态的 `removed` 是软删（不做「恢复」就再也看不到），`passed` 用 `passedAt` 记录
 */
export interface BankItem {
  id: string;
  subject: SubjectId;
  /** 题干（渲染复刻卷用） */
  stem: string;
  /** 正确答案；判不出时为 null */
  answer: string | null;
  figures: Figure[];
  originalNo: string;
  /** 来源批次，便于追溯；删除批次不影响题库副本 */
  source: { batchId: string; pageIndex?: number };
  /** 去重键：学科 + 归一化题干 + 归一化答案 */
  dedupeKey: string;
  status: "active" | "removed";
  createdAt: string;
  /** 最近一次「做对」的时间 */
  passedAt?: string;
  removedAt?: string;
  /** 进过几次卷子 */
  askedCount: number;
}

/** 批次页「补录未判错题」选中的题目引用（`batch.allQuestions` 的页号 + 页内下标） */
export interface ExtraQuestionRef {
  page: number;
  index: number;
}

/** 校验补录的题目引用并取出对应题目；旧批次没有 allQuestions 时明确报错 */
export function resolveExtraQuestions(
  allQuestions: BatchAllQuestions[] | undefined,
  raw: unknown,
): { ok: true; questions: Question[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "extra 必须是数组" };
  if (allQuestions === undefined) {
    return { ok: false, error: "这个批次没有保存全部识别题目（旧批次），重新跑一次批次后再补录" };
  }
  const questions: Question[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) {
      return { ok: false, error: "extra 的每一项必须是 { page, index }" };
    }
    const { page, index } = entry as { page?: unknown; index?: unknown };
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1) {
      return { ok: false, error: "extra 的 page 不合法" };
    }
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
      return { ok: false, error: "extra 的 index 不合法" };
    }
    const group = allQuestions.find((item) => item.page === page);
    if (group === undefined) return { ok: false, error: `批次里没有第 ${page} 页的题目` };
    const question = group.questions[index];
    if (question === undefined) return { ok: false, error: `第 ${page} 页没有下标为 ${index} 的题目` };
    const key = `${page}:${index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    questions.push(question);
  }
  return { ok: true, questions };
}

/** 归一化：去空白、标点、大小写；保留中英文数字内容 */
export function normalizeForDedupe(text: string): string {
  const compact = text
    .toLowerCase()
    .replace(/\s+/g, "")
    // 保留小数点（数学答案 3.14 与 314 不能合并），其余标点去掉
    .replace(/[（）()\[\]【】,，;；:：!！?？"'“”‘’]/g, "")
    .replace(/[。]/g, "");
  // 句末的点只为断句，去掉；中间的保留
  return compact.replace(/\.+$/, "");
}

export function dedupeKeyOf(item: Pick<BankItem, "subject" | "stem" | "answer">): string {
  return `${item.subject}|${normalizeForDedupe(item.stem)}|${normalizeForDedupe(item.answer ?? "")}`;
}

/** 批次里的一道错题 → 题库条目（纯函数，便于测试） */
export function toBankItem(
  question: Question,
  meta: { subject: SubjectId; batchId: string; now: string },
): BankItem {
  const answer = question.solverAnswer ?? null;
  return {
    id: randomUUID(),
    subject: meta.subject,
    stem: question.stem,
    answer,
    figures: question.figures ?? [],
    originalNo: question.originalNo,
    source: { batchId: meta.batchId },
    dedupeKey: dedupeKeyOf({ subject: meta.subject, stem: question.stem, answer }),
    status: "active",
    createdAt: meta.now,
    askedCount: 0,
  };
}

export interface AddResult {
  /** 操作后的完整题库 */
  items: BankItem[];
  /** 本次真正新增的条目 */
  added: BankItem[];
  /** 因已存在（同 dedupeKey）跳过的数量 */
  skipped: number;
  /** 之前被 removed、这次重新加进来恢复成 active 的数量 */
  restored: number;
}

/**
 * 加入题库。
 *
 * - 同键已 active → 跳过（不重复入库）
 * - 同键是 removed → 恢复成 active（用户之前删过，这次又做到同一道错题）
 */
export function addToBank(current: BankItem[], incoming: BankItem[]): AddResult {
  const byKey = new Map(current.map((item) => [item.dedupeKey, item]));
  let skipped = 0;
  let restored = 0;
  const next = [...current];
  const added: BankItem[] = [];

  for (const item of incoming) {
    const existing = byKey.get(item.dedupeKey);
    if (existing === undefined) {
      next.push(item);
      byKey.set(item.dedupeKey, item);
      added.push(item);
      continue;
    }
    if (existing.status === "removed") {
      const restoredItem: BankItem = { ...existing, status: "active", removedAt: undefined };
      const index = next.findIndex((candidate) => candidate.id === existing.id);
      if (index >= 0) next[index] = restoredItem;
      byKey.set(item.dedupeKey, restoredItem);
      restored += 1;
      continue;
    }
    skipped += 1;
  }

  return { items: next, added, skipped, restored };
}

/** 软删：只影响题库副本 */
export function removeFromBank(current: BankItem[], id: string, now: string): BankItem[] {
  return current.map((item) =>
    item.id === id ? { ...item, status: "removed" as const, removedAt: now } : item,
  );
}

/** 复原软删条目 */
export function restoreToBank(current: BankItem[], id: string): BankItem[] {
  return current.map((item) =>
    item.id === id ? { ...item, status: "active" as const, removedAt: undefined } : item,
  );
}

/** 做对：记 passedAt（可重复覆盖） */
export function markPassed(current: BankItem[], id: string, now: string): BankItem[] {
  return current.map((item) => (item.id === id ? { ...item, passedAt: now } : item));
}

/** 组卷后累加「被抽中次数」 */
export function markAsked(current: BankItem[], ids: string[]): BankItem[] {
  const set = new Set(ids);
  return current.map((item) => (set.has(item.id) ? { ...item, askedCount: item.askedCount + 1 } : item));
}

export function bankPath(root = dataDir()): string {
  return join(root, "bank", "bank.json");
}

export async function loadBank(root = dataDir()): Promise<BankItem[]> {
  let raw: string;
  try {
    raw = await readFile(bankPath(root), "utf8");
  } catch {
    // 文件还不存在 = 空题库；其它读盘错误往上抛
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as { items?: BankItem[] };
    return Array.isArray(parsed.items) ? parsed.items : [];
  } catch {
    // 损坏时不要静默当空库——下一次 saveBank 会把整库覆盖掉
    throw new Error(`题库文件损坏，已停止读写：${bankPath(root)}`);
  }
}

export async function saveBank(items: BankItem[], root = dataDir()): Promise<void> {
  const target = bankPath(root);
  await mkdir(dirname(target), { recursive: true });
  await writeFileAtomic(target, JSON.stringify({ items }, null, 2));
}

/**
 * 题库的读改写互斥锁。
 *
 * 入库、软删/复原、组卷累加 askedCount、批改回写都必须在锁内重新读盘后写回；
 * 直接拿旧数组 saveBank 会把并发写入的另一条覆盖掉。
 */
export function withBankLock<T>(task: () => Promise<T> | T, root = dataDir()): Promise<T> {
  return withLock(`bank:${resolve(root)}`, task);
}
