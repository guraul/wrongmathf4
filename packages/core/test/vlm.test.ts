import { describe, expect, it, vi } from "vitest";

import { RawPage } from "../src/vlm/parse.js";

import { extractJson, extractJsonArray, VlmClient } from "../src/vlm/client.js";

describe("回包解析", () => {
  it("能剥掉 ```json 围栏", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("能跳过前后寒暄", () => {
    expect(extractJson('好的，结果如下：{"a":2} 希望有帮助')).toEqual({ a: 2 });
  });

  it("没有 JSON 就抛错", () => {
    expect(() => extractJson("抱歉，我看不清这张图")).toThrow();
  });
});

function fakeFetch(content: string) {
  return vi.fn(async (_input: string, _init?: RequestInit) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

function requestBody(fetchImpl: ReturnType<typeof fakeFetch>): Record<string, any> {
  const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
  return JSON.parse(String(init.body));
}

describe("模型客户端", () => {
  it("默认走 opencode go：端点、模型与 session 头都对", () => {
    const fetchImpl = fakeFetch(JSON.stringify({ questions: [{ originalNo: "1", kind: "fill", stem: "x", teacherMark: "none" }] }));
    const client = new VlmClient({ apiKey: "k", fetchImpl });

    expect(client.endpoint).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(client.model).toBe("deepseek-v4.1-flash");
    expect(client.headers["x-opencode-session"]).toBe("wrongmath-local");

    void client.transcribe("data:image/png;base64,AAA");
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-opencode-session"]).toBe("wrongmath-local");
  });

  it("两个提供方都发 response_format: json_object（opencode go 网关实测支持）", async () => {
    const body = JSON.stringify({
      questions: [{ originalNo: "1", kind: "fill", stem: "x", teacherMark: "none" }],
    });

    const go = fakeFetch(body);
    await new VlmClient({ apiKey: "k", fetchImpl: go }).transcribe("data:image/png;base64,AAA");
    const goBody = JSON.parse(String((go.mock.calls[0]?.[1] as RequestInit).body));
    expect(goBody.response_format).toEqual({ type: "json_object" });

    const ds = fakeFetch(body);
    await new VlmClient({ apiKey: "k", provider: "deepseek", fetchImpl: ds }).transcribe("data:image/png;base64,AAA");
    const dsBody = JSON.parse(String((ds.mock.calls[0]?.[1] as RequestInit).body));
    expect(dsBody.response_format).toEqual({ type: "json_object" });
  });

  it("deepseek 路径不吃 opencode 的 session 头", () => {
    const client = new VlmClient({
      apiKey: "k",
      provider: "deepseek",
      sessionId: "should-be-ignored",
      fetchImpl: fakeFetch("{}"),
    });
    expect(client.headers["x-opencode-session"]).toBeUndefined();
  });

  it("切到 deepseek 官方时不带 session 头", () => {
    const client = new VlmClient({ apiKey: "k", provider: "deepseek", fetchImpl: fakeFetch("{}") });
    expect(client.endpoint).toBe("https://api.deepseek.com/chat/completions");
    expect(client.model).toBe("deepseek-flash");
    expect(client.headers["x-opencode-session"]).toBeUndefined();
  });

  it("默认预算与超时按真机实测设置", () => {
    const client = new VlmClient({ apiKey: "k" });
    expect(client.maxTokens).toBe(32_000);
    // 300s 在长卷上整页失败（2026-12-05 英语样张单轮 4–5 分钟），默认放宽到 600s
    expect(client.timeoutMs).toBe(600_000);
  });

  it("finish_reason=length 但正文非空时，也要报截断而不是让 JSON 解析炸掉", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          choices: [
            { finish_reason: "length", message: { role: "assistant", content: '{"questions":[{"originalNo":"一（1）"' } },
          ],
          usage: { completion_tokens_details: { reasoning_tokens: 10421 } },
        }),
        { status: 200 },
      ),
    );
    const client = new VlmClient({ apiKey: "k", fetchImpl });
    await expect(client.transcribe("data:image/png;base64,AAA")).rejects.toThrow(/输出被截断.*10421/);
  });

  it("finish_reason=length 且无正文时，报错指出是预算被推理吃光", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          choices: [
            { finish_reason: "length", message: { role: "assistant", content: "", reasoning_content: "想了很久" } },
          ],
          usage: { completion_tokens_details: { reasoning_tokens: 12740 } },
        }),
        { status: 200 },
      ),
    );
    const client = new VlmClient({ apiKey: "k", fetchImpl });
    await expect(client.transcribe("data:image/png;base64,AAA")).rejects.toThrow(/finish_reason=length.*12740/);
  });

  it("错误体里的 message 会被提取出来", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ error: { type: "authentication_error", message: "Invalid credential" } }), {
        status: 401,
      }),
    );
    const client = new VlmClient({ apiKey: "k", fetchImpl });
    await expect(client.transcribe("data:image/png;base64,AAA")).rejects.toThrow(/Invalid credential/);
  });

  it("转写时把图放进 user 消息，并要求 original 细节", async () => {
    const fetchImpl = fakeFetch(
      JSON.stringify({
        questions: [
          {
            originalNo: "二.1",
            kind: "unitFill",
            stem: "顾村公园的占地面积约为 4（　）。",
            teacherMark: "wrong",
            markBox: null,
            studentAnswer: "ha",
            annotationError: null,
            markNote: "",
          },
        ],
      }),
    );

    const client = new VlmClient({ apiKey: "test-key", fetchImpl });
    const page = await client.transcribe("data:image/png;base64,AAA");

    expect(page.questions).toHaveLength(1);
    const body = requestBody(fetchImpl);
    const userContent = body.messages[1].content as Array<Record<string, unknown>>;
    const image = userContent.find((c) => c.type === "image_url");
    expect((image?.image_url as { detail: string }).detail).toBe("original");
  });

  it("解题时不给学生答案", async () => {
    const fetchImpl = fakeFetch(JSON.stringify({ answers: [{ originalNo: "二.1", answer: "km²" }] }));
    const client = new VlmClient({ apiKey: "test-key", fetchImpl });

    const answers = await client.solve([
      {
        originalNo: "二.1",
        kind: "unitFill",
        stem: "顾村公园的占地面积约为 4（　）。",
        figures: [],
        teacherMark: "wrong",
      markBox: null,
        studentAnswer: "ha",
        annotationError: null,
        markNote: "",
        subjective: false,
      },
    ]);

    expect(answers.get("二.1")).toBe("km²");
    const body = requestBody(fetchImpl);
    const prompt = String(body.messages[1].content);
    expect(prompt).not.toContain("ha");
  });

  it("HTTP 失败时抛错且不泄露密钥", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) =>
      new Response("unauthorized", { status: 401 }),
    );
    const client = new VlmClient({ apiKey: "sk-secret-value", fetchImpl });

    await expect(client.transcribe("data:image/png;base64,AAA")).rejects.toThrow(/HTTP 401/);
    await expect(client.transcribe("data:image/png;base64,AAA")).rejects.not.toThrow(/sk-secret-value/);
  });
});
describe("追问不再强制 JSON", () => {
  it("chat 默认不带 response_format，transcribe 仍然带", async () => {
    const chatFetch = fakeFetch("0 在小学不谈因数……");
    const client = new VlmClient({ apiKey: "k", fetchImpl: chatFetch });
    const reply = await client.chat([{ role: "user", content: "0 有因数吗？" }]);
    expect(reply).toContain("不谈因数");
    expect(requestBody(chatFetch).response_format).toBeUndefined();

    const transcribeFetch = fakeFetch(
      JSON.stringify({ questions: [{ originalNo: "1", kind: "fill", stem: "x", teacherMark: "none" }] }),
    );
    await new VlmClient({ apiKey: "k", fetchImpl: transcribeFetch }).transcribe("data:image/png;base64,AAA");
    expect(requestBody(transcribeFetch).response_format).toEqual({ type: "json_object" });
  });

  it("显式要求 JSON 时仍然带上", async () => {
    const fetchImpl = fakeFetch('{"answer":"好"}');
    await new VlmClient({ apiKey: "k", fetchImpl }).chat([{ role: "user", content: "x" }], { json: true });
    expect(requestBody(fetchImpl).response_format).toEqual({ type: "json_object" });
  });
});
describe("结构化调用方仍要 JSON", () => {
  it("讲解生成走 chat(messages, {json:true})，请求体带 response_format", async () => {
    const fetchImpl = fakeFetch(
      JSON.stringify({ steps: ["1"], analysis: "a", lostPoints: "b", teaching: "c" }),
    );
    const client = new VlmClient({ apiKey: "k", fetchImpl });
    await client.chat([{ role: "user", content: "讲解" }], { json: true });
    expect(requestBody(fetchImpl).response_format).toEqual({ type: "json_object" });
  });
});


describe("RawPage 解析：section 容错", () => {
  it("模型把 section 回成 null 时不影响整体解析", () => {
    const page = RawPage.parse({
      questions: [
        {
          originalNo: "1",
          kind: "choice",
          section: null,
          stem: "She ____ to school.",
          figures: [],
          teacherMark: "right",
          studentAnswer: "B",
        },
      ],
    });
    expect(page.questions[0]?.section).toBeNull();
  });
});

describe("回包解析：JSON 数组", () => {
  it("能抠出裸数组", () => {
    expect(extractJsonArray('[{"originalNo":"1","correct":true}]')).toEqual([{ originalNo: "1", correct: true }]);
  });

  it("能剥掉围栏与寒暄", () => {
    expect(extractJsonArray('好的：\n```json\n[{"q":1}]\n```\n以上')).toEqual([{ q: 1 }]);
  });

  it("模型把数组包进对象时也认", () => {
    expect(extractJsonArray('{"results":[{"q":1}]}')).toEqual([{ q: 1 }]);
  });

  it("找不到数组就抛错", () => {
    expect(() => extractJsonArray("抱歉，看不清")).toThrow(/JSON 数组/);
  });
});

describe("按块批改 gradeBlock", () => {
  it("把题目清单送进提示词、关掉 json_object、解析数组结果", async () => {
    const fetchImpl = fakeFetch(
      JSON.stringify([
        { originalNo: "1", studentAnswer: "drinks", correct: "false", reason: "祈使句用原形" },
        { originalNo: "2", studentAnswer: "to join", correct: true },
      ]),
    );
    const client = new VlmClient({ apiKey: "k", fetchImpl });
    const grades = await client.gradeBlock("data:image/png;base64,AAA", [
      { originalNo: "1", kind: "fill", stem: "Jim, ____ (drink) more warm water." },
    ]);

    expect(grades).toEqual([
      { originalNo: "1", studentAnswer: "drinks", correctAnswer: null, correct: false, reason: "祈使句用原形" },
      { originalNo: "2", studentAnswer: "to join", correctAnswer: null, correct: true, reason: "" },
    ]);
    const body = requestBody(fetchImpl);
    // 要数组，不能逼成 json_object
    expect(body.response_format).toBeUndefined();
    const userText = body.messages[1].content[0].text as string;
    expect(userText).toContain("Jim, ____ (drink) more warm water.");
  });

  it("没有配置 gradeBlock 提示词的学科直接报错", async () => {
    const client = new VlmClient({ apiKey: "k", fetchImpl: fakeFetch("[]") });
    const { mathProfile } = await import("../src/subject/index.js");
    await expect(client.gradeBlock("data:image/png;base64,AAA", [], mathProfile)).rejects.toThrow(/没有配置/);
  });
});
