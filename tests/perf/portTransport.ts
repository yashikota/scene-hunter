import type { MessagePort } from "node:worker_threads";

// スレッドをまたぐ WebTransport。MessagePort の両端に 1 つずつ置き、ストリームのバイトをメッセージで運ぶ。
// 負荷テスト（loadRoom.ts）で、GM の端末・Relay・プレイヤーの端末を別々のスレッドに分けるのに使う。
// @moq/net が使う部分だけを持つ。届く順番は MessagePort が守る。

type Message =
  | { type: "bidi" | "uni" | "end" | "reset" | "stop"; id: number }
  | { type: "data"; id: number; bytes: Uint8Array<ArrayBuffer> }
  | { type: "close"; info: WebTransportCloseInfo };

interface Bidi {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
}

/** 運んだバイト数を数える。sent はこの端が書いたもの、received はこの端に届いたもの。 */
export interface PortMeter {
  sent(bytes: number): void;
  received(bytes: number): void;
}

/** もう閉じているストリームへの操作は、何もしない。 */
function quietly(f: () => void): void {
  try {
    f();
  } catch {
    // もう閉じている
  }
}

export class PortTransport implements WebTransport {
  readonly protocol = "moqt-18";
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
  readonly incomingBidirectionalStreams: ReadableStream<Bidi>;
  readonly incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
  #bi!: ReadableStreamDefaultController<Bidi>;
  #uni!: ReadableStreamDefaultController<ReadableStream<Uint8Array>>;
  #resolveClosed!: (info: WebTransportCloseInfo) => void;
  #isClosed = false;
  /** 次に開くストリームの番号。両端で重ならないよう、クライアントは偶数、Relay は奇数を使う。 */
  #nextId: number;
  readonly #reading = new Map<number, ReadableStreamDefaultController<Uint8Array>>();
  readonly #writing = new Map<number, WritableStreamDefaultController>();
  readonly #port: MessagePort;
  readonly #meter: PortMeter | undefined;

  constructor(port: MessagePort, side: "client" | "relay", meter?: PortMeter) {
    this.#port = port;
    this.#meter = meter;
    this.#nextId = side === "client" ? 0 : 1;
    this.closed = new Promise((r) => (this.#resolveClosed = r));
    this.incomingBidirectionalStreams = new ReadableStream({ start: (c) => void (this.#bi = c) });
    this.incomingUnidirectionalStreams = new ReadableStream({
      start: (c) => void (this.#uni = c),
    });
    port.on("message", (m: Message) => this.#receive(m));
  }

  async createBidirectionalStream(): Promise<Bidi> {
    const id = this.#open("bidi");
    return { readable: this.#readable(id), writable: this.#writable(id) };
  }

  async createUnidirectionalStream(): Promise<WritableStream<Uint8Array>> {
    return this.#writable(this.#open("uni"));
  }

  close(info: WebTransportCloseInfo = {}): void {
    this.#post({ type: "close", info });
    this.#shut(info);
  }

  async getStats(): Promise<WebTransportConnectionStats> {
    return { datagrams: {} };
  }

  #open(type: "bidi" | "uni"): number {
    if (this.#isClosed) throw new Error("transport closed");
    const id = this.#nextId;
    this.#nextId += 2;
    this.#post({ type, id });
    return id;
  }

  #post(m: Message): void {
    if (!this.#isClosed) this.#port.postMessage(m, []);
  }

  #readable(id: number): ReadableStream<Uint8Array> {
    return new ReadableStream({
      start: (c) => void this.#reading.set(id, c),
      cancel: () => {
        this.#reading.delete(id);
        this.#post({ type: "stop", id });
      },
    });
  }

  #writable(id: number): WritableStream<Uint8Array> {
    const finish = (type: "end" | "reset") => {
      this.#writing.delete(id);
      this.#post({ type, id });
    };
    return new WritableStream({
      start: (c) => void this.#writing.set(id, c),
      write: (chunk) => {
        this.#meter?.sent(chunk.byteLength);
        this.#post({ type: "data", id, bytes: new Uint8Array(chunk) });
      },
      close: () => finish("end"),
      abort: () => finish("reset"),
    });
  }

  #receive(m: Message): void {
    if (this.#isClosed) return;
    switch (m.type) {
      case "bidi":
        this.#bi.enqueue({ readable: this.#readable(m.id), writable: this.#writable(m.id) });
        break;
      case "uni":
        this.#uni.enqueue(this.#readable(m.id));
        break;
      case "data":
        this.#meter?.received(m.bytes.byteLength);
        quietly(() => this.#reading.get(m.id)?.enqueue(m.bytes));
        break;
      case "end":
        quietly(() => this.#reading.get(m.id)?.close());
        this.#reading.delete(m.id);
        break;
      case "reset":
        quietly(() => this.#reading.get(m.id)?.error(new Error("stream reset")));
        this.#reading.delete(m.id);
        break;
      case "stop":
        // 読む側がやめたら、書く側を止める（QUIC の STOP_SENDING）
        quietly(() => this.#writing.get(m.id)?.error(new Error("stop sending")));
        this.#writing.delete(m.id);
        break;
      case "close":
        this.#shut(m.info);
        break;
    }
  }

  #shut(info: WebTransportCloseInfo): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    const err = new Error(`WebTransport closed: ${info.reason ?? ""}`);
    for (const c of [...this.#reading.values(), ...this.#writing.values()])
      quietly(() => c.error(err));
    for (const c of [this.#bi, this.#uni]) quietly(() => c.close());
    this.#port.close();
    this.#resolveClosed(info);
  }
}
