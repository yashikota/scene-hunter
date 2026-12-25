import { describe, expect, it } from "vite-plus/test";
import * as v from "valibot";
import {
  gameLocalesOf,
  gmReduce,
  initialGmState,
  snapshotOf,
  type GmAction,
  type GmState,
} from "../../src/client/game/gmMachine";
import { applyEvent, applySnapshot, initialView } from "../../src/client/game/playerView";
import { localizedHints, uniqueLocales } from "../../src/shared/locales";
import { e2eHints } from "../../src/server/e2e";
import {
  GmEventSchema,
  GmSnapshotSchema,
  PlayerEventSchema,
  type GmEvent,
} from "../../src/shared/protocol";

// 言語の違う人が混ざった部屋：ゲーム開始時の全員の言語でヒントを作り、各自は自分の言語で読む。

const START = 1_000_000;
const HINTS = ["h0", "h1", "h2", "h3", "h4"];
const TEXTS = HINTS.map((h, i) => ({ ja: h, en: `e${i}`, ko: `k${i}` }));

const init = () =>
  initialGmState({ room: "123456", gmPid: "gm", locale: "ja", rounds: 2, limitSec: 60 });

const run = (state: GmState, ...actions: GmAction[]) => {
  let s = state;
  const emit: ReturnType<typeof gmReduce>["emit"] = [];
  for (const a of actions) {
    const r = gmReduce(s, a);
    s = r.state;
    emit.push(...r.emit);
  }
  return { state: s, emit };
};

const join = (pid: string, locale?: "ja" | "en" | "ko"): GmAction => ({
  type: "playerJoined",
  pid,
  name: pid,
  at: 0,
  ...(locale ? { locale } : {}),
});

describe("ゲームの言語一覧", () => {
  it("開始時に、GM の言語を先頭に参加者の言語を重ならずに並べる", () => {
    const r = run(init(), join("a", "en"), join("b", "ja"), join("c", "ko"), join("d", "en"), {
      type: "start",
      gameId: "g",
      locales: ["ja"],
    });
    expect(r.state.gameLocales).toEqual(["ja", "en", "ko"]);
  });

  it("日本語の人だけなら日本語だけ", () => {
    const r = run(init(), join("a", "ja"), join("b", "ja"), {
      type: "start",
      gameId: "g",
      locales: ["ja"],
    });
    expect(r.state.gameLocales).toEqual(["ja"]);
  });

  it("GM の言語が分からなければ部屋の言語を先頭に、言語を送らない古い端末は数えない", () => {
    const r = run(init(), join("a"), join("b", "en"), { type: "start", gameId: "g" });
    expect(r.state.gameLocales).toEqual(["ja", "en"]);
  });

  it("ロビーで言語を変えたら、新しい言語で数える（名前が同じでも）", () => {
    const r = run(init(), join("a", "en"), join("a", "ko"));
    expect(r.state.players.a!.locale).toBe("ko");
    expect(gameLocalesOf(r.state, ["ja"])).toEqual(["ja", "ko"]);
  });

  it("出た人の言語は入れない", () => {
    const r = run(init(), join("a", "en"), join("b", "ko"), { type: "playerLeft", pid: "b" });
    expect(gameLocalesOf(r.state, ["ja"])).toEqual(["ja", "en"]);
  });

  it("ゲームの途中で言語を変えても、一覧は変えない。ロビーに戻ると消え、次の開始で決め直す", () => {
    let r = run(init(), join("a", "en"), { type: "start", gameId: "g", locales: ["ja"] });
    r = run(r.state, join("a", "ko"));
    expect(r.state.players.a!.locale).toBe("en");
    expect(r.state.gameLocales).toEqual(["ja", "en"]);
    r = run(r.state, { type: "backToLobby" });
    expect(r.state.gameLocales).toBeUndefined();
  });
});

describe("言語ごとのヒントの配信", () => {
  const playing = () =>
    run(
      init(),
      join("a", "en"),
      join("b", "ko"),
      { type: "start", gameId: "g", locales: ["ja"] },
      { type: "gmPhotoUploaded", key: "gm.jpg" },
      { type: "hintsReady", hints: HINTS, texts: TEXTS, at: START },
      { type: "beginHunt", at: START },
    );

  it("hint イベントに言語ごとの文を載せ、text は先頭の言語のまま", () => {
    const { emit } = playing();
    const hint = emit.find((e) => e.type === "hint");
    expect(hint).toEqual({ type: "hint", round: 1, index: 0, text: "h0", texts: TEXTS[0] });
    expect(v.safeParse(GmEventSchema, { pid: "gm", seq: 0, epoch: 1, ...hint }).success).toBe(true);
  });

  it("スナップショットには出したヒントの分だけ載せる", () => {
    const { state } = playing();
    const snap = snapshotOf(state, START + 1000);
    expect(snap.hints).toEqual(["h0"]);
    expect(snap.hintTexts).toEqual([TEXTS[0]]);
    expect(snap.gameLocales).toEqual(["ja", "en", "ko"]);
    const full = { ...snap, pid: "gm", seq: 0, epoch: 1, lastEventSeq: 0 };
    expect(v.safeParse(GmSnapshotSchema, full).success).toBe(true);
  });

  it("1 言語のゲームでは texts を載せない（今までと同じ形）", () => {
    const { emit, state } = run(
      init(),
      join("a", "ja"),
      { type: "start", gameId: "g", locales: ["ja"] },
      { type: "gmPhotoUploaded", key: "gm.jpg" },
      { type: "hintsReady", hints: HINTS, at: START },
      { type: "beginHunt", at: START },
    );
    expect(emit.find((e) => e.type === "hint")).not.toHaveProperty("texts");
    expect(snapshotOf(state, START)).not.toHaveProperty("hintTexts");
  });

  it("次のラウンドでは前のヒントの言語別の文を持ち越さない", () => {
    const { state } = playing();
    expect(state.hintTexts).toHaveLength(5);
    const r = gmReduce({ ...state, phase: "reveal" }, { type: "nextRound" });
    expect(r.state.hintTexts).toBeUndefined();
  });
});

describe("プレイヤーの画面", () => {
  const ev = (seq: number, b: object): GmEvent =>
    v.parse(GmEventSchema, { pid: "gm", seq, epoch: 1, ...b });

  it("届いた言語別のヒントを覚え、自分の言語で出す（無ければ先頭の言語）", () => {
    let view = applyEvent(initialView(), ev(0, { type: "gm_turn", round: 1, gameId: "g" }), 0);
    view = applyEvent(view, ev(1, { type: "player_turn", round: 1, limitSec: 60 }), 0);
    view = applyEvent(
      view,
      ev(2, { type: "hint", round: 1, index: 0, text: "h0", texts: TEXTS[0] }),
      0,
    );
    view = applyEvent(view, ev(3, { type: "hint", round: 1, index: 1, text: "h1" }), 0);
    expect(localizedHints(view.hints, view.hintTexts, "en")).toEqual(["e0", "h1"]);
    expect(localizedHints(view.hints, view.hintTexts, "ko")).toEqual(["k0", "h1"]);
    expect(localizedHints(view.hints, view.hintTexts, "fr")).toEqual(["h0", "h1"]);
  });

  it("スナップショットからも言語別のヒントを取り込む", () => {
    const snap = {
      ...snapshotOf(
        {
          ...init(),
          phase: "playerTurn",
          round: 1,
          gameId: "g",
          hints: HINTS,
          hintTexts: TEXTS,
          hintsSent: 2,
          turnStartedAt: START,
        },
        START,
      ),
      pid: "gm",
      seq: 0,
      epoch: 1,
      lastEventSeq: 0,
    };
    const view = applySnapshot(initialView(), snap, 0);
    expect(localizedHints(view.hints, view.hintTexts, "en")).toEqual(["e0", "e1"]);
  });
});

describe("プレイヤーのイベント", () => {
  it("join と admin_control は言語を載せてよく、無くても通る", () => {
    const base = { pid: "p", seq: 0 };
    expect(v.safeParse(PlayerEventSchema, { ...base, type: "join", name: "a" }).success).toBe(true);
    expect(
      v.safeParse(PlayerEventSchema, { ...base, type: "join", name: "a", locale: "en" }).success,
    ).toBe(true);
    expect(
      v.safeParse(PlayerEventSchema, { ...base, type: "join", name: "a", locale: "xx" }).success,
    ).toBe(false);
  });
});

describe("嘘のヒント", () => {
  const hunting = (lie?: number) =>
    run(
      init(),
      join("a", "en"),
      { type: "start", gameId: "g", locales: ["ja"] },
      { type: "gmPhotoUploaded", key: "gm.jpg" },
      {
        type: "hintsReady",
        hints: HINTS,
        texts: TEXTS,
        ...(lie === undefined ? {} : { lie }),
        at: START,
      },
      { type: "beginHunt", at: START },
      { type: "tick", now: START + 61_000 },
    );

  it("結果が出るまでは、どれが嘘かをイベントにもスナップショットにも載せない", () => {
    const { state, emit } = hunting(1);
    expect(state.phase).toBe("picking");
    expect(state.lie).toBe(1);
    expect(JSON.stringify(emit)).not.toContain('"lie"');
    expect(JSON.stringify(snapshotOf(state, START))).not.toContain('"lie"');
  });

  it("結果で、嘘だったヒントを全言語の文で明かす（まだ出していないヒントでも）", () => {
    const { state, emit } = run(hunting(4).state, { type: "confirmPicks" });
    const lie = { index: 4, text: "h4", texts: TEXTS[4] };
    const ranking = emit.find((e) => e.type === "ranking");
    expect(ranking).toMatchObject({ lie });
    expect(state.hintsSent).toBeLessThan(5);
    const event = v.parse(GmEventSchema, { pid: "gm", seq: 0, epoch: 1, ...ranking });
    expect(applyEvent(initialView(), event, 0).ranking?.lie).toEqual(lie);
    const snap = { ...snapshotOf(state, START), pid: "gm", seq: 0, epoch: 1, lastEventSeq: 0 };
    expect(v.parse(GmSnapshotSchema, snap).ranking?.lie).toEqual(lie);
  });

  it("次のラウンドに持ち越さず、嘘の番号が無ければ何も明かさない", () => {
    const next = run(hunting(1).state, { type: "confirmPicks" }, { type: "nextRound" });
    expect(next.state.lie).toBeUndefined();
    const { emit } = run(hunting().state, { type: "confirmPicks" });
    expect(emit.find((e) => e.type === "ranking")).not.toHaveProperty("lie");
  });
});

describe("小さな道具", () => {
  it("uniqueLocales は最初に出た順で重なりと未知の値を除く", () => {
    expect(uniqueLocales(["en", undefined, "ja", "en", "xx"])).toEqual(["en", "ja"]);
  });

  it("e2e のヒントは 2 言語以上で texts を付ける", () => {
    expect(e2eHints(["ja"])).not.toHaveProperty("texts");
    const r = e2eHints(["ja", "en"]);
    expect(r.texts?.[0]?.ja).toBe(r.hints[0]);
    expect(r.texts?.[0]?.en).toBe(`[en] ${r.hints[0]}`);
  });
});
