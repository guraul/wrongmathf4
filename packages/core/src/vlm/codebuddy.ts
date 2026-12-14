import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BlockGrade, type BlockGrade as BlockGradeValue } from "./parse.js";
import type { BlockGradeQuestion, SubjectProfile } from "../subject/index.js";

/**
 * CodeBuddy CLI 复核桥（issue #263）。
 *
 * 模板管线首判用主模型；两次复核（判对放大、判错复核）改用 CodeBuddy 的
 * `mimo-v2.6-pro`：它的 `ViewImage` 能看清手写细节，实测把 `take → are taking`
 * 判错、`traditional` 不再误读成 `traditinal`。
 *
 * 每次调用约 40 秒、13k 输入 token（CodeBuddy 会注入系统提示与记忆），所以**只用于复核**。
 * 复核失败时调用方回退主模型，不阻塞批次。
 */

export interface CodebuddyRecheckOptions {
  /** 可执行文件，默认 PATH 里的 `codebuddy` */
  bin?: string;
  /** 默认 `mimo-v2.6-pro` */
  model?: string;
  /** 单次调用超时，默认 240 秒（CLI 冷启动 + 读图约 40 秒） */
  timeoutMs?: number;
}

export type RecheckQuestion = BlockGradeQuestion;

export type BlockRecheck = (
  cropDataUrl: string,
  questions: readonly RecheckQuestion[],
  profile: SubjectProfile,
  opts?: { redPresent?: boolean },
) => Promise<BlockGradeValue[]>;

/** 从 data URL 里取出 base64；不是 data URL 时原样返回 */
function dataUrlPayload(dataUrl: string): { base64: string } {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) throw new Error("复核图片不是 data URL");
  return { base64: dataUrl.slice(comma + 1) };
}

/** 从 CodeBuddy 的 `--output-format json` 输出里取出最终文本 */
export function extractCodebuddyResult(stdout: string): string {
  const text = stdout.trim();
  if (text === "") throw new Error("CodeBuddy 没有输出");
  const parsed = JSON.parse(text) as unknown;
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const record = item as { type?: unknown; result?: unknown };
      if (record.type === "result" && typeof record.result === "string") return record.result;
    }
  }
  if (typeof parsed === "object" && parsed !== null) {
    const record = parsed as { result?: unknown };
    if (typeof record.result === "string") return record.result;
  }
  throw new Error("CodeBuddy 输出里没有 result 字段");
}

/** 从结果文本里解析 JSON 数组；容忍 Markdown 围栏与前后说明文字 */
export function parseCodebuddyGrades(text: string): BlockGradeValue[] {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1]! : text;
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start < 0 || end <= start) throw new Error("复核结果里没有 JSON 数组");
  const raw = JSON.parse(body.slice(start, end + 1)) as unknown[];
  const grades: BlockGradeValue[] = [];
  for (const item of raw) {
    const parsed = BlockGrade.safeParse(item);
    if (parsed.success) grades.push(parsed.data);
  }
  if (grades.length === 0) throw new Error("复核结果里没有可解析的题目");
  return grades;
}

/** 把学科提示词 + 题目清单拼成 CLI 的一整段提示词 */
export function buildCodebuddyPrompt(
  imagePath: string,
  questions: readonly RecheckQuestion[],
  profile: SubjectProfile,
  opts: { redPresent?: boolean } = {},
): string {
  const prompts = profile.gradeBlock;
  if (prompts === undefined) throw new Error(`学科「${profile.label}」没有配置按块批改提示词`);
  return (
    `${prompts.system}\n\n` +
    `图片路径：${imagePath}\n` +
    "请先用 ViewImage 工具查看这张图，再按要求批改；只输出 JSON 数组。\n\n" +
    prompts.user([...questions], { redPresent: opts.redPresent === true })
  );
}

/** 创建复核函数；调用方负责在失败时回退主模型 */
export function createCodebuddyRecheck(options: CodebuddyRecheckOptions = {}): BlockRecheck {
  const bin = options.bin ?? process.env.WM_CODEBUDDY_BIN ?? "codebuddy";
  const model = options.model ?? process.env.WM_CODEBUDDY_MODEL ?? "mimo-v2.6-pro";
  const timeoutMs = options.timeoutMs ?? 240_000;

  return async (cropDataUrl, questions, profile, opts = {}) => {
    const { base64 } = dataUrlPayload(cropDataUrl);
    const dir = await mkdtemp(join(tmpdir(), "wrongmath-recheck-"));
    const imagePath = join(dir, "crop.png");
    try {
      await writeFile(imagePath, Buffer.from(base64, "base64"));
      const prompt = buildCodebuddyPrompt(imagePath, questions, profile, opts);
      const stdout = await runCodebuddy(bin, prompt, model, timeoutMs, dir);
      return parseCodebuddyGrades(extractCodebuddyResult(stdout));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

function runCodebuddy(
  bin: string,
  prompt: string,
  model: string,
  timeoutMs: number,
  cwd: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      bin,
      [
        "-p",
        prompt,
        "--model",
        model,
        "--output-format",
        "json",
        "--tools",
        "Read,ViewImage",
        "--permission-mode",
        "bypassPermissions",
      ],
      { cwd, stdio: ["ignore", "pipe", "pipe"] },
    );

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`CodeBuddy 复核超时（${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new Error(error.code === "ENOENT" ? `找不到 ${bin}` : `CodeBuddy 启动失败：${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(
          new Error(
            `CodeBuddy 退出码 ${String(code)}：${Buffer.concat(stderr).toString("utf8").slice(-200)}`,
          ),
        );
        return;
      }
      resolve(Buffer.concat(stdout).toString("utf8"));
    });
  });
}
