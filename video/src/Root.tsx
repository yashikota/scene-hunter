import { Composition, staticFile, type CalculateMetadataFunction } from "remotion";
import { LOCALES } from "./locales";
import { Promo, type PromoProps } from "./Promo";
import { FPS, totalFrames, type VoiceManifest } from "./timeline";

/** 読み上げの音声があれば、その長さ（public/voice/{言語}/manifest.json）を読む。 */
const withVoice: CalculateMetadataFunction<PromoProps> = async ({ props }) => {
  let voice: VoiceManifest | null = null;
  try {
    const res = await fetch(staticFile(`voice/${props.locale}/manifest.json`));
    if (res.ok) voice = (await res.json()) as VoiceManifest;
  } catch {
    voice = null;
  }
  return { durationInFrames: totalFrames(voice), props: { ...props, voice } };
};

// promo-{言語}-wide（横長 1920×1080）と promo-{言語}-tall（縦長 1080×1920）
export const Root = () => (
  <>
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
