// 日本語の台本（src/script.ts の line）を Aoikane（https://github.com/a-kaibu/aoikane、API キー不要）で読み上げ、
// public/voice/ja/{場面}.mp3 と、その長さの manifest.json を作る。
// 動画（src/Root.tsx）は manifest.json があれば、声を入れて場面の長さを声に合わせる。
//
//   node scripts/tts-aoikane.ts
//
// aoikane は `go install github.com/a-kaibu/aoikane/cmd/aoikane@latest` で入れておく
// （既定は PATH の aoikane、SH_AOIKANE で別の場所を指せる）。
// 声は SH_AOIKANE_VOICE（aoi / akane、既定は akane）、速さは SH_AOIKANE_RATE で変えられる。
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCENE_IDS, SCRIPTS, type SceneId } from "../src/script.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, "..", "public", "voice", "ja");
const BIN = process.env.SH_AOIKANE ?? "aoikane";
const VOICE = process.env.SH_AOIKANE_VOICE ?? "akane";
const RATE = process.env.SH_AOIKANE_RATE ?? "1";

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

mkdirSync(DIR, { recursive: true });
const manifest: Partial<Record<SceneId, number>> = {};
for (const scene of SCENE_IDS) {
  const text = toSpoken(SCRIPTS.ja[scene].line);
  const mp3 = join(DIR, `${scene}.mp3`);
  execFileSync(BIN, ["synth", "--voice", VOICE, "--rate", RATE, "--text", text, "-o", mp3], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  manifest[scene] = seconds(mp3);
  console.log(scene, manifest[scene], text);
}
writeFileSync(join(DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
