import * as v from "valibot";
import { HOST_ROLES, TransferCertSchema } from "./cert";
import { LOCALES } from "./locales";

// MoQ の封筒（envelope.ts）の body に入るイベントのスキーマ。
// 受け取った側は v.safeParse で形を確かめてから使う。

const pid = v.string();
const round = v.pipe(v.number(), v.integer(), v.minValue(1));
const nonNegInt = v.pipe(v.number(), v.integer(), v.minValue(0));

export const PhaseSchema = v.picklist([
  "lobby",
  "gmTurn",
  "hinting",
  "hintError",
  "hintReady",
  "playerTurn",
  "picking",
  "reveal",
  "final",
]);
export type Phase = v.InferOutput<typeof PhaseSchema>;

/**
 * away：GM がしばらくこの人のメッセージを受け取っていない（通信が切れたらしい）。
 * 一覧には薄く出すが、人数、全員提出の判定、未提出の一覧には入れない。無ければ false。
 */
const LobbyPlayerSchema = v.object({
  pid,
  name: v.string(),
  label: v.string(),
  away: v.optional(v.boolean()),
  /** ゲームの途中で部屋を出た人。それまでの得点で順位に残る（以後は得点しない）。無ければ false。 */
  left: v.optional(v.boolean()),
});
export type LobbyPlayer = v.InferOutput<typeof LobbyPlayerSchema>;

export const RoundScoreSchema = v.object({
  pid,
  rank: v.nullable(v.union([v.literal(1), v.literal(2), v.literal(3)])),
  tMs: v.nullable(v.number()),
  multiplier: v.nullable(v.number()),
  points: v.number(),
  bonus: v.number(),
  streak: nonNegInt,
  /** 出し直しによる減点（points は減点を引いた後）。古い GM からは届かないので無ければ 0。 */
  penalty: v.optional(v.number()),
});

export const TotalSchema = v.object({
  pid,
  total: v.number(),
  rank: v.pipe(v.number(), v.integer(), v.minValue(1)),
  delta: v.pipe(v.number(), v.integer()),
});
export type Total = v.InferOutput<typeof TotalSchema>;

const ResultPhotoSchema = v.object({ pid, url: v.string(), valid: v.boolean() });

// epoch は送ったパス gm/{epoch} の epoch。別の epoch に流し直したフレームを受け手が捨てるために入れる。
const epoch = v.pipe(v.number(), v.integer(), v.minValue(1));
const gm = { pid, seq: nonNegInt, epoch };

/** 1 つのヒントの、言語ごとの文（キーは Locale）。知らないキーは受け手が無視する。 */
const HintTextsSchema = v.record(v.string(), v.string());

/** 嘘だったヒント。答えになるので、ラウンドの結果（ranking）でだけ伝える。 */
export const LieSchema = v.object({
  index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(4)),
  /** ゲームの言語一覧の先頭の言語の文。 */
  text: v.string(),
  /** 言語ごとの同じ文。1 言語だけのゲームでは無い。 */
  texts: v.optional(HintTextsSchema),
});
export type Lie = v.InferOutput<typeof LieSchema>;

export const GmEventSchema = v.variant("type", [
  v.object({
    ...gm,
    type: v.literal("lobby"),
    players: v.array(LobbyPlayerSchema),
    gmPid: pid,
    hostRole: v.optional(v.picklist(HOST_ROLES)),
    locale: v.picklist(LOCALES),
    rounds: round,
    limitSec: v.number(),
  }),
  v.object({ ...gm, type: v.literal("gm_turn"), round, gameId: v.string() }),
  v.object({ ...gm, type: v.literal("hinting") }),
  v.object({ ...gm, type: v.literal("hint_error") }),
  /** ヒントができた。GM が「探しに行く」を押すまで、プレイヤーのターンは始めない。 */
  v.object({ ...gm, type: v.literal("hint_ready") }),
  v.object({ ...gm, type: v.literal("player_turn"), round, limitSec: v.number() }),
  v.object({
    ...gm,
    type: v.literal("hint"),
    round,
    index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(4)),
    /** ゲームの言語一覧の先頭の言語のヒント。texts を知らない古い端末はこれを出す。 */
    text: v.string(),
    /** 言語ごとの同じヒント（キーは Locale）。1 言語だけのゲームや古い GM からは届かない。 */
    texts: v.optional(HintTextsSchema),
  }),
  v.object({ ...gm, type: v.literal("picking"), round }),
  v.object({
    ...gm,
    type: v.literal("submitted"),
    pids: v.array(pid),
    /** 出し直した回数（出し直した人だけ）。古い GM からは届かない。 */
    resubmits: v.optional(v.record(v.string(), nonNegInt)),
  }),
  /** 全員が提出した後の締め切り（あと inMs ミリ秒。決まっていなければ null）と、撮り直し中の人。 */
  v.object({
    ...gm,
    type: v.literal("closing"),
    round,
    inMs: v.nullable(v.number()),
    redoing: v.array(pid),
  }),
  v.object({
    ...gm,
    type: v.literal("results"),
    round,
    gmPhotoUrl: v.string(),
    photos: v.array(ResultPhotoSchema),
  }),
  v.object({
    ...gm,
    type: v.literal("ranking"),
    round,
    scores: v.array(RoundScoreSchema),
    totals: v.array(TotalSchema),
    /** 古い GM からは届かない。 */
    lie: v.optional(LieSchema),
  }),
  v.object({ ...gm, type: v.literal("final"), totals: v.array(TotalSchema) }),
  v.object({ ...gm, type: v.literal("transfer"), transfer: TransferCertSchema }),
  v.object({ ...gm, type: v.literal("dissolved") }),
]);
export type GmEvent = v.InferOutput<typeof GmEventSchema>;

/** union の各要素から pid、seq、epoch を外す（送信側が付ける前の本体）。 */
export type GmEventBody = WithoutHeader<GmEvent>;
type WithoutHeader<E> = E extends unknown ? Omit<E, "pid" | "seq" | "epoch"> : never;

/** `state` Track に流す丸ごとの状態。途中参加と再同期に使う。 */
export const GmSnapshotSchema = v.object({
  ...gm,
  type: v.literal("snapshot"),
  /**
   * このスナップショットに反映済みの最後のイベントの seq（まだ 1 つも送っていなければ -1）。
   * seq はスナップショットどうしの通し番号で、イベントの seq とは別に数えるので、
   * 受け手はイベントの取りこぼしの判定（lastSeq）をこちらに合わせる。
   */
  lastEventSeq: v.pipe(v.number(), v.integer(), v.minValue(-1)),
  phase: PhaseSchema,
  round: nonNegInt,
  rounds: round,
  limitSec: v.number(),
  locale: v.picklist(LOCALES),
  players: v.array(LobbyPlayerSchema),
  gmPid: pid,
  hostRole: v.optional(v.picklist(HOST_ROLES)),
  gameId: v.nullable(v.string()),
  /** 出したヒントだけ。 */
  hints: v.array(v.string()),
  /** hints と同じ並びの、言語ごとのヒント。1 言語だけのゲームや古い GM からは届かない。 */
  hintTexts: v.optional(v.array(HintTextsSchema)),
  /** ゲームを始めたときに決めた、ヒントを作る言語の一覧（先頭は GM の言語）。ロビーでは無い。 */
  gameLocales: v.optional(v.array(v.picklist(LOCALES))),
  /** playerTurn のときだけ、ターン開始からの経過ミリ秒。 */
  turnElapsedMs: v.nullable(v.number()),
  submitted: v.array(pid),
  /** 出し直した回数（出し直した人だけ）。古い GM からは届かない。 */
  resubmits: v.optional(v.record(v.string(), nonNegInt)),
  /** 全員が提出した後、締め切りまでのミリ秒（決まっていなければ null）。古い GM からは届かない。 */
  closingInMs: v.optional(v.nullable(v.number())),
  /** 撮り直し中の人。古い GM からは届かない。 */
  redoing: v.optional(v.array(pid)),
  results: v.nullable(v.object({ gmPhotoUrl: v.string(), photos: v.array(ResultPhotoSchema) })),
  /** 直近の ranking。round でどのラウンドの結果か分かる。 */
  ranking: v.nullable(
    v.object({
      round,
      scores: v.array(RoundScoreSchema),
      totals: v.array(TotalSchema),
      lie: v.optional(LieSchema),
    }),
  ),
  final: v.nullable(v.array(TotalSchema)),
});
export type GmSnapshot = v.InferOutput<typeof GmSnapshotSchema>;

// seq は送信者ごとに単調に増やす。受け手（GmInbox）は seq が増えていないフレームを重複として捨てる。
const player = { pid, seq: nonNegInt };

export const PlayerEventSchema = v.variant("type", [
  v.object({
    ...player,
    type: v.literal("admin_control"),
    epoch,
    command: v.picklist(["start", "nextRound", "backToLobby", "dissolve", "becomeGm"]),
    phase: PhaseSchema,
    round: nonNegInt,
    gameId: v.nullable(v.string()),
    /** Admin の画面の言語。start のときにヒントの言語一覧に入れる。古い端末からは届かない。 */
    locale: v.optional(v.picklist(LOCALES)),
  }),
  /** locale はプレイヤーの画面の言語（ヒントをこの言語でも作る）。古い端末からは届かない。 */
  v.object({
    ...player,
    type: v.literal("join"),
    name: v.string(),
    locale: v.optional(v.picklist(LOCALES)),
  }),
  v.object({ ...player, type: v.literal("shutter"), round, hash: v.string() }),
  v.object({ ...player, type: v.literal("submit"), round, key: v.string() }),
  /** 提出した後に、撮り直しを始めたか、やめた。GM は撮り直し中の人が居る間、ターンを終えない。 */
  v.object({ ...player, type: v.literal("redo"), round, active: v.boolean() }),
  v.object({ ...player, type: v.literal("resync") }),
  /** 生きている知らせ。GM はこれを含むメッセージが途切れた人を away にする。 */
  v.object({ ...player, type: v.literal("ping") }),
  /** タブを閉じた（かもしれない）。GM はすぐ away にし、次のメッセージで戻す。 */
  v.object({ ...player, type: v.literal("away") }),
  /** 部屋を出た。GM はこの pid を一覧から外し、以後のメッセージを無視する。 */
  v.object({ ...player, type: v.literal("leave") }),
]);
export type PlayerEvent = v.InferOutput<typeof PlayerEventSchema>;
