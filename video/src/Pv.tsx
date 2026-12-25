// 日本語の PV（横長 1920×1080）。部屋のイラストの中で、ゲームマスターとプレイヤーが実際に動く様子を見せ、
// 場面によって本物のスマホ画面（public/clips/ja/*.mp4）を右に添える。台本は src/pvScript.ts。
import type { CSSProperties, ReactNode } from "react";
import {
  AbsoluteFill,
  Easing,
  Html5Audio,
  Img,
  interpolate,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { FONTS } from "./locales";
import { C, Caption, Flash, Phone, PhoneContent, URL_TEXT, card, display, useFonts } from "./Promo";
import {
  PV_BEATS,
  PV_HINTS,
  PV_NAMES,
  PV_PHOTOS,
  PV_TEXT,
  type PvBeatId,
  type PvPhotoName,
  type View,
} from "./pvScript";
import { FPS, SCENES, type Scene } from "./timeline";

export type PvProps = {
  /** 場面ごとの読み上げの長さ（秒）。null なら声なし。 */
  voice: Partial<Record<PvBeatId, number>> | null;
};

/** 声が無いときの場面の長さ（秒）。 */
const BASE_SECONDS = 4;
/** 声のあとに残す間（秒）。 */
const TAIL = 0.8;
/** 声が始まるまでの間（フレーム）。 */
const VOICE_DELAY = 6;

export function pvBeatFrames(id: PvBeatId, voice: PvProps["voice"]): number {
  const v = voice?.[id];
  const seconds = v ? v + TAIL + VOICE_DELAY / FPS : BASE_SECONDS;
  return Math.round(seconds * FPS);
}

export function pvTotalFrames(voice: PvProps["voice"]): number {
  return PV_BEATS.reduce((sum, b) => sum + pvBeatFrames(b.id, voice), 0);
}

/** 場面の始まり（フレーム）と長さ。 */
type Span = { from: number; frames: number };
type Spans = (id: PvBeatId) => Span;
function spans(voice: PvProps["voice"]): Spans {
  let from = 0;
  const table = new Map<PvBeatId, Span>();
  for (const b of PV_BEATS) {
    const frames = pvBeatFrames(b.id, voice);
    table.set(b.id, { from, frames });
    from += frames;
  }
  return (id) => table.get(id) ?? { from: 0, frames: 0 };
}

/* ---------- 部屋 ---------- */

const ROOM = { w: 1920, h: 1080, floor: 700 };

/** 部屋のイラスト。viewBox を変えれば一部を切り出した「写真」にもなる。 */
const Room = ({
  view,
  style,
}: {
  view?: [number, number, number, number];
  style?: CSSProperties;
}) => {
  const [vx, vy, vw, vh] = view ?? [0, 0, ROOM.w, ROOM.h];
  return (
    <svg viewBox={`${vx} ${vy} ${vw} ${vh}`} preserveAspectRatio="xMidYMid slice" style={style}>
      {/* 壁と床 */}
      <rect x={0} y={0} width={ROOM.w} height={ROOM.floor} fill="#fff3dc" />
      <rect x={0} y={ROOM.floor - 24} width={ROOM.w} height={24} fill="#e9d2ad" />
      <rect x={0} y={ROOM.floor} width={ROOM.w} height={ROOM.h - ROOM.floor} fill="#ecc896" />
      {[0, 1, 2, 3, 4].map((i) => (
        <line
          key={i}
          x1={0}
          x2={ROOM.w}
          y1={ROOM.floor + 40 + i * 80}
          y2={ROOM.floor + 40 + i * 80}
          stroke="#dcb47e"
          strokeWidth={4}
        />
      ))}
      {/* 窓 */}
      <rect
        x={150}
        y={120}
        width={380}
        height={300}
        rx={14}
        fill="#bfe3ff"
        stroke={C.ink}
        strokeWidth={8}
      />
      <circle cx={450} cy={190} r={36} fill="#fff1a8" />
      <path d="M150 360 Q260 300 360 350 T530 330 L530 420 L150 420 Z" fill="#9ad19a" />
      <line x1={340} y1={120} x2={340} y2={420} stroke={C.ink} strokeWidth={8} />
      <line x1={150} y1={270} x2={530} y2={270} stroke={C.ink} strokeWidth={8} />
      <rect x={120} y={100} width={60} height={360} rx={10} fill="#ffb3a1" opacity={0.9} />
      <rect x={500} y={100} width={60} height={360} rx={10} fill="#ffb3a1" opacity={0.9} />
      {/* 窓の光 */}
      <path d="M150 420 L530 420 L760 700 L240 700 Z" fill="#fffbe6" opacity={0.5} />
      {/* 時計と絵 */}
      <circle cx={760} cy={180} r={56} fill="#fff" stroke={C.ink} strokeWidth={8} />
      <line
        x1={760}
        y1={180}
        x2={760}
        y2={142}
        stroke={C.ink}
        strokeWidth={7}
        strokeLinecap="round"
      />
      <line
        x1={760}
        y1={180}
        x2={788}
        y2={196}
        stroke={C.ink}
        strokeWidth={7}
        strokeLinecap="round"
      />
      <rect
        x={880}
        y={150}
        width={160}
        height={120}
        rx={8}
        fill="#ffe36b"
        stroke={C.ink}
        strokeWidth={7}
      />
      <path d="M896 254 L940 200 L972 236 L996 214 L1024 254 Z" fill="#ff9447" />
      {/* ソファ */}
      <rect
        x={300}
        y={500}
        width={480}
        height={150}
        rx={40}
        fill="#6c8cf5"
        stroke={C.ink}
        strokeWidth={8}
      />
      <rect
        x={270}
        y={560}
        width={540}
        height={130}
        rx={36}
        fill="#5677e8"
        stroke={C.ink}
        strokeWidth={8}
      />
      <rect
        x={330}
        y={540}
        width={120}
        height={70}
        rx={20}
        fill="#ffe36b"
        stroke={C.ink}
        strokeWidth={6}
      />
      <rect x={300} y={690} width={24} height={30} fill={C.ink} />
      <rect x={756} y={690} width={24} height={30} fill={C.ink} />
      {/* 本棚と観葉植物（お題の場所） */}
      <rect
        x={1120}
        y={300}
        width={300}
        height={420}
        rx={10}
        fill="#c98b55"
        stroke={C.ink}
        strokeWidth={8}
      />
      {[0, 1, 2].map((row) => (
        <g key={row}>
          <rect x={1140} y={322 + row * 132} width={260} height={110} fill="#a86c3d" />
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <rect
              key={i}
              x={1150 + i * 34 + (row % 2) * 10}
              y={322 + row * 132 + 20 + ((i * 7 + row * 3) % 4) * 6}
              width={26}
              height={90 - ((i * 7 + row * 3) % 4) * 6}
              rx={4}
              fill={["#ff9447", "#3d6bf0", "#2bb673", "#f06292", "#ffe36b"][(i + row) % 5]}
              stroke={C.ink}
              strokeWidth={4}
            />
          ))}
        </g>
      ))}
      <path
        d="M1255 300 L1325 300 L1315 250 L1265 250 Z"
        fill="#f0f0f0"
        stroke={C.ink}
        strokeWidth={7}
      />
      {[
        "M1290 250 Q1240 200 1230 150 Q1280 170 1290 250",
        "M1290 250 Q1340 190 1360 140 Q1310 160 1290 250",
        "M1290 250 Q1290 180 1295 120 Q1320 180 1290 250",
        "M1290 250 Q1250 230 1210 215 Q1260 205 1290 250",
        "M1290 250 Q1335 235 1375 220 Q1330 205 1290 250",
      ].map((d) => (
        <path key={d} d={d} fill="#2bb673" stroke={C.ink} strokeWidth={6} strokeLinejoin="round" />
      ))}
      {/* ドア */}
      <rect
        x={1560}
        y={260}
        width={220}
        height={440}
        rx={10}
        fill="#e7b37f"
        stroke={C.ink}
        strokeWidth={8}
      />
      <circle cx={1750} cy={490} r={12} fill={C.ink} />
      {/* ローテーブルとラグ */}
      <ellipse cx={900} cy={900} rx={480} ry={90} fill="#f7a8a0" opacity={0.6} />
      <rect
        x={760}
        y={780}
        width={300}
        height={30}
        rx={10}
        fill="#a86c3d"
        stroke={C.ink}
        strokeWidth={7}
      />
      <rect x={780} y={808} width={20} height={50} fill={C.ink} />
      <rect x={1020} y={808} width={20} height={50} fill={C.ink} />
      <rect
        x={880}
        y={748}
        width={40}
        height={34}
        rx={6}
        fill="#fff"
        stroke={C.ink}
        strokeWidth={6}
      />
    </svg>
  );
};

/* ---------- 人 ---------- */

type Pose =
  | "stand"
  | "walk"
  | "phone"
  | "phoneUp"
  | "shoot"
  | "cover"
  | "think"
  | "shrug"
  | "cheer"
  | "look";
type Key = { at: number; x: number; y: number; pose: Pose; face: 1 | -1 };
type Actor = { id: string; name: string; color: string; hair: string; gm?: boolean; keys: Key[] };

/** 時刻 frame の位置と姿勢。キーとキーのあいだは歩いて移動する。 */
function actorState(keys: Key[], frame: number) {
  const sorted = keys.toSorted((a, b) => a.at - b.at);
  let prev = sorted[0];
  for (const k of sorted) if (k.at <= frame) prev = k;
  const next = sorted.find((k) => k.at > frame);
  const walkFrames = 22;
  if (next && (next.x !== prev.x || next.y !== prev.y) && frame > next.at - walkFrames) {
    const t = interpolate(frame, [next.at - walkFrames, next.at], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.inOut(Easing.quad),
    });
    return {
      x: prev.x + (next.x - prev.x) * t,
      y: prev.y + (next.y - prev.y) * t,
      pose: "walk" as const,
      face: next.x >= prev.x ? (1 as const) : (-1 as const),
    };
  }
  return { x: prev.x, y: prev.y, pose: prev.pose, face: prev.face };
}

/** 人の形（足もとが (0,0)）。 */
const Person = ({ actor, frame }: { actor: Actor; frame: number }) => {
  const s = actorState(actor.keys, frame);
  const t = frame / FPS;
  const walking = s.pose === "walk";
  const swing = walking ? Math.sin(t * 14) : 0;
  const bob = walking ? Math.abs(Math.sin(t * 14)) * -8 : 0;
  const jump = s.pose === "cheer" ? -Math.abs(Math.sin(t * 7)) * 50 : 0;
  const breathe = Math.sin(t * 3 + actor.id.length) * 2;
  const back = s.pose === "cover";
  const shoulderY = -190;
  // 手の位置（右手、左手）
  const hands: Record<Pose, [[number, number], [number, number]]> = {
    stand: [
      [52, -100],
      [-52, -100],
    ],
    walk: [
      [30 + swing * 26, -100],
      [-30 - swing * 26, -100],
    ],
    phone: [
      [40, -170],
      [-50, -110],
    ],
    phoneUp: [
      [60, -300],
      [-52, -100],
    ],
    shoot: [
      [70, -235],
      [52, -228],
    ],
    cover: [
      [24, -250],
      [-24, -250],
    ],
    think: [
      [18, -222],
      [-50, -110],
    ],
    shrug: [
      [90, -210],
      [-90, -210],
    ],
    cheer: [
      [70, -320],
      [-70, -320],
    ],
    look: [
      [60, -230],
      [-52, -100],
    ],
  };
  const [rh, lh] = hands[s.pose];
  const holdsPhone = ["phone", "phoneUp", "shoot", "look"].includes(s.pose);
  const phoneHand = s.pose === "shoot" ? [62, -240] : rh;
  const legL = walking ? swing * 22 : 0;
  return (
    <g>
      <g transform={`translate(${s.x} ${s.y + bob + jump}) scale(${s.face} 1)`}>
        <ellipse cx={0} cy={4 - jump - bob} rx={60} ry={12} fill="rgba(0,0,0,0.15)" />
        {/* 足 */}
        <line
          x1={-18}
          y1={-90}
          x2={-18 + legL}
          y2={0}
          stroke={C.ink}
          strokeWidth={22}
          strokeLinecap="round"
        />
        <line
          x1={18}
          y1={-90}
          x2={18 - legL}
          y2={0}
          stroke={C.ink}
          strokeWidth={22}
          strokeLinecap="round"
        />
        {/* からだ */}
        <rect
          x={-50}
          y={-215 + breathe}
          width={100}
          height={135 - breathe}
          rx={38}
          fill={actor.color}
          stroke={C.ink}
          strokeWidth={7}
        />
        {/* 腕 */}
        <line
          x1={-38}
          y1={shoulderY}
          x2={lh[0]}
          y2={lh[1]}
          stroke={C.ink}
          strokeWidth={26}
          strokeLinecap="round"
        />
        <line
          x1={-38}
          y1={shoulderY}
          x2={lh[0]}
          y2={lh[1]}
          stroke={actor.color}
          strokeWidth={14}
          strokeLinecap="round"
        />
        {/* 頭 */}
        <circle cx={0} cy={-262} r={50} fill="#ffd9b8" stroke={C.ink} strokeWidth={7} />
        {back ? (
          <path
            d="M-50 -262 A50 50 0 0 1 50 -262 L50 -240 A50 50 0 0 1 -50 -240 Z"
            fill={actor.hair}
          />
        ) : (
          <>
            <path
              d="M-52 -266 A52 52 0 0 1 52 -266 Q20 -280 -10 -258 Q-30 -270 -52 -266 Z"
              fill={actor.hair}
              stroke={C.ink}
              strokeWidth={6}
            />
            <circle cx={20} cy={-254} r={6} fill={C.ink} />
            <circle cx={-8} cy={-254} r={6} fill={C.ink} />
            <path
              d={s.pose === "cheer" ? "M-4 -236 Q8 -222 22 -236" : "M0 -234 Q8 -228 16 -234"}
              stroke={C.ink}
              strokeWidth={5}
              fill="none"
              strokeLinecap="round"
            />
          </>
        )}
        {actor.gm ? (
          <path
            d="M-32 -302 L-36 -340 L-14 -322 L0 -350 L14 -322 L36 -340 L32 -302 Z"
            fill={C.gold}
            stroke={C.ink}
            strokeWidth={6}
            strokeLinejoin="round"
          />
        ) : null}
        {/* 手前の腕とスマホ */}
        {holdsPhone ? (
          <rect
            x={phoneHand[0] - 16}
            y={phoneHand[1] - 30}
            width={32}
            height={56}
            rx={6}
            fill="#222"
            stroke={C.ink}
            strokeWidth={4}
          />
        ) : null}
        <line
          x1={38}
          y1={shoulderY}
          x2={rh[0]}
          y2={rh[1]}
          stroke={C.ink}
          strokeWidth={26}
          strokeLinecap="round"
        />
        <line
          x1={38}
          y1={shoulderY}
          x2={rh[0]}
          y2={rh[1]}
          stroke={actor.color}
          strokeWidth={14}
          strokeLinecap="round"
        />
        <circle cx={rh[0]} cy={rh[1]} r={13} fill="#ffd9b8" stroke={C.ink} strokeWidth={5} />
        <circle cx={lh[0]} cy={lh[1]} r={13} fill="#ffd9b8" stroke={C.ink} strokeWidth={5} />
      </g>
      <g transform={`translate(${s.x} ${s.y + bob + jump - (actor.gm ? 400 : 370)})`}>
        <rect
          x={-70}
          y={-26}
          width={140}
          height={46}
          rx={23}
          fill="#fff"
          stroke={C.ink}
          strokeWidth={4}
        />
        <text x={0} y={9} textAnchor="middle" fontSize={28} fontWeight={800} fill={C.ink}>
          {actor.name}
        </text>
      </g>
    </g>
  );
};

/* ---------- 動きの台本 ---------- */

type Where = { x: number; y: number; pose: Pose; face?: 1 | -1 };
/** 場面ごとに、場面の何秒目にどこでどうしているか。 */
type Blocking = Partial<Record<PvBeatId, Record<string, [sec: number, w: Where][]>>>;

const BLOCKING: Blocking = {
  gather: {
    gm: [
      [0, { x: -150, y: 880, pose: "stand" }],
      [1.2, { x: 560, y: 880, pose: "stand" }],
    ],
    a: [
      [0, { x: -150, y: 900, pose: "stand" }],
      [1.6, { x: 780, y: 900, pose: "stand", face: -1 }],
    ],
    b: [
      [0, { x: -150, y: 870, pose: "stand" }],
      [2.0, { x: 1000, y: 870, pose: "stand", face: -1 }],
    ],
    c: [
      [0, { x: -150, y: 890, pose: "stand" }],
      [2.4, { x: 1220, y: 890, pose: "stand", face: -1 }],
    ],
  },
  stage: {
    gm: [[0.4, { x: 560, y: 880, pose: "phoneUp" }]],
    a: [[0.6, { x: 780, y: 900, pose: "phoneUp", face: -1 }]],
    b: [[0.8, { x: 1000, y: 870, pose: "phoneUp", face: -1 }]],
    c: [[1.0, { x: 1220, y: 890, pose: "phoneUp", face: -1 }]],
  },
  title: {
    gm: [[0.3, { x: 560, y: 880, pose: "cheer" }]],
    a: [[0.4, { x: 780, y: 900, pose: "cheer" }]],
    b: [[0.5, { x: 1000, y: 870, pose: "cheer" }]],
    c: [[0.6, { x: 1220, y: 890, pose: "cheer" }]],
  },
  invite: {
    gm: [[0, { x: 560, y: 880, pose: "phone" }]],
    a: [[0.8, { x: 780, y: 900, pose: "phone", face: -1 }]],
    b: [[1.2, { x: 1000, y: 870, pose: "phone", face: -1 }]],
    c: [[1.6, { x: 1220, y: 890, pose: "phone", face: -1 }]],
  },
  topic: {
    a: [
      [0, { x: 780, y: 900, pose: "stand" }],
      [1.0, { x: 300, y: 900, pose: "cover", face: -1 }],
    ],
    b: [
      [0, { x: 1000, y: 870, pose: "stand" }],
      [1.2, { x: 470, y: 870, pose: "cover", face: -1 }],
    ],
    c: [
      [0, { x: 1220, y: 890, pose: "stand" }],
      [1.4, { x: 640, y: 890, pose: "cover", face: -1 }],
    ],
    gm: [
      [0, { x: 560, y: 880, pose: "stand" }],
      [1.8, { x: 1130, y: 820, pose: "shoot", face: 1 }],
    ],
  },
  goal: {
    gm: [
      [0, { x: 1130, y: 820, pose: "stand" }],
      [0.9, { x: 1000, y: 880, pose: "stand", face: -1 }],
    ],
    a: [[0.2, { x: 300, y: 900, pose: "think", face: 1 }]],
    b: [[0.3, { x: 470, y: 870, pose: "think", face: 1 }]],
    c: [[0.4, { x: 640, y: 890, pose: "think", face: 1 }]],
  },
  hidden: {
    a: [[0.4, { x: 300, y: 900, pose: "shrug", face: 1 }]],
    b: [[0.5, { x: 470, y: 870, pose: "shrug", face: 1 }]],
    c: [[0.6, { x: 640, y: 890, pose: "shrug", face: 1 }]],
  },
  ai: {
    a: [[0.3, { x: 300, y: 900, pose: "phone", face: 1 }]],
    b: [[0.4, { x: 470, y: 870, pose: "phone", face: 1 }]],
    c: [[0.5, { x: 640, y: 890, pose: "phone", face: 1 }]],
  },
  hints: {
    a: [[0, { x: 300, y: 900, pose: "phone", face: 1 }]],
  },
  search: {
    gm: [[0.2, { x: 160, y: 900, pose: "phone", face: 1 }]],
    a: [
      [0, { x: 300, y: 900, pose: "phone" }],
      [1.0, { x: 900, y: 930, pose: "look", face: 1 }],
      [3.4, { x: 1060, y: 900, pose: "look", face: -1 }],
    ],
    b: [
      [0, { x: 470, y: 870, pose: "phone" }],
      [1.2, { x: 420, y: 760, pose: "look", face: -1 }],
      [3.6, { x: 760, y: 760, pose: "look", face: 1 }],
    ],
    c: [
      [0, { x: 640, y: 890, pose: "phone" }],
      [1.4, { x: 620, y: 960, pose: "look", face: -1 }],
      [3.8, { x: 1340, y: 960, pose: "look", face: 1 }],
    ],
  },
  shoot: {
    b: [
      [0, { x: 760, y: 760, pose: "look" }],
      [1.0, { x: 1140, y: 800, pose: "shoot", face: 1 }],
    ],
  },
  pick: {
    gm: [
      [0, { x: 160, y: 900, pose: "phone" }],
      [0.8, { x: 420, y: 900, pose: "phone", face: 1 }],
    ],
    a: [
      [0, { x: 1060, y: 900, pose: "stand", face: -1 }],
      [0.9, { x: 700, y: 900, pose: "stand", face: -1 }],
    ],
    b: [
      [0, { x: 1140, y: 800, pose: "stand" }],
      [0.9, { x: 960, y: 860, pose: "stand", face: -1 }],
    ],
    c: [
      [0, { x: 1340, y: 960, pose: "stand", face: -1 }],
      [0.9, { x: 1220, y: 920, pose: "stand", face: -1 }],
    ],
  },
  score: {
    a: [[0.9, { x: 700, y: 900, pose: "cheer", face: -1 }]],
    b: [[0.3, { x: 960, y: 860, pose: "cheer", face: -1 }]],
    c: [[1.4, { x: 1220, y: 920, pose: "cheer", face: -1 }]],
  },
  win: {
    b: [[0.6, { x: 960, y: 860, pose: "cheer", face: -1 }]],
    a: [[0.2, { x: 700, y: 900, pose: "stand", face: 1 }]],
    c: [[0.2, { x: 1220, y: 920, pose: "stand", face: -1 }]],
    gm: [[0.2, { x: 420, y: 900, pose: "stand", face: 1 }]],
  },
};

const CAST: Omit<Actor, "keys">[] = [
  // 名前とスマホの画面（ScreenGallery の set=room）の名前をそろえる
  { id: "gm", name: PV_NAMES.gm, color: C.accent, hair: "#3b2a20", gm: true },
  { id: "a", name: PV_NAMES.a, color: C.timer, hair: "#1a1a1a" },
  { id: "b", name: PV_NAMES.b, color: "#2bb673", hair: "#6b3f22" },
  { id: "c", name: PV_NAMES.c, color: "#f06292", hair: "#2a2a2a" },
];

function buildActors(sp: Spans): Actor[] {
  return CAST.map((who) => {
    const keys: Key[] = [];
    for (const b of PV_BEATS) {
      for (const [sec, w] of BLOCKING[b.id]?.[who.id] ?? []) {
        keys.push({
          at: sp(b.id).from + Math.round(sec * FPS),
          x: w.x,
          y: w.y,
          pose: w.pose,
          face: w.face ?? 1,
        });
      }
    }
    return { ...who, keys };
  });
}

/* ---------- 本体 ---------- */

export const Pv = ({ voice }: PvProps) => {
  useFonts(
    "ja",
    PV_BEATS.map((b) => b.line).join("") +
      Object.values(PV_TEXT).join("") +
      PV_HINTS.join("") +
      URL_TEXT +
      "0123456789+:",
  );
  const frame = useCurrentFrame();
  const sp = spans(voice);
  const actors = buildActors(sp);
  const font = FONTS.ja;
  const rootStyle: CSSProperties & Record<`--${string}`, string | number> = {
    background: C.bg,
    color: C.ink,
    fontFamily: `'${font.body}', sans-serif`,
    "--display": `'${font.display}', sans-serif`,
    "--display-weight": font.displayWeight,
  };
  // 部屋に少しずつ寄る（場面ごとにゆっくり動かす）
  const zoom = interpolate(frame, [0, sp("stage").from + sp("stage").frames], [1.08, 1], {
    extrapolateRight: "clamp",
  });
  // 人は奥（y が小さい）から描く
  const order = actors.toSorted(
    (p, q) => actorState(p.keys, frame).y - actorState(q.keys, frame).y,
  );
  return (
    <AbsoluteFill style={rootStyle}>
      <AbsoluteFill style={{ transform: `scale(${zoom})`, transformOrigin: "40% 60%" }}>
        <Room style={{ width: "100%", height: "100%" }} />
        <svg viewBox={`0 0 ${ROOM.w} ${ROOM.h}`} style={{ position: "absolute", inset: 0 }}>
          {order.map((a) => (
            <Person key={a.id} actor={a} frame={frame} />
          ))}
        </svg>
      </AbsoluteFill>
      {PV_BEATS.map((b) => (
        <Sequence key={b.id} from={sp(b.id).from} durationInFrames={sp(b.id).frames} name={b.id}>
          <Beat id={b.id} frames={sp(b.id).frames} />
          {b.id === "end" ? null : (
            <AbsoluteFill
              style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: 36 }}
            >
              <BottomCaption text={b.line} />
            </AbsoluteFill>
          )}
          {voice?.[b.id] ? (
            <Sequence from={VOICE_DELAY}>
              <Html5Audio src={staticFile(`voice/ja-pv/${b.id}.mp3`)} />
            </Sequence>
          ) : null}
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};

const BottomCaption = ({ text }: { text: string }) => (
  <div style={{ maxWidth: 1500 }}>
    <Caption text={text} locale="ja" delay={2} />
  </div>
);

/** 場面ごとに部屋の上へ重ねるもの。 */
const Beat = ({ id, frames }: { id: PvBeatId; frames: number }) => {
  switch (id) {
    case "gather":
      return null;
    case "stage":
      return <StageGlow />;
    case "title":
      return <TitleCard />;
    case "invite":
      return (
        <>
          <PhonePanel scene="lobby" frames={frames} />
          <Bubbles at={[0.8, 1.2, 1.6]} xs={[780, 1000, 1220]} ys={[540, 510, 530]} />
        </>
      );
    case "topic":
      return (
        <>
          <Flash at={Math.round(2.1 * FPS)} />
          <ShotPhoto at={2.3} x={1140} y={60} label={PV_TEXT.topic} />
          <Blindfold />
        </>
      );
    case "goal":
      return <GoalCompare />;
    case "hidden":
      return <HiddenPhoto />;
    case "ai":
      return (
        <>
          <PhonePanel scene="hints" frames={frames} />
          <AiChip />
        </>
      );
    case "hints":
      return <HintStack frames={frames} />;
    case "search":
      return (
        <>
          <PhonePanel scene="hunt" frames={frames} />
          <Timer />
        </>
      );
    case "shoot":
      return (
        <>
          <PhonePanel scene="shoot" frames={frames} />
          <Flash at={Math.round(1.3 * FPS)} />
          <ShotPhoto at={1.5} x={820} y={60} label={null} />
        </>
      );
    case "pick":
      return (
        <>
          <PhonePanel scene="pick" frames={frames} />
          <PickRow />
        </>
      );
    case "score":
      return (
        <>
          <PhonePanel scene="reveal" frames={frames} />
          <ScorePops />
        </>
      );
    case "win":
      return (
        <>
          <PhonePanel scene="final" frames={frames} />
          <Confetti />
        </>
      );
    case "end":
      return <EndCard />;
  }
};

/* ---------- 重ねる部品 ---------- */

const usePop = (delaySec: number, damping = 13) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - Math.round(delaySec * fps), fps, config: { damping } });
};

const StageGlow = () => {
  const s = usePop(0.2, 20);
  return (
    <AbsoluteFill
      style={{
        boxShadow: `inset 0 0 0 ${18 * s}px ${C.accent}, inset 0 0 220px rgba(255,148,71,${0.35 * s})`,
      }}
    />
  );
};

const TitleCard = () => {
  const s = usePop(0.2, 12);
  return (
    <AbsoluteFill style={{ alignItems: "center", paddingTop: 90 }}>
      <div
        style={{
          ...card,
          display: "flex",
          alignItems: "center",
          gap: 28,
          padding: "26px 56px",
          transform: `scale(${s}) rotate(${(1 - s) * -8}deg)`,
        }}
      >
        <Img src={staticFile("camera.webp")} style={{ width: 140 }} />
        <div>
          <div style={{ ...display, fontSize: 120, lineHeight: 1 }}>{PV_TEXT.title}</div>
          <div style={{ fontSize: 36, fontWeight: 800, color: C.sub, marginTop: 12 }}>
            {PV_TEXT.tagline}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

type PanelScene = "lobby" | "hints" | "hunt" | "shoot" | "pick" | "reveal" | "final";
/** 右にスマホの本物の画面を出す。 */
const PhonePanel = ({ scene, frames }: { scene: PanelScene; frames: number }) => {
  const s = usePop(0, 16);
  const found: Scene | undefined = SCENES.find((x) => x.id === scene);
  if (!found) return null;
  const h = 800;
  return (
    <div
      style={{
        position: "absolute",
        left: 1500,
        top: 70,
        transform: `translateX(${(1 - s) * 500}px) rotate(${2 + (1 - s) * 6}deg)`,
      }}
    >
      <Phone height={h}>
        <PhoneContent scene={found} locale="ja" frames={frames} clipDir="ja-room" />
      </Phone>
    </div>
  );
};

/** スマホを受け取った人の頭の上に出る、参加の印。 */
const Bubbles = ({ at, xs, ys }: { at: number[]; xs: number[]; ys: number[] }) => (
  <>
    {at.map((sec, i) => (
      <Check key={sec} sec={sec + 0.3} x={xs[i]} y={ys[i]} />
    ))}
  </>
);

const Check = ({ sec, x, y }: { sec: number; x: number; y: number }) => {
  const s = usePop(sec, 10);
  return (
    <div
      style={{
        position: "absolute",
        left: x - 40,
        top: y - 40,
        width: 80,
        height: 80,
        borderRadius: 999,
        background: "#2bb673",
        border: `5px solid ${C.ink}`,
        color: "#fff",
        display: "grid",
        placeItems: "center",
        fontSize: 50,
        fontWeight: 800,
        transform: `scale(${s})`,
      }}
    >
      ✓
    </div>
  );
};

/** 撮った写真（部屋のお題の場所を切り出したもの）が飛び出す。 */
const ShotPhoto = ({
  at,
  x,
  y,
  label,
}: {
  at: number;
  x: number;
  y: number;
  label: string | null;
}) => {
  const s = usePop(at, 12);
  if (s <= 0.001) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: `translateY(${(1 - s) * 120}px) rotate(${-6 * s}deg) scale(${0.4 + 0.6 * s})`,
        opacity: Math.min(1, s * 1.5),
      }}
    >
      <Polaroid label={label} />
    </div>
  );
};

const SPOT_VIEW: View = [...PV_PHOTOS.topic];

/** 写真 1 枚ぶんの絵（pv-photo）。 */
export const PvPhoto = ({ name }: { name: PvPhotoName }) => (
  <Room view={[...PV_PHOTOS[name]]} style={{ width: "100%", height: "100%" }} />
);

const Polaroid = ({
  label,
  view = SPOT_VIEW,
  width = 340,
  children,
}: {
  label: string | null;
  view?: [number, number, number, number];
  width?: number;
  children?: ReactNode;
}) => (
  <div
    style={{
      width,
      background: "#fff",
      padding: 14,
      paddingBottom: label ? 10 : 14,
      border: `4px solid ${C.ink}`,
      boxShadow: `8px 8px 0 ${C.ink}`,
      borderRadius: 12,
      position: "relative",
    }}
  >
    <div
      style={{ position: "relative", borderRadius: 6, overflow: "hidden", aspectRatio: "4 / 3" }}
    >
      <Room view={view} style={{ width: "100%", height: "100%", display: "block" }} />
      {children}
    </div>
    {label ? (
      <div style={{ ...display, fontSize: 34, textAlign: "center", marginTop: 6 }}>{label}</div>
    ) : null}
  </div>
);

/** プレイヤーが目を隠しているあいだ、見ていないことを示す帯。 */
const Blindfold = () => {
  const s = usePop(1.0, 18);
  return (
    <div
      style={{
        position: "absolute",
        left: 330,
        top: 250,
        ...card,
        padding: "10px 26px",
        fontSize: 34,
        fontWeight: 800,
        transform: `scale(${s})`,
      }}
    >
      {PV_TEXT.noPeek}
    </div>
  );
};

/** お題と同じ場所を撮れたら成功。 */
const GoalCompare = () => {
  const a = usePop(0.2);
  const b = usePop(1.2);
  const ok = usePop(2.0, 9);
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 560, top: 70, transform: `scale(${a})` }}>
        <Polaroid label={PV_TEXT.topic} width={300} />
      </div>
      <div
        style={{ position: "absolute", left: 1000, top: 60, ...display, fontSize: 120, opacity: b }}
      >
        =
      </div>
      <div
        style={{ position: "absolute", left: 1120, top: 70, transform: `scale(${b}) rotate(4deg)` }}
      >
        <Polaroid label={null} width={300} view={[...PV_PHOTOS.p1]} />
      </div>
      <div
        style={{
          position: "absolute",
          left: 1330,
          top: 40,
          ...display,
          fontSize: 64,
          color: "#fff",
          background: "#2bb673",
          border: `5px solid ${C.ink}`,
          borderRadius: 20,
          padding: "6px 22px",
          transform: `scale(${ok}) rotate(8deg)`,
        }}
      >
        {PV_TEXT.success}
      </div>
    </AbsoluteFill>
  );
};

/** お題の写真は、プレイヤーには見えない。 */
const HiddenPhoto = () => {
  const s = usePop(0.1);
  const hide = usePop(0.6, 18);
  return (
    <div style={{ position: "absolute", left: 800, top: 70, transform: `scale(${s})` }}>
      <Polaroid label={PV_TEXT.topic} width={360}>
        <AbsoluteFill
          style={{
            background: `rgba(40,40,60,${0.92 * hide})`,
            backdropFilter: `blur(${12 * hide}px)`,
            alignItems: "center",
            justifyContent: "center",
            color: "#fff",
            fontSize: 90,
          }}
        >
          <span style={{ opacity: hide }}>🔒</span>
        </AbsoluteFill>
      </Polaroid>
      <div
        style={{
          ...display,
          position: "absolute",
          right: -60,
          top: -30,
          fontSize: 44,
          color: "#fff",
          background: "#e5484d",
          border: `5px solid ${C.ink}`,
          borderRadius: 18,
          padding: "4px 18px",
          transform: `scale(${hide}) rotate(10deg)`,
        }}
      >
        {PV_TEXT.hidden}
      </div>
    </div>
  );
};

/** 隠れた写真から AI がヒントを作る。 */
const AiChip = () => {
  const s = usePop(0.1);
  const arrow = usePop(0.8, 18);
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 560, top: 80, transform: `scale(${s})` }}>
        <Polaroid label={PV_TEXT.topic} width={280}>
          <AbsoluteFill
            style={{
              background: "rgba(40,40,60,0.92)",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 70,
            }}
          >
            🔒
          </AbsoluteFill>
        </Polaroid>
      </div>
      <div
        style={{
          position: "absolute",
          left: 900,
          top: 170,
          ...display,
          fontSize: 60,
          background: C.gold,
          border: `5px solid ${C.ink}`,
          borderRadius: 999,
          width: 140,
          height: 140,
          display: "grid",
          placeItems: "center",
          transform: `scale(${arrow})`,
          boxShadow: `6px 6px 0 ${C.ink}`,
        }}
      >
        {PV_TEXT.ai}
      </div>
      <div
        style={{
          position: "absolute",
          left: 1070,
          top: 190,
          ...card,
          padding: "16px 26px",
          fontSize: 36,
          fontWeight: 800,
          transform: `translateX(${(1 - arrow) * -80}px)`,
          opacity: arrow,
        }}
      >
        💡 {PV_HINTS[0]}
      </div>
    </AbsoluteFill>
  );
};

/** ヒントが 1 つずつ届き、だんだん具体的になる。 */
const HintStack = ({ frames }: { frames: number }) => {
  const frame = useCurrentFrame();
  const step = (frames - 20) / PV_HINTS.length;
  return (
    <div
      style={{
        position: "absolute",
        left: 1040,
        top: 60,
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      {PV_HINTS.map((h, i) => {
        const s = spring({
          frame: frame - Math.round(i * step),
          fps: FPS,
          config: { damping: 14 },
        });
        return (
          <div
            key={h}
            style={{
              ...card,
              display: "flex",
              alignItems: "center",
              gap: 18,
              padding: "12px 24px",
              fontSize: 34,
              fontWeight: 800,
              opacity: s,
              transform: `translateX(${(1 - s) * 120}px)`,
              background: i === PV_HINTS.length - 1 ? C.gold : "#fff",
            }}
          >
            <span style={{ ...display, fontSize: 26, color: C.timer, minWidth: 70 }}>
              {`${Math.floor(((i + 1) * 30) / 60)}:${String(((i + 1) * 30) % 60).padStart(2, "0")}`}
            </span>
            {h}
          </div>
        );
      })}
    </div>
  );
};

/** 制限時間の札（時間はスマホの画面が刻む）。 */
const Timer = () => {
  const s = usePop(0, 14);
  return (
    <div
      style={{
        position: "absolute",
        left: 640,
        top: 70,
        ...display,
        fontSize: 80,
        color: C.timer,
        background: "#fff",
        border: `6px solid ${C.ink}`,
        boxShadow: `8px 8px 0 ${C.ink}`,
        borderRadius: 30,
        padding: "10px 40px",
        transform: `scale(${s})`,
      }}
    >
      {PV_TEXT.timer}
    </div>
  );
};

/** ゲームマスターが、届いた写真をお題に近い順に選ぶ。 */
const PickRow = () => {
  const photos: { view: [number, number, number, number]; rank: number }[] = [
    { view: [...PV_PHOTOS.p0], rank: 2 },
    { view: [...PV_PHOTOS.p1], rank: 1 },
    { view: [...PV_PHOTOS.p2], rank: 3 },
  ];
  return (
    <AbsoluteFill>
      {photos.map((p, i) => (
        <PickPhoto key={i} i={i} view={p.view} rank={p.rank} />
      ))}
    </AbsoluteFill>
  );
};

const PickPhoto = ({
  i,
  view,
  rank,
}: {
  i: number;
  view: [number, number, number, number];
  rank: number;
}) => {
  const s = usePop(0.2 + i * 0.25);
  const r = usePop(1.6 + (rank || 3) * 0.4, 9);
  return (
    <div
      style={{
        position: "absolute",
        left: 300 + i * 330,
        top: 70,
        transform: `scale(${s}) rotate(${(i - 1) * 4}deg)`,
      }}
    >
      <Polaroid label={null} view={view} width={280} />
      {rank > 0 ? (
        <div
          style={{
            ...display,
            position: "absolute",
            left: -24,
            top: -24,
            width: 86,
            height: 86,
            borderRadius: 999,
            background: rank === 1 ? C.gold : "#dfe6ee",
            border: `5px solid ${C.ink}`,
            display: "grid",
            placeItems: "center",
            fontSize: 50,
            transform: `scale(${r})`,
          }}
        >
          {rank}
        </div>
      ) : null}
    </div>
  );
};

/** 点数が頭の上に出る。 */
const ScorePops = () => (
  <>
    <ScorePop sec={0.3} x={960} y={380} text="+950" big />
    <ScorePop sec={0.9} x={700} y={420} text="+630" />
    <ScorePop sec={1.4} x={1220} y={440} text="+320" />
  </>
);

const ScorePop = ({
  sec,
  x,
  y,
  text,
  big,
}: {
  sec: number;
  x: number;
  y: number;
  text: string;
  big?: boolean;
}) => {
  const s = usePop(sec, 10);
  return (
    <div
      style={{
        ...display,
        position: "absolute",
        left: x - 120,
        top: y - 60 - s * 40,
        width: 240,
        textAlign: "center",
        fontSize: big ? 76 : 58,
        color: big ? C.accent : C.timer,
        WebkitTextStroke: `3px ${C.ink}`,
        opacity: s,
        transform: `scale(${s})`,
      }}
    >
      {text}
    </div>
  );
};

const Confetti = () => {
  const frame = useCurrentFrame();
  const colors = [C.accent, C.timer, "#2bb673", "#f06292", C.gold];
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      {Array.from({ length: 60 }, (_, i) => {
        const x = (i * 97) % 1480;
        const speed = 6 + (i % 5) * 2;
        const y = -40 + ((frame * speed + i * 53) % 1200);
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: 18,
              height: 30,
              background: colors[i % colors.length],
              border: `3px solid ${C.ink}`,
              transform: `rotate(${frame * (4 + (i % 3)) + i * 30}deg)`,
            }}
          />
        );
      })}
      <div
        style={{
          position: "absolute",
          left: 880,
          top: 150,
          fontSize: 200,
          transform: `scale(${spring({ frame: frame - 10, fps: FPS, config: { damping: 10 } })})`,
        }}
      >
        🏆
      </div>
    </AbsoluteFill>
  );
};

const EndCard = () => {
  const frame = useCurrentFrame();
  const dim = interpolate(frame, [0, 14], [0, 1], { extrapolateRight: "clamp" });
  const pop = usePop(0.15, 12);
  const btn = usePop(0.8, 10);
  const pulse = 1 + 0.03 * Math.sin(Math.max(0, frame - 40) / 5);
  return (
    <AbsoluteFill
      style={{
        background: `rgba(232,244,253,${0.92 * dim})`,
        alignItems: "center",
        justifyContent: "center",
        gap: 36,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 28, transform: `scale(${pop})` }}>
        <Img src={staticFile("camera.webp")} style={{ width: 170 }} />
        <div style={{ ...display, fontSize: 140, lineHeight: 1 }}>{PV_TEXT.title}</div>
      </div>
      <div style={{ fontSize: 46, fontWeight: 800, opacity: pop }}>{PV_TEXT.tagline}</div>
      <div
        style={{
          ...display,
          fontSize: 60,
          background: C.accent,
          border: `4px solid ${C.ink}`,
          boxShadow: `8px 8px 0 ${C.ink}`,
          borderRadius: 24,
          padding: "22px 72px",
          transform: `scale(${btn * pulse})`,
        }}
      >
        {PV_TEXT.cta}
      </div>
      <div style={{ fontSize: 46, fontWeight: 800, color: C.timer, opacity: btn }}>{URL_TEXT}</div>
      <div style={{ fontSize: 34, color: C.sub, fontWeight: 700, opacity: btn }}>
        {PV_TEXT.note}
      </div>
    </AbsoluteFill>
  );
};

/* ---------- サムネイル（pv-thumb） ---------- */

const THUMB_CAST: Actor[] = CAST.map((who) => {
  const at: Record<string, Where> = {
    gm: { x: 1480, y: 960, pose: "phone", face: -1 },
    a: { x: 820, y: 940, pose: "look", face: 1 },
    b: { x: 1120, y: 820, pose: "shoot", face: 1 },
    c: { x: 520, y: 960, pose: "think", face: 1 },
  };
  const w = at[who.id] ?? { x: 0, y: 0, pose: "stand" };
  return { ...who, keys: [{ at: 0, x: w.x, y: w.y, pose: w.pose, face: w.face ?? 1 }] };
});

/** 動画のサムネイル。部屋で写真の場所を探すみんなと、大きな見出し。 */
export const PvThumb = () => {
  useFonts("ja", PV_TEXT.title + PV_TEXT.thumb + PV_TEXT.topic + PV_TEXT.tagline);
  const font = FONTS.ja;
  const rootStyle: CSSProperties & Record<`--${string}`, string | number> = {
    background: C.bg,
    color: C.ink,
    fontFamily: `'${font.body}', sans-serif`,
    "--display": `'${font.display}', sans-serif`,
    "--display-weight": font.displayWeight,
  };
  const order = THUMB_CAST.toSorted((p, q) => (p.keys[0]?.y ?? 0) - (q.keys[0]?.y ?? 0));
  return (
    <AbsoluteFill style={rootStyle}>
      <AbsoluteFill style={{ transform: "scale(1.1)", transformOrigin: "60% 70%" }}>
        <Room style={{ width: "100%", height: "100%" }} />
        <svg viewBox={`0 0 ${ROOM.w} ${ROOM.h}`} style={{ position: "absolute", inset: 0 }}>
          {order.map((a) => (
            <Person key={a.id} actor={a} frame={20} />
          ))}
        </svg>
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(255,243,220,0.85) 0%, rgba(255,243,220,0.6) 38%, rgba(255,243,220,0) 55%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 70,
          top: 70,
          display: "flex",
          alignItems: "center",
          gap: 22,
        }}
      >
        <Img src={staticFile("camera.webp")} style={{ width: 120 }} />
        <div style={{ ...display, fontSize: 96, lineHeight: 1 }}>{PV_TEXT.title}</div>
      </div>
      <div
        style={{
          position: "absolute",
          left: 70,
          top: 230,
          ...display,
          fontSize: 132,
          lineHeight: 1.18,
          color: C.ink,
          WebkitTextStroke: `16px #fff`,
          paintOrder: "stroke fill",
          filter: `drop-shadow(8px 8px 0 ${C.accent})`,
          whiteSpace: "pre-line",
        }}
      >
        {PV_TEXT.thumb}
      </div>
      <div style={{ position: "absolute", left: 1500, top: 40, transform: "rotate(5deg)" }}>
        <Polaroid label={PV_TEXT.topic} width={360} />
      </div>
    </AbsoluteFill>
  );
};
