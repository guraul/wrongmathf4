import { join } from "node:path";
import { readFile } from "node:fs/promises";

import { VlmClient, generateExplanations, getSubjectProfile } from "@wrongmath/core";
import { TemplateFallbackError, gradePageWithTemplate } from "@wrongmath/core/template";
import { createCodebuddyVerifyOne } from "@wrongmath/core/codebuddy";
import { extractManualPage, renumberQuestions } from "@wrongmath/core/manual";
import { renderBatch, runPage } from "@wrongmath/core/pipeline";
import { resolveProvider } from "@wrongmath/core";

import { existsSync } from "node:fs";

import {
  batchDir,
  getBatch,
  loadEnvFromCandidates,
  listBatches,
  saveBatch,
  updateBatch,
  withBatchLock,
  writeWorksheet,
  type BatchRecord,
} from "./store";
import { loadBank, markPassed, saveBank, withBankLock } from "./bank";
import { createProgressSaver, type ProgressSaver } from "./progress-save";

/**
 * 一页走哪条识别路径（纯函数，便于单测）。
 *
 * 只有「英语批次 + 这一页配了擦除 PDF」才走模板管线（#255）；
 * 数学、没有 PDF 的英语批次保持原来的整页转写，行为不变。
 * 模板管线自身失败（PDF 转图失败 / 对齐不可信）时由调用方回退 `runPage`。
 */
export type PageRoute = "template" | "page";

export interface RouteInput {
  /** 批次学科：缺省 math（老批次没有这个字段） */
  subject?: string;
  /** 这一页配的擦除 PDF 文件名；没有就是 undefined */
  pdfPath?: string;
}

export function decideRoute(input: RouteInput): PageRoute {
  if ((input.subject ?? "math") !== "english") return "page";
  const pdfPath = input.pdfPath?.trim() ?? "";
  return pdfPath === "" ? "page" : "template";
}

/**
 * 进程内串行队列。
 *
 * 一页要 5–9 分钟，并发只会互相拖慢；模型额度也顶不住。
 * 队列放在模块作用域，Next 的 dev 热重载会重建模块，所以用 globalThis 兜一层。
 */

interface QueueState {
  pending: string[];
  running: boolean;
  /** 正在跑的批次：从 pending 取出后到跑完之前都算「在跑」，恢复扫描不能碰 */
  processing: Set<string>;
}

const globalForQueue = globalThis as unknown as { __wrongmathQueue?: QueueState };
const state: QueueState = (globalForQueue.__wrongmathQueue ??= {
  pending: [],
  running: false,
  processing: new Set<string>(),
});

export function enqueue(batchId: string): void {
  state.pending.push(batchId);
  // pump 自己兜底；这里再挂一次 catch，避免任何漏网异常变成未处理拒绝把进程带走
  void pump().catch((error: unknown) => {
    console.error("[worker] 队列异常", error);
    state.running = false;
  });
}

/**
 * 服务启动时接回被中断的批次。
 *
 * 队列只在内存里：部署 / 崩溃 / 手机重启会把正在跑的批次打断，
 * 状态永远停在 `processing`（页面显示处理中，实际没人跑，也删不掉）。
 * 这里扫一遍，把这类批次计数清零后重新入队——原图还在磁盘上，重跑即可。
 */
export async function recoverStuck(): Promise<void> {
  let batches: BatchRecord[];
  try {
    batches = await listBatches();
  } catch (error) {
    console.error("[worker] 扫描待恢复批次失败", error);
    return;
  }

  for (const listed of batches) {
    if (listed.status !== "queued" && listed.status !== "processing") continue;
    if (state.pending.includes(listed.id)) continue;
    // 正在跑的批次不在 pending 里，但绝不能当「卡住」重排——否则会整批跑两遍
    if (state.processing.has(listed.id)) continue;

    let requeued = false;
    await updateBatch(listed.id, (record) => {
      // 等锁期间状态可能已经变了，锁内再确认一次
      if (record.status !== "queued" && record.status !== "processing") return;
      if (state.pending.includes(record.id) || state.processing.has(record.id)) return;

      for (const page of record.pages) {
        page.status = "queued";
        page.wrong = 0;
        page.questions = 0;
        delete page.error;
      }
      record.status = "queued";
      record.wrong = [];
      delete record.explanations;
      delete record.animations;
      delete record.error;
      push(record, "服务重启过，这个批次被中断，已自动重新排队");
      requeued = true;
    });
    if (requeued) enqueue(listed.id);
  }
}

/**
 * 懒执行版「接回被中断的批次」。
 *
 * Next 14 的 standalone 服务不会触发 instrumentation.ts 钩子（server.js 没接），
 * 所以改成首个请求进来时做一次。
 *
 * 必须挂 globalThis：Next 会按路由各打一份 worker 模块，普通模块级变量在每份里都是独立的，
 * 结果是两个路由首次请求各跑一遍 recoverStuck——第二遍会把第一遍刚排进去、已经被 pump 拿走的
 * 批次当成"卡住"，清零重排，整批白跑两遍。state 用 globalThis 也是同一个原因。
 */
const globalForRecover = globalThis as unknown as { __wrongmathRecovered?: Promise<void> };

export function ensureRecovered(): Promise<void> {
  if (globalForRecover.__wrongmathRecovered === undefined) {
    globalForRecover.__wrongmathRecovered = recoverStuck().catch((error: unknown) => {
      // 失败不缓存：盘抖一下不该让这个进程内再也不重试
      globalForRecover.__wrongmathRecovered = undefined;
      console.error("[worker] 接回被中断的批次失败", error);
    });
  }
  return globalForRecover.__wrongmathRecovered;
}

async function pump(): Promise<void> {
  if (state.running) return;
  state.running = true;

  try {
    while (state.pending.length > 0) {
      const id = state.pending.shift();
      if (id === undefined) break;
      state.processing.add(id);
      await processBatch(id)
        .catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        try {
          await updateBatch(id, (record) => {
            record.status = "failed";
            record.error = message;
            record.log.push(`批次失败：${message}`);
          });
        } catch (nested) {
          // 连失败都记不下来（磁盘满之类），只能打日志，绝不能再抛
          console.error(`[worker] 批次 ${id} 记录失败状态时又出错`, nested, message);
        }
      })
        .finally(() => {
          state.processing.delete(id);
        });
    }
  } finally {
    state.running = false;
  }
}

function push(record: BatchRecord, message: string): void {
  record.log.push(`${new Date().toLocaleTimeString("zh-CN", { hour12: false })} ${message}`);
}

/**
 * 建一个模型客户端。部署形态不同 cwd 也会不同，所以按候选路径挨个加载 .env。
 * 批次处理与"按题生成动画"共用这一份，避免两边超时/额度设置漂移。
 */
/** 单次模型调用超时：缺省 600s，允许 60s–1h 之间的覆盖值（再大等于没有超时保护） */
function readTimeoutMs(): number {
  const raw = process.env.WM_VLM_TIMEOUT_MS?.trim();
  const parsed = raw === undefined || raw === "" ? Number.NaN : Number(raw);
  const MIN = 60_000;
  const MAX = 3_600_000;
  return Number.isFinite(parsed) && parsed >= MIN && parsed <= MAX ? parsed : 600_000;
}

export function createClient(
  options: { timeoutMs?: number; maxTokens?: number } = {},
): { client: VlmClient; label: string } | { error: string } {
  loadEnvFromCandidates();

  const resolved = resolveProvider();
  if (!resolved.ok) return { error: resolved.reason };

  const client = new VlmClient({
    apiKey: resolved.value.apiKey,
    provider: resolved.value.preset.id,
    maxTokens: options.maxTokens ?? 32_000,
    // 长卷（一页十几题、两轮投票）实测单轮 4–5 分钟，300s 会整页失败；可用 WM_VLM_TIMEOUT_MS 覆盖
    timeoutMs: options.timeoutMs ?? readTimeoutMs(),
  });

  return { client, label: `${resolved.value.preset.label}（${resolved.value.preset.model}）` };
}

/**
 * 仲裁模型：未批改模式里复核学生答案用**另一个模型**。
 *
 * 同一个模型自己算错了，再问一遍多半还是那个错数（2026-12-04 实测：
 * deepseek-v4.1-flash 三次都给出 86.6，正确值 119.2）。换个模型交叉验证才有效。
 * 默认 `hy4-flash`（opencode go 上还有这个模型），可用 WM_ADJUDICATOR_MODEL 覆盖；
 * 当前提供方没有这个模型时退回主模型（不报错，只是少一层交叉验证）。
 */
export function createAdjudicator(): { client: VlmClient; label: string } | null {
  loadEnvFromCandidates();
  const resolved = resolveProvider();
  if (!resolved.ok) return null;
  const preset = resolved.value.preset;
  const model = process.env.WM_ADJUDICATOR_MODEL?.trim() || (preset.id === "opencode-go" ? "hy4-flash" : "");
  if (model === "" || model === preset.model) return null;

  return {
    client: new VlmClient({
      apiKey: resolved.value.apiKey,
      provider: preset.id,
      model,
      maxTokens: 8_000,
      timeoutMs: 180_000,
    }),
    label: model,
  };
}

async function processBatch(id: string): Promise<void> {
  // 整批跑完之前占住该批次的写锁：include / 动画等短写必须等它结束，
  // 否则 worker 手里的旧快照会在最后一次 saveBatch 时把它们的写入覆盖掉。
  // 这些入口本来就会先看到 processing 状态并返回 409，正常路径不会真的排队等。
  await withBatchLock(id, () => processBatchLocked(id));
}

async function processBatchLocked(id: string): Promise<void> {
  const record = await getBatch(id);
  if (record === null) return;

  // 进度落盘与批次锁同寿：整批期间锁只由本进程持有，直接 saveBatch 即可，
  // 不能再走 updateBatch——那会重复获取同一把锁，直接死锁。
  const progress = createProgressSaver({ save: () => saveBatch(record) });

  try {
    await runBatchBody(record, id, progress);
  } finally {
    // 成功或异常都要清掉定时器并等已发起的写入收尾，避免迟到的进度覆盖最终状态
    await progress.dispose();
  }
}

/** 真正的批次处理体；拆出来是为了让锁内的 try/finally 只负责进度落盘的收尾。 */
async function runBatchBody(
  record: BatchRecord,
  id: string,
  progress: ProgressSaver,
): Promise<void> {
  const built = createClient();
  if ("error" in built) {
    record.status = "failed";
    record.error = built.error;
    push(record, built.error);
    // 批次终态：写不进去必须把异常传回 pump，否则磁盘会永远停在 processing
    await progress.saveNow({ critical: true });
    return;
  }

  const { client, label } = built;

  record.status = "processing";
  push(record, `使用 ${label}`);
  await progress.saveNow();

  // 未批改模式：仲裁换一个模型，别让主模型自己确认自己算错的数
  const subject = record.subject ?? "math";
  const subjectProfile = getSubjectProfile(subject);
  push(record, `学科：${subjectProfile.label}`);

  // 未批改模式要仲裁；英语 graded 也要（求解兜底判出的错题需要复核，
  // 自由作答「措辞不同」不等于答错）
  const needsAdjudicator =
    record.mode !== "manual" && (record.mode === "ungraded" || subjectProfile.verifySolverWrong === true);
  const adjudicator = needsAdjudicator ? createAdjudicator() : null;
  if (adjudicator !== null) push(record, `仲裁模型：${adjudicator.label}`);

  // 可疑单题复核走 CodeBuddy mimo-v2.6-pro：只在「主模型判对但答案串对不上」或
  // 「判错但只差一两个字母」时触发单题逐字复核；首判仍用主模型，失败保持首判。WM_RECHECK=off 可关。
  const verifyOne =
    record.mode !== "manual" && subjectProfile.id === "english" && process.env.WM_RECHECK !== "off"
      ? createCodebuddyVerifyOne()
      : undefined;
  if (verifyOne !== undefined) push(record, "单题复核：CodeBuddy（mimo-v2.6-pro，可疑题）");

  const allWrong: BatchRecord["wrong"] = [];
  const allExcluded: BatchRecord["excluded"] = [];
  /** 本批次所有判定过的题（含做对的），题库回写要按题干匹配 */
  const allJudged: import("@wrongmath/core").Question[] = [];
  record.allQuestions = [];

  for (const [index, page] of record.pages.entries()) {
    page.status = "processing";
    push(record, `第 ${index + 1}/${record.pages.length} 页开始处理：${page.name}`);
    await progress.saveNow();

    try {
      const photoPath = join(batchDir(id), "images", page.file);
      const pdfName = record.pdfPaths?.[index];
      const runOptions = {
        subject,
        // manual 在下面单独分支处理，走到这里的只可能是 graded / ungraded
        mode: record.mode === "manual" ? ("graded" as const) : (record.mode ?? ("graded" as const)),
        adjudicator: adjudicator?.client,
        // onProgress 是同步回调：先改内存日志，再让节流器按窗口落盘
        onProgress: (message: string) => {
          push(record, `  页 ${index + 1}：${message}`);
          progress.mark();
        },
      } as const;

      if (record.mode === "manual") {
        const numbers = page.wrongNos ?? [];
        if (numbers.length === 0) {
          page.status = "done";
          page.questions = 0;
          page.wrong = 0;
          record.allQuestions.push({ page: index + 1, name: page.name, questions: [] });
          push(record, `  页 ${index + 1}：没有填写错题号，跳过`);
          await progress.saveNow({ critical: true });
          continue;
        }
        const image = await readFile(photoPath);
        const result = await extractManualPage({ image, numbers, client, profile: subjectProfile });
        if (result.missing.length > 0) {
          const available = result.available.length > 0 ? result.available.join("、") : "（无）";
          push(
            record,
            `  页 ${index + 1}：未匹配到错题号 ${result.missing.join("、")}（本页可用题号：${available}）`,
          );
        }
        if (result.ambiguous.length > 0) {
          push(
            record,
            `  页 ${index + 1}：错题号有歧义 ${result.ambiguous
              .map((item) => `${item.query}→${item.candidates.join("/")}`)
              .join("；")}`,
          );
        }
        if (result.questions.length === 0) {
          throw new Error(`没有匹配到任何错题号：${numbers.join("、")}`);
        }
        page.status = "done";
        page.questions = result.questions.length;
        // 每页的 Question 各自从 sequence=1 排起，这里按页序统一重排，
        // 否则 renderWorksheet 按 sequence 排序会让多页题目交错（#283 审核发现）
        const numbered = renumberQuestions(result.questions, allWrong.length + 1);
        record.allQuestions.push({ page: index + 1, name: page.name, questions: numbered });
        allJudged.push(...numbered);
        page.wrong += numbered.length;
        allWrong.push(...numbered);
        push(record, `  页 ${index + 1} 完成：按错题号整理 ${result.questions.length} 道`);
        await progress.saveNow({ critical: true });
        continue;
      }

      let questions: import("@wrongmath/core").Question[];
      // pdfName !== undefined 只是给 TS 收窄类型；decideRoute 已经保证 template 才有 pdfPath
      if (decideRoute({ subject, pdfPath: pdfName }) === "template" && pdfName !== undefined) {
        try {
          // 原图 + 擦除 PDF：清洁页转写题干、按大题对齐回原图裁块判定
          questions = await gradePageWithTemplate({
            photoPath,
            pdfPath: join(batchDir(id), "pdfs", pdfName),
            pageIndex: 1,
            client,
            mode: record.mode ?? "graded",
            profile: subjectProfile,
            ...(verifyOne === undefined ? {} : { verifyOne }),
            onProgress: runOptions.onProgress,
          });
          push(record, `  页 ${index + 1}：PDF 模板管线完成（${questions.length} 题）`);
        } catch (error) {
          // 只有模板管线自己声明「这页不可信」才回退；其它异常（解码崩溃等）照常抛出，
          // 否则整批会静默降级成旧链路，排查时看不出根因。
          if (!(error instanceof TemplateFallbackError)) throw error;
          const reason = error.message;
          push(record, `  页 ${index + 1}：PDF 模板管线回退整页识别（${reason}）`);
          questions = await runPage(photoPath, client, runOptions);
        }
      } else {
        questions = await runPage(photoPath, client, runOptions);
      }

      page.status = "done";
      page.questions = questions.length;
      allJudged.push(...questions);
      record.allQuestions.push({ page: index + 1, name: page.name, questions });

      for (const q of questions) {
        if (q.verdict !== "wrong") {
          // 老师标了叉/做了批注，但系统复核认为没错——留下理由，卷末写「未收录说明」，
          // 同时作为「疑似错题」候选让人勾选确认。
          // 学科规则已排除的题（听力/作文/语音）不参与判错，不该出现在候选清单里。
          const excludedBySubject = q.evidence?.excludedBySubject === true;
          if (!excludedBySubject && (q.teacherMark === "wrong" || q.teacherMark === "annotated")) {
            allExcluded.push(q);
          }
          continue;
        }
        page.wrong += 1;
        allWrong.push(q);
      }

      push(record, `  页 ${index + 1} 完成：${questions.length} 题，其中 ${page.wrong} 道错题`);
    } catch (error) {
      page.status = "failed";
      page.error = error instanceof Error ? error.message : String(error);
      push(record, `  页 ${index + 1} 失败：${page.error}`);
    }

    // 页结束是关键状态：这一步写失败必须传到 pump（标 failed），不能静默停在 processing
    await progress.saveNow({ critical: true });
  }

  record.wrong = allWrong;

  // 从题库组卷批次回写：做对的题记 passedAt（题库条目）
  if (record.fromPaper !== undefined && record.fromPaper !== "") {
    try {
      const paper = await getBatch(record.fromPaper);
      if (paper !== null && paper.kind === "bank-paper") {
        const { matchPassedBankItems } = await import("./bank-writeback");
        const matched = matchPassedBankItems(paper.wrong, allJudged);
        if (matched.passed.length > 0) {
          await withBankLock(async () => {
            let bank = await loadBank();
            const now = new Date().toISOString();
            for (const id of matched.passed) bank = markPassed(bank, id, now);
            await saveBank(bank);
          });
        }
        record.passedBankIds = matched.passed;
        record.log.push(
          `回写题库：${matched.passed.length} 道做对，${matched.stillWrong.length} 道仍错` +
            (matched.missing.length > 0 ? `，${matched.missing.length} 道没找到对应题` : ""),
        );
      }
    } catch (error) {
      record.log.push(`回写题库失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (allExcluded.length > 0) {
    record.excluded = allExcluded;
    push(record, `另有 ${allExcluded.length} 道题老师有标记、复核未判错，已写入卷末「未收录说明」`);
  }

  const donePages = record.pages.filter((p) => p.status === "done").length;
  if (donePages === 0) {
    record.status = "failed";
    record.error = "所有页面都处理失败";
    push(record, record.error);
  } else if (allWrong.length === 0) {
    // 整批没有错题是正常结果（英语卷尤其常见）：不能当成失败
    record.status = "done";
    push(record, "本批没有错题，未生成复刻卷");
  } else {
    const subtitle = new Date().toISOString().slice(0, 10);
    await writeWorksheet(id, renderBatch(allWrong, { subtitle, title: `${subjectProfile.label} 错题`, subject: subjectProfile.id }));

    // 按错题号整理不判对错、也不生成讲解（只出题干卷）；其它模式照旧。
    if (record.mode !== "manual") {
      // 讲解在批次末尾限流并行生成：结果数组与 allWrong 一一对应，原序不变。
      // 单题失败由 generateExplanations 内部记 null，不会让整批失败；
      // 所有题跑完后再一次性写回 record.explanations，避免半截数组被保存成最终状态。
      const explanations = await generateExplanations(client, allWrong, subjectProfile, {
        onStart: (total) => push(record, `  生成讲解：共 ${total} 道（限流并行）`),
        onError: (question, _index, error) =>
          push(
            record,
            `  讲解生成失败（${question.originalNo}）：${error instanceof Error ? error.message : String(error)}`,
          ),
        // #229 限流并行后讲解阶段可能静默很久：每完成一道就记一行并节流落盘，
        // 让 3 秒轮询能看到「讲解进度 x/y」，而不是整批结束前一直不动。
        onProgress: (done, total) => {
          push(record, `  讲解进度：${done}/${total}`);
          progress.mark();
        },
      });
      record.explanations = explanations;
      await progress.saveNow();
    }
    record.status = "done";
    push(record, `批次完成：${donePages} 页，${allWrong.length} 道错题`);
  }

  await progress.saveNow({ critical: true });
}
