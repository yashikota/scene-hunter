// 日本語と中国語の文を BudouX で文節に分け、文節の切れ目でだけ折り返す（アプリの src/client/ui/Phrase.tsx と同じ考え方）。
import {
  loadDefaultJapaneseParser,
  loadDefaultSimplifiedChineseParser,
  loadDefaultTraditionalChineseParser,
} from "budoux";
import { Fragment } from "react";
import type { Locale } from "./locales";

const ja = loadDefaultJapaneseParser();
const hans = loadDefaultSimplifiedChineseParser();
const hant = loadDefaultTraditionalChineseParser();
const PARSERS: Partial<Record<Locale, (t: string) => string[]>> = {
  ja: (t) => ja.parse(t),
  "zh-Hans": (t) => hans.parse(t),
  "zh-Hant": (t) => hant.parse(t),
};

export function Phrase({ locale, children }: { locale: Locale; children: string }) {
  const parse = PARSERS[locale];
  if (!parse) return <>{children}</>;
  return (
    <>
      {parse(children).map((chunk, i, all) => {
        // 文節の境目の空白はふつうの空白（そこで折り返せる）にし、文節の中の空白
        // （「1 回 100 点」など）では折り返さない
        const space = i > 0 && (chunk.startsWith(" ") || all[i - 1]?.endsWith(" "));
        return (
          <Fragment key={i}>
            {i > 0 && (space ? " " : <wbr />)}
            {chunk.trim().replaceAll(" ", "\u00a0")}
          </Fragment>
        );
      })}
    </>
  );
}
