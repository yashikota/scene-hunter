import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { PublishAlbum } from "../../src/shared/album";
import { issueRoomToken } from "../../src/server/hmac";
import { createRoomStore } from "../../src/server/roomStore";
import {
  ALBUM_LIFETIME_MS,
  cleanupExpiredAlbums,
  publishAlbum,
  readAlbum,
  unpublishAlbum,
  type AlbumDeps,
} from "../../src/server/services/albums";
import { AuthError, NotFoundError } from "../../src/server/services/rooms";
import { memoryKv } from "./support/kv";

const SECRET = "test-secret";
const NOW = 1_800_000_000_000;
const CODE = "123456";
const GM = "gm-pid";
const PL = "player-pid";
const key = (pid: string, round = 1, code = CODE, game = "g1") =>
  `rooms/${code}/${game}/${round}/${pid}-0123456789abcdef.jpg`;

/** メモリの R2。1 回の一覧で 2 個ずつ返し、続きを読むことも確かめる。 */
function memoryBucket(now: () => number) {
  const map = new Map<string, { bytes: ArrayBuffer; uploaded: Date }>();
  return {
    map,
    get: async (k: string) => {
      const o = map.get(k);
      return o ? { size: o.bytes.byteLength, arrayBuffer: async () => o.bytes } : null;
    },
    put: async (k: string, value: ArrayBuffer | string) => {
      const bytes = typeof value === "string" ? new TextEncoder().encode(value).buffer : value;
      map.set(k, { bytes, uploaded: new Date(now()) });
    },
    delete: async (keys: string[]) => {
      for (const k of keys) map.delete(k);
    },
    list: async ({ prefix, cursor = "0" }: { prefix: string; cursor?: string }) => {
      const all = [...map].filter(([k]) => k.startsWith(prefix));
      const end = Number(cursor) + 2;
      const objects = all
        .slice(Number(cursor), end)
        .map(([k, o]) => ({ key: k, uploaded: o.uploaded }));
      return end < all.length
        ? { objects, truncated: true as const, cursor: String(end) }
        : { objects, truncated: false as const };
    },
  };
}

let now = NOW;
let d: AlbumDeps & { storage: ReturnType<typeof memoryBucket> };
const token = (role: "gm" | "player", pid: string) =>
  issueRoomToken(SECRET, { room: CODE, role, pid, exp: NOW / 1000 + 1000 });
const input: PublishAlbum = {
  gameId: "g1",
  rounds: [
    { round: 1, topicKey: key(GM), photos: [{ key: key(PL), name: "はるか", rank: 1 }] },
    { round: 2, topicKey: key(GM, 2), photos: [] },
  ],
};
const albumKeys = () => [...d.storage.map.keys()].filter((k) => k.startsWith("albums/"));

beforeEach(async () => {
  now = NOW;
  const store = createRoomStore(memoryKv());
  await store.put({
    code: CODE,
    relayUid: "u",
    moqToken: "t",
    locale: "ja",
    rounds: 3,
    limitSec: 60,
    createdAt: NOW,
    gmPid: GM,
    gmSince: 0,
  });
  const storage = memoryBucket(() => now);
  for (const k of [key(GM), key(PL), key(GM, 2)]) await storage.put(k, k);
  d = {
    presigner: { put: async (k) => k, get: async (k) => k },
    storage,
    store,
    hmacSecret: SECRET,
    now: () => now,
  };
});

describe("写真のページ", () => {
  it("部屋の写真が消えた後も見られ、URL に部屋の番号や pid が残らない", async () => {
    const { id, expiresAt } = await publishAlbum(d, await token("gm", GM), CODE, input);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(expiresAt).toBe(NOW + ALBUM_LIFETIME_MS);
    for (const k of d.storage.map.keys()) if (k.startsWith("rooms/")) d.storage.map.delete(k);
    const page = await readAlbum(d, id);
    expect(page?.rounds).toMatchObject([
      { round: 1, photos: [{ name: "はるか", rank: 1 }] },
      { round: 2, photos: [] },
    ]);
    const url = page!.rounds[0]!.photos[0]!.url;
    expect(new TextDecoder().decode(d.storage.map.get(url)!.bytes)).toBe(key(PL));
    expect(JSON.stringify(page)).not.toContain(PL);
    expect(JSON.stringify(page)).not.toContain(CODE);
  });

  it("公開し直しても同じページで、載せなくなった写真は残らない", async () => {
    const t = await token("gm", GM);
    const first = await publishAlbum(d, t, CODE, input);
    const again = await publishAlbum(d, t, CODE, { ...input, rounds: [input.rounds[1]!] });
    expect(again.id).toBe(first.id);
    expect(albumKeys()).toHaveLength(2);
  });

  it("公開も取り下げも、いまの GM だけ", async () => {
    const { id } = await publishAlbum(d, await token("gm", GM), CODE, input);
    for (const t of [await token("player", PL), await token("gm", PL), "bad"]) {
      await expect(publishAlbum(d, t, CODE, input)).rejects.toBeInstanceOf(AuthError);
      await expect(unpublishAlbum(d, t, CODE, "g1")).rejects.toBeInstanceOf(AuthError);
    }
    expect(await readAlbum(d, id)).not.toBeNull();
  });

  it("ほかの部屋、ゲーム、ラウンドの写真や、部屋の写真でないものは載せられない", async () => {
    const t = await token("gm", GM);
    for (const k of [key(PL, 1, "999999"), key(PL, 1, CODE, "g2"), key(PL, 2), "albums/x/0.jpg"]) {
      const bad = { gameId: "g1", rounds: [{ round: 1, topicKey: k, photos: [] }] };
      await expect(publishAlbum(d, t, CODE, bad)).rejects.toBeInstanceOf(RangeError);
    }
    await expect(publishAlbum(d, t, CODE, { gameId: "g1", rounds: [] })).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(albumKeys()).toEqual([]);
  });

  it("写真が消えていたら失敗し、途中までのページは見えない", async () => {
    const t = await token("gm", GM);
    d.storage.map.delete(key(PL));
    await expect(publishAlbum(d, t, CODE, input)).rejects.toBeInstanceOf(NotFoundError);
    expect(albumKeys().some((k) => k.endsWith("index.json"))).toBe(false);
  });

  it("取り下げたら、写真も消える", async () => {
    const t = await token("gm", GM);
    const { id } = await publishAlbum(d, t, CODE, input);
    await unpublishAlbum(d, t, CODE, "g1");
    expect(await readAlbum(d, id)).toBeNull();
    expect(albumKeys()).toEqual([]);
  });

  it("7 日たつと見えなくなり、cron が消す。部屋の写真や新しいページには触らない", async () => {
    const { id } = await publishAlbum(d, await token("gm", GM), CODE, input);
    now = NOW + ALBUM_LIFETIME_MS - 1;
    expect(await readAlbum(d, id)).not.toBeNull();
    expect(await cleanupExpiredAlbums(d.storage, now)).toBe(0);
    await d.storage.put("albums/new/0.jpg", "x");
    now = NOW + ALBUM_LIFETIME_MS;
    expect(await readAlbum(d, id)).toBeNull();
    expect(await cleanupExpiredAlbums(d.storage, now)).toBe(4);
    expect(albumKeys()).toEqual(["albums/new/0.jpg"]);
    expect(d.storage.map.has(key(PL))).toBe(true);
  });

  it("番号の形でないものは、保管先を見ずに無いとする", async () => {
    expect(await readAlbum(d, "../rooms")).toBeNull();
  });
});
