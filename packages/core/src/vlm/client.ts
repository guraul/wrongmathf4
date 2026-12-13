import { BlockGrade, normalizeQuestionNo, RawPage, SolverOutput, type RawQuestion } from "./parse.js";
import type { BatchMode } from "../schema.js";
import { PROVIDERS, type ProviderId } from "./providers.js";
import { getSubjectProfile, type BlockGradeQuestion, type SubjectId, type SubjectProfile } from "../subject/index.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface VlmOptions {
  apiKey: string;
  /** 提供方预设；默认 opencode go */
  provider?: ProviderId;
  /** 覆盖预设里的完整端点 */
  endpoint?: string;
  /** 覆盖预设里的模型 id */
  model?: string;
  /** 覆盖 x-opencode-session（opencode go 必填头） */
  sessionId?: string;
  /** 注入用：测试里换成假的 fetch，不打网络 */
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxTokens?: number;
}

export interface TranscribeOptions {
  /** 送进去的图已去掉老师红笔（英语读学生答案时用） */
  redRemoved?: boolean;
}

export interface ChatMessage {
  role: "system" | "user";
  content: string | Array<Record<string, unknown>>;
}

/**
 * 从模型回包里抠 JSON：容忍 ```json 围栏、前后寒暄、多余空行。
 * 抠不出来就抛错——与其猜，不如让上层看见失败。
 */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  if (!body) throw new Error("模型回包为空");

  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error(`回包里找不到 JSON 对象: ${text.slice(0, 120)}`);

  return JSON.parse(body.slice(start, end + 1));
}

/**
 * 从模型回包里抠 JSON 数组（按块批改要的是数组，不是对象）。
 *
 * 容忍 ```json 围栏与前后寒暄；模型偶尔把数组包成 {"results":[...]}，这里也认对象里的第一个数组。
 */
export function extractJsonArray(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  if (!body) throw new Error("模型回包为空");

  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start !== -1 && end > start) return JSON.parse(body.slice(start, end + 1));

  const parsed = (() => {
    try {
      return extractJson(body);
    } catch {
      return null;
    }
  })();
  if (Array.isArray(parsed)) return parsed;
  if (parsed !== null && typeof parsed === "object") {
    for (const value of Object.values(parsed as Record<string, unknown>)) {
      if (Array.isArray(value)) return value;
    }
  }
  throw new Error(`回包里找不到 JSON 数组: ${text.slice(0, 120)}`);
}

/** 把各家的错误体压成一行：opencode go 是 {"error":{"message":...}}，DeepSeek 是 {"error":{"message":...}} 或纯文本 */
function explainError(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; type?: string } };
    const message = parsed.error?.message;
    if (typeof message === "string") return message;
  } catch {
    // 不是 JSON，原样截断
  }
  return body.slice(0, 200);
}

export class VlmClient {
  private readonly apiKey: string;
  readonly endpoint: string;
  readonly model: string;
  readonly headers: Record<string, string>;
  readonly jsonMode: boolean;
  private readonly fetchImpl: FetchLike;
  readonly timeoutMs: number;
  readonly maxTokens: number;

  constructor(opts: VlmOptions) {
    const preset = PROVIDERS[opts.provider ?? "opencode-go"];

    this.apiKey = opts.apiKey;
    this.endpoint = opts.endpoint ?? preset.endpoint;
    this.model = opts.model ?? preset.model;
    this.headers = { ...preset.headers };
    // session 头只有 opencode go 认，别的提供方就算传了也不加
    if (opts.sessionId !== undefined && "x-opencode-session" in this.headers) {
      this.headers["x-opencode-session"] = opts.sessionId;
    }
    this.jsonMode = preset.jsonMode;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    // 真机实测：整卷转写单次 110–175 秒，推理稳定占 1 万 tokens 上下，
    // 16000 时正文会被挤到截断，32000 才能稳定拿到完整 JSON
    this.timeoutMs = opts.timeoutMs ?? 600_000;
    this.maxTokens = opts.maxTokens ?? 32_000;
  }

  /**
   * 网络抖一下就整页失败太脆：2026-12-04 实测跑 4 页时被 ECONNRESET 打断一次，
   * 前面 3 轮的转写白做。这里对**连接类**错误重试，HTTP 5xx / 429 也重试，
   * 4xx（鉴权、参数错）不重试——重试也不会变好，只会拖时间。
   */
  private async complete(messages: ChatMessage[], opts: { json?: boolean } = {}): Promise<string> {
    const attempts = 3;
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        return await this.completeOnce(messages, opts.json ?? this.jsonMode);
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        const retriable =
          /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|socket hang up|HTTP (429|5\d\d)/.test(message);
        const aborted = error instanceof Error && error.name === "AbortError";
        if (!retriable || aborted || attempt === attempts) throw error;
        console.warn(`[vlm] 第 ${attempt} 次调用失败（${message.slice(0, 80)}），${attempt * 2}s 后重试`);
        await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
      }
    }
    throw lastError;
  }

  private async completeOnce(messages: ChatMessage[], jsonMode = this.jsonMode): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
          ...this.headers,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          max_tokens: this.maxTokens,
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(`模型调用失败 HTTP ${res.status}（${this.model}）: ${explainError(detail)}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{
          finish_reason?: string;
          message?: { content?: string; reasoning_content?: string };
        }>;
        usage?: { completion_tokens_details?: { reasoning_tokens?: number } };
      };

      const choice = data.choices?.[0];
      const content = choice?.message?.content;

      // 截断优先于"有没有正文"：半截 JSON 比空回包更难查
      if (choice?.finish_reason === "length") {
        const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
        throw new Error(
          `输出被截断（finish_reason=length，推理 ${reasoningTokens} tokens，` +
            `正文 ${content?.length ?? 0} 字，max_tokens=${this.maxTokens}）。需要调大 max_tokens。`,
        );
      }

      if (!content) {
        // 这个模型会把预算大头花在 reasoning_content 上：finish_reason=length 且 content 为空
        // 就是"推理没写完、正文还没来得及出"，不是接口坏了
        const reasoning = choice?.message?.reasoning_content?.length ?? 0;
        const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
        throw new Error(
          `模型没有返回正文（finish_reason=${choice?.finish_reason ?? "未知"}，` +
            `推理 ${reasoningTokens} tokens / ${reasoning} 字，max_tokens=${this.maxTokens}）。` +
            `如果是 length，说明推理占满了预算，需要调大 max_tokens。`,
        );
      }

      return content;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 通用文本对话：讲解生成、动画脚本、表格抽取、答案解析页的追问都走这里。
   *
   * 默认**不套 response_format: json_object**：追问要的是一段人话，
   * 强制 JSON 会让模型把回答塞进 {"answer": ...}，前端直接把原始 JSON 显示给家长
   * （2026-12-05 实测）。需要结构化时才显式传 { json: true }。
   */
  async chat(messages: ChatMessage[], opts: { json?: boolean } = {}): Promise<string> {
    return this.complete(messages, { json: opts.json ?? false });
  }

  async transcribe(
    imageDataUrl: string,
    mode: BatchMode = "graded",
    profile: SubjectProfile = getSubjectProfile("math"),
    opts: TranscribeOptions = {},
  ): Promise<RawPage> {
    // 未批改卷上没有红笔，提示词要明确禁止编造勾叉，否则模型会顺着"找错题"的预期幻觉标记
    const { system, user, userUngraded } = profile.transcribe;
    const base = mode === "ungraded" ? `${user}\n${userUngraded}` : user;
    // 送进来的图已经把红笔刷白了：明确告诉模型，免得它按"找红圈"的预期硬猜标记
    const userText = opts.redRemoved
      ? `${base}\n\n注意：这张图已经用图像处理去掉了老师的红笔，图上看不到红笔痕迹。\n` +
        "teacherMark 只按图上真实可见的痕迹记；看不到就一律记 none，绝对不能凭印象猜勾叉。\n" +
        "学生答案照实抄图上的黑色手写内容（拼写错误也照抄）。"
      : base;
    const text = await this.complete([
      { role: "system", content: system },
      {
        role: "user",
        content: [
          { type: "text", text: userText },
          // detail: original 是必须的：low 会把图压到 512×512，小字全糊
          { type: "image_url", image_url: { url: imageDataUrl, detail: "original" } },
        ],
      },
    ]);

    return RawPage.parse(extractJson(text));
  }

  /**
   * 按块批改：一张「原图裁块（已去红）」+ 这一块里的题目，读学生答案并逐题判对错。
   *
   * 「原图 + 擦除 PDF」模板管线（#255）专用：题干来自清洁页转写（没有手写干扰），
   * 学生答案只在原图裁块里读，所以提示词要求只看黑色手写、不要把红笔痕迹当答案。
   * 返回数组；解析不出来的条目丢弃，一条都没有时抛错让上层回退整页识别。
   */
  async gradeBlock(
    cropDataUrl: string,
    questions: BlockGradeQuestion[],
    profile: SubjectProfile = getSubjectProfile("english"),
    opts: { redPresent?: boolean } = {},
  ): Promise<BlockGrade[]> {
    const redPresent = opts.redPresent ?? false;
    const prompts = profile.gradeBlock;
    if (prompts === undefined) {
      throw new Error(`学科「${profile.label}」没有配置按块批改提示词`);
    }
    const text = await this.complete(
      [
        { role: "system", content: prompts.system },
        {
          role: "user",
          content: [
            { type: "text", text: prompts.user(questions, { redPresent }) },
            // detail: original 同转写：low 会把小字压糊
            { type: "image_url", image_url: { url: cropDataUrl, detail: "original" } },
          ],
        },
      ],
      // 要的是数组，json_object 会逼模型把数组包进对象，这里关掉
      { json: false },
    );

    const raw = extractJsonArray(text);
    const results: BlockGrade[] = [];
    for (const item of Array.isArray(raw) ? raw : []) {
      const parsed = BlockGrade.safeParse(item);
      if (parsed.success) {
        results.push(parsed.data);
      } else {
        console.warn(`[vlm] 丢弃一条无法解析的块批改结果：${JSON.stringify(item).slice(0, 120)}`);
      }
    }
    if (results.length === 0) {
      throw new Error(`块批改回包里没有可用结果：${text.slice(0, 120)}`);
    }
    return results;
  }

  /**
   * 版面分析：让模型给出清洁卷上每个大题的纵向范围（归一化）。
   *
   * 模板管线用它替代「手工框选大题」：大题标题是加粗大字，模型只需要粗定位，
   * 后面的行投影相关会把边界校准到 3–8px。返回 null 表示模型没给出可用结果。
   */
  async locateSections(
    imageDataUrl: string,
    count: number,
  ): Promise<Array<{ top: number; bottom: number }> | null> {
    const text = await this.complete(
      [
      {
        role: "system",
        content:
          "你是版面分析工具。只输出 JSON 数组，不要解释。数组每一项是一个大题的纵向范围：" +
          '{"top":0.12,"bottom":0.31}，top/bottom 是相对整页高度的比例（0–1，原点在左上），' +
          "top 指向该大题标题所在行，bottom 指向该大题最后一行。",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              `这张图是一页英语试卷（手写已擦除）。请从上到下找出 ${count} 个大题（I、II、III… 或 任务一、任务二），` +
              `严格输出 ${count} 项，按从上到下的顺序，不要合并、不要遗漏。`,
          },
          { type: "image_url", image_url: { url: imageDataUrl, detail: "original" } },
        ],
      },
      ],
      { json: false },
    );

    if (process.env.WM_TEMPLATE_DEBUG !== undefined) {
      console.log("  locateSections raw:", text.slice(0, 400));
    }
    try {
      const parsed = extractJsonArray(text);
      const ranges: Array<{ top: number; bottom: number }> = [];
      for (const item of parsed as Array<Record<string, unknown>>) {
        const top = Number(item.top);
        const bottom = Number(item.bottom);
        if (!Number.isFinite(top) || !Number.isFinite(bottom)) continue;
        if (top < 0 || bottom > 1 || bottom - top < 0.01) continue;
        ranges.push({ top: Math.min(top, bottom), bottom: Math.max(top, bottom) });
      }
      if (ranges.length !== count) return null;
      ranges.sort((a, b) => a.top - b.top);
      return ranges;
    } catch {
      return null;
    }
  }

  /**
   * 复核一张裁剪图是否属于这道题（B 方案）。
   *
   * 2026-12-04 实测：模型给「3.(7)」的框，裁出来却是下一题的费用表和地铁图——
   * 卷面上于是贴了一张与本题无关的图。这里让模型看一眼裁剪结果与题干是否对得上，
   * 对不上就丢弃（渲染成「图略」），宁缺不错。
   */
  async verifyCrop(cropDataUrl: string, stem: string): Promise<boolean> {
    const text = await this.complete([
      {
        role: "system",
        content:
          "你是图片匹配工具。判断给出的图片是否就是这道题题干里提到的那个图。" +
          "只输出 JSON：{\"match\": true|false,\"reason\":\"一句话理由\"}",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `题干：${stem}\n\n问题：这张图片是不是本题题干描述的那个图（不是别的题的图、也不是纯文字）？`,
          },
          { type: "image_url", image_url: { url: cropDataUrl, detail: "original" } },
        ],
      },
    ]);
    try {
      const parsed = extractJson(text) as { match?: unknown };
      return parsed.match === true;
    } catch {
      // 解析不出来就当没通过：宁可缺图也不贴错图
      return false;
    }
  }

  /**
   * 复核学生的答案对不对（只有未批改模式用）。
   *
   * 未批改卷没有老师的红叉，判错全靠模型自己算。模型会稳定地算错同一道题
   * （2026-12-04 实测：三次求解都说 86.6，正确答案 119.2），所以判错之后
   * 再让它单独审一遍学生的答案——这次只判断「学生写的这个数对不对」，
   * 重新算一遍往往就发现了自己的算术错误。
   */
  async judgeAnswer(
    stem: string,
    studentAnswer: string,
    profile: SubjectProfile = getSubjectProfile("math"),
  ): Promise<boolean | null> {
    const text = await this.complete([
      {
        role: "system",
        content: profile.review.judgeAnswerSystem,
      },
      {
        role: "user",
        // 故意不给模型自己上一次的答案：给出来它就会锚定自己算错的数，
        // 复核等于自我确认（2026-12-04 实测：锚定版本三次都说 86.6，正确答案 119.2）
        content: [{ type: "text", text: `题目：${stem}\n\n学生答案：${studentAnswer}\n\n学生的答案对不对？` }],
      },
    ]);
    try {
      const parsed = extractJson(text) as { correct?: unknown };
      if (parsed.correct === true) return true;
      if (parsed.correct === false) return false;
      return null;
    } catch {
      return null;
    }
  }

  /** 第二轮：题干 + 图形参数 → 独立解答（不给学生答案）。 */
  async solve(
    questions: RawQuestion[],
    profile: SubjectProfile = getSubjectProfile("math"),
  ): Promise<Map<string, string>> {
    const answerable = questions.filter((q) => !q.subjective);
    if (answerable.length === 0) return new Map();

    const text = await this.complete([
      { role: "system", content: profile.solve.system() },
      { role: "user", content: profile.solve.user(answerable) },
    ]);

    const parsed = SolverOutput.parse(extractJson(text));
    const answers = new Map<string, string>();
    for (const item of parsed.answers) {
      // 空答案当作「没解出来」：整页不能因为一条空答案失败
      if (item.answer === "") continue;
      answers.set(item.originalNo, item.answer);
      // 题号写法常有「1.」「1、」的差异，归一后再放一份，查表时两种都能命中
      const normalized = normalizeQuestionNo(item.originalNo);
      if (!answers.has(normalized)) answers.set(normalized, item.answer);
    }
    return answers;
  }
}
