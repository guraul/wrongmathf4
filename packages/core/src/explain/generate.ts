import { Explanation, type Question } from "../schema.js";
import { DEFAULT_CONCURRENCY, mapWithLimit } from "../util/limit.js";
import { extractJson, type ChatMessage, type VlmClient } from "../vlm/client.js";

import { mathProfile, type SubjectProfile } from "../subject/index.js";

import { buildExplainMessages } from "./prompt.js";

/**
 * 生成一道错题的讲解。
 *
 * 模型偶尔会漏字段或给成字符串数组混合，`Explanation.parse` 兜一层：
 * 缺的段用空串，页面上显示"未生成"，绝不把半成品当成品。
 */
export async function generateExplanation(
  client: VlmClient,
  question: Question,
  profile: SubjectProfile = mathProfile,
): Promise<Explanation> {
  // 学科差异目前只在角色设定（system）上；题目与答案的拼接方式两个学科共用
  const messages = buildExplainMessages(question, profile.explain);

  // 模型偶尔吐坏 JSON（漏逗号、多余括号）。给了 response_format 也保不齐有网关忽略的情况，
  // 所以解析失败再要一遍——一次重试能救回绝大多数，仍失败才往上抛。
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await client.chat(messages, { json: true });
    try {
      return Explanation.parse(extractJson(text));
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** 一篇讲解的文本长度上限：防止模型抽风写出几千字，页面上也没法看 */
export function explanationIsTooLong(explanation: Explanation): boolean {
  const body = [...explanation.steps, explanation.analysis, explanation.lostPoints, explanation.teaching].join("");
  return body.length > 4000;
}

export interface GenerateExplanationsOptions {
  /** 同时最多跑几道，默认 2 */
  concurrency?: number;
  /** 开始生成前回调一次（总数），便于写处理日志 */
  onStart?: (total: number) => void;
  /** 单题失败回调；失败的题在返回数组里仍占一个 null，不影响其它题 */
  onError?: (question: Question, index: number, error: unknown) => void;
  /** 每完成一道（成功或失败）回调一次，便于长阶段把已完成的进度落盘 */
  onProgress?: (done: number, total: number) => void;
}

/**
 * 批量生成错题讲解：限流并行，返回顺序与 `questions` 完全一致。
 *
 * 讲解是加分项，单题失败绝不能拖垮整批：这里用 `mapWithLimit` 把每题的
 * 成功/失败收成结果数组，失败的题记一个 null，和原先逐题 try/catch 的语义一致。
 * 并行只缩短等待时间，不改变调用方的 `record.explanations[i]` 对应哪道题。
 */
export async function generateExplanations(
  client: VlmClient,
  questions: Question[],
  profile: SubjectProfile = mathProfile,
  opts: GenerateExplanationsOptions = {},
): Promise<Array<Explanation | null>> {
  opts.onStart?.(questions.length);

  const total = questions.length;
  let done = 0;
  const settled = await mapWithLimit(
    questions,
    opts.concurrency ?? DEFAULT_CONCURRENCY,
    async (question) => {
      try {
        return await generateExplanation(client, question, profile);
      } finally {
        // 放在 finally：失败也算完成，调用方才能看到真实进度条推进
        done += 1;
        opts.onProgress?.(done, total);
      }
    },
  );

  return settled.map((result, index) => {
    if (result.ok) return result.value;
    opts.onError?.(questions[index] as Question, index, result.error);
    return null;
  });
}

export type { ChatMessage };
