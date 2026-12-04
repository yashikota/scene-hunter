import { describe, expect, it, vi } from "vite-plus/test";
import { GmEngine } from "../../src/client/game/gmEngine";
import { initialGmState } from "../../src/client/game/gmMachine";
import {
  forgetGm,
  loadGm,
  loadLink,
  saveGm,
  saveLink,
  type KeyValueStorage,
} from "../../src/client/game/gmPersist";
import { becomeAdminUntilDone } from "../../src/client/game/membership";
import { FakeRelay } from "./fakeMoq";
import { makeIdentities } from "./moqKeys";
import { fakeCert, makeMe } from "./support/fixtures";
import { gmLinkKey } from "../../src/client/storageKeys";

const ROOM = "123456";

function memoryStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const state = () =>
  initialGmState({ room: ROOM, gmPid: "gm", locale: "ja", rounds: 3, limitSec: 180 });

describe("gmPersist（保存先を差し替える）", () => {
  it("状態と epoch を渡した保存先に往復させ、forgetGm で両方消す", () => {
    const st = memoryStorage();
    saveGm(ROOM, state(), st);
    saveLink(ROOM, { epoch: 3, eventSeq: 10, snapshotSeq: 4 }, st);
    expect(loadGm(ROOM, st)).toEqual(state());
    expect(loadLink(ROOM, st)).toEqual({ epoch: 3, eventSeq: 10, snapshotSeq: 4 });
    forgetGm(ROOM, st);
    expect(st.map.size).toBe(0);
  });

  it("localStorage の無い環境でも、既定の保存先で止まらない", () => {
    expect(globalThis.localStorage).toBeUndefined();
    expect(() => saveGm(ROOM, state())).not.toThrow();
    expect(loadGm(ROOM)).toBeNull();
    expect(loadLink(ROOM)).toEqual({ epoch: 0, eventSeq: -1, snapshotSeq: -1 });
  });

  it("壊れた epoch の保存は最初から", () => {
    const st = memoryStorage();
    st.setItem(gmLinkKey(ROOM), JSON.stringify({ epoch: "x" }));
    expect(loadLink(ROOM, st)).toEqual({ epoch: 0, eventSeq: -1, snapshotSeq: -1 });
    st.setItem(gmLinkKey(ROOM), "{");
    expect(loadLink(ROOM, st)).toEqual({ epoch: 0, eventSeq: -1, snapshotSeq: -1 });
  });

  it("保存先が例外を投げても止まらない", () => {
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(() => saveLink(ROOM, { epoch: 1, eventSeq: 0, snapshotSeq: 0 }, broken)).not.toThrow();
    expect(loadGm(ROOM, broken)).toBeNull();
    expect(() => forgetGm(ROOM, broken)).not.toThrow();
  });

  it("GmEngine は渡した保存先から状態を戻す", async () => {
    const st = memoryStorage();
    saveGm(ROOM, { ...state(), rounds: 5 }, st);
    const keys = await makeIdentities();
    const gmId = await keys.mk("gm", "gm");
    const me = makeMe({ pid: "gm", role: "gm", cert: gmId.cert, rounds: 3, limitSec: 180 });
    const gm = new GmEngine(me, {
      connector: new FakeRelay().connector,
      verifier: keys.verifier(),
      privateKey: gmId.kp.privateKey,
      now: () => 0,
      storage: st,
    });
    expect(gm.state.rounds).toBe(5);
  });

  it("GmEngine.currentView は知らせるまで同じものを返し、変わったら作り直す", async () => {
    const keys = await makeIdentities();
    const gmId = await keys.mk("gm", "gm");
    const gm = new GmEngine(makeMe({ pid: "gm", role: "gm", cert: gmId.cert }), {
      connector: new FakeRelay().connector,
      verifier: keys.verifier(),
      privateKey: gmId.kp.privateKey,
      now: () => 0,
      storage: memoryStorage(),
    });
    const first = gm.currentView();
    expect(gm.currentView()).toBe(first);
    gm.dispatch({ type: "playerJoined", pid: "a", name: "a", at: 0 });
    const next = gm.currentView();
    expect(next).not.toBe(first);
    expect(next.players.map((p) => p.pid)).toContain("a");
  });
});

describe("becomeAdminUntilDone", () => {
  const me = makeMe({ roomToken: "t0", name: "a", pubkey: "pk", role: "gm" });
  const ok = { roomToken: "t1", cert: fakeCert() };
  const err = (status: number) => Object.assign(new Error(`http ${status}`), { status });

  it("401 の間は待ってやり直し、通ったら管理者になる（毎回、最新の資格で頼む）", async () => {
    const tokens: string[] = [];
    let n = 0;
    const becomeAdmin = vi.fn(async (_c: string, token: string) => {
      tokens.push(token);
      if (n++ < 2) throw err(401);
      return ok;
    });
    const sleep = vi.fn(async () => {});
    const r = await becomeAdminUntilDone(me, {
      becomeAdmin,
      sleep,
      latest: () => ({ ...me, roomToken: `t${n}` }),
    });
    expect(r).toMatchObject({ role: "admin", roomToken: "t1", pending: undefined });
    expect(tokens).toEqual(["t0", "t1", "t2"]);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  it("401 以外の失敗は投げる", async () => {
    await expect(
      becomeAdminUntilDone(me, {
        becomeAdmin: async () => {
          throw err(404);
        },
        sleep: async () => {},
      }),
    ).rejects.toThrow("http 404");
  });

  it("止められたら null", async () => {
    let stop = false;
    const r = await becomeAdminUntilDone(me, {
      becomeAdmin: async () => {
        throw err(401);
      },
      sleep: async () => void (stop = true),
      stopped: () => stop,
    });
    expect(r).toBeNull();
  });
});
