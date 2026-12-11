import { describe, expect, it } from "vitest";

import { MAX_UPLOAD_REQUEST_BYTES } from "@wrongmath/core/upload";

import { POST } from "../app/api/batches/route";

/**
 * 上传接口在 `request.formData()` 之前的 Content-Length 预检（issue #248）。
 *
 * 只构造 handler 真正用到的最小 Request：`headers` 与 `formData`。
 * 超限请求必须在 formData 被调用前返回，否则「不整份读进内存」仍然不成立。
 */
function fakeRequest(
  contentLength: string | null,
  formData: () => Promise<FormData>,
): Request {
  const headers = new Headers();
  if (contentLength !== null) headers.set("content-length", contentLength);
  return { headers, formData } as unknown as Request;
}

describe("POST /api/batches 解析前的请求体预检", () => {
  it("Content-Length 超限：不调用 formData，返回 413 与中文文案", async () => {
    let formDataCalls = 0;
    const response = await POST(
      fakeRequest(String(MAX_UPLOAD_REQUEST_BYTES + 1), async () => {
        formDataCalls += 1;
        throw new Error("超限请求不应进入 formData");
      }),
    );

    expect(formDataCalls).toBe(0);
    expect(response.status).toBe(413);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/请求体 .*超过上传请求上限/);
    expect(body.error).toMatch(/multipart 开销余量/);
  });

  it("超大但合法的 Content-Length：同样不调用 formData，返回 413", async () => {
    let formDataCalls = 0;
    const response = await POST(
      fakeRequest("10000000000000000", async () => {
        formDataCalls += 1;
        throw new Error("超限请求不应进入 formData");
      }),
    );

    expect(formDataCalls).toBe(0);
    expect(response.status).toBe(413);
  });

  it("无 Content-Length（chunked）：保持现有流程，照常调用 formData", async () => {
    let formDataCalls = 0;
    const response = await POST(
      fakeRequest(null, async () => {
        formDataCalls += 1;
        return new FormData();
      }),
    );

    expect(formDataCalls).toBe(1);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("没有收到图片");
  });

  it("未超限：保持现有流程，照常调用 formData", async () => {
    let formDataCalls = 0;
    const response = await POST(
      fakeRequest(String(MAX_UPLOAD_REQUEST_BYTES), async () => {
        formDataCalls += 1;
        return new FormData();
      }),
    );

    expect(formDataCalls).toBe(1);
    expect(response.status).toBe(400);
  });
});
