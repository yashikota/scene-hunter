import * as v from "valibot";
import { CertSchema, verifyCert, type Cert } from "./cert";
import { sign, verify } from "./crypto";

export interface Envelope<B> {
  cert?: Cert;
  body: B;
  sig: string;
}

export async function seal<B extends { pid: string }>(
  body: B,
  priv: CryptoKey,
  cert?: Cert,
): Promise<Envelope<B>> {
  const sig = await sign(priv, body);
  return cert ? { cert, body, sig } : { body, sig };
}

/** 届いたフレームの封筒の形。body の中身は、署名を確かめた後に受け手がそれぞれのスキーマで確かめる。 */
export const EnvelopeSchema = v.object({
  cert: v.optional(CertSchema),
  body: v.looseObject({ pid: v.string() }),
  sig: v.string(),
});
/** 署名を確かめた後の body。pid のほかは、受け手がスキーマで確かめるまで unknown。 */
export type OpenedBody = v.InferOutput<typeof EnvelopeSchema>["body"];

export class EnvelopeVerifier {
  private readonly certs = new Map<string, Cert>();

  private readonly serverPub: string;
  private readonly room: string;
  private readonly now: () => number;

  /** `now` は UNIX 秒を返す。 */
  constructor(serverPub: string, room: string, now: () => number) {
    this.serverPub = serverPub;
    this.room = room;
    this.now = now;
  }

  certOf(pid: string): Cert | undefined {
    return this.certs.get(pid);
  }

  /** raw は届いたままの値（JSON を読んだもの）。形が違えば null。 */
  async open(raw: unknown): Promise<{ body: OpenedBody; cert: Cert } | null> {
    try {
      const parsed = v.safeParse(EnvelopeSchema, raw);
      if (!parsed.success) return null;
      const env = parsed.output;
      const { body, sig } = env;

      let cert: Cert | undefined;
      let fresh = false;
      if (env.cert !== undefined) {
        if (env.cert.body.pid !== body.pid) return null;
        if (!(await verifyCert(this.serverPub, env.cert, this.room, this.now()))) return null;
        cert = env.cert;
        fresh = true;
      } else {
        cert = this.certs.get(body.pid);
        if (!cert || this.now() >= cert.body.exp) return null;
      }

      if (!(await verify(cert.body.pubkey, body, sig))) return null;
      // 名前を変えると参加証を出し直すので、後から届いた古いフレームの参加証では戻さない
      const known = this.certs.get(body.pid);
      if (fresh && !(known && known.body.iat > cert.body.iat)) this.certs.set(body.pid, cert);
      return { body, cert };
    } catch {
      return null;
    }
  }
}
