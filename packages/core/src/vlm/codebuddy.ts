import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BlockGrade, type BlockGrade as BlockGradeValue } from "./parse.js";
import type { BlockGradeQuestion, SubjectProfile } from "../subject/index.js";

/**
 * CodeBuddy CLI 复核桥（issue #263）。
 *
 * 只用于「可疑单题」复核：主模型判对但答案串对不上（漏判），或判错但只差一两个字母（疑误读）。
 * 整块多题复核实测会把学生答案补全成正确形式、反而翻错，已弃用。
 *
 * 单次调用约 40 秒、13k 输入 token（CodeBuddy 会注入系统提示与记忆），所以触发面必须小。
 * 复核失败时调用方保持首判，不阻塞批次。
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

/** 从 data URL 里取出 base64；不是 data URL 时抛错 */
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

/** 单题复核：只在「主模型判对但答案串对不上」或「判错但只差一两个字母」时调用 */
export type VerifyOne = (
  cropDataUrl: string,
  question: BlockGradeQuestion,
  profile: SubjectProfile,
  opts?: { redPresent?: boolean },
) => Promise<BlockGradeValue | null>;

/** 单题复核提示词：只抄这一题、先做正确答案再比对，避免整块多题时把答案“补全成正确形式” */
export function buildVerifyPrompt(
  imagePath: string,
  question: BlockGradeQuestion,
  opts: { redPresent?: boolean } = {},
): string {
  const redNote = opts.redPresent
    ? "红笔可能是学生答案，也可能是老师批改；括号外的字母是订正、不是原始作答，深色整句是学生自己的订正，都不要当学生答案。"
    : "这张图已经去掉红笔，只剩学生黑色/铅笔笔迹。";
  return (
    "你是英语作业批改工具。只批一道题，只输出 JSON 数组。\n\n" +
    `图片路径：${imagePath}\n` +
    "请先用 ViewImage 工具查看这张图，只处理下面这一道题；其他题一概不要输出。\n\n" +
    `题号：${question.originalNo}\n题干：${question.stem}\n\n` +
    "要求：\n" +
    "1. 学生答案**逐字母照抄**图上的手写内容，拼写错误原样保留，不要补全成正确形式；\n" +
    "2. 自己独立做出正确答案（注意时态线索：Look!/Listen!/now = 现在进行时）；\n" +
    "3. 两者逐字比对后给 correct；\n" +
    `4. ${redNote}\n\n` +
    '只输出：[{"originalNo":"...","studentAnswer":"...","correctAnswer":"...","correct":true|false}]'
  );
}

export function createCodebuddyVerifyOne(options: CodebuddyRecheckOptions = {}): VerifyOne {
  const bin = options.bin ?? process.env.WM_CODEBUDDY_BIN ?? "codebuddy";
  const model = options.model ?? process.env.WM_CODEBUDDY_MODEL ?? "mimo-v2.6-pro";
  const timeoutMs = options.timeoutMs ?? 240_000;

  return async (cropDataUrl, question, _profile, opts = {}) => {
    const { base64 } = dataUrlPayload(cropDataUrl);
    const dir = await mkdtemp(join(tmpdir(), "wrongmath-verify-"));
    const imagePath = join(dir, "crop.png");
    try {
      await writeFile(imagePath, Buffer.from(base64, "base64"));
      const stdout = await runCodebuddy(bin, buildVerifyPrompt(imagePath, question, opts), model, timeoutMs, dir);
      const grades = parseCodebuddyGrades(extractCodebuddyResult(stdout));
      const grade = grades[0];
      // 模型可能输出别的题号：对不上就放弃，避免把别题的结果安到当前题
      if (grade === undefined || grade.originalNo.trim() !== question.originalNo.trim()) return null;
      return grade;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
