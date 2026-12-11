import { z } from "zod";

import { TableFigure, type Figure } from "../schema.js";
import type { Question } from "../schema.js";
import { createLimiter, DEFAULT_CONCURRENCY } from "../util/limit.js";
import type { VlmClient } from "../vlm/client.js";
import { extractJson } from "../vlm/client.js";

/**
 * 表格题兜底：把退化成截图（image）的表格重新抽成结构化表格。
 *
 * 背景：提示词里写明「简单表格 → table」，但模型遇到单元格里有长备注的表（"连住2晚享8折"）
 * 会自己判定为"复杂表"退成裁图。同一张表不同轮次结果不一致（2026-12-03 实测两次跑同一页，
 * 一次 table 一次 image），属于模型判断抖动，不能靠提示词保证。
 *
 * 这里的判据是确定的：题干里出现"下表 / 表中 / 价格表 / 统计表"这类词，
 * 说明题干本身就假定读者在看一张表——那就必须画成表格。
 */

/** 题干里指向表格的措辞；命中即认为这张表应该结构化成 table */
const TABLE_HINTS = /下表|如下表|表中|价格表|统计表|如下表格|表格中/;

const TABLE_SYSTEM = `你在把小学数学题里的一张表格转成结构化数据。

只输出一个 JSON 对象，不要 Markdown 围栏、不要前后解释：
{"type":"table","rows":[["项目","A网站","B网站"],["机票","1000元","1100元"]],"header":true,"caption":"两站价格"}

要求：
- rows 是二维字符串数组，第一行通常是表头；
- 单元格里的内容照抄图上文字，可以精简掉多余的换行，但不要改写数值和单位；
- 合并单元格按"值写一次、其余留空"处理，保持每行列数尽量一致；
- 看不清的单元格留空字符串，不要编造；
- caption 用一句话概括这张表（如"两站价格对比"）。`;

export interface UpgradeTablesOptions {
  /** 每页最多尝试几次（防止一页里大量误判导致调用爆炸） */
  maxAttempts?: number;
  /** 进度回调 */
  onProgress?: (message: string) => void;
}

/**
 * 把题干指向表格、但 figure 却是 image 的题目，重新抽成 table。
 *
 * - 只处理 image 图型，且题干命中 `TABLE_HINTS`
 * - 抽取失败（解析不出来 / 行数不够）就保留原 image，不让页面变差
 */
export async function upgradeTableFigures(
  client: VlmClient,
  questions: Question[],
  cropFor: (box: [number, number, number, number]) => Promise<string | null>,
  opts: UpgradeTablesOptions = {},
): Promise<Question[]> {
  const maxAttempts = opts.maxAttempts ?? 3;

  // 先在输入顺序上同步认领名额：命中表格措辞且有截图图型的题，取前 maxAttempts 道。
  // 名额在任何 await 之前定好，所以并发下不会因谁先返回而改变认领结果。
  const claimed = new Set<number>();
  for (let index = 0; index < questions.length && claimed.size < maxAttempts; index += 1) {
    const question = questions[index];
    if (question === undefined) continue;
    if (!TABLE_HINTS.test(question.stem)) continue;
    if (!question.figures.some((figure: Figure) => figure.type === "image")) continue;
    claimed.add(index);
  }

  // 只限制模型调用；裁图走本地 sharp，不占并发名额。
  const chatLimit = createLimiter(DEFAULT_CONCURRENCY);

  return Promise.all(
    questions.map(async (question, index) => {
      if (!claimed.has(index)) return question;
      const figureIndex = question.figures.findIndex((figure: Figure) => figure.type === "image");
      if (figureIndex < 0) return question;

      const figure = question.figures[figureIndex];
      if (figure === undefined || figure.type !== "image") return question;

      const dataUrl = await cropFor(figure.box);
      if (dataUrl === null) return question;

      let table: z.infer<typeof TableFigure> | null = null;
      try {
        const text = await chatLimit(() =>
          client.chat([
            { role: "system", content: TABLE_SYSTEM },
            {
              role: "user",
              content: [
                { type: "text", text: `题目题干：${question.stem}\n\n把这张表转成 JSON。` },
                { type: "image_url", image_url: { url: dataUrl, detail: "original" } },
              ],
            },
          ], { json: true }),
        );
        // 模型不一定会带 "type":"table"，这里补上再校验（其余未知字段会被 zod 丢掉）
        const raw = extractJson(text);
        const parsed = TableFigure.safeParse(
          typeof raw === "object" && raw !== null ? { type: "table", ...raw } : raw,
        );
        if (parsed.success && parsed.data.rows.length >= 2) table = parsed.data;
      } catch {
        table = null;
      }

      if (table === null) return question;

      opts.onProgress?.(`第 ${question.originalNo} 题的表格已从截图重抽成结构化表格`);
      const figures = [...question.figures];
      figures[figureIndex] = table;
      return { ...question, figures };
    }),
  );
}
