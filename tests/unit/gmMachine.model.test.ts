// GM の状態機械（本物の gmReduce）の総当たりのモデル検査。
//
// 小さな部屋（GM と 2 人、途中から 1 人、2 ラウンド）で、GM が受け取りうるアクションをすべての状態で
// すべて試し、たどり着ける状態を幅優先で全部たどる。時刻は 30 秒刻みの「待つ」でだけ進め、状態の同一視では
// 時刻を「いま」からの差に直す（gmReduce は時刻の差にしか依らないので、これで状態の数が有限になる）。
//
// 確かめること：
// - 安全性：どの状態でも不変条件（ラウンドの範囲、選択は有効な提出の中から 3 つまで、得点は 0 以上の整数 …）が成り立つ
// - 表示の一致：どの遷移でも、遷移前のスナップショットから作った画面に、遷移で流したイベントを当てた結果が、
//   遷移後のスナップショットから作った画面と（イベントで伝える範囲で）一致する
// - 行き止まりが無い：解散していないどの状態からも、最終結果（final）にたどり着ける
// - 網羅：全フェーズ、全イベントの種類、各フェーズで効くはずのアクションをすべて踏んだ
import { describe, expect, it } from "vite-plus/test";
import {
  gmReduce,
  initialGmState,
  type GmAction,
  type GmState,
  type Phase,
} from "../../src/client/game/gmMachine";
import { applyEvent } from "../../src/client/game/playerView";
import type { TransferCert } from "../../src/shared/cert";
import { at, EVENT_TYPES, PHASES, project, snapView, violation } from "./gameModel";

const ROOM = "ROOM01";
const LIMIT_SEC = 60; // 30 秒刻みで 0, 30, 60 秒のヒントが出てから時間切れ（残りのヒントは出ないまま終わる場合も踏む）
const STEP_MS = 30_000;
const ABILITIES = [
  "join",
  "rename",
  "leave",
  "away",
  "back",
  "shutter",
  "submit",
  "resubmit",
  "valid",
  "invalid",
  "pick",
  /** 撮ってからしばらく（30 秒刻みで）待ってから提出する。無ければ撮ったその場で提出する。 */
  "submitLate",
] as const;
type Ability = (typeof ABILITIES)[number];
const isAbility = (x: string | undefined): x is Ability => ABILITIES.some((a) => a === x);

interface Config {
  name: string;
  /** 最初のロビーに居る人と、その人が取りうる操作（全員に全部を許すと状態が爆発するので、人ごとに絞る）。 */
  players: Record<string, Ability[]>;
  /** 途中から入れる人と、その人が取りうる操作。 */
  late: Record<string, Ability[]>;
  rounds: number;
  /**
   * 時刻の進め方。steps：30 秒ずつ（ヒントの出る間隔、提出待ちの 30 秒を細かく踏む）。
   * jump：時間切れと提出待ちを過ぎた時刻へ一気に（時刻の組み合わせを増やさない）。
   */
  clock: "steps" | "jump";
  /** 状態数の上限（超えたら抽象化を見直す）。 */
  maxStates: number;
}
interface Node {
  state: GmState;
  now: number;
}

const transfer: TransferCert = {
  body: { room: ROOM, from: "gm", to: "a", iat: 0, exp: 0 },
  sig: "x",
};
const keyOf = (s: GmState, pid: string, n: number) =>
  `rooms/${ROOM}/${s.gameId}/${s.round}/${pid}-${n}`;

/** その状態で GM が受け取りうるアクション（と、時刻を進める「待つ」）を全部。 */
function actions(
  n: Node,
  can: Record<string, Ability[]>,
  clock: Config["clock"],
): { label: string; action: GmAction | null; dt?: number }[] {
  const { state: s, now } = n;
  const out: { label: string; action: GmAction | null; dt?: number }[] = [];
  const add = (label: string, action: GmAction) => {
    const [kind, pid] = label.split(" ");
    if (pid === undefined || (isAbility(kind) && (can[pid] ?? []).includes(kind)))
      out.push({ label, action });
  };
  for (const pid of Object.keys(can)) {
    // 途中から来る人は、最初のロビーには居ない（いつでも入れる）
    add(`join ${pid}`, { type: "playerJoined", pid, name: pid, at: now });
    add(`rename ${pid}`, { type: "playerJoined", pid, name: `${pid}2`, at: now });
    add(`leave ${pid}`, { type: "playerLeft", pid });
    add(`away ${pid}`, { type: "presence", pid, active: false });
    add(`back ${pid}`, { type: "presence", pid, active: true });
    add(`shutter ${pid}`, { type: "shutter", round: s.round, pid, hash: "h", at: now });
    const sh = s.shutters[pid];
    const re = s.retakes?.[pid];
    // submitLate が無い人は、撮ったその場でだけ提出する（提出の時刻の組み合わせで状態が増えすぎないように）
    const onTime =
      (can[pid] ?? []).includes("submitLate") ||
      !((sh && !s.submissions[pid] && sh.at !== now) || (re && re.at !== now));
    if (onTime) {
      add(`submit ${pid}`, { type: "submit", round: s.round, pid, key: keyOf(s, pid, 1), at: now });
      add(`resubmit ${pid}`, {
        type: "submit",
        round: s.round,
        pid,
        key: keyOf(s, pid, 2),
        at: now,
      });
    }
    add(`valid ${pid}`, { type: "photoChecked", pid, valid: true });
    add(`invalid ${pid}`, { type: "photoChecked", pid, valid: false });
    add(`pick ${pid}`, { type: "togglePick", pid });
  }
  add("start", { type: "start", gameId: "g" });
  add("gmRenamed", { type: "gmRenamed" });
  add("gmPhoto", { type: "gmPhotoUploaded", key: "gm" });
  add("hintsReady", { type: "hintsReady", hints: ["1", "2", "3", "4", "5"], at: now });
  add("hintsShort", { type: "hintsReady", hints: ["1"], at: now });
  add("hintsFailed", { type: "hintsFailed" });
  add("retryHints", { type: "retryHints" });
  add("beginHunt", { type: "beginHunt", at: now });
  add("tick", { type: "tick", now });
  add("resultsReady", {
    type: "resultsReady",
    gmPhotoUrl: "gm",
    photos: Object.keys(s.submissions).map((pid) => ({ pid, url: pid })),
  });
  add("confirmPicks", { type: "confirmPicks" });
  add("nextRound", { type: "nextRound" });
  add("backToLobby", { type: "backToLobby" });
  add("transferred", { type: "transferred", transfer });
  add("dissolve", { type: "dissolve" });
  // 時刻は、プレイヤーのターンの間だけ（それ以外では時刻の差が効かない）30 秒進める。
  // ターンの始まりから時間切れ＋提出待ちを過ぎた後は進めない（同じ状態が続くだけなので）。
  const end = (s.turnStartedAt ?? 0) + LIMIT_SEC * 1000 + STEP_MS + 1;
  if (s.phase === "playerTurn" && s.turnStartedAt !== null && now < end)
    out.push({ label: "wait", action: null, dt: clock === "steps" ? STEP_MS : end - now });
  return out;
}

/**
 * 状態の鍵。時刻は「いま」からの差に直し、オブジェクトのキーは並べ替える（入った順の違いだけの状態を同じに数える）。
 * 解散した状態はもう何も変わらないので、1 つにまとめる。
 */
function keyOfNode({ state, now }: Node): string {
  if (state.dissolved) return "dissolved";
  return JSON.stringify(state, (k: string, v: unknown): unknown => {
    if ((k === "at" || k === "turnStartedAt") && typeof v === "number") return v - now;
    if (k === "seq") return 0;
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)));
    return v;
  });
}

interface Graph {
  nodes: Node[];
  transitions: number;
  phases: Set<string>;
  events: Set<string>;
  effective: Map<string, Set<string>>;
}

/** 幅優先でたどり着ける状態を全部たどり、各状態と各遷移で検査する。破れていたら例外を投げる。 */
function explore(cfg: Config): Graph {
  const can = { ...cfg.players, ...cfg.late };
  let s0 = initialGmState({
    room: ROOM,
    gmPid: "gm",
    locale: "ja",
    rounds: cfg.rounds,
    limitSec: LIMIT_SEC,
  });
  for (const pid of Object.keys(cfg.players))
    s0 = gmReduce(s0, { type: "playerJoined", pid, name: pid, at: 0 }).state;

  const index = new Map<string, number>();
  const nodes: Node[] = [];
  const succ: number[][] = [];
  const phases = new Set<string>();
  const events = new Set<string>();
  /** フェーズごとに、状態を変えたかイベントを流したアクション。 */
  const effective = new Map<string, Set<string>>();
  let transitions = 0;
  const visit = (n: Node): number => {
    const k = keyOfNode(n);
    let i = index.get(k);
    if (i === undefined) {
      i = nodes.length;
      index.set(k, i);
      nodes.push(n);
      succ.push([]);
    }
    return i;
  };
  const fail = (msg: string, path: number): never => {
    throw new Error(`[${cfg.name}] ${msg}\n状態：${JSON.stringify(at(nodes, path).state)}`);
  };
  visit({ state: s0, now: 0 });
  for (let i = 0; i < nodes.length; i++) {
    const n = at(nodes, i);
    const { state: s, now } = n;
    const where = `状態 #${i}（${s.phase} r${s.round}）`;
    const bad = violation(s);
    if (bad) fail(`${where}：${bad}`, i);
    phases.add(s.phase);
    if (nodes.length > cfg.maxStates) {
      const hist = new Map<string, number>();
      for (const m of nodes) {
        const k = `${m.state.phase} r${m.state.round}`;
        hist.set(k, (hist.get(k) ?? 0) + 1);
      }
      throw new Error(
        `[${cfg.name}] 状態が ${cfg.maxStates} を超えた：${JSON.stringify([...hist])}\n${keyOfNode(at(nodes, nodes.length - 1))}\n${keyOfNode(at(nodes, nodes.length - 2))}`,
      );
    }
    for (const { label, action, dt } of actions(n, can, cfg.clock)) {
      if (!action) {
        at(succ, i).push(visit({ state: s, now: now + dt! }));
        transitions++;
        continue;
      }
      const step = gmReduce(s, action);
      if (s.dissolved) {
        if (step.state !== s || step.emit.length > 0)
          fail(`${where}：解散の後に ${label} で変わった`, i);
        continue;
      }
      if (step.state === s && step.emit.length === 0) continue;
      transitions++;
      const [kind = label] = label.split(" ");
      if (!effective.has(s.phase)) effective.set(s.phase, new Set());
      effective.get(s.phase)!.add(kind);
      for (const e of step.emit) events.add(e.type);
      // 表示の一致：前のスナップショットの画面 + 流したイベント ＝ 後のスナップショットの画面
      let v = snapView(s, now, 0);
      step.emit.forEach((e, j) => {
        v = applyEvent(v, { ...e, pid: "gm", seq: j + 1, epoch: 1 }, now);
      });
      // 解散はスナップショットに印が無いので、前の画面のまま「解散」になることを確かめる
      const want = step.state.dissolved
        ? JSON.stringify(project({ ...snapView(s, now, 0), phase: "dissolved" }))
        : JSON.stringify(project(snapView(step.state, now, 0)));
      const got = JSON.stringify(project(v));
      if (got !== want)
        fail(
          `${where} で ${label}：イベントで作った画面がスナップショットと違う\n イベント：${got}\n 期待　　：${want}`,
          i,
        );
      at(succ, i).push(visit({ state: step.state, now }));
    }
  }

  // 行き止まりが無い：final から逆にたどって、解散していない全状態に届く
  const pred: number[][] = nodes.map(() => []);
  succ.forEach((ts, i) => ts.forEach((t) => at(pred, t).push(i)));
  const canFinish = new Uint8Array(nodes.length);
  const queue = nodes.flatMap((n, i) => (n.state.phase === "final" ? [i] : []));
  for (const i of queue) canFinish[i] = 1;
  while (queue.length) {
    for (const p of at(pred, queue.pop()!)) {
      if (canFinish[p]) continue;
      canFinish[p] = 1;
      queue.push(p);
    }
  }
  const stuck = nodes.findIndex((n, i) => !n.state.dissolved && !canFinish[i]);
  if (stuck >= 0) fail(`状態 #${stuck} から最終結果に行けない`, stuck);
  return { nodes, transitions, phases, events, effective };
}

const MUST: Record<Phase, string[]> = {
  lobby: [
    "join",
    "rename",
    "leave",
    "away",
    "back",
    "start",
    "gmRenamed",
    "transferred",
    "dissolve",
  ],
  gmTurn: ["join", "leave", "away", "back", "gmPhoto", "backToLobby", "dissolve"],
  hinting: ["hintsReady", "hintsShort", "hintsFailed", "backToLobby", "dissolve"],
  hintError: ["retryHints", "backToLobby", "dissolve"],
  hintReady: ["beginHunt", "backToLobby", "dissolve"],
  playerTurn: [
    "join",
    "leave",
    "away",
    "back",
    "shutter",
    "submit",
    "resubmit",
    "tick",
    "backToLobby",
    "dissolve",
  ],
  picking: [
    "leave",
    "valid",
    "invalid",
    "pick",
    "resultsReady",
    "confirmPicks",
    "backToLobby",
    "dissolve",
  ],
  reveal: ["leave", "nextRound", "backToLobby", "dissolve"],
  final: ["leave", "backToLobby", "dissolve"],
};

// 1 つの部屋に全部の操作を許すと状態が数百万になるので、確かめたい組み合わせごとに部屋を分ける。
// GM の操作（開始・ヒント・選択・次へ・ロビーへ・解散・交代）はどの部屋でも全部試す。
const CONFIGS: Config[] = [
  {
    // ラウンドの切り替え（nextRound で次の gm_turn）と、ラウンドをまたぐ得点・連続ボーナス・最終結果
    name: "2 ラウンドの流れ",
    players: {
      a: ["shutter", "submit", "valid", "invalid", "pick"],
      b: ["shutter", "submit", "pick"],
    },
    late: {},
    rounds: 2,
    clock: "jump",
    maxStates: 300_000,
  },
  {
    // 撮り直しと出し直し（回数の上限、30 秒の提出待ち、前と同じ写真の出し直し）
    name: "出し直し",
    players: {
      a: ["shutter", "submit", "resubmit", "submitLate", "pick"],
      b: ["shutter", "submit"],
    },
    late: {},
    rounds: 1,
    clock: "steps",
    maxStates: 300_000,
  },
  {
    // ゲームの途中で抜ける・離席する・戻る（全員提出の判定、選択や結果の取り下げ）
    name: "抜ける・離席",
    players: {
      a: ["leave", "away", "back", "shutter", "submit", "valid", "invalid", "pick"],
      b: ["shutter", "submit", "pick", "leave"],
    },
    late: {},
    rounds: 1,
    clock: "jump",
    maxStates: 300_000,
  },
  {
    // ゲームの途中から入った人（そのラウンドには出せない）と、3 人での全員提出
    name: "途中参加",
    players: { a: ["shutter", "submit", "pick"], b: ["away", "back", "shutter", "submit"] },
    late: { c: ["join", "shutter", "submit", "pick", "leave"] },
    rounds: 1,
    clock: "jump",
    maxStates: 300_000,
  },
  {
    // ロビーでの参加・改名・退出・離席（同じ名前の表示名の付け直し、ロビーへ戻ったときの持ち越し）
    name: "ロビー",
    players: { a: ["rename", "leave", "away", "back"], b: ["rename", "leave"] },
    late: { c: ["join", "rename"] },
    rounds: 1,
    clock: "jump",
    maxStates: 300_000,
  },
];

describe("gmReduce の総当たり（モデル検査）", () => {
  const graphs = new Map<string, Graph>();

  it.each(CONFIGS)(
    "$name：全状態で不変条件・表示の一致・行き止まりの無さが成り立つ",
    (cfg) => {
      const g = explore(cfg);
      graphs.set(cfg.name, g);
      console.info(`[${cfg.name}] ${g.nodes.length} 状態、${g.transitions} 遷移`);
    },
    600_000,
  );

  it("どの部屋かで、全フェーズ・全イベントを踏み、各フェーズで効くはずの操作が全部効いた", () => {
    expect(graphs.size, "先の検査が全部通っていること").toBe(CONFIGS.length);
    const phases = new Set<string>();
    const events = new Set<string>();
    const effective = new Map<string, Set<string>>();
    for (const g of graphs.values()) {
      for (const p of g.phases) phases.add(p);
      for (const e of g.events) events.add(e);
      for (const [p, xs] of g.effective)
        for (const x of xs) (effective.get(p) ?? effective.set(p, new Set()).get(p)!).add(x);
    }
    expect([...phases].toSorted()).toEqual([...PHASES].toSorted());
    expect([...events].toSorted()).toEqual([...EVENT_TYPES].toSorted());
    for (const phase of PHASES) {
      const got = effective.get(phase) ?? new Set();
      expect(
        MUST[phase].filter((a) => !got.has(a)),
        `${phase} で一度も効かなかった操作`,
      ).toEqual([]);
    }
  });
});
