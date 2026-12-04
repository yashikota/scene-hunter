// すべての言語の紹介動画を書き出す（out/promo-{言語}-{wide|tall}.mp4）。
// 先に node scripts/capture-clips.mjs で画面の動画を撮っておく。
// SH_LOCALES=ja,en で言語を、SH_SHAPES=wide で形をしぼれる。書き出し済みの動画は飛ばす（SH_FORCE=1 で作り直す）。
// Remotion の Chrome を落とせない環境では REMOTION_CHROME に Chromium の場所を入れる。
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "out");
const LOCALES = process.env.SH_LOCALES?.split(",") ?? [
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
];
const SHAPES = process.env.SH_SHAPES?.split(",") ?? ["wide", "tall"];
const browserExecutable = process.env.REMOTION_CHROME ?? null;

mkdirSync(OUT, { recursive: true });
const serveUrl = await bundle({ entryPoint: join(HERE, "..", "src", "index.ts") });
for (const locale of LOCALES) {
  for (const shape of SHAPES) {
    const id = `promo-${locale}-${shape}`;
    const inputProps = { locale, voice: null };
    const composition = await selectComposition({ serveUrl, id, inputProps, browserExecutable });
    const outputLocation = join(OUT, `${id}.mp4`);
    if (existsSync(outputLocation) && !process.env.SH_FORCE) continue;
    const started = Date.now();
    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      crf: 20,
      outputLocation: `${outputLocation}.part.mp4`,
      inputProps,
      browserExecutable,
      imageFormat: "jpeg",
      jpegQuality: 92,
    });
    renameSync(`${outputLocation}.part.mp4`, outputLocation);
    console.log(id, `${Math.round((Date.now() - started) / 1000)}s`);
  }
}
