import { GmEngine } from "../../src/client/game/gmEngine";
import { snapshotOf } from "../../src/client/game/gmMachine";
import type { KeyValueStorage } from "../../src/client/game/gmPersist";
import type { Me } from "../../src/client/game/membership";
import { PlayerEngine } from "../../src/client/game/playerEngine";
import { issueCert, type Cert, type CertBody } from "../../src/shared/cert";
import { exportPublicKey, generateKeyPair } from "../../src/shared/crypto";
import { EnvelopeVerifier } from "../../src/shared/envelope";
import { MemRelay } from "../dst/memRelay";

// 負荷テストの部屋：メモリの Relay に、本物の GmEngine と大勢の PlayerEngine を実時間でつなぐ。
// DST（tests/dst）と違い、届く順番を並べ替えず、時計も本物にする。届けるのは setImmediate の順（ストリームごとの順番は保つ）。
// 1 つのプロセスに GM と全員の端末と Relay が同居するので、かかった時間は本番の 1 台の端末より長めに出る（上限の目安）。

export const ROOM = "123456";
const encoder = new TextEncoder();
/** 9 文字の全角。番号の 3 桁と合わせて NAME_MAX（12）文字になる。 */
const LONG_NAME = "まちかどのたんてい";

interface Identity {
  pid: string;
  kp: CryptoKeyPair;
  cert: Cert;
}

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

/** 接続ごとの、Relay との間でやり取りしたバイト数。 */
export interface Traffic {
  /** Relay からこの端末へ。 */
  down: number;
  /** この端末から Relay へ。 */
  up: number;
}

/** channel の名前（`{label}#{n}/{c|s}{>|<}{id}`）から、どの端末が受け取ったバイトかを決める。 */
function attribute(channel: string): { label: string; dir: keyof Traffic } | null {
  const m = /^(.+)#\d+\/([cs])([<>])/u.exec(channel);
  if (!m) return null;
  const [, label = "", side, arrow] = m;
  // c> と s< はクライアントが書いたもの、c< と s> は Relay が書いたもの
  const byClient = (side === "c") === (arrow === ">");
  return { label, dir: byClient ? "up" : "down" };
}

export class LoadRoom {
  readonly relay: MemRelay;
  readonly traffic = new Map<string, Traffic>();
  gm!: GmEngine;
  readonly players = new Map<string, PlayerEngine>();
  /** GM が away にしたことのある pid（負荷で ping の処理が遅れた印）。 */
  readonly everAway = new Set<string>();
  #server!: CryptoKeyPair;
  #serverPub!: string;
  readonly #ids = new Map<string, Identity>();
  #gmId!: Identity;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    this.relay = new MemRelay(
      (_channel, fn) => void setImmediate(fn),
      (channel, bytes) => {
        const a = attribute(channel);
        if (!a) return;
        let t = this.traffic.get(a.label);
        if (!t) this.traffic.set(a.label, (t = { down: 0, up: 0 }));
        t[a.dir] += bytes;
      },
    );
  }

  async #identity(pid: string, role: CertBody["role"], name = pid): Promise<Identity> {
    const kp = await generateKeyPair();
    const now = Math.floor(Date.now() / 1000);
    const cert = await issueCert(this.#server.privateKey, {
      room: ROOM,
      pid,
      name,
      role,
      pubkey: await exportPublicKey(kp.publicKey),
      iat: now,
      exp: now + 3600,
    });
    return { pid, kp, cert };
  }

  #verifier(): EnvelopeVerifier {
    return new EnvelopeVerifier(this.#serverPub, ROOM, () => Math.floor(Date.now() / 1000));
  }

  #me(id: Identity, role: Me["role"]): Me {
    return {
      code: ROOM,
      pid: id.pid,
      name: id.cert.body.name,
      role,
      roomToken: "t",
      cert: id.cert,
      privateKey: "",
      pubkey: id.cert.body.pubkey,
      moqUrl: "https://relay.test/",
      locale: "ja",
      rounds: 1,
      limitSec: 180,
      seq: 0,
      gmPid: this.#gmId.pid,
    };
  }

  /** 鍵と参加証を作り（時間に数えない）、GM を始める。 */
  async setup(players: number): Promise<string[]> {
    this.#server = await generateKeyPair();
    this.#serverPub = await exportPublicKey(this.#server.publicKey);
    this.#gmId = await this.#identity(crypto.randomUUID(), "gm", "GM");
    // 本番と同じく pid は UUID、名前は上限（NAME_MAX）いっぱいの全角にする（一覧の大きさを本番の最悪に合わせる）
    const pids = Array.from({ length: players }, () => crypto.randomUUID());
    const ids = await Promise.all(
      pids.map((pid, i) =>
        this.#identity(pid, "player", `${LONG_NAME}${String(i).padStart(3, "0")}`),
      ),
    );
    for (const id of ids) this.#ids.set(id.pid, id);
    this.gm = new GmEngine(this.#me(this.#gmId, "gm"), {
      connector: this.relay.connectorFor("gm"),
      verifier: this.#verifier(),
      privateKey: this.#gmId.kp.privateKey,
      now: () => Date.now(),
      storage: memoryStorage(),
    });
    this.gm.start();
    this.#timer = setInterval(() => {
      for (const [pid, p] of Object.entries(this.gm.state.players))
        if (p.away) this.everAway.add(pid);
    }, 100);
    return pids;
  }

  /** プレイヤーの端末を開く（部屋に入る）。 */
  join(pid: string): PlayerEngine {
    const id = this.#ids.get(pid);
    if (!id) throw new Error(`${pid} の参加証が無い`);
    const p = new PlayerEngine(this.#me(id, "player"), {
      connector: this.relay.connectorFor(pid),
      verifier: this.#verifier(),
      privateKey: id.kp.privateKey,
      serverPub: this.#serverPub,
      now: () => Date.now(),
      saveSeq: () => {},
      saveGmPid: () => {},
      onTransferToMe: () => {},
    });
    this.players.set(pid, p);
    p.start();
    return p;
  }

  /** cond が成り立つまで待ち、かかったミリ秒を返す。timeoutMs を過ぎたら投げる。 */
  async until(cond: () => boolean, what: string, timeoutMs: number): Promise<number> {
    const t0 = performance.now();
    while (!cond()) {
      if (performance.now() - t0 > timeoutMs)
        throw new Error(`${what}：${timeoutMs}ms のうちに揃わなかった（${this.#lagging()}）`);
      await new Promise((r) => setTimeout(r, 20));
    }
    return Math.round(performance.now() - t0);
  }

  #lagging(): string {
    const views = [...this.players.entries()].map(([pid, p]) => `${pid}:${p.view.phase}`);
    return `GM ${this.gm.state.phase}、${views.slice(0, 5).join(" ")}…`;
  }

  /** いまの GM のスナップショットを JSON にしたときのバイト数（署名と参加証を除く本体）。 */
  snapshotBytes(): number {
    return encoder.encode(JSON.stringify(snapshotOf(this.gm.state, Date.now()))).byteLength;
  }

  /** 端末ごとのやり取りをリセットする（段階ごとに測る）。 */
  resetTraffic(): void {
    this.traffic.clear();
  }

  close(): void {
    clearInterval(this.#timer);
    this.gm.close();
    for (const p of this.players.values()) p.close();
    this.relay.close();
  }
}
