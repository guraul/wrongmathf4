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
 * 尾部量词/单位：`40 个`、`3 本`、`5 次`。
 *
 * 学生答「40」、模型答「40 个」时旧逻辑判成不同（2026-12-04 实测假错题）。
 * 长的写在前面，避免「厘米」被「米」先吃掉。
 */
const MEASURE_WORDS = [
  "平方米",
  "平方厘米",
  "平方分米",
  "平方千米",
  "立方米",
  "立方厘米",
  "千克",
  "厘米",
  "分米",
  "毫米",
  "千米",
  "公顷",
  "分钟",
  "小时",
  "毫升",
  "摄氏度",
  "个",
  "本",
  "人",
  "次",
  "只",
  "张",
  "条",
  "棵",
  "支",
  "元",
  "角",
  "分",
  "米",
  "克",
  "吨",
  "秒",
  "升",
  "度",
  "天",
  "岁",
  "倍",
];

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
    for (const word of MEASURE_WORDS) {
      // 「200m/分」这种速度单位不能剥（剥完变成 200m/），分母位置的量词一律保留
      const before = s[s.length - word.length - 1];
      if (s.length > word.length && s.endsWith(word) && before !== "/") {
        s = s.slice(0, -word.length);
        trimmed = true;
        break;
      }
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

/** 数值容差：允许 0.1% 的差（四舍五入到两位的答案会落到这个范围里）。 */
const REL_TOL = 1e-3;

export function compareAnswers(student: string | null, solver: string | null): CompareResult {
  if (student === null || solver === null) return "unknown";

  const a = normalizeAnswer(student);
  const b = normalizeAnswer(solver);
  if (a === "" || b === "") return "unknown";
  if (a === b) return "equal";

  const pa = parseAnswer(student);
  const pb = parseAnswer(solver);

  // 有一边解析不出数字，退化成语义字符串比较
  if (pa.value === null || pb.value === null) return "differ";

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
  const tolerance = 0.5 * 10 ** -precision;
  return Math.abs(pa.value - pb.value) < tolerance ? "equal" : "differ";
}
