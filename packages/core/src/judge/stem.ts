import type { RawPage, RawQuestion } from "../vlm/parse.js";

/**
 * 题干补全。
 *
 * 卷面常见写法：大题标题写公共要求（一、求下列组合图形的面积），小问只有「（2）」。
 * 模型照抄小问标号，导出的复刻卷上就剩一个「（2）」，学生看不懂要做什么。
 *
 * 这里的兜底做两件事：
 * 1. 题干只由标号组成时，用同大题里最长的题干补上；
 * 2. 题干提到「如图/图中」，但本题 figures 为空时，继承同大题里最近一道有图的题的图形。
 *    实测（2026-12-04）：一小问围「共用一张图」时模型常把图只挂在前一问上，
 *    前一问若判为做对不进复刻卷，错题就没图了。
 * 补不出来就保持原样——宁可题干短，也不编一道卷面上没有的题。
 */

/** 只由标号组成：`（2）`、`(3)`、`1.`、`二、` 这类 */
export function isLabelOnly(stem: string): boolean {
  const compact = stem.replace(/\s+/g, "");
  if (compact === "") return true;
  return /^[（(]?\d{1,2}[）).、]?$/.test(compact) || /^[一二三四五六七八九十]+[、.]?$/.test(compact);
}

/** 大题号：`一（2）` 取 `一`，`二.1` 取 `二` */
function sectionOf(originalNo: string): string {
  return originalNo.trim().slice(0, 1);
}

/**
 * 小问组的父编号：去掉末尾的圈号。
 *
 * `二.2(2)①` → `二.2(2)`，`二.2(2)②` → `二.2(2)` —— 这两个才共用同一幅图。
 * 返回 null 表示这题本身不是「带圈小问」，不参与图形继承：
 * 2026-12-04 实测 `3.(6)`（题面无图）从 `3.(7)①` 继承了截图，孩子会看到无关的图。
 */
function subQuestionParent(originalNo: string): string | null {
  const match = /^(.+?)[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]$/u.exec(originalNo.trim());
  return match?.[1] ?? null;
}

export interface StemRepair {
  page: RawPage;
  /** 被补全的题号，便于在 evidence 里标注 */
  inherited: string[];
  /** 继承了图形的小问编号（卷面号） */
  figuresInherited: string[];
}

/**
 * 题干里提到图，才有资格继承图形；没提图却继承等于给孩子看错图。
 *
 * 除了「如图/图中」，还要认**指示代词指代图形**的写法：
 * 「将这个等腰梯形分割成…」「这个三角形的面积是…」——小学卷小问里非常常见
 * （2026-12-04 实测：只写「这个等腰梯形」时旧正则不匹配，图没继承上）。
 */
const MENTIONS_FIGURE =
  /如图|图中|右图|左图|该图|此图|这个图|下图|上图|见图|这个(?:等腰)?(?:梯形|三角形|长方形|正方形|平行四边形|圆|图形)/;

export function repairStems(page: RawPage): StemRepair {
  const inherited: string[] = [];

  const bySection = new Map<string, string>();
  for (const q of page.questions) {
    if (isLabelOnly(q.stem)) continue;
    const section = sectionOf(q.originalNo);
    const current = bySection.get(section) ?? "";
    if (q.stem.length > current.length) bySection.set(section, q.stem);
  }

  const stemRepaired = page.questions.map((q: RawQuestion) => {
    if (!isLabelOnly(q.stem)) return q;

    const section = sectionOf(q.originalNo);
    const shared = bySection.get(section);
    if (shared === undefined || shared === "") return q;

    inherited.push(q.originalNo);
    return { ...q, stem: shared };
  });

  // 图形继承：只认同一个小问组（圈号前编号相同）、往前找最近一道有图的题
  const figuresInherited: string[] = [];
  const questions = stemRepaired.map((q: RawQuestion, index: number) => {
    if (q.figures.length > 0) return q;
    if (!MENTIONS_FIGURE.test(q.stem)) return q;

    const parent = subQuestionParent(q.originalNo);
    if (parent === null) return q;

    for (let back = index - 1; back >= 0; back--) {
      const previous = stemRepaired[back];
      if (previous === undefined) break;
      if (subQuestionParent(previous.originalNo) !== parent) continue;
      if (previous.figures.length === 0) continue;
      figuresInherited.push(q.originalNo);
      return { ...q, figures: previous.figures };
    }
    return q;
  });

  return { page: { questions }, inherited, figuresInherited };
}
