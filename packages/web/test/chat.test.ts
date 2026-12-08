import { describe, expect, it } from "vitest";

import { plainReply } from "../lib/chat";

/**
 * 追问回包的防御性解析（issue #153）。
 *
 * 正常情况下 chat() 不带 response_format，回包就是一段人话；
 * 但网关偶尔仍按 json_object 回 {"answer": …}，或给整段套代码围栏，
 * 这里保证家长永远看不到原始 JSON/围栏。
 */
describe("追问回包解析", () => {
  it("裸 JSON 的 answer 被解析成正文", () => {
    expect(plainReply('{"answer":"0 在小学阶段不谈因数。"}')).toBe("0 在小学阶段不谈因数。");
  });

  it("带代码围栏的 JSON 也能解包", () => {
    expect(plainReply('```json\n{"answer":"先算括号里的。"}\n```')).toBe("先算括号里的。");
  });

  it("纯文本原样返回", () => {
    expect(plainReply("先算括号里的，再算乘除。")).toBe("先算括号里的，再算乘除。");
  });

  it("正文中部的行内围栏不被当成外壳", () => {
    const text = "可以这样写：\n```\n3 + 4\n```\n然后再算下一步。";
    expect(plainReply(text)).toBe(text);
  });

  it("不是合法 JSON 时原样返回", () => {
    expect(plainReply("{这不是 json}")).toBe("{这不是 json}");
  });

  it("JSON 里没有可用字段时原样返回", () => {
    expect(plainReply('{"foo":"bar"}')).toBe('{"foo":"bar"}');
  });

  it("answer 为空串时回退到原 JSON（不让气泡空白）", () => {
    expect(plainReply('{"answer":"   "}')).toBe('{"answer":"   "}');
  });

  it("reply / text / content 三个键都认", () => {
    expect(plainReply('{"reply":"甲"}')).toBe("甲");
    expect(plainReply('{"text":"乙"}')).toBe("乙");
    expect(plainReply('{"content":"丙"}')).toBe("丙");
  });
});
