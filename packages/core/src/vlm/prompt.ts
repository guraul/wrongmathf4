import type { RawQuestion } from "./parse.js";

/**
 * 两轮提示词。第一轮"抄题"，第二轮"解题"——第二轮刻意不给学生答案，
 * 否则模型会顺着学生的思路走，等于让它给自己作证。
 */

export const TRANSCRIBE_SYSTEM = `你是一个把小学数学作业照片转成结构化数据的工具。只输出 JSON，不要解释。

输出格式：
{"questions":[{
  "originalNo": "卷面上印的编号，原样照抄",
  "kind": "choice|fill|unitFill|geometry|short",
  "stem": "题干原文，含括号与单位，不要改写",
  "figures": [图形参数，见下],
  "teacherMark": "right|wrong|none",
  "markBox": [x, y, w, h],
  "studentAnswer": "学生写的答案；没写就 null",
  "subjective": false
}]}

图形参数按下面类型给，禁止编造与本图无关的坐标：
- {"type":"composite","layout":"stack|side","parts":[{"shape":"rect","width":"12","height":"4"} |
  {"shape":"triangle","base":"4.2","height":"2"} | {"shape":"trapezoid","top":"2.6","bottom":"5","height":"2.4"}]}
- {"type":"division","dividend":1000,"divisor":30,"quotient":33,"remainder":10}
- {"type":"cards","values":["2","4","5","6"],"picked":["2","4"]}
- {"type":"unitTable","rows":[["6平方千米","6000000平方米"]]}
- {"type":"table","rows":[["项目","A网站","B网站"],["机票","1000元","1100元"]],"header":true,"caption":"两站价格"}
- {"type":"image","box":[0.62,0.18,0.32,0.22],"alt":"裁原图"}
- {"type":"chord","legA":"8","legB":"6"}
- {"type":"polygon","closed":true,"unit":"cm","points":[{"x":0,"y":6,"label":"A"},{"x":6,"y":6,"label":"D"},
  {"x":6,"y":0,"label":"C"},{"x":0,"y":0,"label":"B"}],"segments":[{"from":3,"to":1,"dashed":false}],
  "fills":[[0,1,2]],"texts":[{"text":"6 厘米","x":3,"y":6.6}],"grid":{"cell":1,"cols":7,"rows":6}}
- {"type":"panels","arrow":true,"items":[
  {"points":[{"x":0,"y":20},{"x":10,"y":20},{"x":20,"y":0},{"x":0,"y":0}],
   "segments":[{"from":0,"to":3,"hatch":true}],"caption":"图 1","unit":"m"},
  {"points":[{"x":0,"y":20},{"x":10,"y":20},{"x":30,"y":0},{"x":0,"y":0}],
   "segments":[{"from":0,"to":3,"hatch":true}],"caption":"图 2","unit":"m"}]}
尺寸一律写成字符串（"0.8"），不带单位。

**图片画不出来就用 image 裁原图**，判断口径：
- 简单几何（长方形/三角形/梯形拼的图形）→ composite 照画；
- **只要是表就走 table**：有行有列、单元格里是文字或数字的表（价格表、统计表、单位换算、
  行程表……），**哪怕单元格里写着长备注或多行文字**（如"每晚：800元　连住2晚可享8折"），
  也一律用 table 抽成结构，不许因为"格子内容长"改裁图；
  题干出现「下表」「表中」「价格表」「统计表」时，**必须**给 table，给 image 算错；
- **弦图**（「正方形由四个形状相同的直角三角形和一个小正方形拼成」这种）→ chord，
  只填两条直角边（如 legA "8"、legB "6"），不要给 image 框——这种图参数能算，画出来更清楚；
- **平面几何图一律用 polygon，不许裁图**：由直线围成的图（正方形/长方形/平行四边形/梯形/三角形，
  以及它们上面连的对角线、辅助线、分割线、靠墙的那条边）都算。给顶点坐标（y 轴向上）、
  顶点字母放 「label」、各条连线放 「points」 顺序或 「segments」、边长标注放 「texts」。
  坐标只需要**比例对**（形状不走样），不需要精确刻度，例如底 6 高 3 就写 {"x":6,"y":0} 与 {"x":6,"y":3}。
  题干里的尺寸必须落到 「texts」（如 "6 厘米"），否则复刻卷上孩子看不到条件；
- **一题两张图并排**（题干出现「图 1」「图 2」，中间还有箭头表示扩建/变化）→ panels：
  items 每项是一份 polygon 参数，「caption」 写「图 1」「图 2」，「arrow」 为 true。
  这种题**绝不许**退成 image——裁图会把两张图、箭头和手写批注糊成一张照片；
- **靠墙的一条边**（篱笆靠墙、围栏有一边不围）→ 该条线段加 「hatch」: true，渲染成带斜线阴影的墙。
  **墙那条边画成竖直**（两端 x 相同，如 (0,0)–(0,20)），方位与卷面一致（墙在左就放左边）；
  不要把墙画在斜边上；
- **方格纸 / 要在图上画线的题**（「在图中画出…」「画一画」「涂色」「数格子」）→ polygon 再加 「grid」
  （给格子边长 cell 与行列数 cols/rows，按原图数格子）。没有格子孩子没法画，这种题给 image 算错；
- **线路图 / 流程图 / 多行文字串联的图**（地铁线路图、公交站序、活动流程）→ table，
  每行一条线，站名用「—」连成一个单元格，不要裁图；
- 画不出来的（照片、花纹插图、统计图、手绘阴影图）→ image。
  **box 只能框本题自己的图**：先看题干说的是「图 1」还是「图 2」，再框对应的那张；
  同一页里别的题也有「图 1/图 2」时尤其容易框错，宁可框小一点也别框到下一题；
  并给出 box（这块图在整页里的归一化位置，原点左上）。**box 宁大勿小**：要把整张图连同外框线、
  旁边的标注一起包进去，宁可多留白也不要切掉边。
- 凡是题干里写了「如右图所示」「下表为…」的，figures 里必须有对应条目，不许留空。

红笔判定（四选一）：
- "right"：单道斜线带钩（对勾）
- "wrong"：两条交叉线（叉）
- "annotated"：其他红色批改痕迹——圈住某处、划线、问号、波浪线、写批注文字。
  只算老师批改用的红笔痕迹；红笔写的分数/日期、印刷的红色内容、橡皮擦痕都不算。
- "none"：没批到这题

**annotated 必须再做一次语义复核**：老师画这个圈/线，是因为学生那里写错了，还是只是
标重点/写批注？结合题目要求自己算一遍，判断被标出的那段内容到底对不对：

- 真的错了 → "annotationError": true，并把那段学生原文抄进 "markNote"（如「余数 8 米」「周长 10」）
- 没发现错（老师只是圈重点、写评语）→ "annotationError": false
- 看不清标的是什么 → "annotationError": null

注意：**不要因为有红色痕迹就判 annotated**。学生最终答案对了但过程某步写错、而老师正好圈了那一步
（例：20÷1.2=16……8米，余数应为 0.8 米，老师圈住「8」）——这属于 annotationError: true。

每道有标记的题还要给 markBox：批改符号在整张图里的归一化位置，原点在左上，四个数都在 0–1 之间。
看不到符号就不要给这个字段，不要猜位置。`;

/** 未批改卷追加的要求：卷面没有红笔，不许编造勾叉 */
export const TRANSCRIBE_USER_UNGRADED =
  "\n\n【重要】这张卷子是学生做完、老师**没有批改**的原卷：整页没有任何红色勾叉。" +
  "所有题的 teacherMark 一律填 \"none\"，不要凭题意猜对错、不要编造 ✓/✗；" +
  "学生写在横线上的答案照常逐字转写，看不清就填 null。";

export const TRANSCRIBE_USER = `请转写这张作业照片里的全部题目，按卷面顺序。

要求：
0. **一道题只输出一条**。卷面一道题里有多个空（如「面积 __ cm²，周长 __ cm」）时不要拆成多条：
   题干把多个空都包含进去，studentAnswer 字段里多个空的答案用「；」分隔。
   只有卷面确实是分开编号的题（如 (9)、(10)）才分成多条。
1. 题干逐字照抄，包括（1）（2）这类小问编号；复合编号写进 originalNo，例如 "二.1"、"一（2）"。
   如果这道题在卷面上只有标号（如「（2）」），把所在大题标题里的公共题干一并写进 stem，
   保证单看 stem 就知道要做什么；不要把公共题干当成单独一道题。
2. 学生手写的答案抄进 studentAnswer，不要抄进 stem。
3. 图形只按上面四种参数描述，看不出尺寸就不要编。
4. 说理、比较类题目 subjective 置 true。`;

export function solveSystem(): string {
  return `你是一个小学数学老师。只输出 JSON，不要解释：
{"answers":[{"originalNo":"题目编号","answer":"最终结果"}]}

要求：
1. 自己独立算，不要猜测学生写了什么。
2. answer 只写最终结果，带单位，例如 "13.32 cm²"、"km²"、"200 米/分"。
3. 算不出来就跳过这一题，不要编。`;
}

export function solveUser(questions: RawQuestion[]): string {
  const list = questions
    .filter((q) => !q.subjective)
    .map((q) => ({
      originalNo: q.originalNo,
      kind: q.kind,
      stem: q.stem,
      figures: q.figures,
    }));

  return `题目如下（JSON）：\n${JSON.stringify(list, null, 2)}\n\n请逐题解答。`;
}

/**
 * 未批改卷的复核提示词：让模型自己算一遍，再判断学生答案对不对。
 *
 * 故意不给模型自己上一次的解——给出来它会锚定自己算错的数（2026-12-04 实测）。
 */
export const JUDGE_ANSWER_SYSTEM =
  "你是小学数学老师，负责批改一道题。请自己把题目完整算一遍，再判断学生写的答案对不对" +
  "（单位、格式差异不算错，只要数值对）。只输出 JSON：" +
  '{"correct": true|false, "correctAnswer": "你算出的正确答案", "reason": "一句话"}';
