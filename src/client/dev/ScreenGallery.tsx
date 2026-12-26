// 開発用：すべての画面を代表的な値で並べて見る（/__screens）。main.tsx から import.meta.env.DEV のときだけ読み込む。
// ?screen=<id>&lang=<locale> で 1 画面だけを出す（スクリーンショット用）。screen が無ければ一覧。
import { useState, type ReactNode } from "react";
import { isLocale, LOCALE_NAMES, LOCALES, type Locale } from "../../shared/locales";
import type { Total } from "../../shared/protocol";
import type { RoundScore } from "../../shared/scoring";
import { switchLocale } from "../ui/locale";
import { AlbumPage } from "../screens/AlbumPage";
import { CameraBlocked } from "../screens/CameraBlocked";
import { Connecting } from "../screens/Connecting";
import { Disconnected } from "../screens/Disconnected";
import { Dissolved } from "../screens/Dissolved";
import type { Album } from "../photo/album";
import { Final } from "../screens/Final";
import { GmTurn } from "../screens/GmTurn";
import { GmTurnPlayer } from "../screens/GmTurnPlayer";
import { HintError } from "../screens/HintError";
import { HintReadyGm } from "../screens/HintReadyGm";
import { HintWait } from "../screens/HintWait";
import { LobbyGm } from "../screens/LobbyGm";
import { LobbyPlayer } from "../screens/LobbyPlayer";
import { PlayerSubmitted } from "../screens/PlayerSubmitted";
import { PlayerTurn } from "../screens/PlayerTurn";
import { PlayerTurnGm } from "../screens/PlayerTurnGm";
import { ResultsPick, type ResultPhotoView } from "../screens/ResultsPick";
import { ResultsReveal } from "../screens/ResultsReveal";
import { ResultsWait } from "../screens/ResultsWait";
import { Top, type TopDeps } from "../screens/Top";
import { Unsupported } from "../screens/Unsupported";
import { NameStep } from "../screens/NameStep";

const CODE = "482913";
const noop = () => {};
const never = () => new Promise<never>(() => {});
const neverDeps: TopDeps = { create: never, find: never };

/** 色の違う写真の代わり（SVG の data URL）。 */
const svgPhoto = (hue: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 70%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360} 60% 40%)"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/><circle cx="260" cy="120" r="50" fill="hsl(${(hue + 180) % 360} 70% 60%)"/></svg>`,
  )}`;

const params = new URLSearchParams(location.search);
/**
 * ?sample：LP の画面一覧の撮影用（scripts/lp-screens/capture.ts）。
 * 写真を /__sample/*.jpg（撮影のときに風景の画像を返す）にし、名前をその言語のふつうの名前にする。
 */
/** 開発用の一覧の見出し。開発者だけが見る画面なので、訳さない。 */
const GALLERY_TITLE = "Screens";
const SAMPLE = params.has("sample");
const SAMPLE_LANG = params.get("lang");
const SAMPLE_LOCALE: Locale = isLocale(SAMPLE_LANG) ? SAMPLE_LANG : "ja";
/**
 * ?sample&set=room：日本語の PV（video/src/Pv.tsx）の撮影用。部屋の中で遊ぶ動画の話に合わせ、
 * プレイヤーを 3 人にし、ヒントと点数を部屋のお題（本棚の上の観葉植物）に合わせる。
 */
const ROOM = SAMPLE && params.get("set") === "room";
/** GM のお題の写真。 */
const gmPhoto = () => (SAMPLE ? "/__sample/topic.jpg" : svgPhoto(200));
/** プレイヤー i の写真（自分の写真は i = 1）。 */
const playerPhoto = (i: number) => (SAMPLE ? `/__sample/p${i % 8}.jpg` : svgPhoto(i * 47));

/** 撮影用の名前（先頭が GM）。 */
const SAMPLE_NAMES: Record<Locale, string[]> = {
  ja: ["ゆうき", "はるか", "そうた", "みお", "けんた", "あや", "りく", "ひなた", "ゆい"],
  en: ["Alex", "Sam", "Mia", "Leo", "Emma", "Noah", "Lily", "Jack", "Zoe"],
  "zh-Hans": ["小雨", "子涵", "浩然", "欣怡", "宇轩", "梓萱", "俊杰", "雨桐", "思远"],
  "zh-Hant": ["小雨", "子涵", "浩然", "欣怡", "宇軒", "梓萱", "俊傑", "雨桐", "思遠"],
  ko: ["지훈", "서연", "민준", "하은", "도윤", "지우", "서준", "수아", "예준"],
  es: ["Lucía", "Mateo", "Sofía", "Hugo", "Valeria", "Daniel", "Martina", "Pablo", "Carmen"],
  fr: ["Camille", "Lucas", "Chloé", "Hugo", "Léa", "Louis", "Manon", "Jules", "Inès"],
  de: ["Lena", "Felix", "Mia", "Jonas", "Emma", "Paul", "Hannah", "Leon", "Clara"],
  "pt-BR": ["Ana", "Pedro", "Júlia", "Lucas", "Beatriz", "Gabriel", "Larissa", "Rafael", "Camila"],
  id: ["Putri", "Budi", "Sari", "Rizky", "Dewi", "Agus", "Nadia", "Fajar", "Intan"],
  vi: ["Linh", "Minh", "Hà", "Nam", "Thảo", "Huy", "Mai", "Tuấn", "Lan"],
};

const NAMES = SAMPLE
  ? SAMPLE_NAMES[SAMPLE_LOCALE].slice(1, ROOM ? 4 : undefined)
  : [
      "はるか",
      "そうた",
      "みお",
      "けんた",
      "あや",
      "Maximilianus",
      "ながいなまえのプレイヤー",
      "WWWWWWWWWWWW",
    ];
const GM_NAME = SAMPLE ? SAMPLE_NAMES[SAMPLE_LOCALE][0]! : "ゆうき";
const LONG_NAME = SAMPLE ? GM_NAME : "ながいなまえのプレイヤー";
const LONG_GM_NAME = SAMPLE ? GM_NAME : "Maximilianus";
const members = (n: number) =>
  Array.from({ length: ROOM ? Math.min(n, NAMES.length) : n }, (_, i) => ({
    pid: `p${i}`,
    label:
      i < NAMES.length
        ? NAMES[i]!
        : `${NAMES[i % NAMES.length]} (${Math.floor(i / NAMES.length) + 1})`,
  }));
const FEW = members(4);
const MANY = members(59); // GM と合わせて 60 人
const ALBUM: Album = {
  gameId: "g",
  rounds: [1, 2, 3].map((round) => ({
    round,
    topicUrl: gmPhoto(),
    photos: FEW.map((p, i) => ({
      label: p.label,
      url: playerPhoto(i),
      rank: i < 3 ? i + 1 : null,
      mine: i === 1,
    })),
  })),
};
const samplePage = () =>
  Promise.resolve({
    expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
    rounds: ALBUM.rounds.map((r) => ({
      round: r.round,
      topicUrl: r.topicUrl,
      photos: r.photos.map((p) => ({ url: p.url, name: p.label, rank: p.rank })),
    })),
  });

/** お題（夕方の湖と山、水辺の赤い小屋）に合わせた 5 つのヒント。下ほどくわしい。 */
const HINTS: Record<Locale, string[]> = {
  ja: [
    "空の色がゆっくり変わっていく時間",
    "近くに水がある",
    "遠くに雪の残る山が連なっている",
    "水辺に赤い小屋が建っている",
    "湖の手前の岸から、赤い小屋と山並みを一緒に撮っている",
  ],
  en: [
    "The sky is slowly changing colour",
    "There is water nearby",
    "A range of snow-capped mountains in the distance",
    "A small red hut stands by the water",
    "Taken from the near shore of the lake, with the red hut and the mountains in one frame",
  ],
  "zh-Hans": [
    "天空的颜色正在慢慢变化",
    "附近有水",
    "远处有一排积雪的山",
    "水边有一间红色的小屋",
    "从湖的近岸拍摄，红色小屋和群山同在画面中",
  ],
  "zh-Hant": [
    "天空的顏色正在慢慢變化",
    "附近有水",
    "遠處有一排積雪的山",
    "水邊有一間紅色的小屋",
    "從湖的近岸拍攝，紅色小屋和群山同在畫面中",
  ],
  ko: [
    "하늘빛이 천천히 바뀌는 시간",
    "근처에 물이 있다",
    "멀리 눈 덮인 산들이 이어져 있다",
    "물가에 빨간 오두막이 있다",
    "호수 앞쪽 기슭에서 빨간 오두막과 산줄기를 함께 찍었다",
  ],
  es: [
    "El cielo va cambiando de color poco a poco",
    "Hay agua cerca",
    "Al fondo se ve una cadena de montañas nevadas",
    "Hay una cabaña roja junto al agua",
    "Tomada desde la orilla cercana del lago, con la cabaña roja y las montañas en el mismo encuadre",
  ],
  fr: [
    "Le ciel change lentement de couleur",
    "Il y a de l’eau à proximité",
    "Une chaîne de montagnes enneigées au loin",
    "Une petite cabane rouge au bord de l’eau",
    "Prise depuis la rive proche du lac, avec la cabane rouge et les montagnes dans le même cadre",
  ],
  de: [
    "Der Himmel wechselt langsam seine Farbe",
    "In der Nähe ist Wasser",
    "In der Ferne eine Kette schneebedeckter Berge",
    "Am Wasser steht eine kleine rote Hütte",
    "Vom nahen Seeufer aus aufgenommen, rote Hütte und Berge im selben Bild",
  ],
  "pt-BR": [
    "O céu está mudando de cor aos poucos",
    "Há água por perto",
    "Uma cadeia de montanhas com neve ao longe",
    "Uma cabana vermelha à beira da água",
    "Tirada da margem mais próxima do lago, com a cabana vermelha e as montanhas no mesmo quadro",
  ],
  id: [
    "Warna langit perlahan berubah",
    "Ada air di dekatnya",
    "Deretan gunung bersalju di kejauhan",
    "Ada pondok merah kecil di tepi air",
    "Diambil dari tepi danau yang dekat, pondok merah dan pegunungan dalam satu bingkai",
  ],
  vi: [
    "Bầu trời đang dần đổi màu",
    "Gần đó có nước",
    "Xa xa là dãy núi phủ tuyết",
    "Có một căn chòi đỏ bên mép nước",
    "Chụp từ bờ hồ phía gần, có cả căn chòi đỏ và dãy núi trong khung hình",
  ],
};
/** 部屋のお題（本棚の上の観葉植物）に合わせた 5 つのヒント（video/src/pvScript.ts の PV_HINTS と同じ）。 */
const ROOM_HINTS = [
  "緑色のものが写っている",
  "窓からの光が当たっている",
  "目線より高いところにある",
  "本がたくさん並んでいる近く",
  "本棚の上の観葉植物",
];
/** 嘘のヒントの index（5 つの例のうち、嘘ということにするもの）。 */
const LIE = 2;
const hints = (locale: Locale) => (ROOM ? ROOM_HINTS : HINTS[locale]);

const photos = (n: number): ResultPhotoView[] =>
  members(n).map((p, i) => ({ ...p, url: playerPhoto(i), valid: ROOM || i !== 2 }));

/** 部屋の PV の点数（そうた 1 位、はるか 2 位、みお 3 位。Pv.tsx の ScorePops と同じ）。 */
const ROOM_SCORES: RoundScore[] = [
  { pid: "p1", rank: 1, tMs: 40_000, multiplier: 0.95, points: 950, bonus: 0, streak: 1 },
  { pid: "p0", rank: 2, tMs: 70_000, multiplier: 0.9, points: 630, bonus: 0, streak: 1 },
  { pid: "p2", rank: 3, tMs: 110_000, multiplier: 0.8, points: 320, bonus: 0, streak: 1 },
];
const ROOM_TOTALS: Total[] = [
  { pid: "p1", total: 2450, rank: 1, delta: 1 },
  { pid: "p0", total: 2100, rank: 2, delta: -1 },
  { pid: "p2", total: 1720, rank: 3, delta: 0 },
];
const ROOM_PICKS = ["p1", "p0", "p2"];
const SAMPLE_SCORES: RoundScore[] = [
  { pid: "p1", rank: 1, tMs: 12_000, multiplier: 0.9, points: 900, bonus: 200, streak: 3 },
  { pid: "p6", rank: 2, tMs: 6_000, multiplier: 0.95, points: 665, bonus: 0, streak: 1 },
  { pid: "p0", rank: 3, tMs: 31_000, multiplier: 0.74, points: 370, bonus: 0, streak: 1 },
  { pid: "p3", rank: null, tMs: 20_000, multiplier: null, points: 0, bonus: 0, streak: 0 },
];
const scores = ROOM ? ROOM_SCORES : SAMPLE_SCORES;
const totals = (n: number): Total[] =>
  ROOM
    ? ROOM_TOTALS
    : members(n).map((p, i) => ({
        pid: p.pid,
        total: Math.max(0, 2650 - i * 310),
        rank: i + 1,
        delta: [1, -1, 0, 2, -2][i % 5]!,
      }));

type Entry = { id: string; render(locale: Locale): ReactNode };

const ago = (ms: number) => Date.now() - ms;

const ENTRIES: Entry[] = [
  { id: "top", render: () => <Top onEntered={noop} onCreate={noop} deps={neverDeps} /> },
  { id: "name-join", render: () => <NameStep code={CODE} onSubmit={never} onBack={noop} /> },
  { id: "name-create", render: () => <NameStep onSubmit={never} onBack={noop} /> },
  { id: "unsupported", render: () => <Unsupported /> },
  { id: "connecting", render: () => <Connecting /> },
  { id: "preparing", render: () => <Connecting preparing /> },
  { id: "claiming", render: () => <Connecting kind="claiming" /> },
  { id: "rejoining", render: () => <Connecting kind="rejoining" /> },
  { id: "claim-failed", render: () => <Connecting kind="claimFailed" onLeave={noop} /> },
  {
    id: "lobby-gm-empty",
    render: () => (
      <LobbyGm
        code={CODE}
        gmName={GM_NAME}
        players={[]}
        rounds={3}
        limitSec={180}
        onStart={noop}
        onTransfer={never}
        onDissolve={noop}
        onRename={async () => {}}
      />
    ),
  },
  {
    id: "lobby-gm",
    render: () => (
      <LobbyGm
        code={CODE}
        gmName={GM_NAME}
        players={FEW}
        rounds={3}
        limitSec={180}
        onStart={noop}
        onTransfer={never}
        onDissolve={noop}
        onRename={async () => {}}
      />
    ),
  },
  {
    id: "lobby-gm-60",
    render: () => (
      <LobbyGm
        code={CODE}
        gmName={GM_NAME}
        players={MANY}
        rounds={3}
        limitSec={180}
        onStart={noop}
        onTransfer={never}
        onDissolve={noop}
        onRename={async () => {}}
      />
    ),
  },
  {
    id: "lobby-player",
    render: () => (
      <LobbyPlayer
        code={CODE}
        me={{ ...FEW[1]!, name: FEW[1]!.label }}
        onRename={async () => {}}
        gmName={GM_NAME}
        players={FEW}
        rounds={3}
        limitSec={180}
        onLeave={noop}
      />
    ),
  },
  {
    id: "lobby-player-long",
    render: () => (
      <LobbyPlayer
        code={CODE}
        me={{ ...members(8)[6]!, name: members(8)[6]!.label }}
        onRename={async () => {}}
        gmName={LONG_GM_NAME}
        players={members(8)}
        rounds={3}
        limitSec={180}
        onLeave={noop}
      />
    ),
  },
  { id: "gm-turn", render: () => <GmTurn round={2} rounds={3} onPhoto={never} /> },
  {
    id: "gm-turn-player",
    render: () => (
      <GmTurnPlayer
        code={CODE}
        round={2}
        rounds={3}
        gmName={LONG_NAME}
        me={{ label: NAMES[1]!, total: 1520, rank: 2 }}
      />
    ),
  },
  { id: "hint-wait", render: () => <HintWait code={CODE} round={2} rounds={3} /> },
  { id: "hint-ready", render: () => <HintWait code={CODE} round={2} rounds={3} ready /> },
  {
    id: "hint-ready-gm",
    render: (l) => (
      <HintReadyGm
        round={2}
        rounds={3}
        hints={hints(l)}
        lie={LIE}
        photoUrl={gmPhoto()}
        onBegin={noop}
      />
    ),
  },
  {
    id: "hint-error",
    render: () => <HintError round={2} rounds={3} onRetry={never} onDissolve={noop} />,
  },
  {
    id: "player-turn",
    render: (l) => (
      <PlayerTurn
        code={CODE}
        round={2}
        rounds={3}
        limitSec={180}
        turnStartedLocalAt={ago(24_000)}
        hints={hints(l).slice(0, 3)}
        submitted={false}
        submittedCount={2}
        playerCount={4}
        onShutter={never}
      />
    ),
  },
  // 高さがいちばん要る場合：ヒントが 5 つとも出ている、提出の後の撮り直し
  {
    id: "player-turn-full",
    render: (l) => (
      <PlayerTurn
        code={CODE}
        round={2}
        rounds={3}
        limitSec={180}
        turnStartedLocalAt={ago(130_000)}
        hints={hints(l)}
        submitted={false}
        submittedCount={2}
        playerCount={4}
        onShutter={never}
      />
    ),
  },
  {
    id: "player-turn-retake",
    render: (l) => (
      <PlayerTurn
        code={CODE}
        round={2}
        rounds={3}
        limitSec={180}
        turnStartedLocalAt={ago(130_000)}
        hints={hints(l)}
        submitted
        submittedCount={4}
        playerCount={4}
        onShutter={never}
      />
    ),
  },
  {
    id: "player-turn-gm",
    render: (l) => (
      <PlayerTurnGm
        round={2}
        rounds={3}
        limitSec={180}
        turnStartedLocalAt={ago(24_000)}
        hints={hints(l)}
        lie={LIE}
        shown={3}
        photoUrl={gmPhoto()}
        players={FEW}
        submitted={["p0", "p2"]}
      />
    ),
  },
  {
    id: "player-turn-gm-60",
    render: (l) => (
      <PlayerTurnGm
        round={2}
        rounds={3}
        limitSec={180}
        turnStartedLocalAt={ago(44_000)}
        hints={hints(l)}
        lie={LIE}
        shown={5}
        photoUrl={gmPhoto()}
        players={MANY}
        submitted={MANY.slice(0, 40).map((p) => p.pid)}
      />
    ),
  },
  {
    id: "player-submitted",
    render: (l) => (
      <PlayerSubmitted
        round={2}
        rounds={3}
        startedAt={ago(39_000)}
        limitSec={180}
        photoUrl={playerPhoto(1)}
        submitted={2}
        total={4}
        hints={hints(l).slice(0, 2)}
        resubmitsLeft={2}
        penalty={100}
        onResubmit={noop}
      />
    ),
  },
  {
    id: "player-submitted-closing",
    render: (l) => (
      <PlayerSubmitted
        round={2}
        rounds={3}
        startedAt={ago(65_000)}
        limitSec={180}
        photoUrl={playerPhoto(1)}
        submitted={4}
        total={4}
        hints={hints(l).slice(0, 3)}
        resubmitsLeft={2}
        penalty={100}
        closingIn={12}
        onResubmit={noop}
      />
    ),
  },
  {
    id: "results-pick-checking",
    render: () => (
      <ResultsPick
        round={2}
        rounds={3}
        gmPhotoUrl={gmPhoto()}
        photos={null}
        missing={[]}
        picks={[]}
        ties={[]}
        onToggle={noop}
        onToggleTie={noop}
        onConfirm={noop}
      />
    ),
  },
  {
    id: "results-pick",
    render: () => (
      <ResultsPick
        round={2}
        rounds={3}
        gmPhotoUrl={gmPhoto()}
        photos={photos(7)}
        missing={ROOM ? [] : [NAMES[7]!]}
        picks={ROOM ? ROOM_PICKS : ["p1", "p6", "p3"]}
        ties={ROOM ? [] : ["p6"]}
        onToggle={noop}
        onToggleTie={noop}
        onConfirm={noop}
      />
    ),
  },
  {
    id: "results-pick-none",
    render: () => (
      <ResultsPick
        round={2}
        rounds={3}
        gmPhotoUrl={gmPhoto()}
        photos={[]}
        missing={[NAMES[1]!, NAMES[0]!]}
        picks={[]}
        ties={[]}
        onToggle={noop}
        onToggleTie={noop}
        onConfirm={noop}
      />
    ),
  },
  {
    id: "results-wait-none",
    render: () => (
      <ResultsWait
        code={CODE}
        round={2}
        rounds={3}
        gmName={GM_NAME}
        gmPhotoUrl={gmPhoto()}
        photos={[]}
        mePid="p1"
      />
    ),
  },
  {
    id: "results-wait",
    render: () => (
      <ResultsWait
        code={CODE}
        round={2}
        rounds={3}
        gmName={GM_NAME}
        gmPhotoUrl={gmPhoto()}
        photos={photos(7)}
        mePid="p1"
      />
    ),
  },
  {
    id: "results-wait-collecting",
    render: () => (
      <ResultsWait code={CODE} round={2} rounds={3} gmName={GM_NAME} photos={null} mePid="p1" />
    ),
  },
  ...[true, false].map((isGm) => ({
    id: isGm ? "results-reveal-gm" : "results-reveal",
    render: (l: Locale) => (
      <ResultsReveal
        code={CODE}
        round={2}
        rounds={3}
        scores={scores}
        totals={totals(8)}
        players={members(8)}
        photoUrls={Object.fromEntries(photos(8).map((p) => [p.pid, p.url]))}
        lie={{ index: LIE, text: hints(l)[LIE]! }}
        mePid={ROOM ? "p1" : "p3"}
        isGm={isGm}
        onNext={noop}
      />
    ),
  })),
  ...[true, false].map((isGm) => ({
    id: isGm ? "final-gm" : "final",
    render: () => (
      <Final
        code={CODE}
        rounds={3}
        totals={totals(8)}
        players={members(8)}
        mePid={ROOM ? "p1" : "p6"}
        isGm={isGm}
        // LP と PV の撮影では出さない（公開している画像と揃えておく）
        roomPhotos={
          SAMPLE
            ? null
            : isGm
              ? { album: ALBUM, publishing: { publish: never, unpublish: never } }
              : { album: ALBUM }
        }
        onBackToLobby={noop}
        onLeave={noop}
      />
    ),
  })),
  {
    id: "disconnected",
    render: () => (
      <Disconnected
        code={CODE}
        round={2}
        rounds={3}
        gmName={GM_NAME}
        since={ago(75_000)}
        me={{ rank: 2, total: 1520 }}
        onLeave={noop}
      />
    ),
  },
  {
    id: "album",
    render: () => (
      <AlbumPage id="0123456789abcdef0123456789abcdef" load={samplePage} onTop={noop} />
    ),
  },
  { id: "dissolved", render: () => <Dissolved code={CODE} onLeave={noop} /> },
  { id: "camera-denied", render: () => <CameraBlocked reason="denied" onRetry={noop} /> },
  { id: "camera-unavailable", render: () => <CameraBlocked reason="unavailable" onRetry={noop} /> },
];

/** Top は navigator.languages から言語を決めるので、指定した言語を先頭にしておく。 */
function forceLocale(locale: Locale) {
  Object.defineProperty(navigator, "languages", { configurable: true, get: () => [locale] });
  switchLocale(locale);
}

export function ScreenGallery() {
  const lang = params.get("lang");
  const locale: Locale = isLocale(lang) ? lang : "ja";
  const [ready] = useState(() => (forceLocale(locale), true));
  const id = params.get("screen");
  const entry = ENTRIES.find((e) => e.id === id);
  if (!ready) return null;
  if (entry) return <>{entry.render(locale)}</>;
  return (
    <main
      style={{
        maxWidth: 720,
        margin: "0 auto",
        padding: 20,
        fontFamily: "var(--font-body), sans-serif",
      }}
    >
      <h1 className="sh-display" style={{ fontSize: 24 }}>
        {GALLERY_TITLE}
      </h1>
      <p>
        {LOCALES.map((l) => (
          <a
            key={l}
            href={`?lang=${l}`}
            style={{ marginRight: 10, fontWeight: l === locale ? 800 : 400 }}
          >
            {LOCALE_NAMES[l]}
          </a>
        ))}
      </p>
      <ul>
        {ENTRIES.map((e) => (
          <li key={e.id}>
            <a href={`?screen=${e.id}&lang=${locale}`}>{e.id}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}
