// 紹介動画の本体。横長（1920×1080）と縦長（1080×1920）を同じ部品で組む。
import type { CSSProperties, ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Html5Audio,
  Easing,
  Freeze,
  Img,
  interpolate,
  OffthreadVideo,
  Sequence,
  continueRender,
  delayRender,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { FONTS, type Locale } from "./locales";
import { Phrase } from "./Phrase";
import { SCRIPTS, type SceneText } from "./script";
import { FPS, OVERLAP, SCENES, sceneFrames, type Scene, type VoiceManifest } from "./timeline";

export type PromoProps = {
  locale: Locale;
  /** 読み上げの長さ（秒）。null なら声なし。 */
  voice: VoiceManifest | null;
};

export const C = {
  bg: "#e8f4fd",
  ink: "#1a1a1a",
  sub: "#56606b",
  accent: "#ff9447",
  timer: "#3d6bf0",
  gold: "#ffe36b",
};
export const URL_TEXT = "game.scene-hunter.workers.dev";
/** スマホ画面の撮影サイズ（CSS ピクセル）。 */
const SCREEN = { w: 390, h: 844 };

type Layout = "landscape" | "portrait";
const useLayout = (): Layout => {
  const { width, height } = useVideoConfig();
  return width >= height ? "landscape" : "portrait";
};

export const Promo = ({ locale, voice }: PromoProps) => {
  const script = SCRIPTS[locale];
  useFonts(
    locale,
    Object.values(script)
      .flatMap((v) => (typeof v === "string" ? [v] : [v.title, v.line]))
      .join("") +
      URL_TEXT +
      "0123456789",
  );
  const font = FONTS[locale];
  const rootStyle: CSSProperties & Record<`--${string}`, string | number> = {
    background: C.bg,
    color: C.ink,
    fontFamily: `'${font.body}', sans-serif`,
    "--display": `'${font.display}', sans-serif`,
    "--display-weight": font.displayWeight,
  };
  let start = 0;
  return (
    <AbsoluteFill style={rootStyle}>
      <Backdrop />
      {SCENES.map((scene, i) => {
        const frames = sceneFrames(scene, voice);
        const from = start;
        start += frames - OVERLAP;
        return (
          <Sequence key={scene.id} from={from} durationInFrames={frames} name={scene.id}>
            <SceneFade frames={frames} first={i === 0} last={i === SCENES.length - 1}>
              <SceneView scene={scene} text={script[scene.id]} locale={locale} frames={frames} />
            </SceneFade>
            {voice?.[scene.id] ? (
              <Sequence from={8}>
                <Html5Audio src={staticFile(`voice/${locale}/${scene.id}.mp3`)} />
              </Sequence>
            ) : null}
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

/** 場面ごとの組み立て。 */
const SceneView = ({
  scene,
  text,
  locale,
  frames,
}: {
  scene: Scene;
  text: SceneText;
  locale: Locale;
  frames: number;
}) => {
  if (scene.id === "intro") return <Intro text={text} locale={locale} />;
  if (scene.id === "outro") return <Outro text={text} locale={locale} />;
  const step = SCENES.filter((s) => s.clip).findIndex((s) => s.id === scene.id) + 1;
  return (
    <PhoneScene
      step={step}
      locale={locale}
      text={text}
      phone={<PhoneContent scene={scene} locale={locale} frames={frames} />}
      extra={scene.id === "gmShoot" ? <TopicPolaroid at={scene.tap!.at} /> : null}
    />
  );
};

/* ---------- 背景 ---------- */

export const Backdrop = () => {
  const frame = useCurrentFrame();
  const shift = (frame * 0.4) % 48;
  return (
    <AbsoluteFill
      style={{
        backgroundImage: "radial-gradient(rgba(61,107,240,0.13) 3px, transparent 3.5px)",
        backgroundSize: "48px 48px",
        backgroundPosition: `${shift}px ${shift}px`,
      }}
    />
  );
};

/** 場面の出入りをふわっと重ねる。 */
const SceneFade = ({
  children,
  frames,
  first,
  last,
}: {
  children: ReactNode;
  frames: number;
  first: boolean;
  last: boolean;
}) => {
  const frame = useCurrentFrame();
  const fadeIn = first
    ? 1
    : interpolate(frame, [0, OVERLAP], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = last
    ? interpolate(frame, [frames - 12, frames], [1, 0], { extrapolateLeft: "clamp" })
    : 1;
  return <AbsoluteFill style={{ opacity: Math.min(fadeIn, fadeOut) }}>{children}</AbsoluteFill>;
};

/* ---------- はじめとおわり ---------- */

const Intro = ({ text, locale }: { text: SceneText; locale: Locale }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = useLayout();
  const pop = spring({ frame: frame - 6, fps, config: { damping: 12 } });
  const zoom = interpolate(frame, [0, 5 * fps], [1.08, 1.0], { extrapolateRight: "clamp" });
  const big = layout === "landscape";
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ transform: `scale(${zoom})` }}>
        <Img
          src={staticFile("samples/topic.jpg")}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: "linear-gradient(rgba(0,0,0,0.05), rgba(0,0,0,0.35))" }} />
      <Polaroids />
      <AbsoluteFill
        style={{ alignItems: "center", justifyContent: "center", gap: big ? 40 : 56, padding: 60 }}
      >
        <div
          style={{
            ...card,
            transform: `scale(${pop}) rotate(${(1 - pop) * -8}deg)`,
            display: "flex",
            alignItems: "center",
            gap: big ? 28 : 22,
            padding: big ? "28px 56px" : "26px 40px",
          }}
        >
          <Img src={staticFile("camera.webp")} style={{ width: big ? 150 : 120 }} />
          <div
            style={{ ...display, fontSize: big ? 130 : 100, lineHeight: 1, whiteSpace: "nowrap" }}
          >
            {text.title}
          </div>
        </div>
        <Caption text={text.line} locale={locale} delay={18} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** はじめの場面で、みんなが撮った写真が散らばる。 */
const Polaroids = () => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const items = [
    { src: "samples/p1.jpg", x: 0.13, y: 0.2, r: -10, d: 30 },
    { src: "samples/p6.jpg", x: 0.87, y: 0.22, r: 8, d: 38 },
    { src: "samples/camera.jpg", x: 0.85, y: 0.8, r: -6, d: 46 },
  ];
  const size = Math.min(width, height) * 0.26;
  return (
    <AbsoluteFill>
      {items.map((it) => {
        const s = spring({ frame: frame - it.d, fps, config: { damping: 14 } });
        return (
          <div
            key={it.src}
            style={{
              position: "absolute",
              left: it.x * width - size / 2,
              top: it.y * height - size / 2,
              width: size,
              background: "#fff",
              padding: size * 0.05,
              paddingBottom: size * 0.16,
              border: `3px solid ${C.ink}`,
              boxShadow: `6px 6px 0 ${C.ink}`,
              borderRadius: 10,
              transform: `translateY(${(1 - s) * 80}px) rotate(${it.r}deg)`,
              opacity: s,
            }}
          >
            <Img
              src={staticFile(it.src)}
              style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 4 }}
            />
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

const Outro = ({ text, locale }: { text: SceneText; locale: Locale }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = useLayout();
  const big = layout === "landscape";
  const script = SCRIPTS[locale];
  const pop = spring({ frame: frame - 4, fps, config: { damping: 12 } });
  const btn = spring({ frame: frame - 26, fps, config: { damping: 10 } });
  const pulse = 1 + 0.03 * Math.sin(Math.max(0, frame - 40) / 5);
  return (
    <AbsoluteFill
      style={{ alignItems: "center", justifyContent: "center", gap: big ? 34 : 48, padding: 70 }}
    >
      <Img
        src={staticFile("camera.webp")}
        style={{ width: big ? 170 : 220, transform: `scale(${pop}) rotate(${(1 - pop) * 20}deg)` }}
      />
      <div
        style={{
          ...display,
          fontSize: big ? 84 : 80,
          textAlign: "center",
          lineHeight: 1.25,
          opacity: pop,
          maxWidth: big ? 1500 : 940,
          wordBreak: "keep-all",
        }}
      >
        <Phrase locale={locale}>{text.title}</Phrase>
      </div>
      <div
        style={{
          ...display,
          fontSize: big ? 56 : 60,
          background: C.accent,
          border: `4px solid ${C.ink}`,
          boxShadow: `8px 8px 0 ${C.ink}`,
          borderRadius: 24,
          padding: big ? "22px 72px" : "26px 70px",
          transform: `scale(${btn * pulse})`,
        }}
      >
        {script.cta}
      </div>
      <div
        style={{
          fontSize: big ? 44 : 44,
          fontWeight: 800,
          color: C.timer,
          opacity: btn,
          fontFamily: "'M PLUS Rounded 1c', sans-serif",
        }}
      >
        {URL_TEXT}
      </div>
      <div style={{ fontSize: big ? 32 : 36, color: C.sub, fontWeight: 700, opacity: btn }}>
        {script.note}
      </div>
      <Caption text={text.line} locale={locale} delay={34} />
    </AbsoluteFill>
  );
};

/* ---------- スマホの場面 ---------- */

const PhoneScene = ({
  step,
  locale,
  text,
  phone,
  extra,
}: {
  step: number;
  locale: Locale;
  text: SceneText;
  phone: ReactNode;
  extra: ReactNode;
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = useLayout();
  const enter = spring({ frame, fps, config: { damping: 16 } });
  const titleIn = spring({ frame: frame - 4, fps, config: { damping: 14 } });
  const title = (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 26,
        opacity: titleIn,
        transform: `translateY(${(1 - titleIn) * 30}px)`,
      }}
    >
      <div
        style={{
          ...display,
          flex: "none",
          width: layout === "landscape" ? 96 : 92,
          height: layout === "landscape" ? 96 : 92,
          borderRadius: 999,
          background: C.accent,
          border: `4px solid ${C.ink}`,
          boxShadow: `5px 5px 0 ${C.ink}`,
          display: "grid",
          placeItems: "center",
          fontSize: layout === "landscape" ? 54 : 52,
        }}
      >
        {step}
      </div>
      <div
        style={{
          ...display,
          fontSize: layout === "landscape" ? 76 : 70,
          lineHeight: 1.2,
          wordBreak: "keep-all",
        }}
      >
        <Phrase locale={locale}>{text.title}</Phrase>
      </div>
    </div>
  );
  if (layout === "landscape") {
    const h = 980;
    return (
      <AbsoluteFill>
        <div
          style={{
            position: "absolute",
            left: 130,
            top: 0,
            bottom: 0,
            width: 900,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            gap: 56,
          }}
        >
          {title}
          <Caption text={text.line} locale={locale} delay={10} align="left" />
        </div>
        <div
          style={{
            position: "absolute",
            left: 1200,
            top: (1080 - h) / 2,
            transform: `translateY(${(1 - enter) * 120}px) rotate(${(1 - enter) * 4 + 2}deg)`,
          }}
        >
          <Phone height={h}>{phone}</Phone>
          {extra}
        </div>
      </AbsoluteFill>
    );
  }
  const h = 1160;
  const w = phoneWidth(h);
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 70, right: 70, top: 110 }}>{title}</div>
      <div
        style={{
          position: "absolute",
          left: (1080 - w) / 2,
          top: 300,
          transform: `translateY(${(1 - enter) * 140}px) rotate(${(1 - enter) * 4}deg)`,
        }}
      >
        <Phone height={h}>{phone}</Phone>
        {extra}
      </div>
      <div style={{ position: "absolute", left: 60, right: 60, top: 1530, bottom: 60 }}>
        <Caption text={text.line} locale={locale} delay={10} />
      </div>
    </AbsoluteFill>
  );
};

const BEZEL = 0.035;
const phoneWidth = (h: number) => {
  const inner = h * (1 - 2 * BEZEL);
  return (inner * SCREEN.w) / SCREEN.h + h * 2 * BEZEL;
};

/** スマホの枠。中身は 390×844 の画面を縮めて入れる。 */
export const Phone = ({ height, children }: { height: number; children: ReactNode }) => {
  const b = height * BEZEL;
  const innerH = height - 2 * b;
  const innerW = (innerH * SCREEN.w) / SCREEN.h;
  return (
    <div
      style={{
        width: innerW + 2 * b,
        height,
        padding: b,
        boxSizing: "border-box",
        background: C.ink,
        borderRadius: height * 0.075,
        boxShadow: `14px 14px 0 rgba(26,26,26,0.22)`,
        position: "relative",
      }}
    >
      <div
        style={{
          width: innerW,
          height: innerH,
          borderRadius: height * 0.05,
          overflow: "hidden",
          position: "relative",
          background: C.bg,
        }}
      >
        {children}
      </div>
    </div>
  );
};

/** スマホの中：撮っておいた画面の動画、指で押すところ、シャッターの光。 */
export const PhoneContent = ({
  scene,
  locale,
  frames,
  clipDir = locale,
}: {
  scene: Scene;
  locale: Locale;
  frames: number;
  /** public/clips/ の下のどのフォルダの画面を使うか（既定は言語名）。 */
  clipDir?: string;
}) => {
  const tapFrame = scene.tap ? Math.round(scene.tap.at * FPS) : null;
  const cut = scene.after && tapFrame !== null ? tapFrame + 6 : null;
  const clipFrames = 11.5 * FPS; // 撮った長さ（12 秒）より少し短く
  const first = clipView(clipDir, scene.clip!, scene.from ?? 0, cut ?? frames, clipFrames);
  return (
    <AbsoluteFill>
      {cut === null ? (
        first
      ) : (
        <>
          <Sequence durationInFrames={cut} layout="none">
            {first}
          </Sequence>
          <Sequence from={cut} layout="none">
            {clipView(clipDir, scene.after!.clip, scene.after!.from, frames - cut, clipFrames)}
          </Sequence>
        </>
      )}
      {scene.tap ? <TapMark tap={scene.tap} /> : null}
      {scene.after && tapFrame !== null ? <Flash at={tapFrame + 3} /> : null}
      {scene.id === "gmShoot" && tapFrame !== null ? <Flash at={tapFrame + 3} /> : null}
    </AbsoluteFill>
  );
};

/** 画面の動画。撮った長さを超える場面では最後のフレームで止める。 */
function clipView(dir: string, clip: string, fromSec: number, needed: number, available: number) {
  const startFrom = Math.round(fromSec * FPS);
  const playable = Math.max(1, available - startFrom);
  const src = staticFile(`clips/${dir}/${clip}.mp4`);
  const style: CSSProperties = { width: "100%", height: "100%", objectFit: "cover" };
  return (
    <AbsoluteFill>
      <Sequence durationInFrames={Math.min(needed, playable)} layout="none">
        <OffthreadVideo src={src} trimBefore={startFrom} muted style={style} />
      </Sequence>
      {needed > playable ? (
        <Sequence from={playable} layout="none">
          <Freeze frame={playable - 1}>
            <OffthreadVideo src={src} trimBefore={startFrom} muted style={style} />
          </Freeze>
        </Sequence>
      ) : null}
    </AbsoluteFill>
  );
}

/** 指で押したところに出る輪。 */
const TapMark = ({ tap }: { tap: { at: number; x: number; y: number } }) => {
  const frame = useCurrentFrame();
  const t = frame - Math.round(tap.at * FPS);
  if (t < -10 || t > 18) return null;
  const approach = interpolate(t, [-10, 0], [0, 1], {
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.quad),
  });
  const ring = interpolate(t, [0, 16], [0.6, 1.8], { extrapolateLeft: "clamp" });
  const ringOpacity = interpolate(t, [0, 16], [0.9, 0], { extrapolateLeft: "clamp" });
  return (
    <div
      style={{
        position: "absolute",
        left: `${tap.x * 100}%`,
        top: `${tap.y * 100}%`,
        width: 0,
        height: 0,
      }}
    >
      <div
        style={{
          position: "absolute",
          width: 64,
          height: 64,
          left: -32,
          top: -32,
          borderRadius: 999,
          background: "rgba(255,255,255,0.85)",
          border: `4px solid ${C.ink}`,
          transform: `scale(${t < 0 ? approach : interpolate(t, [0, 4, 18], [0.85, 1, 1], { extrapolateRight: "clamp" })})`,
          opacity: t < 12 ? approach : interpolate(t, [12, 18], [1, 0]),
        }}
      />
      {t >= 0 ? (
        <div
          style={{
            position: "absolute",
            width: 64,
            height: 64,
            left: -32,
            top: -32,
            borderRadius: 999,
            border: `5px solid ${C.accent}`,
            transform: `scale(${ring})`,
            opacity: ringOpacity,
          }}
        />
      ) : null}
    </div>
  );
};

export const Flash = ({ at }: { at: number }) => {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [at, at + 2, at + 12], [0, 0.95, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return <AbsoluteFill style={{ background: "#fff", opacity: o }} />;
};

/** GM が撮ったお題の写真が、スマホから飛び出す。 */
const TopicPolaroid = ({ at }: { at: number }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = useLayout();
  const s = spring({ frame: frame - Math.round(at * fps) - 8, fps, config: { damping: 13 } });
  if (s <= 0.001) return null;
  const w = layout === "landscape" ? 340 : 360;
  return (
    <div
      style={{
        position: "absolute",
        left: layout === "landscape" ? -w * 0.85 : -60,
        top: layout === "landscape" ? 20 : 700,
        width: w,
        background: "#fff",
        padding: 14,
        paddingBottom: 18,
        border: `4px solid ${C.ink}`,
        boxShadow: `8px 8px 0 ${C.ink}`,
        borderRadius: 12,
        transform: `translate(${(1 - s) * 200}px, ${(1 - s) * -60}px) rotate(${-8 * s}deg) scale(${0.5 + 0.5 * s})`,
        opacity: Math.min(1, s * 1.5),
      }}
    >
      <Img
        src={staticFile("samples/topic.jpg")}
        style={{ width: "100%", aspectRatio: "4 / 3", objectFit: "cover", borderRadius: 6 }}
      />
      <div style={{ ...display, fontSize: 30, textAlign: "center", marginTop: 10 }}>?</div>
    </div>
  );
};

/* ---------- 字幕 ---------- */

export const Caption = ({
  text,
  locale,
  delay,
  align = "center",
}: {
  text: string;
  locale: Locale;
  delay: number;
  align?: "left" | "center";
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = useLayout();
  const s = spring({ frame: frame - delay, fps, config: { damping: 16 } });
  return (
    <div
      style={{
        ...card,
        fontSize: layout === "landscape" ? 44 : 44,
        fontWeight: 700,
        lineHeight: 1.55,
        padding: layout === "landscape" ? "30px 40px" : "30px 38px",
        maxWidth: layout === "landscape" ? 900 : 960,
        textAlign: align === "left" ? "left" : "center",
        opacity: s,
        transform: `translateY(${(1 - s) * 24}px)`,
        wordBreak: "keep-all",
        overflowWrap: "anywhere",
        lineBreak: "strict",
      }}
    >
      <Phrase locale={locale}>{text}</Phrase>
    </div>
  );
};

export const display: CSSProperties = {
  fontFamily: "var(--display)",
  fontWeight: "var(--display-weight)",
};
export const card: CSSProperties = {
  background: "#fff",
  border: `4px solid ${C.ink}`,
  boxShadow: `8px 8px 0 ${C.ink}`,
  borderRadius: 26,
};

/** Google Fonts をその言語のぶんだけ読み、使う文字が届くまで描くのを待つ。 */
export function useFonts(locale: Locale, text: string) {
  const [handle] = useState(() => delayRender(`fonts ${locale}`));
  useEffect(() => {
    const f = FONTS[locale];
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?${f.css2}&display=block`;
    const done = () => continueRender(handle);
    link.addEventListener("load", () => {
      const families = [f.display, f.body, "M PLUS Rounded 1c"];
      Promise.all(
        families.flatMap((fam) =>
          [400, 700, 800].map((w) => document.fonts.load(`${w} 40px '${fam}'`, text)),
        ),
      )
        .then(() => document.fonts.ready)
        .then(done, done);
    });
    link.addEventListener("error", done);
    document.head.appendChild(link);
    if (!f.css2.includes("M+PLUS")) {
      const extra = document.createElement("link");
      extra.rel = "stylesheet";
      extra.href =
        "https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@800&display=block";
      document.head.appendChild(extra);
    }
  }, [handle, locale, text]);
}
