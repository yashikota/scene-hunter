import { once } from "node:events";
import { MessageChannel, Worker } from "node:worker_threads";
import { GmEngine } from "../../src/client/game/gmEngine";
import { snapshotOf } from "../../src/client/game/gmMachine";
import type { KeyValueStorage } from "../../src/client/game/gmPersist";
import { issueCert, type CertBody } from "../../src/shared/cert";
import { exportPublicKey, generateKeyPair } from "../../src/shared/crypto";
import { EnvelopeVerifier } from "../../src/shared/envelope";
import type { PlayerEventBody } from "../../src/client/game/playerEngine";
import { meOf, portConnector, ROOM } from "./device";
import type {
  FromWorker,
  Identity,
  ToPlayers,
  ToRelay,
  Traffic,
  ViewSummary,
  WorkerInit,
} from "./messages";

// 負荷テストの部屋：メモリの Relay に、本物の GmEngine と大勢の PlayerEngine を実時間でつなぐ。
// DST（tests/dst）と違い、届く順番を並べ替えず、時計も本物にする。
// 本番では GM の端末、Relay、プレイヤーの端末は別々の機械なので、ここでも別々のスレッドで動かす
// （このスレッドが GM。1 つのスレッドに全員を詰めると、全員分の計算が GM と Relay を待たせ、
// 待たされた端末が入り直してさらに重くなり、本番では起きない遅れを測ってしまう）。
// それでもプレイヤーは PLAYER_THREADS 個のスレッドに同居するので、かかった時間は本番より長めに出る（上限の目安）。

const PLAYER_THREADS = 2;
const encoder = new TextEncoder();
/** 9 文字の全角。番号の 3 桁と合わせて NAME_MAX（12）文字になる。 */
const LONG_NAME = "まちかどのたんてい";

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

export class LoadRoom {
  gm!: GmEngine;
  /** Relay と端末のスレッドの全部。 */
  readonly #threads: Worker[] = [];
  /** 端末ごとの、いちばん新しい画面の様子。 */
  readonly views = new Map<string, ViewSummary>();
  /** GM が away にしたことのある pid（負荷で ping の処理が遅れた印）。 */
  readonly everAway = new Set<string>();
  #server!: CryptoKeyPair;
  #relay!: Worker;
  readonly #players: { worker: Worker; pids: Set<string> }[] = [];
  /** スレッドの中で投げられた例外。until で投げ直す。 */
  #failure: Error | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;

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

  async #spawn(init: WorkerInit): Promise<Worker> {
    const worker = new Worker(new URL("./worker.ts", import.meta.url));
    this.#threads.push(worker);
    worker.on("error", (e) => (this.#failure ??= e instanceof Error ? e : new Error(String(e))));
    worker.on("message", (m: FromWorker) => {
      if (m.type !== "views") return;
      for (const [pid, view] of Object.entries(m.views)) this.views.set(pid, view);
    });
    worker.postMessage(init, init.role === "relay" ? init.ports : [init.relay]);
    await once(worker, "message"); // ready
    return worker;
  }

  /** 鍵と参加証を作り、Relay と端末のスレッドを立てて（時間に数えない）、GM を始める。 */
  async setup(players: number): Promise<string[]> {
    this.#server = await generateKeyPair();
    const serverPub = await exportPublicKey(this.#server.publicKey);
    const gmId = await this.#identity(crypto.randomUUID(), "gm", "GM");
    // 本番と同じく pid は UUID、名前は上限（NAME_MAX）いっぱいの全角にする（一覧の大きさを本番の最悪に合わせる）
    const ids = await Promise.all(
      Array.from({ length: players }, (_, i) =>
        this.#identity(crypto.randomUUID(), "player", `${LONG_NAME}${String(i).padStart(3, "0")}`),
      ),
    );
    const gmLine = new MessageChannel();
    const lines = Array.from({ length: PLAYER_THREADS }, () => new MessageChannel());
    this.#relay = await this.#spawn({
      role: "relay",
      ports: [gmLine.port1, ...lines.map((l) => l.port1)],
    });
    await Promise.all(
      lines.map(async ({ port2: relay }, t) => {
        const mine = ids.filter((_, i) => i % PLAYER_THREADS === t);
        const worker = await this.#spawn({
          role: "players",
          relay,
          ids: mine,
          gmPid: gmId.pid,
          serverPub,
        });
        this.#players.push({ worker, pids: new Set(mine.map((id) => id.pid)) });
      }),
    );
    this.gm = new GmEngine(meOf(gmId, "gm", gmId.pid), {
      connector: portConnector(gmLine.port2, "gm"),
      verifier: new EnvelopeVerifier(serverPub, ROOM, () => Math.floor(Date.now() / 1000)),
      privateKey: gmId.kp.privateKey,
      now: () => Date.now(),
      storage: memoryStorage(),
    });
    this.gm.start();
    this.#timer = setInterval(() => {
      for (const [pid, p] of Object.entries(this.gm.state.players))
        if (p.away) this.everAway.add(pid);
    }, 100);
    return ids.map((id) => id.pid);
  }

  #tellPlayers(worker: Worker, m: ToPlayers): void {
    worker.postMessage(m, []);
  }

  /** 全員の端末を同時に開く（部屋に入る）。 */
  joinAll(): void {
    for (const { worker } of this.#players) this.#tellPlayers(worker, { type: "join" });
  }

  /** 全員の端末から、それぞれの操作を同時に送る。 */
  sendAll(bodiesOf: (pid: string) => PlayerEventBody[]): void {
    for (const { worker, pids } of this.#players)
      this.#tellPlayers(worker, {
        type: "send",
        bodies: Object.fromEntries([...pids].map((pid) => [pid, bodiesOf(pid)])),
      });
  }

  /** cond が成り立つまで待ち、かかったミリ秒を返す。timeoutMs を過ぎたら投げる。 */
  async until(cond: () => boolean, what: string, timeoutMs: number): Promise<number> {
    const t0 = performance.now();
    while (!cond()) {
      if (this.#failure) throw this.#failure;
      if (performance.now() - t0 > timeoutMs)
        throw new Error(`${what}：${timeoutMs}ms のうちに揃わなかった（${this.#lagging()}）`);
      await new Promise((r) => setTimeout(r, 20));
    }
    return Math.round(performance.now() - t0);
  }

  #lagging(): string {
    const views = [...this.views].map(([pid, v]) => `${pid}:${v.phase}`);
    return `GM ${this.gm.state.phase}、${views.slice(0, 5).join(" ")}…`;
  }

  /** いまの GM のスナップショットを JSON にしたときのバイト数（署名と参加証を除く本体）。 */
  snapshotBytes(): number {
    return encoder.encode(JSON.stringify(snapshotOf(this.gm.state, Date.now()))).byteLength;
  }

  async #askRelay(m: ToRelay): Promise<FromWorker> {
    const answer = new Promise<FromWorker>((r) =>
      this.#relay.once("message", (reply: FromWorker) => r(reply)),
    );
    this.#relay.postMessage(m, []);
    return answer;
  }

  /** 前に resetTraffic してからの、端末ごとの（Relay で数えた）やり取り。 */
  async traffic(): Promise<Map<string, Traffic>> {
    const m = await this.#askRelay({ type: "traffic" });
    if (m.type !== "traffic") throw new Error(`Relay のスレッドの返事が違う：${m.type}`);
    return m.traffic;
  }

  /** 端末ごとのやり取りをリセットする（段階ごとに測る）。 */
  async resetTraffic(): Promise<void> {
    await this.#askRelay({ type: "reset" });
  }

  async close(): Promise<void> {
    clearInterval(this.#timer);
    this.gm.close();
    await Promise.all(this.#threads.map((w) => w.terminate()));
  }
}
