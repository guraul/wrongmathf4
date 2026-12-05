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
