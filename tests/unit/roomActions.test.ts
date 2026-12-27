import { describe, expect, it, vi } from "vite-plus/test";
import { initialGmState, type GmState } from "../../src/client/game/gmMachine";
import type { Me } from "../../src/client/game/membership";
import { initialView, type PlayerView } from "../../src/client/game/playerView";
import {
  adminControlFor,
  canChangeLocale,
  createRoomActions,
  DISSOLVE_LINGER_MS,
  isHosting,
  LEAVE_LINGER_MS,
  myLabel,
  photoCheckKey,
  roomStatus,
  TRANSFER_HANDOVER_MAX_MS,
  TRANSFER_LINGER_MS,
  type RoomActionDeps,
} from "../../src/client/game/roomActions";
import type { GmEngine } from "../../src/client/game/gmEngine";
import type { PlayerEngine } from "../../src/client/game/playerEngine";
import { fakeCert, fakeTransfer } from "./support/fixtures";

const CODE = "123456";
const cert = fakeCert({ name: "x" });

const meOf = (over: Partial<Me> = {}): Me => ({
  code: CODE,
  pid: "me",
  name: "わたし",
  role: "gm",
  roomToken: "tok",
  cert,
  privateKey: "k",
  pubkey: "pub",
  moqUrl: "https://relay",
  locale: "ja",
  rounds: 3,
  limitSec: 180,
  seq: 0,
  ...over,
});

const viewOf = (over: Partial<PlayerView> = {}): PlayerView => ({ ...initialView(), ...over });

const gmStateOf = (over: Partial<GmState> = {}): GmState => ({
  ...initialGmState({ room: CODE, gmPid: "me", locale: "ja", rounds: 3, limitSec: 180 }),
  ...over,
});

function fakeGm(state: GmState) {
  return {
    state,
    dispatch: vi.fn<GmEngine["dispatch"]>(),
    flush: vi.fn(async () => {}),
    close: vi.fn(),
    handOver: vi.fn(),
    changeRole: vi.fn(),
    rename: vi.fn(),
  };
}

function fakePlayer(view: PlayerView, epoch = 4) {
  return {
    view,
    epoch,
    send: vi.fn<PlayerEngine["send"]>(),
    requestControl: vi.fn<PlayerEngine["requestControl"]>(),
    flush: vi.fn(async () => {}),
    leave: vi.fn(),
    rename: vi.fn(),
    relocale: vi.fn(),
  };
}

function deps(over: Partial<RoomActionDeps> = {}) {
  const log: string[] = [];
  const d: RoomActionDeps = {
    code: CODE,
    me: meOf(),
    latestMe: () => meOf({ roomToken: "latest-tok", name: "最新" }),
    view: viewOf({ phase: "lobby" }),
    uiLocale: () => "en",
    api: {
      requestHints: vi.fn(async () => ({ ok: true as const, hints: ["h1"] })),
      requestUpload: vi.fn(async () => ({ key: "k", url: "u" })),
      closeRoom: vi.fn(async () => void log.push("closeRoom")),
      switchHostRole: vi.fn(async () => ({ roomToken: "t2", cert })),
      transfer: vi.fn(async () => fakeTransfer({ to: "bob" })),
      rename: vi.fn(async (_c, _t, input: { name: string }) => ({
        roomToken: "t3",
        cert: fakeCert({ name: `${input.name}!` }),
      })),
    },
    uploadPhoto: vi.fn(async () => "photo-key"),
    sha256Hex: vi.fn(async () => "hash"),
    shuttered: new WeakSet(),
    newGameId: () => "game1",
    now: () => 1000,
    sleep: vi.fn(async (ms: number) => void log.push(`sleep ${ms}`)),
    updateMe: vi.fn(),
    exit: vi.fn(() => void log.push("exit")),
    setLinger: vi.fn(),
    setUiLocale: vi.fn(),
    forgetGm: vi.fn(),
    saveLastName: vi.fn(),
    ...over,
  };
  return { d, log };
}

/** updateMe に渡した関数を、me に当てた結果。 */
const patched = (d: RoomActionDeps, me = meOf()) => vi.mocked(d.updateMe).mock.calls.at(-1)![0](me);

describe("小さな純粋関数", () => {
  it("adminControlFor：頼める操作だけを、見えている GM の状態を添えて admin_control にする", () => {
    const view = { phase: "reveal" as const, round: 2, gameId: "g" };
    expect(adminControlFor({ type: "nextRound" }, view, 7, "en")).toEqual({
      type: "admin_control",
      epoch: 7,
      command: "nextRound",
      phase: "reveal",
      round: 2,
      gameId: "g",
    });
    // start だけ言語を付ける
    expect(adminControlFor({ type: "start", gameId: "x" }, view, 7, "en")).toMatchObject({
      command: "start",
      locale: "en",
    });
    // GM しかできない操作は頼めない
    expect(adminControlFor({ type: "togglePick", pid: "a" }, view, 7, "en")).toBeNull();
    expect(adminControlFor({ type: "beginHunt", at: 1 }, view, 7, "en")).toBeNull();
  });

  it.each(["connecting", "disconnected", "dissolved"] as const)(
    "adminControlFor：GM の状態が見えていない（%s）なら頼まない",
    (phase) => {
      expect(
        adminControlFor({ type: "dissolve" }, { phase, round: 0, gameId: null }, 1, "ja"),
      ).toBeNull();
    },
  );

  it("roomStatus：失敗が一番強く、次に交代の途中の段階", () => {
    const transfer = fakeTransfer();
    expect(roomStatus(undefined, false)).toBeNull();
    expect(roomStatus({ kind: "claim", transfer, fromEpoch: 1 }, false)).toBe("claiming");
    expect(roomStatus({ kind: "rejoin", gmPid: "b" }, false)).toBe("rejoining");
    expect(roomStatus({ kind: "claim", transfer, fromEpoch: 1 }, true)).toBe("claimFailed");
  });

  it("myLabel：GM は自分の名前、プレイヤーは GM の付けた表示名（無ければ名前）", () => {
    const players = [{ pid: "me", label: "わたし (2)" }];
    expect(myLabel(meOf({ role: "gm" }), players)).toBe("わたし");
    expect(myLabel(meOf({ role: "player" }), players)).toBe("わたし (2)");
    expect(myLabel(meOf({ role: "player" }), [])).toBe("わたし");
  });

  it("isHosting：GM と、自分で配信する管理者だけ", () => {
    expect(isHosting(meOf({ role: "gm" }))).toBe(true);
    expect(isHosting(meOf({ role: "admin", gmPid: "me" }))).toBe(true);
    expect(isHosting(meOf({ role: "admin", gmPid: "other" }))).toBe(false);
    expect(isHosting(meOf({ role: "player", gmPid: "me" }))).toBe(false);
  });

  it("photoCheckKey：picking で results がまだ無いラウンドだけ", () => {
    expect(photoCheckKey(undefined)).toBeNull();
    expect(photoCheckKey(gmStateOf({ phase: "picking", gameId: "g", round: 2 }))).toBe("g:2");
    expect(photoCheckKey(gmStateOf({ phase: "reveal", gameId: "g", round: 2 }))).toBeNull();
    expect(
      photoCheckKey(
        gmStateOf({
          phase: "picking",
          gameId: "g",
          round: 2,
          results: { gmPhotoUrl: "g", photos: [] },
        }),
      ),
    ).toBeNull();
  });

  it("canChangeLocale：ロビーとつないでいる間だけ", () => {
    expect(canChangeLocale("lobby")).toBe(true);
    expect(canChangeLocale("connecting")).toBe(true);
    expect(canChangeLocale("gmTurn")).toBe(false);
    expect(canChangeLocale("final")).toBe(false);
  });
});

describe("createRoomActions：GM", () => {
  it("start は新しい GameId で始める", () => {
    const gm = fakeGm(gmStateOf());
    const { d } = deps({ gm });
    createRoomActions(d).start();
    expect(gm.dispatch).toHaveBeenCalledWith({ type: "start", gameId: "game1" });
  });

  it("お題を撮ると、上げてからヒントを頼み、結果を GM に入れる", async () => {
    const gm = fakeGm(
      gmStateOf({ phase: "gmTurn", gameId: "g", round: 2, gameLocales: ["ja", "en"] }),
    );
    const { d } = deps({ gm });
    await createRoomActions(d).shutter(new Blob(["x"]));
    expect(d.uploadPhoto).toHaveBeenCalledWith(expect.anything(), expect.any(Blob), {
      gameId: "g",
      round: 2,
    });
    expect(d.api.requestHints).toHaveBeenCalledWith(CODE, "tok", "photo-key", ["ja", "en"]);
    expect(gm.dispatch.mock.calls.map((c) => c[0])).toEqual([
      { type: "gmPhotoUploaded", key: "photo-key" },
      { type: "hintsReady", hints: ["h1"], at: 1000 },
    ]);
  });

  it("gmTurn でなければお題を撮っても何もしない", async () => {
    const gm = fakeGm(gmStateOf({ phase: "hinting", gameId: "g" }));
    const { d } = deps({ gm });
    await createRoomActions(d).shutter(new Blob(["x"]));
    expect(d.uploadPhoto).not.toHaveBeenCalled();
    expect(gm.dispatch).not.toHaveBeenCalled();
  });

  it("ヒントの失敗は hintsFailed、retryHints は hintError のときだけ頼み直す", async () => {
    const gm = fakeGm(gmStateOf({ phase: "hintError", gmPhotoKey: "pk" }));
    const { d } = deps({ gm });
    vi.mocked(d.api.requestHints).mockResolvedValueOnce({ ok: false, reason: "failed" });
    await createRoomActions(d).retryHints();
    expect(gm.dispatch.mock.calls.map((c) => c[0])).toEqual([
      { type: "retryHints" },
      { type: "hintsFailed" },
    ]);

    const idle = fakeGm(gmStateOf({ phase: "lobby", gmPhotoKey: "pk" }));
    await createRoomActions(deps({ gm: idle }).d).retryHints();
    expect(idle.dispatch).not.toHaveBeenCalled();
  });

  it("beginHunt は今の時刻で、ほかの操作はそのまま GM に入れる", () => {
    const gm = fakeGm(gmStateOf());
    const a = createRoomActions(deps({ gm }).d);
    a.beginHunt();
    a.pickToggle("p1");
    a.tieToggle("p1");
    a.confirmPicks();
    a.nextRound();
    a.backToLobby();
    expect(gm.dispatch.mock.calls.map((c) => c[0])).toEqual([
      { type: "beginHunt", at: 1000 },
      { type: "togglePick", pid: "p1" },
      { type: "toggleTie", pid: "p1" },
      { type: "confirmPicks" },
      { type: "nextRound" },
      { type: "backToLobby" },
    ]);
  });

  it("transfer：交代のイベントを流してから引き継ぎを待って閉じ、保存を消して入り直しの段階にする", async () => {
    const gm = fakeGm(gmStateOf({ phase: "lobby" }));
    const order: string[] = [];
    gm.flush.mockImplementation(async () => void order.push("flush"));
    gm.handOver.mockImplementation(() => void order.push("handOver"));
    const { d } = deps({ gm });
    await createRoomActions(d).transfer("bob", true);
    expect(d.api.transfer).toHaveBeenCalledWith(CODE, "tok", "bob", true);
    expect(gm.dispatch).toHaveBeenCalledWith({
      type: "transferred",
      transfer: fakeTransfer({ to: "bob" }),
    });
    expect(order).toEqual(["flush", "handOver"]);
    expect(gm.handOver).toHaveBeenCalledWith(TRANSFER_LINGER_MS, TRANSFER_HANDOVER_MAX_MS);
    expect(d.forgetGm).toHaveBeenCalledWith(CODE);
    expect(patched(d).pending).toEqual({ kind: "rejoin", gmPid: "bob", retainAdmin: true });
  });

  it("transfer：交代証を待つ間にゲームを始めていたら、渡さずに GM を続ける", async () => {
    const gm = fakeGm(gmStateOf({ phase: "lobby" }));
    const { d } = deps({ gm });
    vi.mocked(d.api.transfer).mockImplementation(async () => {
      gm.state = gmStateOf({ phase: "gmTurn", round: 1 });
      return { body: { room: "R", from: "gm", to: "bob", iat: 0, exp: 0 }, sig: "s" };
    });
    await createRoomActions(d).transfer("bob");
    expect(gm.dispatch).not.toHaveBeenCalled();
    expect(gm.handOver).not.toHaveBeenCalled();
    expect(d.forgetGm).not.toHaveBeenCalled();
  });

  it("transfer はロビーの外では何もしない", async () => {
    const gm = fakeGm(gmStateOf({ phase: "gmTurn" }));
    const { d } = deps({ gm });
    await createRoomActions(d).transfer("bob");
    expect(d.api.transfer).not.toHaveBeenCalled();
  });

  it("dissolve：解散を流し、接続を少し残して部屋を閉じ、保存を消してトップへ", async () => {
    const gm = fakeGm(gmStateOf());
    const { d, log } = deps({ gm });
    await createRoomActions(d).dissolve();
    expect(gm.dispatch).toHaveBeenCalledWith({ type: "dissolve" });
    expect(gm.flush).toHaveBeenCalled();
    expect(d.setLinger).toHaveBeenCalledWith(DISSOLVE_LINGER_MS);
    expect(d.forgetGm).toHaveBeenCalledWith(CODE);
    expect(log).toEqual(["closeRoom", "exit"]);
  });

  it("dissolve：部屋を閉じられなくてもトップへ戻る", async () => {
    const gm = fakeGm(gmStateOf());
    const { d } = deps({ gm });
    vi.mocked(d.api.closeRoom).mockRejectedValueOnce(new Error("down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await createRoomActions(d).dissolve();
    expect(d.exit).toHaveBeenCalled();
    err.mockRestore();
  });

  it("GM の leave は解散", async () => {
    const gm = fakeGm(gmStateOf());
    const { d } = deps({ gm });
    await createRoomActions(d).leave();
    expect(gm.dispatch).toHaveBeenCalledWith({ type: "dissolve" });
    expect(d.exit).toHaveBeenCalled();
  });

  it("switchRole：保存した最新の資格で役割を変え、GM の参加証を入れ替える", async () => {
    const gm = fakeGm(gmStateOf());
    const { d } = deps({ gm });
    await createRoomActions(d).switchRole("admin");
    expect(d.api.switchHostRole).toHaveBeenCalledWith(CODE, "latest-tok", {
      name: "最新",
      pubkey: "pub",
      role: "admin",
    });
    expect(gm.changeRole).toHaveBeenCalledWith({
      roomToken: "t2",
      cert,
      role: "admin",
      name: "最新",
    });
    expect(patched(d)).toMatchObject({ role: "admin", gmPid: "me", roomToken: "t2" });
  });

  it("switchRole：ロビーの外や同じ役割では何もしない", async () => {
    const gm = fakeGm(gmStateOf());
    const a = createRoomActions(deps({ gm, view: viewOf({ phase: "gmTurn" }) }).d);
    await a.switchRole("admin");
    const b = deps({ gm });
    await createRoomActions(b.d).switchRole("gm");
    expect(b.d.api.switchHostRole).not.toHaveBeenCalled();
    expect(gm.changeRole).not.toHaveBeenCalled();
  });

  it("rename：参加証を取り直し、保存して、GM にも新しい名前を渡す", async () => {
    const gm = fakeGm(gmStateOf());
    const { d } = deps({ gm });
    await createRoomActions(d).rename("はるか");
    expect(d.api.rename).toHaveBeenCalledWith(CODE, "latest-tok", {
      name: "はるか",
      pubkey: "pub",
    });
    const next = { name: "はるか!", roomToken: "t3", cert: fakeCert({ name: "はるか!" }) };
    expect(patched(d)).toMatchObject(next);
    expect(d.saveLastName).toHaveBeenCalledWith("はるか!");
    expect(gm.rename).toHaveBeenCalledWith(next);
  });
});

describe("createRoomActions：プレイヤー", () => {
  const me = meOf({ role: "player" });

  it("写真を出す：ハッシュの shutter → アップロード → submit。出し直しでは shutter を送らない", async () => {
    const player = fakePlayer(viewOf({ phase: "playerTurn", round: 2, gameId: "g" }));
    const { d } = deps({ me, player });
    const a = createRoomActions(d);
    const blob = new Blob(["photo"]);
    await a.shutter(blob);
    await a.shutter(blob);
    expect(player.send.mock.calls.map((c) => c[0])).toEqual([
      { type: "shutter", round: 2, hash: "hash" },
      { type: "submit", round: 2, key: "photo-key" },
      { type: "submit", round: 2, key: "photo-key" },
    ]);
    expect(d.sha256Hex).toHaveBeenCalledTimes(1);
  });

  it("アップロードに失敗したら submit は送らず投げる（shutter は送り済みとして覚える）", async () => {
    const player = fakePlayer(viewOf({ phase: "playerTurn", round: 1, gameId: "g" }));
    const { d } = deps({ me, player });
    vi.mocked(d.uploadPhoto).mockRejectedValueOnce(new Error("net"));
    const blob = new Blob(["p"]);
    await expect(createRoomActions(d).shutter(blob)).rejects.toThrow("net");
    expect(player.send.mock.calls.map((c) => c[0].type)).toEqual(["shutter"]);
    expect(d.shuttered.has(blob)).toBe(true);
  });

  it("ゲームが始まっていなければ写真を出さない", async () => {
    const player = fakePlayer(viewOf({ phase: "lobby", gameId: null }));
    const { d } = deps({ me, player });
    await createRoomActions(d).shutter(new Blob(["p"]));
    expect(player.send).not.toHaveBeenCalled();
  });

  it("プレイヤーはゲームを操作できない", () => {
    const player = fakePlayer(viewOf({ phase: "lobby" }));
    const a = createRoomActions(deps({ me, player }).d);
    a.start();
    a.nextRound();
    a.backToLobby();
    expect(player.send).not.toHaveBeenCalled();
  });

  it("leave：GM に知らせ、接続を少し残してトップへ", async () => {
    const player = fakePlayer(viewOf({ phase: "lobby" }));
    const { d } = deps({ me, player });
    await createRoomActions(d).leave();
    expect(player.leave).toHaveBeenCalled();
    expect(d.setLinger).toHaveBeenCalledWith(LEAVE_LINGER_MS);
    expect(d.exit).toHaveBeenCalled();
  });

  it("setLocale：ロビーでは変えて GM に知らせ、ゲーム中は変えない", () => {
    const player = fakePlayer(viewOf({ phase: "lobby" }));
    const lobby = deps({ me, player });
    createRoomActions(lobby.d).setLocale("ko");
    expect(lobby.d.setUiLocale).toHaveBeenCalledWith("ko");
    expect(player.relocale).toHaveBeenCalled();

    const inGame = deps({
      me,
      player: fakePlayer(viewOf({ phase: "gmTurn" })),
      view: viewOf({ phase: "gmTurn" }),
    });
    createRoomActions(inGame.d).setLocale("ko");
    expect(inGame.d.setUiLocale).not.toHaveBeenCalled();
  });
});

describe("createRoomActions：管理者（GM ではない）", () => {
  const me = meOf({ role: "admin", gmPid: "gm" });

  it("start などは admin_control として GM に頼む（start には自分の言語を添える）", () => {
    const player = fakePlayer(viewOf({ phase: "lobby", round: 0, gameId: null }), 9);
    const a = createRoomActions(deps({ me, player }).d);
    a.start();
    a.pickToggle("x");
    expect(player.requestControl.mock.calls.map((c) => c[0])).toEqual([
      {
        type: "admin_control",
        epoch: 9,
        command: "start",
        phase: "lobby",
        round: 0,
        gameId: null,
        locale: "en",
      },
    ]);
  });

  it("GM になりたいときは becomeGm を頼む", async () => {
    const player = fakePlayer(viewOf({ phase: "lobby" }), 3);
    const { d } = deps({ me, player });
    await createRoomActions(d).switchRole("gm");
    expect(player.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "admin_control", command: "becomeGm", epoch: 3 }),
    );
    expect(player.flush).toHaveBeenCalled();
    expect(d.api.switchHostRole).not.toHaveBeenCalled();
  });

  it("dissolve：GM に頼み、届くのを待ってから部屋を閉じてトップへ", async () => {
    const player = fakePlayer(viewOf({ phase: "reveal", round: 1, gameId: "g" }));
    const { d, log } = deps({ me, player });
    await createRoomActions(d).dissolve();
    expect(player.requestControl).toHaveBeenCalledWith(
      expect.objectContaining({ command: "dissolve" }),
    );
    expect(player.flush).toHaveBeenCalled();
    expect(log).toEqual([`sleep ${DISSOLVE_LINGER_MS}`, "closeRoom", "exit"]);
    expect(d.forgetGm).not.toHaveBeenCalled();
  });
});
