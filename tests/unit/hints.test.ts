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
  planHints,
  MIDDLE_ASPECTS,
  type HintDeps,
  type QwenBody,
  type WorkersAiInput,
} from "../../src/server/hints";

const five = ["a", "b", "c", "d", "e"];
const ok = { response: { hints: five } };
/** 乱数がいつも 0 のときの作り方（嘘は 2 つ目）。 */
const zero = () => 0;
const plan = planHints(zero);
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
      random: zero,
    },
  };
}

describe("generateHints", () => {
  it("returns 5 hints", async () => {
    const { d } = fakes([ok]);
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five, lie: 1 });
  });

  it("accepts a chat-completion shaped result with JSON text", async () => {
    const { d } = fakes([{ choices: [{ message: { content: JSON.stringify({ hints: five }) } }] }]);
    expect(await generateHints(d, img, ["en"])).toEqual({ hints: five, lie: 1 });
  });

  it("retries when the first result has 4 hints", async () => {
    const { d, calls } = fakes([{ response: { hints: five.slice(0, 4) } }, ok]);
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five, lie: 1 });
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
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five, lie: 1 });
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
      random: zero,
    };
    expect(await generateHints(d, img, ["ja"])).toEqual({ hints: five, lie: 1 });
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
    expect(buildHintPrompt("ko", plan)).toContain("Korean");
    expect(buildHintPrompt("ja", plan)).toContain("Japanese");
  });
});

describe("request bodies", () => {
  const dataUrl = "data:image/jpeg;base64,AQID";

  it("sends the Workers AI input", async () => {
    let got: { m: string; i: WorkersAiInput } | undefined;
    const d: HintDeps = {
      ai: { run: async (m, i) => ((got = { m, i }), ok) },
      qwen: async () => ok,
      random: zero,
    };
    await generateHints(d, img, ["ko"]);
    if (!got) throw new Error("Workers AI was not called");
    expect(got.m).toBe(HINT_MODEL);
    // 思考を止める（推論トークンを出さない）。reasoning_effort は送らない
    expect(got.i.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(got.i).not.toHaveProperty("reasoning_effort");
    expect(got.i.response_format).toEqual({ type: "json_schema", json_schema: HINT_SCHEMA });
    expect(got.i.messages[0]?.content).toEqual([
      { type: "text", text: buildHintPrompt("ko", plan) },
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
      random: zero,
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
      { type: "text", text: buildHintPrompt("ko", plan) },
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
      random: zero,
    };
    await generateHints(d, img, ["ja", "en"]);
    if (!got) throw new Error("Workers AI was not called");
    expect(got.response_format.json_schema).toEqual(multiHintSchema(["ja", "en"]));
    expect(multiHintSchema(["ja", "en"]).properties.hints.items.required).toEqual(["ja", "en"]);
    expect(got.messages[0]?.content[0]).toEqual({
      type: "text",
      text: buildMultiHintPrompt(["ja", "en"], plan),
    });
    const prompt = buildMultiHintPrompt(["ja", "en"], plan);
    expect(prompt).toContain("in Japanese");
    expect(prompt).toContain("translate each hint faithfully into English");
  });

  it("言語が空なら呼び出さない", async () => {
    const { d, calls } = fakes([multi]);
    await expect(generateHints(d, img, [])).rejects.toThrow("locales must not be empty");
    expect(calls.ai).toBe(0);
  });
});

describe("嘘のヒントと、ヒントごとに書くこと", () => {
  it("嘘は 2〜5 つ目のどれか 1 つで、最初のヒントは嘘にしない", () => {
    const lies = [0, 0.25, 0.5, 0.75, 0.999].map((r) => planHints(() => r).lie);
    expect(lies).toEqual([1, 2, 3, 4, 4]);
  });

  it("5 つとも違うことを書かせ、間の 3 つは一覧から選ぶ", () => {
    for (const r of [0, 0.3, 0.6, 0.999]) {
      const { aspects } = planHints(() => r);
      expect(aspects).toHaveLength(5);
      expect(new Set(aspects).size).toBe(5);
      for (const a of aspects.slice(1, 4)) expect(MIDDLE_ASPECTS).toContain(a);
    }
  });

  it("プロンプトに、嘘の番号とヒントごとの書くことを入れる（言語の数によらない）", () => {
    const p = { lie: 3, aspects: ["A1", "A2", "A3", "A4", "A5"] };
    for (const prompt of [buildHintPrompt("ja", p), buildMultiHintPrompt(["ja", "en"], p)]) {
      expect(prompt).toContain("Hint 4 must be a lie");
      expect(prompt).toContain("All hints other than hint 4 must be true");
      expect(prompt).toContain("- Hint 1: A1.");
      expect(prompt).toContain("- Hint 5: A5.");
    }
  });

  it("やり直しでも、嘘の番号とプロンプトを変えない", async () => {
    const prompts: unknown[] = [];
    const d: HintDeps = {
      ai: {
        run: async (_m, i) => {
          prompts.push(i.messages[0]?.content[0]);
          return prompts.length === 1 ? { response: {} } : ok;
        },
      },
      qwen: async () => ok,
    };
    const { lie } = await generateHints(d, img, ["ja"]);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toEqual(prompts[0]);
    expect(JSON.stringify(prompts[0])).toContain(`Hint ${lie + 1} must be a lie`);
  });
});
