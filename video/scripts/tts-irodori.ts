// 日本語の台本（src/script.ts の line）を irodori-cpu（CPU だけで動く Irodori-TTS）で読み上げ、
// public/voice/ja/{場面}.mp3 と、その長さの manifest.json を作る。API キーは要らない。
// 動画（src/Root.tsx）は manifest.json があれば、声を入れて場面の長さを声に合わせる。
//
//   node scripts/tts-irodori.ts
//
// irodori-cpu は https://github.com/nyosegawa/irodori-cpu を入れておく（既定は ~/.local/bin/irodori-cpu、
// SH_IRODORI で別の場所を指せる）。初回はモデル（約 1.7 GB）を Hugging Face から取ってくる。
//
// 声: SH_IRODORI_VOICE に voice file（irodori-cpu voice で作る .voice.gguf）があればその声で読む。
// 無ければ最初の場面をモデルの声（SH_IRODORI_SEED の種）で読み、それから voice file を作って
// 残りの場面を同じ声で読む（場面ごとに声が変わらないように）。
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCENE_IDS, SCRIPTS, type SceneId } from "../src/script.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, "..", "public", "voice", "ja");
const BIN = process.env.SH_IRODORI ?? join(homedir(), ".local", "bin", "irodori-cpu");
const MODEL = process.env.SH_IRODORI_MODEL ?? "irodori-tts-v5-mf";
const SEED = process.env.SH_IRODORI_SEED ?? "1";
const INSTRUCTIONS =
  process.env.SH_IRODORI_INSTRUCTIONS ?? "明るく親しみやすい、はきはきした話し方";
const PRECISION = process.env.SH_IRODORI_PRECISION ?? "f32";
const WORK = join(tmpdir(), "scene-hunter-irodori");

/** 字幕の英字は読み方がぶれるので、読み上げるときだけカタカナにする。 */
const READINGS: readonly (readonly [from: RegExp, to: string])[] = [
  [/GM/g, "ゲームマスター"],
  [/QR/g, "キューアール"],
  [/AI/g, "エーアイ"],
];

/** 字幕の文を読み上げ用にする（英字の読みを決め、和文と英数字のあいだの空白を消す）。 */
function toSpoken(line: string): string {
  let text = line;
  for (const [from, to] of READINGS) text = text.replaceAll(from, to);
  return text.replaceAll(/ +/g, "");
}

function say(text: string, voice: string, out: string): void {
  execFileSync(
    BIN,
    [
      "say",
      MODEL,
      "--voice",
      voice,
      "--seed",
      SEED,
      "--precision",
      PRECISION,
      "--instructions",
      INSTRUCTIONS,
      "--text",
      text,
      "-o",
      out,
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
}

function seconds(file: string): number {
  const raw = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "csv=p=0",
    file,
  ]);
  return Math.round(Number(raw.toString().trim()) * 100) / 100;
}

rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });
mkdirSync(DIR, { recursive: true });

let voice = process.env.SH_IRODORI_VOICE ?? "";
const manifest: Partial<Record<SceneId, number>> = {};
for (const scene of SCENE_IDS) {
  const text = toSpoken(SCRIPTS.ja[scene].line);
  const wav = join(WORK, `${scene}.wav`);
  say(text, voice === "" ? "none" : voice, wav);
  if (voice === "") {
    // 最初の場面の声を voice file にして、残りの場面もその声で読む
    voice = join(WORK, "narrator.voice.gguf");
    execFileSync(BIN, ["voice", wav, voice], { stdio: ["ignore", "ignore", "inherit"] });
  }
  const mp3 = join(DIR, `${scene}.mp3`);
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", wav, "-ar", "48000", "-b:a", "192k", mp3]);
  manifest[scene] = seconds(mp3);
  console.log(scene, manifest[scene], text);
}
writeFileSync(join(DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
