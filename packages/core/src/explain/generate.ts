import { Explanation, type Question } from "../schema.js";
import { extractJson, type ChatMessage, type VlmClient } from "../vlm/client.js";

import { buildExplainMessages } from "./prompt.js";

/**
 * 生成一道错题的讲解。
 *
 * 模型偶尔会漏字段或给成字符串数组混合，`Explanation.parse` 兜一层：
 * 缺的段用空串，页面上显示"未生成"，绝不把半成品当成品。
 */
export async function generateExplanation(client: VlmClient, question: Question): Promise<Explanation> {
  const messages = buildExplainMessages(question);
  const text = await client.chat(messages);
  const json = extractJson(text);
  return Explanation.parse(json);
}

/** 一篇讲解的文本长度上限：防止模型抽风写出几千字，页面上也没法看 */
export function explanationIsTooLong(explanation: Explanation): boolean {
  const body = [...explanation.steps, explanation.analysis, explanation.lostPoints, explanation.teaching].join("");
  return body.length > 4000;
}

export type { ChatMessage };
