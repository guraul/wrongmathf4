import { z } from "zod";

/**
 * 卷面上的尺寸保留字符串写法，避免 0.1 + 0.2 这类浮点误差渗进契约。
 * 生成器自己做数值转换，失败就报错，不做静默取整。
 */
export const Dimension = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/, "尺寸必须是数字字符串，如 0.8 / 12");

/** 题型决定渲染模板与判定规则。 */
export const QuestionKind = z.enum([
  "choice", // 选择题
  "fill", // 填空题（填数）
  "unitFill", // 填单位
  "geometry", // 图形计算
  "short", // 简答/说理，不参与自动判定
]);

/**
 * 老师在卷面上留下的符号。
 *
 * - right：打勾（单道斜线带钩）
 * - wrong：打叉（两条交叉线）
 * - annotated：其他红色批改痕迹（圈、划线、问号、波浪线、批注）——
 *   这是「线索」不是「判决」，是否判错由判定层结合语义复核决定
 * - none：没批到这题
 */
export const TeacherMark = z.enum(["right", "wrong", "annotated", "none"]);

/** unknown 按 wrong 处理（宁可多报），由判定层保证。 */
export const Verdict = z.enum(["wrong", "right", "unknown"]);

/** 批次模式：老师已批改 / 学生做完未批改（需要系统自己判） */
export const BatchMode = z.enum(["graded", "ungraded"]);
export type BatchMode = z.infer<typeof BatchMode>;

export const BatchStatus = z.enum(["queued", "running", "done", "failed"]);

// ---------- 图形参数 ----------

export const RectPart = z.object({
  shape: z.literal("rect"),
  width: Dimension,
  height: Dimension,
});

export const TrianglePart = z.object({
  shape: z.literal("triangle"),
  base: Dimension,
  height: Dimension,
});

export const TrapezoidPart = z.object({
  shape: z.literal("trapezoid"),
  top: Dimension,
  bottom: Dimension,
  height: Dimension,
});

export const CompositePart = z.discriminatedUnion("shape", [
  RectPart,
  TrianglePart,
  TrapezoidPart,
]);

/** 组合图形：部件按 layout 叠放，所有尺寸由本地生成器换算成坐标。 */
export const CompositeFigure = z.object({
  type: z.literal("composite"),
  layout: z.enum(["stack", "side"]),
  parts: z.array(CompositePart).min(1),
  unit: z.string().default("cm"),
});

/** 除法竖式：被除数 = 除数 × 商 + 余数，生成器与判定层都依赖这个恒等式。 */
export const DivisionFigure = z.object({
  type: z.literal("division"),
  dividend: z.number().int().positive(),
  divisor: z.number().int().positive(),
  quotient: z.number().int().nonnegative(),
  remainder: z.number().int().nonnegative().default(0),
});

/** 数卡：values 是卡面上的数，picked 是题目要求取的卡。 */
export const CardsFigure = z.object({
  type: z.literal("cards"),
  values: z.array(z.string()).min(1),
  picked: z.array(z.string()).default([]),
});

/** 单位换算表：逐行渲染，不做语义解析。 */
export const UnitTableFigure = z.object({
  type: z.literal("unitTable"),
  rows: z.array(z.array(z.string())).min(1),
});

/**
 * 普通表格：任意行列，直接渲染成 HTML 表格。
 *
 * 和 `unitTable` 的区别：unitTable 是"两列单位换算"的窄语义，这里能放价格对比表、
 * 统计表这类多列多行的简单表——画出来比截图清楚，也不用担心原图糊。
 */
export const TableFigure = z.object({
  type: z.literal("table"),
  /** 每行一个字符串数组；列数可以不一致，渲染时按最宽行补齐 */
  rows: z.array(z.array(z.string())).min(1),
  /** 第一行当表头渲染（加粗 + 底色） */
  header: z.boolean().default(true),
  /** 表格标题，如"人民币与港币兑换价格" */
  caption: z.string().default(""),
});

/**
 * 裁原图：画不出来的图（弦图、带花纹的照片、手绘图形）直接从照片上裁这一块贴进复刻卷。
 *
 * `box` 是相对整页的归一化位置 [x, y, w, h]（0–1，原点左上），与 markBox 同一坐标系。
 * 渲染前由调用方把 `src`（data URL）填进来；填不进来时渲染占位提示，不静默丢图。
 */
export const ImageFigure = z.object({
  type: z.literal("image"),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  /** 说明这是哪张图，渲染占位时显示 */
  alt: z.string().default(""),
  /**
   * 裁好的图（data URL），渲染前由 pipeline 填。
   * 放在 schema 里而不是临时挂属性：否则 JSON 往返（存库 → 读库 → 渲染）时会被剥掉，
   * 图全退化成「图略」。
   */
  src: z.string().optional(),
});

/**
 * 弦图：大正方形由四个全等的直角三角形 + 中间一个小正方形拼成。
 *
 * 结构完全确定，只要两条直角边：外正方形边长 = 斜边 √(a²+b²)，
 * 中间小正方形边长 = |b−a|。属于「能画出来就别裁图」那一档。
 */
export const ChordFigure = z.object({
  type: z.literal("chord"),
  /** 直角边 a（与 b 可互换，形状不变） */
  legA: Dimension,
  /** 直角边 b */
  legB: Dimension,
  unit: z.string().default("cm"),
});

/**
 * 平面几何图：任意顶点构成的多边形。
 *
 * 为什么要有它：`composite` 只能拼矩形/三角形/梯形，一旦出现「正方形 ABCD 里连两条辅助线」
 * 「梯形靠墙」这类图就只能裁原图（2026-12-04 一批 10 题里 5 张退化成截图）。
 * 这里用顶点 + 线段 + 标注描述，渲染时按包围盒等比缩放，模型不用给绝对坐标。
 *
 * 坐标单位与 `unit` 一致，y 轴向上（渲染时翻转成 SVG 的向下坐标）。
 */
export const PolygonPoint = z.object({
  x: z.number(),
  y: z.number(),
  /** 顶点字母，如 "A"；空字符串表示不标 */
  label: z.string().default(""),
});

/** 额外线段：分割线、辅助线、墙线。索引对应 points 下标 */
export const PolygonSegment = z.object({
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
  dashed: z.boolean().default(false),
  /** 靠墙的一条边：渲染成加粗 + 斜线阴影，孩子才知道那边不用围篱笆 */
  hatch: z.boolean().default(false),
});

/** 自由文字标注：边长（"6 厘米"）、面积（"300 m²"）、顶点外的补充说明 */
export const PolygonText = z.object({
  text: z.string(),
  x: z.number(),
  y: z.number(),
});

/** 方格纸底纹：题目要求孩子在图上画线时必须有格子，否则没法作答 */
export const PolygonGrid = z.object({
  cell: z.number().positive().default(1),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
});

export const PolygonFigure = z.object({
  type: z.literal("polygon"),
  /** 顶点。可以为空——模型有时只数得出格子、给不出顶点，这时至少把方格纸画出来 */
  points: z.array(PolygonPoint).default([]),
  /** 顶点是否依次连成闭合多边形 */
  closed: z.boolean().default(true),
  segments: z.array(PolygonSegment).default([]),
  /** 需要涂色/阴影的多边形，值是 points 的下标数组 */
  fills: z.array(z.array(z.number().int().nonnegative())).default([]),
  texts: z.array(PolygonText).default([]),
  grid: PolygonGrid.nullable().default(null),
  unit: z.string().default("cm"),
});

/**
 * 多图并排：题干里「图 1」「图 2」各画一个，中间一个箭头（如「扩建前 → 扩建后」）。
 *
 * 单张 polygon 表达不了两个图的关系；裁图又会把两者糊成一张带手写批注的照片
 * （2026-12-04 实测：3.(7) 的框还张冠李戴到了下一题）。
 * 每个 panel 就是一份 polygon 参数，渲染时并排、等比缩放、底部标「图 1 / 图 2」。
 */
export const PanelItem = PolygonFigure.omit({ type: true }).extend({
  /** 图下方标签，如「图 1」；空字符串不标 */
  caption: z.string().default(""),
});

export const PanelsFigure = z.object({
  type: z.literal("panels"),
  items: z.array(PanelItem).min(1).max(3),
  /** 图之间是否画箭头（扩建、变化类题目通常是） */
  arrow: z.boolean().default(true),
});

export const Figure = z.discriminatedUnion("type", [
  CompositeFigure,
  DivisionFigure,
  CardsFigure,
  UnitTableFigure,
  TableFigure,
  ImageFigure,
  ChordFigure,
  PolygonFigure,
  PanelsFigure,
]);

// ---------- 题目 / 页面 / 批次 ----------

export const Question = z.object({
  id: z.string().min(1),
  /** 卷面原印编号，可能是 2(1)、3(5)① 这类复合形式。 */
  originalNo: z.string().min(1),
  /** 复刻卷里的排序位置，从 1 开始。 */
  sequence: z.number().int().positive(),
  kind: QuestionKind,
  stem: z.string().min(1),
  figures: z.array(Figure).default([]),
  teacherMark: TeacherMark,
  /** 学生写在卷面上的答案（原样），家长版答案页要用 */
  studentAnswer: z.string().nullable().default(null),
  /** 模型独立求解得到的答案；主观题留 null。 */
  solverAnswer: z.string().nullable().default(null),
  verdict: Verdict,
  /** 0–1，判定层的把握程度；低置信不阻断流程，只进 evidence。 */
  confidence: z.number().min(0).max(1),
  /** 判定过程的附加信息，排查时用；不进复刻卷。结构由判定层决定。 */
  evidence: z.record(z.string(), z.unknown()).default({}),
});

export const Page = z.object({
  id: z.string().min(1),
  index: z.number().int().nonnegative(),
  imagePath: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

/** 批次：一次上传的所有页面，产出一份复刻卷。 */
export const Batch = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  createdAt: z.string().datetime(),
  status: BatchStatus,
  pages: z.array(Page).min(1),
  questions: z.array(Question).default([]),
  htmlPath: z.string().nullable().default(null),
});

export type Dimension = z.infer<typeof Dimension>;

/**
 * 一道错题的讲解（家长版，只在网页看，不打印）。
 *
 * 四段固定结构，少一段家长就不知道"错在哪、怎么讲"：
 * 解法 → 分析 → 失分原因 → 教学建议。
 */
export const Explanation = z.object({
  /** 解法步骤，一步一条 */
  steps: z.array(z.string()).default([]),
  /** 题目分析：考点、易错点 */
  analysis: z.string().default(""),
  /** 失分原因：对照学生的答案，指出错在哪一步 */
  lostPoints: z.string().default(""),
  /** 怎么跟五年级孩子讲 */
  teaching: z.string().default(""),
});

export type Explanation = z.infer<typeof Explanation>;
export type QuestionKind = z.infer<typeof QuestionKind>;
export type TeacherMark = z.infer<typeof TeacherMark>;
export type Verdict = z.infer<typeof Verdict>;
export type ImageFigure = z.infer<typeof ImageFigure>;
/** 图形联合：image 那支带上渲染期才填的 `src` */
export type Figure = Exclude<z.infer<typeof Figure>, { type: "image" }> | ImageFigure;
export type CompositeFigure = z.infer<typeof CompositeFigure>;
export type PolygonFigure = z.infer<typeof PolygonFigure>;
export type PanelsFigure = z.infer<typeof PanelsFigure>;
export type DivisionFigure = z.infer<typeof DivisionFigure>;
export type Question = z.infer<typeof Question>;
export type Page = z.infer<typeof Page>;
export type Batch = z.infer<typeof Batch>;
