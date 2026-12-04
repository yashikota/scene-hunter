/**
 * AI のヒント生成。Workers AI の Qwen 3.8 27B を使い、無料枠を超えたら Qwen の公式 API に切り替える。
 *
 * 出典と確度（2026-10-17 に確認）:
 * - Workers AI: https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/
 *   モデル ID `@cf/qwen/qwen3.8-27b`。思考は chat_template_kwargs.enable_thinking=false で止める
 *   （2026-10-17 に 720p の JPEG で計測：reasoning_effort: 'low' でも推論トークンが約 330 出たが、
 *   止めると出力は 50〜90 トークンで、JSON は choices[0].message.content に入る。待ち時間の大半は
 *   Workers AI の待ち行列で、1 回 6.7〜78 秒とばらつく）。
 *   JSON モードは https://developers.cloudflare.com/workers-ai/features/json-mode/ の形
 *   （response_format.json_schema に素のスキーマ、応答は { response: {...} }）。
 *   画像部分の形と、無料枠超過のエラーの形はドキュメントに無く未確認。
 *   そのため isQuotaError は HTTP 429 と、メッセージの "neurons" / "4006" / "daily free allocation" で判定する。
 * - Qwen 公式 API: モデル ID `qwen3.8-27b`（https://help.aliyun.com/en/model-studio/qwen3-8-27b ）。
 *   OpenAI 互換（https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions ）で、
 *   画像は image_url の data URL、構造化出力は response_format.json_schema{name,strict,schema}、
 *   シンガポールの base URL は
 *   https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1（旧 dashscope-intl も可）。
 * - TODO(未確認): 公式 API で思考を止める enable_thinking: false（DashScope の OpenAI 互換の文書にある
 *   トップレベルの値）が qwen3.8-27b にも効くか。
 * - AI への呼び出しは同時に 1 本だけ。やり直しは前の呼び出しが終わってから。ai.run は途中で取り消せないので、
 *   1 回ごとの時間切れも設けない（打ち切って次を出すと、課金される呼び出しが並行して走るため）。
 * - TODO(未確認): ai.provider('qwen') が AI Gateway 経由でこの base URL に届くか。
 *   届かない場合は QWEN_BASE_URL を直接 fetch する形に変える（呼び出し側は変わらない）。
 */
import { isRecord, parseJson } from "../shared/guards";
import { LOCALE_NAMES } from "../shared/locales";
import type { HintTexts, Locale } from "../shared/locales";

export const HINT_MODEL = "@cf/qwen/qwen3.8-27b";
/** TODO(未確認): 公式 API 上の表記。help.aliyun.com の製品ページでは `qwen3.8-27b`。 */
export const QWEN_MODEL = "qwen3.8-27b";

export const HINT_SCHEMA = {
  type: "object",
  properties: { hints: { type: "array", items: { type: "string" }, minItems: 5, maxItems: 5 } },
  required: ["hints"],
} as const;

const LOCALE_ENGLISH_NAMES: Record<Locale, string> = {
  ja: "Japanese",
  en: "English",
  "zh-Hans": "Simplified Chinese",
  "zh-Hant": "Traditional Chinese",
  ko: "Korean",
  es: "Spanish",
  fr: "French",
  de: "German",
  "pt-BR": "Brazilian Portuguese",
  id: "Indonesian",
  vi: "Vietnamese",
};

const languageName = (l: Locale): string => LOCALE_ENGLISH_NAMES[l] ?? LOCALE_NAMES[l];

/**
 * 言語が 2 つ以上のときのスキーマ。ヒントごとに、全言語の文を 1 つのオブジェクトに入れさせる
 * （言語ごとに別々に作ると、内容と難しさが言語でずれて不公平になるため）。
 */
export function multiHintSchema(locales: readonly Locale[]) {
  const item = {
    type: "object",
    properties: Object.fromEntries(locales.map((l) => [l, { type: "string" }])),
    required: [...locales],
  };
  return {
    type: "object",
    properties: { hints: { type: "array", items: item, minItems: 5, maxItems: 5 } },
    required: ["hints"],
  };
}

/** 言語が 2 つ以上のときのプロンプト。先頭の言語で書かせ、残りの言語へ意味を変えずに訳させる。 */
export function buildMultiHintPrompt(locales: readonly Locale[]): string {
  const [base, ...rest] = locales;
  if (base === undefined) throw new Error("locales must not be empty");
  const keys = locales.map((l) => `"${l}" (${languageName(l)})`).join(", ");
  const example = `{${locales.map((l) => `"${l}": "..."`).join(", ")}}`;
  return [
    "You are the host of a photo-hunting game. Players will try to take a photo that matches the attached photo.",
    "The players speak different languages, so every player must get exactly the same hints in their own language.",
    `First write exactly 5 hints about the scene in the photo in ${languageName(base)}.`,
    "Hint 1 must be the vaguest, such as the general mood, colors or kind of object.",
    "Each following hint must be more specific than the previous one, and hint 5 must be the most concrete, describing what is in the frame and how it is arranged.",
    "Do not name the specific place where the photo was taken (a proper noun such as a shop, building or town) in hints 1 to 4. You may do so only in hint 5.",
    "Each hint is one short sentence. Do not number the hints.",
    `Then translate each hint faithfully into ${rest.map(languageName).join(", ")}. A translation must give exactly the same information as the original: do not add, drop or change any detail, and keep it equally vague or specific.`,
    `Each hint is an object whose keys are the language codes ${keys}.`,
    `Respond only with JSON of the form {"hints": [${example}, ... 5 items]}.`,
  ].join("\n");
}

export function buildHintPrompt(locale: Locale): string {
  const language = languageName(locale);
  return [
    "You are the host of a photo-hunting game. Players will try to take a photo that matches the attached photo.",
    `Write exactly 5 hints about the scene in the photo. Write them in ${language}.`,
    "Hint 1 must be the vaguest, such as the general mood, colors or kind of object.",
    "Each following hint must be more specific than the previous one, and hint 5 must be the most concrete, describing what is in the frame and how it is arranged.",
    "Do not name the specific place where the photo was taken (a proper noun such as a shop, building or town) in hints 1 to 4. You may do so only in hint 5.",
    "Each hint is one short sentence. Do not number the hints.",
    'Respond only with JSON of the form {"hints": ["...", "...", "...", "...", "..."]}.',
  ].join("\n");
}

export function isQuotaError(e: unknown): boolean {
  if (isRecord(e) && (e["status"] === 429 || e["statusCode"] === 429)) return true;
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return /neurons|\b4006\b|daily free allocation/i.test(msg);
}

export class HintGenerationError extends Error {}

type Messages = ReturnType<typeof messages>;
type JsonSchema = typeof HINT_SCHEMA | ReturnType<typeof multiHintSchema>;

/** Workers AI に渡す入力。 */
export interface WorkersAiInput {
  messages: Messages;
  response_format: { type: "json_schema"; json_schema: JsonSchema };
  chat_template_kwargs: { enable_thinking: boolean };
}

/** Qwen の公式 API（OpenAI 互換の chat completions）に送る本文。 */
export interface QwenBody {
  model: string;
  messages: Messages;
  response_format: {
    type: "json_schema";
    json_schema: { name: string; strict: boolean; schema: JsonSchema };
  };
  enable_thinking: boolean;
}

export interface HintDeps {
  ai: { run(model: string, input: WorkersAiInput): Promise<unknown> };
  qwen: (body: QwenBody) => Promise<unknown>;
  maxAttempts?: number;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function messages(image: Uint8Array, locales: readonly Locale[]) {
  const prompt = locales.length > 1 ? buildMultiHintPrompt(locales) : buildHintPrompt(locales[0]!);
  return [
    {
      role: "user",
      content: [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${toBase64(image)}` } },
      ],
    },
  ];
}

/** Workers AI の応答（{ response } か chat completion）と Qwen の応答から、hints の中身を取り出す。 */
function rawHints(result: unknown): unknown {
  if (!isRecord(result)) return undefined;
  let body = result["response"] ?? chatContent(result["choices"]);
  if (typeof body === "string") body = parseJson(body);
  return isRecord(body) ? body["hints"] : undefined;
}

/** chat completion の choices[0].message.content。 */
function chatContent(choices: unknown): unknown {
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  const message = isRecord(first) ? first["message"] : undefined;
  return isRecord(message) ? message["content"] : undefined;
}

const nonEmpty = (h: unknown): h is string => typeof h === "string" && h.trim() !== "";

/** 言語が 2 つ以上のとき：5 つのヒントそれぞれに、全言語の空でない文があること。 */
function extractMultiHints(result: unknown, locales: readonly Locale[]): HintTexts[] {
  const hints = rawHints(result);
  if (!Array.isArray(hints) || hints.length !== 5) throw new Error("hints must be 5 items");
  return hints.map((h: unknown) => {
    const o = isRecord(h) ? h : {};
    const texts: HintTexts = {};
    for (const l of locales) {
      const t = Object.hasOwn(o, l) ? o[l] : undefined;
      if (!nonEmpty(t)) throw new Error(`hint is missing ${l}`);
      texts[l] = t.trim();
    }
    return texts;
  });
}

/** 1 言語のとき：5 つの空でない文。 */
function extractHints(result: unknown): string[] {
  const hints = rawHints(result);
  if (!Array.isArray(hints) || hints.length !== 5 || !hints.every(nonEmpty)) {
    throw new Error("hints must be 5 non-empty strings");
  }
  return hints.map((h: string) => h.trim());
}

export interface GeneratedHints {
  /** locales の先頭の言語の 5 つのヒント。 */
  hints: string[];
  /** 言語が 2 つ以上のときだけ：ヒントごとの、全言語の文（同じ内容）。 */
  texts?: HintTexts[];
}

/**
 * locales（先頭がもとの言語、重なり無し、1 つ以上）の全言語で、同じ内容の 5 つのヒントを 1 回の呼び出しで作る。
 * 1 言語のときは今までと同じプロンプトとスキーマ。
 */
export async function generateHints(
  d: HintDeps,
  image: Uint8Array,
  locales: readonly Locale[],
): Promise<GeneratedHints> {
  if (locales.length === 0) throw new Error("locales must not be empty");
  const multi = locales.length > 1;
  const schema = multi ? multiHintSchema(locales) : HINT_SCHEMA;
  const attempts = d.maxAttempts ?? 3;
  let useQwen = false;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const msgs = messages(image, locales);
      const result = useQwen
        ? await d.qwen({
            model: QWEN_MODEL,
            messages: msgs,
            response_format: {
              type: "json_schema",
              json_schema: { name: "hints", strict: true, schema },
            },
            enable_thinking: false,
          })
        : await d.ai.run(HINT_MODEL, {
            messages: msgs,
            response_format: { type: "json_schema", json_schema: schema },
            chat_template_kwargs: { enable_thinking: false },
          });
      if (!multi) return { hints: extractHints(result) };
      const texts = extractMultiHints(result, locales);
      return { hints: texts.map((t) => t[locales[0]!]!), texts };
    } catch (e) {
      last = e;
      if (!useQwen && isQuotaError(e)) useQwen = true;
    }
  }
  throw new HintGenerationError("hint generation failed", { cause: last });
}
