import { Composition, staticFile, type CalculateMetadataFunction } from "remotion";
import { LOCALES } from "./locales";
import { Promo, type PromoProps } from "./Promo";
import { Pv, PvPhoto, PvThumb, pvTotalFrames, type PvProps } from "./Pv";
import { PV_BEATS } from "./pvScript";
import { SCENE_IDS } from "./script";
import { FPS, totalFrames, type VoiceManifest } from "./timeline";

/** manifest.json の中身から、場面ごとの秒数（数）だけを取り出す。 */
function toManifest(raw: unknown): VoiceManifest {
  const out: VoiceManifest = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const id of SCENE_IDS) {
    const seconds: unknown = Object.hasOwn(raw, id) ? Reflect.get(raw, id) : undefined;
    if (typeof seconds === "number" && Number.isFinite(seconds)) out[id] = seconds;
  }
  return out;
}

/** 読み上げの音声があれば、その長さ（public/voice/{言語}/manifest.json）を読む。 */
const withVoice: CalculateMetadataFunction<PromoProps> = async ({ props }) => {
  let voice: VoiceManifest | null = null;
  try {
    const res = await fetch(staticFile(`voice/${props.locale}/manifest.json`));
    if (res.ok) voice = toManifest(JSON.parse(await res.text()));
  } catch {
    voice = null;
  }
  return { durationInFrames: totalFrames(voice), props: { ...props, voice } };
};

/** PV の読み上げの長さ（public/voice/ja-pv/manifest.json）を読む。 */
const withPvVoice: CalculateMetadataFunction<PvProps> = async () => {
  let voice: PvProps["voice"] = null;
  try {
    const res = await fetch(staticFile("voice/ja-pv/manifest.json"));
    if (res.ok) {
      const raw: unknown = JSON.parse(await res.text());
      voice = {};
      for (const { id } of PV_BEATS) {
        const seconds: unknown =
          typeof raw === "object" && raw !== null && Object.hasOwn(raw, id)
            ? Reflect.get(raw, id)
            : undefined;
        if (typeof seconds === "number" && Number.isFinite(seconds)) voice[id] = seconds;
      }
    }
  } catch {
    voice = null;
  }
  return { durationInFrames: pvTotalFrames(voice), props: { voice } };
};

// promo-{言語}-wide（横長 1920×1080）と promo-{言語}-tall（縦長 1080×1920）
export const Root = () => (
  <>
    {/* 日本語の PV（横長だけ） */}
    <Composition
      id="pv-ja-wide"
      component={Pv}
      width={1920}
      height={1080}
      fps={FPS}
      durationInFrames={pvTotalFrames(null)}
      defaultProps={{ voice: null }}
      calculateMetadata={withPvVoice}
    />
    {/* PV のサムネイル（1920×1080 の静止画） */}
    <Composition
      id="pv-thumb"
      component={PvThumb}
      width={1920}
      height={1080}
      fps={FPS}
      durationInFrames={1}
    />
    {/* PV のスマホ画面に入れる写真（scripts/pv-photos.ts が 1 枚ずつ書き出す） */}
    <Composition
      id="pv-photo"
      component={PvPhoto}
      width={1200}
      height={900}
      fps={FPS}
      durationInFrames={1}
      defaultProps={{ name: "topic" as const }}
    />
    {LOCALES.flatMap((locale) =>
      (
        [
          ["wide", 1920, 1080],
          ["tall", 1080, 1920],
        ] as const
      ).map(([shape, width, height]) => (
        <Composition
          key={`${locale}-${shape}`}
          id={`promo-${locale}-${shape}`}
          component={Promo}
          width={width}
          height={height}
          fps={FPS}
          durationInFrames={totalFrames(null)}
          defaultProps={{ locale, voice: null }}
          calculateMetadata={withVoice}
        />
      )),
    )}
  </>
);
