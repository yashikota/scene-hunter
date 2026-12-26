import * as Moq from "@moq/net";
import { createMoqNetConnector, type MoqConnector } from "../../src/client/moq/session";
import { memTransportPair, type Deliver, type MemTransport, type Meter } from "./memTransport";

// メモリの中の MoQ Relay。@moq/net の accept（サーバー側のハンドシェイク）で各接続を受ける。
// - ingress：全接続が announce したものが入る経路表（accept の consume）
// - egress：全接続に announce する経路表（accept の publish）。ingress の経路を写し、購読は ingress から渡す
// （@moq/net の Origin は自分で作った broadcast しか publish 先に流さないので、受けた経路を写して中継する）
// クライアントは本番と同じ createMoqNetConnector で、メモリの中の transport を通してつなぐ。

export class MemRelay {
  readonly ingress = new Moq.Origin.Producer();
  readonly egress = new Moq.Origin.Producer();
  /** これまでに張られた接続（クライアント側）。sever で回線を切れる。 */
  readonly links: MemTransport[] = [];
  #n = 0;
  #stopped = false;

  readonly #deliver: Deliver;
  readonly #meter: Meter | undefined;

  constructor(deliver: Deliver, meter?: Meter) {
    this.#deliver = deliver;
    this.#meter = meter;
    void this.#mirror();
  }

  async #mirror(): Promise<void> {
    const mirrored = new Map<string, Moq.Origin.Claim>();
    const updates = this.ingress.routes();
    for await (const u of updates) {
      if (this.#stopped) break;
      const key = String(u.prefix);
      if (u.kind === "update") continue;
      mirrored.get(key)?.close();
      mirrored.delete(key);
      if (u.kind === "end" || u.kind === "offline") continue;
      const dyn = this.egress.claim(u.prefix);
      mirrored.set(key, dyn);
      void this.#serve(dyn);
    }
  }

  async #serve(dyn: Moq.Origin.Claim): Promise<void> {
    for await (const req of dyn.requested()) {
      // 購読してきた人がいる間、ingress の broadcast をそのまま渡す（request は閉じると渡したものも閉じるので残す）
      const r = this.ingress.follow(req.path);
      let b = r.active.peek();
      while (!b && !this.#stopped) {
        await r.active.changed();
        b = r.active.peek();
      }
      if (b) req.serve(b);
      else req.reject(new Error("relay closed"));
    }
  }

  /** createMoqNetConnector に渡す transport を作り、サーバー側で accept する。 */
  #open = (url: string, label?: string): WebTransport => {
    const { client, server } = memTransportPair(
      label === undefined ? `c${this.#n++}` : `${label}#${this.#n++}`,
      this.#deliver,
      undefined,
      this.#meter,
    );
    this.links.push(client);
    void Moq.Connection.accept({
      transport: server,
      url: new URL(url),
      publish: this.egress.consume(),
      consume: this.ingress,
    }).then(
      (conn) => void server.closed.then(() => conn.abort()),
      () => server.close(),
    );
    return client;
  };

  readonly connector: MoqConnector = createMoqNetConnector({ transport: (url) => this.#open(url) });

  /** 接続の名前を label から始める connector（負荷テストで、どの端末の接続かをバイト数の集計に使う）。 */
  connectorFor(label: string): MoqConnector {
    return createMoqNetConnector({ transport: (url) => this.#open(url, label) });
  }

  close(): void {
    this.#stopped = true;
    for (const l of this.links) l.sever();
    this.ingress.close();
    this.egress.close();
  }
}
