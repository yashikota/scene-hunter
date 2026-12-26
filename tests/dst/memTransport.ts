// メモリの中だけで動く WebTransport の組（クライアント側とサーバー側）。@moq/net の connect と accept に渡すと、
// 本番の Relay と同じ MoQ Transport draft-18 のやり取りが、ネットワークを使わずに 1 つのプロセスの中で流れる。
// 各ストリームのバイトはそのまま相手に渡さず、deliver を通す。DST ではスケジューラーが、
// ストリームごとの順番は守りつつ、ストリームどうしの届く順番をシードで決まるように並べ替える。

/** バイトや終わりの知らせを、相手に届ける。channel ごとに入れた順に届けること。 */
export type Deliver = (channel: string, fn: () => void) => void;
/** ストリームに書かれたバイト数を数える（負荷テストで使う）。channel は deliver と同じ名前。 */
export type Meter = (channel: string, bytes: number) => void;

interface Pipe {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
}

interface OwnedPipe extends Pipe {
  /** 回線が切れた：両端をエラーにする（QUIC の接続が落ちたときと同じく、きれいな終わりにはしない）。 */
  kill(reason: unknown): void;
}

function pipe(deliver: Deliver, channel: string, meter?: Meter): OwnedPipe {
  let rc!: ReadableStreamDefaultController<Uint8Array>;
  let wc!: WritableStreamDefaultController;
  let done = false;
  const finish = (f: () => void) => {
    if (done) return;
    try {
      f();
    } catch {
      // 相手がもう読むのをやめた
    }
  };
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      rc = c;
    },
    cancel(reason) {
      done = true;
      // 読む側がやめたら、書く側を止める（QUIC の STOP_SENDING）
      deliver(channel, () => wc.error(reason));
    },
  });
  const writable = new WritableStream<Uint8Array>({
    start(c) {
      wc = c;
    },
    write(chunk) {
      const copy = chunk.slice();
      meter?.(channel, copy.byteLength);
      deliver(channel, () => finish(() => rc.enqueue(copy)));
    },
    close() {
      deliver(channel, () => {
        finish(() => rc.close());
        done = true;
      });
    },
    abort(reason) {
      deliver(channel, () => {
        finish(() => rc.error(reason));
        done = true;
      });
    },
  });
  const kill = (reason: unknown) => {
    if (done) return;
    done = true;
    for (const f of [() => rc.error(reason), () => wc.error(reason)]) {
      try {
        f();
      } catch {
        // もう閉じている
      }
    }
  };
  return { readable, writable, kill };
}

/** 一方の端。WebTransport のうち @moq/net が使う部分だけ。 */
export class MemTransport implements WebTransport {
  readonly protocol: string;
  /** @moq/net は datagram を使わない。WebTransport の形を満たすためだけに置く。 */
  readonly datagrams: WebTransportDatagramDuplexStream = {
    incomingHighWaterMark: 0,
    incomingMaxAge: null,
    maxDatagramSize: 0,
    outgoingHighWaterMark: 0,
    outgoingMaxAge: null,
    readable: new ReadableStream(),
    writable: new WritableStream(),
  };
  readonly congestionControl: WebTransportCongestionControl = "default";
  readonly reliability: WebTransportReliabilityMode = "reliable-only";
  readonly ready = Promise.resolve();
  readonly closed: Promise<WebTransportCloseInfo>;
  readonly incomingBidirectionalStreams: ReadableStream<Pipe>;
  readonly incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
  peer!: MemTransport;
  #bi!: ReadableStreamDefaultController<Pipe>;
  #uni!: ReadableStreamDefaultController<ReadableStream<Uint8Array>>;
  #resolveClosed!: (info: WebTransportCloseInfo) => void;
  #isClosed = false;
  /** この端が開いたストリームの通し番号（channel の名前に使う。実行ごとに同じになるよう端ごとに数える）。 */
  #streams = 0;
  /** この接続のストリーム（両端のどちらが開いたものも）。回線が切れたらすべてエラーにする。 */
  readonly pipes: OwnedPipe[] = [];

  readonly name: string;
  readonly #deliver: Deliver;
  readonly #meter: Meter | undefined;

  constructor(name: string, protocol: string, deliver: Deliver, meter?: Meter) {
    this.name = name;
    this.#deliver = deliver;
    this.#meter = meter;
    this.protocol = protocol;
    this.closed = new Promise((r) => (this.#resolveClosed = r));
    this.incomingBidirectionalStreams = new ReadableStream({ start: (c) => void (this.#bi = c) });
    this.incomingUnidirectionalStreams = new ReadableStream({
      start: (c) => void (this.#uni = c),
    });
  }

  get isClosed(): boolean {
    return this.#isClosed;
  }

  async createBidirectionalStream(): Promise<Pipe> {
    if (this.#isClosed) throw new Error("transport closed");
    const id = this.#streams++;
    const up = pipe(this.#deliver, `${this.name}>${id}`, this.#meter);
    const down = pipe(this.#deliver, `${this.name}<${id}`, this.#meter);
    this.pipes.push(up, down);
    this.peer.pipes.push(up, down);
    this.#deliver(`${this.name}:open`, () =>
      this.peer.#accept(() =>
        this.peer.#bi.enqueue({ readable: up.readable, writable: down.writable }),
      ),
    );
    return { readable: down.readable, writable: up.writable };
  }

  async createUnidirectionalStream(): Promise<WritableStream<Uint8Array>> {
    if (this.#isClosed) throw new Error("transport closed");
    const p = pipe(this.#deliver, `${this.name}>${this.#streams++}`, this.#meter);
    this.pipes.push(p);
    this.peer.pipes.push(p);
    this.#deliver(`${this.name}:open`, () =>
      this.peer.#accept(() => this.peer.#uni.enqueue(p.readable)),
    );
    return p.writable;
  }

  #accept(f: () => void): void {
    if (!this.#isClosed) f();
  }

  /** 自分から閉じる。相手にも（届く順番を守って）閉じたことが伝わる。 */
  close(info: WebTransportCloseInfo = {}): void {
    if (this.#shut(info)) this.#deliver(`${this.name}:open`, () => this.peer.#shut(info));
  }

  /** 回線が切れた（両端が同時に閉じる）。 */
  sever(): void {
    const info = { closeCode: 0, reason: "severed" };
    this.#shut(info);
    this.peer.#shut(info);
  }

  #shut(info: WebTransportCloseInfo): boolean {
    if (this.#isClosed) return false;
    this.#isClosed = true;
    const err = new Error(`WebTransport closed: ${info.reason ?? ""}`);
    for (const p of this.pipes) p.kill(err);
    for (const c of [this.#bi, this.#uni]) {
      try {
        c.close();
      } catch {
        // もう閉じている
      }
    }
    this.#resolveClosed(info);
    return true;
  }

  async getStats(): Promise<WebTransportConnectionStats> {
    return { datagrams: {} };
  }
}

/** クライアント側とサーバー側の組を作る。 */
export function memTransportPair(
  name: string,
  deliver: Deliver,
  protocol = "moqt-18",
  meter?: Meter,
): { client: MemTransport; server: MemTransport } {
  const client = new MemTransport(`${name}/c`, protocol, deliver, meter);
  const server = new MemTransport(`${name}/s`, protocol, deliver, meter);
  client.peer = server;
  server.peer = client;
  return { client, server };
}
