import { z } from "zod";

import { Figure, QuestionKind } from "../schema.js";

/**
 * 模型输出的原始形状。与内部 `Question` 的区别：
 * 这里只有"卷面上写着什么"，没有 verdict / confidence——那是判定层的事。
 */
/**
 * 模型时不时把字段回成 null（真机上见过 originalNo: null）。
 * 这里一律给保守默认值，交给去重逻辑丢掉脏条目，而不是让整卷解析失败。
 */
const text = (fallback = "") => z.string().nullish().transform((v) => v ?? fallback);

/**
 * 图形列表的宽松解析：逐个校验，坏的那条丢掉，别连累整页。
 *
 * 2026-12-04 实测：模型给了一个只有 2 个顶点的 polygon，严格校验直接抛错，
 * 整页转写失败——宁可少一张图，也不能让整页丢光。
 */
const figuresLoose = z
  .array(z.unknown())
  .nullish()
  .transform((list) => {
    const kept: Figure[] = [];
    for (const raw of list ?? []) {
      const parsed = Figure.safeParse(raw);
      if (parsed.success) {
        kept.push(parsed.data);
        continue;
      }
      console.warn(`[vlm] 丢弃一个无法解析的图形：${JSON.stringify(raw).slice(0, 120)}`);
    }
    return kept;
  });

/** 老师的标记，外加一种"模型没给出这个字段"的读数 */
export const RawMark = z.enum(["right", "wrong", "annotated", "none", "unread"]);
export type RawMark = z.infer<typeof RawMark>;

export const RawQuestion = z.object({
  /** 卷面原印编号，如 一（2）、二.1、2(1)；为空/缺失的条目会在去重时丢弃 */
  originalNo: text(),
  kind: QuestionKind,
  /**
   * 这道题所属大题的标题原文（如「Part 1 Listening」「II. Listen and judge」）。
   * 英语用来按大题整段排除（听力、写作）；数学用不到，缺省空串。
   */
  section: z.string().nullish(),
  stem: text(),
  figures: figuresLoose,
  /**
   * 老师在这道题旁画的符号：√ / × / 没有。
   * 模型没给这个字段时记 `unread`——「没读到」和「读到了没有标记」必须是两回事，
   * 否则两轮都漏读同一道 ✗ 题时会被当成老师没批，漏判成 right。
   */
  teacherMark: RawMark.nullish().transform((v) => v ?? "unread"),
  /**
   * 老师批改符号在图上的归一化位置 [x, y, w, h]（0–1，原点左上）。
   * 只用来和红笔掩膜对账，不参与渲染；看不到符号就不给。
   */
  markBox: z
    .tuple([z.number(), z.number(), z.number(), z.number()])
    .nullish()
    .transform((v) => v ?? null),
  /**
   * 这道题在整页上的近似范围 [x0, y0, x1, y1]（0–1，原点左上）。
   *
   * 只有「原图 + 擦除 PDF」模板管线会在提示词里额外要求它：清洁页转写时顺便给出每题的
   * 纵向位置，用来把题号分组映射成原图上的裁块窗口（见 `english-template.ts`）。
   * 普通整页转写不要求，解析不到就是 null。
   */
  pageBox: z
    .tuple([z.number(), z.number(), z.number(), z.number()])
    .nullish()
    .transform((v) => v ?? null)
    .optional(),
  /**
   * 这道题**印刷题号**中心的纵向位置（0–1，原点顶部）。模板管线用它切题目行窗口：
   * 第 i 题的范围 = 本题题号 y 到下一题题号 y，比 pageBox 稳（见 `english-template.ts`）。
   */
  numberY: z.number().nullish().transform((v) => v ?? null).optional(),
  /** 学生写在这道题的答案；没作答留 null */
  studentAnswer: z.string().nullable().default(null),
  /**
   * 仅当 `teacherMark` 是 `annotated` 时有意义：老师标出的那处，学生写的内容
   * 按题意算是不是真的错了。
   *
   * 红圈本身不是判决——老师也圈过对的地方、写过批注和分数。这里让模型带着题目
   * 语义复核一次，判定层只认 `true`（有错）与 `false`（没发现错）。
   */
  annotationError: z
    .boolean()
    .nullish()
    .transform((v) => v ?? null),
  /** 老师标出的位置的原文（如「余数 8 米」「周长 10」），写进 evidence 供人核对 */
  markNote: text(),
  /** 说理、比较类题目 */
  subjective: z.boolean().nullish().transform((v) => v ?? false),
});

export const RawPage = z.object({
  questions: z.array(RawQuestion).min(1),
});

/**
 * 按块批改的单题结果（原图 + 擦除 PDF 模板管线，issue #255）。
 *
 * 每条 = 一道题的学生答案与对错；题号用于回填转写结果。
 * `correct` 容忍模型回 "true"/"false" 字符串——真机上见过。
 */
export const BlockGrade = z.object({
  originalNo: text(),
  studentAnswer: z.string().nullish().transform((v) => (v === undefined || v === null || v === "" ? null : v)),
  // 模型自己给出的正确答案：判断题/选择题由代码拿它和学生答案比对，不单信 correct 布尔
  correctAnswer: z.string().nullish().transform((v) => (v === undefined || v === null || v === "" ? null : v)),
  // 模型偶尔漏给 correct（只给 correctAnswer）：按 false 收下，studentAnswer 为 null 时下游仍判 unknown
  correct: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .nullish()
    .transform((value) => value === true || value === "true"),
  reason: text(""),
});

export type BlockGrade = z.infer<typeof BlockGrade>;

export const SolverOutput = z.object({
  answers: z.array(
    z.object({
      originalNo: z.string().min(1),
      /**
       * 只写最终结果，不写过程。
       *
       * 模型给「最终答案」时常常不带引号：英语填空回 `5`、判断题回 `true`。
       * 这里只兜住输出形态，不改判定口径：数字转字符串，布尔按判断题口径转 T/F。
       */
      answer: z
        .union([z.string(), z.number(), z.boolean()])
        .transform((value) => {
          if (typeof value === "boolean") return value ? "T" : "F";
          return String(value).trim();
        })

    }),
  ),
});

export type RawQuestion = z.infer<typeof RawQuestion>;
export type RawPage = z.infer<typeof RawPage>;
export type SolverOutput = z.infer<typeof SolverOutput>;

/**
 * 题号归一：去掉首尾空白与句末标点。
 *
 * 英语卷的题号常写成「1.」「2、」，模型求解时回「1」「2」——原样查表会全部 miss，
 * 表现为「求解答案全是 null」。两侧都用这个函数归一。
 */
export function normalizeQuestionNo(no: string): string {
  return no.trim().replace(/^[\s.。、,，:：]+/, "").replace(/[\s.。、,，:：]+$/, "");
}
