// ゲームの流れのプロパティベーステスト（fast-check）。
//
// モデル検査（gmMachine.model.test.ts）は小さな部屋を総当たりする。こちらは大きめの部屋（5 人、3 ラウンド、
// 制限時間もばらばら、時刻も不揃い、知らない pid や古いラウンドの知らせも混ぜる）で、ランダムな操作の列を
// たくさん試す。失敗すると fast-check が操作の列を最小まで縮めて見せる。
//
// 再現：失敗の表示にある seed と path を fc.assert の引数に入れる（または SH_PBT_SEED で seed を固定）。
// 回数：SH_PBT_RUNS（既定 300）。
import * as fc from "fast-check";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import {
  activeEligiblePids,
  gmReduce,
  initialGmState,
  type GmAction,
  type GmState,
} from "../../src/client/game/gmMachine";
import { applyEvent, initialView, type PlayerView } from "../../src/client/game/playerView";
import type { TransferCert } from "../../src/shared/cert";
import { GmEventSchema, GmSnapshotSchema, type GmEvent } from "../../src/shared/protocol";
import {
  BASE_POINTS,
  MAX_RESUBMITS,
  RESUBMIT_PENALTY,
  pickRanks,
  scoreRound,
  streakBonus,
} from "../../src/shared/scoring";
import { at, EVENT_TYPES, PHASES, project, snapView, violation } from "./gameModel";
import { snapshotOf } from "../../src/client/game/gmMachine";

const RUNS = Number(process.env.SH_PBT_RUNS ?? 300);
const SEED = process.env.SH_PBT_SEED ? Number(process.env.SH_PBT_SEED) : undefined;
const params = { numRuns: RUNS, ...(SEED === undefined ? {} : { seed: SEED }) };

const ROOM = "ROOM01";
const PIDS = ["p0", "p1", "p2", "p3", "p4"];
/** 部屋に居ない pid と、GM 自身の pid も操作の対象に混ぜる。 */
const WHO = [...PIDS, "zz", "gm"];
const transfer: TransferCert = {
  body: { room: ROOM, from: "gm", to: "p0", iat: 0, exp: 600 },
  sig: "x",
};

/** 状態に依らずに作る操作の種。実行するときに、その時点の状態と時刻に当てはめる。 */
type Cmd =
  | { k: "join"; who: number; name: number }
  | {
      k: "leave" | "away" | "back" | "redo" | "undo" | "valid" | "invalid" | "pick" | "tie";
      who: number;
    }
  /** 普通に撮って出す人（まだ撮っていなければ撮り、撮っていれば出す）。 */
  | { k: "photo"; who: number }
  | { k: "shutter"; who: number; round: number }
  | { k: "submit"; who: number; round: number; key: number; goodPrefix: boolean }
  | { k: "wait"; ms: number }
  /** GM の画面の人がゲームを前へ進める（そのフェーズの普通の操作）。これが無いとランダムな列はほとんど進まない。 */
  | { k: "advance" }
  /** プレイヤーのターンで、まだ出していない誰かが撮るか出す（全員が出していれば tick）。全員提出まで進めるため。 */
  | { k: "hunt" }
  | {
      k:
        | "start"
        | "gmRenamed"
        | "gmPhoto"
        | "hintsReady"
        | "hintsShort"
        | "hintsFailed"
        | "retryHints"
        | "beginHunt"
        | "tick"
        | "results"
        | "confirm"
        | "next"
        | "lobby"
        | "transfer"
        | "dissolve";
    };

const who = fc.nat({ max: WHO.length - 1 });
const roundOff = fc.constantFrom(0, 0, 0, -1, 1);
const cmd: fc.Arbitrary<Cmd> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ k: fc.constant("join" as const), who, name: fc.nat({ max: 2 }) }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constantFrom(
        "leave",
        "away",
        "back",
        "redo",
        "undo",
        "valid",
        "invalid",
        "pick",
        "tie",
      ),
      who,
    }),
  },
  { weight: 5, arbitrary: fc.record({ k: fc.constant("shutter" as const), who, round: roundOff }) },
  { weight: 8, arbitrary: fc.record({ k: fc.constant("photo" as const), who }) },
  {
    weight: 5,
    arbitrary: fc.record({
      k: fc.constant("submit" as const),
      who,
      round: roundOff,
      key: fc.nat({ max: 2 }),
      goodPrefix: fc.boolean(),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant("wait" as const),
      ms: fc.integer({ min: 0, max: 100_000 }),
    }),
  },
  {
    weight: 8,
    arbitrary: fc.record({
      k: fc.constantFrom(
        "start",
        "gmRenamed",
        "gmPhoto",
        "hintsReady",
        "hintsShort",
        "hintsFailed",
        "retryHints",
        "beginHunt",
        "tick",
        "results",
        "confirm",
        "next",
      ),
    }),
  },
  { weight: 12, arbitrary: fc.constant({ k: "advance" as const }) },
  { weight: 12, arbitrary: fc.constant({ k: "hunt" as const }) },
  // 部屋を戻す操作は少なめに（多いと先のフェーズまで進まない）
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constantFrom("lobby", "transfer", "dissolve"),
    }),
  },
);

/** 操作の列。fast-check の既定の大きさ（small）だと 10 個ほどにしかならず先のフェーズまで進まないので、大きくする。 */
const cmds = (maxLength: number) => fc.array(cmd, { maxLength, size: "max" });

const room = fc.record({
  players: fc.integer({ min: 0, max: 5 }),
  rounds: fc.integer({ min: 1, max: 3 }),
  limitSec: fc.constantFrom(60, 120, 180),
});

/** 「待つ」なら進める時間（それ以外は 0）。 */
const waitMs = (c: Cmd): number => (c.k === "wait" ? c.ms : 0);

const photoAction = (s: GmState, pid: string, now: number): GmAction =>
  s.shutters[pid]
    ? {
        type: "submit",
        round: s.round,
        pid,
        key: `rooms/${s.room}/${s.gameId}/${s.round}/${pid}-1`,
        at: now,
      }
    : { type: "shutter", round: s.round, pid, hash: "h", at: now };

function toAction(c: Cmd, s: GmState, now: number): GmAction | null {
  const pid = "who" in c ? at(WHO, c.who) : "";
  switch (c.k) {
    case "join":
      return { type: "playerJoined", pid, name: at(["はるか", pid, `${pid}x`], c.name), at: now };
    case "leave":
      return { type: "playerLeft", pid };
    case "away":
      return { type: "presence", pid, active: false };
    case "back":
      return { type: "presence", pid, active: true };
    case "valid":
      return { type: "photoChecked", pid, valid: true };
    case "invalid":
      return { type: "photoChecked", pid, valid: false };
    case "pick":
      return { type: "togglePick", pid };
    case "tie":
      return { type: "toggleTie", pid };
    case "redo":
    case "undo":
      return { type: "redo", round: s.round, pid, active: c.k === "redo" };
    case "hunt": {
      const next = activeEligiblePids(s).find((p) => !s.submissions[p]);
      return next === undefined ? { type: "tick", now } : photoAction(s, next, now);
    }
    case "photo":
      return photoAction(s, pid, now);
    case "shutter":
      return { type: "shutter", round: s.round + c.round, pid, hash: "h", at: now };
    case "submit": {
      const prefix = c.goodPrefix ? `rooms/${s.room}/${s.gameId}/${s.round}/${pid}-` : "rooms/x/";
      return { type: "submit", round: s.round + c.round, pid, key: `${prefix}${c.key}`, at: now };
    }
    case "wait":
      return null;
    case "advance":
      return forward(s, now) ?? { type: "backToLobby" };
    case "start":
      return { type: "start", gameId: `g${now}` };
    case "gmRenamed":
      return { type: "gmRenamed" };
    case "gmPhoto":
      return { type: "gmPhotoUploaded", key: "gm" };
    case "hintsReady":
      return { type: "hintsReady", hints: ["1", "2", "3", "4", "5"], at: now };
    case "hintsShort":
      return { type: "hintsReady", hints: ["1", "2"], at: now };
    case "hintsFailed":
      return { type: "hintsFailed" };
    case "retryHints":
      return { type: "retryHints" };
    case "beginHunt":
      return { type: "beginHunt", at: now };
    case "tick":
      return { type: "tick", now };
    case "results":
      return {
        type: "resultsReady",
        gmPhotoUrl: "gm",
        photos: Object.keys(s.submissions).map((p) => ({ pid: p, url: p })),
      };
    case "confirm":
      return { type: "confirmPicks" };
    case "next":
      return { type: "nextRound" };
    case "lobby":
      return { type: "backToLobby" };
    case "transfer":
      return { type: "transferred", transfer };
    case "dissolve":
      return { type: "dissolve" };
  }
}

function deepFreeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

function setup(r: { players: number; rounds: number; limitSec: number }): GmState {
  let s = initialGmState({
    room: ROOM,
    gmPid: "gm",
    locale: "ja",
    rounds: r.rounds,
    limitSec: r.limitSec,
  });
  for (const pid of PIDS.slice(0, r.players))
    s = gmReduce(s, { type: "playerJoined", pid, name: pid, at: 0 }).state;
  return s;
}

/** GM の画面の人が、ゲームを前へ進める操作だけを続けたときの次の操作（final や解散では null）。 */
function forward(s: GmState, now: number): GmAction | null {
  switch (s.phase) {
    case "lobby":
      return { type: "start", gameId: "fwd" };
    case "gmTurn":
      return { type: "gmPhotoUploaded", key: "gm" };
    case "hinting":
      return { type: "hintsReady", hints: ["1", "2", "3", "4", "5"], at: now };
    case "hintError":
      return { type: "retryHints" };
    case "hintReady":
      return { type: "beginHunt", at: now };
    case "playerTurn":
      return { type: "tick", now: now + 10 * 60_000 };
    case "picking":
      return { type: "confirmPicks" };
    case "reveal":
      return { type: "nextRound" };
    case "final":
      return null;
  }
}

describe("ゲームの流れ（PBT）", { timeout: 600_000 }, () => {
  it("どんな操作の列でも：入力を書き換えず、不変条件が保たれ、流すイベントとスナップショットは受け手の検証を通り、イベントで作った画面はスナップショットと一致する", async () => {
    const phases = new Set<string>();
    const events = new Set<string>();
    await fc.assert(
      fc.asyncProperty(room, cmds(120), (r, cmds) => {
        let s = setup(r);
        let now = 0;
        let seq = 0;
        // 最初のスナップショットから、流したイベントだけで画面を作り続ける（受け手と同じ）
        let view: PlayerView = snapView(s, now, 0);
        for (const c of cmds) {
          const action = toAction(c, s, now);
          if (!action) {
            now += waitMs(c);
            continue;
          }
          const before = s;
          deepFreeze(before);
          const step = gmReduce(before, action); // 凍らせた入力を書き換えると TypeError
          if (before.dissolved) {
            // 解散の後は何も変わらない
            expect(step.state).toBe(before);
            expect(step.emit).toEqual([]);
            continue;
          }
          const bad = violation(step.state);
          if (bad) throw new Error(`${action.type} の後：${bad}`);
          let local = snapView(before, now, 0);
          for (const e of step.emit) {
            const framed = { ...e, pid: "gm", seq: ++seq, epoch: 1 };
            const parsed = v.safeParse(GmEventSchema, framed);
            if (!parsed.success)
              throw new Error(
                `${e.type} が受け手の検証に落ちる：${JSON.stringify(parsed.issues[0].path)}`,
              );
            view = applyEvent(view, parsed.output, now);
            local = applyEvent(local, { ...parsed.output, seq: local.lastSeq + 1 }, now);
          }
          const snap = {
            ...snapshotOf(step.state, now),
            pid: "gm",
            seq: 1,
            epoch: 1,
            lastEventSeq: seq,
          };
          expect(
            v.safeParse(GmSnapshotSchema, snap).success,
            "スナップショットが受け手の検証に落ちる",
          ).toBe(true);
          // この 1 歩：前のスナップショットの画面 + 流したイベント ＝ 後のスナップショットの画面
          const want = step.state.dissolved
            ? project({ ...snapView(before, now, 0), phase: "dissolved" })
            : project(snapView(step.state, now, 0));
          expect(project(local), `${action.type} の後`).toEqual(want);
          s = step.state;
          phases.add(s.phase);
          for (const e of step.emit) events.add(e.type);
        }
        // 最初から：イベントだけで作った画面 ＝ 最後のスナップショットの画面
        // 締め切りを過ぎてまだ tick が来ていない間、スナップショットの残りは 0 秒で止まる（どちらの画面でも「残り 0 秒」）
        const { closingLocalAt } = view;
        const seen = {
          ...view,
          closingLocalAt: closingLocalAt === null ? null : Math.max(now, closingLocalAt),
        };
        const want = s.dissolved
          ? project({ ...seen, phase: "dissolved" })
          : project(snapView(s, now, 0));
        expect(project(seen)).toEqual(want);
      }),
      params,
    );
    // ランダムな列でも、全フェーズ・全イベントを踏んでいる（踏まない生成器では検査にならない）
    expect([...phases].toSorted()).toEqual([...PHASES].toSorted());
    expect([...events].toSorted()).toEqual([...EVENT_TYPES].toSorted());
  });

  it("どんな状態からでも、GM が前へ進める操作だけを続ければ最終結果まで行ける（行き止まりが無い）", async () => {
    await fc.assert(
      fc.asyncProperty(room, cmds(120), (r, cmds) => {
        let s = setup(r);
        let now = 0;
        for (const c of cmds) {
          const a = toAction(c, s, now);
          if (a) s = gmReduce(s, a).state;
          else now += waitMs(c);
        }
        if (s.dissolved) return;
        // 1 ラウンドは最大 7 歩（gmTurn → hinting → hintReady → playerTurn → picking → reveal → 次へ）
        for (let i = 0; i < 8 * (s.rounds + 1) && s.phase !== "final"; i++) {
          now += 1000;
          s = gmReduce(s, forward(s, now)!).state;
        }
        expect(s.phase).toBe("final");
        expect(s.round).toBe(s.rounds);
      }),
      params,
    );
  });

  it("同じ知らせが二度届いても、古い知らせが後から届いても、画面は変わらない", async () => {
    await fc.assert(
      fc.asyncProperty(room, cmds(80), fc.nat(), (r, cmds, pick) => {
        let s = setup(r);
        let now = 0;
        const events: GmEvent[] = [];
        for (const c of cmds) {
          const a = toAction(c, s, now);
          if (!a) {
            now += waitMs(c);
            continue;
          }
          const step = gmReduce(s, a);
          for (const e of step.emit) events.push({ ...e, pid: "gm", seq: events.length, epoch: 1 });
          s = step.state;
        }
        let view = initialView();
        for (const e of events) view = applyEvent(view, e, now);
        if (events.length === 0) return;
        const old = at(events, pick % events.length);
        expect(applyEvent(view, old, now)).toBe(view);
      }),
      params,
    );
  });
});

describe("採点（PBT）", { timeout: 600_000 }, () => {
  const input = fc
    .uniqueArray(fc.constantFrom(...PIDS), { minLength: 1, maxLength: 5 })
    .chain((participants) =>
      fc.record({
        participants: fc.constant(participants),
        picks: fc.shuffledSubarray(participants, { maxLength: Math.min(3, participants.length) }),
        ties: fc.subarray(participants),
        tMs: fc.dictionary(
          fc.constantFrom(...participants),
          fc.integer({ min: -1000, max: 400_000 }),
        ),
        limitMs: fc.constantFrom(60_000, 180_000),
        prevStreak: fc.dictionary(fc.constantFrom(...participants), fc.nat({ max: 10 })),
        resubmits: fc.dictionary(fc.constantFrom(...participants), fc.nat({ max: 5 })),
      }),
    )
    .map((x) => ({ ...x, tMs: { ...Object.fromEntries(x.picks.map((p) => [p, 0])), ...x.tMs } }));

  it("選ばれた人だけが順位どおりの点を得て、点は 0 以上・基本点以下、選ばれなければ連続も切れる", async () => {
    await fc.assert(
      fc.asyncProperty(input, (x) => {
        const scores = scoreRound(x);
        expect(scores.map((sc) => sc.pid)).toEqual(x.participants);
        for (const sc of scores) {
          const i = x.picks.indexOf(sc.pid);
          if (i < 0) {
            expect(sc).toMatchObject({ rank: null, points: 0, bonus: 0, streak: 0 });
            continue;
          }
          const tied = i > 0 && x.ties.includes(sc.pid);
          const above = scores.find((o) => o.pid === x.picks[i - 1]);
          expect(sc.rank).toBe(tied ? above?.rank : i + 1);
          expect(sc.rank).toBe(pickRanks(x.picks, x.ties)[i]);
          expect(sc.points).toBeGreaterThanOrEqual(0);
          expect(sc.points).toBeLessThanOrEqual(at(BASE_POINTS, sc.rank! - 1));
          expect(Number.isInteger(sc.points)).toBe(true);
          expect(sc.streak).toBe((x.prevStreak[sc.pid] ?? 0) + 1);
          expect(sc.bonus).toBe(streakBonus(sc.streak));
          const count = Math.min(x.resubmits[sc.pid] ?? 0, MAX_RESUBMITS);
          expect(sc.penalty).toBe(Math.min(sc.points + sc.penalty!, count * RESUBMIT_PENALTY));
        }
      }),
      params,
    );
  });

  it("速いほど、出し直しが少ないほど点は下がらない", async () => {
    await fc.assert(
      fc.asyncProperty(
        input,
        fc.integer({ min: 0, max: 200_000 }),
        fc.nat({ max: 3 }),
        (x, dt, more) => {
          const [first] = x.picks;
          if (!first) return;
          const base = scoreRound(x).find((sc) => sc.pid === first)!;
          const slower = scoreRound({
            ...x,
            tMs: { ...x.tMs, [first]: (x.tMs[first] ?? 0) + dt },
          }).find((sc) => sc.pid === first)!;
          const resubmitted = scoreRound({
            ...x,
            resubmits: { ...x.resubmits, [first]: (x.resubmits[first] ?? 0) + more },
          }).find((sc) => sc.pid === first)!;
          expect(slower.points).toBeLessThanOrEqual(base.points);
          expect(resubmitted.points).toBeLessThanOrEqual(base.points);
        },
      ),
      params,
    );
  });

  it("順位：合計の降順で、同点は同じ順位、順位は自分より上の人数 + 1", async () => {
    await fc.assert(
      fc.asyncProperty(room, cmds(150), (r, cmds) => {
        let s = setup(r);
        let now = 0;
        for (const c of cmds) {
          const a = toAction(c, s, now);
          if (!a) {
            now += waitMs(c);
            continue;
          }
          const step = gmReduce(s, a);
          for (const e of step.emit) {
            if (e.type !== "ranking" && e.type !== "final") continue;
            const totals = e.totals;
            expect(totals.map((t) => t.total)).toEqual(
              totals.map((t) => t.total).toSorted((x, y) => y - x),
            );
            for (const t of totals)
              expect(t.rank).toBe(1 + totals.filter((o) => o.total > t.total).length);
            expect(new Set(totals.map((t) => t.pid)).size).toBe(totals.length);
          }
          s = step.state;
        }
      }),
      params,
    );
  });
});
