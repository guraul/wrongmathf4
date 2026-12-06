import { cropToDataUrl, loadImage, prepareForModel } from "../ingest/io.js";
import { removeRedInk } from "../ingest/dered.js";
import { redMask } from "../ingest/pixels.js";
import { clusterMask } from "../judge/cluster.js";
import { transcribeWithConsensus } from "../judge/consensus.js";
import { countRedVerifiedMarks, inspectMarks } from "../judge/ink.js";
import { buildQuestions } from "../judge/pipeline.js";
import { repairStems } from "../judge/stem.js";
import sharp from "sharp";

import { getSubjectProfile, type SubjectId, type SubjectProfile } from "../subject/index.js";
import { looksLikeSpread, splitSpread } from "../ingest/split.js";
import { attachImageFigures } from "./images.js";
import { upgradeTableFigures } from "../judge/tables.js";
import { renderWorksheet, type RenderOptions } from "../render/html.js";
import type { BatchMode, Question } from "../schema.js";
import type { VlmClient } from "../vlm/client.js";

/**
 * 未批改模式最后一道闸：判错的题再让模型单独审一遍学生答案。
 *
 * 模型会稳定地把某道题算错（三次求解都是同一个错数），双解一致性拦不住。
 * 这一步换个问法——「学生的答案对不对」——让它重新算一遍，常常就发现自己的错误。
 * 只有明确判定 `correct === true` 的题翻回 right；判不出来的保持原判。
 */
async function adjudicateWrong(
  questions: Question[],
  client: VlmClient,
  onProgress?: (message: string) => void,
  profile: SubjectProfile = getSubjectProfile("math"),
  /** 只复核这些题（缺省全部错题）；英语 graded 只复核求解兜底判出的那些 */
  only?: (question: Question) => boolean,
  /** 文案口径：未批改卷 / 已批改卷 */
  reason = "未批改卷：复核后确认学生答案正确，不列入错题",
): Promise<void> {
  for (const question of questions) {
    if (question.verdict !== "wrong") continue;
    if (only !== undefined && !only(question)) continue;
    if (question.studentAnswer === null || question.solverAnswer === null) continue;
    try {
      const correct = await client.judgeAnswer(question.stem, question.studentAnswer, profile);
      if (correct === true) {
        question.verdict = "right";
        question.confidence = 0.7;
        question.evidence = { ...question.evidence, reason };
        onProgress?.(`  ${question.originalNo}：复核判定学生答对，移出错题`);
      }
    } catch (error) {
      onProgress?.(
        `  ${question.originalNo}：复核失败（${error instanceof Error ? error.message.slice(0, 30) : "未知错误"}），按原判处理`,
      );
    }
  }
}

/**
 * 一页的完整链路：预处理 → 两轮投票转写 → 独立求解 → 三票判定。
 * Web 与 CLI 共用这一份，避免两边判断口径漂移。
 */

export interface RunPageOptions {
  /** 学科：math（默认）| english；决定提示词与判分规则 */
  subject?: SubjectId;
  /** 批次模式：graded = 老师已批改（默认）；ungraded = 学生做完未批改，系统自己判 */
  mode?: BatchMode;
  /** 仲裁（复核学生答案）用的模型客户端；不传就用主模型 */
  adjudicator?: VlmClient;
  /** 进度回调，用于写处理日志 */
  onProgress?: (message: string) => void;
}

async function runSinglePage(
  imagePath: string,
  client: VlmClient,
  opts: RunPageOptions = {},
): Promise<Question[]> {
  const mode: BatchMode = opts.mode ?? "graded";
  const profile = getSubjectProfile(opts.subject);
  const prepared = await prepareForModel(imagePath);
  let dataUrl = `data:image/png;base64,${prepared.buffer.toString("base64")}`;
  // 英语已批改卷：先把老师红笔刷白再转写，避免「红笔更正被读成学生答案」
  // （数学不能这么做：红叉就是判错依据，刷白了等于把证据抹掉）
  let redRemoved = false;
  if (mode === "graded" && profile.usesRedRemovedTranscribe === true) {
    const dered = await removeRedInk(prepared.buffer);
    dataUrl = `data:image/png;base64,${dered.buffer.toString("base64")}`;
    redRemoved = true;
  }

  const consensus = await transcribeWithConsensus(() => client.transcribe(dataUrl, mode, profile, { redRemoved }), {
    onRun: (index, page) => opts.onProgress?.(`第 ${index} 轮转写：${page.questions.length} 题`),
  });
  const repaired = repairStems(consensus.page);
  // 不开几何图的学科（英语）：转写就算返了图形参数也丢掉，只保留裁图/表格这类兜底形态
  if (!profile.figures) {
    const kept = new Set(["image", "table"]);
    for (const question of repaired.page.questions) {
      const before = question.figures.length;
      question.figures = question.figures.filter((figure) => kept.has(figure.type));
      if (question.figures.length !== before) {
        opts.onProgress?.(`  ${question.originalNo}：该学科不用几何图，已丢弃 ${before - question.figures.length} 个图形`);
      }
    }
  }
  if (repaired.inherited.length > 0) {
    opts.onProgress?.(`${repaired.inherited.length} 道题沿用了大题公共题干`);
  }
  if (repaired.figuresInherited.length > 0) {
    opts.onProgress?.(`${repaired.figuresInherited.length} 道题沿用了同大题的图形`);
  }
  opts.onProgress?.(`采用 ${consensus.runs} 轮投票结果，共 ${repaired.page.questions.length} 题`);

  // 完全重复的题（同题号 + 同题干 + 同学生答案）只留一条：英语卷实测会重复 3–5 次。
  // 记下保留下来的原始下标：votes 是按去重前的顺序给的，后面按这个下标取票。
  const beforeDedupe = repaired.page.questions.length;
  const keptIndices: number[] = [];
  const seen = new Set<string>();
  repaired.page.questions = repaired.page.questions.filter((question, index) => {
    const key = `${question.originalNo}\u0000${question.stem.trim()}\u0000${question.studentAnswer ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    keptIndices.push(index);
    return true;
  });
  if (repaired.page.questions.length !== beforeDedupe) {
    opts.onProgress?.(`去掉 ${beforeDedupe - repaired.page.questions.length} 道重复题`);
  }

  // 学科声明的「不可重做」题：不进判定、不求解，只在未收录说明里留理由
  const excludedReasons = new Map<number, string>();
  if (profile.excludeReason !== undefined) {
    for (const [index, question] of repaired.page.questions.entries()) {
      const reason = profile.excludeReason({
        section: question.section,
        stem: question.stem,
        subjective: question.subjective,
        studentAnswer: question.studentAnswer,
      });
      if (reason !== null) excludedReasons.set(index, reason);
    }
    if (excludedReasons.size > 0) {
      opts.onProgress?.(`${excludedReasons.size} 道题按${profile.label}规则不参与判定（听力/图片/主观题等）`);
    }
  }
  const solvable = repaired.page.questions.filter((_, index) => !excludedReasons.has(index));

  let solver = await client.solve(solvable, profile);

  /*
   * 未批改卷没有老师的红叉兜底，全部判错都压在模型自己解出来的答案上。
   * 模型算错一次就会把做对的题判成错题（2026-12-04 实测：三.2 学生 119.2 是对的，
   * 求解算成 86.6 → 假错题）。所以这里多解一遍，两次不一致的题一律不给答案，
   * 让判定落到 unknown——宁可漏一道，不冤枉孩子。
   */
  if (mode === "ungraded") {
    const second = await client.solve(solvable, profile);
    let dropped = 0;
    for (const [key, answer] of solver) {
      const other = second.get(key) ?? null;
      if (other === null || profile.compareAnswers(answer, other) !== "equal") {
        solver.delete(key);
        dropped += 1;
      }
    }
    if (dropped > 0) opts.onProgress?.(`未批改卷：${dropped} 道题的两次求解对不上，这批不判对错`);
  }

  // 批改符号的墨迹体检：只记录不判定（框和颜色都不能作为否定证据，见 ink.ts 顶部说明）
  const img = await loadImage(imagePath);
  const { mask } = redMask(img);
  const clusters = clusterMask(mask, img.width, img.height);
  const foundClusters = clusters.length;

  const inspected = inspectMarks(repaired.page, img, mask);
  const redVerifiedMarks = countRedVerifiedMarks(repaired.page, clusters, img.width, img.height);
  if (redVerifiedMarks === 0 && foundClusters > 0) {
    opts.onProgress?.(
      `找到 ${foundClusters} 处红笔，但没有一处压在批改符号上——按"非红笔批改"处理，不启用漏批兜底`,
    );
  }
  if (inspected.report.emptyBoxes.length > 0) {
    opts.onProgress?.(
      `${inspected.report.emptyBoxes.length} 处标记的框里没检到墨迹，已记录（不影响判定）`,
    );
  }

  const { questions: judged } = buildQuestions({
    page: inspected.page,
    solver,
    foundClusters,
    redVerifiedMarks,
    mode,
    compare: profile.compareAnswers,
    subjectiveReason: profile.subjectiveReason,
    solverFallback: profile.solverFallback,
    solverFallbackGate: profile.solverFallbackGate,
    annotatedPolicy: profile.annotatedPolicy,
  });

  for (const [index, reason] of excludedReasons) {
    const question = judged[index];
    if (question === undefined) continue;
    question.verdict = "unknown";
    question.confidence = 0;
    question.evidence = { ...question.evidence, reason, excludedBySubject: true };
    question.solverAnswer = null;
  }

  if (mode === "graded" && profile.verifySolverWrong === true) {
    // 只复核「老师没标记、靠求解不一致判错」的题：标记判出的错是硬证据，不必再问
    const promoted = (question: Question) => question.teacherMark === "none";
    if (judged.some((q) => q.verdict === "wrong" && promoted(q))) {
      await adjudicateWrong(
        judged,
        opts.adjudicator ?? client,
        opts.onProgress,
        profile,
        promoted,
        "复核后确认学生答案正确：求解与作答不一致是措辞差异，不列入错题",
      );
    }
  }

  if (mode === "ungraded") {
    await adjudicateWrong(judged, opts.adjudicator ?? client, opts.onProgress, profile);
    const wrong = judged.filter((q) => q.verdict === "wrong").length;
    opts.onProgress?.(`未批改卷：系统自行批改，判出 ${wrong} 道错题`);
  }

  // 题干说"下表"却退化成截图的，先抽回成结构化表格；失败保留原图，不影响渲染
  const withTables = await upgradeTableFigures(
    client,
    judged,
    async (box) => {
      const crop = await cropToDataUrl(img, box);
      return crop === null ? null : crop.dataUrl;
    },
    { onProgress: opts.onProgress },
  );

  // 画不出来的图（image 图型）在这里裁成 data URL，并让模型复核是不是本题的图
  const questions: Question[] = await attachImageFigures(
    withTables,
    async (box) => {
      const cut = await cropToDataUrl(img, box);
      return cut === null ? null : cut;
    },
    async (dataUrl, stem) => client.verifyCrop(dataUrl, stem),
    { onProgress: opts.onProgress },
  );

  // 把投票与补题的来龙去脉记进 evidence，排查「为什么这题被判 none」时有据可查
  return questions.map((q, index) => {
    const verdict = consensus.votes[keptIndices[index] ?? index];
    const evidence: Record<string, unknown> = { ...q.evidence };
    if (verdict !== undefined && verdict.votes.includes("unread")) evidence.markUnread = true;
    if (repaired.inherited.includes(q.originalNo)) evidence.stemInherited = true;
    if (repaired.figuresInherited.includes(q.originalNo)) evidence.figuresInherited = true;
    if (inspected.report.emptyBoxes.includes(q.originalNo)) evidence.markEmptyBox = true;
    if (inspected.report.noBox.includes(q.originalNo)) evidence.markNoBox = true;
    if (inspected.report.noRedInk.includes(q.originalNo)) evidence.markNoRedInk = true;
    return { ...q, evidence };
  });
}

/**
 * 一页（或一张对开照片）的完整链路。
 *
 * 一张照片里并排拍了两页时先切成左右两页分别跑：整张一次转写会把老师的红笔更正
 * 读成学生答案、漏标记，还会因内容太密触发输出截断（2026-12-06 真实英语批次实测）。
 */
export async function runPage(
  imagePath: string,
  client: VlmClient,
  opts: RunPageOptions = {},
): Promise<Question[]> {
  const meta = await sharp(imagePath).metadata();
  const spread = looksLikeSpread(meta.width ?? 0, meta.height ?? 0);
  if (!spread) return runSinglePage(imagePath, client, opts);

  opts.onProgress?.("照片是并排两页，切成单页分别识别");
  const split = await splitSpread(imagePath);
  try {
    const questions: Question[] = [];
    for (const [index, half] of split.paths.entries()) {
      opts.onProgress?.(`  第 ${index + 1}/2 页`);
      const part = await runSinglePage(half, client, opts);
      questions.push(...part);
    }
    // 切页后每半页各自从 q1 排起：按合并顺序重排 id 与 sequence，题干不动
    return questions.map((question, index) => ({ ...question, id: `q${index + 1}`, sequence: index + 1 }));
  } finally {
    await split.cleanup();
  }
}

export function renderBatch(questions: Question[], opts: RenderOptions = {}): string {
  return renderWorksheet(questions, opts);
}
