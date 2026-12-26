// GM の状態機械（本物の gmReduce）の状態グラフ。モデル検査（tests/unit/gmMachine.model.test.ts）と、
// それを分けて回す全部入りの検査（tests/model/full.test.ts）で共有する。
//
// 状態は「GM の状態」と「いまの時刻」の組。GM が受け取りうるアクションと「待つ」（時刻を進める）が遷移。
// 状態の同一視では時刻を「いま」からの差に直す（gmReduce は時刻の差にしか依らないので、これで状態の数が有限になる）。
import { createHash } from "node:crypto";
import {
  gmReduce,
  initialGmState,
  isEligible,
  type GmAction,
  type GmState,
  type GmStep,
  type Phase,
} from "../../src/client/game/gmMachine";
import { applyEvent, type PlayerView } from "../../src/client/game/playerView";
import type { TransferCert } from "../../src/shared/cert";
import { project, snapView, violation } from "../unit/gameModel";

const ROOM = "ROOM01";
/** 30 秒刻みで 0, 30, 60 秒のヒントが出てから時間切れ（残りのヒントは出ないまま終わる場合も踏む）。 */
const LIMIT_SEC = 60;
const STEP_MS = 30_000;

export const ABILITIES = [
  "join",
  "rename",
  "leave",
  "away",
  "back",
  "shutter",
  "submit",
  "resubmit",
  /** 提出した後に「撮り直す」を押す・やめる。 */
  "redo",
  "undo",
  "valid",
  "invalid",
  "pick",
  /** 撮ってからしばらく（30 秒刻みで）待ってから提出する。無ければ撮ったその場で提出する。 */
  "submitLate",
] as const;
type Ability = (typeof ABILITIES)[number];
export const isAbility = (x: string | undefined): x is Ability => ABILITIES.some((a) => a === x);

export interface Config {
  name: string;
  /** 最初のロビーに居る人と、その人が取りうる操作（全員に全部を許すと状態が増えるので、人ごとに絞れる）。 */
  players: Record<string, readonly Ability[]>;
  /** 途中から入れる人と、その人が取りうる操作。 */
  late: Record<string, readonly Ability[]>;
  rounds: number;
  /**
   * 時刻の進め方。steps：30 秒ずつ（ヒントの出る間隔、提出待ちの 30 秒を細かく踏む）。
   * jump：時間切れと提出待ちを過ぎた時刻へ一気に（時刻の組み合わせを増やさない）。
   */
  clock: "steps" | "jump";
  /** プレイヤーのターンの制限時間（秒、30 の倍数）。無ければ LIMIT_SEC。 */
  limitSec?: number;
}

export interface Node {
  state: GmState;
  now: number;
}

interface Move {
  label: string;
  /** null は「待つ」（時刻を dt 進めるだけ）。 */
  action: GmAction | null;
  dt: number;
}

const transfer: TransferCert = {
  body: { room: ROOM, from: "gm", to: "a", iat: 0, exp: 0 },
  sig: "x",
};
const keyOf = (s: GmState, pid: string, n: number) =>
  `rooms/${ROOM}/${s.gameId}/${s.round}/${pid}-${n}`;

/** 最初の状態：ロビーに players の人が居る。 */
export function initialNode(cfg: Config): Node {
  let s = initialGmState({
    room: ROOM,
    gmPid: "gm",
    locale: "ja",
    rounds: cfg.rounds,
    limitSec: cfg.limitSec ?? LIMIT_SEC,
  });
  for (const pid of Object.keys(cfg.players))
    s = gmReduce(s, { type: "playerJoined", pid, name: pid, at: 0 }).state;
  return { state: s, now: 0 };
}

/** その状態で GM が受け取りうるアクション（と、時刻を進める「待つ」）を全部。 */
function movesOf(n: Node, cfg: Config): Move[] {
  const can: Record<string, readonly Ability[]> = { ...cfg.players, ...cfg.late };
  const { state: s, now } = n;
  const out: Move[] = [];
  const add = (label: string, action: GmAction) => {
    const [kind, pid] = label.split(" ");
    if (pid === undefined || (isAbility(kind) && (can[pid] ?? []).includes(kind)))
      out.push({ label, action, dt: 0 });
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
    add(`redo ${pid}`, { type: "redo", round: s.round, pid, active: true });
    add(`undo ${pid}`, { type: "redo", round: s.round, pid, active: false });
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
  const end = (s.turnStartedAt ?? 0) + s.limitSec * 1000 + STEP_MS + 1;
  if (s.phase === "playerTurn" && s.turnStartedAt !== null && now < end)
    out.push({ label: "wait", action: null, dt: cfg.clock === "steps" ? STEP_MS : end - now });
  return out;
}

/** 値の文字列。sort ならオブジェクトのキーを並べ替える。JSON.stringify の replacer より速い。 */
function stable(v: unknown, sort: boolean): string {
  if (v === null || typeof v !== "object") return v === undefined ? "null" : JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x: unknown) => stable(x, sort)).join(",")}]`;
  const parts: string[] = [];
  const keys = Object.keys(v);
  for (const k of sort ? keys.toSorted() : keys) {
    const x: unknown = Reflect.get(v, k);
    if (x !== undefined) parts.push(`${JSON.stringify(k)}:${stable(x, sort)}`);
  }
  return `{${parts.join(",")}}`;
}

const mapValues = <T, U>(rec: Record<string, T>, f: (x: T) => U): Record<string, U> =>
  Object.fromEntries(Object.entries(rec).map(([k, x]) => [k, f(x)]));

/**
 * 状態の鍵。時刻は「いま」からの差に直す。解散した状態はもう何も変わらないので、1 つにまとめる。
 *
 * exact でなければ、さらに先の振る舞い（gmReduce の次の状態と、画面）を変えない違いを消す。
 * どれも gmReduce と snapshotOf がその値をどう読むかから決めた（読まない値は消し、読み方が粗い値はその粗さに直す）：
 * - オブジェクトのキーの並び：players 以外は並べ替える（players の並びはロビーの一覧と、同点の順位の並びに出るので残す）
 * - left（出た人）：includes でしか読まないので、並べ替える
 * - joinedAt（入ったラウンドとフェーズ）：isEligible でしか読まない。そのラウンドに出せるか（出せる人は以後もずっと出せ、
 *   出せない人は次のラウンドから出せる）の 1 ビットに直す
 * - submissions の at：どこでも読まない。key は出し直しで「前と同じ写真か」を見るのでターンの間だけ残し、
 *   選択から後は「出したか」だけにする（スナップショットの提出済みの一覧）
 * - shutters：ターンの間は撮った時刻（hash はモデルでは同じ）。選択の間は得点の速さに使う「ターンの始まりからの時間」だけ。
 *   結果の画面から後は読まない
 * - retakes：ターンの間だけ読む。turnStartedAt：ターンの間は時刻、選択の間は shutters に畳み込んだので要らない
 * - closingAt（締め切り）：いまからの差。過ぎていれば、どれだけ過ぎたかは読まない。redoing：includes でしか読まない
 * - photoValid と picks：選択の間だけ読む
 * - ties（同点にした人）：得点の値にしか効かないので、toggleTie の操作もここでは作らない（同点は PBT で見る）
 * - 得点の値（players の total と streak、lastRanking の中身）：足し算と並べ替えにしか使わず、どの分岐も得点の値に
 *   よらない（lastRanking は有るか無いかだけで分かれる）。画面の検査は、イベントとスナップショットが同じ値から作られる
 *   ことを見るので、値によらない。だから消す（値そのものの正しさは採点の PBT で見る）。これが無いと、2 ラウンド目が
 *   1 ラウンド目の結果の数だけ増える
 * 小さな部屋（tests/unit/gmMachine.model.test.ts）で、exact でたどった状態をこの鍵で見たものと、この鍵でたどった状態が
 * ちょうど同じになることを確かめている。
 */
export function keyOfNode({ state: s, now }: Node, exact = false): string {
  if (s.dissolved) return "dissolved";
  const turn = s.phase === "playerTurn";
  const picking = s.phase === "picking";
  const after = s.phase === "reveal" || s.phase === "final";
  if (exact)
    return stable(
      {
        ...s,
        seq: 0,
        turnStartedAt: s.turnStartedAt === null ? null : s.turnStartedAt - now,
        shutters: mapValues(s.shutters, (x) => ({ ...x, at: x.at - now })),
        submissions: mapValues(s.submissions, (x) => ({ ...x, at: x.at - now })),
        retakes: mapValues(s.retakes ?? {}, (x) => ({ ...x, at: x.at - now })),
        closingAt: typeof s.closingAt === "number" ? s.closingAt - now : null,
      },
      false,
    );
  const start = s.turnStartedAt ?? 0;
  return stable(
    {
      ...s,
      seq: 0,
      left: (s.left ?? []).toSorted(),
      players: Object.entries(s.players).map(([pid, p]) => [
        pid,
        { ...p, joinedAt: isEligible(p, s.round), total: null, streak: null },
      ]),
      turnStartedAt: turn ? start - now : null,
      shutters: turn
        ? mapValues(s.shutters, (x) => x.at - now)
        : picking
          ? mapValues(s.shutters, (x) => x.at - start)
          : null,
      submissions: mapValues(s.submissions, (x) => (turn ? x.key : true)),
      retakes: turn ? mapValues(s.retakes ?? {}, (x) => x.at - now) : null,
      // 締め切りを過ぎた後は、どれだけ過ぎたかを読まない
      closingAt: turn && typeof s.closingAt === "number" ? Math.max(0, s.closingAt - now) : null,
      redoing: (s.redoing ?? []).toSorted(),
      photoValid: after ? null : s.photoValid,
      picks: after ? null : s.picks,
      lastRanking: s.lastRanking !== null,
    },
    true,
  );
}

/**
 * 状態の指紋（鍵の SHA-256 の先頭 64 ビット）。何百万もの状態の鍵をそのまま持つとメモリが足りないので、
 * TLC と同じく指紋で同一視する。1,000 万状態でも衝突の確率は 10^-5 ほど。
 */
export const fingerprint = (key: string): string =>
  createHash("sha256").update(key).digest("hex").slice(0, 16);

/**
 * 1 つの遷移を確かめる。破れていればその説明を返す。before は遷移前のスナップショットから作った画面
 * （同じ状態から出る遷移で使い回す）。
 */
function checkStep(
  n: Node,
  label: string,
  step: GmStep,
  before: PlayerView = snapView(n.state, n.now, 0),
): string | null {
  const { state: s, now } = n;
  if (s.dissolved)
    return step.state !== s || step.emit.length > 0 ? `解散の後に ${label} で変わった` : null;
  // 表示の一致：前のスナップショットの画面 + 流したイベント ＝ 後のスナップショットの画面
  let v = before;
  step.emit.forEach((e, j) => {
    v = applyEvent(v, { ...e, pid: "gm", seq: j + 1, epoch: 1 }, now);
  });
  // 解散はスナップショットに印が無いので、前の画面のまま「解散」になることを確かめる
  const want = step.state.dissolved
    ? JSON.stringify(project({ ...before, phase: "dissolved" }))
    : JSON.stringify(project(snapView(step.state, now, 0)));
  const got = JSON.stringify(project(v));
  if (got !== want)
    return `${label}：イベントで作った画面がスナップショットと違う\n イベント：${got}\n 期待　　：${want}`;
  return null;
}

/** 1 つの状態から出る遷移（状態も流すイベントも変えないアクションは除く）。不変条件や遷移の検査が破れたら投げる。 */
export function* successors(
  n: Node,
  cfg: Config,
): Generator<{ label: string; kind: string; next: Node; emit: GmStep["emit"] }> {
  const bad = violation(n.state);
  if (bad) throw new Error(`不変条件：${bad}`);
  let before: PlayerView | undefined;
  for (const { label, action, dt } of movesOf(n, cfg)) {
    const [kind = label] = label.split(" ");
    if (!action) {
      if (n.state.dissolved) continue;
      yield { label, kind, next: { state: n.state, now: n.now + dt }, emit: [] };
      continue;
    }
    const step = gmReduce(n.state, action);
    // 何も変えないアクションは、画面も変わらない（前と後のスナップショットが同じ）ので確かめるまでもない
    if (step.state === n.state && step.emit.length === 0) continue;
    if (!n.state.dissolved) before ??= snapView(n.state, n.now, 0);
    const err = checkStep(n, label, step, before);
    if (err) throw new Error(err);
    if (n.state.dissolved) continue;
    yield { label, kind, next: { state: step.state, now: n.now }, emit: step.emit };
  }
}

/** 効くはずの操作（フェーズごと）。どれかの部屋（分けて回すときはどれかの分け前）で一度は効いたことを確かめる。 */
export const MUST: Record<Phase, string[]> = {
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
    "redo",
    "undo",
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
