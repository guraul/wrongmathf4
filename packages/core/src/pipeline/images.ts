import type { Figure, ImageFigure, Question } from "../schema.js";
import { createLimiter, DEFAULT_CONCURRENCY } from "../util/limit.js";

/** 裁一张图的回调：返回 data URL，裁不出来返回 null */
export type CropFn = (box: ImageFigure["box"]) => Promise<{ dataUrl: string; width: number; height: number; padding: number } | null>;

/** 复核回调：这张裁图是不是本题的图 */
export type VerifyFn = (dataUrl: string, stem: string) => Promise<boolean>;

export interface AttachOptions {
  onProgress?: (message: string) => void;
  /** 复核出错时是否保留裁图（默认 true：网络抖动不该让图文一起丢） */
  keepOnVerifyError?: boolean;
  /** 同时最多跑几个复核调用，默认 2 */
  concurrency?: number;
}

/**
 * 给 image 图形补上裁好的图，并复核「这张图是不是本题的」。
 *
 * 2026-12-04 实测：模型给 3.(7) 的框，裁出来是下一题的费用表和地铁图——
 * 卷面上贴了张完全无关的图。所以裁完要让模型看一眼；对不上就丢掉（渲染成「图略」）。
 *
 * 复核本身是网络调用，**失败不能拖垮整页**：转写已经花了两三分钟，
 * 不能因为一次复核超时把整页白做（2026-12-04 评审指出的问题）。
 */
export async function attachImageFigures(
  questions: Question[],
  crop: CropFn,
  verify: VerifyFn,
  opts: AttachOptions = {},
): Promise<Question[]> {
  const verifyLimit = createLimiter(opts.concurrency ?? DEFAULT_CONCURRENCY);

  return Promise.all(
    questions.map(async (question) => {
      if (!question.figures.some((figure) => figure.type === "image")) return question;

      const figures: Figure[] = await Promise.all(
        question.figures.map(async (figure) => {
          if (figure.type !== "image") return figure;

          const cut = await crop(figure.box);
          if (cut === null) return figure;

          let matched: boolean;
          try {
            // 复核是模型调用：整页多处裁图时限制同时进行的数量，避免瞬时限流
            matched = await verifyLimit(() => verify(cut.dataUrl, question.stem));
          } catch (error) {
            const keep = opts.keepOnVerifyError ?? true;
            opts.onProgress?.(
              `一处裁图复核失败（${error instanceof Error ? error.message.slice(0, 40) : "未知错误"}），${keep ? "保留原图" : "丢弃"}`,
            );
            return keep ? { ...figure, src: cut.dataUrl } : figure;
          }

          if (!matched) {
            opts.onProgress?.(`一处裁图与题干对不上，已丢弃（${cut.width}×${cut.height}）`);
            return figure;
          }
          opts.onProgress?.(`一处裁图外扩 ${(cut.padding * 100).toFixed(0)}%：${cut.width}×${cut.height}`);
          return { ...figure, src: cut.dataUrl };
        }),
      );
      return { ...question, figures };
    }),
  );
}
