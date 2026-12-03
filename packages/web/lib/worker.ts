import { join } from "node:path";

import { VlmClient, generateExplanation } from "@wrongmath/core";
import { loadEnv } from "@wrongmath/core/env";
import { renderBatch, runPage } from "@wrongmath/core/pipeline";
import { resolveProvider } from "@wrongmath/core";

import { existsSync } from "node:fs";

import {
  batchDir,
  envCandidates,
  getBatch,
  saveBatch,
  writeWorksheet,
  type BatchRecord,
} from "./store";

/**
 * 进程内串行队列。
 *
 * 一页要 5–9 分钟，并发只会互相拖慢；模型额度也顶不住。
 * 队列放在模块作用域，Next 的 dev 热重载会重建模块，所以用 globalThis 兜一层。
 */

interface QueueState {
  pending: string[];
  running: boolean;
}

const globalForQueue = globalThis as unknown as { __wrongmathQueue?: QueueState };
const state: QueueState = (globalForQueue.__wrongmathQueue ??= { pending: [], running: false });

export function enqueue(batchId: string): void {
  state.pending.push(batchId);
  // pump 自己兜底；这里再挂一次 catch，避免任何漏网异常变成未处理拒绝把进程带走
  void pump().catch((error: unknown) => {
    console.error("[worker] 队列异常", error);
    state.running = false;
  });
}

async function pump(): Promise<void> {
  if (state.running) return;
  state.running = true;

  try {
    while (state.pending.length > 0) {
      const id = state.pending.shift();
      if (id === undefined) break;
      await processBatch(id).catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        try {
          const record = await getBatch(id);
          if (record === null) return;
          record.status = "failed";
          record.error = message;
          record.log.push(`批次失败：${message}`);
          await saveBatch(record);
        } catch (nested) {
          // 连失败都记不下来（磁盘满之类），只能打日志，绝不能再抛
          console.error(`[worker] 批次 ${id} 记录失败状态时又出错`, nested, message);
        }
      });
    }
  } finally {
    state.running = false;
  }
}

function push(record: BatchRecord, message: string): void {
  record.log.push(`${new Date().toLocaleTimeString("zh-CN", { hour12: false })} ${message}`);
}

async function processBatch(id: string): Promise<void> {
  const record = await getBatch(id);
  if (record === null) return;

  // 部署形态不同，cwd 也会不同，按候选路径挨个加载（先到先得，loadEnvFile 不覆盖已有变量）
  for (const candidate of envCandidates()) loadEnv(candidate);

  const resolved = resolveProvider();
  if (!resolved.ok) {
    record.status = "failed";
    record.error = resolved.reason;
    push(record, resolved.reason);
    await saveBatch(record);
    return;
  }

  const client = new VlmClient({
    apiKey: resolved.value.apiKey,
    provider: resolved.value.preset.id,
    maxTokens: 32_000,
    timeoutMs: 300_000,
  });

  record.status = "processing";
  push(record, `使用 ${resolved.value.preset.label}（${resolved.value.preset.model}）`);
  await saveBatch(record);

  const allWrong: BatchRecord["wrong"] = [];

  for (const [index, page] of record.pages.entries()) {
    page.status = "processing";
    push(record, `第 ${index + 1}/${record.pages.length} 页开始处理：${page.name}`);
    await saveBatch(record);

    try {
      const questions = await runPage(join(batchDir(id), "images", page.file), client, {
        onProgress: (message) => push(record, `  页 ${index + 1}：${message}`),
      });

      page.status = "done";
      page.questions = questions.length;

      for (const q of questions) {
        if (q.verdict !== "wrong") continue;
        page.wrong += 1;
        allWrong.push(q);
      }

      push(record, `  页 ${index + 1} 完成：${questions.length} 题，其中 ${page.wrong} 道错题`);
    } catch (error) {
      page.status = "failed";
      page.error = error instanceof Error ? error.message : String(error);
      push(record, `  页 ${index + 1} 失败：${page.error}`);
    }

    await saveBatch(record);
  }

  record.wrong = allWrong;

  const donePages = record.pages.filter((p) => p.status === "done").length;
  if (donePages === 0) {
    record.status = "failed";
    record.error = "所有页面都处理失败";
    push(record, record.error);
  } else {
    const subtitle = new Date().toISOString().slice(0, 10);
    await writeWorksheet(id, renderBatch(allWrong, { subtitle }));

    // 讲解在批次末尾逐题生成：家长打开答案页就能直接看，不用等
    const explanations: Array<Awaited<ReturnType<typeof generateExplanation>> | null> = [];
    for (const [index, question] of allWrong.entries()) {
      push(record, `  生成讲解 ${index + 1}/${allWrong.length}：${question.originalNo}`);
      try {
        explanations.push(await generateExplanation(client, question));
      } catch (error) {
        // 讲解是加分项：失败记日志、占个 null，绝不能让整批失败
        explanations.push(null);
        push(record, `  讲解生成失败（${question.originalNo}）：${error instanceof Error ? error.message : String(error)}`);
      }
      record.explanations = explanations;
      await saveBatch(record);
    }
    record.status = "done";
    push(record, `批次完成：${donePages} 页，${allWrong.length} 道错题`);
  }

  await saveBatch(record);
}
