/**
 * 答案比对：把"学生写的"和"独立解出来的"放在同一把尺子上量。
 *
 * 卷面上的写法很脏——全角括号、多余单位、`13.32` 与 `13.320`、`cm²` 与 `平方厘米`。
 * 直接字符串相等会大面积误判，所以先归一化再比。
 */

const UNIT_ALIASES: Array<[RegExp, string]> = [
  [/平方厘米|cm2|cm\^2|㎠/gi, "cm2"],
  [/平方分米|dm2|dm\^2/gi, "dm2"],
  [/平方米|m2|m\^2|㎡/gi, "m2"],
  [/平方千米|平方公里|km2|km\^2|㎢/gi, "km2"],
  [/公顷|ha/gi, "ha"],
  [/厘米|公分|cm/gi, "cm"],
  [/分米|dm/gi, "dm"],
  [/千米|公里|km/gi, "km"],
  [/米|m/gi, "m"],
  [/度|°/g, "deg"],
];

/**
 * 尾部**无量纲计数词**：`40 个`、`3 本`、`5 次`。
 *
 * 学生答「40」、模型答「40 个」时旧逻辑判成不同（2026-12-04 实测假错题）。
 * 这里**只收计数词**，不收量纲单位：
 * 量纲（元/角/分/厘米/米/秒…）一旦剥掉，`5元` 与 `5角`、`14分` 与 `14秒` 都会判成相等
 * （2026-12-04 评审抓到的 blocker）。带单位的换算由 UNIT_ALIASES 负责。
 */
const COUNT_WORDS = ["个", "本", "人", "次", "只", "张", "条", "棵", "支", "天", "岁", "倍", "位", "份", "道"];

export function normalizeAnswer(input: string): string {
  let s = input.trim();

  // 全角数字与符号 → 半角
  // 全角 ASCII 整段降半角（ｃｍ → cm、０-９ → 0-9）
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  s = s.replace(/\u3000/g, " ");
  s = s.replace(/[（]/g, "(").replace(/[）]/g, ")");
  s = s.replace(/[．。]/g, ".");
  s = s.replace(/[，,]/g, "");
  s = s.replace(/\s+/g, "");
  // 上标（cm²、m³）先降成普通数字，后面才认得出来
  s = s.replace(/²/g, "2").replace(/³/g, "3");

  for (const [pattern, replacement] of UNIT_ALIASES) {
    s = s.replace(pattern, replacement);
  }

  // 去掉常见的尾巴：句号、分号（归一化后的半角 . 也算）
  s = s.replace(/[。；;.]+$/g, "");

  // 去掉尾部量词：`40个` → `40`、`14厘米` → `14cm`（单位别名已先转过，这里兜中文量词）
  let trimmed = true;
  while (trimmed) {
    trimmed = false;
    for (const word of COUNT_WORDS) {
      if (s.length <= word.length || !s.endsWith(word)) continue;
      // 「200m/分」这类分母位置不剥（虽然这里只收计数词，仍留着防以后误加量纲词）
      if (s.charAt(s.length - word.length - 1) === "/") continue;
      s = s.slice(0, -word.length);
      trimmed = true;
      break;
    }
  }

  return s.toLowerCase();
}

export interface ParsedAnswer {
  value: number | null;
  unit: string | null;
}

export function parseAnswer(input: string): ParsedAnswer {
  const s = normalizeAnswer(input);
  const match = s.match(/^(-?\d+(?:\.\d+)?)([a-z0-9]*)$/);
  if (!match) return { value: null, unit: null };

  return {
    value: Number(match[1]),
    unit: match[2] === "" ? null : (match[2] as string),
  };
}

export type CompareResult = "equal" | "differ" | "unknown";

/**
 * 一段「算式 + 答句」里最后出现的数（小学生把最终答案写在最后）。
 *
 * 单位别名会带数字（厘米 → cm2），抽数字前必须摘掉，否则 cm2 里的 2 会被当成答案。
 */
function lastNumberIn(text: string): number | null {
  const cleaned = normalizeAnswer(text)
    .replace(/cm2|dm2|km2|m2|ha|deg/g, "")
    .replace(/[，,、；;。]/g, " ");
  const numbers = [...cleaned.matchAll(/-?\d+(?:\.\d+)?/g)]
    .map((match) => Number(match[0]))
    .filter((value) => Number.isFinite(value));
  return numbers.length === 0 ? null : (numbers[numbers.length - 1] as number);
}

/** 学生是不是把过程写出来了（算式或「答：」），这种情况才做末项兜底 */
function looksLikeWork(text: string): boolean {
  return /[=×÷＋✕]|答[:：]/.test(text);
}

/** 数值容差：允许 0.1% 的差（四舍五入到两位的答案会落到这个范围里）。 */
const REL_TOL = 1e-3;

export function compareAnswers(student: string | null, solver: string | null): CompareResult {
  if (student === null || solver === null) return "unknown";

  /*
   * 一题多空：学生写「18；2」、求解答「18 平方厘米；2 厘米」。
   * 整串比永远不等，按「；」拆开逐空比；空的个数不一致说明转写有问题，判不同。
   */
  const splitBlanks = (text: string): string[] =>
    text
      .split(/[；;]/)
      .map((part) => part.trim())
      .filter((part) => part !== "");
  const studentBlanks = splitBlanks(student);
  const solverBlanks = splitBlanks(solver);
  if (studentBlanks.length > 1 || solverBlanks.length > 1) {
    if (studentBlanks.length !== solverBlanks.length) return "differ";
    let allEqual = true;
    for (let index = 0; index < studentBlanks.length; index += 1) {
      if (compareAnswers(studentBlanks[index] ?? "", solverBlanks[index] ?? "") !== "equal") allEqual = false;
    }
    if (allEqual) return "equal";
  }

  const a = normalizeAnswer(student);
  const b = normalizeAnswer(solver);
  if (a === "" || b === "") return "unknown";
  if (a === b) return "equal";

  const pa = parseAnswer(student);
  const pb = parseAnswer(solver);

  /*
   * 学生把算式和答句一股脑写在横线上时（未批改卷尤其常见），整段字符串永远对不上：
   * 「163×2+90×3=596 分，596÷5=119.2 分」 vs 求解答案「119.2 分」。
   * 小学生「答：」后面那个数才是最终答案，所以取两边数字序列的**末项**比一次。
   * 只在至少一边不是「数值+单位」时启用，纯数值走下面的单位/精度规则（否则 5元=5角）。
   */
  if (pa.value === null || pb.value === null) {
    // 只有「学生写了过程」才兜底；纯数值/纯单位对不上时不能猜（5元 ≠ 5角）
    if (looksLikeWork(student) || looksLikeWork(solver)) {
      const studentFinal = lastNumberIn(student);
      const solverFinal = pb.value ?? lastNumberIn(solver);
      if (studentFinal !== null && solverFinal !== null) {
        const scale = Math.max(Math.abs(studentFinal), Math.abs(solverFinal), 1);
        if (Math.abs(studentFinal - solverFinal) <= Math.max(1e-3 * scale, 0.001)) return "equal";
      }
    }
    return "differ";
  }

  // 单位不一致（且两边都写了单位）直接判不同
  if (pa.unit !== null && pb.unit !== null && pa.unit !== pb.unit) return "differ";

  const scale = Math.max(Math.abs(pa.value), Math.abs(pb.value), 1);
  if (Math.abs(pa.value - pb.value) <= REL_TOL * scale) return "equal";

  /*
   * 精度对齐：一边是整数、另一边带多位小数时，按「学生写到几位就比到几位」判。
   *
   * 2026-12-04 实测：四盆水仙平均高度，学生答 14（对的），模型算成 14.075 厘米，
   * 直接比数值就判成「不一致」→ 假错题。这里把两边都四舍五入到较粗的精度再比，
   * 差必须小于该精度的一半（14 vs 14.075 → 0.075 < 0.5 ✓；3.4 vs 3.45 仍判不同）。
   */
  const precisionOf = (text: string): number => {
    const normalized = normalizeAnswer(text);
    const match = normalized.match(/^-?\d+(?:\.(\d+))?/);
    return match?.[1]?.length ?? 0;
  };
  const precision = Math.min(precisionOf(student), precisionOf(solver));
  const finest = Math.max(precisionOf(student), precisionOf(solver));
  /*
   * 只在「一边是整数、另一边有 2 位以上小数」时放宽：那是模型小数运算的尾巴
   * （14 vs 14.075）。容差封顶 0.1，避免把 3 vs 3.4、12 vs 12.4 这类真错判成相同
   * ——2026-12-04 评审实测过这两种误判。
   */
  if (precision > 0 || finest < 2) return "differ";
  return Math.abs(pa.value - pb.value) < 0.1 ? "equal" : "differ";
}
