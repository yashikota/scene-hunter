import * as mo from "motion/react-m";
import { useEffect, useState, type ReactNode } from "react";
import type { Locale } from "../../shared/locales";
import { BASE_POINTS, speedMultiplier, streakBonus, TURN_LIMIT_SEC } from "../../shared/scoring";
import { m } from "../paraglide/messages";
import { formatMultiplier, formatNumber } from "../ui/format";
import { LanguageSelect } from "../ui/LanguageSelect";
import { saveLocale, switchLocale, useBrowserLocale } from "../ui/locale";
import { Phrase, useBudoux } from "../ui/Phrase";
import { SPRING } from "../ui/motion";
import { applyLpHead, lpPath } from "../ui/seo";
import { LP_SHOTS, type LpShotId } from "./lpShots";
import { RulesArt } from "./RulesArt";

/** 遊び方の例に使う制限時間とラウンド数（部屋を作るときの決まった値）。 */
const LIMIT_SEC = TURN_LIMIT_SEC;
const ROUNDS = 3;

/** スクロールして見えたところで、下から浮かび上がらせる。 */
const RISE = {
  initial: { opacity: 0, y: 36 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-60px" },
  transition: { type: "spring", stiffness: 160, damping: 20 },
} as const;

/** /lp：前に選んだ言語か、ブラウザの言語で出す。言語を選ぶと、その言語のページ（/lp/{言語}）へ移る。 */
export function Landing() {
  const [locale] = useBrowserLocale();
  return <LandingPage locale={locale} />;
}

/** /lp/{言語}：言語を決めたページ。検索エンジン向けに、ビルドのときに HTML へ書き出す（scripts/prerender-lp.ts）。 */
export function LandingIn({ lang }: { lang: Locale }) {
  // 書き出し（サーバー）では document が無いので、言語の切り替えは画面でだけ行う
  useState(() => typeof document !== "undefined" && switchLocale(lang));
  return <LandingPage locale={lang} />;
}

/** 言語を選び直したら覚えておき、その言語のページへ移る（検索エンジンにも言語ごとの URL を見せるため）。 */
function goLocale(l: Locale): void {
  saveLocale(l);
  location.assign(lpPath(l));
}

/** 紹介のページ。遊び方を動く絵で見せ、点数の計算はその場で試せる。 */
function LandingPage({ locale }: { locale: Locale }) {
  useBudoux();
  useEffect(() => applyLpHead(locale), [locale]);
  return (
    <div className="lp">
      <header className="lp-header">
        <span className="sh-topbar-brand">
          <img src="/camera.webp" alt="" width={26} height={26} />
          <span className="sh-brand" style={{ fontSize: 16 }}>
            {m.app_name()}
          </span>
        </span>
        <LanguageSelect locale={locale} onLocale={goLocale} />
      </header>

      <main>
        <section className="lp-hero">
          <Floaters />
          <div className="lp-hero-text">
            <mo.img
              src="/camera.webp"
              alt=""
              width={120}
              height={120}
              initial={{ scale: 0, rotate: -30 }}
              animate={{ scale: 1, rotate: 0, y: [0, -8, 0] }}
              transition={{
                scale: { type: "spring", stiffness: 260, damping: 11 },
                rotate: { type: "spring", stiffness: 260, damping: 11 },
                y: { duration: 2.8, repeat: Infinity, ease: "easeInOut", delay: 0.9 },
              }}
            />
            <mo.h1
              className="sh-brand lp-title"
              initial={{ opacity: 0, y: 20, scale: 0.8 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ ...SPRING, delay: 0.15 }}
            >
              {m.app_name()}
            </mo.h1>
            <mo.p
              className="lp-tagline"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING, delay: 0.3 }}
            >
              <Phrase>{m.lp_tagline()}</Phrase>
            </mo.p>
            <Cta delay={0.45} />
          </div>
          <mo.div
            className="lp-hero-art"
            initial={{ opacity: 0, rotate: 8, scale: 0.85 }}
            animate={{ opacity: 1, rotate: -2, scale: 1 }}
            transition={{ type: "spring", stiffness: 140, damping: 14, delay: 0.35 }}
          >
            <RulesArt step={2} />
          </mo.div>
        </section>

        <Section title={m.lp_about_title()}>
          <About />
        </Section>

        <Section title={m.lp_roles_title()}>
          <Roles />
        </Section>

        <Section title={m.lp_flow_title()}>
          <Flow />
        </Section>

        <Section title={m.lp_howto_title()}>
          {locale === HOWTO_VIDEO_LOCALE ? <HowToVideo /> : <HowTo locale={locale} />}
        </Section>

        <Section title={m.lp_score_title()}>
          <mo.div className="lp-card" {...RISE}>
            <p className="lp-lead">
              <Phrase>{m.lp_score_lead()}</Phrase>
            </p>
            <ScoreDemo />
          </mo.div>
        </Section>

        <Section title={m.lp_features_title()}>
          <ul className="lp-features">
            {FEATURES.map(({ icon, title, body }, i) => (
              <mo.li
                key={i}
                className="lp-feature"
                {...RISE}
                transition={{ ...RISE.transition, delay: i * 0.08 }}
              >
                <span className="lp-feature-icon" aria-hidden="true">
                  {icon}
                </span>
                <h3>
                  <Phrase>{title()}</Phrase>
                </h3>
                <p>
                  <Phrase>{body()}</Phrase>
                </p>
              </mo.li>
            ))}
          </ul>
        </Section>

        <mo.section className="lp-final" {...RISE}>
          <h2 className="sh-display">
            <Phrase>{m.lp_final_title()}</Phrase>
          </h2>
          <Cta />
        </mo.section>
      </main>
    </div>
  );
}

/** 同じ場所に集まって、1 人 1 台のスマホで遊ぶことを、絵と 3 つの札で見せる。 */
function About() {
  const points = [
    {
      icon: icon(
        "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21M12 12.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
      ),
      text: m.lp_about_1(),
    },
    {
      icon: icon("M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M11 18h2"),
      text: m.lp_about_2(),
    },
    {
      icon: icon(
        "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 20a6 6 0 0 1 12 0M17 11a2.5 2.5 0 1 0 0-5M16 14.5a5 5 0 0 1 5 5.5",
      ),
      text: m.lp_about_3(),
    },
  ];
  return (
    <mo.div className="lp-card lp-about" {...RISE}>
      <PartyArt />
      <p className="lp-lead">
        <Phrase>{m.lp_about_lead()}</Phrase>
      </p>
      <ul className="lp-about-points">
        {points.map(({ icon: i, text }, n) => (
          <mo.li
            key={n}
            initial={{ opacity: 0, scale: 0.6 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true }}
            transition={{ ...SPRING, delay: 0.15 + n * 0.12 }}
          >
            <span className="lp-feature-icon" aria-hidden="true">
              {i}
            </span>
            <Phrase>{text}</Phrase>
          </mo.li>
        ))}
      </ul>
    </mo.div>
  );
}

/** 公園に集まった 5 人。王冠の 1 人が GM で、みんなスマホを持って、順にはずむ。 */
function PartyArt() {
  const people = [
    { x: 34, color: "#ff9447", gm: false },
    { x: 92, color: "#3d6bf0", gm: false },
    { x: 150, color: "#ffe36b", gm: true },
    { x: 208, color: "#7cc77a", gm: false },
    { x: 266, color: "#f2b98a", gm: false },
  ];
  return (
    <svg viewBox="0 0 320 130" className="lp-party" aria-hidden="true" focusable="false">
      <circle cx={302} cy={22} r={12} className="ra-sun" />
      <path d="M0 112 Q160 96 320 112 V130 H0 Z" className="ra-mtn" />
      {people.map(({ x, color, gm }, i) => (
        <g key={x} className="lp-person" style={{ animationDelay: `${i * -0.35}s` }}>
          <rect
            x={x - 14}
            y={70}
            width={28}
            height={36}
            rx={12}
            style={{ fill: color }}
            className="lp-ink"
          />
          <circle cx={x} cy={56} r={12} className="lp-face lp-ink" />
          <rect x={x + 8} y={74} width={11} height={17} rx={3} className="lp-phone lp-ink" />
          {gm && (
            <path
              d={`M${x - 11} 44 l3 -12 l5 6 l3 -9 l3 9 l5 -6 l3 12 Z`}
              className="lp-crown lp-ink"
            />
          )}
        </g>
      ))}
    </svg>
  );
}

/** ゲームマスター（GM）とプレイヤーの役割を並べる。 */
function Roles() {
  const roles = [
    {
      name: m.lp_role_gm(),
      tone: "gm",
      items: [m.lp_role_gm_1(), m.lp_role_gm_2(), m.lp_role_gm_3(), m.lp_role_gm_4()],
      art: (
        <svg viewBox="0 0 40 40" width={44} height={44} aria-hidden="true" focusable="false">
          <path d="M6 30 l3 -18 l7 8 l4 -12 l4 12 l7 -8 l3 18 Z" className="lp-crown lp-ink" />
        </svg>
      ),
    },
    {
      name: m.lp_role_player(),
      tone: "player",
      items: [m.lp_role_player_1(), m.lp_role_player_2(), m.lp_role_player_3()],
      art: (
        <svg viewBox="0 0 40 40" width={44} height={44} aria-hidden="true" focusable="false">
          <rect x={11} y={4} width={18} height={32} rx={4} className="lp-phone lp-ink" />
          <circle cx={20} cy={18} r={5} className="ra-sun" />
        </svg>
      ),
    },
  ];
  return (
    <div className="lp-roles-wrap">
      <ul className="lp-roles">
        {roles.map(({ name, tone, items, art }, i) => (
          <mo.li
            key={tone}
            className={`lp-role lp-role--${tone}`}
            initial={{ opacity: 0, x: i === 0 ? -40 : 40, rotate: i === 0 ? -3 : 3 }}
            whileInView={{ opacity: 1, x: 0, rotate: 0 }}
            viewport={{ once: true, margin: "-60px" }}
            transition={{ type: "spring", stiffness: 160, damping: 16 }}
          >
            <div className="lp-role-head">
              <span className="lp-role-art" aria-hidden="true">
                {art}
              </span>
              <h3>
                <Phrase>{name}</Phrase>
              </h3>
              {tone === "gm" && <span className="lp-role-count">{m.role_count({ count: 1 })}</span>}
            </div>
            <ul className="lp-role-items">
              {items.map((text, n) => (
                <mo.li
                  key={n}
                  initial={{ opacity: 0, x: -12 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true }}
                  transition={{ ...SPRING, delay: 0.25 + n * 0.1 }}
                >
                  <Phrase>{text}</Phrase>
                </mo.li>
              ))}
            </ul>
          </mo.li>
        ))}
      </ul>
      <p className="lp-note">
        <Phrase>{m.lp_role_note()}</Phrase>
      </p>
    </div>
  );
}

/** 部屋を作ってから最終結果までの流れ。ラウンドの中身は、くり返しの枠で囲む。 */
function Flow() {
  const round = [m.lp_flow_r1(), m.lp_flow_r2(), m.lp_flow_r3(), m.lp_flow_r4()];
  let n = 0;
  const pop = () => ({
    initial: { opacity: 0, y: 20, scale: 0.85 },
    whileInView: { opacity: 1, y: 0, scale: 1 },
    viewport: { once: true, margin: "-40px" },
    transition: { ...SPRING, delay: 0.1 + n++ * 0.12 },
  });
  return (
    <ol className="lp-flow">
      <mo.li className="lp-flow-node" {...pop()}>
        <span className="lp-flow-who lp-flow-who--gm" aria-hidden="true">
          {m.role_short_gm()}
        </span>
        <Phrase>{m.lp_flow_1()}</Phrase>
      </mo.li>
      <Arrow />
      <mo.li className="lp-flow-node" {...pop()}>
        <span className="lp-flow-who" aria-hidden="true">
          {icon(
            "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 20a6 6 0 0 1 12 0M17 11a2.5 2.5 0 1 0 0-5M16 14.5a5 5 0 0 1 5 5.5",
          )}
        </span>
        <Phrase>{m.lp_flow_2()}</Phrase>
      </mo.li>
      <Arrow />
      <mo.li className="lp-flow-loop" {...pop()}>
        <span className="lp-flow-loop-label">
          <svg viewBox="0 0 24 24" width={20} height={20} className="lp-spin" aria-hidden="true">
            <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" className="ra-stroke" />
          </svg>
          <Phrase>{m.lp_flow_repeat({ rounds: ROUNDS })}</Phrase>
        </span>
        <ol className="lp-flow-round">
          {round.map((text, i) => (
            <mo.li key={i} className="lp-flow-chip" {...pop()}>
              <span className="sh-rule-num">{i + 1}</span>
              <Phrase>{text}</Phrase>
            </mo.li>
          ))}
        </ol>
      </mo.li>
      <Arrow />
      <mo.li className="lp-flow-node lp-flow-node--final" {...pop()}>
        <span className="lp-flow-who" aria-hidden="true">
          {icon("M8 4h8v5a4 4 0 0 1-8 0V4M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8")}
        </span>
        <Phrase>{m.lp_flow_3()}</Phrase>
      </mo.li>
    </ol>
  );
}

/** 遊び方の画面の説明（GM とプレイヤーのどちらの画面かは lpShots.ts）。 */
const SHOT_CAPTIONS: Record<LpShotId, () => string> = {
  "lobby-gm": m.lp_shot_1,
  "gm-turn": m.lp_shot_2,
  "hint-ready-gm": m.lp_shot_3,
  "player-turn": m.lp_shot_4,
  "player-submitted": m.lp_shot_5,
  "results-pick": m.lp_shot_6,
  "results-reveal": m.lp_shot_7,
  final: m.lp_shot_8,
};
/** GM の端末の画面か。 */
const isGmShot = (id: LpShotId): boolean => LP_SHOTS.some((s) => s.id === id && s.gm);

/** 遊び方の 1 ステップ。shots が無いステップ（連続ボーナス）は、動く絵（RulesArt）で見せる。 */
type Step = {
  title: () => string;
  text: () => string;
  shots: readonly LpShotId[];
  art?: number;
};
const STEPS: readonly Step[] = [
  { title: m.lp_step_invite, text: m.lp_step_invite_text, shots: ["lobby-gm"] },
  { title: m.lp_step_1, text: m.rules_1, shots: ["gm-turn"] },
  { title: m.lp_step_2, text: m.rules_2, shots: ["hint-ready-gm"] },
  {
    title: m.lp_step_3,
    text: () => m.rules_3({ min: LIMIT_SEC / 60 }),
    shots: ["player-turn", "player-submitted"],
  },
  { title: m.lp_step_4, text: m.rules_4, shots: ["results-pick"] },
  { title: m.lp_step_5, text: m.rules_5, shots: ["results-reveal"] },
  { title: m.lp_step_6, text: m.rules_6, shots: [], art: 5 },
  { title: m.lp_step_7, text: () => m.rules_7({ rounds: ROUNDS }), shots: ["final"] },
];

/** 遊び方を動画（YouTube）で見せる言語。いまは日本語の紹介動画（video/src/Pv.tsx）だけがある。 */
const HOWTO_VIDEO_LOCALE: Locale = "ja";
/** 日本語の遊び方の動画（YouTube）。 */
const HOWTO_VIDEO_URL = "https://youtu.be/GTsIUNsPerc";
/** 動画のサムネイル（video/src/Pv.tsx の pv-thumb を縮めたもの）。 */
const HOWTO_VIDEO_THUMB = "/lp/howto-video-ja.webp";

/**
 * 遊び方（日本語）：部屋で遊ぶ様子とスマホの画面を合わせた紹介動画を、サムネイルから YouTube で開く。
 * iframe で埋め込むと、YouTube のプレイヤーに要る sandbox（allow-scripts と allow-same-origin の両方）を
 * lint が認めず、CSP にも穴を開けることになるので、別のタブで開く。
 */
function HowToVideo() {
  return (
    <mo.a
      className="lp-howto-video"
      href={HOWTO_VIDEO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={m.lp_howto_video_title()}
      {...RISE}
    >
      <img
        src={HOWTO_VIDEO_THUMB}
        alt=""
        width={1280}
        height={720}
        loading="lazy"
        decoding="async"
      />
    </mo.a>
  );
}

/** 撮った画像の大きさ（390 × 844 の画面を幅 480 に縮めたもの）。 */
const SHOT_W = 480;
const SHOT_H = 1039;

/**
 * 遊び方：ステップごとに、そのとき実際にスマホに出る画面（scripts/lp-screens/capture.ts で撮ったもの）を
 * スマホの枠に入れて見せる。
 */
function HowTo({ locale }: { locale: Locale }) {
  return (
    <div className="lp-howto">
      <p className="lp-note">
        <Phrase>{m.lp_shots_lead()}</Phrase>
      </p>
      <ol className="lp-steps">
        {STEPS.map(({ title, text, shots, art }, i) => (
          <mo.li key={i} className="lp-step" {...RISE}>
            {shots.length > 0 ? (
              <div className={`lp-step-shots lp-step-shots--${shots.length}`}>
                {shots.map((id) => (
                  <Shot key={id} id={id} locale={locale} />
                ))}
              </div>
            ) : (
              <RulesArt step={art ?? 0} />
            )}
            <h3 className="lp-step-title">
              <span className="sh-rule-num">{i + 1}</span>
              <Phrase>{title()}</Phrase>
            </h3>
            <p className="lp-step-text">
              <Phrase>{text()}</Phrase>
            </p>
          </mo.li>
        ))}
      </ol>
    </div>
  );
}

/** 実際の画面 1 枚。スマホの枠に入れ、GM とプレイヤーのどちらの画面かと、何の画面かを添える。 */
function Shot({ id, locale }: { id: LpShotId; locale: Locale }) {
  const caption = SHOT_CAPTIONS[id]();
  const gm = isGmShot(id);
  return (
    <figure className="lp-shot">
      <div className="lp-shot-phone">
        <img
          src={`/lp/screens/${locale}/${id}.webp`}
          alt={caption}
          width={SHOT_W}
          height={SHOT_H}
          loading="lazy"
          decoding="async"
        />
      </div>
      <figcaption>
        <span className={`lp-shot-who lp-shot-who--${gm ? "gm" : "player"}`}>
          {gm ? m.lp_shot_gm() : m.lp_shot_player()}
        </span>
        <span className="lp-shot-caption">
          <Phrase>{caption}</Phrase>
        </span>
      </figcaption>
    </figure>
  );
}

function Arrow() {
  return (
    <li className="lp-flow-arrow" aria-hidden="true">
      <svg viewBox="0 0 24 24" width={22} height={22}>
        <path d="M12 4v15M6 13l6 6 6-6" className="ra-stroke" />
      </svg>
    </li>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="lp-section">
      <mo.h2 className="sh-display lp-h2" {...RISE}>
        <Phrase>{title}</Phrase>
      </mo.h2>
      {children}
    </section>
  );
}

/** 遊ぶ画面（トップ）へ進むボタン。 */
function Cta({ delay = 0 }: { delay?: number }) {
  return (
    <mo.div
      className="lp-cta"
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ ...SPRING, delay }}
    >
      <mo.div whileHover={{ scale: 1.05, rotate: -1 }} whileTap={{ scale: 0.95 }}>
        <a href="/" className="sh-btn sh-btn--primary lp-cta-btn">
          {m.lp_cta()}
        </a>
      </mo.div>
      <span className="sh-sub">
        <Phrase>{m.lp_cta_note()}</Phrase>
      </span>
    </mo.div>
  );
}

/**
 * 点数の計算を試す。提出までの秒数を動かすと、1〜3 位の点が変わる。
 * 計算はゲームと同じ関数（shared/scoring）を使う。
 */
function ScoreDemo() {
  const [sec, setSec] = useState(36);
  const multiplier = speedMultiplier(sec * 1000, LIMIT_SEC * 1000);
  return (
    <div className="lp-score">
      <label className="lp-score-slider">
        <span>
          {m.lp_score_time({ sec })}
          <b className="lp-mult">{m.multiplier({ value: formatMultiplier(multiplier) })}</b>
        </span>
        <input
          type="range"
          min={0}
          max={LIMIT_SEC}
          value={sec}
          aria-valuetext={m.seconds({ count: sec })}
          onChange={(e) => setSec(Number(e.target.value))}
        />
      </label>
      <ul className="lp-score-bars">
        {BASE_POINTS.map((base, i) => {
          const points = Math.round(base * multiplier);
          return (
            <li key={base}>
              <span className="lp-score-rank">{m.rank_label({ rank: i + 1 })}</span>
              <span className="lp-score-track">
                <mo.span
                  className={`lp-score-fill lp-score-fill--${i + 1}`}
                  animate={{ width: `${(points / BASE_POINTS[0]) * 100}%` }}
                  transition={SPRING}
                />
              </span>
              <span className="lp-score-pts">{formatNumber(points)}</span>
            </li>
          );
        })}
      </ul>
      <div className="lp-streak">
        <p>
          <Phrase>{m.rules_6()}</Phrase>
        </p>
        <div className="lp-streak-chips">
          {[2, 3, 4, 5, 6].map((streak, i) => (
            <mo.span
              key={streak}
              className="lp-streak-chip"
              initial={{ opacity: 0, y: 14, scale: 0.6 }}
              whileInView={{ opacity: 1, y: 0, scale: 1 }}
              viewport={{ once: true }}
              transition={{ ...SPRING, delay: i * 0.12 }}
            >
              {m.points_gain({ points: formatNumber(streakBonus(streak)) })}
            </mo.span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 見出しの周りをゆっくり漂う飾りの丸と星。 */
function Floaters() {
  return (
    <div className="lp-floaters" aria-hidden="true">
      {["#ff9447", "#ffe36b", "#3d6bf0", "#7cc77a", "#ff9447", "#ffe36b"].map((color, i) => (
        <span key={i} className={`lp-floater lp-floater--${i}`} style={{ background: color }} />
      ))}
    </div>
  );
}

const icon = (d: string) => (
  <svg
    viewBox="0 0 24 24"
    width={30}
    height={30}
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);

const FEATURES = [
  {
    icon: icon("M8 12.5l2.8 2.8L16 9.5M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0"),
    title: m.lp_feat_1_title,
    body: m.lp_feat_1_body,
  },
  {
    icon: icon(
      "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 20a6 6 0 0 1 12 0M17 11a2.5 2.5 0 1 0 0-5M16 14.5a5 5 0 0 1 5 5.5",
    ),
    title: m.lp_feat_2_title,
    body: m.lp_feat_2_body,
  },
  {
    icon: icon(
      "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
    ),
    title: m.lp_feat_3_title,
    body: m.lp_feat_3_body,
  },
  {
    icon: icon("M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M11 18h2"),
    title: m.lp_feat_4_title,
    body: m.lp_feat_4_body,
  },
];
