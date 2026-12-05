import type { RoundPhoto } from "../api";
import type { GmAction, GmState } from "./gmMachine";

// picking に入った GM が、そのラウンドの写真を集めて確かめる：
// 各プレイヤーの写真を取得して SHA-256 を計算し、shutter で申告されたハッシュと比べる。
// 合わなければ photoChecked{valid:false}。全員分の判定を出したら resultsReady で results を送る。

export interface PhotoCheckDeps {
  listPhotos(query: { gameId: string; round: number }): Promise<RoundPhoto[]>;
  /** 写真の中身（取得に失敗したら reject する）。 */
  fetchBytes(url: string): Promise<Uint8Array<ArrayBuffer>>;
  sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
  dispatch(a: GmAction): void;
  stopped(): boolean;
  sleep(ms: number): Promise<void>;
}

/** 一覧と写真の取得 1 回あたりの待ち時間。応答なしで止まったら失敗として扱う。 */
export const PHOTO_TIMEOUT_MS = 10_000;
const LIST_RETRY_MS = [1000, 2000, 4000];
/**
 * 一覧を取る回数の上限（合わせて 30 秒ほど）。GM のトークンが通らなくなった（401）、部屋の記録が消えた
 * （本番では GET の 404 が SPA の HTML になる）など、やり直しても通らない失敗で止まり続けないように。
 */
export const LIST_MAX_TRIES = 10;
const FETCH_RETRIES = 2;
/**
 * 写真を同時に取りに行く数。100 人の部屋で全員分（1 枚 数百 KB、合わせて数十 MB）を一度に取りに行くと、会場の回線では
 * 1 枚ごとの待ち時間（PHOTO_TIMEOUT_MS）に収まらず、正しく撮った人の写真まで無効になる。数枚ずつ取れば 1 枚ごとの帯域が
 * 足り、待ち時間は 1 枚の転送だけにかかる。
 */
export const PHOTO_FETCH_CONCURRENCY = 6;
const FETCH_RETRY_MS = 1000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), PHOTO_TIMEOUT_MS);
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });
}

/** 一覧を取れるまで（遠のく間隔で）LIST_MAX_TRIES 回までやり直す。止められたら null、取れなければ undefined。 */
async function listUntilDone(
  s: GmState,
  d: PhotoCheckDeps,
): Promise<RoundPhoto[] | null | undefined> {
  for (let i = 0; i < LIST_MAX_TRIES; i++) {
    try {
      return await withTimeout(d.listPhotos({ gameId: s.gameId!, round: s.round }));
    } catch (e) {
      console.warn("写真の一覧を取れなかった", e);
      if (i === LIST_MAX_TRIES - 1) break;
      await d.sleep(LIST_RETRY_MS[Math.min(i, LIST_RETRY_MS.length - 1)]!);
      if (d.stopped()) return null;
    }
  }
  return undefined;
}

async function fetchWithRetry(
  url: string,
  d: PhotoCheckDeps,
): Promise<Uint8Array<ArrayBuffer> | null> {
  for (let i = 0; i <= FETCH_RETRIES; i++) {
    try {
      return await withTimeout(d.fetchBytes(url));
    } catch (e) {
      console.warn("写真を取得できなかった", e);
      if (i < FETCH_RETRIES) await d.sleep(FETCH_RETRY_MS);
      if (d.stopped()) return null;
    }
  }
  return null;
}

/** s は picking に入った時点の GM の状態（提出と shutter のハッシュはここで確定している）。 */
export async function checkRoundPhotos(s: GmState, d: PhotoCheckDeps): Promise<void> {
  if (!s.gameId) return;
  const listed = await listUntilDone(s, d);
  if (listed === null || d.stopped()) return;
  if (listed === undefined) {
    // 写真を見せられないので、提出はすべて無効にして results を送る（選べる写真が無いまま次へ進める）。
    console.error("写真の一覧を取れないまま、あきらめた");
    for (const pid of Object.keys(s.submissions))
      d.dispatch({ type: "photoChecked", pid, valid: false });
    d.dispatch({ type: "resultsReady", gmPhotoUrl: "", photos: [] });
    return;
  }
  const photos = listed;

  // 提出のキーと同じ写真だけを使う（同じ人が撮り直しの途中でアップロードした別の写真は無視する）。
  const submitted = Object.entries(s.submissions).flatMap(([pid, sub]) => {
    const photo = photos.find((p) => p.pid === pid && p.key === sub.key);
    return photo ? [{ pid, url: photo.url }] : [];
  });

  // PHOTO_FETCH_CONCURRENCY 本の取り手が、残りの写真を 1 枚ずつ取っていく
  const queue = [...submitted];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next && !d.stopped(); next = queue.shift()) {
      const { pid, url } = next;
      const bytes = await fetchWithRetry(url, d);
      if (d.stopped()) return;
      // 取得できない写真は見せられないので無効にする。
      const valid = bytes !== null && (await d.sha256Hex(bytes)) === s.shutters[pid]?.hash;
      if (d.stopped()) return;
      d.dispatch({ type: "photoChecked", pid, valid });
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PHOTO_FETCH_CONCURRENCY, queue.length) }, worker),
  );
  if (d.stopped()) return;

  const gmPhoto =
    photos.find((p) => p.key === s.gmPhotoKey) ?? photos.find((p) => p.pid === s.gmPid);
  d.dispatch({ type: "resultsReady", gmPhotoUrl: gmPhoto?.url ?? "", photos: submitted });
}
