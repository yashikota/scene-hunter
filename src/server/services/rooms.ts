import { issueCert, issueTransfer, verifyTransfer, type HostRole } from "../../shared/cert";
import type { Cert, Role, TransferCert } from "../../shared/cert";
import { importPublicKey } from "../../shared/crypto";
import { cleanName, NAME_MAX, ROOM_CODE_RE } from "../../shared/entry";
import type { Locale } from "../../shared/locales";
import { TURN_LIMIT_SEC } from "../../shared/scoring";
import { issueRoomToken, verifyRoomToken } from "../hmac";
import type { RoomTokenPayload } from "../hmac";
import { moqUrl } from "../relay";
import type { RelayApi } from "../relay";
import type { createRoomStore, RoomRecord } from "../roomStore";
import type { PhotoLister, PhotoRemover } from "../storage";

export interface RoomDeps {
  relay: RelayApi;
  store: ReturnType<typeof createRoomStore>;
  storage: PhotoLister & PhotoRemover;
  hmacSecret: string;
  serverKey: CryptoKey;
  /** 現在時刻（ミリ秒）。 */
  now: () => number;
  newId: () => string;
  randomCode: () => string;
  /** Relay のトークンからクライアントがつなぐ URL を作る。省略時は Cloudflare の Relay（e2e では差し替える）。 */
  moqUrl?: (token: string) => string;
}

export interface Joined {
  code: string;
  pid: string;
  roomToken: string;
  cert: Cert;
  moqUrl: string;
  locale: Locale;
  rounds: number;
  limitSec: number;
  /**
   * いまの GM の pid（KV の部屋の記録のもの）。プレイヤーはこの pid の GM の参加証だけに従う
   * （GM を渡した元の GM が、まだ有効な GM の参加証で後から入った人を乗っ取れないように）。
   */
  gmPid: string;
}

/** トークンが不正、または役割が足りない。 */
export class AuthError extends Error {}
/** 部屋が存在しない（解散済みや期限切れ）。 */
export class NotFoundError extends Error {}

const TOKEN_LIFETIME_SEC = 43200;
const MAX_CREATE_ATTEMPTS = 3;
const DEFAULT_ROUNDS = 3;

export function checkName(raw: string): string {
  const name = cleanName(raw);
  if (name === null) throw new RangeError(`name must be 1-${NAME_MAX} characters`);
  return name;
}

async function checkPubkey(pubkey: string): Promise<void> {
  try {
    await importPublicKey(pubkey);
  } catch {
    throw new RangeError("invalid pubkey");
  }
}

function checkInt(v: number, min: number, max: number, label: string): number {
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new RangeError(`${label} must be an integer in ${min}-${max}`);
  }
  return v;
}

async function issueMember(
  d: RoomDeps,
  p: { room: string; pid: string; name: string; role: Role; pubkey: string },
): Promise<{ roomToken: string; cert: Cert }> {
  const iat = Math.floor(d.now() / 1000);
  const exp = iat + TOKEN_LIFETIME_SEC;
  const roomToken = await issueRoomToken(d.hmacSecret, {
    room: p.room,
    role: p.role,
    pid: p.pid,
    exp,
  });
  const cert = await issueCert(d.serverKey, { ...p, iat, exp });
  return { roomToken, cert };
}

export function checkCode(code: string): void {
  if (!ROOM_CODE_RE.test(code)) throw new NotFoundError("room not found");
}

/** トークンを検証し、部屋の記録を返す。GM の操作では、いまの GM 本人であることも確かめる。 */
export async function authorize(
  d: Pick<RoomDeps, "store" | "hmacSecret" | "now">,
  token: string,
  role: Role | "any",
  code: string,
): Promise<{ payload: RoomTokenPayload; rec: RoomRecord }> {
  checkCode(code);
  const payload = await verifyRoomToken(d.hmacSecret, token, Math.floor(d.now() / 1000));
  if (!payload) throw new AuthError("invalid token");
  if (role !== "any" && payload.role !== role) throw new AuthError(`${role} token required`);
  if (payload.room !== code) throw new AuthError("token is for another room");
  const rec = await d.store.get(code);
  if (!rec) throw new NotFoundError("room not found");
  if (payload.role === "gm" && (payload.pid !== rec.gmPid || rec.hostRole === "admin"))
    throw new AuthError("no longer the GM");
  if (payload.role === "admin" && payload.pid !== rec.adminPid)
    throw new AuthError("not the admin");
  return { payload, rec };
}

/** 作り直しの後始末。失敗しても元の例外を隠さない（cron が後で拾う）。 */
async function discardRelay(d: RoomDeps, uid: string): Promise<void> {
  try {
    await d.relay.delete(uid);
  } catch (e) {
    console.error("failed to delete relay", uid, e);
  }
}

export async function createRoom(
  d: RoomDeps,
  input: {
    name: string;
    pubkey: string;
    locale: Locale;
    rounds?: number | undefined;
    role?: HostRole | undefined;
  },
): Promise<Joined> {
  const name = checkName(input.name);
  const rounds = checkInt(input.rounds ?? DEFAULT_ROUNDS, 1, 10, "rounds");
  // 制限時間は毎回 3 分で固定する（作る人は選べない）。
  const limitSec = TURN_LIMIT_SEC;
  await checkPubkey(input.pubkey);

  for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt++) {
    const code = d.randomCode();
    // 使われている番号を上書きすると、その部屋の GM のトークンが通らなくなり、後から入る人が別の Relay に行く。
    // KV に比較して書く操作は無いので、先に確かめ、書いた後の読み直し（put）でも確かめる。
    if (await d.store.get(code)) continue;
    const relay = await d.relay.create(`sh-${code}`);
    const pid = d.newId();
    let stored = false;
    try {
      stored = await d.store.put({
        code,
        relayUid: relay.uid,
        moqToken: relay.token,
        locale: input.locale,
        rounds,
        limitSec,
        createdAt: d.now(),
        gmPid: pid,
        ...(input.role === "admin" ? { adminPid: pid, hostRole: "admin" as const } : {}),
        gmSince: Math.floor(d.now() / 1000),
      });
    } finally {
      if (!stored) await discardRelay(d, relay.uid);
    }
    if (!stored) continue;

    const { roomToken, cert } = await issueMember(d, {
      room: code,
      pid,
      name,
      role: input.role ?? "gm",
      pubkey: input.pubkey,
    });
    return {
      code,
      pid,
      roomToken,
      cert,
      moqUrl: (d.moqUrl ?? moqUrl)(relay.token),
      locale: input.locale,
      rounds,
      limitSec,
      gmPid: pid,
    };
  }
  throw new Error("could not allocate a room code");
}

/** 部屋があるか。名前を入れてもらう前の確かめに使い、部屋のほかの情報は返さない。 */
export async function roomExists(
  store: Pick<RoomDeps["store"], "get">,
  code: string,
): Promise<boolean> {
  if (!ROOM_CODE_RE.test(code)) return false;
  return (await store.get(code)) !== null;
}

export async function joinRoom(
  d: RoomDeps,
  code: string,
  input: { name: string; pubkey: string },
): Promise<Joined | { error: "not_found" }> {
  if (!ROOM_CODE_RE.test(code)) return { error: "not_found" };
  const name = checkName(input.name);
  await checkPubkey(input.pubkey);
  const rec = await d.store.get(code);
  if (!rec) return { error: "not_found" };

  const pid = d.newId();
  const { roomToken, cert } = await issueMember(d, {
    room: code,
    pid,
    name,
    role: "player",
    pubkey: input.pubkey,
  });
  return {
    code,
    pid,
    roomToken,
    cert,
    moqUrl: (d.moqUrl ?? moqUrl)(rec.moqToken),
    locale: rec.locale,
    rounds: rec.rounds,
    limitSec: rec.limitSec,
    gmPid: rec.gmPid,
  };
}

export async function transferGm(
  d: RoomDeps,
  token: string,
  toPid: string,
  code: string,
  retainAdmin = false,
): Promise<TransferCert> {
  const { payload: p, rec } = await authorize(d, token, "any", code);
  if (p.pid !== rec.gmPid || (p.role !== "gm" && p.role !== "admin"))
    throw new AuthError("host required");
  if (retainAdmin && rec.adminPid && rec.adminPid !== p.pid)
    throw new AuthError("admin already exists");
  if (toPid === p.pid) throw new RangeError("cannot transfer to self");
  const iat = Math.max(Math.floor(d.now() / 1000), rec.gmSince);
  return issueTransfer(d.serverKey, {
    room: p.room,
    from: p.pid,
    ...(retainAdmin ? { retainAdmin: true } : {}),
    to: toPid,
    iat,
    exp: iat + TOKEN_LIFETIME_SEC,
  });
}

/** 秘密鍵（extractable）から対応する公開鍵（raw の base64url）を取り出す。 */
async function serverPublicKey(priv: CryptoKey): Promise<string> {
  const jwk = await crypto.subtle.exportKey("jwk", priv);
  if (!jwk.x) throw new Error("server key has no public part");
  return jwk.x;
}

export async function claimGm(
  d: RoomDeps,
  token: string,
  transfer: TransferCert,
  input: { name: string; pubkey: string },
  code: string,
): Promise<{ roomToken: string; cert: Cert }> {
  const { payload: p, rec } = await authorize(d, token, "any", code);
  if (p.role !== "player" && p.role !== "admin") throw new AuthError("player or admin required");
  const nowSec = Math.floor(d.now() / 1000);
  if (!(await verifyTransfer(await serverPublicKey(d.serverKey), transfer, p.room, nowSec))) {
    throw new AuthError("invalid transfer");
  }
  if (transfer.body.to !== p.pid) throw new AuthError("transfer is for another player");
  // 古い交代証や使用済みの交代証で GM を奪えないよう、いまの GM 発行で、現 GM の就任後のものに限る。
  if (transfer.body.from !== rec.gmPid || transfer.body.iat < rec.gmSince) {
    throw new AuthError("stale transfer");
  }
  const name = checkName(input.name);
  await checkPubkey(input.pubkey);
  if (
    !(await d.store.put({
      ...rec,
      gmPid: p.pid,
      hostRole: "gm",
      adminPid: rec.adminPid === p.pid ? undefined : rec.adminPid,
      gmSince: nowSec + 1,
      ...(transfer.body.retainAdmin ? { adminPid: transfer.body.from } : {}),
    }))
  ) {
    throw new Error("could not record the new GM");
  }
  return issueMember(d, { room: p.room, pid: p.pid, name, role: "gm", pubkey: input.pubkey });
}

/**
 * 名前を変えた参加証を出し直す。pid、役割、部屋トークンの持ち主は変えない。
 * GM はいまの GM 本人に限る（authorize が確かめる）。
 */
export async function renameMember(
  d: RoomDeps,
  token: string,
  input: { name: string; pubkey: string },
  code: string,
): Promise<{ roomToken: string; cert: Cert }> {
  const { payload: p } = await authorize(d, token, "any", code);
  const name = checkName(input.name);
  await checkPubkey(input.pubkey);
  return issueMember(d, { room: p.room, pid: p.pid, name, role: p.role, pubkey: input.pubkey });
}

export async function closeRoom(d: RoomDeps, token: string, code: string): Promise<void> {
  const { payload: p, rec } = await authorize(d, token, "any", code);
  if (p.role !== "gm" && p.role !== "admin") throw new AuthError("management role required");

  await d.relay.delete(rec.relayUid);
  const prefix = `rooms/${p.room}/`;
  let cursor: string | undefined;
  do {
    const page = await d.storage.list(cursor === undefined ? { prefix } : { prefix, cursor });
    if (page.objects.length > 0) await d.storage.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  await d.store.delete(p.room);
}

/** GM 交代の完了後、元の GM が自分の資格を管理専任へ交換する。 */
export async function becomeAdmin(
  d: RoomDeps,
  token: string,
  code: string,
  input: { name: string; pubkey: string },
) {
  checkCode(code);
  const p = await verifyRoomToken(d.hmacSecret, token, Math.floor(d.now() / 1000));
  const rec = await d.store.get(code);
  if (
    !p ||
    p.room !== code ||
    (p.role !== "gm" && p.role !== "admin") ||
    !rec ||
    rec.adminPid !== p.pid ||
    rec.gmPid === p.pid
  )
    throw new AuthError("admin handoff not complete");
  await checkPubkey(input.pubkey);
  return issueMember(d, {
    room: code,
    pid: p.pid,
    role: "admin",
    name: checkName(input.name),
    pubkey: input.pubkey,
  });
}

/** ロビーを配信している本人が、管理者と GM の資格を切り替える。 */
export async function switchHostRole(
  d: RoomDeps,
  token: string,
  code: string,
  input: { name: string; pubkey: string; role: HostRole },
) {
  const { payload: p, rec } = await authorize(d, token, "any", code);
  if (p.pid !== rec.gmPid || (p.role !== "gm" && p.role !== "admin"))
    throw new AuthError("host required");
  if (input.role === "admin" && rec.adminPid && rec.adminPid !== p.pid)
    throw new AuthError("admin already exists");
  const name = checkName(input.name);
  await checkPubkey(input.pubkey);
  if (
    !(await d.store.put({
      ...rec,
      hostRole: input.role,
      adminPid: input.role === "admin" ? p.pid : rec.adminPid === p.pid ? undefined : rec.adminPid,
    }))
  )
    throw new Error("could not record role");
  return issueMember(d, { room: code, pid: p.pid, name, role: input.role, pubkey: input.pubkey });
}
