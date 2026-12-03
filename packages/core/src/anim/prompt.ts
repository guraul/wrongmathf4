import type { Explanation, Question } from "../schema.js";
import type { ChatMessage } from "../vlm/client.js";

/**
 * 动画脚本生成的提示词。
 *
 * 目标读者是五年级孩子，所以要求写得非常口语、每镜只说一件事。
 * 关键约束：时间轴必须自己算好（at 单调递增），否则播放器会跳针。
 */
export const ANIM_SYSTEM = `你在给小学五年级的数学错题写一段"讲解动画"的分镜脚本。

播放器会照着你的脚本播：画面显示题目图形，右边的卡片显示公式，底部显示字幕。
所以你要写的是一句一句说给孩子听的话，不是书面答案。

硬规则：
- 总时长控制在 20–30 秒（duration 字段，单位秒）。
- 4–7 个分镜；每镜的 at（起始秒）严格递增，最后一镜结束不晚于 duration。
- 每镜只讲一件事：caption 是一句口语结论（≤20 字），sub 是补充解释（≤30 字）。
- 需要公式的镜，title 写"XX公式"，formula 写公式本身（如"面积 = 边长 × 边长"），
  note 写代入的数字（如"2 × 2 = 4"）。没有公式的镜这三项留空字符串。
- 是几何图形题时，讲图形的那几镜把 showFigure 设为 true，其余为 false；
  计算题全部 false。
- 语言必须五年级能懂：不要"设未知数""函数"，不要"综上所述"。
- answer.primary 写主答案，secondary 写第二个答案（没有就空串），
  hint 写一句最该提醒孩子的地方（如"别把边长当成周长"）。

如果这道题实在不适合做动画（纯文字填空、没有可讲的步骤），返回：
{"animatable":false,"reason":"一句话说明为什么","duration":8,"answer":{"primary":"","secondary":"","hint":""},"steps":[{"at":0,"caption":"这题看文字讲解就好"}]}

只输出一个 JSON 对象，不要 Markdown 围栏、不要前后解释。格式：
{"animatable":true,"reason":"","duration":25,
 "answer":{"primary":"4 平方厘米","secondary":"40 厘米","hint":"周长别忘乘 4"},
 "steps":[
  {"at":0,"title":"","formula":"","note":"","caption":"先看这四个三角形","sub":"它们长得一模一样","showFigure":true},
  {"at":4,"title":"正方形面积公式","formula":"面积 = 边长 × 边长","note":"2 × 2 = 4","caption":"小方块的边是 2 厘米","sub":"8 − 6 = 2","showFigure":true}
 ]}`;

/** 把一道题（连同已有讲解）拼成动画脚本请求 */
export function buildAnimMessages(question: Question, explanation: Explanation | null): ChatMessage[] {
  const lines = [
    `题目编号：${question.originalNo}`,
    `题干：${question.stem}`,
    `正确答案：${question.solverAnswer ?? "（未定出）"}`,
    `学生答案：${question.studentAnswer ?? "（未识别到）"}`,
  ];

  if (question.figures.length > 0) {
    lines.push(`题目带图：${question.figures.map((figure) => figure.type).join("、")}`);
  }

  if (explanation !== null && explanation.steps.length > 0) {
    lines.push(`已有的解法步骤：${explanation.steps.join("；")}`);
    if (explanation.lostPoints !== "") lines.push(`学生失分点：${explanation.lostPoints}`);
    if (explanation.teaching !== "") lines.push(`给孩子的讲法参考：${explanation.teaching}`);
  }

  return [
    { role: "system", content: ANIM_SYSTEM },
    { role: "user", content: lines.join("\n") },
  ];
}
