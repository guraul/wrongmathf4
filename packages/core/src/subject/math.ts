import { CHAT_SYSTEM, EXPLAIN_SYSTEM } from "../explain/prompt.js";
import { compareAnswers } from "../judge/answer.js";
import {
  JUDGE_ANSWER_SYSTEM,
  solveSystem,
  solveUser,
  TRANSCRIBE_SYSTEM,
  TRANSCRIBE_USER,
  TRANSCRIBE_USER_UNGRADED,
} from "../vlm/prompt.js";

import type { SubjectProfile } from "./types.js";

/**
 * 数学配置。
 *
 * 这里只做「指路」，不复制文案：提示词仍留在原文件，
 * 这样既保证行为零变化，也避免同一段提示词出现两份逐渐走样。
 */
export const mathProfile: SubjectProfile = {
  id: "math",
  label: "数学",
  transcribe: {
    system: TRANSCRIBE_SYSTEM,
    user: TRANSCRIBE_USER,
    userUngraded: TRANSCRIBE_USER_UNGRADED,
  },
  solve: {
    system: solveSystem,
    user: solveUser,
  },
  review: {
    judgeAnswerSystem: JUDGE_ANSWER_SYSTEM,
    chatSystem: CHAT_SYSTEM,
  },
  explain: {
    system: EXPLAIN_SYSTEM,
  },
  compareAnswers,
  solverFallback: true,
  animation: true,
  figures: true,
};
