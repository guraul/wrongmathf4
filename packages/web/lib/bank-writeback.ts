import type { Question } from "@wrongmath/core";

/**
 * 批改回写：把「这次做对了哪些题库题」算出来。
 *
 * 组卷批次里每道题都带 `evidence.bankItemId`；做完的卷子重新拍照批改后，
 * 用「词元重叠度」把本次判定对回源题：
 * 卷面上的填空横线在做过之后已经被答案填上，且重新转写的标点/空格都会有差异，
 * 归一化全等对不上，只能按内容相似度匹配。
 *
 * 匹配是全局一对一的：
 * - 一道转写题最多配一个 bankItemId，一道题库题也最多被一个转写题认领；
 * - 题干相似度是主信号（低于 `MIN_SIMILARITY` 直接不建边）；
 * - 组卷顺序只做轻微加成（最多 `ORDER_WEIGHT`），用来在同材料多个小问
 *   得分接近时偏向顺序一致的对，绝不越过相似度阈值；
 * - 分配完后再查「空闲的次优候选」：如果同分候选没有被别的题认领，
 *   说明确实有歧义，仍记 missing；完全重复的题干也直接 missing，不靠数组顺序猜。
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

/** 判重口径：去空白 + 小写；标点差异不改变「是不是同一句题干」的判断 */
function canonicalStem(stem: string): string {
  return stem
    .toLowerCase()
    .replace(/[（）()\[\]【】,，;；:：!！?？"'“”‘’]/g, "")
    .replace(/[。]/g, "")
    .replace(/\s+/g, "")
    .replace(/\.+$/, "");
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
/**
 * 顺序加成上限。
 *
 * 必须明显小于 `MIN_MARGIN`：它只在相似度几乎打平时起作用，
 * 不能把「本来更像另一题」的候选拉过来。
 */
const ORDER_WEIGHT = 0.05;

/**
 * 最大权一对一分配（匈牙利算法，矩形矩阵自动补零成本 dummy 列）。
 *
 * 返回每个 paper 行对应的列号；列号 >= `realCols` 表示该行放弃匹配。
 * 只用相似度 + 少量顺序加成作为权重，没有越过相似度门槛的边不会进入矩阵。
 */
function assignOneToOne(scores: number[][]): number[] {
  const rows = scores.length;
  const realCols = rows === 0 ? 0 : scores[0]!.length;
  if (rows === 0) return [];

  // 每行额外配一个 dummy 列：允许「这道题本次没找到」，避免被禁止边硬塞。
  const cols = realCols + rows;
  const INF = 1e9;
  const cost = scores.map((row) => {
    const next = new Array<number>(cols).fill(0);
    for (let column = 0; column < realCols; column += 1) {
      const score = row[column]!;
      next[column] = Number.isFinite(score) ? -score : INF;
    }
    return next;
  });

  const u = new Array<number>(rows + 1).fill(0);
  const v = new Array<number>(cols + 1).fill(0);
  const p = new Array<number>(cols + 1).fill(0);
  const way = new Array<number>(cols + 1).fill(0);

  for (let row = 1; row <= rows; row += 1) {
    p[0] = row;
    let column0 = 0;
    const minv = new Array<number>(cols + 1).fill(INF);
    const used = new Array<boolean>(cols + 1).fill(false);

    do {
      used[column0] = true;
      const row0 = p[column0]!;
      let delta = INF;
      let column1 = 0;

      for (let column = 1; column <= cols; column += 1) {
        if (used[column]) continue;
        const current = cost[row0 - 1]![column - 1]! - u[row0]! - v[column]!;
        if (current < minv[column]!) {
          minv[column] = current;
          way[column] = column0;
        }
        if (minv[column]! < delta) {
          delta = minv[column]!;
          column1 = column;
        }
      }

      for (let column = 0; column <= cols; column += 1) {
        if (used[column]) {
          u[p[column]!]! += delta;
          v[column]! -= delta;
        } else {
          minv[column]! -= delta;
        }
      }
      column0 = column1;
    } while (p[column0] !== 0);

    do {
      const column1 = way[column0]!;
      p[column0] = p[column1]!;
      column0 = column1;
    } while (column0 !== 0);
  }

  const assignment = new Array<number>(rows).fill(-1);
  for (let column = 1; column <= cols; column += 1) {
    const row = p[column]!;
    if (row !== 0) assignment[row - 1] = column - 1;
  }
  return assignment;
}

interface PaperEntry {
  question: Question;
  bankItemId: string;
  key: string;
}

export function matchPassedBankItems(paperItems: Question[], gradedQuestions: Question[]): WritebackResult {
  const passed: string[] = [];
  const stillWrong: string[] = [];
  const missing: string[] = [];

  const papers: PaperEntry[] = [];
  for (const item of paperItems) {
    const bankItemId = typeof item.evidence?.bankItemId === "string" ? item.evidence.bankItemId : null;
    if (bankItemId === null) continue;
    papers.push({ question: item, bankItemId, key: canonicalStem(item.stem) });
  }

  // 组卷里两道题题干完全一样：无法判断本次卷面上的那一道到底是谁，直接 miss。
  const paperKeyCount = new Map<string, number>();
  for (const paper of papers) {
    paperKeyCount.set(paper.key, (paperKeyCount.get(paper.key) ?? 0) + 1);
  }

  const missingIndexes = new Set<number>();
  const active: number[] = [];
  papers.forEach((paper, index) => {
    if ((paperKeyCount.get(paper.key) ?? 0) > 1) missingIndexes.add(index);
    else active.push(index);
  });

  const gradedKeys = gradedQuestions.map((question) => canonicalStem(question.stem));

  // 原始相似度矩阵；null 表示低于阈值，不建边。
  const similarities = new Map<number, Array<number | null>>();
  for (const index of active) {
    const paperStem = papers[index]!.question.stem;
    const row = gradedQuestions.map((question) => {
      const similarity = stemSimilarity(paperStem, question.stem);
      return similarity >= MIN_SIMILARITY ? similarity : null;
    });
    similarities.set(index, row);

    // 同一条转写题干出现两次：分不清本次结果对应哪一次，也不能靠顺序猜。
    const candidateKeyCount = new Map<string, number>();
    for (let column = 0; column < row.length; column += 1) {
      if (row[column] === null) continue;
      const key = gradedKeys[column]!;
      candidateKeyCount.set(key, (candidateKeyCount.get(key) ?? 0) + 1);
    }
    if ([...candidateKeyCount.values()].some((count) => count > 1)) {
      missingIndexes.add(index);
    }
  }

  const matchedPapers = active.filter((index) => !missingIndexes.has(index));
  const rows = matchedPapers.length;
  const columns = gradedQuestions.length;

  // 相似度为主，顺序只给最多 ORDER_WEIGHT 的小加成。
  const scores: number[][] = matchedPapers.map((index, row) => {
    const raw = similarities.get(index)!;
    return Array.from({ length: columns }, (_, column) => {
      const similarity = raw[column];
      if (similarity === null || similarity === undefined) return Number.NEGATIVE_INFINITY;
      const orderBonus =
        rows <= 1 || columns <= 1
          ? 0
          : ORDER_WEIGHT * (1 - Math.abs(row / (rows - 1) - column / (columns - 1)));
      return similarity + orderBonus;
    });
  });

  const assignment = assignOneToOne(scores);
  const matched = new Map<number, number>();

  assignment.forEach((column, row) => {
    if (column < 0 || column >= columns) return;
    matched.set(matchedPapers[row]!, column);
  });

  // 被判定为歧义的配对会让出它占的转写题，可能让另一对也变成歧义；
  // 迭代到稳定，避免「先到先得」掩盖真正的冲突。
  for (;;) {
    const assignedGraded = new Set<number>(matched.values());
    const ambiguousPapers: number[] = [];

    matched.forEach((column, paperIndex) => {
      const raw = similarities.get(paperIndex)!;
      const similarity = raw[column]!;
      let ambiguous = false;

      // 空闲的转写题候选：没有被别人认领，且和已选中的答案差距在 margin 内。
      for (let other = 0; other < columns; other += 1) {
        if (other === column || assignedGraded.has(other)) continue;
        const candidate = raw[other];
        if (candidate !== null && candidate !== undefined && similarity - candidate < MIN_MARGIN) {
          ambiguous = true;
          break;
        }
      }

      // 空闲的组卷题也在抢同一道转写题：说明这一对不是唯一合理解释。
      if (!ambiguous) {
        for (const otherPaperIndex of matchedPapers) {
          if (otherPaperIndex === paperIndex || matched.has(otherPaperIndex)) continue;
          const candidate = similarities.get(otherPaperIndex)![column];
          if (candidate !== null && candidate !== undefined && similarity - candidate < MIN_MARGIN) {
            ambiguous = true;
            break;
          }
        }
      }

      if (ambiguous) ambiguousPapers.push(paperIndex);
    });

    if (ambiguousPapers.length === 0) break;
    for (const paperIndex of ambiguousPapers) {
      missingIndexes.add(paperIndex);
      matched.delete(paperIndex);
    }
  }

  papers.forEach((paper, index) => {
    const column = matched.get(index);
    if (column === undefined) {
      missing.push(paper.bankItemId);
      return;
    }
    const question = gradedQuestions[column]!;
    if (question.verdict === "right") passed.push(paper.bankItemId);
    else stillWrong.push(paper.bankItemId);
  });

  return { passed, stillWrong, missing };
}
