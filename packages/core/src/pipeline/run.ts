import { cropToDataUrl, loadImage, prepareForModel } from "../ingest/io.js";
import { redMask } from "../ingest/pixels.js";
import { clusterMask } from "../judge/cluster.js";
import { transcribeWithConsensus } from "../judge/consensus.js";
import { countRedVerifiedMarks, inspectMarks } from "../judge/ink.js";
import { buildQuestions } from "../judge/pipeline.js";
import { repairStems } from "../judge/stem.js";
import { upgradeTableFigures } from "../judge/tables.js";
import { renderWorksheet, type RenderOptions } from "../render/html.js";
import type { Question } from "../schema.js";
import type { VlmClient } from "../vlm/client.js";

/**
 * 一页的完整链路：预处理 → 两轮投票转写 → 独立求解 → 三票判定。
 * Web 与 CLI 共用这一份，避免两边判断口径漂移。
 */

export interface RunPageOptions {
  /** 进度回调，写日 visible 日志用 */
  onProgress?: (message: string) => void;
}

export async function runPage(
  imagePath: string,
  client: VlmClient,
  opts: RunPageOptions = {},
): Promise<Question[]> {
  const prepared = await prepareForModel(imagePath);
  const dataUrl = `data:image/png;base64,${prepared.buffer.toString("base64")}`;

  const consensus = await transcribeWithConsensus(() => client.transcribe(dataUrl), {
    onRun: (index, page) => opts.onProgress?.(`第 ${index} 轮转写：${page.questions.length} 题`),
  });
  const repaired = repairStems(consensus.page);
  if (repaired.inherited.length > 0) {
    opts.onProgress?.(`${repaired.inherited.length} 道题沿用了大题公共题干`);
  }
  if (repaired.figuresInherited.length > 0) {
    opts.onProgress?.(`${repaired.figuresInherited.length} 道题沿用了同大题的图形`);
  }
  opts.onProgress?.(`采用 ${consensus.runs} 轮投票结果，共 ${repaired.page.questions.length} 题`);

  const solver = await client.solve(repaired.page.questions);

  // 批改符号的墨迹体检：只记录不判定（框和颜色都不能作为否定证据，见 ink.ts 顶部说明）
  const img = await loadImage(imagePath);
  const { mask } = redMask(img);
  const clusters = clusterMask(mask, img.width, img.height);
  const foundClusters = clusters.length;

  const inspected = inspectMarks(repaired.page, img, mask);
  const redVerifiedMarks = countRedVerifiedMarks(repaired.page, clusters, img.width, img.height);
  if (redVerifiedMarks === 0 && foundClusters > 0) {
    opts.onProgress?.(
      `找到 ${foundClusters} 处红笔，但没有一处压在批改符号上——按"非红笔批改"处理，不启用漏批兜底`,
    );
  }
  if (inspected.report.emptyBoxes.length > 0) {
    opts.onProgress?.(
      `${inspected.report.emptyBoxes.length} 处标记的框里没检到墨迹，已记录（不影响判定）`,
    );
  }

  const { questions: judged } = buildQuestions({
    page: inspected.page,
    solver,
    foundClusters,
    redVerifiedMarks,
  });

  // 题干说"下表"却退化成截图的，先抽回成结构化表格；失败保留原图，不影响渲染
  const withTables = await upgradeTableFigures(
    client,
    judged,
    async (box) => {
      const crop = await cropToDataUrl(img, box);
      return crop === null ? null : crop.dataUrl;
    },
    { onProgress: opts.onProgress },
  );

  // 画不出来的图（image 图型）在这里裁成 data URL；裁不出来就留空，渲染层会出「图略」占位。
  // 裁完还要让模型复核一眼「这张图是不是本题的图」：2026-12-04 实测模型把下一题的图表框了进来，
  // 卷面上就贴了张完全无关的图。
  const questions: Question[] = await Promise.all(
    withTables.map(async (q) => {
      if (!q.figures.some((f) => f.type === "image")) return q;
      const figures = await Promise.all(
        q.figures.map(async (f) => {
          if (f.type !== "image") return f;
          const crop = await cropToDataUrl(img, f.box);
          if (crop === null) return f;
          const matched = await client.verifyCrop(crop.dataUrl, q.stem);
          if (!matched) {
            opts.onProgress?.(`一处裁图与题干对不上，已丢弃（${crop.width}×${crop.height}）`);
            return f;
          }
          opts.onProgress?.(`一处裁图外扩 ${(crop.padding * 100).toFixed(0)}%：${crop.width}×${crop.height}`);
          return { ...f, src: crop.dataUrl };
        }),
      );
      return { ...q, figures };
    }),
  );

  // 把投票与补题的来龙去脉记进 evidence，排查「为什么这题被判 none」时有据可查
  return questions.map((q, index) => {
    const verdict = consensus.votes[index];
    const evidence: Record<string, unknown> = { ...q.evidence };
    if (verdict !== undefined && verdict.votes.includes("unread")) evidence.markUnread = true;
    if (repaired.inherited.includes(q.originalNo)) evidence.stemInherited = true;
    if (repaired.figuresInherited.includes(q.originalNo)) evidence.figuresInherited = true;
    if (inspected.report.emptyBoxes.includes(q.originalNo)) evidence.markEmptyBox = true;
    if (inspected.report.noBox.includes(q.originalNo)) evidence.markNoBox = true;
    if (inspected.report.noRedInk.includes(q.originalNo)) evidence.markNoRedInk = true;
    return { ...q, evidence };
  });
}

export function renderBatch(questions: Question[], opts: RenderOptions = {}): string {
  return renderWorksheet(questions, opts);
}
