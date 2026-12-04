import { GmEngine } from "../../src/client/game/gmEngine";
import type { KeyValueStorage } from "../../src/client/game/gmPersist";
import type { Me } from "../../src/client/game/membership";
import { PlayerEngine } from "../../src/client/game/playerEngine";
import type { Cert } from "../../src/shared/cert";
import { makeIdentities, ROOM } from "../unit/moqKeys";
import { MemRelay } from "./memRelay";
import type { Sim } from "./sim";

// DST の部屋：メモリの Relay に、本物の GmEngine と PlayerEngine をつなぐ（画面と HTTP は通さない）。

type Identity = Awaited<ReturnType<Awaited<ReturnType<typeof makeIdentities>>["mk"]>>;

const meOf = (id: Identity, role: "gm" | "player", rounds: number): Me => ({
  code: ROOM,
  pid: id.cert.body.pid,
  name: id.cert.body.name,
  role,
  roomToken: "t",
  cert: id.cert as Cert,
  privateKey: "",
  pubkey: id.cert.body.pubkey,
  moqUrl: "https://relay.test/",
  locale: "ja",
  rounds,
  limitSec: 60,
  seq: 0,
  gmPid: "gm",
});

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

export async function makeRoom(sim: Sim, opts: { players: string[]; rounds?: number }) {
  const rounds = opts.rounds ?? 1;
  const relay = new MemRelay(sim.deliver);
  const { keys, gmId, ids } = await sim.drive(
    (async () => {
      const keys = await makeIdentities();
      const gmId = await keys.mk("gm", "gm");
      const ids = new Map<string, Identity>();
      for (const pid of opts.players) ids.set(pid, await keys.mk(pid, "player"));
      return { keys, gmId, ids };
    })(),
    "鍵と参加証を作る",
  );
  const now = () => Date.now();
  // 参加証の有効期限（1000〜2000 秒）の中に時計を置く
  const verifier = () => keys.verifier();

  const gm = new GmEngine(meOf(gmId, "gm", rounds), {
    connector: relay.connector,
    verifier: verifier(),
    privateKey: gmId.kp.privateKey,
    now,
    storage: memoryStorage(),
  });
  const players = new Map<string, PlayerEngine>();
  const startPlayer = (pid: string) => {
    const id = ids.get(pid)!;
    const p = new PlayerEngine(meOf(id, "player", rounds), {
      connector: relay.connector,
      verifier: verifier(),
      privateKey: id.kp.privateKey,
      serverPub: keys.serverPub,
      now,
      saveSeq: () => {},
      saveGmPid: () => {},
      onTransferToMe: () => {},
    });
    players.set(pid, p);
    p.start();
    return p;
  };
  const close = () => {
    gm.close();
    for (const p of players.values()) p.close();
    relay.close();
  };
  return { relay, gm, players, startPlayer, close };
}
