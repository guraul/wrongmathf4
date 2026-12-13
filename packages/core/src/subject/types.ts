import type { Question } from "../schema.js";
import type { CompareResult } from "../judge/answer.js";
import type { RawQuestion } from "../vlm/parse.js";

/** 目前支持的学科。新增学科要同时补 subject/<id>.ts 与 web 的学科入口 */
export const SUBJECTS = ["math", "english"] as const;
export type SubjectId = (typeof SUBJECTS)[number];

export interface TranscribePrompts {
  /** 角色设定：这个学科要把照片转成什么样的结构化数据 */
  system: string;
  /** 老师已批改的卷子（找红叉/批注） */
  user: string;
  /** 学生做完没批改的卷子（不许编造勾叉） */
  userUngraded: string;
}

/** 按块批改时交给模型的题目信息：只够定位，不要把学生答案/老师标记混进去 */
export type BlockGradeQuestion = Pick<RawQuestion, "originalNo" | "stem" | "kind">;

/**
 * 「原图 + 擦除 PDF」模板管线（#255）用的按块批改提示词。
 *
 * 清洁页负责转写题干，原图裁块负责读学生答案；这一步只判「学生写的是什么、对不对」。
 */
export interface BlockGradePrompts {
  system: string;
  user: (questions: BlockGradeQuestion[], opts: { redPresent: boolean }) => string;
}

/**
 * 一个学科的全部差异点。
 *
 * 管线只认这个接口：转写、求解、判定、讲解、动画都从配置里取，
 * 数学的单位换算不该出现在英语里，英语的大小写归一也不该污染数学。
 */
export interface SubjectProfile {
  id: SubjectId;
  /** 页面与日志里显示的名字 */
  label: string;
  transcribe: TranscribePrompts;
  solve: {
    system: () => string;
    user: (questions: RawQuestion[]) => string;
  };
  /** 未批改卷的「复核学生答案」提示词，以及答案页追问的口吻 */
  review: {
    judgeAnswerSystem: string;
    chatSystem: string;
  };
  /**
   * 按块批改（原图 + 擦除 PDF 模板管线）的提示词。
   * 不配的学科不走模板管线（数学仍走整页转写 + 三票判定）。
   */
  gradeBlock?: BlockGradePrompts;
  explain: {
    system: string;
    /** 讲解里对单题追加的补充要求（数学讲公式、英语讲语法点） */
    hint?: (question: Question) => string;
  };
  /** 答案比对：数学带单位/量词/小数精度规则，英语做大小写与标点归一 */
  compareAnswers: (student: string | null, solver: string | null) => CompareResult;
  /**
   * 能否进复刻卷去做。返回排除理由，null 表示可以收。
   *
   * 英语用来排除听力（无音频）、图片题（无题干）、写作（主观）；
   * 被排除的题不参与判错，只在「未收录说明」里带理由出现。
   */
  excludeReason?: (question: {
    section?: string | null;
    stem: string;
    subjective: boolean;
    /** 学生答案（只读字母的题要用它判断选项是否在本页） */
    studentAnswer?: string | null;
  }) => string | null;
  /**
   * graded 模式下能否用「求解 vs 学生作答」兜底判错。
   *
   * 英语也开：老师用红圈标记，转写经常漏挂标记，只认标记会大量漏题；
   * 听力题在判定前已被学科规则排除，不会因猜答案误判。
   */
  solverFallback: boolean;
  /**
   * 求解兜底要不要等红笔闸门放行：
   * - `redInk`（缺省，数学）：整页要有可对账的红笔标记，防黑笔卷转录噪声被当成错
   * - `none`（英语）：不设闸门——英语老师本来就用红笔批，转写漏挂标记时（正是要修的漏题场景）
   *   也不该把兜底关掉；误判由 `verifySolverWrong` 的仲裁复核兜住
   */
  solverFallbackGate?: "redInk" | "none";
  /**
   * 转写前是否先把老师红笔刷白（英语 true，数学 false）。
   *
   * 英语老师用红笔写正确答案，模型常把它当成学生答案（漏题主因之一）；
   * 数学的红叉本身就是判错依据，刷白等于抹掉证据。
   */
  usesRedRemovedTranscribe?: boolean;
  /**
   * 用求解兜底判出的错题，是否再用仲裁模型复核一遍学生答案。
   *
   * 英语阅读简答这类自由作答，措辞不同 ≠ 答错；让第二个模型判断「学生答的是不是对」。
   */
  verifySolverWrong?: boolean;
  /**
   * 老师标了红圈/划线时怎么判（英语老师常用圈标错题，不用叉）：
   *
   * - `review`（缺省，数学）：沿用复核模型对红圈语义的判断
   * - `promoteBySolver`（英语）：红圈 + 学生作答与独立求解不一致 → 错；
   *   红圈 + 一致 → 对（老师圈的是正确答案，如音标题圈正确单词）
   */
  annotatedPolicy?: "review" | "promoteBySolver";
  /** 是否生成讲解动画（英语首版不做） */
  animation: boolean;
  /** 是否支持几何图形（英语关闭 polygon/composite） */
  figures: boolean;
  /** 主观题（作文、翻译）的说明文案；缺省「主观题，不参与判定」 */
  subjectiveReason?: string;
}
