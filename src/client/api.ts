import * as v from "valibot";
import { fetch } from "void/client";
import {
  AlbumPageRefSchema,
  AlbumPageSchema,
  type AlbumPage,
  type AlbumPageRef,
  type PublishAlbum,
} from "../shared/album";
import type { Cert, TransferCert, HostRole } from "../shared/cert";
import { httpStatusOf, isRecord } from "../shared/guards";
import type { HintTexts, Locale } from "../shared/locales";

export interface Joined {
  code: string;
  pid: string;
  roomToken: string;
  cert: Cert;
  moqUrl: string;
  locale: Locale;
  rounds: number;
  limitSec: number;
  /** いまの GM の pid（サーバーの部屋の記録のもの）。 */
  gmPid: string;
}

const RoundPhotoSchema = v.object({ pid: v.string(), key: v.string(), url: v.string() });
export type RoundPhoto = v.InferOutput<typeof RoundPhotoSchema>;
const PhotoListSchema = v.object({ photos: v.array(RoundPhotoSchema) });

export type HintsResult =
  /**
   * hints は locales の先頭の言語。texts は言語が 2 つ以上のときだけの、ヒントごとの言語別の文。
   * lie は嘘のヒントの index。
   */
  | { ok: true; hints: string[]; texts?: HintTexts[]; lie?: number }
  | { ok: false; reason: "failed" | "too_large" | "rate_limited" };

const JOIN_RETRY_MS = 3000;
const JOIN_TIMEOUT_MS = 60_000;
/**
 * 部屋があるかの確かめで、{ exists: false } を待ち直す回数と間隔。打ち間違いはすぐ知らせたいので短くし、
 * できた直後の部屋が KV に見えるまでの数秒だけを待つ（合わせて 3 回、約 6 秒）。
 */
const CHECK_RETRIES = 2;
const CHECK_RETRY_MS = 3000;

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createRoom(input: {
  role?: HostRole;
  name: string;
  pubkey: string;
  locale: Locale;
  rounds?: number | undefined;
}): Promise<Joined> {
  return fetch("/api/rooms", { method: "POST", body: input, retry: 0 });
}

/**
 * 部屋に入る。部屋がまだ見えない間（404）は 3 秒おきに 60 秒まで待ち直し、その都度 onWaiting を呼ぶ。
 * 404 以外の失敗はすぐ投げる。
 */
export async function joinRoom(
  code: string,
  input: { name: string; pubkey: string },
  opts: { onWaiting?: (() => void) | undefined; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Joined> {
  const sleep = opts.sleep ?? sleepMs;
  for (let waited = 0; ; waited += JOIN_RETRY_MS) {
    try {
      return await fetch("/api/rooms/:code/join", {
        method: "POST",
        params: { code },
        body: input,
        retry: 0,
      });
    } catch (e) {
      if (httpStatusOf(e) !== 404 || waited >= JOIN_TIMEOUT_MS) throw e;
      opts.onWaiting?.();
      await sleep(JOIN_RETRY_MS);
    }
  }
}

/** 404 として扱う失敗（部屋が無い）。画面の文言は状態で選ぶ。 */
const notFound = () => Object.assign(new Error("room not found"), { status: 404 });

/**
 * 部屋があるか確かめる。{ exists: false } なら 3 秒おきに 2 回まで確かめ直し、それでも無ければ
 * status 404 の Error を投げる。JSON の { exists: true } 以外（SPA の HTML など）は、あるとみなさず失敗にする。
 */
export async function checkRoom(
  code: string,
  opts: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const sleep = opts.sleep ?? sleepMs;
  for (let retry = 0; ; retry++) {
    // 本番では GET の 404 が SPA の HTML に差し替わるので、返った型を信じずに形を確かめる。
    const res: unknown = await fetch("/api/rooms/:code", { params: { code }, retry: 0 });
    const exists = isRecord(res) ? res["exists"] : undefined;
    if (exists === true) return;
    if (exists !== false) throw new Error("unexpected response from room check");
    if (retry >= CHECK_RETRIES) throw notFound();
    await sleep(CHECK_RETRY_MS);
  }
}

/**
 * @public useRoom が api モジュールごと RoomApi として渡す（knip はこの書き方を追えない）
 */
export function requestUpload(
  code: string,
  token: string,
  input: { gameId: string; round: number; size: number },
): Promise<{ key: string; url: string }> {
  return fetch("/api/rooms/:code/uploads", {
    method: "POST",
    params: { code },
    headers: auth(token),
    body: input,
    retry: 0,
  });
}

export async function listPhotos(
  code: string,
  token: string,
  query: { gameId: string; round: number },
): Promise<RoundPhoto[]> {
  const res: unknown = await fetch("/api/rooms/:code/photos", {
    params: { code },
    headers: auth(token),
    query: { gameId: query.gameId, round: String(query.round) },
    retry: 0,
  });
  // 本番では GET の 404 が SPA の HTML（200）に差し替わる。形が違う応答は失敗として扱い、呼び出し側にやり直させる
  const parsed = v.safeParse(PhotoListSchema, res);
  if (!parsed.success) throw new TypeError("unexpected response from photo list");
  return parsed.output.photos;
}

/** locales はヒントを作る言語の一覧（先頭がもとの言語）。無ければサーバーが部屋の言語で作る。 */
export async function requestHints(
  code: string,
  token: string,
  key: string,
  locales?: readonly Locale[],
): Promise<HintsResult> {
  try {
    const res = await fetch("/api/rooms/:code/hints", {
      method: "POST",
      params: { code },
      headers: auth(token),
      body: locales && locales.length > 0 ? { key, locales: [...locales] } : { key },
      retry: 0,
    });
    return {
      ok: true,
      hints: res.hints,
      ...(res.texts ? { texts: res.texts } : {}),
      lie: res.lie,
    };
  } catch (e) {
    const status = httpStatusOf(e);
    // 通信そのものの失敗（状態なし）も、やり直せる失敗として扱う。
    if (status === undefined) return { ok: false, reason: "failed" };
    if (status === 413) return { ok: false, reason: "too_large" };
    if (status === 429) return { ok: false, reason: "rate_limited" };
    if (status === 502) return { ok: false, reason: "failed" };
    throw e;
  }
}

export function transfer(
  code: string,
  token: string,
  toPid: string,
  retainAdmin = false,
): Promise<TransferCert> {
  return fetch("/api/rooms/:code/transfer", {
    method: "POST",
    params: { code },
    headers: auth(token),
    body: { to: toPid, ...(retainAdmin ? { retainAdmin: true } : {}) },
    retry: 0,
  });
}

export function claim(
  code: string,
  token: string,
  input: { transfer: TransferCert; pubkey: string; name: string },
): Promise<{ roomToken: string; cert: Cert }> {
  return fetch("/api/rooms/:code/claim", {
    method: "POST",
    params: { code },
    headers: auth(token),
    body: input,
    retry: 0,
  });
}

/**
 * 自分の名前を変え、その名前の参加証を受け取る。
 * @public useRoom が api モジュールごと RoomApi として渡す（knip はこの書き方を追えない）
 */
export function rename(
  code: string,
  token: string,
  input: { name: string; pubkey: string },
): Promise<{ roomToken: string; cert: Cert }> {
  return fetch("/api/rooms/:code/name", {
    method: "POST",
    params: { code },
    headers: auth(token),
    body: input,
    retry: 0,
  });
}

export async function closeRoom(code: string, token: string): Promise<void> {
  await fetch("/api/rooms/:code/close", {
    method: "POST",
    params: { code },
    headers: auth(token),
    retry: 0,
  });
}

export function becomeAdmin(
  code: string,
  token: string,
  input: { name: string; pubkey: string },
): Promise<{ roomToken: string; cert: Cert }> {
  return fetch("/api/rooms/:code/admin", {
    method: "POST",
    params: { code },
    headers: auth(token),
    body: input,
    retry: 0,
  });
}

/**
 * @public useRoom が api モジュールごと RoomApi として渡す（knip はこの書き方を追えない）
 */
export function switchHostRole(
  code: string,
  token: string,
  input: { name: string; pubkey: string; role: HostRole },
): Promise<{ roomToken: string; cert: Cert }> {
  return fetch("/api/rooms/:code/role", {
    method: "POST",
    params: { code },
    headers: auth(token),
    body: input,
    retry: 0,
  });
}

/** GM：写真のページを公開する。同じゲームで公開し直すと、同じ番号のページを作り直す。 */
export async function publishAlbum(
  code: string,
  token: string,
  input: PublishAlbum,
): Promise<AlbumPageRef> {
  const res: unknown = await fetch("/api/rooms/:code/album", {
    method: "POST",
    params: { code },
    headers: auth(token),
    body: input,
    retry: 0,
  });
  return v.parse(AlbumPageRefSchema, res);
}

/** GM：公開した写真のページを消す。 */
export async function unpublishAlbum(code: string, token: string, gameId: string): Promise<void> {
  await fetch("/api/rooms/:code/album", {
    method: "DELETE",
    params: { code },
    headers: auth(token),
    body: { gameId },
    retry: 0,
  });
}

const AlbumResponseSchema = v.object({ album: v.nullable(AlbumPageSchema) });

/** 公開された写真のページの中身。無い、または期限が切れていれば null。 */
export async function readAlbum(id: string): Promise<AlbumPage | null> {
  const res: unknown = await fetch("/api/albums/:id", { params: { id }, retry: 0 });
  return v.parse(AlbumResponseSchema, res).album;
}
