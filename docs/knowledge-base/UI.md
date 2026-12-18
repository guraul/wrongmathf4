# UI.md — 界面设计规范

> 最后更新: 2026-12-18 | commit: `6669ce1`
> 覆盖路径: `packages/web/lib/ui.ts`, `packages/web/app/**`, `packages/web/lib/subject.ts`, `packages/web/lib/use-elapsed.ts`, `packages/web/lib/polling.ts`, `packages/web/lib/use-polling.ts`, `packages/web/lib/bank-ids.ts`, `packages/core/src/render/html.ts`

本文是界面样式的**唯一规范**；代码里的唯一真源是 `packages/web/lib/ui.ts` 的 `tokens`。
页面里出现裸十六进制值或随手写的 px，说明规范漏了一档——先补 token，再用。

## 1. 设计意图

**给下班后在手机上补看孩子作业的家长：安静、可信、不抢眼，界面只负责把「上传 → 等结果 → 打印」这条路铺平。**

由此派生的三条取舍：

- **安静**：没有渐变、没有插画、没有装饰性动画；层级靠边框、留白和字重区分，不靠阴影和彩色。
- **可信**：状态、错误、"还要等多久"必须一眼看到并且说人话；不确定的地方写清楚，不含糊。
- **不花哨**：全站只有一个品牌色（墨），彩色只留给状态（成功 / 警告 / 危险 / 信息）。

## 2. 色彩

### 2.1 主色

单一主色「墨」。用近黑而不用纯黑，大块压得住但不像纯黑那么刺眼；纯黑只留给 hover/active。

| token | 值 | 用在哪 |
|---|---|---|
| `color.primary` | `#1a1a1a` | 主按钮底色与描边、正文主色、用户对话气泡 |
| `color.primaryHover` | `#000000` | 主按钮 hover / active（桌面） |
| `color.primarySoft` | `#f4f4f1` | 次按钮 hover 底、选中态底 |
| `color.onPrimary` | `#ffffff` | 深色底上的文字 |

### 2.2 中性色阶

暖灰阶（比纯灰偏暖一点点），让白纸感更接近打印纸，不像后台系统。

| token | 值 | 用在哪 |
|---|---|---|
| `color.surface` | `#ffffff` | 卡片、输入框、预览框、老师气泡底色 |
| `color.sunken` | `#fafaf8` | 日志、代码块、禁用态底 |
| `color.border` | `#e6e6e3` | 卡片 / 预览框 / 气泡描边，播放器外框 |
| `color.borderStrong` | `#dcdcd8` | 输入框、次按钮描边（要比卡片明显一档） |
| `color.divider` | `#e8e8e4` | 列表项之间的细线、打印版题目分隔 |
| `color.text` | `#1a1a1a` | 正文、标题 |
| `color.textSecondary` | `#66665f` | 页面说明文字（`styles.lead`） |
| `color.textMuted` | `#8a8a82` | 辅助小字、时间、题号注释（`styles.muted`） |
| `color.textDisabled` | `#b9b9b2` | 禁用文字；placeholder 不用它（见 §7.4，实际用 `color.textMuted`） |

### 2.3 语义色

每个语义色是**三件套**：`fg` 做文字/圆点、`soft` 做极浅底、`border` 做细边。
状态徽标用同色文字 + 浅底 + 细边，不做实心大色块。

| 语义 | token 前缀 | fg | soft | border | 用在哪 |
|---|---|---|---|---|---|
| 成功 | `color.success*` | `#1d7a46` | `#eef6f1` | `#cfe4d8` | 已完成、讲解生成成功 |
| 警告 | `color.warning*` | `#8a6d3b` | `#fbf6ec` | `#e9dcc3` | 排队中、需要留意但不算错 |
| 危险 | `color.danger*` | `#b3261e` | `#fdf3f2` | `#e5c3c0` | 失败原因、表单错误、删除按钮、打印版「解法」标签 |
| 信息 | `color.info*` | `#1b6ac9` | `#eef4fb` | `#c9dcf0` | 处理中、平静的提示；`infoDeep` `#3b67a8` 给「师」头像这类小面积用字 |

处理状态的映射只在 `ui.ts` 里写一次：`statusText`（文案）、`statusColor`（文字/圆点）、`statusTone`（徽标三件套）。

| 状态 | 文案 | 颜色 token | 值 |
|---|---|---|---|
| `queued` | 排队中 | `color.warning` | `#8a6d3b` |
| `processing` | 处理中 | `color.info` | `#1b6ac9` |
| `done` | 已完成 | `color.success` | `#1d7a46` |
| `failed` | 失败 | `color.danger` | `#b3261e` |

### 2.4 用色红线

- 彩色只用于状态与错误；**同一屏彩色不超过 3 处**。
- 大色块只能是主色（按钮）或中性色（卡片/底），语义色不做实心大面积。
- 红绿不能作为唯一区分，必须同时有文字（色盲友好）。
- 不新增近似色：要新颜色先看现有 token 有无同义；确定要加，只加一个。

## 3. 字体

### 3.1 字号阶梯

只有 7 档，页面里不许出现这之外的字号。

| token | 值 | 用在哪 |
|---|---|---|
| `font.size.xxl` | 26px | 页面标题 `h1`（`styles.h1`）；标题超过 12 个字才考虑降档并允许两行 |
| `font.size.xl` | 22px | 需要强调的数字/大标题（备用档） |
| `font.size.lg` | 18px | 区块标题 `h2`（`styles.h2`） |
| `font.size.md` | 16px | 题目正文、对话气泡、输入框（**手机输入框必须 ≥16px**，否则 iOS 会自动放整页） |
| `font.size.base` | 14px | 按钮、表单标签 |
| `font.size.sm` | 13px | 辅助说明（`styles.muted`） |
| `font.size.xs` | 12px | 日志、徽标，字号下限 |

### 3.2 行高

| token | 值 | 用在哪 |
|---|---|---|
| `font.lineHeight.tight` | 1.3 | 标题 |
| `font.lineHeight.snug` | 1.5 | 按钮、表单、徽标 |
| `font.lineHeight.normal` | 1.7 | 页面默认正文、日志、用户气泡 |
| `font.lineHeight.relaxed` | 1.8 | 讲解长文、老师气泡 |
| `font.lineHeight.loose` | 1.9 | 打印版讲解（`print/page.tsx` 已走 token） |

### 3.3 字重

| token | 值 | 用在哪 |
|---|---|---|
| `font.weight.regular` | 400 | 正文 |
| `font.weight.medium` | 500 | 次按钮 |
| `font.weight.semibold` | 600 | 主按钮、标题、状态、徽标 |
| `font.weight.bold` | 700 | 打印版「解法」标签（纸面需要更重） |

### 3.4 字体族

| token | 值 | 用在哪 |
|---|---|---|
| `font.family.sans` | `system-ui, -apple-system, sans-serif` | 所有屏幕界面；不加载 web font（省流量、离线可用、不会有字体跳动） |
| `font.family.serif` | `"Songti SC", "SimSun", "Noto Serif CJK SC", serif` | 打印版讲解：纸面更像讲义，也省墨 |
| `font.family.mono` | `ui-monospace, SFMono-Regular, Menlo, monospace` | 处理日志 |

## 4. 间距

阶梯全部是 4 的倍数，键是 4px 的倍数：`space[4]` = 16px。页面里只准取这些值。

| token | 值 | 用在哪 |
|---|---|---|
| `space[1]` | 4px | 徽标内 gap、气泡小圆角 |
| `space[2]` | 8px | 行内 gap、输入框上下内边距、状态点尺寸 |
| `space[3]` | 12px | 卡片内行间距、列表项间距、日志内边距 |
| `space[4]` | 16px | 卡片下外边距、次按钮左右内边距 |
| `space[5]` | 20px | 卡片左右内边距、主按钮左右内边距 |
| `space[6]` | 24px | 页面左右边距（桌面） |
| `space[7]` | 28px | 页面说明文字下留白 |
| `space[8]` | 32px | 区块标题 `h2` 上边距 |
| `space[10]` | 40px | 页面顶部留白 |
| `space[12]` | 48px | 大区块之间的空档（备用） |
| `space[20]` | 80px | 页面底部留白 |

间距铁律：最小一档 `space[1]`（4px）只用于同一信息块内部——徽标内 gap、标题与副标题、列表项内行距；跨信息块至少 12px。可点控件的横向内边距：主 / 次级主按钮 20，次 / 危险按钮 16，输入框 12。

## 5. 圆角

三档 + 胶囊：

| token | 值 | 用在哪 |
|---|---|---|
| `radius.sm` | 8px | 按钮、输入框、日志、徽标 |
| `radius.md` | 12px | 卡片、预览框（容器要比控件圆一档，看起来更"软"） |
| `radius.lg` | 16px | 对话气泡、内嵌动画框 |
| `radius.pill` | 999px | 胶囊形控件（如搜索/追问输入框想做成胶囊时） |

## 6. 阴影

只有两档，能不用就不用：卡片和日志一律无阴影，层级靠边框和留白。

| token | 值 | 用在哪 |
|---|---|---|
| `shadow.sm` | `0 1px 2px rgba(26, 26, 22, 0.04)` | 老师对话气泡（贴着白底，需要一点浮起来的感觉） |
| `shadow.md` | `0 8px 24px rgba(26, 26, 22, 0.08)` | 浮层（下载的复刻卷里那个悬浮「打印」按钮） |

阴影颜色用暖黑 `rgba(26,26,22,…)`，跟中性色统一，不用纯黑。

## 7. 组件规格

每个组件只在 `ui.ts` 定义一次，页面通过 `styles.*` 取；各组件下面的 hover/active/disabled/focus 是**规范要求**，
内联样式做不了伪类，交互态统一由 `layout.tsx` 的全局样式块提供（见 §10.2）。

### 7.1 主按钮 `styles.button`

- **场景**：每屏只有一个「下一步」——开始处理、发送、打印。同屏如果冒出两个，另一个降为次按钮。
- **视觉**：墨底 `#1a1a1a` 白字，14px / 600，圆角 8，最小高 44，左右内边距 20，无阴影。
- **交互态**：hover / active 底色转 `#000000`；disabled 透明度 0.45 + `cursor: not-allowed`；
  loading 时禁用；上传按钮文案换成「上传中…」，生成动画这类长操作把已等秒数写进按钮文案（见 §8）；
  focus-visible 2px `#1b6ac9` 外描边、offset 2px。

### 7.2 次按钮 `styles.ghost`

- **场景**：次要动作——返回、看原图、下载 HTML、重新生成；也可以跟主按钮并排。
- **视觉**：白底，1px `#dcdcd8` 描边，墨字 14px / 500，圆角 8，最小高 44，左右内边距 16。
- **交互态**：hover 底 `#f4f4f1`；active 底 `#e6e6e3`；disabled 描边 `#e6e6e3`、字 `#b9b9b2`；
  focus-visible 同主按钮。
- **注**：`返回` 这类链接也用次按钮而不是纯文字链接——手机上要有 44px 的点击区。

### 7.3 危险按钮 `styles.danger`

- **场景**：不可恢复的动作，当前只有「删除这个批次」。
- **视觉**：白底，1px `#e5c3c0` 描边，`#b3261e` 字 14px / 600，圆角 8，最小高 44。
- **交互态**：hover 底 `#fdf3f2`；处理中（批次在跑）禁用并保持中性描边；点击后必须走二次确认，
  确认文案写清「会删掉什么、能不能恢复」。

### 7.4 输入框 `styles.input`

- **场景**：追问输入、以后的搜索框。
- **视觉**：白底，1px `#dcdcd8`，圆角 8，最小高 44，上下内边距 8、左右 12，**字号 16px**，
  placeholder 色是 `color.textMuted`（`#8a8a82`，由 `.wm-input::placeholder` 提供），比正文浅一档。
- **交互态**：hover 描边转 `color.textMuted`；focus 描边转 `color.primary` 并加 3px `color.border` 光环
  （三者经 `--wm-text-muted` / `--wm-primary` / `--wm-border` 变量注入）；disabled 底 `#fafaf8`、字 `#b9b9b2`；
  错误态描边 `#b3261e`，错误文案 13px 红字贴在下方。

### 7.5 卡片 `styles.card`

- **场景**：一组相关信息的容器——上传区、历史批次日、逐页进度、错题清单、单题讲解。
- **视觉**：白底，1px `#e6e6e3`，圆角 12，内边距 16px / 20px，下外边距 16，无阴影。
- **交互态**：纯展示卡片不加 hover；整卡可点时 hover 描边转 `#dcdcd8`，不位移、不放大。

### 7.6 标签徽标 `styles.tag` + `statusTone`

- **场景**：状态（排队中 / 处理中 / 已完成 / 失败）、计数、题号。
- **视觉**：最小高 20，左右内边距 8，圆角 8（想更轻可用 999 胶囊），字号 12 / 600；
  颜色取 `statusTone[status]`——同色文字 + 浅底 + 细边。
- **交互态**：不交互；不用 `cursor: pointer`、不加阴影。
- **规则**：状态必须「颜色 + 文字」双编码；不要把大段状态文字做成彩色块。

### 7.7 状态点 `styles.dot` + `statusColor`

- **场景**：紧凑列表（逐页进度）里给状态一个前缀标记。
- **视觉**：8px 圆点，颜色取 `statusColor[status]`，跟后面文字间距 8。
- **交互态**：不交互。处理中可选 1.6s 呼吸动画，但必须尊重 `prefers-reduced-motion`（未落地，非必须）。

### 7.8 对话气泡 `styles.bubbleUser` / `styles.bubbleAssistant`

- **场景**：单题下面的追问对话（家长问、老师答）。
- **视觉**：
  - 家长：墨底白字，16px / 1.7，圆角 16-16-4-16（右下角收小），最大宽 82%，右对齐。
  - 老师：白底 + 1px `#e6e6e3` + `shadow.sm`，16px / 1.8，圆角 4-16-16-16（左上角收小），最大宽 92%，左对齐；
    左侧 26px 圆形头像，底 `infoSoft`、字 `infoDeep`、12px / 600。
- **交互态**：等待回答时显示「老师正在想…」+ 禁用发送；气泡本身不可交互；长文本必须换行（见 §9）。

### 7.9 进度条

- **场景**：批量处理时显示「已处理 X / N 页」。已落地在批次详情页的逐页进度：进度条 + 每页状态点 + 状态文字。
- **视觉**：高 8，圆角 999；轨道 `#e6e6e3`，填充 `#1b6ac9`；上下各留 12（`space[3]`）。
- **交互态**：不交互；只做**确定进度**，不确定进度用状态点 + 文字（别用滚动条纹假装进度）。
- **口径**：「已处理」= 跑完的页（成功或失败），文案用「已处理 X / N 页」而不是「已完成」，避免把失败页写成完成。

### 7.10 单选项行（卷子类型）

- **场景**：表单里的互斥选择，当前用于「老师已批改 / 未批改 / 按错题号整理」；前两项所有学科都有，
  「按错题号整理」只在英语批次渲染（`subject === "english"`），三种选项同款单选项行。
- **视觉**：整行可点，**一行一项**（420px 下不并排压缩）；最小高 56、内边距 12/16，1px `#dcdcd8` 描边，圆角 8；
  左侧 20px 原生 radio（`accent-color` 取主色），右侧标题 14px / 600 + 说明 13px 灰色，两行之间 4px。
- **选中态**：描边转主色、底转 `#f4f4f1`；不加勾选图标、不加阴影。选中以 radio 本身为第一信号，不能只靠颜色区分。
- **明暗语义**：标题先说「是什么」（老师已批改），说明再说「怎么处理」（找红叉错题），不把两句塞进一个括号里。

### 7.11 次级主按钮 `styles.buttonSecondary`

- **场景**：一眼要看见、但不是整页唯一主操作的动作——当前只有单题的「看动画」。
- **视觉**：白底，1px 主色描边，墨字 14px / 600，圆角 8，最小高 44，左右内边距 20，无阴影。
- **交互态**：hover 底 `#f4f4f1`；active 底 `#e6e6e3`；disabled 与 focus-visible 同主按钮。
- **分工**：一屏只有一个 `styles.button`；`buttonSecondary` 用来把「重点功能」从一排 ghost 里拎出来，同屏也最多一个。

### 7.12 疑似错题候选清单 `styles.card` + 原生 checkbox

- **场景**：批次跑完后，老师有标记但系统复核没判错的题（`batch.excluded`）列出来，请家长勾选确认；
  区块标题 `styles.h2`「疑似错题（请勾选确认）」，没有候选题时整个区块不渲染。
- **视觉**：整块包 `styles.card`；顶部说明用 `styles.muted`，一句话讲清「为什么没进复刻卷、勾了会怎样」。
  每条是一个可点的 `label`（整行可点，不用只点复选框）：左侧原生 checkbox 20×20（`flexShrink: 0`），
  右侧三段——题号（`font.size.sm` / `semibold`）→ 判定理由（`styles.muted`）→
  「学生答案 / 正确答案 / 老师标记」（`styles.muted`）；条目之间 `space[3]`，段与段之间贴 2px。
- **交互态**：主按钮 `styles.button` 文案带计数「加入复刻卷（已选 N 道）」；没勾选或提交中禁用
  （`opacity: 0.5` + `disabled`）；提交中文案换「正在加入…」；结果提示用 `styles.muted` 贴在按钮旁，
  不用 `window.alert`。成功后列表与复刻卷一起刷新（接口返回新 `batch`）。
- **规则**：复选框是选中态第一信号，不靠背景色区分；说明文字必须写清「复刻卷和 PDF 会立刻更新」，
  让人知道点了会发生什么。

### 7.13 错题库列表行 `styles.card` + 原生 checkbox

- **场景**：`/bank?subject=math|english` 的「待复习」列表，勾选若干道后组卷（`app/bank/bank-screen.tsx`）。
- **视觉**：整块 `styles.card`；每条一个整行可点的 `label`——左侧原生 checkbox 18×18（`flexShrink: 0`），
  右侧三行：题号 + 「收录日期 / 上次做对 / 出过 N 次」（`font.size.sm` / `semibold`，次要信息套 `styles.muted`）→
  题干（截 160 字，行高 1.6）→ 正确答案 + 行内「删除」（`styles.ghost` 压到 `minHeight: 32`）；
  条目之间 12px 上下内边距 + 1px `color.border` 细线。
- **操作行**：`styles.actionRow` 里放主按钮「生成卷子（已选 N 道）」（`styles.button`；未选中或生成中
  `opacity 0.5` + `disabled`，文案换「生成中…」）与「全选 / 取消全选」（`styles.ghost`）。
- **学科切换**：两个并排的 `styles.ghost` 链接（`/bank?subject=math|english`），当前学科描边与文字转
  `color.primary`；切学科只改 URL，页面内 state 同步，不跳回首页。
- **已删除区**：默认折叠，`styles.h2` 「已删除（N 道）」里挂 `minHeight: 32` 的「展开 / 收起」按钮；
  展开后每条一句题干 + 「复原」小按钮，复用软删接口。
- **规则**：选中以 checkbox 为第一信号；空状态一句话指回批次页的「加入错题库」；
  列表加载失败清空并写 `styles.noticeBlock`，不残留上一个学科的条目。

### 7.14 批改回写区 `styles.card`

- **场景**：组卷批次重新批改后，`batch.passedBankIds` 非空才渲染，位置在批次页状态行下方、主操作之前
  （`app/batches/[id]/bank-passed-section.tsx`）；0 错题批次也照样显示。
- **视觉**：整块 `styles.card`；首行 `semibold`「这次做对了 N 道，已回写题库（记「上次做对」）」，
  下一行 `styles.muted` 说明「做对的题可以顺手移出题库」；每条一行可点 `label` + 18×18 checkbox，
  **默认全部勾选**。
- **交互**：按钮 `styles.ghost`「从题库移除（已选 N 道）」，没勾选或移出中禁用（`opacity 0.5`）；
  移出中文案换「移出中…」，结果用 `styles.noticeBlock` 写明「题库页「已删除」里可复原」。移出是软删。
- **刷新口径**：父页轮询会不断传新的 `ids` 数组，组件按 ids 内容生成 key（`bank-ids.ts` 的 `bankIdsKey`）：
  内容不变就不重拉题库，避免每次 3s 轮询把整个题库再取一遍。

### 7.15 上传表单：原图 + 擦除 PDF（含英语「按错题号整理」）

- **场景**：首页上传区。
  - 常规模式（`graded` / `ungraded`）：原图 1–5 张必选；「擦除 PDF」只在英语批次渲染（`subject === "english"`），
    可选，给了就必须每页一个、与照片数量一致；原图 + PDF 合计最多 10 个文件（每个 ≤30 MiB、合计 ≤80 MiB）。
  - 英语批次多一个卷子类型「按错题号整理」（`mode === "manual"`）：只要手写擦除 PDF（必填、可多页，最多 5 个），
    不要卷子照片；另填「错题号（每页一行）」，只整理题干、不自动判对错。
- **视觉**：
  - 常规模式 PDF 区沿用表单节奏——`styles.fieldLabel`「擦除 PDF（可选，每页一个）」；选择控件是
    `styles.ghost` 的 44px label 包隐藏的 `styles.fileInput`（`accept="application/pdf"`、`multiple`），
    右侧 `styles.muted` 显示「已选 N 个 / 还没有选择」，错误用 `styles.errorText`；下方 `styles.hintBelow`
    写明导出方式与配对规则。行内 `gap` 取 `tokens.space[3]`、允许 `flexWrap`，窄屏不挤成一团。
  - `manual` 模式隐藏整个「卷子照片」块；PDF 区标题换 `styles.fieldLabel`「手写擦除 PDF（必填，可多页）」，
    `styles.hintBelow` 换「上传豆包爱学「手写擦除」导出的 PDF；页号按文件顺序从 1 开始」。
    下方 `marginTop` 取 `tokens.space[5]` 放错题号区：`styles.fieldLabel`「错题号（每页一行）」
    （`htmlFor="wrongNos"`）+ 原生 `textarea`（`id`/`name="wrongNos"`、`rows={5}`，宽 100%、
    `padding` 取 `tokens.space[3]`、1px `color.borderStrong` 描边、`radius.sm`、字号 `font.size.base`、
    行高 `font.lineHeight.normal`、字色 `color.text`、底色 `color.surface`、`fontFamily: inherit`；
    placeholder 是多行「页号: 错题号」示例），下方 `styles.hintBelow`
    「格式：页号: 错题号（空格或逗号隔开）；页号是 PDF 的第几页，从 1 开始」。
- **交互**：
  - 常规：选照片后按当前已选 PDF 重算配对提示，选 PDF 后按当前照片数重算，避免旧文案滞留；
    切回数学会卸载 PDF 输入框，计数与提示一起复位。
  - `manual`：选 PDF 走「只要 PDF、不要求和照片配对」的校验（`checkManualPdfs`）；提交时不带 `images`，
    表单字段为 `mode=manual`、`subject`、`pdfs`、`wrongNos`；成功后按钮下方 `styles.notice` 提示
    「已提交，批次 `<id>`。整理题干大约 1–2 分钟。」；切到数学时若 `mode === "manual"` 自动回到 `graded`。
  - 上传中只禁用提交按钮（文件输入框本身未禁用），由按钮挡住重复提交。
- **规则**：字段错误贴在该字段正下方；数量不等文案必须同时给出两个数（「照片 N 张，PDF M 个」）；
  `manual` 模式下错题号为空时在提交按钮下方提示「填一下错题号，每页一行，例如 2: II.1 II.5」。

## 8. 交互规则

- **点击区 ≥44×44px**：按钮、输入框、返回链接都算；`styles.button/ghost/danger/input` 已内置 `minHeight: 44`。
  只有徽标、状态点这类非交互元素可以更小。
- **加载态**：禁用控件 + 文案改成「…中」。长操作把已等秒数写进文案：上传「上传中…（已等 N 秒）」、
  追问「老师正在想…（已等 N 秒）」（`lib/use-elapsed.ts`）；「看动画」按钮直接写「12–20 秒」预期。
  批次列表与批次详情页都只在存在 `queued` / `processing` 时每 3 秒轮询，
  完成/失败立即停表；首次加载失败、最近一次加载失败、非 2xx 或上传/手动动作待确认时，按 10 秒慢速受控重试，
  直到成功拿到稳定状态才停。批次详情 404 视为终止态：显示「不存在」后不再重试。
  上传成功、手动动作、页面重新可见时补一次；同一时刻只保留一个请求，切换学科/批次或卸载后旧响应直接丢弃。
  轮询时不要每次都闪「加载中」，「加载中…」只在首次进入页面时出现。
- **空状态**：一句话说明 + 一个下一步动作（例：「还没有批次。」旁边就是上传区），不画插画、不加表情。
- **错误提示位置**：
  - 字段级错误 → 字段正下方，13px 红字；
  - 表单级错误（没选文件、原图超过 5 张、PDF 超过 5 个、PDF 与照片数不等；按错题号整理下未选 PDF 或错题号为空）
    → 提交按钮下方 `styles.errorText`；
  - 上传接口返回的 **400 / 413** 同样落在提交按钮下方，原样展示服务端文案（含具体超限项与上限），
    不弹窗、不加前缀；
  - 页面级错误（批次失败）→ 状态行下方，红字 + 「失败原因：…」，不要用 `window.alert`；
  - 不可恢复动作的确认 → `window.confirm`，是唯一允许弹窗的地方。
- **错误文案**：写「发生了什么 + 怎么办」，不带感叹号，不甩堆栈；批次失败加「失败原因：」前缀原样展示，
  上传错误直接展示接口文案。
- **表单即时校验**：选完文件立刻校验「未选文件」「原图超过 5 张」「非图片」，选完 PDF 校验
  「超过 5 个」「非 PDF」「与照片数不等」（仅英语常规模式）；「按错题号整理」只校验 PDF 的
  「请选择手写擦除 PDF」「超过 5 个」「非 PDF」，不校验与照片配对，提交时再校验错题号非空；
  错误贴在对应字段正下方（manual 下 PDF 问题同时写进提交按钮下方的 `message`）；
  服务端 `POST /api/batches` 再拦一道，且更严：单张图 / 单个 PDF >30 MiB、原图 + PDF 合计 >80 MiB、
  解码后 >6000 万像素、真实内容不是 JPEG / PNG / WebP、PDF 不是 `%PDF-`、非英语批次带 PDF、
  请求体 >81 MiB（413）都只由服务端判，提示走提交按钮下方那一行；manual 分支还拦非英语、
  带了卷子照片、未传 PDF、PDF 超 5 个、非 PDF、错题号格式错误、PDF 总大小超 80 MiB、
  错题号里的页号超过 PDF 总页数（均 400）。
- **等待预期**：耗时操作要写清楚大概多久（「一页大约 5–9 分钟」「动画 12–20 秒」），并说明可以关掉页面。
- **文案语气**：结论先行、句子短、不用感叹号、不用「噢」「啦」这类口吻；技术上不确定就写「不确定」。

## 9. 响应式

- **设计基准 420px**（家长手机竖屏的内容宽）；再宽的屏幕只是把内容居中、最大宽 860，**不做多列布局**。
- **≤480px 单列**：页面左右内边距走 `var(--wm-page-pad)`，≤480px 时 24 → 16（`layout.tsx` 的媒体查询改值）；
  卡片内边距 16/20 → 16，按钮行用 `flexWrap` 自然换行，不压缩字号。
- **长文本必须换行**：题干、学生答案、讲解、日志一律 `wordBreak: "break-word"`；
  对话气泡限制最大宽（82% / 92%）；宽内容（表格、公式图）靠 `FIGURE_CSS` 的 `max-width: 100%` 等比缩放，不撑破页面。
- **输入框字号 ≥16px**，避免 iOS 聚焦时自动放大整页。
- **追问输入**：输入框与「发送」按钮同高 44、同圆角 8；发送按钮 `whiteSpace: nowrap` + `flexShrink: 0`，窄屏不折行。
  引导语（「没看懂的地方，可以继续问老师」）单独一行，placeholder 控制在约 10 个汉字以内——360px 窄屏也不截断。
- **列表卡片分层**：一行只放一个层级——批次号（16 / 600）→ 页数与错题数（13 次要色）→ 时间（12 辅助色）；
  页数、错题数、时间不要挤在同一行里互相稀释。
- **打印版单独一套**：A4、宋体、无交互。讲解打印页（`batches/[id]/answers/print`）用 `@page { size: A4; margin: 0 }`
  + 屏幕 `body` 内边距 24/28、`@media print` 换成 14mm 版心；右上角悬浮「打印（A4）」按钮（`color.info` 底、
  `shadow.md`、`radius.pill`），`@media print` 隐藏；带 `?print=1` 进页面会在 `load` 后自动调 `window.print()`，
  同时把悬浮按钮藏掉。颜色全部走 `tokens`，字号 / 边距用 `pt` 与 mm 属纸张排版数值。

## 10. 落地规则（最重要）

### 10.1 token 是唯一真源

- 颜色、字号、行高、字重、间距、圆角、阴影**只能**从 `packages/web/lib/ui.ts` 的 `tokens` 取，
  或直接用基于 token 的 `styles.*`。
- 页面文件里**禁止**：裸十六进制值、`rgb()`、CSS 具名色（`red`、`gray`）、数字字号/圆角字面量、
  不在阶梯里的间距。
- 页面内联样式**只允许写布局属性**：`display`、`flex*`、`gap`（取 `tokens.space`）、`align*`、`justify*`、
  `maxWidth`、`width`、`height`、`overflow`、`position`、`textAlign`。
- 打印/导出页例外：`@page`、serif 字体族、`pt` 单位与纸张排版的 px 数值可以留在 `styled-jsx` 里，但**颜色仍要来自 token**；服务端生成的 HTML 模板（下载的复刻卷、弦图兜底页）同样只允许从 `tokens` 取色，用模板字符串插值。
  这里的「下载的复刻卷」指 web 侧注入的部分（打印按钮、弦图兜底页）；复刻卷**正文**模板在
  `packages/core/src/render/html.ts`，属 `packages/core`、不能依赖 web 的 `tokens`，色值是打印模板
  自己的字面量——别去那里套 token，它也不在 `app/**` 的裸色值扫描范围内。
- 新增颜色的顺序：先找现有 token 有没有同义 → 没有才在 `tokens.color` 加一个 → 再在页面用；
  同一轮里不要加近似色。

### 10.2 交互态怎么写（内联样式压不过类）

内联 `style` 的优先级高于类选择器，所以**不要**在页面里手写 `onMouseEnter` 改颜色。
交互态由 `layout.tsx` 的全局样式块提供：token 灌进 `:root` CSS 变量，页面元素挂类名。

```tsx
// layout.tsx：token → CSS 变量（节选）
const rootVars = `
:root {
  --wm-primary: ${tokens.color.primary};
  --wm-primary-hover: ${tokens.color.primaryHover};
  --wm-info: ${tokens.color.info};
  --wm-border: ${tokens.color.border};
  --wm-page-pad: ${tokens.space[6]}px;
}`;
```

```css
/* layout.tsx 的样式块：只写"态"，值全部是变量 */
.wm-primary:hover:not(:disabled) { background: var(--wm-primary-hover) !important; }
.wm-primary:focus-visible { outline: 2px solid var(--wm-info); outline-offset: 2px; }
.wm-input::placeholder { color: var(--wm-text-muted); opacity: 1; }
```

**内联样式与 `!important` 的关系**：组件颜色写在内联样式里（token 真源），态规则要让位给内联，
所以只在颜色相关属性上用 `!important`——**这是全站唯一允许用 `!important` 的地方**，布局属性一律不加。

**用法**：可交互元素挂 `className`：

| 元素 | 类名 |
|---|---|
| 主按钮 | `wm-interactive wm-primary` |
| 次按钮 / 次链接 | `wm-interactive wm-secondary` |
| 危险按钮 | `wm-interactive wm-danger` |
| 输入框 | `wm-interactive wm-input` |

新组件照着这套加：先在 `ui.ts` 加视觉（token），再在 `layout.tsx` 的样式块加「态」，最后页面挂类名。

### 10.3 新增一个页面时照抄的 3 步

1. **骨架**：`import { styles, tokens } from "../lib/ui"`；根节点 `<main style={styles.page}>`，
   页面标题用 `styles.h1`、说明用 `styles.lead`，区块小标题用 `styles.h2`。
2. **内容块**：一组相关信息包 `styles.card`，行用 `styles.row`，辅助文字用 `styles.muted`；
   状态用 `statusText` + `statusColor`（文字/圆点）或 `styles.tag` + `statusTone`（徽标）。
3. **动作**：主 = `styles.button`、次 = `styles.ghost`、危险 = `styles.danger`（危险动作必须二次确认）。
   缺样式就先往 `ui.ts` 加（token 或组件样式），页面里不写裸值；收尾跑 `pnpm typecheck` 与下面的自检。

### 10.4 自检

```bash
# 界面代码里不该再有裸色值（预期输出为空；token 定义在 lib/ui.ts，不在 app/ 下）
rg -n '#[0-9a-fA-F]{3,8}\b|rgba?\(' packages/web/app --glob '*.{ts,tsx}'

# 三个改造页 + 错题库页的字号 / 行高 / 字重 / 圆角 / 间距字面量
# 目前不空：只剩勾选框尺寸与行内 gap / marginTop 的布局微调（见 §11「仍待后续」）
rg -n 'fontSize:\s*[0-9]|lineHeight:\s*[0-9]|fontWeight:\s*[0-9]|borderRadius:\s*[0-9]|(padding|margin|gap)[A-Za-z]*:\s*"?[0-9]' \
  packages/web/app/home-screen.tsx 'packages/web/app/batches/[id]/page.tsx' 'packages/web/app/batches/[id]/answers/page.tsx' \
  'packages/web/app/batches/[id]/bank-passed-section.tsx' packages/web/app/bank/bank-screen.tsx

# 门禁
pnpm typecheck && pnpm test && pnpm build
```

## 10.5 学科入口（选择块，不是 tab）

- 首页只有一个入口 `/`：表单里第一组是「学科」，两张选项卡（数学 / 英语），
  样式与「卷子类型」完全一致——单选圆点 + 标题 + 一行说明，选中项描边加粗、底色变浅
- 选项文案与 URL 查询串的换算集中在 `packages/web/lib/subject.ts`
  （`SUBJECT_OPTIONS` / `subjectSearchFor` / `sameSubjectSearch`），页面不自己拼字符串；
  数学是缺省、URL 不带参数，`subject=math` 视同默认不主动改写
- 选中学科后同页联动：标题「上传数学/英语卷子」、上传携带 `subject`、
  历史批次只列该学科（`GET /api/batches?subject=`）；不跳路由、不刷新页面
- 学科写进 URL 查询参数（`/?subject=english`），刷新/收藏仍落在同一学科；
  旧链接 `/math`、`/english` 重定向到对应查询参数
- 批次/答案页的学科标识来自批次自身的 `subject` 字段，不靠 URL 猜；
  英语批次不渲染「看动画」入口；返回列表时带上对应 `?subject=`
- 历史链接 `/batches/[id]` 保持可用，页面照常按批次学科渲染
- 错题库页 `/bank` 沿用同一口径：`?subject=` 缺省数学，数学不带参数也能进；
  学科用两个并排的 ghost 链接切换（不用 tab），切换后 URL 与列表一起更新

## 11. 当前落地状态

- **第一阶段·已落地**：`tokens`（颜色 / 字体 / 间距 / 圆角 / 阴影）+ `styles` 全部改成基于 token；
  新增 `h2`、`input`、`danger`、`tag`、`dot`、`bubbleUser`、`bubbleAssistant` 与 `statusTone`，旧导出名未变。
- **第二阶段·已落地**（三个页面零裸值，页面上只剩布局属性）：
  - `lib/ui.ts` 扩充：表单（`fieldset` / `fieldLabel` / `option` / `optionActive` / `radio` / `fileInput` /
    `hintBelow` / `hintBlock` / `notice` / `noticeBlock` / `errorText` / `errorBlock` / `disabled`）、
    列表（`cardLink` / `cardTitle` / `cardMeta` / `cardTime` / `listItem` / `listItemLast` / `listName` /
    `listMeta` / `itemTitle` / `itemBody`）、批次详情（`statusRow` / `actionRow` / `previewIframe` /
    `progressTitle` / `progressTrack` / `progressFill` / `dangerZone`）、答案页（`summary` 系列 / `answerBody` /
    `answerLine` / `figureBlock` / `explainLabel*` / `explainList` / `explainText` / `section` /
    `buttonSecondary` / `animFrame` / `avatar` / `avatarRow` / `chatHint` / `chatRow` / `bubbleParagraph*`）、
    骨架（`brand` / `backRow`）；四个可交互按钮统一 `boxSizing: border-box` + `whiteSpace: nowrap` + `flexShrink: 0`。
    新增 `statusBadge(status)` / `statusLabel(status)`：状态徽标的「文字 + 浅底 + 细边」只在 `ui.ts` 拼一次。
  - `app/home-screen.tsx`（`app/page.tsx` 只读 `?subject=` 转成 `initialSubject`）：改成
    「品牌小字 → 动作标题 → 说明」三层；卷子类型改纵向整行可点的单选项（选中只换描边与浅底）；
    原生文件框换成 44px 的 label 点击区，与「开始处理」同高；提示分错误（红）/ 信息（淡蓝）两档；
    历史批次卡片按「批次号 → 页数 / 错题数 → 时间」分三行，状态用徽标，时间缩成 `12/5 10:52`。
  - `app/batches/[id]/page.tsx`：状态徽标与统计单独一行；主操作（下载 PDF）占满一行、次操作自然换行，
    「查看答案与讲解」提到次操作首位；逐页进度加「已处理 X / N 页」+ 进度条 + 状态点与每页状态文字；
    失败原因红色提示；删除批次降到页尾危险区（描边按钮 + 后果说明），删除失败改页内红字，不再 `alert`。
  - `app/batches/[id]/answers/page.tsx`：题卡摘要拆成「题号信息 + 题干」两行，摘要与讲解之间加细线；
    讲解四个小节用统一的灰色小标签；「看动画」改成墨色描边次级主按钮并带「12–20 秒」预期；
    追问区加一句引导、placeholder 收到 10 个字以内、输入框与「发送」同为 44 高 / 8 圆角且发送按钮不折行。
  - **第二阶段实测**（Chromium headless）：文件选择区与主按钮 44 高；追问输入与发送 44 高、圆角均 8px；
    placeholder 在 360px 下完整显示。
- **第三阶段·已落地**（2026-12-05，本次收尾）：
  - **裸色值清零**：`packages/web/app/**` 下所有 `.tsx` / `.ts` 的十六进制、`rgb()`、具名色全部换成 `tokens`。
    `AnimPlayer.tsx` 的播放器配色统一到语义色（信息 `info*`、警告 `warning*`、主色 `primary`、中性色），
    旧蓝色系字面量全部删除；`print/page.tsx` 的 `styled-jsx` 改用 `${tokens.*}` 插值（纸张排版数值保留专用设置）；
    两个服务端 HTML 模板（下载的复刻卷悬浮「打印」按钮、弦图兜底页）同样改成 token 插值。
  - `app/layout.tsx` 的 `body` 字体族改用 `tokens.font.family.sans`；三个改造页里唯一的字面量
    （`RichText` 的加粗 `fontWeight: 600`）改用 `tokens.font.weight.semibold`。
  - **门禁**：`pnpm typecheck`、`pnpm test`、`pnpm build` 全部通过；§10.4 的裸色值扫描输出为空。
  - **浏览器复测**（Chromium headless，生产构建，420px / 360px）：
    - 追问输入框与「发送」按钮均 44 高、8 圆角，同高同圆角；placeholder「还有别的解法吗？」8 个字，
      360px 下文本宽 128px < 输入框可用宽 175px，完整显示；
    - 首页文件选择区与「开始处理」均 44 高；420px 下首页、批次详情页、答案页均无横向溢出；
    - 播放器取色与 token 一致（播放按钮 `info`、字幕条 `primary`、公式卡 `infoSoft`），旧色值
      （`#1673c4` / `#fbfdff` / `rgba(18,33,47,.94)`）在渲染结果里已不存在；
    - 打印页 `styled-jsx` 插值生效：正文 `#1a1a1a`、次文字 `#66665f`、红色标签 `#b3261e`、分界线 `#e8e8e4`。
- **第三阶段·交互层已落地**（2026-12-05）：
  - `layout.tsx` 用 token 生成 `:root` CSS 变量 + 全局态样式块：`.wm-interactive` 基类 +
    `.wm-primary/.wm-secondary/.wm-danger/.wm-input` 的 hover / active / focus-visible / disabled / `::placeholder`；
    组件颜色写在内联样式（token 真源），态用 `!important` 覆盖——**全站唯一允许 `!important` 的地方，只改颜色属性**。
  - `styles.page` 左右内边距改 `var(--wm-page-pad)`，≤480px 24 → 16。
  - `AnimPlayer` 画面区 `minWidth` 260 → 0、面板 `flex: 1 1 220px`，360px 展开不再横向溢出。
  - 首页选完文件即时校验「超过 5 张 / 非图片」；服务端 `POST /api/batches` 同样拦这三类。
- **排版收尾已落地**（2026-12-05）：
  - `AnimPlayer` 的字号 / 间距 / 圆角全部走 token，只剩舞台布局尺寸是像素（进度点、公式卡高度）；
  - `print/page.tsx` 的行高/字号/间距走 token（行高 `loose` 1.9），A4 左右边距保留像素属版面数值；
  - 上传与追问发送超过 10 秒会显示「（已等 N 秒）」（`lib/use-elapsed.ts`）。
- **播放器控制行 360px 收口**（2026-12-05）：控制行改分组 + 允许换行——播放/停止一组不压缩，
  「滑杆 + 时间」整组在窄屏换到第二行，时间 `minWidth` 78 → 64；360 / 420 实测都不再横向溢出（`AnimPlayer.tsx`）。
- **看原图**（2026-12-05）：批次页主操作区加「看原图」次按钮（`target="_blank"` 打开
  `/batches/[id]/original`），逐页进度每行再给一个直达 `#page-N` 锚点的小链接；原图页逐页列
  「第 N 页 · 原文件名」+ 图片，`<img>` 带 width/height 预留占位（大图加载完页面不往下跳），
  点图用浏览器原生缩放，不自研查看器。图片走 `GET /api/batches/:id/images/:name` 白名单接口。
- **疑似错题候选清单**（2026-12-06）：批次页把「未收录说明」升级为可勾选清单（规格见 §7.12），
  勾选后点「加入复刻卷」→ 复刻卷与 PDF 立刻更新；学科规则排除的题（听力/作文/语音）不进清单。
- **学科入口改选择式**（2026-12-06）：去掉 tab（手机上点 tab 会报错），换成与「卷子类型」同款的
  选项卡，落地规格见 §10.5；英语批次的答案页不渲染「看动画」入口（`batch.subject !== "english"` 才显示）。
- **英语复刻卷排版 + 下载实时渲染**（2026-12-07）：`GET /api/batches/:id/download` 不再直接读存盘的
  `worksheet.html`，改成按当前代码重渲染，排版规则一改老批次下载也拿到新样式；英语卷在复刻卷里挂
  `body.en`——Georgia 衬线栈、左对齐、阅读材料浅底独立块、按题型给答题行（选择 0 / 填空 1 / 改写 2 / 阅读简答 3）。
  批次页的「下载 HTML」入口与按钮样式不变，变的只是拿到的卷面。
- **错题库页 `/bank`**（2026-12-08）：`app/bank/page.tsx` 只读 `?subject=` 转成 `initialSubject`，
  界面在 `bank-screen.tsx`；学科切换用 ghost 链接、列表整行可点勾选、主按钮组卷后直接跳 `/batches/[id]`。
  规格见 §7.13。首页品牌行右侧挂 32 高的小号 ghost「错题库」，链接带当前学科。
- **批次页接入错题库**（2026-12-08）：主操作下加一行——「加入错题库」（`styles.ghost`，整批入库，
  结果写「新增 / 已在题库 / 恢复 / 题库共 N 道」）与「打开错题库」；错题清单标题下加「加入选中的 N 道」
  与「全选」，每条题号前挂 18×18 原生 checkbox（逐题入库）。组卷批次（`batch.kind === "bank-paper"`）
  隐藏「加入错题库」，改为整行 ghost「批改做完的卷子（上传照片自动回写题库）」，跳
  `/?subject=…&fromPaper=<批次 id>`；首页在该查询串下多一行 `styles.noticeBlock` 说明回写。
- **做对回写区**（2026-12-08）：组卷批次重新批改后按 `batch.passedBankIds` 渲染（规格见 §7.14），
  做对的题默认勾选，可一键软删移出题库；`06cf114` 前修过「0 错题批次不显示回写区」的问题。
- **讲解 A4 打印页**（2026-12-08）：答案页主按钮改文案「打印讲解（A4）」，链接带 `?print=1`；
  打印页 `answers/print` 服务端渲染、无交互，右上角悬浮「打印（A4）」按钮，自动打印时先藏按钮再等
  `load` 调 `window.print()`；版面口径见 §9。
- **批次摘要与按需轮询**（2026-12-11）：首页列表改用摘要接口，卡片仍三行，错题数改读 `wrongCount`；
  列表与批次详情页只在 `queued` / `processing` 时每 3 秒轮询，完成/失败停表，失败与待确认按 10 秒慢速重试，
  旧响应丢弃；详情页 404 终止。回写区按 ids 内容 key，父页轮询不再重复拉整个题库（§7.14）。
- **英语按错题号整理**（2026-12-18，commit `6669ce1`）：英语批次在卷子类型里新增第三项「按错题号整理」
  （`mode === "manual"`，规格见 §7.10 / §7.15）——隐藏卷子照片，只要求手写擦除 PDF（必填、可多页）+
  「错题号（每页一行）」多行文本框，提交 `mode=manual` + `pdfs` + `wrongNos`，只整理题干、不自动判对错；
  服务端 manual 分支校验后走 `createManualBatch` 入队。
- **仍待后续**（已知未落地，别当成已做）：
  - `AnimPlayer` 进度点之间的 `gap: 6` 与舞台 `minHeight` 仍是像素（属布局尺寸，暂不强制）。
  - 错题库页与回写区仍有少量布局字面量：勾选框 18×18、行内 `gap: 6` / `marginTop: 2–4`、
    题干 `lineHeight: 1.6`，以及首页「错题库」入口的小号按钮 `fontSize: "14px"`；
    这些应逐步收进 `styles`，页面层不再写死。

