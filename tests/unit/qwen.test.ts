import { describe, expect, it } from "vite-plus/test";
import { createQwen, QWEN_DEFAULT_BASE_URL } from "../../src/server/qwen";
import type { QwenBody } from "../../src/server/hints";

const body: QwenBody = {
  model: "qwen3.8-27b",
  messages: [],
  response_format: {
    type: "json_schema",
    json_schema: {
      name: "hints",
      strict: true,
      schema: {
        type: "object",
        properties: {
          hints: { type: "array", items: { type: "string" }, minItems: 5, maxItems: 5 },
        },
        required: ["hints"],
      },
    },
  },
  enable_thinking: false,
};

function recorder(status: number, json: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const f: typeof fetch = async (input, init) => {
    calls.push({
      url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      init,
    });
    return Response.json(json, { status });
  };
  return { f, calls };
}

describe("createQwen", () => {
  it("既定の入口の /chat/completions に Bearer で JSON を送り、応答の JSON を返す", async () => {
    const { f, calls } = recorder(200, { choices: [] });
    const qwen = createQwen({ apiKey: "k", fetch: f });
    expect(await qwen(body)).toEqual({ choices: [] });
    expect(calls[0]?.url).toBe(`${QWEN_DEFAULT_BASE_URL}/chat/completions`);
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer k");
    expect(calls[0]?.init?.body).toBe(JSON.stringify(body));
  });

  it("QWEN_BASE_URL があればそちら（末尾の / は除く）", async () => {
    const { f, calls } = recorder(200, {});
    await createQwen({ apiKey: "k", baseUrl: "https://ws.example/v1/", fetch: f })(body);
    expect(calls[0]?.url).toBe("https://ws.example/v1/chat/completions");
  });

  it("キーが無ければ呼ばずに失敗し、2xx 以外は状態付きで失敗する", async () => {
    const { f, calls } = recorder(429, {});
    await expect(createQwen({ apiKey: undefined, fetch: f })(body)).rejects.toThrow("QWEN_API_KEY");
    expect(calls).toHaveLength(0);
    await expect(createQwen({ apiKey: "k", fetch: f })(body)).rejects.toMatchObject({
      status: 429,
    });
  });
});
