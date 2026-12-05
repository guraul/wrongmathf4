/**
 * 把模型回包变成能直接显示的一段人话。
 *
 * 正常情况下 chat() 已经不要求 JSON 了，但网关偶尔仍会按 json_object 回
 * {"answer": "…"}；这里再兜一层，别让家长看见原始 JSON。
 */
export function plainReply(raw: string): string {
  const text = raw.trim();
  // 只在「整段被围栏包住」时解包：正文中部的行内代码围栏不能当外壳，否则围栏外的正文会被丢掉
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)```$/);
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
