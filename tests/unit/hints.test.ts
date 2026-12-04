import { describe, expect, it } from "vite-plus/test";
import {
  buildHintPrompt,
  buildMultiHintPrompt,
  multiHintSchema,
  generateHints,
  HINT_MODEL,
  HINT_SCHEMA,
  HintGenerationError,
  isQuotaError,
  QWEN_MODEL,
  type HintDeps,
  type QwenBody,
  type WorkersAiInput,
} from "../../src/server/hints";

const five = ["a", "b", "c", "d", "e"];
const ok = { response: { hints: five } };
const img = new Uint8Array([1, 2, 3]);

function fakes(aiResults: unknown[], qwenResults: unknown[] = []) {
  const calls = { ai: 0, qwen: 0 };
  const next = (list: unknown[], k: "ai" | "qwen") => async () => {
    const r = list[calls[k]++];
    if (r instanceof Error) throw r;
    return r;
  };
  return {
    calls,
    d: {
      ai: { run: next(aiResults, "ai") },
      qwen: next(qwenResults, "qwen"),
    },
  };
}

describe("generateHints", () => {
  it("returns 5 hints", async () => {
    const { d } = fakes([ok]);
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five });
  });

  it("accepts a chat-completion shaped result with JSON text", async () => {
    const { d } = fakes([{ choices: [{ message: { content: JSON.stringify({ hints: five }) } }] }]);
    expect(await generateHints(d, img, ["en"])).toEqual({ hints: five });
  });

  it("retries when the first result has 4 hints", async () => {
    const { d, calls } = fakes([{ response: { hints: five.slice(0, 4) } }, ok]);
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five });
    expect(calls.ai).toBe(2);
  });

  it("retries on empty strings", async () => {
    const { d, calls } = fakes([{ response: { hints: ["a", "", "c", "d", "e"] } }, ok]);
    await generateHints(d, img, ["ja"]);
    expect(calls.ai).toBe(2);
  });

  it("switches to qwen after a quota error and never calls ai again", async () => {
    const { d, calls } = fakes(
      [new Error("4006: you have used up your daily free allocation of 10,000 neurons")],
      [{ choices: [{ message: { content: JSON.stringify({ hints: five }) } }] }],
    );
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five });
    expect(calls).toEqual({ ai: 1, qwen: 1 });
  });

  it("throws when every attempt fails", async () => {
    const { d, calls } = fakes([new Error("x"), { response: {} }, "oops"]);
    await expect(generateHints(d, img, ["ja"])).rejects.toThrow(HintGenerationError);
    expect(calls.ai).toBe(3);
  });
});

describe("AI への呼び出しは同時に 1 本", () => {
  it("前の呼び出しが終わるまで次を出さない", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const results: unknown[] = [{ response: {} }, new Error("x"), ok];
    const d = {
      ai: {
        run: async () => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 5));
          inFlight--;
          const r = results.shift();
          if (r instanceof Error) throw r;
          return r;
        },
      },
      qwen: async () => ok,
    };
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five });
    expect(maxInFlight).toBe(1);
  });
});

describe("isQuotaError", () => {
  it("detects 429 and known messages", () => {
    expect(isQuotaError({ status: 429 })).toBe(true);
    expect(isQuotaError(new Error("exceeded neurons"))).toBe(true);
    expect(isQuotaError(new Error("network down"))).toBe(false);
    expect(isQuotaError(undefined)).toBe(false);
    expect(isQuotaError(new Error("took 14006 ms"))).toBe(false);
    expect(isQuotaError(new Error("error 4006"))).toBe(true);
  });
});

describe("buildHintPrompt", () => {
  it("names the language in English", () => {
    expect(buildHintPrompt("ko")).toContain("Korean");
    expect(buildHintPrompt("ja")).toContain("Japanese");
  });
});

describe("request bodies", () => {
  const dataUrl = "data:image/jpeg;base64,AQID";

  it("sends the Workers AI input", async () => {
    let got: { m: string; i: WorkersAiInput } | undefined;
    const d: HintDeps = {
      ai: { run: async (m, i) => ((got = { m, i }), ok) },
      qwen: async () => ok,
    };
    await generateHints(d, img, ["ko"]);
    if (!got) throw new Error("Workers AI was not called");
    expect(got.m).toBe(HINT_MODEL);
    // 思考を止める（推論トークンを出さない）。reasoning_effort は送らない
    expect(got.i.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(got.i).not.toHaveProperty("reasoning_effort");
    expect(got.i.response_format).toEqual({ type: "json_schema", json_schema: HINT_SCHEMA });
    expect(got.i.messages[0]?.content).toEqual([
      { type: "text", text: buildHintPrompt("ko") },
      { type: "image_url", image_url: { url: dataUrl } },
    ]);
  });

  it("sends the Qwen API body", async () => {
    let got: QwenBody | undefined;
    const d: HintDeps = {
      ai: {
        run: async () => {
          throw Object.assign(new Error("x"), { status: 429 });
        },
      },
      qwen: async (b) => ((got = b), ok),
    };
    await generateHints(d, img, ["ko"]);
    if (!got) throw new Error("Qwen was not called");
    expect(got.model).toBe(QWEN_MODEL);
    expect(got.enable_thinking).toBe(false);
    expect(got).not.toHaveProperty("reasoning_effort");
    expect(got.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "hints", strict: true, schema: HINT_SCHEMA },
    });
    expect(got.messages[0]?.content).toEqual([
      { type: "text", text: buildHintPrompt("ko") },
      { type: "image_url", image_url: { url: dataUrl } },
    ]);
  });
});

describe("複数の言語のヒント", () => {
  const row = (i: number) => ({ ja: `ja${i}`, en: `en${i}`, ko: `ko${i}` });
  const multi = { response: { hints: [1, 2, 3, 4, 5].map(row) } };

  it("1 回の呼び出しで全言語を作り、hints は先頭の言語にする", async () => {
    const { d, calls } = fakes([multi]);
    const r = await generateHints(d, img, ["ja", "en", "ko"]);
    expect(calls.ai).toBe(1);
    expect(r.hints).toEqual(["ja1", "ja2", "ja3", "ja4", "ja5"]);
    expect(r.texts).toEqual([1, 2, 3, 4, 5].map(row));
  });

  it("どれかのヒントに言語が欠けていたら、やり直す", async () => {
    const broken = {
      response: { hints: [1, 2, 3, 4, 5].map((i) => (i === 3 ? { ja: "x", en: "y" } : row(i))) },
    };
    const { d, calls } = fakes([broken, multi]);
    const r = await generateHints(d, img, ["ja", "en", "ko"]);
    expect(calls.ai).toBe(2);
    expect(r.texts?.[2]).toEqual(row(3));
  });

  it("一覧に無い言語は返さない", async () => {
    const { d } = fakes([multi]);
    const r = await generateHints(d, img, ["en", "ja"]);
    expect(r.hints[0]).toBe("en1");
    expect(r.texts?.[0]).toEqual({ en: "en1", ja: "ja1" });
  });

  it("スキーマは全言語を必須にし、プロンプトは先頭の言語から訳させる", async () => {
    let got: WorkersAiInput | undefined;
    const d: HintDeps = {
      ai: { run: async (_m, i) => ((got = i), multi) },
      qwen: async () => multi,
    };
    await generateHints(d, img, ["ja", "en"]);
    if (!got) throw new Error("Workers AI was not called");
    expect(got.response_format.json_schema).toEqual(multiHintSchema(["ja", "en"]));
    expect(multiHintSchema(["ja", "en"]).properties.hints.items.required).toEqual(["ja", "en"]);
    expect(got.messages[0]?.content[0]).toEqual({
      type: "text",
      text: buildMultiHintPrompt(["ja", "en"]),
    });
    const prompt = buildMultiHintPrompt(["ja", "en"]);
    expect(prompt).toContain("in Japanese");
    expect(prompt).toContain("translate each hint faithfully into English");
  });

  it("言語が空なら呼び出さない", async () => {
    const { d, calls } = fakes([multi]);
    await expect(generateHints(d, img, [])).rejects.toThrow("locales must not be empty");
    expect(calls.ai).toBe(0);
  });
});
