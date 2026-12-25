/**
 * AI のヒント生成。Workers AI の Qwen 3.8 27B を使い、無料枠を超えたら Qwen の公式 API（void の ai.provider('qwen')）に切り替える。
 *
 * 出典（2026-12-04 に確かめた）:
 * - Workers AI: https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/
 *   モデル ID `@cf/qwen/qwen3.8-27b`。思考は chat_template_kwargs.enable_thinking=false で止める
 *   （2026-10-17 に 720p の JPEG で計測：reasoning_effort: 'low' でも推論トークンが約 330 出たが、
 *   止めると出力は 50〜90 トークンで、JSON は choices[0].message.content に入る。待ち時間の大半は
 *   Workers AI の待ち行列で、1 回 6.7〜78 秒とばらつく）。
 *   JSON モードは https://developers.cloudflare.com/workers-ai/features/json-mode/ の形
 *   （response_format.json_schema に素のスキーマ、応答は { response: {...} }）。
 *   無料枠を超えたときのエラーの形は文書に無いので、isQuotaError は HTTP 429 と、
 *   メッセージの "neurons" / "4006" / "daily free allocation" のどれかで判定する。
 * - Qwen 公式 API: モデル ID `qwen3.8-27b`（https://help.aliyun.com/en/model-studio/deep-thinking の
 *   ハイブリッドのモデルの一覧にある）。思考は本文の一番上の enable_thinking: false で止める（同じ文書。
 *   OpenAI の SDK では extra_body に入れるが、HTTP の本文では一番上になる）。
 *   画像は image_url の data URL、構造化出力は response_format.json_schema{name,strict,schema}
 *   （https://help.aliyun.com/en/model-studio/qwen-api-via-openai-chat-completions ）。
 * - 5 つのうち 1 つは嘘のヒントにする。どれを嘘にするかと、どのヒントで何を書くかは AI に任せず、ここで決めて
 *   プロンプトに書く（AI に選ばせると、いつも同じ番号や同じ書き方に寄りやすいため）。
 * - AI への呼び出しは同時に 1 本だけ。やり直しは前の呼び出しが終わってから。ai.run は途中で取り消せないので、
 *   1 回ごとの時間切れも設けない（打ち切って次を出すと、課金される呼び出しが並行して走るため）。
 */
import { isRecord, parseJson } from "../shared/guards";
import { LOCALE_NAMES } from "../shared/locales";
import type { HintTexts, Locale } from "../shared/locales";

export const HINT_MODEL = "@cf/qwen/qwen3.8-27b";
/** Qwen 公式 API のモデル ID。 */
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

const HINT_COUNT = 5;

/** 最初と最後のヒントに書くこと。最初は雰囲気だけ、最後は何がどう写っているか。 */
const FIRST_ASPECT = "the overall mood and the light";
const LAST_ASPECT =
  "what the main subject is and how the shot is composed (camera angle, distance and position in the frame)";
/**
 * 間の 3 つのヒントに書くこと。ここから 1 回ごとに 3 つを選ぶ。物が 1 つしか写っていない写真でも、
 * 5 つが同じ物の言い換えにならないように、見るところをヒントごとに変える。
 */
export const MIDDLE_ASPECTS = [
  "the main colors and where they appear",
  "the material and surface texture",
  "the shape, size or pattern",
  "what the main subject is used for, or when people come across it",
  "the background and what is around the main subject",
  "the kind of spot where it would be found (high or low, indoors or outdoors, against a wall and so on)",
] as const;

/** 1 回分のヒントの作り方。 */
export interface HintPlan {
  /** 嘘にするヒントの index。 */
  lie: number;
  /** ヒントごとの、書くこと（5 つ）。 */
  aspects: readonly string[];
}

/**
 * 嘘の番号と、ヒントごとの書くことを決める。最初のヒントは嘘にしない
 * （次のヒントまでの 30 秒は手がかりがそれしか無く、全員が違う方へ探しに行ってしまうため）。
 */
export function planHints(random: () => number = Math.random): HintPlan {
  const pool: string[] = [...MIDDLE_ASPECTS];
  const middle = Array.from({ length: HINT_COUNT - 2 }, () =>
    pool.splice(Math.floor(random() * pool.length), 1),
  ).flat();
  return {
    lie: 1 + Math.floor(random() * (HINT_COUNT - 1)),
    aspects: [FIRST_ASPECT, ...middle, LAST_ASPECT],
  };
}

/** ヒントの中身の決まり（言語の数によらず同じ）。 */
function contentRules({ lie, aspects }: HintPlan): string[] {
  const no = lie + 1;
  return [
    "Hint 1 must be the vaguest. Each following hint must be more specific than the previous one, and hint 5 must be the most concrete.",
    "Each hint must be about a different aspect of the photo:",
    ...aspects.map((a, i) => `- Hint ${i + 1}: ${a}.`),
    "Never repeat or rephrase information from another hint. This matters most when the photo shows only a single object: do not keep describing the object as a whole, but look closely at the aspect given for each hint.",
    "Do not say what the main subject is in hints 1 to 4.",
    `Hint ${no} must be a lie: a statement about its aspect that is clearly false for this photo. Make it believable and just as specific as a true hint in its place would be, and change something a player can check by looking, not a tiny detail. Write it in the same tone as the others and never reveal that it is false.`,
    `All hints other than hint ${no} must be true.`,
    "Do not name the specific place where the photo was taken (a proper noun such as a shop, building or town) in hints 1 to 4. You may do so only in hint 5.",
    "Each hint is one short sentence. Do not number the hints.",
  ];
}

/** 言語が 2 つ以上のときのプロンプト。先頭の言語で書かせ、残りの言語へ意味を変えずに訳させる。 */
export function buildMultiHintPrompt(locales: readonly Locale[], plan: HintPlan): string {
  const [base, ...rest] = locales;
  if (base === undefined) throw new Error("locales must not be empty");
  const keys = locales.map((l) => `"${l}" (${languageName(l)})`).join(", ");
  const example = `{${locales.map((l) => `"${l}": "..."`).join(", ")}}`;
  return [
    "You are the host of a photo-hunting game. Players will try to take a photo that matches the attached photo.",
    "The players speak different languages, so every player must get exactly the same hints in their own language.",
    `First write exactly 5 hints about the scene in the photo in ${languageName(base)}.`,
    ...contentRules(plan),
    `Then translate each hint faithfully into ${rest.map(languageName).join(", ")}. A translation must give exactly the same information as the original: do not add, drop or change any detail, and keep it equally vague or specific. This includes the lie: keep it false in the same way in every language.`,
    `Each hint is an object whose keys are the language codes ${keys}.`,
    `Respond only with JSON of the form {"hints": [${example}, ... 5 items]}.`,
  ].join("\n");
}

export function buildHintPrompt(locale: Locale, plan: HintPlan): string {
  const language = languageName(locale);
  return [
    "You are the host of a photo-hunting game. Players will try to take a photo that matches the attached photo.",
    `Write exactly 5 hints about the scene in the photo. Write them in ${language}.`,
    ...contentRules(plan),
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
  /** 0 以上 1 未満の乱数（テストで差し替える）。 */
  random?: () => number;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function messages(image: Uint8Array, locales: readonly Locale[], plan: HintPlan) {
  const prompt =
    locales.length > 1 ? buildMultiHintPrompt(locales, plan) : buildHintPrompt(locales[0]!, plan);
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
  /** 嘘のヒントの index。 */
  lie: number;
}

/**
 * locales（先頭がもとの言語、重なり無し、1 つ以上）の全言語で、同じ内容の 5 つのヒントを 1 回の呼び出しで作る。
 * 嘘の番号と書くことは最初に 1 回だけ決め、やり直しでも変えない。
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
  const plan = planHints(d.random);
  let useQwen = false;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const msgs = messages(image, locales, plan);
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
      if (!multi) return { hints: extractHints(result), lie: plan.lie };
      const texts = extractMultiHints(result, locales);
      return { hints: texts.map((t) => t[locales[0]!]!), texts, lie: plan.lie };
    } catch (e) {
      last = e;
      if (!useQwen && isQuotaError(e)) useQwen = true;
    }
  }
  throw new HintGenerationError("hint generation failed", { cause: last });
}
