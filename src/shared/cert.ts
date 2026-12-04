import * as v from "valibot";
import { sign, verify } from "./crypto";

/** 部屋での役。gm は撮って当てさせる人、admin は GM の代わりに進行だけをする人（PC など）。 */
export const ROLES = ["gm", "player", "admin"] as const;
export type Role = (typeof ROLES)[number];
/** 部屋を作った人がなれる役。 */
export const HOST_ROLES = ["gm", "admin"] as const;
export type HostRole = (typeof HOST_ROLES)[number];

const finite = v.pipe(v.number(), v.finite());

const CertBodySchema = v.object({
  room: v.string(),
  pid: v.string(),
  name: v.string(),
  role: v.picklist(ROLES),
  pubkey: v.string(),
  iat: finite,
  exp: finite,
});
export type CertBody = v.InferOutput<typeof CertBodySchema>;
export const CertSchema = v.object({ body: CertBodySchema, sig: v.string() });
export type Cert = v.InferOutput<typeof CertSchema>;

const TransferBodySchema = v.object({
  room: v.string(),
  from: v.string(),
  retainAdmin: v.optional(v.boolean()),
  to: v.string(),
  iat: finite,
  exp: finite,
});
export type TransferBody = v.InferOutput<typeof TransferBodySchema>;
export const TransferCertSchema = v.object({ body: TransferBodySchema, sig: v.string() });
export type TransferCert = v.InferOutput<typeof TransferCertSchema>;

/** 端末の時計のずれを許す秒数（iat より前でもこの範囲なら有効とみなす）。 */
const CLOCK_SKEW_SEC = 60;

// 同じサーバー鍵で署名するので、用途（typ）を署名対象に含めて取り違えを防ぐ。
export async function issueCert(serverPriv: CryptoKey, body: CertBody): Promise<Cert> {
  return { body, sig: await sign(serverPriv, { typ: "cert", body }) };
}

export async function issueTransfer(
  serverPriv: CryptoKey,
  body: TransferBody,
): Promise<TransferCert> {
  return { body, sig: await sign(serverPriv, { typ: "transfer", body }) };
}

async function verifySigned(
  typ: "cert" | "transfer",
  serverPub: string,
  body: { room: string; iat: number; exp: number },
  sig: string,
  room: string,
  nowSec: number,
): Promise<boolean> {
  try {
    if (body.room !== room) return false;
    if (!(nowSec < body.exp && nowSec >= body.iat - CLOCK_SKEW_SEC)) return false;
    return await verify(serverPub, { typ, body }, sig);
  } catch {
    return false;
  }
}

/** cert は外から届いたものなので、形も確かめる。 */
export async function verifyCert(serverPub: string, cert: unknown, room: string, nowSec: number) {
  if (!v.is(CertSchema, cert)) return false;
  return verifySigned("cert", serverPub, cert.body, cert.sig, room, nowSec);
}

export async function verifyTransfer(
  serverPub: string,
  t: unknown,
  room: string,
  nowSec: number,
) {
  if (!v.is(TransferCertSchema, t)) return false;
  return verifySigned("transfer", serverPub, t.body, t.sig, room, nowSec);
}
