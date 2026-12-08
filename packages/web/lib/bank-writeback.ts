import type { Question } from "@wrongmath/core";

/**
 * 批改回写：把「这次做对了哪些题库题」算出来。
 *
 * 组卷批次里每道题都带 `evidence.bankItemId`；做完的卷子重新拍照批改后，
 * 用「词元重叠度」把本次判定对回源题：
 * 卷面上的填空横线在做过之后已经被答案填上，且重新转写的标点/空格都会有差异，
 * 归一化全等对不上，只能按内容相似度匹配。
 *
 * 宁可漏记（missing），也不误记做对。
 */

function tokens(stem: string): string[] {
  const english = stem.toLowerCase().match(/[a-z]{2,}/g) ?? [];
  const chinese = stem.match(/[\u4e00-\u9fa5]/g) ?? [];
  return [...english, ...chinese];
}

/** 相似度：组卷题干里有多少词元出现在本次判定题干里 */
export function stemSimilarity(paperStem: string, gradedStem: string): number {
  const paper = tokens(paperStem);
  const graded = new Set(tokens(gradedStem));
  if (paper.length === 0) return 0;
  const hit = paper.filter((token) => graded.has(token)).length;
  return hit / paper.length;
}

export interface WritebackResult {
  /** 做对、应记 passedAt 的题库条目 id */
  passed: string[];
  /** 做过但仍是错的题库条目 id */
  stillWrong: string[];
  /** 本次卷子里没找到唯一对应题（漏拍/漏识别/歧义）的题库条目 id */
  missing: string[];
}

const MIN_SIMILARITY = 0.6;
const MIN_MARGIN = 0.15;

export function matchPassedBankItems(paperItems: Question[], gradedQuestions: Question[]): WritebackResult {
  const passed: string[] = [];
  const stillWrong: string[] = [];
  const missing: string[] = [];

  for (const item of paperItems) {
    const bankItemId = typeof item.evidence?.bankItemId === "string" ? item.evidence.bankItemId : null;
    if (bankItemId === null) continue;

    const scored = gradedQuestions
      .map((question) => ({ question, score: stemSimilarity(item.stem, question.stem) }))
      .sort((left, right) => right.score - left.score);
    const best = scored[0];
    const second = scored[1];

    const ambiguous = second !== undefined && best !== undefined && best.score - second.score < MIN_MARGIN;
    if (best === undefined || best.score < MIN_SIMILARITY || ambiguous) {
      missing.push(bankItemId);
      continue;
    }

    if (best.question.verdict === "right") passed.push(bankItemId);
    else stillWrong.push(bankItemId);
  }

  return { passed, stillWrong, missing };
}
