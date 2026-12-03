import { z } from "zod";

/**
 * 讲解动画的分镜模型。
 *
 * 一镜 = 一段连续的画面 + 一句字幕 + 一张公式卡。播放器按 `at` 切镜，
 * 所以这里的数字必须是"秒"，不是百分比——拖动进度条时要能直接 seek。
 *
 * 设计取舍：不做"任意图形自由动画"（那需要一整套脚本语言，模型也写不对），
 * 而是固定「画面展示一张图 + 字幕 + 公式卡」这三件套。对小学错题来说，
 * 真正需要动的是"思路一步步出来"，不是图形本身在飞。
 */
export const AnimationStep = z.object({
  /** 这一镜从第几秒开始 */
  at: z.number().min(0),
  /** 公式卡标题，如"正方形面积公式" */
  title: z.string().default(""),
  /** 公式卡主体，如"面积 = 边长 × 边长" */
  formula: z.string().default(""),
  /** 公式卡下方的说明，一句话 */
  note: z.string().default(""),
  /** 字幕主句：这一镜要讲的结论（一句话，短） */
  caption: z.string(),
  /** 字幕副句：解释或补充 */
  sub: z.string().default(""),
  /**
   * 这一镜要不要显示题目图形。
   * true = 显示题目自带图形（几何题），false = 纯文字讲解（计算题）。
   */
  showFigure: z.boolean().default(false),
});

export type AnimationStep = z.infer<typeof AnimationStep>;

export const Animation = z.object({
  /** 这题值不值得做动画；false 时页面提示看文字讲解 */
  animatable: z.boolean().default(true),
  /** 不适合动画时的原因，直接展示给家长 */
  reason: z.string().default(""),
  /** 总时长（秒）；缺省按最后一镜 + 3 秒 */
  duration: z.number().min(5).max(90).default(24),
  /** 答案卡：主答案、次答案、易错提醒 */
  answer: z
    .object({
      primary: z.string().default(""),
      secondary: z.string().default(""),
      hint: z.string().default(""),
    })
    .default({ primary: "", secondary: "", hint: "" }),
  /**
   * 分镜。normal 动画会有 4–7 镜；`animatable:false` 时只给一镜提示，
   * 所以这里不限下限，由 generate 侧按 animatable 决定是否可播。
   */
  steps: z.array(AnimationStep).min(1),
});

export type Animation = z.infer<typeof Animation>;
