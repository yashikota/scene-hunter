// 台本（src/script.ts の line）を Google Cloud Text-to-Speech で読み上げ、
// public/voice/{言語}/{場面}.mp3 と、その長さの manifest.json を作る。
// 動画（src/Root.tsx）は manifest.json があれば、声を入れて場面の長さを声に合わせる。
//
//   GOOGLE_TTS_API_KEY=... node scripts/tts.ts         （SH_LOCALES=ja,en で言語をしぼれる）
//
// 声は VOICES で言語ごとに選ぶ。SH_VOICE_ja=ja-JP-Chirp3-HD-Kore のように環境変数でも変えられる。
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isLocale, type Locale } from "../src/locales.ts";
import { SCENE_IDS, SCRIPTS, type SceneId } from "../src/script.ts";

const KEY = process.env.GOOGLE_TTS_API_KEY;
if (!KEY) {
  console.error("GOOGLE_TTS_API_KEY がありません");
  process.exit(1);
}
const HERE = dirname(fileURLToPath(import.meta.url));
const VOICE_DIR = join(HERE, "..", "public", "voice");

/** 言語ごとの声（languageCode と name）。Chirp 3 HD が無い言語は別の声にする。 */
const VOICES: Record<Locale, readonly [languageCode: string, name: string]> = {
  ja: ["ja-JP", "ja-JP-Chirp3-HD-Leda"],
  en: ["en-US", "en-US-Chirp3-HD-Leda"],
  "zh-Hans": ["cmn-CN", "cmn-CN-Chirp3-HD-Leda"],
  "zh-Hant": ["cmn-TW", "cmn-TW-Wavenet-A"],
  ko: ["ko-KR", "ko-KR-Chirp3-HD-Leda"],
  es: ["es-ES", "es-ES-Chirp3-HD-Leda"],
  fr: ["fr-FR", "fr-FR-Chirp3-HD-Leda"],
  de: ["de-DE", "de-DE-Chirp3-HD-Leda"],
  "pt-BR": ["pt-BR", "pt-BR-Chirp3-HD-Leda"],
  id: ["id-ID", "id-ID-Chirp3-HD-Leda"],
  vi: ["vi-VN", "vi-VN-Chirp3-HD-Leda"],
};
const LOCALES: readonly Locale[] = (
  process.env.SH_LOCALES?.split(",") ?? Object.keys(VOICES)
).filter(isLocale);

for (const locale of LOCALES) {
  const [languageCode, defaultName] = VOICES[locale];
  const name = process.env[`SH_VOICE_${locale.replace("-", "_")}`] ?? defaultName;
  const dir = join(VOICE_DIR, locale);
  mkdirSync(dir, { recursive: true });
  const manifest: Partial<Record<SceneId, number>> = {};
  for (const scene of SCENE_IDS) {
    // 字幕は「GM」「QR」の前後に空白を入れているが、読み上げには要らない
    const text = SCRIPTS[locale][scene].line;
    const res = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(KEY)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode, name },
          audioConfig: { audioEncoding: "MP3", sampleRateHertz: 48000 },
        }),
      },
    );
    if (!res.ok) throw new Error(`${locale} ${scene}: ${res.status} ${await res.text()}`);
    const body: unknown = JSON.parse(await res.text());
    const audioContent =
      typeof body === "object" && body !== null && "audioContent" in body
        ? body.audioContent
        : undefined;
    if (typeof audioContent !== "string")
      throw new TypeError(`${locale} ${scene}: 音声が返らなかった`);
    const file = join(dir, `${scene}.mp3`);
    writeFileSync(file, Buffer.from(audioContent, "base64"));
    const seconds = Number(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        file,
      ])
        .toString()
        .trim(),
    );
    const rounded = Math.round(seconds * 100) / 100;
    manifest[scene] = rounded;
    console.log(locale, scene, rounded);
  }
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}
