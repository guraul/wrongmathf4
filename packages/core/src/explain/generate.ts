import { Explanation, type Question } from "../schema.js";
import { extractJson, type ChatMessage, type VlmClient } from "../vlm/client.js";

import { getSubjectProfile, type SubjectProfile } from "../subject/index.js";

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
  profile: SubjectProfile = getSubjectProfile("math"),
): Promise<Explanation> {
  const messages = /** 学科配置目前只换角色设定，数学口吻之外还没接入英文 */ buildExplainMessages(question, profile.explain);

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

export type { ChatMessage };
