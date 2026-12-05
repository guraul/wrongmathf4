import type { Explanation, Question } from "../schema.js";
import { extractJson, type ChatMessage, type VlmClient } from "../vlm/client.js";

import { Animation } from "./schema.js";
import { buildAnimMessages } from "./prompt.js";

/** 分镜时间轴的最小合法性：at 必须递增且不超总时长 */
export function animationTimelineValid(animation: Animation): boolean {
  let previous = -1;
  for (const step of animation.steps) {
    if (step.at <= previous) return false;
    if (step.at > animation.duration) return false;
    previous = step.at;
  }
  return true;
}

/** 把模型给的非法时间轴按镜头顺序重排成等分，保证播放器不跳针 */
export function normalizeTimeline(animation: Animation): Animation {
  if (animation.steps.length === 0) return animation;
  const span = animation.duration / animation.steps.length;
  const steps = animation.steps.map((step, index) => ({ ...step, at: Number((index * span).toFixed(2)) }));
  return { ...animation, steps };
}

/**
 * 生成一道题的讲解动画脚本。
 *
 * 和讲解一样：模型可能吐坏 JSON，解析失败重试一次；仍失败就抛，让上层记 null。
 * 时间轴不合法不算失败——重排一下就能播。
 */
export async function generateAnimation(
  client: VlmClient,
  question: Question,
  explanation: Explanation | null,
): Promise<Animation> {
  const messages = buildAnimMessages(question, explanation);

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await client.chat(messages, { json: true });
    try {
      const animation = Animation.parse(extractJson(text));
      return animationTimelineValid(animation) ? animation : normalizeTimeline(animation);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export type { ChatMessage };
