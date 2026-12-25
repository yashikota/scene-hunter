import type { TransferCert } from "../../shared/cert";
import * as v from "valibot";
import { LOCALES, uniqueLocales, type HintTexts, type Locale } from "../../shared/locales";
import {
  LieSchema,
  PhaseSchema,
  RoundScoreSchema,
  TotalSchema,
  type GmEventBody,
  type GmSnapshot,
  type Lie,
  type LobbyPlayer,
  type Phase,
  type Total,
} from "../../shared/protocol";
import { CLOSING_GRACE_MS, MAX_RESUBMITS, scoreRound } from "../../shared/scoring";

/**
 * ゲームを始めるのに要る、GM のほかのプレイヤーの数（GM を入れて 3 人から）。通信が切れたらしい人は数えない。
 * 開始のボタン（LobbyGm）で確かめる。開始を決めるのは GM の端末なので、状態機械では縛らない。
 */
export const MIN_PLAYERS = 2;

export type { Phase } from "../../shared/protocol";

/** ヒントの数と、ヒントを 1 つずつ出す間隔。 */
const HINT_COUNT = 5;
const HINT_INTERVAL_MS = 30_000;
/** shutter からこの時間内に submit が無ければ、その提出は無効。 */
const SUBMIT_WINDOW_MS = 30_000;
const MAX_PICKS = 3;

const PHASE_ORDER: readonly Phase[] = [
  "lobby",
  "gmTurn",
  "hinting",
  "hintError",
  "hintReady",
  "playerTurn",
  "picking",
  "reveal",
  "final",
];

const stamp = v.object({ at: v.number(), hash: v.string() });
const counts = v.record(v.string(), v.number());

const GmPlayerSchema = v.object({
  name: v.string(),
  /** 同じ名前の人と区別するための表示名（例：「はるか (2)」）。 */
  label: v.string(),
  joinedAt: v.object({ round: v.number(), phase: PhaseSchema }),
  total: v.number(),
  streak: v.number(),
  /** 画面の言語（join で届く。古い端末からは届かない）。ゲーム開始時にヒントの言語一覧へ入れる。 */
  locale: v.optional(v.picklist(LOCALES)),
  /** しばらくメッセージが届いていない（GmEngine が決める）。全員提出の判定と未提出の一覧から外す。得点は残す。 */
  away: v.optional(v.boolean()),
});

/** GM の状態。再読み込みの後に保存から戻すとき（gmPersist）に、この形で確かめる。 */
export const GmStateSchema = v.object({
  room: v.string(),
  gmPid: v.string(),
  locale: v.picklist(LOCALES),
  rounds: v.number(),
  limitSec: v.number(),
  phase: PhaseSchema,
  /** ロビーでは 0、ゲーム中は 1〜rounds。 */
  round: v.number(),
  gameId: v.nullable(v.string()),
  players: v.record(v.string(), GmPlayerSchema),
  /**
   * 部屋を出た pid。以後この pid のメッセージはすべて無視する（保存が古ければ無い）。
   * ロビーで出た人は players からも消す。ゲームの途中で出た人は、それまでの得点で順位に残すため players に残す。
   */
  left: v.optional(v.array(v.string())),
  gmPhotoKey: v.nullable(v.string()),
  /** player_turn を送った時刻（GM の時計）。撮影秒数 t の起点。 */
  turnStartedAt: v.nullable(v.number()),
  /** gameLocales の先頭の言語のヒント。 */
  hints: v.array(v.string()),
  /** hints と同じ並びの、言語ごとのヒント（1 言語だけのゲームや保存が古ければ無い）。 */
  hintTexts: v.optional(v.array(v.record(v.picklist(LOCALES), v.string()))),
  /** 嘘のヒントの index（保存が古ければ無い）。プレイヤーには結果が出るまで伝えない。 */
  lie: v.optional(v.number()),
  /**
   * ゲームを始めたときの参加者の画面の言語の一覧（先頭は GM の言語）。ヒントはこの全言語で作る。
   * ゲームの途中では変えない。ロビーと保存が古ければ無い。
   */
  gameLocales: v.optional(v.array(v.picklist(LOCALES))),
  hintsSent: v.number(),
  shutters: v.record(v.string(), stamp),
  submissions: v.record(v.string(), v.object({ key: v.string(), at: v.number() })),
  /**
   * 提出した後に撮り直した写真の shutter（まだ submit が届いていないもの）。submit が届いたら shutters に移し、
   * 前の提出と入れ替える。届くまでは前の提出がそのまま有効（保存が古ければ無い）。
   */
  retakes: v.optional(v.record(v.string(), stamp)),
  /** 出し直した回数（保存が古ければ無い）。得点から減点する。 */
  resubmits: v.optional(counts),
  /** 提出した後に「撮り直す」を押して、まだ出し直していない人。居る間はターンを終えない（保存が古ければ無い）。 */
  redoing: v.optional(v.array(v.string())),
  /**
   * 全員が提出した後に、ターンを終える時刻（GM の時計）。それまでは出し直せる。まだ出していない人か
   * 撮り直し中の人が居る間は null（保存が古ければ無い）。tick だけが決める。
   */
  closingAt: v.optional(v.nullable(v.number())),
  photoValid: v.record(v.string(), v.boolean()),
  picks: v.array(v.string()),
  /** picks のうち、1 つ前に選んだ人と同点にする人（保存が古ければ無い）。先頭の人は入らない。 */
  ties: v.optional(v.array(v.string())),
  results: v.nullable(
    v.object({
      gmPhotoUrl: v.string(),
      photos: v.array(v.object({ pid: v.string(), url: v.string(), valid: v.boolean() })),
    }),
  ),
  lastRanking: v.nullable(
    v.object({
      round: v.number(),
      scores: v.array(RoundScoreSchema),
      totals: v.array(TotalSchema),
      lie: v.optional(LieSchema),
    }),
  ),
  /** 解散したら true。以後のアクションはすべて無視する。 */
  dissolved: v.boolean(),
  /** 送信側が使う通し番号。gmReduce は触らない。 */
  seq: v.number(),
});
export type GmState = v.InferOutput<typeof GmStateSchema>;
type GmPlayer = v.InferOutput<typeof GmPlayerSchema>;

export type GmAction =
  /** 参加の知らせ。ロビーで、もう居る人から別の名前で届いたら、名前を変えたとみなす。 */
  | { type: "playerJoined"; pid: string; name: string; at: number; locale?: Locale }
  /** GM が自分の名前を変えた。名前は参加証で伝わるので、ロビーの知らせを流し直すだけ。 */
  | { type: "gmRenamed" }
  /** プレイヤーが部屋を出た（署名つきの leave を受けた）。 */
  | { type: "playerLeft"; pid: string }
  /** メッセージが途切れた（active: false）か、また届いた（active: true）。 */
  | { type: "presence"; pid: string; active: boolean }
  /** locales は GM（と Admin）の画面の言語。参加者の言語と合わせてゲームの言語一覧にする。 */
  | { type: "start"; gameId: string; locales?: Locale[] }
  | { type: "gmPhotoUploaded"; key: string }
  | { type: "hintsReady"; hints: string[]; texts?: HintTexts[]; lie?: number; at: number }
  | { type: "hintsFailed" }
  | { type: "retryHints" }
  /** GM が「探しに行く」を押した。ここからプレイヤーのターン（制限時間とヒントの公開）が始まる。 */
  | { type: "beginHunt"; at: number }
  | { type: "tick"; now: number }
  | { type: "shutter"; round: number; pid: string; hash: string; at: number }
  | { type: "submit"; round: number; pid: string; key: string; at: number }
  /** 提出した後に、撮り直しを始めた（active: true）か、やめた（active: false）。 */
  | { type: "redo"; round: number; pid: string; active: boolean }
  | { type: "photoChecked"; pid: string; valid: boolean }
  | { type: "resultsReady"; gmPhotoUrl: string; photos: { pid: string; url: string }[] }
  | { type: "togglePick"; pid: string }
  /** 選んだ人を、1 つ前に選んだ人と同点にする（もう一度で戻す）。 */
  | { type: "toggleTie"; pid: string }
  | { type: "confirmPicks" }
  | { type: "nextRound" }
  | { type: "backToLobby" }
  | { type: "transferred"; transfer: TransferCert }
  | { type: "dissolve" };

export interface GmStep {
  state: GmState;
  emit: GmEventBody[];
}

const freshRound = {
  gmPhotoKey: null,
  turnStartedAt: null,
  hints: [],
  hintTexts: undefined,
  lie: undefined,
  hintsSent: 0,
  shutters: {},
  submissions: {},
  retakes: {},
  resubmits: {},
  redoing: [],
  closingAt: null,
  photoValid: {},
  picks: [],
  ties: [],
  results: null,
} satisfies Partial<GmState>;

export function initialGmState(input: {
  room: string;
  gmPid: string;
  locale: Locale;
  rounds: number;
  limitSec: number;
}): GmState {
  return {
    ...input,
    phase: "lobby",
    round: 0,
    gameId: null,
    players: {},
    left: [],
    ...freshRound,
    lastRanking: null,
    dissolved: false,
    seq: 0,
  };
}

/** pid は外から来る文字列なので、`__proto__` などでプロトタイプを引かないよう自前のキーだけを見る。 */
const own = <T>(rec: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(rec, key) ? rec[key] : undefined;

export const hasLeft = (s: GmState, pid: string): boolean => (s.left ?? []).includes(pid);

const lobbyPlayers = (s: GmState): LobbyPlayer[] =>
  Object.entries(s.players).map(([pid, p]) => ({
    pid,
    name: p.name,
    label: p.label,
    ...(p.away ? { away: true } : {}),
    ...(hasLeft(s, pid) ? { left: true } : {}),
  }));

const lobbyEvent = (s: GmState): GmEventBody => ({
  type: "lobby",
  players: lobbyPlayers(s),
  gmPid: s.gmPid,
  locale: s.locale,
  rounds: s.rounds,
  limitSec: s.limitSec,
});

function uniqueLabel(players: Record<string, GmPlayer>, name: string): string {
  const taken = new Set(Object.values(players).map((p) => p.label));
  for (let n = 1; ; n++) {
    const label = n === 1 ? name : `${name} (${n})`;
    if (!taken.has(label)) return label;
  }
}

/**
 * ゲームの言語一覧：GM（と Admin）の言語を先に、ロビーに居る人（出た人を除く）の言語を後に並べる。
 * GM の言語が分からなければ部屋の言語を先頭にする。
 */
export function gameLocalesOf(s: GmState, hostLocales: readonly Locale[] | undefined): Locale[] {
  const host = hostLocales && hostLocales.length > 0 ? hostLocales : [s.locale];
  const players = Object.entries(s.players)
    .filter(([pid]) => !hasLeft(s, pid))
    .map(([, p]) => p.locale);
  return uniqueLocales([...host, ...players]);
}

/** プレイヤーのターンが始まる前に入った人だけが、そのラウンドに提出できる。 */
export function isEligible(p: Pick<GmPlayer, "joinedAt">, round: number): boolean {
  const { joinedAt } = p;
  if (joinedAt.round !== round) return joinedAt.round < round;
  return PHASE_ORDER.indexOf(joinedAt.phase) < PHASE_ORDER.indexOf("playerTurn");
}

const eligiblePids = (s: GmState): string[] =>
  Object.entries(s.players)
    .filter(([, p]) => isEligible(p, s.round))
    .map(([pid]) => pid);

/** そのラウンドの対象者のうち、away でない人。全員提出の判定と未提出の一覧に使う。 */
export const activeEligiblePids = (s: GmState): string[] =>
  eligiblePids(s).filter((pid) => !own(s.players, pid)!.away && !hasLeft(s, pid));

/** 対象者のうち away でない人が 1 人以上いて、その全員が提出していれば true。 */
const allSubmitted = (s: GmState): boolean => {
  const active = activeEligiblePids(s);
  return active.length > 0 && active.every((pid) => own(s.submissions, pid));
};

const redoingPids = (s: GmState): string[] => s.redoing ?? [];

const canResubmit = (s: GmState, pid: string): boolean =>
  (own(s.resubmits ?? {}, pid) ?? 0) < MAX_RESUBMITS;

/** 締め切りの予定と、撮り直し中の人の知らせ。どちらかが変わるたびに流す。 */
const closingEvent = (s: GmState, now: number): GmEventBody => ({
  type: "closing",
  round: s.round,
  inMs: closingInMs(s, now),
  redoing: redoingPids(s),
});

const closingInMs = (s: GmState, now: number): number | null =>
  typeof s.closingAt === "number" ? Math.max(0, s.closingAt - now) : null;

/** ターンを終えて、GM が選ぶ段階に進める。 */
const endTurn = (s: GmState, emit: GmEventBody[]): GmStep => ({
  state: { ...s, phase: "picking", redoing: [], closingAt: null },
  emit: [...emit, { type: "picking", round: s.round }],
});

const without = <T>(rec: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

const hasValidSubmission = (s: GmState, pid: string): boolean =>
  own(s.submissions, pid) !== undefined && own(s.photoValid, pid) !== false;

/** 写真 API が発行するキーの先頭（rooms/{room}/{gameId}/{round}/{pid}-）。 */
const photoKeyPrefix = (s: GmState, pid: string): string =>
  `rooms/${s.room}/${s.gameId}/${s.round}/${pid}-`;

/** 文字列の 32 ビットのハッシュ（FNV-1a）。並べ替えの鍵にだけ使う。 */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 結果の写真の並び。提出の順のままだと、選ぶ画面で誰が速かったかが分かり、速さで選びがぶれる。
 * ゲームとラウンドごとに混ぜ、同じラウンドの送り直し（判定の更新、退出）では並びを変えない。
 */
const shuffleKey = (s: GmState, pid: string): number => hash32(`${s.gameId}:${s.round}:${pid}`);

/** 今の提出と photoValid から results を作り直す。 */
const resultsOf = (s: GmState, gmPhotoUrl: string, photos: { pid: string; url: string }[]) => ({
  gmPhotoUrl,
  photos: photos
    .filter((ph) => own(s.submissions, ph.pid))
    .map((ph) => ({ pid: ph.pid, url: ph.url, valid: own(s.photoValid, ph.pid) !== false }))
    .toSorted((a, b) => shuffleKey(s, a.pid) - shuffleKey(s, b.pid) || (a.pid < b.pid ? -1 : 1)),
});

/**
 * 選択から外す。外した人の次の人は、外した人を挟んで前の人とも同点だったときだけ同点のまま残す
 * （そうしないと、同点にした覚えの無い人どうしが同点になる）。
 */
function unpick(s: GmState, pid: string): Pick<GmState, "picks" | "ties"> {
  const ties = s.ties ?? [];
  const at = s.picks.indexOf(pid);
  const next = at === -1 ? undefined : s.picks[at + 1];
  return {
    picks: s.picks.filter((p) => p !== pid),
    ties: ties.filter((p) => p !== pid && (p !== next || ties.includes(pid))),
  };
}

/** 合計の降順に並べ、同点は同じ順位にする。delta は前回の順位 − 今回の順位。 */
function rankTotals(players: Record<string, GmPlayer>, prev: Total[] | undefined): Total[] {
  const prevRank = new Map(prev?.map((t) => [t.pid, t.rank]));
  const sorted = Object.entries(players)
    .map(([pid, p]) => ({ pid, total: p.total }))
    .toSorted((a, b) => b.total - a.total);
  return sorted.map((t) => {
    const rank = sorted.findIndex((x) => x.total === t.total) + 1;
    const before = prevRank.get(t.pid);
    return { ...t, rank, delta: before === undefined ? 0 : before - rank };
  });
}

/** 結果で明かす、嘘だったヒント。 */
function lieOf(s: GmState): Lie | undefined {
  const text = s.lie === undefined ? undefined : s.hints[s.lie];
  if (s.lie === undefined || text === undefined) return undefined;
  const texts = s.hintTexts?.[s.lie];
  return { index: s.lie, text, ...(texts ? { texts: { ...texts } } : {}) };
}

function emitDueHints(s: GmState, now: number): GmStep {
  const elapsed = now - (s.turnStartedAt ?? now);
  const emit: GmEventBody[] = [];
  let sent = s.hintsSent;
  while (sent < HINT_COUNT && elapsed >= sent * HINT_INTERVAL_MS) {
    const texts = s.hintTexts?.[sent];
    emit.push({
      type: "hint",
      round: s.round,
      index: sent,
      text: s.hints[sent] ?? "",
      ...(texts ? { texts } : {}),
    });
    sent++;
  }
  return { state: sent === s.hintsSent ? s : { ...s, hintsSent: sent }, emit };
}

export function gmReduce(state: GmState, action: GmAction): GmStep {
  const s = state;
  const none: GmStep = { state: s, emit: [] };
  const limitMs = s.limitSec * 1000;
  if (s.dissolved) return none;

  switch (action.type) {
    case "playerJoined": {
      if (action.pid === s.gmPid || hasLeft(s, action.pid)) return none;
      if (own(s.players, action.pid)) {
        const cur = s.players[action.pid]!;
        if (s.phase !== "lobby") return none;
        // 言語の変更（ロビーでだけ。ゲームの言語一覧は開始時に決めるので、ゲーム中は変えない）。
        const relocaled: GmPlayer =
          action.locale && action.locale !== cur.locale ? { ...cur, locale: action.locale } : cur;
        if (cur.name === action.name) {
          return relocaled === cur
            ? none
            : { state: { ...s, players: { ...s.players, [action.pid]: relocaled } }, emit: [] };
        }
        // 名前の変更。表示名は、自分を除いた人たちと重ならないように付け直す
        const label = uniqueLabel(without(s.players, action.pid), action.name);
        const next = {
          ...s,
          players: { ...s.players, [action.pid]: { ...relocaled, name: action.name, label } },
        };
        return { state: next, emit: [lobbyEvent(next)] };
      }
      const player: GmPlayer = {
        name: action.name,
        label: uniqueLabel(s.players, action.name),
        joinedAt: { round: s.round, phase: s.phase },
        total: 0,
        streak: 0,
        ...(action.locale ? { locale: action.locale } : {}),
      };
      const next = { ...s, players: { ...s.players, [action.pid]: player } };
      // ゲーム中の参加者の一覧は state Track のスナップショットで伝える。
      return { state: next, emit: s.phase === "lobby" ? [lobbyEvent(next)] : [] };
    }

    case "gmRenamed":
      return s.phase === "lobby" ? { state: s, emit: [lobbyEvent(s)] } : none;

    case "playerLeft": {
      const pid = action.pid;
      if (!own(s.players, pid) || hasLeft(s, pid)) return none;
      const left = [...(s.left ?? []), pid];
      if (s.phase === "lobby") {
        // ロビーではまだ得点が無いので、一覧から消す。
        const next: GmState = { ...s, players: without(s.players, pid), left };
        return { state: next, emit: [lobbyEvent(next)] };
      }
      // ゲームの途中で出た人は、それまでの得点のまま順位に残る（点数は補填しない）。
      // 結果の画面（reveal / final）では何も変えない。
      if (s.phase !== "playerTurn" && s.phase !== "picking")
        return { state: { ...s, left }, emit: [] };
      // まだ得点になっていない、このラウンドの写真は取り下げる。
      let next: GmState = {
        ...s,
        left,
        shutters: without(s.shutters, pid),
        submissions: without(s.submissions, pid),
        retakes: without(s.retakes ?? {}, pid),
        resubmits: without(s.resubmits ?? {}, pid),
        redoing: redoingPids(s).filter((p) => p !== pid),
        closingAt: redoingPids(s).includes(pid) ? null : (s.closingAt ?? null),
        photoValid: without(s.photoValid, pid),
        ...unpick(s, pid),
      };
      const emit: GmEventBody[] = [];
      // 提出済みの人が出たら、提出の一覧を流し直す（流さないと他の人の画面に提出済みのまま残る）
      if (own(s.submissions, pid))
        emit.push({
          type: "submitted",
          pids: Object.keys(next.submissions),
          resubmits: next.resubmits ?? {},
        });
      // 撮り直し中だった人の印を消す。締め切りは取り消してあり、次の tick が決め直す
      if (redoingPids(s).includes(pid)) emit.push(closingEvent(next, s.turnStartedAt ?? 0));
      if (s.phase === "picking" && s.results) {
        const results = resultsOf(next, s.results.gmPhotoUrl, s.results.photos);
        next = { ...next, results };
        emit.push({ type: "results", round: s.round, ...results });
      }
      // 残りの全員が提出済みになっていたら、次の tick が締め切りを決める
      return { state: next, emit };
    }

    case "presence": {
      const p = own(s.players, action.pid);
      if (!p || hasLeft(s, action.pid) || Boolean(p.away) !== action.active) return none;
      const players = { ...s.players, [action.pid]: { ...p, away: !action.active } };
      const next: GmState = { ...s, players };
      if (s.phase === "lobby") return { state: next, emit: [lobbyEvent(next)] };
      return { state: next, emit: [] };
    }

    case "start": {
      if (s.phase !== "lobby") return none;
      const next: GmState = {
        ...s,
        ...freshRound,
        phase: "gmTurn",
        round: 1,
        gameId: action.gameId,
        gameLocales: gameLocalesOf(s, action.locales),
        lastRanking: null,
      };
      return { state: next, emit: [{ type: "gm_turn", round: 1, gameId: action.gameId }] };
    }

    case "gmPhotoUploaded":
      if (s.phase !== "gmTurn") return none;
      return {
        state: { ...s, phase: "hinting", gmPhotoKey: action.key },
        emit: [{ type: "hinting" }],
      };

    case "hintsFailed":
      if (s.phase !== "hinting") return none;
      return { state: { ...s, phase: "hintError" }, emit: [{ type: "hint_error" }] };

    case "retryHints":
      if (s.phase !== "hintError") return none;
      return { state: { ...s, phase: "hinting" }, emit: [{ type: "hinting" }] };

    case "hintsReady": {
      if (s.phase !== "hinting") return none;
      if (action.hints.length !== HINT_COUNT) {
        return { state: { ...s, phase: "hintError" }, emit: [{ type: "hint_error" }] };
      }
      const texts =
        action.texts?.length === HINT_COUNT ? action.texts.map((t) => ({ ...t })) : undefined;
      // ヒントができても、GM が「探しに行く」を押すまではプレイヤーのターンを始めない。
      const next: GmState = {
        ...s,
        phase: "hintReady",
        hints: [...action.hints],
        hintTexts: texts,
        lie: action.lie,
        hintsSent: 0,
      };
      return { state: next, emit: [{ type: "hint_ready" }] };
    }

    case "beginHunt": {
      if (s.phase !== "hintReady" || s.hints.length !== HINT_COUNT) return none;
      const next: GmState = { ...s, phase: "playerTurn", hintsSent: 0, turnStartedAt: action.at };
      const hints = emitDueHints(next, action.at);
      return {
        state: hints.state,
        emit: [{ type: "player_turn", round: s.round, limitSec: s.limitSec }, ...hints.emit],
      };
    }

    case "tick": {
      if (s.phase !== "playerTurn" || s.turnStartedAt === null) return none;
      const hints = emitDueHints(s, action.now);
      const pastLimit = action.now - s.turnStartedAt > limitMs;
      // T を過ぎても、shutter 済みで 30 秒以内の提出待ちがある人は待つ。
      // 出し直しの撮り直しも、30 秒以内なら届くのを待つ。
      const waiting = activeEligiblePids(s).some((pid) => {
        const sh = own(s.shutters, pid);
        const re = own(s.retakes ?? {}, pid);
        return (
          (sh && !own(s.submissions, pid) && action.now - sh.at <= SUBMIT_WINDOW_MS) ||
          (re !== undefined && action.now - re.at <= SUBMIT_WINDOW_MS)
        );
      });
      if (pastLimit && !waiting) return endTurn(hints.state, hints.emit);

      // 全員が提出したら、時間を待たずに終える。ただし最後に出した人も出し直せるよう、少し待ってから締め切る。
      // 撮り直し中の人が居る間は待ち、済んだら待ち時間を最初から数え直す。
      const active = activeEligiblePids(s);
      const held = waiting || active.some((pid) => redoingPids(s).includes(pid));
      let closingAt = s.closingAt ?? null;
      if (!allSubmitted(s) || held) closingAt = null;
      else if (!active.some((pid) => canResubmit(s, pid))) return endTurn(hints.state, hints.emit);
      else closingAt ??= Math.min(action.now + CLOSING_GRACE_MS, s.turnStartedAt + limitMs);
      if (closingAt !== null && action.now >= closingAt) return endTurn(hints.state, hints.emit);
      if (closingAt === (s.closingAt ?? null)) return hints;
      const next = { ...hints.state, closingAt };
      return { state: next, emit: [...hints.emit, closingEvent(next, action.now)] };
    }

    case "redo": {
      if (s.phase !== "playerTurn" || action.round !== s.round) return none;
      const { pid, active } = action;
      if (redoingPids(s).includes(pid) === active) return none;
      if (active && (!own(s.submissions, pid) || !canResubmit(s, pid))) return none;
      const redoing = active
        ? [...redoingPids(s), pid]
        : redoingPids(s).filter((other) => other !== pid);
      // 締め切りは取り消す。撮り直し中の人が居なくなったら、次の tick が決め直す
      const next: GmState = { ...s, redoing, closingAt: null };
      return { state: next, emit: [closingEvent(next, s.turnStartedAt ?? 0)] };
    }

    case "shutter": {
      if (s.phase !== "playerTurn" || s.turnStartedAt === null || action.round !== s.round)
        return none;
      const p = own(s.players, action.pid);
      if (!p || !isEligible(p, s.round) || hasLeft(s, action.pid)) return none;
      if (action.at - s.turnStartedAt > limitMs) return none;
      const shutter = { at: action.at, hash: action.hash };
      if (own(s.shutters, action.pid)) {
        // 提出した後の撮り直し（出し直し）。回数に上限があり、submit が届くまでは前の提出が有効。
        if (!own(s.submissions, action.pid)) return none;
        if (!canResubmit(s, action.pid)) return none;
        return {
          state: { ...s, retakes: { ...s.retakes, [action.pid]: shutter } },
          emit: [],
        };
      }
      return { state: { ...s, shutters: { ...s.shutters, [action.pid]: shutter } }, emit: [] };
    }

    case "submit": {
      if (s.phase !== "playerTurn" || action.round !== s.round) return none;
      if (!action.key.startsWith(photoKeyPrefix(s, action.pid))) return none;
      const prev = own(s.submissions, action.pid);
      if (prev) {
        // 出し直し：撮り直しの shutter から 30 秒以内の、前と違う写真だけを受け付ける。
        const re = own(s.retakes ?? {}, action.pid);
        if (!re || action.at - re.at > SUBMIT_WINDOW_MS || prev.key === action.key) return none;
        const resubmits = {
          ...s.resubmits,
          [action.pid]: (own(s.resubmits ?? {}, action.pid) ?? 0) + 1,
        };
        const next: GmState = {
          ...s,
          shutters: { ...s.shutters, [action.pid]: re },
          submissions: { ...s.submissions, [action.pid]: { key: action.key, at: action.at } },
          retakes: without(s.retakes ?? {}, action.pid),
          resubmits,
          redoing: redoingPids(s).filter((pid) => pid !== action.pid),
          closingAt: null,
        };
        return {
          state: next,
          emit: [
            { type: "submitted", pids: Object.keys(next.submissions), resubmits },
            // 撮り直し中の印か締め切りがあったときだけ、消えたことを知らせる
            ...(redoingPids(s).includes(action.pid) || typeof s.closingAt === "number"
              ? [closingEvent(next, action.at)]
              : []),
          ],
        };
      }
      const sh = own(s.shutters, action.pid);
      if (!sh) return none;
      if (action.at - sh.at > SUBMIT_WINDOW_MS) return none;
      const submissions = { ...s.submissions, [action.pid]: { key: action.key, at: action.at } };
      return {
        state: { ...s, submissions },
        emit: [{ type: "submitted", pids: Object.keys(submissions), resubmits: s.resubmits ?? {} }],
      };
    }

    case "photoChecked": {
      if (s.phase !== "picking") return none;
      const photoValid = { ...s.photoValid, [action.pid]: action.valid };
      const next: GmState = { ...s, photoValid, ...(action.valid ? {} : unpick(s, action.pid)) };
      if (!s.results) return { state: next, emit: [] };
      // results を送った後に判定が出たら、valid を直した results を送り直す。
      const results = resultsOf(next, s.results.gmPhotoUrl, s.results.photos);
      return {
        state: { ...next, results },
        emit: [{ type: "results", round: s.round, ...results }],
      };
    }

    case "resultsReady": {
      if (s.phase !== "picking") return none;
      const results = resultsOf(s, action.gmPhotoUrl, action.photos);
      return { state: { ...s, results }, emit: [{ type: "results", round: s.round, ...results }] };
    }

    case "togglePick": {
      if (s.phase !== "picking") return none;
      if (s.picks.includes(action.pid)) {
        return { state: { ...s, ...unpick(s, action.pid) }, emit: [] };
      }
      if (s.picks.length >= MAX_PICKS || !hasValidSubmission(s, action.pid)) return none;
      return { state: { ...s, picks: [...s.picks, action.pid] }, emit: [] };
    }

    case "toggleTie": {
      if (s.phase !== "picking" || s.picks.indexOf(action.pid) < 1) return none;
      const ties = s.ties ?? [];
      return {
        state: {
          ...s,
          ties: ties.includes(action.pid)
            ? ties.filter((pid) => pid !== action.pid)
            : [...ties, action.pid],
        },
        emit: [],
      };
    }

    case "confirmPicks": {
      if (s.phase !== "picking" || s.turnStartedAt === null) return none;
      const participants = eligiblePids(s);
      const startedAt = s.turnStartedAt;
      // `obj[pid] = …` だと pid が __proto__ のときにプロトタイプを書き換えるので、fromEntries で作る。
      const prevStreak = Object.fromEntries(
        participants.map((pid) => [pid, own(s.players, pid)!.streak]),
      );
      const tMs = Object.fromEntries(
        participants
          .filter((pid) => hasValidSubmission(s, pid))
          .map((pid) => [pid, own(s.shutters, pid)!.at - startedAt]),
      );
      const scores = scoreRound({
        picks: s.picks,
        ties: s.ties,
        tMs,
        limitMs,
        prevStreak,
        participants,
        resubmits: s.resubmits ?? {},
      });
      let players = s.players;
      for (const sc of scores) {
        const p = own(players, sc.pid)!;
        players = {
          ...players,
          [sc.pid]: { ...p, total: p.total + sc.points + sc.bonus, streak: sc.streak },
        };
      }
      const totals = rankTotals(players, s.lastRanking?.totals);
      const lie = lieOf(s);
      const lastRanking = { round: s.round, scores, totals, ...(lie ? { lie } : {}) };
      return {
        state: { ...s, players, phase: "reveal", lastRanking },
        emit: [{ type: "ranking", ...lastRanking }],
      };
    }

    case "nextRound": {
      if (s.phase !== "reveal") return none;
      if (s.round >= s.rounds) {
        const totals = s.lastRanking?.totals ?? rankTotals(s.players, undefined);
        return { state: { ...s, phase: "final" }, emit: [{ type: "final", totals }] };
      }
      const round = s.round + 1;
      return {
        state: { ...s, ...freshRound, phase: "gmTurn", round },
        emit: [{ type: "gm_turn", round, gameId: s.gameId ?? "" }],
      };
    }

    case "backToLobby": {
      if (s.phase === "lobby") return none;
      // 出た人と通信が切れている人は、ロビーの一覧には持ち越さない（切れていた人は戻れば join し直す）。
      const players: Record<string, GmPlayer> = Object.fromEntries(
        Object.entries(s.players)
          .filter(([pid, p]) => !p.away && !hasLeft(s, pid))
          .map(([pid, p]) => [
            pid,
            { ...p, total: 0, streak: 0, joinedAt: { round: 0, phase: "lobby" as const } },
          ]),
      );
      const next: GmState = {
        ...s,
        ...freshRound,
        phase: "lobby",
        round: 0,
        players,
        gameLocales: undefined,
        lastRanking: null,
      };
      return { state: next, emit: [lobbyEvent(next)] };
    }

    case "transferred":
      if (s.phase !== "lobby") return none;
      return { state: s, emit: [{ type: "transfer", transfer: action.transfer }] };

    case "dissolve":
      return { state: { ...s, dissolved: true }, emit: [{ type: "dissolved" }] };
  }
}

/** `state` Track に流すスナップショット（pid、seq、epoch、lastEventSeq は送信側で付ける）。 */
export function snapshotOf(
  state: GmState,
  now: number,
): Omit<GmSnapshot, "pid" | "seq" | "epoch" | "lastEventSeq"> {
  const s = state;
  return {
    type: "snapshot",
    phase: s.phase,
    round: s.round,
    rounds: s.rounds,
    limitSec: s.limitSec,
    locale: s.locale,
    players: lobbyPlayers(s),
    gmPid: s.gmPid,
    gameId: s.gameId,
    hints: s.hints.slice(0, s.hintsSent),
    ...(s.hintTexts ? { hintTexts: s.hintTexts.slice(0, s.hintsSent).map((t) => ({ ...t })) } : {}),
    ...(s.gameLocales ? { gameLocales: [...s.gameLocales] } : {}),
    turnElapsedMs:
      s.phase === "playerTurn" && s.turnStartedAt !== null ? now - s.turnStartedAt : null,
    submitted: Object.keys(s.submissions),
    resubmits: s.resubmits ?? {},
    closingInMs: closingInMs(s, now),
    redoing: redoingPids(s),
    results: s.results,
    ranking: s.lastRanking,
    final: s.phase === "final" ? (s.lastRanking?.totals ?? rankTotals(s.players, undefined)) : null,
  };
}
