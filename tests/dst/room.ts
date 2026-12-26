import { expect } from "vite-plus/test";
import { GmEngine } from "../../src/client/game/gmEngine";
import { TRANSFER_HANDOVER_MAX_MS, TRANSFER_LINGER_MS } from "../../src/client/game/roomActions";
import type { GmState } from "../../src/client/game/gmMachine";
import type { KeyValueStorage } from "../../src/client/game/gmPersist";
import type { Me } from "../../src/client/game/membership";
import { PlayerEngine } from "../../src/client/game/playerEngine";
import type { PlayerView } from "../../src/client/game/playerView";
import {
  issueCert,
  issueTransfer,
  type Cert,
  type CertBody,
  type TransferCert,
} from "../../src/shared/cert";
import { exportPublicKey, generateKeyPair } from "../../src/shared/crypto";
import { EnvelopeVerifier } from "../../src/shared/envelope";
import { ROOM } from "../unit/moqKeys";
import { MemRelay } from "./memRelay";
import { Sim } from "./sim";

// DST の部屋。本物の GmEngine と PlayerEngine をメモリの Relay につなぎ、
// - 自動で遊ぶ GM とプレイヤー（autopilot）が、画面の人と同じ操作をシードで決めた間合いで行い
// - 障害（回線断、分断、再読み込み、出入り、GM の落ち、GM の交代、改名など）をシードで決めて差し込み
// - 毎歩、壊れてはいけないこと（不変条件）を確かめ
// - 最後に障害を止めて、生きている全員の画面が GM と同じになる（収束する）ことを確かめる。

export interface Profile {
  /** 名前（テストの名前と失敗のメッセージに出す）。 */
  name: string;
  /** 最初からいるプレイヤーの数。 */
  players: number;
  rounds: number;
  /** 何ゲーム遊ぶか（最終結果の後にロビーへ戻って次のゲームを始める）。 */
  games: number;
  /** 障害ごとの、1 歩あたりの起きやすさ。 */
  faults: Partial<Record<FaultKind, number>>;
  /** 障害の回数の上限（全部合わせて）。 */
  maxFaults: number;
  /** プレイヤーが時間内に出さない確からしさ。 */
  skipSubmit?: number;
  /** 出した後に撮り直して出し直す確からしさ。 */
  resubmit?: number;
  /** ヒントの生成が失敗する確からしさ。 */
  hintFail?: number;
  /** 写真の確かめで不正と判定される確からしさ。 */
  invalidPhoto?: number;
  /** 最後に GM が部屋を解散する。 */
  dissolveAtEnd?: boolean;
  /** 全員の名前を同じにする（「(2)」の付け方を確かめる）。 */
  sameNames?: boolean;
}

const FAULT_KINDS = [
  "sever", // 回線が切れる（つなぎ直す）
  "partition", // しばらく届かない（数秒から数十秒）
  "playerReload", // プレイヤーが再読み込みする
  "playerLeave", // プレイヤーが部屋を出る
  "lateJoin", // 新しい人が途中から入る
  "away", // タブを閉じかけて away を送り、しばらくして戻る
  "rename", // ロビーで名前を変える
  "relocale", // ロビーで言語を変える
  "gmReload", // GM が再読み込みする（状態は保存から戻る）
  "transfer", // ロビーで GM を誰かに渡す
] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];
const isFaultKind = (x: string): x is FaultKind => FAULT_KINDS.some((k) => k === x);

const LOCALES = ["ja", "en", "ko", "fr"] as const;

interface Identity {
  pid: string;
  kp: CryptoKeyPair;
  cert: Cert;
}

interface PlayerSlot {
  pid: string;
  id: Identity;
  engine: PlayerEngine | null;
  /** 次に使う seq（再読み込みで引き継ぐ）。 */
  seq: number;
  /** 従う GM（交代で変わる。再読み込みで引き継ぐ）。 */
  gmPid: string;
  left: boolean;
  /** autopilot の、このラウンドの出す予定。 */
  plan: Map<string, { at: number; skip: boolean; resubmitAt?: number; done: number }>;
  locale: (typeof LOCALES)[number];
}

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const PHASE_RANK: Record<string, number> = {
  lobby: 0,
  gmTurn: 1,
  hinting: 2,
  hintError: 2,
  hintReady: 3,
  playerTurn: 4,
  picking: 5,
  reveal: 6,
  final: 7,
};

export class Room {
  readonly sim: Sim;
  readonly relay: MemRelay;
  readonly profile: Profile;
  readonly slots = new Map<string, PlayerSlot>();
  gm!: GmEngine;
  gmId!: Identity;
  gmMe!: Me;
  gmStorage = memoryStorage();
  /** 今までに入った人の pid（画面に出てよい pid）。 */
  readonly known = new Set<string>();
  readonly log: string[] = [];
  #server!: CryptoKeyPair;
  #serverPub!: string;
  #faults = 0;
  #faultsOn = true;
  #nextPid = 0;
  #gamesStarted = 0;
  /** GM の autopilot が次に動く時刻（状態ごと）。 */
  #gmPlan = new Map<string, number>();
  /** プレイヤーごとの、前に見た画面（不変条件：戻らない）。 */
  #lastSeen = new Map<
    string,
    { gameId: string | null; round: number; rank: number; dissolved: boolean }
  >();
  #pendingTransfer: { to: string; transfer: TransferCert; fromEpoch: number } | null = null;
  #transferring = false;
  #dissolved = false;

  constructor(seed: number, profile: Profile) {
    this.sim = new Sim({ seed });
    this.profile = profile;
    this.sim.install();
    this.relay = new MemRelay(this.sim.deliver);
  }

  get rng() {
    return this.sim.rng;
  }

  note(s: string): void {
    this.log.push(`${Date.now()} ${s}`);
    this.sim.trace.push(`# ${s}`);
  }

  // ---- 準備 ----

  async #identity(pid: string, role: CertBody["role"], name = pid): Promise<Identity> {
    const kp = await generateKeyPair();
    const cert = await issueCert(this.#server.privateKey, {
      room: ROOM,
      pid,
      name,
      role,
      pubkey: await exportPublicKey(kp.publicKey),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 100_000,
    });
    return { pid, kp, cert };
  }

  #verifier(): EnvelopeVerifier {
    return new EnvelopeVerifier(this.#serverPub, ROOM, () => Math.floor(Date.now() / 1000));
  }

  #meOf(id: Identity, role: Me["role"], gmPid: string, seq = 0, locale: Me["locale"] = "ja"): Me {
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
      locale,
      rounds: this.profile.rounds,
      limitSec: 60,
      seq,
      gmPid,
    };
  }

  async setup(): Promise<void> {
    await this.sim.drive(
      (async () => {
        this.#server = await generateKeyPair();
        this.#serverPub = await exportPublicKey(this.#server.publicKey);
        this.gmId = await this.#identity("gm", "gm");
      })(),
      "サーバーの鍵と GM の参加証を作る",
    );
    this.gmMe = this.#meOf(this.gmId, "gm", "gm");
    this.#startGm(0);
    for (let i = 0; i < this.profile.players; i++) await this.join();
  }

  #startGm(minEpoch: number): void {
    this.gm = new GmEngine(this.gmMe, {
      connector: this.relay.connector,
      verifier: this.#verifier(),
      privateKey: this.gmId.kp.privateKey,
      now: () => Date.now(),
      storage: this.gmStorage,
      newGameId: () => `g${this.#gamesStarted}`,
    });
    this.gm.start(minEpoch);
    this.known.add(this.gmMe.pid);
  }

  /** 新しい人が入る。 */
  async join(): Promise<string> {
    const pid = `p${this.#nextPid++}`;
    const name = this.profile.sameNames ? "はるか" : pid;
    const id = await this.sim.drive(this.#identity(pid, "player", name), `${pid} の参加証`);
    const slot: PlayerSlot = {
      pid,
      id,
      engine: null,
      seq: 0,
      gmPid: this.gmMe.pid,
      left: false,
      plan: new Map(),
      locale: this.rng.pick(LOCALES),
    };
    this.slots.set(pid, slot);
    this.known.add(pid);
    this.#startPlayer(slot);
    this.note(`join ${pid}`);
    return pid;
  }

  #startPlayer(slot: PlayerSlot): void {
    const p: PlayerEngine = new PlayerEngine(
      this.#meOf(slot.id, "player", slot.gmPid, slot.seq, slot.locale),
      {
        connector: this.relay.connector,
        verifier: this.#verifier(),
        privateKey: slot.id.kp.privateKey,
        serverPub: this.#serverPub,
        now: () => Date.now(),
        uiLocale: () => slot.locale,
        saveSeq: (n) => void (slot.seq = n),
        saveGmPid: (gmPid) => void (slot.gmPid = gmPid),
        onTransferToMe: (transfer) => {
          this.note(`${slot.pid} が交代証を受け取った`);
          if (!this.#pendingTransfer)
            this.#pendingTransfer = { to: slot.pid, transfer, fromEpoch: p.epoch };
        },
      },
    );
    slot.engine = p;
    p.start();
  }

  get live(): PlayerSlot[] {
    return [...this.slots.values()].filter((s) => !s.left && s.engine);
  }

  // ---- 障害 ----

  /** 障害を止める（収束を確かめる前に呼ぶ）。分断も解く。 */
  heal(): void {
    this.#faultsOn = false;
    this.sim.releaseHolds();
  }

  async #maybeFault(): Promise<void> {
    if (!this.#faultsOn || this.#faults >= this.profile.maxFaults || this.#dissolved) return;
    for (const [kind, p] of Object.entries(this.profile.faults)) {
      if (!isFaultKind(kind) || p === undefined || !this.rng.chance(p)) continue;
      if (await this.#fault(kind)) this.#faults++;
      return;
    }
  }

  #pick<T>(xs: T[]): T | undefined {
    return xs.length === 0 ? undefined : this.rng.pick(xs);
  }

  async #fault(kind: FaultKind): Promise<boolean> {
    const phase = this.gm.state.phase;
    switch (kind) {
      case "sever": {
        const l = this.#pick(this.relay.links.filter((x) => !x.isClosed));
        if (!l) return false;
        this.note(`sever ${l.name}`);
        l.sever();
        return true;
      }
      case "partition": {
        const l = this.#pick(this.relay.links.filter((x) => !x.isClosed));
        if (!l) return false;
        const ms = 1000 + this.rng.int(30_000);
        this.note(`partition ${l.name} ${ms}ms`);
        this.sim.hold(l.name.split("/")[0] + "/", Date.now() + ms);
        return true;
      }
      case "playerReload": {
        const s = this.#pick(this.live);
        if (!s) return false;
        this.note(`reload ${s.pid}`);
        s.engine!.close();
        this.#startPlayer(s);
        return true;
      }
      case "playerLeave": {
        // 2 人は残す（ゲームを続けられるように）
        if (this.live.length <= 2) return false;
        const s = this.#pick(this.live)!;
        this.note(`leave ${s.pid}`);
        s.engine!.leave();
        s.left = true;
        const e = s.engine!;
        setTimeout(() => e.close(), 3000);
        return true;
      }
      case "lateJoin": {
        if (this.slots.size >= this.profile.players + 3) return false;
        await this.join();
        return true;
      }
      case "away": {
        const s = this.#pick(this.live);
        if (!s) return false;
        this.note(`away ${s.pid}`);
        s.engine!.send({ type: "away" });
        const e = s.engine!;
        setTimeout(() => e === s.engine && e.send({ type: "ping" }), 2000 + this.rng.int(10_000));
        return true;
      }
      case "rename": {
        if (phase !== "lobby") return false;
        const s = this.#pick(this.live);
        if (!s) return false;
        const name =
          this.profile.sameNames && this.rng.chance(0.5)
            ? "はるか"
            : `${s.pid}-${this.rng.int(100)}`;
        const cert = await this.sim.drive(
          issueCert(this.#server.privateKey, {
            ...s.id.cert.body,
            name,
            iat: Math.floor(Date.now() / 1000),
          }),
          "改名の参加証",
        );
        s.id = { ...s.id, cert };
        this.note(`rename ${s.pid} → ${name}`);
        s.engine!.rename({ name, cert });
        return true;
      }
      case "relocale": {
        if (phase !== "lobby") return false;
        const s = this.#pick(this.live);
        if (!s) return false;
        s.locale = this.rng.pick(LOCALES);
        this.note(`relocale ${s.pid} → ${s.locale}`);
        s.engine!.relocale();
        return true;
      }
      case "gmReload": {
        if (this.#transferring) return false;
        this.note("gm reload");
        const floor = this.gm.epoch;
        this.gm.close();
        this.#startGm(0);
        expect(this.gm.epoch).toBeGreaterThan(floor);
        return true;
      }
      case "transfer": {
        if (phase !== "lobby" || this.#transferring) return false;
        const to = this.#pick(
          this.live.filter((s) => {
            const p = this.gm.state.players[s.pid];
            return p !== undefined && !p.away;
          }),
        );
        if (!to) return false;
        const nowSec = Math.floor(Date.now() / 1000);
        const transfer = await this.sim.drive(
          issueTransfer(this.#server.privateKey, {
            room: ROOM,
            from: this.gmMe.pid,
            to: to.pid,
            iat: nowSec,
            exp: nowSec + 600,
          }),
          "交代証",
        );
        // 本番（roomActions.transfer）と同じく、交代証を待つ間にゲームが始まっていたら渡さない
        if (this.gm.state.phase !== "lobby") return false;
        this.note(`transfer ${this.gmMe.pid} → ${to.pid}`);
        this.#transferring = true;
        this.gm.dispatch({ type: "transferred", transfer });
        const old = this.gm;
        void old.flush().then(() => old.handOver(TRANSFER_LINGER_MS, TRANSFER_HANDOVER_MAX_MS));
        return true;
      }
    }
  }

  /** 交代先が交代証を受け取ったら、GM の参加証を取り直して GM になる。元の GM は新しい鍵でプレイヤーとして入り直す。 */
  async #completeTransfer(): Promise<void> {
    const t = this.#pendingTransfer;
    if (!t) return;
    this.#pendingTransfer = null;
    const slot = this.slots.get(t.to)!;
    const oldGm = this.gmMe;
    const gmCert = await this.sim.drive(
      issueCert(this.#server.privateKey, {
        ...slot.id.cert.body,
        role: "gm",
        iat: Math.floor(Date.now() / 1000),
      }),
      "交代先の GM の参加証",
    );
    slot.engine!.close();
    slot.engine = null;
    slot.left = true; // プレイヤーとしてはいなくなり、GM になる
    this.gmId = { ...slot.id, cert: gmCert };
    this.gmMe = this.#meOf(this.gmId, "gm", slot.pid);
    this.gmStorage = memoryStorage();
    this.#startGm(t.fromEpoch);
    this.note(`${slot.pid} が GM になった（epoch ${this.gm.epoch}）`);
    // 元の GM は新しい pid のプレイヤーとして入り直す
    const pid = `${oldGm.pid}r${this.#nextPid++}`;
    const id = await this.sim.drive(this.#identity(pid, "player"), "元の GM の入り直し");
    const s: PlayerSlot = {
      pid,
      id,
      engine: null,
      seq: 0,
      gmPid: slot.pid,
      left: false,
      plan: new Map(),
      locale: "ja",
    };
    this.slots.set(pid, s);
    this.known.add(pid);
    this.#startPlayer(s);
    this.#transferring = false;
  }

  // ---- 自動で遊ぶ ----

  /** GM の画面の人。状態ごとに、シードで決めた間を置いてから次の操作をする。 */
  #gmAutopilot(): void {
    if (this.#transferring || this.#dissolved) return;
    const s = this.gm.state;
    const key = `${this.gm.epoch}:${s.gameId}:${s.round}:${s.phase}:${s.hintsSent}`;
    let at = this.#gmPlan.get(key);
    if (at === undefined) {
      at = Date.now() + this.rng.int(3000);
      this.#gmPlan.set(key, at);
    }
    if (Date.now() < at) return;
    const gameId = s.gameId ?? "";
    switch (s.phase) {
      case "lobby": {
        const active = Object.entries(s.players).filter(
          ([pid, p]) => !p.away && !(s.left ?? []).includes(pid),
        );
        if (this.#gamesStarted >= this.profile.games || active.length < 2) return;
        this.#gamesStarted++;
        this.note(`start g${this.#gamesStarted}`);
        this.gm.dispatch({ type: "start", gameId: `g${this.#gamesStarted}` });
        return;
      }
      case "gmTurn":
        this.gm.dispatch({
          type: "gmPhotoUploaded",
          key: `rooms/${ROOM}/${gameId}/${s.round}/${this.gmMe.pid}-0000000000000000.jpg`,
        });
        return;
      case "hinting":
        if (this.rng.chance(this.profile.hintFail ?? 0)) this.gm.dispatch({ type: "hintsFailed" });
        else
          this.gm.dispatch({
            type: "hintsReady",
            hints: ["a", "b", "c", "d", "e"],
            at: Date.now(),
          });
        return;
      case "hintError":
        this.gm.dispatch({ type: "retryHints" });
        return;
      case "hintReady":
        this.gm.dispatch({ type: "beginHunt", at: Date.now() });
        return;
      case "picking": {
        if (s.results === null) {
          const pids = Object.keys(s.submissions);
          for (const pid of pids)
            this.gm.dispatch({
              type: "photoChecked",
              pid,
              valid: !this.rng.chance(this.profile.invalidPhoto ?? 0),
            });
          this.gm.dispatch({
            type: "resultsReady",
            gmPhotoUrl: "u",
            photos: pids.map((pid) => ({ pid, url: pid })),
          });
          return;
        }
        const valid = Object.keys(s.submissions).filter((pid) => s.photoValid[pid] !== false);
        const n = Math.min(valid.length, this.rng.int(4));
        for (let i = 0; i < n; i++)
          this.gm.dispatch({ type: "togglePick", pid: this.rng.pick(valid) });
        for (const pid of valid)
          if (this.rng.chance(0.3)) this.gm.dispatch({ type: "toggleTie", pid });
        this.gm.dispatch({ type: "confirmPicks" });
        return;
      }
      case "reveal":
        this.gm.dispatch({ type: "nextRound" });
        return;
      case "final":
        if (this.#gamesStarted < this.profile.games) this.gm.dispatch({ type: "backToLobby" });
        return;
      case "playerTurn":
        // プレイヤーのターンは、時間切れか全員の提出で GM の状態機械が自分で picking に進める
        return;
    }
  }

  /** プレイヤーの画面の人。撮影のターンになったら、シードで決めた時刻に撮って出す（ときどき出さない、出し直す）。 */
  #playerAutopilot(slot: PlayerSlot): void {
    const p = slot.engine;
    if (!p) return;
    const v = p.view;
    if (v.phase !== "playerTurn" || !v.gameId || v.turnStartedLocalAt === null) return;
    const key = `${v.gameId}:${v.round}`;
    let plan = slot.plan.get(key);
    if (!plan) {
      const limit = v.limitSec * 1000;
      plan = {
        at: Date.now() + this.rng.int(Math.floor(limit * 0.8)),
        skip: this.rng.chance(this.profile.skipSubmit ?? 0),
        done: 0,
      };
      if (this.rng.chance(this.profile.resubmit ?? 0))
        plan.resubmitAt = plan.at + 1000 + this.rng.int(10_000);
      slot.plan.set(key, plan);
    }
    if (plan.skip) return;
    const photo = (n: number) =>
      `rooms/${ROOM}/${v.gameId}/${v.round}/${slot.pid}-${String(n).padStart(16, "0")}.jpg`;
    if (plan.done === 0 && Date.now() >= plan.at) {
      plan.done = 1;
      p.send({ type: "shutter", round: v.round, hash: `h1-${slot.pid}` });
      p.send({ type: "submit", round: v.round, key: photo(1) });
      // 出し直すつもりの人は、撮り直しの画面に入る（GM は全員が出していても待つ）
      if (plan.resubmitAt !== undefined) p.send({ type: "redo", round: v.round, active: true });
    } else if (plan.done === 1 && plan.resubmitAt !== undefined && Date.now() >= plan.resubmitAt) {
      plan.done = 2;
      p.send({ type: "shutter", round: v.round, hash: `h2-${slot.pid}` });
      p.send({ type: "submit", round: v.round, key: photo(2) });
    }
  }

  // ---- 不変条件 ----

  #checkGm(s: GmState): void {
    const where = `GM（${s.phase} r${s.round}）`;
    expect(s.round, where).toBeGreaterThanOrEqual(0);
    expect(s.round, where).toBeLessThanOrEqual(s.rounds);
    if (s.phase === "lobby") expect(s.round, where).toBe(0);
    else expect(s.round, where).toBeGreaterThanOrEqual(1);
    expect(s.picks.length, where).toBeLessThanOrEqual(3);
    for (const pid of s.picks) expect(Object.keys(s.submissions), where).toContain(pid);
    for (const pid of Object.keys(s.submissions))
      expect(Object.keys(s.players), where).toContain(pid);
    for (const [pid, p] of Object.entries(s.players)) {
      expect(Number.isInteger(p.total), `${where} ${pid} の合計`).toBe(true);
      expect(p.total, `${where} ${pid} の合計`).toBeGreaterThanOrEqual(0);
      expect(this.known.has(pid), `${where} 知らない pid ${pid}`).toBe(true);
    }
  }

  #checkPlayer(slot: PlayerSlot): void {
    const v = slot.engine?.view;
    if (!v) return;
    const where = `${slot.pid} の画面（${v.phase} r${v.round}）`;
    for (const p of v.players)
      expect(this.known.has(p.pid), `${where} 知らない pid ${p.pid}`).toBe(true);
    const prev = this.#lastSeen.get(slot.pid);
    const rank = PHASE_RANK[v.phase] ?? -1;
    if (prev?.dissolved) expect(v.phase, `${where} 解散の後に戻った`).toBe("dissolved");
    if (prev && prev.gameId === v.gameId && v.gameId !== null && prev.rank >= 1 && rank >= 1) {
      // 同じゲームの中では、ラウンドと段階は戻らない
      const before = prev.round * 10 + prev.rank;
      const now = v.round * 10 + rank;
      expect(
        now,
        `${where} が戻った（前は r${prev.round} の段階 ${prev.rank}）`,
      ).toBeGreaterThanOrEqual(before);
    }
    if (rank >= 0 || v.phase === "dissolved")
      this.#lastSeen.set(slot.pid, {
        gameId: v.gameId,
        round: v.round,
        rank,
        dissolved: v.phase === "dissolved",
      });
  }

  #checkAll(): void {
    this.#checkGm(this.gm.state);
    for (const s of this.slots.values()) if (!s.left) this.#checkPlayer(s);
    this.#cover("gm", this.gm.state.dissolved ? "dissolved" : this.gm.state.phase);
    for (const s of this.slots.values())
      if (!s.left && s.engine) this.#cover(s.pid, s.engine.view.phase);
  }

  /** どの段階からどの段階へ移ったかを、全プロファイル・全シードで数える（踏み残しを profiles.test が確かめる）。 */
  static readonly coverage = new Map<string, number>();
  #lastPhase = new Map<string, string>();
  #cover(who: string, phase: string): void {
    const prev = this.#lastPhase.get(who);
    if (prev === phase) return;
    this.#lastPhase.set(who, phase);
    const key = `${who === "gm" ? "GM" : "プレイヤー"} ${prev ?? "（始め）"} → ${phase}`;
    Room.coverage.set(key, (Room.coverage.get(key) ?? 0) + 1);
  }

  // ---- 進める ----

  /** 仮想時間で ms だけ、障害と autopilot と不変条件を回しながら進める。 */
  async play(ms: number, stopWhen?: () => boolean): Promise<void> {
    const end = Date.now() + ms;
    for (;;) {
      if (Date.now() >= end || stopWhen?.()) break;
      await this.#maybeFault();
      await this.#completeTransfer();
      this.#gmAutopilot();
      for (const s of this.live) this.#playerAutopilot(s);
      if (!(await this.sim.step())) break;
      this.#checkAll();
    }
  }

  /** 決めたゲームの数を遊び終える（最後のゲームの最終結果まで）か、時間切れまで遊ぶ。 */
  async playAll(limitMs = 1_500_000): Promise<void> {
    await this.play(
      limitMs,
      () =>
        this.#gamesStarted >= this.profile.games &&
        this.gm.state.phase === "final" &&
        !this.#transferring,
    );
    expect(
      this.gm.state.phase,
      `最後のゲームを終えられなかった（${this.#gamesStarted}/${this.profile.games} ゲーム目）`,
    ).toBe("final");
    if (this.profile.dissolveAtEnd) {
      this.note("dissolve");
      this.#dissolved = true;
      this.gm.dispatch({ type: "dissolve" });
    }
  }

  /** 画面に出る部分だけを取り出す（端末ごとの時計などは比べない）。 */
  static project(v: PlayerView) {
    return {
      phase: v.phase,
      round: v.round,
      gameId: v.gameId,
      gmPid: v.gmPid,
      players: v.players.map((p) => ({
        pid: p.pid,
        label: p.label,
        total: p.total,
        left: p.left,
        away: p.away,
      })),
      submitted: [...v.submitted].toSorted(),
      final: v.final,
    };
  }

  /** 障害を止め、生きている全員の画面が GM の画面と同じになるまで進める。 */
  async converge(limitMs = 120_000): Promise<void> {
    this.heal();
    const same = () => {
      const want = JSON.stringify(Room.project(this.gm.view()));
      return this.live.every((s) => JSON.stringify(Room.project(s.engine!.view)) === want);
    };
    const want = this.#dissolved
      ? () => this.live.every((s) => s.engine!.view.phase === "dissolved")
      : same;
    await this.play(limitMs, want);
    if (!want()) {
      const gmView = Room.project(this.gm.view());
      for (const s of this.live)
        expect(Room.project(s.engine!.view), `${s.pid} の画面が GM と揃わない`).toEqual(
          this.#dissolved ? { ...gmView, phase: "dissolved" } : gmView,
        );
    }
  }

  async dispose(): Promise<void> {
    this.gm?.close();
    for (const s of this.slots.values()) s.engine?.close();
    this.relay.close();
    await this.sim.uninstall();
  }
}
