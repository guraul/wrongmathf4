# ARCHITECTURE.md — 管线与判定

> 最后更新: 2026-12-18 | commit: `6669ce1`
> 覆盖路径: `packages/core/src/schema.ts`, `packages/core/src/ingest/**`, `packages/core/src/judge/**`, `packages/core/src/pipeline/**`, `packages/core/src/render/**`, `packages/core/src/vlm/**`, `packages/core/src/subject/**`, `packages/core/src/explain/**`, `packages/web/lib/worker.ts`, `packages/web/lib/bank-*.ts`

## 五段管线

```
上传 → ingest → read → judge → render → 下载 HTML
        │        │      │       │
        │        │      │       └─ 结构化 JSON → HTML，纯函数，可逐字节 diff
        │        │      └─ 三票判定，产出 verdict / confidence / evidence
        │        └─ DeepSeek Flash，放大后送图，前两轮并行（有分歧再补第三轮）
        └─ PDF→PNG、EXIF 旋转、放大 2–3 倍、红笔颜色掩膜
```

错题库组卷的批次跳过前三段（题目直接来自题库条目），从 render 开始走同一条管线，见下文「错题库闭环」。

### 学科是配置，不是分支（M12 #170）

提示词与判分规则按学科隔离，管线只认 `SubjectProfile`（`core/src/subject/types.ts`）：

- `transcribe`：转写的 system / 已批改 user / 未批改 user
- `solve` + `explain`：求解与讲解的角色设定
- `compareAnswers`：答案比对——数学带单位换算、量词剥离、小数精度；英语做大小写与标点归一。
  `runPage` 把它注入 `buildQuestions` → `decide`，判分不再直接引用数学函数
- `review`：未批改卷复核（`judgeAnswer`）与答案页追问的口吻
- `gradeBlock`：按块批改的 system / user（「原图 + 擦除 PDF」模板管线用；不配置的学科不走模板，数学没有）
- `animation` / `figures`：英语首版不做动画、不开几何图

`getSubjectProfile(id)` 是唯一入口，缺省数学；学科没接入时**显式抛错**，
不静默套用数学规则（英语题被数学规则判分比报错更糟）。数学配置只是「指路」，
文案仍留在 `vlm/prompt.ts`、`explain/prompt.ts`，避免同一段提示词出现两份。

英文学科（`subject/english.ts`）与数学的差异：
- 转写：英文原文逐字照抄、选项保留在题干、阅读短文并入每道小题的 stem、**不产几何图**；
- 判分：`judge/english.ts` 只做表面归一（大小写、首尾标点、空白、全角/弯引号），
  **不做同义改写与词干还原**（go / went、apple / apples 必须判错）；
- 能力开关：`animation: false`（不做讲解动画）、`figures: false`（画管线会丢掉几何图形，
  只留 image/table 兜底）；
- 作文/翻译：转写阶段标 `subjective`，判定为 unknown，理由用学科的
  `subjectiveReason`（「作文/翻译暂不支持自动批改，需人工判断」）。

补充三条英语实测口径（2026-12-06 真实批次 20261206005217-yf9m）：

- **横拍的对开会自动切页**：宽高比 ≥ 1.55 的照片按左右两页切开分别识别
  （`ingest/split.ts` 的 `looksLikeSpread` / `splitSpread`，`runPage` 外层先判比例再切，切完各自跑单页链路）。
  整张对开一次转写会把老师的红笔更正读成学生答案、漏标记，还会因内容过密触发输出截断；
  实测同一页切出来后三处红笔更正（take→are taking、drinks→drink、temperature）全部读到。
  竖拍照片一律不切（竖拍单页与叠放对开比例上分不开，误切会劈开题目）——
  竖拍的对开请横拍或一页一张。
- **转写前先去红笔**：英语已批改卷先把 `redMask` 判出的红笔像素刷白
  （`ingest/dered.ts` 的 `removeRedInk`，`runPage` 只在 graded + `usesRedRemovedTranscribe` 时启用），
  再送转写，
  物理上避免「老师红笔写的正确答案被当成学生答案」（提示词约束不稳定，实测同一页里
  take/drinks 能分开、tradition/temperature 分不开）。数学不能这么做——红叉就是判错依据。
  语音辨析题（`/pr/`、圈出含某发音的单词）答案是一组词，求解不可靠，判 unknown 让人工核对。
  另：`Part 3 Reading and writing` 是总标题，不能按 `writing` 关键字过滤（曾导致整页 15 题全排除）。
- **求解兜底 + 仲裁复核**：英语 `solverFallback: true`（红笔闸门设 `none`），
  老师标记漏读时由「独立求解 vs 学生作答」兜住；兜底判出的错题再用
  第二个模型（hy4-flash）复核学生答案，措辞不同不算错。

- **红圈对照求解判**：英语老师习惯用红圈/划线标错题（不是打叉）。英语 profile 设
  `annotatedPolicy: "promoteBySolver"`：红圈 + 学生作答与独立求解**不一致** → 错；
  一致 → 对（老师圈的是正确答案，如音标题圈正确单词）。
  只按「红圈=错」会把圈正确的题也判错（实测第 1 面 5 道音标题误报）。
- **红笔更正不算学生答案**：转写提示词明确「只抄学生黑笔/铅笔答案，老师的红笔更正写进 markNote」。
  不写死这条时，模型会把老师改好的答案当学生答案，该题就会被判 right（真实批次漏题原因之一）。
  **学生自己写在旁边/下方的深色整句订正也不算原始作答**：`studentAnswer` 只抄横线/括号里被红笔标记处的原始答案；
  判块提示词（`gradeBlock`）采用同一口径，判断对错以横线/括号里被红笔圈/叉标记的原始答案为准，不把深色订正句当学生答案。

### 英语 v1 的范围：只收「可重做题」（2026-12-05 样张 spike 结论）

真实英语卷是整卷（Part 1 听力 + 词汇语法 + 阅读 + 写作），直接套通用管线不可用：

| 题型 | 处理 | 理由 |
|---|---|---|
| 词汇/语法选择、词汇/语法填空、阅读选择/填表 | 收 | 有明确答案，能重做 |
| 听力（`section` 或题干含 Listen / 听力 / 听录音） | 排除 | 没有音频，重做不了；求解靠猜会大量误判 |
| 写作、翻译、改写句子 | 排除 | 主观题，需人工判断 |
| 语音辨析（音标/发音类，题干含 `/xx/`） | 排除 | 答案是一组词，求解不可靠，判 unknown 让人工核对 |
| 补全对话但选项印在上一页（本页只剩 `4. ____` + 学生填的字母） | 排除 | 题干里没有 a–f 选项文本，求解与仲裁都在盲猜（实测 d/e/f 被误判错题） |
| 题干只有「（图片）」 | 排除 | 没有题干，复刻卷上做不了 |

实现方式：
- `RawQuestion.section` 存大题标题原文（数学不填，缺省空串）
- `SubjectProfile.excludeReason` 判定是否可重做，返回排除理由；
  `runPage` 把被排除的题标成 `verdict: unknown` + `evidence.reason`（并记 `evidence.excludedBySubject`）。
  这类题**不进**批次的「疑似错题」候选清单——学科规则说做不了的题，让人勾选确认没有意义；
  清单只收老师标了 ✗ / 圈注、但系统复核没判错的题（见 API.md 的 `include` 接口）
- `SubjectProfile.solverFallback = true` + `solverFallbackGate: "none"`（英语）：graded 模式**也用**
  「求解 vs 学生作答」兜底判错，且不等红笔闸门——英语老师用红圈标错、转写常漏挂标记，只认标记会大量漏题；
  兜底判出的错题再过 `verifySolverWrong` 仲裁复核（见上文「求解兜底 + 仲裁复核」），误判由它兜住；
  ungraded 模式仍走双解 + 仲裁。数学保持 `solverFallbackGate: "redInk"`（红笔闸门，见下文 M9）
- 转写后丢弃完全重复的题（同题号 + 同题干 + 同学生答案）

样张实测（对开双页、57 条转写结果）：
- 排除 100% 听力/图片/写作题，判错从 20 道降到只剩老师真打叉的题
- 提示词要求 section 与题干分离、红笔逐题记录、学生答案必读

### 批次保存全部识别题目，供补录进错题库（#287）

worker 每页处理完把 `questions` 整组写入 `batch.allQuestions`（`{ page, name, questions }[]`，含判对与判错的题；
旧批次没有该字段）。批次页据此列出 `verdict !== "wrong"` 的题，勾选后通过 `POST /api/bank` 的
`extra: [{ page, index }]` 补进错题库（`lib/bank.ts` 的 `resolveExtraQuestions` 校验引用），不改本批 `wrong`
与复刻卷。旧批次缺 `allQuestions` 时接口返回 400 并提示重新跑批次。



不走判对错：家长直接给每页错题号（`2: II.1 II.5`）。数据流与口径：

- **上传与建批**（`api/batches/route.ts` 的 `handleManual` + `store.ts` 的 `createManualBatch`）：仅英语
  `mode=manual`；只收擦除 PDF（不收卷子照片）、最多 `UPLOAD_LIMITS.maxPdfs` 个、校验 `%PDF-` 魔数与大小；
  `parseWrongNumbers` 按「每页一行」解析 `pages[].wrongNos`（支持「第 3 页：」前缀、同页多行合并去重）；
  `countPdfPages`（`pdfinfo`，`ingest/pdf.ts`）读各 PDF 页数并拒绝超出总页数的题号页；PDF 存 `pdfs/`，
  按 PDF 顺序连续编号逐页 `rasterizePdfToPng` 成 PNG 存 `images/`，页面记录对应 `wrongNos`（未填为空）。
- **单页抽取**（`subject/english-manual.ts` 的 `extractManualPage`）：只对清洁页转写一次
  （`prepareBufferForModel` → `client.transcribe(..., "graded", profile, { redRemoved: true })`），
  不读学生答案、不求解、不复核；`normalizeWrongNo` 忽略大小写/空白/标点并把「任务N」转成 `tNz`，
  `matchManualQuestions` 先按规范化题号精确匹配（`II.1`↔`II1`、`II任务一1`↔`II任务一 1`），无命中再
  去掉任务前缀兜底（用户省略任务号）；一题只认领一次，多候选记 `ambiguous` 不猜，未命中记 `missing`
  并带本页 `available` 题号；`toManualQuestions` 产出 `verdict: "wrong"`、`teacherMark: "none"`、
  `studentAnswer: null`、`solverAnswer: null`、`confidence: 1`、`evidence: { mode: "manual", requestedNo }`。
- **批次执行**（`worker.ts`）：`mode=manual` 不创建仲裁模型、不注入 CodeBuddy 复核；逐页在主路径的
  `decideRoute` **之前**分流，跳过模板管线与 `runPage` 直接调 `extractManualPage`；未填错题号的页记 `done`
  跳过，未匹配/歧义题号写日志，一个都没匹配到则抛错使该页 `failed`；多页结果用 `renumberQuestions`
  按页序统一重排 `id=qN` / `sequence`（避免 `renderWorksheet` 按 sequence 排序时多页题序交错），
  全部进 `wrong` 后照常走 `renderBatch` 出题干卷；不生成讲解。`decideRoute` 本身仍只负责
  graded/ungraded 的「英语 + 该页有 `pdfPaths` → 模板管线，否则整页识别」。

### 英语「原图 + 擦除 PDF」模板管线（#255）

英语批次上传「每页原图 + 豆包爱学导出的擦除 PDF」时（批次记录 `pdfPaths`），worker 逐页走模板管线
（`packages/core/src/subject/english-template.ts` 的 `gradePageWithTemplate`），不再整页转写：

1. `pdftoppm -png -r 150` 把 PDF 页转成清洁页（`ingest/pdf.ts`）：豆包导出的 PDF 没有文字层（jsPDF 包图），
   直接按页渲染；没装 poppler 时抛清晰错误（依赖与降级见 OPERATIONS「外部命令依赖」）。
2. 清洁页**单轮**转写拿题干/题号：这页没有手写、没有红笔，题干和题号比原图整页转写准；
   提示词按「红笔已擦除」下发，防止模型凭空补勾叉。
3. 按题号回绕 + `section` 变化分大题（`groupQuestions`）：题号变小/重复即换大题；
   同一 `section` 里的「任务一/任务二」各自从 1 编号不算新大题；section 变了则一定切。
   转写提示词要求 `originalNo` 带大题/任务前缀并填 `section`；`ensureUniqueQuestionNos` 在撞号时兜底：
   撞号的裸号按 `section` 补前缀（如 `II-1`），仍重复则在后面追加后缀 `·2`、`·3`，正常题号原样保留。
4. 大题定位（`locateSections`）：让模型只看清洁页，给出每个大题的纵向范围（归一化 top/bottom）；
   边界再吸附到清洁页最近的文字行（`textBands`），消除模型粗定位的 ±20px 噪声。
   不再用「模型逐题 pageBox」——逐题坐标每次跑都在漂（同一页 II 组窗口实测能差 400px）。
5. 每个大题做局部对齐（`ingest/align.ts`）：`alignProfiles` 在缩放 1.2–1.7、有限偏移内做归一化相关搜索求纵向仿射；
   第一组全范围搜，之后以上一组结果为初值只搜 ±60px（`CONTINUITY_OFFSET`），避免被行距周期性带偏。
   `alignColumns` 求横向偏移；在原图上按**整组窗口**裁块（上下再留 160px，防止组尾的题被切掉）。
   红笔口径由 `keepsRed` 逐题定：填空/改写/带横线题去红（`removeRedInk` 的 loose 阈值）；
   判断/选择等答案可能直接写在括号或行首的题保留红笔——括号外字母是老师订正，括号上的红圈 = 老师判错；
   `chunkQuestions` 先按 `keepsRed` 切段，红笔策略不同的题不进同一块。
6. 逐块调 `VlmClient.gradeBlock`（≤6 题/块；提示词要求同时给 `studentAnswer` 和 `correctAnswer`）。
   简答/回答问题同样判语法：意思读得懂但时态、第三人称单数、单复数错了判错（如 She eat less salt. 判错）。
   T/F、选项字母与去标点空白后完全一致的答案由代码比对：代码判不同时把模型判对降级为错，判同或无法判断
   则保留模型判定（不把模型因红圈判的错翻回对）。判对的题放大 1.6 倍复核（复核读到答案且判错就改判）；
   判错的题也用同一张放大图再复核一次，只有复核判对且复核答案与 `correctAnswer` 规范化后一致才改判
   （拼写误读被复核读对也算，但仅接受复核 `studentAnswer` 与首判读数编辑距离 ≤2 的拼写更正，
   不把裁图里老师用深色笔写的订正句当学生答案），改判后采用复核给的参考答案；
   判断题块（题干含 `()`）两轮复核都跳过，避免反复改判。
   这两轮整块复核仍用主模型（`opts.client.gradeBlock`）；CodeBuddy 不参与整块多题复核
   （整块多题复核已弃用：会把学生答案补全成正确形式、反而翻错）。
   另有**可疑单题复核**：只在主模型有 `studentAnswer` 与 `correctAnswer`、规范化（小写、去标点、压空白）
   后两者不同，且满足其一——判对但答案串对不上（漏判），或判错但编辑距离 ≤ 1（疑误读）——时触发；
   判断题块（`isTfChunk`）跳过，每块最多复核前 3 题（超出打进度日志）。worker 在英语批次且
   `WM_RECHECK !== "off"` 时注入 CodeBuddy 复核桥（`vlm/codebuddy.ts` 的 `createCodebuddyVerifyOne`：
   调 `codebuddy` CLI + `ViewImage`，默认模型 `mimo-v2.6-pro`，`WM_CODEBUDDY_MODEL` / `WM_CODEBUDDY_BIN`
   可覆盖，超时 240s，按 `codebuddy.ts` 顶部注释量级单次约 40s、13k 输入 token），逐字母照抄学生答案并独立做题后比对；
   返回题号对不上当前题则放弃。单题复核有结论的题记入 `settled`，不再进后面两轮整块复核，
   避免主模型把改判翻回；复核结果更新 `studentAnswer` / `correctAnswer` 并写 reason。
   复核失败或抛错保持首判（不阻塞批次，日志记「单题复核失败：…保持首判」），整条链路可用
   `WM_RECHECK=off` 关闭；worker 日志记「单题复核：CodeBuddy（mimo-v2.6-pro，可疑题）」。
   产出 `Question`：
   `verdict` 按判定给 right/wrong，`studentAnswer` 照抄，`teacherMark: "none"`，`confidence` 有答案 0.8 /
   没读到答案 0.4 / 无判定 0，`evidence.mode = "template"`（带块号与对齐参数）；`templateSkipReason` 命中的
   听力/作文/语音/纯图片题标 unknown、不进错题——模板管线不复用整页的 `excludeReason`，改写句在这里可以判。
   另有缺选项的跨页对话填空（#279，`missingOptionsReason`）：同一大题的题干里一个选项标记（A. / b) / C、）都没有、
   题干带横线、学生答案又是单个 a–f 字母时（对话补全的选项框印在上一页，如 p3 页首 4/5/6），
   按块判完后标 `unknown`、不进错题，也不进单题/整块复核；判断题的 F 不算选项字母。

回退条件（只有 `TemplateFallbackError` 才回退；该页记一行日志后改走原来的 `runPage`，不整批失败）：
PDF 转图失败、清洁页转写/版面分析失败、纵向对齐相关度 < 0.5、横向相关度 < 0.3、块判定失败、照片是并排两页。
其它异常（解码崩溃等）照常上抛，由 worker 按页 catch 只把该页标 `failed`；只有所有页都失败才把批次标
`failed`，不静默降级，否则排查时看不出根因。
**没有「整页一块」降级路径**：15–27 题一次判会让模型把答案和大题配错（实测），宁可回退旧链路。
数学批次、没有 PDF 的英语批次完全走旧路径（按页路由是 `worker.ts` 的纯函数 `decideRoute`：
`subject === "english"` 且该页 `pdfPaths` 非空才走模板）。`mode=manual` 批次在 `decideRoute` **之前**单独分流，
不进入模板管线也不走整页 `runPage`（见上文「英语按错题号整理」）。
新增依赖：系统 `pdftoppm`（poppler）与可选的 CodeBuddy CLI（复核，需主机装并登录 CodeBuddy CLI），不引入 npm 包。

实测口径（2026-12-13，第 1–3 页真实卷 + 对应擦除 PDF，`deepseek-v4.1-flash`）：
局部对齐相关度 0.90–0.99；三页判出结果与人工错题表一致：

| 页 | 人工错题表 | 管线判出 |
|---|---|---|
| 页 1 | II.1、II.5 | II.1、II.5（II.10 复核改判对） |
| 页 2 | IV.1、IV.2、IV.6 | IV.1、IV.2、IV.6（另 I.3 待人工确认） |
| 页 3 | II任务一 1/2/4、II任务二 2、III任务二 3 | 完全一致 |

### 转写要投票，不能只信一次

同一张图、同一套提示词，两次转写会读出不同的红笔符号和题号——真机上三种结果都见过：

| 运行 | 错题集合 |
|---|---|
| 探针 | 一（2）、二.1（正确） |
| golden | 二.1、二（1）②、（1）、（2）（漏判 + 编造编号） |
| 单页复跑 | 一（4）被判错（老师实际打勾） |

所以转写的前两轮并行跑（各占一个模型并发名额，`judge/consensus.ts` 的 `transcribeWithConsensus`），
再按相似度对齐逐题投票（题号只是辅助信号）：两轮一致直接采用；不一致补第三轮，两票多数决；
**三轮各不同 → `none`**。选 `none` 是保守：判 unknown 只是让人多看一眼，误判成错会让学生多做一道题。

底稿（正文来源）选「旁证最多、独有最少」的那一轮，平局时取更短的那轮——**不按题数取**：
某轮把同一题抄成两条、或多编几道题时会当上底稿，真实结果反被当成补题追加
（2026-11-21 第 1 页曾膨胀到 17 题）。标记取底稿与所有对得上的轮次的多数决；
另一轮独有的题补进来时，单轮独有且「判错」的必须别轮也能找到同一题才收；
收尾再按「题面核心 + 题号兼容」把同一题的多个抄法归组，**一次看全再定夺**（不先到先得，
否则 ✗ 和 ✓ 谁在前谁赢）：组内只有一种标记就采纳它，两种标记同时出现按「没批」处理；
单成员的组沿用原票，只有真合并过的组才重建票，避免抹掉跨轮分歧、白跑第三轮。

**怎么把两轮的题对上**：按相似度做动态规划对齐，既不是按题号也不是按位置。
题干先归一化（全角转半角、去标点空白）再算二元组 Dice 相似度，与题号是否一致加权成
`0.85 × 题干相似度 + 0.15 × 题号一致`，超过 0.5 才算同一题。

三种情况都要能处理：编号写法在轮次间会变（`一（1）` 与 `1`）、某轮漏一道题、某轮把一行拆成两行。
按题号对齐会让整页翻倍（真机实测 4 题变 8 题）；按位置对齐一遇漏题就整体错位。

### 判定之前的三个加工步骤

转写拿到的原始数据不能直接进判定，先过三道工序（`runPage` 里顺序固定）：

| 步骤 | 模块 | 做什么 | 为什么 |
|---|---|---|---|
| 题干补全 + 图形继承 | `judge/stem.ts` | 题干只由标号组成（`（2）`）时，改用同大题最长的题干；题干提到「如图 / 图中 / 这个等腰梯形」这类指代而本题没图时，从**同小问组**（圈号前编号相同，`二.2(2)①` 与 `②`）往前找最近一道有图的题继承图形 | 卷面公共题干写在大题标题里，模型只抄小问标号；共用一张图的小问常把图只挂在前一问上，前一问判对不进复刻卷，错题就没图了。继承只认同小问组，`3.(6)`（无图）不会从 `3.(7)①` 拿到无关的截图 |
| 墨迹体检 | `judge/ink.ts` | 逐题量标记框里的红/暗像素占比，产出体检报告写进 evidence（`markEmptyBox` / `markNoBox` / `markNoRedInk`），**不改动判定** | 模型会把没批的题报成打了叉；但框和颜色也会骗人（黑笔批改整页 0% 红、框常落在空白处），所以只当「值得人工看一眼」的提示 |
| 三票判定 | `judge/verdict.ts` | 老师标记 / 独立求解 / 规则检查 | 见上一节 |

图形继承命中的题在 evidence 里记 `figuresInherited`，进度日志记「N 道题沿用了同大题的图形」。

体检结果只进 evidence，不参与判定；早年「按框把打了叉降级成没批」的规则已在 M9 废除，
理由见下文「红笔复核只记录，不翻案」。

### 没读到 ≠ 没有标记

模型没返回 `teacherMark` 字段时记 `unread`，投票时是弃权票，不占多数决的分母。
两轮都没读到时结果仍是 `none`（保守），而不是被两个 `unread` 凑成"多数"。
如果只看「有没有标记」，漏读会被当成老师没批，正好漏判掉要抓的错题。

### 超时与重试

单次模型调用默认 **600s**（`VlmClient.timeoutMs`）：长卷一页十几题、转写还要两三轮投票，
300s 会在信息量大的卷子上整页失败（2026-12-05 英语样张实测单轮 4–5 分钟）。
部署侧可用 `WM_VLM_TIMEOUT_MS` 覆盖（最小 60s），客户端对网络类失败还会重试一次。

### 模型调用的口径

提供方预设集中在 `vlm/providers.ts`，换提供方只改这张表。当前默认 **opencode go** 的 `deepseek-v4.1-flash`
（它的 modalities 含 jpeg/png/webp，图片链路可用），备用 DeepSeek 官方 `deepseek-flash`。

两次调用共用同一个客户端：第一次给图（`detail: "original"`，`low` 会把图压到 512×512 把小字磨掉），
第二次只给题干与图形参数。求解结果只兜输出形态、不改判定口径：`answer` 回数字/布尔时
（模型常不带引号给 `5`、`true`）转成字符串 / 判断题的 T/F，空答案逐条丢弃（当作没解出来，不让整页失败），
题号「1.」「1、」这类写法差异归一后再放一份，查表两种写法都命中（`vlm/parse.ts` 的 `SolverOutput`、
`vlm/client.ts` 的 `solve`）。客户端另开了通用文本对话出口 `chat(messages, opts)`（`ChatMessage` 已导出）——
讲解生成、动画脚本、表格抽回、答案页追问都走它，超时与 key 和转写同一套。
`chat` 默认**不带** `response_format: json_object`（追问要的是一段人话，强制 JSON 会让前端显示 `{"answer": …}` 原文）；
要结构化的调用方显式传 `{ json: true }`。对外失败一律抛出、不静默降级——判定宁可停，不可拿错结果继续。

「原图 + 擦除 PDF」模板管线另有两类结构化调用，都走同一客户端与限流器：`gradeBlock(裁块, 题目)`
（`detail: "original"`、关掉 `json_object`；`extractJsonArray` 容忍围栏与对象包数组，单条解析失败丢弃，
整包无可用结果才抛错让该页回退）与 `locateSections(清洁页, 大题数)`（归一化 top/bottom，数量对不上返回 null）。
回包结构在 `vlm/parse.ts` 的 `BlockGrade`：`studentAnswer` / `correctAnswer` 可空，`correct` 接受布尔或
`"true"` / `"false"` 字符串。

网络层对**连接类错误**（ECONNRESET / 超时等）与 HTTP 429 / 5xx 重试 3 次（间隔 2s / 4s），
4xx（鉴权、参数错）不重试——重试也不会变好；`AbortError`（超时主动中止）也不重试。

限流器（`util/limit.ts` 的 `createLimiter`）默认并发 **2**；任务以 429 / rate limit 类错误失败后，把
**新启动**的调用并发临时降到 1；冷却窗口（默认 10s）结束或窗口内连续成功 3 次后恢复默认并发。
已在跑的调用不中断，`VlmClient` 的重试次数与退避不变；转写投票、裁图复核、讲解、表格抽取都通过
`createLimiter` 接入这套逻辑（各自实例，共用同一套 429 降级规则）。

另有两个单题级复核出口（也是网络调用，失败按「保持原判 / 丢弃」兜底，不拖垮整页）：
`verifyCrop(裁图, 题干)` 复核裁出来的图是不是本题的图；`judgeAnswer(题干, 学生答案)` 只在未批改卷的仲裁用（见下文）。

### 图形的口径

**能由尺寸推导的图，模型只报尺寸、坐标自己算。** 让模型给坐标，梯形十次里有三次是歪的；
尺寸是它能读准的东西。唯一例外是 `polygon`（见下表）——自由多边形没有尺寸公式可依，
只能让模型报顶点，代价是形状可能有偏差，靠「只要比例对」的提示词约束。
换算固定为 1 单位（cm）= 26px，四周留白算进 `viewBox`（`composite` 是左右 52px、上 40px、下 34px），
否则内容会被裁掉（M4 第一次实现就栽在这）。`chord` 不走 26px 换算：按斜边整体缩放到 240px。

| 类型 | 参数 | 标注 |
|---|---|---|
| `composite` | layout 叠放/并排 + 矩形/三角形/梯形的尺寸 | 每个部件各自的底/宽、高、上底都标出来 |
| `division` | 被除数/除数/商/余 | 除数在左，商在横线上方，余数在下方 |
| `cards` | 数字卡 + 选中项 | 一排圆角卡片，选中项高亮 |
| `unitTable` | 两列数值对 | 表格，行数即数据行数 |
| `chord` | 两条直角边 `legA` / `legB` | 外正方形顶点 A/D/C/B，中间小正方形填阴影 |
| `polygon` | 顶点坐标、额外线段、填充区、文字标注、方格纸 | 顶点字母随点给出；`texts` 放边长/面积；`grid` 画方格底纹；`segments` 的 `hatch` 画靠墙斜线阴影 |
| `panels` | 1–3 个 polygon 参数（`items`）+ 是否画箭头（`arrow`） | 多图并排（扩建前 → 扩建后），每张图下标 `caption`（「图 1」），图间画「→」 |

`table`（给单元格内容）与 `image`（给裁图框）不走「只报尺寸」这条路，见下文「图表分级」。

叠放时部件之间留 48px 空隙专门放尺寸线；**梯形上底一定要标**，少一个数学生就算不出面积。

### 渲染的口径

复刻卷是给学生重做的，因此**不出现任何判定痕迹**：没有红笔、没有置信度、没有学生原答案，
重新编号 1..n（HTML 只印新号；PDF 数学卷仍把卷面原题号 `originalNo` 拼在新号后，英语卷不印），避免学生按旧印象找答案。

- 纯函数：不读盘、不取时间，同一输入两次渲染字节相同（`test/render.test.ts` 有断言）
- 题干来自模型转写，必须 `escapeHtml` 后再拼进文档
- 渲染前先过 `render/merge.ts` 的 `mergeSubQuestions`：带圈小问（`3.(7)①`②）在卷面上是一道题，
  合成一条再渲染，公共题干只印一次、图形只留一份；`（1）（2）` 并列小题不合并（它们是独立题目）。
  分组本身是同文件的 `groupSubQuestions()`（返回合并后的题 + 原始下标）：复刻卷只要合并后的题，
  答案页按原始下标逐小问取讲解与动画，两件事共用一套分组规则
- 图形由 `render/figures.ts` 按参数出 SVG（`table` 出 HTML 表格、`image` 出内联 `<img>`，见下节）；
  同文件导出 `FIGURE_CSS`，答案页注入同一套样式（否则表格没边框、挤成一列）。
  窄屏保护要写两个选择器：`.figure svg, svg.figure`——几何图直接渲染成自带 `figure` 类的 `<svg>`，
  不是 `.figure` 的后代，只写前者会让固定 `width` 在 360px 下撑破容器
- 填空线不输出下划线字符：题干里连续的 `_` / `＿` 换成带下边框的 `.blank` span，打印宽度稳定不断线
- **英语卷单独一套排版**，开关是 `RenderOptions.subject` / `WorksheetPdfOptions.subject`（缺省按数学），
  实现在 `render/english.ts`：
  - `prettifyEnglishText` 修英文标点粘连——句末标点后补空格（`Excellent!The` → `Excellent! The`）、
    标点前不留空格、逗号冒号后补空格；
  - `splitPassage` 把「任务说明 + 阅读材料 + 小问」拆成三块分别排版：整段 >160 字、小问落在末 160 字内
    且形如 `2.What ...` 才拆，拆不出来原样返回（短题、普通填空不受影响）；材料按 `Patient` / `Tips` 段落与 `·` 项目符换行；
  - `englishAnswerLines` 按题型给答题行：选择 0 行、填空 1 行、改写/提问 2 行、阅读简答 3 行；
    `trimTrailingBlank` 去掉改写题题干末尾的残留横线（下面已经画了答题线，再留一条是重复）。
- 学科要一路传到渲染：`worker` 出卷、`include` 重出、`pdf` 导出、`download` 实时渲染都传
  `getSubjectProfile(...).id`，漏传就退回数学版。HTML 侧 `<body class="en">` 用 Georgia 衬线栈、
  左对齐（`justify` 会把英文拉出大空隙）、阅读材料浅底 + 左边线、答题区等距横线；
  PDF 侧不印原卷题号、任务说明 9.5pt、材料块 9pt 小字缩进并画 2px 左边线。
  **长阅读材料显式分页**：`pdf/render.ts` 的 `flowText` 用 `heightOfString` 逐块量高、自己 `addPage()`，
  尾块按 `tailReserve`（材料后的小问 + 答题区高度）预留位置，不把超页文本交给 PDFKit 隐式分页——
  否则调用方的 `y` 会停在旧页，后续题干/答题线错位（2026-12-11 实测材料中途断句、末尾多空白页）。
  **数学卷答题横线几何常量保持 22 / 24 / 56 不动**，只有英语分支用 20 / 26 行距——改
  `packages/core/src/pdf/render.ts` 时别把数学分支一起带走。
- 打印样式：`break-inside: avoid` 保证一道题不被切成两页；`@page` 边距归零、版心交给 body 的 14mm padding
- 屏幕上有浮动「保存为 PDF」按钮（纸上不出现）：嵌在批次页 iframe 里（`?embed=1`）自动隐藏，
  `?print=1` 进页面直接调起 `window.print()`

### ingest 的具体口径

- **上传先过三道闸**（`ingest/upload.ts` 的 `UPLOAD_LIMITS`）：原图 1–5 张；可选擦除 PDF（仅英语），
  每页一个、与图片数量一致，合计 ≤10 个文件；单张图片 / 单个 PDF >0 且 ≤30 MiB、整批 ≤80 MiB、
  像素 ≤6000 万；有 `Content-Length` 且请求体 >81 MiB（整批 80 MiB + 1 MiB multipart 余量）
  在解析表单前直接 413。MIME 只做预筛，随后用 sharp 读真实元数据并解一次缩略图，只收
  JPEG / PNG / WebP（HEIF 取决于 libvips 构建），伪造 MIME / 损坏 / 超像素一律 400；PDF 只校验
  `%PDF-` 魔数与大小；每页一个、数量与图片一致，不解析 PDF 内部页数（模板管线固定渲染每个 PDF 的第 1 页）。
  `mode=manual` 例外：只收 PDF（不收原图），用 `countPdfPages` 读页数并逐页渲染（见「英语按错题号整理」）。
- **PDF 转页**（`ingest/pdf.ts` 的 `rasterizePdfToPng`）：`pdftoppm -png -r 150 -f N -l N -singlefile` 渲到临时目录
  再读回 Buffer，页号从 1 开始，成功失败都清临时目录；找不到 `pdftoppm`（poppler）抛清晰错误，由模板管线回退。
- **对齐用的墨迹投影**（`ingest/align.ts`，纯函数、不读盘）：`buildInkMask` 按「比 21px 局部均值暗 30」判墨迹
  （不用整页固定阈值，手机照片曝光不足时不会把半张纸算成暗像素）；`detectBlocks` 用空白段长度中位数 ×1.8 切大题；
  `alignProfiles` 在缩放 1.2–1.7 + 有限偏移内做归一化相关搜索，`alignColumns` 只搜横向偏移，`mapRow` 换算行坐标。
- **去红两档阈值**（`ingest/pixels.ts`）：整页转写用保守 `isRedInk`（R-G≥22、R-B≥12、R≥90）；裁块去红用
  `removeRedInk(..., { loose: true })` 的 `isRedInkLoose`（R-G≥15、R-B≥10、R≥70、R≥1.15G、R≥1.1B），把压在答案上的
  浅红更正也清掉。`ingest/io.ts` 另有 `loadImageBuffer` / `prepareBufferForModel`，内存里的清洁页不必再落盘，
  也能按同一放大口径送模型。
- **只放大不缩小**：默认 2.5×，长边上限 3000px。V1 反着来（压到 2000px 以内），小字就是那样糊掉的。
- **先摆正再算尺寸**：手机照片带 EXIF 旋转，`sharp().rotate()` 之后拿到的宽高才是真实朝向。
- **红笔阈值**：`r-g ≥ 22 && r-b ≥ 12 && r ≥ 90`。纸张偏黄会抬高 B，所以同时约束两个色差；`r ≥ 90` 挡掉阴影里的暗红。
- **掩膜只做颜色分类**，不做连通域。把标记映射到具体题目在 judge 段做（聚类与对账都在那里）。
- 已知噪声：画面外的红色物体（桌沿、笔）也会被判为红，**还没有**按卷面边界过滤（待办）。

每段的边界：

| 段 | 输入 | 输出 | 是否纯函数 |
|---|---|---|---|
| ingest | 上传的原始文件 | 归一化图片 + 红笔掩膜 | 否（读盘） |
| read | 图片 | `Question[]`（未判定） | 否（调模型） |
| judge | `Question[]` | `Question[]`（有 verdict） | 是 |
| render | `Batch` | HTML 字符串 | 是 |

## 三票判定

| 票 | 来源 | 说明 |
|---|---|---|
| 红笔 | 模型读符号 + 红笔掩膜体检 | 掩膜只做体检（框里有无墨迹），不翻案；符号形状由模型判 |
| 解题 | 第二次模型调用，**看不到学生答案** | 只给题干与图形参数 |
| 规则 | 确定性校验 | 单位换算、面积分割和 = 整体、竖式恒等式 |

收敛规则（固定，不转人工，代码在 `judge/verdict.ts`）：

```
老师 ✗                      → wrong（置信 1.0）
老师 √                      → right（规则票只记 suspicious，不推翻）
老师红圈/划线（annotated）：
  语义复核确认写错           → wrong（置信 0.8，evidence 记老师标出的原文）
  复核没发现错               → right（置信 0.75，老师只是圈重点/批注）
  复核看不清                 → unknown（不猜）
老师无标记 + 无求解答案      → unknown
老师无标记 + 规则校验失败    → wrong（置信 0.9）
老师无标记 + 求解与作答一致  → right（置信 0.85）
老师无标记 + 求解与作答不同  → wrong（置信 0.85）——仅当红笔机制可信时
主观题                      → unknown（只转写，不判定）
```

答案比对在 `judge/answer.ts`：全角转半角、上标降级（cm²→cm2）、单位别名
（平方厘米/㎠/cm²→cm2）、0.1% 相对容差。另有一层兜底，都是被实测假错题逼出来的：

- **尾部计数词剥离**：`40 个` → `40`（只剥「个/本/次…」这类无量纲计数词，不剥「元/角/秒」——
  量纲剥掉会把 `5元` 和 `5角` 判成相等）；
- **一题多空逐空比**：两边按「；」拆开逐空比（`18；2` vs `18 平方厘米；2 厘米`），空数不等直接判不同；
- **算式作答取末项**：学生把过程写在横线上（`163×2+90×3=…119.2`）时，整串永远对不上，
  只要一边像算式/答句，就取两边数字序列的最后一项比一次；
- **精度对齐**：一边整数、另一边带 2 位以上小数时按较粗精度比，差 < 0.1 判同
  （`14` vs `14.075` 是模型小数尾巴；`3.4` vs `3.45`、`3` vs `3.4` 仍判不同）。

### 漏批兜底要过「红笔可信」这道闸（M9）

「求解与作答不同 → 判错」这条兜底是为了接住「老师明明打了叉、模型没读出来」的情况。
但它对学生答案的转录噪声极敏感：2026-11-21 的黑笔批改卷上，它一页报了 14 道错题（实际 4 道）。

现在闸门是「红笔机制可信」，两个信号满足其一才启用：

1. `redVerifiedMarks > 0`——至少有一个标记框真的压着红笔簇；
2. 整页红簇数 ≥ 声称的标记数。真机实测：红笔批改的几何卷 7 簇 / 2 个标记（比例 3.5），
   黑笔批改的计算卷 0 簇 / 6 个标记。

两个信号按「或」合成，任一成立就启用，但前面还有一道前置条件：**声称的标记数 > 0**。
一个标记都没声称时直接关闸——否则「整页红簇数 ≥ 0」恒真，黑笔卷上一有零星红印，
兜底就会把整页判成错。

两个信号都得留在公式里，才不会两边翻车：
只留信号 1 会把红笔卷关掉（模型给的框常常偏），只留信号 2 会被红章、红色印刷元素误开。现象对照：

- 黑笔批改：红像素 0%，闸门关闭，只认老师标记；
- 红笔卷但框全偏：信号 2 兜住，兜底照常启用（几何卷的「顾村公园」就是这么判回来的）。

### 未批改卷模式（ungraded，M12 #151）

上传时选「未批改」（`BatchMode`，`schema.ts`；老批次缺省 `graded`，无数据迁移），
整页本来就没有红笔，上面那道闸永远不满足——所以这个模式改了四处：

1. **转写提示词追加一段**（`vlm/prompt.ts` 的 `TRANSCRIBE_USER_UNGRADED`）：
   明确「整页没有红笔，`teacherMark` 一律 `none`，不要编造勾叉」——否则模型会顺着「找错题」的预期幻觉出标记；
2. **漏批兜底的闸门恒开**（`judge/pipeline.ts`）：`mode === "ungraded"` 时 `canPromoteBySolver` 直接为 true，
   判定退化为「独立求解 vs 学生作答」单票对答案——这正是这个模式的全部意义；
3. **双解一致性**（`pipeline/run.ts`）：独立求解跑两遍，两次对不上的题**删掉求解答案**，落到 unknown。
   模型会稳定地算错同一道题（实测三次都给 86.6，正确答案 119.2），宁可漏一道，不冤枉孩子；
4. **判错后仲裁换模型**（`pipeline/run.ts` 的 `adjudicateWrong` → `client.judgeAnswer`）：
   判错的题再单独复核一遍学生答案，但**换一个模型**（默认 `hy4-flash`，`WM_ADJUDICATOR_MODEL` 可覆盖，
   见 `packages/web/lib/worker.ts`）——同一个模型会稳定错同一道题，自己复核自己等于自我确认。
   复核提示词**故意不给**主模型上一次的答案（给了就锚定，必须让它重算）；
   只有明确回 `correct: true` 才翻回 right（置信 0.7），复核失败保持原判。

进度日志记「未批改卷：N 道题的两次求解对不上，这批不判对错」「仲裁模型：…」「未批改卷：系统自行批改，判出 N 道错题」。

### 错题库闭环：组卷批次与批改回写（M12 #208–#221）

「入库 → 组卷 → 打印 → 再做 → 回写」是一个环，但**没有为它新起一条管线**：组卷产物就是一个普通批次，
后续所有出口（HTML、PDF、答案页）原样复用。

| 环节 | 入口 | 落盘 / 结构 |
|---|---|---|
| 入库 | 批次页「加入错题库」→ `POST /api/bank`（`lib/bank.ts`） | 按学科 + 归一化题干 + 答案去重；`status: active / removed`（软删），做对记 `passedAt` |
| 组卷 | 题库页勾选 → `POST /api/bank/papers`（`lib/bank-paper.ts`） | 生成 `kind: "bank-paper"` 的 `BatchRecord`，`pages: []`、`wrong` 即勾选的题 |
| 打印 | 批次页「下载 PDF」→ `/api/batches/:id/pdf` | 与上传批次同一条 `renderBatch` + PDF 管线，`kind` 只影响文案与按钮 |
| 再做 | 组卷批次页「批改做完的卷子」→ `/?fromPaper=<paperId>` | 上传表单带 `fromPaper`，新批次记 `fromPaper` |
| 回写 | `worker.ts` 跑完 → `lib/bank-writeback.ts` | 按题干相似度做全局一对一分配（组卷顺序仅 0.05 加成），做对的记 `passed` |

要点：

- **组卷批次复用同一条管线**：`buildBankPaper()` 只拼结构（纯函数，不写盘、不渲染），
  出卷就是 `renderBatch(record.wrong, { subject })`。所以组卷卷自动继承「不出现判定痕迹、重新编号、
  英语排版开关」这些口径，不需要组卷专用分支。题库条目转题时（`toPaperQuestion`）
  固定 `teacherMark: "wrong"`、`solverAnswer` 取题库答案、`evidence.bankItemId` 留源条目 id——
  回写就靠这个 id 认人。
- **回写按题干匹配，不按题号**：做过的卷子重新转写时，填空横线已被答案填上（`____` → 答案），
  标点与空格也必然变，归一化全等匹配会整批落空（#217 修的正是这个）。
  现在用**词元重叠度**：`tokens()` 取英文 `[a-z]{2,}` 与逐个汉字，`stemSimilarity` = 组卷题干词元
  在本次题干里的命中率。低于 `0.6` 的边不参与匹配；再把所有组卷题与本次转写题放进同一个
  最大权**全局一对一分配**（匈牙利算法），一道转写题最多认领一个 `bankItemId`，反之亦然。
  组卷顺序只给最多 `0.05` 的加成，用来在同阅读材料多个小问得分接近时偏向顺序一致的一对，
  不会越过相似度门槛。分配后若仍有空闲候选与所选答案相差 `< 0.15`（真歧义），或题干完全重复
  无法区分，则记 `missing`，**宁可漏记也不误记做对**。
- **做对只记 `passed`，不自动删库**：`markPassed` 只写 `passedAt`，条目仍是 `active`；
  批次记录 `passedBankIds` 驱动「这次做对 N 道」区（默认全选，点一下移出题库，走软删可复原）。
  批次页用 `lib/bank-ids.ts` 的 `bankIdsKey(ids)`（按内容拼 key，不看数组引用）当依赖，轮询重建
  `passedBankIds` 数组时不会重复拉整库。回写异常只写进批次日志，不把批次判失败——卷子已经批改完，
  题库是加分项。
- **`BatchRecord` 新增两个字段**（`store.ts`）：`kind?: "upload" | "bank-paper"`（缺省上传）、
  `fromPaper?: string`（这份卷子批改自哪个组卷批次）。老批次两个字段都没有，缺省即上传，无数据迁移。

### worker 队列与落盘（#219 / #226 / #230 / #231）

- **队列要区分「在跑」与「卡住」**（#219）：`QueueState` 多了 `processing: Set`，`pump` 取出批次时登记、
  `finally` 注销，`recoverStuck` 跳过它。否则批次正在跑（已移出 `pending`）时会被当成卡住，
  任何 `ensureRecovered()`（如打开题库页）都会把它重排，第一遍跑完立刻再跑一遍、VLM 调用翻倍。
  队列与「已恢复」标记都挂 `globalThis`——Next 会按路由各打一份模块，普通模块级变量各算各的。
- **进度节流落盘**（#230）：`lib/progress-save.ts` 默认 5s 窗口，`runPage` 的高频 `onProgress` 只改内存并
  `mark()`，窗口内多次进度合并成一次写；页开始 / 页结束 / 失败用 `saveNow()` 立即写。所有写盘串成一条
  链，旧快照不会后落盘覆盖新状态；`dispose()` 清定时器并等已发起的写入收尾，避免迟到的进度盖掉终态。
  关键写入（页结束 / 批次终态）用 `critical: true`，失败上抛让 `pump` 把批次标 `failed`，不会永远停在
  `processing`。
- **批次与题库写入串行化**（#226）：`lib/locks.ts` 的 `withLock` 按 key 串行化进程内读改写，Map 挂
  `globalThis`（同上，Next 多模块副本下模块级 Map 等于没锁）。批次锁 `batch:<root>:<id>`、题库锁
  `bank:<root>`；`updateBatch` 锁内重读 → 修改 → 原子写，`include`、动画写回、题库增删改、组卷累加
  与批改回写都走锁。worker 整批持有批次锁，期间进度直接用 `saveBatch`——再调 `updateBatch` 会重复拿
  同一把锁而死锁。
- **批次列表只传摘要**（#231）：`store.ts` 的 `listBatchSummaries` / `toBatchSummary` 只给首页要的
  `id / createdAt / status / subject / mode / kind / fromPaper / pages[]（name/status/wrong/questions/error）/
  wrongCount`；`wrong`、`explanations`、`animations`、`excluded`、`log`、`passedBankIds` 一律不进列表，
  完整数据走 `GET /api/batches/:id`（英语卷实测约 75KB → 约 1KB）。

### 红笔复核只记录，不翻案（M9）

`judge/ink.ts` 的 `inspectMarks` 只产出体检报告（`emptyBoxes` / `noBox` / `noRedInk`）并写进 evidence，
**不再改动判定**。原来的「框里没有红笔就降级」有两个致命前提，真机都不成立：

- 老师可能用黑笔批改（整页 0% 红）→ 真错题被全线降级；
- 模型给的 `markBox` 不可靠（同一张图两轮转写，4 个真 ✗ 里有一半的框落在空白处）→ 按框降级误杀真错题。

办法：判定以多轮投票为准，框和颜色只作为「值得人工看一眼」的提示。

### 一道题就是一个题（M10）

卷面上一道题有多个空（「面积 __ cm²，周长 __ cm」）时，模型容易把它拆成两条编号相同的题，
每条都抄一遍整段题干：渲染出来是两道重复的长题，而且同一个叉会被套到两条上，
把本来打勾的那个空也判成错（2026-12-02 期中卷第 9 题就是这样）。

两道防线：

1. 提示词要求「一道题只输出一条」，多个空的答案用「；」分隔；
2. 模型仍然拆开时，合并层兜底：同题号 + 题干共享足够长前缀 + 岔开的两段各自带填空线 → 合成一条，
   标记取最强（✗ > 圈注 > ✓ > 无）。判错以整题为准，不会把叉单独算到某个空上。

### 红色痕迹是线索，不是判决（M10）

老师除了 ✓ / ✗，还会用红圈圈住写错的那一步、划线、打问号。这类痕迹既可能指向错误，
也可能是圈重点或写批注，所以不能「见红就判错」：

- 转写时把这类痕迹记为 `annotated`，并要求模型**结合题目语义复核**被标出的那段内容
  ——输出 `annotationError`（true / false / null）和 `markNote`（如「余数 8 米」）；
- 多轮投票只对「老师标了问题」这一大类投票（✗ 与圈注同属一类），语义复核结论按多轮过半；
- 只有 `annotationError === true` 才判错。

真机样例（2026-12-02 期中卷）：`20÷1.2=16……8米`，余数应为 0.8 米，老师红圈圈住「8」。
最终答案 16 件是对的，但过程写错且老师标出 → 判错，理由写「老师用红色标记指出此处写错：余数8米」。

### 图表分级：能画的画，画不出来的裁原图（M10）

原来的图型只有四种（组合图形、除法竖式、数卡、单位换算表），提示词又禁止编造坐标，
遇到弦图、汇率表、价格对比表只能留空 `figures: []`——复刻卷上就只剩「如右图所示」的文字。

现在按「能不能参数化」分三档：

| 情况 | 用哪个图型 | 怎么出 |
|---|---|---|
| 长方形/三角形/梯形拼的简单几何 | `composite` | SVG 参数化绘制 |
| 纯文字单元格的简单表格（价格表、统计表、单位换算） | `table` | HTML 表格 |
| 弦图（四个全等三角形 + 中间小正方形） | `chord` | 只给两条直角边，外正方形边长 = 斜边、内正方形边长 = \|b−a\|，SVG 参数化 |
| 直线围成的平面几何（正方形里连对角线、梯形靠墙、带顶点字母） | `polygon` | 顶点坐标 + 线段 + 标注，SVG/PDF 矢量绘制 |
| 方格纸 / 要在图上画线的题 | `polygon` + `grid` | 先铺 cols×rows 网格，再画图形 |
| 多图并排（扩建前 → 扩建后、图 1 / 图 2） | `panels` | 1–3 个 polygon 参数并排、等比缩放，图间画箭头，图下标 caption |
| 线路图 / 流程图 / 多行站名串联 | `table` | 每行一条线，站名用「—」串成一个单元格 |
| 照片、花纹插图、统计图、手绘阴影图 | `image` + `box` | 渲染前用 sharp 从原图裁那一块，内联成 data URL |

`image` 的 `box` 与 `markBox` 同一坐标系（归一化 0–1，原点左上）；裁不出来时渲染「图略」占位，
不静默丢图——复刻卷少一张图，孩子就没法做题，必须肉眼可见。

表格题还有道兜底：同一张表不同轮次会一个 `table` 一个 `image`（模型判断抖动，提示词保证不了），
所以判定之后、裁图之前跑 `judge/tables.ts` 的 `upgradeTableFigures`——题干命中「下表 / 价格表 / 统计表」
这类措辞、图型却是 `image` 的，再调一次模型把它抽成结构化 `table`（每页最多 3 次）；模型调用走
统一限流器（默认并发 2，429 自动降级），裁图本身不占并发名额。抽取失败就保留原图，不让页面变差。
成功时进度日志记「第 X 题的表格已从截图重抽成结构化表格」。

**多边形的坐标约定**（M11 #130）：坐标单位与 `unit` 一致，y 轴向上（渲染时翻转）；
渲染前按「所有顶点 + 方格」求包围盒，等比缩放到 300×260 内，所以模型给多大尺度都不影响版面。
`fills` / `segments` 里的索引必须是 `points` 的合法下标，越界由 `checkFigure` 拦下。
模型偶尔给出不足 3 个顶点的 `polygon`：`vlm/parse.ts` 逐个校验图型、坏的那条丢掉，
不让一条坏图形把整页转写拖垮（2026-12-04 实测过一次整页失败）。
几个渲染细节（都被真机截图修过）：`closed: false` 时顶点可能「外围 + 内部点」混排，
只画 `segments`、不按顺序连线（否则画出乱线）；文字标注按图的范围**成比例**留白
（固定值会把 7 格高的小图压扁一半）；方格纸竖线只画到格子顶边（用被上方标注撑大的 `maxY`
会让竖线冒出格子）。

裁图留边距 + 按边外扩（`ingest/io.ts` 的 `cropToDataUrl`）：模型给的框往往贴着图走，外框线正好压在裁剪边上就会被切断
（2026-12-02 第 9 题丢了一条边）。先统一外扩 1% 页宽；再沿每条裁剪边看 2px 带内的**最长连续深色段**，
内侧、外侧都查（边框线可能整条落在裁剪线外 1–2px，第 10 题②的价格表左框就这么丢的），
连续段 ≥40px 才算被切断——线是连续的，邻题散落文字是短笔画，不会误触发。
只把被切断的那条边逐级翻倍外扩（1% → 2% → 4% → 8%，单边硬上限 12%），其它边不动，
避免为了补一条边把旁边题目的文字拉进来。返回 `{dataUrl, width, height, padding}`，
外扩比例写进进度日志；提示词也要求模型「宁大勿小」。

裁完还要**复核这张图是不是本题的**（`pipeline/images.ts` 的 `attachImageFigures` → `client.verifyCrop`）：
2026-12-04 实测模型给 `3.(7)` 的框，裁出来却是下一题的费用表——卷面上贴了张无关的图。
模型看一眼裁剪结果与题干，对不上就丢弃（渲染成「图略」），宁缺不错。
复核是网络调用，失败时**保留裁图**（默认 `keepOnVerifyError: true`）：转写已花两三分钟，
不能因一次复核超时把整页白做。

## 为什么图形不用模型坐标

模型给出的坐标不可复现：同一张图跑两次，path 不一样，渲染器就无法做字节级 diff。
所以画出来的图只输出**尺寸与分割方式**（`composite` / `division` / `cards` / `unitTable` / `chord`）
与**表格内容**（`table`），坐标由本地生成器按参数算出。
例外有两个：`polygon` / `panels` 由模型报**顶点**（自由多边形没有尺寸公式可依），但渲染前
按包围盒归一化缩放，同一份转写结果渲染仍然字节相同；`image` 的 `box` 只决定从原图裁哪一块，
不参与绘制，裁好后是固定的 data URL。
三份人工成品的图全部能用参数化这条路表达。

## 边界

- `packages/core` 不读盘、不联网：图片路径与模型客户端都由调用方注入
- `packages/web` 只做编排与持久化，不写判定规则
- 复刻卷里不出现任何判定痕迹（置信度、三票明细进批次记录，不进复刻卷）
