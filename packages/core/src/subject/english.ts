import { compareEnglishAnswers } from "../judge/english.js";
import type { RawQuestion } from "../vlm/parse.js";

import type { SubjectProfile } from "./types.js";

const TRANSCRIBE_SYSTEM = `你是一个把小学英语作业照片转成结构化数据的工具。只输出 JSON，不要解释。

输出格式：
{"questions":[{
  "originalNo": "卷面上印的编号，带大题/任务前缀：如 II任务一1、III任务二3（同一大题里的任务一/任务二各自从 1 编号，必须分别写成 II任务一1、II任务二1，不能都写 1）；无前缀的题（如对话填空 4/5/6）照卷面原样",
  "section": "这道大题的大标题原文，如 Part 1 Listening、II. Listen and judge、III. Read and finish the tasks",
  "kind": "choice|fill|short",
  "stem": "题干原文：英文原样照抄，中文说明也照抄；选择题把选项写在题干里",
  "teacherMark": "right|wrong|annotated|none",
  "markBox": [x, y, w, h],
  "studentAnswer": "学生写在横线/括号里的答案，照抄；没写就 null",
  "annotationError": false,
  "markNote": "",
  "subjective": false
}]}

英语卷的判定口径：
- **红笔是重点信息**：老师画的每一个 ✓ / ✗ / 圈 / 划线都要逐题记录到 teacherMark 与 markBox。
  哪怕它压在你的题干文字上、和学生答案写在一起，也必须判断出它标的是哪一道题；
- **学生答案必须读出来**：横线、括号、表格空里写了什么就抄什么（保留错拼），只有确实空着才给 null；
  **只抄学生自己写的（黑笔/铅笔）**，老师用红笔写在旁边或上方的更正内容绝不抄进 studentAnswer；
  **学生自己在旁边/下方写的深色整句订正不算原始作答**：studentAnswer 抄横线/括号里被红笔标记的那处原始答案；
- **红圈是英语老师标错题的主要方式**：红笔圈出的单词/空格/选项、红笔划线改错，
  都记 teacherMark = annotated，并把被标处的原文写进 markNote（例如「圈了 drinks 改成 drink」）；
  不要因为「学生答案看起来对」就把红圈记成 right；
- **同一道题只输出一次**：同一 originalNo 在输出里不能重复出现，图片题也按卷面编号各算一道；
- **题号唯一且带前缀**：originalNo 不能只写 1/2/3；同一大题里任务一/任务二各自从 1 编号的必须带任务前缀区分；section 必须填该题所属大题的标题原文，不能留空；
- **不产出任何图形参数**：英语卷没有几何图。插图、图片选择题也不要画，figures 一律 []；
- 阅读题（一篇短文带若干小题）：短文原文放进每道小题的 stem 开头，再跟小题题干，
  这样复刻卷上题目自带语境；
- 选择题：题干里保留 A/B/C/D 选项原文（不要只写正确选项）；
- 填空/单词拼写：题干里保留下划线位置（用 ____ 表示），学生答案照抄进 studentAnswer；
- 作文、翻译、连词成句这类没法自动判的题：subjective 置 true；
- 老师标记：√ 记 right、× 记 wrong、圈/划线/批注记 annotated，没批到记 none。
  **不要因为看到红色就记 annotated**：学生答案对但老师圈了某个单词，也要照实记 annotated 并
  在 annotationError 里判断"那处按题意是否真的错"；
- **section 与题干分离**：大题标题写进 section，题干只放题目本身（不要把「Part 1 Listening」
  反复拼进每道题的 stem）。`;

const TRANSCRIBE_USER = `请转写这张英语作业照片里的全部题目，按卷面顺序。

要求：
1. 英文原文逐字照抄，不要改写、不要纠正学生的拼写错误（学生的错拼要原样保留，判定靠它）；
2. 中文题目说明、括号里的要求也照抄；
3. 学生手写的答案抄进 studentAnswer，不要混进 stem；
4. 老师批改符号按 right / wrong / annotated / none 记；
5. figures 一律给 [];
6. 看不清的字段留 null，不要编；
7. originalNo 必须带大题/任务前缀（如 II任务一1、III任务二3），不能只写 1/2/3；section 必填。`;

const TRANSCRIBE_USER_UNGRADED = `注意：这是学生做完、老师还没批改的卷子。
整张卷面上不会有任何勾叉，所以 teacherMark 一律填 "none"，
**不要编造 ✓ / ✗ / annotated**；annotationError 与 markNote 留空。`;

const GRADE_BLOCK_SYSTEM = `你是小学英语老师，正在批改一块英语作业照片。只输出 JSON 数组，不要解释、不要 Markdown 围栏。

输出格式：
[{"originalNo":"卷面编号，原样照抄","studentAnswer":"学生写的内容，照抄（拼写错误原样保留）；没写就 null","correctAnswer":"你认为的正确答案（判断题写 T/F，选择题写选项字母，填空写单词）","correct":true|false,"reason":"一句话理由"}]

判定口径：
- **只读学生自己写的答案**：老师用红笔写的答案、红笔批改、印刷体都不算学生答案（如果这张图保留了红笔，按后面「红笔说明」处理；如果图已去红，不要凭印象补出红笔改写，也不要编造勾叉）；
- **学生自己的订正不算原始作答**：深色/黑笔写在横线下方或旁边的整句，是学生自己后来写的订正（红字才是老师写的）；
  判断对错以横线/括号里被红笔圈/叉标记的那处**原始答案**为准，不要把订正句当成学生答案（例如原答 The music teacher 被圈，旁边深色写着 His teacher and classmates：学生答案仍是 The music teacher，判错）；
- 学生答案必须逐字读出，**拼写逐字母核对**：多写/少写/写错一个字母都判 false（例如学生写 drinks、正确答案 drink，必须判错；traditional 拼成 traditonal 也判错）；
- 逐题判语法/语义：拼写、词形、时态、单复数、固定搭配错了判 false；大小写、首字母、句末标点不算错；
- 所给词的适当形式填空：先看时态线索（Look!/Listen!/now = 现在进行时；yesterday/last = 一般过去时；every day = 一般现在时），
  该变形却只写原形的判错（例如 are taking 写成 take）；
- 「按要求改写句子」这类题，学生写出的整句要语法正确、句意与原句一致才算对；阅读简答按语义判，用词不同但意思对算对；
  但简答/回答问题同样要求语法正确：意思读得懂但时态、第三人称单数、单复数错了判错（如 She eat less salt. 写成 eat 判错）；
- 结果必须覆盖给出的每一道题，originalNo 与给定题号一一对应；看不懂的题照实读，不要跳过；
- 每题都要给 correctAnswer：先独立做出正确答案，再和学生答案逐字比对后给 correct；
- 输出只含 JSON 数组。`;

function gradeBlockUser(
  questions: Array<{ originalNo: string; stem: string; section?: string | null }>,
  opts: { redPresent: boolean },
): string {
  const lines = questions.map((question) => `题号：${question.originalNo}\n题干：${question.stem}`);
  const tfNote = questions.some((question) => /\(\s*\)|T\/F|判断/.test(`${question.stem}${question.section ?? ""}`))
    ? "\n\n判断题：学生答案写在**括号里**；括号外的字母是订正（不是原始作答），不要当学生答案。" +
      "括号上有**红圈/红叉**的题是老师判错，直接判 correct=false（不用自己重算真假）；" +
      "没有红圈的题，再根据短文判断句子真假，和括号里的 T/F 比对后判定。"
    : "";
  const redNote = opts.redPresent
    ? "\n\n红笔说明：这张裁图**保留了红色笔迹**。红色字迹可能是学生自己用红笔写的答案（判断/选择题最常见），也可能是老师改的答案：\n" +
      "- 判断题：学生答案常写在**句子最左边、题号旁或括号里**（红笔 T/F），必须逐题读出，不要因为不在空格上就留 null；\n" +
      "- 选择题：红色写在括号/选项旁的按学生答案读；\n" +
      "- 填空/改写类：优先读黑色/铅笔笔迹，红色若是整句改写、划线更正，不要当学生答案。\n" +
      "读不准的宁可给 null，不要猜。"
    : "\n\n红笔说明：这张裁图已经去掉红笔，只剩学生黑色/铅笔笔迹；不要凭印象补出红笔改写。";
  return (
    "这一块要批改的题目如下（图上的印刷题干可能被裁切不全，以这里的题干为准；学生答案以图上手写为准）：\n\n" +
    `${lines.join("\n\n")}\n\n请逐题读出学生在图上的答案并判断对错。` +
    tfNote +
    redNote
  );
}

const SOLVE_SYSTEM = `你是小学英语老师，正在独立做一份英语卷子。
只输出 JSON，不要解释：
{"answers":[{"originalNo":"卷面编号","answer":"最终答案"}]}

要求：
- 只给最终答案，不写解题过程；答案尽量用最简形式（一个词、短语或数字），
  不要写成完整句子——只有题目明确要求写句子时才写句子；
- 选择题填选项字母（如 B）或选项原文，二者写一个即可；
- 填空题写填进去的单词或短语，保持原形；多个空用「；」分隔；
- 判断题（T/F、判断正误）的答案写 T 或 F，不要写 true/false；
- 主观题（作文、翻译、连词成句）不要输出。`;

function solveUser(questions: RawQuestion[]): string {
  const lines = questions.map((q) => {
    const options = q.kind === "choice" ? "（选择题，答案给选项）" : "";
    return `题号：${q.originalNo}${options}\n题干：${q.stem}`;
  });
  return `请做完下面这些英语题，只给最终答案。\n\n${lines.join("\n\n")}`;
}

const EXPLAIN_SYSTEM = `你是小学英语老师，正在给家长写一份错题讲解。

家长会用这份讲解：
1. 对照答案检查孩子重做的结果；
2. 弄明白孩子原来为什么错；
3. 知道怎么跟孩子讲、怎么追问。

要求：
- 面向小学生，语言简单；讲语法点用中文说清楚，不要堆术语。
- 解法要分步：先看考什么（词形/时态/介词/固定搭配），再说正确答案怎么来的。
- 失分原因必须结合给出的学生答案，指出具体错在哪个词、哪个语法点（不要泛泛说"粗心"）。
- 教学建议要具体到"先问孩子什么、再提示什么"。
- **不要出现数学公式、面积、单位换算这类内容**。
- 只输出一个 JSON 对象，不要 Markdown 代码围栏、不要前后寒暄。
- 四个字段必须全部出现、都是字符串（steps 是字符串数组）。
- 字符串内部不要出现未转义的英文双引号；需要引用时用中文引号「」。

输出格式：
{"steps":["第一步……","第二步……"],"analysis":"考点与易错点","lostPoints":"学生错在哪里","teaching":"怎么跟孩子讲"}`;

const JUDGE_ANSWER_SYSTEM =
  "你是小学英语老师，负责批改一道英语题。请自己完整做一遍，再判断学生写的答案对不对" +
  "（大小写、句末标点、首字母大小写不算错；拼写、词形、时态错了要判错）。只输出 JSON：" +
  '{"correct": true|false, "correctAnswer": "你算出的正确答案", "reason": "一句话"}';

const CHAT_SYSTEM = `你是小学英语老师，正在和家长讨论下面这道错题。
用口语化的中文回答，一次只说一件事，讲清楚就好，不要长篇大论。
家长问到孩子该怎么理解时，尽量用生活里的例子或更简单的句子说明。
不要出现数学内容。`;

/**
 * 英语配置。
 *
 * 与数学的差异都在这里：提示词、判分口径、以及「不做动画 / 不开几何图」两条能力开关。
 * 作文、翻译这类主观题在转写阶段就标 subjective，判定层不再猜。
 */
/**
 * 作文/写作大题的识别。
 *
 * 注意 `Part 3 Reading and writing` 是整个阅读+写作大题的**总标题**：
 * 直接按 `writing` 关键字过滤会把阅读填空、改写句子一起排除掉
 * （2026-12-06 实测：第 2 页 15 题全被排除，判错 0）。
 * 所以总标题要放行，只排除真正的写作小节（`IV Writing`、`作文`、`书面表达`）。
 */
export function isWritingSection(section: string): boolean {
  const lower = section.toLowerCase();
  if (/reading\s+and\s+writing/.test(lower)) return false;
  return /\bwriting\b|作文|书面表达/.test(lower);
}

export const englishProfile: SubjectProfile = {
  id: "english",
  label: "英语",
  transcribe: {
    system: TRANSCRIBE_SYSTEM,
    user: TRANSCRIBE_USER,
    userUngraded: TRANSCRIBE_USER_UNGRADED,
  },
  solve: {
    system: () => SOLVE_SYSTEM,
    user: solveUser,
  },
  review: {
    judgeAnswerSystem: JUDGE_ANSWER_SYSTEM,
    chatSystem: CHAT_SYSTEM,
  },
  gradeBlock: {
    system: GRADE_BLOCK_SYSTEM,
    user: gradeBlockUser,
  },
  explain: {
    system: EXPLAIN_SYSTEM,
  },
  compareAnswers: compareEnglishAnswers,
  excludeReason: (question) => {
    const section = (question.section ?? "").toLowerCase();
    const stem = question.stem.trim();
    // 题干里的 listen 可能是阅读题内容（"She likes listening to music"），只认句首指令式
    if (/listen|听力|听录音/.test(section)) return "听力题需要音频，无法重做";
    if (/^listen\b/i.test(stem) || /听录音|听力部分/.test(stem)) return "听力题需要音频，无法重做";
    if (question.subjective || isWritingSection(section) || /\bwriting\b/i.test(stem)) {
      return "作文/翻译暂不支持自动批改，需人工判断";
    }
    // 语音辨析（圈出含某音标的单词）：答案是一组单词，求解给不出可靠结果，容易误判
    if (/音标|语音|发音/.test(section) || /圈出含|圈出.*发音|读音/.test(stem) || /\/\w{1,3}\//.test(stem)) {
      return "语音辨析题机器无法判定，需人工核对";
    }
    const bare = question.stem.replace(/[\s（）()\[\]【】]/g, "");
    if (bare === "" || /^图片数字化$|^图片$/.test(bare) || bare.length < 2) return "题干只有图片，无法重做";
    // 补全对话的选项框常印在上一页：本页只剩「4. ____」+ 学生填的字母时，
    // 题干里没有 a–f 选项文本，求解和仲裁都在盲猜（实测学生填对 d/e/f 被判错）
    const answer = question.studentAnswer?.trim() ?? "";
    if (
      /^[a-fA-F]$/.test(answer) &&
      /_{2,}|（\s*）|\(\s*\)/.test(question.stem) &&
      !/[a-fA-F]\s*[.、)）]/.test(question.stem)
    ) {
      return "补全对话的选项在上一页，无法自动判定，需人工核对";
    }
    return null;
  },
  solverFallback: true,
  solverFallbackGate: "none",
  usesRedRemovedTranscribe: true,
  verifySolverWrong: true,
  annotatedPolicy: "promoteBySolver",
  animation: false,
  figures: false,
  subjectiveReason: "作文/翻译暂不支持自动批改，需人工判断",
};
