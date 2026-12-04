// 言語と、その言語で使うフォント（src/client/ui/fonts.ts と同じ表）。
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

export const isLocale = (x: string): x is Locale => LOCALES.some((l) => l === x);

type FontSet = { display: string; displayWeight: number; body: string; css2: string };

const latin: FontSet = {
  display: "Mochiy Pop One",
  displayWeight: 400,
  body: "M PLUS Rounded 1c",
  css2: "family=Mochiy+Pop+One&family=M+PLUS+Rounded+1c:wght@400;700;800",
};

export const FONTS: Record<Locale, FontSet> = {
  ja: latin,
  en: latin,
  es: latin,
  fr: latin,
  de: latin,
  "pt-BR": latin,
  id: latin,
  vi: {
    display: "M PLUS Rounded 1c",
    displayWeight: 800,
    body: "M PLUS Rounded 1c",
    css2: "family=M+PLUS+Rounded+1c:wght@400;700;800",
  },
  ko: {
    display: "Jua",
    displayWeight: 400,
    body: "Gowun Dodum",
    css2: "family=Jua&family=Gowun+Dodum",
  },
  "zh-Hans": {
    display: "ZCOOL KuaiLe",
    displayWeight: 400,
    body: "Noto Sans SC",
    css2: "family=ZCOOL+KuaiLe&family=Noto+Sans+SC:wght@400;700",
  },
  "zh-Hant": {
    display: "Chiron GoRound TC",
    displayWeight: 700,
    body: "Chiron GoRound TC",
    css2: "family=Chiron+GoRound+TC:wght@400;700",
  },
};
