import * as Moq from "@moq/net";

// MoQ の 1 本の接続（WebTransport セッション）を、リクエストの予算つきで包む。
// Cloudflare の Relay は 1 セッションで 50 件までしかリクエストを受け付けない（初期の実接続検証で確認）。
// 自分で数えて budget に達したら、新しい接続を張り、生きている購読と publish をすべてやり直す。

/** 1 つの接続の上での操作。本番は @moq/net、テストでは偽物。 */
export interface MoqConnection {
  /** パスの broadcast を announce し（まだなら）、Track を作る。 */
  publish(path: string, track: string): MoqTrackWriter;
  /**
   * announced が false なら announce を待たずに購読する。
   * maxAgeMs：最新でないグループを、この時間までは読み捨てずに読み切る（省略すると最新のグループだけを追う）。
   */
  subscribe(
    path: string,
    track: string,
    opts: { announced: boolean; maxAgeMs?: number | undefined },
    sink: TrackSink,
  ): () => void;
  /** announce の購読は接続を張ったときに 1 件だけ出す。ここでは受け取り口を足すだけ。 */
  announced(onPath: (path: string, active: boolean) => void): () => void;
  /**
   * 接続（WebTransport セッション）が閉じたら一度だけ呼ぶ。通信の断絶、相手からの切断、自分の close のどれでも呼ぶ
   * （MoqSession は、いま使っている接続のものだけを見る）。
   */
  onClose(cb: (error?: unknown) => void): void;
  close(): void;
}

export interface MoqTrackWriter {
  appendGroup(): MoqGroupWriter;
}

interface MoqGroupWriter {
  writeFrame(bytes: Uint8Array): void;
  close(): void;
}

export interface TrackSink {
  frame(bytes: Uint8Array): void;
  /** Track が終わった（publisher が去った、`Track not found` など）。以後 frame は来ない。 */
  end(error?: unknown): void;
}

export interface MoqConnector {
  /** 接続確立後に交換するまでの時間。省略時は定期交換しない。 */
  readonly maxSessionAgeMs?: number | undefined;
  connect(url: string): Promise<MoqConnection>;
}

export interface FrameWriter {
  /** 開いているグループに追記する（無ければ開く）。 */
  write(bytes: Uint8Array): void;
  /** 1 グループ 1 フレームで書く。開いていたグループは閉じる。 */
  snapshot(bytes: Uint8Array): void;
  /**
   * 開いているグループを閉じる。次の write は新しいグループに書く。
   * 新しく購読した人には最新のグループしか届かないので、グループが際限なく伸びないよう区切るのに使う
   * （グループはリクエストではないので、リクエストの予算は使わない）。
   */
  rotate(): void;
}

export interface SubscribeOptions {
  /** announce を待たずに購読する。 */
  blind?: boolean | undefined;
  /** Track が終わったときに呼ぶ。この購読は終わったものとして扱い、張り直しでもやり直さない。 */
  onEnd?: ((error?: unknown) => void) | undefined;
  /**
   * 最新でないグループを読み捨てるまでの時間（ミリ秒）。@moq/net の既定は 0 で、新しいグループが来ると
   * 読みかけの古いグループを捨てる。古いグループの最後のフレームまで要る Track（プレイヤーの events）で指定する。
   */
  maxAgeMs?: number | undefined;
}

interface Sub {
  path: string;
  track: string;
  onFrame: (bytes: Uint8Array) => void;
  opts: SubscribeOptions;
  detach?: (() => void) | undefined;
}

interface Pub {
  path: string;
  track: string;
  writer?: MoqTrackWriter | undefined;
  group?: MoqGroupWriter | undefined;
  /** 接続が無い間に write されたフレーム。rotate の区切りごとに 1 グループ（最後のグループに追記する）。 */
  pending: Uint8Array[][];
  /** 張り直した接続で書き直す、最後のスナップショット。 */
  lastSnapshot?: Uint8Array | undefined;
}

/** 接続が切れたか、つながったか。MoqSession.onStatus で受け取る。 */
export type SessionStatus = "up" | "down";

const RETRY_MIN_MS = 500;
const RETRY_MAX_MS = 5000;
const CONNECT_TIMEOUT_MS = 10_000;

export class MoqSession {
  #conn?: MoqConnection | undefined;
  #opening?: Promise<void> | undefined;
  #requests = 0;
  #rotationTimer?: ReturnType<typeof setTimeout>;
  #closed = false;
  readonly #subs = new Set<Sub>();
  readonly #pubs: Pub[] = [];
  readonly #announceListeners = new Map<
    (path: string, active: boolean) => void,
    (() => void) | undefined
  >();
  readonly #announcedPaths = new Set<string>();
  readonly #statusListeners = new Set<(status: SessionStatus) => void>();

  private readonly url: string;
  private readonly connector: MoqConnector;
  private readonly budget: number;

  constructor(url: string, connector: MoqConnector, budget = 40) {
    this.url = url;
    this.connector = connector;
    this.budget = budget;
  }

  /** いまの接続で使ったリクエストの数。 */
  get requestCount(): number {
    return this.#requests;
  }

  start(): Promise<void> {
    if (this.#conn) return Promise.resolve();
    this.#opening ??= this.#connect().then(
      (conn) => this.#install(conn),
      (e: unknown) => {
        this.#opening = undefined;
        throw e;
      },
    );
    return this.#opening;
  }

  publish(path: string, track: string): FrameWriter {
    if (this.#closed) return { write: () => {}, snapshot: () => {}, rotate: () => {} };
    const pub: Pub = { path, track, pending: [] };
    this.#pubs.push(pub);
    if (this.#ready()) this.#attachPub(pub);
    return {
      write: (bytes) => {
        if (!pub.writer) {
          if (!pub.pending.length) pub.pending.push([]);
          return void pub.pending.at(-1)!.push(bytes);
        }
        pub.group ??= pub.writer.appendGroup();
        pub.group.writeFrame(bytes);
      },
      snapshot: (bytes) => {
        pub.lastSnapshot = bytes;
        if (pub.writer) writeSnapshot(pub, bytes);
      },
      rotate: () => {
        // 接続が無い間も区切りを覚えておき、つながったら区切りごとに別のグループで書く。
        if (!pub.writer && pub.pending.at(-1)?.length) pub.pending.push([]);
        pub.group?.close();
        pub.group = undefined;
      },
    };
  }

  subscribe(
    path: string,
    track: string,
    onFrame: (bytes: Uint8Array) => void,
    opts: SubscribeOptions = {},
  ): () => void {
    if (this.#closed) return () => {};
    const sub: Sub = { path, track, onFrame, opts };
    this.#subs.add(sub);
    if (this.#ready()) this.#attachSub(sub);
    return () => {
      if (!this.#subs.delete(sub)) return;
      sub.detach?.();
      sub.detach = undefined;
    };
  }

  announced(onPath: (path: string, active: boolean) => void): () => void {
    this.#announceListeners.set(
      onPath,
      this.#conn && !this.#opening ? this.#conn.announced(onPath) : undefined,
    );
    return () => {
      this.#announceListeners.get(onPath)?.();
      this.#announceListeners.delete(onPath);
    };
  }

  /**
   * 接続が切れたとき（'down'）と、接続を張れたとき（'up'、最初の接続と張り直しのたび）に呼ぶ。
   * 'down' の後、このセッションは自分で張り直す。呼ばれた中で close すれば張り直さない。
   */
  onStatus(fn: (status: SessionStatus) => void): () => void {
    this.#statusListeners.add(fn);
    return () => this.#statusListeners.delete(fn);
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#rotationTimer);
    this.#statusListeners.clear();
    this.#detachAll();
    this.#conn?.close();
    this.#conn = undefined;
    this.#subs.clear();
    this.#pubs.length = 0;
    this.#announceListeners.clear();
  }

  /** リクエストを 1 件出してよいか。予算に達していたら張り直しを始めて false を返す。 */
  #ready(): boolean {
    if (this.#closed || !this.#conn || this.#opening) return false;
    if (this.#requests < this.budget) return true;
    this.#reconnect();
    return false;
  }

  #reconnect(): void {
    if (this.#closed || this.#opening) return;
    clearTimeout(this.#rotationTimer);
    // 同じパスを 2 つの接続から publish すると先着が優先されるので、古い接続を先に閉じる。
    this.#detachAll();
    const previous = this.#conn;
    this.#conn = undefined;
    previous?.close();
    this.#opening = (async () => {
      let delay = RETRY_MIN_MS;
      while (!this.#closed) {
        try {
          return this.#install(await this.#connect());
        } catch (e) {
          console.warn("MoQ の再接続に失敗した", e);
          await new Promise((r) => setTimeout(r, delay));
          delay = Math.min(delay * 2, RETRY_MAX_MS);
        }
      }
    })();
  }

  /** connector.connect に 10 秒の期限を付ける。期限後に張れた接続は閉じる。 */
  #connect(): Promise<MoqConnection> {
    return new Promise((resolve, reject) => {
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        reject(new Error("MoQ の接続がタイムアウトした"));
      }, CONNECT_TIMEOUT_MS);
      this.connector.connect(this.url).then(
        (conn) => {
          clearTimeout(timer);
          if (late) conn.close();
          else resolve(conn);
        },
        (e: unknown) => {
          clearTimeout(timer);
          reject(e);
        },
      );
    });
  }

  #install(conn: MoqConnection): void {
    if (this.#closed) return conn.close();
    conn.onClose((error) => this.#dropped(conn, error));
    this.#conn = conn;
    this.#opening = undefined;
    this.#requests = 1; // 接続と同時に出る announce の購読（SUBSCRIBE_NAMESPACE）
    this.#announcedPaths.clear();
    for (const fn of this.#announceListeners.keys())
      this.#announceListeners.set(fn, conn.announced(fn));
    for (const pub of this.#pubs) this.#attachPub(pub);
    for (const sub of this.#subs) this.#attachSub(sub);
    if (this.#requests >= this.budget) {
      console.warn(
        `MoQ: 張り直した直後のリクエストが ${this.#requests} 件で、予算 ${this.budget} を超えている`,
      );
    }
    if (this.connector.maxSessionAgeMs !== undefined) {
      this.#rotationTimer = setTimeout(() => {
        if (this.#conn !== conn || this.#closed) return;
        // GM は epoch を更新し、プレイヤーは join からグループを再開する。
        // 通常の切断と同じ通知を通さないと、交換後の配信を発見できなくなる。
        this.#emit("down");
        if (this.#conn === conn && !this.#closed) this.#reconnect();
      }, this.connector.maxSessionAgeMs);
    }
    this.#emit("up");
  }

  /**
   * いま使っている接続が閉じた（回線の切り替え、NAT の張り替え、Relay の GOAWAY や再起動、無通信での切断など）。
   * 閉じた接続の上の publish と購読はもう届かないので、張り直してすべてやり直す。
   */
  #dropped(conn: MoqConnection, error: unknown): void {
    if (this.#closed || this.#conn !== conn) return;
    console.warn("MoQ の接続が切れた", error);
    this.#emit("down");
    if (this.#closed || this.#conn !== conn) return; // 受け手が閉じた、または張り直した
    this.#reconnect();
  }

  #emit(status: SessionStatus): void {
    for (const fn of this.#statusListeners) fn(status);
  }

  #detachAll(): void {
    for (const sub of this.#subs) {
      sub.detach?.();
      sub.detach = undefined;
    }
    for (const pub of this.#pubs) {
      pub.writer = undefined;
      pub.group = undefined;
    }
    for (const [fn, off] of this.#announceListeners) {
      off?.();
      this.#announceListeners.set(fn, undefined);
    }
  }

  #attachPub(pub: Pub): void {
    if (!this.#announcedPaths.has(pub.path)) {
      this.#announcedPaths.add(pub.path);
      this.#requests++; // broadcast の announce
    }
    this.#requests++;
    pub.writer = this.#conn!.publish(pub.path, pub.track);
    if (pub.lastSnapshot) writeSnapshot(pub, pub.lastSnapshot);
    const groups = pub.pending.filter((g) => g.length > 0);
    pub.pending = [];
    for (const [i, frames] of groups.entries()) {
      const g = pub.writer.appendGroup();
      for (const bytes of frames) g.writeFrame(bytes);
      // 最後のグループは開けたままにし、続く write を追記する。
      if (i < groups.length - 1) g.close();
      else pub.group = g;
    }
  }

  #attachSub(sub: Sub): void {
    this.#requests++;
    let live = true;
    const cancel = this.#conn!.subscribe(
      sub.path,
      sub.track,
      { announced: !sub.opts.blind, maxAgeMs: sub.opts.maxAgeMs },
      {
        frame: (bytes) => {
          if (live) sub.onFrame(bytes);
        },
        end: (error) => {
          if (!live) return;
          live = false;
          this.#subs.delete(sub);
          sub.detach = undefined;
          sub.opts.onEnd?.(error);
        },
      },
    );
    if (!live) return; // subscribe の中で終わった
    sub.detach = () => {
      live = false;
      cancel();
    };
  }
}

function writeSnapshot(pub: Pub, bytes: Uint8Array): void {
  pub.group?.close();
  pub.group = undefined;
  const g = pub.writer!.appendGroup();
  g.writeFrame(bytes);
  g.close();
}

/**
 * 購読が終わったら 500ms から倍々（上限 maxDelayMs、既定 2s）のバックオフでやり直し続ける。
 * `Track not found`（announce 直後や、まだ publish されていないパス）と publisher の再接続を拾うため。
 */
export function keepSubscribed(
  session: MoqSession,
  path: string,
  track: string,
  onFrame: (bytes: Uint8Array) => void,
  opts: { blind?: boolean; maxDelayMs?: number; maxAgeMs?: number } = {},
): () => void {
  const maxDelay = opts.maxDelayMs ?? 2000;
  let stopped = false;
  let delay = 500;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let off: (() => void) | undefined;
  const attempt = () => {
    if (stopped) return;
    off = session.subscribe(
      path,
      track,
      (bytes) => {
        delay = 500;
        onFrame(bytes);
      },
      {
        blind: opts.blind,
        maxAgeMs: opts.maxAgeMs,
        onEnd: () => {
          off = undefined;
          if (stopped) return;
          timer = setTimeout(attempt, delay);
          delay = Math.min(delay * 2, maxDelay);
        },
      },
    );
  };
  attempt();
  return () => {
    stopped = true;
    clearTimeout(timer);
    off?.();
  };
}

const MAX_AGE = Moq.Clock.Duration.millis(60_000);

/**
 * WebKit 向けに自分で作る WebTransport が提示するサブプロトコル。@moq/net 0.22.3 の通常接続
 * （connection/handshake.js の VERSIONS。一部だけの対応の draft-23 は含めない）と同じ並び。@moq/net はこの一覧を公開していないので写す。
 * 省略すると draft-14 の互換ハンドシェイクになり、Cloudflare Relay が拒否する。
 */
const MOQ_SUBPROTOCOLS = [
  "moq-lite-07",
  "moq-lite-06",
  "moq-lite-05",
  "moq-lite-04",
  "moq-lite-03",
  "moql",
  ...[22, 20, 18].map((v) => `moqt-${v}`),
] as const;

/**
 * WebKit（Safari と iOS のブラウザ）向けの回り道が要るか。
 *
 * @moq/net は WebKit の WebTransport を一律に断る（長い接続でフロー制御の窓が戻らない
 * https://bugs.webkit.org/show_bug.cgi?id=319818 と、受け取る片方向ストリームの数の上限 moq-dev/moq#2388 のため）。
 * WebTransport はあるのに @moq/net が断るときだけ、こちらで transport を作って渡し、接続を 60 秒ごとに
 * 張り替えて窓が尽きる前に逃げる。@moq/net が WebKit を受け付けるようになれば、この判定は自然に false になり、
 * 通常の接続に戻る（tests/unit/session.test.ts が、いまも断られていることを確かめている）。
 */
export function needsWebKitWorkaround(userAgent: string, hasWebTransport: boolean): boolean {
  const appleWebKit =
    userAgent.includes("AppleWebKit") && !/Chrome\/|Chromium\/|Edg\//.test(userAgent);
  return appleWebKit && hasWebTransport && !Moq.Connection.isWebTransportSupported();
}

/**
 * @moq/net を使う本番の connector。WebSocket へのフォールバックはしない。
 * transport を渡すと、WebTransport の代わりにそれでつなぐ（DST はメモリの中の transport と Relay を渡す。tests/dst）。
 */
export function createMoqNetConnector(
  opts: { transport?: (url: string) => WebTransport } = {},
): MoqConnector {
  const appleWebKit =
    !opts.transport &&
    typeof navigator !== "undefined" &&
    needsWebKitWorkaround(navigator.userAgent, typeof WebTransport !== "undefined");
  return {
    // WebKit のフロー制御が枯渇する前に交換し、購読・配信は MoqSession が復元する。
    maxSessionAgeMs: appleWebKit ? 60_000 : undefined,
    async connect(url) {
      const local = new Moq.Origin.Producer();
      const remote = new Moq.Origin.Producer();
      // WebKit では、作成済みの transport を渡す公開 API で @moq/net の UA 判定を通り抜ける（needsWebKitWorkaround）。
      // WebKit では双方向ストリームの作成が止まる報告もある（https://bugs.webkit.org/show_bug.cgi?id=312697）ので、
      // ready の成功だけで良しとせず、下の期限つき MoQ handshake でストリームの作成まで確かめる。
      const controller = new AbortController();
      const timer = setTimeout(
        () =>
          controller.abort(
            new Error("MoQ handshake timed out (WebTransport / bidirectional stream)"),
          ),
        CONNECT_TIMEOUT_MS,
      );
      let transport: WebTransport | undefined;
      try {
        // テスト（DST）では opts.transport でメモリの WebTransport を渡す。
        transport = opts.transport
          ? opts.transport(url)
          : appleWebKit
            ? await openWebKitTransport(url, controller.signal)
            : undefined;
        // QUIC の失敗では ready と closed の両方が reject するので、closed の方は未処理にしない。
        void transport?.closed.catch(() => {});
        // 作成済み transport の API は ready を待たない。QUIC 接続の成立前に
        // ストリームを開かないよう、同じ接続期限の中で待つ。
        if (transport) {
          await Promise.race([
            transport.ready,
            new Promise<never>((_, reject) =>
              controller.signal.addEventListener(
                "abort",
                () => reject(abortReason(controller.signal)),
                {
                  once: true,
                },
              ),
            ),
          ]);
        }
        const conn = await Moq.Connection.connect({
          url: new URL(url),
          websocket: { enabled: false },
          ...(transport ? { transport } : {}),
          signal: controller.signal,
          publish: local.consume(),
          consume: remote,
        });
        return new MoqNetConnection(conn, local, remote);
      } catch (error) {
        transport?.close();
        local.close();
        remote.close();
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * WebKit 向けに WebTransport を自分で作る（理由は needsWebKitWorkaround を参照）。
 * http: の URL（e2e の手元の moq-relay）は、@moq/net の通常接続と同じく /certificate.sha256 から
 * 自己署名の証明書のハッシュを取り、serverCertificateHashes で固定して https: でつなぐ。
 * Safari は 26.4 から serverCertificateHashes に対応している。本番の https: の URL はそのまま使う。
 */
async function openWebKitTransport(url: string, signal: AbortSignal): Promise<WebTransport> {
  let target = new URL(url);
  let serverCertificateHashes: WebTransportHash[] | undefined;
  if (target.protocol === "http:") {
    const fingerprint = new URL(target);
    fingerprint.pathname = "/certificate.sha256";
    fingerprint.search = "";
    const res = await fetch(fingerprint, { signal });
    if (!res.ok) throw new Error(`certificate fingerprint: ${res.status}`);
    const hex = (await res.text()).trim();
    const value = new Uint8Array(hex.length / 2);
    for (let i = 0; i < value.length; i++) value[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    serverCertificateHashes = [{ algorithm: "sha-256", value }];
    target = new URL(target);
    target.protocol = "https:";
  }
  return new WebTransport(target, {
    protocols: [...MOQ_SUBPROTOCOLS],
    allowPooling: false,
    congestionControl: "low-latency",
    ...(serverCertificateHashes ? { serverCertificateHashes } : {}),
  });
}

class MoqNetConnection implements MoqConnection {
  readonly #routes = new Map<string, Moq.Origin.Route>();
  readonly #consumed = new Map<string, Moq.Broadcast.Consumer>();

  private readonly conn: Awaited<ReturnType<typeof Moq.Connection.connect>>;
  private readonly local: Moq.Origin.Producer;
  private readonly remote: Moq.Origin.Producer;

  constructor(
    conn: Awaited<ReturnType<typeof Moq.Connection.connect>>,
    local: Moq.Origin.Producer,
    remote: Moq.Origin.Producer,
  ) {
    this.conn = conn;
    this.local = local;
    this.remote = remote;
  }

  publish(path: string, track: string): MoqTrackWriter {
    let route = this.#routes.get(path);
    const fresh = !route;
    route ??= this.local.route(Moq.Path.from(path), { hidden: true });
    this.#routes.set(path, route);
    const t = route.broadcast.createTrack(track, {
      timescale: Moq.Time.Timescale.MILLI,
      maxAge: MAX_AGE,
    });
    if (!t) throw new Error(`track already exists: ${path}#${track}`);
    if (fresh) route.announce();
    // グループの番号は最初のフレームの時刻になり、必ず前のグループの全フレームより後でないと投げる
    let last = 0;
    const frame = (payload: Uint8Array, first: boolean) => {
      last = Math.max(Date.now(), first ? last + 1 : last);
      return { payload, timestamp: Moq.Time.Timestamp.fromMillis(last) };
    };
    return {
      appendGroup: () => {
        let g: Moq.Group.Producer | undefined;
        return {
          writeFrame: (payload) => {
            if (g) g.writeFrame(frame(payload, false));
            else g = t.appendGroup(frame(payload, true));
          },
          close: () => void g?.finish(),
        };
      },
    };
  }

  subscribe(
    path: string,
    track: string,
    opts: { announced: boolean; maxAgeMs?: number | undefined },
    sink: TrackSink,
  ): () => void {
    let cancelled = false;
    const req = opts.announced ? this.remote.follow(Moq.Path.from(path)) : undefined;
    let sub: Moq.Track.Subscriber | undefined;
    void (async () => {
      try {
        if (req) {
          let found = req.active.peek();
          while (!found) {
            await req.active.changed();
            if (cancelled) return;
            found = req.active.peek();
          }
        }
        sub = this.#consume(path)
          .track(track)
          .subscribe({
            ranges: [
              {
                start: {
                  live: {
                    min: Moq.Clock.Duration.ZERO,
                    max: Moq.Clock.Duration.millis(opts.maxAgeMs ?? 0),
                  },
                },
              },
            ],
          });
        for (;;) {
          const group = await sub.recvGroup();
          if (!group) throw new Error("track ended");
          for (;;) {
            const f = await group.readFrame();
            if (!f) break;
            if (cancelled) return;
            sink.frame(f.payload);
          }
        }
      } catch (e) {
        if (!cancelled) sink.end(e);
      } finally {
        sub?.close();
        req?.close();
      }
    })();
    return () => {
      cancelled = true;
      sub?.close();
      req?.close();
    };
  }

  /**
   * パスごとに 1 つの broadcast を、接続が閉じるまで持ち続けて使い回す。
   * - Cloudflare の Relay は、1 つの接続で同じ Track を 2 つ購読すると 2 つ目を断る（duplicate subscription）。
   *   同じ broadcast から読めば、@moq/net が Relay への購読を 1 つにまとめる。
   * - 購読が終わるたびに閉じると、すぐ購読し直したとき（follow.ts の adopt）に前の購読の後始末と重なり、
   *   フレームを取りこぼす。
   */
  #consume(path: string): Moq.Broadcast.Consumer {
    const held = this.#consumed.get(path);
    if (held && held.closed.peek() === undefined) return held;
    const broadcast = this.conn.consumeBroadcast?.(path);
    if (!broadcast) throw new Error("@moq/net の接続に consumeBroadcast が無い");
    this.#consumed.set(path, broadcast);
    return broadcast;
  }

  onClose(cb: (error?: unknown) => void): void {
    void this.conn.closed.then(
      (e) => cb(e ?? undefined),
      (e: unknown) => cb(e),
    );
  }

  announced(onPath: (path: string, active: boolean) => void): () => void {
    const stream = this.remote.announced();
    let stopped = false;
    void (async () => {
      try {
        for await (const a of stream) {
          if (stopped) return;
          onPath(String(a.prefix), a.kind === "present");
        }
      } catch {
        // 接続が閉じた
      }
    })();
    return () => {
      stopped = true;
      stream.close();
    };
  }

  close(): void {
    this.conn.abort();
    this.local.close();
    this.remote.close();
  }
}

/** 取り消しの理由。AbortSignal.reason は any なので unknown として受け取り直す。 */
function abortReason(signal: AbortSignal): unknown {
  const reason: unknown = signal.reason;
  return reason;
}
