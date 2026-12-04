// scripts/ から Node でそのまま読むので、このファイルはほかのモジュールを import しない。

export const LOCALES = [
  "ja",
  "en",
  "zh-Hans",
  "zh-Hant",
  "ko",
  "es",
  "fr",
  "de",
  "pt-BR",
  "id",
  "vi",
] as const;
export type Locale = (typeof LOCALES)[number];

export const LOCALE_NAMES: Record<Locale, string> = {
  ja: "日本語",
  en: "English",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
  ko: "한국어",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  "pt-BR": "Português (Brasil)",
  id: "Bahasa Indonesia",
  vi: "Tiếng Việt",
};

export function isLocale(x: unknown): x is Locale {
  return LOCALES.some((l) => l === x);
}

const HANS_REGIONS = new Set(["CN", "SG"]);
const HANT_REGIONS = new Set(["TW", "HK", "MO"]);

function matchOne(tag: string): Locale | undefined {
  const parts = tag.split(/[-_]/);
  const lang = parts[0]?.toLowerCase() ?? "";
  const rest = parts.slice(1);

  const exact = LOCALES.find((l) => l.toLowerCase() === tag.replace("_", "-").toLowerCase());
  if (exact) return exact;

  if (lang === "zh") {
    const script = rest.find((p) => /^(hans|hant)$/i.test(p))?.toLowerCase();
    if (script === "hant") return "zh-Hant";
    if (script === "hans") return "zh-Hans";
    const region = rest.find((p) => /^[a-z]{2}$/i.test(p))?.toUpperCase();
    if (region && HANT_REGIONS.has(region)) return "zh-Hant";
    if (region && HANS_REGIONS.has(region)) return "zh-Hans";
    return "zh-Hans";
  }
  if (lang === "pt") return "pt-BR";
  return LOCALES.find((l) => l === lang);
}

/** ブラウザの言語設定（優先順）から、対応言語の中で最も近いものを選ぶ。無ければ英語。 */
export function matchLocale(prefs: readonly string[]): Locale {
  for (const tag of prefs) {
    const hit = matchOne(tag);
    if (hit) return hit;
  }
  return "en";
}

/** 1 つのヒントの、言語ごとの文（キーは Locale）。 */
export type HintTexts = Partial<Record<Locale, string>>;

/**
 * 画面に出すヒント。言語ごとの文に自分の言語があればそれ、無ければ hints（ゲームの言語一覧の先頭の言語）。
 * 途中から来た人の言語はヒントを作った後なので、先頭の言語で出す。
 */
export function localizedHints(
  hints: readonly string[],
  texts: readonly Readonly<Partial<Record<string, string>>>[] | undefined,
  locale: Locale,
): string[] {
  return hints.map((h, i) => {
    const t = texts?.[i];
    return t && Object.hasOwn(t, locale) && t[locale] ? t[locale] : h;
  });
}

/** 重なりを除いた言語の一覧（最初に出た順）。 */
export function uniqueLocales(locales: readonly (Locale | undefined)[]): Locale[] {
  return [...new Set(locales.filter((l): l is Locale => l !== undefined && isLocale(l)))];
}
