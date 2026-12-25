import { vi } from "vite-plus/test";

// 決定的シミュレーション（DST）の土台。1 つのシードから、次のものをすべて決める：
// - ネットワーク：ストリームごとの順番は守りつつ、どのストリームのバイトが先に届くか
// - 非同期の暗号（署名・検証・ハッシュ）：本物の WebCrypto で計算し、終わった順ではなくシードで決めた順に返す
// - 時計：setTimeout / setInterval / Date は偽物（vitest の fake timers）。何も届くものが無いときだけ進める
// - 乱数：crypto.getRandomValues と randomUUID
// 同じシードなら同じ順番で動くので、落ちたシードを SH_DST_SEED で渡せば同じ失敗を再現できる。

/** シードから決まる乱数（mulberry32）。 */
export class Rng {
  #s: number;
  constructor(seed: number) {
    this.#s = seed >>> 0;
  }
  next(): number {
    let t = (this.#s = (this.#s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  /** xs から 1 つ選ぶ（空なら投げる）。 */
  pick<T>(xs: readonly T[]): T {
    const x = xs[this.int(xs.length)];
    if (x === undefined) throw new RangeError("空の配列からは選べない");
    return x;
  }
}

// fake timers の外で、本物の macrotask を待つ（暗号の計算が終わるのを待つのに使う）。
const realSetImmediate = globalThis.setImmediate;
const tick = () => new Promise<void>((r) => realSetImmediate(r));

export interface SimOptions {
  seed: number;
  /** 届くものがあるときに、届ける代わりに時計を少し進める確からしさ（遅延の再現）。 */
  latency?: number;
}

export class Sim {
  readonly rng: Rng;
  /** 届けた順番（同じシードで同じになることを確かめる）。 */
  readonly trace: string[] = [];
  readonly #channels = new Map<string, (() => void)[]>();
  #inflight = 0;
  readonly #latency: number;
  readonly #restore: (() => void)[] = [];

  constructor(opts: SimOptions) {
    this.rng = new Rng(opts.seed);
    this.#latency = opts.latency ?? 0.2;
  }

  /** ネットワークのバイトや、終わった暗号の結果を届ける列に入れる。channel ごとに入れた順に届く。 */
  deliver = (channel: string, fn: () => void): void => {
    let q = this.#channels.get(channel);
    if (!q) this.#channels.set(channel, (q = []));
    q.push(fn);
  };

  /** 時計・乱数・暗号を差し替える。終わったら uninstall。 */
  install(startMs = 1_000_000): void {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
      now: startMs,
    });
    this.#restore.push(() => vi.useRealTimers());

    // @moq/net の接続ごとの記録（announce など）は出さない
    for (const level of ["log", "debug", "info"] as const) {
      const spy = vi.spyOn(console, level).mockImplementation(() => {});
      this.#restore.push(() => spy.mockRestore());
    }

    const c = globalThis.crypto;
    const getRandomValues = vi.spyOn(c, "getRandomValues").mockImplementation(<T>(a: T): T => {
      if (!ArrayBuffer.isView(a)) return a;
      const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = this.rng.int(256);
      return a;
    });
    const hex = (n: number) =>
      Array.from({ length: n }, () => this.rng.int(16).toString(16)).join("");
    const randomUUID = vi
      .spyOn(c, "randomUUID")
      .mockImplementation((): `${string}-${string}-${string}-${string}-${string}` => {
        const uuid: `${string}-${string}-${string}-${string}-${string}` = `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
        return uuid;
      });
    this.#restore.push(() => {
      getRandomValues.mockRestore();
      randomUUID.mockRestore();
    });

    // 非同期の暗号は、本物で計算してから、シードで決めた順に返す。
    const subtle = c.subtle;
    let n = 0;
    for (const name of ["sign", "verify", "digest", "importKey", "exportKey", "generateKey"]) {
      const orig: unknown = Reflect.get(subtle, name);
      if (typeof orig !== "function") throw new TypeError(`crypto.subtle.${name} が無い`);
      const own = Object.getOwnPropertyDescriptor(subtle, name);
      Object.defineProperty(subtle, name, {
        configurable: true,
        writable: true,
        value: async (...args: unknown[]): Promise<unknown> => {
          // 番号は呼んだ順に振る（終わった順に振ると実行ごとに変わる）
          const channel = `crypto:${name}#${n++}`;
          this.#inflight++;
          let result: { ok: true; v: unknown } | { ok: false; e: unknown };
          try {
            const v: unknown = await Reflect.apply(orig, subtle, args);
            result = { ok: true, v };
          } catch (e) {
            result = { ok: false, e };
          } finally {
            this.#inflight--;
          }
          return new Promise((resolve, reject) =>
            this.deliver(channel, () => (result.ok ? resolve(result.v) : reject(result.e))),
          );
        },
      });
      this.#restore.push(() => {
        if (own) Object.defineProperty(subtle, name, own);
        else Reflect.deleteProperty(subtle, name);
      });
    }
  }

  /**
   * 残っている届け物を流し切ってから、時計などを元に戻す。先に戻すと、閉じた後に動くコード（@moq/net の期限切れの
   * タイマーなど）が本物の setTimeout を使い、最大 1 分ほど後に鳴って、別の回の偽の時計にタイマーを足してしまう。
   * 偽の時計のうちに動かせば、そのタイマーは時計ごと捨てられる。
   */
  async uninstall(): Promise<void> {
    await this.#quiesce();
    while (this.#channels.size > 0) {
      const queued = [...this.#channels.values()].flat();
      this.#channels.clear();
      for (const fn of queued) fn();
      await this.#quiesce();
    }
    for (const r of this.#restore.splice(0).toReversed()) r();
  }

  /** 計算中の暗号が無く、マイクロタスクも流れ切った状態まで待つ。 */
  async #quiesce(): Promise<void> {
    do await tick();
    while (this.#inflight > 0);
    await tick();
  }

  /** 名前がこの接頭辞の channel は、この時刻まで届けない（ネットワークの分断の再現）。 */
  readonly #holds = new Map<string, number>();

  hold(prefix: string, untilMs: number): void {
    this.#holds.set(prefix, Math.max(this.#holds.get(prefix) ?? 0, untilMs));
  }

  releaseHolds(): void {
    this.#holds.clear();
  }

  #held(name: string): boolean {
    const now = Date.now();
    for (const [prefix, until] of this.#holds) {
      if (until <= now) this.#holds.delete(prefix);
      else if (name.startsWith(prefix)) return true;
    }
    return false;
  }

  /** 毎歩の前に呼ぶ（回線を切るなどの障害を差し込む）。 */
  onStep?: () => void;

  get pending(): number {
    let n = 0;
    for (const q of this.#channels.values()) n += q.length;
    return n;
  }

  /**
   * 1 歩進める：届くものがあれば（ときどき時計を少し進めて遅延を作りつつ）シードで選んだ channel の先頭を届け、
   * 無ければ次のタイマーまで時計を進める。何も起きなければ false。
   */
  async step(): Promise<boolean> {
    await this.#quiesce();
    this.onStep?.();
    // 本物の暗号が終わる順番で列に入る順番は変わるので、名前で並べてから選ぶ（選ぶ順番だけをシードで決める）
    const ready = [...this.#channels.entries()]
      .filter(([name, q]) => q.length > 0 && !this.#held(name))
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (ready.length > 0 && !this.rng.chance(this.#latency)) {
      const [name, q] = this.rng.pick(ready);
      const fn = q.shift()!;
      if (q.length === 0) this.#channels.delete(name);
      // trace には channel の種類だけを残す（番号は実行ごとの通し番号なので、比べるのに使える）
      this.trace.push(name);
      fn();
      return true;
    }
    if (ready.length > 0) {
      const ms = 1 + this.rng.int(20);
      this.trace.push(`+${ms}ms`);
      vi.advanceTimersByTime(ms);
      return true;
    }
    const holdEnd = Math.min(...this.#holds.values());
    if (vi.getTimerCount() === 0) {
      if (!Number.isFinite(holdEnd)) return false;
      this.trace.push(`→hold`);
      vi.advanceTimersByTime(holdEnd - Date.now());
      return true;
    }
    const before = Date.now();
    vi.advanceTimersToNextTimer();
    this.trace.push(`→${Date.now() - before}ms`);
    return true;
  }

  /** cond が true になるまで進める。仮想時間で limitMs を過ぎたら、シードと一緒に失敗を投げる。 */
  async until(cond: () => boolean, what: string, limitMs = 120_000): Promise<void> {
    const deadline = Date.now() + limitMs;
    while (!cond()) {
      if (Date.now() > deadline)
        throw new Error(`${what}：仮想時間 ${limitMs}ms のうちに起きなかった`);
      if (!(await this.step()) && !cond()) throw new Error(`${what}：何も起きなくなった`);
    }
  }

  /** p が終わるまで進める（シミュレーションの中で暗号などを待つ準備に使う）。 */
  async drive<T>(p: Promise<T>, what = "準備"): Promise<T> {
    let done = false;
    const watched = p.finally(() => void (done = true));
    await this.until(() => done, what);
    return watched;
  }

  /** 仮想時間で ms だけ進める（その間に届くものはすべて届ける）。 */
  async run(ms: number): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (!(await this.step())) {
        vi.advanceTimersByTime(end - Date.now());
        break;
      }
    }
  }
}
