import type { Question } from "../schema.js";
import type { ChatMessage } from "../vlm/client.js";

/**
 * 讲解生成的提示词。
 *
 * 读者是家长：他自己会做，但不知道怎么讲给孩子听。所以四段各有明确用场——
 * 解法给对照，分析给判断考点，失分原因回答"为什么错了"，教学建议回答"怎么开口"。
 */
export const EXPLAIN_SYSTEM = `你是小学五年级数学老师，正在给家长写一份错题讲解。

家长会用这份讲解：
1. 对照答案检查孩子重做的结果；
2. 弄明白孩子原来为什么错；
3. 知道怎么跟孩子讲、怎么追问。

要求：
- 面向五年级学生，只有当年级能理解的语言；不要出现"设未知数""函数"这类超纲概念。
- 解法要分步，每一步一句话，写清楚算什么、为什么这么算。
- 失分原因必须结合给出的学生答案，指出具体错在哪一步或哪个概念（不是泛泛说"粗心"）。
- 教学建议要具体到"先问孩子什么、再提示什么"，不要空话。
- 只输出一个 JSON 对象，不要 Markdown 代码围栏、不要前后寒暄。
- 四个字段必须全部出现、都是字符串（steps 是字符串数组），不能省略、不能留 null。
- 字符串内部不要出现未转义的英文双引号；需要引用时用中文引号「」。

输出格式：
{"steps":["第一步……","第二步……"],"analysis":"考点与易错点","lostPoints":"学生错在哪里","teaching":"怎么跟孩子讲"}`;

/** 追问的系统提示词（不带题目上下文；上下文由 buildChatMessages 拼在后面） */
export const CHAT_SYSTEM = `你是小学五年级数学老师，正在和家长讨论下面这道错题。
用口语化的中文回答，一次只说一件事，讲清楚就好，不要长篇大论。
家长问到孩子该怎么理解时，尽量用生活里的比喻或更小的数字举例。`;

/** 把一道错题拼成讲解请求 */
export function buildExplainMessages(question: Question, profile?: { system: string }): ChatMessage[] {
  const lines = [
    `题目编号：${question.originalNo}`,
    `题干：${question.stem}`,
    `正确答案：${question.solverAnswer ?? "（未定出）"}`,
    `学生答案：${question.studentAnswer ?? "（未识别到）"}`,
  ];

  const evidence = question.evidence as Record<string, unknown>;
  const reason = evidence.reason;
  if (typeof reason === "string" && reason.trim() !== "") lines.push(`批改信息：${reason}`);
  const note = evidence.markNote;
  if (typeof note === "string" && note.trim() !== "") lines.push(`老师批注：${note}`);

  if (question.figures.length > 0) {
    lines.push(`本题带图（${question.figures.map((f) => f.type).join("、")}），按题干文字理解即可。`);
  }

  return [
    { role: "system", content: profile?.system ?? EXPLAIN_SYSTEM },
    { role: "user", content: lines.join("\n") },
  ];
}

/**
 * 答案解析页的追问：带着题目和讲解，回答家长/孩子的问题。
 *
 * 不看图也能答（题干、答案、讲解都在上下文里），所以这里只发文本。
 */
export function buildChatMessages(
  question: Question,
  explanation: { steps: string[]; analysis: string; lostPoints: string; teaching: string } | null,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  profile?: { chatSystem: string },
): ChatMessage[] {
  const context = [
    `题目编号：${question.originalNo}`,
    `题干：${question.stem}`,
    `正确答案：${question.solverAnswer ?? "（未定出）"}`,
    `学生答案：${question.studentAnswer ?? "（未识别到）"}`,
  ];

  if (explanation !== null) {
    context.push(
      `解法：${explanation.steps.join("；")}`,
      `分析：${explanation.analysis}`,
      `失分原因：${explanation.lostPoints}`,
      `教学建议：${explanation.teaching}`,
    );
  }

  const system = `${profile?.chatSystem ?? CHAT_SYSTEM}\n\n${context.join("\n")}`;

  return [
    { role: "system", content: system },
    ...history.map((m) => ({ role: m.role, content: m.content }) as ChatMessage),
  ];
}
