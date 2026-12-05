import { NextResponse } from "next/server";

import { VlmClient, buildChatMessages, resolveProvider } from "@wrongmath/core";
import { loadEnv } from "@wrongmath/core/env";

import { envCandidates, getBatch } from "../../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 把模型回包变成能直接显示的一段人话。
 *
 * 正常情况下 chat() 已经不要求 JSON 了，但网关偶尔仍会按 json_object 回
 * {"answer": "…"}；这里再兜一层，别让家长看见原始 JSON。
 */
export function plainReply(raw: string): string {
  const text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced?.[1] ?? text).trim();
  if (!body.startsWith("{")) return body;

  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    for (const key of ["answer", "reply", "text", "content"]) {
      const value = parsed[key];
      if (typeof value === "string" && value.trim() !== "") return value.trim();
    }
  } catch {
    // 不是 JSON，原样返回
  }
  return body;
}

interface ChatBody {
  index?: unknown;
  messages?: unknown;
}

const MAX_TURNS = 20;

/**
 * 答案解析页的追问：带着题目与讲解上下文，问一句答一句。
 *
 * 不做流式（手机上一次性回一段更省事），也不落盘：对话是即时的，刷新就没了。
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  if (!/^[\w-]{1,64}$/.test(params.id)) {
    return NextResponse.json({ error: "非法批次 id" }, { status: 400 });
  }

  let body: ChatBody;
  try {
    body = (await request.json()) as ChatBody;
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }

  const index = body.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
    return NextResponse.json({ error: "index 必须是非负整数" }, { status: 400 });
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const history: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const item of rawMessages.slice(-MAX_TURNS)) {
    if (typeof item !== "object" || item === null) continue;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") continue;
    if (content.trim() === "") continue;
    history.push({ role, content: content.slice(0, 2000) });
  }

  if (history.length === 0) {
    return NextResponse.json({ error: "没有问题内容" }, { status: 400 });
  }

  const batch = await getBatch(params.id);
  if (batch === null) return NextResponse.json({ error: "批次不存在" }, { status: 404 });

  const question = batch.wrong[index];
  if (question === undefined) return NextResponse.json({ error: "题号超出范围" }, { status: 400 });

  // 部署形态不同，cwd 也不同：按候选路径挨个加载 .env
  for (const candidate of envCandidates()) loadEnv(candidate);

  const resolved = resolveProvider();
  if (!resolved.ok) return NextResponse.json({ error: resolved.reason }, { status: 500 });

  const client = new VlmClient({
    apiKey: resolved.value.apiKey,
    provider: resolved.value.preset.id,
    maxTokens: 2000,
    timeoutMs: 120_000,
  });

  const messages = buildChatMessages(question, batch.explanations?.[index] ?? null, history);

  try {
    const raw = await client.chat(messages);
    return NextResponse.json({ reply: plainReply(raw) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502 },
    );
  }
}
