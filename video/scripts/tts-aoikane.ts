// 日本語の PV の台本（src/pvScript.ts）を Aoikane（https://github.com/a-kaibu/aoikane、API キー不要）で読み上げ、
// public/voice/ja-pv/{場面}.mp3 と、その長さの manifest.json を作る。
// PV（src/Pv.tsx）は manifest.json があれば、声を入れて場面の長さを声に合わせる。
//
//   node scripts/tts-aoikane.ts
//
// aoikane は `go install github.com/a-kaibu/aoikane/cmd/aoikane@latest` で入れておく
// （既定は PATH の aoikane、SH_AOIKANE で別の場所を指せる）。
// 声は SH_AOIKANE_VOICE（aoi / akane、既定は akane）、速さは SH_AOIKANE_RATE（既定は 1.25 倍）で変えられる。
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PV_BEATS, spokenLine, type PvBeatId } from "../src/pvScript.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, "..", "public", "voice", "ja-pv");
const BIN = process.env.SH_AOIKANE ?? "aoikane";
const VOICE = process.env.SH_AOIKANE_VOICE ?? "akane";
const RATE = process.env.SH_AOIKANE_RATE ?? "1.25";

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
const manifest: Partial<Record<PvBeatId, number>> = {};
for (const beat of PV_BEATS) {
  const scene = beat.id;
  const text = spokenLine(beat);
  const mp3 = join(DIR, `${scene}.mp3`);
  execFileSync(BIN, ["synth", "--voice", VOICE, "--rate", RATE, "--text", text, "-o", mp3], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  manifest[scene] = seconds(mp3);
  console.log(scene, manifest[scene], text);
}
writeFileSync(join(DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
