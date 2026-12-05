/**
 * 界面设计规范的唯一真源，规范正文见 docs/knowledge-base/UI.md。
 *
 * 页面只从这里取颜色、字号、间距、圆角、阴影：页面上出现裸十六进制值或随手写的 px，
 * 说明规范漏了一档，先补 token 再用，别在页面里就地发明。
 *
 * 读者是手机上的家长（420px 宽），所以点击区一律 ≥44px、字号下限 12px、
 * 彩色只留给状态，主色只有一个「墨」。
 */
import type { CSSProperties } from "react";

/** 设计令牌：颜色 / 字体 / 间距 / 圆角 / 阴影 */
export const tokens = {
  color: {
    /** 主色「墨」：全站唯一品牌色；按钮够黑才有分量，但不过纯黑以免刺眼 */
    primary: "#1a1a1a",
    primaryHover: "#000000",
    primarySoft: "#f4f4f1",
    /** 深底上的文字 */
    onPrimary: "#ffffff",

    surface: "#ffffff",
    /** 比白更暖一档：日志、代码块、禁用底 */
    sunken: "#fafaf8",
    border: "#e6e6e3",
    borderStrong: "#dcdcd8",
    divider: "#e8e8e4",

    text: "#1a1a1a",
    textSecondary: "#66665f",
    textMuted: "#8a8a82",
    textDisabled: "#b9b9b2",

    /** 语义色三件套：fg 做文字/圆点，soft 做浅底，border 做描边 */
    success: "#1d7a46",
    successSoft: "#eef6f1",
    successBorder: "#cfe4d8",

    warning: "#8a6d3b",
    warningSoft: "#fbf6ec",
    warningBorder: "#e9dcc3",

    danger: "#b3261e",
    dangerSoft: "#fdf3f2",
    dangerBorder: "#e5c3c0",

    info: "#1b6ac9",
    /** 比 info 深一档：小面积用字（如「师」头像）压得住 */
    infoDeep: "#3b67a8",
    infoSoft: "#eef4fb",
    infoBorder: "#c9dcf0",
  },
  font: {
    /** 字号阶梯只有 7 档，页面里不要出现这之外的字号 */
    size: { xs: 12, sm: 13, base: 14, md: 16, lg: 18, xl: 22, xxl: 26 },
    weight: { regular: 400, medium: 500, semibold: 600, bold: 700 },
    lineHeight: { tight: 1.3, snug: 1.5, normal: 1.7, relaxed: 1.8, loose: 1.9 },
    family: {
      sans: "system-ui, -apple-system, sans-serif",
      /** 打印版讲解用宋体：纸面上比黑体更像讲义，也省墨 */
      serif: '"Songti SC", "SimSun", "Noto Serif CJK SC", serif',
      mono: "ui-monospace, SFMono-Regular, Menlo, monospace",
    },
  },
  /**
   * 间距阶梯：键是 4px 的倍数，`space[4]` 就是 16px。
   * 只准取这些值；手机上小于 8px 的间距会显得挤，卡片之间统一 16px。
   */
  space: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 7: 28, 8: 32, 10: 40, 12: 48, 20: 80 },
  /** 圆角三档：8 控件 / 12 容器 / 16 气泡；胶囊单列，不算档位 */
  radius: { sm: 8, md: 12, lg: 16, pill: 999 },
  /** 阴影两档：能不用就不用，层级优先靠边框和留白区分 */
  shadow: {
    sm: "0 1px 2px rgba(26, 26, 22, 0.04)",
    md: "0 8px 24px rgba(26, 26, 22, 0.08)",
  },
} as const;

/**
 * 页面共用的组件样式：只有一个前端包，内联对象足够，不引 UI 库。
 *
 * 这里只放「静态态」；hover / active / focus-visible / disabled 靠伪类，
 * 内联样式压不过类选择器，第二阶段由 layout 用 tokens 生成 :root CSS 变量后再写样式块。
 */
export const styles = {
  page: {
    maxWidth: 860,
    margin: "0 auto",
    padding: `${tokens.space[10]}px ${tokens.space[6]}px ${tokens.space[20]}px`,
    lineHeight: tokens.font.lineHeight.normal,
    color: tokens.color.text,
  },
  h1: {
    fontSize: tokens.font.size.xxl,
    lineHeight: tokens.font.lineHeight.tight,
    fontWeight: tokens.font.weight.semibold,
    margin: `0 0 ${tokens.space[2]}px`,
    wordBreak: "break-word",
  },
  h2: {
    fontSize: tokens.font.size.lg,
    lineHeight: tokens.font.lineHeight.tight,
    fontWeight: tokens.font.weight.semibold,
    margin: `${tokens.space[8]}px 0 ${tokens.space[3]}px`,
  },
  lead: { color: tokens.color.textSecondary, margin: `0 0 ${tokens.space[7]}px` },
  card: {
    border: `1px solid ${tokens.color.border}`,
    borderRadius: tokens.radius.md,
    padding: `${tokens.space[4]}px ${tokens.space[5]}px`,
    marginBottom: tokens.space[4],
    background: tokens.color.surface,
  },
  row: {
    display: "flex",
    gap: tokens.space[3],
    alignItems: "center",
    flexWrap: "wrap",
  },
  /** 主按钮：每屏只放一个「下一步」 */
  button: {
    display: "inline-flex",
    flexShrink: 0,
    whiteSpace: "nowrap",
    boxSizing: "border-box",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    padding: `0 ${tokens.space[5]}px`,
    borderRadius: tokens.radius.sm,
    border: `1px solid ${tokens.color.primary}`,
    background: tokens.color.primary,
    color: tokens.color.onPrimary,
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.semibold,
    lineHeight: tokens.font.lineHeight.snug,
    cursor: "pointer",
    textDecoration: "none",
  },
  /** 次按钮：跟主按钮并排的次要动作 */
  ghost: {
    display: "inline-flex",
    flexShrink: 0,
    whiteSpace: "nowrap",
    boxSizing: "border-box",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    padding: `0 ${tokens.space[4]}px`,
    borderRadius: tokens.radius.sm,
    border: `1px solid ${tokens.color.borderStrong}`,
    background: tokens.color.surface,
    color: tokens.color.text,
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.medium,
    lineHeight: tokens.font.lineHeight.snug,
    cursor: "pointer",
    textDecoration: "none",
  },
  /** 危险按钮：只用于不可恢复的动作，必须配二次确认 */
  danger: {
    display: "inline-flex",
    flexShrink: 0,
    whiteSpace: "nowrap",
    boxSizing: "border-box",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    padding: `0 ${tokens.space[4]}px`,
    borderRadius: tokens.radius.sm,
    border: `1px solid ${tokens.color.dangerBorder}`,
    background: tokens.color.surface,
    color: tokens.color.danger,
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.semibold,
    lineHeight: tokens.font.lineHeight.snug,
    cursor: "pointer",
    textDecoration: "none",
  },
  /**
   * 输入框字号必须 ≥16px：iOS Safari 对更小的字号会强制放大整页，家长一聚焦就跳版。
   */
  input: {
    boxSizing: "border-box",
    width: "100%",
    minHeight: 44,
    padding: `${tokens.space[2]}px ${tokens.space[3]}px`,
    borderRadius: tokens.radius.sm,
    border: `1px solid ${tokens.color.borderStrong}`,
    background: tokens.color.surface,
    color: tokens.color.text,
    fontSize: tokens.font.size.md,
    lineHeight: tokens.font.lineHeight.snug,
    fontFamily: tokens.font.family.sans,
  },
  muted: { color: tokens.color.textMuted, fontSize: tokens.font.size.sm },
  /** 内嵌预览框：白底 + 浅边框，跟卡片一套视觉 */
  previewFrame: {
    border: `1px solid ${tokens.color.border}`,
    borderRadius: tokens.radius.md,
    overflow: "hidden",
    marginBottom: tokens.space[4],
    background: tokens.color.surface,
  },
  log: {
    background: tokens.color.sunken,
    border: `1px solid ${tokens.color.border}`,
    borderRadius: tokens.radius.sm,
    padding: `${tokens.space[3]}px ${tokens.space[3]}px`,
    fontFamily: tokens.font.family.mono,
    fontSize: tokens.font.size.xs,
    lineHeight: tokens.font.lineHeight.normal,
    maxHeight: 260,
    overflow: "auto",
    whiteSpace: "pre-wrap",
  },
  /** 标签徽标底样式：颜色由 statusTone 之类按语义覆盖 */
  tag: {
    display: "inline-flex",
    alignItems: "center",
    gap: tokens.space[1],
    minHeight: tokens.space[5],
    padding: `0 ${tokens.space[2]}px`,
    borderRadius: tokens.radius.sm,
    border: "1px solid transparent",
    fontSize: tokens.font.size.xs,
    fontWeight: tokens.font.weight.semibold,
    lineHeight: 1,
  },
  /** 状态点：颜色取 statusColor，文字仍要写出来（不能只用颜色编码状态） */
  dot: {
    display: "inline-block",
    width: tokens.space[2],
    height: tokens.space[2],
    borderRadius: "50%",
    flexShrink: 0,
  },
  /** 家长（用户）发的追问 */
  bubbleUser: {
    alignSelf: "flex-end",
    maxWidth: "82%",
    background: tokens.color.primary,
    color: tokens.color.onPrimary,
    borderRadius: `${tokens.radius.lg}px ${tokens.radius.lg}px ${tokens.space[1]}px ${tokens.radius.lg}px`,
    padding: `${tokens.space[2]}px ${tokens.space[3]}px`,
    fontSize: tokens.font.size.md,
    lineHeight: tokens.font.lineHeight.normal,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  /** 老师（讲解）的回答：留白比用户气泡大，长文更好读 */
  bubbleAssistant: {
    background: tokens.color.surface,
    border: `1px solid ${tokens.color.border}`,
    boxShadow: tokens.shadow.sm,
    borderRadius: `${tokens.space[1]}px ${tokens.radius.lg}px ${tokens.radius.lg}px ${tokens.radius.lg}px`,
    padding: `${tokens.space[3]}px ${tokens.space[3]}px`,
    color: tokens.color.text,
    fontSize: tokens.font.size.md,
    lineHeight: tokens.font.lineHeight.relaxed,
    wordBreak: "break-word",
  },

  // ---- 页面级骨架 ----

  /** 首页最上面那行品牌小字：比 h1 轻一档，不跟页面标题抢位置 */
  brand: {
    margin: `0 0 ${tokens.space[1]}px`,
    fontSize: tokens.font.size.sm,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.textMuted,
  },
  /** 「← 返回」按钮所在的一行：给下方标题留出间隔 */
  backRow: { margin: `0 0 ${tokens.space[5]}px` },

  // ---- 上传表单 ----

  /** 单选组容器：fieldset 的默认边框/内边距全部去掉，只留语义 */
  fieldset: { border: "none", margin: 0, padding: 0, minWidth: 0 },
  /** 表单分区标题（卷子类型 / 卷子照片） */
  fieldLabel: {
    display: "block",
    margin: `0 0 ${tokens.space[3]}px`,
    padding: 0,
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.text,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /**
   * 单选项：整行可点、一行一项，420px 宽下不折成两列压缩。
   * 选中态只换描边和浅底，不跟主按钮抢颜色。
   */
  option: {
    display: "flex",
    alignItems: "flex-start",
    gap: tokens.space[3],
    minHeight: 56,
    padding: `${tokens.space[3]}px ${tokens.space[4]}px`,
    border: `1px solid ${tokens.color.borderStrong}`,
    borderRadius: tokens.radius.sm,
    background: tokens.color.surface,
    cursor: "pointer",
    lineHeight: tokens.font.lineHeight.snug,
  },
  optionActive: {
    borderColor: tokens.color.primary,
    background: tokens.color.primarySoft,
  },
  radio: {
    flexShrink: 0,
    width: tokens.space[5],
    height: tokens.space[5],
    margin: `${tokens.space[1]}px 0 0`,
    accentColor: tokens.color.primary,
  },
  optionTitle: {
    display: "block",
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.text,
  },
  optionHint: {
    display: "block",
    marginTop: tokens.space[1],
    fontSize: tokens.font.size.sm,
    color: tokens.color.textMuted,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /**
   * 原生文件选择框藏起来，用外面那个 label（`styles.ghost`）当 44px 的点击区。
   * 不 display:none——键盘仍能聚焦到真正的 input，选中的文件也照常提交。
   */
  fileInput: {
    position: "absolute",
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    border: 0,
  },
  /** 控件下方的一句说明：跟控件隔 8px */
  hintBelow: {
    margin: `${tokens.space[2]}px 0 0`,
    fontSize: tokens.font.size.sm,
    color: tokens.color.textMuted,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 主按钮下方的补充说明：上下都要留白 */
  hintBlock: {
    margin: `${tokens.space[2]}px 0 ${tokens.space[5]}px`,
    fontSize: tokens.font.size.sm,
    color: tokens.color.textMuted,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 表单信息/成功提示（安静，不用绿色大色块） */
  notice: {
    margin: 0,
    fontSize: tokens.font.size.sm,
    color: tokens.color.info,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 段落级信息提示（如「处理中，可以关掉页面」）：上下都要留白 */
  noticeBlock: {
    margin: `${tokens.space[3]}px 0 ${tokens.space[5]}px`,
    fontSize: tokens.font.size.sm,
    color: tokens.color.info,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 行内错误文字（表单级错误贴按钮下方、动画失败提示等） */
  errorText: {
    margin: 0,
    fontSize: tokens.font.size.sm,
    color: tokens.color.danger,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 段落级错误（批次失败原因等），上方留 8px */
  errorBlock: {
    margin: `${tokens.space[2]}px 0 0`,
    fontSize: tokens.font.size.sm,
    color: tokens.color.danger,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 禁用态：内联样式写不了伪类，禁用的控件随手叠上这一层 */
  disabled: { opacity: 0.45, cursor: "not-allowed" },

  // ---- 历史批次列表 ----

  /** 整卡可点的批次卡片：结构同 `card`，另加链接复位 */
  cardLink: {
    display: "block",
    boxSizing: "border-box",
    border: `1px solid ${tokens.color.border}`,
    borderRadius: tokens.radius.md,
    padding: `${tokens.space[4]}px ${tokens.space[5]}px`,
    marginBottom: tokens.space[4],
    background: tokens.color.surface,
    color: tokens.color.text,
    textDecoration: "none",
  },
  /** 卡片主信息：批次号 */
  cardTitle: {
    fontSize: tokens.font.size.md,
    fontWeight: tokens.font.weight.semibold,
    lineHeight: tokens.font.lineHeight.tight,
    wordBreak: "break-word",
  },
  /** 卡片次信息：页数 / 错题数 */
  cardMeta: {
    marginTop: tokens.space[2],
    fontSize: tokens.font.size.sm,
    color: tokens.color.textSecondary,
  },
  /** 卡片末信息：时间，比页数/错题数再轻一档 */
  cardTime: {
    marginTop: tokens.space[1],
    fontSize: tokens.font.size.xs,
    color: tokens.color.textMuted,
  },

  // ---- 批次详情 ----

  /** 状态徽标 + 计数的同一行 */
  statusRow: {
    display: "flex",
    alignItems: "center",
    gap: tokens.space[3],
    flexWrap: "wrap",
    margin: `${tokens.space[3]}px 0 ${tokens.space[5]}px`,
  },
  /** 主操作下面的次操作组：手机上自然换行，不压缩 */
  actionRow: {
    display: "flex",
    gap: tokens.space[2],
    flexWrap: "wrap",
    margin: `${tokens.space[2]}px 0 ${tokens.space[4]}px`,
  },
  /** 内嵌预览 iframe：白底，跟卡片同一套边框 */
  previewIframe: {
    display: "block",
    width: "100%",
    height: "60vh",
    border: "none",
    background: tokens.color.surface,
  },
  /** 进度文案（已处理 X / N 页） */
  progressTitle: {
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.text,
  },
  /** 逐页进度条：轨道；高 8 由 space[2] 取 */
  progressTrack: {
    margin: `${tokens.space[3]}px 0 ${tokens.space[3]}px`,
    height: tokens.space[2],
    borderRadius: tokens.radius.pill,
    background: tokens.color.border,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: tokens.radius.pill,
    background: tokens.color.info,
  },
  /** 卡片里的列表项：细线分隔，最后一项用 listItemLast 收掉线 */
  listItem: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.space[1],
    padding: `${tokens.space[3]}px 0`,
    borderBottom: `1px solid ${tokens.color.divider}`,
  },
  listItemLast: { borderBottom: "none", paddingBottom: 0 },
  /** 列表主文字：文件名、题号 */
  listName: {
    fontSize: tokens.font.size.base,
    color: tokens.color.text,
    wordBreak: "break-word",
  },
  /** 列表次文字：状态、题数 */
  listMeta: {
    fontSize: tokens.font.size.sm,
    color: tokens.color.textMuted,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 错题清单的小标题行 */
  itemTitle: {
    display: "flex",
    alignItems: "baseline",
    gap: tokens.space[2],
    flexWrap: "wrap",
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.text,
  },
  /** 错题清单的题干：比标题轻一档，手机上一行放不下就折行 */
  itemBody: {
    marginTop: tokens.space[1],
    fontSize: tokens.font.size.base,
    color: tokens.color.textSecondary,
    lineHeight: tokens.font.lineHeight.normal,
    wordBreak: "break-word",
  },
  /** 危险操作区：单独放在页面最下方，用细线跟正文隔开，不跟主操作抢 */
  dangerZone: {
    marginTop: tokens.space[10],
    paddingTop: tokens.space[5],
    borderTop: `1px solid ${tokens.color.divider}`,
  },

  // ---- 答案与讲解 ----

  /** 题卡摘要：原题号在上一行，题干另起一行，不糊成一大块粗体 */
  summary: { cursor: "pointer", padding: 0, lineHeight: tokens.font.lineHeight.tight },
  summaryMeta: {
    fontSize: tokens.font.size.xs,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.textMuted,
  },
  summaryStem: {
    display: "block",
    marginTop: tokens.space[1],
    fontSize: tokens.font.size.md,
    fontWeight: tokens.font.weight.medium,
    lineHeight: tokens.font.lineHeight.snug,
    color: tokens.color.text,
    wordBreak: "break-word",
  },
  /** 摘要与讲解之间的分隔：题目归题目，答案归答案 */
  answerBody: {
    marginTop: tokens.space[3],
    paddingTop: tokens.space[3],
    borderTop: `1px solid ${tokens.color.divider}`,
  },
  /** 正确答案 / 学生答案那一行 */
  answerLine: {
    margin: 0,
    fontSize: tokens.font.size.sm,
    color: tokens.color.textSecondary,
    lineHeight: tokens.font.lineHeight.normal,
    wordBreak: "break-word",
  },
  /** 题目里的图形：多张图纵向排，间距用 gap */
  figureBlock: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.space[2],
    marginBottom: tokens.space[3],
  },
  /** 讲解小节标签（解法 / 题目分析 / 失分原因 / 怎么跟孩子讲） */
  explainLabel: {
    margin: `${tokens.space[4]}px 0 0`,
    fontSize: tokens.font.size.sm,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.textMuted,
  },
  /** 第一个讲解小节的标签：不用再撑一段上边距 */
  subQuestionDivider: {
    marginTop: tokens.space[4],
    paddingTop: tokens.space[4],
    borderTop: `1px solid ${tokens.color.border}`,
  },
  explainLabelFirst: {
    margin: 0,
    fontSize: tokens.font.size.sm,
    fontWeight: tokens.font.weight.semibold,
    color: tokens.color.textMuted,
  },
  /** 解法步骤列表 */
  explainList: {
    margin: `${tokens.space[1]}px 0 0`,
    paddingLeft: tokens.space[5],
    lineHeight: tokens.font.lineHeight.relaxed,
    wordBreak: "break-word",
  },
  /** 讲解正文段落：长文行高松一档 */
  explainText: {
    margin: `${tokens.space[1]}px 0 0`,
    fontSize: tokens.font.size.md,
    lineHeight: tokens.font.lineHeight.relaxed,
    wordBreak: "break-word",
  },
  /** 题内功能小节（动画、追问）：上方细线隔开，跟讲解不粘连 */
  section: {
    marginTop: tokens.space[4],
    paddingTop: tokens.space[4],
    borderTop: `1px solid ${tokens.color.divider}`,
  },
  /**
   * 次级主按钮：白底 + 墨色描边，比幽灵按钮重一档。
   * 用于「看动画」这种一眼要看见、但又不是整页主操作的动作。
   */
  buttonSecondary: {
    display: "inline-flex",
    flexShrink: 0,
    whiteSpace: "nowrap",
    boxSizing: "border-box",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    padding: `0 ${tokens.space[5]}px`,
    borderRadius: tokens.radius.sm,
    border: `1px solid ${tokens.color.primary}`,
    background: tokens.color.surface,
    color: tokens.color.text,
    fontSize: tokens.font.size.base,
    fontWeight: tokens.font.weight.semibold,
    lineHeight: tokens.font.lineHeight.snug,
    cursor: "pointer",
    textDecoration: "none",
  },
  /** 内嵌动画 iframe：高度由页面按内容给，圆角比卡片再大一档 */
  animFrame: {
    display: "block",
    width: "100%",
    border: `1px solid ${tokens.color.border}`,
    borderRadius: tokens.radius.lg,
    marginTop: tokens.space[3],
    background: tokens.color.surface,
  },
  /**
   * 「师」头像：规范 §7.8 定的是 26px，间距阶梯里没有这一档，
   * 尺寸就地写在组件样式里，颜色仍走 token。
   */
  avatar: {
    flex: "0 0 auto",
    width: 26,
    height: 26,
    marginTop: tokens.space[1],
    borderRadius: "50%",
    background: tokens.color.infoSoft,
    color: tokens.color.infoDeep,
    fontSize: tokens.font.size.xs,
    fontWeight: tokens.font.weight.semibold,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  /** 老师气泡 + 头像的一行：限制整行最大宽，长答复不会顶到卡片边 */
  avatarRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: tokens.space[2],
    alignSelf: "flex-start",
    maxWidth: "92%",
  },
  /** 追问区的一句引导：占位文字放不下的说明放这里，靠换行而不是截断 */
  chatHint: {
    margin: `${tokens.space[4]}px 0 ${tokens.space[2]}px`,
    fontSize: tokens.font.size.sm,
    color: tokens.color.textMuted,
    lineHeight: tokens.font.lineHeight.snug,
  },
  /** 气泡里的段落：段间 8px，首段不撑上边距 */
  bubbleParagraph: { margin: `${tokens.space[2]}px 0 0` },
  bubbleParagraphFirst: { margin: 0 },
  /** 追问输入行：输入框与发送按钮同高（44），间距 8 */
  chatRow: {
    display: "flex",
    alignItems: "stretch",
    gap: tokens.space[2],
    marginTop: 0,
  },
} satisfies Record<string, CSSProperties>;

export const statusText: Record<string, string> = {
  queued: "排队中",
  processing: "处理中",
  done: "已完成",
  failed: "失败",
};

/** 状态文字与圆点的颜色 */
export const statusColor: Record<string, string> = {
  queued: tokens.color.warning,
  processing: tokens.color.info,
  done: tokens.color.success,
  failed: tokens.color.danger,
};

/** 状态徽标的「同色文字 + 浅底 + 细边」三件套，配合 styles.tag 用 */
export const statusTone: Record<string, { fg: string; soft: string; border: string }> = {
  queued: { fg: tokens.color.warning, soft: tokens.color.warningSoft, border: tokens.color.warningBorder },
  processing: { fg: tokens.color.info, soft: tokens.color.infoSoft, border: tokens.color.infoBorder },
  done: { fg: tokens.color.success, soft: tokens.color.successSoft, border: tokens.color.successBorder },
  failed: { fg: tokens.color.danger, soft: tokens.color.dangerSoft, border: tokens.color.dangerBorder },
};

/** 状态文案：未知状态原样显示，不吞掉服务端的新状态 */
export function statusLabel(status: string): string {
  return statusText[status] ?? status;
}

/**
 * 状态徽标样式：把 styles.tag 和 statusTone 拼好再返回，页面直接用。
 * 颜色映射只在 ui.ts 里写一次，页面不再各自拼浅底/描边。
 */
export function statusBadge(status: string): CSSProperties {
  const tone = statusTone[status];
  if (tone === undefined) {
    return {
      ...styles.tag,
      color: tokens.color.textSecondary,
      background: tokens.color.sunken,
      borderColor: tokens.color.border,
    };
  }
  return { ...styles.tag, color: tone.fg, background: tone.soft, borderColor: tone.border };
}
