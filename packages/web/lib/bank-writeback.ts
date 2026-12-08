import type { Question } from "@wrongmath/core";

/**
 * 批改回写：把「这次做对了哪些题库题」算出来。
 *
 * 组卷批次里每道题都带 `evidence.bankItemId`；做完的卷子重新拍照批改后，
 * 按「归一化题干」把本次判定结果对回源题——题干是同一份转写来源，
 * 归一化后能稳定对上（同一次识别用的还是同一套题面）。
 */
export function normalizeStem(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[（）()\[\]【】,，.。;；:：!！?？"'“”‘’]/g, "");
}

export interface WritebackResult {
  /** 做对、应记 passedAt 的题库条目 id */
  passed: string[];
  /** 做过但仍是错的题库条目 id */
  stillWrong: string[];
  /** 本次卷子里没找到对应题（漏拍/漏识别）的题库条目 id */
  missing: string[];
}

export function matchPassedBankItems(paperItems: Question[], gradedQuestions: Question[]): WritebackResult {
  const verdictByStem = new Map<string, Question["verdict"]>();
  for (const question of gradedQuestions) {
    verdictByStem.set(normalizeStem(question.stem), question.verdict);
  }

  const passed: string[] = [];
  const stillWrong: string[] = [];
  const missing: string[] = [];

  for (const item of paperItems) {
    const bankItemId = typeof item.evidence?.bankItemId === "string" ? item.evidence.bankItemId : null;
    if (bankItemId === null) continue;
    const verdict = verdictByStem.get(normalizeStem(item.stem));
    if (verdict === undefined) missing.push(bankItemId);
    else if (verdict === "right") passed.push(bankItemId);
    else stillWrong.push(bankItemId);
  }

  return { passed, stillWrong, missing };
}
