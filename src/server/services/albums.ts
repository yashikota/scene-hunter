import * as v from "valibot";
import { ALBUM_ID_RE, MAX_PAGE_PHOTOS } from "../../shared/album";
import type { AlbumPage, AlbumPageRef, PublishAlbum } from "../../shared/album";
import { parseJson } from "../../shared/guards";
import { parsePhotoKey } from "../presign";
import type { Presigner } from "../presign";
import type { AlbumStorage, DatedLister, PhotoLister, PhotoRemover } from "../storage";
import { checkGameId } from "./photos";
import { authorize, NotFoundError } from "./rooms";
import type { RoomDeps } from "./rooms";

// GM が公開する、リンクを知っている人だけが見られる写真のページ。
// 部屋の写真（rooms/ 以下）は解散か 1 日で消えるので、載せる写真を albums/{id}/ に写し、目次（index.json）を最後に置く。
// 目次が無いページは無いものとして扱うので、途中で失敗したページは見えない（写しは期限で消える）。

export const ALBUM_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const PREFIX = "albums/";
const COPY_CONCURRENCY = 6;

export interface AlbumDeps {
  presigner: Presigner;
  storage: AlbumStorage;
  store: RoomDeps["store"];
  hmacSecret: string;
  now: () => number;
}

const ManifestSchema = v.object({
  expiresAt: v.number(),
  rounds: v.array(
    v.object({
      round: v.number(),
      topic: v.nullable(v.string()),
      photos: v.array(
        v.object({ file: v.string(), name: v.string(), rank: v.nullable(v.number()) }),
      ),
    }),
  ),
});
type Manifest = v.InferOutput<typeof ManifestSchema>;

const folder = (id: string) => `${PREFIX}${id}/`;
const manifestKey = (id: string) => `${folder(id)}index.json`;

/**
 * ページの番号。サーバーの秘密から作るので、部屋の番号やゲームの番号を知っていても当てられない。
 * 同じゲームでは同じ番号になり、公開を 2 回押してもページは増えない。
 */
async function albumId(secret: string, code: string, gameId: string): Promise<string> {
  const enc = new TextEncoder();
  // 部屋のトークンと同じ秘密から、用途を変えた鍵を作る（署名の取り違えを防ぐ）。
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(`album:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${code}/${gameId}`));
  return Array.from(new Uint8Array(mac).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
}

async function removeFolder(storage: PhotoLister & PhotoRemover, prefix: string): Promise<void> {
  // 消しながら続きの cursor をたどらず、無くなるまで先頭から読み直す
  for (;;) {
    const page = await storage.list({ prefix });
    if (page.objects.length > 0) await storage.delete(page.objects.map((o) => o.key));
    if (!page.truncated) return;
  }
}

/** GM だけが、自分の部屋のゲームの写真をページにできる。もうあるページは作り直す。 */
export async function publishAlbum(
  d: AlbumDeps,
  token: string,
  code: string,
  input: PublishAlbum,
): Promise<AlbumPageRef> {
  checkGameId(input.gameId);
  await authorize(d, token, "gm", code);

  const copies: { from: string; to: string }[] = [];
  const id = await albumId(d.hmacSecret, code, input.gameId);
  /** 写す写真に加え、ページの中のファイル名を返す。ファイル名に pid を残さない。 */
  const add = (key: string, round: number): string => {
    const k = parsePhotoKey(key);
    if (!k || k.code !== code || k.gameId !== input.gameId || k.round !== round) {
      throw new RangeError("photo is not from this game");
    }
    const file = `${copies.length}.jpg`;
    copies.push({ from: key, to: folder(id) + file });
    return file;
  };
  const rounds: Manifest["rounds"] = input.rounds.map((r) => ({
    round: r.round,
    topic: r.topicKey === null ? null : add(r.topicKey, r.round),
    photos: r.photos.map((p) => ({ file: add(p.key, r.round), name: p.name, rank: p.rank })),
  }));
  if (copies.length === 0 || copies.length > MAX_PAGE_PHOTOS) {
    throw new RangeError(`an album must have 1-${MAX_PAGE_PHOTOS} photos`);
  }

  // 作り直しで写真が減ったとき、前の写しを残さない
  await removeFolder(d.storage, folder(id));
  const queue = [...copies];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const src = await d.storage.get(next.from);
      if (!src) throw new NotFoundError("photo not found");
      await d.storage.put(next.to, await src.arrayBuffer(), {
        httpMetadata: { contentType: "image/jpeg" },
      });
    }
  };
  await Promise.all(Array.from({ length: COPY_CONCURRENCY }, worker));
  const manifest: Manifest = { expiresAt: d.now() + ALBUM_LIFETIME_MS, rounds };
  await d.storage.put(manifestKey(id), JSON.stringify(manifest), {
    httpMetadata: { contentType: "application/json" },
  });
  return { id, expiresAt: manifest.expiresAt };
}

/** GM が、公開したページを期限の前に消す。 */
export async function unpublishAlbum(
  d: AlbumDeps,
  token: string,
  code: string,
  gameId: string,
): Promise<void> {
  checkGameId(gameId);
  await authorize(d, token, "gm", code);
  const id = await albumId(d.hmacSecret, code, gameId);
  // 目次を先に消して、すぐ見えなくする
  await d.storage.delete([manifestKey(id)]);
  await removeFolder(d.storage, folder(id));
}

/** リンクを知っている人に見せるページの中身。無い、または期限が切れていれば null。 */
export async function readAlbum(
  d: Pick<AlbumDeps, "storage" | "presigner" | "now">,
  id: string,
): Promise<AlbumPage | null> {
  if (!ALBUM_ID_RE.test(id)) return null;
  const obj = await d.storage.get(manifestKey(id));
  if (!obj) return null;
  const { expiresAt, rounds } = v.parse(
    ManifestSchema,
    parseJson(new TextDecoder().decode(await obj.arrayBuffer())),
  );
  if (d.now() >= expiresAt) return null;
  const url = (file: string) => d.presigner.get(folder(id) + file);
  return {
    expiresAt,
    rounds: await Promise.all(
      rounds.map(async (r) => ({
        round: r.round,
        topicUrl: r.topic === null ? null : await url(r.topic),
        photos: await Promise.all(
          r.photos.map(async (p) => ({ url: await url(p.file), name: p.name, rank: p.rank })),
        ),
      })),
    ),
  };
}

/** 置いてから期限が過ぎたページの写真と目次を消し、消した数を返す（毎時の cron）。 */
export async function cleanupExpiredAlbums(
  storage: DatedLister & PhotoRemover,
  nowMs: number,
): Promise<number> {
  const expired: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await storage.list(
      cursor === undefined ? { prefix: PREFIX } : { prefix: PREFIX, cursor },
    );
    for (const o of page.objects) {
      if (nowMs - o.uploaded.getTime() >= ALBUM_LIFETIME_MS) expired.push(o.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  // R2 は 1 回に 1000 個まで消せる
  for (let i = 0; i < expired.length; i += 1000) await storage.delete(expired.slice(i, i + 1000));
  return expired.length;
}
